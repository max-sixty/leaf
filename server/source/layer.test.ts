import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Path } from "effect";
import { EVENTS_FILE } from "../storage/files";
import {
  cmdReference,
  composedInstructions,
  composeVocabulary,
  LAYER_FILE,
  layerVocabulary,
  layerWidgets,
  readLayerRecord,
  readPackage,
  readPageRegistry,
  resolvePackages,
  selectedVocabulary,
} from "./layer";
import { KERNEL_PROTOCOL, MODULES, type RegistryObject } from "./registry";

const writeJson = (
  fs: FileSystem.FileSystem,
  filePath: string,
  value: unknown,
) => fs.writeFileString(filePath, JSON.stringify(value));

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

describe("source/layer (package reading, layer.json, instructions, and page reference)", () => {
  it.live(
    "reads layer.json, refuses newer/foreign protocol regardless of shape, and refuses corrupt JSON cleanly",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-layer-rec-" });

        // Missing layer.json -> null from readLayerRecord, RefusedError from cmdReference
        assert.isNull(yield* readLayerRecord(dir));
        const missingErr = yield* cmdReference(dir).pipe(Effect.flip);
        assert.strictEqual(missingErr._tag, "RefusedError");
        if (missingErr._tag === "RefusedError") {
          assert.include(missingErr.reason, `no ${LAYER_FILE}`);
        }

        // Valid layer.json
        const layerPath = pathService.join(dir, LAYER_FILE);
        yield* writeJson(fs, layerPath, {
          format: `leaf-layer/${KERNEL_PROTOCOL}`,
          packages: ["reading", "diff"],
        });
        assert.deepStrictEqual(yield* readLayerRecord(dir), {
          packages: ["reading", "diff"],
        });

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
          assert.strictEqual(
            (newerErr.findings?.[0] as Record<string, unknown>)?.["code"],
            "newer-layer",
          );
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
          const f = foreignErr.findings?.[0] as Record<string, unknown>;
          assert.strictEqual(f?.["code"], "foreign-layer");
          assert.strictEqual(
            (f?.["values"] as Record<string, unknown>)?.["recorded"],
            36,
          );
        }

        // Corrupt JSON -> clean layer-unavailable RefusedError (never raw crash)
        yield* fs.writeFileString(layerPath, "{broken");
        const corruptErr = yield* readLayerRecord(dir).pipe(Effect.flip);
        assert.strictEqual(corruptErr._tag, "RefusedError");
        if (corruptErr._tag === "RefusedError") {
          assert.strictEqual(
            (corruptErr.findings?.[0] as Record<string, unknown>)?.["code"],
            "layer-unavailable",
          );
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
          assert.strictEqual(
            (badPkgsErr.findings?.[0] as Record<string, unknown>)?.["code"],
            "layer-unavailable",
          );
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "reads packages skipping .ts sources and detects misshapen directories/instructions/symlinks",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-read-" });

        // Normal package with .ts + .js beside each other
        const okPkg = pathService.join(tmp, "demo");
        yield* fs.makeDirectory(pathService.join(okPkg, "widgets"), { recursive: true });
        yield* fs.makeDirectory(pathService.join(okPkg, "instructions"), {
          recursive: true,
        });
        yield* fs.writeFileString(pathService.join(okPkg, "widgets", "helper.ts"), "export const x: number = 1;\n");
        yield* fs.writeFileString(pathService.join(okPkg, "widgets", "helper.js"), "export const x = 1;\n");
        yield* fs.writeFileString(pathService.join(okPkg, "instructions", "author.md"), "  Write clearly.  \n");
        yield* fs.writeFileString(pathService.join(okPkg, "instructions", "blank.md"), "   \n\t\n");

        const read = yield* readPackage(okPkg);
        assert.isNull(read.fault);
        assert.deepStrictEqual(read.widgets, ["widgets/helper.js"]);
        assert.deepStrictEqual(composedInstructions([read]), {
          author: { demo: "Write clearly.\n" },
        });

        // Misshapen instructions filename
        const badInstr = pathService.join(tmp, "bad-instr");
        yield* fs.makeDirectory(pathService.join(badInstr, "instructions"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(badInstr, "instructions", "README.txt"),
          "wrong",
        );
        const badInstrPkg = yield* readPackage(badInstr);
        assert.include(String(badInstrPkg.fault), "must be named <audience>.md");

        // Symlinked directory inside widgets/
        const badLink = pathService.join(tmp, "bad-link");
        const externalDir = pathService.join(tmp, "external");
        yield* fs.makeDirectory(pathService.join(badLink, "widgets"), {
          recursive: true,
        });
        yield* fs.makeDirectory(externalDir);
        yield* fs.symlink(externalDir, pathService.join(badLink, "widgets", "sub"));
        const badLinkPkg = yield* readPackage(badLink);
        assert.include(String(badLinkPkg.fault), "must be a file or real directory");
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

        // Read-only resolution must NOT create $XDG_STATE_HOME/leaf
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

        // Installed package symlink overrides bundled package of the same name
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

        // Dangling installed symlink refused cleanly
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

        // Absolute path & unknown bare name refused cleanly
        const absErr = yield* resolvePackages(["/abs/pkg"], tmp).pipe(Effect.flip);
        assert.strictEqual(absErr._tag, "RefusedError");
        if (absErr._tag === "RefusedError") {
          assert.include(absErr.reason, "is absolute");
        }
        const unknownErr = yield* resolvePackages(["no-such-pkg"], tmp).pipe(Effect.flip);
        assert.strictEqual(unknownErr._tag, "RefusedError");
        if (unknownErr._tag === "RefusedError") {
          assert.include(unknownErr.reason, "unknown package 'no-such-pkg'");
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
        const layer = yield* selectedVocabulary(record!, pageDir);
        assert.isTrue(layerWidgets(layer).includes("widgets/lf-solo.js"));
        assert.deepStrictEqual(layerVocabulary(record!, layer)["$layer"], {
          packages: ["../solo", "../night"],
        });

        const candidate = yield* readPageRegistry(pageDir);
        assert.isNotNull(candidate);
        assert.isUndefined(candidate!.registry["$instructions"]);
        assert.isDefined(candidate!.registry["lf-solo"]);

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

        // Unnamed page widget module refused with unnamed-module
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "widgets", "lf-typo.js"),
          "export {};\n",
        );
        const unnamedErr = yield* cmdReference(pageDir).pipe(Effect.flip);
        assert.strictEqual(unnamedErr._tag, "RefusedError");
        if (unnamedErr._tag === "RefusedError") {
          const finding = unnamedErr.findings?.[0] as Record<string, unknown>;
          assert.strictEqual(finding["code"], "unnamed-module");
          assert.deepStrictEqual(
            (finding["values"] as Record<string, unknown>)["modules"],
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
          const finding = brokenPageErr.findings?.[0] as Record<string, unknown>;
          assert.strictEqual(finding["code"], "registry-json");
          assert.strictEqual(
            (finding["values"] as Record<string, unknown>)["registry"],
            pathService.join(pageDir, "page", "registry.json"),
          );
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
          assert.strictEqual(
            (unavailErr.findings?.[0] as Record<string, unknown>)?.["code"],
            "layer-unavailable",
          );
        }

        // composeVocabulary directly with empty list still returns kernel vocabulary
        const minimalVocab = composeVocabulary([]);
        assert.deepStrictEqual(minimalVocab.instructions, {});
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
