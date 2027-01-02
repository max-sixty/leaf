/** Reading and replying inside a margin thread card: its transcript's scrolling, the
 *  reply editor's growth, and what a sent or arriving turn leaves in view. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { type Browser, chromium, type Locator, type Page } from "playwright/test";
import type * as ControlName from "../../../../dev/in_page/control_name.ts";
import type * as LayoutPasses from "../../../../dev/in_page/layout_passes.ts";
import {
  appendAgentReply,
  appendComment,
  commentOn,
  dispatchPaste,
  EDITOR_ROOTS,
  type EditorRootsWindow,
  openDevtools,
  pasteImage,
  pressKeys,
  readEdges,
  textField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE, QUESTION_PAGE } from "../../harness/pages.ts";
import { ringFaults, ringsDrawn, samplePng } from "../../harness/rings.ts";
import {
  leafPage,
  runLeaf,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { exampleMediaDir } from "../../harness/session.ts";
import {
  expectNear,
  expectNearObject,
  type HeldMotionWindow,
  holdMatching,
  holdMotion,
  marginsLaidOut,
  oneFrame,
  openNewPage,
  openPage,
  paneScrollBehavior,
  releaseMotion,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  select,
  sending,
  told,
} from "../../harness/waits.ts";
import { withLaunchedWatchedBrowser } from "../../harness/watches.ts";
import {
  callOnActiveShadow,
  solidPng,
  writeDraftElsewhere,
} from "../drafts/helpers.ts";
import { field, floating, viewOf } from "../floating-panel/helpers.ts";
import { linesOf } from "../send-placement/helpers.ts";
import { cardAtRest, markerFor } from "../threads/support.ts";
import {
  claimPage,
  COMMENT_ON_QUESTION,
  LONG_THREAD,
  LONG_THREAD_PAGE,
  LONG_THREAD_ROOT,
  LOW_PASSAGE_PAGE,
  marginCardInPage,
  PANE_PIN_PAGE,
  readCardOutline,
  THREAD_BARS_TAKE_ROOM,
} from "./helpers.ts";

test.use({ watchShifts: false });

const controlName = inPage<typeof ControlName>("dev/in_page/control_name.js");
const layoutPasses = inPage<typeof LayoutPasses>("dev/in_page/layout_passes.js");

const FAR_THREAD_PAGE = leafPage(
  "Far thread",
  '<h1 id="title">Far thread</h1><div style="height: 150vh"></div>' +
    '<section id="open"><h2>What this leaves open</h2>' +
    "<p>Two layers close onto the control that opened them rather than the page.</p>" +
    '</section><div style="height: 200vh"></div>',
);

const ROOM_FOR_CONVERSATION_PAGE = leafPage(
  "Room for a conversation",
  '<h1>Room for a conversation</h1><div style="height: 100vh"></div>' +
    '<section id="open"><h2>The question</h2><p>What should this cost?</p>' +
    '<div style="height: 150vh"></div></section><div style="height: 200vh"></div>',
);

const ASKING_REPLY = {
  ...LONG_THREAD[1],
  text:
    "Which layer first?\n\n" +
    '<lf-options id="first">' +
    '<lf-option id="first-menu" label="The menu">The menu</lf-option>' +
    '<lf-option id="first-dialog" label="The dialog">The dialog</lf-option>' +
    `</lf-options>\n\n${LONG_THREAD[1].text}`,
};

const FOLDED_ASK = [
  LONG_THREAD_ROOT,
  ASKING_REPLY,
  {
    kind: "summary",
    author: "agent" as const,
    agent: "Claude",
    session: "s",
    thread: LONG_THREAD_ROOT.id,
    from: ASKING_REPLY.id,
    through: ASKING_REPLY.id,
    text: "Both layers close to the page. **Still open:** which goes first.",
  },
] as const;

const FOLDED_THREAD = [
  LONG_THREAD_ROOT,
  {
    kind: "reply",
    author: "agent" as const,
    agent: "Claude",
    parent: LONG_THREAD_ROOT.id,
    revision: 1,
    text: "Comparing the two layers.",
    id: "b".repeat(32),
  },
  {
    kind: "reply",
    author: "agent" as const,
    agent: "Claude",
    parent: LONG_THREAD_ROOT.id,
    revision: 1,
    text: "Checking where each one closes.",
    id: "c".repeat(32),
  },
  {
    kind: "summary",
    author: "agent" as const,
    agent: "Claude",
    thread: LONG_THREAD_ROOT.id,
    from: "b".repeat(32),
    through: "c".repeat(32),
    text: "",
  },
  {
    kind: "reply",
    author: "user" as const,
    parent: LONG_THREAD_ROOT.id,
    revision: 1,
    text: "And check the third?",
  },
] as const;

const TRANSCRIPT_SEL = ".lf-margin-preview .lf-thread-transcript";

type MotionWindow = EditorRootsWindow & HeldMotionWindow;

const scrollTopOf = (loc: Locator) => loc.evaluate((el) => el.scrollTop);
const overflowOf = (loc: Locator) =>
  loc.evaluate((el) => el.scrollHeight - el.clientHeight);
const readPastEnd = (transcript: Locator) =>
  transcript.evaluate((list) => list.scrollHeight - list.clientHeight - list.scrollTop);

// The words of `text` that are not drawn where they stand, since a box around them clips
// them there. Ranges measure clipped words too, and a hit test doesn't reach them.
const undrawnWords = (text: Element) => {
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  const undrawn: string[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    for (const word of node.data.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const { left, right, top, bottom } = range.getBoundingClientRect();
      const drawn = [left + 1, right - 1].every((x) =>
        document
          .elementsFromPoint(x, (top + bottom) / 2)
          .some((at) => text.contains(at)),
      );
      if (!drawn) undrawn.push(word[0]);
    }
  }
  return undrawn;
};

function hasHeldCardMotion(page: Page): Promise<boolean> {
  return page.evaluate(() =>
    Boolean(
      (window as MotionWindow).__lfHeld?.some((m) =>
        (m.effect as KeyframeEffect | null)?.target?.matches?.(
          ".lf-margin-preview-card",
        ),
      ),
    ),
  );
}

async function agentSays(
  page: Page,
  served: ServedPage,
  words: string,
  extra?: Readonly<{
    parent?: string;
    responds?: string;
    question?: boolean;
    progress?: boolean;
  }>,
) {
  const { parent = LONG_THREAD_ROOT.id, ...rest } = extra ?? {};
  const ev = await appendAgentReply(served, parent, words, rest);
  await told(page);
  return ev;
}

async function sendTurn(page: Page, preview: Locator, text: string) {
  await preview.locator(".lf-thread-reply leaf-text").click();
  await page.keyboard.insertText(text);
  await sending(page, "the turn", () => page.keyboard.press("ControlOrMeta+Enter"));
  await rendered(page);
}

async function openCardOnOpen(
  page: Page,
  served: ServedPage,
  options?: { width?: number; height?: number; reducedMotion?: "reduce" },
) {
  if (page.url() === "about:blank") {
    await openPage(page, served.url);
  }
  if (options?.reducedMotion) {
    await page.emulateMedia({ reducedMotion: options.reducedMotion });
  }
  await resized(page, options?.width ?? 1440, options?.height ?? 900);
  await markerFor(page, "open").click();
  const preview = page.locator(".lf-margin-preview");
  await expect(preview).toBeVisible();
  await rendered(page);
  return {
    preview,
    transcript: preview.locator(".lf-thread-transcript"),
    editor: preview.locator("leaf-text"),
    press: preview.locator(".lf-new-reply"),
  };
}

async function openRoomCard(
  page: Page,
  serve: ServeFixture,
  options?: {
    readonly source?: string;
    readonly scrollOffset?: number;
    readonly placement?: string;
    readonly draft?: string;
  },
) {
  const served = await serve(options?.source ?? ROOM_FOR_CONVERSATION_PAGE, {
    events: [LONG_THREAD_ROOT],
  });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 1440, 864);
  const marker = markerFor(page, "open");
  await marker.evaluate(
    (node, offset) => scrollBy(0, node.getBoundingClientRect().top - offset),
    options?.scrollOffset ?? 60,
  );
  await rendered(page);
  await marker.click();
  const preview = page.locator(".lf-margin-preview");
  if (options?.placement) {
    await expect(preview).toHaveAttribute(
      "data-lf-thread-placement",
      options.placement,
    );
  }
  const editor = preview.locator(".lf-thread-reply leaf-text");
  await expect(editor).toBeFocused();
  if (options?.draft) {
    await editor.pressSequentially(options.draft);
    await rendered(page);
  }
  return {
    served,
    page,
    preview,
    editor,
    transcript: preview.locator(".lf-thread-transcript"),
  };
}

async function growDraftLines<
  T extends {
    readonly cardBottom: number;
    readonly editorBottom: number;
    readonly placement: string;
  },
>(
  editor: Locator,
  page: Page,
  read: () => Promise<T>,
  count: number,
  fixedEdges: readonly (keyof T)[],
  expectedPlacement?: string,
) {
  const held = await read();
  const readings = [held];
  for (let i = 0; i < count; i += 1) {
    await editor.press("Shift+Enter");
    await editor.pressSequentially("more");
    await rendered(page);
    readings.push(await read());
  }
  for (let i = 1; i < readings.length; i += 1) {
    const [earlier, now] = [readings[i - 1]!, readings[i]!];
    if (expectedPlacement) expect(now.placement).toBe(expectedPlacement);
    for (const edge of fixedEdges) {
      expectNear(now[edge] as number, held[edge] as number, 0.5, { edge, held, now });
    }
    expect(now.cardBottom).toBeGreaterThan(earlier.cardBottom + 10);
    expect(now.editorBottom).toBeGreaterThan(earlier.editorBottom + 10);
  }
  return { held, readings };
}

async function openLongThread(browser: Browser, served: ServedPage, height = 900) {
  const page = await browser.newPage();
  const { preview, transcript } = await openCardOnOpen(page, served, {
    height,
    reducedMotion: "reduce",
  });
  const room = await overflowOf(transcript);
  expect(
    room,
    `the transcript scrolls ${room}px, too little to stand mid-way`,
  ).toBeGreaterThan(300);
  await transcript.hover();
  await expect.poll(() => scrollTopOf(transcript)).toBeGreaterThanOrEqual(room - 1);
  await page.mouse.wheel(0, -Math.floor(room / 2));
  await expect.poll(() => scrollTopOf(transcript)).toBeLessThan(room - 100);
  await scrollSettled(page, TRANSCRIPT_SEL);
  return { page, preview, transcript };
}

async function longThreadInReply(browser: Browser, served: ServedPage) {
  const { page, preview, transcript } = await openLongThread(browser, served);
  await transcript.evaluate((list) => {
    (list as HTMLElement).style.overflowAnchor = "none";
  });
  const editor = preview.locator("leaf-text");
  await expect(editor).toBeFocused();
  await rendered(page);
  return { page, preview, editor, transcript };
}

async function cardAndReply(page: Page) {
  const room = await marginCardInPage.call(
    "roomBeside",
    page.locator(".lf-margin-preview"),
  );
  const geom = await page.evaluate(() => {
    const card = document.querySelector<HTMLElement>(".lf-margin-preview")!;
    const box = card.getBoundingClientRect();
    const editor = card.querySelector("leaf-text")!;
    const reply = editor.getBoundingClientRect();
    return {
      cardTop: box.top,
      cardBottom: box.bottom,
      turn: card.querySelector(".lf-msg")!.getBoundingClientRect().top,
      editorTop: reply.top,
      editorBottom: reply.bottom,
      scrolled: editor.scrollTop,
      placement: card.dataset["lfThreadPlacement"] ?? "",
    };
  });
  return { ...geom, head: room.top, foot: room.bottom };
}

async function draftingInAShortCard(
  browser: Browser,
  serve: ServeFixture,
  width: number,
  height: number,
) {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const page = await browser.newPage();
  const { preview, editor } = await openCardOnOpen(page, served, {
    width,
    height,
    reducedMotion: "reduce",
  });
  await textField(preview, { name: "Reply", exact: true }).click();
  await expect(editor).toBeFocused();
  await editor.pressSequentially("words");
  await rendered(page);
  return { served, page, preview, editor };
}

function readDraftingCard(preview: Locator) {
  return preview.evaluate((node) => {
    const editor = node.querySelector("leaf-text")!.getBoundingClientRect();
    return {
      side: (node as HTMLElement).dataset["lfThreadPlacement"] ?? "",
      editorTop: Math.round(editor.top),
      editorFoot: Math.round(editor.bottom),
    };
  });
}

async function focusedEditorCaret(page: Page) {
  const cdp = await openDevtools(page);
  try {
    return await callOnActiveShadow<{
      caretTop: number;
      caretBottom: number;
      boxTop: number;
      boxBottom: number;
      selection: number;
      length: number;
    }>(
      cdp,
      `function() {
        const caret = this.getSelection().getRangeAt(0).getBoundingClientRect();
        const box = this.host.getBoundingClientRect();
        return {
          caretTop: caret.top, caretBottom: caret.bottom,
          boxTop: box.top, boxBottom: box.bottom,
          selection: this.host.selectionEnd, length: this.host.value.length,
        };
      }`,
    );
  } finally {
    await cdp.detach();
  }
}

async function assertShownInTranscript(node: Locator) {
  const shown = await node.evaluate((target) => {
    const list = target.closest(".lf-thread-transcript")!;
    const box = list.getBoundingClientRect();
    const at = target.getBoundingClientRect();
    return {
      box: [box.top, box.bottom] as const,
      at: [at.top, at.bottom] as const,
      after: list.scrollHeight - (at.top - box.top + list.scrollTop),
      room: list.clientHeight,
    };
  });
  expect(
    shown.after,
    `its end would show it: ${JSON.stringify(shown)}`,
  ).toBeGreaterThan(shown.room);
  expect(shown.box[0] - 1, JSON.stringify(shown)).toBeLessThanOrEqual(shown.at[0]);
  expect(shown.at[1], JSON.stringify(shown)).toBeLessThanOrEqual(shown.box[1] + 1);
}

const readShownAboveReply = (message: Locator) =>
  message.evaluate((msg) => {
    const list = msg.closest(".lf-thread-transcript")!.getBoundingClientRect();
    const reply = msg
      .closest(".lf-page-thread")!
      .querySelector(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply",
      )!
      .getBoundingClientRect();
    const box = msg.getBoundingClientRect();
    return {
      shown: box.top >= list.top - 0.5 && box.bottom <= reply.top + 0.5,
      message: [box.top, box.bottom] as const,
      list: list.top,
      reply: reply.top,
    };
  });

const readReplyBox = (card: Locator) =>
  card.evaluate((node) => {
    const box = node
      .querySelector(".lf-thread-reply leaf-text")!
      .getBoundingClientRect();
    return [box.top, box.bottom] as const;
  });

const readFullCardDrawn = (card: Locator) =>
  card.evaluate((node) => {
    const tops = (sel: string) =>
      [...node.querySelectorAll(sel)].map((el) => el.getBoundingClientRect().top);
    return {
      outline: node.querySelector(".lf-margin-preview-card")!.getBoundingClientRect()
        .top,
      controls: tops(".lf-margin-thread-controls")[0]!,
      turns: tops(".lf-thread-transcript > .lf-msg"),
    };
  });

const readTurnsInContent = (card: Locator) =>
  card.evaluate((node) => {
    const list = node.querySelector(".lf-thread-transcript")!;
    const top = list.getBoundingClientRect().top - list.scrollTop;
    return [...list.querySelectorAll(":scope > .lf-msg")]
      .slice(0, 4)
      .map((turn) => turn.getBoundingClientRect().top - top);
  });

async function sendingFromAFullCard(browser: Browser, serve: ServeFixture) {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  const page = await browser.newPage();
  const { preview, transcript } = await openCardOnOpen(page, served);
  const editor = textField(preview, { name: "Reply", exact: true });
  await editor.click();
  await writeField(editor, "And the mobile cohort too.\nAnd the weekend shift.");
  await rendered(page);
  await cardAtRest(page);
  expect(await scrollTopOf(transcript), "nothing scrolled away").toBeGreaterThan(100);
  expect(
    await preview.evaluate(
      (card) => card.getBoundingClientRect().bottom <= innerHeight,
    ),
    "the draft's second line stood the card past the window's foot",
  ).toBe(true);
  const stood = await readFullCardDrawn(preview);
  await holdMotion(page);
  await sending(page, "the reply", () => editor.press("Enter"));
  await expect(preview.locator(".lf-msg")).toHaveCount(4);
  await rendered(page);
  return { served, page, preview, transcript, stood };
}

const readClearance = (transcript: Locator) =>
  transcript.evaluate((el) => {
    const list = el as HTMLElement;
    const box = list.getBoundingClientRect();
    const inside = box.left + list.clientLeft + list.clientWidth;
    list.scrollLeft = list.scrollWidth;
    const sideways = list.scrollLeft;
    list.scrollLeft = 0;
    return {
      scrolls: list.scrollHeight > list.clientHeight,
      bar: list.offsetWidth - list.clientWidth,
      sideways,
      under: Math.max(
        ...[...list.querySelectorAll(".lf-msg-body")].map(
          (body) => body.getBoundingClientRect().right - inside,
        ),
      ),
    };
  });

const MEASURE_LINES = `(node) => {
  const lines = new Map();
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(walker.currentNode);
    for (const rect of range.getClientRects()) {
      if (!rect.width) continue;
      const line = lines.get(rect.top);
      lines.set(rect.top, line ? {
        left: Math.min(line.left, rect.left), right: Math.max(line.right, rect.right),
        height: Math.max(line.height, rect.height),
      } : { left: rect.left, right: rect.right, height: rect.height });
    }
  }
  return [...lines].sort(([a], [b]) => a - b).map(([, l]) => [l.right - l.left, l.height]);
}`;

async function sendAnchoredComment(page: Page, text: string) {
  await page.locator("#mounts-p").click({ clickCount: 3 });
  await expect(page.locator(".lf-response-control")).toBeVisible();
  await page.locator(".lf-response-control").click();
  await writeField(page.locator(".lf-anchored-comment-box-draft leaf-text"), text);
  await rendered(page);
  const lines = await page.locator(".lf-response-control").evaluate((box, measure) => {
    const content = (window as MotionWindow).editorRoots
      ?.get(box)
      ?.querySelector(".cm-content");
    if (!content) throw new Error("missing .cm-content in closed shadow root");
    return (0, eval)(measure)(content) as [number, number][];
  }, MEASURE_LINES);
  await page.keyboard.press("ControlOrMeta+Enter");
  await roundTrip(page);
  await expect(page.locator(".lf-margin-preview")).toBeVisible();
  await expect(page.locator(".lf-margin-thread")).toHaveCount(1);
  const accepted = await page
    .locator(".lf-margin-preview .lf-msg-body")
    .first()
    .evaluate(
      (node, measure) => (0, eval)(measure)(node) as [number, number][],
      MEASURE_LINES,
    );
  expect(accepted.length, JSON.stringify({ lines, accepted })).toBe(lines.length);
  for (const [i, expected] of lines.entries()) {
    expectNear(accepted[i]![0], expected[0], 0.5, { lines, accepted });
    expectNear(accepted[i]![1], expected[1], 0.5, { lines, accepted });
  }
}

test("floating thread chains scrolling to its page", async ({ browser, serve }) => {
  const source = leafPage(
    "Scroll a contextual thread",
    '<div style="height: 80vh"></div><p id="open">Review the open questions.</p><div style="height: 180vh"></div>',
  );
  for (const [label, isLong] of [
    ["fitting", false],
    ["overflowing", true],
  ] as const) {
    await test.step(label, async () => {
      const served = await serve(source, {
        events: isLong ? LONG_THREAD : [LONG_THREAD_ROOT],
      });
      const page = await openNewPage(browser, served.url);
      await resized(page, 1440, 900);
      await page
        .locator("#open")
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click();
      const card = page.locator(".lf-margin-preview");
      await expect(card).toBeVisible();
      const transcript = card.locator(".lf-thread-transcript");
      expect((await overflowOf(transcript)) > 0).toBe(isLong);

      if (isLong) {
        await transcript.evaluate((node) => {
          node.scrollTop = (node.scrollHeight - node.clientHeight) / 2;
        });
        const before = await scrollTopOf(transcript);
        const pageAt = await page.evaluate(() => scrollY);
        await transcript.hover();
        await page.mouse.wheel(0, -80);
        await expect.poll(() => scrollTopOf(transcript)).toBeLessThan(before);
        await scrollSettled(page, TRANSCRIPT_SEL);
        expect(await page.evaluate(() => scrollY)).toBe(pageAt);
      }

      for (const direction of [-1, 1] as const) {
        await transcript.evaluate((node, dir) => {
          node.scrollTop = dir < 0 ? 0 : node.scrollHeight;
        }, direction);
        await page.mouse.move(2, 300);
        await transcript.hover();
        const pageAt = await page.evaluate(() => scrollY);
        await page.mouse.wheel(0, direction * 80);
        await page.waitForFunction(
          ([prev, dir]: readonly [number, number]) => (scrollY - prev) * dir > 20,
          [pageAt, direction] as const,
        );
        await scrollSettled(page);
        await expect(card).toBeVisible();
      }
    });
  }
});

test("floating thread pages on to its page", async ({ browser, serve }) => {
  const source = leafPage(
    "Page through a contextual thread",
    '<div style="height: 80vh"></div><p id="open">Review the open questions.</p><div style="height: 400vh"></div>',
  );
  for (const [label, isLong] of [
    ["fitting", false],
    ["overflowing", true],
  ] as const) {
    await test.step(label, async () => {
      const served = await serve(source, {
        events: isLong ? LONG_THREAD : [LONG_THREAD_ROOT],
      });
      const page = await openNewPage(browser, served.url);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await resized(page, 1440, 900);
      await page
        .locator("#open")
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click();
      const card = page.locator(".lf-margin-preview");
      await expect(card.locator("leaf-text")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(card.locator(".lf-page-thread")).toBeFocused();
      const transcript = card.locator(".lf-thread-transcript");
      expect((await overflowOf(transcript)) > 0).toBe(isLong);

      for (const [key, toEnd] of [
        ["u", false],
        ["d", true],
      ] as const) {
        await transcript.evaluate((box, end) => {
          box.scrollTop = end ? box.scrollHeight : 0;
        }, toEnd);
        if (isLong) {
          await transcript.evaluate((box) => {
            box.scrollTop = (box.scrollHeight - box.clientHeight) / 2;
          });
          const before = await scrollTopOf(transcript);
          const pageAt = await page.evaluate(() => scrollY);
          await page.keyboard.press(key);
          expect(await scrollTopOf(transcript)).not.toBe(before);
          expect(await page.evaluate(() => scrollY)).toBe(pageAt);
          await transcript.evaluate((box, end) => {
            box.scrollTop = end ? box.scrollHeight : 0;
          }, toEnd);
        }
        const pageAt = await page.evaluate(() => scrollY);
        await page.keyboard.press(key);
        const moved = (await page.evaluate(() => scrollY)) - pageAt;
        if (key === "d") expect(moved).toBeGreaterThan(20);
        else expect(moved).toBeLessThan(-20);
        await expect(card).toBeVisible();
      }

      await transcript.evaluate((box) => {
        box.scrollTop = box.scrollHeight;
      });
      for (let i = 0; i < 8; i += 1) {
        if (!(await card.evaluate((el) => el.getBoundingClientRect().bottom > 0)))
          break;
        await page.keyboard.press("d");
        await rendered(page);
      }
      await expect(card.locator(".lf-page-thread")).toBeFocused();
      expect(await card.evaluate((el) => el.getBoundingClientRect().bottom > 0)).toBe(
        false,
      );
      for (const key of ["d", "u"] as const) {
        const pageAt = await page.evaluate(() => scrollY);
        await page.keyboard.press(key);
        const moved = (await page.evaluate(() => scrollY)) - pageAt;
        if (key === "d") expect(moved).toBeGreaterThan(20);
        else expect(moved).toBeLessThan(-20);
      }
    });
  }
});

test("the margin reply outside the transcript shows its whole ring", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  for (const height of [900, 250]) {
    await test.step(`height=${height}`, async () => {
      const { page, preview, transcript } = await openLongThread(
        browser,
        served,
        height,
      );
      const header = preview.locator(".lf-margin-thread-controls");
      const row = preview.locator(".lf-thread-reply");
      await transcript.evaluate((list) => {
        list.scrollTop = 0;
      });
      await rendered(page);
      const ringTop = await transcript.evaluate((list) =>
        Number.parseFloat(getComputedStyle(list).paddingTop),
      );
      const first = (await preview
        .locator(".lf-thread-transcript .lf-msg-head")
        .first()
        .boundingBox())!;
      expect(first.y - (await transcript.boundingBox())!.y).toBeGreaterThanOrEqual(
        ringTop - 0.5,
      );
      const [headerBox, rowBox] = [
        (await header.boundingBox())!,
        (await row.boundingBox())!,
      ];
      expect(headerBox.y + headerBox.height).toBeLessThanOrEqual(
        (await transcript.boundingBox())!.y,
      );
      const readTops = () =>
        transcript.evaluate((list) =>
          [".lf-msg-head", ".lf-msg-body"].map(
            (part) =>
              list.querySelector(`:scope > .lf-msg ${part}`)!.getBoundingClientRect()
                .top,
          ),
        );
      const before = await readTops();
      await transcript.evaluate((list) => {
        list.scrollTop = 40;
      });
      await rendered(page);
      expectNearObject((await header.boundingBox())!, headerBox, 0.5);
      expectNearObject((await row.boundingBox())!, rowBox, 0.5);
      const after = await readTops();
      expectNear(before[0]! - after[0]!, 40, 0.5);
      expectNear(before[1]! - after[1]!, 40, 0.5);

      const reply = textField(preview, { name: "Reply", exact: true });
      await page.keyboard.press("Tab");
      await reply.focus();
      await expect(reply).toBeFocused();
      const rings = (await ringsDrawn(page)).filter(
        (ring) => ring.sample && ring.who.includes("lf-compose-field"),
      );
      expect(rings).toHaveLength(1);
      expect(rings[0]!.cuts).toEqual([]);

      await transcript.evaluate((list) => {
        const end = list.scrollHeight - list.clientHeight;
        if (list.scrollTop < end) list.scrollTop = end;
      });
      await rendered(page);
      const last = (await transcript.locator(":scope > .lf-msg").last().boundingBox())!;
      expect(last.y + last.height).toBeLessThanOrEqual(
        (await row.boundingBox())!.y + 0.5,
      );
    });
  }
});

test("a margin card rings as one frame and keeps its reply ring over an error", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 1440, 900);
  const marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker');
  await page.keyboard.press("Tab");
  await marker.focus();
  await page.keyboard.press("Enter");

  await test.step("the card wears one frame ring for its keyboard-opened thread", async () => {
    const thread = page.locator(".lf-margin-preview .lf-page-thread");
    await expect(thread).toBeFocused();
    expect(await thread.evaluate((node) => node.matches(":focus-visible"))).toBe(true);
    await rendered(page);
    const drawn = await ringsDrawn(page);
    const worn = drawn.filter((seen) => seen.here);
    expect(
      worn.map((seen) => seen.who.split(" ")[0]!),
      JSON.stringify(drawn),
    ).toEqual(["div.lf-margin-preview-card"]);
    expect(worn[0]!.pseudo, JSON.stringify(drawn)).toBe("after");
    await expect(page.locator(".lf-margin-preview-card")).toHaveAttribute(
      "data-lf-focus-face",
      "over",
    );
    expect(ringFaults(drawn, "on a card the keyboard opened")).toEqual([]);
    const frame = await page.locator(".lf-margin-preview").evaluate((card) => {
      const th = card.querySelector(".lf-page-thread")!;
      const words = th.querySelector(".lf-msg-body")!;
      const field = th.querySelector(".lf-thread-reply .lf-compose-field")!;
      return {
        card: Math.round(card.getBoundingClientRect().left),
        ground: getComputedStyle(th).backgroundColor,
        fieldLeft: Math.round(field.getBoundingClientRect().left),
        fieldBorder: getComputedStyle(field).borderTopStyle,
        inset: Math.round(
          words.getBoundingClientRect().left - card.getBoundingClientRect().left,
        ),
      };
    });
    expect(frame.ground, JSON.stringify(frame)).toBe("rgba(0, 0, 0, 0)");
    expect(frame.fieldBorder, JSON.stringify(frame)).toBe("solid");
    expect(frame.fieldLeft - frame.card, JSON.stringify(frame)).toBe(1);
    expect(frame.inset, JSON.stringify(frame)).toBe(15);
  });

  await test.step("the reply ring stands whole over an error about it", async () => {
    const reply = page.locator(".lf-margin-preview .lf-thread-reply leaf-text");
    await reply.focus();
    await expect(reply).toBeFocused();
    await marginCardInPage.call("failDraft", reply, "Draft kept; can’t be edited here");
    await expect(page.locator(".lf-margin-preview .lf-compose-error")).toBeVisible();
    await rendered(page);
    const drawn = await ringsDrawn(page);
    expect(
      drawn.some((seen) => seen.who.includes("lf-compose-field")),
      JSON.stringify(drawn),
    ).toBe(true);
    expect(ringFaults(drawn, "under an error")).toEqual([]);
  });
});

test("Next question rings its card or embedded options whole", async ({
  browser,
  serve,
}) => {
  await test.step("question reply rings the card", async () => {
    const question = { ...LONG_THREAD[1], question: true };
    const served = await serve(LONG_THREAD_PAGE, {
      events: [LONG_THREAD_ROOT, question],
    });
    const page = await openNewPage(browser, served.url);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resized(page, 1440, 900);
    await page.keyboard.press("q");
    await expect(
      page.locator(`.lf-margin-preview .lf-msg[data-lf-event="${question.id}"]`),
    ).toBeFocused();
    await rendered(page);
    const drawn = await ringsDrawn(page);
    expect(
      drawn.filter((seen) => seen.here).map((seen) => seen.who.split(" ")[0]),
      JSON.stringify(drawn),
    ).toEqual(["div.lf-margin-preview-card"]);
    expect(ringFaults(drawn, "on the reply Next question reached")).toEqual([]);
  });

  await test.step("embedded options wear a whole ring inside the transcript", async () => {
    const question = {
      ...LONG_THREAD[1],
      text:
        "Shall I merge it?\n\n" +
        '<lf-options id="merge">' +
        '<lf-option id="merge-go" label="Merge it once CI passes"><strong>Merge it once CI passes</strong></lf-option>' +
        '<lf-option id="merge-read" label="I will read the diff first"><strong>I will read the diff first</strong> ' +
        "</lf-option></lf-options>",
    };
    const served = await serve(LONG_THREAD_PAGE, {
      events: [LONG_THREAD_ROOT, question],
    });
    const page = await openNewPage(browser, served.url);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resized(page, 1440, 900);
    await page.keyboard.press("q");
    const options = page.locator(".lf-margin-preview lf-options#merge");
    await expect(options).toBeFocused();
    await expect(options).toHaveAttribute("data-lf-in-question", "1");
    const drawn = await ringsDrawn(page);
    const expectedWho = await controlName.call("named", options);
    expect(
      drawn.some((seen) => seen.who === expectedWho),
      JSON.stringify(drawn),
    ).toBe(true);
    expect(ringFaults(drawn, "on the options Next question reached")).toEqual([]);
  });
});

test("opening a summary fold in a card at its end keeps the options or press in view", async ({
  browser,
  serve,
}) => {
  await test.step("Next question shows options folded inside a summary", async () => {
    const served = await serve(LONG_THREAD_PAGE, { events: FOLDED_ASK });
    const page = await openNewPage(browser, served.url);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resized(page, 1440, 900);
    await page.keyboard.press("q");
    const options = page.locator(".lf-margin-preview lf-options#first");
    await expect(options).toBeFocused();
    await scrollSettled(page, TRANSCRIPT_SEL);
    await rendered(page);
    const transcript = page.locator(TRANSCRIPT_SEL);
    await expect(transcript.locator(".lf-summary-expand")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await assertShownInTranscript(options);
  });

  await test.step("pressing the summary disclosure keeps the press where it was", async () => {
    const served = await serve(LONG_THREAD_PAGE, { events: FOLDED_ASK });
    const page = await browser.newPage();
    const { transcript } = await openCardOnOpen(page, served, {
      reducedMotion: "reduce",
    });
    const press = transcript.locator(".lf-summary-expand");
    await press.click();
    await expect(press).toHaveAttribute("aria-expanded", "true");
    await scrollSettled(page, TRANSCRIPT_SEL);
    await rendered(page);
    await assertShownInTranscript(press);
  });
});

test("a short fold pressed in a full card stays under the pointer", async ({
  page,
  serve,
}) => {
  const folded = LONG_THREAD[LONG_THREAD.length - 1]!;
  const served = await serve(LONG_THREAD_PAGE, {
    events: [
      ...LONG_THREAD,
      {
        kind: "reply",
        author: "agent" as const,
        agent: "Claude",
        parent: folded.id,
        responds: folded.id,
        revision: 1,
        text: "The first two close to the page now.",
        id: "d".repeat(32),
      },
      {
        kind: "summary",
        author: "agent" as const,
        agent: "Claude",
        session: "s",
        thread: LONG_THREAD_ROOT.id,
        from: folded.id,
        through: folded.id,
        text: "You asked for the first two.",
      },
    ],
  });
  const { transcript } = await openCardOnOpen(page, served, {
    reducedMotion: "reduce",
  });
  await scrollSettled(page, TRANSCRIPT_SEL);
  await rendered(page);
  const press = transcript.locator(".lf-summary-expand");
  const was = await press.evaluate((node) => node.getBoundingClientRect().top);
  await press.click();
  await expect(press).toHaveAttribute("aria-expanded", "true");
  await expect(
    transcript.locator(`.lf-msg[data-lf-event="${folded.id}"]`),
  ).toBeVisible();
  await scrollSettled(page, TRANSCRIPT_SEL);
  await rendered(page);
  expectNear(await press.evaluate((node) => node.getBoundingClientRect().top), was, 1);
});

test("replies after Next question follow the card's end", async ({ page, serve }) => {
  const question = {
    ...LONG_THREAD[1],
    text:
      "Which layer first?\n\n" +
      '<lf-options id="first">' +
      '<lf-option id="first-menu" label="The menu">The menu</lf-option>' +
      '<lf-option id="first-dialog" label="The dialog">The dialog</lf-option>' +
      "</lf-options>",
  };
  const served = await serve(LONG_THREAD_PAGE, {
    events: [LONG_THREAD_ROOT, question],
  });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 1440, 560);
  await page.keyboard.press("q");
  const options = page.locator(".lf-margin-preview lf-options#first");
  await expect(options).toBeFocused();
  const transcript = page.locator(TRANSCRIPT_SEL);
  for (const words of [
    "While you choose: the menu closes on Escape and on a press outside it.",
    "And the dialog closes on Escape too, returning focus to what opened it.",
  ]) {
    const reply = await appendAgentReply(served, question.id, words);
    await told(page);
    await expect(
      transcript.locator(`.lf-msg[data-lf-event="${reply.id}"]`),
    ).toBeAttached();
  }
  await scrollSettled(page, TRANSCRIPT_SEL);
  await rendered(page);
  expect(await readPastEnd(transcript)).toBeLessThanOrEqual(1);
  const [box, at] = [(await transcript.boundingBox())!, (await options.boundingBox())!];
  expect(box.y - 1).toBeLessThanOrEqual(at.y);
  expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height + 1);
});

test("a card over its words shows the reply to an answer the user picked", async ({
  page,
  serve,
}) => {
  const served = await serve(LOW_PASSAGE_PAGE, {
    events: [LONG_THREAD_ROOT, ASKING_REPLY],
  });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 1000, 900);
  await page
    .locator("#open")
    .evaluate((el) =>
      scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight * 0.85),
    );
  await rendered(page);
  await page.keyboard.press("q");
  const card = page.locator(".lf-margin-preview");
  await expect(card.locator("lf-options#first")).toBeFocused();
  await expect(card).toHaveAttribute("data-lf-thread-placement", "above");
  await cardAtRest(page);
  const news = card.locator(".lf-thread-news");
  const menu = card.locator("#first-menu");

  // While the user chooses, the answers stay where they aim.
  const stood = (await menu.boundingBox())!;
  await agentSays(page, served, "Take your time.");
  await expect(news).toHaveText("1 new");
  expectNearObject((await menu.boundingBox())!, stood, 0.5);

  await sending(page, "the pick", () => menu.click());
  await agentSays(page, served, "The menu goes first, then.");
  await expect(card.locator(".lf-msg", { hasText: "goes first, then" })).toBeVisible();
  await expect(news).toHaveCount(0);

  // A message the user clicks into stays where they read it.
  await card.getByText("goes first, then").click();
  await agentSays(page, served, "The dialog follows it.");
  await expect(news).toHaveText("1 new");
});

test("Next question brings options in a card's answer into view", async ({
  page,
  serve,
}) => {
  const question = {
    ...LONG_THREAD[1],
    text:
      "Which job first?\n\n" +
      '<lf-options id="order">' +
      '<lf-option id="order-mounts" label="Put the mounts back"><strong>Put the mounts back</strong></lf-option>' +
      '<lf-option id="order-camera" label="Install the camera"><strong>Install the camera</strong></lf-option>' +
      "</lf-options>",
  };
  const served = await serve(FAR_THREAD_PAGE, {
    events: [LONG_THREAD_ROOT, question],
  });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 1440, 900);
  await page.keyboard.press("q");
  const options = page.locator(".lf-margin-preview lf-options#order");
  await expect(options).toBeFocused();
  await expect(options).toBeInViewport({ ratio: 1 });
  await page.goBack();
  await expect(page.locator("#open")).toBeAttached();
  await page.waitForFunction(() => scrollY === 0);
});

test("Next question opens a long question clear of its words far below", async ({
  page,
  serve,
}) => {
  const question = {
    ...LONG_THREAD[1],
    text: "Should the old layer close to the page or to the control? ".repeat(14),
    question: true,
  };
  const served = await serve(FAR_THREAD_PAGE, {
    events: [LONG_THREAD_ROOT, question],
  });
  await openPage(page, served.url);
  await resized(page, 1000, 700);
  await page.keyboard.press("q");
  const card = page.locator(".lf-margin-preview");
  await expect(card.locator(`.lf-msg[data-lf-event="${question.id}"]`)).toBeFocused();
  await scrollSettled(page);
  await cardAtRest(page);
  await rendered(page);
  const [words, stands] = [
    (await page.locator("#open p").boundingBox())!,
    (await card.boundingBox())!,
  ];
  expect(stands.height).toBeGreaterThan(300);
  expect(
    stands.y >= words.y + words.height || stands.y + stands.height <= words.y,
    JSON.stringify({ card: stands, words }),
  ).toBe(true);
  const landed = await page.evaluate(() => scrollY);
  await page.evaluate(() => scrollBy(0, 120));
  await scrollSettled(page);
  await cardAtRest(page);
  await rendered(page);
  expect(await page.evaluate(() => scrollY)).toBe(landed + 120);
});

test("news at a card's end shows where its held edge keeps the reply still", async ({
  browser,
  serve,
}) => {
  for (const [width, height, side] of [
    [1440, 900, "right"],
    [1000, 600, "below"],
  ] as const) {
    await test.step(side, async () => {
      const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
      const page = await browser.newPage();
      const { preview, editor } = await openCardOnOpen(page, served, { width, height });
      await expect(preview).toHaveAttribute("data-lf-thread-placement", side);
      await expect(editor).toBeFocused();
      const resting = await readReplyBox(preview);

      await agentSays(
        page,
        served,
        "They are hard to follow because each closes elsewhere.",
      );
      await expect(
        preview.locator(".lf-msg", { hasText: "each closes elsewhere" }),
      ).toBeVisible();
      await expect(preview.locator(".lf-thread-news:visible")).toHaveCount(0);
      await rendered(page);
      expect((await readReplyBox(preview))[0]).toBeGreaterThan(resting[0] + 10);

      await page.keyboard.type("Which");
      await rendered(page);
      const typed = await readReplyBox(preview);
      await agentSays(page, served, "One more thing about the second layer.");
      if (side === "below") {
        await expect(preview.locator(".lf-thread-news")).toHaveText("1 new");
        await expect(
          preview.locator(".lf-msg", { hasText: "One more thing" }),
        ).toHaveCount(0);
      } else {
        await expect(
          preview.locator(".lf-msg", { hasText: "One more thing" }),
        ).toBeVisible();
        await expect(preview.locator(".lf-thread-news:visible")).toHaveCount(0);
      }
      await rendered(page);
      const after = await readReplyBox(preview);
      expectNear(after[0], typed[0], 0.5);
      expectNear(after[1], typed[1], 0.5);
    });
  }
});

test("the answer to a comment sent low in the window shows whole", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "A comment low in the window",
      '<div style="height: 60vh"></div><p id="low">Sizes marked with a tilde are estimated from mass.</p><div style="height: 200vh"></div>',
    ),
  );
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 1024, 768);
  await page.locator("#low").click({ modifiers: ["Alt"], position: { x: 40, y: 8 } });
  await page.keyboard.insertText(
    "What does the tilde mean here? If these sizes are guessed from mass, say so " +
      "on the page and let me filter to only the measured ones.",
  );
  await sending(page, "the comment", () => page.keyboard.press("Enter"));
  const card = page.locator(".lf-margin-preview");
  await expect(card).toHaveAttribute("data-lf-thread-placement", /.+/);
  await rendered(page);
  const root = (await card.locator(".lf-page-thread").getAttribute("data-lf-thread"))!;
  const transcript = card.locator(".lf-thread-transcript");

  const expectShowsWhole = async (words: string) => {
    const message = transcript.locator(".lf-msg, .lf-thread-working", {
      hasText: words,
    });
    await expect(message).toBeVisible();
    await rendered(page);
    await expect(card.locator(".lf-new-reply")).toHaveCount(0);
    const [shown, room] = [
      (await message.boundingBox())!,
      (await transcript.boundingBox())!,
    ];
    expect(room.y - 0.5).toBeLessThanOrEqual(shown.y);
    expect(shown.y + shown.height).toBeLessThanOrEqual(room.y + room.height + 0.5);
    expect(room.y + room.height).toBeLessThanOrEqual(768);
  };

  await agentSays(
    page,
    served,
    "Checking how the sizes were estimated and where the page says so.",
    { parent: root, progress: true },
  );
  await expectShowsWhole("Checking how the sizes");

  await agentSays(
    page,
    served,
    "The tilde marks a size estimated from mass using the relation the " +
      "page describes. I said so beside the Size filter; the page has no " +
      "measured-only filter yet, so its Size filter still includes estimates.",
    { parent: root, responds: root },
  );
  await expectShowsWhole("The tilde marks a size");
});

test("news under a card's words waits while its reply box holds words, and shows while it is empty", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const { preview, editor } = await openCardOnOpen(page, served, {
    width: 1000,
    height: 600,
  });
  await expect(preview).toHaveAttribute("data-lf-thread-placement", "below");
  await expect(editor).toBeFocused();
  const news = preview.locator(".lf-thread-news");

  await agentSays(page, served, "Shown beside the empty box.");
  await expect(preview.locator(".lf-msg", { hasText: "Shown beside" })).toBeVisible();
  await page.keyboard.type("W");
  await agentSays(page, served, "Held once a word was typed.");
  await expect(news).toHaveText("1 new");
  await page.keyboard.press("Backspace");
  await expect(preview.locator(".lf-msg", { hasText: "Held once" })).toBeVisible();

  await page.keyboard.type("Second.");
  await sending(page, "the turn", () => page.keyboard.press("ControlOrMeta+Enter"));
  await rendered(page);
  await expect(preview.locator(".lf-page-thread")).toBeFocused();
  await agentSays(page, served, "Shown again after the send.");
  await expect(preview.locator(".lf-msg", { hasText: "Shown again" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(editor).toBeFocused();
  // The caret waits in the empty box for what they sent to be answered.
  await agentSays(page, served, "Shown once they came back.");
  await expect(preview.locator(".lf-msg", { hasText: "Shown once" })).toBeVisible();
  await expect(news).toHaveCount(0);
});

test("long transcript scroll stays put on entering reply, typing, and wheeling to end", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });

  await test.step("entering reply from thread keeps page and transcript scroll", async () => {
    const { page, preview, transcript } = await openLongThread(browser, served);
    await transcript.evaluate((list) => {
      (list as HTMLElement).style.overflowAnchor = "none";
    });
    await page.keyboard.press("Escape");
    await expect(preview.locator(".lf-page-thread")).toBeFocused();
    await rendered(page);
    const before = [await page.evaluate(() => scrollY), await scrollTopOf(transcript)];
    await page.keyboard.press("Enter");
    await expect(preview.locator("leaf-text")).toBeFocused();
    await rendered(page);
    await scrollSettled(page, ".lf-thread-transcript");
    expect([await page.evaluate(() => scrollY), await scrollTopOf(transcript)]).toEqual(
      before,
    );
  });

  await test.step("wheeling transcript to end triggers no scroll write", async () => {
    const { page, transcript } = await openLongThread(browser, served);
    await transcript.evaluate((list) => {
      const box = list as HTMLElement & { lfWrites?: string[] };
      box.lfWrites = [];
      for (const name of ["scrollTo", "scroll", "scrollBy"] as const) {
        const own = box[name].bind(box);
        box[name] = ((...args: unknown[]) => {
          box.lfWrites!.push(name);
          return (own as (...a: unknown[]) => unknown)(...args);
        }) as (typeof box)[typeof name];
      }
    });
    await page.mouse.wheel(0, 2000);
    await expect.poll(() => readPastEnd(transcript)).toBeLessThan(1);
    await scrollSettled(page, TRANSCRIPT_SEL);
    await rendered(page);
    expect(
      await transcript.evaluate(
        (list) => (list as HTMLElement & { lfWrites?: string[] }).lfWrites,
      ),
    ).toEqual([]);
  });

  await test.step("typing in reply leaves transcript scrollTop unchanged", async () => {
    const { page, editor, transcript } = await longThreadInReply(browser, served);
    await transcript.evaluate((list) => {
      list.scrollTop = 100;
    });
    await rendered(page);
    await editor.pressSequentially("twenty characters!!!");
    await rendered(page);
    expect(await scrollTopOf(transcript)).toBe(100);
  });
});

test("a margin reply send shows the sent turn from end or partway", async ({
  browser,
  serve,
}) => {
  for (const place of ["end", "partway"] as const) {
    await test.step(place, async () => {
      const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
      const { page, preview, editor, transcript } = await longThreadInReply(
        browser,
        served,
      );
      await writeField(editor, "My new reply words");
      await transcript.evaluate((list, where) => {
        list.scrollTop = where === "end" ? list.scrollHeight : 40;
      }, place);
      await sending(page, "the reply", () => editor.press("Enter"));
      const sent = preview.locator(".lf-msg").last();
      await expect(sent).toContainText("My new reply words");
      await rendered(page);
      expect((await readShownAboveReply(sent)).shown).toBe(true);
    });
  }
});

test("a card send grows the card down past what the user read", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const { preview, transcript } = await openCardOnOpen(page, served);
  const editor = textField(preview, { name: "Reply", exact: true });
  await editor.click();
  await writeField(editor, "And the mobile cohort too.\nAnd the weekend shift.");
  await rendered(page);
  const stood = await readFullCardDrawn(preview);
  const stoodHeight = (await preview.locator(".lf-margin-preview-card").boundingBox())!
    .height;
  await holdMotion(page);
  await sending(page, "the reply", () => editor.press("Enter"));
  await expect(preview.locator(".lf-msg")).toHaveCount(2);
  await rendered(page);
  const drawn = await readFullCardDrawn(preview);
  const ringState = await preview.evaluate((card) => {
    const field = card.querySelector(".lf-compose-field");
    const face = card.querySelector(".lf-margin-preview-card")!;
    const replyMsg = card.querySelectorAll(".lf-msg")[1];
    return {
      fieldMarked: Boolean(field?.querySelector(":scope > leaf-text:focus")),
      fieldOutlineHeld: Boolean(
        field
          ?.getAnimations()
          .some((a) =>
            (a.effect as KeyframeEffect | null)
              ?.getKeyframes()
              .some((k) => "outlineColor" in k),
          ),
      ),
      cardTop: Math.round(face.getBoundingClientRect().top),
      faceHeight: face.getBoundingClientRect().height,
      replyGrowing: replyMsg?.hasAttribute("data-lf-append-tail"),
    };
  });
  await releaseMotion(page, "finish");
  await cardAtRest(page);
  const rest = await readFullCardDrawn(preview);
  const restHeight = (await preview.locator(".lf-margin-preview-card").boundingBox())!
    .height;

  expect(ringState.fieldMarked, JSON.stringify(ringState)).toBe(false);
  expect(ringState.fieldOutlineHeld, JSON.stringify(ringState)).toBe(false);
  expect(ringState.replyGrowing, JSON.stringify(ringState)).toBe(true);
  expectNear(ringState.faceHeight, stoodHeight, 1, ringState);
  expectNear(ringState.cardTop, stood.outline, 2, ringState);
  for (const reading of [drawn, rest]) {
    expectNear(reading.outline, stood.outline, 1, { stood, reading });
    expectNear(reading.controls, stood.controls, 1, { stood, reading });
    expectNear(reading.turns[0]!, stood.turns[0]!, 1, { stood, reading });
  }
  expect(rest.turns[1]!).toBeGreaterThan(stood.turns[0]! + 10);
  expect(restHeight).toBeGreaterThan(stoodHeight + 10);
  expect(await overflowOf(transcript)).toBeLessThanOrEqual(0);
});

for (const surface of ["card", "panel"] as const) {
  test(
    `a sent reply's words leave from where they stood in the box (${surface})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
      await page.addInitScript(EDITOR_ROOTS);
      let box: Locator;
      let editor: Locator;
      if (surface === "card") {
        box = (await openCardOnOpen(page, served)).preview;
        editor = textField(box, { name: "Reply", exact: true });
      } else {
        await floating(page, served.url);
        await writeField(field(page), "Could the rollback cover the weekend?");
        await sending(page, "the comment", () =>
          pressKeys(page, "ControlOrMeta+Enter"),
        );
        box = viewOf(page, "thread");
        editor = field(page);
      }
      await writeField(
        editor,
        "This is a fairly long sentence. We would like to find out whether it fits on " +
          "one line or wraps onto the next one.",
      );
      await rendered(page);
      const typed = (await linesOf(editor))[0]!;
      await holdMotion(page);
      await sending(page, "the reply", () => editor.press("Enter"));
      const message = box.locator(".lf-msg").nth(1);
      const words = message.locator(".lf-msg-text");
      await expect(words).toBeVisible();
      await rendered(page);
      expectNear((await linesOf(words))[0]!.top, typed.top, 1);
      expect(await words.evaluate(undrawnWords)).toEqual([]);

      // A press on the box during the move focuses it and shows it at once, and the
      // words go straight to their place.
      await editor.click();
      await expect(page.locator(".lf-thread-reply:has(leaf-text:focus)")).toHaveCSS(
        "opacity",
        "1",
      );
      const ended = (await linesOf(words))[0]!.top;
      await releaseMotion(page, "finish");
      await rendered(page);
      expectNear((await linesOf(words))[0]!.top, ended, 0.5);
      expect(ended - (await readEdges(message)).top).toBeGreaterThan(typed.height);
    },
  );
}

test("a reply finished after a reload leaves what the user read where it is as it is sent", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const words = "And the mobile cohort too.";
  const begun = await openCardOnOpen(page, served);
  await writeField(textField(begun.preview, { name: "Reply", exact: true }), words);
  await rendered(page);
  await openPage(page, served.url);
  const { preview } = await openCardOnOpen(page, served);
  const editor = textField(preview, { name: "Reply", exact: true });
  await expect(editor).toHaveJSProperty("value", words);
  await editor.click();
  await rendered(page);
  const stood = await readFullCardDrawn(preview);
  await sending(page, "the reply", () => editor.press("Enter"));
  await expect(preview.locator(".lf-msg")).toHaveCount(2);
  await cardAtRest(page);
  const rest = await readFullCardDrawn(preview);
  expectNear(rest.outline, stood.outline, 1, { stood, rest });
  expectNear(rest.turns[0]!, stood.turns[0]!, 1, { stood, rest });
});

test("a send from a full card rides its turns and names up", async ({
  browser,
  serve,
}) => {
  const { page, preview, transcript, stood } = await sendingFromAFullCard(
    browser,
    serve,
  );
  await releaseMotion(page, "finish");
  await cardAtRest(page);
  const rest = await readFullCardDrawn(preview);
  expectNear(rest.outline, stood.outline, 1, { stood, rest });
  expectNear(rest.controls, stood.controls, 1, { stood, rest });
  const moved = stood.turns.map((s, i) => s - rest.turns[i]!);
  expect(Math.min(...moved), `the turns did not move up: ${moved}`).toBeGreaterThan(10);
  expect(Math.max(...moved) - Math.min(...moved)).toBeLessThan(1);
  expect(await readPastEnd(transcript)).toBeLessThan(2);
});

test("news during a card's ride lands at its end", async ({ browser, serve }) => {
  const { served, page, preview, transcript } = await sendingFromAFullCard(
    browser,
    serve,
  );
  const responds = (await preview
    .locator(".lf-msg")
    .last()
    .getAttribute("data-lf-event"))!;
  await agentSays(page, served, "Noted, the weekend shift as well.", { responds });
  await expect(preview.locator(".lf-msg")).toHaveCount(5);
  await rendered(page);
  await releaseMotion(page, "finish");
  await cardAtRest(page);
  await rendered(page);
  expect(await readPastEnd(transcript)).toBeLessThan(2);
});

async function assertScrollAfterSendKeepsTurns(
  browser: Browser,
  serve: ServeFixture,
  scroll: "wheel" | "answer" | "unheard",
) {
  const { served, page, preview, transcript } = await sendingFromAFullCard(
    browser,
    serve,
  );
  const sent = await scrollTopOf(transcript);
  if (scroll === "unheard") {
    await page.evaluate(() => {
      const handler = (event: Event) => event.stopImmediatePropagation();
      (window as Window & { __heldScroll?: EventListener }).__heldScroll = handler;
      addEventListener("scroll", handler, { capture: true });
    });
  }
  if (scroll === "wheel" || scroll === "unheard") {
    await transcript.hover();
    await page.mouse.wheel(0, -100);
  } else {
    const responds = (await preview
      .locator(".lf-msg")
      .last()
      .getAttribute("data-lf-event"))!;
    await agentSays(page, served, "Noted, the weekend shift as well.", { responds });
  }
  await expect.poll(() => scrollTopOf(transcript)).not.toBe(sent);
  await scrollSettled(page, TRANSCRIPT_SEL);
  const scrolled = await readTurnsInContent(preview);
  const draft = "Or Monday.\nOr Tuesday.\nOr Wednesday.";
  await writeDraftElsewhere(page, `reply:${LONG_THREAD_ROOT.id}`, draft);
  await expect(textField(preview, { name: "Reply", exact: true })).toHaveJSProperty(
    "value",
    draft,
  );
  await rendered(page);
  const landed = await readTurnsInContent(preview);
  await page.evaluate(() => {
    const win = window as MotionWindow & { __heldScroll?: EventListener };
    if (win.__heldScroll) {
      removeEventListener("scroll", win.__heldScroll, { capture: true });
    }
  });
  await releaseMotion(page, "finish");
  expect(landed).toHaveLength(scrolled.length);
  for (const [i, value] of scrolled.entries()) {
    expectNear(landed[i]!, value, 1, { scrolled, landed });
  }
}

test(
  "a wheel scroll after a card send keeps its turns through a draft reading",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    await assertScrollAfterSendKeepsTurns(browser, serve, "wheel");
  },
);

test("an answer or unheard scroll after a card send keeps its turns through a draft reading", async ({
  browser,
  serve,
}) => {
  for (const scroll of ["answer", "unheard"] as const) {
    await test.step(scroll, async () => {
      await assertScrollAfterSendKeepsTurns(browser, serve, scroll);
    });
  }
});

test("a press on a moving card reaches what it aims at", async ({ page, serve }) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const { preview } = await openCardOnOpen(page, served);
  const editor = textField(preview, { name: "Reply", exact: true });
  await editor.click();
  await writeField(editor, "A first line.\nAnd a second line.");
  await rendered(page);
  await holdMotion(page);
  await sending(page, "the reply", () => editor.press("Enter"));
  await page.waitForFunction(() =>
    Boolean((window as MotionWindow).__lfHeld?.some((m) => m.playState !== "idle")),
  );
  const close = (await preview.locator(".lf-margin-preview-close").boundingBox())!;
  await page.mouse.click(close.x + close.width / 2, close.y + close.height / 2);
  await expect(preview).toBeHidden();
  await releaseMotion(page, "finish");
});

test("a press that changes the edge holding a card replaces it cleanly", async ({
  page,
  serve,
}) => {
  const served = await serve(LOW_PASSAGE_PAGE, { events: FOLDED_THREAD });
  const { preview } = await openCardOnOpen(page, served);
  await page.keyboard.press("Escape");
  await expect(preview.locator(".lf-page-thread")).toBeFocused();
  const disclosure = preview.locator(".lf-summary-expand");
  await expect(disclosure).toHaveText("2 messages");
  await expect(disclosure).toHaveAttribute("aria-expanded", "false");

  const footAfterScrolling = async (by: number) => {
    await page.evaluate((dy) => document.scrollingElement!.scrollBy(0, dy), by);
    await scrollSettled(page);
    await rendered(page);
    await cardAtRest(page);
    const box = (await preview.boundingBox())!;
    return box.y + box.height;
  };

  await page.locator("#open").evaluate((node) => node.scrollIntoView({ block: "end" }));
  const held = await footAfterScrolling(0);
  const beside = await footAfterScrolling(400);
  expect(beside).toBeLessThan(held - 100);
  expectNear(await footAfterScrolling(-(held - 10 - beside)), held - 10, 1);
  const stood = (await readFullCardDrawn(preview)).outline;
  await disclosure.click();
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  await rendered(page);
  await cardAtRest(page);
  const heldUp = (await readFullCardDrawn(preview)).outline;
  expect(heldUp).toBeLessThan(stood - 5);
  await disclosure.click();
  await expect(disclosure).toHaveAttribute("aria-expanded", "false");
  await rendered(page);
  await cardAtRest(page);
  const rest = (await readFullCardDrawn(preview)).outline;
  expect(rest).toBeGreaterThan(heldUp + 5);
  expectNear(rest, stood, 1);
});

test("a card a scroll moves onto or off the window's foot as it resizes stays placed", async ({
  page,
  serve,
}) => {
  const served = await serve(LOW_PASSAGE_PAGE, { events: [LONG_THREAD_ROOT] });
  const { preview, transcript } = await openCardOnOpen(page, served);
  await page.keyboard.press("Escape");
  await expect(preview.locator(".lf-page-thread")).toBeFocused();

  const settleOutline = async () => {
    await scrollSettled(page);
    await rendered(page);
    await cardAtRest(page);
    return readCardOutline(preview);
  };

  const scrollResizing = async (by: number, padding: string) => {
    await transcript.evaluate(
      (node, [dy, pad]: readonly [number, string]) =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => {
            document.scrollingElement!.scrollBy(0, dy);
            (node as HTMLElement).style.paddingBottom = pad;
            done();
          }),
        ),
      [by, padding] as const,
    );
    return settleOutline();
  };

  await page.locator("#open").evaluate((node) => node.scrollIntoView({ block: "end" }));
  const held = (await settleOutline())[1];
  let rest = await scrollResizing(200, "20px");
  expect(rest[1]).toBeLessThan(held - 20);
  rest = await scrollResizing(-200, "0px");
  expectNear(rest[1], held, 1);
  for (const [passage, padding, by] of [
    [650, "141px", -50],
    [600, "121px", -60],
  ] as const) {
    await transcript.evaluate((node, pad) => {
      (node as HTMLElement).style.paddingBottom = pad;
    }, padding);
    const top = await page
      .locator("#open")
      .evaluate((node) => node.getBoundingClientRect().top);
    await page.evaluate(
      (dy) => document.scrollingElement!.scrollBy(0, dy),
      top - passage,
    );
    await settleOutline();
    rest = await scrollResizing(by, "0px");
    expect(rest[1]).toBeLessThan(held - 20);
    expect(rest[1]).toBeLessThanOrEqual(held + 1);
  }
});

test("a growing margin reply keeps its whole ring from the first frame", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const { preview } = await openCardOnOpen(page, served);
  const editor = textField(preview, { name: "Reply", exact: true });
  await editor.click();
  await writeField(editor, "A first line.");
  await rendered(page);
  await cardAtRest(page);
  const field = preview.locator(".lf-thread-reply .lf-compose-field");
  const before = (await field.boundingBox())!;
  const ring = await field.evaluate(
    (node) =>
      getComputedStyle(node, "::after").outlineColor.match(/\d+/g)!.map(Number) as [
        number,
        number,
        number,
      ],
  );
  await holdMotion(page);
  await page.keyboard.press("Shift+Enter");
  await expect
    .poll(async () => (await field.boundingBox())!.height)
    .toBeGreaterThan(before.height + 10);
  await oneFrame(page);
  expect(
    await page.evaluate(() =>
      Boolean((window as MotionWindow).__lfHeld?.some((m) => m.playState !== "idle")),
    ),
  ).toBe(false);

  const stood = (await field.boundingBox())!;
  const shot = await page.screenshot({
    clip: {
      x: stood.x - 4,
      y: stood.y - 4,
      width: stood.width + 8,
      height: stood.height + 8,
    },
  });
  const xs = Array.from(
    { length: Math.max(0, Math.round(stood.width) - 40) },
    (_, i) => i + 24,
  );
  const points: [number, number][] = [
    ...xs.map((x): [number, number] => [x, 5]),
    ...xs.map((x): [number, number] => [x, stood.height + 3]),
  ];
  const { pixels } = await samplePng(page, shot, points, stood.width + 8);
  const share = (slice: readonly (readonly [number, number, number])[]) =>
    slice.filter(
      (seen) =>
        Math.abs(seen[0] - ring[0]) +
          Math.abs(seen[1] - ring[1]) +
          Math.abs(seen[2] - ring[2]) <
        90,
    ).length / slice.length;
  const edges = {
    top: share(pixels.slice(0, xs.length)),
    bottom: share(pixels.slice(xs.length)),
  };
  await releaseMotion(page, "finish");
  expect(Math.min(edges.top, edges.bottom), JSON.stringify(edges)).toBeGreaterThan(0.8);
});

test("a block pasted into a margin reply keeps the last turn above it", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  const { page, preview, editor, transcript } = await longThreadInReply(
    browser,
    served,
  );
  await transcript.evaluate((list) => {
    list.scrollTop = list.scrollHeight;
  });
  await editor.pressSequentially("first");
  await rendered(page);
  const before = await cardAndReply(page);
  await page.keyboard.insertText(
    "\n" + Array.from({ length: 30 }, (_, n) => `pasted ${n}`).join("\n"),
  );
  await rendered(page);
  const after = await cardAndReply(page);
  expectNear(after.cardTop, before.cardTop, 0.5, { before, after });
  expectNear(after.cardBottom, before.cardBottom, 0.5, { before, after });
  expect(after.editorBottom - after.editorTop).toBeGreaterThan(
    before.editorBottom - before.editorTop,
  );
  expect(await scrollTopOf(editor)).toBeGreaterThan(0);
  const caret = await focusedEditorCaret(page);
  expect(caret.selection, JSON.stringify(caret)).toBe(caret.length);
  expect(caret.caretTop, JSON.stringify(caret)).toBeGreaterThanOrEqual(caret.boxTop);
  expect(caret.caretBottom, JSON.stringify(caret)).toBeLessThanOrEqual(caret.boxBottom);
  expect((await readShownAboveReply(preview.locator(".lf-msg").last())).shown).toBe(
    true,
  );
});

test("a growing margin reply keeps the previous turn visible", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  const { preview, transcript, editor } = await openCardOnOpen(page, served, {
    width: 1440,
    height: 250,
  });
  await textField(preview, { name: "Reply", exact: true }).click();
  await transcript.evaluate((list) => {
    list.scrollTop = list.scrollHeight;
  });
  await writeField(editor, "A reply that grows.\n".repeat(30));
  const visible = await transcript
    .locator(".lf-msg")
    .last()
    .evaluate((message) => {
      const list = message.closest(".lf-thread-transcript")!;
      const ed = list
        .closest(".lf-page-thread")!
        .querySelector("leaf-text")!
        .getBoundingClientRect();
      return {
        tail: message.getBoundingClientRect().bottom,
        top: list.getBoundingClientRect().top,
        editor: ed.top,
      };
    });
  expect(visible.tail, JSON.stringify(visible)).toBeGreaterThanOrEqual(
    visible.top + 20,
  );
  expect(visible.tail, JSON.stringify(visible)).toBeLessThanOrEqual(visible.editor);
  expect(await scrollTopOf(editor)).toBeGreaterThan(0);
});

test("a card at its end stays at its end when the window shortens and when a picture loads", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  const { transcript } = await openCardOnOpen(page, served, {
    reducedMotion: "reduce",
  });
  expect(await readPastEnd(transcript)).toBeLessThanOrEqual(1);

  await test.step("shortening the window keeps the last turn at the end", async () => {
    const room = await transcript.evaluate((list) => list.clientHeight);
    await resized(page, 1440, 700);
    await rendered(page);
    expect(await transcript.evaluate((list) => list.clientHeight)).toBeLessThan(
      room - 100,
    );
    expect(await readPastEnd(transcript)).toBeLessThanOrEqual(1);
    await resized(page, 1440, 900);
    await rendered(page);
  });

  await test.step("loading a picture in the last turn keeps the transcript at its end", async () => {
    const held = await holdMatching(page, () => true, "**/media/051bee487bfb5d13.png");
    await agentSays(
      page,
      served,
      "The capture:\n\n![Release output](/media/051bee487bfb5d13.png)",
    );
    const route = await held.next();
    await rendered(page);
    expect(await readPastEnd(transcript)).toBeLessThanOrEqual(1);
    const picture = transcript.locator('img[src$="/media/051bee487bfb5d13.png"]');
    const before = (await picture.boundingBox())!.height;
    const pixels = fs.readFileSync(
      path.join(exampleMediaDir(), "051bee487bfb5d13.png"),
    );
    await route.fulfill({ body: pixels, contentType: "image/png" });
    await held.release();
    await expect
      .poll(() =>
        picture.evaluate(
          (img, prev) =>
            (img as HTMLImageElement).complete &&
            img.getBoundingClientRect().height > prev + 40,
          before,
        ),
      )
      .toBe(true);
    await rendered(page);
    expect(await readPastEnd(transcript)).toBeLessThanOrEqual(1);
  });
});

