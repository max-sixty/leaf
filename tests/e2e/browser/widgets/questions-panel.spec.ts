/** Questions and Tasks in the floating panel: the lines and the places they keep, walk
 *  order, carried answers, and work-plan widgets. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as WidgetsQuestionsPanel from "../../../in_page/widgets_questions_panel.ts";
import type * as WorkLists from "../../../in_page/work_lists.ts";
import {
  boxOf,
  openQuestions,
  showDone,
  showTasks,
  textField,
  writeField,
} from "../../harness/actions.ts";
import { openLine } from "../../harness/panel.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { CHANGE_SHAPES_PAGE, serveQuestions } from "../../harness/pages.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  expectKeyFaces,
  expectNear,
  holdMatching,
  holdRoutes,
  openPage,
  PANEL,
  panelSettled,
  panelTabButton,
  panelView,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { claimPage, takeIn } from "../margin/helpers.ts";
import { expectWalkPosition } from "../navigation/helpers.ts";
import { expectQuestionsAnswered } from "../projection/helpers.ts";
import { QUESTION_WITH_CONTEXT_PAGE } from "./helpers.ts";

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
      name: c.querySelector(".lf-fp-work-name")?.textContent ?? null,
      said: c.querySelector(".lf-fp-work-said")?.textContent ?? null,
      w: Math.round(c.getBoundingClientRect().width),
      h: Math.round(c.getBoundingClientRect().height),
    })),
  );
}

/** Picks the first option of a card's question on the page, with Questions left open. */
async function answerBehind(page: Page, card: Locator): Promise<void> {
  const id = (await card.getAttribute("data-lf-key"))!.replace("widget:", "");
  await sending(page, "the answer", () =>
    page.locator(`#${id} .lf-pick`).first().dispatchEvent("click"),
  );
}

async function askInThread(
  served: ServedPage,
  section: string,
  question: string,
): Promise<void> {
  await served.appendEvent({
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

/** The agent does the work the user's last answer gave it. */
async function finishAnswer(page: Page, served: ServedPage) {
  const answer = (await served.readEvents()).findLast(({ kind }) => kind === "action")!;
  await served.run(["task", "status", served.pageDir, answer.id, "done"]);
  await told(page);
}

const SHIP_CHOICE_TEXT =
  "Ship on Friday?\n\n" +
  '<lf-options id="ship">' +
  '<lf-option id="ship-friday" label="Ship Friday"><strong>Ship Friday</strong></lf-option>' +
  '<lf-option id="ship-wait" label="Wait a week"><strong>Wait a week</strong></lf-option>' +
  "</lf-options>";

const askEach = (length: number, options?: Parameters<typeof leafPage>[2]) =>
  leafPage(
    "many asks",
    '<h1 id="title">Kit list</h1>' +
      Array.from(
        { length },
        (_, i) =>
          `<lf-group id="ask-${i + 1}" label="Bring item ${i + 1}?"><h2 id="ask-${i + 1}-h">Bring item ${i + 1}?</h2>` +
          `<lf-options id="pick-${i + 1}"><lf-option id="yes-${i + 1}">Yes</lf-option><lf-option id="no-${i + 1}">No</lf-option></lf-options></lf-group>`,
      ).join(""),
    options,
  );

const WALKED_PAGE = askEach(8);
const LONG_LIST = askEach(12);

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

async function threadAboutTheTimeline(served: ServedPage) {
  const root = (
    await served.appendEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "These need previews.",
      anchor: { element: "timeline-ask" },
    })
  ).id;
  const reply = (
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Claude",
      revision: 1,
      parent: root,
      responds: root,
      text: "Previews added; try each before deciding.",
      question: true,
    })
  ).id;
  return { root, reply };
}

