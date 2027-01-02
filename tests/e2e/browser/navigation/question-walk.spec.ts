/** The question walk with `q`: where it lands, how it reveals a question in tabs and
 *  scrollers, and a question's digits and thread. */
import type { Locator, Page } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import type * as LeafCommands from "../../../in_page/leaf_commands.ts";
import type * as NavigationQuestionWalk from "../../../in_page/navigation_question_walk.ts";
import type * as Notices from "../../../in_page/notices.ts";
import type * as Revealing from "../../../in_page/revealing.ts";
import type * as WidgetPreparation from "../../../in_page/widget_preparation.ts";
import type * as WorkItems from "../../../in_page/work_items.ts";
import {
  commentOn,
  marginControl,
  openPanelThread,
  openQuestions,
  openThreads,
  PANEL_THREAD,
  panelField,
  reviseSource,
  userComment,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  mediaPath,
  NOTED_PAGE,
  regionsSideBySide,
  serveQuestions,
  solidSvg,
} from "../../harness/pages.ts";
import { readMark } from "../../harness/rings.ts";
import { leafPage, LONG_PAGE, runLeaf, type ServedPage } from "../../harness/serve.ts";
import {
  compareWith,
  expectKeyFaces,
  expectPanelSays,
  heldFrames,
  nextControl,
  openPage,
  panelSettled,
  paneScrollBehavior,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  tabOnto,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { expectQuestionsAnswered } from "../projection/helpers.ts";
import {
  BINDING_BADGE_PAGE,
  expectWalkPosition,
  KEPT_IN_VIEW,
  walkPosition,
  wheelTo,
} from "./helpers.ts";

test.use({ watchShifts: false });

const CARD = ".lf-margin-preview";
const GESTURE_FRAMES = 24;

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const leafCommands = inPage<typeof LeafCommands>("tests/in_page/leaf_commands.js");
const navigationQuestionWalk = inPage<typeof NavigationQuestionWalk>(
  "tests/in_page/navigation_question_walk.js",
);
const notices = inPage<typeof Notices>("tests/in_page/notices.js");
const revealing = inPage<typeof Revealing>("tests/in_page/revealing.js");
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);
const workItems = inPage<typeof WorkItems>("tests/in_page/work_items.js");

const STICKY_TRACK_BODY = Array.from(
  { length: 120 },
  (_, n) => `<p>Body paragraph ${n} of the review, long enough to fill a line.</p>`,
).join("");

function stickyTrackPage(title: string, asideContent: string): string {
  return leafPage(
    title,
    `<header><h1>Release review</h1></header><article>${STICKY_TRACK_BODY}</article>` +
      `<aside id="track">${asideContent}</aside>`,
    { head: KEPT_IN_VIEW, layout: null },
  );
}

const BEFORE_SVG = solidSvg(600, 300, "#d2dceb");
const AFTER_SVG = solidSvg(600, 300, "#ebd7cd");
const SHOT_SRC = {
  before: mediaPath(BEFORE_SVG),
  after: mediaPath(AFTER_SVG),
} as const;
const SHOT_FILES: Readonly<Record<string, string>> = {
  [SHOT_SRC.before.slice(1)]: BEFORE_SVG,
  [SHOT_SRC.after.slice(1)]: AFTER_SVG,
};

const QUESTION_THREAD_PAGE = leafPage(
  "an ask and its thread",
  `<h1>Cache review</h1>
<p id="lead">The budget note covers latency budgets for the cache.</p>
<lf-group id="cache-ask" label="Which cache should we keep?">
  <h2 id="cache-ask-h">Which cache should we keep?</h2>
  <lf-options id="cache">
    <lf-option id="cache-disk">Keep the disk cache</lf-option>
    <lf-option id="cache-memory">Keep the memory cache</lf-option>
  </lf-options>
</lf-group>
<lf-group id="ship-ask" label="Ship on Friday?">
  <h2 id="ship-ask-h">Ship on Friday?</h2>
  <lf-options id="ship">
    <lf-option id="ship-friday">Ship Friday</lf-option>
    <lf-option id="ship-wait">Wait a week</lf-option>
  </lf-options>
</lf-group>
<lf-test-tasks id="tasks">
  <lf-test-task id="retry" status="review" owner="infra">
    <strong>Retry budget</strong> The retry budget doubles under load.
    <lf-group id="retry-ask" label="Raise the retry budget?">
      <h3 id="retry-ask-h">Raise the retry budget?</h3>
      <lf-options id="retry-pick">
        <lf-option id="retry-raise">Raise it</lf-option>
        <lf-option id="retry-keep">Keep it</lf-option>
      </lf-options>
    </lf-group>
  </lf-test-task>
</lf-test-tasks>`,
);

const TALL_QUESTION_THREAD_PAGE = QUESTION_THREAD_PAGE.replace(
  '<h2 id="cache-ask-h">Which cache should we keep?</h2>',
  '<h2 id="cache-ask-h">Which cache should we keep?</h2>' +
    "<p>Compare the memory and disk constraints carefully.</p>".repeat(14),
);

const QUESTION_IN_A_PANE_PAGE = leafPage(
  "ask in a pane",
  `
  <header><h1>Decisions</h1></header>
  <div id="ask-split">
    <lf-pane id="ask-notes" label="Notes">
      <header><h2>Notes</h2></header>
      <div><p>Notes that hold still while the decision pane scrolls.</p></div>
    </lf-pane>
    <lf-pane id="ask-detail" label="Decision">
      <header><h2>Evidence and decision</h2></header>
      <div>
        <p>Evidence the user reads before the question.</p>
        <div style="height: 700px"></div>
        <lf-group id="pane-decision" label="How should the probe page?">
          <h3 id="pane-decision-h">How should the probe page?</h3>
          <lf-options id="pane-choice">
            <lf-option id="pane-a" label="Require three failures"><strong>Require three failures</strong> Quieter.</lf-option>
            <lf-option id="pane-b" label="Keep one failure"><strong>Keep one failure</strong> Louder.</lf-option>
          </lf-options>
        </lf-group>
        <div style="height: 900px"></div>
      </div>
    </lf-pane>
  </div>
`,
  { head: regionsSideBySide("ask-split"), layout: "workspace" },
);

interface QuestionWalkWindow extends Window {
  questionFrames?: {
    selected: string | null;
    scroll: number;
    source: string | null;
    top: number;
  }[];
  questionTabCues?: number[];
  questionFrame?: number;
  questionTabObserver?: MutationObserver;
  afterPress?: [string, number];
}

async function panelComment(
  served: ServedPage,
  text: string,
  anchor?: Readonly<Record<string, unknown>>,
): Promise<string> {
  return (await served.appendEvent(userComment(text, anchor))).id;
}

async function answeredComment(
  served: ServedPage,
  text: string,
  anchor: Readonly<Record<string, unknown>>,
): Promise<string> {
  const root = await panelComment(served, text, anchor);
  await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    parent: root,
    responds: root,
    revision: 1,
    text: "Noted.",
  });
  return root;
}

function focusedThreadId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    let at: Element | null = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    return at?.closest<HTMLElement>("[data-lf-thread]")?.dataset["lfThread"] ?? null;
  });
}

async function settledScrollY(page: Page): Promise<number> {
  await scrollSettled(page);
  return page.evaluate(() => scrollY);
}

async function ringGeometry(locator: Locator) {
  const [mark, box] = await Promise.all([readMark(locator), locator.boundingBox()]);
  const grow = mark!.offset + mark!.width;
  return { ...mark!, ringTop: box!.y - grow, ringLeft: box!.x - grow };
}

for (const [nestedSource, reduced] of [
  [false, true],
  [true, false],
] as const) {
  test(`a question walk opens disclosures and tabs at the question (nested=${nestedSource}, reduced=${reduced})`, async ({
    page,
    serve,
  }) => {
    const question = (name: string) => {
      let options =
        `<lf-options id="choice-${name}">` +
        `<lf-option id="yes-${name}">Yes</lf-option>` +
        `<lf-option id="no-${name}">No</lf-option></lf-options>`;
      if (name === "first" && nestedSource) {
        options =
          '<lf-tabs id="source-views"><lf-tab id="source-context" label="Context">' +
          "<p>The evidence precedes the decision.</p></lf-tab>" +
          `<lf-tab id="source-answer" label="Answer">${options}</lf-tab></lf-tabs>`;
      }
      return `<lf-group id="ask-${name}" label="Choose ${name}?"><h2 id="ask-${name}-h">Choose ${name}?</h2>${options}</lf-group>`;
    };

    let first = question("first");
    if (!nestedSource) {
      first = `<details id="question-fold"><summary>First proposal</summary>${first}</details>`;
    }
    const source = leafPage(
      "Ask travel across tabs",
      '<h1>Review the two proposals</h1><lf-tabs id="views" flow="page">' +
        `<lf-tab id="first" label="First"><div style="height: 1800px"></div>${first}<div style="height: 1000px"></div></lf-tab>` +
        `<lf-tab id="second" label="Second">${question("second")}<div style="height: 3800px"></div></lf-tab></lf-tabs>`,
    );
    const served = await serve(source);
    await openPage(page, served.url);
    await page.emulateMedia({
      reducedMotion: reduced ? "reduce" : "no-preference",
    });

    const landingTop = (target: string) =>
      page
        .locator(`#ask-${target}`)
        .evaluate(
          (ask) =>
            Number.parseFloat(
              getComputedStyle(document.scrollingElement!).scrollPaddingTop,
            ) + Number.parseFloat(getComputedStyle(ask).scrollMarginTop),
        );

    const startTrace = () =>
      page.evaluate(() => {
        const win = window as QuestionWalkWindow;
        win.questionFrames = [];
        win.questionTabCues = [];
        const record = () => {
          const tab = document.querySelector(
            '#views > .lf-tabstrip [aria-selected="true"]',
          )!;
          const selected = tab.getAttribute("aria-controls");
          const ask = document.getElementById(`ask-${selected}`)!;
          const src = document.querySelector('#source-views [aria-selected="true"]');
          win.questionFrames!.push({
            selected,
            scroll: scrollY,
            source: src?.getAttribute("aria-controls") ?? null,
            top: ask.getBoundingClientRect().top,
          });
          win.questionFrame = requestAnimationFrame(record);
        };
        win.questionFrame = requestAnimationFrame(record);
        win.questionTabObserver = new MutationObserver((records) => {
          for (const { target } of records) {
            const el = target as Element;
            if (
              el.getAttribute("aria-selected") === "true" &&
              el.closest("lf-tabs")?.id === "views"
            ) {
              const name = el.querySelector(".lf-tab-name")!;
              win.questionTabCues!.push(name.getAnimations().length);
            }
          }
        });
        win.questionTabObserver.observe(document.querySelector("#views")!, {
          subtree: true,
          attributes: true,
          attributeFilter: ["aria-selected"],
        });
      });

    const finishTrace = () =>
      page.evaluate(() => {
        const win = window as QuestionWalkWindow;
        cancelAnimationFrame(win.questionFrame!);
        win.questionTabObserver!.disconnect();
        return { frames: win.questionFrames!, cues: win.questionTabCues! };
      });

    if (nestedSource) {
      await expect(
        page.locator('#source-views [aria-controls="source-context"]'),
      ).toHaveAttribute("aria-selected", "true");
    } else {
      await expect(page.locator("#question-fold")).not.toHaveAttribute("open", "");
    }
    let before = await page.evaluate(() => scrollY);
    await startTrace();
    await page.keyboard.press("q");
    await expect(page.locator("#ask-first")).toBeFocused();
    if (nestedSource) {
      await expect(
        page.locator('#source-views [aria-controls="source-answer"]'),
      ).toHaveAttribute("aria-selected", "true");
    } else {
      await expect(page.locator("#question-fold")).toHaveAttribute("open", "");
    }
    await expect(
      page.locator('#views > .lf-tabstrip [aria-controls="first"]'),
    ).toHaveAttribute("aria-selected", "true");
    let after = await settledScrollY(page);
    let trace = await finishTrace();
    expect(after - before).toBeGreaterThan(1000);
    expect(
      trace.frames.filter(
        (frame) => frame.scroll > before + 50 && frame.scroll < after - 50,
      ),
    ).toEqual([]);
    expect(trace.cues).toEqual([]);
    if (nestedSource) {
      const edge = await landingTop("first");
      const arrived = trace.frames.filter((frame) => frame.source === "source-answer");
      expect(arrived.length).toBeGreaterThan(0);
      expect(arrived.every((frame) => Math.abs(frame.top - edge) <= 3)).toBe(true);
    }

    for (const [key, target, tab] of [
      ["q", "second", "Second"],
      ["Shift+q", "first", "First"],
    ] as const) {
      before = await page.evaluate(() => scrollY);
      await startTrace();
      await page.keyboard.press(key);
      await expect(page.locator(`#ask-${target}`)).toBeFocused();
      const selected = page
        .locator("#views > .lf-tabstrip")
        .getByRole("tab", { name: tab, exact: true });
      await expect(selected).toHaveAttribute("aria-selected", "true");
      after = await settledScrollY(page);
      trace = await finishTrace();
      expect(Math.abs(after - before)).toBeGreaterThan(1000);
      const edge = await landingTop(target);
      const arrived = trace.frames.filter((frame) => frame.selected === target);
      expect(arrived.length).toBeGreaterThan(0);
      expect(arrived.every((frame) => Math.abs(frame.top - edge) <= 3)).toBe(true);
      expect(trace.cues).toEqual([reduced ? 0 : 1]);
      const top = (await page.locator(`#ask-${target}`).boundingBox())!.y;
      expect(Math.abs(top - edge)).toBeLessThanOrEqual(3);
    }

    await page.mouse.move(400, 400);
    await page.mouse.wheel(0, 1100);
    await expect(page.locator("#ask-first")).not.toBeInViewport();
    const reading = await settledScrollY(page);
    await page.keyboard.press("q");
    await expect(page.locator("#ask-second")).toBeFocused();
    await scrollSettled(page);
    await page.goBack();
    await page.waitForFunction(() => navigation.transition === null);
    const returned = await page.evaluate(() => ({
      scroll: scrollY,
      selected: document
        .querySelector('#views > .lf-tabstrip [aria-selected="true"]')!
        .getAttribute("aria-controls"),
    }));
    expect(returned.selected).toBe("first");
    expect(Math.abs(returned.scroll - reading)).toBeLessThanOrEqual(2);
  });
}

