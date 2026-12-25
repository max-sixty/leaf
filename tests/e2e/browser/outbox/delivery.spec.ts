/** How gestures reach the log and what the page draws while and after they do. */
import type { Page, Route } from "playwright/test";
import type * as Gestures from "../../../in_page/gestures.ts";
import { openPanelThread, undo, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { BOARD_PAGE, SUGGESTION_PAGE } from "../../harness/pages.ts";
import type { ServedPage } from "../../harness/serve.ts";
import {
  availableCommands,
  draftControl,
  expectPanelSays,
  fetchWholeState,
  holdMatching,
  openPage,
  readTraffic,
  refuse,
  rendered,
  roundTrip,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { cutOff, heardDraft, heardDraftSettled } from "../drafts/helpers.ts";
import { suggestionControl, widgetFixture } from "../projection/helpers.ts";
import { focus } from "../reactions/helpers.ts";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  widgetFiles,
} from "../threads/support.ts";
import {
  act,
  actions,
  cardsIn,
  failReadingCommit,
  injected,
  moveCard,
  movedUnits,
  moveElsewhere,
  outbox,
  outcomes,
  refuseGesture,
  sentBy,
  undone,
  UNDO_PAGE,
  undoOffered,
} from "./helpers.ts";

test.use({ watchShifts: false });

const gestures = inPage<typeof Gestures>("tests/in_page/gestures.js");
const decided = (page: Page, suggestion: string) =>
  page.locator(`#${suggestion}[data-lf-state="accept"]`);
const consoleSays = (page: Page, words: string) =>
  page.waitForEvent("console", (message) => message.text().includes(words));

/** Have the server take a held gesture while its answer stays held. */
async function acceptUnanswered(route: Route) {
  const answer = await route.fetch();
  const { state } = (await answer.json()) as {
    state: { events: { id: string; attempt?: string }[] };
  };
  const { attempt } = sentBy(route);
  const event = state.events.find((candidate) => candidate.attempt === attempt);
  if (!event) throw new Error("the server's answer holds no such attempt");
  return { answer, event };
}

test.describe("answers and retries", () => {
  test("an action response accounts for its gesture without a follow-up poll", async ({
    page,
    serve,
  }) => {
    // With every later read cut off, coverage can only come from the POST's answer, and
    // the press names the newest gesture rather than the stale one before it.
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.url);
    const body = page.locator("body");
    await moveCard(page, "card-heater", "ArrowRight");
    await roundTrip(page);
    await expect(body).toHaveAttribute("data-lf-applied", "1");

    await page.route("**/api/state*", refuse);
    await moveCard(page, "card-baffle", "ArrowRight");
    await roundTrip(page);
    await expect(body).toHaveAttribute("data-lf-applied", "2");
    await expect(page.locator("#col-done #card-baffle")).toHaveCount(1);
    await sending(page, "the withdrawal", () => page.keyboard.press("ControlOrMeta+z"));
    await expect(body).toHaveAttribute("data-lf-applied", "3");
    await expect(page.locator("#col-todo #card-baffle")).toHaveCount(1);
    await expect(page.locator("#col-done #card-heater")).toHaveCount(1);
  });

  test("one supplied attempt cannot name two queued actions", async ({
    page,
    serve,
  }) => {
    // Accounting the first by token alone would resolve both callers with the first
    // event and discard the second before it reached the server.
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.url);
    expect(
      await outbox.call(
        "move",
        page.locator("#sprint"),
        [
          ["card-heater", "col-done", "0i"],
          ["card-baffle", "col-done", "0i"],
        ],
        "one-attempt-two-actions",
        false,
      ),
    ).toEqual([true, false]);
    expect(await outbox.call("moved", page)).toEqual(["card-heater"]);
    await roundTrip(page);
    expect(await movedUnits(served)).toEqual(["card-heater"]);
    expect((await readTraffic(page)).sends).toBe(1);
    await expectPanelSays(page, "is already in use");
  });

  test("a server that cannot take a gesture yet says so and keeps it", async ({
    page,
    serve,
  }) => {
    // `503` with a plain-text body, as a container host answers while none is free, is a
    // wait the user is told about, not an answer the page couldn't read.
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.url);
    let busy = true;
    const refused: string[] = [];
    await page.route("**/api/event", (route) => {
      if (!busy) return route.continue();
      refused.push(sentBy(route).attempt);
      return route.fulfill({
        status: 503,
        body: "There is no Container instance available at this time.",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
      });
    });
    await moveCard(page, "card-baffle", "ArrowRight");
    await expect.poll(() => refused.length).toBeGreaterThanOrEqual(2);
    await expectPanelSays(page, "Update not through yet");
    expect(new Set(refused).size).toBe(1);

    busy = false;
    await roundTrip(page);
    expect(await movedUnits(served)).toEqual(["card-baffle"]);
    await expect(page.locator("#col-done #card-baffle")).toHaveCount(1);
    await consumeBrowserErrors(page, httpErrorConsole(503));
  });

  test("poll-proven acceptance advances past a hung post response", async ({
    page,
    serve,
  }) => {
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.url);
    const held = await holdMatching(page, () => true);
    await moveCard(page, "card-baffle", "ArrowRight");
    const first = await held.next();
    await moveCard(page, "card-heater", "ArrowRight");
    expect(held.pending).toBe(0);
    // The server appends the first and its browser answer stays unresolved. The read the
    // append prompts accounts for it, and the second goes out.
    const { answer } = await acceptUnanswered(first);
    const second = await held.next();
    expect(sentBy(second).attempt).not.toBe(sentBy(first).attempt);
    await first.fulfill({ response: answer });
    const answered = page.waitForResponse(
      (response) =>
        response.url().includes("/api/event") &&
        response.request() === second.request(),
    );
    await second.continue();
    await answered;
    await held.release();
    expect(await movedUnits(served)).toEqual(["card-baffle", "card-heater"]);
    await expect(page.locator("#col-done #card-baffle")).toHaveCount(1);
    await expect(page.locator("#col-done #card-heater")).toHaveCount(1);
  });

  test("a lost accepted response keeps later gestures in order", async ({
    page,
    serve,
  }) => {
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.url);
    const requests: ReturnType<typeof sentBy>[] = [];
    let accepted = 0;
    await page.route("**/api/state*", refuse);
    await page.route("**/api/event", async (route) => {
      requests.push(sentBy(route));
      if (requests.length > 1) return route.continue();
      accepted = (await route.fetch()).status();
      return refuse(route);
    });
    const lost = page.waitForEvent("requestfailed", (request) =>
      request.url().includes("/api/event"),
    );
    await moveCard(page, "card-baffle", "ArrowRight");
    await lost;
    await moveCard(page, "card-heater", "ArrowRight");
    await expect.poll(() => requests.length).toBe(3);
    await roundTrip(page);

    expect(accepted).toBe(200);
    expect(requests.map(({ detail }) => detail!["unit"])).toEqual([
      "card-baffle",
      "card-baffle",
      "card-heater",
    ]);
    const [first, retried, later] = requests.map(({ attempt }) => attempt);
    expect(retried).toBe(first);
    expect(later).not.toBe(first);
    expect(await movedUnits(served)).toEqual(["card-baffle", "card-heater"]);
    await expect(page.locator("#col-done #card-baffle")).toHaveCount(1);
    await expect(page.locator("#col-done #card-heater")).toHaveCount(1);

    await undo(page);
    await expect(page.locator("#col-done #card-baffle")).toHaveCount(1);
    await expect(page.locator("#col-todo #card-heater")).toHaveCount(1);
  });
});

