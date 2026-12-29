/** Drafts shared between tabs through the page's server: one appended event per
 *  attempt, edit generations, settlement, a server out of reach, and a draft outliving
 *  its tab. */
import fs from "node:fs";
import path from "node:path";
import {
  type BrowserContext,
  chromium,
  type Locator,
  type Page,
  type Request,
  type Route,
} from "playwright/test";
import {
  appendComment,
  draftsOnServer,
  openDevtools,
  openPanelThread,
  openThreads,
  pageComment,
  panelField,
  pressKeys,
  setVisibility,
  storedDraft,
  storedDrafts,
  storedDraftText,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { JOURNEY_V1, QUESTION_PAGE } from "../../harness/pages.ts";
import { LONG_PAGE, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  compose,
  draftControl,
  expectPanelSays,
  holdMatching,
  holdRoutes,
  openPage,
  panelSettled,
  pressDraftControl,
  readTraffic,
  refuse,
  resized,
  roundTrip,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  httpErrorConsole,
  takeBrowserErrors,
  withLaunchedWatchedBrowser,
} from "../../harness/watches.ts";
import { expectPreviewWords } from "../startup/helpers.ts";
import { SEATED_QUESTION_PAGE } from "../threads/support.ts";
import {
  BOX,
  cancelDraft,
  chooseCommentTarget,
  composeWith,
  cutOff,
  heardDraft,
  heardDraftSettled,
  readCaret,
  restarting,
  seatedReply,
  setCaret,
  unlinkDrafts,
  untilDraftSettled,
  writeDraftElsewhere,
} from "./helpers.ts";

test.use({ watchShifts: false });

const SEAT_THREAD = "seat-thread";
const SEAT_DRAFT = `reply:${SEAT_THREAD}`;

const ANDROID =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36";

function expectDistinctAttempts(
  events: readonly Readonly<Record<string, unknown>>[],
  count: number,
): void {
  const attempts = events.map((event) => event["attempt"]);
  expect(attempts).toHaveLength(count);
  for (const attempt of attempts) expect(attempt).toBeTruthy();
  expect(new Set(attempts).size).toBe(count);
}

async function seatedReplyPage(serve: ServeFixture): Promise<ServedPage> {
  const served = await serve(SEATED_QUESTION_PAGE);
  served.appendEvent({
    kind: "comment",
    id: SEAT_THREAD,
    author: "user",
    revision: 1,
    anchor: { element: "jobs" },
    text: "Which job should come first?",
  });
  return served;
}

function seatReply(page: Page): Locator {
  return page.locator(
    seatedReply(`#jobs .lf-page-thread[data-lf-thread="${SEAT_THREAD}"]`),
  );
}

const refuseDraftWrites = (page: Page) => page.route("**/api/draft", refuse);

async function waitForSends(page: Page, count: number): Promise<void> {
  await expect
    .poll(async () => (await readTraffic(page)).sends, {
      message: `expected ${count} sent event(s)`,
    })
    .toBe(count);
}

function draftSays(route: Route): string {
  const body = route.request().postDataJSON() as {
    readonly record: { readonly text?: string };
  };
  return body.record.text ?? "";
}

async function land(route: Route): Promise<void> {
  const response = await route.fetch();
  await route.fulfill({ response });
}

interface ReloadDraftHold {
  readonly writes: Route[];
  readonly reads: Route[];
  dispose(): Promise<void>;
}

async function reloadWhileWriting(
  page: Page,
  beforeReload: () => Promise<void> = async () => {},
): Promise<ReloadDraftHold> {
  await writeField(await pageComment(page), "K");
  expect(await storedDraftText(page, "general")).toBe("K");

  const writes: Route[] = [];
  const reads: Route[] = [];
  const sawKe = Promise.withResolvers<void>();
  const draftRoute = await page.route("**/api/draft", (route) => {
    writes.push(route);
    if (draftSays(route) === "Ke") sawKe.resolve();
  });
  const draftsRoute = await page.route("**/api/drafts", (route) => {
    reads.push(route);
  });

  await page.keyboard.type("ept");
  await sawKe.promise;
  await beforeReload();
  await restarting(page, () => page.reload());
  return {
    writes,
    reads,
    async dispose() {
      if (!page.isClosed()) {
        await draftRoute.dispose().catch(() => {});
        await draftsRoute.dispose().catch(() => {});
      }
    },
  };
}

async function landInOrder(hold: ReloadDraftHold): Promise<void> {
  await refuse(hold.writes.shift()!);
  await hold.dispose();
  for (const route of hold.writes) await land(route);
  for (const route of hold.reads) await route.continue();
}

async function sendCutShort(page: Page): Promise<Route> {
  const sends = await holdMatching(page, () => true);
  await page.locator(".lf-fp-send").click();
  const route = await sends.next();
  await sends.release();
  return route;
}

async function typeOnArrival(page: Page, words: string): Promise<Locator> {
  const field = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await expect(field).toBeFocused();
  await page.keyboard.insertText(words);
  return field;
}

async function deafen(page: Page): Promise<() => Promise<void>> {
  const firstRefused = Promise.withResolvers<void>();
  const disposable = await page.route("**/api/news", async (route) => {
    firstRefused.resolve();
    await refuse(route);
  });
  await setVisibility(page, "hidden", "visible");
  await firstRefused.promise;
  return async () => {
    if (!page.isClosed()) await disposable.dispose().catch(() => {});
  };
}

async function openStaleAndCurrentDraft(context: BrowserContext, serve: ServeFixture) {
  const served = await serve(JOURNEY_V1);
  const stale = await context.newPage();
  const staleReads = await cutOff(stale);
  await openPage(stale, served.url);
  const current = await openPage(await context.newPage(), served.url);
  const staleDraft = stale.locator("#draft-ops");
  const currentDraft = current.locator("#draft-ops");
  await staleDraft.locator('[data-lf-draft-action="edit"]').click();
  await currentDraft.locator('[data-lf-draft-action="edit"]').click();
  return { stale, staleReads, current, staleDraft, currentDraft };
}

test("a draft another tab writes waits behind Threads notice", async ({
  context,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  await chooseCommentTarget(first, "#p9");
  await writeField(first.locator(BOX), "About the ninth paragraph.");
  await first.keyboard.press("Escape");
  await openThreads(first);
  const rows = first.locator(".lf-fp-draft");
  await expect(rows).toHaveCount(1);

  await chooseCommentTarget(second, "#p3");
  await writeField(second.locator(BOX), "About the third.");
  await second.keyboard.press("Escape");
  const notice = first.locator(".lf-fp-joined .lf-thread-news");
  await expectPreviewWords(notice, "1 new draft");
  await expect(rows).toHaveCount(1);

  await notice.click();
  await expect(rows).toHaveCount(2);
  await expect(notice).toHaveCount(0);
});

test("a comment another tab puts away stands in this tab's margin", async ({
  context,
  serve,
}) => {
  const examples = path.join(REPO_ROOT, "examples");
  const v1 = fs.readFileSync(
    path.join(examples, "versions", "review-a-plan.v1.html"),
    "utf8",
  );
  const v2 = fs.readFileSync(
    path.join(examples, "versions", "review-a-plan.v2.html"),
    "utf8",
  );
  const v3 = fs.readFileSync(path.join(examples, "review-a-plan.html"), "utf8");
  const pending = fs
    .readFileSync(path.join(examples, "review-a-plan.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map(
      (line) =>
        JSON.parse(line) as {
          readonly kind: string;
          readonly author: "user" | "agent" | "page";
          readonly revision?: number;
          readonly [key: string]: unknown;
        },
    );
  const served = await serve(v1);
  // Interleave seed admission with stamping and acknowledge the seed, as `preparePage`
  // does (`dev/ts/lib/fixtures.ts`).
  const admitUpTo = (version: number) => {
    while (
      pending.length > 0 &&
      (pending[0]!.revision === undefined || pending[0]!.revision <= version)
    ) {
      served.appendEvent(pending.shift()!);
    }
  };
  admitUpTo(1);
  await served.publish(2, v2, "Earlier draft");
  admitUpTo(2);
  await served.publish(3, v3, "Draft as authored");
  admitUpTo(3);
  expect(pending).toEqual([]);
  const allEvents = await served.readEvents();
  served.appendEvent({
    kind: "ack",
    author: "page",
    attention: false,
    through: Math.max(...allEvents.map((event) => event.seq)),
  });

  const first = await openPage(await context.newPage(), served.versionUrl(3));
  const second = await openPage(await context.newPage(), served.versionUrl(3));
  const entry = first.locator('[data-lf-margin-for="plan-lede"] .lf-margin-marker');
  await expect(entry).toHaveCount(0);

  await chooseCommentTarget(second, "#plan-lede");
  await writeField(second.locator(BOX), "A comment from the other tab.");
  await second.keyboard.press("Escape");
  await expect(
    second.locator('[data-lf-margin-for="plan-lede"] .lf-margin-marker'),
  ).toHaveCount(1);
  await expect(entry).toHaveCount(1);
});

test("another tab's save keeps the writer on the draft", async ({
  browserName,
  cpuThrottle,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "uses full Chromium where tabs lose OS window focus",
  );
  const served = await serve(JOURNEY_V1);
  await withLaunchedWatchedBrowser(
    () => chromium.launch({ channel: "chromium" }),
    { watchShifts: false, cpuThrottle },
    async (watched) => {
      const context = await watched.newContext({
        viewport: { width: 1200, height: 900 },
        colorScheme: "light",
      });
      const first = await context.newPage();
      await first.goto(served.url);
      await waitUntilReady(first);
      const cdp = await context.newCDPSession(first);
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
      await first.bringToFront();

      const firstDraft = first.locator("#draft-ops");
      await firstDraft.locator('[data-lf-draft-action="edit"]').click();
      const text = "Words the second tab saves.";
      await writeField(firstDraft.locator("leaf-text"), text);
      await expect(firstDraft.locator("leaf-text")).toBeFocused();

      const second = await context.newPage();
      await second.goto(served.url);
      await waitUntilReady(second);
      await second.bringToFront();
      await first.waitForFunction(() => !document.hasFocus(), undefined, {
        polling: 50,
      });
      const secondDraft = second.locator("#draft-ops");
      await expect(secondDraft.locator("leaf-text")).toHaveJSProperty("value", text);
      await pressDraftControl(second, "save", "draft-ops");
      await roundTrip(second);
      await expect(firstDraft.locator("leaf-text")).toHaveCount(0);

      await first.bringToFront();
      await first.waitForFunction(() => document.hasFocus());
      await expect(firstDraft).toBeFocused();
      await cdp.detach();
    },
  );
});

for (const [act, ended] of [
  ["save", "saved"],
  ["cancel", "discarded"],
] as const)
  test(`a draft ${ended} on another device stays open under the user's typing`, async ({
    browser,
    page,
    serve,
  }) => {
    const served = await serve(JOURNEY_V1);
    await openPage(page, served.url);
    const draft = page.locator("#draft-ops");
    const box = draft.locator("leaf-text");
    await draft.locator('[data-lf-draft-action="edit"]').click();
    await box.press("ControlOrMeta+End");
    await page.keyboard.type(" Written here.");
    const words = await box.evaluate((node) => (node as HTMLTextAreaElement).value);

    const phone = await openPage(
      await (await browser.newContext()).newPage(),
      served.url,
    );
    const there = phone.locator("#draft-ops");
    await expect(there.locator("leaf-text")).toHaveJSProperty("value", words);
    await pressDraftControl(phone, act, "draft-ops");
    await roundTrip(phone);
    await expect.poll(() => storedDraft(page, "widget:edit:draft-ops")).toBeNull();

    await page.keyboard.type(" Then tea.");
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", `${words} Then tea.`);
    await page.keyboard.press("Escape");
    await roundTrip(page);
    await expect(box).toHaveCount(0);
    const edits = (await served.readEvents()).filter(
      (event) => event["verb"] === "edit",
    );
    expect(edits.map((event) => (event["detail"] as { value: string }).value)).toEqual([
      ...(act === "save" ? [words] : []),
      `${words} Then tea.`,
    ]);
  });

for (const [act, ended] of [
  ["Save", "saved"],
  ["Discard", "discarded"],
] as const)
  test(
    `a rewrite ${ended} on another device stays in its box for the user in it`,
    { tag: ["@firefox", "@webkit"] },
    async ({ browser, page, serve }) => {
      const served = await serve(JOURNEY_V1);
      const said = appendComment(served, "Fit the north bracket.", { id: "said" });
      const open = async (on: Page) => {
        const message = (await openPanelThread(on, said)).locator(
          `.lf-msg[data-lf-event="${said}"]`,
        );
        await message.locator(".lf-msg-text").dblclick();
        const box = message.locator("leaf-text");
        await expect(box).toBeFocused();
        return { message, box };
      };
      const edits = async () =>
        (await served.readEvents())
          .filter(({ kind }) => kind === "edit")
          .map((event) => event["text"]);
      await openPage(page, served.url);
      const { message, box } = await open(page);
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type(" Then the south.");
      const words = "Fit the north bracket. Then the south.";

      const phone = await openPage(
        await (await browser.newContext()).newPage(),
        served.url,
      );
      await expect((await open(phone)).box).toHaveJSProperty("value", words);
      await phone.getByRole("button", { name: act, exact: true }).click();
      await roundTrip(phone);
      await expect.poll(() => storedDraft(page, `rewrite:${said}`)).toBeNull();
      await told(page);
      await expect(box).toHaveJSProperty("value", words);
      await expect(box).toBeFocused();

      // Words the phone saved are no edit to keep; words it discarded are the box's.
      await page.keyboard.press("Escape");
      await expect(box).toHaveCount(0);
      await roundTrip(page);
      await expect(message.locator(".lf-msg-kept")).toHaveCount(act === "Save" ? 0 : 1);
      if (act === "Discard") {
        await message.locator(".lf-msg-text").dblclick();
        await expect(box).toHaveJSProperty("value", words);
        await page.keyboard.press("Enter");
        await expect(box).toHaveCount(0);
        await roundTrip(page);
      }
      expect(await edits()).toEqual([words]);
    },
  );

test("a comment sent from another device leaves its box to the user typing in it", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const box = page.locator(BOX);
  await chooseCommentTarget(page, "#p3");
  await page.keyboard.type("Say who pays.");

  const phone = await openPage(
    await (await browser.newContext()).newPage(),
    served.url,
  );
  await chooseCommentTarget(phone, "#p3");
  await expect(phone.locator(BOX)).toHaveJSProperty("value", "Say who pays.");
  await phone.keyboard.press("Enter");
  await roundTrip(phone);
  await expect(box).toHaveJSProperty("value", "");

  await page.keyboard.type("And say when.");
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "And say when.");
  await page.keyboard.press("Enter");
  await roundTrip(page);
  await expect(box).toHaveCount(0);
  const comments = (await served.readEvents()).filter(({ kind }) => kind === "comment");
  expect(comments.map((event) => event["text"])).toEqual([
    "Say who pays.",
    "And say when.",
  ]);
});

test("words typed right through another device's save stand once", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(JOURNEY_V1);
  await openPage(page, served.url);
  const box = page.locator("#draft-ops leaf-text");
  await page.locator('#draft-ops [data-lf-draft-action="edit"]').click();
  await box.press("ControlOrMeta+End");
  await page.keyboard.type(" It takes");
  const start = await box.evaluate((node) => (node as HTMLTextAreaElement).value);
  const phone = await openPage(
    await (await browser.newContext()).newPage(),
    served.url,
  );
  await expect(phone.locator("#draft-ops leaf-text")).toHaveJSProperty("value", start);
  const more = " a minute or so on the largest table";
  await Promise.all([
    page.keyboard.type(more, { delay: 25 }),
    pressDraftControl(phone, "save", "draft-ops"),
  ]);
  await roundTrip(phone);
  await expect(box).toHaveJSProperty("value", start + more);
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect
    .poll(async () =>
      (await served.readEvents())
        .filter((event) => event["verb"] === "edit")
        .map((event) => (event["detail"] as { value: string }).value)
        .at(-1),
    )
    .toBe(start + more);
});

