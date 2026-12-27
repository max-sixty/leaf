/** Shared drafts across reloads, late pagehide resends, concurrent sends, and tabs. */
import type { Locator, Page, Route } from "playwright/test";
import {
  openPanelThread,
  pageComment,
  panelField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { JOURNEY_V1 } from "../../harness/pages.ts";
import { LONG_PAGE, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import {
  compose,
  holdMatching,
  openPage,
  panelSettled,
  pressDraftControl,
  readTraffic,
  refuse,
  roundTrip,
  told,
} from "../../harness/waits.ts";
import {
  cancelDraft,
  composeWith,
  cutOff,
  draftsOnServer,
  heardDraft,
  restarting,
  seatedReply,
  storedDraft,
  storedDraftText,
  unlinkDrafts,
  untilDraftSettled,
} from "../../browser/drafts/helpers.ts";
import { SEATED_QUESTION_PAGE } from "../../browser/threads/support.ts";

test.use({ watchShifts: false });

const SEAT_THREAD = "seat-thread";
const SEAT_DRAFT = `reply:${SEAT_THREAD}`;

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

/** What a held write of the page comment's draft says: its words, marked as a page's
 *  resend where the page made it as it went. */
function says(route: Route): string {
  const body = route.request().postDataJSON() as {
    readonly record: { readonly text?: string };
  };
  const words = body.record.text ?? "";
  return route.request().headers()["x-leaving"] ? `resent ${words}` : words;
}

async function land(route: Route): Promise<void> {
  await route.fulfill({ response: await route.fetch() });
}

interface MarkedReloadHold {
  readonly says: Map<string, Route[]>;
  readonly reads: Route[];
  waitFor(label: string, count?: number): Promise<Route>;
  releaseDrafts(): Promise<void>;
  releaseDraftReads(): Promise<void>;
  cleanup(): Promise<void>;
}

/** Type "Kept" after the "K" the page comment's box holds, and reload while the write
 *  of "Ke" is out, recording held draft writes by label (`resent ...` on pagehide). */
async function reloadWhileWriting(
  page: Page,
  beforeReload: () => Promise<void> = async () => {},
): Promise<MarkedReloadHold> {
  await writeField(await pageComment(page), "K");
  expect(await storedDraftText(page, "general")).toBe("K");

  const byLabel = new Map<string, Route[]>();
  const waiters = new Map<string, Array<(route: Route) => void>>();
  const reads: Route[] = [];

  await page.evaluate(MARK_LEAVING);
  await page.addInitScript(MARK_LEAVING);

  const draftRoute = await page.route("**/api/draft", (route) => {
    const label = says(route);
    const list = byLabel.get(label) ?? [];
    list.push(route);
    byLabel.set(label, list);
    const wake = waiters.get(label)?.shift();
    if (wake) wake(route);
  });
  const draftsRoute = await page.route("**/api/drafts", (route) => {
    reads.push(route);
  });

  const waitFor = (label: string, count = 1): Promise<Route> => {
    const existing = byLabel.get(label);
    if (existing && existing.length >= count) return Promise.resolve(existing[count - 1]!);
    return new Promise<Route>((resolve) => {
      const check = (route: Route) => {
        if ((byLabel.get(label)?.length ?? 0) >= count) resolve(route);
        else {
          const queue = waiters.get(label) ?? [];
          queue.push(check);
          waiters.set(label, queue);
        }
      };
      const queue = waiters.get(label) ?? [];
      queue.push(check);
      waiters.set(label, queue);
    });
  };

  await page.keyboard.type("ept");
  await waitFor("Ke");
  await beforeReload();
  await restarting(page, () => page.reload());

  let draftsDisposed = false;
  let readsDisposed = false;
  return {
    says: byLabel,
    reads,
    waitFor,
    async releaseDrafts() {
      if (!draftsDisposed && !page.isClosed()) {
        draftsDisposed = true;
        await draftRoute.dispose().catch(() => {});
      }
    },
    async releaseDraftReads() {
      if (!readsDisposed && !page.isClosed()) {
        readsDisposed = true;
        await draftsRoute.dispose().catch(() => {});
      }
    },
    async cleanup() {
      if (!draftsDisposed && !page.isClosed()) {
        draftsDisposed = true;
        await draftRoute.dispose().catch(() => {});
      }
      if (!readsDisposed && !page.isClosed()) {
        readsDisposed = true;
        await draftsRoute.dispose().catch(() => {});
      }
      for (const list of byLabel.values()) {
        for (const route of list) await route.continue().catch(() => {});
      }
      for (const route of reads.splice(0)) await route.continue().catch(() => {});
    },
  };
}

/** Send the page comment's words, holding the send until the test refuses it as the
 *  reload that follows cuts it short; returns the held send. */
async function sendCutShort(page: Page): Promise<Route> {
  const sends = await holdMatching(page, () => true);
  await page.locator(".lf-fp-send").click();
  const route = await sends.next();
  await sends.release();
  return route;
}

/** Add `words` at the caret of the page comment's box, where the user stands as they
 *  arrive, as one input, so the reload writes them in one generation. */
async function typeOnArrival(page: Page, words: string): Promise<Locator> {
  const field = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await expect(field).toBeFocused();
  await page.keyboard.insertText(words);
  return field;
}

test("words typed on a reload stand over the send it cut short", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(
    browserName !== "firefox",
    "Firefox's routes hold the pagehide keepalive resend, which Chromium's don't see",
  );
  // A reload that cuts short a send still out starts from the words it was sending,
  // which the page it replaced resends as it goes. Each reload after counts that resend
  // as its own write until the server takes one of its own, so the words typed after a
  // second reload stand over the resend landing after them.
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  let cutSend: Route | null = null;
  const hold = await reloadWhileWriting(page, async () => {
    cutSend = await sendCutShort(page);
  });
  try {
    await hold.waitFor("resent Kept");
    await refuse(cutSend!);
    const keptBefore = hold.says.get("Kept")?.length ?? 0;
    await restarting(page, () => page.reload());
    // The second reload starts writing the kept words on arrival; abort that write
    // explicitly instead of waiting out `ANSWER_TIMEOUT_MS` (120 s) so the server still
    // holds none of the reload's own writes when the user types on.
    const reloadWrite = await hold.waitFor("Kept", keptBefore + 1);
    await refuse(reloadWrite);
    // The send took the user out of the box; `c` puts them back in it.
    await page.keyboard.press("c");
    const field = await typeOnArrival(page, " words");
    const secondWrite = await hold.waitFor("Kept words");

    await refuse(hold.says.get("Ke")![0]!);
    for (const resend of hold.says.get("resent Kept") ?? []) await land(resend);
    expect((await draftsOnServer(page))["general"]?.text).toBe("Kept");
    await hold.releaseDrafts();
    await hold.releaseDraftReads();
    await land(secondWrite);
    for (const route of hold.reads.splice(0)) await route.continue();
    expect(await storedDraftText(page, "general")).toBe("Kept words");
    await expect(field).toHaveJSProperty("value", "Kept words");
  } finally {
    await hold.cleanup();
  }
});

test("words typed on a reload stand over a resend landing after a rewrite", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(
    browserName !== "firefox",
    "Firefox's routes hold the pagehide keepalive resend, which Chromium's don't see",
  );
  // A reload goes on counting the writes of the page it replaced as its own after the
  // server takes a generation those writes can still land over, as when the page's
  // drafts store is replaced and the reload writes the words it carries into the new one.
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  let cutSend: Route | null = null;
  const hold = await reloadWhileWriting(page, async () => {
    cutSend = await sendCutShort(page);
  });
  try {
    await hold.waitFor("resent Kept");
    await refuse(cutSend!);
    unlinkDrafts(served.pageDir);
    await hold.releaseDraftReads();
    for (const route of hold.reads.splice(0)) await route.continue();
    const restoredWrite = await hold.waitFor("Kept");
    await land(restoredWrite);
    // The send took the user out of the box; `c` puts them back in it.
    await page.keyboard.press("c");
    const field = await typeOnArrival(page, " words");
    const typedWrite = await hold.waitFor("Kept words");

    await refuse(hold.says.get("Ke")![0]!);
    for (const resend of hold.says.get("resent Kept") ?? []) await land(resend);
    expect((await draftsOnServer(page))["general"]?.text).toBe("Kept");
    await hold.releaseDrafts();
    await land(typedWrite);
    expect(await storedDraftText(page, "general")).toBe("Kept words");
    await expect(field).toHaveJSProperty("value", "Kept words");
  } finally {
    await hold.cleanup();
  }
});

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
  await expect
    .poll(async () => (await readTraffic(first)).sends, {
      message: "sent the first answer to the server",
    })
    .toBe(1);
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

