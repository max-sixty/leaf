/** The current location (focus ring, Escape, navigation, and the question walk) and
 *  the presses, questions, controls, and drafts kept across a revision. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import type * as ThreadsInPanel from "../../../../dev/leaf_dev/in_page/threads_in_panel.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import { openPanelThread, panelField, postUserEvent } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  draftControl,
  openPage,
  panelSettled,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  activeDigitBindings,
  answerComment,
  expectPanelOffers,
  expectQuestionsAnswered,
  openQuestions,
  openThreads,
  QUESTIONS_IN_ORDER,
  QUESTIONS_PAGE,
  serveQuestions,
  suggestionControl,
  tabOnto,
  tokenColour,
  writeText,
} from "./helpers.ts";

test.use({ watchShifts: false });

const threadsInPanel = inPage<typeof ThreadsInPanel>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");

const LIVE_KEYS_ASKS =
  '<lf-group id="lk-decision" label="Which one?"><h2 id="lk-decision-h">Which one?</h2>';

const LIVE_KEYS_DECISION = `${LIVE_KEYS_ASKS}
<lf-options id="lk-options">
  <lf-option id="lk-one">One</lf-option>
  <lf-option id="lk-two">Two</lf-option>
</lf-options></lf-group>`;

const LIVE_KEYS_V1 = leafPage(
  "Live keys first",
  `
<h1 id="lk-title">Live keys</h1>
<p id="lk-lead">See <a id="lk-link-one" href="#lk-title">the title</a> and the sentence that carries it, <a id="lk-link-two" href="#lk-lead">this lead</a>, and the decision below it.</p>
${LIVE_KEYS_DECISION}
<p id="lk-para">A closing paragraph with <a id="lk-link-three" href="#lk-para">a link to itself</a>.</p>
`,
);

const LIVE_KEYS_V2 = LIVE_KEYS_V1.replace(
  "<title>Live keys first</title>",
  "<title>Live keys second</title>",
)
  .replace(
    '<h1 id="lk-title">Live keys</h1>',
    '<p id="lk-new">A finding the second revision put above everything else.</p>\n' +
      '<h1 id="lk-title">Live keys</h1>',
  )
  .replace(', <a id="lk-link-two" href="#lk-lead">this lead</a>,', ",");

const LIVE_KEYS_V3 = LIVE_KEYS_V2.replace(
  "<title>Live keys second</title>",
  "<title>Live keys third</title>",
).replace(
  '<p id="lk-new">',
  '<p id="lk-newer">A finding the third revision put above that.</p>\n<p id="lk-new">',
);

const LIVE_KEYS_QUESTION_REWRITTEN = LIVE_KEYS_V1.replace(
  "<title>Live keys first</title>",
  "<title>Live keys rewritten</title>",
).replace(
  LIVE_KEYS_DECISION,
  LIVE_KEYS_DECISION.replace(
    LIVE_KEYS_ASKS,
    LIVE_KEYS_ASKS.replaceAll("?", ", now the costs are in?"),
  ).replace(
    '<lf-option id="lk-two">Two</lf-option>',
    '<lf-option id="lk-two">Two</lf-option>\n  <lf-option id="lk-three">Three</lf-option>',
  ),
);

const LIVE_KEYS_QUESTION_WITHDRAWN = LIVE_KEYS_V1.replace(
  "<title>Live keys first</title>",
  "<title>Live keys without it</title>",
).replace(LIVE_KEYS_DECISION, '<p id="lk-settled">That one is settled.</p>');

const LIVE_KEYS_APPARATUS = LIVE_KEYS_V1.replace(
  LIVE_KEYS_ASKS,
  LIVE_KEYS_ASKS +
    '\n<p><label for="lk-note">In a word</label> <input id="lk-note" name="lk-note" type="text"></p>' +
    '<details id="lk-why"><summary>Why this is being asked</summary><p>Because the costs landed.</p></details>' +
    '<div id="lk-evidence" style="height: 3rem; overflow-y: auto"><p>One line.</p><p>Another line.</p><p>A third line.</p><p>A fourth line.</p><p>A fifth line.</p></div>',
);

const LIVE_KEYS_APPARATUS_REWRITTEN = LIVE_KEYS_APPARATUS.replace(
  "<title>Live keys first</title>",
  "<title>Live keys rewritten</title>",
).replace(LIVE_KEYS_ASKS, LIVE_KEYS_ASKS.replaceAll("?", ", now the costs are in?"));

const HELD_WIDGET =
  '<section id="held-queue"><p>Queued.</p></section>' +
  '<lf-tally id="held-tally" for="held-queue"></lf-tally>';

const HELD_WIDGET_MODULE = "**/widgets/lf-tally.js";