test("one shared draft edit appends one action across tabs", async ({
  context,
  serve,
}) => {
  const served = await serve(JOURNEY_V1);
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  const firstDraft = first.locator("#draft-ops");
  const secondDraft = second.locator("#draft-ops");
  await firstDraft.locator('[data-lf-draft-action="edit"]').click();
  await secondDraft.locator('[data-lf-draft-action="edit"]').click();
  const text = "One absolute edit from the shared draft generation.";
  await writeField(firstDraft.locator("leaf-text"), text);
  await expect(secondDraft.locator("leaf-text")).toHaveJSProperty("value", text);

  const held = await holdMatching(first, () => true);
  await pressDraftControl(first, "save", "draft-ops");
  const firstRoute = await held.next();
  await pressDraftControl(second, "save", "draft-ops");
  await roundTrip(second);

  await firstRoute.continue();
  await held.release();
  await roundTrip(first);
  const edits = (await served.readEvents()).filter(
    (event) => event.kind === "action" && event["verb"] === "edit",
  );
  expect(edits.map((event) => (event["detail"] as { value: string }).value)).toEqual([
    text,
  ]);
  expect(edits[0]!["attempt"]).toBeTruthy();
  expect((await readTraffic(first)).sends).toBe(1);
  expect((await readTraffic(second)).sends).toBe(1);
  await expect(secondDraft.locator("leaf-text")).toHaveCount(0);
  expect(await storedDraft(second, "widget:edit:draft-ops")).toBeNull();
});

test("one shared answer is recorded once across tabs", async ({ context, serve }) => {
  const served = await serve(QUESTION_PAGE);
  const first = await openPage(await context.newPage(), served.url);
  await first.locator("#job-mounts").click();
  await roundTrip(first);
  const second = await openPage(await context.newPage(), served.url);
  await expect(second.locator("#job-mounts")).toHaveAttribute("selected", "");
  const text = "Use a heated camera sleeve";
  await writeField(first.locator("#jobs .lf-options-write leaf-text"), text);
  await expect(second.locator("#jobs .lf-options-write leaf-text")).toHaveJSProperty(
    "value",
    text,
  );
  const earlier = (await served.readEvents()).length;

  const held = await holdMatching(first, () => true);
  let firstRoute: Route | undefined;
  for (const tab of [first, second]) {
    await tab.locator("#jobs .lf-options-write leaf-text").focus();
    await tab.keyboard.press("Enter");
    if (tab === first) firstRoute = await held.next();
  }
  await roundTrip(second);
  await firstRoute!.continue();
  await held.release();
  await roundTrip(first);
  expect(
    (await served.readEvents())
      .slice(earlier)
      .filter((event) => event.kind === "action")
      .map((event) => event["detail"]),
  ).toEqual([{ value: ["job-mounts"], words: [text] }]);
  for (const tab of [first, second]) {
    await expect(tab.locator("#jobs lf-option[data-lf-gen]")).toHaveCount(1);
    await expect(tab.locator("#jobs .lf-options-write leaf-text")).toHaveJSProperty(
      "value",
      "",
    );
  }
});

