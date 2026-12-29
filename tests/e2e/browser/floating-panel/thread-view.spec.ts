/** Thread views inside the floating panel: sending, replying, resolving, notices,
 *  reactions, rewrites, unread navigation, summary folds, quotes, and card parity. */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  boxOf,
  openThreads,
  pressKeys,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { ringsDrawn } from "../../harness/rings.ts";
import { LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import {
  expectNear,
  holdMatching,
  rendered,
  roundTrip,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { fieldPress } from "../drafts/helpers.ts";
import { pageAtRest } from "../navigation/helpers.ts";
import { expectPreviewWords } from "../startup/helpers.ts";
import { summarizeThread } from "../threads/support.ts";
import {
  accessibleTree,
  type AxNode,
  expectPlaceholder,
  expectSays,
  expectValue,
  field,
  floating,
  fromBody,
  headOf,
  inField,
  lead,
  leafBtn,
  LOCAL_WIDGET_FILES,
  opening,
  PAGE_ANNOTATED,
  panel,
  pressAndHead,
  pressOn,
  readSeats,
  renderFloatingPanel,
  settled,
  showResolved,
  threadsInPanel,
  viewOf,
  waitTwoFrames,
  widgetPreparation,
  withHeadHeld,
} from "./helpers.ts";

const UNREAD_CLASS = /(^|\s)lf-unread(\s|$)/;
const flattenAx = (node: AxNode): AxNode[] => [
  node,
  ...node.children.flatMap(flattenAx),
];
const settleBtn = (page: Page) =>
  page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)");
async function openThreadRow(page: Page, hasText?: string) {
  await openThreads(page);
  const rows = viewOf(page, "threads").locator(".lf-fp-thread");
  await (hasText ? rows.filter({ hasText }) : rows.first()).click();
}
async function expectResolved(page: Page, yes: boolean) {
  for (const sel of [".lf-fp-opened", ".lf-fp-messages > .lf-page-thread"]) {
    if (yes) await expect(page.locator(sel)).toHaveAttribute("data-lf-resolved", "");
    else await expect(page.locator(sel)).not.toHaveAttribute("data-lf-resolved", "");
  }
}

test("one field starts a thread, replies, resolves, leaves on Escape, and preserves notices", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await floating(page, served.url);
  const thread = viewOf(page, "thread");

  await test.step("start a thread, reply, resolve, and undo", async () => {
    await writeField(field(page), "Could the rollback cover the weekend?");
    await sending(page, "the page comment", () =>
      pressKeys(page, "ControlOrMeta+Enter"),
    );
    const comment = (await served.readEvents()).at(-1)!;
    expect([comment.kind, comment["text"]]).toEqual([
      "comment",
      "Could the rollback cover the weekend?",
    ]);
    await expect(thread).toContainText("Could the rollback cover the weekend?");
    await expect(thread).toBeFocused();
    await expect(field(page)).toHaveAttribute("name", "reply");
    await expectPlaceholder(page, /^Reply… c/);
    await pressKeys(page, "c");
    await expect(field(page)).toBeFocused();
    await expectPlaceholder(page, /^Reply… ⏎/);

    await writeField(field(page), "And the mobile cohort too.");
    await sending(page, "the reply", () => pressKeys(page, "ControlOrMeta+Enter"));
    const reply = (await served.readEvents()).at(-1)!;
    expect([reply.kind, reply["parent"]]).toEqual(["reply", comment["id"]]);
    await page.waitForFunction(() => {
      const view = document.querySelector('.lf-fp-view[data-lf-route="thread"]');
      const sent = [...(view?.querySelectorAll(".lf-msg") ?? [])].find((m) =>
        m.textContent?.includes("And the mobile cohort too."),
      );
      if (!view || !sent) return false;
      const [v, r] = [view.getBoundingClientRect(), sent.getBoundingClientRect()];
      return r.top >= v.top - 1 && r.bottom <= v.bottom + 1;
    });
    await expect(inField(page, ".lf-compose-submit")).toBeHidden();
    await expect(headOf(page, ".lf-fp-close")).toBeVisible();

    const settle = settleBtn(page);
    await sending(page, "the resolve", () => settle.click());
    expect((await served.readEvents()).at(-1)!.kind).toBe("resolve");
    await expect(viewOf(page, "threads")).toBeVisible();
    await undo(page);
    expect((await served.readEvents()).at(-1)!.kind).toBe("undo");
    await expect(thread).toBeFocused();
    await expect(thread).toHaveAttribute("data-lf-thread", String(comment["id"]));
    await expect(settle).toHaveAccessibleName("Resolve thread");
  });

  await test.step("notice over thread field ends in Reply and its key", async () => {
    const fresh = await serve(LONG_PAGE);
    await appendComment(fresh, "Is the window long enough?");
    await floating(page, fresh.url);
    await fromBody(page, "t");
    await expect(thread).toBeVisible();
    await thread.focus();
    const ph = inField(page, ".lf-compose-placeholder");
    await expect(ph.locator(".lf-compose-placeholder-words")).toHaveText("");
    await expect(ph.locator(".lf-compose-placeholder-enters")).toHaveText("Reply…");
    await pressKeys(page, "n");
    await expect(ph.locator(".lf-compose-placeholder-words")).toHaveText(
      "No search to repeat",
    );
    await expect(ph.locator(".lf-compose-placeholder-enters")).toHaveText("Reply…");
    await expect(ph.locator(".lf-key-badge")).toHaveText("c");
  });

  await test.step("Escape leaves the reply field before putting the view away", async () => {
    await field(page).click();
    await page.keyboard.type("Make it the weekend.");
    await pressKeys(page, "Escape");
    await expect(thread).toBeVisible();
    await expect(thread).toBeFocused();
    await expect(field(page)).toHaveAttribute("name", "reply");
    await expectValue(page, "Make it the weekend.");

    const expectReplying = async () => {
      await expect(field(page)).toBeFocused();
      await expect(field(page)).toHaveAttribute("name", "reply");
      await expectValue(page, "Make it the weekend.");
      await expect(thread).toBeVisible();
    };
    for (const key of ["Enter", "c"]) {
      await pressKeys(page, key);
      await expectReplying();
      await pressKeys(page, "Escape");
      await expect(thread).toBeFocused();
    }
    await thread.locator(".lf-msg").first().focus();
    await pressKeys(page, "c");
    await expectReplying();

    await sending(page, "the resolve from a message", async () => {
      await thread.locator(".lf-msg-text").first().click();
      await pressKeys(page, "r");
    });
    await (await showResolved(page)).first().click();
    const settle = page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)");
    await expect(settle).toHaveAccessibleName("Reopen");
    await thread.focus();
    await pressKeys(page, "Enter");
    await expectReplying();
    await expect(settle).toHaveAccessibleName("Reopen");

    await pressKeys(page, "Escape");
    await expect(thread).toBeFocused();
    await pressKeys(page, "Escape");
    await expect(page.locator(".lf-fp-view")).toHaveCount(0);
    expect(
      await panel(page).evaluate((el) => !el.contains(document.activeElement)),
    ).toBe(true);
  });
});

