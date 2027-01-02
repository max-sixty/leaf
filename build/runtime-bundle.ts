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
 * it (`EFFECT_UI` among the entries), its public URL answers with every name it passes on.
 */

import { mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build, type ChunkingContext, type OutputChunk, type Plugin } from "rolldown";
import { parse, type AnyNode } from "acorn";

import { FIRST_PAINT } from "../server/platform/document-entries.ts";
import { isNode } from "./browser/shipped.ts";
import { applyEdits, effectUiAdaptations } from "./vendor.ts";

/** The one copy, which the runtime imports, and what of it pages and packages may. */
export const EFFECT = "vendor/effect.js";
export const EFFECT_UI = "vendor/effect-ui.js";
const effectEntry = fileURLToPath(new URL("entries/effect/entry.ts", import.meta.url));

function browserPath(filePath: string): string {
  return filePath.replaceAll("\\", "/");
}

function layerPath(filePath: string, assetRoot: string): string | null {
  if (filePath.startsWith(`${assetRoot}/`)) return filePath.slice(assetRoot.length + 1);
  return /^\/(?:runtime|vendor|widgets|page)\//.test(filePath)
    ? filePath.slice(1)
    : null;
}

/** Whether a layer module is served as committed rather than compiled: page modules,
 * and vendor modules but for Effect's. */
function native(local: string): boolean {
  if (local === EFFECT || local === EFFECT_UI) return false;
  return local.startsWith("page/") || local.startsWith("vendor/");
}

/** Where a module reads its own URL, as source ranges in order. */
function moduleUrlReads(source: string): Array<readonly [number, number]> {
  const ranges: Array<readonly [number, number]> = [];
  const visit = (node: AnyNode): void => {
    if (
      node.type === "MemberExpression" &&
      node.object.type === "MetaProperty" &&
      !node.computed &&
      node.property.type === "Identifier" &&
      node.property.name === "url"
    ) {
      ranges.push([node.start, node.end]);
      return;
    }
    Object.values(node).flat().filter(isNode).forEach(visit);
  };
  visit(parse(source, { ecmaVersion: "latest", sourceType: "module" }));
  return ranges.sort(([a], [b]) => a - b);
}

const specifiers = new Map<string, string[]>();

/** The specifiers a module's static declarations name. A site build bundles many
 * revisions of the same vendor modules, so each distinct source is parsed once. */
function staticSpecifiers(source: string): string[] {
  let cached = specifiers.get(source);
  if (!cached) {
    // Acorn types a source as any literal; the grammar allows only a string.
    cached = parse(source, {
      ecmaVersion: "latest",
      sourceType: "module",
    }).body.flatMap((node) =>
      "source" in node && node.source ? [String(node.source.value)] : [],
    );
    specifiers.set(source, cached);
  }
  return cached;
}

/** Static declarations of one captured native module, resolved by layer path. */
async function nativeImports(
  layerRoot: string,
  local: string,
  assetRoot: string,
): Promise<string[]> {
  const filePath = join(layerRoot, local);
  return staticSpecifiers(await readFile(filePath, "utf8")).map((specifier) => {
    return specifier.startsWith("/")
      ? (layerPath(specifier, assetRoot) ?? specifier)
      : specifier.startsWith(".")
        ? browserPath(relative(layerRoot, resolve(dirname(filePath), specifier)))
        : specifier;
  });
}

