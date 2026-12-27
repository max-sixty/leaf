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
  threadRow,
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
  holdMatching,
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
  appendComment,
  expectClose,
  marginCard,
  markerFor,
  PANEL_REPLY,
  panelThread,
  SEAT_DIFF,
} from "../threads/support.ts";
import {
  anchoredEvents,
  dispatchPaste,
  FAKE_RECOGNITION,
  type FakeRecognizerWindow,
  hideAndShow,
  lineKey,
  press,
  readCaret,
  SAMPLE_PNG,
  seedPanelThreads,
  setCaret,
  storedDraftText,
} from "./helpers.ts";

test.use({ watchShifts: false });

const draftsReplySessions = inPage<typeof DraftsReplySessions>(
  "tests/in_page/drafts_reply_sessions.js",
);

const PANEL = ".lf-floating-panel";

const BUTTONS_AROUND_A_THREAD = leafPage(
  "A thread between buttons",
  '<p><button id="before">Before</button></p>' +
    '<p id="open">Two layers close onto the control that opened them.</p>' +
    '<p><button id="after">After</button></p>',
);

const resolveByAgent = (served: ServedPage, thread: string) =>
  served.appendEvent({
    kind: "resolve",
    author: "agent",
    agent: "Codex",
    thread,
  });

const resolveElsewhere = (served: ServedPage, thread: string) =>
  served.postEvent({ kind: "resolve", thread });

const takeBackElsewhere = (served: ServedPage, comment: string) =>
  served.postEvent({ kind: "undo", undoes: comment });

async function tabUntil(
  page: Page,
  target: Locator,
  key: "Tab" | "Shift+Tab" = "Tab",
  max = 20,
): Promise<void> {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press(key);
    if (await target.evaluate((node) => node.matches(":focus"))) break;
  }
  await expect(target).toBeFocused();
}

async function threadRoot(
  served: ServedPage,
  surface: "panel" | "margin",
): Promise<string> {
  if (surface === "panel") {
    return appendComment(served, "A question about the whole page.");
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
    thread = marginCard(page, root);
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
  return (surface === "panel" ? page.locator(".lf-fp-field") : thread).getByRole(
    "button",
    { name: "Send", exact: true },
  );
}

async function openedByAClick(page: Page, serve: ServeFixture, threads: number) {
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

async function serveDiffReply(
  page: Page,
  serve: ServeFixture,
  options: {
    readonly html: string;
    readonly patch?: string;
    readonly packages?: readonly string[];
  },
) {
  const served = await serve(
    options.html,
    options.packages ? { packages: options.packages } : undefined,
  );
  await served.setData("review-patch", options.patch ?? SEAT_DIFF);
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
  return { served, root, inline };
}

async function cardReply(page: Page, serve: ServeFixture, initScript?: string) {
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

async function cardReplyUploading(page: Page, serve: ServeFixture) {
  const { card, reply } = await cardReply(page, serve);
  await reply.click();
  await page.keyboard.type("Keep the reaper");
  const held = await holdMatching(page, () => true, "**/api/media");
  await dispatchPaste(reply, SAMPLE_PNG);
  const uploadRoute = await held.next();
  return { card, reply, held, uploadRoute };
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

const readInlineReply = (page: Page, bounded: boolean) =>
  page.evaluate((isBounded) => {
    const scroller = isBounded
      ? document.querySelector("#reader")!
      : document.scrollingElement!;
    return {
      scroll: scroller.scrollTop,
      reply: document.querySelector("#jobs leaf-text")!.getBoundingClientRect().top,
      thread: document.querySelector("#jobs .lf-page-thread")!.getBoundingClientRect()
        .top,
    };
  }, bounded);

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
    const reply = page.locator("#jobs .lf-page-thread leaf-text");
    await reply.click();
    await reply.evaluate((input, isBounded) => {
      const scroller = isBounded
        ? document.querySelector("#reader")!
        : document.scrollingElement!;
      const top = isBounded ? scroller.getBoundingClientRect().top : 0;
      scroller.scrollBy(0, input.getBoundingClientRect().top - top - 55);
    }, bounded);
    await scrollSettled(page);
    const before = await readInlineReply(page, bounded);
    const topLimit = bounded ? (await page.locator("#reader").boundingBox())!.y : 0;
    expect(before.thread).toBeLessThan(topLimit);
    await expect(reply).toBeFocused();
    await page.keyboard.type("A");
    await roundTrip(page);
    const after = await readInlineReply(page, bounded);
    expectClose(after.scroll, before.scroll, 1);
    expectClose(after.reply, before.reply, 1);
  });
}

test("clicking a visible reply preserves the thread reading", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const [root] = seedPanelThreads(served, 1, 0);
  await openPage(page, served.url);
  const view = await openPanelThread(page, root!);
  const place = await view.evaluate((container) => {
    container.scrollTop = 70;
    return container.scrollTop;
  });
  expect(place).toBe(70);
  const field = page.locator(PANEL_REPLY);
  await field.click();
  await expect(field).toBeFocused();
  expect(await view.evaluate((container) => container.scrollTop)).toBe(place);
});