test("a margin reply grows before it scrolls", async ({ browser, serve }) => {
  for (const commentRepeats of [0, 17]) {
    await test.step(`commentRepeats=${commentRepeats}`, async () => {
      const root = commentRepeats
        ? {
            ...LONG_THREAD_ROOT,
            text: "The export must keep each tenant's credits separate. ".repeat(
              commentRepeats,
            ),
          }
        : LONG_THREAD_ROOT;
      const served = await serve(LONG_THREAD_PAGE, { events: [root] });
      const page = await browser.newPage();
      const { preview, transcript, editor } = await openCardOnOpen(page, served, {
        width: 1440,
        height: commentRepeats ? 600 : 900,
      });
      await textField(preview, { name: "Reply", exact: true }).click();
      await rendered(page);
      if (!commentRepeats) expect(await overflowOf(transcript)).toBeLessThanOrEqual(1);
      await writeField(
        editor,
        Array.from({ length: 5 }, () => "A reply with several lines.").join("\n"),
      );
      expect(
        await editor.evaluate(
          (input) =>
            input.getBoundingClientRect().height >=
            5 * Number.parseFloat(getComputedStyle(input).lineHeight),
        ),
      ).toBe(true);
      expect(await overflowOf(editor)).toBeLessThanOrEqual(1);
    });
  }
});