const ARRIVAL_FILLER = Array.from(
  { length: 18 },
  (_, i) => `<p>Arrival filler ${i}. ${"Words. ".repeat(16)}</p>`,
).join("\n");

const ARRIVAL_PAGE = leafPage(
  "Arrivals",
  `<h1>Arrivals</h1><section id="above">${ARRIVAL_FILLER}</section>
<p id="lead">The note below holds what the user types.</p>
<label>Note <input id="note"></label>
<section id="below">${ARRIVAL_FILLER}</section>`,
);

const STORE_ASK_PAGE = leafPage(
  "Session store",
  '<h1 id="h">Where sessions live</h1>' +
    '<lf-group id="store-ask" label="Which store should hold sessions?"><h3 id="store-ask-h">Which store should hold sessions?</h3>' +
    '<lf-options id="store">' +
    '<lf-option id="store-redis">Redis</lf-option>' +
    '<lf-option id="store-cookie">Signed cookie</lf-option>' +
    '<lf-option id="store-db">The main database</lf-option>' +
    "</lf-options></lf-group>",
);

const PANEL_REPLY = '.lf-fp-field leaf-text[name="reply"]';

function readRing(locator: Locator): Promise<[string, string, string]> {
  return locator.evaluate((el): [string, string, string] => {
    const s = getComputedStyle(el);
    return [s.outlineStyle, s.outlineWidth, s.outlineColor];
  });
}

async function addressCode(
  page: Page,
  kind: string,
  target: string,
  marginEntry?: string,
): Promise<string> {
  const attributes: Record<string, string> = {
    "data-lf-go-to-kind": kind,
    "data-lf-go-to-target": target,
    ...(marginEntry ? { "data-lf-go-to-margin-entry": marginEntry } : {}),
  };
  const selector = await page.evaluate(
    (attrs: Record<string, string>) =>
      ".lf-go-to-hints .lf-go-to-hint[data-lf-hint-code]" +
      Object.entries(attrs)
        .map(([name, value]) => `[${name}="${CSS.escape(value)}"]`)
        .join(""),
    attributes,
  );
  const chip = page.locator(selector);
  await expect(chip).toHaveCount(1);
  const code = await chip.getAttribute("data-lf-hint-code");
  if (!code) throw new Error(`missing data-lf-hint-code on ${selector}`);
  return code;
}

async function holdNextDocumentWidget(page: Page) {
  let active = false;
  const held: Route[] = [];
  const firstHeld = Promise.withResolvers<void>();
  const onNavigate = () => {
    active = true;
  };
  page.on("framenavigated", onNavigate);
  await page.route(HELD_WIDGET_MODULE, async (route) => {
    if (active) {
      held.push(route);
      firstHeld.resolve();
      return;
    }
    await route.continue();
  });
  return {
    firstHeld: firstHeld.promise,
    async release() {
      page.off("framenavigated", onNavigate);
      await page.unroute(HELD_WIDGET_MODULE);
      for (const route of held.splice(0)) {
        await route.continue().catch(() => {});
      }
    },
  };
}

async function seedAnsweredAskThread(
  baseUrl: string,
  pageDir: string,
  text: string,
  env: NodeJS.ProcessEnv,
  options?: { readonly resolved?: boolean },
): Promise<string> {
  const comment = await postUserEvent(baseUrl, {
    kind: "comment",
    revision: 1,
    text,
    anchor: { element: "store-ask" },
  });
  await answerComment(pageDir, comment.id, "An answer.", env);
  if (options?.resolved) {
    await postUserEvent(baseUrl, {
      kind: "resolve",
      thread: comment.id,
    });
  }
  return comment.id;
}

