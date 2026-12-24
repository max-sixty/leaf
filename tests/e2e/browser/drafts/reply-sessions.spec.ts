/** A reply editor's native session: what typing, clicks, sends, resolution, leaving the
 *  box and a replaced outlet leave of its caret, focus, reading position and Send. */
import type { Locator, Page } from "playwright/test";
import type * as DraftsReplySessions from "../../../in_page/drafts_reply_sessions.ts";
import {
  openDevtools,
  openPanelThread,
  PANEL_THREAD,
  storedDrafts,
  textField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { QUESTION_PAGE } from "../../harness/pages.ts";
import {
  leafPage,
  LONG_PAGE,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import {
  marginsLaidOut,
  openPage,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";
import {
  anchoredEvents,
  createRouteQueue,
  dispatchPaste,
  lineKey,
  PANEL_REPLY,
  panelComment,
  press,
  solidPng,
  storedDraftText,
} from "./helpers.ts";

test.use({ watchShifts: false });

const draftsReplySessions = inPage<typeof DraftsReplySessions>(
  "tests/in_page/drafts_reply_sessions.js",
);

const PANEL = ".lf-floating-panel";

const SEAT_DIFF =
  "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
  '@@ -1 +1 @@\n-return "old"\n+return "new"\n';

const BUTTONS_AROUND_A_THREAD = leafPage(
  "A thread between buttons",
  '<p><button id="before">Before</button></p>' +
    '<p id="open">Two layers close onto the control that opened them.</p>' +
    '<p><button id="after">After</button></p>',
);

const FAKE_RECOGNITION = `
window.lfRecognizers = [];
window.SpeechRecognition = class {
  constructor() { this.aborted = false; window.lfRecognizers.push(this); }
  start() { setTimeout(() => this.onstart?.()); }
  stop() { setTimeout(() => this.onend?.()); }
  abort() { this.aborted = true; }
};
`;

interface FakeRecognizerWindow extends Window {
  lfRecognizers: {
    aborted: boolean;
    onresult?: (event: {
      results: readonly (readonly { readonly transcript: string }[])[];
    }) => void;
  }[];
}

async function threadRoot(
  served: ServedPage,
  surface: "panel" | "margin",
): Promise<string> {
  if (surface === "panel") {
    return panelComment(served, "A question about the whole page.");
  }
  const events = await served.readEvents();
  return String(events.find((event) => event.kind === "comment")!["id"]);
}

async function openReply(
  page: Page,
  surface: "panel" | "margin",
  root: string,
): Promise<{ readonly thread: Locator; readonly field: Locator }> {
  let thread: Locator;
  let field: Locator;
  if (surface === "panel") {
    thread = await openPanelThread(page, root);
    field = page.locator(PANEL_REPLY);
    await field.click();
  } else {
    await page.keyboard.press("t");
    thread = page.locator(
      `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
    );
    await page.keyboard.press("c");
    field = thread.locator("leaf-text");
  }
  await expect(field).toBeFocused();
  return { thread, field };
}

async function expectResolved(
  page: Page,
  surface: "panel" | "margin",
  thread: Locator,
  resolved: boolean,
): Promise<void> {
  if (surface === "panel") {
    await expect(
      page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)"),
    ).toHaveAccessibleName(resolved ? /Reopen$/ : "Resolve thread");
  } else if (resolved) {
    await expect(thread).toHaveAttribute("data-lf-resolved", "");
  } else {
    await expect(thread).not.toHaveAttribute("data-lf-resolved", "");
  }
}

function sendButton(page: Page, surface: "panel" | "margin", thread: Locator): Locator {
  const holder = surface === "panel" ? page.locator(".lf-fp-field") : thread;
  return holder.getByRole("button", { name: "Send", exact: true });
}

async function openedByAClick(
  page: Page,
  serve: ServeFixture,
  threads: number,
): Promise<{
  readonly served: ServedPage;
  readonly card: Locator;
  readonly box: Locator;
  readonly roots: string[];
}> {
  const said = ["First words.", "Second words.", "Third words."].slice(0, threads);
  const served = await serve(QUESTION_PAGE, {
    events: said.map((text) => ({
      kind: "comment",
      author: "user" as const,
      revision: 1,
      anchor: { element: "bracket" },
      text,
    })),
  });
  await openPage(page, served.url);
  await page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click();
  const card = page.locator(".lf-margin-preview");
  const box = card.locator("leaf-text");
  await expect(box).toBeFocused();
  await rendered(page);
  const roots = (await served.readEvents())
    .filter((event) => event.kind === "comment")
    .map((event) => String(event["id"]));
  return { served, card, box, roots };
}

async function cardReply(
  page: Page,
  serve: ServeFixture,
  initScript?: string,
): Promise<{ readonly card: Locator; readonly reply: Locator }> {
  const served = await serve(QUESTION_PAGE);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "bracket",
    verb: "choose",
    detail: { value: ["br-steel"] },
    answered: true,
  });
  await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Check whether these jobs can share one visit.",
    anchor: { element: "bracket" },
  });
  if (initScript) await page.addInitScript(initScript);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click();
  const card = page.locator(".lf-margin-preview");
  await expect(card).toBeVisible();
  return { card, reply: textField(card, { name: "Reply", exact: true }) };
}

async function replyDraft(page: Page): Promise<string> {
  const drafts = Object.entries(await storedDrafts(page))
    .filter(([context]) => context.startsWith("reply:"))
    .map(([, draft]) => draft?.text ?? "");
  expect(drafts).toHaveLength(1);
  return drafts[0]!;
}

async function narrowed(page: Page): Promise<Locator> {
  await resized(page, 390, 760);
  await marginsLaidOut(page);
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
  return page.locator(".lf-fp-field leaf-text");
}

async function widened(page: Page): Promise<void> {
  await resized(page, 1440, 900);
  await page
    .locator(PANEL)
    .getByRole("button", { name: "Show on page", exact: true })
    .click();
}

for (const bounded of [false, true] as const) {
  test(`typing in a visible inline reply keeps reading position (bounded=${bounded})`, async ({
    page,
    serve,
  }) => {
    let content = `
<div style="height:900px"></div>
<lf-test-plan id="hub" label="Tasks"><lf-test-task id="jobs" status="active" talk>
What should we do next?</lf-test-task></lf-test-plan>
<div style="height:900px"></div>
`;
    if (bounded) {
      content = `<div id="reader" data-bound="start" style="height:480px">${content}</div>`;
    }
    const served = await serve(leafPage("Reply reading", content));
    served.appendEvent({
      kind: "comment",
      author: "agent",
      agent: "Codex",
      revision: 1,
      text: "A short question the reader has already passed.",
      anchor: { element: "jobs" },
    });
    await openPage(page, served.url);
    const thread = page.locator("#jobs .lf-page-thread");
    const reply = thread.locator("leaf-text");
    await reply.click();
    await reply.evaluate((input, isBounded) => {
      const scroller = isBounded
        ? document.querySelector("#reader")!
        : document.scrollingElement!;
      const top = isBounded ? scroller.getBoundingClientRect().top : 0;
      scroller.scrollBy(0, input.getBoundingClientRect().top - top - 55);
    }, bounded);
    await scrollSettled(page);
    const before = await page.evaluate((isBounded) => {
      const scroller = isBounded
        ? document.querySelector("#reader")!
        : document.scrollingElement!;
      return {
        scroll: scroller.scrollTop,
        reply: document.querySelector("#jobs leaf-text")!.getBoundingClientRect().top,
        thread: document
          .querySelector("#jobs .lf-page-thread")!
          .getBoundingClientRect().top,
      };
    }, bounded);
    const topLimit = bounded
      ? (await page.locator("#reader").boundingBox())!.y
      : 0;
    expect(before.thread).toBeLessThan(topLimit);
    await expect(reply).toBeFocused();
    await page.keyboard.type("A");
    await roundTrip(page);
    const after = await page.evaluate((isBounded) => {
      const scroller = isBounded
        ? document.querySelector("#reader")!
        : document.scrollingElement!;
      return {
        scroll: scroller.scrollTop,
        reply: document.querySelector("#jobs leaf-text")!.getBoundingClientRect().top,
      };
    }, bounded);
    expect(Math.abs(after.scroll - before.scroll)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.reply - before.reply)).toBeLessThanOrEqual(1);
  });
}

test("clicking a message widget input or visible reply preserves focus and thread reading", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Review the patch.",
  });
  served.appendEvent({
    kind: "reply",
    author: "agent",
    parent: root.id,
    revision: 1,
    text: `Filter the files in this patch.

<lf-diff id="reply-patch">
<pre>
diff --git a/reading.py b/reading.py
--- a/reading.py
+++ b/reading.py
@@ -1,2 +1,2 @@
 def reading():
-    return "before"
+    return "after"
diff --git a/notes.md b/notes.md
--- a/notes.md
+++ b/notes.md
@@ -1 +1 @@
-before
+after
</pre></lf-diff>`,
  });
  for (let index = 0; index < 12; index += 1) {
    served.appendEvent({
      kind: "reply",
      author: "user",
      parent: root.id,
      revision: 1,
      text: `Another turn ${index}. ${"Long enough to wrap. ".repeat(6)}`,
    });
  }
  await openPage(page, served.url);
  const view = await openPanelThread(page, root.id);
  const diffSearch = view.locator("lf-diff .lf-diff-search input");
  await expect(diffSearch).toBeVisible();

  const searchHandle = await diffSearch.elementHandle();
  const viewHandle = await view.elementHandle();
  try {
    await view.evaluate(
      (container, input) => {
        container.scrollTop +=
          input!.getBoundingClientRect().top -
          container.getBoundingClientRect().top -
          40;
      },
      searchHandle,
    );
    await scrollSettled(page, PANEL_THREAD);
    const beforeClick = await view.evaluate((container) => container.scrollTop);
    expect(beforeClick).toBeGreaterThan(0);
    expect(
      await diffSearch.evaluate(
        (input, container) =>
          input.getBoundingClientRect().top > container!.getBoundingClientRect().top,
        viewHandle,
      ),
    ).toBe(true);
    await diffSearch.click();
    await expect(diffSearch).toBeFocused();
    expect(await view.evaluate((container) => container.scrollTop)).toBe(beforeClick);
  } finally {
    await searchHandle?.dispose();
    await viewHandle?.dispose();
  }

  const place = await view.evaluate((container) => {
    container.scrollTop = 70;
    return container.scrollTop;
  });
  expect(place).toBe(70);
  const replyField = page.locator(PANEL_REPLY);
  await replyField.click();
  await expect(replyField).toBeFocused();
  expect(await view.evaluate((container) => container.scrollTop)).toBe(place);
});

for (const [surface, answer] of [
  ["panel", "refused"],
  ["margin", "accepted"],
] as const) {
  test(`reply admission finishes or restores its native session (${surface}, ${answer})`, async ({
    context,
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE, {
      events: anchoredEvents([["p3", "Paragraph 3."]]),
    });
    const root = await threadRoot(served, surface);
    await openPage(page, served.url);
    const { thread: card, field } = await openReply(page, surface, root);
    const words = "This reply still belongs to the resolved thread.";
    await writeField(field, words);
    await served.postEvent({
      kind: "resolve",
      author: "agent",
      agent: "Codex",
      thread: root,
    });
    await told(page);
    await expect(field).toBeFocused();

    const held = await createRouteQueue(page, "**/api/event");
    await page.keyboard.press("ControlOrMeta+Enter");
    await held.waitFor(1, "the provisional reply");
    const requestRoute = held.pop();
    const attempt = (requestRoute.request().postDataJSON() as { attempt: string })
      .attempt;
    await expect(field).toHaveJSProperty("value", "");
    await expect(card).toBeFocused();
    await expectResolved(page, surface, card, false);
    if (answer === "accepted") {
      await requestRoute.continue();
    } else {
      await requestRoute.fulfill({
        json: { ok: false, final: true, error: "Please retry." },
      });
    }
    await held.dispose();
    await roundTrip(page);
    await rendered(page);

    if (answer === "refused") {
      await expect(card).toBeVisible();
      await expectResolved(page, surface, card, true);
      await expect(field).toBeVisible();
      await expect(field).toHaveJSProperty("value", words);
      await expect(field).toBeFocused();
      expect(await storedDraftText(page, `reply:${root}`)).toBe(words);
      const cover = page.locator(".lf-fp-field .lf-compose-error");
      await expect(cover).toContainText("Please retry.");
      await cover.click();
      await rendered(page);
      await expect(field).toBeFocused();
      await sending(page, "the same reply after refusal", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );
      const reply = (await served.readEvents()).at(-1)!;
      expect([reply.kind, reply["parent"], reply["text"], reply["attempt"]]).toEqual([
        "reply",
        root,
        words,
        attempt,
      ]);
      return;
    }

    await expect(field).toHaveJSProperty("value", "");
    expect(await draftsReplySessions.call("replyEditing", page, root)).toBe(false);
    const second = await openPage(await context.newPage(), served.url);
    const { field: other } = await openReply(second, surface, root);
    const nextWords = "A saved reply written in the other tab.";
    await writeField(other, nextWords);
    await expect(field).toHaveJSProperty("value", nextWords);
    await served.postEvent({
      kind: "resolve",
      author: "agent",
      agent: "Codex",
      thread: root,
    });
    await told(page);
    await rendered(page);
    expect(await draftsReplySessions.call("replyEditing", page, root)).toBe(false);
    await expectResolved(page, surface, card, true);
    await expect(field).not.toBeFocused();
    expect(await storedDraftText(page, `reply:${root}`)).toBe(nextWords);
    await other.press("ControlOrMeta+a");
    await other.press("Backspace");
    await expect(field).toBeHidden();
  });
}

for (const [label, threads] of [
  ["three-threads", 3],
  ["solo", 1],
] as const) {
  test(`the caret an opening places begins no reply (${label})`, async ({
    page,
    serve,
  }) => {
    const { served, card, roots } = await openedByAClick(page, serve, threads);
    await served.postEvent({
      kind: "resolve",
      author: "agent",
      agent: "Codex",
      thread: roots[0]!,
    });
    await told(page);
    if (threads === 1) {
      await expect(card).toBeHidden();
      return;
    }
    await expect(card.locator(".lf-margin-preview-position")).toHaveText("1/2");
    await expect(card.locator(".lf-page-thread")).toHaveAttribute(
      "data-lf-thread",
      roots[1]!,
    );
  });
}

for (const how of ["press", "type", "c", "tab"] as const) {
  test(`the user's own act in an opened box begins their reply (${how})`, async ({
    page,
    serve,
  }) => {
    const { served, card, box, roots } = await openedByAClick(page, serve, 1);
    const thread = card.locator(".lf-page-thread");
    const typed = "Words";
    if (how === "press") {
      await box.click();
    } else if (how === "type") {
      await page.keyboard.type(typed);
      await expect(box).toHaveJSProperty("value", typed);
    } else {
      await page.keyboard.press("Escape");
      await expect(thread).toBeFocused();
      if (how === "c") {
        await page.keyboard.press("c");
      } else {
        while (!(await box.evaluate((el) => el.matches(":focus")))) {
          await page.keyboard.press("Tab");
        }
      }
    }
    await expect(box).toBeFocused();
    await served.postEvent({
      kind: "resolve",
      author: "agent",
      agent: "Codex",
      thread: roots[0]!,
    });
    await told(page);
    await rendered(page);
    await expect(thread).toHaveAttribute("data-lf-resolved", "");
    await expect(box).toBeFocused();
    if (how === "type") {
      await expect(box).toHaveJSProperty("value", typed);
    }
  });
}

test("a tab within an empty reply begins no reply", async ({ page, serve }) => {
  const { served, card, box, roots } = await openedByAClick(page, serve, 1);
  await page.keyboard.press("Tab");
  await expect(box).not.toBeFocused();
  expect(
    await box.evaluate(
      (el) => el.closest(".lf-comment-box")?.contains(document.activeElement) ?? false,
    ),
  ).toBe(true);
  await page.keyboard.press("Shift+Tab");
  await expect(box).toBeFocused();
  await served.postEvent({
    kind: "resolve",
    author: "agent",
    agent: "Codex",
    thread: roots[0]!,
  });
  await told(page);
  await expect(card).toBeHidden();
});

for (const [surface, resolution] of [
  ["panel", "user"],
  ["margin", "active-agent"],
  ["panel", "inactive-agent"],
] as const) {
  test(`reply editing and saved words have separate resolution lifetimes (${surface}, ${resolution})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE, {
      events: anchoredEvents([["p3", "Paragraph 3."]]),
    });
    const root = await threadRoot(served, surface);
    await openPage(page, served.url);
    const { field } = await openReply(page, surface, root);
    const words = "An unfinished thought about this thread.";
    await writeField(field, words);
    await field.evaluate((box) => {
      (box as HTMLTextAreaElement).setSelectionRange(5, 5);
    });
    if (resolution === "user") {
      await sending(page, "the deliberate resolution", () =>
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click(),
      );
    } else {
      if (resolution === "inactive-agent") {
        await page.keyboard.press("Escape");
        expect(takeBrowserErrors(page)).toEqual([]);
      }
      await served.postEvent({
        kind: "resolve",
        author: "agent",
        agent: "Codex",
        thread: root,
      });
      await told(page);
    }

    if (resolution === "active-agent") {
      await expect(field).toBeVisible();
      await expect(field).toBeFocused();
      await expect(field).toHaveJSProperty("value", words);
      expect(
        await field.evaluate((box) => {
          const el = box as HTMLTextAreaElement;
          return [el.selectionStart, el.selectionEnd];
        }),
      ).toEqual([5, 5]);
      await page.keyboard.press("Escape");
    }
    if (resolution === "user") {
      await expect(
        page.locator(`${PANEL_THREAD}[data-lf-thread="${root}"]`),
      ).toHaveCount(0);
    } else if (surface === "panel") {
      await expect(field).toHaveJSProperty("value", words);
    } else {
      expect(await draftsReplySessions.call("replyEditing", page, root)).toBe(false);
      await expect(field).not.toBeFocused();
      await expect(field).toHaveJSProperty("value", words);
      await page.keyboard.press("Escape");
      await expect(field).toBeHidden();
    }
    expect(await storedDraftText(page, `reply:${root}`)).toBe(words);

    await page.reload();
    await waitUntilReady(page);
    const recovered = await openPanelThread(page, root);
    await expect(page.locator(PANEL_REPLY)).toHaveJSProperty("value", words);
    await sending(page, "reopen with the saved reply", () =>
      page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click(),
    );
    await expect(recovered).toBeVisible();
    await expect(page.locator(PANEL_REPLY)).toBeVisible();
    await expect(page.locator(PANEL_REPLY)).toHaveJSProperty("value", words);
  });
}

for (const [surface, continuation] of [
  ["panel", "send"],
  ["margin", "dismiss"],
  ["panel", "clear"],
] as const) {
  test(`a resolved reply composition stays open until deliberately dismissed (${surface}, ${continuation})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE, {
      events: anchoredEvents([["p3", "Paragraph 3."]]),
    });
    const root = await threadRoot(served, surface);
    await openPage(page, served.url);
    const { thread, field } = await openReply(page, surface, root);
    const words = "I still need to send this reply.";
    await writeField(field, words);
    await served.postEvent({
      kind: "resolve",
      author: "agent",
      agent: "Codex",
      thread: root,
    });
    await told(page);

    if (continuation === "clear") {
      await field.press("ControlOrMeta+a");
      await field.press("Backspace");
      await rendered(page);
      await expect(field).toBeVisible();
      await expect(field).toBeFocused();
      await expect(field).toHaveJSProperty("value", "");
      await field.press("Escape");
      if (surface === "panel") {
        await expect(field).not.toBeFocused();
      } else {
        await expect(field).toBeHidden();
      }
      expect(await storedDraftText(page, `reply:${root}`)).toBe("");
      return;
    }

    await page.keyboard.press("Tab");
    const send = sendButton(page, surface, thread);
    await expect(send).toBeFocused();
    await rendered(page);
    await expect(send).toBeVisible();
    await expect(field).toHaveJSProperty("value", words);
    if (continuation === "send") {
      await sending(page, "the retained reply", () => page.keyboard.press("Enter"));
      const replies = (await served.readEvents()).filter(
        (event) => event.kind === "reply",
      );
      expect(replies.map((event) => [event["parent"], event["text"]])).toEqual([
        [root, words],
      ]);
    } else {
      await page.keyboard.press("Tab");
      await rendered(page);
      await expect(field).toBeVisible();
      const margin = page.locator('[data-lf-margin-for="p3"]');
      await expect(margin.locator('[data-lf-kinds="comment"]')).toHaveCount(1);
      await expect(margin.locator('[data-lf-kinds="draft"]')).toHaveCount(0);
      await expect(margin.locator(".lf-unread-dot")).toHaveCount(0);
      await page.locator("#p3").click({ position: { x: 10, y: 10 } });
      expect(await draftsReplySessions.call("replyEditing", page, root)).toBe(false);
      await page.locator("#p4").click({ position: { x: 10, y: 10 } });
      await expect(field).toBeHidden();
      await expect(margin.locator('[data-lf-kinds="comment"]')).toHaveCount(1);
      await expect(margin.locator('[data-lf-kinds="draft"]')).toHaveCount(0);
      await expect(margin.locator(".lf-unread-dot")).toHaveAttribute(
        "data-lf-drafts",
        "",
      );
      expect(await storedDraftText(page, `reply:${root}`)).toBe(words);
    }
  });
}