test("clicking a message widget's input keeps its focus and thread reading", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = appendComment(served, "Review the patch.");
  served.appendEvent({
    kind: "reply",
    author: "agent",
    parent: root,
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
      parent: root,
      revision: 1,
      text: `Another turn ${index}. ${"Long enough to wrap. ".repeat(6)}`,
    });
  }
  await openPage(page, served.url);
  const view = await openPanelThread(page, root);
  const diffSearch = view.locator("lf-diff .lf-diff-search input");
  await expect(diffSearch).toBeVisible();
  await view.evaluate((container) => {
    const input = container.querySelector("lf-diff .lf-diff-search input")!;
    container.scrollTop +=
      input.getBoundingClientRect().top - container.getBoundingClientRect().top - 40;
  });
  await scrollSettled(page, PANEL_THREAD);
  const beforeClick = await view.evaluate((container) => container.scrollTop);
  expect(beforeClick).toBeGreaterThan(0);
  expect(
    await view.evaluate((container) => {
      const input = container.querySelector("lf-diff .lf-diff-search input")!;
      return input.getBoundingClientRect().top > container.getBoundingClientRect().top;
    }),
  ).toBe(true);
  await diffSearch.click();
  await expect(diffSearch).toBeFocused();
  expect(await view.evaluate((container) => container.scrollTop)).toBe(beforeClick);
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
    resolveByAgent(served, root);
    await told(page);
    await expect(field).toBeFocused();

    const held = await holdMatching(page, () => true);
    await page.keyboard.press("ControlOrMeta+Enter");
    const requestRoute = await held.next();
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
    await held.release();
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
    resolveByAgent(served, root);
    await told(page);
    await rendered(page);
    expect(await draftsReplySessions.call("replyEditing", page, root)).toBe(false);
    await expectResolved(page, surface, card, true);
    await expect(field).not.toBeFocused();
    expect(await storedDraftText(page, `reply:${root}`)).toBe(nextWords);
    await other.press("ControlOrMeta+a");
    await other.press("Backspace");
    await expect(field).toHaveJSProperty("value", "");
    await page.keyboard.press("Escape");
    await expect(field).toBeHidden();
    await expect(markerFor(page, "p3")).toHaveCount(0);
  });
}

for (const [how, threads, take] of [
  ["the agent resolves its thread, of three", 3, resolveByAgent],
  ["the agent resolves its thread", 1, resolveByAgent],
  ["another window resolves its thread", 1, resolveElsewhere],
  ["another window takes back its comment", 1, takeBackElsewhere],
] as const) {
  test(
    `a reply begun after ${how} is kept`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const { served, card, box, roots } = await openedByAClick(page, serve, threads);
      const thread = card.locator(".lf-page-thread");
      await take(served, roots[0]!);
      await told(page);
      await rendered(page);
      if (take !== takeBackElsewhere)
        await expect(thread).toHaveAttribute("data-lf-resolved", "");
      await expect(thread).toHaveAttribute("data-lf-thread", roots[0]!);
      await expect(box).toBeFocused();
      await page.keyboard.type("Really, thank you");
      await expect(box).toHaveJSProperty("value", "Really, thank you");
      await sending(page, "the reply", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );
      await expect(thread).not.toHaveAttribute("data-lf-resolved", "");
      const reply = (await served.readEvents()).at(-1)!;
      expect([reply.kind, reply["parent"], reply["text"]]).toEqual([
        "reply",
        roots[0],
        "Really, thank you",
      ]);
    },
  );
}