test("mid-press go-to sequence and focused pick marks survive draft and stamped revisions", async ({
  page,
  serve,
}) => {
  const served = await serve(LIVE_KEYS_V1);
  await openPage(page, served.baseUrl);
  const chips = page.locator(".lf-go-to-hint");
  const linkChips = page.locator('.lf-go-to-hint[data-lf-go-to-kind="Link"]');

  await page.keyboard.press("g");
  await expect(linkChips).toHaveCount(3);
  fs.writeFileSync(path.join(served.pageDir, "index.html"), LIVE_KEYS_V2, "utf8");
  await told(page);
  await expect(page).toHaveTitle("(1) Live keys second");
  await expect(linkChips).toHaveCount(2);

  await page.keyboard.type(await addressCode(page, "Link", "lk-link-three"));
  await expect(page.locator("#lk-para")).toBeFocused();
  await expect(chips).toHaveCount(0);

  const mark = page.locator("#lk-one .lf-pick");
  await mark.focus();
  await expect(mark).toBeFocused();
  expect(await activeDigitBindings(page)).toBe("1–3");

  await served.publish(2, LIVE_KEYS_V3, "third");
  await told(page);
  await expect(page).toHaveTitle("(1) Live keys third");
  await expect(page.locator(".lf-live")).toHaveText("Page updated");
  await expect(page.locator("#lk-one .lf-pick")).toBeFocused();
  expect(await activeDigitBindings(page)).toBe("1–3");

  await page.keyboard.press("2");
  await expect(page.locator("#lk-two")).toHaveAttribute("selected", "");
  await expect(page.locator(".lf-live")).toHaveText("Chose “Two”");
  await roundTrip(page);
});

test("restated question keeps location on question or control, and withdrawn question returns to body", async ({
  page,
  serve,
}) => {
  const served = await serve(LIVE_KEYS_V1);
  await openPage(page, served.baseUrl);
  const indexFile = path.join(served.pageDir, "index.html");

  await test.step("restated question preserves focus on the question and updates digits", async () => {
    const decision = page.locator("#lk-decision");
    await page.keyboard.press("q");
    await expect(decision).toBeFocused();

    fs.writeFileSync(indexFile, LIVE_KEYS_QUESTION_REWRITTEN, "utf8");
    await told(page);
    await expect(page).toHaveTitle("(1) Live keys rewritten");
    await expect(panelField(page)).toHaveAttribute("placeholder", /^Page updated/);
    await expect(decision).toBeFocused();
    expect(await activeDigitBindings(page)).toBe("1–4");
    await page.keyboard.press("4");
    await expect(page.locator("#lk-three")).toHaveAttribute("selected", "");
  });

  await test.step("restated question preserves focus on the held option control", async () => {
    const mark = page.locator("#lk-two .lf-pick");
    await mark.focus();
    await expect(mark).toBeFocused();

    const rewrittenAgain = LIVE_KEYS_QUESTION_REWRITTEN.replace(
      "<title>Live keys rewritten</title>",
      "<title>Live keys rewritten again</title>",
    ).replace("now the costs are in?", "with updated numbers?");
    fs.writeFileSync(indexFile, rewrittenAgain, "utf8");
    await told(page);
    await expect(page).toHaveTitle("Live keys rewritten again");
    await expect(mark).toBeFocused();
    await page.keyboard.press("2");
    await expect(page.locator("#lk-two")).toHaveAttribute("selected", "");
  });

  await test.step("withdrawn question leaves focus on body", async () => {
    const mark = page.locator("#lk-two .lf-pick");
    await mark.focus();
    await expect(mark).toBeFocused();

    fs.writeFileSync(indexFile, LIVE_KEYS_QUESTION_WITHDRAWN, "utf8");
    await told(page);
    await expect(page).toHaveTitle("Live keys without it");
    await expect(page.locator("body")).toBeFocused();
  });
});

