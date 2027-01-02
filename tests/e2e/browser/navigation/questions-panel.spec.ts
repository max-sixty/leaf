/** What waits on the user: the `q` walk, the panel's Questions count and tabbed view,
 *  section placement updates, `<lf-tally>`, and icon gestures. */
import { openLine } from "../../harness/panel.ts";
import { devices, type Locator, type Page } from "playwright/test";
import type * as LeafCommands from "../../../in_page/leaf_commands.ts";
import type * as NavigationQuestionsPanel from "../../../in_page/navigation_questions_panel.ts";
import type * as Revealing from "../../../in_page/revealing.ts";
import {
  appendUserReply,
  openQuestions,
  reviseSource,
  saveSource,
  showTasks,
  userComment,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { tokenColor } from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import { SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import {
  expectPanelSays,
  holdMatching,
  holdRoutes,
  nextControl,
  openPage,
  PANEL,
  panelSettled,
  panelView,
  PREVIEW,
  readTraffic,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  waitForRevision,
} from "../../harness/waits.ts";
import { expectQuestionsAnswered } from "../projection/helpers.ts";
import { expectWalkPosition, walkPosition } from "./helpers.ts";

test.use({ watchShifts: false });

const leafCommands = inPage<typeof LeafCommands>("tests/in_page/leaf_commands.js");
const navigationQuestionsPanel = inPage<typeof NavigationQuestionsPanel>(
  "tests/in_page/navigation_questions_panel.js",
);
const revealing = inPage<typeof Revealing>("tests/in_page/revealing.js");

interface QuestionsWindow extends Window {
  heldHeading?: Element | null;
  focusAtFirstFrame?: string;
  __lfLeaf?: string[];
  __lfSpoken?: string[];
  lfWatchPlatform?: {
    frame: (callback: FrameRequestCallback) => number;
    later: (callback: () => void) => number;
  };
}

const QUEUE_PAGE = leafPage(
  "What waits on you",
  '<h1 id="h">Release</h1><p id="cadence">We publish a build every week.</p>' +
    '<lf-group id="channel-ask" label="Which channel first?"><h2 id="channel-ask-h">Which channel first?</h2>' +
    '<lf-options id="channel"><lf-option id="beta">Beta first</lf-option><lf-option id="both">Both at once</lf-option></lf-options></lf-group>' +
    '<p id="notes">Release notes come from merged titles.</p>',
);

const MOVED_SECTIONS = [
  '<section id="sec-a"><h2>Alpha</h2><p id="p1">Alpha words.</p></section>',
  '<section id="sec-b"><h2>Beta</h2><p id="p2">Beta words.</p></section>',
  '<section id="sec-c"><h2>Gamma</h2><p id="p3">Gamma words.</p></section>',
] as const;

const MOVED_PASSAGE = "<p>The first paragraph has words.</p>";
const FILLER = Array.from(
  { length: 14 },
  (_, i) =>
    `<p>Step ${i} of the release, written out long enough to wrap onto a second line at a desktop width.</p>`,
).join("");

const UNDER_PANEL_PAGE = leafPage(
  "Stops under the panel",
  `<h1 id="h">Release</h1>${FILLER}` +
    '<lf-group id="mid-ask" label="Which channel first?"><h2 id="mid-ask-h">Which channel first?</h2>' +
    '<lf-options id="channel"><lf-option id="beta">Beta first</lf-option><lf-option id="both">Both at once</lf-option></lf-options></lf-group>' +
    FILLER +
    '<lf-group id="foot-ask" label="Ship notes with it?"><h2 id="foot-ask-h">Ship notes with it?</h2>' +
    '<lf-options id="notes"><lf-option id="yes">Yes</lf-option><lf-option id="no">No</lf-option></lf-options></lf-group>' +
    '<p id="tail">The notes go out with the build.</p>',
);

const BOUNDED_FOOT_PAGE = leafPage(
  "A choice in a scrollable block",
  `<h1 id="h">Release</h1>${FILLER}${FILLER}<section id="bounded" data-scrollable="start" style="height: 220px">` +
    Array.from(
      { length: 12 },
      (_, i) => `<p>Log line ${i} of the scrollable block.</p>`,
    ).join("") +
    '<lf-group id="bound-ask" label="Ship notes with it?"><h2 id="bound-ask-h">Ship notes with it?</h2>' +
    '<lf-options id="bound"><lf-option id="yes">Yes</lf-option><lf-option id="no">No</lf-option></lf-options></lf-group></section><p id="end">The end.</p>',
);

const NO_FOOT_PAGE = UNDER_PANEL_PAGE.replace(
  /<p id="tail">.*?<\/p>/,
  "<style>body, main { padding-bottom: 0; margin-bottom: 0 }</style>",
);

const ONE_DECISION_PAGE = leafPage(
  "One decision",
  '<h1>One decision</h1><lf-group id="only-decision" label="Pick one"><h2 id="only-decision-h">Pick one</h2>' +
    '<lf-options id="only"><lf-option id="first">First</lf-option><lf-option id="second">Second</lf-option></lf-options></lf-group>',
);
const NO_DECISIONS_PAGE = leafPage("No decisions", "<h1>No decisions remain</h1>");

const LEAF_MOTIONS: Readonly<Record<string, string>> = {
  "rotate(-6.2deg)": "notice",
  "rotate(2.8deg)": "walk",
  "rotate(-10deg) scale(1.08)": "questions-empty",
};

const askedThread = (
  id: string,
  text: string,
  question: string,
  anchor?: Readonly<Record<string, unknown>>,
) => [
  userComment(text, anchor, { id }),
  {
    id: `${id}-q`,
    kind: "reply" as const,
    author: "agent" as const,
    agent: "Agent",
    parent: id,
    responds: id,
    revision: 1,
    text: question,
    question: true,
  },
];

const fieldPress = (page: Page) => page.locator(".lf-fp-field .lf-compose-press");
const expectQuestions = (page: Page, count: number) =>
  expect(page.locator(".lf-fp-badge")).toHaveText(count ? String(count) : "");
const expectWhole = async (loc: Locator) =>
  expect(await navigationQuestionsPanel.call("seenShare", loc)).toBeGreaterThan(0.99);

async function openQuestionsByKeys(page: Page): Promise<void> {
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+q");
  await panelSettled(page, true, "work-list");
}

// Pause the page's timers before the event's reading applies, so the cleared pulse it
// starts stands until the test runs the clock on.
async function pauseAfterEvent(page: Page, act: () => Promise<void>): Promise<void> {
  await holdRoutes(page, "**/api/event", async (held) => {
    await act();
    await held;
    await rendered(page);
    await page.clock.pauseAt(new Date(Date.now() + 1_000));
  });
  // A reading that arrives while a frame is owed applies from a zero-delay timer queued
  // once that frame paints (base/rendering.ts, `afterOwedFrame`), which the paused clock
  // holds. Let each native frame paint, then run the timers due now, until the round trip
  // ends; the pulse's timers wait longer and stay held.
  const deadline = Date.now() + SERVED_TIMEOUT_MS;
  while (!(await readTraffic(page)).heardBack) {
    if (Date.now() > deadline)
      throw new Error("the page never applied the event's reading");
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          const native = (window as QuestionsWindow).lfWatchPlatform!;
          native.frame(() => native.later(done));
        }),
    );
    await page.clock.runFor(0);
  }
}

test("q keeps its position at a chrome stop without a page target", async ({
  page,
  serve,
}) => {
  const id = "d0000001";
  await openPage(
    page,
    (
      await serve(
        leafPage(
          "Chrome Questions stops",
          "<h1>Release</h1><p>Review the release.</p>",
        ),
        {
          events: askedThread(id, "Ready?", "Which channel?"),
        },
      )
    ).url,
  );
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await page.keyboard.press("q");
  await rendered(page);
  expect(
    await page.evaluate(
      (cid: string) =>
        (document.activeElement?.closest("[data-lf-thread]") as HTMLElement | null)
          ?.dataset["lfThread"] === cid,
      id,
    ),
  ).toBe(true);
  expect(await walkPosition(page)).toBe("Question 1 of 1");
});