test("a reply box in the panel stays as its thread is resolved and its comment taken back", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await threadRoot(served, "panel");
  await openPage(page, served.url);
  await openPanelThread(page, root);
  const field = page.locator(PANEL_REPLY);
  await expect(field).toBeFocused();
  resolveByAgent(served, root);
  await told(page);
  await takeBackElsewhere(served, root);
  await told(page);
  await rendered(page);
  await expect(field).toBeFocused();
  await page.keyboard.type("Really, thank you");
  await expect(field).toHaveJSProperty("value", "Really, thank you");
});

test("a reply box on a diff's line stays as its thread is resolved while the user is away", async ({
  page,
  serve,
}) => {
  const { served, root, inline } = await serveDiffReply(page, serve, {
    html: leafPage(
      "A patch",
      '<h1>A patch</h1><lf-diff id="patch" source="review-patch"></lf-diff>',
    ),
  });
  const field = inline.locator("leaf-text");
  await (await threadRow(page, root)).click();
  await expect(field).toBeFocused();
  await resolveElsewhere(served, root);
  await hideAndShow(page);
  await told(page);
  await rendered(page);
  await expect(inline).toHaveAttribute("data-lf-resolved", "");
  await expect(field).toBeFocused();
  await page.locator("h1").click();
  await expect(page.locator(".lf-resolved-threads")).toContainText("Resolved");
  await expect(inline).toBeHidden();
});

test("the user's undo takes a card they are only reading with its comment", async ({
  page,
  serve,
}) => {
  const { served, card, box, roots } = await openedByAClick(page, serve, 1);
  await page.keyboard.press("Escape");
  await expect(box).not.toBeFocused();
  resolveByAgent(served, roots[0]!);
  await told(page);
  await expect(card.locator(".lf-page-thread")).toHaveAttribute("data-lf-resolved", "");
  await sending(page, "the undo", () => page.keyboard.press("ControlOrMeta+z"));
  await expect(card).toBeHidden();
});

test("a card kept as the agent resolves its thread goes once the user leaves it", async ({
  page,
  serve,
}) => {
  const { served, card, box, roots } = await openedByAClick(page, serve, 1);
  resolveByAgent(served, roots[0]!);
  await told(page);
  await expect(card.locator(".lf-page-thread")).toHaveAttribute("data-lf-resolved", "");
  await expect(box).toBeFocused();
  expect(await draftsReplySessions.call("replyEditing", page, roots[0]!)).toBe(false);
  await page.keyboard.press("Escape");
  await expect(box).not.toBeFocused();
  await expect(card).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await expect(page.locator('.lf-margin-marker[data-lf-kinds="comment"]')).toHaveCount(
    0,
  );
});