test("a margin reply with a pasted image keeps its editor and attachment visible", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  const { page, preview, editor, transcript } = await longThreadInReply(
    browser,
    served,
  );
  await dispatchPaste(
    editor,
    fs.readFileSync(path.join(exampleMediaDir(), "051bee487bfb5d13.png")),
  );
  const image = preview.locator(".lf-compose-media img");
  await expect(image).toHaveCount(1);
  await rendered(page);
  const clearance = await image.evaluate((img) => {
    const field = img.closest(".lf-thread-reply")!.querySelector(".lf-compose-field")!;
    const worn = [
      getComputedStyle(field, "::after"),
      getComputedStyle(field.querySelector("leaf-text")!),
    ].filter((s) => s.outlineStyle !== "none");
    const ring = Math.max(
      0,
      ...worn.map(
        (s) =>
          -(Number.parseFloat(s.top) || 0) +
          Number.parseFloat(s.outlineWidth) +
          Number.parseFloat(s.outlineOffset),
      ),
    );
    const shelf = getComputedStyle(img.closest(".lf-compose-media")!);
    return {
      worn: worn.length,
      gap: Number.parseFloat(shelf.getPropertyValue("--lf-media-gap")),
      clear:
        field.getBoundingClientRect().top - ring - img.getBoundingClientRect().bottom,
    };
  });
  expect(clearance.worn, JSON.stringify(clearance)).toBeGreaterThan(0);
  expect(clearance.clear, JSON.stringify(clearance)).toBeGreaterThanOrEqual(
    clearance.gap - 0.5,
  );

  await writeField(
    editor,
    Array.from({ length: 30 }, (_, n) => `A reply with several lines, line ${n}.`).join(
      "\n",
    ),
  );
  await rendered(page);
  const bounds = await image.evaluate((img) => {
    const card = img.closest(".lf-margin-preview")!.getBoundingClientRect();
    const input = img
      .closest(".lf-thread-reply")!
      .querySelector("leaf-text")!
      .getBoundingClientRect();
    const media = img.getBoundingClientRect();
    return {
      cardTop: card.top,
      cardBottom: card.bottom,
      imageTop: media.top,
      imageBottom: media.bottom,
      imageHeight: media.height,
      inputTop: input.top,
      inputBottom: input.bottom,
    };
  });
  expect(bounds.imageHeight).toBeGreaterThanOrEqual(50);
  expect(bounds.imageTop).toBeGreaterThanOrEqual(bounds.cardTop);
  expect(bounds.imageBottom).toBeLessThanOrEqual(bounds.inputTop);
  expect(bounds.inputBottom).toBeLessThanOrEqual(bounds.cardBottom);
  expect(await scrollTopOf(editor)).toBeGreaterThan(0);
  await editor.press("ControlOrMeta+End");
  await rendered(page);
  const caret = await focusedEditorCaret(page);
  expect(caret.caretTop, JSON.stringify(caret)).toBeGreaterThanOrEqual(caret.boxTop);
  expect(caret.caretBottom, JSON.stringify(caret)).toBeLessThanOrEqual(caret.boxBottom);
  expect(await transcript.evaluate((list) => list.clientHeight)).toBeGreaterThanOrEqual(
    20,
  );
});

