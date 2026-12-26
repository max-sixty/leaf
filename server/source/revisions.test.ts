import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Bytes, Effect, FileSystem, Layer, Path } from "effect";
import { HttpServerRequest } from "effect/http";
import { Presence } from "../agents/presence";
import { type WholePageState, cmdPageState } from "../commands/page-state";
import { FileLock } from "../platform/file-lock";
import { activateSource, withActivatedPage } from "../records/activation";
import { readEvents } from "../records/events";
import { pageDataBindingInventory } from "../records/page-data";
import { checkSource } from "../records/source-checks";
import {
  TEST_ASKING,
  TEST_PAGE,
  TEST_PAGE_GROUP,
  TEST_SETTLED,
  makeAgentsTestLayer,
  makeServingTestLayer,
  makeTestPage,
} from "../records/test-page";
import { resourceResponse } from "../serving/assets";
import { deliverResource } from "../serving/delivery";
import { ServingRuntime } from "../serving/runtime";
import { REVISIONS_DIR } from "../storage/files";
import { readPageCandidate } from "./layer";
import {
  RevisionCache,
  latestRevision,
  listRevisions,
  loadRevision,
  manifestPath,
  readRevisionArtifact,
  revisionEvents,
} from "./revisions";

const utf8 = new TextEncoder();
const decodeUtf8 = new TextDecoder();
const latin1Bytes = (text: string): Uint8Array =>
  Uint8Array.from([...text].map((ch) => ch.charCodeAt(0) & 0xff));