test("a question walk reveals the owning region's horizontal destination", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Ask in horizontal inspection",
    '<h1>Inspect the wide proposal</h1><div id="inspection" data-scrollable="start" ' +
      'style="width:220px; height:280px; overflow:auto">' +
      '<div style="width:1600px; padding-left:900px; box-sizing:border-box">' +
      '<lf-group id="wide-ask" label="Choose the wider plan?"><h2 id="wide-ask-h">Choose the wider plan?</h2>' +
      '<lf-options id="wide-choice">' +
      '<lf-option id="wide-yes">Yes</lf-option>' +
      '<lf-option id="wide-no">No</lf-option></lf-options></lf-group>' +
      "</div></div>",
  );
  const served = await serve(source);
  await openPage(page, served.url);
  const inspection = page.locator("#inspection");
  expect(await inspection.evaluate((el) => el.scrollLeft)).toBe(0);
  await page.keyboard.press("q");
  await expect(page.locator("#wide-ask")).toBeFocused();
  await scrollSettled(page, "#inspection", "x");
  expect(await inspection.evaluate((el) => el.scrollLeft)).toBeGreaterThan(500);
  expect(
    await page.locator("#wide-ask").evaluate((ask) => {
      const box = ask.closest("#inspection")!.getBoundingClientRect();
      const target = ask.getBoundingClientRect();
      return target.left >= box.left && target.left < box.right;
    }),
  ).toBe(true);
});

for (const clipped of [false, true] as const) {
  test(`a question walk reveals its scrollport before aligning outside context (clipped=${clipped})`, async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "Ask with outside context",
      '<h1 id="context">Review the proposed edit</h1>' +
        '<div id="inspection" data-scrollable="start" style="height:180px; overflow:auto">' +
        '<div style="height:270px"></div>' +
        '<p id="edit-context">The proposed amount is ' +
        '<lf-suggestion id="edit"><lf-old>ten</lf-old>' +
        "<lf-new>twelve</lf-new></lf-suggestion>.</p>" +
        '<div style="height:300px"></div></div>',
    );
    const served = await serve(source);
    await openPage(page, served.url);
    if (clipped) {
      await page.locator("#inspection").evaluate((box) => {
        const ask = box.querySelector("#edit")!.getBoundingClientRect();
        box.scrollTop += ask.top - box.getBoundingClientRect().top + ask.height / 2;
      });
    }
    await page.keyboard.press("q");
    await expect(page.locator("#edit")).toBeFocused();
    await scrollSettled(page, "#inspection");
    await scrollSettled(page);
    const visible = await page.locator("#edit").evaluate((ask) => {
      const box = ask.closest("#inspection")!.getBoundingClientRect();
      const target = ask.getBoundingClientRect();
      return {
        top: target.top,
        bottom: target.bottom,
        low: box.top,
        high: box.bottom,
      };
    });
    expect(visible.top).toBeGreaterThanOrEqual(visible.low);
    expect(visible.bottom).toBeLessThanOrEqual(visible.high);
  });
}

test("keys answer a question from its marks", async ({ page, serve }) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  const nums = page.locator("#live-question lf-option .lf-key-badge");
  await expect(nums.first()).toBeHidden();

  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 4");
  const marks = page.locator("#live-question .lf-pick");
  await expectKeyFaces(nums, "1", "2");
  await notices.call("say", page, "Saved");
  await page.evaluate(() => dispatchEvent(new Event("resize")));
  await expect(page.locator(".lf-fp-field leaf-text")).toHaveAttribute(
    "data-lf-says",
    "notice",
  );
  await expectKeyFaces(nums, "1", "2");
  await page.keyboard.press("Tab");
  await expect(marks.first()).toBeFocused();
  await expectWalkPosition(page, "Question 1 of 4");
  await expectKeyFaces(nums, "1", "2");
  await expect(nums.first()).toBeVisible();
  await expectKeyFaces(nums.nth(1), "2");
  await expect(marks.first()).toHaveAttribute(
    "aria-keyshortcuts",
    "ArrowUp ArrowDown Home End Space 1",
  );
  await expect(marks.nth(1)).toHaveAttribute("aria-keyshortcuts", "2");

  await page.keyboard.press("ArrowUp");
  await expect(marks.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(marks.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(marks.nth(1)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(marks.first()).toBeFocused();
  await expectWalkPosition(page, "Question 1 of 4");
  await page.keyboard.press("End");
  await expect(marks.nth(1)).toBeFocused();
  await expectWalkPosition(page, "Question 1 of 4");

  await sending(page, "the numbered pick", () => page.keyboard.press("1"));
  await expect(page.locator("#lq-keep")).toHaveAttribute("selected", "");
  await expect(page.locator(".lf-fp-field leaf-text")).toHaveAttribute(
    "data-lf-says",
    "notice",
  );
  const acts = (await served.readEvents()).filter((e) => e.kind === "action");
  expect(acts.at(-1)?.["widget"]).toBe("live-question");
  expect(acts.at(-1)?.["detail"]).toEqual({ value: ["lq-keep"] });
});

test("a failed question reveal does not register an arrival", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 4");
  await navigationQuestionWalk.call("holdRevealOf", page.locator("#sug-refill"));
  await page.keyboard.press("q");
  await navigationQuestionWalk.waitFor("revealBegun", page);
  await expect(page.locator("#live-question-decision")).toBeFocused();
  await navigationQuestionWalk.call("failReveal", page, "question reveal probe");
  await widgetPreparation.waitFor("settled", page, ["question reveal"]);
  await rendered(page);
  expect(await walkPosition(page)).toBe("Question 1 of 4");
  await expect(page.locator("#live-question-decision")).toBeFocused();
  const errors = await consumeBrowserErrors(page, "question reveal probe");
  expect(errors).toHaveLength(1);
  await roundTrip(page);
});

test("a delayed question reveal yields to programmatic user focus", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await expect(page.locator("#live-question-decision")).toBeFocused();
  await expectWalkPosition(page, "Question 1 of 4");
  await revealing.call("holdRevealOf", page.locator("#sug-refill"));

  await page.keyboard.press("q");
  await revealing.waitFor("revealStarted", page);
  await page.locator(".lf-fp-icon").focus();
  await expect(page.locator(".lf-fp-icon")).toBeFocused();
  await revealing.call("releaseReveal", page);
  await revealing.waitFor("revealSettled", page);
  await rendered(page);

  await expect(page.locator(".lf-fp-icon")).toBeFocused();
  expect([null, "Question 1 of 4"]).toContain(await walkPosition(page));
});

test("a selected tab enters the question it controls", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "A tab opening an ask",
      '<h1>Decisions</h1><div role="tablist">' +
        '<button role="tab" aria-selected="true" aria-controls="second-decision">' +
        "Second</button></div>" +
        (["first", "second"] as const)
          .map(
            (key) =>
              `<lf-group id="${key}-decision" label="Pick ${key}"><h2 id="${key}-decision-h">Pick ${key}</h2>` +
              `<lf-options id="${key}"><lf-option id="${key}-a">Alpha</lf-option></lf-options></lf-group>`,
          )
          .join(""),
    ),
  );
  await openPage(page, served.url);
  await page.getByRole("tab", { name: "Second" }).click();
  await page.keyboard.press("q");
  await expect(page.locator("#second-decision")).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#first-decision")).toBeFocused();
});

test("a comment on a ringed selected tab goes on the panel it shows, while an unringed click goes to the page", async ({
  page,
  serve,
}) => {
  const tab = (key: string) =>
    `<lf-tab id="${key}-tab" label="${key}"><lf-group id="${key}-ask" label="${key}?">` +
    `<h2 id="${key}-h">${key}?</h2><lf-options id="${key}">` +
    `<lf-option id="${key}-yes">Yes</lf-option></lf-options></lf-group></lf-tab>`;
  const served = await serve(
    leafPage(
      "A side list",
      `<lf-tabs id="views" list="side">${tab("one")}${tab("two")}</lf-tabs>`,
      { layout: null },
    ),
  );
  await openPage(page, served.url);
  const twoTab = page.locator('[role="tab"][aria-controls="two-tab"]');
  await twoTab.click();
  await page.keyboard.press("c");
  await expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).toBeFocused();
  await page.keyboard.press("Escape");

  // Stepping onto the tab by keyboard rings it, so c targets the panel it shows.
  await tabOnto(twoTab);
  await page.keyboard.press("c");
  await page.keyboard.type("Why this one?");
  await sending(page, "the comment", () => page.keyboard.press("Enter"));
  const comment = (await served.readEvents()).find(({ kind }) => kind === "comment");
  expect(comment?.anchor).toMatchObject({ element: "two-tab" });
});

