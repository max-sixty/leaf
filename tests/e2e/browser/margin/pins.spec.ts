/** Where a margin pin stands over the content, how it folds and unfolds its actions,
 *  keeps clear of the page's controls, and hides with the annotation layer. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as PinReading from "../../../../dev/in_page/pin_reading.ts";
import {
  anchors as pinCaseAnchors,
  CASES as PIN_CASES,
  events as pinCaseEvents,
  PIN_VIEWPORTS,
  type PinReading as PinCatalogReading,
  source as pinCatalogSource,
  unaccepted as pinCaseUnaccepted,
  VIEWPORTS as PIN_CATALOG_VIEWPORTS,
} from "../../../../dev/ts/commands/_placement/pin-cases.ts";
import type * as Focus from "../../../in_page/focus.ts";
import type * as MarginPins from "../../../in_page/margin_pins.ts";
import type * as RenderedWords from "../../../in_page/rendered_words.ts";
import {
  appendComment,
  commentOn,
  type Edges,
  readEdges,
  rectsMeet,
  textField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  FOLDING_PAGE,
  PANEL_PAGE,
  regionsSideBySide,
  solidSvg,
} from "../../harness/pages.ts";
import { addTestWidgetPackage, leafPage } from "../../harness/serve.ts";
import { exampleMediaBytes, REPO_ROOT } from "../../harness/session.ts";
import {
  expectNear,
  marginsLaidOut,
  openNewPage,
  openPage,
  PANEL,
  panelControl,
  paneScrollBehavior,
  pressVisible,
  rendered,
  resized,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { pageWidgets } from "../../harness/widget-fixture.ts";
import {
  claimPage,
  contributions,
  rowFor,
  scrollInstant,
  wheelStep,
} from "./helpers.ts";

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const marginPins = inPage<typeof MarginPins>("tests/in_page/margin_pins.js");
const renderedWords = inPage<typeof RenderedWords>("tests/in_page/rendered_words.js");
const pinReadingInPage = inPage<typeof PinReading>("dev/in_page/pin_reading.js");

const CHROME_ROOT = ".lf-chrome";
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

const paintedWords = (page: Page, selector: string) =>
  renderedWords.call("paintedWords", page, selector);
const readAllEdges = (loc: Locator) =>
  loc.evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect().toJSON() as Edges));
const visibleEntries = (page: Page, target: string) =>
  page.evaluate(
    (id) =>
      [...document.querySelectorAll(`[data-lf-margin-for="${id}"] .lf-margin-entry`)]
        .filter((e) => e.checkVisibility())
        .map((e) => e.getBoundingClientRect().toJSON() as Edges),
    target,
  );

async function pinReading(page: Page, target: string) {
  const [parts, words] = await Promise.all([
    marginPins.call("pinParts", page, target),
    paintedWords(page, "main"),
  ]);
  return { ...parts, words };
}

function pinDistance(carrier: Edges, parts: readonly Edges[]): number {
  return Math.min(
    ...parts.map((part) =>
      Math.hypot(
        Math.max(0, part.left - carrier.right, carrier.left - part.right),
        Math.max(0, part.top - carrier.bottom, carrier.top - part.bottom),
      ),
    ),
  );
}

const FIXED_CANVAS = `<!doctype html>
<html lang="en"><head><title>Canvas</title>
<style>html { overflow: hidden } main { position: relative; width: 600px; height: 1000px }</style>
</head><body data-rail="none"><main>
<p id="target" style="position: absolute; top: 700px; left: 40px; width: 300px; margin: 0">
A label on the canvas.</p></main></body></html>`;

const FOOTER_QUESTION_PAGE = leafPage(
  "an Ask in a pane's footer",
  `<div id="ask-split"><lf-pane id="ask-pane" label="Summary"><div id="ask-body">
  <p>The change, summarized in a paragraph long enough to read as one.</p>
  <div style="height: 1200px"></div>
  <lf-group id="body-ask" label="Which follow-up comes first?">
    <h3 id="body-ask-h">Which follow-up comes first?</h3>
    <lf-options id="body-choice">
      <lf-option id="body-bench">Benchmark selected-row demand</lf-option>
      <lf-option id="body-dryrun">Close the dry-run gap</lf-option>
    </lf-options></lf-group>
  <div style="height: 1200px"></div></div>
  <footer><lf-group id="foot-ask" label="Merge this revision?">
    <h3 id="foot-ask-h">Merge this revision?</h3>
    <lf-options id="foot-choice">
      <lf-option id="foot-approve">Approve and merge</lf-option>
      <lf-option id="foot-hold">Hold for the benchmark</lf-option>
    </lf-options></lf-group></footer></lf-pane>
  <lf-pane id="ask-other" label="Notes"><div><p>Notes.</p></div></lf-pane></div>`,
  { head: regionsSideBySide("ask-split"), layout: "workspace" },
);

// A suggestion around a paragraph, whose row stands in the rail; one inside a wide
// board, whose row falls to a pin; and commented words clear of both.
const COVERED_WORDS = "Prose far enough below the changes";
const RAIL_AND_PIN_PAGE = leafPage(
  "rail and pin",
  `<h1 id="t">Release</h1>
<lf-suggestion id="sug-copy">
  <lf-old><p>Refill every feeder each morning.</p></lf-old>
  <lf-new><p>Refill a feeder when its camera shows it half-empty.</p></lf-new>
</lf-suggestion>
<lf-board id="plan">
  <lf-column id="r1" label="Todo"><lf-card id="rk1" label="One"><strong>One</strong>
    <lf-suggestion id="sug-card"><lf-old><p>By hand.</p></lf-old>
      <lf-new><p>On the timer.</p></lf-new></lf-suggestion></lf-card></lf-column>
  <lf-column id="r2" label="Doing"></lf-column>
  <lf-column id="r3" label="Done"></lf-column>
</lf-board>
<p id="gap" style="margin-block: 600px">${COVERED_WORDS}.</p>`,
);

// Rows whose seats each kind of change moves: lines a hold parts, a pane and a sliding
// block whose words come under the pins beside them, and two columns that share a level.
const RIGHT_WORDS =
  '<p style="margin:0;text-align:right">Long words that reach across to the right ' +
  "edge, and then some more words to be sure they do.</p>";
const besidePin = (id: string) =>
  `<p id="${id}" style="margin:0;text-align:right">A paragraph whose words run right ` +
  "across its line to the far edge, so the seat in its corner covers words, and then " +
  "on for a second line of words.</p>";
const SEATS_PAGE = leafPage(
  "Seats",
  `<article><h1>Seats</h1>
<p id="intro">Words before the lines, long enough for a paragraph the margin reads around.</p>
<p id="line-1" style="margin:0">Line 1.</p><p id="line-2" style="margin:0">Line 2.</p>
<p id="after">Words after the lines, long enough for another paragraph.</p>
<div id="float" style="float:right;width:240px">\u200b</div>
<p id="below" style="margin:0">Words under it.</p>
<div style="display:grid;grid-template-columns:1fr 1fr;align-items:start">
  <div><p id="grow">Short.</p><div style="height:200px"></div>
    <p id="gridded">Words in the column.</p></div>
  <div id="right"><button id="neighbor" style="position:relative">A button</button></div>
</div>
<section><h2 id="heading">A question</h2><p id="words">Some words about it.</p>
  <lf-group id="q" label="Which one?"><h3 id="question">Which one?</h3>
    <lf-options id="o" multiple><lf-option id="o-1" label="One">One</lf-option>
      <lf-option id="o-2" label="Two">Two</lf-option></lf-options></lf-group></section>
${Array.from({ length: 8 }, (_, n) => `<h2>Section ${n}</h2><p id="far-${n}">Words about section ${n}, enough for a line.</p>`).join("")}
<div id="pane" style="height:84px;overflow:auto">${'<p style="margin:0">x</p>'.repeat(8)}${RIGHT_WORDS.repeat(6)}</div>
${besidePin("t")}
<div id="slide" class="away"><p style="margin:0">x</p>${RIGHT_WORDS}</div>
${besidePin("v")}<p id="tail">A last paragraph.</p></article>`,
  {
    head: `<style>#slide { transition: transform 150ms linear }
  #slide.away { transform: translateX(-110%) }</style>`,
    layout: null,
  },
);

const readSeats = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-lf-margin-for]")].map((row) => {
      const box = row.getBoundingClientRect();
      return {
        for: row.dataset["lfMarginFor"],
        place: row.dataset["lfPlace"],
        withheld: row.classList.contains("lf-withheld"),
        box: [box.left, box.top, box.width].map(Math.round),
      };
    }),
  );

const REACTIONS = ["style", "class", "anchor-name"] as const;
const CHIPS = `<div style="display: flex; height: 40px; padding-top: 2px">
  <button style="flex: 1; margin: 0">Size</button>
  <button style="flex: 1; margin: 0">Clear</button></div>`;

// A page's script names the parts of its picture, since an author's markup can't.
const MARK_PARTS = `<script type="module">
  for (const part of document.querySelectorAll("[data-part]"))
    part.setAttribute("data-lf-part", part.dataset.part);
</script>`;

test.describe("pin seating, folding, and controls", () => {
  test.use({ watchShifts: false });

  test("a pin on one shape of a drawing stands on that shape", async ({
    page,
    serve,
  }) => {
    const shapes = [
      ["left", 20],
      ["middle", 380],
      ["right", 740],
    ]
      .map(
        ([name, x]) =>
          `<g id="${name}"><text x="${x}" y="20">${name}</text>` +
          `<rect x="${x}" y="30" width="240" height="160"/></g>`,
      )
      .join("");
    const source = leafPage(
      "a drawing's parts",
      '<div><h1 id="t">Parts</h1><figure id="fig" data-width="wide">' +
        `<svg class="lf-drawing" viewBox="0 0 1000 200" role="img"><title>Three shapes</title>${shapes}</svg></figure></div>`,
      { layout: null },
    );
    const served = await serve(source, {
      events: [commentOn("left"), commentOn("right")],
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);

    for (const name of ["left", "right"] as const) {
      const row = rowFor(page, name);
      await expect(row).toHaveAttribute("data-lf-place", "pin");
      const [rowBox, shape] = await Promise.all([
        readEdges(row),
        readEdges(page.locator(`#${name}`)),
      ]);
      expect(rowBox.left).toBeGreaterThan(shape.left);
      expect(rowBox.left).toBeLessThanOrEqual(shape.right + 8);
      expect(rowBox.right).toBeGreaterThan(shape.right - 40);
      expectNear(rowBox.top, shape.top, 8, { name, rowBox, shape });
    }
  });

  test("a pin on a table row the keyboard stops on covers none of its figures", async ({
    page,
    serve,
  }) => {
    const rows = ["Alder", "Birch", "Hawthorn-hedge"].map(
      (name, n) =>
        `<tr data-part="row:${name}" aria-label="${name}" tabindex="0"><td>${name}</td>` +
        [1, 2, 3, 4]
          .map((k) => `<td style="text-align: right">${(n + 1) * k * 1234567}</td>`)
          .join("") +
        "</tr>",
    );
    const served = await serve(
      leafPage(
        "trees",
        '<h1 id="t">Trees</h1><lf-trees id="trees" style="display: block">' +
          `<table><tbody>${rows.join("")}</tbody></table></lf-trees>${MARK_PARTS}`,
        { layout: "workspace" },
      ),
      {
        files: pageWidgets(
          {
            "lf-trees": {
              description: "Trees, a row each.",
              visual: { prefixes: ["row:"] },
            },
          },
          {},
        ),
        events: [
          {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "So many?",
            anchor: { element: "trees", part: "row:Birch" },
          },
        ],
      },
    );
    await openPage(page, served.url);
    await resized(page, 390, 844);
    await marginsLaidOut(page);
    const pin = await readEdges(page.locator(".lf-margin-marker"));
    const row = await readEdges(page.locator('[data-lf-part="row:Birch"]'));
    expectNear(pin.top, row.top, 8, { pin, row });
    const words = await paintedWords(page, "#trees");
    expect(words.length).toBeGreaterThan(0);
    expect(words.filter((word) => rectsMeet(word, pin))).toEqual([]);
  });

  test("a pin on a tile that touches others stands on that tile", async ({
    page,
    serve,
  }) => {
    const size = 80;
    const tiles = Array.from(
      { length: 8 },
      (_, n) =>
        `<g data-part="tile:${n}" aria-label="T${n}" transform="translate(${(n % 4) * size} ${Math.floor(n / 4) * size})">` +
        `<rect width="${size}" height="${size}" fill="#cfe3c9" stroke="#567"/>` +
        `<text x="6" y="70" font-size="14">T${n}</text></g>`,
    ).join("");
    const on = ["tile:1", "tile:2", "tile:5"];
    const served = await serve(
      leafPage(
        "a map",
        '<h1 id="t">Map</h1><lf-tiles id="map" style="display: block">' +
          `<svg viewBox="0 0 ${4 * size} ${2 * size}" width="${4 * size}">${tiles}</svg></lf-tiles>${MARK_PARTS}`,
        { layout: "workspace" },
      ),
      {
        files: pageWidgets(
          { "lf-tiles": { description: "A map.", visual: { prefixes: ["tile:"] } } },
          {},
        ),
        events: on.map((part) => ({
          kind: "comment",
          author: "user",
          revision: 1,
          text: `On ${part}`,
          anchor: { element: "map", part },
        })),
      },
    );
    await openPage(page, served.url);
    for (const width of [1280, 390]) {
      await resized(page, width, 844);
      await marginsLaidOut(page);
      const pins = await readAllEdges(page.locator(".lf-margin-marker"));
      expect(pins).toHaveLength(on.length);
      for (const part of on) {
        const tile = await readEdges(page.locator(`[data-lf-part="${part}"]`));
        const inside = pins.filter(
          (pin) =>
            pin.left >= tile.left &&
            pin.right <= tile.right &&
            pin.top >= tile.top - 1 &&
            pin.bottom <= tile.bottom,
        );
        expect(inside, JSON.stringify({ part, tile, pins })).toHaveLength(1);
      }
    }
  });

  // Neither names its tiles to Leaf: a chart finds its points one at a time, and the
  // drawing has no id of its own.
  test("a pin on a tile no list names stands on that tile", async ({ page, serve }) => {
    const tile = (row: number, column: number) =>
      `<g><rect id="tile-${row}-${column}" x="${column * 80}" y="${row * 80}" width="80" height="80" fill="#cfe3c9" stroke="#567"/>` +
      `<text x="${column * 80 + 6}" y="${row * 80 + 70}" font-size="14">${row}${column}</text></g>`;
    const row = (n: number) => `<g>${[0, 1, 2, 3].map((c) => tile(n, c)).join("")}</g>`;
    const source = leafPage(
      "tiles",
      '<h1 id="t">Tiles</h1><lf-chart id="pools" data-height="300"><pre>{' +
        'ariaLabel: "Energy by pool and month", x: {padding: 0}, y: {padding: 0}, ' +
        'marks: [Plot.cell(Array.from({length: 24}, (_, n) =&gt; ({month: n % 8, pool: "abc"[Math.floor(n / 8)], kwh: n})), ' +
        '{x: "month", y: "pool", fill: "kwh", inset: 0})]}</pre></lf-chart>' +
        `<svg viewBox="0 0 320 240" width="320" role="img" aria-label="Plots">${[0, 1, 2].map(row).join("")}</svg>`,
      { layout: "workspace" },
    );
    const cells = ["a", "b"].map((pool) => ({
      element: "pools",
      part: `point:cell;x=2;y=${pool}`,
    }));
    const tiles = ["tile-0-1", "tile-1-1", "tile-2-2"];
    const served = await serve(source, {
      events: [...cells, ...tiles.map((element) => ({ element }))].map((anchor, n) => ({
        kind: "comment",
        author: "user",
        revision: 1,
        text: `Comment ${n}`,
        anchor,
      })),
    });
    await openPage(page, served.url);
    const drawn = page.locator("#pools svg[role=img] rect:not(.lf-chart-axis)");
    await expect(drawn).toHaveCount(24);
    const subjects = [drawn.nth(2), drawn.nth(10)].concat(
      tiles.map((id) => page.locator(`#${id}`)),
    );
    for (const width of [1280, 390]) {
      await resized(page, width, 844);
      await marginsLaidOut(page);
      const pins = await readAllEdges(page.locator(".lf-margin-marker"));
      expect(pins).toHaveLength(subjects.length);
      for (const subject of subjects) {
        const box = await readEdges(subject);
        const inside = pins.filter((pin) => {
          const x = (pin.left + pin.right) / 2;
          const y = (pin.top + pin.bottom) / 2;
          return box.left < x && x < box.right && box.top < y && y < box.bottom;
        });
        expect(inside, JSON.stringify({ box, pins })).toHaveLength(1);
      }
    }
  });

  test("a pin on a part keeps to the gap beside it, and off a button over the picture", async ({
    page,
    serve,
  }) => {
    const part = (id: string, x: number, y: number, width: number) =>
      `<g data-part="${id}" aria-label="${id}"><rect x="${x}" y="${y}" width="${width}" height="60" fill="#e5e8e9" stroke="#357"/>` +
      `<text x="${x + width / 2}" y="${y + 35}" text-anchor="middle" font-size="15">${id.slice(4)}</text></g>`;
    const apart = ["box:Draft", "box:Review"];
    const source = leafPage(
      "a plan",
      '<h1 id="t">Plan</h1><lf-plan id="plan" style="display: block; position: relative">' +
        '<svg viewBox="0 0 320 260" width="320">' +
        part(apart[0]!, 2, 10, 80) +
        part(apart[1]!, 140, 10, 80) +
        [0, 1, 2, 3, 4, 5, 6, 7, 8]
          .map((n) => part(`box:T${n}`, (n % 3) * 80, 80 + Math.floor(n / 3) * 60, 80))
          .join("") +
        '</svg><button id="zoom" type="button" aria-label="Zoom" style="position: absolute; top: 142px; left: 128px; width: 30px; height: 30px; padding: 0; margin: 0">+</button>' +
        `</lf-plan>${MARK_PARTS}`,
      { layout: "workspace" },
    );
    const served = await serve(source, {
      files: pageWidgets(
        { "lf-plan": { description: "A plan.", visual: { prefixes: ["box:"] } } },
        {},
      ),
      events: [...apart, "box:T4"].map((id) => ({
        kind: "comment",
        author: "user",
        revision: 1,
        text: `On ${id}`,
        anchor: { element: "plan", part: id },
      })),
    });
    await openPage(page, served.url);
    for (const width of [1280, 390]) {
      await resized(page, width, 844);
      await marginsLaidOut(page);
      const pins = await readAllEdges(page.locator(".lf-margin-marker"));
      expect(pins).toHaveLength(3);
      const by = async (id: string) => {
        const box = await readEdges(page.locator(`[data-lf-part="${id}"]`));
        return { box, near: pins.filter((pin) => pinDistance(pin, [box]) <= 8) };
      };
      const all = await readAllEdges(page.locator("[data-lf-part]"));
      for (const id of apart) {
        const { box, near } = await by(id);
        expect(near, JSON.stringify({ id, box, pins })).toHaveLength(1);
        expect(all.filter((other) => rectsMeet(other, near[0]!))).toEqual([]);
      }
      const zoom = await readEdges(page.locator("#zoom"));
      expect(pins.filter((pin) => rectsMeet(pin, zoom))).toEqual([]);
      const { box, near } = await by("box:T4");
      expect(near.filter((pin) => rectsMeet(pin, box))).toHaveLength(1);
    }
  });

  test("a pin stands over a small part of a picture, centered on one it outgrows", async ({
    page,
    serve,
  }) => {
    const spots = [
      ["spot:11", 60, 11],
      ["spot:28", 120, 28],
      ["spot:56", 240, 56],
    ] as const;
    const served = await serve(
      leafPage(
        "a photo",
        '<h1 id="t">Photo</h1><lf-photo id="photo" style="display: block; position: relative">' +
          '<canvas width="320" height="200" style="display: block"></canvas>' +
          spots
            .map(
              ([part, x, size]) =>
                `<div data-part="${part}" aria-label="${part}" style="position: absolute; left: ${x}px; top: 80px; width: ${size}px; height: ${size}px"></div>`,
            )
            .join("") +
          `</lf-photo>${MARK_PARTS}`,
        { layout: "workspace" },
      ),
      {
        files: pageWidgets(
          { "lf-photo": { description: "A photo.", visual: { prefixes: ["spot:"] } } },
          {},
        ),
        events: spots.map(([part]) => ({
          kind: "comment",
          author: "user",
          revision: 1,
          text: `On ${part}`,
          anchor: { element: "photo", part },
        })),
      },
    );
    await openPage(page, served.url);
    for (const width of [1280, 390]) {
      await resized(page, width, 844);
      await marginsLaidOut(page);
      const pins = await readAllEdges(page.locator(".lf-margin-marker"));
      pins.sort((a, b) => a.left - b.left);
      expect(pins).toHaveLength(spots.length);
      for (const [i, [part, , size]] of spots.entries()) {
        const spot = await readEdges(page.locator(`[data-lf-part="${part}"]`));
        const pin = pins[i]!;
        const seen = { part, spot, pin };
        if (size < pin.right - pin.left)
          expectNear(pin.left + pin.right, spot.left + spot.right, 8, seen);
        else {
          expect(pin.left, JSON.stringify(seen)).toBeGreaterThanOrEqual(spot.left - 3);
          expect(pin.right, JSON.stringify(seen)).toBeLessThanOrEqual(spot.right + 3);
        }
      }
    }
  });

  test("a pin stands by its run of text rather than over it", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "a suggestion's pin",
      '<div><h1 id="t">Notes</h1><p id="p">The status column is the ' +
        '<lf-suggestion id="s"><lf-old>release\'s only visual change</lf-old>' +
        "<lf-new>only change to the run list</lf-new></lf-suggestion>.</p>" +
        "<p>The next paragraph starts a new subject.</p></div>",
      { layout: null },
    );
    const served = await serve(source);
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);
    await expect(rowFor(page, "s")).toHaveAttribute("data-lf-place", "pin");

    const [entries, parts, words] = await Promise.all([
      visibleEntries(page, "s"),
      page
        .locator("#s")
        .evaluate((el) => [...el.getClientRects()].map((r) => r.toJSON() as Edges)),
      paintedWords(page, "#p"),
    ]);
    expect(entries).toHaveLength(2);
    for (const entry of entries) {
      expect(words.filter((word) => rectsMeet(word, entry))).toEqual([]);
    }
    const pair: Edges = {
      left: Math.min(...entries.map((e) => e.left)),
      top: Math.min(...entries.map((e) => e.top)),
      right: Math.max(...entries.map((e) => e.right)),
      bottom: Math.max(...entries.map((e) => e.bottom)),
    };
    expect(pinDistance(pair, parts)).toBeLessThanOrEqual(12);
  });

  // Folding a pair narrows its row. A place read from that width could fit the pair open
  // and then fold it, at every layout. The sweep meets such a place whatever the fonts.
  test("a pair that folds for room settles wherever its words stand", async ({
    page,
    serve,
  }) => {
    const words =
      "he rang and we agreed that somebody would come and look at it before the month was out ";
    const source = leafPage(
      "a short change",
      '<h1>C</h1><p style="margin: 0 0 12px"><span id="room" style="display: inline-block; width: 285px"></span>prior words go on</p>' +
        '<p style="margin: 0">He had asked for a lot of these <lf-suggestion id="s"><lf-old>4</lf-old>' +
        `<lf-new>5</lf-new></lf-suggestion> ${words.repeat(2)}</p>`,
      { layout: null },
    );
    await openPage(page, (await serve(source)).url);
    await resized(page, 1280, 900);
    for (let room = 285; room <= 335; room += 5) {
      await page.locator("#room").evaluate((node, width) => {
        node.style.width = `${width}px`;
      }, room);
      await rendered(page);
      await marginsLaidOut(page);
      await rendered(page);
      const writes = await page.evaluate(async () => {
        let count = 0;
        const watch = new MutationObserver((records) => (count += records.length));
        for (const row of document.querySelectorAll(".lf-margin-cluster"))
          watch.observe(row, { attributes: true, subtree: true });
        for (let frame = 0; frame < 6; frame += 1)
          await new Promise((done) => requestAnimationFrame(done));
        watch.disconnect();
        return count;
      });
      expect(writes, `${room}px before the words above`).toBe(0);
    }
  });

  test("a pin before its target stands clear of the work's bar", async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    for (const direction of ["ltr", "rtl"] as const) {
      await test.step(direction, async () => {
        const source = leafPage(
          "Shop",
          `<h1 id="t">Shop</h1><section id="card" dir="${direction}">` +
            '<svg width="100%" height="80" role="img" aria-label="A mug">' +
            '<rect width="100%" height="80" fill="#9cc"/></svg>' +
            '<div class="row"><span>Mug</span><span id="price">$28</span></div>' +
            "<button>Add to basket</button></section>",
          {
            head:
              "<style>#card { border: 1px solid; padding: 8px } #card svg { display: block }" +
              " #card button { width: 100%; height: 44px } .row { display: flex; justify-content: space-between }</style>",
            layout: null,
          },
        );
        const served = await serve(source);
        const comment = await served.postEvent(commentOn("price"));
        await claimPage(served, isolatedSession.env);
        const page = await openNewPage(browser, served.baseUrl, {
          viewport: { width: 390, height: 800 },
        });
        await marginsLaidOut(page);

        const row = rowFor(page, "price");
        await expect(row).toHaveAttribute("data-lf-place", "pin");
        const [before, price] = await Promise.all([
          readEdges(row),
          readEdges(page.locator("#price")),
        ]);
        const precedes = (a: Edges, b: Edges) =>
          direction === "rtl" ? b.right <= a.left : a.right <= b.left;

        expect(precedes(before, price)).toBe(true);
        await served.appendEvent({
          kind: "task_status",
          author: "agent",
          agent: "Claude",
          item: comment.id,
          state: "running",
          detail: "Checking the price",
        });
        const barLoc = page.locator('.lf-at-work-bar[data-lf-for="price"]');
        await expect(barLoc).toBeVisible();
        await marginsLaidOut(page);
        const [pin, bar] = await Promise.all([readEdges(row), readEdges(barLoc)]);
        expect(bar.top < pin.bottom && pin.top < bar.bottom).toBe(true);
        expect(precedes(pin, bar)).toBe(true);
        expect(pin).toEqual(before);
      });
    }
  });

  test("release-notes pins under a finger stand by the words they decide", async ({
    browser,
    serve,
  }) => {
    const html = fs.readFileSync(
      path.join(REPO_ROOT, "examples", "release-notes.html"),
      "utf8",
    );
    const pngs = [
      "051bee487bfb5d13.1800x746.png",
      "a99a1b63048502d0.1800x746.png",
    ] as const;
    const served = await serve(html, {
      files: Object.fromEntries(pngs.map((f) => [`media/${f}`, exampleMediaBytes(f)])),
    });
    const page = await openNewPage(browser, served.url, PHONE);
    await marginsLaidOut(page);

    for (const target of ["rn-sug-only", "rn-sug-dry", "rn-sug-window"] as const) {
      await expect(rowFor(page, target)).toHaveAttribute("data-lf-place", "pin");
      const reading = await pinReading(page, target);
      expect(reading.entries.length).toBeGreaterThan(0);
      expect(pinDistance(reading.carrier, reading.parts)).toBeLessThanOrEqual(8);
      const decided = reading.words.filter((w) =>
        reading.parts.some((p) => rectsMeet(w, p)),
      );
      for (const entry of reading.entries) {
        expect(decided.filter((w) => rectsMeet(w, entry))).toEqual([]);
      }
    }
  });

  test("a pin unfolded then widened stays put away once the user presses away", async ({
    browser,
    serve,
  }) => {
    const served = await serve(FOLDING_PAGE);
    const page = await openNewPage(browser, served.url, PHONE);
    await marginsLaidOut(page);
    const row = rowFor(page, "s");
    const toggle = row.locator(".lf-margin-more");
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await resized(page, 900, 844);
    await marginsLaidOut(page);
    await expect(row).not.toHaveAttribute("data-lf-folded", "");
    await page.locator("#t").tap();
    await resized(page, 390, 844);
    await marginsLaidOut(page);
    await expect(row).toHaveAttribute("data-lf-folded", "");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(row.locator("[data-lf-margin-entry-key=accept]")).toBeHidden();
  });

  test("a choice's pin stands on none of its option cards", async ({
    browser,
    serve,
  }) => {
    const cases = [
      [
        "two",
        '<lf-option id="o-close" label="Close"><strong>Close</strong> Point at the decline.</lf-option>' +
          '<lf-option id="o-leave" label="Leave open"><strong>Leave open</strong> Resurfaces.</lf-option>',
      ],
      [
        "fourteen",
        '<lf-option id="o-close">Close</lf-option><lf-option id="o-leave">Leave open</lf-option>' +
          Array.from(
            { length: 12 },
            (_, n) => `<lf-option id="o-${n}">Option ${n}</lf-option>`,
          ).join(""),
      ],
    ] as const;
    for (const [name, options] of cases) {
      await test.step(name, async () => {
        const body =
          `<lf-group id="a" label="Close #1176 as won't-fix?"><h2 id="a-h">Close #1176 as won't-fix?</h2>` +
          `<lf-options id="o">${options}</lf-options>` +
          '<lf-options id="other"><lf-option id="other-y">Notify</lf-option>' +
          '<lf-option id="other-n">Silent</lf-option></lf-options></lf-group>';
        const served = await serve(
          leafPage("a choice", `<div>${body}</div>`, { layout: null }),
          { events: [commentOn("o")] },
        );
        const page = await openNewPage(browser, served.url);
        await expect(rowFor(page, "o")).toHaveAttribute("data-lf-place", "pin");
        await marginsLaidOut(page);
        const reading = await pinReading(page, "o");
        const cards = await readAllEdges(page.locator("lf-option"));
        expect(reading.entries.length).toBeGreaterThan(0);
        expect(reading.entries.some((e) => cards.some((c) => rectsMeet(e, c)))).toBe(
          false,
        );
        expect(pinDistance(reading.carrier, reading.parts)).toBeLessThanOrEqual(12);
      });
    }
  });

  test("an option's key moves no pin and stands under none", async ({
    page,
    serve,
  }) => {
    const targets = ["c-1", "c-2", "c-3", "c-4"] as const;
    const options = targets
      .map(
        (id, i) =>
          `<lf-option id="${id}" label="Option ${i + 1}"><strong>Option ${i + 1}</strong> what choosing it does.</lf-option>`,
      )
      .join("");
    const served = await serve(
      leafPage(
        "keys beside pins",
        `<div><lf-group id="q" label="Which way?"><h2 id="q-h">Which way?</h2><lf-options id="c">${options}</lf-options></lf-group></div>`,
        { layout: null },
      ),
      { events: targets.map((id) => commentOn(id)) },
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);
    for (const target of targets) {
      await expect(rowFor(page, target)).toHaveAttribute("data-lf-place", "pin");
    }
    const readEntries = () =>
      Promise.all(targets.map(async (t) => (await pinReading(page, t)).entries));
    const before = await readEntries();
    await page.locator("#c-1 .lf-pick").focus();
    const keys = page.locator("#c .lf-key-badge[data-lf-key-face]");
    await expect(keys.first()).toBeVisible();
    await marginsLaidOut(page);
    const after = await readEntries();
    expect(after).toEqual(before);
    const shown = await readAllEdges(keys);
    expect(shown.length).toBeGreaterThan(0);
    expect(after.flat().some((entry) => shown.some((k) => rectsMeet(entry, k)))).toBe(
      false,
    );
  });

  test("a control an authored anchor-name moves into a pin's seat moves the pin", async ({
    page,
    serve,
  }) => {
    const body =
      '<div id="here" style="width: 32rem"><p id="t">A paragraph with a comment ' +
      "on it, which the pin stands beside at its top right corner.</p></div>" +
      '<div id="there" style="width: 32rem; height: 3rem; margin-top: 30rem; anchor-name: --spot"></div>' +
      '<button id="act" style="position: absolute; position-anchor: --spot; ' +
      'top: anchor(top); left: anchor(right); width: 8rem; height: 2.5rem">Act</button>';
    const served = await serve(
      leafPage("a moved anchor", `<div>${body}</div>`, { layout: null }),
      { events: [commentOn("t")] },
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);
    await expect(rowFor(page, "t")).toHaveAttribute("data-lf-place", "pin");

    await page.evaluate(() => {
      document.getElementById("there")!.style.setProperty("anchor-name", "none");
      document.getElementById("here")!.style.setProperty("anchor-name", "--spot");
    });
    await expect
      .poll(async () => {
        const [act, here, entries] = await Promise.all([
          readEdges(page.locator("#act")),
          readEdges(page.locator("#here")),
          visibleEntries(page, "t"),
        ]);
        return (
          Math.abs(act.top - here.top) <= 1 && entries.every((b) => !rectsMeet(b, act))
        );
      })
      .toBe(true);
  });

  test("a page's reaction to a runtime mark moves a pin clear", async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const pkg = path.join(isolatedSession.dir, "reactor-pkg");
    addTestWidgetPackage(pkg, "lf-test-reactor", {
      moduleFixture: "mark-reactor.js",
      declaration: {
        attributes: {
          type: "object",
          properties: { reaction: { type: "string", enum: [...REACTIONS] } },
          required: ["id"],
          additionalProperties: false,
        },
      },
    });
    for (const reaction of REACTIONS) {
      await test.step(reaction, async () => {
        const body =
          `<lf-test-reactor id="a" reaction="${reaction}"><p>A paragraph whose margin ` +
          "entry the pointer rests on.</p></lf-test-reactor>" +
          '<p id="t">Another paragraph, with a pin at its top right corner.</p>' +
          '<div id="there" style="height: 2rem; margin-top: 40rem; anchor-name: --spot"></div>' +
          '<div id="spot" style="position: absolute; width: 1px; height: 1px"></div>' +
          "<style>lf-test-reactor { display: block; } .away { translate: 0 60rem; }" +
          "#act { position: absolute; width: 8rem; height: 2.5rem; }" +
          "#act.anchored { position-anchor: --spot; top: anchor(top); left: anchor(left); }</style>";
        const button =
          reaction === "anchor-name"
            ? '<button id="act" class="anchored">Act</button>'
            : `<button id="act" class="off away"${reaction === "style" ? ' style="translate: 0 60rem"' : ""}>Act</button>`;
        const served = await serve(
          leafPage("a reaction", `<div>${body}${button}</div>`, { layout: null }),
          { events: [commentOn("a"), commentOn("t")], packages: ["default", pkg] },
        );
        const page = await openNewPage(browser, served.url, {
          viewport: { width: 1440, height: 900 },
        });
        await marginsLaidOut(page);
        for (const target of ["a", "t"] as const) {
          await expect(rowFor(page, target)).toHaveAttribute("data-lf-place", "pin");
        }
        await page.evaluate(
          (id) => {
            const pin = document
              .querySelector('[data-lf-margin-for="t"] .lf-margin-entry')!
              .getBoundingClientRect();
            const box = document.getElementById(id)!;
            box.style.left = `${pin.left + scrollX - 8}px`;
            box.style.top = `${pin.top + scrollY - 4}px`;
          },
          reaction === "anchor-name" ? "spot" : "act",
        );
        await marginsLaidOut(page);
        await rowFor(page, "a").locator(".lf-margin-marker").hover();
        await expect(page.locator("#a")).toHaveAttribute("data-lf-mark", /\bhover\b/);
        await expect
          .poll(async () => {
            const [act, t, pin] = await Promise.all([
              readEdges(page.locator("#act")),
              readEdges(page.locator("#t")),
              readEdges(rowFor(page, "t").locator(".lf-margin-entry").first()),
            ]);
            return act.top <= t.bottom + 40 && !rectsMeet(pin, act);
          })
          .toBe(true);
      });
    }
  });

  test("a comment on a level or upright line has a mark by it", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "lines",
        `<h1 id="t">Lines</h1><svg viewBox="0 0 600 300" width="600" height="300"
            role="img" aria-label="Lines" stroke="#444" stroke-width="4">
            <line id="level" x1="40" y1="60" x2="300" y2="60"/>
            <g id="held"><path id="upright" d="M500 100 V260"/></g></svg>`,
      ),
      { events: [commentOn("level"), commentOn("held")] },
    );
    await openPage(page, served.url);
    await marginsLaidOut(page);
    for (const id of ["level", "held"]) {
      const marker = rowFor(page, id).locator(".lf-margin-marker");
      await expect(marker).toBeVisible();
      const [mark, line] = await Promise.all([
        readEdges(marker),
        readEdges(page.locator(`#${id}`)),
      ]);
      expectNear(mark.top, line.top, 16, { id, mark, line });
    }
    await rowFor(page, "level").locator(".lf-margin-marker").click();
    await expect(
      page.getByText("A comment on this.", { exact: true }).first(),
    ).toBeVisible();
  });

  test("a pin in a scrolling box moves with it when a save pushes it far down", async ({
    page,
    serve,
  }) => {
    const source = (above: string) =>
      leafPage(
        "Plan",
        `<h1>Plan</h1><div style="height: 900px"></div>${above}` +
          '<div style="overflow-x: auto"><table style="width: 100%"><tbody><tr>' +
          '<td>Held</td><td id="target">The words the comment is about.</td>' +
          '</tr></tbody></table></div><div style="height: 2400px"></div>',
        { layout: null },
      );
    const served = await serve(source(""), { events: [commentOn("target")] });
    await openPage(page, served.baseUrl);
    await marginsLaidOut(page);
    const row = rowFor(page, "target");
    await expect(row).toHaveAttribute("data-lf-place", "pin");
    const readStands = async () => {
      const [pin, cell, y] = await Promise.all([
        readEdges(row),
        readEdges(page.locator("#target")),
        page.evaluate(() => scrollY),
      ]);
      return [cell.top + y, pin.top - cell.top, pin.left - cell.left] as const;
    };
    const [before, beforeDy, beforeDx] = await readStands();
    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      source('<div style="height: 1200px"></div>'),
      "utf8",
    );
    await told(page);
    await marginsLaidOut(page);
    const [after, afterDy, afterDx] = await readStands();
    expectNear(after, before + 1200, 1);
    expectNear(afterDy, beforeDy, 1);
    expectNear(afterDx, beforeDx, 1);
  });

  test("a pin on a heading that sticks stays in the window", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "Plan",
      `<h1>Plan</h1>${"<p>Words.</p>".repeat(40)}<section>` +
        '<h2 id="stuck" style="position: sticky; top: 0">A sticky heading that goes on</h2>' +
        `${"<p>More words.</p>".repeat(80)}</section>`,
      { layout: null },
    );
    const served = await serve(source, {
      events: [commentOn("stuck", "A comment on this.", "sticky heading")],
    });
    await openPage(page, served.baseUrl);
    await marginsLaidOut(page);
    const heading = page.locator("#stuck");
    const row = rowFor(page, "stuck");
    await expect(row).toHaveAttribute("data-lf-place", "pin");
    const start = (await readEdges(heading)).top;
    const beside = (await readEdges(row)).top - start;
    for (const past of [-60, -30, 0, 30, 60, 400]) {
      await scrollInstant(page, start + past);
      await marginsLaidOut(page);
      const [at, pinTop] = await Promise.all([readEdges(heading), readEdges(row)]);
      expectNear(at.top, Math.max(-past, 0), 1, { past, at: at.top });
      expectNear(pinTop.top, at.top + beside, 1, { past, at: at.top });
    }
    expect((await readEdges(row)).top).toBeGreaterThanOrEqual(0);
  });

  // The sheet declares its height to what it covers, as `extending-styling.md` asks.
  test("marks on what an open sheet covers wait beneath it", async ({
    page,
    serve,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const spots = ["shown", "covered-a", "covered-b", "covered-c"];
    const source = leafPage(
      "A map under a sheet",
      `<div id="map">${spots
        .map(
          (id, i) =>
            `<p id="${id}" style="position: absolute; left: 40px; width: 60px;
              top: ${[120, 420, 560, 700][i]}px">Spot</p>`,
        )
        .join("")}</div><section id="sheet">Places you could both live</section>`,
      {
        head: `<style>html { overflow: hidden }
          #map { position: absolute; inset: 0; --lf-bottom: 500px }
          #sheet { position: fixed; inset: auto 0 0; height: 500px; z-index: 2;
            background: white }</style>`,
      },
    );
    const served = await serve(source);
    for (const id of spots)
      await appendComment(served, "Is this one right?", { anchor: { element: id } });
    await openPage(page, served.url);
    await marginsLaidOut(page);
    const drawn = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("[data-lf-margin-for]")]
          .filter((row) => {
            const box = row.getBoundingClientRect();
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            );
            return hit !== null && row.contains(hit);
          })
          .map((row) => row.dataset.lfMarginFor),
      );
    await expect.poll(drawn).toEqual(["shown"]);
    await page.evaluate(() => {
      document
        .querySelector<HTMLElement>("#map")!
        .style.setProperty("--lf-bottom", "0px");
      document.querySelector<HTMLElement>("#sheet")!.hidden = true;
    });
    await expect.poll(async () => (await drawn()).sort()).toEqual([...spots].sort());
  });

  test("a distant pin keeps a new control reachable on arrival", async ({
    browser,
    serve,
  }) => {
    const arrivals = ["focus", "jump", "wheel"] as const;
    const body =
      "<h1>Distant pins</h1>" +
      arrivals
        .map(
          (arrival) =>
            '<div style="height: 3600px"></div><section style="position: relative">' +
            '<div style="position: absolute; inset: 0">' +
            '<button hidden style="position: absolute; margin: 0">New control</button>' +
            `</div><p id="${arrival}">Words the comment is about.</p></section>`,
        )
        .join("") +
      '<div style="height: 2400px"></div>';
    const served = await serve(leafPage("Distant pins", body), {
      events: arrivals.map((at) => commentOn(at)),
    });
    const page = await openNewPage(browser, served.url, {
      viewport: { width: 390, height: 850 },
    });
    await marginsLaidOut(page);

    // Trigger focus/jump and read the seat in one evaluate so an extra round-trip
    // cannot mask a stale first-frame placement.
    const measureSeat = (
      marker: Locator,
      id: string,
      act?:
        | { readonly kind: "focus" }
        | { readonly kind: "jump"; readonly top: number },
    ) =>
      marker.evaluate(
        async (node, [targetId, trigger]) => {
          let sameFrame: boolean | undefined;
          if (trigger?.kind === "focus") {
            (node as HTMLElement).focus({ preventScroll: true });
            await Promise.resolve();
          } else if (trigger?.kind === "jump") {
            let frame: number | undefined;
            requestAnimationFrame((t) => (frame = t));
            scrollTo({ top: trigger.top, behavior: "instant" });
            const after = await new Promise<number>((done) =>
              document.addEventListener("scroll", () => requestAnimationFrame(done), {
                once: true,
              }),
            );
            sameFrame = after === frame;
          }
          const target = document.getElementById(targetId)!;
          const control = target.parentElement!.querySelector("button")!;
          const b = control.getBoundingClientRect();
          return {
            seat: node.getBoundingClientRect().toJSON() as Edges & {
              width: number;
              height: number;
            },
            control: b.toJSON() as Edges,
            target: target.getBoundingClientRect().toJSON() as Edges,
            focused: node.matches(":focus"),
            scroll: scrollY,
            shown: node.checkVisibility() && control.checkVisibility(),
            pressable:
              control ===
              document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2),
            sameFrame,
          };
        },
        [id, act] as const,
      );

    for (const arrival of arrivals) {
      await test.step(arrival, async () => {
        const row = rowFor(page, arrival);
        expect(await row.count()).toBe(1);
        expect(await row.getAttribute("data-lf-place")).toBe("pin");
        const marker = row.locator(".lf-margin-marker");
        if (arrival === "wheel") {
          await marker.evaluate((node) =>
            scrollTo({
              top: node.getBoundingClientRect().bottom + scrollY + innerHeight + 140,
              behavior: "instant",
            }),
          );
          await rendered(page);
        }
        const old = await marker.evaluate((node, id) => {
          const button = document
            .getElementById(id)!
            .parentElement!.querySelector("button")!;
          const box = node.getBoundingClientRect();
          const holder = button.parentElement!.getBoundingClientRect();
          Object.assign(button.style, {
            left: `${box.left - holder.left - 8}px`,
            top: `${box.top - holder.top - 4}px`,
            width: `${box.width + 16}px`,
            height: `${box.height + 8}px`,
          });
          button.hidden = false;
          return {
            seat: box.toJSON() as Edges & { width: number; height: number },
            control: button.getBoundingClientRect().toJSON() as Edges,
            scroll: scrollY,
            window: innerHeight,
          };
        }, arrival);

        if (arrival === "wheel") expect(old.seat.bottom).toBeLessThan(-old.window);
        else expect(old.seat.top).toBeGreaterThan(2 * old.window);
        expect(rectsMeet(old.seat, old.control)).toBe(true);
        await rendered(page);

        let read!: Awaited<ReturnType<typeof measureSeat>>;
        if (arrival === "wheel") {
          await page.mouse.move(40, 300);
          let approached = false;
          for (let step = 0; step < 6; step += 1) {
            await wheelStep(page, -260);
            await rendered(page);
            read = await measureSeat(marker, arrival);
            if (-old.window < read.control.bottom && read.control.bottom < 0) {
              expect(read.seat.bottom).toBeLessThan(0);
              expect(rectsMeet(read.seat, read.control)).toBe(false);
              approached = true;
            }
            if (read.pressable) break;
          }
          expect(approached, JSON.stringify(read)).toBe(true);
        } else {
          if (arrival === "jump") {
            await page.mouse.move(old.seat.left + old.seat.width / 2, 220);
          }
          read = await measureSeat(
            marker,
            arrival,
            arrival === "focus"
              ? { kind: "focus" }
              : {
                  kind: "jump",
                  top: old.seat.top + old.scroll + old.seat.height / 2 - 220,
                },
          );
        }
        expect(read.shown && !rectsMeet(read.seat, read.control)).toBe(true);
        expect(pinDistance(read.seat, [read.target])).toBeLessThanOrEqual(12);
        if (arrival === "focus") {
          expect(read.focused && read.scroll === old.scroll).toBe(true);
        } else {
          expect(read.pressable).toBe(true);
          if (arrival === "jump") expect(read.sameFrame).toBe(true);
        }
      });
    }
  });

  test("a pin keeps off a control its target's own shadow tree gains", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const pkg = path.join(isolatedSession.dir, "shadowed-pkg");
    addTestWidgetPackage(pkg, "lf-test-shadowed", {
      moduleFixture: "slotted-shadow.js",
      declaration: { shadow: true },
    });
    const served = await serve(
      leafPage(
        "a shadow tree",
        '<div><lf-test-shadowed id="w" style="display: block; position: relative">' +
          "<p>Words beside the controls its root draws.</p></lf-test-shadowed></div>",
        { layout: null },
      ),
      { events: [commentOn("w")], packages: ["default", pkg] },
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);
    const row = rowFor(page, "w");
    await expect(row).toHaveAttribute("data-lf-place", "pin");
    const pin = (await row.boundingBox())!;
    await page.locator("#w").evaluate((host, pinBox) => {
      const box = host.getBoundingClientRect();
      const button = document.createElement("button");
      button.id = "gained";
      button.textContent = "Gained";
      Object.assign(button.style, {
        position: "absolute",
        margin: "0",
        left: `${pinBox.x - box.left}px`,
        top: `${pinBox.y - box.top}px`,
        width: `${pinBox.width}px`,
        height: `${pinBox.height}px`,
      });
      host.shadowRoot!.append(button);
    }, pin);
    await expect
      .poll(async () =>
        rectsMeet(await readEdges(row), await readEdges(page.locator("#w #gained"))),
      )
      .toBe(false);
  });

  test("a pin on a display:contents target stands at its last part", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "a contents target",
      '<div><h1 id="t">Pair</h1><div style="display: flex; gap: 24px; max-inline-size: 48rem">' +
        '<div id="pair" style="display: contents"><p style="flex: 1">The first half.</p>' +
        '<p style="flex: 1">The second half.</p></div></div></div>',
      { layout: null },
    );
    const served = await serve(source, { events: [commentOn("pair")] });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);
    const row = rowFor(page, "pair");
    await expect(row).toHaveAttribute("data-lf-place", "pin");
    await expect(row).toBeVisible();
    const [rowBox, second] = await Promise.all([
      readEdges(row),
      readEdges(page.locator("#pair > p").nth(1)),
    ]);
    expect(rowBox.left).toBeGreaterThanOrEqual(second.right);
    expect(rowBox.left).toBeLessThanOrEqual(second.right + 8);

    await row.getByRole("button", { name: /^Thread,/ }).click();
    const preview = page.locator(".lf-margin-preview");
    await expect(preview).toBeVisible();
    await expect(preview.locator(".lf-margin-thread leaf-text")).toBeFocused();

    const reply = textField(preview, { name: "Reply", exact: true });
    await reply.click();
    await expect(reply).toBeFocused();
    const words = "A reply stays while its display contents subject returns.";
    await writeField(reply, words);
    await expect(reply).toHaveJSProperty("value", words);

    const setVisibility = (value: string) =>
      page.locator("#pair").evaluate((el, v) => {
        (el as HTMLElement).style.visibility = v;
      }, value);
    await setVisibility("hidden");
    await expect(preview).toBeHidden();
    await setVisibility("visible");
    await page.getByRole("button", { name: "Show on page", exact: true }).click();
    await expect(preview).toBeVisible();
    await expect(reply).toBeFocused();
    await expect(reply).toHaveJSProperty("value", words);
  });

  test("a pin stays inside a window that shrinks around a fixed canvas", async ({
    page,
    serve,
  }) => {
    const served = await serve(FIXED_CANVAS, { events: [commentOn("target")] });
    await openPage(page, served.url);
    await resized(page, 900, 900);
    await marginsLaidOut(page);
    const pin = rowFor(page, "target");
    await expect(pin).toBeVisible();
    expect((await readEdges(pin)).bottom).toBeGreaterThan(720);
    await resized(page, 900, 720);
    await rendered(page);
    expect((await readEdges(pin)).bottom).toBeLessThanOrEqual(720);
  });

  test("a finger hides the annotations and opens a pin by its reach", async ({
    browser,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE, { events: [commentOn("lede")] });
    const page = await openNewPage(browser, served.url, PHONE);
    await marginsLaidOut(page);
    const pin = rowFor(page, "lede");
    await expect(pin).toHaveAttribute("data-lf-place", "pin");
    await expect(pin).toBeVisible();
    const readBoxes = () =>
      page.evaluate(() =>
        [...document.querySelectorAll("main, main *")].map((el) => {
          const b = el.getBoundingClientRect();
          return [b.left, b.top, b.width, b.height].map(Math.round).join(",");
        }),
      );
    const before = await readBoxes();

    const toggleAnnotations = async (expectedLabel: string) => {
      const touch = { touch: true };
      const toggle = await panelControl(page, "command:annotations.toggle", touch);
      await expect(toggle).toContainText(expectedLabel);
      await pressVisible(page, toggle, touch);
    };
    // The menu stays over the press, and its row shows what the next one does.
    await toggleAnnotations("Hide annotations");
    await expect(page.locator(PANEL)).toHaveAttribute("data-lf-open", "menu");
    await expect(page.locator(CHROME_ROOT)).toHaveAttribute(
      "data-lf-annotations-hidden",
      "",
    );
    await expect(pin).toBeHidden();
    await marginsLaidOut(page);
    expect(await readBoxes(), "hiding the annotations moved the page").toEqual(before);

    await toggleAnnotations("Show annotations");
    await expect(page.locator(CHROME_ROOT)).not.toHaveAttribute(
      "data-lf-annotations-hidden",
      /.*/,
    );
    await page.keyboard.press("Escape");
    await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /./);
    await expect(pin).toBeVisible();

    const marker = pin.getByRole("button", { name: /^Thread,/ });
    await marker.scrollIntoViewIfNeeded();
    const box = (await marker.boundingBox())!;
    expect([box.width, box.height]).toEqual([26, 26]);
    expect(
      await marker.evaluate((el) => {
        const { left, top } = el.getBoundingClientRect();
        return [-8, 34].every((x) =>
          [-8, 34].every((y) =>
            el.contains(document.elementFromPoint(left + x, top + y)),
          ),
        );
      }),
    ).toBe(true);
    await page.touchscreen.tap(box.x - 8, box.y + 13);
    await expect(
      page.getByText("A comment on this.", { exact: true }).first(),
    ).toBeVisible();
  });

  test("hidden annotations leave the rail, last a reload and give way to a question", async ({
    page,
    serve,
  }) => {
    const served = await serve(RAIL_AND_PIN_PAGE, {
      events: [commentOn("gap", undefined, COVERED_WORDS)],
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);
    const pin = rowFor(page, "sug-card");
    const rail = rowFor(page, "sug-copy");
    await expect(pin).toHaveAttribute("data-lf-place", "pin");
    await expect(rail).toHaveAttribute("data-lf-place", "rail");
    const chrome = page.locator(CHROME_ROOT);
    const marked = () =>
      page.evaluate(() => [...(CSS.highlights.get("lf-mark") ?? [])].join(" "));
    await expect.poll(marked).toBe(COVERED_WORDS);
    const field = page.locator(".lf-fp-field leaf-text");
    const expectHidden = async () => {
      await expect(chrome).toHaveAttribute("data-lf-annotations-hidden", "");
      await expect(pin).toBeHidden();
      await expect(rail).toBeVisible();
      expect(await marked()).toBe("");
    };

    await page.keyboard.press("g");
    await page.keyboard.press("Shift+H");
    await expectHidden();
    await page.locator("#gap").click();
    await rendered(page);
    await expect(page.locator(".lf-margin-preview")).toBeHidden();

    await page.reload();
    await waitUntilReady(page);
    await marginsLaidOut(page);
    await expectHidden();
    // The panel says so for as long as it holds, a page mode included.
    await expect(field).toHaveAttribute("placeholder", /^Annotations hidden · \S/);
    await page.keyboard.press("w");
    await expect(page.locator(".lf-fp-mode")).toHaveText("Draw");
    await expect(field).toHaveAttribute("placeholder", /^Annotations hidden · \S/);
    await page.keyboard.press("Escape");
    await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");

    // The passage follows both questions, so a step back lands on the last one.
    await page.locator("#gap").click();
    await page.keyboard.press("Shift+q");
    await expect(page.locator("#sug-card")).toBeFocused();
    await expect(pin).toBeVisible();
    await focusInPage.call("releaseFocus", page);
    await expectHidden();

    await page.keyboard.press("g");
    await page.keyboard.press("Shift+H");
    await expect(chrome).not.toHaveAttribute("data-lf-annotations-hidden", /.*/);
    await expect(pin).toBeVisible();
    expect(await marked()).toBe(COVERED_WORDS);
    await expect(field).not.toHaveAttribute("placeholder", /Annotations/);
  });

  // A pass for a change to the rows reads only what the change reaches, so its seats
  // are held against a whole pass over the margin.
  test("a pass for a change to the rows seats them as a whole pass would", async ({
    browser,
    serve,
  }) => {
    const page = await openNewPage(browser, (await serve(SEATS_PAGE)).url, {
      viewport: { width: 1440, height: 900 },
    });
    const seat = (keys: readonly string[], entries = 1) =>
      marginPins.call("seatRows", page, keys, entries);
    const after = (change: string, act: () => Promise<unknown>) =>
      test.step(change, async () => {
        await act();
        await rendered(page);
        const seats = await readSeats(page);
        await marginsLaidOut(page);
        expect.soft(seats, change).toEqual(await readSeats(page));
      });
    // Heard only as the boxes the margin watches change size.
    const rewrite = (id: string, words: string) =>
      page.evaluate(
        ([key, data]) => {
          (document.getElementById(key!)!.firstChild as Text).data = data!;
        },
        [id, words],
      );
    await seat(["line-1", "line-2", "heading", "words", "question", "below"]);
    await seat(["gridded", "t", "v"], 2);
    await rendered(page);
    await marginsLaidOut(page);

    await after("a hold that parted two rows ends", async () => {
      await rowFor(page, "line-2").hover();
      await page.locator("#line-1").evaluate((line) => {
        Object.assign(line.style, { position: "relative", top: "6px" });
      });
      await rendered(page);
      await page.mouse.move(4, 4);
      await rendered(page);
      await seat(["after"]);
    });
    await after("a face grows", () => seat(["question"], 3));
    await after("a row leaves", () =>
      contributions.call("withdraw", page, "seat-line-1"),
    );
    await after("a pane beside a pin scrolls", async () => {
      await page.locator("#pane").evaluate((pane) => {
        pane.scrollTop = pane.scrollHeight;
      });
      await rendered(page);
      await seat(["intro"]);
    });
    await after("a transition beside a pin ends", async () => {
      await page.locator("#slide").evaluate(async (slide) => {
        const ended = new Promise((resolve) =>
          slide.addEventListener("transitionend", resolve, { once: true }),
        );
        slide.classList.remove("away");
        await ended;
      });
      await rendered(page);
      await seat(["tail"]);
    });
    const resolve = page.locator(".lf-margin-preview .lf-resolve");
    await after("the page scrolls and a comment is sent", async () => {
      await page.evaluate(() => {
        scrollBy({ top: 240, behavior: "instant" });
        const words = document.getElementById("far-3")!.firstChild!;
        getSelection()!.setBaseAndExtent(words, 0, words, 21);
      });
      await page.keyboard.press("c");
      await page.locator(".lf-anchored-comment-box-draft leaf-text").focus();
      await page.keyboard.insertText("Why this section?");
      await page.keyboard.press("ControlOrMeta+Enter");
      await expect(resolve).toBeVisible();
    });
    await after("the thread is resolved", () => pressVisible(page, resolve));

    const more = " And many more words, enough to wrap the paragraph onto more lines.";
    await after("a paragraph above the rows grows", () =>
      rewrite("intro", more.repeat(4)),
    );
    await after("words come into a pin's seat", () => rewrite("float", more));
    await after("they leave it", () => rewrite("float", "\u200b"));

    // The other column holds a button only where this column's pin stands once the
    // words above it grow.
    const grown = "Words that wrap the column's line. ".repeat(12);
    await rewrite("grow", grown);
    await rendered(page);
    await after("a button comes beside a column's pin", () =>
      page.evaluate(() => {
        const pin = document.querySelector('[data-lf-margin-for="gridded"]')!;
        const right = document.getElementById("right")!;
        const column = right.getBoundingClientRect();
        const at = pin.getBoundingClientRect();
        right.style.marginTop = `${at.top - column.top - 4}px`;
        Object.assign(document.getElementById("neighbor")!.style, {
          left: `${at.left - column.left - 12}px`,
          width: `${at.width + 24}px`,
          height: `${at.height + 8}px`,
        });
      }),
    );
    await after("the words above the column's pin shrink", () =>
      rewrite("grow", "Short."),
    );
    await after("they carry the pin to the other column's button", () =>
      rewrite("grow", grown),
    );
  });

  test("a folded pin stands clear of words and unfolds without moving its toggle", async ({
    browser,
    serve,
  }) => {
    const page = await openNewPage(browser, (await serve(FOLDING_PAGE)).url, PHONE);
    await marginsLaidOut(page);
    const row = rowFor(page, "s");
    const toggle = row.locator(".lf-margin-more");
    await expect(row).toHaveAttribute("data-lf-folded", "");
    await expect(toggle).toHaveAttribute("aria-label", /^Change, rewrite/);
    const { entries, words, carrier, parts } = await pinReading(page, "s");
    expect(entries).toHaveLength(1);
    expect(words.filter((word) => rectsMeet(word, entries[0]!))).toEqual([]);
    expect(pinDistance(carrier, parts)).toBeLessThanOrEqual(12);

    const pressed = (await toggle.boundingBox())!;
    await toggle.tap();
    const accept = row.locator("[data-lf-margin-entry-key=accept]");
    await expect(row.locator(".lf-margin-entry:visible")).toHaveCount(3);
    await marginsLaidOut(page);
    expect(await toggle.boundingBox()).toEqual(pressed);
    expect((await accept.boundingBox())!.x).toBeLessThan(pressed.x);
    for (const { left, right } of await visibleEntries(page, "s")) {
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(390);
    }
    await accept.tap();
    await expect(page.locator("#s")).toHaveAttribute("data-lf-state", "accept");
  });

  test("status-only markers draw in the rail on the group and stay omitted off-rail", async ({
    browser,
    serve,
  }) => {
    const groupMarkup = (labeled: boolean) =>
      `<lf-group id="eu-west-ask"${labeled ? ' label="Handle eu-west?"' : ""}>` +
      '<h2 style="margin:0;font-size:1.1rem;line-height:1.25">Handle eu-west?</h2>' +
      '<div style="border:1px solid var(--lf-rule);border-radius:6px;padding:8px 12px;margin-bottom:10px">' +
      '<p id="rc" style="margin:0;font-size:0.875rem;line-height:1.4">' +
      "<strong>Root cause:</strong> Only <code>eu-west</code> is affected — 92% of its errors " +
      "are HTTP 504 timeouts from cart-service talking to Adyen EU.</p></div>" +
      `<lf-options id="eu-west-choice"${labeled ? " across no-other" : ""}>` +
      '<lf-option id="opt-rollback" class="lf-recommended">Roll back to 4.11</lf-option>' +
      '<lf-option id="opt-drain">Drain eu-west traffic</lf-option></lf-options></lf-group>';

    const expectRailKind = async (p: Page, kind: "question" | "sent") => {
      const row = rowFor(p, "eu-west-ask");
      await expect(row).toHaveAttribute("data-lf-place", "rail");
      await expect(
        row.locator(`.lf-margin-marker[data-lf-kinds="${kind}"]`),
      ).toBeVisible();
    };

    await test.step("desktop column rail replaces question marker with Queued on the group", async () => {
      const served = await serve(leafPage("Column group receipt", groupMarkup(true)));
      const page = await openNewPage(browser, served.url, {
        viewport: { width: 1440, height: 900 },
      });
      await expectRailKind(page, "question");
      await page.locator("#opt-rollback").click();
      await expectRailKind(page, "sent");
      await expect(rowFor(page, "eu-west-choice")).toHaveCount(0);
    });

    await test.step("workspace pane omits status-only question and Queued rows off-rail", async () => {
      const workspace = leafPage(
        "Workspace group receipt",
        '<div id="split"><lf-pane id="side" label="List"><div><p>Item 1</p></div></lf-pane>' +
          `<lf-pane id="detail" label="Detail"><div id="detail-body">${groupMarkup(true)}</div></lf-pane></div>`,
        { head: regionsSideBySide("split"), layout: "workspace" },
      );
      const served = await serve(workspace);
      const page = await openNewPage(browser, served.url, {
        viewport: { width: 1280, height: 800 },
      });
      await marginsLaidOut(page);
      const wsRow = rowFor(page, "eu-west-ask");
      await expect(wsRow).toBeHidden();
      await page.locator("#opt-rollback").click();
      await marginsLaidOut(page);
      await expect(wsRow).toBeHidden();
      await expect(rowFor(page, "eu-west-choice")).toHaveCount(0);
    });

    await test.step("phone off-rail omits status-only markers while keeping comment pins, then desktop rail shows them on the group", async () => {
      const source = leafPage(
        "Incident decision",
        `<section style="border:1.5px solid var(--lf-warn);border-radius:10px;padding:12px 16px">${groupMarkup(false)}</section>` +
          '<p id="note" style="margin:8px 0 0">Following section with latency percentiles.</p>',
      );
      const served = await serve(source, {
        events: [commentOn("note")],
        reading: false,
      });
      const page = await openNewPage(browser, served.url, PHONE);
      await marginsLaidOut(page);
      const askRow = rowFor(page, "eu-west-ask");
      const noteRow = rowFor(page, "note");
      await expect(askRow).toBeHidden();
      await expect(noteRow).toHaveAttribute("data-lf-place", "pin");
      await expect(noteRow).toBeVisible();
      const reading = await pinReading(page, "note");
      expect(reading.entries).toHaveLength(1);
      const [entry] = reading.entries;
      expect(entry!.bottom - entry!.top).toBeLessThanOrEqual(28);
      expect(reading.carrier.bottom - reading.carrier.top).toBeGreaterThanOrEqual(44);
      expect(reading.words.filter((w) => rectsMeet(w, entry!))).toEqual([]);

      await page.locator("#opt-rollback .lf-pick").click();
      await marginsLaidOut(page);
      await expect(askRow).toBeHidden();
      await expect(rowFor(page, "eu-west-choice")).toHaveCount(0);

      await resized(page, 1440, 900);
      await marginsLaidOut(page);
      await expectRailKind(page, "sent");
      await expect(rowFor(page, "eu-west-choice")).toHaveCount(0);
    });
  });

  test("a pin keeps clear only of controls the user can see", async ({
    page,
    serve,
  }) => {
    const served = await serve(FOOTER_QUESTION_PAGE, {
      events: [commentOn("body-ask-h"), commentOn("foot-ask-h")],
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await paneScrollBehavior(page.locator("#ask-pane"), "bounded");
    await writeField(page.locator("#body-choice leaf-text"), "Later");
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      const body = document.getElementById("ask-body")!;
      const control = document
        .querySelector("#body-choice .lf-compose-submit")!
        .getBoundingClientRect();
      const heading = document.querySelector("#foot-ask > h3")!.getBoundingClientRect();
      body.scrollTop += control.top - heading.top - 2;
    });
    await marginsLaidOut(page);
    await expect(rowFor(page, "body-ask-h").locator(".lf-margin-marker")).toBeVisible();
    await expect(rowFor(page, "foot-ask-h").locator(".lf-margin-marker")).toBeVisible();
    const [submit, foot, thread, marker] = await Promise.all([
      readEdges(page.locator("#body-choice .lf-compose-submit")),
      readEdges(page.locator("#ask-pane > footer")),
      readEdges(page.locator("#foot-ask .lf-group-comment")),
      readEdges(rowFor(page, "foot-ask-h").locator(".lf-margin-marker")),
    ]);
    expect(submit.top).toBeGreaterThan(foot.top);
    expectNear((marker.top + marker.bottom) / 2, (thread.top + thread.bottom) / 2, 2);
  });

  test("a pin keeps clear of controls slotted into its reading region", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "A slotted Ask",
      '<div><h1>Reading region</h1><div id="reader-host"><section id="slotted-ask">' +
        '<h3 id="slotted-ask-h">Which channel?</h3>' +
        '<button id="ask-help" style="position:absolute; top:0; right:0; width:120px; height:44px">Explain channels</button>' +
        '<lf-group id="slotted-group" label="Which channel?"><lf-options id="channel">' +
        '<lf-option id="email">Email</lf-option><lf-option id="chat">Chat</lf-option>' +
        "</lf-options></lf-group></section></div></div>",
      {
        head: "<style>#slotted-ask { position:relative; height:180px; margin:0; }</style>",
        layout: null,
      },
    );
    const served = await serve(source, { events: [commentOn("slotted-ask")] });
    await openPage(page, served.url);
    await marginPins.call("mountReader", page);
    await marginsLaidOut(page);
    const row = rowFor(page, "slotted-ask");
    await expect(row).toHaveAttribute("data-lf-place", "pin");
    await expect(row).toBeVisible();
    const [controls, help] = await Promise.all([
      visibleEntries(page, "slotted-ask"),
      readEdges(page.locator("#ask-help")),
    ]);
    expect(controls.length).toBeGreaterThan(0);
    expect(controls.some((c) => rectsMeet(c, help))).toBe(false);
    await page.getByRole("button", { name: "Explain channels", exact: true }).click();
    await expect(page.locator("#ask-help")).toHaveText("Channel explanation");
  });

  test("each pin case seats its pins by their targets clear of what they hide", async ({
    browser,
    serve,
  }) => {
    const served = await serve(pinCatalogSource(), { events: pinCaseEvents() });
    for (const viewportName of PIN_CATALOG_VIEWPORTS) {
      const vp = PIN_VIEWPORTS[viewportName];
      await test.step(viewportName, async () => {
        const page = await openNewPage(browser, served.url, {
          viewport: { width: vp.size[0], height: vp.size[1] },
          hasTouch: vp.touch,
          isMobile: vp.touch,
        });
        await marginsLaidOut(page);
        const faults: Record<string, ReturnType<typeof pinCaseUnaccepted>> = {};
        for (const item of PIN_CASES) {
          const reading = (await pinReadingInPage.call(
            "read",
            page,
            pinCaseAnchors(item),
          )) as PinCatalogReading;
          const found = pinCaseUnaccepted(item, reading, viewportName);
          if (found.length > 0) faults[item.name] = found;
        }
        expect(faults).toEqual({});
      });
    }
  });

  test(
    "two small changes on one phone line keep their words clear of both pins",
    { tag: ["@firefox", "@webkit"] },
    async ({ browser, serve }) => {
      const change = (id: string, was: string, now: string) =>
        `<lf-suggestion id="${id}"><lf-old>${was}</lf-old><lf-new>${now}</lf-new></lf-suggestion>`;
      const leads = ["On ", "We moved ", "He moved it from ", "It was on the "];
      const ids = leads.flatMap((_, i) => [`a${i}`, `b${i}`]);
      const served = await serve(
        leafPage(
          "Dates",
          `<h1>Dates</h1>${leads
            .map(
              (lead, i) =>
                `<p>${lead}${change(`a${i}`, "4", "14")} ${change(`b${i}`, "3", "9")} he rang and we agreed that somebody would come and look at it, and we waited the rest of that month for them to come to us.</p>`,
            )
            .join("")}`,
          { layout: null },
        ),
      );
      const page = await openNewPage(browser, served.url, {
        viewport: PHONE.viewport,
        hasTouch: true,
      });
      await marginsLaidOut(page);
      await rendered(page);
      const words = await readAllEdges(page.locator("lf-suggestion > *"));
      expect(words).toHaveLength(4 * leads.length);
      for (const id of ids) {
        const pins = await visibleEntries(page, id);
        expect(pins.length).toBeGreaterThan(0);
        for (const pin of pins)
          expect(words.filter((word) => rectsMeet(pin, word))).toEqual([]);
      }
    },
  );

  test(
    "on a phone a change that wraps keeps its pin from the change after it",
    { tag: ["@firefox", "@webkit"] },
    async ({ browser, serve }) => {
      const served = await serve(
        leafPage(
          "Price",
          `<style>#p { width: 352px; font: 16px/27px monospace }</style><h1>Price</h1>
<p id="p">Invoices are due 30 days after their date. We may raise the yearly price once in each twelve months by no more than the rise in the Consumer Prices Index<lf-suggestion id="a"><lf-new> or 5%, whichever is lower</lf-new></lf-suggestion>, and we will give <lf-suggestion id="b"><lf-old>60 days’ notice</lf-old><lf-new>90 days’ notice</lf-new></lf-suggestion> before we do.</p>`,
          { layout: null },
        ),
      );
      const page = await openNewPage(browser, served.url, {
        viewport: PHONE.viewport,
        hasTouch: true,
      });
      await marginsLaidOut(page);
      await rendered(page);
      const [pin] = await visibleEntries(page, "a");
      const away = async (id: string) =>
        Math.min(
          ...(await readAllEdges(page.locator(`#${id} > *`))).map((word) =>
            Math.hypot(
              Math.max(0, word.left - pin!.right, pin!.left - word.right),
              Math.max(0, word.top - pin!.bottom, pin!.top - word.bottom),
            ),
          ),
        );
      expect(await away("a")).toBeLessThan(await away("b"));
    },
  );

  // CSS computes a picture in a paragraph inline, as it does a run of words, whose pin
  // may stand apart from it.
  test("a picture's pin stands inside its corner, even on a line of words", async ({
    page,
    serve,
  }) => {
    const words = "Six hours of a town's calls, each one a dot. ".repeat(5);
    const picture = (id: string) =>
      `<svg id="${id}" width="120" height="70"><rect width="120" height="70" fill="#ddd"></rect><text x="10" y="40">Calls</text></svg>`;
    const ids = ["among", "alone"];
    const served = await serve(
      leafPage(
        "Calls",
        `<p>${words}${picture("among")} ${words}</p><p>${words}<span id="alone"><img alt="Calls" width="120" height="70" src="data:image/svg+xml,${encodeURIComponent(solidSvg(120, 70, "#ccc")).replaceAll("'", "%27")}"></span> ${words}</p>`,
        { layout: null },
      ),
      {
        events: ids.map((element) => ({
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Which town is this?",
          anchor: { element },
        })),
      },
    );
    await resized(page, 390, 780);
    await openPage(page, served.url);
    await marginsLaidOut(page);
    await rendered(page);
    const pictures = [page.locator("#among"), page.locator("#alone img")];
    for (const [i, id] of ids.entries()) {
      const [drawn] = await readAllEdges(pictures[i]!);
      const pins = await visibleEntries(page, id);
      expect(pins).toHaveLength(1);
      expect(pins[0]!.left).toBeGreaterThanOrEqual(drawn!.left);
      expect(pins[0]!.right).toBeLessThanOrEqual(drawn!.right);
      expect(rectsMeet(pins[0]!, drawn!)).toBe(true);
    }
  });

  test("pin cover leaves hidden panel contents unmeasured", async ({ page, serve }) => {
    const source = leafPage(
      "Hidden cover",
      '<div id="subject" style="position:relative"><section hidden="until-found" style="position:absolute;inset:0">' +
        "Hidden text.<div data-cover-probe><p>Hidden words beside the pin.</p></div>" +
        "</section><h1>Shown title</h1></div>",
      { layout: null },
    );
    const served = await serve(source, { events: [commentOn("subject")] });
    await page.addInitScript(() => {
      const reads: string[] = [];
      (window as Window & { hiddenCoverReads?: string[] }).hiddenCoverReads = reads;
      const inMargin = () =>
        /(margin-layout|pin-placement)/.test(new Error().stack ?? "");
      const ranges = Range.prototype.getClientRects;
      Range.prototype.getClientRects = function (...args) {
        if (
          this.startContainer.parentElement?.closest('[hidden="until-found"]') &&
          inMargin()
        )
          reads.push("text");
        return ranges.apply(this, args);
      };
      const rect = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function (...args) {
        if (this.hasAttribute("data-cover-probe") && inMargin()) reads.push("rect");
        return rect.apply(this, args);
      };
    });
    await openPage(page, served.url);
    await marginsLaidOut(page);
    await expect(rowFor(page, "subject")).toHaveAttribute("data-lf-place", "pin");
    expect(
      await page.evaluate(
        () => (window as Window & { hiddenCoverReads?: string[] }).hiddenCoverReads,
      ),
    ).toEqual([]);
  });

  test("a pin under the pointer keeps beside its words as they move", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Held pin",
        `<details id="more"><summary>What to bring</summary><p>${"Boots, a map and a torch. ".repeat(20)}</p></details>` +
          '<p id="about">Rosa brings the soup.</p>',
      ),
      { events: [commentOn("about")] },
    );
    await openPage(page, served.url);
    await resized(page, 700, 800);
    const pin = rowFor(page, "about");
    await expect(pin).toHaveAttribute("data-lf-place", "pin");
    await marginsLaidOut(page);
    const apart = async () =>
      (await pin.boundingBox())!.y - (await page.locator("#about").boundingBox())!.y;
    const before = await apart();
    const words = (await page.locator("#about").boundingBox())!.y;
    await pin.locator(".lf-margin-marker").hover();
    await page.locator("#more > summary").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#more")).toHaveAttribute("open", "");
    await marginsLaidOut(page);
    expect((await page.locator("#about").boundingBox())!.y).toBeGreaterThan(words + 20);
    expect(await apart()).toBeCloseTo(before, 0);
  });

  test("a page's marks load in the order of what they are about", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Crowded",
        '<p id="a">Each of us puts in 45 pounds, and Tom keeps the tin.</p><p id="b">Rosa brings the soup.</p>' +
          '<lf-group id="ask"><h2>Which hut?</h2><lf-options id="hut"><lf-option id="low" label="Low">Low</lf-option>' +
          '<lf-option id="high" label="High">High</lf-option></lf-options></lf-group>',
      ),
      {
        events: [
          commentOn("a"),
          { ...commentOn("a"), anchor: { element: "a", quote: "45 pounds" } },
          { ...commentOn("a"), anchor: { element: "a", quote: "Tom keeps the tin" } },
          commentOn("b"),
        ],
      },
    );
    await page.setViewportSize({ width: 1500, height: 900 });
    await openPage(page, served.url);
    await marginsLaidOut(page);
    const top = async (id: string) => (await rowFor(page, id).last().boundingBox())!.y;
    expect(await top("a")).toBeLessThan(await top("b"));
    expect(await top("b")).toBeLessThan(await top("ask"));
  });

  test("a pin keeps clear of a control's focus box face", async ({ page, serve }) => {
    const source = leafPage(
      "Workspace choice pin",
      '<div id="split"><lf-pane id="side" label="List"><div><p>Item 1</p></div></lf-pane>' +
        '<lf-pane id="detail" label="Detail"><div id="detail-body"><h2>Ticket</h2><p>Summary of the ticket.</p>' +
        '<lf-group id="ticket-ask" label="Record disposition"><h3 id="ticket-ask-h">Record disposition</h3>' +
        '<lf-options id="ticket-choice" across no-other>' +
        '<lf-option id="opt-refund">Refund</lf-option><lf-option id="opt-fix" class="lf-recommended">Fix</lf-option>' +
        '<lf-option id="opt-escalate">Escalate</lf-option><lf-option id="opt-close">Close</lf-option></lf-options>' +
        '<lf-options id="ticket-notify" across no-other><lf-option id="opt-notify-yes">Notify</lf-option>' +
        '<lf-option id="opt-notify-no">Silent</lf-option></lf-options></lf-group></div></lf-pane></div>',
      { head: regionsSideBySide("split"), layout: "workspace" },
    );
    const served = await serve(source, { events: [commentOn("ticket-choice")] });
    await openPage(page, served.url);
    await resized(page, 1280, 800);
    const pin = rowFor(page, "ticket-choice");
    await expect(pin).toHaveAttribute("data-lf-place", "pin");
    await expect(pin).toBeVisible();
    await marginsLaidOut(page);
    const pinRect = await readEdges(pin);
    for (const option of await readAllEdges(page.locator("#ticket-choice lf-option"))) {
      expect(rectsMeet(pinRect, option)).toBe(false);
    }
  });

  test(
    "a pin on a stuck row stays off its button as controls scroll beneath",
    { tag: "@webkit" },
    async ({ browser, serve }) => {
      for (const [name, second] of [
        ["one line", ""],
        ["two lines", CHIPS],
      ] as const) {
        await test.step(name, async () => {
          const source = leafPage(
            "Planets",
            `<h1>Planets</h1>${"<p>Words.</p>".repeat(20)}<section>` +
              '<div id="row" style="position: sticky; top: 0; z-index: 1; background: var(--lf-paper)">' +
              '<div style="display: flex; height: 46px; align-items: center; justify-content: space-between">' +
              `<span>Twelve</span><button id="ask">Ask</button></div>${second}</div>` +
              `<button style="width: 100%; height: 160px">Filter</button>${"<p>More words.</p>".repeat(60)}</section>`,
            { layout: null },
          );
          const served = await serve(source, { events: [commentOn("row")] });
          const page = await openNewPage(browser, served.url, PHONE);
          await marginsLaidOut(page);
          const row = page.locator("#row");
          const marker = rowFor(page, "row");
          await expect(marker).toHaveAttribute("data-lf-place", "pin");
          const start = (await readEdges(row)).top;
          const [startPin, startRow] = await Promise.all([
            readEdges(marker),
            readEdges(row),
          ]);
          const [besideX, besideY] = [
            startPin.left - startRow.left,
            startPin.top - startRow.top,
          ];
          for (const past of [0, 10, 60, 100, 170, 400]) {
            await scrollInstant(page, start + past);
            await marginsLaidOut(page);
            const [pin, held, ask] = await Promise.all([
              readEdges(marker),
              readEdges(row),
              readEdges(page.locator("#ask")),
            ]);
            expectNear(held.top, 0, 1, { name, past });
            expectNear(pin.left - held.left, besideX, 1, { name, past });
            expectNear(pin.top - held.top, besideY, 1, { name, past });
            expect(rectsMeet(pin, ask)).toBe(false);
          }
        });
      }
    },
  );
});

