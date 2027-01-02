// What the backend returns, as types. The backend is compiled against this same file, so it cannot
// drift from it. Routes and behavior: README.md. Every response also carries `ok: true`.

export interface Failure {
  ok: false;
  /** Written for the visitor: show it as it is. */
  error: string;
}

/** Credit for a game. `href` is absent when the author gave no link; it is always http(s). */
export interface Author {
  name: string;
  href?: string;
}

export interface GameRef {
  slug: string;
  name: string;
  authors: Author[];
}

export interface Picture {
  url: string;
  width: number;
  height: number;
}

/** Anything can be null: a game may be too new, could not be filmed, or came without a thumbnail. */
export interface GameMedia {
  /** The publisher's own picture for wherever the game is listed. Always 16:9 and at least 1280 wide. */
  thumbnail: Picture | null;
  /** A still of real gameplay, in the game's own shape (landscape, square or portrait). */
  cover: Picture | null;
  /** About six silent seconds of gameplay, made to loop. */
  clip: Picture | null;
  /** Only when the author supplied one. */
  icon: Picture | null;
}

/**
 * The shape a game is drawn at. A fixed one keeps it and shows bars in a box of another shape. "any" means it
 * fills whatever box it is given. Null when not known yet.
 */
export type GameShape = { width: number; height: number } | "any" | null;

export interface GameCard {
  slug: string;
  name: string;
  description: string;
  tags: string[];
  /** What it was made with: "gitcade-sdk", "phaser", "three.js", … */
  engine: string;
  authors: Author[];
  media: GameMedia;
  shape: GameShape;
  /** The game this one was forked from. */
  remixOf: GameRef | null;
  remixCount: number;
  plays: number;
  /** ISO date. */
  publishedAt: string;
}

/** GET /api/games */
export interface GameList {
  games: GameCard[];
  /** How many match in all, for paging. */
  total: number;
}

export type GameSort = "new" | "played" | "remixed";
export type GameKind = "all" | "originals" | "remixes";

/** GET /api/tags */
export interface TagList {
  tags: { tag: string; count: number }[];
}

/** LIVE: it can be played. BUILDING: its first build is running. FAILED: it has never built. */
export type BuildState = "LIVE" | "BUILDING" | "FAILED";

/** For a LIVE game: a newer version is building, or failed to. Players keep the last one that worked. */
export type GameUpdate = "BUILDING" | "FAILED" | null;

export interface Branch {
  name: string;
  /** How its latest build went. */
  state: BuildState | "UNBUILT";
  /** True once it has built, even while a newer build runs or after one failed. */
  playable: boolean;
  /** The branch the game is published from. */
  primary: boolean;
}

export interface GameDetail extends GameCard {
  state: BuildState;
  /** Only told to the owner. */
  update: GameUpdate;
  version: string;
  license: { code: string; assets: string };
  repoUrl: string;
  branch: string;
  branches: Branch[];
  controls: { input: string; action: string }[];
  viewer: { signedIn: boolean; isOwner: boolean };
}

/** GET /api/games/:slug/family */
export interface FamilyMember {
  slug: string;
  name: string;
  state: BuildState;
  /** Against its parent. Null for the top of the tree. */
  changes: { files: number; values: ConfigChange[] } | null;
}
export interface Family {
  /** Oldest first, ending with this game's parent. */
  ancestors: FamilyMember[];
  current: FamilyMember;
  /** Direct remixes, newest first. */
  remixes: FamilyMember[];
}

/** One balance number that differs. `before` or `after` is null when it was added or removed. */
export interface ConfigChange {
  key: string;
  before: string | number | boolean | null;
  after: string | number | boolean | null;
}

/** GET /api/compare */
export interface Comparison {
  a: CompareSide;
  b: CompareSide;
  /** Null when either game keeps no readable config. */
  changes: ConfigChange[] | null;
}
export interface CompareSide {
  slug: string;
  name: string;
  branch: string;
  playable: boolean;
}

/** GET /api/me */
export interface Me {
  user: null | {
    name: string;
    login: string;
    avatarUrl: string | null;
    /** Newest first, including games still building or failed. */
    games: OwnGame[];
  };
}
export interface OwnGame extends GameCard {
  state: BuildState;
  update: GameUpdate;
}

/** GET /api/games/:slug/build-status */
export interface BuildStatus {
  /** How the latest build is going, whatever players are being served meanwhile. */
  state: BuildState;
  /** Where a running or failed build is, in the worker's words. README.md says what each means. */
  stage: string | null;
  /** Everything the build printed. Plain text, and long. */
  logs: string | null;
}
