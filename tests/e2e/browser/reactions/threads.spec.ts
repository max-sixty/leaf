/** Reactions inside a thread: the control and strip on an agent's message, the thread a
 *  reaction opens, and what resolving or undoing leaves of it. */
import type { Locator, Page } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  boxOf,
  center,
  dispatchTouch,
  expectOpenThreads,
  openDevtools,
  openPanelThread,
  undoOffered,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  expectNear,
  holdRoutes,
  openNewPage,
  openPage,
  PREVIEW,
  rendered,
  resized,
  roundTrip,
  sending,
  tabOnto,
  told,
} from "../../harness/waits.ts";
import { lineKey } from "../drafts/helpers.ts";
import { rowFor } from "../margin/helpers.ts";
import { expectPreviewWords } from "../startup/helpers.ts";
import {
  byEvent,
  cardAtRest,
  marginCard,
  openMarginCard,
  PANEL_NEWS,
} from "../threads/support.ts";
import {
  button,
  focus,
  focusVisible,
  lastEvent,
  painted,
  reactionOn,
} from "./helpers.ts";

test.use({ watchShifts: false });

/** A thread the agent spoke in last: the user's question and an answer that asks. */
async function questionThread(served: ServedPage) {
  const root = await appendComment(served, "Why forty?", {
    anchor: { element: "how-cap" },
  });
  const { id: reply } = await appendAgentReply(
    served,
    root,
    "Forty is what the slowest device we ship on can hold. Is forty enough?",
    { question: true },
  );
  return { root, reply };
}

function messageIn(scope: Page | Locator, id: string) {
  const message = scope.locator(`.lf-msg[data-lf-message="${id}"]`);
  const strip = message.locator(".lf-react-strip");
  return {
    message,
    strip,
    trigger: message.locator(".lf-react-trigger"),
    palette: strip.locator(".lf-react-palette"),
    shown: strip.locator(".lf-react:visible"),
  };
}

const LONG_ANSWER = Array.from(
  { length: 6 },
  (_, i) =>
    `Paragraph ${i + 1} goes on about the slowest device, what it holds and why.`,
).join("\n\n");

const heightOf = (node: Locator) =>
  node.evaluate((el) => el.getBoundingClientRect().height);

const withoutReads = async (served: ServedPage) =>
  (await served.readEvents()).filter((event) => event.kind !== "read");