test("an incoming margin reply follows only at the tail", async ({ page, serve }) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  const { transcript } = await openCardOnOpen(page, served);
  await transcript.evaluate((list) => {
    list.scrollTop = list.scrollHeight;
  });
  const before = await scrollTopOf(transcript);
  const newest = await agentSays(
    page,
    served,
    "A new answer at the end of this thread. ".repeat(8),
  );
  const incoming = transcript.locator(`[data-lf-event="${newest.id}"]`);
  await expect(incoming).toBeVisible();
  await expect.poll(() => scrollTopOf(transcript)).toBeGreaterThan(before);
  await scrollSettled(page, TRANSCRIPT_SEL);
  expect(
    await incoming.evaluate(
      (msg) =>
        msg.getBoundingClientRect().bottom <=
        msg.closest(".lf-thread-transcript")!.getBoundingClientRect().bottom,
    ),
  ).toBe(true);

  const atTail = await scrollTopOf(transcript);
  for (const [words, count] of [
    ["The answer now has more detail. ", 25],
    ["The answer now has even more detail. ", 30],
  ] as const) {
    await served.appendEvent({
      kind: "edit",
      author: "agent",
      agent: "Codex",
      message: newest.id,
      text: words.repeat(count),
    });
    await told(page);
  }
  await expect.poll(() => scrollTopOf(transcript)).toBeGreaterThan(atTail);
  await scrollSettled(page, TRANSCRIPT_SEL);
  expect(await readPastEnd(transcript)).toBeLessThanOrEqual(2);
  expect(
    await incoming.evaluate(
      (msg) =>
        msg.getBoundingClientRect().bottom <=
        msg
          .closest(".lf-page-thread")!
          .querySelector(".lf-thread-reply")!
          .getBoundingClientRect().top,
    ),
  ).toBe(true);

  await transcript.evaluate((list) => {
    list.scrollTop -= 10;
  });
  const earlier = await scrollTopOf(transcript);
  await agentSays(page, served, "A later answer should not interrupt earlier reading.");
  expectNear(await scrollTopOf(transcript), earlier, 2);
});

test("the margin reply keeps its shape when the user enters it", async ({
  browser,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE, { events: [COMMENT_ON_QUESTION] });
  const page = await openNewPage(browser, served.url, { colorScheme: "light" });
  await resized(page, 1440, 900);
  await page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click();

  const preview = page.locator(".lf-margin-preview");
  const reply = textField(preview, { name: "Reply", exact: true });
  await expect(reply).toBeVisible();
  await reply.scrollIntoViewIfNeeded();
  await rendered(page);
  const restingBox = (await reply.boundingBox())!;
  const field = preview.locator(".lf-thread-reply .lf-compose-field");
  const restingFieldBox = (await field.boundingBox())!;
  const messageLeft = (await preview.locator(".lf-msg-text").first().boundingBox())!.x;

  const textLeft = () =>
    reply.evaluate(
      (node) =>
        node.getBoundingClientRect().left +
        node.clientLeft +
        Number.parseFloat(getComputedStyle(node).paddingInlineStart),
    );
  const readFace = () =>
    field.evaluate((node) => {
      const style = getComputedStyle(node);
      return [style.backgroundColor, style.borderRadius] as const;
    });

  const restingTextLeft = await textLeft();
  expectNear(restingTextLeft, messageLeft, 0.5);
  await expect(field).toHaveCSS("border-top-style", "solid");
  const restingFace = await readFace();

  await reply.hover();
  expectNearObject((await reply.boundingBox())!, restingBox, 0.5);
  await expect(field).toHaveCSS("background-color", restingFace[0]);

  await reply.click();
  await expect(reply).toBeFocused();
  expectNearObject((await reply.boundingBox())!, restingBox, 0.5);
  expectNearObject((await field.boundingBox())!, restingFieldBox, 0.5);
  expectNear(await textLeft(), restingTextLeft, 0.5);
  expect(
    await preview
      .locator(".lf-thread-transcript")
      .evaluate((list) => list.scrollWidth === list.clientWidth),
  ).toBe(true);
  expect(await readFace()).toEqual(restingFace);
});

test("the thread card's transcript is its scroller when it opens", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await appendComment(
    served,
    `A long comment about capacity. ${"Review the capacity limit. ".repeat(250)}`,
    { anchor: { element: "how-cap" } },
  );
  await openPage(page, served.url);
  await resized(page, 1440, 700);
  expect(await marginCardInPage.call("cardScroller", page)).toBe("page");
  await marginCardInPage.call("recordRegionShifts", page);

  await page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click();
  const transcript = page.locator(TRANSCRIPT_SEL);
  await expect(transcript).toBeVisible();
  await oneFrame(page);
  await oneFrame(page);
  expect(await marginCardInPage.call("regionShifts", page)).toEqual([]);
  expect(await marginCardInPage.call("cardScroller", page)).toBe("transcript");

  const before = await page.evaluate(() => document.scrollingElement!.scrollTop);
  const box = (await transcript.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => scrollTopOf(transcript)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(before);
});

