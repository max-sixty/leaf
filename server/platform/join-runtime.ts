/**
 * Joins the browser runtime's modules into fewer files, in `dist/kernel/`. A browser asks
 * a plain HTTP address for six files at a time, and the runtime is hundreds of modules,
 * so on a phone away from home most of a page's first wait is for them.
 *
 * `build.ts` runs this for an installed copy, and `leaf-dev site distribution` for the one
 * leaf.page installs. A server serves the joined copy while `kernel.json` matches the
 * source (`readKernelIfCurrent`, `serving/runtime.ts`), and otherwise the modules.
 *
 * What a document, a package or a check imports keeps its address, and shares one
 * instance of each module with the rest. Vendor modules and widgets are served as they
 * are, since a layer may replace them.
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { OVERLAY, runtimeEntries } from "./runtime-entries";

// What a page starts from, and what only Leaf's own checks import.
const roots = [
  "leaf.js",
  OVERLAY,
  "runtime/check-api.js",
  "runtime/annotations/annotation-overlay/check-api.js",
];

// What the runtime's other entries export, in one file.
const EXPORTS = "runtime/exports.js";

const REGISTRY = "runtime/kernel-registry.json";

/** JavaScript for a value `runtime/state/kernel-facts.js` exports, which puts the few
 * facts the browser reads in the joined copy rather than the whole kernel registry. */
const literal = (value: unknown) => {
  const code =
    value instanceof RegExp
      ? String(value)
      : value instanceof Set
        ? `new Set(${JSON.stringify([...value])})`
        : JSON.stringify(value);
  if (!Bun.deepEquals((0, eval)(`(${code})`), value, true))
    throw new Error(`kernel-facts.js exports a value with no literal here: ${code}`);
  return code;
};

/**
 * Join the modules in the working directory, a `browser/`, into the folder `to`. Bun
 * writes each module's path from there into the files and names them by their contents,
 * so the result is the same wherever Leaf is installed.
 */
export const joinRuntime = async (to: string) => {
  const modules = ["runtime", "vendor", "widgets"].flatMap((folder) =>
    fs
      .readdirSync(folder, { encoding: "utf8", recursive: true })
      .filter((name) => name.endsWith(".js"))
      .map((name) => `${folder}/${name}`),
  );
  // Read before the build, so an edit during it leaves the joined copy unused.
  const inputs = Object.fromEntries(
    ["leaf.js", REGISTRY, ...modules].map((file) => [
      file,
      createHash("sha256").update(fs.readFileSync(file)).digest("hex"),
    ]),
  );
  const scanner = new Bun.Transpiler({ loader: "js" });
  const nativeImports = modules
    .filter((file) => !file.startsWith("runtime/"))
    .flatMap((file) =>
      scanner
        .scanImports(fs.readFileSync(file))
        .map((each) => path.resolve("/", path.dirname(file), each.path).slice(1)),
    )
    .filter((file) => file.startsWith("runtime/"));
  const factsFile = "runtime/state/kernel-facts.js";
  const facts = Object.entries(
    (await import(path.resolve(factsFile))) as Record<string, unknown>,
  ).map(([name, value]) => `export const ${name} = ${literal(value)};`);
  // Bun writes a chunk for each set of entries that shares modules, so were every entry
  // one of the build's, a page would fetch dozens of small ones. Those a page only takes
  // exports from share one file, and each one's address re-exports its names from there.
  const addresses = [...new Set([...runtimeEntries, ...nativeImports])]
    .filter((file) => !roots.includes(file))
    .map((file, at) => {
      const { exports } = scanner.scan(fs.readFileSync(file));
      const from = path.relative(path.dirname(file), EXPORTS);
      return {
        file,
        shared: `export { ${exports.map((name) => `${name} as ${name}_${at}`)} } from "${path.resolve(file)}";`,
        own: `export { ${exports.map((name) => `${name}_${at} as ${name}`)} } from "./${from}";`,
      };
    });
  const { metafile, outputs } = await Bun.build({
    entrypoints: [...roots, EXPORTS].map((file) => path.resolve(file)),
    files: { [path.resolve(EXPORTS)]: addresses.map(({ shared }) => shared).join("") },
    root: ".",
    target: "browser",
    splitting: true,
    // Bun's preloading adds elements to the page's head.
    modulePreload: false,
    external: ["/vendor/*", "/widgets/*"],
    naming: { entry: "[dir]/[name].[ext]", chunk: "runtime/bundle-[hash].[ext]" },
    metafile: true,
    plugins: [
      {
        name: "kernel-facts",
        setup: (build) =>
          void build.onLoad({ filter: /\/kernel-facts\.js$/ }, () => ({
            contents: facts.join("\n"),
          })),
      },
    ],
  });
  const replaces = Object.keys(inputs).filter(
    (file) => file === REGISTRY || file in metafile!.inputs,
  );
  const files = [
    ...outputs.map((output) => [output.path, output] as const),
    ...addresses.map(({ file, own }) => [file, new Blob([own])] as const),
  ];

  // Whole before a server can find it.
  const made = `${to}.tmp`;
  try {
    fs.rmSync(made, { recursive: true, force: true });
    for (const [name, content] of files) {
      const file = path.join(made, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, new Uint8Array(await content.arrayBuffer()), {
        flush: true,
      });
    }
    fs.writeFileSync(`${made}/kernel.json`, JSON.stringify({ inputs, replaces }), {
      flush: true,
    });
    fs.renameSync(made, to);
  } finally {
    fs.rmSync(made, { recursive: true, force: true });
  }
};

if (import.meta.main) await joinRuntime("../dist/kernel");
