/** Kernel selection and runtime/layer identity contracts. */
import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { readShipped } from "../platform/shipped-js";
import { readLayerPackages } from "../source/layer";
import { composeLayerFiles } from "../source/layer-sheets";
import { pluginRoot } from "../storage/files";
import { ServingRuntime, type ServingResource } from "./runtime";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const EMPTY_REGISTRY = new Uint8Array(0);

const bundleKernel = Effect.fnUntraced(function* (repoRoot: string, assetsDir: string) {
  const pathService = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const script = pathService.join(repoRoot, "server/platform/join-runtime.ts");
  const code = yield* spawner.exitCode(
    ChildProcess.make("bun", [script], {
      cwd: assetsDir,
      stdout: "inherit",
      stderr: "inherit",
    }),
  );
  expect(code).toBe(0);
});

const writeTreeFile = Effect.fnUntraced(function* (filePath: string, content: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* fs.makeDirectory(pathService.dirname(filePath), { recursive: true });
  yield* fs.writeFileString(filePath, content);
});

describe("server/serving/distribution", () => {
  it.live(
    "serves the compiled kernel only while it matches the tree and protects runtime modules",
    () =>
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
        yield* fs.copy(pathService.join(repoRoot, "browser"), assets);
        yield* fs.makeDirectory(pathService.dirname(probes), { recursive: true });
        yield* fs.copy(
          pathService.join(repoRoot, "server", "render", "render-probes"),
          probes,
        );
        yield* fs.makeDirectory(pathService.join(temp, "packages"), {
          recursive: true,
        });
        yield* bundleKernel(repoRoot, assets);

        const defaultLayerFiles = yield* composeLayerFiles(
          yield* readLayerPackages({ packages: [] }, temp),
        );
        expect(defaultLayerFiles.has("/leaf.js")).toBe(false);

        const runtime = yield* ServingRuntime.make(temp);
        const files = runtime.resources(new Map(), EMPTY_REGISTRY, new Map());
        const kernelLeafText = yield* fs.readFileString(
          pathService.join(kernel, "leaf.js"),
        );
        expect(textDecoder.decode(files.get("/leaf.js")!.data)).toBe(kernelLeafText);
        expect(files.has("/runtime/state/context.js")).toBe(false);
        expect(
          [...files.keys()].some((path) => path.startsWith("/runtime/bundle-")),
        ).toBe(true);
        expect(files.has("/vendor/effect-ui.js")).toBe(true);
        expect(files.has("/runtime/kernel-registry.json")).toBe(false);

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
          EMPTY_REGISTRY,
          new Map(),
        );
        expect(overlaid.get("/vendor/effect-ui.js")).toBe(own);
        expect(overlaid.get("/runtime/helper.js")).toBe(own);
        expect(overlaid.get("/runtime/records/media.js")).not.toBe(own);
        expect(textDecoder.decode(overlaid.get("/leaf.js")!.data)).toBe(kernelLeafText);

        // Unread JSON leaves kernel current; editing kernel-registry.json invalidates it.
        yield* writeTreeFile(pathService.join(assets, "vendor", "unread.json"), "{}\n");
        const afterUnread = (yield* ServingRuntime.make(temp)).resources(
          new Map(),
          EMPTY_REGISTRY,
          new Map(),
        );
        expect(textDecoder.decode(afterUnread.get("/leaf.js")!.data)).toBe(
          kernelLeafText,
        );

        const registryPath = pathService.join(
          assets,
          "runtime",
          "kernel-registry.json",
        );
        const shippedRegistry = yield* fs.readFileString(registryPath);
        const editedRegistry = `${shippedRegistry}\n`;
        yield* fs.writeFileString(registryPath, editedRegistry);

        const sourceLeafText = textDecoder.decode(
          yield* readShipped(pathService.join(assets, "leaf.js")),
        );
        const regFiles = (yield* ServingRuntime.make(temp)).resources(
          new Map(),
          EMPTY_REGISTRY,
          new Map(),
        );
        expect(textDecoder.decode(regFiles.get("/leaf.js")!.data)).toBe(sourceLeafText);
        expect(
          textDecoder.decode(regFiles.get("/runtime/kernel-registry.json")!.data),
        ).toBe(editedRegistry);
        yield* fs.writeFileString(registryPath, shippedRegistry);

        // Editing a runtime module invalidates the kernel and moves identity.
        const contextPath = pathService.join(assets, "runtime", "state", "context.ts");
        const editedContext = `${yield* fs.readFileString(contextPath)}\nexport const editedContextMarker = 1;\n`;
        yield* fs.writeFileString(contextPath, editedContext);

        const stale = yield* ServingRuntime.make(temp);
        const staleFiles = stale.resources(new Map(), EMPTY_REGISTRY, new Map());
        expect(textDecoder.decode(staleFiles.get("/leaf.js")!.data)).toBe(
          sourceLeafText,
        );
        expect(
          textDecoder.decode(staleFiles.get("/runtime/state/context.js")!.data),
        ).toContain("editedContextMarker");
        expect(
          [...staleFiles.keys()].some((path) => path.startsWith("/runtime/bundle-")),
        ).toBe(false);
        expect(stale.identity).not.toBe(runtime.identity);

        // Imported runtime stylesheets are expanded live from source.
        const importedPath = pathService.join(assets, "styles", "floating-panel.css");
        yield* fs.writeFileString(
          importedPath,
          `${yield* fs.readFileString(importedPath)}.lf-edited { color: red; }\n`,
        );
        const chromeCss = textDecoder.decode(
          (yield* ServingRuntime.make(temp))
            .resources(new Map(), EMPTY_REGISTRY, new Map())
            .get("/runtime/chrome.css")!.data,
        );
        expect(chromeCss).toContain(".lf-edited");
        expect(chromeCss).not.toContain("@import");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  const CORE_SHEETS = [
    "styles/shadow-leading.css",
    "styles/control-face.css",
    "styles/shared.css",
    "layouts.css",
    "state.css",
  ] as const;

  for (const sheet of CORE_SHEETS) {
    it.live(`runtime identity changes when core stylesheet ${sheet} is edited`, () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const temp = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-dist-sheet-" }),
        );
        const assets = pathService.join(temp, "browser");
        yield* writeTreeFile(
          pathService.join(temp, "server", "render", "render-probes", "layout.ts"),
          "export const probe: number = 1;\n",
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

        const before = (yield* ServingRuntime.make(temp)).identity;
        yield* writeTreeFile(
          pathService.join(assets, sheet),
          ".after { color: red; }\n",
        );
        expect((yield* ServingRuntime.make(temp)).identity).not.toBe(before);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    );
  }

  it.live(
    "runtime and layer identities follow browser contributions and ignore probes, scripts, README, and instructions",
    () =>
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
          "layout.ts",
        );
        yield* writeTreeFile(probePath, "export const probe: number = 1;\n");
        yield* fs.makeDirectory(pathService.join(temp, "browser"), {
          recursive: true,
        });

        const pkg = pathService.join(temp, "packages", "sample");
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

        const before = (yield* ServingRuntime.make(temp)).identity;

        yield* writeTreeFile(probePath, "export const probe: number = 2;\n");
        expect((yield* ServingRuntime.make(temp)).identity).toBe(before);

        yield* writeTreeFile(
          pathService.join(pkg, "scripts", "tool.py"),
          "value = 1\n",
        );
        yield* writeTreeFile(
          pathService.join(pkg, "scripts", "__pycache__", "tool.cpython-313.pyc"),
          "compiled",
        );
        yield* writeTreeFile(
          pathService.join(pkg, "README.md"),
          "Package development notes.\n",
        );
        yield* writeTreeFile(
          pathService.join(pkg, "instructions", "author.md"),
          "Authoring guidance.\n",
        );
        expect((yield* ServingRuntime.make(temp)).identity).toBe(before);

        yield* writeTreeFile(sheet, "lf-sample { color: red; }\n");
        let restyled = (yield* ServingRuntime.make(temp)).identity;
        expect(restyled).not.toBe(before);

        for (const contribution of [widget, registry, helper, asset]) {
          yield* fs.writeFileString(
            contribution,
            `${yield* fs.readFileString(contribution)}\n`,
          );
          const changed = (yield* ServingRuntime.make(temp)).identity;
          expect(changed, contribution).not.toBe(restyled);
          restyled = changed;
        }

        // Non-shipped package layerMetadata also ignores instructions/*.md edits.
        const pageDir = pathService.join(temp, "page");
        const localPkg = pathService.join(pageDir, "package-copies", "local");
        yield* writeTreeFile(
          pathService.join(localPkg, "theme.css"),
          ":root { --local: 1; }\n",
        );
        yield* writeTreeFile(
          pathService.join(localPkg, "instructions", "author.md"),
          "Before.\n",
        );
        const runtime = yield* ServingRuntime.make(temp);
        const layerBefore = (yield* runtime.layerMetadata(pageDir, [
          "./package-copies/local",
        ])).identity;
        yield* writeTreeFile(
          pathService.join(localPkg, "instructions", "author.md"),
          "After.\n",
        );
        expect(
          (yield* runtime.layerMetadata(pageDir, ["./package-copies/local"])).identity,
        ).toBe(layerBefore);
        yield* writeTreeFile(
          pathService.join(localPkg, "theme.css"),
          ":root { --local: 2; }\n",
        );
        expect(
          (yield* runtime.layerMetadata(pageDir, ["./package-copies/local"])).identity,
        ).not.toBe(layerBefore);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
