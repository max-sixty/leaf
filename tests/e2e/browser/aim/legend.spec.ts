/** Paint over what the page shows: Design mode's legend, its names and tags, a mode's
 *  chips and saved ink, each standing on what it names as the page moves under it. */
import type { Locator, Page } from "playwright/test";
import type * as LayoutPasses from "../../../../dev/in_page/layout_passes.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { regionsSideBySide } from "../../harness/pages.ts";
import { readMark } from "../../harness/rings.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  expectDesignMode,
  expectNear,
  openPage,
  panelSettled,
  paneScrollBehavior,
  rendered,
  resized,
  scrollSettled,
} from "../../harness/waits.ts";
import {
  assertFollowsInEveryFrame,
  FOLLOWER_MARK,
  SUBJECT_MARK,
} from "../margin/helpers.ts";
import { rep } from "../widgets/helpers.ts";
import {
  enterDesignMode,
  legendFor,
  legendStands,
  openSource,
  releaseFocus,
  renderAim,
  SELECT_HINT,
} from "./helpers.ts";
import { boxOf } from "../../harness/actions.ts";
import { takeWrites } from "../../harness/watches.ts";

test.use({ watchShifts: false });

const layoutPasses = inPage<typeof LayoutPasses>("dev/in_page/layout_passes.js");

const INSPECT = ".lf-inspect-tag";
const tagOf = (page: Page, id: string) => legendFor(page, id).locator(".lf-legend-tag");

test("the legend tracks a height-only page reflow", async ({ page, serve }) => {
  // A block with no id growing above a target moves the target without changing its size
  // or mutating the page, so only the body's own size says so. A broad authored div rule
  // must not take the legend's host.
  await openSource(
    page,
    serve,
    LONG_PAGE.replace(
      "</head>",
      "<style>html { overflow-anchor: none; } div { position: relative; }</style></head>",
    ),
  );
  const target = page.locator("#p30");
  await target.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await enterDesignMode(page);
  const box = legendFor(page, "p30");
  await expect(box).toBeVisible();
  await expect(page.locator(".lf-legend")).toHaveCSS("position", "static");
  const read = async () => {
    const [at, named] = [await boxOf(box), await boxOf(target)];
    expect(Math.abs(at.x - named.x + 1)).toBeLessThan(2);
    expect(Math.abs(at.y - named.y + 1)).toBeLessThan(2);
    return named.y;
  };
  const before = await read();
  await target.evaluate(async (node) => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    const driver = document.createElement("div");
    driver.style.height = "0px";
    node.before(driver);
    await frame();
    await driver.animate([{ height: "0px" }, { height: "160px" }], {
      duration: 220,
      easing: "linear",
      fill: "forwards",
    }).finished;
    await frame();
  });
  await rendered(page);
  expect((await read()) - before).toBeGreaterThan(140);
});

/** The design name stands on the aim's top-left corner, touching the outer edge of the
 *  outline `target` draws it as. */
async function expectNameOnAim(page: Page, target: Locator): Promise<void> {
  const mark = (await readMark(target))!;
  const [named, name] = [await boxOf(target), await boxOf(page.locator(INSPECT))];
  const edge = named.y - mark.offset - mark.width;
  expect(Math.abs(name.y + name.height - edge)).toBeLessThan(1);
  expect(Math.abs(name.x - named.x)).toBeLessThan(4);
}

test("the legend follows the page it is a reading of", async ({ page, serve }) => {
  await openSource(page, serve, LONG_PAGE);
  await page.keyboard.press("l");
  await page.waitForFunction(legendStands);
  await page.evaluate(() => {
    document.scrollingElement!.scrollTop = 1200;
  });
  const target = page.locator("#p20");
  await expect(target).toBeInViewport();
  await expect(legendFor(page, "p20")).toBeVisible();
  await page.waitForFunction(legendStands);
  await target.hover();
  await expect(page.locator(INSPECT)).toHaveText("paragraph · p20");
  await expect(page.locator("[data-lf-aimed]")).toHaveId("p20");
  await expectNameOnAim(page, target);
  // Versions opens by key over the page and, as a launcher, keeps Design mode standing.
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+V");
  await panelSettled(page, true, "versions");
  await expectDesignMode(page);
  await page.waitForFunction(legendStands);
  // The aim was refreshed with the legend, so one plain read is the settled answer.
  await expect(page.locator("[data-lf-aimed]")).toHaveId("p20");
  await expectNameOnAim(page, target);
});

