#!/usr/bin/env node
/**
 * Build Leaf's committed browser outputs from locked contributor dependencies.
 * Invoke through pnpm run build:browser or check:browser; pnpm verifies that the
 * installed dependencies match the manifest and lock before either script runs.
 *
 * Run with --check to compare a fresh, typechecked build with committed bytes
 * without writing them. This module type-checks the runtime, builds the framework's
 * third-party packages, and writes and checks every other committed Node-built output
 * beside them: the third-party
 * stylesheets (`build/styles.mjs`), the page protocol's types, the event records and
 * the served state (`contract-types.mjs`), and the baseline its schemas are held to
 * (`protocol.mjs`), the third-party bundles and the runtime's table of their grammars
 * (`build/vendor.mjs`), and the JavaScript each TypeScript module
 * compiles to (`build/typescript.mjs`). The layer's `vendor/` and each
 * package's hold nothing else,
 * so a file there that no build writes is stale. Leaf installation, vendoring,
 * activation, and export never invoke this tool.
 * The compiler's layer paths are generated into `tsconfig.paths.json` from the
 * package directories, so its CLI and editors resolve the same installed modules.
 *
 * Third-party packages are minified builds from the lock and the adaptations in
 * `build/vendor.mjs`. Signals are the framework's own: the kernel compiles them in with
 * it (`runtime-bundle.mjs`). `shipped.mjs` decides whether each output's imports
 * resolve on every page and writes notices for the packages that reached them, as it
 * does for every vendored bundle.
 */
import { readFile, readdir, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "../esbuild.mjs";
import { contractTypes, protocolSchemas } from "./contract-types.mjs";
import { baselineSchemas, protocolBreaks } from "./protocol.mjs";
import { styleOutputs } from "../styles.mjs";
import { signalsPath } from "../runtime-bundle.mjs";
import { vendorOutputs, vendorTypePaths } from "../vendor.mjs";
import { bundledPackages, checkModule, licenseNotices } from "./shipped.mjs";
import {
  DIVERGED_MESSAGE,
  compiledModule,
  compiledOutputProblems,
  staleCompiledModules,
  typescriptOutputs,
} from "../typescript.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const assets = "browser";
/** The type check's configurations and the declarations of the bundles it reads. */
const typeRoot = "browser/types";
const compilerPathsFile = `${typeRoot}/tsconfig.paths.json`;
const packageRoot = "packages";

/** Package directories in deterministic order, shared by paths and build ownership. */
async function packageDirectories(directory) {
  return (
    await readdir(path.join(directory, packageRoot), { withFileTypes: true }).catch(
      missing,
    )
  )
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => `${packageRoot}/${name}`)
    .sort();
}

/** Compiler paths for the rooted URLs the layer serves, with the framework's bundles
 * typed from the packages they bundle. */
export async function compilerPaths(directory = root) {
  const roots = [assets, ...(await packageDirectories(directory))];
  const paths = {
    [`/${signalsPath}`]: ["./signals-core.d.ts"],
    ...Object.fromEntries(
      Object.entries(await vendorTypePaths()).map(([name, entries]) => [
        name,
        entries.map((entry) => path.relative(path.join(root, typeRoot), entry)),
      ]),
    ),
    ...Object.fromEntries(
      ["vendor", "widgets"].map((kind) => [
        `/${kind}/*`,
        roots.map((base) => path.posix.relative(typeRoot, `${base}/${kind}/*`)),
      ]),
    ),
    "/runtime/*": [path.posix.relative(typeRoot, `${assets}/runtime/*`)],
    "/checks/*": ["../../src/leaf/source/render-checks/*"],
  };
  return Buffer.from(`${JSON.stringify({ compilerOptions: { paths } }, null, 2)}\n`);
}

// Every schema a page's log at the current protocol relies on, and every record's,
// as it last stood (`protocol.mjs`). It is an output, so a build that passes moves it
// forward. A build refuses a change to it at the same protocol.
const baselineName = "build/browser/protocol-baseline.json";

// JSON with a key per line to `depth` levels and each value below on one line, so the
// baseline's diff names the event kinds and records a change moved.
function layout(value, depth, indent = "") {
  if (!depth || value === null || typeof value !== "object" || Array.isArray(value))
    return JSON.stringify(value);
  const inner = `${indent}  `;
  const entries = Object.entries(value).map(
    ([key, item]) =>
      `${inner}${JSON.stringify(key)}: ${layout(item, depth - 1, inner)}`,
  );
  return `{\n${entries.join(",\n")}\n${indent}}`;
}

async function protocolOutputs() {
  const schemas = await protocolSchemas(new URL("../../", import.meta.url));
  const baseline = JSON.parse(await readFile(path.join(root, baselineName), "utf8"));
  const held = baselineSchemas(schemas);
  const refused = protocolBreaks(baseline, held);
  if (refused.length)
    throw new Error(
      `Schemas changed at page protocol ${baseline.protocol}:\n${refused.join("\n")}\nUndo the change, or bump $events.protocol in browser/runtime/kernel-registry.json (for a record, set its since to the current protocol), then run pnpm run build:browser.`,
    );
  return {
    contract: await contractTypes(new URL("../../", import.meta.url), schemas),
    baseline: `${layout(held, 3)}\n`,
  };
}

