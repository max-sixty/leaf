/** Drafts shared between tabs through the page's server: one appended event per
 *  attempt, edit generations, settlement, a server out of reach, and a draft outliving
 *  its tab. */
import fs from "node:fs";
import path from "node:path";
import { chromium, type Locator, type Page, type Request, type Route } from "playwright/test";
import {
  openDevtools,
  openThreads,
  storedDrafts,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { JOURNEY_V1, QUESTION_PAGE } from "../../harness/pages.ts";
import {
  LONG_PAGE,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import {
  compose,
  holdRoutes,
  openPage,
  pressDraftControl,
  readTraffic,
  refuse,
  resized,
  roundTrip,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  httpErrorConsole,
  withLaunchedWatchedBrowser,
} from "../../harness/watches.ts";
import {
  BOX,
  cancelDraft,
  chooseCommentTarget,
  createRouteQueue,
  cutOff,
  draftsOnServer,
  expectPanelSays,
  expectPreviewWords,
  heardDraft,
  heardDraftSettled,
  hideAndShow,
  pageComment,
  press,
  restarting,
  SEATED_QUESTION_PAGE,
  seatedReply,
  storedDraft,
  storedDraftSettled,
  storedDraftText,
  unlinkDrafts,
  untilDraftSettled,
  withContext,
  writeDraftElsewhere,
} from "./helpers.ts";

test.use({ watchShifts: false });

const SEAT_THREAD = "seat-thread";
const SEAT_DRAFT = `reply:${SEAT_THREAD}`;

const ANDROID =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36";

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

function refuseDraftWrites(page: Page) {
  return page.route("**/api/draft", refuse);
}

async function waitForSends(page: Page, count: number): Promise<void> {
  await expect
    .poll(async () => (await readTraffic(page)).sends, {
      message: `expected ${count} sent event(s)`,
    })
    .toBe(count);
}

function draftSays(route: Route): string {
  const body = route.request().postDataJSON() as {
    readonly expect: readonly string[];
    readonly record: { readonly text?: string };
  };
  const words = body.record.text ?? "";
  return body.expect.length > 1 ? `resent ${words}` : words;
}

async function land(route: Route): Promise<void> {
  const response = await route.fetch();
  await route.fulfill({ response });
}

interface ReloadDraftHold {
  readonly writes: Route[];
  readonly says: Map<string, Route[]>;
  readonly reads: Route[];
  waitSays(key: string, count?: number): Promise<void>;
  dispose(): Promise<void>;
}

async function reloadWhileWriting(
  page: Page,
  beforeReload: () => Promise<void> = async () => {},
): Promise<ReloadDraftHold> {
  await writeField(await pageComment(page), "K");
  expect(await storedDraftText(page, "general")).toBe("K");

  const writes: Route[] = [];
  const says = new Map<string, Route[]>();
  const reads: Route[] = [];
  const waiters = new Set<() => void>();
  const wake = () => {
    for (const notify of [...waiters]) notify();
  };

  const draftRoute = await page.route("**/api/draft", (route) => {
    writes.push(route);
    const key = draftSays(route);
    const bucket = says.get(key) ?? [];
    bucket.push(route);
    says.set(key, bucket);
    wake();
  });
  const draftsRoute = await page.route("**/api/drafts", (route) => {
    reads.push(route);
  });

  const waitSays = async (key: string, count = 1) => {
    if ((says.get(key)?.length ?? 0) >= count) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(check);
        reject(
          new Error(
            `timed out waiting for ${count} held draft write(s) saying ${JSON.stringify(key)}`,
          ),
        );
      }, SERVED_TIMEOUT_MS);
      const check = () => {
        if ((says.get(key)?.length ?? 0) >= count) {
          clearTimeout(timer);
          waiters.delete(check);
          resolve();
        }
      };
      waiters.add(check);
      check();
    });
  };

  await page.keyboard.type("ept");
  await waitSays("Ke", 1);
  await beforeReload();
  await restarting(page, () => page.reload());
  return {
    writes,
    says,
    reads,
    waitSays,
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

async function sendCutShort(page: Page) {
  const sends = await createRouteQueue(page, "**/api/event");
  await page.locator(".lf-fp-send").click();
  await sends.waitFor(1, "the send");
  await sends.dispose();
  return sends.routes;
}

async function typeOnArrival(page: Page, words: string): Promise<Locator> {
  const field = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await expect(field).toBeFocused();
  await page.keyboard.insertText(words);
  return field;
}

async function deafen(page: Page): Promise<() => Promise<void>> {
  let count = 0;
  const firstRefused = Promise.withResolvers<void>();
  const disposable = await page.route("**/api/news", async (route) => {
    count += 1;
    if (count >= 1) firstRefused.resolve();
    await refuse(route);
  });
  await hideAndShow(page);
  await firstRefused.promise;
  return async () => {
    if (!page.isClosed()) await disposable.dispose().catch(() => {});
  };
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
  const seedEvents = fs
    .readFileSync(path.join(examples, "review-a-plan.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map(
      (line) =>
        JSON.parse(line) as {
          readonly kind: string;
          readonly author: "user" | "agent" | "page";
          readonly [key: string]: unknown;
        },
    );
  const served = await serve(v1);
  await served.publish(2, v2, "v2");
  await served.publish(3, v3, "v3");
  for (const event of seedEvents) served.appendEvent(event);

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

  const held = await createRouteQueue(first, "**/api/event");
  await pressDraftControl(first, "save", "draft-ops");
  await held.waitFor(1, "the first draft edit");
  await pressDraftControl(second, "save", "draft-ops");
  await roundTrip(second);

  await held.shift().continue();
  await held.dispose();
  await roundTrip(first);
  const edits = (await served.readEvents()).filter(
    (event) => event.kind === "action" && event["verb"] === "edit",
  );
  expect(edits.map((event) => (event["detail"] as { value: string }).value)).toEqual([
    text,
  ]);
  expect(Boolean(edits[0]!["attempt"])).toBe(true);
  expect((await readTraffic(first)).sends).toBe(1);
  expect((await readTraffic(second)).sends).toBe(1);
  await expect(secondDraft.locator("leaf-text")).toHaveCount(0);
  expect(await storedDraftSettled(second, "widget:edit:draft-ops")).toBe(true);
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
  await expect(
    second.locator("#jobs .lf-options-write leaf-text"),
  ).toHaveJSProperty("value", text);
  const earlier = (await served.readEvents()).length;

  const held = await createRouteQueue(first, "**/api/event");
  for (const tab of [first, second]) {
    await tab.locator("#jobs .lf-options-write leaf-text").focus();
    await tab.keyboard.press("Enter");
    if (tab === first) await held.waitFor(1, "the first tab's answer");
  }
  await roundTrip(second);
  await held.dispose();
  for (const route of held.routes) await route.continue();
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

test("a general comment appends one event across tabs", async ({ context, serve }) => {
  const served = await serve(LONG_PAGE);
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  const raw = "One general comment, however many tabs show its draft.";
  await writeField(await pageComment(first), raw);
  await expect(await pageComment(second)).toHaveJSProperty("value", raw);

  const held = await createRouteQueue(first, "**/api/event");
  await first.locator(".lf-fp-send").click();
  await held.waitFor(1, "the first general send");
  await second.locator(".lf-fp-send").click();
  await roundTrip(second);

  await held.shift().continue();
  await held.dispose();
  await roundTrip(first);
  const roots = (await served.readEvents()).filter(
    (event) => event.kind === "comment",
  );
  expect(roots.map((event) => event["text"])).toEqual([raw]);
  expect(Boolean(roots[0]!["attempt"])).toBe(true);
  expect((await readTraffic(first)).sends).toBe(1);
  expect((await readTraffic(second)).sends).toBe(1);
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
  expect(new Set(comments.map((event) => event["attempt"])).size).toBe(2);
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

  const held = await createRouteQueue(first, "**/api/event");
  await firstSay.getByRole("button", { name: "Send", exact: true }).click();
  await held.waitFor(1, "the first answer");

  await held.shift().continue();
  await held.dispose();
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

test("a question reply appends one event across tabs", async ({ context, serve }) => {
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
  const selector = `#jobs .lf-page-thread[data-lf-thread="${root.id}"]`;
  const firstThread = first.locator(selector);
  const secondThread = second.locator(selector);
  const raw = "  The camera, then the mounting work.  ";
  await writeField(firstThread.locator("leaf-text"), raw);
  await expect(secondThread.locator("leaf-text")).toHaveJSProperty("value", raw);

  const held = await createRouteQueue(first, "**/api/event");
  await firstThread.getByRole("button", { name: "Send", exact: true }).click();
  await held.waitFor(1, "the first reply");
  await secondThread.getByRole("button", { name: "Send", exact: true }).click();
  await roundTrip(second);

  await held.shift().continue();
  await held.dispose();
  await roundTrip(first);
  const replies = (await served.readEvents()).filter((event) => event.kind === "reply");
  expect(replies.map((event) => [event["parent"], event["text"]])).toEqual([
    [root.id, raw],
  ]);
  expect((await readTraffic(first)).sends).toBe(1);
  expect((await readTraffic(second)).sends).toBe(1);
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

    const heldEvent = await createRouteQueue(first, "**/api/event");
    const heldState = await createRouteQueue(first, "**/api/state*");
    try {
      await firstSay.getByRole("button", { name: "Send", exact: true }).click();
      await heldEvent.waitFor(1, "the first tab's answer");
      const firstRoute = heldEvent.shift();
      const attempt = (firstRoute.request().postDataJSON() as { attempt: string })
        .attempt;

      await secondSay.getByRole("button", { name: "Send", exact: true }).click();
      await roundTrip(second);
      await expect(firstSay.locator("leaf-text")).toHaveJSProperty("value", "");
      await heardDraftSettled(first, SEAT_DRAFT);
      await heldState.waitFor(1, "the accepted attempt's state read");
      if (newer !== null) {
        await writeField(firstSay.locator("leaf-text"), newer);
      }

      const answered = first.waitForResponse((response) =>
        response.url().includes("/api/event"),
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

      await heldState.shift().continue();
      await heldState.dispose();
      await roundTrip(first);
      await expect(firstSay.locator("leaf-text")).toHaveJSProperty(
        "value",
        newer ?? "",
      );
    } finally {
      await heldEvent.dispose();
      await heldState.dispose();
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
  expect(new Set(roots.map((event) => event["attempt"])).size).toBe(2);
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

  const held = await createRouteQueue(older, "**/api/event");
  await olderSay.getByRole("button", { name: "Send", exact: true }).click();
  await held.waitFor(1, "the unsaved send");
  await writeField(newerSay.locator("leaf-text"), newer);
  expect(await storedDraftText(newerTab, SEAT_DRAFT)).toBe(newer);
  await newerTab.close();

  await held.shift().continue();
  await held.dispose();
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
  await box.evaluate((el) => {
    (el as HTMLTextAreaElement).setSelectionRange(8, 16);
  });
  await writeDraftElsewhere(page, SEAT_DRAFT, "Fit the bracket. Then the cable.");
  await expect(box).toHaveJSProperty("value", "Fit the bracket. Then the cable.");
  expect(
    await box.evaluate((el) => {
      const ta = el as HTMLTextAreaElement;
      return [ta.selectionStart, ta.selectionEnd];
    }),
  ).toEqual([8, 16]);
  await expect(box).toBeFocused();

  await box.evaluate((el) => {
    (el as HTMLTextAreaElement).setSelectionRange(4, 15);
  });
  await writeDraftElsewhere(page, SEAT_DRAFT, "Fit a clamp. Then the cable.");
  await expect(box).toHaveJSProperty("value", "Fit a clamp. Then the cable.");
  expect(
    await box.evaluate((el) => {
      const ta = el as HTMLTextAreaElement;
      return [ta.selectionStart, ta.selectionEnd];
    }),
  ).toEqual([11, 11]);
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
    await withContext(
      browser,
      async (context) => {
        const page = await openPage(await context.newPage(), served.url);
        const box = seatReply(page).locator("leaf-text");
        await writeField(box, "Fit the bracket.");
        await box.evaluate((el) => {
          (el as HTMLTextAreaElement).setSelectionRange(4, 4);
        });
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
      },
      agent ? { userAgent: agent } : undefined,
    );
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
  const served = await serve(JOURNEY_V1);
  const stale = await context.newPage();
  await cutOff(stale);
  await openPage(stale, served.url);
  const current = await openPage(await context.newPage(), served.url);
  const staleDraft = stale.locator("#draft-ops");
  const currentDraft = current.locator("#draft-ops");
  await staleDraft.locator('[data-lf-draft-action="edit"]').click();
  await currentDraft.locator('[data-lf-draft-action="edit"]').click();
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
  const served = await serve(JOURNEY_V1);
  const stale = await context.newPage();
  const staleReads = await cutOff(stale);
  await openPage(stale, served.url);
  const current = await openPage(await context.newPage(), served.url);
  const staleDraft = stale.locator("#draft-ops");
  const currentDraft = current.locator("#draft-ops");
  await staleDraft.locator('[data-lf-draft-action="edit"]').click();
  await currentDraft.locator('[data-lf-draft-action="edit"]').click();
  const field = staleDraft.locator("leaf-text");
  const original = "The edit the other tab will discard.";

  const writes = await createRouteQueue(
    stale,
    "**/api/draft",
    (route) =>
      (route.request().postDataJSON() as { record: { text?: string } }).record.text ===
      original,
  );
  await writeField(field, original);
  await writes.waitFor(1, "the save whose answer goes missing");
  const first = writes.pop();
  const firstRes = await first.fetch();
  expect(((await firstRes.json()) as { written?: boolean }).written).toBe(true);
  const attempt = (
    first.request().postDataJSON() as { record: { attempt: string } }
  ).record.attempt;
  const failed = stale.waitForEvent("requestfailed");
  await refuse(first);
  await failed;
  await expect(currentDraft.locator("leaf-text")).toHaveJSProperty("value", original);

  await cancelDraft(current);
  await untilDraftSettled(current, "widget:edit:draft-ops");
  const newer = "A new edit in the other tab.";
  await writeDraftElsewhere(current, "widget:edit:draft-ops", newer, {
    payload: { typed: true },
  });
  let sentinel = "A reply in the same drafts reading as the new edit.";
  await writeDraftElsewhere(current, "reply:sentinel", sentinel);

  staleReads.restore();
  await writes.waitFor(1, "the retry of the cancelled save");
  const retry = writes.pop();
  expect(
    (retry.request().postDataJSON() as { record: { attempt: string } }).record.attempt,
  ).toBe(attempt);
  await heardDraft(stale, "reply:sentinel", sentinel);
  await expect(field).toHaveJSProperty("value", original);
  const answer = await retry.fetch();
  expect(((await answer.json()) as { record: { text: string } }).record.text).toBe(
    newer,
  );

  const latest = "Words saved after the server answered the retry.";
  await writeDraftElsewhere(current, "widget:edit:draft-ops", latest, {
    payload: { typed: true },
  });
  sentinel = "The stale tab read the latest draft before it heard the retry answer.";
  await writeDraftElsewhere(current, "reply:sentinel", sentinel);
  await heardDraft(stale, "reply:sentinel", sentinel);
  await retry.fulfill({ response: answer });
  await writes.dispose();
  await heardDraft(stale, "widget:edit:draft-ops", latest);
  expect(await storedDraftText(current, "widget:edit:draft-ops")).toBe(latest);
  await expect(field).toHaveJSProperty("value", latest);
});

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
  expect(oldRecord).not.toBeNull();
  const oldAttempt = oldRecord!.attempt!;
  await writeField(currentSay.locator("leaf-text"), newer);
  await expect(staleSay.locator("leaf-text")).toHaveJSProperty("value", old);

  served.appendEvent({
    kind: "reply",
    author: "user",
    revision: 1,
    parent: SEAT_THREAD,
    text: old,
    attempt: oldAttempt,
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
  expect(new Set(replies.map((event) => event["attempt"])).size).toBe(2);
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
  const readCaret = (locator: Locator) =>
    locator.evaluate((field) => {
      const ta = field as HTMLTextAreaElement;
      return [ta.selectionStart, ta.selectionEnd] as const;
    });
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
  await press(second, "g", "i");
  const secondBox = second.locator(BOX);
  await expect(secondBox).toBeFocused();
  expect(await readCaret(secondBox)).toEqual([4, 4]);
  await second.keyboard.press("Escape");

  await (await pageComment(second)).click();
  await second.keyboard.press("ArrowLeft");
  const reopened = await openPage(await context.newPage(), served.url);
  await reopened.locator("h1").click();
  await press(reopened, "g", "i");
  const reopenedBox = reopened.locator(BOX);
  await expect(reopenedBox).toBeFocused();
  await expect(reopenedBox).toHaveJSProperty("value", "Alpha beta gamma");
  expect(await readCaret(reopenedBox)).toEqual([4, 4]);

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
  await press(second, "g", "i");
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
    const tries: string[] = [];
    const resends: string[] = [];
    const waiters = new Set<() => void>();
    const wake = () => {
      for (const notify of [...waiters]) notify();
    };
    const waitList = async (list: string[], count: number) => {
      if (list.length >= count) return;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`timed out waiting for ${count} draft attempts`));
        }, SERVED_TIMEOUT_MS);
        const check = () => {
          if (list.length >= count) {
            clearTimeout(timer);
            waiters.delete(check);
            resolve();
          }
        };
        waiters.add(check);
        check();
      });
    };

    const routeHandle = await page.route("**/api/draft", async (route) => {
      const body = route.request().postDataJSON() as {
        readonly context: string;
        readonly expect: readonly string[];
        readonly record: { readonly attempt: string; readonly text?: string };
      };
      if (body.record.text === words) {
        (body.expect.includes(body.record.attempt) ? resends : tries).push(
          body.context,
        );
        wake();
      }
      await refuse(route);
    });

    await page.keyboard.type(words);
    await waitList(tries, 1);

    await page.keyboard.press("Escape");
    if (boxKind === "reply") {
      await page.keyboard.press("Escape");
      await expect(page.locator(".lf-margin-preview")).toBeHidden();
    }
    await expect(field).toBeHidden();

    await waitList(tries, tries.length + 1);
    await page.waitForFunction(
      () => !dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );

    await page.evaluate(() => {
      dispatchEvent(new PageTransitionEvent("pagehide"));
    });
    await waitList(resends, 1);

    await routeHandle.dispose();
    await expect
      .poll(() => storedDraftText(page, tries[0]!), {
        message: `the server never took the words of ${tries[0]}`,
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
  const held: Route[] = [];
  const says = new Map<string, Route[]>();
  const waiters = new Set<() => void>();
  const wake = () => {
    for (const notify of [...waiters]) notify();
  };
  const draftRoute = await page.route("**/api/draft", (route) => {
    held.push(route);
    const key = draftSays(route);
    const bucket = says.get(key) ?? [];
    bucket.push(route);
    says.set(key, bucket);
    wake();
  });

  const waitFor = async (checkFn: () => boolean) => {
    if (checkFn()) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters.delete(check);
        reject(new Error("timed out waiting for held draft write"));
      }, SERVED_TIMEOUT_MS);
      const check = () => {
        if (checkFn()) {
          clearTimeout(timer);
          waiters.delete(check);
          resolve();
        }
      };
      waiters.add(check);
      check();
    });
  };

  try {
    await page.keyboard.insertText(" O");
    await waitFor(() => held.length >= 1);
    await page.keyboard.type("r the east.");
    const out = held[0]!;
    const outJson = (await (await out.fetch()).json()) as {
      record: { text: string };
    };
    expect(outJson.record.text).toBe("Fit the south bracket. O");
    await refuse(out);
    await page.evaluate(() => {
      dispatchEvent(new PageTransitionEvent("pagehide"));
    });
    const words = "Fit the south bracket. Or the east.";
    await waitFor(() => (says.get(`resent ${words}`)?.length ?? 0) >= 1);
    for (const route of held.slice(1)) await land(route);
    expect((await draftsOnServer(page))["general"]?.text).toBe(words);
  } finally {
    await draftRoute.dispose();
    await restoreNews();
  }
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
  const writes = await createRouteQueue(page, "**/api/draft");
  await page.keyboard.insertText("ept");
  await writes.waitFor(1, "the write of Kept");
  await writes.dispose();
  const staleDocument = await page.request.get(page.url());
  await land(writes.shift());
  expect(await storedDraftText(page, "general")).toBe("Kept");

  const docHandler = async (route: Route) => {
    if (route.request().resourceType() !== "document") {
      await route.fallback();
      return;
    }
    await route.fulfill({ response: staleDocument });
  };
  await page.route("**/*", docHandler);
  const reads = await createRouteQueue(page, "**/api/drafts");
  await restarting(page, () => page.reload());
  await page.unroute("**/*", docHandler);
  const field = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await expect(field).toHaveJSProperty("value", "Kept");

  await typeOnArrival(page, " words");
  expect(await storedDraftText(page, "general")).toBe("Kept words");
  await reads.dispose();
  for (const route of reads.routes) await route.continue();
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
    const sends = await sendCutShort(page);
    unlinkDrafts(served.pageDir);
    await restarting(page, () => page.reload());
    await refuse(sends[0]!);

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
      const sends = await sendCutShort(page);
      await sends[0]!.fetch();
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
    const writes = await createRouteQueue(page, "**/api/draft");
    await writeField(box, "Held, and waiting");
    await writes.waitFor(1, "the write still waiting");
    unlinkDrafts(served.pageDir);
    await refuse(writes.shift());
    await writes.dispose();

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

  const reads = await createRouteQueue(page, "**/api/drafts");
  const elsewhere = "Another draft moves the version.";
  await writeDraftElsewhere(page, "reply:elsewhere", elsewhere);
  await reads.waitFor(1, "the drafts read");
  const stale = await page.request.get(`${origin}/api/drafts`);
  await writeField(box, "Zero. One.");
  expect(await storedDraftText(page, "general")).toBe("Zero. One.");

  await holdRoutes(page, "**/api/draft", async (heldWrite) => {
    await writeField(box, "Zero. One. Two.");
    await heldWrite;
    await reads.shift().fulfill({ response: stale });
    await reads.dispose();
    await heardDraft(page, "reply:elsewhere", elsewhere);
    await expect(box).toHaveJSProperty("value", "Zero. One. Two.");
  });
  expect(await storedDraftText(page, "general")).toBe("Zero. One. Two.");
});
