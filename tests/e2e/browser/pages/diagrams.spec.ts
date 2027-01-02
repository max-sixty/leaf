/** How a page draws its diagrams: from its own fonts and definitions, at the size they
 *  were laid out, in the room the column and margins hold, and marked where cut. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { TYPED_PARTS_PAGE } from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  expectNear,
  holdRoutes,
  rendered,
  resized,
  rootOverflow,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { askedAgain } from "../startup/helpers.ts";
import { FAN_OUT, PHONE, show, wideWidth } from "./helpers.ts";
import { sampleRect } from "../../harness/rings.ts";

test.use({ watchShifts: false });

// Six nodes across lay out wider than the column, beside a board held to `wide` by its
// own `data-width`.
const WIDE_DIAGRAM_PAGE = leafPage(
  "wide diagram",
  `
<h1 id="t">Flow</h1>
<lf-diagram id="flow"><pre>
graph LR
  R[request] --> C{cookie valid?}
  C -->|yes| S[read session from Redis]
  S -->|hit| H[handle]
  S -->|miss/outage| F[verify signed fallback]
  F --> H
  C -->|no| L[login]
  H --> O[write response]
</pre></lf-diagram>
<lf-board id="plan" data-width="wide">
  <lf-column id="d1" label="Todo"><lf-card id="dk1" label="One"><strong>One</strong></lf-card></lf-column>
  <lf-column id="d2" label="Doing"></lf-column>
  <lf-column id="d3" label="Done"></lf-column>
</lf-board>
`,
);

// A margin with an entry of the page's own in it, and drawings either side of what the
// free margin can hold.
const DIAGRAM_AND_RAIL_PAGE = leafPage(
  "diagram and rail",
  `
<h1 id="t">Sessions</h1>
<lf-suggestion id="sug-copy">
  <lf-old><p id="old-line">Refill every feeder each morning.</p></lf-old>
  <lf-new><p>Refill a feeder when its camera shows it half-empty.</p></lf-new>
</lf-suggestion>
<lf-diagram id="small"><pre>
graph LR
  S[Redis] -->|hit| H[handle]
  S -->|miss| F[cookie]
  F --> H
</pre></lf-diagram>
<lf-diagram id="flow"><pre>
${FAN_OUT}</pre></lf-diagram>
`,
);

// Two boxes in one page: a drawing no room the tab panel has can hold, and a line of
// code that fits.
const CUT_BOXES_PAGE = leafPage(
  "cut boxes",
  `
<h1 id="t">Flow</h1>
<lf-tabs id="views">
  <lf-tab id="flow-tab" label="Behavior">
    <lf-diagram id="flow"><pre>
${FAN_OUT}</pre></lf-diagram>
  </lf-tab>
</lf-tabs>
<pre id="short">one short line</pre>
`,
);

// Laid out left to right, the five steps run past the room a 1440px window gives them;
// drawn top-down they fit the column. The two branches side by side fit a phone's
// column only drawn compactly.
const PLAN_STEPS = `\
  A[1. Snapshot the primary and restore it on the new cluster] --> B[2. Start logical replication from the old primary]
  B --> C[3. Verify row counts and checksums on every table]
  C --> D[4. Cut writes over during the maintenance window]
  D --> E[5. Retire the old primary after seven quiet days]
`;
const LONG_CHAIN_PAGE = leafPage(
  "long chain",
  `
<h1 id="t">Plan</h1>
<lf-diagram id="calls"><pre>
${FAN_OUT}</pre></lf-diagram>
<lf-diagram id="chain"><pre>
flowchart LR
${PLAN_STEPS}</pre></lf-diagram>
<lf-diagram id="stack"><pre>
flowchart TD
${PLAN_STEPS}</pre></lf-diagram>
<lf-diagram id="branches"><pre>
flowchart TD
  W[Agent writes the page] --> C{Does the markup pass the check?}
  C -->|yes| D[Browser draws the widgets and the page]
  C -->|no| F[Agent fixes the markup and tries again]
</pre></lf-diagram>
`,
);

/** A drawing's box, the size it is drawn at and the size its renderer laid out. */
const readDrawing = (page: Page, id: string) =>
  page.locator(`#${id} .lf-diagram-drawing`).evaluate((holder) => {
    const svg = holder.querySelector("svg")!;
    const box = holder.getBoundingClientRect();
    const drawn = svg.getBoundingClientRect();
    return {
      box: { left: box.left, right: box.right, width: holder.clientWidth },
      left: drawn.left,
      drawn: drawn.width,
      natural: svg.viewBox.baseVal.width,
      offAxis: (drawn.left + drawn.right - box.left - box.right) / 2,
      cut: holder.scrollWidth - holder.clientWidth,
      steps: holder.querySelectorAll("g.pele-node").length,
      mask: getComputedStyle(holder).maskImage,
    };
  });

