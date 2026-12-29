/** A state read the page can't present leaves everything the user stands in as it was:
 *  the box they type in, its words and selection, the open menu and the announcements. */
import type { Locator, Page, Route } from "playwright/test";
import {
  expectOpenThreads,
  openPanelThread,
  panelField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  goToVersions,
  openPage,
  panelMenuAt,
  panelSettled,
  refuse,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { openSeatBox } from "../drafts/helpers.ts";
import { expectPreviewWords } from "../startup/helpers.ts";
import { SEAT, VERDICT_FILES } from "../threads/support.ts";
import { pagesInPage, TWIN_V1, TWIN_V2 } from "./helpers.ts";

test.use({ watchShifts: false });

const VERDICT_PAGE = leafPage(
  "Inline rollback",
  '<h1>Review</h1><lf-group id="proposal-q" label="Ship it?">' +
    '<lf-verdict id="proposal" asks>Ship it?</lf-verdict></lf-group>',
);

interface WireState {
  agent: string;
  readonly active: { readonly revision: number };
  readonly versions: { version: number }[];
  readonly browser: {
    version_notes?: Record<string, string>;
    readonly views: Record<
      string,
      { readonly document: { readonly projection: { readonly entries: unknown[] } } }
    >;
  };
}

/** Run `cause` and hand the page the state it leads to with a malformed projection
 *  entry last, so the page renders the state and then rejects it. Every later read is
 *  refused until the returned function delivers the true state. */
async function rejectState(
  page: Page,
  served: ServedPage,
  cause: () => unknown,
  spoil?: (state: WireState) => void,
): Promise<() => Promise<void>> {
  const reads = "**/api/state*";
  let broken = false;
  await page.route(reads, async (route: Route) => {
    if (broken) return refuse(route);
    broken = true;
    const { "leaf-held-basis": _held, ...headers } = route.request().headers();
    const response = await route.fetch({ headers });
    const state = (await response.json()) as WireState;
    spoil?.(state);
    state.browser.views[
      String(state.active.revision)
    ]!.document.projection.entries.push(null);
    await route.fulfill({ status: response.status(), json: state });
  });
  const fault = "State presentation failed";
  await Promise.all([
    page.waitForEvent("console", (message) => message.text().includes(fault)),
    cause(),
  ]);
  expect(await consumeBrowserErrors(page, fault)).toHaveLength(1);
  return async () => {
    await page.unroute(reads);
    served.nudge();
    await told(page);
  };
}

const readSelection = (field: Locator) =>
  field.evaluate((node) => {
    const { selectionStart, selectionEnd, selectionDirection } =
      node as HTMLTextAreaElement;
    return [selectionStart, selectionEnd, selectionDirection] as const;
  });

const select = (
  field: Locator,
  range: readonly [number, number, "none" | "backward"],
): Promise<void> =>
  field.evaluate(
    (node, [start, end, direction]) =>
      (node as HTMLTextAreaElement).setSelectionRange(start, end, direction),
    range,
  );

for (const { id, words, range } of [
  { id: "empty", words: "", range: [0, 0, "none"] },
  { id: "draft", words: "keep this first message", range: [3, 12, "backward"] },
] as const) {
  test(`a failed agent root restores the focused first-message box (${id})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(VERDICT_PAGE, { files: VERDICT_FILES });
    await openPage(page, served.baseUrl);
    const { seat, box } = await openSeatBox(page, "#proposal");
    await writeField(box, words);
    await select(box, range);
    // Chromium reports a collapsed selection as `forward` whichever direction set it,
    // so compare with what the browser held rather than what was asked for.
    const selection = await readSelection(box);
    await expect(box).toBeFocused();

    let root = "";
    const deliver = await rejectState(page, served, async () => {
      root = (
        await served.appendEvent({
          kind: "comment",
          author: "agent",
          agent: "Codex",
          revision: 1,
          anchor: { element: "proposal" },
          text: "candidate root",
        })
      ).id;
    });
    const inline = seat.locator(`:scope > .lf-page-thread[data-lf-thread="${root}"]`);
    await expect(inline).toHaveCount(0);
    await expect(box).toHaveCount(1);
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", words);
    expect(await readSelection(box)).toEqual(selection);

    await deliver();
    await expect(inline.locator(".lf-msg-body")).toHaveText("candidate root");
    // The box the user opened is theirs until they put it away, words in it or not.
    await expect(box).toBeVisible();
    await expect(box).toHaveJSProperty("value", words);
  });
}

test("a failed resolution restores a focused inline reply", async ({ page, serve }) => {
  const served = await serve(VERDICT_PAGE, { files: VERDICT_FILES });
  const root = await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    anchor: { element: "proposal" },
    text: "keep discussing this",
  });
  await openPage(page, served.baseUrl);
  const thread = page.locator(`#proposal ${SEAT} > [data-lf-thread="${root.id}"]`);
  const reply = thread.locator(
    ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text",
  );
  const expectReplyKept = async () => {
    await expect(reply).toBeVisible();
    await expect(reply).toBeFocused();
    await expect(reply).toHaveJSProperty("value", "keep this inline reply");
    expect(await readSelection(reply)).toEqual([5, 16, "backward"]);
  };
  await writeField(reply, "keep this inline reply");
  await select(reply, [5, 16, "backward"]);
  await expectReplyKept();

  const deliver = await rejectState(page, served, () =>
    served.appendEvent({ kind: "resolve", author: "agent", thread: root.id }),
  );
  await expectReplyKept();

  await deliver();
  await expectReplyKept();
  // The remote resolution waits behind the thread's notice while the focused draft is
  // in view. The user can reveal it without losing their reply.
  const notice = thread.locator(".lf-thread-news");
  await expect(notice).toHaveText("1 new");
  await expectPreviewWords(notice, "Resolved");
  await expect(thread).not.toHaveAttribute("data-lf-resolved", "");
  await notice.click();
  await expect(thread.getByRole("button", { name: "Reopen" })).toBeVisible();
  await expect(reply).toHaveJSProperty("value", "keep this inline reply");
});

test("a failed resolution restores a focused panel reply", async ({ page, serve }) => {
  const served = await serve(TWIN_V1);
  const root = await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "which host answers?",
  });
  await openPage(page, served.baseUrl);
  const view = await openPanelThread(page, root.id);
  const draft = panelField(page);
  await writeField(draft, "keep this unfinished reply");
  await expect(draft).toBeFocused();
  await select(draft, [5, 12, "backward"]);

  const deliver = await rejectState(page, served, () =>
    served.appendEvent({ kind: "resolve", author: "agent", thread: root.id }),
  );
  await expect(draft).toHaveJSProperty("value", "keep this unfinished reply");
  await expect(draft).toBeFocused();
  expect(await readSelection(draft)).toEqual([5, 12, "backward"]);

  await deliver();
  // The view keeps the user's editing place and says the remote resolution in a notice
  // the user opens.
  const news = page.locator(".lf-fp-head .lf-thread-news");
  await expect(news).toHaveText("1 new");
  await expectPreviewWords(news, "Resolved");
  await expect(draft).toHaveJSProperty("value", "keep this unfinished reply");
  await news.click();
  await expect(view).toBeVisible();
  // A thread the agent resolved names the agent before Reopen, as a card's does.
  await expect(
    page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)"),
  ).toHaveAccessibleName(/Resolved by \w+ · Reopen$/);
  await expect(draft).toHaveJSProperty("value", "keep this unfinished reply");
});

