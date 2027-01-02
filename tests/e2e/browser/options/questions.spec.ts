/** What answers a question: its digits, its Done, the set a pick states, and a question
 *  inside another's option. */
import type { Page } from "playwright/test";
import {
  boxOf,
  openQuestions,
  textField,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { QUESTION_PAGE } from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import { changeBar } from "../../harness/change-bars.ts";
import {
  compareWith,
  expectKeyFaces,
  holdMatching,
  openPage,
  rendered,
  roundTrip,
  sending,
  waitForRevision,
} from "../../harness/waits.ts";
import { expectQuestionsAnswered } from "../projection/helpers.ts";
import { loggedActions, loggedValues, markCorner } from "./helpers.ts";

test.use({ watchShifts: false });

for (const [form, one, two] of [
  ["rows", ">One", ">Two"],
  ["cards", ' label="One">First choice.', ' label="Two">Second choice.'],
] as const) {
  test(`a question's options, field and Done own digits down one column (${form})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "standalone options",
        '<button id="outside">Outside</button>' +
          '<lf-group id="apply" label="Which apply?"><h1 id="apply-h">Which apply?</h1>' +
          '<lf-options id="choices" multiple>' +
          `<lf-option id="one"${one}</lf-option><lf-option id="two"${two}</lf-option>` +
          "</lf-options></lf-group>",
      ),
    );
    await openPage(page, served.url);
    const group = page.locator("#choices");
    const done = group.locator(".lf-done");
    await page.locator("#outside").focus();
    await page.keyboard.press("2");
    await rendered(page);
    await expect(page.locator("#two")).not.toHaveAttribute("selected");

    const unhinted = await boxOf(done);
    await page.keyboard.press("q");
    await expect(page.locator("#apply")).toBeFocused();
    const hints = group.locator(".lf-key-badge[data-lf-key-face]");
    await expect(hints).toHaveCount(4);
    // A locator lists the options' own roots and the group's by tree, so read down.
    const down = () =>
      hints.evaluateAll((badges) =>
        badges
          .map((badge) => {
            const { x, y } = badge.getBoundingClientRect();
            return { face: (badge as HTMLElement).dataset["lfKeyFace"], x, y };
          })
          .sort((a, b) => a.y - b.y),
      );
    expect((await down()).map((hint) => hint.face)).toEqual(["1", "2", "3", "4"]);
    // Done's digit sits inside the button, out of flow.
    expect(await boxOf(done)).toEqual(unhinted);
    await expect(done).toHaveAttribute("aria-keyshortcuts", "4");

    await page.keyboard.press("4");
    await roundTrip(page);
    await expect(done).toHaveAttribute("aria-pressed", "true");
    await undo(page);
    await expect(done).toHaveAttribute("aria-pressed", "false");
    await done.locator(".lf-key-badge").click();
    await roundTrip(page);
    await expect(done).toHaveAttribute("aria-pressed", "true");
    const seats = await down();
    expect(seats.map((hint) => hint.face)).toEqual(["1", "2", "3", "4"]);
    const xs = seats.map((hint) => hint.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(1);

    await page.keyboard.press("2");
    await expect(page.locator("#two")).toHaveAttribute("selected", "");
    await roundTrip(page);
    const field = textField(group, { name: "Something else" });
    await writeField(field, "1");
    await expect(field).toHaveJSProperty("value", "1");
    await expect(page.locator("#one")).not.toHaveAttribute("selected");
  });
}

const NESTED_QUESTION_PAGE = leafPage(
  "nested",
  `<h1 id="h">Two jobs</h1>
<lf-group id="outer-decision" label="Which jobs should we start?"><h2 id="outer-decision-h">Which jobs should we start?</h2>
<lf-options id="outer" multiple>
  <lf-option id="out-drill" label="The revocation drill"><strong>The revocation drill</strong> <p id="drill-p">Support wants it run at their own volume.</p>
    <lf-group id="inner-decision" label="When should the drill run?">
    <h3 id="inner-decision-h">When should the drill run?</h3>
    <lf-options id="inner">
      <lf-option id="in-now">This sprint</lf-option>
      <lf-option id="in-next">Next sprint</lf-option>
    </lf-options></lf-group>
  </lf-option>
  <lf-option id="out-keys" label="Key rotation"><strong>Key rotation</strong> <p id="keys-p">Cheap, and overdue since the split.</p>
  </lf-option>
</lf-options></lf-group>`,
);

test("a nested question keeps its own arity and commands", async ({ page, serve }) => {
  await openPage(page, (await serve(NESTED_QUESTION_PAGE)).url);
  expect(await markCorner(page.locator("#in-now .lf-pick"))).toBe(0.5);
  for (const id of ["out-drill", "out-keys"]) {
    expect(await markCorner(page.locator(`#${id} > .lf-pick`))).toBeLessThan(0.5);
  }

  await page.keyboard.press("q");
  await expect(page.locator("#outer-decision")).toBeFocused();
  const outer = page.locator("#out-drill > .lf-key-badge, #out-keys > .lf-key-badge");
  await expectKeyFaces(outer, "1", "2");
  await expect(outer.first()).toBeVisible();
  await expect(page.locator("#inner lf-option > .lf-key-badge").first()).toBeHidden();
  await page.keyboard.press("2");
  await expect(page.locator("#out-keys")).toHaveAttribute("selected", "");
  await expect(page.locator("#inner lf-option[selected]")).toHaveCount(0);
});