test("q walks questions in the order a live revision moved them to", async ({
  page,
  serve,
}) => {
  const [alpha, beta, gamma] = MOVED_SECTIONS;
  const head = '<h1 id="top">Plan</h1>';
  const questions: Record<string, string> = {};
  const events = (["p1", "p2", "p3"] as const).flatMap((passage, idx) => {
    const askedId = `d100000${idx}`;
    questions[passage] =
      `.lf-page-thread[data-lf-thread="${askedId}"] .lf-msg[data-lf-event="${askedId}-q"]`;
    return askedThread(askedId, `About ${passage}?`, `Which ${passage}?`, {
      element: passage,
    });
  });
  const served = await serve(leafPage("Moved questions", head + alpha + beta + gamma), {
    events,
  });
  await openPage(page, served.baseUrl);
  await page.locator("#top").click();
  await page.keyboard.press("q");
  await expect(page.locator(questions["p1"]!)).toBeFocused();

  await saveSource(
    served,
    page,
    leafPage("Moved questions", head + alpha + gamma + beta),
  );
  await page.waitForFunction(() =>
    Boolean(
      document
        .getElementById("sec-c")!
        .compareDocumentPosition(document.getElementById("sec-b")!) & 4,
    ),
  );
  await page.locator("#top").click();
  for (const passage of ["p1", "p3", "p2"] as const) {
    await page.keyboard.press("q");
    await expect(page.locator(questions[passage]!)).toBeFocused();
  }
});

test("a discussed paragraph moved to another section moves its conversation", async ({
  page,
  serve,
}) => {
  const alpha = (inner: string) =>
    `<section id="sec-a"><h2 id="h-a">Alpha</h2>${inner}</section>`;
  const beta = (inner: string) =>
    `<section id="sec-b"><h2 id="h-b">Beta</h2>${inner}<p>Beta stands here.</p></section>`;
  const served = await serve(
    leafPage("Moved passage", alpha(MOVED_PASSAGE) + beta("")),
    {
      events: [userComment("Why these words?", { quote: "first paragraph has words" })],
    },
  );
  await openPage(page, served.baseUrl);
  const headings = ["h-a", "h-b"];
  await navigationQuestionsPanel.waitFor("conversationsAre", page, [headings, [1, 0]]);

  await saveSource(
    served,
    page,
    leafPage("Moved passage", alpha("") + beta(MOVED_PASSAGE)),
  );
  await page.waitForFunction(() =>
    document.getElementById("sec-b")!.textContent!.includes("first paragraph"),
  );
  await navigationQuestionsPanel.waitFor("conversationsAre", page, [headings, [0, 1]]);

  await page.evaluate(() => {
    const moved = [...document.querySelectorAll("#sec-b p")].find((p) =>
      p.textContent?.includes("first paragraph"),
    )!;
    document.getElementById("sec-a")!.append(moved);
  });
  await navigationQuestionsPanel.waitFor("conversationsAre", page, [headings, [1, 0]]);
});

test("a heading reworded by a live revision renames its section everywhere it is named", async ({
  page,
  serve,
}) => {
  const section = (h: string) =>
    `<section id="sec-a"><h2 id="h-a">${h}</h2><p>The first paragraph has words.</p></section>` +
    '<section id="sec-b"><h2 id="h-b">Beta</h2><p>Beta stands here.</p></section>';
  const served = await serve(
    leafPage("Renamed", `<lf-toc id="toc"></lf-toc>${section("Alpha")}`),
    {
      events: [userComment("Why these words?", { quote: "first paragraph has words" })],
    },
  );
  await openPage(page, served.baseUrl);
  const contents = page.locator("#toc a");
  await navigationQuestionsPanel.waitFor("partIs", page, ["#sec-a p", "Alpha"]);
  await expect(contents).toHaveText(["Top", "Alpha", "Beta"]);
  await page.evaluate(() => {
    (window as QuestionsWindow).heldHeading = document.getElementById("h-a");
  });

  await saveSource(
    served,
    page,
    leafPage("Renamed", `<lf-toc id="toc"></lf-toc>${section("Alpha twice")}`),
  );
  await navigationQuestionsPanel.waitFor("partIs", page, ["#sec-a p", "Alpha twice"]);
  await expect(contents).toHaveText(["Top", "Alpha twice", "Beta"]);
  expect(
    await page.evaluate(
      () => (window as QuestionsWindow).heldHeading === document.getElementById("h-a"),
    ),
  ).toBe(true);
});

test("q walks what waits on you and Questions counts it", async ({ page, serve }) => {
  const [askedId, owedId] = ["d3000001", "d3000003"];
  await openPage(
    page,
    (
      await serve(QUEUE_PAGE, {
        events: [
          ...askedThread(askedId, "Weekly?", "Weekly or daily?", {
            element: "cadence",
          }),
          userComment("Tighten this.", { element: "notes" }, { id: owedId }),
        ],
      })
    ).url,
  );
  await expectQuestions(page, 2);

  const thread = page.locator(`.lf-page-thread[data-lf-thread="${askedId}"]`);
  const message = thread.locator(`.lf-msg[data-lf-event="${askedId}-q"]`);
  for (const [key, pos, target] of [
    ["q", "Question 1 of 2", message],
    ["q", "Question 2 of 2", page.locator("#channel-ask")],
    ["q", "Question 1 of 2", message],
    ["Shift+q", "Question 2 of 2", page.locator("#channel-ask")],
    ["Shift+q", "Question 1 of 2", message],
  ] as const) {
    await page.keyboard.press(key);
    await expectWalkPosition(page, pos);
    await expect(target).toBeFocused();
  }

  await page.keyboard.press("Enter");
  await writeField(thread.locator("leaf-text"), "Weekly.");
  await holdRoutes(page, "**/api/event", async (held) => {
    await page.keyboard.press("ControlOrMeta+Enter");
    await held;
    await expectQuestions(page, 2);
  });
  await roundTrip(page);
  await expectQuestions(page, 1);
  await page.locator("#h").click();
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 1");
  await page.locator("#h").click();
  await page.keyboard.press("t");
  await expectWalkPosition(page, "Thread 1 of 2");

  await page.keyboard.press("t");
  await expectWalkPosition(page, "Thread 2 of 2");
  const notes = page.locator(`.lf-page-thread[data-lf-thread="${owedId}"]`);
  await expect(notes).toBeFocused();
  await page.keyboard.press("Enter");
  await writeField(notes.locator("leaf-text"), "And the second line.");
  await holdRoutes(page, "**/api/event", async (held) => {
    await page.keyboard.press("ControlOrMeta+Enter");
    await held;
    await expectQuestions(page, 1);
  });
  await roundTrip(page);
  await expectQuestions(page, 1);
});

const CUES = leafPage(
  "Cues",
  '<h1 id="h">Cues</h1><p id="one">Cue 10 runs long.</p><p id="two">Cue 30 has a typo.</p>' +
    '<p id="three">Cue 50 is late.</p><p id="four">Cue 70 overlaps.</p>' +
    '<lf-group id="file-ask" label="Which file?"><h2 id="file-ask-h">Which file?</h2>' +
    '<lf-options id="file"><lf-option id="srt">Plain</lf-option><lf-option id="ass">Styled</lf-option></lf-options></lf-group>',
);
const [CUE_ONE, CUE_TWO] = ["d4000001", "d4000005"];
const typedFast = async (page: Page, ...keys: readonly string[]) => {
  for (const key of keys) {
    if (key.length > 1 && key !== "Enter") await page.keyboard.type(key, { delay: 30 });
    else await page.keyboard.press(key);
    await page.waitForTimeout(30);
  }
};

const IN_OPTIONS = ["d4000011", "d4000021", "d4000031"] as const;
const optionsThread = (id: string, at: number) => [
  userComment("Look here.", { element: ["two", "three", "four"][at] }, { id }),
  {
    id: `${id}-q`,
    kind: "reply" as const,
    author: "agent" as const,
    agent: "Agent",
    parent: id,
    responds: id,
    revision: 1,
    text:
      `Which fix?\n\n<lf-options id="fix-${id}"><lf-option id="cut-${id}">Cut it</lf-option>` +
      `<lf-option id="split-${id}">Split it</lf-option></lf-options>`,
  },
];

