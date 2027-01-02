/** What a new version or an arriving edit leaves of each open editor: its words, caret,
 *  focus and session, and the revision a draft aims at. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import type * as Clock from "../../../../dev/in_page/clock.ts";
import type * as DraftsRevisions from "../../../in_page/drafts_revisions.ts";
import type * as VersionPicker from "../../../in_page/version_picker.ts";
import type * as WidgetPreparation from "../../../in_page/widget_preparation.ts";
import {
  blurActive,
  openPanelThread,
  openThreads,
  PANEL_THREAD,
  panelField,
  pressKeys,
  selectWords,
  storedDraft,
  storedDraftText,
  textField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { JOURNEY_V1, NOTED_PAGE } from "../../harness/pages.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import { SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import {
  closePanelMenu,
  holdRoutes,
  oneFrame,
  openPage,
  pressDraftControl,
  refuse,
  rendered,
  resized,
  roundTrip,
  select,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import {
  BOX,
  chooseCommentTarget,
  postDraftEdit,
  tabDrafts,
  withContext,
  writeDraftElsewhere,
} from "./helpers.ts";
import { leafReload } from "../startup/helpers.ts";

interface RevWindow extends Window {
  __lfEditingDraft?: { node: Node; parent: Node; next: Node | null };
  __oldRendererRealm?: unknown;
  __rendererLifetime?: { hits: number };
  __deferredArrivalRan?: boolean;
  ownPrompt?: EventListener;
}
type EditorKind =
  | "authored"
  | "anchored-comment-box"
  | "reply"
  | "seated"
  | "edit"
  | "edit-unchanged"
  | "option";

test.use({ watchShifts: false });

const clock = inPage<typeof Clock>("dev/in_page/clock.js");
const draftsRevisions = inPage<typeof DraftsRevisions>(
  "tests/in_page/drafts_revisions.js",
);
const versionPicker = inPage<typeof VersionPicker>("tests/in_page/version_picker.js");
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

const REPLY_HOST_PAGE = leafPage(
  "reply",
  '<h1 id="h">Session store</h1><p id="intro">Redis, with a signed-cookie fallback for reads.</p>',
);
const DEFAULT_BODY =
  '<h1 id="subject">Editor continuity</h1>' +
  '<p id="passage">A stable passage stays exact across the revision.</p>' +
  '<textarea id="authored-draft" aria-label="Authored draft" style="height:80px"></textarea>' +
  '<lf-draft id="draft-root"><pre>Current editable text.</pre></lf-draft>' +
  '<lf-group id="choice-root" label="Which choice?"><h2 id="choice-root-h">Which choice?</h2>' +
  '<lf-options id="options-root"><lf-option id="initial">Initial choice</lf-option></lf-options></lf-group>' +
  '<lf-test-plan id="command-root" label="Tasks"><lf-test-task id="seat-root" status="active" talk>What should we do?</lf-test-task></lf-test-plan>';

const editingSource = (mode: string, body = DEFAULT_BODY) =>
  leafPage("Editor continuity", body).replace(
    "</head>",
    `<script type="module">window.__rendererLifetime={birth:performance.timeOrigin,hits:0,version:'${mode}'};addEventListener('renderer-lifetime-probe',()=>window.__rendererLifetime.hits++);</script></head>`,
  );

const openLatest = (page: Page) => versionPicker.call("openLatest", page);
const latestPress = (page: Page) =>
  page
    .locator(".lf-floating-panel .lf-compose-press")
    .filter({ hasText: "Open latest", visible: true });
const timeOrigin = (page: Page) => page.evaluate(() => performance.timeOrigin);

async function openEditor(page: Page, kind: EditorKind): Promise<Locator> {
  if (kind === "authored") return page.locator("#authored-draft");
  if (kind === "seated") {
    await page.locator("#seat-root .lf-test-comment").click();
    const box = page.locator("#seat-root .lf-test-threads .lf-response-control");
    await expect(box).toBeFocused();
    return box;
  }
  if (kind === "edit" || kind === "edit-unchanged") {
    await page.locator('#draft-root [data-lf-draft-action="edit"]').click();
    return page.locator("#draft-root leaf-text");
  }
  if (kind === "option")
    return page.locator("#options-root .lf-options-write leaf-text");
  await page.locator("#passage").click({ clickCount: 3 });
  await page.keyboard.press("c");
  const draft = page.locator(".lf-anchored-comment-box-draft leaf-text");
  await expect(draft).toBeFocused();
  if (kind === "anchored-comment-box") return draft;
  await writeField(draft, "A canonical root comment.");
  await page.keyboard.press("Control+Enter");
  await roundTrip(page);
  await page.keyboard.press("c");
  const reply = page.locator(".lf-margin-preview .lf-thread-reply leaf-text");
  await expect(reply).toBeFocused();
  return reply;
}

const setBackward = (ed: Locator, a: number, b: number) =>
  ed.evaluate(
    (el, [s, e]: readonly [number, number]) =>
      (el as HTMLInputElement).setSelectionRange(s, e, "backward"),
    [a, b] as const,
  );

const editingRead = (ed: Locator) =>
  ed.evaluate((el) => {
    const i = el as HTMLInputElement;
    return {
      value: i.value,
      focused: i.matches(":focus"),
      caret: [i.selectionStart, i.selectionEnd, i.selectionDirection],
    };
  });

const caretSpan = (ed: Locator) =>
  ed.evaluate((el) => [
    (el as HTMLInputElement).selectionStart,
    (el as HTMLInputElement).selectionEnd,
  ]);

async function publishAndOpen(
  page: Page,
  served: ServedPage,
  html: string,
  note: string,
  version = 2,
) {
  await served.publish(version, html, note);
  await told(page);
  await openLatest(page);
  await waitForRevision(page, version);
}

async function replaceDoc(
  page: Page,
  served: ServedPage,
  html = editingSource("after"),
  v = 2,
) {
  const birth = await timeOrigin(page);
  await served.publish(v, html, "Change real inline module body");
  await told(page);
  if ((await timeOrigin(page)) === birth) await openLatest(page);
  await waitForRevision(page, v);
  expect(await timeOrigin(page)).not.toBe(birth);
}

async function sendAndReadComment(page: Page, served: ServedPage, words: string) {
  await page.keyboard.press("ControlOrMeta+Enter");
  await roundTrip(page);
  const matches = (await served.readEvents()).filter((e) => e["text"] === words);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

const CREW =
  '<section id="crew"><h2>Crew</h2><lf-draft id="crew-note"><pre>Two on deck.</pre></lf-draft></section>';
const CREW_PAGE = leafPage(
  "Crew",
  `<h1>Crew list</h1><p id="lede">Four boats.</p>${CREW}`,
);

async function dropCrewWhileEditing(
  page: Page,
  pageDir: string,
  words: string,
  rev: number,
) {
  await page.locator("#crew-note").hover();
  await pressDraftControl(page, "edit", "crew-note");
  await writeField(page.locator("#crew-note leaf-text"), words);
  await roundTrip(page);
  fs.writeFileSync(
    path.join(pageDir, "index.html"),
    CREW_PAGE.replace(CREW, ""),
    "utf8",
  );
  await latestPress(page).click();
  await waitForRevision(page, rev);
  await consumeBrowserErrors(page, { code: "words-left-screen", words });
  await openThreads(page);
  const listed = page.locator(".lf-fp-draft");
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText(words);
  return listed;
}

test("empty panel reply stays focused across in-place revision and defers executable reload until blur", async ({
  page,
  serve,
}) => {
  const served = await serve(REPLY_HOST_PAGE);
  const root = (
    await served.appendEvent({
      kind: "comment",
      author: "agent",
      agent: "Claude",
      revision: 1,
      text: "Should reads fall back?",
      question: true,
    })
  ).id;
  await openPage(page, served.baseUrl);
  await openPanelThread(page, root);
  const ed = panelField(page);
  await ed.click();
  await expect(ed).toBeFocused();
  await expect(ed).toHaveAttribute("name", "reply");
  await expect(ed).toHaveJSProperty("value", "");

  const birth = await timeOrigin(page);
  const meta = page.locator('meta[name="lf-revision"][data-lf-runtime]');
  const rev = Number(await meta.getAttribute("content"));
  const inPlace = REPLY_HOST_PAGE.replace("signed-cookie", "session-cookie");
  await served.publish(rev + 1, inPlace, "Revise beside empty reply");
  await waitForRevision(page, rev + 1);
  expect(await timeOrigin(page)).toBe(birth);
  await expect(ed).toBeFocused();
  await expect(ed).toHaveJSProperty("value", "");

  await served.publish(
    rev + 2,
    inPlace.replace(
      "</head>",
      '<script type="module">window.pageRevision = 3;</script></head>',
    ),
    "Revise scripts beside empty reply",
  );
  await told(page);
  await oneFrame(page);
  expect(await timeOrigin(page)).toBe(birth);
  await expect(meta).toHaveAttribute("content", String(rev + 1));
  await expect(ed).toBeFocused();

  await Promise.all([leafReload(page, { waitUntil: "commit" }), blurActive(page)]);
  await waitUntilReady(page);
  await waitForRevision(page, rev + 2);
  expect(await timeOrigin(page)).not.toBe(birth);
});

test("foreign edits replay in order under a live draft and apply on discard", async ({
  page,
  serve,
}) => {
  const served = await serve(JOURNEY_V1);
  await openPage(page, served.url);
  const draft = page.locator("#draft-ops");
  await draft.locator('[data-lf-draft-action="edit"]').click();
  const ed = draft.locator("leaf-text");
  await writeField(ed, "Local unsent words.");
  await draft.evaluate((node) => {
    (window as RevWindow).__lfEditingDraft = {
      node,
      parent: node.parentNode!,
      next: node.nextSibling,
    };
    node.remove();
  });
  await oneFrame(page);
  await consumeBrowserErrors(page, { code: "words-left-screen" });
  await page.evaluate(() => {
    const s = (window as RevWindow).__lfEditingDraft!;
    s.parent.insertBefore(s.node, s.next);
  });
  await expect(ed).toHaveJSProperty("value", "Local unsent words.");
  await ed.focus();

  await postDraftEdit(served, "draft-ops", "Foreign first edit.");
  await postDraftEdit(served, "draft-ops", "Foreign committed words.");
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "board",
    verb: "move",
    detail: { unit: "card-x", value: "col-done", rank: "0i" },
  });
  await told(page);
  await expect(page.locator("#col-done #card-x")).toHaveCount(1);
  await expect(ed).toHaveJSProperty("value", "Local unsent words.");

  await page.route("**/api/state*", refuse);
  await pressDraftControl(page, "cancel", "draft-ops");
  await clock.call("awaitTick", page);
  await clock.waitFor("hasTicked", page);
  await expect(draft.locator(".lf-draft-body")).toHaveText("Foreign committed words.");
});

