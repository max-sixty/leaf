/** How an agent's replies draw in a thread: an answer taking the working message's
 *  place, the working message while the agent works, what an answer's head says it
 *  leaves, and the widgets its markup carries. */
import { devices, type Locator, type Page } from "playwright/test";
import type { ServedEvent, ServedState } from "../../../../browser/types/contract.ts";
import type { ReplyOptions } from "../../../../server/agents/thread-types.ts";
import type * as ThreadsAgentReplies from "../../../in_page/threads_agent_replies.ts";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  openPanelThread,
  openQuestions,
  threadRow,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import {
  consumeBrowserErrors,
  httpErrorConsole,
  takeBrowserErrors,
} from "../../harness/watches.ts";
import { inPage } from "../../harness/in-page.ts";
import { interactionLogged, readObservations } from "../../harness/interaction-log.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import {
  fetchWholeState,
  holdMatching,
  holdMotion,
  openPage,
  panelSettled,
  panelView,
  previewParts,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import {
  byEvent,
  hasBlockAnim,
  marginCard,
  markerFor,
  openMarginCard,
  PANEL_REPLY,
  panelThread,
  SEAT_FILLER,
  SEATED_QUESTION_PAGE,
  summarizeThread,
  THREAD_DIFF_PAGE,
} from "./support.ts";
import { shiftsJudged } from "./shifts.ts";

const threadsAgentReplies = inPage<typeof ThreadsAgentReplies>(
  "tests/in_page/threads_agent_replies.js",
);
const { defaultBrowserType: _webkitType, ...IPHONE_15 } = devices["iPhone 15"];

const REHEARSAL_PAGE = leafPage(
  "Rehearsal report",
  '<h1 id="title">Rehearsal report</h1><p id="result">The backfill copied 310 million rows without errors.</p>',
);

const expectQuestions = (p: Page, count: number) =>
  expect(p.locator(".lf-fp-badge")).toHaveText(count ? String(count) : "");

async function openSeatedJobs(
  page: Page,
  serve: ServeFixture,
  text: string,
  extra?: Readonly<Record<string, unknown>>,
) {
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = await appendComment(served, text, {
    anchor: { element: "jobs" },
    ...extra,
  });
  return {
    served,
    root,
    open: async () => {
      await openPage(page, served.url);
      await resized(page, 390, 900);
      return page.locator("#jobs .lf-page-thread");
    },
  };
}

async function runNewStepInWrittenThread(
  page: Page,
  serve: ServeFixture,
  scrolls: boolean,
): Promise<void> {
  const html = scrolls
    ? SEATED_QUESTION_PAGE.replace("</lf-test-plan>", `</lf-test-plan>${SEAT_FILLER}`)
    : SEATED_QUESTION_PAGE;
  const served = await serve(html);
  const root = await appendComment(served, "Which job comes first?", {
    anchor: { element: "jobs" },
  });
  await served.postReply({ responds: root }, "Reading the jobs.", { progress: true });
  await openPage(page, served.url);
  await resized(page, 390, 900);
  const thread = page.locator("#jobs .lf-page-thread");
  const words = thread.locator(".lf-thread-working-words");
  await expect(words).toHaveText("Reading the jobs");
  const editor = thread.locator("leaf-text");
  await writeField(editor, "Start with the mounts.");
  await rendered(page);
  expect(
    await page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight),
  ).toBe(scrolls);
  const before = (await editor.boundingBox())!;

  await served.postReply(
    { responds: root },
    "Comparing the mounts, the bird bath and the camera against the frost dates, and what each one needs before it can start.",
    { progress: true },
  );
  await told(page);
  await expect(words).toContainText("what each one needs before it can start");
  await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
  await rendered(page);
  await expect(editor).toBeFocused();
  const moved = (await editor.boundingBox())!.y - before.y;
  if (scrolls) expect(Math.abs(moved)).toBeLessThanOrEqual(0.5);
  else expect(moved).toBeGreaterThan(0);
}

test("an idle card replaces progress with the answer", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Record the release", {
    anchor: { element: "h-how" },
  });
  const codexSay = await served.claimForCodex();
  await codexSay({ responds: root }, "Checking the board", { progress: true });
  await openPage(page, served.url);
  const thread = await openMarginCard(page, root, "h-how");
  await expect(thread.locator(".lf-thread-working")).toContainText(
    "Checking the board",
  );
  const opening = thread.locator(".lf-msg").first();
  const resting = await opening.boundingBox();
  await codexSay({ responds: root }, "Recorded the release on the board.");
  await told(page);
  await expect(
    thread.locator(".lf-msg[data-lf-author=agent]:visible .lf-msg-text"),
  ).toHaveText("Recorded the release on the board.");
  await expect(thread.locator(".lf-thread-checkpoint")).toHaveCount(0);
  await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
  expect(await opening.boundingBox()).toEqual(resting);
});

