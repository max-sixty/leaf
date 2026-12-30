/** A package that draws the page's threads itself, as the feature gallery's conversation
 *  workspace does: the native messages in it, the routes that reach it, what it holds
 *  back from the user's reading, and the hand-over when it is replaced or fails. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type * as LeafCommands from "../../../in_page/leaf_commands.ts";
import type * as PackageReader from "../../../in_page/package_reader.ts";
import type * as VersionPicker from "../../../in_page/version_picker.ts";
import {
  boxOf,
  openQuestions,
  openThreads,
  PANEL_THREAD,
  textField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage, routeInPageModules } from "../../harness/in-page.ts";
import { leafPage, type SeedEvent } from "../../harness/serve.ts";
import {
  holdMatching,
  openPage,
  panelSettled,
  pressVisible,
  rendered,
  resized,
  sending,
  tabOnto,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";
import { expectPreviewWords } from "../startup/helpers.ts";
import { SEATED_QUESTION_PAGE } from "../threads/support.ts";
import {
  boundary,
  emptyWidget,
  holdingNextEvent,
  packageWorkspace,
  refuseEvent,
  workspacePage,
} from "./helpers.ts";

const commands = inPage<typeof LeafCommands>("tests/in_page/leaf_commands.js");
const PACKAGE_READER = "tests/in_page/package_reader.js";
const packageReader = inPage<typeof PackageReader>(PACKAGE_READER);
const versionPicker = inPage<typeof VersionPicker>("tests/in_page/version_picker.js");

const LONG_EDIT = {
  kind: "edit",
  author: "agent",
  message: "answer",
  text: "A much longer edited answer. ".repeat(25),
} as const;

interface TextField extends HTMLElement {
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly selectionDirection: string;
  setSelectionRange(start: number, end: number, direction: "backward"): void;
}
const selectBackward = (node: Element, [start, end]: readonly [number, number]) =>
  (node as TextField).setSelectionRange(start, end, "backward");
const selectionIn = (node: Element) => {
  const field = node as TextField;
  return [field.selectionStart, field.selectionEnd, field.selectionDirection];
};

const workspaceOf = (page: Page) => {
  const workspace = page.locator("#workspace");
  const press = (name: string) =>
    workspace.getByRole("button", { name, exact: true }).click();
  return {
    workspace,
    press,
    openAnswered: () => press("Keep it concise."),
    reply: textField(workspace, { name: "Reply", exact: true }),
    words: workspace.locator('[data-lf-event="answer"] .lf-msg-text'),
  };
};

/** Press the page's heading, which takes the user to the work item `work`. */
async function goToWork(page: Page, heading: string, work: string): Promise<void> {
  const control = page.getByRole("heading", { name: heading });
  await commands.call("goToWorkOnPress", control, work);
  await pressVisible(page, control);
  await commands.call("pressRan", page);
}

for (const surface of ["margin", "outlet"] as const) {
  test(`a thread in the ${surface === "margin" ? "margin card" : "seat"} holds its message's live widgets`, async ({
    page,
    serve,
  }) => {
    const outlet = surface === "outlet";
    const served = await serve(
      outlet
        ? SEATED_QUESTION_PAGE
        : leafPage("Native reply", '<h1>Native reply</h1><p id="notes">Notes</p>'),
      {
        events: [
          {
            id: "native-thread",
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Which channel?",
            anchor: { element: outlet ? "jobs" : "notes" },
          },
          {
            id: "native-message",
            kind: "reply",
            author: "agent",
            revision: 1,
            parent: "native-thread",
            text:
              "Choose a channel.\n\n" +
              '<lf-options id="native-channel"><lf-option id="native-email">Email</lf-option></lf-options>',
          },
        ],
      },
    );
    await openPage(page, served.url);
    if (!outlet)
      await page
        .getByRole("button", { name: /Thread, Your turn/ })
        .first()
        .click();
    const thread = page.locator(
      outlet
        ? '#jobs .lf-page-thread[data-lf-thread="native-thread"]'
        : ".lf-margin-thread",
    );
    await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
    const email = thread.locator(
      '.lf-msg[data-lf-message="native-message"] #native-email',
    );
    await expect(email).toBeVisible();
    await sending(page, "the answer in the message", () => email.click());
    await expect(email.getByRole("checkbox")).toBeChecked();
  });
}

