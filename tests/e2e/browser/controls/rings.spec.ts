/** Focus rings and element contours: one unclipped ring per keyboard-focused
 *  control across diffs, tabs, choices, cards, forced colors, reduced motion,
 *  fade-lifted scrollers, and projected marks. */
import type { Locator, Page } from "playwright/test";
import type * as ControlName from "../../../../dev/in_page/control_name.ts";
import type * as FocusRings from "../../../../dev/in_page/focus_rings.ts";
import type * as ControlsRings from "../../../in_page/controls_rings.ts";
import { openPanelThread, openThreads } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  cielabApart,
  currentLocationRing,
  markEdges,
  parseRgb,
  readMark,
  ringFaults,
  ringsDrawn,
  samplePng,
  sampleRect,
  SEEN_APART,
  tokenColor,
} from "../../harness/rings.ts";
import {
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServeFixture,
} from "../../harness/serve.ts";
import {
  openPage,
  panelSettled,
  rendered,
  resized,
  rootOverflow,
  scrollSettled,
} from "../../harness/waits.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";

test.use({ watchShifts: false });

const controlName = inPage<typeof ControlName>("dev/in_page/control_name.js");
const focusRings = inPage<typeof FocusRings>("dev/in_page/focus_rings.js");
const controlsRings = inPage<typeof ControlsRings>("tests/in_page/controls_rings.js");

const BUTTON_PAIRS_WIDGET = widgetFixture("button-pairs");
const BUTTON_PAIRS_REGISTRY = {
  "lf-button-pairs": {
    description: "Button pairs test fixture.",
    attributes: {
      type: "object",
      properties: {},
      required: ["id"],
      additionalProperties: false,
    },
    verbatim: true,
    example: '<lf-button-pairs id="pairs"></lf-button-pairs>',
    content: "markup",
  },
};

function serveButtonPairs(serve: ServeFixture) {
  return serve(
    leafPage(
      "Button pairs",
      '<h1 id="pairs-heading">Button pairs</h1>\n<lf-button-pairs id="pairs"></lf-button-pairs>',
    ),
    {
      files: {
        "page/registry.json": JSON.stringify(BUTTON_PAIRS_REGISTRY),
        "page/widgets/lf-button-pairs.js": BUTTON_PAIRS_WIDGET,
      },
    },
  );
}

function buttonFace(locator: Locator) {
  return locator.evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.backgroundColor, s.outlineStyle];
  });
}

const allEdgesPainted = (edges: Record<string, Set<number>>) =>
  Object.values(edges).every((widths) => Math.min(...widths) >= 1);

test(
  "diff focus distinguishes pointer and keyboard and survives shaded rows",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const patch =
      "diff --git a/example.py b/example.py\n--- a/example.py\n+++ b/example.py\n" +
      "@@ -1,3 +1,3 @@\n context\n-" +
      "old_value ".repeat(100) +
      "\n+" +
      "new_value ".repeat(100) +
      "\n context\n";
    const served = await serve(
      leafPage(
        "Read a diff",
        `<h1>Read a diff</h1><lf-diff id="patch"><pre>${patch}</pre></lf-diff>`,
      ),
      { packages: ["diff"] },
    );
    await openPage(page, served.url);

    const code = page.locator("#patch code[data-code]");
    await code.evaluate((node) => {
      node.id = "diff-viewport";
    });
    const rows = page.locator("#patch .lf-diff-line > [data-line]");
    const pressed = rows.nth(1);
    await code.click({ position: { x: 150, y: 25 } });
    await expect(pressed).toBeFocused();
    await rendered(page);
    expect(await ringsDrawn(page)).toEqual([]);

    // Command enters a reading row with a solid ring, surviving comment Escape.
    const row = rows.first();
    await page.keyboard.press("[");
    await expect(row).toBeFocused();
    await rendered(page);
    expect(await row.evaluate((n) => getComputedStyle(n).outlineStyle)).toBe("solid");
    await page.keyboard.press("c");
    await expect(page.locator("leaf-text:focus")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(row).toBeFocused();
    await rendered(page);
    expect(await row.evaluate((n) => getComputedStyle(n).outlineStyle)).toBe("solid");

    await code.click({ position: { x: 150, y: 25 } });
    await expect(pressed).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(code).toBeFocused();
    await rendered(page);

    const ringInk = parseRgb(await tokenColor(page, "--lf-ok"));
    for (const scrolled of [false, true]) {
      if (scrolled) {
        await page.keyboard.press("ArrowRight");
        await expect
          .poll(() =>
            page.evaluate(() => document.getElementById("diff-viewport")!.scrollLeft),
          )
          .toBeGreaterThan(0);
      }
      const edges = await markEdges(page, "diff-viewport", ringInk);
      expect(allEdgesPainted(edges), JSON.stringify(edges)).toBe(true);
    }

    // Entering a hunk transfers the ring off the viewport onto the row.
    await page.keyboard.press("]");
    await expect(row).toBeFocused();
    await rendered(page);
    expect(await row.evaluate((n) => getComputedStyle(n).outlineStyle)).toBe("solid");
    const transferred = await markEdges(page, "diff-viewport", ringInk);
    expect(Math.min(...transferred.left)).toBe(0);
    expect(Math.min(...transferred.right)).toBe(0);
  },
);

for (const reading of ["markdown", "boxed-tab", "page-tab"] as const) {
  test(`scrolled ${reading} keeps all four focus ring edges at the viewport`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const code = Array.from(
      { length: 100 },
      (_, i) => `const result_${i} = await compute(${i});\n`,
    ).join("");
    let content: string;
    let ident: string;
    if (reading === "markdown") {
      content =
        '<lf-text-document id="document" source="draft" preview="markdown" label="Draft"></lf-text-document>';
      ident = "document--preview";
    } else {
      content =
        `<lf-tabs id="readings"${reading === "page-tab" ? ' flow="page"' : ""}>` +
        `<lf-tab id="log" label="Log" data-scrollable="start"><pre>${code}</pre></lf-tab>` +
        '<lf-tab id="notes" label="Notes"><p>Notes.</p></lf-tab></lf-tabs>';
      if (reading === "boxed-tab") content = `<section>${content}</section>`;
      ident = "log";
    }
    const served = await serve(
      leafPage("Read the code", `<h1>Read the code</h1>${content}`),
    );
    if (reading === "markdown") {
      await runLeaf(
        [
          "data",
          "set",
          served.pageDir,
          "draft",
          "--raw",
          "--text",
          `\`\`\`js\n${code}\`\`\`\n`,
        ],
        isolatedSession.env,
      );
    }
    await openPage(page, served.url);
    await page.getByRole("tab").first().click();
    await page.keyboard.press("Tab");
    const panel = page.locator(`#${ident}`);
    await expect(panel).toBeFocused();

    const box = await panel.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.wheel(0, box!.height);
    await expect
      .poll(() => page.evaluate((id) => document.getElementById(id)!.scrollTop, ident))
      .toBeGreaterThan(100);
    await scrollSettled(page, `#${ident}`);

    const ringInk = parseRgb(await tokenColor(page, "--lf-ok"));
    const room = await page.evaluate(() =>
      ["--lf-focus-region-gap", "--lf-focus-ring-w"].reduce(
        (sum, name) =>
          sum +
          Number.parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue(name),
          ),
        0,
      ),
    );
    const outset =
      reading === "page-tab" ? { left: room, right: room, bottom: room } : undefined;
    const edges = await markEdges(page, ident, ringInk, outset);
    expect(allEdgesPainted(edges), JSON.stringify(edges)).toBe(true);
  });
}

