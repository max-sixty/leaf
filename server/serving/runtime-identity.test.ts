import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, FileSystem, Layer, Path } from "effect";
import { RevisionCache } from "../source/revisions";
import { pluginRoot } from "../storage/files";
import { ServingRuntime } from "./runtime";

/** The identity of this tree with `edited` holding one more byte. */
const identity = Effect.fnUntraced(function* (edited?: string) {
  const fs = yield* FileSystem.FileSystem;
  const target = edited && (yield* Path.Path).join(yield* pluginRoot(), edited);
  let sawTarget = false;
  const result = yield* ServingRuntime.use((runtime) =>
    Effect.succeed(runtime.identity),
  ).pipe(
    Effect.provide(ServingRuntime.layer),
    Effect.provideService(
      FileSystem.FileSystem,
      FileSystem.make({
        ...fs,
        readFile: (path) =>
          Effect.map(fs.readFile(path), (data) => {
            if (path !== target) return data;
            sawTarget = true;
            return new Uint8Array([...data, 10]);
          }),
      }),
    ),
  );
  if (target !== undefined) expect(sawTarget, `${edited} must be read`).toBe(true);
  return result;
});

it.effect(
  "a page's own package changes its layer's identity, except by its instructions",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const page = yield* fs.makeTempDirectoryScoped();
      const kit = pathService.join(page, "kit");
      yield* fs.makeDirectory(pathService.join(kit, "instructions"), {
        recursive: true,
      });
      yield* fs.writeFileString(
        pathService.join(kit, "theme.css"),
        "p { color: red; }\n",
      );
      const layer = ServingRuntime.use((r) => r.layerMetadata(page, ["./kit"]));
      const before = yield* layer;
      yield* fs.writeFileString(
        pathService.join(kit, "instructions/author.md"),
        "Use it.\n",
      );
      expect(yield* layer).toEqual(before);
      yield* fs.writeFileString(
        pathService.join(kit, "theme.css"),
        "p { color: blue; }\n",
      );
      expect(yield* layer).not.toEqual(before);
    }).pipe(
      Effect.provide(Layer.provideMerge(ServingRuntime.layer, BunServices.layer)),
    ),
);

describe("ServingRuntime.identity", () => {
  it.effect.each([
    "browser/base.css",
    "browser/layouts.css",
    "browser/styles/tokens.css",
    "browser/styles/components/element-marks.css",
    "browser/styles/components/controls.css",
    "packages/default/styles/chip.css",
    "packages/default/registry.json",
    "packages/default/widgets/lf-options.js",
    "packages/ui/vendor/ui-faces.css",
  ])("follows %s, which an open page runs", (path) =>
    Effect.gen(function* () {
      expect(yield* identity(path)).not.toBe(yield* identity());
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.effect.each([
    "packages/ui/instructions/author.md",
    "server/render/render-probes/layout.js",
  ])("ignores %s, which no open page runs", (path) =>
    Effect.gen(function* () {
      expect(yield* identity(path)).toBe(yield* identity());
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.effect("carries no TypeScript source in ServingRuntime.source", () =>
    ServingRuntime.use((runtime) =>
      Effect.sync(() => {
        expect([...runtime.source.keys()].filter((p) => p.endsWith(".ts"))).toEqual([]);
      }),
    ).pipe(Effect.provide(Layer.provideMerge(ServingRuntime.layer, BunServices.layer))),
  );

  it.effect("concurrent cold vocabulary lookups compose the page's layer once", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const page = yield* fs.makeTempDirectoryScoped();
      const kit = pathService.join(page, "kit");
      yield* fs.makeDirectory(kit);
      const regPath = pathService.join(kit, "registry.json");
      yield* fs.writeFileString(regPath, "{}");

      let regReads = 0;
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const countingFs = FileSystem.make({
        ...fs,
        readFile: (path) =>
          path === regPath
            ? Effect.gen(function* () {
                regReads += 1;
                yield* Deferred.succeed(entered, undefined);
                yield* Deferred.await(release);
                return yield* fs.readFile(path);
              })
            : fs.readFile(path),
      });

      const artifact = {
        digest: "sha256:0000000000000000",
        html: new TextEncoder().encode("<p>Hi</p>"),
        packages: ["./kit"],
        hasLayerPackages: true,
        manifestBytes: new Uint8Array(0),
        resources: new Map(),
      };
      const results = yield* RevisionCache.use((cache) =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            Effect.all(
              Array.from({ length: 8 }, () => cache.vocabulary(artifact, page)),
              { concurrency: "unbounded" },
            ),
          );
          yield* Deferred.await(entered);
          yield* Deferred.succeed(release, undefined);
          return yield* Fiber.join(fiber);
        }),
      ).pipe(
        Effect.provide(RevisionCache.layer),
        Effect.provideService(FileSystem.FileSystem, countingFs),
      );

      expect(regReads).toBe(1);
      expect(results).toHaveLength(8);
      for (const vocab of results) expect(vocab).toBe(results[0]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