test("a selected tab activates digits for a single question only", async ({
  page,
  serve,
}) => {
  const group = (key: string, label: string, a: string, b: string) =>
    `<lf-group id="g-${key}" label="${label}">` +
    `<h2 id="g-${key}-h">${label}</h2>` +
    `<lf-options id="q-${key}">` +
    `<lf-option id="q-${key}-a">${a}</lf-option>` +
    `<lf-option id="q-${key}-b">${b}</lf-option>` +
    "</lf-options></lf-group>";
  const source = leafPage(
    "Tab single-question shortcuts",
    '<lf-tabs id="views" list="side">' +
      `<lf-tab id="one" label="One">${group("one", "First", "Alpha", "Beta")}</lf-tab>` +
      `<lf-tab id="two" label="Two">${group("two", "Second?", "Yes", "No")}</lf-tab>` +
      '<lf-tab id="bare" label="Bare">' +
      '<p id="bare-p">Use <lf-suggestion id="s-one"><lf-old>old</lf-old>' +
      "<lf-new>new</lf-new></lf-suggestion>.</p></lf-tab>" +
      '<lf-tab id="none" label="None"><p>No questions here.</p></lf-tab>' +
      `<lf-tab id="pair" label="Pair">${group("three", "Third?", "X", "Y")}` +
      `${group("four", "Fourth?", "P", "Q")}</lf-tab>` +
      "</lf-tabs>",
    { layout: null },
  );
  const served = await serve(source);
  await openPage(page, served.url);
  const strip = page.locator("#views > .lf-tabstrip");
  const tab = (panelId: string) =>
    strip.locator(`[role="tab"][aria-controls="${panelId}"]`);
  const oneBadges = page.locator("#q-one lf-option .lf-key-badge");
  const twoBadges = page.locator("#q-two lf-option .lf-key-badge");

  await expect(oneBadges.first()).toBeHidden();

  await tab("one").click();
  await expect(tab("one")).toBeFocused();
  await expectKeyFaces(oneBadges, "1", "2");
  await expect(oneBadges.first()).toBeVisible();
  await sending(page, "first pick from tab", () => page.keyboard.press("1"));
  await expect(page.locator("#q-one-a")).toHaveAttribute("selected", "");
  await expect(tab("one")).toBeFocused();
  await expectKeyFaces(oneBadges, "1", "2");
  await sending(page, "revised pick from tab", () => page.keyboard.press("2"));
  await expect(page.locator("#q-one-b")).toHaveAttribute("selected", "");
  await expect(tab("one")).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#g-two")).toBeFocused();

  await tab("bare").click();
  await expect(
    page.locator('[data-lf-key-for="suggestion.accept"]').first(),
  ).toHaveText("1");

  await tab("none").click();
  await expect(
    page.locator('[data-lf-key-for="suggestion.accept"]:not(:empty)'),
  ).toHaveCount(0);
  await expect(
    page.locator("#views lf-option .lf-key-badge[data-lf-key-face]"),
  ).toHaveCount(0);
  await tab("pair").click();
  await expectKeyFaces(page.locator("#pair lf-option .lf-key-badge"), "", "", "", "");
  await page.keyboard.press("1");
  await roundTrip(page);
  await expect(page.locator("#q-three-a")).not.toHaveAttribute("selected", "");

  await tab("two").click();
  await expectKeyFaces(twoBadges, "1", "2");
  await resized(page, 543, 996);
  await page.locator("#views > .lf-tabbar .lf-tabbar-toggle").click();
  await expect(tab("two")).toBeFocused();
  expect(await strip.evaluate((el) => el.matches(":popover-open"))).toBe(true);
  await expectKeyFaces(twoBadges, "", "");
  await page.keyboard.press("1");
  await roundTrip(page);
  await expect(page.locator("#q-two-a")).not.toHaveAttribute("selected", "");
});

test(
  "digits answer the one question in sight from the bar of a deck, or of tabs on a phone",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const ask = (key: string) =>
      `<lf-group id="g-${key}" label="${key}?"><h2>${key}?</h2><lf-options id="q-${key}">` +
      `<lf-option id="${key}-a">Yes</lf-option><lf-option id="${key}-b">No</lf-option>` +
      "</lf-options></lf-group>";
    const picked = (key: string) =>
      expect(page.locator(`#${key}`)).toHaveAttribute("selected", "");
    const served = await serve(
      leafPage(
        "Bars",
        `<lf-deck id="deck">${["one", "two", "three", "four"].map(ask).join("")}` +
          `<section id="pair">${ask("five")}${ask("six")}</section></lf-deck>` +
          `<lf-tabs id="views" list="side"><lf-tab id="first" label="First">${ask("seven")}</lf-tab>` +
          `<lf-tab id="second" label="Second">${ask("eight")}</lf-tab></lf-tabs>`,
        { layout: null },
      ),
      {
        events: [
          {
            kind: "comment",
            author: "agent",
            agent: "Claude",
            revision: 1,
            question: true,
            text: "For how long?",
            anchor: { element: "q-two" },
          },
        ],
      },
    );
    await openPage(page, served.url);
    const next = page.locator(".lf-deck-forward");
    const pips = page.locator(".lf-deck-pip");
    const badges = page.locator("#q-two lf-option .lf-key-badge");

    // A click on Next, to a card the agent asks about too, opens nothing over the bar.
    await next.click();
    await expectKeyFaces(badges, "1", "2");
    await expect(page.locator(".lf-margin-card:visible")).toHaveCount(0);
    await sending(page, "a number after a click", () => page.keyboard.press("1"));
    await picked("two-a");
    await expect(page.locator("#g-three")).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#g-four")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#g-three")).toBeVisible();
    await sending(page, "a number after an arrow", () => page.keyboard.press("2"));
    await picked("three-b");

    await pips.nth(0).click();
    await sending(page, "a number after a dot", () => page.keyboard.press("2"));
    await picked("one-b");

    await pips.nth(2).click();
    await tabOnto(next);
    await page.keyboard.press("Enter");
    await expect(page.locator("#g-four")).toBeVisible();
    await sending(page, "a number after Enter", () => page.keyboard.press("1"));
    await picked("four-a");

    // A card of two questions takes no number from the bar.
    await pips.nth(4).click();
    await expectKeyFaces(page.locator("#pair lf-option .lf-key-badge"), "", "", "", "");

    await resized(page, 543, 996);
    const toggle = page.locator("#views > .lf-tabbar .lf-tabbar-toggle");
    await toggle.click();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await sending(page, "a number on the tab bar", () => page.keyboard.press("1"));
    await picked("seven-a");
  },
);

test("a question's digits are drawn whole", async ({ page, serve }) => {
  const served = await serve(BINDING_BADGE_PAGE);
  await openPage(page, served.url);
  const seats: Record<"card" | "row", Set<number>> = {
    card: new Set(),
    row: new Set(),
  };

  for (const [options, sitting] of [
    [["c-heater", "c-cable", "c-hand"], "card"],
    [["r-now", "r-later"], "row"],
  ] as const) {
    await page.keyboard.press("q");
    await page.keyboard.press("Tab");
    for (const id of options) {
      const chip = page.locator(`#${id} .lf-key-badge`);
      await expect(chip).toBeVisible();
      const cut = await chip.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const up = (n: Node): Element | null =>
          (n as Element).parentElement ?? (n.getRootNode() as ShadowRoot).host ?? null;
        for (let p = up(el); p; p = up(p)) {
          const s = getComputedStyle(p);
          if (s.overflow === "visible" && s.clipPath === "none") continue;
          const b = p.getBoundingClientRect();
          const box = {
            left: b.left + Number.parseFloat(s.borderLeftWidth),
            right: b.right - Number.parseFloat(s.borderRightWidth),
            top: b.top + Number.parseFloat(s.borderTopWidth),
            bottom: b.bottom - Number.parseFloat(s.borderBottomWidth),
          };
          const worst = Math.max(
            box.left - r.left,
            r.right - box.right,
            box.top - r.top,
            r.bottom - box.bottom,
          );
          if (worst > 0.5) {
            return {
              by: p.tagName.toLowerCase() + (p.id ? `#${p.id}` : ""),
              overflow: s.overflow,
              px: +worst.toFixed(1),
            };
          }
        }
        return null;
      });
      expect(cut).toBeNull();

      const sits = await chip.evaluate((el) => {
        const option = el.closest("lf-option")!;
        const c = el.getBoundingClientRect();
        const walk = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
        let text = walk.nextNode();
        while (
          text &&
          (!text.textContent?.trim() || text.parentElement?.closest(".lf-ui"))
        ) {
          text = walk.nextNode();
        }
        const range = document.createRange();
        range.selectNodeContents(text!);
        const line = range.getClientRects()[0]!;
        const opt = option.getBoundingClientRect();
        const s = getComputedStyle(option);
        const top = opt.y + Number.parseFloat(s.borderTopWidth);
        const left = opt.x + Number.parseFloat(s.borderLeftWidth);
        const bottom = opt.bottom - Number.parseFloat(s.borderBottomWidth);
        const above = Number.parseFloat(s.paddingTop);
        const below = Number.parseFloat(s.paddingBottom);
        const words = top + above + (bottom - top - above - below) / 2;
        return {
          x: c.x - left,
          ends: c.right - left,
          past: c.bottom - bottom,
          level: c.y + c.height / 2 - words,
          first: c.y + c.height / 2 - (line.y + line.height / 2),
          opens: Number.parseFloat(s.paddingInlineStart),
        };
      });
      expect(sits.x).toBeGreaterThan(0);
      expect(sits.ends).toBeGreaterThan(sits.x);
      expect(sits.opens).toBeGreaterThan(sits.ends);
      const level = sitting === "card" ? sits.first : sits.level;
      expect(Math.abs(level)).toBeLessThanOrEqual(1);
      seats[sitting].add(Math.round(sits.x * 10) / 10);
      expect(sits.past).toBeLessThanOrEqual(0);

      const onWords = await chip.evaluate((el, optionId: string) => {
        const group = document.getElementById(optionId)!.closest("lf-options")!;
        const r = el.getBoundingClientRect();
        const walk = document.createTreeWalker(group, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent?.trim() || n.parentElement?.closest(".lf-ui")) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const b of range.getClientRects()) {
            if (
              r.right > b.left &&
              r.left < b.right &&
              r.bottom > b.top &&
              r.top < b.bottom
            ) {
              return n.textContent.trim().slice(0, 24);
            }
          }
        }
        return null;
      }, id);
      expect(onWords).toBeNull();
    }
  }
  expect(seats.card.size).toBe(1);
  expect(seats.row.size).toBe(1);
});

test("thread widget question walk orders by page passage and leaves its card on Escape", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve.authored("ship-review");
  await openPage(page, served.url);

  await test.step("q reaches a thread reply's question through its margin card and Escape dismisses it", async () => {
    await page.keyboard.press("q");
    const item = page.locator(`${CARD} lf-group[data-lf-in-question]`);
    await expect(item).toBeFocused();
    await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator(CARD)).toBeHidden();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
      true,
    );
  });

  await test.step("materialized thread source keeps authored page order after opening Threads", async () => {
    const second = await browser.newPage();
    await openPage(second, served.url);
    await second.keyboard.press("g");
    await second.keyboard.press("Shift+t");
    await panelSettled(second, true, "threads");
    await second.locator("h1").focus();
    await second.keyboard.press("q");
    await expect(second.locator(`${CARD} lf-group[data-lf-in-question]`)).toBeFocused();

    // Escape leaves one layer a press: the card beside its passage, then Threads.
    await second.keyboard.press("Escape");
    await expect(second.locator(CARD)).toBeHidden();
    await panelSettled(second, true, "threads");
    await second.keyboard.press("Escape");
    await panelSettled(second, false);
    expect(await second.evaluate(() => document.activeElement === document.body)).toBe(
      true,
    );
  });
});

test("an absent walk destination returns to the caller's fallback", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE, {
    events: [userComment("A page-level thread.")],
  });
  await openPage(page, served.url);
  await openThreads(page);
  await expect(page.locator(".lf-fp-thread")).toHaveCount(1);
  await page.getByRole("button", { name: "Find a thread or message" }).click();
  await page.locator("input.lf-fp-search").fill("no matching thread");
  await expect(page.locator(".lf-fp-thread")).toHaveCount(0);
  await page.getByRole("button", { name: "Close search" }).click();
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await focusInPage.call("releaseFocus", page);
  await expectWalkPosition(page, null);

  await page.keyboard.press("t");
  await expect(page.locator(".lf-live")).toContainText(
    "Thread 1 of 1, A page-level thread.",
  );
});

test("questions sharing context keep their source identity", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Shared Question context",
      '<h1>Shared Question context</h1><lf-group id="shared" label="Choose both releases">' +
        '<h2 id="shared-h">Choose both releases</h2>' +
        '<lf-options id="first">' +
        '<lf-option id="first-a">Alpha</lf-option>' +
        '<lf-option id="first-b">Beta</lf-option></lf-options>' +
        '<div style="height:1200px">Evidence between decisions</div>' +
        '<lf-options id="second">' +
        '<lf-option id="second-a">Gamma</lf-option>' +
        '<lf-option id="second-b">Delta</lf-option></lf-options></lf-group>',
    ),
  );
  await openPage(page, served.url);

  const questions = () => workItems.call("widgetQuestions", page);
  const initial = await questions();
  expect(initial.map((q) => q.id)).toEqual(["widget:first", "widget:second"]);
  expect(initial.map((q) => q.prompt.target)).toEqual(["shared", "shared"]);

  await page.keyboard.press("q");
  await expect(page.locator("#first")).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#second")).toBeFocused();
  await rendered(page);
  expect(await navigationQuestionWalk.call("questionHeld", page)).toBe("second");
  await scrollSettled(page);
  const secondBox = (await page.locator("#second").boundingBox())!;
  const rowBox = (await page.locator(".lf-fp-row").boundingBox())!;
  expect(secondBox.y).toBeGreaterThanOrEqual(0);
  expect(secondBox.y + secondBox.height).toBeLessThanOrEqual(rowBox.y);
  await expect(page.locator("#second")).toHaveAttribute("data-lf-in-question", "1");
  await expect(page.locator("#shared")).not.toHaveAttribute("data-lf-in-question", "1");

  await page.keyboard.press("Shift+q");
  await expect(page.locator("#first")).toBeFocused();
  await page.keyboard.press("1");
  await expectQuestionsAnswered(page, "1/2");
  const [first, second] = await questions();
  expect(first!.answered).toBe(true);
  expect(first!.answer?.value).toEqual(["first-a"]);
  expect(second!.answer).toBeNull();

  await page.keyboard.press("q");
  await expect(page.locator("#second")).toBeFocused();
  await page.keyboard.press("2");
  await expectQuestionsAnswered(page, "2/2");
  expect((await questions())[1]!.answer?.value).toEqual(["second-b"]);
  await page.keyboard.press("Escape");
  for (const source of ["first", "second"] as const) {
    await leafCommands.call("goToWork", page, `widget:${source}`);
    await expect(page.locator(`#${source}`)).toBeFocused();
  }
});

