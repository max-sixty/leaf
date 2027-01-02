/** Durable user acknowledgement through the rendered Thread surfaces. */
import type { Locator, Page, Route } from "playwright/test";
import type * as AdoptedState from "../../in_page/adopted_state.ts";
import type * as RenderReadState from "../../in_page/render_read_state.ts";
import {
  appendComment,
  openPanelThread,
  openThreads,
  PANEL_THREAD,
  setVisibility,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { PANEL_PAGE } from "../harness/pages.ts";
import { leafPage, type ServedPage } from "../harness/serve.ts";
import { PROBE_POLL_MS } from "../harness/session.ts";
import {
  expectNear,
  expectNews,
  fetchWholeState,
  holdMatching,
  oneFrame,
  openPage,
  panelSettled,
  panelTab,
  panelView,
  readTraffic,
  refuse,
  rendered,
  resized,
  roundTrip,
  sending,
  told,
  waitUntilReady,
} from "../harness/waits.ts";
import {
  consumeBrowserErrors,
  httpErrorConsole,
  takeBrowserErrors,
} from "../harness/watches.ts";
import { expectReported, overlappedWords, scrollInstant } from "./margin/helpers.ts";
import { readEvents } from "./sample-reading-helpers.ts";
import { expectPreviewWords } from "./startup/helpers.ts";

const adoptedState = inPage<typeof AdoptedState>("tests/in_page/adopted_state.js");
const renderReadState = inPage<typeof RenderReadState>(
  "tests/in_page/render_read_state.js",
);

const seatFiller = (name: string) =>
  Array.from(
    { length: 30 },
    (_, n) =>
      `<p id='${name}-${n}'>Filler paragraph ${n}, long enough to take a line.</p>`,
  ).join("");
const TASK_SEAT_PAGE = leafPage(
  "seat",
  `<h1 id='h'>Three jobs</h1>${seatFiller("lead")}<lf-test-plan id='hub' label='Before the frost'>` +
    `<lf-test-task id='jobs' status='active' talk><strong>Which jobs are worth starting?</strong></lf-test-task></lf-test-plan>${seatFiller("tail")}`,
);

const latestReadMessages = async (served: ServedPage) =>
  (await readEvents(served)).at(-1)!["messages"];
const firstUnread = async (page: Page) => {
  await page.keyboard.press("g");
  await page.keyboard.press("u");
};
const threadRow = (page: Page, id: string) =>
  page.locator(`${panelView("threads")} .lf-fp-thread[data-lf-key="${id}"]`);
const createAgentComment = async (
  served: ServedPage,
  env: NodeJS.ProcessEnv,
  text: string,
) =>
  String(
    (
      await served.leafJson(
        ["thread", "create", served.pageDir, "--title", "Agent note", "--text", text],
        { env },
      )
    )["id"],
  );
const postAgentReply = async (
  served: ServedPage,
  env: NodeJS.ProcessEnv,
  parent: string,
  text: string,
) =>
  String(
    (
      await served.leafJson(
        ["thread", "reply", served.pageDir, parent, "--done", "--text", text],
        { env },
      )
    )["id"],
  );
const editAgentMessage = async (
  served: ServedPage,
  env: NodeJS.ProcessEnv,
  messageId: string,
  text: string,
) =>
  (
    (
      await served.leafJson(
        ["thread", "edit", served.pageDir, messageId, "--text", text],
        { env },
      )
    )["records"] as Array<{ id: string }>
  )[0]!.id;

test("opening threads acknowledges the first visible answer", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "An answer already in view.", {
    author: "agent",
  });
  await openPage(page, served.url);

  const reads = await holdMatching(
    page,
    (req) => (req.postDataJSON() as { kind?: string } | null)?.kind === "read",
  );
  let heldRead: Route | undefined;
  try {
    await openPanelThread(page, root);
    heldRead = await reads.next();
    const onTheWire = await readTraffic(page);
    expect(onTheWire.pending).toEqual([]);
    expect(onTheWire.heardBack).toBe(false);
  } finally {
    await heldRead?.continue().catch(() => {});
    await reads.release();
  }
  await roundTrip(page);
  expect(await latestReadMessages(served)).toEqual([{ message: root, version: root }]);
});

