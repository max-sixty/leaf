/** Real-browser smokes for shared drafts across tabs/devices: DOM focus/caret/IME
 *  preservation, Threads notice & margin placement, OS focus via CDP, textarea auto-grow,
 *  and Firefox pagehide keepalive route ordering. Pure CAS, conflict-join, refusal, and
 *  replaced-store protocol tests live in `tests/runtime/shared-drafts.test.mjs`. */
import fs from "node:fs";
import path from "node:path";
import {
  type BrowserContext,
  chromium,
  type Locator,
  type Page,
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
  storedDraft,
  storedDraftText,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { JOURNEY_V1 } from "../../harness/pages.ts";
import {
  LONG_PAGE,
  type SeedEvent,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  compose,
  holdMatching,
  loseSignal,
  openPage,
  panelSettled,
  pressDraftControl,
  readTraffic,
  refuse,
  resized,
  roundTrip,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  takeBrowserErrors,
  withLaunchedWatchedBrowser,
} from "../../harness/watches.ts";
import { expectPreviewWords } from "../startup/helpers.ts";
import { SEATED_QUESTION_PAGE } from "../threads/support.ts";
import {
  BOX,
  cancelDraft,
  chooseCommentTarget,
  heardDraft,
  heardDraftSettled,
  readCaret,
  restarting,
  seatedReply,
  setCaret,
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
  await served.appendEvent({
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

  await page.keyboard.type("e");
  await sawKe.promise;
  await page.keyboard.type("pt");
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

// Marks what a page asks for as it goes, which the page that replaces it doesn't.
const MARK_LEAVING = `(() => {
  const send = window.fetch.bind(window);
  addEventListener("beforeunload", () => {
    window.fetch = (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("X-Leaving", "1");
      return send(input, { ...init, headers });
    };
  }, true);
})()`;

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
    .map((line) => JSON.parse(line) as SeedEvent & { readonly revision?: number });
  const served = await serve(v1);
  const admitUpTo = async (version: number) => {
    while (
      pending.length > 0 &&
      (pending[0]!.revision === undefined || pending[0]!.revision <= version)
    ) {
      await served.appendEvent(pending.shift()!);
    }
  };
  await admitUpTo(1);
  await served.publish(2, v2, "Earlier draft");
  await admitUpTo(2);
  await served.publish(3, v3, "Draft as authored");
  await admitUpTo(3);
  expect(pending).toEqual([]);
  const allEvents = await served.readEvents();
  await served.appendEvent({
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
      const said = await appendComment(served, "Fit the north bracket.", {
        id: "said",
      });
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

test("a question reply and a general comment each append one event across tabs", async ({
  context,
  serve,
}) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = await served.appendEvent({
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

// A phone and a laptop, either of which may have written the words first.
for (const writer of ["the device that sent it", "the device that corrects it"])
  test(
    `a correction stands in for an unsent comment first written on ${writer}`,
    { tag: ["@firefox", "@webkit"] },
    async ({ browser, serve }) => {
      const served = await serve(LONG_PAGE);
      const phone = { viewport: { width: 393, height: 760 }, hasTouch: true };
      await withContext(browser, (laptop) =>
        withContext(
          browser,
          async (hand) => {
            const write = async (context: BrowserContext) => {
              const page = await openPage(await context.newPage(), served.url);
              await writeField(await pageComment(page), "Send this");
              expect(await storedDraftText(page, "general")).toBe("Send this");
              return page;
            };
            const read = async (context: BrowserContext) => {
              const page = await openPage(await context.newPage(), served.url);
              await expect(await pageComment(page)).toHaveJSProperty(
                "value",
                "Send this",
              );
              return page;
            };
            const first = writer.endsWith("sent it");
            const wrote = await write(first ? hand : laptop);
            const other = await read(first ? laptop : hand);
            const [sender, corrector] = first ? [wrote, other] : [other, wrote];

            await loseSignal(sender, "/api/event");
            await sender.keyboard.press("ControlOrMeta+Enter");
            await expect(await pageComment(sender)).toHaveJSProperty("value", "");
            await sender.close();
            takeBrowserErrors(sender);

            await writeField(await pageComment(corrector), "Use this instead");
            await corrector.keyboard.press("ControlOrMeta+Enter");
            await roundTrip(corrector);

            const reopened = await openPage(await hand.newPage(), served.url);
            await reopened.waitForFunction(
              () => !Object.keys(localStorage).some((key) => key.includes("lf-unsent")),
            );
            const said = (await served.readEvents())
              .filter((event) => event.kind === "comment")
              .map((event) => event["text"]);
            expect(said).toEqual(["Use this instead"]);
          },
          phone,
        ),
      );
    },
  );

test(
  "two comments sent from one box both go once the page opens again",
  { tag: ["@firefox", "@webkit"] },
  async ({ context, serve }) => {
    const served = await serve(LONG_PAGE);
    const page = await openPage(await context.newPage(), served.url);
    await writeField(await pageComment(page), "The first");
    await storedDraftText(page, "general");
    await loseSignal(page, "/api/event");
    await page.keyboard.press("ControlOrMeta+Enter");
    await writeField(await pageComment(page), "The second");
    await storedDraftText(page, "general");
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.close();
    takeBrowserErrors(page);

    await openPage(await context.newPage(), served.url);
    await expect
      .poll(async () =>
        (await served.readEvents())
          .filter((event) => event.kind === "comment")
          .map((event) => event["text"]),
      )
      .toEqual(["The first", "The second"]);
  },
);

for (const replaced of [false, true])
  test(
    `a send a reload cut short goes, and the words typed on arrival stay a draft of their own${
      replaced ? ", in a new store" : ""
    }`,
    { tag: "@firefox" },
    async ({ browserName, page, serve }) => {
      test.skip(
        browserName !== "firefox",
        "Firefox's routes hold the pagehide keepalive resend, which Chromium's don't see",
      );
      const served = await serve(LONG_PAGE);
      await page.addInitScript(MARK_LEAVING);
      await openPage(page, served.url);
      let cutSend: Route | null = null;
      const hold = await reloadWhileWriting(page, async () => {
        cutSend = await sendCutShort(page);
      });
      await waitForWrite(hold, "resent Kept");
      await refuse(cutSend!);
      if (replaced) unlinkDrafts(served.pageDir);
      const said = async () =>
        (await served.readEvents())
          .filter((event) => event.kind === "comment")
          .map((event) => event["text"]);
      // The page sends the words once the store has said that they still stand, and each
      // write waits for the one before it. An ended draft's says no words.
      const landed = new Set<Route>();
      const landOwn = async () => {
        for (const write of [...writesOf(hold, "Kept"), ...writesOf(hold, "")])
          if (!landed.has(write)) {
            landed.add(write);
            await land(write);
          }
      };
      await expect
        .poll(async () => {
          await landOwn();
          return said();
        })
        .toEqual(["Kept"]);
      await page.keyboard.press("c");
      const field = await typeOnArrival(page, "More words");

      await refuse(writesOf(hold, "Ke")[0]!);
      for (const write of writesOf(hold, "resent Kept")) await land(write);
      expect((await draftsOnServer(page))["general"]?.text).not.toBe("Kept");
      await expect
        .poll(async () => {
          await landOwn();
          return writesOf(hold, "More words").length;
        })
        .toBeGreaterThan(0);
      const typedWrite = writesOf(hold, "More words")[0]!;
      await hold.dispose();
      await land(typedWrite);
      for (const route of hold.reads.splice(0)) await route.continue();
      expect(await storedDraftText(page, "general")).toBe("More words");
      await expect(field).toHaveJSProperty("value", "More words");
      expect(await said()).toEqual(["Kept"]);
    },
  );

test(
  "words typed on a reload stand however late the page it left writes",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    test.skip(
      browserName !== "firefox",
      "Firefox's routes hold the pagehide keepalive resend, which Chromium's don't see",
    );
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

  await second.evaluate(() => {
    document.hasFocus = () => false;
  });
  await pressDraftControl(first, "save", "draft-ops");
  await roundTrip(first);
  await expect(secondDraft.locator("leaf-text")).toHaveCount(0);
  await expect(secondDraft.locator(".lf-draft-body")).toHaveText(edited);
  expect(await storedDraft(second, "widget:edit:draft-ops")).toBeNull();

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
