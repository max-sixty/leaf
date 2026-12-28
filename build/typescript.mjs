#!/usr/bin/env node
/**
 * Compile Leaf's TypeScript modules to the JavaScript a page loads.
 *
 * A module of the runtime, of a bundled package, or of the code and widgets the suite
 * and `leaf-dev` put in a page may be written as `name.ts`. Beside it stands `name.js`,
 * which this module writes and the tree commits, so a page, an install from git, the
 * tests and the kernel compiler read JavaScript as before and nothing on a user's
 * machine compiles. A `.js` whose first line starts with this module's banner is its
 * output; every other `.js` is written by hand. Package authors still write plain
 * JavaScript, which Leaf serves as written.
 *
 * Compiling strips the types (amaro's `transformSync` in `strip-only` mode), so a
 * source holds only syntax that erases (`erasableSyntaxOnly`), trims trailing spaces,
 * and puts the banner inline on line 1. Every line of the output stands at its exact
 * line in the `.ts` source, so stack traces and breakpoints line up 1:1 with no source
 * map. Node's own `stripTypeScriptTypes` runs the amaro bundled with that Node
 * release, and amaro releases differ in how they blank a non-ASCII character inside a
 * type, such as a `✕` in a field's doc comment: releases before 1.2 write non-ASCII
 * whitespace of the same byte length, and later ones ASCII spaces. The lock pins
 * amaro, so every Node that runs the build writes the same bytes. `oxfmt`
 * (`oxfmt.config.ts`) and eslint read the `.ts` sources and ignore the compiled `.js`
 * outputs; knip and dependency-cruiser read the compiled `.js`.
 *
 * Run `node build/typescript.mjs [DIRECTORY]` to write every changed output after an
 * edit, as the pre-commit hook does; `node build/typescript.mjs --ensure [DIRECTORY]` updates stale
 * or missing outputs in place and removes orphans while refusing any `.js` that lacks
 * the compiled banner or was modified after its `.ts` (used by dev/test entrypoints);
 * `node build/typescript.mjs --check [DIRECTORY]` checks the
 * freshness of this tree's outputs, or of a copy's such as a `leaf-dev` arm, without
 * writing; `node build/typescript.mjs --list [DIRECTORY]` prints the `.ts` module paths;
 * `pnpm run build:browser` writes them too, and `pnpm run check:browser` refuses a
 * stale, diverged or orphaned one. A merge or rebase can bring a change to a compiled
 * `.js` from a branch that predates its `.ts`; carry that change into the `.ts`
 * before rebuilding, since the rebuild would drop it.
 */
import { existsSync } from "node:fs";
import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "amaro";
import { pythonCallers } from "./in-page-callers.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

