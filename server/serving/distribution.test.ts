/**
 * Contract tests for serving runtime selection, compiled kernel freshness and
 * fallback, runtime identity coverage over core stylesheets and bundled package
 * browser contributions, and the public kernel module import boundary.
 */
import { BunServices } from "@effect/platform-bun";
import { Bytes, Effect, FileSystem, Layer, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { describe, expect, it } from "vitest";
import { readLayerPackages } from "../source/layer";
import {
  checkPackageLayer,
  composeLayerFiles,
  readPackageBytes,
} from "../source/layer-sheets";
import { RevisionCache } from "../source/revisions";
import { pluginRoot } from "../storage/files";
import { type ServingResource, makeServingRuntime } from "./runtime";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const DistTestLayer = RevisionCache.layer.pipe(
  Layer.provideMerge(BunServices.layer),
);

const copyDirRecursive = (
  src: string,
  dest: string,
): Effect.Effect<
  void,
  unknown,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    yield* fs.makeDirectory(dest, { recursive: true });
    for (const entry of yield* fs.readDirectoryEntries(src)) {
      const from = pathService.join(src, entry.name);
      const to = pathService.join(dest, entry.name);
      if (entry.type === "Directory") {
        yield* copyDirRecursive(from, to);
      } else if (entry.type === "File") {
        yield* fs.writeFile(to, yield* fs.readFile(from));
      }
    }
  });

const bundleKernel = Effect.fn("distributionTest.bundleKernel")(function* (
  repoRoot: string,
  assetsDir: string,
  kernelDir: string,
) {
  const pathService = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const script = pathService.join(repoRoot, "build", "runtime-bundle.mjs");
  const handle = yield* spawner.spawn(
    ChildProcess.make("node", [script, assetsDir, kernelDir], {
      stdout: "pipe",
      stderr: "pipe",
    }),
  );
  const [stdout, stderr, status] = yield* Effect.all(
    [
      handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
      handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
      handle.exitStatus,
    ],
    { concurrency: "unbounded" },
  );
  const exitCode = status._tag === "Exited" ? Number(status.code) : -1;
  expect(exitCode, `runtime-bundle.mjs failed: ${stdout}\n${stderr}`).toBe(0);
});

const writeTreeFile = Effect.fn("distributionTest.writeTreeFile")(function* (
  filePath: string,
  content: string | Uint8Array,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* fs.makeDirectory(pathService.dirname(filePath), { recursive: true });
  if (typeof content === "string") {
    yield* fs.writeFileString(filePath, content);
  } else {
    yield* fs.writeFile(filePath, content);
  }
});

