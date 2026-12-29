/** Leaf menu, submenus, combobox search, copy link, Versions travel, failed-save reporting, and tabbed Questions/Tasks views in the floating panel. */
import type { Locator, Page } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  boxOf,
  openQuestions,
  openThreads,
  overPlainHttp,
  pressKeys,
  saveSource,
  showDone,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { tokenColour } from "../../harness/rings.ts";
import {
  leafJson,
  leafPage,
  LONG_PAGE,
  runLeaf,
  startWork,
} from "../../harness/serve.ts";
import {
  allowClipboard,
  closePanelMenu,
  expectNear,
  openPage,
  openTouchPage,
  panelMenu,
  panelMenuAt,
  panelSettled,
  panelTab,
  panelTabButton,
  previewParts,
  rendered,
  resized,
  roundTrip,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { fieldPress } from "../drafts/helpers.ts";
import { latestPress } from "../projection/helpers.ts";
import {
  claimPage,
  commandsRan,
  expectPlaceholder,
  expectRest,
  expectSays,
  expectSelected,
  expectValue,
  field,
  floating,
  fromBody,
  headOf,
  leafBtn,
  openWithScript,
  panel,
  QUESTION_PAGE,
  settled,
  threadReading,
  viewOf,
} from "./helpers.ts";
import { UNDO_PAGE } from "../../harness/pages.ts";

const menuRow = (menu: Locator, id: string) =>
  menu.locator(`.lf-fp-item[data-lf-row="${id}"]`);
const menuItems = (menu: Locator) => menu.locator(".lf-fp-item");
const menuSearch = (page: Page) => page.getByRole("combobox", { name: "Search menu" });

test("Copy link works from Menu, over plain HTTP, and falls back to About when refused", async ({
  browser,
  context,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);

  await test.step("one press in Menu copies the link and About holds Leaf/session rows", async () => {
    await allowClipboard(context);
    await floating(page, served.url);
    const menu = await panelMenu(page);
    const row = menuRow(menu, "share");
    await expect(row).toHaveText("Copy link");
    expect((await previewParts(row)).at(-1)!.startsWith("Grants access")).toBe(true);
    await expect(menuRow(menu, "about")).toHaveCount(1);
    await expect(menuRow(menu, "leaf")).toHaveCount(0);
    await row.click();
    await panelSettled(page, false);
    await expectPlaceholder(page, /^Link copied/);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
      /^http:\/\/.*[?&]t=/,
    );
  });

  await test.step("plain HTTP without Clipboard API still copies link in one press", async () => {
    await page.evaluate(() => navigator.clipboard.writeText(""));
    const { context: remoteCtx, url: remoteUrl } = await overPlainHttp(
      browser,
      served.baseUrl,
    );
    await allowClipboard(remoteCtx);
    const remote = await openPage(await remoteCtx.newPage(), remoteUrl);
    expect(
      await remote.evaluate(
        () => !isSecureContext && navigator.clipboard === undefined,
      ),
    ).toBe(true);
    const row = menuRow(await panelMenu(remote), "share");
    await expect(row).toHaveText("Copy link");
    await row.click();
    await panelSettled(remote, false);
    await expectPlaceholder(remote, /^Link copied/);
    await openPage(remote, served.baseUrl);
    expect(await remote.evaluate(() => navigator.clipboard.readText())).toMatch(
      /^http:\/\/.*[?&]t=/,
    );
  });

  await test.step("refused clipboard opens About on the selectable link and leaves no error", async () => {
    const refused = await openWithScript(
      browser,
      served.url,
      "Clipboard.prototype.writeText = () => Promise.reject(new Error('refused'));",
    );
    await menuRow(await panelMenu(refused), "share").click();
    const about = refused.getByRole("dialog", {
      name: "About this page",
      exact: true,
    });
    await expect(about.locator("dt:text-is('Link') + dd > span")).toContainText(
      /^http:\/\/.*[?&]t=/,
    );
    await expect(
      about.getByRole("button", { name: "Copy Link", exact: true }),
    ).toBeVisible();
    await pressKeys(refused, "Escape");
    await expect(
      (await panelMenu(refused)).locator('[data-lf-row="errors"]'),
    ).toHaveCount(0);
  });
});

test("the Leaf menu stays inside a short window over a tall view", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE, { comments: 20 })).url);
  await resized(page, 1280, 360);
  await openThreads(page);
  await expect(viewOf(page, "threads")).toBeVisible();
  await settled(page);

  const menu = await panelMenu(page);
  const items = menuItems(menu);
  await expect(items.first()).toBeVisible();
  const [box, leaf] = [await boxOf(menu), await boxOf(leafBtn(page))];
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(leaf.y);
  await items.last().scrollIntoViewIfNeeded();
  await expect(items.last()).toBeInViewport();
});

