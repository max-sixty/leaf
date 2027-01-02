/** The cheap-flight example's shared pick: whichever widget the user picks a flight in,
 *  the question holds it and every other widget shows it. */
import { expect, test } from "../../harness/fixtures.ts";
import { openPage } from "../../harness/waits.ts";

// The bands of a day slide to the flight the user picked.
test.use({ watchShifts: false });

test("a flight picked in one widget is the one every other widget shows", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve.authored("cheap-flight")).url);
  const journey = page.locator("#journey");
  const day = page.locator("#day");
  const cost = (name: string) => page.locator("#costs button", { hasText: name });
  const dot = (name: string) => page.locator("#fares button", { hasText: name });
  const trying = page.locator("#flight [role='radio'][aria-checked='true']");
  const tab = (name: string) => page.getByRole("tab", { name });

  await expect(journey).toContainText("Alarm3:25 am");
  await expect(journey).toContainText("Taxi");
  await expect(cost("6:05 am")).toHaveAttribute("aria-pressed", "true");

  await test.step("the chart picks for the list", async () => {
    await tab("Fares by hour").click();
    await expect(dot("6:05 am")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Tab");
    while (!(await dot("10:50 am").evaluate((node) => node === document.activeElement)))
      await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(dot("10:50 am")).toHaveAttribute("aria-pressed", "true");
    await expect(journey).toContainText("Alarm7:56 am");
    await expect(journey).not.toContainText("Taxi");
    await expect(page.locator("#costs")).toContainText("$21 more");
    await expect(day).toContainText("2 h 33 left");
    await tab("Flights").click();
    await expect(trying).toContainText("10:50 am");
  });

  await test.step("a cost bar picks for the list and the chart", async () => {
    await cost("7:45 pm").click();
    await expect(trying).toContainText("7:45 pm");
    await expect(day).toContainText("11:13 pm");
    await tab("Fares by hour").click();
    await expect(dot("7:45 pm")).toHaveAttribute("aria-pressed", "true");
  });

  await test.step("only Book answers the question", async () => {
    await tab("Flights").click();
    const asking = page.locator("#flight-q");
    await expect(asking).not.toContainText("Booked");
    await page.getByRole("button", { name: "Book this flight" }).click();
    await expect(page.getByRole("button", { name: "Booked" })).toBeDisabled();
    await cost("6:05 am").click();
    await expect(page.getByRole("button", { name: "Book this flight" })).toBeEnabled();
  });
});
