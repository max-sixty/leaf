/**
 * Contract tests for `server/source/layer-sheets.ts`: composed layer files,
 * browser module populations, `@import` expansion & cycle refusal, EOF recovery,
 * surrogate escapes, and package snapshot sheet copying.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { relPkg } from "../commands/cli-test-helpers";
import { cmdPackageInstall } from "../pages/packages";
import { FileLock } from "../platform/file-lock";
import { readShipped } from "../platform/shipped-js";
import { writeFiles } from "../platform/fs-test-helpers";
import { pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  type CssBlockItem,
  parseCssBlockContents,
  parseStylesheet,
  serializeComponentValues,
} from "./css";
import {
  checkPackageLayer,
  composeLayerFiles,
  expandCssSheet,
  readPackageBytes,
  THEME_SCOPE,
} from "./layer-sheets";
import { readLayerPackages, readPackage } from "./layer";
import { MODULES } from "./registry";
import { decodeUtf8Strict, dependencyReference } from "./urls";

const utf8 = new TextDecoder();

const composeFromRoots = Effect.fnUntraced(function* (...roots: ReadonlyArray<string>) {
  const snapshots = yield* Effect.forEach(roots, readPackage);
  const files = yield* composeLayerFiles(snapshots);
  return new Map([...files.entries()].map(([logical, { data }]) => [logical, data]));
});

const cssShape = (rule: CssBlockItem): unknown => {
  if (rule.type === "qualified-rule") {
    return serializeComponentValues(rule.prelude).trim();
  }
  if (rule.type === "at-rule" && rule.content !== undefined) {
    return [
      serializeComponentValues(rule.prelude).trim(),
      parseCssBlockContents(rule.content).map(cssShape),
    ];
  }
  return rule.type;
};

describe("source/layer-sheets (composed layer files, @import, EOF, surrogates, and module population)", () => {
  it.live(
    "selected layer holds its packages and nested modules, excludes runtime/kernel vendor, and exposes helper modules",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-sheets-" });

        // 1. Selected bundled + local packages land in flat /widgets and /vendor without runtime files.
        const commandHub = pathService.join(
          root,
          "tests",
          "fixtures",
          "packages",
          "work",
        );
        const pkgs = yield* readLayerPackages(
          {
            packages: [
              relPkg(pathService, commandHub, tmp),
              "diagram",
              "diff",
              "playground",
            ],
          },
          tmp,
        );
        const files = yield* composeLayerFiles(pkgs);
        for (const present of [
          "/theme.css",
          "/widgets/lf-tabs.js",
          "/widgets/lf-chart.js",
          "/vendor/plot.esm.js",
          "/widgets/lf-diagram.js",
          "/vendor/pele.esm.js",
          "/vendor/pele.LICENSES.txt",
          "/widgets/lf-diff.js",
          "/vendor/pierre-diffs.esm.js",
        ]) {
          assert.isTrue(files.has(present), present);
        }
        for (const absent of [
          "/leaf.js",
          "/vendor/jsdiff.esm.js",
          "/vendor/floating-ui.esm.js",
        ]) {
          assert.isFalse(files.has(absent), absent);
        }
        assert.isFalse([...files.keys()].some((p) => p.startsWith("/runtime/")));

        // 2. Nested widget modules compose verbatim while path-traversal references are refused.
        yield* writeFiles(pathService.join(tmp, "nested"), {
          "widgets/nested-package/fold/model.js": "export const model = 'package';\n",
        });
        const nestedFiles = yield* composeLayerFiles(
          yield* readLayerPackages({ packages: ["./nested"] }, tmp),
        );
        assert.strictEqual(
          utf8.decode(nestedFiles.get("/widgets/nested-package/fold/model.js")!.data),
          "export const model = 'package';\n",
        );
        assert.isTrue(
          dependencyReference("../../events.jsonl", "/vendor/a.js", { module: true })
            ._tag === "Failure",
        );
        assert.isTrue(
          dependencyReference("../leaf.js", "/vendor/a.js", { module: true })._tag ===
            "Success",
        );

        // 3. Layer composer is the complete browser module population including helper modules.
        const diagramComp = yield* checkPackageLayer(
          yield* readPackageBytes(pathService.join(root, "packages", "diagram")),
        );
        const upgraded = new Set(
          Object.keys(diagramComp.registry[MODULES] as Record<string, string>).map(
            (tag) => `/widgets/${tag}.js`,
          ),
        );
        for (const tag of [
          "/widgets/lf-suggestion.js",
          "/widgets/lf-options.js",
          "/widgets/lf-diagram.js",
        ]) {
          assert.isTrue(upgraded.has(tag), tag);
        }
        for (const mod of upgraded) assert.isTrue(diagramComp.files.has(mod), mod);
        for (const helper of [
          "/widgets/option-face.js",
          "/widgets/lf-options-settled.js",
        ]) {
          assert.isTrue(diagramComp.files.has(helper), helper);
        }

        // 4. Replacing a helper a bundled widget imports is allowed; an unimported misnamed module is refused.
        const helperRel = "widgets/lf-options-settled.js";
        const bundledHelper = utf8.decode(
          yield* readShipped(pathService.join(root, "packages", "default", helperRel)),
        );
        const makeHelperPkg = (name: string, modules: ReadonlyArray<string>) => {
          const pkg = pathService.join(tmp, name);
          return writeFiles(pkg, {
            "registry.json": "{}",
            ...Object.fromEntries(
              modules.map((m) => [m, `${bundledHelper}// The package's own.\n`]),
            ),
          }).pipe(Effect.as(pkg));
        };

        const ownComp = yield* checkPackageLayer(
          yield* readPackageBytes(yield* makeHelperPkg("own", [helperRel])),
        );
        assert.isTrue(
          utf8
            .decode(ownComp.files.get(`/${helperRel}`)!.data)
            .endsWith("// The package's own.\n"),
        );

        const refused = yield* checkPackageLayer(
          yield* readPackageBytes(
            yield* makeHelperPkg("misnamed", [
              helperRel,
              "widgets/lf-options-setled.js",
            ]),
          ),
        ).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "RefusedError");
        if (refused._tag === "RefusedError") {
          assert.include(refused.reason, "nothing loads these modules");
          assert.include(refused.reason, "widgets/lf-options-setled.js");
          assert.notInclude(refused.reason, helperRel);
        }

        // 5. A module's import of a file the layer lacks is refused, and a file it has,
        //    its own or a package's under it, or might have, isn't.
        const importing = (name: string, specifier: string) =>
          writeFiles(pathService.join(tmp, name), {
            "registry.json": "{}",
            [helperRel]: `import ${JSON.stringify(specifier)};\n`,
            "widgets/own.js": "export {};\n",
          }).pipe(
            Effect.andThen(readPackageBytes(pathService.join(tmp, name))),
            Effect.flatMap(checkPackageLayer),
            Effect.result,
          );
        for (const [name, specifier, stands] of [
          ["beside", "./own.js", true],
          ["under", "./option-face.js", true],
          ["another", "/widgets/lf-another.js", true],
          ["public", "../runtime/leaf.js", true],
          ["absent", "./missing.js", false],
        ] as const) {
          const outcome = yield* importing(name, specifier);
          assert.strictEqual(outcome._tag, stands ? "Success" : "Failure", name);
        }

        // 6. An import of a file of Leaf's that no public module names is refused, whatever
        //    the module's language and however it writes the address, unless the package
        //    ships a file of that name itself.
        for (const [name, files, stands] of [
          ["effect", { "widgets/a.ts": "/vendor/effect.js" }, false],
          ["relative", { "widgets/a.js": "../vendor/effect.js" }, false],
          ["library", { "widgets/a.js": "/vendor/codemirror.esm.js" }, false],
          ["vendored", { "vendor/a.js": "/vendor/codemirror.esm.js" }, false],
          ["runtime", { "widgets/a.js": "/runtime/shared/controls.js" }, false],
          ["runtime-ts", { "widgets/a.ts": "/runtime/shared/controls.js" }, false],
          ["public", { "widgets/a.ts": "/vendor/effect-ui.js" }, true],
          [
            "replaced",
            { "widgets/a.js": "../vendor/purify.esm.js", "vendor/purify.esm.js": null },
            true,
          ],
        ] as const) {
          const dir = pathService.join(tmp, `private-${name}`);
          yield* writeFiles(dir, {
            "registry.json": "{}",
            "widgets/entry.js": 'import "./a.js";\nimport "./entry.js";\n',
            "widgets/a.js": "export {};\n",
            ...Object.fromEntries(
              Object.entries(files).map(([rel, specifier]) => [
                rel,
                specifier === null
                  ? "export {};\n"
                  : `import ${JSON.stringify(specifier)};\n`,
              ]),
            ),
          });
          if (Object.hasOwn(files, "widgets/a.ts"))
            yield* fs.remove(pathService.join(dir, "widgets/a.js"));
          const outcome = yield* readPackageBytes(dir).pipe(
            Effect.flatMap(checkPackageLayer),
            Effect.result,
          );
          assert.strictEqual(outcome._tag, stands ? "Success" : "Failure", name);
          if (outcome._tag === "Failure" && outcome.failure._tag === "RefusedError")
            assert.deepStrictEqual(
              outcome.failure.findings?.map((finding) => finding.code),
              ["module-private"],
              name,
            );
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "preserves EOF boundaries, expands @import in place, refuses invalid/cyclic imports, and handles surrogate escapes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-css-comp-" });

        // 1. EOF recovery stays inside each source before layer wrapping.
        for (const [idx, firstCss] of [
          String.raw`.x { --token: \{; }`,
          "@media print { .x { color: red;",
          String.raw`@media print { .x { --token: \} \}`,
          "/* a comment ending at EOF",
        ].entries()) {
          const first = pathService.join(tmp, `eof-${idx}-a`);
          const second = pathService.join(tmp, `eof-${idx}-b`);
          yield* writeFiles(first, { "base.css": firstCss });
          yield* writeFiles(second, { "theme.css": ".y { color: red; }" });
          const rules = parseStylesheet(
            utf8.decode((yield* composeFromRoots(first, second)).get("/theme.css")!),
          );
          assert.deepStrictEqual(
            rules.map((r) => (r.type === "at-rule" ? r.lowerName : r.type)),
            ["layer", "layer", "layer"],
            firstCss,
          );
          const last = rules[rules.length - 1]!;
          assert.strictEqual(last.type, "at-rule");
          if (last.type === "at-rule" && last.content !== undefined) {
            assert.strictEqual(
              serializeComponentValues(last.prelude).trim(),
              "lf-theme",
            );
            const inner = parseCssBlockContents(last.content);
            assert.strictEqual(inner.length, 1);
            assert.deepStrictEqual(cssShape(inner[0]!), [
              THEME_SCOPE,
              [".y:where(:scope, :scope *)"],
            ]);
          }
        }

        // 2. @import expands in place with optional layer() and preserves EOF recovery.
        const kernel = pathService.join(tmp, "kernel");
        const impPkg = pathService.join(tmp, "imp-pkg");
        yield* writeFiles(kernel, { "base.css": "" });
        yield* writeFiles(impPkg, {
          "defaults.css":
            '@import "./parts/open.css";\n@import url(parts/layered.css) layer(extra);\n.after { color: blue; }\n',
          "parts/open.css": ".open { color: red;",
          "parts/layered.css": ".layered { color: green; }",
        });
        const impComposed = utf8.decode(
          (yield* composeFromRoots(kernel, impPkg)).get("/theme.css")!,
        );
        assert.notInclude(impComposed, "@import");
        const impBytes = yield* readPackageBytes(impPkg);
        assert.isTrue(impBytes.bytes.has("parts/open.css"));
        assert.isTrue(impBytes.bytes.has("parts/layered.css"));
        const impRules = parseStylesheet(impComposed);
        assert.deepStrictEqual(cssShape(impRules[impRules.length - 1]!), [
          "lf-base",
          [".open", ["extra", [".layered"]], ".after"],
        ]);

        // 3. Invalid @import targets (outside, rooted, remote, media condition) are refused.
        const badImpDir = pathService.join(tmp, "bad-imp");
        yield* writeFiles(tmp, { "outside.css": ".outside {}" });
        yield* writeFiles(badImpDir, { "a.css": ".a {}" });
        for (const imported of [
          '"../outside.css"',
          '"/theme.css"',
          '"https://example.com/a.css"',
          '"a.css" print',
        ]) {
          yield* writeFiles(badImpDir, { "base.css": `@import ${imported};\n` });
          const err = yield* composeFromRoots(badImpDir).pipe(Effect.flip);
          assert.strictEqual(err._tag, "RefusedError", imported);
          if (err._tag === "RefusedError")
            assert.match(err.reason, /import/i, imported);
        }

        // 4. Cyclic @import is refused naming the cycle while readPackageBytes still terminates.
        const cyclePkg = pathService.join(tmp, "cycle");
        yield* writeFiles(cyclePkg, {
          "defaults.css": '@import "a.css";\n',
          "a.css": '@import "b.css";\n.a {}\n',
          "b.css": '@import "a.css";\n.b {}\n',
        });
        const cycleErr = yield* composeFromRoots(kernel, cyclePkg).pipe(Effect.flip);
        assert.strictEqual(cycleErr._tag, "RefusedError");
        if (cycleErr._tag === "RefusedError") {
          assert.match(cycleErr.reason, /a\.css -> .*b\.css -> .*a\.css/);
        }
        const cycleBytes = yield* readPackageBytes(cyclePkg);
        assert.isTrue(cycleBytes.bytes.has("a.css") && cycleBytes.bytes.has("b.css"));

        // 5. Surrogate escapes compose as valid UTF-8 without losing surrounding non-ASCII text.
        for (const [idx, css] of [
          String.raw`.x { content: "\d800"; }`,
          String.raw`.\dfff {}`,
          String.raw`.x { background: url(\d800.svg); }`,
        ].entries()) {
          const surr = pathService.join(tmp, `surr-${idx}`);
          yield* writeFiles(surr, { "base.css": `:root { --kept: "é🍂"; }\n${css}` });
          const decoded = decodeUtf8Strict(
            (yield* composeFromRoots(surr)).get("/theme.css")!,
          );
          assert.strictEqual(decoded._tag, "Success", css);
          if (decoded._tag === "Success") {
            assert.include(decoded.success, "é🍂");
            assert.isTrue(decoded.success.isWellFormed(), css);
          }
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "collects every imported sheet (including escapes & syntax-error sheets) and preserves package sheet roles across widget additions and installs",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const browserDir = pathService.join(yield* pluginRoot(), "browser");
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-sheets-" });

        // 1. readPackageBytes follows @import through comments, /**/, uppercase, escapes, and broken CSS.
        const split = pathService.join(tmp, "split");
        yield* writeFiles(split, {
          "defaults.css": '@import "./styles/part.css";\n',
          "styles/old.css": ".split-part { color: green; }\n",
          "styles/new.css": ".split-part { color: green; }\n",
        });
        const part = pathService.join(split, "styles", "part.css");
        const held = () =>
          readPackageBytes(split).pipe(
            Effect.map((pkg) =>
              [...pkg.bytes.keys()]
                .filter((k) => k !== "defaults.css" && k !== "styles/part.css")
                .sort(),
            ),
          );

        for (const [content, expected] of [
          ['@import "old.css";\n', ["styles/old.css"]],
          ['/* @import "new.css"; */ @import/**/"old.css";\n', ["styles/old.css"]],
          ["@IMPORT url( new.css ) layer(extra);\n", ["styles/new.css"]],
          [
            `p { content: '@import "new.css"'; } @import url(o\\6c d.css);\n`,
            ["styles/old.css"],
          ],
          ['p { color: ] } @import "new.css";', ["styles/new.css"]],
        ] as const) {
          yield* fs.writeFileString(part, content);
          assert.deepStrictEqual(yield* held(), [...expected], content);
        }
        const brokenSheetErr = yield* expandCssSheet(split, "defaults.css").pipe(
          Effect.flip,
        );
        assert.strictEqual(brokenSheetErr._tag, "RefusedError");
        if (brokenSheetErr._tag === "RefusedError") {
          assert.match(brokenSheetErr.reason, /part\.css syntax error/);
        }

        // 2. Adding a widget declaration leaves composed sheets unchanged, and installing preserves every sheet identically.
        const contrib = pathService.join(tmp, "contributions");
        yield* writeFiles(contrib, {
          "registry.json": "{}",
          "overrides.css": "/* overrides.css */ p { color: purple; }",
        });
        const before = yield* composeFromRoots(browserDir, contrib);
        yield* writeFiles(contrib, {
          "registry.json": JSON.stringify({
            "lf-contribution": {
              description: "Contribution.",
              attributes: { properties: {} },
              content: "empty",
            },
          }),
        });
        assert.deepStrictEqual(yield* composeFromRoots(browserDir, contrib), before);

        yield* writeFiles(contrib, {
          "theme.css": "lf-contribution { color: green; }",
          "defaults.css": "lf-contribution { color: green; }",
          "widget-shadow.css": "lf-contribution { color: green; }",
          "chrome.css": "lf-contribution { color: green; }",
        });
        const installLayer = Layer.mergeAll(FileLock.layer, StateHome.layer).pipe(
          Layer.provideMerge(
            ConfigProvider.layer(
              ConfigProvider.fromEnvRecord({
                XDG_STATE_HOME: pathService.join(tmp, "state"),
              }),
            ),
          ),
        );
        const installed = yield* cmdPackageInstall(contrib).pipe(
          Effect.provide(installLayer),
        );
        assert.deepStrictEqual(
          yield* composeFromRoots(browserDir, installed.package),
          yield* composeFromRoots(browserDir, contrib),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
