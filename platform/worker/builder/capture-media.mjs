// A built game's pictures: the thumbnail its publisher supplied for wherever it is listed, and a still and a
// short gameplay clip of the game itself.
//
// Runs in the builder container after a successful build (no network). Files the author put in
// `media/` win. Otherwise a simple player presses keys and clicks for a few seconds while the
// page is filmed, and one frame becomes the picture. Filming the page, not the canvas,
// shows what a player sees: overlays included, whatever the game is drawn with.
//
// A game without a picture is still a good build, so filming never fails one. A thumbnail of the wrong
// shape does (thumbnail.mjs): the publisher meant it to be seen, and the message says what to change.
//
// Usage: node capture-media.mjs <distDir> <repoDir>   → <distDir>/_media/{thumbnail,cover,clip,icon}.*, media.json
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { serve } from "./serve-dist.mjs";
import { thumbnailProblem } from "./thumbnail.mjs";

const puppeteer = createRequire("/usr/local/lib/node_modules/_resolver.cjs")("puppeteer-core");
const [dist, repo] = process.argv.slice(2).map((p) => path.resolve(p));
const out = path.join(dist, "_media");

const WARM_UP_MS = 2500; // past the title screen and into play
const FILM_MS = 11_000; // filmed, so there is something to choose from
const CLIP_MS = 6000; // kept: the liveliest stretch of it
const FPS = 20;
const BUDGET_MS = 150_000; // a heavy 3D game gets a shorter clip, not a longer build
const SLOW_FRAME_MS = 600;
const MAX_WIDTH = 720;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["ignore", "ignore", "inherit"] });

/** What an author may supply, and the largest size that still makes sense on a card. */
const SUPPLIED = {
  thumbnail: { types: ["webp", "png", "jpg", "jpeg"], max: Infinity }, // its own limits are checked below
  cover: { types: ["webp", "png", "jpg", "jpeg"], max: 2_000_000 },
  clip: { types: ["mp4", "webm"], max: 8_000_000 },
  icon: { types: ["webp", "png", "jpg", "jpeg"], max: 500_000 },
};

function supplied(kind) {
  const { types, max } = SUPPLIED[kind];
  for (const type of types) {
    const file = path.join(repo, "media", `${kind}.${type}`);
    // lstat: a symlink could point anywhere, so only a real file counts.
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    if (stat.size <= max) return file;
    console.log(`[media] media/${kind}.${type} is over ${max / 1e6} MB, so it was not used`);
  }
  return null;
}

/**
 * Runs in the page before the game does: a clock that moves only when told. Filming in real time
 * would show however slow this machine draws; stepping the clock gives every clip a steady rate.
 */
function steppedClock() {
  const began = Date.now();
  let now = 0;
  let id = 0;
  const frames = new Map();
  const timers = new Map();
  const RealDate = Date;
  performance.now = () => now;
  window.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [began + now]));
    }
    static now() {
      return began + now;
    }
  };
  window.requestAnimationFrame = (run) => (frames.set(++id, run), id);
  window.cancelAnimationFrame = (n) => void frames.delete(n);
  const timer = (every) => (run, ms = 0, ...args) => (timers.set(++id, { run, args, at: now + ms, every: every && Math.max(ms, 1) }), id);
  window.setTimeout = timer(false);
  window.setInterval = timer(true);
  window.clearTimeout = window.clearInterval = (n) => void timers.delete(n);
  const attempt = (run, ...args) => {
    try {
      if (typeof run === "function") run(...args);
    } catch (e) {
      console.error(e);
    }
  };
  window.__step = (ms) => {
    now += ms;
    for (const [n, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
      if (t.at > now || !timers.has(n)) continue;
      if (t.every) t.at = now + t.every;
      else timers.delete(n);
      attempt(t.run, ...t.args);
    }
    const due = [...frames.values()];
    frames.clear();
    for (const run of due) attempt(run, now);
  };
}