test("travel to a question draws its own message in a reader that shows one at a time", async ({
  page,
  serve,
}) => {
  const turn = (id: string, extra: Partial<SeedEvent> = {}): SeedEvent => ({
    id,
    attempt: `key-${id}`,
    kind: "reply",
    author: "agent",
    revision: 1,
    parent: "root",
    text: `The ${id} turn.`,
    ...extra,
  });
  const served = await serve(
    leafPage(
      "Selective message reader",
      '<h1>Selective message reader</h1><lf-message-reader id="reader"></lf-message-reader>',
    ),
    {
      files: pageWidgets(
        { "lf-message-reader": emptyWidget() },
        { "lf-message-reader.js": widgetFixture("primary-message-reader") },
      ),
      events: [
        turn("root", { kind: "comment", parent: undefined }),
        turn("middle", {
          text:
            "The middle turn.\n\n" +
            '<lf-options id="channel"><lf-option id="email">Email</lf-option></lf-options>',
        }),
        turn("last"),
      ],
    },
  );
  await openPage(page, served.url);
  const reader = page.locator("#reader");
  await expect(reader.locator('.lf-msg[data-lf-event="root"]')).toBeVisible();
  await expect(reader.locator("#channel")).toHaveCount(0);
  await goToWork(page, "Selective message reader", "widget:channel");
  await expect(reader).toHaveAttribute("data-message", "key-middle");
  await expect(reader.locator('.lf-msg[data-lf-event="middle"]')).toBeVisible();
  const email = reader.locator("#email");
  await expect(email).toBeInViewport();
  await sending(page, "the answer in its own message", () => email.click());
  await expect(email.getByRole("checkbox")).toBeChecked();
});

test("a multiple choice counts as answered only once the user is done", async ({
  page,
  serve,
}) => {
  const served = await packageWorkspace(serve);
  await served.appendEvent({
    id: "partial-question",
    kind: "comment",
    author: "agent",
    revision: 1,
    text:
      "Which extras?\n\n" +
      '<lf-options id="extras" multiple><lf-option id="extra-chat" selected>Chat</lf-option></lf-options>',
  });
  await openPage(page, served.url);
  const { workspace, press } = workspaceOf(page);
  const counts = workspace.locator(".counts");
  const questions = workspace
    .locator('[data-lf-scroll="questions"]')
    .getByRole("button");
  await press("Which extras? Chat");
  await expect(workspace.locator("#extra-chat").getByRole("checkbox")).toBeChecked();
  await expect(counts).toHaveText("2 questions");
  await expect(questions).toHaveCount(2);
  await sending(page, "the selected extras", () =>
    workspace
      .locator("#extras")
      .getByRole("button", { name: "Done", exact: true })
      .click(),
  );
  await expect(counts).toHaveText("1 question · 1 answered · Chat");
  await expect(questions).toHaveCount(1);
});

for (const width of [1440, 390])
  test.describe(() => {
    test.use({
      viewport: { width, height: 900 },
      hasTouch: width < 500,
      isMobile: width < 500,
    });

    test(`a reader ${width}px wide keeps a draft and widgets across its views, and one reply answers two questions`, async ({
      page,
      serve,
    }) => {
      const served = await packageWorkspace(serve);
      for (const text of ["Should it stay concise?", "When should it send?"])
        await served.appendEvent({
          kind: "reply",
          author: "agent",
          revision: 1,
          parent: "opening",
          text,
          question: true,
        });
      await openPage(page, served.url);
      const { workspace, press, openAnswered, reply } = workspaceOf(page);
      const email = workspace.locator("lf-option#email");
      await expect(email).toBeVisible();
      if (width < 500) {
        // Playwright's own scroll before a click is no user's to the shift watcher.
        await workspace.locator(".reader").hover();
        await page.mouse.wheel(0, 100);
      }
      await sending(page, "the answer", () => email.getByRole("checkbox").click());
      await openAnswered();
      await writeField(reply, "A shared draft");
      await press("Feed");
      await expect(reply).toHaveJSProperty("value", "A shared draft");
      await press("Shelf");
      await expect(email.getByRole("checkbox")).toBeChecked();
      await expect(reply.last()).toHaveJSProperty("value", "A shared draft");
      await sending(page, "the retained reply", () =>
        reply.last().press("Control+Enter"),
      );
      await expect(
        workspace.getByText("A shared draft", { exact: true }),
      ).toBeVisible();
      await expect(workspace.locator(".counts")).toHaveText(
        "0 questions · 3 answered · Email",
      );
    });
  });