test("untouched and emptied reply follow live revisions", async ({ page, serve }) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);
  await selectWords(page, "#p1");
  await expect(page.locator(BOX)).toBeVisible();
  await page.locator(BOX).click();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Follow this discussion.",
  );
  await sending(page, "comment", () => page.keyboard.press("ControlOrMeta+Enter"));

  const sent = (await served.readEvents()).at(-1)!;
  const thread = page.locator(
    `.lf-margin-thread .lf-page-thread[data-lf-thread="${String(sent["id"])}"]`,
  );
  const reply = thread.locator("leaf-text");
  await expect(thread).toBeFocused();
  await textField(thread, { name: "Reply", exact: true }).click();
  await expect(reply).toBeFocused();

  const v2 = NOTED_PAGE.replace(
    "A short second passage.",
    "A revised short second passage.",
  );
  await served.publish(2, v2, "v2");
  await waitForRevision(page, 2);
  await expect(reply).toBeVisible();

  await writeField(reply, "A thought I changed my mind about.");
  await writeField(reply, "");
  expect(await storedDraftText(page, `reply:${String(sent["id"])}`)).toBe("");
  await served.publish(3, v2.replace("revised short", "twice-revised short"), "v3");
  await waitForRevision(page, 3);
  await expect(reply).toHaveJSProperty("value", "");
  await expect(reply).toBeFocused();
});