test("words sent while the server refuses drafts settle when it answers", async ({
  context,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const shared = await openPage(await context.newPage(), served.url);
  const local = await openPage(await context.newPage(), served.url);
  const predecessor =
    "The predecessor the server holds while the local tab can't write.";
  const first = "The first comment sent while no draft write gets through.";
  const second = "The second comment sent the same way.";
  await writeField(await pageComment(shared), predecessor);
  await expect(await pageComment(local)).toHaveJSProperty("value", predecessor);
  const refused = await refuseDraftWrites(local);

  await writeField(await pageComment(local), first);
  await local.locator(".lf-fp-send").click();
  await roundTrip(local);
  await expect(await pageComment(local)).toHaveJSProperty("value", "");
  await writeField(await pageComment(local), second);
  await expect(local.locator(".lf-fp-send")).toHaveAttribute("aria-disabled", "false");
  await local.locator(".lf-fp-send").click();
  await waitForSends(local, 2);
  await roundTrip(local);
  expect(await storedDraftText(shared, "general")).toBe(predecessor);

  const comments = (await served.readEvents()).filter(
    (event) => event.kind === "comment",
  );
  expect(comments.map((event) => event["text"])).toEqual([first, second]);
  expectDistinctAttempts(comments, 2);
  await refused.dispose();
  await untilDraftSettled(local, "general");
  await expect(await pageComment(shared)).toHaveJSProperty("value", "");
});

test("a stale question reply cannot append across tabs", async ({ context, serve }) => {
  const served = await seatedReplyPage(serve);
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  const firstSay = seatReply(first);
  const secondSay = seatReply(second);
  const raw = "  Keep one exact first answer.  ";
  await writeField(firstSay.locator("leaf-text"), raw);
  await expect(secondSay.locator("leaf-text")).toHaveJSProperty("value", raw);
  const cut = await cutOff(second);

  const held = await holdMatching(first, () => true);
  await firstSay.getByRole("button", { name: "Send", exact: true }).click();
  const firstRoute = await held.next();

  await firstRoute.continue();
  await held.release();
  await roundTrip(first);
  await untilDraftSettled(first, SEAT_DRAFT);
  await expect(secondSay.locator("leaf-text")).toHaveJSProperty("value", raw);
  const secondSend = secondSay.getByRole("button", { name: "Send", exact: true });
  await expect(secondSend).toHaveAttribute("aria-disabled", "false");
  await secondSend.click();
  await expect(secondSay.locator("leaf-text")).toHaveJSProperty("value", "");
  await roundTrip(second);
  cut.restore();

  const roots = (await served.readEvents()).filter((event) => event.kind === "reply");
  expect(roots.map((event) => [event["parent"], event["text"]])).toEqual([
    [SEAT_THREAD, raw],
  ]);
});

test("a question reply and a general comment each append one event across tabs", async ({
  context,
  serve,
}) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    anchor: { element: "jobs" },
    text: "Which job should come first?",
  });
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  const written = async (kind: string) =>
    (await served.readEvents()).filter(
      (event) => event.kind === kind && event.id !== root.id,
    );
  const sends = async () => [
    (await readTraffic(first)).sends,
    (await readTraffic(second)).sends,
  ];
  /** Send in the first tab, then in the second while the first's send is held. */
  const sendInBoth = async (press: (tab: Page) => Promise<void>) => {
    const held = await holdMatching(first, () => true);
    await press(first);
    const firstRoute = await held.next();
    await press(second);
    await roundTrip(second);
    await firstRoute.continue();
    await held.release();
    await roundTrip(first);
  };

  await test.step("a reply in the question's thread", async () => {
    const thread = (tab: Page) =>
      tab.locator(`#jobs .lf-page-thread[data-lf-thread="${root.id}"]`);
    const raw = "  The camera, then the mounting work.  ";
    await writeField(thread(first).locator("leaf-text"), raw);
    await expect(thread(second).locator("leaf-text")).toHaveJSProperty("value", raw);
    await sendInBoth((tab) =>
      thread(tab).getByRole("button", { name: "Send", exact: true }).click(),
    );
    expect(
      (await written("reply")).map((event) => [event["parent"], event["text"]]),
    ).toEqual([[root.id, raw]]);
    expect(await sends()).toEqual([1, 1]);
  });

  await test.step("a general comment", async () => {
    const raw = "One general comment, however many tabs show its draft.";
    await writeField(await pageComment(first), raw);
    await expect(await pageComment(second)).toHaveJSProperty("value", raw);
    await sendInBoth((tab) => tab.locator(".lf-fp-send").click());
    const comments = await written("comment");
    expect(comments.map((event) => event["text"])).toEqual([raw]);
    expect(comments[0]!["attempt"]).toBeTruthy();
    expect(await sends()).toEqual([2, 2]);
  });
});

for (const newer of [null, "A newer thought must survive."] as const) {
  test(`a late refusal cannot restore an attempt another tab settled (newer=${newer === null ? "none" : "typed"})`, async ({
    context,
    serve,
  }) => {
    const served = await seatedReplyPage(serve);
    const first = await openPage(await context.newPage(), served.url);
    const second = await openPage(await context.newPage(), served.url);
    const firstSay = seatReply(first);
    const secondSay = seatReply(second);
    const raw = "The shared generation one tab will accept.";
    await writeField(firstSay.locator("leaf-text"), raw);
    await expect(secondSay.locator("leaf-text")).toHaveJSProperty("value", raw);

    const heldEvent = await holdMatching(first, () => true);
    const heldState = await holdMatching(first, () => true, "**/api/state*");
    try {
      await firstSay.getByRole("button", { name: "Send", exact: true }).click();
      const firstRoute = await heldEvent.next();
      const attempt = (firstRoute.request().postDataJSON() as { attempt: string })
        .attempt;

      await secondSay.getByRole("button", { name: "Send", exact: true }).click();
      await roundTrip(second);
      await expect(firstSay.locator("leaf-text")).toHaveJSProperty("value", "");
      await heardDraftSettled(first, SEAT_DRAFT);
      const stateRoute = await heldState.next();
      if (newer !== null) {
        await writeField(firstSay.locator("leaf-text"), newer);
      }

      const answered = first.waitForResponse(
        (response) => response.request() === firstRoute.request(),
      );
      await firstRoute.fulfill({
        status: 400,
        json: {
          ok: false,
          final: true,
          attempt,
          error: "the earlier execution was refused",
        },
      });
      await answered;
      await expectPanelSays(first, "Reply not saved");
      await consumeBrowserErrors(first, httpErrorConsole(400));
      await expect(firstSay.locator("leaf-text")).toHaveJSProperty(
        "value",
        newer ?? "",
      );

      await stateRoute.continue();
      await heldState.release();
      await roundTrip(first);
      await expect(firstSay.locator("leaf-text")).toHaveJSProperty(
        "value",
        newer ?? "",
      );
    } finally {
      await heldEvent.release();
      await heldState.release();
    }
  });
}

test("a question can send when the server refuses draft writes", async ({
  page,
  serve,
}) => {
  const served = await seatedReplyPage(serve);
  await openPage(page, served.url);
  await refuseDraftWrites(page);
  const say = seatReply(page);
  const raw = "  Send even though this draft cannot reach the server.  ";
  await writeField(say.locator("leaf-text"), raw);
  await say.getByRole("button", { name: "Send", exact: true }).click();
  await waitForSends(page, 1);
  await roundTrip(page);
  const roots = (await served.readEvents()).filter((event) => event.kind === "reply");
  expect(roots.map((event) => event["text"])).toEqual([raw]);
});

test("an older settlement cannot erase a newer unsaved edit", async ({
  context,
  serve,
}) => {
  const served = await seatedReplyPage(serve);
  const other = await openPage(await context.newPage(), served.url);
  const old = "The older saved answer.";
  const otherSay = seatReply(other);
  await writeField(otherSay.locator("leaf-text"), old);

  const local = await openPage(await context.newPage(), served.url);
  await refuseDraftWrites(local);
  const localSay = seatReply(local);
  await expect(localSay.locator("leaf-text")).toHaveJSProperty("value", old);
  const newer = "The newer local answer the server hasn't taken.";
  await writeField(
    localSay.locator("leaf-text"),
    "A first unsaved edit on the same branch.",
  );
  await writeField(localSay.locator("leaf-text"), newer);
  await expect(otherSay.locator("leaf-text")).toHaveJSProperty("value", old);

  await otherSay.getByRole("button", { name: "Send", exact: true }).click();
  await roundTrip(other);
  await untilDraftSettled(other, SEAT_DRAFT);
  await told(local);
  await expect(localSay.locator("leaf-text")).toHaveJSProperty("value", newer);

  await localSay.getByRole("button", { name: "Send", exact: true }).click();
  await waitForSends(local, 1);
  await roundTrip(local);
  const roots = (await served.readEvents()).filter((event) => event.kind === "reply");
  expect(roots.map((event) => event["text"])).toEqual([old, newer]);
  expectDistinctAttempts(roots, 2);
});

test("an accepted unsaved branch cannot settle a newer shared generation", async ({
  context,
  serve,
}) => {
  const served = await seatedReplyPage(serve);
  const older = await context.newPage();
  await cutOff(older);
  await openPage(older, served.url);
  const refused = await refuseDraftWrites(older);
  const newerTab = await openPage(await context.newPage(), served.url);
  const olderSay = seatReply(older);
  const newerSay = seatReply(newerTab);
  const old = "The older unsaved answer already in flight.";
  const newer = "The newer saved answer survives the older response.";
  await writeField(olderSay.locator("leaf-text"), old);

  const held = await holdMatching(older, () => true);
  await olderSay.getByRole("button", { name: "Send", exact: true }).click();
  const olderRoute = await held.next();
  await writeField(newerSay.locator("leaf-text"), newer);
  expect(await storedDraftText(newerTab, SEAT_DRAFT)).toBe(newer);
  await newerTab.close();

  await olderRoute.continue();
  await held.release();
  await roundTrip(older);
  await refused.dispose();
  const restored = seatReply(older).locator("leaf-text");
  await expect(restored).toHaveJSProperty("value", newer);
  expect(await storedDraftText(older, SEAT_DRAFT)).toBe(newer);
  const roots = (await served.readEvents()).filter((event) => event.kind === "reply");
  expect(roots.map((event) => event["text"])).toEqual([old]);
});

test("unsaved words join another tab's later words in every tab", async ({
  context,
  serve,
}) => {
  const served = await seatedReplyPage(serve);
  const local = await openPage(await context.newPage(), served.url);
  const refused = await refuseDraftWrites(local);
  const shared = await openPage(await context.newPage(), served.url);
  const localSay = seatReply(local);
  const sharedSay = seatReply(shared);
  const old = "The local write failed before the server held anything.";
  const newer = "The later saved generation.";
  await writeField(localSay.locator("leaf-text"), old);
  await writeField(sharedSay.locator("leaf-text"), newer);
  expect(await storedDraftText(shared, SEAT_DRAFT)).toBe(newer);
  await refused.dispose();

  const both = `${newer}\n\n${old}`;
  await expect(localSay.locator("leaf-text")).toHaveJSProperty("value", both);
  await expect(sharedSay.locator("leaf-text")).toHaveJSProperty("value", both);
  expect(await storedDraftText(local, SEAT_DRAFT)).toBe(both);
});

for (const end of ["sends", "clears"] as const) {
  test(`words another tab ${end} as they join this tab's stay gone`, async ({
    context,
    serve,
  }) => {
    const served = await seatedReplyPage(serve);
    const local = await openPage(await context.newPage(), served.url);
    const shared = await openPage(await context.newPage(), served.url);
    const localBox = seatReply(local).locator("leaf-text");
    const sharedBox = seatReply(shared).locator("leaf-text");
    const hearAgain = await deafen(local);
    await writeField(sharedBox, "Fit the bracket.");
    expect(await storedDraftText(shared, SEAT_DRAFT)).toBe("Fit the bracket.");

    // The answer that brings those words here waits until the other tab is done with them.
    const writes = await holdMatching(local, () => true, "**/api/draft");
    await writeField(localBox, "Run the cable.");
    const write = await writes.next();
    const answer = await write.fetch();
    if (end === "sends") {
      await seatReply(shared)
        .getByRole("button", { name: "Send", exact: true })
        .click();
      await roundTrip(shared);
    } else await writeField(sharedBox, "");
    await storedDrafts(shared);
    await write.fulfill({ response: answer });
    await writes.release();

    expect(await storedDraftText(local, SEAT_DRAFT)).toBe("Run the cable.");
    await hearAgain();
    for (const box of [localBox, sharedBox])
      await expect(box).toHaveJSProperty("value", "Run the cable.");
  });
}

