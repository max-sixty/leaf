/** Holding ⌥ arms the page: what the aim promises about the next press, where its mark
 *  stands and is drawn, and how it hands over to the draft's mark and to focus. */
import type { Page } from "playwright/test";
import { boxOf, cursorAt, openCaptureArea, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import {
  cielabApart,
  parseRgb,
  readMark,
  samplePng,
  SEEN_APART,
  tokenColor,
} from "../../harness/rings.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  expectDesignMode,
  panelSettled,
  rendered,
  resized,
  roundTrip,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  aimedId,
  COMMENT_BAR,
  draftMarkId,
  openCompactComment,
  openSource,
  regionPixels,
  releaseFocus,
  REPLAYED_PAGE,
} from "./helpers.ts";

test.use({ watchShifts: false });

const AIMED = "[data-lf-aimed]";
const DRAFT = `${COMMENT_BAR}-draft`;

/** Set the aim on `selector` at `position` with ⌥ held, and press there. */
async function aimAndPress(page: Page, selector: string): Promise<void> {
  await page.locator(selector).hover();
  await page.keyboard.down("Alt");
  await page.locator(selector).click();
  await page.keyboard.up("Alt");
}

test("an aim at a seam promises the element its press takes", async ({
  page,
  serve,
}) => {
  // A pointer record rounded to a whole pixel names another item within a pixel of a
  // seam, so the aim is put where the true point and its rounded twin name different
  // items. Firefox delivers every pointer event at a whole pixel, so there this holds
  // only that the outline and the press agree.
  await openSource(
    page,
    serve,
    leafPage(
      "aim seam",
      `
<h1 id="t">Aim seam</h1>
<div id="seam-stack">
  <p id="seam-upper">The item above the seam.</p>
  <p id="seam-lower">The item below the seam.</p>
</div>
`,
      {
        head: `<style>
  #seam-stack { position: fixed; top: 300.3px; left: 40px; width: 220px; }
  #seam-stack > p { margin: 0; height: 20px; }
</style>`,
      },
    ),
  );
  const items = ["seam-upper", "seam-lower"];
  const pressAt = async (x: number, y: number) => {
    await page.mouse.move(x, y);
    await page.keyboard.down("Alt");
    await expect(page.locator(AIMED)).toHaveCount(1);
    const promised = await aimedId(page);
    expect(items).toContain(promised);
    await page.mouse.click(x, y);
    await page.keyboard.up("Alt");
    await openCompactComment(page);
    expect(await draftMarkId(page)).toBe(promised);
  };

  await test.step("within a pixel of the seam", async () => {
    const seam = await page.evaluate(() => {
      const above = document.getElementById("seam-upper")!.getBoundingClientRect();
      const x = Math.round(above.left + above.width / 2) + 0.5;
      const at = (y: number) =>
        document.elementFromPoint(x, y)?.closest("[id]")?.id ?? null;
      let [low, high] = [above.top + 1, above.bottom + 10];
      for (let i = 0; i < 40; i += 1) {
        const middle = (low + high) / 2;
        if (at(middle) === "seam-upper") low = middle;
        else high = middle;
      }
      // Halfway between the seam and the half pixel rounding turns at, which puts the
      // point and its rounded twin on opposite sides of the seam.
      const y = (high + Math.floor(high) + 0.5) / 2;
      return { x, y, over: [at(y), at(Math.round(y))] };
    });
    expect(seam.over.toSorted(), "the fixture no longer straddles a seam").toEqual(
      items.toSorted(),
    );
    await pressAt(seam.x, seam.y);
    await page.keyboard.press("Escape");
    await expect(page.locator(COMMENT_BAR)).toBeHidden();
  });

  await test.step("on the shared edge", async () => {
    const above = await boxOf(page.locator("#seam-upper"));
    const below = await boxOf(page.locator("#seam-lower"));
    expect(Math.abs(below.y - above.y - above.height)).toBeLessThan(0.5);
    await pressAt(above.x + above.width / 2, above.y + above.height);
  });
});

