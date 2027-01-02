import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { brotliDecompressSync } from "node:zlib";

import { expect, it } from "vitest";
import { Window } from "happy-dom";

import { runtimeEntries } from "../../server/platform/runtime-entries";
import { bundleSite } from "../bundle-runtime.mjs";
import { widgetImports } from "../../browser/runtime/state/widget-imports.js";

/** What a document served with its assets at `root` fetches as it is parsed. */
const reads = (root: string) => [
  ["chrome", `${root}/runtime/chrome.css`],
  ["registry", `${root}/registry.json`],
];

it("an arriving widget scope requires its own upgrade while template contents stay inert", async () => {
  const window = new Window();
  try {
    // happy-dom's element, which the runtime reads as the DOM's.
    const scope = window.document.createElement("lf-arrival") as unknown as Element;
    scope.innerHTML =
      "<p>Prose</p><table></table><lf-unregistered></lf-unregistered><template><lf-unused></lf-unused></template>";
    const modules = {
      "lf-arrival": "widgets/lf-arrival.js",
      "lf-unused": "widgets/lf-unused.js",
    };
    expect(widgetImports(scope, modules)).toEqual(["lf-arrival"]);
  } finally {
    await window.happyDOM.close();
  }
});

it("bundles each document's static graph without fetching optional modules or changing shared captures", async () => {
  const directory = await mkdtemp(join(tmpdir(), "leaf-runtime-preloads-"));
  try {
    const assets = join(directory, "assets");
    const page = join(assets, "examples", "study");
    await mkdir(join(assets, "_leaf"), { recursive: true });
    await mkdir(join(page, "versions"), { recursive: true });
    const assetRoot = "/_leaf-release/release/study";
    await writeFile(
      join(assets, "_leaf", "site.json"),
      JSON.stringify({ pages: { "/examples/study": { assets: assetRoot } } }),
    );
    const documents = [];
    const modules = new Map();
    for (const revision of [1, 2]) {
      const name = `r${revision}-${String(revision).repeat(16)}`;
      const layer = join(page, "revisions", name);
      const root = `${assetRoot}/revisions/${name}`;
      await mkdir(join(layer, "runtime"), { recursive: true });
      await mkdir(join(layer, "vendor"));
      await mkdir(join(layer, "widgets"));
      await mkdir(join(layer, "page"));
      await writeFile(
        join(layer, "registry.json"),
        JSON.stringify({
          $modules: {
            "lf-used": "widgets/lf-used.js",
            "lf-page": "page/widgets/lf-page.js",
            "lf-unused": "widgets/lf-unused.js",
          },
          "lf-used": { content: "empty" },
          "lf-page": { content: "empty" },
          "lf-unused": { content: "empty" },
        }),
      );
      const sources = {
        "leaf.js": `import "./runtime/bundle-common.js"; export { marks } from "./runtime/lib/marks.js"; export * from "${root}/vendor/framework.js"; export * from "${root}/page/app.mjs"; export const optional = () => import("./runtime/optional.js");`,
        "runtime/bundle-common.js":
          'import "./bundle-cycle.js"; export const state = 1;',
        "runtime/bundle-cycle.js": 'export * from "./bundle-common.js";',
        "vendor/framework.js":
          'export * from "/vendor/engine.js"; export * from "../runtime/records/media.js";',
        "vendor/engine.js": `import "./framework.js"; export * from "./revision-${revision}.js"; export const engine = 1;`,
        [`vendor/revision-${revision}.js`]: `export const revision = ${revision};`,
        "leaf.css": "main { color: red; }",
        "runtime/chrome.css": ".lf-chrome { color: blue; }",
        "runtime/optional.js": "window.optionalLoaded = true;",
        "runtime/records/media.js": "export const media = 1;",
        "runtime/transport/server-client.js": "export const client = 1;",
        "runtime/leaf.js": "export const api = 1;",
        "runtime/check-api.js": "export const checks = 1;",
        "runtime/first-paint.js":
          'import { marks } from "./lib/marks.js"; import { state } from "./bundle-common.js"; document.title = marks + state;',
        "runtime/lib/marks.js": "export const marks = location.href;",
        // The bundler's other entries, such as the library's modules, and no
        // document's static graph reaches one.
        ...Object.fromEntries(
          runtimeEntries
            .filter(
              (path) =>
                path !== "leaf.js" &&
                ![
                  "first-paint.js",
                  "records/media.js",
                  "transport/server-client.js",
                  "leaf.js",
                  "check-api.js",
                ].includes(path.slice("runtime/".length)),
            )
            .map((path) => [path, "export const shared = 1;"]),
        ),
        "widgets/lf-used.js":
          'import "../runtime/bundle-common.js"; import "/vendor/widget.js"; export const optional = () => import("../runtime/optional.js");',
        "widgets/lf-page.js": `export * from "${root}/page/widgets/lf-page.js"; export { default } from "${root}/page/widgets/lf-page.js";`,
        "page/widgets/lf-page.js": "export const pageWidget = 1; export default {};",
        "vendor/widget.js": "export const widget = 1;",
        "page/app.mjs": 'export * from "./state.js";',
        "page/state.js":
          'export * from "./values.mjs"; export const later = () => import("./optional.js");',
        "page/values.mjs": "export const value = 1;",
        "page/optional.js": "export const later = 1;",
        // Valid as a classic script, and deliberately absent from module roots.
        "page/classic.js": "var await = 1; window.classicLoaded = await;",
      };
      for (const [name, source] of Object.entries(sources)) {
        const path = join(layer, name);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, source);
        modules.set(path, source);
      }
      const imports = {
        "/vendor/": `${root}/vendor/`,
        "/widgets/": `${root}/widgets/`,
      };
      const body =
        revision === 2 ? "<lf-used>Study</lf-used><lf-page></lf-page>" : "Study";
      // The first revision presents its own annotations, so it never loads the overlay.
      const annotations = revision === 1 ? ' data-annotations="page"' : "";
      const authored = `<script>const mapMarker = '<script type="importmap" data-lf-runtime>'; const hintLiteral = '<link rel="modulepreload" href="${root}/leaf.js" data-lf-runtime>';</script>`;
      const importMap = `<script type="importmap" data-lf-runtime>${JSON.stringify({ imports })}</script>`;
      const prefix = `<!DOCTYPE html><html><!--${importMap}--><head>${authored}<link rel="stylesheet" href="${root}/leaf.css" data-lf-runtime><script type="application/json" data-lf-preload-urls data-lf-runtime>${JSON.stringify(reads(root))}</script>${importMap}`;
      const source = `${prefix}<script data-lf-runtime data-lf-entry="${root}/leaf.js" data-lf-probe="${root}/registry.json">throw new Error("never execute authored scripts during the build");</script><script type="module" src="${root}/runtime/first-paint.js" data-lf-first-paint data-lf-runtime></script><script type="module" data-lf-runtime>import { boot } from "${root}/leaf.js"; boot(null);</script></head><body${annotations}><template id="lf-source">${body}<template><lf-unused></lf-unused></template></template></body></html>`;
      const insertion = prefix.length;
      const shared = join(directory, `shared-${revision}.html`);
      await writeFile(shared, source);
      const paths = [
        join(page, "revisions", `${name}.html`),
        join(page, "versions", `v${revision}.html`),
        ...(revision === 2 ? [join(page, "index.html")] : []),
      ];
      for (const path of paths) await link(shared, path);
      documents.push({ source, shared, paths, root, revision, insertion });
    }

    // Running the stage again must retain one hint per module, even where the
    // publisher deduplicated the input HTML through shared hard links.
    await bundleSite(assets);
    await bundleSite(assets);

    for (const { source, shared, paths, root, revision, insertion } of documents) {
      expect(await readFile(shared, "utf8")).toBe(source);
      for (const path of paths) {
        const document = await readFile(path, "utf8");
        const suffix = source.slice(insertion);
        expect(document.slice(0, insertion)).toBe(source.slice(0, insertion));
        expect(document.endsWith(suffix)).toBe(true);
        const hints = document.slice(insertion, document.length - suffix.length);
        const links = [
          ...hints.matchAll(
            /<link rel="modulepreload" href="([^"]+)" fetchpriority="(\w+)"/g,
          ),
        ].map((match) => [match[1]!, match[2]!] as const);
        // What shows the page's words comes first, in files of its own.
        const early = links.filter(([, priority]) => priority === "high");
        expect(links.slice(0, early.length)).toEqual(early);
        expect(early.map(([url]) => url)).toEqual([
          `${root}/runtime/first-paint.js`,
          expect.stringMatching(/\/runtime\/bundle-[\w-]+\.js$/),
        ]);
        const preloads = links
          .filter(([, priority]) => priority === "low")
          .map(([url]) => url);
        expect(preloads.sort()).toEqual(
          [
            `${root}/leaf.js`,
            `${root}/runtime/records/media.js`,
            `${root}/vendor/framework.js`,
            `${root}/vendor/engine.js`,
            `${root}/vendor/revision-${revision}.js`,
            `${root}/page/app.mjs`,
            `${root}/page/state.js`,
            `${root}/page/values.mjs`,
            ...(revision === 2
              ? [
                  `${root}/runtime/annotations/annotation-overlay/index.js`,
                  `${root}/widgets/lf-used.js`,
                  `${root}/page/widgets/lf-page.js`,
                  `${root}/vendor/widget.js`,
                ]
              : []),
          ].sort(),
        );
        // What the documents ask for as they open is there compressed too, as it ships.
        const layer = `examples/study/revisions/${root.split("/").at(-1)}`;
        const compressed = join(assets, "_leaf", "br", layer);
        const startup = [
          "leaf.css",
          "runtime/chrome.css",
          "registry.json",
          ...links.map(([url]) => url.slice(root.length + 1)),
        ];
        const written = await readdir(compressed, {
          recursive: true,
          withFileTypes: true,
        });
        expect(
          written
            .filter((file) => file.isFile())
            .map((file) => relative(compressed, join(file.parentPath, file.name)))
            .sort(),
        ).toEqual(startup.sort());
        for (const name of startup)
          expect(
            brotliDecompressSync(await readFile(join(compressed, name))).toString(),
          ).toBe(await readFile(join(assets, layer, name), "utf8"));
      }
    }
    for (const [path, source] of modules) {
      if (!path.includes("/vendor/") && !path.includes("/page/")) continue;
      expect(await readFile(path, "utf8")).toBe(source);
    }
  } finally {
    await rm(directory, { recursive: true });
  }
}, 30_000);
