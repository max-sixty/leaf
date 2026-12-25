/**
 * ServingRuntime identity & package browser-file hashing tests.
 *
 * Covers core stylesheet `@import` tracking (so CSS-only restarts move
 * `ServingRuntime.identity`), bundled and non-shipped package browser assets vs
 * non-browser files (`instructions/`, `README.md`, `scripts/`, render probes).
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Path } from "effect";
import { describe, expect, it } from "vitest";
import { ServingRuntime } from "./runtime";

const writeTreeFile = Effect.fnUntraced(function* (
  root: string,
  relPath: string,
  content: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fullPath = pathService.join(root, relPath);
  yield* fs.makeDirectory(pathService.dirname(fullPath), { recursive: true });
  yield* fs.writeFileString(fullPath, content);
});

const loadRuntime = (rootDir: string) =>
  ServingRuntime.use((runtime) => Effect.succeed(runtime)).pipe(
    Effect.provide(ServingRuntime.layerFor(rootDir)),
  );

describe("server/serving/runtime identity", () => {
  it("moves when any composed or @import'd core stylesheet changes", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const rootDir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-runtime-sheets-",
          });

          const sheets = [
            "styles/tokens.css",
            "styles/shared.css",
            "styles/components/element-marks.css",
            "styles/shadow-leading.css",
            "styles/control-face.css",
            "layouts.css",
            "state.css",
          ] as const;

          yield* writeTreeFile(
            rootDir,
            "server/render/render-probes/layout.js",
            "export const probe = 1;\n",
          );
          yield* writeTreeFile(
            rootDir,
            "browser/base.css",
            '@import "./styles/tokens.css";\n:root { color: black; }\n',
          );
          yield* writeTreeFile(
            rootDir,
            "browser/shadow.css",
            '@import "./styles/shared.css";\n',
          );
          for (const sheet of sheets) {
            const content =
              sheet === "styles/shared.css"
                ? '@import "./components/element-marks.css";\n.before { color: black; }\n'
                : ".before { color: black; }\n";
            yield* writeTreeFile(rootDir, `browser/${sheet}`, content);
          }

          let previous = (yield* loadRuntime(rootDir)).identity;
          for (const sheet of sheets) {
            const updated =
              sheet === "styles/shared.css"
                ? '@import "./components/element-marks.css";\n.after { color: red; }\n'
                : ".after { color: red; }\n";
            yield* writeTreeFile(rootDir, `browser/${sheet}`, updated);
            const next = (yield* loadRuntime(rootDir)).identity;
            expect(next, `editing browser/${sheet} must move identity`).not.toBe(
              previous,
            );
            previous = next;
          }
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("tracks bundled package browser assets and ignores instructions, scripts, README, and probes", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const rootDir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-runtime-pkgs-",
          });

          yield* writeTreeFile(
            rootDir,
            "server/render/render-probes/layout.js",
            "export const probe = 1;\n",
          );
          yield* writeTreeFile(rootDir, "browser/base.css", ":root { color: black; }\n");
          yield* writeTreeFile(
            rootDir,
            "packages/sample/defaults.css",
            '@import "./styles/widget.css";\n',
          );
          yield* writeTreeFile(
            rootDir,
            "packages/sample/styles/widget.css",
            "lf-sample { color: black; }\n",
          );
          yield* writeTreeFile(
            rootDir,
            "packages/sample/widgets/lf-sample.js",
            "export const value = 1;\n",
          );
          yield* writeTreeFile(
            rootDir,
            "packages/sample/widgets/helper.js",
            "export const value = 1;\n",
          );
          yield* writeTreeFile(rootDir, "packages/sample/registry.json", "{}\n");
          yield* writeTreeFile(rootDir, "packages/sample/vendor/data.json", "{}\n");

          const initial = yield* loadRuntime(rootDir);
          const before = initial.identity;

          // Non-browser edits must leave ServingRuntime.identity unchanged.
          yield* writeTreeFile(
            rootDir,
            "server/render/render-probes/layout.js",
            "export const probe = 2;\n",
          );
          const afterProbe = yield* loadRuntime(rootDir);
          expect(afterProbe.identity).toBe(before);
          expect(
            new TextDecoder().decode(afterProbe.probes.get("/probes/layout.js")),
          ).toContain("probe = 2");

          yield* writeTreeFile(
            rootDir,
            "packages/sample/scripts/tool.py",
            "value = 1\n",
          );
          yield* writeTreeFile(
            rootDir,
            "packages/sample/scripts/__pycache__/tool.pyc",
            "compiled",
          );
          yield* writeTreeFile(
            rootDir,
            "packages/sample/README.md",
            "Package development notes.\n",
          );
          yield* writeTreeFile(
            rootDir,
            "packages/sample/instructions/author.md",
            "Authoring guidance.\n",
          );
          expect((yield* loadRuntime(rootDir)).identity).toBe(before);

          // Non-shipped layerMetadata also ignores instructions/ edits.
          const layerBefore = (
            yield* initial.layerMetadata(rootDir, ["./packages/sample"])
          ).identity;
          yield* writeTreeFile(
            rootDir,
            "packages/sample/instructions/author.md",
            "Updated authoring guidance.\n",
          );
          expect((yield* loadRuntime(rootDir)).identity).toBe(before);
          expect(
            (yield* initial.layerMetadata(rootDir, ["./packages/sample"])).identity,
          ).toBe(layerBefore);

          // Every browser contribution moves ServingRuntime.identity (and layerMetadata for CSS).
          const browserAssets = [
            "packages/sample/styles/widget.css",
            "packages/sample/widgets/lf-sample.js",
            "packages/sample/registry.json",
            "packages/sample/widgets/helper.js",
            "packages/sample/vendor/data.json",
          ] as const;

          let current = before;
          for (const rel of browserAssets) {
            const extra = rel.endsWith(".css")
              ? "lf-sample { color: red; }\n"
              : rel.endsWith(".json")
                ? "{}\n\n"
                : "export const value = 2;\n";
            yield* writeTreeFile(rootDir, rel, extra);
            const next = (yield* loadRuntime(rootDir)).identity;
            expect(next, `editing ${rel} must move identity`).not.toBe(current);
            current = next;
          }

          expect(
            (yield* initial.layerMetadata(rootDir, ["./packages/sample"])).identity,
          ).not.toBe(layerBefore);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
