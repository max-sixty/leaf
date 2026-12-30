/** What ⌘Z takes back, how it names it, and where it leaves the user. */
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  commentOn,
  marginControl,
  openPanelThread,
  openThreads,
  painted,
  PANEL_THREAD,
  ticked,
  undo,
  undoOffered,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { BOARD_PAGE, SUGGESTION_PAGE, UNDO_PAGE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE, type ServedPage } from "../../harness/serve.ts";
import {
  draftControl,
  expectPanelSays,
  heldFrames,
  type HeldMotionWindow,
  holdMatching,
  holdMotion,
  openPage,
  panelControl,
  panelSettled,
  panelTab,
  panelView,
  readTraffic,
  refuse,
  roundTrip,
  scrollSettled,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { renderFloatingPanel } from "../floating-panel/helpers.ts";
import { expectQuestionsAnswered } from "../projection/helpers.ts";
import { focus } from "../reactions/helpers.ts";
import { marginCard } from "../threads/support.ts";
import {
  actions,
  cardsIn,
  choose,
  FAR_CHOICE_PAGE,
  moveCard,
  NEAR_CHOICE_PAGE,
  undone,
} from "./helpers.ts";

test.use({ watchShifts: false });

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
const THREAD_TOGGLE = ".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)";
const threadIds = async (served: ServedPage) =>
  (await served.readEvents())
    .filter((event) => event.kind === "comment")
    .map((event) => String(event.id));

test.describe("threads and messages", () => {
  test("undo takes back the thread the user just resolved", async ({ page, serve }) => {
    // What ⌘Z writes is a withdrawal naming the resolve, not a second settlement, which
    // would read as the user deciding to reopen a thread they had only meant not to
    // close. The agent's own resolve is not the user's to reopen, so it stays closed.
    const served = await serve(LONG_PAGE, { comments: 3 });
    await openPage(page, served.url);
    const [mine, agents] = await threadIds(served);
    await served.appendEvent({
      kind: "resolve",
      author: "agent",
      agent: "A",
      thread: agents,
    });
    await told(page);
    await openPanelThread(page, mine!);
    await page.locator(THREAD_TOGGLE).click();
    await roundTrip(page);

    await undo(page);
    await expect((await panelTab(page, "Threads")).locator(".lf-fp-count")).toHaveText(
      "2",
    );
    const log = await served.readEvents();
    const resolve = log.find(
      (event) => event.kind === "resolve" && event["author"] === "user",
    )!;
    expect(log.at(-1)).toMatchObject({
      kind: "undo",
      author: "user",
      undoes: resolve.id,
    });
    expect(log.filter((event) => event.kind === "reopen")).toEqual([]);
  });

  test("undo takes a thread resolution still being sent", async ({ page, serve }) => {
    const served = await serve(LONG_PAGE, { comments: 3 });
    await openPage(page, served.url);
    const [first, second] = await threadIds(served);
    await openPanelThread(page, first!);
    await page.locator(THREAD_TOGGLE).click();
    await roundTrip(page);
    await undoOffered(page);

    const held = await holdMatching(page, () => true);
    // Resolving the thread open from Threads moves the user on to the next one.
    await expect(page.locator(PANEL_THREAD)).toHaveAttribute("data-lf-thread", second!);
    await page.locator(THREAD_TOGGLE).click();
    const resolution = await held.next();
    await undoOffered(page);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator(".lf-fp-thread-controls .lf-resolve")).toBeVisible();

    await resolution.continue();
    await held.release();
    await roundTrip(page);
    const events = await served.readEvents();
    const resolves = events
      .filter((event) => event.kind === "resolve")
      .map((event) => event.id);
    expect(resolves).toHaveLength(2);
    expect(await undone(served)).toEqual([resolves[1]]);
  });

  test("undo takes back a reply the user sent and opens the thread it left", async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE, { comments: 3 });
    const second = (await threadIds(served))[1]!;
    const reply = await appendUserReply(served, second, "And this?");
    await openPage(page, served.url);
    await undo(page);
    await expect(page.locator(".lf-live")).toContainText("Undone: replied “And this?”");
    expect((await served.readEvents()).at(-1)).toMatchObject({
      kind: "undo",
      undoes: reply.id,
    });
    const thread = page.locator(`.lf-page-thread[data-lf-thread="${second}"]`);
    await expect(thread).toBeInViewport();
    await expect(thread.locator(".lf-msg")).not.toContainText(["And this?"]);
  });

  test("undo returns the user to the thread they replied in", async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE, {
      events: [0, 1, 2, 3].map((i) => commentOn(`p${i}`, `About p${i}.`)),
    });
    await openPage(page, served.url);
    await page.locator('[data-lf-margin-for="p1"] .lf-margin-marker').click();
    const card = page.locator(".lf-margin-preview");
    await expect(card.locator("leaf-text")).toBeFocused();
    await page.keyboard.type("I will ask on Monday");
    await sending(page, "the reply", () => page.keyboard.press("ControlOrMeta+Enter"));
    await page.keyboard.press("t");
    await expect(card).toContainText("About p2.");
    await undo(page);
    await expect(card).toContainText("About p1.");
    await expect(card.locator(".lf-page-thread")).toBeFocused();
    await page.keyboard.press("t");
    await expect(card).toContainText("About p2.");
  });

  for (const route of ["key", "menu"] as const) {
    test(`undo by ${route} takes an old resolve out of view then opens its thread`, async ({
      page,
      serve,
    }) => {
      const served = await serve(LONG_PAGE, {
        events: [commentOn("p55", "About this bit.", "Paragraph 55.")],
      });
      const [thread] = await threadIds(served);
      await served.appendEvent({
        kind: "thread_title",
        author: "agent",
        thread,
        title: "Feeder",
      });
      const resolve = await served.appendEvent({
        kind: "resolve",
        author: "user",
        thread,
        ts: daysAgo(21),
      });
      await openPage(page, served.url);
      if (route === "key") await undo(page);
      else
        await sending(page, "the withdrawal", async () =>
          (await panelControl(page, "command:history.undo")).click(),
        );
      expect(await undone(served)).toEqual([resolve.id]);
      await expect(page.locator(".lf-live")).toHaveText(
        "Undone: resolved “Feeder” 21d ago",
      );
      // The thread opens in its card beside its passage, as any route to it opens it.
      await expect(marginCard(page, thread!)).toBeInViewport();
    });
  }

  test("undo takes a comment back without opening its thread", async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE, {
      events: [commentOn("p3", "About this bit.", "Paragraph 3.")],
    });
    const [comment] = await threadIds(served);
    await openPage(page, served.url);
    await page.evaluate((id) => {
      const win = window as Window & { lfOpened?: boolean };
      win.lfOpened = false;
      new MutationObserver(() => {
        if (document.querySelector(`.lf-page-thread[data-lf-thread="${id}"]`))
          win.lfOpened = true;
      }).observe(document.documentElement, { subtree: true, childList: true });
    }, comment!);
    await undo(page);
    await expect(page.locator(".lf-live")).toContainText("Undone: commented");
    await roundTrip(page);
    expect(await undone(served)).toEqual([comment]);
    expect(
      await page.evaluate(() => (window as Window & { lfOpened?: boolean }).lfOpened),
      "the press opened the thread it was taking back",
    ).toBe(false);
    expect(await page.evaluate(() => [scrollY, location.hash])).toEqual([0, ""]);
  });
});