for (const surface of ["panel", "margin"] as const) {
  test(
    `a reply being typed stays as its comment is taken back elsewhere (${surface})`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(LONG_PAGE, {
        events: anchoredEvents([["p3", "Is this right?"]]),
      });
      const root = await threadRoot(served, surface);
      await openPage(page, served.url);
      const { field } = await openReply(page, surface, root);
      await page.keyboard.type("It says ");
      await served.postEvent({ kind: "undo", undoes: root });
      await told(page);
      await rendered(page);
      await expect(field).toBeFocused();
      await page.keyboard.type("two short");
      await expect(field).toHaveJSProperty("value", "It says two short");
      // The draft's settling can be read before the state that holds the reply.
      const answered = Promise.withResolvers<void>();
      await page.route("**/api/event", async (route) => {
        const response = await route.fetch();
        await answered.promise;
        await route.fulfill({ response });
      });
      await page.route("**/api/state*", async (route) => {
        await answered.promise;
        await route.continue();
      });
      const settled = page.waitForResponse("**/api/drafts*");
      await page.keyboard.press("ControlOrMeta+Enter");
      await (await settled).finished();
      await rendered(page);
      const messages = page
        .locator(surface === "panel" ? PANEL_THREAD : ".lf-margin-preview")
        .locator(".lf-msg");
      await expect(messages).toContainText([/bit|page/, "It says two short"]);
      answered.resolve();
      await expect(messages).toContainText(["Deleted", "It says two short"]);
      const reply = (await served.readEvents()).at(-1)!;
      expect([reply.kind, reply["parent"], reply["text"]]).toEqual([
        "reply",
        root,
        "It says two short",
      ]);
    },
  );
}

test("a comment taken back under a reply goes once the user leaves the reply", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, {
    events: anchoredEvents([["p3", "Is this right?"]]),
  });
  const root = await threadRoot(served, "margin");
  await openPage(page, served.url);
  const held = await holdMatching(page, () => true);
  await page.keyboard.press("ControlOrMeta+z");
  const undo = await held.next();
  const { thread, field } = await openReply(page, "margin", root);
  await page.keyboard.type("It says ");
  await undo.continue();
  await held.release();
  await told(page);
  await rendered(page);
  await expect(field).toBeFocused();
  await page.keyboard.type("two short");
  await expect(field).toHaveJSProperty("value", "It says two short");
  await page.locator("h1").click();
  await expect(thread).toBeHidden();
  await expect(markerFor(page, "p3")).toHaveAttribute("data-lf-kinds", "draft");
  expect(await storedDraftText(page, `reply:${root}`)).toBe("It says two short");
});

for (const how of ["press", "type", "c", "tab"] as const) {
  test(`the user's own act in an opened box begins their reply (${how})`, async ({
    page,
    serve,
  }) => {
    const { served, card, box, roots } = await openedByAClick(page, serve, 1);
    const thread = card.locator(".lf-page-thread");
    if (how === "press") {
      await box.click();
    } else if (how === "type") {
      await page.keyboard.type("Words");
      await expect(box).toHaveJSProperty("value", "Words");
    } else {
      await page.keyboard.press("Escape");
      await expect(thread).toBeFocused();
      if (how === "c") {
        await page.keyboard.press("c");
      } else {
        await tabUntil(page, box);
      }
    }
    await expect(box).toBeFocused();
    resolveByAgent(served, roots[0]!);
    await told(page);
    await rendered(page);
    await expect(thread).toHaveAttribute("data-lf-resolved", "");
    await expect(box).toBeFocused();
    if (how === "type") {
      await expect(box).toHaveJSProperty("value", "Words");
    }
  });
}

test("a tab within an empty reply begins no reply", async ({ page, serve }) => {
  const { box, roots } = await openedByAClick(page, serve, 1);
  await page.keyboard.press("Tab");
  await expect(box).not.toBeFocused();
  expect(
    await box.evaluate(
      (el) => el.closest(".lf-comment-box")?.contains(document.activeElement) ?? false,
    ),
  ).toBe(true);
  await page.keyboard.press("Shift+Tab");
  await expect(box).toBeFocused();
  expect(await draftsReplySessions.call("replyEditing", page, roots[0]!)).toBe(false);
});