for (const leave of ["shift-tab", "escape"] as const) {
  test(`a card reply keeps its words and caret when leaving and returning (${leave})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(BUTTONS_AROUND_A_THREAD, {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "What should we do here?",
          anchor: { element: "open" },
        },
      ],
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const marker = page.locator('[data-lf-margin-for="open"] .lf-margin-marker');
    await marker.click();
    const card = page.locator(".lf-margin-preview");
    const reply = textField(card, { name: "Reply", exact: true });
    await reply.click();
    const words = "the words typed";
    await page.keyboard.type(words);
    for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowLeft");
    const readCaret = () =>
      reply.evaluate((field) => {
        const el = field as HTMLTextAreaElement;
        return [el.selectionStart, el.selectionEnd];
      });
    expect(await readCaret()).toEqual([10, 10]);

    if (leave === "shift-tab") {
      const after = page.locator("#after");
      for (let i = 0; i < 10; i += 1) {
        await page.keyboard.press("Shift+Tab");
        if (await page.evaluate(() => document.activeElement?.id === "after")) break;
      }
      await expect(after).toBeFocused();
      for (let i = 0; i < 10; i += 1) {
        await page.keyboard.press("Tab");
        if (
          await page.evaluate(
            () =>
              document.activeElement?.matches(".lf-margin-preview leaf-text") ?? false,
          )
        ) {
          break;
        }
      }
    } else {
      await page.keyboard.press("Escape");
      await expect(card.locator(".lf-page-thread")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(card).toBeHidden();
      await marker.click();
    }
    await expect(reply).toBeFocused();
    await expect(reply).toHaveJSProperty("value", words);
    expect(await readCaret()).toEqual([10, 10]);
  });
}

test("send follows a reply composition whose diff outlet disappears", async ({
  page,
  serve,
}) => {
  const source = LONG_PAGE.replace(
    "<p id='p3'>",
    '<lf-diff id="patch" source="review-patch"></lf-diff><p id="p3">',
  );
  const served = await serve(source);
  await served.setData("review-patch", SEAT_DIFF);
  const root = (
    await served.postEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "Can this line return a different value?",
      anchor: {
        element: "patch",
        datum: lineKey("app.py", "new", 'return "new"'),
        source: "review-patch",
      },
    })
  ).id;
  await openPage(page, served.url);
  const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  const words = "I still need to send my answer about that line.";
  await writeField(inline.locator("leaf-text"), words);
  await served.postEvent({
    kind: "resolve",
    author: "agent",
    agent: "Codex",
    thread: root,
  });
  await told(page);
  await page.keyboard.press("Tab");
  await expect(
    inline.getByRole("button", { name: "Send", exact: true }),
  ).toBeFocused();
  await rendered(page);
  await served.setData("review-patch", SEAT_DIFF.replace('"new"', '"newer"'));
  await told(page);
  await expect(inline).toHaveCount(0);
  const card = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
  );
  await expect(card.getByRole("button", { name: "Send", exact: true })).toBeFocused();
  await expect(card.locator("leaf-text")).toHaveJSProperty("value", words);
  await sending(page, "the reply after its Send moved", () =>
    page.keyboard.press("Enter"),
  );
  const reply = (await served.readEvents()).at(-1)!;
  expect([reply.kind, reply["parent"], reply["text"]]).toEqual(["reply", root, words]);
});

test("a reply hidden by a closed disclosure dots the leaf grey", async ({
  page,
  serve,
}) => {
  const source = LONG_PAGE.replace(
    "<p id='p3'>",
    '<details id="fold" open><summary>The patch</summary>' +
      '<lf-diff id="patch" source="review-patch"></lf-diff></details><p id="p3">',
  );
  const served = await serve(source);
  await served.setData("review-patch", SEAT_DIFF);
  const root = (
    await served.postEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "Can this line return a different value?",
      anchor: {
        element: "patch",
        datum: lineKey("app.py", "new", 'return "new"'),
        source: "review-patch",
      },
    })
  ).id;
  await openPage(page, served.url);
  const mark = page.locator(".lf-fp-leaf");
  const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  await writeField(inline.locator("leaf-text"), "An answer about that line.");
  await expect(mark).not.toHaveAccessibleName(/draft unsent/);
  const summary = page.locator("#fold > summary");
  await summary.click();
  await expect(inline).toBeHidden();
  await expect(mark).toHaveAccessibleName(/1 draft unsent/);
  await summary.click();
  await expect(inline).toBeVisible();
  await expect(mark).not.toHaveAccessibleName(/draft unsent/);
});

for (const [resolved, cleared] of [
  [false, true],
  [true, false],
] as const) {
  test(`tab browsing keeps a reply when its diff outlet is replaced (resolved=${resolved}, cleared=${cleared})`, async ({
    page,
    serve,
  }) => {
    const source = LONG_PAGE.replace(
      "<p id='p3'>",
      '<lf-diff id="patch" source="review-patch"></lf-diff><a id="after-diff" href="#p3">After the diff</a><p id="p3">',
    );
    const served = await serve(source);
    await served.setData("review-patch", SEAT_DIFF);
    const root = (
      await served.postEvent({
        kind: "comment",
        author: "user",
        revision: 1,
        text: "Can this line return a different value?",
        anchor: {
          element: "patch",
          datum: lineKey("app.py", "new", 'return "new"'),
          source: "review-patch",
        },
      })
    ).id;
    await openPage(page, served.url);
    const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
    let words = "I still need to send my answer about that line.";
    await writeField(inline.locator("leaf-text"), words);
    if (cleared) {
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("Backspace");
      words = "";
    }
    if (resolved) {
      await served.postEvent({
        kind: "resolve",
        author: "agent",
        agent: "Codex",
        thread: root,
      });
      await told(page);
    }
    await page.keyboard.press("Tab");
    if (!cleared) {
      await expect(
        inline.getByRole("button", { name: "Send", exact: true }),
      ).toBeFocused();
    }
    await rendered(page);
    const after = page.locator("#after-diff");
    for (let i = 0; i < 20; i += 1) {
      await page.keyboard.press("Tab");
      if (await after.evaluate((node) => node.matches(":focus"))) break;
    }
    await expect(after).toBeFocused();
    await rendered(page);
    await expect(inline.locator("leaf-text")).toBeVisible();
    await served.setData("review-patch", SEAT_DIFF.replace('"new"', '"newer"'));
    await told(page);
    await expect(
      page.locator("lf-diff").getByText('return "newer"', { exact: true }),
    ).toBeVisible();
    await expect(inline).toHaveCount(0);
    await expect(after).toBeFocused();
    const card = page.locator(
      `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
    );
    await expect(card.locator("leaf-text")).toBeVisible();
    await expect(card.locator("leaf-text")).toHaveJSProperty("value", words);
  });
}