test.describe("what Undo says", () => {
  test("undo names what it takes and how long ago in a fresh tab", async ({
    page,
    serve,
  }) => {
    const served = await serve(UNDO_PAGE, { comments: 1 });
    const [comment] = await threadIds(served);
    await served.appendEvent({
      kind: "thread_title",
      author: "agent",
      thread: comment,
      title: "Rollout safety",
    });
    await served.appendEvent({
      kind: "resolve",
      author: "user",
      thread: comment,
      ts: daysAgo(21),
    });
    await openPage(page, served.url);
    let row = await panelControl(page, "command:history.undo");
    await expect(row.locator(".lf-fp-label")).toHaveText(
      "Undo: resolved “Rollout safety”",
    );
    await expect(row.locator(".lf-fp-value")).toHaveText("21d ago");
    await sending(page, "the withdrawal", () => row.click());
    await expect(page.locator(".lf-live")).toHaveText(
      "Undone: resolved “Rollout safety” 21d ago",
    );

    await choose(served);
    await told(page);
    row = await panelControl(page, "command:history.undo");
    await expect(row.locator(".lf-fp-label")).toHaveText("Undo: recorded “choose”");
    await expect(row.locator(".lf-fp-value")).toHaveText("just now");

    // A comment's words run past the row's line: they stand on it cut, beside the age,
    // and the row stands as tall as the menu's one-line rows.
    await served.postEvent({
      kind: "comment",
      revision: 1,
      text: "MIGRATE THE WORKER POOL BEFORE THE MAY WINDOW CLOSES, WHATEVER HAPPENS.",
      anchor: { quote: "Second paragraph of the note." },
    });
    await told(page);
    row = await panelControl(page, "command:history.undo");
    const label = row.locator(".lf-fp-label");
    await expect(label).toHaveText(
      "Undo: commented “MIGRATE THE WORKER POOL BEFORE THE MAY WINDOW…”",
    );
    await expect(row.locator(".lf-fp-value")).toHaveText("just now");
    expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    const about = await panelControl(page, "about");
    expect((await row.boundingBox())!.height).toBe((await about.boundingBox())!.height);
  });

  test("the undo row's age follows the clock while the page stays open", async ({
    page,
    serve,
  }) => {
    // The agent has answered the thread the user resolves, so nothing is owed whose next
    // change the page would ask the server about instead.
    const served = await serve(UNDO_PAGE, { comments: 1 });
    const resolvedAt = Date.now();
    const [comment] = await threadIds(served);
    await appendAgentReply(served, comment!, "Done.", { responds: comment! });
    await served.appendEvent({
      kind: "resolve",
      author: "user",
      thread: comment,
      ts: new Date(resolvedAt).toISOString(),
    });
    await openPage(page, served.url);
    const age = (await panelControl(page, "command:history.undo")).locator(
      ".lf-fp-value",
    );
    // A reading would set the page's clock back to the server's time.
    await page.route("**/api/state*", refuse);
    const askedBefore = (await readTraffic(page)).asked;
    for (const [minutes, words] of [
      [0, "just now"],
      [5, "5m ago"],
    ] as const) {
      await page.clock.setFixedTime(resolvedAt + minutes * 60_000);
      await ticked(page);
      await expect(age).toHaveText(words);
    }
    expect((await readTraffic(page)).asked).toBe(askedBefore);
  });

  test("an undo tints what it took back and its notice waits for the next input", async ({
    page,
    serve,
  }) => {
    const served = await serve(FAR_CHOICE_PAGE);
    await choose(served);
    await page.clock.install();
    await openPage(page, served.url);
    // The tint runs on the document's own time, which the page's clock doesn't hold, so
    // hold it until it is read.
    await holdMotion(page);
    await undo(page);
    const picks = page.locator("#picks");
    await expect(picks).toBeInViewport();
    // Rows and all: each row paints its own ground over the box's.
    await expect
      .poll(() =>
        picks.evaluate((box) =>
          [box, ...box.querySelectorAll("lf-option")].every((part) =>
            part
              .getAnimations()
              .some((played) =>
                (played.effect as KeyframeEffect)
                  .getKeyframes()
                  .some((frame) => "backgroundColor" in frame),
              ),
          ),
        ),
      )
      .toBe(true);
    await page.evaluate(() =>
      (window as HeldMotionWindow)
        .__lfHeld!.slice()
        .forEach((motion) => motion.finish()),
    );
    const said = "Undone: recorded “choose”";
    await expectPanelSays(page, said);
    await page.clock.runFor((await renderFloatingPanel.call("noticeMs", page)) + 1000);
    await expectPanelSays(page, said);
    await page.keyboard.press("Shift");
    await expectPanelSays(page, said, false);
  });
});

