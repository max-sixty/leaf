/** What a widget's refused press leaves the page saying, and when that goes. */
import type { Page } from "playwright/test";
import { panelField, undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, pressDraftControl, sending } from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";

test.use({ watchShifts: false });

const PAGE = leafPage(
  "Shed",
  `<h1>Shed</h1>
<lf-group id="roof-q"><h2>Which roof?</h2><lf-options id="roof">
<lf-option id="felt" label="Felt">Felt</lf-option>
<lf-option id="tin" label="Tin">Tin</lf-option></lf-options></lf-group>
<lf-group id="tools-q" label="Which tools stay?"><lf-table id="tools" answers="Keep, Give away"><table>
<thead><tr><th>Tool</th></tr></thead><tbody><tr id="hoe"><td>Hoe</td></tr></tbody></table></lf-table></lf-group>
<lf-suggestion id="fence"><lf-old>Old fence.</lf-old><lf-new>New fence.</lf-new></lf-suggestion>
<lf-draft id="sign"><pre>Shed going up in April.</pre></lf-draft>
<lf-board id="jobs"><lf-column id="todo" label="Todo"><lf-card id="paint">Paint</lf-card></lf-column>
<lf-column id="done" label="Done"><lf-card id="buy">Buy</lf-card></lf-column></lf-board>
<lf-playground id="size" label="What size?"><form><label>Width <input name="width" value="3"></label>
<button id="send">Use this size</button></form></lf-playground>`,
);
const pick = (page: Page, id: string) => page.locator(`#${id} .lf-pick`).click();

/** What each refused press is called where it is said. The field ends with `c`, since
 *  after a press with no focus ring `c` enters the page's field. */
const NAMES: Record<string, string> = {
  option: "Tin in “Which roof?”",
  "table row": "“Hoe” · Keep: Hoe",
  suggestion: "Accepted suggested change: New fence. in “Old fence. → New fence.”",
  "board's card": "“Paint” · Moved to Done",
  "form's send": "Width: 3 in “What size?”",
};
const refused = (name: string) => `Not saved: ${NAMES[name]} — refused here`;

const PRESSES: Record<string, (page: Page, again: boolean) => Promise<unknown>> = {
  option: (page) => pick(page, "tin"),
  "table row": (page) => page.locator("#hoe .lf-table-mark").first().click(),
  suggestion: (page) => page.locator('[data-lf-margin-entry-key="accept"]').click(),
  "draft's save": async (page, again) => {
    if (!again) {
      await pressDraftControl(page, "edit", "sign");
      await page.keyboard.type("Soon: ");
    }
    await pressDraftControl(page, again ? "retry" : "save", "sign");
  },
  "board's card": async (page) => {
    await page.locator("#paint .lf-grip").focus();
    for (const key of ["Enter", "ArrowRight", "Enter"]) await page.keyboard.press(key);
  },
  "form's send": (page) => page.locator("#send").click(),
};

/** Refuse the next event for good, as admission does an action it can't take. */
const refuseNext = (page: Page) =>
  page.route(
    "**/api/event",
    (route) =>
      route.fulfill({
        status: 400,
        json: { ok: false, final: true, error: "refused here" },
      }),
    { times: 1 },
  );

for (const [name, press] of Object.entries(PRESSES))
  test(`a refused press stops saying so once it is in: ${name}`, async ({
    page,
    serve,
  }) => {
    const served = await serve(PAGE, { packages: ["default", "playground", "table"] });
    await openPage(page, served.url);
    const says = expect(panelField(page));
    await refuseNext(page);
    await sending(page, "the refused press", () => press(page, false));
    await sending(page, "a press on something else", () =>
      name === "option" ? PRESSES["form's send"]!(page, false) : pick(page, "felt"),
    );
    // A draft says it at the words it kept instead, until they are gone.
    if (name !== "draft's save")
      await says.toHaveAttribute("placeholder", `${refused(name)} c`);
    await sending(page, "the same press", () => press(page, true));
    await says.not.toHaveAttribute("placeholder", /not saved/i);
    await consumeBrowserErrors(page, httpErrorConsole(400));
  });

test("undoing the thing a press was refused on says what it took", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE, { packages: ["default", "playground", "table"] });
  await openPage(page, served.url);
  await sending(page, "a pick", () => pick(page, "tin"));
  await refuseNext(page);
  await sending(page, "the refused pick", () => pick(page, "felt"));
  await expect(panelField(page)).toHaveAttribute(
    "placeholder",
    "Not saved: Felt in “Which roof?” — refused here c",
  );
  await undo(page);
  await expect(panelField(page)).toHaveAttribute("placeholder", /Undone/);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});