test("a thread at rest shows only the marks that stand in it", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const { root, reply: first } = await questionThread(served);
  await served.appendEvent({
    kind: "reply",
    author: "user",
    parent: first,
    emoji: "🤔",
  });
  await served.appendEvent({
    kind: "reply",
    author: "user",
    parent: root,
    text: "Which device?",
  });
  const latest = (await appendAgentReply(served, root, "The one we ship to schools."))
    .id;
  const quiet = await questionThread(served);
  const quietLatest = (
    await appendAgentReply(
      served,
      quiet.root,
      "And nothing stands on the earlier answer here.",
    )
  ).id;
  await openPage(page, served.url);
  const open = async (thread: string) => {
    const view = await openPanelThread(page, thread);
    // Leave the message the view stands on, whose focus would offer its control.
    await focus.call("releaseFocus", page);
    await page.mouse.move(4, 4);
    return view;
  };
  const opacity = (trigger: Locator) =>
    trigger.evaluate((node) => getComputedStyle(node).opacity);
  const expectAtRest = async (at: ReturnType<typeof messageIn>) => {
    expect(await heightOf(at.strip)).toBe(0);
    expect(await opacity(at.trigger)).toBe("0");
  };

  let view = await open(root);
  let older = messageIn(view, first);
  await expectAtRest(messageIn(view, latest));
  await expect(messageIn(view, latest).shown).toHaveCount(0);
  await expect(older.shown).toHaveCount(1);
  await expect(older.shown).toHaveAttribute("data-lf-emoji", "🤔");

  view = await open(quiet.root);
  const quietOlder = messageIn(view, quiet.reply);
  const quietNewer = messageIn(view, quietLatest);
  await expectAtRest(quietNewer);
  await expectAtRest(quietOlder);
  await expect(quietNewer.shown).toHaveCount(0);
  // A strip with no mark in force holds no reaction until its list opens.
  await expect(quietOlder.strip.locator(".lf-react")).toHaveCount(0);

  // The pointer offers the control only on the message it is over, without opening it.
  await quietOlder.message.hover();
  await expect(quietOlder.trigger).toHaveCSS("opacity", "1");
  expect(await opacity(quietNewer.trigger)).toBe("0");
  await expect(quietOlder.shown).toHaveCount(0);
  await page.mouse.move(4, 4);
  expect(await opacity(quietOlder.trigger)).toBe("0");

  // `e` opens the latest agent reply, floating its list below the control.
  view = await openPanelThread(page, root);
  older = messageIn(view, first);
  const newest = messageIn(view, latest);
  await view.focus();
  await page.keyboard.press("e");
  await expect(newest.palette).toHaveCount(1);
  await expect(newest.shown).toHaveCount(6);
  expect(await heightOf(newest.strip)).toBe(0);
  const trigger = await boxOf(newest.trigger);
  expect((await boxOf(newest.palette)).y).toBeGreaterThanOrEqual(
    trigger.y + trigger.height,
  );
  await expect(older.shown).toHaveCount(1);
  await page.keyboard.press("Escape");

  // Taking the last mark off a reply closes its list onto the control, which offers the
  // same reaction again.
  await older.message.hover();
  await older.trigger.click();
  await expect(older.shown).toHaveCount(6);
  const mark = reactionOn(older.strip, "🤔");
  await sending(page, "the withdrawal", () => mark.press("Enter"));
  expect(await lastEvent(served)).toMatchObject({ kind: "undo" });
  await expect(mark).toHaveCount(0);
  await expect(older.trigger).toBeFocused();
  await older.trigger.click();
  await sending(page, "the reaction again", () => mark.press("Enter"));
  expect(await lastEvent(served)).toMatchObject({
    kind: "reply",
    emoji: "🤔",
    parent: first,
  });
});

for (const [width, touch] of [
  [360, true],
  [1440, false],
] as const) {
  test(`a message's reaction trigger meets its header and covers no words (${width}px)`, async ({
    browser,
    serve,
  }) => {
    const text =
      "Step three now requires the supervisor to reap every process under the sandbox user and verify none remain before export.";
    const served = await serve(PANEL_PAGE);
    const root = await appendComment(served, text, { author: "agent" });
    const reply = (
      await served.appendEvent({
        kind: "reply",
        author: "agent",
        agent:
          "Codex reviewing the presentation and interaction of the shared thread controls",
        parent: root,
        text,
      })
    ).id;
    const page = await openNewPage(browser, served.url, {
      viewport: { width, height: 740 },
      hasTouch: touch,
      isMobile: touch,
    });
    const activate = (control: Locator) => (touch ? control.tap() : control.click());
    const settleSelector = ".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)";
    const settle = page.locator(settleSelector);
    const card = await openPanelThread(page, root, { touch });
    for (const id of [reply, root]) {
      const { message, palette } = messageIn(card, id);
      if (!touch) await message.hover();
      const trigger = button(message, "Add reaction");
      await expect(trigger).toBeVisible();
      await expect(trigger).toHaveCSS("opacity", "1");
      const reading = await trigger.evaluate((node, resolveSelector) => {
        const resolve = document.querySelector(resolveSelector)!;
        const box = node.getBoundingClientRect();
        const meets = (other: DOMRect) =>
          other.right > box.left &&
          other.left < box.right &&
          other.bottom > box.top &&
          other.top < box.bottom;
        const hit = (control: Element) => {
          const at = control.getBoundingClientRect();
          return control.contains(
            document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2),
          );
        };
        const msg = node.closest(".lf-msg")!;
        const head = msg.querySelector(".lf-msg-head")!.getBoundingClientRect();
        const transcript = msg.closest(".lf-thread-transcript")!;
        const transcriptEnd =
          transcript.getBoundingClientRect().left +
          transcript.clientLeft +
          transcript.clientWidth;
        const metadata = [
          ...msg.querySelectorAll(".lf-msg-head > :not(.lf-msg-control-room)"),
        ];
        const words = document.createRange();
        words.selectNodeContents(msg.querySelector(".lf-msg-text")!);
        // The face is the head's control; a finger's floor is its reach.
        const reach = parseFloat(getComputedStyle(node, "::after").height) || 0;
        return {
          width: box.width,
          aim: Math.max(box.height, reach),
          covered: [...words.getClientRects()].filter(meets).length,
          metadataClear: !metadata.some((el) => meets(el.getBoundingClientRect())),
          // A control ending the line may hang into the transcript's room, no further.
          onHeadLine:
            box.left >= head.left &&
            box.right <= transcriptEnd &&
            box.top < head.bottom &&
            box.bottom > head.top,
          disjoint: !meets(resolve.getBoundingClientRect()),
          triggerHit: hit(node),
          resolveHit: hit(resolve),
        };
      }, settleSelector);
      const floor = touch ? 44 : 28;
      expect(reading).toEqual({
        width: floor,
        aim: floor,
        covered: 0,
        metadataClear: true,
        onHeadLine: true,
        disjoint: true,
        triggerHit: true,
        resolveHit: true,
      });
      await activate(trigger);
      await expect(palette).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(palette).toHaveCount(0);
    }
    await sending(page, "the resolve", () => activate(settle));
    await expect(card).toHaveCount(0);
  });
}

