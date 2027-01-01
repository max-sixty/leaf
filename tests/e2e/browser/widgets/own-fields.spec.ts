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

test("a reload keeps the words and ticks in a widget's own controls", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await own(page, serve, isolatedSession.dir, "form");
  await page.getByLabel("Name").click();
  await page.keyboard.type("Ada");
  await page.getByLabel("More").click();
  await page.getByLabel("Note").click();
  await page.keyboard.type("Prune it");
  // The second reload carries what the first put back.
  for (let times = 0; times < 2; times += 1) {
    await page.reload();
    await waitUntilReady(page);
    await expect(page.getByLabel("Name")).toHaveValue("Ada");
    await expect(page.getByLabel("More")).toBeChecked();
    await expect(page.getByLabel("Note")).toHaveValue("Prune it");
  }
  expect(await acts(served)).toEqual([]);

  // A version without the widget leaves the words where the user can find them.
  await served.publish(2, PAGE(""), "drop");
  await page.reload();
  await waitUntilReady(page);
  await expect(comment(page)).toHaveJSProperty("value", "Name: Ada\n\nNote: Prune it");
});

test("words a reload brings back to a field the page has hidden are kept in its comment", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Trees",
      `<h1 id="t">Trees</h1><button id="edit" type="button">Edit</button>
      <label id="form" hidden>Why <input id="why" /></label>
      <script type="module">
        document.querySelector("#edit").addEventListener("click", () => {
          document.querySelector("#form").hidden = false;
          document.querySelector("#why").value = "";
        });
      </script>`,
    ),
  );
  await openPage(page, served.baseUrl);
  await page.locator("#edit").click();
  await page.locator("#why").click();
  await page.keyboard.type("Too tall");
  await page.reload();
  await waitUntilReady(page);
  await expect(page.locator("#why")).toBeHidden();
  await expect(comment(page)).toHaveJSProperty("value", "Why: Too tall");
});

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

test("data that takes a row away waits for the user writing in it", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await own(page, serve, isolatedSession.dir, 'source="trees"');
  const ash = row(page, "ash").locator("leaf-text");
  await ash.click();
  await page.keyboard.type("Prune");
  await served.setData("trees", ["oak", "elm"]);
  await expect(page.locator("#other [data-row]")).toHaveCount(2);
  await page.keyboard.type(" it");
  await expect(ash).toBeFocused();
  await expect(ash).toHaveJSProperty("value", "Prune it");
  await sending(page, "the note", () => page.keyboard.press("Enter"));
  expect(await acts(served)).toEqual([{ row: "ash", text: "Prune it" }]);
  expect(await storedDrafts(page)).toEqual({});
});

for (const held of [true, false])
  test(`a press ${held ? "under way" : "the pointer is on its way to"} lands on its row as data arrives above`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await own(page, serve, isolatedSession.dir, 'source="trees"');
    const press = row(page, "elm").getByRole("button", { name: "elm", exact: true });
    await press.hover();
    if (held) await page.mouse.down();
    await served.setData("trees", ["fir", "oak", "elm", "ash"]);
    await expect(page.locator('#other [data-row="fir"]')).toBeVisible();
    if (!held) await page.mouse.down();
    await page.mouse.up();
    await expect(row(page, "fir")).toBeVisible();
    expect(await acts(served)).toEqual([{ value: "elm" }]);
  });

test("a field that shows its recorded words records a change as the user leaves it, or has left it by a reload", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await own(page, serve, isolatedSession.dir, 'source="trees" why');
  const field = (name: string) => row(page, name).locator("leaf-text");
  await field("oak").click();
  await page.keyboard.type("Too tall");
  await sending(page, "the reason", () => field("elm").click());
  await expect(field("oak")).toHaveJSProperty("value", "Too tall");
  await page.keyboard.type("Diseased");
  await expect
    .poll(() => storedDrafts(page))
    .toHaveProperty(["widget:note:own elm", "text"], "Diseased");
  await page.reload();
  await waitUntilReady(page);
  await row(page, "ash").getByRole("button", { name: "ash", exact: true }).click();
  await expect.poll(() => acts(served)).toContainEqual({ value: "ash" });
  expect(await acts(served)).toEqual([
    { row: "oak", text: "Too tall" },
    { row: "elm", text: "Diseased" },
    { value: "ash" },
  ]);
  expect(await storedDrafts(page)).toEqual({});

  // Cleared words are a change too, and Undo gives back what stood, not an edit to send.
  await field("oak").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await sending(page, "the cleared reason", () => page.locator("h1").click());
  await expect(field("oak")).toHaveJSProperty("value", "");
  await undo(page);
  await expect(field("oak")).toHaveJSProperty("value", "Too tall");
});