test.describe("choices", () => {
  const selected = "lf-option[selected]";

  test("a bare z takes nothing back and undo still does", async ({ page, serve }) => {
    // The bare press comes while ⌘Z would be taken, so an undo bound to `z` would take
    // the pick; ⌘Z's withdrawal lands behind anything the `z` sent.
    const served = await serve(UNDO_PAGE);
    await openPage(page, served.url);
    await sending(page, "the pick", () => page.locator("#opt-a").click());
    const picked = (await actions(served)).at(-1)!;
    await focus.call("releaseFocus", page);
    await undoOffered(page);

    await page.keyboard.press("z");
    await expect(page.locator(selected)).toHaveAttribute("id", "opt-a");

    await undo(page);
    await expect(page.locator(selected)).toHaveAttribute("id", "opt-b");
    expect(await undone(served)).toEqual([picked.id]);
  });

  test("undo takes a gesture in view at once whatever the agent has received", async ({
    page,
    serve,
  }) => {
    const served = await serve(UNDO_PAGE);
    const choice = await choose(served);
    await served.appendEvent({
      kind: "delivery",
      author: "page",
      attention: false,
      events: [choice.id],
      phase: "opened",
      session: "show-then-take",
      turn: "turn-1",
    });
    await openPage(page, served.url);
    await undo(page);
    expect(await undone(served)).toEqual([choice.id]);
  });

  test("undo takes a choice out of view then travels to it", async ({
    page,
    serve,
  }) => {
    // As no navigation: the address keeps no fragment and Back adds no step.
    const served = await serve(FAR_CHOICE_PAGE);
    const choice = await choose(served);
    await openPage(page, served.url);
    const picks = page.locator("#picks");
    await expect(picks).not.toBeInViewport();
    const address = () => page.evaluate(() => [location.hash, history.length]);
    const before = await address();
    await undo(page);
    expect(await undone(served)).toEqual([choice.id]);
    await expect(picks).toBeInViewport();
    await expect(picks).toBeFocused();
    await expect(page.locator(selected)).toHaveAttribute("id", "opt-b");
    expect(await address()).toEqual(before);
  });

  for (const inThread of [false, true]) {
    test(`undo reveals the choice inside a closed disclosure ${
      inThread ? "in a thread" : "on the page"
    }`, async ({ page, serve }) => {
      const choice = `<details id="fold" open><summary>Store</summary>
<lf-group id="stores" label="Which store?"><h3 id="heading">Which store?</h3>
<lf-options id="picks"><lf-option id="redis">Redis</lf-option>
<lf-option id="cookie">Cookie</lf-option></lf-options></lf-group></details>`;
      const served = await serve(
        leafPage("Undo", `<h1 id="h">Review</h1>${inThread ? "" : choice}`),
      );
      const thread = inThread
        ? await appendComment(served, choice, { author: "agent" })
        : null;
      await openPage(page, served.url);
      if (thread) await openPanelThread(page, thread);
      await sending(page, "the choice", () => page.locator("#redis").click());
      await expect(page.locator("#redis[selected]")).toHaveCount(1);
      await page.locator("#fold summary").click();
      const fold = page.locator("#fold");
      await expect(fold).toHaveJSProperty("open", false);
      const before = await page.evaluate(() => history.length);
      await undo(page);
      await expect(fold).toHaveJSProperty("open", true);
      await expect(page.locator("#picks")).toBeFocused();
      await expect(page.locator("#picks")).toBeInViewport();
      await expect(page.locator("#redis[selected]")).toHaveCount(0);
      expect(await page.evaluate(() => history.length)).toBe(before);
    });
  }

  test("undo pressed as a walk starts reads the page its scroll leaves", async ({
    page,
    serve,
  }) => {
    // Before the walk's scroll has drawn a frame, the press reads the page that scroll
    // leaves, where the choice is out of view, so it takes the choice and goes to it.
    const served = await serve(FAR_CHOICE_PAGE);
    await appendComment(served, "Is the opening right?", {
      author: "agent",
      anchor: { element: "p0" },
    });
    const choice = await choose(served);
    await openPage(page, served.url);
    const picks = page.locator("#picks");
    await picks.scrollIntoViewIfNeeded();
    await undoOffered(page);
    await sending(page, "the withdrawal", () =>
      heldFrames(page, async () => {
        await page.keyboard.press("Shift+t");
        await page.keyboard.press("ControlOrMeta+z");
      }),
    );
    expect(await undone(served)).toEqual([choice.id]);
    await expect(picks).toBeFocused();
    await scrollSettled(page);
    await expect(picks).toBeInViewport();
  });

  test("undo as Escape closes a view over the choice takes it where it stands", async ({
    page,
    serve,
  }) => {
    const served = await serve(NEAR_CHOICE_PAGE);
    const question = await appendComment(served, "Can the mounts wait?");
    await appendAgentReply(
      served,
      question,
      Array<string>(10)
        .fill("A long answer that fills the thread view. ".repeat(5))
        .join("\n\n"),
    );
    const choice = await choose(served);
    await openPage(page, served.url);
    await openThreads(page);
    await page
      .locator(`${panelView("threads")} .lf-fp-thread`)
      .first()
      .click();
    await panelSettled(page, true, "thread");
    // The first Escape leaves the reply box for its thread; the second closes the view.
    await page.keyboard.press("Escape");
    await undoOffered(page);
    await sending(page, "the withdrawal", async () => {
      await page.keyboard.press("Escape");
      await page.keyboard.press("ControlOrMeta+z");
    });
    expect(await undone(served)).toEqual([choice.id]);
    await expect(page.locator(selected)).toHaveAttribute("id", "opt-b");
    expect(await page.evaluate(() => [scrollY, location.hash])).toEqual([0, ""]);
  });

  test("a second undo while the first is on its way takes the gesture before", async ({
    page,
    serve,
  }) => {
    const served = await serve(NEAR_CHOICE_PAGE);
    const older = await choose(served, "opt-a");
    const newer = await choose(served, "opt-b");
    await openPage(page, served.url);
    await undoOffered(page);
    const held = await holdMatching(page, () => true);
    await page.keyboard.press("ControlOrMeta+z");
    const withdrawal = await held.next();
    await expect(page.locator("#opt-a")).toHaveAttribute("selected", "");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator("#opt-a")).not.toHaveAttribute("selected", "");
    await held.release();
    await withdrawal.continue();
    await roundTrip(page);
    expect(await undone(served)).toEqual([newer.id, older.id]);
  });

  test("undo walks back through gestures rather than toggling one", async ({
    page,
    serve,
  }) => {
    const served = await serve(UNDO_PAGE);
    await openPage(page, served.url);
    const body = page.locator("lf-draft .lf-draft-body");
    const authored = await body.innerText();
    expect(authored).toContain("\n\n");

    await draftControl(page, "edit", "note-cli").click();
    await writeField(page.locator("lf-draft leaf-text"), "Rewritten.");
    await page.keyboard.press("Meta+Enter");
    await roundTrip(page);
    await expect(body).toHaveText("Rewritten.");
    await page.locator("#opt-a").click();
    await roundTrip(page);
    await expect(page.locator(selected)).toHaveAttribute("id", "opt-a");

    await undo(page);
    await expect(page.locator(selected)).toHaveAttribute("id", "opt-b");
    await undo(page);
    // `toHaveText` collapses the blank line the authored text is here to bring back.
    await expect(body).toHaveText(authored);
    expect(await body.innerText()).toBe(authored);
    // Nothing in the log claims the user chose opt-b or typed the authored draft.
    const [edit, pick, ...rest] = await actions(served);
    expect(rest).toEqual([]);
    expect([edit, pick].map((event) => [event!["verb"], event!["detail"]])).toEqual([
      ["edit", { value: "Rewritten." }],
      ["choose", { value: ["opt-a"] }],
    ]);
    expect(await undone(served)).toEqual([pick!.id, edit!.id]);
  });
});