test("a group's Done key presses its own Done", async ({ page, serve }) => {
  // The nested group draws its Done ahead of the outer group's.
  const source = NESTED_QUESTION_PAGE.replace(
    '<lf-options id="inner">',
    '<lf-options id="inner" multiple>',
  );
  await openPage(page, (await serve(source)).url);
  await page.keyboard.press("q");
  await expect(page.locator("#outer-decision")).toBeFocused();
  await page.keyboard.press("2");
  await expect(page.locator("#out-keys")).toHaveAttribute("selected", "");
  await roundTrip(page);
  const own = page.locator("#outer > lf-options-done");
  const key = await own.locator(".lf-key-badge").getAttribute("data-lf-key-face");
  await page.keyboard.press(key!);
  await roundTrip(page);
  await expect(own.locator(".lf-done")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#inner .lf-done")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("a nested question's pick is not part of its outer's record", async ({
  page,
  serve,
}) => {
  const served = await serve(
    NESTED_QUESTION_PAGE.replace(
      '<lf-option id="out-drill"',
      '<lf-option id="out-drill" selected',
    ).replace('<lf-option id="in-now"', '<lf-option id="in-now" selected'),
  );
  // The log's choice is the markup's own, so nothing overrides the author.
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "outer",
    verb: "choose",
    detail: { value: ["out-drill"] },
  });
  await openPage(page, served.url);
  for (const group of ["#outer", "#inner"]) {
    await expect(page.locator(group)).not.toHaveAttribute("data-lf-user-override", "1");
  }
  for (const option of ["#out-drill", "#in-now"]) {
    await expect(page.locator(option)).toHaveAttribute("selected", "");
  }
});

const jobsDone = (page: Page) => page.locator("#jobs .lf-done");

test("a question taking several answers waits for Done", async ({ page, serve }) => {
  await openPage(page, (await serve(QUESTION_PAGE)).url);
  const done = jobsDone(page);
  await expectQuestionsAnswered(page, "0/3");
  await expect(page.locator("#jobs .lf-options-write + lf-options-done")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#jobs lf-options-done")).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  await page.locator("#job-mounts").click();
  await page.locator("#job-camera").click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "0/3");
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await done.click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/3");
  await expect(done).toHaveAttribute("aria-pressed", "true");

  await page.locator("#br-steel").click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "2/3");
  await expect(page.locator("#bracket .lf-done")).toHaveCount(0);
});