test("the armed page promises only what a press would take", async ({
  page,
  serve,
}) => {
  await openSource(page, serve, LONG_PAGE);
  const aimed = page.locator(AIMED);
  const cursorAtPoint = ([x, y]: readonly [number, number]) => cursorAt(page, x, y);
  const onItem = async () => {
    const box = await boxOf(page.locator("#p2"));
    return [box.x + 20, box.y + box.height / 2] as const;
  };

  // First, since any earlier pointer move would leave the stale point on this paragraph.
  await test.step("a first press records its pointer before claiming it", async () => {
    await page.locator("#p2").evaluate((target) => {
      const box = target.getBoundingClientRect();
      const init = {
        bubbles: true,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
        altKey: true,
        isPrimary: true,
      };
      target.dispatchEvent(new PointerEvent("pointerdown", init));
      target.dispatchEvent(new MouseEvent("mousedown", init));
      target.dispatchEvent(new PointerEvent("pointerup", init));
      target.dispatchEvent(new MouseEvent("mouseup", init));
      target.dispatchEvent(new MouseEvent("click", { ...init, detail: 1 }));
    });
    await openCompactComment(page);
    expect(await draftMarkId(page)).toBe("p2");
    await page.keyboard.press("Escape");
    await expect(page.locator(COMMENT_BAR)).toBeHidden();
    await releaseFocus(page);
  });

  await test.step("the cursor says whether a press would take anything", async () => {
    const item = await onItem();
    // The start margin beside the column, where no element carries an id to take.
    const gap = [40, item[1]] as const;
    expect(await cursorAtPoint(item)).toBe("auto");
    await page.mouse.move(...item);
    await page.keyboard.down("Alt");
    await expect(aimed).toHaveId("p2");
    expect(await cursorAtPoint(item)).toBe("pointer");
    await page.mouse.move(...gap);
    await expect(aimed).toHaveCount(0);
    expect(await cursorAtPoint(gap)).toBe("auto");
    await page.mouse.move(...item);
    await expect(aimed).toHaveId("p2");
    await page.keyboard.up("Alt");
    await expect(aimed).toHaveCount(0);
    expect(await cursorAtPoint(item)).toBe("auto");
  });

  await test.step("a scroll under a held aim moves the promise", async () => {
    await page.mouse.move(600, 300);
    await page.keyboard.down("Alt");
    const first = await aimedId(page);
    expect(first).toBeTruthy();
    // Three whole paragraphs, so the pointer keeps its offset into the outlined one.
    await page.evaluate(() => {
      const top = (id: string) =>
        document.getElementById(id)!.getBoundingClientRect().top;
      document.scrollingElement!.scrollBy(0, 3 * (top("p3") - top("p2")));
    });
    await page.waitForFunction((before) => {
      const promised = document.querySelector("[data-lf-aimed]")?.closest("[id]")?.id;
      const at = document.elementFromPoint(600, 300)?.closest("[id]:not(.lf-ui)");
      return Boolean(promised) && promised === at?.id && promised !== before;
    }, first);
    await page.keyboard.up("Alt");
  });

  await test.step("a pointer leaving the window takes the promise with it", async () => {
    const item = await onItem();
    await page.mouse.move(...item);
    await page.keyboard.down("Alt");
    await expect(aimed).toHaveId("p2");
    const over = page.locator("[data-lf-over-item]");
    await expect(over).toHaveCount(1);
    await page.evaluate(
      ([x, y]) =>
        document.elementFromPoint(x, y)!.dispatchEvent(
          new PointerEvent("pointerout", {
            bubbles: true,
            composed: true,
            pointerType: "mouse",
            relatedTarget: null,
          }),
        ),
      item,
    );
    await expect(aimed).toHaveCount(0);
    await expect(over).toHaveCount(0);
    await page.keyboard.up("Alt");
  });

  // Last, since it leaves the panel open.
  await test.step("the chrome keeps its presses", async () => {
    await aimAndPress(page, ".lf-fp-icon");
    await panelSettled(page);
    await expect(page.locator(DRAFT)).toBeHidden();
  });
});