test("revision gives back what the user moved and leaves untouched controls to the author", async ({
  page,
  serve,
}) => {
  const moved =
    ' <label for="lk-moved">How far</label>' +
    ' <input id="lk-moved" name="lk-moved" type="range"></p>' +
    '<details id="lk-opened"><summary>More</summary><p>More words.</p></details>';
  const unvalued =
    '<p><label for="lk-tick">Also</label>' +
    ' <input id="lk-tick" name="lk-tick" type="checkbox">' +
    ' <label for="lk-dial">How much</label>' +
    ' <input id="lk-dial" name="lk-dial" type="range"></p>';
  const valued = unvalued
    .replace('type="checkbox"', 'type="checkbox" value="yes"')
    .replace('type="range"', 'type="range" value="80"');
  const first = LIVE_KEYS_APPARATUS.replace(
    '<details id="lk-why">',
    unvalued.replace("</p>", moved) + '<details id="lk-why">',
  );
  const second = LIVE_KEYS_APPARATUS_REWRITTEN.replace(
    '<details id="lk-why">',
    valued.replace("</p>", moved) + '<details id="lk-why" open>',
  );

  const served = await serve(first);
  await openPage(page, served.baseUrl);
  expect(
    await page
      .locator("#lk-tick")
      .evaluate((el: HTMLInputElement) => [el.value, el.defaultValue]),
  ).toEqual(["on", ""]);
  expect(
    await page
      .locator("#lk-dial")
      .evaluate((el: HTMLInputElement) => [el.value, el.defaultValue]),
  ).toEqual(["50", ""]);

  await page.locator("#lk-moved").fill("17");
  expect(
    await page.locator("#lk-why").evaluate((el: HTMLDetailsElement) => el.open),
  ).toBe(false);
  await page.locator("#lk-opened").evaluate((el: HTMLDetailsElement) => {
    el.open = true;
  });
  await page.locator("#lk-evidence").evaluate((el) => {
    el.scrollTop = 40;
  });

  const note = page.locator("#lk-note");
  await note.click();
  await note.pressSequentially("half a thought");
  await note.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));
  await expect(note).toBeFocused();

  fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
  await told(page);
  await expect(page).toHaveTitle("(1) Live keys rewritten");
  await expect(page.locator("#lk-decision h2")).toHaveText(
    "Which one, now the costs are in?",
  );

  expect(
    await page.locator("#lk-tick").evaluate((el: HTMLInputElement) => el.value),
  ).toBe("yes");
  expect(
    await page.locator("#lk-dial").evaluate((el: HTMLInputElement) => el.value),
  ).toBe("80");
  await expect(page.locator("#lk-note")).toHaveValue("half a thought");
  expect(
    await page.locator("#lk-moved").evaluate((el: HTMLInputElement) => el.value),
  ).toBe("17");
  expect(
    await page.locator("#lk-why").evaluate((el: HTMLDetailsElement) => el.open),
  ).toBe(true);
  expect(
    await page.locator("#lk-opened").evaluate((el: HTMLDetailsElement) => el.open),
  ).toBe(true);
  await expect(page.locator("#lk-note")).toBeFocused();
  expect(
    await page.locator("#lk-note").evaluate((el: HTMLInputElement) => el.selectionStart),
  ).toBe(4);
  expect(await page.locator("#lk-evidence").evaluate((el) => el.scrollTop)).toBe(40);
  expect(
    await page.locator("#lk-note").evaluate((el) => el === document.activeElement),
  ).toBe(true);
});

test("revision rewriting a draft keeps its unsent words without stealing focus", async ({
  page,
  serve,
}) => {
  const draft = '<lf-draft id="plan"><pre>Ship it.</pre></lf-draft>';
  const first = LIVE_KEYS_V1.replace('<p id="lk-para">', `${draft}\n<p id="lk-para">`);
  const second = first
    .replace("<title>Live keys first</title>", "<title>Live keys rewritten</title>")
    .replace("<pre>Ship it.</pre>", "<pre>Ship it on Friday.</pre>");

  const served = await serve(first);
  await openPage(page, served.baseUrl);
  await expect(page.locator("#plan .lf-draft-body")).toHaveText("Ship it.");

  await draftControl(page, "edit", "plan").click();
  const editor = page.locator("lf-draft leaf-text");
  await expect(editor).toBeFocused();
  await writeText(editor, "Ship it, but louder.");

  const pick = page.locator("#lk-one .lf-pick");
  await pick.focus();
  await expect(pick).toBeFocused();

  fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
  await told(page);
  await expect(page).toHaveTitle("(1) Live keys rewritten");
  await expect(editor).toHaveJSProperty("value", "Ship it, but louder.");
  await expect(pick).toBeFocused();

  const third = second
    .replace("Ship it on Friday.", "Ship it on Monday.")
    .replace(
      '<p id="lk-para">',
      '<lf-draft id="arriving"><pre>Newly inserted.</pre></lf-draft>\n<p id="lk-para">',
    );
  const stamp = await served.publish(2, third, "replace and insert drafts");
  await waitForRevision(page, stamp.revision);
  await expect(page.locator("#plan .lf-draft-body")).toHaveText("Ship it on Monday.");
  await expect(page.locator("#arriving .lf-draft-body")).toHaveText("Newly inserted.");
  await expect(editor).toHaveJSProperty("value", "Ship it, but louder.");
});

