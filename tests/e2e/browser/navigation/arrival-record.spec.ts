/** An entry's record across reloads, live version reloads, and cross-document returns:
 *  panel views, card transcript scroll, carets, selections, drafts, margin controls,
 *  tab panels, panes, and focus-visible rings when the window is away. */
import { chromium, type Locator, type Page } from "playwright/test";
import type * as ThreadsInPanel from "../../../../dev/in_page/threads_in_panel.ts";
import type * as Checkpoint from "../../../in_page/checkpoint.ts";
import type * as ArrivalRecord from "../../../in_page/navigation_arrival_record.ts";
import type * as VersionPicker from "../../../in_page/version_picker.ts";
import {
  marginControl,
  openPanelThread,
  openThreads,
  PANEL_THREAD,
  panelField,
  selectWords,
  setVisibility,
  storedDrafts,
  userComment,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  HELD_WIDGET,
  HELD_WIDGET_MODULE,
  QUESTION_PAGE,
  RELEASE_NOTES_FILES,
  RELEASE_NOTES_HTML,
} from "../../harness/pages.ts";
import { leafPage, LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import {
  evaluateProbe,
  expectNear,
  holdRoutes,
  openPage,
  panelVersions,
  panelTab,
  panelView,
  refuse,
  rendered,
  scrollSettled,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  withLaunchedWatchedBrowser,
} from "../../harness/watches.ts";
import { LINE_END } from "../aim/helpers.ts";
import { executableRevision } from "../projection/helpers.ts";
import { holdRuntimeReloadAtLeaf } from "../startup/helpers.ts";
import { widgetFiles } from "../../harness/widget-fixture.ts";

test.use({ watchShifts: false });

const checkpoint = inPage<typeof Checkpoint>("tests/in_page/checkpoint.js");
const threadsInPanel = inPage<typeof ThreadsInPanel>("dev/in_page/threads_in_panel.js");
const arrivalRecord = inPage<typeof ArrivalRecord>(
  "tests/in_page/navigation_arrival_record.js",
);
const versionPicker = inPage<typeof VersionPicker>("tests/in_page/version_picker.js");

const LINES = Array.from(
  { length: 80 },
  (_, n) => `<p>Line ${n}. Its own words, ${n}.</p>`,
).join("");
const FILLER = Array.from(
  { length: 30 },
  (_, n) => `<p>Filler paragraph ${n}.</p>`,
).join("");

const TABS_PAGE = leafPage(
  "Tabs that fill the window",
  `<header><h1>Title</h1></header><lf-tabs id="views"><lf-tab id="first" label="First"><p>A short view.</p></lf-tab><lf-tab id="second" label="Second">${LINES}</lf-tab></lf-tabs>`,
  { layout: "workspace" },
);

const PANE_PAGE = leafPage(
  "A pane whose control has no name",
  `<header><h1>Title</h1></header><lf-pane id="reading" label="Reading"><header><button>Refresh</button></header><div>${LINES}</div></lf-pane>`,
  { layout: "workspace" },
);

const ARRIVAL_PAGE = leafPage(
  "Arrivals",
  `<h1>Arrivals</h1><section id="above">${FILLER}</section><p id="lead">The note below holds what the user types.</p><label>Note <input id="note"></label><section id="below">${FILLER}</section>`,
);

const SUGGESTED =
  '<lf-suggestion id="sug-refill"><lf-old>Refill every feeder each morning.</lf-old><lf-new>Refill a feeder when its camera shows it half-empty.</lf-new></lf-suggestion>';

const SAMPLED_PAGE = leafPage(
  "A live sample",
  "<h1>A live sample</h1>" +
    Array.from({ length: 30 }, (_, n) => `<p>Opening note ${n}.</p>`).join("") +
    '<lf-sample id="practice" label="Practice" window><template id="practice-source" data-sample><h1>Practice page</h1></template></lf-sample>' +
    Array.from({ length: 60 }, (_, n) => `<p>Closing note ${n}.</p>`).join(""),
);

const MARGIN_PAGE = leafPage(
  "Margin controls",
  `<h1 id="h">Feeder notes</h1><button id="top-stop">Top</button>${Array.from({ length: 30 }, (_, n) => `<p>Earlier note ${n}.</p>`).join("")}<p id="lead">The camera survey found two dead zones. ${SUGGESTED}</p><p id="fence">The north fence holds the feeders, and the south fence the baths.</p><button id="next-stop">Next</button>${FILLER}`,
);

const heldBack = (source: string) => source.replace("</main>", `${HELD_WIDGET}</main>`);

// A WebKit reload reuses a widget module the old document preloaded and requests none, so
// a test that holds a widget across a reload holds `page/held.js`, which this widget's
// module fetches and the server doesn't preload.
const RELOAD_HELD_MODULE = "**/page/held.js";
const serveHeldOnReload = (serve: ServeFixture, source: string) =>
  serve(source.replace("</main>", '<lf-held id="held"></lf-held></main>'), {
    files: {
      "page/held.js": "",
      ...widgetFiles(
        "lf-held",
        {
          description: "A widget whose module waits on page/held.js.",
          attributes: { properties: {}, required: ["id"] },
          content: "empty",
          example: '<lf-held id="example"></lf-held>',
        },
        "held-import",
      ),
    },
  });

const navSettled = (page: Page) =>
  page.waitForFunction(
    () =>
      (window as Window & { navigation?: { transition: unknown } }).navigation
        ?.transition === null,
  );

const topOf = (loc: Locator) => loc.evaluate((el) => el.getBoundingClientRect().top);

const scrollToEl = (loc: Locator, block: ScrollLogicalPosition = "start") =>
  loc.evaluate(
    (el, b: ScrollLogicalPosition) =>
      el.scrollIntoView({ block: b, behavior: "instant" }),
    block,
  );

async function reloadSettled(page: Page): Promise<void> {
  await navSettled(page);
  await page.reload();
  await waitUntilReady(page);
}

async function publishReload(
  page: Page,
  served: Awaited<ReturnType<ServeFixture>>,
  version: number,
  source: string,
  summary: string,
): Promise<void> {
  const stamped = await served.publish(version, source, summary);
  await waitForRevision(page, stamped.revision);
  await waitUntilReady(page);
}

const focusSeen = (page: Page) =>
  page.evaluate(() => {
    let at: Element | null = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    if (!at || at === document.body) return true;
    const b = at.getBoundingClientRect();
    return b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth;
  });

const readCaret = (page: Page) =>
  page.evaluate(() => {
    let at: Element | null = document.activeElement;
    while (
      at?.shadowRoot?.activeElement &&
      (at as HTMLInputElement).selectionStart === undefined
    ) {
      at = at.shadowRoot.activeElement;
    }
    const f = at as HTMLInputElement | null;
    return f?.selectionStart !== undefined && f.selectionStart !== null
      ? ([f.selectionStart, f.selectionEnd ?? f.selectionStart] as const)
      : null;
  });

const readReading = (page: Page) =>
  page.evaluate(() => {
    let box: Element | null =
      [...document.querySelectorAll("p")].find((p) =>
        p.textContent?.startsWith("Line 0."),
      ) ?? null;
    while (box && box.scrollHeight <= box.clientHeight + 1) box = box.parentElement;
    const at = document.activeElement;
    return [
      Math.round(box?.scrollTop ?? 0),
      !at || at === document.body ? null : at.textContent,
      Boolean(at?.matches(":focus-visible")),
    ] as const;
  });

async function readDown(page: Page) {
  await page.locator("p", { hasText: "Line 3." }).first().hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(async () => (await readReading(page))[0]).toBe(600);
  await rendered(page);
  return readReading(page);
}

async function revise(
  page: Page,
  served: Awaited<ReturnType<ServeFixture>>,
  version: number,
  source: string,
  mark: string,
): Promise<void> {
  const birth = await page.evaluate(() => performance.timeOrigin);
  const reloaded = page.waitForFunction((was) => performance.timeOrigin !== was, birth);
  await served.publish(version, executableRevision(source, mark), `Revise: ${mark}`);
  await told(page);
  // The page may reload by itself as this asks it to, which ends the asking.
  await Promise.any([reloaded, versionPicker.call("openLatest", page)]);
  await reloaded;
}

test("a reload keeps a thread in the reader it showed", async ({ page, serve }) => {
  const root = "a0000001";
  const served = await serve(LONG_PAGE, {
    events: [
      userComment(
        "Why here?",
        { element: "p40", quote: "Paragraph 40." },
        { id: root },
      ),
    ],
  });
  await openPage(page, served.url);
  await threadsInPanel.call("choose", page);
  await openThreads(page);
  await page.locator(".lf-fp-thread").first().click();
  const view = page.locator(`${PANEL_THREAD}[data-lf-thread="${root}"]`);
  await expect(view).toBeVisible();
  await threadsInPanel.call("choose", page, false);
  await reloadSettled(page);
  await expect(view).toBeVisible();
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
  expect(await focusSeen(page)).toBe(true);
});

test("a reload keeps where a card was read to", async ({ page, serve }) => {
  const root = "a0000002";
  const served = await serve(LONG_PAGE, {
    events: [
      userComment("Why here?", { element: "p1", quote: "Paragraph 1." }, { id: root }),
      ...Array.from({ length: 7 }, (_, n) => ({
        kind: "reply" as const,
        author: "agent" as const,
        agent: "Claude",
        parent: root,
        revision: 1,
        text: `Reply ${n}. ${"More of the explanation. ".repeat(30)}${n === 3 ? "See [the last paragraph](#p59)." : ""}`,
      })),
    ],
  });
  await openPage(page, served.url);
  await page.keyboard.press("t");
  const card = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
  );
  await expect(card).toBeFocused();
  const transcript = card.locator(".lf-thread-transcript");
  await card.getByRole("link", { name: "the last paragraph" }).scrollIntoViewIfNeeded();
  await scrollSettled(page);
  const readTo = await transcript.evaluate((box) => box.scrollTop);
  await reloadSettled(page);
  await expect(card).toBeVisible();
  await scrollSettled(page);
  expectNear(await transcript.evaluate((box) => box.scrollTop), readTo, 2);
});