test("the legend reads no style in a closed tab", async ({ page, serve }) => {
  // Chromium answers a style read inside a closed tab by styling everything the tab
  // holds, which on a page of long documents could take seconds.
  await openSource(
    page,
    serve,
    leafPage(
      "Tabs",
      '<lf-tabs id="views"><lf-tab id="one" label="One">' +
        '<p id="open-words">Words in the open tab.</p></lf-tab>' +
        '<lf-tab id="two" label="Two"><p id="closed-words" ' +
        'style="border-radius: 6px">Words in the closed tab.</p></lf-tab></lf-tabs>',
    ),
  );
  await page.evaluate(() => {
    const read = window.getComputedStyle;
    const closed: string[] = [];
    Object.assign(window, {
      closedStyles: closed,
      getComputedStyle(element: Element, ...rest: [string?]) {
        if (element.parentElement?.closest("lf-tab[hidden]"))
          closed.push(element.localName);
        return read.call(window, element, ...rest);
      },
    });
  });
  await page.keyboard.press("l");
  await expect(legendFor(page, "open-words")).toBeVisible();
  expect(
    await page.evaluate(() => Reflect.get(window, "closedStyles") as string[]),
  ).toEqual([]);
  // The keyboard still opens the tab, whose boxes then take their corners.
  await page.getByRole("tab", { name: "Two", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#closed-words")).toBeVisible();
  await expect(legendFor(page, "closed-words")).toHaveCSS("border-radius", "6px");
});

/** The pairs of the legend's drawn tags that stand over each other by more than `slack`. */
const overlappingTags = (page: Page, slack: number) =>
  page.evaluate((by) => {
    const tags = [...document.querySelectorAll(".lf-legend-tag")]
      .filter((tag) => tag.checkVisibility())
      .map((tag) => ({
        words: tag.textContent,
        at: tag.getBoundingClientRect(),
      }));
    return tags.flatMap((one, i) =>
      tags
        .slice(i + 1)
        .filter(
          ({ at }) =>
            one.at.left < at.right - by &&
            at.left < one.at.right - by &&
            one.at.top < at.bottom - by &&
            at.top < one.at.bottom - by,
        )
        .map((other) => [one.words, other.words]),
    );
  }, slack);

test("two names at one corner step apart", async ({ page, serve }) => {
  // The paragraph's margin collapses out of the section, so both share a corner.
  await openSource(
    page,
    serve,
    leafPage(
      "corner",
      '<h1 id="t">Corner</h1><section id="wrap">' +
        `<p id="inner">The section's first block starts at its corner.</p></section>`,
    ),
  );
  await page.keyboard.press("l");
  await expect(tagOf(page, "wrap")).toBeVisible();
  await expect(tagOf(page, "inner")).toBeVisible();
  expect(await overlappingTags(page, 1)).toEqual([]);
});

test("the legend follows a size nothing else reports", async ({ page, serve }) => {
  // The rule changes no markup, and the pane keeps the body's size, so only the block's
  // own size says that the paragraph under it has moved up beneath its name.
  await openSource(
    page,
    serve,
    leafPage(
      "size",
      '<h1 id="t">Size</h1>' +
        '<div style="height: 300px; overflow: auto; padding-top: 60px">' +
        '<div id="block"></div><p id="under" style="margin: 0">Under it.</p></div>',
    ).replace("</head>", "<style>#block { height: 100px; }</style></head>"),
  );
  await enterDesignMode(page);
  await expect(tagOf(page, "block")).toBeVisible();
  await expect(tagOf(page, "under")).toBeVisible();
  await page.evaluate(() => {
    for (const sheet of document.styleSheets)
      for (const rule of sheet.cssRules)
        if (rule instanceof CSSStyleRule && rule.selectorText === "#block")
          rule.style.height = "4px";
  });
  await expect(page.locator("#block")).toHaveCSS("height", "4px");
  await expect(legendFor(page, "block")).toHaveCSS("height", "6px");
  await expect.poll(() => overlappingTags(page, 1)).toEqual([]);
});

// A sticky bar, a fixed bar, and a popover's content: three boxes that do not move with
// the page's scroll alone.
const OFF_FLOW_PAGE = leafPage(
  "off flow",
  "<h1 id='t'>Off flow</h1>" +
    "<nav id='nav' style='position: sticky; top: var(--lf-top);" +
    " background: var(--lf-paper)'>Contents</nav>" +
    "<div id='fixedbar' style='position: fixed; bottom: 0; left: 0; right: 0;" +
    " background: var(--lf-paper)'>A fixed bar.</div>" +
    "<div id='pop' popover='manual' style='top: 120px; left: 40px; margin: 0'>" +
    "<p id='inpop'>Inside the popover.</p></div>" +
    rep(40, (i) => `<p id='p${i}'>Paragraph ${i}. ${"Filler. ".repeat(20)}</p>`),
);

test("legend tags step apart as the page slides under a sticky bar", async ({
  page,
  serve,
}) => {
  await openSource(page, serve, OFF_FLOW_PAGE, 1280, 720);
  await enterDesignMode(page);
  await expect(tagOf(page, "nav")).toBeVisible();
  const met: unknown[] = [];
  for (let step = 0; step < 60; step += 1) {
    await page.evaluate(() => document.scrollingElement!.scrollBy(0, 4));
    await rendered(page);
    met.push(...(await overlappingTags(page, 0.5)));
  }
  expect(met).toEqual([]);
});

test("each legend box stays on what it names without a pass", async ({
  page,
  serve,
  browserName,
}) => {
  await openSource(page, serve, OFF_FLOW_PAGE, 1280, 720);
  await page.locator("#pop").evaluate((pop: HTMLElement) => pop.showPopover());
  await enterDesignMode(page);
  await expect(legendFor(page, "inpop")).toBeVisible();
  /** How far each box stands from what it names, after `sheet`, if given, is adopted in
   *  the same task, before any frame. */
  const offsets = (ids: readonly string[], sheet?: string) =>
    page.evaluate(
      ([named, css]) => {
        if (css !== undefined) {
          const added = new CSSStyleSheet();
          added.replaceSync(css);
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, added];
        }
        return named.map((id) => {
          const box = document.querySelector(`.lf-legend-box[data-lf-for="${id}"]`);
          if (!box) return [id, null];
          const [at, it] = [box, document.getElementById(id)!].map((node) =>
            node.getBoundingClientRect(),
          );
          return [id, Math.round(at!.left - it!.left), Math.round(at!.top - it!.top)];
        });
      },
      [ids, sheet] as const,
    );
  const ids = ["nav", "p3", "fixedbar", "inpop"];
  expect(await offsets(ids)).toEqual(ids.map((id) => [id, -1, -1]));
  await page.mouse.move(2, 300);
  await page.mouse.wheel(0, 600);
  await scrollSettled(page);
  expect(await offsets(["nav"])).toEqual([["nav", -1, -1]]);

  // A sheet moves two visible paragraphs with no mutation a pass could hear.
  const [moved, initialTransformed] = await offsets(
    ["p8", "p9"],
    "#p8 { position: relative; left: 30px; } #p9 { transform: translateX(30px); }",
  );
  let transformed = initialTransformed;
  expect(moved).toEqual(["p8", -1, -1]);
  // Firefox's anchor() omits transforms, so the page has to announce that rearrangement
  // (browser/browser-support.md, "An anchor's transforms in Firefox").
  if (browserName === "firefox") {
    await layoutPasses.call("layoutChanged", page.locator("#p9"));
    await rendered(page);
    [transformed] = await offsets(["p9"]);
  }
  expect(transformed).toEqual(["p9", -1, -1]);
});

test("a legend box ends where its figure cuts the shape it names", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "overrun",
      '<h1 id="t">Overrun</h1><figure id="plan"><svg viewBox="0 0 600 120">' +
        '<rect id="over" x="450" y="80" width="190" height="80"/></svg></figure>' +
        '<p id="after">After the figure.</p>',
    ),
    1280,
    720,
  );
  await page.keyboard.press("l");
  const box = legendFor(page, "over");
  await expect(box).toBeVisible();
  const [named, figure] = [await boxOf(box), await boxOf(page.locator("#plan svg"))];
  expectNear(named.x + named.width, figure.x + figure.width, 1.5);
  expectNear(named.y + named.height, figure.y + figure.height, 1.5);
});