for (const design of [false, true]) {
  test(`nothing aims while Capture area takes the page (${design ? "design" : "content"})`, async ({
    page,
    serve,
  }) => {
    await openSource(page, serve, REPLAYED_PAGE);
    const heading = page.locator("#t");
    const aimed = page.locator(AIMED);
    if (design) {
      await page.keyboard.press("l");
      await expectDesignMode(page);
    }
    const surface = await openCaptureArea(page, design);
    await heading.hover();
    await expect(aimed).toHaveCount(0);
    await page.keyboard.down("Alt");
    await expect(aimed).toHaveCount(0);
    await page.keyboard.up("Alt");
    await page.keyboard.press("Escape");
    await expect(surface).toBeHidden();
    // Capture put away, each aims again.
    if (!design) await page.keyboard.down("Alt");
    await heading.hover({ position: { x: 8, y: 8 } });
    await expect(aimed).toHaveId("t");
  });
}

test("a key still reaches its control after an aimed press", async ({
  page,
  serve,
}) => {
  // The option scope works its toggle through click(), so a key sends a click with no
  // press behind it, which the aim must not take for its own.
  const served = await openSource(page, serve, REPLAYED_PAGE);
  await aimAndPress(page, "#t");
  await openCompactComment(page);
  await page.keyboard.press("Escape");
  await expect(page.locator(DRAFT)).toBeHidden();

  await page.locator("#opt-shim .lf-pick").focus();
  await sending(page, "the pick", () => page.keyboard.press(" "));
  await expect(page.locator("#approach lf-option[selected]")).toHaveCount(1);
  expect(
    (await served.readEvents()).flatMap((e) => ("verb" in e ? [e["verb"]] : [])),
  ).toEqual(["choose"]);
});

test("the aim still promises while a comment box is open", async ({ page, serve }) => {
  const served = await openSource(page, serve, REPLAYED_PAGE);
  await aimAndPress(page, "#t");
  await writeField(await openCompactComment(page), "words about the heading");

  // Two marks at once: where the draft stands, and where the next comment would land.
  await page.locator("#card-notes").hover();
  await page.keyboard.down("Alt");
  expect([await aimedId(page), await draftMarkId(page)]).toEqual(["card-notes", "t"]);
  await page.locator("#card-notes").click();
  await page.keyboard.up("Alt");
  const field = page.locator(`${DRAFT} leaf-text`);
  await expect(page.locator(COMMENT_BAR)).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "");
  expect([await aimedId(page), await draftMarkId(page)]).toEqual([null, "card-notes"]);
  await roundTrip(page);
  expect((await served.readEvents()).filter((e) => e["kind"] === "action")).toEqual([]);
});

test("a reload under a held aim rearms on the first move", async ({ page, serve }) => {
  await openSource(page, serve, REPLAYED_PAGE);
  const aimed = page.locator(AIMED);
  await page.locator("#t").hover();
  await page.keyboard.down("Alt");
  await expect(aimed).toHaveId("t");
  await page.reload();
  await waitUntilReady(page);
  await expect(aimed).toHaveCount(0);
  await page.locator("#t").hover();
  await expect(aimed).toHaveId("t");
  await page.keyboard.up("Alt");
});

