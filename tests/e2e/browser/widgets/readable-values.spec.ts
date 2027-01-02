/** One widget reads what the user sets in a table, on a board or in a form, and sets it,
 *  without knowing which of them it reads. */
import type { Page } from "playwright/test";
import { undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";
import { widgetFiles } from "../../harness/widget-fixture.ts";

const holders: readonly {
  name: string;
  markup: string;
  start: Record<string, unknown>;
  cancelsGas: (page: Page) => Promise<void>;
}[] = [
  {
    name: "a table",
    markup: `<lf-group id="ask"><h2>Which shall I cancel?</h2><lf-table id="held" answers="keep, cancel"><table>
<thead><tr><th>Paid for</th></tr></thead>
<tbody><tr id="gym"><td>Gym</td></tr><tr id="gas"><td>Gas</td></tr></tbody></table></lf-table></lf-group>`,
    start: { gym: null, gas: null },
    cancelsGas: (page) => page.getByRole("radio", { name: "cancel: Gas" }).click(),
  },
  {
    name: "a board",
    markup: `<lf-board id="held"><lf-column id="col-keep" label="Keep" value="keep">
<lf-card id="gym" label="Gym"><strong>Gym</strong></lf-card>
<lf-card id="gas" label="Gas"><strong>Gas</strong></lf-card></lf-column>
<lf-column id="col-cancel" label="Cancel" value="cancel"></lf-column></lf-board>`,
    start: { gym: "keep", gas: "keep" },
    cancelsGas: async (page) => {
      await page.locator("#gas").getByRole("button").first().focus();
      for (const key of ["Enter", "ArrowRight", "Enter"])
        await page.keyboard.press(key);
    },
  },
  {
    name: "a playground",
    markup: `<lf-playground id="held" label="What shall I cancel?"><form>
<label><input type="radio" name="gym" value="keep" checked> Keep the gym</label>
<label><input type="radio" name="gym" value="cancel"> Cancel it</label>
<label><input type="radio" name="gas" value="keep" checked> Keep the gas</label>
<label><input type="radio" name="gas" value="cancel"> Cancel the gas</label>
<label>Code <input type="password" name="code" value="hunter2"></label>
<button>Send</button></form></lf-playground>`,
    start: { gym: "keep", gas: "keep" },
    cancelsGas: (page) => page.getByLabel("Cancel the gas").check(),
  },
];

const reader = (contract: string) =>
  widgetFiles(
    "lf-values-reader",
    {
      description: "What another widget publishes.",
      attributes: { properties: { ask: { type: "string" } }, required: ["id", "for"] },
      content: "empty",
      inputs: { values: { contract, reference: "for", property: "values" } },
    },
    "values-reader",
  );

for (const { name, markup, start, cancelsGas } of holders)
  test(`another widget reads and sets what the user set in ${name}`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Paid for",
        `<h1>Paid for</h1>${markup}<lf-values-reader id="reader" for="held" ask="gym=cancel"></lf-values-reader>`,
      ),
      { files: reader("values") },
    );
    await openPage(page, served.baseUrl);
    const expectRead = (values: object) =>
      expect
        .poll(async () => JSON.parse(await page.locator("#reader output").innerText()))
        .toEqual(values);
    await expectRead(start);
    await cancelsGas(page);
    await expectRead({ ...start, gas: "cancel" });
    await page.getByRole("button", { name: "Ask" }).click();
    await expectRead({ gym: "cancel", gas: "cancel" });
    await undo(page);
    await expectRead({ ...start, gas: "cancel" });
  });