test("menu search finds rows, threads, commands, versions, and announces one command on Enter", async ({
  page,
  serve,
}) => {
  const search = menuSearch(page);

  await test.step("searches rows, threads, commands, and Enter announces once", async () => {
    const served = await serve(LONG_PAGE);
    appendComment(served, "Is the window long enough?", { author: "agent" });
    await floating(page, served.url);

    await panelMenu(page);
    await search.fill("Capture area");
    await commandsRan.call("record", page);
    await rendered(page);
    await pressKeys(page, "Enter");
    await expect(page.locator("html")).toHaveAttribute("data-lf-capture-area", "");
    expect(await commandsRan.call("said", page)).toEqual([
      ["capture.area.open", "Enter"],
    ]);
    await pressKeys(page, "Escape");
    await expect(page.locator("html")).not.toHaveAttribute("data-lf-capture-area", "");

    const menu = await panelMenu(page);
    const items = menuItems(menu);
    await expect(panel(page)).toHaveAttribute("data-lf-search", "menu");
    await search.click();
    await expect(search).toBeFocused();
    const annotations = menuRow(menu, "group:annotate");
    await expect(annotations).toBeVisible();
    await page.keyboard.type("draw");
    const draw = menuRow(menu, "command:draw.mode.enter");
    await expect(draw).toBeVisible();
    await expect(annotations).toHaveCount(0);
    await expect(items.last()).toHaveText("Search commands for “draw”");
    await expect(
      menu.locator(".lf-fp-item:not(:disabled):not([tabindex='-1'])"),
    ).toHaveCount(0);
    await expectSelected(draw);
    await pressKeys(page, "ArrowDown");
    await expect(search).toBeFocused();
    await expectSelected(items.last());
    await pressKeys(page, "ArrowUp");
    await expect(search).toBeFocused();
    await expectSelected(draw);
    await pressKeys(page, "ArrowUp");
    await expect(search).toBeFocused();
    await expectSelected(items.last());

    await page.keyboard.type("s");
    await expect(search).toHaveValue("draws");
    await expect(items.last()).toHaveText("Ask Claude “draws”");
    await expectSelected(items.last());
    for (const [words, last] of [
      ["F7", "Search commands for “F7”"],
      ["g t", "Search commands for “g t”"],
      ["esc", "Ask Claude “esc”"],
    ] as const) {
      await search.fill(words);
      await expect(items).toHaveText([last]);
    }
    await pressKeys(page, "Escape");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(annotations).toBeVisible();
    await search.fill("annotations");
    await expect(items.first()).toHaveAttribute("data-lf-row", "group:annotate");
    await expectSelected(items.first());
    await pressKeys(page, "Escape");
    await expect(search).toHaveValue("");
    await expect(annotations).toBeVisible();
    await pressKeys(page, "Escape");
    await panelSettled(page, false);

    await panelMenu(page);
    await search.click();
    await page.keyboard.type("window long");
    await expect(items.first()).toContainText("Is the window long");
    await pressKeys(page, "Enter");
    await panelSettled(page, true, "thread");
    const back = headOf(page, ".lf-fp-back");
    await expect(back).toHaveAccessibleName("Back to Menu");
    await back.click();
    await panelSettled(page, true, "menu");
    await expect(search).toHaveValue("window long");
    await closePanelMenu(page);

    await panelMenu(page);
    await search.click();
    await page.keyboard.type("undo");
    await pressKeys(page, "ArrowUp");
    await expectSelected(items.last());
    await pressKeys(page, "Enter");
    await expect(page.getByRole("combobox", { name: "Search commands" })).toHaveValue(
      "undo",
    );
    await pressKeys(page, "Escape");
  });

  await test.step("comment words find their titled thread and not Undo; version search opens versions", async () => {
    const served = await serve(LONG_PAGE);
    const root = appendComment(served, "Is the window long enough?");
    served.appendEvent({
      kind: "thread_title",
      author: "agent",
      agent: "Claude",
      thread: root,
      title: "Reading span",
    });
    await floating(page, served.baseUrl);
    const menu = await panelMenu(page);
    const undoRow = menuRow(menu, "command:history.undo");
    await expect(undoRow).toContainText("Is the window long enough?");
    await search.click();
    await page.keyboard.type("undo");
    await expectSelected(undoRow);
    await pressKeys(page, "Escape");
    await page.keyboard.type("window long");
    await expect(undoRow).toHaveCount(0);
    await pressKeys(page, "Enter");
    await panelSettled(page, true, "thread");
    await expect(page.locator(".lf-fp-card .lf-page-thread")).toContainText(
      "Is the window long enough?",
    );
    await pressKeys(page, "Escape");

    await served.publish(
      2,
      LONG_PAGE.replace("Paragraph 0.", "Reworded."),
      "tightened",
    );
    await waitForRevision(page, 2);
    await expect(page.locator("#p0")).toContainText("Reworded.");
    const menuAfter = await panelMenu(page);
    await search.fill("tightened");
    const found = menuAfter.locator(".lf-fp-item[data-lf-row^='version:']");
    await expect(found).toHaveCount(1);
    await expect(found).toContainText("tightened");
    await expect(found).toContainText("Version");
    await expect(menuAfter.getByText("Nothing matches.")).toHaveCount(0);
    await search.fill("v1");
    await expect(found).toHaveCount(1);
    await found.click();
    await expect(page.locator("#p0")).toContainText("Paragraph 0.");
  });

  await test.step("unmatched search words hand off to the page comment box and stash prior draft", async () => {
    const served = await serve(LONG_PAGE);
    await floating(page, served.url);
    for (const typed of ["dark mode", "dark"]) {
      const menu = await panelMenu(page);
      await search.click();
      await page.keyboard.type(typed);
      await expect(menuItems(menu)).toHaveText([`Ask Claude “${typed}”`]);
      await pressKeys(page, "Enter");
      await expect(field(page)).toBeFocused();
      await expectValue(page, typed);
      expect(
        await field(page).evaluate((el) => [
          (el as HTMLTextAreaElement).selectionStart,
          (el as HTMLTextAreaElement).selectionEnd,
        ]),
      ).toEqual([typed.length, typed.length]);
      await pressKeys(page, "ControlOrMeta+Home", "Escape");
      await expectValue(page, typed);
    }
    await panelMenu(page);
    await page.getByRole("button", { name: "Threads 0", exact: true }).click();
    await expect(page.locator(".lf-fp-draft")).toContainText("dark mode");
    await roundTrip(page);
    expect((await served.readEvents()).filter((e) => e.kind === "comment")).toEqual([]);
  });
});