test("Questions lists what waits on the user, and Tasks each answer once, open until the agent has done its work", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await resized(page, 1920, 900);
  expect(await readWorkItems(page)).toEqual([]);

  await openQuestions(page);
  const cards = await readWorkItems(page);
  expect(cards.map((c) => [c.id, c.list])).toEqual([
    ["widget:live-question", "user"],
    ["widget:sug-refill", "user"],
    ["widget:t-baffles-review", "user"],
    ["widget:t-bath-choice", "user"],
  ]);
  for (const c of cards) {
    expect(c.w > 100 && c.h > 20, String(c.id)).toBe(true);
  }
  const byId = Object.fromEntries(cards.map((c) => [c.id!, c]));
  expect(byId["widget:live-question"]!.name).toMatch(/^Where should sessions live\?/);
  expect(byId["widget:t-baffles-review"]!.name).toMatch(/^Are the baffles ready\?/);
  await showTasks(page);
  const answers = async () =>
    Object.fromEntries(
      (await readWorkItems(page))
        .filter(({ list }) => list === "done")
        .map((c) => [c.id!, c.said]),
    );
  expect(Object.keys(await answers())).toEqual(["widget:honored"]);
  expect((await answers())["widget:honored"]).toMatch(/^Answered/);

  await page.locator("#lq-token").click();
  await expectQuestionsAnswered(page, "2/5");
  await openQuestions(page);
  await expect(page.locator(`${QUESTIONS_VIEW} .lf-fp-work-item`)).toHaveCount(3);
  await showTasks(page);
  const picked = onCard(page, "widget:live-question");
  await expect(picked).toHaveCount(1);
  await expect(picked.locator(".lf-fp-work-said")).toContainText(
    "Answered: Signed tokens",
  );
  await expect(picked).not.toHaveAttribute("data-lf-state", "done");
  await finishAnswer(page, served);
  await expect(picked).toHaveAttribute("data-lf-state", "done");
  await expect(page.locator(".lf-fp-settled")).toHaveCount(0);
  await openQuestions(page);
  await expect((await showDone(page)).and(picked)).toHaveCount(1);
  await expect(picked).toHaveCount(1);

  await page
    .locator("[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=accept]")
    .click();
  await roundTrip(page);
  await openQuestions(page);
  await showTasks(page);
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

test("an answered question's card says what the press that answered it sent", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "answer words",
      `<h1 id="h">Answers</h1>
<lf-group id="cache-ask" label="Which cache?"><h2 id="cache-ask-h">Which cache?</h2><lf-options id="cache"><lf-option id="cache-none" label="No cache"><strong>No cache</strong> Read through.</lf-option></lf-options></lf-group>
<lf-group id="tags-ask" label="Which tags?"><h2 id="tags-ask-h">Which tags?</h2><lf-options id="tags" multiple><lf-option id="tag-alpha" label="Alpha" selected><strong>Alpha</strong></lf-option><lf-option id="tag-beta" label="Beta"><strong>Beta</strong></lf-option></lf-options></lf-group>
<lf-group id="tone-ask" label="Which notification?"><h2 id="tone-ask-h">Which notification?</h2><lf-playground id="tone" controls="top"><form><fieldset id="format"><legend>Format</legend><label id="format-banner"><input type="radio" name="format" value="banner" checked> Banner</label><label id="format-strip"><input type="radio" name="format" value="strip"> Strip</label></fieldset><button>Use these settings</button></form><p id="tone-preview">The notification.</p><output name="summary">Build the <output for="format"></output> notification.</output></lf-playground></lf-group>`,
    ),
  );
  await openPage(page, served.url);

  await writeField(textField(page.locator("#cache")), "**Redis** in front");
  await sending(page, "words of the user's own", () => page.keyboard.press("Enter"));
  await sending(page, "Done", () => page.locator("#tags .lf-done").click());
  const tone = page.locator("#tone");
  await sending(page, "a setting", () =>
    tone.getByRole("radio", { name: "Strip" }).check(),
  );
  await sending(page, "the settings", () =>
    tone.getByRole("button", { name: "Use these settings" }).click(),
  );
  await expectQuestionsAnswered(page, "3/3");
  // A setting tried since is not what the user sent.
  await tone.getByRole("radio", { name: "Banner" }).check();
  await expect(page.locator("#tone output[name=summary]")).toContainText("banner");

  await openQuestions(page);
  await showTasks(page);
  for (const [at, words] of Object.entries({
    "widget:cache": "Redis in front",
    "widget:tags": "Alpha",
    "widget:tone": "Build the strip notification.",
  })) {
    await expect(onCard(page, at).locator(".lf-fp-work-said")).toContainText(
      `Answered: ${words}`,
    );
  }
});

test("question lines keep identity and order when the live DOM moves", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await openQuestions(page);

  const cards = page.locator(`${QUESTIONS_VIEW} .lf-fp-work-item`);
  const order = [
    "widget:live-question",
    "widget:sug-refill",
    "widget:t-baffles-review",
    "widget:t-bath-choice",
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
  await sugRefill.locator(".lf-fp-work-line").focus();
  await panelInPage.call("present", page);
  expect(await cardKeys()).toEqual(order);
  expect(await panelInPage.all("keptCards", cards)).toBe(true);
  await expect(sugRefill.locator(".lf-fp-work-line")).toBeFocused();

  await page.evaluate(() => document.querySelector("#sug-refill")!.remove());
  await panelInPage.call("present", page);
  expect(await cardKeys()).toEqual(order);
  await expect(sugRefill.locator(".lf-fp-work-line")).toBeFocused();
  expect(
    await panelInPage.all(
      "keptCards",
      page.locator(
        `${QUESTIONS_VIEW} .lf-fp-work-item:not([data-lf-key='widget:sug-refill'])`,
      ),
    ),
  ).toBe(true);
});