test.describe("a complete read that accounts for a held gesture", () => {
  test("projects newer same-widget news before release", async ({ page, serve }) => {
    // Accounting ends the first gesture's delivery, so the page abandons its POST rather
    // than letting its older answer land afterwards.
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.url);
    const held = await holdMatching(page, () => true);
    await moveCard(page, "card-heater", "ArrowRight");
    const move = await held.next();
    // Reads held until the second move is appended, so one complete state carries both.
    const cut = await cutOff(page);
    await acceptUnanswered(move);
    await moveElsewhere(served, "card-baffle");
    cut.restore();
    await told(page);
    await roundTrip(page);
    expect(await cardsIn(page, "col-done")).toEqual(["card-baffle", "card-heater"]);
    await undoOffered(page);
    expect(await movedUnits(served)).toEqual(["card-heater", "card-baffle"]);
  });

  test("applies the undo that arrived with it", async ({ page, serve }) => {
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.url);
    const held = await holdMatching(page, () => true);
    await moveCard(page, "card-heater", "ArrowRight");
    const move = await held.next();
    const cut = await cutOff(page);
    const { answer, event } = await acceptUnanswered(move);
    served.appendEvent({ kind: "undo", author: "user", undoes: event.id });
    cut.restore();
    await told(page);
    cut.cut();
    await expect(page.locator("#col-todo #card-heater")).toHaveCount(1);
    await expect(page.locator("#col-done #card-heater")).toHaveCount(0);
    await undoOffered(page, false);
    await move.fulfill({ response: answer });
  });

  test("does not repaint an already undone settlement", async ({ page, serve }) => {
    // The live region can retain the admitted decision's announcement, so read the
    // suggestion and the undo offer themselves.
    const served = await serve(SUGGESTION_PAGE);
    await openPage(page, served.url);
    const cut = await cutOff(page);
    const accept = suggestionControl(page, "sug-refill", "accept");
    await expect(accept).not.toHaveAttribute("aria-disabled", "true");
    const held = await holdMatching(page, () => true);
    await accept.click();
    const settlement = await held.next();
    const { answer, event } = await acceptUnanswered(settlement);
    served.appendEvent({ kind: "undo", author: "user", undoes: event.id });
    cut.restore();
    await told(page);
    cut.cut();
    const suggestion = page.locator("#sug-refill");
    const old = suggestion.locator("lf-old");
    await expect(suggestion).not.toHaveAttribute("aria-busy", "true");
    await expect(suggestion).not.toHaveAttribute("data-lf-state", "accept");
    await expect(old).toBeVisible();
    await undoOffered(page, false);
    await settlement.fulfill({ response: answer });
    await roundTrip(page);
    await rendered(page);
    expect(await suggestion.getAttribute("data-lf-state")).not.toBe("accept");
    expect(await old.isVisible()).toBe(true);
    await undoOffered(page, false);
  });

  test("keeps a newer decision an older settlement cannot repaint", async ({
    page,
    serve,
  }) => {
    const served = await serve(SUGGESTION_PAGE);
    await openPage(page, served.url);
    const held = await holdMatching(page, () => true);
    await suggestionControl(page, "sug-refill", "accept").click();
    const settlement = await held.next();
    const cut = await cutOff(page);
    const { answer } = await acceptUnanswered(settlement);
    await act(served, "sug-refill", "decide", { outcome: "reject" });
    cut.restore();
    await told(page);
    cut.cut();
    const suggestion = page.locator("#sug-refill");
    const proposed = suggestion.locator("lf-new");
    await expect(suggestion).not.toHaveAttribute("aria-busy", "true");
    await expect(suggestion).toHaveAttribute("data-lf-state", "reject");
    await expect(suggestion.locator("lf-old")).toBeVisible();
    await expect(proposed).toBeHidden();
    expect(await outcomes(served)).toEqual([
      ["sug-refill", "accept"],
      ["sug-refill", "reject"],
    ]);
    await settlement.fulfill({ response: answer });
    await roundTrip(page);
    await rendered(page);
    expect(await suggestion.getAttribute("data-lf-state")).toBe("reject");
    expect(await proposed.isHidden()).toBe(true);
  });
});

