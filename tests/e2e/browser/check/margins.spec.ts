/** Block margins at a frame's edge, and what the check's margin readings say of them. */
import type { Page } from "playwright/test";
import { openPanelThread } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import { evaluateProbe, openPage } from "../../harness/waits.ts";
import { CODE_PAGE } from "../anchors/helpers.ts";
import { expectNear } from "../margin/helpers.ts";

test.use({ watchShifts: false });

interface TrappedMargin {
  readonly id: string;
  readonly at: string;
  readonly child: string;
  readonly frameDeclared: boolean;
  readonly tag: string;
  readonly chrome: boolean;
}

const trappedMargins = (page: Page) =>
  evaluateProbe<TrappedMargin[]>(page, "trappedMargins");

/** An element's block margins, `[start, end]`, by its id. */
const blockMargins = (page: Page, ids: readonly string[]) =>
  page.evaluate(
    (ids) =>
      Object.fromEntries(
        ids.map((id) => {
          const s = getComputedStyle(document.getElementById(id)!);
          return [id, [parseFloat(s.marginBlockStart), parseFloat(s.marginBlockEnd)]];
        }),
      ) as Record<string, [number, number]>,
    ids,
  );

test("block margins follow density, frames and the column", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Block margins",
      `<style>@layer lf-base {
.component-line { margin: 0; }
.component-cell { padding: 3px; }
}</style>
<section>
  <p>First paragraph.</p>
  <h2 id="prose-heading">Ordinary heading</h2>
  <p id="prose-paragraph">Ordinary paragraph.</p>
  <div style="display:grid;gap:8px">
    <h2 class="component-line">Component title</h2>
    <h3 class="component-line">Component subject</h3>
    <h4 class="component-line">Component detail</h4>
    <p class="component-line">Component status</p>
    <ul class="component-line"><li class="component-line">Component item</li></ul>
    <table><tr><th class="component-cell">Label</th>
      <td class="component-cell">Value</td></tr></table>
  </div>
  <p>Last paragraph.</p>
</section>
<div id="frame" style="padding:24px;--lf-block-frame:1">
  <section id="first">
    <h2 id="opening">Opening</h2>
    <p>First section.</p>
  </section>
  <section id="middle"><h2 id="middle-heading">Middle</h2></section>
  <section id="last">
    <p id="closing">Closing.</p>
  </section>
</div>
<div id="grid-frame" style="padding:24px;--lf-block-frame:1">
  <section style="display:grid;padding:12px">
    <h2 id="grid-heading">Grid item</h2>
  </section>
</div>
<div id="contents-frame" style="padding:24px;--lf-block-frame:1">
  <section style="display:contents">
    <h2 id="contents-heading">Boxless section</h2>
  </section>
</div>
<div id="details-frame" style="padding:24px;--lf-block-frame:1">
  <details open style="padding-block:0;--lf-block-frame:0">
    <summary>Disclosure</summary>
    <ul id="details-closing"><li>Disclosed item</li></ul>
  </details>
</div>
<details open id="grid-details" style="display:grid;grid-template-columns:auto 1fr;padding:24px;--lf-block-frame:1;--lf-holds-edge:1">
  <summary>Side by side</summary>
  <ul id="grid-details-closing"><li>Disclosed item</li></ul>
</details>
<div id="group-frame" style="padding:24px;--lf-block-frame:1">
  <lf-group id="propagated-group">
    <h2>Group at a frame edge</h2>
    <section><p id="group-closing">Closing inside a nested wrapper.</p></section>
  </lf-group>
</div>
<lf-group id="framed-group" style="padding:24px;--lf-block-frame:1">
  <h2>Framed group</h2>
  <p id="framed-group-closing">Closing inside a framed group.</p>
</lf-group>
<lf-group id="mid-group">
  <h2>Unframed group</h2>
  <p id="mid-group-closing">Keeps its margin between siblings.</p>
</lf-group>
<p>Between the frames.</p>
<div>
  <p>Prose before the padded box.</p>
  <div id="padded" style="padding:12px;border:1px solid">
    <h2 id="padded-heading">Padded, undeclared</h2>
  </div>
</div>
<p>After the padded box.</p>
<p>Before.</p>
<section id="h2-led"><h2>Heading</h2><p>Body.</p></section>
<section id="h3-led"><h3>Subheading</h3><p>Body.</p></section>
<section id="eyebrow-led"><hgroup><p>Eyebrow</p><h2>Heading</h2></hgroup></section>
<div class="lf-callout" id="framed"><h2>Callout</h2><p>Body.</p></div>
<section id="prose-led"><p>Prose first.</p></section>
<section id="list-led"><ol><li>A list first.</li></ol></section>
<section id="flow"><section id="flow-led"><h2>In a flow</h2></section></section>`,
    ),
  );
  await openPage(page, served.url);

  await test.step("density gives prose its margins and leaves a component's own", async () => {
    const prose = await blockMargins(page, ["prose-heading", "prose-paragraph"]);
    expect(prose).toEqual({ "prose-heading": [48, 12], "prose-paragraph": [13, 13] });
    const component = await page.evaluate(() => ({
      margins: [...document.querySelectorAll(".component-line")].map(
        (node) => getComputedStyle(node).marginBlock,
      ),
      cells: [...document.querySelectorAll(".component-cell")].map(
        (node) => getComputedStyle(node).paddingBlock,
      ),
    }));
    expect(component.margins).toEqual(Array(6).fill("0px"));
    expect(component.cells).toEqual(["3px", "3px"]);
  });

  // A block's first child's margin collapses out through it, so the focus ring, margin
  // entry and landing Leaf places by the block's box stand at its text.
  await test.step("a column block's box starts at its first line", async () => {
    const items = await page.evaluate(
      (ids) =>
        Object.fromEntries(
          ids.map((id) => {
            const item = document.getElementById(id)!;
            let first = item.firstElementChild!;
            while (first.firstElementChild && !/^(h[1-6]|p)$/.test(first.localName))
              first = first.firstElementChild;
            const top = first.getBoundingClientRect().top;
            const above = item.previousElementSibling?.getBoundingClientRect();
            return [
              id,
              {
                band: top - item.getBoundingClientRect().top,
                gap: above ? top - above.bottom : NaN,
              },
            ];
          }),
        ),
      ["h2-led", "h3-led", "eyebrow-led", "prose-led", "list-led", "flow-led"],
    );
    for (const [led, { band }] of Object.entries(items)) expectNear(band, 0, 0.5, led);
    expectNear(items["h2-led"]!.gap, 48, 0.5);
    expectNear(items["h3-led"]!.gap, 32, 0.5);
    expectNear(items["eyebrow-led"]!.gap, 48, 0.5);
    // A callout's frame holds its heading's margin in, so it keeps its own.
    expectNear((await blockMargins(page, ["framed"]))["framed"]![0], 18, 0.5);
  });

  await test.step("a frame trims the margin at its edge through every wrapper", async () => {
    for (const group of ["propagated-group", "framed-group", "mid-group"])
      await expect(
        page.locator(`#${group} > .lf-group-controls > .lf-group-comment`),
      ).toBeAttached();
    const atStart = ["opening", "grid-heading", "contents-heading"];
    const atEnd = [
      "closing",
      "details-closing",
      "grid-details-closing",
      "group-closing",
      "framed-group-closing",
    ];
    const margins = await blockMargins(page, [
      ...atStart,
      ...atEnd,
      "middle-heading",
      "padded-heading",
      "mid-group-closing",
    ]);
    for (const id of atStart) expect.soft(margins[id]![0], id).toBe(0);
    for (const id of atEnd) expect.soft(margins[id]![1], id).toBe(0);
    expect(margins["middle-heading"]![0]).toBeGreaterThan(0);
    expect(margins["padded-heading"]![0]).toBeGreaterThan(0);
    expect(margins["mid-group-closing"]![1]).toBeGreaterThan(0);

    const trapped = await trappedMargins(page);
    const framed = [
      "frame",
      "grid-frame",
      "contents-frame",
      "details-frame",
      "group-frame",
      "framed-group",
    ];
    expect(trapped.filter((f) => framed.includes(f.id))).toEqual([]);
    expect(trapped).toContainEqual(
      expect.objectContaining({ id: "padded", child: "h2", frameDeclared: false }),
    );
    await page
      .locator("#padded")
      .evaluate((el) => el.style.setProperty("--lf-block-frame", "1"));
    expect((await trappedMargins(page)).filter((f) => f.id === "padded")).toEqual([]);
  });
});

