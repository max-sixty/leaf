/** An act goes in only over what its widget showed when the user made it. A widget draws
 *  from the user's own unanswered act, so it doesn't show another device's change that
 *  has reached the tab since. The widgets here are a seating plan, with one state for the
 *  whole widget, and a table, with one for each row. */
import type { Browser, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  holdMatching,
  openPage,
  refuse,
  roundTrip,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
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

const PAGE = leafPage(
  "Dinner",
  `<h1>Dinner</h1><lf-seats id="seats"></lf-seats>
<lf-group id="ask"><h2>Which dishes?</h2><lf-table id="menu" answers="Yes, No"><table>
<thead><tr><th>Dish</th></tr></thead>
<tbody><tr id="soup"><td>Soup</td></tr><tr id="tart"><td>Tart</td></tr></tbody>
</table></lf-table></lf-group>`,
);

type Fixtures = {
  browser: Browser;
  page: Page;
  serve: (page: string, options: object) => Promise<ServedPage>;
};
const open = async ({ browser, page, serve }: Fixtures) => {
  const served = await serve(PAGE, { files: SEATING, packages: ["table"] });
  await openPage(page, served.url);
  const phone = await (await browser.newContext()).newPage();
  await openPage(phone, served.url);
  return { computer: page, phone };
};
const move = (device: Page, guest: string) =>
  device.getByRole("button", { name: `Move ${guest}` }).click();
const answer = (device: Page, dish: string, said: string) =>
  device.locator(`#${dish} [data-lf-answer=${said}]`).click();
const answered = (device: Page, dish: string, said: string) =>
  expect(
    device.locator(`#${dish} [data-lf-answer]`).filter({
      has: device.locator("[aria-checked=true]"),
    }),
  ).toHaveAttribute("data-lf-answer", said);
const farTable = (device: Page, guests: string) =>
  expect(device.locator("#seats p")).toHaveText(`Far table: ${guests}`);
const hold = (device: Page) => device.route("**/api/event", refuse);
const send = (device: Page) => device.unroute("**/api/event", refuse);
for (const reloads of [false, true])
  test(`a second act made before the first is answered leaves another device's change${reloads ? ", sent by the next page" : ""}`, async ({
    browser,
    page,
    serve,
  }) => {
    const { computer, phone } = await open({ browser, page, serve } as Fixtures);
    await hold(phone);
    await move(phone, "Ada");
    await sending(computer, "it", () => move(computer, "Ben"));
    await told(phone);
    // The plan goes on showing the phone its own unanswered act.
    await farTable(phone, "Ada");
    await move(phone, "Cy");
    await farTable(phone, "Ada, Cy");
    if (reloads) await phone.reload();
    await send(phone);
    for (const device of [phone, computer]) await farTable(device, "Ben");
    await expect(phone.getByText(/Not (saved|sent): .*Moved Cy/).first()).toBeVisible();
    takeBrowserErrors(phone);
  });

test("a row the user saw change is theirs to change while another row is unanswered", async ({
  browser,
  page,
  serve,
}) => {
  const { computer, phone } = await open({ browser, page, serve } as Fixtures);
  await hold(phone);
  await answer(phone, "soup", "Yes");
  await sending(computer, "it", () => answer(computer, "tart", "Yes"));
  await told(phone);
  await answer(phone, "tart", "No");
  await send(phone);
  for (const device of [phone, computer]) {
    await answered(device, "soup", "Yes");
    await answered(device, "tart", "No");
  }
  takeBrowserErrors(phone);
});

test("an act made once the first is answered goes in over another device's change", async ({
  browser,
  page,
  serve,
}) => {
  const { computer, phone } = await open({ browser, page, serve } as Fixtures);
  await move(phone, "Ada");
  await farTable(computer, "Ada");
  await sending(computer, "it", () => move(computer, "Ben"));
  await told(phone);
  await farTable(phone, "Ada, Ben");
  await move(phone, "Cy");
  for (const device of [phone, computer]) await farTable(device, "Ada, Ben, Cy");
});

test("an act made after undoing the unanswered one goes in over another device's change", async ({
  browser,
  page,
  serve,
}) => {
  const { computer, phone } = await open({ browser, page, serve } as Fixtures);
  await hold(phone);
  await move(phone, "Ada");
  await sending(computer, "it", () => move(computer, "Ben"));
  await told(phone);
  await phone.keyboard.press("ControlOrMeta+z");
  await farTable(phone, "Ben");
  await move(phone, "Cy");
  await send(phone);
  for (const device of [phone, computer]) await farTable(device, "Ben, Cy");
  takeBrowserErrors(phone);
});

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

test("a move goes in as its tab reloads, over the tab's own one admitted since, once a later one is undone", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE, { files: SEATING, packages: ["table"] });
  await openPage(page, served.url);
  const held = await holdMatching(page, () => true);
  await move(page, "Ada");
  const first = await held.next();
  await move(page, "Ben");
  await farTable(page, "Ada, Ben");
  await first.continue();
  await held.next();
  await told(page);
  await move(page, "Cy");
  await farTable(page, "Ada, Ben, Cy");
  await page.keyboard.press("ControlOrMeta+z");
  await farTable(page, "Ada, Ben");
  await page.reload({ waitUntil: "commit" });
  await held.release();
  await waitUntilReady(page);
  await roundTrip(page);
  await farTable(page, "Ada, Ben");
  expect((await served.readEvents()).at(-1)!["detail"]).toEqual({
    far: ["Ada", "Ben"],
  });
  await expect(page.getByText(/Not sent/)).toHaveCount(0);
  takeBrowserErrors(page);
});
