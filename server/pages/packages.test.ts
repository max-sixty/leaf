import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path, PlatformError } from "effect";
import { FileLock } from "../platform/file-lock";
import { writeJsonFile } from "../platform/fs-test-helpers";
import {
  cmdReference,
  extractAuthorDescription,
  LAYER_FILE,
  namedPackage,
  selectablePackages,
} from "../source/layer";
import { KERNEL_PROTOCOL, type RegistryObject } from "../source/registry";
import { EVENTS_FILE, statIfExists } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  cmdPackageCheck,
  cmdPackageInit,
  cmdPackageInstall,
  cmdPackageList,
  cmdPackageRun,
  cmdPackageTypes,
  hasInlineScriptMetadata,
  resolveUvBinary,
  starterElementDeclaration,
  starterWidgetModule,
  starterWidgetStyles,
} from "./packages";

const withStateHome = (stateHomeDir: string) =>
  Layer.mergeAll(FileLock.layer, StateHome.layer).pipe(
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({ env: { XDG_STATE_HOME: stateHomeDir } }),
      ),
    ),
  );

describe("package check on TypeScript widgets", () => {
  const checkWidget = Effect.fnUntraced(function* (
    files: Readonly<Record<string, string>>,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const tmp = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-types-" }),
    );
    const root = pathService.join(tmp, "kit");
    yield* cmdPackageInit(root, ["lf-kit"]).pipe(
      Effect.provide(withStateHome(pathService.join(tmp, "state"))),
    );
    yield* fs.makeDirectory(pathService.join(root, "vendor"));
    yield* Effect.forEach(Object.entries(files), ([rel, text]) =>
      fs.writeFileString(pathService.join(root, rel), text),
    );
    const { findings, status } = yield* cmdPackageCheck(root);
    return {
      status,
      found: findings.map(({ code, values }) => [
        code,
        pathService.relative(root, String(values?.["file"])),
        ...(values?.["rule"] ? [values["line"], values["rule"]] : []),
      ]),
    };
  });

  it.live("names the line of each type error, and passes an import with no types", () =>
    Effect.gen(function* () {
      const faulty = [
        'import { Draft, readAtom, noSuchName } from "/runtime/leaf.js";',
        'import { gone } from "/runtime/lib/gone.js";',
        "export const words = (rejected: boolean) => {",
        '  const draft = rejected && readAtom(Draft.family({ id: "a", verb: "choose" }));',
        "  return draft?.text.trim();",
        "};",
        "export const rest = [noSuchName, gone];",
      ].join("\n");
      assert.deepStrictEqual(yield* checkWidget({ "widgets/words.ts": faulty }), {
        status: 1,
        found: [
          ["type-error", "widgets/words.ts", 1, "TS2305"],
          ["type-error", "widgets/words.ts", 2, "TS2307"],
          ["type-error", "widgets/words.ts", 5, "TS2339"],
        ],
      });

      const untyped = [
        'import { rows } from "./helper.js";',
        'import { draw } from "../vendor/lib.js";',
        'import { draw as served } from "/vendor/lib.js";',
        'import Other from "/widgets/lf-other.js";',
        'import { select } from "https://esm.sh/d3-selection@3";',
        "rows.push(draw(1), served(2), Other, select);",
      ].join("\n");
      assert.deepStrictEqual(
        yield* checkWidget({
          "widgets/imports.ts": untyped,
          "widgets/helper.js": "export const rows = [];\n",
          "vendor/lib.js": "export const draw = (x) => x;\n",
        }),
        { status: 0, found: [] },
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("refuses widgets whose types are older than registry.json", () =>
    Effect.gen(function* () {
      const declaration = starterElementDeclaration("lf-kit");
      assert.deepStrictEqual(
        yield* checkWidget({
          "registry.json": JSON.stringify({
            "lf-kit": declaration,
            "lf-note": starterElementDeclaration("lf-note"),
          }),
          "widgets/lf-note.js": "export default {};\n",
        }),
        { status: 1, found: [["stale-types", "registry.d.ts"]] },
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("refuses a worked example that a page would refuse", () =>
    Effect.gen(function* () {
      const kit = starterElementDeclaration("lf-kit");
      const checked = (size: Record<string, unknown>) =>
        checkWidget({
          "registry.json": JSON.stringify({
            "lf-kit": {
              ...kit,
              attributes: { properties: { choice: { enum: ["yes", "no"] }, size } },
              example:
                '<lf-group id="q" label="Go ahead?"><lf-kit id="kit" size="3"></lf-kit></lf-group>',
            },
          }),
        });
      // An attribute's value is text, so no value a page writes is an integer.
      assert.deepStrictEqual(
        [yield* checked({ type: "string" }), yield* checked({ type: "integer" })].map(
          ({ found, status }) => [status, ...found.map(([code]) => code)],
        ),
        [[0], [1, "attribute-schema"]],
      );

      // What the example links within itself has to fit; `elsewhere` is the page's.
      const joined = (contract: string) =>
        checkWidget({
          "registry.json": JSON.stringify({
            "lf-kit": {
              ...kit,
              inputs: { choice: { contract, reference: "for" } },
              example:
                '<lf-group id="q" label="Which?"><lf-options id="pick"><lf-option id="one">One</lf-option></lf-options>' +
                '<lf-kit id="kit" for="pick"></lf-kit><lf-kit id="far" for="elsewhere"></lf-kit></lf-group>',
            },
          }),
        });
      assert.deepStrictEqual(
        [yield* joined("choice"), yield* joined("text-document")].map(({ found }) =>
          found.some(([code]) => code === "output-contract"),
        ),
        [false, true],
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("holds a widget to the types copied from the packages it reads", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const tmp = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-with-" }),
      );
      const [ci, gate] = [pathService.join(tmp, "ci"), pathService.join(tmp, "gate")];
      const publish = (field: string) => {
        const schema = { type: "object", properties: { [field]: {} } };
        const builds = { description: "The newest build.", schema };
        return writeJsonFile(pathService.join(ci, "registry.json"), {
          $data: { contracts: { builds } },
        });
      };
      const read = (...contracts: ReadonlyArray<string>) =>
        writeJsonFile(pathService.join(gate, "registry.json"), {
          "lf-gate": {
            ...starterElementDeclaration("lf-gate"),
            inputs: Object.fromEntries(
              contracts.map((contract) => [contract, { contract, source: contract }]),
            ),
          },
        });
      const found = Effect.map(cmdPackageCheck(gate), ({ findings }) =>
        findings.flatMap(({ code, severity, values }) =>
          severity === "error" ? [values?.["rule"] ?? code] : [],
        ),
      );
      yield* publish("state");
      yield* cmdPackageInit(gate, ["lf-gate"]);
      yield* read("builds", "metrics");
      yield* fs.writeFileString(
        pathService.join(gate, "widgets/words.ts"),
        'import type { DataBuilds, DataMetrics } from "../registry.js";\n' +
          "export const words = (b: DataBuilds, m: DataMetrics) => [b.state, m.at];\n",
      );
      assert.deepStrictEqual(yield* found, ["TS2305", "TS2305"]);

      const ciPath = pathService.relative(process.cwd(), ci);
      yield* cmdPackageTypes(gate, [ciPath, "monitoring"]);
      assert.deepStrictEqual(yield* found, []);

      // The copies outlast the package they came from.
      yield* fs.rename(ci, `${ci}-away`);
      assert.isFalse((yield* cmdPackageTypes(gate)).changed);
      assert.deepStrictEqual(yield* found, []);

      // Naming one package again renews its copies alone.
      yield* fs.rename(`${ci}-away`, ci);
      yield* publish("status");
      yield* cmdPackageTypes(gate, [ciPath]);
      assert.deepStrictEqual(yield* found, ["TS2339"]);

      // A contract that no widget uses any more leaves with its input.
      yield* read("builds");
      assert.deepStrictEqual(yield* found, ["stale-types"]);
      yield* cmdPackageTypes(gate);
      assert.deepStrictEqual(yield* found, ["TS2305", "TS2339"]);
      yield* cmdPackageInit(gate, ["lf-more"]);
      assert.deepStrictEqual(yield* found, ["TS2305", "TS2339"]);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(BunServices.layer, FileLock.layer)),
    ),
  );

  it.live("leaves a package's JavaScript unchecked", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-js-" });
      yield* fs.makeDirectory(`${root}/widgets`);
      yield* fs.writeFileString(
        `${root}/widgets/helper.js`,
        "export const words = () => false.text.trim();\nexport const n = (x) => x.y;\n",
      );
      assert.deepStrictEqual(yield* cmdPackageCheck(root), {
        status: 0,
        findings: [],
        browser: null,
      });
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});

describe("pages/packages (pure helpers)", () => {
  it("detects PEP 723 inline script metadata blocks accurately", () => {
    assert.isTrue(
      hasInlineScriptMetadata("# /// script\n# dependencies = []\n# ///\nprint(1)\n"),
    );
    assert.isTrue(
      hasInlineScriptMetadata(
        '# /// script\r\n# dependencies = ["httpx>=0.28"]\r\n# ///\r\n',
      ),
    );
    assert.isTrue(
      hasInlineScriptMetadata("# /// other\n# key = 1\n# ///\n# /// script\n#\n# ///"),
    );
    assert.isFalse(hasInlineScriptMetadata("print('no header')\n"));
    assert.isFalse(hasInlineScriptMetadata("# /// script\n# ///\n"));
    assert.isFalse(hasInlineScriptMetadata("# /// script\n# ///\n# ///\n"));
    assert.isFalse(hasInlineScriptMetadata("# /// script\n#no-space\n# ///\n"));
    assert.isFalse(hasInlineScriptMetadata("# /// other\n# x = 1\n# ///\n"));
  });

  it("extracts the first top-level paragraph of author.md with collapsed whitespace", () => {
    assert.strictEqual(extractAuthorDescription(""), "");
    assert.strictEqual(
      extractAuthorDescription(
        "## When to select it\n\n" +
          "Select this package for the analytics team's pages.\n" +
          "It charts in their house style.\n\n" +
          "Give every chart a label.\n",
      ),
      "Select this package for the analytics team's pages. It charts in their house style.",
    );
    assert.strictEqual(
      extractAuthorDescription(
        "- list item\n\n```js\ncode()\n```\n\nUse `lf-widget` for checks.\n",
      ),
      "Use `lf-widget` for checks.",
    );
  });

  it("builds starter widget declaration, module, and stylesheet", () => {
    assert.deepStrictEqual(starterElementDeclaration("lf-risk-note"), {
      description:
        "A yes-or-no question. Put it in an `lf-group` whose heading asks it.",
      attributes: {
        properties: { choice: { enum: ["yes", "no"] } },
        required: ["id"],
      },
      content: "empty",
      question: "choose",
      verbs: { choose: { record: { attr: "choice" } } },
      example:
        '<lf-group id="risk-note-question"><h2>Go ahead?</h2><lf-risk-note id="risk-note"></lf-risk-note></lf-group>',
    });
    assert.include(
      starterWidgetModule("lf-risk-note"),
      "export default Choice satisfies WidgetComponent;",
    );
    assert.strictEqual(
      starterWidgetStyles("lf-risk-note"),
      "lf-risk-note {\n  display: flex;\n  flex-wrap: wrap;\n  gap: var(--lf-sp-3);\n}\n",
    );
  });
});

describe("pages/packages (resolveUvBinary)", () => {
  it.live("probes $UV, $PATH, and $HOME/.local/bin/uv and refuses when missing", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-uv-probe-" });

      const makeExe = (dir: string, name: string, executable = true) =>
        Effect.gen(function* () {
          yield* fs.makeDirectory(dir, { recursive: true });
          const target = pathService.join(dir, name);
          yield* fs.writeFileString(target, "#!/bin/sh\nexit 0\n");
          yield* fs.chmod(target, executable ? 0o755 : 0o644);
          return target;
        });

      const explicitUv = yield* makeExe(pathService.join(tmp, "explicit"), "custom-uv");
      const pathBin = pathService.join(tmp, "bin");
      const pathUv = yield* makeExe(pathBin, "uv");
      const home = pathService.join(tmp, "home");
      const emptyHome = pathService.join(tmp, "empty-home");
      yield* fs.makeDirectory(emptyHome, { recursive: true });

      // 1. Explicit $UV path wins over $PATH and $HOME/.local/bin/uv.
      const fromExplicit = yield* resolveUvBinary("count.py").pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({
              env: { UV: explicitUv, PATH: pathBin, HOME: home },
            }),
          ),
        ),
      );
      assert.strictEqual(fromExplicit, explicitUv);

      // 2. Explicit non-executable $UV path fails clearly (no silent fallback).
      const nonExec = yield* makeExe(pathService.join(tmp, "bad"), "uv", false);
      const badExplicit = yield* resolveUvBinary("count.py").pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { UV: nonExec, PATH: pathBin, HOME: home } }),
          ),
        ),
        Effect.flip,
      );
      assert.strictEqual(badExplicit._tag, "RefusedError");
      if (badExplicit._tag === "RefusedError") {
        assert.include(badExplicit.reason, "is no executable");
      }

      // 3. Unset $UV resolves from $PATH.
      const fromPath = yield* resolveUvBinary("count.py").pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { PATH: pathBin, HOME: home } }),
          ),
        ),
      );
      assert.strictEqual(fromPath, pathUv);

      // 4. Missing everywhere fails with a clear RefusedError.
      const missing = yield* resolveUvBinary("count.py").pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { PATH: "/nonexistent", HOME: emptyHome } }),
          ),
        ),
        Effect.flip,
      );
      assert.strictEqual(missing._tag, "RefusedError");
      if (missing._tag === "RefusedError") {
        assert.include(missing.reason, "$PATH");
        assert.include(missing.reason, "~/.local/bin");
        assert.include(missing.reason, "'count.py' needs uv");
        assert.include(
          missing.reason,
          "curl -LsSf https://astral.sh/uv/install.sh | sh",
        );
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});