for (const where of ["reply", "rewrite", "comment"] as const) {
  test(
    `a reload keeps the caret in words being written (${where})`,
    { tag: where === "comment" ? "@firefox" : [] },
    async ({ page, serve }) => {
      const root = "a0000003";
      const served = await serve(LONG_PAGE, {
        events: [
          userComment(
            "Why here?",
            { element: "p1", quote: "Paragraph 1." },
            { id: root },
          ),
        ],
      });
      await openPage(page, served.url);
      if (where === "reply" || where === "rewrite") {
        await page.keyboard.press("t");
        const card = page.locator(
          `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
        );
        await expect(card).toBeFocused();
        if (where === "reply") {
          await page.keyboard.press("c");
        } else {
          await card
            .locator(`.lf-msg[data-lf-message="${root}"] .lf-msg-text`)
            .dblclick();
          await expect.poll(() => readCaret(page)).not.toBeNull();
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.press("Delete");
        }
      } else {
        await selectWords(page, "#p3");
        await page.keyboard.press("c");
      }
      await expect.poll(() => readCaret(page)).not.toBeNull();
      await page.keyboard.type("Take it from the infrastructure reserve");
      for (let i = 0; i < 8; i += 1) await page.keyboard.press("ArrowLeft");
      await expect.poll(async () => (await readCaret(page))?.[0]).toBe(31);
      await reloadSettled(page);
      await expect.poll(() => readCaret(page)).toEqual([31, 31]);
    },
  );
}

for (const where of ["Tasks", "Versions", "Threads read down"] as const) {
  test(`a reload and Back keep where the user stood in the panel (${where})`, async ({
    page,
    serve,
  }) => {
    const events =
      where === "Threads read down"
        ? Array.from({ length: 30 }, (_, i) =>
            userComment(`Question ${i + 1}?`, {
              element: `p${i + 1}`,
              quote: `Paragraph ${i + 1}.`,
            }),
          )
        : [];
    const served = await serve(LONG_PAGE, { events });
    if (where === "Versions") {
      await served.publish(
        2,
        LONG_PAGE.replace("Paragraph 0.", "Paragraph zero."),
        "two",
      );
    }
    await openPage(page, served.url);
    const title = page.locator(".lf-fp-title");
    let view: Locator;
    if (where === "Tasks") {
      await panelTab(page, "Questions");
      await page
        .locator(".lf-fp-controls .lf-fp-filters button", { hasText: "Tasks" })
        .click();
      await expect(title).toHaveText("Tasks");
      view = page.locator(panelView("work-list"));
    } else if (where === "Versions") {
      view = await panelVersions(page);
      await expect(title).toHaveText("Versions");
    } else {
      await openThreads(page);
      view = page.locator(panelView("threads"));
      await expect(view.locator(".lf-fp-thread")).toHaveCount(30);
      expect(await view.evaluate((el) => el.scrollTop)).toBe(0);
      // Back to an entry at the top of Threads returns scrollTop to 0.
      await navSettled(page);
      await page.evaluate(() => {
        location.hash = "#p20";
      });
      await navSettled(page);
      await view.evaluate((el) => el.scrollBy({ top: 300, behavior: "instant" }));
      await scrollSettled(page);
      expect(await view.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
      await page.goBack();
      await expect(view).toBeVisible();
      await expect(view).toHaveJSProperty("scrollTop", 0);
      // Scroll down again to verify reload preserves list position.
      await view.evaluate((el) => el.scrollBy({ top: 300, behavior: "instant" }));
      await scrollSettled(page);
    }
    const readTo = await view.evaluate((el) => el.scrollTop);
    if (where === "Threads read down") expect(readTo).toBeGreaterThan(100);
    await reloadSettled(page);
    await expect(view).toBeVisible();
    await expect(title).toHaveText(where.split(" read")[0]!);
    await scrollSettled(page);
    expectNear(await view.evaluate((el) => el.scrollTop), readTo, 2);
  });
}

test("a reload keeps the user on the Versions row or Compare button they were on", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await served.publish(2, LONG_PAGE.replace("Paragraph 0.", "Paragraph two."), "two");
  await served.publish(
    3,
    LONG_PAGE.replace("Paragraph 0.", "Paragraph three."),
    "three",
  );
  await openPage(page, served.baseUrl);
  const view = await panelVersions(page);
  await expect(page.locator(".lf-fp-title")).toHaveText("Versions");
  await expect(view.locator(".lf-fp-version")).toHaveCount(3);
  const other = view
    .locator(".lf-fp-version:not([data-lf-current]):not([data-lf-at])")
    .first();
  for (const selector of [":scope > .lf-fp-item", ":scope > .lf-fp-compare"] as const) {
    const row = other.locator(selector);
    await row.focus();
    await expect(row).toBeFocused();
    await reloadSettled(page);
    await expect(page.locator(".lf-fp-title")).toHaveText("Versions");
    await expect(row).toBeFocused();
  }
});

test("a reload and a fresh visit both leave a kept draft shut", async ({
  browser,
  serve,
}) => {
  const context = await browser.newContext();
  const served = await serve(LONG_PAGE, {
    events: [userComment("Why here?", { element: "p1", quote: "Paragraph 1." })],
  });
  const first = await openPage(await context.newPage(), served.url);
  await selectWords(first, "#p40");
  await first.keyboard.press("c");
  await expect.poll(() => readCaret(first)).not.toBeNull();
  await first.keyboard.type("Is this the overnight scan");
  await first.keyboard.press("Escape");
  await expect.poll(() => readCaret(first)).toBeNull();
  await storedDrafts(first);

  // Fresh visit in a second tab starts at top with draft shut; `t` walks thread then draft.
  const fresh = await openPage(await context.newPage(), served.url);
  expect(await readCaret(fresh)).toBeNull();
  expect(await fresh.evaluate(() => scrollY)).toBe(0);
  await fresh.keyboard.press("t");
  await expect(fresh.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  await fresh.keyboard.press("t");
  await expect(fresh.locator(".lf-response-control")).toHaveJSProperty(
    "value",
    "Is this the overnight scan",
  );

  // Reloading the original tab scrolled elsewhere (below the draft) also keeps it shut.
  await first.bringToFront();
  await first.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    scrollTo({ top: document.getElementById("p50")!.offsetTop, behavior: "instant" });
  });
  await scrollSettled(first);
  await reloadSettled(first);
  await expect(first.locator(".lf-response-control")).toBeHidden();
  expect(await readCaret(first)).toBeNull();
  expect(await focusSeen(first)).toBe(true);
  await first.keyboard.press("t");
  await expect(first.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
});

test(
  "a reload keeps the user typing in a widget's search field",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const patch = ["docs/beta.py", "src/alpha.py"]
      .map(
        (path) =>
          `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`,
      )
      .join("");
    const served = await serve(
      leafPage(
        "Search fields",
        `<h1>Search fields</h1>
<lf-filter id="rows"><ul><li>Alpha</li><li>Beta</li></ul></lf-filter>
<lf-group id="which" label="Which one?"><lf-filter id="answers"><lf-options id="pick"><lf-option id="a">Alpha</lf-option><lf-option id="b">Beta</lf-option></lf-options></lf-filter></lf-group>
<lf-diff id="patch"><pre>${patch}</pre></lf-diff>`,
      ),
    );
    await openPage(page, served.url);
    for (const id of ["rows", "answers", "patch"])
      await test.step(id, async () => {
        const widget = page.locator(`#${id}`);
        const search = widget.locator("input[type=search]");
        await search.click();
        await page.keyboard.type("bea");
        await page.keyboard.press("ArrowLeft");
        await reloadSettled(page);
        await expect(search).toBeFocused();
        await page.keyboard.type("t");
        await expect(search).toHaveValue("beta");
        await expect(widget.getByText("1 of 2")).toBeVisible();
      });
  },
);

test("a reload keeps focus on a control in a comment box", async ({ page, serve }) => {
  await openPage(page, (await serve(LONG_PAGE)).url);
  const target = page.locator("#p3");
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const pts = [
    [0.22, 0.62],
    [0.5, 0.25],
    [0.78, 0.62],
  ].map(
    ([x, y]) =>
      [
        Math.round(box.x + box.width * x!),
        Math.round(box.y + box.height * y!),
      ] as const,
  );
  await page.mouse.move(...pts[0]!);
  await page.keyboard.press("w");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await page.mouse.down();
  for (const pt of pts.slice(1)) await page.mouse.move(...pt, { steps: 8 });
  await page.mouse.up();
  const undoBtn = page.getByRole("button", { name: "Undo last stroke" });
  await undoBtn.focus();
  await expect(undoBtn).toBeFocused();
  await reloadSettled(page);
  await expect(undoBtn).toBeFocused();
});

test("a reload keeps focus on the send beside an answer being written", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(QUESTION_PAGE)).url);
  const cell = page.locator("#jobs .lf-options-write");
  const field = cell.locator("leaf-text");
  await writeField(field, "An answer of mine.");
  await page.keyboard.press("Tab");
  const send = cell.getByRole("button");
  await expect(send).toBeFocused();
  await reloadSettled(page);
  await expect(field).toHaveJSProperty("value", "An answer of mine.");
  await expect(send).toBeFocused();
});

