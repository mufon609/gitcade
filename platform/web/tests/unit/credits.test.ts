import { describe, it, expect } from "vitest";
import { creditsOf, forkAuthors } from "@/lib/credits";

const REPO = "https://github.com/alice/racer.git";

describe("creditsOf", () => {
  it("lists authors in order, linking only to web pages and GitHub profiles", () => {
    const authors = ["Ann", { name: "Bo", url: "https://bo.dev" }, { name: "Cy", github: "cy" }, { name: "Dee", url: "javascript:alert(1)" }, { name: " " }, 7];
    expect(creditsOf({ authors }, REPO)).toEqual([
      { name: "Ann" },
      { name: "Bo", href: "https://bo.dev/" },
      { name: "Cy", href: "https://github.com/cy" },
      { name: "Dee", href: undefined },
    ]);
  });

  it("credits the repo's owner when the manifest lists nobody", () => {
    expect(creditsOf({ authors: [] }, REPO)).toEqual([{ name: "alice", href: "https://github.com/alice" }]);
  });
});

describe("forkAuthors", () => {
  it("puts the forker first and keeps everyone the original credits, once each", () => {
    expect(forkAuthors({ authors: ["Ann", { name: "Bob", github: "bob" }] }, REPO, "bob")).toEqual([{ name: "bob", github: "bob" }, "Ann"]);
    expect(forkAuthors({}, REPO, "bob")).toEqual([{ name: "bob", github: "bob" }, { name: "alice", github: "alice" }]);
  });
});
