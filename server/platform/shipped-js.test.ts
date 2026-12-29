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
import { readShipped, servedNames } from "./shipped-js";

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
    "maps served names, strips sibling .ts lazily with cache invalidation, preserves plain JS, and respects shipped scope",
    () =>
      Effect.gen(function* () {
        const realFs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* realFs.realPath(
          yield* realFs.makeTempDirectoryScoped({ prefix: "leaf-shipped-js-" }),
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

        let tsReads = 0;
        const countingFs = FileSystem.make({
          ...realFs,
          readFile: (target) =>
            Effect.sync(() => {
              if (target.endsWith(".ts")) tsReads += 1;
            }).pipe(Effect.andThen(realFs.readFile(target))),
        });

        yield* Effect.gen(function* () {
          const keepsJs = pathService.join(root, "keeps.js");
          const keepsTs = pathService.join(root, "keeps.ts");

          // Real .js wins over sibling .ts.
          expect(
            textDecoder.decode(yield* readShipped(pathService.join(root, "both.js"))),
          ).toBe("export const fromRealJs = 2;\n");

          // .d.ts and missing files fail NotFound, and shipped:false never falls back to .ts.
          expect(
            Exit.isFailure(
              yield* Effect.exit(readShipped(pathService.join(root, "ambient.d.js"))),
            ),
          ).toBe(true);
          expect(
            Exit.isFailure(
              yield* Effect.exit(readShipped(keepsJs, { shipped: false })),
            ),
          ).toBe(true);

          // First read strips `.ts`; second hits cache without re-reading `.ts`; edit invalidates.
          const first = textDecoder.decode(yield* readShipped(keepsJs));
          expect(first).toContain("n * 2");
          expect(tsReads).toBe(1);
          expect(textDecoder.decode(yield* readShipped(keepsJs))).toBe(first);
          expect(tsReads).toBe(1);

          yield* realFs.writeFileString(
            keepsTs,
            "export const double = (n: number): number => n * 33;\n",
          );
          expect(textDecoder.decode(yield* readShipped(keepsJs))).toContain("n * 33");
          expect(tsReads).toBe(2);

          // Invalid TypeScript syntax fails with a typed PlatformError.
          expect(
            Exit.isFailure(
              yield* Effect.exit(readShipped(pathService.join(root, "broken.js"))),
            ),
          ).toBe(true);
        }).pipe(Effect.provideService(FileSystem.FileSystem, countingFs));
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

        const readRuntimeTs: Array<string> = [];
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
                    readRuntimeTs.push(target);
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
        // Replaced kernel modules (~400 files) are skipped; only unbundled classic scripts remain.
        expect(readRuntimeTs.length).toBeLessThan(20);
        expect(readRuntimeTs.some((p) => p.endsWith("/application.ts"))).toBe(false);

        const leafTs = pathService.join(tempRoot, "browser", "leaf.ts");
        const leafTsBefore = yield* fs.readFileString(leafTs);
        yield* fs.writeFileString(leafTs, `${leafTsBefore}\n// invalidate\n`);
        const invalidatedIdentity = yield* ServingRuntime.make(tempRoot).pipe(
          Effect.map((r) => r.identity),
          Effect.provide(redirectLayer),
        );
        expect(invalidatedIdentity).not.toBe(joinedRuntime.identity);
        yield* fs.writeFileString(leafTs, leafTsBefore);

        // LoadedCopyLayer snapshots raw `.ts` into memory; removing both trees
        // from disk still serves all shipped readers and ServingRuntime.
        const loadedLayer = LoadedCopyLayer.pipe(Layer.provide(redirectLayer));
        yield* Effect.gen(function* () {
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

          const runtime = yield* ServingRuntime.make();
          expect(runtime.source.has("/leaf.js")).toBe(true);
          expect(runtime.source.has("/runtime/widget-api.js")).toBe(true);
          expect(runtime.source.has("/runtime/lib/syntax-languages.js")).toBe(true);
        }).pipe(Effect.provide(loadedLayer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
