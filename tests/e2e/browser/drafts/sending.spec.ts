/** What a comment or reply send leaves behind: a held send yielding to later gestures
 *  and drafts, a refusal or an undo returning the words, and the spoken
 *  acknowledgement. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type * as Posts from "../../../in_page/posts.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import {
  openPanelThread,
  PANEL_THREAD,
  panelField,
  storedDrafts,
  textField,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { JOURNEY_V1, QUESTION_PAGE } from "../../harness/pages.ts";
import {
  addTestWidgetPackage,
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServedPage,
} from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  compose,
  draftControl,
  openPage,
  panelMenu,
  panelSettled,
  panelView,
  pressDraftControl,
  roundTrip,
  sending,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import {
  anchoredCommentBoxQuote,
  BOX,
  composeWith,
  createRouteQueue,
  expectErrorWaitsInMenu,
  expectPanelSays,
  FIELD_SEND,
  fieldPress,
  NOTED_PAGE,
  openSeatBox,
  pageComment,
  PANEL_REPLY,
  panelComment,
  panelSays,
  pasteImage,
  pendingText,
  press,
  restarting,
  type RouteQueue,
  SEATED_QUESTION_PAGE,
  selectWords,
  solidPng,
  storedDraft,
  storedDraftText,
  tabDrafts,
  untilDraftSettled,
} from "./helpers.ts";

test.use({ watchShifts: false });

const posts = inPage<typeof Posts>("tests/in_page/posts.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");

const SAMPLE_PNG = solidPng(40, 30, [255, 128, 64]);

const EXAMPLE_PACKAGES: readonly string[] = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "examples", "layer.json"), "utf8"),
) as string[];

const FENCED_PAGE = leafPage(
  "fenced",
  '<h1 id="t">Fenced</h1><p id="p">The wall is painted <lf-suggestion id="swap">' +
    "<lf-old>red</lf-old><lf-new>blue</lf-new></lf-suggestion> before the opening.</p>",
);

const WIDGET_WORDS_PAGE = leafPage(
  "Widget words",
  "<h1>Widget words</h1>" +
    '<lf-draft id="note"><pre>Saved words.</pre></lf-draft>' +
    '<lf-group id="ship"><h2>Ship it now?</h2>' +
    '<lf-options id="pick"><lf-option id="pick-a">Ship it</lf-option>' +
    '<lf-option id="pick-b">Hold it</lf-option></lf-options></lf-group>',
);

const LANDING_WORDS =
  "This message has enough words in it to wrap over several lines in the panel, " +
  "so that a thread of a dozen of them is taller than the list's scrollport. ";

function seedPanelThreads(
  served: ServedPage,
  threads: number,
  longIndex: number | null = null,
  messages = 12,
): string[] {
  const roots: string[] = [];
  for (let i = 0; i < threads; i += 1) {
    const root = panelComment(served, `Thread ${i} opening. ${LANDING_WORDS}`);
    roots.push(root);
    const turns = i === longIndex ? messages : 2;
    for (let turn = 1; turn < turns; turn += 1) {
      const agent = turn % 2 === 1;
      served.appendEvent({
        kind: "reply",
        author: agent ? "agent" : "user",
        ...(agent ? { agent: "Codex" } : {}),
        parent: root,
        text: `Turn ${turn} of thread ${i}. ${LANDING_WORDS}`,
      });
    }
  }
  return roots;
}

async function openWithHeldEvents(page: Page, url: string): Promise<RouteQueue> {
  const held = await createRouteQueue(page, "**/api/event");
  await openPage(page, url);
  return held;
}

async function refuseEvent(page: Page, held: RouteQueue): Promise<void> {
  const route = held.shift();
  const attempt = (route.request().postDataJSON() as { attempt: string }).attempt;
  const answered = page.waitForResponse((response) =>
    response.url().includes("/api/event"),
  );
  await route.fulfill({
    status: 400,
    json: {
      ok: false,
      attempt,
      error: "refused before append",
      final: true,
    },
  });
  await answered;
}