// One strict program checks all maintained browser modules, including modules no
// entry point imports yet. Public bundle paths resolve through their source entries
// to the installed dependencies' declarations.
//
// TODO(2026-12-02): Once the Preact -> Effect Atom transition finishes, enable the
// remaining strictness flags (kept here because `tsconfig.json` must stay strict JSON
// for `check-json` and `build/browser/build.test.mjs`) and decode browser storage
// boundaries (`tab-store.ts`, `version-continuity.ts`, `drafts.ts`, `since-seen.ts`,
// `views.ts`) through `Schema.decodeUnknownOption`:
//   browser/types/tsconfig.json:
//     // "noImplicitReturns": true,
//     // "noImplicitOverride": true,
//   worker/tsconfig.json:
//     // "exactOptionalPropertyTypes": true,
//     // "noImplicitOverride": true,
function typecheck() {
  execFileSync(
    process.execPath,
    [
      path.join(root, "node_modules/typescript/bin/tsc"),
      "--project",
      `${typeRoot}/tsconfig.json`,
      "--pretty",
      "false",
    ],
    { cwd: root, stdio: "inherit" },
  );
}

export async function buildOutputs() {
  const paths = await compilerPaths();
  if (!(await readFile(path.join(root, compilerPathsFile))).equals(paths))
    throw new Error("Stale compiler paths; run pnpm run build:browser");
  const contractPath = path.join(root, typeRoot, "contract.d.ts");
  const protocol = await protocolOutputs();
  if ((await readFile(contractPath, "utf8")) !== protocol.contract)
    throw new Error("Stale protocol types; run pnpm run build:browser");
  typecheck();

  const outputs = new Map([
    [compilerPathsFile, paths],
    [baselineName, Buffer.from(protocol.baseline)],
  ]);
  const result = await build({
    absWorkingDir: root,
    entryPoints: {
      [signalsPath.slice("vendor/".length, -".js".length)]: "leaf:signals",
    },
    outdir: `${assets}/vendor`,
    plugins: [
      {
        name: "shared-signals",
        setup(build) {
          build.onResolve({ filter: /^leaf:signals$/ }, () => ({
            path: "signals",
            namespace: "leaf-signals",
          }));
          build.onLoad({ filter: /.*/, namespace: "leaf-signals" }, () => ({
            contents: 'export * from "@preact/signals-core";',
            resolveDir: root,
            loader: "js",
          }));
        },
      },
    ],
    platform: "browser",
    format: "esm",
    target: "es2022",
    bundle: true,
    minify: true,
    legalComments: "eof",
    metafile: true,
    write: false,
    logLevel: "silent",
  });
  for (const file of result.outputFiles) {
    const name = path.relative(root, file.path).split(path.sep).join("/");
    if (result.metafile.outputs[name].imports.length)
      throw new Error(`${name} imports another module`);
    checkModule(file.text, name);
    outputs.set(name, Buffer.from(file.contents));
  }
  outputs.set(
    `${assets}/vendor/signals-core.LICENSES.txt`,
    Buffer.from(licenseNotices("signals-core", bundledPackages(result.metafile, root))),
  );
  for (const producer of [styleOutputs, vendorOutputs, typescriptOutputs])
    for (const [name, bytes] of await producer()) outputs.set(name, bytes);
  return outputs;
}

const missing = (error) => {
  if (error.code !== "ENOENT") throw error;
  return [];
};

/**
 * The directories this build owns whole: the layer's `vendor/` and each package's.
 * Every file in them is an output, so one the build no longer writes is stale.
 */
async function ownedDirectories(directory) {
  return [
    `${assets}/vendor`,
    ...(await packageDirectories(directory)).map((base) => `${base}/vendor`),
  ];
}

export async function checkOutputs(outputs, directory = root) {
  // Compiled TypeScript outputs are checked by their owner, distinguishing a diverged
  // `.js` (hand-edited or merged) from a missing or orphaned one.
  const { stale, diverged } = await compiledOutputProblems(outputs, directory);
  for (const owned of await ownedDirectories(directory))
    for (const file of await readdir(path.join(directory, owned), {
      recursive: true,
      withFileTypes: true,
    }).catch(missing))
      if (file.isFile()) {
        const name = path
          .relative(directory, path.join(file.parentPath, file.name))
          .split(path.sep)
          .join("/");
        if (!outputs.has(name)) stale.push(name);
      }
  for (const [name, expected] of outputs) {
    if (compiledModule(name, expected)) continue;
    let actual;
    try {
      actual = await readFile(path.join(directory, name));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (!actual?.equals(expected)) stale.push(name);
  }
  const problems = [];
  if (diverged.length) problems.push(`${DIVERGED_MESSAGE}\n${diverged.join("\n")}`);
  if (stale.length)
    problems.push(
      `Stale browser output; rebuild it with \`pnpm install --frozen-lockfile && pnpm run build:browser\`:\n${stale.join("\n")}`,
    );
  if (problems.length) throw new Error(problems.join("\n\n"));
}

async function main(args) {
  const usage = "Usage: node build/browser/build.mjs [--check]";
  if (args.length === 1 && args[0] === "--help") {
    console.log(
      `${usage}\n\nBuild committed browser ESM, or check it without writing. Run pnpm install --frozen-lockfile first.`,
    );
    return;
  }
  if (args.length > 1 || (args.length && args[0] !== "--check")) throw new Error(usage);
  if (args[0] !== "--check") {
    await writeFile(path.join(root, compilerPathsFile), await compilerPaths());
    const { contract } = await protocolOutputs();
    await writeFile(path.join(root, typeRoot, "contract.d.ts"), contract);
  }
  const outputs = await buildOutputs();
  if (args[0] === "--check") await checkOutputs(outputs);
  else {
    for (const owned of await ownedDirectories(root))
      await rm(path.join(root, owned), { force: true, recursive: true });
    for (const name of await staleCompiledModules(outputs, root))
      await rm(path.join(root, name));
    for (const [name, bytes] of outputs) {
      const destination = path.join(root, name);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, bytes);
    }
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