// The root holds in the margin the browser gives a page's body, but its edge is the
// window's. A border makes it a frame.
test("the page edge is no frame", async ({ page, serve }) => {
  const served = await serve(
    leafPage("No Layout", "<p>Plain prose.</p>", { layout: null }),
  );
  await openPage(page, served.url);
  expect(
    await page.evaluate(() => getComputedStyle(document.body).marginTop),
    "the body lost the browser's margin, so this tests nothing",
  ).toBe("8px");
  expect(await trappedMargins(page)).toEqual([]);
  await page.evaluate(() => {
    document.documentElement.style.padding = "12px";
  });
  expect(await trappedMargins(page)).toEqual([]);
  await page.evaluate(() => {
    document.documentElement.style.border = "1px solid";
  });
  expect((await trappedMargins(page)).map((f) => f.at)).toEqual(["<html>", "<html>"]);
});

/** A row whose edge is its own frame's, trimmed or not, or one it stands at. */
function splitRow(display: string, frame: string): string {
  const name = `${display}-${frame}`;
  const row = `<div id="row-${name}" style="display:${display};grid-template-columns:1fr 1fr;
    gap:12px;padding:24px;--lf-block-frame:${frame === "propagated" ? "0" : frame}">
  <p id="left-${name}">Left.</p><p id="right-${name}">Right.</p>
</div>`;
  return `${frame === "propagated" ? `<div style="--lf-block-frame:1">${row}</div>` : row}
<p>Following text keeps the rows apart.</p>`;
}