test("a draft send owns the editor until its response", async ({ page, serve }) => {
  const served = await serve(JOURNEY_V1);
  await openPage(page, served.url);
  await posts.call("holdAction", page, "edit");
  const draft = page.locator("#draft-ops");
  const sent = "The first save still owns this body.";
  await draftControl(page, "edit", "draft-ops").click();
  await writeField(draft.locator("leaf-text"), sent);
  await pressDraftControl(page, "save", "draft-ops");
  await expect(draft).toHaveAttribute("aria-busy", "true");
  expect(await storedDraftText(page, "widget:edit:draft-ops")).toBe(sent);
  await expect(draft.locator(".lf-draft-body")).toHaveText(sent);
  await expect(draft).toHaveCSS("opacity", "1");
  await expect(draft).toHaveCSS("cursor", "progress");
  expect(await draft.evaluate((node) => node.getAnimations().length)).toBe(0);

  await expect(draftControl(page, "edit", "draft-ops")).toBeDisabled();
  await draftControl(page, "edit", "draft-ops").evaluate((button) => {
    (button as HTMLButtonElement).click();
  });
  await expect(draft.locator("leaf-text")).toHaveCount(0);

  await posts.call("releaseHeldAction", page);
  await expect(draft).not.toHaveAttribute("aria-busy", "true");
  await untilDraftSettled(page, "widget:edit:draft-ops");
  const actions = (await served.readEvents()).filter(
    (event) => event.kind === "action",
  );
  expect(actions.map((event) => (event["detail"] as { value: string }).value)).toEqual(
    [sent],
  );
  await expect(draft.locator(".lf-draft-body")).toHaveText(sent);

  await draftControl(page, "edit", "draft-ops").click();
  const editor = draft.locator("leaf-text");
  await expect(editor).toBeFocused();
  await writeField(editor, "Keep these unsent words.");
  const refusal = await page.route("**/api/event", (route) =>
    route.fulfill({
      status: 400,
      json: { ok: false, final: true, error: "refused before append" },
    }),
  );
  await pressDraftControl(page, "save", "draft-ops");
  const item = draft.locator(".lf-draft-tools");
  await expect(item.getByRole("status")).toHaveText("Not saved; edit kept");
  await expect(editor).toHaveJSProperty("value", "Keep these unsent words.");
  await expect(item.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(
    item.getByRole("button", { name: "Discard", exact: true }),
  ).toBeVisible();

  await writeField(editor, "Keep the revised unsent words.");
  await expect(item.locator(".lf-draft-status")).toBeEmpty();
  await pressDraftControl(page, "save", "draft-ops");
  await expect(item.getByRole("status")).toHaveText("Not saved; edit kept");
  await refusal.dispose();
  await item.getByRole("button", { name: "Retry", exact: true }).click();
  await roundTrip(page);
  await expect(editor).toHaveCount(0);
  await expect(draft.locator(".lf-draft-body")).toHaveText(
    "Keep the revised unsent words.",
  );
  const edits = (await served.readEvents()).filter((event) => event["verb"] === "edit");
  expect(edits.map((event) => event["detail"])).toEqual([
    { value: sent },
    { value: "Keep the revised unsent words." },
  ]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a draft save shows a brief corner save icon on exit", async ({ page, serve }) => {
  const served = await serve(JOURNEY_V1);
  await openPage(page, served.url);
  const draft = page.locator("#draft-ops");
  const tools = draft.locator(".lf-draft-tools");
  const heading = page.locator("h1");
  const chip = draft.locator(":scope > .lf-draft-saved");
  const inline = draft.locator(".lf-draft-tools > .lf-draft-saved");

  await draftControl(page, "edit", "draft-ops").click();
  await writeField(draft.locator("leaf-text"), "Updated ops note.");
  await heading.hover();
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1_000);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(draft.locator("leaf-text")).toHaveCount(0);
  await expect(draft).toBeFocused();
  await expect(tools).toHaveCSS("opacity", "0");
  await expect(chip).toHaveAttribute("data-lf-shown", "");
  await expect(chip).toBeVisible();
  await expect(chip.locator('svg[data-lf-icon="save"]')).toHaveCount(1);
  await expect(inline).toBeHidden();

  await page.keyboard.press("Tab");
  await expect(draftControl(page, "edit", "draft-ops")).toBeFocused();
  await expect(tools).toHaveCSS("opacity", "1");
  await expect(chip).toBeHidden();
  await expect(inline).toBeVisible();
  await expect(inline.locator('svg[data-lf-icon="save"]')).toHaveCount(1);

  await heading.click();
  await expect(tools).toHaveCSS("opacity", "0");
  await expect(chip).toBeVisible();
  await expect(inline).toBeHidden();

  await draft.hover();
  await expect(chip).toBeHidden();
  await expect(inline).toBeVisible();

  await heading.hover();
  await page.clock.runFor(1_250);
  await expect(chip).not.toHaveAttribute("data-lf-shown", "");
  await expect(inline).toHaveCount(0);
  await page.clock.resume();
});

test("a held general send preserves a newer exact draft", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const box = await pageComment(page);
  const old = "The general comment already in flight.";
  const newer = "  The newer general thought keeps its spaces.  ";
  await writeField(box, old);
  const held = await createRouteQueue(page, "**/api/event");
  await page.locator(FIELD_SEND).click();
  await held.waitFor(1, "the older general send");
  await writeField(await pageComment(page), newer);

  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);
  await expect(box).toHaveJSProperty("value", newer);
  expect(await storedDraftText(page, "general")).toBe(newer);
  const roots = (await served.readEvents()).filter(
    (event) => event.kind === "comment",
  );
  expect(roots.map((event) => event["text"])).toEqual([old]);
});

test("a comment sent across a package install lands once", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const pkgDir = path.join(isolatedSession.dir, "ui");
  fs.mkdirSync(pkgDir, { recursive: true });
  let installCount = 0;
  const install = async () => {
    installCount += 1;
    fs.writeFileSync(
      path.join(pkgDir, "overrides.css"),
      `/* install ${installCount} */\n`,
      "utf8",
    );
    await runLeaf(["package", "install", pkgDir], isolatedSession.env);
  };
  const isComment = (request: {
    url(): string;
    postDataJSON(): { kind?: string } | null;
  }) =>
    request.url().endsWith("/api/event") &&
    request.postDataJSON()?.kind === "comment";

  await install();
  const served = await serve(LONG_PAGE, { packages: ["ui"] });
  await openPage(page, served.baseUrl);

  const cases = [
    ["the panel", "as the user writes"],
    ["the panel", "after Send"],
    ["a passage", "as the user writes"],
    ["a passage", "after Send"],
  ] as const;

  let index = 0;
  for (const [place, installed] of cases) {
    index += 1;
    const passage = `#p${index}`;
    const openBox = async () => {
      if (place === "the panel") return pageComment(page);
      await compose(page, passage);
      return page.locator(BOX);
    };
    const words = `Written in ${place}, with the install ${installed}.`;
    const birth = await page.evaluate(() => performance.timeOrigin);
    await restarting(page, async () => {
      const box = await openBox();
      await writeField(box, words);
      await storedDrafts(page);
      const answered = page.waitForResponse((response) => isComment(response.request()));
      if (installed === "as the user writes") {
        await install();
        await pasteImage(box, SAMPLE_PNG);
        await page.keyboard.press("ControlOrMeta+Enter");
      } else {
        const held = await createRouteQueue(page, "**/api/event", (route) =>
          isComment(route.request()),
        );
        try {
          await page.keyboard.press("ControlOrMeta+Enter");
          await held.waitFor(1, "the comment");
          await install();
        } finally {
          for (const route of held.routes) await route.continue();
          await held.dispose();
        }
      }
      await answered;
      await page.locator("h1").click();
      await page.waitForFunction(
        (prev) => performance.timeOrigin !== prev,
        birth,
      );
    });
    const matched = (await served.readEvents()).filter(
      (event) =>
        event.kind === "comment" && String(event["text"] ?? "").includes(words),
    );
    expect(matched).toHaveLength(1);
    const comment = matched[0]!;
    expect(String(comment["text"]).includes("/media/")).toBe(
      installed === "as the user writes",
    );
    const thread = await openPanelThread(page, String(comment["id"]));
    await expect(thread.locator(".lf-msg")).toHaveCount(1);
    await expect(thread.locator(".lf-msg")).toContainText(words);
    await expect(await openBox()).toHaveJSProperty("value", "");
    expect(await storedDrafts(page)).toEqual({});
  }
});

