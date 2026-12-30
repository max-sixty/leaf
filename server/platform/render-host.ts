/**
 * The Node calls the render check's driver makes outside Effect's services
 * (`render/readiness.ts`), so that Node test workers and `leaf-dev` can run it too.
 */
import * as fs from "node:fs";
import * as nodeModule from "node:module";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type * as Amaro from "amaro";
import { findPluginRootSync } from "./fast-entry";

let amaroTransform: (typeof Amaro)["transformSync"] | undefined;

const loadAmaroTransform = (): (typeof Amaro)["transformSync"] => {
  if (amaroTransform === undefined) {
    // Literal `require("amaro")` resolves via `server/vendor/tsconfig.json`, stays
    // external in `start.js` (zero WASM load cost unless stripping runs), and still
    // bundles statically in `build.ts executable`.
    amaroTransform = (require("amaro") as typeof Amaro).transformSync;
  }
  return amaroTransform;
};

/** Strip TypeScript types from `source` with 1:1 line numbers and preserved comments,
 *  using `node:module`'s `stripTypeScriptTypes` in Node and lazy vendored `amaro`
 *  (`mode: "strip-only"`) in Bun. */
export const stripTypeScript = (source: string): string =>
  typeof nodeModule.stripTypeScriptTypes === "function"
    ? nodeModule.stripTypeScriptTypes(source, { mode: "strip" })
    : loadAmaroTransform()(source, { mode: "strip-only" }).code;

const renderProbePath = (name: string): string => {
  // Walked up to, since a bundle of this module stands in another folder.
  const root = findPluginRootSync(import.meta.dirname);
  if (root === undefined) throw new Error("Could not locate Leaf's plugin root");
  return path.join(root, "server", "render", "render-probes", name);
};

export const readRenderProbe = (name: string): string =>
  stripTypeScript(fs.readFileSync(renderProbePath(name), "utf8"));

/** What `run` answers, or a rejection with `expired()` once `ms` have passed. */
export const within = <A>(
  ms: number,
  run: () => Promise<A>,
  expired: () => Error,
): Promise<A> => {
  const settled = new AbortController();
  const limit = sleep(ms, undefined, { signal: settled.signal }).then(() => {
    throw expired();
  });
  return Promise.race([run(), limit]).finally(() => settled.abort());
};
