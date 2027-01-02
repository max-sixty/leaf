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
      properties: {
        mark: { enum: ["done"] },
        note: { type: "string", minLength: 1 },
      },
      required: ["id"],
    },
    content: "empty",
    verbs: { mark: { record: { attr: "mark" } }, note: { record: { attr: "note" } } },
  },
  "tick-off",
);
const PAGE = leafPage(
  "Close up",
  '<h1 id="t">Close up</h1><p>Lock the gate.</p><lf-step id="gate"></lf-step>',
);

test("a tick and a note taken back stay taken back", async ({ page, serve }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const served = await serve(PAGE, { files: FILES });
  await openPage(page, served.url);
  const done = page.locator('[data-of="mark"]');
  const note = page.locator('[data-of="note"]');
  const details = async () =>
    (await served.readEvents()).flatMap(({ kind, verb, detail }) =>
      kind === "action" ? [[verb, (detail as { value: unknown }).value]] : [],
    );
  const bothSet = async (set: boolean) => {
    await expect(done).toHaveAttribute("aria-pressed", String(set));
    await expect(note).toHaveText(set ? "Gate code 41" : "Note");
  };
  const pressBoth = async () => {
    await done.click();
    await note.click();
  };

  await pressBoth();
  await bothSet(true);
  await pressBoth();
  await roundTrip(page);
  await bothSet(false);
  expect(await details()).toEqual([
    ["mark", "done"],
    ["note", "Gate code 41"],
    ["mark", null],
    ["note", null],
  ]);
  await page.reload();
  await waitUntilReady(page);
  await bothSet(false);

  await test.step("without a signal, and once it is back", async () => {
    await pressBoth();
    await roundTrip(page);
    await page.context().setOffline(true);
    await pressBoth();
    await bothSet(false);
    await page.context().setOffline(false);
    await expect.poll(async () => (await details()).length).toBe(8);
    await roundTrip(page);
    await bothSet(false);
    takeBrowserErrors(page);
  });

  await test.step("undo brings the note back", async () => {
    await undo(page);
    await expect(note).toHaveText("Gate code 41");
  });
});