test("thread walk, Go-to doors, and reaction chips in the panel view", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const first = await appendComment(served, "Is the window long enough?");
  await appendComment(served, "Should the rollout pause on Fridays?");
  await appendAgentReply(served, first, "Forty-eight hours covers the first cohort.");
  await floating(page, served.url);
  const view = page.locator(".lf-fp-view");
  const thread = viewOf(page, "thread");

  await test.step("g T and g Q open and close panel views", async () => {
    await fromBody(page);
    for (const [key, route] of [
      ["Shift+T", "threads"],
      ["Shift+Q", "work-list"],
    ] as const) {
      await pressKeys(page, "g", key);
      await expect(view).toHaveAttribute("data-lf-route", route);
      await pressKeys(page, "g", key);
      await expect(view).toHaveCount(0);
    }
  });

  await test.step("t and T walk panel threads keeping focus on the view", async () => {
    await fromBody(page, "t");
    await expect(opening(page)).toHaveText("Is the window long enough?");
    await expect(thread).toBeFocused();
    await pressKeys(page, "t");
    await expect(opening(page)).toHaveText("Should the rollout pause on Fridays?");
    await expect(thread).toBeFocused();
    await pressKeys(page, "Shift+T");
    await expect(opening(page)).toHaveText("Is the window long enough?");
    await expect(thread).toBeFocused();
  });

  await test.step("reaction stands as its chip alone before and after round-trip", async () => {
    const reply = thread.locator(".lf-msg[data-lf-author=agent]");
    await reply.click();
    await pressKeys(page, "e");
    const hold = await holdMatching(page, () => true, "**/api/event");
    try {
      await pressKeys(page, "1");
      const route = await hold.next();
      await expect(reply.locator(".lf-react[aria-pressed=true]")).toHaveCount(1);
      await expect(thread.locator(".lf-msg")).toHaveCount(2);
      await route.continue();
    } finally {
      await hold.release();
    }
    await roundTrip(page);
    expect((await served.readEvents()).at(-1)!["emoji"]).toBeTruthy();
    await expect(reply.locator(".lf-react[aria-pressed=true]")).toHaveCount(1);
    await expect(thread.locator(".lf-msg")).toHaveCount(2);
  });
});

test("resolving a thread from Threads moves on to the next with accurate notices", async ({
  browserName,
  serve,
  watchedBrowser,
}) => {
  const page = await watchedBrowser.newPage({ nativeFrames: true });
  const served = await serve(LONG_PAGE);
  for (const text of [
    "Is the window long enough?",
    "Should the mobile cohort wait?",
    "Who watches the weekend?",
  ]) {
    await appendComment(served, text);
  }
  await floating(page, served.url);
  await openThreadRow(page);

  const thread = viewOf(page, "thread");
  await expect(thread).toBeVisible();
  const first = await opening(page).innerText();
  await thread.focus();
  await sending(page, "the first resolve", () => pressKeys(page, "r"));
  await expect(opening(page)).not.toHaveText(first);
  await expect(thread).toBeVisible();
  await expect(thread).toBeFocused();
  await expectSays(page, "notice");

  const words = inField(page, ".lf-compose-placeholder-words");
  const nextPress = fieldPress(page);
  await expect(words).toHaveText(`Resolved “${first}”`);
  await expect(nextPress.locator(".lf-compose-press-word")).toHaveText("Next thread");
  await expect(nextPress.locator("kbd")).toHaveText("t");

  if (browserName === "chromium") {
    const nodes = flattenAx(await accessibleTree(field(page)));
    const textboxes = nodes.filter((n) => n.role === "textbox");
    expect(textboxes).toHaveLength(1);
    expect(textboxes[0]!.value.trim()).toBe("");
    expect(flattenAx(textboxes[0]!).some((n) => n.role === "button")).toBe(false);
    const buttons = nodes.filter((n) => n.role === "button");
    // The walk its row began, by its pips, then the walk's next press.
    expect(buttons.map(({ name }) => name)).toEqual([
      expect.stringMatching(/^1 of 2 /),
      expect.stringMatching(/^2 of 2 /),
      expect.stringMatching(/^Next thread/),
    ]);
  }

  const second = await opening(page).innerText();
  await undo(page);
  expect((await served.readEvents()).at(-1)!.kind).toBe("undo");
  await expect(opening(page)).toHaveText(first);
  await expect(thread).toBeFocused();

  await sending(page, "the second resolve", () => pressKeys(page, "r"));
  expect((await served.readEvents()).filter((e) => e.kind === "resolve")).toHaveLength(
    2,
  );
  await expect(opening(page)).toHaveText(second);

  await sending(page, "the third resolve", () => pressKeys(page, "r"));
  await expect(opening(page)).not.toHaveText(second);
  await expect(words).toHaveText(`Resolved “${second}”`);
  await expect(nextPress).toHaveCount(0);
  // With no next step to offer, the words give the reply its place back in their time.
  await page.clock.runFor(await renderFloatingPanel.call("noticeMs", page));
  await expectSays(page, "turn");

  await sending(page, "the last resolve", () => pressKeys(page, "r"));
  const threads = viewOf(page, "threads");
  await expect(threads).toBeVisible();
  await expect(words).toHaveText("All threads resolved");
  await expect(threads).toBeFocused();
  expect(await ringsDrawn(page)).toEqual([]);
  await expect(nextPress.locator(".lf-compose-press-word")).toHaveText("Undo");
  await expect(nextPress.locator("kbd")).toHaveText(/^(⌘z|Ctrl\+z)$/);
  await pressKeys(page, "Escape");
  await expect(page.locator(".lf-fp-view")).toHaveCount(0);
  await expect(leafBtn(page)).not.toBeFocused();
});

test("a resolve notice stands for that resolve alone and withdraws on refusal", async ({
  page,
  serve,
}) => {
  await test.step("sole open thread: refusal clears notice, pickup keeps Undo, later reopen ends the notice", async () => {
    const served = await serve(LONG_PAGE);
    const [first, second, third] = [
      "Is the window long enough?",
      "Should the mobile cohort wait?",
      "Who signs off the rollout?",
    ] as const;
    const roots = {
      [first]: await appendComment(served, first),
      [second]: await appendComment(served, second),
      [third]: await appendComment(served, third),
    };
    for (const other of [second, third]) {
      await served.appendEvent({
        kind: "resolve",
        author: "user",
        thread: roots[other]!,
      });
    }
    await floating(page, served.url);
    await openThreadRow(page);

    const thread = viewOf(page, "thread");
    await expect(thread).toBeVisible();
    await expect(headOf(page, ".lf-fp-title")).toHaveText("Untitled");
    await expect(opening(page)).toHaveText(first);
    const said = inField(page, ".lf-compose-placeholder-words");
    const undoBtn = fieldPress(page);

    const hold = await holdMatching(
      page,
      (req) => (req.postDataJSON() as { kind?: string } | null)?.kind === "resolve",
    );
    try {
      await thread.focus();
      await pressKeys(page, "r");
      const route = await hold.next();
      // Undo is offered in the press while the Resolve is still in flight (#11848),
      // and clears if the server refuses it.
      await expect(said).toHaveText("All threads resolved");
      await expect(undoBtn).toContainText("Undo");
      await pageAtRest(page);
      await route.fulfill({ json: { ok: false, final: true, error: "Please retry." } });
    } finally {
      await hold.release();
    }
    await expect(opening(page)).toHaveText(first);
    await expect(undoBtn).toHaveCount(0);
    await rendered(page);

    await thread.focus();
    await sending(page, "the resolve", () => pressKeys(page, "r"));
    await expect(viewOf(page, "threads")).toBeVisible();
    await expect(said).toHaveText("All threads resolved");
    await expect(undoBtn).toContainText("Undo");

    const resolved = (await served.readEvents()).find(
      (e) => e.kind === "resolve" && e["thread"] === roots[first],
    )!;
    await served.appendEvent({
      kind: "pickup",
      author: "page",
      events: [resolved["id"]],
      phase: "opened",
      session: "s1",
      turn: "t1",
    });
    await told(page);
    await expect(undoBtn).toContainText("Undo");

    await served.appendEvent({
      kind: "reopen",
      author: "user",
      thread: roots[second]!,
    });
    await told(page);
    await expect(undoBtn).toHaveCount(0);
    await expect(said).not.toHaveText("All threads resolved");
  });

  await test.step("refused resolve with sibling threads takes Next thread away under pointer", async () => {
    const served = await serve(LONG_PAGE);
    for (const text of [
      "Is the window long enough?",
      "Who watches the weekend?",
      "Should the mobile cohort wait?",
    ]) {
      await appendAgentReply(served, await appendComment(served, text), "Noted.");
    }
    await floating(page, served.url);
    await openThreadRow(page, "Is the window long enough?");
    const nextThread = inField(page, ".lf-compose-press").filter({
      hasText: "Next thread",
    });
    const hold = await holdMatching(
      page,
      (req) => (req.postDataJSON() as { kind?: string } | null)?.kind === "resolve",
    );
    try {
      await headOf(page, ".lf-resolve").click();
      const route = await hold.next();
      await expect(nextThread).toHaveCount(1);
      await route.fulfill({ json: { ok: false, final: true, error: "Please retry." } });
    } finally {
      await hold.release();
    }
    await expectPlaceholder(page, /Please retry/);
    await expect(nextThread).toHaveCount(0);
  });
});

