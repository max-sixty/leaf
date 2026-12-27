/** Unit tests for canonical arm extraction, base resolution, env scrubbing, and error formatting. */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Cause, Effect, Exit } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  armCommit,
  armEnvironment,
  type Arms,
  armSource,
  describeArms,
  extractCommittedArm,
  runArmLeaf,
} from "./arms.ts";
import { REPO_ROOT } from "./repo.ts";
import { formatTraceback, said } from "./visits.ts";

const tempDirs: Array<string> = [];
const makeTemp = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "leaf-arms-test-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

const run = <A, E>(eff: Effect.Effect<A, E, BunServices.BunServices>) =>
  Effect.runPromise(eff.pipe(Effect.provide(BunServices.layer)));

describe("arms", () => {
  it("extracts a committed arm while retaining /dev/** despite export-ignore", async () => {
    const scratch = makeTemp();
    const headSha = await run(armCommit("HEAD"));
    expect(headSha).toMatch(/^[0-9a-f]{40}$/);

    const extracted = await run(extractCommittedArm(headSha, scratch));
    expect(existsSync(path.join(extracted, "bin", "leaf"))).toBe(true);
    expect(existsSync(path.join(extracted, "dev", "leaf-dev"))).toBe(true);
  });

  it("refuses unknown commit refs and formats arm descriptions", async () => {
    const exit = await Effect.runPromiseExit(
      armCommit("not-a-real-ref-xyz").pipe(Effect.provide(BunServices.layer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(describeArms({ base: "b".repeat(40), head: "a".repeat(40) })).toBe(
      "base bbbbbbbbbb vs head aaaaaaaaaa",
    );
    expect(describeArms({ head: "a".repeat(40) })).toBe("head aaaaaaaaaa");
  });

  it("resolves --authored armSource inside checkout and refuses outside paths", async () => {
    const scratch = makeTemp();
    const baseDir = path.join(scratch, "base-arm");
    const arms: Arms = {
      base: { directory: baseDir, commit: "b".repeat(40) },
      head: { directory: REPO_ROOT, commit: "a".repeat(40) },
    };
    const example = path.join(REPO_ROOT, "examples", "review-a-plan.html");
    const baseExample = path.join(baseDir, "examples", "review-a-plan.html");
    const fs = await import("node:fs");
    fs.mkdirSync(path.dirname(baseExample), { recursive: true });
    writeFileSync(baseExample, "<!doctype html>", "utf8");

    expect(await run(armSource(arms, "head", example, true))).toBe(example);
    expect(await run(armSource(arms, "base", example, false))).toBe(example);
    expect(await run(armSource(arms, "base", example, true))).toBe(baseExample);

    const outside = await Effect.runPromiseExit(
      armSource(arms, "base", path.join(scratch, "outside.html"), true).pipe(
        Effect.provide(BunServices.layer),
      ),
    );
    expect(Exit.isFailure(outside)).toBe(true);

    const missing = await Effect.runPromiseExit(
      armSource(
        arms,
        "base",
        path.join(REPO_ROOT, "examples", "nonexistent-new-example.html"),
        true,
      ).pipe(Effect.provide(BunServices.layer)),
    );
    expect(Exit.isFailure(missing)).toBe(true);
  });

  it("generates examples/corpus.html for a base arm under --authored", async () => {
    const scratch = makeTemp();
    const baseDir = path.join(scratch, "base");
    const examplesDir = path.join(baseDir, "examples");
    const docsDir = path.join(baseDir, "docs");
    const fs = await import("node:fs");
    fs.mkdirSync(examplesDir, { recursive: true });
    fs.mkdirSync(docsDir, { recursive: true });
    writeFileSync(
      path.join(docsDir, "examples.html"),
      "<!doctype html><html><body></body></html>",
      "utf8",
    );
    writeFileSync(path.join(examplesDir, "layer.json"), '["reading"]', "utf8");
    writeFileSync(
      path.join(examplesDir, "mini.html"),
      '<!doctype html><html><head><title>Mini</title></head><body><main><p id="m1">Hi</p></main></body></html>',
      "utf8",
    );

    const arms: Arms = {
      base: { directory: baseDir, commit: "b".repeat(40) },
      head: { directory: REPO_ROOT, commit: "a".repeat(40) },
    };
    const resolved = await run(
      armSource(arms, "base", path.join(REPO_ROOT, "examples", "corpus.html"), true),
    );
    expect(resolved).toBe(path.join(baseDir, "examples", "corpus.html"));
    expect(existsSync(resolved)).toBe(true);
  });

  it("surfaces leaf's diagnostic first in said() and full details in formatTraceback()", async () => {
    const scratch = makeTemp();
    const pageDir = path.join(scratch, "bad-page");
    await run(runArmLeaf(REPO_ROOT, scratch, ["page", "init", pageDir]));
    writeFileSync(
      path.join(pageDir, "index.html"),
      '<!doctype html><html><body><p id="dup">a</p><p id="dup">b</p></body></html>',
      "utf8",
    );
    const exit = await Effect.runPromiseExit(
      runArmLeaf(REPO_ROOT, scratch, [
        "page",
        "stamp",
        pageDir,
        "--text",
        "dup test",
      ]).pipe(Effect.provide(BunServices.layer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const err = Cause.squash(exit.cause);
      expect(said(err)).toContain("duplicate");
      expect(formatTraceback(err)).toContain("duplicate");
      expect(formatTraceback(err)).toContain("exited");
    }
  });

  it("scrubs parent agent identity variables from armEnvironment", () => {
    const env = armEnvironment({ LEAF_TEST_FLAG: "1" });
    expect(env["LEAF_TEST_FLAG"]).toBe("1");
    expect(env["LEAF_RENDER_VIEWPORT"]).toBe("fixed");
    expect(env["CLAUDECODE"]).toBeUndefined();
    expect(env["ANTIGRAVITY_CONVERSATION_ID"]).toBeUndefined();
  });
});
