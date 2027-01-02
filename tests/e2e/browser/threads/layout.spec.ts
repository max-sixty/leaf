/** Thread layout and styling: message and card heads, floating surfaces under
 *  zoom and short windows, and chrome stylesheet isolation from page and package CSS. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as ThreadsLayout from "../../../in_page/threads_layout.ts";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  EDITOR_ROOTS,
  type EditorRootsWindow,
  openPanelThread,
  openThreads,
  PANEL_THREAD,
  panelField,
  pasteImage,
  selectWords,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { panelView } from "../../harness/panel.ts";
import {
  addTestWidgetPackage,
  leafPage,
  LONG_PAGE,
  type ServedPage,
} from "../../harness/serve.ts";
import { exampleMediaBytes, REPO_ROOT } from "../../harness/session.ts";
import {
  allowClipboard,
  expectNear,
  holdMatching,
  oneFrame,
  openPage,
  panelSettled,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import { claimPage } from "../margin/helpers.ts";
import { OVERLAID_KEYBOARD } from "../on-screen-keyboard.ts";
import {
  cardAtRest,
  LANDING_WORDS,
  longDiffThread,
  marginCard,
  markerFor,
  THREAD_DIFF_PAGE,
} from "./support.ts";

test.use({ watchShifts: false });

const threadsLayout = inPage<typeof ThreadsLayout>("tests/in_page/threads_layout.js");

const shadowDecl = (tag: string) => ({
  content: "empty",
  shadow: true,
  example: `<${tag} id="example"></${tag}>`,
});

async function namedInPlace(
  page: Page,
  served: ServedPage,
  root: string,
): Promise<void> {
  const card = page.locator(".lf-margin-preview");
  const heading = card.locator(".lf-margin-thread-title");
  const where = async () => ({
    card: await card.evaluate((el) => el.getBoundingClientRect().top),
    words: await card
      .locator(".lf-msg-text")
      .first()
      .evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getClientRects()[0]!.top;
      }),
  });

  await expect(heading.locator(".lf-thread-name-untitled")).toBeVisible();
  await rendered(page);
  await cardAtRest(page);
  const before = await where();

  await served.claimForCodex();
  await told(page);
  await expect(heading.locator(".lf-thread-name-pending")).toBeVisible();
  await rendered(page);
  const pending = await where();
  expectNear(pending.card, before.card, 0.5);
  expectNear(pending.words, before.words, 0.5);

  await served.appendEvent({
    kind: "thread_title",
    author: "agent",
    agent: "Codex",
    session: "codex-thread",
    thread: root,
    title: "Workshop access",
  });
  await told(page);
  await expect(heading).toHaveText("Workshop access");
  await expect(heading).toBeVisible();
  await rendered(page);
  const titled = await where();
  expectNear(titled.card, before.card, 0.5);
  expectNear(titled.words, before.words, 0.5);
}

async function wordsAsDrawn(locator: Locator) {
  return locator.evaluate((node) => {
    const words =
      (window as EditorRootsWindow).editorRoots
        ?.get(node)
        ?.querySelector(".cm-content") ?? node;
    const lines = new Map<number, string>();
    const walk = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
    for (let text = walk.nextNode(); text; text = walk.nextNode()) {
      const data = (text as Text).data;
      for (let at = 0; at < data.length; at += 1) {
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        const box = range.getClientRects()[0];
        if (!box?.width) continue;
        const top = Math.round(box.top);
        lines.set(top, (lines.get(top) ?? "") + data[at]);
      }
    }
    return {
      lines: [...lines].sort(([a], [b]) => a - b).map(([, line]) => line.trim()),
      end:
        words.getBoundingClientRect().right -
        Number.parseFloat(getComputedStyle(words).paddingInlineEnd),
    };
  });
}

for (const [touch, surface] of [
  [false, "panel"],
  [true, "margin"],
] as const) {
  test(`thread actions share consistently sized message headers (${surface})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = await appendComment(
      served,
      "testing",
      surface === "panel" ? undefined : { anchor: { element: "lede" } },
    );
    await appendUserReply(served, root, "Another thought on the same passage.");
    await appendAgentReply(served, root, "Testing received successfully.");

    const page = await openPage(
      await browser.newPage({ hasTouch: touch, isMobile: touch }),
      served.url,
    );
    let card: Locator;
    if (surface === "panel") {
      card = await openPanelThread(page, root);
    } else {
      await page.locator(".lf-margin-marker").first().click();
      card = page.locator(".lf-margin-preview .lf-page-thread");
      await expect(card).toBeVisible();
    }

    const widths = surface === "panel" ? [1440, 390] : [1440, 1024];
    for (const width of widths) {
      await test.step(`width ${width}`, async () => {
        await resized(page, width, 900);
        await rendered(page);
        const geometry = await card.evaluate((el) => {
          const box = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
          const title = el.querySelector(".lf-thread-head")?.getBoundingClientRect();
          const head = box(".lf-msg-head");
          const action =
            el.querySelector(".lf-resolve")?.getBoundingClientRect() ?? null;
          const body = box(".lf-msg-body");
          return {
            headerGap: title ? head.top - title.bottom : null,
            messageGaps: [...el.querySelectorAll(".lf-msg")].map((message) => {
              const name = message
                .querySelector(".lf-msg-head b")!
                .getBoundingClientRect();
              const msgBody = message
                .querySelector(".lf-msg-body")!
                .getBoundingClientRect();
              return msgBody.top - name.bottom;
            }),
            actionBottom: action?.bottom ?? null,
            headTop: head.top,
            bodyLeft: body.left,
            headLeft: head.left,
            bodyRight: body.right,
            actionRight: action?.right ?? null,
          };
        });
        expect(geometry.actionBottom === null).toBe(surface === "panel");
        if (geometry.actionBottom !== null) {
          expect(geometry.actionBottom).toBeLessThanOrEqual(geometry.headTop + 0.5);
          expect(geometry.bodyRight).toBeGreaterThanOrEqual(geometry.actionRight!);
        }
        if (geometry.headerGap !== null) {
          expect(geometry.headerGap).toBeGreaterThanOrEqual(0);
          expect(geometry.headerGap).toBeLessThanOrEqual(12);
        }
        expect(geometry.messageGaps).toHaveLength(3);
        expect(
          Math.max(...geometry.messageGaps) - Math.min(...geometry.messageGaps),
        ).toBeLessThan(0.01);
        expect(geometry.bodyLeft).toBe(geometry.headLeft);
      });
    }
  });
}

test("a sent comment's card stays put until its title comes", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page
    .locator("#how-store")
    .click({ modifiers: ["Alt"], position: { x: 30, y: 8 } });
  await expect(page.locator(".lf-response-control")).toBeVisible();
  await page.keyboard.insertText("Is the workshop room accessible?");
  await rendered(page);
  await page.keyboard.press("Enter");
  const card = page.locator(".lf-margin-preview");
  await expect(card).toHaveAttribute("data-lf-thread-placement", /.+/);
  await roundTrip(page);
  const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
  expect(comments).toHaveLength(1);
  await namedInPlace(page, served, String(comments[0]!["id"]));
});

test("a card's head line keeps its height in large type", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Is the workshop room accessible?", {
    anchor: { element: "h-how" },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "28px";
  });
  await rendered(page);
  await markerFor(page, "h-how").click();
  await namedInPlace(page, served, root);
});

test("a page's columns for its own sections leave a card's thread whole", async ({
  page,
  serve,
}) => {
  const columns =
    "<style>section:not(.plain) { display: grid; grid-template-columns: 1fr 1fr; }</style>";
  const served = await serve(PANEL_PAGE.replace("</head>", `${columns}</head>`));
  const root = await appendComment(served, "Is the workshop room accessible?", {
    anchor: { element: "h-how" },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await markerFor(page, "h-how").click();
  const thread = await marginCard(page, root).boundingBox();
  const card = await page.locator(".lf-margin-preview-list").boundingBox();
  expect(thread!.width).toBeGreaterThan(card!.width * 0.9);
});

test("a later message copies its markdown from the card's edge", async ({
  browser,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Can it **wait**?", {
    anchor: { element: "lede" },
  });
  const source = "Not safely:\n\n- setup runs **untrusted** code\n- `v2` is weeks away";
  await appendAgentReply(served, root, source);
  const context = await browser.newContext();
  await allowClipboard(context);
  const page = await openPage(await context.newPage(), served.url);
  await page.locator(".lf-margin-marker").first().click();
  const card = page.locator(".lf-margin-preview .lf-page-thread");
  const reply = card.locator(".lf-msg[data-lf-author=agent]");

  const first = card.locator(".lf-msg[data-lf-author=user]");
  await first.hover();
  await first.locator(".lf-msg-copy").click();
  for (const control of await first.locator(".lf-msg-controls > *").all()) {
    await expect(control).toHaveCSS("opacity", "1");
  }
  await reply.locator(".lf-msg-text p").first().hover();
  await rendered(page);
  expect(await first.evaluate((m) => m.contains(document.activeElement))).toBe(true);
  const firstOpacities = await first.evaluate((message) =>
    [...message.querySelector(".lf-msg-controls")!.children].map(
      (c) => getComputedStyle(c).opacity,
    ),
  );
  expect([...new Set(firstOpacities)]).toEqual(["0"]);

  await expect(reply.locator(".lf-msg-copy")).toHaveCSS("opacity", "1");
  expect(
    await reply.locator(".lf-msg-copy").evaluate((copy) => {
      const box = copy.getBoundingClientRect();
      return copy.contains(
        document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
      );
    }),
  ).toBe(true);
  await reply.locator(".lf-msg-text p").first().click();
  await rendered(page);
  const edges = await card.evaluate((el) => ({
    copy: el
      .querySelector(".lf-msg[data-lf-author=agent] .lf-msg-copy")!
      .getBoundingClientRect().right,
    close: el
      .closest(".lf-margin-preview")!
      .querySelector(".lf-margin-preview-close")!
      .getBoundingClientRect().right,
  }));
  expectNear(edges.copy, edges.close, 1);

  await page.keyboard.press("ControlOrMeta+c");
  await expect(reply.locator(".lf-msg-copy")).toHaveAttribute(
    "data-lf-copy-status",
    "success",
  );
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(source);

  await reply.locator(".lf-msg-text li").first().selectText();
  const selected = await page.evaluate(() => getSelection()?.toString() ?? "");
  expect(selected).not.toBe("");
  expect(selected).not.toBe(source);
  await page.keyboard.press("ControlOrMeta+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(selected);
});

test("touch message controls show without replaying a fade", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 1 });
  const page = await openPage(
    await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      reducedMotion: "no-preference",
    }),
    served.url,
  );
  expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(true);

  const assertSteady = async (message: Locator, stage: string) => {
    const controls = await message.evaluate((el) =>
      [...el.querySelectorAll(".lf-msg-control")]
        .filter((control) => getComputedStyle(control).display !== "none")
        .map((control) => ({
          opacity: getComputedStyle(control).opacity,
          transition: getComputedStyle(control).transitionProperty,
          anims: control
            .getAnimations()
            .map(
              (anim) => (anim as CSSTransition).transitionProperty ?? anim.playState,
            ),
        })),
    );
    expect(controls.length, `no visible controls at ${stage}`).toBeGreaterThan(0);
    for (const control of controls) {
      expect(control, stage).toEqual({
        opacity: "1",
        transition: "none",
        anims: [],
      });
    }
  };

  await openThreads(page);
  await page.locator(".lf-fp-thread").first().tap();
  const opening = page.locator(`${PANEL_THREAD} .lf-msg`).first();
  await opening.waitFor();
  await assertSteady(opening, "thread open");

  await writeField(panelField(page), "Touch reply");
  await sending(page, "the touch reply", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const sent = page.locator(`${PANEL_THREAD} .lf-msg`).last();
  await assertSteady(sent, "fresh send");

  await sent.locator(".lf-msg-edit").tap();
  const discard = sent.locator(".lf-msg-edit-actions .lf-msg-control").first();
  await discard.waitFor();
  // Edit and Discard share the same control slot on a linkable reply; tapping the editor
  // starts a separate press so Chromium doesn't send Discard as a detail=2 double-tap
  // continuation (which panel.ts's `pressRun` intentionally absorbs).
  await sent.locator(".lf-msg-editor leaf-text").tap();
  await discard.tap();
  await sent.locator(".lf-msg-edit").waitFor();
  await assertSteady(sent, "after Edit -> Discard tap");
});

test("a head's words take its controls' room while they hide", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await claimPage(served, isolatedSession.env);
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Can it wait until the ceiling is settled? ".repeat(16),
    anchor: { element: "lede" },
    ts: threeDaysAgo,
  });

  const page = await openPage(
    await browser.newPage({ viewport: { width: 1216, height: 900 } }),
    served.url,
  );
  await page.locator(".lf-margin-marker").first().click();
  const message = page
    .locator(".lf-margin-preview .lf-msg[data-lf-author=user]")
    .first();
  await expect(message.locator(".lf-msg-sending")).toContainText("Still queued");

  const readReceipt = () =>
    message.evaluate((el) => {
      const receipt = el.querySelector(":scope > .lf-msg-head .lf-msg-sending")!;
      const box = receipt.getBoundingClientRect();
      const shown = [
        ...el.querySelectorAll(":scope > .lf-msg-head .lf-msg-controls > *"),
      ]
        .filter((control) => getComputedStyle(control).opacity === "1")
        .map((control) => control.getBoundingClientRect().left);
      const controls = shown.length ? Math.min(...shown) : null;
      const seen =
        controls === null
          ? null
          : document.elementFromPoint(controls + 2, box.top + box.height / 2);
      return {
        whole: receipt.scrollWidth <= receipt.clientWidth,
        left: box.left,
        end: box.right,
        controls,
        receiptSeen: seen === null ? null : receipt.contains(seen),
      };
    });

  await test.step("the controls hide", async () => {
    await page.mouse.move(0, 0);
    await rendered(page);
    const rest = await readReceipt();
    expect(rest.whole).toBe(true);
    expect(rest.controls).toBeNull();

    await message.locator(".lf-msg-text").hover();
    await rendered(page);
    for (const control of await message
      .locator(":scope > .lf-msg-head .lf-msg-controls > *")
      .all()) {
      await expect(control).toHaveCSS("opacity", "1");
    }
    const offered = await readReceipt();
    expect(offered.whole).toBe(true);
    expect([offered.left, offered.end]).toEqual([rest.left, rest.end]);
    expect(offered.controls!).toBeLessThan(offered.end);
    expect(offered.receiptSeen).toBe(false);
  });

  await test.step("the head squeezed", async () => {
    await page.mouse.move(0, 0);
    await rendered(page);
    const squeeze = await message.locator(":scope > .lf-msg-head").evaluate((head) => {
      const meta = head.querySelector(":scope > .lf-msg-meta")!;
      const parts: { name: string; node: Element }[] = [];
      for (const node of [...head.children, ...meta.children]) {
        if (node !== meta && getComputedStyle(node).position !== "absolute") {
          parts.push({ name: node.classList[0] ?? node.localName, node });
        }
      }
      const style = (part: { node: Element }) => getComputedStyle(part.node);
      parts.sort(
        (a, b) =>
          Number.parseFloat(style(b).flexShrink) -
          Number.parseFloat(style(a).flexShrink),
      );
      const least = parts.map((part) => {
        const box = style(part);
        const edges = (
          [
            "paddingLeft",
            "paddingRight",
            "borderLeftWidth",
            "borderRightWidth",
          ] as const
        ).reduce((sum, side) => sum + Number.parseFloat(box[side]), 0);
        return Math.max(
          Number.parseFloat(box.minWidth) || 0,
          box.boxSizing === "border-box" ? edges : 0,
        );
      });
      const time = head.querySelector("time")!;
      const day = time.querySelector(":scope > span")!;
      const steps: number[][] = [];
      const days: { time: number; day: number; whole: boolean }[] = [];
      for (let width = 2000; width >= 0; width -= width > 400 ? 1600 : 1) {
        (head as HTMLElement).style.inlineSize = `${width}px`;
        steps.push(parts.map((part) => Number.parseFloat(style(part).width)));
        days.push({
          time: time.getBoundingClientRect().width,
          day: day.getBoundingClientRect().width,
          whole:
            day.scrollWidth <= day.clientWidth &&
            day.getBoundingClientRect().right <=
              time.getBoundingClientRect().right + 0.5,
        });
      }
      return { parts: parts.map((p) => p.name), least, steps, days };
    });

    const { parts, least, steps, days } = squeeze;
    expect(parts).toEqual(["lf-msg-control-room", "lf-msg-sending", "time", "b"]);
    const whole = steps[0]!;
    const finalWidths = steps.at(-1)!;
    for (let i = 0; i < parts.length; i += 1) {
      expectNear(finalWidths[i]!, least[i]!, 0.05);
    }
    for (const widths of steps) {
      for (let at = 0; at < parts.length; at += 1) {
        if (widths[at]! < whole[at]! - 0.05) {
          for (let prev = 0; prev < at; prev += 1) {
            expect(widths[prev]!).toBeLessThanOrEqual(least[prev]! + 0.05);
          }
        }
      }
    }
    const dayWidth = days[0]!.day;
    expect(
      days.some(
        (step) => dayWidth - 0.05 <= step.time && step.time < days[0]!.time - 1,
      ),
    ).toBe(true);
    for (const step of days) {
      if (step.time >= dayWidth - 0.05) expect(step.whole).toBe(true);
    }
  });
});

for (const [asked, text, lands] of [
  ["in words", "Should it wait?", ".lf-msg"],
  [
    "by a choice",
    'Should it wait?\n\n<lf-options id="wait"><lf-option id="wait-yes">Yes</lf-option><lf-option id="wait-no">No</lf-option></lf-options>',
    "#wait",
  ],
] as const)
  test(`a question asked ${asked} that a key lands on keeps its words clear of its controls`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    await served.appendEvent({
      kind: "comment",
      author: "agent",
      agent: "Claude",
      revision: 1,
      text,
      question: true,
      anchor: { element: "lede" },
    });
    const page = await openPage(
      await browser.newPage({ viewport: { width: 1440, height: 900 } }),
      served.url,
    );
    await page.keyboard.press("q");
    const card = page.locator(".lf-margin-preview");
    await expect(card.locator(lands)).toBeFocused();
    await expect(card.locator(".lf-msg-head")).toContainText("Waiting on me");
    const copy = card.locator(".lf-msg-copy");
    await expect(copy).toHaveCSS("opacity", "0");
    await card.locator(".lf-msg").hover();
    await expect(copy).toHaveCSS("opacity", "1");
  });

test("a margin message copy keeps its edge when send motion ends", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Opening turn.", {
    anchor: { element: "how-store" },
  });
  await appendAgentReply(served, root, "A reply with words to copy. ".repeat(8));
  await openPage(page, served.url);
  await resized(page, 1200, 520);
  await markerFor(page, "how-store").click();
  await rendered(page);
  await page.keyboard.press("c");
  await page.keyboard.type("One more turn.");
  await rendered(page);

  const held = await holdMatching(page, (req) => req.method() === "POST");
  try {
    await page.keyboard.press("ControlOrMeta+Enter");
    const route = await held.next();
    const message = page.locator(".lf-margin-preview .lf-msg[data-lf-author=agent]");
    const readEdges = () =>
      message.evaluate((m) => {
        const box = m.querySelector(".lf-msg-head")!.getBoundingClientRect();
        const copy = m.querySelector(".lf-msg-copy")!.getBoundingClientRect();
        const transcript = m.closest(".lf-thread-transcript") as HTMLElement;
        const card = m
          .closest(".lf-margin-thread")!
          .querySelector(".lf-margin-thread-controls > :last-child")!
          .getBoundingClientRect();
        return {
          right: copy.right - box.right,
          top: copy.top - box.top,
          cardEnd:
            card.right - box.right - (transcript.offsetWidth - transcript.clientWidth),
        };
      });
    const moving = await readEdges();
    expectNear(moving.top, 0, 1);
    expectNear(moving.right, moving.cardEnd, 1);
    await page.waitForFunction(
      () => !document.querySelector(".lf-margin-preview-card")!.getAnimations().length,
    );
    await rendered(page);
    const settled = await readEdges();
    expectNear(settled.right, moving.right, 1);
    expectNear(settled.top, moving.top, 1);
    expectNear(settled.cardEnd, moving.cardEnd, 1);
    await route.continue();
    await roundTrip(page);
  } finally {
    await held.release();
  }
});

test("the user's words end where the agent's do", async ({ page, serve }) => {
  const words =
    "Check that these balance robust interfaces with code simplicity, deferring " +
    "to standards and the browser wherever they can, and keeping the code simple.";
  const served = await serve(THREAD_DIFF_PAGE);
  const panelRoot = await appendComment(served, words);
  await appendAgentReply(served, panelRoot, words);
  const seatRoot = await appendComment(served, words, { anchor: { element: "cd-q" } });
  await appendAgentReply(served, seatRoot, words);

  await openPage(page, served.url);
  await resized(page, 1280, 900);

  const readWordsEnd = (message: Locator) =>
    message.evaluate((el) => {
      const text = el.querySelector(".lf-msg-text")!;
      return (
        text.getBoundingClientRect().right -
        Number.parseFloat(getComputedStyle(text).paddingInlineEnd)
      );
    });

  for (const surface of ["seat", "panel"] as const) {
    await test.step(surface, async () => {
      const thread =
        surface === "panel"
          ? await openPanelThread(page, panelRoot)
          : page.locator("#cd-q .lf-page-thread").first();
      const user = thread.locator(".lf-msg[data-lf-author=user]");
      const agent = thread.locator(".lf-msg[data-lf-author=agent]");
      await expect(agent).toContainText("Check that these");
      await rendered(page);
      expectNear(await readWordsEnd(agent), await readWordsEnd(user), 0.5);
    });
  }
});

for (const finger of [false, true] as const) {
  test(`a seat's boxes break their lines where their messages will (${finger ? "finger" : "mouse"})`, async ({
    browser,
    serve,
  }) => {
    const { served, root } = await longDiffThread(serve);
    const context = await browser.newContext({ hasTouch: finger, isMobile: finger });
    await context.addInitScript(EDITOR_ROOTS);
    const page = await openPage(await context.newPage(), served.url);
    await resized(page, 1280, 900);
    const words = LANDING_WORDS.trim();

    for (const box of ["comment", "reply"] as const) {
      await test.step(box, async () => {
        let field: Locator;
        if (box === "comment") {
          await page
            .locator("#patch")
            .getByRole("button", {
              name: "Comment on app.py · new line 1",
              exact: true,
            })
            .click();
          field = page.locator("#patch .lf-anchored-comment-box leaf-text");
        } else {
          field = page
            .locator(`#patch .lf-page-thread[data-lf-thread="${root}"]`)
            .locator(".lf-thread-reply leaf-text");
          await field.click();
        }
        await expect(field).toBeFocused();
        const tag = `${box}: ${words}`;
        await page.keyboard.insertText(tag);
        await rendered(page);
        const typed = await wordsAsDrawn(field);
        expect(typed.lines.length).toBeGreaterThan(1);
        if (finger) {
          await field.locator("xpath=..").locator(".lf-compose-submit").click();
        } else {
          await page.keyboard.press("Enter");
        }
        const sent = page.locator("#patch .lf-msg[data-lf-author=user] .lf-msg-text", {
          hasText: tag.slice(0, 40),
        });
        await expect(sent).toBeVisible();
        await rendered(page);
        const drawn = await wordsAsDrawn(sent);
        expect(drawn.lines).toEqual(typed.lines);
        expectNear(drawn.end, typed.end, 0.5);
      });
    }
  });
}

test("opening message reactions does not reflow the thread", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const first = await appendComment(served, "Keep the route visible.");
  await appendAgentReply(served, first, "The route stays beside the choice.");
  await appendUserReply(served, first, "Keep the cap visible too.");

  await openPage(page, served.url);
  const view = await openPanelThread(page, first);
  const card = view.locator(".lf-msg[data-lf-author=agent]");
  const neighbor = view.locator(".lf-msg").last();
  const trigger = card.locator(".lf-react-trigger");
  expect(await trigger.evaluate((b) => getComputedStyle(b).backgroundColor)).toBe(
    "rgba(0, 0, 0, 0)",
  );
  await trigger.hover();
  await expect(trigger).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  const before = {
    card: await card.boundingBox(),
    neighbor: await neighbor.boundingBox(),
  };
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  const palette = view.locator(".lf-react-palette");
  await expect(palette).toBeVisible();
  const after = {
    card: await card.boundingBox(),
    neighbor: await neighbor.boundingBox(),
  };
  expect(after).toEqual(before);
  const paletteBox = (await palette.boundingBox())!;
  const triggerBox = (await trigger.boundingBox())!;
  expect(paletteBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);
});

test(
  "a page's light rules stop at what Leaf draws",
  { tag: "@webkit" },
  async ({ browserName, page, serve }) => {
    const draft =
      '<h1>t</h1><lf-draft id="d"><pre>Move the readers first.</pre></lf-draft>' +
      '<lf-toc id="contents" open></lf-toc>' +
      '<lf-filter id="find" by="State"><p data-state="Open">Either works.</p></lf-filter>' +
      '<lf-group id="ask"><h2>Which way?</h2><p>Either works.</p>' +
      '<svg class="lf-drawing" id="own-drawing" viewBox="0 0 9 9"></svg></lf-group>' +
      '<p>See <a href="#d">the draft</a>.</p>';
    const served = await serve(
      leafPage("t", draft, {
        head:
          "<style>a, button, input, label, summary, svg { font-family: cursive; color: rgb(255, 0, 0); }" +
          ".mine { color: rgb(0, 128, 0); }" +
          "#ask button { text-transform: uppercase; }" +
          "#ask svg { width: 120px; }" +
          "#ask path { fill: rgb(255, 0, 0); }" +
          "body { font-style: italic; letter-spacing: 3px; }" +
          ":root { --page-token: teal; }" +
          "html[data-lf-interactive] p > a { background-color: rgb(1, 2, 3); }" +
          "p > a::before { content: 'Kept'; }" +
          "p { border-top: 7px solid red; }</style>",
      }),
    );
    await openPage(page, served.baseUrl);
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+q");
    await panelSettled(page, true, "work-list");

    const faces = await page.evaluate(() => {
      const adopted = new CSSStyleSheet();
      adopted.replaceSync(
        "p { border-top-color: rgb(0, 0, 255); }" +
          ".lf-chrome select { appearance: base-select; }",
      );
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, adopted];
      const face = (el: Element) => {
        const cs = getComputedStyle(el);
        return [
          el.className,
          cs.fontFamily,
          cs.color,
          cs.fontStyle,
          cs.letterSpacing,
        ] as const;
      };
      const drawn = [
        ...document.querySelectorAll(
          "main :is(a, button, input, label, summary, svg):not(p > a, #own-drawing)",
        ),
      ];
      const own = document.createElement("button");
      own.className = "mine lf-ui";
      document.querySelector("main")!.append(own);
      const select = document.createElement("select");
      document.querySelector(".lf-chrome")!.append(select);
      const selectStyle = getComputedStyle(select);
      const drawingStyle = getComputedStyle(document.querySelector("#own-drawing")!);
      return {
        controls: drawn.map(face),
        own: getComputedStyle(own).color,
        drawing: [drawingStyle.color, drawingStyle.width] as const,
        scoped: getComputedStyle(document.querySelector("#ask button")!).textTransform,
        icons: [...document.querySelectorAll("#ask svg[data-lf-symbol]")].map(
          (icon) => [
            getComputedStyle(icon).width,
            getComputedStyle(icon.querySelector("path")!).fill,
          ],
        ),
        chrome: [...document.querySelectorAll(".lf-chrome button")].map(face),
        chromeSelect: [
          selectStyle.appearance,
          selectStyle.overflow,
          selectStyle.overflowClipMargin,
        ] as const,
        prose: face(document.querySelector("main p > a")!),
        chromeToken: getComputedStyle(document.querySelector(".lf-chrome")!)
          .getPropertyValue("--page-token")
          .trim(),
        ancestor: getComputedStyle(document.querySelector("main p > a")!)
          .backgroundColor,
        pseudo: getComputedStyle(document.querySelector("main p > a")!, "::before")
          .content,
        adopted: getComputedStyle(document.querySelector("main p")!).borderTopColor,
      };
    });

    expect(faces.chromeToken).toBe("teal");
    expect(faces.ancestor).toBe("rgb(1, 2, 3)");
    expect(faces.pseudo).toBe('"Kept"');
    expect(faces.adopted).toBe("rgb(0, 0, 255)");
    expect(faces.prose.slice(1)).toEqual([
      "cursive",
      "rgb(255, 0, 0)",
      "italic",
      "3px",
    ]);
    expect(faces.scoped).toBe("uppercase");
    expect(faces.icons).toEqual([["16px", "none"]]);
    expect(faces.own).toBe("rgb(0, 128, 0)");
    expect(faces.drawing).toEqual(["rgb(255, 0, 0)", "120px"]);
    expect(faces.controls.length).toBeGreaterThan(0);
    expect(faces.chrome.length).toBeGreaterThan(0);

    const reached = [
      ...[...faces.chrome, ...faces.controls].filter(
        (f) => f[1].includes("cursive") || f[2] === "rgb(255, 0, 0)",
      ),
      ...faces.chrome.filter((f) => f[3] === "italic" || f[4] === "3px"),
    ];
    expect(reached).toEqual([]);
    if (browserName === "chromium") {
      expect(faces.chromeSelect).toEqual(["base-select", "hidden", "content-box"]);
    }
  },
);

test("a sheet a page script writes later stops at the chrome", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("t", '<h1>t</h1><p>See <a id="prose" href="#t">the link</a>.</p>', {
      head: `<style>@import url("page/author.css");</style>
<script type="module">
const sheet = document.createElement("style");
document.head.append(sheet);
sheet.textContent = "button, a { font-family: fantasy; }";
setTimeout(() => {
  sheet.textContent = "button, a { font-family: cursive; }";
  window.rewritten = true;
}, 50);
</script>`,
    }),
    {
      files: {
        "page/author.css":
          "a { border-top: 7px solid red; } button { border-top: 77px solid red; }",
      },
    },
  );
  await openPage(page, served.url);
  await page.waitForFunction(() =>
    Boolean((window as Window & { rewritten?: boolean }).rewritten),
  );
  const faces = await page.evaluate(() => {
    const family = (el: Element) => getComputedStyle(el).fontFamily;
    return {
      chrome: [...document.querySelectorAll(".lf-chrome button")].map(family),
      prose: family(document.getElementById("prose")!),
      imported: getComputedStyle(document.getElementById("prose")!).borderTopWidth,
      chromeBorders: [...document.querySelectorAll(".lf-chrome button")].map(
        (el) => getComputedStyle(el).borderTopWidth,
      ),
    };
  });
  expect(faces.prose).toBe("cursive");
  expect(faces.imported).toBe("7px");
  expect(faces.chromeBorders).not.toContain("77px");
  expect(faces.chrome.length).toBeGreaterThan(0);
  expect(faces.chrome.filter((f) => f === "cursive" || f === "fantasy")).toEqual([]);
});

test("a theme package styles every page as the page's own sheet does one", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const theme = path.join(isolatedSession.dir, "theme");
  fs.mkdirSync(theme, { recursive: true });
  fs.writeFileSync(
    path.join(theme, "registry.json"),
    JSON.stringify({
      "lf-theme-box": {
        description: "A widget beside a page-wide theme.",
        attributes: { properties: {}, required: ["id"] },
        content: "markup",
      },
    }),
    "utf8",
  );
  fs.writeFileSync(
    path.join(theme, "overrides.css"),
    "main { padding-top: 11px; }\n" +
      "lf-card { padding-left: 13px; }\n" +
      "main button { font-family: cursive; }\n" +
      'lf-card [part~="grip"] { color: rgb(0, 128, 128); }\n',
    "utf8",
  );
  const served = await serve(
    leafPage(
      "t",
      '<h1>t</h1><p><button id="own" type="button">Own</button></p>' +
        '<lf-board id="b"><lf-column id="c1" label="To do">' +
        '<lf-card id="k1">One</lf-card></lf-column></lf-board>' +
        '<lf-draft id="d"><pre>Move the readers first.</pre></lf-draft>',
    ),
    { packages: [theme] },
  );
  await openPage(page, served.url);
  const faces = await page.evaluate(() => {
    const cs = (el: Element) => getComputedStyle(el);
    return {
      main: cs(document.querySelector("main")!).paddingTop,
      card: cs(document.getElementById("k1")!).paddingLeft,
      own: cs(document.getElementById("own")!).fontFamily,
      controls: [...document.querySelectorAll("lf-draft button.lf-ui")].map(
        (el) => cs(el).fontFamily,
      ),
      grip: cs(document.querySelector("#k1 .lf-grip")!).color,
    };
  });
  expect(faces.main).toBe("11px");
  expect(faces.card).toBe("13px");
  expect(faces.own).toBe("cursive");
  expect(faces.controls.length).toBeGreaterThan(0);
  expect([...new Set(faces.controls)]).toEqual(["cursive"]);
  expect(faces.grip).toBe("rgb(0, 128, 128)");
});

test("a package's shadow rules reach only trees its widgets host", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const project = path.join(isolatedSession.dir, ".leaf");
  addTestWidgetPackage(project, "lf-own-tree", {
    moduleFixture: "shadow-word.js",
    declaration: shadowDecl("lf-own-tree"),
  });
  fs.writeFileSync(
    path.join(project, "widget-shadow.css"),
    ":host(lf-own-tree) span { color: rgb(0, 128, 0); }\n",
    "utf8",
  );

  const neighbor = path.join(isolatedSession.dir, "other");
  addTestWidgetPackage(neighbor, "lf-other-tree", {
    moduleFixture: "shadow-word.js",
    declaration: shadowDecl("lf-other-tree"),
  });

  const served = await serve(
    leafPage(
      "t",
      '<h1>t</h1><lf-own-tree id="own"></lf-own-tree><lf-other-tree id="other"></lf-other-tree>',
    ),
    { packages: [neighbor, project] },
  );
  await openPage(page, served.url);
  const colors = await page.evaluate(() =>
    Object.fromEntries(
      ["own", "other"].map((id) => [
        id,
        getComputedStyle(
          document.getElementById(id)!.shadowRoot!.querySelector("span")!,
        ).color,
      ]),
    ),
  );
  expect(colors["own"]).toBe("rgb(0, 128, 0)");
  expect(colors["other"]).not.toBe("rgb(0, 128, 0)");
});

test("a package restyles an idiom whatever its rule weighs", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const look = path.join(isolatedSession.dir, "look");
  addTestWidgetPackage(look, "lf-idiom-tree", {
    moduleFixture: "idiom-tree.js",
    declaration: shadowDecl("lf-idiom-tree"),
  });
  fs.writeFileSync(
    path.join(look, "defaults.css"),
    ".lf-tag { background-color: rgb(0, 128, 0); }\n" +
      "dt { color: rgb(0, 0, 255); }\n" +
      ':where(fieldset.lf-radio-group > label:has(> input[type="radio"]:checked)) { color: rgb(128, 0, 128); }\n',
    "utf8",
  );
  fs.writeFileSync(
    path.join(look, "widget-shadow.css"),
    ":host(lf-idiom-tree) :where(dt) { color: rgb(0, 0, 255); }\n",
    "utf8",
  );

  const served = await serve(
    leafPage(
      "Idioms",
      '<h1>Idioms</h1><p><span class="lf-tag warn" id="tag">late</span></p>' +
        '<dl class="lf-facts"><dt id="label">Owner</dt><dd>Imani</dd></dl>' +
        '<fieldset class="lf-radio-group"><legend>Mode</legend>' +
        '<label id="radio-a"><input type="radio" name="m" value="a" checked> A</label>' +
        '<label><input type="radio" name="m" value="b"> B</label></fieldset>' +
        '<lf-idiom-tree id="tree"></lf-idiom-tree>',
    ),
    { packages: [look] },
  );
  await openPage(page, served.url);
  const drawn = await page.evaluate(() => {
    const cs = (el: Element) => getComputedStyle(el);
    const tree = document.getElementById("tree")!.shadowRoot!;
    return {
      tag: cs(document.getElementById("tag")!).backgroundColor,
      label: cs(document.getElementById("label")!).color,
      labelWeight: cs(document.getElementById("label")!).fontWeight,
      radioChecked: cs(document.getElementById("radio-a")!).color,
      radioInputOpacity: cs(document.querySelector("#radio-a input")!).opacity,
      treeLabel: cs(tree.querySelector("dt")!).color,
      treeFacts: cs(tree.querySelector("dl")!).display,
    };
  });
  expect(drawn).toEqual({
    tag: "rgb(0, 128, 0)",
    label: "rgb(0, 0, 255)",
    labelWeight: "400",
    radioChecked: "rgb(128, 0, 128)",
    radioInputOpacity: "0",
    treeLabel: "rgb(0, 0, 255)",
    treeFacts: "grid",
  });
});

test("a widget's plain rule in defaults.css restyles its answers, which still show the one chosen", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const look = path.join(isolatedSession.dir, "rating");
  addTestWidgetPackage(look, "lf-rating", {
    moduleFixture: "design-rating.js",
    declaration: {
      description: "Rates a design.",
      attributes: { properties: { rate: { type: "string" } }, required: ["id"] },
      content: "empty",
      verbs: { rate: { record: { attr: "rate" } } },
      example: '<lf-rating id="example-rating"></lf-rating>',
    },
  });
  fs.writeFileSync(
    path.join(look, "defaults.css"),
    "lf-rating button { background-color: rgb(255, 0, 0); padding: 9px; }\n",
    "utf8",
  );
  const served = await serve(
    leafPage("Rating", '<h1>Rating</h1><lf-rating id="r" rate="2"></lf-rating>'),
    { packages: [look] },
  );
  await openPage(page, served.url);
  const [rest, chosen] = await page.locator("#r button").evaluateAll((buttons) =>
    buttons.slice(0, 2).map((button) => {
      const { backgroundColor, paddingLeft, borderTopWidth } = getComputedStyle(button);
      return { backgroundColor, paddingLeft, borderTopWidth };
    }),
  );
  expect(rest).toEqual({
    backgroundColor: "rgb(255, 0, 0)",
    paddingLeft: "9px",
    borderTopWidth: "1px",
  });
  expect(chosen?.backgroundColor).not.toBe(rest?.backgroundColor);
});

test(
  "a package restyles the chrome by its parts",
  { tag: "@webkit" },
  async ({ isolatedSession, page, serve }) => {
    const pkg = path.join(isolatedSession.dir, "chrome-look");
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(
      path.join(pkg, "chrome.css"),
      '[part~="panel"] { font-family: cursive; --lf-r: 0px; }' +
        'html & [part~="card"] { --lf-r: 5px; }' +
        '@media screen { [part~="comment-box"] { letter-spacing: 3px; } }' +
        "p { color: rgb(255, 0, 0); }" +
        "body:has(&) { border-top: 9px solid rgb(255, 0, 0); }",
      "utf8",
    );
    const served = await serve(
      leafPage("t", "<h1>t</h1><p>Words.</p>", {
        head:
          '<style>[part~="panel"] { font-family: fantasy; color: rgb(0, 128, 0); --lf-ink: rgb(1, 2, 3); }' +
          '[part~="comment-box"] { --lf-sans: monospace; }</style>',
      }),
      { packages: [pkg] },
    );
    await openPage(page, served.baseUrl);
    const faces = await page.evaluate(() => {
      const panel = document.querySelector('[part~="panel"].lf-floating-panel')!;
      const cs = (el: Element) => getComputedStyle(el);
      return {
        family: cs(panel).fontFamily,
        color: cs(panel).color,
        corner: cs(panel.querySelector(".lf-fp-card")!).borderTopLeftRadius,
        anchoredCommentBox: cs(document.querySelector('[part~="comment-box"]')!)
          .letterSpacing,
        font: cs(document.querySelector('[part~="comment-box"]')!)
          .getPropertyValue("--lf-font-message")
          .trim()
          .split(" ")
          .at(-1),
        card: cs(document.querySelector('.lf-chrome [part~="card"]')!)
          .getPropertyValue("--lf-r")
          .trim(),
        parts: [
          ...new Set(
            [...document.querySelectorAll(".lf-chrome [part]")].flatMap((e) =>
              (e.getAttribute("part") ?? "").split(" "),
            ),
          ),
        ].sort(),
        prose: cs(document.querySelector("main p")!).color,
        body: cs(document.body).borderTopWidth,
      };
    });
    const doc = fs.readFileSync(
      path.join(REPO_ROOT, "skills", "leaf", "references", "extending-styling.md"),
      "utf8",
    );
    const section = doc.split("### Leaf's chrome")[1]!.split("\n## ")[0]!;
    const documentedParts = [...section.matchAll(/^\| `([a-z-]+)` /gm)]
      .map((m) => m[1]!)
      .sort();

    expect(faces).toEqual({
      family: "cursive",
      color: "rgb(1, 2, 3)",
      corner: "0px",
      anchoredCommentBox: "3px",
      font: "monospace",
      card: "5px",
      parts: documentedParts,
      prose: faces.prose,
      body: "0px",
    });
    expect(faces.prose).not.toBe("rgb(255, 0, 0)");
  },
);

test(
  "a package theme.css auto-scopes off chrome, generated controls, and Markdown bodies while inheriting :root tokens",
  { tag: "@webkit" },
  async ({ isolatedSession, page, serve }) => {
    const pkg = path.join(isolatedSession.dir, "auto-scoped-theme");
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(
      path.join(pkg, "theme.css"),
      ":root { --lf-accent: rgb(12, 34, 56); }\n" +
        "html p { color: rgb(200, 10, 20); }\n" +
        "button { letter-spacing: 4px; }\n" +
        '[part~="panel"] { letter-spacing: 7px; }\n',
      "utf8",
    );
    const served = await serve(
      leafPage(
        "Scoped theme",
        '<h1>Scoped theme</h1><p id="doc-p">Document prose.</p>' +
          '<button id="doc-btn" type="button">Doc button</button>' +
          '<lf-draft id="draft"><pre>Markdown body paragraph.</pre></lf-draft>',
      ),
      { packages: [pkg] },
    );
    await openPage(page, served.baseUrl);
    await expect(page.locator("#draft .lf-markdown-body p")).toBeVisible();
    const readings = await page.evaluate(() => {
      const drawn = document.createElement("div");
      drawn.dataset["lfGen"] = "1";
      drawn.innerHTML =
        '<p id="gen-p">Generated</p><button id="gen-btn" type="button">Gen</button>' +
        '<div data-lf-authored><p id="reentered-p">Authored inside widget</p></div>';
      document.querySelector("main")!.append(drawn);
      const cs = (el: Element) => getComputedStyle(el);
      const panel = document.querySelector('[part~="panel"].lf-floating-panel')!;
      const chromeButton = panel.querySelector("button")!;
      return {
        chromeAccent: cs(panel).getPropertyValue("--lf-accent").trim(),
        panelSpacing: cs(panel).letterSpacing,
        chromeBtnSpacing: cs(chromeButton).letterSpacing,
        docP: cs(document.getElementById("doc-p")!).color,
        docBtnSpacing: cs(document.getElementById("doc-btn")!).letterSpacing,
        genP: cs(document.getElementById("gen-p")!).color,
        genBtnSpacing: cs(document.getElementById("gen-btn")!).letterSpacing,
        reenteredP: cs(document.getElementById("reentered-p")!).color,
        mdP: cs(document.querySelector("#draft .lf-markdown-body p")!).color,
      };
    });
    expect(readings.chromeAccent).toBe("rgb(12, 34, 56)");
    expect(readings.panelSpacing).not.toBe("7px");
    expect(readings.chromeBtnSpacing).not.toBe("4px");
    expect(readings.docP).toBe("rgb(200, 10, 20)");
    expect(readings.docBtnSpacing).toBe("4px");
    expect(readings.genP).not.toBe("rgb(200, 10, 20)");
    expect(readings.genBtnSpacing).not.toBe("4px");
    expect(readings.reenteredP).toBe("rgb(200, 10, 20)");
    expect(readings.mdP).not.toBe("rgb(200, 10, 20)");
  },
);

test("role tokens on a chrome part derive its palette", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Tinted panel",
      "<h1>Tinted panel</h1><p id='lede'>A page with tinted chrome.</p>",
      {
        head:
          '<style>[part~="panel"] {' +
          " --lf-paper: light-dark(#f2effc, #1d1931);" +
          " --lf-accent: light-dark(#5b3fd6, #a994ff);" +
          " }" +
          '[part~="comment-box"] { --lf-sans: monospace; --lf-r: 20px; }</style>',
      },
    ).replace("<body>", '<body data-annotations="page">'),
    { packages: ["ui"], reading: false },
  );
  const root = await appendComment(served, "A user note on the tinted panel.");
  await appendAgentReply(served, root, "An agent reply on the tinted panel.");

  await openPage(page, served.url);
  const card = await openPanelThread(page, root);
  await expect(card.locator('.lf-msg[data-lf-author="user"]')).toBeVisible();
  await expect(card.locator('.lf-msg[data-lf-author="agent"]')).toBeVisible();

  const luma = (rgb: readonly number[]) =>
    0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;

  for (const scheme of ["light", "dark"] as const) {
    await test.step(scheme, async () => {
      await page.emulateMedia({ colorScheme: scheme });
      await rendered(page);
      const colors = await card.evaluate((el) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        const rgb = (value: string) => {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = value;
          ctx.fillRect(0, 0, 1, 1);
          return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
        };
        const tokenOn = (host: Element, name: string) => {
          const probe = host.appendChild(document.createElement("span"));
          probe.style.color = `var(${name})`;
          const color = getComputedStyle(probe).color;
          probe.remove();
          return rgb(color);
        };
        const panel = document.querySelector('[part~="panel"].lf-floating-panel')!;
        const userStrip = el.querySelector('.lf-msg[data-lf-author="user"]')!;
        const agentStrip = el.querySelector('.lf-msg[data-lf-author="agent"]')!;
        return {
          userStrip: rgb(getComputedStyle(userStrip).backgroundColor),
          agentStrip: rgb(getComputedStyle(agentStrip).backgroundColor),
          panelOkTint: tokenOn(panel, "--lf-ok-tint"),
          panelAccentTint: tokenOn(panel, "--lf-accent-tint"),
          inlineCodeSize: getComputedStyle(panel)
            .getPropertyValue("--lf-code-inline-size")
            .trim(),
        };
      });
      expect(luma(colors.userStrip)).toBeGreaterThan(luma(colors.agentStrip));
      expect(colors.userStrip[2]!).toBeGreaterThan(colors.userStrip[0]!);
      expect(colors.userStrip[0]!).toBeGreaterThan(colors.userStrip[1]!);

      const [okR, okG, okB] = colors.panelOkTint;
      expect(okG!).toBeGreaterThan(okR!);
      expect(okG!).toBeGreaterThan(okB!);

      const [accR, accG, accB] = colors.panelAccentTint;
      expect(accB!).toBeGreaterThan(accR!);
      expect(accR!).toBeGreaterThan(accG!);

      expect(colors.inlineCodeSize).toBe("82%");
    });
  }

  await selectWords(page, "#lede");
  await page.keyboard.press("c");
  const inlineBox = page.locator(
    '.lf-fp-response [part~="comment-box"][data-lf-presentation="inline"]',
  );
  await expect(inlineBox).toBeVisible();
  const boxTokens = await inlineBox.evaluate((el) => {
    const cs = getComputedStyle(el);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const probe = el.appendChild(document.createElement("span"));
    probe.style.color = "var(--lf-card)";
    ctx.fillStyle = getComputedStyle(probe).color;
    ctx.fillRect(0, 0, 1, 1);
    probe.remove();
    return {
      font: cs.getPropertyValue("--lf-font-message").trim().split(" ").at(-1),
      rSmall: cs.getPropertyValue("--lf-r-s").trim(),
      cardRgb: [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)],
    };
  });
  expect(boxTokens.font).toBe("monospace");
  expect(boxTokens.rSmall).toBe("calc(20px / 2)");
  expect(boxTokens.cardRgb[2]!).toBeGreaterThan(boxTokens.cardRgb[0]!);
  expect(boxTokens.cardRgb[0]!).toBeGreaterThan(boxTokens.cardRgb[1]!);
});

test("Leaf's boxes keep their own ground, ink and font on any page", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Looks", "<h1>Looks</h1><p>Words.</p>"));
  await openPage(page, served.url);
  await page.keyboard.press("?");
  await expect(page.locator(".lf-chrome dialog")).toBeVisible();
  const looks = () =>
    page.evaluate(() => {
      const face = (at: Element) => {
        const { color, backgroundColor, fontFamily } = getComputedStyle(at);
        return { color, backgroundColor, fontFamily };
      };
      return {
        page: face(document.body),
        panel: face(document.querySelector(".lf-fp-card")!),
        boxes: [
          '[part~="panel"]',
          '[part~="card"]',
          '[part~="comment-box"]',
          "dialog",
        ].map((name) => {
          const box = document.querySelector(`.lf-chrome ${name}`)!;
          const probe = box.appendChild(document.createElement("span"));
          probe.style.background = "var(--lf-paper)";
          const words = face(probe);
          probe.style.fontFamily = "var(--lf-mono)";
          const code = face(probe);
          probe.remove();
          return { name, words, code };
        }),
      };
    });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const plain = await looks();
    const style = await page.addStyleTag({
      content:
        ":root { --lf-paper: light-dark(#d5e8d8, #0c2415);" +
        " --lf-ink: light-dark(#0b3d1c, #c9f2d4);" +
        " --lf-sans: Georgia; --lf-mono: Courier; }" +
        "body { font-family: var(--lf-sans); }",
    });
    const styled = await looks();
    await style.evaluate((sheet) => (sheet as Element).remove());
    expect(styled.page.color).not.toBe(plain.page.color);
    expect(styled.page.backgroundColor).not.toBe(plain.page.backgroundColor);
    expect(styled.page.fontFamily).toBe("Georgia");
    expect({ ...styled, page: null }).toEqual({ ...plain, page: null });
  }
});

test("a coined class cannot reach the chrome's rules", async ({ page, serve }) => {
  const served = await serve(
    leafPage("t", "<h1>t</h1><section id=s><p>words</p></section>"),
  );
  await openPage(page, served.url);
  const surface = await threadsLayout.call("coinedClassReach", page);
  const unscoped = new Set(surface.unscoped);
  const declared = new Set(surface.declared);
  expect([...unscoped].filter((c) => !declared.has(c)).sort()).toEqual([]);
  expect([...declared].filter((c) => !unscoped.has(c)).sort()).toEqual([]);
  expect(surface.worn.length).toBeGreaterThan(0);
  expect(surface.moved).toEqual([]);
  expect(surface.bodySelection).toBe(surface.plainSelection);
});

test("a thread card opens on its latest message and fades where words run on", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, `Opening turn. ${LANDING_WORDS}`, {
    anchor: { element: "how-store" },
  });
  for (let turn = 1; turn < 12; turn += 1) {
    await served.appendEvent({
      kind: "reply",
      author: turn % 2 ? "agent" : "user",
      parent: root,
      text: `Turn ${turn}. ${LANDING_WORDS}`,
    });
  }
  await openPage(page, served.url);
  await resized(page, 1200, 880);
  await markerFor(page, "how-store").click();
  const selector = `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"] > .lf-thread-view > .lf-thread-transcript`;
  const transcript = page.locator(selector);
  await expect(transcript).toBeVisible();
  await rendered(page);
  await scrollSettled(page, selector);

  expect(await transcript.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(
    true,
  );
  const latest = (await transcript.locator(".lf-msg").last().boundingBox())!;
  const shown = (await transcript.boundingBox())!;
  expect(latest.y + latest.height).toBeLessThanOrEqual(shown.y + shown.height + 1);
  expect(
    await transcript.evaluate((box) => box.hasAttribute("data-lf-more-below")),
  ).toBe(false);

  const readCardEdges = () =>
    transcript.evaluate((el) => {
      const mask = getComputedStyle(el).maskImage;
      const line = el
        .closest(".lf-page-thread")!
        .querySelector(":scope > .lf-thread-view > .lf-margin-thread-controls")!
        .getBoundingClientRect();
      return {
        topFade: mask.includes("linear-gradient(rgba(0, 0, 0, 0), rgb(0, 0, 0) 12px"),
        mask,
        lineBottom: line.bottom,
        top: el.getBoundingClientRect().top,
        scrolled: el.scrollTop > 0,
      };
    });

  const edges = await readCardEdges();
  expect(edges.scrolled).toBe(true);
  expect(edges.topFade).toBe(true);
  expect(edges.lineBottom).toBeLessThanOrEqual(edges.top + 0.5);

  const jump = (to: "start" | "end") =>
    page.locator(
      `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"] > .lf-thread-view > .lf-thread-jump[data-lf-jump="${to}"]`,
    );
  const expectJumps = async (above: boolean, below: boolean) => {
    await (above
      ? expect(jump("start")).toBeVisible()
      : expect(jump("start")).toBeHidden());
    await (below
      ? expect(jump("end")).toBeVisible()
      : expect(jump("end")).toBeHidden());
  };

  await expectJumps(true, false);
  await jump("start").click();
  await expectJumps(false, true);
  expect(await transcript.evaluate((box) => box.scrollTop)).toBe(0);
  expect((await readCardEdges()).topFade).toBe(false);
  await jump("end").click();
  await expectJumps(true, false);
  expect(
    await transcript.evaluate(
      (box) => box.scrollHeight - box.clientHeight - box.scrollTop <= 2,
    ),
  ).toBe(true);
  expect((await readCardEdges()).topFade).toBe(true);

  // Partway, the messages fade at both edges, and a press on one leaves the fades. The
  // floating panel's view of the thread scrolls the same way.
  const pressed = async (box: Locator, scroller: string) => {
    await box.evaluate((el) => el.scrollTo(0, (el.scrollHeight - el.clientHeight) / 2));
    await scrollSettled(page, scroller);
    await rendered(page);
    const looks = () =>
      box.evaluate((el) => {
        const { maskImage, scrollbarWidth, scrollbarColor } = getComputedStyle(el);
        return { maskImage, scrollbarWidth, scrollbarColor };
      });
    const before = await looks();
    await box.click();
    await rendered(page);
    expect(await looks()).toEqual(before);
    return before;
  };
  const inCard = await pressed(transcript, selector);
  expect(inCard.maskImage).toContain(
    "rgb(0, 0, 0) calc(100% - 12px), rgba(0, 0, 0, 0)",
  );
  await page.getByRole("button", { name: "Open in panel" }).click();
  const view = page.locator(panelView("thread"));
  await expect(view).toBeVisible();
  await panelSettled(page);
  expect(await pressed(view, panelView("thread"))).toEqual(inCard);
  await page.getByRole("button", { name: "Show on page", exact: true }).click();
  await expect(transcript).toBeVisible();

  await transcript
    .locator(".lf-msg")
    .nth(10)
    .getByRole("button", { name: "Edit message", exact: true })
    .click();
  await expectJumps(false, false);
});

test("a thread's head line and unread dots look the same in its card and in the panel", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Which store?", {
    anchor: { element: "how-store" },
  });
  for (const opening of ["The first.", "Then the second."])
    await appendAgentReply(served, root, `${opening} ${LANDING_WORDS.repeat(20)}`);
  await openPage(page, served.url);
  await resized(page, 1200, 880);
  await markerFor(page, "how-store").click();
  const read = async (frame: string) => {
    await expect(page.locator(`${frame} .lf-next-unread`)).toBeVisible();
    return page.locator(frame).evaluate((el) => {
      const face = (selector: string) => {
        const { fontSize, fontWeight } = getComputedStyle(el.querySelector(selector)!);
        return `${fontWeight} ${fontSize}`;
      };
      const [resolve, close] = ["Resolve thread", "Close"].map((name) =>
        el.querySelector(`button[aria-label^="${name}"]`)!.getBoundingClientRect(),
      );
      const dot = el.querySelector(".lf-msg-new")!;
      const name = dot.closest(".lf-msg-head")!.querySelector("b")!;
      return {
        dotToName: Math.round(
          name.getBoundingClientRect().left - dot.getBoundingClientRect().right,
        ),
        title: face("h2"),
        unread: face(".lf-next-unread"),
        apart: close!.left - resolve!.left,
      };
    });
  };
  const card = await read(".lf-margin-preview");
  expect(card.unread).toBe(card.title);
  expect(card.dotToName, "the dot stands before the name").toBeGreaterThan(0);
  await page.getByRole("button", { name: "Open in panel" }).click();
  await panelSettled(page);
  expect(await read(".lf-fp-opened")).toEqual(card);
});

test("Save takes the press where a thread's jump stood before the edit", async ({
  browser,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, `Opening turn. ${LANDING_WORDS}`);
  for (let turn = 1; turn < 12; turn += 1) {
    await served.appendEvent({
      kind: "reply",
      author: turn % 2 ? "agent" : "user",
      parent: root,
      text: `Turn ${turn}. ${LANDING_WORDS}`,
    });
  }
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
  });
  await openPage(page, served.url);
  const thread = await openPanelThread(page, root);
  const jump = thread.locator('.lf-thread-jump[data-lf-jump="start"]');
  const middle = async (press: Locator) => {
    const box = (await press.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  await expect(jump).toBeVisible();
  const at = await middle(jump);
  const message = thread.locator(".lf-msg").nth(6);
  await message.hover();
  await message.getByRole("button", { name: "Edit message", exact: true }).click();
  const field = message.locator(".lf-msg-editor leaf-text");
  await expect(field).toBeFocused();
  await page.keyboard.type("Corrected. ");
  const save = message.locator(".lf-msg-edit-actions").getByRole("button").last();
  await thread.evaluate(
    (view, by) => {
      view.closest(".lf-fp-view")!.scrollTop += by;
    },
    (await middle(save)).y - at.y,
  );
  await rendered(page);
  const saveAt = await middle(save);
  expect(Math.abs(saveAt.y - at.y)).toBeLessThan(2);
  expect(Math.abs(saveAt.x - at.x)).toBeLessThan(4);
  await sending(page, "the rewrite", () => page.mouse.click(at.x, at.y));
  await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
  await expect(message).toContainText("Corrected.");
  await expect(jump).toBeVisible();
});

test(
  "a phone's thread jumps clear Copy link and message controls in LTR, RTL, and touch margin cards",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    const seedThread = async (served: ServedPage, rtl: boolean, anchored: boolean) => {
      const words = rtl
        ? "يتحقق ربان الميناء من جدول المد والجزر قبل مغادرة العبارة الصباحية من الرصيف الجنوبي."
        : LANDING_WORDS;
      const root = await appendComment(
        served,
        rtl ? `الرسالة الأولى. ${words}` : `Opening turn. ${words}`,
        anchored ? { anchor: { element: "how-store" } } : {},
      );
      for (let turn = 1; turn < 25; turn += 1) {
        await served.appendEvent({
          kind: "reply",
          author: turn % 2 ? "agent" : "user",
          parent: root,
          text: rtl ? `الرد ${turn}. ${words}` : `Turn ${turn}. ${words}`,
        });
      }
      return root;
    };

    const alignAndCheck = async (
      page: Page,
      container: Locator,
      scroller: Locator,
      jumpKind: "start" | "end",
      messageIndex: number,
    ) => {
      const jump = container.locator(`.lf-thread-jump[data-lf-jump="${jumpKind}"]`);
      const msg = scroller.locator(".lf-msg").nth(messageIndex);
      const link = msg.locator(".lf-msg-link");
      await expect(jump).toBeVisible();
      await expect(link).toBeVisible();

      // Scroll so this reply's Copy link lines up vertically with the jump button.
      const jumpBox = (await jump.boundingBox())!;
      const linkBox = (await link.boundingBox())!;
      const dy = linkBox.y + linkBox.height / 2 - (jumpBox.y + jumpBox.height / 2);
      await scroller.evaluate((el, delta) => {
        el.scrollTop += delta;
      }, dy);
      await rendered(page);
      await expect(jump).toBeVisible();

      const check = await container.evaluate(
        (scope, { kind, idx }) => {
          const j = scope
            .querySelector(`.lf-thread-jump[data-lf-jump="${kind}"]`)!
            .getBoundingClientRect();
          const m = scope.querySelectorAll(".lf-msg")[idx]!;
          const l = m.querySelector(".lf-msg-link")!.getBoundingClientRect();
          const controls = [...m.querySelectorAll(".lf-msg-control")].map((el) => {
            const r = el.getBoundingClientRect();
            return { cls: el.className, left: r.left, right: r.right };
          });
          const s = scope.getBoundingClientRect();
          const hit = document.elementFromPoint(
            l.left + l.width / 2,
            l.top + l.height / 2,
          );
          return {
            scopeCenter: s.left + s.width / 2,
            jumpCenter: j.left + j.width / 2,
            jumpReachLeft: j.left + j.width / 2 - 22,
            jumpReachRight: j.left + j.width / 2 + 22,
            controls,
            alignedDy: Math.abs(l.top + l.height / 2 - (j.top + j.height / 2)),
            hitIsLink: Boolean(hit?.closest(".lf-msg-link")),
            hitClass: hit?.className ?? null,
          };
        },
        { kind: jumpKind, idx: messageIndex },
      );

      expect(check.alignedDy).toBeLessThan(3);
      expect(Math.abs(check.jumpCenter - check.scopeCenter)).toBeLessThan(4);
      for (const ctrl of check.controls) {
        const overlaps =
          check.jumpReachLeft < ctrl.right && check.jumpReachRight > ctrl.left;
        expect(overlaps, `${jumpKind} jump overlaps ${ctrl.cls}`).toBe(false);
      }
      expect(check.hitIsLink, `${jumpKind} hit ${check.hitClass}`).toBe(true);
    };

    const ltrServed = await serve(PANEL_PAGE);
    const ltrRoot = await seedThread(ltrServed, false, false);
    const rtlServed = await serve(
      PANEL_PAGE.replace('<html lang="en">', '<html lang="ar" dir="rtl">'),
    );
    const rtlRoot = await seedThread(rtlServed, true, false);
    const marginServed = await serve(PANEL_PAGE);
    const marginRoot = await seedThread(marginServed, false, true);

    // 1. Phone (402×714 touch) in LTR, open and while replying with keyboard up.
    const phoneCtx = await browser.newContext({
      viewport: { width: 402, height: 714 },
      hasTouch: true,
      ...(browserName === "firefox" ? {} : { isMobile: true }),
    });
    try {
      const page = await phoneCtx.newPage();
      await page.addInitScript(OVERLAID_KEYBOARD);
      await openPage(page, ltrServed.url);
      const view = await openPanelThread(page, ltrRoot);
      await alignAndCheck(page, view, view, "start", 10);
      await alignAndCheck(page, view, view, "end", 12);

      // While replying with the keyboard covering the lower half of the viewport.
      const field = page.locator('.lf-fp-field leaf-text[name="reply"]');
      await field.tap();
      await page.evaluate(() =>
        (window as Window & { __cover?: (h: number) => void }).__cover!(347),
      );
      await rendered(page);
      await alignAndCheck(page, view, view, "start", 8);

      // 2. Phone (402×714 touch) in Arabic (dir="rtl").
      const rtlPage = await phoneCtx.newPage();
      await openPage(rtlPage, rtlServed.url);
      const rtlView = await openPanelThread(rtlPage, rtlRoot);
      await alignAndCheck(rtlPage, rtlView, rtlView, "start", 10);
      await alignAndCheck(rtlPage, rtlView, rtlView, "end", 12);
    } finally {
      await phoneCtx.close();
    }

    // 3. Touch margin card (1440×900 touch) also centers its jumps off Copy link.
    const tabletCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      hasTouch: true,
    });
    try {
      const page = await tabletCtx.newPage();
      await openPage(page, marginServed.url);
      await markerFor(page, "how-store").tap();
      const card = page.locator(
        `.lf-margin-preview .lf-page-thread[data-lf-thread="${marginRoot}"]`,
      );
      const transcript = card.locator("> .lf-thread-view > .lf-thread-transcript");
      await expect(transcript).toBeVisible();
      await rendered(page);
      await alignAndCheck(page, card, transcript, "start", 10);
      await alignAndCheck(page, card, transcript, "end", 12);
    } finally {
      await tabletCtx.close();
    }
  },
);

for (const scaled of [false, true] as const) {
  test(`a short window keeps media, choices, and send around the scrolling draft (${scaled ? "scaled" : "unscaled"})`, async ({
    page,
    serve,
  }) => {
    const source = scaled
      ? LONG_PAGE.replace(
          "</head>",
          `<style>
            div.lf-chrome { position:fixed; inset:0; width:auto; height:auto;
              pointer-events:none; transform:scale(1.2); transform-origin:0 0; }
            .lf-anchored-comment-box, .lf-margin-preview { zoom:1.2; }
          </style></head>`,
        )
      : LONG_PAGE;
    const served = await serve(source);
    await openPage(page, served.url);
    const [width, height] = scaled ? [315, 450] : [390, 300];
    await resized(page, width, height);
    await page.locator("#p1").click({ clickCount: 3 });
    const bar = page.locator(".lf-anchored-comment-box");
    const field = bar.locator(".lf-response-control");
    await expect(field).toBeVisible();
    await field.click();
    await pasteImage(field, exampleMediaBytes("051bee487bfb5d13.png"));
    await expect(bar.locator(".lf-compose-media img")).toBeVisible();

    const content = Array.from(
      { length: 80 },
      (_, n) =>
        `Line ${n}: the draft shares room with its picture and response choices.`,
    ).join("\n");
    await writeField(field, content);
    await field.press("Tab");
    await expect(bar.locator(".lf-react:visible")).toHaveCount(6);
    await rendered(page);
    await expect(field).toHaveJSProperty("value", content);
    expect(await field.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);

    const bounds = await bar.evaluate(
      (el) => el.getBoundingClientRect().toJSON() as DOMRect,
    );
    expect(bounds.top).toBeGreaterThanOrEqual(6);
    expect(bounds.bottom).toBeLessThanOrEqual(height - 8);
    const parts = await bar
      .locator(
        ".lf-compose-field, .lf-response-control, .lf-compose-submit, .lf-response-options, .lf-response-action:visible",
      )
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getBoundingClientRect().toJSON() as DOMRect),
      );
    for (const part of parts) {
      expect(part.left).toBeGreaterThanOrEqual(bounds.left);
      expect(part.right).toBeGreaterThan(part.left);
      expect(part.right).toBeLessThanOrEqual(bounds.right);
      expect(part.top).toBeGreaterThanOrEqual(0);
      expect(part.bottom).toBeGreaterThan(part.top);
      expect(part.bottom).toBeLessThanOrEqual(height);
    }

    const presses = bar.locator(".lf-compose-submit, .lf-response-action:visible");
    const count = await presses.count();
    expect(count).toBeGreaterThanOrEqual(7);
    for (let at = 0; at < count; at += 1) {
      await presses.nth(at).click({ trial: true });
    }

    await resized(page, width, 120);
    if (!scaled) await expect(bar).toBeInViewport();
    await expect(field).toHaveJSProperty("value", content);

    await resized(page, width, height);
    await expect(field).toBeVisible();
    await expect(field).toHaveJSProperty("value", content);
    await expect(bar.locator(".lf-compose-media img")).toBeVisible();
    await expect(bar.locator(".lf-react:visible")).toHaveCount(6);
  });
}

test("a zoomed window places floating surfaces by their held edges", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Placement", "<p>Reference</p>"));
  await openPage(page, served.url);
  await resized(page, 605, 898);
  const readings = await threadsLayout.call("zoomedPlacements", page);
  for (const reading of readings) {
    expectNear(reading.right, reading.targetRight, 0.5);
    expectNear(reading.bottom, reading.targetTop, 0.5);
  }
});

test("a dropped surface keeps its box until placement commits", async ({
  browser,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await appendComment(served, "Keep this explanation.", {
    anchor: { element: "how-store" },
  });

  for (const surface of ["card", "anchored-comment-box"] as const) {
    await test.step(surface, async () => {
      const page = await openPage(await browser.newPage(), served.url);
      let holder: Locator;
      if (surface === "card") {
        await markerFor(page, "how-store").click();
        holder = page.locator(".lf-margin-preview");
        await expect(holder).toHaveAttribute("data-lf-thread-placement", /.+/);
      } else {
        await selectWords(page, "#how-cap");
        await page.keyboard.press("c");
        holder = page.locator(".lf-anchored-comment-box");
        await expect(holder.locator(".lf-response-control")).toBeFocused();
      }
      const grip = holder.locator(":scope > .lf-surface-grip");
      const box = (await grip.boundingBox())!;
      const [x, y] = [box.x + 25, box.y + (surface === "card" ? 6 : 2)];
      const resting = await holder.boundingBox();
      await page.mouse.click(x, y);
      await rendered(page);
      expect(await holder.boundingBox()).toEqual(resting);

      await page.mouse.move(x, y);
      await page.mouse.down();
      await expect(holder).toHaveAttribute("data-lf-carried", "");
      await page.mouse.move(x - 100, y - 30, { steps: 6 });
      await oneFrame(page);
      const held = (await holder.boundingBox())!;

      await holder.evaluate((el) => {
        const target = el as HTMLElement & { lfDroppedBox?: DOMRect };
        const observer = new MutationObserver(() => {
          if (target.hasAttribute("data-lf-carried")) return;
          target.lfDroppedBox = target.getBoundingClientRect().toJSON() as DOMRect;
          observer.disconnect();
        });
        observer.observe(target, {
          attributes: true,
          attributeFilter: ["data-lf-carried"],
        });
      });
      await page.mouse.up();
      const released = await holder.evaluate(
        (el) => (el as HTMLElement & { lfDroppedBox?: DOMRect }).lfDroppedBox ?? null,
      );
      expect(released).not.toBeNull();
      expectNear(released!.x, held.x, 0.5);
      expectNear(released!.y, held.y, 0.5);
      await expect(holder).not.toHaveAttribute("data-lf-carried", "");
      const landed = (await holder.boundingBox())!;
      expectNear(landed.x, held.x, 0.5);
      expectNear(landed.y, held.y, 0.5);
    });
  }
});

test("a carried card travels with the pointer when turned", async ({
  browser,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await appendComment(served, "Keep this explanation.", {
    anchor: { element: "how-store" },
  });

  for (const turned of ["root", "card"] as const) {
    await test.step(turned, async () => {
      const page = await openPage(await browser.newPage(), served.url);
      await markerFor(page, "how-store").click();
      const card = page.locator(".lf-margin-preview");
      await expect(card).toHaveAttribute("data-lf-thread-placement", /.+/);
      await card.evaluate((el, mode) => {
        if (mode === "card") {
          (el as HTMLElement).style.rotate = "180deg";
          (el as HTMLElement).style.zoom = "1.5";
          return;
        }
        const box = el.getBoundingClientRect();
        const root = document.documentElement;
        root.style.transformOrigin = `${box.left + box.width / 2 + scrollX}px ${box.top + box.height / 2 + scrollY}px`;
        root.style.rotate = "180deg";
      }, turned);
      await rendered(page);
      const start = await card.locator(":scope > .lf-surface-grip").evaluate((grip) => {
        const mark = document.createElement("i");
        // A point 3px into the band. The inset is whole, since the grip stretches each
        // child over itself, and a stretched mark's corner is the band's outer edge,
        // which Firefox hit-tests as outside once the page is turned.
        mark.style.cssText = "position:absolute;inset:3px auto auto 50%";
        grip.append(mark);
        const at = mark.getBoundingClientRect();
        mark.remove();
        return { x: at.left, y: at.top };
      });
      const resting = (await card.boundingBox())!;
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await expect(card).toHaveAttribute("data-lf-carried", "");
      await page.mouse.move(start.x - 40, start.y - 30);
      await oneFrame(page);
      const held = (await card.boundingBox())!;
      await page.mouse.up();
      expectNear(held.x - resting.x, -40, 0.5);
      expectNear(held.y - resting.y, -30, 0.5);
    });
  }
});

test("a zoomed floating draft and sent comment fit a narrow window", async ({
  page,
  serve,
}) => {
  const width = 605;
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await resized(page, width, 898);
  await page.evaluate(() => {
    document.documentElement.style.zoom = "1.25";
  });
  await oneFrame(page);
  await page.locator("#p1").click({ clickCount: 3 });
  await page.keyboard.press("c");
  const bar = page.locator(".lf-anchored-comment-box");
  const field = bar.locator(".lf-response-control");
  await expect(field).toBeFocused();
  const content = "better; is there a way of shortening? or maybe we just remove it??";
  await page.keyboard.insertText(content);
  await rendered(page);
  await expect(field).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", content);
  const barBounds = (await bar.boundingBox())!;
  expect(barBounds.x).toBeGreaterThanOrEqual(0);
  expect(barBounds.x + barBounds.width).toBeLessThanOrEqual(width + 0.1);
  for (const part of await bar
    .locator(".lf-compose-field, .lf-response-control, .lf-compose-submit")
    .all()) {
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(barBounds.x);
    expect(box.x + box.width).toBeLessThanOrEqual(barBounds.x + barBounds.width + 0.1);
  }
  await sending(page, "the zoomed narrow-window comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await roundTrip(page);
  const view = page.locator(PANEL_THREAD);
  await expect(view).toBeVisible();
  await expect(view.locator(".lf-msg-text").first()).toContainText(content);
  const viewBounds = (await view.boundingBox())!;
  expect(viewBounds.x).toBeGreaterThanOrEqual(0);
  expect(viewBounds.x + viewBounds.width).toBeLessThanOrEqual(width + 0.1);

  await resized(page, 1440, 900);
  await page.getByRole("button", { name: "Show on page", exact: true }).click();
  const card = page.locator(".lf-margin-preview");
  await expect(card).toBeVisible();
  expect(
    await card
      .locator(".lf-msg-text")
      .first()
      .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
  ).toBe(true);
});

test("a scaled floating draft keeps its room when its passage scrolls away", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await page.locator(".lf-anchored-comment-box").evaluate((bar) => {
    const holder = document.createElement("div");
    holder.style.cssText =
      "position:fixed;inset:0;pointer-events:none;transform:scale(1.2);transform-origin:0 0";
    const home = bar.parentElement!;
    home.before(holder);
    holder.append(home);
  });
  await resized(page, 390, 620);
  await page.locator("#p1").click({ clickCount: 3 });
  const bar = page.locator(".lf-anchored-comment-box");
  const field = bar.locator(".lf-response-control");
  await expect(field).toBeVisible();
  await field.click();
  const content = Array.from(
    { length: 80 },
    (_, n) => `Line ${n}: every word stays in the scaled editor.`,
  ).join("\n");
  await writeField(field, content);
  await rendered(page);
  const nativeField = await field.elementHandle();
  const before = (await bar.boundingBox())!;
  const scale = await bar.evaluate(
    (el) =>
      el.getBoundingClientRect().width / Number.parseFloat(getComputedStyle(el).width),
  );
  expectNear(scale, 1.2, 0.001);

  await page.mouse.move(20, 100);
  await page.mouse.wheel(0, 1000);
  await page.waitForFunction(
    () => document.querySelector("#p1")!.getBoundingClientRect().bottom < 0,
  );
  await scrollSettled(page);
  await resized(page, 390, 600);
  await rendered(page);
  await expect(field).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", content);
  const after = (await bar.boundingBox())!;
  expect(await field.evaluate((node, orig) => node === orig, nativeField)).toBe(true);
  await nativeField?.dispose();
  expect(after.y + after.height).toBeLessThan(0);
  expect(after.height).toBeLessThanOrEqual(before.height + 0.1);
  expect(after.x).toBeGreaterThanOrEqual(8);
  expect(after.x + after.width).toBeLessThanOrEqual(382.1);
  expect(after.width).toBeLessThanOrEqual(before.width + 0.1);

  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(field).toBeFocused();
  await scrollSettled(page);
  await rendered(page);
  await expect(field).toHaveJSProperty("value", content);
  const resumed = (await bar.boundingBox())!;
  expect(resumed.x).toBeGreaterThanOrEqual(8);
  expect(resumed.x + resumed.width).toBeLessThanOrEqual(382.1);
  expect(resumed.y + 0.1).toBeGreaterThanOrEqual(6);
  expect(resumed.y + resumed.height).toBeLessThanOrEqual(592.1);
});
