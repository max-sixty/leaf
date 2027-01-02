/** Where a thread opens from the margin, which card or panel shows it, and how each
 *  press the user makes is taken off again. */
import type { Page } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import type * as MarginOpeningThreads from "../../../in_page/margin_opening_threads.ts";
import {
  appendAgentReply,
  appendComment,
  commentNote,
  commentOn,
  openQuestions,
  openThreads,
  PANEL_THREAD,
  panelField,
  readEdges,
  textField,
  ticked,
  undo,
  userComment,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE, QUESTION_PAGE, SUGGESTION_PAGE } from "../../harness/pages.ts";
import { currentLocationRing } from "../../harness/rings.ts";
import { leafPage, runLeaf, type ServedPage } from "../../harness/serve.ts";
import { SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import {
  compareWith,
  expectNear,
  expectNearObject,
  marginsLaidOut,
  openNewPage,
  openPage,
  PANEL,
  panelSettled,
  pressVisible,
  rendered,
  resized,
  scrollSettled,
  sending,
  tabOnto,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { drainBrowserErrors } from "../../harness/watches.ts";
import { fieldPress } from "../drafts/helpers.ts";
import { executableRevision } from "../projection/helpers.ts";
import { cardAtRest, markerFor } from "../threads/support.ts";
import {
  ACTION_ON_QUESTION,
  ACTION_PAGE,
  COMMENT_ON_QUESTION,
  COMMENT_ON_SUGGESTION,
  LONG_THREAD,
  LONG_THREAD_PAGE,
  LONG_THREAD_ROOT,
  openPageMap,
  PARAGRAPH_ON_QUESTION,
  putCardAway,
  readCardOutline,
} from "./helpers.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const openingThreads = inPage<typeof MarginOpeningThreads>(
  "tests/in_page/margin_opening_threads.js",
);

const HIDDEN_TAB_PAGE = leafPage(
  "a thread in a closed tab",
  `
  <lf-tabs id="views">
    <lf-tab id="view-open" label="Open"><p>The tab the page opens on.</p></lf-tab>
    <lf-tab id="view-closed" label="Closed">
      <p id="closed-words">Words in the tab the page does not open on.</p>
    </lf-tab>
  </lf-tabs>`,
);

const SEASONS_PAGE = leafPage(
  "a thread in each of two tabs",
  `
  <lf-tabs id="seasons">
    <lf-tab id="summer" label="Summer">
      <p id="summer-words">Summer sailings leave from the north steps.</p>
    </lf-tab>
    <lf-tab id="winter" label="Winter">
      <h3 id="winter-head">The winter timetable</h3>
      <p id="winter-words">Winter sailings leave when the captain says so.</p>
      <lf-group id="boat" label="Which boat?"><h3>Which boat?</h3><lf-options id="boats">
        <lf-option id="ferry" label="Ferry">The ferry</lf-option>
        <lf-option id="launch" label="Launch">The launch</lf-option>
      </lf-options></lf-group>
    </lf-tab>
  </lf-tabs>`,
);

const LONG_STRIP_PAGE = leafPage(
  "a thread in the closed tab of a long strip",
  `
  <lf-tabs id="views">
    <lf-tab id="view-open" label="The open tab"><p id="open-words">Words.</p></lf-tab>` +
    Array.from(
      { length: 8 },
      (_, n) =>
        `<lf-tab id="view-${n}" label="Another long tab name ${n}"><p>Tab ${n}.</p></lf-tab>`,
    ).join("") +
    `
    <lf-tab id="view-last" label="The last tab"><p id="last-words">Words.</p></lf-tab>
  </lf-tabs>
  <p id="hidden-words" hidden>Words the page hides.</p>
  <p id="unseen-words" style="visibility: hidden">Words the page leaves unseen.</p>`,
);

const FRAMED_PAGE = leafPage(
  "a commented frame",
  `
<p id="lead">Before the frame. <button id="before">Before</button></p>
<figure id="phone"><figcaption>Proposed</figcaption>
  <iframe title="The phone" srcdoc="<button>Basket</button>"></iframe></figure>`,
);

const MOVED_WORDS = '<p id="moved-words">Words a revision moves.</p>';
const MOVED_PASSAGE_PAGE = leafPage(
  "a passage a revision moves into a closed tab",
  `
  <lf-tabs id="views">
    <lf-tab id="view-open" label="Open">${MOVED_WORDS}</lf-tab>
    <lf-tab id="view-closed" label="Closed"><p id="other-words">Other words.</p></lf-tab>
  </lf-tabs>`,
);
const MOVED_TO_CLOSED_TAB = MOVED_PASSAGE_PAGE.replace(MOVED_WORDS, "").replace(
  '<p id="other-words">Other words.</p>',
  `<p>Other words.</p>${MOVED_WORDS}`,
);
const MOVED_AS_TABS_ARE_RENAMED = MOVED_TO_CLOSED_TAB.replaceAll(
  "view-open",
  "view-next",
).replaceAll("view-closed", "view-earlier");
const MOVED_TO_CLOSED_FOLD = MOVED_PASSAGE_PAGE.replace(
  MOVED_WORDS,
  `<details><summary>Earlier</summary>${MOVED_WORDS}</details>`,
);
const MOVED_TO_NEW_TABS = MOVED_PASSAGE_PAGE.replace(
  MOVED_WORDS,
  `<lf-tabs id="rounds"><lf-tab id="round-2" label="Second"><p>New words.</p></lf-tab>` +
    `<lf-tab id="round-1" label="First">${MOVED_WORDS}</lf-tab></lf-tabs>`,
);

const REWORDED_PAGE = leafPage(
  "words a revision rewords",
  `
  <section id="plan">
    <h2>Plan</h2>
    <p>Manual review first. Then a staged rollout.</p>
  </section>
`,
);

const FIELDS_PAGE = leafPage(
  "fields",
  `
<h1 id="h">Empty state</h1>
<section id="tune">
  <h2>Tune it</h2>
  <p><label>Heading <input id="heading" type="number" value="24"></label></p>
  <p><label>Text <input id="text" type="number" value="15"></label></p>
  <p><label>Space <input id="space" type="number" value="80"></label></p>
</section>
<p><button id="after" type="button">After</button></p>
`,
);

const THREE_THREADS_PAGE = leafPage(
  "Three threads on two passages",
  '<div style="height: 20vh"></div>' +
    '<p id="gutters">Decide the gutters.</p>' +
    '<div style="height: 160px"></div>' +
    '<p id="lines">Review the open questions.<br><br><br><br><br><br><br><br>' +
    "Settle the release date.</p>" +
    '<div style="height: 200vh"></div>',
);

const CELL_TARGET_PAGE = leafPage(
  "a comment in a table's last column",
  `
<h1 id="t">Phases</h1>
<p id="before">A paragraph above the table.</p>
<table id="phases">
<thead><tr><th>Phase</th><th>Contents</th><th>Choice</th></tr></thead>
<tbody>
<tr id="phase-1"><td>1</td><td>Maintainer instructions rewritten, with every section read again against the code it describes and each stale passage cut.</td><td>Committed</td></tr>
<tr id="phase-2"><td>2</td><td>Agent instructions rewritten.</td><td tabindex="0">Delivery depth</td></tr>
</tbody>
</table>
`,
);

interface WatchPanelWindow extends Window {
  panelThreads?: (string | undefined)[];
}

function watchPanelThreads(page: Page): Promise<void> {
  return page.evaluate(() => {
    const win = window as WatchPanelWindow;
    win.panelThreads = [];
    new MutationObserver(() => {
      const drawn = document.querySelector<HTMLElement>(
        '.lf-fp-view[data-lf-route="thread"]',
      );
      if (drawn) win.panelThreads!.push(drawn.dataset["lfThread"]);
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
}

const readPanelThreads = (page: Page) =>
  page.evaluate(() => (window as WatchPanelWindow).panelThreads);

async function answeredComment(
  served: ServedPage,
  text: string,
  anchor: Readonly<Record<string, unknown>>,
): Promise<string> {
  const root = await appendComment(served, text, { anchor });
  await appendAgentReply(served, root, "Noted.", { responds: root });
  return root;
}

/** Escape from the card, onto the control `back` the user commented from, else nothing. */
async function leaveCard(page: Page, back = page.locator("body")): Promise<void> {
  const preview = page.locator(".lf-margin-preview");
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(back).toBeFocused();
}

async function seededThread(
  page: Page,
  served: ServedPage,
  passage: string,
): Promise<{ readonly id: string }> {
  await page.locator(passage).click({ clickCount: 3 });
  await page.locator(".lf-response-control").click();
  await page.keyboard.type(`A thread on ${passage}.`);
  await sending(page, `the comment on ${passage}`, () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const sent = (await served.readEvents()).at(-1)!;
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  await leaveCard(page);
  return { id: String(sent["id"]) };
}

test("a spilled thread opens the full thread without a hidden anchor", async ({
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE, { events: [COMMENT_ON_SUGGESTION] });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await openingThreads.call("offerDetails", page);
  const item = page.locator('[data-lf-margin-for="sug-refill"]');
  await expect(
    item.locator('.lf-margin-reading-option[data-lf-kinds="comment"]'),
  ).toBeVisible();
  const deadline = Date.now() + SERVED_TIMEOUT_MS;
  while (
    !(await item.evaluate(
      (cluster) =>
        Boolean(cluster.querySelector(".lf-margin-spill")?.checkVisibility()) &&
        !cluster
          .querySelector('.lf-margin-reading-option[data-lf-kinds="comment"]')
          ?.checkVisibility(),
    ))
  ) {
    expect(Date.now(), "the thread never spilled as peers were added").toBeLessThan(
      deadline,
    );
    await openingThreads.call("growDetails", page);
    await rendered(page);
  }
  await item.locator(".lf-margin-spill").click();
  const dialog = page.locator(".lf-page-map-dialog");
  await dialog.getByRole("button", { name: /^Open thread:/ }).click();
  await expect(dialog).toBeHidden();
  await expect(
    item.locator('.lf-margin-reading-option[data-lf-kinds="comment"]'),
  ).toBeVisible();
  const threadId = String(
    (await served.readEvents()).find((e) => e["text"] === COMMENT_ON_SUGGESTION.text)![
      "id"
    ],
  );
  const thread = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${threadId}"]`,
  );
  await expect(thread.locator("leaf-text")).toBeFocused();
  await expect(thread).toContainText(COMMENT_ON_SUGGESTION.text);
  await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /.*/);
});

test("Page Map opens a thread anchored to a drawn zero-area SVG line", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "Chromium gives a horizontal SVG line a zero-height box; Firefox includes the stroke",
  );
  const source = leafPage(
    "Horizontal line comment",
    `
<h1>Review this diagram</h1>
<svg width="320" height="120" viewBox="0 0 320 120" role="img"
     aria-label="A horizontal line">
  <line id="hline" x1="10" y1="60" x2="310" y2="60"
        stroke="currentColor" stroke-width="8" />
</svg>
`,
  );
  const served = await serve(source, {
    events: [commentOn("hline", "Check this line.")],
  });
  await openPage(page, served.url);
  await marginsLaidOut(page);

  const line = page.locator("#hline");
  expect(await line.evaluate((node) => node.getBoundingClientRect().height)).toBe(0);
  expect(await line.evaluate((node) => node.checkVisibility())).toBe(true);
  const dialog = await openPageMap(page);
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: "Open thread: Check this line.", exact: true })
    .click();
  await rendered(page);

  const preview = page.locator(".lf-margin-preview");
  await expect(preview).toBeVisible();
  const threadId = String(
    (await served.readEvents()).find((e) => e["text"] === "Check this line.")!["id"],
  );
  const thread = preview.locator(`.lf-page-thread[data-lf-thread="${threadId}"]`);
  await expect(thread.locator("leaf-text")).toBeFocused();
  await expect(thread).toContainText("Check this line.");
});

