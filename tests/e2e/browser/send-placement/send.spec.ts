/** How Send turns the comment box into its card: the growth out of the field, the words'
 *  line breaks, the page scrolling in the same task, and a phone's thread. */
import { type Browser, chromium, type Locator, type Page } from "playwright/test";
import type * as AnchoredBox from "../../../in_page/anchored_box.ts";
import {
  type Edges,
  type EditorRootsWindow,
  readEdges,
  selectionField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { regionsSideBySide } from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  expectNear,
  type HeldMotionWindow,
  holdMatching,
  holdMotion,
  openNewPage,
  panelSettled,
  paneScrollBehavior,
  rendered,
  resized,
  sending,
  wordBox,
} from "../../harness/waits.ts";
import { withLaunchedWatchedBrowser } from "../../harness/watches.ts";
import { cardAtRest } from "../threads/support.ts";
import {
  BOX,
  boxEdges,
  CARD,
  commentOnWords,
  FIELD,
  firstSlot,
  linesOf,
  openSized,
  PAGE,
  placement,
  pointAt,
  pressSend,
  sendFromBox,
  shownCard,
  standAt,
  tapOnWords,
  typeInBox,
} from "./helpers.ts";

const anchoredBox = inPage<typeof AnchoredBox>("tests/in_page/anchored_box.js");

test("a sent card grows inside its reading region", async ({ browser, serve }) => {
  const served = await serve(
    leafPage(
      "Growth in a pane",
      '<div id="grow-split"><lf-pane id="grow-pane" label="Findings"><div>' +
        '<div style="height:180px"></div>' +
        '<p id="grow-target">The export keeps each tenant in an archive.</p>' +
        '<div style="height:1600px"></div></div></lf-pane>' +
        '<lf-pane id="grow-notes" label="Notes"><div><p>Notes.</p></div></lf-pane></div>',
      { head: regionsSideBySide("grow-split"), layout: "workspace" },
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1440, height: 600 },
  });
  await paneScrollBehavior(page.locator("#grow-pane"), "bounded");
  await commentOnWords(page.locator("#grow-target"), "The export keeps each");
  await page.keyboard.insertText("Keep the growth inside the pane.");
  await rendered(page);
  // The region cuts the card by its clip path. Read each edge the cut gives while the card
  // grows and once it rests.
  const cuts = await page.evaluateHandle((selector) => {
    const read = () => {
      const card = document.querySelector(selector);
      const face = card?.querySelector(".lf-margin-preview-card");
      if (!card || !face) return null;
      const [edges = ""] = getComputedStyle(card).clipPath.split("round");
      const [top, right = top, bottom = top, left = right] = (
        edges.match(/-?[\d.]+/g) ?? []
      ).map(Number);
      return {
        growing: face.getAnimations().length > 0,
        cut: [top, right, bottom, left],
      };
    };
    const growing: (number | undefined)[][] = [];
    let frame = 0;
    const sample = () => {
      const now = read();
      if (now?.growing) growing.push(now.cut);
      frame = requestAnimationFrame(sample);
    };
    frame = requestAnimationFrame(sample);
    return {
      finish: () => {
        cancelAnimationFrame(frame);
        return { growing, rest: read()!.cut };
      },
    };
  }, CARD);
  await sending(page, "comment", () => page.keyboard.press("Enter"));
  await expect(page.locator(CARD)).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(`${CARD} .lf-margin-preview-card`)
        .evaluate((face) => face.getAnimations().length),
    )
    .toBe(0);
  const { growing, rest } = await cuts.evaluate(({ finish }) => finish());
  const detail = JSON.stringify({ growing, rest });
  expect(rest, detail).not.toContain(undefined);
  expect(Math.max(...(rest as number[])), detail).toBeGreaterThan(-48);
  expect(growing.length, "Send grows the card out of the box").toBeGreaterThan(0);
  expect(
    growing.filter((cut) => cut.some((edge, i) => !(edge! >= rest[i]! - 0.5))),
    detail,
  ).toEqual([]);
});