test("a reader that fails gives its threads to the panel", async ({ page, serve }) => {
  const view = "  view: (h) =>\n    ConversationWorkspace(";
  const served = await packageWorkspace(serve, {
    editModule: (module) => {
      expect(module, "the workspace no longer draws its widget here").toContain(view);
      return module.replace(
        view,
        "  view: (h) =>\n" +
          "    globalThis.failReader\n" +
          '      ? (() => { throw new Error("Deliberate primary failure"); })()\n' +
          "      : ConversationWorkspace(",
      );
    },
  });
  await openPage(page, served.url);
  const { workspace } = workspaceOf(page);
  await expect(workspace.locator("lf-option#email")).toBeVisible();
  // The widget draws again as a new conversation reaches it, and fails.
  await page.evaluate(() => {
    Object.assign(window, { failReader: true });
  });
  await served.appendEvent({
    id: "later-conversation",
    kind: "comment",
    author: "agent",
    revision: 1,
    text: "One more thing to settle.",
  });
  await told(page);
  await expect(workspace.locator(".lf-error")).toContainText(
    "Deliberate primary failure",
  );
  await consumeBrowserErrors(
    page,
    '<lf-conversation-workspace id="workspace"> failed: Deliberate primary failure',
  );
  await openQuestions(page);
  await page
    .locator('.lf-floating-panel [data-lf-question-id="widget:channel-options"]')
    .getByRole("button", { name: "Show", exact: true })
    .click();
  await panelSettled(page, true, "thread");
  const email = page.locator(PANEL_THREAD).locator("lf-option#email");
  await expect(email).toBeVisible();
  const box = email.getByRole("checkbox");
  await expect(box).toBeVisible();
  await sending(page, "the answer in the panel", () => box.click());
  await expect(box).toBeChecked();
});

test("Questions and Threads take the user to the reader that holds the thread", async ({
  page,
  serve,
}) => {
  await openPage(page, (await packageWorkspace(serve)).url);
  await resized(page, 693, 900);
  const { workspace, openAnswered } = workspaceOf(page);
  const email = workspace.locator("lf-option#email");

  await test.step("the question's work item", async () => {
    await openAnswered();
    await goToWork(page, "Package reader", await boundary.call("askedByWidget", page));
    await expect(email).toBeVisible();
    // The widget stands in the document's own tree, inside the reader.
    expect(
      await page.evaluate(() =>
        document
          .querySelector("#workspace")!
          .contains(document.querySelector("#email")),
      ),
    ).toBe(true);
    await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
  });

  await test.step("the thread's row in Threads", async () => {
    await openAnswered();
    await openThreads(page);
    await page.locator('.lf-fp-thread[data-lf-key="channel-question"]').click();
    await panelSettled(page, false);
    const asked = workspace.locator('.lf-msg[data-lf-event="channel-question"] #email');
    await expect(asked).toBeInViewport();
    await expect(asked.getByRole("checkbox")).toBeVisible();
    await sending(page, "the answer in the reader", () => asked.click());
    await expect(asked.getByRole("checkbox")).toBeChecked();
  });
});

test("a Tab during travel to a reader keeps its focus and adds no history", async ({
  page,
  serve,
}) => {
  // The reader's module imports the test's before it registers.
  await routeInPageModules(page);
  const served = await packageWorkspace(serve, {
    editModule: (module) =>
      `await import(new URL("/__lf_in_page/${PACKAGE_READER}", location.href)).then((module) => module.exposeReader());\n${module}`,
  });
  await openPage(page, served.url);
  const history = () => page.evaluate(() => window.history.length);
  const focused = () =>
    page.evaluateHandle(() => {
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement)
        active = active.shadowRoot.activeElement;
      return active;
    });
  const entries = await history();
  await packageReader.call("holdNextReveal", page);
  await boundary.call("openReply", page, "opening", true);
  await packageReader.waitFor("revealAsked", page);
  await page.keyboard.press("Tab");
  const newer = await focused();
  await packageReader.call("releaseReveal", page);
  expect(await boundary.call("replyOpened", page)).toBe(false);
  expect(await history()).toBe(entries);
  expect(
    await page.evaluate(([now, then]) => now === then, [await focused(), newer]),
  ).toBe(true);
});