// A question whose second option stands below the window, as the user reads its evidence.
const readingEvidence = async (
  page: Page,
  serve: (html: string) => Promise<ServedPage>,
) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const served = await serve(
    leafPage(
      "which fix",
      '<h1 id="h">Base image</h1><lf-group id="ask"><h2 id="ask-h">Which fix?</h2>' +
        '<div style="height:1600px"><a id="log" href="#h">The build log</a></div>' +
        '<lf-options id="fix"><lf-option id="hold" label="Hold">Hold</lf-option>' +
        '<lf-option id="Upgrade_All" label="Upgrade everything"><strong>Upgrade</strong>' +
        '<div style="height:200px">Every package</div></lf-option></lf-options></lf-group>',
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await expect(page.locator("#ask")).toBeFocused();
  const option = page.locator("#Upgrade_All");
  await expect(option).not.toBeInViewport();
  return option;
};

for (const from of ["the question", "a link it then scrolls away"])
  test(`a digit shows an option out of sight, and the next press picks it, from ${from}`, async ({
    page,
    serve,
  }) => {
    const option = await readingEvidence(page, serve);
    if (from !== "the question") {
      await page.keyboard.press("Tab");
      await expect(page.locator("#log")).toBeFocused();
    }

    await page.keyboard.press("2");
    await expect(option).toBeInViewport({ ratio: 1 });
    await expectPanelSays(page, "Not chosen yet: Upgrade everything");
    await roundTrip(page);
    await expect(page.locator("#fix [selected]")).toHaveCount(0);

    await page.keyboard.press("2");
    await expect(option).toHaveAttribute("selected", "");
    await expectPanelSays(page, "Not chosen yet: Upgrade everything", false);
  });

test("a digit shows whole an option that is mostly below the window", async ({
  page,
  serve,
}) => {
  const option = await readingEvidence(page, serve);
  const top = await option.evaluate((node) => node.getBoundingClientRect().top);
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, top - 740);
  await scrollSettled(page);
  await expect(option.locator(".lf-key-badge")).toBeInViewport({ ratio: 1 });

  await page.keyboard.press("2");
  await expect(option).toBeInViewport({ ratio: 1 });
  await roundTrip(page);
  await expect(page.locator("#fix [selected]")).toHaveCount(0);

  await page.keyboard.press("2");
  await expect(option).toHaveAttribute("selected", "");
});

test("a digit for a chosen option out of sight says it is chosen", async ({
  page,
  serve,
}) => {
  const option = await readingEvidence(page, serve);
  await page.keyboard.press("2");
  await page.keyboard.press("2");
  await expect(option).toHaveAttribute("selected", "");
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, -900);
  await scrollSettled(page);
  await expect(option).not.toBeInViewport();

  await page.keyboard.press("2");
  await expectPanelSays(page, "Chosen: Upgrade everything");
  await roundTrip(page);
  await expect(option).toHaveAttribute("selected", "");
});

test("digits leave a question the user scrolled away from", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "An ask scrolled away",
      '<h1>An ask scrolled away</h1><lf-group id="route" label="Which route?"><h2 id="route-h">Which route?</h2>' +
        '<lf-options id="routes">' +
        '<lf-option id="left">Take the left route</lf-option>' +
        '<lf-option id="right">Take the right route</lf-option>' +
        '</lf-options></lf-group><div style="height:4000px">Reading on</div>',
    ),
  );
  await openPage(page, served.url);

  const answer = async () => {
    const question = await workItems.call("question", page, "widget:routes");
    if (!question) throw new Error("missing question widget:routes");
    return question.answer ? question.answer.value : null;
  };
  const scroll = async (down: boolean) => {
    await page.mouse.move(400, 400);
    await page.mouse.wheel(0, down ? 3000 : -3000);
    await page.waitForFunction(
      (goDown: boolean) => (goDown ? scrollY > 2000 : scrollY === 0),
      down,
    );
    await scrollSettled(page);
  };

  await page.keyboard.press("q");
  await page.keyboard.press("Tab");
  const digit = page.locator("#right .lf-key-badge");
  await expect(digit).toBeVisible();
  await scroll(true);
  await expect(page.locator("#routes")).not.toBeInViewport();
  await page.keyboard.press("2");
  await rendered(page);
  expect(await answer()).toBeNull();
  expect(
    await page.evaluate(
      () => !document.getElementById("route")!.matches(":focus-within"),
    ),
  ).toBe(true);
  await scroll(false);
  await rendered(page);
  await expect(digit).toBeHidden();
  await page.keyboard.press("2");
  await rendered(page);
  expect(await answer()).toBeNull();
  await page.keyboard.press("q");
  await page.keyboard.press("Tab");
  await expect(digit).toBeVisible();
  await sending(page, "the answer", () => page.keyboard.press("2"));
  expect(await answer()).toEqual(["right"]);
});

test(
  "a digit shows on its choice as a scroll brings the choice into view",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "A long ask",
        '<h1>A long ask</h1><lf-group id="route" label="Which route?"><h2 id="route-h">Which route?</h2>' +
          '<lf-options id="routes">' +
          '<lf-option id="left">Take the left route<div style="height:1600px"></div></lf-option>' +
          '<lf-option id="right">Take the right route</lf-option>' +
          '<lf-option id="back">Go back<div style="height:1600px"></div></lf-option>' +
          '</lf-options></lf-group><div style="height:4000px">Reading on</div>',
      ),
    );
    await openPage(page, served.url);
    await page.keyboard.press("q");
    await expect(page.locator("#left .lf-key-badge")).toBeVisible();

    const root = page.locator(":root");
    const scroll = async (by: number) => {
      await page.mouse.move(2, 300);
      await rendered(page);
      const start = await root.evaluate((box) => box.scrollTop);
      const samples = await navigationQuestionWalk.call(
        "rightChoiceWearsItsDigit",
        root,
        by,
        GESTURE_FRAMES,
      );
      await rendered(page);
      expect(
        Math.abs((await root.evaluate((box) => box.scrollTop)) - (start + by)),
      ).toBeLessThanOrEqual(1);
      return samples;
    };

    await scroll(2600);
    await expect(page.locator("#right")).not.toBeInViewport();
    const samples = await scroll(-1200);
    const seen = samples
      .map((s) => s.read)
      .filter((read): read is NonNullable<typeof read> => Boolean(read?.seen));
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(seen.every((read) => read.worn)).toBe(true);
  },
);

test("keys pressed while the page moves act as if it had landed", async ({
  page,
  serve,
}) => {
  const asks = [1, 2]
    .map(
      (index) =>
        `<div style="height:3000px">Reading on</div><lf-group id="ask-${index}" label="Which route?">` +
        `<h2 id="ask-${index}-h">Which route?</h2><lf-options id="routes-${index}">` +
        `<lf-option id="left-${index}">Take the left route</lf-option>` +
        `<lf-option id="right-${index}">Take the right route</lf-option>` +
        "</lf-options></lf-group>",
    )
    .join("");
  const served = await serve(
    leafPage(
      "Two asks far down",
      `<h1>Two asks far down</h1>${asks}<div style="height:3000px"></div>`,
    ),
  );
  await openPage(page, served.url);
  const first = page.locator("#ask-1");
  const fromTheTop = async () => {
    await focusInPage.call("releaseFocus", page);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await scrollSettled(page);
  };

  await page.keyboard.press("q");
  await expect(first).toBeFocused();
  const landing = await settledScrollY(page);
  await page.keyboard.press("u");
  const paged = await settledScrollY(page);

  await fromTheTop();
  await page.keyboard.press("q");
  await page.keyboard.press("u");
  expect(Math.abs((await settledScrollY(page)) - paged)).toBeLessThanOrEqual(2);

  await fromTheTop();
  await page.keyboard.press("d");
  await page.keyboard.press("q");
  await expect(first).toBeFocused();
  expect(Math.abs((await settledScrollY(page)) - landing)).toBeLessThanOrEqual(2);

  await page.keyboard.press("q");
  await page.keyboard.press("Shift+q");
  await expect(first).toBeFocused();
  expect(Math.abs((await settledScrollY(page)) - landing)).toBeLessThanOrEqual(2);

  await page.keyboard.press("k");
  await page.keyboard.press("k");
  const above = await settledScrollY(page);
  await focusInPage.call("releaseFocus", page);
  await page.keyboard.press("j");
  await page.keyboard.press("q");
  await expect(first).toBeFocused();
  expect(Math.abs((await settledScrollY(page)) - (above + 60))).toBeLessThanOrEqual(2);

  await fromTheTop();
  await page.keyboard.press("q");
  await expect(first).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#ask-2")).toBeFocused();
  await settledScrollY(page);
  await page.waitForFunction(() => navigation.transition === null);
  await page.goBack();
  await page.waitForFunction(() => navigation.transition === null);
  await expect(first).toBeFocused();
  expect(Math.abs((await settledScrollY(page)) - landing)).toBeLessThanOrEqual(2);

  await fromTheTop();
  await page.keyboard.press("PageDown");
  const pagedDown = await settledScrollY(page);
  await fromTheTop();
  await page.keyboard.press("d");
  const step = await settledScrollY(page);

  await fromTheTop();
  await page.keyboard.press("PageDown");
  await page.keyboard.press("d");
  expect(
    Math.abs((await settledScrollY(page)) - (pagedDown + step)),
  ).toBeLessThanOrEqual(2);

  await fromTheTop();
  await page.keyboard.press("PageDown");
  await page.keyboard.press("d");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.keyboard.press("d");
  expect(
    Math.abs((await settledScrollY(page)) - (pagedDown + 2 * step)),
  ).toBeLessThanOrEqual(2);

  await fromTheTop();
  await page.keyboard.press("PageDown");
  await page.waitForFunction(() => scrollY > 0);
  await page.keyboard.press("q");
  await expect(first).toBeFocused();
  expect(Math.abs((await settledScrollY(page)) - landing)).toBeLessThanOrEqual(2);

  await fromTheTop();
  await heldFrames(page, async () => {
    await page.keyboard.press("d");
    await page.keyboard.press("PageDown");
    await page.keyboard.press("d");
  });
  expect(
    Math.abs((await settledScrollY(page)) - (2 * step + pagedDown)),
  ).toBeLessThanOrEqual(2);

  await fromTheTop();
  await heldFrames(page, async () => {
    await page.keyboard.press("d");
    await page.keyboard.press("Home");
  });
  await rendered(page);
  expect(await settledScrollY(page)).toBe(0);
});

test(
  "q reaches the questions the user has commented on while the agent owes its replies",
  { tag: ["@webkit", "@firefox"] },
  async ({ page, serve }) => {
    const served = await serve(BINDING_BADGE_PAGE, {
      events: [commentOn("cards"), commentOn("rows")],
    });
    await openPage(page, served.url);
    const answer = (id: string) =>
      sending(page, `the pick on ${id}`, () => page.keyboard.press("1"));

    await page.keyboard.press("q");
    await expect(page.locator("#cards-decision")).toBeFocused();
    await page.keyboard.press("q");
    await expect(page.locator("#rows-decision")).toBeFocused();
    await answer("rows");
    await expect(page.locator("#r-now")).toHaveAttribute("selected", "");

    await page.keyboard.press("q");
    await expect(page.locator("#cards-decision")).toBeFocused();
    await answer("cards");
    await page.keyboard.press("q");
    await expectPanelSays(page, "No questions");
  },
);