test("a text document rings its scroller frame and Copy beside it rings itself", async ({
  page,
  serve,
}) => {
  const lines = Array.from({ length: 60 }, (_, n) => `line ${n}`).join("\n");
  const served = await serve(
    leafPage(
      "Read a capture",
      '<h1>Read a capture</h1><p><a id="before" href="#doc">Capture</a></p>' +
        `<lf-text-document id="doc" label="capture.log"><pre>${lines}</pre></lf-text-document>`,
    ),
  );
  await openPage(page, served.url);

  await page.locator("#before").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("#doc .lf-text-document-listing > pre")).toBeFocused();
  const framed = await ringsDrawn(page);
  expect(framed.map((ring) => ring.pseudo)).toEqual(["after"]);
  expect(ringFaults(framed, "on the listing")).toEqual([]);

  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Copy code" })).toBeFocused();
  const own = await ringsDrawn(page);
  expect(own.map((ring) => ring.pseudo === null)).toEqual([true]);
  expect(ringFaults(own, "on Copy")).toEqual([]);
});

test("side-list open panels ring their full cell and layout-less page views ring their own edge", async ({
  page,
  serve,
}) => {
  const tabs = Array.from(
    { length: 6 },
    (_, i) =>
      `<lf-tab id="item-${i}" label="Item ${i}"><p id="words-${i}">Item ${i}.</p></lf-tab>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Queue",
      `<h1>Queue</h1><lf-tabs id="queue" list="side">${tabs}</lf-tabs>`,
    ),
  );
  await openPage(page, served.url);
  await page.getByRole("tab").first().click();
  await page.keyboard.press("Tab");
  await expect(page.locator("#item-0")).toBeFocused();
  await rendered(page);
  const reach = await page.evaluate(() => {
    const strip = document.querySelector("#queue > .lf-tabstrip")!;
    const words = document.getElementById("words-0")!.getBoundingClientRect();
    return {
      panel: document.getElementById("item-0")!.getBoundingClientRect().bottom,
      list: strip.getBoundingClientRect().bottom,
      hit: document.elementFromPoint(words.left + 2, words.top + 2)?.id ?? null,
    };
  });
  expect(reach.hit).toBe("words-0");
  expect(Math.abs(reach.panel - reach.list)).toBeLessThanOrEqual(1);
  const ringInk = parseRgb(await tokenColor(page, "--lf-ok"));
  const edges = await markEdges(page, "item-0", ringInk);
  expect(allEdgesPainted(edges), JSON.stringify(edges)).toBe(true);

  // Layout-less side-list page view wears its ring cleanly on its own panel left edge.
  const para = `<p>${"Words that fill the view's measure. ".repeat(30)}</p>`;
  const viewServed = await serve(
    leafPage(
      "Views",
      '<header><h1>Views</h1></header><lf-tabs id="views" list="side">' +
        `<lf-tab id="first" label="First"><div class="layout-column">${para}</div></lf-tab>` +
        '<lf-tab id="second" label="Second"><div class="layout-column"><p>Second.</p></div></lf-tab></lf-tabs>',
      { layout: null },
    ),
  );
  await openPage(page, viewServed.url);
  await page.getByRole("tab", { name: "First" }).click();
  await page.keyboard.press("Tab");
  await expect(page.locator("#first")).toBeFocused();
  await rendered(page);
  const drawn = await ringsDrawn(page);
  const ring = drawn.find((seen) => seen.sample && seen.here);
  expect(ring).toBeDefined();
  expect(ring?.cuts).toEqual([]);
  expect(ring?.covers).toEqual([]);

  const box = await page.locator("#first").boundingBox();
  expect(box).not.toBeNull();
  const shot = await page.screenshot({
    clip: {
      x: Math.round(box!.x),
      y: Math.round(box!.y + 40),
      width: 4,
      height: 1,
    },
  });
  const { pixels } = await samplePng(page, shot, [[0, 0]]);
  expect(pixels[0]).toEqual(ringInk);

  await page.evaluate((x) => {
    const band = document.body.appendChild(document.createElement("div"));
    band.style.cssText =
      "position: absolute; z-index: 99999; background: red;" +
      `left: ${x}px; top: 0; width: 2px; height: 100vh;`;
  }, box!.x);
  const covered = (await ringsDrawn(page)).find((seen) => seen.who === ring!.who);
  expect(covered).toBeDefined();
  expect(
    ringFaults([covered!], "on the covered view").some((fault) =>
      fault.includes("left edge is under"),
    ),
    JSON.stringify(covered),
  ).toBe(true);
});

test(
  "a quiet action keeps its resting face after click while a pressed toggle shows its chosen mode",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serveButtonPairs(serve);
    await openPage(page, served.url);

    const back = page.locator("#quiet-back");
    const forward = page.locator("#quiet-next");
    await forward.click();
    await page.mouse.move(0, 0);
    await expect(forward).toBeFocused();
    await rendered(page);
    expect(await buttonFace(forward)).toEqual(await buttonFace(back));
    await page.keyboard.press("Shift+Tab");
    await expect(back).toBeFocused();
    await rendered(page);
    expect(await buttonFace(back)).not.toEqual(await buttonFace(forward));

    await page.mouse.move(0, 0);
    await rendered(page);
    const toggleFace = (selector: string) =>
      page.locator(selector).evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.borderTopColor, s.backgroundColor];
      });
    const chosen = await toggleFace("#mode-on");
    const other = await toggleFace("#mode-off");
    expect(other).toEqual(await toggleFace("#plain-back"));
    expect(chosen[0]).not.toBe(other[0]);
    expect(chosen[1]).not.toBe(other[1]);
  },
);

test("a tapped button on a phone keeps its untapped neighbor's face", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName === "firefox", "Playwright Firefox emulates no mobile touch");
  const served = await serveButtonPairs(serve);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await openPage(await context.newPage(), served.url);
  for (const [tapped, beside] of [
    ["quiet-next", "quiet-back"],
    ["plain-next", "plain-back"],
  ] as const) {
    await page.locator(`#${tapped}`).tap();
    await rendered(page);
    expect(await buttonFace(page.locator(`#${tapped}`))).toEqual(
      await buttonFace(page.locator(`#${beside}`)),
    );
  }
});