test("a Page Map row opens a thread where every opening does", async ({
  browser,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE, {
    events: [commentOn("bracket", "Worth a look.")],
  });
  for (const how of ["press", "key"] as const) {
    await test.step(how, async () => {
      const page = await openNewPage(browser, served.url);
      await marginsLaidOut(page);
      const dialog = await openPageMap(page);
      const row = dialog.getByRole("button", {
        name: "Open thread: Worth a look.",
        exact: true,
      });
      if (how === "press") {
        await row.click();
      } else {
        await row.focus();
        await page.keyboard.press("Enter");
      }
      const thread = page.locator(".lf-margin-preview .lf-page-thread");
      await expect(thread).toContainText("Worth a look.");
      await expect(
        how === "press" ? thread.locator("leaf-text") : thread,
      ).toBeFocused();
    });
  }
});

test("a secondary thread keeps card ownership through membership and posture", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE, {
    events: [commentOn("how-cap", "First thread at this target.")],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await openingThreads.call("offerAction", page);
  const item = page.locator('[data-lf-margin-for="how-cap"]');
  const marker = item.locator(":scope > .lf-margin-marker");
  const more = item.locator(":scope > .lf-margin-more");
  const options = item.locator(":scope > .lf-margin-options");
  const thread = options.locator('.lf-margin-reading-option[data-lf-kinds="comment"]');
  await thread.evaluate((node) => {
    (node as HTMLElement).dataset["stableProof"] = "same-thread-button";
  });
  await thread.click();
  await expect(page.locator(".lf-margin-preview")).toBeVisible();
  await expect(thread).toHaveAttribute("aria-expanded", "true");
  await page.mouse.move(0, 0);

  await thread.focus();
  await openingThreads.call("showPrimary", page, false);
  await expect(marker).toBeVisible();
  await expect(marker).toBeFocused();
  await expect(marker).toHaveAttribute("aria-controls", "lf-margin-preview");
  await expect(marker).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".lf-margin-preview")).toBeVisible();

  await openingThreads.call("showPrimary", page, true);
  await expect(options).toBeVisible();
  await expect(thread).toBeFocused();
  await expect(thread).toHaveAttribute("aria-expanded", "true");
  await thread.evaluate((node) => {
    (node as HTMLElement).dataset["stableProof"] = "same-thread-button";
  });

  const second = await served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Claude",
    revision: 1,
    text: "Second thread joined while the first card was open.",
    anchor: { element: "how-cap" },
  });
  await told(page);
  await expect(thread).toHaveAttribute("data-stable-proof", "same-thread-button");
  await expect(thread.locator(".lf-badge-count")).toHaveText("2");
  await expect(page.locator(".lf-margin-thread")).toHaveCount(1);
  await expect(page.locator(".lf-margin-preview-position")).toHaveText("1/2");
  await expect(thread).toHaveAttribute("aria-expanded", "true");

  await resized(page, 1207, 900);
  await expect(page.locator(".lf-margin-preview")).toBeVisible();
  await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /.*/);
  await expect(thread).toHaveAttribute("aria-controls", "lf-margin-preview");
  await expect(thread).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );

  await resized(page, 1440, 900);
  await expect(thread).toHaveAttribute("aria-controls", "lf-margin-preview");
  await expect(thread).toHaveAttribute("aria-expanded", "false");
  await expect(options).toBeVisible();
  await expect(more).toBeHidden();
  await expect(thread).toHaveAttribute("data-stable-proof", "same-thread-button");
  await thread.click();
  await expect(page.locator(".lf-margin-preview")).toBeVisible();
  await expect(thread).toHaveAttribute("aria-expanded", "true");
  await page.mouse.move(0, 0);
  await expect(page.locator(".lf-margin-preview leaf-text")).toBeFocused();
  await page.keyboard.press("Escape");
  await leaveCard(page);
  await expect(thread).toHaveAttribute("aria-expanded", "false");

  await openingThreads.call("addPeers", page);
  await expect(options).toBeHidden();
  await (await commentNote(page, "#how-cap")).press("Enter");
  await expect(options).toBeVisible();
  expect(await openingThreads.call("openThread", page, second.id, "travel")).toBe(true);
  await expect(options).toBeVisible();
  await expect(thread).toHaveAttribute("aria-expanded", "true");
  await page.locator(".lf-margin-preview-close").click();
  await expect(options).toBeHidden();
});

test("opening a thread reveals its closed tab", async ({ browser, serve }) => {
  const served = await serve(HIDDEN_TAB_PAGE, {
    events: [commentOn("closed-words")],
  });
  for (const [label, route] of [
    ["where-the-user-stands", "stay"],
    ["traveling", "travel"],
  ] as const) {
    await test.step(label, async () => {
      const page = await openNewPage(browser, served.url);
      await resized(page, 1440, 900);
      await expect(page.locator("#view-closed")).toBeHidden();
      expect(await openingThreads.call("openThread", page, "closed-words", route)).toBe(
        true,
      );
      await expect(page.locator("#closed-words")).toBeVisible();
      await expect(page.locator(".lf-margin-preview")).toBeVisible();
    });
  }
});

test("going on from a card into another tab leaves its thread behind", async ({
  browserName,
  page,
  serve,
}) => {
  const answer = {
    kind: "reply" as const,
    author: "agent" as const,
    agent: "Claude",
    revision: 1,
  };
  const served = await serve(SEASONS_PAGE, {
    events: [
      { ...commentOn("summer-words"), id: "summer01" },
      { ...answer, parent: "summer01", text: "Not [winter](#winter-head)." },
      { ...commentOn("winter-words"), id: "winter01" },
      { ...answer, parent: "winter01", text: "Which captain?", question: true },
    ],
  });
  await openPage(page, served.url);
  await watchPanelThreads(page);
  const card = page.locator(".lf-margin-preview");
  const summer = card.locator(
    '.lf-page-thread[data-lf-thread="summer01"]:focus-within',
  );
  const winter = card.locator(
    '.lf-page-thread[data-lf-thread="winter01"]:focus-within',
  );
  const heading = page.locator("#winter-head:focus");
  const question = page.locator("#boat:focus");

  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };

  const allWays: Array<
    readonly [string, () => Promise<void>, typeof summer, readonly (typeof summer)[]]
  > = [
    [
      "Back from there",
      async () => {
        await press("t");
        await expect(winter).toBeVisible();
        await page.goBack();
      },
      summer,
      [],
    ],
    ["t", () => press("t"), winter, [summer]],
    ["Shift+t", () => press("Shift+t"), winter, [summer]],
    ["q", () => press("q"), winter, [summer]],
    ["the Next press", () => fieldPress(page).click(), winter, [summer]],
    [
      "a link to the thread",
      () =>
        page.evaluate(() => {
          location.hash = "#thread=winter01";
        }),
      winter,
      [summer],
    ],
    [
      "a link to a heading",
      async () => {
        await summer.getByRole("link", { name: "winter" }).focus();
        await press("Enter");
      },
      heading,
      [summer],
    ],
    ["Shift+q to a question", () => press("Shift+q"), question, [winter, summer]],
    [
      "Shift+q to a question, from the page",
      () => press("g", "p", "Shift+q"),
      question,
      [winter, summer],
    ],
    [
      "a row of Threads",
      async () => {
        await press("g", "Shift+t");
        await page.locator('.lf-fp-thread[data-lf-key="winter01"]').press("Enter");
        await expect(textField(winter)).toBeFocused();
        await press("Escape");
      },
      winter,
      [summer],
    ],
    [
      "t, with a reply typed",
      async () => {
        await press("c");
        await expect(textField(summer)).toBeFocused();
        await page.keyboard.type("On the hour");
        await press("Escape", "t");
      },
      winter,
      [summer],
    ],
  ];
  // WebKit puts focus on the tab's panel after the return, which closes the card.
  const ways = browserName === "webkit" ? allWays.slice(1) : allWays;

  await press("t");
  for (const [way, go, landing, back] of ways) {
    await test.step(way, async () => {
      await expect(summer).toBeVisible();
      await go();
      await expect(landing).toBeInViewport();
      expect(await readPanelThreads(page)).toEqual([]);
      for (const thread of back) {
        await press("Shift+t");
        await expect(thread).toBeVisible();
      }
    });
  }
  await expect(textField(summer)).toHaveJSProperty("value", "On the hour");
  drainBrowserErrors(page, { code: "words-left-screen", words: "On the hour" });
});

test("a search into another tab leaves the open thread behind", async ({
  page,
  serve,
}) => {
  const served = await serve(SEASONS_PAGE, {
    events: [
      { ...commentOn("summer-words"), id: "summer01" },
      { ...commentOn("winter-words"), id: "winter01" },
    ],
  });
  await openPage(page, served.url);
  await watchPanelThreads(page);
  const summer = page.locator(
    '.lf-margin-preview .lf-page-thread[data-lf-thread="summer01"]',
  );
  const winter = page.locator(
    '.lf-margin-preview .lf-page-thread[data-lf-thread="winter01"]',
  );
  const status = page.locator(".lf-page-search-status");
  await page.keyboard.press("t");
  await expect(summer).toBeVisible();
  await page.keyboard.press("/");
  await page.keyboard.type("sailings");
  await expect(status).toHaveText("1 of 2");
  await rendered(page);
  await expect(summer).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(status).toHaveText("2 of 2");
  await expect(page.locator("#winter-words")).toBeInViewport();
  await expect(summer).toBeHidden();
  await rendered(page);
  expect(await readPanelThreads(page)).toEqual([]);
  await page.keyboard.press("Enter");
  await page.keyboard.press("t");
  await expect(winter).toBeVisible();
  expect(await readPanelThreads(page)).toEqual([]);
});

test(
  "a change walked to in another tab leaves the open thread behind",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(SEASONS_PAGE, { events: [commentOn("summer-words")] });
    await openPage(page, served.baseUrl);
    const changed = SEASONS_PAGE.replace("when the captain says so", "at noon");
    await served.publish(2, changed, "Winter leaves at noon");
    await waitForRevision(page, 2);
    await compareWith(page, 1);
    // `h` does nothing while the comparison it walks is still loading.
    await expect(page.locator(".lf-fp-field .lf-stops")).toHaveAttribute(
      "aria-label",
      "1 change since v1",
    );
    await watchPanelThreads(page);
    const card = page.locator(".lf-margin-preview");
    await page.locator('[data-lf-margin-for="summer-words"] .lf-margin-marker').click();
    await expect(textField(card)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card).toBeVisible();
    await page.keyboard.press("h");
    await expect(page.locator("#winter-words")).toBeFocused();
    await expect(page.locator("#winter-words")).toBeInViewport();
    await expect(card).toBeHidden();
    await rendered(page);
    expect(await readPanelThreads(page)).toEqual([]);
  },
);