test(
  "a tab discarded while hidden comes back where it was left",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openPage(page, (await serve(LONG_PAGE)).url);
    await scrollToEl(page.locator("#p20"));
    await scrollSettled(page);
    const there = await page.evaluate(() => scrollY);
    expect(there).toBeGreaterThan(0);
    await setVisibility(page, "hidden");
    await page.evaluate(() =>
      addEventListener("beforeunload", (e) => e.stopImmediatePropagation(), {
        capture: true,
      }),
    );
    await reloadSettled(page);
    await scrollSettled(page);
    expectNear(await page.evaluate(() => scrollY), there, 2);
  },
);

test("a reload keeps focus on a control of a thread view", async ({ page, serve }) => {
  const root = "a0000004";
  const served = await serve(LONG_PAGE, {
    events: [
      userComment(
        "Why here?",
        { element: "p40", quote: "Paragraph 40." },
        { id: root },
      ),
    ],
  });
  await openPage(page, served.url);
  await openPanelThread(page, root);
  for (const control of ["Close", "Resolve", "Show on page"] as const) {
    const button = page
      .locator(".lf-fp-head")
      .getByRole("button", { name: new RegExp(`^${control}`) });
    await button.focus();
    await expect(button).toBeFocused();
    await reloadSettled(page);
    await expect(button).toBeFocused();
  }
});

test(
  "a reload and a revision keep a named field's focus, selection, and viewport place",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(ARRIVAL_PAGE);
    await openPage(page, served.baseUrl);
    const note = page.locator("#note");
    const readInput = () =>
      note.evaluate((el) => {
        const i = el as HTMLInputElement;
        return [i.value, i.selectionStart, i.selectionEnd];
      });
    await scrollToEl(note, "center");
    await scrollSettled(page);
    await note.fill("kept words");
    await note.evaluate((el) => (el as HTMLInputElement).setSelectionRange(2, 6));
    await expect(note).toBeFocused();

    await reloadSettled(page);
    await expect(note).toBeFocused();
    expect(await readInput()).toEqual(["kept words", 2, 6]);

    const top = await topOf(note);
    await revise(
      page,
      served,
      2,
      ARRIVAL_PAGE.replace(
        '<section id="above">',
        '<section id="above"><div style="height: 400px"></div>',
      ),
      "room above",
    );
    await waitForRevision(page, 2);
    await scrollSettled(page);
    await expect(note).toBeFocused();
    expect(await readInput()).toEqual(["kept words", 2, 6]);
    expectNear(await topOf(note), top, 2);
  },
);

test("a reload keeps the line read by its words where the window narrowed", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(heldBack(LONG_PAGE))).url);
  const lead = page.locator("#p30");
  await scrollToEl(lead);
  await scrollSettled(page);
  const top = await topOf(lead);

  await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
    await navSettled(page);
    await page.reload({ waitUntil: "commit" });
    await held;
    await page.waitForLoadState("load");
    const size = page.viewportSize()!;
    await page.setViewportSize({
      width: Math.floor(size.width / 2),
      height: size.height,
    });
  });
  await waitUntilReady(page);
  await scrollSettled(page);
  expectNear(await topOf(lead), top, 40);
});

test(
  "a reload keeps the place while a comparison below takes its size",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(RELEASE_NOTES_HTML, {
      files: RELEASE_NOTES_FILES,
    });
    await openPage(page, served.url);
    await page.evaluate(() => scrollTo({ top: 300, behavior: "instant" }));
    await scrollSettled(page);
    await reloadSettled(page);
    await page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLImageElement>("lf-shot img")].every(
        (img) => img.complete,
      ),
    );
    await rendered(page);
    await scrollSettled(page);
    expectNear(await page.evaluate(() => scrollY), 300, 2);
  },
);

test(
  "a reload keeps the place part way down a live sample",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openPage(page, (await serve(SAMPLED_PAGE)).url);
    const sample = page.locator("#practice");
    await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
    await sample.evaluate((el) =>
      scrollTo({ top: (el as HTMLElement).offsetTop + 200, behavior: "instant" }),
    );
    await scrollSettled(page);
    const top = await topOf(sample);
    await reloadSettled(page);
    await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
    await rendered(page);
    await scrollSettled(page);
    expectNear(await topOf(sample), top, 2);
  },
);

async function openMarginPage(
  page: Page,
  serve: ServeFixture,
  anchors: readonly Record<string, string>[],
) {
  const served = await serve(MARGIN_PAGE, {
    events: anchors.map((a) => userComment("Why here?", a)),
  });
  await openPage(page, served.baseUrl);
  await scrollToEl(page.locator("#lead"));
  await scrollSettled(page);
  return served;
}

test("a revision that reloads keeps the user on a margin control (accept and marker)", async ({
  page,
  serve,
}) => {
  const served = await openMarginPage(page, serve, [
    { element: "fence", quote: "north fence" },
    { element: "fence", quote: "south fence" },
  ]);
  const accept = marginControl(page, "suggestion:sug-refill", "accept");
  const markers = page.locator('[data-lf-margin-for="fence"] .lf-margin-marker');
  let version = 2;
  for (const control of ["accept", "marker"] as const) {
    let on: Locator;
    if (control === "accept") {
      on = accept;
      await on.focus();
    } else {
      await expect(markers).toHaveCount(2);
      await markers.first().focus();
      await page.keyboard.press("ArrowDown");
      on = markers.nth(1);
    }
    await expect(on).toBeFocused();
    const next = version++;
    await revise(page, served, next, MARGIN_PAGE, `margin control ${control}`);
    await waitForRevision(page, next);
    await expect(on).toBeFocused();
  }
});

test("a reload lands a user whose margin control is gone at the reading place", async ({
  page,
  serve,
}) => {
  const served = await openMarginPage(page, serve, [{ element: "sug-refill" }]);
  const row = page.locator('.lf-margin-cluster[data-lf-margin-for="sug-refill"]');
  let version = 2;
  for (const gone of ["folded", "target"] as const) {
    let on: Locator;
    if (gone === "folded") {
      await row.locator(".lf-margin-more").click();
      on = row.locator('.lf-margin-options [data-lf-margin-entry-key^="reading:"]');
    } else {
      on = marginControl(page, "suggestion:sug-refill", "accept");
    }
    await on.focus();
    await expect(on).toBeFocused();
    const next = version++;
    await revise(
      page,
      served,
      next,
      gone === "target" ? MARGIN_PAGE.replace(SUGGESTED, "") : MARGIN_PAGE,
      `margin control ${gone}`,
    );
    await waitForRevision(page, next);
    await scrollSettled(page);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
      true,
    );
    await page.keyboard.press("Tab");
    await expect(page.locator("#next-stop")).toBeFocused();
  }
});

