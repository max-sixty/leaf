/** Real-browser tests for ⌘Z presentation, viewport travel, focus return, disclosures,
 *  WAAPI tint, and suggestion DOM. Pure state-machine, clock-age, key-binding, and
 *  in-flight protocol cases live in `tests/runtime/outbox-undo.test.mjs` and
 *  `tests/runtime/undo-keys.test.mjs`. */
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  commentOn,
  marginControl,
  openPanelThread,
  openThreads,
  painted,
  undo,
  undoOffered,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { BOARD_PAGE, SUGGESTION_PAGE, UNDO_PAGE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE, type ServedPage } from "../../harness/serve.ts";
import {
  expectPanelSays,
  heldFrames,
  type HeldMotionWindow,
  holdMatching,
  holdMotion,
  openPage,
  panelControl,
  panelSettled,
  panelView,
  roundTrip,
  scrollSettled,
  sending,
  told,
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
const threadIds = async (served: ServedPage) =>
  (await served.readEvents())
    .filter((event) => event.kind === "comment")
    .map((event) => String(event.id));

test.describe("threads and messages", () => {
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

  test("undo by key takes an old resolve out of view then opens its thread", async ({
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
    await undo(page);
    expect(await undone(served)).toEqual([resolve.id]);
    await expect(page.locator(".lf-live")).toHaveText(
      "Undone: resolved “Feeder” 21d ago",
    );
    // The thread opens in its card beside its passage, as any route to it opens it.
    await expect(marginCard(page, thread!)).toBeInViewport();
  });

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
      "Undo resolved “Rollout safety”",
    );
    await expect(row.locator(".lf-fp-value")).toHaveText("21d ago");
    await sending(page, "the withdrawal", () => row.click());
    await expect(page.locator(".lf-live")).toHaveText(
      "Undone: resolved “Rollout safety” 21d ago",
    );

    await choose(served);
    await told(page);
    row = await panelControl(page, "command:history.undo");
    await expect(row.locator(".lf-fp-label")).toHaveText("Undo recorded “choose”");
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
      "Undo commented “MIGRATE THE WORKER POOL BEFORE THE MAY WINDOW…”",
    );
    await expect(row.locator(".lf-fp-value")).toHaveText("just now");
    expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    const about = await panelControl(page, "about");
    expect((await row.boundingBox())!.height).toBe((await about.boundingBox())!.height);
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