test("a browser a script drives marks nothing read or seen", async ({
  page,
  serve,
  watchedBrowser,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "An answer the user hasn't seen.", {
    author: "agent",
  });
  const readAndLeave = async (target: Page) => {
    await openPanelThread(target, root);
    await rendered(target);
    await setVisibility(target, "hidden");
    await roundTrip(target);
    return (await served.readEvents())
      .map((e) => e.kind)
      .filter((k) => k === "read" || k === "seen");
  };

  const unwatchedContext = await watchedBrowser.unwatched.newContext({
    viewport: { width: 1200, height: 900 },
  });
  try {
    const driven = await unwatchedContext.newPage();
    await driven.goto(served.baseUrl);
    await waitUntilReady(driven);
    expect(await readAndLeave(driven)).toEqual([]);
  } finally {
    await unwatchedContext.close();
  }

  await openPage(page, served.baseUrl);
  await expectNews(page, true);
  expect(await readAndLeave(page)).toEqual(["read", "seen"]);
  await expectNews(page, false);
});

test("authored reply and wide table reply are acknowledged once shown", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  await test.step("authored widget reply", async () => {
    const served = await serve(PANEL_PAGE);
    const root = await createAgentComment(
      served,
      isolatedSession.env,
      'Choose the next step.\n\n<lf-group id="read-decision" label="Which way?">\n<h3 id="read-decision-h">Which way?</h3>' +
        '<lf-options id="read-choice"><lf-option id="read-yes">Yes</lf-option><lf-option id="read-no">No</lf-option></lf-options></lf-group>',
    );
    const page = await openPage(await browser.newPage(), served.url);
    const view = await sending(page, "the shown body's read", async () => {
      const opened = await openPanelThread(page, root);
      await expect(opened.locator("#read-choice")).toBeVisible();
      return opened;
    });
    expect(await latestReadMessages(served)).toEqual([
      { message: root, version: root },
    ]);
    await expect(view.locator("#read-choice")).toBeVisible();
  });

  await test.step("wide table reply", async () => {
    const served = await serve(PANEL_PAGE);
    await appendComment(served, "The earlier user thread.");
    const root = await appendComment(
      served,
      `The runs:\n\n${"| run ".repeat(40)}|\n${"| --- ".repeat(40)}|`,
      { author: "agent" },
    );
    const page = await openPage(await browser.newPage(), served.url);
    const view = await sending(page, "wide reply read", () =>
      openPanelThread(page, root),
    );
    expect(
      await view
        .locator(`.lf-msg[data-lf-message="${root}"] table`)
        .evaluate((el) => el.scrollWidth > el.clientWidth),
    ).toBe(true);
    expect(await latestReadMessages(served)).toEqual([
      { message: root, version: root },
    ]);
  });
});

