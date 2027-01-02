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
import { consumeBrowserErrors } from "../../harness/watches.ts";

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
const why = (page: Page, name: string) => row(page, name).getByLabel("Why");
const comment = (page: Page) => page.locator('.lf-fp-field leaf-text[name="comment"]');
const type = async (box: Locator, words: string) => {
  await box.click();
  await box.page().keyboard.type(words);
};
const stored = (page: Page, name: string, words: string | null) =>
  expect.poll(() => storedDraftText(page, `widget:note:own ${name}`)).toBe(words);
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

test("data waits for the user writing in its row", async ({ page, serve }) => {
  const served = await own(page, serve);
  await type(field(page, "ash"), "Prune");
  await arrive(page, served, ["oak", "elm"]);
  await page.keyboard.type(" it");
  await expect(field(page, "ash")).toHaveJSProperty("value", "Prune it");
  await sending(page, "the note", () => page.keyboard.press("Enter"));
  expect(await acts(served)).toEqual([{ row: "ash", text: "Prune it" }]);
});

test("data waits for a press and the move to it", async ({ page, serve }) => {
  const served = await own(page, serve);
  const elm = row(page, "elm").getByRole("button", { name: "elm", exact: true });
  await elm.hover();
  await page.mouse.down();
  await arrive(page, served, ["fir", "oak", "elm", "ash"]);
  await expect(row(page, "fir")).toBeHidden();
  await sending(page, "the press", () => page.mouse.up());
  await expect(row(page, "fir")).toBeVisible();
  expect(await acts(served)).toEqual([{ value: "elm" }]);

  // Over a button it waits until the pointer leaves, and over plain words it doesn't.
  await page.locator("h1").hover();
  await elm.hover();
  await arrive(page, served, ["elm"]);
  expect(await row(page, "fir").isVisible()).toBe(true);
  await row(page, "elm").hover({ position: { x: 1, y: 1 } });
  await arrive(page, served, ["elm", "oak"]);
  expect(await row(page, "fir").isVisible()).toBe(false);
});

test("keys outside a field typed in hold no data", async ({ page, serve }) => {
  const served = await own(page, serve, "id");
  await type(why(page, "oak"), "Prune");
  await page.locator("h1").click();
  await arrive(page, served, ["oak", "elm"]);
  await expect(row(page, "ash")).toBeHidden();
  await page.keyboard.press("ArrowDown");
  await arrive(page, served, ["oak"]);
  expect(await row(page, "elm").isVisible()).toBe(false);
});

test("words typed in a row data takes out are kept", async ({ page, serve }) => {
  const served = await own(page, serve, "id");
  await type(why(page, "ash"), "Pru");
  await arrive(page, served, ["oak", "elm"]);
  await page.keyboard.type("ne");
  await expect(why(page, "ash")).toHaveValue("Prune");
  // Focus alone holds nothing, so a filter's words let the data through.
  await expect(row(page, "ash")).toBeHidden();
  await expect(comment(page)).toHaveJSProperty("value", "Why: Prune");
  await consumeBrowserErrors(page, { code: "words-left-screen", words: "Prune" });
  await reload(page);
  await expect(comment(page)).toHaveJSProperty("value", "Why: Prune");
});

test("words a widget’s own Cancel takes away go", async ({ page, serve }) => {
  await own(page, serve, "cancel");
  await type(why(page, "ash"), "Prune");
  await page.keyboard.press("Escape");
  await expect(why(page, "ash")).toBeHidden();
  await reload(page);
  await expect(comment(page)).toHaveJSProperty("value", "");
});

test("words a later Save records are offered nowhere", async ({ page, serve }) => {
  const served = await own(page, serve, "cancel");
  await type(why(page, "ash"), "Too tall ");
  await sending(page, "the tick", () => page.getByLabel("Fell ash").click());
  // Past the time the user counts as still typing.
  await page.waitForTimeout(3500);
  const save = row(page, "ash").getByRole("button", { name: "Save" });
  await sending(page, "the note", () => save.click());
  await expect(why(page, "ash")).toBeHidden();
  await reload(page);
  await expect(comment(page)).toHaveJSProperty("value", "");
  expect(await acts(served)).toEqual([
    { value: "+ash" },
    { row: "ash", text: "Too tall " },
  ]);
});

