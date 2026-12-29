/** Questions in the floating panel: cards for open and answered questions, identity,
 *  grouping, walk order, carried answers, and work-plan widgets. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as WidgetsQuestionsPanel from "../../../in_page/widgets_questions_panel.ts";
import type * as WorkLists from "../../../in_page/work_lists.ts";
import { openQuestions } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { CHANGE_SHAPES_PAGE, serveQuestions } from "../../harness/pages.ts";
import { leafPage, runLeaf, type ServedPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  holdMatching,
  holdRoutes,
  openPage,
  panelSettled,
  panelView,
  rendered,
  resized,
  roundTrip,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { tabBtn } from "../floating-panel/helpers.ts";
import { claimPage, expectNear } from "../margin/helpers.ts";
import { expectWalkPosition, PANEL, showDone } from "../navigation/helpers.ts";
import { expectQuestionsAnswered } from "../projection/helpers.ts";
import { boxOf, expectKeyFaces, QUESTION_WITH_CONTEXT_PAGE } from "./helpers.ts";

test.use({ watchShifts: false });

const panelInPage = inPage<typeof WidgetsQuestionsPanel>(
  "tests/in_page/widgets_questions_panel.js",
);
const workListsInPage = inPage<typeof WorkLists>("tests/in_page/work_lists.js");

const QUESTIONS_VIEW = panelView("work-list");

const onCard = (page: Page, at: string) =>
  page.locator(`${QUESTIONS_VIEW} .lf-fp-work-item[data-lf-key='${at}']`);

function readWorkItems(page: Page) {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '.lf-fp-view[data-lf-route="work-list"] .lf-fp-work-item',
      ),
    ].map((c) => ({
      id: c.dataset["lfKey"] ?? null,
      list: c.dataset["lfList"] ?? null,
      prompt: c.querySelector(".lf-fp-prompt")?.textContent ?? null,
      said:
        (
          c.querySelector(".lf-fp-said") ??
          c.querySelector(".lf-fp-work-says > .lf-fp-value")
        )?.textContent ?? null,
      w: Math.round(c.getBoundingClientRect().width),
      h: Math.round(c.getBoundingClientRect().height),
    })),
  );
}

const ask = (name: string, heading: string) =>
  `<lf-group id="${name}" label="Question ${name}?"><${heading}>Question ${name}?</${heading}>` +
  `<lf-options id="${name}-q"><lf-option id="${name}-yes">Yes</lf-option><lf-option id="${name}-no">No</lf-option></lf-options></lf-group>`;

function askInThread(served: ServedPage, section: string, question: string): void {
  served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Claude",
    revision: 1,
    anchor: { element: section },
    text: question,
    question: true,
  });
}

async function expectWalkCyclesCards(page: Page, view: Locator, count: number) {
  const cards = view.locator(".lf-fp-work-item");
  await page.keyboard.press("q");
  await expect(view.locator(".lf-fp-work-item[data-lf-walked]")).toHaveCount(1);
  const first = await cards.evaluateAll((els) =>
    els.findIndex((card) => card.hasAttribute("data-lf-walked")),
  );
  for (let step = 1; step <= count; step += 1) {
    await page.keyboard.press("q");
    await expect(cards.nth((first + step) % count)).toHaveAttribute(
      "data-lf-walked",
      "",
    );
  }
}

const SHIP_CHOICE_TEXT =
  "Ship on Friday?\n\n" +
  '<lf-options id="ship">' +
  '<lf-option id="ship-friday" label="Ship Friday"><strong>Ship Friday</strong></lf-option>' +
  '<lf-option id="ship-wait" label="Wait a week"><strong>Wait a week</strong></lf-option>' +
  "</lf-options>";

const WALKED_PAGE = leafPage(
  "many asks",
  '<h1 id="title">Kit list</h1>' +
    Array.from(
      { length: 8 },
      (_, i) =>
        `<lf-group id="ask-${i + 1}" label="Bring item ${i + 1}?"><h2 id="ask-${i + 1}-h">Bring item ${i + 1}?</h2>` +
        `<lf-options id="pick-${i + 1}"><lf-option id="yes-${i + 1}">Yes</lf-option><lf-option id="no-${i + 1}">No</lf-option></lf-options></lf-group>`,
    ).join(""),
);

const GROUPED_PAGE = leafPage(
  "grouped asks",
  '<h1 id="title">Release</h1><section><h2 id="impl">Implementation</h2>' +
    '<lf-group id="exit-ask" label="Which exit code?"><h3 id="exit-ask-h">Which exit code?</h3>' +
    '<lf-options id="exit"><lf-option id="e75">75</lf-option><lf-option id="e124">124</lf-option></lf-options></lf-group>' +
    '<p id="reap">Reap every process under the sandbox user.</p></section>' +
    '<section><h2 id="rollout">Rollout</h2><lf-group id="runner-ask" label="Include self-hosted runners?"><h3 id="runner-ask-h">Include self-hosted runners?</h3>' +
    '<lf-options id="runners"><lf-option id="r-yes">Yes</lf-option><lf-option id="r-no">No</lf-option></lf-options></lf-group></section>',
);

const FORK_QUESTION = "Can you try the sandboxed run on a fork?";

const TWO_DECISIONS_PAGE = leafPage(
  "two decisions",
  `<h1 id="title">Review</h1>
<lf-group id="timeline-ask" label="Land the timeline prototype?"><h2 id="timeline-ask-h">Land the timeline prototype?</h2>
<lf-options id="timeline"><lf-option id="tl-land">Land it</lf-option><lf-option id="tl-keep">Keep it on its branch</lf-option></lf-options></lf-group>
<lf-group id="ship-ask" label="Ship on Friday?"><h2 id="ship-ask-h">Ship on Friday?</h2>
<lf-options id="ship"><lf-option id="ship-friday">Ship Friday</lf-option><lf-option id="ship-wait">Wait a week</lf-option></lf-options></lf-group>`,
);

function threadAboutTheTimeline(served: ServedPage) {
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "These need previews.",
    anchor: { element: "timeline-ask" },
  }).id;
  const reply = served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    revision: 1,
    parent: root,
    responds: root,
    text: "Previews added; try each before deciding.",
    question: true,
  }).id;
  return { root, reply };
}

test("Questions lists open and answered questions", async ({ page, serve }) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await resized(page, 1920, 900);
  expect(await readWorkItems(page)).toEqual([]);

  await openQuestions(page);
  await showDone(page);
  const cards = await readWorkItems(page);
  expect(cards.map((c) => [c.id, c.list])).toEqual([
    ["widget:live-question", "user"],
    ["widget:sug-refill", "user"],
    ["widget:t-baffles-review", "user"],
    ["widget:t-bath-choice", "user"],
    ["widget:honored", "done"],
  ]);
  for (const c of cards.filter((item) => item.list === "user")) {
    expect(c.w > 100 && c.h > 20, String(c.id)).toBe(true);
  }
  const byId = Object.fromEntries(cards.map((c) => [c.id!, c]));
  expect(byId["widget:live-question"]!.prompt).toMatch(/^Where should sessions live\?/);
  expect(byId["widget:t-baffles-review"]!.prompt).toMatch(/^Are the baffles ready\?/);
  expect(byId["widget:honored"]!.said).toMatch(/^Answered: Two-tier gates/);

  await page.locator("#lq-token").click();
  await expectQuestionsAnswered(page, "2/5");
  await openQuestions(page);
  await showDone(page);
  await expect(page.locator(`${QUESTIONS_VIEW} .lf-fp-work-item`)).toHaveCount(5);
  const afterPick = Object.fromEntries(
    (await readWorkItems(page)).map((c) => [c.id!, c]),
  );
  expect(afterPick["widget:live-question"]!.list).toBe("done");
  expect(afterPick["widget:live-question"]!.said).toMatch(/^Answered: Signed tokens/);

  await page
    .locator("[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=accept]")
    .click();
  await roundTrip(page);
  await openQuestions(page);
  await showDone(page);
  const suggestion = (await readWorkItems(page)).find(
    (c) => c.id === "widget:sug-refill",
  )!;
  expect(suggestion.list).toBe("done");
  expect(suggestion.said).toMatch(/^Answered: Accepted/);

  await page.locator(".lf-fp-close").focus();
  await page.keyboard.press("Enter");
  await panelSettled(page, false);
  expect(await readWorkItems(page)).toEqual([]);
});

test("an answered question's words are its widget's semantic state", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "answer words",
      `<h1 id="h">Answers</h1>
<lf-group id="note-ask" label="Is this release note right?"><h2 id="note-ask-h">Is this release note right?</h2><lf-draft id="note" required><pre>Adds --dry-run to every mutating command.</pre></lf-draft></lf-group>
<lf-group id="cache-ask" label="Which cache?"><h2 id="cache-ask-h">Which cache?</h2><lf-options id="cache"><lf-option id="cache-none" label="No cache"><strong>No cache</strong> Read through.</lf-option></lf-options></lf-group>
<lf-group id="tags-ask" label="Which tags?"><h2 id="tags-ask-h">Which tags?</h2><lf-options id="tags" multiple><lf-option id="tag-alpha" label="Alpha" selected><strong>Alpha</strong></lf-option><lf-option id="tag-beta" label="Beta"><strong>Beta</strong></lf-option></lf-options></lf-group>
<lf-group id="tone-ask" label="Which notification?"><h2 id="tone-ask-h">Which notification?</h2><lf-playground id="tone" controls="top"><form><fieldset id="format"><legend>Format</legend><label id="format-banner"><input type="radio" name="format" value="banner" checked> Banner</label><label id="format-strip"><input type="radio" name="format" value="strip"> Strip</label></fieldset><button>Use these settings</button></form><p id="tone-preview">The notification.</p><output name="summary">Build the <output for="format"></output> notification.</output></lf-playground></lf-group>`,
    ),
  );
  await openPage(page, served.url);

  for (const [widget, verb, detail, answered] of [
    ["note", "edit", { value: "Adds --dry-run to every command." }, true],
    ["cache", "choose", { value: [], words: ["**Redis** in front"] }, true],
    ["tags", "answer", {}, true],
    ["tone", "tune", { values: { format: "strip" } }, false],
    [
      "tone",
      "choose",
      {
        values: { format: "strip" },
        changed: ["format"],
        says: { summary: "Build the strip one." },
      },
      true,
    ],
  ] as const) {
    await served.postEvent({
      kind: "action",
      revision: 1,
      widget,
      verb,
      detail,
      answered,
    });
  }
  await expectQuestionsAnswered(page, "4/4");
  const output = page.locator("#tone output[name=summary]");
  await expect(output).toContainText("strip");
  await page.locator("#tone").getByRole("radio", { name: "Banner" }).click();
  await expect(output).toContainText("banner");

  await openQuestions(page);
  await showDone(page);
  for (const [at, words] of Object.entries({
    "widget:note": "Adds --dry-run to every command.",
    "widget:cache": "Redis in front",
    "widget:tags": "Alpha",
    "widget:tone": "Build the strip one.",
  })) {
    await expect(
      onCard(page, at).locator(".lf-fp-work-says > .lf-fp-value"),
    ).toContainText(`Answered: ${words}`);
  }
});

test("question cards keep identity and walk order when the live DOM moves", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await openQuestions(page);
  await showDone(page);

  const cards = page.locator(`${QUESTIONS_VIEW} .lf-fp-work-item`);
  const order = [
    "widget:live-question",
    "widget:sug-refill",
    "widget:t-baffles-review",
    "widget:t-bath-choice",
    "widget:honored",
  ];
  await expect(cards).toHaveCount(order.length);
  const cardKeys = () =>
    cards.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset["lfKey"]));

  await panelInPage.all("noteCards", cards);
  await page.evaluate(() =>
    document
      .querySelector("#live-question-decision")!
      .before(document.querySelector("#honored-decision")!),
  );
  const sugRefill = onCard(page, "widget:sug-refill");
  await sugRefill.focus();
  await panelInPage.call("present", page);
  expect(await cardKeys()).toEqual(order);
  expect(await panelInPage.all("keptCards", cards)).toBe(true);
  await expect(sugRefill).toBeFocused();

  await page.evaluate(() => document.querySelector("#sug-refill")!.remove());
  await panelInPage.call("present", page);
  expect(await cardKeys()).toEqual([order[0], order[2], order[3], order[1], order[4]]);
  await expect(sugRefill).toBeFocused();
  await expect(
    sugRefill
      .locator(
        "xpath=preceding-sibling::*[contains(concat(' ', @class, ' '), ' lf-rows-head ')][1]",
      )
      .locator(".lf-row-main"),
  ).toHaveText("The whole page");
  expect(
    await panelInPage.all(
      "keptCards",
      page.locator(
        `${QUESTIONS_VIEW} .lf-fp-work-item:not([data-lf-key='widget:sug-refill'])`,
      ),
    ),
  ).toBe(true);
});

test("a completed question persists and Questions says its current answer", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_WITH_CONTEXT_PAGE);
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  await expectQuestionsAnswered(page, "0/1");

  // The page counts the answer before the server has it.
  await holdRoutes(page, "**/api/event", async (held) => {
    await page.locator("#storage-stop").click();
    await held;
    await expectQuestionsAnswered(page, "1/1");
  });
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/1");
  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  await expectQuestionsAnswered(page, "1/1");

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+q");
  await panelSettled(page, true, "work-list");
  await page.keyboard.press("ArrowDown");
  const done = page.locator(`${QUESTIONS_VIEW} .lf-fp-settled`);
  await expect(done).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(done).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowDown");
  const card = onCard(page, "widget:storage-options");
  await expect(card.locator(".lf-fp-work-line")).toBeFocused();
  await expect(card).toHaveAttribute("data-lf-list", "done");
  await expect(card.locator(".lf-fp-work-says > .lf-fp-value")).toContainText(
    "Answered: Pause offline editing",
  );

  await page.locator("#storage-evict").click();
  await roundTrip(page);
  await expect(page.locator("#storage-evict")).toHaveAttribute("selected", "");
  await expectQuestionsAnswered(page, "1/1");
  await openQuestions(page);
  await showDone(page);
  await expect(card.locator(".lf-fp-work-says > .lf-fp-value")).toContainText(
    "Answered: Drop the oldest documents",
  );
});

