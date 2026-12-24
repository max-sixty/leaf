/** The document's shared, semantic margin map: compact end-of-document stability,
 *  suggestion pin restoration on undo, pointer ownership across revisions and scrolls,
 *  and thread card placement beside the floating panel and across window widths. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as Focus from "../../in_page/focus.ts";
import type * as RenderMargin from "../../in_page/render_margin.ts";
import { textField, writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, LONG_PAGE, type ServeFixture } from "../harness/serve.ts";
import { exampleMediaDir } from "../harness/session.ts";
import {
  marginsLaidOut,
  openPage,
  panelSettled,
  rendered,
  resized,
  sending,
  waitForRevision,
  waitUntilReady,
} from "../harness/waits.ts";
import { type Edges, expectNear, scrollInstant } from "./margin/helpers.ts";
import { pressCommentNote } from "./startup/helpers.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const renderMargin = inPage<typeof RenderMargin>("tests/in_page/render_margin.js");

const MARGIN_ACTIONS_PAGE = leafPage(
  "Margin actions",
  '<h1 id="t">Margin actions</h1><p id="change-forms">' +
    '<span><strong>Replace.</strong> The sample meeting starts at <lf-suggestion id="s-replace"><lf-old>nine.</lf-old><lf-new>ten.</lf-new></lf-suggestion></span>' +
    '<span><strong>Insert.</strong> Bring a notebook.<lf-suggestion id="s-insert"><lf-new> A pencil is useful too.</lf-new></lf-suggestion></span>' +
    '<span><strong>Delete.</strong> The room is upstairs.<lf-suggestion id="s-delete"><lf-old> Please arrive an hour early.</lf-old></lf-suggestion></span></p>' +
    '<p id="editing-guide">Edit the draft below, then save it.</p>' +
    '<lf-draft id="d-draft"><pre>Write a **different invitation** here.</pre></lf-draft>' +
    '<p id="crowded-line">Use the <lf-suggestion id="s-crowded"><lf-old>courtyard</lf-old><lf-new>covered terrace</lf-new></lf-suggestion> for the practice session.</p>',
);

const QUESTION_IN_LONG_PAGE = LONG_PAGE.replace(
  "<p id='p20'>",
  '<lf-group id="route-ask" label="Which route should the walk follow?"><h2 id="route-ask-h">Which route should the walk follow?</h2>' +
    '<lf-options id="route"><lf-option id="route-garden">Through the garden</lf-option>' +
    "<lf-option id=\"route-river\">Along the river</lf-option></lf-options></lf-group><p id='p20'>",
);

const INSET_PAGE = LONG_PAGE.replace(
  "<p id='p2'>",
  "<p id='p2' style='margin-inline-start: 26%'>",
);

const filler = (part: string, count: number) =>
  Array.from(
    { length: count },
    (_, i) =>
      `<p id='${part}-${i}'>${part[0]!.toUpperCase() + part.slice(1)} ${i}. ${"Filler. ".repeat(30)}</p>`,
  ).join("\n");

const THREAD_CARD_PAGE = leafPage(
  "Thread cards",
  `<h1 id="t">Workshop agenda</h1>${filler("before", 8)}` +
    '<div id="title-pair"><section id="title-before"><p>Before · untitled</p>' +
    '<p id="thread-pending"><strong>An untitled thread.</strong> The workshop schedule leaves lunch open.</p></section>' +
    '<section id="title-after"><p>After · title assigned</p>' +
    '<p id="thread-text"><strong>An existing thread.</strong> The sample agenda has room for one more topic. ' +
    "Its speech-bubble control is green, and hovering it shows “On you” under the label. The image question still needs " +
    "an answer even though the agent added a later progress message. Open the control and reply: the control turns blue as the thread comes back to the agent.</p></section></div>" +
    `${filler("between", 4)}<p id="crowded-line"><strong>Combine roles.</strong> Use the ` +
    '<lf-suggestion id="crowded"><lf-old>courtyard</lf-old><lf-new>covered terrace</lf-new></lf-suggestion>' +
    ` for the practice session.</p>${filler("after", 10)}`,
  {
    head: "<style>#title-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--lf-sp-4); margin-block: var(--lf-sp-4); max-width: 54rem; }</style>",
  },
);

const overlap = (a: Edges, b: Edges) => a.left < b.right && b.left < a.right;

async function unfold(item: Locator): Promise<void> {
  if (
    (await item.getAttribute("data-lf-folded")) !== null &&
    (await item.getAttribute("data-lf-options-open")) === null
  ) {
    await item.locator(".lf-margin-more").click();
  }
}

function readSuggestionPins(page: Page, ids: readonly string[]) {
  return page.evaluate(
    (targetIds) =>
      targetIds.map((id) => {
        const row = document.querySelector(`[data-lf-margin-for="${id}"]`)!;
        const end = [...document.getElementById(id)!.getClientRects()].at(-1)!;
        const entries = [...row.querySelectorAll<HTMLElement>(".lf-margin-entry")]
          .filter((e) => e.checkVisibility())
          .map((e) => {
            const b = e.getBoundingClientRect();
            return [
              e.getAttribute("data-lf-margin-entry-key"),
              b.left,
              b.top + scrollY,
            ] as const;
          });
        return [id, row.hasAttribute("data-lf-folded"), entries, end.right] as const;
      }),
    ids,
  );
}

function readCardBesidePanel(page: Page) {
  return page.evaluate(() => {
    const box = (n: Element): Edges => {
      const { left, top, right, bottom } = n.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const card = document.querySelector(".lf-margin-preview")!;
    return {
      card: box(card),
      scroll: card.querySelector(".lf-thread-transcript")!.scrollTop,
      panel: box(document.querySelector(".lf-fp-card")!),
    };
  });
}

async function serveLongThreadOnP2(serve: ServeFixture, source: string) {
  const served = await serve(source);
  const q = served.appendEvent({
    kind: "comment",
    revision: 1,
    author: "agent",
    text: "Should the second paragraph come first?",
    anchor: { element: "p2" },
  });
  served.appendEvent({
    kind: "reply",
    revision: 1,
    author: "agent",
    parent: q.id,
    text: "The queue holds each edit until the server confirms it. ".repeat(40),
  });
  return served;
}

async function openThreadOnTarget(page: Page, target: string, threadId: string) {
  await page.locator(`#${target}`).scrollIntoViewIfNeeded();
  await pressCommentNote(page, `#${target}`);
  const walked = page.locator(".lf-margin-preview .lf-page-thread");
  await expect(walked).toHaveAttribute("data-lf-thread", threadId);
  await expect(walked).toBeFocused();
  await rendered(page);
}

function readThreadCardGeometry(page: Page, targetId: string) {
  return page.evaluate((id) => {
    const cardNode = document.querySelector<HTMLElement>(".lf-margin-preview")!;
    const controlsNode = document.querySelector<HTMLElement>(
      `[data-lf-margin-for="${id}"]`,
    )!;
    const [card, controls, words] = [
      cardNode,
      controlsNode,
      document.getElementById(id)!,
    ].map((n) => n.getBoundingClientRect());
    const list = cardNode.querySelector(".lf-thread-transcript")!;
    const style = getComputedStyle(cardNode);
    const hits = (a: DOMRect, b: DOMRect) =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const coveredControls = [
      ...document.querySelectorAll<HTMLElement>("[data-lf-margin-for]"),
    ]
      .filter((n) => n !== controlsNode && n.checkVisibility())
      .map((n) => n.getBoundingClientRect())
      .filter((o) => o.width && o.height && hits(card!, o)).length;
    const bottomChrome = [...document.querySelectorAll<HTMLElement>(".lf-fp-card")]
      .filter((n) => n.checkVisibility())
      .map((n) => n.getBoundingClientRect());
    return {
      placement: cardNode.dataset["lfThreadPlacement"],
      controlsLeft: controls!.left,
      controlsRight: controls!.right,
      wordsLeft: words!.left,
      wordsRight: words!.right,
      targetTop: words!.top,
      targetBottom: words!.bottom,
      cardLeft: card!.left,
      cardRight: card!.right,
      cardWidth: card!.width,
      viewport: innerWidth,
      minimum: Number.parseFloat(style.getPropertyValue("--lf-thread-card-min")),
      preferred: Number.parseFloat(style.getPropertyValue("--lf-thread-card")),
      clipped: list.scrollHeight - list.clientHeight,
      coveredControls,
      bottomChrome: bottomChrome.length,
      coveredBottomChrome: bottomChrome.filter((b) => hits(card!, b)).length,
    };
  }, targetId);
}

test("an unchanged compact margin keeps the user at the document end", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, {
    events: Array.from({ length: 12 }, (_, idx) => ({
      kind: "comment",
      author: "agent" as const,
      revision: 1,
      text: `A note on paragraph ${idx + 48}.`,
      anchor: { element: `p${idx + 48}` },
    })),
  });
  await openPage(page, served.url);
  await resized(page, 700, 500);
  await marginsLaidOut(page);
  expect(
    await page.locator('.lf-margin-cluster[data-lf-place="pin"]').count(),
  ).toBeGreaterThanOrEqual(10);
  const position = await renderMargin.call("placeAcrossResizePass", page);
  expect(position.before.end - position.before.y).toBeLessThan(1);
  expect(position.after).toEqual(position.before);
});

test("a decision undone leaves every suggestion pin where it stood", async ({
  page,
  serve,
}) => {
  const served = await serve(MARGIN_ACTIONS_PAGE);
  await openPage(page, served.url);
  await resized(page, 390, 900);
  await marginsLaidOut(page);
  const ids = ["s-replace", "s-insert", "s-delete"] as const;
  const before = await readSuggestionPins(page, ids);

  for (const [target, outcome] of [
    ["s-replace", "Accept"],
    ["s-insert", "Reject"],
    ["s-delete", "Accept"],
  ] as const) {
    const item = page.locator(`[data-lf-margin-for="${target}"]`);
    await unfold(item);
    let applied = Number(await page.locator("body").getAttribute("data-lf-applied"));
    await sending(page, `${outcome} ${target}`, () =>
      item.getByRole("button", { name: new RegExp(`^${outcome} the `) }).click(),
    );
    await expect(page.locator("body")).toHaveAttribute(
      "data-lf-applied",
      String(++applied),
    );
    await waitUntilReady(page);
    if (target === "s-insert") {
      await expect(page.locator("#s-insert lf-new")).toHaveAttribute(
        "data-lf-retired",
        "",
      );
      await expect(page.locator("#s-insert lf-new")).toBeHidden();
    }
    await marginsLaidOut(page);

    const undoControl = page.locator(
      `[data-lf-margin-entry-owner="suggestion:${target}"][data-lf-margin-entry-key="undo"]`,
    );
    await unfold(undoControl.locator("xpath=ancestor::*[@data-lf-margin-for][1]"));
    await sending(page, `undo ${target}`, () => undoControl.click());
    await expect(page.locator("body")).toHaveAttribute(
      "data-lf-applied",
      String(++applied),
    );
    await waitUntilReady(page);
    await marginsLaidOut(page);
    await page.mouse.move(0, 0);
    await focusInPage.call("releaseFocus", page);
    await rendered(page);
    await marginsLaidOut(page);

    for (const suggestion of ids)
      await expect(page.locator(`#${suggestion}`)).toBeVisible();
    const after = await readSuggestionPins(page, ids);
    const faces = (pins: typeof before) =>
      pins.map(([id, folded, entries]) => [id, folded, entries.map(([k]) => k)]);
    expect(faces(after), target).toEqual(faces(before));
    const drift = Math.max(
      ...before.map(([, , , w0], idx) => Math.abs(w0 - after[idx]![3])),
    );
    for (let i = 0; i < before.length; i += 1) {
      for (let j = 0; j < before[i]![2].length; j += 1) {
        expectNear(after[i]![2][j]![1], before[i]![2][j]![1], drift + 0.5, {
          target,
          before,
          after,
        });
        expectNear(after[i]![2][j]![2], before[i]![2][j]![2], 0.5, {
          target,
          before,
          after,
        });
      }
    }
  }
});

test("margin target pointer ownership ends with its host", async ({ page, serve }) => {
  const served = await serve(MARGIN_ACTIONS_PAGE);
  await openPage(page, served.baseUrl);
  await resized(page, 1280, 720);
  await marginsLaidOut(page);

  const target = page.locator("#s-replace");
  await target.scrollIntoViewIfNeeded();
  const host = page.locator('[data-lf-margin-for="s-replace"]');
  const box = (await host.boundingBox())!;
  const pointer = {
    x: Math.trunc(box.x + box.width / 2),
    y: Math.trunc(box.y + box.height / 2),
  };
  await page.mouse.move(pointer.x, pointer.y);
  await expect(target).toHaveAttribute("data-lf-traced", "");

  const oldHost = (await host.elementHandle())!;
  try {
    const source = fs.readFileSync(path.join(served.pageDir, "index.html"), "utf8");
    const match = /<lf-suggestion id="s-replace">.*?<\/lf-suggestion>/.exec(source)!;
    const without = source.replace(match[0], "");
    await waitForRevision(page, (await served.publish(2, without, "without")).revision);
    await page.waitForFunction((old) => !old.isConnected, oldHost);

    const moved = without.replace(
      '<lf-suggestion id="s-crowded">',
      `${match[0]} <lf-suggestion id="s-crowded">`,
    );
    await waitForRevision(page, (await served.publish(3, moved, "moved")).revision);
    await page.waitForFunction(({ x, y }) => {
      const h = document.querySelector<HTMLElement>('[data-lf-margin-for="s-replace"]');
      const b = h?.getBoundingClientRect();
      return Boolean(
        h?.isConnected &&
        h.checkVisibility({ visibilityProperty: true }) &&
        b &&
        b.bottom > 0 &&
        b.top < innerHeight &&
        !(b.left < x && x < b.right && b.top < y && y < b.bottom),
      );
    }, pointer);
  } finally {
    await oldHost.dispose();
  }
  await expect(
    target,
    "replacement host inherited pointer ownership",
  ).not.toHaveAttribute("data-lf-traced", "");
  const replacementBox = (await host.boundingBox())!;
  await page.mouse.move(
    Math.trunc(replacementBox.x + replacementBox.width / 2),
    Math.trunc(replacementBox.y + replacementBox.height / 2),
  );
  await expect(target).toHaveAttribute("data-lf-traced", "");
});

test("margin target hover requires pointer movement", async ({ page, serve }) => {
  const served = await serve(QUESTION_IN_LONG_PAGE);
  await openPage(page, served.url);
  await resized(page, 1280, 720);
  await page.locator("#route-ask").scrollIntoViewIfNeeded();

  await page.keyboard.press("g");
  const chip = page.locator(
    '.lf-go-to-hints .lf-go-to-hint[data-lf-hint-code][data-lf-go-to-kind="Margin entry"][data-lf-go-to-target="route-ask"]',
  );
  await expect(chip).toHaveCount(1);
  await page.keyboard.type((await chip.getAttribute("data-lf-hint-code"))!);
  await page.keyboard.press("Escape");
  await marginsLaidOut(page);

  const host = page.locator('[data-lf-margin-for="route-ask"]');
  const initial = (await host.boundingBox())!;
  const pointer = {
    x: Math.trunc(initial.x + initial.width / 2),
    y: Math.trunc(initial.y + initial.height / 2),
  };
  const scroll = await page.evaluate(() => document.scrollingElement!.scrollTop);
  await page.evaluate(() => scrollBy({ top: -150, behavior: "instant" }));
  await marginsLaidOut(page);
  const parked = (await host.boundingBox())!;
  expect(parked.y < pointer.y && pointer.y < parked.y + parked.height).toBe(false);
  await page.mouse.move(pointer.x, pointer.y);

  await scrollInstant(page, scroll);
  await page.waitForFunction(({ x, y }) => {
    const b = document
      .querySelector('[data-lf-margin-for="route-ask"]')
      ?.getBoundingClientRect();
    return (
      document.activeElement === document.body &&
      Boolean(b && b.left < x && x < b.right && b.top < y && y < b.bottom)
    );
  }, pointer);
  const target = page.locator("#route-ask");
  await expect(
    target,
    "moving margin under stationary pointer claimed ownership",
  ).not.toHaveAttribute("data-lf-traced", "");
  await page.mouse.move(pointer.x + 1, pointer.y);
  await expect(target).toHaveAttribute("data-lf-traced", "");
});

test("a thread card makes room for the panel as it folds, not at the next key", async ({
  browser,
  serve,
}) => {
  for (const [name, source, width, height, under] of [
    ["leaf", LONG_PAGE, 1728, 999, new Set(["mark"])],
    ["row-and-leaf", INSET_PAGE, 900, 800, new Set(["mark", "row"])],
  ] as const) {
    await test.step(name, async () => {
      const served = await serveLongThreadOnP2(serve, source);
      const page = await openPage(await browser.newPage(), served.url);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await resized(page, width, height);
      await focusInPage.call("releaseFocus", page);
      await page.keyboard.press("t");
      const thread = page.locator(".lf-margin-preview .lf-page-thread");
      await expect(thread).toBeFocused();
      await rendered(page);
      const unfolded = await readCardBesidePanel(page);
      const panel = page.locator(".lf-floating-panel");
      await panel.evaluate((el: HTMLElement) => {
        el.style.setProperty("--lf-motion-panel-fold", "60s");
        el.style.setProperty("--lf-motion-box-resize", "60s");
      });

      for (const rest of ["mark", "row"] as const) {
        await page.keyboard.press(".");
        await expect(panel).toHaveAttribute("data-lf-rest", rest);
        await panel.evaluate((el) => {
          for (const m of el.getAnimations({ subtree: true })) m.pause();
        });
        await rendered(page);
        const moving = await readCardBesidePanel(page);
        await panelSettled(page, false);
        await rendered(page);
        const landed = await readCardBesidePanel(page);

        expect(moving.panel).not.toEqual(landed.panel);
        expect(landed.panel.top).toBe(unfolded.panel.top);
        expect(moving.card).toEqual(landed.card);
        expect(overlap(landed.card, landed.panel)).toBe(under.has(rest));
        if (under.has(rest))
          expect(landed.card.bottom).toBeLessThanOrEqual(landed.panel.top);
        if (rest === "row" || under.size === 2) {
          expect([landed.card, landed.scroll]).toEqual([
            unfolded.card,
            unfolded.scroll,
          ]);
        }
        await page.keyboard.press("c");
        await expect(
          textField(page.locator(".lf-margin-preview"), { name: "Reply", exact: true }),
        ).toBeFocused();
        await rendered(page);
        expect(await readCardBesidePanel(page), rest).toEqual(landed);
        await page.keyboard.press("Escape");
        await expect(thread).toBeFocused();
      }
    });
  }
});

test("a card carried aside stays where it was put as a panel view opens beside it", async ({
  page,
  serve,
}) => {
  const served = await serveLongThreadOnP2(serve, LONG_PAGE);
  await openPage(page, served.url);
  await resized(page, 1728, 999);
  await focusInPage.call("releaseFocus", page);
  await page.keyboard.press("t");
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  await rendered(page);
  const opened = await readCardBesidePanel(page);

  const grip = (await page
    .locator(".lf-margin-preview .lf-surface-grip")
    .boundingBox())!;
  const [x, y] = [grip.x + 2, grip.y + grip.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 80, y, { steps: 8 });
  await page.mouse.up();
  await rendered(page);
  const carried = await readCardBesidePanel(page);
  expect(carried.card.left).toBeLessThan(opened.card.left - 40);
  expect(overlap(carried.card, carried.panel)).toBe(false);

  await focusInPage.call("releaseFocus", page);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+T");
  await panelSettled(page, true, "threads");
  await rendered(page);
  const viewing = await readCardBesidePanel(page);
  expect(viewing.panel.top).toBeLessThan(carried.panel.top);
  expect(overlap(viewing.card, viewing.panel)).toBe(false);
  expect(viewing.card).toEqual(carried.card);

  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await rendered(page);
  expect((await readCardBesidePanel(page)).card).toEqual(carried.card);
});

test("a thread card takes the room its window gives it and stays reachable on crowded clusters", async ({
  page,
  serve,
}) => {
  const image = "051bee487bfb5d13.png";
  const served = await serve(THREAD_CARD_PAGE, {
    files: { [`media/${image}`]: fs.readFileSync(path.join(exampleMediaDir(), image)) },
  });
  const textThread = served.appendEvent({
    kind: "comment",
    revision: 1,
    author: "agent",
    text: "I moved the practice exercise before lunch and left the rest of the agenda unchanged.",
    anchor: {
      element: "thread-text",
      quote: "The sample agenda has room for one more topic.",
    },
  }).id;
  served.appendEvent({
    kind: "reply",
    author: "agent",
    parent: textThread,
    revision: 1,
    question: true,
    text: `The pasted image stays inside this thread. Does this crop show enough of the room, or should I reshoot it wider?\n\n![Pasted image](/media/${image})`,
  });
  served.appendEvent({
    kind: "reply",
    author: "agent",
    parent: textThread,
    revision: 1,
    text: "I also added the room number to the agenda. The image question above still needs your answer.",
  });
  const crowdedThread = served.appendEvent({
    kind: "comment",
    revision: 1,
    author: "agent",
    text: "Which space is easier to find? This thread shares its target with the decision and reaction controls.",
    anchor: { element: "crowded" },
  }).id;
  for (const emoji of ["👍", "❌"]) {
    served.appendEvent({
      kind: "comment",
      revision: 1,
      author: "user",
      emoji,
      anchor: { element: "crowded" },
    });
  }

  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const openedAt = async (width: number) => {
    await resized(page, width, 900);
    await focusInPage.call("releaseFocus", page);
    await openThreadOnTarget(page, "thread-text", textThread);
  };
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
  };

  await test.step("width=2672", async () => {
    await openedAt(2672);
    await expect(page.locator("#thread-text")).toBeInViewport();
    await expect(page.locator(".lf-margin-preview")).toBeVisible();
    const g = await readThreadCardGeometry(page, "thread-text");
    expect(g.placement).toBe("right");
    expect(g.cardLeft).toBeGreaterThanOrEqual(
      Math.max(g.controlsRight, g.wordsRight) + 15.5,
    );
    expectNear(g.cardWidth, g.minimum, 0.5, g);
    expect(g.coveredControls).toBe(0);
    expect(g.targetTop).toBeGreaterThanOrEqual(0);
    expect(g.targetBottom).toBeLessThanOrEqual(900);

    const readPositions = () =>
      page.evaluate(() => {
        const card = document
          .querySelector(".lf-margin-preview")!
          .getBoundingClientRect();
        const panel = document.querySelector(".lf-fp-card")!.getBoundingClientRect();
        const first = document
          .querySelector(".lf-margin-preview .lf-msg-head")!
          .getBoundingClientRect().top;
        const range = document.createRange();
        range.selectNodeContents(document.querySelector("#thread-text")!);
        return {
          card: card.top,
          first,
          cardBottom: card.bottom,
          foot: innerHeight,
          besidePanel: card.left >= panel.right || card.right <= panel.left,
          controls: range.getClientRects()[0]!.top - 8,
          scrollY,
        };
      });
    const moved: Record<string, Awaited<ReturnType<typeof readPositions>>> = {};
    for (const [name, distance] of [
      ["high", 180],
      ["higher", 40],
      ["low", -450],
    ] as const) {
      await page.evaluate((d) => scrollBy(0, d), distance);
      await rendered(page);
      moved[name] = await readPositions();
    }
    expectNear(moved["high"]!.first - moved["high"]!.controls, 7, 1, moved);
    expect(moved["higher"]!.scrollY - moved["high"]!.scrollY).toBeGreaterThanOrEqual(
      39,
    );
    expectNear(
      moved["higher"]!.first - moved["higher"]!.controls,
      moved["high"]!.first - moved["high"]!.controls,
      0.5,
      moved,
    );
    expect(moved["low"]!.controls).toBeGreaterThan(moved["low"]!.card);
    expect(moved["low"]!.besidePanel).toBe(true);
    expectNear(moved["low"]!.cardBottom, moved["low"]!.foot - 8, 0.5, moved);
    await expect(page.locator(".lf-margin-preview")).toBeVisible();

    await page.evaluate(() => scrollBy(0, innerHeight));
    await rendered(page);
    const gone = await page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector("#thread-text")!);
      return {
        card: document.querySelector(".lf-margin-preview")!.getBoundingClientRect().top,
        controls: range.getClientRects()[0]!.top,
      };
    });
    expect(gone.controls).toBeLessThan(0);
    expectNear(gone.card, gone.controls, 0.5, gone);
    await close();
  });

  await test.step("width=1600", async () => {
    await openedAt(1600);
    const g = await readThreadCardGeometry(page, "thread-text");
    const roomPastPin = g.viewport - 8 - (g.controlsRight + 16);
    expect(g.wordsRight).toBeLessThan(g.controlsRight);
    expect(roomPastPin).toBeGreaterThanOrEqual(g.minimum);
    expect(roomPastPin).toBeLessThan(g.preferred);
    expect(g.placement).toBe("right");
    expectNear(g.cardLeft, g.wordsRight + 16, 0.5, g);
    expectNear(g.cardWidth, g.minimum, 0.5, g);
    expect(g.clipped).toBeLessThanOrEqual(0);
    await close();
  });

  await test.step("width=1024", async () => {
    await openedAt(1024);
    const g = await readThreadCardGeometry(page, "thread-text");
    const wordsRight = await page.evaluate(
      () => document.querySelector("main h1")!.getBoundingClientRect().right,
    );
    expect(g.viewport - 8 - (wordsRight + 16)).toBeLessThan(g.minimum);
    expect(g.wordsLeft - 24).toBeGreaterThanOrEqual(g.minimum);
    expect(g.placement).toBe("left");
    expectNear(g.cardRight, g.wordsLeft - 16, 0.5, g);
    expect(g.cardLeft).toBeGreaterThanOrEqual(7.5);
    expect(g.cardWidth).toBeGreaterThanOrEqual(g.minimum - 0.5);
    expect(g.clipped).toBeLessThanOrEqual(0);
    await close();
  });

  await test.step("crowded cluster at 1440", async () => {
    await openedAt(1440);
    await openThreadOnTarget(page, "crowded", crowdedThread);
    const crowded = page.locator('[data-lf-margin-for="crowded"]');
    await expect(page.locator("#crowded")).toBeInViewport();
    const thread = crowded.locator(
      '.lf-margin-reading-option[data-lf-kinds="comment"]',
    );
    await expect(thread).toBeVisible();
    await expect(thread).toHaveAttribute("aria-expanded", "true");

    const g = await readThreadCardGeometry(page, "crowded");
    expect(g.viewport - 8 - (g.controlsRight + 16)).toBeLessThan(320);
    expect(g.placement).toBe("right");
    expectNear(g.cardWidth, g.minimum, 0.5, g);
    expectNear(g.cardLeft, g.wordsRight + 16, 0.5, g);
    expect(g.cardLeft).toBeLessThan(g.controlsLeft);
    expect(g.cardRight).toBeLessThanOrEqual(g.viewport - 7.5);
    expect(g.bottomChrome).toBeGreaterThan(0);
    expect(g.coveredBottomChrome).toBe(0);

    const reply = page.locator(".lf-margin-preview leaf-text");
    await textField(page.locator(".lf-margin-preview"), {
      name: "Reply",
      exact: true,
    }).click();
    await writeField(reply, "The covered terrace is easier to find.");
    await expect(page.locator(".lf-margin-preview")).toBeVisible();
    await expect(reply).toHaveJSProperty(
      "value",
      "The covered terrace is easier to find.",
    );
  });
});