test("an authored pick among several still waits for Done", async ({ page, serve }) => {
  const source = QUESTION_PAGE.replace(
    '<lf-option id="job-mounts"',
    '<lf-option id="job-mounts" selected',
  );
  await openPage(page, (await serve(source)).url);
  await expect(page.locator("#job-mounts")).toHaveAttribute("selected", "");
  await expectQuestionsAnswered(page, "0/3");
  await jobsDone(page).click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/3");
});

test("an undo of a pick changed after Done leaves the picks and the answer agreeing", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.url);
  const done = jobsDone(page);
  const camera = page.locator("#job-camera");
  await sending(page, "the first pick", () => page.locator("#job-mounts").click());
  await sending(page, "Done", () => done.click());
  await sending(page, "a second pick", () => camera.click());

  await undo(page);
  await expect(camera).not.toHaveAttribute("selected", "");
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await expectQuestionsAnswered(page, "0/3");
  await undo(page);
  await expect(done).toHaveAttribute("aria-pressed", "true");
  await expectQuestionsAnswered(page, "1/3");
});

test("a settled question names what the user picked, and Done still sends a pick changed since", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.baseUrl);
  const done = jobsDone(page);
  await sending(page, "the first pick", () => page.locator("#job-mounts").click());
  await sending(page, "Done", () => done.click());
  await sending(page, "a pick not sent", () => page.locator("#job-camera").click());
  const [mounts, camera] = ["Replace the M8 mounts", "Neither — the camera first"];

  const settled = QUESTION_PAGE.replace('id="jobs"', 'id="jobs" settled');
  await served.publish(2, settled, "Settle the jobs");
  await waitForRevision(page, 2);
  const row = page.locator("#jobs .lf-settled");
  await expect(row).toHaveText(`Settled: ${mounts}, ${camera}`);

  await row.click();
  await expect(page.locator("#job-camera")).toHaveAttribute("selected", "");
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await sending(page, "Done again", () => done.click());
  await expect(done).toHaveAttribute("aria-pressed", "true");
});

test("a group that comes to take one answer shows the one the user gives it", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.baseUrl);
  await sending(page, "a pick", () => page.locator("#job-mounts").click());
  await sending(page, "Done", () => jobsDone(page).click());

  const single = QUESTION_PAGE.replace(/(<lf-options id="jobs"[^>]*?) multiple/, "$1");
  expect(single).not.toBe(QUESTION_PAGE);
  await served.publish(2, single, "Take one job");
  await waitForRevision(page, 2);
  await sending(page, "the one pick", () => page.locator("#job-camera").click());
  await expect(page.locator("#jobs lf-option[selected]")).toHaveId("job-camera");
});

test("Undo takes back an empty answer", async ({ page, serve }) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.url);
  const done = jobsDone(page);
  await done.focus();
  await sending(page, "Done", () => page.keyboard.press("Space"));
  await expect(done).toHaveAttribute("aria-pressed", "true");
  await expect(done).toHaveAccessibleName("Done");
  await expectQuestionsAnswered(page, "1/3");
  await undo(page);
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await expectQuestionsAnswered(page, "0/3");
  const events = await served.readEvents();
  const answers = events.filter((event) => event["verb"] === "choose");
  expect(answers.map((event) => event["detail"])).toEqual([{ value: [] }]);

  await page.locator("#job-mounts").click();
  await roundTrip(page);
  await done.click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/3");
  await expect(page.locator("#job-mounts")).toHaveAttribute("selected", "");
});