test("a refused selection comment leaves the words on their passage", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  const words = "The selection comment the server will refuse.";
  await composeWith(page, "#p3", words);
  await page.keyboard.press("ControlOrMeta+Enter");
  await held.waitFor(1, "the selection comment");

  await press(page, "g", "i");
  await expect(page.locator('leaf-text[name="reply"]:focus')).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await refuseEvent(page, held);
  await held.dispose();

  await expectPanelSays(
    page,
    "Comment not saved — refused before append. Draft kept",
  );
  await expect(fieldPress(page).locator(".lf-compose-press-word")).toHaveText(
    "Resume writing",
  );
  await expect(fieldPress(page).locator("kbd")).toHaveText(["g", "i"]);

  await page.locator("h1").click();
  await press(page, "g", "i");
  await expect(page.locator(".lf-anchored-comment-box-draft leaf-text")).toBeFocused();
  await expect(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
  ).toHaveJSProperty("value", words);
  expect(
    (await served.readEvents()).filter((event) => event["text"] === words),
  ).toEqual([]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refused selection comment reopens its words while the send owns intent", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  const words = "The selection comment the server will refuse.";
  await composeWith(page, "#p3", words);
  await page.keyboard.press("Enter");
  await held.waitFor(1, "the selection comment");
  await expect(page.locator(BOX)).toBeHidden();

  await refuseEvent(page, held);
  const box = page.locator(BOX);
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", words);
  const cover = page.locator(".lf-anchored-comment-box .lf-compose-error");
  await expect(cover).toHaveText("Comment not saved — refused before append");
  await expect(page.locator(".lf-fp-leaf .lf-fp-error-dot")).toBeHidden();

  await page.keyboard.press("Enter");
  await expect(cover).toBeHidden();
  await expect(box).toBeFocused();
  expect(
    await box.evaluate((el) => {
      const ta = el as HTMLTextAreaElement;
      return [ta.selectionStart, ta.selectionEnd];
    }),
  ).toEqual([words.length, words.length]);
  expect(held.routes).toEqual([]);

  await page.keyboard.press("Enter");
  await held.waitFor(1, "the comment sent again");
  const retry = held.shift();
  expect((retry.request().postDataJSON() as { text: string }).text).toBe(words);
  await retry.continue();
  await held.dispose();
  await expectErrorWaitsInMenu(page, "Comment not saved — refused before append");
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refused detached comment reopens beside its words", async ({ page, serve }) => {
  const served = await serve(FENCED_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  const words = "Why this colour?";
  await composeWith(page, "#p", words);
  const box = page.locator(BOX);
  const before = (await box.boundingBox())!;
  await page.keyboard.press("Enter");
  await held.waitFor(1, "the detached comment");
  await expect(page.locator(panelView("thread"))).toHaveCount(1);

  await refuseEvent(page, held);
  await held.dispose();
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", words);
  await expect(page.locator(".lf-fp-view")).toHaveCount(0);
  const after = (await box.boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refusal's error leaves with the words it stood over", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  const words = "The selection comment the server will refuse.";
  await composeWith(page, "#p3", words);
  await page.keyboard.press("Enter");
  await held.waitFor(1, "the selection comment");
  await refuseEvent(page, held);
  await held.dispose();

  const box = page.locator(BOX);
  const cover = page.locator(".lf-anchored-comment-box .lf-compose-error");
  const dot = page.locator(".lf-fp-leaf .lf-fp-error-dot");
  await expect(cover).toHaveText("Comment not saved — refused before append");
  await expect(dot).toBeHidden();
  expect(
    await cover.evaluate((el) => {
      const wordsRect = el.firstElementChild!.getBoundingClientRect();
      const fieldRect = el.closest(".lf-compose-field")!.getBoundingClientRect();
      return wordsRect.top >= fieldRect.top && wordsRect.bottom <= fieldRect.bottom;
    }),
  ).toBe(true);

  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
  await expect(dot).toBeVisible();
  await compose(page, "#p9");
  await expect(box).toHaveJSProperty("value", "");
  await expect(cover).toBeHidden();
  await expectErrorWaitsInMenu(page, "Comment not saved — refused before append");
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("resume writing comes back to refused words at their end", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  const box = await pageComment(page);
  const words = "The comment sent with the caret at its start.";
  await writeField(box, words);
  await page.keyboard.press("ArrowUp");
  expect(await box.evaluate((el) => (el as HTMLTextAreaElement).selectionStart)).toBe(0);
  await page.keyboard.press("Enter");
  await held.waitFor(1, "the general send");
  await refuseEvent(page, held);
  await held.dispose();

  await expect(box).toHaveJSProperty("value", words);
  await page.keyboard.press("Escape");
  await page.locator("body").focus();
  await press(page, "g", "i");
  await expect(box).toBeFocused();
  expect(
    await box.evaluate((el) => {
      const ta = el as HTMLTextAreaElement;
      return [ta.selectionStart, ta.selectionEnd];
    }),
  ).toEqual([words.length, words.length]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a page comment refused after another thread opened says where its words wait", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const other = panelComment(served, "Which job comes first?");
  const held = await openWithHeldEvents(page, served.url);
  const words = "The page comment the server will refuse.";
  const box = await pageComment(page);
  await writeField(box, words);
  await page.keyboard.press("Enter");
  await held.waitFor(1, "the page comment");
  await openPanelThread(page, other);
  await expect(
    page.locator(`${PANEL_THREAD}[data-lf-thread="${other}"]`),
  ).toBeVisible();
  await refuseEvent(page, held);
  await held.dispose();

  await expectPanelSays(
    page,
    "Comment not saved — refused before append. Draft kept",
  );
  await (await panelMenu(page))
    .locator('.lf-fp-item[data-lf-row="errors"]')
    .click();
  const newest = page.locator(panelView("errors")).locator(".lf-fp-error").first();
  await expect(newest.locator(".lf-fp-error-words b")).toHaveText(
    "Comment not saved — refused before append. Draft kept",
  );
  await expect(newest.locator(".lf-fp-error-press")).toHaveText("Resume writing");
  await newest.locator(".lf-fp-error-press").click();
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", words);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refused selection comment written past is where resume writing goes", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  const words = "The selection comment the server will refuse.";
  await composeWith(page, "#p3", words);
  await page.keyboard.press("Enter");
  await held.waitFor(1, "the selection comment");
  const later = "A page comment written while the first was in flight.";
  await writeField(await pageComment(page), later);

  await refuseEvent(page, held);
  await held.dispose();
  await expect(page.locator(".lf-fp-leaf .lf-fp-error-dot")).toBeVisible();
  await expect(page.locator(BOX)).toBeHidden();

  await expectErrorWaitsInMenu(
    page,
    "Comment not saved — refused before append. Draft kept",
    { press: "Resume writing", run: true },
  );
  await expect(page.locator(BOX)).toBeFocused();
  await expect(page.locator(BOX)).toHaveJSProperty("value", words);
  expect(await storedDraftText(page, "general")).toBe(later);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

for (const [sentLabel, replySent] of [
  ["sent", true],
  ["unsent", false],
] as const) {
  for (const [editLabel, edited] of [
    ["as-sent", false],
    ["edited", true],
  ] as const) {
    test(`a reply under a refused parent comes back with it (${sentLabel}, ${editLabel})`, async ({
      page,
      serve,
    }) => {
      const served = await serve(LONG_PAGE);
      const held = await openWithHeldEvents(page, served.url);
      const parent = "The parent the server will refuse.";
      await writeField(await pageComment(page), parent);
      await page.locator(FIELD_SEND).click();
      await held.waitFor(1, "the parent send");

      const attempt = (
        held.routes[0]!.request().postDataJSON() as { attempt: string }
      ).attempt;
      const card = page.locator(`${PANEL_THREAD}[data-lf-thread="pending:${attempt}"]`);
      await expect(card).toBeVisible();
      expect(await threadReading.call("threadRow", page, attempt)).not.toBeNull();
      const reply = "A reply written while the parent was in flight.";
      await writeField(page.locator(PANEL_REPLY), reply);
      if (replySent) await page.locator(FIELD_SEND).click();
      const box = await pageComment(page);

      await refuseEvent(page, held);
      await expect(box).toHaveJSProperty("value", parent);
      await expectPanelSays(
        page,
        "Comment not saved — refused before append. " +
          "Reply kept — it comes back once its comment is saved",
      );
      await expect(card).toHaveCount(0);
      expect(await threadReading.call("threadRow", page, attempt)).toBeNull();
      expect(
        held.routes.filter((route) =>
          (route.request().postData() ?? "").includes("pending:"),
        ),
      ).toEqual([]);
      expect(await storedDraftText(page, `reply:${attempt}`)).toBeNull();
      expect((await storedDraft(page, "general"))?.held).toBe(reply);

      const cover = page.locator(".lf-fp-field .lf-compose-error");
      await expect(cover).toContainText("Comment not saved — refused before append");
      await page.keyboard.press("Escape");
      await expect(box).not.toBeFocused();
      await press(page, "g", "i");
      await expect(box).toBeFocused();
      await expect(box).toHaveJSProperty("value", parent);
      await expect(cover).toBeHidden();
      await expect(page.locator(".lf-fp-leaf .lf-fp-error-dot")).toBeVisible();
      expect(
        await box.evaluate((el) => {
          const ta = el as HTMLTextAreaElement;
          return [ta.selectionStart, ta.selectionEnd];
        }),
      ).toEqual([parent.length, parent.length]);

      let text = parent;
      if (edited) {
        await page.keyboard.type(" Edited.");
        text = `${parent} Edited.`;
      }

      await page.keyboard.press("Enter");
      await held.waitFor(1, "the parent sent again");
      const resent = held.shift();
      expect(
        (resent.request().postDataJSON() as { attempt: string }).attempt === attempt,
      ).toBe(!edited);
      await resent.continue();
      await held.dispose();
      await roundTrip(page);
      const sent = (await served.readEvents()).find((event) => event["text"] === text)!;
      await expect(
        page.locator(`${PANEL_THREAD}[data-lf-thread="${String(sent["id"])}"]`),
      ).toBeVisible();
      await expect(page.locator(PANEL_REPLY)).toHaveJSProperty("value", reply);
      await consumeBrowserErrors(page, httpErrorConsole(400));
    });
  }
}

for (const [label, select] of [
  ["caret", false],
  ["selection", true],
] as const) {
  test(`a refused reply comes back ahead of the words typed since (${label})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const root = panelComment(served, "Which job comes first?");
    const held = await openWithHeldEvents(page, served.url);
    await openPanelThread(page, root);
    const reply = page.locator(PANEL_REPLY);
    await writeField(reply, "First draft");
    await page.locator(FIELD_SEND).click();
    await held.waitFor(1, "the reply");
    await expect(reply).toHaveJSProperty("value", "");
    await writeField(reply, "First step");
    await reply.evaluate(
      (box, isSelect) => {
        (box as HTMLTextAreaElement).setSelectionRange(
          isSelect ? 0 : 2,
          isSelect ? 5 : 2,
        );
      },
      select,
    );

    await refuseEvent(page, held);
    await held.dispose();
    await expect(reply).toHaveJSProperty("value", "First draft\n\nFirst step");
    await page.keyboard.type("X");
    const typed = select ? "X step" : "FiXrst step";
    await expect(reply).toHaveJSProperty("value", `First draft\n\n${typed}`);
    expect(
      Object.values(await storedDrafts(page)).map((draft) => draft?.text),
    ).toEqual([`First draft\n\n${typed}`]);
    await consumeBrowserErrors(page, httpErrorConsole(400));
  });
}

test("a picture pasted over a refused reply's cover attaches", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = panelComment(served, "Which job comes first?");
  const held = await openWithHeldEvents(page, served.url);
  await openPanelThread(page, root);
  const reply = page.locator(PANEL_REPLY);
  await writeField(reply, "First draft");
  await page.locator(FIELD_SEND).click();
  await held.waitFor(1, "the reply");
  await refuseEvent(page, held);
  await held.dispose();
  await expect(reply).toHaveJSProperty("value", "First draft");
  const cover = page.locator(".lf-fp-field .lf-compose-error");
  await expect(cover).toBeVisible();
  await pasteImage(reply, SAMPLE_PNG);
  await expect(cover).toBeHidden();
  await expect(page.locator(".lf-fp-field .lf-compose-media img")).toHaveCount(1);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("undo after a refused reply comes back takes back what was typed since", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = panelComment(served, "Which job comes first?");
  const held = await openWithHeldEvents(page, served.url);
  await openPanelThread(page, root);
  const reply = page.locator(PANEL_REPLY);
  await writeField(reply, "First draft");
  await page.locator(FIELD_SEND).click();
  await held.waitFor(1, "the reply");
  await reply.click();
  await page.keyboard.type("Second thought");

  await refuseEvent(page, held);
  await held.dispose();
  await expect(reply).toHaveJSProperty("value", "First draft\n\nSecond thought");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(reply).toHaveJSProperty("value", "First draft\n\n");
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refused reply comes back after a later one from its box is sent", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = panelComment(served, "Which job comes first?");
  const held = await openWithHeldEvents(page, served.url);
  await openPanelThread(page, root);
  const reply = page.locator(PANEL_REPLY);
  await writeField(reply, "The first reply.");
  await page.locator(FIELD_SEND).click();
  await held.waitFor(1, "the first reply");
  await writeField(reply, "The second reply.");
  await page.locator(FIELD_SEND).click();
  await expect(reply).toHaveJSProperty("value", "");

  await refuseEvent(page, held);
  await expect(reply).toHaveJSProperty("value", "The first reply.");
  await held.waitFor(1, "the second reply");
  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);
  expect((await served.readEvents()).at(-1)!["text"]).toBe("The second reply.");
  await expect(reply).toHaveJSProperty("value", "The first reply.");
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refused passage comment comes back ahead of the words typed since", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  await composeWith(page, "#p3", "First draft");
  await page.keyboard.press("ControlOrMeta+Enter");
  await held.waitFor(1, "the passage comment");
  await compose(page, "#p3");
  const box = page.locator(".lf-anchored-comment-box-draft leaf-text");
  await expect(box).toHaveJSProperty("value", "");
  await page.keyboard.type("First step");
  await box.evaluate((el) => {
    (el as HTMLTextAreaElement).setSelectionRange(0, 5);
  });

  await refuseEvent(page, held);
  await held.dispose();
  await expect(box).toHaveJSProperty("value", "First draft\n\nFirst step");
  await page.keyboard.type("X");
  await expect(box).toHaveJSProperty("value", "First draft\n\nX step");
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

for (const [label, select] of [
  ["caret", false],
  ["selection", true],
] as const) {
  test(`a refused answer returns ahead of the next and keeps editing place (${label})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(QUESTION_PAGE);
    const held = await openWithHeldEvents(page, served.url);
    const form = page.locator("#jobs .lf-options-write");
    const field = textField(form, { name: "Something else", exact: true });
    const add = form.getByRole("button", { name: "Add", exact: true });
    await writeField(field, "Move the heater");
    await add.click();
    await held.waitFor(1, "the first answer");
    await expect(field).toHaveJSProperty("value", "");
    await writeField(field, "Move the chairs");
    await field.evaluate(
      (box, isSelect) => {
        (box as HTMLTextAreaElement).setSelectionRange(
          isSelect ? 0 : 2,
          isSelect ? 4 : 2,
        );
      },
      select,
    );

    await refuseEvent(page, held);
    await held.dispose();
    await expect(field).toHaveJSProperty("value", "Move the heater\n\nMove the chairs");
    await expect(page.locator("#jobs lf-option[data-lf-gen]")).toHaveCount(0);
    await page.keyboard.type("X");
    const typed = select ? "X the chairs" : "MoXve the chairs";
    await expect(field).toHaveJSProperty("value", `Move the heater\n\n${typed}`);
    expect(
      Object.values(await storedDrafts(page)).map((draft) => draft?.text),
    ).toEqual([`Move the heater\n\n${typed}`]);
    await consumeBrowserErrors(page, httpErrorConsole(400));
  });
}

test("a reply held by a twice-refused comment is the one last written", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  await writeField(await pageComment(page), "The parent.");
  await page.locator(FIELD_SEND).click();
  await writeField(page.locator(PANEL_REPLY), "Child 1");
  await held.waitFor(1, "the parent");
  await refuseEvent(page, held);
  expect((await storedDraft(page, "general"))?.held).toBe("Child 1");

  await press(page, "Escape", "g", "i");
  await expect(await pageComment(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await held.waitFor(1, "the parent sent again");
  const reply = page.locator(PANEL_REPLY);
  await expect(reply).toHaveJSProperty("value", "Child 1");
  await writeField(reply, "Corrected");
  await refuseEvent(page, held);
  await held.dispose();
  expect((await storedDraft(page, "general"))?.held).toBe("Corrected");
  await consumeBrowserErrors(
    page,
    httpErrorConsole(400),
    { code: "words-left-screen", words: "Child 1" },
    { code: "words-left-screen", words: "Corrected" },
  );
});

test("a reply erased under a second refused comment leaves the first", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  for (const [comment, child] of [
    ["Comment 1.", "Child 1"],
    ["Comment 2.", "Child 2"],
  ] as const) {
    await writeField(await pageComment(page), comment);
    await page.locator(FIELD_SEND).click();
    await writeField(page.locator(PANEL_REPLY), child);
  }
  await writeField(page.locator(PANEL_REPLY), "");
  await held.waitFor(1, "the first comment");
  await refuseEvent(page, held);
  await held.waitFor(1, "the second comment");
  await refuseEvent(page, held);
  await held.dispose();
  expect((await storedDraft(page, "general"))?.held).toBe("Child 1");
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("replies under two refused page comments both come back", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  for (const [comment, child] of [
    ["Comment 1.", "Child 1"],
    ["Comment 2.", "Child 2"],
  ] as const) {
    await writeField(await pageComment(page), comment);
    await page.locator(FIELD_SEND).click();
    await writeField(page.locator(PANEL_REPLY), child);
  }
  await held.waitFor(1, "the first comment");
  await refuseEvent(page, held);
  await held.waitFor(1, "the second comment");
  await refuseEvent(page, held);
  await held.dispose();
  const general = (await storedDraft(page, "general")) ?? {};
  expect((general.text ?? "").split("\n\n").sort()).toEqual([
    "Comment 1.",
    "Comment 2.",
  ]);
  expect((general.held ?? "").split("\n\n").sort()).toEqual(["Child 1", "Child 2"]);
  await consumeBrowserErrors(
    page,
    httpErrorConsole(400),
    { code: "words-left-screen", words: "Child 1" },
    { code: "words-left-screen", words: "Child 2" },
  );
});

test("a refused anchored comment's reply comes back with its resend", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  const parent = "The anchored parent the server will refuse.";
  await composeWith(page, "#p3", parent);
  await page.keyboard.press("Enter");
  await held.waitFor(1, "the anchored parent");
  const card = page.locator(".lf-margin-preview .lf-page-thread");
  await expect(card).toHaveCount(1);
  const reply = "A reply under the anchored parent.";
  await writeField(card.locator("leaf-text").first(), reply);
  await card.getByRole("button", { name: "Send", exact: true }).click();

  const anchor = (
    held.routes[0]!.request().postDataJSON() as { anchor: unknown }
  ).anchor;
  await refuseEvent(page, held);
  await expectPanelSays(
    page,
    "Reply kept — it comes back once its comment is saved",
  );

  await page.locator("h1").click();
  await press(page, "g", "i");
  const field = page.locator(BOX);
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", parent);
  await page.keyboard.press("Enter");
  await held.waitFor(1, "the parent sent again");
  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);
  const sent = (await served.readEvents()).find((event) => event["text"] === parent)!;
  expect(sent["anchor"]).toEqual(anchor);
  const thread = page.locator(".lf-margin-preview .lf-page-thread");
  await expect(thread.locator("leaf-text").first()).toHaveJSProperty("value", reply);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refused comment takes its message back and returns the words", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  const box = await pageComment(page);
  const words = "The comment the server will refuse.";
  await writeField(box, words);
  await page.locator(FIELD_SEND).click();
  await held.waitFor(1, "the general send");
  const attempt = (
    held.routes[0]!.request().postDataJSON() as { attempt: string }
  ).attempt;
  const pending = page.locator(`${PANEL_THREAD}[data-lf-thread="pending:${attempt}"]`);
  await expect(pending).toBeVisible();
  expect(await threadReading.call("threadRow", page, attempt)).not.toBeNull();
  await pending.focus();
  await expect(pending).toBeFocused();

  await refuseEvent(page, held);
  await held.dispose();
  await expect(pending).toHaveCount(0);
  expect(await threadReading.call("threadRow", page, attempt)).toBeNull();
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", words);
  await expectPanelSays(page, "Comment not saved — refused before append");
  expect(await panelSays(page)).not.toContain("Draft kept");
  expect(await storedDraftText(page, "general")).toBe(words);
  expect(
    (await served.readEvents()).filter((event) => event["text"] === words),
  ).toEqual([]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("every message send says so to a user listening", async ({ page, serve }) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  const live = page.locator(".lf-live");
  const { seat, box: field } = await openSeatBox(page, "#jobs");
  const submit = seat.locator(".lf-compose-submit");
  await writeField(field, "A remark whose arrival nothing else will say.");
  await submit.click();
  await held.waitFor(1, "the send");
  await expect(live).toHaveText("Message added");

  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);
});

test("a first answer leaves a later send's words masked", async ({ page, serve }) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    anchor: { element: "jobs" },
    text: "Which job comes first?",
  });
  const held = await openWithHeldEvents(page, served.url);
  const thread = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root.id}"]`);
  const reply = thread.locator("leaf-text");
  const send = thread.getByRole("button", { name: "Send", exact: true });

  const first = "The reply already on its way.";
  await writeField(reply, first);
  await send.click();
  await held.waitFor(1, "the first reply send");
  await expect(reply).toHaveJSProperty("value", "");

  const second = "The reply the user is watching.";
  await writeField(reply, second);
  await send.click();
  await expect(reply).toHaveJSProperty("value", "");
  await expect(thread.locator(".lf-msg").last()).toContainText(second);
  await expect(thread.locator(".lf-msg").nth(-2)).toContainText(first);

  await held.shift().continue();
  await held.waitFor(1, "the second reply send, once the first is answered");
  // One-time read: verify the second send's words are NOT offered back while in flight.
  expect(await tabDrafts.call("holdsWords", page, `reply:${root.id}`, null)).toBe(true);
  await expect(reply).toHaveJSProperty("value", "");

  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);
  const spoken = await thread.locator(".lf-msg").allInnerTexts();
  expect(
    [first, second].filter((words) => !spoken.some((text) => text.includes(words))),
  ).toEqual([]);
});

