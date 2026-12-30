/** Real-browser smoke for acts refused over another device's unseen change: two browser
 *  contexts, offline/online reconnection, and `.lf-live` DOM announcement deduplication.
 *  Pure `through_seq`, row-scope, undo, and reload-replay cases live in
 *  `tests/runtime/outbox-undo.test.mjs`. */
import type { Browser, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import { openPage, sending } from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";

const SEATING = pageWidgets(
  {
    "lf-seats": {
      description: "Who sits at the far table.",
      attributes: { properties: {}, required: ["id"] },
      content: "empty",
      verbs: {
        seat: {
          detail: {
            properties: { far: { type: "array", items: { type: "string" } } },
            required: ["far"],
          },
        },
      },
    },
  },
  {
    "lf-seats.js": widgetFixture("guest-seats"),
  },
);

const PAGE = leafPage("Dinner", `<h1>Dinner</h1><lf-seats id="seats"></lf-seats>`);

type Fixtures = {
  browser: Browser;
  page: Page;
  serve: (page: string, options: object) => Promise<ServedPage>;
};
const open = async ({ browser, page, serve }: Fixtures) => {
  const served = await serve(PAGE, { files: SEATING });
  await openPage(page, served.url);
  const phone = await (await browser.newContext()).newPage();
  await openPage(phone, served.url);
  return { computer: page, phone };
};
const move = (device: Page, guest: string) =>
  device.getByRole("button", { name: `Move ${guest}` }).click();
const farTable = (device: Page, guests: string) =>
  expect(device.locator("#seats p")).toHaveText(`Far table: ${guests}`);

test("quick presses refused for one change on another device are told once", async ({
  browser,
  page,
  serve,
}) => {
  const { computer, phone } = await open({ browser, page, serve } as Fixtures);
  await phone.context().setOffline(true);
  for (const guest of ["Ada", "Cy", "Ben"]) await move(phone, guest);
  await sending(computer, "it", () => move(computer, "Ben"));
  await phone.evaluate(() => {
    const heard = new Set<string>();
    Object.assign(window, { heard });
    new MutationObserver(() => {
      for (const live of document.querySelectorAll("[aria-live]"))
        if (/^Not saved/.test(live.textContent)) heard.add(live.textContent.trim());
    }).observe(document, { childList: true, characterData: true, subtree: true });
  });
  await phone.context().setOffline(false);
  await expect(phone.getByText(/Not saved: Moved Ben/).first()).toBeVisible();
  // The live region says a notice's words a beat after the notice shows them
  // (transport/notifications.ts, `announceInLayer`).
  await expect(phone.locator(".lf-live")).toHaveText(/^Not saved: Moved Ben/);
  for (const device of [phone, computer]) await farTable(device, "Ben");
  expect(
    await phone.evaluate(() => [
      ...(window as Window & { heard?: Set<string> }).heard!,
    ]),
  ).toEqual(["Not saved: Moved Ben in the seats — Changed elsewhere"]);
  takeBrowserErrors(phone);
});