describe("source/revisions — capture, delivery rebasing, and cache bounds", () => {
  it.live(
    "captures the complete dependency graph, every page/ file with served MIME types, and rewrites only real local JS imports",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          // 1. Dependency graph capture & runtime-supplied resources
          const html = TEST_PAGE.replace(
            "</head>",
            '<script type="module" src="/page/app.js"></script><link rel="stylesheet" href="/page/style.css">' +
              "<style>/*</style><style>main { background: url(/page/inline.svg) }</style></head>",
          );
          const p1 = yield* makeTestPage({
            prefix: "leaf-revisions-",
            html,
            files: {
              "page/app.js":
                'import { value } from "./nested/value.js"; import "/runtime/widget-api.js"; ' +
                'import "/vendor/effect-ui.js"; window.result = value;',
              "page/nested/value.js": 'export { value } from "../value.js";',
              "page/value.js": "export const value = 1;",
              "page/style.css": '@import "./nested/theme.css";',
              "page/nested/theme.css":
                'main { background-image: url("../image.svg"); }',
              "page/image.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>',
              "page/inline.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>',
            },
          });
          yield* Effect.gen(function* () {
            const runtime = yield* ServingRuntime;
            const first = yield* activateSource(p1.pageDir);
            assert.deepStrictEqual(
              [first.error, first.created, first.revision],
              [null, true, 1],
            );

            const loaded = yield* loadRevision(p1.pageDir, 1);
            const artifact = loaded.artifact;
            assert.isTrue(Bytes.Equivalence(artifact.html, utf8.encode(html)));
            for (const key of [
              "/page/app.js",
              "/page/nested/value.js",
              "/page/value.js",
              "/page/style.css",
              "/page/nested/theme.css",
              "/page/image.svg",
              "/page/inline.svg",
            ]) {
              assert.isTrue(artifact.resources.has(key), `missing ${key}`);
            }
            assert.isFalse(artifact.resources.has("/runtime/widget-api.js"));
            assert.isFalse(artifact.resources.has("/vendor/effect-ui.js"));
            assert.strictEqual(
              artifact.resources.get("/page/image.svg")?.mime,
              "image/svg+xml",
            );
            assert.strictEqual(
              artifact.resources.get("/page/inline.svg")?.mime,
              "image/svg+xml",
            );
            assert.strictEqual(
              artifact.resources.get("/page/app.js")?.mime,
              "application/javascript",
            );
            assert.strictEqual(
              loaded.reading.registry.$modules["lf-options"],
              "widgets/lf-options.js",
            );

            const exec = yield* runtime.executing(artifact, p1.pageDir);
            for (const supplied of [
              "/vendor/effect-ui.js",
              "/widgets/lf-options.js",
              "/vendor/plot.LICENSES.txt",
              "/leaf.js",
            ]) {
              assert.isFalse(artifact.resources.has(supplied), supplied);
              assert.isTrue(exec.resources.has(supplied), supplied);
            }

            assert.strictEqual(yield* loadRevision(p1.pageDir, 1), loaded);
            const unchanged = yield* activateSource(p1.pageDir);
            assert.deepStrictEqual([unchanged.created, unchanged.revision], [false, 1]);

            yield* p1.write("page/value.js", "export const value = 2;");
            const second = yield* activateSource(p1.pageDir);
            assert.deepStrictEqual(
              [second.error, second.created, second.revision],
              [null, true, 2],
            );
            const r2 = yield* readRevisionArtifact(p1.pageDir, 2);
            const r1 = yield* readRevisionArtifact(p1.pageDir, 1);
            assert.notStrictEqual(r2.digest, artifact.digest);
            assert.strictEqual(
              decodeUtf8.decode(r2.resources.get("/page/value.js")!.data),
              "export const value = 2;",
            );
            assert.strictEqual(
              decodeUtf8.decode(r1.resources.get("/page/value.js")!.data),
              "export const value = 1;",
            );
          }).pipe(Effect.provide(makeServingTestLayer(p1.stateHome)));

          // 2. Every non-hidden page/ file captured with served MIME type; dotfiles ignored.
          const files: Readonly<Record<string, string>> = {
            "app.js": "application/javascript",
            "data.json": "application/json",
            "tables/rows.csv": "text/csv",
            "notes.txt": "text/plain",
            "engine.wasm": "application/wasm",
            "face.woff2": "font/woff2",
            "photo.PNG": "image/png",
            "fragment.html": "text/html",
            "blob.unknown-suffix": "application/octet-stream",
          };
          const p2 = yield* makeTestPage({
            prefix: "leaf-revisions-",
            files: {
              ...Object.fromEntries(Object.keys(files).map((n) => [`page/${n}`, n])),
              "page/.DS_Store": "finder",
              "page/.cache/state.json": "{}",
            },
          });
          yield* Effect.gen(function* () {
            const first = yield* activateSource(p2.pageDir);
            assert.deepStrictEqual([first.error, first.revision], [null, 1]);
            const artifact = yield* readRevisionArtifact(p2.pageDir, 1);
            assert.deepStrictEqual(
              Object.fromEntries(
                [...artifact.resources.entries()]
                  .filter(([k]) => k.startsWith("/page/"))
                  .map(([k, r]) => [k, r.mime]),
              ),
              Object.fromEntries(
                Object.entries(files).map(([n, m]) => [`/page/${n}`, m]),
              ),
            );
            const reqLayer = Layer.succeed(
              HttpServerRequest.HttpServerRequest,
              HttpServerRequest.fromWeb(new Request("http://localhost/")),
            );
            const served: Record<string, string | undefined> = {};
            for (const name of ["app.js", "engine.wasm", "tables/rows.csv"]) {
              const resp = yield* resourceResponse(
                artifact.resources.get(`/page/${name}`)!,
              ).pipe(Effect.provide(reqLayer));
              served[name] = resp.headers["content-type"];
            }
            assert.deepStrictEqual(served, {
              "app.js": "application/javascript; charset=utf-8",
              "engine.wasm": "application/wasm",
              "tables/rows.csv": "text/csv; charset=utf-8",
            });
            yield* p2.write("page/.DS_Store", "finder moved an icon");
            assert.isFalse((yield* activateSource(p2.pageDir)).created);
            yield* p2.write("page/data.json", '{"value": 2}');
            const second = yield* activateSource(p2.pageDir);
            assert.deepStrictEqual([second.created, second.revision], [true, 2]);
            assert.strictEqual(
              decodeUtf8.decode(
                (yield* readRevisionArtifact(p2.pageDir, 2)).resources.get(
                  "/page/data.json",
                )!.data,
              ),
              '{"value": 2}',
            );
          }).pipe(Effect.provide(makeServingTestLayer(p2.stateHome)));

          // 3. JavaScript import syntax rewriting preserves comments, strings, regexes, and bare/node imports.
          const moduleSrc = [
            '// import "https://outside.example/comment.js";',
            "const text = 'import \"./missing.js\"';",
            'const pattern = /import\\("missing"\\)/;',
            "const template = `import \"./missing.js\" ${await import('./value.js')}`;",
            'export { value } from "./value.js";',
            "const options = await import(/* module */ './options.js', { /* preserved */ });",
            "const computed = import(text, { with: { type: './missing.js' } });",
            'if (globalThis.process) await Promise.all([import("node:fs"), import("ws")]);',
            "",
          ].join("\n");
          const p3 = yield* makeTestPage({
            prefix: "leaf-revisions-",
            html: TEST_PAGE.replace(
              "</head>",
              '<script type="module" src="/page/app.js"></script></head>',
            ),
            files: {
              "page/value.js": "export const value = 1;",
              "page/options.js": "export const options = true;",
              "page/app.js": moduleSrc,
            },
          });
          yield* Effect.gen(function* () {
            const act = yield* activateSource(p3.pageDir);
            assert.isNull(act.error);
            const artifact = yield* readRevisionArtifact(p3.pageDir, act.revision!);
            const delivered = deliverResource(
              artifact.resources.get("/page/app.js")!,
              "/page/app.js",
              (k) => `/revisions/captured${k}`,
            );
            assert.strictEqual(
              decodeUtf8.decode(delivered.data),
              moduleSrc
                .replace(
                  "import('./value.js')",
                  'import("/revisions/captured/page/value.js")',
                )
                .replace(
                  'from "./value.js"',
                  'from "/revisions/captured/page/value.js"',
                )
                .replace("'./options.js'", '"/revisions/captured/page/options.js"'),
            );
            assert.strictEqual(
              decodeUtf8.decode(artifact.resources.get("/page/options.js")!.data),
              "export const options = true;",
            );
          }).pipe(Effect.provide(makeServingTestLayer(p3.stateHome)));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses invalid JS/CSS dependencies while keeping r1 active, reports every problem once, and activates all script kinds",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const p = yield* makeTestPage({
            prefix: "leaf-revisions-",
            files: { "page/data.json": '{"value": 1}', "page/notes.txt": "notes" },
          });
          const outside = pathService.join(p.root, "outside.js");
          yield* fs.writeFileString(outside, "export const value = 1;");

          yield* Effect.gen(function* () {
            const initial = yield* activateSource(p.pageDir);
            assert.deepStrictEqual([initial.error, initial.revision], [null, 1]);

            yield* p.writeHtml(
              TEST_PAGE.replace(
                "</head>",
                '<script type="module" src="/page/app.js"></script></head>',
              ),
            );
            const escapePath = pathService.join(p.pageDir, "page", "escape.js");
            for (const [source, code] of [
              ['import "./missing.js";', "dependency-unreadable"],
              ['import "../../outside.js";', "module-outside-page"],
              ['import "./%2e%2e/%2e%2e/outside.js";', "module-outside-page"],
              ['import "/page/%2e%2e/outside.js";', "module-outside-page"],
              ['import "./data.json?variant";', "dependency-not-local"],
              ['import "./data.json#variant";', "dependency-not-local"],
              ['import "/runtime/events.js";', "module-outside-page"],
              ['import "./notes.txt";', "module-type"],
              ['document.title = "é";', "script-not-utf8"],
              ['import "/runtime/\\x65vents.js";', "module-outside-page"],
              ['import "./escape.js";', "dependency-symlink"],
              ["export {};", "dependency-symlink"],
            ] as const) {
              if (code === "dependency-symlink" && !(yield* fs.exists(escapePath))) {
                yield* fs.symlink(outside, escapePath);
              }
              yield* p.write("page/app.js", latin1Bytes(source));
              const refused = yield* activateSource(p.pageDir);
              assert.isNotNull(refused.error, source);
              assert.deepStrictEqual(
                [refused.revision, refused.created],
                [1, false],
                source,
              );
              const checked = yield* checkSource(
                p.pageDir,
                yield* readEvents(p.pageDir),
              );
              assert.deepStrictEqual(
                checked.errors.map((f) => f.code),
                [code],
                source,
              );
            }
            yield* fs.remove(escapePath);
            yield* fs.remove(pathService.join(p.pageDir, "page", "app.js"));

            yield* p.writeHtml(
              TEST_PAGE.replace(
                "</head>",
                '<link rel="stylesheet" href="/page/style.css"></head>',
              ),
            );
            const sheet = "/page/style.css";
            for (const [css, code, file] of [
              [
                '@import "ftp://outside.example/style.css";',
                "dependency-not-local",
                sheet,
              ],
              [
                '@import "./missing.css";',
                "dependency-unreadable",
                "/page/missing.css",
              ],
              ["main { background: url(a b); }", "css-syntax", sheet],
              ["main { color: red; } }", "css-syntax", sheet],
              ["main { background: url(/page/x.svg", "css-syntax", sheet],
              ['@import "/page/x.css', "css-syntax", sheet],
              [
                'main { background: url("../../private.svg"); }',
                "dependency-outside-page",
                sheet,
              ],
              [
                'main { background: url("./missing.svg"); }',
                "dependency-unreadable",
                "/page/missing.svg",
              ],
            ] as const) {
              yield* p.write("page/style.css", css);
              const refused = yield* activateSource(p.pageDir);
              assert.isNotNull(refused.error, css);
              assert.deepStrictEqual(
                [refused.revision, refused.created],
                [1, false],
                css,
              );
              const checked = yield* checkSource(
                p.pageDir,
                yield* readEvents(p.pageDir),
              );
              assert.deepStrictEqual(
                checked.errors.map((f) => [
                  f.code,
                  f.values["file"] ?? f.values["sheet"],
                ]),
                [[code, file]],
                css,
              );
            }
            yield* fs.remove(pathService.join(p.pageDir, "page", "style.css"));
            yield* p.write("page/style.txt", "p { color: red; }");
            yield* p.writeHtml(
              TEST_PAGE.replace(
                "</head>",
                '<link rel="stylesheet" href="/page/style.txt"></head>',
              ),
            );
            assert.deepStrictEqual(
              (yield* checkSource(p.pageDir, yield* readEvents(p.pageDir))).errors.map(
                (f) => f.code,
              ),
              ["stylesheet-type"],
            );

            // One check reports every capture problem, and combined markup + capture + /media/ each once.
            const all = yield* makeTestPage({
              prefix: "leaf-revisions-",
              html: TEST_PAGE.replace(
                "</head>",
                '<script type="module" src="/page/app.js"></script><link rel="stylesheet" href="/page/style.css"></head>',
              ),
              files: {
                "page/app.js":
                  'import "lodash";\nimport "../../outside.js";\nimport "./missing.js";\n',
                "page/style.css": 'main { background: url("../../private.svg"); }',
                "page/unnamed.js": 'import "/runtime/events.js";',
              },
            });
            yield* fs.symlink(
              outside,
              pathService.join(all.pageDir, "page", "escape.js"),
            );
            const allCapture = yield* checkSource(all.pageDir, []);
            assert.deepStrictEqual(
              allCapture.errors
                .map((f) => [
                  f.code,
                  f.values["file"] ?? null,
                  f.values["specifier"] ?? null,
                ])
                .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
              [
                ["dependency-outside-page", "/page/style.css", "../../private.svg"],
                ["dependency-symlink", "/page/escape.js", null],
                ["dependency-unreadable", "/page/missing.js", null],
                ["module-outside-page", "/page/app.js", "../../outside.js"],
                ["module-outside-page", "/page/unnamed.js", "/runtime/events.js"],
              ],
            );
            assert.strictEqual(
              (yield* activateSource(all.pageDir)).error,
              allCapture.errors.map((f) => f.text).join("; "),
            );

            const combo = yield* makeTestPage({
              prefix: "leaf-revisions-",
              html: TEST_PAGE.replace(
                "</head>",
                '<link rel="stylesheet" href="/page/style.css"><script type="module" src="/page/missing.js"></script></head>',
              ).replace(
                "<h2>Plan</h2>",
                '<h2>Plan</h2><p id="twice">One</p><p id="twice">Two</p>' +
                  '<img id="missing-shot" src="/media/0000000000000001.png" alt="missing">' +
                  '<img id="unserved-shot" src="/media/shot.png" alt="unserved">',
              ),
              files: {
                "page/style.css":
                  'p { background: url("/media/0000000000000002.png"); }',
              },
            });
            assert.deepStrictEqual(
              (yield* checkSource(combo.pageDir, [])).errors
                .map((f) => [f.code, f.values["file"] ?? f.values["ref"] ?? null])
                .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
              [
                ["dependency-unreadable", "/page/missing.js"],
                ["duplicate-ids", null],
                ["missing-media", "/media/0000000000000001.png"],
                ["missing-media", "/media/0000000000000002.png"],
                ["unserved-media", "/media/shot.png"],
              ],
            );

            for (const [authoredScript, at] of [
              ["<script>window.x = 1;</script>", "</main>"],
              [
                '<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>',
                "</main>",
              ],
              [
                '<script type="module" async src="https://unpkg.com/d3"></script>',
                "</main>",
              ],
              ["<script>window.x = 1;</script>", "</body>"],
            ] as const) {
              const sp = yield* makeTestPage({
                prefix: "leaf-revisions-",
                html: TEST_PAGE.replace(at, `${authoredScript}${at}`),
              });
              assert.isNull((yield* activateSource(sp.pageDir)).error, authoredScript);
            }
          }).pipe(Effect.provide(makeServingTestLayer(p.stateHome)));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "preserves CRLF bytes, adopts check reading, never parses history on cold reads, and bounds RevisionCache",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;

          // 1. CRLF preserved + activated revision adopts check reading + cached passages/spoken
          const crlfHtml = TEST_PAGE.replace(
            "</main>",
            "<p>A next version.</p></main>",
          ).replaceAll("\n", "\r\n");
          const crlf = yield* makeTestPage({ prefix: "leaf-revisions-" });
          yield* crlf.write("index.html", utf8.encode(crlfHtml));
          yield* withActivatedPage(
            crlf.pageDir,
            ({ activation, checked, activeReading }) =>
              Effect.sync(() => {
                assert.deepStrictEqual(
                  [activation.error, activation.created],
                  [null, true],
                );
                assert.strictEqual(activeReading!.reading, checked!.reading);
                assert.isTrue(
                  decodeUtf8
                    .decode(activeReading!.reading.document.data)
                    .includes("\r\n"),
                );
                assert.strictEqual(
                  activeReading!.reading.passages,
                  activeReading!.reading.passages,
                );
                assert.strictEqual(
                  activeReading!.reading.spoken,
                  activeReading!.reading.spoken,
                );
              }),
          ).pipe(Effect.provide(makeServingTestLayer(crlf.stateHome)));

          yield* Effect.gen(function* () {
            const events = yield* readEvents(crlf.pageDir);
            const checked = yield* checkSource(crlf.pageDir, events);
            assert.deepStrictEqual(
              [checked.revision.unchanged, checked.revision.candidate],
              [true, 1],
            );
            const loaded1 = yield* loadRevision(crlf.pageDir, 1, events);
            assert.strictEqual(yield* loadRevision(crlf.pageDir, 1, events), loaded1);
            const rawDisk = yield* fs.readFile(
              pathService.join(crlf.pageDir, "index.html"),
            );
            assert.isTrue(Bytes.Equivalence(loaded1.reading.document.data, rawDisk));
            assert.isTrue(Bytes.Equivalence(loaded1.artifact.html, rawDisk));
          }).pipe(Effect.provide(makeServingTestLayer(crlf.stateHome)));

          // 2. Cold source check, Presence.readWork, and cmdPageState never parse deleted r1..r3
          const cold = yield* makeTestPage({ prefix: "leaf-revisions-" });
          const asking = TEST_PAGE.replace(TEST_PAGE_GROUP, TEST_ASKING);
          yield* Effect.gen(function* () {
            for (let edit = 0; edit < 4; edit++) {
              yield* cold.writeHtml(
                (edit === 0
                  ? asking
                  : asking.replace(TEST_ASKING, TEST_SETTLED)
                ).replace("</main>", `<p>edit ${edit}</p></main>`),
              );
              assert.isNull((yield* activateSource(cold.pageDir)).error);
            }
            const events = yield* readEvents(cold.pageDir);
            assert.deepStrictEqual(listRevisions(events), [1, 2, 3, 4]);
            const byRev = revisionEvents(events);
            for (const oldRev of [1, 2, 3]) {
              yield* fs.remove(
                manifestPath(cold.pageDir, byRev.get(oldRev)!.activation!, pathService),
              );
            }
            const readPaths: Array<string> = [];
            const coldAct = yield* activateSource(cold.pageDir).pipe(
              Effect.provide(
                Layer.mergeAll(
                  Layer.succeed(FileSystem.FileSystem, {
                    ...fs,
                    readFile: (p) => {
                      readPaths.push(p);
                      return fs.readFile(p);
                    },
                  }),
                  Path.layer,
                  FileLock.layer,
                  RevisionCache.layer,
                ),
              ),
            );
            assert.deepStrictEqual(
              [coldAct.error, coldAct.created, coldAct.revision],
              [null, false, 4],
            );
            const revisionsDir = pathService.join(cold.pageDir, REVISIONS_DIR);
            assert.isFalse(
              readPaths.some((p) => p.startsWith(revisionsDir) && p.endsWith(".html")),
            );

            const coldLayer = makeAgentsTestLayer(cold.stateHome);
            const workRead = yield* Effect.flatMap(Presence, (pr) =>
              pr.readWork(cold.pageDir, events),
            ).pipe(Effect.provide(coldLayer));
            assert.deepStrictEqual(
              workRead.work.durable.questions.all.map((q) => [
                q["state"],
                q["outcome"],
              ]),
              [["ended", "dropped"]],
            );
            const state = (yield* cmdPageState(cold.pageDir, undefined, {
              includeFinished: true,
            }).pipe(Effect.provide(coldLayer))) as WholePageState;
            assert.deepStrictEqual(
              state.questions.map((q) => [q["state"], q["outcome"]]),
              [["ended", "dropped"]],
            );
          }).pipe(Effect.provide(makeAgentsTestLayer(cold.stateHome)));

          // 3. Data bindings read replaced versions from log and nested samples from live revision alone
          const dataP = yield* makeTestPage({
            prefix: "leaf-revisions-",
            html: TEST_PAGE.replace(
              "<h2>Plan</h2>",
              '<h2>Plan</h2><lf-test-data id="test-data" source="project-feed"></lf-test-data>',
            ),
            pageRegistry: {
              $data: {
                contracts: { rows: { description: "Rows", schema: { type: "array" } } },
              },
              "lf-test-data": {
                description: "Data consumer",
                attributes: {
                  properties: { source: { type: "string" } },
                  required: ["id", "source"],
                },
                content: "empty",
                inputs: { data: { contract: "rows", source: "source" } },
              },
            },
          });
          yield* Effect.gen(function* () {
            assert.isNull((yield* activateSource(dataP.pageDir)).error);
            yield* dataP.writeHtml(
              (yield* dataP.readText("index.html")).replace(
                '<lf-test-data id="test-data" source="project-feed"></lf-test-data>',
                '<lf-sample id="outer" window><template id="outer-page" data-sample>' +
                  '<lf-sample id="inner" window><template id="inner-page" data-sample>' +
                  '<lf-test-data id="test-data" source="fresh-feed"></lf-test-data>' +
                  "</template></lf-sample></template></lf-sample>",
              ),
            );
            assert.isNull((yield* activateSource(dataP.pageDir)).error);
            const events = yield* readEvents(dataP.pageDir);
            assert.deepStrictEqual(
              events
                .filter((e) => e.replaced !== undefined)
                .map((e) => e.replaced!.bindings),
              [{ "project-feed": "rows" }],
            );
            yield* fs.remove(
              manifestPath(
                dataP.pageDir,
                revisionEvents(events).get(1)!.activation!,
                pathService,
              ),
            );
            const candidate = yield* readPageCandidate(dataP.pageDir);
            assert.deepStrictEqual(
              yield* pageDataBindingInventory(
                dataP.pageDir,
                candidate!.registry,
                events,
              ).pipe(Effect.provide(RevisionCache.layer)),
              {
                "fresh-feed": {
                  contract: "rows",
                  consumers: [
                    {
                      widget: "test-data",
                      input: "data",
                      document: "revision r2 sample 'outer-page' sample 'inner-page'",
                    },
                  ],
                },
                "project-feed": { contract: "rows", consumers: [] },
              },
            );
          }).pipe(Effect.provide(makeAgentsTestLayer(dataP.stateHome)));

          // 4. RevisionCache reuses recent entries by identity and evicts past its 64-entry capacity
          const lru = yield* makeTestPage({ prefix: "leaf-revisions-" });
          yield* Effect.gen(function* () {
            for (let n = 1; n <= 66; n++) {
              yield* lru.writeHtml(
                TEST_PAGE.replace("<title>t</title>", `<title>t-${n}</title>`),
              );
              assert.isNull((yield* activateSource(lru.pageDir)).error);
            }
            const events = yield* readEvents(lru.pageDir);
            assert.strictEqual(latestRevision(events), 66);
            const first = yield* loadRevision(lru.pageDir, 1, events);
            assert.strictEqual(yield* loadRevision(lru.pageDir, 1, events), first);
            let last = first;
            for (let n = 2; n <= 66; n++)
              last = yield* loadRevision(lru.pageDir, n, events);
            assert.strictEqual(yield* loadRevision(lru.pageDir, 66, events), last);
            const reloaded = yield* loadRevision(lru.pageDir, 1, events);
            assert.notStrictEqual(reloaded, first);
            assert.strictEqual(reloaded.reading.document.title, "t-1");
          }).pipe(Effect.provide(makeServingTestLayer()));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );
});