test("a margin card offers a reply's reactions", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Why this cap?", {
    anchor: { element: "how-cap" },
  });
  const reply = (
    await appendAgentReply(
      served,
      root,
      "Forty megabytes holds a week of edits for the largest workspace.",
    )
  ).id;
  await openPage(page, served.url);
  await rowFor(page, "how-cap").locator(".lf-margin-marker").click();
  const card = marginCard(page, root);
  const { message, strip, trigger, palette } = messageIn(card, reply);
  const pressed = strip.locator('.lf-react[aria-pressed="true"]');
  await expect(card.locator("leaf-text")).toBeFocused();
  await rendered(page);
  const resting = await heightOf(card);
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();
  await page.keyboard.press("e");
  await expect(palette).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  await message.hover();
  await trigger.click();
  await expect(palette).toHaveCount(1);
  await sending(page, "the reaction", () => strip.locator(".lf-react").first().click());
  expect(await lastEvent(served)).toMatchObject({ kind: "reply", parent: reply });
  await expect(pressed).toHaveCount(1);
  await rendered(page);
  expect(await heightOf(card)).toBeGreaterThan(resting + 10);
  await sending(page, "the reaction's removal", () => pressed.click());
  await expect(pressed).toHaveCount(0);
  await rendered(page);
  expectNear(await heightOf(card), resting, 0.5);
});