test("a replay under a held aim repaints the promise", async ({ page, serve }) => {
  // Nothing moves the mouse after the arm: the page moves instead.
  const served = await openSource(page, serve, REPLAYED_PAGE);
  const card = await boxOf(page.locator("#card-importer"));
  const spot = [card.x + card.width - 8, card.y + 8] as const;
  await page.mouse.move(...spot);
  await page.keyboard.down("Alt");
  await expect(page.locator(AIMED)).toHaveId("card-importer");
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "work",
    verb: "move",
    detail: { unit: "card-importer", value: "col-done", rank: "1i" },
  });
  await told(page);
  await expect(page.locator("#col-done #card-importer")).toHaveCount(1);
  await page.waitForFunction(([x, y]) => {
    const promised =
      document.querySelector("[data-lf-aimed]")?.closest("[id]")?.id ?? null;
    const at = document.elementFromPoint(x, y)?.closest("[id]:not(.lf-ui)")?.id ?? null;
    return promised === at && promised !== "card-importer";
  }, spot);
  await page.keyboard.up("Alt");
});

const regionGap = (page: Page) =>
  page.evaluate(() =>
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--lf-focus-region-gap",
      ),
    ),
  );

test("target brackets and focus share the visible boundary", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "Target boundaries",
      `
<h1>Target boundaries</h1>
<table id="square"><tr><th>West</th><th>East</th></tr>
  <tr><td>16 jobs</td><td>8 jobs</td></tr></table>
<div id="rounded" class="authored-contour">Fallback procedure</div>
`,
      {
        head: `<style>
  #square { display:table; border-collapse:collapse; width:400px; }
  #square :is(th,td) { border:1px solid; }
  #rounded { border:1px solid; border-radius:12px; margin:12px; padding:12px; }
  .authored-contour { outline:1px dashed var(--lf-ink); }
  </style>`,
      },
    ),
    1100,
    900,
  );
  const region = await regionGap(page);
  for (const target of ["square", "rounded"]) {
    await test.step(target, async () => {
      const node = page.locator(`#${target}`);
      const expectBoundary = async (widths: readonly number[], brackets: boolean) => {
        const mark = await readMark(node);
        expect(mark).toMatchObject({ style: "solid", offset: region, brackets });
        expect(widths).toContain(mark!.width);
      };
      await node.hover({ position: { x: 10, y: 10 } });
      await page.keyboard.down("Alt");
      await expect(page.locator(AIMED)).toHaveId(target);
      await expectBoundary([1, 1.5], true);
      await page.mouse.down();
      await page.mouse.up();
      await page.keyboard.up("Alt");
      await openCompactComment(page);
      await expect(node).toHaveAttribute("data-lf-mark", /\bpending\b/);
      await expectBoundary([1, 1.5], true);
      await page.keyboard.press("Escape");
      await expect(node).toBeFocused();
      await expect(node).toHaveAttribute("data-lf-mark", /\bfocus\b/);
      // Focus alone is the box's focus ring rather than a mark, so an outline the page
      // gave the box outranks it.
      const authored = target === "rounded";
      if (authored) await expect(node).toHaveCSS("outline-style", "dashed");
      else await expectBoundary([2], false);
      await releaseFocus(page);
      await expect(node).not.toHaveAttribute("data-lf-mark", /.*/);
      if (authored) await expect(node).toHaveCSS("outline-style", "dashed");
    });
  }
});

test("the aim stands where its target's own marks do", async ({ page, serve }) => {
  await openSource(
    page,
    serve,
    leafPage(
      "Cramped targets",
      `<h1 id="h">Cramped targets</h1>
<p><label for="name">Name</label> <input id="name" type="text" value="Ada"></p>
<lf-group id="ship-q" label="When to ship?"><lf-options id="ship">
  <lf-option id="ship-monday">Ship Monday</lf-option>
  <lf-option id="ship-thursday">Ship Thursday</lf-option>
</lf-options></lf-group>`,
    ),
  );
  await test.step("a field's ring replaces its border", async () => {
    const field = page.locator("#name");
    await field.hover({ position: { x: 8, y: 6 } });
    await page.keyboard.down("Alt");
    await expect(page.locator(AIMED)).toHaveId("name");
    expect(await readMark(field)).toMatchObject({ style: "solid", offset: 0 });
    await page.keyboard.up("Alt");
  });

  await test.step("an option's aim and comment mark share a frame", async () => {
    const cell = page.locator("#ship-thursday");
    const frame = async () => {
      const mark = (await readMark(cell))!;
      return { box: await boxOf(cell), offset: mark.offset, width: mark.width };
    };
    await cell.hover({ position: { x: 300, y: 10 } });
    await page.keyboard.down("Alt");
    await expect(page.locator(AIMED)).toHaveId("ship-thursday");
    const aimed = await frame();
    expect(aimed.offset).toBe(0);
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await openCompactComment(page);
    await expect(cell).toHaveAttribute("data-lf-mark", /\bpending\b/);
    expect(await frame()).toEqual(aimed);
  });
});