for (const touch of [false, true]) {
  test(`a comment and a reply keep their line breaks once sent (${touch ? "touch" : "mouse"})`, async ({
    browser,
    serve,
  }) => {
    const page = await openSized(browser, await serve(PAGE), 1200, 900, {
      reducedMotion: "no-preference",
      hasTouch: touch,
      isMobile: touch,
    });
    await pointAt(page.locator("#step-workspace"));
    await page.keyboard.insertText(
      "This step should say which runner it targets, and whether the workspace it " +
        "leaves behind is kept for inspection once a run fails.",
    );
    await rendered(page);
    const wordsOf = async (lines: ReturnType<typeof linesOf>) =>
      (await lines).map(({ words }) => words);
    const commented = await wordsOf(linesOf(page.locator(FIELD)));
    expect(commented.length).toBeGreaterThan(1);
    await pressSend(page, touch);
    const card = page.locator(CARD);
    await expect(card).toHaveAttribute("data-lf-thread-placement", /./);
    await rendered(page);
    const messages = card.locator(".lf-msg[data-lf-author=user]");
    expect(await wordsOf(linesOf(messages.first().locator(".lf-msg-text")))).toEqual(
      commented,
    );

    const reply = card.locator(".lf-thread-reply leaf-text");
    await (touch ? reply.tap() : reply.click());
    // On an iPhone or iPad, a tap holds the field it focuses midway down the window
    // until the next frame (dom/on-screen-keyboard.ts, `holdPage`). A person's keyboard
    // rises before they can type, so let that frame draw: the card is sized for words
    // typed under the hold as if the field were out of sight.
    await rendered(page);
    await page.keyboard.insertText(
      "Name the runner in the step itself, since the manifest the supervisor reads " +
        "is written later and a reviewer reading this list cannot see it yet. Say " +
        "whether a failed run keeps its workspace for inspection, and who removes it " +
        "once the inspection is over, so the next job never starts on its leftovers.",
    );
    await rendered(page);
    const typed = await wordsOf(linesOf(reply));
    await sending(page, "reply", () =>
      touch
        ? card.locator(".lf-thread-reply .lf-compose-submit").tap()
        : page.keyboard.press("Enter"),
    );
    await expect(messages).toHaveCount(2);
    await rendered(page);
    expect(await wordsOf(linesOf(messages.last().locator(".lf-msg-text")))).toEqual(
      typed,
    );
  });
}

for (const { side, width, height, at } of [
  { side: "right", width: 1440, height: 900, at: 0.4 },
  { side: "above", width: 1024, height: 600, at: 0.75 },
]) {
  test(`Send expands the card outward from the comment field (${side})`, async ({
    browser,
    serve,
  }) => {
    const page = await openSized(browser, await serve(PAGE), width, height, {
      reducedMotion: "no-preference",
    });
    const subject = page.locator("#step-workspace");
    await standAt(subject, at);
    await pointAt(subject);
    await page.keyboard.insertText(`Outward expand check (${side}).`);
    await rendered(page);
    const field = await readEdges(page.locator(`${BOX} .lf-compose-field`));
    const card = page.locator(CARD);
    // The messages the user sees stay inside the face, and the first one opaque and still.
    const expansion = async () => {
      const now = await placement.call("expansion", card);
      expect(now).toMatchObject({ opacity: 1, translate: "none" });
      expect(now.seenList!.top).toBeGreaterThanOrEqual(now.face.top - 0.5);
      expect(now.seenList!.bottom).toBeLessThanOrEqual(now.face.bottom + 0.5);
      return now;
    };
    const posts = await holdMatching(page, (request) => request.method() === "POST");
    let start: Awaited<ReturnType<typeof expansion>>;
    try {
      await holdMotion(page);
      await page.keyboard.press("Enter");
      const comment = await posts.next();
      await expect(card).toBeVisible();
      await rendered(page);
      await expect(card).toHaveAttribute("data-lf-thread-placement", side);
      await placement.call("noteExpansion", card);
      start = await expansion();
      expect(start.animCount).toBeGreaterThan(0);
      expect(start.duration).toBeGreaterThan(0);
      expectNear(start.face.top, field.top, 1, { field, start });
      expectNear(start.face.bottom, field.bottom, 1, { field, start });
      await comment.continue();
    } finally {
      await posts.release();
    }
    // The server's answer keeps the same motion running.
    await expect(card.locator(".lf-msg:first-child")).not.toHaveAttribute(
      "aria-busy",
      "true",
    );
    await rendered(page);
    expect((await placement.call("expansion", card)).sameAnim).toBe(true);

    await page.evaluate((ms) => {
      for (const motion of (window as HeldMotionWindow).__lfHeld!)
        motion.currentTime = ms;
    }, start.duration * 0.5);
    const mid = await expansion();
    expect(mid.face.top).toBeGreaterThan(mid.card.top + 1);
    expect(mid.face.top).toBeLessThan(field.top - 1);
    expect(mid.face.bottom).toBeGreaterThan(field.bottom + 1);
    expect(mid.face.bottom).toBeLessThan(mid.card.bottom - 1);
    expectNear(mid.bodyTop, start.bodyTop, 0.75, { start, mid });

    await page.evaluate(() => {
      for (const motion of (window as HeldMotionWindow).__lfHeld!.splice(0))
        motion.finish();
    });
    await rendered(page);
    const rest = await placement.call("expansion", card);
    expectNear(rest.face.top, rest.card.top, 1, rest);
    expectNear(rest.face.bottom, rest.card.bottom, 1, rest);
    expectNear(rest.bodyTop, start.bodyTop, 0.75, { start, rest });
    expect(rest.overflows).toBe(false);
  });
}

