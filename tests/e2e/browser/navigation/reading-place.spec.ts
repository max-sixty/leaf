/** A reading place names what the page shows at the reading line, in the column the
 *  reader is in. */
import type { Page } from "playwright/test";
import type * as ReadingPlace from "../../../in_page/navigation_reading_place.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  openPage,
  rendered,
  resized,
  scrollSettled,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";

const reading = inPage<{
  placeRead: () => ReturnType<typeof ReadingPlace.placeRead>;
  blockRead: () => ReturnType<typeof ReadingPlace.blockRead>;
  callsRead: () => ReturnType<typeof ReadingPlace.callsRead>;
}>("tests/in_page/navigation_reading_place.js");

const times = (n: number, make: (n: number) => string) =>
  Array.from({ length: n }, (_, i) => make(i)).join("");
const sentences = (n: number, count: number) =>
  Array.from({ length: count }, (_, i) => `Sentence ${n}.${i} of this paragraph.`).join(
    " ",
  );
const topOf = (page: Page, id: string) =>
  page.locator(`#${id}`).evaluate((node) => node.getBoundingClientRect().top);
async function scrollTo(page: Page, top: number) {
  await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), top);
  await scrollSettled(page);
}
async function scrollBy(page: Page, top: number) {
  await page.evaluate((top) => window.scrollBy({ top, behavior: "instant" }), top);
  await scrollSettled(page);
}

test("a revision keeps the line behind a modal dialog", async ({ page, serve }) => {
  const words = times(
    100,
    (n) =>
      `<p id="p${n}">Paragraph ${n} of the long page, with words enough to name.</p>`,
  );
  const head = "<style>html { overflow-anchor: none }</style>";
  const served = await serve(leafPage("A page behind a dialog", words, { head }));
  await openPage(page, served.baseUrl);
  await scrollBy(page, await topOf(page, "p50"));
  const before = await topOf(page, "p50");
  await page.keyboard.press("?");
  await expect(page.locator("dialog:modal")).toBeVisible();
  const added = times(9, (n) => `<p>Added ${n} above.</p>`);
  await served.publish(
    2,
    leafPage("A page behind a dialog", added + words, { head }),
    "Added words above.",
  );
  await waitForRevision(page, 2);
  await expect(page.locator("dialog:modal")).toBeVisible();
  expect(Math.abs((await topOf(page, "p50")) - before)).toBeLessThanOrEqual(1);
});

for (const [shows, filling] of [
  [
    "a figure",
    '<figure><svg width="600" height="2000"><rect width="600" height="2000"/></svg></figure>',
  ],
  ["blank space", '<div style="padding-top: 2000px"></div>'],
] as const)
  test(`a reading in ${shows} measures no more on a longer page`, async ({
    page,
    serve,
  }) => {
    const calls = [];
    for (const length of [100, 400]) {
      const served = await serve(
        leafPage(
          "Paragraphs below",
          `<h1>Above</h1>${filling}` +
            times(length, (n) => `<p>Paragraph ${n} below the filling.</p>`),
        ),
      );
      await openPage(page, served.url);
      await scrollTo(page, 700);
      calls.push(await reading.call("callsRead", page));
    }
    expect(calls[1]).toEqual(calls[0]);
  });

test("the edge holds the part of a tall picture it cuts", async ({ page, serve }) => {
  const picture = (id: string) =>
    `<svg id="${id}" viewBox="0 0 100 200" style="display:block;width:600px;height:1200px">` +
    '<rect width="100" height="200" fill="#ddd"/><text x="5" y="150">A label</text></svg>';
  const served = await serve(
    leafPage(
      "Tall pictures",
      `<div id="above"></div><figure>${picture("figured")}` +
        "<figcaption>What the picture shows.</figcaption></figure>" +
        `<p>${picture("inline")}</p><div style="height:2000px"></div>`,
      {
        head:
          "<style>html { overflow-anchor: none }" +
          " @media (width < 900px) { #above { height: 250px } }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  for (const id of ["figured", "inline"]) {
    await resized(page, 1000, 700);
    await scrollSettled(page);
    await scrollBy(page, (await topOf(page, id)) + 300);
    await resized(page, 800, 700);
    await scrollSettled(page);
    expect(Math.abs((await topOf(page, id)) + 300), id).toBeLessThanOrEqual(2);
  }
});

test(
  "a reload keeps a line inside a wrapped paragraph",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Long paragraphs",
        times(12, (n) => `<p id="p${n}">${sentences(n, 40)}</p>`),
      ),
    );
    await openPage(page, served.url);
    await resized(page, 390, 700);
    await scrollBy(page, (await topOf(page, "p6")) + 200);
    const before = await topOf(page, "p6");
    await page.reload();
    await waitUntilReady(page);
    await scrollSettled(page);
    expect(Math.abs((await topOf(page, "p6")) - before)).toBeLessThanOrEqual(1);
  },
);