test("q after repeated steps uses the current view", async ({ page, serve }) => {
  const asks = Array.from(
    { length: 80 },
    (_, index) =>
      `<lf-group id="ask-${index}" label="Question ${index}">` +
      `<h2 id="ask-${index}-h">Question ${index}: which route?</h2>` +
      `<p>Premise ${index}, long enough to read as a line of the page.</p>` +
      `<lf-options id="routes-${index}"><lf-option id="left-${index}">Left</lf-option>` +
      `<lf-option id="right-${index}">Right</lf-option></lf-options></lf-group>`,
  ).join("");
  const served = await serve(leafPage("Many asks", `<h1>Many asks</h1>${asks}`));
  await openPage(page, served.url);
  const reached: (string | undefined)[] = [];
  for (const landed of [false, true] as const) {
    await focusInPage.call("releaseFocus", page);
    await page.evaluate(() =>
      document
        .querySelector("#ask-40-h")!
        .scrollIntoView({ block: "start", behavior: "instant" }),
    );
    await scrollSettled(page);
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press("d");
    }
    if (landed) {
      await scrollSettled(page);
    }
    await page.keyboard.press("q");
    await scrollSettled(page);
    reached.push(
      await page.evaluate(() => document.activeElement?.closest("lf-group")?.id),
    );
  }
  expect(reached[0]).toBeTruthy();
  expect(reached[0]).toBe(reached[1]);
});

const STICKY_ASK =
  '<lf-group id="ask" label="Which route?"><h2 id="ask-h">Which route?</h2>' +
  '<lf-options id="routes"><lf-option id="left">Take the left route</lf-option>' +
  '<lf-option id="right">Take the right route</lf-option></lf-options></lf-group>';

test(
  "q after d sees the ask that stayed in a sticky track",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      stickyTrackPage(
        "An ask in the track",
        `${STICKY_ASK}<p>Notes beside the ask.</p>`,
      ),
    );
    await openPage(page, served.url);
    await resized(page, 1400, 700);
    const ask = page.locator("#ask");
    const trackTop = () =>
      page.evaluate(
        () => document.getElementById("track")!.getBoundingClientRect().top,
      );

    const standing = await trackTop();
    await page.keyboard.press("d");
    const paged = await settledScrollY(page);
    const stuck = await trackTop();
    expect(standing - stuck).toBeGreaterThan(1);
    expect(standing - stuck).toBeLessThan(paged);
    await page.keyboard.press("q");
    await expect(ask).toBeFocused();
    expect(Math.abs((await settledScrollY(page)) - paged)).toBeLessThanOrEqual(2);

    await focusInPage.call("releaseFocus", page);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await scrollSettled(page);
    await heldFrames(page, async (step) => {
      await page.keyboard.press("d");
      await page.keyboard.press("q");
      await step();
    });
    await expect(ask).toBeFocused();
    expect(Math.abs((await settledScrollY(page)) - paged)).toBeLessThanOrEqual(2);
  },
);

test("q after g g reveals the ask carried down by its released track", async ({
  page,
  serve,
}) => {
  const served = await serve(
    stickyTrackPage(
      "An ask a released track carries",
      `<div id="before" style="height: 300px"></div>${STICKY_ASK}`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1400, 700);
  const ask = page.locator("#ask");
  const footGap = () =>
    page.evaluate(
      () =>
        document.documentElement.clientHeight -
        document.getElementById("ask")!.getBoundingClientRect().bottom,
    );

  await page.evaluate(() => scrollTo({ top: 600, behavior: "instant" }));
  await settledScrollY(page);
  const initialGap = await footGap();
  await page.evaluate((gap: number) => {
    const before = document.getElementById("before")!;
    before.style.height = `${before.offsetHeight + gap - 12}px`;
  }, initialGap);
  await settledScrollY(page);
  expect(Math.abs((await footGap()) - 12)).toBeLessThanOrEqual(1);
  await page.keyboard.press("g");
  await page.keyboard.press("g");
  expect(await settledScrollY(page)).toBe(0);
  expect(await footGap()).toBeLessThan(0);
  await page.keyboard.press("q");
  await expect(ask).toBeFocused();
  const slowly = await settledScrollY(page);
  expect(await footGap()).toBeGreaterThanOrEqual(0);

  await focusInPage.call("releaseFocus", page);
  await page.evaluate(() => scrollTo({ top: 600, behavior: "instant" }));
  await settledScrollY(page);
  await heldFrames(page, async (step) => {
    await page.keyboard.press("g");
    await page.keyboard.press("g");
    await page.keyboard.press("q");
    await step();
  });
  await expect(ask).toBeFocused();
  expect(Math.abs((await settledScrollY(page)) - slowly)).toBeLessThanOrEqual(2);
});

test("the question walk uses the visible reading after its focus is released", async ({
  page,
  serve,
}) => {
  const items = [1, 2, 3, 4]
    .map(
      (index) => `
<lf-group id="question-${index}" label="Question ${index}: which route should we take?"><h2 id="question-${index}-h">Question ${index}: which route should we take?</h2>
<lf-options id="routes-${index}">
  <lf-option id="route-${index}-left">Take the left route</lf-option>
  <lf-option id="route-${index}-right">Take the right route</lf-option>
</lf-options></lf-group>
<div style="height: 1200px"></div>`,
    )
    .join("");
  const served = await serve(leafPage("a resumed ask walk", `<h1>Routes</h1>${items}`));
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("q");
  await expect(page.locator("#question-1")).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#question-2")).toBeFocused();
  for (const back of ["q", "Shift+q"] as const) {
    await page.keyboard.press("Escape");
    await page.keyboard.press(back);
    await expect(page.locator("#question-2")).toBeFocused();
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+q");
  await panelSettled(page, true, "work-list");
  await page.keyboard.press("q");
  await expect(page.locator("#question-2")).toBeFocused();
  await page.keyboard.press("Shift+q");
  await expect(page.locator("#question-1")).toBeFocused();
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
  await expect(page.locator("#question-1")).toBeFocused();
  await page.keyboard.press("Escape");
  await rendered(page);
  expect(
    await page.evaluate(
      () =>
        document.activeElement === document.body && getSelection()?.focusNode === null,
    ),
  ).toBe(true);

  const third = page.locator("#question-3 h2");
  const goal = await page.evaluate(
    () =>
      Number.parseFloat(getComputedStyle(document.scrollingElement!).scrollPaddingTop) +
      8,
  );
  await page.mouse.move(220, 450);
  await wheelTo(page, third, goal);
  await expect(third).toBeInViewport();

  await page.keyboard.press("q");
  await expect(page.locator("#question-3")).toBeFocused();
});

test("the question walk reaches a question in view whatever its words", async ({
  page,
  serve,
}) => {
  const asks = [1, 2, 3]
    .map(
      (index) => `
<lf-group id="ask-${index}" label="Question ${index}"><h2 id="ask-${index}-h">Question ${index}: which route should we take?</h2>
<p>The premise of question ${index}, long enough to read as a line of the page.</p>
<lf-options id="routes-${index}">
  <lf-option id="routes-${index}-left">Take the left route through the valley</lf-option>
  <lf-option id="routes-${index}-right">Take the right route over the ridge</lf-option>
  <lf-option id="routes-${index}-wait">Wait for better weather before choosing</lf-option>
</lf-options></lf-group>
<div style="height: 200px"></div>`,
    )
    .join("");
  const served = await serve(
    leafPage(
      "a question of options alone",
      `<lf-group id="ask-0" label="Question 0"><lf-options id="routes-0">
  <lf-option id="routes-0-left">Take the left route</lf-option>
  <lf-option id="routes-0-right">Take the right route</lf-option>
</lf-options></lf-group>${asks}
<div id="columns" style="display: grid; grid-template-columns: 1fr 1fr; gap: 2rem">
<div><lf-group id="beside-ask" label="Beside"><lf-options id="beside-routes">
  <lf-option id="beside-left">Go left beside</lf-option>
  <lf-option id="beside-right">Go right beside</lf-option>
</lf-options></lf-group></div>
<div><p id="read">The words the reader is reading run on in this column, long enough to wrap.</p>
<lf-group id="read-ask" label="Read"><h2 id="read-ask-h">The question in the column read</h2>
<lf-options id="read-routes">
  <lf-option id="read-left">Go left here</lf-option>
  <lf-option id="read-right">Go right here</lf-option>
</lf-options></lf-group></div>
</div><div style="height: 1200px"></div>`,
    ),
  );
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("q");
  await expect(page.locator("#ask-0")).toBeFocused();
  await page.keyboard.press("Escape");

  await page.mouse.move(220, 450);
  await wheelTo(page, page.locator("#routes-2"), 40);
  await expect(page.locator("#ask-2-h")).not.toBeInViewport();
  await expect(page.locator("#ask-3-h")).toBeInViewport();
  await page.keyboard.press("q");
  await expect(page.locator("#ask-2")).toBeFocused();
  await page.keyboard.press("Escape");

  await wheelTo(page, page.locator("#columns"), 80);
  await expect(page.locator("#beside-ask")).toBeInViewport();
  const read = (await page.locator("#read").boundingBox())!;
  await page.mouse.move(read.x + read.width / 2, read.y + 4);
  await page.keyboard.press("q");
  await expect(page.locator("#read-ask")).toBeFocused();
});

test("letting go of a question on screen leaves the user beside it", async ({
  page,
  serve,
}) => {
  const asks = [1, 2, 3]
    .map(
      (
        index,
      ) => `<lf-group id="ask-${index}" label="Question ${index}"><h2 id="ask-${index}-h">Question ${index}</h2>
<lf-options id="pick-${index}">
  <lf-option id="pick-${index}-yes">Yes</lf-option>
  <lf-option id="pick-${index}-no">No</lf-option>
</lf-options></lf-group>`,
    )
    .join("");
  const served = await serve(
    leafPage("asks in view", `<h1>Asks</h1><p>Three asks.</p>${asks}`),
  );
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await expect(page.locator("#ask-1")).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#ask-2")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("q");
  await expect(page.locator("#ask-2")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  await expect(page.locator("#pick-2 .lf-pick").first()).toBeFocused();
});

test("the question walk measures from chrome only where the chrome holds a question", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "asks over a panel",
      `
<h1 id="h">Open questions</h1>
<lf-group id="first-decision" label="Where should the feeders go?"><h2 id="first-decision-h">Where should the feeders go?</h2>
<lf-options id="first">
  <lf-option id="fi-hedge" label="Along the hedge"><strong>Along the hedge</strong></lf-option>
  <lf-option id="fi-lawn" label="Out on the lawn"><strong>Out on the lawn</strong></lf-option>
</lf-options></lf-group>
<lf-group id="second-decision" label="Who fills them?"><h2 id="second-decision-h">Who fills them?</h2>
<lf-options id="second">
  <lf-option id="se-rota" label="A rota"><strong>A rota</strong></lf-option>
  <lf-option id="se-camera" label="Whoever the camera calls"><strong>Whoever the camera calls</strong></lf-option>
</lf-options></lf-group>
`,
    ),
    { comments: 2 },
  );
  const reply = await served.appendEvent({
    kind: "comment",
    author: "agent",
    revision: 1,
    text:
      "And one for you in here.\n\n" +
      '<lf-group id="reply-decision" label="Which baffle?">\n<h3 id="reply-decision-h">Which baffle?</h3>' +
      '<lf-options id="reply-ask">' +
      '<lf-option id="re-dome" label="A dome"><strong>A dome</strong></lf-option>' +
      '<lf-option id="re-cone" label="A cone"><strong>A cone</strong></lf-option>' +
      "</lf-options></lf-group>",
  });
  await openPage(page, served.baseUrl);

  await page.keyboard.press("t");
  await expect(page.locator(PANEL_THREAD)).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#first-decision")).toBeFocused();

  await page.keyboard.press("q");
  await expect(page.locator("#second-decision")).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#reply-decision")).toBeFocused();
  await page.keyboard.press("Shift+q");
  await expect(page.locator("#second-decision")).toBeFocused();
  await page.keyboard.press("Shift+q");
  await expect(page.locator("#first-decision")).toBeFocused();

  await panelSettled(page, false);
  await expect(page.locator("#reply-decision")).toHaveCount(0);
  await openPanelThread(page, reply.id);
  const pick = page.locator("#reply-decision .lf-pick").first();
  await pick.focus();
  await expect(pick).toBeFocused();
  await page.keyboard.press("Shift+q");
  await expect(page.locator("#second-decision")).toBeFocused();
});