for (const sameThread of [false, true] as const) {
  test(`a held reply send leaves a later reply box focused (sameThread=${sameThread})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE, { comments: 8 });
    const ids = (await served.readEvents())
      .filter((event) => event.kind === "comment")
      .map((event) => String(event["id"]));
    const firstId = ids[0]!;
    const laterId = sameThread ? firstId : ids.at(-1)!;
    const held = await openWithHeldEvents(page, served.url);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openPanelThread(page, firstId);
    const reply = page.locator(PANEL_REPLY);
    const sent = Array.from({ length: 15 }, () => "The first reply is in flight.").join(
      "\n\n",
    );
    await writeField(reply, sent);
    await page.locator(FIELD_SEND).click();
    await held.waitFor(1, "the first reply send");

    if (!sameThread) await openPanelThread(page, laterId);
    const later = page.locator(PANEL_REPLY);
    await later.click();
    const newer = "The later reply keeps the user here.\n".repeat(sameThread ? 14 : 1);
    await writeField(later, newer);
    await expect(later).toBeFocused();
    await expect(later).toBeInViewport();

    await held.shift().continue();
    await held.dispose();
    await roundTrip(page);
    expect((await served.readEvents()).at(-1)!["text"]).toBe(sent);
    if (sameThread) {
      await expect(page.locator(`${PANEL_THREAD} .lf-msg`).last()).toContainText(
        "The first reply is in flight.",
      );
    }
    await expect(
      page.locator(`${PANEL_THREAD}[data-lf-thread="${laterId}"]`),
    ).toBeVisible();
    await expect(later).toBeFocused();
    await expect(later).toHaveJSProperty("value", newer);
    await expect(later).toBeInViewport();
  });
}

test("a held reply send leaves the panel closed", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  const root = panelComment(served, "Which job comes first?");
  const held = await openWithHeldEvents(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openPanelThread(page, root);
  const reply = page.locator(PANEL_REPLY);
  await writeField(reply, "Send this while I return to reading.");
  await page.locator(FIELD_SEND).click();
  await held.waitFor(1, "the reply send");

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  const currentLocation = await page.evaluate(
    () => document.activeElement?.className ?? "",
  );
  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);
  expect((await served.readEvents()).at(-1)!["text"]).toBe(
    "Send this while I return to reading.",
  );
  await panelSettled(page, false);
  expect(
    await page.evaluate(() => document.activeElement?.className ?? ""),
  ).toBe(currentLocation);
});

test("a held reply send preserves a later scroll", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  const [root] = seedPanelThreads(served, 1, 0, 20);
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const view = await openPanelThread(page, root!);
  await roundTrip(page);

  const held = await createRouteQueue(page, "**/api/event");
  const reply = page.locator(PANEL_REPLY);
  await writeField(reply, "A reply whose delivery is slow.");
  await page.keyboard.press("ControlOrMeta+Enter");
  await held.waitFor(1, "the reply send");
  expect((held.routes[0]!.request().postDataJSON() as { kind: string }).kind).toBe(
    "reply",
  );
  await expect(view.locator(".lf-msg").last()).toContainText(
    "A reply whose delivery is slow.",
  );

  const bounds = (await view.boundingBox())!;
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.wheel(0, -3500);
  const viewHandle = await view.elementHandle();
  try {
    await page.waitForFunction((el) => el!.scrollTop < 1, viewHandle);
  } finally {
    await viewHandle?.dispose();
  }
  await expect(view).toBeFocused();
  const opening = view.locator(".lf-msg").first();
  const before = await opening.evaluate((node) => node.getBoundingClientRect().top);

  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);
  await expect(reply).toHaveJSProperty("value", "");
  await expect(view.locator(".lf-msg").last()).toContainText(
    "A reply whose delivery is slow.",
  );
  const after = await opening.evaluate((node) => node.getBoundingClientRect().top);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  await expect(view).toBeFocused();
});

test("a held comment send leaves a later reply box focused", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 2 });
  const laterId = String(
    (await served.readEvents()).find((event) => event.kind === "comment")!["id"],
  );
  await openPage(page, served.url);
  await selectWords(page, "#p3");
  await expect(page.locator(BOX)).toBeVisible();
  await page.locator(BOX).click();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "The earlier comment in flight.",
  );

  const held = await createRouteQueue(page, "**/api/event");
  await page.keyboard.press("ControlOrMeta+Enter");
  await held.waitFor(1, "the comment send");

  await openPanelThread(page, laterId);
  const later = page.locator(PANEL_REPLY);
  await later.click();
  await writeField(later, "The later reply keeps the user here.");
  await later.evaluate((ta) => {
    (ta as HTMLTextAreaElement).setSelectionRange(9, 9);
  });
  await expect(later).toBeFocused();

  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);
  const comments = (await served.readEvents()).filter(
    (event) => event.kind === "comment",
  );
  expect(comments.at(-1)!["text"]).toBe("The earlier comment in flight.");
  await expect(
    page.locator(`${PANEL_THREAD}[data-lf-thread="${laterId}"]`),
  ).toBeVisible();
  await expect(later).toBeFocused();
  await expect(later).toHaveJSProperty("value", "The later reply keeps the user here.");
  expect(
    await later.evaluate((ta) => (ta as HTMLTextAreaElement).selectionStart),
  ).toBe(9);
});

test("a held comment send leaves the passage picked out behind it", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  await selectWords(page, "#p2");
  await expect(page.locator(BOX)).toBeVisible();
  await page.locator(BOX).click();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "The first remark.",
  );

  await page.keyboard.press("ControlOrMeta+Enter");
  await held.waitFor(1, "the comment send");
  await expect(
    page.locator(".lf-margin-preview[data-lf-thread-placement]"),
  ).toBeVisible();

  const passage = (await page.locator("#p1").innerText())
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  await selectWords(page, "#p1");
  await expect(page.locator(BOX)).toBeVisible();
  await expect(page.locator(BOX)).toHaveJSProperty("value", "");
  await expect(page.locator(BOX)).not.toBeFocused();

  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);
  expect(
    (await served.readEvents())
      .filter((event) => event.kind === "comment")
      .map((event) => event["text"]),
  ).toEqual(["The first remark."]);

  expect(await pendingText(page)).toBe(passage);
  await expect(page.locator(BOX)).not.toBeFocused();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  expect((await anchoredCommentBoxQuote(page)).replace(/^[“”]+|[“”]+$/g, "")).toBe(
    passage,
  );
});

test("a held comment send leaves a later keyboard comment open", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  await composeWith(page, "#p1", "The first remark.");

  await page.keyboard.press("ControlOrMeta+Enter");
  await held.waitFor(1, "the comment send");

  await page.keyboard.press("Escape");
  await expect(page.locator(BOX)).toBeHidden();
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint")).not.toHaveCount(0);
  const targetCode = await page.evaluate(() => {
    const top = document.querySelector("#p2")!.getBoundingClientRect().top;
    const hints = [
      ...document.querySelectorAll<HTMLElement>(".lf-select-mode-hint"),
    ];
    hints.sort(
      (a, b) =>
        Math.abs(a.getBoundingClientRect().top - top) -
        Math.abs(b.getBoundingClientRect().top - top),
    );
    return hints[0]!.dataset["lfHintCode"]!;
  });
  await page.keyboard.type(targetCode);
  await expect(page.locator(BOX)).toBeFocused();
  await expect(page.locator("#p2")).toHaveAttribute("data-lf-mark", /\bpending\b/);
  await expect(page.locator(".lf-anchored-comment-box")).toHaveAttribute(
    "aria-label",
    /^Respond to paragraph/,
  );

  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);

  expect(
    (await served.readEvents())
      .filter((event) => event.kind === "comment")
      .map((event) => event["text"]),
  ).toEqual(["The first remark."]);
  await expect(page.locator(BOX)).toBeFocused();
  await expect(page.locator("#p2")).toHaveAttribute("data-lf-mark", /\bpending\b/);
  await expect(page.locator(".lf-anchored-comment-box")).toHaveAttribute(
    "aria-label",
    /^Respond to paragraph/,
  );
  expect((await anchoredCommentBoxQuote(page)).endsWith("A short second passage.")).toBe(
    true,
  );
});

test("a held thread send cannot clear a newer raw draft", async ({
  context,
  serve,
}) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    anchor: { element: "jobs" },
    text: "What should the order be?",
  });
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  const thread = first.locator(`#jobs .lf-page-thread[data-lf-thread="${root.id}"]`);
  const inline = thread.locator("leaf-text");
  const secondInline = second.locator(
    `#jobs .lf-page-thread[data-lf-thread="${root.id}"] leaf-text`,
  );
  const sentRaw = "  Send this part first.  ";
  const newerRaw = "  A later thought stays raw.  ";
  await writeField(inline, sentRaw);
  await expect(secondInline).toHaveJSProperty("value", sentRaw);

  const held = await createRouteQueue(first, "**/api/event");
  await thread.getByRole("button", { name: "Send", exact: true }).click();
  await held.waitFor(1, "the older reply");
  await writeField(secondInline, newerRaw);
  await expect(inline).toHaveJSProperty("value", newerRaw);

  await held.shift().continue();
  await held.dispose();
  await roundTrip(first);
  await expect(inline).toHaveJSProperty("value", newerRaw);
  await expect(secondInline).toHaveJSProperty("value", newerRaw);
  expect(await storedDraftText(first, `reply:${root.id}`)).toBe(newerRaw);
  expect(
    (await served.readEvents())
      .filter((event) => event.kind === "reply")
      .map((event) => event["text"]),
  ).toEqual([sentRaw]);
});

