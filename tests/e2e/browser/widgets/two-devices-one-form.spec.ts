/** Two devices in one form, at a person's pace: 1.5 s between presses. The phone's posts
 *  are refused until the signal is back, while it goes on hearing the computer. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, refuse } from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";

for (const changes of ["ticks Wide", "ticks Wide, unticks it and presses Ctrl+Z"])
  test(`the computer writes a note, and the phone ${changes}`, async ({
    browser,
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Shed",
        `<h1>Shed</h1><lf-playground id="shed" label="Which shed?"><form>
<label><input type="checkbox" name="lit"> Lit</label><label><input type="checkbox" name="wide"> Wide</label>
<label>Note <input name="note"></label><button>Build it</button></form></lf-playground>`,
      ),
    );
    await openPage(page, served.baseUrl);
    const phone = await (await browser.newContext()).newPage();
    await openPage(phone, served.baseUrl);
    await page.getByLabel("Note").fill("Side");
    await expect(phone.getByLabel("Note")).toHaveValue("Side");
    const pause = () => phone.waitForTimeout(1500);

    await phone.route("**/api/event", refuse);
    await phone.getByLabel("Lit").check();
    await phone.waitForTimeout(300);
    await page.getByLabel("Note").fill("Side door");
    await expect
      .poll(async () => JSON.stringify(await served.readEvents()))
      .toContain("Side door");
    await pause();
    await phone.getByLabel("Wide").check();
    await pause();
    if (changes.includes("Ctrl")) {
      await phone.getByLabel("Wide").uncheck();
      await pause();
      await phone.keyboard.press("ControlOrMeta+z");
      await phone.waitForTimeout(400);
    }
    await phone.unroute("**/api/event", refuse);
    await phone.waitForTimeout(4000);
    takeBrowserErrors(phone);
    for (const device of [phone, page])
      expect(
        await device
          .locator("#shed form")
          .evaluate((form) =>
            Object.fromEntries(new FormData(form as HTMLFormElement)),
          ),
      ).toEqual({ lit: "on", wide: "on", note: "Side door" });
  });