test("menu groups, chevrons, Navigate routes, sub-views, and layers close cleanly to Leaf", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE, { comments: 1 })).url);

  await test.step("chevrons align, groups mark data-lf-opens, and Navigate lists desktop routes", async () => {
    await expect(page.locator(".lf-fp-row > button")).toHaveCount(1);
    const menu = await panelMenu(page);
    const drawn = await menu.locator(".lf-fp-chevron").evaluateAll((list) =>
      list.map((c) => {
        const [s, b] = [getComputedStyle(c), c.getBoundingClientRect()];
        return {
          fill: s.fill,
          stroke: s.stroke,
          width: b.width,
          right: Math.round(b.right),
        };
      }),
    );
    expect(drawn.length).toBeGreaterThanOrEqual(3);
    expect(drawn.every((c) => c.fill === "none" && c.stroke !== "none")).toBe(true);
    expect(new Set(drawn.map((c) => `${c.width}:${c.right}`)).size).toBe(1);
    expect(drawn[0]!.width).toBe(12);
    for (const opens of ["Navigate", "Annotations"]) {
      await expect(
        menu.locator(".lf-fp-item[data-lf-opens]", { hasText: opens }),
      ).toHaveCount(1);
    }
    await expect(
      menu.locator(".lf-fp-item[data-lf-opens]", { hasText: "Keyboard shortcuts" }),
    ).toHaveCount(0);

    const listed = (await panelMenuAt(page, "navigate")).locator(
      ".lf-fp-item .lf-fp-label",
    );
    for (const label of [
      "Search page",
      "Align current item at top",
      "Resume writing",
      "Restore selection",
    ]) {
      await expect(listed.filter({ hasText: label })).toHaveCount(1);
    }
    await closePanelMenu(page);
  });

  await test.step("menu group opens over Menu, steps back, returns focus to Leaf, and handles modes", async () => {
    const view = viewOf(page, "group");
    const back = headOf(page, ".lf-fp-back");
    const search = menuSearch(page);
    const annotations = menuRow(viewOf(page, "menu"), "group:annotate");

    await panelMenuAt(page, "annotate");
    await expect(headOf(page, ".lf-fp-title")).toHaveText("Annotations");
    await expect(back).toHaveAccessibleName("Back to Menu");
    await expect(view.locator(".lf-fp-item", { hasText: "Draw mode" })).toBeVisible();
    await expect(view.locator("hr")).toHaveCount(0);
    await expect(
      view.locator(".lf-fp-item", { hasText: "Search commands" }),
    ).toHaveCount(0);
    await back.click();
    await panelSettled(page, true, "menu");
    await expect(annotations).toBeVisible();

    await resized(page, 800, 400);
    await expect(search).toBeFocused();
    while ((await annotations.getAttribute("aria-selected")) !== "true")
      await pressKeys(page, "ArrowDown");
    await pressKeys(page, "Enter");
    await panelSettled(page, true, "group");
    await expect(menuItems(view).first()).toBeFocused();
    await pressKeys(page, "Escape");
    await panelSettled(page, true, "menu");
    await expect(search).toBeFocused();
    await expect(annotations).toBeInViewport({ ratio: 1 });
    await resized(page, 1200, 900);
    await pressKeys(page, "Escape");
    await panelSettled(page, false);
    await expect(leafBtn(page)).toBeFocused();

    await menuRow(
      await panelMenuAt(page, "annotate"),
      "command:design.mode.enter",
    ).click();
    await panelSettled(page, false);
    await expect(leafBtn(page)).toBeFocused();
    await pressKeys(page, "Escape");
    await expect(page.locator(".lf-legend-box")).toHaveCount(0);

    await pressKeys(page, "t");
    await writeField(field(page), "An unfinished reply");
    await menuRow(await panelMenu(page), "keyboard").click();
    const reference = page.locator(".lf-command-reference");
    await expect(reference).toBeVisible();
    await pressKeys(page, "Escape");
    await expect(reference).toBeHidden();
    await expect(leafBtn(page)).toBeFocused();
    await pressKeys(page, "t");
    await expect(viewOf(page, "thread")).toBeVisible();
    await expectValue(page, "An unfinished reply");
    await pressKeys(page, "Escape");

    await (
      await panelMenu(page)
    )
      .locator(".lf-fp-item", { hasText: "Fold to the icon" })
      .click();
    await expectRest(page, "mark");
    await expect(leafBtn(page)).toBeFocused();
  });
});

test("a triple-click on Back from a menu group goes back once without undoing", async ({
  page,
  serve,
}) => {
  const served = await serve(UNDO_PAGE);
  await floating(page, served.url);
  await sending(page, "the pick", () => page.locator("#opt-a").click());
  await panelMenuAt(page, "annotate");
  const box = await boxOf(headOf(page, ".lf-fp-back"));
  const [px, py] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.click(px, py, { clickCount: 3 });
  await panelSettled(page, true, "menu");
  expect(
    await page.evaluate(
      ([x, y]: readonly [number, number]) =>
        Boolean(document.elementFromPoint(x, y)?.closest(".lf-fp-item")),
      [px, py] as const,
    ),
  ).toBe(true);
  await expect(menuSearch(page)).toBeFocused();
  await expect(page.locator("lf-option[selected]")).toHaveAttribute("id", "opt-a");
  expect((await served.readEvents()).at(-1)!.kind).not.toBe("undo");
});