test("a failed state keeps focus in the open Versions menu", async ({
  page,
  serve,
}) => {
  const served = await serve(TWIN_V1);
  await openPage(page, served.baseUrl);
  await served.publish(2, TWIN_V2, "a twin");
  await waitForRevision(page, 2);
  await page.locator("body").focus();
  const versions = await goToVersions(page);
  // The key lands on the version before the one shown.
  const row = versions.locator(".lf-fp-version > .lf-fp-item").last();
  await expect(row).toBeFocused();

  const deliver = await rejectState(page, served, () => served.nudge());
  await expect(versions).toBeVisible();
  await expect(row).toBeFocused();
  await deliver();
});

test("a reply notice survives a failed state and keeps its agent", async ({
  page,
  serve,
}) => {
  // The rejected state reaches panel and version rendering first. It must announce no
  // reply, leave no version behind and leave the reply out of the thread; the complete
  // retry announces the reply once, with the agent recorded on the message.
  const served = await serve(TWIN_V1);
  const root = await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "which host answers?",
  });
  await openPage(page, served.baseUrl);
  await expectOpenThreads(page, 1);
  const field = page.locator(".lf-fp-field leaf-text");
  const closePanel = async () => {
    await page.locator(".lf-fp-close").click();
    await panelSettled(page, false);
  };
  await served.publish(2, TWIN_V2, "a twin");
  await waitForRevision(page, 2);
  await expect(field).not.toHaveAttribute("placeholder", /this one does/);
  await openPanelThread(page, root.id);
  await writeField(panelField(page), "keep this unfinished reply");
  await closePanel();

  const agent = await pagesInPage.call("agentName", page);
  expect(agent).toBeTruthy();
  expect(agent).not.toBe("Rejected agent");
  const deliver = await rejectState(
    page,
    served,
    () =>
      served.appendEvent({
        kind: "reply",
        author: "agent",
        agent: "Codex",
        parent: root.id,
        text: "this one does",
      }),
    (state) => {
      state.agent = "Rejected agent";
      const last = state.versions.at(-1)!;
      const rejected = { ...last, version: last.version + 100 };
      state.versions.push(rejected);
      (state.browser.version_notes ??= {})[rejected.version] = "Rejected version";
    },
  );
  expect(await pagesInPage.call("agentName", page)).toBe(agent);

  let view = await openPanelThread(page, root.id);
  const agentWords = ".lf-msg[data-lf-author=agent] .lf-msg-body";
  await expect(view.locator(agentWords)).toHaveCount(0);
  await expect(view.locator(".lf-msg[data-lf-author=user] .lf-msg-body")).toHaveText(
    "which host answers?",
  );
  await expect(panelField(page)).toHaveJSProperty(
    "value",
    "keep this unfinished reply",
  );
  await closePanel();

  await expect(await panelMenuAt(page, "versions")).not.toContainText(
    "Rejected version",
  );
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  expect((await field.getAttribute("placeholder")) ?? "").not.toContain(
    "this one does",
  );
  expect(await page.locator(".lf-live").textContent()).not.toContain("this one does");

  await deliver();
  await expect(page.locator(".lf-live")).toHaveText("Codex: this one does");
  await expect(field).not.toHaveAttribute("placeholder", /this one does/);
  view = await openPanelThread(page, root.id);
  await expect(view.locator(agentWords)).toHaveText("this one does");
  await expect(
    view.locator(".lf-msg[data-lf-author=agent] > .lf-msg-head b"),
  ).toHaveText("Codex");
});