test("a held selection comment preserves a newer exact draft", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  const old = "The selected passage needs this first comment.";
  const newer = "  A newer selection comment remains in the anchored comment box.  ";
  await composeWith(page, "#p3", old);
  await page.keyboard.press("ControlOrMeta+Enter");
  await held.waitFor(1, "the selection comment");
  await expect(page.locator("[data-lf-attempt]").first()).toContainText(old);

  await composeWith(page, "#p3", newer);
  const box = page.locator(".lf-anchored-comment-box-draft leaf-text");
  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await expect(box).toHaveJSProperty("value", newer);
  const comments = (await served.readEvents()).filter(
    (event) => event.kind === "comment",
  );
  expect(comments.map((event) => event["text"])).toEqual([old]);
  expect(Boolean(comments[0]!["attempt"])).toBe(true);
});

test("a comment logged under an empty box on its passage leaves the box", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  await composeWith(page, "#p3", "The first comment.");
  await page.keyboard.press("ControlOrMeta+Enter");
  await held.waitFor(1, "the first comment");
  await compose(page, "#p3");

  await held.shift().continue();
  await held.dispose();
  await roundTrip(page);
  await page.keyboard.type("Next");
  const box = page.locator(".lf-anchored-comment-box-draft leaf-text");
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "Next");
});