test("a Send in the task that scrolls the page opens the card where the box stood", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Send in the task that scrolls",
      '<div style="height:900px"></div>' +
        '<p id="subject">Keep this comment by the passage it is about.</p>' +
        '<div style="height:1800px"></div>',
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1280, height: 800 },
  });
  const subject = page.locator("#subject");
  await subject.evaluate((node) =>
    scrollTo(0, node.getBoundingClientRect().top + scrollY - 200),
  );
  await rendered(page);
  await page.keyboard.press("/");
  await page.keyboard.insertText("the passage it is about");
  await page.keyboard.press("Enter");
  await page.locator(FIELD).click();
  await page.keyboard.insertText("Why this passage?");
  await rendered(page);
  await expect(page.locator(BOX)).toHaveAttribute("data-lf-plane", "page");
  const before = await boxEdges(page);
  const words = await readEdges(subject);
  // Enter scrolls the page, and the box's own handler sends in that same task, with no
  // frame drawn between them. Chrome reports an anchored box's old client rectangle for a
  // frame or two after a scroll, so a frame read then is off by the scroll.
  await page.evaluate(() =>
    addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Enter") scrollBy({ top: 120, behavior: "instant" });
      },
      { capture: true, once: true },
    ),
  );
  const after = await sendFromBox(page);
  const moved = await readEdges(subject);
  expectNear(moved.top, words.top - 120, 1, { words, moved });
  expectNear(after.top - moved.top, before.top - words.top, 2, {
    before,
    words,
    after,
    moved,
  });
});

test("a phone's Send keeps every line of a passage clear of its thread", async ({
  browser,
  serve,
}) => {
  const line = "<p>A line that gives the page its length.</p>";
  const served = await serve(
    leafPage(
      "Phone send",
      line.repeat(12) +
        '<p id="passage">The kiln held its heat through the night, so the second firing ' +
        "started warm and reached its peak an hour early. The glaze ran further than the " +
        "test tiles had, and three of the bowls stuck to the shelf.</p>" +
        line.repeat(12) +
        '<pre id="code" style="white-space: pre-wrap"><code>const total = ' +
        `${"checks + ".repeat(14)}0;</code></pre>` +
        line.repeat(12) +
        '<lf-text-document id="log" label="Log"><pre>10:01 started\n' +
        "10:02 the kiln door opened for a moment and the fan came on with it\n" +
        "10:03 stopped\n</pre></lf-text-document>" +
        line.repeat(24),
    ),
  );
  const page: Page = await openSized(browser, served, 390, 844, {
    hasTouch: true,
    isMobile: true,
  });
  for (const [name, words] of [
    ["passage", page.locator("#passage")],
    ["code line", page.locator("#code code")],
    ["log line", page.locator("#log").getByText("the kiln door opened")],
  ] as const) {
    await test.step(name, async () => {
      // The words' last line stands at the window's foot.
      await words.evaluate((node) =>
        scrollBy(0, node.getBoundingClientRect().bottom - innerHeight + 8),
      );
      await rendered(page);
      await words.evaluate((node) => getSelection()!.selectAllChildren(node));
      await selectionField(page).tap();
      // As in the reply above, let the tap's held frame draw before typing.
      await rendered(page);
      await page.keyboard.insertText("Why this?");
      await rendered(page);
      const before = await page.evaluate(() => scrollY);
      await sending(page, "comment", () =>
        page.locator(BOX).getByRole("button", { name: "Comment", exact: true }).tap(),
      );
      await expect(page.locator(".lf-fp-messages .lf-msg")).toHaveCount(1);
      await panelSettled(page);
      const lines = await words.evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()].map(({ top, bottom }) => ({ top, bottom }));
      });
      const card = (await page.locator(".lf-fp-card").boundingBox())!;
      const after = await page.evaluate(() => scrollY);
      await page.keyboard.press("Escape");
      await panelSettled(page, false);
      expect(new Set(lines.map(({ top }) => Math.round(top))).size).toBeGreaterThan(1);
      expect(Math.min(...lines.map(({ top }) => top))).toBeGreaterThanOrEqual(
        card.y + card.height,
      );
      expect(Math.max(...lines.map(({ bottom }) => bottom))).toBeLessThanOrEqual(844);
      expect(after).toBe(before);
    });
  }
});

