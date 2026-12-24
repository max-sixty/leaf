/** Shared widget-fixture and layout helpers for widget browser specs. */
import type { Locator } from "playwright/test";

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

export async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("locator has no bounding box");
  return box;
}
