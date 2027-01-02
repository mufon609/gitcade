// The thumbnail a publisher supplies: one shape for every game, so a list of them lines up.
import { describe, expect, it } from "vitest";
import { thumbnailProblem } from "../builder/thumbnail.mjs";

describe("a supplied thumbnail", () => {
  it("is 16:9 and at least 1280 wide, with a little rounding allowed, and the refusal says what to change", () => {
    for (const [width, height] of [[1280, 720], [1366, 768], [1920, 1080]]) expect(thumbnailProblem({ width, height, bytes: 1 })).toBeNull();
    expect(thumbnailProblem({ width: 1024, height: 1024, bytes: 1 })).toMatch(/1024×1024, not 16:9\. Make it 1280×720/);
    expect(thumbnailProblem({ width: 1792, height: 1024, bytes: 1 })).toMatch(/not 16:9/);
    expect(thumbnailProblem({ width: 640, height: 360, bytes: 1 })).toMatch(/at least 1280×720/);
    expect(thumbnailProblem({ width: 1280, height: 720, bytes: 2_000_001 })).toMatch(/under 2 MB/);
  });
});