test("typing in the box an opening left keeps its reply through resolution", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, {
    events: anchoredEvents([["p3", "Paragraph 3."]]),
  });
  const root = await threadRoot(served, "margin");
  await openPage(page, served.url);
  await markerFor(page, "p3").click();
  const card = marginCard(page, root);
  const field = card.locator("leaf-text");
  await expect(field).toBeFocused();
  await rendered(page);
  const words = "A reply, typed without leaving the box.";
  await page.keyboard.type(words);
  await expect(field).toHaveJSProperty("value", words);
  resolveByAgent(served, root);
  await told(page);
  await rendered(page);
  await expectResolved(page, "margin", card, true);
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", words);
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
    await setCaret(field, 5);
    if (resolution === "user") {
      await sending(page, "the deliberate resolution", () =>
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click(),
      );
    } else {
      if (resolution === "inactive-agent") {
        await page.keyboard.press("Escape");
        expect(takeBrowserErrors(page)).toEqual([]);
      }
      resolveByAgent(served, root);
      await told(page);
    }

    if (resolution === "active-agent") {
      await expect(field).toBeVisible();
      await expect(field).toBeFocused();
      await expect(field).toHaveJSProperty("value", words);
      expect(await readCaret(field)).toEqual([5, 5]);
      await page.keyboard.press("Escape");
    }
    if (resolution === "user") {
      await expect(panelThread(page, root)).toHaveCount(0);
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
    resolveByAgent(served, root);
    await told(page);

    if (continuation === "clear") {
      await field.press("ControlOrMeta+a");
      await field.press("Backspace");
      await rendered(page);
      await expect(field).toBeVisible();
      await expect(field).toBeFocused();
      await expect(field).toHaveJSProperty("value", "");
      await field.press("Escape");
      await expect(field).not.toBeFocused();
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
    const marker = markerFor(page, "open");
    await marker.click();
    const card = page.locator(".lf-margin-preview");
    const reply = textField(card, { name: "Reply", exact: true });
    await reply.click();
    const words = "the words typed";
    await page.keyboard.type(words);
    for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowLeft");
    expect(await readCaret(reply)).toEqual([10, 10]);

    if (leave === "shift-tab") {
      await tabUntil(page, page.locator("#after"), "Shift+Tab", 10);
      await tabUntil(page, page.locator(".lf-margin-preview leaf-text"), "Tab", 10);
    } else {
      await page.keyboard.press("Escape");
      await expect(card.locator(".lf-page-thread")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(card).toBeHidden();
      await marker.click();
    }
    await expect(reply).toBeFocused();
    await expect(reply).toHaveJSProperty("value", words);
    expect(await readCaret(reply)).toEqual([10, 10]);
  });
}

