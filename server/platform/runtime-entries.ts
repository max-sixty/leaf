/**
 * The runtime's modules that something outside it asks for by address, which every way of
 * joining the runtime keeps: an installed copy's (`join-runtime.ts`) and leaf.page's
 * (`build/runtime-bundle.ts`).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import kernel from "../../browser/runtime/kernel-registry.json" with { type: "json" };
import { servedNames } from "./ts-names.ts";

const browser = path.resolve(import.meta.dirname, "../../browser");
const { paths, prefixes } = kernel["$public-modules"];

/** The runtime's modules a page or package may import, by path under `browser/`. */
export const publicRuntimeEntries = [
  ...paths,
  ...prefixes.flatMap((prefix) =>
    servedNames(fs.readdirSync(path.join(browser, prefix)))
      .filter((name) => name.endsWith(".js"))
      .sort()
      .map((name) => prefix + name),
  ),
]
  .filter((name) => name.startsWith("/runtime/"))
  .map((name) => name.slice(1));

// What draws a page's annotations, which boot imports once it runs
// (`browser/leaf.ts`), unless the page presents its own.
export const OVERLAY = "runtime/annotations/annotation-overlay/index.js";

// What shows a page's words while the rest of the runtime loads.
export const FIRST_PAINT = "runtime/first-paint.js";

export const runtimeEntries = [
  "leaf.js",
  FIRST_PAINT,
  OVERLAY,
  "runtime/transport/server-client.js",
  "runtime/records/media.js",
  // Loaded by `server/pages/static-export.js` via `leaf:/runtime/shared/copied-controls.js`.
  "runtime/shared/copied-controls.js",
  ...publicRuntimeEntries,
  "runtime/check-api.js",
];
