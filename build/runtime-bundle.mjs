/** Compile the browser kernel: the readable build a prepared installation serves, and
 * the website's minified rebundle of the layers pages vendor.
 *
 * Entry URLs are delivery boundaries; every other private module can move into
 * shared chunks. Both builds keep vendor modules native, at their public URL however
 * a runtime module names them, and each runtime module a vendor module imports stays an
 * entry at its own URL. The kernel also leaves native package widgets, whose absolute
 * URLs resolve through the revision's import map. The website publishes each revision
 * with the runtime a prepared installation serves beside its captured layer, and
 * compiles that kernel again with the widgets while preserving authored module
 * locations. Neither build runs on a user's machine.
 *
 * A page runs one Effect UI. The kernel's stays native, since a page may come to hold
 * any module that imports it. The website knows every importer in a revision it
 * publishes, so it compiles Effect UI in and ships what they use. Where a page's own
 * code imports it (`EFFECT_UI` among the entries), its public URL answers with all of it.
 *
 * The tree commits no kernel, so an install from git serves the source modules, and
 * two branches that change the runtime conflict only where their sources do. A
 * prepared installation, which the website's build and container use, compiles its
 * own into `dist/kernel/` (`leaf_dev.commands.site._distribution.prepare`) and serves it
 * while it matches that tree's modules (`readKernelIfCurrent` in
 * `server/serving/runtime.ts`). Rolldown names shared chunks from their modules,
 * without content hashes, and writes their references itself.
 *
 * Shared chunks preserve one module instance across entry points, including the
 * runtime's public API and native packages. Compiling each entry independently
 * would duplicate that state; eagerly combining all entries would lose lazy loading.
 */

import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "rolldown";
import { parse } from "acorn";

import { applyEdits, effectUiAdaptations } from "./vendor.mjs";
import kernel from "../browser/runtime/kernel-registry.json" with { type: "json" };

const browserRoot = fileURLToPath(new URL("../browser/", import.meta.url));
export const publicRuntimeEntries = [
  ...new Set([
    ...kernel["$public-modules"].paths
      .filter((path) => path.startsWith("/runtime/"))
      .map((path) => path.slice(1)),
    ...kernel["$public-modules"].prefixes
      .filter((prefix) => prefix.startsWith("/runtime/"))
      .flatMap((prefix) =>
        readdirSync(join(browserRoot, prefix.slice(1)))
          .filter(
            (name) =>
              (name.endsWith(".js") || name.endsWith(".ts")) && !name.endsWith(".d.ts"),
          )
          .map((name) => `${prefix.slice(1)}${name.replace(/\.ts$/, ".js")}`)
          .sort(),
      ),
  ]),
];

// What draws a page's annotations, which boot imports once it runs
// (`browser/leaf.ts`), unless the page presents its own.
export const OVERLAY = "runtime/annotations/annotation-overlay/index.js";

export const runtimeEntries = [
  "leaf.js",
  OVERLAY,
  "runtime/transport/server-client.js",
  "runtime/records/media.js",
  ...publicRuntimeEntries,
  "runtime/check-api.js",
];

export const EFFECT_UI = "vendor/effect-ui.js";
const effectUiEntry = fileURLToPath(
  new URL("entries/effect-ui/entry.mjs", import.meta.url),
);

// The diagnostic entries the kernel compiles beside the runtime's; a site's layer is
// bundled from `runtimeEntries` alone (worker/bundle-runtime.mjs, `bundleLayer`).
const diagnosticEntries = ["runtime/annotations/annotation-overlay/check-api.js"];

function browserPath(path) {
  return path.replaceAll("\\", "/");
}

function layerPath(path, assetRoot) {
  if (assetRoot && path.startsWith(`${assetRoot}/`))
    return path.slice(assetRoot.length + 1);
  return /^\/(?:runtime|vendor|widgets|page)\//.test(path) ? path.slice(1) : null;
}

/** Whether a layer module is served as committed rather than compiled into the kernel.
 *
 * Page modules always are, and vendor modules but for the website's Effect UI;
 * installations also keep package widgets native.
 */
