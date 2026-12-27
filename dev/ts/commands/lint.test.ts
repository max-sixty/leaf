/** Repository CSS, JS, and HTML style-block linting (`dev/ts/commands/lint.ts`). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { lintNoSleepAssertions, lintRepoFiles } from "./lint.ts";

const tempDirs: Array<string> = [];
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("lint", () => {
  it("reports HTML style-block line numbers and JS violations, and accepts clean files", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "leaf-lint-test-"));
    tempDirs.push(root);
    mkdirSync(path.join(root, "examples"), { recursive: true });

    const htmlPath = path.join(root, "examples/demo.html");
    writeFileSync(
      htmlPath,
      "<!doctype html>\n<html>\n<head>\n<style>\nlf-chip:defined { color: red; }\n</style>\n</head>\n</html>\n",
    );
    const badJs = path.join(root, "examples/bad.js");
    writeFileSync(
      badJs,
      "export const bad = (h, items) => h.div.children(...items);\n",
    );
    const okJs = path.join(root, "examples/ok.js");
    writeFileSync(okJs, "export const ok = (h, items) => h.div.children(items);\n");

    const findings = await Effect.runPromise(
      lintRepoFiles(root, [htmlPath, badJs, okJs]).pipe(
        Effect.provide(BunServices.layer),
      ),
    );
    expect(findings.map((f) => f.code)).toEqual([
      "css-no-defined-pseudo",
      "js-children-spread",
    ]);
    expect(findings[0]!.values["line"]).toBe(5);
    expect(findings[0]!.text).toContain("examples/demo.html:5:");
  });

  it("refuses assertions resting on sleeps in TS tests and allows poll loops and spaced actions", async () => {
    const bad = `
import { Effect } from "effect";
async function cases(page: any, expect: any, assert: any, TestClock: any) {
  Effect.gen(function* () {
    yield* Effect.sleep("50 millis");
    assert.strictEqual(1, 1);
  });
  Effect.gen(function* () {
    yield* TestClock.withLive(Effect.sleep("20 millis"));
    const got = 1;
    expect(got).toBe(1);
  });
  await page.waitForTimeout(100);
  await expect(page.locator("#x")).toBeVisible();
  async function helper() {
    await Bun.sleep(10);
    return 42;
  }
  return helper;
}
`;
    const badFindings = lintNoSleepAssertions(bad, "server/a.test.ts");
    expect(badFindings.map((f) => f.code)).toEqual([
      "test-no-sleep-assertion",
      "test-no-sleep-assertion",
      "test-no-sleep-assertion",
      "test-no-sleep-assertion",
    ]);
    expect(badFindings.map((f) => f.values["line"])).toEqual([5, 9, 13, 16]);

    const ok = `
async function okCases(ready: any, write: any, adjust: any, assert: any) {
  while (!(await ready())) {
    await Bun.sleep(20);
  }
  assert.strictEqual(1, 1);
  await Bun.sleep(20);
  await write();
  assert.strictEqual(1, 1);
  await TestClock.withLive(Effect.sleep("10 millis"));
  await adjust();
  assert.strictEqual(1, 1);
}
`;
    expect(lintNoSleepAssertions(ok, "server/ok.test.ts")).toEqual([]);

    const root = mkdtempSync(path.join(os.tmpdir(), "leaf-lint-ts-"));
    tempDirs.push(root);
    mkdirSync(path.join(root, "server/agents"), { recursive: true });
    mkdirSync(path.join(root, "tests/e2e/browser"), { recursive: true });
    const badServer = path.join(root, "server/agents/sleepy.test.ts");
    const badSpec = path.join(root, "tests/e2e/browser/sleepy.spec.ts");
    writeFileSync(
      badServer,
      'function* t() {\n  yield* Effect.sleep("10 millis");\n  expect(1).toBe(1);\n}\n',
    );
    writeFileSync(
      badSpec,
      "async function t(page: any) {\n  await page.waitForTimeout(10);\n  expect(1).toBe(1);\n}\n",
    );
    const repoFindings = await Effect.runPromise(
      lintRepoFiles(root, [badServer, badSpec]).pipe(Effect.provide(BunServices.layer)),
    );
    expect(repoFindings.map((f) => [f.code, f.at, f.values["line"]])).toEqual([
      ["test-no-sleep-assertion", "server/agents/sleepy.test.ts", 2],
      ["test-no-sleep-assertion", "tests/e2e/browser/sleepy.spec.ts", 2],
    ]);
  });
});