const placed: readonly {
  name: string;
  markup: string;
  contract: string;
  start: (value: string) => unknown;
  press: (page: Page) => Promise<void>;
}[] = [
  {
    name: "tabs",
    contract: "choice",
    markup: `<lf-tabs id="held"><lf-tab id="rent" label="Rent"><p>Rent it</p></lf-tab>
<lf-tab id="buy" label="Buy"><p>Buy it</p></lf-tab></lf-tabs>`,
    press: (page) => page.getByRole("tab", { name: "Buy" }).click(),
    start: (value) => ({
      value: value || "rent",
      options: [
        { value: "rent", label: "Rent" },
        { value: "buy", label: "Buy" },
      ],
      disabled: false,
    }),
  },
  {
    name: "a deck",
    contract: "choice",
    markup: `<lf-deck id="held"><section id="rent" label="Rent"><p>Rent it</p></section>
<section id="buy" label="Buy"><p>Buy it</p></section></lf-deck>`,
    press: (page) => page.getByRole("button", { name: "Next" }).click(),
    start: (value) => ({
      value: value || "rent",
      options: [
        { value: "rent", label: "Rent" },
        { value: "buy", label: "Buy" },
      ],
      disabled: false,
    }),
  },
  {
    name: "a timeline",
    contract: "choice",
    markup: `<lf-timeline id="held" label="Move"><lf-lane id="lane" label="You">
<lf-event id="rent" at="0" label="Rent"></lf-event>
<lf-event id="buy" at="10" label="Buy"></lf-event>
<lf-event id="move" at="10" label="Move in"></lf-event></lf-lane></lf-timeline>`,
    press: async (page) => {
      for (const _ of [1, 2])
        await page.getByRole("button", { name: "Next" }).first().click();
    },
    // One step for the two events at one time, as Next takes them.
    start: (value) => ({
      value,
      options: [
        { value: "rent", label: "Rent" },
        { value: "buy", label: "Buy, Move in" },
      ],
      disabled: false,
    }),
  },
];

for (const { name, markup, contract, press, start } of placed)
  test.describe(() => {
    // A deck's cards fly in and out, which the watch for stray moves reports.
    if (name === "a deck") test.use({ watchShifts: false });
    test(`another widget follows and moves where the user is in ${name}`, async ({
      page,
      serve,
    }) => {
      const served = await serve(
        leafPage(
          "Home",
          `<h1>Home</h1>${markup}<lf-values-reader id="reader" for="held" ask="rent"></lf-values-reader>`,
        ),
        { files: reader(contract) },
      );
      await openPage(page, served.baseUrl);
      const expectRead = (value: unknown) =>
        expect
          .poll(async () =>
            JSON.parse(await page.locator("#reader output").innerText()),
          )
          .toEqual(value);
      await expectRead(start(""));
      await press(page);
      await expectRead(start("buy"));
      await page.getByRole("button", { name: "Ask" }).click();
      await expectRead(start("rent"));
    });
  });

for (const [what, rows] of [
  [
    "rows",
    `<table><thead><tr><th>Home</th></tr></thead><tbody>
<tr id="oak"><td>Oak Street</td></tr><tr id="elm"><td>Elm Street</td></tr>
<tr id="bay"><td>Bay Road</td></tr></tbody></table>`,
  ],
  [
    "options",
    `<lf-options id="home"><lf-option id="oak" label="Oak Street"><strong>Oak Street</strong></lf-option>
<lf-option id="elm" label="Elm Street"><strong>Elm Street</strong></lf-option>
<lf-option id="bay" label="Bay Road"><strong>Bay Road</strong></lf-option></lf-options>`,
  ],
] as const)
  test(`another widget reads which ${what} match a filter`, async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Homes",
        `<h1>Homes</h1><lf-group id="ask" label="Which home?"><lf-filter id="held">${rows}</lf-filter></lf-group>
<lf-values-reader id="reader" for="held"></lf-values-reader>`,
      ),
      { files: reader("rows") },
    );
    await openPage(page, served.baseUrl);
    const read = page.locator("#reader output");
    await expect(read).toHaveText('["oak","elm","bay"]');
    await page.locator("#held input").first().fill("street");
    await expect(read).toHaveText('["oak","elm"]');
  });