test("automatic read refusal keeps message unread", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await createAgentComment(
    served,
    isolatedSession.env,
    'Choose this answer.\n\n<lf-group id="read-refusal" label="Choose">\n<h3 id="read-refusal-h">Choose</h3>' +
      '<lf-options id="read-refusal-options"><lf-option id="read-refusal-yes">Yes</lf-option></lf-options></lf-group>',
  );
  await openPage(page, served.url);

  let cutLive = false;
  const cutHandler = (route: Route) => (cutLive ? route.continue() : refuse(route));
  await page.route("**/api/state*", cutHandler);
  await page.route("**/api/drafts", cutHandler);
  const held: Route[] = [];
  const holdEvent = (route: Route) => {
    held.push(route);
  };
  await page.route("**/api/event", holdEvent);
  await openPanelThread(page, root);
  await expect.poll(() => held.length).toBe(1);

  const req = held.pop()!;
  const { response, body: answer } = await fetchWholeState<{
    final: boolean;
    state: { taken: number };
  }>(
    req,
    JSON.stringify({
      kind: "read",
      messages: [{ message: "missing", version: "missing" }],
    }),
  );
  expect(response.status()).toBe(400);
  expect(answer.final).toBe(true);
  await req.fulfill({ response });
  await rendered(page);
  expect(await readEvents(served)).toEqual([]);
  expect(await adoptedState.call("taken", page)).toBe(answer.state.taken);
  await consumeBrowserErrors(page, httpErrorConsole(400));

  await page.unroute("**/api/event", holdEvent);
  cutLive = true;
  await sending(page, "read on a new visit", () =>
    page.evaluate(() => {
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new Event("focus"));
    }),
  );
  expect(await latestReadMessages(served)).toEqual([{ message: root, version: root }]);
});

test("offline automatic read waits for reconnect without looping", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "A short answer while offline.", {
    author: "agent",
  });
  await openPage(page, served.url);

  const readPosts: unknown[] = [];
  const failApi = (route: Route) => {
    if (route.request().url().endsWith("/api/event")) {
      const body = route.request().postDataJSON() as { kind?: string } | null;
      if (body?.kind === "read") readPosts.push(body);
    }
    return route.abort("connectionrefused");
  };
  await page.route("**/api/**", failApi);
  // A server that went down ends the news stream the page already holds. Both transitions
  // run in one task so no microtask or frame observes an intermediate hidden state (two
  // `setVisibility` calls cannot replace this).
  await page.evaluate(() => {
    for (const v of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => v,
      });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    }
  });
  try {
    await openPanelThread(page, root);
    await renderReadState.waitFor("unreachable", page, { polling: PROBE_POLL_MS });
    await page.evaluate(
      () =>
        new Promise<void>((r) => {
          let n = 8;
          const step = () => (--n ? requestAnimationFrame(step) : r());
          requestAnimationFrame(step);
        }),
    );
    expect(
      readPosts.length,
      `offline read looped: ${readPosts.length} POSTs`,
    ).toBeLessThanOrEqual(1);
    expect(await readEvents(served)).toEqual([]);
  } finally {
    await page.unroute("**/api/**", failApi);
    takeBrowserErrors(page);
  }

  await renderReadState.waitFor("reached", page, { polling: PROBE_POLL_MS });
  await roundTrip(page);
  await expect(
    page.locator(`${PANEL_THREAD}[data-lf-thread="${root}"] .lf-new`),
  ).toHaveCount(0);
  // The thread draws as read before the server has the reading.
  await expect
    .poll(async () => (await readEvents(served)).at(-1)?.["messages"])
    .toEqual([{ message: root, version: root }]);
  takeBrowserErrors(page);
});

test("modal blocks exposure until user returns to threads", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  await appendComment(served, "The earlier user thread.");
  const root = await appendComment(served, "A short answer behind the dialog.", {
    author: "agent",
  });
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  await openThreads(page);
  await (await panelTab(page, "Threads")).focus();

  await page.evaluate(() => {
    const d = document.createElement("dialog");
    d.className = "authored-modal";
    d.innerHTML = "<button>Inside</button>";
    document.querySelector("main")!.append(d);
    d.showModal();
  });
  const reference = page.locator(".authored-modal");
  await expect(reference).toBeVisible();
  expect(await reference.evaluate((el) => el.matches(":modal"))).toBe(true);

  await page
    .locator(`.lf-fp-thread[data-lf-key="${root}"]`)
    .evaluate((el: HTMLElement) => el.click());
  await expect(
    page.locator(
      `${PANEL_THREAD}[data-lf-thread="${root}"] .lf-msg[data-lf-message="${root}"] .lf-msg-body`,
    ),
  ).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("resize")));
  await rendered(page);
  await roundTrip(page);
  expect(await readEvents(served)).toEqual([]);

  await sending(page, "the read once the modal closes", () =>
    page.keyboard.press("Escape"),
  );
  await expect(reference).toBeHidden();
  expect(await latestReadMessages(served)).toEqual([{ message: root, version: root }]);
});