test(
  "a key pressed before a reload draws leaves the reader their place",
  { tag: ["@firefox", "@webkit"] },
  async ({ browserName, page, serve }) => {
    const cut = /^Fetch API cannot load \S+\/api\/\S+ due to access control checks\.$/;
    let sawDepartureRefusal = false;
    if (browserName === "webkit") {
      page.on("console", (msg) => {
        if (msg.type() === "error" && cut.test(msg.text())) sawDepartureRefusal = true;
      });
    }
    await openPage(page, (await serve(LONG_PAGE)).url);
    await scrollToEl(page.locator("#p30"));
    await page.waitForFunction(() => scrollY > 0);
    await scrollSettled(page);
    const there = await page.evaluate(() => scrollY);
    await navSettled(page);
    const born = await page.evaluate(() => performance.timeOrigin);
    // A WebKit reload reuses every module the old document preloaded without asking for
    // it, so there the hold lands on the registry read Leaf waits for instead.
    await holdRoutes(page, "**/{leaf.js,registry.json}", async (held) => {
      await page.reload({ waitUntil: "commit" });
      await held;
      await page.waitForFunction(
        (origin: number) =>
          performance.timeOrigin !== origin && document.readyState !== "loading",
        born,
      );
      await page.keyboard.press("Shift");
    });
    await waitUntilReady(page);
    await scrollSettled(page);
    expectNear(await page.evaluate(() => scrollY), there, 2);
    if (sawDepartureRefusal) {
      await consumeBrowserErrors(page, (problem) =>
        cut.test(String(problem.values["text"] ?? "").split("\n")[0] ?? ""),
      );
    }
  },
);

test(
  "a reload yields to the user's input and not to a page script's",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const source = LONG_PAGE.replace(
      "</body>",
      `<textarea id="box"></textarea><script>window.sent = 0;
(function send() {
  document.getElementById("box").dispatchEvent(new Event("input", { bubbles: true }));
  window.sent++;
  if (!document.querySelector("[data-lf-presented]")) requestAnimationFrame(send);
})();</script><script src="page/held.js"></script></body>`,
    );
    await openPage(page, (await serve(source, { files: { "page/held.js": "" } })).url);
    await page.evaluate(() =>
      document.getElementById("p20")!.scrollIntoView({ block: "start" }),
    );
    await scrollSettled(page);
    const there = await page.evaluate(() => scrollY);
    expect(there).toBeGreaterThan(0);
    const isAtEnd = () =>
      page.evaluate(
        () => scrollY + innerHeight >= document.documentElement.scrollHeight - 4,
      );

    for (const pressed of [false, true] as const) {
      const born = await page.evaluate(() => performance.timeOrigin);
      await holdRoutes(page, "**/held.js", async (held) => {
        await page.evaluate(() => setTimeout(() => location.reload()));
        await held;
        await page.waitForFunction(
          (origin: number) => performance.timeOrigin !== origin,
          born,
        );
        await page.waitForFunction(() => {
          const win = window as Window & { sent?: number; sentBefore?: number };
          win.sentBefore ??= win.sent ?? 0;
          return (win.sent ?? 0) > win.sentBefore;
        });
        if (pressed) {
          await page.keyboard.press("End");
          await expect.poll(isAtEnd).toBe(true);
        }
      });
      await waitUntilReady(page);
      await scrollSettled(page);
      if (pressed) expect(await isAtEnd()).toBe(true);
      else expectNear(await page.evaluate(() => scrollY), there, 2);
    }
  },
);

const SCRIPT_DRAWN_PAGE = leafPage(
  "Lines a script draws",
  `<h1>Title</h1><div id="lines"></div><script>document.getElementById("lines").innerHTML =
  Array.from({ length: 80 }, (_, n) => "<p>Line " + n + ". Its own words, " + n + ".</p>").join("");</script>`,
);