test("a completed question persists, and its line says its current answer", async ({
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
  await finishAnswer(page, served);

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+a");
  await panelSettled(page, true, "work-list");
  await page.keyboard.press("ArrowDown");
  const done = page.locator(`${QUESTIONS_VIEW} [data-lf-walk-key="group:done"]`);
  await expect(done).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(done).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowDown");
  const card = onCard(page, "widget:storage-options");
  await expect(card.locator(".lf-fp-work-line")).toBeFocused();
  await expect(card).toHaveAttribute("data-lf-list", "done");
  await expect(card.locator(".lf-fp-work-said")).toContainText(
    "Answered: Pause offline editing",
  );

  await page.locator("#storage-evict").click();
  await roundTrip(page);
  await expect(page.locator("#storage-evict")).toHaveAttribute("selected", "");
  await expectQuestionsAnswered(page, "1/1");
  await openQuestions(page);
  await showTasks(page);
  await expect(card.locator(".lf-fp-work-said")).toContainText(
    "Answered: Drop the oldest documents",
  );
});

test("an answered boxless question is taken back from its line in Tasks", async ({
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
  await showTasks(page);
  const card = onCard(page, "widget:sug-delete");
  await expect(card).toHaveAttribute("data-lf-list", "done");
  await expect(card.locator(".lf-fp-work-said")).toContainText("Answered: Accepted");
  await card.getByRole("button", { name: "Undo" }).click();
  await roundTrip(page);
  await expect(page.locator("#sug-delete")).toBeVisible();
  await expectQuestionsAnswered(page, "0/4");
});

test("a row of Questions opened from the folded Leaf goes to its question", async ({
  page,
  serve,
}) => {
  const served = await serve.authored("alert-review");
  await openPage(page, served.url);
  await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+q");
  await panelSettled(page, true, "work-list");
  const cards = page.locator(`${QUESTIONS_VIEW} .lf-fp-work-item`);
  await expect(cards.first()).toBeInViewport({ ratio: 1 });
  const id = (await cards.first().getAttribute("data-lf-key"))!.replace("widget:", "");
  await page.keyboard.press("Enter");
  await panelSettled(page, false);
  await expect(page.locator(`:focus:has(#${id})`)).toBeInViewport();
  await sending(page, "the answer", () => page.keyboard.press("1"));
  expect((await served.readEvents()).at(-1)!["widget"]).toBe(id);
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

test("a question's row goes where q arrives", async ({ page, serve }) => {
  const served = await serve(CHANGE_SHAPES_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);

  await page.locator("#title").click();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 4 of 4");
  const landed = await page.evaluate(() => document.activeElement!.id);
  await page.locator("#title").click();

  await openQuestions(page);
  await onCard(page, "widget:shapes-q").locator(".lf-fp-work-line").click();
  await expect(page.locator(`#${landed}`)).toBeFocused();
});

test("the q walk brings its card into view where Questions stands beside its stops", async ({
  page,
  serve,
}) => {
  // Down the page's left, clear of the panel.
  const head = "<style>main { max-width: 340px; margin: 0 }</style>";
  const served = await serve(askEach(20, { head, layout: null }));
  await openPage(page, served.url);
  await resized(page, 1440, 700);
  const view = await openQuestions(page);
  await expect(view.locator(".lf-fp-work-item")).toHaveCount(20);

  for (const [key, at] of [
    ["Shift+q", 20],
    ["q", 1],
  ] as const) {
    const card = onCard(page, `widget:pick-${at}`);
    await expect(card).not.toBeInViewport();
    await page.keyboard.press(key);
    await expectWalkPosition(page, `Question ${at} of 20`);
    await expect(page.locator(`#ask-${at}`)).toBeFocused();
    await expect(card).toHaveAttribute("data-lf-walked", "");
    await expect(card).toBeInViewport({ ratio: 1 });
  }
});

for (const [window, width, height] of [
  ["wide", 1440, 900],
  ["phone-width", 390, 700],
] as const)
  test(`q and a digit answer every question in sight with Questions open (${window})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(WALKED_PAGE);
    await openPage(page, served.url);
    await resized(page, width, height);
    await openQuestions(page);
    for (let at = 1; at <= 8; at += 1) {
      await page.keyboard.press("q");
      await expect(page.locator(`#ask-${at}`)).toBeFocused();
      await scrollSettled(page);
      const options = page.locator(`#pick-${at}`);
      const { x, y, width: across, height: down } = await boxOf(options);
      // Nothing of Leaf's stands over either end of the answers.
      expect(
        await page.evaluate(
          ([px, top, foot]) =>
            [top, foot].map(
              (py) => document.elementFromPoint(px, py)?.closest("lf-options")?.id,
            ),
          [x + across / 2, y + 4, y + down - 4] as const,
        ),
      ).toEqual([`pick-${at}`, `pick-${at}`]);
      await sending(page, "the answer", () => page.keyboard.press("1"));
    }
    const answers = (await served.readEvents()).filter(({ kind }) => kind === "action");
    expect(answers.map(({ widget }) => widget)).toEqual(
      Array.from({ length: 8 }, (_, i) => `pick-${i + 1}`),
    );
    await expectQuestionsAnswered(page, "8/8");
  });

test("an answer makes no question's row taller, and says whole what became of it", async ({
  page,
  serve,
}) => {
  const asked = [
    "Bring item 1?",
    "Which of the two stores should the drafts move to on Monday?",
    "How many times should a failed payment be retried before the customer hears about it?",
  ];
  const served = await serve(
    asked.reduce(
      (html, words, i) => html.replaceAll(`Bring item ${i + 1}?`, words),
      WALKED_PAGE,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  const view = await openQuestions(page);
  const heights = () =>
    view
      .locator(".lf-fp-work-item")
      .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  const before = await heights();
  for (const [i] of asked.entries()) {
    const row = onCard(page, `widget:pick-${i + 1}`);
    await answerBehind(page, row);
    await expect(row.locator(".lf-fp-said")).toHaveText("Answered: Yes");
    const status = row.locator(".lf-fp-handoff");
    await expect(status).toBeVisible();
    expect(
      await status.evaluate((el) => {
        const end = el.closest(".lf-fp-work-said")!.getBoundingClientRect();
        return el.getBoundingClientRect().right - end.right;
      }),
    ).toBeLessThan(1);
  }
  const after = await heights();
  after.forEach((height, i) => expect(height).toBeLessThanOrEqual(before[i]!));
});

test("Questions lists its questions in the order q walks them", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "walk order",
      '<h1 id="title">Release</h1><p id="cadence">We publish a build every week.</p>' +
        '<lf-group id="channel-ask" label="Which channel first?"><h2 id="channel-ask-h">Which channel first?</h2>' +
        '<lf-options id="channel"><lf-option id="beta">Beta first</lf-option><lf-option id="both">Both at once</lf-option></lf-options></lf-group>' +
        '<p id="notes">Release notes come from merged titles.</p>',
    ),
  );
  await askInThread(served, "cadence", "Can you check the cadence?");
  await askInThread(served, "notes", "Can you check the notes?");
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

test("Questions keeps one tab stop as its lines open", async ({ page, serve }) => {
  const served = await serve(WALKED_PAGE);
  await askInThread(served, "title", "Can you check this part?");
  await openPage(page, served.url);
  const view = await openQuestions(page);
  const cards = view.locator(".lf-fp-work-item");
  await expect(cards).toHaveCount(9);
  const stops = view.locator('.lf-fp-work-line[tabindex="0"]');
  await expect(cards.first()).toHaveAttribute("data-lf-open", "");
  await expect(stops).toHaveCount(1);

  await cards.first().locator(".lf-fp-work-line").click();
  await expect(cards.first()).not.toHaveAttribute("data-lf-open", "");
  await expect(stops).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await expect(cards.nth(1).locator(".lf-fp-work-line")).toBeFocused();
  await expect(stops).toHaveCount(1);
});

test("Questions and the q walk go down the page", async ({ page, serve }) => {
  const ask = (name: string, heading: string) =>
    `<lf-group id="${name}" label="Question ${name}?"><${heading}>Question ${name}?</${heading}>` +
    `<lf-options id="${name}-q"><lf-option id="${name}-yes">Yes</lf-option><lf-option id="${name}-no">No</lf-option></lf-options></lf-group>`;
  const served = await serve(
    leafPage(
      "a part the page returns to",
      `<h1 id="title">Returning</h1>${ask("one", "h2")}<section id="umbrella"><h2>Umbrella</h2>${ask("two", "h3")}${ask("three", "h3")}</section>${ask("four", "h2")}`,
    ),
  );
  await openPage(page, served.url);
  // 1700px height keeps every stop above the open panel.
  await resized(page, 1440, 1700);
  const view = await openQuestions(page);
  const cards = view.locator(".lf-fp-work-item");
  const keys = ["widget:one-q", "widget:two-q", "widget:three-q", "widget:four-q"];
  for (const [at, key] of keys.entries()) {
    await expect(cards.nth(at)).toHaveAttribute("data-lf-key", key);
  }
  await expectWalkCyclesCards(page, view, 4);
});

test("Questions follows an id the page changes", async ({ page, serve }) => {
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
  await page.evaluate(() => {
    const first = document.querySelector("#ask-a")!;
    const last = document.querySelector("#ask-c")!;
    first.id = "ask-swap";
    last.id = "ask-a";
    first.id = "ask-c";
  });
  await panelInPage.call("present", page);
  const keys = () =>
    view
      .locator(".lf-fp-work-item")
      .evaluateAll((all) => all.map((line) => (line as HTMLElement).dataset["lfKey"]));
  // An open list keeps its lines in place, and opens next in the page's order.
  expect(await keys()).toEqual(["widget:a", "widget:b", "widget:c"]);
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await openQuestions(page);
  await expect.poll(keys).toEqual(["widget:c", "widget:b", "widget:a"]);
});

test("an answer in Questions keeps its line and the q walk in order", async ({
  page,
  serve,
}) => {
  const served = await serve(GROUPED_PAGE);
  await askInThread(served, "reap", FORK_QUESTION);
  await openPage(page, served.url);
  // 1400px height keeps every stop above the open panel.
  await resized(page, 1440, 1400);

  const view = await openQuestions(page);
  const lines = view.locator(".lf-fp-work-item");
  const keys = () =>
    lines.evaluateAll((all) =>
      all.map((line) => (line as HTMLElement).dataset["lfKey"]),
    );
  const order = await keys();
  expect(order).toHaveLength(3);
  const exitCode = onCard(page, "widget:exit");
  await answerBehind(page, exitCode);
  await expect(exitCode.locator(".lf-fp-said")).toContainText("Answered: 75");
  expect(await keys()).toEqual(order);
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
  await expectWalkPosition(page, "Question 2 of 2");
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 2");
});

test("questions the agent holds back keep their lines while Questions stands open", async ({
  page,
  serve,
}) => {
  const served = await serve(WALKED_PAGE);
  const asked = await served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Claude",
    revision: 1,
    text: "Friday or Monday?",
    question: true,
  });
  await openPage(page, served.url);
  const view = await openQuestions(page);
  const lines = view.locator(".lf-fp-work-item");
  const tops = () =>
    lines.evaluateAll((all) =>
      all.map((line) => [
        (line as HTMLElement).dataset["lfKey"],
        line.getBoundingClientRect().top,
      ]),
    );
  await expect(lines).toHaveCount(9);
  const before = await tops();
  await served.run([
    "task",
    "create",
    served.pageDir,
    "page",
    "--title",
    "Redraw the options",
    "--blocks",
    "widget:pick-2",
    "--blocks",
    `message:${asked.id}`,
  ]);
  await told(page);
  await expect(page.locator(".lf-fp-filters button").nth(1)).toHaveText("Questions 7");
  await rendered(page);
  expect(await tops()).toEqual(before);

  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await openQuestions(page);
  await expect(lines).toHaveCount(7);
});

for (const [name, first] of [
  ["a question", false],
  ["the agent's first goal", true],
] as const) {
  test(
    `${name} arriving moves nothing in Questions and waits for the next opening`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const served = await serve(LONG_LIST);
      await openPage(page, served.url);
      await resized(page, 1000, 420);
      const view = await openQuestions(page);
      const cards = view.locator(".lf-fp-work-item");
      await expect(cards).toHaveCount(12);
      const tops = async () => ({
        scroll: await view.evaluate((v) => v.scrollTop),
        lines: await cards.evaluateAll((all) =>
          all.map((line) => line.getBoundingClientRect().top),
        ),
      });
      await view.evaluate((v) => {
        v.scrollTop = v.scrollHeight;
      });
      const before = await tops();
      expect(before.scroll).toBeGreaterThan(0);
      if (first)
        await served.appendEvent({
          kind: "task",
          author: "agent",
          agent: "Claude",
          id: "release",
          subject: { kind: "page" },
          title: "Settle the release",
          state: "running",
        });
      await served.appendEvent({
        kind: "comment",
        author: "agent",
        agent: "Claude",
        revision: 1,
        anchor: { element: "title" },
        text: "Can you check this part?",
        question: true,
        ...(first && { parent_task: "release" }),
      });
      await told(page);
      await expect(page.locator(".lf-fp-filters button").nth(1)).toHaveText(
        "Questions 13",
      );
      await rendered(page);
      expect(await tops()).toEqual(before);

      await page.keyboard.press("Escape");
      await panelSettled(page, false);
      await openQuestions(page);
      await expect(cards).toHaveCount(13);
      const arrived = cards.filter({ hasText: "Can you check this part?" });
      await expect(arrived.locator(".lf-fp-work-under")).toHaveText(
        first ? ["Settle the release"] : [],
      );
    },
  );
}