test("walking to a question shows its discussion clear of its choices", async ({
  page,
  serve,
}) => {
  const served = await serve(TALL_QUESTION_THREAD_PAGE);
  const root = await answeredComment(served, "The disk cache costs more.", {
    element: "cache-ask",
  });
  await openPage(page, served.url);
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.keyboard.press("q");
  await expect(page.locator("#cache-ask")).toBeFocused();
  const thread = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
  );
  await expect(thread).toBeVisible();
  await rendered(page);
  const card = (await page.locator(".lf-margin-preview").boundingBox())!;
  for (const option of await page.locator("#cache-ask lf-option").all()) {
    const box = (await option.boundingBox())!;
    expect(
      box.x >= card.x + card.width ||
        card.x >= box.x + box.width ||
        box.y >= card.y + card.height ||
        card.y >= box.y + box.height,
    ).toBe(true);
  }
  await page.keyboard.press("1");
  await expect(page.locator("#cache-disk")).toHaveAttribute("selected", "");
  await page.keyboard.press("c");
  await expect(thread.locator("leaf-text")).toBeFocused();
  await expect(page.locator(".lf-response-control")).toBeHidden();
});

test("walking to a question on a phone continues its discussion in the panel", async ({
  page,
  serve,
}) => {
  const served = await serve(TALL_QUESTION_THREAD_PAGE);
  const root = await answeredComment(served, "The disk cache costs more.", {
    element: "cache-ask",
  });
  await openPage(page, served.url);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.keyboard.press("q");
  await expect(page.locator("#cache-ask")).toBeFocused();
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toHaveCount(0);
  // The first press brings the option, below the window, into view.
  await page.keyboard.press("1");
  await expect(page.locator("#cache-disk")).toBeInViewport();
  await page.keyboard.press("1");
  await expect(page.locator("#cache-disk")).toHaveAttribute("selected", "");
  await page.keyboard.press("c");
  const thread = page.locator(`${PANEL_THREAD}[data-lf-thread="${root}"]`);
  await expect(thread).toBeVisible();
  await expect(panelField(page)).toBeFocused();
  await expect(page.locator(".lf-response-control")).toBeHidden();
});

for (const family of ["decision", "suggestion"] as const) {
  test(`walking to a question opens its discussion (${family})`, async ({
    page,
    serve,
  }) => {
    const item =
      family === "decision"
        ? '<lf-group id="work" label="Keep the plan?"><h2 id="work-h">Keep the plan?</h2><lf-options id="decision"><lf-option id="yes">Yes</lf-option><lf-option id="no">No</lf-option></lf-options></lf-group>'
        : '<lf-suggestion id="work"><lf-old>Old plan</lf-old><lf-new>New plan</lf-new></lf-suggestion>';
    const source = leafPage(
      "Work and discussion",
      `<p id="passage" tabindex="0">Read this background before deciding.</p>${item}`,
    );
    const served = await serve(source);
    const passive = await panelComment(served, "Remember the background.", {
      element: "passage",
    });
    const root = await answeredComment(served, "Please compare the alternatives.", {
      element: "work",
    });
    await openPage(page, served.url);
    const card = page.locator(".lf-margin-preview");
    const discussion = card.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
    await page.keyboard.press("Shift");
    await page.locator("#passage").focus();
    await expect(
      card.locator(`.lf-page-thread[data-lf-thread="${passive}"]`),
    ).toBeVisible();
    await page.keyboard.press("q");
    await expect(page.locator("#work")).toBeFocused();
    await expect(discussion).toBeVisible();
    await expect(
      card.locator(`.lf-page-thread[data-lf-thread="${passive}"]`),
    ).toHaveCount(0);
    if (family === "decision") {
      await page.keyboard.press("Tab");
    } else {
      await marginControl(page, "suggestion:work", "accept").focus();
    }
    expect(await navigationQuestionWalk.call("questionHeld", page)).toBe("work");
    await rendered(page);
    await expect(discussion).toBeVisible();
    await page.keyboard.press("c");
    await expect(discussion.locator("leaf-text")).toBeFocused();
  });
}

test("a question and its thread are one current target", async ({ page, serve }) => {
  const served = await serve(QUESTION_THREAD_PAGE);
  await panelComment(served, "Budgets are tight.", {
    element: "lead",
    quote: "latency budgets",
  });
  const aboutQuestion = await answeredComment(served, "The disk cache costs more.", {
    element: "cache-ask",
  });
  const aboutTask = await panelComment(served, "Doubling is a lot.", {
    element: "retry",
  });
  await openPage(page, served.url);
  const card = page.locator(".lf-margin-preview");
  const item = page.locator("#cache-ask");
  const questionThread = card.locator(
    `.lf-page-thread[data-lf-thread="${aboutQuestion}"]`,
  );

  await page.keyboard.press("q");
  await expect(item).toBeFocused();
  await expect(questionThread).toBeVisible();
  await page.keyboard.press("c");
  await expect(questionThread.locator("leaf-text")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(questionThread).toBeFocused();
  await expect(item).toHaveAttribute("data-lf-in-question", "1");
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
  await page.keyboard.press("q");
  await expect(item).toBeFocused();
  await expect(questionThread).toBeVisible();

  await page.keyboard.press("q");
  await expect(page.locator("#ship-ask")).toBeFocused();
  await page.keyboard.press("t");
  await expect(
    card.locator(`.lf-page-thread[data-lf-thread="${aboutTask}"]`),
  ).toBeFocused();
  await page.keyboard.press("Shift+t");
  await expect(questionThread).toBeFocused();
  await expect(item).toHaveAttribute("data-lf-in-question", "1");

  // The thread on the task leaves the question inside it with the user.
  for (const next of ["#ship-ask", "#retry-ask", "#cache-ask"]) {
    await page.keyboard.press("q");
    await expect(page.locator(next)).toBeFocused();
  }
});

for (const digit of ["1", "2"])
  test(`a digit in a thread leaves an answered question's pick alone (${digit})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(QUESTION_THREAD_PAGE);
    const root = await panelComment(served, "The disk cache costs more.", {
      element: "cache-ask",
    });
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Claude",
      parent: root,
      responds: root,
      revision: 1,
      text: "It does. Is the cost still acceptable?",
      question: true,
    });
    await openPage(page, served.url);
    const disk = page.locator("#cache-disk");
    await page.keyboard.press("q");
    await expect(page.locator("#cache-ask")).toBeFocused();
    await sending(page, "the answer", () => page.keyboard.press("1"));
    await expect(disk).toHaveAttribute("selected", "");

    // The thread waits on the user too, so `q` stops at it before the next question.
    await page.keyboard.press("q");
    await expect.poll(() => focusedThreadId(page)).toBe(root);
    await page.keyboard.press(digit);
    await rendered(page);
    await expect(disk).toHaveAttribute("selected", "");
  });

test("an answer given from a thread leaves the Questions walk standing", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_THREAD_PAGE);
  await answeredComment(served, "The disk cache costs more.", { element: "cache-ask" });
  await openPage(page, served.url);
  const ask = page.locator("#cache-ask");
  const thread = page.locator(".lf-margin-preview .lf-page-thread");
  await page.keyboard.press("q");
  await expect(ask).toBeFocused();
  await page.keyboard.press("c");
  await expect(thread.locator("leaf-text")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(thread).toBeFocused();
  await sending(page, "the answer", () => page.keyboard.press("1"));
  await expect(ask).not.toHaveAttribute("data-lf-in-question", "1");
  await rendered(page);
  await expectWalkPosition(page, "2 questions");
});

test("q leaves an enclosing section's thread card behind and comments on the question", async ({
  browserName,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "calls",
      `<h1>Review</h1>
<section id="calls"><h2>Judgment calls</h2>
<p id="calls-note">Context before the picks. <button id="calls-action" type="button">Inspect</button></p>
<lf-group id="mark-ask" label="Cut the mark?"><h3 id="mark-ask-h">Cut the mark?</h3>
<lf-options id="mark">
  <lf-option id="mark-keep">Keep it</lf-option>
  <lf-option id="mark-cut">Remove it</lf-option>
</lf-options></lf-group>
<lf-group id="second-ask" label="Keep the badge?"><h3 id="second-ask-h">Keep the badge?</h3>
<lf-options id="badge">
  <lf-option id="badge-keep">Keep it</lf-option>
  <lf-option id="badge-drop">Drop it</lf-option>
</lf-options></lf-group></section>`,
    ),
  );
  const root = await answeredComment(served, "Need better choices.", {
    element: "calls",
  });
  await openPage(page, served.url);
  const card = page.locator(".lf-margin-preview");
  const thread = card.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  const anchoredCommentBox = page.locator(".lf-anchored-comment-box-draft");

  for (const [label, width] of [
    ["sidecar", 740],
    ["desktop", 1200],
  ] as const) {
    await test.step(label, async () => {
      await resized(page, width, 900);
      await page.keyboard.press("t");
      await expect(thread).toBeFocused();

      // Stepping to a question inside the commented section closes the section's card
      // and never reopens it across further q presses or Escape + q.
      await page.keyboard.press("q");
      await expect(page.locator("#mark-ask")).toBeFocused();
      await expect(card).toBeHidden();
      await page.keyboard.press("q");
      await expect(page.locator("#second-ask")).toBeFocused();
      await expect(card).toBeHidden();
      await page.keyboard.press("Escape");
      await page.keyboard.press("q");
      await expect(page.locator("#second-ask")).toBeFocused();
      await expect(card).toBeHidden();

      // c on the inner question opens a comment box for the question, not the section's thread.
      await page.keyboard.press("c");
      await expect(anchoredCommentBox).toBeVisible();
      await expect(anchoredCommentBox).toContainText("Keep the badge?");
      await page.keyboard.press("Escape");
      await expect(anchoredCommentBox).toBeHidden();
    });
  }

  await test.step("clicking an option inside a child question dismisses the outer section's card", async () => {
    await page.keyboard.press("t");
    await expect(thread).toBeFocused();
    await page.locator("#mark-keep").click();
    await expect(card).toBeHidden();
  });

  await test.step("desktop non-question control in the section still accompanies and continues on c", async () => {
    await page.locator("h1").click();
    await page.keyboard.press(nextControl(browserName));
    await expect(page.locator("#calls-action")).toBeFocused();
    await expect(thread).toBeVisible();
    await page.keyboard.press("c");
    await expect(thread.locator("leaf-text")).toBeFocused();
  });
});

test("c from a ringed shot in a question's group comments on the question", async ({
  page,
  serve,
}) => {
  const shot = `view="slider" alt="the board before and after" before="${SHOT_SRC.before}" after="${SHOT_SRC.after}"></lf-shot>`;
  const served = await serve(
    leafPage(
      "calls",
      `<h1>Review</h1>
<section id="calls"><h2>Judgment calls</h2>
<lf-group id="count-ask" label="Show the card count?"><h3 id="count-ask-h">Show the card count?</h3>
<lf-shot id="count-shot" ${shot}
<lf-options id="count">
  <lf-option id="count-keep">Keep it</lf-option>
  <lf-option id="count-cut">Remove it</lf-option>
</lf-options></lf-group></section>
<section id="loose"><h2>Loose</h2><lf-shot id="loose-shot" ${shot}</section>`,
    ),
    { files: SHOT_FILES },
  );
  await openPage(page, served.url);
  const anchoredCommentBox = page.locator(".lf-anchored-comment-box-draft");

  // Unringed pointer click on the shot comparison leaves c on the page.
  const firstComparison = page.locator("#count-shot .lf-shotcomparison");
  const firstBox = (await firstComparison.boundingBox())!;
  await page.mouse.click(
    firstBox.x + firstBox.width * 0.3,
    firstBox.y + firstBox.height / 2,
  );
  await page.keyboard.press("c");
  await expect(page.locator('.lf-fp-field leaf-text[name="comment"]')).toBeFocused();
  await page.keyboard.press("Escape");

  const commentFromShotByKey = async (shotId: string) => {
    const slider = page.locator(`#${shotId} .lf-shot-divider-input`);
    await slider.scrollIntoViewIfNeeded();
    await tabOnto(slider);
    await page.keyboard.press("c");
    await expect(anchoredCommentBox).toBeVisible();
  };

  await page.keyboard.press("q");
  await expect(page.locator("#count-ask")).toBeFocused();
  await commentFromShotByKey("count-shot");
  await expect(anchoredCommentBox).toContainText("group · Show the card count?");
  await page.keyboard.press("Escape");
  await expect(anchoredCommentBox).toBeHidden();

  const option = page.locator("#count-keep");
  await option.click();
  await expect(option).toHaveAttribute("selected", "");
  await commentFromShotByKey("count-shot");
  await expect(anchoredCommentBox).toContainText("group · Show the card count?");
  await page.keyboard.press("Escape");
  await expect(anchoredCommentBox).toBeHidden();

  await commentFromShotByKey("loose-shot");
  await expect(anchoredCommentBox).toContainText("shot");
  await expect(anchoredCommentBox).not.toContainText("question");
});

