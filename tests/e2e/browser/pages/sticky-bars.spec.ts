/** Sticky widget bars, flowing workspace headers and pinned table row names cover the
 *  lifted content of their own scrolling regions and pass under earlier sticky page
 *  controls. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, resized } from "../../harness/waits.ts";

test.use({ watchShifts: false });

/** Scroll `scrollTo` to `offset` below the window's top, which puts `under` behind
 *  `over`, and read whether the two overlap and which one a press there reaches. */
const overlap = (
  page: Page,
  at: {
    over: string;
    under: string;
    scrollTo: string;
    offset: number;
    clearOf?: readonly [left: string, right: string];
  },
) =>
  page.evaluate(({ over, under, scrollTo, offset, clearOf }) => {
    const box = (selector: string) =>
      document.querySelector(selector)!.getBoundingClientRect();
    window.scrollTo({ top: 0, behavior: "instant" });
    window.scrollTo({ top: box(scrollTo).top + offset, behavior: "instant" });
    const [o, u] = [box(over), box(under)];
    let left = Math.max(o.left, u.left);
    let right = Math.min(o.right, u.right);
    if (clearOf) {
      left = Math.max(left, box(clearOf[0]).right + 12);
      right = Math.min(right, box(clearOf[1]).left - 12);
    }
    const top = Math.max(o.top, u.top);
    const bottom = Math.min(o.bottom, u.bottom);
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return {
      overlaps: right - left > 4 && bottom - top > 4,
      onTop: document.querySelector(over)!.contains(hit),
    };
  }, at);

const COVERS = { overlaps: true, onTop: true };
const DIAL = "#page-dial .lf-dial-bar";

test(
  "sticky bars stay above lifted content and below earlier sticky controls",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Sticky stacking order",
        `<h1>Sticky stacking order</h1>
<p class="gist">Summary for the detail dial.</p>
<details><summary>More detail</summary><p>Detail copy.</p></details>
<button id="outer-sticky" type="button">Outer</button>
<lf-dial id="page-dial">
<lf-timeline id="timeline" label="Deploy order">
  <lf-lane label="Build">
    <lf-event id="compile" at="0" end="2000" label="Start"></lf-event>
    <lf-event id="verify" at="5000" end="9500" label="Verify right edge"></lf-event>
  </lf-lane>
</lf-timeline>

<lf-group id="pg-ask" label="Narrow playground">
  <h2 id="pg-ask-h">Narrow playground</h2>
  <lf-playground id="pg-narrow" controls="top">
    <form>
      <fieldset id="narrow-mode"><legend>Mode</legend>
        <label><input type="radio" name="narrow-mode" value="a" checked> A</label>
        <label><input type="radio" name="narrow-mode" value="b"> B</label>
      </fieldset>
    <button>Use these settings</button></form>
    <div class="stage"><div id="pg-z3" class="lift-3">Authored z-index 3</div></div>
    <lf-playground-output>Narrow output</lf-playground-output>
  </lf-playground>
</lf-group>

<lf-motion id="study" duration="1000" label="Motion study">
  <div class="stage"><div id="motion-z3" class="lift-3">Motion z-index 3</div></div>
</lf-motion>

<lf-deck id="deck">
  <div id="card-1"><div id="deck-z5" class="lift-5">Deck z-index 5</div></div>
  <div id="card-2"><p>Second card</p></div>
</lf-deck>
</lf-dial>

<section class="layout-workspace" id="ws">
  <header id="ws-header"><h2>Flowing workspace</h2></header>
  <lf-pane id="ws-pane" label="Pane">
    <div class="tall-pane">Workspace body</div>
  </lf-pane>
</section>

<table id="row-table">
  <thead>
    <tr><th>Metric</th><th>Positioned column</th><th>Tail column</th></tr>
  </thead>
  <tbody>
    <tr>
      <th scope="row" id="tbl-row-head">Pinned row label</th>
      <td><span id="tbl-rel">Positioned cell scrolling under the row label</span></td>
      <td>Trailing column text keeping the table wider than the column</td>
    </tr>
    <tr>
      <th scope="row">Second row</th>
      <td>More text</td>
      <td>More text</td>
    </tr>
  </tbody>
</table>
<div style="height: 800px"></div>
`,
        {
          layout: null,
          head: `<style>
#outer-sticky {
  position: sticky;
  top: var(--lf-top);
  z-index: 1;
  display: block;
  width: 80px;
  height: 28px;
}
.lift-3 { position: relative; z-index: 3; height: 900px; }
.lift-5 { position: relative; z-index: 5; height: 900px; }
.tall-pane { height: 700px; }
#row-table th, #row-table td { white-space: nowrap; min-width: 240px; }
#tbl-rel { position: relative; display: inline-block; }
</style>`,
        },
      ),
      { packages: ["default", "detail", "playground", "motion", "deck", "timeline"] },
    );
    await page.setViewportSize({ width: 600, height: 700 });
    await openPage(page, served.url);
    await resized(page, 600, 700);

    await test.step("the dial covers a timeline's label", async () => {
      const label = "#timeline .lf-timeline-event:last-child .lf-timeline-label";
      expect(
        await overlap(page, { over: DIAL, under: label, scrollTo: label, offset: -14 }),
      ).toEqual(COVERS);
    });

    for (const [bar, content] of [
      ["#pg-narrow > form", "#pg-z3"],
      ["#study [part~='controls']", "#motion-z3"],
      ["#deck .lf-deck-bar", "#deck-z5"],
    ] as const) {
      await test.step(`${bar} covers ${content}`, async () => {
        expect(
          await overlap(page, {
            over: bar,
            under: content,
            scrollTo: content,
            offset: 120,
            clearOf: ["#outer-sticky", DIAL],
          }),
        ).toEqual(COVERS);
      });
      // In this narrow window the settings stand at its lower edge, away from the dial.
      if (content === "#pg-z3") continue;
      await test.step(`the dial covers ${bar}`, async () => {
        expect(
          await overlap(page, {
            over: DIAL,
            under: bar,
            scrollTo: content,
            offset: 120,
          }),
        ).toEqual(COVERS);
      });
    }

    await test.step("a page control covers a workspace's header", async () => {
      expect(
        await overlap(page, {
          over: "#outer-sticky",
          under: "#ws-header",
          scrollTo: "#ws-header",
          offset: 120,
        }),
      ).toEqual(COVERS);
    });

    await test.step("a row's name covers its cells and passes under the page control", async () => {
      const name = "#tbl-row-head";
      // The cell stands 16px past the name's start edge once the table has scrolled.
      await page.locator("#row-table").evaluate((table) => {
        const start = (id: string) =>
          document.getElementById(id)!.getBoundingClientRect().left;
        table.scrollLeft += start("tbl-rel") - start("tbl-row-head") - 16;
      });
      expect(
        await overlap(page, {
          over: name,
          under: "#tbl-rel",
          scrollTo: name,
          offset: -220,
        }),
      ).toEqual(COVERS);
      expect(
        await overlap(page, {
          over: "#outer-sticky",
          under: name,
          scrollTo: name,
          offset: -4,
        }),
      ).toEqual(COVERS);
    });
  },
);