// With options, one thread is put away with an answer and the next with none.
for (const [next, threads, keys, expected] of [
  [
    "in words",
    [CUE_ONE, CUE_TWO].map((id, at) =>
      askedThread(id, "Look here.", "Fix this cue?", { element: at ? "two" : "one" }),
    ),
    ["c", "second answer", "Enter", "r"],
    [
      ["reply", CUE_TWO],
      ["resolve", CUE_TWO],
    ],
  ],
  [
    "with options",
    [
      askedThread(CUE_ONE, "Look here.", "Fix this cue?", { element: "one" }),
      ...IN_OPTIONS.map(optionsThread),
    ],
    ["r", "1", "q", "2"],
    [
      ["resolve", IN_OPTIONS[0]],
      ["action", `cut-${IN_OPTIONS[1]}`],
      ["action", `split-${IN_OPTIONS[2]}`],
    ],
  ],
] as const)
  test(`r in the question walk goes on to the next question at once (${next})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(CUES, { events: threads.flat() });
    await openPage(page, served.url);
    await expectQuestions(page, threads.length + 1);
    await page.keyboard.press("q");
    await expectWalkPosition(page, `Question 1 of ${threads.length + 1}`);

    const held = await holdMatching(page, () => true);
    await typedFast(page, "c", "first answer", "Enter", "r", ...keys);
    expect(held.pending).toBeGreaterThan(0);
    await held.release();
    await roundTrip(page);
    const said = (await served.readEvents()).filter(
      ({ author, kind }) =>
        author === "user" && ["reply", "resolve", "action"].includes(kind),
    );
    expect(
      said.map((event) => [
        event.kind,
        event["parent"] ??
          event["thread"] ??
          (event["detail"] as { value: readonly string[] }).value[0],
      ]),
    ).toEqual([["reply", CUE_ONE], ["resolve", CUE_ONE], ...expected]);
  });

test("Resolve goes on in the question walk from a card's Show, and by its tick once answered", async ({
  page,
  serve,
}) => {
  const words = [CUE_ONE, CUE_TWO].map((id, at) =>
    askedThread(id, "Look here.", "Fix this cue?", { element: at ? "two" : "one" }),
  );
  const served = await serve(CUES, {
    events: [...words, ...IN_OPTIONS.map(optionsThread)].flat(),
  });
  await openPage(page, served.url);
  const strip = page.locator(".lf-fp-field .lf-stops");
  await expectQuestions(page, 6);
  await openQuestions(page);
  const cue = page
    .locator(`${panelView("work-list")} .lf-fp-work-item`, { hasText: "Look here." })
    .first();
  await openLine(cue);
  await cue.locator(".lf-fp-show").click();
  await expect(strip).toHaveAttribute("aria-label", /^Question \d of 6$/);
  await sending(page, "the resolve", () => page.keyboard.press("r"));
  await expect(strip).toHaveAttribute("aria-label", /^Question \d of 5$/);

  // Answered by its digit, the question stays where the user reads it. Its tick, in the
  // thread but outside the question, then goes on as `r` there does.
  const drawn = page.locator(".lf-margin-preview .lf-page-thread");
  for (let step = 0; step < 5; step++) {
    if (await drawn.locator("lf-options").count()) break;
    await page.keyboard.press("q");
  }
  const answered = await drawn.getAttribute("data-lf-thread");
  await sending(page, "the answer", () => page.keyboard.press("1"));
  await expectWalkPosition(page, "4 questions");
  await sending(page, "the tick", () => drawn.locator(".lf-resolve").click());
  await expect(strip).toHaveAttribute("aria-label", /^Question \d of 4$/);
  await expect(drawn).not.toHaveAttribute("data-lf-thread", answered!);
});

test("q stops again at a thread whose resolve is undone before the log has it", async ({
  page,
  serve,
}) => {
  const served = await serve(CUES, {
    events: [CUE_ONE, CUE_TWO].flatMap((id, at) =>
      askedThread(id, "Look here.", "Fix this cue?", { element: at ? "two" : "one" }),
    ),
  });
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 3");
  const held = await holdMatching(page, () => true);
  await page.keyboard.press("r");
  await expectWalkPosition(page, "Question 1 of 2");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 2 of 3");
  await held.release();
  await roundTrip(page);
});

test("q still reaches an answer that failed in a thread resolved before it", async ({
  page,
  serve,
}) => {
  const served = await serve(CUES, {
    events: [
      userComment("Tighten this.", { element: "one" }, { id: CUE_ONE }),
      { id: "d4000009", kind: "resolve", author: "user", thread: CUE_ONE, revision: 1 },
      {
        id: "d4000010",
        kind: "reply",
        author: "agent",
        agent: "Agent",
        parent: CUE_ONE,
        responds: CUE_ONE,
        revision: 1,
        failure: "turn_failed",
        text: "The turn ended without an answer.",
      },
    ],
  });
  await openPage(page, served.url);
  await expectQuestions(page, 2);
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 2");
});

test("the field's end offers a walk's press while it would move the user", async ({
  page,
  serve,
}) => {
  const askedId = "d4000001";
  await openPage(
    page,
    (
      await serve(QUEUE_PAGE, {
        events: askedThread(askedId, "Weekly?", "Weekly or daily?", {
          element: "cadence",
        }),
      })
    ).url,
  );
  await expectQuestions(page, 2);
  const press = fieldPress(page);
  const expectPress = async (word: string, key: string) => {
    await expect(press.locator(".lf-compose-press-word")).toHaveText(word);
    await expect(press.locator("kbd")).toHaveText(key);
  };
  await expectPress("Next question", "q");
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 2");

  await page.keyboard.press("w");
  await expectPress("Close", "esc");
  await page.keyboard.press("Escape");
  await expectPress("Next question", "q");

  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 2");
  await page.keyboard.press("Enter");
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${askedId}"]`);
  const box = thread.locator("leaf-text");
  await writeField(box, "Weekly.");
  await sending(page, "the reply", () => page.keyboard.press("ControlOrMeta+Enter"));
  await expectQuestions(page, 1);
  await expect(thread).toBeFocused();
  await expectPress("Next question", "q");

  // In a text box `q` types, so the press stands without it.
  await page.keyboard.press("c");
  await expect(box).toBeFocused();
  await expect(press).toHaveText("Next question");
  await page.keyboard.press("Escape");
  await expect(thread).toBeFocused();
  await expectPress("Next question", "q");
  await press.click();
  await expect(page.locator("#channel-ask")).toBeFocused();
  await page.mouse.move(0, 0);
  // The walk rings the question it lands on, which `c` comments on.
  await expectPress("Comment on group…", "c");

  await sending(page, "the pick", () => page.locator("#beta").click());
  await expectQuestions(page, 0);
  await roundTrip(page);
  await page.locator("h1").click();
  await expect(press).toHaveCount(0);
});

test(
  "a finger sees Next question whole and hits it above or below its middle",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    test.skip(browserName === "firefox", "iPhone viewport uses mobile touch emulation");
    const { url } = await serve(QUEUE_PAGE);
    for (const from of [-20, 20]) {
      const page = await openPage(await browser.newPage(devices["iPhone 15"]), url);
      const press = fieldPress(page);
      await expect(press).toBeVisible();
      await expectWhole(press);
      const box = (await press.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2 + from);
      await expect(page.locator("#channel-ask")).toBeFocused();
      await page.close();
    }
  },
);

test("a finger's tap that gets no click leaves the bar to offer what comes next", async ({
  page,
  serve,
}) => {
  const served = await serve(
    QUEUE_PAGE.replace('id="channel"', 'id="channel" settled'),
  );
  await openPage(page, served.baseUrl);
  await expect(fieldPress(page)).toHaveCount(0);
  await page.locator("#cadence").evaluate((el) => {
    const finger = { bubbles: true, composed: true, isPrimary: true, pointerId: 7 };
    for (const type of ["pointerdown", "pointerup"])
      el.dispatchEvent(new PointerEvent(type, { ...finger, pointerType: "touch" }));
  });
  await waitForRevision(page, await reviseSource(served, QUEUE_PAGE));
  await expect(fieldPress(page).locator(".lf-compose-press-word")).toHaveText(
    "Next question",
  );
});

