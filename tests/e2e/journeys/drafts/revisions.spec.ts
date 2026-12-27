/** Executable revisions and layer re-vendoring while writing replies. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import type * as VersionPicker from "../../../in_page/version_picker.ts";
import {
  openPanelThread,
  PANEL_THREAD,
  panelField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  leafPage,
  runLeaf,
  type ServedPage,
  type ServeFixture,
  startServer,
} from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  openPage,
  refuse,
  roundTrip,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import {
  type DraftRecord,
  restarting,
  storedDraft,
  tabDrafts,
  withContext,
} from "../../browser/drafts/helpers.ts";

test.use({ watchShifts: false });

const versionPicker = inPage<typeof VersionPicker>("tests/in_page/version_picker.js");

const DEFAULT_BODY =
  '<h1 id="subject">Editor continuity</h1>' +
  '<p id="passage">A stable passage stays exact across the revision.</p>' +
  '<textarea id="authored-draft" aria-label="Authored draft" style="height:80px"></textarea>' +
  '<lf-draft id="draft-root"><pre>Current editable text.</pre></lf-draft>' +
  '<lf-group id="choice-root" label="Which choice?"><h2 id="choice-root-h">Which choice?</h2>' +
  '<lf-options id="options-root"><lf-option id="initial">Initial choice</lf-option></lf-options></lf-group>' +
  '<lf-test-plan id="command-root" label="Tasks"><lf-test-task id="seat-root" status="active" talk>What should we do?</lf-test-task></lf-test-plan>';

const editingRevisionSource = (mode: string) =>
  leafPage("Editor continuity", DEFAULT_BODY).replace(
    "</head>",
    `<script type="module">window.__rendererLifetime={birth:performance.timeOrigin,hits:0,version:'${mode}'};addEventListener('renderer-lifetime-probe',()=>window.__rendererLifetime.hits++);</script></head>`,
  );

const openLatest = (page: Page) => versionPicker.call("openLatest", page);
const timeOrigin = (page: Page) => page.evaluate(() => performance.timeOrigin);

const editingRead = (editor: Locator) =>
  editor.evaluate((el) => {
    const input = el as HTMLInputElement;
    return {
      value: input.value,
      focused: input.matches(":focus"),
      caret: [input.selectionStart, input.selectionEnd, input.selectionDirection],
    };
  });

async function openEditingReply(page: Page, serve: ServeFixture): Promise<ServedPage> {
  const served = await serve(editingRevisionSource("before"));
  await openPage(page, served.baseUrl);
  await page.locator("#passage").click({ clickCount: 3 });
  await page.keyboard.press("c");
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "An anchored root.",
  );
  await page.keyboard.press("ControlOrMeta+Enter");
  await roundTrip(page);
  await page.keyboard.press("c");
  return served;
}

async function replaceEditingDocument(page: Page, served: ServedPage): Promise<void> {
  const birth = await timeOrigin(page);
  await served.publish(
    2,
    editingRevisionSource("after"),
    "Change real inline module body",
  );
  await told(page);
  if ((await timeOrigin(page)) === birth) await openLatest(page);
  await waitForRevision(page, 2);
  expect(await timeOrigin(page)).not.toBe(birth);
}

/** Write a new generation of `context` over `over` (or the current stored draft) and
 *  return its attempt token, working even while `page` is mid-navigation. */
async function writeDraftOver(
  page: Page,
  context: string,
  text: string,
  over?: DraftRecord | null,
): Promise<string> {
  const current = over ?? (await storedDraft(page, context));
  const attempt = crypto.randomBytes(16).toString("hex");
  const origin = new URL(page.url()).origin;
  const response = await page.request.post(`${origin}/api/draft`, {
    data: {
      context,
      expect: current?.attempt ? [current.attempt] : [],
      record: { attempt, text },
    },
  });
  try {
    const body = (await response.json()) as { written?: boolean };
    if (!response.ok() || !body.written) {
      throw new Error(
        `writeDraftOver(${context}) failed (${response.status()}): ${JSON.stringify(body)}`,
      );
    }
    return attempt;
  } finally {
    await response.dispose();
  }
}