for (const kind of [
  "authored",
  "anchored-comment-box",
  "reply",
  "seated",
  "edit",
  "edit-unchanged",
  "option",
] as const) {
  test(`executable revision preserves focus, value, and backward selection (${kind})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(editingSource("overlay"));
    await openPage(page, served.baseUrl);
    const ed = await openEditor(page, kind);
    if (kind !== "edit-unchanged")
      await writeField(ed, "Kept words with a selected span.");
    await setBackward(ed, 5, 10);
    const before = await editingRead(ed);
    await page.evaluate(() => {
      (window as RevWindow).__oldRendererRealm = true;
      dispatchEvent(new Event("renderer-lifetime-probe"));
    });
    const beforeDigest = await page
      .locator('meta[name="lf-reload-digest"]')
      .getAttribute("content");

    await replaceDoc(page, served, editingSource("page"));
    const realm = await page.evaluate(() => {
      dispatchEvent(new Event("renderer-lifetime-probe"));
      const w = window as RevWindow;
      return {
        digest: document
          .querySelector('meta[name="lf-reload-digest"]')
          ?.getAttribute("content"),
        oldGone: w.__oldRendererRealm === undefined,
        hits: w.__rendererLifetime?.hits,
      };
    });
    expect(realm.digest).not.toBe(beforeDigest);
    expect([realm.oldGone, realm.hits]).toEqual([true, 1]);
    expect(await editingRead(ed)).toEqual(before);
  });
}

test("rewrapped radio group keeps chosen option in place", async ({ page, serve }) => {
  const pageWith = (w: string) =>
    leafPage(
      "Pace",
      `<h1 id="subject">Pace</h1><form id="f"><${w} id="group">` +
        '<label><input type="radio" name="pace" id="slow"> slow</label>' +
        `<label><input type="radio" name="pace" id="steady" checked> steady</label></${w}></form>`,
    );
  const served = await serve(pageWith("p"));
  await openPage(page, served.baseUrl);
  await page.locator("#slow").check();
  const birth = await timeOrigin(page);
  const rev = Number(
    await page
      .locator('meta[name="lf-revision"][data-lf-runtime]')
      .getAttribute("content"),
  );
  await served.publish(rev + 1, pageWith("div"), "Rewrap the options");
  await waitForRevision(page, rev + 1);
  expect(await timeOrigin(page)).toBe(birth);
  await expect(page.locator("div#group #slow")).toBeChecked();
});

test("fresh revision turning an input into type=file leaves its words behind", async ({
  page,
  serve,
}) => {
  const body =
    '<h1 id="subject">Form</h1><p><input id="who" aria-label="Name" autocomplete="off">' +
    '<input id="where" aria-label="Place" autocomplete="off"></p>';
  const served = await serve(editingSource("before", body));
  await openPage(page, served.baseUrl);
  await page.locator("#who").fill("Ada");
  await page.locator("#where").fill("Rome");
  await replaceDoc(
    page,
    served,
    editingSource("after", body.replace('id="who"', 'id="who" type="file"')),
  );
  await expect(page.locator("#where")).toHaveValue("Rome");
});

for (const [name, field] of [
  ["a text box", '<textarea id="line" aria-label="Line">The law stands.</textarea>'],
  [
    "an editable passage",
    '<div id="line" role="textbox" aria-label="Line" contenteditable="true"><p>The law stands.</p><p>For now.</p></div>',
  ],
] as const)
  test(
    `an edit undone in ${name} leaves nothing unsent when a revision rewrites it`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const source = leafPage("Lines", `<h1 id="subject">Lines</h1>${field}`);
      const served = await serve(source);
      await openPage(page, served.baseUrl);
      const line = page.getByLabel("Line", { exact: true });
      const read = () =>
        line.evaluate((node) =>
          "value" in node ? String(node.value) : node.textContent,
        );
      const start = await read();
      await line.click();
      await page.keyboard.type("Across ");
      expect(await read()).not.toBe(start);
      await expect(async () => {
        await page.keyboard.press("ControlOrMeta+z");
        expect(await read()).toBe(start);
      }).toPass({ timeout: SERVED_TIMEOUT_MS });
      await page.locator("#subject").click();
      // The second revision finds the words of the first, which the user never typed.
      for (const [revision, words] of [
        [2, "was scrapped"],
        [3, "was mended"],
      ] as const) {
        await served.publish(revision, source.replace("stands", words), "Correct it");
        await waitForRevision(page, revision);
        await expect.poll(read).toContain(`The law ${words}.`);
      }
      await expect(panelField(page)).toHaveJSProperty("value", "");
      // The author's words went, where the watch looks for the user's.
      await consumeBrowserErrors(page, { code: "words-left-screen", words: start });
    },
  );

test(
  "a line a script writes in a field after an undone edit isn't the user's",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const editor =
      '<textarea id="line" aria-label="Line">First line</textarea>' +
      `<button onclick="document.getElementById('line').value = 'Second line'">Next</button>`;
    const source = leafPage("Lines", `<h1 id="subject">Lines</h1>${editor}`);
    const served = await serve(source);
    await openPage(page, served.baseUrl);
    const line = page.getByLabel("Line", { exact: true });
    await line.click();
    await page.keyboard.type("Across ");
    await expect(line).not.toHaveValue("First line");
    await expect(async () => {
      await page.keyboard.press("ControlOrMeta+z");
      await expect(line).toHaveValue("First line", { timeout: 0 });
    }).toPass({ timeout: SERVED_TIMEOUT_MS });
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(line).toHaveValue("Second line");
    await served.publish(2, source.replace(editor, ""), "Take the editor out");
    await waitForRevision(page, 2);
    await expect(line).toHaveCount(0);
    await expect(panelField(page)).toHaveJSProperty("value", "");
  },
);

test("words typed in a closed shadow root outlast the revision that redraws it", async ({
  page,
  serve,
}) => {
  const pageWith = (words: string) =>
    leafPage(
      "Porch",
      '<h1 id="subject">Porch</h1><div id="porch"><template shadowrootmode="closed">' +
        `<input id="shade" aria-label="Shade" autocomplete="off"><p>${words}</p></template></div>`,
    );
  const served = await serve(pageWith("Which shade?"));
  await openPage(page, served.baseUrl);
  await expect(page.getByText("Which shade?")).toBeVisible();
  await page.getByLabel("Shade").click();
  await page.keyboard.type("awning");
  await expect(page.getByLabel("Shade")).toHaveValue("awning");
  await served.publish(2, pageWith("Which shade, again?"), "Ask again");
  await told(page);
  await expect(page.getByText("Which shade?")).toBeVisible();
  await expect(page.getByLabel("Shade")).toHaveValue("awning");
  await page.locator("#subject").click();
  await waitForRevision(page, 2);
  await expect(page.getByText("Which shade, again?")).toBeVisible();
  await expect(panelField(page)).toHaveJSProperty("value", "Shade: awning");
  await consumeBrowserErrors(page, { code: "words-left-screen", words: "awning" });
});

test("reload after staying at a revision's leave prompt keeps words typed since", async ({
  page,
  serve,
}) => {
  const body =
    '<h1 id="subject">Form</h1><p><input id="who" aria-label="Name" autocomplete="off"></p><p id="later">Later.</p>';
  const served = await serve(editingSource("before", body));
  await openPage(page, served.baseUrl);
  await page.locator("#who").click();
  await page.locator("#who").fill("Ada");
  await blurActive(page);
  const waitNav = async () => {
    if (await page.evaluate(() => "navigation" in window)) {
      await page.waitForFunction(() => window.navigation?.transition === null);
    }
  };
  await waitNav();
  await page.evaluate(() => {
    location.hash = "#later";
  });
  await waitNav();
  page.on("dialog", (d) => void d.dismiss());
  await page.evaluate(() => {
    const p = (e: BeforeUnloadEvent) => (e.preventDefault(), (e.returnValue = ""));
    (window as RevWindow).ownPrompt = p;
    addEventListener("beforeunload", p);
  });
  await Promise.all([
    page.waitForEvent("dialog"),
    served.publish(2, editingSource("after", body), "Change the page's module"),
  ]);
  await page.evaluate(() => history.back());
  await page.waitForFunction(() => location.hash === "");
  await page.locator("#who").fill("Grace");
  await page.evaluate(() => {
    const p = (window as RevWindow).ownPrompt;
    if (p) removeEventListener("beforeunload", p);
  });
  await page.reload();
  await waitUntilReady(page);
  await expect(page.locator("#who")).toHaveValue("Grace");
});

test("non-editor thread location stays unfocused across executable replacement", async ({
  page,
  serve,
}) => {
  const served = await serve(editingSource("before"));
  await openPage(page, served.baseUrl);
  await openEditor(page, "reply");
  await page.keyboard.press("Escape");
  expect(await tabDrafts.call("focusedDraft", page)).toBeNull();
  await replaceDoc(page, served);
  await expect(page.locator(".lf-anchored-comment-box-draft leaf-text")).toBeHidden();
  expect(await tabDrafts.call("focusedDraft", page)).toBeNull();
});

for (const reader of ["panel", "card"] as const) {
  test(`executable revision keeps user on focused message (${reader})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(editingSource("before"));
    const root = (
      await served.appendEvent({
        kind: "comment",
        author: "user",
        revision: 1,
        text: "What does this passage hold?",
        ...(reader === "card"
          ? { anchor: { element: "passage", quote: "A stable passage" } }
          : {}),
      })
    ).id;
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Claude",
      parent: root,
      revision: 1,
      text: "It holds the words a revision keeps exact.",
    });
    await openPage(page, served.baseUrl);
    await pressKeys(page, "g", "u");
    await page.waitForFunction(() =>
      Boolean(document.activeElement?.matches(".lf-msg[data-lf-message]")),
    );
    const key = await page.evaluate(
      () => (document.activeElement as HTMLElement).dataset["lfMessage"]!,
    );
    await replaceDoc(page, served);
    await expect(page.locator(`.lf-msg[data-lf-message="${key}"]`)).toBeFocused();
  });
}