for (const reduceMotion of [false, true] as const) {
  test(`the Leaf menu is one tab stop walked by its keys (reducedMotion=${reduceMotion})`, async ({
    page,
    serve,
  }) => {
    await floating(page, (await serve(LONG_PAGE, { comments: 1 })).url);
    if (reduceMotion) await page.emulateMedia({ reducedMotion: "reduce" });
    await leafBtn(page).click();
    await pressKeys(page, "ArrowRight");
    const search = menuSearch(page);
    await expect(search).toBeFocused();
    const menu = viewOf(page, "menu");
    const rows = menu.locator(".lf-fp-item:not(:disabled)");
    await expect(
      menu.locator(".lf-fp-item:not(:disabled):not([tabindex='-1'])"),
    ).toHaveCount(0);

    await pressKeys(page, "ArrowDown");
    await expect(search).toBeFocused();
    await expectSelected(rows.first());
    await pressKeys(page, "ArrowUp");
    await expectSelected(rows.last());
    await pressKeys(page, "ArrowRight");
    await expect(await panelTab(page, "Questions")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await pressKeys(page, "ArrowLeft");
    await expect(search).toBeFocused();
    await pressKeys(page, "Escape");
    await panelSettled(page, false);
    await expect(leafBtn(page)).toBeFocused();

    await fromBody(page, "o", "ArrowRight");
    await expect(search).toBeFocused();
    await page.keyboard.type("ver");
    await expect(search).toHaveValue("ver");
    await pressKeys(page, "Escape");
    await expect(search).toHaveValue("");
    await pressKeys(page, "Escape");
    await panelSettled(page, false);

    const threads = viewOf(page, "threads");
    await leafBtn(page).focus();
    await pressKeys(page, "g", "Shift+T");
    await expect(threads).toBeVisible();
    await pressKeys(page, "Escape");
    await expect(threads).toHaveCount(0);
  });
}

test("the Leaf menu states agent status once in ink and holds rows still under arriving news", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await test.step("states working status once in ink beside tab counts", async () => {
    const served = await serve(QUESTION_PAGE);
    await claimPage(served.pageDir, isolatedSession.env);
    await startWork(served.pageDir, "Drafting the rollout", isolatedSession.env);
    await floating(page, served.url);
    const head = (await panelMenu(page)).locator(".lf-fp-state");
    const summary = head.locator("> .lf-fp-summary");
    await expect(summary).toHaveText(/^Drafting the rollout/);
    await expect(
      (await panelTab(page, "Questions")).locator(".lf-fp-count"),
    ).toHaveText("2");
    await expect(panelTabButton(page, "Tasks").locator(".lf-fp-count")).toHaveText("1");
    await expect(head.locator("> *")).toHaveCount(1);
    await expect(summary).toHaveCSS("color", await tokenColour(page, "--lf-ink"));
  });

  await test.step("news under open menu moves neither head nor rows until reopened", async () => {
    const served = await serve(LONG_PAGE);
    await claimPage(served.pageDir, isolatedSession.env);
    await floating(page, served.url);
    const menu = await panelMenu(page);
    const head = menu.locator(".lf-fp-state");
    await expect(head.locator(".lf-fp-summary")).toHaveText("Away");
    await settled(page);

    const readBoxes = () =>
      page.evaluate(() =>
        [
          ...document.querySelectorAll(
            ".lf-fp-menu > .lf-fp-state, .lf-fp-menu .lf-fp-item, .lf-fp-menu .lf-fp-rule",
          ),
        ].map((n) => {
          const r = n.getBoundingClientRect();
          return [r.top, r.height];
        }),
      );
    const before = await readBoxes();
    let task: string | undefined;
    for (const line of [
      "Drafting the rollout plan for the schema migration across every cluster",
      "Checking",
    ]) {
      task = await startWork(served.pageDir, line, isolatedSession.env, { task });
      await expect(head.locator("span").first()).toContainText(line);
      expect(await readBoxes()).toEqual(before);
    }

    await served.publish(2, LONG_PAGE.replaceAll("Filler.", "Filler!"), "revised");
    await told(page);
    expect(await readBoxes()).toEqual(before);
    await closePanelMenu(page);
    await expect(
      (await panelMenu(page)).locator(".lf-fp-item", { hasText: /Open latest · v2/ }),
    ).toBeVisible();
  });
});

test("Versions travel opens from Menu and g V, aligns columns, and takes version digits", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await served.publish(2, LONG_PAGE.replace("Paragraph 0.", "Paragraph zero."), "two");
  await floating(page, served.url);
  const view = viewOf(page, "versions");

  await test.step("Menu shortcut/icon columns align, Versions opens and returns to live root", async () => {
    const menu = await panelMenu(page);
    const row = menuRow(menu, "versions");
    await expect(row.locator(".lf-fp-value")).toHaveText(/^v\d+$/);
    const keys = row.locator(".lf-binding-sequence");
    await expect(keys.locator("kbd.lf-key-badge")).toHaveText(["g", "V"]);
    await expect(keys).toHaveAttribute("aria-label", "g then V");

    const ends = await menu
      .locator(".lf-binding-sequence:visible")
      .evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect().right));
    expect(ends.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(0.5);

    const icons = await menu
      .locator(".lf-fp-end > :is(.lf-fp-chevron, .lf-fp-copy-icon):visible")
      .evaluateAll((ns) =>
        ns.map((n) => {
          const b = n.getBoundingClientRect();
          return b.x + b.width / 2;
        }),
      );
    expect(icons.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...icons) - Math.min(...icons)).toBeLessThanOrEqual(0.5);

    await row.click();
    await expect(view).toBeVisible();
    await expect(headOf(page, ".lf-fp-back")).toHaveAccessibleName("Back to Menu");
    await pressKeys(page, "Escape");
    await panelSettled(page, true, "menu");
    await pressKeys(page, "Escape");
    await panelSettled(page, false);

    await fromBody(page, "g", "Shift+V");
    await expect(view).toBeVisible();
    await expect(view.locator(".lf-fp-version")).toHaveCount(2);
    await expect(view.locator(".lf-fp-version[data-lf-current]")).toContainText(
      "Showing",
    );
    await expect(view.locator(".lf-fp-note")).toHaveText(["two", "t"]);
    const first = view.locator(".lf-fp-version .lf-fp-item").first();
    await expect(first).toHaveAccessibleName("v2 (latest) two");
    await expect(first).toHaveAccessibleDescription("");

    const versions = view.locator(".lf-fp-version > .lf-fp-item");
    await expect(versions.nth(1)).toBeFocused();
    await pressKeys(page, "ArrowUp");
    await expect(versions.first()).toBeFocused();
    await pressKeys(page, "End");
    await expect(versions.nth(1)).toBeFocused();
    await expect(view.locator("[tabindex='0']")).toHaveCount(1);

    await view.locator(".lf-fp-version:not([data-lf-current]) .lf-fp-label").click();
    await expect(page).toHaveURL(/^https?:\/\/[^/]+\/[0-9a-f]{16}\/$/);
  });

  await test.step("version number keys pick that version and ? lists 1–3", async () => {
    await served.publish(
      3,
      LONG_PAGE.replace("Paragraph 0.", "Paragraph nought."),
      "three",
    );
    await openPage(page, served.url);
    await fromBody(page, "g", "Shift+V");
    await expect(view.locator(".lf-fp-version")).toHaveCount(3);
    const shown = view.locator(".lf-fp-version[data-lf-current] > .lf-fp-item");
    await expect(shown).toHaveAccessibleName(/^v1\b/);
    await expect(shown).toBeFocused();

    await pressKeys(page, "?");
    const ref = page.locator(".lf-command-reference");
    await expect(
      ref.locator('[role=option][data-lf-command="panel.floating.versions.pick"] kbd'),
    ).toHaveText(["1–3"]);
    await pressKeys(page, "Escape");
    await expect(ref).toBeHidden();
    await expect(shown).toBeFocused();
    await pressKeys(page, "1");
    await expect(page).toHaveURL(/\/versions\/v1\b/);
  });
});

