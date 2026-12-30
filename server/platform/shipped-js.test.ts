/**
 * Shipped TypeScript module helpers (`servedNames`, `readShipped`) and
 * end-to-end verification across `LoadedCopyLayer`, `readShippedBrowserFacts`,
 * `readLayerPackages`, `composeLayerFiles`, `readPublicModules`, and
 * `ServingRuntime` on a `.ts`-only copy of Leaf.
 */
import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Layer, Path } from "effect";
import { readShippedBrowserFacts } from "../pages/packages";
import { ServingRuntime } from "../serving/runtime";
import { readLayerPackages, readPackage } from "../source/layer";
import { composeLayerFiles, readPublicModules } from "../source/layer-sheets";
import { LoadedCopyLayer } from "../storage/loaded-copy";
import { pluginRoot } from "./plugin-root";
import { readRenderProbe } from "./render-host";
import { readShipped } from "./shipped-js";
import { servedNames } from "./ts-names";

const textDecoder = new TextDecoder();

const writeTree = Effect.fnUntraced(function* (
  root: string,
  files: Readonly<Record<string, string>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  for (const [rel, text] of Object.entries(files)) {
    const full = pathService.join(root, rel);
    yield* fs.makeDirectory(pathService.dirname(full), { recursive: true });
    yield* fs.writeFileString(full, text);
  }
});

/** Redirect `pluginRoot()` to `virtualRoot` for in-process end-to-end tests. */
const redirectPluginRoot = (realRoot: string, virtualRoot: string) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (fs) =>
      FileSystem.make({
        ...fs,
        realPath: (target) =>
          Effect.map(fs.realPath(target), (resolved) =>
            resolved === realRoot ? virtualRoot : resolved,
          ),
      }),
    ),
  );