// The second message stands where it was as the answer takes the working line's place,
// which the shift watch checks, and a half-typed reply keeps its words.
for (const surface of ["margin", "panel", "phone", "seat"] as const)
  test(
    `an answer after a second message moves nothing said (${surface})`,
    { tag: "@webkit" },
    async ({ page, serve }) => {
      const seat = surface === "seat";
      const served = await serve(seat ? SEATED_QUESTION_PAGE : PANEL_PAGE);
      const root = await appendComment(served, "What did the venue cost?", {
        anchor: { element: seat ? "jobs" : "h-how" },
      });
      const say = await served.claimForCodex();
      await say({ responds: root }, "Looking it up", { progress: true });
      await openPage(page, served.url);
      if (surface === "phone") await resized(page, 390, 844);
      const thread =
        surface === "margin"
          ? await openMarginCard(page, root, "h-how")
          : seat
            ? page.locator("#jobs .lf-page-thread")
            : await openPanelThread(page, root);
      const reply =
        surface === "margin" || seat
          ? thread.locator("leaf-text").first()
          : page.locator(PANEL_REPLY);
      await writeField(reply, "And who booked it?");
      await sending(page, "asking again", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );
      await told(page);
      const second = thread.getByText("And who booked it?");
      const line = thread.locator(".lf-thread-working");
      await expect(line).toBeVisible();
      expect((await line.boundingBox())!.y).toBeGreaterThan(
        (await second.boundingBox())!.y,
      );
      await writeField(reply, "And the");
      await rendered(page);

      const asked = (await served.readEvents()).findLast(
        (event) => event.kind === "reply" && event.author === "user",
      )!;
      const stood = await second.boundingBox();
      await say({ responds: asked.id }, "£185, by Ana.");
      await told(page);
      // A seat grows down the page, so its reply row goes down with the answer.
      if (seat) {
        await shiftsJudged(page);
        const codes = takeBrowserErrors(page).map(({ code }) => code);
        expect(new Set(codes)).toEqual(new Set(["moved-without-input"]));
        expect(await second.boundingBox()).toEqual(stood);
      }
      await expect(thread.getByText("£185, by Ana.")).toBeInViewport();
      await expect(line).toHaveCount(0);
      await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
      await expect(reply).toHaveJSProperty("value", "And the");
    },
  );

test(
  "an answer shows below for a user reading above, and the summary that came with it waits",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const root = "r0000000";
    const said = Array.from({ length: 9 }, (_, i) => `m000000${i}`);
    const served = await serve(PANEL_PAGE, {
      events: [
        {
          kind: "comment",
          author: "user",
          id: root,
          text: "Record the release",
          anchor: { element: "h-how" },
        },
        ...said.map((id, i) => ({
          kind: "reply" as const,
          ...(i % 2
            ? { author: "user" as const }
            : { author: "agent" as const, agent: "Codex" }),
          id,
          parent: root,
          text: "The notes name each change that people will see, in a line each.",
        })),
      ],
    });
    const say = await served.claimForCodex();
    await openPage(page, served.url);
    const thread = await openMarginCard(page, root, "h-how");
    const transcript = thread.locator(".lf-thread-transcript");
    const news = thread.locator(".lf-thread-news");
    const line = thread.locator(".lf-thread-working");
    await writeField(thread.locator("leaf-text").first(), "Is the hall free in June?");
    await sending(page, "asking in the card", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    await expect(thread.getByText("Is the hall free in June?")).toBeVisible();
    await told(page);
    const asked = (await served.readEvents()).findLast(
      (event) => event.kind === "reply" && event.author === "user",
    )!;
    await say({ responds: asked.id }, "Looking it up", { progress: true });
    await told(page);
    await expect(line).toBeVisible();

    const read = byEvent(thread, said[2]!);
    await transcript.hover();
    const { y } = (await read.boundingBox())!;
    await page.mouse.wheel(0, y - (await transcript.boundingBox())!.y - 40);
    await expect(read).toBeInViewport();
    await rendered(page);
    const resting = await read.boundingBox();
    await summarizeThread(served, said[0]!, said.at(-1)!, "Short notes.", "Notes");
    await say({ responds: asked.id }, "Only the first week.");
    await told(page);
    await expect(news).toHaveText("1 new");
    await rendered(page);
    expect(await read.boundingBox()).toEqual(resting);
    await page.mouse.wheel(0, 9999);
    await expect(thread.getByText("Only the first week.")).toBeInViewport();
    await expect(line).toHaveCount(0);
  },
);

// Words selected in the thread stand where they were while replies arrive below them, in
// a thread that scrolls and in one whose surface would grow.
for (const surface of ["margin", "panel", "phone"] as const)
  for (const earlier of [1, 9])
    test(
      `selected words stay put as replies arrive (${surface}, ${earlier} earlier)`,
      { tag: "@webkit" },
      async ({ page, serve }) => {
        const served = await serve(PANEL_PAGE);
        const root = await appendComment(served, "What did the venue cost?", {
          anchor: { element: "h-how" },
        });
        for (let i = 0; i < earlier; i++)
          await served.appendEvent({
            kind: "reply",
            author: "agent",
            agent: "Codex",
            parent: root,
            text: `The hall, in week ${i}.`,
          });
        await served.appendEvent({
          kind: "reply",
          author: "user",
          parent: root,
          text: "And who booked it?",
        });
        const responds = String((await served.readEvents()).at(-1)!.id);
        const say = await served.claimForCodex();
        await say({ responds }, "Looking it up", { progress: true });
        await openPage(page, served.url);
        if (surface === "phone") await resized(page, 390, 844);
        const thread =
          surface === "margin"
            ? await openMarginCard(page, root, "h-how")
            : await openPanelThread(page, root);
        await expect(thread.locator(".lf-thread-working")).toBeInViewport();
        await rendered(page);
        const words = thread.getByText(`The hall, in week ${earlier - 1}.`);
        await words.dblclick({ position: { x: 36, y: 8 } });
        await rendered(page);
        const selected = await page.evaluate(() => String(getSelection()));
        expect(selected.trim()).not.toBe("");
        const stood = await words.boundingBox();

        const answer = "It cost £185, with the kitchen and the chairs. ".repeat(6);
        await say({ responds }, answer);
        await told(page);
        await expect(thread.getByText("It cost £185").first()).toBeAttached();
        await rendered(page);
        expect(await words.boundingBox()).toEqual(stood);
        await served.appendEvent({
          kind: "reply",
          author: "agent",
          agent: "Codex",
          parent: root,
          text: "Ana booked it.",
        });
        await told(page);
        await expect(page.locator(".lf-new-reply")).toBeVisible();
        await rendered(page);
        expect(await words.boundingBox()).toEqual(stood);
        expect(await page.evaluate(() => String(getSelection()))).toBe(selected);
      },
    );