test("replacing document carries named apparatus and question location across reload", async ({
  page,
  serve,
}) => {
  const module = `<script type="module">
customElements.define('page-counter', class extends HTMLElement {
  connectedCallback() { this.textContent = 'count 0'; }
});
</script>`;
  const first = LIVE_KEYS_APPARATUS.replace("</head>", `${module}</head>`);
  const second = LIVE_KEYS_APPARATUS_REWRITTEN.replace(
    "</head>",
    `${module.replace("count 0", "count 10")}</head>`,
  ).replace(
    '<lf-option id="lk-two">Two</lf-option>',
    '<lf-option id="lk-two">Two</lf-option>\n  <lf-option id="lk-three">Three</lf-option>',
  );

  const served = await serve(first);
  await openPage(page, served.baseUrl);
  const note = page.locator("#lk-note");
  await note.click();
  await note.pressSequentially("half a thought");
  await page.locator("#lk-why").evaluate((el: HTMLDetailsElement) => {
    el.open = true;
  });
  await note.blur();
  await page.keyboard.press("q");
  await expect(page.locator("#lk-decision")).toBeFocused();
  const originalDocument = await page.evaluate(() => performance.timeOrigin);

  fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
  await told(page);

  await expect(page).toHaveTitle("(1) Live keys rewritten");
  expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(originalDocument);
  await expect(page.locator("#lk-note")).toHaveValue("half a thought");
  expect(
    await page.locator("#lk-why").evaluate((el: HTMLDetailsElement) => el.open),
  ).toBe(true);
  await expect(page.locator("#lk-decision")).toBeFocused();
  expect(await activeDigitBindings(page)).toBe("1–4");
});

for (const start of ["generated", "authored"] as const) {
  test(`replacing document yields to user input before widget modules load (${start})`, async ({
    page,
    serve,
  }) => {
    const html = leafPage(
      "Arrival",
      '<h1>Arrival</h1><lf-activity id="feed"></lf-activity>' +
        '<section id="notes"><h2>Notes</h2>' +
        '<button id="first" type="button">First</button>' +
        '<input id="second" type="text" aria-label="Second"></section>' +
        HELD_WIDGET,
    );
    const served = await serve(html);
    await openPage(page, served.baseUrl);

    const first = page.locator(
      start === "generated" ? "#feed .lf-activity-news" : "#first",
    );
    await first.focus();
    await expect(first).toBeFocused();
    const originalDocument = await page.evaluate(() => performance.timeOrigin);

    const hold = await holdNextDocumentWidget(page);
    try {
      await served.publish(
        2,
        html.replace("</head>", '<script type="module">void 0;</script></head>'),
        "Replace executable inputs",
      );
      await page.waitForFunction(
        (old: number) => performance.timeOrigin !== old,
        originalDocument,
      );
      const second = page.locator("#second");
      await second.waitFor({ state: "visible" });
      await hold.firstHeld;
      await second.click();
      await page.keyboard.type("Keep this input");
      await expect(second).toBeFocused();
    } finally {
      await hold.release();
    }

    await waitForRevision(page, 2);
    await waitUntilReady(page);
    await expect(page.locator("#second")).toBeFocused();
    await expect(page.locator("#second")).toHaveValue("Keep this input");
  });
}

test("replacing document keeps typing in a restored field while presentation is held", async ({
  page,
  serve,
}) => {
  const first = ARRIVAL_PAGE.replace("</main>", `${HELD_WIDGET}</main>`);
  const second = first
    .replace("</head>", '<script type="module">void 0;</script></head>')
    .replace("The note below", "The rewritten note below");
  const served = await serve(first);
  await openPage(page, served.baseUrl);

  const note = page.locator("#note");
  await note.click();
  await note.pressSequentially("half a thought");
  await note.blur();
  const originalDocument = await page.evaluate(() => performance.timeOrigin);

  const hold = await holdNextDocumentWidget(page);
  try {
    fs.writeFileSync(path.join(served.pageDir, "index.html"), second, "utf8");
    await page.waitForFunction(
      (old: number) => performance.timeOrigin !== old,
      originalDocument,
    );
    await expect(page.locator("#lead")).toContainText("The rewritten note");
    await expect(note).toHaveValue("half a thought");
    await hold.firstHeld;
    expect(await page.locator("body").getAttribute("data-lf-presented")).toBeNull();
    await note.click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
    await page.keyboard.type(" continued");
    await expect(note).toHaveValue("half a thought continued");
  } finally {
    await hold.release();
  }

  await waitUntilReady(page);
  await expect(note).toHaveValue("half a thought continued");
  await expect(note).toBeFocused();
});

