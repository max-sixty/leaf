/** Bundle the published runtime and advertise its initial static import graph.
 *
 * HTML modulepreloads name the exact release-addressed modules the runtime will
 * import, including native vendor dependencies, and the annotation overlay, whose
 * dynamic import boot makes before it draws. Optional dynamic imports keep
 * their existing demand boundary. Import maps precede these links so preloading
 * cannot resolve a module against a different map than its ordinary execution.
 * The compiler supplies static edges; each document selects its widget entries.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress } from "node:zlib";
import { JSDOM } from "jsdom";

import { EFFECT_UI, bundleRuntime } from "../build/runtime-bundle.ts";
import { OVERLAY, runtimeEntries } from "../server/platform/runtime-entries.ts";
import { widgetImports } from "../browser/runtime/state/widget-imports.js";

// Brotli's highest quality is its default.
const compress = promisify(brotliCompress);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INSPECTOR = join("vendor", "effect-ui-devtools.js");

/** Published documents select a captured entry; never write through shared links. */
async function preloadDocuments(pageRoot, layers) {
  const documents = [];
  const directories = [pageRoot];
  for (const name of await readdir(pageRoot))
    if (name === "revisions" || name === "versions")
      directories.push(join(pageRoot, name));
  for (const directory of directories) {
    for (const file of await readdir(directory, { withFileTypes: true }))
      if (file.isFile() && file.name.endsWith(".html"))
        documents.push(join(directory, file.name));
  }
  for (const path of documents) {
    const source = await readFile(path, "utf8");
    const dom = new JSDOM(source, {
      includeNodeLocations: true,
      url: "https://leaf.invalid",
    });
    try {
      const markup = dom.window.document;
      const entry = markup
        .querySelector('script[type="module"][data-lf-runtime]')
        ?.getAttribute("src");
      const layer = layers.get(entry);
      if (!layer) throw new Error(`document has no bundled runtime entry: ${path}`);
      const { layerRoot, assetRoot, graph, startup } = layer;
      const importMap = markup.querySelector(
        'script[type="importmap"][data-lf-runtime]',
      );
      if (!importMap) throw new Error(`document has no import map: ${path}`);
      const insertion = dom.nodeLocation(importMap).endOffset;
      const edits = [
        ...markup.querySelectorAll(
          'link[data-lf-runtime][rel="preload"], link[data-lf-runtime][rel="modulepreload"]',
        ),
      ].map((node) => ({ ...dom.nodeLocation(node), text: "" }));
      layer.registry ??= JSON.parse(
        await readFile(join(layerRoot, "registry.json"), "utf8"),
      );
      const sourceTemplate = markup.body.querySelector(":scope > template#lf-source");
      const required = widgetImports(
        sourceTemplate ? sourceTemplate.content : markup.body,
        layer.registry.$modules,
      );
      const pending = [
        "leaf.js",
        ...(markup.body.getAttribute("data-annotations") === "page" ? [] : [OVERLAY]),
        ...required.map((tag) => layer.registry.$modules[tag]),
      ].toReversed();
      const modules = new Set();
      while (pending.length) {
        const module = pending.pop();
        if (modules.has(module)) continue;
        const dependencies = graph.get(module);
        if (!dependencies)
          throw new Error(`initial runtime import has no captured module: ${module}`);
        modules.add(module);
        startup.add(module);
        pending.push(...dependencies);
      }
      startup.add("registry.json");
      for (const sheet of markup.querySelectorAll(
        `link[rel="stylesheet"][href^="${assetRoot}/"]`,
      ))
        startup.add(sheet.getAttribute("href").slice(assetRoot.length + 1));
      const probe = markup
        .querySelector("script[data-lf-runtime][data-lf-probe]")
        ?.getAttribute("data-lf-probe");
      if (!probe) throw new Error(`document has no registry address: ${path}`);
      const preloadScript = markup.querySelector(
        "script[data-lf-runtime][data-lf-preload-urls]",
      );
      if (preloadScript) {
        const entries = JSON.parse(preloadScript.textContent || "[]");
        for (const [, href] of entries) {
          if (href.startsWith(`${assetRoot}/`))
            startup.add(href.slice(assetRoot.length + 1));
        }
        const nextEntries = [
          ...entries.filter(([kind]) => kind !== "registry"),
          ["registry", probe],
        ];
        const escaped = JSON.stringify(nextEntries).replaceAll(
          "</script",
          "<\\/script",
        );
        edits.push({
          ...dom.nodeLocation(preloadScript),
          text: `<script type="application/json" data-lf-preload-urls data-lf-runtime>${escaped}</script>`,
        });
      }
      const links = [...modules]
        .map(
          (module) =>
            `<link rel="modulepreload" href="${`${assetRoot}/${module}`.replaceAll("&", "&amp;")}" data-lf-runtime>`,
        )
        .join("");
      // First-paint scripts write template openers at execution time. Edit only
      // the parser's actual hint/map locations, preserving every authored byte.
      edits.push({ startOffset: insertion, endOffset: insertion, text: links });
      edits.sort((a, b) => b.startOffset - a.startOffset || b.endOffset - a.endOffset);
      let document = source;
      for (const { startOffset, endOffset, text } of edits)
        document = document.slice(0, startOffset) + text + document.slice(endOffset);
      await rm(path);
      await writeFile(path, document);
    } finally {
      dom.window.close();
    }
  }
}