test("keyboard file navigation keeps its destination beside a retained reply", async ({
  page,
  serve,
}) => {
  const patch = (
    [
      ["app.py", "new"],
      ["tests.py", "checked"],
    ] as const
  )
    .map(
      ([filePath, value]) =>
        `diff --git a/${filePath} b/${filePath}\n--- a/${filePath}\n+++ b/${filePath}\n` +
        `@@ -1 +1 @@\n-return "old"\n+return "${value}"\n`,
    )
    .join("");
  const served = await serve(
    leafPage(
      "Review files beside a reply",
      '<h1>Review the patch</h1><lf-diff id="patch" source="review-patch" ' +
        'view="file"></lf-diff>' +
        '<lf-file-tree id="files" for="patch"></lf-file-tree>' +
        '<a id="after-files" href="#patch">Back to the patch</a>',
    ),
    { packages: ["diff", "file-tree"] },
  );
  await served.setData("review-patch", patch);
  const root = (
    await served.postEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "What about this return value?",
      anchor: {
        element: "patch",
        datum: lineKey("app.py", "new", 'return "new"'),
        source: "review-patch",
      },
    })
  ).id;
  await openPage(page, served.url);
  const reply = page.locator(
    `lf-diff .lf-page-thread[data-lf-thread="${root}"] leaf-text`,
  );
  const words = "Keep this draft while I inspect the test.";
  await writeField(reply, words);
  await press(page, "Home", "ArrowRight");
  const caret = await reply.evaluate(
    (node) => (node as HTMLTextAreaElement).selectionStart,
  );
  const first = page.locator("#files").getByRole("treeitem").first();
  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press("Tab");
    if (await first.evaluate((node) => node.matches(":focus"))) break;
  }
  await expect(first).toBeFocused();
  await page.keyboard.press("End");
  const target = page
    .locator("#files")
    .getByRole("treeitem", { name: /^tests\.py,/ });
  await expect(target).toBeFocused();
  await page.keyboard.press("Enter");
  await waitUntilReady(page);
  await expect(target).toHaveAttribute("aria-selected", "true");
  await expect(
    page.locator("#patch").getByText('return "checked"', { exact: true }),
  ).toBeVisible();
  await expect(target).toBeFocused();
  expect(await storedDraftText(page, `reply:${root}`)).toBe(words);
  await page.keyboard.press("Tab");
  await expect(page.locator("#after-files")).toBeFocused();
  await press(page, "g", "i");
  const resumed = page.locator("leaf-text:focus");
  await expect(resumed).toHaveJSProperty("value", words);
  await expect(resumed).toHaveJSProperty("selectionStart", caret);
});