test("a search into another tab keeps an unsent reply at hand", async ({
  page,
  serve,
}) => {
  const served = await serve(SEASONS_PAGE, {
    events: [commentOn("summer-words")],
  });
  await openPage(page, served.url);
  await page.keyboard.press("t");
  await page.keyboard.press("c");
  await page.keyboard.type("On the hour");
  await page.keyboard.press("Escape");
  await page.keyboard.press("/");
  await page.keyboard.type("captain");
  await expect(page.locator("#winter-words")).toBeInViewport();
  await expect(page.locator(PANEL_THREAD)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(textField(page.locator(PANEL), { name: /^Reply/ })).toHaveJSProperty(
    "value",
    "On the hour",
  );
  drainBrowserErrors(page, { code: "words-left-screen", words: "On the hour" });
});

test("on a phone, hidden passages open in the panel and Show on page keeps the thread open while revealing its passage", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_STRIP_PAGE, {
    events: [
      commentOn("open-words"),
      commentOn("last-words"),
      commentOn("hidden-words"),
      commentOn("unseen-words"),
    ],
  });

  await test.step("hidden or unrevealed passages open in the panel", async () => {
    const page = await openNewPage(browser, served.url);
    await resized(page, 390, 844);
    expect(
      await openingThreads.call("openThread", page, "last-words", "stay unscrolled"),
    ).toBe(true);
    await expect(page.locator(PANEL)).toHaveAttribute("data-lf-open", /.+/);
    await expect(page.locator("#view-last")).toBeHidden();
    for (const section of ["hidden-words", "unseen-words"] as const) {
      expect(
        await openingThreads.call("openThread", page, section, "stay"),
        section,
      ).toBe(true);
    }
  });

  await test.step("Show on page keeps the thread open and reveals the passage", async () => {
    const page = await openNewPage(browser, served.url);
    await resized(page, 390, 844);
    const marker = markerFor(page, "open-words");
    await marker.click();
    const view = page.locator(".lf-fp-view");
    await expect(view.locator(".lf-page-thread")).toBeVisible();
    await page.locator(".lf-fp-work-page").click();
    await expect(view.locator(".lf-page-thread")).toBeVisible();
    await expect(page.locator("#open-words")).toBeInViewport();
  });
});

test("a thread in view opens and leaves the side list", async ({ page, serve }) => {
  const served = await serve(
    LONG_STRIP_PAGE.replace('id="views"', 'id="views" list="side"'),
    { events: [commentOn("open-words")] },
  );
  await openPage(page, served.url);
  await resized(page, 1000, 240);
  const tabs = page.locator("#views").getByRole("tab");
  await tabs.last().scrollIntoViewIfNeeded();
  await expect(tabs.first()).not.toBeInViewport();
  const stood = await tabs.last().boundingBox();
  expect(await openingThreads.call("openThread", page, "open-words", "stay")).toBe(
    true,
  );
  await expect(page.locator(".lf-page-thread").first()).toBeVisible();
  expect(await tabs.last().boundingBox()).toEqual(stood);
});

test(
  "a press inside a commented frame opens no card",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(FRAMED_PAGE, { events: [commentOn("phone")] });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const card = page.locator(".lf-margin-preview");
    const frame = page.locator("#phone iframe");
    await page.frameLocator("#phone iframe").getByRole("button").click();
    await expect(frame).toBeFocused();
    await rendered(page);
    expect(await card.isHidden()).toBe(true);

    await page.locator("#before").click();
    await page.keyboard.press("Tab");
    await expect(frame).toBeFocused();
    await expect(card).toBeVisible();
  },
);

test("a card open across a revision opens where its passage stands", async ({
  browser,
  serve,
}) => {
  const drawn = MOVED_PASSAGE_PAGE.replace("Other words.", "Revised words.");
  // A revision opens a fold, or tabs it adds, round its card's passage. It leaves the user
  // on their tab of tabs they had while that tab stands, and a reload opens nothing.
  for (const [installation, passage, revision, stays] of [
    ["in-place", "drawn", drawn, true],
    ["in-place", "in-a-closed-fold", MOVED_TO_CLOSED_FOLD, true],
    ["in-place", "in-new-tabs", MOVED_TO_NEW_TABS, true],
    ["in-place", "in-a-closed-tab", MOVED_TO_CLOSED_TAB, false],
    ["in-place", "in-renamed-tabs", MOVED_AS_TABS_ARE_RENAMED, true],
    ["fresh", "drawn", drawn, true],
    ["fresh", "in-a-closed-tab", MOVED_TO_CLOSED_TAB, false],
  ] as const) {
    await test.step(`${installation} / ${passage}`, async () => {
      const served = await serve(MOVED_PASSAGE_PAGE, {
        events: [commentOn("moved-words")],
      });
      const page = await openNewPage(browser, served.baseUrl);
      await resized(page, 1440, 900);
      expect(await openingThreads.call("openThread", page, "moved-words", "stay")).toBe(
        true,
      );
      const card = page.locator(".lf-margin-preview");
      await expect(card).toBeVisible();
      await page.locator(".lf-margin-preview-close").focus();
      const revised =
        installation === "fresh" ? executableRevision(revision, "fresh") : revision;
      const firstDocument = await page.evaluate(() => performance.timeOrigin);
      await served.publish(2, revised, "Revise it");
      await waitForRevision(page, 2);
      expect(
        (await page.evaluate(() => performance.timeOrigin)) !== firstDocument,
      ).toBe(installation === "fresh");
      if (stays) {
        await expect(page.locator("#moved-words")).toBeVisible();
        await expect(card).toBeVisible();
        await expect(page.locator(".lf-margin-preview-close")).toBeFocused();
        await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
      } else {
        await expect(
          page.locator(PANEL).getByRole("button", { name: "Close", exact: true }),
        ).toBeFocused();
        await expect(page.locator("#view-closed")).toBeHidden();
        await expect(card).toBeHidden();
        await expect(
          page.locator(PANEL_THREAD).locator(".lf-thread-quote-head"),
        ).toHaveText("§ paragraph · Words a revision moves.");
      }
    });
  }
});

test(
  "a revision hiding an open card's passage keeps the user on the message control they were on",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(MOVED_PASSAGE_PAGE, {
      events: [commentOn("moved-words")],
    });
    await openPage(page, served.baseUrl);
    await resized(page, 1440, 900);
    expect(await openingThreads.call("openThread", page, "moved-words", "stay")).toBe(
      true,
    );
    const card = page.locator(".lf-margin-preview");
    await expect(card).toBeVisible();
    const link = card.locator(".lf-msg .lf-msg-link").first();
    await link.focus();
    await expect(link).toBeFocused();
    await served.publish(2, MOVED_TO_CLOSED_TAB, "Revise it");
    await waitForRevision(page, 2);
    await expect(card).toBeHidden();
    await expect(
      page.locator(`${PANEL_THREAD} .lf-msg .lf-msg-link`).first(),
    ).toBeFocused();
  },
);

test("a card quotes the words a revision rewrote under its head line", async ({
  browser,
  serve,
}) => {
  for (const reader of ["beside", "in-card"] as const) {
    await test.step(reader, async () => {
      const served = await serve(REWORDED_PAGE, {
        events: [commentOn("plan", "A comment on this.", "Manual review first.")],
      });
      const page = await openNewPage(browser, served.baseUrl);
      await resized(page, 1440, 900);
      const card = page.locator(".lf-margin-preview");
      const thread = card.locator(".lf-page-thread");
      if (reader === "in-card") {
        await page.keyboard.press("t");
        await expect(thread).toBeFocused();
      } else {
        expect(await openingThreads.call("openThread", page, "plan", "stay")).toBe(
          true,
        );
      }
      const head = card.locator(".lf-thread-quote-head");
      await expect(card.locator(".lf-msg").first()).toBeVisible();
      await expect(head).toBeHidden();

      await served.publish(
        2,
        REWORDED_PAGE.replace("Manual review first.", "Automatic review first."),
        "Reword the plan",
      );
      await waitForRevision(page, 2);
      await expect(card).toBeVisible();
      if (reader === "in-card") {
        await expect(thread).toBeFocused();
        const ring = await currentLocationRing(page);
        expect(ring, "no location ring on card").toBeTruthy();
        expect(ring!.who).toContain("lf-margin-preview-card");
      }
      await expect(head.locator(".lf-quote-label")).toHaveText("Changed");
      await expect(head.locator(".lf-thread-quote")).toHaveText("Manual review first.");
      await rendered(page);
      const [actions, quote, opening] = [
        (await card.locator(".lf-margin-thread-controls").boundingBox())!,
        (await head.boundingBox())!,
        (await card.locator(".lf-msg").first().locator(".lf-msg-head").boundingBox())!,
      ];
      expect(actions.y + actions.height).toBeLessThanOrEqual(quote.y);
      expect(quote.y + quote.height).toBeLessThanOrEqual(opening.y);
    });
  }
});

test("an answer comes back beside the words its reply quotes, unless the user is writing", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const fares = "<p>Tickets cost four pounds.</p>";
  const said = "The ferry leaves at nine on weekdays.";
  const merged = "One fare now covers every boat.";
  const sailings = (body: string) =>
    leafPage("sailings", `<h1>Sailings</h1><p>Boats follow the tide.</p>${body}`);
  for (const writing of [false, true]) {
    await test.step(writing ? "writing" : "reading", async () => {
      const served = await serve(sailings(`${fares}<p>${said}</p>`), {
        events: [userComment("Is that right?", { element: null, quote: said })],
      });
      const id = String((await served.readEvents()).at(-1)!["id"]);
      const page = await openNewPage(browser, served.baseUrl);
      await resized(page, 1440, 844);
      await page.keyboard.press("t");
      const card = page.locator(".lf-margin-preview");
      const panel = page.locator(".lf-fp-view");
      await expect(card).toBeVisible();
      if (writing) {
        await page.keyboard.press("c");
        await page.keyboard.type("And on Sundays?");
      }

      await served.publish(2, sailings(`<p>${merged}</p>`), "Merge them");
      await waitForRevision(page, 2);
      await expect(panel).toBeVisible();
      await runLeaf(
        [
          "thread",
          "reply",
          served.pageDir,
          id,
          "--quote",
          merged,
          "--done",
          "--text",
          "Merged.",
        ],
        isolatedSession.env,
      );
      await told(page);
      const thread = writing ? panel : card;
      await expect(thread).toContainText("Merged.");
      await expect(writing ? card : panel).toBeHidden();
      if (writing) await expect(panelField(page)).toBeFocused();
      else await expect(card.locator(".lf-quote-label")).toContainText("Changed");
    });
  }
});