test("taking back a message puts its words back in its box", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const comment = "The comment that opens a thread.";
  const reply = "A reply under it.";
  await writeField(await pageComment(page), comment);
  await sending(page, "the comment", () => page.keyboard.press("Enter"));
  await writeField(page.locator(PANEL_REPLY), reply);
  await sending(page, "the reply", () => page.keyboard.press("Enter"));
  await page.keyboard.press("Escape");
  await undo(page);
  await expect(page.locator(PANEL_REPLY)).toHaveJSProperty("value", reply);
  await undo(page);
  const box = panelField(page);
  await expect(box).toHaveAttribute("name", "comment");
  await expect(box).toHaveJSProperty("value", `${comment}\n\n${reply}`);
  expect(
    Object.values(await storedDrafts(page)).map((record) => record?.text),
  ).toEqual([`${comment}\n\n${reply}`]);
  await page.locator("body").focus();
  await press(page, "g", "i");
  await expect(box).toBeFocused();
});

for (const gesture of ["comment", "rewrite"] as const) {
  test(`resume writing opens the shut box an undo gives words back to (${gesture})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const words = "Words the user wrote, then took back.";
    const sent = gesture === "comment" ? words : "The words first sent.";
    const root = panelComment(served, sent, { anchor: { element: "p3" } });
    if (gesture === "rewrite") {
      let base = root;
      for (const text of ["The first rewrite.", words]) {
        base = served.appendEvent({
          kind: "edit",
          author: "user",
          revision: 1,
          message: root,
          base,
          text,
        }).id;
      }
    }
    await openPage(page, served.url);
    await openPanelThread(page, root);
    await page.keyboard.press("Escape");
    await undo(page);
    if (gesture === "rewrite") await undo(page);
    await page.locator("body").focus();
    await press(page, "g", "i");
    const box = page.locator(
      gesture === "comment" ? BOX : ".lf-msg-editor leaf-text",
    );
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", words);
    await expect(page.getByText("changed since this edit began")).toHaveCount(0);
  });
}

test(
  "words typed after an undo replace the ones taken back",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    await openPage(page, served.url);
    for (const words of ["Drop this.", "Make it shorter."] as const) {
      await selectWords(page, "#p3");
      await page.keyboard.press("c");
      await expect(page.locator(".lf-anchored-comment-box leaf-text")).toBeFocused();
      await page.keyboard.type(words);
      await sending(page, "the comment", () => page.keyboard.press("Enter"));
      await page.keyboard.press("Escape");
      if (words === "Drop this.") {
        await undo(page);
        await roundTrip(page);
      }
    }
    const sent = (await served.readEvents())
      .filter((event) => event.kind === "comment")
      .map((event) => event["text"]);
    expect(sent).toEqual(["Drop this.", "Make it shorter."]);
  },
);

for (const widget of ["lf-draft", "lf-options"] as const) {
  test(`taking back a widget's words puts them back in its box (${widget})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(WIDGET_WORDS_PAGE);
    await openPage(page, served.url);
    const words = "Words the user wrote, then took back.";
    let box;
    if (widget === "lf-draft") {
      box = page.locator("#note leaf-text");
      for (const saved of ["Words first saved.", words]) {
        await draftControl(page, "edit", "note").click();
        await writeField(box, saved);
        await sending(page, "the edit", () =>
          pressDraftControl(page, "save", "note"),
        );
        await expect(box).toHaveCount(0);
      }
      await undo(page);
      await expect(page.locator("#note .lf-draft-body")).toHaveText(
        "Words first saved.",
      );
      await undo(page);
      await expect(page.locator("#note .lf-draft-body")).toHaveText("Saved words.");
      await expect(box).toHaveCount(0);
    } else {
      box = textField(page.locator("#pick .lf-options-write"), {
        name: "Something else",
        exact: true,
      });
      await writeField(box, words);
      await sending(page, "the answer in words", () => page.keyboard.press("Enter"));
      await expect(page.locator("#pick lf-option[data-lf-gen]")).toHaveCount(1);
      await expect(box).toHaveJSProperty("value", "");
      await page.keyboard.press("Escape");
      await undo(page);
      await expect(page.locator("#pick lf-option[data-lf-gen]")).toHaveCount(0);
      await expect(box).toHaveJSProperty("value", words);
    }
    expect(
      Object.values(await storedDrafts(page)).map((record) => record?.text),
    ).toEqual([words]);
    await page.locator("body").focus();
    await press(page, "g", "i");
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", words);
  });
}