for (const [where, source, scrolls] of [
  ["down the page", leafPage("Lines", `<h1>Title</h1>${LINES}`), true],
  ["down a pane", PANE_PAGE, true],
  // The page has nothing to scroll until its script draws.
  ["in what a script draws", SCRIPT_DRAWN_PAGE, false],
] as const)
  test(
    `a scroll while a reload starts leaves the reader where they were (${where})`,
    { tag: where === "down the page" ? [] : ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      // PROBE (#13146): a per-frame record of every scroller in the pane from the document's start.
      await page.addInitScript(() => {
        const log: unknown[] = [];
        (window as unknown as { __probe: unknown[] }).__probe = log;
        const t0 = performance.now();
        const frame = () => {
          const pane = document.querySelector("lf-pane");
          const boxes = pane ? [pane, ...pane.querySelectorAll("*")] : [];
          const scrollers = boxes
            .filter((el) => {
              const o = getComputedStyle(el).overflowY;
              return o === "auto" || o === "scroll" || el.scrollTop > 0;
            })
            .map((el) => `${el.tagName}.${el.className}:${el.scrollTop}/${el.scrollHeight}/${el.clientHeight}/${getComputedStyle(el).overflowY}`);
          const b = document.body;
          log.push(
            [
              Math.round(performance.now() - t0),
              document.readyState,
              b ? Object.keys(b.dataset).filter((k) => k.startsWith("lf")).join(",") : "-",
              document.querySelector(".lf-floating-panel") ? "panel" : "nopanel",
              pane?.getBoundingClientRect().height ?? -1,
              document.styleSheets.length,
              scrollers.join(" | "),
            ].join(" "),
          );
          if (log.filter((l) => typeof l === "string" && /^\d+ /.test(l)).length < 60 && log.length < 400) requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
        const at = () => Math.round(performance.now() - t0);
        const name = (el: Element) =>
          `${el.tagName}${el.getAttribute("data-lf-scroll") !== null ? `[scroll=${el.getAttribute("data-lf-scroll")}]` : ""}`;
        const gcs = window.getComputedStyle;
        let reads = 0;
        window.getComputedStyle = function (el: Element, pseudo?: string | null) {
          const style = gcs.call(window, el, pseudo);
          if (el.getAttribute?.("data-lf-scroll") === "body" && el.closest("[data-lf-reading-role], lf-pane") && reads++ < 3) {
            const pane = el.parentElement;
            const main = document.querySelector("main");
            const ms = main ? gcs.call(window, main) : null;
            const chain: string[] = [];
            for (let a: Element | null = el; a; a = a.parentElement) {
              const cs = gcs.call(window, a);
              chain.push(`${a.tagName}${a.className ? "." + String(a.className).split(" ")[0] : ""}{ct=${cs.containerType},w=${(a as HTMLElement).clientWidth},fh=${cs.getPropertyValue("--lf-full-height")}}`);
            }
            const theme = [...document.querySelectorAll('link[rel="stylesheet"], style')].map((n) => { try { return `${n.tagName}${(n as HTMLElement).dataset["probe"] ? "(" + (n as HTMLElement).dataset["probe"] + ")" : ""}:${(n as HTMLLinkElement).sheet ? (n as HTMLLinkElement).sheet!.cssRules.length : "nosheet"}`; } catch { return `${n.tagName}:x`; } }).join(",");
            log.push(`${at()} CHAIN main{display=${ms?.display},fh=${ms?.getPropertyValue("--lf-full-height")},bs=${ms?.blockSize}} ih=${innerHeight} iw=${innerWidth} sheets=${theme} :: ${chain.join(" < ")}`);
            log.push(`${at()} GCS body overflowY=${style.overflowY} full=${style.getPropertyValue("--lf-full-height")} role=${pane?.getAttribute("data-lf-reading-role")} connected=${el.isConnected} h=${(el as HTMLElement).clientHeight}/${el.scrollHeight} html=${[...document.documentElement.attributes].map((a) => a.name + "=" + a.value.slice(0, 20)).join(",")}`);
          }
          return style;
        } as typeof gcs;
        const scrollTo = Element.prototype.scrollTo;
        Element.prototype.scrollTo = function (this: Element, ...args: unknown[]) {
          const stack = (new Error().stack ?? "").split("\n").slice(1, 6).map((l) => l.replace(/https?:\/\/[^/]+/g, "").slice(0, 90)).join(" < ");
          log.push(`${at()} SCROLLTO ${name(this)} ${JSON.stringify(args[0])} :: ${stack}`);
          return (scrollTo as (...a: unknown[]) => void).apply(this, args);
        } as typeof scrollTo;
        new MutationObserver((records) => {
          for (const r of records) {
            const el = r.target as Element;
            if (r.type === "attributes" && el.closest?.("lf-pane"))
              log.push(`${at()} MARK ${name(el)} in pane`);
            for (const n of r.addedNodes)
              if (n instanceof Element && (n.matches(".lf-floating-panel, lf-pane") || n.querySelector(".lf-floating-panel, lf-pane")))
                log.push(`${at()} ADDED ${n.tagName}.${n.className}`);
          }
        }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-lf-scroll"] });
        // PROBE (#13146): the life of every stylesheet link, to tell a late sheet from a replaced node.
        let links = 0;
        const sheetState = (n: HTMLLinkElement) => {
          try { return n.sheet ? `rules=${n.sheet.cssRules.length}` : "nosheet"; } catch { return "x"; }
        };
        const tagLink = (n: HTMLLinkElement, how: string) => {
          if (n.dataset["probe"]) return;
          n.dataset["probe"] = `${how}#${++links}`;
          log.push(`${at()} LINK+ ${n.dataset["probe"]} ${n.getAttribute("href")?.replace(/^.*\//, "")} media=${n.media} ${sheetState(n)} rs=${document.readyState}`);
          for (const ended of ["load", "error"])
            n.addEventListener(ended, () => log.push(`${at()} LINK-${ended} ${n.dataset["probe"]} ${sheetState(n)} connected=${n.isConnected}`), { once: true });
        };
        new MutationObserver((records) => {
          for (const r of records) {
            for (const n of r.addedNodes) if (n instanceof HTMLLinkElement && n.rel === "stylesheet") tagLink(n, document.readyState === "loading" ? "parsed" : "added");
            for (const n of r.removedNodes) if (n instanceof HTMLLinkElement && n.rel === "stylesheet") log.push(`${at()} LINK- ${n.dataset["probe"]} ${sheetState(n)}`);
          }
        }).observe(document, { subtree: true, childList: true });
        document.addEventListener("DOMContentLoaded", () => {
          for (const n of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) tagLink(n, "dcl");
          log.push(`${at()} DCL links=${[...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map((n) => `${n.dataset["probe"]}:${sheetState(n)}`).join(",")}`);
        });
        const navEntry = () => performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
        addEventListener("load", () => log.push(`${at()} LOAD nav=${navEntry()?.type}`));
      });
      await openPage(page, (await serveHeldOnReload(serve, source)).url);
      const line = page.locator("p", { hasText: "Line 30." });
      await scrollToEl(line);
      await scrollSettled(page);
      const there = await topOf(line);
      const born = await page.evaluate(() => performance.timeOrigin);
      await holdRoutes(page, RELOAD_HELD_MODULE, async (held) => {
        await page.evaluate(() => setTimeout(() => location.reload()));
        await held;
        await page.waitForFunction(
          (origin: number) =>
            performance.timeOrigin !== origin &&
            document.querySelector(".lf-floating-panel") !== null,
          born,
        );
        if (scrolls) {
          const top = await topOf(line);
          if (Math.abs(top - there) > 2) {
            await page.waitForTimeout(1500);
            const probe = await page.evaluate(
              () => (window as unknown as { __probe: string[] }).__probe,
            );
            throw new Error(`PROBE top ${top} vs ${there}\n${probe.join("\n")}`);
          }
        }
        await page.evaluate(() =>
          addEventListener("wheel", () => (document.body.dataset["wheeled"] = ""), {
            capture: true,
            once: true,
          }),
        );
        await page.mouse.move(400, 300);
        await page.mouse.wheel(0, -200);
        await page.waitForSelector("body[data-wheeled]");
        if (scrolls) await expect.poll(() => topOf(line)).toBeGreaterThan(there + 190);
        else await page.keyboard.press("PageDown");
      });
      await waitUntilReady(page);
      await scrollSettled(page);
      expectNear(await topOf(line), there + 100, 102);
    },
  );

test(
  "a press while a reload starts keeps the reader at what they pressed",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openPage(page, (await serveHeldOnReload(serve, SCRIPT_DRAWN_PAGE)).url);
    await scrollToEl(page.locator("p", { hasText: "Line 30." }));
    await scrollSettled(page);
    const born = await page.evaluate(() => performance.timeOrigin);
    await holdRoutes(page, RELOAD_HELD_MODULE, async (held) => {
      await page.evaluate(() => setTimeout(() => location.reload()));
      await held;
      await page.waitForFunction(
        (origin: number) =>
          performance.timeOrigin !== origin &&
          document.querySelector(".lf-floating-panel") !== null,
        born,
      );
      await page.locator("h1").click();
    });
    await waitUntilReady(page);
    await scrollSettled(page);
    await expect(page.locator("h1")).toBeInViewport();
  },
);

// The press stops Firefox's restoration with a scroll write that moves nothing on a page
// too short to scroll, and no `scrollend` follows. Left as a scroll under way, it held
// the Go-to map's reading and every wait for the page to settle.
test(
  "a press after a reload leaves no scroll under way",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openPage(
      page,
      (await serve(leafPage("Short", "<h1>Short</h1><p>One line.</p>"))).baseUrl,
    );
    await page.reload();
    await waitUntilReady(page);
    await page.locator("h1").click();
    await expect.poll(() => evaluateProbe<boolean>(page, "pageSettled")).toBe(true);
  },
);

test("a step after the user left a pending return keeps their newer place", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(heldBack(LONG_PAGE))).baseUrl);
  await page.evaluate(() =>
    document.getElementById("p20")!.scrollIntoView({ block: "start" }),
  );
  await navSettled(page);
  await page.evaluate(() => {
    location.hash = "#p20";
  });
  await page.waitForURL(/#p20$/);
  await navSettled(page);

  const born = await page.evaluate(() => performance.timeOrigin);
  await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
    await page.evaluate(() => setTimeout(() => location.reload()));
    await held;
    await page.waitForFunction(
      (origin: number) =>
        performance.timeOrigin !== origin &&
        document.querySelector(".lf-floating-panel") !== null,
      born,
    );
    await page.keyboard.press("End");
    await page.waitForFunction(
      () => scrollY + innerHeight >= document.body.scrollHeight - 4,
    );
    await page.goBack({ waitUntil: "commit" });
    await page.waitForFunction(() => location.hash === "");
  });
  await waitUntilReady(page);
  await page.goForward({ waitUntil: "commit" });
  await page.waitForFunction(() => location.hash === "#p20");
  await waitUntilReady(page);
  await scrollSettled(page);
  expect(
    await page.evaluate(() => scrollY + innerHeight >= document.body.scrollHeight - 4),
  ).toBe(true);
});

test("hiding the page while it arrives keeps what the arrival owes", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(heldBack(ARRIVAL_PAGE))).url);
  await page.locator("#note").focus();
  await expect(page.locator("#note")).toBeFocused();
  const born = await page.evaluate(() => performance.timeOrigin);
  await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
    await navSettled(page);
    await page.reload({ waitUntil: "commit" });
    await held;
    await page.waitForFunction(
      (origin: number) =>
        performance.timeOrigin !== origin &&
        document.querySelector(".lf-floating-panel") !== null,
      born,
    );
    await setVisibility(page, "hidden");
    expect(await checkpoint.call("focusedId", page)).toBe("note");
  });
});

test(
  "a page shown again leaves no checkpoint from its hiding",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const source = LONG_PAGE.replace(
      '<h1 id="t">Long</h1>',
      '<h1 id="t">Long</h1><p><label>Name <input autocomplete="off"></label></p>',
    );
    const thread = "a0000006";
    const served = await serve(source, {
      events: [
        userComment(
          "Why here?",
          { element: "p40", quote: "Paragraph 40." },
          { id: thread },
        ),
      ],
    });
    await openPage(page, served.url);
    const name = page.getByLabel("Name");
    await name.fill("Ada");
    await page.evaluate(() => document.getElementById("p10")!.scrollIntoView());
    await scrollSettled(page);
    await setVisibility(page, "hidden");
    await setVisibility(page, "visible");
    await name.fill("");
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      document.getElementById("p25")!.scrollIntoView();
    });
    await scrollSettled(page);
    const at = await page.evaluate(() => scrollY);
    await page.keyboard.press("t");
    await expect(page.locator(".lf-margin-preview .lf-page-thread")).toHaveAttribute(
      "data-lf-thread",
      thread,
    );
    await navSettled(page);
    await page.goto(`${served.url}elsewhere`);
    // The page left for is this page too, and its runtime drops `elsewhere` from its own
    // address, so the address can't tell its document from the one Back returns to.
    await waitUntilReady(page);
    const left = await page.evaluate(() => performance.timeOrigin);
    await page.evaluate(() => history.go(-2));
    await page.waitForFunction((was: number) => performance.timeOrigin !== was, left);
    await waitUntilReady(page);
    await scrollSettled(page);
    expectNear(await page.evaluate(() => scrollY), at, 2);
    await expect(panelField(page)).toHaveJSProperty("value", "");
  },
);