test("a failed save surfaces as an error in field, Errors, and Versions until fixed", async ({
  page,
  serve,
}) => {
  const first = leafPage("Save status", '<p id="saved-text">First valid save.</p>');
  const second = first.replace("First valid save.", "Next valid save.");
  const served = await serve(first);
  await floating(page, served.baseUrl);

  await saveSource(served, page, second.replace("</main>", ""));
  await expectSays(page, "error");
  await expect(page.locator("#saved-text")).toHaveText("First valid save.");
  await expectPlaceholder(page, /^Latest edit not shown/);
  const menu = await panelMenu(page);
  await expect(menu.locator('[data-lf-row="errors"]')).toContainText("1");
  await menu.locator('.lf-fp-item[data-lf-row="versions"]').click();
  const failed = viewOf(page, "versions").locator(".lf-fp-failed");
  await expect(failed).toContainText("Latest edit couldn't be shown");
  await expect(failed.locator(".lf-fp-failed-error")).not.toBeEmpty();
  await pressKeys(page, "Escape");
  await panelSettled(page, true, "menu");
  await pressKeys(page, "Escape");
  await panelSettled(page, false);

  await saveSource(served, page, second);
  await expect(page.locator("#saved-text")).toHaveText("Next valid save.");
  await expect(field(page)).not.toHaveAttribute("data-lf-says", "error");
  await expect((await panelMenu(page)).locator('[data-lf-row="errors"]')).toHaveCount(
    0,
  );
});

test("the tabbed view is titled by its tab with Done folded under it", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = appendComment(served, "Is the window long enough?");
  appendAgentReply(served, root, "Forty-eight hours covers the first cohort.", {
    responds: root,
  });
  await floating(page, served.url);
  await leafBtn(page).click();
  const title = page.locator(".lf-fp-title");
  const heads = page.locator(".lf-fp-work-list > .lf-rows-head");
  await expect(title).toHaveText("Threads");

  await (await panelTab(page, "Questions")).click();
  await expect(title).toHaveText("Questions");
  expect((await boxOf(title)).width).toBeLessThanOrEqual(1);
  await expect(page.locator(".lf-fp-filters button")).toHaveText([
    "Menu",
    "Questions 0",
    "Tasks 0",
    "Threads 1",
  ]);
  await expect(heads).toHaveCount(0);

  await panelTabButton(page, "Tasks").click();
  await expect(title).toHaveText("Tasks");
  await expect(page.locator(".lf-floating-panel .lf-rows-empty")).toHaveText(
    "No tasks.",
  );
  await expect(heads).toHaveText(/^\s*Done\s*1\s*$/);
  await expect(page.locator(".lf-fp-work-item")).toHaveCount(0);
  const sent = await showDone(page);
  await expect(sent).toHaveCount(1);
  await expect(sent).toContainText("Forty-eight hours covers the first cohort.");
  await expect(sent.locator(".lf-fp-work-says > .lf-fp-value")).toHaveText(/^Answered/);

  await (await panelTab(page, "Questions")).click();
  await expect(title).toHaveText("Questions");
  await page.locator(".lf-fp-controls .lf-fp-close").click();
  await expect(title).toHaveCount(0);
});

test("Questions shows message questions, holds thread news, returns on Back, and updates re-asked questions", async ({
  page,
  serve,
}) => {
  await test.step("shows question message whole, replies via thread and returns on Back", async () => {
    const served = await serve(LONG_PAGE);
    const q = { author: "agent" as const, question: true };
    appendComment(
      served,
      "Which build should ship? These are the candidates:\n\n- #4813 schedule\n- #4812 manual",
      q,
    );
    const day = appendComment(served, "Which day suits the launch?", q);
    await floating(page, served.url);
    await openQuestions(page);
    const card = page.locator(".lf-fp-work-item", {
      hasText: "Which build should ship?",
    });
    await expect(card.locator(".lf-msg")).toHaveCount(1);
    await expect(card.locator("li")).toHaveCount(2);
    await expect(card).toContainText("#4812 manual");
    const [least, height] = await card.evaluate((c) => [
      parseFloat((c as HTMLElement).style.minHeight),
      c.getBoundingClientRect().height,
    ]);
    expectNear(least, height, 1);

    await card.locator(".lf-fp-work-head .lf-fp-reply").click();
    await expect(viewOf(page, "thread")).toBeVisible();
    await writeField(field(page), "Ship #4812.");
    await sending(page, "the answer", () => pressKeys(page, "ControlOrMeta+Enter"));
    const back = page.locator(".lf-fp-back");
    await expect(back).toHaveAttribute("aria-label", "Back to Questions");
    await back.click();
    await expect(viewOf(page, "work-list")).toBeVisible();
    await expect(card).toContainText("Which build should ship?");

    await (await panelTab(page, "Threads")).click();
    await panelSettled(page, true, "threads");
    appendUserReply(served, day, "Thursday.", { responds: day });
    await told(page);
    await (await panelTab(page, "Questions")).click();
    await panelSettled(page, true, "work-list");
    await expect(page.locator(".lf-fp-work-item")).toHaveCount(0);
  });

  await test.step("holds news of a question thread behind its notice", async () => {
    const served = await serve(LONG_PAGE);
    const asked = appendComment(served, "Which build should ship?", {
      author: "agent",
      question: true,
    });
    await floating(page, served.url);
    await openQuestions(page);
    const card = page.locator(".lf-fp-work-item", {
      hasText: "Which build should ship?",
    });
    const notice = card.locator("[data-lf-news]");
    await expect(card.locator(".lf-msg")).toHaveCount(1);
    await expect(notice).toHaveCount(0);
    appendAgentReply(served, asked, "Either one ships on Friday.");
    await told(page);
    await expect(notice).toBeVisible();
    await expect(card.locator(".lf-msg")).toHaveCount(1);
    await notice.click();
    await expect(notice).toHaveCount(0);
  });

  await test.step("replaces a question when the agent asks again in its thread", async () => {
    const served = await serve(LONG_PAGE);
    const root = appendComment(served, "Ship the release notes today.");
    const asked = appendAgentReply(served, root, "Which build should ship?", {
      responds: root,
      question: true,
    }).id;
    await floating(page, served.url);
    await openQuestions(page);
    const msgs = page
      .locator(".lf-fp-work-item", { hasText: "Ship the release notes today." })
      .locator(".lf-msg");
    await expect(msgs.filter({ hasText: "Which build should ship?" })).toBeVisible();
    const answer = appendUserReply(served, asked, "What's the difference?").id;
    await told(page);
    appendAgentReply(served, answer, "Which build ships, then?", {
      responds: answer,
      question: [`message:${asked}`],
    });
    await told(page);
    await expect(msgs.filter({ hasText: "Which build ships, then?" })).toBeVisible();
  });
});