test("an answered boxless question is taken back from its card", async ({
  page,
  serve,
}) => {
  const served = await serve(CHANGE_SHAPES_PAGE);
  await openPage(page, served.url);
  await resized(page, 560, 620);
  await expectQuestionsAnswered(page, "0/4");

  await page
    .locator("[data-lf-margin-for='sug-delete'] [data-lf-margin-entry-key=accept]")
    .click();
  await roundTrip(page);
  await expect(page.locator("#sug-delete")).toBeHidden();
  await expectQuestionsAnswered(page, "1/4");

  await openQuestions(page);
  await showDone(page);
  const card = onCard(page, "widget:sug-delete");
  await expect(card).toHaveAttribute("data-lf-list", "done");
  await expect(card.locator(".lf-fp-work-says > .lf-fp-value")).toContainText(
    "Answered: Accepted",
  );
  await card.locator(".lf-fp-work-line").click();
  await card.getByRole("button", { name: "Undo" }).click();
  await roundTrip(page);
  await expect(page.locator("#sug-delete")).toBeVisible();
  await expectQuestionsAnswered(page, "0/4");
});

test("Questions opens from the folded Leaf with the question and answers together", async ({
  page,
  serve,
}) => {
  const dir = path.join(REPO_ROOT, "examples");
  const served = await serve(
    fs.readFileSync(path.join(dir, "alert-review.html"), "utf8"),
    {
      packages: JSON.parse(
        fs.readFileSync(path.join(dir, "alert-review.layer.json"), "utf8"),
      ) as string[],
      reading: false,
    },
  );
  await openPage(page, served.url);
  await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+q");
  await panelSettled(page, true, "work-list");
  const cards = page.locator(`${QUESTIONS_VIEW} .lf-fp-work-item`);
  await expect(cards.first()).toBeInViewport({ ratio: 1 });
  const nextTop = (await boxOf(cards.nth(1))).y;
  await cards.first().locator(".lf-fp-answer").first().click();
  await roundTrip(page);
  await expect(cards.first().getByRole("button", { name: "Undo" })).toBeVisible();
  expectNear((await boxOf(cards.nth(1))).y, nextTop, 1);
});