test(
  "a press that goes to a thread's question puts the caret in its card's reply, and frames it in a phone's panel",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    test.skip(browserName === "firefox", "iPhone viewport uses mobile touch emulation");
    const asked = "d4000003";
    const { url } = await serve(QUEUE_PAGE, {
      events: askedThread(asked, "Weekly?", "Weekly or daily?", { element: "cadence" }),
    });
    const desktop = await openPage(await browser.newPage(), url);
    await fieldPress(desktop).click();
    const card = desktop.locator(".lf-margin-preview");
    const reply = card.locator("leaf-text");
    await expect(reply).toBeFocused();
    await expect(card.locator(`.lf-msg[data-lf-event="${asked}-q"]`)).toBeInViewport();
    await desktop.keyboard.type("Yes, really weekly");
    await expect(reply).toHaveJSProperty("value", "Yes, really weekly");
    await desktop.close();

    const skimming = await openPage(await browser.newPage(), url);
    await fieldPress(skimming).click();
    await expect(skimming.locator(".lf-margin-preview leaf-text")).toBeFocused();
    await fieldPress(skimming).click();
    await expect(skimming.locator("#channel-ask")).toBeFocused();
    await skimming.close();

    const phone = await openPage(await browser.newPage(devices["iPhone 15"]), url);
    await fieldPress(phone).click();
    await expect(
      phone.locator(`.lf-fp-view .lf-msg[data-lf-event="${asked}-q"]:focus-visible`),
    ).toBeVisible();
    await phone.close();
  },
);

for (const count of [12, 20])
  test(
    `a phone's bar says the agent's status whole beside ${count} questions`,
    { tag: "@webkit" },
    async ({ browser, browserName, serve }) => {
      test.skip(
        browserName === "firefox",
        "iPhone viewport uses mobile touch emulation",
      );
      const asks = Array.from(
        { length: count },
        (_, n) =>
          `<lf-group id="gap-${n}"><h2>Who covers gap ${n}?</h2><lf-options id="who-${n}">` +
          `<lf-option id="mei-${n}">Mei</lf-option><lf-option id="dean-${n}">Dean</lf-option></lf-options></lf-group>`,
      ).join("");
      const { url } = await serve(leafPage("Rota", `<h1>Rota</h1>${asks}`));
      const page = await openPage(
        await browser.newPage(devices["iPhone 15 Pro Max"]),
        url,
      );
      await fieldPress(page).tap();
      const field = page.locator(".lf-floating-panel .lf-fp-field");
      await expect(field.locator(".lf-stops")).toHaveAttribute(
        "aria-label",
        `Question 1 of ${count}`,
      );
      await expect
        .poll(() =>
          field
            .locator(".lf-compose-placeholder-words")
            .evaluate((words) => words.scrollWidth - words.clientWidth),
        )
        .toBe(0);
      await page.close();
    },
  );

test("travel puts away a panel view standing over where it lands", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (
      await serve(UNDER_PANEL_PAGE, {
        events: askedThread(
          "d5000001",
          "Ready?",
          "Which way should the rollout go first?",
        ),
      })
    ).url,
  );
  await resized(page, 1280, 900);
  await page.evaluate(() => getSelection()?.removeAllRanges());
  const landsWhole = async (selector: string) => {
    await expect(page.locator(selector)).toBeFocused();
    await scrollSettled(page);
    await expectWhole(page.locator(selector));
  };

  for (const at of [1, 2, 3]) {
    await page.keyboard.press("q");
    await expectWalkPosition(page, `Question ${at} of 3`);
  }
  await panelSettled(page, true, "thread");

  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 3");
  await landsWhole("#mid-ask");
  await expect(page.locator(panelView("thread"))).toHaveCount(1);
  await expect(page.locator(".lf-fp-field .lf-stops")).toHaveAttribute(
    "aria-label",
    "Question 1 of 3",
  );

  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 2 of 3");
  await panelSettled(page, false);
  await landsWhole("#foot-ask");
});

test("travel reads the landing through every region it scrolls", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (
      await serve(BOUNDED_FOOT_PAGE, {
        events: askedThread(
          "d6000001",
          "Ready?",
          "Which way should the rollout go first?",
        ),
      })
    ).url,
  );
  await resized(page, 1280, 900);
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 2");
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 2 of 2");
  await panelSettled(page, true, "thread");
  await page.evaluate(() =>
    document.scrollingElement!.scrollTo({ top: 0, behavior: "instant" }),
  );
  await scrollSettled(page);
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 2");
  await expect(page.locator("#bound-ask")).toBeFocused();
  await panelSettled(page, false);
  await scrollSettled(page);
  await expectWhole(page.locator("#bound-ask"));
});

test("Questions gives way over an item it lists where it would hide it", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (
      await serve(UNDER_PANEL_PAGE, {
        events: [
          userComment("Note on tail.", { element: "tail", quote: "The notes go out" }),
        ],
      })
    ).url,
  );
  await resized(page, 1280, 900);
  await page.locator("#h").click();
  await openQuestionsByKeys(page);
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 2 of 2");
  await expect(page.locator("#foot-ask")).toBeFocused();
  await panelSettled(page, false);
  await scrollSettled(page);
  await expectWhole(page.locator("#foot-ask"));
  await openQuestionsByKeys(page);
  await page.keyboard.press("t");
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  await panelSettled(page, false);
  await scrollSettled(page);
  await expectWhole(page.locator("#tail"));
});

for (const [others, stays] of [
  [1, true],
  [14, false],
] as const)
  test(
    `q from Questions shows a thread's question once and whole (${others} beside it)`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const asks = Array.from(
        { length: others },
        (_, n) =>
          `<lf-group id="ask-${n}" label="Question ${n}"><lf-options id="pick-${n}"><lf-option id="yes-${n}">Yes</lf-option></lf-options></lf-group>`,
      ).join("");
      const option = (id: string) =>
        `<lf-option id="${id}"><strong>${id}</strong> ${"Reads the whole log before it starts. ".repeat(3)}</lf-option>`;
      const served = await serve(
        leafPage(
          "Wide review",
          `<h1>Wide review</h1><p id="wide">The cache grew past its budget.</p>${asks}`,
          { head: "<style>main { max-width: none }</style>", layout: null },
        ),
        {
          events: [
            userComment("Which cache?", { element: "wide" }, { id: "d7000001" }),
            {
              kind: "thread_title",
              author: "agent",
              agent: "Claude",
              session: "s",
              thread: "d7000001",
              title: "Cache to keep",
            },
            {
              kind: "reply",
              author: "agent",
              agent: "Claude",
              revision: 1,
              parent: "d7000001",
              responds: "d7000001",
              text: `I measured both caches this morning. Which should stay?\n\n<lf-options id="cache">${option("disk")}${option("memory")}</lf-options>`,
            },
          ],
        },
      );
      await openPage(page, served.url);
      await resized(page, 1440, 700);
      const view = await openQuestions(page);
      const line = view.locator('.lf-fp-work-item[data-lf-key="widget:cache"]');
      await expect(line.locator(".lf-fp-work-name")).toHaveText("Cache to keep");
      await expect(line.locator("#cache")).toBeVisible();

      await page.keyboard.press("q");
      await expectWalkPosition(page, `Question 1 of ${others + 1}`);
      await panelSettled(page, stays, stays ? "work-list" : undefined);
      await scrollSettled(page);
      const question = page.locator("#cache:visible");
      await expect(question).toHaveCount(1);
      await expect(question).toBeFocused();
      await expect(question).toBeInViewport({ ratio: 1 });
    },
  );

for (const [label, html, walked, phone] of [
  ["computer", UNDER_PANEL_PAGE, false, false],
  ["phone", NO_FOOT_PAGE, true, true],
] as const) {
  test(
    `words typed from Questions are never under its list (${label})`,
    phone ? { tag: "@webkit" } : {},
    async ({ browser, browserName, serve }) => {
      if (phone)
        test.skip(
          browserName === "firefox",
          "iPhone viewport uses mobile touch emulation",
        );
      const served = await serve(html);
      const page = await openPage(
        await browser.newPage(
          phone ? devices["iPhone 15"] : { viewport: { width: 1280, height: 900 } },
        ),
        served.url,
      );
      await openQuestions(page);
      await panelSettled(page, true, "work-list");
      const items = page.locator(".lf-fp-work-item");
      if (walked) {
        const total = await items.count();
        for (let at = 0; at < total; at += 1) {
          await page.keyboard.press("q");
          await expectWalkPosition(page, `Question ${at + 1} of ${total}`);
        }
        await scrollSettled(page);
      } else {
        await items.last().locator(".lf-fp-work-line").press("Enter");
        await expect(page.locator("#foot-ask")).toBeFocused();
      }
      // The last question's third answer is its field for other words.
      await page.keyboard.press("3");
      const field = page.locator("#notes leaf-text");
      await expect(field).toBeFocused();
      await page.keyboard.type("Ask again");
      await panelSettled(page, false);
      await scrollSettled(page);
      if (html === NO_FOOT_PAGE) {
        await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
      } else {
        await expectWhole(field);
      }
    },
  );
}