test("a package widget that declares its words gets them back on undo", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const pkgDir = path.join(isolatedSession.dir, "note-pkg");
  addTestWidgetPackage(pkgDir, "lf-note", {
    moduleFixture: "note-box.js",
    declaration: {
      content: "data",
      verbs: { write: { record: { kind: "body" } } },
      example: '<lf-note id="note-example"><pre>Saved words.</pre></lf-note>',
    },
  });
  const served = await serve(
    leafPage(
      "Note",
      '<h1>Note</h1><lf-note id="note"><pre>Saved words.</pre></lf-note>',
    ),
    { packages: [...EXAMPLE_PACKAGES, pkgDir] },
  );
  await openPage(page, served.url);
  const box = page.getByRole("textbox", { name: "Note" });
  const words = "Words the user wrote, then took back.";
  await writeField(box, words);
  await sending(page, "the note", () =>
    page.getByRole("button", { name: "Save", exact: true }).click(),
  );
  await expect(page.locator("#note .note-saved")).toHaveText(words);
  await expect(box).toHaveJSProperty("value", "");
  await undo(page);
  await expect(page.locator("#note .note-saved")).toHaveText("Saved words.");
  await expect(box).toHaveJSProperty("value", words);
  await page.locator("body").focus();
  await press(page, "g", "i");
  await expect(box).toBeFocused();
});