test(
  "news in an unfolded goal and an unfolded task moves no line, the pointer's or any other",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(leafPage("Work", "<h1>Work</h1>"));
    const by = { author: "agent", agent: "Claude" } as const;
    const task = (id: string, facts: object = {}) =>
      served.appendEvent({
        ...by,
        kind: "task",
        id,
        subject: { kind: "page" },
        title: `Pack ${id}`,
        ...facts,
      });
    const finish = (item: string) =>
      served.appendEvent({
        ...by,
        kind: "task_status",
        item,
        state: "done",
        detail: "Every box is packed, labelled and stacked by the door. ".repeat(4),
      });
    await task("solo");
    await task("goal");
    for (const id of ["one", "two"]) await task(id, { parent_task: "goal" });
    await task("last");
    await openPage(page, served.url);
    await openQuestions(page);
    await panelTabButton(page, "Tasks").click();
    for (const id of ["solo", "goal", "last"]) await openLine(onCard(page, id));
    await onCard(page, "last").locator(".lf-fp-work-line").hover();
    const tops = () =>
      page
        .locator(`${QUESTIONS_VIEW} .lf-fp-work-item`)
        .evaluateAll((all) =>
          all.map((line) => [
            (line as HTMLElement).dataset["lfKey"],
            line.getBoundingClientRect().top,
          ]),
        );
    await rendered(page);
    const before = await tops();
    const state = (id: string) =>
      expect(onCard(page, id)).toHaveAttribute("data-lf-state", "done");
    for (const id of ["one", "solo"]) {
      await finish(id);
      await state(id);
      await rendered(page);
      expect(await tops()).toEqual(before);
    }
    await task("three", { parent_task: "goal" });
    await finish("two");
    await state("two");
    await rendered(page);
    expect(await tops()).toEqual(before);

    // Unfolded again, the task says its result whole and the goal shows its new step.
    for (const id of ["solo", "goal"])
      for (let press = 0; press < 2; press += 1)
        await onCard(page, id).locator(".lf-fp-work-line").first().click();
    await expect(onCard(page, "three")).toBeVisible();
    expect((await boxOf(onCard(page, "solo"))).height).toBeGreaterThan(
      (before[1]![1] as number) - (before[0]![1] as number),
    );
  },
);

