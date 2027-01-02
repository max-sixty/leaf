/** Who takes the room beside the text column, on a screen and on paper: blocks that
 *  declare a width, the boxes that keep what they hold, and the chrome that takes none. */
import { expect, test } from "../../harness/fixtures.ts";
import { mediaPath, solidSvg } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  expectNear,
  heldFrames,
  marginsLaidOut,
  openPage,
  resized,
  rootOverflow,
  waitForRevision,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import {
  type Box,
  boxes,
  CELLS,
  DESKTOP,
  DIRECTIONS,
  PHONE,
  ringFocus,
  show,
  wideWidth,
} from "./helpers.ts";

test.use({ watchShifts: false });

function expectWithin(inner: Box, outer: Box, slack = 1): void {
  expect(inner.left).toBeGreaterThanOrEqual(outer.left - slack);
  expect(inner.right).toBeLessThanOrEqual(outer.right + slack);
}

test("authored blocks choose wide or available space", async ({ page, serve }) => {
  // A widget read as text keeps the prose measure when nested in a wider section, and
  // starts at the section's edge as the section's text does.
  const source = leafPage(
    "Authored block widths",
    `
<h1 id="title">Authored block widths</h1>
<p id="prose">Standard prose.</p>
<section id="wide" data-width="wide">
  <table id="table" data-width="available"><thead><tr><th>Case</th><th>Result</th></tr></thead>
    <tbody><tr><td>Native table</td><td>Uses its authored allocation.</td></tr></tbody></table>
  <p id="nested-prose">Prose within wide evidence.</p>
  <lf-group id="case" label="Which case?">
    <lf-options id="options"><lf-option id="option">One</lf-option></lf-options>
  </lf-group>
</section>
`,
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await resized(page, 1726, 900);
  const wide = page.locator("#wide");
  await expect(wide).toHaveAttribute("data-lf-space", "wide");
  await expect(page.locator("table#table")).toHaveAttribute(
    "data-lf-space",
    "available",
  );
  await expect(page.locator("#options")).not.toHaveAttribute("data-lf-space");
  const at = await boxes(page, ["prose", "wide", "table", "nested-prose", "options"]);
  expect(at.wide.width).toBeGreaterThan(at.prose.width);
  expectNear(at.table.width, at.wide.width, 1);
  expectNear(at.wide.left, at.prose.left, 1);
  for (const id of ["nested-prose", "options"] as const) {
    expectNear(at[id].width, at.prose.width, 1);
    expectNear(at[id].left, at.wide.left, 1);
  }
  expect(await rootOverflow(page)).toBe(0);

  await served.publish(
    2,
    source.replace(' data-width="wide"', ""),
    "remove an authored width",
  );
  await waitForRevision(page, 2);
  await expect(wide).not.toHaveAttribute("data-lf-space", "wide");
  await resized(page, 540, 720);
  expect((await wide.boundingBox())!.width).toBeLessThan(540);
  expect(await rootOverflow(page)).toBe(0);
});

test(
  "code blocks and tables take their content's width up to wide",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    // A block in the column or a flow starts at the prose's edge and grows to fit its
    // longest line, a listing's long note aside, or its columns, and stops at wide. A
    // block in a plain `div`, or in a flow a `div` holds, keeps its box.
    const line = (chars: number) =>
      `value = compute(${"x".repeat(chars)}`.slice(0, chars);
    const row = (cells: number) =>
      `<tr>${Array.from({ length: cells }, (_, i) => `<td>measured-value-${String(i).padStart(2, "0")}</td>`).join("")}</tr>`;
    await show(
      page,
      serve,
      leafPage(
        "Code block and table widths",
        `
<h1 id="title">Code block and table widths</h1>
<p id="prose">Standard prose.</p>
<section id="blocks">
  <pre id="short"><code>${line(40)}</code></pre>
  <pre id="medium"><code>${line(100)}</code></pre>
  <pre id="long"><code>${line(140)}</code></pre>
  <figure id="figure"><pre id="figured"><code>${line(140)}</code></pre>
    <figcaption id="caption">A caption under the block.</figcaption></figure>
  <div><pre id="held"><code>${line(140)}</code></pre></div>
</section>
<section id="listings">
  <lf-code id="short-listing" lines="8,90"><pre>${line(40)}
${line(30)}</pre>
    <lf-note at="8">${"A note says more than its line does. ".repeat(9)}</lf-note>
    <lf-note at="50">${"A caption for the lines left out. ".repeat(9)}</lf-note></lf-code>
  <lf-code id="medium-listing"><pre>${line(95)}</pre></lf-code>
  <lf-code id="long-listing"><pre>${line(140)}</pre></lf-code>
</section>
<section id="tables">
  <table id="short-table">${row(2)}</table>
  <table id="long-table">${row(12)}</table>
</section>
<div id="wrapper"><section><table id="wrapped-table">
  <caption>Route distances, with the numeric columns aligned on the right</caption>
  ${row(2)}</table></section></div>
`,
      ),
      DESKTOP,
    );
    const short = ["short", "short-listing", "short-table"] as const;
    const medium = ["medium", "medium-listing"] as const;
    const long = ["long", "figured", "long-listing", "long-table"] as const;
    const at = await boxes(page, [
      ...(["prose", "blocks", "figure", "listings", "tables"] as const),
      ...(["caption", "held", "wrapper", "wrapped-table"] as const),
      ...short,
      ...medium,
      ...long,
    ]);
    const wide = await wideWidth(page);
    for (const id of short) expectNear(at[id].width, at.prose.width, 1);
    for (const id of medium) {
      expect(at[id].width).toBeGreaterThan(at.prose.width + 50);
      expect(at[id].width).toBeLessThan(wide - 25);
    }
    for (const id of long) expectNear(at[id].width, wide, 1);
    expect(at.long.height, "the longest line wraps").toBeGreaterThan(at.medium.height);
    // Each flow reaches round its block, so a comment's card beside the flow stands
    // clear of it.
    for (const [flow, block] of [
      ["blocks", "long"],
      ["figure", "figured"],
      ["listings", "long-listing"],
      ["tables", "long-table"],
    ] as const) {
      expect(at[flow].right).toBeGreaterThanOrEqual(at[block].right - 1);
    }
    expectNear(at.caption.width, at.prose.width, 1);
    expectNear(at.held.width, at.prose.width, 1);
    expectNear(at["wrapped-table"].width, at.wrapper.width, 1);
    for (const id of [...short, ...medium, ...long, "held"] as const) {
      expectNear(at[id].left, at.prose.left, 1);
    }
    expect(await rootOverflow(page)).toBe(0);

    // A listing turned to scroll takes the room rather than less than its lines had.
    await page.locator("#long-listing .lf-code-source").click();
    await page.keyboard.press("w");
    await expect(page.locator("#long-listing .lf-code-line")).toHaveCSS(
      "white-space",
      "pre",
    );
    expectNear((await page.locator("#long-listing").boundingBox())!.width, wide, 1);
  },
);