/** Leave a comment through `open`, so its margin row stands before the next one's box. */
async function commentBefore(page: Page, open: () => Promise<void>): Promise<void> {
  await open();
  await page.keyboard.insertText("An earlier comment");
  await sendFromBox(page);
  await page.keyboard.press("Escape");
  await page.mouse.click(4, 300);
  await expect(page.locator(CARD)).toBeHidden();
  await rendered(page);
}

const WORDS = "replace the Actions";
const STEP = "#step-workspace";

interface StandingCase {
  readonly name: string;
  readonly size: readonly [number, number];
  /** An element pointed at, or the long paragraph's words where absent. */
  readonly block?: string;
  /** Whether the element is pointed at on its last line. */
  readonly foot?: boolean;
  /** Where the subject's top stands, as a fraction of the window's height. */
  readonly at?: number;
  readonly touch?: boolean;
  /** Whether the subject already has a thread. */
  readonly again?: boolean;
  readonly beside?: boolean;
}

const STANDING: readonly StandingCase[] = [
  { name: "words in a wide window", size: [1440, 900], beside: true },
  { name: "words with a thread", size: [1920, 1080], again: true, beside: true },
  { name: "a wide window's step", size: [1440, 900], block: STEP, beside: true },
  // Too little room right of the paragraph for the box's least width.
  { name: "words in a laptop's window", size: [1100, 900] },
  { name: "a narrower window's step", size: [1024, 900], block: STEP },
  { name: "words under a finger", size: [1024, 768], touch: true },
  // The window has scrolled past the paragraph's top.
  {
    name: "a tall paragraph's foot",
    size: [1024, 500],
    block: "#long",
    foot: true,
    at: -0.3,
  },
];

