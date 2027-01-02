/** Leaf menu, its tools, combobox search, copy link, Versions travel, failed-save reporting, and tabbed Questions/Tasks views in the floating panel. */
import type { Locator, Page } from "playwright/test";
import { openLine } from "../../harness/panel.ts";
import {
  appendAgentReply,
  appendComment,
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
import { tokenColor } from "../../harness/rings.ts";
import { leafPage, LONG_PAGE, startWork } from "../../harness/serve.ts";
import {
  allowClipboard,
  closePanelMenu,
  expectNear,
  openPage,
  panelMenu,
  panelVersions,
  panelSettled,
  panelTab,
  previewParts,
  rendered,
  resized,
  roundTrip,
  sending,
  told,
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
  openTouchPage,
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
const copyLink = (page: Page) =>
  page.locator(".lf-fp-controls").getByRole("button", { name: "Copy link" });
const menuSearch = (page: Page) => page.getByRole("combobox", { name: "Search menu" });

test("Copy link works from every tab, over plain HTTP, and falls back to About when refused", async ({
  browser,
  context,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);

  await test.step("one press beside Close copies the link, on any tab, and the panel stays", async () => {
    await allowClipboard(context);
    await floating(page, served.url);
    const menu = await panelMenu(page);
    await expect(menuRow(menu, "about")).toHaveCount(1);
    await expect(menuRow(menu, "leaf")).toHaveCount(0);
    const link = copyLink(page);
    expect(await previewParts(link)).toEqual([
      "Copy link",
      expect.stringMatching(/^Grants access/),
    ]);
    const { x } = (await link.boundingBox())!;
    for (const tab of ["Questions", "Tasks", "Threads", "Menu"] as const) {
      await (await panelTab(page, tab)).click();
      expect((await link.boundingBox())!.x).toBe(x);
    }
    // The link names the passage the address holds as it is pressed.
    await page.evaluate(() => history.replaceState(history.state, "", "#p3"));
    await link.click();
    await expect(
      page.locator(".lf-fp-controls").getByRole("button", { name: "Link copied" }),
    ).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
      /^http:\/\/.*[?&]t=.*#p3$/,
    );
    await panelSettled(page, true, "menu");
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
    await panelMenu(remote);
    await copyLink(remote).click();
    await expect(
      remote.locator(".lf-fp-controls").getByRole("button", { name: "Link copied" }),
    ).toBeVisible();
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
    await panelMenu(refused);
    await copyLink(refused).click();
    const about = refused.getByRole("dialog", {
      name: "About this page",
      exact: true,
    });
    await expect(about.locator("dt:text-is('Link') + dd > a")).toContainText(
      /^http:\/\/.*[?&]t=/,
    );
    await expect(
      about.getByRole("button", { name: "Copy link", exact: true }),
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

test("menu search runs a matched command once on Enter and returns from thread keeping query", async ({
  page,
  serve,
}) => {
  const search = menuSearch(page);
  const served = await serve(LONG_PAGE);
  await appendComment(served, "Is the window long enough?", { author: "agent" });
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

  await test.step("unmatched search words hand off to the page comment box and stash prior draft", async () => {
    const fresh = await serve(LONG_PAGE);
    await floating(page, fresh.url);
    for (const typed of ["dark mode", "dark"]) {
      const m = await panelMenu(page);
      await search.click();
      await page.keyboard.type(typed);
      await expect(menuItems(m)).toHaveText([`Ask Claude “${typed}”`]);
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
    expect((await fresh.readEvents()).filter((e) => e.kind === "comment")).toEqual([]);
  });
});

test("a list opened over Menu steps back to its row, and a press hands the user back to Leaf", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE, { comments: 1 })).url);
  const search = menuSearch(page);
  const versions = menuRow(viewOf(page, "menu"), "versions");
  await panelMenu(page);
  await resized(page, 800, 400);
  await search.click();
  await expect(search).toBeFocused();
  while ((await versions.getAttribute("aria-selected")) !== "true")
    await pressKeys(page, "ArrowDown");
  await pressKeys(page, "Enter");
  await panelSettled(page, true, "versions");
  await pressKeys(page, "Escape");
  await panelSettled(page, true, "menu");
  await expect(search).toBeFocused();
  await expect(versions).toBeInViewport({ ratio: 1 });
  await resized(page, 1200, 900);
  await pressKeys(page, "Escape");
  await panelSettled(page, false);
  await expect(leafBtn(page)).toBeFocused();

  await menuRow(await panelMenu(page), "command:design.mode.enter").click();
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
    .locator(".lf-fp-item", { hasText: "Collapse panel" })
    .click();
  await expectRest(page, "mark");
  await expect(leafBtn(page)).toBeFocused();
});

test("a triple-click on Back from Versions goes back to Menu once without undoing", async ({
  page,
  serve,
}) => {
  const served = await serve(UNDO_PAGE);
  await floating(page, served.url);
  await sending(page, "the pick", () => page.locator("#opt-a").click());
  await panelVersions(page);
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

test("news under open menu moves neither head nor rows until reopened", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await claimPage(served);
  await floating(page, served.url);
  const menu = await panelMenu(page);
  const head = menu.locator(".lf-fp-state");
  await expect(head.locator(".lf-fp-summary")).toHaveText("Away");
  await expect(head.locator(".lf-fp-value")).toHaveCount(0);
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
    task = await startWork(served, line, { task });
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

test("Versions travel opens from Menu and g V, aligns columns, and takes version digits", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await served.publish(2, LONG_PAGE.replace("Paragraph 0.", "Paragraph zero."), "two");
  await floating(page, served.url);
  const view = viewOf(page, "versions");

  await test.step("Menu shortcut columns align, Versions opens and returns to live root", async () => {
    const menu = await panelMenu(page);
    const row = menuRow(menu, "versions");
    await expect(row.locator(".lf-fp-value")).toHaveText(/^v\d+$/);
    const keys = row.locator(".lf-binding-sequence");
    await expect(keys.locator("kbd.lf-key-badge")).toHaveText(["g", "V"]);
    await expect(keys).toHaveAttribute("aria-label", "g then V");

    const ends = await menu
      .locator(".lf-fp-end > .lf-binding-sequence:visible")
      .evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect().right));
    expect(ends.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(0.5);
    const middle = async (part: string) => {
      const { y, height } = await boxOf(row.locator(part));
      return y + height / 2;
    };
    const name = await middle(".lf-fp-label");
    expectNear(await middle(".lf-binding-sequence"), name, 0.5);
    expectNear(await middle(".lf-fp-value"), name, 0.5);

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
    await expect(first).toHaveAccessibleName(/^v2 \(latest\) two (just now|\d+m ago)$/);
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
  await expectPlaceholder(page, /^Latest edit not shown — ask .+ to fix it/);
  const menu = await panelMenu(page);
  await expect(menu.locator('[data-lf-row="errors"]')).toContainText("1");
  await menu.locator('.lf-fp-item[data-lf-row="versions"]').click();
  const failed = viewOf(page, "versions").locator(".lf-fp-failed");
  await expect(failed).toContainText("Latest edit couldn’t be shown");
  // The check's own words are for the agent, so they wait behind a disclosure.
  const found = failed.locator(".lf-fp-failed-error");
  await expect(found).toBeHidden();
  await failed.locator("summary").click();
  await expect(found).toBeVisible();
  await expect(found).not.toBeEmpty();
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

test("Questions shows an answer in its row, with Undo, and Comment opens the anchored comment box", async ({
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

  await test.step("answering moves no line and Undo asks again", async () => {
    const places = async () => [await boxOf(cards.first()), await boxOf(cards.nth(1))];
    const stood = await places();
    await sending(page, "the answer", () =>
      page.locator("#schema .lf-pick").first().dispatchEvent("click"),
    );
    const answer = (await served.readEvents()).at(-1)!;
    expect([answer.kind, answer["widget"]]).toEqual(["action", "schema"]);
    await expect(cards.first().locator(".lf-fp-said")).toHaveText(
      /^Answered: Shim the old schema/,
    );
    await expect(owed).toHaveText("1");
    expect(await places()).toEqual(stood);

    await sending(page, "the undo", () =>
      cards.first().getByRole("button", { name: "Undo" }).click(),
    );
    expect((await served.readEvents()).at(-1)!.kind).toBe("undo");
    await expect(cards.first().locator(".lf-fp-said")).toHaveCount(0);
    await expect(owed).toHaveText("2");
    expect(await places()).toEqual(stood);
    await pressKeys(page, "Escape");
    await expect(view).toHaveCount(0);
  });

  await test.step("Comment on the line travels and opens anchored comment box", async () => {
    await openQuestions(page);
    const commentBtn = cards.first().locator(".lf-fp-comment");
    await expect(commentBtn).toHaveCSS("color", await tokenColor(page, "--lf-faint"));
    await expect(commentBtn).toBeVisible();

    await commentBtn.click();
    const editor = page.locator(".lf-response-control");
    await expect(editor).toBeFocused();
    expect((await threadReading.call("composingAbout", page))?.element).toBe(
      "schema-decision",
    );
    await editor.press("Escape");
  });

  await test.step("holds news of a question thread behind its notice", async () => {
    const fresh = await serve(LONG_PAGE);
    const asked = await appendComment(fresh, "Which build should ship?", {
      author: "agent",
      question: true,
    });
    await floating(page, fresh.url);
    await openQuestions(page);
    const card = page.locator(".lf-fp-work-item", {
      hasText: "Which build should ship?",
    });
    const notice = card.locator("[data-lf-news]");
    await expect(card.locator(".lf-msg")).toHaveCount(1);
    await expect(notice).toHaveCount(0);
    await appendAgentReply(fresh, asked, "Either one ships on Friday.");
    await told(page);
    await expect(notice).toBeVisible();
    await expect(card.locator(".lf-msg")).toHaveCount(1);
    await notice.click();
    await expect(notice).toHaveCount(0);
  });
});

test("Questions names a question's goal, and the goal in Tasks opens to its steps and leads to the question", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  const dir = served.pageDir;
  const task = async (title: string, ...flags: string[]) =>
    (
      await served.leafJson<{ id: string }>([
        "task",
        "create",
        dir,
        "page",
        "--title",
        title,
        ...flags,
      ])
    ).id;
  const setStatus = (id: string, state: string, ...extra: string[]) =>
    served.run(["task", "status", dir, id, state, ...extra]);

  const goal = await task("Ship the migration");
  const under = ["--parent", goal];
  const reading = await task("Read the old schema", ...under);
  const asking = await task("Ask the DBA", ...under);
  await served.run([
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
  ]);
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
  // The decision's line carries the question the goal asks about it.
  const asks = view.locator('.lf-fp-work-item[data-lf-key="widget:schema"]');
  await expect(asks.locator(".lf-fp-work-under")).toHaveText("Ship the migration");
  await expect(page.locator(".lf-fp-filters button")).toHaveText([
    "Menu",
    "Questions 2",
    "Tasks 1",
    "Threads 1",
  ]);

  await pressKeys(page, "g", "Shift+A");
  await expect(title).toHaveText("Tasks");
  const line = view.locator(".lf-fp-work-list > .lf-fp-work-item");
  await expect(line).toHaveCount(1);
  await expect(line.locator(".lf-fp-work-name")).toHaveText("Ship the migration");
  await expect(line.locator(".lf-row-end")).toHaveText("1 of 3");
  await expect(line.locator(":scope > .lf-row")).toBeFocused();
  await pressKeys(page, "Enter");

  // Its steps are the ones it counts, the question it waits on among them.
  const steps = line.locator(":scope > .lf-fp-work-steps > .lf-fp-work-item");
  await expect(steps.locator(".lf-fp-work-name")).toHaveText([
    "Read the old schema",
    "Downtime",
    "Write the note",
  ]);
  const read = steps.nth(0);
  await expect(read.getByRole("img")).toHaveAccessibleName("Done");
  await expect(steps.nth(1).getByRole("link")).toBeVisible();
  // A step says what came of it on one line, and whole once opened.
  await expect(read.locator(".lf-fp-work-said")).toHaveText(noted);
  await openLine(read);
  const detail = read.locator(".lf-fp-work-body .lf-fp-work-words");
  await expect(detail).toHaveText(noted);
  expect(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await line
    .getByRole("button", { name: "Question: How long may writes stop?" })
    .click();
  const thread = page.getByRole("group", { name: "Thread, Downtime" });
  await expect(thread.locator(":focus")).toHaveCount(1);
  await openQuestions(page);

  // What finished in an open goal stands in the goal, and the rest in Done, a step
  // dropped, which the goal doesn't count, among them.
  const done = await showDone(page);
  await expect(done.locator(".lf-fp-work-name")).toHaveText([
    "Tidy the changelog",
    "Sort the entries",
    "Ask the DBA",
  ]);
  await expect(done.first()).toContainText("In the changelog");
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
      const root = await appendComment(served, "Should the rollout wait?");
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
    const root = await appendComment(served, "Should the rollout wait?");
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

test("focusing the page field closes open tabbed views and Reply sits beside Show under its question", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await appendComment(served, "Does paragraph zero need revision?", {
    anchor: { element: "p0" },
    author: "agent",
    question: true,
  });
  await appendComment(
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
    card.locator(".lf-fp-reply"),
    card.locator(".lf-fp-show"),
  ];
  await card.locator(":scope > .lf-row").click();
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
      const view = await panelVersions(page, { touch });
      const older = view
        .locator(".lf-fp-version > .lf-fp-item")
        .filter({ hasText: /^\s*v2\b/ });
      await (touch ? older.tap() : older.click());
      await expect(page).toHaveURL(/\/versions\/v2\b/);
      await waitUntilReady(page);

      if (touch) await panelVersions(page, { touch });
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
    await panelVersions(page)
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