test("tab browsing continues a displaced reply without an annotation overlay", async ({
  page,
  serve,
}) => {
  const source = LONG_PAGE.replace(
    "<p id='p3'>",
    '<lf-diff id="patch" source="review-patch"></lf-diff>' +
      '<a id="after-diff" href="#p3">After the diff</a>' +
      '<a id="second-link" href="#p3">Second link</a><p id="p3">',
  ).replace("<body>", '<body data-annotations="page">');
  const served = await serve(source);
  await served.setData("review-patch", SEAT_DIFF);
  const root = (
    await served.postEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "Can this line return a different value?",
      anchor: {
        element: "patch",
        datum: lineKey("app.py", "new", 'return "new"'),
        source: "review-patch",
      },
    })
  ).id;
  await openPage(page, served.url);
  const inline = page.locator(`lf-diff .lf-page-thread[data-lf-thread="${root}"]`);
  await press(page, "t", "c");
  const words = "I still need to send my answer about that line.";
  await writeField(inline.locator("leaf-text"), words);
  await press(page, "Home", "ArrowRight");
  await served.postEvent({
    kind: "resolve",
    author: "agent",
    agent: "Codex",
    thread: root,
  });
  await told(page);
  await page.keyboard.press("Tab");
  await expect(
    inline.getByRole("button", { name: "Send", exact: true }),
  ).toBeFocused();
  await rendered(page);
  const after = page.locator("#after-diff");
  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press("Tab");
    if (await after.evaluate((node) => node.matches(":focus"))) break;
  }
  await expect(after).toBeFocused();
  await rendered(page);
  await expect(inline.locator("leaf-text")).toBeVisible();
  await served.setData("review-patch", SEAT_DIFF.replace('"new"', '"newer"'));
  await told(page);
  await expect(after).toBeFocused();
  await page.keyboard.press("Tab");
  const second = page.locator("#second-link");
  await expect(second).toBeFocused();
  await waitUntilReady(page);
  await expect(
    page.locator("lf-diff").getByText('return "newer"', { exact: true }),
  ).toBeVisible();
  await expect(inline).toHaveCount(0);
  await expect(second).toBeFocused();
  await expect(page.locator(".lf-margin-preview")).toHaveCount(0);
  await expect(
    page.locator(`${PANEL_THREAD}[data-lf-thread="${root}"]`),
  ).toBeVisible();
  const reply = page.locator(PANEL_REPLY);
  await expect(reply).toBeVisible();
  await expect(reply).toHaveJSProperty("value", words);
  expect(
    await reply.evaluate((node) => {
      const el = node as HTMLTextAreaElement;
      return [el.selectionStart, el.selectionEnd];
    }),
  ).toEqual([1, 1]);
  await reply.focus();
  await sending(page, "the continued reply in the panel", () =>
    page.keyboard.press("Enter"),
  );
  const sent = (await served.readEvents()).at(-1)!;
  expect([sent.kind, sent["parent"], sent["text"]]).toEqual(["reply", root, words]);
});