for (const {
  name,
  size: [width, height],
  block,
  foot = false,
  at = 0.4,
  touch = false,
  again = false,
  beside = false,
} of STANDING) {
  test(`a comment on ${name} stands ${beside ? "level with" : "clear of"} its subject and stays there sent`, async ({
    browser,
    serve,
  }) => {
    const page = await openSized(browser, await serve(PAGE), width, height, {
      hasTouch: touch,
      isMobile: touch,
    });
    const subject = page.locator(block ?? "#long");
    const open = async () => {
      if (block === undefined) {
        await (touch ? tapOnWords : commentOnWords)(subject, WORDS);
        return;
      }
      const y = foot ? (await subject.boundingBox())!.height - 12 : 8;
      await subject.click({ modifiers: ["Alt"], position: { x: 40, y } });
    };
    if (again) await commentBefore(page, open);
    await standAt(subject, at);
    await open();
    const box = await typeInBox(page, "This step should say which runner it targets");
    const [boxSide, inline, firstLine, about, room, scrolled] = [
      (await page.locator(BOX).getAttribute("data-lf-placement"))!.split("-")[0]!,
      await anchoredBox.call("heldEdge", page),
      await firstSlot(page),
      await readEdges(subject),
      await placement.call("commentRoom", page),
      await page.evaluate(() => scrollY),
    ];
    const words = block === undefined ? (await wordBox(subject, WORDS)).y : about.top;

    await pressSend(page, touch);
    const card = page.locator(CARD);
    await expect(card).toHaveAttribute("data-lf-thread-placement", /./);
    const shown = await shownCard(page);
    // A card that scrolled the page is read where it stands on the page as it was.
    const carried = (await page.evaluate(() => scrollY)) - scrolled;
    if (touch) expect(carried).toBe(0);
    const placed: Edges = {
      ...shown,
      top: shown.top + carried,
      bottom: shown.bottom + carried,
    };
    const cardSide = (await card.getAttribute("data-lf-thread-placement"))!;
    const firstMessage =
      (await readEdges(card.locator(".lf-msg").first())).top + carried;

    for (const [side, edges, first] of [
      [{ top: "above", bottom: "below" }[boxSide] ?? boxSide, box, firstLine],
      [cardSide, placed, firstMessage],
    ] as const) {
      if (beside) {
        expect(side).toBe("right");
        expectNear(first, words, 8);
        continue;
      }
      // Which of under and over has more room turns on a platform's fonts.
      expect(["above", "below"]).toContain(side);
      const gap =
        side === "above" ? about.top - edges.bottom : edges.top - about.bottom;
      // Typing never scrolls the page to make room, so under a finger a box that outgrew
      // its side slides over the paragraph as far as the window's edge requires.
      if (touch && gap < 0) {
        const edge = side === "above" ? "top" : "bottom";
        expectNear(edges[edge], room[edge], 0.75, { side, edges, room });
      } else {
        expect(gap).toBeGreaterThanOrEqual(0);
        expect(gap).toBeLessThanOrEqual(48);
      }
    }
    expectNear(placed[inline], box[inline], 8, { box, placed });
    const held = cardSide === "above" ? "bottom" : "top";
    expectNear(placed[held], box[held], 8, { box, placed });
  });
}

interface SendFrame {
  readonly words: readonly number[];
  readonly opacity: number;
  readonly scroll: number;
  readonly frame: Edges;
}
interface Growth {
  readonly typed: SendFrame;
  readonly painted: boolean;
  readonly sent: SendFrame[];
  grew: boolean;
}
interface GrowthWindow extends EditorRootsWindow {
  lfGrowth?: Growth;
}

