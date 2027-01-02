/** The Page Map dialog and sheet, g hints, and the walk between margin locations,
 *  including across live versions. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as CommandsRan from "../../../in_page/commands_ran.ts";
import type * as Focus from "../../../in_page/focus.ts";
import type * as MarginPageMap from "../../../in_page/margin_page_map.ts";
import {
  center,
  commentOn,
  pressKeys,
  readEdges,
  undo,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  NOTED_PAGE,
  PANEL_PAGE,
  QUESTION_PAGE,
  regionsSideBySide,
} from "../../harness/pages.ts";
import { currentLocationRing } from "../../harness/rings.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  addressCode,
  closePanelMenu,
  compareWith,
  draftControl,
  marginsLaidOut,
  openNewPage,
  openPage,
  PANEL,
  panelControl,
  panelSettled,
  panelView,
  pressVisible,
  rendered,
  resized,
  scrollSettled,
  sending,
  tabOnto,
  told,
} from "../../harness/waits.ts";
import { seriousAxeViolations } from "../../harness/axe.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { CHIPS, goToAddress, pageAtRest } from "../navigation/helpers.ts";
import {
  claimPage,
  contributions,
  dispatchResizes,
  openPageMap,
  rowFor,
  scrollInstant,
  serveQuestionCommented,
} from "./helpers.ts";

test.use({ watchShifts: false });

const commandsRan = inPage<typeof CommandsRan>("tests/in_page/commands_ran.js");
const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const marginPageMap = inPage<typeof MarginPageMap>("tests/in_page/margin_page_map.js");

const MAP_SEARCH_NAME = "Find an action, status or location in Page Map";

const DUPLICATE_REGION_PAGE = leafPage(
  "duplicate Page Map subjects",
  `<div id="duplicate-map-split">
    <lf-pane id="current-pane" label="Current"><div>
      <h2 id="current-deployment">Deployment</h2><p>The current release remains available to users.</p>
      <h2 id="current-summary">Summary</h2><p>The current result has one unique subject.</p>
    </div></lf-pane>
    <lf-pane id="proposed-pane" label="Proposed"><div>
      <h2 id="proposed-deployment">Deployment</h2><p>The proposed release remains available to users.</p>
    </div></lf-pane></div>`,
  { head: regionsSideBySide("duplicate-map-split"), layout: "workspace" },
);

const DUPLICATE_REGION_COMMENTS = (
  ["current-deployment", "current-summary", "proposed-deployment"] as const
).map((section) => ({
  ...commentOn(section, "Check this subject."),
  id: `comment-${section}`,
}));

const PAGE_MAP_PAGE = leafPage(
  "Twelve Page Map locations",
  Array.from(
    { length: 12 },
    (_, i) =>
      `<section id="map-${i + 1}" style="min-height: 420px"><h2>Location ${i + 1}</h2><p>Body ${i + 1}</p></section>`,
  ).join(""),
);

const PAGE_MAP_EVENTS = Array.from({ length: 12 }, (_, i) =>
  commentOn(`map-${i + 1}`, `Map note ${i + 1}`),
);

const DENSE_SUGGESTIONS_PAGE = leafPage(
  "Dense suggestions",
  `<p id="bg-neighbors">Pack
  <lf-suggestion id="bg-neighbor-a"><lf-old>two</lf-old><lf-new>three</lf-new></lf-suggestion> pencils,
  <lf-suggestion id="bg-neighbor-b"><lf-old>red</lf-old><lf-new>blue</lf-new></lf-suggestion> paper, and a
  <lf-suggestion id="bg-neighbor-c"><lf-old>large</lf-old><lf-new>small</lf-new></lf-suggestion> map.</p>`,
);

const REWORDED_PAGE = leafPage(
  "a reworded annotated heading",
  '<h2 id="topic">Alpha plan</h2><p>The plan\'s first step.</p>',
);

const mapButton = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const mapSearch = (dialog: Locator) =>
  dialog.getByRole("searchbox", { name: MAP_SEARCH_NAME });
const scrollTop = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollTop);
const pushHashes = async (page: Page) => {
  await page.evaluate(() => {
    location.hash = "first";
    location.hash = "second";
  });
  await page.waitForURL(/#second$/);
};

async function openMapDialog(page: Page): Promise<Locator> {
  await openPageMap(page);
  const dialog = page.getByRole("dialog", { name: "Page Map", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("Page Map qualifies only duplicate subjects with their reading region", async ({
  page,
  serve,
}) => {
  const served = await serve(DUPLICATE_REGION_PAGE, {
    events: DUPLICATE_REGION_COMMENTS,
  });
  await openPage(page, served.url);
  await resized(page, 390, 760);
  const dialog = await openMapDialog(page);

  const expected = [
    "Current · heading · Deployment",
    "heading · Summary",
    "Proposed · heading · Deployment",
  ];
  const headings = dialog.getByRole("heading", { level: 3 });
  await expect(headings).toHaveCount(3);
  expect(await headings.allInnerTexts()).toEqual(expected);
  for (const name of expected) {
    await expect(dialog.getByRole("heading", { name, exact: true })).toBeVisible();
  }

  await mapButton(
    dialog.locator(".lf-page-map-group").nth(2),
    "Open thread: Check this subject.",
  ).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.locator(
      '.lf-fp-view .lf-page-thread[data-lf-thread="comment-proposed-deployment"]',
    ),
  ).toContainText("Check this subject.");
  await expect(page.locator(".lf-fp-field leaf-text")).toBeFocused();
});

test("current question marks its margin reading and chrome names it by its heading", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);

  await test.step("q highlights the selected question and marks its margin reading", async () => {
    await page.keyboard.press("q");
    const first = page.locator("#jobs-decision");
    await expect(first).toBeFocused();
    const firstMarker = rowFor(page, "jobs-decision").locator("> .lf-margin-marker");
    await expect(first).toHaveAttribute("data-lf-in-question", "1");
    await expect(firstMarker).toHaveAttribute("data-lf-target-selected", "");
    expect(await first.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe(
      "solid",
    );

    await page.keyboard.press("q");
    await expect(page.locator("#bracket-decision")).toBeFocused();
    await expect(firstMarker).not.toHaveAttribute("data-lf-target-selected", /.*/);
    await expect(
      rowFor(page, "bracket-decision").locator("> .lf-margin-marker"),
    ).toHaveAttribute("data-lf-target-selected", "");
  });

  await test.step("Questions view and Page Map name the question by its heading", async () => {
    await pressKeys(page, "g", "Shift+q");
    await panelSettled(page, true, "work-list");
    const row = page.locator(`${panelView("work-list")} .lf-fp-work-item`).first();
    await expect(row.locator(".lf-fp-work-name")).toHaveText(
      "Which jobs are worth starting?",
    );
    await page.keyboard.press("Escape");

    const dialog = await openMapDialog(page);
    const group = dialog.locator(".lf-page-map-group").filter({
      has: page.getByRole("heading", {
        name: "group · Which jobs are worth starting?",
      }),
    });
    await expect(group).toHaveCount(1);
    await expect(group.locator(".lf-page-map-action")).toHaveText(["Waiting on me"]);
    await expect(group.locator(".lf-page-map-action .lf-margin-kind")).toHaveAttribute(
      "data-lf-symbol",
      "inbox",
    );
  });
});