test.describe("drafts", () => {
  test("a draft commit stages before deferred projection retries", async ({
    page,
    serve,
  }) => {
    // Closing the editor retries the projection it deferred, which must not paint the
    // remote words over the new ones before the outbox holds them.
    const served = await serve(UNDO_PAGE);
    await openPage(page, served.url);
    const held = await holdMatching(page, () => true);
    const draft = page.locator("#note-cli");
    const body = draft.locator(".lf-draft-body");
    await draftControl(page, "edit", "note-cli").click();
    await writeField(draft.locator("leaf-text"), "Local C");
    await act(served, "note-cli", "edit", { value: "Remote B" });
    await told(page);
    await expect(draft.locator("leaf-text")).toHaveJSProperty("value", "Local C");

    await page.keyboard.press("Meta+Enter");
    const commit = await held.next();
    await expect(body).toHaveText("Local C");
    expect(held.pending).toBe(0);
    await commit.continue();
    await roundTrip(page);
    await expect(body).toHaveText("Local C");
    expect((await actions(served)).map((event) => event["detail"])).toEqual([
      { value: "Remote B" },
      { value: "Local C" },
    ]);
  });

  test("an editor opened before the drafts read settles the save stays open", async ({
    browser,
    page: one,
    serve,
  }) => {
    // A tab hears another tab's save in two reads: the log's, which draws the saved
    // words, and its drafts', which settles the sent generation.
    const served = await serve(UNDO_PAGE);
    await openPage(one, served.url);
    const two = await openPage(await browser.newPage(), served.url);
    const context = "widget:edit:note-cli";

    await draftControl(one, "edit", "note-cli").click();
    await writeField(one.locator("lf-draft leaf-text"), "Rewritten.");
    await heardDraft(two, context, "Rewritten.");
    const drafts = await holdMatching(two, () => true, "**/api/drafts");
    await one.keyboard.press("Meta+Enter");
    await roundTrip(one);
    await expect(two.locator("lf-draft .lf-draft-body")).toHaveText("Rewritten.");

    await draftControl(two, "edit", "note-cli").click();
    const editor = two.locator("lf-draft leaf-text");
    await expect(editor).toBeFocused();
    await drafts.release();
    await heardDraftSettled(two, context);
    await told(two);
    await expect(editor).toHaveCount(1);
    await expect(editor).toHaveJSProperty("value", "Rewritten.");
    await expect(editor).toBeFocused();
  });
});

