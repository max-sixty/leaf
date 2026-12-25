import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Path } from "effect";
import { type SourceFinding } from "../platform/refusals";
import { EVENTS_FILE, pluginRoot } from "../storage/files";
import { type SourceDocument, parseSourceDocument } from "./html";
import {
  cmdReference,
  composedInstructions,
  composePageFromSnapshots,
  isRunningLeaf,
  LAYER_FILE,
  layerWidgets,
  packageStamp,
  payloadProvenance,
  readLayerPackages,
  readLayerRecord,
  readPackage,
  readPageCandidate,
  resolvePackages,
} from "./layer";
import { composeLayerFiles } from "./layer-sheets";
import {
  KERNEL_PROTOCOL,
  MODULES,
  type RegistryObject,
  declarationAdvice,
} from "./registry";

const writeJson = (fs: FileSystem.FileSystem, filePath: string, value: unknown) =>
  fs.writeFileString(filePath, JSON.stringify(value));

const makeMinimalPage = Effect.fnUntraced(function* (
  pageDir: string,
  packages: ReadonlyArray<string> = [],
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* fs.makeDirectory(pageDir, { recursive: true });
  yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
  yield* writeJson(fs, pathService.join(pageDir, LAYER_FILE), {
    format: `leaf-layer/${KERNEL_PROTOCOL}`,
    packages,
  });
});

const stripRegistryOrigin = (finding: SourceFinding): Record<string, unknown> => {
  const values = finding.values as Record<string, unknown> | undefined;
  const rest: Record<string, unknown> = {};
  if (values !== undefined) {
    for (const [k, v] of Object.entries(values)) {
      if (k !== "registry") rest[k] = v;
    }
  }
  return {
    code: finding.code,
    severity: finding.severity,
    ...(finding.at !== undefined ? { at: finding.at } : {}),
    ...(Object.keys(rest).length > 0 ? { values: rest } : {}),
  };
};

