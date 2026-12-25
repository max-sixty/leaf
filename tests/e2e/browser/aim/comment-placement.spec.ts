/** Where an aimed or selected comment's box stands: the side it keeps as its words grow,
 *  the edges it holds, the window it stays inside, and when it chooses a side again. */
import type { Locator, Page } from "playwright/test";
import { openDevtools, selectionField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { QUESTIONS_PAGE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  oneFrame,
  openPage,
  panelSettled,
  panelTab,
  rendered,
  resized,
  scrollSettled,
  sending,
  waitUntilReady,
} from "../../harness/waits.ts";
import { MARGIN_EDITOR_ROOTS } from "../drafts/helpers.ts";
import { expectNear } from "../margin/helpers.ts";
import { boxOf, HOLD_MOTION, rep } from "../widgets/helpers.ts";
import {
  altClick,
  anchoredBox,
  COMMENT_BAR,
  COMMENT_FIELD,
  dragWords,
  openCompactComment,
  openReleaseNotes,
  openSource,
  scrollTopTo,
  scrollWrites,
  shownWindow,
} from "./helpers.ts";

test.use({ watchShifts: false });

const FRAME = `${COMMENT_BAR} .lf-compose-field`;
const LOW_PASSAGE = leafPage(
  "A low passage",
  '<div style="height: 1200px"></div>' +
    '<p id="passage">This passage has room beside it for a response.</p>' +
    '<div style="height: 700px"></div>',
);

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
const placementOf = (page: Page) =>
  page.locator(COMMENT_BAR).getAttribute("data-lf-placement");
const numbered = (count: number, words = "") =>
  rep(count, (n) => `Line ${n}${words}`, "\n");

/** Whether the field holds more than it shows. */
const overflows = (field: Locator) =>
  field.evaluate((node) => node.scrollHeight > node.clientHeight);
const untilOverflows = (field: Locator) =>
  expect.poll(() => overflows(field)).toBe(true);

/** Where the comment box's held inline edge stands. */
async function heldX(page: Page, box: { x: number; width: number }): Promise<number> {
  const edge = await anchoredBox.call("heldEdge", page);
  return edge === "left" ? box.x : box.x + box.width;
}

const typeface = (locator: Locator) =>
  locator.evaluate((node) => {
    const { fontFamily, fontSize } = getComputedStyle(node);
    return { fontFamily, fontSize };
  });

test("a compact comment carries its box into the inline thread", async ({
  page,
  serve,
}) => {
  await page.addInitScript(HOLD_MOTION);
  const served = await openSource(page, serve, LONG_PAGE, 1440, 900);
  const target = page.locator("#p10");
  await target.scrollIntoViewIfNeeded();
  await altClick(target);
  const field = await openCompactComment(page);
  const compact = await typeface(field);
  // One line of words and the frame's padding on either side, inside its one-pixel edge
  // (browser/AGENTS.md, "Shared containers determine control dimensions").
  const frame = page.locator(FRAME);
  expect((await boxOf(frame)).height).toBe(
    await frame.evaluate((box) => {
      const style = getComputedStyle(box);
      const px = (name: string) => parseFloat(style.getPropertyValue(name));
      return px("--lf-line") + 2 * px("--lf-thread-pad") + 2;
    }),
  );
  const words = "Carry this comment into its thread.";
  await writeField(field, words);

  // Margin repaints still pending as the comment is sent must not keep its card away.
  await page.evaluate(() => {
    const state = Object.assign(window, { __lfRenderCycles: 0, __lfForceRender: true });
    const again = () => {
      if (!state.__lfForceRender) return;
      state.__lfRenderCycles += 1;
      dispatchEvent(new Event("resize"));
      requestAnimationFrame(again);
    };
    requestAnimationFrame(again);
  });
  await page.waitForFunction(() => Reflect.get(window, "__lfRenderCycles") > 0);
  await sending(page, "the compact comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const admitted = (await served.readEvents()).filter(
    (e) => e["kind"] === "comment" && e["text"] === words,
  );
  expect(admitted).toHaveLength(1);

  const preview = page.locator(".lf-margin-preview");
  await expect(preview).toBeVisible();
  await page.evaluate(() => Object.assign(window, { __lfForceRender: false }));
  await expect(preview.getByText(words)).toBeVisible();
  const thread = preview.locator(".lf-page-thread");
  await expect(thread).toBeFocused();
  await expect(thread).toHaveAttribute("data-lf-thread", String(admitted[0]!["id"]));
  const message = preview.locator(".lf-msg-body").first();
  await expect(message).toHaveText(words);
  expect(await typeface(message)).toEqual(compact);
});

// 900 leaves the box no side lane, so it takes the vertical route; at 1200 the root's
// margin can put it 40px left of its lane, over the item.
for (const width of [900, 1200]) {
  test(`an aimed comment keeps its place with Questions open (${width})`, async ({
    page,
    serve,
  }) => {
    // The page positions its root, its body and its divs, and its status against the
    // body, so a coordinate plane that moved would show.
    const source = QUESTIONS_PAGE.replace(
      "</head>",
      "<style>html { position: relative; margin-left: 40px; " +
        "border-left: 30px solid transparent; } " +
        "body, div { position: relative; } " +
        "footer { position: absolute; top: 0; left: 0; }</style></head>",
    ).replace("</body>", "<footer>Draft</footer></body>");
    await openSource(page, serve, source, width, 900);
    const target = page.locator("#lq-keep");
    // The open queue covers the center, so the pointer keeps to the exposed start.
    await target.hover({ position: { x: 12, y: 12 } });
    await page.keyboard.down("Alt");
    const aimed = page.locator("[data-lf-aimed]");
    await expect(aimed).toHaveId("lq-keep");
    // Opened by script, so the pointer stays on the target as the view arrives.
    await page.locator(".lf-fp-leaf").evaluate((node: HTMLElement) => node.click());
    await panelSettled(page, true, "threads");
    await (
      await panelTab(page, "Questions")
    ).evaluate((node: HTMLElement) => node.click());
    await panelSettled(page, true, "work-list");
    await expect(aimed).toHaveId("lq-keep");
    const [status, body] = await page.evaluate(() => [
      document.querySelector("body > footer")!.getBoundingClientRect().left,
      document.body.getBoundingClientRect().left,
    ]);
    expect(status).toBe(body);
    expect(status).toBeGreaterThan(0);

    await target.click({ position: { x: 12, y: 12 } });
    await page.keyboard.up("Alt");
    const box = await boxOf(await openCompactComment(page));
    const item = await boxOf(target);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(
      item.x < box.x + box.width &&
        box.x < item.x + item.width &&
        item.y < box.y + box.height &&
        box.y < item.y + item.height,
      JSON.stringify({ item, box }),
    ).toBe(false);
  });
}

for (const width of [1440, 390]) {
  test(`a growing text comment keeps its side and the page still (${width})`, async ({
    page,
    serve,
  }) => {
    await openSource(
      page,
      serve,
      leafPage(
        "Comment placement",
        '<h1>Comment placement</h1><div style="height: 50vh"></div>' +
          '<p id="passage">A short phrase begins a ' +
          "paragraph with enough surrounding words to expose a field placed over " +
          "the rest of the same line. Those surrounding words still belong to the " +
          "passage being reviewed, even when the comment names only a few of them.</p>" +
          '<p id="after">The following paragraph stays in ordinary reading flow.</p>' +
          '<div style="height: 100vh"></div>',
      ),
      width,
      900,
    );
    const passage = page.locator("#passage");
    await dragWords(page, passage, 2, 13);
    const field = page.locator(COMMENT_FIELD);
    await expect(field).toBeVisible();
    await field.click();
    const compact = await boxOf(field);
    const placement = await placementOf(page);
    const before = await scrollY(page);
    const words = await boxOf(passage);
    expect(
      compact.x + compact.width <= words.x ||
        compact.x >= words.x + words.width ||
        compact.y + compact.height <= words.y ||
        compact.y >= words.y + words.height,
      JSON.stringify({ compact, words }),
    ).toBe(true);
    await writeField(field, "test\n");
    const content = numbered(
      20,
      ": every word of this longer comment needs to remain readable.",
    );
    await writeField(field, content);
    await expect(field).toHaveJSProperty("value", content);
    await rendered(page);
    const expanded = await boxOf(field);
    expect(await placementOf(page)).toBe(placement);
    expect(await scrollY(page)).toBe(before);
    expect(expanded.width).toBeGreaterThanOrEqual(compact.width);
    expect(expanded.height).toBeGreaterThan(compact.height * 5);
    expect(expanded.x).toBeGreaterThanOrEqual(0);
    expect(expanded.x + expanded.width).toBeLessThanOrEqual(width);
    expect(expanded.y).toBeGreaterThanOrEqual(0);
    expect(expanded.y + expanded.height).toBeLessThanOrEqual(900);
    expect(
      await field.evaluate((el) =>
        parseFloat(getComputedStyle(el).borderTopLeftRadius),
      ),
    ).toBeLessThanOrEqual(compact.height / 2);
    await page.mouse.move(8, 450);
    await page.mouse.wheel(0, 300);
    await page.waitForFunction(() => window.scrollY >= 300);
    await expect(field).toHaveJSProperty("value", content);
    await writeField(field, "Brief");
    await expect(field).toHaveJSProperty("value", "Brief");
    // Firefox hands Playwright a box's edges in float32.
    expectNear((await boxOf(field)).height, compact.height, 0.01);
  });
}

test("a text comment chooses above when the page has more room there", async ({
  page,
  serve,
}) => {
  const passage =
    "A passage near the end of its page has more reachable room above it. " +
    "Its full block must keep the same room while the viewport clips it. ".repeat(12);
  // Wide enough for cards: a narrower window stands the box by the words alone.
  await openSource(
    page,
    serve,
    leafPage(
      "Comment above",
      `<div style="height: 100vh"></div><p id="passage">${passage}` +
        '</p><div style="height: 740px"></div>',
    ),
    700,
    900,
  );
  const paragraph = page.locator("#passage");
  await paragraph.evaluate((node: HTMLElement) =>
    scrollTo({ top: node.offsetTop - 300 }),
  );
  await rendered(page);
  await dragWords(page, paragraph, 2, 18);
  const field = page.locator(COMMENT_FIELD);
  await expect(field).toBeVisible();
  await field.click();
  const bar = page.locator(COMMENT_BAR);
  await expect(bar).toHaveAttribute("data-lf-placement", "top-start");
  const before = await scrollY(page);

  await writeField(
    field,
    numbered(40, ": the whole comment remains above its passage."),
  );
  await rendered(page);
  await expect(bar).toHaveAttribute("data-lf-placement", "top-start");
  expect(await scrollY(page)).toBe(before);
  const grown = (await boxOf(bar)).y;
  // A scroll holds the box inside the window until the paragraph it stands over leaves
  // (comment-placement.js).
  const foot = await page.evaluate(
    () => document.scrollingElement!.scrollHeight - innerHeight,
  );
  expect(foot - before).toBeGreaterThan(450);
  await page.mouse.move(8, 450);
  let last = before;
  for (let step = Math.ceil((foot - before) / 150); step > 0; step -= 1) {
    await page.mouse.wheel(0, 150);
    await page.waitForFunction((at) => window.scrollY > at, last);
    await scrollSettled(page);
    await expect(bar).toBeVisible();
    last = await scrollY(page);
  }
  const { y, height } = await boxOf(paragraph);
  expect(y).toBeLessThan(48);
  expect(y + height).toBeGreaterThan(0);
  await expect(bar).toHaveAttribute("data-lf-plane", "window");
  expectNear((await boxOf(bar)).y, grown, 1);
  await expect(field).toBeFocused();
});

test("a comment on a scrolled-away paragraph returns with Resume", async ({
  page,
  serve,
}) => {
  // Wide enough that the column leaves a margin the bar fits in.
  await openSource(
    page,
    serve,
    leafPage(
      "Scrolled-away passage",
      '<h1>Scrolled-away passage</h1><p id="passage">A short phrase begins a ' +
        "paragraph with enough surrounding words that a field seated beside the " +
        "selection alone would stand inside the column rather than beside it.</p>" +
        rep(
          30,
          (n) =>
            `<p id="p${n}">Paragraph ${n} carries enough ordinary reading text to be ` +
            "covered by a field that wandered into the column while the user scrolled " +
            "past the passage the comment was written about.</p>",
        ) +
        '<div style="height: 100vh"></div>',
    ),
    1440,
    900,
  );
  await dragWords(page, page.locator("#passage"), 2, 13);
  const field = page.locator(COMMENT_FIELD);
  await expect(field).toBeVisible();
  await field.click();
  const words = "A short note.\nSecond line.\nThird line.";
  await writeField(field, words);

  await page.mouse.move(8, 450);
  await page.mouse.wheel(0, 900);
  await page.waitForFunction(
    () =>
      window.scrollY >= 900 &&
      document.getElementById("passage")!.getBoundingClientRect().bottom < 0,
  );
  await scrollSettled(page);
  await expect(field).not.toBeInViewport({ ratio: 1 });
  await expect(page.locator(COMMENT_BAR)).toHaveAttribute("data-lf-plane", "page");

  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", words);
  await expect(field).toBeInViewport({ ratio: 1 });
});

test("a growing comment is independent of page controls", async ({ page, serve }) => {
  // The comment begins beside Console with its target's margin actions immediately below
  // it, which the box may stand over: taking them away must not move it.
  await openReleaseNotes(page, serve, 1337, 386);
  await page.evaluate(() => {
    location.hash = "#rn-console-why";
  });
  await rendered(page);
  await altClick(page.locator("#rn-console-why"));
  const field = await openCompactComment(page);
  const bar = page.locator(COMMENT_BAR);
  const read = async () => ({ ...(await boxOf(bar)), scroll: await scrollY(page) });
  const expectSamePlace = (
    a: Awaited<ReturnType<typeof read>>,
    b: Awaited<ReturnType<typeof read>>,
  ) => {
    expectNear(a.x, b.x, 1);
    expectNear(a.y + a.scroll, b.y + b.scroll, 1);
    expectNear(a.width, b.width, 1);
    expectNear(a.height, b.height, 1);
  };
  const expectInWindow = async (box: { y: number; height: number }) => {
    const { top } = await shownWindow.call("bounds", page, 0);
    expect(box.y).toBeGreaterThanOrEqual(top);
    expect(box.y + box.height).toBeLessThanOrEqual(378);
  };
  const compact = await read();
  const placement = await placementOf(page);
  const compactHeight = (await boxOf(field)).height;
  await writeField(field, "easato".repeat(30));
  await page.waitForFunction(
    ([selector, height]) => {
      const node = document.querySelector(selector)!;
      return node.clientHeight === node.scrollHeight && node.clientHeight > height;
    },
    [COMMENT_FIELD, compactHeight] as const,
  );
  // The field grows by CSS from the foot the bar stands on; placement takes the grown bar
  // back inside the boundary on the render that follows.
  await rendered(page);
  const grown = await read();
  expect(await placementOf(page)).toBe(placement);
  expectNear(await heldX(page, grown), await heldX(page, compact), 1);
  await expectInWindow(grown);

  const peers = await bar.evaluateHandle((node) => {
    const at = node.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>("[data-lf-offer]")].filter(
      (peer) => {
        const r = peer.getBoundingClientRect();
        return (
          !peer.closest(".lf-chrome") &&
          r.width > 0 &&
          r.height > 0 &&
          r.width <= 64 &&
          r.height <= 64 &&
          at.left < r.right &&
          r.left < at.right &&
          at.top < r.bottom &&
          r.top < at.bottom
        );
      },
    );
  });
  expect(
    await peers.evaluate((nodes) => nodes.length),
    "no margin control stands under the editor",
  ).toBeGreaterThan(0);
  const priors = await peers.evaluate((nodes) => {
    const displays = nodes.map((node) => node.style.display);
    for (const node of nodes) node.style.display = "none";
    dispatchEvent(new Event("resize"));
    return displays;
  });
  await rendered(page);
  expectSamePlace(await read(), grown);
  await peers.evaluate((nodes, displays) => {
    for (const [at, node] of nodes.entries()) node.style.display = displays[at]!;
    dispatchEvent(new Event("resize"));
  }, priors);
  await peers.dispose();

  await writeField(field, "A bounded draft remains reachable. ".repeat(200));
  await untilOverflows(field);
  await rendered(page);
  await expectInWindow(await read());
  expect(await placementOf(page)).toBe(placement);
  expect(await overflows(field)).toBe(true);
  const scrolled = await field.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
    return node.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);
  // The field's scroll queues placement, whose measure of natural growth must not put
  // the user back on the first line of the draft.
  await rendered(page);
  expect(await field.evaluate((node) => node.scrollTop)).toBe(scrolled);
  await writeField(field, "Short again");
  await rendered(page);
  expectSamePlace(await read(), compact);
});

