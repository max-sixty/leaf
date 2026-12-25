/** A widget whose module throws while naming an item (`datumLabel`) still takes a comment
 *  on it, and the error reaches the agent. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, sending } from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { altClick, openCompactComment } from "../aim/helpers.ts";

const MODULE = `
import { Html, Schema } from "/vendor/effect-ui.js";
import { datumMarks, defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
const Rows = Html.component({
  name: "Rows",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.div.attrs({ ...datumMarks("maths", null), tabindex: "0" }).children("Maths"),
      ),
    ),
});
export default defineWidget("lf-rows", Rows, {
  datumLabel: () => {
    throw new Error("no such lesson");
  },
});
`;

test("a widget that throws while naming an item still takes a comment on it", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const pageFilesDir = path.join(isolatedSession.dir, "naming");
  fs.mkdirSync(path.join(pageFilesDir, "widgets"), { recursive: true });
  fs.writeFileSync(
    path.join(pageFilesDir, "registry.json"),
    JSON.stringify({
      "lf-rows": {
        description: "A list.",
        attributes: { properties: {}, required: ["id"] },
        content: "empty",
        inputs: {
          rows: { contract: "rows", source: "data-source", property: "rows" },
        },
      },
      $data: {
        contracts: { rows: { description: "Rows.", schema: { type: "array" } } },
      },
    }),
  );
  fs.writeFileSync(path.join(pageFilesDir, "widgets", "lf-rows.js"), MODULE);
  const served = await serve(
    leafPage("Rows", '<h1 id="t">Rows</h1><lf-rows id="rows"></lf-rows>'),
    { pageFilesDir },
  );
  await openPage(page, served.url);
  await altClick(page.locator('[data-lf-datum="maths"]'));
  await openCompactComment(page, "Move this to Tuesday");
  await sending(page, "Move this to Tuesday", () => page.keyboard.press("Enter"));
  const errors = async () =>
    (await served.readEvents()).filter(({ kind }) => kind === "error");
  await expect.poll(async () => (await errors()).length).toBe(1);
  // Each reading of the name fails again.
  await page.close();
  await consumeBrowserErrors(page, "<lf-rows>'s datumLabel failed", "no such lesson");
  const events = await served.readEvents();
  expect(events.find(({ kind }) => kind === "comment")).toMatchObject({
    text: "Move this to Tuesday",
    anchor: { element: "rows", datum: "maths" },
  });
  expect((await errors())[0]).toMatchObject({
    text: expect.stringContaining("<lf-rows>'s datumLabel failed: no such lesson"),
  });
});