test("a question wears a green bar at every width, beside its ring, until it is answered", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.url);
  const bars = page.locator(".lf-question-bar");
  const waiting = () =>
    bars.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset["lfFor"]));
  const questions = ["jobs-decision", "bracket-decision", "tools-decision"];

  for (const [width, height] of [
    [390, 760],
    [1440, 900],
  ] as const) {
    await resized(page, width, height);
    await expect.poll(waiting).toEqual(questions);
    const [bar, question] = await Promise.all([
      readEdges(bars.first()),
      readEdges(page.locator("#jobs-decision")),
    ]);
    expect(bar.left).toBeGreaterThanOrEqual(0);
    expect(bar.right).toBeLessThan(question.left);
    expect(bar.top).toBeCloseTo(question.top, 0);
    expect(bar.bottom).toBeCloseTo(question.bottom, 0);
  }

  const green = await bars
    .first()
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.keyboard.press("q");
  await expect(page.locator("#jobs-decision")).toBeFocused();
  await expect(page.locator("#jobs-decision")).toHaveCSS("outline-color", green);
  expect(await waiting()).toEqual(questions);

  await page.locator("#br-steel").click();
  await expect.poll(waiting).toEqual(["jobs-decision", "tools-decision"]);
});

test("open Page Map uses the canonical margin entry record and live state", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await marginPageMap.call("offerInspector", page);
  const dialog = await openMapDialog(page);
  const proxy = mapButton(dialog, "Inspect source, Patch ready");
  await expect(proxy).toBeVisible();
  expect(
    await proxy.evaluate((b) => ({
      behavior: (b as HTMLElement).dataset["lfBehavior"],
      tone: (b as HTMLElement).dataset["lfTone"],
      rank: (b as HTMLElement).dataset["lfRank"],
      state: (b as HTMLElement).dataset["lfState"],
      label: b.querySelector(".lf-page-map-action-label-word")?.textContent,
      context: b.querySelector(".lf-page-map-action-context")?.textContent ?? null,
      expanded: b.getAttribute("aria-expanded"),
      pressed: b.getAttribute("aria-pressed"),
      popup: b.getAttribute("aria-haspopup"),
      controls: b.getAttribute("aria-controls"),
    })),
  ).toEqual({
    behavior: "disclosure",
    tone: "negative",
    rank: "reading",
    state: "engaged",
    label: "Inspect source…",
    context: "Patch ready",
    expanded: "true",
    pressed: "true",
    popup: "dialog",
    controls: "how-cap",
  });

  await proxy.evaluate((b) => {
    (b as HTMLElement).dataset["stableProof"] = "same-proxy";
  });
  await proxy.focus();
  const focusedKey = (await proxy.getAttribute("data-lf-map-margin-entry"))!;
  await marginPageMap.call("busyInspector", page);
  await expect(proxy).toBeFocused();
  for (const [attr, val] of [
    ["data-stable-proof", "same-proxy"],
    ["data-lf-map-margin-entry", focusedKey],
    ["data-lf-state", "busy"],
    ["aria-busy", "true"],
    ["aria-expanded", "false"],
    ["aria-haspopup", "menu"],
  ] as const) {
    await expect(proxy).toHaveAttribute(attr, val);
  }
  expect(await marginPageMap.call("inspectorRecords", page)).toEqual({
    initialFrozen: true,
    currentFrozen: true,
    replaced: true,
  });
  await expect(proxy).not.toHaveAttribute("aria-pressed", /.+/);

  await marginPageMap.call("disableInspector", page, true);
  await expect(proxy).toBeDisabled();
  await marginPageMap.call("disableInspector", page, false);
  await expect(proxy).toBeEnabled();
  const stray = page.locator(
    '[data-lf-margin-entry-key="inspect"]:not(.lf-margin-entry):not(.lf-page-map-action)',
  );
  expect(await stray.count()).toBe(0);

  await proxy.evaluate((b) => {
    (window as Window & { lfPriorMapControl?: Element }).lfPriorMapControl = b;
  });
  await marginPageMap.call("inspectorBehaves", page, "status");
  const status = dialog.locator(
    '[data-lf-margin-entry-owner="fixture"][data-lf-margin-entry-key="inspect"]',
  );
  await expect(status).toHaveAttribute("role", "status");
  await expect(status).toHaveAttribute("tabindex", "-1");
  for (const attr of [
    "aria-disabled",
    "aria-expanded",
    "aria-controls",
    "aria-haspopup",
    "aria-keyshortcuts",
  ]) {
    await expect(status).not.toHaveAttribute(attr, /.+/);
  }
  expect(await status.evaluate((n) => n.tagName)).toBe("SPAN");
  expect(
    await page.evaluate(
      () =>
        !(window as Window & { lfPriorMapControl?: Element }).lfPriorMapControl
          ?.isConnected,
    ),
  ).toBe(true);
  await expect(dialog.getByRole("searchbox")).toBeFocused();
  await pressKeys(page, "Enter", " ");
  await expect(dialog).toBeVisible();
  expect(await contributions.call("presses", page, "fixture")).toEqual([]);

  await status.focus();
  await pressKeys(page, "Enter", " ");
  await expect(status).toBeFocused();
  expect(await contributions.call("presses", page, "fixture")).toEqual([]);

  await marginPageMap.call("inspectorBehaves", page, "action");
  const action = mapButton(dialog, "Inspect source, Patch ready");
  expect(await action.evaluate((n) => n.tagName)).toBe("BUTTON");
  await expect(action).not.toHaveAttribute("role", /.+/);
  await expect(action).not.toHaveAttribute("aria-keyshortcuts", /.+/);
  const [cx, cy] = await center(
    action.locator(":scope > .lf-row-lead > .lf-margin-kind"),
  );
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await marginPageMap.call("busyInspector", page);
  await page.mouse.up();
  await expect(dialog).toBeHidden();
  expect(await contributions.call("presses", page, "fixture")).toEqual([
    "inspect-source",
  ]);
});

test("opaque contribution identity holds in the margin and the Page Map", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  expect(await marginPageMap.call("offerOpaqueKeys", page)).toEqual({
    first: true,
    second: true,
  });
  const host = rowFor(page, "how-cap");
  for (const name of ["First opaque action", "Second opaque action"]) {
    await expect(host.getByRole("button", { name })).toBeVisible();
  }

  await marginPageMap.call("offerKeyedRelations", page);
  const dialog = await openMapDialog(page);
  const first = mapButton(dialog, "First opaque action");
  const second = mapButton(dialog, "Second opaque action");
  const pair = [
    [first, "first"],
    [second, "second"],
  ] as const;
  for (const [loc, tag] of pair) {
    await expect(loc).toHaveCount(1);
    await loc.evaluate(
      (n, t) => ((n as HTMLElement).dataset["identityProbe"] = t),
      tag,
    );
  }

  await marginPageMap.call("republishOpaqueKeys", page);
  for (const [loc, tag] of pair) {
    await expect(loc).toHaveAttribute("data-identity-probe", tag);
  }
  expect(await first.getAttribute("data-lf-map-margin-entry")).not.toBe(
    await second.getAttribute("data-lf-map-margin-entry"),
  );

  const [colonTarget, slashTarget, colonRelation, slashRelation] = [
    "Colon target",
    "Slash target",
    "Open colon",
    "Open slash",
  ].map((name) => mapButton(dialog, name));
  const [colonId, slashId] = await Promise.all([
    colonTarget!.getAttribute("id"),
    slashTarget!.getAttribute("id"),
  ]);
  expect(colonId).not.toBe(slashId);
  await expect(colonRelation!).toHaveAttribute("aria-controls", colonId!);
  await expect(slashRelation!).toHaveAttribute("aria-controls", slashId!);
  await colonRelation!.click();
  await expect(dialog).toBeVisible();
  await expect(colonTarget!).toBeFocused();

  await first.click();
  await expect(dialog).toBeHidden();
  expect(await contributions.call("presses", page, "a:b")).toEqual(["c"]);
  expect(await contributions.call("presses", page, "a")).toEqual([]);
  await openMapDialog(page);
  await second.click();
  await expect(dialog).toBeHidden();
  expect(await contributions.call("presses", page, "a")).toEqual(["b:c"]);
  expect(await contributions.call("presses", page, "a:b")).toEqual(["c"]);
});