/** Where the side comment and what it holds stand: the bar's edges, the field's top and
 *  its scroll (the first line stands at that top only while the field is unscrolled), and
 *  Send's top. */
const sideComment = (page: Page) =>
  page.locator(COMMENT_BAR).evaluate((node) => {
    const bar = node.getBoundingClientRect();
    const field = node.querySelector(".lf-response-control")!;
    const at = field.getBoundingClientRect();
    return {
      top: bar.top,
      bottom: bar.bottom,
      field: at.top,
      height: at.height,
      scrolled: field.scrollTop,
      send: node.querySelector(".lf-compose-submit")!.getBoundingClientRect().top,
    };
  });

test("a side comment near the window's foot holds its foot and grows up", async ({
  page,
  serve,
}) => {
  await openSource(page, serve, LOW_PASSAGE, 1440, 900);
  // This margin stands beside the panel, so its frame can reach the window foot.
  const foot = 900 - 8;
  const passage = page.locator("#passage");
  await scrollTopTo(page, passage, foot - 200);
  await altClick(passage);
  const field = await openCompactComment(page);
  const bar = page.locator(COMMENT_BAR);
  expect(await placementOf(page)).toBe("right-start");
  expect(await shownWindow.call("footAcross", bar, 8)).toBe(foot);
  const resting = await sideComment(page);
  expect(resting.bottom).toBeLessThan(foot - 20);
  await writeField(field, numbered(6));
  await rendered(page);
  const risen = await sideComment(page);
  expectNear(risen.bottom, resting.bottom, 1);
  expect(risen.top).toBeLessThan(resting.top - 20);
  expect(risen.scrolled).toBe(0);
  await writeField(field, numbered(80));
  await rendered(page);
  expect(await overflows(field)).toBe(true);
  expect((await sideComment(page)).bottom).toBeLessThanOrEqual(foot + 0.5);
});

