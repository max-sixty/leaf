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

test("the computer sets a share while the phone types another", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Bread",
      `<h1>Bread</h1><lf-playground id="bread" label="How many of each?"><form>
${["Rye", "Oat", "Plain"].map((name) => `<label>${name} <input type="number" name="${name}" value="40"></label>`).join("")}
</form></lf-playground><script>
  // The three make 120: the one after the one typed in takes up the difference.
  document.addEventListener("input", ({ target, isTrusted }) => {
    if (!isTrusted) return;
    const all = [...document.querySelectorAll("#bread input")];
    const at = all.indexOf(target);
    const [next, last] = [all[(at + 1) % 3], all[(at + 2) % 3]];
    next.value = 120 - target.value - last.value;
  });
</script>`,
    ),
  );
  await openPage(page, served.baseUrl);
  const phone = await (await browser.newContext()).newPage();
  await openPage(phone, served.baseUrl);
  // The phone types on, never pausing, until the computer's shares arrive.
  await phone.getByLabel("Oat").fill("30");
  await page.getByLabel("Plain").fill("30");
  await page.keyboard.press("Tab");
  const rye = phone.getByLabel("Rye");
  for (let oat = 10; (await rye.inputValue()) !== "50"; oat = 10 + ((oat - 9) % 20))
    await phone.getByLabel("Oat").fill(String(oat));
  const shares = (device: typeof page) =>
    device
      .locator("#bread input")
      .evaluateAll((all) =>
        all.map((each) => Number((each as HTMLInputElement).value)),
      );
  await expect(phone.getByText(/^Not saved/).first()).toBeAttached();
  for (const device of [page, phone])
    await expect.poll(() => shares(device)).toEqual([50, 40, 30]);
  takeBrowserErrors(phone);
});