test("Questions' tabs stand where a view names itself", async ({ page, serve }) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await openQuestions(page);

  const [start, words, frame, field] = await page
    .locator(".lf-floating-panel")
    .evaluate((p) => {
      const c = p.querySelector(".lf-fp-controls")!;
      const tab = c.querySelector(".lf-fp-filters > .lf-fp-tab")!;
      return [
        c.getBoundingClientRect().left +
          Number.parseFloat(getComputedStyle(c).paddingLeft),
        tab.querySelector(".lf-fp-tab-words")!.getBoundingClientRect().left,
        tab.getBoundingClientRect().left,
        p.querySelector(".lf-fp-field")!.getBoundingClientRect().left,
      ] as const;
    });
  expect([words, frame]).toEqual([start, field]);
  expect((await boxOf(page.locator(".lf-fp-head"))).height).toBe(0);
});

test("Show on a card goes where q arrives and only where that is elsewhere", async ({
  page,
  serve,
}) => {
  const served = await serve(CHANGE_SHAPES_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);

  await page.locator("#title").click();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 4 of 4");
  const landed = await page.evaluate(() => document.activeElement!.id);
  await page.locator("#title").click();

  await openQuestions(page);
  const show = (at: string) =>
    onCard(page, at).getByRole("button", { name: "Show", exact: true });
  for (const at of ["sug-rewrite", "sug-insert", "sug-delete", "shapes-q"]) {
    await expect(show(`widget:${at}`)).toHaveCount(1);
  }
  await show("widget:shapes-q").click();
  await expect(page.locator(`#${landed}`)).toBeFocused();
});

test("the q walk brings its card into Questions' view and rings it", async ({
  page,
  serve,
}) => {
  const served = await serve(WALKED_PAGE);
  await openPage(page, served.url);
  await resized(page, 1000, 560);
  const view = await openQuestions(page);
  await expect(view.locator(".lf-fp-work-item")).toHaveCount(8);
  expect(await view.evaluate((v) => v.scrollHeight > v.clientHeight + 40)).toBe(true);

  const shown = (card: Locator) =>
    card.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const v = el.closest(".lf-fp-view")!.getBoundingClientRect();
      return box.top >= v.top - 1 && box.bottom <= v.bottom + 1;
    });

  const last = onCard(page, "widget:pick-8");
  expect(await shown(last)).toBe(false);
  await page.keyboard.press("Shift+q");
  await expectWalkPosition(page, "Question 8 of 8");
  await expect(page.locator("#ask-8")).toBeFocused();
  await expect(view.locator(".lf-fp-work-item[data-lf-walked]")).toHaveCount(1);
  await expect(last).toHaveAttribute("data-lf-walked", "");
  expect(await last.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  expect(await shown(last)).toBe(true);

  const first = onCard(page, "widget:pick-1");
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 8");
  await expect(first).toHaveAttribute("data-lf-walked", "");
  await expect(last).not.toHaveAttribute("data-lf-walked", "");
  expect(await shown(first)).toBe(true);
});

test("Questions lists its cards in the order q walks them", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "walk order",
      '<h1 id="title">Release</h1><p id="cadence">We publish a build every week.</p>' +
        '<lf-group id="channel-ask" label="Which channel first?"><h2 id="channel-ask-h">Which channel first?</h2>' +
        '<lf-options id="channel"><lf-option id="beta">Beta first</lf-option><lf-option id="both">Both at once</lf-option></lf-options></lf-group>' +
        '<p id="notes">Release notes come from merged titles.</p>',
    ),
  );
  askInThread(served, "cadence", "Can you check the cadence?");
  askInThread(served, "notes", "Can you check the notes?");
  await openPage(page, served.url);
  await resized(page, 1440, 900);

  const view = await openQuestions(page);
  await expect(view.locator(".lf-fp-work-item")).toHaveText([
    /Can you check the cadence/,
    /Which channel first/,
    /Can you check the notes/,
  ]);
  await expectWalkCyclesCards(page, view, 3);
});

test("the chosen grouping orders Questions and the q walk alike", async ({
  page,
  serve,
}) => {
  const served = await serve(GROUPED_PAGE);
  askInThread(served, "reap", FORK_QUESTION);
  await openPage(page, served.url);
  // 1400px height keeps every stop above the open panel.
  await resized(page, 1440, 1400);

  let view = await openQuestions(page);
  const chooser = page.getByRole("combobox", { name: "Group questions" });
  await expect(chooser).toHaveValue("place");
  const groups = view.locator(".lf-fp-work-list > .lf-rows-head");
  await expect(groups).toHaveText([/^\s*Implementation\s*$/, /^\s*Rollout\s*$/]);
  const forkRe = new RegExp(FORK_QUESTION.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  let cards = view.locator(".lf-fp-work-item");
  await expect(cards).toHaveText([
    /Which exit code/,
    forkRe,
    /Include self-hosted runners/,
  ]);
  await expect(cards.locator(".lf-fp-work-place")).toHaveCount(0);
  await expect(
    onCard(page, "widget:exit").getByRole("button", { name: "75" }),
  ).toBeVisible();

  await chooser.selectOption("kind");
  await expect(groups).toHaveText([/^\s*Options\s*$/, /^\s*Reply\s*$/]);
  await page.reload();
  await waitUntilReady(page);
  view = await openQuestions(page);
  await expect(page.getByRole("combobox", { name: "Group questions" })).toHaveValue(
    "kind",
  );
  cards = view.locator(".lf-fp-work-item");
  await expect(cards).toHaveText([
    /Which exit code/,
    /Include self-hosted runners/,
    forkRe,
  ]);
  await expect(cards.locator(".lf-fp-work-place")).toHaveText([
    "Implementation",
    "Rollout",
    "Implementation",
  ]);
  await expectWalkCyclesCards(page, view, 3);
});

test("a regrouping that keeps Questions' order keeps one tab stop", async ({
  page,
  serve,
}) => {
  const served = await serve(WALKED_PAGE);
  await openPage(page, served.url);
  const view = await openQuestions(page);
  const cards = view.locator(".lf-fp-work-item");
  await expect(cards).toHaveCount(8);
  const walkKeys = () =>
    cards.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset["lfWalkKey"]));
  const order = await walkKeys();
  const stops = view.locator('.lf-fp-work-item[tabindex="0"]');
  await expect(stops).toHaveCount(1);

  await page.getByRole("combobox", { name: "Group questions" }).selectOption("kind");
  await expect(cards.locator(".lf-fp-work-place")).toHaveCount(8);
  expect(await walkKeys()).toEqual(order);
  await expect(stops).toHaveCount(1);
});

test("By place, Questions and the q walk go down the page", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "a part the page returns to",
      `<h1 id="title">Returning</h1>${ask("one", "h2")}<section id="umbrella"><h2>Umbrella</h2>${ask("two", "h3")}${ask("three", "h3")}</section>${ask("four", "h2")}`,
    ),
  );
  await openPage(page, served.url);
  // 1400px height keeps every stop above the open panel.
  await resized(page, 1440, 1400);
  const view = await openQuestions(page);
  await expect(
    view.locator(".lf-fp-work-list > .lf-rows-head .lf-row-main"),
  ).toHaveText(["Returning", "Umbrella", "Returning"]);
  const cards = view.locator(".lf-fp-work-item");
  const keys = ["widget:one-q", "widget:two-q", "widget:three-q", "widget:four-q"];
  for (const [at, key] of keys.entries()) {
    await expect(cards.nth(at)).toHaveAttribute("data-lf-key", key);
  }
  await expectWalkCyclesCards(page, view, 4);
});