/** Mashes the controls most games use. Seeded, so a rebuild films the same play. */
function player(page, view) {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const opening = ["Enter", "Space"];
  let held = null;
  let until = 0;
  const click = (x, y) => page.mouse.click(view.width * x, view.height * y);
  return async (at) => {
    if (at < until) return;
    if (held) await page.keyboard.up(held);
    held = null;
    if (opening.length) {
      held = opening.shift();
      until = at + 150;
      if (!opening.length) await click(0.5, 0.5);
    } else {
      held = pick(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowRight", "Space"]);
      until = at + 120 + random() * 380;
      if (random() < 0.35) await click(0.2 + 0.6 * random(), 0.2 + 0.6 * random());
    }
    await page.keyboard.down(held);
  };
}

/**
 * How a game draws. `shape` is fixed, or "any" when it fills whatever window it gets, or null when it draws
 * without a canvas. `rigid` means it stays the same size in pixels, so a smaller window would cut it off.
 * Told apart by looking at it in a wide window and then in a small square one.
 */
async function drawingOf(page, view) {
  const drawn = () =>
    page.evaluate(() => {
      const boxes = [...document.querySelectorAll("canvas")].map((c) => c.getBoundingClientRect());
      const big = boxes.sort((a, b) => b.width * b.height - a.width * a.height)[0];
      return big && big.height > 200 ? { width: Math.round(big.width), height: Math.round(big.height) } : null;
    });
  const wide = await drawn();
  const side = view.height / 2;
  await page.setViewport({ width: side, height: side });
  await sleep(200);
  const small = await drawn();
  await page.setViewport(view);
  await sleep(200);
  const is = (box, w, h) => box && Math.abs(box.width - w) <= 2 && Math.abs(box.height - h) <= 2;
  if (is(wide, view.width, view.height) && is(small, side, side)) return { shape: "any", rigid: false };
  return { shape: wide, rigid: Boolean(wide && is(small, wide.width, wide.height)) };
}

/** Open the game to learn how it draws and, when asked, play it and film it: one { file, bytes } per clip frame. */
async function visit(dir, filming) {
  const server = await serve(dist);
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROMIUM_BIN || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-dev-shm-usage", "--mute-audio"],
  });
  try {
    const page = await browser.newPage();
    let view = { width: 1280, height: 720 };
    await page.setViewport(view);
    await page.evaluateOnNewDocument(steppedClock);
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: "load", timeout: 30000 });
    const step = (ms) => page.evaluate((n) => window.__step(n), ms);
    // Art loads in real time, whatever the game's clock says.
    for (let i = 0; i < 10; i++) {
      await step(1);
      await sleep(80);
    }
    const { shape, rigid } = await drawingOf(page, view);
    if (!filming) return { shape, rigid, frames: [] };
    // Film at the game's own shape, so a 4:3 or portrait game has no bars down its sides.
    if (shape && shape !== "any") {
      view = { width: 2 * Math.round(Math.min(1280, (720 * shape.width) / shape.height) / 2), height: 720 };
      await page.setViewport(view);
    }
    // Without a graphics card a heavy 3D game can take a second a frame. A quarter of the pixels is
    // plenty for a card, and far quicker to draw.
    const draw = async () => {
      const began = Date.now();
      await step(1);
      await page.screenshot({ type: "jpeg" });
      return Date.now() - began;
    };
    await draw(); // the first one also pays for setting up
    if ((await draw()) > SLOW_FRAME_MS) {
      view = { width: 2 * Math.round(view.width / 4), height: 2 * Math.round(view.height / 4) };
      await page.setViewport(view);
      console.log(`[media] slow to draw here, so filming at ${view.width}x${view.height}`);
    }
    const act = player(page, view);
    const frames = [];
    const frameMs = 1000 / FPS;
    const deadline = Date.now() + BUDGET_MS;
    for (let at = 0; at < WARM_UP_MS + FILM_MS && Date.now() < deadline; at += frameMs) {
      await act(at);
      // Two short steps rather than one long one: many games cap how far a single frame may jump.
      await step(frameMs / 2);
      await step(frameMs / 2);
      if (at < WARM_UP_MS) continue;
      const file = path.join(dir, `${String(frames.length).padStart(4, "0")}.jpg`);
      const shot = await page.screenshot({ type: "jpeg", quality: 92, optimizeForSpeed: true });
      fs.writeFileSync(file, shot);
      frames.push({ file, bytes: shot.length });
    }
    return { shape, rigid, frames };
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
}