test.describe("board moves", () => {
  test("undo puts a card back where the version had it", async ({ page, serve }) => {
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.baseUrl);
    await moveCard(page, "card-baffle", "ArrowRight");
    await roundTrip(page);
    await expect(page.locator("#col-done #card-baffle")).toHaveCount(1);

    await undo(page);
    await expect(page.locator("#col-todo #card-baffle")).toHaveCount(1);
    // Second of the two, as the version wrote it, not merely back on the list, with the
    // grip the user was on still under their hands.
    expect(await cardsIn(page, "col-todo")).toEqual(["card-heater", "card-baffle"]);
    await expect(page.locator("#card-baffle .lf-grip")).toBeFocused();
    const [moved, ...rest] = await actions(served);
    expect(rest).toEqual([]);
    expect(moved!["detail"]).toEqual({
      unit: "card-baffle",
      value: "col-done",
      rank: expect.stringMatching(/^[0-9a-z]*[1-9a-z]$/),
    });
    expect(await undone(served)).toEqual([moved!.id]);
  });

  test("undo takes back a move a version wrote in", async ({ page, serve }) => {
    // The state a move is taken back to is what this version's markup arrived showing,
    // so the press withdraws the move and the card stays where v2 authors it.
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.baseUrl);
    await moveCard(page, "card-baffle", "ArrowRight");
    await roundTrip(page);
    await undoOffered(page);

    const card =
      '<lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>';
    const done = '<lf-column id="col-done" label="Done">';
    await served.publish(
      2,
      BOARD_PAGE.replace(card, "").replace(done, `${done}${card}`),
      "carried",
    );
    await waitForRevision(page, 2);
    await expect(page.locator("#col-done #card-baffle")).toHaveCount(1);
    await undo(page);
    await told(page);
    expect(await undone(served)).toHaveLength(1);
    await expect(page.locator("#col-done #card-baffle")).toHaveCount(1);
  });

  test("undo takes the move the log has not taken yet", async ({ page, serve }) => {
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.url);
    await moveCard(page, "card-heater", "ArrowRight");
    await roundTrip(page);
    await undoOffered(page);

    const held = await holdMatching(page, () => true);
    await moveCard(page, "card-baffle", "ArrowRight");
    const move = await held.next();
    await undoOffered(page);
    await page.keyboard.press("ControlOrMeta+z");
    // The press shows its result at once; the undo waits behind the move it names.
    await expect(page.locator("#col-todo #card-baffle")).toHaveCount(1);
    expect(
      (await readTraffic(page)).sends,
      "the press sent a withdrawal before the log had what it withdraws",
    ).toBe(2);

    await move.continue();
    await held.release();
    await roundTrip(page);
    // The older move still stands, where taking back the wrong gesture would have
    // reversed it.
    await expect(page.locator("#col-todo #card-baffle")).toHaveCount(1);
    await expect(page.locator("#col-done #card-heater")).toHaveCount(1);
    expect(await undone(served)).toHaveLength(1);
  });
});