test("card scrollbar room matches fitting vs scrolling transcripts without oscillation", async ({
  browserName,
  cpuThrottle,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "classic scrollbar gutter requires Chromium without --hide-scrollbars and ::-webkit-scrollbar",
  );
  await withLaunchedWatchedBrowser(
    () => chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] }),
    { watchShifts: false, cpuThrottle },
    async (watched) => {
      const openTranscript = async (
        events: readonly (typeof LONG_THREAD)[number][],
      ) => {
        const served = await serve(LONG_THREAD_PAGE, { events });
        const page = await watched.newPage();
        await page.addInitScript(THREAD_BARS_TAKE_ROOM);
        const { transcript } = await openCardOnOpen(page, served);
        await oneFrame(page);
        await oneFrame(page);
        return transcript;
      };

      await test.step("a fitting card reserves no scrollbar room until capped overflow", async () => {
        const transcript = await openTranscript([LONG_THREAD_ROOT]);
        let reading = await readClearance(transcript);
        expect(reading.scrolls).toBe(false);
        expect(reading.bar).toBe(0);
        expect(reading.sideways).toBe(0);

        await transcript.evaluate((list) => {
          const card = list.closest<HTMLElement>(".lf-margin-preview")!;
          card.style.maxHeight = `${Math.ceil(card.getBoundingClientRect().height)}px`;
          const block = document.createElement("div");
          block.style.height = "1200px";
          list.querySelector(":scope > .lf-msg .lf-msg-body")!.append(block);
        });
        reading = await readClearance(transcript);
        expect(reading.scrolls).toBe(true);
        expect(reading.bar).toBeGreaterThan(0);
        expect(reading.sideways).toBe(0);
        expect(reading.under).toBeLessThanOrEqual(0);
      });

      await test.step("a fold opened in a message's list leaves its controls where they stood", async () => {
        const transcript = await openTranscript([
          LONG_THREAD_ROOT,
          {
            ...LONG_THREAD[1]!,
            text: `${"The measure of the card. ".repeat(30)}\n\n- <details><summary>The log</summary>\n\n  ${"A line of the log.\n\n  ".repeat(60)}</details>`,
          },
        ]);
        const end = () =>
          transcript
            .locator(".lf-msg-controls")
            .last()
            .evaluate((node) => node.getBoundingClientRect().right);
        const stood = await end();
        await transcript.locator("summary").click();
        await expect
          .poll(async () => (await readClearance(transcript)).scrolls)
          .toBe(true);
        expectNear(await end(), stood, 0.5);
      });

      await test.step("a scrolling card gives its scrollbar room without flipping", async () => {
        const transcript = await openTranscript(LONG_THREAD);
        const reading = await readClearance(transcript);
        expect(reading.scrolls).toBe(true);
        expect(reading.bar).toBeGreaterThan(0);
        expect(reading.sideways).toBe(0);
        expect(reading.under).toBeLessThanOrEqual(0);

        const stable = await transcript.evaluate(
          (el) =>
            new Promise<{
              flips: number;
              shrink: number;
              fits: boolean;
              sideways: number;
            }>((done) => {
              const list = el as HTMLElement;
              const sheet = new CSSStyleSheet();
              sheet.replaceSync(
                ".lf-thread-transcript > :not(:nth-last-child(1 of .lf-msg)), .lf-msg-body > :not(.picture) { display: none; }",
              );
              document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
              const picture = document.createElement("div");
              picture.className = "picture";
              picture.style.cssText = "width: 100%; aspect-ratio: 1 / 4";
              list
                .querySelector(":scope > :nth-last-child(1 of .lf-msg) .lf-msg-body")!
                .append(picture);
              const gutter = list.offsetWidth - list.clientWidth;
              const width = picture.getBoundingClientRect().width;
              const rest = list.scrollHeight - picture.getBoundingClientRect().height;
              const ratio = (list.clientHeight + 6 - rest) / (width + gutter);
              let flips = 0;
              let lastBar = list.offsetWidth - list.clientWidth;
              picture.style.aspectRatio = `1 / ${ratio}`;
              let frames = 20;
              const step = () => {
                const bar = list.offsetWidth - list.clientWidth;
                if (bar !== lastBar) {
                  flips += 1;
                  lastBar = bar;
                }
                if (frames--) {
                  requestAnimationFrame(step);
                  return;
                }
                list.scrollLeft = list.scrollWidth;
                done({
                  flips,
                  shrink: ratio * gutter,
                  fits: list.scrollHeight <= list.clientHeight,
                  sideways: list.scrollLeft,
                });
              };
              step();
            }),
        );
        expect(stable.shrink, JSON.stringify(stable)).toBeGreaterThan(6);
        expect(stable.fits, JSON.stringify(stable)).toBe(true);
        expect(stable.flips, JSON.stringify(stable)).toBeLessThanOrEqual(1);
        expect(stable.sideways, JSON.stringify(stable)).toBe(0);
      });
    },
  );
});

test("anchored thread reading keys and page return", async ({ browser, serve }) => {
  const served = await serve(PANEL_PAGE);
  await appendComment(
    served,
    `A long comment about capacity. ${"Review the capacity limit. ".repeat(250)}`,
    { anchor: { element: "how-cap" } },
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1440, height: 700 },
    reducedMotion: "reduce",
  });
  const marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
  await marker.click();
  const preview = page.locator(".lf-margin-preview");
  await expect(preview.locator("leaf-text")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview.locator(".lf-page-thread")).toBeFocused();
  const transcript = preview.locator(".lf-thread-transcript");
  expect(await overflowOf(transcript)).toBeGreaterThan(0);
  const docTop = () => page.evaluate(() => document.scrollingElement!.scrollTop);
  const before = await docTop();

  await page.keyboard.press("d");
  expect(await scrollTopOf(transcript)).toBeGreaterThan(0);
  expect(await docTop()).toBe(before);

  await page.keyboard.press("g");
  await page.keyboard.press("p");
  await expect(preview).toBeVisible();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );

  await preview.getByRole("button", { name: "Close thread card" }).focus();
  await page.keyboard.press("g");
  await page.keyboard.press("p");
  await expect(preview).toBeVisible();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
  await page.keyboard.press("d");
  expect(await docTop()).toBeGreaterThan(before);

  await marker.focus();
  const markerPage = await docTop();
  await page.keyboard.press("d");
  expect(await docTop()).toBeGreaterThan(markerPage);
});

test("a sent comment keeps its text viewport", async ({ browser, serve }) => {
  for (const [label, text, zoom] of [
    [
      "short-zoomed",
      "better; is there a way of shortening? or maybe we just remove it??",
      1.1,
    ],
    [
      "long",
      "Check the January failure mode before accepting this design. "
        .repeat(3)
        .trimEnd(),
      1,
    ],
  ] as const) {
    await test.step(label, async () => {
      const served = await serve(QUESTION_PAGE);
      const page = await browser.newPage();
      await page.addInitScript(EDITOR_ROOTS);
      await openPage(page, served.url);
      await resized(page, 1200, 900);
      await page.evaluate((z) => {
        (
          document.documentElement.style as CSSStyleDeclaration & { zoom: string }
        ).zoom = String(z);
      }, zoom);
      await sendAnchoredComment(page, text);
      const overflow = await page.locator(".lf-margin-preview").evaluate((card) =>
        [...card.querySelectorAll("*")]
          .filter(
            (n) => n.clientWidth && /auto|scroll/.test(getComputedStyle(n).overflow),
          )
          .filter(
            (n) => n.scrollWidth > n.clientWidth || n.scrollHeight > n.clientHeight,
          )
          .map((n) => ({
            class: n.className,
            width: n.clientWidth,
            scrollWidth: n.scrollWidth,
            height: n.clientHeight,
            scrollHeight: n.scrollHeight,
          })),
      );
      expect(overflow).toEqual([]);
    });
  }
});

test("open reply keeps its first line after card moves to right rail", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE, { events: [COMMENT_ON_QUESTION] });
  await openPage(page, served.url);
  await resized(page, 1000, 900);
  await page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click();
  const preview = page.locator(".lf-margin-preview");
  await expect(preview).not.toHaveAttribute("data-lf-thread-placement", "right");
  await textField(preview, { name: "Reply", exact: true }).click();
  const editor = preview.locator("leaf-text");
  await writeField(editor, "First line");

  await resized(page, 1920, 1400);
  await expect(preview).toHaveAttribute("data-lf-thread-placement", "right");
  await rendered(page);
  const before = await cardAndReply(page);
  expect(before.cardBottom).toBeLessThan(before.foot - 40);
  await editor.press("End");
  await editor.press("Shift+Enter");
  await expect(editor).toHaveJSProperty("value", "First line\n");
  await rendered(page);
  const after = await cardAndReply(page);
  expect(after.editorBottom).toBeGreaterThan(before.editorBottom + 10);
  for (const edge of ["cardTop", "turn", "editorTop"] as const) {
    expectNear(after[edge], before[edge], 0.5, { edge, before, after });
  }

  const root = (await preview
    .locator(".lf-page-thread")
    .getAttribute("data-lf-thread"))!;
  await agentSays(
    page,
    served,
    "An agent answer arriving while the user types. ".repeat(4),
    {
      parent: root,
      responds: root,
    },
  );
  await expect(preview).toContainText("An agent answer arriving while the user types.");
  await expect(preview.locator(".lf-thread-news")).toHaveCount(0);
  await rendered(page);
  const answered = await cardAndReply(page);
  expect(answered.cardTop).toBeLessThan(after.cardTop - 20);
  expectNear(answered.editorTop, after.editorTop, 0.5);
  expectNear(answered.editorBottom, after.editorBottom, 0.5);
});

test("a growing draft beside its words holds the editor's top, including when held at window head", async ({
  browser,
  serve,
}) => {
  await test.step("beside its words near window head and through send", async () => {
    const { page, preview, editor, transcript } = await openRoomCard(
      await browser.newPage(),
      serve,
      { placement: "right", draft: "words" },
    );
    const read = async () => ({
      ...(await cardAndReply(page)),
      pageScroll: await page.evaluate(() => scrollY),
      transcript: await scrollTopOf(transcript),
    });

    const { held, readings } = await growDraftLines(
      editor,
      page,
      read,
      6,
      ["cardTop", "turn", "editorTop", "pageScroll", "transcript"],
      "right",
    );
    expect(held.cardTop - held.head).toBeLessThan(60);
    expect(readings.at(-1)!.cardBottom).toBeLessThan(readings.at(-1)!.foot);

    await editor.press("Enter");
    await expect(preview.locator(".lf-page-thread")).toBeFocused();
    await rendered(page);
    const sent = await read();
    for (const edge of ["cardTop", "turn", "pageScroll", "transcript"] as const) {
      expectNear(sent[edge], held[edge], 0.5, { edge, held, sent });
    }
  });

  await test.step("held at window head after scrolling section top above viewport", async () => {
    const { page, editor, transcript } = await openRoomCard(
      await browser.newPage(),
      serve,
      { placement: "right", draft: "words" },
    );
    await page.mouse.move(400, 400);
    await page.mouse.wheel(0, 120);
    await scrollSettled(page);
    await rendered(page);

    const read = async () => ({
      ...(await cardAndReply(page)),
      transcript: await scrollTopOf(transcript),
    });
    const { held } = await growDraftLines(editor, page, read, 3, [
      "cardTop",
      "turn",
      "editorTop",
      "transcript",
    ]);
    expectNear(held.cardTop, held.head, 0.5, held);
  });
});

test(
  "a full card's draft keeps its first line as lines and a picture come and go",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    const { served, preview, editor, transcript } = await openRoomCard(page, serve, {
      placement: "right",
      draft: "words",
    });

    const answer = await agentSays(
      page,
      served,
      "An agent answer arriving while the user types. ".repeat(8),
      { responds: LONG_THREAD_ROOT.id },
    );
    await expect(preview.locator(`[data-lf-event="${answer.id}"]`)).toBeAttached();
    await rendered(page);
    const read = async () => ({
      ...(await cardAndReply(page)),
      fromEnd: await readPastEnd(transcript),
    });

    expect((await read()).fromEnd).toBeGreaterThan(100);
    await transcript.hover();
    await page.mouse.wheel(0, 2000);
    await scrollSettled(page);
    await rendered(page);
    const full = await read();
    expectNear(full.cardTop, full.head, 0.5, full);
    expectNear(full.fromEnd, 0, 0.5, full);

    await editor.press("Shift+Enter");
    await rendered(page);
    const longer = await read();
    expect(longer.cardBottom).toBeGreaterThan(full.cardBottom + 10);
    await editor.press("Backspace");
    await rendered(page);
    await oneFrame(page);
    await rendered(page);
    const shorter = await read();
    expectNear(shorter.cardBottom, full.cardBottom, 0.5, { full, shorter });

    const readings = [longer, shorter];
    for (const now of readings) {
      expectNear(now.turn, full.turn, 0.5, { full, now });
      expectNear(now.fromEnd, full.fromEnd, 0.5, { full, now });
    }
    if (browserName === "chromium") {
      // A route turns off the browser's cache, and Chromium 161 then fetches a picture
      // it already shows again for the tile that takes its place.
      await page.unrouteAll();
      await pasteImage(
        editor,
        fs.readFileSync(path.join(exampleMediaDir(), "051bee487bfb5d13.png")),
      );
      await expect(preview.locator(".lf-compose-media img")).toHaveCount(1);
      await rendered(page);
      readings.push(await read());
    }
    for (const now of readings) {
      expectNear(now.cardTop, full.cardTop, 0.5, { full, now });
      expectNear(now.editorTop, full.editorTop, 0.5, { full, now });
    }
  },
);

test("a short card's growing draft holds its edge below, above, and across scroll", async ({
  browser,
  serve,
}) => {
  await test.step("under its words holds editor top until capped at window foot", async () => {
    const { page, editor } = await draftingInAShortCard(browser, serve, 1000, 600);
    const held = await cardAndReply(page);
    const readings = [held];
    for (let i = 0; i < 30; i += 1) {
      await editor.press("Shift+Enter");
      await rendered(page);
      readings.push(await cardAndReply(page));
    }
    const cap = readings.findIndex((now) => now.cardBottom >= now.foot - 0.01);
    expect(cap, JSON.stringify(readings)).toBeGreaterThan(1);
    for (const [i, now] of readings.entries()) {
      expect(now.placement).toBe("below");
      expect(held.placement).toBe("below");
      expect(now.cardBottom).toBeLessThanOrEqual(now.foot + 0.5);
      expectNear(now.cardTop, held.cardTop, 0.5, { held, now });
      if (i < cap) {
        expectNear(now.turn, held.turn, 0.5, { held, now });
        expectNear(now.editorTop, held.editorTop, 0.5, { held, now });
      } else {
        expect(now.turn).toBeLessThan(now.editorTop);
        expect(now.editorTop).toBeLessThanOrEqual(held.editorTop + 0.5);
      }
    }
    const last = readings.at(-1)!;
    expectNear(last.cardBottom, last.foot, 0.5, last);
    expect(
      await overflowOf(editor),
      "thirty lines never outgrew the editor's room",
    ).toBeGreaterThan(0);
  });

  await test.step("over its words holds the reply's foot while climbing to window head", async () => {
    const { page, editor } = await draftingInAShortCard(browser, serve, 1000, 520);
    const held = await cardAndReply(page);
    const readings = [held];
    for (let i = 0; i < 30; i += 1) {
      await editor.press("Shift+Enter");
      await rendered(page);
      readings.push(await cardAndReply(page));
    }
    for (const now of readings) {
      expect(now.placement).toBe("above");
      expect(held.placement).toBe("above");
      expect(now.cardTop).toBeGreaterThanOrEqual(now.head - 0.5);
      expectNear(now.cardBottom, held.cardBottom, 0.5, { held, now });
      expectNear(now.editorBottom, held.editorBottom, 0.5, { held, now });
    }
    expect(readings[1]!.editorTop).toBeLessThan(held.editorTop - 10);
    const last = readings.at(-1)!;
    expectNear(last.cardTop, last.head, 0.5, last);
    expect(
      await overflowOf(editor),
      "thirty lines never outgrew the editor's room",
    ).toBeGreaterThan(0);
  });

  await test.step("scrolling a drafting card leaves its editor's height alone", async () => {
    const { page, editor } = await draftingInAShortCard(browser, serve, 1000, 600);
    await writeField(editor, "First line\nSecond line");
    await rendered(page);
    const height = (await editor.boundingBox())!.height;
    expect(await overflowOf(editor)).toBeLessThanOrEqual(0);
    for (let step = 0; step < 3; step += 1) {
      await page.evaluate(() => document.scrollingElement!.scrollBy(0, 40));
      await rendered(page);
      expectNear((await editor.boundingBox())!.height, height, 0.5, { step });
    }
  });
});

test("a draft in a capped card under its words grows into the transcript", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  const { preview, transcript, editor } = await openCardOnOpen(page, served, {
    width: 1000,
    height: 620,
    reducedMotion: "reduce",
  });
  await expect(preview).toHaveAttribute("data-lf-thread-placement", "below");
  await transcript.evaluate((list) => {
    list.scrollTop = list.scrollHeight;
  });
  await textField(preview, { name: "Reply", exact: true }).click();
  await expect(editor).toBeFocused();
  await rendered(page);

  const before = await cardAndReply(page);
  expectNear(before.cardBottom, before.foot, 0.5, before);
  const beforeHeight = before.editorBottom - before.editorTop;

  await editor.pressSequentially("First line of reply");
  await editor.press("Shift+Enter");
  await editor.pressSequentially("Second line of reply");
  await rendered(page);

  const twoLines = await cardAndReply(page);
  expect(twoLines.placement).toBe("below");
  expectNear(twoLines.cardTop, before.cardTop, 0.5, { before, twoLines });
  expectNear(twoLines.cardBottom, before.cardBottom, 0.5, { before, twoLines });
  const twoLineHeight = twoLines.editorBottom - twoLines.editorTop;
  expect(twoLineHeight).toBeGreaterThan(beforeHeight + 10);
  expect(twoLines.scrolled).toBe(0);
  expect(await overflowOf(editor)).toBeLessThanOrEqual(1);

  await page.keyboard.insertText(
    "\n" + Array.from({ length: 27 }, (_, i) => `line ${i + 3}`).join("\n"),
  );
  await rendered(page);
  const longDraft = await cardAndReply(page);
  expect(longDraft.editorBottom - longDraft.editorTop).toBeGreaterThan(twoLineHeight);
  expect(await scrollTopOf(editor)).toBeGreaterThan(0);
  const caret = await focusedEditorCaret(page);
  expect(caret.caretTop, JSON.stringify(caret)).toBeGreaterThanOrEqual(caret.boxTop);
  expect(caret.caretBottom, JSON.stringify(caret)).toBeLessThanOrEqual(caret.boxBottom);
  expect((await readShownAboveReply(preview.locator(".lf-msg").last())).shown).toBe(
    true,
  );
});