test("reading a thread moves nothing in it", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(
    served,
    `Review this progress.\n\n${"The complete context matters. ".repeat(250)}`,
    { author: "agent" },
  );
  const second = await postAgentReply(
    served,
    isolatedSession.env,
    root,
    "Update 2.\n\nCompleted steps: 2.",
  );
  await served.postEvent({
    kind: "read",
    messages: [{ message: second, version: second }],
  });
  const third = await postAgentReply(
    served,
    isolatedSession.env,
    root,
    "Update 3.\n\nCompleted steps: 3.",
  );
  await openPage(page, served.url);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const card = await openPanelThread(page, root);
  await rendered(page);

  await card.evaluate((el) => {
    const boxes = new Map<Element, number[]>();
    for (const n of [el, ...el.querySelectorAll("*")]) {
      const b = n.getBoundingClientRect();
      boxes.set(n, [b.x, b.y, b.width, b.height].map(Math.round));
    }
    (window as Window & { __before?: Map<Element, number[]> }).__before = boxes;
  });

  await served.postEvent({
    kind: "read",
    messages: [root, third].map((m) => ({ message: m, version: m })),
  });
  await told(page);
  await rendered(page);
  const moved = await card.evaluate((el) => {
    const before = (window as Window & { __before?: Map<Element, number[]> }).__before!;
    const diffs: string[] = [];
    for (const [n, box] of before) {
      if (!n.isConnected || !el.contains(n) || n.matches(".lf-msg-meta")) continue;
      const b = n.getBoundingClientRect();
      const now = [b.x, b.y, b.width, b.height].map(Math.round);
      if (now.some((v, i) => v !== box[i]))
        diffs.push(`${n.tagName}.${n.className} ${box} -> ${now}`);
    }
    return diffs;
  });
  expect(moved).toEqual([]);
});

test("a card its placement brings into view is read", async ({ browser, serve }) => {
  const served = await serve.authored("thread-choice-hints");
  const context = await browser.newContext({
    viewport: { width: 1200, height: 900 },
    reducedMotion: "reduce",
  });
  await context.clock.setFixedTime(Date.now());
  const page = await openPage(await context.newPage(), served.url);
  await scrollInstant(page, 252);
  await rendered(page);
  await expectNews(page, true);
  await page.keyboard.press("t");
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  await expectNews(page, false);
});

test("first unread opens the exact message and exposure acknowledges it", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await appendComment(served, "The earlier user thread.");
  const root = await appendComment(served, "An answer for the user.", {
    author: "agent",
  });
  await openPage(page, served.url);

  const mark = page.locator(".lf-fp-icon");
  await expect(mark).toHaveAttribute("aria-label", /^Threads · 1 unread thread · /);
  await expect(mark.locator(".lf-fp-news-dot")).toBeVisible();
  const threadControlWidth = (await mark.boundingBox())!.width;

  await mark.click();
  await panelSettled(page, true, "threads");
  await expect(
    page
      .locator(".lf-fp-controls .lf-fp-filters button", { hasText: "Threads" })
      .locator(".lf-fp-count"),
  ).toHaveText("2");
  const row = threadRow(page, root);
  await expect(row).toHaveAttribute("data-lf-unread", "");
  await sending(page, "first unread acknowledgement", () => row.click());

  const card = page.locator(`${PANEL_THREAD}[data-lf-thread="${root}"]`);
  await expect(card).toBeVisible();
  await expect(card.locator(`.lf-msg[data-lf-message="${root}"]`)).not.toHaveClass(
    /(^|\s)lf-unread(\s|$)/,
  );
  expect(await latestReadMessages(served)).toEqual([{ message: root, version: root }]);

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await expect(mark).toHaveAttribute("aria-label", /^Threads · (?!\d)/);
  await expect(mark.locator(".lf-fp-news-dot")).toBeHidden();
  expectNear((await mark.boundingBox())!.width, threadControlWidth, 1);
  await page.reload();
  await expectNews(page, false);
});