test("words another tab writes leave the caret where it stood", async ({
  page,
  serve,
}) => {
  const served = await seatedReplyPage(serve);
  await openPage(page, served.url);
  const box = seatReply(page).locator("leaf-text");
  await writeField(box, "Fit the bracket.");
  await expect
    .poll(() => storedDraftText(page, SEAT_DRAFT), {
      message: "the server never took the box's words",
    })
    .toBe("Fit the bracket.");
  await setCaret(box, 8, 16);
  await writeDraftElsewhere(page, SEAT_DRAFT, "Fit the bracket. Then the cable.");
  await expect(box).toHaveJSProperty("value", "Fit the bracket. Then the cable.");
  expect(await readCaret(box)).toEqual([8, 16]);
  await expect(box).toBeFocused();

  await setCaret(box, 4, 15);
  await writeDraftElsewhere(page, SEAT_DRAFT, "Fit a clamp. Then the cable.");
  await expect(box).toHaveJSProperty("value", "Fit a clamp. Then the cable.");
  expect(await readCaret(box)).toEqual([11, 11]);
  await page.keyboard.type("s");
  await expect(box).toHaveJSProperty("value", "Fit a clamps. Then the cable.");
});

for (const [label, agent] of [
  ["dom", null],
  ["editcontext", ANDROID],
] as const) {
  test(`words another tab writes leave an input method composing (${label})`, async ({
    browser,
    serve,
  }) => {
    const served = await seatedReplyPage(serve);
    const page = await openPage(
      await browser.newPage(
        agent
          ? { viewport: { width: 1280, height: 720 }, userAgent: agent }
          : undefined,
      ),
      served.url,
    );
    const box = seatReply(page).locator("leaf-text");
    await writeField(box, "Fit the bracket.");
    await setCaret(box, 4);
    const ime = await openDevtools(page);
    const composeIme = (text: string) =>
      ime.send("Input.imeSetComposition", {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
    try {
      await composeIme("にほ");
      await expect
        .poll(() => storedDraftText(page, SEAT_DRAFT), {
          message: "the server never took the composing words",
        })
        .toBe("Fit にほthe bracket.");
      await writeDraftElsewhere(
        page,
        SEAT_DRAFT,
        "Fit にほthe bracket. Then the cable.",
      );
      await expect(box).toHaveJSProperty(
        "value",
        "Fit にほthe bracket. Then the cable.",
      );
      await composeIme("にほん");
      await expect(box).toHaveJSProperty(
        "value",
        "Fit にほんthe bracket. Then the cable.",
      );
      await ime.send("Input.insertText", { text: "日本" });
      await expect(box).toHaveJSProperty(
        "value",
        "Fit 日本the bracket. Then the cable.",
      );

      await composeIme("にほ");
      await expect
        .poll(() => storedDraftText(page, SEAT_DRAFT), {
          message: "the server never took the composing words",
        })
        .toBe("Fit 日本にほthe bracket. Then the cable.");
      await writeDraftElsewhere(
        page,
        SEAT_DRAFT,
        "Fit 日本the bracket. Then the cable.",
      );
      await expect(box).toHaveJSProperty(
        "value",
        "Fit 日本the bracket. Then the cable.",
      );
      await ime.send("Input.insertText", { text: "二" });
      await expect(box).toHaveJSProperty(
        "value",
        "Fit 日本二the bracket. Then the cable.",
      );

      await composeIme("に");
      await writeDraftElsewhere(page, SEAT_DRAFT, "Replaced.");
      await expect(box).toHaveJSProperty("value", "Replaced.");
      await ime.send("Input.insertText", { text: "二" });
      await expect(box).toHaveJSProperty("value", "Replaced二.");
    } finally {
      await ime.detach();
    }
  });
}

test("a stale tab sends what it shows and the newer words stay a draft", async ({
  context,
  serve,
}) => {
  const served = await seatedReplyPage(serve);
  const stale = await context.newPage();
  const staleCut = await cutOff(stale);
  await openPage(stale, served.url);
  const current = await openPage(await context.newPage(), served.url);
  const staleSay = seatReply(stale);
  const currentSay = seatReply(current);
  const old = "The stale tab's older generation.";
  const newer = "The newer shared generation.";
  await writeField(staleSay.locator("leaf-text"), old);
  await expect(currentSay.locator("leaf-text")).toHaveJSProperty("value", old);
  await writeField(currentSay.locator("leaf-text"), newer);
  await expect(staleSay.locator("leaf-text")).toHaveJSProperty("value", old);
  expect(await storedDraftText(current, SEAT_DRAFT)).toBe(newer);

  await staleSay.getByRole("button", { name: "Send", exact: true }).click();
  await roundTrip(stale);
  await expect(staleSay.locator("leaf-text")).toHaveJSProperty("value", newer);
  staleCut.restore();
  await expect(currentSay.locator("leaf-text")).toHaveJSProperty("value", newer);
  expect(await storedDraftText(current, SEAT_DRAFT)).toBe(newer);
  expect(
    (await served.readEvents())
      .filter((event) => event.kind === "reply")
      .map((event) => event["text"]),
  ).toEqual([old]);
});

test("a stale cancel cannot settle a newer durable generation", async ({
  context,
  serve,
}) => {
  const { stale, staleDraft, current, currentDraft } = await openStaleAndCurrentDraft(
    context,
    serve,
  );
  const old = "The older edit visible in the stale tab.";
  const newer = "The newer edit the server now holds.";
  await writeField(staleDraft.locator("leaf-text"), old);
  await expect(currentDraft.locator("leaf-text")).toHaveJSProperty("value", old);
  await writeField(currentDraft.locator("leaf-text"), newer);
  await expect(staleDraft.locator("leaf-text")).toHaveJSProperty("value", old);
  expect(await storedDraftText(current, "widget:edit:draft-ops")).toBe(newer);

  await cancelDraft(stale);
  await expect(currentDraft.locator("leaf-text")).toHaveJSProperty("value", newer);
  expect(await storedDraftText(current, "widget:edit:draft-ops")).toBe(newer);
  await staleDraft.locator('[data-lf-draft-action="edit"]').click();
  await expect(staleDraft.locator("leaf-text")).toHaveJSProperty("value", newer);
});

test("a lost save answer cannot bring cancelled words back", async ({
  context,
  serve,
}) => {
  const { stale, staleReads, current, staleDraft, currentDraft } =
    await openStaleAndCurrentDraft(context, serve);
  const field = staleDraft.locator("leaf-text");
  const original = "The edit the other tab will discard.";

  const writes = await holdMatching(
    stale,
    (req) =>
      (req.postDataJSON() as { record: { text?: string } }).record.text === original,
    "**/api/draft",
  );
  await writeField(field, original);
  const first = await writes.next();
  const firstRes = await first.fetch();
  expect(((await firstRes.json()) as { written?: boolean }).written).toBe(true);
  const attempt = (first.request().postDataJSON() as { record: { attempt?: string } })
    .record.attempt;
  expect(attempt).toBeTruthy();
  const failed = stale.waitForEvent("requestfailed", (req) => req === first.request());
  await refuse(first);
  await failed;
  await expect(currentDraft.locator("leaf-text")).toHaveJSProperty("value", original);

  await cancelDraft(current);
  await untilDraftSettled(current, "widget:edit:draft-ops");
  const newer = "A new edit in the other tab.";
  await writeDraftElsewhere(current, "widget:edit:draft-ops", newer);
  let sentinel = "A reply in the same drafts reading as the new edit.";
  await writeDraftElsewhere(current, "reply:sentinel", sentinel);

  staleReads.restore();
  const retry = await writes.next();
  const retryAttempt = (
    retry.request().postDataJSON() as { record: { attempt?: string } }
  ).record.attempt;
  expect(retryAttempt).toBeTruthy();
  expect(retryAttempt).toBe(attempt);
  await heardDraft(stale, "reply:sentinel", sentinel);
  await expect(field).toHaveJSProperty("value", original);
  const answer = await retry.fetch();
  expect(((await answer.json()) as { record: { text: string } }).record.text).toBe(
    newer,
  );

  const latest = "Words saved after the server answered the retry.";
  await writeDraftElsewhere(current, "widget:edit:draft-ops", latest);
  sentinel = "The stale tab read the latest draft before it heard the retry answer.";
  await writeDraftElsewhere(current, "reply:sentinel", sentinel);
  await heardDraft(stale, "reply:sentinel", sentinel);
  await retry.fulfill({ response: answer });
  await writes.release();
  await heardDraft(stale, "widget:edit:draft-ops", latest);
  expect(await storedDraftText(current, "widget:edit:draft-ops")).toBe(latest);
  await expect(field).toHaveJSProperty("value", latest);
});

for (const end of ["sent", "discarded"] as const) {
  test(`${end} words stay out of their box after a save lost its answer`, async ({
    page,
    serve,
  }) => {
    const served = await serve(JOURNEY_V1);
    await openPage(page, served.url);
    const draft = end === "sent" ? "general" : "widget:edit:draft-ops";
    if (end === "sent") await pageComment(page);
    else {
      await pressDraftControl(page, "edit", "draft-ops");
      await page.locator("#draft-ops leaf-text").focus();
    }
    const hearAgain = await deafen(page);
    const saved = Promise.withResolvers<void>();
    let saves = 0;
    const cut = await page.route("**/api/draft", async (route) => {
      saves += 1;
      if (saves === 1) await route.fetch();
      await refuse(route);
      saved.resolve();
    });

    await page.keyboard.insertText("Fit the");
    await saved.promise;
    expect((await draftsOnServer(page))[draft]?.text).toContain("Fit the");
    await page.keyboard.insertText(" bracket.");
    if (end === "sent") {
      await page.keyboard.press("Enter");
      await roundTrip(page);
    } else await cancelDraft(page);

    await cut.dispose();
    await hearAgain();
    await setVisibility(page, "hidden", "visible");
    expect(await storedDraft(page, draft)).toBeNull();
    if (end === "sent")
      await expect(await pageComment(page)).toHaveJSProperty("value", "");
    else await expect(page.locator("#draft-ops leaf-text")).toHaveCount(0);
  });
}

test("the log taking an older attempt leaves a newer generation standing", async ({
  context,
  serve,
}) => {
  const served = await seatedReplyPage(serve);
  const stale = await context.newPage();
  const staleCut = await cutOff(stale);
  await openPage(stale, served.url);
  const current = await openPage(await context.newPage(), served.url);
  const staleSay = seatReply(stale);
  const currentSay = seatReply(current);
  const old = "The accepted generation the stale tab still shows.";
  const newer = "The newer generation written before the older one was accepted.";
  await writeField(staleSay.locator("leaf-text"), old);
  await expect(currentSay.locator("leaf-text")).toHaveJSProperty("value", old);
  const oldRecord = await storedDraft(stale, SEAT_DRAFT);
  expect(oldRecord?.attempt).toBeTruthy();
  await writeField(currentSay.locator("leaf-text"), newer);
  await expect(staleSay.locator("leaf-text")).toHaveJSProperty("value", old);

  served.appendEvent({
    kind: "reply",
    author: "user",
    revision: 1,
    parent: SEAT_THREAD,
    text: old,
    attempt: oldRecord!.attempt!,
  });
  staleCut.restore();
  await told(stale);
  expect(await storedDraftText(current, SEAT_DRAFT)).toBe(newer);
  await expect(staleSay.locator("leaf-text")).toHaveJSProperty("value", newer);
  await expect(currentSay.locator("leaf-text")).toHaveJSProperty("value", newer);
});

test("a sent draft does not return in another tab", async ({ context, serve }) => {
  const served = await seatedReplyPage(serve);
  const first = await openPage(await context.newPage(), served.url);
  const raw = "A sent draft must not return.";
  const say = seatReply(first);
  await writeField(say.locator("leaf-text"), raw);
  await say.getByRole("button", { name: "Send", exact: true }).click();
  await roundTrip(first);
  await untilDraftSettled(first, SEAT_DRAFT);

  const again = await openPage(await context.newPage(), served.url);
  await expect(seatReply(again).locator("leaf-text")).toHaveJSProperty("value", "");
  const roots = (await served.readEvents()).filter((event) => event.kind === "reply");
  expect(roots.map((event) => event["text"])).toEqual([raw]);
});

test("an intentional later identical reply gets a fresh attempt", async ({
  page,
  serve,
}) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    anchor: { element: "jobs" },
    text: "Repeat the confirmation if it remains true.",
  });
  await openPage(page, served.url);
  const thread = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root.id}"]`);
  const text = "Still true.";
  for (let i = 0; i < 2; i += 1) {
    await writeField(thread.locator("leaf-text"), text);
    await thread.getByRole("button", { name: "Send", exact: true }).click();
    await roundTrip(page);
    await expect(thread.locator("leaf-text")).toHaveJSProperty("value", "");
  }
  const replies = (await served.readEvents()).filter((event) => event.kind === "reply");
  expect(replies.map((event) => event["text"])).toEqual([text, text]);
  expectDistinctAttempts(replies, 2);
});