test("a held reaction reads nothing its emoji does not, and a tap reacts", async ({
  browser,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Why this change?", {
    anchor: { element: "how-cap" },
  });
  const reply = (
    await appendAgentReply(
      served,
      root,
      "Step three now reaps every process under the sandbox user.",
    )
  ).id;
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const { strip, trigger, palette } = messageIn(
    await openPanelThread(page, root),
    reply,
  );
  await trigger.tap();
  await expect(palette).toHaveCount(1);
  const cdp = await openDevtools(page);
  const at = async (emoji: string) => {
    const [x, y] = await center(reactionOn(strip, emoji));
    return [Math.round(x), Math.round(y)] as const;
  };
  const expectNoPreview = async () => {
    await rendered(page);
    await expect(page.locator(PREVIEW)).toBeHidden();
  };
  const reacted = async () => {
    await roundTrip(page);
    return (await served.readEvents()).flatMap((event) => event["emoji"] ?? []);
  };

  const thumb = await at("👍");
  const cross = await at("❌");
  await dispatchTouch(cdp, "touchStart", [thumb]);
  // Chromium's injected touch never sends the `contextmenu` a held finger does.
  await page.evaluate(
    ([x, y]) =>
      document.elementFromPoint(x, y)!.dispatchEvent(
        new PointerEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerType: "touch",
          clientX: x,
          clientY: y,
        }),
      ),
    thumb,
  );
  await expectNoPreview();
  await dispatchTouch(cdp, "touchMove", [cross]);
  await expectNoPreview();
  await dispatchTouch(cdp, "touchMove", [[cross[0], cross[1] - 120]]);
  await dispatchTouch(cdp, "touchEnd", []);
  expect(await reacted(), "a hold that slid off the list reacts").toEqual([]);

  // Ctrl-click is the Mac's context menu, and a release on another choice is nothing.
  await page.keyboard.down("Control");
  await page.mouse.move(...thumb);
  await page.mouse.down();
  await page.mouse.move(...cross);
  await page.mouse.up();
  await page.keyboard.up("Control");
  expect(await reacted(), "a modified press reacts on its release").toEqual([]);

  const thought = await at("🤔");
  await sending(page, "the 🤔 reaction", async () => {
    await dispatchTouch(cdp, "touchStart", [thought]);
    await dispatchTouch(cdp, "touchEnd", []);
  });
  await expect(reactionOn(strip, "🤔")).toHaveAttribute("aria-pressed", "true");
  await expectNoPreview();
  expect(await reacted()).toEqual(["🤔"]);

  await page.keyboard.press("Shift"); // Keyboard modality, so the focus below is visible.
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(palette).toBeFocused();
  await page.keyboard.press("ArrowRight");
  const thumbs = reactionOn(strip, "👍");
  await expect(thumbs).toBeFocused();
  expect(await focusVisible(thumbs)).toBe(true);
  await expectNoPreview();
  await sending(page, "the 👍 reaction", () => page.keyboard.press("Enter"));
  await expect(thumbs).toHaveAttribute("aria-pressed", "true");
  expect(await reacted()).toEqual(["🤔", "👍"]);
});