test("a visit whose address moves via pushState or replaceState while starting opens no stale thread", async ({
  page,
  serve,
}) => {
  const [first, second] = ["a0000010", "a0000011"];
  const served = await serve(heldBack(LONG_PAGE), {
    events: [
      userComment(
        "Why here?",
        { element: "p10", quote: "Paragraph 10." },
        { id: first },
      ),
      userComment(
        "And here?",
        { element: "p40", quote: "Paragraph 40." },
        { id: second },
      ),
    ],
  });
  const joined = served.url.includes("?") ? "&" : "?";
  for (const how of ["push", "replace"] as const) {
    await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
      await page.goto(`${served.url}${joined}thread=${first}`, { waitUntil: "commit" });
      await held;
      await page.waitForFunction(
        () => document.querySelector(".lf-floating-panel") !== null,
      );
      await page.evaluate(
        ([method, target]: readonly ["push" | "replace", string]) =>
          method === "push"
            ? history.pushState(null, "", `?thread=${target}`)
            : history.replaceState(null, "", `?thread=${target}`),
        [how, second] as const,
      );
    });
    await waitUntilReady(page);
    await scrollSettled(page);
    expect(
      await page.evaluate(() => new URL(location.href).searchParams.get("thread")),
    ).toBe(second);
    await expect(
      page.locator(`.lf-page-thread[data-lf-thread="${first}"]`),
    ).toHaveCount(0);
    await expect(
      page.locator(`${PANEL_THREAD}[data-lf-thread="${first}"]`),
    ).toHaveCount(0);
  }
});

const ADDRESSED_PAGE = leafPage(
  "Page tabs",
  `<header><h1>Title</h1></header><lf-tabs id="views" flow="page"><lf-tab id="first" label="First">${LINES}<p id="deep">A passage far down the first tab.</p><section id="stop" tabindex="-1"><h2>A section that takes focus</h2>${LINES}</section></lf-tab><lf-tab id="second" label="Second"><p>A short view.</p></lf-tab></lf-tabs>`,
);

for (const width of [1200, 390])
  test(
    `an address naming a thread and a fragment opens the thread, on a visit, a reload and Back (width=${width})`,
    { tag: width === 1200 ? ["@firefox", "@webkit"] : [] },
    async ({ page, serve }) => {
      await page.setViewportSize({ width, height: 800 });
      const id = "a0000010";
      const served = await serve(ADDRESSED_PAGE, {
        events: [
          userComment("Why?", { element: "deep", quote: "A passage far down" }, { id }),
        ],
      });
      const address = new URL(served.url);
      address.searchParams.set("thread", id);
      const thread = page.locator(`.lf-page-thread[data-lf-thread="${id}"]`);
      const passage = page.locator("#deep");
      for (const { fragment, tab, holds } of [
        { fragment: "first", tab: "First", holds: true },
        { fragment: "second", tab: "Second", holds: false },
        { fragment: "stop", tab: "First", holds: false },
      ])
        await test.step(`#${fragment}`, async () => {
          const shown = async () => {
            await waitUntilReady(page);
            await scrollSettled(page);
            await expect(thread).toBeVisible();
            await expect(page.getByRole("tab", { name: tab })).toHaveAttribute(
              "aria-selected",
              "true",
            );
            if (holds) await expect(passage).toBeInViewport();
            else await expect(page.locator(`#${fragment}`)).toBeInViewport();
            expect(new URL(page.url()).searchParams.get("thread")).toBe(id);
          };
          address.hash = fragment;
          await page.goto("about:blank");
          await page.goto(address.href);
          await shown();
          if (fragment !== "stop") return;
          await page.reload();
          await shown();
          await page.goto("about:blank");
          await page.goBack();
          await shown();
        });
    },
  );

// Firefox goes to what the address names as `load` fires where it found no such element
// while the document parsed (browser-support.md), and a late picture holds `load`. Chromium
// never goes there again, and its `load` doesn't wait for what Leaf draws.
test(
  "what the user does before a page has loaded stands once it has",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>';
    const source = leafPage(
      "A late picture",
      `<h1>Late</h1><p><label>Note <input id="note"></label></p>${LINES}<section id="stop" tabindex="-1"><h2>Stop</h2>${LINES}</section><p><img src="/page/late.svg" alt="Late"></p>`,
    );
    const served = await serve(executableRevision(source, "one"), {
      files: { "page/late.svg": picture },
    });
    // Answered uncached, so the reload waits for it too.
    let arrived = Promise.withResolvers<void>();
    await page.route("**/page/late.svg?*", async (route) => {
      await arrived.promise;
      await route.fulfill({
        contentType: "image/svg+xml",
        headers: { "cache-control": "no-store" },
        body: picture,
      });
    });
    const presented = () => page.locator("[data-lf-presented]").waitFor();
    const finishLoading = async () => {
      if (browserName === "firefox")
        expect(await page.evaluate(() => document.readyState)).toBe("interactive");
      arrived.resolve();
      await page.waitForLoadState("load");
      await waitUntilReady(page);
      arrived = Promise.withResolvers();
    };
    const note = page.locator("#note");

    await page.goto(`${served.baseUrl}#stop`, { waitUntil: "domcontentloaded" });
    await presented();
    await expect(page.locator("#stop")).toBeInViewport();
    await note.click();
    await page.keyboard.type("one ");
    await finishLoading();
    await page.keyboard.type("two ");
    await expect(note).toHaveValue("one two ");
    await expect(note).toBeInViewport();

    await page.reload({ waitUntil: "domcontentloaded" });
    await presented();
    await expect(note).toBeFocused();
    await page.keyboard.type("three ");
    await finishLoading();
    await page.keyboard.type("four");
    await expect(note).toHaveValue("one two three four");
    await expect(note).toBeInViewport();

    // A revision Leaf reloads into. The user has left the field, which the reload waits for.
    await page.getByRole("heading", { name: "Late" }).click();
    const birth = await born(page);
    await served.publish(2, executableRevision(source, "two"), "Revise");
    await nextDocumentParsed(page, birth, true);
    await note.click();
    await note.press(LINE_END);
    await page.keyboard.type(" five");
    await finishLoading();
    await page.keyboard.type(" six");
    await expect(note).toHaveValue("one two three four five six");
    await expect(note).toBeInViewport();
  },
);

test(
  "a reload and a live version keep a tab panel's place and active tab",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(executableRevision(TABS_PAGE, "one"));
    await openPage(page, served.baseUrl);
    let nextVersion = 2;
    const expectKept = async (expected: readonly [number, string, boolean]) => {
      await reloadSettled(page);
      await rendered(page);
      expect(await readReading(page)).toEqual(expected);
      const v = nextVersion++;
      await publishReload(
        page,
        served,
        v,
        executableRevision(TABS_PAGE, `v${v}`),
        `v${v}`,
      );
      await rendered(page);
      expect(await readReading(page)).toEqual(expected);
    };

    await page.getByRole("tab", { name: "Second" }).click();
    expect(await readDown(page)).toEqual([600, "Second", false]);
    await expectKept([600, "Second", false]);

    await page.keyboard.press("ArrowLeft");
    await expect(page.getByRole("tab", { name: "First" })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Second" })).toBeFocused();
    await expect.poll(async () => (await readReading(page))[0]).toBe(0);
    expect(await readDown(page)).toEqual([600, "Second", true]);
    await expectKept([600, "Second", true]);
  },
);

test(
  "a reload keeps a pane's place and rings no box around a control",
  { tag: ["@firefox", "@webkit"] },
  async ({ browserName, page, serve }) => {
    const held =
      browserName === "webkit" && process.platform === "darwin" ? null : "Refresh";
    const served = await serve(executableRevision(PANE_PAGE, "one"));
    await openPage(page, served.baseUrl);
    await page.getByRole("button", { name: "Refresh" }).click();
    expect(await readDown(page)).toEqual([600, held, false]);
    await reloadSettled(page);
    await rendered(page);
    expect(await readReading(page)).toEqual([600, held, false]);
    await publishReload(
      page,
      served,
      2,
      executableRevision(PANE_PAGE, "two"),
      "Revise",
    );
    await rendered(page);
    expect(await readReading(page)).toEqual([600, null, false]);
  },
);