test("a re-vendor waits for the reply being written", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  // A re-vendor replaces the page's server under a tab whose user is writing a reply.
  // The tab hears the newer layer as a revision and holds it while the words are
  // unsent, then follows it once they are sent, rather than reloading mid-keystroke.
  const served = await serve(editingRevisionSource("before"), {
    lifetime: "persistent",
  });
  const port = Number(new URL(served.baseUrl).port);
  const extras: { stop(): Promise<void> }[] = [];
  try {
    await withContext(browser, async (context) => {
      const page = await openPage(await context.newPage(), served.baseUrl);
      await page.locator("#passage").click({ clickCount: 3 });
      await page.keyboard.press("c");
      await writeField(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "An anchored root.",
      );
      await page.keyboard.press("ControlOrMeta+Enter");
      await roundTrip(page);
      const root = String(
        (await served.readEvents()).find((event) => event.kind === "comment")!["id"],
      );

      await page.keyboard.press("c");
      const editor = page.locator(".lf-margin-preview .lf-thread-reply leaf-text");
      const words = "Half a thought the reload must not take";
      await writeField(editor, words);
      const birth = await timeOrigin(page);

      // A newer layer: the page selects one more package. Its record names each
      // package copy relative to the page, and init resolves a path from where it runs.
      const newer = path.join(path.dirname(served.pageDir), "newer-layer");
      fs.mkdirSync(newer, { recursive: true });
      fs.writeFileSync(
        path.join(newer, "overrides.css"),
        "/* a newer layer */\n",
        "utf8",
      );
      const storedLayer = JSON.parse(
        fs.readFileSync(path.join(served.pageDir, "layer.json"), "utf8"),
      ) as { packages?: readonly string[] };
      const held = (storedLayer.packages ?? []).map((value) =>
        value.startsWith("./")
          ? `./${path.relative(REPO_ROOT, path.resolve(served.pageDir, value))}`
          : value,
      );
      const selected = [...held, `./${path.relative(REPO_ROOT, newer)}`];
      await runLeaf(
        [
          "page",
          "init",
          ...selected.flatMap((pkg) => ["--package", pkg]),
          served.pageDir,
        ],
        isolatedSession.env,
      );
      const state = JSON.parse(
        await runLeaf(["page", "state", served.pageDir], isolatedSession.env),
      ) as {
        active?: { revision?: number } | null;
        source?: { error?: string | null } | null;
      };
      expect(state.source?.error ?? null).toBeNull();
      const revisedRevision = state.active?.revision;
      expect(typeof revisedRevision).toBe("number");

      await restarting(page, async () => {
        await served.stop();
        extras.push(
          await startServer(served.pageDir, isolatedSession.env, "persistent", port),
        );
        // The tab has read the state naming the newer revision.
        await told(page);
      });

      // News from the replaced server, which is where a token the tab refused would have
      // sent it to reload: the tab takes in what its stream says once a stamp moves.
      served.nudge();
      await told(page);
      expect(await timeOrigin(page)).toBe(birth);
      await expect(editor).toBeFocused();
      await expect(editor).toHaveJSProperty("value", words);

      await page.keyboard.press("ControlOrMeta+Enter");
      await waitForRevision(page, revisedRevision!);
      expect(await timeOrigin(page)).not.toBe(birth);
      const replies = (await served.readEvents()).filter(
        (event) => event.kind === "reply" && event["parent"] === root,
      );
      expect(replies).toHaveLength(1);
      expect(replies[0]!["author"]).toBe("user");
      expect(replies[0]!["text"]).toBe(words);
    });
  } finally {
    for (const server of extras.reverse()) await server.stop();
  }
});

test("executable revision keeps a reply where it was written", async ({
  page,
  serve,
}) => {
  // A reply the user writes in the floating panel's view of a thread goes on there,
  // with its words and selection, through a revision that reloads the page, rather
  // than moving into a card beside the thread's passage.
  const served = await openEditingReply(page, serve);
  const root = String(
    (await served.readEvents()).find((event) => event.kind === "comment")!["id"],
  );
  await page.keyboard.press("Escape");
  await openPanelThread(page, root);
  const reply = panelField(page);
  await reply.focus();
  await expect(reply).toHaveAttribute("name", "reply");
  await writeField(reply, "Words written in the panel's view.");
  await reply.evaluate((el) =>
    (el as HTMLInputElement).setSelectionRange(6, 13, "backward"),
  );
  const before = await editingRead(reply);

  await replaceEditingDocument(page, served);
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
  const served = await openEditingReply(page, serve);
  const root = String(
    (await served.readEvents()).find((event) => event.kind === "comment")!["id"],
  );
  const editor = page.locator(".lf-margin-preview .lf-thread-reply leaf-text");
  await expect(editor).toBeFocused();
  await writeField(editor, "Words another tab clears.");
  const replyCtx = (await tabDrafts.call("focusedDraft", page))!.context;
  const written = await storedDraft(page, replyCtx);
  expect(written?.text).toBe("Words another tab clears.");

  // The reload's document waits until the words are cleared, so it is served the
  // drafts as they stand then (runtime/records/drafts.js, `lf-drafts`).
  const held: Route[] = [];
  const sawReload = Promise.withResolvers<void>();
  const holdReload = (route: Route) => {
    if (
      route.request().resourceType() === "document" &&
      route.request().url().includes("_leaf-revision")
    ) {
      held.push(route);
      sawReload.resolve();
    } else {
      return route.fallback();
    }
  };
  await page.route("**/*", holdReload);
  try {
    await served.publish(2, editingRevisionSource("after"), "Change the module");
    await told(page);
    // Open latest returns without waiting on the reload it starts, which waits here on
    // the held document.
    await openLatest(page);
    await sawReload.promise;
    await writeDraftOver(page, replyCtx, "", written);
    await page.unroute("**/*", holdReload);
    for (const route of held.splice(0)) await route.continue();
    await waitForRevision(page, 2);
    await expect(
      page.locator(`.lf-page-thread[data-lf-thread="${root}"]`),
    ).toBeVisible();
  } finally {
    await page.unroute("**/*", holdReload).catch(() => {});
    for (const route of held.splice(0)) await route.continue().catch(() => {});
  }
});

test("executable revision does not restore a new draft generation", async ({
  page,
  serve,
}) => {
  const served = await openEditingReply(page, serve);
  const editor = page.locator(".lf-margin-preview .lf-thread-reply leaf-text");
  await writeField(editor, "Old reply generation with selected words.");
  await editor.evaluate((el) =>
    (el as HTMLInputElement).setSelectionRange(4, 9, "backward"),
  );
  const editing = (await tabDrafts.call("focusedDraft", page))!;
  // Another tab writes the same words as a new generation, which this document hears
  // only when the next one arrives with it.
  const blocked = await page.route("**/api/drafts", refuse);
  try {
    const attempt = await writeDraftOver(page, editing.context, editing.words);
    await replaceEditingDocument(page, served);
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
  } finally {
    await blocked.dispose().catch(() => {});
  }
});