test("resolve opens the next thread as tall as it holds", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  for (const text of [
    "Is the window long enough?",
    `${"Should the mobile cohort wait? ".repeat(12)}\n\nThe last release took a week to reach it, and the one before took two.`,
    "Who watches the weekend?",
  ]) {
    await appendAgentReply(served, await appendComment(served, text), "Noted.");
  }
  await floating(page, served.url);
  await openThreadRow(page, "Is the window long enough?");
  await expect(headOf(page, ".lf-fp-title")).toHaveText("Untitled");
  await expect(opening(page)).toHaveText("Is the window long enough?");

  const thread = viewOf(page, "thread");
  const fits = () => thread.evaluate((v) => v.scrollHeight - v.clientHeight < 1);
  await settled(page);
  const short = (await boxOf(thread)).height;

  await sending(page, "the resolve", () => headOf(page, ".lf-resolve").click());
  await expect(opening(page)).toContainText("Should the mobile cohort wait?");
  await settled(page);
  expect(await fits()).toBe(true);
  expect((await boxOf(thread)).height).toBeGreaterThan(short);
  await expect(thread).toBeFocused();

  await sending(page, "the second resolve", () => pressKeys(page, "r"));
  await expect(opening(page)).toHaveText("Who watches the weekend?");
  await settled(page);
  expect(await fits()).toBe(true);
  expect((await boxOf(thread)).height).toBe(short);
});

test("the field is the thread reply box, ArrowUp rewrites, and dragging the head keeps the caret", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "Is the window long enough?");
  await appendAgentReply(served, root, "Forty-eight hours covers the first cohort.");
  await appendUserReply(served, root, "What about the second cohort?");
  await floating(page, served.url);
  await openThreads(page);
  await page.locator(".lf-fp-thread").click();
  const thread = viewOf(page, "thread");
  await expect(thread).toBeVisible();

  await test.step("dragging on the panel head keeps the caret in the reply", async () => {
    const reply = page.locator('.lf-fp-field leaf-text[name="reply"]');
    await expect(reply).toBeFocused();
    await page.keyboard.type("Make it");
    const head = await boxOf(page.locator(".lf-fp-head"));
    await page.mouse.move(head.x + head.width / 2, head.y + 3);
    await page.mouse.down();
    await page.mouse.move(head.x + head.width / 2 - 60, head.y + 6, { steps: 4 });
    await page.mouse.up();
    await expect(reply).toBeFocused();
    await page.keyboard.type(" longer");
    await expect(reply).toHaveJSProperty("value", "Make it longer");
    await writeField(reply, "");
  });

  await test.step("dblclick and ArrowUp open message rewrites and resolve resets field", async () => {
    const rewrite = thread.locator(".lf-msg-editor leaf-text");
    const second = thread.locator(".lf-msg", {
      hasText: "What about the second cohort?",
    });
    await second.locator(".lf-msg-body").dblclick();
    await expect(rewrite).toBeFocused();
    await pressKeys(page, "Escape");
    await expect(rewrite).toHaveCount(0);
    await expect(second.locator(".lf-msg-edit")).toBeFocused();

    await field(page).focus();
    await pressKeys(page, "ArrowUp");
    await expect(rewrite).toBeFocused();
    await expect(rewrite).toHaveJSProperty("value", "What about the second cohort?");
    await pressKeys(page, "Home", "ArrowUp");
    await expect(rewrite).toBeFocused();
    await expect(rewrite).toHaveJSProperty("value", "Is the window long enough?");
    await pressKeys(page, "Escape");
    await expect(rewrite).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveAttribute("name", "reply");

    await pressKeys(page, "ArrowUp", "End");
    await page.keyboard.type(" And the third?");
    await sending(page, "the rewrite", () => pressKeys(page, "Enter"));
    const edit = (await served.readEvents()).at(-1)!;
    expect([edit.kind, edit["text"]]).toEqual([
      "edit",
      "What about the second cohort? And the third?",
    ]);
    await expect(thread).toBeFocused();

    await settleBtn(page).focus();
    await sending(page, "the resolve", () => pressKeys(page, "Enter"));
    await expect(viewOf(page, "threads")).toBeVisible();
    await expect(field(page)).toHaveAttribute("name", "comment");
  });
});

