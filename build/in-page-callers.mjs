/**
 * The Python a test calls a module of `tests/in_page/` through.
 *
 * Each value `tests/in_page/name.ts` exports gets a Python name in snake case in
 * `tests/in_page/name.py`, bound to run it in the page (`bind` in
 * tests/browser_sources.py), so `ty` refuses a call to a function the module no
 * longer exports. `build/typescript.mjs` writes these beside the JavaScript it
 * compiles, and checks them the same way.
 */
import { parseSync } from "oxc-parser";

const snake = (name) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

/** The Python module that binds each value `source`, the module `name`, exports. */
export function pythonCallers(source, name, banner) {
  const module = name.replace(/^.*\//, "").replace(/\.ts$/, "");
  const { module: facts, errors } = parseSync(name, source);
  if (errors.length) throw new Error(`${name}: ${errors[0].message}`);
  const exported = facts.staticExports
    .flatMap(({ entries }) => entries)
    .filter((entry) => !entry.isType && entry.exportName.kind === "Name")
    .map((entry) => entry.exportName.name);
  return [
    banner,
    `"""The functions ${module}.ts exports, run in a page."""`,
    "",
    "from browser_sources import bind",
    "",
    ...exported.map(
      (exportName) =>
        `${snake(exportName)} = bind(${JSON.stringify(module)}, ${JSON.stringify(exportName)})`,
    ),
    "",
  ].join("\n");
}