test("Questions answers in place with Undo and Comment button opens the anchored comment box", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await floating(page, served.url);
  await expect(page.locator(".lf-fp-icon .lf-fp-badge")).toHaveText("2");
  const view = await openQuestions(page);
  const owed = (await panelTab(page, "Questions")).locator(".lf-fp-count");
  await expect(owed).toHaveText("2");
  const cards = view.locator(".lf-fp-work-item");
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("How should the schema migrate?");
  await settled(page);

  await test.step("answering keeps card seat and Undo restores choice", async () => {
    const show = cards.first().locator(".lf-fp-show");
    const [first, second, shown] = [
      await boxOf(cards.first()),
      await boxOf(cards.nth(1)),
      await boxOf(show),
    ];
    await sending(page, "the answer", () =>
      cards.first().locator(".lf-fp-answer", { hasText: "Shim" }).click(),
    );
    const answer = (await served.readEvents()).at(-1)!;
    expect([answer.kind, answer["widget"]]).toEqual(["action", "schema"]);
    await expect(cards.first().locator(".lf-fp-said")).toHaveText(
      /^Answered: Shim the old schema/,
    );
    await expect(owed).toHaveText("1");
    expect([
      await boxOf(cards.first()),
      await boxOf(cards.nth(1)),
      await boxOf(show),
    ]).toEqual([first, second, shown]);

    await sending(page, "the undo", () =>
      cards.first().getByRole("button", { name: "Undo" }).click(),
    );
    expect((await served.readEvents()).at(-1)!.kind).toBe("undo");
    await expect(
      cards.first().locator(".lf-fp-answer", { hasText: "Shim" }),
    ).toBeVisible();
    await expect(owed).toHaveText("2");
    expect(await boxOf(show)).toEqual(shown);
    await pressKeys(page, "Escape");
    await expect(view).toHaveCount(0);
  });

  await test.step("Comment beside Show travels and opens anchored comment box", async () => {
    await openQuestions(page);
    const [commentBtn, showBtn] = [
      cards.first().locator(".lf-fp-comment"),
      cards.first().locator(".lf-fp-show"),
    ];
    await expect(commentBtn).toHaveCSS("color", await tokenColour(page, "--lf-faint"));
    await expect(commentBtn).toBeVisible();
    await expect(showBtn).toBeVisible();
    const [cb, sb] = [await boxOf(commentBtn), await boxOf(showBtn)];
    expect(cb.x + cb.width).toBeLessThanOrEqual(sb.x + 1);
    expectNear(cb.y, sb.y, 2);

    await commentBtn.click();
    const editor = page.locator(".lf-response-control");
    await expect(editor).toBeFocused();
    expect((await threadReading.call("composingAbout", page))?.element).toBe(
      "schema-decision",
    );
    await editor.press("Escape");
  });
});

test("Questions groups by goal and Tasks shows plan steps by state", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  const [env, dir] = [isolatedSession.env, served.pageDir];
  const task = async (title: string, ...flags: string[]) =>
    (
      await leafJson<{ id: string }>(
        ["task", "create", dir, "page", "--title", title, ...flags],
        env,
      )
    ).id;
  const setStatus = (id: string, state: string, ...extra: string[]) =>
    runLeaf(["task", "status", dir, id, state, ...extra], env);

  const goal = await task("Ship the migration");
  const under = ["--parent", goal];
  const reading = await task("Read the old schema", ...under);
  const asking = await task("Ask the DBA", ...under);
  await runLeaf(
    [
      "thread",
      "create",
      dir,
      "--element",
      "schema-decision",
      ...under,
      "--title",
      "Downtime",
      "--question",
      "--text",
      "How long may writes stop?",
    ],
    env,
  );
  await task("Write the note", "--status", "later", ...under);
  const tidying = await task("Tidy the changelog");
  const sorting = await task("Sort the entries", "--parent", tidying);
  const noted = `Notes in ${"https://example.com/schema/".repeat(4)}`;
  await setStatus(reading, "done", "--text", noted);
  await setStatus(asking, "dropped", "--text", "Not needed");
  await setStatus(sorting, "done");
  await setStatus(tidying, "done", "--text", "In the changelog");

  await floating(page, served.url);
  const view = await openQuestions(page);
  const title = page.locator(".lf-fp-title");
  await expect(page.getByRole("combobox", { name: "Group questions" })).toHaveValue(
    "plan",
  );
  await expect(view.locator(".lf-fp-work-list > .lf-rows-head")).toHaveText([
    /^\s*Ship the migration\s*$/,
    /^\s*Not in the plan\s*$/,
  ]);
  await expect(page.locator(".lf-fp-filters button")).toHaveText([
    "Menu",
    "Questions 2",
    "Tasks 1",
    "Threads 1",
  ]);

  await pressKeys(page, "g", "Shift+A");
  await expect(title).toHaveText("Tasks");
  await expect(view.locator(".lf-fp-work-line .lf-fp-label")).toHaveText([
    "Write the note",
  ]);
  await expect(view.locator(".lf-fp-latest")).toContainText("In the changelog");

  const outline = view.locator(".lf-fp-settled", { hasText: "Plan" });
  await expect(outline).toHaveText(/^\s*Plan · Ship the migration\s*1 of 3$/);
  await expect(outline).toHaveAttribute("aria-expanded", "false");
  await expect(view.locator(".lf-fp-work-line")).toBeFocused();
  await pressKeys(page, "ArrowUp");
  await expect(outline).toBeFocused();
  await pressKeys(page, "Enter");
  await expect(outline).toHaveText(/^\s*Plan$/);
  await expect(page.locator(".lf-fp-plan-goal")).toHaveText(
    /Ship the migration\s*1 of 3/,
  );

  const steps = page
    .locator(".lf-fp-plan")
    .first()
    .locator(":scope > .lf-fp-plan-steps > .lf-fp-plan-step");
  await expect(steps).toHaveCount(4);
  await expect(steps.nth(0).getByRole("img")).toHaveAccessibleName("Done");
  const detail = steps.nth(0).locator(".lf-fp-plan-detail");
  await expect(detail).toHaveText(noted);
  expect(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await steps.nth(2).locator(".lf-fp-plan-tag").click();
  await expect(title).toHaveText("Questions");
  await expect(await panelTab(page, "Questions")).toBeFocused();
  await panelTabButton(page, "Tasks").click();
  await expect(outline).toHaveAttribute("aria-expanded", "true");
  await expect(detail).toBeVisible();
  await expect(await showDone(page)).toHaveCount(4);
});