test("an unsent draft outlives the tab it was typed in", async ({ context, serve }) => {
  const served = await serve(LONG_PAGE);
  const first = await openPage(await context.newPage(), served.url);
  const typed = "Half a thought, and then the tab went.";
  await writeField(await pageComment(first), typed);
  await first.close();

  const again = await openPage(await context.newPage(), served.url);
  await expect(await pageComment(again)).toHaveJSProperty("value", typed);
});

test("writing place syncs across tabs without clobbering carets", async ({
  context,
  serve,
}) => {
  const served = await serve(JOURNEY_V1);
  const commentCtx = 'comment:[["element","p-filler"]]';
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);

  await second.bringToFront();
  await writeField(await pageComment(second), "Page comment in second");
  for (let i = 0; i < 5; i += 1) await second.keyboard.press("ArrowLeft");
  await second.locator("h1").click();

  await first.bringToFront();
  await heardDraft(first, "general", "Page comment in second");
  await chooseCommentTarget(first, "#p-filler");
  const firstBox = first.locator(BOX);
  await writeField(firstBox, "Alpha beta gamma");
  for (let i = 0; i < 12; i += 1) await first.keyboard.press("ArrowLeft");
  expect(await readCaret(firstBox)).toEqual([4, 4]);
  await first.keyboard.press("Escape");

  await second.bringToFront();
  await heardDraft(second, commentCtx, "Alpha beta gamma");
  await pressKeys(second, "g", "i");
  const secondBox = second.locator(BOX);
  await expect(secondBox).toBeFocused();
  expect(await readCaret(secondBox)).toEqual([4, 4]);
  await second.keyboard.press("Escape");

  await (await pageComment(second)).click();
  await second.keyboard.press("ArrowLeft");
  const reopened = await openPage(await context.newPage(), served.url);
  await reopened.locator("h1").click();
  await pressKeys(reopened, "g", "i");
  const reopenedBox = reopened.locator(BOX);
  await expect(reopenedBox).toBeFocused();
  await expect(reopenedBox).toHaveJSProperty("value", "Alpha beta gamma");
  expect(await readCaret(reopenedBox)).toEqual([4, 4]);
  await reopened.close();

  await first.bringToFront();
  await first.locator('#draft-ops [data-lf-draft-action="edit"]').click();
  await writeField(first.locator("#draft-ops leaf-text"), "Unsent draft edit.");
  await second.bringToFront();
  await heardDraft(second, "widget:edit:draft-ops", "Unsent draft edit.");
  await first.bringToFront();
  await cancelDraft(first);
  await second.bringToFront();
  await heardDraftSettled(second, "widget:edit:draft-ops");
  await second.locator("h1").click();
  await pressKeys(second, "g", "i");
  await expect(secondBox).toBeFocused();
  expect(await readCaret(secondBox)).toEqual([4, 4]);
  await expect(second.locator("#draft-ops leaf-text")).toHaveCount(0);
});

