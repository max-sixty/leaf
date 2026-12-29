/**
 * Revision-binding contracts for `writeLiveShell`: multi-revision `v1`/`v2`
 * capture, nested JS/CSS/SVG URL rewriting, page-local widget override +
 * re-export stub, ignoring broken unactivated candidates, `(pageRoot, assetRoot)`
 * matrix, browser `registry.json` & import map, and absence of mutable root files.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Path } from "effect";
import { describe, expect, it } from "vitest";
import { runProcess } from "../../server/commands/cli-test-helpers";
import { launchBrowser } from "../../server/platform/playwright";
import { activateSource } from "../../server/records/activation";
import { readEvents } from "../../server/records/events";
import { withPageTransaction } from "../../server/records/transaction";
import { tryPlaywright, waitUntilReady } from "../../server/render/probes";
import { jsonScript } from "../../server/serving/document-markers";
import { startPageServer } from "../../server/serving/page-server";
import {
  BROWSER_DIRS,
  RENDER_PROBES_DIR,
  ServingRuntime,
} from "../../server/serving/runtime";
import { loadRevision } from "../../server/source/revisions";
import { resourceType } from "../../server/source/urls";
import { pluginRoot } from "../../server/storage/files";
import { noscriptFallback, writeLiveShell } from "./live-shell";
import {
  BASIC_PAGE_HTML,
  initPageFixture,
  makeIsolatedWebsiteLayer,
} from "./test-fixtures";

const textDecoder = new TextDecoder();

const expectedImportMap = (root: string) => ({
  imports: Object.fromEntries(
    [...BROWSER_DIRS, RENDER_PROBES_DIR].map((dir) => [`/${dir}/`, `${root}/${dir}/`]),
  ),
});

describe("worker/server/live-shell revision binding", () => {
  it.each<readonly [pageRoot: string, assetRoot: string | undefined]>([
    ["", "/_leaf-release/build/root"],
    ["/examples/study", undefined],
  ])(
    "binds documents and resources to each captured revision (pageRoot=%j, assetRoot=%j)",
    async (pageRoot, assetRoot) => {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            const root = yield* fs.makeTempDirectoryScoped({
              prefix: "leaf-live-shell-rev-",
            });
            const pageDir = pathService.join(root, "page");
            const destination = pathService.join(root, "published");
            const layer = makeIsolatedWebsiteLayer({
              stateRoot: pathService.join(root, "state"),
            });

            const writePage = Effect.fnUntraced(function* (rel: string, text: string) {
              const target = pathService.join(pageDir, rel);
              yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
              yield* fs.writeFileString(target, text);
            });
            const readOut = (rel: string) =>
              fs.readFileString(pathService.join(destination, rel));

            yield* Effect.gen(function* () {
              const runtime = yield* ServingRuntime;
              yield* initPageFixture(pageDir, BASIC_PAGE_HTML);

              const seed = yield* loadRevision(pageDir, 1, yield* readEvents(pageDir));
              const seedExec = yield* runtime.executing(seed.artifact, pageDir);
              const optionsEntry = structuredClone(
                seedExec.registry["lf-options"] as Record<string, unknown>,
              );
              optionsEntry["space"] = "wide";

              const source = BASIC_PAGE_HTML.replace(
                "</head>",
                '<script type="module" src="./page/app.js"></script>' +
                  '<script type="module">import "./page/nested/value.js";</script>' +
                  '<link rel="stylesheet" href="./page/style.css"></head>',
              );
              for (const [rel, text] of [
                [
                  "page/app.js",
                  'import { value } from "./nested/value.js"; window.result = value;',
                ],
                ["page/nested/value.js", "export const value = 1;"],
                ["page/style.css", '@import "./nested/theme.css";'],
                [
                  "page/nested/theme.css",
                  'main { background-image: url("../image.svg#paint"); }',
                ],
                ["page/image.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>'],
                ["page/registry.json", JSON.stringify({ "lf-options": optionsEntry })],
                ["index.html", source],
              ] as const) {
                yield* writePage(rel, text);
              }

              const publish = Effect.fnUntraced(function* (version: number) {
                const activation = yield* activateSource(pageDir);
                expect(activation.error).toBeNull();
                const rev = activation.revision!;
                yield* withPageTransaction(pageDir, {}, (tx) =>
                  tx.appendAdmitted({
                    kind: "version",
                    author: "agent",
                    version,
                    revision: rev,
                    text: "Published",
                  }),
                );
                return rev;
              });

              const first = yield* publish(1);

              // Version 2 updates nested JS, adds a page-local widget override, and changes registry + title.
              optionsEntry["space"] = "available";
              for (const [rel, text] of [
                ["page/nested/value.js", "export const value = 2;"],
                [
                  "page/widgets/lf-options.js",
                  'import { value } from "../nested/value.js"; window.widget = value;',
                ],
                ["page/registry.json", JSON.stringify({ "lf-options": optionsEntry })],
                ["index.html", source.replace("<title>Decision Plan", "<title>Second")],
              ] as const) {
                yield* writePage(rel, text);
              }
              const second = yield* publish(2);

              // Corrupt unactivated candidate files: publishing must ignore them completely.
              for (const rel of [
                "index.html",
                "page/nested/value.js",
                "page/widgets/lf-options.js",
                "page/registry.json",
              ]) {
                yield* writePage(rel, "invalid candidate");
              }

              const additions = '<meta name="site-owned" content="delivery">';
              const readings = new Map<number, Record<string, unknown>>([
                [1, { reading: "seed" }],
                [first, { reading: "first" }],
                [second, { reading: "second" }],
              ]);

              yield* writeLiveShell({
                pageDir,
                destination,
                readings,
                pageRoot,
                assetRoot,
                releaseId: "release",
                head: additions,
              });

              const events = yield* readEvents(pageDir);

              for (const [version, revision] of [
                [1, first],
                [2, second],
              ] as const) {
                const loaded = yield* loadRevision(pageDir, revision, events);
                const exec = yield* runtime.executing(loaded.artifact, pageDir);
                const relative = `revisions/${loaded.name}`;
                const assetPrefix = `${assetRoot ?? pageRoot}/${relative}`;

                const doc = yield* readOut(`versions/v${version}.html`);
                expect(yield* readOut(`${relative}.html`)).toBe(doc);
                for (const snippet of [
                  `name="lf-revision" content="${revision}" data-lf-runtime`,
                  `name="lf-version" content="${version}" data-lf-runtime`,
                  `src="${assetPrefix}/leaf.js"`,
                  `src="${assetPrefix}/page/app.js"`,
                  `href="${assetPrefix}/page/style.css"`,
                  `data-lf-probe="${assetPrefix}/registry.json"`,
                  `href="${pageRoot}/" data-lf-runtime`,
                  additions,
                  jsonScript({
                    status: 200,
                    headers: {},
                    body: readings.get(revision),
                  }),
                  textDecoder.decode(exec.resources.get("/runtime/bootstrap.js")!.data),
                  jsonScript(expectedImportMap(assetPrefix)),
                ]) {
                  expect(doc).toContain(snippet);
                }

                // Revision-bound browser registry (agent words stripped, per-revision `space`).
                const publishedRegistry = JSON.parse(
                  yield* readOut(`${relative}/registry.json`),
                ) as Record<string, Record<string, unknown>>;
                expect(publishedRegistry).toEqual(
                  JSON.parse(textDecoder.decode(exec.browserRegistryBytes)),
                );
                expect(publishedRegistry["lf-options"]?.["space"]).toBe(
                  version === 1 ? "wide" : "available",
                );

                // Rewritten nested JS/CSS/SVG assets.
                expect(yield* readOut(`${relative}/page/nested/value.js`)).toBe(
                  `export const value = ${version};`,
                );
                expect(yield* readOut(`${relative}/page/app.js`)).toBe(
                  `import { value } from "${assetPrefix}/page/nested/value.js"; window.result = value;`,
                );
                expect(yield* readOut(`${relative}/page/style.css`)).toBe(
                  `@import "${assetPrefix}/page/nested/theme.css";`,
                );
                expect(yield* readOut(`${relative}/page/nested/theme.css`)).toBe(
                  `main { background-image: url("${assetPrefix}/page/image.svg#paint"); }`,
                );

                // Serving runtime assets live beside the revision (never captured in artifact.resources).
                expect(loaded.artifact.resources.has("/leaf.js")).toBe(false);
                expect(yield* readOut(`${relative}/leaf.js`)).toBe(
                  textDecoder.decode(exec.resources.get("/leaf.js")!.data),
                );

                // Version 2 overrides `widgets/lf-options.js` with a re-export stub to `page/widgets/lf-options.js`.
                expect(yield* readOut(`${relative}/widgets/lf-options.js`)).toBe(
                  version === 2
                    ? `export * from "${assetPrefix}/page/widgets/lf-options.js";\n` +
                        `export { default } from "${assetPrefix}/page/widgets/lf-options.js";\n`
                    : textDecoder.decode(
                        exec.resources.get("/widgets/lf-options.js")!.data,
                      ),
                );
                if (version === 2) {
                  expect(yield* readOut(`${relative}/page/widgets/lf-options.js`)).toBe(
                    `import { value } from "${assetPrefix}/page/nested/value.js"; window.widget = value;`,
                  );
                }
              }

              expect(yield* readOut("index.html")).toBe(
                yield* readOut("versions/v2.html"),
              );
              for (const mutable of [
                "leaf.js",
                "registry.json",
                "runtime",
                "widgets",
                "page",
                "events.jsonl",
                "data",
              ]) {
                expect(yield* fs.exists(pathService.join(destination, mutable))).toBe(
                  false,
                );
              }
            }).pipe(Effect.provide(layer));
          }),
        ).pipe(Effect.provide(BunServices.layer)),
      );
    },
  );

  it("appends a script-free <noscript> fallback after </template> without moving rawSourceTemplate", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-live-shell-noscript-",
          });
          const pageDir = pathService.join(root, "page");
          const destination = pathService.join(root, "published");
          const layer = makeIsolatedWebsiteLayer({
            stateRoot: pathService.join(root, "state"),
          });

          yield* Effect.gen(function* () {
            const authored =
              '<!doctype html><html lang="en"><head><title>Readable</title>' +
              '<script type="module" src="./page/app.js"></script></head><body>' +
              '<main class="layout-column">' +
              '<style>.note::after { content: "</noscript></template>"; }</style>' +
              "<h1>Published Heading</h1>" +
              '<p title="</noscript></template>">Body prose with literal &lt;/noscript&gt;.</p>' +
              "<!-- </noscript></template> -->" +
              '<img src="./page/figure.svg" alt="Figure">' +
              "<noscript><p>Authored noscript</p><script>window.nested = true;</script></noscript>" +
              '<template id="sample"><p>Template child</p></template>' +
              "<script>window.ran = true;</script>" +
              "</main></body></html>";

            yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
              recursive: true,
            });
            yield* fs.writeFileString(
              pathService.join(pageDir, "page/app.js"),
              "export const ok = true;",
            );
            yield* fs.writeFileString(
              pathService.join(pageDir, "page/figure.svg"),
              '<svg xmlns="http://www.w3.org/2000/svg"/>',
            );
            yield* initPageFixture(pageDir, authored);
            const activation = yield* activateSource(pageDir);
            expect(activation.error).toBeNull();
            const rev = activation.revision!;

            yield* writeLiveShell({
              pageDir,
              destination,
              readings: new Map([[rev, { ok: true }]]),
              pageRoot: "/docs/example",
              assetRoot: "/_assets",
            });

            const doc = yield* fs.readFileString(
              pathService.join(destination, "index.html"),
            );
            const marker = "<noscript data-lf-runtime>";
            const noscriptAt = doc.indexOf(marker);
            expect(noscriptAt).toBeGreaterThan(0);

            // `rawSourceTemplate` slices up to `html.lastIndexOf("</template>")`, so
            // nothing inside `<noscript>` may contain `</template>`.
            const lastTemplateClose = doc.lastIndexOf("</template>");
            expect(lastTemplateClose).toBe(noscriptAt - "</template>".length);

            const fallback = doc.slice(
              noscriptAt + marker.length,
              doc.lastIndexOf("</noscript>"),
            );
            expect(fallback).toContain("<h1>Published Heading</h1>");
            expect(fallback).toContain("Body prose with literal &lt;/noscript&gt;.");
            expect(fallback).toMatch(
              /src="\/_assets\/revisions\/r[^"]+\/page\/figure\.svg(?:\?[^"]+)?"/,
            );
            expect(fallback).not.toContain("<script");
            expect(fallback).not.toContain("<template");
            expect(fallback).toContain("<p>Authored noscript</p>");
            expect(fallback).not.toContain("<noscript");
            expect(fallback).not.toMatch(/<\/noscript/i);
            expect(fallback).not.toMatch(/<\/template/i);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("omits <noscript> when the template body has no visible fallback nodes", () => {
    expect(
      noscriptFallback(
        '<!doctype html><html><head></head><body><template id="lf-source"><script>1</script></template>',
      ),
    ).toBe("");
  });

  it("unwraps author <noscript> fallback HTML while stripping scripts inside it", () => {
    const out = noscriptFallback(
      '<!doctype html><html><head></head><body><template id="lf-source">' +
        "<noscript><div><p>Enable JS for chart</p><script>bad()</script></div></noscript>" +
        "</template>",
    );
    expect(out).toBe(
      "<noscript data-lf-runtime><div><p>Enable JS for chart</p></div></noscript>",
    );
  });

  it.each([false, true])(
    "executes the published capture in a real browser with live /api/ routes (bundled=%s)",
    { tags: ["integration"] },
    async (bundled) => {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            const repoRoot = yield* pluginRoot();
            const root = yield* fs.makeTempDirectoryScoped({
              prefix: "leaf-live-shell-browser-",
            });
            const pageDir = pathService.join(root, "page");
            const destination = pathService.join(root, "public");
            const layer = makeIsolatedWebsiteLayer({
              stateRoot: pathService.join(root, "state"),
            });

            const selfAddressedWidget = yield* fs.readFileString(
              pathService.join(
                repoRoot,
                "tests",
                "fixtures",
                "widgets",
                "self-addressed-options.js",
              ),
            );

            const writePage = Effect.fnUntraced(function* (rel: string, text: string) {
              const target = pathService.join(pageDir, rel);
              yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
              yield* fs.writeFileString(target, text);
            });

            yield* Effect.gen(function* () {
              yield* initPageFixture(pageDir, BASIC_PAGE_HTML);
              yield* writePage("page/widgets/lf-options.js", selfAddressedWidget);
              yield* writePage(
                "page/app.js",
                'import { value } from "./nested/value.js"; ' +
                  'import { moduleUrl, prose } from "./widgets/lf-options.js"; ' +
                  "const say = (id, text) => { const out = document.getElementById(id); " +
                  "if (out.textContent !== text) out.textContent = text; }; " +
                  'document.querySelector("#read").addEventListener("click", () => { ' +
                  'say("result", value); ' +
                  'say("module", `${window.widgetLoads}: ${prose}: ${moduleUrl}`); });',
              );
              yield* writePage(
                "page/nested/value.js",
                'export const value = "Captured";',
              );
              yield* writePage("page/style.css", '@import "./nested/theme.css";');
              yield* writePage(
                "page/nested/theme.css",
                "#result { color: rgb(1, 2, 3); }",
              );
              const source =
                '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
                "<title>Published module</title>" +
                '<script type="module" src="./page/app.js"></script>' +
                '<link rel="stylesheet" href="./page/style.css">' +
                '</head><body><main class="layout-column">' +
                '<lf-group id="study" label="Published module">' +
                '<h1 id="study-h">Published module</h1>' +
                '<button id="read" type="button">Read captured value</button>' +
                '<output id="result">Waiting</output><output id="module">Waiting</output>' +
                '<lf-options id="choice"><lf-option id="only">Only choice</lf-option>' +
                "</lf-options></lf-group></main></body></html>";
              yield* writePage("index.html", source);

              const activation = yield* activateSource(pageDir);
              expect(activation.error).toBeNull();
              const rev = activation.revision!;
              yield* withPageTransaction(pageDir, {}, (tx) =>
                tx.appendAdmitted({
                  kind: "version",
                  author: "agent",
                  version: 1,
                  revision: rev,
                  text: "Published",
                }),
              );

              const server = yield* startPageServer({ pageDir });
              const { browser } = yield* launchBrowser();
              const context = yield* Effect.acquireRelease(
                tryPlaywright(() => browser.newContext()),
                (ctx) => Effect.promise(() => ctx.close()).pipe(Effect.ignore),
              );

              // Authenticate the browser context via server.url and capture live /api/state reading.
              const stateJson = yield* tryPlaywright(async () => {
                const authResp = await context.request.get(server.url);
                expect(authResp.ok()).toBe(true);
                const stateResp = await context.request.get(
                  `${server.origin}/api/state`,
                );
                expect(stateResp.ok()).toBe(true);
                return (await stateResp.json()) as Record<string, unknown>;
              });

              yield* writeLiveShell({
                pageDir,
                destination,
                readings: new Map([[rev, stateJson]]),
                serverId: server.serverId,
              });

              const events = yield* readEvents(pageDir);
              const loaded = yield* loadRevision(pageDir, rev, events);
              const revisionRoot = `/revisions/${loaded.name}`;

              if (bundled) {
                const bundler = pathService.join(repoRoot, "worker/bundle-runtime.mjs");
                const bundling = yield* runProcess("node", [
                  "--input-type=module",
                  "-e",
                  `import { bundleLayer } from ${JSON.stringify(bundler)}; ` +
                    "await bundleLayer(process.argv[1], process.argv[2]);",
                  pathService.join(destination, revisionRoot.slice(1)),
                  revisionRoot,
                ]);
                expect(bundling.exitCode, bundling.stderr).toBe(0);
              }

              // Mutate live disk after publishing: browser must execute the captured copy.
              yield* writePage("page/nested/value.js", 'export const value = "Later";');

              const loadedPaths: Array<string> = [];
              const missingPaths: Array<string> = [];

              const page = yield* Effect.acquireRelease(
                tryPlaywright(async () => {
                  await context.route(`${server.origin}/**`, async (route) => {
                    const reqPath = new URL(route.request().url()).pathname;
                    if (reqPath.startsWith("/api/")) return route.continue();
                    loadedPaths.push(reqPath);
                    const file = pathService.join(destination, reqPath);
                    if (await Bun.file(file).exists())
                      return route.fulfill({
                        path: file,
                        contentType: resourceType(reqPath),
                      });
                    missingPaths.push(reqPath);
                    return route.fulfill({ status: 404, body: "missing" });
                  });
                  const p = await context.newPage();
                  await p.goto(`${server.origin}/versions/v1.html`, {
                    waitUntil: "domcontentloaded",
                  });
                  return p;
                }),
                (p) => Effect.promise(() => p.close()).pipe(Effect.ignore),
              );

              yield* waitUntilReady(page, undefined, { fixedServer: true });

              const checks = yield* tryPlaywright(async () => {
                const button = page.getByRole("button", {
                  name: "Read captured value",
                });
                await button.click();
                const resultText = await page.locator("#result").textContent();
                const resultColor = await page.evaluate(
                  'getComputedStyle(document.querySelector("#result")).color',
                );
                await page.keyboard.press("Tab");
                await page.keyboard.press("Shift+Tab");
                const focusedId = await page.evaluate("document.activeElement?.id");
                const moduleText = await page.locator("#module").textContent();
                // Written as text, so that the import map answers the rooted path.
                const sameWidgetApi = await page.evaluate(
                  `Promise.all([import("/runtime/widget-api.js"), import("${revisionRoot}/runtime/widget-api.js")]).then(([a, b]) => a === b)`,
                );
                return {
                  resultText,
                  resultColor,
                  focusedId,
                  moduleText,
                  sameWidgetApi,
                };
              });

              expect(missingPaths).toEqual([]);
              expect(checks.resultText).toBe("Captured");
              expect(checks.resultColor).toBe("rgb(1, 2, 3)");
              expect(checks.focusedId).toBe("read");
              expect(checks.moduleText).toBe(
                `1: import.meta.url: ${server.origin}${revisionRoot}/page/widgets/lf-options.js`,
              );
              expect(loadedPaths).toContain(`${revisionRoot}/widgets/lf-options.js`);
              expect(loadedPaths).toContain(
                `${revisionRoot}/page/widgets/lf-options.js`,
              );
              expect(loadedPaths).toContain(`${revisionRoot}/page/nested/value.js`);
              expect(loadedPaths).toContain(`${revisionRoot}/page/nested/theme.css`);
              expect(checks.sameWidgetApi).toBe(true);
            }).pipe(Effect.provide(layer));
          }),
        ).pipe(Effect.provide(BunServices.layer)),
      );
    },
  );
});