test("a board's minimum keeps to the room the column can grant", async ({
  page,
  serve,
}) => {
  const board = (count: number) =>
    `<lf-board id="board-${count}">${Array.from(
      { length: count },
      (_, i) => `<lf-column id="col-${count}-${i}" label="Column ${i}"></lf-column>`,
    ).join("")}</lf-board>`;
  await show(
    page,
    serve,
    leafPage(
      "Boards in the column",
      '<h1>Boards in the column</h1><section id="boards"><h2>Boards</h2>' +
        '<div id="wide" data-width="wide">Wide evidence.</div>' +
        '<div id="room" data-width="available">Available evidence.</div>' +
        `${board(4)}${board(5)}${board(6)}</section>`,
    ),
  );
  for (const width of [540, 840, 1040, 1440]) {
    await test.step(`${width}px`, async () => {
      await resized(page, width, 900);
      const at = await boxes(page, ["room", "wide", "board-4", "board-5", "board-6"]);
      for (const id of ["wide", "board-4", "board-5", "board-6"] as const) {
        expectWithin(at[id], at.room);
      }
      expect(await rootOverflow(page)).toBe(0);
      if (width === 540) {
        // A board too narrow to share between columns stacks them.
        for (const id of ["board-4", "board-5"]) {
          expect(
            await page
              .locator(`#${id}`)
              .evaluate((node) => node.scrollWidth - node.clientWidth),
          ).toBe(0);
        }
      } else if (width === 1440) {
        expectNear(at.wide.width, await wideWidth(page), 1);
        expect(at.room.width).toBeGreaterThan(at.wide.width);
      }
    });
  }
});

for (const direction of DIRECTIONS) {
  test(
    `a breakout grows only from a holder that spans the column (${direction})`,
    { tag: direction === "rtl" ? ["@firefox", "@webkit"] : [] },
    async ({ page, serve }) => {
      await show(
        page,
        serve,
        leafPage(
          "Native exhibit tracks",
          '<h1>Evidence</h1><p id="prose">Reading measure.</p>' +
            '<section><p id="beside">Beside the breakouts.</p>' +
            '<div id="wide" data-width="wide">Wide</div>' +
            '<div id="available" data-width="available">Available</div></section>' +
            '<div id="holder" style="margin-inline-start:40px"><div id="nested" data-width="available">Contained</div></div>' +
            '<div id="grid" style="display:grid;grid-template-columns:1fr 1fr;gap:16px">' +
            '<p>Sibling</p><div id="cell" data-width="wide">In its track</div></div>',
          { head: `<style>main {direction:${direction}}</style>` },
        ),
      );
      for (const [width, gutter] of [
        [1440, 24],
        [390, 16],
      ] as const) {
        await resized(page, width, 900);
        const at = await boxes(page, [
          ...(["prose", "wide", "available", "holder", "nested"] as const),
          ...(["grid", "cell"] as const),
        ]);
        expectNear(at.available.width, width - 2 * gutter, 1);
        expect(at.wide.width).toBeGreaterThanOrEqual(at.prose.width);
        expectNear(at.nested.left, at.holder.left, 1);
        expectNear(at.nested.right, at.holder.right, 1);
        expectNear(at.cell.width, (at.grid.width - 16) / 2, 1);
        expect(await rootOverflow(page)).toBe(0);
      }
      // Firefox can count a breakout moved by a relative offset at its place in flow
      // once a ring restyles its holder, leaving the page wider than the window.
      await resized(page, DESKTOP.width, DESKTOP.height);
      await ringFocus(page, "beside");
      expect(await rootOverflow(page)).toBe(0);
    },
  );
}

test(
  "a column stated in font units gives every breakout the same room",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    // The Layout resolves the units on the column (tokens.css, `--lf-col`), not in
    // each block's own font.
    await show(
      page,
      serve,
      leafPage(
        "Font units",
        "<p>Reading measure.</p>" +
          '<div id="plain" data-width="available">Plain</div>' +
          '<div id="small" data-width="available" style="font: 10px monospace">Small</div>' +
          '<div id="large" data-width="available" style="font-size: 24px">Large</div>',
        { head: "<style>:root { --lf-col: 50ch; --lf-col-pad: 2em; }</style>" },
      ),
      { width: 1600, height: 900 },
    );
    const { plain, small, large } = await boxes(page, ["plain", "small", "large"]);
    for (const block of [small, large]) {
      expectNear(block.left, plain.left, 1);
      expectNear(block.right, plain.right, 1);
    }
    expect(await rootOverflow(page)).toBe(0);
  },
);

for (const layout of ["column", "workspace"] as const) {
  for (const [at, selector] of [
    ["the root", ":root"],
    ["a main round the Layout", "main"],
    ["the Layout's own box", ".box"],
  ] as const) {
    test(`a ${layout} in a tab keeps its text to the measure set on ${at}`, async ({
      page,
      serve,
    }) => {
      const words = "Words that run on past the measure. ".repeat(20);
      await show(
        page,
        serve,
        leafPage(
          "Measure",
          '<h1>Measure</h1><lf-tabs id="views"><lf-tab id="one" label="One">' +
            `<div class="layout-${layout} box"><div><p id="words">${words}</p></div></div>` +
            '</lf-tab><lf-tab id="two" label="Two"><p>Two</p></lf-tab></lf-tabs>',
          {
            head: `<style>${selector} { --lf-measure: 200px; }</style>`,
            layout: null,
          },
        ),
        DESKTOP,
      );
      const { words: text } = await boxes(page, ["words"]);
      expectNear(text.right - text.left, 200, 1);
    });
  }
}

