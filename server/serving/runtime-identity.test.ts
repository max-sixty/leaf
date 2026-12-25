import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path } from "effect";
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
});