test("Enter in Page Map search says its row then runs the action", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Map action", '<p id="target">Target</p>'));
  await openPage(page, served.url);
  await marginPageMap.call("offerProbe", page);
  const dialog = await openMapDialog(page);
  await mapSearch(dialog).fill("Apply probe");
  await expect(mapButton(dialog, "Apply probe")).toBeVisible();
  await commandsRan.call("record", page);
  await page.keyboard.press("Enter");
  await marginPageMap.waitFor("probeApplied", page);
  await rendered(page);
  expect(await commandsRan.call("said", page)).toEqual([["map.search.open", "Enter"]]);
  expect(await marginPageMap.call("appliedPresses", page)).toEqual([
    ["probe.apply", false, "same task"],
  ]);
});

test("Down from words typed in Page Map search on a touch screen shows the action it lands on", async ({
  browser,
  serve,
}) => {
  const served = await serve(DENSE_SUGGESTIONS_PAGE);
  const context = await browser.newContext({ hasTouch: true });
  const page = await openPage(await context.newPage(), served.url);
  const dialog = await openMapDialog(page);
  await mapSearch(dialog).tap();
  await page.keyboard.type("t");
  await page.keyboard.press("ArrowDown");
  await expect(mapButton(dialog, /^Accept/).first()).toBeFocused();
  expect(await currentLocationRing(page)).not.toBeNull();
});

test("Page Map keyed reconciliation preserves user current location", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Keyed Page Map",
      Array.from({ length: 15 }, (_, i) => `<p id="keyed-${i}">Target ${i}</p>`).join(
        "",
      ),
    ),
  );
  await openPage(page, served.url);
  await marginPageMap.call("offerKeyed", page);
  const dialog = await openMapDialog(page);
  await mapSearch(dialog).fill("Action");
  const retained = mapButton(dialog, "Action 12");
  await retained.focus();
  const scroll = await dialog.locator(".lf-page-map-list").evaluate((list) => {
    list.scrollTop = list.scrollHeight;
    return list.scrollTop;
  });

  expect(await marginPageMap.call("reorderKeyed", retained)).toEqual({
    sameNode: true,
    focused: true,
    connected: true,
    actions: ["peer", "keep"],
    firstWord: "Moving action",
    query: "Action",
    scroll,
  });
  expect(scroll).toBeGreaterThan(0);
  await page.keyboard.press("ArrowUp");
  await expect(mapButton(dialog, "Action 12 peer")).toBeFocused();
});

test("g hints address the visible window while g Shift+P opens the complete map, filters in place, and walks rows", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE_MAP_PAGE, { events: PAGE_MAP_EVENTS });
  await openPage(page, served.url);
  const dialog = page.getByRole("dialog", { name: "Page Map", exact: true });
  const search = mapSearch(dialog);
  const close = mapButton(dialog, "Close Page Map");
  const groups = dialog.locator(".lf-page-map-group:visible");
  const searchField = dialog.locator(".lf-page-map-search");

  await test.step("g hints address only visible entries and follow scrolling", async () => {
    await resized(page, 1440, 300);
    await page.keyboard.press("g");
    await expect(page.locator(".lf-page-map-dialog")).toBeHidden();
    const locations = page.locator(`${CHIPS}[data-lf-go-to-kind="Margin entry"]`);
    await expect(locations).toHaveCount(1);

    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          addEventListener("scrollend", () => resolve(), { once: true });
          document.scrollingElement!.scrollTo(
            0,
            document.querySelector<HTMLElement>("#map-11")!.offsetTop - 100,
          );
        }),
    );
    await expect(locations).toHaveCount(1);
    await page.keyboard.type(await addressCode(page, "Margin entry", "map-11"));
    const preview = page.locator(".lf-margin-preview");
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("Map note 11");
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await scrollInstant(page, 0);
    await scrollSettled(page);
  });

  for (const [width, height] of [
    [390, 844],
    [1440, 300],
  ] as const) {
    await test.step(`in-place filter and list scroll at ${width}x${height}`, async () => {
      await resized(page, width, height);
      const beforeSheet = await scrollTop(page);
      await openMapDialog(page);
      await expect(dialog.locator(".lf-page-map-group")).toHaveCount(12);
      await expect(dialog).toContainText("Map note 12");
      await expect(search).toBeFocused();
      const beforeSearch = await readEdges(searchField);
      const beforeClose = await readEdges(close);
      const top = (await readEdges(dialog)).top;
      const clearSearch = async () => {
        await searchField.getByRole("button", { name: "Clear entry" }).click();
        await expect(search).toHaveValue("");
        await expect(search).toBeFocused();
      };

      for (const [query, count] of [
        ["Map note 12", 1],
        ["No such map entry", 0],
        ["", 12],
      ] as const) {
        if (query) await search.fill(query);
        else await clearSearch();
        await expect(groups).toHaveCount(count);
        if (query === "Map note 12") await expect(groups).toContainText("Map note 12");
        await rendered(page);
        // Enter opens the row typing marks, and none before the user has typed.
        expect(await search.getAttribute("aria-keyshortcuts")).toBe(
          count ? (query ? "ArrowDown Enter" : "ArrowDown") : null,
        );
        const marked = dialog.locator(".lf-page-map-group[data-lf-chosen]");
        await expect(marked).toHaveCount(count && query ? 1 : 0);
        if (count && query)
          await expect(marked.locator(".lf-row").first()).toHaveCSS(
            "background-image",
            /linear-gradient/,
          );
        expect(await readEdges(searchField)).toEqual(beforeSearch);
        expect(await readEdges(close)).toEqual(beforeClose);
        const dialogBox = await readEdges(dialog);
        expect(dialogBox.top).toBe(top);
        expect(dialogBox.bottom).toBeLessThanOrEqual(height);
      }

      expect(await scrollTop(page)).toBe(beforeSheet);
      await pressKeys(page, "ArrowDown", "End");
      const rows = dialog.locator("button.lf-page-map-action");
      await expect(rows.last()).toBeFocused();
      await rendered(page);
      const list = dialog.locator(".lf-page-map-list");
      const [listBox, last] = await Promise.all([
        readEdges(list),
        readEdges(rows.last()),
      ]);
      expect(last.top).toBeGreaterThanOrEqual(listBox.top);
      expect(last.bottom).toBeLessThanOrEqual(listBox.bottom + 1);
      expect(await list.evaluate((n) => n.scrollTop)).toBeGreaterThan(0);
      expect(await readEdges(close)).toEqual(beforeClose);

      await search.fill("Map note 12");
      await page.keyboard.press("ArrowDown");
      await expect(
        dialog.locator("button.lf-page-map-action:visible").first(),
      ).toBeFocused();
      await clearSearch();
      await close.click();
      await expect(dialog).toBeHidden();
    });
  }

  await resized(page, 1440, 600);
  const before = await scrollTop(page);
  await openMapDialog(page);
  const rows = dialog.locator("button.lf-page-map-action");
  const firstVisible = dialog.locator("button.lf-page-map-action:visible").first();
  const expectSearchCleared = async () => {
    await expect(dialog).toBeVisible();
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
  };
  await expect(search).toBeFocused();

  for (const [keys, target] of [
    [["ArrowDown"], rows.nth(0)],
    [["ArrowDown", "ArrowDown"], rows.nth(2)],
    [["ArrowUp"], rows.nth(1)],
    [["ArrowUp"], rows.nth(0)],
    [["ArrowUp"], search],
    [["ArrowDown", "ArrowDown"], rows.nth(1)],
    [["/"], search],
  ] as const) {
    await pressKeys(page, ...keys);
    await expect(target).toBeFocused();
  }

  await page.keyboard.type("/");
  await expect(search).toHaveValue("/");
  await page.keyboard.press("Escape");
  await expectSearchCleared();

  await search.fill("Map note 12");
  await rendered(page);
  await page.keyboard.press("ArrowDown");
  await expect(firstVisible).toBeFocused();
  await page.keyboard.press("Escape");
  await expectSearchCleared();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await scrollTop(page)).toBe(before);

  await openMapDialog(page);
  await expect(search).toBeFocused();
  await search.fill("Map note 12");
  await search.focus();
  await expect(firstVisible).toHaveCSS("background-image", /gradient/);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  const threadId = String(
    (await served.readEvents()).find((e) => e["text"] === "Map note 12")!["id"],
  );
  const thread = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${threadId}"]`,
  );
  await expect(thread).toBeFocused();
  await expect(thread).toContainText("Map note 12");
  await page.keyboard.press("c");
  await expect(thread.locator("leaf-text")).toBeFocused();
});

