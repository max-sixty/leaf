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
import * as fs from "node:fs";
import * as path from "node:path";
import { hashKernelInputs, KERNEL_REGISTRY, kernelInputs } from "./compiled";
import { OVERLAY, runtimeEntries } from "./runtime-entries";
import { tsToJsName } from "./ts-names";

// What a page starts from, and what only Leaf's own checks import.
const roots = [
  "leaf.js",
  OVERLAY,
  "runtime/check-api.js",
  "runtime/annotations/annotation-overlay/check-api.js",
];

// What the runtime's other entries export, in one file.
const EXPORTS = "runtime/exports.js";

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
  const browserDir = process.cwd();
  const sources = kernelInputs(browserDir);
  const sourceOf = (logical: string): string => {
    const found = sources.get(logical);
    if (found === undefined) {
      throw new Error(`joinRuntime: missing source module for ${logical}`);
    }
    return found;
  };
  // Read before the build, so an edit during it leaves the joined copy unused.
  const inputs = hashKernelInputs(browserDir, sources);
  const jsScanner = new Bun.Transpiler({ loader: "js" });
  const tsScanner = new Bun.Transpiler({ loader: "ts" });
  const scannerFor = (file: string) => (file.endsWith(".ts") ? tsScanner : jsScanner);

  const nativeImports = [...sources.entries()]
    .filter(
      ([logical]) => logical.startsWith("vendor/") || logical.startsWith("widgets/"),
    )
    .flatMap(([logical, source]) =>
      scannerFor(source)
        .scanImports(fs.readFileSync(source))
        .map((each) => path.resolve("/", path.dirname(logical), each.path).slice(1)),
    )
    .filter((file) => file.startsWith("runtime/"));
  const factsFile = sourceOf("runtime/state/kernel-facts.js");
  const facts = Object.entries(
    (await import(path.resolve(factsFile))) as Record<string, unknown>,
  ).map(([name, value]) => `export const ${name} = ${literal(value)};`);
  // Bun writes a chunk for each set of entries that shares modules, so were every entry
  // one of the build's, a page would fetch dozens of small ones. Those a page only takes
  // exports from share one file, and each one's address re-exports its names from there.
  const addresses = [...new Set([...runtimeEntries, ...nativeImports])]
    .filter((file) => !roots.includes(file))
    .map((file, at) => {
      const source = sourceOf(file);
      const { exports } = scannerFor(source).scan(fs.readFileSync(source));
      const from = path.relative(path.dirname(file), EXPORTS);
      return {
        file,
        shared: `export { ${exports.map((name) => `${name} as ${name}_${at}`)} } from "${path.resolve(source)}";`,
        own: `export { ${exports.map((name) => `${name}_${at} as ${name}`)} } from "./${from}";`,
      };
    });
  const { metafile, outputs } = await Bun.build({
    entrypoints: [
      ...roots.map((file) => path.resolve(sourceOf(file))),
      path.resolve(EXPORTS),
    ],
    files: { [path.resolve(EXPORTS)]: addresses.map(({ shared }) => shared).join("") },
    root: ".",
    target: "browser",
    splitting: true,
    minify: true,
    // Bun's preloading adds elements to the page's head.
    modulePreload: false,
    external: ["/vendor/*", "/widgets/*"],
    naming: { entry: "[dir]/[name].[ext]", chunk: "runtime/bundle-[hash].[ext]" },
    metafile: true,
    plugins: [
      {
        name: "kernel-facts",
        setup: (build) =>
          void build.onLoad({ filter: /\/kernel-facts\.(?:js|ts)$/ }, () => ({
            contents: facts.join("\n"),
            loader: "js",
          })),
      },
    ],
  });
  const bundled = new Set(
    Object.keys(metafile!.inputs).map((file) => tsToJsName(file) ?? file),
  );
  const replaces = Object.keys(inputs).filter(
    (file) => file === KERNEL_REGISTRY || bundled.has(file),
  );
  const files = [
    ...outputs.map((output) => [output.path, output] as const),
    ...addresses.map(({ file, own }) => [file, new Blob([own])] as const),
  ];

  // Static JS dependencies of boot and overlay (chunks plus external `/vendor/*`
  // modules), so HTML can emit `<link rel="modulepreload">` before `leaf.js` runs.
  // `metafile.outputs` omits external `/vendor/*` imports, so scan the built outputs.
  const outputCode = new Map<string, string>();
  for (const output of outputs) {
    if (output.path.endsWith(".js")) {
      outputCode.set(path.posix.normalize(output.path), await output.text());
    }
  }
  const sourceOfLogical = (logical: string): string | undefined => {
    const built = outputCode.get(logical);
    if (built !== undefined) return built;
    const disk = sources.get(logical);
    return disk !== undefined && logical.startsWith("vendor/")
      ? fs.readFileSync(disk, "utf8")
      : undefined;
  };
  const staticImports = (logical: string): ReadonlyArray<string> => {
    const code = sourceOfLogical(logical);
    if (code === undefined) return [];
    const out: Array<string> = [];
    for (const imp of jsScanner.scanImports(code)) {
      if (imp.kind !== "import-statement") continue;
      if (imp.path.startsWith("/vendor/")) {
        out.push(imp.path.slice(1));
      } else if (imp.path.startsWith("./") || imp.path.startsWith("../")) {
        out.push(
          path.posix.normalize(path.posix.join(path.posix.dirname(logical), imp.path)),
        );
      }
    }
    return out;
  };
  const collectPreloads = (entry: string): ReadonlyArray<string> => {
    const seen = new Set<string>();
    const queue = [...staticImports(entry)];
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (next === entry || seen.has(next)) continue;
      if (next.startsWith("widgets/")) continue;
      seen.add(next);
      queue.push(...staticImports(next));
    }
    return [...seen];
  };
  const preloads: Record<string, ReadonlyArray<string>> = {
    "leaf.js": collectPreloads("leaf.js"),
    [OVERLAY]: collectPreloads(OVERLAY),
  };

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
    fs.writeFileSync(
      `${made}/kernel.json`,
      JSON.stringify({ inputs, replaces, preloads }),
      { flush: true },
    );
    fs.renameSync(made, to);
  } finally {
    fs.rmSync(made, { recursive: true, force: true });
  }
};

if (import.meta.main) await joinRuntime("../dist/kernel");