test("choice rings fit clipped containers and follow native focus-visible", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Choices",
      `<h1>Choices</h1>
<div style="overflow:clip;display:flex;gap:16px">
<label><input id="check" type="checkbox">Outline changes</label>
<label><input id="radio" type="radio" name="view">Full frame</label>
</div>
<p><button>Next</button></p>`,
    ),
  );
  await openPage(page, served.url);

  for (const ident of ["check", "radio"] as const) {
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const control = page.locator(`#${ident}`);
    const label = control.locator("..");
    await control.click();
    await expect(control).toBeFocused();
    await rendered(page);
    expect(await label.evaluate((n) => getComputedStyle(n).outlineStyle)).toBe("none");

    await page.keyboard.press("Space");
    await rendered(page);
    const shown = await control.evaluate((n) => n.matches(":focus-visible"));
    expect(await label.evaluate((n) => getComputedStyle(n).outlineStyle)).toBe(
      shown ? "solid" : "none",
    );
    expect(
      ringFaults(await ringsDrawn(page), "choice inside a clipped toolbar"),
    ).toEqual([]);
    if (shown) {
      const geometry = await label.evaluate((n) => {
        const r = n.getBoundingClientRect();
        const c = n.querySelector("input")!.getBoundingClientRect();
        const s = getComputedStyle(n);
        return {
          offset: Number.parseFloat(s.outlineOffset),
          width: Number.parseFloat(s.outlineWidth),
          room: c.left - r.left,
        };
      });
      expect(geometry.offset + geometry.width).toBeLessThanOrEqual(0);
      expect(geometry.room).toBeGreaterThan(geometry.width);
    }
    await page.keyboard.press("Tab");
  }
});

test(
  "a radio choice rings on Tab, stays quiet on click, and keeps its ring under Alt aim",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Choices",
        `<h1>Choices</h1>
<p><button id="before">Before</button></p>
<label id="first"><input type="radio" name="view">Outline changes</label>
<label id="second"><input type="radio" name="view">Full frame</label>`,
      ),
    );
    await openPage(page, served.url);
    const ink = parseRgb(await tokenColor(page, "--lf-ok"));
    const radio = page.locator("#second input");

    // Click focuses the radio quietly without painting a ring.
    await radio.click();
    await expect(radio).toBeFocused();
    await rendered(page);
    const clickEdges = await markEdges(page, "second", ink);
    expect(Object.values(clickEdges).every((widths) => Math.max(...widths) === 0)).toBe(
      true,
    );

    // Tab onto the checked radio paints all four edges of its label ring.
    await page.locator("#before").focus();
    await page.keyboard.press("Tab");
    await expect(radio).toBeFocused();
    await rendered(page);
    const tabEdges = await markEdges(page, "second", ink);
    expect(allEdgesPainted(tabEdges), JSON.stringify(tabEdges)).toBe(true);

    // Holding Alt aim over the focused label preserves its closed Tier 1 ring.
    const box = await page.locator("#second").boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width - 4, box!.y + box!.height / 2);
    await page.keyboard.down("Alt");
    await expect(page.locator("#second")).toHaveAttribute("data-lf-aimed", "");
    await rendered(page);
    const aimedEdges = await markEdges(page, "second", ink);
    await page.keyboard.up("Alt");
    expect(allEdgesPainted(aimedEdges), JSON.stringify(aimedEdges)).toBe(true);
  },
);

test("a modifier key after clicking a decision option shows its focus ring immediately", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "Firefox does not trigger :focus-visible on a bare Shift press",
  );
  const served = await serve(
    leafPage(
      "Decision",
      `<h1>Decision</h1>
<lf-group id="decision" label="Which way">
  <lf-options id="ways" multiple>
    <lf-option id="left">Left</lf-option>
    <lf-option id="right">Right</lf-option>
  </lf-options>
</lf-group>`,
    ),
  );
  await openPage(page, served.url);
  await page.locator("#left .lf-pick").click();
  await expect(page.locator("#decision")).toHaveAttribute("data-lf-in-question", "1");
  await rendered(page);
  expect(
    await page.locator("#decision").evaluate((el) => getComputedStyle(el).outlineStyle),
  ).toBe("none");
  expect(
    await page.locator("#left").evaluate((el) => getComputedStyle(el).outlineStyle),
  ).toBe("none");

  await page.keyboard.press("Shift");
  await rendered(page);
  expect(
    await page.locator("#left").evaluate((el) => getComputedStyle(el).outlineStyle),
  ).toBe("solid");
  expect(
    await page.locator("#decision").evaluate((el) => getComputedStyle(el).outlineStyle),
  ).toBe("none");
});

test(
  "tabbing into a margin card's reply field rings the reply box on all four edges",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Long thread",
        `<h1 id="title">Long thread</h1>
<p>The open questions follow.</p>
<section id="open"><h2>What this leaves open</h2>
<p>Two layers close onto the control that opened them rather than the page.</p></section>`,
      ),
    );
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "What should we do about these?",
      anchor: { element: "open" },
    });
    await openPage(page, served.url);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resized(page, 1440, 900);
    await page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click();
    const reply = page.locator(".lf-margin-preview .lf-thread-reply leaf-text");
    await reply.focus();
    await page.keyboard.press("Shift+Tab");
    await expect(reply).not.toBeFocused();
    await page.keyboard.press("Tab");
    await expect(reply).toBeFocused();
    await rendered(page);
    const field = page.locator(".lf-margin-preview .lf-thread-reply .lf-compose-field");
    await field.evaluate((node) => {
      node.id = "reply-field";
    });
    const ink = parseRgb(await tokenColor(page, "--lf-ok"));
    const edges = await markEdges(page, "reply-field", ink);
    expect(allEdgesPainted(edges), JSON.stringify(edges)).toBe(true);
  },
);

test("forced colors preserve a real outline on shadow-focused comment fields", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const context = await browser.newContext({
    viewport: { width: 420, height: 800 },
    forcedColors: "active",
  });
  const page = await openPage(await context.newPage(), served.url);
  const commentBox = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await commentBox.click();
  await expect(commentBox).toBeFocused();
  const focus = await controlsRings.call("ringOutline", commentBox);
  expect(focus.style).not.toBe("none");
  expect(focus.width).not.toBe("0px");
});