test("a reply dictated in a card keeps listening as the panel takes its thread", async ({
  page,
  serve,
}) => {
  const { card, reply } = await cardReply(page, serve, FAKE_RECOGNITION);
  await card.locator(".lf-thread-reply .lf-compose-dictate").click();
  await page.waitForFunction(
    () => (window as unknown as FakeRecognizerWindow).lfRecognizers.length === 1,
  );
  const hear = (words: string) =>
    page.evaluate((transcript) => {
      (window as unknown as FakeRecognizerWindow).lfRecognizers[0]!.onresult?.({
        results: [[{ transcript }]],
      });
    }, words);

  await hear("Keep the");
  await expect(reply).toHaveJSProperty("value", "Keep the");

  const field = await narrowed(page);
  await hear("Keep the reaper");
  await expect(field).toHaveJSProperty("value", "Keep the reaper");

  await widened(page);
  await expect(card).toBeVisible();
  await hear("Keep the reaper running");
  await expect(card.locator("leaf-text")).toHaveJSProperty(
    "value",
    "Keep the reaper running",
  );
  expect(
    await page.evaluate(() =>
      (window as unknown as FakeRecognizerWindow).lfRecognizers.map((r) => r.aborted),
    ),
  ).toEqual([false]);
});

test("a picture pasted into a card's reply lands as the panel takes its thread", async ({
  page,
  serve,
}) => {
  const { card, reply } = await cardReply(page, serve);
  await reply.click();
  await page.keyboard.type("Keep the reaper");
  const held = await createRouteQueue(page, "**/api/media");
  await dispatchPaste(reply, solidPng(40, 30, [255, 128, 64]));
  await held.waitFor(1, "the pasted picture");
  await expect(reply).toHaveAttribute("aria-busy", "true");

  const field = await narrowed(page);
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-busy", "true");
  const uploaded = page.waitForResponse((response) =>
    response.url().endsWith("/api/media"),
  );
  await held.pop().continue();
  await uploaded;
  await held.dispose();
  await rendered(page);
  const shelf = page.locator(".lf-fp-field .lf-compose-media-item");
  // One-time read right after rendered(): the page settles only once the image stands in the shelf.
  expect(await shelf.count()).toBe(1);
  await expect(field).not.toHaveAttribute("aria-busy", "true");
  await expect(field).toHaveJSProperty("value", "Keep the reaper");
  expect((await replyDraft(page)).startsWith("Keep the reaper\n\n![Attached image](/media/")).toBe(
    true,
  );

  await widened(page);
  await expect(card).toBeVisible();
  const typed = card.locator("leaf-text");
  await expect(typed).toBeFocused();
  await expect(card.locator(".lf-compose-media-item")).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(card.locator(".lf-compose-media-item")).toHaveCount(0);
  await expect(typed).toHaveJSProperty("value", "Keep the reaper");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await expect(card.locator(".lf-compose-media-item")).toHaveCount(1);
  await expect(typed).toHaveJSProperty("value", "Keep the reaper");
});