for (const began of ["passage", "page"] as const)
  test(`a card being written in stays put as a revision cuts its words and an answer finds them (began on the ${began})`, async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const said = "The ferry leaves at nine on weekdays.";
    const now = "Boats run hourly until dusk.";
    const sailings = (words: string, after = "") =>
      leafPage(
        "sailings",
        `<h1>Sailings</h1><p>Boats follow the tide.</p><p>${words}</p>${"<p>Dogs ride free.</p>".repeat(30)}${after}`,
      );
    const anchor = { element: null, quote: said };
    const id = "e5000001";
    const served = await serve(sailings(said), {
      events:
        began === "passage"
          ? [userComment("Is that right?", anchor, { id })]
          : [
              userComment("When does the ferry leave?", undefined, { id }),
              {
                id: `${id}-a`,
                kind: "reply",
                author: "agent",
                agent: "Agent",
                parent: id,
                responds: id,
                revision: 1,
                text: "At nine.",
                anchor,
              },
            ],
    });
    const page = await openNewPage(browser, served.baseUrl);
    await resized(page, 1440, 844);
    await page.keyboard.press("t");
    await cardAtRest(page);
    const card = page.locator(".lf-margin-preview");
    const field = textField(card);
    await page.keyboard.press("c");
    await page.keyboard.type("And on Sundays?");
    await rendered(page);
    await cardAtRest(page);
    const before = (await field.boundingBox())!;
    const staysPut = async () => {
      await rendered(page);
      await cardAtRest(page);
      expectNear((await field.boundingBox())!.y, before.y, 2);
      await expect(field).toBeFocused();
      await expect(field).toHaveJSProperty("value", "And on Sundays?");
    };

    await served.publish(
      2,
      sailings("Parking is behind the chapel.", `<p>${now}</p>`),
      "Parking",
    );
    await waitForRevision(page, 2);
    if (began === "passage")
      await expect(card.locator(".lf-quote-label")).toContainText(
        "Not on the page now",
      );
    await staysPut();
    await expect(page.locator("[data-lf-traced], [data-lf-mark]")).toHaveCount(0);

    await runLeaf(
      [
        "thread",
        "reply",
        served.pageDir,
        id,
        "--quote",
        now,
        "--done",
        "--text",
        "Moved.",
      ],
      isolatedSession.env,
    );
    await told(page);
    await expect(card).toContainText("Moved.");
    await staysPut();
  });

test("a card in use stays open as a bound file edit cuts its words", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const original =
    "Opening sentence.\n\n" +
    "Keeping conversations shorter lowers cached token reads.\n\n" +
    "Closing sentence lets reads climb.\n";
  const updated = original.replace(
    "Keeping conversations shorter lowers cached token reads.",
    "Labs made large investments to train models at longer context windows.",
  );

  for (const posture of ["replying", "resolved-reply", "reading"] as const) {
    await test.step(posture, async () => {
      const served = await serve(
        leafPage(
          "Live draft review",
          '<h1>Review</h1><lf-text-document id="essay" source="draft" ' +
            'preview="markdown" label="essay.md"></lf-text-document>',
        ),
      );
      await served.setData("draft", original);
      const page = await openNewPage(browser, served.baseUrl);
      await resized(page, 1440, 900);
      const doc = page.locator("#essay");
      const previewTab = doc.getByRole("tab", { name: "Preview", exact: true });
      await expect(previewTab).toHaveAttribute("aria-selected", "true");

      const paragraph = doc.locator(".lf-text-document-preview p", {
        hasText: "Keeping conversations",
      });
      await paragraph.click({ clickCount: 3 });
      await expect(page.locator(".lf-response-control")).toBeVisible();
      await page.locator(".lf-response-control").click();
      await writeField(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Tighten this sentence.",
      );
      await sending(page, "the comment on the markdown preview", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );

      const comment = (await served.readEvents())
        .filter((e) => e.kind === "comment")
        .at(-1)!;
      expect((comment["anchor"] as Record<string, unknown>)["item"]).toBe("preview");
      const card = page.locator(".lf-margin-preview");
      await expect(card).toBeVisible();
      await pressVisible(page, textField(card, { name: "Reply", exact: true }));
      await expect(card.locator("leaf-text")).toBeFocused();

      if (posture === "reading") {
        await page.keyboard.press("Escape");
        await expect(card.locator(".lf-page-thread")).toBeFocused();
      } else {
        await page.keyboard.type("and then think of options for ");
        await expect(card.locator("leaf-text")).toHaveJSProperty(
          "value",
          "and then think of options for ",
        );
        if (posture === "resolved-reply") {
          await served.appendEvent({
            kind: "resolve",
            author: "agent",
            agent: "Codex",
            thread: String(comment["id"]),
          });
          await told(page);
          await expect(card).toBeVisible();
          await expect(card.locator("leaf-text")).toBeFocused();
        }
      }

      await served.setData("draft", updated);
      await told(page);

      await expect(card.locator(".lf-quote-label")).toContainText(
        "Not on the page now",
      );
      await expect(previewTab).toHaveAttribute("aria-selected", "true");
      if (posture === "reading") {
        await expect(card.locator(".lf-page-thread")).toBeFocused();
        return;
      }

      const reply = card.locator("leaf-text");
      await expect(reply).toBeFocused();
      await expect(reply).toHaveJSProperty("value", "and then think of options for ");
      await page.keyboard.type("the next sentence");
      await expect(reply).toHaveJSProperty(
        "value",
        "and then think of options for the next sentence",
      );
      if (posture === "resolved-reply") return;

      await runLeaf(
        [
          "thread",
          "reply",
          served.pageDir,
          String(comment["id"]),
          "--element",
          "essay",
          "--quote",
          "Labs made large investments to train models at longer context windows.",
          "--done",
          "--text",
          "Updated the sentence.",
        ],
        isolatedSession.env,
      );
      await told(page);
      await expect(card).toContainText("Updated the sentence.");
      await expect(reply).toBeFocused();
      await expect(reply).toHaveJSProperty(
        "value",
        "and then think of options for the next sentence",
      );
    });
  }
});

test("non-thread entries raise no preview and design mode retires and suppresses cards", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE, {
    events: [ACTION_ON_QUESTION, COMMENT_ON_QUESTION],
  });
  await openPage(page, served.url);
  const preview = page.locator(".lf-margin-preview");

  await test.step("one information margin entry raises no preview", async () => {
    await resized(page, 1600, 900);
    const status = page.locator('.lf-margin-marker[data-lf-kinds="sent"]');
    await expect(status).not.toHaveAttribute("aria-controls", /.+/);
    await expect(status).not.toHaveAttribute("aria-expanded", /.+/);
    await status.hover();
    await expect(preview).toBeHidden();
    await status.click();
    await expect(preview).toBeHidden();
  });

  await test.step("design mode retires and suppresses the top-layer margin preview", async () => {
    await resized(page, 1440, 900);
    const marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
    await marker.click();
    await expect(preview).toBeVisible();
    await preview.getByRole("button", { name: "Close thread card" }).focus();
    await page.keyboard.press("l");
    await expect(page.locator(".lf-legend-box").first()).toBeAttached();
    await expect(preview).toBeHidden();
    await page.mouse.move(4, 200);
    await focusInPage.call("releaseFocus", page);
    await marker.hover();
    await expect(preview).toBeHidden();
    await focusInPage.call("releaseFocus", page);
    await marker.focus();
    await expect(preview).toBeHidden();
    await page.keyboard.press("Enter");
    await expect(preview).toBeHidden();
    await expect(page.locator(".lf-legend-box").first()).toBeAttached();
  });
});

test("a thread can be answered in the margin without opening Threads", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE, { events: [PARAGRAPH_ON_QUESTION] });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const marker = page.locator('.lf-margin-marker[data-lf-kinds="comment"]');
  const preview = page.locator(".lf-margin-preview");
  const thread = page.locator(".lf-margin-thread");
  const reply = thread.locator("leaf-text");

  await marker.click();
  await expect(reply).toBeFocused();
  await expect(thread.locator(".lf-msg-body")).toHaveText(PARAGRAPH_ON_QUESTION.text);
  await expect(preview.getByRole("button", { name: /Threads?/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(thread.locator(".lf-page-thread")).toBeFocused();
  await expect(preview).toBeVisible();
  await page.keyboard.press("c");
  await expect(reply).toBeFocused();
  await writeField(reply, "Yes. One visit can cover both jobs.");
  await sending(page, "the reply", () =>
    thread.getByRole("button", { name: "Send" }).click(),
  );

  await expect(thread.locator(".lf-page-thread")).toContainText(
    "Yes. One visit can cover both jobs.",
  );
  await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /.*/);
  await expect(preview).toBeVisible();
  const rootId = await thread.locator(".lf-page-thread").getAttribute("data-lf-thread");
  const replies = (await served.readEvents()).filter(
    (e) => e.kind === "reply" && e["parent"] === rootId,
  );
  expect(replies.map((e) => e["text"])).toEqual([
    "Yes. One visit can cover both jobs.",
  ]);

  await page.locator(".lf-margin-preview-close").click();
  await expect(preview).toBeHidden();
  await openThreads(page);
  await marker.focus();
  await page.keyboard.press("Enter");
  await expect(preview).toBeVisible();
  await expect(
    preview.locator(`.lf-page-thread[data-lf-thread="${rootId}"]`),
  ).toBeFocused();
  await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
});

test("a finger opens a card on its thread", async ({ browser, serve }) => {
  const served = await serve(QUESTION_PAGE, { events: [PARAGRAPH_ON_QUESTION] });
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1400, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await page.locator('.lf-margin-marker[data-lf-kinds="comment"]').tap();
  await expect(page.locator(".lf-margin-preview")).toBeVisible();
  await expect(page.locator(".lf-margin-thread .lf-page-thread")).toBeFocused();
});

test("a card opens on its first unread reply in LTR and RTL", async ({
  browser,
  serve,
}) => {
  const longReply = LONG_THREAD[1];
  const shortReply = {
    ...longReply,
    text: "Landed: the first two now close to the page.",
    id: "d".repeat(32),
    ts: "2026-09-18T19:34:26-07:00",
  };
  for (const direction of ["ltr", "rtl"] as const) {
    await test.step(direction, async () => {
      const served = await serve(LONG_THREAD_PAGE, {
        events: [LONG_THREAD_ROOT, longReply, shortReply],
      });
      const page = await openNewPage(browser, served.url);
      await resized(page, 1440, 700);
      await page.evaluate((dir) => {
        document.documentElement.dir = dir;
      }, direction);
      await markerFor(page, "open").click();
      const transcript = page.locator(".lf-margin-preview .lf-thread-transcript");
      const first = transcript.locator(".lf-msg").nth(1);
      await expect(first).toBeVisible();
      const room = await transcript.evaluate(
        (list) => list.scrollHeight - list.clientHeight,
      );
      expect(
        room,
        `the transcript scrolls ${room}px, too little to need a landing`,
      ).toBeGreaterThan(300);
      const expectedTop = await transcript.evaluate((list) => {
        const style = getComputedStyle(list);
        return (
          list.getBoundingClientRect().top +
          list.clientTop +
          Number.parseFloat(style.paddingTop) +
          Number.parseFloat(style.getPropertyValue("--lf-top"))
        );
      });
      expectNear((await first.boundingBox())!.y, expectedTop, 1);

      await expect(transcript.locator(".lf-msg-new")).toHaveCount(2);
      await expect(first.locator(".lf-msg-head")).toContainText("New");
      const [edgeGap, nameGap, whole] = await first.evaluate((msg) => {
        const newDot = msg.querySelector(".lf-msg-new")!;
        const dot = newDot.getBoundingClientRect();
        const card = msg.closest(".lf-margin-preview-card")!;
        const box = card.getBoundingClientRect();
        const name = msg.querySelector(".lf-msg-head > b")!.getBoundingClientRect();
        const rtl = getComputedStyle(msg).direction === "rtl";
        const outer = rtl ? dot.right - 1 : dot.left + 1;
        const intact = document
          .elementsFromPoint(outer, dot.top + dot.height / 2)
          .includes(newDot);
        return rtl
          ? ([
              box.right - card.clientLeft - dot.right,
              dot.left - name.right,
              intact,
            ] as const)
          : ([
              dot.left - box.left - card.clientLeft,
              name.left - dot.right,
              intact,
            ] as const);
      });
      expect(edgeGap, JSON.stringify({ edgeGap, nameGap })).toBeGreaterThan(0);
      expectNear(edgeGap, nameGap, 1, { edgeGap, nameGap });
      expect(whole).toBe(true);

      await transcript.hover();
      for (let i = 0; i < 40; i += 1) {
        const atEnd = await transcript.evaluate(
          (list) => list.scrollTop + list.clientHeight >= list.scrollHeight - 1,
        );
        if (atEnd) break;
        await page.mouse.wheel(0, 120);
        await rendered(page);
      }
      await expect(transcript.locator(".lf-msg-new")).toHaveCount(0);
      // The page drops New as the user reaches a reply, before the server has logged it.
      await expect
        .poll(
          async () =>
            new Set(
              (await served.readEvents())
                .filter((e) => e.kind === "read")
                .flatMap((e) => e.messages.map((m) => m.message)),
            ),
        )
        .toEqual(new Set([longReply.id, shortReply.id]));
    });
  }
});

