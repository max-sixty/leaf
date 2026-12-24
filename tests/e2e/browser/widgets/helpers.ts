/** Shared media, widget-fixture, and layout helpers for widget browser specs. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Locator } from "playwright/test";
import { REPO_ROOT } from "../../harness/session.ts";

export { widgetFixture } from "../startup/helpers.ts";

export function pageWidgets(
  registry: Readonly<Record<string, unknown>>,
  widgets: Readonly<Record<string, string>>,
): Record<string, string> {
  return {
    "page/registry.json": JSON.stringify(registry, null, 2),
    ...Object.fromEntries(
      Object.entries(widgets).map(([file, code]) => [`page/widgets/${file}`, code]),
    ),
  };
}

export function exampleMediaDir(): string {
  const lock = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, ".config", "leaf-assets.json"), "utf8"),
  ) as { revision: string };
  const cacheRoot = process.env["XDG_CACHE_HOME"] || path.join(os.homedir(), ".cache");
  return path.join(
    cacheRoot,
    "leaf-dev",
    "leaf-assets",
    lock.revision,
    "examples",
    "media",
  );
}

export async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("locator has no bounding box");
  return box;
}