test("a picture uploading into a reply put away lets the page settle", async ({
  page,
  serve,
}) => {
  const { card, reply } = await cardReply(page, serve);
  await reply.click();
  await page.keyboard.type("Keep the reaper");
  const held = await createRouteQueue(page, "**/api/media");
  await dispatchPaste(reply, solidPng(40, 30, [255, 128, 64]));
  await held.waitFor(1, "the pasted picture");
  await card.locator(".lf-margin-preview-close").click();
  await expect(card).toBeHidden();
  const uploaded = page.waitForResponse((response) =>
    response.url().endsWith("/api/media"),
  );
  await held.pop().continue();
  await uploaded;
  await held.dispose();
  await rendered(page);
  expect((await replyDraft(page)).startsWith("Keep the reaper\n\n![Attached image](/media/")).toBe(
    true,
  );
  await page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click();
  await expect(card).toBeVisible();
  await expect(card.locator(".lf-compose-media-item")).toHaveCount(1);
});

test("words an input method composes in a card's reply go on into the panel", async ({
  page,
  serve,
}) => {
  const { reply } = await cardReply(page, serve);
  await reply.click();
  await page.keyboard.type("Keep the ");
  const ime = await openDevtools(page);
  try {
    await ime.send("Input.imeSetComposition", {
      text: "にほ",
      selectionStart: 2,
      selectionEnd: 2,
    });
    await expect(reply).toHaveJSProperty("value", "Keep the にほ");

    const field = await narrowed(page);
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", "Keep the にほ");
    await ime.send("Input.insertText", { text: "日本" });
    await expect(field).toHaveJSProperty("value", "Keep the にほ日本");
    expect(await replyDraft(page)).toBe("Keep the にほ日本");
  } finally {
    await ime.detach();
  }
});