/** Read the box as typed, then the card at every frame it stands, until it has grown. */
async function recordGrowth(page: Page, send: () => Promise<void>) {
  await page.evaluate(() => {
    /** Each word's box, line by line, inside `blocks`. The editor splits long text into
     *  nodes, and a word measured whole across them reads as it is painted. */
    const wordsIn = (blocks: Iterable<Element>): number[] =>
      [...blocks].flatMap((block) => {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        const texts: Text[] = [];
        while (walker.nextNode()) texts.push(walker.currentNode as Text);
        const range = document.createRange();
        return [
          ...texts
            .map((text) => text.data)
            .join("")
            .matchAll(/\S+/g),
        ].flatMap(({ index, 0: word }) => {
          let [node, start] = [0, index];
          while (start >= texts[node]!.length) start -= texts[node++]!.length;
          range.setStart(texts[node]!, start);
          let end = start + word.length;
          while (end > texts[node]!.length) end -= texts[node++]!.length;
          range.setEnd(texts[node]!, end);
          const { x, y, width, height } = range.getBoundingClientRect();
          return [x, y, width, height];
        });
      });
    const edges = ({ left, top, right, bottom }: DOMRect) => ({
      left,
      top,
      right,
      bottom,
    });
    const w = window as unknown as GrowthWindow;
    const bar = document.querySelector(".lf-anchored-comment-box")!;
    const style = getComputedStyle(bar);
    const editor = w.editorRoots!.get(bar.querySelector(".lf-response-control")!)!;
    const growth: Growth = (w.lfGrowth = {
      typed: {
        words: wordsIn(editor.querySelectorAll(".cm-line")),
        opacity: 1,
        scroll: scrollY,
        frame: edges(bar.getBoundingClientRect()),
      },
      painted:
        style.backgroundColor !== "rgba(0, 0, 0, 0)" || style.boxShadow !== "none",
      sent: [],
      grew: false,
    });
    const sample = () => {
      if (w.lfGrowth !== growth) return;
      const card = document.querySelector(".lf-margin-preview");
      growth.grew ||= Boolean(
        card?.querySelector(".lf-margin-preview-card")!.getAnimations().length,
      );
      const body = card?.querySelector(".lf-msg-body");
      if (card?.checkVisibility() && body)
        growth.sent.push({
          words: wordsIn(body.children),
          opacity: Number(getComputedStyle(body.closest(".lf-msg")!).opacity),
          scroll: scrollY,
          frame: edges(card.getBoundingClientRect()),
        });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await send();
  await cardAtRest(page);
  await rendered(page);
  return page.evaluate(() => {
    const w = window as unknown as GrowthWindow;
    const growth = w.lfGrowth!;
    delete w.lfGrowth;
    return growth;
  });
}

const SENTENCE =
  "Keep the runner checkout fixed while the disposable workspace is safely removed. ";

interface GrowthCase {
  readonly name: string;
  readonly size: readonly [number, number];
  readonly at?: number;
  readonly text?: string;
  /** What the test does beyond sending. */
  readonly also?: "again" | "options" | "reopen" | "touch";
  /** Which end of a draft that scrolls the user reads as they send it. */
  readonly read?: "end" | "start";
  readonly tag?: "@firefox";
}

const GROWTH: readonly GrowthCase[] = [
  { name: "a comment under its subject", size: [1024, 844], at: 0.12, also: "reopen" },
  { name: "a comment over its subject", size: [1024, 600], at: 0.75 },
  { name: "a comment with options", size: [1024, 600], at: 0.75, also: "options" },
  { name: "a comment by an earlier thread", size: [1440, 900], also: "again" },
  { name: "a finger's comment", size: [1440, 900], also: "touch" },
  {
    name: "a finger's comment over its subject",
    size: [1024, 600],
    at: 0.75,
    also: "touch",
  },
  {
    name: "two paragraphs",
    size: [1440, 900],
    text: "First paragraph.\n\nSecond paragraph.",
  },
  {
    name: "one line at the least width",
    size: [1728, 999],
    text: "Show it in the text box, then move it to the errors list.",
    tag: "@firefox",
  },
  {
    name: "a scrolling comment",
    size: [1024, 600],
    text: SENTENCE.repeat(80),
    read: "end",
  },
  {
    name: "a scrolling comment read from its start",
    size: [1024, 600],
    text: SENTENCE.repeat(80),
    read: "start",
  },
];

for (const {
  name,
  size: [width, height],
  at = 0.4,
  text = SENTENCE.repeat(2),
  also,
  read,
  tag,
} of GROWTH) {
  test(
    `Send grows the card around the words of ${name}`,
    tag === undefined ? {} : { tag },
    async ({ browser, cpuThrottle, serve, watchShifts }) => {
      const touch = also === "touch";
      const served = await serve(PAGE);
      const run = async (from: Pick<Browser, "newContext">) => {
        const page = await openSized(from, served, width, height, {
          reducedMotion: "no-preference",
          hasTouch: touch,
          isMobile: touch,
        });
        const subject = page.locator(touch ? "#long" : STEP);
        const open = () => (touch ? tapOnWords(subject, WORDS) : pointAt(subject));
        if (also === "again") await commentBefore(page, open);
        await standAt(subject, at);
        await open();
        await page.keyboard.insertText(text);
        await rendered(page);
        const writing = page.locator(FIELD);
        // Under a finger the last line reaches Send, which then stands on a row of its own.
        const ownRow = () =>
          writing.evaluate((el) =>
            el.matches(":state(actions-reached)")
              ? Number.parseFloat(getComputedStyle(el).lineHeight)
              : 0,
          );
        if (touch)
          for (const letter of SENTENCE) {
            if (await ownRow()) break;
            await page.keyboard.type(letter);
            await rendered(page);
          }
        if (read !== undefined) {
          expect(
            await writing.evaluate((el) => el.scrollHeight > el.clientHeight),
          ).toBe(true);
          if (read === "start") await writing.evaluate((el) => el.scrollTo({ top: 0 }));
        }
        if (also === "options") {
          await page.keyboard.press("Tab");
          await rendered(page);
          await writing.focus();
        }
        await rendered(page);

        const row = await ownRow();
        expect(row > 0).toBe(touch);
        const { typed, painted, sent, grew } = await recordGrowth(page, () =>
          sending(page, "the comment", () => pressSend(page, touch)),
        );
        expect(painted, "the box being written painted its frame").toBe(false);
        expect(grew, "the card showed without growing").toBe(true);
        expect(sent.length).toBeGreaterThan(0);
        // The card keeps the box's reserved width and rows, and the sent words opaque and
        // still where they were typed, on every frame. The options' row goes with the box,
        // as does Send's own.
        const stood = { ...typed.frame, bottom: typed.frame.bottom - row };
        const near = (a: readonly number[], b: readonly number[]) =>
          a.length === b.length && a.every((at, i) => Math.abs(at - b[i]!) <= 0.75);
        const sides = ({ left, right, top, bottom }: Edges) =>
          also === "options" ? [left, right, top] : [left, right, top, bottom];
        const strayed = sent.filter(
          ({ words, opacity, scroll, frame }) =>
            !near(words, typed.words) ||
            !near(sides(frame), sides(stood)) ||
            opacity !== 1 ||
            scroll !== typed.scroll,
        );
        expect(strayed.slice(0, 1), JSON.stringify(typed)).toEqual([]);
        const { left, right, top, bottom } = sent.at(-1)!.frame;
        for (const inset of [left, top, width - right, height - bottom])
          expect(inset).toBeGreaterThanOrEqual(-0.75);
        const card = page.locator(CARD);
        if (read === undefined)
          expect(
            await card
              .locator(".lf-thread-transcript")
              .evaluate((el) => el.scrollHeight - el.clientHeight),
          ).toBeLessThanOrEqual(0);
        await expect(
          card.getByRole("button", { name: "Resolve thread" }),
        ).toBeVisible();
        await expect(card.locator('leaf-text[name="reply"]')).toBeVisible();
        if (also === "reopen") await expectReopensWhole(page, subject);
      };
      // Hidden scrollbars take no room in the box while the card's `scrollbar-gutter`
      // still does, a pairing no user's browser makes, so a draft that scrolls draws its.
      if (read !== undefined)
        await withLaunchedWatchedBrowser(
          () => chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] }),
          { watchShifts, cpuThrottle },
          run,
        );
      else await run(browser);
    },
  );
}

