import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path, PlatformError } from "effect";
import { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../platform/file-lock";
import { activateSource } from "../records/activation";
import { EVENTS_FILE, pluginRoot } from "../storage/files";
import { type SourceDocument, parseSourceDocument } from "./html";
import { RevisionCache } from "./revisions";
import {
  cmdReference,
  composedInstructions,
  composePageFromSnapshots,
  isRunningLeaf,
  LAYER_FILE,
  layerWidgets,
  packageStamp,
  installProvenance,
  readLayerPackages,
  readLayerRecord,
  readPackage,
  readPageCandidate,
  requireLayerRecord,
  resolvePackages,
} from "./layer";
import { composeLayerFiles } from "./layer-sheets";
import {
  KERNEL_PROTOCOL,
  MODULES,
  type RegistryObject,
  declarationWarnings,
} from "./registry";
import { stripRegistryOrigin } from "./registry-test-helpers";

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

describe("source/layer (package snapshots, layer.json, instructions, and page reference)", () => {
  it.live(
    "reads layer.json, refuses newer/foreign protocol regardless of shape, and refuses corrupt or duplicate packages",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-layer-rec-" });

        assert.isNull(yield* readLayerRecord(dir));
        for (const missingErr of [
          yield* requireLayerRecord(dir).pipe(Effect.flip),
          yield* cmdReference(dir).pipe(Effect.flip),
        ]) {
          assert.strictEqual(missingErr._tag, "RefusedError");
          if (missingErr._tag === "RefusedError") {
            assert.include(missingErr.reason, `has no ${LAYER_FILE}`);
            assert.strictEqual(missingErr.findings?.[0]?.code, "no-layer");
          }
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

        // Higher protocol (even with moved `packages` -> `selection`) -> newer-protocol
        yield* writeJson(fs, layerPath, {
          format: `leaf-layer/${KERNEL_PROTOCOL + 1}`,
          selection: { packages: ["reading"] },
        });
        const newerErr = yield* readLayerRecord(dir).pipe(Effect.flip);
        assert.strictEqual(newerErr._tag, "RefusedError");
        if (newerErr._tag === "RefusedError") {
          assert.include(newerErr.reason, "Use a newer Leaf");
          assert.notInclude(newerErr.reason, "leaf page init");
          assert.strictEqual(newerErr.findings?.[0]?.code, "newer-protocol");
        }

        // Lower protocol -> older-protocol with recorded protocol number
        yield* writeJson(fs, layerPath, {
          format: "leaf-layer/36",
          packages: ["reading"],
        });
        const foreignErr = yield* readLayerRecord(dir).pipe(Effect.flip);
        assert.strictEqual(foreignErr._tag, "RefusedError");
        if (foreignErr._tag === "RefusedError") {
          assert.include(foreignErr.reason, "page protocol 36");
          const f = foreignErr.findings?.[0];
          assert.strictEqual(f?.code, "older-protocol");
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
          pathService.join(okPkg, "widgets", "lf-demo.d.ts"),
          "export type Demo = number;\n",
        );
        yield* fs.writeFileString(
          pathService.join(okPkg, "widgets", "lf-typed.ts"),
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
          "lf-typed": { description: "Typed widget.", verbatim: true },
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
        assert.include(read.files, "widgets/lf-typed.js");
        assert.notInclude(read.files, "theme.css");
        assert.notInclude(read.files, "widgets/lf-demo.d.ts");
        assert.notInclude(read.files, "widgets/lf-typed.ts");
        assert.deepStrictEqual(layerWidgets([read]), [
          "widgets/lf-demo.js",
          "widgets/lf-typed.js",
        ]);
        assert.deepStrictEqual(composedInstructions([read]), {
          author: { demo: "Write clearly.\n" },
        });

        const clashPkg = pathService.join(tmp, "clash");
        yield* fs.makeDirectory(pathService.join(clashPkg, "widgets"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(clashPkg, "widgets", "lf-clash.js"),
          "export const x = 1;\n",
        );
        yield* fs.writeFileString(
          pathService.join(clashPkg, "widgets", "lf-clash.ts"),
          "export const x: number = 1;\n",
        );
        const clashErr = yield* readPackage(clashPkg).pipe(Effect.flip);
        assert.strictEqual(clashErr._tag, "RefusedError");
        if (clashErr._tag === "RefusedError") {
          assert.include(clashErr.reason, "both exist; keep one");
        }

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

        // Attribute $ref in flow.when: accepted on "ok", refused with predicate-schema on "bad"
        // for both a selected package and page/registry.json
        const refWidget = (whenVal: string): RegistryObject => ({
          description: "Ref predicate widget.",
          attributes: {
            $defs: { mode: { enum: ["ok", "warn"] } },
            properties: { mode: { $ref: "#/$defs/mode" } },
          },
          flow: { when: { mode: [whenVal] } },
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
            ((toneRef["$states"] as RegistryObject)["lf-tone"] as RegistryObject)[
              "set"
            ] as RegistryObject
          )["detail"] as RegistryObject
        )["properties"] as RegistryObject;
        assert.deepStrictEqual(toneStateValue["value"], { enum: expectedTones });

        yield* writeJson(fs, pathService.join(tonePkg, "registry.json"), {
          "lf-tone": {
            description: "Impossible tone predicate.",
            attributes: { properties: { tone: true } },
            flow: { when: { tone: ["no-such-tone"] } },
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
          "lf-typed": { description: "Page local typed widget.", verbatim: true },
        });
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "widgets", "lf-local.js"),
          "export {};\n",
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "widgets", "lf-typed.ts"),
          "export const answer: number = 1;\n",
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "widgets", "lf-ignored.d.ts"),
          "export type Ignored = string;\n",
        );

        const withLocal = yield* cmdReference(pageDir);
        assert.strictEqual(
          (withLocal[MODULES] as Record<string, string>)["lf-local"],
          "page/widgets/lf-local.js",
        );
        assert.strictEqual(
          (withLocal[MODULES] as Record<string, string>)["lf-typed"],
          "page/widgets/lf-typed.js",
        );
        assert.isUndefined(
          (withLocal[MODULES] as Record<string, string>)["lf-ignored"],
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
      assert.deepStrictEqual(yield* installProvenance({ root }), {
        commit: "4cb17dc60870",
        committed: "2026-12-25T08:00:00-08:00",
        dirty: false,
      });

      // Unsubstituted export-subst template falls back to server/source/layer.ts ctime.
      yield* fs.writeFileString(
        pathService.join(sourceDir, "archived.txt"),
        "$Format:%H %cI$\n",
      );
      const fallback = yield* installProvenance({ root });
      assert.isUndefined(fallback.commit);
      assert.strictEqual(fallback.dirty, false);
      assert.isString(fallback.installed);

      // Real `git archive HEAD server/source` substitutes archived.txt matching checkout.
      const repoRoot = yield* pluginRoot();
      const archived = yield* fs.makeTempDirectoryScoped({
        prefix: "leaf-git-archive-",
      });
      const archive = Bun.spawnSync([
        "git",
        "-C",
        repoRoot,
        "archive",
        "HEAD",
        "server/source",
      ]);
      assert.isTrue(archive.success, archive.stderr.toString());
      yield* Effect.promise(() => new Bun.Archive(archive.stdout).extract(archived));
      const checkout = yield* installProvenance({ root: repoRoot });
      assert.deepStrictEqual(yield* installProvenance({ root: archived }), {
        ...checkout,
        dirty: false,
      });
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "installProvenance ignores enclosing repos, leaves git index & fsmonitor alone, reads Codex & Claude cache installs",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-prov-git-" }),
        );
        const git = (repo: string, ...args: ReadonlyArray<string>) => {
          const ran = Bun.spawnSync(["git", "-C", repo, ...args]);
          assert.isTrue(ran.success, ran.stderr.toString());
          return ran.stdout.toString().trim();
        };
        const commitFile = Effect.fnUntraced(function* (
          repo: string,
          rel: string,
          body: string,
        ) {
          yield* fs.writeFileString(pathService.join(repo, rel), body);
          git(repo, "add", rel);
          git(
            repo,
            "-c",
            "user.name=Leaf Test",
            "-c",
            "user.email=leaf@example.test",
            "commit",
            "-qm",
            rel,
          );
        });

        // 1. An enclosing repo is not the payload.
        const outer = pathService.join(tmp, "outer");
        const plugin = pathService.join(outer, "installed", "leaf");
        yield* fs.makeDirectory(pathService.join(plugin, "server", "source"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(plugin, "server", "source", "layer.ts"),
          "// installed\n",
        );
        git(outer, "init", "-q");
        yield* commitFile(outer, "tracked", "outer\n");
        const nonGit = yield* installProvenance({ root: plugin });
        assert.isUndefined(nonGit.commit);
        assert.strictEqual(nonGit.dirty, false);
        assert.isString(nonGit.installed);

        // 2. Own git repo: reads clean/dirty without touching .git/index or invoking core.fsmonitor.
        const repo = pathService.join(tmp, "repo");
        yield* fs.makeDirectory(repo);
        git(repo, "init", "-q");
        yield* commitFile(repo, "payload", "first\n");
        const indexPath = pathService.join(repo, ".git", "index");
        const indexBefore = (yield* fs.stat(indexPath)).mtime;
        const monitor = pathService.join(tmp, "fsmonitor");
        yield* fs.writeFileString(
          monitor,
          '#!/bin/sh\n: > "$0.invoked"\nprintf "token\\0"\n',
        );
        yield* fs.chmod(monitor, 0o755);
        git(repo, "config", "core.fsmonitor", monitor);

        const head = git(repo, "rev-parse", "--short=12", "HEAD");
        const committed = git(repo, "show", "--no-patch", "--format=%cI", "HEAD");
        const clean = { path: repo, commit: head, committed, dirty: false };
        assert.deepStrictEqual(
          yield* installProvenance({ includePath: true, root: repo }),
          clean,
        );

        yield* fs.writeFileString(pathService.join(repo, "payload"), "changed\n");
        assert.deepStrictEqual(
          yield* installProvenance({ includePath: true, root: repo }),
          { ...clean, dirty: true },
        );
        assert.deepStrictEqual((yield* fs.stat(indexPath)).mtime, indexBefore);
        assert.isFalse(yield* fs.exists(`${monitor}.invoked`));

        // 3. Codex marketplace clone reads clean despite stripped/added files.
        const codex = pathService.join(
          tmp,
          ".codex",
          "plugins",
          "cache",
          "leaf",
          "leaf",
          "local",
        );
        yield* fs.makeDirectory(pathService.dirname(codex), { recursive: true });
        yield* fs.rename(repo, codex);
        yield* fs.remove(pathService.join(codex, "payload"));
        yield* fs.writeFileString(
          pathService.join(codex, ".codex-marketplace-install.json"),
          "{}\n",
        );
        assert.deepStrictEqual(
          yield* installProvenance({ includePath: true, root: codex }),
          { ...clean, path: codex },
        );

        // 4. Claude Code versioned cache reads commit from own folder, ignoring newer siblings.
        const commit = "4cb17dc60870";
        const claudeCache = pathService.join(
          tmp,
          ".claude",
          "plugins",
          "cache",
          "leaf",
          "leaf",
          commit,
        );
        yield* fs.makeDirectory(pathService.join(claudeCache, "server", "source"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(claudeCache, "server", "source", "layer.ts"),
          "// cached\n",
        );
        yield* fs.makeDirectory(
          pathService.join(pathService.dirname(claudeCache), "ffffffffffff"),
        );
        const cachedProv = yield* installProvenance({
          includePath: true,
          root: claudeCache,
        });
        assert.strictEqual(cachedProv.path, claudeCache);
        assert.strictEqual(cachedProv.commit, commit);
        assert.strictEqual(cachedProv.dirty, false);
        assert.isString(cachedProv.installed);

        // 5. Uses injected ChildProcessSpawner and falls back cleanly when git spawn fails.
        const gitRepo = pathService.join(tmp, "git-failing-spawn");
        yield* fs.makeDirectory(pathService.join(gitRepo, ".git"), { recursive: true });
        const spawned: Array<string> = [];
        const failingSpawner = ChildProcessSpawner.make((command) => {
          if (command._tag === "StandardCommand") spawned.push(command.command);
          return Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "ChildProcess",
              method: "spawn",
              pathOrDescriptor: "git",
            }),
          );
        });
        assert.deepStrictEqual(
          yield* installProvenance({ root: gitRepo }).pipe(
            Effect.provideService(
              ChildProcessSpawner.ChildProcessSpawner,
              failingSpawner,
            ),
          ),
          {},
        );
        assert.deepStrictEqual(spawned, ["git"]);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "cmdReference returns empty $instructions on bare pages and reads candidate page/registry.json edits newer than active revision",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ref-live-" });

        // Bare page (`packages: []`) has empty $instructions and lists unselected optional packages.
        const bare = pathService.join(tmp, "bare");
        yield* makeMinimalPage(bare, []);
        const bareRef = yield* cmdReference(bare);
        assert.deepStrictEqual(bareRef.$instructions, {});
        const bareAvailable = bareRef["$available-packages"] ?? [];
        assert.isFalse(bareAvailable.some((pkg) => pkg.name === "default"));
        assert.isTrue(bareAvailable.some((pkg) => pkg.name === "diff"));

        // Page selecting instructed package + active revision + newer candidate page/registry.json.
        const pkg = pathService.join(tmp, "instructed");
        yield* fs.makeDirectory(pkg);
        yield* writeJson(fs, pathService.join(pkg, "registry.json"), {
          "lf-instruction-owner": {
            description: "Owner.",
            attributes: { properties: {} },
            content: "empty",
            instructions: "Original contract.",
          },
        });
        const page = pathService.join(tmp, "page");
        yield* makeMinimalPage(page, ["../instructed"]);
        const originalHtml =
          '<!doctype html><html lang="en"><head><title>Instructions</title></head><body><main><p id="intro">Minimal.</p></main></body></html>';
        const indexPath = pathService.join(page, "index.html");
        yield* fs.writeFileString(indexPath, originalHtml);
        const act = yield* activateSource(page).pipe(
          Effect.provide(Layer.mergeAll(FileLock.layer, RevisionCache.layer)),
        );
        assert.isNull(act.error);

        yield* fs.makeDirectory(pathService.join(page, "page"), { recursive: true });
        yield* writeJson(fs, pathService.join(page, "page", "registry.json"), {
          "lf-instruction-owner": {
            description: "Owner.",
            attributes: { properties: {} },
            content: "empty",
            instructions: "Use the new candidate contract.",
          },
        });
        const ref = yield* cmdReference(page);
        assert.strictEqual(
          (ref["lf-instruction-owner"] as RegistryObject)["instructions"],
          "Use the new candidate contract.",
        );
        assert.strictEqual(yield* fs.readFileString(indexPath), originalHtml);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  /** The packages every example page draws on, composed as one layer. */
  const shipped = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* pluginRoot();
    const read = (file: string) => fs.readFileString(pathService.join(root, file));
    const packageNames = JSON.parse(
      yield* read("examples/layer.json"),
    ) as ReadonlyArray<string>;
    const { registry } = yield* composePageFromSnapshots({
      packages: yield* readLayerPackages({ packages: packageNames }, root),
      packageNames,
      pageRegistryPath: pathService.join(root, "examples/page/registry.json"),
      pageWidgets: [],
      layerPath: pathService.join(root, "examples/layer.json"),
    });
    return { root, read, registry: registry as Record<string, RegistryObject> };
  });
  const files = (root: string, patterns: ReadonlyArray<string>) =>
    patterns.flatMap((pattern) => [...new Bun.Glob(pattern).scanSync(root)]);
  const widgets = (declared: Readonly<Record<string, unknown>>) =>
    Object.keys(declared).filter((tag) => tag.startsWith("lf-"));

  it.live("checks each shipped widget's example alone, and has no title for it", () =>
    Effect.gen(function* () {
      const { registry } = yield* shipped;
      const tags = widgets(registry);
      assert.isTrue(tags.some((tag) => "example" in registry[tag]!));
      assert.deepStrictEqual(declarationWarnings(registry, registry, "shipped"), []);
      assert.deepStrictEqual(
        tags.filter((tag) => "title" in registry[tag]!),
        [],
      );
      const example = (tag: string) => ({
        ...registry[tag]!,
        example: `<${tag} id="shared"><pre>one/file.py</pre></${tag}>`,
      });
      const shared = { "lf-diff": example("lf-diff"), "lf-code": example("lf-code") };
      assert.deepStrictEqual(
        declarationWarnings(shared, { ...registry, ...shared }, "shared ids"),
        [],
      );
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "shows each shipped widget in an example, and names the gallery's in it",
    () =>
      Effect.gen(function* () {
        const { read, registry, root } = yield* shipped;
        const authoredTags = (doc: SourceDocument): ReadonlyArray<string> => [
          ...doc.lfElements.map(({ tag }) => tag),
          ...doc.samples.flatMap((sample) => authoredTags(sample.document)),
        ];
        const held = new Set<string>();
        for (const page of files(root, [
          "examples/*.html",
          "examples/developer/*.html",
          "tests/fixtures/pages/*.html",
        ])) {
          // The corpus is made from the others, so it can only repeat them.
          if (page === "examples/corpus.html") continue;
          for (const tag of authoredTags(parseSourceDocument(yield* read(page)))) {
            held.add(tag);
          }
        }
        assert.deepStrictEqual(
          widgets(registry).filter((tag) => !held.has(tag)),
          [],
        );

        const gallery = yield* read("examples/developer/feature-gallery.html");
        const shown = authoredTags(parseSourceDocument(gallery));
        const defaults = widgets(
          JSON.parse(yield* read("packages/default/registry.json")),
        );
        assert.isNotEmpty(defaults);
        assert.deepStrictEqual(
          defaults.filter((tag) => !shown.includes(tag)),
          [],
        );

        // Each feature's eyebrow lists code names, one for each element it shows but not
        // for the gallery's own apparatus widgets.
        const own = JSON.parse(
          yield* read("examples/developer/feature-gallery.page/registry.json"),
        ) as Record<string, unknown>;
        const featuredOwn = new Set(["lf-conversation-workspace", "lf-thread-inbox"]);
        const apparatus = Object.keys(own).filter((tag) => !featuredOwn.has(tag));
        const eyebrows = [
          ...gallery.matchAll(/<p class="bg-feature-elements">([\s\S]*?)<\/p>/g),
        ].map(([, names]) => names!.split("·").map((name) => name.trim()));
        for (const names of eyebrows) {
          for (const name of names) assert.match(name, /^[a-z][a-z0-9-]*$/);
          assert.strictEqual(new Set(names).size, names.length, names.join());
        }
        const indexed = new Set(eyebrows.flat());
        assert.isNotEmpty(apparatus);
        assert.deepStrictEqual(
          apparatus.filter((tag) => indexed.has(tag)),
          [],
        );
        const drawn = [...gallery.matchAll(/<(lf-[a-z0-9-]+)[\s>]/g)].map(
          ([, tag]) => tag!,
        );
        assert.deepStrictEqual(
          drawn.filter((tag) => !apparatus.includes(tag) && !indexed.has(tag)),
          [],
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("puts every optional package in some example's layer, by its name", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { read, root } = yield* shipped;
      const covered = new Set<string>();
      for (const manifest of files(root, [
        "examples/{layer,*.layer}.json",
        "examples/developer/*.layer.json",
      ])) {
        const names = JSON.parse(yield* read(manifest)) as ReadonlyArray<string>;
        assert.isNotEmpty(names, manifest);
        assert.isFalse(names.includes("ui") && names.includes("reading"), manifest);
        assert.deepStrictEqual(
          yield* resolvePackages(names, root),
          names.map((name) => `${root}/packages/${name}`),
        );
        for (const name of names) covered.add(name);
      }
      const bundled = (yield* fs.readDirectoryEntries(`${root}/packages`))
        .filter(({ name, type }) => type === "Directory" && name !== "default")
        .map(({ name }) => name);
      assert.deepStrictEqual([...covered].sort(), bundled.sort());
    }).pipe(Effect.provide(BunServices.layer)),
  );
});