test("g hints reach a late visible action-only location", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Late action location",
      Array.from(
        { length: 30 },
        (_, i) => `<p id="action-${i}" style="min-height: 90px">Capture ${i}</p>`,
      ).join(""),
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await marginPageMap.call("offerCaptures", page, 30);
  await page.locator("#action-29").scrollIntoViewIfNeeded();
  await marginsLaidOut(page);
  await focusInPage.call("releaseFocus", page);
  const review = mapButton(rowFor(page, "action-29"), "Review capture");
  await expect(review).toBeInViewport();

  await page.keyboard.press("g");
  await page.keyboard.type(await addressCode(page, "Margin entry", "action-29"));
  await expect(review).toBeFocused();
});

test("g hints press each visible Page Map margin entry and skip local draft editing", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Margin entry behavior",
      `<p>Replace <lf-suggestion id="address-action"><lf-old>the first phrase</lf-old><lf-new>the second phrase</lf-new></lf-suggestion>.</p>
<lf-draft id="address-disclosure"><pre>Keep this text editable.</pre></lf-draft>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const action = mapButton(page, "Accept the suggested change: the second phrase");
  const disclosure = draftControl(page, "edit", "address-disclosure");
  const entryChips = (target: string) =>
    page.locator(
      `${CHIPS}[data-lf-go-to-kind="Margin entry"][data-lf-go-to-target="${target}"]`,
    );
  await page.keyboard.press("g");
  await expect(entryChips("address-action")).toHaveCount(2);
  const acceptCode = await addressCode(
    page,
    "Margin entry",
    "address-action",
    "accept",
  );
  await sending(page, "the addressed suggestion's acceptance", () =>
    page.keyboard.type(acceptCode),
  );
  await expect(page.locator("#address-action lf-old")).toBeHidden();
  await expect(page.locator("#address-action lf-new")).toBeVisible();

  await undo(page);
  await expect(action).toBeVisible();
  await expect(page.locator("#address-action lf-old")).toBeVisible();

  await sending(page, "the addressed suggestion's rejection", () =>
    goToAddress(page, "Margin entry", "address-action", "reject"),
  );
  await expect(page.locator("#address-action lf-old")).toBeVisible();
  await expect(page.locator("#address-action lf-new")).toBeHidden();

  await undo(page);
  await expect(action).toBeVisible();

  await page.keyboard.press("g");
  await expect(entryChips("address-disclosure")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("#address-disclosure leaf-text")).toHaveCount(0);
  await disclosure.click();
  await expect(page.locator("#address-disclosure leaf-text")).toBeFocused();
  await expect(disclosure).toBeHidden();
});

test("g Shift+P exposes dense suggestion verdicts as real buttons", async ({
  page,
  serve,
}) => {
  const served = await serve(DENSE_SUGGESTIONS_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.evaluate(() => {
    const prefix = document.createElement("span");
    prefix.textContent =
      "A deliberately long introduction places the remembered words later: ";
    document.querySelector("#bg-neighbors")!.prepend(prefix);
  });

  const dialog = await openMapDialog(page);
  for (const [title, word] of [
    ["rewrite · two → three", "three"],
    ["rewrite · red → blue", "blue"],
    ["rewrite · large → small", "small"],
  ] as const) {
    const group = dialog.locator(".lf-page-map-group").filter({ hasText: title });
    for (const verb of ["Accept", "Reject"]) {
      await expect(
        group.getByRole("button", { name: `${verb} the suggested change: ${word}` }),
      ).toBeVisible();
    }
  }

  const search = mapSearch(dialog);
  await search.fill("Pack");
  const visibleGroups = dialog.locator(".lf-page-map-group:visible");
  await expect(visibleGroups).toHaveCount(3);
  await expect(visibleGroups).toContainText([
    "two → three",
    "red → blue",
    "large → small",
  ]);
  await visibleGroups
    .first()
    .getByRole("button", { name: "Accept the suggested change: three" })
    .focus();
  const replaceWord = (from: string, to: string) =>
    page.evaluate(
      ([a, b]) => {
        const word = [...document.querySelector("#bg-neighbors")!.childNodes].find(
          (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.includes(a),
        )!;
        word.textContent = word.textContent!.replace(a, b);
        window.dispatchEvent(new Event("resize"));
      },
      [from, to] as const,
    );
  await replaceWord("Pack", "Carry");
  await expect(search).toBeFocused();
  await expect(visibleGroups).toHaveCount(0);
  await expect(dialog.getByText("Nothing matches.")).toBeVisible();

  await replaceWord("Carry", "Pack");
  await expect(visibleGroups).toHaveCount(3);

  await search.fill("red → blue");
  await expect(visibleGroups).toHaveCount(1);
  const reject = mapButton(
    dialog.locator(".lf-page-map-group").filter({ hasText: "rewrite · red → blue" }),
    "Reject the suggested change: blue",
  );
  await reject.evaluate((b) => ((b as HTMLElement).dataset["testIdentity"] = "held"));
  await dispatchResizes(page);
  await expect(reject).toHaveAttribute("data-test-identity", "held");
  await reject.focus();
  await sending(page, "the reject", () => page.keyboard.press("Enter"));
  const sent = (await served.readEvents()).at(-1)!;
  expect([
    sent.kind,
    sent["widget"],
    (sent["detail"] as { outcome?: string })?.outcome,
  ]).toEqual(["action", "bg-neighbor-b", "reject"]);
});

test("a decision pressed in the Page Map lands on its Undo", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a decision from the map",
      '<h1 id="t">Retries</h1><p id="s">Retry <lf-suggestion id="sug"><lf-old>twice</lf-old><lf-new>three times</lf-new></lf-suggestion>.</p>',
    ),
  );
  await openPage(page, served.url);
  const dialog = await openMapDialog(page);
  await mapButton(dialog, "Reject the suggested change: three times").focus();
  await sending(page, "the reject", () => page.keyboard.press("Enter"));
  await expect(dialog).toBeHidden();
  await expect(
    rowFor(page, "sug").locator("[data-lf-margin-entry-key=undo]"),
  ).toBeFocused();
});

test("Page Map walk stops at edges, opens from Navigate beside pins and rail, and survives crossing to wide screen", async ({
  page,
  serve,
}) => {
  const served = await serveQuestionCommented(serve);
  await openPage(page, served.url);

  await test.step("margin walk stops at first and last visible markers", async () => {
    const markers = page.locator(".lf-margin-marker:visible");
    const activeLabel = () => page.locator(":focus").getAttribute("aria-label");
    expect(await markers.count()).toBeGreaterThan(1);
    await markers.first().focus();
    const stood = await scrollTop(page);
    await page.keyboard.press("Home");
    const first = await activeLabel();
    expect(first).toBeTruthy();
    expect(
      await page.locator(":focus").evaluate((n) => n.matches(".lf-margin-marker")),
    ).toBe(true);
    await page.keyboard.press("ArrowUp");
    expect(await activeLabel()).toBe(first);

    await page.keyboard.press("End");
    const last = await activeLabel();
    expect(last && last !== first).toBe(true);
    await page.keyboard.press("ArrowDown");
    expect(await activeLabel()).toBe(last);

    await page.keyboard.press("Home");
    expect(await activeLabel()).toBe(first);
    expect(await scrollTop(page)).toBe(stood);
  });

  const place = (kind: "pin" | "rail") =>
    page.locator(`.lf-margin-cluster[data-lf-place="${kind}"]`).first();

  await test.step("mouse finds Page Map in the menu beside pins and rail", async () => {
    await resized(page, 760, 900);
    await marginsLaidOut(page);
    await expect(place("pin")).toBeVisible();
    const row = await panelControl(page, "map");
    await expect(row.locator(".lf-fp-value")).toHaveText(/^\d+$/);
    await expect(row.locator("kbd")).toHaveText(["g", "P"]);
    await row.click();
    await expect(page.locator(".lf-page-map-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-page-map-dialog")).toBeHidden();

    await resized(page, 1440, 900);
    await marginsLaidOut(page);
    await expect(place("rail")).toBeVisible();
    await expect(await panelControl(page, "map")).toBeEnabled();
    await closePanelMenu(page);
  });

  await test.step("open Page Map survives crossing from phone width to wide rail", async () => {
    await resized(page, 390, 760);
    const dialog = await openMapDialog(page);
    await resized(page, 1200, 900);
    await marginsLaidOut(page);
    await expect(place("rail")).toBeVisible();
    await expect(dialog).toBeVisible();
    const actions = dialog.locator(".lf-page-map-action");
    await expect(actions).toHaveCount(4);
    await expect(
      actions.filter({ hasText: "options · choose · Which bracket should we use?" }),
    ).toHaveCount(1);
    await expect(dialog.getByRole("button", { name: /^Show My change/ })).toHaveCount(
      0,
    );
  });
});

test("a marker scrolled near and focused at once answers the walk keys", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE_MAP_PAGE, { events: PAGE_MAP_EVENTS });
  await openPage(page, served.url);
  await resized(page, 1440, 300);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await pageAtRest(page);
  await commandsRan.call("record", page);
  const away = await page.evaluate(() => {
    const [top] = [...document.querySelectorAll<HTMLElement>(".lf-margin-marker")]
      .filter((m) => m.checkVisibility({ visibilityProperty: true }))
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    const distance = -top!.getBoundingClientRect().top;
    top!.scrollIntoView({ block: "nearest", behavior: "instant" });
    top!.focus();
    return distance / innerHeight;
  });
  expect(away).toBeGreaterThan(2);
  await page.keyboard.press("End");
  await expect(page.locator(".lf-margin-marker:focus")).toHaveCount(1);
  expect(await commandsRan.call("ids", page)).toEqual(["margin.last"]);
});

test("Page Map-only origins do not count as margin entries", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Page Map origins",
    '<h1 id="h">The feeders</h1>' +
      '<p id="t-parser">Fit squirrel baffles</p>' +
      '<lf-draft id="t-mounts"><pre>Replace the mounts</pre></lf-draft>',
  );
  const served = await serve(source, {
    events: [commentOn("t-parser", "Check the squirrel baffle fit.")],
  });
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "t-mounts",
    verb: "edit",
    detail: { value: "Replace the mounts cleanly" },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const marker = rowFor(page, "t-parser").locator("> .lf-margin-marker");
  await marker.focus();
  await expect(marker).toHaveAttribute("aria-label", /^Thread, 1 of 1,/);
  await expect(rowFor(page, "t-mounts")).toHaveCount(0);
  await expect(
    page.getByRole("navigation", { name: "Page Map, 2 locations" }),
  ).toHaveCount(1);
  await openMapDialog(page);
  await page.getByRole("button", { name: /^Show My change · / }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#t-mounts")).toBeFocused();
  await expect(marker).not.toBeFocused();
});

test("a page drawing its own annotations keeps Page Map and the at-work bar", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const source = leafPage(
    "Page-owned threads",
    '<h1 id="t">Plan</h1><p id="b">Beta reads one way.</p>',
  ).replace("<body>", '<body data-annotations="page">');
  const served = await serve(source);
  const comment = await served.postEvent(
    commentOn("b", "Say which way?", "Beta reads one way."),
  );
  await claimPage(served, isolatedSession.env);
  await served.appendEvent({
    kind: "task_status",
    author: "agent",
    agent: "Claude",
    item: comment.id,
    state: "running",
    detail: "Rewriting Beta",
  });
  await openPage(page, served.url);
  await expect(page.locator(".lf-at-work-bar")).toHaveAttribute("data-lf-for", "b");
  const dialog = await openMapDialog(page);
  await expect(mapButton(dialog, "Open thread: Say which way?")).toBeVisible();
});

test("the small-screen map is a complete accessible sheet", async ({
  browser,
  serve,
}) => {
  const served = await serveQuestionCommented(serve);
  for (const opener of ["keyboard", "finger"] as const) {
    await test.step(opener, async () => {
      const page = await openNewPage(browser, served.url, {
        viewport: { width: 390, height: 760 },
        ...(opener === "finger" ? { hasTouch: true, isMobile: true } : {}),
      });
      await marginsLaidOut(page);
      await expect(
        page.locator('.lf-margin-cluster[data-lf-place="pin"]').first(),
      ).toBeVisible();

      const before = await scrollTop(page);
      const row = opener === "finger" ? await panelControl(page, "map") : null;
      await commandsRan.call("record", page);
      if (opener === "keyboard") await pressKeys(page, "g", "Shift+p");
      else await pressVisible(page, row!, { touch: true });
      const dialog = page.locator(".lf-page-map-dialog");
      await expect(dialog).toBeVisible();
      const sheet = (await dialog.boundingBox())!;
      expect(Math.abs(sheet.x - (390 - (sheet.x + sheet.width)))).toBeLessThanOrEqual(
        1,
      );
      expect(await commandsRan.call("said", page)).toEqual(
        opener === "keyboard"
          ? [
              ["navigation.go-to.open", "g"],
              ["navigation.page-map", "Shift+p"],
            ]
          : [["navigation.page-map", null]],
      );
      const firstAction = dialog.locator("button.lf-page-map-action").first();
      await expect(opener === "finger" ? firstAction : mapSearch(dialog)).toBeFocused();
      await expect(dialog.locator(".lf-page-map-action").first()).toHaveCSS(
        "min-height",
        "44px",
      );
      expect(await scrollTop(page)).toBe(before);
      await dialog.evaluate((d) =>
        Promise.all(d.getAnimations().map((a) => a.finished)),
      );
      expect((await seriousAxeViolations(page)).map((v) => v.id)).toEqual([]);

      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      if (opener === "finger") await expect(page.locator(".lf-fp-icon")).toBeFocused();
      else
        expect(
          await page.evaluate(() => document.activeElement === document.body),
        ).toBe(true);
      expect(await scrollTop(page)).toBe(before);
      await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /./);

      if (opener === "finger") {
        await focusInPage.call("releaseFocus", page);
        await pressKeys(page, "g", "Shift+p");
        await expect(firstAction).toBeFocused();
      }
    });
  }
});

test("an open small-screen map reconciles arriving meanings", async ({
  page,
  serve,
}) => {
  const served = await serveQuestionCommented(serve);
  for (let n = 0; n < 8; n += 1) {
    await served.appendEvent(commentOn("bracket", `Existing reading ${n}.`));
  }
  await openPage(page, served.url);
  await resized(page, 390, 480);
  const dialog = await openMapDialog(page);
  const actions = dialog.locator(".lf-page-map-action");
  await expect(actions).toHaveCount(12);
  expect(
    await dialog
      .locator(".lf-page-map-list")
      .evaluate((l) => l.scrollHeight > l.clientHeight),
  ).toBe(true);
  await tabOnto(actions.first());
  await expect(actions.first()).toBeFocused();

  await served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Claude",
    revision: 1,
    text: "A second reading arrived while the map was open.",
    anchor: { element: "bracket" },
  });
  await told(page);
  await expect(
    page.locator('.lf-margin-marker[data-lf-kinds~="comment"] .lf-badge-count'),
  ).toHaveText("10");
  await expect(actions).toHaveCount(13);
  await expect(actions.first()).toBeFocused();
});

test("a live version keeps focus on the margin location and retargets an open preview", async ({
  page,
  serve,
}) => {
  const served = await serveQuestionCommented(serve);
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);

  const rewrite = (from: string, to: string) =>
    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      QUESTION_PAGE.replace(from, to),
      "utf8",
    );

  const marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
  await marker.focus();
  await expect(marker).toBeFocused();
  rewrite("Three jobs", "Four jobs");
  await told(page);
  await expect(page.getByRole("heading", { name: "Four jobs" })).toBeVisible();
  await expect(marker).toBeFocused();

  await marker.click();
  const close = page.locator(".lf-margin-preview-close");
  await close.focus();
  await expect(close).toBeFocused();
  const marked = page.locator("#bracket");
  await expect(marked).toHaveAttribute("data-lf-mark", /\bhere\b/);
  rewrite("Three jobs", "Five jobs");
  await told(page);
  await expect(page.getByRole("heading", { name: "Five jobs" })).toBeVisible();
  await expect(close).toBeFocused();
  await expect(page.locator(".lf-margin-preview")).toBeVisible();
  await expect(marked).toHaveAttribute("data-lf-mark", /\bhere\b/);
});

test("a live version that rewords an annotated element renames its map group", async ({
  page,
  serve,
}) => {
  const served = await serve(REWORDED_PAGE, {
    events: [commentOn("topic", "Is this the plan?")],
  });
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);
  fs.writeFileSync(
    path.join(served.pageDir, "index.html"),
    REWORDED_PAGE.replace("Alpha plan", "Omega plan"),
    "utf8",
  );
  await told(page);
  await expect(page.getByRole("heading", { name: "Omega plan" })).toBeVisible();

  const dialog = await openMapDialog(page);
  await expect(
    dialog.getByRole("heading", { name: "heading · Omega plan", exact: true }),
  ).toBeVisible();
  await mapSearch(dialog).fill("Alpha");
  await expect(dialog.locator(".lf-page-map-group:visible")).toHaveCount(0);
});

test("a live version that rewrites a thread's passage keeps the user on its map row", async ({
  page,
  serve,
}) => {
  const served = await serve(REWORDED_PAGE, {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "Is this the plan?",
        anchor: { element: "topic", quote: "Alpha" },
      },
    ],
  });
  await openPage(page, served.baseUrl);
  const dialog = await openMapDialog(page);
  const row = mapButton(dialog, "Open thread: Is this the plan?");
  await mapSearch(dialog).press("ArrowDown");
  await expect(row).toBeFocused();
  fs.writeFileSync(
    path.join(served.pageDir, "index.html"),
    REWORDED_PAGE.replace("Alpha plan", "Omega plan"),
    "utf8",
  );
  await told(page);
  await expect(dialog.getByRole("heading", { name: /Omega plan/ })).toBeVisible();
  await rendered(page);
  await expect(row).toBeFocused();
});

test("a version comparison joins the same map and leaves with it", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await served.publish(
    2,
    QUESTION_PAGE.replace("Three jobs", "Four jobs"),
    "The heading now names four jobs.",
  );
  await openPage(page, served.versionUrl(2));
  await compareWith(page, 1);
  await expect(
    page.locator('.lf-margin-marker[data-lf-kinds~="change"]'),
  ).not.toHaveCount(0);
  const dialog = await openMapDialog(page);
  await expect(
    dialog.locator('[data-lf-map-item^="change:"] .lf-page-map-action-context'),
  ).toHaveText("v1 → v2");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await compareWith(page, 1);
  await expect(page.locator('.lf-margin-marker[data-lf-kinds~="change"]')).toHaveCount(
    0,
  );
});

for (const later of [false, true]) {
  const turns = later ? "after its press" : "in its press";
  test(
    `a Page Map disclosure that turns ${turns} lands on the row it opens and keeps the user as it closes`,
    { tag: later ? ["@firefox", "@webkit"] : [] },
    async ({ page, serve }) => {
      const served = await serve(
        leafPage("Map disclosure", '<p id="target">Review.</p>'),
      );
      await openPage(page, served.url);
      await marginPageMap.call("offerDisclosure", page, later);
      const dialog = await openMapDialog(page);
      const door = mapButton(dialog, "Expand choices");
      const child = mapButton(dialog, "Revealed choice");
      const press = async () => {
        await door.click();
        if (!later) return;
        await rendered(page);
        await expect(door).toBeFocused();
        await marginPageMap.call("settleDisclosure", page);
      };

      await press();
      await expect(child).toBeFocused();
      await press();
      await expect(child).toHaveCount(0);
      await rendered(page);
      await expect(door).toBeFocused();
      await press();
      await expect(child).toBeFocused();
    },
  );
}

test("a Page Map disclosure's row that arrives after the user goes to the search leaves them there", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Map disclosure", '<p id="target">Review.</p>'));
  await openPage(page, served.url);
  await marginPageMap.call("offerDisclosure", page, true);
  const dialog = await openMapDialog(page);
  const search = mapSearch(dialog);
  await mapButton(dialog, "Expand choices").click();
  await search.click();
  await expect(search).toBeFocused();
  await marginPageMap.call("settleDisclosure", page);
  await expect(mapButton(dialog, "Revealed choice")).toBeVisible();
  await rendered(page);
  await expect(search).toBeFocused();
});

test("Page Map keys stand at its own scope", async ({ page, serve }) => {
  const served = await serve(PAGE_MAP_PAGE, { events: PAGE_MAP_EVENTS });
  await openPage(page, served.url);
  const dialog = await openMapDialog(page);
  const search = mapSearch(dialog);
  await expect(search).toBeFocused();
  await search.fill("Map note 12");
  await page.keyboard.press("ArrowDown");
  await expect(
    dialog.locator("button.lf-page-map-action:visible").first(),
  ).toBeFocused();
  await page.keyboard.press("w");
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(search).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test(
  "going back under the Page Map lands where going back does",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(NOTED_PAGE);
    await openPage(page, served.url);
    const dialog = page.getByRole("dialog", { name: "Page Map", exact: true });

    const back = async (mapping: boolean) => {
      await pushHashes(page);
      await focusInPage.call("releaseFocus", page);
      if (mapping) await openMapDialog(page);
      await page.goBack();
      await page.waitForURL(/#first$/);
      await expect(dialog).toBeHidden();
      await rendered(page);
      return page.evaluate(() => [
        location.hash,
        scrollY,
        document.activeElement?.tagName ?? null,
        document.activeElement?.className ?? null,
      ]);
    };

    const plain = await back(false);
    expect(await back(true)).toEqual(plain);
  },
);

test("navigation preserves search words for plain reopen while overflow opens clear", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);

  const backToFirst = async (dialog: Locator, words: string) => {
    await page.goBack();
    await page.waitForURL(/#first$/);
    await expect(dialog).toBeHidden();
    await consumeBrowserErrors(page, { code: "words-left-screen", words });
  };

  await test.step("words taken by a move come back with their selection on plain reopen", async () => {
    await pushHashes(page);
    const dialog = await openMapDialog(page);
    const search = mapSearch(dialog);
    await expect(search).toBeFocused();
    await page.keyboard.type("noted map");

    await page.evaluate(() => {
      const nav = (
        window as unknown as {
          navigation: EventTarget & {
            currentEntry: { getState(): unknown };
            updateCurrentEntry(o: { state: unknown }): void;
          };
        }
      ).navigation;
      nav.updateCurrentEntry({ state: nav.currentEntry.getState() ?? null });
      const win = window as Window & { cancelled?: number };
      win.cancelled = 0;
      const cancel = (event: Event) => {
        const navEvt = event as Event & { navigationType: string };
        if (navEvt.navigationType !== "traverse" || !navEvt.cancelable) return;
        win.cancelled = (win.cancelled ?? 0) + 1;
        navEvt.preventDefault();
        nav.removeEventListener("navigate", cancel);
      };
      nav.addEventListener("navigate", cancel);
      history.back();
    });
    await page.waitForFunction(
      () => ((window as Window & { cancelled?: number }).cancelled ?? 0) > 0,
    );
    await rendered(page);
    await expect(dialog).toBeVisible();
    await expect(search).toHaveValue("noted map");

    await search.evaluate((el) =>
      (el as HTMLInputElement).setSelectionRange(1, 4, "backward"),
    );
    await backToFirst(dialog, "noted map");
    await openMapDialog(page);
    await expect(search).toHaveValue("noted map");
    expect(
      await search.evaluate((el) => {
        const i = el as HTMLInputElement;
        return [i.selectionStart, i.selectionEnd, i.selectionDirection];
      }),
    ).toEqual([1, 4, "backward"]);
    await pressKeys(page, "Escape", "Escape");
    await expect(dialog).toBeHidden();
  });

  await test.step("overflow opening clears stale search words and focuses an entry", async () => {
    await pushHashes(page);
    const dialog = await openMapDialog(page);
    const search = mapSearch(dialog);
    await expect(search).toBeFocused();
    await page.keyboard.type("no row says this");
    await backToFirst(dialog, "no row says this");
    await marginPageMap.call("offerDetails", page, 24, true);
    await page.locator(".lf-margin-spill:visible").first().click();
    await expect(dialog).toBeVisible();
    await expect(search).toHaveValue("");
    await expect(dialog.locator("button.lf-page-map-action:focus")).toBeVisible();
  });
});

test(
  "the words selected on the page come back as Escape closes the Page Map",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE);
    await openPage(page, served.url);
    const words = page.locator("#lede");
    await words.dblclick({ position: { x: 45, y: 8 } });
    const selected = () => page.evaluate(() => String(getSelection()).trim());
    const word = await selected();
    expect(word).not.toBe("");

    await openMapDialog(page);
    await page.keyboard.type("zebra");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-page-map-dialog")).toHaveCount(0);
    await expect.poll(selected).toBe(word);

    await page.keyboard.press("c");
    await expect(
      page.getByRole("group", { name: `Comment on “${word}”` }),
    ).toBeFocused();
  },
);

test("a margin entry says where it stands only while focus is on it", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serveQuestionCommented(serve)).url);
  await resized(page, 1440, 900);
  const place = /\d+ of \d+|percent down/;
  // What each entry is called and, at rest, what the pointer reads over it.
  const words = await page
    .locator(".lf-margin-entry")
    .evaluateAll((entries: HTMLElement[]) =>
      entries.flatMap((entry) => [entry.getAttribute("aria-label"), entry.title]),
    );
  expect(words.length).toBeGreaterThan(0);
  expect(words.filter((said) => place.test(said ?? ""))).toEqual([]);

  const markers = page.locator(".lf-margin-marker:visible");
  const count = await markers.count();
  expect(count).toBeGreaterThan(1);
  await markers.first().focus();
  await page.keyboard.press("Home");
  const said: string[] = [];
  for (let i = 0; i < count; i += 1) {
    said.push((await page.locator(":focus").getAttribute("aria-label"))!);
    await page.keyboard.press("ArrowDown");
  }
  for (const name of said) expect(name).toMatch(/\d+ of \d+, \d+ percent down/);
  expect(said.find((name) => name.includes("Which bracket"))).toMatch(
    /percent down.*Which bracket/,
  );

  const target = await page
    .locator(":focus")
    .evaluate(
      (node) =>
        node.closest<HTMLElement>("[data-lf-margin-for]")!.dataset["lfMarginFor"],
    );
  const marker = page.locator(`[data-lf-margin-for="${target}"] > .lf-margin-marker`);
  // Leaving for the page and moving straight to another control each take it out again.
  for (const leave of [
    () => page.locator("main h1").click(),
    () => page.keyboard.press("Tab"),
  ]) {
    await marker.focus();
    await expect(marker).toHaveAttribute("aria-label", place);
    await leave();
    await expect(marker).not.toBeFocused();
    await expect(marker).not.toHaveAttribute("aria-label", place);
  }
});

/** What the readers of where the user is hear as focus moves between the margin, the
 *  Page Map and a thread's card. */
const HEARD_PLACES = {
  overflow: ".lf-margin-spill",
  toggle: ".lf-margin-more",
  marker: ".lf-margin-marker",
  map: "dialog.lf-page-map-dialog *",
  thread: ".lf-margin-preview *",
  block: "main > *",
};
const THREAD_ON_P2 = commentOn("p2", "Does the second passage say enough?");

async function heard(page: Page) {
  await rendered(page);
  return marginPageMap.call("heardSince", page, HEARD_PLACES);
}
/** `heard`, less the engine's own focus on a pressed control, which WebKit and Firefox
 *  don't always give. */
const heardLandings = async (page: Page) =>
  (await heard(page)).filter(([, cause]) => cause !== "press");

async function openHearing(
  page: Page,
  serve: ServeFixture,
  events: readonly ReturnType<typeof commentOn>[] = [],
) {
  await openPage(page, (await serve(NOTED_PAGE, { events })).url);
  await resized(page, 1440, 900);
  await marginPageMap.call("hear", page);
}

/** Unfold the first passage's cluster and open the Page Map from its overflow, with
 *  focus on the map's first row. */
async function mapOverOptions(page: Page) {
  await marginPageMap.call("offerDetails", page, 24, false);
  const dialog = page.getByRole("dialog", { name: "Page Map", exact: true });
  const overflow = page.locator(".lf-margin-spill:visible").first();
  const more = page.locator('[data-lf-margin-for="p1"] > .lf-margin-more');
  await expect(more).toBeVisible();
  await more.focus();
  const open = async () => {
    await overflow.focus();
    await page.keyboard.press("Enter");
    await expect(dialog.locator(".lf-page-map-action:focus")).toBeVisible();
    await heard(page);
  };
  await open();
  return { dialog, overflow, more, open };
}

test(
  "each return out of a map over a cluster's options lands once",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openHearing(page, serve);
    const { dialog, overflow, more, open } = await mapOverOptions(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(overflow).toBeFocused();
    expect(await heard(page)).toEqual([["overflow", "return"]]);

    // A row whose act moves nobody closes the map the same way.
    await open();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(overflow).toBeFocused();
    expect(await heard(page)).toEqual([["overflow", "return"]]);

    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
    expect(await heard(page)).toEqual([["toggle", "return"]]);
    await page.keyboard.press("Escape");
    await expect(page.locator("body")).toBeFocused();
    expect(await heard(page)).toEqual([[null, "move"]]);

    // Once the options fit, the overflow that opened the map has gone as it closes.
    await more.focus();
    await open();
    await marginPageMap.call("offerDetails", page, 2, false);
    await expect(overflow).toHaveCount(0);
    await heard(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator("body")).toBeFocused();
    expect(await heard(page)).toEqual([[null, "move"]]);
  },
);

test(
  "Back from a thread the Page Map went to leaves `c` with the page",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "A long plan",
        Array.from(
          { length: 60 },
          (_, i) => `<p id="p${i}">Paragraph ${i} of a plan long enough to scroll.</p>`,
        ).join(""),
      ),
    );
    await served.postEvent({
      kind: "comment",
      revision: 1,
      anchor: { element: "p50" },
      text: "Is this still right?",
    });
    await openPage(page, served.baseUrl);
    const dialog = await openMapDialog(page);
    await dialog.getByRole("button", { name: /Is this still right/ }).click();
    await expect(page.locator(".lf-margin-preview")).toBeVisible();
    await page.goBack();
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await rendered(page);
    await page.keyboard.press("c");
    await page.keyboard.type("Who brings the chairs?");
    await sending(page, "the page's comment", () => page.keyboard.press("Enter"));
    const sent = (await served.readEvents()).filter(({ author }) => author === "user");
    expect(sent.at(-1)).toMatchObject({
      kind: "comment",
      text: "Who brings the chairs?",
    });
  },
);

test("a thread row in a map over options lands on its thread", async ({
  page,
  serve,
}) => {
  await openHearing(page, serve, [THREAD_ON_P2]);
  const { dialog } = await mapOverOptions(page);
  await page.keyboard.press("End");
  await expect(dialog.locator(".lf-page-map-action:focus")).toContainText(
    THREAD_ON_P2.text,
  );
  await heard(page);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".lf-margin-preview :focus")).toHaveCount(1);
  expect(await heard(page)).toEqual([
    [null, "move"],
    ["thread", "move"],
  ]);
});

test("a thread card hands on the user it held once its close has drawn", async ({
  page,
  serve,
}) => {
  const onTitle = "Is this the right title?";
  await openHearing(page, serve, [THREAD_ON_P2, commentOn("t", onTitle)]);
  const card = page.locator(".lf-margin-preview");
  const close = card.locator(".lf-margin-preview-close");
  const marker = page.locator('[data-lf-margin-for="p2"] > .lf-margin-marker');
  const opened = async (open: () => Promise<void>) => {
    await open();
    await expect(card.locator(":focus")).toHaveCount(1);
    await heard(page);
  };
  const byKey = async () => {
    await marker.focus();
    await page.keyboard.press("Enter");
  };
  const byPointer = () => marker.click();

  await test.step("Close, keyed or pressed, hands back to the marker", async () => {
    await opened(byKey);
    await close.focus();
    await heard(page);
    await page.keyboard.press("Enter");
    await expect(marker).toBeFocused();
    expect(await heard(page)).toEqual([["marker", "return"]]);

    await opened(byPointer);
    await close.click();
    await expect(marker).toBeFocused();
    expect(await heardLandings(page)).toEqual([["marker", "return"]]);
  });

  await test.step("Escape lets the user go", async () => {
    await opened(byKey);
    await page.keyboard.press("Escape");
    await expect(page.locator("body")).toBeFocused();
    expect(await heard(page)).toEqual([[null, "move"]]);
  });

  await test.step("another thread's marker lands in the thread it opens", async () => {
    await opened(byPointer);
    await page.locator('[data-lf-margin-for="t"] > .lf-margin-marker').click();
    await expect(card).toContainText(onTitle);
    await expect(card.locator(":focus")).toHaveCount(1);
    const moves = await heard(page);
    expect(moves.at(-1)).toEqual(["thread", "move"]);
    expect(moves).not.toContainEqual(["marker", "return"]);
  });

  await test.step("the marker pressed as the card fades keeps the card", async () => {
    await close.click();
    await expect(card).toBeHidden();
    await opened(byPointer);
    // A card closed before it has begun to fade in goes with no fade to hold.
    await expect(card).toHaveCSS("opacity", "1");
    await card.evaluate((node) =>
      node.addEventListener("transitionrun", (event) => {
        if (
          (event as TransitionEvent).propertyName === "opacity" &&
          (node as HTMLElement).inert
        )
          for (const fade of node.getAnimations()) fade.pause();
      }),
    );
    await close.click();
    await expect
      .poll(() =>
        card.evaluate((node) =>
          node.getAnimations().some((fade) => fade.playState === "paused"),
        ),
      )
      .toBe(true);
    await marker.click();
    await expect(card.locator(":focus")).toHaveCount(1);
    expect(await heardLandings(page)).toEqual([
      ["marker", "return"],
      ["thread", "move"],
    ]);
    await expect(card).toBeVisible();
    await expect(card).not.toHaveAttribute("inert", "");
  });
});

// Four further actions fold the thread among the cluster's hidden options; five fold it
// past them, into the Page Map's overflow.
for (const details of [4, 5]) {
  test(`a walked card on an option of a cluster of ${details} closes onto its More`, async ({
    page,
    serve,
  }) => {
    await openHearing(page, serve, [THREAD_ON_P2]);
    await marginPageMap.call("offerActs", page, details);
    const card = page.locator(".lf-margin-preview");
    await page.locator("main h1").click();
    await page.keyboard.press("t");
    await expect(card).toContainText(THREAD_ON_P2.text);
    const cluster = page.locator('[data-lf-margin-for="p2"]');
    await expect(cluster.locator(".lf-margin-options")).toBeVisible();
    await heard(page);
    await card.locator(".lf-margin-preview-close").click();
    await expect(cluster.locator("> .lf-margin-more")).toBeFocused();
    expect(await heardLandings(page)).toEqual([["toggle", "return"]]);
  });
}