describe("pages/packages (init, install, list, and run)", () => {
  it.live(
    "package init creates starter files, merges existing packages, deduplicates --widget, and refuses invalid inputs without writing",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-init-" });

        // Brand-new empty init (fast path: skips full CSS composition).
        const fresh = pathService.join(tmp, "fresh");
        const freshRes = yield* cmdPackageInit(fresh);
        assert.strictEqual(freshRes.package, yield* fs.realPath(fresh));
        assert.isUndefined(freshRes.widgets);
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(fresh, "registry.json")),
          "{}\n",
        );
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(fresh, "defaults.css")),
          "",
        );

        // Existing contents are preserved on repeated init.
        const customCss = ":root { --lf-accent: rebeccapurple; }\n";
        yield* fs.writeFileString(pathService.join(fresh, "defaults.css"), customCss);
        yield* fs.writeFileString(
          pathService.join(fresh, "registry.json"),
          '{"$local": {"value": 1}}\n',
        );
        yield* fs.makeDirectory(pathService.join(fresh, "instructions"));
        yield* fs.writeFileString(
          pathService.join(fresh, "instructions", "author.md"),
          "Keep me.\n",
        );
        yield* cmdPackageInit(fresh);
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(fresh, "defaults.css")),
          customCss,
        );
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(fresh, "registry.json")),
          '{"$local": {"value": 1}}\n',
        );

        // --widget deduplicates preserving order and merges cleanly into existing package,
        // through a link where the author keeps a file elsewhere.
        const registry = pathService.join(fresh, "registry.json");
        const kept = pathService.join(tmp, "kept.json");
        yield* fs.rename(registry, kept);
        yield* fs.symlink(kept, registry);
        const added = yield* cmdPackageInit(fresh, ["lf-alpha", "lf-beta", "lf-alpha"]);
        assert.deepStrictEqual(added.widgets, ["lf-alpha", "lf-beta"]);
        assert.strictEqual(yield* fs.readLink(registry), kept);
        const reg = JSON.parse(
          yield* fs.readFileString(pathService.join(fresh, "registry.json")),
        ) as Record<string, unknown>;
        assert.deepStrictEqual(reg["$local"], { value: 1 });
        assert.deepStrictEqual(reg["lf-alpha"], starterElementDeclaration("lf-alpha"));
        assert.deepStrictEqual(reg["lf-beta"], starterElementDeclaration("lf-beta"));
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(fresh, "widgets", "lf-alpha.ts")),
          starterWidgetModule("lf-alpha"),
        );
        const generatedTypes = yield* fs.readFileString(
          pathService.join(fresh, "registry.d.ts"),
        );
        assert.include(generatedTypes, "export type LfAlpha =");
        assert.include(generatedTypes, "export type LfBeta =");
        const css = yield* fs.readFileString(pathService.join(fresh, "defaults.css"));
        assert.isTrue(css.startsWith(customCss.trimEnd()));
        assert.include(css, starterWidgetStyles("lf-alpha"));
        assert.include(css, starterWidgetStyles("lf-beta"));

        // Invalid tag refuses before creating directory.
        const invalidDir = pathService.join(tmp, "never-created");
        const badTag = yield* cmdPackageInit(invalidDir, ["lf-good", "bad-tag"]).pipe(
          Effect.flip,
        );
        assert.strictEqual(badTag._tag, "RefusedError");
        if (badTag._tag === "RefusedError") {
          assert.include(badTag.reason, "invalid widget tag 'bad-tag'");
        }
        assert.isFalse(yield* fs.exists(invalidDir));

        // Lower-layer tag collision (`lf-options`) and module collision (`lf-options-settled`).
        const tagCol = yield* cmdPackageInit(invalidDir, ["lf-options"]).pipe(
          Effect.flip,
        );
        assert.strictEqual(tagCol._tag, "RefusedError");
        if (tagCol._tag === "RefusedError") {
          assert.include(tagCol.reason, "already declares <");
        }
        const modCol = yield* cmdPackageInit(invalidDir, ["lf-options-settled"]).pipe(
          Effect.flip,
        );
        assert.strictEqual(modCol._tag, "RefusedError");
        if (modCol._tag === "RefusedError") {
          assert.include(modCol.reason, "already has widgets/lf-options-settled.js");
        }

        // Unloaded module in existing package refuses before starter collision.
        const unloadedDir = pathService.join(tmp, "unloaded");
        yield* cmdPackageInit(unloadedDir);
        yield* fs.makeDirectory(pathService.join(unloadedDir, "widgets"));
        yield* fs.writeFileString(
          pathService.join(unloadedDir, "widgets", "lf-orphan.js"),
          "export {};\n",
        );
        const unloadedErr = yield* cmdPackageInit(unloadedDir, ["lf-orphan"]).pipe(
          Effect.flip,
        );
        assert.strictEqual(unloadedErr._tag, "RefusedError");
        if (unloadedErr._tag === "RefusedError") {
          assert.include(unloadedErr.reason, "already has widgets/lf-orphan.js");
        }

        // Malformed existing package refuses without writing starter files.
        const malformed = pathService.join(tmp, "malformed");
        yield* fs.makeDirectory(malformed);
        yield* fs.writeFileString(pathService.join(malformed, "vendor"), "not a dir");
        const malErr = yield* cmdPackageInit(malformed).pipe(Effect.flip);
        assert.strictEqual(malErr._tag, "RefusedError");
        assert.isFalse(yield* fs.exists(pathService.join(malformed, "registry.json")));

        // Package with non-PEP-723 script refuses on init.
        const badScriptPkg = pathService.join(tmp, "bad-script");
        yield* fs.makeDirectory(pathService.join(badScriptPkg, "scripts"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(badScriptPkg, "scripts", "run.py"),
          "print('missing pep723')\n",
        );
        const scriptErr = yield* cmdPackageInit(badScriptPkg).pipe(Effect.flip);
        assert.strictEqual(scriptErr._tag, "RefusedError");
        if (scriptErr._tag === "RefusedError") {
          assert.include(scriptErr.reason, "# /// script");
        }
        assert.isFalse(
          yield* fs.exists(pathService.join(badScriptPkg, "registry.json")),
        );

        // Concurrent `package init --widget` on an existing package serializes via directory lock.
        const shared = pathService.join(tmp, "shared");
        yield* cmdPackageInit(shared);
        yield* Effect.all(
          [
            cmdPackageInit(shared, ["lf-concurrent-a"]),
            cmdPackageInit(shared, ["lf-concurrent-b"]),
          ],
          { concurrency: "unbounded" },
        );
        const mergedReg = JSON.parse(
          yield* fs.readFileString(pathService.join(shared, "registry.json")),
        ) as Record<string, unknown>;
        assert.isDefined(mergedReg["lf-concurrent-a"]);
        assert.isDefined(mergedReg["lf-concurrent-b"]);

        // Nothing but the package's own files is left behind.
        assert.deepStrictEqual((yield* fs.readDirectory(shared)).sort(), [
          "defaults.css",
          "registry.d.ts",
          "registry.json",
          "widgets",
        ]);

        // `cmdPackageTypes` writes `registry.d.ts`, resolves layer data contracts,
        // and tolerates typeless JSON Schema constraints (e.g. `{"minimum": 1}`).
        const typesPkg = pathService.join(tmp, "types-pkg");
        yield* fs.makeDirectory(typesPkg);
        yield* fs.writeFileString(
          pathService.join(typesPkg, "registry.json"),
          JSON.stringify({
            "lf-badge": {
              description: "A badge.",
              attributes: { properties: { tone: { enum: ["ok", "warn"] } } },
              inputs: {
                items: { contract: "file-list", source: "source", property: "items" },
              },
              outputs: {
                text: { contract: "text-document" },
              },
              question: "mark",
              verbs: {
                mark: { record: { attr: "tone" } },
                score: {
                  detail: { properties: { n: { minimum: 1 } }, required: ["n"] },
                },
              },
            },
          }),
        );
        const firstGen = yield* cmdPackageTypes(typesPkg);
        assert.isTrue(firstGen.changed);
        const secondGen = yield* cmdPackageTypes(typesPkg);
        assert.isFalse(secondGen.changed);
        const dts = yield* fs.readFileString(firstGen.types);
        assert.include(dts, "export type DataFileList =");
        assert.include(dts, "export type DataTextDocument =");
        assert.include(dts, "export type LfBadge =");
        assert.include(dts, '"n": unknown;');
        const fresh2 = pathService.join(tmp, "fresh2");
        yield* Effect.all(
          [cmdPackageInit(fresh2, ["lf-a"]), cmdPackageInit(fresh2, ["lf-b"])],
          { concurrency: "unbounded" },
        );
        const both = yield* fs.readFileString(
          pathService.join(fresh2, "registry.json"),
        );
        assert.deepStrictEqual(Object.keys(JSON.parse(both)).sort(), ["lf-a", "lf-b"]);

        // Unreadable lock parent turns FileLockError into a clean RefusedError.
        // Root bypasses POSIX mode bits on Linux containers (CAP_DAC_OVERRIDE).
        if (typeof process.getuid !== "function" || process.getuid() !== 0) {
          const lockedParent = pathService.join(tmp, "exec-only-parent");
          const lockedPkg = pathService.join(lockedParent, "locked");
          yield* cmdPackageInit(lockedPkg);
          yield* fs.chmod(lockedParent, 0o111);
          yield* Effect.gen(function* () {
            const initLocked = yield* cmdPackageInit(lockedPkg).pipe(Effect.flip);
            assert.strictEqual(initLocked._tag, "RefusedError");
            const installLocked = yield* cmdPackageInstall(lockedPkg).pipe(
              Effect.provide(withStateHome(pathService.join(tmp, "locked-state"))),
              Effect.flip,
            );
            assert.strictEqual(installLocked._tag, "RefusedError");
          }).pipe(Effect.ensuring(fs.chmod(lockedParent, 0o755).pipe(Effect.ignore)));
        }
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(BunServices.layer, FileLock.layer)),
      ),
  );

  it.live(
    "package install validates before creating store, copies @import CSS and scripts, and atomically replaces snapshots",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-install-" });
        const stateHome = pathService.join(tmp, "state");
        const storeDir = pathService.join(stateHome, "leaf", "packages");
        const envLayer = withStateHome(stateHome);

        // 1. Refused installs never create StateHome/packages/.
        const brokenCss = pathService.join(tmp, "src", "broken");
        yield* cmdPackageInit(brokenCss).pipe(Effect.provide(envLayer));
        yield* fs.writeFileString(
          pathService.join(brokenCss, "overrides.css"),
          ".bad { color: red; } }\n",
        );
        const cssErr = yield* cmdPackageInstall(brokenCss).pipe(
          Effect.provide(envLayer),
          Effect.flip,
        );
        assert.strictEqual(cssErr._tag, "RefusedError");
        if (cssErr._tag === "RefusedError") {
          assert.include(cssErr.reason, "syntax error");
        }

        const badName = pathService.join(tmp, "src", "Callout Package");
        yield* cmdPackageInit(badName).pipe(Effect.provide(envLayer));
        const nameErr = yield* cmdPackageInstall(badName).pipe(
          Effect.provide(envLayer),
          Effect.flip,
        );
        assert.strictEqual(nameErr._tag, "RefusedError");
        if (nameErr._tag === "RefusedError") {
          assert.include(
            nameErr.reason,
            "'Callout Package' cannot be selected by name",
          );
        }

        const missingDir = pathService.join(tmp, "src", "nope");
        const missingErr = yield* cmdPackageInstall(missingDir).pipe(
          Effect.provide(envLayer),
          Effect.flip,
        );
        assert.strictEqual(missingErr._tag, "RefusedError");
        if (missingErr._tag === "RefusedError") {
          assert.include(missingErr.reason, "is not a package directory");
        }

        // A folder that holds nothing of a package's, as the one above a package does.
        const parent = yield* cmdPackageCheck(pathService.join(tmp, "src")).pipe(
          Effect.provide(envLayer),
        );
        assert.strictEqual(parent.status, 1);
        assert.include(parent.findings[0]!.text, "is not a package directory");

        assert.isFalse(
          yield* fs.exists(storeDir),
          "refused installs must not create StateHome/packages",
        );

        // 2. Valid install with @import CSS, scripts/ (with helper subdir), and excluded extra files.
        const source = pathService.join(tmp, "src", "callout");
        yield* cmdPackageInit(source, ["lf-callout"]).pipe(Effect.provide(envLayer));
        yield* fs.makeDirectory(pathService.join(source, "styles"));
        yield* fs.writeFileString(
          pathService.join(source, "styles", "part.css"),
          "lf-callout { border: 1px solid var(--lf-rule); }\n",
        );
        yield* fs.writeFileString(
          pathService.join(source, "theme.css"),
          '@import "./styles/part.css";\n',
        );
        yield* fs.makeDirectory(pathService.join(source, "instructions"));
        yield* fs.writeFileString(
          pathService.join(source, "instructions", "author.md"),
          "# Callout\n\nSelect callout for highlighted notices.\n",
        );
        yield* fs.makeDirectory(pathService.join(source, "scripts", "lib"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(source, "scripts", "lib", "helper.py"),
          "VALUE = 42\n",
        );
        const toolPath = pathService.join(source, "scripts", "emit.py");
        yield* fs.writeFileString(
          toolPath,
          "# /// script\n# dependencies = []\n# ///\nprint(42)\n",
        );
        yield* fs.chmod(toolPath, 0o755);
        yield* fs.makeDirectory(pathService.join(source, "vendor", "lib"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(source, "vendor", "lib", "x.js"),
          "export const x = 1;\n",
        );
        // Extend starter .ts with a .ts helper; non-contract files and .d.ts must NOT enter snapshot.
        const starterTs = yield* fs.readFileString(
          pathService.join(source, "widgets", "lf-callout.ts"),
        );
        yield* fs.writeFileString(
          pathService.join(source, "widgets", "helper.ts"),
          "export const tagLabel = (name: string): string => name;\n",
        );
        yield* fs.writeFileString(
          pathService.join(source, "widgets", "lf-callout.ts"),
          `import { tagLabel } from "./helper.js";\nconst kind: string = tagLabel("callout");\nvoid kind;\n${starterTs}`,
        );
        yield* fs.writeFileString(
          pathService.join(source, "widgets", "types.d.ts"),
          "export type CalloutKind = string;\n",
        );
        yield* fs.writeFileString(pathService.join(source, "README.md"), "Ignore.\n");

        const tsCheck = yield* cmdPackageCheck(source);
        assert.strictEqual(tsCheck.status, 0, JSON.stringify(tsCheck.findings));

        const first = yield* cmdPackageInstall(source).pipe(Effect.provide(envLayer));
        assert.isTrue(
          yield* fs.exists(pathService.join(first.package, "styles", "part.css")),
        );
        assert.isTrue(
          yield* fs.exists(pathService.join(first.package, "scripts", "emit.py")),
        );
        assert.isTrue(
          yield* fs.exists(
            pathService.join(first.package, "scripts", "lib", "helper.py"),
          ),
        );
        assert.strictEqual(
          yield* fs.readFileString(
            pathService.join(first.package, "vendor", "lib", "x.js"),
          ),
          "export const x = 1;\n",
        );
        assert.isFalse(yield* fs.exists(pathService.join(first.package, "README.md")));
        assert.isFalse(
          yield* fs.exists(pathService.join(first.package, "widgets", "lf-callout.ts")),
        );
        assert.isFalse(
          yield* fs.exists(pathService.join(first.package, "widgets", "types.d.ts")),
        );
        assert.isFalse(
          yield* fs.exists(pathService.join(first.package, "registry.d.ts")),
        );
        const installedHelper = yield* fs.readFileString(
          pathService.join(first.package, "widgets", "helper.js"),
        );
        assert.include(installedHelper, "export const tagLabel = (name");
        assert.notInclude(installedHelper, ": string");

        // Non-erasable TypeScript (`enum`), `.ts` import specifiers, and lint findings
        // report the physical `.ts` source path.
        const helperPath = pathService.join(source, "widgets", "helper.ts");
        const helperText = yield* fs.readFileString(helperPath);
        yield* fs.writeFileString(
          helperPath,
          'window.addEventListener("keydown", (_e: KeyboardEvent) => {});\nexport const tagLabel = (name: string): string => `[${name}]`;\n',
        );
        const lintTsCheck = yield* cmdPackageCheck(source);
        assert.strictEqual(lintTsCheck.status, 0);
        const keyFinding = lintTsCheck.findings.find(
          (f) => f.code === "js-widget-keyboard",
        );
        assert.isDefined(keyFinding);
        assert.include(keyFinding!.text, "helper.ts:");

        yield* fs.writeFileString(
          helperPath,
          "const ok = 1;\nenum Mode { Fast = 1 }\nexport const tagLabel = () => String(ok + Mode.Fast);\n",
        );
        const enumCheck = yield* cmdPackageCheck(source);
        assert.strictEqual(enumCheck.status, 1);
        assert.strictEqual(enumCheck.findings[0]?.code, "js-syntax");
        assert.include(enumCheck.findings[0]!.text, "helper.ts:2:");
        assert.include(enumCheck.findings[0]!.text, "enum");

        yield* fs.writeFileString(
          helperPath,
          'import { x } from "./other.ts";\nexport const tagLabel = () => String(x);\n',
        );
        const tsImportCheck = yield* cmdPackageCheck(source);
        assert.strictEqual(tsImportCheck.status, 1);
        assert.strictEqual(tsImportCheck.findings[0]?.code, "module-type");
        assert.include(tsImportCheck.findings[0]!.text, "helper.ts");
        assert.include(tsImportCheck.findings[0]!.text, "`.js`");
        yield* fs.writeFileString(helperPath, helperText);

        // Symlink is relative: ../snapshots/<hex>/callout
        const linkTarget = yield* fs.readLink(
          pathService.join(storeDir, "names", "callout"),
        );
        assert.isTrue(linkTarget.startsWith("../snapshots/"));
        assert.isTrue(linkTarget.endsWith("/callout"));

        // 3. Re-install replaces symlink atomically while old snapshot stays immutable.
        yield* fs.writeFileString(
          pathService.join(source, "overrides.css"),
          "lf-callout { color: purple; }\n",
        );
        const second = yield* cmdPackageInstall(source).pipe(Effect.provide(envLayer));
        assert.notStrictEqual(second.package, first.package);
        assert.isFalse(
          yield* fs.exists(pathService.join(first.package, "overrides.css")),
        );
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(second.package, "overrides.css")),
          "lf-callout { color: purple; }\n",
        );

        // 4. package list reports installed custom package and skips broken symlinks.
        yield* fs.symlink(
          "../snapshots/deleted-snapshot/ghost",
          pathService.join(storeDir, "names", "ghost"),
        );
        const listed = yield* cmdPackageList().pipe(Effect.provide(envLayer));
        const byName = new Map(listed.packages.map((p) => [p.name, p]));
        assert.deepStrictEqual(byName.get("callout"), {
          name: "callout",
          installed: true,
          always: false,
          description: "Select callout for highlighted notices.",
          entries: ["lf-callout"],
          contracts: [],
          path: second.package,
        });
        assert.isFalse(byName.has("ghost"));

        // Broken installed symlink is refused directly by package run.
        const ghostRun = yield* cmdPackageRun("ghost", "emit.py", []).pipe(
          Effect.provide(envLayer),
          Effect.flip,
        );
        assert.strictEqual(ghostRun._tag, "RefusedError");
        if (ghostRun._tag === "RefusedError") {
          assert.include(ghostRun.reason, "installed package 'ghost' has lost");
        }

        // Path traversal in script name is refused.
        const traversal = yield* cmdPackageRun("callout", "../registry.json", []).pipe(
          Effect.provide(envLayer),
          Effect.flip,
        );
        assert.strictEqual(traversal._tag, "RefusedError");
        if (traversal._tag === "RefusedError") {
          assert.include(traversal.reason, "has no script '../registry.json'");
        }

        // Verify selectablePackages matches installed override of bundled package (`diagram`) and `default`.
        const diagramSrc = pathService.join(tmp, "src", "diagram");
        yield* cmdPackageInit(diagramSrc).pipe(Effect.provide(envLayer));
        yield* cmdPackageInstall(diagramSrc).pipe(Effect.provide(envLayer));
        const defaultSrc = pathService.join(tmp, "src", "default");
        yield* cmdPackageInit(defaultSrc, ["lf-custom-default"]).pipe(
          Effect.provide(envLayer),
        );
        yield* cmdPackageInstall(defaultSrc).pipe(Effect.provide(envLayer));
        const selected = yield* selectablePackages().pipe(Effect.provide(envLayer));
        const diagramEntry = selected.find((p) => p.name === "diagram");
        assert.isDefined(diagramEntry);
        assert.isTrue(diagramEntry!.installed);
        const listedWithDefault = yield* cmdPackageList().pipe(
          Effect.provide(envLayer),
        );
        const defaultEntry = listedWithDefault.packages.find(
          (p) => p.name === "default",
        );
        assert.isDefined(defaultEntry);
        assert.isTrue(defaultEntry!.installed);
        assert.isTrue(defaultEntry!.always);
        assert.deepStrictEqual(defaultEntry!.entries, ["lf-custom-default"]);

        // 5. Staging happens under `<store>/tmp/` (never `snapshots/`), so a failed
        //    write during staging leaves `snapshots/` untouched and cleans up `tmp/`.
        assert.deepStrictEqual(
          yield* fs.readDirectory(pathService.join(storeDir, "tmp")),
          [],
        );
        const failState = pathService.join(tmp, "fail-state");
        const failStore = pathService.join(failState, "leaf", "packages");
        const stagedOpens: Array<string> = [];
        const failingFs = Layer.succeed(FileSystem.FileSystem, {
          ...fs,
          open: (targetPath, options) => {
            if (
              targetPath.includes(
                `${pathService.sep}tmp${pathService.sep}leaf-install-`,
              )
            ) {
              stagedOpens.push(targetPath);
              if (stagedOpens.length >= 2) {
                return Effect.fail(
                  PlatformError.systemError({
                    _tag: "Unknown",
                    module: "FileSystem",
                    method: "open",
                    pathOrDescriptor: targetPath,
                    description: "simulated write error during staging",
                  }),
                );
              }
            }
            return fs.open(targetPath, options);
          },
        });
        const failEnv = withStateHome(failState).pipe(Layer.provideMerge(failingFs));
        const stagedFail = yield* cmdPackageInstall(defaultSrc).pipe(
          Effect.provide(failEnv),
          Effect.flip,
        );
        assert.strictEqual(stagedFail._tag, "PlatformError");
        assert.isAtLeast(stagedOpens.length, 2);
        assert.deepStrictEqual(
          yield* fs.readDirectory(pathService.join(failStore, "snapshots")),
          [],
        );
        assert.deepStrictEqual(
          yield* fs.readDirectory(pathService.join(failStore, "tmp")),
          [],
        );

        // 6. Staging fsyncs every newly created intermediate directory (e.g. `vendor/`
        //    for `vendor/lib/x.js`, not only `vendor/lib/` and the staged root) before
        //    the rename publishes the snapshot. Root bypasses chmod 0o300 on Linux.
        if (typeof process.getuid !== "function" || process.getuid() !== 0) {
          const nestedSrc = pathService.join(tmp, "src", "nested-vendor");
          yield* cmdPackageInit(nestedSrc).pipe(Effect.provide(envLayer));
          yield* fs.makeDirectory(pathService.join(nestedSrc, "vendor", "lib"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(nestedSrc, "vendor", "lib", "x.js"),
            "export const nested = true;\n",
          );
          const nestedState = pathService.join(tmp, "nested-fsync-state");
          const nestedStore = pathService.join(nestedState, "leaf", "packages");
          let lockedVendorDir: string | undefined;
          let wroteNestedFile = false;
          const restoreVendorDir = Effect.suspend(() =>
            lockedVendorDir !== undefined
              ? fs.chmod(lockedVendorDir, 0o755).pipe(Effect.ignore)
              : Effect.void,
          );
          const lockVendorFs = Layer.succeed(FileSystem.FileSystem, {
            ...fs,
            makeTempDirectoryScoped: (options) =>
              fs
                .makeTempDirectoryScoped(options)
                .pipe(Effect.tap(() => Effect.addFinalizer(() => restoreVendorDir))),
            makeDirectory: (dirPath, options) =>
              Effect.gen(function* () {
                yield* fs.makeDirectory(dirPath, options);
                if (
                  dirPath.includes(
                    `${pathService.sep}tmp${pathService.sep}leaf-install-`,
                  ) &&
                  dirPath.endsWith(`${pathService.sep}vendor${pathService.sep}lib`)
                ) {
                  const vendorDir = pathService.dirname(dirPath);
                  lockedVendorDir = vendorDir;
                  // Keep +wx so writing `vendor/lib/x.js` and fsyncing `vendor/lib`
                  // still succeed, while fsyncing `vendor/` itself fails EACCES.
                  yield* fs.chmod(vendorDir, 0o300);
                }
              }),
            open: (targetPath, options) => {
              if (
                targetPath.endsWith(
                  `${pathService.sep}vendor${pathService.sep}lib${pathService.sep}x.js`,
                )
              ) {
                wroteNestedFile = true;
              }
              return fs.open(targetPath, options);
            },
          });
          const nestedEnv = withStateHome(nestedState).pipe(
            Layer.provideMerge(lockVendorFs),
          );
          const fsyncErr = yield* cmdPackageInstall(nestedSrc).pipe(
            Effect.provide(nestedEnv),
            Effect.ensuring(restoreVendorDir),
            Effect.flip,
          );
          assert.isTrue(wroteNestedFile);
          assert.isDefined(lockedVendorDir);
          assert.strictEqual(fsyncErr._tag, "PlatformError");
          if (fsyncErr._tag === "PlatformError") {
            assert.strictEqual(fsyncErr.reason._tag, "Unknown");
            assert.strictEqual(fsyncErr.reason.method, "fsyncDirectory");
            if (fsyncErr.reason._tag === "Unknown") {
              assert.strictEqual(fsyncErr.reason.pathOrDescriptor, lockedVendorDir);
            }
          }
          assert.deepStrictEqual(
            yield* fs.readDirectory(pathService.join(nestedStore, "snapshots")),
            [],
          );
          assert.deepStrictEqual(
            yield* fs.readDirectory(pathService.join(nestedStore, "tmp")),
            [],
          );
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses malformed $reactions and non-PEP-723 scripts on check/install, and verifies producer scripts",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-extra-" });
        const stateHome = pathService.join(tmp, "state");
        const envLayer = withStateHome(stateHome);

        // 1. Malformed $reactions.emoji is refused at package check with `layer-facts`.
        const rxPkg = pathService.join(tmp, "rx");
        yield* cmdPackageInit(rxPkg).pipe(Effect.provide(envLayer));
        for (const emoji of [[" "], ["ok"], ["👍", "👍"], { "👍": {} }] as const) {
          yield* fs.writeFileString(
            pathService.join(rxPkg, "registry.json"),
            JSON.stringify({ $reactions: { emoji } }),
          );
          const res = yield* cmdPackageCheck(rxPkg).pipe(Effect.provide(envLayer));
          assert.strictEqual(res.status, 1, JSON.stringify(emoji));
          assert.strictEqual(res.findings.length, 1);
          assert.strictEqual(res.findings[0]!.code, "layer-facts");
          assert.deepStrictEqual(
            (res.findings[0]!.values["path"] as ReadonlyArray<unknown>).slice(0, 2),
            ["$reactions", "emoji"],
          );
        }

        // 2. A Python script without `# /// script` is refused on both check and install without populating the store.
        const tally = pathService.join(tmp, "src", "tally");
        yield* cmdPackageInit(tally).pipe(Effect.provide(envLayer));
        yield* fs.makeDirectory(pathService.join(tally, "scripts"));
        const scriptPath = pathService.join(tally, "scripts", "count.py");
        yield* fs.writeFileString(scriptPath, "print('counted')\n");
        const checked = yield* cmdPackageCheck(tally).pipe(Effect.provide(envLayer));
        assert.strictEqual(checked.status, 1);
        assert.strictEqual(checked.findings.length, 1);
        assert.strictEqual(checked.findings[0]!.code, "package");
        assert.isTrue(
          checked.findings[0]!.text.startsWith(yield* fs.realPath(scriptPath)),
        );
        const msg = "needs an inline `# /// script` metadata block";
        assert.include(checked.findings[0]!.text, msg);
        const installErr = yield* cmdPackageInstall(tally).pipe(
          Effect.provide(envLayer),
          Effect.flip,
        );
        assert.strictEqual(installErr._tag, "RefusedError");
        if (installErr._tag === "RefusedError") {
          assert.include(installErr.reason, msg);
        }
        assert.isFalse(
          yield* fs.exists(
            pathService.join(stateHome, "leaf", "packages", "names", "tally"),
          ),
        );

        // 3. Producer instructions in `page reference` name a reachable package script, and pages never vendor scripts/.
        for (const [pkg, contract] of [
          ["diff", "unified-diff"],
          ["playwright", "playwright-trace"],
        ] as const) {
          const pkgPage = pathService.join(tmp, `${pkg}-page`);
          yield* fs.makeDirectory(pkgPage);
          yield* fs.writeFileString(pathService.join(pkgPage, EVENTS_FILE), "");
          yield* fs.writeFileString(
            pathService.join(pkgPage, LAYER_FILE),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL}`,
              packages: [pkg],
            }),
          );
          const ref = yield* cmdReference(pkgPage);
          const producer = (
            (ref.$data!.contracts[contract] as RegistryObject)[
              "instructions"
            ] as RegistryObject
          )["producer"] as string;
          const matches = [
            ...producer.matchAll(/leaf package run (\S+) (\S+) .*\| leaf data set /g),
          ];
          assert.strictEqual(matches.length, 1, contract);
          const [, pkgName, scriptName] = matches[0]!;
          const pkgDir = yield* namedPackage(pkgName!);
          assert.isDefined(pkgDir);
          assert.strictEqual(
            (yield* statIfExists(pathService.join(pkgDir!, "scripts", scriptName!)))
              ?.type,
            "File",
          );
          assert.isFalse(yield* fs.exists(pathService.join(pkgPage, "scripts")));
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