test("a row at a frame's edge stops the trim that splits it by holding the edge", async ({
  page,
  serve,
}) => {
  const displays = ["flex", "grid"];
  const cases = displays.flatMap((display) =>
    ["1", "trim", "propagated"].map((frame) => [display, frame] as const),
  );
  const deliberate = displays.map(
    (
      display,
    ) => `<div id="deliberate-${display}" style="display:${display};grid-template-columns:1fr 1fr">
  <p style="margin-block-start:0">One deliberately higher item.</p>
  <p style="margin-block-start:13px">One lower item.</p>
</div>`,
  );
  const served = await serve(
    leafPage(
      "Split rows",
      `<h1>Rows</h1>${cases.map((row) => splitRow(...row)).join("")}
<div>${deliberate.join("")}<p>Following text keeps the rows away from the page frame's edges.</p></div>`,
    ),
  );
  await openPage(page, served.url);
  const split = async (id: string) =>
    (await evaluateProbe<{ id: string; edge: string }[]>(page, "splitEdges")).filter(
      (f) => f.id === id,
    );
  const tops = (name: string) =>
    page.evaluate(
      (name) =>
        ["left", "right"].map((side) =>
          Math.round(
            document.getElementById(`${side}-${name}`)!.getBoundingClientRect().top,
          ),
        ),
      name,
    );

  // An unframed row's own item margins are its author's choice.
  for (const display of displays)
    expect(await split(`deliberate-${display}`)).toEqual([]);

  for (const row of cases) {
    const name = row.join("-");
    await test.step(name, async () => {
      const [left, right] = await tops(name);
      expect(left).not.toBe(right);
      expect((await split(`row-${name}`)).map((f) => f.edge)).toContain("above");
      await page
        .locator(`#row-${name}`)
        .evaluate((el) => el.style.setProperty("--lf-holds-edge", "1"));
      const [heldLeft, heldRight] = await tops(name);
      expect(heldLeft).toBe(heldRight);
      expect(await split(`row-${name}`)).toEqual([]);
    });
  }
});

test("the panel's own chrome traps no margin", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  const { id } = await served.postEvent({
    kind: "comment",
    text: "Is this still so?",
    anchor: { element: "p0" },
    revision: 1,
  });
  await openPage(page, served.url);
  await openPanelThread(page, id);
  const inChrome = async () => (await trappedMargins(page)).filter((f) => f.chrome);
  // Planted first: a clean result means nothing unless the reading reaches the panel.
  // `!important`, since `@scope` proximity settles a tie an equal selector would lose.
  const trap = await page.addStyleTag({
    content: `.lf-floating-panel .lf-msg-body { padding-top: 8px !important }
.lf-floating-panel .lf-msg-body > :first-child { margin-block-start: 9px !important }`,
  });
  expect(await inChrome()).not.toHaveLength(0);
  await trap.evaluate((style) => (style as Element).remove());
  expect(await inChrome()).toEqual([]);
});

// A line note may be the framed pre's last child, and its bottom margin then belongs
// inside the code frame just as it does between lines.
test("a code frame trims the note on its last line", async ({ page, serve }) => {
  const served = await serve(CODE_PAGE.replace('at="2"', 'at="4"'));
  await openPage(page, served.url);
  expect(
    (await trappedMargins(page)).filter((f) => f.tag === "pre" && !f.chrome),
  ).toEqual([]);
});