test("Questions places an item by its tab's title or label", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "tabbed asks",
      '<h1 id="title">Every plan</h1><lf-tabs id="plans">' +
        '<lf-tab id="tab-first" label="First plan"><header><h1 id="first-title">Move the runs into one sandbox</h1></header>' +
        '<section><h2 id="first-context">What needs to change</h2><p>The checkout stays fixed.</p></section>' +
        '<section><lf-group id="first-ask" label="Include self-hosted runners?"><h3 id="first-ask-h">Include self-hosted runners?</h3>' +
        '<lf-options id="first-q"><lf-option id="first-yes">Yes</lf-option><lf-option id="first-no">No</lf-option></lf-options></lf-group></section></lf-tab>' +
        '<lf-tab id="tab-second" label="Second plan"><lf-group id="second-ask" label="Ship on Tuesday?"><h3 id="second-ask-h">Ship on Tuesday?</h3>' +
        '<lf-options id="second-q"><lf-option id="second-yes">Yes</lf-option><lf-option id="second-no">No</lf-option></lf-options></lf-group></lf-tab></lf-tabs>',
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const view = await openQuestions(page);
  await expect(view.locator(".lf-rows-group > .lf-rows-head .lf-row-main")).toHaveText([
    "Move the runs into one sandbox",
    "Second plan",
  ]);
});

test("Questions follows a name or an id the page changes", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "two parts",
      '<h1 id="title">Two parts</h1><section><h2 id="first-h">First part</h2>' +
        '<lf-group id="ask-a" label="Question A"><h3 id="ask-a-h">Question A</h3><lf-options id="a"><lf-option id="a-yes">Yes</lf-option><lf-option id="a-no">No</lf-option></lf-options></lf-group></section>' +
        '<section><h2 id="second-h">Second part</h2><lf-group id="ask-b" label="Question B"><h3 id="ask-b-h">Question B</h3><lf-options id="b"><lf-option id="b-yes">Yes</lf-option><lf-option id="b-no">No</lf-option></lf-options></lf-group>' +
        '<div id="inner"><lf-group id="ask-c" label="Question C"><h3 id="ask-c-h">Question C</h3><lf-options id="c"><lf-option id="c-yes">Yes</lf-option><lf-option id="c-no">No</lf-option></lf-options></lf-group></div></section>',
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const view = await openQuestions(page);
  const heads = view.locator(".lf-fp-work-list > .lf-rows-head .lf-row-main");
  await expect(heads).toHaveText(["First part", "Second part"]);

  await page.evaluate(() =>
    document.querySelector("#inner")!.setAttribute("aria-label", "Third part"),
  );
  await panelInPage.call("present", page);
  await expect(heads).toHaveText(["First part", "Second part", "Third part"]);

  await page.evaluate(() => {
    const first = document.querySelector("#ask-a")!;
    const last = document.querySelector("#ask-c")!;
    first.id = "ask-swap";
    last.id = "ask-a";
    first.id = "ask-c";
  });
  await panelInPage.call("present", page);
  await expect(view.locator(".lf-fp-work-item")).toHaveCount(3);
  await page.waitForFunction(
    () =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '.lf-fp-view[data-lf-route="work-list"] .lf-fp-work-item',
        ),
      ]
        .map((c) => c.dataset["lfKey"])
        .join() === "widget:c,widget:b,widget:a",
  );
});

test("an answer in Questions keeps its groups and the q walk in one order", async ({
  page,
  serve,
}) => {
  const served = await serve(GROUPED_PAGE);
  askInThread(served, "reap", FORK_QUESTION);
  await openPage(page, served.url);
  // 1400px height keeps every stop above the open panel.
  await resized(page, 1440, 1400);

  const view = await openQuestions(page);
  await page.getByRole("combobox", { name: "Group questions" }).selectOption("kind");
  const exitCode = onCard(page, "widget:exit");
  await exitCode.getByRole("button", { name: "75" }).click();
  await roundTrip(page);
  await expect(exitCode.locator(".lf-fp-said")).toContainText("Answered: 75");
  await expect(view.locator(".lf-fp-work-list > .lf-rows-head")).toHaveText([
    /^\s*Options\s*$/,
    /^\s*Reply\s*$/,
  ]);
  await expect(
    page.locator(".lf-fp-filters button", { hasText: "Questions" }),
  ).toHaveText("Questions 2");

  const runners = onCard(page, "widget:runners");
  for (let i = 0; i < 2; i += 1) {
    await page.keyboard.press("q");
    await rendered(page);
    if ((await runners.getAttribute("data-lf-walked")) !== null) break;
  }
  await expect(runners).toHaveAttribute("data-lf-walked", "");
  await expectWalkPosition(page, "Question 1 of 2");
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 2 of 2");
});

const ARRIVAL_CASES: readonly (readonly [
  string,
  string,
  string,
  number,
  number,
  string,
  number | "band" | null,
])[] = [
  ["in-its-band", WALKED_PAGE, "title", 0, 8, "widget:pick-7", null],
  [
    "heading-a-band",
    leafPage(
      "a part the page returns to, asked about above",
      `<h1 id="title">Parent</h1><p id="opening">Where the work starts.</p><section id="inside"><h2>Inside</h2>${ask("in", "h3")}</section>` +
        Array.from({ length: 6 }, (_, i) => ask(`after-${i + 1}`, "h2")).join(""),
    ),
    "opening",
    0,
    7,
    "widget:after-6-q",
    null,
  ],
  [
    "splitting-its-band",
    leafPage(
      "a band a part splits",
      `<h1 id="title">Parent</h1>${Array.from({ length: 2 }, (_, i) => ask(`before-${i + 1}`, "h2")).join("")}` +
        `<section id="inside"><h2>Inside</h2><p id="inner">Inner words.</p></section>` +
        Array.from({ length: 6 }, (_, i) => ask(`after-${i + 1}`, "h2")).join(""),
    ),
    "inner",
    2,
    8,
    "widget:after-5-q",
    null,
  ],
  [
    "above-its-band-s-first-card",
    WALKED_PAGE.replace(
      '<lf-group id="ask-1"',
      '<p id="intro">Preparation.</p><lf-group id="ask-1"',
    ).replace(
      '<lf-option id="yes-1">',
      Array.from(
        { length: 10 },
        (_, n) =>
          `<lf-option id="extra-${n}">Choose the complete deployment configuration for environment number ${n}</lf-option>`,
      ).join("") + '<lf-option id="yes-1">',
    ),
    "intro",
    0,
    8,
    "widget:pick-2",
    205,
  ],
  [
    "under-the-stuck-band",
    WALKED_PAGE.replace(
      '<lf-group id="ask-3"',
      '<p id="between">Between.</p><lf-group id="ask-3"',
    ),
    "between",
    2,
    8,
    "widget:pick-3",
    "band",
  ],
];

for (const [name, source, askedOn, askedAt, count, readKey, readAt] of ARRIVAL_CASES) {
  test(
    `an item arriving above takes its walk place and moves no card read (${name})`,
    { tag: name === "heading-a-band" ? "@firefox" : [] },
    async ({ page, serve }) => {
      const served = await serve(source);
      await openPage(page, served.url);
      await resized(page, 1000, 560);
      const view = await openQuestions(page);
      const cards = view.locator(".lf-fp-work-item");
      await expect(cards).toHaveCount(count);
      const read = onCard(page, readKey);

      const offset =
        readAt === "band"
          ? (await boxOf(view.locator(".lf-rows-head").first())).height
          : readAt;
      if (offset === null) {
        await view.evaluate((v) => {
          v.scrollTop = v.scrollHeight;
        });
      } else {
        await view.evaluate(
          (v, [key, at]) => {
            const card = v.querySelector(`.lf-fp-work-item[data-lf-key="${key}"]`)!;
            v.scrollTop +=
              card.getBoundingClientRect().top - v.getBoundingClientRect().top - at;
          },
          [readKey, offset] as const,
        );
      }
      const before = await boxOf(read);
      askInThread(served, askedOn, "Can you check this part?");
      await told(page);
      await expect(cards).toHaveCount(count + 1);
      await expect(cards.nth(askedAt)).toContainText("Can you check this part?");
      expectNear((await boxOf(read)).y, before.y, 1);
    },
  );
}