test("forced colors ring a comment box alike over a paragraph and seated in a diff", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Review source and prose",
      '<h1>Review source and prose</h1><p id="subject">Discuss this paragraph.</p>' +
        '<lf-diff id="patch"><pre>diff --git a/config.py b/config.py\n--- a/config.py\n+++ b/config.py\n@@ -1 +1 @@\n-old\n+new\n</pre></lf-diff>',
    ),
  );
  await openPage(page, served.url);
  await page.emulateMedia({ forcedColors: "active" });
  // A seated box wears the ring on its field; a floating one draws it over its frame.
  const ring = (field: Locator) =>
    field.evaluate((node) => {
      const frame = node.closest(".lf-compose-field")!;
      for (const [box, pseudo] of [
        [node, null],
        [frame, null],
        [frame, "::after"],
      ] as const) {
        const { outlineColor, outlineStyle, outlineWidth } = getComputedStyle(
          box,
          pseudo,
        );
        if (outlineStyle !== "none" && parseFloat(outlineWidth) > 0)
          return { outlineColor, outlineStyle, outlineWidth };
      }
      return null;
    });
  await page.locator("#subject").click({ modifiers: ["Alt"] });
  const floating = page.locator(".lf-response-control:visible").first();
  await expect(floating).toBeFocused();
  const over = await ring(floating);
  expect(over).not.toBeNull();
  await page.keyboard.press("Escape");

  await page.locator("#patch .lf-diff-line-comment").last().click();
  const seated = page.locator("#patch .lf-response-control");
  await expect(seated).toBeFocused();
  expect(await ring(seated)).toEqual(over);
});

test("hovering inside a commented element draws no contour under the pointer", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Replayed",
      `<h1 id="t">Rollout</h1>
<lf-group id="approach-decision" label="How should the schema migrate?">
  <h2 id="approach-decision-h">How should the schema migrate?</h2>
  <lf-options id="approach">
    <lf-option id="opt-shim" label="Shim"><strong>Shim</strong> Fastest.</lf-option>
    <lf-option id="opt-stage" label="Stage"><strong>Stage</strong> Table by table.</lf-option>
  </lf-options>
</lf-group>
<lf-board id="work">
  <lf-column id="col-doing" label="Doing"><lf-card id="card-importer" label="Wire"><strong>Wire</strong></lf-card></lf-column>
  <lf-column id="col-done" label="Done"><lf-card id="card-notes" label="Notes"><strong>Notes</strong></lf-card></lf-column>
</lf-board>`,
    ),
  );
  for (const ident of ["approach", "col-doing"] as const) {
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "Say more about this.",
      anchor: { element: ident },
    });
  }
  const context = await browser.newContext({
    viewport: { width: 1801, height: 900 },
    colorScheme: "light",
    deviceScaleFactor: 2,
  });
  const page = await openPage(await context.newPage(), served.url);
  const ink = parseRgb(await tokenColor(page, "--lf-mark-ink"));

  for (const ident of ["approach", "col-doing"] as const) {
    const target = page.locator(`#${ident}`);
    await expect(page.locator(`[data-lf-margin-for="${ident}"]`)).toHaveCount(1);
    await target.evaluate((node) =>
      node.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: "instant",
      }),
    );
    const box = await target.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + 6, box!.y + box!.height / 2);
    await rendered(page);
    await expect(page.locator("[data-lf-over-mark]")).toHaveCount(0);
    await expect(target).not.toHaveAttribute("data-lf-mark", /.*/);
    const rest = await markEdges(page, ident, ink);
    expect(
      Object.values(rest).every((seen) => seen.size === 1 && seen.has(0)),
      `comment on #${ident} drew a contour under the pointer`,
    ).toBe(true);
  }
});

test(
  "a thread contour stands clear of a paragraph, and on the edge of an option and a table's row",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Contours",
        `<h1>Contours</h1>
<p id="said">A paragraph with room around it.</p>
<lf-group id="pick-q" label="Where do the words go?"><lf-options id="pick">
  <lf-option id="keep">Keep the words alone</lf-option>
  <lf-option id="place" selected>Place them in the line</lf-option>
</lf-options></lf-group>
<table><tr id="row"><td>First</td></tr><tr><td>Second</td></tr></table>`,
      ),
      { reading: false },
    );
    const ids: Record<string, string> = {};
    for (const ident of ["said", "place", "row"] as const) {
      const created = await served.postEvent({
        kind: "comment",
        revision: 1,
        text: "Say more about this.",
        anchor: { element: ident },
      });
      ids[ident] = created.id;
    }
    await openPage(page, served.url);

    for (const [ident, side] of [
      ["said", 1],
      ["place", 0],
      ["row", 0],
    ] as const) {
      await openPanelThread(page, ids[ident]!);
      await page
        .locator(".lf-fp-aux")
        .getByRole("button", { name: "Show on page", exact: true })
        .click();
      await panelSettled(page, false);
      const marked = page.locator(`#${ident}`);
      await expect(marked).toHaveAttribute("data-lf-mark", /\bhere\b/);
      const mark = await readMark(marked);
      expect(mark).not.toBeNull();
      expect(mark!.style).toBe("solid");
      expect([1, 1.5]).toContain(mark!.width);
      expect(mark!.brackets).toBe(true);
      expect(Math.sign(mark!.offset)).toBe(side);
    }
  },
);

