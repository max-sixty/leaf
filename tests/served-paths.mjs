/* The file a served page answers a composed module specifier with.

   A served page answers the runtime's modules at `/runtime/…`, its vendored bundles at
   `/vendor/…` and its widget modules at `/widgets/…`. Each of those three is a composed
   directory rather than one place on disk: the layer's own, then every selected
   package's, the last to hold a name winning (`server/source/layer-sheets.ts`). A
   bundle in particular lives in the package whose widget imports it, so mapping
   `/vendor/` onto the layer's half alone would send a widget to a path that never held
   its bundle. Relative imports start from the importing module's served path, so
   an entry in a package can share chunks with a runtime entry. No test selects
   packages, so the composition here is every bundled one. */

import { readdirSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { tsToJsName } from "../server/platform/ts-names.ts";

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

// Every file under the roots, by its served path and as itself. A test's modules ask after
// several hundred, and a look on disk for each, in every root, would take longer than
// running them.
const FILES = new Map();
const ON_DISK = new Set();
for (const root of ROOTS)
  for (const file of readdirSync(root, { recursive: true })) {
    const full = `${root}/${file}`;
    FILES.set(`/${file}`, full);
    ON_DISK.add(full);
    if (!file.startsWith("vendor/")) {
      const js = tsToJsName(file);
      if (js) FILES.set(`/${js}`, full);
    }
  }

// The absolute file path `specifier` names in the file `parent`, or undefined for an
// import outside the composition.
export function served(specifier, parent) {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const root = ROOTS.find((root) => parent.startsWith(`${root}/`));
    if (!root) return;
    const from = parent.slice(root.length);
    if (!composed.test(from)) return;
    specifier = posix.resolve(posix.dirname(from), specifier);
  }
  if (composed.test(specifier)) return FILES.get(specifier);
}

// A runtime or package module's `.ts` source when requested by its served `.js` path.
export function typescriptSource(file) {
  if (!file.endsWith(".js")) return file;
  const root = ROOTS.find((base) => file.startsWith(`${base}/`));
  if (!root || file.startsWith(`${root}/vendor/`)) return file;
  const source = `${file.slice(0, -3)}.ts`;
  return ON_DISK.has(source) ? source : file;
}