test.describe("presentation faults", () => {
  test("an accepted event is not retried when its state cannot render", async ({
    page,
    serve,
  }) => {
    // A failed response commit can't be repaired by re-posting its accepted attempt, so
    // semantic truth advances and the attempt is never posted again.
    const served = await serve(SUGGESTION_PAGE);
    await openPage(page, served.url);
    const fault = "injected accepted-state commit fault";
    const older = Promise.withResolvers<Route>();
    let reads: "hold" | "refuse" | "pass" = "hold";
    await page.route("**/api/state*", (route) => {
      if (reads === "pass") return route.continue();
      if (reads === "refuse") return refuse(route);
      reads = "refuse";
      older.resolve(route);
    });
    served.nudge();
    const stale = await older.promise;
    const staleAnswer = await stale.fetch();

    await suggestionControl(page, "sug-refill", "accept").click();
    await roundTrip(page);
    await undoOffered(page);

    const attempts: string[] = [];
    let faulted: string | undefined;
    let refusals = 0;
    await page.route("**/api/event", async (route) => {
      const { attempt, widget } = sentBy(route);
      if (!attempt) return route.continue();
      attempts.push(attempt);
      if (widget === "sug-in-card" && refusals === 0) {
        refusals += 1;
        return refuseGesture(route);
      }
      const { response, body } = await fetchWholeState<{ state: { reading: string } }>(
        route,
      );
      if (faulted === undefined) {
        // Fail the required reading commit after adoption, so the page holds the reading
        // that logs the attempt but never presents it.
        faulted = attempt;
        await failReadingCommit(page, body.state.reading, fault);
      }
      await route.fulfill({ status: response.status(), json: body });
    });
    const reported = consoleSays(page, fault);
    await suggestionControl(page, "sug-thistle", "accept").click();
    await reported;
    await expect(page.locator("#sug-thistle")).not.toHaveAttribute("aria-busy", "true");
    await expect(decided(page, "sug-thistle")).toHaveCount(1);

    const delivered = page.waitForResponse("**/api/state*");
    await stale.fulfill({ response: staleAnswer });
    await delivered;
    await page.title(); // let the stale response run before reading the undo surface
    expect((await readTraffic(page)).pending).not.toContain(faulted);
    await undoOffered(page);

    // A refusal of a later action restores its widget.
    await suggestionControl(page, "sug-in-card", "accept").click();
    await roundTrip(page);
    await expect(decided(page, "sug-in-card")).toHaveCount(0);

    // Once reads complete again, the refused action sends under a fresh attempt, whose
    // answer holds both accepted gestures, so ⌘Z takes the newest.
    reads = "pass";
    await told(page);
    await undoOffered(page);
    await suggestionControl(page, "sug-in-card", "accept").click();
    await roundTrip(page);
    expect(attempts.filter((attempt) => attempt === faulted)).toHaveLength(1);
    expect(refusals).toBe(1);
    expect(await outcomes(served)).toEqual([
      ["sug-refill", "accept"],
      ["sug-thistle", "accept"],
      ["sug-in-card", "accept"],
    ]);

    await undo(page);
    await expect(decided(page, "sug-refill")).toHaveCount(1);
    await expect(decided(page, "sug-thistle")).toHaveCount(1);
    await expect(decided(page, "sug-in-card")).toHaveCount(0);
    await expect(page.locator("#sug-in-card lf-old")).toBeVisible();
    const errors = await consumeBrowserErrors(page, fault, httpErrorConsole(400));
    expect(injected(errors)).toHaveLength(1);
  });

  test("a failed background presentation keeps the new undo authority", async ({
    page,
    serve,
  }) => {
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.url);
    await moveCard(page, "card-heater", "ArrowRight");
    await roundTrip(page);

    const fault = "injected background commit fault";
    let failed = false;
    // Routed before the append, which the page is told of as it lands.
    await page.route("**/api/state*", async (route) => {
      if (failed) return refuse(route);
      failed = true;
      const { response, body } = await fetchWholeState<{ reading: string }>(route);
      await failReadingCommit(page, body.reading, fault);
      await route.fulfill({ status: response.status(), json: body });
    });
    const reported = consoleSays(page, fault);
    const second = await moveElsewhere(served, "card-baffle");
    await reported;
    await roundTrip(page);
    const { accepted, committed } = await outbox.call("readings", page);
    expect(committed).not.toBe(accepted);

    await undo(page);
    expect(await undone(served)).toEqual([second.id]);
    await expect(page.locator("#col-done #card-heater")).toHaveCount(1);
    await expect(page.locator("#col-todo #card-baffle")).toHaveCount(1);
    expect(await consumeBrowserErrors(page, fault)).toHaveLength(1);
  });

  test("an optimistic presentation fault does not change the delivery result", async ({
    page,
    serve,
  }) => {
    const served = await serve(SUGGESTION_PAGE);
    await openPage(page, served.url);
    await page.route("**/api/state*", refuse);
    // The proposed deletion loses its quiet word once the suggestion is decided, which
    // only the widget's own optimistic paint changes before the log answers.
    await page.locator("#sug-refill lf-old").evaluate((target) => {
      const { removeChild } = target;
      target.removeChild = function <T extends Node>(node: T): T {
        if (node instanceof Element && node.classList.contains("lf-quiet")) {
          target.removeChild = removeChild;
          throw new Error("injected optimistic presentation fault");
        }
        return removeChild.call(this, node) as T;
      };
    });
    await sending(page, "the decision", () =>
      suggestionControl(page, "sug-refill", "accept").click(),
    );
    await expect(decided(page, "sug-refill")).toHaveCount(1);
    await expect(suggestionControl(page, "sug-refill", "undo")).toBeEnabled();
    expect(await outcomes(served)).toEqual([["sug-refill", "accept"]]);
    // One fault, one report, from the widget paint that raised it.
    expect(
      await consumeBrowserErrors(
        page,
        'leaf: <lf-suggestion id="sug-refill"> failed: injected optimistic presentation fault',
      ),
    ).toHaveLength(1);
  });
});