test(
  "a reload keeps the place in a block whose tab is shut",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const source = leafPage(
      "A scrollable block in each tab",
      '<h1>Logs</h1><lf-tabs id="views">' +
        (["build", "deploy"] as const)
          .map(
            (n) =>
              `<lf-tab id="view-${n}" label="${n}"><div id="${n}" data-scrollable="start">${LINES}</div></lf-tab>`,
          )
          .join("") +
        "</lf-tabs>",
    );
    const served = await serve(executableRevision(source, "one"));
    await openPage(page, served.baseUrl);
    const build = page.locator("#build");
    await build.hover();
    await page.mouse.wheel(0, 400);
    await page.waitForFunction(
      () => document.getElementById("build")!.scrollTop === 400,
    );
    await page.getByRole("tab", { name: "deploy" }).click();
    await expect(build).toBeHidden();
    await publishReload(page, served, 2, executableRevision(source, "two"), "Revise");
    await page.getByRole("tab", { name: "build" }).click();
    await page.waitForFunction(
      () => document.getElementById("build")!.scrollTop === 400,
    );
  },
);

test("a version arriving while the window is away keeps the ring as it was", async ({
  browserName,
  cpuThrottle,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "uses full Chromium where tabs lose OS window focus",
  );
  const served = await serve(executableRevision(TABS_PAGE, "one"));
  await withLaunchedWatchedBrowser(
    () => chromium.launch({ channel: "chromium" }),
    { watchShifts: false, cpuThrottle },
    async (watched) => {
      const context = await watched.newContext();
      const page = await openPage(await context.newPage(), served.baseUrl);
      const second = page.getByRole("tab", { name: "Second" });
      const other = await context.newPage();
      let version = 2;
      for (const ringed of [false, true] as const) {
        await page.bringToFront();
        await second.click();
        if (ringed) {
          await page.keyboard.press("ArrowLeft");
          await page.keyboard.press("ArrowRight");
        }
        await expect(second).toBeFocused();
        await rendered(page);
        expect(await second.evaluate((tab) => tab.matches(":focus-visible"))).toBe(
          ringed,
        );
        const cdp = await context.newCDPSession(page);
        await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
        await page.bringToFront();
        await other.bringToFront();
        await page.waitForFunction(() => !document.hasFocus());
        const next = version++;
        await publishReload(
          page,
          served,
          next,
          executableRevision(TABS_PAGE, `v${next}`),
          `Revise ${next}`,
        );
        await page.bringToFront();
        await expect(second).toBeFocused();
        expect(await second.evaluate((tab) => tab.matches(":focus-visible"))).toBe(
          ringed,
        );
        await cdp.detach();
      }
    },
  );
});

// WebKit focuses the element the fragment names as it applies the step, and while the page
// scrolls it does so before the return has begun.
test(
  "a step Back while the page is scrolling returns to where the user was",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const section = (id: string) =>
      `<section id="${id}" tabindex="-1"><h2>${id}</h2></section>${LINES}`;
    const served = await serve(
      leafPage(
        "Sections that take focus",
        `<h1>Sections</h1><p><a href="#first">To the first</a> <a href="#second">To the second</a></p>${LINES}${section("first")}${section("second")}`,
      ),
    );
    await openPage(page, served.url);
    await page.getByRole("link", { name: "To the first" }).click();
    await expect(page.locator("#first")).toBeFocused();
    await scrollSettled(page);
    await page.evaluate(() => scrollTo(0, 0));
    await scrollSettled(page);
    await page.getByRole("link", { name: "To the second" }).click();
    await expect(page.locator("#second")).toBeFocused();
    await scrollSettled(page);
    await page.evaluate(() => {
      addEventListener("scroll", () => history.back(), { once: true });
      scrollBy(0, -200);
    });
    await page.waitForFunction(
      () => location.hash === "#first" && window.navigation.transition === null,
    );
    await rendered(page);
    await scrollSettled(page);
    expect(await page.evaluate(() => scrollY)).toBeLessThan(100);
    await expect(page.locator("#first")).not.toBeFocused();
  },
);

test("Back restores reading place, focus, and editing selection while clearing prose highlight", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Place and selection",
    `<h1>Place and selection</h1><section id="above">${FILLER}</section>` +
      '<p id="prose">The amber passage keeps <strong>its own identity</strong>.</p>' +
      '<p><label>Note <input id="note"></label> <button id="stop" type="button">Stop</button></p>' +
      `<section id="below">${FILLER}<p id="end">End of page.</p></section>`,
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  const note = page.locator("#note");
  const stop = page.locator("#stop");
  const readInput = () =>
    note.evaluate((el) => {
      const i = el as HTMLInputElement;
      return [i.value, i.selectionStart, i.selectionEnd] as const;
    });

  await test.step("Back restores reading place, focus, and editing selection", async () => {
    await scrollToEl(note, "center");
    await scrollSettled(page);
    const there = await page.evaluate(() => scrollY);
    await note.fill("kept words");
    await note.evaluate((el) => (el as HTMLInputElement).setSelectionRange(2, 6));
    await expect(note).toBeFocused();
    await page.evaluate(() => history.pushState(null, "", "#end"));
    await page.locator("#end").scrollIntoViewIfNeeded();
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      const text = document.getElementById("end")!.firstChild!;
      getSelection()!.setBaseAndExtent(text, 0, text, 3);
    });
    expect(await page.evaluate(() => String(getSelection()))).toBe("End");
    await page.goBack();
    await expect(note).toBeFocused();
    expect(await readInput()).toEqual(["kept words", 2, 6]);
    await scrollSettled(page);
    expectNear(await page.evaluate(() => scrollY), there, 2);
  });

  await test.step("Back restores control focus and reading place while clearing prose highlight", async () => {
    await scrollToEl(stop, "center");
    await scrollSettled(page);
    const there = await page.evaluate(() => scrollY);
    await stop.focus();
    await expect(stop).toBeFocused();
    await page.evaluate(() => {
      const text = document.getElementById("prose")!.firstChild!;
      getSelection()!.setBaseAndExtent(text, 4, text, 9);
    });
    expect(await page.evaluate(() => String(getSelection()))).toBe("amber");

    await page.evaluate(() => history.pushState(null, "", "#end"));
    await page.goBack();
    await expect(stop).toBeFocused();
    await scrollSettled(page);
    expectNear(await page.evaluate(() => scrollY), there, 2);
    expect(await page.evaluate(() => String(getSelection()))).toBe("");
  });
});

const threadAt = (n: number, id: string) =>
  userComment("Why here?", { element: `p${n}`, quote: `Paragraph ${n}.` }, { id });
const cardOf = (page: Page) => page.locator(".lf-margin-preview .lf-page-thread");
const scrolledTo = (page: Page) => page.evaluate(() => scrollY);
const born = (page: Page) => page.evaluate(() => performance.timeOrigin);

async function walkTo(page: Page, thread: string): Promise<void> {
  await page.keyboard.press("t");
  await expect(cardOf(page)).toHaveAttribute("data-lf-thread", thread);
}

/** Go back within the arriving document, whose load a `page.goBack` would wait for. */
async function stepBackTo(page: Page, thread: string): Promise<void> {
  await page.evaluate(() => history.back());
  await page.waitForFunction(
    (id) => new URL(location.href).searchParams.get("thread") === id,
    thread,
  );
}

/** The document that replaced the one born at `was` stands, parsed. A held request
 *  doesn't show that: Firefox can ask for a module before its document commits. */
const nextDocumentParsed = (page: Page, was: number, presented = false) =>
  page.waitForFunction(
    ([origin, panel]: readonly [number, boolean]) =>
      performance.timeOrigin !== origin &&
      document.readyState !== "loading" &&
      (!panel || document.querySelector(".lf-floating-panel") !== null),
    [was, presented] as const,
  );

test(
  "Back from another document returns to the link followed in a card",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const root = "a0000020";
    const served = await serve(LONG_PAGE, {
      events: [
        threadAt(1, root),
        ...Array.from({ length: 7 }, (_, n) => ({
          kind: "reply" as const,
          author: "agent" as const,
          agent: "Claude",
          parent: root,
          revision: 1,
          text: `Reply ${n}. ${"More of the explanation. ".repeat(30)}${n === 3 ? "See [the elsewhere page](v1.html)." : ""}`,
        })),
      ],
    });
    await openPage(page, served.url);
    await walkTo(page, root);
    await expect(cardOf(page)).toBeFocused();
    const link = cardOf(page).getByRole("link", { name: "the elsewhere page" });
    await link.scrollIntoViewIfNeeded();
    await scrollSettled(page);
    await navSettled(page);
    await Promise.all([page.waitForNavigation(), link.click()]);
    await page.goBack();
    await waitUntilReady(page);
    await expect(link).toBeFocused();
  },
);