test("o presses the Leaf and arrows turn the tabbed view's tabs", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(QUEUE_PAGE)).url);
  const shown = page.locator(".lf-fp-view");
  const tab = page.locator('.lf-fp-tab[aria-pressed="true"]');
  await expect(page.locator(".lf-fp-icon")).toHaveAttribute("aria-keyshortcuts", "o");
  await page.locator("#h").click();
  await page.keyboard.press("o");
  await expect(tab).toContainText("Threads");
  for (const [name, route] of [
    ["Menu", "menu"],
    ["Questions", "work-list"],
    ["Tasks", "work-list"],
    ["Threads", "threads"],
    ["Menu", "menu"],
    ["Questions", "work-list"],
  ] as const) {
    await page.keyboard.press("ArrowRight");
    await expect(tab).toContainText(name);
    await expect(shown).toHaveAttribute("data-lf-route", route);
    await expect(page.locator(`${PANEL} .lf-fp-tab:focus`)).toHaveCount(0);
  }
  await page.keyboard.press("ArrowLeft");
  await expect(tab).toContainText("Menu");
  await expect(page.getByRole("combobox", { name: "Search menu" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tab).toContainText("Questions");
  await page.keyboard.press("o");
  await expect(shown).toHaveCount(0);
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => document.activeElement?.closest("main") !== null);

  await page.keyboard.press("o");
  await page.locator(".lf-fp-tab", { hasText: "Menu" }).click();
  await expect(tab).toContainText("Menu");
  await page.keyboard.press("Tab");
  await expect(page.locator(".lf-fp-tab", { hasText: "Questions" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tab).toContainText("Tasks");
  await expect(tab).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(tab).toContainText("Menu");
  await expect(tab).toBeFocused();

  await page.mouse.move(2, 2);
  await page.locator(".lf-fp-tab", { hasText: "Tasks" }).hover();
  await expect(page.locator(`${PREVIEW} .lf-preview-keys kbd`)).toHaveText(["g", "A"]);
  await expect(page.locator(`${PREVIEW} .lf-preview-word`)).toHaveText("Tasks");
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+a");
  await expect(tab).toContainText("Tasks");
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+a");
  await expect(shown).toHaveCount(0);
});

test("a tally counts its region's questions and walks them", async ({
  page,
  serve,
}) => {
  const item = (k: string, label: string) =>
    `<lf-tab id="t-${k}" label="${label}"><lf-group id="${k}-decision" label="Pick the ${k}">` +
    `<h2 id="${k}-decision-h">Pick the ${k}</h2><lf-options id="${k}"><lf-option id="${k}-a">Alpha</lf-option><lf-option id="${k}-b">Beta</lf-option></lf-options></lf-group></lf-tab>`;

  const served = await serve(
    leafPage(
      "A tallied queue",
      '<header><h1>Queue</h1><p><lf-tally id="left" for="queue" next></lf-tally></p></header>' +
        '<lf-group id="outside-decision" label="Outside"><h2 id="outside-decision-h">Outside</h2><lf-options id="outside"><lf-option id="outside-a">Out</lf-option></lf-options></lf-group>' +
        `<lf-tabs id="queue" list="side">${item("first", "First")}${item("second", "Second")}</lf-tabs>`,
    ),
  );
  await openPage(page, served.url);
  const count = page.locator("#left .lf-tally-count");
  const button = page.locator("#left").getByRole("button", { name: "Next question" });
  const [first, second] = [
    page.locator("#first-decision"),
    page.locator("#second-decision"),
  ];
  await expect(count).toHaveText("2 left to answer");
  const [userColor, agentColor, settledColor] = await Promise.all([
    tokenColor(page, "--lf-ok-ink"),
    tokenColor(page, "--lf-accent"),
    tokenColor(page, "--lf-ink"),
  ]);
  await expect(count).toHaveCSS("color", userColor);

  await page.getByRole("tab", { name: "Second", exact: true }).click();
  await page.keyboard.press("Shift+q");
  await expect(second).toBeFocused();
  await page.getByRole("tab", { name: "Second", exact: true }).click();
  await page.keyboard.press("q");
  await expect(second).toBeFocused();
  await sending(page, "digit answer", () => page.keyboard.press("1"));
  await roundTrip(page);
  await expect(count).toHaveText("1 left to answer");
  const answer = (await served.readEvents())
    .slice()
    .reverse()
    .find((e) => e.kind === "action")!;
  expect(answer["widget"]).toBe("second");

  await button.click();
  await expect(first).toBeFocused();
  await sending(page, "undo after Next", () => page.keyboard.press("ControlOrMeta+z"));
  await roundTrip(page);
  await expect(page.locator("#second")).toBeFocused();
  await expect(count).toHaveText("2 left to answer");
  expect((await served.readEvents()).at(-1)!["undoes"]).toBe(answer["id"]);
  await page.getByRole("tab", { name: "First", exact: true }).click();

  const backToTally = async () => {
    for (let i = 0; i < 30; i += 1) {
      if (
        await button.evaluate(
          (el) => el === (el.getRootNode() as Document | ShadowRoot).activeElement,
        )
      )
        return;
      await page.keyboard.press("Shift+Tab");
    }
    throw new Error("Shift+Tab never reached Next question");
  };

  await button.click();
  await expect(first).toBeFocused();
  await expectWalkPosition(page, "Question 1 of 2 here");
  await button.click();
  await expect(second).toBeFocused();
  await expectWalkPosition(page, "Question 2 of 2 here");
  await backToTally();
  await page.keyboard.press("Enter");
  await expect(first).toBeFocused();
  await backToTally();
  await page.keyboard.press("Enter");
  await expect(second).toBeFocused();

  await sending(page, "second answer", () =>
    page.locator("#second-decision .lf-pick").first().click(),
  );
  await roundTrip(page);
  await expect(count).toHaveText("1 left to answer");
  await button.click();
  await expect(first).toBeFocused();
  await sending(page, "first answer", () =>
    page.locator("#first-decision .lf-pick").first().click(),
  );
  await roundTrip(page);
  await expect(count).toHaveText("All 2 answered");
  await expect(count).toHaveCSS("color", settledColor);
  await expect(button).toHaveCount(0);

  await sending(page, "undo first answer", () =>
    page.keyboard.press("ControlOrMeta+z"),
  );
  await roundTrip(page);
  await expect(count).toHaveText("1 left to answer");
  await expect(count).toHaveCSS("color", userColor);
  await expect(button).toBeEnabled();

  await served.appendEvent(userComment("Why Alpha?", { element: "first-decision" }));
  await expect(count).toHaveText("1 waiting on Claude");
  await expect(count).toHaveCSS("color", agentColor);
  await expect(page.getByRole("tab", { name: "First" })).toHaveAccessibleDescription(
    "Waiting on Claude",
  );
  await expect(button).toHaveCount(0);
});

/** A mouse press leaves no question focused, so each press goes on from the last
 *  question the walk reached. */
test("repeated presses of a tally's Next question move on one each", async ({
  page,
  serve,
}) => {
  const keys = ["first", "second", "third"];
  const groups = keys.map(
    (key) =>
      `<lf-group id="${key}-decision" label="Pick the ${key}">` +
      `<h2 id="${key}-decision-h">Pick the ${key}</h2>` +
      `<lf-options id="${key}"><lf-option id="${key}-a">Alpha</lf-option></lf-options></lf-group>`,
  );
  const served = await serve(
    leafPage(
      "A tallied queue",
      '<header><h1>Queue</h1><p><lf-tally id="left" for="queue" next></lf-tally></p></header>' +
        `<section id="queue">${groups.join("")}</section>`,
    ),
  );
  await openPage(page, served.url);
  const button = page.locator("#left").getByRole("button", { name: "Next question" });
  const box = (await button.boundingBox())!;
  const middle = [box.x + box.width / 2, box.y + box.height / 2] as const;
  for (let turn = 0; turn < 5; turn += 1) {
    await page.mouse.click(...middle);
    await expect(page.locator(`#${keys[turn % 3]}-decision`)).toBeFocused();
    await expectWalkPosition(page, `Question ${(turn % 3) + 1} of 3`);
  }
  // Two presses with nothing between them are two questions.
  await page.mouse.click(...middle, { clickCount: 2 });
  await expect(page.locator("#first-decision")).toBeFocused();
});

/** Five questions under a tally that stays in view, `apart` in height each. */
const talliedPage = (apart: string) => {
  const groups = [1, 2, 3, 4, 5].map(
    (n) =>
      `<lf-group id="q${n}" label="Pick ${n}"><h2 id="q${n}-h">Pick ${n}</h2>` +
      `<lf-options id="o${n}"><lf-option id="a${n}">Alpha</lf-option></lf-options></lf-group>`,
  );
  return leafPage(
    "A tallied queue",
    `<style>#queue lf-group { min-height: ${apart} }</style>` +
      '<header style="position: sticky; top: 0; z-index: 1"><lf-tally id="left" for="queue" next></lf-tally></header>' +
      `<h1>Queue</h1><section id="queue">${groups.join("")}</section>`,
  );
};
const nextButton = (page: Page) =>
  page.locator("#left").getByRole("button", { name: "Next question" });

// By the pointer alone, since a locator's click can scroll the page to its target.
const clickMiddle = async (page: Page, at: Locator) => {
  const box = (await at.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};
/** Shift+Tab over whatever stands between the user and the tally. */
const tabToNext = async (page: Page, browserName: string) => {
  const next = nextButton(page);
  for (let i = 0; i < 40; i++) {
    if (await next.evaluate((at) => at === document.activeElement)) break;
    await page.keyboard.press(`Shift+${nextControl(browserName)}`);
  }
  await expect(next).toBeFocused();
};

for (const way of ["an answer", "an answer by key", "Escape"])
  for (const press of ["mouse", "keyboard"])
    test(`a tally goes on from the question last stood on (${way}, ${press})`, async ({
      page,
      serve,
      browserName,
    }) => {
      const served = await serve(talliedPage("90vh"));
      await openPage(page, served.url);
      await page.keyboard.press("q");
      await expect(page.locator("#q1")).toBeFocused();
      await page.locator("#q4").scrollIntoViewIfNeeded();
      await scrollSettled(page);
      if (way === "an answer") await page.locator("#a4").click();
      else {
        await page.locator("#a4 .lf-pick").focus();
        await page.keyboard.press(way === "Escape" ? "Escape" : "Space");
      }
      if (way.startsWith("an answer"))
        await expect(page.locator("#a4")).toHaveAttribute("selected", "");
      if (press === "mouse") await clickMiddle(page, nextButton(page));
      else {
        await tabToNext(page, browserName);
        await page.keyboard.press("Enter");
      }
      await expect(page.locator("#q5")).toBeFocused();
    });

test("a tally forgets the question walked to once the user goes to a thread", async ({
  page,
  serve,
}) => {
  // Its thread shows neither the question before it nor the one walked to.
  const aside = '<div style="height: 150vh"></div><p id="aside">We ship on Friday.</p>';
  const served = await serve(
    talliedPage("90vh").replace('<lf-group id="q4"', `${aside}$&`),
    { events: [userComment("Is that firm?", { element: "aside" })] },
  );
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await expect(page.locator("#q1")).toBeFocused();
  await page.keyboard.press("t");
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  // By the letter `g` draws on it, which takes the user nowhere on the way.
  await page.keyboard.press("g");
  const hints = page.locator(".lf-go-to-hint");
  await expect(hints.first()).toBeVisible();
  const next = (await nextButton(page).boundingBox())!;
  const codes = await hints.evaluateAll(
    (drawn, { x, y, height }) =>
      drawn
        .map((hint) => {
          const box = hint.getBoundingClientRect();
          const off = Math.hypot(
            box.x + box.width / 2 - x,
            box.y + box.height / 2 - y - height / 2,
          );
          return { off, code: hint.getAttribute("data-lf-hint-code")! };
        })
        .sort((a, b) => a.off - b.off)
        .map(({ code }) => code),
    next,
  );
  await page.keyboard.type(codes[0]!);
  await expect(page.locator("#q4")).toBeFocused();
});

test("a tally pressed from the keyboard moves on one question a press", async ({
  page,
  serve,
  browserName,
}) => {
  const served = await serve(talliedPage("90vh"));
  await openPage(page, served.url);
  for (const n of [1, 2, 3, 4, 5, 1]) {
    await tabToNext(page, browserName);
    await page.keyboard.press("Enter");
    await expect(page.locator(`#q${n}`)).toBeFocused();
  }
});

const PAGE_TALLY = (next: string) =>
  ["first", "second", "third"]
    .map(
      (key) =>
        `<lf-group id="${key}-decision" label="Pick the ${key}"><h2 id="${key}-h">Pick the ${key}</h2>` +
        `<lf-options id="${key}"><lf-option id="${key}-a">Alpha</lf-option><lf-option id="${key}-b">Beta</lf-option></lf-options></lf-group>`,
    )
    .reduce(
      (body, group) => body + group,
      `<h1>Queue</h1><p><lf-tally id="left"${next}></lf-tally></p>`,
    );

test(
  "a tally with no region counts the whole page, threads included, to its last answer",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const thread = "d5000001";
    const drinks = "d5000002";
    const served = await serve(leafPage("A tallied page", PAGE_TALLY("")), {
      events: [
        userComment("And dessert?", undefined, { id: thread }),
        {
          id: `${thread}-q`,
          kind: "reply",
          author: "agent",
          agent: "Agent",
          parent: thread,
          responds: thread,
          revision: 1,
          text: 'Which?\n\n<lf-options id="dessert"><lf-option id="dessert-a">Cake</lf-option><lf-option id="dessert-b">Fruit</lf-option></lf-options>',
        },
        userComment("And drinks?", undefined, { id: drinks }),
        {
          id: `${drinks}-q`,
          kind: "reply",
          author: "agent",
          agent: "Agent",
          parent: drinks,
          responds: drinks,
          revision: 1,
          text: "Tea or coffee?",
          question: true,
        },
      ],
    });
    await openPage(page, served.url);
    const count = page.locator("#left .lf-tally-count");
    await expect(count).toHaveText("5 left to answer");
    for (const key of ["first", "second", "third"])
      await page.locator(`#${key}-a .lf-pick`).click();
    await expect(count).toHaveText("2 left to answer");
    await appendUserReply(served, `${drinks}-q`, "Tea");
    await expect(count).toHaveText(/^1 left to answer/);
    await page.keyboard.press("q");
    await page.locator("#dessert-a .lf-pick").click();
    await expect(count).toHaveText("All 5 answered");
  },
);

test(
  "a tally inside what it counts goes on from the last question",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve, browserName }) => {
    for (const counts of ["", ' for="whole"']) {
      const served = await serve(
        leafPage(
          "A tallied page",
          `<section id="whole">${PAGE_TALLY(`${counts} next`)}</section>`,
        ),
      );
      await openPage(page, served.url);
      for (const key of ["first", "second", "third", "first"]) {
        await tabToNext(page, browserName);
        await page.keyboard.press("Enter");
        await expect(page.locator(`#${key}-decision`)).toBeFocused();
      }
      for (const key of ["second", "third", "first"]) {
        await clickMiddle(page, nextButton(page));
        await expect(page.locator(`#${key}-decision`)).toBeFocused();
      }
      // Two presses with nothing between them are two questions.
      const box = (await nextButton(page).boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
        clickCount: 2,
      });
      await expect(page.locator("#third-decision")).toBeFocused();
    }
  },
);

