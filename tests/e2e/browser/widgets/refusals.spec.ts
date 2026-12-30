/** End-to-end smoke of widget refusal wording and clearing on a live page
 *  (exhaustive coordinate-clearing and wording rules live in
 *  tests/runtime/refusal-clearing.test.mjs). */
import type { Page } from "playwright/test";
import { undo } from "../../harness/actions.ts";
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
<lf-suggestion id="fence"><lf-old>Old fence.</lf-old><lf-new>New fence.</lf-new></lf-suggestion>
<lf-draft id="sign"><pre>Shed going up in April.</pre></lf-draft>
<lf-board id="jobs"><lf-column id="todo" label="Todo"><lf-card id="paint">Paint</lf-card></lf-column>
<lf-column id="done" label="Done"><lf-card id="buy">Buy</lf-card></lf-column></lf-board>`,
);

const pick = (page: Page, id: string) => page.locator(`#${id} .lf-pick`).click();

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

test("refused widget presses stay until the same coordinate answers or is undone", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await openPage(page, served.url);
  const says = expect(page.locator(".lf-fp-field .lf-compose-placeholder-words"));

  await test.step("widget-level refusal persists across another widget and clears on retry", async () => {
    await refuseNext(page);
    await sending(page, "the refused option", () => pick(page, "tin"));
    await sending(page, "an unrelated suggestion accept", () =>
      page.locator('[data-lf-margin-entry-key="accept"]').click(),
    );
    await says.toHaveText("Not saved: Tin in “Which roof?” — refused here");
    await sending(page, "the retried option", () => pick(page, "tin"));
    await says.not.toContainText(/not saved/i);
  });

  await test.step("unit-scoped refusal names the card and clears on retry", async () => {
    const movePaint = async () => {
      await page.locator("#paint .lf-grip").focus();
      for (const key of ["Enter", "ArrowRight", "Enter"])
        await page.keyboard.press(key);
    };
    await refuseNext(page);
    await sending(page, "the refused card move", movePaint);
    await sending(page, "an unrelated option pick", () => pick(page, "felt"));
    await says.toHaveText("Not saved: “Paint” · Moved to Done — refused here");
    await sending(page, "the retried card move", movePaint);
    await says.not.toContainText(/not saved/i);
  });

  await test.step("draft save refusal keeps words in the box without a placeholder refusal", async () => {
    await refuseNext(page);
    await sending(page, "the refused draft save", async () => {
      await pressDraftControl(page, "edit", "sign");
      await page.keyboard.type("Soon: ");
      await pressDraftControl(page, "save", "sign");
    });
    await sending(page, "an unrelated pick", () => pick(page, "tin"));
    await says.not.toContainText(/not saved/i);
    await sending(page, "the retried draft save", () =>
      pressDraftControl(page, "retry", "sign"),
    );
    await says.not.toContainText(/not saved/i);
  });

  await test.step("undoing after a refusal clears it and says what it took", async () => {
    await sending(page, "an accepted pick on roof", () => pick(page, "felt"));
    await refuseNext(page);
    await sending(page, "the refused pick", () => pick(page, "tin"));
    await says.toHaveText("Not saved: Tin in “Which roof?” — refused here");
    await undo(page);
    await says.toContainText(/Undone: Felt/);
    // Dismiss the held Undo notice and verify the standing refusal cleared instead of returning.
    await page.locator("h1").click();
    await says.not.toContainText(/not saved/i);
  });

  await consumeBrowserErrors(page, httpErrorConsole(400));
});
