/**
 * Contract tests for `server/source/layer-sheets.ts`: composed layer files,
 * browser module populations, `@import` expansion & cycle refusal, EOF recovery,
 * surrogate escapes, and package snapshot sheet copying.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { cmdPackageInstall } from "../pages/packages";
import { FileLock } from "../platform/file-lock";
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
} from "./layer-sheets";
import { readLayerPackages, readPackage } from "./layer";
import { MODULES } from "./registry";
import { decodeUtf8Strict, dependencyReference } from "./urls";

const utf8 = new TextDecoder();

const composeFromRoots = Effect.fnUntraced(function* (
  ...roots: ReadonlyArray<string>
) {
  const snapshots = yield* Effect.forEach(roots, readPackage);
  const files = yield* composeLayerFiles(snapshots);
  return new Map(
    [...files.entries()].map(([logical, { data }]) => [logical, data]),
  );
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
        const relHub = pathService.relative(tmp, commandHub);
        const pkgs = yield* readLayerPackages(
          {
            packages: [
              relHub.startsWith(".") ? relHub : `./${relHub}`,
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
        const nestedPkg = pathService.join(tmp, "nested");
        yield* fs.makeDirectory(
          pathService.join(nestedPkg, "widgets", "nested-package", "fold"),
          { recursive: true },
        );
        yield* fs.writeFileString(
          pathService.join(
            nestedPkg,
            "widgets",
            "nested-package",
            "fold",
            "model.js",
          ),
          "export const model = 'package';\n",
        );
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
        const diagramSnap = yield* readPackageBytes(
          pathService.join(root, "packages", "diagram"),
        );
        const diagramComp = yield* checkPackageLayer(diagramSnap);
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
        for (const mod of upgraded) {
          assert.isTrue(diagramComp.files.has(mod), mod);
        }
        for (const helper of [
          "/widgets/option-face.js",
          "/widgets/lf-options-settled.js",
        ]) {
          assert.isTrue(diagramComp.files.has(helper), helper);
        }

        // 4. Replacing a helper a bundled widget imports is allowed; an unimported misnamed module is refused.
        const helperRel = "widgets/lf-options-settled.js";
        const bundledHelper = yield* fs.readFileString(
          pathService.join(root, "packages", "default", helperRel),
        );
        const makeHelperPkg = Effect.fnUntraced(function* (
          name: string,
          modules: ReadonlyArray<string>,
        ) {
          const pkg = pathService.join(tmp, name);
          yield* fs.makeDirectory(pathService.join(pkg, "widgets"), {
            recursive: true,
          });
          yield* fs.writeFileString(pathService.join(pkg, "registry.json"), "{}");
          for (const mod of modules) {
            yield* fs.writeFileString(
              pathService.join(pkg, mod),
              `${bundledHelper}// The package's own.\n`,
            );
          }
          return pkg;
        });

        const ownPkg = yield* makeHelperPkg("own", [helperRel]);
        const ownComp = yield* checkPackageLayer(yield* readPackageBytes(ownPkg));
        assert.isTrue(
          utf8
            .decode(ownComp.files.get(`/${helperRel}`)!.data)
            .endsWith("// The package's own.\n"),
        );

        const misnamedPkg = yield* makeHelperPkg("misnamed", [
          helperRel,
          "widgets/lf-options-setled.js",
        ]);
        const refused = yield* checkPackageLayer(
          yield* readPackageBytes(misnamedPkg),
        ).pipe(Effect.flip);
        assert.strictEqual(refused._tag, "RefusedError");
        if (refused._tag === "RefusedError") {
          assert.include(refused.reason, "nothing loads these modules");
          assert.include(refused.reason, "widgets/lf-options-setled.js");
          assert.notInclude(refused.reason, helperRel);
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
          yield* fs.makeDirectory(first);
          yield* fs.makeDirectory(second);
          yield* fs.writeFileString(pathService.join(first, "base.css"), firstCss);
          yield* fs.writeFileString(
            pathService.join(second, "theme.css"),
            ".y { color: red; }",
          );
          const composed = utf8.decode(
            (yield* composeFromRoots(first, second)).get("/theme.css")!,
          );
          const rules = parseStylesheet(composed);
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
            assert.strictEqual(cssShape(inner[0]!), ".y");
          }
        }

        // 2. @import expands in place with optional layer() and preserves EOF recovery.
        const kernel = pathService.join(tmp, "kernel");
        yield* fs.makeDirectory(kernel);
        yield* fs.writeFileString(pathService.join(kernel, "base.css"), "");
        const impPkg = pathService.join(tmp, "imp-pkg");
        yield* fs.makeDirectory(pathService.join(impPkg, "parts"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(impPkg, "defaults.css"),
          '@import "./parts/open.css";\n@import url(parts/layered.css) layer(extra);\n.after { color: blue; }\n',
        );
        yield* fs.writeFileString(
          pathService.join(impPkg, "parts", "open.css"),
          ".open { color: red;",
        );
        yield* fs.writeFileString(
          pathService.join(impPkg, "parts", "layered.css"),
          ".layered { color: green; }",
        );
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
        yield* fs.makeDirectory(badImpDir);
        yield* fs.writeFileString(pathService.join(tmp, "outside.css"), ".outside {}");
        yield* fs.writeFileString(pathService.join(badImpDir, "a.css"), ".a {}");
        for (const imported of [
          '"../outside.css"',
          '"/theme.css"',
          '"https://example.com/a.css"',
          '"a.css" print',
        ]) {
          yield* fs.writeFileString(
            pathService.join(badImpDir, "base.css"),
            `@import ${imported};\n`,
          );
          const err = yield* composeFromRoots(badImpDir).pipe(Effect.flip);
          assert.strictEqual(err._tag, "RefusedError", imported);
          if (err._tag === "RefusedError") {
            assert.match(err.reason, /import/i, imported);
          }
        }

        // 4. Cyclic @import is refused naming the cycle while readPackageBytes still terminates.
        const cyclePkg = pathService.join(tmp, "cycle");
        yield* fs.makeDirectory(cyclePkg);
        yield* fs.writeFileString(
          pathService.join(cyclePkg, "defaults.css"),
          '@import "a.css";\n',
        );
        yield* fs.writeFileString(
          pathService.join(cyclePkg, "a.css"),
          '@import "b.css";\n.a {}\n',
        );
        yield* fs.writeFileString(
          pathService.join(cyclePkg, "b.css"),
          '@import "a.css";\n.b {}\n',
        );
        const cycleErr = yield* composeFromRoots(kernel, cyclePkg).pipe(Effect.flip);
        assert.strictEqual(cycleErr._tag, "RefusedError");
        if (cycleErr._tag === "RefusedError") {
          assert.match(cycleErr.reason, /a\.css -> .*b\.css -> .*a\.css/);
        }
        const cycleBytes = yield* readPackageBytes(cyclePkg);
        assert.isTrue(cycleBytes.bytes.has("a.css"));
        assert.isTrue(cycleBytes.bytes.has("b.css"));

        // 5. Surrogate escapes compose as valid UTF-8 without losing surrounding non-ASCII text.
        for (const [idx, css] of [
          String.raw`.x { content: "\d800"; }`,
          String.raw`.\dfff {}`,
          String.raw`.x { background: url(\d800.svg); }`,
        ].entries()) {
          const surr = pathService.join(tmp, `surr-${idx}`);
          yield* fs.makeDirectory(surr);
          yield* fs.writeFileString(
            pathService.join(surr, "base.css"),
            `:root { --kept: "é🍂"; }\n${css}`,
          );
          const raw = (yield* composeFromRoots(surr)).get("/theme.css")!;
          const decoded = decodeUtf8Strict(raw);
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
        const root = yield* pluginRoot();
        const browserDir = pathService.join(root, "browser");
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-sheets-" });

        // 1. readPackageBytes follows @import through comments, /**/, uppercase, escapes, and broken CSS.
        const split = pathService.join(tmp, "split");
        yield* fs.makeDirectory(pathService.join(split, "styles"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(split, "defaults.css"),
          '@import "./styles/part.css";\n',
        );
        const part = pathService.join(split, "styles", "part.css");
        for (const name of ["old", "new"]) {
          yield* fs.writeFileString(
            pathService.join(split, "styles", `${name}.css`),
            ".split-part { color: green; }\n",
          );
        }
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
        const canonicalSplit = yield* fs.realPath(split);
        const brokenSheetErr = yield* expandCssSheet(
          split,
          canonicalSplit,
          "defaults.css",
        ).pipe(Effect.flip);
        assert.strictEqual(brokenSheetErr._tag, "RefusedError");
        if (brokenSheetErr._tag === "RefusedError") {
          assert.match(brokenSheetErr.reason, /part\.css syntax error/);
        }

        // 2. Adding a widget declaration leaves composed sheets unchanged, and installing preserves every sheet identically.
        const contrib = pathService.join(tmp, "contributions");
        yield* fs.makeDirectory(contrib);
        yield* fs.writeFileString(pathService.join(contrib, "registry.json"), "{}");
        yield* fs.writeFileString(
          pathService.join(contrib, "overrides.css"),
          "/* overrides.css */ p { color: purple; }",
        );
        const before = yield* composeFromRoots(browserDir, contrib);
        yield* fs.writeFileString(
          pathService.join(contrib, "registry.json"),
          JSON.stringify({
            "lf-contribution": {
              description: "Contribution.",
              attributes: { properties: {} },
              content: "empty",
            },
          }),
        );
        const afterWidget = yield* composeFromRoots(browserDir, contrib);
        assert.deepStrictEqual(afterWidget, before);

        for (const name of [
          "theme.css",
          "defaults.css",
          "widget-shadow.css",
          "chrome.css",
        ]) {
          yield* fs.writeFileString(
            pathService.join(contrib, name),
            "lf-contribution { color: green; }",
          );
        }
        const stateHome = pathService.join(tmp, "state");
        const installLayer = Layer.mergeAll(FileLock.layer, StateHome.layer).pipe(
          Layer.provideMerge(
            ConfigProvider.layer(
              ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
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