test("a window resize places the legend in the frame it draws", async ({
  page,
  serve,
}) => {
  await openSource(page, serve, LONG_PAGE, 1280, 800);
  await enterDesignMode(page);
  await page.waitForFunction(legendStands);
  // Read in the first frame the resize draws, after the frame's own callbacks and before
  // it paints.
  await page.evaluate(`addEventListener("resize", () => requestAnimationFrame(() => {
    window.lfPlaced = (${legendStands})();
  }), { once: true })`);
  await page.setViewportSize({ width: 720, height: 800 });
  const placed = await page.waitForFunction(() =>
    Reflect.has(window, "lfPlaced") ? [Reflect.get(window, "lfPlaced")] : null,
  );
  expect(await placed.jsonValue()).toEqual([true]);
  await placed.dispose();
});

test("the legend attaches boxes only near the window", async ({ page, serve }) => {
  await openSource(page, serve, LONG_PAGE, 1280, 600);
  await enterDesignMode(page);
  await page.waitForFunction(legendStands);
  await expect(legendFor(page, "p1")).toBeAttached();
  await expect(legendFor(page, "p55")).not.toBeAttached();
  await page.locator("#p55").evaluate((node) => node.scrollIntoView());
  await expect(legendFor(page, "p55")).toBeAttached();
  await expect(legendFor(page, "p1")).not.toBeAttached();
});