test("a question in a reply is where the user stands once answered", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_THREAD_PAGE, { files: SHOT_FILES });
  const aboutQuestion = await panelComment(served, "Which one lasts longer?", {
    element: "cache-ask",
  });
  await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    revision: 1,
    parent: aboutQuestion,
    responds: aboutQuestion,
    text:
      "One question first.\n\n" +
      '<lf-group id="follow-ask" label="Measure it first?">\n<h3 id="follow-ask-h">Measure it first?</h3>' +
      '<lf-options id="follow">' +
      '<lf-option id="follow-yes">Measure first</lf-option>' +
      '<lf-option id="follow-no">Decide now</lf-option>' +
      "</lf-options></lf-group>" +
      `<lf-shot id="follow-shot" alt="the cache before and after" before="${SHOT_SRC.before}" after="${SHOT_SRC.after}"></lf-shot>`,
  });
  await openPage(page, served.url);
  await openPanelThread(page, aboutQuestion);
  const shot = page.locator(`${PANEL_THREAD} lf-shot`);
  await navigationQuestionWalk.call("captureReply", shot);
  const contributed = page
    .locator(PANEL_THREAD)
    .getByRole("button", { name: "Review reply capture", exact: true });
  await expect(contributed).toBeVisible();
  await contributed.focus();
  expect(await navigationQuestionWalk.call("placeFor", contributed)).toBe("cache-ask");
  await expect(page.locator("#follow-ask")).toHaveAttribute("data-lf-in-question", "1");
  await expect(page.locator("#cache-ask")).not.toHaveAttribute(
    "data-lf-in-question",
    "1",
  );
  await page.keyboard.press("q");
  await expect(page.locator("#ship-ask")).toBeFocused();
  await openPanelThread(page, aboutQuestion);
  await navigationQuestionWalk.call("captureReply", shot);
  const option = page.locator("#follow-yes");
  await option.click();
  await expect(option).toHaveAttribute("selected", "");
  await roundTrip(page);
  await option.locator(".lf-pick").focus();
  await expect(page.locator("#cache-ask")).not.toHaveAttribute(
    "data-lf-in-question",
    "1",
  );
  await page.keyboard.press("1");
  await roundTrip(page);
  await expect(page.locator("#cache-disk")).not.toHaveAttribute("selected", "");

  await expect(option).not.toHaveAttribute("selected", "");
  await contributed.focus();
  await expect(page.locator("#follow-ask")).toHaveAttribute("data-lf-in-question", "1");
  // The thread has scrolled its option out of sight, so the first press shows it.
  await page.keyboard.press("1");
  await rendered(page);
  await expect(option).not.toHaveAttribute("selected", "");
  await page.keyboard.press("1");
  await roundTrip(page);
  await expect(option).toHaveAttribute("selected", "");

  await expect(page.locator("#cache-ask")).toHaveAttribute("data-lf-in-question", "1");
  await page.keyboard.press("1");
  await roundTrip(page);
  await expect(page.locator("#cache-disk")).toHaveAttribute("selected", "");
  await expect(page.locator("#follow-yes")).toHaveAttribute("selected", "");
  await expect(contributed).toBeFocused();
  await expect(page.locator("#cache-ask")).not.toHaveAttribute(
    "data-lf-in-question",
    "1",
  );
});

test("a thread takes the digits of the questions it asks in turn", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Release charts",
    '<section id="release"><h2 id="release-h">The release page</h2>' +
      "<p>It draws ten charts as images.</p></section>",
  );
  const events = [
    {
      kind: "comment" as const,
      author: "agent" as const,
      agent: "Claude",
      revision: 1,
      id: "ask",
      anchor: { element: "release" },
      text:
        "Should the charts stay images?\n\n" +
        '<lf-options id="first"><lf-option id="first-keep">Keep them</lf-option>' +
        '<lf-option id="first-inline">Inline them</lf-option></lf-options>',
    },
    {
      kind: "reply" as const,
      author: "user" as const,
      revision: 1,
      id: "why",
      parent: "ask",
      text: "What would inlining take?",
    },
    {
      kind: "reply" as const,
      author: "agent" as const,
      agent: "Claude",
      revision: 1,
      parent: "ask",
      responds: "why",
      text:
        "A script the release page's session runs. Who should run it?\n\n" +
        '<lf-options id="second"><lf-option id="second-send">Its session</lf-option>' +
        '<lf-option id="second-here">This session</lf-option></lf-options>\n\n' +
        "And when?\n\n" +
        '<lf-options id="third"><lf-option id="third-now">Now</lf-option>' +
        '<lf-option id="third-later">After the release</lf-option></lf-options>',
    },
  ];
  const served = await serve(source, { events });
  await openPage(page, served.url);
  await page.keyboard.press("t");
  const thread = page.locator(`${CARD} .lf-page-thread[data-lf-thread="ask"]`);
  await expect(thread).toBeFocused();
  await expect(page.locator("#second")).toHaveAttribute("data-lf-in-question", "1");
  await expectKeyFaces(page.locator("#second-here .lf-key-badge"), "2");
  await page.keyboard.press("2");
  await expect(page.locator("#second-here")).toHaveAttribute("selected", "");
  await roundTrip(page);
  await expect(page.locator("#first lf-option[selected]")).toHaveCount(0);
  await expect(thread).toBeFocused();
  await expect(page.locator("#third")).toHaveAttribute("data-lf-in-question", "1");

  await openPanelThread(page, "ask");
  await expect(panelField(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator(".lf-fp-field .lf-compose-dictate")).toBeFocused();
  await page.keyboard.press("1");
  await expect(page.locator("#third-now")).toHaveAttribute("selected", "");
  await roundTrip(page);
  await page.keyboard.press("2");
  await roundTrip(page);
  await expect(page.locator("lf-option[selected]")).toHaveCount(2);
  await expect(page.locator("#second-here")).toHaveAttribute("selected", "");
  await expect(page.locator("#third-now")).toHaveAttribute("selected", "");
});

test("the walk goes on from a widget's question in a thread that asks one in words too", async ({
  page,
  serve,
}) => {
  const said = { author: "agent" as const, agent: "Claude", revision: 1 };
  const served = await serve(
    leafPage("Two asks", '<h1>Two asks</h1><p id="trip">We leave on Friday.</p>'),
    {
      events: [
        {
          ...said,
          kind: "comment",
          id: "ask",
          anchor: { element: "trip" },
          question: true,
          text: "Who is coming?",
        },
        {
          ...said,
          kind: "reply",
          parent: "ask",
          text: 'And how?\n\n<lf-options id="how"><lf-option id="how-train">Train</lf-option><lf-option id="how-car">Car</lf-option></lf-options>',
        },
      ],
    },
  );
  await openPage(page, served.url);
  for (const at of [1, 2, 1, 2]) {
    await page.keyboard.press("q");
    await expectWalkPosition(page, `Question ${at} of 2`);
  }
});

test("a click on an answer in a thread leaves the user on the thread", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Release charts",
    '<h1>Release charts</h1><lf-group id="above-ask" label="Ship it?">' +
      '<lf-options id="above"><lf-option id="above-ship">Ship' +
      ' it</lf-option><lf-option id="above-wait">Wait</lf-option></lf-options></lf-group>' +
      '<p id="between">The page draws ten charts as images.</p>' +
      '<lf-group id="below-ask" label="When?"><lf-options id="below"><lf-option id="below-now">Now</lf-option>' +
      '<lf-option id="below-later">Later</lf-option></lf-options></lf-group>',
  );
  const ask = {
    kind: "comment" as const,
    author: "agent" as const,
    agent: "Claude",
    revision: 1,
    id: "ask",
    anchor: { element: "between" },
    text:
      "Should the charts stay images?\n\n" +
      '<lf-options id="told"><lf-option id="told-keep">Keep them</lf-option>' +
      '<lf-option id="told-inline">Inline them</lf-option></lf-options>',
  };
  const served = await serve(source, { events: [ask] });
  await openPage(page, served.url);
  await page.keyboard.press("t");
  const thread = page.locator(`${CARD} .lf-page-thread[data-lf-thread="ask"]`);
  await expect(thread).toBeFocused();
  const chosen = page.locator("#told-inline");
  await chosen.click({ position: { x: 100, y: 14 } });
  await expect(chosen).toHaveAttribute("selected", "");
  await roundTrip(page);
  await expect(thread).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#below-ask")).toBeFocused();
});

const askedAt = (id: string, anchor?: Readonly<Record<string, string>>) => ({
  kind: "comment" as const,
  author: "agent" as const,
  agent: "Claude",
  revision: 1,
  id: `about-${id}`,
  ...(anchor && { anchor }),
  text: `Is ${id} right?\n\n<lf-options id="${id}-ask"><lf-option id="${id}-yes">Yes</lf-option><lf-option id="${id}-no">No</lf-option></lf-options>`,
});

test("q goes on from a question answered in a thread, and a comment lands where it led", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Asks in threads",
      '<h1>Asks in threads</h1><lf-group id="first-ask" label="Ship it?"><lf-options id="first">' +
        '<lf-option id="first-yes">Yes</lf-option></lf-options></lf-group>' +
        '<p id="one">One.</p><lf-group id="around-ask" label="Keep it?"><p id="two">Two.</p>' +
        '<lf-options id="around"><lf-option id="around-yes">Yes</lf-option></lf-options></lf-group><p id="three">Three.</p><p id="four">Four.</p>',
    ),
    {
      events: [
        askedAt("one", { element: "one" }),
        askedAt("two", { element: "two" }),
        // Its words have changed since.
        askedAt("three", { element: "three", quote: "Words no longer here." }),
        askedAt("four", { element: "four" }),
      ],
    },
  );
  await openPage(page, served.url);
  const press = async (key: string, reaches: string) => {
    await page.keyboard.press(key);
    await expect(page.locator(reaches)).toBeFocused();
  };
  const answer = async (id: string) => {
    await page.keyboard.press("1");
    await expect(page.locator(`#${id}-yes`)).toHaveAttribute("selected", "");
    await roundTrip(page);
  };
  await press("q", "#first-ask");
  await press("q", "#one-ask");
  await press("q", "#around-ask");
  await press("q", "#two-ask");
  await answer("two");
  // The question that holds the thread's passage still waits.
  await press("Shift+q", "#around-ask");
  await press("q", "#three-ask");
  await answer("three");
  await press("q", "#four-ask");

  await page.keyboard.press("c");
  await page.keyboard.type("Not yet");
  await sending(page, "a comment on the fourth", () => page.keyboard.press("Enter"));
  expect((await served.readEvents()).at(-1)).toMatchObject({
    kind: "reply",
    parent: "about-four",
    text: "Not yet",
  });
});

test("q goes on in Questions' order from an answer in a thread about the whole page", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Whole-page asks", "<h1>Whole-page asks</h1>"), {
    events: ["one", "two", "three"].map((id) => askedAt(id)),
  });
  await openPage(page, served.url);
  for (const id of ["one", "two"]) {
    await page.keyboard.press("q");
    await expect(page.locator(`#${id}-ask`)).toBeFocused();
  }
  await page.keyboard.press("1");
  await expect(page.locator("#two-yes")).toHaveAttribute("selected", "");
  await roundTrip(page);
  // Three presses, so the walk passes over the answered seat both ways.
  for (const [key, id] of [
    ["q", "three"],
    ["Shift+q", "one"],
    ["q", "three"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(page.locator(`#${id}-ask`)).toBeFocused();
  }
});