for (const [scheme, placement] of [
  ["light", "panel"],
  ["dark", "inline"],
] as const) {
  test(`a reopened message picker keeps the selected reaction visible (${scheme}, ${placement})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Message reactions",
        '<h1>Review</h1><lf-diff id="patch" source="patch"></lf-diff>',
      ),
    );
    await served.setData(
      "patch",
      `diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-old
+new
`,
    );
    const root = await appendComment(served, "Why this change?", {
      anchor: {
        element: "patch",
        item: lineKey("app.py", "new", "new"),
        source: "patch",
      },
    });
    const reply = (await appendAgentReply(served, root, "This covers the new case."))
      .id;
    const page = await openNewPage(browser, served.url, { colorScheme: scheme });
    const message =
      placement === "panel"
        ? messageIn(await openPanelThread(page, root), reply).message
        : page.locator(`lf-diff [data-lf-event="${reply}"]`);
    const trigger = button(message, "Add reaction");
    const selected = reactionOn(message, "👍");
    const idle = reactionOn(message, "❌");
    const palette = message.locator(".lf-react-palette");
    const face = (reaction: Locator) =>
      reaction.evaluate((node) => {
        const style = getComputedStyle(node);
        return { fill: style.backgroundColor, ring: style.borderTopColor };
      });
    // The trigger stands ringed from the keyboard as it is pressed, a ring the platform
    // would otherwise carry into the list the press puts the user on.
    await tabOnto(trigger);
    expect(await focusVisible(trigger)).toBe(true);
    await trigger.click();
    await expect(palette).toBeFocused();
    await expect(palette).toHaveCSS("outline-style", "none");
    await page.mouse.move(0, 0);
    expect(await face(selected)).toEqual(await face(idle));
    await sending(page, "the selected reaction", () => selected.click());
    await told(page);
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    await page.mouse.move(0, 0);
    const closed = await face(selected);

    await trigger.click();
    await expect(idle).toBeVisible();
    await expect(idle).toHaveAttribute("aria-pressed", "false");
    await expect(selected).toBeVisible();
    await expect(palette).toBeFocused();
    await page.mouse.move(0, 0);
    expect(await face(selected)).toEqual(closed);
    const unselected = await face(idle);
    expect(closed.fill).not.toBe(unselected.fill);
    expect(closed.ring).not.toBe(unselected.ring);
    await selected.hover();
    const hovered = await face(selected);
    expect(hovered.ring).toBe(closed.ring);
    expect(hovered.fill).not.toBe(closed.fill);
    await page.mouse.move(0, 0);
    await page.keyboard.press("Tab");
    await selected.focus();
    await expect(selected).toBeFocused();
    expect(await focusVisible(selected)).toBe(true);
    expect(await face(selected)).toEqual(hovered);
    await expect(selected).not.toHaveCSS("outline-style", "none");
    await expect(selected).not.toHaveCSS("outline-width", "0px");
  });
}

test("a reaction on the agent's question answers it", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const { root, reply } = await questionThread(served);
  await openPage(page, served.url);
  const waiting = page.locator(".lf-fp-badge");
  await expect(waiting).toHaveText("1");
  const view = await openPanelThread(page, root);
  const { strip, trigger, shown } = messageIn(view, reply);
  await expect(trigger).toHaveCount(1);
  expect(await heightOf(strip)).toBe(0);
  await expect(strip.locator(".lf-react")).toHaveCount(0);
  // The user's own message wears no strip: a reaction is on what the agent said.
  await expect(messageIn(view, root).strip).toHaveCount(0);

  await trigger.click();
  await expect(shown).toHaveCount(6);
  const cross = reactionOn(strip, "❌");
  await sending(page, "the reply the ❌ carries", () => cross.click());
  const sent = await lastEvent(served);
  expect(sent).toMatchObject({ kind: "reply", parent: reply, emoji: "❌" });
  await expect(cross).toHaveAttribute("aria-pressed", "true");
  await expect(waiting).toHaveText("");
  await sending(page, "the take-back of the ❌", () => cross.click());
  expect(await lastEvent(served)).toMatchObject({ kind: "undo", undoes: sent["id"] });
  await expect(waiting).toHaveText("1");
  await expect(cross).toHaveCount(0);
});

test("Space and Enter on a reply's reaction press it", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const { root, reply } = await questionThread(served);
  await openPage(page, served.url);
  const { trigger, palette } = messageIn(await openPanelThread(page, root), reply);
  const choices = palette.locator("> .lf-react");
  await trigger.click();
  await expect(palette).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(choices.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(choices.nth(1)).toBeFocused();
  await sending(page, "the reaction Space pressed", () => page.keyboard.press(" "));
  expect(await lastEvent(served)).toMatchObject({
    kind: "reply",
    parent: reply,
    emoji: "❌",
  });
  await expect(palette).toHaveCount(0);

  await trigger.click();
  await expect(palette).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(choices.nth(0)).toBeFocused();
  await sending(page, "the reaction Enter pressed", () => page.keyboard.press("Enter"));
  expect(await lastEvent(served)).toMatchObject({
    kind: "reply",
    parent: reply,
    emoji: "👍",
  });
  await expect(palette).toHaveCount(0);

  // A printed key the list doesn't take — and Space or Enter with none chosen — puts it away.
  const logged = (await served.readEvents()).length;
  for (const key of ["q", " ", "Enter"]) {
    await trigger.click();
    await expect(palette).toBeFocused();
    await page.keyboard.press(key);
    await expect(palette).toHaveCount(0);
  }
  await roundTrip(page);
  expect(await served.readEvents()).toHaveLength(logged);
});

test("a reply's reactions keep their keys in a covering thread view", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const { root, reply } = await questionThread(served);
  await openPage(page, served.url);
  await resized(page, 390, 844);
  const { trigger, palette } = messageIn(await openPanelThread(page, root), reply);
  await trigger.click();
  const choices = palette.locator("> .lf-react");
  await expect(palette).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(choices.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(choices.nth(1)).toBeFocused();
  await expect(palette).toHaveCount(1);
  await page.keyboard.press("ArrowLeft");
  await expect(choices.nth(0)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test(
  "a reaction aimed at in a card is the one sent as a long answer arrives",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE);
    const { root, reply } = await questionThread(served);
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const card = await openMarginCard(page, root, "how-cap");
    await cardAtRest(page);
    const { trigger, palette } = messageIn(card, reply);
    await trigger.click();
    const aimed = button(palette, "🔎");
    const { x, y, width, height } = await boxOf(aimed);
    await page.mouse.move(x + width / 2 - 4, y + height / 2);

    const answer = (await appendAgentReply(served, root, LONG_ANSWER)).id;
    await told(page);
    await rendered(page);
    await sending(page, "the reaction", async () => {
      await page.mouse.down();
      await page.mouse.up();
    });
    expect((await withoutReads(served)).at(-1)?.emoji).toBe("🔎");
    await expect(byEvent(card, answer)).toBeVisible();
  },
);

test(
  "a control pressed in a card takes the press as a long answer arrives",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE);
    const { root, reply } = await questionThread(served);
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const card = await openMarginCard(page, root, "how-cap");
    await cardAtRest(page);
    const { message, trigger, palette } = messageIn(card, reply);
    await message.hover();
    const { x, y, width, height } = await boxOf(trigger);
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    const answer = (await appendAgentReply(served, root, LONG_ANSWER)).id;
    await told(page);
    await rendered(page);
    await page.mouse.up();
    await expect(palette).toHaveCount(1);

    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    await expect(byEvent(card, answer)).toBeVisible();
  },
);

test("a reaction in a remotely resolved thread lands and shows the resolve", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const { root, reply } = await questionThread(served);
  await openPage(page, served.url);
  const view = await openPanelThread(page, root);
  const { strip, trigger, palette } = messageIn(view, reply);
  await trigger.click();
  await expect(palette).toHaveCount(1);

  await served.run(["thread", "resolve", served.pageDir, root]);
  await told(page);
  const news = page.locator(PANEL_NEWS);
  await expect(news).toHaveText("1 new");
  await expectPreviewWords(news, "Resolved");
  await expect(palette).toHaveCount(1);
  const before = (await withoutReads(served)).length;
  await sending(page, "the reaction on the resolved thread", () =>
    page.keyboard.press("1"),
  );
  await expect(page.locator(".lf-react-strip .lf-react-palette")).toHaveCount(0);
  await expect(view).toBeVisible();
  const thread = view.locator(".lf-page-thread");
  await expect(thread).toHaveAttribute("data-lf-resolved", "");
  await expect(strip.locator('.lf-react[aria-pressed="true"]')).toHaveCount(1);
  await page.keyboard.press("1");
  await rendered(page);
  await roundTrip(page);
  const events = await withoutReads(served);
  expect(events).toHaveLength(before + 1);
  expect(events.at(-1)).toMatchObject({
    kind: "reply",
    parent: reply,
    emoji: expect.any(String),
  });
  await told(page);
  await expect(thread).toHaveAttribute("data-lf-resolved", "");
  await expectOpenThreads(page, 0);
});

test("reacting on a resolved thread keeps it resolved", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const { root, reply } = await questionThread(served);
  const liked = await served.appendEvent({
    kind: "reply",
    author: "user",
    parent: reply,
    revision: 1,
    emoji: "👍",
  });
  await served.run(["thread", "resolve", served.pageDir, root]);
  await openPage(page, served.url);
  const view = await openPanelThread(page, root);
  const { strip, trigger, palette } = messageIn(view, reply);
  const expectStillResolved = async () => {
    await expect(view.locator(".lf-page-thread")).toHaveAttribute(
      "data-lf-resolved",
      "",
    );
    await expectOpenThreads(page, 0);
  };
  await expectStillResolved();
  await expect(trigger).toHaveCount(1);
  const thumb = reactionOn(strip, "👍");
  await expect(thumb).toBeVisible();
  await expect(thumb).toHaveAttribute("aria-pressed", "true");
  await sending(page, "taking back the earlier reaction", () => thumb.click());
  expect((await withoutReads(served)).at(-1)).toMatchObject({
    kind: "undo",
    undoes: liked.id,
  });
  await expect(thumb).toHaveCount(0);
  await expectStillResolved();

  await trigger.click();
  await expect(palette).toHaveCount(1);
  await sending(page, "adding a reaction", () => thumb.click());
  const added = (await withoutReads(served)).at(-1)!;
  expect(added).toMatchObject({ kind: "reply", parent: reply, emoji: "👍" });
  await expect(thumb).toHaveAttribute("aria-pressed", "true");
  await expectStillResolved();

  await view.focus();
  await page.keyboard.press("e");
  await expect(palette).toHaveCount(1);
  await sending(page, "taking it back by keyboard", () => page.keyboard.press("1"));
  expect((await withoutReads(served)).at(-1)).toMatchObject({
    kind: "undo",
    undoes: added["id"],
  });
  await expect(thumb).toHaveCount(0);
  await expectStillResolved();
});

const QUESTIONED = "Which part — the case, or the answer?";
const REACTED = {
  kind: "comment",
  author: "user",
  revision: 1,
  emoji: "❌",
  anchor: { element: "merge-both", quote: "one document offline" },
} as const;

test("a reaction is a thread before any reply, and resolve is its floor", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const { id } = await served.appendEvent(REACTED);
  await openPage(page, served.url);
  expect((await painted(page, ["merge-both"])).washed).toContain("onedocumentoffline");
  await expectOpenThreads(page, 1);

  await served.run([
    "thread",
    "reply",
    served.pageDir,
    id,
    "--text",
    QUESTIONED,
    "--question",
  ]);
  await told(page);
  await expectOpenThreads(page, 1);
  const thread = await openPanelThread(page, id);
  await expect(thread.locator(".lf-react-said")).toHaveText("❌");
  await expect(thread).toContainText(QUESTIONED);

  await served.run(["thread", "resolve", served.pageDir, id]);
  await told(page);
  await expectOpenThreads(page, 0);
  expect(await page.evaluate(() => CSS.highlights.get("lf-mark")!.size)).toBe(0);
});

test("undo takes back a reaction the agent answered into its place", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const { id } = await served.appendEvent(REACTED);
  await appendAgentReply(served, id, QUESTIONED);
  await openPage(page, served.url);
  let thread = await openPanelThread(page, id);
  await thread.focus();
  await expect(byEvent(thread, id).locator(".lf-react-said")).toHaveText("❌");
  await undoOffered(page);

  // The press dims the reaction in its place before the log answers.
  await holdRoutes(page, "**/api/event", async (held) => {
    await page.keyboard.press("ControlOrMeta+z");
    await held;
    await expect(byEvent(thread, id)).toHaveAttribute("data-lf-withdrawing", "");
    await expect(byEvent(thread, id).locator(".lf-react-said")).toHaveText("❌");
    await expect(thread).toContainText(QUESTIONED);
  });
  await roundTrip(page);
  expect(await lastEvent(served)).toMatchObject({ kind: "undo", undoes: id });
  await expect(byEvent(thread, id).locator(".lf-msg-deleted")).toHaveText("Deleted");
  await expect(byEvent(thread, id)).not.toHaveAttribute("data-lf-withdrawing", "");

  await openPage(page, served.url);
  await expectOpenThreads(page, 1);
  thread = await openPanelThread(page, id);
  await expect(byEvent(thread, id).locator(".lf-msg-deleted")).toHaveText("Deleted");
  await expect(thread).toContainText(QUESTIONED);
  await painted(page, ["merge-both"]);
});