/** The edges of the text column, read off the page's heading. */
const readColumn = (page: Page) =>
  page.locator("main h1").evaluate((heading) => {
    const { left, right, width } = heading.getBoundingClientRect();
    return { left, right, width };
  });

test("diagrams keep fonts and SVG definitions inside the page", async ({
  page,
  serve,
}) => {
  await show(page, serve, TYPED_PARTS_PAGE);
  const read = await page.evaluate(() => {
    const svgs = [...document.querySelectorAll("lf-diagram svg")];
    const probe = document.createElement("i");
    probe.style.cssText = "font-family:var(--lf-sans);position:fixed;visibility:hidden";
    document.body.append(probe);
    const expectedFont = getComputedStyle(probe).fontFamily;
    probe.remove();
    return {
      ids: svgs.flatMap((svg) => [...svg.querySelectorAll("[id]")].map((el) => el.id)),
      badReferences: svgs.flatMap((svg, diagram) =>
        [...svg.querySelectorAll("*")]
          .flatMap((el) => [...el.attributes])
          .flatMap((attr) =>
            [...attr.value.matchAll(/(?:url\()?\(#([^\s)]+)\)?/g)]
              .filter(([, id]) => !svg.querySelector(`#${CSS.escape(id!)}`))
              .map(([, id]) => ({ diagram, attribute: attr.name, id })),
          ),
      ),
      styles: svgs.map((svg) => svg.querySelector("style")?.textContent ?? ""),
      fonts: svgs.map((svg) => getComputedStyle(svg.querySelector("text")!).fontFamily),
      expectedFont,
    };
  });
  // The fixture covers every supported diagram type.
  expect(read.styles).toHaveLength(6);
  expect(new Set(read.ids).size).toBe(read.ids.length);
  expect(read.badReferences).toEqual([]);
  for (const style of read.styles) {
    expect(style).not.toMatch(/@import|fonts\.googleapis\.com/);
  }
  // The renderer appends its own generic fallbacks after the face it is handed.
  for (const font of read.fonts) {
    expect(font.startsWith(read.expectedFont), font).toBe(true);
  }
});

test("a diagram's words grow with the page's", async ({ page, serve }) => {
  const label = async (text: number) => {
    const served = await serve(
      leafPage(
        `text at ${text}px`,
        `<h1 id="t">Flow</h1><lf-diagram id="flow"><pre>graph LR
  A[one] --> B[two]</pre></lf-diagram>`,
        { head: `<style>html { font-size: ${text}px; }</style>` },
      ),
    );
    await page.goto(served.url);
    const words = page.locator("lf-diagram svg text").first();
    await expect(words).toBeVisible();
    return words.evaluate(
      (node) =>
        parseFloat(getComputedStyle(node).fontSize) *
        (node as SVGTextElement).getScreenCTM()!.a,
    );
  };
  expectNear(await label(24), 1.5 * (await label(16)), 0.1);
});

test("a diagram label cannot inject markup into the drawing", async ({
  page,
  serve,
}) => {
  await show(
    page,
    serve,
    leafPage(
      "diagram text",
      `
<h1 id="title">Diagram text</h1>
<lf-diagram id="flow"><pre>
flowchart LR
  A["&lt;img src=x onerror=window.lfInjected=true&gt;"] --&gt; B
</pre></lf-diagram>
`,
    ),
  );
  await expect(page.locator("#flow svg text").filter({ hasText: "<img" })).toHaveCount(
    1,
  );
  await expect(page.locator("#flow img, #flow script")).toHaveCount(0);
  expect(await page.evaluate(() => "lfInjected" in window)).toBe(false);
});

test("a diagram takes the room and follows the scheme it is read in", async ({
  page,
  serve,
}) => {
  await show(page, serve, WIDE_DIAGRAM_PAGE);

  await test.step("a diagram takes the room and is laid out again past it", async () => {
    // A drawing keeps the geometry its renderer laid out, since scaling a wide one to
    // the column takes its labels below legibility. It is held to the room rather than
    // the width the vocabulary shares, where the board stops.
    const readRoom = () =>
      page.evaluate(() => {
        const main = getComputedStyle(document.querySelector("main")!);
        const px = (name: string) => parseFloat(main.getPropertyValue(name));
        return px("--lf-shell-width") - 2 * px("--lf-col-pad");
      });
    const at = async (width: number) => {
      await resized(page, width, 900);
      await rendered(page);
      expect(await rootOverflow(page)).toBe(0);
      const flow = await readDrawing(page, "flow");
      expect(Math.round(flow.drawn)).toBe(Math.round(flow.natural));
      return { flow, room: await readRoom() };
    };
    const wide = await at(1920);
    const shared = await wideWidth(page);
    expect(wide.flow.natural).toBeGreaterThan(shared);
    expect(wide.flow.natural).toBeLessThan(wide.room);
    expect(wide.flow.cut).toBeLessThanOrEqual(0);
    const board = (await page.locator("#plan").boundingBox())!;
    expect(board.width).toBeLessThanOrEqual(shared + 1);
    expect(board.width).toBeGreaterThan((await readColumn(page)).width + 1);

    // Past the room the renderer lays the same flow out for the room there is.
    const narrow = await at(1000);
    expect(wide.flow.natural).toBeGreaterThan(narrow.room);
    expect(narrow.flow.drawn).toBeLessThanOrEqual(narrow.flow.box.width);
    expect(narrow.flow.cut).toBeLessThanOrEqual(0);

    expect((await at(1920)).flow.natural).toBe(wide.flow.natural);
  });

  await test.step("a diagram follows the scheme it is read in", async () => {
    const node = page
      .locator('#flow g[data-id="S"]')
      .locator("rect, polygon, path, circle, ellipse")
      .first();
    await expect(node).toBeVisible();
    const fill = () => node.evaluate((el) => getComputedStyle(el).fill);
    const light = await fill();
    expect(light).toBe(
      await page.evaluate(() => {
        const probe = document.createElement("i");
        probe.style.color = "color-mix(in srgb, var(--lf-accent) 10%, var(--lf-paper))";
        document.body.append(probe);
        const { color } = getComputedStyle(probe);
        probe.remove();
        return color;
      }),
    );
    await page.emulateMedia({ colorScheme: "dark" });
    expect(await fill()).not.toBe(light);
  });
});

test("a diagram taken out while its renderer loads draws when put back", async ({
  browser,
  serve,
}) => {
  // As a message body cached while its thread is shut is put back.
  const served = await serve(WIDE_DIAGRAM_PAGE);
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  const park = () =>
    page.evaluateHandle(() => {
      const flow = document.getElementById("flow")!;
      const place = { flow, parent: flow.parentNode!, next: flow.nextSibling };
      flow.remove();
      return place;
    });
  let parked!: Awaited<ReturnType<typeof park>>;
  await holdRoutes(page, "**/vendor/pele.esm.js", async (held) => {
    await Promise.all([held, page.goto(served.url, { waitUntil: "domcontentloaded" })]);
    // One rendering update delivers the box's first measurement.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => setTimeout(done))),
    );
    parked = await park();
  });
  await page.evaluate(async () => {
    const module = "/vendor/pele.esm.js";
    await import(module);
    await new Promise((done) => setTimeout(done));
  });
  await parked.evaluate(({ flow, parent, next }) => parent.insertBefore(flow, next));
  await parked.dispose();
  await expect(page.locator("#flow svg")).toHaveCount(1);
  await waitUntilReady(page);
  await rendered(page);
});

test("a drawing that will never draw claims no room", async ({ browser, serve }) => {
  // A diagram whose renderer can't arrive shows its source, which is read from the
  // column's own edge rather than placed as a drawing is.
  const served = await serve(DIAGRAM_AND_RAIL_PAGE);
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.route("**/widgets/lf-diagram.js", (route) => route.abort());
  await page.goto(askedAgain(served.url), { waitUntil: "load" });
  const column = await readColumn(page);
  for (const id of ["small", "flow"]) {
    const diagram = page.locator(`#${id}`);
    await expect(diagram).toHaveAttribute("data-lf-failed", "");
    await expect(diagram.locator("svg")).toHaveCount(0);
    expect((await diagram.boundingBox())!.width).toBeLessThanOrEqual(column.width + 1);
    expectNear((await diagram.locator("pre").boundingBox())!.x, column.left, 1);
  }
  await consumeBrowserErrors(
    page,
    "lf-diagram.js",
    "net::ERR_FAILED",
    "Failed to fetch",
  );
});

test("a drawing wider than the text starts at the text's edge", async ({
  page,
  serve,
}) => {
  await show(page, serve, DIAGRAM_AND_RAIL_PAGE, { width: 1920, height: 900 });
  const column = await readColumn(page);
  // An entry standing in the rail claims none of the margin.
  await expect(page.locator('[data-lf-margin-for="sug-copy"]')).toHaveAttribute(
    "data-lf-place",
    "rail",
  );
  const small = await readDrawing(page, "small");
  expect(small.drawn).toBeLessThan(column.width);
  expectNear(small.offAxis, 0, 1);

  const flow = await readDrawing(page, "flow");
  expect(flow.drawn).toBeGreaterThan(column.width);
  expectNear(flow.box.left, column.left, 1);
  expect(flow.box.right).toBeGreaterThan(column.right + 1);
  expect(flow.cut).toBeLessThanOrEqual(0);
  expectNear(flow.offAxis, 0, 1);

  // Where even the room is short, the overflow is laid out where the scroll reaches it.
  await resized(page, 1000, 900);
  const narrow = await readDrawing(page, "flow");
  expect(narrow.cut).toBeGreaterThan(0);
  expectNear(narrow.left, narrow.box.left, 1);
  expect(await rootOverflow(page)).toBe(0);
});

test("a box that shows less than it holds says so", async ({ page, serve }) => {
  await show(page, serve, CUT_BOXES_PAGE, { width: 900, height: 900 });
  const flow = page.locator("#flow .lf-diagram-drawing");
  const read = (selector: string) =>
    page.locator(selector).evaluate((el) => ({
      cut: el.scrollWidth - el.clientWidth,
      before: el.hasAttribute("data-lf-more-before"),
      after: el.hasAttribute("data-lf-more-after"),
      paints: getComputedStyle(el).maskImage !== "none",
    }));
  const cut = await read("#flow .lf-diagram-drawing");
  expect(cut).toMatchObject({ before: false, after: true, paints: true });
  expect(cut.cut).toBeGreaterThan(1);
  expect(await read("#short")).toEqual({
    cut: 0,
    before: false,
    after: false,
    paints: false,
  });

  const expectMore = async (more: { before: boolean; after: boolean }) => {
    for (const [edge, held] of Object.entries(more)) {
      const mark = expect(flow);
      await (held ? mark : mark.not).toHaveAttribute(`data-lf-more-${edge}`, "");
    }
  };
  const scrollTo = (portion: number) =>
    flow.evaluate((el, part) => {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) * part;
    }, portion);
  await scrollTo(0.5);
  await expectMore({ before: true, after: true });
  await scrollTo(1);
  await expectMore({ before: true, after: false });

  // The page turns right to left, which Leaf hears as a scroller's ancestor's style
  // changes (dom/reach.ts, `watchStyles`).
  await page.evaluate(() => {
    document.documentElement.style.direction = "rtl";
  });
  await expectMore({ before: false, after: true });
  await scrollTo(-1);
  await expectMore({ before: true, after: false });
});

/** Luminance at the calls' `side` edge in a row through the fill of the node standing
 *  across it, and 60px inside, past the fade's reach; and the same two places in the
 *  blank band above the nodes. */
async function readCutEdge(page: Page, side: "start" | "end") {
  const box = await page.locator("#calls .lf-diagram-drawing").evaluate((el, at) => {
    const r = el.getBoundingClientRect();
    const x = at === "end" ? r.right - 1 : r.left + 1;
    const node = [...el.querySelectorAll("g.pele-node")]
      .map((n) => n.getBoundingClientRect())
      .find((n) => n.left < x && n.right > x);
    if (!node) throw new Error(`no node stands across the ${at} edge`);
    return {
      clip: { x: r.left, y: r.top, width: r.width, height: node.bottom - r.top },
      row: Math.round(node.top + 10 - r.top),
    };
  }, side);
  const shot = await page.screenshot({ clip: box.clip });
  const { width } = await sampleRect(page, shot, [0, 0, 1, 1]);
  const mean = async (from: number, to: number, row: number) => {
    const { pixels } = await sampleRect(page, shot, [from, row, to, row + 4]);
    const luminance = pixels.map(([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b);
    return luminance.reduce((sum, value) => sum + value, 0) / luminance.length;
  };
  const edge = side === "end" ? ([width - 3, width] as const) : ([0, 3] as const);
  const inside =
    side === "end" ? ([width - 63, width - 57] as const) : ([57, 63] as const);
  return {
    ground: await mean(...edge, 0),
    groundInside: await mean(...inside, 0),
    edge: await mean(...edge, box.row),
    fill: await mean(...inside, box.row),
  };
}

test("a drawing wider than its column is laid out for it or fades where cut", async ({
  page,
  serve,
}) => {
  await show(page, serve, LONG_CHAIN_PAGE, { width: 950, height: 900 });
  await rendered(page);
  const drawings = async <Id extends string>(...ids: Id[]) => {
    const read = await Promise.all(ids.map((id) => readDrawing(page, id)));
    for (const { drawn, natural } of read) expectNear(drawn, natural, 0.99);
    return Object.fromEntries(ids.map((id, n) => [id, read[n]!])) as Record<
      Id,
      (typeof read)[number]
    >;
  };
  const { chain, stack, calls } = await drawings("chain", "stack", "calls");

  await test.step("a chain wider than its column is drawn whole", () => {
    expect(chain.natural).toBeLessThan(chain.box.width);
    expect(chain).toMatchObject({ cut: 0, steps: 5 });
  });

  await test.step("a drawing still cut fades toward the ground and reaches it", async () => {
    expect(calls.cut).toBeGreaterThan(1);
    expect(stack).toMatchObject({ cut: 0, mask: "none" });

    // A fade reaching all the way to the ground would make a cut node look like the
    // node's own end, so the fill at the very edge is lighter than inside the box and
    // still darker than the ground. Each edge is read with a node centered across it,
    // so its fill reaches past the fade's 32px wherever the fonts put the nodes.
    const holder = page.locator("#calls .lf-diagram-drawing");
    const centerAcross = (side: "start" | "end") =>
      holder.evaluate((el, at) => {
        const { left, right } = el.getBoundingClientRect();
        const centers = [...el.querySelectorAll("g.pele-node")]
          .map((n) => n.getBoundingClientRect())
          .map((n) => (n.left + n.right) / 2)
          .sort((a, b) => a - b);
        const edge = at === "end" ? right : left;
        const node = at === "end" ? centers.find((x) => x > right) : centers[0];
        el.scrollLeft += node! - edge;
      }, side);
    const expectFaded = (cut: Awaited<ReturnType<typeof readCutEdge>>) => {
      expect(cut.edge).toBeGreaterThan(cut.fill + 3);
      expect(cut.edge).toBeLessThan(cut.ground - 3);
    };
    await centerAcross("end");
    await expect(holder).toHaveAttribute("data-lf-more-after", "");
    await rendered(page);
    const end = await readCutEdge(page, "end");
    expectNear(end.ground, end.groundInside, 1.99);
    expectFaded(end);

    await centerAcross("start");
    await expect(holder).toHaveAttribute("data-lf-more-before", "");
    await rendered(page);
    expectFaded(await readCutEdge(page, "start"));
  });

  await test.step("on a phone, branches side by side are drawn compactly", async () => {
    await resized(page, PHONE.width, PHONE.height);
    await rendered(page);
    for (const { cut } of Object.values(await drawings("branches", "chain", "stack"))) {
      expect(cut).toBe(0);
    }
  });
});
