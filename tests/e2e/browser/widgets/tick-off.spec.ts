/** A step the user ticks off and then takes back, in a widget the page's author wrote. */
import { undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { widgetFiles } from "../../harness/widget-fixture.ts";
import { openPage, roundTrip, waitUntilReady } from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";

const FILES = widgetFiles(
  "lf-step",
  {
    description: "A step to tick off.",
    attributes: {
      properties: { mark: { enum: ["done"] } },
      required: ["id"],
    },
    content: "empty",
    verbs: { mark: { record: { attr: "mark" } } },
  },
  "tick-off",
);
const PAGE = leafPage(
  "Close up",
  '<h1 id="t">Close up</h1><p>Lock the gate.</p><lf-step id="gate"></lf-step>',
);

test("a tick taken back stays taken back", async ({ page, serve }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const served = await serve(PAGE, { files: FILES });
  await openPage(page, served.url);
  const done = page.locator("#gate button");
  const values = async () =>
    (await served.readEvents()).flatMap(({ kind, detail }) =>
      kind === "action" ? [(detail as { value: unknown }).value] : [],
    );
  const isDone = (set: boolean) =>
    expect(done).toHaveAttribute("aria-pressed", String(set));

  await done.click();
  await isDone(true);
  await done.click();
  await roundTrip(page);
  await isDone(false);
  expect(await values()).toEqual(["done", null]);
  await page.reload();
  await waitUntilReady(page);
  await isDone(false);

  await test.step("without a signal, and once it is back", async () => {
    await done.click();
    await roundTrip(page);
    await page.context().setOffline(true);
    await done.click();
    await isDone(false);
    await page.context().setOffline(false);
    await expect.poll(values).toEqual(["done", null, "done", null]);
    await roundTrip(page);
    await isDone(false);
    takeBrowserErrors(page);
  });

  await test.step("undo brings the tick back", async () => {
    await undo(page);
    await isDone(true);
  });
});