test("with no question waiting, the bar offers a finger each unread reply in turn", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Replies",
      "<h1>Replies</h1><p id='one'>One.</p><p id='two'>Two.</p><p id='three'>Three.</p>",
    ),
  );
  const replies: string[] = [];
  // The oldest is in a thread since resolved, which is no news.
  for (const element of ["three", "two", "one"]) {
    const parent = await appendComment(served, `About ${element}?`, {
      anchor: { element },
    });
    const reply = await appendComment(served, `On ${element}.`, {
      kind: "reply",
      author: "agent",
      parent,
    });
    if (element === "three")
      await served.appendEvent({ kind: "resolve", author: "agent", thread: parent });
    else replies.push(reply);
  }
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await openPage(await context.newPage(), served.url);
  const press = page.locator(".lf-fp-field .lf-compose-press");
  for (const reply of replies) {
    await expect(press).toHaveText("Next unread");
    await sending(page, "reading the reply", () => press.tap());
    await expect(
      page.locator(`${PANEL_THREAD} .lf-msg[data-lf-message="${reply}"]`),
    ).toBeVisible();
    await page.locator(".lf-fp-close").tap();
    await panelSettled(page, false);
  }
  await expect(press).toHaveCount(0);
});

test("progress is never unread and reading its answer reads only it", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await appendComment(served, "An earlier conversation.");
  const root = await appendComment(served, "Check the schedule.");
  const progress = (
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Claude",
      parent: root,
      responds: root,
      progress: true,
      revision: 1,
      text: "Checking mounts.",
    })
  ).id;
  await openPage(page, served.url);
  await openThreads(page);
  const row = threadRow(page, root);
  await expect(row).toBeVisible();
  await expect(row).not.toHaveAttribute("data-lf-unread", "");
  await expectNews(page, false);

  const answer = (
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Claude",
      parent: root,
      responds: root,
      revision: 1,
      text: "Both mounts fit.",
    })
  ).id;
  await told(page);
  await expect(row).toHaveAttribute("data-lf-unread", "");

  await page.reload();
  await waitUntilReady(page);
  const card = await openPanelThread(page, root);
  await expect(card.locator(`.lf-msg[data-lf-event="${answer}"]`)).toBeVisible();
  await expect(card.locator(`.lf-msg[data-lf-event="${progress}"]`)).toBeHidden();
  await expect(card.locator(".lf-thread-working")).toHaveCount(0);
  await expectNews(page, false);
  await roundTrip(page);
  expect(await latestReadMessages(served)).toEqual([
    { message: answer, version: answer },
  ]);
  await page.reload();
  await waitUntilReady(page);
  await expectNews(page, false);
});

test("oversized message needs contiguous traversal", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(
    served,
    Array.from(
      { length: 36 },
      (_, n) => `Paragraph ${n}. ${"Complete content matters. ".repeat(20)}`,
    ).join("\n\n"),
    { author: "agent" },
  );
  await openPage(page, served.url);
  await firstUnread(page);
  const view = page.locator(PANEL_THREAD);
  await panelSettled(page, true, "thread");
  expect(
    (await view
      .locator(`.lf-msg[data-lf-message="${root}"] .lf-msg-body`)
      .boundingBox())!.height,
  ).toBeGreaterThan((await view.boundingBox())!.height);

  await view.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await rendered(page);
  await roundTrip(page);
  expect(await readEvents(served)).toEqual([]);

  await view.evaluate((el) => {
    el.scrollTop = 0;
  });
  await view.hover();
  const listHeight = await view.evaluate((el) => el.clientHeight);
  let reachedEnd = false;
  for (let i = 0; i < 100; i += 1) {
    if (
      await view.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1)
    ) {
      reachedEnd = true;
      break;
    }
    await page.mouse.wheel(0, listHeight / 4);
    await oneFrame(page);
  }
  expect(reachedEnd, "mouse wheel did not traverse the complete answer").toBe(true);
  await expectNews(page, false);
  expect(await latestReadMessages(served)).toEqual([{ message: root, version: root }]);
});