test("words typed on a reload stand however late the page it left writes", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(
    browserName !== "firefox",
    "Firefox's routes hold the pagehide keepalive resend, which Chromium's don't see",
  );
  // The writes the page a reload replaced sent count as the reload's own past the
  // server's first answer to the reload. Order every write explicitly: the write that
  // was out lands, the reload's first write goes over it, and the resend lands before
  // the reload's write of the words typed on arrival.
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const hold = await reloadWhileWriting(page);
  try {
    await hold.waitFor("resent Kept");
    await hold.waitFor("Kept");
    const field = await typeOnArrival(page, " words");

    await land(hold.says.get("Ke")![0]!);
    for (const first of hold.says.get("Kept") ?? []) await land(first);
    const typedWrite = await hold.waitFor("Kept words");
    for (const resend of hold.says.get("resent Kept") ?? []) await land(resend);
    expect((await draftsOnServer(page))["general"]?.text).toBe("Kept");
    await hold.releaseDrafts();
    await hold.releaseDraftReads();
    await land(typedWrite);
    for (const route of hold.reads.splice(0)) await route.continue();
    expect(await storedDraftText(page, "general")).toBe("Kept words");
    await expect(field).toHaveJSProperty("value", "Kept words");
  } finally {
    await hold.cleanup();
  }
});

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
    await first.locator(general).evaluate((ta) => (ta as HTMLTextAreaElement).selectionStart),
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
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    anchor: { element: "jobs" },
    text: "Which job should come first?",
  }).id;
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  const replySel = seatedReply(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
  const firstSay = first.locator(replySel);
  const secondSay = second.locator(replySel);
  const raw = "  Retry this exact answer.  ";
  await writeField(firstSay.locator("leaf-text"), raw);
  await expect(secondSay.locator("leaf-text")).toHaveJSProperty("value", raw);

  const held = await holdMatching(first, () => true);
  try {
    await firstSay.getByRole("button", { name: "Send", exact: true }).click();
    const firstRoute = await held.next();
    await secondSay.getByRole("button", { name: "Send", exact: true }).click();
    await roundTrip(second);

    await refuse(firstRoute);
    await held.release();
    await roundTrip(first);
  } finally {
    await held.release();
  }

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