test("the agent's first goal regroups Questions and moves no card read", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(WALKED_PAGE);
  await openPage(page, served.url);
  await resized(page, 1000, 560);
  const view = await openQuestions(page);
  const chooser = page.getByRole("combobox", { name: "Group questions" });
  await expect(chooser).toHaveValue("place");
  const read = onCard(page, "widget:pick-5");
  await view.evaluate((v) => {
    v.scrollTop = 298;
  });
  const before = await boxOf(read);

  const goal = (
    JSON.parse(
      await runLeaf(
        ["task", "create", served.pageDir, "page", "--title", "Settle the release"],
        isolatedSession.env,
      ),
    ) as { id: string }
  ).id;
  await runLeaf(
    [
      "thread",
      "create",
      served.pageDir,
      "--title",
      "Release day",
      "--question",
      "--parent",
      goal,
      "--text",
      "Which day?",
    ],
    isolatedSession.env,
  );
  await told(page);
  await expect(chooser).toHaveValue("plan");
  await expect(view.locator(".lf-rows-head").first()).toContainText(
    "Settle the release",
  );
  expectNear((await boxOf(read)).y, before.y, 1);

  await chooser.selectOption("kind");
  await expect(view.locator(".lf-rows-head").first()).toContainText("Options");
  expect(await view.evaluate((v) => v.scrollTop)).toBe(0);
});

test("an arrival leaves the card read while a Done card stands open", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a long kit list",
      '<h1 id="title">Kit</h1><p id="lead">Preparation.</p>' +
        Array.from({ length: 20 }, (_, i) => ask(`part-${i + 1}`, "h2")).join(""),
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1000, 560);
  await page.locator("#part-20-yes").click();
  await roundTrip(page);

  const view = await openQuestions(page);
  await showDone(page);
  const done = onCard(page, "widget:part-20-q");
  await done.locator(".lf-row").first().click();
  await expect(done).toHaveAttribute("data-lf-open", "");
  await rendered(page);

  const read = onCard(page, "widget:part-10-q");
  await view.evaluate((v) => {
    const card = v.querySelector('.lf-fp-work-item[data-lf-key="widget:part-10-q"]')!;
    v.scrollTop +=
      card.getBoundingClientRect().top - v.getBoundingClientRect().top - 115;
  });
  const before = await boxOf(read);
  askInThread(served, "lead", "Is the kit ready?");
  await told(page);
  await expect(
    view.locator(".lf-fp-work-item").filter({ hasText: "Is the kit ready?" }),
  ).toHaveCount(1);
  await waitUntilReady(page);
  await rendered(page);
  expectNear((await boxOf(read)).y, before.y, 1);
});

test(
  "a band sliding over the stuck one covers it whole",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "two parts with questions",
        '<h1 id="title">Release plan</h1><section id="build"><h2>Build</h2>' +
          Array.from({ length: 3 }, (_, i) => ask(`build-${i + 1}`, "h3")).join("") +
          '</section><section id="ship"><h2>Ship</h2>' +
          Array.from({ length: 3 }, (_, i) => ask(`ship-${i + 1}`, "h3")).join("") +
          "</section>",
      ),
    );
    await openPage(page, served.url);
    await resized(page, 1000, 420);
    const view = await openQuestions(page);
    const bands = view.locator(".lf-fp-work-list > .lf-rows-head");
    await expect(bands).toHaveText([/Build/, /Ship/]);
    await rendered(page);

    const place = (distance: number) =>
      view.evaluate(async (v, dist) => {
        const incoming = v.querySelectorAll(".lf-fp-work-list > .lf-rows-head")[1]!;
        v.scrollTop +=
          incoming.getBoundingClientRect().top - v.getBoundingClientRect().top - dist;
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        );
        const box = v.getBoundingClientRect();
        const top = incoming.getBoundingClientRect().top;
        return { x: box.left, y: box.top, width: box.width, height: top - box.top };
      }, distance);

    const words = bands.first().locator(".lf-row-main");
    for (const distance of [6, 12, 20, 26]) {
      const strip = await place(distance);
      const shown = await page.screenshot({ clip: strip });
      await words.evaluate((el: HTMLElement) => {
        el.style.color = "transparent";
      });
      await rendered(page);
      const hidden = await page.screenshot({ clip: strip });
      await words.evaluate((el: HTMLElement) => {
        el.style.color = "";
      });
      await rendered(page);
      expect(shown.equals(hidden), `stuck band shows ${distance}px above`).toBe(true);
    }

    await place(80);
    expect(
      await view.evaluate((v) => {
        const incoming = v.querySelectorAll(".lf-fp-work-list > .lf-rows-head")[1]!;
        const box = incoming.getBoundingClientRect();
        return (
          document
            .elementFromPoint(box.left + 30, box.top - 6)
            ?.closest(".lf-rows-head") === incoming
        );
      }),
    ).toBe(false);
  },
);