const compressed = new Map();

/** `path` compressed, once for each distinct content: Brotli's highest quality takes
 * seconds for a revision's files, and most revisions hold the same ones. */
async function compressFile(path) {
  const body = await readFile(path);
  const digest = createHash("sha256").update(body).digest("hex");
  if (!compressed.has(digest)) compressed.set(digest, compress(body));
  return compressed.get(digest);
}

/** Write what a revision's documents ask for as they open, compressed as far as Brotli
 * goes, where the Worker finds it (`worker/src/index.ts`, `compressedAsset`). An edge
 * compresses as it answers, and stops short of that. */
async function compressStartup(assets, { layerRoot, startup }) {
  await Promise.all(
    [...startup].map(async (name) => {
      const target = join(assets, "_leaf", "br", relative(assets, layerRoot), name);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, await compressFile(join(layerRoot, name)));
    }),
  );
}

/** Whether a page's own script or module, or a vendored one, names Effect UI's public
 * address. The site serves those as written, so the bundle then keeps the whole module
 * at that address, sharing the runtime's one instance. */
async function namesEffectUi(layerRoot) {
  const documents = [`${layerRoot}.html`];
  for (const directory of ["page", "vendor"])
    for (const name of await readdir(join(layerRoot, directory), {
      recursive: true,
    }).catch(() => []))
      if (/\.m?js$/.test(name) && `${directory}/${name}` !== EFFECT_UI)
        documents.push(join(layerRoot, directory, name));
  for (const path of documents)
    if ((await readFile(path, "utf8").catch(() => "")).includes("/effect-ui.js"))
      return true;
  return false;
}

export async function bundleLayer(layerRoot, assetRoot, outputRoot = layerRoot) {
  // leaf.page offers no inspector (browser/runtime/host/inspector.ts), and every page
  // that holds its bundle would load the whole of Effect UI.
  await rm(join(layerRoot, INSPECTOR), { force: true });
  const entries = [...runtimeEntries];
  const whole = await namesEffectUi(layerRoot);
  if (whole) entries.push(EFFECT_UI);
  for (const file of await readdir(join(layerRoot, "widgets"))) {
    if (file.endsWith(".js")) entries.push(`widgets/${file}`);
  }
  const graph = await bundleRuntime(layerRoot, entries, outputRoot, assetRoot);
  // The committed copy would answer an address computed as a script runs with a second
  // instance.
  if (!whole) await rm(join(outputRoot, EFFECT_UI), { force: true });
  return graph;
}

export async function bundleSite(assets) {
  const manifest = JSON.parse(
    await readFile(join(assets, "_leaf", "site.json"), "utf8"),
  );
  for (const [route, page] of Object.entries(manifest.pages)) {
    const pageRoot = route === "/" ? assets : join(assets, route.slice(1));
    const revisions = join(pageRoot, "revisions");
    const layers = new Map();
    for (const revision of await readdir(revisions, { withFileTypes: true })) {
      if (!revision.isDirectory()) continue;
      const layerRoot = join(revisions, revision.name);
      const assetRoot = `${page.assets}/revisions/${revision.name}`;
      const graph = await bundleLayer(layerRoot, assetRoot);
      layers.set(`${assetRoot}/leaf.js`, {
        layerRoot,
        assetRoot,
        graph,
        startup: new Set(),
      });
    }
    await preloadDocuments(pageRoot, layers);
    for (const layer of layers.values()) await compressStartup(assets, layer);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await bundleSite(resolve(process.argv[2] ?? join(ROOT, ".tmp", "site-assets")));
}