test("a breakout a revision inserts deeper lands before it paints", async ({
  page,
  serve,
}) => {
  // It keeps to its list item from the first paint that shows it, since it is read in
  // the microtask its insertion queues. Unread, it would grow out of the column as one
  // in the page's flow does.
  await show(
    page,
    serve,
    leafPage(
      "Indented holders",
      "<h1>Holders</h1><p>A paragraph at the measure.</p>" +
        '<ul><li>One<ol><li>Two<ul><li id="nested">Three' +
        '<table id="nested-narrow" data-width="available"><tr><th>Plan</th><td>60</td></tr></table>' +
        "</li></ul></li></ol></li></ul>",
    ),
    DESKTOP,
  );
  await marginsLaidOut(page);
  const before = (await boxes(page, ["nested-narrow"]))["nested-narrow"];
  const at = await heldFrames(page, () =>
    page.evaluate(async () => {
      // The next rendering update, read in a ResizeObserver made after the runtime's:
      // after its frame callbacks, layout and the runtime's own observers, and before
      // it paints.
      const update = () =>
        new Promise<void>((resolve) => {
          const sentinel = document.createElement("div");
          sentinel.style.cssText = "position: fixed; width: 1px; height: 1px";
          document.body.append(sentinel);
          const observer = new ResizeObserver(() => {
            observer.disconnect();
            sentinel.remove();
            resolve();
          });
          observer.observe(sentinel);
        });
      // Frame callbacks are held, so after one update and a task none the runtime
      // asked for before the change is left to run in the update that lays it out.
      await update();
      await new Promise((resolve) => setTimeout(resolve));
      // As a revision replaces a passage: the list holding the holder, anew, with one
      // more list inside.
      const list = document.getElementById("nested")!.closest("main > ul")!;
      const copy = list.cloneNode(true) as Element;
      copy
        .querySelector("#nested")!
        .insertAdjacentHTML(
          "beforeend",
          '<ul><li id="late">Four' +
            '<div id="late-wide" data-lf-space="wide">Wide.</div>' +
            '<table id="late-narrow" data-lf-space="available"><tr><th>Plan</th>' +
            "<td>60</td></tr></table></li></ul>",
        );
      list.replaceWith(copy);
      await update();
      const edges = (id: string) => {
        const { left, right } = document.getElementById(id)!.getBoundingClientRect();
        return { left, right };
      };
      const item = edges("late");
      const style = getComputedStyle(document.getElementById("late")!);
      return {
        moved: edges("late-narrow"),
        wide: edges("late-wide"),
        holder: {
          left: item.left + parseFloat(style.paddingLeft),
          right: item.right - parseFloat(style.paddingRight),
        },
      };
    }),
  );
  expect(at.moved.left, "the new list is deeper").toBeGreaterThan(before.left + 20);
  expectNear(at.wide.left, at.holder.left, 1);
  expectNear(at.wide.right, at.holder.right, 1);
});

test("a sample fills the room its authored width takes", async ({ page, serve }) => {
  // A sample is a box with a stated width, which negative margins alone would move
  // rather than widen, so each wide sample is measured against a plain block given the
  // same width. One in a list item inside a wide section takes the item's width, not
  // the section's surplus as well.
  await show(
    page,
    serve,
    leafPage(
      "Sample widths",
      `
<h1 id="title">Sample widths</h1>
<p id="prose">Standard prose.</p>
<div id="block-wide" data-width="wide">A wide block.</div>
<lf-sample id="sample-wide" data-width="wide"><p>A wide sample.</p></lf-sample>
<div id="block-available" data-width="available">An available block.</div>
<lf-sample id="sample-available" data-width="available"><p>An available sample.</p></lf-sample>
<lf-sample id="sample-plain"><p>A plain sample.</p></lf-sample>
<section data-width="wide"><ul><li id="item">
  <p>A list item inside wide evidence.</p>
  <lf-sample id="sample-nested"><p>A sample in that item.</p></lf-sample>
</li></ul></section>
`,
    ),
    DESKTOP,
  );
  const at = await boxes(page, [
    ...(["prose", "block-wide", "sample-wide", "block-available"] as const),
    ...(["sample-available", "sample-plain", "item", "sample-nested"] as const),
  ]);
  expect(at["block-wide"].width).toBeGreaterThan(at.prose.width + 100);
  expect(at["block-available"].width).toBeGreaterThan(at["block-wide"].width);
  for (const width of ["wide", "available"] as const) {
    for (const edge of ["left", "right"] as const) {
      expectNear(at[`sample-${width}`][edge], at[`block-${width}`][edge], 1);
    }
  }
  expectNear(at["sample-plain"].width, at.prose.width, 1);
  expectNear(at["sample-nested"].width, at.item.width, 1);
  expect(await rootOverflow(page)).toBe(0);
});

test("a widget that declares a width takes the room on screen, and the sheet on paper", async ({
  page,
  serve,
}) => {
  // The board takes all the room and the diff the shared width from the prose's edge.
  // The code block, which declares nothing, keeps the column.
  await show(
    page,
    serve,
    leafPage(
      "room",
      `
<h1 id="t">Release</h1>
<p id="prose">The board is as wide as its columns are; this sentence is not.</p>
<lf-board id="sprint">
  <lf-column id="col-todo" label="Todo">
    <lf-card id="card-heater" label="Heated perch"><strong>Heated perch</strong> Wire the south feeder.</lf-card>
  </lf-column>
  <lf-column id="col-doing" label="Doing">
    <lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>
  </lf-column>
  <lf-column id="col-review" label="Review"></lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
<lf-diff id="wide-patch"><pre>
diff --git a/feeders/mount.py b/feeders/mount.py
--- a/feeders/mount.py
+++ b/feeders/mount.py
@@ -1,2 +1,2 @@
 def bracket():
-    return "plastic"
+    return "steel"
</pre></lf-diff>
<lf-code id="patch"><pre><code class="language-python">
def bracket():
    return "steel"
</code></pre></lf-code>
`,
    ),
  );
  const read = async () => ({
    ...(await boxes(page, ["t", "prose", "sprint", "wide-patch", "patch"])),
    room: await page.locator("body").evaluate((body) => {
      const { left, right } = body.getBoundingClientRect();
      const style = getComputedStyle(body);
      const start =
        left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
      const end =
        right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
      return { left: start, right: end, width: end - start };
    }),
  });

  await test.step("a sheet is the column, and its words keep their measure", async () => {
    const screen = await read();
    expect(screen.sprint.width).toBeGreaterThan(screen.prose.width + 1);
    await page.emulateMedia({ media: "print" });
    const sheet = await read();
    expectNear(sheet.sprint.left, sheet.prose.left, 1);
    expectNear(sheet.sprint.right, sheet.room.right - 24, 1);
    expectNear(sheet.prose.width, screen.prose.width, 1);
    await page.emulateMedia({ media: "screen" });
  });

  await test.step("on screen each exhibit grows and the column stays put", async () => {
    const at = await read();
    // The room is the body's box; a breakout stops at the shell's 24px gutter.
    expectNear(at.sprint.left, at.room.left + 24, 1);
    expectNear(at.sprint.right, at.room.right - 24, 1);
    expectNear(at["wide-patch"].left, at.t.left, 1);
    expect(at["wide-patch"].width).toBeGreaterThan(at.t.width);
    expect(at["wide-patch"].width).toBeLessThan(at.room.width);
    expectNear(at.patch.width, at.t.width, 1);
    expectNear(at.prose.width, at.t.width, 1);
    expect(await rootOverflow(page)).toBe(0);
  });

  await test.step("a window under the column's width has no room to take", async () => {
    await resized(page, 700, 900);
    const at = await read();
    expect(at.t.width).toBeLessThan(720);
    for (const exhibit of [at.sprint, at["wide-patch"]]) {
      expectNear(exhibit.left, at.t.left, 1);
      expectNear(exhibit.width, at.t.width, 1);
    }
    expect(await rootOverflow(page)).toBe(0);
  });
});