/** Where the side comment's outline is drawn, its first line of words and Send's foot. */
const drawnComment = (page: Page) =>
  page.locator(FRAME).evaluate((frame) => {
    const at = frame.getBoundingClientRect();
    const roots = Reflect.get(window, "marginEditorRoots") as WeakMap<
      Element,
      ShadowRoot
    >;
    const words = roots
      .get(document.querySelector(".lf-response-control")!)!
      .querySelector(".cm-line")!;
    const send = document.querySelector(".lf-anchored-comment-box .lf-compose-submit")!;
    return {
      top: at.top,
      foot: at.bottom,
      words: words.getBoundingClientRect().top,
      send: send.getBoundingClientRect().bottom,
      motions: frame.getAnimations().length,
    };
  });

test("a side comment's words and Send keep to its edges as lines come and go", async ({
  page,
  serve,
}) => {
  await page.addInitScript(MARGIN_EDITOR_ROOTS);
  await openSource(page, serve, LOW_PASSAGE);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await resized(page, 1440, 900);
  const passage = page.locator("#passage");
  await scrollTopTo(page, passage, 900 - 260);
  await altClick(passage);
  await openCompactComment(page, "Line 0");
  const bar = page.locator(COMMENT_BAR);
  const foot = await shownWindow.call("footAcross", bar, 8);
  // Lines until one more takes the box past the window's foot.
  for (let line = 1; ; line += 1) {
    const box = await boxOf(bar);
    if (box.y + box.height + 21 > foot) break;
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type(`Line ${line}`);
    await rendered(page);
  }

  type Drawn = Awaited<ReturnType<typeof drawnComment>>;
  /** Press `key`, wait until the frame's `edge` has moved past `was` that way, and
   *  require its words and Send to hold their distances from its edges untweened. */
  const press = async (key: string, edge: "top" | "bottom", way: 1 | -1) => {
    await rendered(page);
    const stood = await drawnComment(page);
    await page.keyboard.press(key);
    await page.waitForFunction(
      ([selector, side, sign, was]) =>
        (document.querySelector(selector)!.getBoundingClientRect()[side] - was) * sign >
        0.5,
      [FRAME, edge, way, edge === "top" ? stood.top : stood.foot] as const,
    );
    if (edge === "top") await oneFrame(page);
    const now = await drawnComment(page);
    expect(now.motions).toBe(0);
    const inset = (at: Drawn) => [at.words - at.top, at.foot - at.send] as const;
    expectNear(inset(now)[0], inset(stood)[0], 1, { stood, now });
    expectNear(inset(now)[1], inset(stood)[1], 1, { stood, now });
    return { stood, now };
  };

  await press("Shift+Enter", "top", -1);
  // At the window's foot, Backspace lowers the top edge and words in one frame too.
  await press("Backspace", "top", 1);
  // Back on its top edge, well clear of the window's foot, Backspace keeps the words
  // still and raises the foot and Send in one frame.
  await scrollTopTo(page, passage, 120);
  await scrollSettled(page);
  await rendered(page);
  await page.keyboard.press("Shift+Enter");
  const { stood, now } = await press("Backspace", "bottom", -1);
  expectNear(now.words, stood.words, 1);
});