describe("platform/shipped-js", () => {
  it.live(
    "maps served names, strips sibling .ts lazily with source-text caching, and preserves plain JS",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-shipped-js-" }),
        );

        expect(
          servedNames([
            "ambient.d.ts",
            "both.js",
            "both.ts",
            "keeps.ts",
            "syntax-languages.js",
            "base.css",
          ]).sort(),
        ).toEqual(["base.css", "both.js", "keeps.js", "syntax-languages.js"]);

        yield* writeTree(root, {
          "keeps.ts": "export const double = (n: number): number => n * 2;\n",
          "both.ts": "export const fromTs: number = 1;\n",
          "both.js": "export const fromRealJs = 2;\n",
          "ambient.d.ts": "export declare const ambient: string;\n",
          "broken.ts": "export const = ;",
        });

        const keepsJs = pathService.join(root, "keeps.js");
        const keepsTs = pathService.join(root, "keeps.ts");

        // Real .js wins over sibling .ts.
        expect(
          textDecoder.decode(yield* readShipped(pathService.join(root, "both.js"))),
        ).toBe("export const fromRealJs = 2;\n");

        // .d.ts and missing files fail NotFound.
        expect(
          Exit.isFailure(
            yield* Effect.exit(readShipped(pathService.join(root, "ambient.d.js"))),
          ),
        ).toBe(true);

        // Identical source hits the stripped-bytes cache; an edit strips afresh.
        const first = yield* readShipped(keepsJs);
        expect(textDecoder.decode(first)).toContain("n * 2");
        expect(yield* readShipped(keepsJs)).toBe(first);

        yield* fs.writeFileString(
          keepsTs,
          "export const double = (n: number): number => n * 33;\n",
        );
        expect(textDecoder.decode(yield* readShipped(keepsJs))).toContain("n * 33");

        // Invalid TypeScript syntax fails with a typed PlatformError.
        expect(
          Exit.isFailure(
            yield* Effect.exit(readShipped(pathService.join(root, "broken.js"))),
          ),
        ).toBe(true);

        // Classic-script render probes strip cleanly to executable JS and cache by source.
        const driver = readRenderProbe("driver.ts");
        expect(driver).toContain("__leafRenderDriver");
        expect(driver).not.toContain("LoadingState");
        expect(() => new Function(driver)).not.toThrow();
        expect(readRenderProbe("driver.ts")).toBe(driver);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "serves a .ts-only copy of Leaf across shipped readers, skips kernel stripping when dist/kernel is current, isolates user packages, and runs from LoadedCopyLayer after disk removal",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const realRoot = yield* pluginRoot();
        const tempRoot = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ts-only-copy-" }),
        );

        yield* fs.copy(
          pathService.join(realRoot, "browser"),
          pathService.join(tempRoot, "browser"),
        );
        yield* fs.copy(
          pathService.join(realRoot, "packages"),
          pathService.join(tempRoot, "packages"),
        );
        yield* fs.makeDirectory(pathService.join(tempRoot, "server", "render"), {
          recursive: true,
        });
        yield* fs.copy(
          pathService.join(realRoot, "server", "render", "render-probes"),
          pathService.join(tempRoot, "server", "render", "render-probes"),
        );

        // Delete every compiled `.js` with a sibling `.ts`, leaving `.ts` sources
        // plus plain-JS modules (`syntax-languages.js`, `vendor/*.js`).
        for (const tree of ["browser", "packages"]) {
          const base = pathService.join(tempRoot, tree);
          for (const rel of yield* fs.glob("**/*.js", { root: base })) {
            const jsPath = pathService.join(base, rel);
            if (yield* fs.exists(`${jsPath.slice(0, -3)}.ts`)) {
              yield* fs.remove(jsPath);
            }
          }
        }
        expect(yield* fs.exists(pathService.join(tempRoot, "browser", "leaf.js"))).toBe(
          false,
        );

        // User packages outside Leaf's shipped trees must still ignore `.ts` files.
        const userPkg = pathService.join(tempRoot, "user-kit");
        yield* writeTree(userPkg, {
          "registry.json": "{}\n",
          "widgets/lf-user.ts": "export const x: number = 1;\n",
        });

        const redirectLayer = redirectPluginRoot(realRoot, tempRoot);

        yield* Effect.gen(function* () {
          const userSnapshot = yield* readPackage(userPkg);
          expect(userSnapshot.files).toEqual(["registry.json"]);

          const browserFacts = yield* readShippedBrowserFacts();
          expect(browserFacts.runtimeProperties.names.size).toBeGreaterThan(0);
          expect(browserFacts.shippedMotionVars.size).toBeGreaterThan(0);
          expect(browserFacts.layoutClasses.length).toBeGreaterThan(0);

          const publicModules = yield* readPublicModules();
          expect(publicModules.has("/runtime/widget-api.js")).toBe(true);
          expect(publicModules.has("/runtime/lib/syntax-languages.js")).toBe(true);

          const packages = yield* readLayerPackages(
            { packages: ["reading"] },
            tempRoot,
          );
          const layerFiles = yield* composeLayerFiles(packages);
          expect(layerFiles.has("/theme.css")).toBe(true);
          expect(layerFiles.has("/widgets/lf-options.js")).toBe(true);
          expect([...layerFiles.keys()].filter((p) => p.endsWith(".ts"))).toEqual([]);

          const runtime = yield* ServingRuntime.make(tempRoot);
          expect([...runtime.source.keys()].filter((p) => p.endsWith(".ts"))).toEqual(
            [],
          );
          expect(runtime.source.has("/leaf.js")).toBe(true);
          expect(runtime.source.has("/runtime/widget-api.js")).toBe(true);
          expect(runtime.source.has("/runtime/lib/syntax-languages.js")).toBe(true);
        }).pipe(Effect.provide(redirectLayer));

        // Join the `.ts`-only browser/ tree with join-runtime.ts, prove
        // ServingRuntime selects dist/kernel and skips stripping replaced `.ts`
        // modules, and verify a `.ts` edit invalidates the kernel.
        const joined = Bun.spawnSync(
          [
            process.execPath,
            pathService.join(realRoot, "server", "platform", "join-runtime.ts"),
          ],
          {
            cwd: pathService.join(tempRoot, "browser"),
            stdout: "pipe",
            stderr: "pipe",
          },
        );
        expect(joined.exitCode, textDecoder.decode(joined.stderr)).toBe(0);

        const runtimeTsReadCounts = new Map<string, number>();
        const countingRedirect = Layer.effect(
          FileSystem.FileSystem,
          Effect.map(FileSystem.FileSystem, (inner) =>
            FileSystem.make({
              ...inner,
              readFile: (target) =>
                Effect.sync(() => {
                  if (
                    target.startsWith(
                      pathService.join(tempRoot, "browser", "runtime"),
                    ) &&
                    target.endsWith(".ts")
                  ) {
                    runtimeTsReadCounts.set(
                      target,
                      (runtimeTsReadCounts.get(target) ?? 0) + 1,
                    );
                  }
                }).pipe(Effect.andThen(inner.readFile(target))),
            }),
          ),
        ).pipe(Layer.provide(redirectLayer));

        const joinedRuntime = yield* ServingRuntime.make(tempRoot).pipe(
          Effect.provide(countingRedirect),
        );
        const joinedResources = joinedRuntime.resources(
          new Map(),
          new Uint8Array(),
          new Map(),
        );
        expect(
          [...joinedResources.keys()].some((k) => k.startsWith("/runtime/bundle-")),
        ).toBe(true);
        // Replaced kernel modules (~400 files) are read once for raw hashing and
        // never read a second time for stripping; only unbundled classic scripts
        // are read twice (once to hash, once to strip into `source`).
        const strippedRuntimeTs = [...runtimeTsReadCounts.entries()].filter(
          ([, count]) => count > 1,
        );
        expect(strippedRuntimeTs.length).toBeLessThan(20);
        expect(strippedRuntimeTs.some(([p]) => p.endsWith("/application.ts"))).toBe(
          false,
        );
        expect(joinedRuntime.source.has("/leaf.js")).toBe(false);

        const leafTs = pathService.join(tempRoot, "browser", "leaf.ts");
        const leafTsBefore = yield* fs.readFileString(leafTs);
        yield* fs.writeFileString(leafTs, `${leafTsBefore}\n// invalidate\n`);
        const invalidatedIdentity = yield* ServingRuntime.make(tempRoot).pipe(
          Effect.map((r) => r.identity),
          Effect.provide(redirectLayer),
        );
        expect(invalidatedIdentity).not.toBe(joinedRuntime.identity);
        yield* fs.writeFileString(leafTs, leafTsBefore);

        // Prepare a replacement v2 copy before LoadedCopyLayer snapshots v1, so
        // we can test both deletion and replacement on disk after startup.
        const v2Browser = pathService.join(tempRoot, "browser-v2");
        yield* fs.copy(pathService.join(tempRoot, "browser"), v2Browser);
        const v2LeafTs = pathService.join(v2Browser, "leaf.ts");
        yield* fs.writeFileString(
          v2LeafTs,
          `${yield* fs.readFileString(v2LeafTs)}\nexport const replacedV2 = true;\n`,
        );

        // LoadedCopyLayer snapshots raw v1 `.ts` into memory.
        const loadedLayer = LoadedCopyLayer.pipe(Layer.provide(redirectLayer));
        yield* Effect.gen(function* () {
          // 1. Copy removed from disk (leaving dist/kernel): hashKernelInputsFromFs
          // hashes the held in-memory copy, so v1's compiled kernel is STILL picked
          // without falling back to stripping all ~400 kernel `.ts` modules.
          yield* fs.remove(pathService.join(tempRoot, "browser"), { recursive: true });
          yield* fs.remove(pathService.join(tempRoot, "packages"), { recursive: true });

          const browserFacts = yield* readShippedBrowserFacts();
          expect(browserFacts.runtimeProperties.names.size).toBeGreaterThan(0);

          const packages = yield* readLayerPackages(
            { packages: ["reading"] },
            tempRoot,
          );
          const layerFiles = yield* composeLayerFiles(packages);
          expect(layerFiles.has("/widgets/lf-options.js")).toBe(true);
          expect([...layerFiles.keys()].filter((p) => p.endsWith(".ts"))).toEqual([]);

          const heldKernelRuntime = yield* ServingRuntime.make();
          const heldResources = heldKernelRuntime.resources(
            new Map(),
            new Uint8Array(),
            new Map(),
          );
          expect(
            [...heldResources.keys()].some((k) => k.startsWith("/runtime/bundle-")),
          ).toBe(true);
          expect(heldKernelRuntime.source.has("/leaf.js")).toBe(false);

          // 2. Copy replaced on disk with v2 + its own newly joined dist/kernel:
          // ServingRuntime must judge against LoadedCopyLayer's held v1 copy, reject
          // v2's kernel instead of mixing runtimes, and serve held v1 `/leaf.js`.
          yield* fs.rename(v2Browser, pathService.join(tempRoot, "browser"));
          yield* fs.remove(pathService.join(tempRoot, "dist", "kernel"), {
            recursive: true,
          });
          const joinedV2 = Bun.spawnSync(
            [
              process.execPath,
              pathService.join(realRoot, "server", "platform", "join-runtime.ts"),
            ],
            {
              cwd: pathService.join(tempRoot, "browser"),
              stdout: "pipe",
              stderr: "pipe",
            },
          );
          expect(joinedV2.exitCode, textDecoder.decode(joinedV2.stderr)).toBe(0);

          const mixedCheckRuntime = yield* ServingRuntime.make();
          const mixedResources = mixedCheckRuntime.resources(
            new Map(),
            new Uint8Array(),
            new Map(),
          );
          expect(
            [...mixedResources.keys()].some((k) => k.startsWith("/runtime/bundle-")),
          ).toBe(false);
          expect(mixedCheckRuntime.source.has("/leaf.js")).toBe(true);
          expect(
            textDecoder.decode(mixedCheckRuntime.source.get("/leaf.js")!.data),
          ).not.toContain("replacedV2");
        }).pipe(Effect.provide(loadedLayer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
