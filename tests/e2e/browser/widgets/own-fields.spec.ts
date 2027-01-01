/** What a user types or picks in the controls a widget draws for itself: it outlasts a
 *  reload, goes where they sent it however the widget's author wired the field, and isn't
 *  moved or taken away by data that arrives while they write or press. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { storedDrafts, undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import { openPage, sending, waitUntilReady } from "../../harness/waits.ts";

// Data moves the rows here, once the user's hands are off them.
test.use({ watchShifts: false });

const text = { type: "string" };
const REGISTRY = {
  "lf-own": {
    description: "A form, and rows that each take a note.",
    attributes: {
      properties: {
        form: { type: "boolean" },
        attempt: { type: "boolean" },
        why: { type: "boolean" },
        source: text,
        pick: text,
      },
      required: ["id"],
    },
    content: "empty",
    inputs: { rows: { contract: "own-rows", source: "source", property: "rows" } },
    verbs: {
      pick: { record: { attr: "pick" } },
      note: {
        unit: "row",
        detail: { properties: { row: text, text }, required: ["row", "text"] },
      },
    },
  },
  $data: {
    contracts: {
      "own-rows": { description: "Names.", schema: { type: "array", items: text } },
    },
  },
};
const PAGE = (widget: string) =>
  leafPage("Trees", `<h1 id="t">Trees</h1><p>Say which.</p>${widget}`);

async function own(page: Page, serve: ServeFixture, dir: string, attrs: string) {
  const pageFilesDir = path.join(dir, "own");
  fs.mkdirSync(path.join(pageFilesDir, "widgets"), { recursive: true });
  fs.writeFileSync(path.join(pageFilesDir, "registry.json"), JSON.stringify(REGISTRY));
  fs.writeFileSync(
    path.join(pageFilesDir, "widgets/lf-own.js"),
    widgetFixture("own-fields"),
  );
  const widget = (id: string) => `<lf-own id="${id}" ${attrs}></lf-own>`;
  // The second widget draws the data as it arrives, since nobody is in it.
  const both = attrs.includes("source")
    ? widget("own") + widget("other")
    : widget("own");
  const served = await serve(PAGE(both), {
    pageFilesDir,
  });
  if (attrs.includes("source")) await served.setData("trees", ["oak", "elm", "ash"]);
  await openPage(page, served.baseUrl);
  return served;
}
const row = (page: Page, name: string) => page.locator(`#own [data-row="${name}"]`);
const comment = (page: Page) => page.locator('.lf-fp-field leaf-text[name="comment"]');
const acts = async (served: Awaited<ReturnType<typeof own>>) =>
  (await served.readEvents())
    .filter(({ kind }) => kind === "action")
    .map((event) => event["detail"]);

for (const attempt of ["attempt", ""])
  test(`words sent from a field ${attempt ? "drawn for another verb" : "whose draft the action leaves out"} are recorded and leave it`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const attrs = `source="trees" ${attempt}`;
    const served = await own(page, serve, isolatedSession.dir, attrs);
    const oak = row(page, "oak").locator("leaf-text");
    const elm = row(page, "elm").locator("leaf-text");
    await elm.click();
    await page.keyboard.type("Prune it");
    await oak.click();
    await page.keyboard.type("Prune it");
    await sending(page, "the note", () => page.keyboard.press("Enter"));
    await expect(oak).toHaveJSProperty("value", "");
    await expect(elm).toHaveJSProperty("value", "Prune it");
    expect(await acts(served)).toEqual([{ row: "oak", text: "Prune it" }]);
    await undo(page);
    await expect(oak).toHaveJSProperty("value", "Prune it");
  });