test("put-away comment stays shut across executable revision", async ({
  page,
  serve,
}) => {
  const served = await serve(editingSource("before"));
  await openPage(page, served.baseUrl);
  const box = await openEditor(page, "anchored-comment-box");
  await writeField(box, "Words put away for later.");
  await page.keyboard.press("Escape");
  if (await box.isVisible()) await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
  await blurActive(page);
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await replaceDoc(page, served);
  await expect(box).toBeHidden();
});

test("live replacement and reload keep a resolved reply session", async ({
  page,
  serve,
}) => {
  const served = await serve(editingSource("before"));
  await openPage(page, served.baseUrl);
  const ed = await openEditor(page, "reply");
  const root = String(
    (await served.readEvents()).find((e) => e.kind === "comment")!["id"],
  );
  const words = "Keep this actual editing session through the executable replacement.";
  await writeField(ed, words);
  await setBackward(ed, 5, 12);
  await served.appendEvent({
    kind: "resolve",
    author: "agent",
    agent: "Codex",
    thread: root,
  });
  await told(page);
  await expect(ed).toBeFocused();
  const before = await editingRead(ed);
  const context = (await tabDrafts.call("focusedDraft", page))!.context;
  await replaceDoc(page, served);
  await expect(ed).toBeFocused();
  expect(await editingRead(ed)).toEqual(before);
  expect(await storedDraftText(page, context)).toBe(words);

  await page.reload();
  await waitUntilReady(page);
  const reply = page.locator(".lf-thread-reply leaf-text:focus");
  await expect(reply).toHaveCount(1);
  await expect(reply).toHaveJSProperty("value", words);
  expect(await caretSpan(reply)).toEqual([5, 12]);
  expect(await storedDraftText(page, context)).toBe(words);
});