function native(local, assetRoot) {
  if (local === EFFECT_UI) return !assetRoot;
  if (local.startsWith("page/")) return true;
  if (local.startsWith("vendor/")) return true;
  return !assetRoot && local.startsWith("widgets/");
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

/** Retain native static edges and keep their runtime imports as kernel entries. */
async function nativeRuntimeEntries(layerRoot, assetRoot) {
  const entries = new Set();
  const imports = new Map();
  for (const directory of ["vendor", "widgets"]) {
    const root = join(layerRoot, directory);
    for (const name of await readdir(root, { recursive: true })) {
      const local = browserPath(join(directory, name));
      if (!/\.m?js$/.test(name) || !native(local, assetRoot)) continue;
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
      if (!native(local, assetRoot)) return { id: join(layerRoot, local) };
      return { external: true, id: rooted ? path : `${assetRoot ?? ""}/${local}` };
    },
    transform: {
      // The compiler tests this natively, so only a module that may read its URL is
      // parsed here, where a string naming it is told from a read.
      filter: { code: /import\s*\.\s*meta\s*\.\s*url/ },
      handler(contents, path) {
        if (!assetRoot) return null;
        const publicPath = `${assetRoot}/${browserPath(relative(layerRoot, path))}`;
        const url = `new URL(${JSON.stringify(publicPath)}, location.origin).href`;
        for (const [start, end] of moduleUrlReads(contents).reverse())
          contents = contents.slice(0, start) + url + contents.slice(end);
        return contents;
      },
    },
  };
}

/** A JavaScript literal of a value `runtime/state/kernel-facts.js` exports. A `__proto__`
 * key is computed, so it stays an own key rather than setting the prototype. */
function literal(value) {
  if (value instanceof RegExp) return String(value);
  if (value instanceof Set) return `new Set(${literal([...value])})`;
  if (Array.isArray(value)) return `[${value.map(literal).join(", ")}]`;
  if (Object.is(value, -0)) return "-0";
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    Number.isFinite(value)
  )
    return JSON.stringify(value);
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype)
    return `{${Object.entries(value)
      .map(([key, item]) => {
        const name = JSON.stringify(key);
        return `${key === "__proto__" ? `[${name}]` : name}: ${literal(item)}`;
      })
      .join(", ")}}`;
  const kind = Object.prototype.toString.call(value).slice(8, -1);
  const shown =
    typeof value !== "object"
      ? `${kind} ${String(value)}`
      : Object.getPrototypeOf(value) === null
        ? "an object with no prototype"
        : kind;
  throw new Error(
    `runtime/state/kernel-facts.js exports ${shown}, which has no literal here`,
  );
}

/**
 * Compile `runtime/state/kernel-facts.js` to the values it exports, so the kernel carries
 * the few facts the browser reads rather than the whole kernel registry. The module is
 * evaluated from a `data:` URL with its JSON imports inlined, so the values come from
 * the bytes on disk now, never from a module Node cached earlier in a long build.
 * Each file it inlines joins `read`, which `kernelOutputs` records as compiled in and
 * with its hash, so an edit to the registry serves the source modules, which read it,
 * until the kernel is rebuilt.
 */