// Only WebKit on a Mac goes to the first question again where the tally steps the keyed walk
// (panel/question-walk.ts, `pressed`), so only the daily `test-macos` job would show it.
test(
  "a second press of a page tally while the first still travels is a second question",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "A tallied page",
        "<style>lf-group { min-height: 120vh } p:has(lf-tally) { position: sticky; top: 0 }</style>" +
          PAGE_TALLY(" next"),
      ),
    );
    await openPage(page, served.url);
    await nextButton(page).dblclick();
    await expect(page.locator("#second-decision")).toBeFocused();
  },
);

test("a tally's widening count leaves Next question in place", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "A tallied queue",
      '<header><h1>Queue</h1><p><lf-tally id="left" for="queue" next></lf-tally></p><p><lf-tally id="plain" for="queue"></lf-tally></p></header><section id="queue">' +
        (["first", "second"] as const)
          .map(
            (k) =>
              `<lf-group id="${k}-decision" label="Pick the ${k}"><h2 id="${k}-decision-h">Pick the ${k}</h2><lf-options id="${k}"><lf-option id="${k}-a">Alpha</lf-option></lf-options></lf-group>`,
          )
          .join("") +
        "</section>",
    ),
  );
  await openPage(page, served.url);
  const count = page.locator("#left .lf-tally-count");
  const button = page.locator("#left").getByRole("button", { name: "Next question" });
  await expect(count).toHaveText("2 left to answer");
  await expect(page.locator("#plain .lf-tally-count")).toHaveText("2 left to answer");
  await expect(page.locator("#plain").getByRole("button")).toHaveCount(0);
  const before = await button.boundingBox();
  const width = (await count.boundingBox())!.width;

  await served.appendEvent(userComment("Why Alpha?", { element: "first-decision" }));
  await expect(count).toHaveText("1 left to answer · 1 waiting on Claude");
  expect((await count.boundingBox())!.width).toBeGreaterThan(width);
  expect(await button.boundingBox()).toEqual(before);
});