test("a refused conversation gives its words back ahead of any written since", async ({
  page,
  serve,
}) => {
  await openPage(page, (await packageWorkspace(serve)).url);
  const { workspace, press } = workspaceOf(page);
  const field = workspace.getByRole("textbox", { name: "New conversation" });
  const held = await holdMatching(page, () => true);
  for (const later of [null, "A later draft"])
    await test.step(later ? "over a later draft" : "into an empty box", async () => {
      await field.fill("Refused conversation");
      await press("Start conversation");
      const creation = await held.next();
      await expect(field).toHaveValue("");
      if (later) await field.fill(later);
      await refuseEvent(creation, "Deliberate creation refusal");
      await expect(field).toHaveValue(
        later ? `Refused conversation ${later}` : "Refused conversation",
      );
    });
  expect(held.pending).toBe(0);
  await held.release();
});

for (const mode of ["Conversation", "Feed"] as const) {
  test(`a reader holds remote changes until the user opens them (${mode})`, async ({
    page,
    serve,
  }) => {
    const served = await packageWorkspace(serve);
    await openPage(page, served.url);
    const { workspace, press, openAnswered, reply, words } = workspaceOf(page);
    const draft = "Keep this draft while updates wait.";
    const later = workspace.locator('[data-lf-event="later-answer"]');
    await openAnswered();
    await press(mode);
    await reply.click();
    await writeField(reply, draft);
    expect(await boundary.call("readsWithin", reply, ".reader")).toBe(true);
    await reply.evaluate(selectBackward, [2, 8] as const);
    const message = (await workspace
      .locator('[data-lf-event="answer"]')
      .elementHandle())!;
    const reader = await workspace
      .locator(".reader")
      .evaluateHandle((node) => [...node.children]);
    const before = await boxOf(reply);
    await rendered(page);
    await served.appendEvent(LONG_EDIT);
    await served.appendEvent({
      id: "later-answer",
      kind: "reply",
      author: "agent",
      revision: 1,
      parent: "opening",
      text: "A later turn.",
    });
    await told(page);

    await expect(words).toHaveText("One paragraph.");
    await expect(later).toHaveCount(0);
    expect(
      await reader.evaluate((nodes) => {
        const now = [...document.querySelector("#workspace .reader")!.children];
        return now.length === nodes.length && now.every((node, i) => node === nodes[i]);
      }),
    ).toBe(true);
    await expect(reply).toBeFocused();
    await expect(reply).toHaveJSProperty("value", draft);
    expect(await reply.evaluate(selectionIn)).toEqual([2, 8, "backward"]);
    expect(await boxOf(reply)).toEqual(before);
    // Leaf tells the package the reading it shows, which holds the reply back.
    const toldOf = (id: string) =>
      packageReader.call("toldOf", page, "workspace", "opening", id);
    expect(await toldOf("answer")).toBe(true);
    expect(await toldOf("later-answer")).toBe(false);

    const notice = workspace.getByRole("button", { name: "2 new", exact: true });
    await expectPreviewWords(notice, "1 new reply · 1 message edited");
    await notice.click();
    await expect(later).toContainText("A later turn.");
    await expect(words).toContainText("A much longer edited answer.");
    expect(
      await message.evaluate(
        (node) =>
          node === document.querySelector('#workspace [data-lf-event="answer"]'),
      ),
    ).toBe(true);
    await expect(notice).toHaveCount(0);
    await packageReader.waitFor("toldOf", page, [
      "workspace",
      "opening",
      "later-answer",
    ]);
    await expect(reply).toHaveJSProperty("value", draft);
    await rendered(page);
  });
}

