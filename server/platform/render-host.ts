/**
 * The Node calls the render check's driver makes outside Effect's services
 * (`render/readiness.ts`), so that Node test workers and `leaf-dev` can run it too.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { findPluginRootSync } from "./fast-entry";

export const renderProbePath = (name: string): string => {
  // Walked up to, since a bundle of this module stands in another folder.
  const root = findPluginRootSync(import.meta.dirname);
  if (root === undefined) throw new Error("Could not locate Leaf's plugin root");
  return path.join(root, "server", "render", "render-probes", name);
};

export const readRenderProbe = (name: string): string =>
  fs.readFileSync(renderProbePath(name), "utf8");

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