for (const begun of ["at its start", "half way"])
  test(
    `Next unread shows a long answer read ${begun} on from there, then the answer after it`,
    { tag: begun === "half way" ? "@webkit" : [] },
    async ({ page, serve }) => {
      const served = await serve(PANEL_PAGE);
      const root = await appendComment(served, "What changed?");
      const answers: string[] = [];
      for (const n of [1, 2]) {
        answers.push(
          (
            await served.appendEvent({
              kind: "reply",
              author: "agent",
              agent: "Claude",
              parent: root,
              revision: 1,
              text: Array.from(
                { length: 8 },
                (_, at) => `Answer ${n}.${at}. ${"The plot changed. ".repeat(20)}`,
              ).join("\n\n"),
            })
          ).id,
        );
      }
      await openPage(page, served.url);
      await openPanelThread(page, root);
      const view = page.locator(PANEL_THREAD);
      const top = () => view.evaluate((el) => el.scrollTop);
      await rendered(page);
      if (begun === "half way") {
        await view.evaluate((el) => {
          el.scrollTop += el.clientHeight / 2;
        });
        await rendered(page);
      }
      // A message counts as read only once shown whole, without a gap, so the presses
      // alone reading both leave no line out.
      const press = page.locator(".lf-fp-head .lf-next-unread");
      const unread = view.locator(".lf-msg-new");
      await expect(unread).toHaveCount(2);
      let presses = 0;
      for (; (await unread.count()) > 0; presses += 1) {
        expect(presses).toBeLessThan(20);
        const before = await top();
        await press.click();
        await expect.poll(top).toBeGreaterThan(before);
        await rendered(page);
      }
      expect(presses).toBeGreaterThan(2);
      await roundTrip(page);
      expect(
        (await readEvents(served)).flatMap((event) =>
          event.messages.map(({ message }) => message),
        ),
      ).toEqual(answers);
    },
  );

for (const [size, paragraphs] of [
  ["fits the panel", 4],
  ["is longer than the panel", 9],
] as const)
  test(
    `Next unread shows from its head an answer whose top was in sight and that ${size}`,
    { tag: paragraphs === 9 ? "@webkit" : [] },
    async ({ page, serve }) => {
      const served = await serve(PANEL_PAGE);
      const root = await appendComment(served, "What changed?");
      const ids: string[] = [];
      for (const [n, length] of [2, paragraphs, 9].entries()) {
        ids.push(
          (
            await served.appendEvent({
              kind: "reply",
              author: "agent",
              agent: "Claude",
              parent: root,
              revision: 1,
              text: Array.from(
                { length },
                (_, at) => `Answer ${n}.${at}. ${"The plot changed. ".repeat(12)}`,
              ).join("\n\n"),
            })
          ).id,
        );
      }
      const [, peeking] = ids;
      await openPage(page, served.url);
      await openPanelThread(page, root);
      const view = page.locator(PANEL_THREAD);
      const answer = view.locator(`.lf-msg[data-lf-message="${peeking}"]`);
      await rendered(page);
      const place = async () => {
        const room = (await view.boundingBox())!;
        const box = (await answer.boundingBox())!;
        return {
          head: box.y - room.y,
          foot: room.y + room.height - box.y - box.height,
          room: room.height,
        };
      };
      const before = await place();
      expect(before.head).toBeLessThan(before.room - 48);
      expect(before.foot).toBeLessThan(0);
      await page.locator(".lf-fp-head .lf-next-unread").click();
      await expect(answer).toBeFocused();
      await rendered(page);
      const after = await place();
      expect(after.head).toBeGreaterThanOrEqual(0);
      if (paragraphs === 4) expect(after.foot).toBeGreaterThanOrEqual(0);
    },
  );