/** Retain native static edges and keep their runtime imports as entries. */
async function nativeRuntimeEntries(
  layerRoot: string,
  assetRoot: string,
): Promise<{ readonly entries: string[]; readonly imports: Map<string, string[]> }> {
  const entries = new Set<string>();
  const imports = new Map<string, string[]>();
  for (const directory of ["vendor", "widgets"]) {
    const root = join(layerRoot, directory);
    for (const name of await readdir(root, { recursive: true })) {
      const local = browserPath(join(directory, name));
      if (!/\.m?js$/.test(name) || !native(local)) continue;
      // Shipped vendor modules permit only static local imports (shipped.ts).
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
function moduleBoundaries(layerRoot: string, assetRoot: string): Plugin {
  return {
    name: "leaf-module-boundaries",
    resolveId(specifier, importer) {
      if (!importer || !/^[./]/.test(specifier)) return null;
      const rooted = specifier.startsWith("/");
      const local = rooted
        ? layerPath(specifier, assetRoot)
        : browserPath(relative(layerRoot, resolve(dirname(importer), specifier)));
      if (local === null) return { external: true, id: specifier };
      if (local.startsWith("../")) return null;
      if (!native(local)) return { id: join(layerRoot, local) };
      return { external: true, id: rooted ? specifier : `${assetRoot}/${local}` };
    },
    transform: {
      // The compiler tests this natively, so only a module that may read its URL is
      // parsed here, where a string naming it is told from a read.
      filter: { code: /import\s*\.\s*meta\s*\.\s*url/ },
      handler(contents, filePath) {
        const publicPath = `${assetRoot}/${browserPath(relative(layerRoot, filePath))}`;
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
 * (`vendor.ts`), so a chunk holds only what the graph's modules use of it.
 */
function effectUi(layerRoot: string): Plugin {
  const adaptations = effectUiAdaptations();
  return {
    name: "leaf-effect-ui",
    resolveId: (specifier) => (specifier === effectEntry ? specifier : null),
    async load(filePath) {
      if (filePath === join(layerRoot, EFFECT))
        return `export * from ${JSON.stringify(effectEntry)};`;
      const adaptation = adaptations.find(({ file }) => file.test(filePath));
      return adaptation
        ? applyEdits(await readFile(filePath, "utf8"), adaptation)
        : null;
    },
    buildEnd(error) {
      const loaded = [...this.getModuleIds()];
      if (error || !loaded.includes(effectEntry)) return;
      for (const { file } of adaptations)
        if (!loaded.some((filePath) => file.test(filePath)))
          throw new Error(`no module matches adaptation ${file}`);
    },
  };
}

/** Compile one graph in memory; an asset root names the website's resource scope.
 *
 * Each public library module (`runtime/lib/`) is an entry, since a package imports it
 * by its own URL. Left to its default, the compiler keeps each entry a
 * file of its own, so a page's boot would fetch every library module it reaches as a
 * separate file. The `lib` group puts the library in one chunk, and each library entry
 * only re-exports from it. What shows the page's words early loads ahead of that chunk, so
 * the library modules it uses stand apart with it.
 */
async function compile(
  layerRoot: string,
  entries: readonly string[],
  assetRoot: string,
): Promise<{
  readonly output: readonly OutputChunk[];
  readonly nativeImports: Map<string, string[]>;
}> {
  const nativeEntries = await nativeRuntimeEntries(layerRoot, assetRoot);
  const allEntries = [...new Set([...entries, ...nativeEntries.entries])];
  const library = join(layerRoot, "runtime/lib/");
  const early = new Set<string>();
  const follow = (id: string, graph: ChunkingContext) => {
    if (early.has(id)) return;
    early.add(id);
    for (const next of graph.getModuleInfo(id)?.importedIds ?? []) follow(next, graph);
  };
  const result = await build({
    cwd: layerRoot,
    input: Object.fromEntries(
      allEntries.map((filePath) => [filePath.slice(0, -3), join(layerRoot, filePath)]),
    ),
    platform: "browser",
    makeAbsoluteExternalsRelative: false,
    tsconfig: false,
    preserveEntrySignatures: "strict",
    plugins: [effectUi(layerRoot), moduleBoundaries(layerRoot, assetRoot)],
    // What Effect UI's sources are built with (`vendor.ts`).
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
        groups: [
          {
            name: (id, graph) => {
              follow(join(layerRoot, FIRST_PAINT), graph);
              return early.has(id) ? "first-paint" : null;
            },
            debugName: "first-paint",
            priority: 1,
          },
          { name: "lib", test: (id) => id.startsWith(library) },
        ],
      },
    },
    write: false,
  });
  // Native resources stay external; neither plugin emits assets, and this build
  // enables neither asset loaders nor source maps, so its outputs are JS chunks.
  const chunks = result.output.filter(
    (entry): entry is OutputChunk => entry.type === "chunk",
  );
  return {
    output: chunks,
    nativeImports: nativeEntries.imports,
  };
}

/** The website's minified rebundle and static dependency graph, by layer path.
 *
 * The compiler owns emitted edges; the captured layer's native declarations supply
 * external edges. Dynamic imports stay outside this initial-load graph.
 */
export async function bundleRuntime(
  layerRoot: string,
  entries: readonly string[],
  outputRoot: string,
  assetRoot: string,
): Promise<Map<string, string[]>> {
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
      output.imports.map((filePath) => layerPath(filePath, assetRoot) ?? filePath),
    );
  // Authored page files also include classic scripts. Read only modules reached
  // by static declarations, including .mjs, rather than parsing that directory.
  const pending = [...graph.values()].flat();
  while (pending.length) {
    const local = pending.pop();
    if (local === undefined || graph.has(local)) continue;
    const dependencies = await nativeImports(layerRoot, local, assetRoot);
    graph.set(local, dependencies);
    pending.push(...dependencies);
  }
  return graph;
}