test("question walk keeps its place across a stamped revision even after scrolling back", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.baseUrl);
  await resized(page, 900, 600);

  for (const item of QUESTIONS_IN_ORDER.slice(0, 3)) {
    await page.keyboard.press("q");
    await expect(page.locator(`#${item}`)).toHaveAttribute("data-lf-question", "1");
  }
  await scrollSettled(page);

  await page.evaluate(() => {
    const earlier = document.getElementById("refill-now")!.getBoundingClientRect();
    document.scrollingElement!.scrollBy({
      top: earlier.bottom - 220,
      behavior: "instant",
    });
  });

  await served.publish(2, QUESTIONS_PAGE, "two");
  await waitForRevision(page, 2);

  await expect(page.locator("#t-baffles-decision")).toHaveAttribute(
    "data-lf-question",
    "1",
  );
  await expect(page.locator("[data-lf-question]")).toHaveCount(1);

  const position = await page.evaluate(() => ({
    earlierBottom: document.getElementById("refill-now")!.getBoundingClientRect().bottom,
    decisionTop: document.getElementById("t-baffles-decision")!.getBoundingClientRect()
      .top,
  }));
  expect(position.earlierBottom).toBeGreaterThan(42);
  expect(position.earlierBottom).toBeLessThanOrEqual(position.decisionTop);

  await page.keyboard.press("q");
  await expect(page.locator("#t-bath-decision")).toHaveAttribute(
    "data-lf-question",
    "1",
  );
});

test("single focus band inside a decision across shared groups, links, drafts, and comment notes", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Single ring",
      `<h1 id="h">Release</h1>
<lf-group id="release" label="When and where does it ship?">
<h2 id="release-h">When and where does it ship?</h2>
<lf-options id="ship">
  <lf-option id="ship-monday">Ship Monday</lf-option>
  <lf-option id="ship-thursday">Ship Thursday</lf-option>
</lf-options>
<lf-options id="region">
  <lf-option id="region-eu">EU first</lf-option>
  <lf-option id="region-us">US first</lf-option>
</lf-options>
</lf-group>
<lf-group id="opening" label="Edit the opening paragraph">
<h2 id="opening-h">Edit the opening paragraph</h2>
<p id="opening-note">As <a id="opening-link" href="#h">the issue</a> has it.</p>
<lf-draft id="opening-draft" required><pre>
Once the session has built up some context, the model decides.</pre></lf-draft>
</lf-group>`,
    ),
  );
  await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "Should the heading say README?",
    anchor: { element: "opening-h" },
  });
  await openPage(page, served.url);

  const choice = page.locator("#ship");
  await page.keyboard.press("q");
  await expect(choice).toBeFocused();
  await expect(choice).toHaveAttribute("data-lf-question", "1");
  await expect(page.locator("#release")).not.toHaveAttribute("data-lf-question", "1");
  expect((await readRing(choice))[0]).toBe("solid");

  await page.keyboard.press("Tab");
  await expect(page.locator("#ship-monday .lf-pick")).toBeFocused();
  await rendered(page);
  expect((await readRing(choice))[0]).toBe("none");
  expect((await readRing(page.locator("#ship-monday")))[0]).toBe("solid");

  const question = page.locator("#opening");
  const link = page.locator("#opening-link");
  await link.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await rendered(page);
  await expect(question).toHaveAttribute("data-lf-question", "1");
  expect((await readRing(question))[0]).toBe("none");

  await page.locator('#opening-draft [data-lf-draft-action="edit"]').click();
  const draft = page.locator("#opening-draft");
  await expect(draft.locator("leaf-text")).toBeFocused();
  await rendered(page);
  await expect(question).toHaveAttribute("data-lf-question", "1");
  expect((await readRing(draft))[0]).toBe("solid");
  expect((await readRing(question))[0]).toBe("none");

  await page.locator(".lf-mark-note").focus();
  await expect(page.locator("#opening-h")).toHaveAttribute("data-lf-proxied", "");
  await rendered(page);
  await expect(question).toHaveAttribute("data-lf-question", "1");
  expect((await readRing(question))[0]).toBe("none");
});

