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
import { runtimeEntries } from "./runtime-entries";

// What only Leaf's own checks import.
const checkEntries = ["runtime/annotations/annotation-overlay/check-api.js"];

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
  const { metafile, outputs } = await Bun.build({
    entrypoints: [
      ...new Set([...runtimeEntries, ...checkEntries, ...nativeImports]),
    ].map((file) => `./${file}`),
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
  const replaces = [...Object.keys(metafile!.inputs), REGISTRY];

  // Whole before a server can find it.
  const made = `${to}.tmp`;
  try {
    fs.rmSync(made, { recursive: true, force: true });
    for (const output of outputs) {
      const file = path.join(made, output.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, new Uint8Array(await output.arrayBuffer()), {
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