test("clicking into the field moves no open thread controls and views fit their messages", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 12 });
  const longRoot = await appendComment(served, "Walk me through the whole rollout.");
  for (let step = 0; step < 8; step += 1) {
    await appendAgentReply(
      served,
      longRoot,
      `Step ${step}. ${"The cohort widens once the alarms hold. ".repeat(4)}`,
    );
  }
  await floating(page, served.url);

  const readThreadFit = () =>
    page.evaluate(() => {
      const view = document.querySelector('.lf-fp-view[data-lf-route="thread"]')!;
      const box = view.getBoundingClientRect();
      return {
        height: box.height,
        scrolls: view.scrollHeight > view.clientHeight + 1,
        below:
          box.bottom -
          [...view.querySelectorAll(".lf-msg")].at(-1)!.getBoundingClientRect().bottom,
        gap: Number.parseFloat(getComputedStyle(view).getPropertyValue("--lf-msg-gap")),
        panel: document.querySelector(".lf-fp-card")!.getBoundingClientRect().top,
        window: window.innerHeight,
      };
    });

  /** Expect the last of `parts` just above the padding at a view's end, and no words of
   *  the panel's own over the view. */
  const expectClearFoot = async (view: Locator, parts: string) => {
    const below = await view.evaluate((v, sel) => {
      v.scrollTop = v.scrollHeight;
      const last = [...v.querySelectorAll(sel)].at(-1)!;
      return (
        v.getBoundingClientRect().bottom -
        last.getBoundingClientRect().bottom -
        Number.parseFloat(getComputedStyle(v).paddingBottom)
      );
    }, parts);
    expect(below).toBeGreaterThanOrEqual(0);
    expect(below).toBeLessThan(10);
    await expect(page.locator(".lf-fp-peek").filter({ visible: true })).toHaveCount(0);
  };

  await test.step("short bare comment fits one message tall", async () => {
    await writeField(field(page), "Could the rollback cover the weekend?");
    await sending(page, "the page comment", () =>
      pressKeys(page, "ControlOrMeta+Enter"),
    );
    await expect(viewOf(page, "thread").locator(".lf-msg")).toHaveCount(1);
    await settled(page);
    const short = await readThreadFit();
    expect(short.scrolls).toBe(false);
    expect(short.below - short.gap / 2).toBeLessThan(10);
    await pressKeys(page, "Escape");
  });

  await test.step("no band sits between view, controls, and row; typing moves nothing", async () => {
    await openThreads(page);
    const threads = viewOf(page, "threads");
    await expect(threads).toBeVisible();
    await settled(page);
    const [stands, controls, row] = await Promise.all([
      boxOf(threads),
      boxOf(page.locator(".lf-fp-controls")),
      boxOf(page.locator(".lf-fp-row")),
    ]);
    expectNear(controls.y - (stands.y + stands.height), 0, 0.5);
    expectNear(row.y - (controls.y + controls.height), 0, 0.5);
    await expectClearFoot(threads, ".lf-fp-thread");

    await threads.locator(".lf-fp-thread", { hasText: "Walk me through" }).click();
    const view = viewOf(page, "thread");
    await expect(view.locator(".lf-msg")).toHaveCount(9);
    await settled(page);
    const longFit = await readThreadFit();
    expect(longFit.height).toBeGreaterThan(600);
    expect(longFit.panel).toBeGreaterThanOrEqual(longFit.window * 0.1);

    const [viewBox, close] = [
      await boxOf(view),
      await boxOf(page.locator(".lf-fp-close")),
    ];
    await field(page).click();
    await settled(page);
    expect(await boxOf(page.locator(".lf-fp-close"))).toEqual(close);

    await page.keyboard.type("Could");
    const sendBtn = page.locator(".lf-fp-field .lf-compose-submit");
    await expect(sendBtn).toBeVisible();
    await sendBtn.hover();
    await expect(page.locator(".lf-preview")).toBeVisible();
    await expect(page.locator(".lf-preview .lf-preview-word")).toHaveText("Send");
    const [sendKey, lineKey] = await renderFloatingPanel.call("spelled", page, [
      "Enter",
      "Shift+Enter",
    ]);
    await expect(page.locator(".lf-preview kbd")).toHaveText([sendKey!, lineKey!]);
    await expect(page.locator(".lf-preview .lf-preview-detail")).toHaveText(
      `New line ${lineKey}`,
    );
    await settled(page);
    expect(await boxOf(page.locator(".lf-fp-close"))).toEqual(close);
    expect(await boxOf(view)).toEqual(viewBox);
    await expectClearFoot(view, ".lf-msg");
  });
});

test("an answer the user waits for grows the view upward, its head rising with it", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(
    served,
    `Walk me through the whole rollout: ${"which cohorts go first, and what holds the next wave back. ".repeat(3)}`,
  );
  await floating(page, served.url);
  await fromBody(page, "t");
  const view = viewOf(page, "thread");
  const messages = view.locator(".lf-msg");
  await expect(messages).toHaveCount(1);
  await settled(page);
  const read = async () => ({
    view: await boxOf(view),
    field: await boxOf(field(page)),
    seats: await readSeats(page),
  });
  const stood = await read();
  await appendAgentReply(
    served,
    root,
    `Internal first. ${"The second wave waits for the alarms to hold. ".repeat(3)}`,
  );
  await told(page);
  await expect(messages).toHaveCount(2);
  await settled(page);
  const grown = await read();
  const rise = stood.view.y - grown.view.y;
  expect(rise).toBeGreaterThan(40);
  expect(grown.view.y + grown.view.height).toBe(stood.view.y + stood.view.height);
  expect(grown.field).toEqual(stood.field);
  for (const name of ["name", "back", "on", "settle", "close"] as const) {
    const [was, now] = [stood.seats[name], grown.seats[name]];
    expect(now?.length, name).toBe(was?.length);
    was?.forEach((at, i) => expectNear(now![i]!, i % 2 ? at - rise : at, 0.5, name));
  }
  const turn = await boxOf(messages.first());
  expect(turn.y).toBeGreaterThanOrEqual(grown.view.y);
  expect(turn.y + turn.height).toBeLessThanOrEqual(grown.view.y + grown.view.height);
  await expect(view.locator(".lf-new-reply")).toHaveCount(0);
});

test("an answer past a full view waits behind New reply, with the user's turn whole above it", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "Would the rollout cover the weekend?");
  await appendAgentReply(
    served,
    root,
    `It would. ${"Someone stays on call through Sunday, and Monday too. ".repeat(40)}`,
  );
  await floating(page, served.url);
  await fromBody(page, "t");
  const view = viewOf(page, "thread");
  const [messages, newReply] = [view.locator(".lf-msg"), view.locator(".lf-new-reply")];
  await expect(messages).toHaveCount(2);
  await writeField(field(page), "And the holiday?");
  await sending(page, "the reply", () => pressKeys(page, "ControlOrMeta+Enter"));
  await expect(messages).toHaveCount(3);
  await settled(page);
  // Pressing in the thread since they sent leaves the answer below the fold.
  await messages.last().locator(".lf-msg-body").click();
  const answered = async (words: string, count: number) => {
    await appendAgentReply(served, root, words);
    await told(page);
    await expect(messages).toHaveCount(count);
    await expect(newReply).toHaveText("New reply");
    await settled(page);
  };
  await answered(
    `That too. ${"The same person stays on call through the holiday. ".repeat(80)}`,
    4,
  );
  await expect(page.locator(".lf-fp-peek").filter({ visible: true })).toHaveCount(0);
  const [shown, turn, ground] = [
    await boxOf(view),
    await boxOf(messages.nth(2)),
    await boxOf(view.locator(".lf-awaited")),
  ];
  expect(turn.y).toBeGreaterThanOrEqual(shown.y);
  expect(turn.y + turn.height).toBeLessThanOrEqual(ground.y);
  // The press's ground reaches the view's foot, so nothing scrolls by under it.
  expectNear(ground.y + ground.height, shown.y + shown.height, 0.5);

  await newReply.click();
  await expect(newReply).toHaveCount(0);
  await settled(page);
  const start = await boxOf(messages.last());
  expect(start.y).toBeGreaterThanOrEqual(shown.y);
  expect(start.y).toBeLessThan(shown.y + shown.height - 40);

  // A reply after the agent's own turn joins below without moving what is in sight.
  await answered("One more thing: the alarms page the on-call too.", 5);
  expect(await boxOf(messages.nth(3))).toEqual(start);
  await expect(headOf(page, ".lf-thread-news").filter({ visible: true })).toHaveCount(
    0,
  );
});