/**
 * The stretch worth showing, and a single frame that stands for it. A nearly empty screen (a title, "game
 * over") compresses to almost nothing, so bytes are a fair measure of how much is going on.
 */
function highlights(frames) {
  const length = Math.min(frames.length, (CLIP_MS / 1000) * FPS);
  let best = 0;
  let start = 0;
  let sum = 0;
  frames.forEach((f, i) => {
    sum += f.bytes - (i >= length ? frames[i - length].bytes : 0);
    if (i >= length - 1 && sum > best) [best, start] = [sum, i - length + 1];
  });
  const clip = frames.slice(start, start + length);
  // The most ordinary frame of that stretch. The fullest one is often a flash or a result screen.
  const middle = clip.map((f) => f.bytes).sort((a, b) => a - b)[Math.floor(length / 2)];
  const still = clip.find((f) => f.bytes === middle) ?? null;
  return { start, length, still };
}

const size = (file) => {
  const [width, height] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file], { encoding: "utf8" }).trim().split(",").map(Number);
  return { width, height };
};

const thumbnail = supplied("thumbnail");
if (thumbnail) {
  let picture = null;
  try {
    picture = size(thumbnail); // throws, or gives NaN, for a file that is not a picture
  } catch {}
  const problem = picture?.width > 0
    ? thumbnailProblem({ ...picture, bytes: fs.statSync(thumbnail).size })
    : "could not be read as a picture. Save it again as PNG, WebP or JPEG.";
  if (problem) {
    console.error(`ERROR: media/${path.basename(thumbnail)} ${problem}`);
    process.exit(1);
  }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), "media-"));
try {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const own = { thumbnail, cover: supplied("cover"), clip: supplied("clip"), icon: supplied("icon") };
  const media = {};
  for (const [kind, file] of Object.entries(own)) {
    if (!file) continue;
    const name = kind + path.extname(file);
    fs.copyFileSync(file, path.join(out, name));
    media[kind] = { file: name, ...size(file) };
  }
  const { shape, rigid, frames } = await visit(work, !media.cover || !media.clip);
  if (shape) media.shape = shape;
  if (rigid) media.rigid = true;
  if (frames.length > 0) {
    const { start, length, still } = highlights(frames);
    const fit = `scale='min(${MAX_WIDTH},iw)':-2`;
    if (!media.cover && still) {
      ffmpeg("-i", still.file, "-vf", `scale='min(1280,iw)':-2`, "-c:v", "libwebp", "-quality", "82", path.join(out, "cover.webp"));
      media.cover = { file: "cover.webp", ...size(path.join(out, "cover.webp")) };
    }
    if (!media.clip && length >= 2 * FPS) {
      ffmpeg("-framerate", String(FPS), "-start_number", String(start), "-i", path.join(work, "%04d.jpg"), "-frames:v", String(length), "-vf", `${fit},format=yuv420p`, "-c:v", "libx264", "-preset", "slow", "-crf", "28", "-movflags", "+faststart", "-an", path.join(out, "clip.mp4"));
      media.clip = { file: "clip.mp4", ...size(path.join(out, "clip.mp4")) };
    }
    console.log(`[media] filmed ${frames.length} frames`);
  }
  fs.writeFileSync(path.join(out, "media.json"), JSON.stringify(media));
  console.log(`[media] shape: ${shape === "any" ? shape : shape ? `${shape.width}x${shape.height}` : "unknown"}${rigid ? ", whatever the window" : ""}`);
  for (const [kind, m] of Object.entries(media).filter(([, m]) => m.file)) console.log(`[media] ${kind}: ${m.file} ${m.width}x${m.height}, ${Math.round(fs.statSync(path.join(out, m.file)).size / 1024)} KB`);
} catch (e) {
  console.log(`[media] no picture or clip this time: ${e?.message ?? e}`);
  // Say so in the file too, or an older build's pictures would go on being shown.
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "media.json"), "{}");
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