for (const boxKind of ["comment", "reply", "rewrite"] as const) {
  test(`a save no write carries outlives the box it was typed in (${boxKind})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(QUESTION_PAGE, {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          anchor: { element: "bracket" },
          text: "Fit the north bracket.",
        },
      ],
    });
    await openPage(page, served.url);
    let field: Locator;
    if (boxKind === "comment") {
      await compose(page, "#mounts-p");
      field = page.locator(BOX);
    } else {
      await page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click();
      const card = page.locator(".lf-margin-preview");
      if (boxKind === "reply") {
        field = card.locator(".lf-comment-box leaf-text");
      } else {
        await card.locator(".lf-msg-text").dblclick();
        field = card.locator(".lf-msg-editor leaf-text");
        await page.keyboard.press("ControlOrMeta+a");
      }
      await expect(field).toBeFocused();
    }

    const words = "Fit the south bracket instead.";
    let contextName: string | null = null;
    let closed = false;
    let leaving = false;
    const sawFirstTry = Promise.withResolvers<void>();
    const sawRetryAfterClose = Promise.withResolvers<void>();
    const sawResend = Promise.withResolvers<void>();

    const routeHandle = await page.route("**/api/draft", async (route) => {
      const body = route.request().postDataJSON() as {
        readonly context: string;
        readonly record: { readonly text?: string };
      };
      if (body.record.text === words) {
        if (leaving) {
          sawResend.resolve();
        } else {
          contextName ??= body.context;
          sawFirstTry.resolve();
          if (closed) sawRetryAfterClose.resolve();
        }
      }
      await refuse(route);
    });

    await page.keyboard.type(words);
    await sawFirstTry.promise;

    await page.keyboard.press("Escape");
    if (boxKind === "reply") {
      await page.keyboard.press("Escape");
      await expect(page.locator(".lf-margin-preview")).toBeHidden();
    }
    await expect(field).toBeHidden();
    closed = true;

    await sawRetryAfterClose.promise;
    await page.waitForFunction(
      () => !dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );

    leaving = true;
    await page.evaluate(() => {
      dispatchEvent(new PageTransitionEvent("pagehide"));
    });
    await sawResend.promise;

    await routeHandle.dispose();
    expect(contextName).toBeTruthy();
    await expect
      .poll(() => storedDraftText(page, contextName!), {
        message: `the server never took the words of ${contextName}`,
      })
      .toBe(words);
    await page.waitForFunction(() =>
      dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  });
}

test("words typed while a write is out survive the page going away", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const box = await pageComment(page);
  await writeField(box, "Fit the south bracket.");
  expect(await storedDraftText(page, "general")).toBe("Fit the south bracket.");

  const restoreNews = await deafen(page);
  const words = "Fit the south bracket. Or the east.";
  const held: Route[] = [];
  let leaving = false;
  const sawFirstOut = Promise.withResolvers<void>();
  const sawResend = Promise.withResolvers<void>();
  const draftRoute = await page.route("**/api/draft", (route) => {
    held.push(route);
    sawFirstOut.resolve();
    if (leaving && draftSays(route) === words) sawResend.resolve();
  });

  try {
    await page.keyboard.insertText(" O");
    await sawFirstOut.promise;
    await page.keyboard.type("r the east.");
    const out = held[0]!;
    const outJson = (await (await out.fetch()).json()) as {
      record: { text: string };
    };
    expect(outJson.record.text).toBe("Fit the south bracket. O");
    leaving = true;
    await refuse(out);
    await page.evaluate(() => {
      dispatchEvent(new PageTransitionEvent("pagehide"));
    });
    await sawResend.promise;
    for (const route of held.slice(1)) await land(route);
    expect((await draftsOnServer(page))["general"]?.text).toBe(words);
  } finally {
    await draftRoute.dispose();
    await restoreNews();
  }
});

test("a save given up on stays out once the comment it was for is sent", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await pageComment(page);
  const saves: Request[] = [];
  const draftRoute = await page.route("**/api/draft", async (route) => {
    saves.push(route.request());
    if (saves.length === 1) await refuse(route);
    else await route.continue();
  });
  await page.keyboard.insertText("Fit the s");
  await expect.poll(() => saves.length).toBe(1);
  await page.keyboard.insertText("outh bracket.");
  expect(await storedDraftText(page, "general")).toBe("Fit the south bracket.");
  await page.keyboard.press("Enter");
  await roundTrip(page);

  // The server takes the first save only now, as when its computer wakes.
  const late = await page.request.post(saves[0]!.url(), {
    headers: await saves[0]!.allHeaders(),
    data: saves[0]!.postData()!,
  });
  expect(await late.json()).toMatchObject({ written: false, record: null });
  expect(await draftsOnServer(page)).toEqual({});
  await expect(await pageComment(page)).toHaveJSProperty("value", "");
  await draftRoute.dispose();
});

test("words typed on a reload stand over the resend of the page it left", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "relies on Chromium not routing the pagehide keepalive resend",
  );
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const hold = await reloadWhileWriting(page);
  await expect
    .poll(async () => (await draftsOnServer(page))["general"]?.text, {
      message: "the resend never reached the server",
    })
    .toBe("Kept");
  const field = await typeOnArrival(page, " words");
  await landInOrder(hold);
  expect(await storedDraftText(page, "general")).toBe("Kept words");
  await expect(field).toHaveJSProperty("value", "Kept words");
});

test("words typed on a reload stand over a write taken as it was served", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await writeField(await pageComment(page), "K");
  expect(await storedDraftText(page, "general")).toBe("K");
  const writes = await holdMatching(page, () => true, "**/api/draft");
  await page.keyboard.insertText("ept");
  const keptWrite = await writes.next();
  await writes.release();
  const staleDocument = await page.request.get(page.url());
  await land(keptWrite);
  expect(await storedDraftText(page, "general")).toBe("Kept");

  const docHandler = async (route: Route) => {
    if (route.request().resourceType() !== "document") {
      await route.fallback();
      return;
    }
    await route.fulfill({ response: staleDocument });
  };
  await page.route("**/*", docHandler);
  const reads = await holdMatching(page, () => true, "**/api/drafts");
  await restarting(page, () => page.reload());
  await page.unroute("**/*", docHandler);
  const field = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await expect(field).toHaveJSProperty("value", "Kept");

  await typeOnArrival(page, " words");
  expect(await storedDraftText(page, "general")).toBe("Kept words");
  await reads.release();
  await expect(field).toHaveJSProperty("value", "Kept words");
});

test("words sent just before a reload do not come back with it", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const hold = await reloadWhileWriting(page, async () => {
    await page.locator(".lf-fp-send").click();
    await roundTrip(page);
  });
  await page.keyboard.press("Escape");
  const field = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await expect(field).toHaveJSProperty("value", "");

  await landInOrder(hold);
  await untilDraftSettled(page, "general");
  await expect(field).toHaveJSProperty("value", "");
  const comments = (await served.readEvents())
    .filter((event) => event.kind === "comment")
    .map((event) => event["text"]);
  expect(comments).toEqual(["Kept"]);
});

test("an anchored comment box on one passage is one box in every tab", async ({
  context,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  for (const tab of [first, second]) await resized(tab, 1440, 900);

  const readHeight = (tab: Page) =>
    tab
      .locator(".lf-anchored-comment-box-draft leaf-text")
      .evaluate((ta) => Math.round(ta.getBoundingClientRect().height));
  await compose(first, "#p3");
  const compactHeight = await readHeight(first);
  const opened = "This paragraph buries the point.";
  await writeField(first.locator(".lf-anchored-comment-box-draft leaf-text"), opened);
  await compose(second, "#p3");
  await expect(
    second.locator(".lf-anchored-comment-box-draft leaf-text"),
  ).toHaveJSProperty("value", opened);

  const grown = `${opened}\n\n${"And the one after it says the same thing again. ".repeat(4)}`;
  await writeField(first.locator(".lf-anchored-comment-box-draft leaf-text"), grown);
  await expect(
    second.locator(".lf-anchored-comment-box-draft leaf-text"),
  ).toHaveJSProperty("value", grown);
  const firstHeight = await readHeight(first);
  expect(firstHeight).toBeGreaterThan(compactHeight);
  expect(await readHeight(second)).toBe(firstHeight);

  await writeField(first.locator(".lf-anchored-comment-box-draft leaf-text"), "");
  await expect(
    second.locator(".lf-anchored-comment-box-draft leaf-text"),
  ).toHaveJSProperty("value", "");
  await expect(second.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  expect(await readHeight(second)).toBe(compactHeight);

  const sent = "The point is buried, and the paragraph after it repeats it.";
  await writeField(first.locator(".lf-anchored-comment-box-draft leaf-text"), sent);
  await second.evaluate(() => {
    document.hasFocus = () => false;
  });
  await first.keyboard.press("ControlOrMeta+Enter");
  await roundTrip(first);
  await expect(second.locator(".lf-anchored-comment-box-draft")).toBeHidden();
  const said = (await served.readEvents())
    .filter((event) => event.kind === "comment")
    .map((event) => event["text"]);
  expect(said).toEqual([sent]);
});

test("a draft follows the user to another device", async ({ browser, serve }) => {
  const served = await serve(LONG_PAGE);
  const laptop = await openPage(await browser.newPage(), served.url);
  const phone = await openPage(await browser.newPage(), served.url);
  const started = "Started on the laptop.";
  await writeField(await pageComment(laptop), started);
  await expect(await pageComment(phone)).toHaveJSProperty("value", started);
  const finished = `${started} Finished on the phone.`;
  await writeField(await pageComment(phone), finished);
  await expect(await pageComment(laptop)).toHaveJSProperty("value", finished);
});

for (const subject of ["letter", "comment"] as const) {
  test(`words refused on one device join those another is typing (${subject})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(JOURNEY_V1);
    const said = appendComment(served, "Fit the north bracket.", { id: "said" });
    const laptop = await openPage(await browser.newPage(), served.url);
    const phone = await openPage(await browser.newPage(), served.url);
    const context = subject === "letter" ? "widget:edit:draft-ops" : `rewrite:${said}`;
    const box = async (page: Page) => {
      const place =
        subject === "letter"
          ? page.locator("#draft-ops")
          : (await openPanelThread(page, said)).locator(
              `.lf-msg[data-lf-event="${said}"]`,
            );
      if (subject === "letter") await draftControl(page, "edit", "draft-ops").click();
      else await place.locator(".lf-msg-text").dblclick();
      return place.locator("leaf-text");
    };
    const save = (page: Page) =>
      subject === "letter"
        ? pressDraftControl(page, "save", "draft-ops")
        : page.keyboard.press("Enter");

    // The phone saves with its words reaching neither the drafts nor the log.
    const writes = await holdMatching(phone, () => true, "**/api/draft");
    const events = await holdMatching(phone, () => true);
    await writeField(await box(phone), "Saved on the phone.");
    await save(phone);
    const refused = await events.next();

    await writeField(await box(laptop), "Saved on the laptop.");
    await save(laptop);
    await roundTrip(laptop);
    const typing = "Typed on the laptop.";
    const typed = await box(laptop);
    await writeField(typed, typing);
    expect(await storedDraftText(laptop, context)).toBe(typing);

    await writes.release();
    await heardDraft(phone, context, typing);
    await refused.continue();
    await events.release();

    const both = `Saved on the phone.\n\n${typing}`;
    await heardDraft(phone, context, both);
    expect(await storedDraftText(phone, context)).toBe(both);
    await expect(typed).toHaveJSProperty("value", both);
    await expect(typed).toBeFocused();
    await laptop.keyboard.type(" And on.");
    await expect(typed).toHaveJSProperty("value", `${both} And on.`);
    await consumeBrowserErrors(phone, httpErrorConsole(400));
  });
}

test("a letter typed on one device outlasts an edit another took back offline", async ({
  browser,
  serve,
}) => {
  const served = await serve(JOURNEY_V1);
  const laptop = await openPage(await browser.newPage(), served.url);
  const phone = await openPage(await browser.newPage(), served.url);
  const context = "widget:edit:draft-ops";
  const box = async (page: Page) => {
    await draftControl(page, "edit", "draft-ops").click();
    return page.locator("#draft-ops leaf-text");
  };

  await laptop.context().setOffline(true);
  const typing = await box(phone);
  await writeField(typing, "Typed on the phone.");
  expect(await storedDraftText(phone, context)).toBe("Typed on the phone.");
  await writeField(await box(laptop), "Taken back on the laptop.");
  await pressDraftControl(laptop, "save", "draft-ops");
  const letter = laptop.locator("#draft-ops .lf-draft-body");
  await expect(letter).toHaveText("Taken back on the laptop.");
  await laptop.keyboard.press("ControlOrMeta+z");
  await expect(letter).not.toHaveText("Taken back on the laptop.");
  await laptop.context().setOffline(false);

  // The words taken back wait for Resume writing, and leave the phone's box alone.
  await roundTrip(laptop);
  await expect(typing).toHaveJSProperty("value", "Typed on the phone.");
  await expect(typing).toBeFocused();
  await sending(phone, "the save", () => phone.keyboard.press("Escape"));
  await expect(letter).toHaveText("Typed on the phone.");
  await pressKeys(laptop, "g", "i");
  await expect(laptop.locator("#draft-ops leaf-text")).toHaveJSProperty(
    "value",
    "Taken back on the laptop.",
  );
  takeBrowserErrors(laptop);
});

test("a letter typed on outlasts a save of it that another device took back", async ({
  browser,
  serve,
}) => {
  const served = await serve(JOURNEY_V1);
  const laptop = await openPage(await browser.newPage(), served.url);
  const phone = await openPage(await browser.newPage(), served.url);
  const context = "widget:edit:draft-ops";
  const letter = laptop.locator("#draft-ops .lf-draft-body");

  await draftControl(phone, "edit", "draft-ops").click();
  const typing = phone.locator("#draft-ops leaf-text");
  await writeField(typing, "Typed on the phone.");
  await heardDraft(laptop, context, "Typed on the phone.");
  await phone.context().setOffline(true);
  await phone.keyboard.type(" And typed on.");
  await draftControl(laptop, "edit", "draft-ops").click();
  await pressDraftControl(laptop, "save", "draft-ops");
  await expect(letter).toHaveText("Typed on the phone.");
  await laptop.keyboard.press("ControlOrMeta+z");
  await expect(letter).not.toHaveText("Typed on the phone.");
  await phone.context().setOffline(false);

  // The words taken back can stand beside them.
  const typed = /Typed on the phone\. And typed on\.\s*$/;
  await expect.poll(() => storedDraftText(laptop, context)).toMatch(typed);
  await expect(typing).toBeFocused();
  await pressDraftControl(phone, "save", "draft-ops");
  await expect(letter).toHaveText(typed);
  takeBrowserErrors(phone);
});