test("Done unfolded at the foot of a list longer than the panel comes into sight", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Work", "<h1>Work</h1>"));
  const by = { author: "agent", agent: "Claude" } as const;
  for (let at = 0; at < 30; at += 1) {
    await served.appendEvent({
      ...by,
      kind: "task",
      id: `t${at}`,
      subject: { kind: "page" },
      title: `Pack box ${at}`,
    });
    if (at < 3)
      await served.appendEvent({
        ...by,
        kind: "task_status",
        item: `t${at}`,
        state: "done",
      });
  }
  await openPage(page, served.url);
  await openQuestions(page);
  await panelTabButton(page, "Tasks").click();
  const done = page.locator('[data-lf-walk-key="group:done"]');
  await done.scrollIntoViewIfNeeded();
  await done.click();
  for (const id of ["t0", "t1", "t2"])
    await expect(onCard(page, id)).toBeInViewport({ ratio: 0.9 });
});

test("a line cuts neither its title nor its detail while both fit", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Work", "<h1>Work</h1>"));
  const by = { author: "agent", agent: "Claude" } as const;
  for (const [id, title, detail] of [
    ["long-title", "Log every upload with its bank, size and time taken", "Kept"],
    ["long-detail", "Read files", "Peak memory is 38 MB on a file of 212 MB"],
  ] as const) {
    await served.appendEvent({
      ...by,
      kind: "task",
      id,
      subject: { kind: "page" },
      title,
    });
    await served.appendEvent({
      ...by,
      kind: "task_status",
      item: id,
      state: "done",
      detail,
    });
  }
  await openPage(page, served.url);
  await openQuestions(page);
  const words = (await showDone(page)).locator(".lf-fp-work-main > *");
  await expect(words).toHaveCount(4);
  expect(
    await words.evaluateAll((all) =>
      all.map((part) => part.scrollWidth - part.clientWidth),
    ),
  ).toEqual([0, 0, 0, 0]);
});