test("a link to a message a summary folds shows it in its card", async ({
  browser,
  serve,
}) => {
  const question = {
    kind: "reply" as const,
    author: "agent" as const,
    agent: "Claude",
    parent: LONG_THREAD_ROOT.id,
    responds: LONG_THREAD_ROOT.id,
    revision: 1,
    text: "Which layer first, the menu or the dialog?",
    id: "b".repeat(32),
  };
  const answer = { ...LONG_THREAD[1], parent: question.id, id: "c".repeat(32) };
  const summary = {
    kind: "summary" as const,
    author: "agent" as const,
    agent: "Claude",
    session: "s",
    thread: LONG_THREAD_ROOT.id,
    from: question.id,
    through: answer.id,
    text: "Both layers close to the page.",
  };
  const served = await serve(LONG_THREAD_PAGE, {
    events: [LONG_THREAD_ROOT, question, answer, summary],
  });
  const page = await openNewPage(browser, `${served.url}&thread=${question.id}`, {
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const message = page.locator(
    `.lf-margin-preview .lf-msg[data-lf-event="${question.id}"]`,
  );
  await expect(message).toBeFocused();
  await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
  const shown = await message.evaluate((msg) => {
    const list = msg.closest(".lf-thread-transcript")!.getBoundingClientRect();
    const at = msg.getBoundingClientRect();
    return { list: [list.top, list.bottom], message: [at.top, at.bottom] };
  });
  expect(shown.list[0]! - 1, JSON.stringify(shown)).toBeLessThanOrEqual(
    shown.message[0]!,
  );
  expect(shown.message[1]!, JSON.stringify(shown)).toBeLessThanOrEqual(
    shown.list[1]! + 1,
  );
});

test("a new anchored comment keeps the user's thread view across widths", async ({
  browser,
  serve,
}) => {
  for (const [width, threadsOpen, expectsCard] of [
    [600, false, false],
    [760, true, true],
    [1440, false, true],
  ] as const) {
    await test.step(`width=${width}, threadsOpen=${threadsOpen}`, async () => {
      const served = await serve(QUESTION_PAGE);
      const page = await openNewPage(browser, served.url);
      await resized(page, width, 900);
      if (threadsOpen) await openThreads(page);
      await page.locator("#mounts-p").click({ clickCount: 3 });
      await expect(page.locator(".lf-response-control")).toBeVisible();
      await page.locator(".lf-response-control").click();
      await writeField(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Check the January failure mode.",
      );
      const passageBefore = (await page.locator("#mounts-p").boundingBox())!;
      await sending(page, "the anchored comment", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );

      const sent = (await served.readEvents()).at(-1)!;
      expect([sent.kind, sent["text"]]).toEqual([
        "comment",
        "Check the January failure mode.",
      ]);
      const expectPassageStayed = async () => {
        expectNearObject(
          (await page.locator("#mounts-p").boundingBox())!,
          passageBefore,
          1,
        );
      };
      const preview = page.locator(".lf-margin-preview");
      if (!expectsCard) {
        const panelThread = page.locator(PANEL_THREAD);
        await expect(panelThread).toContainText(String(sent["text"]));
        await expect(panelThread).toBeFocused();
        await expect(preview).toBeHidden();
        await expectPassageStayed();
        return;
      }
      await expect(preview).toBeVisible();
      const thread = preview.locator(
        `.lf-margin-thread .lf-page-thread[data-lf-thread="${sent["id"]}"]`,
      );
      await expect(thread.locator(".lf-msg-body")).toHaveText(String(sent["text"]));
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
      const previewBox = (await preview.boundingBox())!;
      expect(previewBox.x).toBeGreaterThanOrEqual(0);
      expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(width);
      await expect(thread).toBeFocused();
      await pressVisible(page, textField(thread, { name: "Reply", exact: true }));
      await expect(thread.locator("leaf-text")).toBeFocused();
      await page.keyboard.type("the next thought");
      await expect(thread.locator("leaf-text")).toHaveJSProperty(
        "value",
        "the next thought",
      );
      await expectPassageStayed();
      await page.keyboard.press("Escape");
      await expect(thread).toBeFocused();
      await leaveCard(page);
    });
  }
});

test("arriving on a commented element shows its thread beside it and Alt-click replaces it with a comment box", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.url);
  await resized(page, 1201, 900);
  const sent = await seededThread(page, served, "#mounts-p");
  const preview = page.locator(".lf-margin-preview");
  const card = preview.locator(`.lf-page-thread[data-lf-thread="${sent.id}"]`);
  const passage = page.locator("#mounts-p");

  await test.step("keyboard arrival, passage click, and outside click", async () => {
    await page.keyboard.press("Tab");
    await passage.evaluate((node) => {
      (node as HTMLElement).tabIndex = -1;
      (node as HTMLElement).focus();
    });
    expect(await passage.evaluate((node) => node.matches(":focus-visible"))).toBe(true);
    await expect(card).toBeVisible();
    await expect(passage).toBeFocused();
    const boxes = await page.evaluate(() => ({
      card: document.querySelector(".lf-margin-preview")!.getBoundingClientRect(),
      passage: document.querySelector("#mounts-p")!.getBoundingClientRect(),
    }));
    expect(
      boxes.card.left >= boxes.passage.right ||
        boxes.card.top >= boxes.passage.bottom ||
        boxes.card.bottom <= boxes.passage.top,
      JSON.stringify(boxes),
    ).toBe(true);

    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
      true,
    );

    await passage.evaluate((node) => node.removeAttribute("tabindex"));
    const marker = markerFor(page, "mounts-p");
    await marker.click();
    await expect(preview.locator("leaf-text")).toBeFocused();
    await passage.click();
    await expect(preview).toBeVisible();
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
      true,
    );
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();

    await marker.click();
    await expect(preview.locator("leaf-text")).toBeFocused();
    await page.locator("h1").click();
    await expect(preview).toBeHidden();
  });

  await test.step("a comment raised inside a card's target takes the card down", async () => {
    await resized(page, 1440, 900);
    await (await commentNote(page, "#mounts-p")).focus();
    await page.keyboard.press("Enter");
    await expect(preview).toBeVisible();

    await passage.click({ modifiers: ["Alt"] });
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await expect(preview).toBeHidden();
    expect(
      await page.evaluate(() => {
        const box = document
          .querySelector(".lf-anchored-comment-box")!
          .getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        return Boolean(hit?.closest(".lf-anchored-comment-box"));
      }),
    ).toBe(true);
  });
});

test("a card is one press to leave however it came to its thread", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await seededThread(page, served, "#mounts-p");
  await seededThread(page, served, "#heater-p");
  const preview = page.locator(".lf-margin-preview");
  const card = preview.locator(".lf-page-thread");

  const pressNoteOnFirstThread = async () => {
    await putCardAway(page);
    await (await commentNote(page, "#mounts-p")).focus();
    await page.keyboard.press("Enter");
    await expect(card).toBeFocused();
    return (await card.getAttribute("data-lf-thread"))!;
  };

  const sendFromControl = async (option: string, words: string) => {
    await putCardAway(page);
    await tabOnto(page.locator(`#${option} .lf-pick`));
    await page.keyboard.press("c");
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await page.keyboard.type(words);
    await sending(page, "the comment on the chosen option", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const sentId = String((await served.readEvents()).at(-1)!["id"]);
    await expect(
      preview.locator(`.lf-page-thread[data-lf-thread="${sentId}"]`),
    ).toBeFocused();
    return sentId;
  };

  await test.step("t walks the card on", async () => {
    const shown = await pressNoteOnFirstThread();
    await page.keyboard.press("t");
    await expect(card).not.toHaveAttribute("data-lf-thread", shown);
    await expect(card).toBeFocused();
    await leaveCard(page);
  });

  for (const second of ["note", "marker"] as const) {
    await test.step(`a second press from outside (${second})`, async () => {
      const shown = await pressNoteOnFirstThread();
      const stood =
        second === "note"
          ? await commentNote(page, "#heater-p")
          : markerFor(page, "heater-p");
      await stood.focus();
      await page.keyboard.press("Enter");
      await expect(card).not.toHaveAttribute("data-lf-thread", shown);
      await expect(card).toBeFocused();
      await leaveCard(page);
    });
  }

  await test.step("a send from a control", async () => {
    await sendFromControl("job-mounts", "Worth checking before the frost.");
    await leaveCard(page, page.locator("#job-mounts .lf-pick"));
  });

  await test.step("a send from a control, then t", async () => {
    const shown = await sendFromControl("br-steel", "A third thought.");
    await page.keyboard.press("t");
    await expect(card).not.toHaveAttribute("data-lf-thread", shown);
    await expect(card).toBeFocused();
    await leaveCard(page);
  });

  await test.step("a send from a control with Threads open", async () => {
    await putCardAway(page);
    await openThreads(page);
    await sendFromControl("tl-clamp", "A fourth thought.");
    await leaveCard(page, page.locator("#tl-clamp .lf-pick"));
  });
});

test("an ask's card closes beside its options and comes back with them", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE, {
    events: [
      COMMENT_ON_QUESTION,
      {
        ...COMMENT_ON_QUESTION,
        text: "Do we own a torque wrench already?",
        anchor: { element: "tools" },
      },
    ],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const card = page.locator(".lf-margin-preview .lf-page-thread");
  await page.keyboard.press("t");
  await expect(card).toContainText(COMMENT_ON_QUESTION.text);
  await page.keyboard.press("t");
  await expect(card).toContainText("torque wrench");
  await scrollSettled(page);
  await leaveCard(page);
  await page.keyboard.press("Tab");
  await expect(page.locator("#tl-clamp .lf-pick")).toBeFocused();
  await expect(card).toContainText("torque wrench");
});