test("a tab gives its words to a store that replaced its own", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const typed = "Words the first store held.";
  await writeField(await pageComment(page), typed);
  expect(await storedDraftText(page, "general")).toBe(typed);
  unlinkDrafts(served.pageDir);
  await expect
    .poll(() => storedDraftText(page, "general"), {
      message: "the tab never gave its words to the new store",
    })
    .toBe(typed);
  await expect(await pageComment(page)).toHaveJSProperty("value", typed);
});

test("a reload into a replaced store keeps its words beside another device's", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const typed = "Words the first store held.";
  await writeField(await pageComment(page), typed);
  expect(await storedDraftText(page, "general")).toBe(typed);
  const restoreNews = await deafen(page);
  try {
    unlinkDrafts(served.pageDir);
    const elsewhere = "Words another device wrote into the new store.";
    await writeDraftElsewhere(page, "general", elsewhere);
    await restarting(page, () => page.reload());

    const both = `${elsewhere}\n\n${typed}`;
    await expect(await pageComment(page)).toHaveJSProperty("value", both);
    expect(await storedDraftText(page, "general")).toBe(both);
  } finally {
    await restoreNews();
  }
});

test("words a replaced store never took return to their box unsent", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await writeField(await pageComment(page), "Kept");
  expect(await storedDraftText(page, "general")).toBe("Kept");
  const restoreNews = await deafen(page);
  try {
    const send = await sendCutShort(page);
    unlinkDrafts(served.pageDir);
    await restarting(page, () => page.reload());
    await refuse(send);

    await expect(await pageComment(page)).toHaveJSProperty("value", "Kept");
    expect(await storedDraftText(page, "general")).toBe("Kept");
    expect(
      (await served.readEvents()).filter((event) => event.kind === "comment"),
    ).toEqual([]);
  } finally {
    await restoreNews();
  }
});

for (const [label, replaced] of [
  ["same store", false],
  ["new store", true],
] as const) {
  test(`a send the log took as its page went leaves its box empty (${label})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    await openPage(page, served.url);
    const hold = await reloadWhileWriting(page, async () => {
      const send = await sendCutShort(page);
      await send.fetch();
      if (replaced) unlinkDrafts(served.pageDir);
    });
    await landInOrder(hold);
    await untilDraftSettled(page, "general");
    await expect(await pageComment(page)).toHaveJSProperty("value", "");
    const comments = (await served.readEvents())
      .filter((event) => event.kind === "comment")
      .map((event) => event["text"]);
    expect(comments).toEqual(["Kept"]);
  });
}

test("a reload gives a replaced store its words with a write or two each", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const kept = "A reply the old store held.";
  await writeDraftElsewhere(page, "reply:elsewhere", kept);
  await heardDraft(page, "reply:elsewhere", kept);
  const box = await pageComment(page);
  for (const words of ["H", "He", "Held"]) {
    await writeField(box, words);
    expect(await storedDraftText(page, "general")).toBe(words);
  }
  const restoreNews = await deafen(page);
  try {
    const writes = await holdMatching(page, () => true, "**/api/draft");
    await writeField(box, "Held, and waiting");
    const waitingWrite = await writes.next();
    unlinkDrafts(served.pageDir);
    await refuse(waitingWrite);
    await writes.release();

    const posts: Request[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/draft")) {
        posts.push(request);
      }
    });
    await restarting(page, () => page.reload());

    await expect(await pageComment(page)).toHaveJSProperty(
      "value",
      "Held, and waiting",
    );
    const allDrafts = await storedDrafts(page);
    const stored = Object.fromEntries(
      Object.entries(allDrafts).map(([ctx, record]) => [ctx, record?.text]),
    );
    expect(stored).toEqual({
      general: "Held, and waiting",
      "reply:elsewhere": kept,
    });
    expect(posts.length).toBeLessThanOrEqual(5);
    const after = "Held, and waiting, and typed after the reload";
    await (await pageComment(page)).press("ControlOrMeta+End");
    await page.keyboard.insertText(after.slice("Held, and waiting".length));
    expect(await storedDraftText(page, "general")).toBe(after);
    expect(posts.length).toBeLessThanOrEqual(6);
  } finally {
    await restoreNews();
  }
});

test("a reading older than a write's answer leaves the words typed since", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const box = await pageComment(page);
  await writeField(box, "Zero.");
  expect(await storedDraftText(page, "general")).toBe("Zero.");
  const origin = new URL(page.url()).origin;

  const reads = await holdMatching(page, () => true, "**/api/drafts");
  const elsewhere = "Another draft moves the version.";
  await writeDraftElsewhere(page, "reply:elsewhere", elsewhere);
  const firstRead = await reads.next();
  const stale = await page.request.get(`${origin}/api/drafts`);
  await writeField(box, "Zero. One.");
  expect(await storedDraftText(page, "general")).toBe("Zero. One.");

  // Keep subsequent `/api/drafts` reads blocked through the sentinel, editor, and
  // final server assertions so no fresh read can substitute for `stale`.
  await holdRoutes(page, "**/api/draft", async (heldWrite) => {
    await writeField(box, "Zero. One. Two.");
    await heldWrite;
    await firstRead.fulfill({ response: stale });
    await heardDraft(page, "reply:elsewhere", elsewhere);
    await expect(box).toHaveJSProperty("value", "Zero. One. Two.");
  });
  expect(await storedDraftText(page, "general")).toBe("Zero. One. Two.");
});

// Marks what a page asks for as it goes, which the page that replaces it doesn't.
const MARK_LEAVING = `(() => {
  const send = window.fetch.bind(window);
  addEventListener("pagehide", () => {
    window.fetch = (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("X-Leaving", "1");
      return send(input, { ...init, headers });
    };
  }, true);
})()`;

interface AcceptedAttemptWindow extends Window {
  lfAcceptedAttempt?: boolean;
}

function leavingSays(route: Route): string {
  const words = draftSays(route);
  return route.request().headers()["x-leaving"] ? `resent ${words}` : words;
}

const writesOf = (hold: ReloadDraftHold, label: string) =>
  hold.writes.filter((route) => leavingSays(route) === label);

async function waitForWrite(
  hold: ReloadDraftHold,
  label: string,
  count = 1,
): Promise<Route> {
  await expect.poll(() => writesOf(hold, label).length).toBeGreaterThanOrEqual(count);
  return writesOf(hold, label)[count - 1]!;
}

test(
  "words typed on a reload stand over the send it cut short",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    test.skip(
      browserName !== "firefox",
      "Firefox's routes hold the pagehide keepalive resend, which Chromium's don't see",
    );
    // A reload that cuts short a send still out starts from the words it was sending,
    // which the page it replaced resends as it goes. Each reload after counts that resend
    // as its own write until the server takes one of its own, so the words typed after a
    // second reload stand over the resend landing after them.
    const served = await serve(LONG_PAGE);
    await page.addInitScript(MARK_LEAVING);
    await openPage(page, served.url);
    let cutSend: Route | null = null;
    const hold = await reloadWhileWriting(page, async () => {
      cutSend = await sendCutShort(page);
    });
    await waitForWrite(hold, "resent Kept");
    await refuse(cutSend!);
    await waitForWrite(hold, "Kept");
    await restarting(page, () => page.reload());
    // The second reload starts writing the kept words on arrival; abort that write
    // explicitly instead of waiting out `ANSWER_TIMEOUT_MS` (120 s) so the server still
    // holds none of the reload's own writes when the user types on.
    const reloadWrite = await waitForWrite(hold, "Kept", 2);
    await refuse(reloadWrite);
    // The send took the user out of the box; `c` puts them back in it.
    await page.keyboard.press("c");
    const field = await typeOnArrival(page, " words");
    const secondWrite = await waitForWrite(hold, "Kept words");

    await refuse(writesOf(hold, "Ke")[0]!);
    for (const resend of writesOf(hold, "resent Kept")) await land(resend);
    expect((await draftsOnServer(page))["general"]?.text).toBe("Kept");
    await hold.dispose();
    await land(secondWrite);
    for (const route of hold.reads.splice(0)) await route.continue();
    expect(await storedDraftText(page, "general")).toBe("Kept words");
    await expect(field).toHaveJSProperty("value", "Kept words");
  },
);

test(
  "words typed on a reload stand over a resend landing after a rewrite",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    test.skip(
      browserName !== "firefox",
      "Firefox's routes hold the pagehide keepalive resend, which Chromium's don't see",
    );
    // A reload goes on counting the writes of the page it replaced as its own after the
    // server takes a generation those writes can still land over, as when the page's
    // drafts store is replaced and the reload writes the words it carries into the new one.
    const served = await serve(LONG_PAGE);
    await page.addInitScript(MARK_LEAVING);
    await openPage(page, served.url);
    let cutSend: Route | null = null;
    const hold = await reloadWhileWriting(page, async () => {
      cutSend = await sendCutShort(page);
    });
    await waitForWrite(hold, "resent Kept");
    await refuse(cutSend!);
    unlinkDrafts(served.pageDir);
    await page.unroute("**/api/drafts");
    for (const route of hold.reads.splice(0)) await route.continue();
    const restoredWrite = await waitForWrite(hold, "Kept");
    await land(restoredWrite);
    // The send took the user out of the box; `c` puts them back in it.
    await page.keyboard.press("c");
    const field = await typeOnArrival(page, " words");
    const typedWrite = await waitForWrite(hold, "Kept words");

    await refuse(writesOf(hold, "Ke")[0]!);
    for (const resend of writesOf(hold, "resent Kept")) await land(resend);
    expect((await draftsOnServer(page))["general"]?.text).toBe("Kept");
    await hold.dispose();
    await land(typedWrite);
    expect(await storedDraftText(page, "general")).toBe("Kept words");
    await expect(field).toHaveJSProperty("value", "Kept words");
  },
);

test("a closed sender cannot append its accepted attempt twice", async ({
  context,
  serve,
}) => {
  // The log returns the accepted attempt when its first sender cannot settle it.
  // Both tabs are held stale. The first tab's POST lands while the runtime never hears
  // the answer, and the replacement tab sends before learning the attempt is in the log.
  const served = await seatedReplyPage(serve);
  const first = await context.newPage();
  await cutOff(first);
  await openPage(first, served.url);
  const raw = "One answer survives its sender closing.";
  const firstSay = seatReply(first);
  await writeField(firstSay.locator("leaf-text"), raw);
  expect(await storedDraftText(first, SEAT_DRAFT)).toBe(raw);

  // Held from its first read, the second tab has its words from the document.
  const second = await context.newPage();
  const secondCut = await cutOff(second);
  await openPage(second, served.url);
  const secondSay = seatReply(second);
  await expect(secondSay.locator("leaf-text")).toHaveJSProperty("value", raw);

  await first.evaluate(() => {
    const actualFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const sent = actualFetch(input, init);
      if (!String(input).endsWith("/api/event")) return sent;
      return sent.then(() => {
        (window as AcceptedAttemptWindow).lfAcceptedAttempt = true;
        return new Promise<Response>(() => {});
      });
    };
  });
  await firstSay.getByRole("button", { name: "Send", exact: true }).click();
  await waitForSends(first, 1);
  await first.waitForFunction(
    () => (window as AcceptedAttemptWindow).lfAcceptedAttempt === true,
  );

  await secondSay.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(async () => (await readTraffic(second)).acked, {
      message: "received the accepted attempt",
    })
    .toBe(1);

  await first.close();
  secondCut.restore();
  await told(second);
  const replies = (await served.readEvents()).filter((event) => event.kind === "reply");
  expect(replies).toHaveLength(1);
  expect(replies[0]!["text"]).toBe(raw);
  expect(replies[0]!["attempt"]).toBeTruthy();
});

test(
  "words typed on a reload stand however late the page it left writes",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    test.skip(
      browserName !== "firefox",
      "Firefox's routes hold the pagehide keepalive resend, which Chromium's don't see",
    );
    // The writes the page a reload replaced sent count as the reload's own past the
    // server's first answer to the reload. Order every write explicitly: the write that
    // was out lands, the reload's first write goes over it, and the resend lands before
    // the reload's write of the words typed on arrival.
    const served = await serve(LONG_PAGE);
    await page.addInitScript(MARK_LEAVING);
    await openPage(page, served.url);
    const hold = await reloadWhileWriting(page);
    await waitForWrite(hold, "resent Kept");
    await waitForWrite(hold, "Kept");
    const field = await typeOnArrival(page, " words");

    await land(writesOf(hold, "Ke")[0]!);
    for (const first of writesOf(hold, "Kept")) await land(first);
    const typedWrite = await waitForWrite(hold, "Kept words");
    for (const resend of writesOf(hold, "resent Kept")) await land(resend);
    expect((await draftsOnServer(page))["general"]?.text).toBe("Kept");
    await hold.dispose();
    await land(typedWrite);
    for (const route of hold.reads.splice(0)) await route.continue();
    expect(await storedDraftText(page, "general")).toBe("Kept words");
    await expect(field).toHaveJSProperty("value", "Kept words");
  },
);

test("one draft edit is what every tab of the page shows", async ({
  context,
  serve,
}) => {
  // An edit is one set of words wherever the user typed them: a keystroke reaches an
  // open box in another tab, a settlement empties the other box and reveals the log's
  // body, and a closed box stays closed for keystrokes made elsewhere.
  const served = await serve(JOURNEY_V1);
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  const firstDraft = first.locator("#draft-ops");
  const secondDraft = second.locator("#draft-ops");

  const edited = "Run the migration after the backup.";
  await firstDraft.locator('[data-lf-draft-action="edit"]').click();
  await secondDraft.locator('[data-lf-draft-action="edit"]').click();
  await writeField(firstDraft.locator("leaf-text"), edited);
  await expect(secondDraft.locator("leaf-text")).toHaveJSProperty("value", edited);

  // Headless Playwright leaves `document.hasFocus()` true on every tab; in a browser
  // the tab the user isn't saving from is in the background, so the save closes it
  // (`lf-draft.ts`, `#12048` keeps the box open only while the user is actively in it).
  await second.evaluate(() => {
    document.hasFocus = () => false;
  });
  await pressDraftControl(first, "save", "draft-ops");
  await roundTrip(first);
  await expect(secondDraft.locator("leaf-text")).toHaveCount(0);
  // The body the other tab is left looking at is the log's, which is what closing the
  // box in front of it was for: lf-draft holds its drawing while an editor is open.
  await expect(secondDraft.locator(".lf-draft-body")).toHaveText(edited);
  expect(await storedDraft(second, "widget:edit:draft-ops")).toBeNull();

  // A second edit, with only the first tab's box open. The words arriving here are the
  // fact to consume before reading an absence: the drafts read carrying them is the
  // same task that would have opened a box here.
  const discarded = "This tab discards these words.";
  await firstDraft.locator('[data-lf-draft-action="edit"]').click();
  await writeField(firstDraft.locator("leaf-text"), discarded);
  await heardDraft(second, "widget:edit:draft-ops", discarded);
  expect(
    await secondDraft.locator("leaf-text").count(),
    "the second tab opened an editor for a keystroke nobody made there",
  ).toBe(0);

  await cancelDraft(first);
  await untilDraftSettled(second, "widget:edit:draft-ops");
  await heardDraft(second, "widget:edit:draft-ops", null);
  await secondDraft.locator('[data-lf-draft-action="edit"]').click();
  await expect(secondDraft.locator("leaf-text")).toHaveJSProperty("value", edited);

  const actions = (await served.readEvents()).filter((e) => e.kind === "action");
  expect(actions.map((e) => (e["detail"] as { value: string }).value)).toEqual([
    edited,
  ]);
});