describe("server/serving/distribution", () => {
  it("serves the compiled kernel only while it matches the tree and protects runtime modules", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const repoRoot = yield* pluginRoot();
          const temp = yield* fs.realPath(
            yield* fs.makeTempDirectoryScoped({ prefix: "leaf-dist-kernel-" }),
          );

          const assets = pathService.join(temp, "browser");
          const kernel = pathService.join(temp, "dist", "kernel");
          const probes = pathService.join(temp, "server", "render", "render-probes");
          yield* copyDirRecursive(pathService.join(repoRoot, "browser"), assets);
          yield* copyDirRecursive(
            pathService.join(repoRoot, "server", "render", "render-probes"),
            probes,
          );
          yield* fs.makeDirectory(pathService.join(temp, "packages"), {
            recursive: true,
          });
          yield* bundleKernel(repoRoot, assets, kernel);

          // The layer a page selects holds none of the runtime entry (`/leaf.js`).
          const defaultLayerFiles = yield* composeLayerFiles(
            yield* readLayerPackages({ packages: [] }, temp),
          );
          expect(defaultLayerFiles.has("/leaf.js")).toBe(false);

          const runtime = yield* makeServingRuntime(temp);
          expect(runtime.usingKernel).toBe(true);
          const files = runtime.resources(new Map(), new Map());
          const kernelLeafBytes = yield* fs.readFile(pathService.join(kernel, "leaf.js"));
          expect(Bytes.Equivalence(files.get("/leaf.js")!.data, kernelLeafBytes)).toBe(
            true,
          );
          expect(files.has("/runtime/state/context.js")).toBe(false);
          expect(
            [...files.keys()].some((path) => path.startsWith("/runtime/bundle-")),
          ).toBe(true);
          expect(files.has("/vendor/effect-ui.js")).toBe(true);
          // The kernel holds kernel-registry facts as values, so it serves no copy.
          expect(files.has("/runtime/kernel-registry.json")).toBe(false);

          // A package adds runtime modules beside the runtime's own and may replace a
          // vendor module, but not a runtime module, whatever the layer holds.
          const own: ServingResource = {
            data: textEncoder.encode("export const own = 1;\n"),
            mime: "application/javascript",
          };
          const overlaid = runtime.resources(
            new Map<string, ServingResource>([
              ["/vendor/effect-ui.js", own],
              ["/runtime/helper.js", own],
              ["/runtime/records/media.js", own],
            ]),
            new Map(),
          );
          expect(overlaid.get("/vendor/effect-ui.js")).toBe(own);
          expect(overlaid.get("/runtime/helper.js")).toBe(own);
          expect(overlaid.get("/runtime/records/media.js")).not.toBe(own);
          expect(
            Bytes.Equivalence(overlaid.get("/leaf.js")!.data, kernelLeafBytes),
          ).toBe(true);

          // A JSON file the kernel never read leaves it current; the kernel registry it
          // compiled in does not, so an edit falls back to source modules.
          yield* writeTreeFile(
            pathService.join(assets, "vendor", "unread.json"),
            "{}\n",
          );
          expect((yield* makeServingRuntime(temp)).usingKernel).toBe(true);

          const registryPath = pathService.join(
            assets,
            "runtime",
            "kernel-registry.json",
          );
          const shippedRegistry = yield* fs.readFile(registryPath);
          const editedRegistry = new Uint8Array(shippedRegistry.byteLength + 1);
          editedRegistry.set(shippedRegistry);
          editedRegistry[shippedRegistry.byteLength] = 0x0a;
          yield* fs.writeFile(registryPath, editedRegistry);

          const sourceLeafBytes = yield* fs.readFile(pathService.join(assets, "leaf.js"));
          const afterRegEdit = yield* makeServingRuntime(temp);
          expect(afterRegEdit.usingKernel).toBe(false);
          const regFiles = afterRegEdit.resources(new Map(), new Map());
          expect(
            Bytes.Equivalence(regFiles.get("/leaf.js")!.data, sourceLeafBytes),
          ).toBe(true);
          expect(
            Bytes.Equivalence(
              regFiles.get("/runtime/kernel-registry.json")!.data,
              editedRegistry,
            ),
          ).toBe(true);
          yield* fs.writeFile(registryPath, shippedRegistry);

          // Editing a runtime JS module invalidates the kernel and moves identity.
          const contextPath = pathService.join(
            assets,
            "runtime",
            "state",
            "context.js",
          );
          const editedContext = `${yield* fs.readFileString(contextPath)}\n`;
          yield* fs.writeFileString(contextPath, editedContext);

          const stale = yield* makeServingRuntime(temp);
          expect(stale.usingKernel).toBe(false);
          const staleFiles = stale.resources(new Map(), new Map());
          expect(
            Bytes.Equivalence(staleFiles.get("/leaf.js")!.data, sourceLeafBytes),
          ).toBe(true);
          expect(
            Bytes.Equivalence(
              staleFiles.get("/runtime/state/context.js")!.data,
              textEncoder.encode(editedContext),
            ),
          ).toBe(true);
          expect(
            [...staleFiles.keys()].some((path) => path.startsWith("/runtime/bundle-")),
          ).toBe(false);
          expect(stale.identity).not.toBe(runtime.identity);

          // The runtime's sheets are read from their sources, so an edit to an
          // @import'd file reaches /runtime/chrome.css without a build.
          const importedPath = pathService.join(
            assets,
            "styles",
            "floating-panel.css",
          );
          yield* fs.writeFileString(
            importedPath,
            `${yield* fs.readFileString(importedPath)}.lf-edited { color: red; }\n`,
          );
          const chromeCss = textDecoder.decode(
            (yield* makeServingRuntime(temp))
              .resources(new Map(), new Map())
              .get("/runtime/chrome.css")!.data,
          );
          expect(chromeCss).toContain(".lf-edited");
          expect(chromeCss).not.toContain("@import");
        }),
      ).pipe(Effect.provide(DistTestLayer)),
    );
  });

  const CORE_SHEETS = [
    "styles/shadow-leading.css",
    "styles/control-face.css",
    "styles/shared.css",
    "layouts.css",
    "state.css",
  ] as const;

  for (const sheet of CORE_SHEETS) {
    it(`runtime identity changes when core stylesheet ${sheet} is edited`, async () => {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            const temp = yield* fs.realPath(
              yield* fs.makeTempDirectoryScoped({ prefix: "leaf-dist-sheet-" }),
            );
            const assets = pathService.join(temp, "browser");
            yield* writeTreeFile(
              pathService.join(temp, "server", "render", "render-probes", "layout.js"),
              "export const probe = 1;\n",
            );
            yield* writeTreeFile(
              pathService.join(assets, "base.css"),
              ":root { color: black; }\n",
            );
            yield* writeTreeFile(
              pathService.join(assets, "shadow.css"),
              '@import "./styles/shared.css";\n',
            );
            for (const name of CORE_SHEETS) {
              yield* writeTreeFile(
                pathService.join(assets, name),
                ".before { color: black; }\n",
              );
            }

            const before = (yield* makeServingRuntime(temp)).identity;
            yield* writeTreeFile(
              pathService.join(assets, sheet),
              ".after { color: red; }\n",
            );
            const after = (yield* makeServingRuntime(temp)).identity;
            expect(after).not.toBe(before);
          }),
        ).pipe(Effect.provide(DistTestLayer)),
      );
    });
  }

  it("runtime identity follows package browser contributions and ignores probes, scripts, README, and instructions", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const temp = yield* fs.realPath(
            yield* fs.makeTempDirectoryScoped({ prefix: "leaf-dist-pkg-" }),
          );

          const probePath = pathService.join(
            temp,
            "server",
            "render",
            "render-probes",
            "layout.js",
          );
          yield* writeTreeFile(probePath, "export const probe = 1;\n");
          yield* fs.makeDirectory(pathService.join(temp, "browser"), {
            recursive: true,
          });

          const pkg = pathService.join(temp, "packages", "sample");
          for (const dir of [
            "styles",
            "widgets",
            "vendor",
            "scripts",
            "instructions",
          ]) {
            yield* fs.makeDirectory(pathService.join(pkg, dir), { recursive: true });
          }

          const sheet = pathService.join(pkg, "styles", "widget.css");
          const widget = pathService.join(pkg, "widgets", "lf-sample.js");
          const registry = pathService.join(pkg, "registry.json");
          const helper = pathService.join(pkg, "widgets", "helper.js");
          const asset = pathService.join(pkg, "vendor", "data.json");

          yield* writeTreeFile(
            pathService.join(pkg, "defaults.css"),
            '@import "./styles/widget.css";\n',
          );
          yield* writeTreeFile(sheet, "lf-sample { color: black; }\n");
          yield* writeTreeFile(widget, "export const value = 1;\n");
          yield* writeTreeFile(registry, "{}\n");
          yield* writeTreeFile(helper, "export const value = 1;\n");
          yield* writeTreeFile(asset, "{}\n");

          const before = (yield* makeServingRuntime(temp)).identity;

          // Editing a render probe does not change the browser's runtime identity.
          yield* writeTreeFile(probePath, "export const probe = 2;\n");
          expect((yield* makeServingRuntime(temp)).identity).toBe(before);

          // Package Python tools, compiled bytecode, README, and author instructions do
          // not run in an open page and must not change runtime identity.
          yield* writeTreeFile(
            pathService.join(pkg, "scripts", "tool.py"),
            "value = 1\n",
          );
          yield* writeTreeFile(
            pathService.join(pkg, "scripts", "__pycache__", "tool.cpython-313.pyc"),
            new Uint8Array([0, 1, 2, 3]),
          );
          yield* writeTreeFile(
            pathService.join(pkg, "README.md"),
            "Package development notes.\n",
          );
          yield* writeTreeFile(
            pathService.join(pkg, "instructions", "author.md"),
            "Authoring guidance.\n",
          );
          expect((yield* makeServingRuntime(temp)).identity).toBe(before);

          // An @import'd stylesheet or any browser contribution moves runtime identity.
          yield* writeTreeFile(sheet, "lf-sample { color: red; }\n");
          let restyled = (yield* makeServingRuntime(temp)).identity;
          expect(restyled).not.toBe(before);

          for (const contribution of [widget, registry, helper, asset]) {
            const current = yield* fs.readFile(contribution);
            const next = new Uint8Array(current.byteLength + 1);
            next.set(current);
            next[current.byteLength] = 0x0a;
            yield* fs.writeFile(contribution, next);
            const changed = (yield* makeServingRuntime(temp)).identity;
            expect(changed, contribution).not.toBe(restyled);
            restyled = changed;
          }
        }),
      ).pipe(Effect.provide(DistTestLayer)),
    );
  });

  for (const directory of ["widgets", "vendor"] as const) {
    for (const suffix of [".js", ".mjs"] as const) {
      it(`refuses private /runtime/ imports in package ${directory}/helper${suffix}`, async () => {
        await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const fs = yield* FileSystem.FileSystem;
              const pathService = yield* Path.Path;
              const temp = yield* fs.realPath(
                yield* fs.makeTempDirectoryScoped({ prefix: "leaf-dist-priv-" }),
              );
              const custom = pathService.join(temp, "custom");
              yield* writeTreeFile(
                pathService.join(custom, directory, `helper${suffix}`),
                'export { runtime } from "/runtime/state/context.js";\n',
              );
              const pkg = yield* readPackageBytes(custom);
              const failure = yield* checkPackageLayer(pkg).pipe(Effect.flip);
              expect(failure._tag).toBe("RefusedError");
              expect(failure.message).toContain("imports private kernel module");
            }),
          ).pipe(Effect.provide(BunServices.layer)),
        );
      });
    }
  }
});