test("Questions shows the explanation after a choice label", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "card options",
      `<h1 id="title">Sidebar</h1><lf-group id="stick-ask" label="How should a long sidebar stick?"><h2 id="stick-ask-h">How should a long sidebar stick?</h2><lf-options id="stick">` +
        `<lf-option id="stick-box" label="Wrap the blocks in one box" recommended><small class="lf-tag">two days</small> <strong>Wrap the blocks in one box</strong> One mechanism for any number of <em>blocks</em>. <svg class="lf-drawing" viewBox="0 0 10 10"><text x="1" y="8">fig</text></svg></lf-option>` +
        `<lf-option id="stick-aside" label="Stick the aside itself"><strong>Stick the aside itself</strong> It covers the footer.</lf-option>` +
        `<lf-option id="stick-rule" label="Keep the one-block rule"><strong>Keep the one-block rule</strong> <p>Authors keep writing one block.</p></lf-option>` +
        `<lf-option id="stick-none">Leave it</lf-option></lf-options></lf-group>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 390, 844);
  await openQuestions(page);

  const card = onCard(page, "widget:stick");
  const choices = card.locator(".lf-fp-answer[aria-pressed]");
  await expect(choices).toHaveCount(5);
  const [box, aside, rule, none] = [0, 1, 2, 3].map((i) => choices.nth(i));
  await expect(box!.locator(".lf-fp-choice-name")).toHaveText(
    "Wrap the blocks in one box",
  );
  await expect(box!).toHaveAccessibleName(
    /^Wrap the blocks in one box\W+recommended\b/,
  );
  await expect(box!.locator(".lf-fp-choice-says")).toHaveText(
    "One mechanism for any number of blocks.",
  );
  await expect(aside!.locator(".lf-fp-choice-says")).toHaveText(
    "It covers the footer.",
  );
  await expect(rule!.locator(".lf-fp-choice-says")).toHaveText(
    "Authors keep writing one block.",
  );
  await expect(none!).toHaveText("Leave it");

  await aside!.click();
  await roundTrip(page);
  await expect(page.locator("#stick-aside")).toHaveAttribute("selected", "");
  await card.getByRole("button", { name: "Undo" }).click();
  await roundTrip(page);
  await expect(page.locator("#stick-aside")).not.toHaveAttribute("selected", "");
  await expect(aside!.locator(".lf-fp-choice-says")).toHaveText(
    "It covers the footer.",
  );
});

test("a group's Done on its card commits rather than reading as a choice", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "done on its card",
      `<h1 id="title">Tags</h1><lf-group id="tags-ask" label="Which tags?"><h2 id="tags-ask-h">Which tags?</h2><lf-options id="tags" multiple>` +
        `<lf-option id="tag-alpha" label="Alpha" recommended selected><strong>Alpha</strong> The first tag.</lf-option>` +
        `<lf-option id="tag-beta" label="Beta"><strong>Beta</strong> The second tag.</lf-option></lf-options></lf-group>`,
    ),
  );
  await openPage(page, served.url);
  await openQuestions(page);
  const card = onCard(page, "widget:tags");
  const toldChoices = card.locator(".lf-fp-answer[data-lf-told]");
  await expect(toldChoices).toHaveCount(2);
  const done = card.getByRole("button", { name: "Done", exact: true });
  await expect(done).toHaveText("Done");
  expect((await boxOf(done)).width).toBeLessThan(
    (await boxOf(toldChoices.first())).width / 3,
  );
  await done.click();
  await roundTrip(page);
  await expect(page.locator("#tags .lf-done")).toHaveAttribute("aria-pressed", "true");
});

test("a choice asked in a thread answers on its card", async ({ page, serve }) => {
  const served = await serve(leafPage("ship plan", '<h1 id="title">Ship plan</h1>'), {
    events: [
      {
        kind: "comment",
        author: "agent",
        agent: "Claude",
        revision: 1,
        text: SHIP_CHOICE_TEXT,
      },
    ],
  });
  await openPage(page, served.url);
  await expect(page.locator("#ship")).toHaveCount(0);

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+q");
  await panelSettled(page, true, "work-list");
  await page.keyboard.press("ArrowDown");
  const card = onCard(page, "widget:ship");
  await expect(card).toBeFocused();
  await expectKeyFaces(card.locator("#ship-friday .lf-key-badge"), "1");
  await expectKeyFaces(card.locator("#ship-wait .lf-key-badge"), "2");
  await rendered(page);
  await expect(card.locator(".lf-fp-answer:visible")).toHaveCount(0);

  await sending(page, "the pick", () => page.keyboard.press("1"));
  const event = (await served.readEvents()).at(-1)!;
  expect([event.kind, event["widget"], event["verb"]]).toEqual([
    "action",
    "ship",
    "choose",
  ]);
  expect((event["detail"] as Record<string, unknown>)["value"]).toEqual([
    "ship-friday",
  ]);
  await expect(card.locator(".lf-fp-said")).toHaveText("Answered: Ship Friday");

  const doneSays = async () => {
    await openQuestions(page);
    await showDone(page);
    await expect(card).toHaveAttribute("data-lf-list", "done");
    await expect(card.locator(".lf-fp-work-says > .lf-fp-value")).toHaveText(
      "Answered: Ship Friday",
    );
  };
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await doneSays();
  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  await expect(page.locator("#ship")).toHaveCount(0);
  await doneSays();
});

test("a choice in a thread the page shows stays there with Questions open", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "diff choice",
      '<h1 id="title">Review the changed line</h1><lf-diff id="patch" source="review-patch"></lf-diff>' +
        '<p id="tail">The rollout can proceed once the line is reviewed.</p>',
    ),
  );
  await served.setData(
    "review-patch",
    'diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-return "old"\n+return "new"\n',
  );
  served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Claude",
    revision: 1,
    anchor: {
      element: "patch",
      datum: JSON.stringify(["app.py", "new", 'return "new"']),
      source: "review-patch",
    },
    text: SHIP_CHOICE_TEXT,
  });
  await openPage(page, served.url);

  const thread = page.locator("#patch .lf-page-thread");
  await expect(thread.locator("#ship")).toBeVisible();
  const tail = (await boxOf(page.locator("#tail"))).y;

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+q");
  await panelSettled(page, true, "work-list");
  await page.keyboard.press("ArrowDown");
  const card = onCard(page, "widget:ship");
  await expect(card).toBeFocused();
  await expect(card.locator(".lf-fp-asked .lf-msg")).toContainText("Ship on Friday?");
  await expect(card.locator("#ship")).toBeVisible();
  await expect(card.locator(".lf-fp-answer")).toHaveCount(0);
  await expect(thread.locator("#ship")).toBeVisible();
  expect((await boxOf(page.locator("#tail"))).y).toBe(tail);

  await sending(page, "the pick", () => page.keyboard.press("1"));
  await expect(thread.locator("#ship-friday")).toHaveAttribute("selected", "");
  await expect(card.locator("#ship-friday")).toHaveAttribute("selected", "");
});

test(
  "a thread choice's card shows the choice once as its thread opens and closes",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "anchored choice",
        '<h1 id="title">Ship plan</h1><p id="risk">The migration has run on staging twice without a failure.</p>',
      ),
      {
        events: [
          {
            kind: "comment",
            author: "agent",
            agent: "Claude",
            revision: 1,
            anchor: { element: "risk" },
            text: SHIP_CHOICE_TEXT,
          },
        ],
      },
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const view = await openQuestions(page);
    const card = onCard(page, "widget:ship");
    const margin = page.locator(".lf-margin-preview");
    const shown = () =>
      card.evaluate((el) => ({
        options: Boolean(el.querySelector("#ship")?.checkVisibility()),
        choices: [...el.querySelectorAll(".lf-fp-answer")].filter((c) =>
          c.checkVisibility(),
        ).length,
      }));

    await expect(card.locator("#ship")).toBeVisible();
    await rendered(page);
    expect(await shown()).toEqual({ options: true, choices: 0 });

    await page.keyboard.press("q");
    await expect(margin.locator("#ship")).toBeVisible();
    await expect(view).toBeVisible();
    expect(await shown()).toEqual({ options: true, choices: 0 });

    await sending(page, "the margin pick", () => page.keyboard.press("1"));
    await expect(margin.locator("#ship-friday")).toHaveAttribute("selected", "");
    await expect(card.locator("#ship-friday")).toHaveAttribute("selected", "");

    await page.keyboard.press("Escape");
    await expect(margin.locator("#ship")).toBeHidden();
    await expect(view).toBeVisible();
    expect(await shown()).toEqual({ options: true, choices: 0 });
  },
);

test("an answer about a decision rides on the decision's card", async ({
  page,
  serve,
}) => {
  const served = await serve(TWO_DECISIONS_PAGE);
  const { reply } = threadAboutTheTimeline(served);
  await openPage(page, served.url);

  for (const [decision, at] of [
    ["timeline-ask", 1],
    ["ship-ask", 2],
    ["timeline-ask", 1],
  ] as const) {
    await page.keyboard.press("q");
    await expectWalkPosition(page, `Question ${at} of 2`);
    await expect(page.locator(`#${decision}`)).toBeFocused();
  }
  let view = await openQuestions(page);
  const cards = view.locator(".lf-fp-work-item");
  await expect(cards).toHaveCount(2);
  const carrier = onCard(page, "widget:timeline");
  await expect(carrier.locator(".lf-fp-asked")).toContainText("Previews added");

  const name = await boxOf(carrier.locator(".lf-fp-prompt"));
  const said = await boxOf(carrier.locator(".lf-fp-asked .lf-msg-head"));
  const gap = said.y - (name.y + name.height);
  expect(gap >= 0 && gap < said.height / 2).toBe(true);

  const before = await boxOf(onCard(page, "widget:ship"));
  await carrier.getByRole("button", { name: "Land it" }).click();
  await expect(carrier.locator(".lf-fp-said")).toHaveText("Answered: Land it");
  await expect(carrier.getByRole("button", { name: "Reply" })).toBeVisible();
  await told(page);
  await expect(cards).toHaveCount(2);
  await expect(carrier.locator(".lf-fp-asked")).toContainText("Previews added");
  expectNear((await boxOf(onCard(page, "widget:ship"))).y, before.y, 1);

  await page.keyboard.press("Escape");
  view = await openQuestions(page);
  await expect(
    view.locator(`.lf-fp-work-item[data-lf-key='message:${reply}']`),
  ).toBeVisible();
});