for (const [kind, from, to] of [
  ["edit", "Current editable text.", "A revised authored draft body."],
  ["seated", "What should we do?", "What should we do next?"],
  ["option", "Initial choice", "A revised initial choice"],
] as const) {
  test(`in-place revision restores ${kind} editor`, async ({ page, serve }) => {
    const original = editingSource("same-module");
    const served = await serve(original);
    await openPage(page, served.baseUrl);
    const ed = await openEditor(page, kind);
    await writeField(ed, "An unsent edit keeps its exact selection.");
    await setBackward(ed, 4, 9);
    const before = await editingRead(ed);
    const birth = await timeOrigin(page);
    await publishAndOpen(
      page,
      served,
      original.replace(from, to),
      "Replace authored widget",
    );
    expect(await timeOrigin(page)).toBe(birth);
    await expect(ed).toBeVisible();
    await expect(ed).toBeFocused();
    expect(await editingRead(ed)).toEqual(before);
  });
}

test("mechanical caret failure during in-place revision leaves publication ready", async ({
  page,
  serve,
}) => {
  const original = editingSource("same-module");
  const served = await serve(original);
  await openPage(page, served.baseUrl);
  const ed = await openEditor(page, "edit");
  await writeField(ed, "The actual editor keeps these unsent words.");
  const before = await editingRead(ed);

  const later: Route[] = [];
  const firstHeld = Promise.withResolvers<Route>();
  const routeHandle = await page.route("**/api/state**", (r) => {
    later.push(r);
    firstHeld.resolve(r);
  });
  await draftsRevisions.call("failCaretOnInterface", page);
  const beforeReading = await page.locator("body").getAttribute("data-lf-reading");
  const errorPosted = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/event") &&
      r.request().method() === "POST" &&
      (r.request().postDataJSON() as { kind?: string } | null)?.kind === "error",
  );
  await served.publish(
    2,
    original.replace("Current editable text.", "New authored body."),
    "Fail caret",
  );
  const first = await firstHeld.promise;
  await served.appendEvent({
    id: "installation-evidence",
    kind: "comment",
    author: "agent",
    revision: 2,
    text: "This fact joins the first installed publication.",
    anchor: { element: "passage" },
  });
  const answer = await first.fetch();
  const firstReading = (
    (await answer.json()) as { patch: { at: string[]; value: string }[] }
  ).patch.find((c) => c.at.length === 1 && c.at[0] === "reading")!.value;
  expect(firstReading).not.toBe(beforeReading);
  later.splice(later.indexOf(first), 1);
  await first.fulfill({ response: answer });
  await errorPosted;

  await draftsRevisions.waitFor("caretFailedAt", page, [2]);
  await expect(ed).toHaveJSProperty("value", before.value);
  await expect(page.locator("body")).toHaveAttribute("data-lf-reading", firstReading);
  await widgetPreparation.waitFor("applicationPresented", page);
  const errors = await consumeBrowserErrors(page, "mechanical caret fixture failed");
  expect(errors).toHaveLength(1);
  expect(String(errors[0]!.values["text"])).toContain("Revision continuity failed");
  await draftsRevisions.waitFor("readsRevision", page, [2]);
  const reported = (await served.readEvents()).filter((e) => e.kind === "error");
  expect(reported).toHaveLength(1);
  expect(String(reported[0]!["text"])).toMatch(
    /^Revision continuity failed: mechanical caret fixture failed\n/,
  );

  await routeHandle.dispose();
  for (const r of later) await r.continue().catch(() => {});
});