test("a ring the comment box wears moves with it as lines go", async ({
  page,
  serve,
}) => {
  await openSource(page, serve, LONG_PAGE);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await resized(page, 1440, 900);
  await altClick(page.locator("#p2"));
  const field = await openCompactComment(page, "Line 0");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("x");
  await rendered(page);
  const ring = () =>
    page.locator(FRAME).evaluate((node) => {
      const { outlineColor, content } = getComputedStyle(node, "::after");
      return { outlineColor, content };
    });
  const worn = (await ring()).outlineColor;
  expect(worn).not.toBe("rgba(0, 0, 0, 0)");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await rendered(page);
  expect((await ring()).outlineColor).toBe(worn);
  await page.keyboard.press("Tab");
  await expect(field).not.toBeFocused();
  expect((await ring()).content).toBe("none");
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  expect((await ring()).outlineColor).toBe(worn);
});

for (const change of ["widens", "takes a line"] as const) {
  test(`a key that changes the comment box draws it at once (${change})`, async ({
    page,
    serve,
  }) => {
    await openSource(
      page,
      serve,
      leafPage(
        "A passage with room",
        '<p id="passage">This passage has room around it for a response.</p>',
      ),
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // Wide enough for the box to stand right of the passage, with room to widen.
    await resized(page, 1728, 800);
    await altClick(page.locator("#passage"));
    const frame = page.locator(FRAME);
    const size = change === "widens" ? "width" : "height";
    if (change === "widens") {
      await openCompactComment(page);
      const least = (await boxOf(frame)).width;
      // Words until the box has begun to widen past its least width.
      for (const word of "the window is too short for what we see in practice".split(
        " ",
      )) {
        await page.keyboard.type(`${word} `);
        await rendered(page);
        if ((await boxOf(frame)).width > least + 0.5) break;
      }
      expect((await boxOf(frame)).width).toBeGreaterThan(least + 0.5);
    } else {
      await openCompactComment(page, "The first line");
      await rendered(page);
    }
    const was = (await boxOf(frame))[size];
    if (change === "takes a line") await page.keyboard.press("Shift+Enter");
    await page.keyboard.press("q");
    await page.waitForFunction(
      ([selector, side, before]) =>
        document.querySelector(selector)!.getBoundingClientRect()[side] > before + 0.5,
      [FRAME, size, was] as const,
    );
    await oneFrame(page);
    expect(await frame.evaluate((node) => node.getAnimations().length)).toBe(0);
  });
}

test("a comment near the bottom grows up before it scrolls", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "A low target",
      '<div style="height: 620px"></div><p id="low">' +
        "This paragraph is near the bottom of the viewport.</p>" +
        '<div style="height: 420px"></div>',
    ),
    800,
    360,
  );
  const target = page.locator("#low");
  await scrollTopTo(page, target, 280);
  await altClick(target);
  const field = await openCompactComment(page);
  const bar = page.locator(COMMENT_BAR);
  const compact = await boxOf(bar);
  const compactTarget = await boxOf(target);
  const placement = await placementOf(page);
  const { top: ceiling } = await shownWindow.call("bounds", page, 8);
  expect(compact.y).toBeGreaterThan(ceiling + 20);
  await writeField(field, numbered(50, ": the whole draft remains reachable."));
  await untilOverflows(field);
  const box = await boxOf(bar);
  expect(box.y).toBeGreaterThanOrEqual(ceiling);
  expect(box.y + box.height).toBeLessThanOrEqual(352);
  expect(box.y).toBeLessThan(compact.y - 20);
  expectNear(await heldX(page, box), await heldX(page, compact), 1);
  expect(await placementOf(page)).toBe(placement);
  await writeField(field, "Short again");
  await rendered(page);
  const returned = await boxOf(bar);
  expectNear(returned.x, compact.x, 1);
  expectNear(returned.y - (await boxOf(target)).y, compact.y - compactTarget.y, 1);
});