for (const idleSetup of ["at_rest", "layout_clamp"] as const) {
  test(`an idle q arrival paints in its first frame (${idleSetup})`, async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(QUEUE_PAGE)).url);
    await resized(page, 1280, 900);
    if (idleSetup === "layout_clamp") {
      await page.evaluate(() => {
        const tail = Object.assign(document.createElement("div"), {
          id: "temporary-tail",
        });
        tail.style.height = "3000px";
        document.querySelector("main")!.append(tail);
        window.scrollTo({ top: 1000, behavior: "instant" });
      });
      await scrollSettled(page);
      await page.evaluate(() => document.querySelector("#temporary-tail")!.remove());
      await scrollSettled(page);
      expect(await page.evaluate(() => scrollY)).toBe(0);
    }
    await page.locator("#cadence").click();
    await page.evaluate(() => {
      document.addEventListener(
        "keydown",
        function read(e) {
          if (e.key.toLowerCase() !== "q") return;
          document.removeEventListener("keydown", read, true);
          requestAnimationFrame(() => {
            (window as QuestionsWindow).focusAtFirstFrame =
              document.activeElement?.id ?? "";
          });
        },
        true,
      );
    });
    await page.keyboard.press("q");
    await expectWalkPosition(page, "Question 1 of 1");
    await expect(page.locator("#channel-ask")).toBeFocused();
    expect(
      await page.evaluate(() => (window as QuestionsWindow).focusAtFirstFrame),
    ).toBe("channel-ask");
  });
}

test("a q step cancelled by newer focus at a thread claims no arrival", async ({
  page,
  serve,
}) => {
  const askedId = "d7000001";
  await openPage(
    page,
    (
      await serve(QUEUE_PAGE, {
        events: askedThread(askedId, "Weekly?", "Weekly or daily?", {
          element: "cadence",
        }),
      })
    ).url,
  );
  await revealing.call("holdRevealOf", page.locator("#cadence"));
  await page.keyboard.press("q");
  await revealing.waitFor("revealStarted", page);
  await page.locator(".lf-fp-icon").focus();
  await expect(page.locator(".lf-fp-icon")).toBeFocused();
  await revealing.call("releaseReveal", page);
  await revealing.waitFor("revealSettled", page);
  await rendered(page);
  await expect(page.locator(".lf-fp-icon")).toBeFocused();
  expect(await walkPosition(page)).toBeNull();

  await page.locator("#h").click();
  await page.keyboard.press("q");
  await expectWalkPosition(page, "Question 1 of 2");
  await expect(page.locator(`.lf-msg[data-lf-event="${askedId}-q"]`)).toBeFocused();
});

test("going to a question by name says its place in Questions", async ({
  page,
  serve,
}) => {
  const asks = [1, 2, 3]
    .map(
      (i) =>
        `<lf-group id="ask-${i}" label="Question ${i}"><h2>Question ${i}</h2>` +
        `<lf-options id="pick-${i}"><lf-option id="pick-${i}-yes">Yes</lf-option><lf-option id="pick-${i}-no">No</lf-option></lf-options></lf-group>`,
    )
    .join("");
  const proposal =
    '<lf-suggestion id="plan"><lf-old><p>The old plan reads this way.</p></lf-old>' +
    '<lf-new><p>The new plan reads another way.</p><lf-group id="step-ask" label="Keep the new step?">' +
    '<lf-options id="step"><lf-option id="step-keep">Keep it</lf-option><lf-option id="step-drop">Drop it</lf-option></lf-options></lf-group></lf-new></lf-suggestion>';
  await openPage(
    page,
    (await serve(leafPage("three questions", `<h1>Questions</h1>${asks}${proposal}`)))
      .url,
  );

  await page.keyboard.press("q");
  await expect(page.locator("#ask-1")).toBeFocused();
  await page.keyboard.press("1");
  await expectQuestionsAnswered(page, "1/5");
  await page.keyboard.press("Escape");
  await leafCommands.call("goToWork", page, "widget:pick-3");
  await expect(page.locator("#ask-3")).toBeFocused();
  await expectWalkPosition(page, "Question 2 of 4");

  await page.locator("#step .lf-pick").first().click();
  await expectQuestionsAnswered(page, "2/5");
  await page.keyboard.press("Escape");
  await leafCommands.call("goToWork", page, "widget:plan");
  await expectWalkPosition(page, "Question 3 of 3");
  await leafCommands.call("goToWork", page, "widget:step");
  await expect(page.locator("#step-ask")).toBeFocused();
  await expect(page.locator(".lf-live")).toHaveText("Answered: Keep it");
  await expectWalkPosition(page, null);
});

test("going to an answered question from Tasks leaves the walk standing", async ({
  page,
  serve,
}) => {
  const asks = [1, 2, 3]
    .map(
      (i) =>
        `<lf-group id="ask-${i}" label="Question ${i}"><h2>Question ${i}</h2>` +
        `<lf-options id="pick-${i}"><lf-option id="pick-${i}-yes">Yes</lf-option><lf-option id="pick-${i}-no">No</lf-option></lf-options></lf-group>`,
    )
    .join("");
  await openPage(
    page,
    (await serve(leafPage("Review one", `<h1>Review one</h1>${asks}`))).url,
  );
  await page.keyboard.press("q");
  await page.keyboard.press("1");
  await expectQuestionsAnswered(page, "1/3");
  await page.keyboard.press("q");
  await expect(page.locator("#ask-2")).toBeFocused();
  await expectWalkPosition(page, "Question 1 of 2");

  await openQuestions(page);
  await showTasks(page);
  await page
    .locator('.lf-fp-work-item[data-lf-key="widget:pick-1"] .lf-fp-work-line')
    .click();
  await expect(page.locator("#ask-1")).toBeFocused();
  await expectWalkPosition(page, "2 questions");
});

test("a widget goes to a task that waits on a step of its own", async ({
  page,
  serve,
}) => {
  const task = (id: string, element: string, more: object = {}) => ({
    kind: "task" as const,
    author: "agent" as const,
    agent: "Claude",
    id,
    subject: { kind: "element", id: element },
    title: `The ${id}`,
    ...more,
  });
  const served = await serve(
    leafPage(
      "A goal",
      '<h1>A goal</h1><p id="aim">The aim.</p><p id="part">The part.</p>',
    ),
    { events: [task("goal", "aim"), task("step", "part", { parent_task: "goal" })] },
  );
  await openPage(page, served.url);
  await leafCommands.call("goToWork", page, "step");
  await expect(page.locator("#part")).toBeFocused();
  await leafCommands.call("goToWork", page, "goal");
  await expect(page.locator("#aim")).toBeFocused();
});

