/** Reads the widgets in `tests/fixtures/widgets/`. */
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./session.ts";

const WIDGET_FIXTURES = path.join(REPO_ROOT, "tests", "fixtures", "widgets");

/** The compiled module of the widget fixture `name`, given without its extension. */
export const widgetFixture = (name: string): string =>
  fs.readFileSync(path.join(WIDGET_FIXTURES, `${name}.js`), "utf8");
