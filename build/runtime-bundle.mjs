/** Bundle and minify the runtime of a page leaf.page publishes, with its widgets.
 *
 * A revision holds the runtime its installation served, which `leaf-dev site
 * distribution` joined (`server/platform/join-runtime.ts`), beside the layer it
 * captured. Entry URLs are delivery boundaries; every other private module can move
 * into shared chunks, which keep one instance of each module across entry points.
 * Vendor modules stay native, at their public URL however a runtime module names them,
 * and each runtime module a vendor module imports stays an entry at its own URL. This
 * never runs on a user's machine.
 *
 * A page runs one Effect UI. The site knows every importer in a revision it publishes,
 * so it compiles Effect UI in and ships what they use. Where a page's own code imports
 * it (`EFFECT_UI` among the entries), its public URL answers with all of it.
 */

import { mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "rolldown";
import { parse } from "acorn";

import { applyEdits, effectUiAdaptations } from "./vendor.mjs";

export const EFFECT_UI = "vendor/effect-ui.js";
const effectUiEntry = fileURLToPath(
  new URL("entries/effect-ui/entry.mjs", import.meta.url),
);

function browserPath(path) {
  return path.replaceAll("\\", "/");
}

function layerPath(path, assetRoot) {
  if (path.startsWith(`${assetRoot}/`)) return path.slice(assetRoot.length + 1);
  return /^\/(?:runtime|vendor|widgets|page)\//.test(path) ? path.slice(1) : null;
}

/** Whether a layer module is served as committed rather than compiled: page modules,
 * and vendor modules but for Effect UI. */
function native(local) {
  if (local === EFFECT_UI) return false;
  return local.startsWith("page/") || local.startsWith("vendor/");
}

/** Where a module reads its own URL, as source ranges in order. */
function moduleUrlReads(source) {
  const ranges = [];
  const visit = (node) => {
    if (
      node.type === "MemberExpression" &&
      node.object.type === "MetaProperty" &&
      !node.computed &&
      node.property.name === "url"
    ) {
      ranges.push([node.start, node.end]);
      return;
    }
    for (const value of Object.values(node))
      for (const child of [value].flat())
        if (typeof child?.type === "string") visit(child);
  };
  visit(parse(source, { ecmaVersion: "latest", sourceType: "module" }));
  return ranges.sort(([a], [b]) => a - b);
}

/** Module sources are strings by Acorn's grammar; its general Literal type is wider.
 * @param {import("acorn").Program} module
 */
function moduleSources(module) {
  return module.body.flatMap((node) =>
    "source" in node && node.source
      ? [/** @type {import("acorn").Literal & { value: string }} */ (node.source)]
      : [],
  );
}

const specifiers = new Map();

/** The specifiers a module's static declarations name. A site build bundles many
 * revisions of the same vendor modules, so each distinct source is parsed once. */
function staticSpecifiers(source) {
  if (!specifiers.has(source))
    specifiers.set(
      source,
      moduleSources(parse(source, { ecmaVersion: "latest", sourceType: "module" })).map(
        ({ value }) => value,
      ),
    );
  return specifiers.get(source);
}

/** Static declarations of one captured native module, resolved by layer path. */
async function nativeImports(layerRoot, local, assetRoot) {
  const path = join(layerRoot, local);
  return staticSpecifiers(await readFile(path, "utf8")).map((specifier) => {
    return specifier.startsWith("/")
      ? (layerPath(specifier, assetRoot) ?? specifier)
      : specifier.startsWith(".")
        ? browserPath(relative(layerRoot, resolve(dirname(path), specifier)))
        : specifier;
  });
}

/** Retain native static edges and keep their runtime imports as entries. */
async function nativeRuntimeEntries(layerRoot, assetRoot) {
  const entries = new Set();
  const imports = new Map();
  for (const directory of ["vendor", "widgets"]) {
    const root = join(layerRoot, directory);
    for (const name of await readdir(root, { recursive: true })) {
      const local = browserPath(join(directory, name));
      if (!/\.m?js$/.test(name) || !native(local)) continue;
      // Shipped vendor modules permit only static local imports (shipped.mjs).
      // Package declarations carry the same public API edge.
      const dependencies = await nativeImports(layerRoot, local, assetRoot);
      for (const dependency of dependencies)
        if (dependency.startsWith("runtime/")) entries.add(dependency);
      imports.set(local, dependencies);
    }
  }
  return { entries: [...entries].sort(), imports };
}

/** Keep native modules at their public URLs and compiled modules in one graph. */
function moduleBoundaries(layerRoot, assetRoot) {
  return {
    name: "leaf-module-boundaries",
    resolveId(path, importer) {
      if (!importer || !/^[./]/.test(path)) return null;
      const rooted = path.startsWith("/");
      const local = rooted
        ? layerPath(path, assetRoot)
        : browserPath(relative(layerRoot, resolve(dirname(importer), path)));
      if (local === null) return { external: true, id: path };
      if (local.startsWith("../")) return null;
      if (!native(local)) return { id: join(layerRoot, local) };
      return { external: true, id: rooted ? path : `${assetRoot}/${local}` };
    },
    transform: {
      // The compiler tests this natively, so only a module that may read its URL is
      // parsed here, where a string naming it is told from a read.
      filter: { code: /import\s*\.\s*meta\s*\.\s*url/ },
      handler(contents, path) {
        const publicPath = `${assetRoot}/${browserPath(relative(layerRoot, path))}`;
        const url = `new URL(${JSON.stringify(publicPath)}, location.origin).href`;
        for (const [start, end] of moduleUrlReads(contents).reverse())
          contents = contents.slice(0, start) + url + contents.slice(end);
        return contents;
      },
    },
  };
}

/**
 * Compile Effect UI from its sources, edited as the committed bundle's are
 * (`vendor.mjs`), so a chunk holds only what the graph's modules use of it.
 */
function effectUi(layerRoot) {
  const adaptations = effectUiAdaptations();
  return {
    name: "leaf-effect-ui",
    resolveId: (path) => (path === effectUiEntry ? path : null),
    async load(path) {
      if (path === join(layerRoot, EFFECT_UI))
        return `export * from ${JSON.stringify(effectUiEntry)};`;
      const adaptation = adaptations.find(({ file }) => file.test(path));
      return adaptation ? applyEdits(await readFile(path, "utf8"), adaptation) : null;
    },
    buildEnd(error) {
      const loaded = [...this.getModuleIds()];
      if (error || !loaded.includes(effectUiEntry)) return;
      for (const { file } of adaptations)
        if (!loaded.some((path) => file.test(path)))
          throw new Error(`no module matches adaptation ${file}`);
    },
  };
}

/** Compile one graph in memory; an asset root names the website's resource scope.
 *
 * Each public library module (`runtime/lib/`) is an entry, since a package imports it
 * by its own URL (internal pure helpers under `runtime/shared/` are not public entries
 * and fold into shared chunks). Left to its default, the compiler keeps each entry a
 * file of its own, so a page's boot would fetch every library module it reaches as a
 * separate file. The `lib` group puts the library in one chunk, and each library entry
 * only re-exports from it.
 */
async function compile(layerRoot, entries, assetRoot) {
  const native = await nativeRuntimeEntries(layerRoot, assetRoot);
  entries = [...new Set([...entries, ...native.entries])];
  const library = join(layerRoot, "runtime/lib/");
  const result = await build({
    cwd: layerRoot,
    input: Object.fromEntries(
      entries.map((path) => [path.slice(0, -3), join(layerRoot, path)]),
    ),
    platform: "browser",
    makeAbsoluteExternalsRelative: false,
    tsconfig: false,
    preserveEntrySignatures: "strict",
    plugins: [effectUi(layerRoot), moduleBoundaries(layerRoot, assetRoot)],
    // What Effect UI's sources are built with (`vendor.mjs`).
    resolve: { conditionNames: ["production", "browser", "import"] },
    transform: {
      define: { process: "undefined", "process.env.NODE_ENV": '"production"' },
    },
    output: {
      format: "esm",
      entryFileNames: "[name].js",
      chunkFileNames: "runtime/bundle-[hash].js",
      minify: true,
      minifyInternalExports: true,
      comments: false,
      codeSplitting: {
        groups: [{ name: "lib", test: (id) => id.startsWith(library) }],
      },
    },
    write: false,
  });
  // Native resources stay external; neither plugin emits assets, and this build
  // enables neither asset loaders nor source maps, so its outputs are JS chunks.
  return {
    ...result,
    output: /** @type {import("rolldown").OutputChunk[]} */ (result.output),
    nativeImports: native.imports,
  };
}

/** The website's minified rebundle and static dependency graph, by layer path.
 *
 * The compiler owns emitted edges; the captured layer's native declarations supply
 * external edges. Dynamic imports stay outside this initial-load graph.
 */
export async function bundleRuntime(layerRoot, entries, outputRoot, assetRoot) {
  const inPlace = resolve(outputRoot) === resolve(layerRoot);
  layerRoot = await realpath(layerRoot);
  const result = await compile(layerRoot, entries, assetRoot);
  if (inPlace) {
    const runtime = join(outputRoot, "runtime");
    await Promise.all(
      (await readdir(runtime, { recursive: true }))
        .filter((file) => file.endsWith(".js"))
        .map((file) => rm(join(runtime, file))),
    );
  }
  for (const file of result.output) {
    const destination = join(outputRoot, file.fileName);
    await mkdir(dirname(destination), { recursive: true });
    // Revisions share unchanged files as hard links; replace a file, never write
    // through it into another revision.
    await rm(destination, { force: true });
    await writeFile(destination, file.code);
  }
  const graph = result.nativeImports;
  for (const output of result.output)
    graph.set(
      output.fileName,
      output.imports.map((path) => layerPath(path, assetRoot) ?? path),
    );
  // Authored page files also include classic scripts. Read only modules reached
  // by static declarations, including .mjs, rather than parsing that directory.
  const pending = [...graph.values()].flat();
  while (pending.length) {
    const local = pending.pop();
    if (graph.has(local)) continue;
    const dependencies = await nativeImports(layerRoot, local, assetRoot);
    graph.set(local, dependencies);
    pending.push(...dependencies);
  }
  return graph;
}