test("clearing an answer asks again, and undoing the clear answers it", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.url);
  const cedar = page.locator("#br-cedar");
  await sending(page, "a first answer", () => page.locator("#br-steel").click());
  await sending(page, "another answer", () => cedar.click());
  await expectQuestionsAnswered(page, "1/3");

  await sending(page, "the answer cleared", () => cedar.click());
  await expect(page.locator("#bracket lf-option[selected]")).toHaveCount(0);
  await expectQuestionsAnswered(page, "0/3");
  const asked = async () =>
    (await openQuestions(page)).locator(
      '.lf-fp-work-item[data-lf-key="widget:bracket"][data-lf-list="user"]',
    );
  await expect(await asked()).toHaveCount(1);
  await page.keyboard.press("Escape");

  await undo(page);
  await expect(cedar).toHaveAttribute("selected", "");
  await expect(page.locator("#br-steel")).not.toHaveAttribute("selected", "");
  await expectQuestionsAnswered(page, "1/3");
  await expect(await asked()).toHaveCount(0);
});

test("a digit answers a question from the group round it", async ({ page, serve }) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.url);
  const group = page.locator("#bracket-decision");
  // Question by question, the walk arrives at the group.
  for (let step = 0; step < 3; step += 1) {
    await page.keyboard.press("q");
    if (await group.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(group).toBeFocused();
  const badges = page.locator("#bracket lf-option > .lf-key-badge");
  const second = page.locator("#bracket lf-option").nth(1);
  await expect(badges.nth(1)).toHaveAttribute("data-lf-key-face", "2");
  await sending(page, "the second answer", () => page.keyboard.press("2"));
  await expect(second).toHaveAttribute("selected", "");
  await expectQuestionsAnswered(page, "1/3");
  expect(await loggedValues(served)).toEqual([[await second.getAttribute("id")]]);
});

const WITHOUT_MOUNTS = QUESTION_PAGE.replace(/ *<lf-option id="job-mounts".*\n/, "");

test("a question goes on taking answers once a version removes a picked option", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.baseUrl);
  const done = jobsDone(page);
  const picked = page.locator("#jobs lf-option[selected]");
  const field = textField(page.locator("#jobs"), {
    name: "Something else",
    exact: true,
  });
  for (const id of ["job-mounts", "job-camera"])
    await sending(page, id, () => page.locator(`#${id}`).click());
  await writeField(field, "Oil the gate");
  await sending(page, "the words", () => page.keyboard.press("Enter"));
  await sending(page, "Done", () => done.click());

  await served.publish(2, WITHOUT_MOUNTS, "Mounts replaced.");
  await waitForRevision(page, 2);
  await expect(page.locator("#job-mounts")).toHaveCount(0);
  await expect(done).toHaveAttribute("aria-pressed", "true");
  await expectQuestionsAnswered(page, "1/3");

  // The user's answer still says so, by the name the option had.
  await expect(picked).toHaveText([
    /camera first/,
    "Oil the gate",
    "Replace the M8 mounts no longer offered",
  ]);
  const { questions } = await served.leafJson<{
    questions: { answer: { removed?: Record<string, string>; words?: string[] } }[];
  }>(["page", "state", served.pageDir, "jobs"]);
  expect(questions[0]!.answer).toMatchObject({
    removed: { "job-mounts": "Replace the M8 mounts" },
    words: ["Oil the gate"],
  });

  await sending(page, "another pick", () => page.locator("#job-heater").click());
  await expect(picked).toHaveText([
    /Heat the bird bath/,
    /camera first/,
    "Oil the gate",
  ]);
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await expectQuestionsAnswered(page, "0/3");
  await sending(page, "Done again", () => done.click());
  await expectQuestionsAnswered(page, "1/3");
  const sent = {
    value: ["job-camera", "job-heater"],
    words: ["Oil the gate"],
  };
  expect(
    (await loggedActions(served)).slice(-2).map(({ verb, detail }) => [verb, detail]),
  ).toEqual([
    ["mark", sent],
    ["choose", sent],
  ]);
});

