/** The joined runtime shares one state instance with native package modules. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "vitest";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { OVERLAY, runtimeEntries } from "./runtime-entries";

const script = join(import.meta.dirname, "join-runtime.ts");

/** The files joined from one layer, by layer path. */
const joined = async (layer: string) => {
  execFileSync("bun", [script], { cwd: layer });
  const kernel = join(layer, "../dist/kernel");
  const files = new Map<string, Buffer>();
  for (const entry of await readdir(kernel, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) {
      const file = join(entry.parentPath, entry.name);
      files.set(file.slice(kernel.length + 1), await readFile(file));
    }
  await rm(kernel, { recursive: true });
  return files;
};

// The entries the fixture below writes a source of its own for, to follow state
// through them.
const traced = new Set([
  "leaf.js",
  OVERLAY,
  "runtime/transport/server-client.js",
  "runtime/records/media.js",
  "runtime/widget-api.js",
  "runtime/check-api.js",
]);
// Every other entry of the kernel's, such as the library's modules. A stub stands for
// each one the bundler lists, so a module that joins the public ones changes nothing
// here.
const library = runtimeEntries.filter((path) => !traced.has(path));
const besideLibrary = (paths: ReadonlyArray<string>) =>
  paths.filter((path) => !library.includes(path));

/** The runtime a Leaf serves with the kernel: the source minus what it replaces, with
 *  the vendor modules a page finds by its import map named where they stand. */
async function vendor(layer: string, kernel: Map<string, Buffer>, output: string) {
  await cp(layer, output, { recursive: true });
  const record = JSON.parse(kernel.get("kernel.json")!.toString());
  for (const path of record.replaces) await rm(join(output, path));
  for (const [path, bytes] of kernel) {
    if (path === "kernel.json") continue;
    await mkdir(dirname(join(output, path)), { recursive: true });
    await writeFile(
      join(output, path),
      bytes.toString().replaceAll('"/vendor/', `"${output}/vendor/`),
    );
  }
  return record;
}

test("the kernel preserves native packages and shared state", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "leaf-install-bundle-"));
  const layer = join(temporary, "input");
  const output = join(temporary, "output");
  const sources: Record<string, string> = {
    "leaf.js":
      'export { state } from "./runtime/state.js"; export const annotations = () => import("./runtime/annotations/annotation-overlay/index.js"); export const widget = () => import("/widgets/custom.js");',
    "runtime/state.js": "export const state = { clicks: 0, annotations: false };",
    "runtime/vendor-bridge.js": 'export { state } from "./state.js";',
    "runtime/widget-api.js": 'export { state } from "./state.js";',
    "runtime/check-api.js": 'export { state } from "./state.js";',
    "runtime/annotations/annotation-overlay/check-api.js":
      'export { state } from "../../state.js";',
    "runtime/records/media.js":
      'export { state } from "../state.js"; export { rendered } from "./framework.js";',
    "runtime/transport/server-client.js": 'export { state } from "../state.js";',
    "runtime/annotations/annotation-overlay/index.js":
      'import { state } from "../../state.js"; export { state }; state.annotations = true; export const vendor = () => import("/vendor/example.js");',
    "runtime/kernel-registry.json": JSON.stringify(kernelRegistry),
    "runtime/state/kernel-facts.js":
      'import kernel from "../kernel-registry.json" with { type: "json" }; export const PROTOCOL = kernel.$events.protocol;',
    "runtime/bootstrap.js": "(() => { window.boot = true; })();",
    "widgets/custom.js":
      'import { state } from "/runtime/widget-api.js"; state.clicks += 1;',
    "vendor/example.js": 'export { state } from "/runtime/vendor-bridge.js";',
    "vendor/effect-ui.js": "export const render = (strings) => strings.join('');\n",
    "runtime/records/framework.js":
      'export { rendered } from "./framework/render.js";\n',
    "runtime/records/framework/render.js":
      'import { render } from "/vendor/effect-ui.js";\nimport { state } from "../../state.js";\n\nexport const rendered = () => render([state]);\n',
    ...Object.fromEntries(
      library.map((path) => [path, `export const home = ${JSON.stringify(path)};\n`]),
    ),
  };
  try {
    for (const [path, source] of Object.entries(sources)) {
      await mkdir(dirname(join(layer, path)), { recursive: true });
      await writeFile(join(layer, path), source);
    }
    const kernel = await joined(layer);
    // A rebuild must reproduce every byte. Diffing whole bundles can exhaust memory.
    const rebuilt = await joined(layer);
    for (const [path, bytes] of kernel) assert(rebuilt.get(path)?.equals(bytes), path);
    assert.equal(rebuilt.size, kernel.size);
    const record = await vendor(layer, kernel, output);
    await writeFile(join(output, "package.json"), '{"type":"module"}');

    const leaf = await import(join(output, "leaf.js"));
    const api = await import(join(output, "runtime/widget-api.js"));
    const checks = await import(join(output, "runtime/check-api.js"));
    const overlayChecks = await import(
      join(output, "runtime/annotations/annotation-overlay/check-api.js")
    );
    assert.equal(leaf.state.annotations, false);
    assert.equal(checks.state, leaf.state);
    assert.equal(overlayChecks.state, leaf.state);
    const annotations = await leaf.annotations();
    assert.equal(leaf.state.annotations, true);
    const bridge = await import(join(output, "runtime/vendor-bridge.js"));
    assert.equal(api.state, leaf.state);
    assert.equal(bridge.state, leaf.state);
    assert.equal(annotations.state, leaf.state);
    api.state.clicks += 1;
    assert.equal(annotations.state.clicks, 1);

    // The kernel is runtime modules, one file of what they export and one chunk of what
    // they share; it absorbs the framework and leaves widgets, vendor modules, and the
    // classic scripts nothing imports native. Each library module keeps its own path, for
    // the package that imports it there, and exports there what it did.
    for (const path of library)
      assert.equal((await import(join(output, path))).home, path);
    assert.deepEqual(
      besideLibrary(
        [...kernel.keys()].sort().map((path) => path.replace(/bundle-\w+/, "bundle")),
      ),
      [
        "kernel.json",
        "leaf.js",
        "runtime/annotations/annotation-overlay/check-api.js",
        "runtime/annotations/annotation-overlay/index.js",
        "runtime/bundle.js",
        "runtime/check-api.js",
        "runtime/exports.js",
        "runtime/records/media.js",
        "runtime/transport/server-client.js",
        "runtime/vendor-bridge.js",
        "runtime/widget-api.js",
      ],
    );
    assert.deepEqual(Object.keys(record.inputs).sort(), Object.keys(sources).sort());
    assert.deepEqual(besideLibrary(record.replaces.sort()), [
      "leaf.js",
      "runtime/annotations/annotation-overlay/check-api.js",
      "runtime/annotations/annotation-overlay/index.js",
      "runtime/check-api.js",
      "runtime/kernel-registry.json",
      "runtime/records/framework.js",
      "runtime/records/framework/render.js",
      "runtime/records/media.js",
      "runtime/state.js",
      "runtime/transport/server-client.js",
      "runtime/vendor-bridge.js",
      "runtime/widget-api.js",
    ]);
    assert.match(kernel.get("leaf.js")!.toString(), /import\("\/widgets\/custom.js"\)/);
    const javascript = [...kernel]
      .filter(([path]) => path.endsWith(".js"))
      .map(([, bytes]) => bytes)
      .join("\n");
    // The framework shares the runtime's one state instance and the page's one Effect UI.
    assert.equal(javascript.split("clicks: 0").length - 1, 1);
    assert.match(javascript, /from "\/vendor\/effect-ui\.js"/);
    // A lazily imported vendor module stays native.
    assert.match(javascript, /import\("\/vendor\/example\.js"\)/);
  } finally {
    await rm(temporary, { recursive: true });
  }
});