test("a revision that replaces the reader carries its draft, caret and widgets", async ({
  page,
  serve,
}) => {
  const served = await packageWorkspace(serve);
  await openPage(page, served.baseUrl);
  const { workspace, openAnswered, reply: editor } = workspaceOf(page);
  const original = (await workspace.elementHandle())!;
  const openedAt = await page.evaluate(() => performance.timeOrigin);
  const words = "Keep this unfinished answer across the revision.";
  await openAnswered();
  await writeField(editor, words);
  await editor.evaluate(selectBackward, [2, 8] as const);
  await served.publish(
    2,
    workspacePage(
      '<p id="notes">Revised announcement notes</p><lf-conversation-workspace id="replacement"></lf-conversation-workspace>',
    ),
    "Replace the reader owner while retaining its conversations",
  );
  await told(page);
  // Open latest, run without taking the editor's focus, as a press on it does.
  await versionPicker.call("openLatest", page);
  await waitForRevision(page, 2);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(openedAt);
  expect(await original.evaluate((node) => node.isConnected)).toBe(false);

  const replacement = page.locator("#replacement");
  const reply = textField(replacement, { name: "Reply", exact: true });
  const thread = replacement.locator('.lf-page-thread[data-lf-thread="opening"]');
  await expect(reply).toHaveJSProperty("value", words);
  expect((await reply.evaluate(selectionIn)).slice(0, 2)).toEqual([2, 8]);
  await expect(thread).toContainText("One paragraph.");
  await replacement.getByRole("button", { name: /Which channel\?/ }).click();
  const email = replacement.locator("lf-option#email");
  await expect(email).toBeVisible();
  await expect(email.getByRole("checkbox")).toBeVisible();
  expect(await email.evaluate((node) => node.getRootNode() === document)).toBe(true);
  await sending(page, "the answer after the reader's replacement", () => email.click());
  await expect(replacement.locator(".counts")).toContainText("Email");
  await replacement
    .getByRole("button", { name: "Keep it concise.", exact: true })
    .click();
  await expect(reply).toHaveJSProperty("value", words);
  await sending(page, "the draft carried across the replacement", () =>
    reply.press("Control+Enter"),
  );
  await expect(thread).toContainText(words);
  expect(
    (await served.readEvents())
      .filter((event) => event.kind === "reply" && event["text"] === words)
      .map((event) => event["parent"]),
  ).toEqual(["opening"]);
});

test("a revision that takes the reader away leaves the user writing in the panel", async ({
  page,
  serve,
}) => {
  const served = await packageWorkspace(serve);
  await openPage(page, served.baseUrl);
  const { openAnswered, reply } = workspaceOf(page);
  const words = "Keep this unfinished answer.";
  await openAnswered();
  await writeField(reply, words);
  await served.publish(2, workspacePage("<p>No reader</p>"), "Drop the reader");
  await told(page);
  await versionPicker.call("openLatest", page);
  await waitForRevision(page, 2);
  await expect(page.locator(PANEL_THREAD)).toContainText("One paragraph.");
  const panelReply = page.locator(".lf-floating-panel leaf-text");
  await expect(panelReply).toBeFocused();
  await expect(panelReply).toHaveJSProperty("value", words);
});

test("a replaced reader hands on the open thread while the user stands outside it", async ({
  page,
  serve,
}) => {
  const served = await packageWorkspace(serve, {
    beforeReader: '<button id="outside">Outside</button>',
  });
  await openPage(page, served.baseUrl);
  const openThread = (reader: string) =>
    page.locator(`#${reader} .lf-page-thread[data-lf-thread="opening"]`);
  await workspaceOf(page).openAnswered();
  await expect(openThread("workspace")).toBeVisible();
  const outside = page.locator("#outside");
  await outside.click();
  await served.publish(
    2,
    fs
      .readFileSync(path.join(served.pageDir, "index.html"), "utf8")
      .replace('id="workspace"', 'id="replacement"'),
    "Replace the reader's owner",
  );
  await told(page);
  await waitForRevision(page, 2);
  await expect(openThread("replacement")).toBeVisible();
  await expect(outside).toBeFocused();
});

test("a sent message keeps its node once the log admits it", async ({
  page,
  serve,
}) => {
  await openPage(page, (await packageWorkspace(serve)).url);
  const { workspace, press } = workspaceOf(page);
  const messages = workspace.locator(".reader .lf-msg");
  await press("Feed");
  await expect(
    workspace.locator('.reader .lf-msg[data-lf-event="answer"]'),
  ).toBeVisible();
  expect(
    await messages.evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLElement).dataset["lfEvent"]),
    ),
  ).toEqual(["channel-question", "opening", "answer"]);
  // The step runs in the press that asks for it, so what it draws follows input.
  await boundary.call("startThreadOnPress", page, "F10", "Retain this turn");
  const { attempt, part } = await holdingNextEvent(
    page,
    () => page.keyboard.press("F10"),
    async () => {
      await rendered(page);
      const attempt = await boundary.call("createdKey", page);
      const message = page.locator(`.lf-msg[data-lf-attempt="${attempt}"]`);
      return { attempt, part: (await message.elementHandle())! };
    },
  );
  await rendered(page);
  expect(
    await part.evaluate(
      (node, key) => ({
        kept:
          node.isConnected &&
          document.querySelector(`.lf-msg[data-lf-attempt="${key}"]`) === node,
        pending: (node as HTMLElement).dataset["lfEvent"]!.startsWith("pending:"),
      }),
      attempt,
    ),
  ).toEqual({ kept: true, pending: false });
});

