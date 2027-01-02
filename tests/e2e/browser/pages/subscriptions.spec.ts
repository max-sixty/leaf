/** The subscriptions example's shared answers: the table holds what to cancel, and the
 *  year's saving and the month's charges follow it, whichever widget the user presses. */
import { undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { openPage } from "../../harness/waits.ts";

test("a subscription cancelled in the table or the calendar is cancelled in both", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve.authored("subscriptions")).url);
  const saving = page.locator("#saving");
  const crossedOut = page.locator("#charges [aria-pressed='true']");
  const charge = (name: string) => page.locator("#charges button", { hasText: name });
  const mark = (words: string) => page.getByRole("radio", { name: words });

  await test.step("a row nobody answered is still paid for", async () => {
    await expect(saving).toContainText("save $0 a year");
    await expect(crossedOut).toHaveCount(0);
  });

  await test.step("a mark in the table crosses out its charge", async () => {
    await mark("Cancel: Gym").click();
    await mark("Keep: Music").click();
    await expect(saving).toContainText("save $540 a year");
    await expect(crossedOut).toHaveText(["Gym $45"]);
  });

  await test.step("a charge pressed by keyboard marks its row, and again keeps it", async () => {
    await charge("Audiobooks").click();
    await expect(mark("Cancel: Audiobooks")).toBeChecked();
    await page.keyboard.press("Tab");
    await expect(charge("Photo editor")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(mark("Cancel: Photo editor")).toBeChecked();
    await expect(saving).toContainText("save $864 a year");
    await page.keyboard.press("Enter");
    await expect(mark("Keep: Photo editor")).toBeChecked();
    await expect(saving).toContainText("save $720 a year");
  });

  await test.step("Undo takes a press in the calendar back", async () => {
    await undo(page);
    await expect(mark("Cancel: Photo editor")).toBeChecked();
    await expect(charge("Photo editor")).toHaveAttribute("aria-pressed", "true");
  });
});