/** The layer's directory, then each package's in name order. */
export const sourceRoots = async (directory) => [
  "browser",
  ...(await readdir(path.join(directory, "packages"), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => `packages/${name}`)
    .sort(),
];

/** The in-page code `leaf_dev` runs, which its Python calls by name through a `.py`
 * written beside each module it calls (build/in-page-callers.mjs). */
const PYTHON_IN_PAGE = "dev/leaf_dev/in_page";
/** The code the suite and `leaf-dev` run in a page under test. A copy of the tree
 * without them, such as a harness's plugin payload, has none. */
const IN_PAGE = ["tests/in_page", PYTHON_IN_PAGE];
/** The widgets the suite serves in a page under test: its fixture packages' modules,
 * and the modules a test lays into a page's own package (tests/AGENTS.md). */
const TEST_WIDGETS = ["tests/fixtures/widgets", "tests/fixtures/packages"];

/** Every module file with `suffix` under the layer, the packages, the in-page code
 * and the suite's widgets, by its path from `directory`, sorted. The bundles in a
 * root's `vendor/` and the type check's `browser/types/` hold none, and Bun runs a
 * package's `scripts/` as written. */
async function modulesEndingWith(suffix, directory) {
  const modules = [];
  const pageCode = [...IN_PAGE, ...TEST_WIDGETS].filter((base) =>
    existsSync(path.join(directory, base)),
  );
  for (const base of [...(await sourceRoots(directory)), ...pageCode])
    for (const entry of await readdir(path.join(directory, base), {
      recursive: true,
    })) {
      const name = `${base}/${entry.split(path.sep).join("/")}`;
      if (
        name.endsWith(suffix) &&
        !name.startsWith(`${base}/vendor/`) &&
        !name.startsWith(`${base}/scripts/`) &&
        !name.startsWith("browser/types/")
      )
        modules.push(name);
    }
  return modules.sort();
}

/** Every TypeScript module, by its path from `directory`, sorted. */
export const typescriptModules = async (directory = root) =>
  (await modulesEndingWith(".ts", directory)).filter((name) => !name.endsWith(".d.ts"));

/** Every compiled `.js` output path corresponding to a TypeScript module, sorted. */
export const compiledModules = async (directory = root) =>
  (await typescriptModules(directory)).map((name) => name.replace(/\.ts$/, ".js"));

/** The first line of each output `build/typescript.mjs` writes for `source`, a `.js`
 * or, for `leaf_dev`'s in-page code, the `.py` that calls it. */
const banner = (source, extension = ".js") => {
  const words = `Compiled from ${path.posix.basename(source)} by build/typescript.mjs; edit that file.`;
  return extension === ".py" ? `# ${words}` : `/* ${words} */`;
};
const sourceOf = (name) => name.replace(/\.(js|py)$/, ".ts");

/** The JavaScript a page loads for the TypeScript module at `name`. Putting the
 * banner inline on line 1 preserves exact 1:1 line numbers with the `.ts` source;
 * trimming trailing spaces and trailing blank lines keeps the output clean for
 * whitespace hooks without moving any code line. */
export function compile(source, name) {
  const stripped = transformSync(source, { mode: "strip-only" }).code.replace(
    /[ \t]+$/gm,
    "",
  );
  const newline = stripped.indexOf("\n");
  const first = newline === -1 ? stripped : stripped.slice(0, newline);
  const rest = newline === -1 ? "" : stripped.slice(newline);
  const head = first ? `${banner(name)} ${first}` : banner(name);
  const output = head + rest;
  return (output.endsWith("\n") ? output : `${output}\n`).replace(/\n+$/, "\n");
}

/** Each compiled module's path and bytes. */
export async function typescriptOutputs(directory = root) {
  const outputs = new Map();
  for (const name of await typescriptModules(directory)) {
    const source = await readFile(path.join(directory, name), "utf8");
    outputs.set(name.replace(/\.ts$/, ".js"), Buffer.from(compile(source, name)));
    const callers =
      name.startsWith(`${PYTHON_IN_PAGE}/`) &&
      pythonCallers(source, name, banner(name, ".py"));
    if (callers) outputs.set(name.replace(/\.ts$/, ".py"), Buffer.from(callers));
  }
  return outputs;
}

/** Whether `code`, the module `name`, is one this build compiled: its first line starts
 * with the banner naming the TypeScript beside it. */
const compiledModule = (name, code) =>
  String(code).startsWith(banner(sourceOf(name), path.extname(name)));

/** Every compiled module in `directory` that `outputs` doesn't hold: each `.js` whose
 * first line names the TypeScript it was compiled from, once that source is gone. */
export async function staleCompiledModules(outputs, directory = root) {
  const stale = [];
  const written = await modulesEndingWith(".js", directory);
  if (existsSync(path.join(directory, PYTHON_IN_PAGE)))
    for (const entry of await readdir(path.join(directory, PYTHON_IN_PAGE)))
      if (entry.endsWith(".py")) written.push(`${PYTHON_IN_PAGE}/${entry}`);
  for (const name of written)
    if (
      !outputs.has(name) &&
      compiledModule(name, await readFile(path.join(directory, name), "utf8"))
    )
      stale.push(name);
  return stale;
}

/** The error header when a compiled `.js` on disk differs from what its `.ts` compiles to. */
const DIVERGED_MESSAGE =
  "A compiled module differs from what the TypeScript beside it compiles to. Move any change made in the .js, by hand or by a merge, into the .ts, then run `node build/typescript.mjs`:";

function readOutput(file) {
  return readFile(file).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
}

/** Throw with missing or outdated outputs and `orphaned` files under `staleMessage`.
 * A compiled module that differs from its source gets its own repair instructions. */
export async function checkGeneratedFiles(
  outputs,
  directory,
  staleMessage,
  orphaned = [],
) {
  const stale = [...orphaned];
  const diverged = [];
  for (const [name, expected] of outputs) {
    const actual = await readOutput(path.join(directory, name));
    if (actual?.equals(expected)) continue;
    if (actual && compiledModule(name, expected)) diverged.push(name);
    else stale.push(name);
  }
  const problems = [];
  if (diverged.length) problems.push(`${DIVERGED_MESSAGE}\n${diverged.join("\n")}`);
  if (stale.length) problems.push(`${staleMessage}:\n${stale.join("\n")}`);
  if (problems.length) throw new Error(problems.join("\n\n"));
}

/** Check that every compiled module matches its TypeScript source and none is
 * orphaned, throwing with the paths that need attention. */
export async function checkTypescriptOutputs(directory = root) {
  const outputs = await typescriptOutputs(directory);
  await checkGeneratedFiles(
    outputs,
    directory,
    "Missing or orphaned compiled TypeScript outputs; run `node build/typescript.mjs`",
    await staleCompiledModules(outputs, directory),
  );
}

/** Write missing or changed compiled outputs in `directory` and remove orphaned ones.
 * When `allowOverwrite` is false (`--ensure`), refuses before writing anything if a
 * differing `.js` lacks the compiled banner or has a newer mtime than its `.ts` source
 * (so hand edits or merges in `.js` are never silently clobbered). */
export async function writeTypescriptOutputs(
  directory = root,
  { allowOverwrite = false } = {},
) {
  const outputs = await typescriptOutputs(directory);
  const diverged = [];
  const writes = [];
  for (const [name, expected] of outputs) {
    const destination = path.join(directory, name);
    const existing = await readOutput(destination);
    if (existing?.equals(expected)) continue;
    if (!allowOverwrite && existing !== null) {
      const source = path.join(directory, sourceOf(name));
      const [jsStat, tsStat] = await Promise.all([
        stat(destination, { bigint: true }),
        stat(source, { bigint: true }),
      ]);
      if (!compiledModule(name, existing) || jsStat.mtimeNs > tsStat.mtimeNs) {
        diverged.push(name);
        continue;
      }
    }
    writes.push([destination, expected]);
  }
  if (diverged.length) throw new Error(`${DIVERGED_MESSAGE}\n${diverged.join("\n")}`);
  for (const name of await staleCompiledModules(outputs, directory))
    await rm(path.join(directory, name));
  for (const [destination, bytes] of writes) await writeFile(destination, bytes);
}

/** Update missing or out-of-date compiled outputs in `directory` and remove orphaned
 * ones, refusing before writing anything if a differing `.js` was hand-edited or lacks
 * the compiled banner. */
export async function ensureTypescriptOutputs(directory = root) {
  await writeTypescriptOutputs(directory, { allowOverwrite: false });
}

/** Write every changed output, and remove each compiled module whose source is gone.
 * Each form takes the tree to work on, this checkout by default, so a caller can run
 * this checkout's build, with its dependencies, against another checkout. */
async function main(args) {
  if (args[0] === "--check" && args.length <= 2) {
    await checkTypescriptOutputs(args[1] ?? root);
    return;
  }
  if (args[0] === "--ensure" && args.length <= 2) {
    await ensureTypescriptOutputs(args[1] ?? root);
    return;
  }
  if (args[0] === "--list" && args.length <= 2) {
    for (const name of await typescriptModules(args[1] ?? root)) console.log(name);
    return;
  }
  if (args.length > 1 || args[0]?.startsWith("--"))
    throw new Error(
      "Usage: node build/typescript.mjs [DIRECTORY|--check [DIRECTORY]|--ensure [DIRECTORY]|--list [DIRECTORY]]",
    );
  await writeTypescriptOutputs(args[0] ?? root, { allowOverwrite: true });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