test("a decision answered on its card stays under the goal the card carries", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(TWO_DECISIONS_PAGE);
  const goal = (
    JSON.parse(
      await runLeaf(
        ["task", "create", served.pageDir, "page", "--title", "Set the timeline"],
        isolatedSession.env,
      ),
    ) as { id: string }
  ).id;
  await runLeaf(
    [
      "thread",
      "create",
      served.pageDir,
      "--element",
      "timeline-ask",
      "--title",
      "Freeze",
      "--question",
      "--parent",
      goal,
      "--text",
      "When does the freeze start?",
    ],
    isolatedSession.env,
  );
  await openPage(page, served.url);
  const view = await openQuestions(page);
  const heads = view.locator(".lf-fp-work-list > .lf-rows-head");
  await expect(heads).toHaveText([/Set the timeline/, /Not in/]);
  await onCard(page, "widget:timeline")
    .getByRole("button", { name: "Land it" })
    .click();
  await roundTrip(page);
  await expect(heads).toHaveText([/Set the timeline/, /Not in/]);
});

test("a decision answered on the page keeps the answer it carries listed", async ({
  page,
  serve,
}) => {
  const served = await serve(TWO_DECISIONS_PAGE);
  const { reply } = threadAboutTheTimeline(served);
  await openPage(page, served.url);
  await expect(page.locator(".lf-fp-icon .lf-fp-badge")).toHaveText("2");

  await holdRoutes(page, "**/api/event", async (held) => {
    await Promise.all([held, page.locator("#tl-land").click()]);
    const lists = await workListsInPage.call("workLists", page);
    expect(lists.onUser).toEqual([["widget:ship", []]]);
    expect(lists.done).toContainEqual(["widget:timeline", [`message:${reply}`]]);
    await expect(page.locator(".lf-fp-icon .lf-fp-badge")).toHaveText("1");
  });
});

test("an answer about two decisions stays on the card that carried it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    TWO_DECISIONS_PAGE.replace(
      '</lf-options></lf-group>\n<lf-group id="ship-ask" label="Ship on Friday?">',
      "</lf-options>",
    ),
  );
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Both need previews.",
    anchor: { element: "timeline-ask" },
  }).id;
  served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    revision: 1,
    parent: root,
    responds: root,
    text: "Previews added for both.",
    question: true,
  });
  await openPage(page, served.url);
  const view = await openQuestions(page);
  const carrier = onCard(page, "widget:timeline");
  await expect(carrier.locator(".lf-fp-asked")).toContainText("Previews added");
  await carrier.getByRole("button", { name: "Land it" }).click();
  await told(page);
  await expect(onCard(page, "widget:ship").locator(".lf-fp-asked")).toHaveCount(0);
  await expect(view.locator(".lf-fp-asked")).toHaveCount(1);
  await expect(carrier.locator(".lf-fp-asked")).toContainText("Previews added");
});

test("a carried answer the agent ends stays on its card not in Done", async ({
  page,
  serve,
}) => {
  const served = await serve(TWO_DECISIONS_PAGE);
  const { reply } = threadAboutTheTimeline(served);
  await openPage(page, served.url);
  const view = await openQuestions(page);
  const carrier = onCard(page, "widget:timeline");
  await carrier.getByRole("button", { name: "Land it" }).click();
  await told(page);
  served.appendEvent({
    kind: "resolve",
    author: "agent",
    agent: "Claude",
    thread: reply,
  });
  await told(page);
  await expect(view.locator(".lf-fp-asked")).toHaveCount(1);
  await expect(carrier.locator(".lf-fp-asked")).toContainText("Previews added");
});

test("work views follow the same answer and its delivery", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Pilot",
      `<h1 id="title">Pilot</h1><lf-my-work id="my-work"></lf-my-work><lf-agent-work id="agent-work"></lf-agent-work><lf-work-plan id="shared-work"></lf-work-plan>` +
        `<lf-group id="who" label="Who goes first?"><h2>Who goes first?</h2><lf-options id="pilot"><lf-option id="staff">Staff only</lf-option><lf-option id="everyone">Everyone</lf-option></lf-options></lf-group>`,
    ),
    { packages: ["work"] },
  );
  await claimPage(served.pageDir, isolatedSession.env);
  await runLeaf(
    [
      "task",
      "create",
      served.pageDir,
      "page",
      "--title",
      "Checking access",
      "--status",
      "running",
      "--text",
      "Checking access",
    ],
    isolatedSession.env,
  );
  await openPage(page, served.url);

  const mine = page.locator("#my-work");
  const agent = page.locator("#agent-work");
  const shared = page.locator("#shared-work");
  await expect(agent).toContainText("Checking access");
  await expect(shared).toContainText("Checking access");
  await expect(mine.getByRole("button")).toContainText("Who goes first?");
  await page.emulateMedia({ media: "print" });
  await expect(mine.getByText("Who goes first?")).toBeVisible();
  await expect(shared.getByText("Who goes first?")).toBeVisible();
  await page.emulateMedia({ media: "screen" });

  const card = (await openQuestions(page)).locator('[data-lf-key="widget:pilot"]');
  await card.getByRole("button", { name: "Staff only" }).click();
  await expect(card.locator(".lf-fp-handoff")).toBeVisible();
  const transfer = shared.locator(".lf-plan-transfer");
  await expect(transfer).toContainText("Staff only");
  await expect(transfer).toMatchAriaSnapshot(`- text: Staff only Queued for Claude`);
  await expect(agent).toContainText("Staff only");
  await expect(mine.getByRole("button")).toHaveCount(0);

  await card.getByRole("button", { name: "Undo" }).click();
  await expect(mine.getByRole("button")).toContainText("Who goes first?");
  await expect(shared.locator(".lf-plan-transfer")).toHaveCount(0);

  served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Why staff?",
    anchor: { element: "pilot" },
  });
  await told(page);
  await mine.getByText("Questions waiting on Claude · 1").click();
  await expect(mine.locator(".lf-my-work-record")).toHaveText("Who goes first?");
  await expect(agent).not.toContainText("Staff only");
  await expect(agent).toContainText("Checking access");
});

test("the agent's work shows every word of a task", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Work",
      '<h1>Work</h1><p id="orders">Orders to check.</p><lf-agent-work id="agent-work"></lf-agent-work><lf-work-plan id="plan"></lf-work-plan>',
    ),
    { packages: ["work"] },
  );
  await claimPage(served.pageDir, isolatedSession.env);
  const words = "Reconcile every partially refunded order against the finance export "
    .repeat(3)
    .trim();
  served.appendEvent({
    kind: "task",
    author: "agent",
    agent: "Claude",
    id: "reconcile",
    subject: { kind: "element", id: "orders" },
    title: words,
    state: "on_hold",
    waiting_on: words,
  });
  const page = await openPage(
    await browser.newPage({ viewport: { width: 390, height: 844 } }),
    served.url,
  );
  for (const part of [".lf-agent-title", ".lf-agent-detail", ".lf-plan-detail"]) {
    const shown = page.locator(part);
    await expect(shown).toContainText("finance export");
    expect(
      await shown.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return (
          [...range.getClientRects()].at(-1)!.bottom <=
          el.getBoundingClientRect().bottom + 1
        );
      }),
    ).toBe(true);
  }
});

