/** What a refused gesture restores: the log and the gestures still in the outbox. */
import fs from "node:fs";
import path from "node:path";
import type { Route } from "playwright/test";
import type * as AdoptedState from "../../../in_page/adopted_state.ts";
import type * as Gestures from "../../../in_page/gestures.ts";
import { PANEL_THREAD, pageComment, undo, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { BOARD_PAGE } from "../../harness/pages.ts";
import { addTestWidgetPackage, leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  draftControl,
  fetchWholeState,
  holdMatching,
  openPage,
  pressDraftControl,
  readTraffic,
  refuse,
  roundTrip,
  told,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { cutOff } from "../drafts/helpers.ts";
import { INLINE_PAGE } from "../navigation/helpers.ts";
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
  refuseAndSettle,
  refuseGesture,
  sentBy,
  UNDO_PAGE,
} from "./helpers.ts";

test.use({ watchShifts: false });

const adoptedState = inPage<typeof AdoptedState>("tests/in_page/adopted_state.js");
const gestures = inPage<typeof Gestures>("tests/in_page/gestures.js");

test("a refused message cannot present before its thread reconciles", async ({
  page,
  serve,
}) => {
  // From the first task after the rejection publishes, a page that reads as presented no
  // longer draws the refused thread.
  const held = await holdMatching(page, () => true);
  const served = await serve(INLINE_PAGE);
  await openPage(page, served.url);
  const field = await pageComment(page);
  await writeField(field, "A message the server will refuse");
  await field.press("ControlOrMeta+Enter");
  const message = await held.next();
  await expect(page.locator(PANEL_THREAD)).toContainText(
    "A message the server will refuse",
  );
  await outbox.call("watchRejection", page, PANEL_THREAD);
  await message.fulfill({
    status: 200,
    json: { ok: false, final: true, error: "refused" },
  });
  await roundTrip(page);
  await outbox.waitFor("rejectionPresentation", page);
  const reading = await outbox.call("rejectionPresentation", page);
  expect(reading!.presented && reading!.shown, JSON.stringify(reading)).toBe(false);
  await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
});

test("a newer queued action survives an older refusal", async ({ page, serve }) => {
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  await moveCard(page, "card-heater", "ArrowRight");
  await roundTrip(page);

  await page.route("**/api/state*", refuse);
  const held = await holdMatching(page, () => true);
  await moveCard(page, "card-baffle", "ArrowRight");
  const first = await held.next();
  // The queued state is not a result, so it mints no margin record before acceptance.
  await expect(
    page.locator('[data-lf-margin-for="card-baffle"] [data-lf-behavior="status"]'),
  ).toHaveCount(0);
  await expect(page.locator("#col-done #card-baffle")).toHaveCount(1);

  // Reorder the same card twice while its move waits, each queued behind it.
  await moveCard(page, "card-baffle", "ArrowDown");
  expect(await cardsIn(page, "col-done")).toEqual(["card-heater", "card-baffle"]);
  expect((await readTraffic(page)).sends).toBe(2);
  await moveCard(page, "card-baffle", "ArrowUp");
  expect(await cardsIn(page, "col-done")).toEqual(["card-baffle", "card-heater"]);
  expect((await readTraffic(page)).sends).toBe(2);

  await refuseGesture(first);
  const second = await held.next();
  await second.continue();
  const third = await held.next();
  expect(
    new Set([first, second, third].map((route) => sentBy(route).attempt)).size,
  ).toBe(3);
  // The accepted second answer states "after heater", but the third gesture is still
  // unresolved and already painted "before heater".
  expect(await cardsIn(page, "col-done")).toEqual(["card-baffle", "card-heater"]);

  await third.continue();
  await held.release();
  await roundTrip(page);

  const details = (await actions(served)).map(
    (event) => event["detail"] as { unit: string; value: string; rank: string },
  );
  expect(details.map(({ unit, value }) => [unit, value])).toEqual([
    ["card-heater", "col-done"],
    ["card-baffle", "col-done"],
    ["card-baffle", "col-done"],
  ]);
  // Each queued send ranks the baffle on the side of the heater the user put it.
  const [heater, below, above] = details.map(({ rank }) => rank);
  expect(above! < heater! && heater! < below!, `${above} ${heater} ${below}`).toBe(
    true,
  );
  expect(await cardsIn(page, "col-done")).toEqual(["card-baffle", "card-heater"]);

  await undo(page);
  expect(await cardsIn(page, "col-done")).toEqual(["card-heater", "card-baffle"]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("refused recorded actions restore from the log and surviving outbox", async ({
  page,
  serve,
}) => {
  // A rollback snapshot of the second action would capture the optimistic first and
  // resurrect it once both are refused.
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  await moveCard(page, "card-heater", "ArrowRight");
  await roundTrip(page);

  await page.route("**/api/state*", refuse);
  const held = await holdMatching(page, () => true);
  for (const arrow of ["ArrowRight", "ArrowDown", "ArrowUp"])
    await moveCard(page, "card-baffle", arrow);
  expect((await readTraffic(page)).sends).toBe(2);

  let route = await held.next();
  for (let queued = 2; queued > 0; queued -= 1) {
    const { attempt } = sentBy(route);
    await refuseGesture(route);
    route = await held.next();
    expect(sentBy(route).attempt).not.toBe(attempt);
    expect(await cardsIn(page, "col-done")).toEqual(["card-baffle", "card-heater"]);
  }
  await refuseAndSettle(page, route);
  await expect(page.locator("#col-todo #card-baffle")).toHaveCount(1);
  await expect(page.locator("#col-done #card-heater")).toHaveCount(1);
  expect(await movedUnits(served)).toEqual(["card-heater"]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refused position reconciles the logged order of sibling units", async ({
  page,
  serve,
}) => {
  // Restoring only the refused card's authored index would overwrite its sibling's
  // logged reorder.
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  await moveCard(page, "card-baffle", "ArrowUp");
  await roundTrip(page);
  expect(await cardsIn(page, "col-todo")).toEqual(["card-baffle", "card-heater"]);

  await page.route("**/api/state*", refuse);
  const held = await holdMatching(page, () => true);
  await moveCard(page, "card-heater", "ArrowRight");
  await refuseAndSettle(page, await held.next());

  expect(await cardsIn(page, "col-todo")).toEqual(["card-baffle", "card-heater"]);
  expect(await movedUnits(served)).toEqual(["card-baffle"]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refused position restores the complete sibling order", async ({
  page,
  serve,
}) => {
  // The order derives from authored siblings and surviving winners, since the rejected
  // DOM can't supply it.
  const baffle =
    '<lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>';
  const served = await serve(
    BOARD_PAGE.replace(
      baffle,
      `${baffle}<lf-card id="card-third" label="Third card"><strong>Third card</strong></lf-card>`,
    ),
  );
  await moveElsewhere(served, "card-heater", "col-todo", "k");
  await openPage(page, served.url);
  const logged = ["card-baffle", "card-third", "card-heater"];
  expect(await cardsIn(page, "col-todo")).toEqual(logged);

  await page.route("**/api/state*", refuse);
  const held = await holdMatching(page, () => true);
  await outbox.call(
    "move",
    page.locator("#sprint"),
    [["card-baffle", "col-todo", "s"]],
    null,
    true,
  );
  const move = await held.next();
  expect(await cardsIn(page, "col-todo")).toEqual([
    "card-third",
    "card-heater",
    "card-baffle",
  ]);

  await refuseAndSettle(page, move);
  expect(await cardsIn(page, "col-todo")).toEqual(logged);
  expect(await movedUnits(served)).toEqual(["card-heater"]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("an outer refusal preserves a different nested widget's state", async ({
  isolatedSession,
  page,
  serve,
}) => {
  // A recorded container owns only its nearest stateful parts: a project's outer board
  // must not capture cards a nested shipped board owns because both record positions
  // within `lf-column`.
  const standard = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "packages/default/registry.json"), "utf8"),
  ) as { "lf-column": { owners: string[] } };
  const column = standard["lf-column"];
  const pkg = path.join(isolatedSession.dir, "outer-board");
  addTestWidgetPackage(pkg, "lf-outer-board", {
    moduleFixture: "outer-board.js",
    declaration: {
      attributes: {
        type: "object",
        properties: { restated: { type: "boolean" } },
        required: ["id"],
        additionalProperties: false,
      },
      content: "members",
      example:
        '<lf-outer-board id="x-outer"><lf-column id="x-col" label="Todo">' +
        '<lf-card id="x-card" label="Card"><strong>Card</strong></lf-card></lf-column></lf-outer-board>',
      verbs: {
        move: { unit: "unit", record: { kind: "position", within: "lf-column" } },
      },
    },
    registryExtra: {
      "lf-column": { ...column, owners: [...column.owners, "lf-outer-board"] },
    },
  });
  const served = await serve(
    leafPage(
      "nested owners",
      `<h1 id="h">Nested owners</h1>
<lf-outer-board id="outer">
  <lf-column id="outer-todo" label="Todo"><lf-card id="outer-card" label="Outer"><strong>Outer</strong>
    <lf-board id="inner"><lf-column id="inner-todo" label="Todo">
      <lf-card id="inner-card" label="Inner"><strong>Inner</strong></lf-card></lf-column>
      <lf-column id="inner-done" label="Done"></lf-column></lf-board>
  </lf-card></lf-column><lf-column id="outer-done" label="Done"></lf-column>
</lf-outer-board>`,
    ),
    { packages: ["default", pkg] },
  );
  await openPage(page, served.url);
  await page.route("**/api/state*", refuse);
  const held = await holdMatching(page, () => true);
  const move = (board: string, card: string, to: string) =>
    outbox.call("move", page.locator(board), [[card, to, "0i"]], null, false);

  await move("#outer", "outer-card", "outer-done");
  const outer = await held.next();
  await move("#inner", "inner-card", "inner-done");
  const innerCard = page.locator("#inner-done #inner-card");
  await expect(innerCard).toHaveCount(1);

  await refuseGesture(outer);
  const inner = await held.next();
  await expect(page.locator("#outer-todo > #outer-card")).toHaveCount(1);
  await expect(innerCard).toHaveCount(1);
  await inner.continue();
  await held.release();
  await roundTrip(page);

  await expect(innerCard).toHaveCount(1);
  expect((await actions(served)).map((event) => event["widget"])).toEqual(["inner"]);
  expect(await movedUnits(served)).toEqual(["inner-card"]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refusal does not overlay an accepted attempt already in the log", async ({
  page,
  serve,
}) => {
  // A move the log accepted stands at its log sequence even when its answer and the next
  // read both fail their required commit: a complete read after a later refusal draws it
  // there, not as though it were newest.
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  const consoleSays = (words: string) =>
    page.waitForEvent("console", (message) => message.text().includes(words));

  let reads: "hold" | "refuse" | "pass" = "hold";
  const prompted = Promise.withResolvers<Route>();
  await page.route("**/api/state*", (route) => {
    if (reads === "pass") return route.continue();
    if (reads === "refuse") return refuse(route);
    reads = "refuse";
    prompted.resolve(route);
  });
  const failAnswer = async (route: Route) => {
    if (sentBy(route).kind !== "action") return route.continue();
    const { response, body } = await fetchWholeState<{ state: { reading: string } }>(
      route,
    );
    await failReadingCommit(page, body.state.reading, "injected event commit fault");
    await route.fulfill({ status: response.status(), json: body });
  };
  await page.route("**/api/event", failAnswer);

  // The read the append prompts is held, so this report can only be the answer's.
  const answerFailed = consoleSays("injected event commit fault");
  await moveCard(page, "card-heater", "ArrowRight");
  await answerFailed;
  await roundTrip(page);
  const read = await prompted.promise;
  const { response, body: state } = await fetchWholeState<{ reading: string }>(read);
  await failReadingCommit(page, state.reading, "injected read commit fault");
  const readFailed = consoleSays("injected read commit fault");
  await read.fulfill({ status: response.status(), json: state });
  await readFailed;
  const heater = page.locator("#col-done #card-heater");
  const baffle = page.locator("#col-done #card-baffle");
  await expect(heater).toHaveCount(1);
  await page.unroute("**/api/event", failAnswer);

  const askedAgain = page.waitForRequest("**/api/state*");
  await moveElsewhere(served, "card-baffle");
  await askedAgain;
  const held = await holdMatching(
    page,
    (request) => (request.postDataJSON() as { kind: string }).kind === "action",
  );
  await moveCard(page, "card-heater", "ArrowLeft");
  const refused = page.waitForResponse("**/api/event");
  await refuseGesture(await held.next());
  await refused;
  // No read has completed since the log took the baffle's move, so the page draws it
  // only once a complete read places it in chronology.
  await expect(baffle).toHaveCount(0);
  reads = "pass";
  served.nudge();
  await expect(baffle).toHaveCount(1);
  await expect(heater).toHaveCount(1);
  expect(await cardsIn(page, "col-done")).toEqual(["card-baffle", "card-heater"]);
  expect(await movedUnits(served)).toEqual(["card-heater", "card-baffle"]);
  const errors = await consumeBrowserErrors(
    page,
    "injected event commit fault",
    "injected read commit fault",
    httpErrorConsole(400),
  );
  expect(injected(errors)).toHaveLength(2);
});

test("a refused action waits for a live gesture before reconciling", async ({
  page,
  serve,
}) => {
  // A board grab owns its captured origin until release, so a refusal arriving under it
  // reconciles after Escape, or the cancel could resurrect the refused move.
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  await page.route("**/api/state*", refuse);
  const held = await holdMatching(page, () => true);
  await moveCard(page, "card-baffle", "ArrowRight");
  const move = await held.next();

  await page.locator("#card-baffle .lf-grip").focus();
  await page.keyboard.press("Enter");
  await gestures.waitFor("dragIsHeld", page);
  await refuseAndSettle(page, move);

  await expect(page.locator("#col-done #card-baffle")).toHaveCount(1);
  await expect(page.locator('[data-lf-behavior="status"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("#col-todo #card-baffle")).toHaveCount(1);
  expect(await actions(served)).toEqual([]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refused draft keeps newer authoritative words under its editor", async ({
  page,
  serve,
}) => {
  const served = await serve(UNDO_PAGE);
  await openPage(page, served.url);
  const held = await holdMatching(page, () => true);
  const draft = page.locator("#note-cli");
  const body = draft.locator(".lf-draft-body");
  await draftControl(page, "edit", "note-cli").click();
  await writeField(draft.locator("leaf-text"), "Local C");
  await page.keyboard.press("Meta+Enter");
  const edit = await held.next();
  await expect(body).toHaveText("Local C");

  await act(served, "note-cli", "edit", { value: "Remote B" });
  await told(page);
  await expect(body).toHaveText("Local C");
  await page.route("**/api/state*", refuse);
  await refuseAndSettle(page, edit);

  await expect(draft.locator("leaf-text")).toHaveJSProperty("value", "Local C");
  await expect(body).toHaveText("Remote B");
  await pressDraftControl(page, "cancel", "note-cli");
  await expect(draft.locator("leaf-text")).toHaveCount(0);
  await expect(body).toHaveText("Remote B");
  expect((await actions(served)).map((event) => event["detail"])).toEqual([
    { value: "Remote B" },
  ]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

for (const first of ["refusal", "poll"] as const) {
  test(`an undo reveals the prior winner before its send finishes, ${first} first`, async ({
    page,
    serve,
  }) => {
    // Another tab withdraws the same action before this send reaches the server, so the
    // refusal must carry its truth, even while every poll is held.
    const served = await serve(UNDO_PAGE);
    await openPage(page, served.url);
    const selected = page.locator("lf-option[selected]");
    for (const option of ["opt-a", "opt-b"]) {
      await page.locator(`#${option}`).click();
      await roundTrip(page);
    }
    await expect(selected).toHaveAttribute("id", "opt-b");

    const held = await holdMatching(page, () => true);
    const cut = await cutOff(page);
    await page.keyboard.press("ControlOrMeta+z");
    const withdrawal = await held.next();
    await expect(selected).toHaveAttribute("id", "opt-a");
    const other = await served.postEvent({
      kind: "undo",
      undoes: (await actions(served)).at(-1)!.id,
      answered: true,
    });
    const { response, body: refusal } = await fetchWholeState<{
      findings: { code: string }[];
      state: { taken: number; events: { id: string }[] };
    }>(withdrawal);
    expect(response.status()).toBe(400);
    expect(refusal.findings.map(({ code }) => code)).toEqual(["withdrawn-event"]);
    expect(refusal.state.events.map(({ id }) => id)).toContain(other.id);
    if (first === "poll") {
      cut.restore();
      await told(page);
      cut.cut();
      expect(await adoptedState.call("taken", page)).toBeGreaterThan(
        refusal.state.taken,
      );
    }
    await outbox.call("watchChosen", page.locator("#picks"));
    await withdrawal.fulfill({ response });
    await held.release();
    await roundTrip(page);

    await expect(selected).toHaveAttribute("id", "opt-a");
    const seen = await outbox.call("chosenSeen", page);
    expect(seen.length).toBeGreaterThan(1);
    expect(seen).toEqual(seen.map(() => ["opt-a"]));
    await consumeBrowserErrors(page, httpErrorConsole(400));
    cut.restore();
  });
}

test("a move on a version a newer one replaced is refused and restored", async ({
  page,
  serve,
}) => {
  // A move's rank lies among the cards of the version it was made on.
  const served = await serve(BOARD_PAGE);
  await openPage(page, `${served.url}&pin`);
  await served.publish(
    2,
    BOARD_PAGE.replace(
      '<lf-column id="col-done" label="Done"></lf-column>',
      '<lf-column id="col-done" label="Done">' +
        '<lf-card id="card-feeder" label="Feeder"><strong>Feeder</strong></lf-card></lf-column>',
    ),
    "v2",
  );
  await expect(page).toHaveURL(/v1/);
  const refused = page.waitForResponse(
    (response) => response.url().includes("/api/event") && response.status() === 400,
  );
  await moveCard(page, "card-baffle", "ArrowRight");
  expect(((await (await refused).json()) as { error: string }).error).toBe(
    "The page changed while I moved this; move it again",
  );
  await roundTrip(page);
  await expect(page.locator("#col-todo #card-baffle")).toHaveCount(1);
  expect(await actions(served)).toEqual([]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});
