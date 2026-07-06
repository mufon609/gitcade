/** Types for the menu generator (see gen-menu.mjs) — imported by the drift test. */
export interface MenuScene {
  id: string;
  size: { width: number; height: number };
  background: unknown;
  entities: Array<{ id: string; position: { x: number; y: number }; sprite: Record<string, unknown> } & Record<string, unknown>>;
  systems: unknown[];
  flow: { on: Record<string, string>; persist: string[] };
}
/** The whole menu scene as a pure function of the ordered level list. */
export function buildMenuScene(levels: string[]): MenuScene;