test("send follows a reply composition whose diff outlet disappears", async ({
  page,
  serve,
}) => {
  const { served, root, inline } = await serveDiffReply(page, serve, {
    html: LONG_PAGE.replace(
      "<p id='p3'>",
      '<lf-diff id="patch" source="review-patch"></lf-diff><p id="p3">',
    ),
  });
  const words = "I still need to send my answer about that line.";
  await writeField(inline.locator("leaf-text"), words);
  resolveByAgent(served, root);
  await told(page);
  await page.keyboard.press("Tab");
  await expect(inline.getByRole("button", { name: "Send", exact: true })).toBeFocused();
  await rendered(page);
  await served.setData("review-patch", SEAT_DIFF.replace('"new"', '"newer"'));
  await told(page);
  await expect(inline).toHaveCount(0);
  const card = marginCard(page, root);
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
  const { inline } = await serveDiffReply(page, serve, {
    html: LONG_PAGE.replace(
      "<p id='p3'>",
      '<details id="fold" open><summary>The patch</summary>' +
        '<lf-diff id="patch" source="review-patch"></lf-diff></details><p id="p3">',
    ),
  });
  const mark = page.locator(".lf-fp-icon");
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
    const { served, root, inline } = await serveDiffReply(page, serve, {
      html: LONG_PAGE.replace(
        "<p id='p3'>",
        '<lf-diff id="patch" source="review-patch"></lf-diff><a id="after-diff" href="#p3">After the diff</a><p id="p3">',
      ),
    });
    let words = "I still need to send my answer about that line.";
    await writeField(inline.locator("leaf-text"), words);
    if (cleared) {
      await press(page, "ControlOrMeta+a", "Backspace");
      words = "";
    }
    if (resolved) {
      resolveByAgent(served, root);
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
    await tabUntil(page, after);
    await rendered(page);
    await expect(inline.locator("leaf-text")).toBeVisible();
    await served.setData("review-patch", SEAT_DIFF.replace('"new"', '"newer"'));
    await told(page);
    await expect(
      page.locator("lf-diff").getByText('return "newer"', { exact: true }),
    ).toBeVisible();
    await expect(inline).toHaveCount(0);
    await expect(after).toBeFocused();
    const card = marginCard(page, root);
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
  const { root, inline } = await serveDiffReply(page, serve, {
    html: leafPage(
      "Review files beside a reply",
      '<h1>Review the patch</h1><lf-diff id="patch" source="review-patch" ' +
        'view="file"></lf-diff>' +
        '<lf-file-tree id="files" for="patch"></lf-file-tree>' +
        '<a id="after-files" href="#patch">Back to the patch</a>',
    ),
    patch,
    packages: ["diff", "file-tree"],
  });
  const reply = inline.locator("leaf-text");
  const words = "Keep this draft while I inspect the test.";
  await writeField(reply, words);
  await press(page, "Home", "ArrowRight");
  const [caret] = await readCaret(reply);
  const first = page.locator("#files").getByRole("treeitem").first();
  await tabUntil(page, first);
  await page.keyboard.press("End");
  const target = page.locator("#files").getByRole("treeitem", { name: /^tests\.py,/ });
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
  const { served, root, inline } = await serveDiffReply(page, serve, {
    html: LONG_PAGE.replace(
      "<p id='p3'>",
      '<lf-diff id="patch" source="review-patch"></lf-diff>' +
        '<a id="after-diff" href="#p3">After the diff</a>' +
        '<a id="second-link" href="#p3">Second link</a><p id="p3">',
    ).replace("<body>", '<body data-annotations="page">'),
  });
  await press(page, "t", "c");
  const words = "I still need to send my answer about that line.";
  await writeField(inline.locator("leaf-text"), words);
  await press(page, "Home", "ArrowRight");
  resolveByAgent(served, root);
  await told(page);
  await page.keyboard.press("Tab");
  await expect(inline.getByRole("button", { name: "Send", exact: true })).toBeFocused();
  await rendered(page);
  const after = page.locator("#after-diff");
  await tabUntil(page, after);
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
  await expect(panelThread(page, root)).toBeVisible();
  const reply = page.locator(PANEL_REPLY);
  await expect(reply).toBeVisible();
  await expect(reply).toHaveJSProperty("value", words);
  expect(await readCaret(reply)).toEqual([1, 1]);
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
  const { card, reply, held, uploadRoute } = await cardReplyUploading(page, serve);
  await expect(reply).toHaveAttribute("aria-busy", "true");

  const field = await narrowed(page);
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-busy", "true");
  const uploaded = page.waitForResponse(
    (response) => response.request() === uploadRoute.request(),
  );
  await uploadRoute.continue();
  await uploaded;
  await held.release();
  await rendered(page);
  const shelf = page.locator(".lf-fp-field .lf-compose-media-item");
  // One-time read right after rendered(): the page settles only once the image stands in the shelf.
  expect(await shelf.count()).toBe(1);
  await expect(field).not.toHaveAttribute("aria-busy", "true");
  await expect(field).toHaveJSProperty("value", "Keep the reaper");
  expect(
    (await replyDraft(page)).startsWith("Keep the reaper\n\n![Attached image](/media/"),
  ).toBe(true);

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
  const { card, held, uploadRoute } = await cardReplyUploading(page, serve);
  await card.locator(".lf-margin-preview-close").click();
  await expect(card).toBeHidden();
  const uploaded = page.waitForResponse(
    (response) => response.request() === uploadRoute.request(),
  );
  await uploadRoute.continue();
  await uploaded;
  await held.release();
  await rendered(page);
  expect(
    (await replyDraft(page)).startsWith("Keep the reaper\n\n![Attached image](/media/"),
  ).toBe(true);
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
