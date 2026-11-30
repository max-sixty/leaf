/* The file a served page answers a composed module specifier with.

   A served page answers the runtime's modules at `/runtime/…`, its vendored bundles at
   `/vendor/…` and its widget modules at `/widgets/…`. Each of those three is a composed
   directory rather than one place on disk: the layer's own, then every selected
   package's, the last to hold a name winning (`composed_dir_files` in `layer.py`). A
   bundle in particular lives in the package whose widget imports it, so mapping
   `/vendor/` onto the layer's half alone would send a widget to a path that never held
   its bundle. Relative imports start from the importing module's served path, so
   an entry in a package can share chunks with a runtime entry. No test selects
   packages, so the composition here is every bundled one. */

import { existsSync, readdirSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const PACKAGES = at("../packages");
// The composed directories' roots, the last to hold a name winning.
export const ROOTS = [
  at("../browser"),
  ...readdirSync(PACKAGES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${PACKAGES}/${entry.name}`)
    .sort(),
];

const composed = /^\/(runtime|vendor|widgets)\//;

// The absolute file path, or undefined for an import outside the composition.
export function served(specifier, parentURL) {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    if (!parentURL?.startsWith("file:")) return;
    const parent = fileURLToPath(parentURL);
    const root = ROOTS.find((root) => parent.startsWith(`${root}/`));
    if (!root) return;
    const from = parent.slice(root.length);
    if (!composed.test(from)) return;
    specifier = posix.resolve(posix.dirname(from), specifier);
  }
  if (composed.test(specifier))
    return ROOTS.map((root) => root + specifier).findLast(existsSync);
}

// A runtime or package module's `.ts` source when one exists beside its compiled `.js`.
export function typescriptSource(file) {
  if (!file.endsWith(".js")) return file;
  const root = ROOTS.find((base) => file.startsWith(`${base}/`));
  if (!root || file.startsWith(`${root}/vendor/`)) return file;
  const source = `${file.slice(0, -3)}.ts`;
  return existsSync(source) ? source : file;
}
