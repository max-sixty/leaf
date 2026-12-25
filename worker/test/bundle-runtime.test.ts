import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { URL, fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

import { parseSync } from "oxc-parser";
import { afterEach, describe, expect, it } from "vitest";

import { publicRuntimeEntries, runtimeEntries } from "../../build/runtime-bundle.mjs";
import { bundleLayer, bundleSite } from "../bundle-runtime.mjs";

const temporary: string[] = [];

/** The names a module exports, as its own text states them. */
async function exportsOf(path: string) {
  const { module } = parseSync(path, await readFile(path, "utf8"));
  return module.staticExports
    .flatMap(({ entries }) => entries.map(({ exportName }) => exportName.name))
    .sort();
}

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true })));
});

describe("published runtime bundle", () => {
  it("bundles every captured layer without absorbing shared page modules", async () => {
    const directory = await mkdtemp(join(tmpdir(), "leaf-revision-bundles-"));
    temporary.push(directory);
    const assetRoot = "/_leaf-release/release/study";
    await mkdir(join(directory, "_leaf"));
    await writeFile(
      join(directory, "_leaf", "site.json"),
      JSON.stringify({ pages: { "/examples/study": { assets: assetRoot } } }),
    );
    const revisions = ["r1-1111111111111111", "r2-2222222222222222"];
    for (const revision of revisions) {
      const layer = join(directory, "examples", "study", "revisions", revision);
      const root = `${assetRoot}/revisions/${revision}`;
      for (const sub of ["runtime", "widgets", "page", "vendor"]) {
        await mkdir(join(layer, sub), { recursive: true });
      }
      await writeFile(
        join(layer, "leaf.js"),
        `import { state } from "${root}/page/state.js"; import { moduleUrl, prose } from "${root}/runtime/url.js"; console.log(state, moduleUrl, prose, import.meta.url);`,
      );
      await writeFile(
        join(layer, "runtime", "url.js"),
        'export const moduleUrl = import.meta . url; export const prose = "import.meta.url";',
      );
      // Every runtime module the bundler keeps as an entry, by its own list.
      for (const entry of runtimeEntries.filter((path) => path !== "leaf.js")) {
        await mkdir(dirname(join(layer, entry)), { recursive: true });
        await writeFile(join(layer, entry), `export const revision = "${revision}";`);
      }
      await writeFile(
        join(layer, "runtime", "check-api.js"),
        'export { moduleUrl, prose } from "./url.js"; export const ownUrl = import.meta.url;',
      );
      await writeFile(
        join(layer, "widgets", "lf-study.js"),
        `import { state } from "${root}/page/state.js"; console.log(state);`,
      );
      await writeFile(
        join(layer, "page", "state.js"),
        `export const state = { revision: "${revision}" };`,
      );
      await writeFile(join(layer, "vendor", "effect-ui.js"), "export {};");
    }

    await bundleSite(directory);

    for (const revision of revisions) {
      const layer = join(directory, "examples", "study", "revisions", revision);
      const root = `${assetRoot}/revisions/${revision}`;
      for (const entry of ["leaf.js", "widgets/lf-study.js"]) {
        const bundled = await readFile(join(layer, entry), "utf8");
        expect(bundled).toContain(`from"${root}/page/state.js"`);
        expect(bundled).not.toContain("revision:");
      }
      // Execute the emitted module so the check is independent of minifier syntax.
      const entry = pathToFileURL(join(layer, "runtime", "check-api.js")).href;
      const urls = JSON.parse(
        execFileSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `globalThis.location = {origin: "https://leaf.invalid"}; console.log(JSON.stringify(await import(${JSON.stringify(entry)})));`,
          ],
          { encoding: "utf8" },
        ),
      );
      expect(urls).toEqual({
        ownUrl: `https://leaf.invalid${root}/runtime/check-api.js`,
        moduleUrl: `https://leaf.invalid${root}/runtime/url.js`,
        prose: "import.meta.url",
      });
      expect(await readFile(join(layer, "page", "state.js"), "utf8")).toBe(
        `export const state = { revision: "${revision}" };`,
      );
      expect(
        await readFile(join(layer, "runtime", "transport", "server-client.js"), "utf8"),
      ).toContain(revision);
      // Nothing here names Effect UI, so a second instance can't be loaded.
      expect(await readdir(join(layer, "vendor"))).toEqual([]);
    }
  });

  it("collapses the production runtime's static modules", async () => {
    const directory = await mkdtemp(join(tmpdir(), "leaf-runtime-"));
    try {
      // The production layer is the one a prepared installation composes for a page
      // and serves beside its runtime, as the live shell publishes a revision.
      const install = join(directory, "install");
      execFileSync(
        "uv",
        ["run", "leaf-dev", "site", "distribution", "--output", install],
        {
          cwd: fileURLToPath(new URL("../..", import.meta.url)),
        },
      );
      const runtime = join(directory, "layer");
      execFileSync(join(install, "bin", "leaf"), ["page", "init", runtime], {
        env: { ...process.env, XDG_STATE_HOME: join(directory, "state") },
      });
      execFileSync(
        "bun",
        [
          "--no-install",
          "--no-env-file",
          "--config=/dev/null",
          `--tsconfig-override=${join(install, "server", "vendor", "tsconfig.json")}`,
          "-e",
          [
            'import { mkdirSync, writeFileSync } from "node:fs";',
            'import { dirname, join } from "node:path";',
            'import { BunServices } from "@effect/platform-bun";',
            'import { Effect } from "effect";',
            `import { readLayerPackages, readLayerRecord } from ${JSON.stringify(join(install, "server", "source", "layer.ts"))};`,
            `import { composeLayerFiles } from ${JSON.stringify(join(install, "server", "source", "layer-sheets.ts"))};`,
            `import { ServingRuntime } from ${JSON.stringify(join(install, "server", "serving", "runtime.ts"))};`,
            "const page = process.argv[1];",
            "const program = Effect.gen(function* () {",
            "  const record = yield* readLayerRecord(page);",
            '  if (record === null) throw new Error("missing layer record");',
            "  const packages = yield* readLayerPackages(record, page);",
            "  const layer = yield* composeLayerFiles(packages);",
            "  const rt = yield* ServingRuntime;",
            "  for (const [logical, resource] of rt.resources(layer)) {",
            '    const target = join(page, logical.replace(/^\\/+/, ""));',
            "    mkdirSync(dirname(target), { recursive: true });",
            "    writeFileSync(target, resource.data);",
            "  }",
            "}).pipe(Effect.provide(ServingRuntime.layer), Effect.provide(BunServices.layer));",
            "await Effect.runPromise(program);",
          ].join("\n"),
          runtime,
        ],
        { env: { ...process.env, XDG_STATE_HOME: join(directory, "state") } },
      );

      const output = join(directory, "bundled");
      await bundleLayer(runtime, "/published/layer", output);
      const bundled = await readFile(join(output, "leaf.js"), "utf8");
      expect(
        await readFile(join(output, "runtime", "records", "media.js"), "utf8"),
      ).toBeTruthy();
      expect(
        await readFile(
          join(output, "runtime", "transport", "server-client.js"),
          "utf8",
        ),
      ).toBeTruthy();
      const verifier = await readFile(
        fileURLToPath(
          new URL("../../dev/leaf_dev/in_page/website.js", import.meta.url),
        ),
        "utf8",
      );
      const imported = [
        ...verifier.matchAll(/new URL\("\/runtime\/([^"]+)\.js", document\.baseURI\)/g),
      ];
      expect(imported.length).toBeGreaterThan(0);
      for (const [, name] of imported) {
        expect(
          await readFile(join(output, "runtime", `${name}.js`), "utf8"),
          `the browser verifier imports bundled runtime/${name}.js`,
        ).toBeTruthy();
      }
      expect(bundled).not.toMatch(/from"\.\/runtime\/(?!bundle-)/);
      const modules = (directory: string) =>
        readdir(directory, { recursive: true }).then((files) =>
          files.filter((file) => file.endsWith(".js")),
        );
      const effectImport = /from ?"[^"]*effect-ui\.js"/;
      for (const file of await modules(output))
        expect(
          await readFile(join(output, file), "utf8"),
          `${file} loads a second Effect UI`,
        ).not.toMatch(effectImport);
      // A widget's runtime imports are compiled chunks, never the public module URL.
      // The compiled widget-api.js entry can be one of them, holding modules the
      // compiler merged into it.
      expect(
        await readFile(join(output, "widgets", "lf-suggestion.js"), "utf8"),
      ).not.toMatch(/"(?:\/published\/layer)?\/runtime\//);

      // A page's own module is published as written, so each public module it may import
      // answers at its address with every export the unbundled one has.
      await mkdir(join(runtime, "page"), { recursive: true });
      await writeFile(
        join(runtime, "page", "own.js"),
        'import { Effect } from "/vendor/effect-ui.js"; window.own = Effect;',
      );
      const own = join(directory, "own");
      await bundleLayer(runtime, "/published/layer", own);
      for (const path of [...publicRuntimeEntries, "vendor/effect-ui.js"])
        expect(await exportsOf(join(own, path)), path).toEqual(
          await exportsOf(join(runtime, path)),
        );
      // The runtime shares that page's one instance.
      for (const file of await modules(own))
        expect(await readFile(join(own, file), "utf8"), file).not.toMatch(effectImport);
    } finally {
      // Keep the build inputs until the operation finishes, even if the test times out.
      await rm(directory, { recursive: true });
    }
  }, 60_000);
});
