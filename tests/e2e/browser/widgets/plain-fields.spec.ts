/** The words a user types in a plain field a widget draws for itself, over a reload: what
 *  the field on show holds comes back in it, whatever the widget recorded, and words a
 *  revision takes away join the page's comment. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";
import { openPage, sending, waitUntilReady } from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";

// Data and revisions move the rows here.
test.use({ watchShifts: false });

const text = { type: "string" };
const FILES = pageWidgets(
  {
    "lf-plain": {
      description: "Rows that each take a reason.",
      attributes: {
        properties: { kind: text, source: text, pick: text },
        required: ["id"],
      },
      content: "empty",
      inputs: { rows: { contract: "plain-rows", source: "source", property: "rows" } },
      verbs: {
        pick: { record: { attr: "pick" } },
        note: {
          unit: "row",
          detail: {
            properties: { row: text, text: { type: "string", maxLength: 12 } },
            required: ["row", "text"],
          },
        },
      },
    },
    $data: {
      contracts: {
        "plain-rows": { description: "Names.", schema: { type: "array", items: text } },
      },
    },
  },
  { "lf-plain.js": widgetFixture("plain-fields") },
);
const WIDGET = (kind: string) =>
  `<lf-plain id="own" source="trees" kind="${kind}"></lf-plain>`;
const PAGE = (widget: string) =>
  leafPage("Trees", `<h1 id="t">Trees</h1><p>Say why.</p>${widget}`);

async function plain(page: Page, serve: ServeFixture, kind = "") {
  const served = await serve(PAGE(WIDGET(kind)), { files: FILES });
  await served.setData("trees", ["oak", "elm"]);
  await openPage(page, served.baseUrl);
  return served;
}
const why = (page: Page, row: string) =>
  page.locator(`#own [data-row="${row}"]`).getByLabel("Why");
const press = (page: Page, row: string, name: string) =>
  page
    .locator(`#own [data-row="${row}"]`)
    .getByRole("button", { name, exact: true })
    .click();
const comment = (page: Page) => page.locator('.lf-fp-field leaf-text[name="comment"]');
const type = async (page: Page, row: string, words: string) => {
  await why(page, row).click();
  await page.keyboard.type(words);
};
const reload = async (page: Page) => {
  await page.reload();
  await waitUntilReady(page);
};
const acts = async (served: ServedPage) =>
  (await served.readEvents())
    .filter(({ kind }) => kind === "action")
    .map((event) => event["detail"]);

for (const kind of ["id", "name", "model"])
  test(`a field known by its ${kind} holds its words over reloads`, async ({
    page,
    serve,
  }) => {
    const served = await plain(page, serve, kind);
    await type(page, "oak", "elm");
    // Another row's press records the very word.
    await sending(page, "the pick", () => press(page, "elm", "elm"));
    await served.setData("trees", ["elm", "oak"]);
    await reload(page);
    await reload(page);
    await expect(why(page, "oak")).toHaveValue("elm");
    await expect(why(page, "elm")).toHaveValue("");
    await expect(comment(page)).toHaveJSProperty("value", "");
    expect(await acts(served)).toEqual([{ value: "elm" }]);
    // The widget knows the words it holds again.
    await sending(page, "the note", () => press(page, "oak", "Save"));
    expect(await acts(served)).toEqual([{ value: "elm" }, { row: "oak", text: "elm" }]);
  });

test("a label two rows share brings no words to either", async ({ page, serve }) => {
  await plain(page, serve, "label");
  await type(page, "oak", "Too tall");
  await reload(page);
  for (const row of ["oak", "elm"]) await expect(why(page, row)).toHaveValue("");
});

test("a refused Save leaves the words in its field", async ({ page, serve }) => {
  const served = await plain(page, serve);
  await type(page, "oak", "Too tall to keep");
  await press(page, "oak", "Save");
  await expect(page.getByText("Not saved").first()).toBeVisible();
  await consumeBrowserErrors(page, httpErrorConsole(400));
  await reload(page);
  await expect(why(page, "oak")).toHaveValue("Too tall to keep");
  expect(await acts(served)).toEqual([]);
});

for (const how of ["Save", "Escape"])
  test(`a field its widget closes at ${how} keeps nothing`, async ({ page, serve }) => {
    await plain(page, serve, "closes");
    await type(page, "oak", "Too tall");
    if (how === "Save")
      await sending(page, "the note", () => press(page, "oak", "Save"));
    else await page.keyboard.press("Escape");
    await expect(why(page, "oak")).toBeHidden();
    await reload(page);
    await expect(why(page, "oak")).toHaveValue("");
    await expect(comment(page)).toHaveJSProperty("value", "");
  });

test("words go with a field the widget draws anew", async ({ page, serve }) => {
  const served = await plain(page, serve, "picked");
  await type(page, "oak", "Too tall");
  const second = await page.context().newPage();
  await openPage(second, served.baseUrl);
  await sending(second, "the pick", () => press(second, "elm", "elm"));
  await expect(why(page, "oak")).toHaveValue("");
  await consumeBrowserErrors(page, { code: "words-left-screen", words: "Too tall" });
  await reload(page);
  await expect(why(page, "oak")).toHaveValue("");
  await expect(comment(page)).toHaveJSProperty("value", "");
});

test("words in a widget the page has folded are kept", async ({ page, serve }) => {
  const served = await serve(
    PAGE(`<details id="more"><summary>More</summary>${WIDGET("")}</details>`),
    { files: FILES },
  );
  await served.setData("trees", ["oak"]);
  await openPage(page, served.baseUrl);
  await page.getByText("More").click();
  await type(page, "oak", "Too tall");
  await page.getByText("More").click();
  await expect(why(page, "oak")).toBeHidden();
  await reload(page);
  await expect(why(page, "oak")).toHaveValue("Too tall");
});

test("a closed form’s words wait for it to open", async ({ page, serve }) => {
  await plain(page, serve, "folded");
  await page.getByRole("button", { name: "Open" }).click();
  await type(page, "oak", "Too tall");
  await reload(page);
  await reload(page);
  await expect(comment(page)).toHaveJSProperty("value", "");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(why(page, "oak")).toHaveValue("Too tall");
});

test("a tab that dies keeps the words", async ({ page, serve }) => {
  const served = await plain(page, serve);
  await type(page, "oak", "Too tall");
  const kept = await page.evaluate(() => Object.entries({ ...sessionStorage }));
  const next = await page.context().newPage();
  await next.addInitScript((entries: [string, string][]) => {
    for (const [key, value] of entries) sessionStorage.setItem(key, value);
  }, kept);
  await openPage(next, served.baseUrl);
  await expect(why(next, "oak")).toHaveValue("Too tall");
});

for (const [what, next] of [
  ["widget", ""],
  ["field", WIDGET("folded")],
] as const)
  for (const live of [true, false])
    test(`words in a ${what} a revision takes ${live ? "live" : "as the page reloads"} join the comment`, async ({
      page,
      serve,
    }) => {
      const served = await plain(page, serve);
      await type(page, "oak", "Too tall");
      await page.locator("h1").click();
      if (!live) await page.goto("about:blank");
      await served.publish(2, PAGE(next), "the next round");
      if (!live) {
        await page.goBack();
        await waitUntilReady(page);
      }
      await expect(comment(page)).toHaveJSProperty("value", "Why: Too tall");
      if (live)
        await consumeBrowserErrors(page, {
          code: "words-left-screen",
          words: "Too tall",
        });
      await reload(page);
      await expect(comment(page)).toHaveJSProperty("value", "Why: Too tall");
    });

for (const live of [true, false])
  test(`a revision that leaves the field leaves its words ${live ? "live" : "over a reload"}`, async ({
    page,
    serve,
  }) => {
    const served = await plain(page, serve);
    await type(page, "oak", "Too tall");
    await page.locator("h1").click();
    if (!live) await page.goto("about:blank");
    await served.publish(2, PAGE(`<p id="new">More.</p>${WIDGET("")}`), "more");
    if (!live) await page.goBack();
    await expect(page.locator("#new")).toBeVisible();
    await expect(why(page, "oak")).toHaveValue("Too tall");
    await expect(comment(page)).toHaveJSProperty("value", "");
  });
