import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../repo.ts";
import { armEnvironment } from "./environment.ts";

describe("armEnvironment", () => {
  it("drops every PATH entry inside the checkout, one under a directory named ..cache included", () => {
    const entries = [
      REPO_ROOT,
      path.join(REPO_ROOT, "node_modules", ".bin"),
      path.join(REPO_ROOT, "..cache", "bin"),
      `${REPO_ROOT}-sibling/bin`,
      "/usr/bin",
    ];
    const env = armEnvironment({}, { base: { PATH: entries.join(path.delimiter) } });
    expect(env["PATH"]!.split(path.delimiter)).toEqual([
      `${REPO_ROOT}-sibling/bin`,
      "/usr/bin",
    ]);
  });
});
