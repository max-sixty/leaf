/** Repository CSS, JS, and HTML style-block linting (`dev/ts/commands/lint.ts`). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  lintLiteralTimeouts,
  lintNoSleepAssertions,
  lintPageScripts,
  lintRepoFiles,
  runtimeReach,
} from "./lint.ts";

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
    mkdirSync(path.join(root, "dev/ts/commands"), { recursive: true });
    const badServer = path.join(root, "server/agents/sleepy.test.ts");
    const badSpec = path.join(root, "tests/e2e/browser/sleepy.spec.ts");
    const badDev = path.join(root, "dev/ts/commands/sleepy.test.ts");
    writeFileSync(
      badServer,
      'function* t() {\n  yield* Effect.sleep("10 millis");\n  expect(1).toBe(1);\n}\nfunction u(waitUntilReady: any) {\n  return waitUntilReady(null, { timeoutMs: 50 });\n}\n',
    );
    writeFileSync(
      badSpec,
      'async function t(page: any, expect: any) {\n  await page.waitForTimeout(10);\n  expect(1).toBe(1);\n  await expect(page.locator("#x")).toBeHidden({ timeout: 1000 });\n}\n',
    );
    writeFileSync(
      badDev,
      "async function t(expect: any) {\n  await Bun.sleep(200);\n  expect(1).toBe(1);\n}\n",
    );
    const repoFindings = await Effect.runPromise(
      lintRepoFiles(root, [badServer, badSpec, badDev]).pipe(
        Effect.provide(BunServices.layer),
      ),
    );
    expect(repoFindings.map((f) => [f.code, f.at, f.values["line"]])).toEqual([
      ["test-no-sleep-assertion", "server/agents/sleepy.test.ts", 2],
      ["test-no-sleep-assertion", "tests/e2e/browser/sleepy.spec.ts", 2],
      ["test-literal-timeout", "tests/e2e/browser/sleepy.spec.ts", 4],
      ["test-no-sleep-assertion", "dev/ts/commands/sleepy.test.ts", 2],
    ]);
  });

  it("refuses nonzero literal timeouts in E2E tests and allows 0, named constants, and non-wait configs", () => {
    const bad = `
async function cases(page: any, context: any, expect: any, test: any) {
  await expect(page.locator(".beacon")).toBeHidden({ timeout: 1000 });
  await page.waitForFunction(() => true, null, { timeout: 5 * 1000 });
  await page.goto("/", { timeoutMs: 2_500 });
  context.setDefaultTimeout(10_000);
  page.setDefaultNavigationTimeout(30_000);
  test.setTimeout(5000);
  const wait = (timeout = 1500) => timeout;
  return wait;
}
`;
    const badFindings = lintLiteralTimeouts(bad, "tests/e2e/browser/bad.spec.ts");
    expect(badFindings.map((f) => f.code)).toEqual([
      "test-literal-timeout",
      "test-literal-timeout",
      "test-literal-timeout",
      "test-literal-timeout",
      "test-literal-timeout",
      "test-literal-timeout",
      "test-literal-timeout",
    ]);
    expect(badFindings.map((f) => f.values["line"])).toEqual([3, 4, 5, 6, 7, 8, 9]);

    const ok = `
const SERVED_TIMEOUT_MS = 120_000;
const HANDOVER_DEADLINE_MS = 240_000;
const nonWaitConfig = { retries: 3, timeout: 5000, timeoutMs: 1000 };
async function okCases(page: any, context: any, expect: any, test: any) {
  test.setTimeout(0);
  await expect(page.locator(".beacon")).toBeHidden({ timeout: 0 });
  await expect(page.locator(".beacon")).toBeVisible({ timeout: SERVED_TIMEOUT_MS });
  await page.goto("/", { timeout: HANDOVER_DEADLINE_MS });
  context.setDefaultTimeout(SERVED_TIMEOUT_MS);
  return nonWaitConfig;
}
`;
    expect(lintLiteralTimeouts(ok, "tests/e2e/browser/ok.spec.ts")).toEqual([]);
  });

  it("refuses page code written as text that names the runtime", () => {
    const reach = runtimeReach(`
interface HTMLScriptElement { lfReadiness?: () => null; readonly lfParts: string }
interface HTMLElementTagNameMap { "lf-chip": HTMLElement }
interface DocumentEventMap { "lf-layout": Event }
interface WindowEventMap { "pending-task": Event }
`);
    const bad = `
const READ = "document.currentScript.lfReadiness()";
const WAIT = \`(async () => { \${READ}; })()\`;
const WIDGET = \`
import { defineWidget } from "/runtime/effect-widget.js";
\`;
async function cases(page: any, serve: any, tag: string) {
  await page.evaluate("import('/runtime/widget-api.js')");
  await page.addInitScript({ content: "addEventListener('lf-layout', go)" });
  await page.waitForFunction("window." + "x.lfParts");
  await page.locator("p").evaluateAll(\`import(new URL("/probes/a.js", base).href)\`);
  await page.evaluate(WAIT);
  await serve({ files: { [\`page/widgets/\${tag}.js\`]: WIDGET } });
  await serve({ files: { "page/a.js": 'dispatchEvent(new Event("pending-task"))' } });
}
`;
    expect(
      lintPageScripts(bad, "tests/e2e/browser/bad.spec.ts", reach).map((f) => [
        f.code,
        f.values["line"],
      ]),
    ).toEqual(
      [2, 4, 8, 9, 10, 11, 14].map((line) => ["page-script-runtime-reach", line]),
    );

    const ok = `
const WIDGET = \`import { defineWidget } from "/runtime/effect-widget.js";\`;
async function okCases(page: any, serve: any, fixture: any, WIDGET2: string) {
  await page.evaluate(() => document.currentScript!.lfReadiness());
  await page.evaluate((name: string) => heard(name), "from '/runtime/a.js'");
  await page.evaluate("document.querySelector('lf-chip').lfReadinessOfMine");
  await serve('<script>addEventListener("lf-layout", go)</script>');
  await serve({ files: { "page/widgets/lf-a.js": fixture("a"), "page/a.html": WIDGET } });
  await page.evaluate(page.WIDGET);
}
`;
    expect(lintPageScripts(ok, "tests/e2e/browser/ok.spec.ts", reach)).toEqual([]);
    expect(() => runtimeReach("interface Window { other: string }")).toThrow(
      "declares no lf property or no event",
    );
  });

  it("reads hand-written page scripts and Python tools' for names of the runtime", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "leaf-lint-reach-"));
    tempDirs.push(root);
    const files: ReadonlyArray<readonly [name: string, source: string]> = [
      // The names are `runtime-globals.ts`'s own.
      [
        "tests/some_watch.js",
        "/* a comment on\n * `lf-layout` */\nel.lfReadiness(); // el.lfParts\n",
      ],
      ["dev/leaf_dev/tool.py", "page.evaluate(\"import('/runtime/widget-api.js')\")\n"],
      [
        "dev/leaf_dev/in_page/typed.js",
        'import { a } from "/runtime/widget-api.js";\n',
      ],
      ["dev/ts/commands/tool.ts", 'page.evaluate("root.lfDrawn");\n'],
      ["server/a.ts", 'page.evaluate("root.lfDrawn");\n'],
    ];
    const paths = files.map(([name, source]) => {
      const file = path.join(root, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, source);
      return file;
    });
    const findings = await Effect.runPromise(
      lintRepoFiles(root, paths).pipe(Effect.provide(BunServices.layer)),
    );
    expect(findings.map((f) => [f.code, f.at, f.values["line"]])).toEqual([
      ["page-script-runtime-reach", "tests/some_watch.js", 3],
      ["page-script-runtime-reach", "dev/leaf_dev/tool.py", 1],
      ["page-script-runtime-reach", "dev/ts/commands/tool.ts", 1],
    ]);
  });
});