/** Reply in the open card, then expect its messages, their names and its empty reply to
 *  share one reading edge, before and after it is closed and opened again, and to stand
 *  whole beside its subject when opened in a shorter window. */
async function expectReopensWhole(page: Page, subject: Locator): Promise<void> {
  const card = page.locator(CARD);
  await card.locator('leaf-text[name="reply"]').click();
  await page.keyboard.insertText("The same placement works for a reply.");
  await sending(page, "reply", () => page.keyboard.press("Enter"));
  await rendered(page);
  const expectOneReadingEdge = async () => {
    const edges = await card.evaluate((node) =>
      [
        ...node.querySelectorAll(
          ".lf-msg-head > b, .lf-msg-body, .lf-compose-placeholder",
        ),
      ].map((part) => {
        const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const at = (walker.currentNode as Text).data.search(/\S/);
          if (at < 0) continue;
          const letter = document.createRange();
          letter.setStart(walker.currentNode, at);
          letter.setEnd(walker.currentNode, at + 1);
          return letter.getBoundingClientRect().left;
        }
        return NaN;
      }),
    );
    expect(edges).toHaveLength(5);
    expect(Math.max(...edges) - Math.min(...edges)).toBeLessThanOrEqual(0.75);
  };
  const reopen = async () => {
    await page.keyboard.press("Enter");
    await expect(card).toBeVisible();
    await rendered(page);
  };
  await expectOneReadingEdge();
  await card.locator(".lf-margin-preview-close").click();
  await reopen();
  await expectOneReadingEdge();

  await card.locator(".lf-margin-preview-close").click();
  // A page at its end couldn't scroll to make the card room.
  await page.locator("main").evaluate((el) => {
    el.style.paddingBlockEnd = "300px";
  });
  await resized(page, 1024, 600);
  await standAt(subject, 0.4);
  await reopen();
  const [room, shown, about] = [
    await placement.call("commentRoom", page),
    await readEdges(card),
    await readEdges(subject),
  ];
  expect(shown.top).toBeGreaterThanOrEqual(room.top - 1);
  expect(shown.bottom).toBeLessThanOrEqual(room.bottom + 1);
  expect(shown.top >= about.bottom || shown.bottom <= about.top).toBe(true);
}