test("fresh revision caret failure does not strand deferred arrivals", async ({
  page,
  serve,
}) => {
  const served = await serve(editingSource("before"));
  await openPage(page, served.baseUrl);
  const ed = await openEditor(page, "edit");
  await writeField(ed, "Fresh words preserve exact original draft attempt.");
  await setBackward(ed, 4, 9);
  const revised = editingSource("after").replace(
    "window.__rendererLifetime=",
    "import {afterPresentation} from '/runtime/leaf.js';afterPresentation(()=>window.__deferredArrivalRan=true);\n" +
      "const f=customElements.get('leaf-text').prototype,s=f.setSelectionRange;\n" +
      "f.setSelectionRange=function(a,b,d){if(a===4&&b===9)throw new Error('fresh mechanical caret fixture failed');return s.call(this,a,b,d)};\n" +
      "window.__rendererLifetime=",
  );
  await publishAndOpen(page, served, revised, "Fresh executable with failure");
  const errors = await consumeBrowserErrors(
    page,
    "fresh mechanical caret fixture failed",
  );
  expect(await page.evaluate(() => document.body.dataset["lfPresented"] === "1")).toBe(
    true,
  );
  await page.waitForFunction(() => (window as RevWindow).__deferredArrivalRan === true);
  expect(errors).toHaveLength(1);
  expect(String(errors[0]!.values["text"])).toContain("Revision continuity failed");
});

const MUTABLE_SOURCE = editingSource(
  "mutable",
  '<h1>Mutable words</h1><lf-draft id="mutable"><pre>The words first shown.</pre></lf-draft>',
).replace(
  "</head>",
  "<style>@media(max-width:600px){#mutable{display:none}}</style></head>",
);