test("edited replies reopen only their new version and stay in unread order", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  await test.step("unread routes never skip an edited reply above an older version", async () => {
    const served = await serve(PANEL_PAGE);
    const other = await appendComment(served, "An earlier question.");
    const root = await appendComment(served, "What changed?");
    const first = await postAgentReply(served, isolatedSession.env, root, "Plot.");
    await postAgentReply(
      served,
      isolatedSession.env,
      root,
      "The caption changed. ".repeat(200),
    );
    await postAgentReply(served, isolatedSession.env, other, "A later answer.");
    await editAgentMessage(
      served,
      isolatedSession.env,
      first,
      "The plot changed. ".repeat(600),
    );

    const page = await openPage(await browser.newPage(), served.url);
    await openPanelThread(page, root);
    const reply = page.locator(`.lf-msg[data-lf-message="${first}"]`);
    await expect(reply.locator(".lf-msg-new")).toBeInViewport({ ratio: 1 });
    await page.locator(".lf-fp-head .lf-next-unread").click();
    await expect(reply).toBeFocused();
    await page.locator(".lf-fp-close").click();
    await panelSettled(page, false);
    await firstUnread(page);
    await expect(reply).toBeFocused();
    await expect(page.locator(".lf-msg-new")).toHaveCount(2);
  });

  await test.step("edit reopens only its new content version", async () => {
    const served = await serve(PANEL_PAGE);
    const user = await appendComment(served, "The earlier user thread.");
    const root = await createAgentComment(
      served,
      isolatedSession.env,
      "Original answer.",
    );
    const page = await openPage(await browser.newPage(), served.url);
    await firstUnread(page);
    await expectNews(page, false);
    await openPanelThread(page, user);
    await page.locator(".lf-fp-close").click();
    await panelSettled(page, false);

    const editId = await editAgentMessage(
      served,
      isolatedSession.env,
      root,
      "Revised answer.",
    );
    await told(page);
    await expectNews(page, true);
    await sending(page, "edited answer read", () => firstUnread(page));
    await expectNews(page, false);
    expect(await latestReadMessages(served)).toEqual([
      { message: root, version: editId },
    ]);
  });
});