test("goals keep their steps in order as a check unlocks a decision", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const devDir = path.join(REPO_ROOT, "examples", "developer");
  const served = await serve(
    fs.readFileSync(path.join(devDir, "work-review.html"), "utf8"),
    {
      packages: JSON.parse(
        fs.readFileSync(path.join(devDir, "work-review.layer.json"), "utf8"),
      ) as string[],
      reading: false,
    },
  );
  const [firstEvent, ...restEvents] = fs
    .readFileSync(path.join(devDir, "work-review.jsonl"), "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0)
    .map(
      (l) =>
        JSON.parse(l) as {
          kind: string;
          author: "user" | "agent" | "page";
          [k: string]: unknown;
        },
    );
  const admitted = await served.postEvent(firstEvent!);
  for (const event of restEvents) {
    served.appendEvent(
      event["item"] === firstEvent!["id"] ? { ...event, item: admitted.id } : event,
    );
  }
  await claimPage(served.pageDir, { ...isolatedSession.env, LEAF_AGENT: "Codex" });
  await openPage(page, served.url);

  await page.getByRole("tab", { name: "By goal" }).click();
  const plan = page.getByRole("region", { name: "Plan", exact: true });
  await expect(plan.locator(".lf-plan-heading")).toHaveText([
    /^Launch the pilot.*1 of 6 done$/,
    /^Draft the release note.*0 of 1 done.*Later$/,
    "Not in the plan",
  ]);
  const [checks, note, outside] = await plan.locator(".lf-plan-section").all();
  await expect(checks!.locator(".lf-plan-title")).toHaveText([
    /^Replay last week/,
    /^Check access/,
    /^Test the rollback alert/,
    "Who gets the new index first?",
    "When should we roll back?",
    "Start the pilot?",
  ]);
  await expect(outside!.locator(".lf-plan-title")).toHaveText([
    "Which latency should trigger a rollback?",
  ]);
  await expect(
    note!.getByRole("button", { name: /contact after hours/ }),
  ).toBeVisible();
  const waiting = checks!.locator(".lf-plan-line", { hasText: "Start the pilot?" });
  await expect(waiting).toContainText(
    "Waiting on “Check access after a member leaves”",
  );
  await expect(waiting.locator(".lf-plan-status")).toHaveCount(0);
  const launch = plan.getByRole("button", { name: /Start the pilot/ });
  await expect(launch).toHaveCount(0);

  // A goal on hold inside the goal, whose own question waits on the user.
  served.appendEvent({
    kind: "task",
    author: "agent",
    agent: "Codex",
    id: "wr-signing",
    parent_task: "wr-checks",
    subject: { kind: "page" },
    title: "Sign the release",
    state: "on_hold",
    waiting_on: "a certificate",
  });
  served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Codex",
    revision: 1,
    parent_task: "wr-signing",
    title: "Certificate",
    text: "Whose certificate do we sign with?",
    question: true,
  });
  await told(page);
  const signing = checks!.locator(".lf-plan-line", { hasText: "Sign the release" });
  await expect(signing).toContainText("Waiting on a certificate");
  await expect(signing.locator(".lf-plan-status")).toHaveCount(0);

  const view = await openQuestions(page);
  await tabBtn(page, "Tasks").click();
  await view.locator(".lf-fp-settled", { hasText: "Plan" }).click();
  // The page's plan and the panel's mark a step alike.
  for (const steps of [checks!, view.locator(".lf-fp-plan").first()]) {
    const marks = steps.locator("svg[data-lf-symbol]");
    await expect(marks).toHaveCount(8);
    expect(
      await marks.evaluateAll((all) =>
        all.map((mark) =>
          ["data-lf-symbol", "data-lf-tone"].map((name) => mark.getAttribute(name)),
        ),
      ),
    ).toEqual([
      ["check", "muted"],
      ["waiting", "warn"],
      ["pause", "warn"],
      ["inbox", "ok"],
      ["inbox", "ok"],
      ["inbox", "ok"],
      ["inbox", "ok"],
      ["waiting", "accent"],
    ]);
  }
  await page.keyboard.press("Escape");

  await runLeaf(
    ["task", "status", served.pageDir, "wr-access", "done", "--text", "Access revoked"],
    isolatedSession.env,
  );
  await expect(checks!).toContainText("2 of 7 done");
  await expect(plan).toContainText("Access revoked");
  await expect(plan).not.toContainText("Waiting on “");
  await expect(launch).toContainText("Done · Check access after a member leaves");
  await launch.click();
  await expect(page.locator("#wr-ship")).toBeVisible();
});

test("a plan row reads with a long agent name on a phone", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Plan",
      '<h1>Plan</h1><p id="words">Orders to check.</p><div dir="rtl"><lf-work-plan id="plan"></lf-work-plan></div>',
    ),
    { packages: ["work"] },
  );
  const agent = "Release reconciliation worker for the finance export";
  await claimPage(served.pageDir, { ...isolatedSession.env, LEAF_AGENT: agent });
  for (const record of [
    {
      kind: "task",
      id: "orders",
      subject: { kind: "page" },
      title: "Orders",
      state: "later",
    },
    {
      kind: "task",
      id: "replay",
      parent_task: "orders",
      subject: { kind: "element", id: "words" },
      title: "Replay the orders",
      state: "later",
    },
  ]) {
    served.appendEvent({ author: "agent", agent, ...record });
  }
  const page = await openPage(
    await browser.newPage({ viewport: { width: 390, height: 844 } }),
    served.url,
  );

  const status = page.locator("#plan .lf-plan-status");
  await expect(status).toBeVisible();
  const line = await status.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).lineHeight),
  );
  expect((await boxOf(status)).height).toBeLessThan(2 * line);

  const count = page.locator("#plan .lf-plan-count");
  await expect(count).toContainText("0 of 1 done");
  const order = await count.evaluate((el) => {
    const words = document
      .createTreeWalker(el, NodeFilter.SHOW_TEXT)
      .nextNode() as Text;
    const at = (off: number) => {
      const r = document.createRange();
      r.setStart(words, off);
      r.setEnd(words, off + 1);
      return r.getBoundingClientRect().left;
    };
    return [at(0), at(words.length - 1)] as const;
  });
  expect(order[0]).toBeLessThan(order[1]);
});

test("a Done card that draws late leaves the card the reader scrolled to", async ({
  page,
  serve,
}) => {
  const served = await serve(WALKED_PAGE);
  await openPage(page, served.url);
  await resized(page, 1000, 560);
  served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Claude",
    revision: 1,
    text:
      "Ship this change?\n\n" +
      '<lf-options id="ship"><lf-option id="ship-yes">Yes</lf-option>' +
      '<lf-option id="ship-no">No</lf-option></lf-options>\n\n' +
      '<lf-diff id="review" source="review-patch"></lf-diff>',
  });
  // The message binds the diff's source, so its data is set after it.
  await served.setData(
    "review-patch",
    "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n" +
      "@@ -1 +1 @@\n-old\n+new\n",
  );
  await told(page);
  await openQuestions(page);
  const done = onCard(page, "widget:ship");
  await sending(page, "the pick", () => done.locator("#ship-yes").click());
  await expect(done.locator(".lf-fp-said")).toContainText("Answered");
  await page.keyboard.press("Escape");
  await panelSettled(page, false);

  // A fresh page loads the diff's renderer once the Done card opens, and it is held until
  // the reader has moved on.
  const renderer = await holdMatching(
    page,
    () => true,
    "**/vendor/pierre-diffs.esm.js",
  );
  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  const view = await openQuestions(page);
  await showDone(page);
  await done.locator(".lf-fp-work-line").click();
  await expect(done).toHaveAttribute("data-lf-open", "");
  const drawing = await renderer.next();

  const read = onCard(page, "widget:pick-4");
  const box = await boxOf(view);
  await page.mouse.move(box.x + 100, box.y + 110);
  const distance = Math.round((await boxOf(read)).y - box.y - 115);
  const target = (await view.evaluate((v) => v.scrollTop)) + distance;
  await page.mouse.wheel(0, distance);
  await expect
    .poll(async () => Math.abs((await view.evaluate((v) => v.scrollTop)) - target))
    .toBeLessThan(2);
  const before = (await boxOf(read)).y;
  await drawing.continue();
  await waitUntilReady(page);
  await rendered(page);
  await expect(
    done.locator("#review .lf-diff-line, #review [data-lf-datum]").first(),
  ).toBeAttached();
  expectNear((await boxOf(read)).y, before, 1);
});