test(
  "a small exhibit stays in the column, and its question's ring and bar stay by it",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    // A pair of screenshots takes as much of the room as it draws in: none past the
    // column where both fit there, then the room after the prose, then the room before
    // it. The question holding it, the fold in the question and the question's ring and
    // bar reach as far and no further. A pair drawn one above the other takes the room of
    // one, and one of two widths, which never stacks, the room of both.
    const files: Record<string, string> = {};
    const shot = (id: string, width: number, height: number, other = width) => {
      const [before, after] = [
        [width, "#d2dceb"] as const,
        [other, "#ebd7cd"] as const,
      ].map(([across, color]) => {
        const svg = solidSvg(across, height, color);
        files[mediaPath(svg)] = svg;
        return mediaPath(svg);
      });
      return `<lf-shot id="${id}" alt="The list" before="${before}" after="${after}"></lf-shot>`;
    };
    const question = (id: string, held: string) =>
      `<lf-group id="${id}"><h2>Which ${id}?</h2><details open id="${id}-fold">
<summary>Pictures</summary>${held}</details>
<lf-options id="${id}-pick"><lf-option id="${id}-a" label="One">One</lf-option></lf-options></lf-group>`;
    const served = await serve(
      leafPage(
        "Exhibit widths",
        `<h1 id="title">Exhibit widths</h1>
${question("small", shot("small-pair", 236, 262))}
${question("medium", shot("medium-pair", 430, 300))}
${question("strip", shot("strip-pair", 900, 90))}
${question("large", shot("large-pair", 1440, 900))}
${question("uneven", shot("uneven-pair", 800, 90, 500))}
${question("graph", '<lf-diagram id="drawing"><pre>graph LR\n A[Start] --> B[End]</pre></lf-diagram>')}`,
      ),
      { files },
    );
    await resized(page, 1720, 974);
    await openPage(page, served.url);
    const bar = (id: string) => page.locator(`.lf-question-bar[data-lf-for="${id}"]`);
    const kinds = ["small", "medium", "strip", "large", "uneven", "graph"] as const;
    const exhibit = (kind: string) => (kind === "graph" ? "drawing" : `${kind}-pair`);
    const read = async () => {
      const at = await boxes(page, [
        "title",
        ...kinds,
        ...kinds.map((kind) => `${kind}-fold`),
        ...kinds.map(exhibit),
      ]);
      return at as Record<string, Box>;
    };
    const encloses = async () => {
      const at = await read();
      for (const kind of kinds) {
        const pair = at[exhibit(kind)]!;
        for (const flow of [at[kind]!, at[`${kind}-fold`]!]) {
          expectNear(flow.left, Math.min(at.title!.left, pair.left), 1);
          expectNear(flow.right, Math.max(at.title!.right, pair.right), 1);
        }
      }
      return at;
    };
    const width = async (id: string) => (await page.locator(id).boundingBox())!.width;
    await expect.poll(() => width("#large")).toBe(1672);

    const at = await encloses();
    const { left, right } = at.title!;
    for (const kind of ["small", "graph"]) {
      expectNear(at[exhibit(kind)]!.left, left, 1);
      expectNear(at[exhibit(kind)]!.right, right, 1);
    }
    for (const kind of ["medium", "strip"]) {
      expectNear(at[exhibit(kind)]!.left, left, 1);
      expect(at[exhibit(kind)]!.right).toBeGreaterThan(right + 100);
      expect(at[exhibit(kind)]!.right).toBeLessThan(1500);
    }
    expectNear(at["large-pair"]!.left, 24, 1);
    expectNear(at["large-pair"]!.right, 1720 - 24, 1);
    expect(await rootOverflow(page)).toBe(0);
    await expect
      .poll(async () => (await bar("small").boundingBox())!.x)
      .toBeGreaterThan(left - 24);

    // The window's own change of width moves the room and no small pair's size.
    await resized(page, 1260, 974);
    await expect.poll(() => width("#large")).toBe(1212);
    const narrower = await encloses();
    expectNear(narrower["medium-pair"]!.width, at["medium-pair"]!.width, 1);
    await expect
      .poll(async () => (await bar("small").boundingBox())!.x)
      .toBeGreaterThan(narrower.title!.left - 24);

    // The wider of the uneven pair takes half the room.
    const half = await page.locator("#uneven-pair .lf-shotframe").first().boundingBox();
    expect(half!.width).toBeGreaterThan(580);

    // Folded away, the pair reaches nowhere.
    await page.locator("#large-fold > summary").click();
    await expect.poll(() => width("#large")).toBe(narrower.title!.width);
  },
);

test("a tag no package of Leaf's ships takes the room its declaration asks for", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Available package surface",
      '<h1>Available package surface</h1><p id="prose">Reading measure.</p>' +
        '<lf-roomy id="roomy"><section id="one">One</section><section id="two">Two</section></lf-roomy>' +
        '<div id="available" data-width="available">Available</div>',
      {
        head: "<style>lf-roomy { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }</style>",
      },
    ),
    {
      files: {
        "page/registry.json": JSON.stringify({
          "lf-roomy": {
            description: "A project package's compound review surface.",
            attributes: { properties: {}, required: ["id"] },
            content: "markup",
            space: "available",
            example: '<lf-roomy id="roomy"><section>One</section></lf-roomy>',
          },
        }),
      },
    },
  );
  await openPage(page, served.url);
  await resized(page, 1762, 900);
  const at = await boxes(page, ["prose", "roomy", "one", "two", "available"]);
  expectNear(at.available.width, 1762 - 2 * 24, 1);
  expectNear(at.roomy.left, at.available.left, 1);
  expectNear(at.roomy.width, at.available.width, 1);
  expectNear(at.one.width, (at.roomy.width - 24) / 2, 1);
  expectNear(at.two.width, at.one.width, 1);
  expect(await rootOverflow(page)).toBe(0);
});