test("a late answer's line stays as tall as the agent collects the answer", async ({
  isolatedSession,
  page,
  serve,
}) => {
  // It leaves room for the answer beside it, but not for what became of that.
  const ask = "Which boxes do we carry down first?";
  const served = await serve(WALKED_PAGE.replaceAll("Bring item 1?", ask));
  await claimPage(served, isolatedSession.env);
  // The log as it stands three minutes after the user's answer.
  const answer = await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "pick-1",
    verb: "choose",
    detail: { value: ["yes-1"] },
  });
  const log = path.join(served.pageDir, "events.jsonl");
  const ago = new Date(Date.now() - 180_000).toISOString();
  fs.writeFileSync(log, fs.readFileSync(log, "utf8").replace(answer.ts, ago));
  await served.appendEvent({
    kind: "task",
    author: "agent",
    agent: "Claude",
    id: "below",
    subject: { kind: "page" },
    title: "Pack the van",
  });
  await openPage(page, served.url);
  await openQuestions(page);
  await showTasks(page);
  const late = onCard(page, "widget:pick-1");
  await expect(late).toHaveAttribute("data-lf-state", "stalled");
  await expect(late.locator(".lf-fp-work-said")).toContainText("Still queued");
  const below = onCard(page, "below").locator(".lf-fp-work-line");
  await below.hover();
  await rendered(page);
  const before = [await boxOf(late), await boxOf(below)];
  await takeIn(page, served);
  await expect(late.locator(".lf-fp-work-said")).not.toContainText("Still queued");
  await rendered(page);
  expect([await boxOf(late), await boxOf(below)]).toEqual(before);
});

test("work arriving and ending leaves the lines read while a Done line stands open", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_LIST);
  const task = (id: string, state: string) =>
    served.appendEvent({
      kind: "task",
      author: "agent",
      agent: "Claude",
      id,
      subject: { kind: "page" },
      title: `Pack ${id}`,
      state,
    });
  const status = (item: string, state: string, detail: string) =>
    served.appendEvent({
      kind: "task_status",
      author: "agent",
      agent: "Claude",
      item,
      state,
      detail,
    });
  for (let i = 1; i <= 12; i += 1) await task(`part-${i}`, "later");
  await openPage(page, served.url);
  await resized(page, 1000, 420);
  await status("part-12", "done", "Packed first");
  await told(page);

  await openQuestions(page);
  await showDone(page);
  const done = onCard(page, "part-12");
  await done.locator(".lf-fp-work-line").click();
  await expect(done).toHaveAttribute("data-lf-open", "");
  await rendered(page);

  const view = page.locator(QUESTIONS_VIEW);
  await view.evaluate((v) => {
    v.scrollTop = v.scrollHeight / 2;
  });
  const lines = view.locator(".lf-fp-work-item");
  const tops = () =>
    lines.evaluateAll((all) =>
      all.map((line) => [
        (line as HTMLElement).dataset["lfKey"],
        line.getBoundingClientRect().top,
      ]),
    );
  const before = await tops();
  await task("part-13", "running");
  await status("part-2", "failed", "It doesn't fit");
  await status("part-3", "done", "Packed");
  await told(page);
  await expect(onCard(page, "part-3")).toHaveAttribute("data-lf-state", "done");
  await waitUntilReady(page);
  await rendered(page);
  expect(await tops()).toEqual(before);
});

test("a question's line says its part of the page, and where a press on it goes", async ({
  page,
  serve,
}) => {
  const served = await serve(GROUPED_PAGE);
  await askInThread(served, "title", FORK_QUESTION);
  await openPage(page, served.url);
  await openQuestions(page);
  const runners = onCard(page, "widget:runners");
  await expect(runners.locator(".lf-fp-work-under")).toHaveText("Rollout");
  // One that goes to the page is heard as a link, and one that opens as expandable.
  await expect(
    runners.getByRole("link", { name: /Include self-hosted runners/ }),
  ).toBeVisible();
  await expect(
    page.locator(QUESTIONS_VIEW).getByRole("button", { expanded: true }),
  ).toHaveCount(1);
});