test("a long reply takes its room from the thread's top", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "Which job comes first?");
  await appendAgentReply(served, root, "The mounts come first. ".repeat(120));
  await floating(page, served.url);
  await fromBody(page, "t");
  const view = viewOf(page, "thread");
  await expect(view.locator(".lf-msg")).toHaveCount(2);
  await settled(page);
  await view.evaluate((v) => {
    v.scrollTop = v.scrollHeight;
  });
  await settled(page);
  const read = async () => {
    const [box, last] = [
      await boxOf(view),
      await boxOf(view.locator(".lf-msg").last()),
    ];
    return { height: box.height, below: box.y + box.height - (last.y + last.height) };
  };
  const stood = await read();
  await field(page).click();
  for (let line = 1; line <= 12; line += 1) {
    if (line > 1) await pressKeys(page, "Shift+Enter");
    await page.keyboard.type(`Line ${line}`);
    await settled(page);
    expectNear((await read()).below, stood.below, 1, `line ${line}`);
  }
  expect((await read()).height).toBeLessThan(stood.height - 60);
  await pressKeys(page, "ControlOrMeta+a", "Backspace");
  await settled(page);
  const back = await read();
  expect(back.height).toBe(stood.height);
  expectNear(back.below, stood.below, 1);
});

test("news in an open thread moves none of its controls", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE, { comments: 3 });
  const root = await appendComment(served, "About this bit.", {
    anchor: { element: "p3", quote: "Paragraph 3." },
  });
  await floating(page, served.baseUrl);
  await threadsInPanel.call("choose", page);
  await openThreadRow(page, "About this bit.");

  const title = headOf(page, ".lf-fp-title");
  await expect(title).toHaveText("Untitled");
  await settled(page);
  const untitled = await readSeats(page);
  const agent = async (event: Readonly<Record<string, unknown>>) => {
    await served.appendEvent({ author: "agent", agent: "Claude", ...event } as never);
    await told(page);
  };

  let seats: Awaited<ReturnType<typeof readSeats>> | null = null;
  for (const name of [
    "Whether the third paragraph's filler should stay in the published draft",
    "Filler",
  ]) {
    await agent({ kind: "thread_title", thread: root, title: name });
    await expect(title).toHaveText(name);
    await settled(page);
    const now = await readSeats(page);
    expect({ ...now, name: null }).toEqual({ ...untitled, name: null });
    seats ??= now;
    expect(Object.values(seats).every(Boolean)).toBe(true);
    expect(now).toEqual(seats);
  }

  await served.publish(
    2,
    LONG_PAGE.replace("<p id='p3'>Paragraph 3.", "<p id='other'>Another."),
    "2",
  );
  await waitForRevision(page, 2);
  await expect(headOf(page, ".lf-fp-work-page")).toHaveCount(0);
  await settled(page);
  const after = await readSeats(page);
  expect(after.on).toBeNull();
  expect({ ...after, on: null }).toEqual({ ...seats!, on: null });
  seats = after;

  await field(page).focus();
  const words = inField(page, ".lf-compose-placeholder-words");
  await expect(words).toHaveText("Reply…");
  await agent({ kind: "resolve", thread: root });
  const notice = headOf(page, ".lf-thread-news");
  await expectPreviewWords(notice, "Resolved");
  await expect(headOf(page, ".lf-resolve")).toBeVisible();
  await expect(words).toHaveText("Reply…");
  await viewOf(page, "thread").focus();
  await expect(lead(page)).not.toContainText("Resolved");
  await expectResolved(page, false);
  await expect(inField(page, ".lf-compose-placeholder-enters")).toHaveText("Reply…");
  await expect(notice).toBeVisible();
  await settled(page);
  expect(await readSeats(page)).toEqual(seats);

  await notice.click();
  await expect(headOf(page, ".lf-reopen")).toBeVisible();
  await expectResolved(page, true);
  await expect(panel(page)).not.toHaveAttribute("data-lf-resolved", "");
  await expect(lead(page)).toContainText(/Resolved by \w+/);
  const reopenPress = fieldPress(page);
  await expect(reopenPress.locator(".lf-compose-press-word")).toHaveText("Reopen");
  await expect(reopenPress.locator("kbd")).toHaveText("R");
  await field(page).focus();
  await expect(words).toHaveText("Reply to reopen…");
  await settled(page);
  expect(await readSeats(page)).toEqual(seats);
  await viewOf(page, "thread").focus();
  await expect(reopenPress).toBeVisible();
  await sending(page, "reopening via the field's end press", () => reopenPress.click());
  await expect(headOf(page, ".lf-resolve")).toBeVisible();
  await expectResolved(page, false);
  await settled(page);
  expect(await readSeats(page)).toEqual(seats);
});