const PANE = "#design-pane > div";
const DESIGN_PANE_PAGE = leafPage(
  "design paint in a pane",
  `
  <div id="design-split">
    <lf-pane id="design-pane" label="Findings">
      <div>
        <div style="height: 100px"></div>
        <p id="pane-target" style="height: 260px">The first finding, named.</p>
        <p id="pane-later">A later finding.</p>
        <div style="height: 1600px"></div>
      </div>
    </lf-pane>
    <lf-pane id="other-pane" label="Notes"><div><p id="note">Notes.</p></div></lf-pane>
  </div>`,
  { head: regionsSideBySide("design-split"), layout: "workspace" },
);

// Paragraphs under a header stuck at the window's head, which cuts paint over them in the
// window's plane (dom/geometry.js, `headerInset`).
const HEADED_PAGE = LONG_PAGE.replace(
  "<p id='p0'>",
  "<section style='--lf-top: calc(var(--lf-safe-top) + 40px)'>" +
    "<h2 id='head' style='position: sticky; top: var(--lf-safe-top); height: 40px;" +
    " margin: 0; background: var(--lf-paper)'>Head</h2><p id='p0'>",
).replace("</p>\n</main>", "</p></section>\n</main>");

// A suggestion's Accept and Reject stand in the margin, each wearing the digit question
// travel gives it.
const QUESTION_PANE_PAGE = DESIGN_PANE_PAGE.replace(
  '<p id="pane-later">A later finding.</p>',
  '<p id="pane-later">Bring <lf-suggestion id="pane-ask"><lf-old>nine.</lf-old>' +
    "<lf-new>ten.</lf-new></lf-suggestion> now.</p>",
);

/** A drawing comment circling what it names, from above its left edge to past its right. */
const drawnOn = (element: string) => ({
  kind: "comment" as const,
  author: "user" as const,
  revision: 1,
  anchor: { element },
  drawing: {
    strokes: [
      [
        [-20, -10],
        [200, 30],
        [420, 60],
      ],
    ],
    box: [400, 40],
    viewport: [1280, 720],
    scheme: "light",
  },
});

const GESTURE_FRAMES = 24;

/** Scroll `scroller` by `by` in one gesture of `GESTURE_FRAMES` frames, with the pointer
 *  off the page's controls, and return each DOM write it caused, numbered by the frame it
 *  came in, and where Select mode's chips stood on each rendered frame. */