for (const [where, box] of [
  ["in the column", (table: string) => table],
  [
    "in a box that scrolls",
    (table: string) => `<div style="overflow: auto">${table}</div>`,
  ],
] as const) {
  test(
    `the aim fills a row of a theme's table and brackets its ends (${where})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const cells = (name: string) =>
        `<td>${name}</td><td>${"Words that fill the measure. ".repeat(6)}</td>`;
      const table =
        `<table><tr>${cells("Above")}</tr><tr id="row">${cells("Aimed")}</tr>` +
        `<tr>${cells("Below")}</tr></table>`;
      await openPage(
        page,
        (await serve(leafPage("Rows", `<h1>Rows</h1>${box(table)}`))).url,
      );
      const row = page.locator("#row");
      await row.locator("td").first().hover();
      await page.keyboard.down("Alt");
      await expect(row).toHaveAttribute("data-lf-aimed", "");
      await rendered(page);

      const ink = parseRgb(await tokenColor(page, "--lf-mark-ink"));
      const { left, right } = await markEdges(page, "row", ink);
      expect(Math.min(...left)).toBeGreaterThan(0);
      expect(Math.min(...right)).toBeGreaterThan(0);

      // Down the first cell's end, clear of the words, under the rule above the row.
      const { x, y, width, height } = (await row.boundingBox())!;
      const end =
        Math.round((await row.locator("td").first().boundingBox())!.width) - 3;
      const shot = await page.screenshot({ clip: { x, y, width, height } });
      const { pixels } = await samplePng(
        page,
        shot,
        Array.from({ length: Math.floor(height) - 2 }, (_, i) => [end, i + 2] as const),
      );
      const tint = pixels[Math.floor(pixels.length / 2)]!;
      const ground = parseRgb(await tokenColor(page, "--lf-surface"));
      expect(cielabApart(tint, ground)).toBeGreaterThan(SEEN_APART);
      for (const pixel of pixels)
        expect(cielabApart(pixel, tint)).toBeLessThan(SEEN_APART);
      expect(await rootOverflow(page)).toBe(0);
    },
  );
}

test(
  "the aim's fill meets its brackets round a box whose own paint would not",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve, browserName }) => {
    const body = `<h1>Fills</h1>
<fieldset id="setting"><legend>Costs</legend><label><input type="checkbox"> Show them</label></fieldset>
<table id="costs"><caption>Costs by month</caption><tr><td>June</td><td>12</td></tr></table>`;
    const head = `<style>
  main > * { margin: 40px; }
  #setting { box-shadow: 0 1px 3px black; }
</style>`;
    const served = await serve(leafPage("Fills", body, { head }), { reading: false });
    await openPage(page, served.url);
    const ground = parseRgb(await tokenColor(page, "--lf-surface"));
    for (const [ident, named] of [
      ["setting", "legend"],
      ["costs", "caption"],
    ] as const) {
      // Firefox clips a captioned table by its grid, so there the fill ends with the grid.
      if (ident === "costs" && browserName === "firefox") continue;
      await test.step(`#${ident}`, async () => {
        const box = page.locator(`#${ident}`);
        await box.locator(named).hover({ position: { x: 4, y: 4 } });
        await page.keyboard.down("Alt");
        await expect(box).toHaveAttribute("data-lf-aimed", "");
        await rendered(page);
        const { offset: gap } = (await readMark(box))!;
        const { x, y, width, height } = (await box.boundingBox())!;
        const pad = 20;
        const clip = {
          x: Math.round(x) - pad,
          y: Math.round(y) - pad,
          width: Math.round(width) + 2 * pad,
          height: Math.round(height) + 2 * pad,
        };
        const shot = await page.screenshot({ clip });
        await page.keyboard.up("Alt");

        // Down the gap between the left bracket and the box, clear of what the box holds.
        const { pixels } = await sampleRect(page, shot, [
          pad - 3,
          pad - gap + 2,
          pad - 2,
          clip.height - pad + gap - 2,
        ]);
        const tint = pixels.at(-1)!;
        expect(cielabApart(tint, ground)).toBeGreaterThan(SEEN_APART);
        for (const pixel of pixels)
          expect(cielabApart(pixel, tint)).toBeLessThan(SEEN_APART);

        // Just past the brackets on each side.
        const past = pad - gap - 5;
        const [midX, midY] = [Math.floor(clip.width / 2), Math.floor(clip.height / 2)];
        const outside = await samplePng(page, shot, [
          [past, midY],
          [clip.width - past, midY],
          [midX, past],
          [midX, clip.height - past],
        ]);
        for (const pixel of outside.pixels)
          expect(cielabApart(pixel, ground)).toBeLessThan(SEEN_APART);
      });
    }
  },
);

test(
  "a mark inside a box's edge leaves no line between its brackets",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const body = `<h1>Inside</h1>
<div style="--lf-radio-group: 1"><fieldset>
  <label id="packed"><input type="radio" name="light"> Glow by day</label>
  <label><input type="radio" name="light" checked> Halo</label>
</fieldset></div>
<div style="overflow: auto"><p id="clipped">Words that fill a box that scrolls.</p></div>
<div style="overflow: auto"><div id="covered"><p>Words on a ground that covers their box.</p></div></div>`;
    const head = `<style>
  #packed, #clipped, #covered p { margin: 0; background: black; color: transparent; }
  #clipped { border: 1px solid black; padding: 4px; }
</style>`;
    await openPage(page, (await serve(leafPage("Inside", body, { head }))).url);
    const ground = parseRgb(await tokenColor(page, "--lf-surface"));
    for (const ident of ["packed", "clipped", "covered"]) {
      await test.step(`#${ident}`, async () => {
        const box = page.locator(`#${ident}`);
        await box.hover({ position: { x: 40, y: 8 } });
        await page.keyboard.down("Alt");
        await expect(box).toHaveAttribute("data-lf-aimed", "");
        await rendered(page);
        const mark = (await readMark(box))!;
        expect(mark.offset).toBeLessThan(0);
        // What the last holds would hide brackets on its edge, so its mark is closed.
        const open = ident !== "covered";
        expect(mark.brackets).toBe(open);
        // Down the box between its ends, where the page would show through a cut, and a
        // border would stop the aim's fill short.
        const { x, y, width, height } = (await box.boundingBox())!;
        const top = Math.ceil(y);
        const shot = await page.screenshot({
          clip: {
            x: Math.round(x + width / 2),
            y: top,
            width: 1,
            height: Math.floor(y + height) - top,
          },
        });
        await page.keyboard.up("Alt");
        const { pixels } = await sampleRect(page, shot, [
          0,
          0,
          1,
          Math.floor(y + height) - top,
        ]);
        const fill = pixels[Math.floor(pixels.length / 2)]!;
        for (const pixel of pixels) {
          expect(cielabApart(pixel, ground)).toBeGreaterThan(SEEN_APART);
          if (open) expect(cielabApart(pixel, fill)).toBeLessThan(SEEN_APART);
        }
      });
    }
  },
);

test("Tier 2 target aim brackets stay distinct from closed Tier 1 keyboard focus rings", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Target rings",
      '<h1>Target rings</h1><button id="target">Review</button>',
    ),
  );
  await openPage(page, served.url);
  const target = page.locator("#target");
  await target.hover();
  await page.keyboard.down("Alt");
  await expect(target).toHaveAttribute("data-lf-aimed", "");
  const aim = await readMark(target);
  expect(aim).not.toBeNull();
  expect(aim!.style).toBe("solid");
  expect([1, 1.5]).toContain(aim!.width);
  expect(aim!.brackets).toBe(true);
  const aimedName = await controlName.call("named", target);
  expect((await ringsDrawn(page)).some((seen) => seen.who === aimedName)).toBe(false);

  await page.keyboard.up("Alt");
  await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
  await rendered(page);
  const ring = await currentLocationRing(page);
  expect(ring).not.toBeNull();
  expect(ring!.here).toBe(true);
  expect(ring!.pseudo).toBeNull();
  expect(ring!.who.startsWith("button")).toBe(true);
  expect(ring!.cuts).toEqual([]);
  expect(ring!.covers).toEqual([]);
  await expect(target).toHaveAttribute("data-lf-mark", /\bfocus\b/);
  const mark = await readMark(target);
  expect(mark?.width).toBe(2);
  expect(mark?.brackets).toBe(false);
});

test("reduced motion draws focus rings immediately with no running transitions", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 3 });
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await openPage(await context.newPage(), served.url);
  expect(
    await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches),
  ).toBe(true);
  await openThreads(page);
  await page.locator(".lf-fp-thread").first().focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");

  const seen = await page.evaluate(() => {
    const el = document.activeElement!;
    const cs = getComputedStyle(el);
    return {
      moving: el.getAnimations().map((a) => {
        const trans = a as Animation & {
          transitionProperty?: string;
          animationName?: string;
        };
        return trans.transitionProperty || trans.animationName || "animation";
      }),
      ring: [cs.outlineWidth, cs.outlineStyle, cs.outlineOffset] as const,
      want: cs.getPropertyValue("--lf-focus-ring").trim(),
    };
  });
  expect(seen.moving).toEqual([]);
  expect(seen.ring.slice(0, 2)).toEqual([seen.want.split(/\s+/)[0], "solid"]);
});