test("a comment uses the viewport when its target fills the vertical lane", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "A section target",
      '<section id="target" style="min-height: 150vh">' +
        "<h2>The section begins at the top of the reading band</h2>" +
        "<p>Its content continues past the bottom of the viewport.</p>" +
        '<div style="height: 480px"></div></section>',
    ),
    511,
    336,
  );
  await altClick(page.locator("#target"), { x: 200, y: 25 });
  const field = await openCompactComment(page);
  expect(["top-start", "bottom-start"]).toContain(await placementOf(page));
  await writeField(field, numbered(3, ": keep the draft visible."));
  await rendered(page);
  expect(await overflows(field)).toBe(false);
  expect(await field.evaluate((node) => node.clientHeight)).toBeGreaterThan(60);

  await writeField(field, numbered(40, ": keep the draft reachable."));
  await untilOverflows(field);
  // The field's growth to its cap queues one more reveal of the caret at the end, which
  // runs at the field's next scroll; let it run before scrolling the field to its top, or
  // it scrolls the field back down and the wheel below moves the page.
  await rendered(page);
  const box = await boxOf(page.locator(COMMENT_BAR));
  const { top } = await shownWindow.call("bounds", page, 0);
  expect(box.y).toBeGreaterThanOrEqual(top);
  expect(box.y + box.height).toBeLessThanOrEqual(328);

  await field.evaluate((node) => {
    node.scrollTop = 0;
  });
  await field.click({ position: { x: 20, y: 20 } });
  const fieldAt = () => field.evaluate((node) => node.scrollTop);
  const before = await fieldAt();
  const pageAt = await scrollY(page);
  await page.mouse.wheel(0, 180);
  await expect.poll(fieldAt).toBeGreaterThan(before);
  expect(await scrollY(page)).toBe(pageAt);
});