async function gesture(page: Page, scroller: Locator, by: number) {
  await page.mouse.move(2, 300);
  await rendered(page);
  const top = () => scroller.evaluate((box) => box.scrollTop);
  const start = await top();
  const samples = await renderAim.call("chipTops", scroller, by, GESTURE_FRAMES);
  await rendered(page);
  expectNear(await top(), start + by, 1);
  return { writes: await takeWrites(page), samples };
}

/** What a paint over the page's targets is made of, by the places the write watch names. */
const PAINT = /lf-(badge-slot|key-chips|key-badge|paint-|legend|inspect|aim|drawing)/;

const paintModes = {
  design: async (page: Page) => {
    await enterDesignMode(page);
  },
  picker: async (page: Page) => {
    await page.keyboard.press("s");
    await expect(page.locator(".lf-key-hint[data-lf-hint-code]").first()).toBeVisible();
  },
  "go-to": async (page: Page) => {
    await page.keyboard.press("g");
    await expect(page.locator(".lf-key-hint[data-lf-hint-code]").first()).toBeVisible();
  },
  question: async (page: Page) => {
    await page.keyboard.press("q");
    await expect(page.locator("#pane-ask")).toBeFocused();
    await expect(
      page.locator(
        '[data-lf-margin-for="pane-ask"] .lf-margin-entry .lf-key-badge:not(:empty)',
      ),
    ).toHaveCount(2);
  },
  ink: async (page: Page) => {
    await expect(page.locator(".lf-drawing-posted")).toHaveCount(1);
  },
};

// Every mode's paint in a pane, the frame each of them can trail by a frame; the legend in
// every frame, and chips under a header's cut and in the window's own plane.
for (const [mode, scroller] of [
  ["design", "pane"],
  ["picker", "pane"],
  ["go-to", "pane"],
  ["question", "pane"],
  ["ink", "pane"],
  ["design", "window"],
  ["design", "header"],
  ["picker", "header"],
  ["go-to", "window"],
] as const) {
  test(`a scroll carries paint over targets and writes it once settled (${mode}, ${scroller})`, async ({
    page,
    serve,
  }) => {
    const inPane = scroller === "pane";
    let source = {
      window: LONG_PAGE,
      header: HEADED_PAGE,
      pane: mode === "question" ? QUESTION_PANE_PAGE : DESIGN_PANE_PAGE,
    }[scroller];
    if (mode === "go-to") {
      // Go-to names links.
      source = source
        .replaceAll("<p id='p", "<p><a href='#t'>Top</a></p><p id='p")
        .replaceAll("finding", "<a href='#note'>finding</a>");
    }
    const served = await serve(source, {
      events: mode === "ink" ? [drawnOn("pane-target")] : [],
    });
    await openPage(page, served.url);
    await resized(page, 1280, 720);
    if (inPane) await paneScrollBehavior(page.locator("#design-pane"), "bounded");
    await releaseFocus(page);
    await paintModes[mode](page);
    if (mode === "design") {
      // The boxes one set of frames cuts share its stand, each anchored to what it names.
      const boxes = (inPane ? ["pane-target", "pane-later"] : ["p3", "p4"]).map((id) =>
        legendFor(page, id),
      );
      await expect(boxes[0]!).toBeVisible();
      for (const box of boxes)
        expect(
          await box.evaluate((node) => getComputedStyle(node).positionAnchor),
        ).toMatch(/^--lf-a/);
      expect(
        await boxes[0]!.evaluate(
          (node, other) =>
            node.closest(".lf-paint-stand") === other!.closest(".lf-paint-stand"),
          await boxes[1]!.elementHandle(),
        ),
      ).toBe(true);
    }

    const { writes } = await gesture(page, page.locator(inPane ? PANE : ":root"), 200);
    // A carrier may gain distinct boxes as targets come near the window, so its writes
    // are told apart by box: an arrival is legal, and taking out and putting back one box
    // on every frame still follows the scroll.
    const frames = new Map<string, Set<number | null>>();
    for (const write of writes) {
      if (!write.target.some((step) => PAINT.test(step))) continue;
      const carried =
        write.type === "childList" &&
        write.target.some((step) => step.includes("lf-paint-carrier"));
      const place = `${write.attribute ?? write.type} on ${write.target[0]} ${write.key}`;
      const keys = carried ? write.nodes!.map((node) => `${place} ${node}`) : [place];
      for (const key of keys) {
        if (!frames.has(key)) frames.set(key, new Set());
        frames.get(key)!.add(write.step);
      }
    }
    // A state the scroll changes is written only where the scroll crosses it, as a tag
    // steps clear of a neighbour crossing beside it, so paint may take a share of frames.
    expect(
      [...frames].flatMap(([key, on]) =>
        on.size > Math.max(2, GESTURE_FRAMES / 3)
          ? [`${key} on ${on.size} frames`]
          : [],
      ),
    ).toEqual([]);
  });
}