function kernelFacts(layerRoot, read) {
  const facts = join(layerRoot, "runtime/state/kernel-facts.js");
  const dataUrl = (type, text) =>
    `data:${type};base64,${Buffer.from(text).toString("base64")}`;
  return {
    name: "leaf-kernel-facts",
    async load(path) {
      if (path !== facts) return null;
      let source = await readFile(path, "utf8");
      const imports = moduleSources(
        parse(source, { ecmaVersion: "latest", sourceType: "module" }),
      ).reverse();
      for (const specifier of imports) {
        if (!specifier.value.endsWith(".json"))
          throw new Error(`${path} may import only JSON, not ${specifier.value}`);
        const file = resolve(dirname(path), specifier.value);
        const json = await readFile(file, "utf8");
        read.add(browserPath(relative(layerRoot, file)));
        source =
          source.slice(0, specifier.start) +
          JSON.stringify(dataUrl("application/json", json)) +
          source.slice(specifier.end);
      }
      const values = await import(dataUrl("text/javascript", source));
      return Object.entries(values)
        .map(([name, value]) => `export const ${name} = ${literal(value)};\n`)
        .join("");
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
 * Each library module (`runtime/lib/`) is an entry, since a package imports it by its
 * own URL. Left to its default, the compiler keeps each entry a file of its own, so a
 * page's boot would fetch every library module it reaches as a separate file. The
 * `lib` group puts the library in one chunk, and each library entry only re-exports
 * from it.
 */
async function compile(layerRoot, entries, assetRoot, minify) {
  const native = await nativeRuntimeEntries(layerRoot, assetRoot);
  entries = [...new Set([...entries, ...native.entries])];
  const library = join(layerRoot, "runtime/lib/");
  const inlined = new Set();
  const result = await build({
    cwd: layerRoot,
    input: Object.fromEntries(
      entries.map((path) => [path.slice(0, -3), join(layerRoot, path)]),
    ),
    platform: "browser",
    makeAbsoluteExternalsRelative: false,
    tsconfig: false,
    preserveEntrySignatures: "strict",
    plugins: [
      ...(assetRoot ? [effectUi(layerRoot)] : []),
      kernelFacts(layerRoot, inlined),
      moduleBoundaries(layerRoot, assetRoot),
    ],
    // What Effect UI's sources are built with (`vendor.mjs`).
    resolve: { conditionNames: ["production", "browser", "import"] },
    transform: {
      define: { process: "undefined", "process.env.NODE_ENV": '"production"' },
    },
    output: {
      format: "esm",
      entryFileNames: "[name].js",
      chunkFileNames: minify ? "runtime/bundle-[hash].js" : "runtime/bundle-[name].js",
      minify,
      minifyInternalExports: minify,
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
    inlined,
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
  const result = await compile(layerRoot, entries, assetRoot, true);
  if (inPlace) {
    const runtime = join(outputRoot, "runtime");
    await Promise.all(
      (await readdir(runtime, { recursive: true }))
        .filter(
          (file) =>
            file.endsWith(".js") &&
            !native(browserPath(join("runtime", file)), assetRoot),
        )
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

/** Every module a kernel build reads, by layer path, sorted. */
async function layerModules(layerRoot) {
  const modules = ["leaf.js"];
  for (const directory of ["runtime", "vendor", "widgets"])
    for (const name of await readdir(join(layerRoot, directory), { recursive: true }))
      if (name.endsWith(".js")) modules.push(browserPath(join(directory, name)));
  return modules.sort();
}

/**
 * The kernel built from one layer: each file by its layer path, and `kernel.json`,
 * the record an install's guard reads (`readKernelIfCurrent` in
 * `server/serving/runtime.ts`).
 *
 * The record's `inputs` map every file the build reads, `leaf.js`, each `.js` under
 * `runtime/`, `vendor/` and `widgets/`, and each other file it compiles in, such as
 * the kernel registry `kernelFacts` inlines as values, to the SHA-256 of its bytes.
 * The guard hashes each `.js` module and each other file the record names, so it
 * follows what this build read.
 * `replaces` lists the files compiled into the kernel, the kernel registry among them,
 * which a runtime serving it no longer carries. The modules it leaves native, such as the classic scripts
 * nothing imports, are served from source beside it.
 */
export async function kernelOutputs(layerRoot) {
  layerRoot = await realpath(layerRoot);
  const entries = [...runtimeEntries, ...diagnosticEntries];
  const result = await compile(layerRoot, entries, null, false);
  const files = new Map(
    result.output.map((file) => [file.fileName, Buffer.from(file.code)]),
  );
  const replaces = new Set([
    ...result.output
      .flatMap((file) => file.moduleIds)
      .filter((path) => path.startsWith(layerRoot + "/"))
      .map((path) => browserPath(relative(layerRoot, path))),
    ...result.inlined,
  ]);
  // Every file the compiler read, whatever its type, so an edit to any of them makes
  // the kernel stale.
  const modules = [
    ...new Set([...(await layerModules(layerRoot)), ...replaces]),
  ].sort();
  const inputs = {};
  for (const module of modules)
    inputs[module] = createHash("sha256")
      .update(await readFile(join(layerRoot, module)))
      .digest("hex");
  const record = { inputs, replaces: [...replaces].sort() };
  files.set("kernel.json", Buffer.from(`${JSON.stringify(record, null, 2)}\n`));
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 4)
    throw new Error("usage: node build/runtime-bundle.mjs LAYER KERNEL");
  const kernel = resolve(process.argv[3]);
  const files = await kernelOutputs(resolve(process.argv[2]));
  await rm(kernel, { force: true, recursive: true });
  for (const [name, bytes] of files) {
    await mkdir(dirname(join(kernel, name)), { recursive: true });
    await writeFile(join(kernel, name), bytes);
  }
}