test("focus projection follows modality and leaves private controls their ring", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "Focus paint ownership",
      "<h1>Focus paint ownership</h1><button>Unnamed control</button>" +
        '<button id="named">Named control</button><span id="component"></span>' +
        '<label id="pick-face"><input id="pick" type="checkbox">Keep this choice</label>' +
        '<section><lf-tabs id="views">' +
        '<lf-tab id="view-a" label="First">First panel</lf-tab>' +
        '<lf-tab id="view-b" label="Second">Second panel</lf-tab>' +
        '</lf-tabs></section><lf-pane id="pane" label="Findings">' +
        '<div id="pane-body" style="height:160px;overflow:auto">' +
        '<p style="height:400px">The pane scrolls.</p></div></lf-pane>',
    ),
  );
  await page.locator("#component").evaluate((host) => {
    host.attachShadow({ mode: "open" }).innerHTML = `<style>
      button:focus-visible { outline:var(--lf-focus-ring); outline-offset:3px; }
    </style><button id="private">Private control</button>`;
  });
  const projected = page.locator('[data-lf-mark~="focus"]');
  const noneProjected = async () => {
    await rendered(page);
    await expect(projected).toHaveCount(0);
  };
  const after = (selector: string) =>
    page.locator(selector).evaluate((node) => {
      const ring = getComputedStyle(node, "::after");
      return {
        content: ring.content,
        style: ring.outlineStyle,
        width: ring.outlineWidth,
      };
    });

  for (const name of ["Unnamed control", "Named control"]) {
    await test.step(name, async () => {
      const control = page.getByRole("button", { name, exact: true });
      const focusVisible = () =>
        control.evaluate((node) => node.matches(":focus-visible"));
      await control.click();
      await expect(control).toBeFocused();
      await noneProjected();
      expect(await focusVisible()).toBe(false);
      await page.keyboard.press("ArrowRight");
      await expect(control).toBeFocused();
      await rendered(page);
      // The key begins the cue where the browser's own `:focus-visible` does, as
      // Chromium's does and Firefox's doesn't after a click, and the mark follows.
      if (!(await focusVisible())) {
        await expect(projected).toHaveCount(0);
        return;
      }
      await expect(projected).toHaveCount(1);
      await expect(control).toHaveAttribute("data-lf-mark", /\bfocus\b/);
      expect(await readMark(control)).toMatchObject({
        style: "solid",
        width: 2,
        brackets: false,
      });
    });
  }

  await page.keyboard.press("Tab");
  const own = page.getByRole("button", { name: "Private control", exact: true });
  await expect(own).toBeFocused();
  await expect(own).toHaveCSS("outline-style", "solid");
  await expect(own).toHaveCSS("outline-width", "2px");
  await noneProjected();
  await expect(own).not.toHaveAttribute("data-lf-projected-mark", "");

  await page.keyboard.press("Tab");
  const choice = page.getByRole("checkbox", { name: "Keep this choice", exact: true });
  await expect(choice).toBeFocused();
  await expect(choice).toHaveCSS("outline-style", "none");
  await expect(page.locator("#pick-face")).toHaveCSS("outline-width", "2px");
  await expect(page.locator("#pick-face")).toHaveCSS("outline-style", "solid");
  await noneProjected();

  await page.keyboard.press("Tab");
  await expect(page.getByRole("tab", { name: "First", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#view-a")).toBeFocused();
  await expect(page.locator("#view-a")).toHaveCSS("outline-style", "none");
  await noneProjected();
  expect(await after("#views")).toEqual({
    content: '""',
    style: "solid",
    width: "2px",
  });

  await page.keyboard.press("Tab");
  await expect(page.locator("#pane-body")).toBeFocused();
  await expect(page.locator("#pane-body")).toHaveCSS("outline-style", "none");
  await noneProjected();
  expect((await after("#pane")).style).toBe("solid");
});

test("the aim shows over the widget's own paint", async ({ page, serve }) => {
  await openSource(
    page,
    serve,
    leafPage(
      "aim paint",
      `
<h1 id="t">Aim paint</h1>
<lf-group id="cards-decision" label="Which card?"><h2 id="cards-decision-h">Which card?</h2>
<lf-options id="cards">
  <lf-option id="card-plain" label="Plain"><strong>Plain</strong> The first card's argument.</lf-option>
  <lf-option id="card-star" label="Starred"><strong>Starred</strong> A border already the accent.</lf-option>
</lf-options></lf-group>
`,
    ),
  );
  const card = page.locator("#card-star");
  await card.hover();
  // The card answers the pointer with transitions, which a frame taken mid-glide would
  // bill to the arm. With the pointer held still, the difference is the promise alone.
  await page.waitForFunction(
    () =>
      document.getElementById("card-star")!.getAnimations({ subtree: true }).length ===
      0,
  );
  const box = await boxOf(card);
  const clip = {
    x: Math.floor(box.x),
    y: Math.floor(box.y),
    width: Math.floor(box.width),
    height: Math.floor(box.height),
  };
  const quiet = await regionPixels(page, clip);
  await page.keyboard.down("Alt");
  await expect(page.locator(AIMED)).toHaveId("card-star");
  const armed = await regionPixels(page, clip);
  await page.keyboard.up("Alt");
  const changed = armed.filter((pixel, at) =>
    pixel.some((channel, c) => Math.abs(channel - quiet[at]![c]!) >= 6),
  );
  expect(changed.length / armed.length).toBeGreaterThan(0.5);
});

test("the aim on a list item stands clear of its marker", async ({ page, serve }) => {
  // The browser draws the marker outside the item's box, so the aim reaches over it
  // rather than running between it and the words. In a box that scrolls, the aim stands
  // inside the item, and the marker outside the aim.
  await openSource(
    page,
    serve,
    leafPage(
      "List",
      `
<ul><li id="i">An item.</li><li><p id="p">A paragraph in an item.</p></li></ul>
<ol start="9"><li id="n">A numbered item.</li></ol>
<ol style="overflow: auto"><li id="scrolled">An item in a box that scrolls.</li></ol>
`,
    ),
  );
  const width = 48;
  const ink = parseRgb(await tokenColor(page, "--lf-mark-ink"));
  const inked = (pixel: readonly number[]) =>
    pixel.reduce((sum, channel, c) => sum + Math.abs(channel - ink[c]!), 0) < 60;
  for (const [target, over] of [
    ["i", true],
    ["p", true],
    ["n", true],
    ["scrolled", false],
  ] as const) {
    await test.step(`#${target}`, async () => {
      const item = page.locator(`#${target}`);
      await item.hover({ position: { x: 4, y: 4 } });
      const { x, y } = await boxOf(item);
      const clip = { x: x - width, y, width, height: 18 };
      const before = await regionPixels(page, clip);
      await page.keyboard.down("Alt");
      await expect(page.locator(AIMED)).toHaveId(target);
      const after = await regionPixels(page, clip);
      await page.keyboard.up("Alt");
      // The marker is the text's near-black before the aim; the band is the comment ink
      // the aim adds, so the colored edges of subpixel-smoothed text aren't band.
      const marker = before.flatMap((pixel, at) =>
        Math.max(...pixel) < 110 ? [at] : [],
      );
      const band = after.flatMap((pixel, at) =>
        inked(pixel) && !inked(before[at]!) ? [at % width] : [],
      );
      expect(marker.length).toBeGreaterThan(0);
      for (const at of marker) expect(Math.max(...after[at]!)).toBeLessThan(160);
      if (!over) return;
      expect(band.length).toBeGreaterThan(0);
      expect(Math.max(...band)).toBeLessThan(
        Math.min(...marker.map((at) => at % width)),
      );
    });
  }
});

test(
  "the aim on a row covers no other row, and stands clear of its words",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const words = "Words that run to the far end of a row and on to its next line. ";
    const rows = (name: string) =>
      `<ul class="${name}"><li>${words.repeat(3)}</li><li id="${name}">${words.repeat(3)}</li><li hidden>Filtered out.</li>${`<li>${words.repeat(3)}</li>`.repeat(2)}</ul>`;
    await openSource(
      page,
      serve,
      leafPage("Rows", ["padded", "flat", "bulleted", "paired"].map(rows).join("\n"), {
        head: `<style>
  ul { margin: 40px 20px; }
  ul:not(.bulleted) { list-style: none; padding: 0; }
  li { margin: 0; }
  li:not(.bulleted li) { border-bottom: 1px solid; }
  .padded li, .paired li { padding: 10px; }
  .flat li { padding: 10px 0; }
  .paired { display: grid; grid-template-columns: 1fr 1fr; column-gap: 24px; }
</style>`,
      }),
    );
    const region = await regionGap(page);
    // The band, and the pixel a box at a fraction of one rounds it to.
    const band = 3;
    const strip = 32;
    const inset = await page.evaluate(() =>
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--lf-list-inset"),
      ),
    );
    for (const [target, atStart, atEnd] of [
      ["padded", 0, 0],
      ["flat", region, region],
      ["bulleted", inset, region],
      ["paired", 0, 0],
    ] as const) {
      await test.step(`#${target}`, async () => {
        const row = page.locator(`#${target}`);
        await row.evaluate((el) =>
          el.scrollIntoView({ block: "center", behavior: "instant" }),
        );
        await row.hover({ position: { x: 20, y: 14 } });
        await rendered(page);
        const box = await boxOf(row);
        const [x, y] = [Math.round(box.x), Math.round(box.y)];
        const width = Math.round(box.x + box.width) - x;
        const height = Math.round(box.y + box.height) - y;
        const clip = {
          x: x - strip,
          y: y - strip,
          width: width + 2 * strip,
          height: height + 2 * strip,
        };
        // Down the row through a bracket's lips and its middle, and across its middle.
        const span = (length: number) => Array.from({ length }, (_, at) => at);
        const points = [
          ...[strip + 3, Math.floor(clip.width / 2)].flatMap((at) =>
            span(clip.height).map((down) => [at, down] as const),
          ),
          ...span(clip.width).map((at) => [at, Math.floor(clip.height / 2)] as const),
        ];
        const read = async () =>
          (await samplePng(page, await page.screenshot({ clip }), points)).pixels;
        const before = await read();
        await page.keyboard.down("Alt");
        await expect(page.locator(AIMED)).toHaveId(target);
        await rendered(page);
        const after = await read();
        await page.keyboard.up("Alt");
        await expect(page.locator(AIMED)).toHaveCount(0);
        // How far past the row on each side the aim draws.
        const reach = { top: 0, foot: 0, start: 0, end: 0 };
        points.forEach(([at, down], i) => {
          if (cielabApart(after[i]!, before[i]!) < SEEN_APART) return;
          reach.top = Math.max(reach.top, strip - down);
          reach.foot = Math.max(reach.foot, down - strip - height + 1);
          reach.start = Math.max(reach.start, strip - at);
          reach.end = Math.max(reach.end, at - strip - width + 1);
        });
        expect(reach.top).toBeLessThanOrEqual(band);
        expect(reach.foot).toBeLessThanOrEqual(band);
        expect(reach.start).toBeGreaterThan(atStart);
        expect(reach.start).toBeLessThanOrEqual(atStart + band);
        expect(reach.end).toBeGreaterThan(atEnd);
        expect(reach.end).toBeLessThanOrEqual(atEnd + band);
      });
    }
  },
);