test(
  "a card the window's head holds over its section grows down as it is written in",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const cells = Array.from(
      { length: 29 },
      (_, i) =>
        `<tr><th scope='row'>Region ${i + 1}</th><td>${"Moved to the new cluster. ".repeat(6)}</td>` +
        `<td>${"Watching its error budget. ".repeat(6)}</td></tr>`,
    ).join("");
    const served = await serve(
      leafPage(
        "Room for a conversation",
        '<h1>Room for a conversation</h1><div style="height: 100vh"></div>' +
          '<section id="open"><h2>The question</h2><p>What should this cost?</p>' +
          `<table data-width="available"><tbody>${cells}</tbody></table></section><div style="height: 100vh"></div>`,
      ),
      { events: [LONG_THREAD_ROOT] },
    );
    await openPage(page, served.url);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resized(page, 1440, 864);
    const section = page.locator("#open");
    await section.evaluate((node) =>
      scrollBy(0, node.getBoundingClientRect().top - 60),
    );
    await rendered(page);
    await page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click();
    const preview = page.locator(".lf-margin-preview");
    await expect(preview).toHaveAttribute("data-lf-thread-placement", "above");
    const editor = preview.locator(".lf-thread-reply leaf-text");
    await expect(editor).toBeFocused();
    await editor.pressSequentially("words");
    await rendered(page);
    const transcript = preview.locator(".lf-thread-transcript");

    const read = async () => ({
      ...(await cardAndReply(page)),
      transcript: await scrollTopOf(transcript),
      section: (await section.boundingBox())!.y,
    });
    const { held } = await growDraftLines(
      editor,
      page,
      read,
      4,
      ["cardTop", "turn", "editorTop", "transcript"],
      "above",
    );
    expectNear(held.cardTop, held.head, 0.5, held);
    expect(held.cardBottom).toBeGreaterThan(held.section);

    await editor.press("Enter");
    await expect(preview.locator(".lf-page-thread")).toBeFocused();
    await rendered(page);
    const sent = await read();
    for (const edge of ["cardTop", "turn", "transcript"] as const) {
      expectNear(sent[edge], held[edge], 0.5, { edge, held, sent });
    }
    expect(sent.editorTop).toBeGreaterThan(held.editorTop + 10);

    await page.evaluate(() => document.scrollingElement!.scrollBy(0, -700));
    await scrollSettled(page);
    await rendered(page);
    const clear = await read();
    expect(clear.cardTop).toBeGreaterThan(clear.head + 10);
    expect(clear.cardBottom).toBeLessThan(clear.section);
  },
);

test("a turn arriving leaves a card under its words where it stands", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const { preview, transcript } = await openCardOnOpen(page, served, {
    width: 1000,
    height: 600,
    reducedMotion: "reduce",
  });
  await expect(preview).toHaveAttribute("data-lf-thread-placement", "below");
  const top = (await preview.boundingBox())!.y;
  const { id: _id, ts: _ts, ...replyBody } = LONG_THREAD[1];
  const reply = await served.appendEvent(replyBody);
  await told(page);
  await expect(preview.locator(`[data-lf-event="${reply.id}"]`)).toBeAttached();
  await rendered(page);
  expectNear((await preview.boundingBox())!.y, top, 0.5);
  expect(await overflowOf(transcript)).toBeGreaterThan(0);
});

test("an answer arriving lifts a card beside its words", async ({ browser, serve }) => {
  const source = leafPage(
    "Room for a conversation",
    '<h1>Room for a conversation</h1><div style="height: 100vh"></div>' +
      '<section id="open"><h2>The question</h2><p>What should this cost?</p></section><div style="height: 200vh"></div>',
  );
  for (const repeats of [2, 12] as const) {
    await test.step(`repeats=${repeats}`, async () => {
      const { served, page, preview, transcript } = await openRoomCard(
        await browser.newPage(),
        serve,
        { source, scrollOffset: 620 },
      );
      await page.keyboard.press("Escape");
      await expect(preview.locator(".lf-page-thread")).toBeFocused();
      await rendered(page);
      const top = (await preview.boundingBox())!.y;
      await expect(preview).toHaveAttribute("data-lf-thread-placement", "right");

      const answer = await agentSays(
        page,
        served,
        (
          "One shared geometry reading can simplify the render check while " +
          "individual tests keep their assertions. The experiment checks that " +
          "taking those readings together still detects known faults. "
        ).repeat(repeats),
      );
      await expect(transcript.locator(`[data-lf-event="${answer.id}"]`)).toBeAttached();
      await rendered(page);
      const risen = (await preview.boundingBox())!;
      const room = await marginCardInPage.call("roomBeside", preview);
      expect(risen.y).toBeLessThan(top - 20);
      expectNear(risen.y + risen.height, room.bottom, 1);
      if (repeats === 2) {
        expect(await overflowOf(transcript)).toBeLessThanOrEqual(1);
      } else {
        expectNear(risen.y, room.top, 1, { risen, room });
        expect(await overflowOf(transcript)).toBeGreaterThan(0);
      }
    });
  }
});

test("an agent reply leaves the reply being typed where it stands", async ({
  browser,
  serve,
}) => {
  const { served, page, preview, editor } = await draftingInAShortCard(
    browser,
    serve,
    1000,
    520,
  );
  const before = await readDraftingCard(preview);
  expect(before.side).toBe("above");
  await agentSays(
    page,
    served,
    "An agent answer arriving while the user types. ".repeat(6),
    { responds: LONG_THREAD_ROOT.id },
  );
  await expect(preview).toContainText("An agent answer arriving while the user types.");
  await expect(preview.locator(".lf-thread-news")).toHaveCount(0);
  await rendered(page);
  await expect(editor).toBeFocused();
  expect(await readDraftingCard(preview)).toEqual(before);
  await expect(editor).toHaveJSProperty("value", "words");
});

// The answer puts the thread on the suggestion itself, whose own controls fold the
// thread's (margin-place.ts, `decideCardTransition`).
for (const [name, before, after, words] of [
  [
    "rewords the suggestion it is about",
    '<lf-suggestion id="sug"><lf-old>some people</lf-old><lf-new>quite a few of them</lf-new></lf-suggestion> are ninety.',
    '<lf-suggestion id="sug"><lf-old>some people</lf-old><lf-new>others</lf-new></lf-suggestion> are ninety.',
    "quite a few",
  ],
  [
    "puts up a suggestion on the user's own words",
    "some people are ninety.",
    '<lf-suggestion id="sug"><lf-old>some people</lf-old><lf-new>others</lf-new></lf-suggestion> are ninety.',
    "some people",
  ],
] as const)
  test(
    `a reply keeps every letter and its card as an answer ${name}`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const post = (rest: string) =>
        leafPage(
          "Post",
          `<h1>Post</h1><p id="p">Some can't hold a screwdriver, ${rest}</p>`,
        );
      const served = await serve(post(before));
      await openPage(page, served.baseUrl);
      const thread = await appendComment(served, "Say it differently.", {
        anchor: { element: "p", quote: words },
      });
      await told(page);
      await markerFor(page, "p").click();
      const card = page.locator(".lf-page-thread");
      const reply = card.locator("leaf-text");
      await expect(card).toBeVisible();

      await test.step("the card stands with nothing typed", async () => {
        await served.publish(2, post(after), "Reworded");
        await appendAgentReply(served, thread, "It now says others.", {
          revision: 2,
          anchor: { element: "sug" },
        });
        await told(page);
        await rendered(page);
        await expect(card).toContainText("It now says others.");
      });

      await test.step("the reply takes every letter", async () => {
        await served.publish(3, post(before), "Put back");
        await appendAgentReply(served, thread, "It's back.", {
          revision: 3,
          anchor: { element: "p", quote: words },
        });
        await told(page);
        await reply.click();
        await page.keyboard.type("and keep it ");
        await served.publish(4, post(after), "Reworded");
        await told(page);
        await page.keyboard.type("friendly, ");
        await appendAgentReply(served, thread, "Others again.", {
          revision: 4,
          anchor: { element: "sug" },
        });
        await told(page);
        await page.keyboard.type("to the end");
        await expect(reply).toBeFocused();
        await expect(reply).toHaveJSProperty(
          "value",
          "and keep it friendly, to the end",
        );
      });
    },
  );

// The answer waits behind the card's notice, and the quote it brings, of words the thread
// has left, waits with it (card.ts, `quoteAtom`).
test(
  "Send stays under a press as an answer moves the thread to a suggestion",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    const post = (words: string) =>
      leafPage(
        "Post",
        `<h1>Post</h1><p id="p">Some can't hold a screwdriver, ${words} are ninety.</p><p>After.</p>`,
      );
    const served = await serve(post("some people"));
    await openPage(page, served.baseUrl);
    const thread = await appendComment(served, "Say it differently.", {
      anchor: { element: "p", quote: "some people" },
    });
    await told(page);
    await markerFor(page, "p").click();
    const card = page.locator(".lf-page-thread");
    await card.locator("leaf-text").click();
    await page.keyboard.type("keep it friendly");
    await served.publish(
      2,
      post(
        '<lf-suggestion id="sug"><lf-old>some people</lf-old><lf-new>others</lf-new></lf-suggestion>',
      ),
      "Suggested",
    );
    await told(page);
    await rendered(page);
    const send = card.getByRole("button", { name: "Send", exact: true });
    await send.hover();
    const stood = await send.boundingBox();
    await page.mouse.down();
    await appendAgentReply(served, thread, "It now says others.", {
      revision: 2,
      anchor: { element: "sug" },
    });
    await told(page);
    await rendered(page);
    await expect(card.locator(".lf-thread-news")).toBeVisible();
    expect(await send.boundingBox()).toEqual(stood);
    await sending(page, "the reply", () => page.mouse.up());
    expect((await served.readEvents()).map(({ text }) => text)).toContain(
      "keep it friendly",
    );
    await expect(card).toContainText("It now says others.");
  },
);

test("an agent reply into an open card cues only its own words", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const { preview } = await openCardOnOpen(page, served);

  const readCued = () =>
    preview.evaluate((node) =>
      [...node.querySelectorAll(".lf-msg")]
        .filter((msg) =>
          msg
            .getAnimations()
            .some((a) =>
              (a.effect as KeyframeEffect | null)
                ?.getKeyframes()
                .some((f) => Boolean(f["--lf-msg-arrival"])),
            ),
        )
        .map((msg) => (msg.textContent?.includes("arriving") ? "reply" : "root")),
    );

  expect(await readCued()).toEqual([]);
  await preview.evaluate((node) => {
    const win = window as Window & { __arrival?: boolean | null };
    win.__arrival = null;
    const observer = new MutationObserver(() => {
      const msg = [...node.querySelectorAll(".lf-msg")].find((el) =>
        el.textContent?.includes("arriving"),
      );
      if (!msg) return;
      const cue = msg
        .getAnimations()
        .find((a) =>
          (a.effect as KeyframeEffect | null)
            ?.getKeyframes()
            .some((f) => Boolean(f["--lf-msg-arrival"])),
        );
      if (cue) {
        cue.pause();
        cue.currentTime = 0;
      }
      win.__arrival = Boolean(cue);
      observer.disconnect();
    });
    observer.observe(node, { subtree: true, childList: true, attributes: true });
  });

  await agentSays(page, served, "An agent answer arriving while the card is open.", {
    responds: LONG_THREAD_ROOT.id,
  });
  await page.waitForFunction(
    () => (window as Window & { __arrival?: boolean | null }).__arrival !== null,
  );
  expect(
    await page.evaluate(
      () => (window as Window & { __arrival?: boolean | null }).__arrival,
    ),
  ).toBe(true);
  expect(await readCued()).toEqual(["reply"]);
});

test("a send keeps the edge its card holds", async ({ browser, serve }) => {
  interface FrameReading {
    readonly side: string;
    readonly left: number;
    readonly width: number;
    readonly top: number;
    readonly foot: number;
    readonly editorTop: number;
    readonly editorFoot: number;
    readonly pageScroll: number;
    readonly pending: boolean;
  }
  interface ReplyMotionWindow extends Window {
    replyMotion?: {
      read(): FrameReading;
      frames: FrameReading[];
      frame?: number;
      start(): void;
      stop(): { frames: FrameReading[]; settled: FrameReading };
    };
  }

  for (const [width, height, how, side] of [
    [1000, 900, "key", "below"],
    [1000, 520, "press", "above"],
  ] as const) {
    await test.step(`${side} (${how})`, async () => {
      const { served, page, preview, editor } = await draftingInAShortCard(
        browser,
        serve,
        width,
        height,
      );
      await writeField(editor, "First point.\nSecond point.\nThird point.");
      await rendered(page);
      await preview.evaluate((card) => {
        const win = window as ReplyMotionWindow;
        const read = (): FrameReading => {
          const box = card.getBoundingClientRect();
          const reply = card.querySelector("leaf-text")!.getBoundingClientRect();
          const latest = card.querySelector(".lf-msg:last-child");
          return {
            side: (card as HTMLElement).dataset["lfThreadPlacement"] ?? "",
            left: box.left,
            width: box.width,
            top: box.top,
            foot: box.bottom,
            editorTop: reply.top,
            editorFoot: reply.bottom,
            pageScroll: scrollY,
            pending: latest?.getAttribute("aria-busy") === "true",
          };
        };
        const sample = () => {
          win.replyMotion!.frames.push(read());
          win.replyMotion!.frame = requestAnimationFrame(sample);
        };
        win.replyMotion = {
          read,
          frames: [],
          start() {
            this.frames = [];
            this.frame = requestAnimationFrame(sample);
          },
          stop() {
            if (this.frame !== undefined) cancelAnimationFrame(this.frame);
            return { frames: this.frames, settled: read() };
          },
        };
      });

      const observe = () =>
        page.evaluate(() => (window as ReplyMotionWindow).replyMotion!.read());
      const begin = () =>
        page.evaluate(() => (window as ReplyMotionWindow).replyMotion!.start());
      const finish = async (
        before: FrameReading,
        ...fixed: readonly ("top" | "foot" | "editorTop" | "editorFoot")[]
      ) => {
        await rendered(page);
        await page.waitForFunction(
          () => ((window as ReplyMotionWindow).replyMotion?.frames.length ?? 0) > 0,
        );
        const reading = await page.evaluate(() =>
          (window as ReplyMotionWindow).replyMotion!.stop(),
        );
        for (const after of [...reading.frames, reading.settled]) {
          expect(after.side, JSON.stringify(reading)).toBe(before.side);
          for (const edge of ["left", "width", "pageScroll", ...fixed] as const) {
            expectNear(after[edge], before[edge], 0.5, { edge, before, reading });
          }
        }
        return reading.settled;
      };

      const before = await observe();
      expect(before.side).toBe(side);
      const send = preview.locator(".lf-thread-reply .lf-compose-submit");
      const held = await holdMatching(
        page,
        (req) => (req.postDataJSON() as { kind?: unknown } | null)?.kind === "reply",
      );
      await begin();
      if (how === "key") await editor.press("Enter");
      else await send.click();
      const route = await held.next();
      await expect(preview.locator(".lf-msg").last()).toContainText("Third point.");
      await expect(preview.locator(".lf-msg").last()).toHaveAttribute(
        "aria-busy",
        "true",
      );
      await rendered(page);
      await expect(preview.locator(".lf-page-thread")).toBeFocused();
      await page.waitForFunction(() =>
        Boolean(
          (window as ReplyMotionWindow).replyMotion?.frames.some((f) => f.pending),
        ),
      );
      const pending = await finish(before, "top");
      expect(pending.editorTop).toBeGreaterThan(before.editorTop + 20);

      await begin();
      await route.continue();
      await held.release();
      await roundTrip(page);
      await expect(preview.locator(".lf-msg").last()).not.toHaveAttribute(
        "aria-busy",
        "true",
      );
      await page.waitForFunction(() =>
        Boolean(
          (window as ReplyMotionWindow).replyMotion?.frames.some((f) => !f.pending),
        ),
      );
      const accepted = await finish(pending, "top", "foot", "editorTop", "editorFoot");

      await begin();
      const responds = (await preview
        .locator(".lf-msg")
        .last()
        .getAttribute("data-lf-event"))!;
      const answer = await agentSays(page, served, "Noted.", { responds });
      await expect(preview.locator(`[data-lf-event="${answer.id}"]`)).toBeAttached();
      await expect(preview.locator(".lf-thread-news")).toHaveCount(0);
      const answered = await finish(accepted, "top");
      expect(answered.editorFoot).toBeGreaterThan(accepted.editorFoot + 10);

      await editor.click();
      await rendered(page);
      const drafting = await observe();
      await begin();
      await page.keyboard.insertText("The next point.\nAnother line.");
      const grown = await finish(drafting, "top", "editorTop");
      expect(grown.editorFoot).toBeGreaterThan(drafting.editorFoot + 10);

      await writeField(
        editor,
        Array.from({ length: 60 }, (_, line) => `More detail ${line}.`).join("\n"),
      );
      await rendered(page);
      const bounded = await observe();
      expect(bounded.side).toBe(grown.side);
      for (const edge of ["left", "width", "pageScroll"] as const) {
        expectNear(bounded[edge], grown[edge], 0.5, { grown, bounded });
      }
      expect(await overflowOf(editor)).toBeGreaterThan(0);
      expect(bounded.top).toBeLessThanOrEqual(bounded.editorTop);
      expect(bounded.editorTop).toBeLessThan(bounded.editorFoot);
      expect(bounded.editorFoot).toBeLessThanOrEqual(bounded.foot);
      expect(bounded.top).toBeGreaterThanOrEqual(0);
      expect(bounded.foot).toBeLessThanOrEqual(height);
      await expect(editor).toBeFocused();
    });
  }
});

test("pinch zoom leaves an open thread card in place", async ({ browser, serve }) => {
  const served = await serve(
    leafPage(
      "card under pinch zoom",
      `<h1 id="t">Card</h1>${Array.from({ length: 14 }, (_, i) => `<p>Filler paragraph ${i}.</p>`).join("")}` +
        `<p id="low">The paragraph a thread is on.</p>` +
        Array.from({ length: 30 }, (_, i) => `<p>After ${i}.</p>`).join(""),
    ),
    { events: [commentOn("low")] },
  );

  for (const [label, options] of [
    ["desktop", { viewport: { width: 1280, height: 800 } }],
    [
      "tablet",
      { viewport: { width: 1024, height: 768 }, isMobile: true, hasTouch: true },
    ],
  ] as const) {
    await test.step(label, async () => {
      const page = await openNewPage(browser, served.url, options);
      await marginsLaidOut(page);
      await page
        .locator("#low")
        .evaluate((p) =>
          scrollBy(0, p.getBoundingClientRect().top - innerHeight * 0.55),
        );
      await rendered(page);
      await page.locator('[data-lf-margin-for="low"] .lf-margin-marker').click();
      const card = page.locator(".lf-margin-preview");
      await expect(card).toBeVisible();
      await textField(card, { name: "Reply", exact: true }).click();
      await expect(card.locator("leaf-text")).toBeFocused();

      const readCardState = async () => {
        await rendered(page);
        return page.evaluate(() => {
          const box = document
            .querySelector(".lf-margin-preview")!
            .getBoundingClientRect();
          return {
            card: {
              left: box.left,
              top: box.top,
              width: box.width,
              height: box.height,
            },
            scrolled: [scrollY, visualViewport!.offsetTop] as const,
          };
        });
      };

      const before = await readCardState();
      const cdp = await openDevtools(page);
      try {
        await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.6 });
        await page.waitForFunction(() => Math.abs(visualViewport!.scale - 1.6) < 0.01);
        expect((await readCardState()).card).toEqual(before.card);

        await page.mouse.move(4, 150);
        await page.mouse.wheel(0, 75);
        await page.waitForFunction(() => visualViewport!.offsetTop > 0);
        const panned = await readCardState();
        expect(panned.scrolled[0]).toBe(before.scrolled[0]);
        expect(panned.card).toEqual(before.card);
      } finally {
        await cdp.detach();
      }
    });
  }
});