test("Tasks lists work in hand, stalled, queued, and done or summarizes it across reload", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const dir = served.pageDir;
  const session = "restarted";
  const env: NodeJS.ProcessEnv = {
    ...isolatedSession.env,
    CLAUDE_CODE_SESSION_ID: session,
  };
  await claimPage(dir, env);
  const add = async (title: string, ...extra: string[]) =>
    (
      await leafJson<{ id: string }>(
        ["task", "create", dir, "page", "--title", title, ...extra],
        env,
      )
    ).id;
  const mark = (id: string, state: string, ...extra: string[]) =>
    runLeaf(["task", "status", dir, id, state, ...extra], env);

  const drafting = await add("Draft the release note");
  const stalled = await add("Replay the trace");
  await add("Check the rollout");
  await add("Polish the docs", "--status", "later");
  await add("Merge the release", "--status", "on_hold", "--text", "its review");
  const tidied = await add("Tidy the wording");
  await mark(tidied, "done");
  await mark(stalled, "running", "--text", "Replaying the trace");
  await runLeaf(["session", "end", session], env);
  await claimPage(dir, env);
  await mark(drafting, "running", "--text", "Drafting the note's first line");

  await floating(page, served.url);
  await openQuestions(page);
  await panelTabButton(page, "Tasks").click();
  const view = viewOf(page, "work-list");
  await showDone(page);

  await expect(view.locator(".lf-fp-work-list > .lf-rows-head")).toHaveText([
    /^\s*Running\s*$/,
    /^\s*Stalled\s*$/,
    /^\s*Up next\s*$/,
    /^\s*Later\s*$/,
    /^\s*On hold\s*$/,
    /^\s*Done\s*1\s*$/,
  ]);
  const lines = view.locator(".lf-fp-work-line");
  await expect(lines.locator(".lf-fp-label")).toHaveText([
    "Draft the release note",
    "Replay the trace",
    "Check the rollout",
    "Polish the docs",
    "Merge the release",
    "Tidy the wording",
  ]);
  await expect(lines.locator(".lf-fp-work-says > .lf-fp-value")).toHaveText([
    /^\s*\S+$/,
    /^Stopped \S+$/,
    "Waiting on its review",
    /^Done \S+$/,
  ]);
  await expect(lines.locator(".lf-fp-running")).toHaveText([
    "Drafting the note's first line",
    "Replaying the trace",
  ]);
  await lines.first().click();
  await expect(
    view.locator(".lf-fp-work-item[data-lf-open] .lf-fp-running"),
  ).toHaveText("Drafting the note's first line");
  await expect(view.locator(".lf-fp-answers .lf-fp-said")).toHaveCount(0);

  const chooser = page.getByRole("combobox", { name: "Show tasks as" });
  await expect(chooser).toHaveValue("list");
  await chooser.selectOption("summary");
  const summary = view.locator(".lf-fp-work-summary");
  await expect(summary).toContainText(
    "Working on 1; 1 stalled, 1 up next, 1 later, 1 on hold. Now: Drafting the note's first line.",
  );
  await expect(summary.locator(".lf-fp-latest")).toContainText("Tidy the wording");
  expect((await previewParts(summary.locator("time"))).join("")).toMatch(
    /^\w{3},? .+ \d{4}, \d{1,2}:\d{2}.* .+$/,
  );
  await expect(summary.locator('[data-lf-voice="agent"]')).toHaveText([
    "Drafting the note's first line",
    "Done",
  ]);
  await expect(view.locator(".lf-fp-work-line")).toHaveCount(0);

  await page.reload();
  await waitUntilReady(page);
  await openQuestions(page);
  await panelTabButton(page, "Tasks").click();
  await expect(page.getByRole("combobox", { name: "Show tasks as" })).toHaveValue(
    "summary",
  );
  await expect(view.locator(".lf-fp-work-summary")).toBeVisible();
});

test("arriving answers and badge counts move nothing under mouse or finger", async ({
  browser,
  isolatedSession,
  leafHost,
  serve,
}) => {
  const questionMarkup =
    'Which week suits?\n\n<lf-group id="week" label="Which week?">\n<h3 id="week-h">Which week?</h3>' +
    '<lf-options id="week-choice"><lf-option id="this">This week</lf-option><lf-option id="next">Next week</lf-option></lf-options></lf-group>';

  for (const touch of [false, true] as const) {
    await test.step(`answers line keeps height (${touch ? "touch" : "mouse"})`, async () => {
      const served = await serve(LONG_PAGE);
      const root = appendComment(served, "Should the rollout wait?");
      await leafHost.postReply(
        served.pageDir,
        { responds: root },
        questionMarkup,
        isolatedSession.env,
      );
      const page = touch
        ? await openTouchPage(browser, served.url, { width: 1280, height: 800 })
        : await floating(
            await browser.newPage({ viewport: { width: 1280, height: 800 } }),
            served.url,
          );
      await openQuestions(page);
      const answers = viewOf(page, "work-list").locator(".lf-fp-answers").first();
      await expect(answers).toBeVisible();
      const [wordsH, withBtnH] = await answers.evaluate((line) => {
        line.replaceChildren("Answered.");
        const words = line.getBoundingClientRect().height;
        const btn = Object.assign(document.createElement("button"), {
          type: "button",
          className: "lf-btn lf-fp-reply lf-ui lf-ui-face",
          textContent: "Undo",
        });
        btn.dataset["lfOffer"] = "button";
        line.append(btn);
        return [words, line.getBoundingClientRect().height] as const;
      });
      expectNear(withBtnH, wordsH, 0.5);
    });
  }

  await test.step("badge count arriving under a finger moves neither field nor Leaf icon", async () => {
    const served = await serve(LONG_PAGE);
    const root = appendComment(served, "Should the rollout wait?");
    const page = await openTouchPage(browser, served.url, { width: 1280, height: 800 });
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(
      true,
    );
    await expect(leafBtn(page).locator(".lf-fp-badge")).toHaveText("");
    const before = [
      await boxOf(page.locator(".lf-fp-field")),
      await boxOf(leafBtn(page)),
    ];
    await leafHost.postReply(
      served.pageDir,
      { responds: root },
      questionMarkup,
      isolatedSession.env,
    );
    await told(page);
    await expect(leafBtn(page).locator(".lf-fp-badge")).toHaveText("1");
    expect([
      await boxOf(page.locator(".lf-fp-field")),
      await boxOf(leafBtn(page)),
    ]).toEqual(before);
  });
});