for (const route of ["its words", "Enter"] as const)
  test(`a question's row goes to its widget, where a digit answers it (${route})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(TWO_DECISIONS_PAGE);
    await openPage(page, served.url);
    await openQuestions(page);
    const card = onCard(page, "widget:ship");
    // The options are the widget's own, so the card draws no press for any of them.
    await expect(card.getByRole("button", { name: "Ship Friday" })).toHaveCount(0);
    const go = card.locator(".lf-fp-work-line");
    // A digit on the row, whose options are out of sight, gives no answer.
    await go.focus();
    await page.keyboard.press("2");
    await roundTrip(page);
    expect((await served.readEvents()).map(({ kind }) => kind)).not.toContain("action");

    if (route === "Enter") await go.press("Enter");
    else await go.getByText("Ship on Friday?").click();
    await expect(page.locator("#ship-ask")).toBeFocused();
    await sending(page, "the answer", () => page.keyboard.press("2"));
    await expect(page.locator("#ship-wait")).toHaveAttribute("selected", "");
    await openQuestions(page);
    await showTasks(page);
    await expect(card.locator(".lf-fp-said")).toHaveText("Answered: Wait a week");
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
  const card = onCard(page, "widget:ship");
  await expect(card.locator(".lf-fp-work-line")).toBeFocused();
  await expectKeyFaces(card.locator("#ship-friday .lf-key-badge"), "1");
  await expectKeyFaces(card.locator("#ship-wait .lf-key-badge"), "2");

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
    await showTasks(page);
    await expect(card).toHaveAttribute("data-lf-list", "done");
    await expect(card.locator(".lf-fp-said")).toHaveText("Answered: Ship Friday");
  };
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await doneSays();
  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  await expect(page.locator("#ship")).toHaveCount(0);
  await doneSays();
});

test(
  "words typed in a question's own field in Questions survive every change to the list",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(WALKED_PAGE);
    await served.appendEvent({
      kind: "comment",
      author: "agent",
      agent: "Claude",
      revision: 1,
      text:
        "Is this note right?\n\n" +
        '<lf-group id="note-ask" label="Which words?"><h3>Which words?</h3>' +
        '<lf-playground id="note"><form><label>Words <input name="words"></label>' +
        "<button>Send the words</button></form></lf-playground></lf-group>",
    });
    await openPage(page, served.url);
    await resized(page, 1000, 560);
    const view = await openQuestions(page);
    const card = onCard(page, "widget:note");
    await openLine(card);
    const field = card.getByRole("textbox", { name: "Words" });
    await field.click();
    await expect(field).toBeFocused();
    await page.keyboard.type("After the audit");
    const at = (await boxOf(field)).y;
    const kept = async () => {
      await expect(field).toBeFocused();
      await expect(field).toHaveValue("After the audit");
      expectNear((await boxOf(field)).y, at, 1);
    };

    await askInThread(served, "title", "Is the kit ready?");
    await told(page);
    await kept();
    await served.postEvent({
      kind: "action",
      revision: 1,
      widget: "pick-1",
      verb: "choose",
      detail: { value: ["yes-1"] },
    });
    await told(page);
    await expect(onCard(page, "widget:pick-1")).toHaveAttribute("data-lf-answered", "");
    await rendered(page);
    await kept();
    await page.keyboard.type(", on Monday");

    // Folded, turned away from and closed over, the words wait in the question.
    await card.locator(".lf-fp-work-line").click();
    await expect(field).toHaveCount(0);
    await panelTabButton(page, "Tasks").click();
    await page.keyboard.press("Escape");
    await panelSettled(page, false);
    await openQuestions(page);
    await openLine(onCard(page, "widget:note"));
    await expect(view.getByRole("textbox", { name: "Words" })).toHaveValue(
      "After the audit, on Monday",
    );
  },
);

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
  await served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Claude",
    revision: 1,
    anchor: {
      element: "patch",
      item: JSON.stringify(["app.py", "new", 'return "new"']),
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
  const card = onCard(page, "widget:ship");
  await expect(card.locator(".lf-fp-work-line")).toBeFocused();
  await expect(card.locator(".lf-fp-asked .lf-msg")).toContainText("Ship on Friday?");
  await expect(card.locator("#ship")).toBeVisible();
  await expect(thread.locator("#ship")).toBeVisible();
  expect((await boxOf(page.locator("#tail"))).y).toBe(tail);

  await sending(page, "the pick", () => page.keyboard.press("1"));
  await expect(thread.locator("#ship-friday")).toHaveAttribute("selected", "");
  await expect(card.locator("#ship-friday")).toHaveAttribute("selected", "");
});

test(
  "a thread choice's card keeps showing the choice as its thread opens and closes",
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
    await expect(card.locator("#ship")).toBeVisible();

    await page.keyboard.press("q");
    await expect(margin.locator("#ship")).toBeVisible();
    await expect(view).toBeVisible();
    await expect(card.locator("#ship")).toBeVisible();

    await sending(page, "the margin pick", () => page.keyboard.press("1"));
    await expect(margin.locator("#ship-friday")).toHaveAttribute("selected", "");
    await expect(card.locator("#ship-friday")).toHaveAttribute("selected", "");

    await page.keyboard.press("Escape");
    await expect(margin.locator("#ship")).toBeHidden();
    await expect(view).toBeVisible();
    await expect(card.locator("#ship")).toBeVisible();
  },
);

test("an answer about a decision rides on the decision's card", async ({
  page,
  serve,
}) => {
  const served = await serve(TWO_DECISIONS_PAGE);
  const { reply } = await threadAboutTheTimeline(served);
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

  const name = await boxOf(carrier.locator(".lf-fp-work-name"));
  const said = await boxOf(carrier.locator(".lf-fp-asked .lf-msg-head"));
  const gap = said.y - (name.y + name.height);
  expect(gap >= 0 && gap < said.height / 2).toBe(true);

  const before = await boxOf(onCard(page, "widget:ship"));
  await answerBehind(page, carrier);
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

test("a decision answered on its card keeps the goal its line names", async ({
  page,
  serve,
}) => {
  const served = await serve(TWO_DECISIONS_PAGE);
  const goal = (
    await served.leafJson<{ id: string }>([
      "task",
      "create",
      served.pageDir,
      "page",
      "--title",
      "Set the timeline",
    ])
  ).id;
  await served.run([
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
  ]);
  await openPage(page, served.url);
  await openQuestions(page);
  const under = onCard(page, "widget:timeline").locator(".lf-fp-work-under");
  await expect(under).toHaveText("Set the timeline");
  await answerBehind(page, onCard(page, "widget:timeline"));
  await expect(under).toHaveText("Set the timeline");
});

test("a decision answered on the page keeps the answer it carries listed", async ({
  page,
  serve,
}) => {
  const served = await serve(TWO_DECISIONS_PAGE);
  const { reply } = await threadAboutTheTimeline(served);
  await openPage(page, served.url);
  await expect(page.locator(".lf-fp-icon .lf-fp-badge")).toHaveText("2");

  await holdRoutes(page, "**/api/event", async (held) => {
    await Promise.all([held, page.locator("#tl-land").click()]);
    const lists = await workListsInPage.call("workLists", page);
    expect(lists.questions).toEqual([["widget:ship", []]]);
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
  const root = (
    await served.appendEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "Both need previews.",
      anchor: { element: "timeline-ask" },
    })
  ).id;
  await served.appendEvent({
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
  await answerBehind(page, carrier);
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
  const { reply } = await threadAboutTheTimeline(served);
  await openPage(page, served.url);
  const view = await openQuestions(page);
  const carrier = onCard(page, "widget:timeline");
  await answerBehind(page, carrier);
  await told(page);
  await served.appendEvent({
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
  await claimPage(served, isolatedSession.env);
  await served.run([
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
  ]);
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
  await answerBehind(page, card);
  await expect(card.locator(".lf-fp-handoff")).toBeVisible();
  const transfer = shared.locator(".lf-plan-transfer");
  await expect(transfer).toContainText("Staff only");
  await expect(transfer).toMatchAriaSnapshot(`- text: Staff only Queued for Claude`);
  await expect(agent).toContainText("Staff only");
  await expect(mine.getByRole("button")).toHaveCount(0);

  await card.getByRole("button", { name: "Undo" }).click();
  await expect(mine.getByRole("button")).toContainText("Who goes first?");
  await expect(shared.locator(".lf-plan-transfer")).toHaveCount(0);

  await served.appendEvent({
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
  await claimPage(served, isolatedSession.env);
  const words = "Reconcile every partially refunded order against the finance export "
    .repeat(3)
    .trim();
  await served.appendEvent({
    kind: "task",
    author: "agent",
    agent: "Claude",
    id: "reconcile",
    subject: { kind: "element", id: "orders" },
    title: words,
    state: "on_hold",
    detail: words,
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
  const served = await serve.authored("work-review");
  await claimPage(served, { ...isolatedSession.env, LEAF_AGENT: "Codex" });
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
  await served.appendEvent({
    kind: "task",
    author: "agent",
    agent: "Codex",
    id: "wr-signing",
    parent_task: "wr-checks",
    subject: { kind: "page" },
    title: "Sign the release",
    state: "on_hold",
    detail: "a certificate",
  });
  await served.appendEvent({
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
  await panelTabButton(page, "Tasks").click();
  const shut = view.locator(
    '.lf-fp-work-list > .lf-fp-work-item .lf-fp-work-line[aria-expanded="false"]',
    { hasText: /Launch the pilot|Sign the release/ },
  );
  while (await shut.count()) await shut.first().click();
  // The page's plan and the panel mark a step alike.
  const marksOf = (rows: Locator, title: string) =>
    rows.evaluateAll(
      (all, name) =>
        all.map((row) => {
          const mark = row.querySelector("svg[data-lf-symbol]")!;
          return [
            row.querySelector(name)!.textContent!.trim(),
            mark.getAttribute("data-lf-symbol"),
            getComputedStyle(mark).color,
          ];
        }),
      title,
    );
  const inPanel = await marksOf(
    view
      .locator(".lf-fp-work-item", { hasText: "Launch the pilot" })
      .first()
      .locator(".lf-fp-work-steps .lf-fp-work-item"),
    ".lf-fp-work-name",
  );
  expect(inPanel).toHaveLength(8);
  const onPage = await marksOf(checks!.locator(".lf-plan-line"), ".lf-plan-title");
  // The panel goes by the thread's title, and the plan by what it asks.
  const asked = "Whose certificate do we sign with?";
  expect(
    inPanel.map(([name, ...mark]) => [name === "Certificate" ? asked : name, ...mark]),
  ).toEqual(onPage);
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);

  await served.run([
    "task",
    "status",
    served.pageDir,
    "wr-access",
    "done",
    "--text",
    "Access revoked",
  ]);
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
  await claimPage(served, { ...isolatedSession.env, LEAF_AGENT: agent });
  for (const record of [
    {
      kind: "task" as const,
      id: "orders",
      subject: { kind: "page" },
      title: "Orders",
      state: "later",
    },
    {
      kind: "task" as const,
      id: "replay",
      parent_task: "orders",
      subject: { kind: "element", id: "words" },
      title: "Replay the orders",
      state: "later",
    },
  ]) {
    await served.appendEvent({ author: "agent", agent, ...record });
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

test("a line in Done that draws late leaves the line the reader scrolled to", async ({
  page,
  serve,
}) => {
  const served = await serve(WALKED_PAGE);
  for (let i = 1; i <= 16; i += 1)
    await served.appendEvent({
      kind: "task",
      author: "agent",
      agent: "Claude",
      id: `part-${i}`,
      subject: { kind: "page" },
      title: `Pack part ${i}`,
      state: "later",
    });
  await openPage(page, served.url);
  await resized(page, 1000, 560);
  await served.appendEvent({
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
  await openLine(done);
  await sending(page, "the pick", () => done.locator("#ship-yes").click());
  await expect(done.locator(".lf-fp-said")).toContainText("Answered");
  await page.keyboard.press("Escape");
  await panelSettled(page, false);

  // A fresh page loads the diff's renderer once its line in Done opens, and it is held until
  // the reader has moved on.
  const renderer = await holdMatching(
    page,
    () => true,
    "**/vendor/pierre-diffs.esm.js",
  );
  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  const view = await openQuestions(page);
  await showTasks(page);
  await done.locator(".lf-fp-work-line").click();
  await expect(done).toHaveAttribute("data-lf-open", "");
  const drawing = await renderer.next();

  const read = onCard(page, "part-6");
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
    done.locator("#review .lf-diff-line, #review [data-lf-item]").first(),
  ).toBeAttached();
  expectNear((await boxOf(read)).y, before, 1);
});