test("a comment on the reader's widget stands in the reader alone", async ({
  page,
  serve,
}) => {
  const served = await packageWorkspace(serve);
  await openPage(page, served.url);
  const { workspace, press } = workspaceOf(page);
  await press("Feed");
  // `c` follows focus that shows, which a click leaves unringed.
  await tabOnto(workspace.getByRole("button", { name: "Feed", exact: true }));
  await page.keyboard.press("c");
  await page.keyboard.insertText("Which of these is newest?");
  await sending(page, "the comment", () => page.keyboard.press("Enter"));
  await told(page);
  const sent = (await served.readEvents()).at(-1);
  expect(sent?.["anchor"]).toEqual({ element: "workspace" });
  await expect(
    workspace.locator(".reader .lf-msg", { hasText: "Which of these is newest?" }),
  ).toBeInViewport();
  await rendered(page);
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
});

test("a step of the agent's work is a line in a reader, as in a card", async ({
  page,
  serve,
}) => {
  const served = await packageWorkspace(serve);
  await served.appendEvent({
    id: "step",
    kind: "reply",
    author: "agent",
    revision: 1,
    parent: "opening",
    text: "Counting the words.",
    ephemeral: true,
  });
  await openPage(page, served.url);
  const { workspace, press } = workspaceOf(page);
  await press("Feed");
  const reader = workspace.locator(".reader");
  await expect(reader.locator(".lf-thread-working-words")).toHaveText(
    "Counting the words",
  );
  await expect(reader.locator(".lf-msg", { hasText: "Counting" })).toHaveCount(0);
});

test.describe("new parts", () => {
  // A new thread's parts grow the reader above the workspace's conversation box, which
  // moves the box with no input of the user's; this case watches only when the page
  // counts as presented.
  test.use({ watchShifts: false });

  test("the page counts as presented only once a new thread's parts have drawn", async ({
    page,
    serve,
  }) => {
    const served = await packageWorkspace(serve);
    await openPage(page, served.url);
    const { workspace, press } = workspaceOf(page);
    await press("Feed");
    await rendered(page);
    await boundary.call(
      "watchPresentedParts",
      workspace.locator(".reader"),
      "fresh-question",
      "fresh-options",
    );
    await served.appendEvent({
      id: "fresh-question",
      kind: "comment",
      author: "agent",
      revision: 1,
      text:
        "Which size?\n\n" +
        '<lf-options id="fresh-options"><lf-option id="fresh-small">Small</lf-option><lf-option id="fresh-large">Large</lf-option></lf-options>',
    });
    await told(page);
    await expect(
      workspace.locator('[data-lf-event="fresh-question"] #fresh-options'),
    ).toHaveAttribute("data-lf-rendered", "");
    await rendered(page);
    expect(await boundary.call("presentedBeforeParts", page)).toEqual([]);
  });
});

// While the user's reply is on its way, news in its thread draws at once, as in a chat.
// The document root's hold keeps the user's place, since the parts draw in its tree.
test("a message growing above the reply box leaves the box where the user sent from", async ({
  page,
  serve,
}) => {
  const served = await packageWorkspace(serve);
  await openPage(page, served.url);
  const { workspace, press, openAnswered, reply, words } = workspaceOf(page);
  await openAnswered();
  await press("Feed");
  await reply.click();
  await holdingNextEvent(
    page,
    async () => {
      await writeField(reply, "Thanks, that reads well.");
      await reply.press("Control+Enter");
    },
    async () => {
      await expect(
        workspace.locator(".lf-msg", { hasText: "Thanks, that reads well." }),
      ).toHaveCount(1);
      await rendered(page);
      const before = await boxOf(reply);
      await served.appendEvent(LONG_EDIT);
      await told(page);
      await expect(words).toContainText("A much longer edited answer.");
      await rendered(page);
      expect(Math.abs((await boxOf(reply)).y - before.y)).toBeLessThanOrEqual(1);
    },
  );
});