test("a long comment stays in view when its target fills the viewport", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "A tall target",
      '<p id="tall" style="min-height: 150vh; margin: 0">' +
        "A tall paragraph occupies all the available reading space.</p>",
    ),
    700,
    360,
  );
  await page.evaluate(() => scrollBy({ top: 80, behavior: "instant" }));
  await rendered(page);
  const target = page.locator("#tall");
  await altClick(target, { x: 20, y: 90 });
  const field = await openCompactComment(page);
  await writeField(field, numbered(50, ": the whole draft remains reachable."));
  await rendered(page);
  const { top } = await shownWindow.call("bounds", page, 0);
  const lane = await boxOf(target);
  expect(lane.y, "the target must leave no adjacent rail").toBeLessThanOrEqual(top);
  expect(lane.y + lane.height).toBeGreaterThanOrEqual(352);
  const box = await boxOf(field);
  expect(box.y).toBeGreaterThanOrEqual(top);
  expect(box.y + box.height).toBeLessThanOrEqual(352);
  expect(await overflows(field)).toBe(true);
});

test("a comment rechooses after its target's width reflows", async ({
  page,
  serve,
}) => {
  await openReleaseNotes(page, serve, 700, 600);
  const target = page.locator("#rn-console-why");
  await altClick(target, { x: 20, y: 10 });
  const field = await openCompactComment(page);
  const words = "Keep this comment connected while its paragraph changes width.";
  await writeField(field, words);
  await rendered(page);
  const bar = page.locator(COMMENT_BAR);
  await expect(bar).toHaveAttribute("aria-label", /^Respond to paragraph/);
  expect(["top-start", "bottom-start"]).toContain(await placementOf(page));

  await target.evaluate((node: HTMLElement) => {
    node.style.width = "180px";
  });
  await expect(bar).toHaveAttribute("data-lf-placement", "right-start");
  const after = await boxOf(bar);
  const at = await boxOf(target);
  expect(after.x).toBeGreaterThanOrEqual(at.x + at.width + 5);
  await expect(field).toHaveJSProperty("value", words);
});

