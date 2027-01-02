/** What a user types or picks in the controls a widget draws for itself: it outlasts a
 *  reload, goes where they sent it however the widget's author wired the field, and isn't
 *  moved or taken away by data that arrives while they write or press. */
import type { Locator, Page } from "playwright/test";
import type * as AdoptedState from "../../../in_page/adopted_state.ts";
import { storedDraftText, undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";
import { openPage, sending, waitUntilReady } from "../../harness/waits.ts";

// Data moves the rows here, once the user's hands are off them.
test.use({ watchShifts: false });

const adoptedState = inPage<typeof AdoptedState>("tests/in_page/adopted_state.js");
const text = { type: "string" };
const OWN = {
  description: "Rows that each take a note.",
  attributes: {
    properties: { field: text, source: text, pick: text },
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
};
const FILES = pageWidgets(
  {
    "lf-own": OWN,
    $data: {
      contracts: {
        "own-rows": { description: "Names.", schema: { type: "array", items: text } },
      },
    },
  },
  { "lf-own.js": widgetFixture("own-fields") },
);
const PAGE = (widget: string) =>
  leafPage("Trees", `<h1 id="t">Trees</h1><p>Say which.</p>${widget}`);

async function own(page: Page, serve: ServeFixture, kind = "") {
  const served = await serve(
    PAGE(`<lf-own id="own" source="trees" field="${kind}"></lf-own>`),
    { files: FILES },
  );
  await served.setData("trees", ["oak", "elm", "ash"]);
  await openPage(page, served.baseUrl);
  return served;
}
const row = (page: Page, name: string) => page.locator(`#own [data-row="${name}"]`);
const field = (page: Page, name: string) => row(page, name).locator("leaf-text");
const comment = (page: Page) => page.locator('.lf-fp-field leaf-text[name="comment"]');
const type = async (box: Locator, words: string) => {
  await box.click();
  await box.page().keyboard.type(words);
};
const reload = async (page: Page) => {
  await page.reload();
  await waitUntilReady(page);
};
/** Set the trees once the page has them, whether or not it has drawn them. */
const arrive = async (page: Page, served: ServedPage, trees: readonly string[]) => {
  const drawn = await adoptedState.call("dataVersion", page);
  await served.setData("trees", trees);
  await expect.poll(() => adoptedState.call("dataVersion", page)).not.toBe(drawn);
};
const acts = async (served: ServedPage) =>
  (await served.readEvents())
    .filter(({ kind }) => kind === "action")
    .map((event) => event["detail"]);

for (const kind of ["plain", "misnamed"])
  test(`a ${kind} field’s sent words leave it`, async ({ page, serve }) => {
    const served = await own(page, serve, kind);
    await type(field(page, "elm"), "Prune it");
    await type(field(page, "oak"), "Prune it");
    await sending(page, "the note", () => page.keyboard.press("Enter"));
    await expect(field(page, "oak")).toHaveJSProperty("value", "");
    await expect(field(page, "elm")).toHaveJSProperty("value", "Prune it");
    expect(await acts(served)).toEqual([{ row: "oak", text: "Prune it" }]);
    await undo(page);
    await expect(field(page, "oak")).toHaveJSProperty("value", "Prune it");
  });

test("a pick leaves an unsent answer equal to its id", async ({ page, serve }) => {
  const served = await serve(
    PAGE(`<lf-group id="which" label="Which trees?"><lf-options id="trees" multiple>
      <lf-option id="oak">Red oak</lf-option><lf-option id="elm">Elm</lf-option>
    </lf-options></lf-group>`),
  );
  await openPage(page, served.baseUrl);
  const other = page.locator("#trees leaf-text");
  await type(other, "oak");
  await sending(page, "the pick", () => page.getByText("Red oak").click());
  await expect(other).toHaveJSProperty("value", "oak");
  expect(await acts(served)).toEqual([{ value: ["oak"] }]);
  expect(await storedDraftText(page, "widget:choose:trees")).toBe("oak");
});

test("words of a field a reload hides are kept", async ({ page, serve }) => {
  const served = await serve(
    PAGE(`<button id="edit" type="button">Edit</button>
      <label id="form" hidden>Why <input id="why" /></label>
      <script type="module">
        const [edit, form, why] = ["edit", "form", "why"].map((id) => document.getElementById(id));
        edit.addEventListener("click", () => {
          form.hidden = false;
          why.value = "";
        });
      </script>`),
  );
  await openPage(page, served.baseUrl);
  await page.locator("#edit").click();
  await type(page.locator("#why"), "Too tall");
  await reload(page);
  await expect(page.locator("#why")).toBeHidden();
  await expect(comment(page)).toHaveJSProperty("value", "Why: Too tall");
});
