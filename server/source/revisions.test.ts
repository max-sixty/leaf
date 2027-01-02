import { BunServices } from "@effect/platform-bun";
import { assert, describe, it, vi } from "@effect/vitest";
import { Bytes, Effect, FileSystem, Layer, Path } from "effect";
import { HttpServerRequest } from "effect/http";
import { Presence } from "../agents/presence";
import { type WholePageState, cmdPageState } from "../commands/page-state";
import { FileLock } from "../platform/file-lock";
import { activateSource, withActivatedPage } from "../records/activation";
import {
  TEST_ASKING,
  TEST_SETTLED,
  makeServingTestLayer,
  makeTestAgentsLayer,
  makeTestPage,
} from "../records/contract-test-helpers";
import { TEST_PAGE, TEST_PAGE_GROUP } from "../records/test-helpers";
import { readEvents } from "../records/events";
import { pageDataBindingInventory } from "../records/page-data";
import { checkSource } from "../records/source-checks";
import { resourceResponse } from "../serving/assets";
import { deliverResource } from "../serving/delivery";
import { ServingRuntime } from "../serving/runtime";
import { REVISIONS_DIR } from "../storage/files";
import * as htmlModule from "./html";
import { readPageCandidate } from "./layer";
import * as moduleLinks from "./module-links";
import * as passagesModule from "./passages";
import {
  RevisionCache,
  listRevisions,
  loadRevision,
  manifestPath,
  revisionEvents,
} from "./revisions";

const utf8 = new TextEncoder();
const decodeUtf8 = new TextDecoder();
const latin1Bytes = (text: string): Uint8Array =>
  Uint8Array.from([...text].map((ch) => ch.charCodeAt(0) & 0xff));