test("a reload that startup's recovery asks for again returns the reader's place", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(LONG_PAGE)).url);
  await scrollToEl(page.locator("#p20"));
  await scrollSettled(page);
  const there = await page.evaluate(() => scrollY);
  expect(there).toBeGreaterThan(0);
  const recovery = Promise.withResolvers<void>();
  let documents = 0;
  page.on("request", (req) => {
    if (req.resourceType() === "document" && ++documents === 2) recovery.resolve();
  });
  // Every request the reloaded document makes fails, since its import may ask again
  // after its modulepreload failed. An aborted load logs nothing, where a network
  // failure's warning in Firefox is lost whenever recovery's reload unloads the
  // document first.
  await page.route("**/vendor/effect-ui.js", (route) =>
    documents < 2 ? refuse(route) : route.continue(),
  );
  await navSettled(page);
  await page.reload({ waitUntil: "commit" });
  await recovery.promise;
  await waitUntilReady(page);
  await scrollSettled(page);
  expectNear(await page.evaluate(() => scrollY), there, 2);
});

for (const when of ["before Leaf starts", "as the arrival waits"] as const) {
  test(
    `Back during a revision's arrival ends it (${when})`,
    { tag: when === "before Leaf starts" ? "@firefox" : [] },
    async ({ page, serve }) => {
      const [first, second] = ["a0000021", "a0000022"];
      const served = await serve(heldBack(LONG_PAGE), {
        events: [threadAt(10, first), threadAt(40, second)],
      });
      await openPage(page, served.baseUrl);
      const card = cardOf(page);
      await walkTo(page, first);
      await scrollSettled(page);
      const at = await scrolledTo(page);
      await walkTo(page, second);
      await scrollSettled(page);
      const there = await scrolledTo(page);
      expect(Math.abs(there - at)).toBeGreaterThan(200);
      await navSettled(page);
      const was = await born(page);
      const waits = when === "as the arrival waits";
      await holdRoutes(
        page,
        waits ? HELD_WIDGET_MODULE : "**/leaf.js",
        async (held) => {
          await served.publish(
            2,
            executableRevision(heldBack(LONG_PAGE), "back"),
            "Revise",
          );
          await held;
          await nextDocumentParsed(page, was, waits);
          await stepBackTo(page, first);
        },
      );
      await waitUntilReady(page);
      await expect(card).toHaveAttribute("data-lf-thread", first);
      await scrollSettled(page);
      expectNear(await scrolledTo(page), at, 2);
      expect(new URL(page.url()).searchParams.get("thread")).toBe(first);
      await navSettled(page);
      await page.goForward();
      await expect(card).toHaveAttribute("data-lf-thread", second);
      await scrollSettled(page);
      expectNear(await scrolledTo(page), there, 2);
    },
  );
}

test(
  "Back before Leaf starts leaves the reload's place to its entry",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const [first, second] = ["a0000023", "a0000024"];
    const served = await serve(
      LONG_PAGE.replace("</h1>", '</h1><p><input id="who" autocomplete="off"></p>'),
      { events: [threadAt(10, first), threadAt(40, second)] },
    );
    await openPage(page, served.baseUrl);
    await page.locator("#who").fill("Ada");
    await page.locator("#who").blur();
    const card = cardOf(page);
    await walkTo(page, first);
    await walkTo(page, second);
    const reply = card.locator(".lf-thread-reply leaf-text");
    await writeField(reply, "Hold");
    await card.focus();
    await expect(card).toBeFocused();
    await navSettled(page);
    await holdRuntimeReloadAtLeaf(page, served, () => stepBackTo(page, first));
    await waitUntilReady(page);
    await expect(card).toHaveAttribute("data-lf-thread", first);
    await expect(card).toBeFocused();
    // The page's own form is the document's, so its words come back at either entry.
    await expect(page.locator("#who")).toHaveValue("Ada");
    await navSettled(page);
    await page.goForward();
    await expect(card).toHaveAttribute("data-lf-thread", second);
    await expect(card).toBeFocused();
    await expect(reply).toHaveJSProperty("value", "Hold");
  },
);

for (const focusBack of [false, true]) {
  test(`a revision during a revision's arrival keeps the user's editing place (${focusBack ? "already back" : "still owed"})`, async ({
    page,
    serve,
  }) => {
    const reworded = heldBack(ARRIVAL_PAGE).replace(
      "holds what the user types",
      "keeps what the user types",
    );
    const served = await serve(heldBack(ARRIVAL_PAGE));
    await openPage(page, served.baseUrl);
    await served.publish(2, reworded, "Reword the lead");
    await waitForRevision(page, 2);
    const note = page.locator("#note");
    await note.fill("kept words");
    await note.evaluate((el) => (el as HTMLInputElement).setSelectionRange(2, 6));
    await expect(note).toBeFocused();
    const editingBack = async () => {
      await expect(note).toBeFocused();
      expect(
        await note.evaluate((el) => {
          const i = el as HTMLInputElement;
          return [i.value, i.selectionStart, i.selectionEnd] as const;
        }),
      ).toEqual(["kept words", 2, 6]);
    };
    const publishFourth = () =>
      served.publish(4, executableRevision(reworded, "fourth"), "Fourth");
    await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
      await revise(page, served, 3, reworded, "third");
      await held;
      if (focusBack) return;
      await Promise.all([
        page.waitForNavigation({ waitUntil: "commit" }),
        publishFourth(),
      ]);
    });
    if (focusBack) {
      await editingBack();
      await publishFourth();
      await told(page);
      await expect(
        page.locator("meta[name=lf-revision][data-lf-runtime]"),
      ).toHaveAttribute("content", "3");
      await versionPicker.call("openLatest", page);
    }
    await waitForRevision(page, 4);
    await editingBack();
  });
}

test(
  "words typed before leaving through another site come back",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      LONG_PAGE.replace(
        "</h1>",
        '</h1><p><label>Name <input id="who" autocomplete="off"></label></p>',
      ),
    );
    await openPage(page, served.url);
    await page.locator("#who").fill("Ada");
    const elsewhere = `http://localhost:${new URL(served.url).port}/elsewhere`;
    await page.route(elsewhere, (route) =>
      route.fulfill({
        body: "<!doctype html><p>Another site</p>",
        contentType: "text/html",
      }),
    );
    await page.goto(elsewhere);
    await page.goto(served.url);
    await waitUntilReady(page);
    // Hidden, as on a tab switch, while the browser lists only the entries next to this
    // one at its own origin, which leaves the first out.
    await setVisibility(page, "hidden");
    await page.goBack();
    await page.goBack();
    await waitUntilReady(page);
    await expect(page.locator("#who")).toHaveValue("Ada");
  },
);

test(
  "two steps Back while the page starts leave each entry its record",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const ids = ["a0000025", "a0000026", "a0000027"] as const;
    const served = await serve(heldBack(LONG_PAGE), {
      events: ids.map((id, n) => threadAt(10 + 20 * n, id)),
    });
    await openPage(page, served.url);
    for (const id of ids) await walkTo(page, id);
    await navSettled(page);
    const middleRecord = () =>
      page.evaluate(() =>
        JSON.stringify(window.navigation.entries().at(-2)!.getState() ?? null),
      );
    const before = await middleRecord();
    expect(before).not.toBe("null");
    await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
      await page.reload({ waitUntil: "commit" });
      await held;
      await stepBackTo(page, ids[1]);
      await stepBackTo(page, ids[0]);
    });
    await waitUntilReady(page);
    expect(await middleRecord()).toBe(before);
  },
);

for (const move of ["key", "wheel"] as const) {
  test(`a restoration ends at the user's own input (${move})`, async ({
    page,
    serve,
  }) => {
    const root = "a0000028";
    const served = await serve(heldBack(LONG_PAGE), { events: [threadAt(40, root)] });
    await openPage(page, served.url);
    await threadsInPanel.call("choose", page);
    await openPanelThread(page, root);
    await navSettled(page);
    await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
      await page.reload({ waitUntil: "commit" });
      await held;
      // What the restoration allows the routes it starts, a thread view's opening
      // without focus among them (records/thread/destination.js, `openPageThread`).
      await arrivalRecord.waitFor("restorationAvailable", page);
      if (move === "key") await page.keyboard.press("ArrowDown");
      else {
        await page.mouse.move(400, 300);
        await page.mouse.wheel(0, 200);
      }
      await arrivalRecord.waitFor("restorationEnded", page);
    });
  });
}