for (const change of [
  "widget",
  "revision",
  "dragged-revision",
  "hidden-revision",
  "window-revision",
  "reloaded-revision",
] as const) {
  test(`changed widget words never dismiss unfinished comment (${change})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(MUTABLE_SOURCE);
    await openPage(page, served.baseUrl);
    const shown = page.locator("#mutable .lf-draft-body");
    await expect(shown).toHaveText("The words first shown.");
    const b = await shown.evaluate((e) => {
      const r = document.createRange();
      r.selectNodeContents(e);
      const { left, right, top, height } = r.getBoundingClientRect();
      return { left, right, midY: top + height / 2 };
    });
    await select(page, [b.left + 1, b.midY], [b.right - 1, b.midY]);
    await page.keyboard.press("c");
    const ed = page.locator(BOX);
    const words = "Keep this unfinished observation.";
    await writeField(ed, words);
    await pressKeys(page, "Home", "Shift+ArrowRight");
    const caret = await caretSpan(ed);
    await rendered(page);

    if (change === "dragged-revision") {
      const prev = (await ed.boundingBox())!;
      const grip = (await page
        .locator(".lf-anchored-comment-box > .lf-surface-grip")
        .boundingBox())!;
      const [x, y] = [grip.x + grip.width / 2, grip.y + 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 60, y + 80, { steps: 8 });
      await page.mouse.up();
      await page.waitForFunction(
        (p: { x: number; y: number }) => {
          const r = document
            .querySelector(".lf-response-control")!
            .getBoundingClientRect();
          return Math.abs(r.x - p.x + 60) < 1 && Math.abs(r.y - p.y - 80) < 1;
        },
        { x: prev.x, y: prev.y },
      );
      await expect(ed).toBeFocused();
    }
    if (change === "window-revision") {
      await resized(page, 480, 900);
      await expect(ed).toBeVisible();
      await expect(ed).toBeFocused();
      await rendered(page);
    }
    const edBefore = (await ed.boundingBox())!;
    const hidden = change === "hidden-revision" || change === "reloaded-revision";
    if (hidden) {
      await page.keyboard.press("Escape");
      await page.mouse.click(5, 600);
    }
    if (change === "widget") {
      await postDraftEdit(served, "mutable", "Different saved words.");
    } else {
      await served.publish(
        2,
        MUTABLE_SOURCE.replace("The words first shown.", "Different saved words."),
        "v2",
      );
    }
    await told(page);
    if (change !== "widget") {
      await rendered(page);
      if (!hidden) await openLatest(page);
      await waitForRevision(page, 2);
    }
    if (change === "reloaded-revision") {
      await page.reload();
      await waitUntilReady(page);
      await expect(ed).toBeHidden();
    }
    if (hidden) {
      await pressKeys(page, "g", "i");
      await expect(ed).toBeFocused();
    }
    await expect(shown).toHaveText("Different saved words.");
    await rendered(page);
    if (!hidden) {
      const after = (await ed.boundingBox())!;
      expect(Math.abs(after.x - edBefore.x)).toBeLessThan(1);
      expect(Math.abs(after.y - edBefore.y)).toBeLessThan(1);
    }
    await expect(ed).toBeVisible();
    await expect(ed).toBeFocused();
    await expect(ed).toHaveJSProperty("value", words);
    if (change !== "reloaded-revision") expect(await caretSpan(ed)).toEqual(caret);
    const sent = await sendAndReadComment(page, served, words);
    expect(sent["revision"]).toBe(1);
    expect((sent["anchor"] as { quote: string }).quote).toBe("The words first shown.");
  });
}

test("revisiting a passage recaptures v2 without losing words", async ({
  page,
  serve,
}) => {
  const source = editingSource("revisit");
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await selectWords(page, "#passage");
  await page.keyboard.press("c");
  const words = "An observation captured on the first revision.";
  await writeField(page.locator(BOX), words);
  await selectWords(page, "#subject");
  await rendered(page);
  await publishAndOpen(
    page,
    served,
    source.replace(
      "<title>Editor continuity</title>",
      "<title>A newer revision</title>",
    ),
    "v2",
  );
  await selectWords(page, "#passage");
  await page.keyboard.press("c");
  await expect(page.locator(BOX)).toHaveJSProperty("value", words);
  expect((await sendAndReadComment(page, served, words))["revision"]).toBe(2);
});

test("shared anchored comment box sends the revision its draft last aimed at", async ({
  browser,
  serve,
}) => {
  const source = editingSource("shared");
  const served = await serve(source);
  await withContext(browser, async (context) => {
    const first = await openPage(await context.newPage(), served.baseUrl);
    await chooseCommentTarget(first, "#passage");
    await first.keyboard.press("c");
    const ed = first.locator(BOX);
    await writeField(ed, "First words.");
    await served.publish(
      2,
      source.replace("Editor continuity", "A newer heading"),
      "v2",
    );
    const second = await openPage(await context.newPage(), served.baseUrl);
    await waitForRevision(second, 2);
    await second.keyboard.press("Escape");
    await chooseCommentTarget(second, "#passage");
    await second.keyboard.press("c");
    const words = "Both views now hold this revision's draft.";
    await writeField(second.locator(BOX), words);
    await expect(ed).toHaveJSProperty("value", words);
    await second.keyboard.press("Escape");
    await ed.focus();
    expect((await sendAndReadComment(first, served, words))["revision"]).toBe(2);
  });
});

test("arrivals mid-word keep the same field node, caret, and scroll", async ({
  page,
  serve,
}) => {
  let source = leafPage(
    "arrivals",
    '<h1 id="title">Arrivals</h1><p id="about">The first words the user comments on stand in this paragraph.</p>' +
      '<p id="other">Another paragraph the agent rewrites.</p>',
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await resized(page, 1280, 600);
  await selectWords(page, "#about");
  const field = page.locator(".lf-anchored-comment-box .lf-response-control");
  await expect(field).toBeVisible();
  await page.keyboard.press("c");
  await expect(field).toBeFocused();
  await page.keyboard.insertText(
    Array.from({ length: 60 }, (_, n) => `Line ${n} of the draft.`).join("\n"),
  );
  for (let i = 0; i < 8; i += 1) await page.keyboard.press("ArrowUp");
  await rendered(page);
  const node = (await field.elementHandle())!;
  const readStands = () =>
    field.evaluate((el, ref) => {
      const i = el as HTMLInputElement;
      return {
        same: el === ref,
        caret: i.selectionStart!,
        end: i.selectionEnd!,
        scroll: i.scrollTop,
        words: i.value,
      };
    }, node);
  let was = await readStands();
  expect(was.scroll).toBeGreaterThan(0);

  const undisturbed = async () => {
    await rendered(page);
    await expect(field).toBeFocused();
    expect(await readStands()).toEqual(was);
    await page.keyboard.type("x");
    await rendered(page);
    const now = await readStands();
    expect(now.words).toBe(
      `${was.words.slice(0, was.caret)}x${was.words.slice(was.caret)}`,
    );
    expect([now.same, now.caret]).toEqual([true, was.caret + 1]);
    was = now;
  };

  await served.appendEvent({
    kind: "comment",
    author: "agent",
    revision: 1,
    text: "A note on the same words.",
    anchor: { element: "about" },
  });
  await told(page);
  await undisturbed();

  source = source.replace("Another paragraph the agent rewrites.", "It is rewritten.");
  await served.publish(2, source, "Rewrite the other paragraph");
  await expect(page.locator("#other")).toHaveText("It is rewritten.");
  await undisturbed();

  source = source.replace(
    '<p id="about">',
    '<p id="above">New above.</p>\n<p id="about">',
  );
  await served.publish(3, source, "Put a paragraph above the passage");
  await expect(page.locator("#above")).toBeVisible();
  await undisturbed();
  await node.dispose();
});

test("removed section moves unsaved edit to Drafts and restores on return", async ({
  page,
  serve,
}) => {
  const served = await serve(CREW_PAGE);
  await openPage(page, served.baseUrl);
  const ed = page.locator("#crew-note leaf-text");
  for (const [rev, words, ending] of [
    [2, "Three on deck in winter.", "save"],
    [4, "Nobody on deck at all.", "cancel"],
  ] as const) {
    const listed = await dropCrewWhileEditing(page, served.pageDir, words, rev);
    await expect(listed).toContainText("Not on the page");
    fs.writeFileSync(path.join(served.pageDir, "index.html"), CREW_PAGE, "utf8");
    await waitForRevision(page, rev + 1);
    await expect(ed).toHaveJSProperty("value", words);
    await expect(listed).toHaveCount(0);
    await pressDraftControl(page, ending, "crew-note");
    await expect(ed).toHaveCount(0);
    await openThreads(page);
    await expect(listed).toHaveCount(0);
    await closePanelMenu(page);
  }
  await expect(page.locator("#crew-note")).toContainText("Three on deck in winter.");
});

test("pressing a removed section's draft puts it in the page comment box", async ({
  page,
  serve,
}) => {
  const served = await serve(CREW_PAGE);
  await openPage(page, served.baseUrl);
  const listed = await dropCrewWhileEditing(page, served.pageDir, "Four on deck.", 2);
  await listed.click();
  await expect(panelField(page)).toHaveJSProperty("value", "Four on deck.");
});

test("saving into a section that has gone keeps words and moves them to Drafts on update", async ({
  page,
  serve,
}) => {
  const served = await serve(CREW_PAGE);
  await openPage(page, served.baseUrl);
  await page.locator("#crew-note").hover();
  await pressDraftControl(page, "edit", "crew-note");
  const ed = page.locator("#crew-note leaf-text");
  await writeField(ed, "Four on deck.");
  await roundTrip(page);
  fs.writeFileSync(
    path.join(served.pageDir, "index.html"),
    CREW_PAGE.replace(CREW, ""),
    "utf8",
  );
  await expect(latestPress(page)).toBeVisible();
  await ed.press("ControlOrMeta+Enter");
  await expect(page.locator("#crew-note")).toContainText("Not saved; edit kept");
  await expect(ed).toHaveJSProperty("value", "Four on deck.");
  await consumeBrowserErrors(page, httpErrorConsole(400));
  await latestPress(page).click();
  await waitForRevision(page, 2);
  await openThreads(page);
  await expect(page.locator(".lf-fp-draft")).toContainText("Four on deck.");
});

test("executable revision keeps a reply where it was written", async ({
  page,
  serve,
}) => {
  // A reply the user writes in the floating panel's view of a thread goes on there,
  // with its words and selection, through a revision that reloads the page, rather
  // than moving into a card beside the thread's passage.
  const served = await serve(editingSource("before"));
  await openPage(page, served.baseUrl);
  await openEditor(page, "reply");
  const root = String(
    (await served.readEvents()).find((event) => event.kind === "comment")!["id"],
  );
  await page.keyboard.press("Escape");
  await openPanelThread(page, root);
  const reply = panelField(page);
  await reply.focus();
  await expect(reply).toHaveAttribute("name", "reply");
  await writeField(reply, "Words written in the panel's view.");
  await setBackward(reply, 6, 13);
  const before = await editingRead(reply);

  await replaceDoc(page, served);
  await expect(page.locator(`${PANEL_THREAD}[data-lf-thread="${root}"]`)).toBeVisible();
  await expect(reply).toBeFocused();
  expect(await editingRead(reply)).toEqual(before);
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
});

test("executable revision whose reply another tab cleared returns to the entry", async ({
  page,
  serve,
}) => {
  // A revision that reloads the page while the user writes a reply, whose words
  // another tab clears before the reload arrives, still returns the user to the entry:
  // the thread they were in opens again, though no words are left to put back.
  const served = await serve(editingSource("before"));
  await openPage(page, served.baseUrl);
  const editor = await openEditor(page, "reply");
  const root = String(
    (await served.readEvents()).find((event) => event.kind === "comment")!["id"],
  );
  await writeField(editor, "Words another tab clears.");
  const replyCtx = (await tabDrafts.call("focusedDraft", page))!.context;
  const written = await storedDraft(page, replyCtx);
  expect(written?.text).toBe("Words another tab clears.");

  // The reload's document waits until the words are cleared, so it is served the
  // drafts as they stand then (runtime/records/drafts.js, `lf-drafts`).
  await holdRoutes(page, "**_leaf-reload**", async (held) => {
    await served.publish(2, editingSource("after"), "Change the module");
    await told(page);
    // Open latest returns without waiting on the reload it starts, which waits here on
    // the held document.
    await openLatest(page);
    await held;
    const response = await page.request.post(
      `${new URL(page.url()).origin}/api/draft`,
      {
        data: {
          context: replyCtx,
          expect: written?.attempt ? [written.attempt] : [],
          record: { attempt: crypto.randomBytes(16).toString("hex"), text: "" },
        },
      },
    );
    expect(response.ok()).toBe(true);
    expect(await response.json()).toMatchObject({ written: true });
    await response.dispose();
  });
  await waitForRevision(page, 2);
  await expect(page.locator(`.lf-page-thread[data-lf-thread="${root}"]`)).toBeVisible();
});

test("executable revision does not restore a new draft generation", async ({
  page,
  serve,
}) => {
  const served = await serve(editingSource("before"));
  await openPage(page, served.baseUrl);
  const editor = await openEditor(page, "reply");
  await writeField(editor, "Old reply generation with selected words.");
  await setBackward(editor, 4, 9);
  const editing = (await tabDrafts.call("focusedDraft", page))!;
  // Another tab writes the same words as a new generation, which this document hears
  // only when the next one arrives with it.
  await page.route("**/api/drafts", refuse);
  await writeDraftElsewhere(page, editing.context, editing.words);
  const attempt = (await storedDraft(page, editing.context))!.attempt;
  await replaceDoc(page, served);
  // The entry's record still puts the user back in the reply, which now holds the
  // other tab's generation: the words come from the drafts store, never the handoff.
  const arrived = (await tabDrafts.call("focusedDraft", page))!;
  expect(arrived.context).toBe(editing.context);
  expect(arrived.attempt).toBe(attempt);
  expect(arrived.words).toBe(editing.words);
  await expect(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
  ).not.toBeVisible();
  const actual = await storedDraft(page, editing.context);
  expect(actual).not.toBeNull();
  expect(actual!.attempt).toBe(attempt);
  expect(actual!.text).toBe(editing.words);
});
