/** Reads the widgets in `tests/fixtures/widgets/` and builds page-local widget files. */
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./session.ts";

export const WIDGET_FIXTURES = path.join(REPO_ROOT, "tests", "fixtures", "widgets");

/** The compiled module of the widget fixture `name`, given without its extension. */
export const widgetFixture = (name: string): string =>
  fs.readFileSync(path.join(WIDGET_FIXTURES, `${name}.js`), "utf8");

/** Build `page/registry.json` and `page/widgets/<file>` entries for `serve(..., { files })`. */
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

/** Single-widget shorthand over `pageWidgets` + `widgetFixture` (`fixture` may carry `.js`). */
export const widgetFiles = (
  tag: string,
  declaration: Readonly<Record<string, unknown>>,
  fixture: string,
): Record<string, string> =>
  pageWidgets(
    { [tag]: declaration },
    { [`${tag}.js`]: widgetFixture(fixture.replace(/\.js$/, "")) },
  );