for (const pressBy of ["pointer", "key"] as const) {
  test(`held news reads whole among the thread controls (${pressBy})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(
      served,
      "Which jobs should start first once the export and the reconciler have both landed on the new cluster?",
      { author: "agent" },
    );
    await floating(page, served.url);
    await fromBody(page, "t");
    const view = viewOf(page, "thread");
    await expect(view.locator(".lf-msg")).toHaveCount(1);
    await writeField(field(page), "I think the export");
    await settled(page);

    const readHeld = () =>
      page.evaluate(() => {
        const v = document.querySelector('.lf-fp-view[data-lf-route="thread"]')!;
        const box = (n: Element | Range) => {
          const r = n.getBoundingClientRect();
          return [r.left, r.top, r.right, r.bottom];
        };
        const tr = document.createRange();
        tr.selectNodeContents(document.querySelector(".lf-fp-head .lf-fp-title")!);
        return {
          message: [...v.querySelectorAll(".lf-msg-head > *, .lf-msg-body")].map(box),
          title: box(tr),
        };
      });

    const [seats, reading] = [await readSeats(page), await readHeld()];
    await appendAgentReply(
      served,
      root,
      "The export job first, since the reports read it.",
    );
    await appendAgentReply(
      served,
      root,
      "Then the reconciler, once the export has landed.",
    );
    await told(page);
    const notice = headOf(page, ".lf-thread-news");
    await expect(notice).toHaveText("2 new");
    await expect(view.locator(".lf-msg")).toHaveCount(1);
    await settled(page);
    expect(await notice.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
    expect(await readSeats(page)).toEqual(seats);
    expect(await readHeld()).toEqual(reading);
    await expect(view.locator(".lf-msg-head .lf-thread-news")).toHaveCount(0);

    await withHeadHeld(page, ".lf-fp-head .lf-thread-news", async () => {
      await pressOn(page, ".lf-fp-head .lf-thread-news", pressBy);
      await expect(view.locator(".lf-msg")).toHaveCount(3);
      await expect(notice).toBeHidden();
    });
    expect(await readSeats(page)).toEqual(seats);
    expect(
      await view
        .locator(".lf-msg", { hasText: "The export job first" })
        .evaluate((msg) => {
          const [seen, box] = [
            msg.closest(".lf-fp-view")!.getBoundingClientRect(),
            msg.getBoundingClientRect(),
          ];
          return box.top < seen.bottom && box.bottom > seen.top;
        }),
    ).toBe(true);
    await expectValue(page, "I think the export");
  });
}

test("New reply leads to the reply once one follows work under way", async ({
  isolatedSession,
  leafHost,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "Which jobs are left?");
  await appendAgentReply(
    served,
    root,
    "The mounts, the bracket and the cable run. ".repeat(60),
  );
  const turn = (await appendUserReply(served, root, "Which job comes first?")).id;
  await floating(page, served.url);
  await fromBody(page, "t");
  const view = viewOf(page, "thread");
  await expect(view.locator(".lf-msg")).toHaveCount(3);
  await settled(page);

  const say = async (text: string, opts?: Readonly<Record<string, unknown>>) => {
    await leafHost.postReply(
      served.pageDir,
      { responds: turn },
      text,
      isolatedSession.env,
      opts,
    );
    await told(page);
  };
  const newReply = view.locator(".lf-new-reply");
  await say("Reading the jobs, the mounts and the frost dates. ".repeat(80), {
    ephemeral: true,
  });
  await expect(view.locator(".lf-thread-working")).toBeAttached();
  await settled(page);
  await expect(newReply).toHaveCount(0);

  await say(`The mounts come first. ${"They need the frost to lift. ".repeat(120)}`);
  await expect(newReply).toHaveText("New reply");
  await field(page).click();
  for (let i = 0; i < 8; i += 1) {
    await pressKeys(page, "Shift+Tab");
    if (await newReply.evaluate((el) => el.matches(":focus"))) break;
  }
  await expect(newReply).toBeFocused();
  await pressKeys(page, "Enter");
  await expect(newReply).toHaveCount(0);
  await expect(view).toBeFocused();
  await settled(page);
  const [shown, box] = [
    await boxOf(view.locator(".lf-msg", { hasText: "The mounts come first." })),
    await boxOf(view),
  ];
  expect(shown.y).toBeGreaterThanOrEqual(box.y);
  expect(shown.y).toBeLessThan(box.y + box.height - 40);
});

test("a thread view hides completed progress and uses Leaf sans font", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(
    served,
    "Can you check that the workshop fits the afternoon?",
  );
  for (const step of ["the total practice time", "the break and closing discussion"]) {
    await appendAgentReply(served, root, `Checking ${step}.`, { ephemeral: true });
  }
  await appendAgentReply(
    served,
    root,
    "The workshop fits, including a fifteen-minute break.",
    {
      responds: root,
    },
  );
  await appendUserReply(served, root, "Can the closing discussion run past five?");
  await appendAgentReply(
    served,
    root,
    "Checking whether the room stays free after five.",
    {
      ephemeral: true,
    },
  );
  await floating(page, served.url);
  await fromBody(page, "t");
  const view = viewOf(page, "thread");
  const shown = view.locator(".lf-msg:visible");
  await expect(shown).toHaveCount(3);
  await expect(shown.nth(1)).toContainText("The workshop fits");
  const workMsg = view.locator(".lf-thread-working");
  await expect(workMsg).toBeVisible();
  await expect(workMsg).toContainText(
    "Checking whether the room stays free after five",
  );
  const face = (loc: ReturnType<typeof page.locator>) =>
    loc.evaluate((n) => getComputedStyle(n).fontFamily);
  const leafFont = await face(headOf(page, ".lf-fp-title"));
  expect(leafFont).not.toBe(
    await page.evaluate(() => getComputedStyle(document.body).fontFamily),
  );
  expect(await face(shown.nth(1).locator(".lf-msg-body"))).toBe(leafFont);
  expect(await face(workMsg.locator(".lf-thread-working-words"))).toBe(leafFont);
});

test("unread replies open at the first unread, clear on scroll, and never flash Next unread when short", async ({
  page,
  serve,
}) => {
  await test.step("short unread reply reads on opening without showing Next unread", async () => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(served, "Which job comes first?");
    await appendAgentReply(served, root, "The mounts come first.", { responds: root });
    await floating(page, served.url);
    await page.evaluate(() => {
      const win = window as Window & { nextUnreadShown?: boolean };
      win.nextUnreadShown = false;
      new MutationObserver(() => {
        win.nextUnreadShown ||= Boolean(
          document.querySelector(".lf-next-unread:not([data-lf-unoffered])"),
        );
      }).observe(document, { subtree: true, childList: true, attributes: true });
    });
    const reply = page.locator(".lf-fp-view .lf-msg", {
      hasText: "The mounts come first.",
    });
    await sending(page, "the reply read", async () => {
      await fromBody(page, "t");
      await expect(reply).toBeVisible();
    });
    await expect(reply).not.toHaveClass(UNREAD_CLASS);
    await roundTrip(page);
    expect(
      await page.evaluate(
        () => (window as Window & { nextUnreadShown?: boolean }).nextUnreadShown,
      ),
    ).toBe(false);
    await expect(page.locator(".lf-next-unread")).toHaveCount(0);
  });

  await test.step("long unread reply opens on New, shows Next unread, and clears after wheeling", async () => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(served, "Which job comes first?");
    await appendAgentReply(
      served,
      root,
      `The mounts come first. ${"The frost dates hold them. ".repeat(150)}`,
      {
        responds: root,
        question: true,
      },
    );
    await appendAgentReply(served, root, "Then the beds.");
    await floating(page, served.url);
    await fromBody(page, "t");

    const view = viewOf(page, "thread");
    const longReply = view.locator(".lf-msg", { hasText: "The mounts come first." });
    const newBadge = longReply.locator(".lf-msg-head .lf-msg-new");
    await expect(newBadge).toHaveText("New");
    await expect(newBadge).toBeInViewport({ ratio: 1 });
    await settled(page);
    expect(
      await newBadge.evaluate((tag) => {
        const b = tag.getBoundingClientRect();
        return document
          .elementsFromPoint(b.x + b.width / 2, b.y + b.height / 2)
          .includes(tag);
      }),
    ).toBe(true);
    await expect(longReply).toHaveClass(UNREAD_CLASS);

    const nextUnread = headOf(page, ".lf-next-unread");
    await expect(nextUnread).toHaveText("Next unread");
    const waits = longReply.locator(".lf-msg-leaves");
    await expect(waits).toHaveText("Waiting on me");
    const stoodAt = await waits.evaluate((w) => w.getBoundingClientRect().left);

    const scroller = (await view.elementHandle())!;
    try {
      await view.hover();
      await sending(page, "the replies read", async () => {
        while (
          !(await view.evaluate(
            (v) => v.scrollTop + v.clientHeight >= v.scrollHeight - 1,
          ))
        ) {
          const stood = await view.evaluate((v) => v.scrollTop);
          await page.mouse.wheel(0, 120);
          await page.waitForFunction(
            ([v, prev]: readonly [Element, number]) => v.scrollTop > prev,
            [scroller, stood] as const,
          );
          await waitTwoFrames(page);
        }
      });
    } finally {
      await scroller.dispose();
    }
    await expect(longReply).not.toHaveClass(UNREAD_CLASS);
    expect(await waits.evaluate((w) => w.getBoundingClientRect().left)).toBe(stoodAt);
    await expect(
      view.locator(".lf-msg", { hasText: "Then the beds." }),
    ).not.toHaveClass(UNREAD_CLASS);
    await expect(nextUnread).toBeHidden();
    await expect(nextUnread).toBeDisabled();
  });
});

const SUMMARY_TOGGLE = ".lf-fp-view .lf-summary-checkpoint .lf-summary-expand";

async function expectFoldHolds(
  page: Page,
  expanded: "true" | "false",
  act: () => Promise<void>,
): Promise<void> {
  const stood = await pressAndHead(page, SUMMARY_TOGGLE);
  await act();
  await expect(page.locator(SUMMARY_TOGGLE)).toHaveAttribute("aria-expanded", expanded);
  await settled(page);
  const after = await pressAndHead(page, SUMMARY_TOGGLE);
  expectNear(after.toggle, stood.toggle, 0.5);
  expectNear(after.head, stood.head, 0.5);
  expectNear(after.page, stood.page, 0.5);
}

async function openSummarizedJobs(
  page: Page,
  serve: ServeFixture,
  {
    firstText = "The mounts come first.",
    thenText = "Then the beds, once the frost lifts.",
    summary = "Mounts, then beds.",
    afterText,
  }: {
    firstText?: string;
    thenText?: string;
    summary?: string;
    afterText?: string;
  } = {},
) {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "Which jobs come first?");
  const first = (await appendAgentReply(served, root, firstText, { responds: root }))
    .id;
  const then = (await appendAgentReply(served, root, thenText)).id;
  await summarizeThread(served, first, then, summary);
  if (afterText) await appendAgentReply(served, root, afterText);
  await floating(page, served.url);
  await fromBody(page, "t");
}

for (const pressBy of ["pointer", "key"] as const) {
  test(`opening a summary fold holds its toggle and head under the press (${pressBy})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(
      served,
      "Can you check that the workshop fits the afternoon?",
    );
    const answered = (
      await appendAgentReply(
        served,
        root,
        "The workshop fits, including a fifteen-minute break.",
        { responds: root },
      )
    ).id;
    const asked = (await appendUserReply(served, root, "And the room after five?")).id;
    const said = (
      await appendAgentReply(
        served,
        root,
        "The room stays free until seven. ".repeat(4),
        {
          responds: asked,
        },
      )
    ).id;
    await summarizeThread(
      served,
      answered,
      said,
      "It fits, and the room is free until seven.",
    );
    await appendAgentReply(served, root, "Booked it for the afternoon.");
    await floating(page, served.url);
    await fromBody(page, "t");
    await settled(page);
    await expectFoldHolds(page, "true", () => pressOn(page, SUMMARY_TOGGLE, pressBy));
    await expect(viewOf(page, "thread").locator(".lf-msg:visible")).toHaveCount(5);
  });
}