test("a comment being typed reaches the page's other tabs", async ({
  context,
  serve,
}) => {
  // The general box and a thread's reply box are each one draft with a view in every
  // tab: words typed in one tab arrive live with Send enabled, typing mid-sentence
  // keeps the typing tab's caret put, and a send empties the other tab's box.
  const served = await serve(LONG_PAGE, { comments: 1 });
  const [root] = (await served.readEvents())
    .filter((e) => e.kind === "comment")
    .map((e) => String(e["id"]));
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  const general = '.lf-fp-field leaf-text[name="comment"]';
  const send = ".lf-fp-field .lf-compose-submit";

  let typed = "The page is missing the migration step.";
  await writeField(await pageComment(first), typed);
  await expect(await pageComment(second)).toHaveJSProperty("value", typed);
  await expect(second.locator(send)).toHaveAttribute("aria-disabled", "false");
  await second.keyboard.press("Escape");

  // The tab doing the typing is the one tab the store says nothing to, which leaves
  // the caret where the user put it.
  await first.locator(general).click();
  await first.keyboard.press("Home");
  await first.keyboard.type("Late: ");
  await expect(second.locator(general)).toHaveJSProperty("value", `Late: ${typed}`);
  expect(
    await first
      .locator(general)
      .evaluate((ta) => (ta as HTMLTextAreaElement).selectionStart),
    "the caret moved in the tab that did the typing",
  ).toBe(6);
  typed = `Late: ${typed}`;

  const reply = "Typed into the reply box of the other tab.";
  // Travel through the Threads key route.
  await first.keyboard.press("Escape");
  for (const tab of [second, first]) {
    await tab.locator("h1").click();
    await tab.keyboard.press("Shift+t");
    await panelSettled(tab, true, "thread");
    await openPanelThread(tab, root!);
  }
  await writeField(panelField(second), reply);
  await expect(panelField(first)).toHaveJSProperty("value", reply);
  await second.locator(send).click();
  await roundTrip(second);
  await expect(panelField(first)).toHaveJSProperty("value", "");

  for (const tab of [first, second]) {
    await tab.locator(".lf-fp-close").click();
    await panelSettled(tab, false);
  }
  await expect(first.locator(general)).toHaveJSProperty("value", typed);
  await first.locator(general).click();
  await first.locator(send).click();
  await roundTrip(first);
  await expect(second.locator(general)).toHaveJSProperty("value", "");
  await expect(second.locator(send)).toHaveAttribute("aria-disabled", "true");
  const said = (await served.readEvents())
    .filter((e) => "text" in e)
    .map((e) => e["text"]);
  expect(said.slice(-2)).toEqual([reply, typed]);
});

test("a failed concurrent question send keeps the accepted attempt", async ({
  context,
  serve,
}) => {
  // One request may lose its answer while another tab gets the same attempt accepted.
  // The first tab adopts that durable outcome instead of reporting failure or offering
  // the words as a second message.
  const served = await seatedReplyPage(serve);
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  const firstSay = seatReply(first);
  const secondSay = seatReply(second);
  const raw = "  Retry this exact answer.  ";
  await writeField(firstSay.locator("leaf-text"), raw);
  await expect(secondSay.locator("leaf-text")).toHaveJSProperty("value", raw);

  const held = await holdMatching(first, () => true);
  await firstSay.getByRole("button", { name: "Send", exact: true }).click();
  const firstRoute = await held.next();
  await secondSay.getByRole("button", { name: "Send", exact: true }).click();
  await roundTrip(second);

  await refuse(firstRoute);
  await held.release();
  await roundTrip(first);

  // The words shown in the seated thread say the send landed; both reply boxes empty.
  await expect(first.locator("#jobs .lf-page-thread")).toContainText(raw.trim());
  const replies = (await served.readEvents()).filter((e) => e.kind === "reply");
  expect(replies.map((e) => e["text"])).toEqual([raw]);
  await expect(firstSay.locator("leaf-text")).toHaveJSProperty("value", "");
  await expect(secondSay.locator("leaf-text")).toHaveJSProperty("value", "");
});

test("two passages hold two anchored comment box drafts", async ({
  context,
  serve,
}) => {
  // The draft key is the anchor, so two passages coexist across tabs, and a third tab
  // arriving to both opens each on its own passage.
  const served = await serve(LONG_PAGE);
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);

  const early = "This paragraph buries the point.";
  const late = "And this one repeats it.";
  await composeWith(first, "#p3", early);
  await composeWith(second, "#p9", late);
  await expect(
    first.locator(".lf-anchored-comment-box-draft leaf-text"),
  ).toHaveJSProperty("value", early);
  await expect(
    second.locator(".lf-anchored-comment-box-draft leaf-text"),
  ).toHaveJSProperty("value", late);

  const third = await openPage(await context.newPage(), served.url);
  for (const [passage, words] of [
    ["#p3", early],
    ["#p9", late],
  ] as const) {
    await compose(third, passage);
    await expect(
      third.locator(".lf-anchored-comment-box-draft leaf-text"),
    ).toHaveJSProperty("value", words);
  }
});