test.describe("undo while the page is busy", () => {
  /** Hold the read of another tab's accept of `sug-thistle` and of `append`'s news;
   *  answer it with the whole reading, whose newest undoable gesture is that accept. */
  async function holdCandidate(
    page: Page,
    served: ServedPage,
    append: () => Promise<unknown> | void,
  ) {
    const reads = await holdMatching(page, () => true, "**/api/state*");
    await append();
    const accepted = await act(served, "sug-thistle", "decide", { outcome: "accept" });
    const read = await reads.next();
    const { body: candidate } = await fetchWholeState<{
      reading: string;
      taken: number;
      browser: { views: Record<string, { undo: { event: { id: string } }[] }> };
    }>(read);
    expect(candidate.browser.views["1"]!.undo[0]!.event.id).toBe(accepted.id);
    return { accepted, candidate, read, reads };
  }

  test("a pointer drag stops the line offering the press it refuses", async ({
    page,
    serve,
  }) => {
    // On a quiet board nothing repaints between the pick-up and the drop, so the drag
    // itself must, and a card put down where it was picked up sends nothing to paint
    // after it.
    const served = await serve(BOARD_PAGE);
    await moveElsewhere(served, "card-heater");
    await openPage(page, served.url);
    const heater = page.locator("#col-done #card-heater");
    await expect(heater).toHaveCount(1);
    const grip = heater.locator(".lf-grip");
    await grip.focus();
    const undoKeys = async () => (await availableCommands(page))["history.undo"] ?? [];
    expect(await undoKeys()).toContain("Mod+z");
    const { sends } = await readTraffic(page);

    // The press lands on a control already focused, so it fires no focusin whose paint
    // could clear the offer. Alone in its column, the card reorders nothing.
    const box = (await grip.boundingBox())!;
    const x = Math.floor(box.x + box.width / 2);
    const y = Math.floor(box.y + box.height / 2);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 24, { steps: 8 });
    await gestures.waitFor("dragIsHeld", page);
    // Read once rather than retried: a later heartbeat repaints the line whatever this
    // drag did.
    expect(await undoKeys(), "⌘Z ran Undo for the length of a drag").not.toContain(
      "Mod+z",
    );
    await page.mouse.up();
    expect(await gestures.call("dragIsReleased", page)).toBe(true);
    expect(
      await undoKeys(),
      "the drop that sent nothing left ⌘Z running no Undo",
    ).toContain("Mod+z");
    expect((await readTraffic(page)).sends).toBe(sends);
    await expect(heater).toHaveCount(1);
  });

  test("undo waits while the candidate is applying then reads accepted truth", async ({
    page,
    serve,
  }) => {
    // The feed holds each new value's drawing, and with it the application of the
    // reading that brings the value, until `/feed-hold` answers.
    const served = await serve(
      SUGGESTION_PAGE.replace(
        '<h1 id="h">Feeder notes</h1>',
        '<h1 id="h">Feeder notes</h1><lf-feed id="feed" source="deployments"></lf-feed>',
      ),
      {
        files: {
          "page/registry.json": JSON.stringify({
            "lf-feed": {
              description: "A project-supplied feed that draws each value once it may.",
              attributes: {
                properties: { source: { type: "string" } },
                required: ["id", "source"],
              },
              content: "empty",
              inputs: {
                rows: {
                  contract: "deployment-rows",
                  source: "source",
                  property: "value",
                },
              },
              example: '<lf-feed id="feed-example" source="deployments"></lf-feed>',
            },
            $data: {
              contracts: {
                "deployment-rows": {
                  description: "Current deployment status rows.",
                  schema: { type: "array", items: { type: "object" } },
                },
              },
            },
          }),
          "page/widgets/lf-feed.js": widgetFixture("holding-feed"),
        },
      },
    );
    await served.setData("deployments", [{ key: "api", value: "Ready" }]);
    await openPage(page, served.url);
    await expect(page.locator("#feed output")).toContainText("Ready");
    await suggestionControl(page, "sug-refill", "accept").click();
    await roundTrip(page);
    const body = page.locator("body");
    const before = (await body.getAttribute("data-lf-reading"))!;
    const undos: unknown[] = [];
    page.on("request", (request) => {
      if (!request.url().includes("/api/event")) return;
      const sent = request.postDataJSON() as { kind: string; undoes?: string };
      if (sent.kind === "undo") undos.push(sent.undoes);
    });
    const drawings = await holdMatching(page, () => true, "**/feed-hold");
    const { accepted, candidate, read, reads } = await holdCandidate(page, served, () =>
      served
        .setData("deployments", [{ key: "api", value: "Draining" }])
        .then(() => undefined),
    );
    await read.fulfill({ json: candidate });
    const drawing = await drawings.next();
    await focus.call("releaseFocus", page);
    await page.keyboard.press("ControlOrMeta+z");
    await page.title();
    expect(undos).toEqual([]);

    // A required DOM write after the data's delivery, so accepted truth is already
    // published even though the application can't finish.
    const fault = "injected candidate commit fault";
    await failReadingCommit(page, candidate.reading, fault);
    const reported = consoleSays(page, fault);
    await drawing.fulfill({ status: 204 });
    await reported;
    await expect(body).toHaveAttribute("data-lf-reading", before);
    await expect(decided(page, "sug-thistle")).toHaveCount(1);
    expect(undos).toEqual([]);

    await undo(page);
    await expect(decided(page, "sug-thistle")).toHaveCount(0);
    expect(undos).toEqual([accepted.id]);
    await reads.release();
    expect(
      await consumeBrowserErrors(page, `leaf: State presentation failed: ${fault}`),
    ).toHaveLength(1);
  });

  test("undo takes back the applied head while a thread widget still prepares", async ({
    page,
    serve,
  }) => {
    // A reading counts as applied once its state and data stand, whatever its views have
    // still to draw.
    const served = await serve(SUGGESTION_PAGE, {
      files: widgetFiles(
        "lf-preparation",
        {
          description: "A reply whose presentation waits for its content.",
          attributes: { properties: {}, required: ["id"] },
          content: "markup",
          example: '<lf-preparation id="example"><p>Ready</p></lf-preparation>',
        },
        "pending-preparation.js",
      ),
    });
    await openPage(page, served.url);
    await suggestionControl(page, "sug-refill", "accept").click();
    await roundTrip(page);
    // Enough turns to fill the thread view, so the answer draws below the fold.
    const thread = appendComment(served, "Please add the supporting detail.");
    for (let turn = 0; turn < 6; turn += 1) {
      appendAgentReply(served, thread, `Turn ${turn} from the agent. `.repeat(6));
      appendUserReply(served, thread, `Turn ${turn} from the user. `.repeat(6));
    }
    await told(page);
    await openPanelThread(page, thread);
    const preparations = await holdMatching(page, () => true, "**/preparation-content");
    const { accepted, candidate, read, reads } = await holdCandidate(
      page,
      served,
      () => {
        appendAgentReply(served, thread, "Here is the detail.", {
          markup:
            '<lf-preparation id="detail">\n<p>Supporting detail</p></lf-preparation>',
        });
      },
    );
    await read.fulfill({ json: candidate });
    const preparation = await preparations.next();
    await waitUntilReady(page, candidate);
    await focus.call("releaseFocus", page);
    await undo(page);
    await expect(decided(page, "sug-thistle")).toHaveCount(0);
    expect(await undone(served)).toEqual([accepted.id]);
    await preparation.fulfill({ status: 204 });
    await reads.release();
  });
});