test("focus ring tracks current location across questions, options, suggestion trace, answering, and chrome", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);

  const okColor = await tokenColour(page, "--lf-ok");
  const traceInk = await tokenColour(page, "--lf-target-trace-ink");
  const question = page.locator("#live-question-decision");

  await page.keyboard.press("q");
  await expect(question).toBeFocused();
  await expect(question).toHaveAttribute("data-lf-question", "1");
  expect(await readRing(question)).toEqual(["solid", "2px", okColor]);

  await page.keyboard.press("Tab");
  await rendered(page);
  expect((await readRing(question))[0]).toBe("none");
  const rowRing = await readRing(page.locator("#lq-keep"));
  expect(rowRing).toEqual(["solid", "2px", okColor]);

  await page.keyboard.press("q");
  const suggestion = page.locator("#sug-refill");
  await expect(suggestion).toBeFocused();
  await expect(suggestion).toHaveAttribute("data-lf-question", "1");
  expect(await readRing(suggestion)).toEqual(rowRing);

  const accept = suggestionControl(page, "sug-refill", "accept");
  await accept.focus();
  await page.keyboard.press("Tab");
  await rendered(page);
  await expect(suggestion).toHaveAttribute("data-lf-traced", "");
  const trace = await readRing(suggestion);
  expect(trace[0]).toBe("solid");
  expect(["1px", "1.5px"]).toContain(trace[1]);
  expect(trace[2]).toBe(traceInk);
  await expect(accept).toHaveCount(1);

  await page.keyboard.press("Shift+Tab");
  await expect(accept).toBeFocused();
  await rendered(page);
  expect(await readRing(accept)).toEqual(rowRing);
  expect(await readRing(suggestion)).toEqual(trace);

  await page.locator("#h").click();
  await expect(page.locator("[data-lf-question]")).toHaveCount(0);

  await page.locator("#live-question .lf-options-write leaf-text").click();
  await expect(question).toHaveAttribute("data-lf-question", "1");

  await page.locator("#lq-token .lf-pick").click();
  await expectQuestionsAnswered(page, "2/5");
  await expect(page.locator("[data-lf-question]")).toHaveCount(0);
  await expect(page.locator("#lq-token .lf-pick")).toBeFocused();

  const toggle = page.locator(".lf-fp-leaf");
  await tabOnto(toggle);
  expect(await readRing(toggle)).toEqual(rowRing);
});

test("panel thread and Questions card represent their ask and answer it with digits", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(STORE_ASK_PAGE);
  const doneId = await seedAnsweredAskThread(
    served.baseUrl,
    served.pageDir,
    "A question about the store (done)",
    isolatedSession.env,
    { resolved: true },
  );
  const openId = await seedAnsweredAskThread(
    served.baseUrl,
    served.pageDir,
    "A question about the store (open)",
    isolatedSession.env,
  );

  await openPage(page, served.url);
  await resized(page, 1400, 900);
  const ask = page.locator("#store-ask");
  const card = page.locator(".lf-margin-preview");

  await test.step("Questions card rings the ask and answers with a digit", async () => {
    await openQuestions(page);
    const workCard = page.locator(".lf-fp-work-item[data-lf-key='widget:store']");
    await workCard.focus();
    await expect(ask).toHaveAttribute("data-lf-question", "1");
    await page.keyboard.press("1");
    await expect(page.locator("#store-redis")).toHaveAttribute("selected", "");
    await page.keyboard.press("Escape");
    await panelSettled(page, false);
  });

  await test.step("open and resolved panel threads keep the ask ringed and route digits only outside the reply box", async () => {
    await threadsInPanel.call("choose", page);
    await openThreads(page);
    const info = await threadReading.call("threadRow", page, openId);
    expect(info).not.toBeNull();
    const row = page.locator(`.lf-fp-thread[data-lf-key="${info!.key}"]`);
    await row.focus();
    await page.keyboard.press("Enter");
    await panelSettled(page, true, "thread");
    await expect(page.locator(PANEL_REPLY)).toBeFocused();
    await expect(ask).toHaveAttribute("data-lf-question", "1");

    await page.keyboard.press("Escape");
    await expect(
      page.locator(`.lf-fp-view[data-lf-thread="${openId}"]`),
    ).toBeFocused();
    await rendered(page);
    await expect(card).toBeHidden();
    await page.keyboard.press("Escape");
    await panelSettled(page, false);
    await expect(card).toBeHidden();

    const doneView = await openPanelThread(page, doneId);
    await expect(page.locator(PANEL_REPLY)).toBeFocused();
    await expect(ask).toHaveAttribute("data-lf-question", "1");
    await page.keyboard.press("Escape");
    await expect(doneView).toBeFocused();
    await expect(ask).toHaveAttribute("data-lf-question", "1");
    await page.keyboard.press("2");
    await expect(page.locator("#store-cookie")).toHaveAttribute("selected", "");
    await page.keyboard.press("Escape");
    await panelSettled(page, false);

    const openView = await openPanelThread(page, openId);
    const reply = page.locator(PANEL_REPLY);
    await expect(reply).toBeFocused();
    await expect(ask).toHaveAttribute("data-lf-question", "1");
    await page.keyboard.type("3");
    await expect(reply).toHaveJSProperty("value", "3");
    await expect(page.locator("#store-db")).not.toHaveAttribute("selected", "");
    await page.keyboard.press("Escape");
    await expect(openView).toBeFocused();
    await rendered(page);
    await page.keyboard.press("3");
    await expect(page.locator("#store-db")).toHaveAttribute("selected", "");
  });
});