test("a chip seated below its neighbour rides the scroll with it", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    LONG_PAGE.replace(
      "<p id='p10'>",
      "<section id='outer' style='padding-bottom: 12px'><p id='inner'>A nested" +
        " line.</p></section><p id='p10'>",
    ),
    1280,
    720,
  );
  await page
    .locator("#outer")
    .evaluate((node) => node.scrollIntoView({ block: "center" }));
  await rendered(page);
  await releaseFocus(page);
  await page.keyboard.press("s");
  await expect(page.locator(`${SELECT_HINT}[data-lf-hint-code]`).first()).toBeVisible();
  const { samples } = await gesture(page, page.locator(":root"), 60);
  const [first, last] = [samples[0]!, samples.at(-1)!];
  const scrolled = last.scrolled - first.scrolled;
  expect(scrolled).toBeGreaterThan(20);
  const [before, after] = [first.read!, last.read!];
  const carried = Object.keys(before).filter((code) => code in after);
  expect(carried.length).toBeGreaterThan(0);
  for (const code of carried)
    expect(Math.abs(before[code]! - after[code]! - scrolled)).toBeLessThan(1);
});

test("saved ink is cut where its pane cuts what it marks", async ({ page, serve }) => {
  const served = await serve(DESIGN_PANE_PAGE, { events: [drawnOn("pane-target")] });
  await openPage(page, served.url);
  await resized(page, 1280, 720);
  await paneScrollBehavior(page.locator("#design-pane"), "bounded");
  const mark = page.locator(".lf-drawing-posted");
  await expect(mark).toHaveCount(1);
  const pane = page.locator(PANE);
  await pane.evaluate((box) => box.scrollBy(0, 150));
  await rendered(page);
  const paneTop = (await boxOf(pane)).y;
  const cut = await mark.evaluate((ink) => {
    const frame = ink.closest(".lf-paint-frame")!;
    return {
      ink: ink.getBoundingClientRect().top,
      frame: frame.getBoundingClientRect().top,
      clip: getComputedStyle(frame).clipPath,
    };
  });
  expect(cut.ink).toBeLessThan(paneTop);
  expectNear(cut.frame, paneTop, 1);
  expect(cut.clip).toMatch(/^inset\(0/);
});

for (const paint of ["inspect", "legend"]) {
  test(`design paint in a pane paints in the frame its target scrolls (${paint})`, async ({
    page,
    serve,
  }) => {
    const follower =
      paint === "inspect"
        ? `${INSPECT} { background: ${FOLLOWER_MARK} !important; }`
        : '.lf-legend-box[data-lf-for="pane-target"]' +
          ` { border: 6px solid ${FOLLOWER_MARK} !important; }`;
    await openSource(
      page,
      serve,
      DESIGN_PANE_PAGE.replace(
        "</head>",
        // The aim's fill would tint the colour the frames are read for.
        `<style>#pane-target { background:${SUBJECT_MARK};` +
          ` --lf-mark:transparent; } ${follower}` +
          ".lf-legend-tag { display: none; }</style></head>",
      ),
      1280,
      720,
    );
    await paneScrollBehavior(page.locator("#design-pane"), "bounded");
    await enterDesignMode(page);
    const target = await boxOf(page.locator("#pane-target"));
    await page.mouse.move(target.x + 40, target.y + 130);
    await expect(page.locator(INSPECT)).toHaveText(/pane-target/);
    await rendered(page);
    await assertFollowsInEveryFrame(page, PANE);
  });
}
