/**
 * Real-browser end-to-end tests for `server/render/*`.
 *
 * @module-tag integration
 */
import zlib from "node:zlib";
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Path } from "effect";
import { launchBrowser } from "../platform/playwright";
import { pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { runBrowserPageCheck } from "./check";
import { standInOtherPages, withHoldingPresses } from "./console";
import type { RenderFinding } from "./findings";
import { formatRenderFinding } from "./format-finding";
import {
  scopedRenderPage,
  tryPlaywright,
  waitForProbe,
  waitUntilReady,
} from "./probes";
import { PageNotReadyError, ProbeTimeoutError } from "./readiness";
import { previewShiftAdvice } from "./readings";
import { renderPage, renderRevision } from "./version";

const runLeaf = (
  root: string,
  args: ReadonlyArray<string>,
  options?: {
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
    readonly cwd?: string | undefined;
  },
) =>
  Effect.promise(async () => {
    const proc = Bun.spawn([`${root}/bin/leaf`, ...args], {
      ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...Bun.env, ...options?.env },
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, exitCode };
  });

describe("render/check end-to-end (real browsers)", () => {
  it.live(
    "runs `bin/leaf page check --render` end-to-end, saves screens, and refuses render faults",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* pluginRoot();
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-render-e2e-",
          });
          const stateHome = pathService.join(tmp, "state");
          const pageDir = pathService.join(tmp, "page");
          // Every variable that names a browser is empty, which is a host that named none
          // and gets the installed Chrome.
          const env = {
            XDG_STATE_HOME: stateHome,
            LEAF_RENDER_VIEWPORT: "fixed",
            LEAF_RENDER_PASS: "off",
            LEAF_BROWSER_EXECUTABLE: "",
            CHROME_PATH: "",
            CHROME_BIN: "",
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

          const clean = yield* runLeaf(root, ["page", "check", pageDir, "--render"], {
            env,
          });
          assert.strictEqual(clean.exitCode, 0, clean.stdout + clean.stderr);
          const cleanReport = JSON.parse(clean.stdout);
          assert.strictEqual(cleanReport.status, 0);
          assert.strictEqual(cleanReport.browser.browser, "Chrome");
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

          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            `<!doctype html>
<html lang="en">
<head><title>Broken Check</title></head>
<body>
<main class="layout-column">
  <h1 id="title">Broken Check</h1>
  <p id="long" style="width: 200px; overflow: hidden; white-space: nowrap">
    A line of words that runs on past the width of the paragraph that holds it.
  </p>
  <div id="veiled" style="display: contents"><p>Words in a box of their own.</p></div>
  <div id="ghost" style="display: contents">Words in no box at all.</div>
  <script type="module">throw new Error("render-check-boom");</script>
</main>
</body>
</html>
`,
          );

          const broken = yield* runLeaf(root, ["page", "check", pageDir, "--render"], {
            env,
          });
          assert.strictEqual(broken.exitCode, 1, broken.stdout + broken.stderr);
          const brokenReport = JSON.parse(broken.stdout);
          assert.strictEqual(brokenReport.status, 1);
          assert.isTrue(
            brokenReport.findings.some(
              (f: { code: string; text: string }) =>
                f.code === "page-report" && f.text.includes("render-check-boom"),
            ),
          );
          assert.include(
            brokenReport.findings.find(
              (f: { code: string }) => f.code === "clipped-content",
            )?.text,
            'scroll it sideways with class="lf-scroll"',
          );
          // Only a layout engine sees that a comment has nowhere to land on loose words.
          assert.deepStrictEqual(
            brokenReport.findings
              .filter((f: { code: string }) => f.code === "unmarkable")
              .map((f: { at: string; severity: string }) => [f.at, f.severity]),
            [["<div id=ghost>", "error"]],
          );
          const brokenScreens = brokenReport.browser.screens;
          const saved = brokenScreens.views.flatMap(
            (view: { files: ReadonlyArray<string> }) => view.files,
          );
          assert.includeMembers(saved, [
            "desktop-1280px-1.png",
            "widest-1920px.png",
            "phone-390px-1.png",
          ]);
          assert.includeMembers(
            yield* fs.readDirectory(brokenScreens.directory as string),
            saved,
          );

          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            '<!doctype html><html lang="en"><head><title>Two</title></head>' +
              '<body><main><h1 id="title">Two</h1></main><body class="x"></body></html>',
          );
          const twice = yield* runLeaf(root, ["page", "check", pageDir], { env });
          const { browser, findings } = JSON.parse(twice.stdout);
          assert.deepStrictEqual(
            findings.map((f: { code: string }) => f.code),
            ["body-count"],
          );
          assert.isObject(browser.screens);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  // `page check` drives a Firefox reader's page over WebDriver BiDi, which hands a route no
  // post's body and refuses `emulateMedia` on a page holding an iframe.
  it.live("checks a page and saves both schemes' screens in Firefox over BiDi", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* pluginRoot();
      const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-render-bidi-" });
      const pageDir = pathService.join(tmp, "page");
      const env = { XDG_STATE_HOME: pathService.join(tmp, "state") };
      const run = Effect.fnUntraced(function* (...args: ReadonlyArray<string>) {
        const ran = yield* runLeaf(root, args, { env, cwd: tmp });
        assert.strictEqual(ran.exitCode, 0, ran.stdout + ran.stderr);
        return JSON.parse(ran.stdout) as { readonly url?: string };
      });
      const stamp = Effect.fnUntraced(function* (body: string) {
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          `<!doctype html><html lang="en"><head><title>Firefox</title></head><body><main class="layout-column"><h1 id="t">Firefox</h1>${body}</main></body></html>`,
        );
        yield* run("page", "stamp", pageDir, "--text", "Drawn in Firefox");
      });
      // The reading theme draws in either scheme.
      yield* run("page", "init", "--package", "reading", pageDir);
      yield* stamp('<iframe title="Inner" srcdoc="<p>Inner</p>"></iframe>');
      const { url } = yield* Effect.acquireRelease(
        run("server", "start", pageDir),
        () => run("server", "stop", pageDir).pipe(Effect.ignore),
      );
      const { firefox } = yield* Effect.promise(() => import("playwright-core"));
      const { browser, name } = yield* launchBrowser({
        engine: "firefox",
        launchOptions: { executablePath: firefox.executablePath() },
      });
      assert.strictEqual(name, "Firefox");
      const check = (render: boolean) =>
        runBrowserPageCheck(
          browser,
          {
            url: url!,
            pageDir,
            render,
            screens: true,
            desktop: { width: 1280, height: 720 },
            scheme: "light",
          },
          [],
        ).pipe(
          Effect.provide(StateHome.layer),
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromUnknown(env),
          ),
        );

      const clean = yield* check(true);
      assert.isTrue(clean.render!.complete);
      assert.deepStrictEqual(
        [...clean.pageCode, ...clean.render!.findings]
          .map(formatRenderFinding)
          .filter(({ refuses }) => refuses),
        [],
      );
      /** The ground a screen's first pixel shows, from 0 for black to 255 for white. */
      const ground = Effect.fnUntraced(function* (file: string) {
        const png = Buffer.from(
          yield* fs.readFile(pathService.join(clean.screens!.directory, file)),
        );
        const packed: Array<Buffer> = [];
        for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at))
          if (png.toString("latin1", at + 4, at + 8) === "IDAT")
            packed.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
        // No filter changes a picture's first pixel, which follows its row's filter byte.
        return zlib.inflateSync(Buffer.concat(packed))[1]!;
      });
      assert.isAbove(yield* ground("desktop-1280px-1.png"), 128);
      assert.isBelow(yield* ground("dark-1280px.png"), 128);

      yield* stamp(
        '<script type="module">throw new Error("thrown by the page");</script>',
      );
      const thrown = yield* check(false);
      assert.deepStrictEqual(
        thrown.pageCode.map(({ code }) => code),
        ["page-report"],
      );
      assert.include(
        String(thrown.pageCode[0]!.values?.["text"]),
        "thrown by the page",
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "enforces probe-driver hooks, startup resource stalls, and `withHoldingPresses` (R5)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* pluginRoot();
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-render-hooks-",
          });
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
          const stamped = yield* runLeaf(
            root,
            ["page", "stamp", pageDir, "--text", "v1"],
            { env, cwd: tmp },
          );
          assert.strictEqual(stamped.exitCode, 0, stamped.stdout + stamped.stderr);
          const served = yield* runLeaf(root, ["server", "start", pageDir], {
            env,
            cwd: tmp,
          });
          assert.strictEqual(served.exitCode, 0, served.stdout + served.stderr);
          const pageUrl = JSON.parse(served.stdout).url as string;

          yield* Effect.gen(function* () {
            const { browser } = yield* launchBrowser();

            // 1. Direct `renderRevision` opens one light page at 1280x720 and passes cleanly.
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

            // 2. R5: Stalled `theme.css` or runtime module fails navigation with `not-ready`.
            for (const resource of ["theme", "module"] as const) {
              let heldCount = 0;
              const stalledRes = yield* renderPage(browser, pageUrl, {
                viewport: { width: 1200, height: 900 },
                servedTimeoutMs: 2_500,
                hooks: {
                  onPage: (p) =>
                    tryPlaywright(async () => {
                      await p.route(
                        resource === "module" ? "**/runtime/*.js" : "**/theme.css",
                        (route) => {
                          if (heldCount > 0) return route.continue();
                          heldCount++;
                          return undefined;
                        },
                      );
                    }),
                },
              });
              assert.isAbove(heldCount, 0, `expected ${resource} request to be held`);
              assert.isFalse(stalledRes.complete);
              assert.deepStrictEqual(
                stalledRes.findings.map((f) => f.code),
                ["not-ready"],
              );
            }

            // 3. Stalled `/probes/index.js` module load respects `servedTimeoutMs`.
            let askedProbe = false;
            const stalledProbe = yield* renderRevision(browser, pageUrl, {
              servedTimeoutMs: 5_000,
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
                  String(f.values?.["error"]).includes("within 5000ms"),
              ),
            );

            // 4. Failed `/probes/index.js` imports (Error and null) keep throw site & report browser-error.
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

            // 5. An async reading probe leaves the page unread and names the probe.
            const facade = yield* fs.readFileString(
              pathService.join(root, "server", "render", "render-probes", "index.js"),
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

            // 6. A stopped compositor (framePresented => false) times out cleanly.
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

            // 7. `withHoldingPresses` intercepts non-error `/api/event` posts and answers 200 on exit.
            yield* Effect.scoped(
              Effect.gen(function* () {
                const page = yield* scopedRenderPage(browser);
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
              }),
            );

            // 8. `standInOtherPages` replaces child frames targeting live origins with a stand-in while allowing direct fetches.
            yield* Effect.scoped(
              Effect.gen(function* () {
                const origin = new URL(pageUrl).origin;
                const page = yield* scopedRenderPage(browser);
                yield* standInOtherPages(page, [origin]);
                yield* tryPlaywright(() =>
                  page.setContent(`<iframe id="a" src="${origin}/"></iframe>`),
                );
                const frameText = yield* tryPlaywright(() =>
                  page.frameLocator("#a").locator("p").textContent(),
                );
                assert.strictEqual(frameText, "Another Leaf page, checked on its own.");
                const fetchStatus = yield* tryPlaywright(async () => {
                  const respPromise = page.waitForResponse(
                    (r) => r.url() === `${origin}/api/state`,
                  );
                  await page.evaluate((u: string) => {
                    void (
                      globalThis as typeof globalThis & {
                        fetch(
                          url: string,
                          init: Record<string, unknown>,
                        ): Promise<unknown>;
                      }
                    )
                      .fetch(u, { mode: "no-cors" })
                      .catch(() => undefined);
                  }, `${origin}/api/state`);
                  const resp = await respPromise;
                  return resp.status();
                });
                assert.strictEqual(fetchStatus, 401);
              }),
            );
          }).pipe(
            Effect.ensuring(
              runLeaf(root, ["server", "stop", pageDir], { env }).pipe(Effect.ignore),
            ),
          );
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "verifies stage projection (`relative-render`) and preview-sweep skips (R5)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* pluginRoot();
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-render-r5-stage-",
          });
          const stateHome = pathService.join(tmp, "state");
          const env = {
            XDG_STATE_HOME: stateHome,
            LEAF_RENDER_VIEWPORT: "fixed",
            LEAF_RENDER_PASS: "off",
          };
          const fixturesDir = pathService.join(root, "tests", "fixtures", "widgets");
          const moodSource = yield* fs.readFileString(
            pathService.join(fixturesDir, "mood-writer.js"),
          );
          const toggleSource = yield* fs.readFileString(
            pathService.join(fixturesDir, "registered-view-toggle.js"),
          );

          const pageDir = pathService.join(tmp, "page");
          yield* runLeaf(root, ["page", "init", pageDir], { env });
          yield* fs.makeDirectory(pathService.join(pageDir, "page", "widgets"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(pageDir, "page", "registry.json"),
            JSON.stringify({
              "lf-callout": {
                description: "Mood writer test widget.",
                content: "markup",
                attributes: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    mood: { type: "string" },
                    restated: { type: "boolean" },
                  },
                  required: ["id"],
                  additionalProperties: false,
                },
                verbs: {
                  feel: { unit: "widget", record: { kind: "value", attr: "mood" } },
                },
              },
              "lf-widget-toggle": {
                description: "Widget toggle test widget.",
                content: "empty",
                attributes: {
                  type: "object",
                  properties: { id: { type: "string" } },
                  required: ["id"],
                  additionalProperties: false,
                },
              },
            }),
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "page", "widgets", "lf-callout.js"),
            moodSource,
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "page", "widgets", "lf-widget-toggle.js"),
            toggleSource,
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            `<!doctype html>
<html lang="en">
<head>
  <title>R5 Stage & Sweep</title>
  <style>.hidden-panel { visibility: hidden; }</style>
</head>
<body>
<main class="layout-column">
  <h1 id="title">R5 Stage & Sweep</h1>
  <lf-callout id="mood-note"><p>Draws relative to its DOM.</p></lf-callout>
  <lf-widget-toggle id="widget-toggle"></lf-widget-toggle>
  <div class="hidden-panel">
    <form method="dialog" id="hidden-form">
      <button type="button" id="hidden-btn" aria-pressed="false">Hidden</button>
    </form>
  </div>
  <script>
    document.getElementById("hidden-btn").addEventListener("click", () => {
      window.__hiddenClicked = true;
    });
  </script>
</main>
</body>
</html>
`,
          );

          const stamped = yield* runLeaf(
            root,
            ["page", "stamp", pageDir, "--text", "v1"],
            { env, cwd: tmp },
          );
          assert.strictEqual(stamped.exitCode, 0, stamped.stdout + stamped.stderr);
          const served = yield* runLeaf(root, ["server", "start", pageDir], {
            env,
            cwd: tmp,
          });
          assert.strictEqual(served.exitCode, 0, served.stdout + served.stderr);
          const pageUrl = JSON.parse(served.stdout).url as string;

          yield* Effect.gen(function* () {
            const { browser } = yield* launchBrowser();

            // 1. `rendering` aborts (`complete: false`, only `not-ready`).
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

            // 2. `arrived` continues AND keeps `relative-render`.
            const arrivedCont = yield* renderPage(browser, pageUrl, {
              viewport: { width: 1200, height: 900 },
              servedTimeoutMs: 5_000,
              hooks: {
                waitUntilReady: (target, state, opts) =>
                  opts?.through === "upgraded"
                    ? waitUntilReady(target, state, opts)
                    : Effect.fail(
                        new PageNotReadyError({
                          stage: "arrived",
                          message: "held arrived",
                        }),
                      ),
              },
            });
            assert.isTrue(arrivedCont.complete);
            const arrivedCodes = new Set(arrivedCont.findings.map((f) => f.code));
            assert.isTrue(arrivedCodes.has("not-ready"));
            assert.isTrue(arrivedCodes.has("relative-render"));

            // 3. `presented` continues WITHOUT `relative-render`.
            const presentedCont = yield* renderPage(browser, pageUrl, {
              viewport: { width: 1200, height: 900 },
              servedTimeoutMs: 5_000,
              hooks: {
                waitUntilReady: (target, state, opts) =>
                  opts?.through === "upgraded"
                    ? waitUntilReady(target, state, opts)
                    : Effect.fail(
                        new PageNotReadyError({
                          stage: "presented",
                          message: "held presented",
                        }),
                      ),
              },
            });
            assert.isTrue(presentedCont.complete);
            assert.isFalse(
              presentedCont.findings.some((f) => f.code === "relative-render"),
            );

            // 4. `pageSettled` timeout continues AND keeps `relative-render`.
            const settledCont = yield* renderPage(browser, pageUrl, {
              viewport: { width: 1200, height: 900 },
              servedTimeoutMs: 5_000,
              hooks: {
                waitForProbe: (target, name, args, opts) =>
                  name === "pageSettled"
                    ? Effect.fail(new ProbeTimeoutError({ message: "held moving" }))
                    : waitForProbe(target, name, args, opts),
              },
            });
            assert.isTrue(settledCont.complete);
            assert.isTrue(
              settledCont.findings.some((f) => f.code === "relative-render"),
            );

            // 5. Preview-shift sweep skips hidden controls and unrelated widget toggles.
            let widgetClicked = true;
            let hiddenClicked = true;
            const postedEvents: Array<unknown> = [];
            const sweepCheck = yield* renderPage(browser, pageUrl, {
              viewport: { width: 1200, height: 900 },
              then: (page, registry) =>
                Effect.gen(function* () {
                  page.on("request", (req) => {
                    if (req.method() === "POST" && req.url().endsWith("/api/event")) {
                      postedEvents.push(req.postDataJSON());
                    }
                  });
                  yield* previewShiftAdvice(page, registry);
                  const flags = yield* tryPlaywright(() =>
                    page.evaluate(() => {
                      const win = (
                        globalThis as typeof globalThis & {
                          window: Record<string, unknown>;
                        }
                      ).window;
                      return {
                        widget: Boolean(win["__widgetToggleClicked"]),
                        hidden: Boolean(win["__hiddenClicked"]),
                      };
                    }),
                  );
                  widgetClicked = flags.widget;
                  hiddenClicked = flags.hidden;
                }),
            });
            assert.isTrue(sweepCheck.complete);
            assert.isFalse(
              widgetClicked,
              "preview sweep must not click unrelated widget toggle",
            );
            assert.isFalse(
              hiddenClicked,
              "preview sweep must not click visibility:hidden control",
            );
            assert.deepStrictEqual(postedEvents, []);

            // 6. A read of the page's code alone still hears a script that throws after
            // the page is ready, while the last look at it runs.
            const pageCode: Array<RenderFinding> = [];
            yield* renderPage(browser, pageUrl, {
              pageCode,
              codeOnly: (page) =>
                tryPlaywright(() =>
                  page.evaluate(
                    `new Promise((resolve) => setTimeout(() => {
                      setTimeout(resolve);
                      throw new Error("thrown late");
                    }))`,
                  ),
                ),
            });
            assert.deepStrictEqual(
              pageCode.map((finding) => finding.code),
              ["page-report"],
            );

            // 7. It gives up on a page that makes no progress after `stallTimeoutMs`.
            const stalled: Array<RenderFinding> = [];
            const reading = yield* renderPage(browser, pageUrl, {
              pageCode: stalled,
              stallTimeoutMs: 1_000,
              hooks: {
                onPage: (page) =>
                  tryPlaywright(() =>
                    page.addInitScript("requestAnimationFrame = () => 0"),
                  ),
              },
              codeOnly: () => Effect.void,
            });
            assert.isFalse(reading.complete);
            assert.deepStrictEqual(
              stalled.map((finding) => finding.code),
              ["not-ready"],
            );
          }).pipe(
            Effect.ensuring(
              runLeaf(root, ["server", "stop", pageDir], { env }).pipe(Effect.ignore),
            ),
          );
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("keeps invalid outputs from removed and navigated samples (R5)", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const tmp = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-render-r5-samples-",
        });
        const stateHome = pathService.join(tmp, "state");
        const env = {
          XDG_STATE_HOME: stateHome,
          LEAF_RENDER_VIEWPORT: "fixed",
          LEAF_RENDER_PASS: "off",
        };
        const outputProofSource = yield* fs.readFileString(
          pathService.join(root, "tests", "fixtures", "widgets", "output-proof.js"),
        );

        const pkgDir = pathService.join(tmp, "sample-output-pkg");
        const pkgInit = yield* runLeaf(root, ["package", "init", pkgDir], {
          env,
          cwd: tmp,
        });
        assert.strictEqual(pkgInit.exitCode, 0, pkgInit.stdout + pkgInit.stderr);
        yield* fs.makeDirectory(pathService.join(pkgDir, "widgets"), {
          recursive: true,
        });
        const regPath = pathService.join(pkgDir, "registry.json");
        const reg = JSON.parse(yield* fs.readFileString(regPath));
        reg.$data = {
          contracts: {
            count: {
              description: "A measured count.",
              schema: {
                type: "object",
                properties: { count: { type: "integer" } },
                required: ["count"],
                additionalProperties: false,
              },
            },
          },
        };
        reg["lf-output-proof"] = {
          description: "Output proof test widget.",
          content: "markup",
          attributes: {
            type: "object",
            properties: {
              id: { type: "string" },
              output: { type: "string" },
            },
            required: ["id"],
            additionalProperties: false,
          },
          outputs: { count: { contract: "count" } },
          example:
            '<lf-output-proof id="proof" output=\'{"count":3}\'>Output example.</lf-output-proof>',
        };
        yield* fs.writeFileString(regPath, JSON.stringify(reg, null, 2));
        yield* fs.writeFileString(
          pathService.join(pkgDir, "widgets", "lf-output-proof.js"),
          outputProofSource,
        );

        const pageDir = pathService.join(tmp, "page");
        const init = yield* runLeaf(
          root,
          [
            "page",
            "init",
            pageDir,
            "--package",
            "reading",
            "--package",
            "default",
            "--package",
            "./sample-output-pkg",
          ],
          { env, cwd: tmp },
        );
        assert.strictEqual(init.exitCode, 0, init.stdout + init.stderr);

        const samplesMarkup = [0, 1, 2]
          .map(
            (n) => `<lf-sample id="example-${n}" label="producer example ${n}">
  <template id="example-page-${n}" data-sample>
    <lf-output-proof id="proof" output='{"count":"wrong"}'>Output example.</lf-output-proof>
  </template>
</lf-sample>`,
          )
          .join("\n");
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          `<!doctype html>
<html lang="en">
<head><title>Sample Outputs</title></head>
<body>
<main class="layout-column">
  <h1 id="title">Sample Outputs</h1>
  ${samplesMarkup}
</main>
</body>
</html>
`,
        );

        const stamped = yield* runLeaf(
          root,
          ["page", "stamp", pageDir, "--text", "v1"],
          { env, cwd: tmp },
        );
        assert.strictEqual(stamped.exitCode, 0, stamped.stdout + stamped.stderr);
        const served = yield* runLeaf(root, ["server", "start", pageDir], {
          env,
          cwd: tmp,
        });
        assert.strictEqual(served.exitCode, 0, served.stdout + served.stderr);
        const pageUrl = JSON.parse(served.stdout).url as string;

        yield* Effect.gen(function* () {
          const { browser } = yield* launchBrowser();
          for (const ending of ["removed", "navigated"] as const) {
            const sampleCheck = yield* renderPage(browser, pageUrl, {
              viewport: { width: 1280, height: 1800 },
              servedTimeoutMs: 5_000,
              then: (page) =>
                tryPlaywright(async () => {
                  assert.strictEqual(page.frames().length, 4);
                  if (ending === "removed") {
                    await page.evaluate(() => {
                      const doc = (
                        globalThis as typeof globalThis & {
                          document: {
                            querySelectorAll(s: string): Iterable<{ remove(): void }>;
                          };
                        }
                      ).document;
                      for (const el of doc.querySelectorAll("lf-sample")) {
                        el.remove();
                      }
                    });
                  } else {
                    for (const frame of page.frames().slice(1)) {
                      await frame.goto("about:blank");
                    }
                  }
                }),
            });
            assert.isTrue(sampleCheck.complete);
            const invalidFromSamples = sampleCheck.outputs.filter(
              (o) =>
                o.tag === "lf-output-proof" &&
                typeof o.document === "string" &&
                o.document.includes("/api/samples/") &&
                typeof o.value === "object" &&
                o.value !== null &&
                (o.value as Record<string, unknown>)["count"] === "wrong",
            );
            assert.strictEqual(
              invalidFromSamples.length,
              3,
              `expected 3 invalid sample outputs after ${ending}, got ${JSON.stringify(sampleCheck.outputs)}`,
            );
          }
        }).pipe(
          Effect.ensuring(
            runLeaf(root, ["server", "stop", pageDir], { env }).pipe(Effect.ignore),
          ),
        );
      }),
    ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "runs `package check --render` to verify every exercised output before withdrawal",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* pluginRoot();
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-pkg-output-check-",
          });
          const env = {
            XDG_STATE_HOME: pathService.join(tmp, "state"),
            LEAF_RENDER_VIEWPORT: "fixed",
            LEAF_RENDER_PASS: "off",
          };
          const outputProofSource = yield* fs.readFileString(
            pathService.join(root, "tests", "fixtures", "widgets", "output-proof.js"),
          );

          const pkgDir = pathService.join(tmp, "output-package");
          const init = yield* runLeaf(
            root,
            ["package", "init", pkgDir, "--widget", "lf-output-proof"],
            { env },
          );
          assert.strictEqual(init.exitCode, 0, init.stdout + init.stderr);
          yield* fs.writeFileString(
            pathService.join(pkgDir, "widgets", "lf-output-proof.js"),
            outputProofSource,
          );

          const writeExample = (value: Readonly<Record<string, unknown>>) =>
            Effect.gen(function* () {
              const regPath = pathService.join(pkgDir, "registry.json");
              const reg = JSON.parse(yield* fs.readFileString(regPath));
              reg.$data = {
                contracts: {
                  count: {
                    description: "A measured count.",
                    schema: {
                      type: "object",
                      properties: { count: { type: "integer" } },
                      required: ["count"],
                      additionalProperties: false,
                    },
                  },
                },
              };
              reg["lf-output-proof"].outputs = { count: { contract: "count" } };
              reg["lf-output-proof"].attributes.properties.output = { type: "string" };
              reg["lf-output-proof"].example =
                `<lf-output-proof id="proof" output='${JSON.stringify(value)}'>Output example.</lf-output-proof>`;
              yield* fs.writeFileString(regPath, JSON.stringify(reg, null, 2));
            });

          yield* writeExample({ count: 3 });
          const valid = yield* runLeaf(root, ["package", "check", "--render", pkgDir], {
            env,
          });
          assert.strictEqual(valid.exitCode, 0, valid.stdout + valid.stderr);
          const validReport = JSON.parse(valid.stdout) as {
            findings: ReadonlyArray<{ severity: string }>;
          };
          assert.deepStrictEqual(
            validReport.findings.filter((f) => f.severity === "error"),
            [],
          );

          yield* writeExample({ count: "wrong" });
          const invalid = yield* runLeaf(
            root,
            ["package", "check", "--render", pkgDir],
            { env },
          );
          assert.strictEqual(invalid.exitCode, 1, invalid.stdout + invalid.stderr);
          const invalidReport = JSON.parse(invalid.stdout) as {
            findings: ReadonlyArray<{
              code: string;
              severity: string;
              at?: string;
              text: string;
              values: Readonly<Record<string, unknown>>;
            }>;
          };
          const failures = invalidReport.findings.filter((f) => f.severity === "error");
          assert.isAbove(failures.length, 0);
          assert.isTrue(failures.every((f) => f.code === "invalid-output"));
          const failure = failures[0]!;
          assert.strictEqual(failure.at, "<lf-output-proof id=proof>");
          assert.strictEqual(failure.values["owner"], "package");
          assert.strictEqual(failure.values["output"], "count");
          assert.strictEqual(failure.values["contract"], "count");
          assert.include(String(failure.values["error"]), "$.count");
          assert.include(failure.text, "<lf-output-proof id=proof> (package producer)");
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );
});