test("coarse pointer opening a thread about an ask stands in its view and rings the ask", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(STORE_ASK_PAGE);
  const openId = await seedAnsweredAskThread(
    served.baseUrl,
    served.pageDir,
    "A question about the store",
    isolatedSession.env,
  );
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await openPage(page, served.url);
  expect(
    await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
  ).toBe(true);

  const view = await openPanelThread(page, openId);
  await expect(view).toBeFocused();
  await expect(page.locator("#store-ask")).toHaveAttribute("data-lf-question", "1");
});

test("Escape lets go of current location on scrolling, short, and Page Map-addressed pages", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  const comment = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "Check this wording before accepting it.",
    anchor: { element: "sug-refill" },
  });
  await answerComment(served.pageDir, comment.id, "Noted.", isolatedSession.env);

  await openPage(page, served.url);
  await page.keyboard.press("q");
  await expect(
    page.locator("#live-question-decision[data-lf-question]"),
  ).toHaveCount(1);

  await page.keyboard.press("?");
  await expect(
    page.locator(
      '.lf-command-reference [role=option][data-lf-command="navigation.release"]',
    ),
  ).toContainText("Let go");
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-command-reference")).toHaveCount(0);
  await expect(
    page.locator("#live-question-decision[data-lf-question]"),
  ).toHaveCount(1);

  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-lf-question]")).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

  await page.keyboard.press("q");
  await expect(page.locator("#live-question-decision")).toBeFocused();
  await page.keyboard.press("q");
  await expect(page.locator("#sug-refill[data-lf-question]")).toHaveCount(1);
  const walkedItem = page.locator('[data-lf-margin-for="sug-refill"]');
  await expect(page.locator(".lf-margin-preview")).toContainText("Check this wording");
  await expect(walkedItem.locator(":scope > .lf-margin-options")).toBeVisible();

  await page.keyboard.press("q");
  await expect(page.locator("#t-baffles-decision[data-lf-question]")).toHaveCount(1);
  await expect(walkedItem.locator(":scope > .lf-margin-more")).toBeVisible();
  await expect(walkedItem.locator(":scope > .lf-margin-options")).toBeHidden();

  await resized(page, 1200, 2400);
  expect(
    await page.evaluate(
      () =>
        document.scrollingElement!.scrollHeight >
        document.scrollingElement!.clientHeight,
    ),
  ).toBe(false);
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

  await sending(page, "the addressed suggestion's acceptance", async () => {
    await page.keyboard.press("g");
    const code = await addressCode(page, "Margin entry", "sug-refill", "accept");
    await page.keyboard.type(code);
  });
  await expect(page.locator("#sug-refill lf-new")).toBeVisible();
  await expect(page.locator("#sug-refill lf-old")).toBeHidden();
  expect(
    await page.evaluate(() =>
      Boolean(document.activeElement?.closest('[data-lf-margin-for="sug-refill"]')),
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
});

test("question walk follows registry declarations when awaits is removed", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  const registry = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "browser", "registry.json"), "utf8"),
  ) as Record<string, Record<string, unknown>>;
  const suggestion = structuredClone(registry["lf-suggestion"]!);
  delete suggestion["awaits"];
  delete (suggestion["attributes"] as { properties: Record<string, unknown> })
    .properties["resolves"];

  const pageRegistryDir = path.join(served.pageDir, "page");
  fs.mkdirSync(pageRegistryDir, { recursive: true });
  fs.writeFileSync(
    path.join(pageRegistryDir, "registry.json"),
    JSON.stringify({ "lf-suggestion": suggestion }),
    "utf8",
  );
  await served.publish(
    2,
    fs.readFileSync(path.join(served.pageDir, "index.html"), "utf8"),
    "capture the declaration change",
  );

  await openPage(page, served.baseUrl);
  await expectQuestionsAnswered(page, "1/4");
  await expectPanelOffers(page, "blanket:accept", false);

  for (const expected of [
    "live-question-decision",
    "t-baffles-decision",
    "t-bath-decision",
  ]) {
    await page.keyboard.press("q");
    await expect(page.locator(`#${expected}`)).toHaveAttribute("data-lf-question", "1");
  }
});