test("closing a fold holds its press, and clicking words never blocks answer growth", async ({
  page,
  serve,
}) => {
  await test.step("clicking a message does not prevent a waited answer from growing the view", async () => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(served, "Which job comes first?");
    await appendAgentReply(served, root, "The mounts come first.", { responds: root });
    await floating(page, served.url);
    await fromBody(page, "t");
    const view = viewOf(page, "thread");
    const messages = view.locator(".lf-msg");
    await expect(messages).toHaveCount(2);
    await writeField(field(page), "And then?");
    await sending(page, "the reply", () => pressKeys(page, "ControlOrMeta+Enter"));
    await expect(messages).toHaveCount(3);
    await settled(page);
    await messages.first().locator(".lf-msg-text").click();
    await rendered(page);
    await settled(page);
    const stood = (await boxOf(view)).height;
    await appendAgentReply(
      served,
      root,
      `Then the beds. ${"The frost dates hold them. ".repeat(4)}`,
    );
    await told(page);
    await expect(messages).toHaveCount(4);
    await settled(page);
    expect((await boxOf(view)).height).toBeGreaterThan(stood + 40);
  });

  await test.step("closing an open fold after a reply keeps its press and head in place", async () => {
    await openSummarizedJobs(page, serve, {
      firstText: "The mounts come first. ".repeat(6),
      thenText: "Then the beds, once the frost lifts. ".repeat(6),
    });
    const view = viewOf(page, "thread");
    await page.locator(SUMMARY_TOGGLE).click();
    await expect(page.locator(SUMMARY_TOGGLE)).toHaveAttribute("aria-expanded", "true");
    await writeField(field(page), "And the paths?");
    await sending(page, "the reply", () => pressKeys(page, "ControlOrMeta+Enter"));
    await expect(view.locator(".lf-msg", { hasText: "And the paths?" })).toBeVisible();
    await settled(page);
    await view.evaluate((v) => {
      v.scrollTop = 0;
    });
    await expectFoldHolds(page, "false", () => page.locator(SUMMARY_TOGGLE).click());
  });
});

test("opening on a summary holding the first unread reply", async ({ page, serve }) => {
  await openSummarizedJobs(page, serve, {
    afterText: `That is the order. ${"The frost dates hold. ".repeat(150)}`,
  });
  await expect(
    page.locator(".lf-fp-view .lf-summary-checkpoint .lf-summary-header"),
  ).toBeInViewport({ ratio: 1 });
});

for (const pressBy of ["pointer", "key"] as const) {
  test(`Next unread into a closed summary holds the head and Back fits Threads (${pressBy})`, async ({
    page,
    serve,
  }) => {
    await openSummarizedJobs(page, serve, {
      summary: Array.from({ length: 40 }, () => "The mounts, then the beds.").join(
        "\n\n",
      ),
      afterText: "That is the order.",
    });
    const unread = ".lf-fp-head .lf-next-unread";
    await expect(page.locator(unread)).toBeVisible();
    await settled(page);

    const reply = page.locator(".lf-fp-view .lf-msg", {
      hasText: "The mounts come first.",
    });
    await withHeadHeld(page, unread, async () => {
      await pressOn(page, unread, pressBy);
      await expect(reply).toBeFocused();
      await expect(reply).toBeInViewport({ ratio: 1 });
    });

    await pressOn(page, ".lf-fp-head .lf-fp-back", pressBy);
    const listed = viewOf(page, "threads");
    await expect(listed.locator(".lf-fp-thread")).toHaveCount(1);
    await settled(page);
    const [below, row] = await listed.evaluate((v) => {
      const r = v.querySelector(".lf-fp-thread")!.getBoundingClientRect();
      return [v.getBoundingClientRect().bottom - r.bottom, r.height] as const;
    });
    expect(below).toBeLessThan(row);
  });
}

test("reply widgets stand in cards and thread messages read in one face across card and panel", async ({
  isolatedSession,
  leafHost,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "Which job should come first?", {
    anchor: { element: "p3", quote: "Paragraph 3." },
  });
  await leafHost.postReply(
    served.pageDir,
    { responds: root },
    'Choose the first job.\n\n<lf-group id="first-job-decision" label="Which job first?">\n<h3 id="first-job-decision-h">Which job first?</h3>' +
      '<lf-options id="first-job"><lf-option id="mounts">Put the mounts back</lf-option>' +
      '<lf-option id="camera">Install the camera</lf-option></lf-options></lf-group>',
    isolatedSession.env,
  );
  await floating(page, served.url);
  await fromBody(page, "t");
  await expect(page.locator(".lf-margin-preview #first-job")).toBeVisible();
  await expect(viewOf(page, "thread")).toHaveCount(0);

  const font = (loc: ReturnType<typeof page.locator>) =>
    loc.evaluate((n) => getComputedStyle(n).font);
  const card = page.locator(".lf-margin-thread-body .lf-msg").first();
  await expect(card).toContainText("Which job should come first?");
  const messageFont = await font(card.locator(".lf-msg-body"));
  await card.locator(".lf-msg-edit").click();
  expect(await font(card.locator(".lf-msg-editor leaf-text"))).toBe(messageFont);
  await card.locator(".lf-msg-edit-cancel").click();

  await page
    .locator(".lf-margin-preview")
    .getByRole("button", { name: "Open in panel" })
    .click();
  const reader = viewOf(page, "thread").locator(".lf-msg").first();
  await expect(reader).toContainText("Which job should come first?");
  expect(await font(reader.locator(".lf-msg-body"))).toBe(messageFont);
});

