// <game-player slug="…" branch="…">: runs one untrusted game safely, for any front end.
//
// Everything that keeps visitors safe or saves working lives in here, so a page only has to place and
// size the element: the sandbox, the saves bridge, play counting, keyboard focus and full screen. It
// fills whatever box it is given. Built to /player.js by scripts/build-player.mjs; the public surface is
// described in contracts/player.d.ts.
import type { GamePlayerAttributes, GamePlayerElement, GamePlayerEvents } from "../../../../contracts/player";
import { ParentBridge, frameSavesName, localStorageBridgeStore, memoryBridgeStore } from "@/lib/bridge";

const HEARTBEAT_MS = 10_000;

/** What GET /api/games/:slug/play answers. `size` is set for a game that draws at that size whatever its window. */
type Playable = { ok: true; url: string; branch: string; size: Size | null } | { ok: false; error: string };
type Size = { width: number; height: number };

/** This browser's storage, or null where the visitor has blocked it: then games play without keeping saves. */
function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const STYLE = `
  :host { display: block; position: relative; overflow: hidden; background: #000; }
  :host([hidden]) { display: none; }
  iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; display: block; }
  button { display: none; }
  :host([filling]) { position: fixed !important; inset: 0 !important; width: auto !important; height: auto !important; z-index: 2147483647; }
  :host([filling]) button { display: block; position: absolute; top: max(8px, env(safe-area-inset-top)); right: 8px; width: 44px; height: 44px;
    border: 0; border-radius: 50%; background: rgb(0 0 0 / 0.6); color: #fff; font: 22px/1 system-ui; }
`;

class GamePlayer extends HTMLElement implements GamePlayerElement {
  static observedAttributes: (keyof GamePlayerAttributes)[] = ["slug", "branch"];

  private readonly root = this.attachShadow({ mode: "closed" });
  private readonly close = document.createElement("button");
  private frame: HTMLIFrameElement | null = null;
  /** Ends everything the current game started. */
  private stop: AbortController | null = null;

  constructor() {
    super();
    const style = document.createElement("style");
    style.textContent = STYLE;
    this.close.textContent = "✕";
    this.close.setAttribute("part", "close");
    this.close.setAttribute("aria-label", "Leave full screen");
    this.close.addEventListener("click", () => void this.toggleFullscreen());
    this.root.append(style, this.close);
  }

  connectedCallback(): void {
    this.addEventListener("fullscreenchange", this.announceFullscreen);
    void this.load();
  }

  disconnectedCallback(): void {
    this.removeEventListener("fullscreenchange", this.announceFullscreen);
    this.unload();
  }

  attributeChangedCallback(_name: string, before: string | null, after: string | null): void {
    if (this.isConnected && before !== after) void this.load();
  }

  restart(): void {
    void this.load();
  }

  get isFullscreen(): boolean {
    return document.fullscreenElement === this || this.hasAttribute("filling");
  }

  async toggleFullscreen(): Promise<void> {
    if (this.hasAttribute("filling")) {
      this.removeAttribute("filling");
      this.announceFullscreen();
    } else if (document.fullscreenElement === this) {
      await document.exitFullscreen();
    } else if (this.requestFullscreen) {
      await this.requestFullscreen();
    } else {
      // iPhones give full screen only to video, so fill the window instead.
      this.setAttribute("filling", "");
      this.announceFullscreen();
    }
    this.frame?.focus({ preventScroll: true });
  }

  private readonly announceFullscreen = (): void => this.tell("fullscreen", { on: this.isFullscreen });

  private tell<K extends keyof GamePlayerEvents>(name: K, detail?: GamePlayerEvents[K]["detail"]): void {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  private unload(): void {
    this.stop?.abort();
    this.stop = null;
    this.frame?.remove();
    this.frame = null;
  }

  private async load(): Promise<void> {
    this.unload();
    const slug = this.getAttribute("slug");
    if (!slug) return;
    const { signal } = (this.stop = new AbortController());
    try {
      const query = new URLSearchParams(this.getAttribute("branch") ? { branch: this.getAttribute("branch")! } : {});
      const res = await fetch(`/api/games/${encodeURIComponent(slug)}/play?${query}`, { signal });
      const body = (await res.json()) as Playable;
      if (signal.aborted) return;
      if (!body.ok) return this.tell("failed", { message: body.error });
      this.mount(slug, body.branch, body.url, body.size, signal);
    } catch {
      if (!signal.aborted) this.tell("failed", { message: "This game could not be loaded. Check your connection and try again." });
    }
  }

  private mount(slug: string, branch: string, url: string, size: Size | null, signal: AbortSignal): void {
    const frame = document.createElement("iframe");
    // Scripts only: the game gets an origin of its own, with no access to this page or its cookies.
    frame.setAttribute("sandbox", "allow-scripts");
    frame.allow = "autoplay; gamepad";
    frame.title = this.getAttribute("aria-label") ?? "Game";
    const storage = browserStorage();
    if (storage) frame.name = frameSavesName(storage, slug, branch);
    const focus = (): void => frame.focus({ preventScroll: true });
    frame.addEventListener("load", () => (focus(), this.tell("ready")), { once: true, signal });
    frame.addEventListener("mouseenter", focus, { signal });
    if (size) this.fit(frame, size, signal);
    this.frame = frame;
    this.root.insertBefore(frame, this.close);
    this.connectSaves(frame, storage, slug, branch, signal);
    this.countPlay(slug, branch, signal);
    frame.src = url;
  }

  /** Give the game a window of exactly its own size, and scale that window to the largest that fits the box. */
  private fit(frame: HTMLIFrameElement, { width, height }: Size, signal: AbortSignal): void {
    Object.assign(frame.style, { inset: "50% auto auto 50%", width: `${width}px`, height: `${height}px` });
    const observer = new ResizeObserver(() => {
      const scale = Math.min(this.clientWidth / width, this.clientHeight / height);
      frame.style.transform = `translate(-50%, -50%) scale(${scale})`;
    });
    observer.observe(this);
    signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  }

  private connectSaves(frame: HTMLIFrameElement, storage: Storage | null, slug: string, branch: string, signal: AbortSignal): void {
    const bridge = new ParentBridge({
      gameSlug: slug,
      branch,
      expectedSource: frame.contentWindow,
      store: storage ? localStorageBridgeStore(storage) : memoryBridgeStore(),
      reply: (message) => frame.contentWindow?.postMessage(message, "*"),
      onEvent: ({ type }) => storage && type === "set" && this.tell("saved"),
    });
    window.addEventListener("message", (e) => void bridge.handle(e.data, e.source), { signal });
  }

  private countPlay(slug: string, branch: string, signal: AbortSignal): void {
    const began = Date.now();
    let session: string | undefined;
    const body = (): string => JSON.stringify({ slug, branch, playSessionId: session, durationSec: Math.floor((Date.now() - began) / 1000) });
    const beat = async (): Promise<void> => {
      if (document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/api/play/heartbeat", { method: "POST", headers: { "Content-Type": "application/json" }, body: body() });
        session ??= ((await res.json()) as { playSessionId?: string }).playSessionId;
      } catch {
        /* counting plays must never disturb one */
      }
    };
    const last = (): void => void (session && navigator.sendBeacon("/api/play/heartbeat", new Blob([body()], { type: "application/json" })));
    void beat();
    const timer = setInterval(() => void beat(), HEARTBEAT_MS);
    window.addEventListener("pagehide", last, { signal });
    signal.addEventListener("abort", () => (clearInterval(timer), last()), { once: true });
  }
}

if (!customElements.get("game-player")) customElements.define("game-player", GamePlayer);
