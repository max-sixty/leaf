/** The checkout-incident example: widgets that share a stretch of time by `outputs`,
 *  `for` and `Invoke`, whichever of them the user changes it in. */
import { expect, test } from "../../harness/fixtures.ts";
import { openPage, resized } from "../../harness/waits.ts";

test.use({ watchShifts: false });

test("a stretch set in one widget is the one every other widget shows", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve.authored("checkout-incident")).url);
  await resized(page, 1440, 900);
  const stretch = page.locator("#checkout-chart output");
  const total = page.locator("#total");
  const log = page.locator("#checkout-log");
  const wallet = page.locator("#who li", { hasText: "Wallet" });
  await expect(stretch).toHaveText("14:07 – 14:19");
  await expect(total).toContainText("1,246 of 8,130");

  await test.step("a drag across the chart", async () => {
    const plot = (await page.locator("#checkout-chart .plot").boundingBox())!;
    const at = (minute: number) => plot.x + (plot.width * minute) / 60;
    await page.mouse.move(at(5), plot.y + 60);
    await page.mouse.down();
    await page.mouse.move(at(20), plot.y + 60, { steps: 4 });
    await page.mouse.up();
    await expect(stretch).toHaveText("13:35 – 13:50");
    await expect(total).toContainText("in 15 min");
    await expect(log).toContainText("create index orders_email_idx: started");
    await expect(log).not.toContainText("401");
  });

  await test.step("a press on a change, which also shows its patch", async () => {
    await page.getByRole("button", { name: /^13:54/ }).click();
    await expect(stretch).toHaveText("13:49 – 13:59");
    await expect(log).toContainText("wallet token cached: ttl=1500 expires_in=774");
    await page.getByRole("button", { name: /^14:05/ }).click();
    await expect(stretch).toHaveText("14:00 – 14:10");
    await expect(page.locator("#diff-web")).toBeVisible();
    await expect(page.locator("#diff-token")).toBeHidden();
  });

  await test.step("the keyboard on one end, read in the other tab", async () => {
    await page.getByRole("slider", { name: "Start of the stretch" }).focus();
    for (let i = 0; i < 7; i += 1) await page.keyboard.press("ArrowRight");
    await expect(stretch).toHaveText("14:07 – 14:10");
    await page.getByRole("tab", { name: "Who it hit" }).click();
    await expect(wallet).toContainText("97%");
    await page.getByRole("button", { name: "Whole hour" }).click();
    await expect(wallet).not.toContainText("97%");
    await expect(stretch).toHaveText("13:30 – 14:30");
  });
});
