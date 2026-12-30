/** Reads the widgets in `tests/fixtures/widgets/` and builds page-local widget files. */
import path from "node:path";
import { readStrippedTs } from "./in-page.ts";
import { REPO_ROOT } from "./session.ts";

const WIDGET_FIXTURES = path.join(REPO_ROOT, "tests", "fixtures", "widgets");

/** The browser-loadable module of the widget fixture `name`, given without its extension. */
export const widgetFixture = (name: string): string =>
  readStrippedTs(path.join(WIDGET_FIXTURES, `${name}.ts`));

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

/** Single-widget shorthand over `pageWidgets` + `widgetFixture` (name without `.js`). */
export const widgetFiles = (
  tag: string,
  declaration: Readonly<Record<string, unknown>>,
  fixture: string,
): Record<string, string> =>
  pageWidgets({ [tag]: declaration }, { [`${tag}.js`]: widgetFixture(fixture) });