test(
  "an answer waits for the press under way in the panel",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE);
    const root = await appendComment(served, "What did the venue cost?", {
      anchor: { element: "h-how" },
    });
    const say = await served.claimForCodex();
    await say({ responds: root }, "Looking it up", { progress: true });
    await openPage(page, served.url);
    const thread = await openPanelThread(page, root);
    await rendered(page);
    const words = byEvent(thread, root).getByText("What did the venue cost?");
    await words.hover();
    await page.mouse.down();
    await rendered(page);
    const stood = await words.boundingBox();
    await say({ responds: root }, "It cost £185, with the kitchen. ".repeat(9));
    await told(page);
    await rendered(page);
    expect(await words.boundingBox()).toEqual(stood);
    await page.mouse.up();
    await expect(thread.getByText("It cost £185").first()).toBeInViewport();
  },
);

// Only "scrolls" is watched for shifts: on the short page the draft moves with no input,
// which the rule accepts where the page has no scroll to give.
test("what the agent is doing moves no one reading below its thread @firefox @webkit", async ({
  page,
  serve,
}) => {
  const served = await serve(
    SEATED_QUESTION_PAGE.replace("</lf-test-plan>", `</lf-test-plan>${SEAT_FILLER}`),
  );
  const root = await appendComment(served, "Which job comes first?", {
    anchor: { element: "jobs" },
  });
  await served.postReply({ responds: root }, "Reading the jobs.", { progress: true });
  let waits_on: { call: string | null; turn: string | null } | null = null;
  await page.route("**/api/state*", async (route) => {
    const { response, body } = await fetchWholeState<ServedState>(route);
    const workflows = body.workflows.map((each) => ({
      ...each,
      delivered: waits_on === null,
      waits_on,
    }));
    await route.fulfill({
      status: response.status(),
      json: { ...body, workflows },
    });
  });
  await resized(page, 390, 900);
  await openPage(page, served.url);
  const thread = page.locator("#jobs .lf-page-thread");
  const line = thread.locator(".lf-msg-wait");
  const below = page.getByText("Filler paragraph 0,");
  const top = async () => (await below.boundingBox())!.y;
  const call =
    "Run the full test suite with the warmup awaited, then count the lines that it writes";
  // Each step posted has the page read its state again.
  const turns = async (waits: typeof waits_on, step: string) => {
    waits_on = waits;
    await served.postReply({ responds: root }, step, { progress: true });
    await told(page);
    await rendered(page);
  };
  await expect(below).toBeInViewport();
  let before = await top();

  await turns(
    { call, turn: "t1" },
    "Comparing the mounts, the bird bath and the camera by frost date.",
  );
  await expect(line).toHaveText("");
  expect(await top()).toBe(before);

  // Someone in the thread sees it change at once.
  const reply = thread.locator("leaf-text");
  await reply.click();
  await expect(line).toContainText(call);
  await turns({ call: null, turn: "t1" }, "Reading.");
  const busy = "Claude is busy and hasn’t seen this yet.";
  await expect(line).toHaveText(busy);
  await below.click();
  await rendered(page);
  before = await top();
  await turns({ call, turn: "t1" }, "Reading on.");
  await expect(line).toHaveText(busy);
  expect(await top()).toBe(before);
  await reply.click();
  await expect(line).toContainText(call);
});

// Has the served state say what the user's messages wait for, and the page read it.
async function serveWaits(page: Page, served: Awaited<ReturnType<ServeFixture>>) {
  let waits_on: { call: string | null; turn: string | null } | null = null;
  await page.route("**/api/state*", async (route) => {
    const { response, body } = await fetchWholeState<ServedState>(route);
    const workflows = body.workflows.map((each) => ({
      ...each,
      delivered: waits_on === null,
      waits_on,
    }));
    await route.fulfill({
      status: response.status(),
      json: { ...body, workflows },
    });
  });
  return async (call: string | null, turn: string | null = null) => {
    waits_on = { call, turn };
    // Another thread has the page read its state again.
    await appendComment(served, "Elsewhere.", { anchor: { element: "how-cap" } });
    await told(page);
    await rendered(page);
  };
}
// What the press beside the line says it does.
const DOES = "Claude stops what it’s doing and reads this. A running command goes on.";
const LONG_CALL = "Run the full test suite, then count the lines it writes";

test("what the agent is doing moves no message being read in a margin card @firefox @webkit", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Is the hall free in June?", {
    anchor: { element: "h-how" },
  });
  const { id: second } = await appendUserReply(served, root, "And in July?");
  const waits = await serveWaits(page, served);
  await openPage(page, served.url);
  const thread = await openMarginCard(page, root, "h-how");
  const lines = thread.locator(".lf-msg-wait");
  const read = byEvent(thread, second);
  await rendered(page);
  const before = await read.boundingBox();
  for (const call of [null, LONG_CALL]) {
    await waits(call);
    await expect(lines).toHaveText(["", ""]);
    expect(await read.boundingBox()).toEqual(before);
  }
});

test("a new step shows at once in the thread being written in (scrolls)", async ({
  page,
  serve,
}) => {
  await runNewStepInWrittenThread(page, serve, true);
});

