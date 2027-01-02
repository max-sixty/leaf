/** The half-dome example's shared place: whichever drawing of the walk the user points
 *  at, every other one shows the same place, and the keyboard reaches it too. */
import { expect, test } from "../../harness/fixtures.ts";
import { openPage } from "../../harness/waits.ts";

// The place moves with the pointer.
test.use({ watchShifts: false });

test("a place pointed at in one drawing of the walk is the one every other shows", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve.authored("half-dome")).url);
  const map = page.locator("#map .said");
  const climb = page.locator("#climb .said");
  const times = page.locator("#sky .then");
  const tab = (name: string) => page.getByRole("tab", { name });

  await expect(map).toHaveText("The foot of the cables");
  await expect(climb).toContainText("8,390 ft");
  await expect(times).toHaveText(["10:45 am", "12:45 pm", "2:45 pm"]);

  await test.step("the storm shows where the 9:00 start would stand", async () => {
    const clouds = page.locator("#sky .clouds");
    const { width, height } = (await clouds.boundingBox())!;
    // Half past three, in hours from five in the morning to ten at night.
    await clouds.hover({
      position: { x: (width * 10.5) / 17, y: height / 2 },
    });
    await expect(map).toHaveText("The top of Half Dome");
    await expect(climb).toContainText("8,840 ft");
    await expect(times.last()).toHaveText("3:10 pm");
  });

  await test.step("the list takes the map's place with the same place marked", async () => {
    await tab("Places and times").click();
    const here = page.locator("#stops [aria-current='location']");
    await expect(here).toContainText("The top of Half Dome");
    await page.locator("#stops button", { hasText: "Clark Point" }).press("Enter");
    await expect(here).toContainText("Clark Point");
    await expect(climb).toContainText("12.9 miles");
    await tab("Map").click();
    await expect(map).toHaveText("Clark Point");
  });

  await test.step("the arrow keys walk the climb", async () => {
    await page.locator("#climb [role='slider']").press("ArrowLeft");
    await expect(climb).toContainText("12.8 miles");
    await expect(times.first()).not.toHaveText("3:33 pm");
  });

  await test.step("a press on a start's time answers the question", async () => {
    await expect(page.locator("#start [selected]")).toHaveCount(0);
    await page.locator("#sky button", { hasText: "5:00" }).click();
    await expect(page.locator("#start [selected]")).toHaveId("start-5");
  });
});