test("an acknowledgement neither waits for nor holds up a gesture", async ({
  browserName,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await appendComment(served, "The earlier user thread.");
  const root = await appendComment(served, "Read this answer.", { author: "agent" });
  await openPage(page, served.url);

  const held: Route[] = [];
  const holdEvent = (route: Route) => {
    held.push(route);
  };
  await page.route("**/api/event", holdEvent);
  await firstUnread(page);
  await expect.poll(() => held.length).toBe(1);

  const message = page.locator(
    `${PANEL_THREAD}[data-lf-thread="${root}"] .lf-msg[data-lf-message="${root}"]`,
  );
  await expect(message).not.toHaveClass(/(^|\s)lf-unread(\s|$)/);
  await expect(message.locator(".lf-msg-sending")).toHaveCount(0);
  expect((await readTraffic(page)).pending).toEqual([]);
  expect(await renderReadState.call("unresolved", page)).toBe(0);

  await page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click();
  await expect.poll(() => held.length).toBe(2);
  expect(
    held.map((r) => (r.request().postDataJSON() as { kind: string }).kind),
  ).toEqual(["read", "resolve"]);

  await held[0]!.fulfill({
    status: 400,
    json: { ok: false, final: true, error: "refused before append" },
  });
  await page.unroute("**/api/event", holdEvent);
  await held[1]!.abort();
  await roundTrip(page);
  await told(page);
  await expectNews(page, false);
  expect(await readEvents(served)).toEqual([]);
  expect(
    (await served.readEvents())
      .filter((e) => e["author"] === "user")
      .map((e) => e.kind),
  ).toEqual(["comment", "resolve"]);
  expect((await page.locator(".lf-fp-peek").allTextContents()).join(" ")).not.toContain(
    " not saved",
  );

  if (browserName !== "firefox") {
    await expectReported(
      page,
      {
        code: "console-error",
        values: {
          text: expect.stringContaining(
            "Failed to load resource: the server responded with a status of 400",
          ),
        },
      },
      {
        code: "console-error",
        values: {
          text: expect.stringContaining("Failed to load resource: net::ERR_FAILED"),
        },
      },
    );
  }
});

for (const end of [
  "opened",
  "walked",
  "onto",
  "pressed",
  "replied",
  "tabbed",
] as const) {
  test(`replies held in a page seat show when the user turns to them (${end})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(TASK_SEAT_PAGE);
    const root = await appendComment(served, "Which of these can wait until spring?", {
      anchor: { element: "jobs" },
    });
    await openPage(page, served.url);

    const thread = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
    await thread.evaluate((el) =>
      document.scrollingElement!.scrollBy({
        top: el.getBoundingClientRect().top - innerHeight / 3,
        behavior: "instant",
      }),
    );
    if (end === "onto") {
      await page.keyboard.press("Shift");
      await thread.focus();
      await rendered(page);
    }
    const height = await thread.evaluate((n) => n.getBoundingClientRect().height);
    const replies: string[] = [];
    for (const n of [1, 2]) {
      replies.push(
        (
          await served.appendEvent({
            kind: "reply",
            author: "agent",
            agent: "Codex",
            parent: root,
            revision: 1,
            text: `Answer ${n}: the gutters can wait, the roof cannot.`,
          })
        ).id,
      );
      await told(page);
    }
    const news = thread
      .locator(":scope > .lf-thread-view > .lf-thread-content")
      .getByRole("button", { name: "2 new", exact: true });
    if (end === "onto") {
      await expect(thread.locator(".lf-msg")).toHaveCount(3);
      await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
      return;
    }
    await expect(news).toBeVisible();
    await expectPreviewWords(news, "2 new replies");
    await expect(thread.locator(".lf-msg")).toHaveCount(1);
    expectNear(
      await thread.evaluate((n) => n.getBoundingClientRect().height),
      height,
      0.5,
    );
    expect(await overlappedWords(page)).toEqual([]);

    const holdAnchor = async (anchor: Locator, act: () => Promise<void>) => {
      const stood = (await anchor.boundingBox())!.y;
      await act();
      await expect(thread.locator(".lf-msg")).toHaveCount(3);
      expectNear((await anchor.boundingBox())!.y, stood, 1);
    };
    if (end === "opened") {
      await news.click();
    } else if (end === "walked") {
      await holdAnchor(thread, async () => {
        await page.keyboard.press("t");
        await expect(thread).toBeFocused();
      });
    } else if (end === "pressed") {
      const words = thread.locator(".lf-msg .lf-msg-body").first();
      await holdAnchor(words, () => words.click());
    } else if (end === "replied") {
      const box = thread.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text",
      );
      await holdAnchor(box, () => box.click());
      await writeField(box, "Then the roof first.");
      await sending(page, "the user's reply", () => page.keyboard.press("Enter"));
    } else if (end === "tabbed") {
      await page.locator("#jobs .lf-test-comment").focus();
      const row = thread.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply",
      );
      await holdAnchor(row, () => page.keyboard.press("Shift+Tab"));
    }

    const shown = thread.locator(".lf-msg");
    await expect(shown).toHaveCount(end === "replied" ? 4 : 3);
    await expect(news).toHaveCount(0);
    const events = await shown.evaluateAll((turns) =>
      turns.map((t) => (t as HTMLElement).dataset["lfEvent"]),
    );
    expect(events.slice(0, 3)).toEqual([root, ...replies]);
    if (end === "replied")
      await expect(shown.last()).toContainText("Then the roof first.");
  });
}