test("words a button recorded stay out once their row goes", async ({
  page,
  serve,
}) => {
  const served = await own(page, serve, "button");
  await type(why(page, "elm"), "Diseased");
  await type(why(page, "ash"), "Too tall");
  await page.waitForTimeout(3500);
  const save = row(page, "ash").getByRole("button", { name: "Save" });
  await sending(page, "the note", () => save.click());
  await page.locator("h1").click();
  await arrive(page, served, ["oak"]);
  await expect(row(page, "ash")).toBeHidden();
  await expect(comment(page)).toHaveJSProperty("value", "Why: Diseased");
  await consumeBrowserErrors(
    page,
    ...["Diseased", "Too tall"].map((words) => ({ code: "words-left-screen", words })),
  );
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

for (const kind of ["id", "name"])
  test(`a plain field’s ${kind} brings its words back`, async ({ page, serve }) => {
    const served = await own(page, serve, kind);
    await type(why(page, "oak"), "Too tall");
    await type(field(page, "elm"), "Prune it");
    await arrive(page, served, ["ash", "oak", "elm"]);
    // The second reload carries what the first put back.
    await reload(page);
    await reload(page);
    await expect(page.locator("#own [data-row]").first()).toHaveText(/ash/);
    await expect(why(page, "oak")).toHaveValue("Too tall");
    await expect(why(page, "ash")).toHaveValue("");
    await expect(field(page, "elm")).toHaveJSProperty("value", "Prune it");
    await expect(comment(page)).toHaveJSProperty("value", "");
    expect(await acts(served)).toEqual([]);

    // The row gone, they wait where the user can find them.
    await served.setData("trees", ["ash", "elm"]);
    await reload(page);
    await expect(comment(page)).toHaveJSProperty("value", "Why: Too tall");
  });

for (const kind of ["label", "model"])
  test(`words a ${kind} can’t place join the comment`, async ({ page, serve }) => {
    await own(page, serve, kind);
    await type(why(page, "oak"), "Too tall");
    await reload(page);
    for (const name of ["oak", "elm", "ash"])
      await expect(why(page, name)).toHaveValue("");
    await expect(comment(page)).toHaveJSProperty("value", "Why: Too tall");
  });

test("recorded words and the widget’s stay out", async ({ page, serve }) => {
  const served = await own(page, serve, "label");
  await type(why(page, "oak"), "Too tall");
  await sending(page, "the words", () => page.keyboard.press("Enter"));
  expect(await acts(served)).toEqual([{ row: "oak", text: "Too tall" }]);
  await type(why(page, "elm"), "tall");
  await why(page, "elm").evaluate((input: HTMLInputElement) => {
    input.value = "Say why";
  });
  await consumeBrowserErrors(page, { code: "words-left-screen", words: "tall" });
  await reload(page);
  await expect(comment(page)).toHaveJSProperty("value", "");
});

test("a reload records no tick again", async ({ page, serve }) => {
  const served = await own(page, serve);
  const tick = page.getByLabel("Fell oak");
  await sending(page, "the tick", () => tick.click());
  await reload(page);
  await expect(tick).toBeChecked();
  await sending(page, "the tick taken back", () => tick.click());
  expect(await acts(served)).toEqual([{ value: "+oak" }, { value: "-oak" }]);
});

test("a `saved` field records as the user leaves it", async ({ page, serve }) => {
  const served = await own(page, serve, "saved");
  await type(field(page, "oak"), "Too tall");
  await sending(page, "the reason", () => field(page, "elm").click());
  await expect(field(page, "oak")).toHaveJSProperty("value", "Too tall");
  await page.keyboard.type("Diseased");
  await stored(page, "elm", "Diseased");
  // The reload leaves the user in the field, still writing.
  await reload(page);
  await expect(field(page, "elm")).toBeFocused();
  await sending(page, "the other reason", () => page.locator("h1").click());

  // Cleared words are a change too, and Undo gives back what stood, not an edit to send.
  await field(page, "oak").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await sending(page, "the cleared reason", () => page.locator("h1").click());
  await expect(field(page, "oak")).toHaveJSProperty("value", "");
  await undo(page);
  await reload(page);
  await expect(field(page, "oak")).toHaveJSProperty("value", "Too tall");
  expect(await acts(served)).toEqual([
    { row: "oak", text: "Too tall" },
    { row: "elm", text: "Diseased" },
    { row: "oak", text: "" },
  ]);
});

test("a second tab sends no half-typed words", async ({ page, serve }) => {
  const served = await own(page, serve, "saved");
  await type(field(page, "oak"), "Too");
  await stored(page, "oak", "Too");
  const second = await page.context().newPage();
  await openPage(second, served.baseUrl);
  await expect(field(second, "oak")).toHaveJSProperty("value", "Too");
  await page.keyboard.type(" tall");
  await expect(field(second, "oak")).toHaveJSProperty("value", "Too tall");
  expect(await acts(served)).toEqual([]);
  await sending(page, "the reason", () => page.locator("h1").click());
  await stored(second, "oak", null);
  const reason = { row: "oak", text: "Too tall" };
  expect(await acts(served)).toEqual([reason]);

  // Words a closed tab left are recorded by the next to draw their field.
  await type(field(second, "elm"), "Diseased");
  await stored(page, "elm", "Diseased");
  await second.close();
  await reload(page);
  await expect
    .poll(() => acts(served))
    .toEqual([reason, { row: "elm", text: "Diseased" }]);
});