test("resizing a focused editor keeps the pane the reader scrolled away", async ({
  page,
  serve,
}) => {
  const served = await serve(PANE_PIN_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 600);
  await paneScrollBehavior(page.locator("#pin-pane"), "bounded");
  await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>("#pin-pane > div")!;
    body.style.overflowAnchor = "none";
    const input = document.createElement("leaf-text") as HTMLElement & {
      value: string;
    };
    input.id = "resized-editor";
    input.className = "lf-ui";
    input.style.cssText = "height:100px;max-height:100px;overflow:auto";
    body.prepend(input);
    input.value = "Words\n".repeat(40);
    input.focus();
  });
  await rendered(page);
  const pane = page.locator("#pin-pane > div");
  await pane.evaluate((body) => {
    body.scrollTop = 400;
  });
  await rendered(page);
  expect(await scrollTopOf(pane)).toBe(400);
  const editor = page.locator("#resized-editor");
  await expect(editor).toBeFocused();
  await editor.evaluate((input) => {
    (input as HTMLElement).style.height = "80px";
  });
  await rendered(page);
  expectNear((await editor.boundingBox())!.height, 80, 0.5);
  expect(await scrollTopOf(pane)).toBe(400);
});

test("a press on a card's news leaves the caret in its reply", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Where should this explanation go?", {
    anchor: { element: "how-store" },
  });
  await openPage(page, served.url);
  await resized(page, 1000, 900);
  await page.locator('[data-lf-margin-for="how-store"] .lf-margin-marker').click();
  const preview = page.locator(".lf-margin-preview");
  const reply = textField(preview, { name: "Reply", exact: true });
  await writeField(reply, "Drafting while the answer arrives");
  await expect(preview).toHaveAttribute("data-lf-thread-placement", "below");
  await agentSays(page, served, "Under the queue's heading.", {
    parent: root,
    responds: root,
  });
  const notice = preview.locator(".lf-thread-news");
  await expect(notice).toBeVisible();
  await notice.click();
  await expect(preview.getByText("Under the queue's heading.")).toBeVisible();
  await expect(reply).toBeFocused();
  await expect(reply).toHaveJSProperty("value", "Drafting while the answer arrives");
});

test("a card offers Next unread for a reply its opening left unread", async ({
  page,
  serve,
}) => {
  const longReply = {
    ...LONG_THREAD[1],
    text: `${LONG_THREAD[1].text}\n\n`.repeat(3),
  };
  const shortReply = {
    ...LONG_THREAD[1],
    text: "Landed: the first two now close to the page.",
    id: "d".repeat(32),
    ts: "2026-09-18T19:34:26-07:00",
  };
  const served = await serve(LONG_THREAD_PAGE, {
    events: [LONG_THREAD_ROOT, longReply, shortReply],
  });
  const { preview, transcript } = await openCardOnOpen(page, served, { height: 700 });
  const press = preview.locator(".lf-margin-thread-controls .lf-next-unread");
  await expect(press).toHaveText("Next unread");
  const reply = transcript.locator(".lf-msg").nth(1);

  const opened = await transcript.evaluate((list) => list.scrollTop);
  await press.click();
  await expect(reply).toBeFocused();
  expect(await reply.evaluate((node) => node.matches(":focus-visible"))).toBe(false);
  await expect(reply).toBeInViewport();
  await rendered(page);
  const pressed = await transcript.evaluate((list) => list.scrollTop);
  expect(pressed).toBeGreaterThan(opened);

  await preview.locator(".lf-thread-reply leaf-text").click();
  await press.focus();
  await page.keyboard.press("Enter");
  await expect(reply).toBeFocused();
  await rendered(page);
  expect(await transcript.evaluate((list) => list.scrollTop)).toBeGreaterThan(pressed);

  await transcript.hover();
  for (let i = 0; i < 40; i += 1) {
    if ((await readPastEnd(transcript)) <= 1) break;
    await page.mouse.wheel(0, 120);
    await rendered(page);
  }
  await expect(transcript.locator(".lf-msg-new")).toHaveCount(0);
  await expect(press).toBeHidden();
  await expect(press).toBeDisabled();
  expect(await press.evaluate((el) => getComputedStyle(el).display)).toBe("none");
});

test("Next unread beside Previous and Next stands on its symbol", async ({
  browser,
  serve,
}) => {
  const second = {
    ...LONG_THREAD_ROOT,
    text: "A second question.",
    id: "e".repeat(32),
  };
  const served = await serve(LONG_THREAD_PAGE, {
    events: [LONG_THREAD_ROOT, LONG_THREAD[1], second],
  });
  for (const pointer of ["mouse", "finger"] as const) {
    await test.step(pointer, async () => {
      const page = await openNewPage(browser, served.url, {
        viewport: { width: 1440, height: 700 },
        hasTouch: pointer === "finger",
        locale: "en-US",
      });
      const marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker');
      if (pointer === "finger") await marker.tap();
      else await marker.click();
      const preview = page.locator(".lf-margin-preview");
      await expect(preview.locator(".lf-margin-preview-position")).toHaveText("1/2");
      const press = preview.locator(".lf-next-unread");
      await expect(press).toBeAttached();
      await rendered(page);
      if (pointer === "finger") {
        await expect(press).toBeHidden();
        return;
      }
      await expect(
        preview.getByRole("button", { name: "Next unread", exact: true }),
      ).toBeVisible();
      expect((await press.boundingBox())!.width).toBe(24);
    });
  }
});

test("Next unread never shows in a card whose opening reads its reply", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, {
    events: [
      LONG_THREAD_ROOT,
      { ...LONG_THREAD[1], text: "Landed: the first two close." },
    ],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.evaluate(() => {
    const win = window as Window & { nextUnreadShown?: boolean };
    win.nextUnreadShown = false;
    new MutationObserver(() => {
      win.nextUnreadShown ||= Boolean(
        document.querySelector(".lf-next-unread:not([data-lf-unoffered])"),
      );
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  const preview = page.locator(".lf-margin-preview");
  await sending(page, "the reply read", async () => {
    await page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click();
    await expect(preview.locator(".lf-msg", { hasText: "Landed" })).toBeVisible();
  });
  await expect(preview.locator(".lf-msg-new")).toHaveCount(0);
  await roundTrip(page);
  expect(
    await page.evaluate(
      () => (window as Window & { nextUnreadShown?: boolean }).nextUnreadShown,
    ),
  ).toBe(false);
  await expect(preview.locator(".lf-next-unread")).toHaveCount(0);
});

test(
  "a wheel up a card as its answer arrives goes where it takes the reader",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
    const { page, preview, transcript } = await openLongThread(browser, served);
    const press = preview.locator(".lf-new-reply");
    await sendTurn(page, preview, "And over the weekend?");
    const stood = await scrollTopOf(transcript);
    expect((await overflowOf(transcript)) - stood).toBeLessThanOrEqual(2);

    const held = await holdMatching(page, () => true, "**/api/state*");
    await appendAgentReply(
      served,
      LONG_THREAD_ROOT.id,
      `It would. ${"Someone stays on call through Sunday. ".repeat(60)}`,
    );
    const route = await held.next();
    await transcript.hover();
    await page.mouse.wheel(0, -300);
    await held.release();
    await route.continue();
    await expect(press).toHaveText("New reply");
    await scrollSettled(page, TRANSCRIPT_SEL);
    expect(await scrollTopOf(transcript)).toBeLessThan(stood - 200);
  },
);

test("an answer that widens its card is placed in the card at its new width", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const { preview, transcript, press } = await openCardOnOpen(page, served, {
    width: 2000,
    height: 500,
    reducedMotion: "reduce",
  });
  const slim = (await preview.boundingBox())!.width;
  await agentSays(page, served, "Each closes elsewhere. ".repeat(24));
  await expect(preview.locator(".lf-msg", { hasText: "Each closes" })).toHaveCount(1);
  await rendered(page);
  expect((await preview.boundingBox())!.width).toBeGreaterThan(slim + 100);
  await expect(press).toHaveCount(0);
  expect(await readPastEnd(transcript)).toBeLessThanOrEqual(2);
});

test("a margin pass that leaves a card's box alone leaves its answer placed", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  const { page, preview, transcript } = await openLongThread(browser, served);
  const press = preview.locator(".lf-new-reply");
  await sendTurn(page, preview, "And over the weekend?");
  await agentSays(
    page,
    served,
    `It would. ${"Someone stays on call through Sunday. ".repeat(60)}`,
  );
  await expect(press).toHaveText("New reply");
  await rendered(page);
  await scrollSettled(page, TRANSCRIPT_SEL);
  await page.mouse.move(5, 5);
  await transcript.evaluate((list) => list.scrollBy(0, -40));
  await scrollSettled(page, TRANSCRIPT_SEL);
  const readPos = () =>
    transcript.evaluate((list) => [list.scrollTop, list.clientHeight] as const);
  const stood = await readPos();
  await layoutPasses.call("sayPass", page);
  await rendered(page);
  expect(await readPos()).toEqual(stood);
  await expect(press).toHaveText("New reply");
});

test("New reply stands only for a reply out of sight", async ({ page, serve }) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const { preview, transcript, press } = await openCardOnOpen(page, served, {
    height: 520,
    reducedMotion: "reduce",
  });
  const marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker');
  const turn = preview.locator(".lf-msg").first();

  const says = async (words: string) => {
    await agentSays(page, served, words);
    const reply = preview.locator(".lf-msg", { hasText: words.slice(0, 20) });
    await expect(reply).toHaveCount(1);
    await rendered(page);
    return reply.locator(".lf-msg-body");
  };

  await says("Tracing each one first.");
  await expect(press).toHaveCount(0);
  await preview.getByRole("button", { name: "Close thread card" }).click();
  await expect(preview).toBeHidden();
  await marker.click();
  await expect(preview).toBeVisible();
  await rendered(page);

  const second = await says("Both layers now close. ".repeat(60));
  await expect(press).toHaveCount(0);
  await expect(second).toBeInViewport();
  await expect(turn.locator(".lf-msg-head")).toBeInViewport({ ratio: 1 });
  expect(await overflowOf(transcript)).toBeGreaterThan(40);

  const third = await says("One more layer turned up. ".repeat(12));
  await expect(press).toHaveText("New reply");
  await expect(third).not.toBeInViewport();
  await press.click();
  await expect(press).toHaveCount(0);
  await expect(third).toBeInViewport();

  for (const [label, shows, question] of [
    ["key", () => page.keyboard.press("d"), "And by a key?"],
    ["window", () => resized(page, 1440, 1000), "And by the window?"],
  ] as const) {
    await sendTurn(page, preview, question);
    const answer = await says(`Shown by ${label}. `.repeat(200));
    await expect(press).toHaveText("New reply");
    await expect(answer).not.toBeInViewport();
    await shows();
    await expect(press).toHaveCount(0);
    await expect(answer).toBeInViewport();
  }
  await rendered(page);
  await expect(preview.getByText("And by the window?")).toBeInViewport({ ratio: 1 });
});

test("a card keeps the message above each later reply", async ({ browser, serve }) => {
  for (const [label, withWorking] of [
    ["alone", false],
    ["after working words", true],
  ] as const) {
    await test.step(label, async () => {
      const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
      const page = await browser.newPage();
      const { preview, transcript, press } = await openCardOnOpen(page, served, {
        height: 520,
        reducedMotion: "reduce",
      });
      await agentSays(page, served, "Tracing each one first.");
      if (withWorking) {
        await agentSays(page, served, "Reading how each layer closes. ".repeat(14), {
          progress: true,
        });
        await rendered(page);
        expect(await overflowOf(transcript)).toBeGreaterThan(10);
      }
      await agentSays(page, served, "Both layers now close. ".repeat(30));
      await rendered(page);
      const second = preview.getByText("Both layers now close.");
      expect(await overflowOf(transcript)).toBeGreaterThan(10);
      await expect(press).toHaveCount(0);
      await expect(second).toBeInViewport({ ratio: 1 });
      await agentSays(page, served, "One more layer turned up. ".repeat(90));
      await expect(press).toHaveText("New reply");
      await rendered(page);
      await expect(second).toBeInViewport({ ratio: 1 });
      await press.click();
      await expect(preview.getByText("One more layer turned up.")).toBeInViewport();
      await expect(press).toHaveCount(0);
    });
  }
});

test("New reply names the reply out of sight of two that arrive together", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const { preview, press } = await openCardOnOpen(page, served, {
    height: 520,
    reducedMotion: "reduce",
  });
  const first = "Both layers now close. ";
  const second = "One more layer turned up. ";
  await appendAgentReply(served, LONG_THREAD_ROOT.id, first.repeat(30));
  await agentSays(page, served, second.repeat(12));
  await expect(press).toHaveText("New reply");
  await expect(preview.getByText(first)).toBeInViewport();
  await expect(preview.getByText(second)).not.toBeInViewport();
  await press.click();
  await expect(preview.getByText(second)).toBeInViewport();
});

test("New reply leads through each reply the user has not got to", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, {
    events: [{ ...LONG_THREAD_ROOT, author: "agent" as const, agent: "Claude" }],
  });
  const { preview, transcript, press } = await openCardOnOpen(page, served, {
    height: 520,
    reducedMotion: "reduce",
  });
  await agentSays(page, served, "Both layers now close. ".repeat(160));
  await transcript.hover();
  await page.mouse.wheel(0, 300);
  await scrollSettled(page, TRANSCRIPT_SEL);
  await expect(press).toHaveCount(0);
  const stood = await scrollTopOf(transcript);
  expect(stood).toBeGreaterThan(0);

  for (const words of [
    "One more layer turned up. ".repeat(90),
    "And a last one. ".repeat(12),
  ]) {
    await agentSays(page, served, words);
    await expect(press).toHaveText("New reply");
    await rendered(page);
  }
  expect(await scrollTopOf(transcript)).toBe(stood);
  const second = preview.getByText("One more layer turned up.");
  const third = preview.getByText("And a last one.");
  await press.click();
  await expect(second).toBeInViewport();
  await expect(third).not.toBeInViewport();
  await expect(press).toHaveText("New reply");
  await press.click();
  await expect(third).toBeInViewport();
  await expect(press).toHaveCount(0);

  await transcript.evaluate((list) => list.scrollTo(0, 0));
  await scrollSettled(page, TRANSCRIPT_SEL);
  await rendered(page);
  await expect(second).not.toBeInViewport();
  await expect(press).toHaveCount(0);
});

test("New reply takes the user to the answer's start and gives way to their next turn", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  const { page, preview, transcript } = await openLongThread(browser, served);
  const press = preview.locator(".lf-new-reply");
  const answers = async (words: string) => {
    await agentSays(page, served, `${words} ${"Someone stays on call. ".repeat(120)}`);
    await expect(press).toHaveText("New reply");
    await rendered(page);
    return preview.locator(".lf-msg", { hasText: words }).locator(".lf-msg-head");
  };

  await test.step("read at the end, the turn it answers stays above it", async () => {
    await sendTurn(page, preview, "And the mobile cohort?");
    const stood = await transcript.evaluate((list) => {
      const box = list as HTMLElement & { lfScrolled?: number[] };
      box.lfScrolled = [];
      box.addEventListener("scroll", () => box.lfScrolled!.push(box.scrollTop));
      return box.scrollTop;
    });
    await answers("At the end.");
    // New reply stands in place of the jump to the end, which the transcript never
    // reaches on its way.
    await expect(preview.locator('.lf-thread-jump[data-lf-jump="end"]')).toBeHidden();
    const scrolled = await transcript.evaluate(
      (list) => (list as HTMLElement & { lfScrolled?: number[] }).lfScrolled!,
    );
    expect(Math.max(stood, ...scrolled) - stood).toBeLessThan(100);
    const [list, asked, at] = await Promise.all([
      transcript.boundingBox(),
      preview.locator(".lf-msg", { hasText: "And the mobile cohort?" }).boundingBox(),
      press.boundingBox(),
    ]);
    expect(asked!.y).toBeGreaterThanOrEqual(list!.y - 0.5);
    expect(asked!.y + asked!.height).toBeLessThanOrEqual(at!.y);
  });

  for (const [route, act] of [
    ["a press", () => press.click()],
    ["a key", () => press.press("Enter")],
    ["a turn", () => sendTurn(page, preview, "Thanks.")],
  ] as const) {
    await test.step(`read back, ${route} takes it away`, async () => {
      await sendTurn(page, preview, `And before ${route}?`);
      await transcript.hover();
      await page.mouse.wheel(0, -500);
      await expect.poll(() => readPastEnd(transcript)).toBeGreaterThan(200);
      await scrollSettled(page, TRANSCRIPT_SEL);
      const stood = await scrollTopOf(transcript);
      const head = await answers(`Answered before ${route}.`);
      expect(await scrollTopOf(transcript)).toBe(stood);
      await act();
      await expect(press).toHaveCount(0);
      if (route === "a turn") return;
      await expect(preview.locator(".lf-page-thread")).toBeFocused();
      await expect(head).toBeInViewport();
    });
  }
});

test("agent work leaves a transcript where the user scrolled it", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  // Scroll anchoring is off, since it can put back a place that placing the card moved.
  const { page, preview, transcript } = await longThreadInReply(browser, served);
  await claimPage(served, isolatedSession.env);
  const lastTurn = LONG_THREAD.at(-1)!.id;
  const holds = async (read: (list: Locator) => Promise<number>) => {
    const place = await read(transcript);
    await runLeaf(
      ["task", "status", served.pageDir, lastTurn, "running", "--text", "Reading"],
      isolatedSession.env,
    );
    await told(page);
    await expect(preview).toContainText("On it");
    await rendered(page);
    expectNear(await read(transcript), place, 1);
    await served.appendEvent({ kind: "handoff", author: "agent" });
    await told(page);
    await rendered(page);
    expectNear(await read(transcript), place, 1);
  };
  const [place, room] = [await scrollTopOf(transcript), await overflowOf(transcript)];
  expect(place).toBeGreaterThan(0);
  expect(place).toBeLessThan(room - 20);
  await holds(scrollTopOf);
  await transcript.hover();
  await page.mouse.wheel(0, room);
  await expect.poll(() => readPastEnd(transcript)).toBeLessThan(1);
  await scrollSettled(page, TRANSCRIPT_SEL);
  // At its end the transcript follows the work it gains there.
  await holds(readPastEnd);
});