describe("source/revisions — capture, delivery rebasing, and cold reads", () => {
  it.live(
    "captures the complete dependency graph, every page/ file with served MIME types, and rewrites only real local JS imports",
    () =>
      Effect.gen(function* () {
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
              'import { value } from "./nested/value.js"; import "/runtime/leaf.js"; ' +
              'import "/vendor/effect-ui.js"; window.result = value;',
            "page/nested/value.js": 'export { value } from "../value.js";',
            "page/value.js": "export const value = 1;",
            "page/style.css": '@import "./nested/theme.css";',
            "page/nested/theme.css": 'main { background-image: url("../image.svg"); }',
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
          assert.isFalse(artifact.resources.has("/runtime/leaf.js"));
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
          const { artifact: r2 } = yield* loadRevision(p1.pageDir, 2);
          const { artifact: r1 } = yield* loadRevision(p1.pageDir, 1);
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
          const { artifact } = yield* loadRevision(p2.pageDir, 1);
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
              (yield* loadRevision(p2.pageDir, 2)).artifact.resources.get(
                "/page/data.json",
              )!.data,
            ),
            '{"value": 2}',
          );
        }).pipe(Effect.provide(makeServingTestLayer(p2.stateHome)));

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
          const { artifact } = yield* loadRevision(p3.pageDir, act.revision!);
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
              .replace('from "./value.js"', 'from "/revisions/captured/page/value.js"')
              .replace("'./options.js'", '"/revisions/captured/page/options.js"'),
          );
          assert.strictEqual(
            decodeUtf8.decode(artifact.resources.get("/page/options.js")!.data),
            "export const options = true;",
          );
        }).pipe(Effect.provide(makeServingTestLayer(p3.stateHome)));
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("holds back a script the browser can't run as the page uses it", () =>
    Effect.gen(function* () {
      const module = (code: string) => `<script type="module">${code}</script>`;
      const own = '<script src="/page/app.js"></script>';
      const everything = 'export * from "/widgets/lf-own.js";';
      const ownModule = '<script type="module" src="/page/app.js"></script>';
      for (const [scripts, app, codes] of [
        [module('try { await import("/page/app.js"); } catch {}'), "const = 1;", []],
        [module('try { await import("/page/app.js"); } catch {}'), 'import "x";', []],
        [module('import "/page/app.js";'), "const = 1;", ["js-syntax"]],
        ['<script>import "/page/app.js";</script>', "", ["js-syntax"]],
        ['<script>import("/page/app.js");</script>', "", []],
        [module("with ({}) {}"), "", ["js-syntax"]],
        [own, "with ({}) {}", []],
        [own, "export {};", ["js-syntax"]],
        [ownModule, "with ({}) {}", ["js-syntax"]],
        [module('import "/page/app.js";'), "with ({}) {}", ["js-syntax"]],
        [module('import { b } from "/widgets/lf-own.js";'), "", ["import-name"]],
        [module('import { a } from "/widgets/lf-own.js";'), "", []],
        [module('import { b } from "/page/app.js";'), everything, []],
        [module('import b from "/page/app.js";'), everything, ["import-name"]],
      ] as const) {
        const p = yield* makeTestPage({
          prefix: "leaf-revisions-",
          html: TEST_PAGE.replace("</head>", `${scripts}</head>`),
          files: {
            "page/app.js": app,
            "page/registry.json": JSON.stringify({
              "lf-own": { description: "The page's own.", content: "empty" },
            }),
            "page/widgets/lf-own.js": "export const a = 1;\nexport default a;\n",
          },
        });
        const { errors } = yield* checkSource(p.pageDir, []).pipe(
          Effect.provide(makeServingTestLayer(p.stateHome)),
        );
        assert.deepStrictEqual(
          errors.map((f) => f.code),
          [...codes],
          `${scripts} ${app}`,
        );
      }
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("lets a live page stand on a name an update of Leaf took away", () =>
    Effect.gen(function* () {
      const html = TEST_PAGE.replace(
        "</head>",
        '<script type="module" src="/page/app.js"></script></head>',
      );
      const p = yield* makeTestPage({
        prefix: "leaf-revisions-",
        html,
        files: { "page/app.js": 'import { goneName } from "/runtime/leaf.js";' },
      });
      yield* Effect.gen(function* () {
        // The Leaf that took the page live still had the name.
        const older = vi
          .spyOn(moduleLinks, "moduleFaults")
          .mockImplementation(() => Effect.succeed([]));
        const first = yield* activateSource(p.pageDir).pipe(
          Effect.ensuring(Effect.sync(() => older.mockRestore())),
        );
        assert.deepStrictEqual([first.error, first.revision], [null, 1]);

        const standing = yield* checkSource(p.pageDir, yield* readEvents(p.pageDir));
        assert.deepStrictEqual(
          [standing.errors, standing.notes.map((f) => [f.code, f.severity, f.text])],
          [
            [],
            [
              [
                "import-name",
                "warning",
                '/page/app.js: "/runtime/leaf.js": exports no `goneName`',
              ],
            ],
          ],
        );

        yield* p.write("index.html", html.replace("</main>", "<p>More.</p></main>"));
        const edited = yield* activateSource(p.pageDir);
        assert.strictEqual(edited.revision, 1);
        assert.include(edited.error, "exports no `goneName`");
      }).pipe(Effect.provide(makeServingTestLayer(p.stateHome)));
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses invalid JS/CSS dependencies while keeping r1 active, reports every problem once, and activates all script kinds",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const p = yield* makeTestPage({
          prefix: "leaf-revisions-",
          files: {
            "page/data.json": '{"value": 1}',
            "page/torn.json": "{value: 1}",
            "page/notes.txt": "notes",
            "page/empty.js": "export {};",
            // Nothing loads it, so it may be in any dialect.
            "page/source.js": 'import React from "react";\nexport default <b />;',
          },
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
            ["const = 1;", "js-syntax"],
            ["return 1;", "js-syntax"],
            ['import "lodash";', "import-unserved"],
            ['import "/widgets/lf-none.js";', "import-unserved"],
            ['import { noSuchName } from "/runtime/leaf.js";', "import-name"],
            ['export { value } from "./empty.js";', "import-name"],
            ['import value from "./data.json";', "module-type"],
            ['import { a } from "./data.json" with { type: "json" };', "import-name"],
            ['import a from "./torn.json" with { type: "json" };', "json-syntax"],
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
            const checked = yield* checkSource(p.pageDir, yield* readEvents(p.pageDir));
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
            ['@import "./missing.css";', "dependency-unreadable", "/page/missing.css"],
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
            const checked = yield* checkSource(p.pageDir, yield* readEvents(p.pageDir));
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

          // `page/widgets/*.ts` is stripped to `.js` at capture time while `.ts` outside `page/widgets/`
          // stays verbatim plain text; non-erasable TS and `.ts` symlinks escaping `page/` are refused.
          yield* p.writeHtml(
            TEST_PAGE.replace("</main>", '<lf-typed id="typed-1"></lf-typed></main>'),
          );
          yield* p.write(
            "page/registry.json",
            JSON.stringify({
              "lf-typed": { description: "Typed page widget.", content: "empty" },
            }),
          );
          yield* p.write(
            "page/widgets/helper.ts",
            "export const value: number = 42;\n",
          );
          yield* p.write(
            "page/widgets/lf-typed.ts",
            'import { value } from "./helper.js";\nexport default value;\n',
          );
          yield* p.write("page/widgets/types.d.ts", "export type Ignored = number;\n");
          yield* p.write("page/sample.ts", "export const sample: number = 7;\n");
          const typedAct = yield* activateSource(p.pageDir);
          assert.deepStrictEqual([typedAct.error, typedAct.revision], [null, 2]);
          const loadedTyped = yield* loadRevision(p.pageDir, 2);
          const strippedWidget = new TextDecoder().decode(
            loadedTyped.artifact.resources.get("/page/widgets/lf-typed.js")!.data,
          );
          const strippedHelper = new TextDecoder().decode(
            loadedTyped.artifact.resources.get("/page/widgets/helper.js")!.data,
          );
          assert.include(strippedWidget, 'import { value } from "./helper.js";');
          assert.notInclude(strippedHelper, ": number");
          assert.isUndefined(
            loadedTyped.artifact.resources.get("/page/widgets/types.d.ts"),
          );
          const sampleRes = loadedTyped.artifact.resources.get("/page/sample.ts");
          assert.strictEqual(sampleRes?.mime, "text/plain");
          assert.include(
            new TextDecoder().decode(sampleRes!.data),
            "sample: number = 7",
          );

          yield* p.write(
            "page/widgets/lf-typed.ts",
            "const ok = 1;\nenum Bad { A = 1 }\nexport default ok + Bad.A;\n",
          );
          const badTsChecked = yield* checkSource(
            p.pageDir,
            yield* readEvents(p.pageDir),
          );
          assert.deepStrictEqual(
            badTsChecked.errors.map((f) => f.code),
            ["js-syntax"],
          );
          assert.include(badTsChecked.errors[0]!.text, "lf-typed.ts:2:");

          yield* fs.writeFile(
            pathService.join(p.pageDir, "page", "widgets", "lf-typed.ts"),
            new Uint8Array([0xff, 0xfe]),
          );
          const badUtf8Ts = yield* checkSource(p.pageDir, yield* readEvents(p.pageDir));
          assert.deepStrictEqual(
            badUtf8Ts.errors.map((f) => f.code),
            ["script-not-utf8"],
          );
          assert.include(badUtf8Ts.errors[0]!.text, "lf-typed.ts");

          const outsideTs = pathService.join(p.root, "outside.ts");
          yield* fs.writeFileString(outsideTs, "export const x: number = 1;\n");
          yield* fs.remove(
            pathService.join(p.pageDir, "page", "widgets", "lf-typed.ts"),
          );
          yield* fs.symlink(
            outsideTs,
            pathService.join(p.pageDir, "page", "widgets", "lf-typed.ts"),
          );
          const escapeTsChecked = yield* checkSource(
            p.pageDir,
            yield* readEvents(p.pageDir),
          );
          assert.deepStrictEqual(
            escapeTsChecked.errors.map((f) => f.code),
            ["dependency-symlink"],
          );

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
              ["import-unserved", "/page/app.js", "lodash"],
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
              "page/style.css": 'p { background: url("/media/0000000000000002.png"); }',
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
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "preserves CRLF bytes, adopts check reading, and never parses history on cold reads",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;

        const crlfHtml = TEST_PAGE.replace(
          "</main>",
          "<p>A next version.</p></main>",
        ).replaceAll("\n", "\r\n");
        const crlf = yield* makeTestPage({ prefix: "leaf-revisions-" });
        yield* crlf.write("index.html", utf8.encode(crlfHtml));
        const parseSpy = vi.spyOn(htmlModule, "parseSourceDocument");
        const walkSpy = vi.spyOn(passagesModule, "pagePassages");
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
              assert.strictEqual(parseSpy.mock.calls.length, 1);
              assert.isAbove(activeReading!.reading.spoken.size, 0);
              assert.strictEqual(walkSpy.mock.calls.length, 1);
              assert.isAbove(activeReading!.reading.spoken.size, 0);
              assert.isAbove(activeReading!.reading.passages.text.length, 0);
              assert.strictEqual(walkSpy.mock.calls.length, 1);
              assert.strictEqual(parseSpy.mock.calls.length, 1);
            }),
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              parseSpy.mockRestore();
              walkSpy.mockRestore();
            }),
          ),
          Effect.provide(makeServingTestLayer(crlf.stateHome)),
        );

        yield* Effect.gen(function* () {
          const events = yield* readEvents(crlf.pageDir);
          const checked = yield* checkSource(crlf.pageDir, events);
          assert.deepStrictEqual(
            [checked.revision.unchanged, checked.revision.candidate],
            [true, 1],
          );
          const coldParseSpy = vi.spyOn(htmlModule, "parseSourceDocument");
          const coldWalkSpy = vi.spyOn(passagesModule, "pagePassages");
          yield* Effect.gen(function* () {
            const loaded1 = yield* loadRevision(crlf.pageDir, 1, events);
            assert.isAbove(loaded1.reading.spoken.size, 0);
            assert.strictEqual(coldParseSpy.mock.calls.length, 0);
            assert.strictEqual(coldWalkSpy.mock.calls.length, 1);
            coldWalkSpy.mockClear();
            const loaded2 = yield* loadRevision(crlf.pageDir, 1, events);
            assert.strictEqual(loaded2, loaded1);
            assert.isAbove(loaded2.reading.spoken.size, 0);
            assert.strictEqual(coldParseSpy.mock.calls.length, 0);
            assert.strictEqual(coldWalkSpy.mock.calls.length, 0);
            const rawDisk = yield* fs.readFile(
              pathService.join(crlf.pageDir, "index.html"),
            );
            assert.isTrue(Bytes.Equivalence(loaded1.reading.document.data, rawDisk));
            assert.isTrue(Bytes.Equivalence(loaded1.artifact.html, rawDisk));
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                coldParseSpy.mockRestore();
                coldWalkSpy.mockRestore();
              }),
            ),
          );
        }).pipe(Effect.provide(makeServingTestLayer(crlf.stateHome)));

        const cold = yield* makeTestPage({ prefix: "leaf-revisions-" });
        const asking = TEST_PAGE.replace(TEST_PAGE_GROUP, TEST_ASKING);
        yield* Effect.gen(function* () {
          for (let edit = 0; edit < 4; edit++) {
            yield* cold.writeHtml(
              (edit === 0 ? asking : asking.replace(TEST_ASKING, TEST_SETTLED)).replace(
                "</main>",
                `<p>edit ${edit}</p></main>`,
              ),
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

          const coldLayer = makeTestAgentsLayer(cold.stateHome);
          const workRead = yield* Effect.flatMap(Presence, (pr) =>
            pr.readWork(cold.pageDir, events),
          ).pipe(Effect.provide(coldLayer));
          assert.deepStrictEqual(
            workRead.work.durable.questions.all.map((q) => [q["state"], q["outcome"]]),
            [["ended", "dropped"]],
          );
          const state = (yield* cmdPageState(cold.pageDir, undefined, {
            includeFinished: true,
          }).pipe(Effect.provide(coldLayer))) as WholePageState;
          assert.deepStrictEqual(
            state.questions.map((q) => [q["state"], q["outcome"]]),
            [["ended", "dropped"]],
          );
        }).pipe(Effect.provide(makeTestAgentsLayer(cold.stateHome)));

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
        }).pipe(Effect.provide(makeTestAgentsLayer(dataP.stateHome)));
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