describe("source/layer (package snapshots, layer.json, instructions, and page reference)", () => {
  it.live(
    "reads layer.json, refuses newer/foreign protocol regardless of shape, and refuses corrupt or duplicate packages",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-layer-rec-" });

        assert.isNull(yield* readLayerRecord(dir));
        const missingErr = yield* cmdReference(dir).pipe(Effect.flip);
        assert.strictEqual(missingErr._tag, "RefusedError");
        if (missingErr._tag === "RefusedError") {
          assert.include(missingErr.reason, `no ${LAYER_FILE}`);
        }

        const layerPath = pathService.join(dir, LAYER_FILE);
        yield* writeJson(fs, layerPath, {
          format: `leaf-layer/${KERNEL_PROTOCOL}`,
          packages: ["reading", "diff"],
        });
        assert.deepStrictEqual(yield* readLayerRecord(dir), {
          packages: ["reading", "diff"],
        });

        // Duplicate package selections rejected (matches protocol-baseline.json uniqueItems: true)
        yield* writeJson(fs, layerPath, {
          format: `leaf-layer/${KERNEL_PROTOCOL}`,
          packages: ["reading", "reading"],
        });
        const dupErr = yield* readLayerRecord(dir).pipe(Effect.flip);
        assert.strictEqual(dupErr._tag, "RefusedError");
        if (dupErr._tag === "RefusedError") {
          assert.strictEqual(dupErr.findings?.[0]?.code, "layer-unavailable");
          assert.include(dupErr.reason, "unique");
        }

        // Higher protocol (even with moved `packages` -> `selection`) -> newer-layer
        yield* writeJson(fs, layerPath, {
          format: `leaf-layer/${KERNEL_PROTOCOL + 1}`,
          selection: { packages: ["reading"] },
        });
        const newerErr = yield* readLayerRecord(dir).pipe(Effect.flip);
        assert.strictEqual(newerErr._tag, "RefusedError");
        if (newerErr._tag === "RefusedError") {
          assert.include(newerErr.reason, "Use a newer Leaf");
          assert.notInclude(newerErr.reason, "leaf page init");
          assert.strictEqual(newerErr.findings?.[0]?.code, "newer-layer");
        }

        // Lower protocol -> foreign-layer with recorded protocol number
        yield* writeJson(fs, layerPath, {
          format: "leaf-layer/36",
          packages: ["reading"],
        });
        const foreignErr = yield* readLayerRecord(dir).pipe(Effect.flip);
        assert.strictEqual(foreignErr._tag, "RefusedError");
        if (foreignErr._tag === "RefusedError") {
          assert.include(foreignErr.reason, "page protocol 36");
          const f = foreignErr.findings?.[0];
          assert.strictEqual(f?.code, "foreign-layer");
          assert.strictEqual(
            (f?.values as Record<string, unknown> | undefined)?.["recorded"],
            36,
          );
        }

        // Corrupt JSON -> clean layer-unavailable RefusedError
        yield* fs.writeFileString(layerPath, "{broken");
        const corruptErr = yield* readLayerRecord(dir).pipe(Effect.flip);
        assert.strictEqual(corruptErr._tag, "RefusedError");
        if (corruptErr._tag === "RefusedError") {
          assert.strictEqual(corruptErr.findings?.[0]?.code, "layer-unavailable");
          assert.include(corruptErr.reason, "is not a JSON record");
        }

        // Malformed `packages` field at current protocol -> layer-unavailable
        yield* writeJson(fs, layerPath, {
          format: `leaf-layer/${KERNEL_PROTOCOL}`,
          packages: [42],
        });
        const badPkgsErr = yield* readLayerRecord(dir).pipe(Effect.flip);
        assert.strictEqual(badPkgsErr._tag, "RefusedError");
        if (badPkgsErr._tag === "RefusedError") {
          assert.strictEqual(badPkgsErr.findings?.[0]?.code, "layer-unavailable");
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "reads vocabulary-only PackageSnapshot skipping CSS and vendor/ checks while layer-sheets still validates them",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-read-" });

        const okPkg = pathService.join(tmp, "demo");
        yield* fs.makeDirectory(pathService.join(okPkg, "widgets"), {
          recursive: true,
        });
        yield* fs.makeDirectory(pathService.join(okPkg, "vendor"), {
          recursive: true,
        });
        yield* fs.makeDirectory(pathService.join(okPkg, "instructions"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(okPkg, "widgets", "lf-demo.ts"),
          "export const x: number = 1;\n",
        );
        const widgetPath = pathService.join(okPkg, "widgets", "lf-demo.js");
        yield* fs.writeFileString(widgetPath, "export const x = 1;\n");
        // Malformed CSS and vendor/ entries (theme.css as a directory, symlinked dir
        // inside vendor/) must NOT block `readPackage` or `cmdReference`, while
        // `composeLayerFiles` (used by `page inspect` / `page check`) still refuses them.
        const externalDir = pathService.join(tmp, "external");
        yield* fs.makeDirectory(externalDir);
        yield* fs.makeDirectory(pathService.join(okPkg, "theme.css"));
        yield* fs.symlink(externalDir, pathService.join(okPkg, "vendor", "linked"));
        yield* writeJson(fs, pathService.join(okPkg, "registry.json"), {
          "lf-demo": { description: "Demo widget.", verbatim: true },
        });
        yield* fs.writeFileString(
          pathService.join(okPkg, "instructions", "author.md"),
          "  Write clearly.  \n",
        );
        yield* fs.writeFileString(
          pathService.join(okPkg, "instructions", "blank.md"),
          "   \n\t\n",
        );

        // Make widget file unreadable: `readPackage` and `cmdReference` never read
        // widget bytes.
        yield* fs.chmod(widgetPath, 0o000);
        yield* Effect.addFinalizer(() =>
          fs.chmod(widgetPath, 0o644).pipe(Effect.ignore),
        );

        const read = yield* readPackage(okPkg);
        assert.include(read.files, "widgets/lf-demo.js");
        assert.notInclude(read.files, "theme.css");
        assert.notInclude(read.files, "widgets/lf-demo.ts");
        assert.deepStrictEqual(layerWidgets([read]), ["widgets/lf-demo.js"]);
        assert.deepStrictEqual(composedInstructions([read]), {
          author: { demo: "Write clearly.\n" },
        });

        const pageDir = pathService.join(tmp, "unreadable-assets-page");
        yield* makeMinimalPage(pageDir, ["../demo"]);
        const ref = yield* cmdReference(pageDir);
        assert.strictEqual(
          (ref[MODULES] as Record<string, string>)["lf-demo"],
          "widgets/lf-demo.js",
        );

        // `composeLayerFiles` validates stylesheets and vendor/ on demand and refuses.
        const candidate = yield* readPageCandidate(pageDir);
        assert.isNotNull(candidate);
        const sheetErr = yield* composeLayerFiles(candidate!.packages).pipe(
          Effect.flip,
        );
        assert.strictEqual(sheetErr._tag, "RefusedError");
        if (sheetErr._tag === "RefusedError") {
          assert.include(sheetErr.reason, "theme.css must be a file");
        }

        const badInstr = pathService.join(tmp, "bad-instr");
        yield* fs.makeDirectory(pathService.join(badInstr, "instructions"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(badInstr, "instructions", "README.txt"),
          "wrong",
        );
        const badInstrErr = yield* readPackage(badInstr).pipe(Effect.flip);
        assert.strictEqual(badInstrErr._tag, "RefusedError");
        if (badInstrErr._tag === "RefusedError") {
          assert.include(badInstrErr.reason, "must be named <audience>.md");
        }

        const badLink = pathService.join(tmp, "bad-link");
        yield* fs.makeDirectory(pathService.join(badLink, "widgets"), {
          recursive: true,
        });
        yield* fs.symlink(externalDir, pathService.join(badLink, "widgets", "sub"));
        const badLinkErr = yield* readPackage(badLink).pipe(Effect.flip);
        assert.strictEqual(badLinkErr._tag, "RefusedError");
        if (badLinkErr._tag === "RefusedError") {
          assert.include(badLinkErr.reason, "must be a file or real directory");
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "resolves bundled, installed (XDG_STATE_HOME), and relative packages without creating state home on read",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-res-" });
        const nonexistentState = pathService.join(tmp, "fresh-xdg-state");

        const bundled = yield* resolvePackages(["diff", "default"], tmp).pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: nonexistentState }),
            ),
          ),
        );
        assert.strictEqual(bundled.length, 1);
        assert.strictEqual(pathService.basename(bundled[0]!), "diff");
        assert.isFalse(yield* fs.exists(nonexistentState));

        const stateHome = pathService.join(tmp, "xdg-state");
        const snapshotDir = pathService.join(tmp, "snap-v1");
        yield* fs.makeDirectory(snapshotDir, { recursive: true });
        yield* writeJson(fs, pathService.join(snapshotDir, "registry.json"), {
          "lf-custom": { description: "From installed snapshot." },
        });
        const namesDir = pathService.join(stateHome, "leaf", "packages", "names");
        yield* fs.makeDirectory(namesDir, { recursive: true });
        yield* fs.symlink(snapshotDir, pathService.join(namesDir, "diagram"));

        const overridden = yield* resolvePackages(["diagram"], tmp).pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
            ),
          ),
        );
        assert.strictEqual(overridden[0], yield* fs.realPath(snapshotDir));

        yield* fs.symlink(
          pathService.join(tmp, "gone-snap"),
          pathService.join(namesDir, "broken-pkg"),
        );
        const lostErr = yield* resolvePackages(["broken-pkg"], tmp).pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
            ),
          ),
          Effect.flip,
        );
        assert.strictEqual(lostErr._tag, "RefusedError");
        if (lostErr._tag === "RefusedError") {
          assert.include(lostErr.reason, "has lost");
        }

        const absErr = yield* resolvePackages(["/abs/pkg"], tmp).pipe(Effect.flip);
        assert.strictEqual(absErr._tag, "RefusedError");
        if (absErr._tag === "RefusedError") {
          assert.include(absErr.reason, "is absolute");
        }
        const unknownErr = yield* resolvePackages(["no-such-pkg"], tmp).pipe(
          Effect.flip,
        );
        assert.strictEqual(unknownErr._tag, "RefusedError");
        if (unknownErr._tag === "RefusedError") {
          assert.include(unknownErr.reason, "unknown package 'no-such-pkg'");
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses invalid package declarations with identical structured RefusedError findings as page/registry.json (never Effect Die) and resolves attribute $refs in both",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-val-" });

        const brokenCases: ReadonlyArray<{
          readonly name: string;
          readonly declaration: RegistryObject;
          readonly code: string;
        }> = [
          {
            name: "verb-missing-detail-and-record",
            declaration: { description: "Bad verb.", verbs: { ping: {} } },
            code: "invalid-declaration",
          },
          {
            name: "undeclared-fold-unit",
            declaration: {
              description: "Undeclared fold unit.",
              verbs: {
                choose: { unit: "item", detail: { properties: {}, required: [] } },
              },
            },
            code: "unit-undeclared",
          },
          {
            name: "missing-retirement-owners",
            declaration: { description: "No owners.", "retired-when": "accept" },
            code: "invalid-declaration",
          },
          {
            name: "undeclared-record-attr",
            declaration: {
              description: "Missing attr.",
              verbs: { set: { record: { attr: "missing" } } },
            },
            code: "record-type",
          },
          {
            name: "array-attributes-properties",
            declaration: {
              description: "Array props.",
              attributes: { properties: [] },
            },
            code: "invalid-declaration",
          },
        ];

        for (const testCase of brokenCases) {
          const pkgDir = pathService.join(tmp, `pkg-${testCase.name}`);
          yield* fs.makeDirectory(pathService.join(pkgDir, "widgets"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(pkgDir, "widgets", "lf-broken.js"),
            "export {};\n",
          );
          yield* writeJson(fs, pathService.join(pkgDir, "registry.json"), {
            "lf-broken": testCase.declaration,
          });
          const pkgPageDir = pathService.join(tmp, `page-from-pkg-${testCase.name}`);
          yield* makeMinimalPage(pkgPageDir, [`../pkg-${testCase.name}`]);

          const pageOnlyDir = pathService.join(tmp, `page-local-${testCase.name}`);
          yield* makeMinimalPage(pageOnlyDir, []);
          yield* fs.makeDirectory(pathService.join(pageOnlyDir, "page", "widgets"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(pageOnlyDir, "page", "widgets", "lf-broken.js"),
            "export {};\n",
          );
          yield* writeJson(fs, pathService.join(pageOnlyDir, "page", "registry.json"), {
            "lf-broken": testCase.declaration,
          });

          // Neither path may Die; both return RefusedError with identical structured findings
          const pkgErr = yield* cmdReference(pkgPageDir).pipe(Effect.flip);
          const pageErr = yield* cmdReference(pageOnlyDir).pipe(Effect.flip);
          assert.strictEqual(pkgErr._tag, "RefusedError", testCase.name);
          assert.strictEqual(pageErr._tag, "RefusedError", testCase.name);
          if (pkgErr._tag === "RefusedError" && pageErr._tag === "RefusedError") {
            assert.strictEqual(pkgErr.findings?.length, 1, testCase.name);
            assert.strictEqual(pageErr.findings?.length, 1, testCase.name);
            const pkgFinding = pkgErr.findings![0]!;
            const pageFinding = pageErr.findings![0]!;
            assert.strictEqual(pkgFinding.code, testCase.code, testCase.name);
            assert.deepStrictEqual(
              { ...stripRegistryOrigin(pkgFinding), text: "" },
              { ...stripRegistryOrigin(pageFinding), text: "" },
              testCase.name,
            );
          }
        }

        // Attribute $ref in exhibit.when: accepted on "ok", refused with predicate-schema on "bad"
        // for both a selected package and page/registry.json
        const refWidget = (whenVal: string): RegistryObject => ({
          description: "Ref predicate widget.",
          attributes: {
            $defs: { mode: { enum: ["ok", "warn"] } },
            properties: { mode: { $ref: "#/$defs/mode" } },
          },
          exhibit: { when: { mode: [whenVal] } },
        });

        const refPkg = pathService.join(tmp, "pkg-ref");
        yield* fs.makeDirectory(refPkg, { recursive: true });
        yield* writeJson(fs, pathService.join(refPkg, "registry.json"), {
          "lf-ref": refWidget("ok"),
        });
        const refPkgPage = pathService.join(tmp, "page-ref-pkg");
        yield* makeMinimalPage(refPkgPage, ["../pkg-ref"]);
        const okPkgRef = yield* cmdReference(refPkgPage);
        assert.isDefined(okPkgRef["lf-ref"]);

        yield* writeJson(fs, pathService.join(refPkg, "registry.json"), {
          "lf-ref": refWidget("bad"),
        });
        const badPkgRefErr = yield* cmdReference(refPkgPage).pipe(Effect.flip);
        assert.strictEqual(badPkgRefErr._tag, "RefusedError");
        if (badPkgRefErr._tag === "RefusedError") {
          assert.strictEqual(badPkgRefErr.findings?.[0]?.code, "predicate-schema");
        }

        const refLocalPage = pathService.join(tmp, "page-ref-local");
        yield* makeMinimalPage(refLocalPage, []);
        yield* fs.makeDirectory(pathService.join(refLocalPage, "page"), {
          recursive: true,
        });
        yield* writeJson(fs, pathService.join(refLocalPage, "page", "registry.json"), {
          "lf-ref": refWidget("ok"),
        });
        const okLocalRef = yield* cmdReference(refLocalPage);
        assert.isDefined(okLocalRef["lf-ref"]);

        yield* writeJson(fs, pathService.join(refLocalPage, "page", "registry.json"), {
          "lf-ref": refWidget("bad"),
        });
        const badLocalRefErr = yield* cmdReference(refLocalPage).pipe(Effect.flip);
        assert.strictEqual(badLocalRefErr._tag, "RefusedError");
        if (badLocalRefErr._tag === "RefusedError") {
          assert.strictEqual(badLocalRefErr.findings?.[0]?.code, "predicate-schema");
        }

        // Package recording `tone: true` succeeds with tone enum in `$states`;
        // package predicate testing an impossible tone is refused.
        const tonePkg = pathService.join(tmp, "pkg-tone");
        yield* fs.makeDirectory(pathService.join(tonePkg, "widgets"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(tonePkg, "widgets", "lf-tone.js"),
          "export {};\n",
        );
        yield* writeJson(fs, pathService.join(tonePkg, "registry.json"), {
          "lf-tone": {
            description: "Records tone.",
            attributes: { properties: { tone: true } },
            verbs: { set: { record: { attr: "tone" } } },
          },
        });
        const tonePage = pathService.join(tmp, "page-tone");
        yield* makeMinimalPage(tonePage, ["../pkg-tone"]);
        const toneRef = yield* cmdReference(tonePage);
        const expectedTones = (toneRef["$tones"] as RegistryObject)["names"];
        const toneStateValue = (
          (
            (
              ((toneRef["$states"] as RegistryObject)["lf-tone"] as RegistryObject)[
                "set"
              ] as RegistryObject
            )["definition"] as RegistryObject
          )["detail"] as RegistryObject
        )["properties"] as RegistryObject;
        assert.deepStrictEqual(toneStateValue["value"], { enum: expectedTones });

        yield* writeJson(fs, pathService.join(tonePkg, "registry.json"), {
          "lf-tone": {
            description: "Impossible tone predicate.",
            attributes: { properties: { tone: true } },
            exhibit: { when: { tone: ["no-such-tone"] } },
          },
        });
        const badToneErr = yield* cmdReference(tonePage).pipe(Effect.flip);
        assert.strictEqual(badToneErr._tag, "RefusedError");
        if (badToneErr._tag === "RefusedError") {
          assert.strictEqual(badToneErr.findings?.[0]?.code, "predicate-schema");
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "composes $instructions grouped by sorted audience then layer order, keeps $instructions off candidate registry, and refuses broken page declarations/modules",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ref-instr-" });

        const solo = pathService.join(tmp, "solo");
        const night = pathService.join(tmp, "night");
        yield* fs.makeDirectory(pathService.join(solo, "instructions"), {
          recursive: true,
        });
        yield* fs.makeDirectory(pathService.join(solo, "widgets"), { recursive: true });
        yield* fs.makeDirectory(pathService.join(night, "instructions"), {
          recursive: true,
        });
        yield* writeJson(fs, pathService.join(solo, "registry.json"), {
          "lf-solo": { description: "One solo block.", verbatim: true },
        });
        yield* fs.writeFileString(
          pathService.join(solo, "widgets", "lf-solo.js"),
          "export {};\n",
        );
        yield* fs.writeFileString(
          pathService.join(solo, "instructions", "author.md"),
          "Use one solo.\n",
        );
        yield* fs.writeFileString(
          pathService.join(solo, "instructions", "worker.md"),
          "Report the result.\n",
        );
        yield* fs.writeFileString(
          pathService.join(night, "instructions", "author.md"),
          "Use after dusk.\n",
        );
        yield* fs.writeFileString(
          pathService.join(night, "instructions", "reviewer.md"),
          "Check the contrast.\n",
        );

        const pageDir = pathService.join(tmp, "page");
        yield* makeMinimalPage(pageDir, ["../solo", "../night"]);

        const record = yield* readLayerRecord(pageDir);
        assert.isNotNull(record);
        const snapshots = yield* readLayerPackages(record!, pageDir);
        assert.isTrue(layerWidgets(snapshots).includes("widgets/lf-solo.js"));

        const candidate = yield* readPageCandidate(pageDir);
        assert.isNotNull(candidate);
        assert.isUndefined(candidate!.registry["$instructions"]);
        assert.isDefined(candidate!.registry["lf-solo"]);
        assert.deepStrictEqual(candidate!.registry["$layer"], {
          packages: ["../solo", "../night"],
        });

        const ref = yield* cmdReference(pageDir);
        const instructions = ref["$instructions"] as Record<
          string,
          Record<string, string>
        >;
        assert.deepStrictEqual(Object.keys(instructions), [
          "author",
          "reviewer",
          "worker",
        ]);
        assert.deepStrictEqual(Object.keys(instructions["author"]!), ["solo", "night"]);
        assert.deepStrictEqual(instructions, {
          author: { solo: "Use one solo.\n", night: "Use after dusk.\n" },
          reviewer: { night: "Check the contrast.\n" },
          worker: { solo: "Report the result.\n" },
        });

        // Page-local registry.json + widget module override
        yield* fs.makeDirectory(pathService.join(pageDir, "page", "widgets"), {
          recursive: true,
        });
        yield* writeJson(fs, pathService.join(pageDir, "page", "registry.json"), {
          "lf-local": { description: "Page local block.", verbatim: true },
        });
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "widgets", "lf-local.js"),
          "export {};\n",
        );

        const withLocal = yield* cmdReference(pageDir);
        assert.strictEqual(
          (withLocal[MODULES] as Record<string, string>)["lf-local"],
          "page/widgets/lf-local.js",
        );
        assert.strictEqual(
          (withLocal["lf-local"] as RegistryObject)["description"],
          "Page local block.",
        );

        // Unnamed page widget module refused at candidate boundary, while shared
        // composePageFromSnapshots (reused for stored revisions) admits it cleanly.
        const storedComposed = yield* composePageFromSnapshots({
          packages: snapshots,
          packageNames: record!.packages,
          rawPageRegistry: JSON.stringify({
            "lf-local": { description: "Page local block.", verbatim: true },
          }),
          pageRegistryPath: pathService.join(pageDir, "page", "registry.json"),
          pageWidgets: ["page/widgets/lf-local.js", "page/widgets/lf-typo.js"],
          layerPath: pathService.join(pageDir, LAYER_FILE),
        });
        assert.strictEqual(
          (storedComposed.registry[MODULES] as Record<string, string>)["lf-local"],
          "page/widgets/lf-local.js",
        );

        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "widgets", "lf-typo.js"),
          "export {};\n",
        );
        const unnamedErr = yield* cmdReference(pageDir).pipe(Effect.flip);
        assert.strictEqual(unnamedErr._tag, "RefusedError");
        if (unnamedErr._tag === "RefusedError") {
          const finding = unnamedErr.findings?.[0]!;
          assert.strictEqual(finding.code, "unnamed-module");
          assert.deepStrictEqual(
            (finding.values as Record<string, unknown>)["modules"],
            ["page/widgets/lf-typo.js"],
          );
        }

        // Remove typo and break page/registry.json -> direct registry-json refusal
        yield* fs.remove(pathService.join(pageDir, "page", "widgets", "lf-typo.js"));
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "registry.json"),
          "{broken",
        );
        const brokenPageErr = yield* cmdReference(pageDir).pipe(Effect.flip);
        assert.strictEqual(brokenPageErr._tag, "RefusedError");
        if (brokenPageErr._tag === "RefusedError") {
          const finding = brokenPageErr.findings?.[0]!;
          assert.strictEqual(finding.code, "registry-json");
          assert.strictEqual(
            (finding.values as Record<string, unknown>)["registry"],
            pathService.join(pageDir, "page", "registry.json"),
          );
        }

        // Bytes that are not UTF-8, and a byte order mark, are refused rather than read around.
        for (const [bytes, reason] of [
          [[0x7b, 0x22, 0xff, 0x22, 0x3a, 0x7b, 0x7d, 0x7d], /must be UTF-8/],
          [[0xef, 0xbb, 0xbf, 0x7b, 0x7d], /must be a JSON object/],
        ] as const) {
          yield* fs.writeFile(
            pathService.join(pageDir, "page", "registry.json"),
            Uint8Array.from(bytes),
          );
          const error = yield* cmdReference(pageDir).pipe(Effect.flip);
          assert.match(String(error.message), reason);
        }

        // Missing package in layer.json -> layer-unavailable
        yield* fs.remove(pathService.join(pageDir, "page", "registry.json"));
        yield* writeJson(fs, pathService.join(pageDir, LAYER_FILE), {
          format: `leaf-layer/${KERNEL_PROTOCOL}`,
          packages: ["./missing-pkg"],
        });
        const unavailErr = yield* cmdReference(pageDir).pipe(Effect.flip);
        assert.strictEqual(unavailErr._tag, "RefusedError");
        if (unavailErr._tag === "RefusedError") {
          assert.strictEqual(unavailErr.findings?.[0]?.code, "layer-unavailable");
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("restamps a selected package when any sheet it draws with changes", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const pageDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-stamp-" });
      const kit = pathService.join(pageDir, "kit");
      yield* fs.makeDirectory(pathService.join(kit, "styles"), { recursive: true });
      yield* fs.writeFileString(pathService.join(kit, "registry.json"), "{}");
      const stamps = [yield* packageStamp(["./kit"], pageDir)];
      for (const sheet of ["defaults.css", "overrides.css", "styles/part.css"]) {
        yield* fs.writeFileString(pathService.join(kit, sheet), "p { color: teal; }");
        stamps.push(yield* packageStamp(["./kit"], pageDir));
      }
      assert.strictEqual(new Set(stamps).size, stamps.length);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("restamps a selected name when a package is installed under it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const pageDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-stamp-" });
      const state = pathService.join(pageDir, "state");
      const names = pathService.join(state, "leaf", "packages", "names");
      const snapshot = pathService.join(pageDir, "snapshot");
      yield* fs.makeDirectory(snapshot);
      yield* fs.makeDirectory(names, { recursive: true });
      const stamp = packageStamp(["diff", "table"], pageDir).pipe(
        Effect.provide(
          ConfigProvider.layer(ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: state })),
        ),
      );

      const shipped = yield* stamp;
      yield* fs.symlink(snapshot, pathService.join(names, "table"));
      const installed = yield* stamp;
      yield* fs.writeFileString(pathService.join(snapshot, "defaults.css"), "p {}");
      const edited = yield* stamp;
      yield* fs.remove(snapshot, { recursive: true });
      const lost = yield* stamp;
      assert.strictEqual(new Set([shipped, installed, edited, lost]).size, 4);

      yield* fs.remove(pathService.join(names, "table"));
      assert.strictEqual(yield* stamp, shipped);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  // An agent that keeps its pages in Leaf's checkout commits one while its server runs.
  it.live("takes two commits for one Leaf until its code differs", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const checkout = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "leaf-commits-" }),
      );
      const git = (...args: ReadonlyArray<string>) => {
        const user = ["-c", "user.name=a", "-c", "user.email=a@b"];
        const ran = Bun.spawnSync(["git", "-C", checkout, ...user, ...args]);
        assert.isTrue(ran.success, ran.stderr.toString());
        return ran.stdout.toString().trim();
      };
      const committed = Effect.fnUntraced(function* (name: string) {
        const file = pathService.join(checkout, name);
        yield* fs.makeDirectory(pathService.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, name);
        git("add", ".");
        git("commit", "-qm", name);
        return git("rev-parse", "--short=12", "HEAD");
      });
      git("init", "-q");
      const running = yield* committed("server/main.ts").pipe(
        Effect.map((commit) => ({ path: checkout, commit })),
      );
      const same: Array<boolean> = [];
      for (const name of [
        "useful/plan.html",
        "server/source/layer.test.ts",
        "browser/leaf.js",
      ]) {
        yield* committed(name);
        same.push(yield* isRunningLeaf(running, checkout));
      }
      assert.deepStrictEqual(same, [true, true, false]);
      const unknown = { ...running, commit: "0123456789ab" };
      assert.isFalse(yield* isRunningLeaf(unknown, checkout));

      // An install without `.git` in that checkout, whose commits aren't its own.
      const install = pathService.join(checkout, "install");
      yield* fs.makeDirectory(install);
      yield* fs.writeFileString(
        pathService.join(install, "leaf-distribution.json"),
        JSON.stringify({ producer: { commit: git("rev-parse", "HEAD") } }),
      );
      const replaced = { path: install, commit: running.commit };
      assert.isFalse(yield* isRunningLeaf(replaced, install));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("reads payload provenance from server/source/archived.txt without .git", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-archive-prov-" });
      const sourceDir = pathService.join(root, "server", "source");
      yield* fs.makeDirectory(sourceDir, { recursive: true });
      yield* fs.writeFileString(pathService.join(sourceDir, "layer.ts"), "// stub\n");
      yield* fs.writeFileString(
        pathService.join(sourceDir, "archived.txt"),
        "4cb17dc60870abcdef1234567890abcdef123456 2026-12-25T08:00:00-08:00\n",
      );
      assert.deepStrictEqual(yield* payloadProvenance({ root }), {
        commit: "4cb17dc60870",
        committed: "2026-12-25T08:00:00-08:00",
        dirty: false,
      });

      // Unsubstituted export-subst template falls back to server/source/layer.ts ctime.
      yield* fs.writeFileString(
        pathService.join(sourceDir, "archived.txt"),
        "$Format:%H %cI$\n",
      );
      const fallback = yield* payloadProvenance({ root });
      assert.isUndefined(fallback.commit);
      assert.strictEqual(fallback.dirty, false);
      assert.isString(fallback.installed);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "validates shipped registry examples, keeps widget purposes in descriptions (no title), and validates independent example ids",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const packageNames = JSON.parse(
          yield* fs.readFileString(pathService.join(root, "examples", "layer.json")),
        ) as ReadonlyArray<string>;
        const snapshots = yield* readLayerPackages({ packages: packageNames }, root);
        const { registry } = yield* composePageFromSnapshots({
          packages: snapshots,
          packageNames,
          pageRegistryPath: pathService.join(root, "examples", "page", "registry.json"),
          pageWidgets: [],
          layerPath: pathService.join(root, "examples", "layer.json"),
        });

        const entries = Object.entries(registry);
        assert.isTrue(
          entries.some(
            ([tag, entry]) =>
              tag.startsWith("lf-") &&
              typeof entry === "object" &&
              entry !== null &&
              "example" in entry,
          ),
        );
        assert.deepStrictEqual(
          declarationAdvice(registry, registry, "vendored registry"),
          [],
        );

        // Example ids are independent across separate registry entries.
        const independent = structuredClone(registry) as Record<
          string,
          Record<string, unknown>
        >;
        independent["lf-diff"]!["example"] =
          '<lf-diff id="shared"><pre>one changed line</pre></lf-diff>';
        independent["lf-code"]!["example"] =
          '<lf-code id="shared"><pre>one/file.py</pre></lf-code>';
        assert.deepStrictEqual(
          declarationAdvice(
            { "lf-diff": {}, "lf-code": {} },
            independent,
            "independent examples",
          ),
          [],
        );

        // Shipped widget purposes live in `description`, never `title`.
        const titled = entries
          .filter(
            ([tag, entry]) =>
              tag.startsWith("lf-") &&
              typeof entry === "object" &&
              entry !== null &&
              "title" in entry,
          )
          .map(([tag]) => tag);
        assert.deepStrictEqual(
          titled,
          [],
          `widget purposes are duplicated in title: ${titled.join(", ")}`,
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "covers every shipped widget in corpus sources, every default widget in the feature gallery, and literal code names in gallery eyebrows",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();

        const authoredTags = (doc: SourceDocument): Set<string> => {
          const tags = new Set<string>();
          for (const el of doc.lfElements) tags.add(el.tag);
          for (const sample of doc.samples) {
            for (const tag of authoredTags(sample.document)) tags.add(tag);
          }
          return tags;
        };

        // 1. Every shipped widget stands in at least one authored corpus source.
        const packageNames = JSON.parse(
          yield* fs.readFileString(pathService.join(root, "examples", "layer.json")),
        ) as ReadonlyArray<string>;
        const snapshots = yield* readLayerPackages({ packages: packageNames }, root);
        const { registry } = yield* composePageFromSnapshots({
          packages: snapshots,
          packageNames,
          pageRegistryPath: pathService.join(root, "examples", "page", "registry.json"),
          pageWidgets: [],
          layerPath: pathService.join(root, "examples", "layer.json"),
        });

        const corpusDirs = [
          pathService.join(root, "examples"),
          pathService.join(root, "examples", "developer"),
          pathService.join(root, "tests", "fixtures", "pages"),
        ];
        const corpusPath = pathService.join(root, "examples", "corpus.html");
        const authored = new Set<string>();
        for (const dir of corpusDirs) {
          const dirEntries = yield* fs.readDirectoryEntries(dir);
          for (const entry of dirEntries) {
            if (entry.type !== "File" || !entry.name.endsWith(".html")) continue;
            const fullPath = pathService.join(dir, entry.name);
            if (fullPath === corpusPath) continue;
            const html = yield* fs.readFileString(fullPath);
            for (const tag of authoredTags(parseSourceDocument(html))) {
              authored.add(tag);
            }
          }
        }
        const shippedTags = Object.keys(registry).filter((tag) =>
          tag.startsWith("lf-"),
        );
        assert.isAbove(shippedTags.length, 0);
        const undemonstrated = shippedTags.filter((tag) => !authored.has(tag));
        assert.deepStrictEqual(
          undemonstrated,
          [],
          `no corpus source holds ${undemonstrated.join(", ")}`,
        );

        // 2. Every default-package widget stands in the feature gallery.
        const defaultReg = JSON.parse(
          yield* fs.readFileString(
            pathService.join(root, "packages", "default", "registry.json"),
          ),
        ) as Record<string, unknown>;
        const galleryPath = pathService.join(
          root,
          "examples",
          "developer",
          "feature-gallery.html",
        );
        const galleryHtml = yield* fs.readFileString(galleryPath);
        const galleryTags = authoredTags(parseSourceDocument(galleryHtml));
        const defaultTags = Object.keys(defaultReg).filter((tag) =>
          tag.startsWith("lf-"),
        );
        assert.isAbove(defaultTags.length, 0);
        const missingDefault = defaultTags.filter((tag) => !galleryTags.has(tag));
        assert.deepStrictEqual(
          missingDefault,
          [],
          `the feature gallery has no focused sample for ${missingDefault.join(", ")}`,
        );

        // 3. Feature gallery eyebrows index literal code names, exclude gallery apparatus, and cover all showcased lf-* tags.
        const galleryReg = JSON.parse(
          yield* fs.readFileString(
            pathService.join(
              root,
              "examples",
              "developer",
              "feature-gallery.page",
              "registry.json",
            ),
          ),
        ) as Record<string, Record<string, unknown>>;
        const apparatus = new Set(
          Object.entries(galleryReg)
            .filter(([, entry]) => Boolean(entry["exhibit"]))
            .map(([tag]) => tag),
        );
        assert.isAbove(apparatus.size, 0);

        const eyebrowEntries = [
          ...galleryHtml.matchAll(/<p class="bg-feature-elements">([\s\S]*?)<\/p>/g),
        ].map((m) => m[1]!.split("·").map((s) => s.trim()));
        const flatEntries = eyebrowEntries.flat();
        assert.isAbove(flatEntries.length, 0);
        for (const entry of flatEntries) {
          assert.match(entry, /^[a-z][a-z0-9-]*$/);
        }
        for (const eyebrow of eyebrowEntries) {
          assert.strictEqual(
            eyebrow.length,
            new Set(eyebrow).size,
            "a feature eyebrow repeats a code name",
          );
        }
        const indexed = new Set(flatEntries);
        const exposedApparatus = [...apparatus].filter((tag) => indexed.has(tag));
        assert.deepStrictEqual(exposedApparatus, []);

        const showcasedTags = new Set(
          [...galleryHtml.matchAll(/<(lf-[a-z0-9-]+)[\s>]/g)]
            .map((m) => m[1]!)
            .filter((tag) => !apparatus.has(tag)),
        );
        assert.isAbove(showcasedTags.size, 0);
        const omitted = [...showcasedTags].filter((tag) => !indexed.has(tag)).sort();
        assert.deepStrictEqual(
          omitted,
          [],
          `feature eyebrows omit ${omitted.join(", ")}`,
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "selects only existing bundled packages in example layer manifests and covers every optional bundled package",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const examplesDir = pathService.join(root, "examples");
        const devDir = pathService.join(examplesDir, "developer");
        const bundledDir = pathService.join(root, "packages");
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-manifests-" });

        const listManifests = Effect.fnUntraced(function* (dir: string) {
          const entries = yield* fs.readDirectoryEntries(dir);
          return entries
            .filter((e) => e.type === "File" && e.name.endsWith(".layer.json"))
            .map((e) => pathService.join(dir, e.name));
        });
        const manifests = [
          pathService.join(examplesDir, "layer.json"),
          ...(yield* listManifests(examplesDir)),
          ...(yield* listManifests(devDir)),
        ].sort();

        const covered = new Set<string>();
        for (const manifest of manifests) {
          const packages = JSON.parse(
            yield* fs.readFileString(manifest),
          ) as ReadonlyArray<string>;
          assert.isAbove(packages.length, 0, manifest);
          for (const name of packages) {
            assert.isFalse(pathService.isAbsolute(name), `${manifest}: ${name}`);
          }
          assert.isFalse(
            packages.includes("ui") && packages.includes("reading"),
            manifest,
          );
          const resolved = yield* resolvePackages(packages, tmp);
          assert.deepStrictEqual(
            resolved,
            packages.map((name) => pathService.join(bundledDir, name)),
            manifest,
          );
          for (const pkgRoot of resolved) {
            const snap = yield* readPackage(pkgRoot);
            assert.isAbove(snap.files.length, 0, pkgRoot);
          }
          for (const name of packages) covered.add(name);
        }

        const optionalBundled = new Set(
          (yield* fs.readDirectoryEntries(bundledDir))
            .filter((e) => e.type === "Directory" && e.name !== "default")
            .map((e) => e.name),
        );
        assert.deepStrictEqual([...covered].sort(), [...optionalBundled].sort());
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