test("Escape takes down the card Tab into a field brought", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "field",
      `
<h1 id="h">Empty state</h1>
<section id="tune"><p><label>Heading <input id="heading" value="24"></label></p></section>
`,
    ),
  );
  await answeredComment(served, "Let me type the number.", { element: "tune" });
  await openPage(page, served.url);
  await resized(page, 1201, 900);
  await page.locator("#h").click();
  await page.keyboard.press("Tab");
  await expect(page.locator("#heading")).toBeFocused();
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeVisible();
  await leaveCard(page);
});

test("tabbing between a block's fields opens no thread over them", async ({
  page,
  serve,
}) => {
  const served = await serve(FIELDS_PAGE);
  await answeredComment(served, "Let me type the numbers.", { element: "tune" });
  await openPage(page, served.url);
  await resized(page, 1201, 900);
  await expect(markerFor(page, "tune")).toBeVisible();
  const card = page.locator(".lf-margin-preview .lf-page-thread");

  await page.locator("#heading").click();
  await page.keyboard.type("4");
  for (const [key, field] of [
    ["Tab", "#text"],
    ["Tab", "#space"],
    ["Shift+Tab", "#text"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(page.locator(field)).toBeFocused();
    await rendered(page);
    await expect(card).toHaveCount(0);
  }

  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.locator("#after")).toBeFocused();
  await expect(card).toHaveCount(0);
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("#space")).toBeFocused();
  await expect(card).toBeVisible();
});

const SCRIPTED_FIELDS_PAGE = leafPage(
  "fields a script moves between",
  `
<section id="tune">
  <p><label>Heading <input id="heading" type="number" value="24"></label></p>
  <p><label>Text <input id="text" type="number" value="15"></label></p>
  <p><label><input id="small" type="radio" name="size" checked> Small</label>
  <label><input id="large" type="radio" name="size"> Large</label></p>
</section>
<script>
heading.addEventListener("keydown", (event) => {
  if (event.key === "Enter") text.focus();
});
</script>
`,
);

for (const [move, source, block, from, key, to] of [
  [
    "an arrow between radio buttons",
    SCRIPTED_FIELDS_PAGE,
    "tune",
    "#small",
    "ArrowDown",
    "#large",
  ],
  ["the page's own Enter", SCRIPTED_FIELDS_PAGE, "tune", "#heading", "Enter", "#text"],
  [
    "an arrow between a question's options",
    QUESTION_PAGE,
    "tools",
    "#tl-clamp .lf-pick",
    "ArrowDown",
    null,
  ],
] as const)
  test(
    `${move} opens no thread over the block`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(source);
      await answeredComment(served, "Which one lasts?", { element: block });
      await openPage(page, served.url);
      await resized(page, 1440, 900);
      await expect(markerFor(page, block)).toBeVisible();
      const card = page.locator(".lf-margin-preview .lf-page-thread");
      await page.locator(from).click();
      // Safari on a Mac gives a pressed radio button no focus.
      await page.locator(from).focus();
      await expect(card).toHaveCount(0);
      await page.keyboard.press(key);
      if (to) await expect(page.locator(to)).toBeFocused();
      else await expect(page.locator(from)).not.toBeFocused();
      await rendered(page);
      await expect(card).toHaveCount(0);
    },
  );