test.describe("pin shift safety", () => {
  test.use({ watchShifts: true });

  test("a pin by a card full of controls stands on it clear of them", async ({
    browser,
    serve,
  }) => {
    const cards = Array.from(
      { length: 12 },
      (_, i) =>
        `<section id="card${i}" style="border:1px solid var(--lf-rule);background:var(--lf-card);margin:0;height:44px">` +
        `<div style="background:var(--lf-chip);height:44px"><button id="action${i}" style="float:right" ` +
        "onclick=\"this.textContent='Opened'\">Action</button></div></section>",
    ).join("");
    const served = await serve(
      leafPage("Pin controls", `<h1>Pin controls</h1>${cards}`, {
        head: "<style>body { margin: 0 } main { padding-block: 28px 72px }</style>",
        layout: null,
      }),
      { events: [commentOn("card1", "Can we inspect the source here?")] },
    );
    const page = await openNewPage(browser, served.url, {
      viewport: { width: 360, height: 800 },
      hasTouch: true,
      isMobile: true,
    });
    await marginsLaidOut(page);
    const marker = rowFor(page, "card1");
    await expect(marker).toBeVisible();
    const [pin, card, action1] = await Promise.all([
      readEdges(marker),
      readEdges(page.locator("#card1")),
      readEdges(page.locator("#action1")),
    ]);
    expect(pin.left).toBeGreaterThanOrEqual(card.left);
    expect(pin.right).toBeLessThanOrEqual(action1.left);
    expect(pin.top).toBeGreaterThanOrEqual(card.top);
    expect(pin.top).toBeLessThan(card.bottom);
    for (const id of ["#action0", "#action1", "#action11"] as const) {
      const action = page.locator(id);
      await action.tap();
      await expect(action).toHaveText("Opened");
    }
  });
});
