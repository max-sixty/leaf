/** Page keys beside the controls that take letters, and the help overlay. */
import type * as StartupKeys from "../../../in_page/startup_keys.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const startupKeys = inPage<typeof StartupKeys>("tests/in_page/startup_keys.js");

const TWO_DRAFTS_PAGE = leafPage(
  "Two drafts",
  `<h1>Two drafts</h1>
<lf-draft id="draft-first"><pre>Run the migration before deploying.</pre></lf-draft>
<lf-draft id="draft-second"><pre>A second editable draft.</pre></lf-draft>`,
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
  const served = await serve(TWO_DRAFTS_PAGE);
  await openPage(page, served.url);

  await startupKeys.call("declareUnderDraftHeading", page.locator("body"));
  // On a draft being edited, where both declarations stand.
  const draft = page.locator("lf-draft").first();
  await draft.getByRole("button", { name: "Edit" }).click();
  await draft.getByRole("button", { name: "Save" }).focus();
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
    page.locator('.lf-command-reference [role=option][data-lf-command="draft.save"]'),
  ).toBeAttached();

  // Help is a scope: the table stands down behind it, so c must open nothing under
  // the sheet, neither a panel view nor the page comment in the panel's field.
  await page.keyboard.press("c");
  await expect(page.locator(".lf-floating-panel[data-lf-open]")).toHaveCount(0);
  await expect(page.locator(".lf-fp-field leaf-text")).not.toBeFocused();
});