// An authored block and a package's default, a diff here, share the one cap. A workspace
// states none, so there both fill their pane.
for (const [holder, stated] of [
  ["a column", null],
  ["a column whose page states --lf-wide", 900],
  ["a workspace pane", null],
] as const) {
  test(`a diff and a wide block stand at the evidence width of ${holder}`, async ({
    page,
    serve,
  }) => {
    const pane = holder === "a workspace pane";
    const long =
      '    return format!("{}: {}", self.bracket_name(), self.material); // '.padEnd(
        200,
        "x",
      );
    const blocks = `<div id="named" data-width="wide">Named wide.</div>
<lf-diff id="patch"><pre>
diff --git a/feeders/mount.py b/feeders/mount.py
--- a/feeders/mount.py
+++ b/feeders/mount.py
@@ -1201,2 +1201,2 @@
 def bracket():
-    return "plastic"
+${long}
</pre></lf-diff>
<div id="plain">No width named.</div>
<div id="available" data-width="available">Available.</div>`;
    await show(
      page,
      serve,
      leafPage(
        "Evidence width",
        pane
          ? `<lf-pane id="pane" label="Evidence"><div>${blocks}</div></lf-pane>`
          : blocks,
        {
          ...(pane ? { layout: "workspace" as const } : {}),
          ...(stated
            ? { head: `<style>:root { --lf-wide: ${stated}px; }</style>` }
            : {}),
        },
      ),
      { width: 1726, height: 900 },
    );
    const patch = page.locator("#patch");
    await expect(patch).toHaveAttribute("data-lf-rendered", "");
    const read = () => boxes(page, ["named", "patch", "plain", "available"]);
    const at = await read();
    const cap = pane ? at.plain.width : (stated ?? (await wideWidth(page)));
    if (pane) {
      expectNear(at.available.width, at.plain.width, 1);
      expect(cap).toBeGreaterThan(1280);
    } else {
      // The room past the prose's start edge is wider, so the cap is what holds them.
      expect(at.available.right - at.plain.left).toBeGreaterThan(cap);
    }
    for (const block of [at.named, at.patch]) {
      expectNear(block.width, cap, 1);
      expectNear(block.left, at.plain.left, 1);
    }
    const hidden = () =>
      patch
        .locator("code.lf-text-scroller")
        .first()
        .evaluate((text) => text.scrollWidth - text.clientWidth);
    if (!pane) expect(await hidden()).toBeGreaterThan(0);
    expect(await rootOverflow(page)).toBe(0);

    await resized(page, 540, 720);
    const narrow = await read();
    expectNear(narrow.named.width, narrow.plain.width, 1);
    expect(narrow.plain.width).toBeLessThan(540);
    expect(await hidden()).toBeGreaterThan(0);
    expect(await rootOverflow(page)).toBe(0);
  });
}

test("a question or callout widens only as its own place and frame allow", async ({
  page,
  serve,
}) => {
  const table = (id: string, width = "wide") =>
    `<table id="${id}-t" data-width="${width}"><tr>${"<td>p95 latency</td>".repeat(12)}</tr></table>`;
  const question = (id: string, held: string) =>
    `<lf-group id="${id}" label="Ship it?"><h3>Ship it?</h3>${held}` +
    `<lf-options id="${id}-o"><lf-option id="${id}-yes">Yes</lf-option></lf-options></lf-group>`;
  const callout = (id: string, attrs = "") =>
    `<aside class="lf-callout" id="${id}"${attrs}>${table(id)}</aside>`;
  await show(
    page,
    serve,
    leafPage(
      "Holders",
      '<p id="prose">Prose.</p>' +
        callout("granted", ' data-width="wide"') +
        callout("contained") +
        '<lf-group id="raise" label="Raise the limit?"><lf-options id="list">' +
        `<lf-option id="list-a">Leave it</lf-option><lf-option id="list-b">Raise it ${table("list")}</lf-option>` +
        "</lf-options></lf-group>" +
        `<ol><li>${question("listed", table("listed"))}</li></ol>` +
        `<div style="display: grid; grid-template-columns: 350px 1fr">${question("tracked", table("tracked"))}<p>Beside.</p></div>` +
        `<div id="wrapper" data-width="wide">${question("wrapped", table("wrapped", "available"))}</div>` +
        '<div id="available" data-width="available">Room.</div>' +
        '<div id="pulled" style="margin-inline: -150px">Pulled words.<div data-width="available">Room.</div></div>' +
        '<div><span id="spilled" style="margin-left: -150px">Spilled words.<div data-width="wide">Room.</div></span></div>',
    ),
    { width: 1726, height: 900 },
  );
  const at = await boxes(page, [
    ...(["prose", "granted", "contained", "list", "listed", "listed-t"] as const),
    ...(["tracked", "wrapper", "wrapped", "available", "pulled", "spilled"] as const),
  ]);
  const wide = await wideWidth(page);
  expect(wide).toBeGreaterThan(at.prose.width);
  expectNear(at.granted.width, wide, 1);
  const spans = (inner: Box, outer: Box) => {
    expectNear(inner.left, outer.left, 1);
    expectNear(inner.right, outer.right, 1);
  };
  spans(at.contained, at.prose);
  spans(at.list, at.prose);
  spans(at.listed, at["listed-t"]);
  expect(at.listed.width).toBeLessThan(at.prose.width);
  expectNear(at.tracked.width, 350, 1);
  expectNear(at.wrapper.width, wide, 1);
  spans(at.wrapped, at.wrapper);
  // Negative margins leave the prose without leaving the room beside it.
  for (const box of [at.pulled, at.spilled]) {
    expect(box.left).toBeLessThan(at.prose.left);
    expectWithin(box, at.available);
  }
});