test.describe("agent replies", () => {
  test.use({ watchShifts: false });

  test("Interrupt ends the turn a message waits for @firefox @webkit", async ({
    page,
    serve,
  }) => {
    const served = await serve(SEATED_QUESTION_PAGE);
    const root = await appendComment(served, "Stop", { anchor: { element: "jobs" } });
    let turn: string | null = null;
    await page.route("**/api/state*", async (route) => {
      const { response, body } = await fetchWholeState<ServedState>(route);
      const workflows = body.workflows.map((each) => ({
        ...each,
        delivered: false,
        waits_on: { call: "Run the tally", turn },
      }));
      await route.fulfill({
        status: response.status(),
        json: { ...body, workflows },
      });
    });
    const asked: Array<unknown> = [];
    let answers: PromiseWithResolvers<{ status: number; json: unknown }>;
    await page.route("**/api/interrupt", async (route) => {
      asked.push(route.request().postDataJSON());
      await route.fulfill(await answers.promise);
    });
    await openPage(page, served.url);
    const thread = page.locator("#jobs .lf-page-thread");
    const line = thread.locator(".lf-msg-wait");
    const pressing = thread.locator(".lf-msg-press");
    const press = pressing.getByRole("button", { name: "Interrupt Claude" });
    const waiting = "“Run the tally” is running. Claude hasn’t seen this yet.";
    // The page reads its state again with each step posted.
    await thread.locator("leaf-text").click();
    await served.postReply({ responds: root }, "Reading.", { progress: true });
    await expect(line).toHaveText(waiting);
    await expect(press).toHaveCount(0);

    turn = "t1";
    await served.postReply({ responds: root }, "Reading on.", { progress: true });
    await expect(press).toBeVisible();

    await expect(line).toHaveText(waiting);
    await expect(pressing).toHaveText(`Interrupt Claude ${DOES}`);

    // A turn that wasn't ended leaves the press to be made again.
    answers = Promise.withResolvers();
    await press.click();
    await expect(line).toHaveText("Interrupting…");
    answers.resolve({ status: 200, json: { interrupted: false } });
    await expect(line).toHaveText(waiting);
    await expect(pressing).toHaveText(
      "Interrupt Claude Claude couldn’t be interrupted.",
    );
    // It is told too where the session can no longer be asked.
    turn = null;
    await served.postReply({ responds: root }, "Reading more.", { progress: true });
    await expect(pressing).toHaveText("Claude couldn’t be interrupted.");
    turn = "t1";
    await served.postReply({ responds: root }, "Reading yet more.", { progress: true });

    answers = Promise.withResolvers();
    await press.focus();
    await page.keyboard.press("Enter");
    await expect(line).toHaveText("Interrupting…");
    answers.resolve({ status: 200, json: { interrupted: true } });
    await rendered(page);
    await expect(line).toHaveText("Interrupting…");
    expect(asked).toEqual([
      { input: root, turn: "t1" },
      { input: root, turn: "t1" },
    ]);
    // The keyboard stays in the thread as the button goes.
    await expect(page.locator("#jobs .lf-page-thread:focus-within")).toBeAttached();

    // A message that waits on the next turn too says so, and can end that one.
    turn = "t2";
    await served.postReply({ responds: root }, "Reading the rest.", { progress: true });
    await expect(line).toHaveText(waiting);
    await expect(pressing).toHaveText(`Interrupt Claude ${DOES}`);
  });

  test("an interrupt that fails is told on its message once its card is closed @firefox @webkit", async ({
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = await appendComment(served, "Stop", { anchor: { element: "h-how" } });
    const waits = await serveWaits(page, served);
    const answer = Promise.withResolvers<void>();
    await page.route("**/api/interrupt", async (route) => {
      await answer.promise;
      await route.fulfill({ status: 504, json: { error: "no answer" } });
    });
    await openPage(page, served.url);
    const card = await openMarginCard(page, root, "h-how");
    await waits(null, "t1");
    await card.getByRole("button", { name: "Interrupt Claude" }).click();
    await expect(card.locator(".lf-msg-wait")).toHaveText("Interrupting…");
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    answer.resolve();
    await expect
      .poll(() => consumeBrowserErrors(page, httpErrorConsole(504)).then(() => true))
      .toBe(true);
    const again = await openMarginCard(page, root, "h-how");
    await expect(again.locator(".lf-msg-press")).toContainText(
      "Claude couldn’t be interrupted.",
    );
  });

  test("an open margin card says what its last message waits for @firefox @webkit", async ({
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = await appendComment(served, "Is the hall free in June?", {
      anchor: { element: "h-how" },
    });
    const waits = await serveWaits(page, served);
    await openPage(page, served.url);
    const line = (await openMarginCard(page, root, "h-how")).locator(".lf-msg-wait");
    await waits(null);
    await expect(line).toHaveText("Claude is busy and hasn’t seen this yet.");
    await waits(LONG_CALL);
    await expect(line).toContainText(LONG_CALL);
  });

  test("a plain agent question can be opened and answered (title)", async ({
    page,
    serve,
  }) => {
    const served = await serve(REHEARSAL_PAGE);
    const question = "Which meeting should the invitation be for?";
    const root = await served.leafJson<{ id: string; anchor?: { element?: string } }>([
      "thread",
      "create",
      served.pageDir,
      "--title",
      "Meeting details",
      "--text",
      question,
      "--element",
      "title",
    ]);
    await openPage(page, served.url);
    expect(root.anchor?.element).toBe("title");
    const card = await openMarginCard(page, root.id, "title");
    const reply = card.locator(".lf-thread-reply leaf-text");
    await expect(card.getByText(question, { exact: true })).toBeVisible();
    await writeField(reply, "Thursday's review");
    await expect(reply).toHaveJSProperty("value", "Thursday's review");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await panelSettled(page, false);

    await page.keyboard.press("Shift+t");
    await expect(card.getByText(question, { exact: true })).toBeVisible();
    await page.keyboard.press("c");
    await expect(reply).toBeFocused();
    await expect(reply).toHaveJSProperty("value", "Thursday's review");
    await sending(page, "the meeting answer", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    await expect(card.getByText("Thursday's review", { exact: true })).toBeVisible();
    const answer = (await served.readEvents()).find(
      (e) => e.kind === "reply" && e["author"] === "user",
    );
    expect(answer?.["parent"]).toBe(root.id);
  });

  test("Questions opens a message question and accepts an answer (title)", async ({
    page,
    serve,
  }) => {
    const served = await serve(REHEARSAL_PAGE);
    const root = await served.leafJson<{ id: string }>([
      "thread",
      "create",
      served.pageDir,
      "--title",
      "Rehearsal report",
      "--text",
      "The rehearsal is complete.",
      "--element",
      "title",
    ]);
    const question = "Which production maintenance window did you book?";
    const message = await served.leafJson<{ id: string }>([
      "thread",
      "reply",
      served.pageDir,
      root.id,
      "--question",
      "--text",
      question,
    ]);
    await openPage(page, served.url);
    await expectQuestions(page, 1);
    await openQuestions(page);
    const row = page.locator('.lf-fp-work-item[data-lf-list="user"]');
    await expect(row).toContainText(question);
    await expect(row.getByRole("button", { name: "Reply", exact: true })).toBeVisible();
    await row.getByRole("button", { name: "Show", exact: true }).click();
    const shown = page.locator(
      `.lf-page-thread:visible .lf-msg[data-lf-event="${message.id}"]`,
    );
    await expect(shown).toBeVisible();
    await expect(shown).toContainText("Waiting on me");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await panelSettled(page, false);
    await page.keyboard.press("q");
    await expect(shown).toBeVisible();
    await page.keyboard.press("c");
    const reply = page.locator("leaf-text:focus");
    await expect(reply).toBeFocused();
    await writeField(reply, "02:00–02:40 UTC on Thursday");
    await sending(page, "the maintenance window", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    await expectQuestions(page, 0);
    expect(
      (await served.readEvents()).some(
        (e) =>
          e.kind === "reply" &&
          e["author"] === "user" &&
          e["text"] === "02:00–02:40 UTC on Thursday",
      ),
    ).toBe(true);
  });

  test("an idle card settles when a shorter answer replaces tall progress", async ({
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = await appendComment(served, "Check release.", {
      anchor: { element: "h-how" },
    });
    const codexSay = await served.claimForCodex();
    await codexSay(
      { responds: root },
      "Checking the deployment manifest across all three staging clusters and comparing " +
        "every recorded revision hash against the release branch before reporting back " +
        "with a concise single-line summary for the maintainer",
      { progress: true },
    );
    await openPage(page, served.url);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await resized(page, 1440, 900);
    const thread = await openMarginCard(page, root, "h-how");
    await expect(thread.locator(".lf-thread-working")).toBeVisible();
    const opening = thread.locator(".lf-msg").first();
    const resting = await opening.boundingBox();
    const beforeReply = (await thread.locator(".lf-thread-reply").boundingBox())!;

    await holdMotion(page);
    const reply = await codexSay({ responds: root }, "Done.");
    await told(page);
    const answer = byEvent(thread, reply.id);
    await expect(answer).toBeVisible();
    await rendered(page);
    expect(await hasBlockAnim(answer)).toBe(false);
    expect(await opening.boundingBox()).toEqual(resting);
    expect((await thread.locator(".lf-thread-reply").boundingBox())!.y).toBeLessThan(
      beforeReply.y - 20,
    );
  });

  for (const place of ["phone", "desktop"] as const) {
    test(
      `an answer replacing progress keeps the reader's place (${place})`,
      { tag: "@webkit" },
      async ({ browser, serve }) => {
        const served = await serve(LONG_PAGE);
        const root = await appendComment(served, "Is seven years right?");
        await appendAgentReply(
          served,
          root,
          "Each country sets its own period. ".repeat(150),
        );
        const page = await openPage(
          await browser.newPage(
            place === "phone" ? IPHONE_15 : { viewport: { width: 1440, height: 900 } },
          ),
          served.url,
        );
        await page.emulateMedia({ reducedMotion: "reduce" });
        let view: Locator;
        if (place === "phone") {
          await rendered(page);
          const host = page.locator(".lf-floating-panel");
          const icon = page.locator(".lf-fp-icon");
          if ((await host.getAttribute("data-lf-open")) === null) {
            await icon.tap();
            if ((await host.getAttribute("data-lf-open")) === null) await icon.tap();
          }
          const tab = page
            .locator(".lf-fp-controls .lf-fp-filters button")
            .filter({ hasText: "Threads" });
          if ((await host.getAttribute("data-lf-open")) !== "threads") await tab.tap();
          await page.locator(panelView("threads")).waitFor();
          await panelSettled(page, true, "threads");
          await page
            .locator(`${panelView("threads")} .lf-fp-thread[data-lf-key="${root}"]`)
            .tap();
          view = panelThread(page, root);
          await expect(view).toBeVisible();
          await panelSettled(page, true, "thread");
          await scrollSettled(page);
        } else {
          view = await openPanelThread(page, root);
        }
        const reply = page.locator(PANEL_REPLY);
        const newReply = view.locator(".lf-new-reply");

        const say = async (sent: string, words: string, opts?: ReplyOptions) => {
          await served.postReply({ responds: sent }, words, opts);
          await told(page);
          await rendered(page);
        };
        const waitAtEnd = async (words: string) => {
          await reply.click();
          await writeField(reply, words);
          await sending(page, "the turn", () =>
            page.keyboard.press("ControlOrMeta+Enter"),
          );
          const turn = view.locator(".lf-msg", { hasText: words });
          const sent = await turn.getAttribute("data-lf-event");
          expect(sent).toBeTruthy();
          await say(
            sent!,
            "Checking the plan for the countries it covers. ".repeat(3),
            {
              progress: true,
            },
          );
          await expect(view.locator(".lf-thread-working")).toBeInViewport({ ratio: 1 });
          return { turn, sent: sent! };
        };

        for (const [words, answer] of [
          ["Which countries does it cover?", "None by name."],
          ["Can the plan say so?", "The plan now says so. ".repeat(120)],
        ] as const) {
          const { turn, sent } = await waitAtEnd(words);
          await say(sent, answer);
          await expect(newReply).toHaveCount(0);
          const last = view.locator(".lf-msg").last();
          const top = (await view.boundingBox())!.y;
          const { y: head } = (await last.boundingBox())!;
          // A long answer takes the view from its beginning, past the turn it answers.
          if (answer.length > 100) {
            expect(head).toBeGreaterThanOrEqual(top);
            expect(head).toBeLessThan(top + 24);
            continue;
          }
          await expect(last).toBeInViewport({ ratio: 1 });
          const shown = (await turn.boundingBox())!;
          expect(top).toBeLessThanOrEqual(shown.y);
          expect(shown.y + shown.height).toBeLessThanOrEqual(head + 0.5);
        }

        // Once the user has pressed and scrolled, nothing moves.
        const { turn, sent } = await waitAtEnd("And the retention rules?");
        await turn.locator(".lf-msg-body").click();
        await view.evaluate((v) => v.scrollBy(0, -30));
        await scrollSettled(page, panelView("thread"));
        const stood = await view.evaluate((v) => v.scrollTop);
        await say(sent, "The rules stand. ".repeat(120));
        await expect(view.locator(".lf-msg").last()).toContainText("The rules stand.");
        await expect(newReply).toHaveCount(0);
        expect(await view.evaluate((v) => v.scrollTop)).toBe(stood);
      },
    );
  }

  test("pending progress is the thread's working message and never unread", async ({
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = await appendComment(served, "Make the banner quieter", {
      anchor: { element: "h-how" },
    });
    const codexSay = await served.claimForCodex();
    const steps: ServedEvent[] = [];
    for (const text of ["Reading the banner's styles.", "Trying a lighter weight."]) {
      steps.push(await codexSay({ responds: root }, text, { progress: true }));
    }
    await openPage(page, served.url);
    await openQuestions(page);
    await panelSettled(page, true, "work-list");
    await page.locator(".lf-fp-filters button").filter({ hasText: "Tasks" }).click();
    await expect(
      page.locator(
        '.lf-fp-work-item[data-lf-list="agent"] .lf-fp-work-line .lf-fp-work-said',
      ),
    ).toHaveText("Trying a lighter weight.");
    await expect(await threadRow(page, root)).not.toHaveAttribute("data-lf-unread", "");
    await page.locator(".lf-fp-close").click();
    await panelSettled(page, false);

    const workingSeen = interactionLogged(
      page,
      (e) =>
        e["type"] === "reply_visible" &&
        e["input_id"] === root &&
        e["presentation_kind"] === "working_words",
    );
    await markerFor(page, "h-how").click();
    await workingSeen;
    const thread = marginCard(page, root);
    await expect(thread).toBeVisible();

    const line = thread.locator(".lf-thread-working");
    await expect(line.locator(".lf-thread-working-head b")).toHaveText("Codex");
    await expect(line.locator("time")).toHaveAttribute("datetime", steps.at(-1)!.ts);
    await expect(line.locator("time")).not.toBeEmpty();
    await expect(line.locator(".lf-thread-working-words")).toHaveText(
      "Trying a lighter weight",
    );

    const clickFlushed = interactionLogged(page, "click");
    await thread.locator(".lf-msg").first().click();
    await clickFlushed;

    const feedback = readObservations(served.pageDir).filter(
      (r) => r.type === "reply_visible",
    );
    expect(
      feedback.some(
        (r) =>
          r["input_id"] === root &&
          r["reply_kind"] === "work" &&
          r["presentation_kind"] === "working_words",
      ),
    ).toBe(true);
    expect(
      feedback.some(
        (r) =>
          r["input_id"] === root &&
          r["presentation_kind"] === "status_words" &&
          r["reply_id"] === steps.at(-1)!.id,
      ),
    ).toBe(true);
    const stepIds = new Set(steps.map((s) => s.id));
    expect(
      feedback.some(
        (r) =>
          r["presentation_kind"] === "message_words" &&
          stepIds.has(String(r["reply_id"] ?? "")),
      ),
    ).toBe(false);

    await expect(line).toHaveAttribute("data-lf-live", "");
    await expect(line.getByRole("button")).toHaveCount(0);
    const height = await line.evaluate((n) => n.getBoundingClientRect().height);
    steps.push(
      await codexSay(
        { responds: root },
        "Comparing the lighter weight against every banner the gallery shows, " +
          "at each width the panel takes, before and after the change.",
        { progress: true },
      ),
    );
    await told(page);
    const words = line.locator(".lf-thread-working-words");
    await expect(words).toContainText("before and after the change");
    await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
    expect(await words.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
    expect(
      await line.evaluate((n) => n.getBoundingClientRect().height),
    ).toBeGreaterThan(height);
    for (const step of steps) await expect(byEvent(thread, step.id)).toBeHidden();

    const answer = await codexSay(
      { responds: root },
      "Done in v4: the banner is one weight lighter.",
    );
    await told(page);
    await expect(line).toHaveCount(0);
    await expect(byEvent(thread, answer.id)).toBeVisible();
    for (const step of steps) await expect(byEvent(thread, step.id)).toBeHidden();

    await appendUserReply(served, root, "And in the dark theme?");
    const proactive = await served.postReply(
      { parent: root },
      "Checking the contrast in the dark theme.",
      { progress: true, identity: { agent: "Claude", session: "claude-thread" } },
    );
    await told(page);
    await expect(line.locator(".lf-thread-working-head b")).toHaveText("Claude");
    await expect(line.locator("time")).toHaveAttribute("datetime", proactive.ts);
    await expect(line.locator("time")).not.toBeEmpty();
  });

  test("a new step shows at once in the thread being written in (short)", async ({
    page,
    serve,
  }) => {
    await runNewStepInWrittenThread(page, serve, false);
  });

  test("held news says one count of all it holds", async ({ page, serve }) => {
    const { served, root, open } = await openSeatedJobs(
      page,
      serve,
      "Which job comes first?",
      { author: "agent" },
    );
    const thread = await open();
    await expect(thread).toBeVisible();
    await rendered(page);
    const expectTip = async (loc: Locator, text: string) => {
      const title = await loc.getAttribute("title");
      if (title !== null) expect(title).toContain(text);
      else expect(await previewParts(loc)).toContain(text);
    };

    await served.postReply({ parent: root }, "The mounts come first.");
    await told(page);
    const one = thread.getByRole("button", { name: "1 new", exact: true });
    await expectTip(one, "1 new reply");
    await rendered(page);
    const width = (await one.boundingBox())!.width;

    await appendUserReply(served, root, "And the bird bath?");
    await told(page);
    const two = thread.getByRole("button", { name: "2 new", exact: true });
    await expectTip(two, "1 new reply · 1 new message");
    await rendered(page);
    expect(Math.abs((await two.boundingBox())!.width - width)).toBeLessThanOrEqual(0.5);
    expect(
      await two.evaluate((box) => {
        const range = document.createRange();
        range.selectNodeContents(box);
        return (
          range.getBoundingClientRect().width <=
          box.firstElementChild!.getBoundingClientRect().width + 0.01
        );
      }),
    ).toBe(true);
  });

  test("an answer says what it leaves while that stands", async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE, {
      events: Array.from({ length: 26 }, (_, n) => ({
        kind: "task",
        author: "agent" as const,
        agent: "Claude",
        subject: { kind: "page" },
        title: `Task ${n}`,
      })),
    });
    const asked = await appendComment(served, "Which store owns it?", {
      anchor: { element: "h-how" },
    });
    const tasked = await appendComment(served, "Rebuild the banner", {
      anchor: { element: "lede" },
    });
    const codexSay = await served.claimForCodex();
    const question = await codexSay(
      { responds: asked },
      "The session store or the page store?",
      { question: true },
    );
    const ownTask = await codexSay(
      { responds: tasked },
      "Rebuilding it; it lands in v4.",
      { task: { title: "Rebuild the banner quieter" } },
    );
    await openPage(page, served.url);
    for (const [root, reply, words, section] of [
      [asked, question, "Waiting on me", "h-how"],
      [tasked, ownTask, "Still to do", "lede"],
    ] as const) {
      const thread = await openMarginCard(page, root, section);
      await expect(
        byEvent(thread, reply.id).locator(".lf-msg-head .lf-msg-leaves"),
      ).toHaveText(words);
    }

    const word = byEvent(marginCard(page, tasked), ownTask.id).locator(
      ".lf-msg-leaves",
    );
    await expect(word).toHaveAccessibleName("Still to do, Open Tasks");
    const item = page.locator(
      `.lf-fp-view .lf-fp-work-item[data-lf-key="${ownTask.id}"]`,
    );
    await word.focus();
    await page.keyboard.press("Enter");
    await expect(item).toHaveAttribute("data-lf-open", "");
    await expect(item.locator(".lf-fp-work-line")).toBeFocused();
    await expect(item).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(item).not.toHaveAttribute("data-lf-open", "");

    await openQuestions(page);
    await openMarginCard(page, tasked, "lede");
    await word.click();
    await expect(item).toHaveAttribute("data-lf-open", "");
    await expect(item).toBeInViewport({ ratio: 1 });

    await codexSay({ parent: tasked, responds: tasked }, "rebuilding the banner", {
      progress: true,
    });
    await told(page);
    const leaves = page.locator(
      `.lf-margin-preview .lf-msg[data-lf-event="${ownTask.id}"] .lf-msg-head .lf-msg-leaves`,
    );
    await expect(leaves).toHaveText("On it");
    await served.run([
      "task",
      "status",
      served.pageDir,
      ownTask.id,
      "done",
      "--text",
      "Rebuilt in v4",
    ]);
    await told(page);
    await expect(leaves).toHaveCount(0);
  });

  test("a harness failure receipt does not read as an answer", async ({
    page,
    serve,
  }) => {
    const served = await serve(THREAD_DIFF_PAGE);
    const answered = await appendComment(served, "Widen the north bracket?", {
      anchor: { element: "cd-q" },
    });
    const unanswered = await appendComment(served, "And the south pair?", {
      anchor: { element: "cd-q" },
    });
    const answer = await served.postReply(
      { responds: answered },
      "Widened it to forty.",
    );
    await served.postReply({ responds: unanswered }, "Checking the south pair.", {
      progress: true,
    });
    const receipt = await served.failAnswer(unanswered);

    await openPage(page, served.url);
    await resized(page, 1200, 900);
    const inline = page.locator(`#cd-q .lf-msg[data-lf-event="${receipt.id}"]`);
    await expect(page.locator("#cd-q .lf-thread-working")).toHaveCount(0);
    await expect(inline.locator(".lf-msg-failure")).toHaveText("Not answered");
    expect(await inline.getAttribute("data-lf-failure")).toBe("turn_failed");
    await expect(
      page.locator(`#cd-q .lf-msg[data-lf-event="${answer.id}"] .lf-msg-failure`),
    ).toHaveCount(0);

    const status = (await threadRow(page, unanswered)).locator(".lf-row-end");
    await expect(status).toHaveText("Send it again");
    expect(await status.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.locator(".lf-fp-close").click();
    await panelSettled(page, false);

    const card = page.locator(`#cd-q .lf-page-thread[data-lf-thread="${unanswered}"]`);
    const draft = card.locator("leaf-text");
    await writeField(draft, "Try the south pair again.");
    const held = await holdMatching(page, () => true);
    try {
      await card.getByRole("button", { name: "Send", exact: true }).click();
      const route = await held.next();
      await expect(draft).toHaveJSProperty("value", "");
      await route.fulfill({ json: { ok: false, final: true, error: "Please retry." } });
      await expect(draft).toHaveJSProperty("value", "Try the south pair again.");
    } finally {
      await held.release();
    }
    await rendered(page);
    await expect(
      (await threadRow(page, unanswered)).locator(".lf-row-end"),
    ).toContainText("Send it again");

    const head = await page.evaluate((id) => {
      const h = document.querySelector(
        `#cd-q .lf-msg[data-lf-event="${id}"] .lf-msg-head`,
      )!;
      const f = h.querySelector(".lf-msg-failure")!;
      const w = getComputedStyle(f.querySelector("[data-lf-voice]")!);
      return {
        failure: w.color,
        border: getComputedStyle(f).borderTopWidth,
        style: w.fontStyle,
        clock: getComputedStyle(h.querySelector("time")!).color,
      };
    }, receipt.id);
    expect(head.failure).not.toBe(head.clock);
    expect(head.border).toBe("0px");
    expect(head.style).toBe("italic");
  });

  test("a bounded log in an agent reply follows its end as a reading region", async ({
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = await appendComment(served, "What did the deploy do?");
    const markup =
      "<table><caption>Deploy checks</caption><tr><th>Check</th><th>Result</th></tr>" +
      '<tr><td>Smoke test</td><td>Passed</td></tr></table><details><summary>Deploy log</summary><div data-scrollable="end">' +
      Array.from(
        { length: 60 },
        (_, n) =>
          `<p>Line ${n}: the deploy copied shard ${n} to the new key format.</p>`,
      ).join("") +
      "</div></details>";
    await served.postReply({ responds: root }, `Here is its log.\n\n${markup}`, {
      done: true,
    });
    await openPage(page, served.url);
    await resized(page, 1400, 900);
    const card = await openPanelThread(page, root);
    await expect(card.getByRole("cell", { name: "Passed", exact: true })).toBeVisible();
    const disclosure = card.locator(".lf-msg-body summary", { hasText: "Deploy log" });
    await disclosure.click();
    await expect(card.locator(".lf-msg-body details")).toHaveAttribute("open", "");
    await disclosure.press("Space");
    await expect(card.locator(".lf-msg-body details")).not.toHaveAttribute("open", "");
    await disclosure.press("Enter");
    const log = card.locator(".lf-msg-body [data-lf-scrollable]");
    await expect(log).toBeVisible();
    await rendered(page);
    expect(await threadsAgentReplies.call("scrolledToEnd", log)).toEqual({
      scroller: true,
      atEnd: true,
    });
  });
});

test("the work under way stands below everything said until the answer takes its place", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Record the release", {
    anchor: { element: "h-how" },
  });
  const codexSay = await served.claimForCodex();
  await codexSay({ parent: root, responds: root }, "Checking the board", {
    progress: true,
  });
  await openPage(page, served.url);
  const view = await openPanelThread(page, root);
  const steps = view.locator(".lf-thread-working");
  await expect(steps).toHaveCount(1);
  const order = () =>
    view.evaluate((el) =>
      [
        ...el.querySelectorAll<HTMLElement>(
          ".lf-msg[data-lf-author=user], .lf-thread-working",
        ),
      ]
        .filter((node) => node.checkVisibility())
        .map((node) =>
          node.matches(".lf-thread-working")
            ? "working"
            : node.querySelector<HTMLElement>(".lf-msg-text")!.innerText.trim(),
        ),
    );
  const sent = ["Record the release", "And the changelog?", "working"];

  await writeField(page.locator(PANEL_REPLY), "And the changelog?");
  const held = await holdMatching(page, () => true);
  await page.keyboard.press("ControlOrMeta+Enter");
  const send = await held.next();
  await expect(view.getByText("And the changelog?")).toBeVisible();
  expect(await order()).toEqual(sent);
  await send.continue();
  await held.release();
  await roundTrip(page);
  await told(page);
  expect(await order()).toEqual(sent);

  const asked = (await served.readEvents()).findLast(
    (event) => event.kind === "reply" && event["author"] === "user",
  )!;
  await codexSay({ responds: String(asked.id) }, "Reading the changelog", {
    progress: true,
  });
  await told(page);
  expect(await order()).toEqual(sent);
  await expect(steps).toHaveAttribute("data-lf-live", "");
  await expect(steps).toContainText("Reading the changelog");

  const answer = await codexSay(
    { responds: String(asked.id) },
    "Recorded, with the changelog.",
  );
  await told(page);
  await expect(byEvent(view, answer.id)).toBeVisible();
  expect(await order()).toEqual(["Record the release", "And the changelog?"]);
});