test("a user takes back a removed option where only listed options answer", async ({
  page,
  serve,
}) => {
  const listed = QUESTION_PAGE.replace('<lf-options id="jobs"', "$& no-other");
  const served = await serve(listed);
  await openPage(page, served.baseUrl);
  await sending(page, "the pick", () => page.locator("#job-mounts").click());
  await served.publish(2, listed.replace("job-mounts", "job-bolts"), "Renamed.");
  await waitForRevision(page, 2);
  const removed = page.getByRole("checkbox", {
    name: "no longer offered: Replace the M8 mounts",
  });
  await expect(removed).toBeVisible();
  await sending(page, "taking it back", () => removed.click());
  await expect(removed).toHaveCount(0);
  await sending(page, "the undo", () => page.keyboard.press("ControlOrMeta+z"));
  await expect(removed).toBeVisible();

  // An answer holds only what is offered now.
  const done = page.locator("#jobs").getByRole("button", { name: "Done" });
  await sending(page, "another pick", () => page.locator("#job-camera").click());
  await sending(page, "Done", () => done.click());
  await expect(removed).toHaveCount(0);
  await expectQuestionsAnswered(page, "1/3");
  expect((await loggedActions(served)).at(-1)!.detail).toEqual({
    value: ["job-camera"],
  });
});

test("a question asks again, showing the answer, once a version removes what the user picked", async ({
  page,
  serve,
}) => {
  const single = QUESTION_PAGE.replace(/(<lf-options id="jobs"[^>]*?) multiple/, "$1");
  const served = await serve(single);
  await openPage(page, served.baseUrl);
  await sending(page, "the pick", () => page.locator("#job-mounts").click());
  await expectQuestionsAnswered(page, "1/3");

  await served.publish(2, single.replace("job-mounts", "job-bolts"), "Renamed.");
  await waitForRevision(page, 2);
  await expectQuestionsAnswered(page, "0/3");
  const removed = page.getByRole("checkbox", {
    name: "no longer offered: Replace the M8 mounts",
  });
  await expect(removed).toBeVisible();

  // Its name is no words of the user's, so another pick gives back only what they typed.
  const field = page.locator("#jobs [part~='write'] leaf-text");
  await field.click();
  await page.keyboard.type("My own draft");
  await sending(page, "another pick", () => page.locator("#job-camera").click());
  await expect(removed).toHaveCount(0);
  await expect
    .poll(() => field.evaluate((el) => (el as HTMLElement & { value: string }).value))
    .toBe("My own draft");
  expect((await loggedActions(served)).at(-1)!.detail).toEqual({
    value: ["job-camera"],
  });

  // Undoing it brings the removed pick back, and a press takes that back too.
  await page.locator("#job-camera").getByRole("checkbox").focus();
  await sending(page, "the undo", () => page.keyboard.press("ControlOrMeta+z"));
  await sending(page, "taking it back", () => removed.click());
  await expect(removed).toHaveCount(0);
  await expectQuestionsAnswered(page, "0/3");
  expect((await loggedActions(served)).at(-1)!.detail).toEqual({ value: null });
});

test("a pick that arrives after its option was removed holds back no other", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.baseUrl);
  let sends = 0;
  const held = await holdMatching(page, () => (sends += 1) === 1);
  await page.locator("#job-mounts").click();
  const send = await held.next();
  await served.publish(2, WITHOUT_MOUNTS, "Mounts replaced.");
  await send.continue();
  await waitForRevision(page, 2);
  await sending(page, "another pick", () => page.locator("#job-camera").click());
  await expect(page.locator("#job-camera")).toHaveAttribute("selected", "");
  expect(await loggedValues(served)).toEqual([["job-mounts"], ["job-camera"]]);
});

test("an option's changed state offers no card", async ({ page, serve }) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.baseUrl);
  await served.publish(
    2,
    QUESTION_PAGE.replace('id="job-mounts"', 'id="job-mounts" selected'),
    "Choose the mounts option",
  );
  await waitForRevision(page, 2);
  await compareWith(page);
  await expect(changeBar(page, "job-mounts")).toHaveCount(1);
  const change = page.locator(
    '[data-lf-margin-for="job-mounts"] [data-lf-kinds~="change"]',
  );
  await expect(change).toHaveCount(1);
  await expect(change).not.toHaveAttribute("aria-controls");
});