test("a callout keeps to the measure again once a revision takes its table", async ({
  page,
  serve,
}) => {
  const table = `<table data-width="available"><tr>${"<td>p95 latency</td>".repeat(12)}</tr></table>`;
  const source = leafPage(
    "Callouts in a wide region",
    '<p>Prose.</p><section id="region" data-width="wide">' +
      `<section class="lf-callout" id="held"><p>Holds a table.</p>${table}</section>` +
      '<section class="lf-callout" id="plain"><p>Holds prose.</p></section></section>',
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await resized(page, 1726, 900);
  const widths = async () => {
    const at = await boxes(page, ["held", "plain"]);
    return { held: at.held.width, plain: at.plain.width };
  };
  const before = await widths();
  expect(before.held).toBeGreaterThan(before.plain + 1);

  await served.publish(2, source.replace(table, ""), "drop the table");
  await waitForRevision(page, 2);
  await expect.poll(async () => (await widths()).held).toBe(before.plain);
});

test("a board of many columns keeps to its workspace cell", async ({ page, serve }) => {
  const columns = Array.from(
    { length: 6 },
    (_, n) => `<lf-column id="c${n}" label="C${n}"></lf-column>`,
  ).join("");
  await show(
    page,
    serve,
    leafPage(
      "Workspace cells",
      `<div id="cells"><div id="cell"><lf-board id="six">${columns}</lf-board></div><div>Beside.</div></div>`,
      {
        layout: "workspace",
        head: "<style>#cells { display: grid; grid-template-columns: 290px 1fr; }</style>",
      },
    ),
    { width: 1726, height: 900 },
  );
  const { cell, six } = await boxes(page, ["cell", "six"]);
  expectNear(cell.width, 290, 1);
  expectNear(six.width, cell.width, 1);
});

test("the document holds no room for the chrome on screen or paper", async ({
  page,
  serve,
}) => {
  await show(page, serve, LONG_PAGE);
  // What stands above the page's first block and what is left under its last, beside
  // the floating panel's footprint at the window's foot.
  const read = () =>
    page.evaluate(() => {
      const { scrollTop, scrollHeight } = document.scrollingElement!;
      const box = document.querySelector("main")!.getBoundingClientRect();
      const row = document.querySelector(".lf-fp-row")!.getBoundingClientRect();
      return {
        head: box.top + scrollTop,
        foot: scrollHeight - (box.bottom + scrollTop),
        panel: row.height ? innerHeight - row.top : 0,
      };
    });
  for (const width of [DESKTOP.width, PHONE.width]) {
    await resized(page, width, 844);
    const room = await read();
    expect(room.panel).toBeGreaterThan(0);
    expect(Math.max(room.head, room.foot)).toBeLessThanOrEqual(1);
  }
  await page.emulateMedia({ media: "print" });
  const printed = await read();
  expect(Math.max(printed.head, printed.foot)).toBeLessThanOrEqual(1);
});

test("a wide widget keeps its margins and its entry lands on it", async ({
  page,
  serve,
}) => {
  // The rail claims no room, so a board grows into both margins at every width. The
  // change above the board keeps the rail, and the one inside it stands on the board as
  // a pin. What stops the boards' growth changes with the window, so read several.
  await show(
    page,
    serve,
    leafPage(
      "rail band",
      `
<h1 id="t">Release</h1>
<lf-suggestion id="sug-copy">
  <lf-old><p id="old-line">Refill every feeder each morning.</p></lf-old>
  <lf-new><p>Refill a feeder when its camera shows it half-empty.</p></lf-new>
</lf-suggestion>
<lf-board id="plan">
  <lf-column id="r1" label="Todo"><lf-card id="rk1" label="One">    <strong>One</strong> <lf-suggestion id="sug-card">
      <lf-old><p>By hand.</p></lf-old>
      <lf-new><p>On the timer.</p></lf-new>
    </lf-suggestion></lf-card></lf-column>
  <lf-column id="r2" label="Doing"></lf-column>
  <lf-column id="r3" label="Done"></lf-column>
</lf-board>
<p id="gap" style="margin-block: 600px">Prose far enough below the changes that no row
reaches this part of the page.</p>
<lf-board id="later">
  <lf-column id="l1" label="Todo"><lf-card id="lk1" label="Two"><strong>Two</strong></lf-card></lf-column>
  <lf-column id="l2" label="Done"></lf-column>
</lf-board>
`,
    ),
  );
  for (const width of [1000, 1200, 1400, 1600]) {
    await test.step(`${width}px`, async () => {
      await resized(page, width, 900);
      await marginsLaidOut(page);
      const at = await boxes(page, ["t", "plan", "later"]);
      const rows = await page
        .locator('[data-lf-margin-for="sug-copy"], [data-lf-margin-for="sug-card"]')
        .evaluateAll((nodes) =>
          nodes.map((node) => {
            const box = node.getBoundingClientRect();
            const hit = document.elementFromPoint(
              (box.left + box.right) / 2,
              (box.top + box.bottom) / 2,
            );
            const { lfMarginFor, lfPlace } = (node as HTMLElement).dataset;
            return {
              box: box.toJSON() as DOMRect,
              place: `${lfMarginFor}: ${lfPlace}`,
              pressable: node.contains(hit),
            };
          }),
        );
      expect(rows.map((row) => row.place).sort()).toEqual([
        "sug-card: pin",
        "sug-copy: rail",
      ]);
      expect(rows.every((row) => row.pressable)).toBe(true);
      const pin = rows.find((row) => row.place === "sug-card: pin")!.box;
      expect(pin.left).toBeGreaterThan(at.plan.left);
      expect(pin.right).toBeLessThanOrEqual(at.plan.right + 1);
      const pageRight = await page
        .locator("body")
        .evaluate(
          (body) =>
            body.getBoundingClientRect().right -
            parseFloat(getComputedStyle(body).paddingRight),
        );
      for (const board of [at.plan, at.later]) {
        expect(board.left).toBeLessThan(at.t.left - 1);
        expect(board.right).toBeGreaterThan(at.t.right + 1);
        expect(board.right).toBeLessThanOrEqual(pageRight + 1);
      }
      expect(await rootOverflow(page)).toBe(0);
    });
  }
});

const SMALL_FLOW = (id: string) => `<lf-diagram id="${id}"><pre>
graph LR
  A[request] --> B[queue]
  B --> C[worker]
</pre></lf-diagram>`;

test("a wide widget stays inside a box that frames it", async ({ page, serve }) => {
  // Only the column and the sections, articles and disclosures in its flow hand their
  // room on (layouts.css), so a box that paints keeps what it holds whatever draws it.
  // A plain section paints nothing, and a board in one takes the room.
  await show(
    page,
    serve,
    leafPage(
      "framed",
      `
<h1 id="t">Framed</h1>
<section>
  <lf-board id="in-section">
    <lf-column id="s1" label="Todo"><lf-card id="sk1" label="One"><strong>One</strong></lf-card></lf-column>
    <lf-column id="s2" label="Done"></lf-column>
  </lf-board>
</section>
<lf-sample id="quoted" label="a board">
  <lf-board id="in-sample">
    <lf-column id="q1" label="Todo"><lf-card id="qk1" label="One"><strong>One</strong></lf-card></lf-column>
    <lf-column id="q2" label="Done"></lf-column>
  </lf-board>
</lf-sample>
<lf-group id="pick-decision" label="Should the option include evidence?"><h2 id="pick-decision-h">Should the option include evidence?</h2>
<lf-options id="pick">
  <lf-option id="opt-a" label="With evidence"><strong>With evidence</strong> ${SMALL_FLOW("in-option")}
  </lf-option>
  <lf-option id="opt-b" label="Without"><strong>Without</strong></lf-option>
</lf-options></lf-group>
<lf-group id="row-pick-decision" label="Where should the cable run?"><h2 id="row-pick-decision-h">Where should the cable run?</h2>
<lf-options id="row-pick">
  <lf-option id="row-a">Along the fence line
    <lf-diagram id="in-row"><pre>
graph LR
  A[house] --> B[shed]
  B --> C[feeder]
  C --> D[bath]
  D --> E[gate]
  E --> F[pole]
  F --> G[box]
</pre></lf-diagram>
  </lf-option>
  <lf-option id="row-b">Under the lawn in a trench</lf-option>
</lf-options></lf-group>
<lf-board id="evidence">
  <lf-column id="e1" label="Todo"><lf-card id="ek1" label="With evidence"><strong>With evidence</strong> ${SMALL_FLOW("in-board-card")}
  </lf-card></lf-column>
  <lf-column id="e2" label="Done"></lf-column>
</lf-board>
<div class="cells" id="nums">
  <section id="me1">
    <dl><dt>p95, with the path it measures</dt><dd><strong>410ms</strong></dd></dl>
    ${SMALL_FLOW("in-metric")}
  </section>
</div>
<section id="plan">
  <div class="nested-frame"><strong>Rebuild the feeders</strong>
    <div id="t-inner" class="nested-frame"><strong>Fit the baffles</strong>
      ${SMALL_FLOW("in-task")}
    </div>
  </div>
</section>
<lf-code id="walk" highlight="2"><pre><code class="language-python">
def bracket(temp):
    if temp &lt; 0:
        return "steel"
    return "cedar"
</code></pre>
  <lf-note id="line-note" at="2">Freezing is the only threshold that matters.
    ${SMALL_FLOW("in-note")}
  </lf-note>
</lf-code>
<div id="own-box" style="border: 1px solid #999; padding: 10px; --lf-block-frame: 1">
  ${SMALL_FLOW("in-own-box")}
</div>
`,
      {
        head: `${CELLS}<style>.nested-frame > .nested-frame { --lf-block-frame: 1; border-inline-start: 1px solid var(--lf-rule); padding-inline-start: 1rem; }</style>`,
      },
    ),
    { width: 1280, height: 900 },
  );
  const at = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((node) => node.getBoundingClientRect().toJSON() as Box);
  expect((await at("#in-section")).width).toBeGreaterThan((await at("#t")).width + 1);
  for (const [held, frame] of [
    ["#in-sample", "#quoted"],
    ["#in-option", "#opt-a"],
    ["#in-row", "#row-a"],
    ["#in-board-card", "#ek1"],
    ["#in-metric", "#me1"],
    ["#in-task", "#t-inner"],
    ["#in-note", "lf-code .lf-code-source lf-note"],
    ["#in-own-box", "#own-box"],
  ] as const) {
    await test.step(`${held} in ${frame}`, async () => {
      expectWithin(await at(held), await at(frame));
    });
  }
  // The group clips to its own cells, so neither the row nor its pick may outgrow it.
  const group = await at("#row-pick");
  for (const part of ["#row-a", "#row-a .lf-pick"]) {
    expect((await at(part)).right).toBeLessThanOrEqual(group.right + 1);
  }
});

const WIDE_LINE = `+${"wide ".repeat(60)}`;
for (const { id, tag, source } of [
  {
    id: "light",
    tag: "lf-diagram",
    source: `sankey-beta
  POST /api/event {kind: "action", widget: "lf-board", detail: {unit: "card-heater"}},Board,1
`,
  },
  {
    id: "shadow",
    tag: "lf-diff",
    // A patch naming one file twice, with a line wider than the column.
    source:
      `diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-x\n${WIDE_LINE}\n`.repeat(
        2,
      ),
  },
]) {
  test(`a widget that failed soft claims no room (${id})`, async ({ page, serve }) => {
    // What stands there is the message and the source the widget choked on, which is
    // prose. A shadow widget shows its failure in its stage, where page layout can't
    // look.
    await show(
      page,
      serve,
      leafPage(
        "failed soft",
        `<h1 id="t">Refused</h1>\n<${tag} id="bad"><pre>\n${source}</pre></${tag}>`,
      ),
    );
    await consumeBrowserErrors(page, `<${tag} id="bad"> failed: `);
    await resized(page, 1600, 900);
    await expect(page.locator("#bad pre").filter({ visible: true })).toBeVisible();
    const read = await page.locator("#bad").evaluate((bad) => {
      const root = bad.shadowRoot ?? bad;
      const pre = root.querySelector("pre")!;
      pre.style.whiteSpace = "pre";
      const longest = pre.scrollWidth;
      pre.style.removeProperty("white-space");
      return {
        longest,
        message: root.querySelector(".lf-error")!.getBoundingClientRect().width,
        widget: bad.getBoundingClientRect().width,
      };
    });
    const column = (await boxes(page, ["t"])).t.width;
    expect(read.longest, "the source could widen the box").toBeGreaterThan(column);
    expect(read.message).toBeLessThanOrEqual(column + 1);
    expect(read.widget).toBeLessThanOrEqual(column + 1);
  });
}

test("a scroller reclassifies when an ancestor changes its style", async ({
  page,
  serve,
}) => {
  await show(
    page,
    serve,
    leafPage(
      "Inherited scrollport",
      '<div id="parent" style="--flow:auto">' +
        '<div id="box" class="lf-scroll" ' +
        'style="width:200px;overflow-x:var(--flow);white-space:nowrap">' +
        '<span style="display:inline-block;width:600px">Wide content</span></div></div>',
    ),
  );
  const box = page.locator("#box");
  await expect(box).toHaveAttribute("data-lf-scroll-direction", "ltr");
  await expect(box).toHaveAttribute("data-lf-more-after", "");
  await box.evaluate((node) => {
    const parent = node.parentElement!;
    parent.style.direction = "rtl";
    parent.style.setProperty("--flow", "hidden");
    (node.firstElementChild as HTMLElement).style.width = "650px";
  });
  await expect(box).not.toHaveAttribute("data-lf-scroll-direction", "ltr");
  await expect(box).not.toHaveAttribute("data-lf-more-after", "");
});

test(
  "available media blocks align to prose while they fit right, and elastic blocks stay full width",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const files: Record<string, string> = {};
    const imgFile = (w: number, h: number, color: string) => {
      const svg = solidSvg(w, h, color);
      files[mediaPath(svg)] = svg;
      return mediaPath(svg);
    };
    const photo820 = imgFile(820, 276, "#d2dceb");
    const retina1640 = imgFile(1640, 552, "#ebd7cd");
    const drawing = (id: string, width: number, attrs = "") =>
      `<svg id="${id}" class="lf-drawing" width="${width}" height="276" viewBox="0 0 ${width} 276" role="img" aria-label="${id}"${attrs}><rect class="box" x="1" y="1" width="${width - 2}" height="274" rx="6"/></svg>`;
    const served = await serve(
      leafPage(
        "Natural media widths",
        `
<h1 id="title">Natural media widths</h1>
<p id="prose">Prose at the reading measure.</p>
<div id="room" data-width="available">Full available room.</div>
<lf-group id="q-draw" label="Check the 820px drawing">
  <h2>Check the 820px drawing</h2>
  <figure id="fig-820" data-width="available">
    <div class="lf-scroll">${drawing("svg-820", 820)}</div>
    <figcaption id="cap-820">Caption aligned with prose when 820px fits to the right.</figcaption>
  </figure>
  <lf-options id="q-draw-opts"><lf-option id="q-draw-ok">Looks good</lf-option></lf-options>
</lf-group>
<figure id="fig-600" data-width="available">
  ${drawing("svg-600", 600)}
  <figcaption id="cap-600">Narrower than the column.</figcaption>
</figure>
<figure id="fig-1200" data-width="available">
  <div class="lf-scroll">${drawing("svg-1200", 1200)}</div>
  <figcaption id="cap-1200">Borrows only the left margin it needs when wider than right room.</figcaption>
</figure>
<figure id="fig-1400" data-width="available">
  <div class="lf-scroll">${drawing("svg-1400", 1400)}</div>
</figure>
<figure id="fig-vb-880" data-width="available" style="margin-block: 2rem">
  <div class="lf-scroll"><svg id="svg-vb-880" class="lf-drawing" viewBox="0 0 880 282" role="img" aria-label="viewBox-only drawing"><rect class="box" x="1" y="1" width="878" height="280" rx="6"/></svg></div>
  <figcaption id="cap-vb-880">viewBox-only drawing aligns with prose at its coordinate width.</figcaption>
</figure>
<svg id="bare-svg-vb-840" class="lf-drawing" viewBox="0 0 840 270" role="img" aria-label="Bare viewBox-only drawing" data-width="available"><rect class="box" x="1" y="1" width="838" height="268" rx="6"/></svg>
<div id="scroll-820" class="lf-scroll" data-width="available">${drawing("svg-scroll-820", 820)}</div>
<figure id="fig-retina" data-width="available">
  <a href="${retina1640}"><picture><source srcset="${retina1640}"><img id="img-retina" src="${retina1640}" width="820" height="276" alt="2x Retina capture"></picture></a>
  <figcaption id="cap-retina">Picture wrapper with source element.</figcaption>
</figure>
<img id="bare-img" src="${photo820}" width="820" height="276" alt="Bare 820px capture" data-width="available">
<figure id="fig-override-inline" data-width="available" style="--lf-natural-width: 900px">
  ${drawing("svg-override-inline", 820)}
</figure>
<figure id="fig-override-css" data-width="available">
  ${drawing("svg-override-css", 820)}
</figure>
<figure id="fig-fluid" data-width="available">
  <svg id="svg-fluid" class="lf-drawing" width="100%" viewBox="0 0 820 276" role="img" aria-label="Fluid SVG"><rect class="box" x="1" y="1" width="818" height="274" rx="6"/></svg>
</figure>
<figure id="fig-scripted" data-width="available">
  <svg id="svg-scripted" class="lf-drawing" role="img" aria-label="Script-sized chart"><rect class="box" x="1" y="1" width="100" height="100" rx="6"/></svg>
</figure>
<script>
  const fig = document.getElementById("fig-scripted");
  const svg = document.getElementById("svg-scripted");
  const fit = () => {
    const w = String(Math.round(fig.clientWidth));
    if (svg.getAttribute("width") !== w) svg.setAttribute("width", w);
  };
  new ResizeObserver(fit).observe(fig);
  fit();
</script>
`,
        {
          head: "<style>#fig-override-css { --lf-natural-width: 900px; }</style>",
        },
      ),
      { files },
    );
    await openPage(page, served.url);

    const ids = [
      ...(["prose", "room", "q-draw", "fig-820", "cap-820"] as const),
      ...(["fig-600", "cap-600", "fig-1200", "cap-1200", "fig-1400"] as const),
      ...(["fig-vb-880", "cap-vb-880", "bare-svg-vb-840", "scroll-820"] as const),
      ...(["fig-retina", "cap-retina", "bare-img"] as const),
      ...([
        "fig-override-inline",
        "fig-override-css",
        "fig-fluid",
        "fig-scripted",
      ] as const),
    ];

    // Starting at 390px also verifies `#fig-scripted` grows back after narrowing.
    for (const width of [390, 1440, 1920]) {
      await test.step(`${width}px`, async () => {
        await resized(page, width, 900);
        const at = await boxes(page, ids);
        const proseLeft = at.prose.left;
        const proseWidth = at.prose.width;
        const roomLeft = at.room.left;
        const roomRight = at.room.right;
        const roomWidth = at.room.width;
        const rightRoom = roomRight - proseLeft;

        // Expected box for a natural width `nw` under `layouts.css` breakout rules.
        const expected = (nw: number) => {
          const w = Math.max(proseWidth, Math.min(nw, roomWidth));
          const left = proseLeft + Math.min(0, rightRoom - w);
          return { width: w, left };
        };

        for (const [id, nw] of [
          ["fig-600", 600],
          ["fig-820", 820],
          ["fig-1200", 1200],
          ["fig-1400", 1400],
          ["fig-vb-880", 880],
          ["bare-svg-vb-840", 840],
          ["scroll-820", 820],
          ["fig-retina", 820],
          ["bare-img", 820],
          ["fig-override-inline", 900],
          ["fig-override-css", 900],
        ] as const) {
          const want = expected(nw);
          expectNear(at[id].width, want.width, 1.5, `${id}.width`);
          expectNear(at[id].left, want.left, 1.5, `${id}.left`);
        }

        // Bare SVG and img keep their intrinsic aspect ratio (not 150px contain fallback).
        if (width >= 1440) {
          expectNear(at["bare-svg-vb-840"].height, 270, 1.5, "bare-svg-vb-840.height");
          expectNear(at["bare-img"].height, 276, 1.5, "bare-img.height");
        }

        // Captions line up with their figure's start edge and stay within prose measure.
        for (const [fig, cap] of [
          ["fig-600", "cap-600"],
          ["fig-820", "cap-820"],
          ["fig-1200", "cap-1200"],
          ["fig-vb-880", "cap-vb-880"],
          ["fig-retina", "cap-retina"],
        ] as const) {
          expectNear(at[cap].left, at[fig].left, 1.5, `${cap}.left`);
          expect(at[cap].width, `${cap}.width`).toBeLessThanOrEqual(proseWidth + 1.5);
        }

        // Enclosing flow only grows to its 820px figure, not to the window edge.
        await expect
          .poll(async () => (await page.locator("#q-draw").boundingBox())!.width)
          .toBeCloseTo(expected(820).width, 0);

        // Elastic blocks (percentage-width SVG and script-sized chart) stay full available width.
        for (const id of ["fig-fluid", "fig-scripted"] as const) {
          expectNear(at[id].left, roomLeft, 1.5, `${id}.left`);
          expectNear(at[id].width, roomWidth, 1.5, `${id}.width`);
        }

        expect(await rootOverflow(page)).toBe(0);
      });
    }
    await expect(page.locator("#fig-vb-880")).toHaveCSS("margin-block-start", "32px");
  },
);
