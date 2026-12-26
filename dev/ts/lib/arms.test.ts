/** Unit tests for canonical arm extraction, base resolution, and env scrubbing. */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Exit } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  armCommit,
  armEnvironment,
  armSource,
  chooseArms,
  describeArms,
  extractCommittedArm,
} from "./arms.ts";
import { REPO_ROOT } from "./repo.ts";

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
    expect(
      describeArms({
        base: { directory: "/b", commit: "b".repeat(40) },
        head: { directory: "/h", commit: "a".repeat(40) },
      }),
    ).toBe("base bbbbbbbbbb vs head aaaaaaaaaa");
    expect(describeArms({ head: "a".repeat(40) })).toBe("head aaaaaaaaaa");
  });

  it("resolves --authored armSource inside checkout and refuses outside paths", async () => {
    const scratch = makeTemp();
    const arms = await run(
      chooseArms("HEAD", scratch, {
        paths: ["bin/leaf", "examples"],
        ensureTypescript: false,
        verifyLauncher: false,
      }),
    );
    const example = path.join(REPO_ROOT, "examples", "review-a-plan.html");
    expect(await run(armSource(arms, "head", example, true))).toBe(example);
    expect(await run(armSource(arms, "base", example, false))).toBe(example);
    expect(await run(armSource(arms, "base", example, true))).toBe(
      path.join(arms.base!.directory, "examples", "review-a-plan.html"),
    );

    const outside = await Effect.runPromiseExit(
      armSource(arms, "base", path.join(scratch, "outside.html"), true).pipe(
        Effect.provide(BunServices.layer),
      ),
    );
    expect(Exit.isFailure(outside)).toBe(true);
  });

  it("scrubs parent agent identity variables from armEnvironment", () => {
    const env = armEnvironment({ LEAF_TEST_FLAG: "1" });
    expect(env["LEAF_TEST_FLAG"]).toBe("1");
    expect(env["LEAF_RENDER_VIEWPORT"]).toBe("fixed");
    expect(env["CLAUDECODE"]).toBeUndefined();
    expect(env["ANTIGRAVITY_CONVERSATION_ID"]).toBeUndefined();
  });
});