test("a tally's Next question goes on from a question answered in a thread", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Tallied asks",
      '<h1>Tallied asks</h1><p><lf-tally id="left" for="queue" next></lf-tally></p>' +
        '<section id="queue"><p id="one">One.</p><p id="two">Two.</p><p id="three">Three.</p><p id="four">Four.</p></section>',
    ),
    {
      events: ["one", "two", "three", "four"].map((id) => askedAt(id, { element: id })),
    },
  );
  await openPage(page, served.url);
  const next = page.locator("#left").getByRole("button", { name: "Next question" });
  await page.keyboard.press("q");
  await expect(page.locator("#one-ask")).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#two-ask")).toBeFocused();
  // In words, so the question waits on the agent.
  await page.keyboard.press("c");
  await page.keyboard.type("Not sure");
  await sending(page, "a reply in words", () => page.keyboard.press("Enter"));
  await next.click();
  await expect(page.locator("#three-ask")).toBeFocused();
  await page.keyboard.press("1");
  await expect(page.locator("#three-yes")).toHaveAttribute("selected", "");
  await roundTrip(page);
  await next.click();
  await expect(page.locator("#four-ask")).toBeFocused();
});

test("q goes on from a question answered in words in a thread about the whole page", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Whole-page asks", "<h1>Whole-page asks</h1>"), {
    events: ["one", "two", "three"].map((id) => askedAt(id)),
  });
  await openPage(page, served.url);
  for (const id of ["one", "two"]) {
    await page.keyboard.press("q");
    await expect(page.locator(`#${id}-ask`)).toBeFocused();
  }
  await page.keyboard.press("c");
  await page.keyboard.type("Not sure");
  await sending(page, "a reply in words", () => page.keyboard.press("Enter"));
  await page.keyboard.press("q");
  await expect(page.locator("#three-ask")).toBeFocused();
});

test("q goes on through a goal from the question its steps are about", async ({
  page,
  serve,
}) => {
  const ask = (id: string) =>
    `<lf-group id="${id}-ask" label="Is ${id} right?"><h2>Is ${id} right?</h2><lf-options id="${id}"><lf-option id="${id}-yes">Yes</lf-option><lf-option id="${id}-no">No</lf-option></lf-options></lf-group>`;
  const step = (id: string, element: string) => ({
    ...askedAt(id, { element }),
    question: true,
    text: `What about ${id}?`,
    parent_task: "goal",
  });
  const served = await serve(
    leafPage(
      "A goal's asks",
      `<h1>A goal's asks</h1>${ask("one")}<p id="para">A paragraph.</p>${ask("last")}`,
    ),
    {
      events: [
        {
          kind: "task",
          author: "agent",
          agent: "Claude",
          id: "goal",
          subject: { kind: "element", id: "para" },
          title: "The goal",
        },
        step("scope", "one-ask"),
        step("cost", "para"),
      ],
    },
  );
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await expect(page.locator("#one-ask")).toBeFocused();
  await page.keyboard.press("1");
  await expect(page.locator("#one-yes")).toHaveAttribute("selected", "");
  await roundTrip(page);
  for (const id of ["scope", "cost"]) {
    await page.keyboard.press("q");
    await expect(
      page.locator(`[data-lf-thread="about-${id}"]:focus-within`).first(),
    ).toBeVisible();
  }
});

test("q goes on past a question whose answer the agent dropped", async ({
  page,
  serve,
}) => {
  const asks = ["ship", "tell", "wait"].map(
    (id) =>
      `<lf-group id="${id}-ask" label="${id}?"><h2 id="${id}-h">${id}?</h2>` +
      `<lf-options id="${id}"><lf-option id="${id}-yes">Yes</lf-option>` +
      `<lf-option id="${id}-no">No</lf-option></lf-options></lf-group>`,
  );
  const served = await serve(leafPage("three questions", asks.join("")));
  const answer = await served.postEvent({
    kind: "action",
    author: "user",
    revision: 1,
    widget: "ship",
    verb: "choose",
    detail: { value: ["ship-yes"] },
  });
  await served.appendEvent({
    kind: "delivery",
    author: "page",
    events: [answer.id],
    phase: "failed",
    failure: "turn_failed",
    session: "s",
    turn: "turn-1",
  });
  await openPage(page, served.url);
  const at = page.locator("lf-group:focus-within");
  for (const [key, id] of [
    ["q", "ship-ask"],
    ["q", "tell-ask"],
    ["q", "wait-ask"],
    ["q", "ship-ask"],
    ["Shift+q", "wait-ask"],
    ["Shift+q", "tell-ask"],
    ["Shift+q", "ship-ask"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(at).toHaveId(id);
  }
});

test("travel to an answered question clears the Questions view that would cover it", async ({
  page,
  serve,
}) => {
  const ask = (id: string) =>
    `<lf-group id="${id}-ask" label="Is ${id} right?"><h2>Is ${id} right?</h2><lf-options id="${id}"><lf-option id="${id}-yes">Yes</lf-option><lf-option id="${id}-no">No</lf-option></lf-options></lf-group>`;
  const served = await serve(
    leafPage(
      "Links to an ask",
      `<h1>Links to an ask</h1><p><a id="go" href="#two-ask">Go to two</a></p>${ask("one")}${ask("two")}${Array.from({ length: 10 }, (_, at) => ask(`more-${at}`)).join("")}${"<p>Words to scroll by.</p>".repeat(30)}`,
    ),
  );
  await page.setViewportSize({ width: 700, height: 500 });
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await page.keyboard.press("q");
  await expect(page.locator("#two-ask")).toBeFocused();
  await page.keyboard.press("1");
  await expect(page.locator("#two-yes")).toHaveAttribute("selected", "");
  await roundTrip(page);
  await page.evaluate(() => scrollTo(0, 0));
  await openQuestions(page);
  const card = page.locator(".lf-fp-work-item").first();
  await expect(card).toBeVisible();
  await page.locator("#go").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#two-ask")).toBeFocused();
  await expect(card).toBeHidden();
});

test("h from a question in a thread goes on from the thread's passage", async ({
  page,
  serve,
}) => {
  const body = (word: string) =>
    leafPage(
      "Changes round a thread",
      `<h1>Changes round a thread</h1><p id="above">Above ${word}.</p>` +
        `<p id="between">Between.</p><p id="below">Below ${word}.</p>`,
    );
  const served = await serve(body("before"), {
    events: [askedAt("between", { element: "between" })],
  });
  await reviseSource(served, body("after"));
  await openPage(page, served.baseUrl);
  await compareWith(page, 1);
  await expect(page.locator('.lf-change-bar[data-lf-for="below"]')).toBeVisible();
  for (const [key, change] of [
    ["h", "#below"],
    ["Shift+h", "#above"],
  ] as const) {
    await page.keyboard.press("q");
    await expect(page.locator("#between-ask")).toBeFocused();
    await page.keyboard.press(key);
    await expect(page.locator(change)).toBeFocused();
  }
});

test("a question landed in a pane keeps its ring inside the pane", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_IN_A_PANE_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await paneScrollBehavior(page.locator("#ask-detail"), "bounded");
  await page.evaluate(() => {
    const pane = document.querySelector("#ask-detail > :not(header, footer)")!;
    window.addEventListener(
      "keydown",
      () =>
        requestAnimationFrame(() => {
          (window as QuestionWalkWindow).afterPress = [
            document.activeElement!.id,
            pane.scrollTop,
          ];
        }),
      { capture: true, once: true },
    );
  });
  await page.keyboard.press("q");
  const item = page.locator("#pane-decision");
  await expect(item).toBeFocused();
  await expect(item).toHaveAttribute("data-lf-in-question", "1");
  await scrollSettled(page, "#ask-detail > :not(header, footer)");
  await expect(item).toBeInViewport();
  const [focused, scrolled] = await page.evaluate(
    () => (window as QuestionWalkWindow).afterPress!,
  );
  const landed = await page
    .locator("#ask-detail > :not(header, footer)")
    .evaluate((pane) => pane.scrollTop);
  expect(focused).toBe("pane-decision");
  expect(scrolled).toBeLessThan(landed);
  const ring = await ringGeometry(item);
  const paneTop = await item.evaluate((ask) => {
    const body = ask
      .closest("lf-pane")!
      .querySelector(":scope > :not(header, footer)")!;
    return body.getBoundingClientRect().top + body.clientTop;
  });
  expect(ring.ringTop).toBeGreaterThanOrEqual(paneTop - 0.5);
});

test("the ring round a question stands clear of its words", async ({
  browser,
  page,
  serve,
}) => {
  const ask =
    '<lf-group id="rollout" label="Include self-hosted runners?"><h2 id="rollout-h">Include self-hosted runners?</h2>' +
    "<p>They need administrator-configured namespaces.</p>" +
    '<lf-options id="rollout-options">' +
    '<lf-option id="include">Include them</lf-option>' +
    '<lf-option id="later">Later</lf-option></lf-options></lf-group>';

  const askWordsLeft = (target: Page) =>
    target.evaluate(() => {
      const words = document.createRange();
      words.selectNodeContents(document.querySelector("#rollout h2")!);
      return words.getClientRects()[0]!.left;
    });

  const columnServed = await serve(leafPage("a question", ask));
  await openPage(page, columnServed.url);
  await resized(page, 1280, 800);
  await page.keyboard.press("q");
  let question = page.locator("#rollout");
  await expect(question).toBeFocused();
  await expect(question).toHaveAttribute("data-lf-in-question", "1");
  let ring = await ringGeometry(question);
  expect(ring.ringLeft + ring.width).toBeLessThan(await askWordsLeft(page));
  const regionGap = await page.evaluate(() =>
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--lf-focus-region-gap",
      ),
    ),
  );
  expect(ring.offset).toBe(regionGap);

  const workspaceServed = await serve(
    leafPage("a question", ask, { layout: "workspace" }),
  );
  const workspacePage = await browser.newPage();
  await openPage(workspacePage, workspaceServed.url);
  await resized(workspacePage, 1280, 800);
  await workspacePage.keyboard.press("q");
  question = workspacePage.locator("#rollout");
  await expect(question).toBeFocused();
  await expect(question).toHaveAttribute("data-lf-in-question", "1");
  ring = await ringGeometry(question);
  expect(ring.offset).toBeGreaterThan(0);
  expect(ring.ringTop).toBeGreaterThanOrEqual(0);
  expect(ring.ringLeft).toBeGreaterThanOrEqual(0);
  expect(ring.ringLeft + ring.width).toBeLessThan(await askWordsLeft(workspacePage));
});

for (const where of ["margin", "panel"] as const) {
  test(`a q walk between thread asks is a back step naming the thread it left (${where})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const threads: string[] = [];
    for (const [n, section] of (["p3", "p41"] as const).entries()) {
      const anchor =
        where === "margin"
          ? { element: section, quote: `Paragraph ${section.slice(1)}.` }
          : undefined;
      const root = (await served.appendEvent(userComment(`Q${n}?`, anchor))).id;
      await runLeaf(
        [
          "thread",
          "reply",
          served.pageDir,
          root,
          "--text",
          `Pick one.\n\n<lf-group id="ask-${n}" label="Which ${n}?">\n` +
            `<h3 id="ask-${n}-h">Which ${n}?</h3><lf-options id="pick-${n}">` +
            `<lf-option id="pick-${n}-a">Alpha</lf-option>` +
            `<lf-option id="pick-${n}-b">Beta</lf-option></lf-options></lf-group>`,
          "--question",
        ],
        isolatedSession.env,
      );
      threads.push(root);
    }
    await openPage(page, served.url);
    await page.keyboard.press("q");
    await expect.poll(() => focusedThreadId(page)).not.toBeNull();
    const first = (await focusedThreadId(page))!;
    await page.waitForFunction(() => navigation.transition === null);
    const entries = await page.evaluate(() => history.length);
    await page.keyboard.press("q");
    await expect
      .poll(async () => (await focusedThreadId(page)) ?? first)
      .not.toBe(first);
    expect(threads).toContain(await focusedThreadId(page));
    await page.waitForFunction(() => navigation.transition === null);
    expect(await page.evaluate(() => history.length)).toBe(entries + 1);
    const left = await page.evaluate(() => {
      const entry =
        window.navigation.entries()[window.navigation.currentEntry!.index - 1]!;
      return new URL(entry.url!).searchParams.get("thread");
    });
    expect(left).toBe(first);
  });
}