test.describe("suggestions", () => {
  test("undo returns a recordless decision to undecided", async ({ page, serve }) => {
    const served = await serve(SUGGESTION_PAGE);
    await openPage(page, served.url);
    await appendComment(served, "this one matters", {
      anchor: { quote: "Refill every feeder each morning." },
    });
    const marked = () => painted(page, "lf-mark");
    await expect.poll(marked).not.toBe("");
    const mark = await marked();
    const old = page.locator("#sug-refill lf-old");
    const accept = marginControl(page, "suggestion:sug-refill", "accept");
    await expect(old).toBeVisible();
    await expectQuestionsAnswered(page, "0/3");

    await accept.click();
    await roundTrip(page);
    await expect(old).toBeHidden();
    await expectQuestionsAnswered(page, "1/3");
    // The sentence left the page with the decision, so the mark goes with it.
    await expect.poll(marked).toBe("");
    await expect(marginControl(page, "suggestion:sug-refill", "undo")).toBeFocused();

    await undo(page);
    await expect(old).toBeVisible();
    await expect(accept).toHaveAttribute("aria-label", /^Accept the suggested change/);
    await expectQuestionsAnswered(page, "0/3");
    await expect.poll(marked).toBe(mark);
    await expect(accept).toBeFocused();
    await expect(accept).toHaveCount(1);
    const [accepted, ...rest] = await actions(served);
    expect(rest).toEqual([]);
    expect(accepted!["detail"]).toEqual({ outcome: "accept" });
    expect(await undone(served)).toEqual([accepted!.id]);
  });

  test("a held suggestion delivery does not reclaim focus", async ({ page, serve }) => {
    const held = await holdMatching(page, () => true);
    const served = await serve(SUGGESTION_PAGE);
    await openPage(page, served.url);
    await marginControl(page, "suggestion:sug-refill", "accept").click();
    const decision = await held.next();
    await expect(marginControl(page, "suggestion:sug-refill", "undo")).toBeFocused();

    const elsewhere = page.locator(".lf-fp-icon");
    await elsewhere.focus();
    await decision.continue();
    await held.release();
    await roundTrip(page);
    await expect(elsewhere).toBeFocused();
  });

  test("undo leaves a user located elsewhere where they are", async ({
    page,
    serve,
  }) => {
    const served = await serve(SUGGESTION_PAGE);
    await openPage(page, served.url);
    await marginControl(page, "suggestion:sug-refill", "accept").click();
    await roundTrip(page);
    await focus.call("releaseFocus", page);
    await undo(page);
    await expect(page.locator("#sug-refill lf-old")).toBeVisible();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
      true,
    );
  });

  test("undo preserves the independent decision inside a change", async ({
    page,
    serve,
  }) => {
    const nestedSuggestion = SUGGESTION_PAGE.replace(
      "<lf-new>Switch the north feeder to thistle in autumn.</lf-new>",
      "<lf-new>Switch the north feeder to thistle in autumn." +
        '<lf-group id="blend-decision" label="Which seed blend?"><h2 id="blend-decision-h">Which seed blend?</h2>' +
        '<lf-options id="blend">' +
        '<lf-option id="blend-nyjer">Nyjer only</lf-option>' +
        '<lf-option id="blend-mixed">Mixed thistle</lf-option>' +
        "</lf-options></lf-group></lf-new>",
    )
      .replace('<p id="insert">', '<div id="insert">')
      .replace("</lf-suggestion></p>\n<lf-board", "</lf-suggestion></div>\n<lf-board");
    const served = await serve(nestedSuggestion);
    await openPage(page, served.url);
    const selected = page.locator("lf-option[selected]");
    const original = (await page.locator("#sug-thistle lf-options").elementHandle())!;
    try {
      await page.locator("#blend-mixed").click();
      await roundTrip(page);
      await expect(selected).toHaveAttribute("id", "blend-mixed");

      const accept = marginControl(page, "suggestion:sug-thistle", "accept");
      await accept.click();
      await roundTrip(page);
      await undo(page);

      await expect(
        page.locator("#sug-thistle lf-old, #sug-thistle lf-new"),
      ).toHaveCount(1);
      await expect(accept).toHaveAttribute(
        "aria-label",
        /^Accept the suggested change/,
      );
      expect(
        await original.evaluate(
          (node) => node === document.querySelector("#sug-thistle lf-options"),
        ),
      ).toBe(true);
      await expect(selected).toHaveAttribute("id", "blend-mixed");
    } finally {
      await original.dispose();
    }
  });
});