test("a draft below its passage keeps its lane whatever it holds", async ({
  page,
  serve,
}) => {
  await openReleaseNotes(page, serve, 700, 600);
  await altClick(page.locator("#rn-console-why"), { x: 20, y: 10 });
  const field = await openCompactComment(page);
  const bar = page.locator(COMMENT_BAR);
  await rendered(page);
  expect(["top-start", "bottom-start"]).toContain(await placementOf(page));
  const draft =
    "A draft long enough that its own width would widen the bar it opens in.";
  await writeField(field, draft);
  await rendered(page);
  const typed = await boxOf(bar);

  // The bar's first measured width is the restored draft's, which must not choose a lane
  // the same words typed into an empty field didn't get.
  await page.reload();
  await waitUntilReady(page);
  await expect(field).toHaveJSProperty("value", draft);
  expect(["top-start", "bottom-start"]).toContain(await placementOf(page));
  await rendered(page);
  const restored = await boxOf(bar);
  expectNear(restored.x, typed.x, 1);
  expectNear(restored.width, typed.width, 1);
});

// A transform on the target itself and one on a box around it: how a transform reaches
// the target's computed style is nothing the placement reads.
for (const moved of ["#p10", "main"]) {
  test(`a side comment rechooses its rail after horizontal motion of ${moved}`, async ({
    page,
    serve,
  }) => {
    await openSource(page, serve, LONG_PAGE, 1440, 800);
    const target = page.locator("#p10");
    await altClick(target);
    const field = await openCompactComment(page);
    const words = "Keep this comment connected when its paragraph moves.";
    await writeField(field, words);
    const bar = page.locator(COMMENT_BAR);
    await expect(bar).toHaveAttribute("data-lf-placement", "right-start");
    await page.locator(moved).evaluate((node: HTMLElement) => {
      node.style.transform = "translateX(600px)";
    });
    await expect(bar).toHaveAttribute("data-lf-placement", "left-start");
    const after = await boxOf(bar);
    expect(after.x + after.width).toBeLessThanOrEqual((await boxOf(target)).x - 5);
    await expect(field).toHaveJSProperty("value", words);
    const writes = await scrollWrites(page, [5, 5, -5, 5]);
    expect(
      writes.filter((write) =>
        write.target.some((step) => step.includes("lf-anchored-comment-box")),
      ),
    ).toEqual([]);
  });
}

