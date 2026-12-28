/** A rota, the smallest widget whose one press changes two of its members: a swap gives
 *  each of two shifts the other's person. One undo takes one swap back. Two devices'
 *  swaps leave nobody on two shifts, unless one was worked out from a swap that is then
 *  refused for a shift the later one doesn't name. */
import type { Browser, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import { openPage, refuse } from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";
import { pageWidgets } from "./helpers.ts";

const ROTA = pageWidgets(
  {
    "lf-rota": {
      description: "Who is on which shift.",
      attributes: { properties: {}, required: ["id"] },
      content: "empty",
      verbs: {
        place: {
          unit: "places",
          unsent: true,
          detail: {
            properties: {
              places: { type: "object", additionalProperties: { type: "string" } },
            },
            required: ["places"],
          },
        },
      },
    },
  },
  {
    "lf-rota.js": `
import { Command, Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, RecordAction, widgetProps } from "/runtime/effect-widget.js";
const START = { mon: "Ada", tue: "Ben", wed: "Cy", thu: "Dee" };
const standing = ({ state }) =>
  Object.fromEntries(
    Object.entries(START).map(([shift, person]) => [
      shift,
      state.place.units[shift]?.detail.places[shift] ?? person,
    ]),
  );
const Message = Schema.TaggedStruct("Swapped", { one: Schema.String, other: Schema.String });
export default defineWidget("lf-rota", Html.component({
  name: "Rota",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: ($, { one, other }) => {
    const now = standing($.props);
    const places = { [one]: now[other], [other]: now[one] };
    return $.run(
      RecordAction.make({ verb: "place", detail: { places } }).pipe(Command.asNoop),
    );
  },
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.p.children(
          Object.entries(standing(h.props)).map(([shift, person]) => shift + " " + person).join(", "),
        ),
        ...[["mon", "tue"], ["tue", "wed"], ["wed", "thu"], ["mon", "thu"]].map(([one, other]) =>
          h.button
            .key(one + other)
            .attrs({ type: "button" })
            .on("click", Message.make({ one, other }))
            .children(one + " with " + other),
        ),
      ),
    ),
}));
`,
  },
);

const swap = (device: Page, shifts: string) =>
  device.getByRole("button", { name: shifts }).click();
type Fixtures = {
  browser: Browser;
  page: Page;
  serve: (page: string, options: object) => Promise<ServedPage>;
};
const open = async ({ browser, page, serve }: Fixtures) => {
  const served = await serve(
    leafPage("Rota", '<h1>Rota</h1><lf-rota id="rota"></lf-rota>'),
    { files: ROTA },
  );
  await openPage(page, served.baseUrl);
  const phone: Page = await (await browser.newContext()).newPage();
  await openPage(phone, served.baseUrl);
  return { served, phone };
};
const reads = async (devices: readonly Page[], rota: string) => {
  for (const device of devices)
    await expect(device.locator("#rota p")).toHaveText(rota);
};

test("one undo takes back a whole swap", async ({ browser, page, serve }) => {
  const { phone } = await open({ browser, page, serve } as Fixtures);
  await swap(page, "mon with tue");
  await reads([page, phone], "mon Ben, tue Ada, wed Cy, thu Dee");
  await page.keyboard.press("ControlOrMeta+z");
  await reads([page, phone], "mon Ada, tue Ben, wed Cy, thu Dee");
});

for (const [here, there, rota] of [
  // Different shifts: both stand.
  [["mon with tue"], "wed with thu", "mon Ben, tue Ada, wed Dee, thu Cy"],
  // One shift in both: the swap that reaches the log second gives way whole.
  [["mon with tue"], "tue with wed", "mon Ada, tue Cy, wed Ben, thu Dee"],
  // The first gives way for Monday. The second names neither Monday nor Thursday, so it
  // stands with the person the first had moved, who is then on two shifts.
  [
    ["mon with tue", "tue with wed"],
    "mon with thu",
    "mon Dee, tue Cy, wed Ada, thu Ada",
  ],
] as const)
  test(`the phone swaps ${here.join(", then ")} without a signal as the computer swaps ${there}`, async ({
    browser,
    page,
    serve,
  }) => {
    const { served, phone } = await open({ browser, page, serve } as Fixtures);
    await phone.route("**/api/event", refuse);
    for (const shifts of here) await swap(phone, shifts);
    await swap(page, there);
    await expect
      .poll(async () =>
        (await served.readEvents()).some(({ kind }) => kind === "action"),
      )
      .toBe(true);
    await phone.waitForTimeout(1500);
    await phone.unroute("**/api/event", refuse);
    await phone.waitForTimeout(4000);
    takeBrowserErrors(phone);
    await reads([page, phone], rota);
  });

// The phone's own acts, kept from before its page closed.
for (const [here, there, rota] of [
  // A later act on other members: the kept one is sent, and both stand.
  [["mon with tue"], "wed with thu", "mon Ben, tue Ada, wed Dee, thu Cy"],
  [["mon with tue"], "tue with wed", "mon Ada, tue Cy, wed Ben, thu Dee"],
  // The first gives way, and the one worked out from it stands, as above.
  [
    ["mon with tue", "tue with wed"],
    "mon with thu",
    "mon Dee, tue Cy, wed Ada, thu Ada",
  ],
  // Neither covers the other, so both are kept, and sent in turn.
  [["mon with tue", "tue with wed"], null, "mon Ben, tue Cy, wed Ada, thu Dee"],
] as const)
  test(`the phone swaps ${here.join(", then ")} without a signal, and opens again after ${there ?? "no other swap"}`, async ({
    browser,
    page,
    serve,
  }) => {
    const { served, phone } = await open({ browser, page, serve } as Fixtures);
    await phone.route("**/api/event", refuse);
    for (const shifts of here) await swap(phone, shifts);
    await phone.waitForTimeout(500);
    takeBrowserErrors(phone);
    await phone.goto("about:blank");
    if (there) {
      await swap(page, there);
      await expect
        .poll(async () =>
          (await served.readEvents()).some(({ kind }) => kind === "action"),
        )
        .toBe(true);
    }
    await phone.unroute("**/api/event", refuse);
    await openPage(phone, served.baseUrl);
    await phone.waitForTimeout(2000);
    await reads([page, phone], rota);
  });
