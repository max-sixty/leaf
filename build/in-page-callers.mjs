/**
 * The Python `leaf_dev` calls an in-page module through.
 *
 * For each module `CALLED` lists, every value `dev/leaf_dev/in_page/name.ts` exports
 * gets a Python name in snake case in `name.py` beside it, an `InPage` that runs it in
 * the page
 * (dev/leaf_dev/in_page/__init__.py), so `ty` refuses a call to a function the module
 * no longer exports. `build/typescript.mjs` writes these beside the JavaScript it
 * compiles, and checks them the same way.
 */
import { parseSync } from "oxc-parser";

const snake = (name) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

/** The modules `leaf_dev`'s Python imports; `dev/ts/` imports the rest itself. */
const CALLED = new Set(["drawn_quotes", "key_routes", "pane_regions"]);

/** The Python module that binds each value `source`, the module at `name` (its path
 * from the checkout's root), exports, or null for one no Python calls. */
export function pythonCallers(source, name, banner) {
  const module = name.replace(/^.*\//, "").replace(/\.ts$/, "");
  if (!CALLED.has(module)) return null;
  const served = name.replace(/\.ts$/, ".js");
  const { module: facts, errors } = parseSync(name, source);
  if (errors.length) throw new Error(`${name}: ${errors[0].message}`);
  const exported = facts.staticExports
    .flatMap(({ entries }) => entries)
    .filter((entry) => !entry.isType && entry.exportName.kind === "Name")
    .map((entry) => entry.exportName.name);
  const bound = new Map();
  for (const exportName of exported) {
    const python = snake(exportName);
    if (bound.has(python))
      throw new Error(
        `${name}: ${bound.get(python)} and ${exportName} would both be ${python} in Python`,
      );
    bound.set(python, exportName);
  }
  return [
    banner,
    `"""The functions ${module}.ts exports, run in a page."""`,
    "",
    "from leaf_dev.in_page import InPage",
    "",
    ...[...bound].map(
      ([python, exportName]) =>
        `${python} = InPage(${JSON.stringify(served)}, ${JSON.stringify(exportName)})`,
    ),
    "",
  ].join("\n");
}