test("a comment rechooses its side after its target moves vertically", async ({
  page,
  serve,
}) => {
  await openReleaseNotes(page, serve, 700, 600);
  const target = page.locator("#rn-console-why");
  await altClick(target, { x: 20, y: 10 });
  const field = await openCompactComment(page);
  const words = "Keep this comment connected when its paragraph moves vertically.";
  await writeField(field, words);
  const bar = page.locator(COMMENT_BAR);
  await expect(bar).toHaveAttribute("aria-label", /^Respond to paragraph/);
  await expect(bar).toHaveAttribute("data-lf-placement", /^(top|bottom)-start$/);
  const over = (await placementOf(page)) === "top-start";

  // Keep the whole attachment visible, so the box chooses a side beside it rather than
  // leaving the window with it. A resize then asks for the side again.
  const bounds = await shownWindow.call("bounds", page, 8);
  await target.evaluate(
    (node: HTMLElement, [shown, up]) => {
      const box = node.getBoundingClientRect();
      const top = up ? shown.top + 8 : shown.bottom - box.height - 8;
      node.style.transform = `translateY(${top - box.top}px)`;
    },
    [bounds, over] as const,
  );
  await resized(page, 700, 601);
  await expect(bar).toHaveAttribute(
    "data-lf-placement",
    over ? "bottom-start" : "top-start",
  );
  const at = await boxOf(target);
  const after = await boxOf(bar);
  if (over) expect(after.y).toBeGreaterThanOrEqual(at.y + at.height + 5);
  else expect(after.y + after.height).toBeLessThanOrEqual(at.y - 5);
  await expect(field).toHaveJSProperty("value", words);
});

// The user chose growing down over holding the foot and raising the words above it: what
// they have written stays where they wrote it, and Enter sends, so no hand chases Send.
for (const [shift, placement] of [
  [0, "right-start"],
  [250, "left-start"],
] as const) {
  test(`a side comment grows down from the line it was opened on (${placement})`, async ({
    page,
    serve,
  }) => {
    await openSource(
      page,
      serve,
      leafPage(
        "Side comment growth",
        '<div style="height: 240px"></div>' +
          `<p id="passage" style="position:relative;left:${shift}px">` +
          "This passage has room beside it for a response.</p>" +
          '<div style="height: 700px"></div>',
      ),
      1440,
      900,
    );
    await altClick(page.locator("#passage"));
    let field = await openCompactComment(page);
    expect(await placementOf(page)).toBe(placement);
    const resting = await sideComment(page);

    // Word by word until the field has wrapped twice, reading every keystroke's result.
    const readings = [resting];
    const words = "the words keep coming as the user writes "
      .repeat(12)
      .trim()
      .split(" ");
    for (const word of words) {
      if (new Set(readings.map((reading) => Math.round(reading.height))).size >= 3)
        break;
      await page.keyboard.type(`${word} `);
      await rendered(page);
      readings.push(await sideComment(page));
    }
    for (const [at, reading] of readings.entries()) {
      expectNear(reading.top, resting.top, 0.5);
      expectNear(reading.field, resting.field, 0.5);
      expect(reading.scrolled).toBe(0);
      if (at > 0)
        expect(reading.bottom).toBeGreaterThanOrEqual(readings[at - 1]!.bottom - 0.5);
    }
    const grown = readings.at(-1)!;
    expect(grown.bottom).toBeGreaterThan(resting.bottom + 30);
    expect(grown.send).toBeGreaterThan(resting.send + 30);

    await writeField(field, "Short again");
    await rendered(page);
    const shortened = await sideComment(page);
    expectNear(shortened.top, resting.top, 0.5);
    expectNear(shortened.bottom, resting.bottom, 0.5);

    // A restored draft opens from the same line, its lines under it.
    const lines = "First line\nSecond line\nThird line";
    await writeField(field, lines);
    await page.reload();
    await waitUntilReady(page);
    field = await openCompactComment(page);
    await expect(field).toHaveJSProperty("value", lines);
    await rendered(page);
    const restored = await sideComment(page);
    expectNear(restored.top, resting.top, 1);
    expect(restored.bottom).toBeGreaterThan(resting.bottom + 30);
  });
}

test("pinch zoom leaves a phone's comment box in place", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "scales the page by DevTools");
  const served = await serve(
    leafPage(
      "Visible comment",
      '<p id="passage">Words to comment on.</p><div style="height: 150vh"></div>',
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await openPage(page, served.url);
  await page
    .locator("#passage")
    .evaluate((node) => getSelection()!.selectAllChildren(node));
  await selectionField(page).tap();
  await expect(page.locator(COMMENT_FIELD)).toBeFocused();
  await rendered(page);
  const before = await boxOf(page.locator(COMMENT_BAR));
  await (
    await openDevtools(page)
  ).send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.25 });
  await page.waitForFunction(() => visualViewport?.scale === 1.25);
  await rendered(page);
  expect(await boxOf(page.locator(COMMENT_BAR))).toEqual(before);
});