test("a refused page comment hands its words back to the field", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE)).url);
  await page.route("**/api/event", (route) => {
    const attempt = (route.request().postDataJSON() as { attempt?: string } | null)
      ?.attempt;
    return route.fulfill({
      status: 400,
      json: { ok: false, attempt, error: "refused", final: true },
    });
  });
  try {
    await writeField(field(page), "Is the window long enough?");
    await pressKeys(page, "Enter");
    await expect(page.locator(".lf-fp-view")).toHaveCount(0);
    await expectValue(page, "Is the window long enough?");
    await expect(field(page)).toBeFocused();
  } finally {
    await page.unroute("**/api/event");
  }
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("unanchored and page-annotated threads open in the panel with aligned quotes and edges", async ({
  page,
  serve,
}) => {
  await test.step("detached quotation clamps to three lines and expands under Full quote", async () => {
    const served = await serve(LONG_PAGE);
    const words =
      "The earlier plan required a manual review before every rollout. ".repeat(6);
    await appendComment(served, "Does this still apply?", {
      anchor: { element: "gone", quote: `${words}FINAL WORDS` },
    });
    await floating(page, served.url);
    await fromBody(page, "t");
    const view = viewOf(page, "thread");
    const messages = view.locator(".lf-msg");
    await expect(messages).toContainText("Does this still apply?");
    const quote = view.locator(".lf-thread-quote");
    await expect(quote).toContainText("FINAL WORDS");
    await expect(view.locator(".lf-thread-quote-head")).toHaveAttribute(
      "data-lf-detached",
      "",
    );
    expect(await quote.evaluate((el) => getComputedStyle(el).webkitLineClamp)).toBe(
      "3",
    );
    expect(await quote.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    const status = view.locator(".lf-quote-label .lf-anchor-status");
    await expect(status).toHaveText("Not on the page now");
    await expect(status).toBeVisible();
    const disclosure = view.locator(".lf-quote-label").getByRole("button");
    await expect(disclosure).toBeVisible();
    await disclosure.click();
    await expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(await quote.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(
      true,
    );
  });

  await test.step("page-annotated thread opens in panel on q and t", async () => {
    const served = await serve(PAGE_ANNOTATED);
    await appendComment(served, "Should the rollout pause on Fridays?", {
      anchor: { element: "p3", quote: "Paragraph 3." },
      author: "agent",
      question: true,
    });
    await floating(page, served.url);
    const reader = viewOf(page, "thread");
    await fromBody(page, "q");
    await expect(reader.locator(".lf-msg")).toContainText("Should the rollout pause");
    await pressKeys(page, "Escape");
    await expect(reader).toHaveCount(0);
    await fromBody(page, "t");
    await expect(reader.locator(".lf-msg")).toContainText("Should the rollout pause");
  });

  await test.step("quote, message, back button, and rewrite edges align inside thread view", async () => {
    const served = await serve(PAGE_ANNOTATED);
    const root = await appendComment(served, "Is the window long enough?", {
      anchor: { element: "p3", quote: "Paragraph 3." },
    });
    await served.appendEvent({
      kind: "thread_title",
      author: "agent",
      agent: "Claude",
      thread: root,
      title: "Window length",
    });
    await floating(page, served.url);
    const view = viewOf(page, "thread");
    await fromBody(page, "t");
    await expect(view.locator(".lf-msg")).toContainText("Is the window long enough?");
    await expect(headOf(page, ".lf-fp-title")).toBeVisible();
    await settled(page);

    const readStarts = () =>
      page.evaluate(() => {
        const edge = document
          .querySelector(".lf-fp-card")!
          .getBoundingClientRect().left;
        const wordsLeft = (node: Element) => {
          const text = document
            .createTreeWalker(node, NodeFilter.SHOW_TEXT, {
              acceptNode: (t) => (t.textContent?.trim() ? 1 : 3),
            })
            .nextNode()!;
          const range = document.createRange();
          range.selectNodeContents(text);
          return range.getClientRects()[0]!.left - edge;
        };
        const v = document.querySelector('.lf-fp-view[data-lf-route="thread"]')!;
        const quote = v.querySelector(".lf-thread-quote")!;
        const frame = v.querySelector(".lf-msg-editor .lf-compose-field");
        const text = frame?.querySelector("leaf-text");
        const back = document
          .querySelector(".lf-fp-head .lf-fp-back")!
          .getBoundingClientRect();
        return {
          head: wordsLeft(document.querySelector(".lf-fp-head .lf-fp-title")!),
          back: back.left - edge,
          backEnd: back.right - edge,
          quote: wordsLeft(quote),
          message: wordsLeft(v.querySelector(".lf-msg")!),
          rule: quote.getBoundingClientRect().left - edge,
          frame: frame ? frame.getBoundingClientRect().left - edge : null,
          rewrite: text
            ? text.getBoundingClientRect().left -
              edge +
              Number.parseFloat(getComputedStyle(text).paddingLeft)
            : null,
        };
      });

    const at = await readStarts();
    expectNear(at.message, at.quote, 0.5);
    expect(at.rule).toBeGreaterThan(0);
    expect(at.rule).toBeLessThan(at.quote - 4);
    expectNear(at.back, at.rule, 0.5);
    expect(at.backEnd).toBeLessThanOrEqual(at.head);

    await view.locator(".lf-msg-body").dblclick();
    await expect(view.locator(".lf-msg-editor leaf-text")).toBeFocused();
    const editing = await readStarts();
    expectNear(editing.rewrite!, editing.message, 0.5);
    expectNear(editing.frame!, editing.rule, 0.5);
  });
});

test("an answer superseded during widget preparation keeps its arrival", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { files: LOCAL_WIDGET_FILES });
  const root = await appendComment(served, "Plan the jobs.");
  await appendAgentReply(
    served,
    root,
    `<p>${"Three jobs are queued. ".repeat(120)}</p>`,
  );
  await appendUserReply(served, root, "Which job comes first?");
  await floating(page, served.url);
  await fromBody(page, "t");
  const view = viewOf(page, "thread");
  await expect(view.locator(".lf-msg")).toHaveCount(3);
  await settled(page);

  await widgetPreparation.call(
    "prepareOnMount",
    page,
    "thread-local",
    "the answer's widget",
  );
  await appendAgentReply(
    served,
    root,
    `The mounts come first.\n\n<p>${"The mounts come first. ".repeat(300)}</p><lf-local id="thread-local" choice="idle"></lf-local>`,
  );
  await renderFloatingPanel.waitFor("answerPreparing", page, ["thread-local"]);
  await expect(view.locator(".lf-new-reply")).toHaveText("New reply");
  await renderFloatingPanel.call("postComment", page, "Another question.");
  await widgetPreparation.call("finish", page, "the answer's widget");
  await told(page);

  const newReply = view.locator(".lf-new-reply");
  await expect(newReply).toHaveText("New reply");
  await settled(page);
  await newReply.click();
  await expect(newReply).toHaveCount(0);
  await settled(page);
  const [shown, box] = [await boxOf(view.locator(".lf-msg").last()), await boxOf(view)];
  expect(shown.y).toBeGreaterThanOrEqual(box.y);
  expect(shown.y).toBeLessThan(box.y + box.height - 40);
});