test("a question margin marker wears its single focus ring whole beside trace brackets", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Decision",
      `<lf-group id="decision" label="Ready?"><h2 id="decision-h">Ready?</h2>
        <p>Review the evidence before choosing.</p>
        <lf-options id="answer">
          <lf-option id="yes">Approve</lf-option>
          <lf-option id="no">Hold</lf-option>
        </lf-options>
      </lf-group>`,
    ),
  );
  await openPage(page, served.url);
  const marker = page.locator('.lf-margin-entry[data-lf-kinds="question"]');
  const decision = page.locator("#decision");
  await marker.hover();
  await expect(decision).toHaveAttribute("data-lf-traced", "");
  await page.mouse.move(0, 0);

  let reached = false;
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    if (await marker.evaluate((node) => node === document.activeElement)) {
      reached = true;
      break;
    }
  }
  expect(reached, "Tab did not reach the question's margin marker").toBe(true);
  await rendered(page);

  await expect(decision).toHaveAttribute("data-lf-traced", "");
  const trace = await readMark(decision);
  expect(trace).not.toBeNull();
  expect([1, 1.5]).toContain(trace!.width);
  expect(trace!.brackets).toBe(true);

  const drawn = await ringsDrawn(page);
  const markerName = await controlName.call("named", marker);
  expect(drawn.some((ring) => ring.who === markerName)).toBe(true);
  expect(ringFaults(drawn, "on the question's margin marker")).toEqual([]);
});