test("a card open on an option follows Tab to its question's thread", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  const question = await answeredComment(served, "Which lasts?", { element: "tools" });
  const option = await answeredComment(served, "Is it strong?", {
    element: "tl-clamp",
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await marginsLaidOut(page);
  const card = page.locator(".lf-margin-preview .lf-page-thread");
  await page.keyboard.press("Tab");
  for (let i = 0; i < 40; i += 1) {
    if (await page.locator("#tl-clamp .lf-pick").evaluate((n) => n.matches(":focus"))) {
      break;
    }
    await page.keyboard.press("Tab");
  }
  await expect(card).toHaveAttribute("data-lf-thread", option);
  await page.keyboard.press("Tab");
  await expect(page.locator("#tl-clamp .lf-pick")).not.toBeFocused();
  await expect(card).toHaveAttribute("data-lf-thread", question);
});

test("unfolded cluster stays put across walked cards and overlays, folds for panel, and yields trace", async ({
  browser,
  serve,
}) => {
  const served = await serve(ACTION_PAGE, {
    events: [
      COMMENT_ON_SUGGESTION,
      {
        kind: "comment",
        author: "agent",
        revision: 1,
        text: "The plain paragraph carries a thread of its own.",
        anchor: { element: "insert" },
      },
    ],
  });

  await test.step("a card walked off the unfolded cluster lands on the page", async () => {
    const page = await openNewPage(browser, served.url);
    await resized(page, 1440, 900);
    const unfolded = page.locator('[data-lf-margin-for="sug-refill"]');
    const more = unfolded.locator(":scope > .lf-margin-more");
    const options = unfolded.locator(":scope > .lf-margin-options");
    await more.click();
    await expect(options).toBeVisible();

    await options.locator('.lf-margin-reading-option[data-lf-kinds="comment"]').click();
    const preview = page.locator(".lf-margin-preview");
    const card = preview.locator(".lf-page-thread");
    await expect(preview.locator("leaf-text")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(card).toBeFocused();
    const shown = (await card.getAttribute("data-lf-thread"))!;

    await page.keyboard.press("t");
    await expect(card).not.toHaveAttribute("data-lf-thread", shown);
    await expect(options).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await expect(options).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(options).toBeHidden();
    await expect(more).toBeFocused();
  });

  await test.step("going to a side surface folds the cluster the user left", async () => {
    const page = await openNewPage(browser, served.url);
    await resized(page, 1440, 900);
    const item = page.locator('[data-lf-margin-for="sug-refill"]');
    await item.locator(":scope > .lf-margin-more").click();
    await expect(item).toHaveAttribute("data-lf-options-open", "");
    const option = item.locator(".lf-margin-options .lf-margin-entry:visible").first();
    await option.focus();

    await page.keyboard.press("?");
    const reference = page.locator(".lf-command-reference");
    await expect(reference).toBeVisible();
    await expect(item).toHaveAttribute("data-lf-options-open", "");
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();
    await expect(option).toBeFocused();

    await page.keyboard.press("g");
    await page.keyboard.press("Shift+q");
    await panelSettled(page, true, "work-list");
    expect(
      await page.locator(PANEL).evaluate((panel) => panel.matches(":focus-within")),
    ).toBe(true);
    await expect(item).not.toHaveAttribute("data-lf-options-open", "");
  });

  await test.step("an open thread refresh keeps the current margin entry target highlighted", async () => {
    const page = await openNewPage(browser, served.url);
    await resized(page, 1440, 900);
    const suggestion = page.locator('[data-lf-margin-for="sug-refill"]');
    await suggestion.locator(".lf-margin-more").click();
    await suggestion
      .locator('.lf-margin-reading-option[data-lf-kinds="comment"]')
      .click();
    await expect(page.locator(".lf-margin-preview")).toBeVisible();
    await page
      .locator('[data-lf-margin-for="sug-thistle"] [data-lf-margin-entry-key=accept]')
      .focus();
    const traced = page.locator("[data-lf-traced]");
    await expect(traced).toHaveId("sug-thistle");
    await ticked(page);
    await expect(traced).toHaveId("sug-thistle");
  });
});

test("a card open on one thread moves to another the user clicks", async ({
  page,
  serve,
}) => {
  const served = await serve(THREE_THREADS_PAGE, {
    events: [
      commentOn("gutters", "Can this wait?"),
      commentOn("lines", "Can this wait?", "Review the open questions."),
      commentOn("lines", "Can this wait?", "Settle the release date."),
    ],
  });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await resized(page, 1440, 900);
  const preview = page.locator(".lf-margin-preview");
  await markerFor(page, "gutters").click();
  await expect(preview).toBeVisible();
  await rendered(page);
  await cardAtRest(page);
  let stood = await readCardOutline(preview);
  const lines = markerFor(page, "lines");
  await expect(lines).toHaveCount(2);
  for (const [passage, marker] of [
    ["another", lines.first()],
    ["the same", lines.last()],
  ] as const) {
    await marker.click();
    await rendered(page);
    await cardAtRest(page);
    const rest = await readCardOutline(preview);
    expectNear(rest[1] - rest[0], stood[1] - stood[0], 1, { passage, stood, rest });
    expect(rest[0], `on ${passage} passage`).toBeGreaterThan(stood[0] + 100);
    stood = rest;
  }
});

test("a shared passage steps between single-thread cards", async ({ page, serve }) => {
  const secondComment = commentOn("bracket", "Keep the second thread separate.");
  const served = await serve(QUESTION_PAGE, {
    events: [COMMENT_ON_QUESTION, secondComment],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click();
  const preview = page.locator(".lf-margin-preview");
  const reply = preview.locator(".lf-thread-reply leaf-text");

  await expect(preview.locator(".lf-margin-thread")).toHaveCount(1);
  await expect(preview.locator(".lf-margin-preview-position")).toHaveText("1/2");
  await expect(reply).toBeFocused();
  const previous = preview.getByRole("button", { name: "Previous thread" });
  const nextThread = preview.getByRole("button", { name: "Next thread" });
  const [nav, resolve, close] = [
    await readEdges(preview.locator(".lf-margin-preview-nav")),
    await readEdges(preview.locator(".lf-resolve")),
    await readEdges(preview.locator(".lf-margin-preview-close")),
  ];
  const mid = (e: { top: number; bottom: number }) => (e.top + e.bottom) / 2;
  expectNear(mid(resolve), mid(close), 1, { nav, resolve, close });
  expectNear(mid(nav), mid(resolve), 1, { nav, resolve, close });
  expect(nav.right).toBeLessThan(resolve.left);
  expect(resolve.right).toBeLessThan(close.left);
  await expect(previous).toBeDisabled();
  await expect(nextThread).toBeEnabled();
  const readButtonColors = () =>
    previous.evaluate((button) => [
      getComputedStyle(button).backgroundColor,
      getComputedStyle(button).color,
    ]);
  const disabledStyle = await readButtonColors();
  await previous.hover();
  expect(await readButtonColors()).toEqual(disabledStyle);

  await expect(preview).toContainText(COMMENT_ON_QUESTION.text);
  await nextThread.click();
  await expect(preview.locator(".lf-margin-preview-position")).toHaveText("2/2");
  await expect(preview).toContainText(secondComment.text);
  await expect(preview).not.toContainText(COMMENT_ON_QUESTION.text);
  await expect(previous).toBeEnabled();
  await expect(nextThread).toBeDisabled();
  await expect(reply).toBeFocused();

  await scrollSettled(page);
  await previous.click();
  await expect(nextThread).toBeVisible();
  await expect(
    preview.getByRole("button", { name: "Close thread card" }),
  ).toBeVisible();
  await expect(reply).toBeFocused();
  await scrollSettled(page);
  await nextThread.click();
  await expect(reply).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview.locator(".lf-page-thread")).toBeFocused();
  await page.keyboard.press("r");
  await told(page);
  await expect(preview.locator(".lf-margin-preview-nav")).toBeHidden();
  await expect(preview).toContainText(COMMENT_ON_QUESTION.text);
  await expect(preview).not.toContainText(secondComment.text);
  await expect(preview.getByRole("button", { name: /Threads?/ })).toHaveCount(0);
  await openThreads(page);
  await expect(preview).toBeHidden();
});

test("an open preview reconciles arriving threads and hands focus to Close when a sibling resolves", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE, {
    events: [ACTION_ON_QUESTION, { ...COMMENT_ON_QUESTION, id: "f".repeat(32) }],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
  await marker.click();
  const preview = page.locator(".lf-margin-preview");
  await expect(page.locator(".lf-margin-thread")).toHaveCount(1);

  const second = await served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Claude",
    revision: 1,
    text: "A second reading arrived while the preview was pinned.",
    id: "0".repeat(32),
    anchor: { element: "bracket" },
  });
  await told(page);
  await expect(marker.locator(".lf-badge-count")).toHaveText("2");
  await expect(page.locator(".lf-margin-thread")).toHaveCount(1);
  await expect(preview.locator(".lf-margin-preview-position")).toHaveText("1/2");
  await expect(page.locator(".lf-margin-thread")).not.toContainText(
    "A second reading arrived while the preview was pinned.",
  );
  const nextThread = preview.getByRole("button", { name: "Next thread" });
  await nextThread.click();
  await expect(preview.locator(".lf-margin-preview-position")).toHaveText("2/2");
  await expect(page.locator(".lf-margin-thread")).toContainText(
    "A second reading arrived while the preview was pinned.",
  );

  await scrollSettled(page);
  await preview.getByRole("button", { name: "Previous thread" }).click();
  await expect(preview.locator(".lf-margin-preview-position")).toHaveText("1/2");
  await expect(preview.locator(".lf-thread-reply leaf-text")).toBeFocused();
  await nextThread.focus();
  await expect(nextThread).toBeFocused();

  await served.appendEvent({
    kind: "resolve",
    author: "agent",
    agent: "Claude",
    thread: second.id,
  });
  await told(page);
  await expect(nextThread).toHaveCount(0);
  await expect(preview).toContainText(COMMENT_ON_QUESTION.text);
  await expect(preview.locator(".lf-margin-preview-close")).toBeFocused();
});

test(
  "a card follows the margin entry it hangs from in the tab order",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE, {
      events: [commentOn("lede", "Check the schedule.")],
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
    const preview = page.locator(".lf-margin-preview");
    const inCard = () =>
      page.evaluate(() =>
        document.querySelector(".lf-margin-preview")!.contains(document.activeElement),
      );
    await marker.focus();
    await page.keyboard.press("Enter");
    await expect(preview.locator(".lf-page-thread")).toBeFocused();
    const scrolled = await page.evaluate(() => scrollY);

    await page.keyboard.press("Shift+Tab");
    await expect(marker).toBeFocused();
    await expect(preview).toBeVisible();
    expect(await page.evaluate(() => scrollY)).toBe(scrolled);
    await page.keyboard.press("Tab");
    await expect(
      preview.getByRole("button", { name: "Open in panel", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(marker).toBeFocused();

    await page.keyboard.press("Tab");
    for (let i = 0; i < 10; i += 1) {
      await page.evaluate(() => {
        (window as Window & { lastInCard?: Element | null }).lastInCard =
          document.activeElement;
      });
      await page.keyboard.press("Tab");
      if (!(await inCard())) break;
    }
    expect(await inCard(), "Tab never left the card").toBe(false);
    await expect(marker).not.toBeFocused();
    await page.keyboard.press("Shift+Tab");
    expect(
      await page.evaluate(
        () =>
          document.activeElement ===
          (window as Window & { lastInCard?: Element | null }).lastInCard,
      ),
    ).toBe(true);
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.press("Shift+Tab");
      if (!(await inCard())) break;
    }
    await expect(marker).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    expect(
      await page.evaluate(
        () =>
          document.activeElement !== document.body &&
          !document.activeElement?.closest(".lf-chrome"),
      ),
    ).toBe(true);
  },
);

test("resolving a cell's thread rings the whole cell", async ({ page, serve }) => {
  const served = await serve(CELL_TARGET_PAGE, {
    events: [commentOn("phase-2", "A comment on this.", "Delivery depth")],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.keyboard.press("Shift");
  const cell = page.locator("#phase-2 > td").last();
  await cell.focus();
  const preview = page.locator(".lf-margin-preview");
  await expect(preview.locator(".lf-page-thread")).toBeVisible();

  await sending(page, "the resolve", () => page.keyboard.press("r"));
  await expect(preview).toBeHidden();
  await expect(cell).toBeFocused();
  const ring = await currentLocationRing(page);
  expect(ring, "the cell the user is located on wears no ring").toBeTruthy();
  expect(ring!.cuts).toEqual([]);
});

test("Open in panel moves the card's thread and its reply to the panel", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await markerFor(page, "open").click();
  const preview = page.locator(".lf-margin-preview");
  await expect(preview).toBeVisible();
  const reply = preview.locator(".lf-thread-reply leaf-text");
  await reply.click();
  await page.keyboard.type("Halfway through a reply");

  await preview.getByRole("button", { name: "Open in panel" }).click();
  await expect(preview).toBeHidden();
  await panelSettled(page, true, "thread");
  await expect(page.locator(PANEL_THREAD)).toContainText("Start with the first two.");
  await expect(panelField(page)).toHaveJSProperty("value", "Halfway through a reply");

  await page.locator(PANEL).getByRole("button", { name: "Show on page" }).click();
  await expect(preview).toBeVisible();
  await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
  await expect(reply).toHaveJSProperty("value", "Halfway through a reply");
});

test("only a press on a marker opens its card, which keeps its draft through close and reopen", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE, {
    events: [ACTION_ON_QUESTION, COMMENT_ON_QUESTION],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
  const preview = page.locator(".lf-margin-preview");
  const thread = preview.locator(".lf-page-thread");
  const reply = preview.locator("leaf-text");
  const scrolled = () => page.evaluate(() => document.scrollingElement!.scrollTop);

  await marker.hover();
  await marker.focus();
  await rendered(page);
  await expect(preview).toBeHidden();
  const stood = await scrolled();
  await marker.click();
  await expect(reply).toBeFocused();
  await expect(marker).toHaveAttribute("aria-expanded", "true");
  expect(await scrolled()).toBe(stood);
  // The card stands on the rail, over its own marker, so a press away closes it.
  await page.locator("h1").click();
  await expect(preview).toBeHidden();

  await test.step("a press puts Questions away for the card", async () => {
    await openQuestions(page);
    await marker.click();
    await expect(preview).toBeVisible();
    await panelSettled(page, false);
  });

  const draft = "Keep this draft visible.";
  await writeField(reply, draft);
  await preview.locator(".lf-margin-preview-close").click();
  await expect(preview).toBeHidden();
  await expect(marker).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(thread).toBeFocused();
  await expect(reply).toHaveJSProperty("value", draft);

  const root = (await thread.getAttribute("data-lf-thread"))!;
  for (const route of ["key", "pointer"] as const) {
    await test.step(`Reopen by ${route} returns to the draft the agent resolved under`, async () => {
      await reply.click();
      await served.appendEvent({
        kind: "resolve",
        author: "agent",
        agent: "Codex",
        thread: root,
      });
      await told(page);
      const reopen = preview.getByRole("button", { name: /· Reopen$/ });
      await sending(page, "the reopen", () =>
        route === "key" ? reopen.press("Enter") : reopen.click(),
      );
      await expect(reply).toBeFocused();
      await expect(reply).toHaveJSProperty("value", draft);
    });
  }
});

test("opening a margin marker by keyboard closes a standing panel thread", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_THREAD_PAGE, {
    events: [userComment("Whole-page question."), LONG_THREAD_ROOT],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await openThreads(page);
  await page.locator(PANEL).getByText("Whole-page question.").click();
  await panelSettled(page, true, "thread");
  await expect(page.locator(PANEL_THREAD)).toContainText("Whole-page question.");

  const marker = markerFor(page, "open");
  await marker.focus();
  await page.keyboard.press("Enter");
  const preview = page.locator(".lf-margin-preview");
  await expect(preview).toBeVisible();
  await expect(preview.locator(".lf-page-thread")).toContainText(LONG_THREAD_ROOT.text);
  await expect(preview.locator(".lf-page-thread")).toBeFocused();
  await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
});

test("margin card place lands focus once across card transitions", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE, {
    events: [
      commentOn("mounts-p", "First on paragraph."),
      commentOn("mounts-p", "Second on paragraph."),
      commentOn("mounts-p", "Quoted phrase on same paragraph.", "January"),
    ],
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const card = page.locator(".lf-margin-preview");
  const thread = card.locator(".lf-page-thread");
  const marker = markerFor(page, "mounts-p").first();
  await marker.focus();
  await page.keyboard.press("Enter");
  await expect(thread).toBeFocused();
  await expect(card).toContainText("First on paragraph.");

  interface FocusMove {
    readonly tag: string | null;
    readonly thread: string | null;
    readonly inCard: boolean;
  }
  interface FocusMoveWindow extends Window {
    __focusMoves?: FocusMove[];
  }

  await page.evaluate(() => {
    const win = window as FocusMoveWindow;
    win.__focusMoves = [];
    document.addEventListener(
      "focusin",
      (event) => {
        const target = event.target as Element | null;
        win.__focusMoves!.push({
          tag: target?.tagName ?? null,
          thread:
            target?.closest?.(".lf-page-thread")?.getAttribute("data-lf-thread") ??
            null,
          inCard: Boolean(
            target && document.getElementById("lf-margin-preview")?.contains(target),
          ),
        });
      },
      true,
    );
  });

  const resetMoves = () =>
    page.evaluate(() => {
      (window as FocusMoveWindow).__focusMoves = [];
    });
  const readMoves = async () => {
    await rendered(page);
    return page.evaluate(() => (window as FocusMoveWindow).__focusMoves ?? []);
  };

  await resetMoves();
  await sending(page, "resolve first in row", () => page.keyboard.press("r"));
  await expect(card).toContainText("Second on paragraph.");
  await expect(thread).toBeFocused();
  const secondId = (await thread.getAttribute("data-lf-thread"))!;
  let moves = await readMoves();
  expect(moves).toHaveLength(1);
  expect(moves[0]!.thread).toBe(secondId);

  await resetMoves();
  await sending(page, "resolve across rows on target", () => page.keyboard.press("r"));
  await expect(card).toContainText("Quoted phrase on same paragraph.");
  await expect(thread).toBeFocused();
  const thirdId = (await thread.getAttribute("data-lf-thread"))!;
  moves = await readMoves();
  expect(moves).toHaveLength(1);
  expect(moves[0]!.thread).toBe(thirdId);

  await resetMoves();
  await undo(page);
  await expect(card).toContainText("Second on paragraph.");
  await expect(thread).toBeFocused();
  moves = await readMoves();
  expect(moves).toHaveLength(1);
  expect(moves[0]!.thread).toBe(secondId);

  await resetMoves();
  await served.appendEvent({
    kind: "resolve",
    author: "agent",
    agent: "Claude",
    thread: secondId,
  });
  await told(page);
  await expect(thread).toHaveAttribute("data-lf-resolved", "");
  await expect(thread).toHaveAttribute("data-lf-thread", secondId);
  await expect(thread).toBeFocused();
  expect(await readMoves()).toHaveLength(0);

  await page.keyboard.press("t");
  await expect(card).toContainText("Quoted phrase on same paragraph.");
  await expect(thread).toBeFocused();
  moves = await readMoves();
  expect(moves).toHaveLength(1);
  expect(moves[0]!.thread).toBe(thirdId);

  await resetMoves();
  await sending(page, "resolve last thread at target", () => page.keyboard.press("r"));
  await expect(card).toBeHidden();
  moves = await readMoves();
  expect(moves.some((m) => m.inCard)).toBe(false);
});

test("revision moving a quoted thread keeps transcript scroll and focus", async ({
  page,
  serve,
}) => {
  const root = {
    ...commentOn(
      "plan",
      "Check the manual review step before automating.",
      "Manual review first.",
    ),
    id: "a".repeat(32),
  };
  const replies = Array.from({ length: 8 }, (_, idx) => {
    const index = idx + 1;
    return {
      kind: "reply" as const,
      author: (index % 2 ? "agent" : "user") as "agent" | "user",
      revision: 1,
      parent: root.id,
      text:
        `Turn ${index}: keep enough prose in each reply so the transcript ` +
        "overflows well past the card's height cap and can hold a scrolled-back " +
        "reading position across the revision.",
    };
  });
  const served = await serve(REWORDED_PAGE, { events: [root, ...replies] });
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 700);
  const card = page.locator(".lf-margin-preview");
  const thread = card.locator(".lf-page-thread");
  const transcript = card.locator(".lf-thread-transcript");
  await page.keyboard.press("t");
  await expect(thread).toBeFocused();
  await expect(card.locator(".lf-thread-quote-head")).toBeHidden();

  const room = await transcript.evaluate(
    (list) => list.scrollHeight - list.clientHeight,
  );
  expect(room, `transcript overflows only ${room}px`).toBeGreaterThan(150);
  await transcript.evaluate(
    (list, top) => {
      list.scrollTop = top;
    },
    Math.round(room / 2),
  );
  const scrolledBefore = await transcript.evaluate((list) => list.scrollTop);
  expect(scrolledBefore).toBeGreaterThan(40);
  expect(scrolledBefore).toBeLessThan(room - 40);

  interface RevisionIdentityWindow extends Window {
    __threadBefore?: Element | null;
    __focusMoves?: (string | null)[];
  }

  await page.evaluate(() => {
    const win = window as RevisionIdentityWindow;
    win.__threadBefore = document.querySelector(".lf-margin-preview .lf-page-thread");
    win.__focusMoves = [];
    document.addEventListener(
      "focusin",
      (event) => {
        win.__focusMoves!.push((event.target as Element | null)?.tagName ?? null);
      },
      true,
    );
  });

  await served.publish(
    2,
    REWORDED_PAGE.replace("Manual review first.", "Automatic review first."),
    "Reword the plan",
  );
  await waitForRevision(page, 2);
  await rendered(page);

  await expect(card).toBeVisible();
  await expect(thread).toBeFocused();
  const head = card.locator(".lf-thread-quote-head");
  await expect(head).toBeInViewport();
  await expect(head.locator(".lf-quote-label")).toHaveText("Changed");
  await expect(head.locator(".lf-thread-quote")).toHaveText("Manual review first.");
  expect(
    await page.evaluate(
      () =>
        document.querySelector(".lf-margin-preview .lf-page-thread") ===
        (window as RevisionIdentityWindow).__threadBefore,
    ),
  ).toBe(true);
  expect(
    await page.evaluate(() => (window as RevisionIdentityWindow).__focusMoves),
  ).toEqual([]);
  const scrolledAfter = await transcript.evaluate((list) => list.scrollTop);
  expectNear(scrolledAfter, scrolledBefore, 1);
});

test("closed margin card with draft reply stays closed on agent reply", async ({
  page,
  serve,
}) => {
  const root = {
    ...commentOn("plan", "Check this passage.", "Manual review first."),
    id: "b".repeat(32),
  };
  const served = await serve(REWORDED_PAGE, { events: [root] });
  await openPage(page, served.baseUrl);
  const card = page.locator(".lf-margin-preview");
  await page.keyboard.press("t");
  await expect(card).toBeVisible();
  const reply = textField(card.locator(".lf-thread-reply"));
  await reply.click();
  await writeField(reply, "Unsent draft words");
  await card.locator(".lf-margin-preview-close").click();
  await expect(card).toBeHidden();
  await page.waitForFunction(
    () => !document.querySelector(".lf-margin-preview .lf-page-thread"),
  );

  await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    revision: 1,
    parent: root.id,
    text: "Noted — updating shortly.",
  });
  await told(page);
  await rendered(page);
  expect(await card.isHidden()).toBe(true);
});

test(
  "a tap on a long section's pin opens its thread clear of the pin",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const source = leafPage(
      "Long section",
      `<h1>Plan</h1>${"<p>Before the section.</p>".repeat(20)}` +
        `<section id="work"><h2>Everyday work</h2>` +
        `${"<p>Words in the section.</p>".repeat(60)}</section>`,
    );
    const served = await serve(source, { events: [commentOn("work")] });
    const page = await openNewPage(browser, served.url, {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await marginsLaidOut(page);
    const marker = markerFor(page, "work");
    const thread = page.locator(".lf-floating-panel .lf-page-thread");

    const tapAt = async (top: number) => {
      await page.evaluate((targetTop) => {
        scrollTo({
          behavior: "instant",
          top:
            scrollY +
            document.getElementById("work")!.getBoundingClientRect().top -
            targetTop,
        });
      }, top);
      await marginsLaidOut(page);
      const before = await page.evaluate(() => scrollY);
      await pressVisible(page, marker, { touch: true });
      await expect(thread).toBeVisible();
      await panelSettled(page);
      await scrollSettled(page);
      return (await page.evaluate(() => scrollY)) - before;
    };

    for (const top of [150, 300, 700]) {
      await test.step(`top=${top}`, async () => {
        expect(await tapAt(top)).toBe(0);
        const pin = (await marker.boundingBox())!;
        const panel = (await page.locator(".lf-fp-card").boundingBox())!;
        expect(pin.y).toBeGreaterThanOrEqual(0);
        expect(pin.y + pin.height).toBeLessThanOrEqual(844);
        expect(pin.y + pin.height <= panel.y || panel.y + panel.height <= pin.y).toBe(
          true,
        );
        await page.keyboard.press("Escape");
        await expect(thread).toBeHidden();
        await panelSettled(page, false);
      });
    }
  },
);

test("a tap opens a wide table's thread clear of it", async ({ browser, serve }) => {
  const served = await serve(
    leafPage(
      "Wide table",
      `<h1>Plan</h1>${"<p>Before the table.</p>".repeat(30)}` +
        '<div style="overflow-x: auto"><table id="table" style="width: 900px; height: 200px">' +
        `<tr><td>One</td><td>Two</td></tr></table></div>${"<p>After it.</p>".repeat(40)}`,
    ),
    { events: [commentOn("table")] },
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await marginsLaidOut(page);
  await page.evaluate(() => {
    scrollTo({
      behavior: "instant",
      top:
        scrollY + document.getElementById("table")!.getBoundingClientRect().top - 540,
    });
  });
  await marginsLaidOut(page);
  const marker = markerFor(page, "table");
  await pressVisible(page, marker, { touch: true });
  await expect(page.locator(".lf-floating-panel .lf-page-thread")).toBeVisible();
  await panelSettled(page);
  await scrollSettled(page);
  const table = (await page.locator("#table").boundingBox())!;
  const panel = (await page.locator(".lf-fp-card").boundingBox())!;
  expect(panel.y + panel.height).toBeLessThanOrEqual(table.y);
});

test("a keyboard over the page leaves a long thread by its words", async ({
  browser,
  serve,
}) => {
  const source = leafPage(
    "Frost",
    `<h1>Frost</h1>${"<p>The greenhouse is single glazed.</p>".repeat(20)}` +
      '<p id="mid">By breakfast the basil had blackened.</p>' +
      "<p>The soil fell more slowly than the air.</p>".repeat(40),
  );
  const root = {
    ...commentOn("mid", "A comment on this.", "the basil had blackened"),
    id: "a".repeat(32),
  };
  const replies = Array.from({ length: 16 }, (_, n) => ({
    kind: "reply" as const,
    author: "agent" as const,
    agent: "Codex",
    session: "playwright-summary",
    parent: root.id,
    revision: 1,
    text: `Shelf ${n} takes four trays, and the landing takes two more.`,
  }));

  for (const barSettles of ["after the window is told", "before it is"] as const) {
    await test.step(barSettles, async () => {
      const served = await serve(source, { events: [root, ...replies] });
      const page = await openNewPage(browser, served.url, {
        viewport: { width: 820, height: 754 },
        hasTouch: true,
        isMobile: true,
      });
      await marginsLaidOut(page);
      await page
        .locator("#mid")
        .evaluate((node) =>
          node.scrollIntoView({ block: "center", behavior: "instant" }),
        );
      await marginsLaidOut(page);
      await pressVisible(page, markerFor(page, "mid"), { touch: true });
      const card = page.locator(".lf-margin-preview");
      await expect(card).toBeVisible();
      await scrollSettled(page);
      const field = card.locator("leaf-text");
      await pressVisible(page, field, { touch: true });
      await expect(field).toBeFocused();
      // Safari scrolls the page a little of its own, and gives it four pixels less as its
      // bar settles over the keyboard.
      await page.evaluate(() => scrollBy({ top: -12, behavior: "instant" }));
      await rendered(page);
      if (barSettles === "before it is") {
        await page.evaluate(() => {
          (window as Window & { lfWindowHeld?: boolean }).lfWindowHeld = true;
        });
      }
      await page.evaluate((height) => {
        let top = scrollY;
        const follow = () => {
          if (!(window as Window & { lfWindowHeld?: boolean }).lfWindowHeld) {
            top = scrollY;
          }
          requestAnimationFrame(follow);
        };
        follow();
        Object.defineProperty(visualViewport, "height", { get: () => height });
        Object.defineProperty(visualViewport, "pageTop", { get: () => top });
        visualViewport!.dispatchEvent(new Event("resize"));
      }, 404);
      await rendered(page);
      await page.setViewportSize({ width: 820, height: 750 });
      await rendered(page);
      await page.evaluate(() => {
        (window as Window & { lfWindowHeld?: boolean }).lfWindowHeld = false;
      });
      for (const words of ["", "Leave half bare"]) {
        await page.keyboard.type(words);
        await scrollSettled(page);
        await rendered(page);
        const [passage, box, reply] = [
          (await page.locator("#mid").boundingBox())!,
          (await card.boundingBox())!,
          (await field.boundingBox())!,
        ];
        expect(passage.y).toBeGreaterThanOrEqual(0);
        expect(passage.y + passage.height).toBeLessThanOrEqual(box.y);
        expect(reply.y + reply.height).toBeLessThanOrEqual(404);
      }
    });
  }
});