test("focusing the page field closes open tabbed views and Reply sits beside Show in card head", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  appendComment(served, "Does paragraph zero need revision?", {
    anchor: { element: "p0" },
    author: "agent",
    question: true,
  });
  appendComment(
    served,
    `Which build should ship?\n\n${Array.from({ length: 12 }, (_, i) => `- Candidate ${i}`).join("\n")}`,
    { author: "agent", question: true },
  );
  await floating(page, served.url);
  const questionsView = await openQuestions(page);

  const card = questionsView.locator(".lf-fp-work-item", {
    hasText: "Which build should ship?",
  });
  const [replyBtn, showBtn] = [
    card.locator(".lf-fp-work-head .lf-fp-reply"),
    card.locator(".lf-fp-work-head .lf-fp-show"),
  ];
  await expect(replyBtn).toBeVisible();
  const [rb, sb] = [await boxOf(replyBtn), await boxOf(showBtn)];
  expect(rb.x + rb.width).toBeLessThanOrEqual(sb.x + 1);
  expectNear(rb.y, sb.y, 2);

  await fieldPress(page).click();
  await expect(questionsView).toBeVisible();

  await field(page).click();
  await expect(questionsView).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveAttribute("name", "comment");

  await openQuestions(page);
  await page.locator(".lf-fp-close").focus();
  await pressKeys(page, "Tab");
  await expect(questionsView).toHaveCount(0);
  await expect(field(page)).toBeFocused();

  await leafBtn(page).click();
  const threads = viewOf(page, "threads");
  await expect(threads).toBeVisible();
  await expect(panel(page)).toHaveAttribute("aria-keyshortcuts", /(^| )\/( |$)/);
  await field(page).click();
  await expect(threads).toHaveCount(0);
  await expect(field(page)).toBeFocused();
});

test("a long Versions list opens beside the version shown, by finger and by key", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  for (let version = 2; version <= 13; version += 1)
    await served.publish(
      version,
      LONG_PAGE.replace("Paragraph 0.", `Paragraph ${version} revised.`),
      "Moved the rollout decision into its own section. ".repeat(3),
    );
  for (const by of ["finger", "key"] as const) {
    await test.step(by, async () => {
      const touch = by === "finger";
      // A version takes one line under a mouse, so only a short window cuts the list off.
      const page = touch
        ? await openTouchPage(browser, served.url, { isMobile: true })
        : await floating(
            await browser.newPage({ viewport: { width: 390, height: 480 } }),
            served.url,
          );
      const view = await panelMenuAt(page, "versions", { touch });
      const older = view
        .locator(".lf-fp-version > .lf-fp-item")
        .filter({ hasText: /^\s*v2\b/ });
      await (touch ? older.tap() : older.click());
      await expect(page).toHaveURL(/\/versions\/v2\b/);
      await waitUntilReady(page);

      if (touch) await panelMenuAt(page, "versions", { touch });
      else await fromBody(page, "g", "Shift+V");
      await panelSettled(page, true, "versions");
      expect(await view.evaluate((v) => v.scrollHeight > v.clientHeight)).toBe(true);
      const shown = view.locator(".lf-fp-version[data-lf-current]");
      await expect(shown).toContainText("Showing");
      const [list, row] = [await boxOf(view), await boxOf(shown)];
      expect(row.y).toBeGreaterThanOrEqual(list.y - 0.5);
      expect(row.y + row.height).toBeLessThanOrEqual(list.y + list.height + 0.5);
      // A key lands on the version Versions offers, the one before.
      await expect(
        touch ? view : view.locator(".lf-fp-version > .lf-fp-item").last(),
      ).toBeFocused();
      await page.close();
    });
  }
});

test("an older version says so in the row, whose press or key opens the latest", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await floating(page, served.url);
  await settled(page);
  const [icon, latest] = [await boxOf(leafBtn(page)), latestPress(page)];
  await expect(latest).toHaveCount(0);
  const expectOlder = async () => {
    await expectPlaceholder(page, /^v1 of 2 · /);
    await expect(latest).toBeVisible();
  };
  const expectLatest = async () => {
    await expect(page.locator("main")).toContainText("Paragraph zero.");
    await expect(latest).toHaveCount(0);
    await expect(field(page)).not.toHaveAttribute("placeholder", /of 2/);
  };

  // The agent revises the page under the open tab, which keeps what it shows.
  await served.publish(2, LONG_PAGE.replace("Paragraph 0.", "Paragraph zero."), "two");
  await told(page);
  await expectOlder();
  await settled(page);
  expect(await boxOf(leafBtn(page))).toEqual(icon);
  await latest.click();
  await expectLatest();

  await (
    await panelMenuAt(page, "versions")
  )
    .locator(".lf-fp-version:not([data-lf-current]) .lf-fp-label")
    .click();
  await expect(page).toHaveURL(/\/versions\/v1\b/);
  await expectOlder();
  await expect(latest.locator("kbd")).toHaveText(["g", "V", "l"]);
  await fromBody(page, "g", "Shift+V");
  await panelSettled(page, true, "versions");
  await pressKeys(page, "l");
  await expect(page).not.toHaveURL(/\/versions\//);
  await expectLatest();
});