test("a scroller's continuation fade lifts for box marks without stripping nested fades", async ({
  page,
  serve,
}) => {
  const longLine = "x".repeat(240);
  const paragraphs = Array.from(
    { length: 30 },
    (_, i) => `<p>Paragraph ${i} carrying enough prose to overflow the deck.</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Scrollable deck",
      `<header><h1>Overflowing deck</h1></header>
      <lf-deck id="deck"><lf-group id="card" label="Card">
        <h2>Card</h2>
        <div id="nested" class="lf-scroll" style="max-width:240px;overflow-x:auto;white-space:nowrap">${longLine}</div>
        ${paragraphs}
      </lf-group></lf-deck>
      <footer><p>Foot</p></footer>`,
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  const deck = page.locator("#deck");
  const nested = page.locator("#nested");
  await expect(deck).toHaveAttribute("data-lf-more-below", "");
  await expect(nested).toHaveAttribute("data-lf-more-after", "");
  const maskOf = (loc: typeof deck) =>
    loc.evaluate((el) => getComputedStyle(el).maskImage);
  expect(await maskOf(deck)).not.toBe("none");
  expect(await maskOf(nested)).not.toBe("none");

  const commentInk = parseRgb(await tokenColor(page, "--lf-mark-ink"));
  const room = await deck.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).getPropertyValue("--lf-band-room")),
  );
  const bar = await page.locator("#deck .lf-deck-bar").boundingBox();
  expect(bar).not.toBeNull();
  const atX = bar!.x + bar!.width / 2;
  const atY = bar!.y + bar!.height / 2;

  await page.keyboard.down("Alt");
  await page.mouse.move(atX, atY);
  await expect(deck).toHaveAttribute("data-lf-aimed", "");
  expect(await maskOf(deck)).toBe("none");
  expect(await maskOf(nested)).not.toBe("none");
  const aimedEdges = await markEdges(page, "deck", commentInk, {
    left: room,
    right: room,
  });
  expect(Math.min(...aimedEdges.left)).toBeGreaterThanOrEqual(1);
  expect(Math.min(...aimedEdges.right)).toBeGreaterThanOrEqual(1);

  await page.mouse.click(atX, atY);
  await page.keyboard.up("Alt");
  await expect(deck).toHaveAttribute("data-lf-mark", /\bpending\b/);
  await expect(page.locator("#deck:focus-within")).toHaveCount(0);
  expect(await maskOf(deck)).toBe("none");
  expect(await maskOf(nested)).not.toBe("none");
  const pendingEdges = await markEdges(page, "deck", commentInk, {
    left: room,
    right: room,
  });
  expect(Math.min(...pendingEdges.left)).toBeGreaterThanOrEqual(1);
  expect(Math.min(...pendingEdges.right)).toBeGreaterThanOrEqual(1);

  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await expect(deck).not.toHaveAttribute("data-lf-mark", /.*/);
  await expect(page.locator("#deck:focus-within")).toHaveCount(0);
  expect(await maskOf(deck)).not.toBe("none");
});

test("projected focus marks suppress browser outline on SVG proxies while keeping HTML and author rings", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Projected focus",
      `<style>
        #authored:focus-visible { outline: 3px dashed rgb(120, 40, 160); }
      </style>
      <h1>Projected focus</h1>
      <svg class="lf-drawing" width="320" viewBox="0 0 320 90">
        <g id="box">
          <rect x="10" y="10" width="300" height="70" rx="7"
            fill="var(--lf-card)" stroke="var(--lf-rule)" />
          <text x="24" y="50" fill="var(--lf-ink)">Widget corner bars</text>
        </g>
      </svg>
      <p id="note">Plain paragraph whose focus mark stands on itself.</p>
      <p id="authored">Author-styled paragraph whose focus ring stays its own.</p>`,
    ),
  );
  await openPage(page, served.url);
  const okInk = await tokenColor(page, "--lf-ok");
  const draftField = page.locator(".lf-anchored-comment-box-draft leaf-text");

  // 1. SVG `<g>` projected onto its frame `<rect>`.
  const box = page.locator("#box");
  const frame = box.locator("rect");
  await box.click({ modifiers: ["Alt"] });
  await expect(draftField).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(box).toBeFocused();
  await expect(box).toHaveAttribute("data-lf-projected-mark", "");
  await expect(frame).toHaveAttribute("data-lf-mark", "focus");
  await rendered(page);
  expect(await box.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
  expect(await ringsDrawn(page)).toEqual([]);
  expect(
    await frame.evaluate((el) => [
      getComputedStyle(el).stroke,
      getComputedStyle(el).strokeWidth,
    ]),
  ).toEqual([okInk, "2px"]);

  // 2. HTML `<p>` wearing both `data-lf-projected-mark` and `data-lf-mark="focus"`.
  const note = page.locator("#note");
  await note.click({ modifiers: ["Alt"] });
  await expect(draftField).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(note).toBeFocused();
  await expect(note).toHaveAttribute("data-lf-projected-mark", "");
  await expect(note).toHaveAttribute("data-lf-mark", "focus");
  await rendered(page);
  expect(
    await note.evaluate((el) => [
      getComputedStyle(el).outlineStyle,
      getComputedStyle(el).outlineColor,
    ]),
  ).toEqual(["solid", okInk]);
  const drawn = await ringsDrawn(page);
  expect(drawn).toHaveLength(1);
  expect(drawn[0]?.focused).toBe(true);
  expect(ringFaults(drawn, "on #note")).toEqual([]);

  // 3. Page's own `:focus-visible` rule keeps precedence.
  const authored = page.locator("#authored");
  await authored.click({ modifiers: ["Alt"] });
  await expect(draftField).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(authored).toBeFocused();
  await expect(authored).toHaveAttribute("data-lf-projected-mark", "");
  await expect(authored).toHaveAttribute("data-lf-mark", "focus");
  await rendered(page);
  expect(
    await authored.evaluate((el) => [
      getComputedStyle(el).outlineStyle,
      getComputedStyle(el).outlineWidth,
      getComputedStyle(el).outlineColor,
    ]),
  ).toEqual(["dashed", "3px", "rgb(120, 40, 160)"]);
});

test("controls show keyboard focus without ringing pointer activation", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Focus routes",
      `
<h1 id="focus-heading">Focus routes</h1>
<p><button id="focus-button" type="button">Ordinary button</button></p>
<lf-tabs id="focus-tabs">
  <lf-tab id="focus-first" label="First">First panel.</lf-tab>
  <lf-tab id="focus-second" label="Second">Second panel.</lf-tab>
</lf-tabs>
<lf-group id="focus-decision" label="Which option?"><h2 id="focus-decision-h">Which option?</h2>
<lf-options id="focus-options">
  <lf-option id="focus-choice" for="focus-heading">Keep this option.</lf-option>
  <lf-option id="focus-peer" for="focus-heading">Keep another option.</lf-option>
</lf-options></lf-group>
<lf-shadow-focus id="focus-shadow"></lf-shadow-focus>
<lf-group id="focus-open-decision" label="Which other option?"><h2 id="focus-open-decision-h">Which other option?</h2>
<lf-options id="focus-open-options">
  <lf-option id="focus-open-choice">Keep this one.</lf-option>
  <lf-option id="focus-open-peer">Keep that one.</lf-option>
</lf-options></lf-group>
`,
    ),
    {
      files: pageWidgets(
        {
          "lf-shadow-focus": {
            description: "Shadow focus ring fixture.",
            attributes: { required: ["id"] },
            content: "markup",
            shadow: true,
          },
        },
        { "lf-shadow-focus.js": widgetFixture("shadow-ring-select") },
      ),
    },
  );
  await openPage(page, served.url);

  const outlineOf = (loc: Locator) =>
    loc.evaluate((el) => getComputedStyle(el).outlineStyle);

  const button = page.locator("#focus-button");
  const tab = page.getByRole("tab", { name: "First", exact: true });
  const choice = page.locator("#focus-choice .lf-pick");
  const shadowButton = page
    .locator("#focus-shadow")
    .getByRole("button", { name: "Shadow button", exact: true });

  for (const [control, carrier] of [
    [button, button],
    [tab, tab.locator(".lf-tab-name")],
    [choice, page.locator("#focus-choice")],
    [shadowButton, shadowButton],
  ] as const) {
    await control.click();
    await expect(control).toBeFocused();
    await rendered(page);
    expect(await outlineOf(carrier)).toBe("none");
    await expect(page.locator('[data-lf-mark~="focus"]')).toHaveCount(0);
    let drawn = await ringsDrawn(page);
    expect(
      drawn.filter((ring) => ring.sample),
      JSON.stringify(drawn),
    ).toEqual([]);
    expect(ringFaults(drawn, "after pointer arrival")).toEqual([]);

    // Return by sequential navigation to cover the tab list's roving stop and
    // the option row's carrier through a real keyboard arrival.
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
    await rendered(page);
    if (control === button) {
      await expect(button).toHaveAttribute("data-lf-mark", /\bfocus\b/);
    }
    expect(await outlineOf(carrier)).toBe("solid");
    drawn = await ringsDrawn(page);
    expect(
      drawn.filter((ring) => ring.sample),
      JSON.stringify(drawn),
    ).toHaveLength(1);
    expect(ringFaults(drawn, "after keyboard arrival")).toEqual([]);
  }

  // A neighbor under the shadow button's ring is clean above. A real cover at
  // the same point must still be reported when the screenshot confirms its paint.
  await shadowButton.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    const band = document.body.appendChild(document.createElement("div"));
    band.id = "shadow-ring-cover";
    band.style.cssText =
      "position: fixed; z-index: 99999; background: red;" +
      `left: ${b.left}px; top: ${b.top - Number.parseFloat(s.outlineOffset) - Number.parseFloat(s.outlineWidth)}px;` +
      `width: ${b.width}px; height: ${s.outlineWidth};`;
  });
  const covered = await currentLocationRing(page);
  expect(
    covered?.covers.some((cover) => cover.includes("top edge is under")),
    JSON.stringify(covered),
  ).toBe(true);
  await page.locator("#shadow-ring-cover").evaluate((el) => el.remove());

  expect(
    await outlineOf(page.locator("#focus-shadow")),
    "retargeting focus to the widget host drew a second ring around its button",
  ).toBe("none");

  // A question arrival focuses the decision, carrying a single Tier 1 focus ring.
  await page.keyboard.press("q");
  await expect(page.locator("#focus-open-decision")).toBeFocused();
  await rendered(page);
  const questionDrawn = await ringsDrawn(page);
  expect(
    questionDrawn.filter((ring) => ring.sample),
    `the arrived-at decision drew more than one focus ring: ${JSON.stringify(questionDrawn)}`,
  ).toHaveLength(1);

  const selectEl = page.locator("#focus-shadow ring-select");
  const combobox = selectEl.getByRole("combobox");
  const listbox = selectEl.locator('[part~="listbox"]');
  const first = selectEl.getByRole("option", {
    name: "First route",
    exact: true,
  });
  const second = selectEl.getByRole("option", {
    name: "Second route",
    exact: true,
  });

  const oneSelectRing = async (control: Locator, where: string) => {
    await expect(control).toBeFocused();
    await expect(control).toBeVisible();
    await rendered(page);
    const drawn = await ringsDrawn(page);
    expect(
      drawn.length === 1 && Boolean(drawn[0]?.sample),
      `${where}: ${JSON.stringify(drawn)}`,
    ).toBe(true);
    expect(ringFaults(drawn, where)).toEqual([]);
  };

  // The popup's options are slotted beside the combobox. Focus within the select
  // host must not ring both the combobox and an option outside its ancestry.
  await combobox.click();
  await oneSelectRing(first, "after opening the select");
  await page.keyboard.press("ArrowDown");
  await oneSelectRing(second, "after moving to the next option");
  await page.keyboard.press("Enter");
  await expect(selectEl).toHaveJSProperty("value", "second");
  await oneSelectRing(combobox, "after choosing an option");
  await expect(listbox).toBeHidden();
  await combobox.click();
  await oneSelectRing(second, "after reopening the select");
  await page.keyboard.press("Escape");
  await oneSelectRing(combobox, "after closing the select");
  await expect(listbox).toBeHidden();
  await selectEl.locator('[part~="clear-button"]').click();
  await expect(selectEl).toHaveJSProperty("value", null);
  await oneSelectRing(combobox, "after clearing the select");
  await shadowButton.click();
  await expect(shadowButton).toBeFocused();
  await rendered(page);
  expect(await ringsDrawn(page)).toEqual([]);
  expect(
    await outlineOf(selectEl.locator('[part~="combobox"]')),
    "the field kept its ring after focus left",
  ).toBe("none");
});

interface RingPlant {
  readonly name: string;
  readonly css: string;
  readonly fault: string | null;
}

/** Every way a ring can fail to be seen, planted on one control, and the fault the
 *  reader names, or null where the ring is whole. The runtime's sweeps pass when the
 *  reader finds nothing, so a blind reader would pass them all. */
const RING_PLANTS: readonly RingPlant[] = [
  { name: "a whole ring", css: "", fault: null },
  {
    name: "an ancestor's hidden overflow",
    css: "#holder { overflow: hidden }",
    fault: "left edge",
  },
  {
    name: "an ancestor's paint containment",
    css: "#holder { contain: paint }",
    fault: "left edge",
  },
  {
    name: "an ancestor's content-visibility",
    css: "#holder { content-visibility: auto }",
    fault: "left edge",
  },
  {
    name: "a fixed box over the ring",
    css: "#band { z-index: 9; left: -20px; top: -12px; width: 200px; height: 12px }",
    fault: "top edge is under",
  },
  {
    name: "a box the control paints across",
    css: `#control { position: relative; z-index: 1 }
      #band { left: -20px; top: -12px; width: 200px; height: 12px }`,
    fault: null,
  },
  {
    name: "a box in a context the control paints across",
    css: `#control { position: relative; z-index: 1 }
      #context { opacity: 0.99 }
      #band { z-index: 9; left: -20px; top: -12px; width: 200px; height: 12px }`,
    fault: null,
  },
  {
    name: "a box over a ring drawn inside its control",
    css: `#control { outline-offset: calc(-1 * var(--lf-focus-ring-w)); padding: 12px 24px }
      #band { z-index: 9; left: 0; top: 0; width: 200px; height: 4px }`,
    fault: "top edge",
  },
  {
    name: "a transparent reach inside the control",
    css: `#control { position: relative; padding: 12px 24px;
        outline-offset: calc(-1 * var(--lf-focus-ring-w)) }
      #reach { position: absolute; left: 12px; top: 0; bottom: 0; width: 4px }
      #reach::after { content: ""; position: absolute; inset: 0 100% 0 -12px }`,
    fault: null,
  },
  {
    name: "a painted reach inside the control",
    css: `#control { position: relative; padding: 12px 24px;
        outline-offset: calc(-1 * var(--lf-focus-ring-w)) }
      #reach { position: absolute; left: 12px; top: 0; bottom: 0; width: 4px }
      #reach::after { content: ""; position: absolute; inset: 0 100% 0 -12px;
        background: red }`,
    fault: "left edge",
  },
];

/** The same for a ring on a pseudo-element, whose box only Chromium's DevTools measures. */
const PSEUDO_RING_PLANTS: readonly RingPlant[] = [
  {
    name: "a pseudo-element's ring outside its control",
    css: `#control { outline: none }
      #control::after { content: ""; position: absolute; left: 80px; top: 80px;
        width: 120px; height: 30px; outline: var(--lf-focus-ring); outline-offset: -2px }`,
    fault: null,
  },
  {
    name: "a box over a pseudo-element's ring",
    css: `#control { outline: none }
      #control::after { content: ""; position: absolute; left: 80px; top: 80px;
        width: 120px; height: 30px; outline: var(--lf-focus-ring); outline-offset: -2px }
      #band { z-index: 9; left: 80px; top: 80px; width: 120px; height: 2px }`,
    fault: "top edge is under",
  },
];

/** Read `plants` in turn on one focused control, and return what plants a sheet there. */
async function readPlants(
  page: Page,
  serve: ServeFixture,
  plants: readonly RingPlant[],
): Promise<(css: string) => Promise<void>> {
  const served = await serve(
    leafPage(
      "Ring reader",
      `<h1>Ring reader</h1>
<div id="holder"><button id="control">Control<span id="reach"></span></button>
<div id="context"><div id="band"></div></div></div>
<p class="shadow">Words.</p>`,
      {
        head: `<style>
  #holder { position: relative; height: 200px }
  #control { outline: var(--lf-focus-ring); outline-offset: 2px }
  #context { position: absolute; inset: 0; pointer-events: none }
  #band { position: absolute; background: red; pointer-events: auto }
</style><style id="plant"></style>`,
      },
    ),
  );
  await openPage(page, served.url);
  await page.locator("#control").focus();
  const plant = (css: string) =>
    page.locator("#plant").evaluate((sheet, text) => {
      sheet.textContent = text;
    }, css);
  for (const { name, css, fault } of plants) {
    await test.step(name, async () => {
      await plant(css);
      const ring = await currentLocationRing(page);
      expect(ring, "the reader found no ring").not.toBeNull();
      const faults = [...ring!.cuts, ...ring!.covers];
      if (fault === null) expect(faults).toEqual([]);
      else
        expect(
          faults.some((said) => said.includes(fault)),
          `${faults}`,
        ).toBe(true);
    });
  }
  return plant;
}

test("the ring reader names each way a ring is cut, covered or missing", async ({
  page,
  serve,
}) => {
  const plant = await readPlants(page, serve, RING_PLANTS);

  // A ring cast as a shadow counts, and a lift, a wash or a wider band does not.
  for (const [shadow, cut] of [
    ["0 2px 8px var(--lf-shade)", null],
    ["inset var(--lf-focus-shadow)", null],
    ["0 0 0 calc(var(--lf-focus-ring-w) + 1px) var(--lf-ok)", null],
    ["var(--lf-focus-shadow)", "bottom edge"],
  ] as const) {
    await plant(`.shadow { position: fixed; left: 40px; bottom: 0; width: 120px;
      height: 30px; margin: 0; box-shadow: ${shadow} }`);
    const cast = (await ringsDrawn(page)).find(
      (seen) => seen.here && seen.who.includes("shadow"),
    );
    if (cut === null) expect(cast, shadow).toBeUndefined();
    else
      expect(
        cast?.cuts.some((said) => said.includes(cut)),
        shadow,
      ).toBe(true);
  }

  expect(await focusRings.call("seenStop", page)).toBeNull();
  await plant("#control { outline: none !important }");
  expect(await focusRings.call("seenStop", page)).toContain("button#control");
});

test("the ring reader measures a pseudo-element's ring where it is drawn", async ({
  page,
  serve,
}) => {
  await readPlants(page, serve, PSEUDO_RING_PLANTS);
});
