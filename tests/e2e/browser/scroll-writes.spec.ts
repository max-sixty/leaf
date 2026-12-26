/** The runtime's own scroll write (`setScroll`, `runtime/dom/arrivals.js`): it moves a
 *  box as far as the browser lets it, on whichever side of zero the box scrolls, and
 *  writes nothing that would leave a still box where it stands. */
import type * as ScrollWrites from "../../in_page/scroll_writes.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

const scrollWrites = inPage<typeof ScrollWrites>("tests/in_page/scroll_writes.js");

// Each style that decides which side of zero a box scrolls on, alone and in the
// combinations where two of them cancel. Chromium and Firefox agree on every one.
const ORIGINS: Readonly<Record<string, string>> = {
  plain: "",
  rtl: "direction: rtl;",
  "row-reverse": "display: flex; flex-direction: row-reverse;",
  "row-reverse-rtl": "display: flex; flex-direction: row-reverse; direction: rtl;",
  "column-reverse": "display: flex; flex-direction: column-reverse;",
  "inline-column-reverse": "display: inline-flex; flex-direction: column-reverse;",
  "wrap-reverse": "display: flex; flex-wrap: wrap-reverse;",
  "column-wrap-reverse": "display: flex; flex-flow: column wrap-reverse;",
  grid: "display: grid;",
  "vertical-rl": "writing-mode: vertical-rl;",
  "vertical-lr": "writing-mode: vertical-lr;",
  "vertical-rl-rtl": "writing-mode: vertical-rl; direction: rtl;",
  "vertical-lr-rtl": "writing-mode: vertical-lr; direction: rtl;",
  "sideways-lr": "writing-mode: sideways-lr;",
  "sideways-rl": "writing-mode: sideways-rl;",
};

test("a write from zero moves a box as far as the browser lets it", async ({
  page,
  serve,
}) => {
  const boxes = Object.entries(ORIGINS)
    .map(
      ([name, style]) =>
        `<div class="origin" id="${name}" style="width:200px;height:200px;overflow:auto;${style}">` +
        '<div style="width:600px;height:600px;flex:none"></div>' +
        '<div style="width:600px;height:600px;flex:none"></div></div>',
    )
    .join("");
  const served = await serve(leafPage("Scroll origins", boxes));
  await openPage(page, served.url);
  expect(await scrollWrites.call("misplaced", page, ".origin")).toEqual({});
});

for (const { label, style, openAxes } of [
  {
    label: "root-column-reverse",
    style: "html { display: flex; flex-direction: column-reverse; }",
    openAxes: 0,
  },
  {
    label: "body-vertical-rl",
    style: "body { writing-mode: vertical-rl; }",
    openAxes: 1,
  },
]) {
  test(`the page scrolls from the start of its principal flow (${label})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage("Page origin", '<div style="width:4000px;height:4000px"></div>', {
        head: `<style>${style}</style>`,
      }),
    );
    await openPage(page, served.url);
    expect(await scrollWrites.call("misplaced", page, "html")).toEqual({});
    if (openAxes > 0) {
      const unmoved = await consumeBrowserErrors(page, { code: "unmoved-scroll" });
      expect(unmoved).toHaveLength(openAxes);
    }
  });
}
