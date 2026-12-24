/** Page keys beside the controls that take letters, and the help overlay. */
import type * as StartupKeys from "../../../in_page/startup_keys.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const startupKeys = inPage<typeof StartupKeys>("tests/in_page/startup_keys.js");

const JOURNEY_V1 = leafPage(
  "journey",
  `
<h1 id="t">Journey</h1>
<p id="intro">The version stamp never lands, so migration 0041 replays on every deploy.</p>
<lf-board id="board">
  <lf-column id="col-todo" label="Todo">
    <lf-card id="card-x" label="Guard the session delete"><strong>Guard the session delete</strong> One line.</lf-card>
  </lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
<lf-draft id="draft-ops"><pre>Run the migration before deploying.
It is online.</pre></lf-draft>
<h2 id="notes">Notes</h2>
<p id='p-filler'>Filler.</p>
`,
);

test("a checkbox keeps page keys after reveal", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Checkbox key",
      "<h1>Checkbox key</h1>" +
        "<p id='said'>A sentence the user commented on.</p>" +
        "<label><input type='checkbox' id='box'> Agreed</label>",
    ),
  );
  const thread = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Walk to me.",
    anchor: { element: "said" },
  });
  await openPage(page, served.url);

  await page.locator("#box").focus();
  await page.keyboard.press("t");
  await expect(page.locator(`[data-lf-thread="${thread.id}"]`).first()).toBeFocused();
});

test("the help overlay answers to one owner", async ({ page, serve }) => {
  const html = JOURNEY_V1.replace(
    "</main>",
    '<lf-draft id="draft-second"><pre>A second editable draft.</pre></lf-draft></main>',
  );
  const served = await serve(html);
  await openPage(page, served.url);

  await startupKeys.call("declareUnderDraftHeading", page.locator("body"));
  // On a draft, where both declarations stand.
  await page.locator("lf-draft").first().getByRole("button", { name: "Edit" }).focus();
  await page.keyboard.press("?");
  await expect(page.locator(".lf-command-reference")).toBeVisible();
  await expect(
    page.locator(".lf-command-reference h3", { hasText: "On a draft" }),
  ).toHaveCount(1);
  await expect(
    page.locator(".lf-command-reference", {
      hasText: "a project widget using the same heading",
    }),
  ).toBeVisible();
  await expect(
    page.locator('.lf-command-reference [role=option][data-lf-command="draft.edit"]'),
  ).toBeAttached();

  // Help is a scope: the table stands down behind it, so c must open nothing under
  // the sheet, neither a panel view nor the page comment in the panel's field.
  await page.keyboard.press("c");
  await expect(page.locator(".lf-floating-panel[data-lf-open]")).toHaveCount(0);
  await expect(page.locator(".lf-fp-field leaf-text")).not.toBeFocused();
});
