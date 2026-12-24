/**
 * Real-Chromium end-to-end tests for `server/render/*` and the
 * `bin/leaf page _render-check` URL-on-stdin handoff command.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { launchBrowser } from "../platform/playwright";
import { pluginRoot } from "../storage/files";
import { withHoldingPresses } from "./console";
import {
  closeRenderPage,
  openRenderPage,
  PageNotReadyError,
  ProbeTimeoutError,
  tryPlaywright,
  waitForProbe,
  waitUntilReady,
} from "./probes";
import { renderPage, renderRevision } from "./version";

const runLeaf = (
  root: string,
  args: ReadonlyArray<string>,
  options?: {
    readonly stdin?: string | undefined;
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  },
) =>
  Effect.promise(async () => {
    const proc = Bun.spawn([`${root}/bin/leaf`, ...args], {
      stdin: options?.stdin !== undefined ? new TextEncoder().encode(options.stdin) : "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...Bun.env, ...options?.env },
    });
    if (options?.stdin === undefined && proc.stdin && typeof proc.stdin !== "number") {
      await proc.stdin.end();
    }
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, exitCode };
  });

describe("render/check end-to-end (real Chromium)", () => {
  it.live("handles cancel and empty stdin on `bin/leaf page _render-check` cleanly", () =>
    Effect.gen(function* () {
      const root = yield* pluginRoot();
      const canceled = yield* runLeaf(root, ["page", "_render-check"], {
        stdin: '{"mode":"cancel"}\n',
      });
      assert.strictEqual(canceled.exitCode, 0, canceled.stderr);
      assert.deepStrictEqual(JSON.parse(canceled.stdout), {
        ok: true,
        mode: "cancel",
      });

      const empty = yield* runLeaf(root, ["page", "_render-check"], {
        stdin: "",
      });
      assert.strictEqual(empty.exitCode, 0, empty.stderr);
      assert.deepStrictEqual(JSON.parse(empty.stdout), {
        ok: true,
        mode: "cancel",
      });
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("runs `bin/leaf page check --render` end-to-end, saves screens, and refuses render faults", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-render-e2e-" });
        const stateHome = pathService.join(tmp, "state");
        const pageDir = pathService.join(tmp, "page");
        const env = {
          XDG_STATE_HOME: stateHome,
          LEAF_RENDER_VIEWPORT: "fixed",
          LEAF_RENDER_PASS: "off",
        };

        const init = yield* runLeaf(root, ["page", "init", pageDir], { env });
        assert.strictEqual(init.exitCode, 0, init.stdout + init.stderr);

        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          `<!doctype html>
<html lang="en">
<head><title>Clean Check</title></head>
<body>
<main class="layout-column">
  <h1 id="title">Clean Check</h1>
  <p id="intro">Plain words that render cleanly at every width.</p>
</main>
</body>
</html>
`,
        );

        const clean = yield* runLeaf(
          root,
          ["page", "check", pageDir, "--render"],
          { env },
        );
        assert.strictEqual(clean.exitCode, 0, clean.stdout + clean.stderr);
        const cleanReport = JSON.parse(clean.stdout);
        assert.strictEqual(cleanReport.status, 0);
        assert.deepStrictEqual(cleanReport.browser.asked, [
          "page code",
          "render check",
        ]);
        assert.deepStrictEqual(cleanReport.browser.ran, [
          "page code",
          "render check",
        ]);
        const screensDir = cleanReport.browser.screens.directory as string;
        const screenFiles = yield* fs.readDirectory(screensDir);
        assert.include(screenFiles, "desktop-1280px-1.png");
        assert.include(screenFiles, "widest-1920px.png");
        assert.include(screenFiles, "phone-390px-1.png");

        // Now break the page with a throwing script — plain check and --render must refuse.
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          `<!doctype html>
<html lang="en">
<head><title>Broken Check</title></head>
<body>
<main class="layout-column">
  <h1 id="title">Broken Check</h1>
  <script type="module">throw new Error("render-check-boom");</script>
</main>
</body>
</html>
`,
        );

        const broken = yield* runLeaf(
          root,
          ["page", "check", pageDir, "--render"],
          { env },
        );
        assert.strictEqual(broken.exitCode, 1, broken.stdout + broken.stderr);
        const brokenReport = JSON.parse(broken.stdout);
        assert.strictEqual(brokenReport.status, 1);
        assert.isTrue(
          brokenReport.findings.some(
            (f: { code: string; text: string }) =>
              f.code === "page-report" && f.text.includes("render-check-boom"),
          ),
        );
      }),
    ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("enforces stage hooks (`rendering` aborts, `pageSettled`/`arrived` continue) and `withHoldingPresses`", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-render-hooks-" });
        const stateHome = pathService.join(tmp, "state");
        const pageDir = pathService.join(tmp, "page");
        const env = {
          XDG_STATE_HOME: stateHome,
          LEAF_RENDER_VIEWPORT: "fixed",
          LEAF_RENDER_PASS: "off",
        };

        yield* runLeaf(root, ["page", "init", pageDir], { env });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          `<!doctype html>
<html lang="en">
<head><title>Hook Test</title></head>
<body><main class="layout-column"><h1 id="h">Hook Test</h1><p id="p">Body.</p></main></body>
</html>
`,
        );
        const served = yield* runLeaf(root, ["server", "start", pageDir], { env });
        assert.strictEqual(served.exitCode, 0, served.stdout + served.stderr);
        const pageUrl = JSON.parse(served.stdout).url as string;

        yield* Effect.gen(function* () {
          const { browser } = yield* launchBrowser();

          // 1. A `rendering` stage failure stops immediately (`complete: false`).
          const renderingAbort = yield* renderPage(browser, pageUrl, {
            viewport: { width: 1200, height: 900 },
            servedTimeoutMs: 5_000,
            hooks: {
              waitUntilReady: (target, state, opts) =>
                opts?.through === "upgraded"
                  ? waitUntilReady(target, state, opts)
                  : Effect.fail(
                      new PageNotReadyError({
                        stage: "rendering",
                        message: "held rendering",
                      }),
                    ),
            },
          });
          assert.isFalse(renderingAbort.complete);
          assert.deepStrictEqual(
            renderingAbort.findings.map((f) => [f.code, f.values]),
            [["not-ready", { stage: "rendering", error: "held rendering" }]],
          );

          // 2. A `pageSettled` timeout continues and completes (`complete: true`).
          const settledTimeout = yield* renderPage(browser, pageUrl, {
            viewport: { width: 1200, height: 900 },
            servedTimeoutMs: 5_000,
            hooks: {
              waitForProbe: (target, name, args, opts) =>
                name === "pageSettled"
                  ? Effect.fail(new ProbeTimeoutError({ message: "held moving" }))
                  : waitForProbe(target, name, args, opts),
            },
          });
          assert.isTrue(settledTimeout.complete);

          // 3. `withHoldingPresses` intercepts non-error `/api/event` posts and answers 200 on exit.
          const page = yield* openRenderPage(browser);
          yield* Effect.gen(function* () {
            yield* tryPlaywright(() => page.goto(pageUrl));
            yield* waitUntilReady(page, undefined, { fixedServer: true });
            yield* withHoldingPresses(
              page,
              tryPlaywright(async () => {
                const reqPromise = page.waitForRequest("**/api/event");
                await page.evaluate(() => {
                  const g = globalThis as typeof globalThis & {
                    window: Record<string, unknown>;
                  };
                  g.window["__heldAnswer"] = g
                    .fetch("/api/event", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        kind: "action",
                        widget: "tuner",
                        verb: "tune",
                      }),
                    })
                    .then((response) => response.status);
                });
                await reqPromise;
                await page.evaluate(() => 0);
              }),
            );
            const status = yield* tryPlaywright(() =>
              page.evaluate(
                () =>
                  (
                    globalThis as typeof globalThis & {
                      window: Record<string, unknown>;
                    }
                  ).window["__heldAnswer"] as number,
              ),
            );
            assert.strictEqual(status, 200);
          }).pipe(Effect.ensuring(closeRenderPage(page)));

          // 4. Direct `renderRevision` opens one light page at 1280x720 and passes cleanly.
          const seen: Array<readonly [number, number, "light" | "dark"]> = [];
          const reading = yield* renderRevision(browser, pageUrl, {
            hooks: {
              onPage: (p) =>
                tryPlaywright(async () => {
                  const vp = p.viewportSize()!;
                  const dark = await p.evaluate(
                    () =>
                      (
                        globalThis as typeof globalThis & {
                          matchMedia(q: string): { readonly matches: boolean };
                        }
                      ).matchMedia("(prefers-color-scheme: dark)").matches,
                  );
                  seen.push([vp.width, vp.height, dark ? "dark" : "light"]);
                }),
            },
          });
          assert.isTrue(reading.complete);
          assert.deepStrictEqual(
            reading.findings.filter((f) => f.code !== "still-drawing"),
            [],
          );
          assert.deepStrictEqual(seen, [[1280, 720, "light"]]);

          // 5. A stalled `/probes/index.js` module load respects `servedTimeoutMs`.
          let askedProbe = false;
          const stalledProbe = yield* renderRevision(browser, pageUrl, {
            servedTimeoutMs: 500,
            hooks: {
              onPage: (p) =>
                tryPlaywright(() =>
                  p.route("**/probes/index.js", (route) => {
                    askedProbe = true;
                    return route.fulfill({
                      status: 200,
                      contentType: "text/javascript; charset=utf-8",
                      body: "await new Promise(() => {});",
                    });
                  }),
                ),
            },
          });
          assert.isTrue(askedProbe, "probe route was never requested");
          assert.isFalse(stalledProbe.complete);
          assert.isTrue(
            stalledProbe.findings.some(
              (f) =>
                f.code === "browser-error" &&
                String(f.values?.["error"]).includes("did not load") &&
                String(f.values?.["error"]).includes("within 500ms"),
            ),
          );

          // 6. Failed `/probes/index.js` imports (Error and null) keep throw site & report browser-error.
          for (const fault of ["exception", "null"] as const) {
            const thrown =
              fault === "exception"
                ? "new TypeError('probe import rejected')"
                : "null";
            const failedProbe = yield* renderRevision(browser, pageUrl, {
              hooks: {
                onPage: (p) =>
                  tryPlaywright(() =>
                    p.route("**/probes/index.js", (route) =>
                      route.fulfill({
                        status: 200,
                        contentType: "text/javascript; charset=utf-8",
                        body: `function loadBrowserProbes() { throw ${thrown}; } loadBrowserProbes();`,
                      }),
                    ),
                  ),
              },
            });
            assert.strictEqual(failedProbe.findings.length, 1);
            assert.strictEqual(failedProbe.findings[0]!.code, "browser-error");
            const msg = String(failedProbe.findings[0]!.values?.["error"]);
            if (fault === "exception") {
              assert.include(msg, "probe import rejected");
              assert.include(msg, "loadBrowserProbes");
              assert.include(msg, "probes/index.js:");
            } else {
              assert.include(msg, "null");
              assert.notInclude(msg, "did not load");
            }
          }

          // 7. An async reading probe leaves the page unread and names the probe.
          const facade = yield* fs.readFileString(
            pathService.join(
              root,
              "src",
              "leaf",
              "source",
              "render-probes",
              "index.js",
            ),
          );
          const asyncProbe = yield* renderRevision(browser, pageUrl, {
            servedTimeoutMs: 3_000,
            hooks: {
              onPage: (p) =>
                tryPlaywright(() =>
                  p.route("**/probes/index.js", (route) =>
                    route.fulfill({
                      status: 200,
                      contentType: "text/javascript; charset=utf-8",
                      body:
                        facade.replaceAll('from "./', 'from "/probes/') +
                        "\nconst held = [];\n" +
                        "export const invalidPaints = () => new Promise((settle) => held.push(settle));\n",
                    }),
                  ),
                ),
            },
          });
          assert.isTrue(
            asyncProbe.findings.some(
              (f) =>
                f.code === "browser-error" &&
                String(f.values?.["error"]).includes(
                  "probe invalidPaints must be synchronous",
                ),
            ),
          );

          // 8. A stopped compositor (framePresented => false) times out cleanly instead of stranding.
          const stoppedCompositor = yield* renderRevision(browser, pageUrl, {
            servedTimeoutMs: 3_000,
            hooks: {
              onPage: (p) =>
                tryPlaywright(() =>
                  p.addInitScript(
                    "globalThis.__leafRenderDriver = Object.freeze({" +
                      "...globalThis.__leafRenderDriver, framePresented: () => false });",
                  ),
                ),
            },
          });
          assert.isTrue(
            stoppedCompositor.findings.some(
              (f) =>
                f.code === "browser-error" &&
                String(f.values?.["error"]).includes(
                  "no rendering update arrived within 3000ms",
                ),
            ),
          );
        }).pipe(
          Effect.ensuring(
            runLeaf(root, ["server", "stop", pageDir], { env }).pipe(Effect.ignore),
          ),
        );
      }),
    ).pipe(Effect.provide(BunServices.layer)),
  );
});
