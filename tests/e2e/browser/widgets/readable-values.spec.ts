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

for (const { name, markup, start, cancelsGas } of holders)
  test(`another widget reads and sets what the user set in ${name}`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Paid for",
        `<h1>Paid for</h1>${markup}<lf-values-reader id="reader" for="held"></lf-values-reader>`,
      ),
      {
        files: widgetFiles(
          "lf-values-reader",
          {
            description: "What the user set in another widget.",
            attributes: { required: ["id", "for"] },
            content: "empty",
            inputs: {
              values: { contract: "values", reference: "for", property: "values" },
            },
          },
          "values-reader",
        ),
      },
    );
    await openPage(page, served.baseUrl);
    const expectRead = (values: object) =>
      expect
        .poll(async () => JSON.parse(await page.locator("#reader output").innerText()))
        .toEqual(values);
    await expectRead(start);
    await cancelsGas(page);
    await expectRead({ ...start, gas: "cancel" });
    await page.getByRole("button", { name: "Cancel the gym" }).click();
    await expectRead({ gym: "cancel", gas: "cancel" });
    await undo(page);
    await expectRead({ ...start, gas: "cancel" });
  });