test("a mark a clip would cut stands inside its box", async ({ page, serve }) => {
  await openSource(
    page,
    serve,
    leafPage(
      "Clipped marks",
      `
<div style="overflow-x: auto"><table id="flush"><tr><th>Kind</th><th>Where</th></tr>
  <tr><td>Region</td><td>Inside</td></tr></table></div>
<div style="overflow-x: auto"><p id="roomy" style="margin: 12px">A paragraph the
  scroller leaves room round.</p></div>
<div style="overflow-x: auto"><table id="wide" style="width: 2400px">
  <tr><th>A table wider than its scroller</th><th>Its end</th></tr></table></div>
<div style="overflow-x: auto"><table id="wide-roomy" style="width: 2400px; margin: 12px">
  <tr><th>A wide table the scroller leaves room round</th></tr></table></div>
<div style="overflow-x: auto"><p><a id="link" href="#flush">A link that opens a
  line</a> in a scroll area.</p></div>
<div data-scrollable="start"><p id="bounded">A paragraph opening a scrollable block.</p></div>
<figure data-scrollable="start"><p id="bounded-figure">A paragraph opening a bounded
  figure.</p></figure>
`,
    ),
  );
  await resized(page, 1100, 900);
  const region = await regionGap(page);
  const band = await page.evaluate(() =>
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--lf-focus-ring-w"),
    ),
  );
  /** Where the mark on `target` stands, and whether the box clipping it holds it whole. */
  const stands = (target: string) =>
    page.locator(`#${target}`).evaluate((box) => {
      const s = getComputedStyle(box);
      const offset = parseFloat(s.outlineOffset);
      const grow = offset + parseFloat(s.outlineWidth);
      const r = box.getBoundingClientRect();
      const c = box.closest("div, [data-scrollable]")!.getBoundingClientRect();
      const whole =
        r.left - grow >= c.left - 0.5 &&
        r.right + grow <= c.right + 0.5 &&
        r.top - grow >= c.top - 0.5 &&
        r.bottom + grow <= c.bottom + 0.5;
      return { offset, whole };
    });

  // A box the clip leaves room round keeps its kind's place, as a scrollable block's
  // paragraph does, since every scrollable block keeps a region mark's room inside its edges.
  for (const [target, inside] of [
    ["flush", true],
    ["roomy", false],
    ["wide", true],
    ["wide-roomy", false],
    ["bounded", false],
    ["bounded-figure", false],
  ] as const) {
    await test.step(`aim at #${target}`, async () => {
      const node = page.locator(`#${target}`);
      await node.hover({ position: { x: 10, y: 10 } });
      await page.keyboard.down("Alt");
      await expect(page.locator(AIMED)).toHaveId(target);
      const mark = await stands(target);
      const offset = inside ? -band : region;
      expect(mark.offset).toBe(offset);
      if (target.startsWith("wide")) {
        // Scrolled, the table's start stands past the scroller's edge, and only where it
        // stands in what scrolls says whether its marks have room.
        await node.evaluate((table) => {
          table.parentElement!.scrollLeft = 900;
        });
        await rendered(page);
        expect((await stands(target)).offset).toBe(offset);
      } else {
        expect(mark.whole).toBe(true);
      }
      await page.keyboard.up("Alt");
    });
  }

  await test.step("focus on a link opening a line", async () => {
    const link = page.locator("#link");
    await link.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(link).toHaveAttribute("data-lf-mark", /\bfocus\b/);
    expect(await stands("link")).toEqual({ offset: -band, whole: true });
  });
});