test("a pointer beside the reading names the line at the edge", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Beside the reading",
      "<style>.beside { position: absolute; left: 0; width: 150px }</style>" +
        '<div style="position: relative; padding-left: 200px">' +
        '<nav class="beside" style="top: 1500px">' +
        times(40, (n) => `<p>Route ${n} of the page.</p>`) +
        '</nav><p class="beside" style="top: 6500px">A note further down.</p>' +
        times(300, (n) => `<p id="p${n}">Paragraph ${n} of the page.</p>`) +
        "</div>",
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1000, 700);
  const left = await page
    .locator(".beside")
    .first()
    .evaluate((node) => node.getBoundingClientRect().left);
  for (const top of [1800, 6000]) {
    await scrollTo(page, top);
    await page.mouse.click(left + 20, 550);
    await rendered(page);
    const { quote } = await reading.call("placeRead", page);
    expect(quote).toMatch(/^Paragraph /);
    const line = await page.getByText(String(quote), { exact: true }).boundingBox();
    expect(line?.y).toBeLessThan(150);
  }
});

test("a walk starts in the column the pointer is in", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Two columns",
      "<style>.pair { display: grid; grid-template-columns: 1fr 1fr }</style>" +
        '<div class="pair"><div><p id="left">Left words at the top.</p></div>' +
        '<div><p id="right" style="margin-top: 150px">Right words further down.</p>' +
        "</div></div>",
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1000, 600);
  for (const side of ["right", "left"]) {
    await page.locator(`#${side}`).hover();
    await rendered(page);
    expect(await reading.call("blockRead", page)).toBe(side);
  }
});

/** The smaller type's lines start a little nearer the edge at some scrolls. */
test("a place stays in the reader's column beside one of smaller type", async ({
  page,
  serve,
}) => {
  const column = (side: string) =>
    times(40, (n) => `<p>${side} ${n} ${sentences(n, 6)}</p>`);
  const served = await serve(
    leafPage(
      "Two columns",
      "<style>.pair { display: grid; grid-template-columns: 1fr 1fr }" +
        " aside { font-size: 80% }</style>" +
        `<div class="pair"><div>${column("Left")}</div>` +
        `<aside>${column("Right")}</aside></div>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1000, 600);
  for (const [side, x] of [
    ["left", 300],
    ["right", 700],
  ] as const) {
    await page.mouse.move(x, 300);
    for (let top = 900; top < 1100; top += 25) {
      await scrollTo(page, top);
      const { quote } = await reading.call("placeRead", page);
      const sides = await page
        .locator("p", { hasText: String(quote).slice(0, 60) })
        .evaluateAll((all) =>
          all.map((p) => (p.closest("aside") ? "right" : "left") as string),
        );
      expect(sides, `at ${top}: ${quote}`).toContain(side);
    }
  }
});

test("a walk under a workspace's short title starts in its first pane", async ({
  page,
  serve,
}) => {
  const pane = (id: string) =>
    `<lf-pane id="${id}" label="${id}"><div class="scroll" id="${id}-body">` +
    `${times(60, () => "<p>Words of a long pane.</p>")}</div></lf-pane>`;
  const served = await serve(
    leafPage(
      "Two panes",
      "<style>#panes { display: grid; grid-template-columns: 1fr 1fr;" +
        " min-height: 0 } .scroll { overflow: auto; min-height: 0 }</style>" +
        '<header><h1 id="title">Desk</h1></header>' +
        `<div id="panes">${pane("first")}${pane("second")}</div>`,
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  await page.keyboard.press("j");
  await expect(page.locator("#first-body")).not.toHaveJSProperty("scrollTop", 0);
  await expect(page.locator("#second-body")).toHaveJSProperty("scrollTop", 0);
});