test("the page's press holds under a resting pointer until a key", async ({
  page,
  serve,
}) => {
  const served = await serve(ONE_DECISION_PAGE);
  await openPage(page, served.baseUrl);
  const press = fieldPress(page);
  await expect(press.locator(".lf-compose-press-word")).toHaveText("Next question");
  const box = (await page.locator(".lf-fp-field").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  await served.publish(2, NO_DECISIONS_PAGE, "remove the last question");
  await waitForRevision(page, 2);
  await expectQuestions(page, 0);
  await expect(press.locator(".lf-compose-press-word")).toHaveText("Next question");
  await page.keyboard.press("ArrowDown");
  await expect(press).toHaveCount(0);
});

test("Questions says when a revision removes its last question", async ({
  page,
  serve,
}) => {
  const served = await serve(ONE_DECISION_PAGE);
  await openPage(page, served.baseUrl);
  await openQuestionsByKeys(page);
  const cards = page.locator('.lf-fp-work-item[data-lf-list="user"]');
  const note = page.locator(`${panelView("work-list")} .lf-rows-empty`);
  await expect(cards).toHaveCount(1);
  await expect(note).toHaveCount(0);

  await served.publish(2, NO_DECISIONS_PAGE, "remove the last question");
  await waitForRevision(page, 2);
  await expect(cards).toHaveCount(0);
  await expect(page.locator(PANEL)).toHaveAttribute("data-lf-open", "work-list");
  await expect(note).toBeVisible();
  await expect(note).toHaveText("No questions.");
  await page.locator(".lf-fp-filters button").nth(2).click();
  await expect(page.locator(".lf-fp-view .lf-rows-empty")).toHaveText("No tasks.");
});

test("the Leaf answers each moment with its gesture", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(ONE_DECISION_PAGE);
  const page = await openPage(
    await watchedBrowser.newPage({ nativeFrames: true }),
    served.url,
  );
  await page.evaluate(() => {
    (window as QuestionsWindow).__lfLeaf = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      if (
        this.matches('.lf-fp-icon > svg [data-lf-part="leaf"]') &&
        Array.isArray(keyframes)
      ) {
        const t = (keyframes[1] as Keyframe | undefined)?.transform;
        if (typeof t === "string") (window as QuestionsWindow).__lfLeaf!.push(t);
      }
      return animate.call(this, keyframes, options);
    };
  });
  const gestures = async (count: number) => {
    await page.waitForFunction(
      (n: number) => ((window as QuestionsWindow).__lfLeaf?.length ?? 0) >= n,
      count,
    );
    return (await page.evaluate(() => (window as QuestionsWindow).__lfLeaf ?? [])).map(
      (t) => LEAF_MOTIONS[t],
    );
  };

  await page.keyboard.press("q");
  await expect(page.locator("#only-decision")).toBeFocused();
  expect(await gestures(1)).toEqual(["walk"]);
  await page.keyboard.press("q");
  expect(await gestures(2)).toEqual(["walk", "walk"]);

  await page.keyboard.press("Tab");
  await expect(page.locator("#only .lf-pick").first()).toBeFocused();
  await pauseAfterEvent(page, () => page.keyboard.press("1"));

  await expect(page.locator(".lf-fp-peek")).toBeHidden();
  await expect(page.locator(".lf-fp-icon")).toHaveAttribute("data-lf-cleared", "");
  await expect(
    page.locator('.lf-fp-badge > svg[data-lf-symbol="check"]'),
  ).toBeVisible();
  expect(await gestures(3)).toEqual(["walk", "walk", "questions-empty"]);
  await page.clock.runFor(1_200);
  await expect(page.locator(".lf-fp-icon")).not.toHaveAttribute("data-lf-cleared", "");
  await expect(page.locator(".lf-fp-badge")).toBeHidden();
  await page.clock.runFor(4_000);
  await expect(page.locator(".lf-fp-field leaf-text")).not.toHaveAttribute(
    "data-lf-says",
    "notice",
  );
  await expectPanelSays(page, "No questions", false);
  await page.clock.resume();

  await page.keyboard.press("q");
  await expectPanelSays(page, "No questions");
  expect(await gestures(4)).toEqual(["walk", "walk", "questions-empty", "notice"]);

  await page.locator("h1").selectText();
  await expectPanelSays(page, "One decision");
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await expectPanelSays(page, "One decision", false);
  await page.evaluate(
    () =>
      new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      ),
  );
  expect(await gestures(4)).toEqual(["walk", "walk", "questions-empty", "notice"]);
});

test("emptying Questions pulses seated Leaf without peek and clears on undo", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    leafPage(
      "Seated icon",
      '<header><lf-icon id="seat"></lf-icon></header><lf-group id="only-decision" label="Pick one">' +
        '<h2 id="only-decision-h">Pick one</h2><lf-options id="only" no-other><lf-option id="first">First</lf-option>' +
        '<lf-option id="second">Second</lf-option></lf-options></lf-group>',
    ),
  );
  const page = await openPage(
    await watchedBrowser.newPage({ nativeFrames: true }),
    served.url,
  );
  const icon = page.locator("#seat .lf-fp-icon[data-lf-anchored]");
  await expect(icon.locator(".lf-fp-badge")).toHaveText("1");
  await page.evaluate(() => {
    (window as QuestionsWindow).__lfSpoken = [];
    const live = document.querySelector(".lf-live")!;
    new MutationObserver(() => {
      const text = live.textContent?.trim() ?? "";
      if (text) (window as QuestionsWindow).__lfSpoken!.push(text);
    }).observe(live, { childList: true, characterData: true, subtree: true });
  });

  await pauseAfterEvent(page, () => page.locator("#first").click());

  await expect(page.locator(".lf-fp-peek")).toBeHidden();
  await expect(icon).toHaveAttribute("data-lf-cleared", "");
  await expect(
    icon.locator('.lf-fp-badge > svg[data-lf-symbol="check"]'),
  ).toBeVisible();
  await expect(icon.locator(".lf-fp-badge")).toHaveText("");
  await page.clock.runFor(100);
  await page.waitForFunction(() =>
    Boolean((window as QuestionsWindow).__lfSpoken?.includes("No questions")),
  );

  await expect(icon).toHaveAttribute("data-lf-cleared", "");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(icon.locator(".lf-fp-badge")).toHaveText("1");
  await expect(icon).not.toHaveAttribute("data-lf-cleared", "");
  await expect(icon.locator('.lf-fp-badge > svg[data-lf-symbol="check"]')).toHaveCount(
    0,
  );
  await page.clock.resume();
});

test("q lands what it reaches above the open Questions view", async ({
  page,
  serve,
}) => {
  const filler = Array.from(
    { length: 30 },
    (_, n) => `<p>Paragraph ${n} of the release notes.</p>`,
  ).join("");
  const asks = Array.from(
    { length: 10 },
    (_, n) =>
      `<lf-group id="ask-${n}" label="Question ${n}"><h2 id="ask-${n}-h">Question ${n}</h2>` +
      `<lf-options id="pick-${n}"><lf-option id="yes-${n}">Yes</lf-option><lf-option id="no-${n}">No</lf-option></lf-options></lf-group>`,
  ).join("");
  await openPage(
    page,
    (
      await serve(
        leafPage(
          "Suggestions",
          `<h1>Suggestions</h1>${filler}<p id="forms">` +
            Array.from(
              { length: 8 },
              (_, n) => `Line ${n} of the packing list.<br>`,
            ).join("") +
            'Bring a notebook.<lf-suggestion id="insert"><lf-new> A pencil is useful too.</lf-new></lf-suggestion></p>' +
            `${filler}${asks}`,
        ),
      )
    ).url,
  );
  await openQuestionsByKeys(page);
  const suggestion = page.locator("#insert");
  await page.keyboard.press("q");
  await expect(page.locator("#ask-0")).toBeFocused();
  await page.keyboard.press("Shift+q");
  await expect(suggestion).toBeFocused();
  await scrollSettled(page);
  const [box, cardBox] = [
    (await suggestion.boundingBox())!,
    (await page.locator(".lf-fp-card").boundingBox())!,
  ];
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(cardBox.y);
});

test(
  "a digit answers the question an undo went back to",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const ask = (id: string, ...options: string[]) =>
      `<lf-group id="${id}-ask"><h2>Which ${id}?</h2><lf-options id="${id}">` +
      options.map((o) => `<lf-option id="${o}">${o}</lf-option>`).join("") +
      "</lf-options></lf-group>";
    const served = await serve(
      leafPage(
        "A weekend away",
        FILLER.repeat(2) +
          ask("travel", "train", "car", "bus") +
          ask("cook", "me", "you"),
      ),
    );
    await openPage(page, served.baseUrl);
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+Q");
    await panelSettled(page, true, "work-list");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.locator("#cook-ask")).toBeFocused();
    await sending(page, "the answer", () => page.keyboard.press("1"));
    await sending(page, "its undo", () => page.keyboard.press("ControlOrMeta+z"));
    await scrollSettled(page);
    await sending(page, "another answer", () => page.keyboard.press("2"));
    const answers = (await served.readEvents()).filter(({ kind }) => kind === "action");
    expect(answers.map(({ detail }) => detail)).toEqual([
      { value: ["me"] },
      { value: ["you"] },
    ]);
  },
);
