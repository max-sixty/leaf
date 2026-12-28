/** Smoke test for what `pnpm run eval:legibility` captures before it asks a model. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { REPO_ROOT } from "./lib/repo.ts";

const out = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-legibility-"));
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

interface LegibilityTest {
  readonly vars: { readonly image: string };
  readonly metadata: {
    readonly mode: "reading" | "discovery";
    readonly view: string;
    readonly numbered_image?: string;
    readonly controls: ReadonlyArray<unknown>;
    readonly tasks?: ReadonlyArray<unknown>;
  };
}

it("captures real views and their controls' accessibility-tree names", () => {
  const views = path.join(REPO_ROOT, "evals", "control-legibility", "views.ts");
  const run = spawnSync(process.execPath, [views, "--out", out], { encoding: "utf8" });
  expect(run.status, run.stderr).toBe(0);

  const tests = JSON.parse(
    fs.readFileSync(path.join(out, "tests.json"), "utf8"),
  ) as ReadonlyArray<LegibilityTest>;
  const reading = tests.filter(({ metadata }) => metadata.mode === "reading");
  const discovery = tests.filter(({ metadata }) => metadata.mode === "discovery");
  expect(reading).not.toHaveLength(0);
  expect(reading.map(({ metadata }) => metadata.view)).toEqual(
    discovery.map(({ metadata }) => metadata.view),
  );

  for (const [index, { vars, metadata }] of reading.entries()) {
    const found = discovery[index]!;
    const [numbered, clean] = [vars.image, found.vars.image];
    expect(clean).not.toBe(numbered);
    expect(found.metadata.numbered_image).toBe(numbered);
    for (const image of [clean, numbered]) {
      const bytes = fs.readFileSync(image);
      expect(bytes.length).toBeGreaterThan(1024);
      expect(bytes.subarray(0, 8).toString("latin1")).toBe("\x89PNG\r\n\x1a\n");
    }
    expect(metadata.controls).not.toHaveLength(0);
    expect(found.metadata.tasks).not.toHaveLength(0);
  }
});