test("a capped card's head line and Send stay in reach as its transcript scrolls", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  const { page, preview, transcript } = await openLongThread(browser, served);

  // The words read there can be selected as the page's can.
  const words = preview.locator(".lf-msg-body p").nth(5);
  await words.scrollIntoViewIfNeeded();
  const box = (await words.boundingBox())!;
  await select(page, [box.x + 1, box.y + 10], [box.x + 180, box.y + 10]);
  const selected = await page.evaluate(() => getSelection()!.toString());
  expect(selected.length).toBeGreaterThan(10);
  expect(await words.innerText()).toContain(selected);

  await preview.locator("leaf-text").click();
  await page.keyboard.insertText("A reply under way");
  const send = preview.locator(".lf-compose-submit");
  await send.focus();
  await resized(page, 1440, 480);
  await rendered(page);
  await expect(send).toBeFocused();
  const controls = ["Resolve thread", "Close thread card", "Send"].map((name) =>
    preview.getByRole("button", { name, exact: true }),
  );
  const readBoxes = () => Promise.all(controls.map((control) => readEdges(control)));
  await transcript.evaluate((list) => list.scrollTo(0, 0));
  await rendered(page);
  const before = await readBoxes();
  const card = await readEdges(preview);
  expect(card.top).toBeGreaterThanOrEqual(7);
  expect(card.bottom).toBeLessThanOrEqual(472.5);
  for (const { top, bottom } of before) {
    expect(top).toBeGreaterThanOrEqual(card.top);
    expect(bottom).toBeLessThanOrEqual(card.bottom);
  }
  await transcript.evaluate((list) => list.scrollTo(0, list.scrollHeight));
  await rendered(page);
  expect(await readBoxes()).toEqual(before);
});

test("drafting in a pane holds the card and its first line when its room runs out", async ({
  browser,
  serve,
}) => {
  const served = await serve(PANE_PIN_PAGE, { events: [commentOn("pane-top")] });
  const lines = Array.from(
    { length: 40 },
    (_, n) => `Line ${n}: Keep the export per tenant.`,
  );
  // A paste grows the draft past its room at once, typing line by line.
  for (const [width, height, route] of [
    [1440, 900, "paste"],
    [1000, 700, "paste"],
    [1440, 600, "typing"],
  ] as const) {
    await test.step(`${route} at ${width}x${height}`, async () => {
      const page = await openNewPage(browser, served.url, {
        viewport: { width, height },
      });
      await paneScrollBehavior(page.locator("#pin-pane"), "bounded");
      await markerFor(page, "pane-top").click();
      const editor = page.locator(".lf-margin-preview leaf-text");
      await expect(editor).toBeFocused();
      await rendered(page);
      const before = await cardAndReply(page);
      const stays = async () => {
        await rendered(page);
        const now = await cardAndReply(page);
        for (const edge of ["cardTop", "turn", "editorTop"] as const)
          expectNear(now[edge], before[edge], 0.5, { edge, before, now });
      };
      if (route === "paste") {
        await page.keyboard.insertText(lines.join("\n"));
        await stays();
      } else {
        for (const [n, line] of lines.slice(0, 26).entries()) {
          if (n) await page.keyboard.press("Shift+Enter");
          await page.keyboard.insertText(line);
          await stays();
        }
      }
      expect(await overflowOf(editor)).toBeGreaterThan(0);
      await page.keyboard.type(" End");
      await stays();
      const caret = await focusedEditorCaret(page);
      expect(caret.selection).toBe(caret.length);
      expect(caret.caretTop).toBeGreaterThanOrEqual(caret.boxTop);
      expect(caret.caretBottom).toBeLessThanOrEqual(caret.boxBottom);
      await page.close();
    });
  }
});

test("a card at the end of a tall message never passes the next one's start", async ({
  browser,
  serve,
}) => {
  const tall = "The layer closed twice here. ".repeat(160);
  for (const [label, last, isLong] of [
    ["a short reply after the user's", "user", false],
    ["a long reply after the agent's", "agent", true],
  ] as const) {
    await test.step(label, async () => {
      const root =
        last === "user" ? { ...LONG_THREAD_ROOT, text: tall } : LONG_THREAD_ROOT;
      const served = await serve(LONG_THREAD_PAGE, { events: [root] });
      const page = await browser.newPage();
      const { preview, transcript, press } = await openCardOnOpen(page, served, {
        height: 520,
        reducedMotion: "reduce",
      });
      if (last === "agent") await agentSays(page, served, tall);
      await transcript.evaluate((list) => list.scrollTo(0, list.scrollHeight));
      await scrollSettled(page, TRANSCRIPT_SEL);
      await rendered(page);

      await agentSays(page, served, "And here is why. ".repeat(isLong ? 160 : 1));
      const reply = preview.locator(".lf-msg", { hasText: "And here is why." });
      if (isLong) {
        await expect(press).toHaveText("New reply");
        await rendered(page);
        const foot = await preview
          .locator(".lf-msg", { hasText: "The layer closed twice" })
          .last()
          .evaluate((m) => m.getBoundingClientRect().bottom);
        const box = (await transcript.boundingBox())!;
        expect(foot).toBeGreaterThan(box.y);
        expect(foot).toBeLessThanOrEqual((await press.boundingBox())!.y);
        await press.click();
        await expect(reply.locator(".lf-msg-head")).toBeInViewport({ ratio: 1 });
      } else {
        await expect(reply).toBeInViewport({ ratio: 0.99 });
      }
      await expect(press).toHaveCount(0);
    });
  }
});

test("New reply ends once its reply is read in another tab", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 520 } });
  const page = await context.newPage();
  const { preview, transcript, press } = await openCardOnOpen(page, served, {
    height: 520,
    reducedMotion: "reduce",
  });
  await agentSays(page, served, "Both layers now close. ".repeat(60));
  await agentSays(page, served, "One more layer turned up. ".repeat(12));
  await expect(press).toHaveText("New reply");
  const stood = await scrollTopOf(transcript);

  const other = await openPage(await context.newPage(), page.url());
  await resized(other, 1440, 1000);
  const reply = other.locator(".lf-margin-preview .lf-msg", {
    hasText: "One more layer",
  });
  await reply.scrollIntoViewIfNeeded();
  await expect(reply).not.toHaveClass(/(^|\s)lf-unread(\s|$)/);

  await page.bringToFront();
  await told(page);
  await expect(press).toHaveCount(0);
  await expect(preview.getByText("One more layer")).not.toBeInViewport();
  expect(await scrollTopOf(transcript)).toBe(stood);
});

test("an answer a card followed stays with the turn as its picture outgrows it", async ({
  browser,
  serve,
}) => {
  const png = solidPng(400, 1600, [64, 64, 64]);
  const relPath = `media/${crypto.createHash("sha256").update(png).digest("hex").slice(0, 16)}.png`;
  const picture = `/${relPath}`;

  for (const thread of ["short", "after progress"] as const) {
    await test.step(thread, async () => {
      const served = await serve(LONG_THREAD_PAGE, {
        events: thread === "short" ? [LONG_THREAD_ROOT] : LONG_THREAD,
        files: { [relPath]: png },
      });
      const { page, preview, transcript } =
        thread === "short"
          ? await (async () => {
              const p = await browser.newPage();
              const opened = await openCardOnOpen(p, served, {
                height: 600,
                reducedMotion: "reduce",
              });
              return { page: p, ...opened };
            })()
          : await openLongThread(browser, served, 600);
      const press = preview.locator(".lf-new-reply");

      const held = await holdMatching(page, () => true, `**${picture}`);
      await sendTurn(page, preview, "And the capture?");
      if (thread === "after progress") {
        await agentSays(page, served, "Checking the release capture. ".repeat(20), {
          progress: true,
        });
        await rendered(page);
      }
      await agentSays(
        page,
        served,
        "The capture shows the release output as it stood after the deploy. ".repeat(
          3,
        ) + `\n\n![Capture](${picture})`,
      );
      const route = await held.next();
      await rendered(page);
      expect(await readPastEnd(transcript)).toBeLessThanOrEqual(2);
      await expect(press).toHaveCount(0);
      await route.continue();
      await held.release();
      await expect.poll(() => readPastEnd(transcript)).toBeGreaterThan(50);
      await rendered(page);
      await expect(press).toHaveCount(0);
      const asked = transcript.locator(".lf-msg", { hasText: "And the capture?" });
      await expect(asked.locator(".lf-msg-head")).toBeInViewport({ ratio: 1 });
      await expect(transcript.getByText("The capture shows")).toBeInViewport({
        ratio: 1,
      });
    });
  }
});

test("a turn stays above New reply as the transcript grows", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  const { page, preview, transcript } = await openLongThread(browser, served);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const press = preview.locator(".lf-new-reply");
  await sendTurn(page, preview, "And over the weekend?");
  await scrollSettled(page, TRANSCRIPT_SEL);

  await transcript.evaluate((list) => {
    const root = list.closest(".lf-margin-preview")!;
    new MutationObserver((_records, observer) => {
      if (!root.querySelector(".lf-new-reply")) return;
      observer.disconnect();
      (list.querySelector(".lf-msg") as HTMLElement).style.paddingBottom = "150px";
    }).observe(root, { subtree: true, childList: true });
  });

  await agentSays(
    page,
    served,
    `It would. ${"Someone stays on call through Sunday. ".repeat(60)}`,
  );
  await expect(press).toHaveText("New reply");
  await scrollSettled(page, TRANSCRIPT_SEL);
  const words = (await transcript
    .locator(".lf-msg", { hasText: "And over the weekend?" })
    .boundingBox())!;
  expect((await transcript.boundingBox())!.y).toBeLessThanOrEqual(words.y);
  expect(words.y + words.height).toBeLessThanOrEqual(
    (await press.boundingBox())!.y + 1,
  );
});

test("an edit landing as a card's last turn grows shows at its end", async ({
  page,
  serve,
}) => {
  const name = "051bee487bfb5d13.png";
  const served = await serve(LONG_THREAD_PAGE, {
    events: LONG_THREAD,
    files: { [`media/${name}`]: fs.readFileSync(path.join(exampleMediaDir(), name)) },
  });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 1440, 900);
  const picture = `/media/${name}`;
  const held = await holdMatching(page, () => true, `**${picture}`);
  await markerFor(page, "open").click();
  const preview = page.locator(".lf-margin-preview");
  const transcript = preview.locator(".lf-thread-transcript");
  await expect(transcript).toBeVisible();
  const words = `The capture:\n\n![Capture](${picture})`;
  const answer = await agentSays(page, served, words);
  const route = await held.next();
  await rendered(page);
  expect(await readPastEnd(transcript)).toBeLessThanOrEqual(1);

  // The edit's state read answers only once the picture has loaded and grown the turn.
  const states = await holdMatching(page, () => true, "**/api/state*");
  await served.appendEvent({
    kind: "edit",
    author: "agent",
    agent: "Claude",
    message: answer.id,
    text: `${words}\n\nOne more thing about the second layer.`,
  });
  const state = await states.next();
  await route.continue();
  await held.release();
  await page.waitForFunction((pic) => {
    const image = document.querySelector<HTMLImageElement>(
      `.lf-margin-preview img[src$="${pic}"]`,
    );
    return image?.complete === true && image.naturalWidth > 0;
  }, picture);
  await state.continue();
  await states.release();
  await told(page);
  await rendered(page);
  await expect(preview.locator(".lf-msg", { hasText: "One more thing" })).toBeVisible();
  await expect(preview.locator(".lf-thread-news:visible")).toHaveCount(0);
  expect(await readPastEnd(transcript)).toBeLessThanOrEqual(1);
});

test("editing a message above the reply field moves reply without a tween", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, {
    events: [{ ...LONG_THREAD_ROOT, text: "First line\nSecond line\nThird line" }],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.locator("#open").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await markerFor(page, "open").click();
  const preview = page.locator(".lf-margin-preview");
  const reply = textField(preview, { name: "Reply", exact: true });
  await expect(reply).toBeVisible();
  await reply.click();
  await page.keyboard.type("Draft reply");
  await rendered(page);
  await preview.locator(".lf-msg-edit").click();
  await expect(preview.locator(".lf-msg-editor leaf-text")).toBeFocused();
  await rendered(page);
  const beforeReply = (await reply.boundingBox())!.y;
  await holdMotion(page);
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect
    .poll(async () => (await reply.boundingBox())!.y)
    .toBeLessThan(beforeReply - 10);
  await oneFrame(page);
  expect(await hasHeldCardMotion(page)).toBe(false);
  await releaseMotion(page, "finish");
});

test("deleting lines below reply cap lands without a tween", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Long thread",
      '<section id="open"><h2>What this leaves open</h2>' +
        "<p>Two layers close onto the control that opened them.</p>" +
        '</section><div style="height: 1200px"></div>',
    ),
    { events: [LONG_THREAD_ROOT] },
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.locator("#open").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await markerFor(page, "open").click();
  const preview = page.locator(".lf-margin-preview");
  const reply = textField(preview, { name: "Reply", exact: true });
  await expect(reply).toBeVisible();
  await reply.click();
  while ((await scrollTopOf(reply)) <= 40) {
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.insertText("More words to cross the window height cap");
  }
  await rendered(page);
  const before = (await preview.boundingBox())!;
  await holdMotion(page);
  for (let i = 0; i < 15; i += 1) await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Backspace");
  await expect.poll(() => overflowOf(reply)).toBeLessThanOrEqual(0);
  await oneFrame(page);
  const after = (await preview.boundingBox())!;
  expectNear(after.y, before.y, 1);
  expect(after.height).toBeLessThan(before.height - 10);
  expect(await hasHeldCardMotion(page)).toBe(false);
  await releaseMotion(page, "finish");
});

test("an above card reply grows upward without clipping its header", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Above card reply",
      '<div style="height: 1000px"></div>' +
        '<section id="low" style="scroll-margin-bottom: 90px"><h2>Near the foot</h2>' +
        "<p>A card on this block stands above it so it stays in view.</p>" +
        '</section><div style="height: 300px"></div>',
    ),
  );
  await openPage(page, served.url);
  await resized(page, 900, 620);
  await page.locator("#low").evaluate((el) => el.scrollIntoView({ block: "end" }));
  await rendered(page);
  await page.locator("#low p").click({ modifiers: ["Alt"] });
  const field = page.locator(".lf-anchored-comment-box leaf-text");
  await expect(field).toBeVisible();
  await writeField(field, "Opening turn above the subject.");
  await sending(page, "opening comment", () => page.keyboard.press("Enter"));
  const preview = page.locator(".lf-margin-preview");
  await expect(preview).toBeVisible();
  await cardAtRest(page);
  await expect(preview).toHaveAttribute("data-lf-thread-placement", "above");

  const editor = textField(preview, { name: "Reply", exact: true });
  await editor.click();
  await writeField(editor, "Reply growing the above card upward.");
  await rendered(page);
  const before = (await preview.locator(".lf-margin-preview-card").boundingBox())!;

  await holdMotion(page);
  await sending(page, "above card reply", () => editor.press("Enter"));
  await expect(preview.locator(".lf-msg")).toHaveCount(2);
  await expect(preview.locator(".lf-msg").nth(1)).toHaveAttribute(
    "data-lf-append-tail",
  );
  for (const ms of [0, 50]) {
    await page.evaluate((time) => {
      (window as MotionWindow).__lfHeld?.forEach((a) => {
        a.pause();
        a.currentTime = time;
      });
    }, ms);
    const reading = await preview.evaluate((card) => {
      const face = card
        .querySelector(".lf-margin-preview-card")!
        .getBoundingClientRect();
      const head = card
        .querySelector(".lf-margin-thread-controls")!
        .getBoundingClientRect();
      const first = card.querySelector(".lf-msg")!.getBoundingClientRect();
      return {
        faceTop: face.top,
        faceBottom: face.bottom,
        faceHeight: face.height,
        headTop: head.top,
        firstTop: first.top,
      };
    });
    expect(reading.headTop, JSON.stringify({ ms, reading })).toBeGreaterThanOrEqual(
      reading.faceTop - 1,
    );
    expect(reading.firstTop, JSON.stringify({ ms, reading })).toBeGreaterThanOrEqual(
      reading.headTop - 1,
    );
    expectNear(reading.faceBottom, before.y + before.height, 1.5, {
      ms,
      before,
      reading,
    });
    if (ms === 0) {
      expectNear(reading.faceHeight, before.height, 1, { before, reading });
    }
  }
  await releaseMotion(page, "finish");
  await cardAtRest(page);
  const after = (await preview.locator(".lf-margin-preview-card").boundingBox())!;
  expect(after.y).toBeLessThan(before.y - 20);
  expectNear(after.y + after.height, before.y + before.height, 1.5, { before, after });
});

test("live agent reply cancels in-flight card expansion after ack", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.locator("#h-how").click({ modifiers: ["Alt"] });
  const field = page.locator(".lf-anchored-comment-box leaf-text");
  await expect(field).toBeVisible();
  await writeField(field, "Opening comment.");
  await rendered(page);

  await holdMotion(page);
  await sending(page, "comment opening card", () => page.keyboard.press("Enter"));
  const preview = page.locator(".lf-margin-preview");
  await expect(preview).toBeVisible();
  const rootId = (await preview
    .locator(".lf-msg")
    .first()
    .getAttribute("data-lf-event"))!;
  expect(rootId).toBeTruthy();
  await page.evaluate(() => {
    (window as MotionWindow).__lfHeld?.forEach((a) => {
      a.pause();
      a.currentTime = 40;
    });
  });
  expect(
    await preview
      .locator(".lf-margin-preview-card")
      .evaluate((el) => el.getAnimations().length),
  ).toBeGreaterThan(0);

  const reply = await appendAgentReply(
    served,
    rootId,
    "Fast agent answer arriving while card outward expansion is still running.",
  );
  await told(page);
  await expect(preview.locator(`.lf-msg[data-lf-event="${reply.id}"]`)).toBeAttached();
  const state = await preview.evaluate((el) => ({
    cardAnims: el.querySelector(".lf-margin-preview-card")!.getAnimations().length,
    listAnims: el.querySelector(".lf-margin-preview-list")!.getAnimations().length,
  }));
  await page.evaluate((id) => {
    const msg = document.querySelector(
      `.lf-margin-preview .lf-msg[data-lf-event="${id}"]`,
    );
    msg?.getAnimations().forEach((a) => a.finish());
  }, reply.id);
  const visible = await preview.evaluate((el, id) => {
    const card = el.querySelector(".lf-margin-preview-card")!.getBoundingClientRect();
    const msg = el
      .querySelector(`.lf-msg[data-lf-event="${id}"]`)!
      .getBoundingClientRect();
    return {
      cardBottom: card.bottom,
      msgTop: msg.top,
      msgBottom: msg.bottom,
      msgHeight: msg.height,
    };
  }, reply.id);
  await releaseMotion(page, "finish");
  expect(state).toEqual({ cardAnims: 0, listAnims: 0 });
  expect(visible.msgHeight).toBeGreaterThan(20);
  expect(visible.msgBottom).toBeLessThanOrEqual(visible.cardBottom + 1);
});
