/** Page modes (Draw, Go-to, Search), row geometry, panel cover/popovers, row-seated comments, column axis, field focus/lists, media shelf, and dictation. */
import type { Browser, Locator, Page } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  boxOf,
  dispatchPaste,
  EDITOR_ROOTS,
  openThreads,
  pasteImage,
  pastePngFromClipboard,
  pressKeys,
  selectionText,
  selectWords,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { ringFaults, ringsDrawn, tokenColour } from "../../harness/rings.ts";
import { leafPage, LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import {
  expectNear,
  expectPanelSays,
  goToVersions,
  holdMatching,
  panelControl,
  panelMenu,
  panelMenuAt,
  panelSettled,
  PREVIEW,
  rendered,
  resized,
  scrollSettled,
  sending,
  tabOnto,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  FAKE_RECOGNITION,
  fieldPress,
  solidPng,
  writeDraftElsewhere,
} from "../drafts/helpers.ts";
import {
  AGENDA_PAGE,
  agendaThreads,
  type EditorRootsWindow,
  expectPlaceholder,
  expectRest,
  expectSays,
  expectValue,
  field,
  floating,
  fromBody,
  inField,
  lead,
  leafBtn,
  openTouchPage,
  openWithScript,
  PAGE_ANNOTATED,
  panel,
  QUESTION_PAGE,
  raisedErrors,
  releaseFocus,
  renderFloatingPanel,
  settled,
  STRAY_LETTERS_PAGE,
  threadsInPanel,
  viewOf,
  waitTwoFrames,
} from "./helpers.ts";

const ORANGE = solidPng(40, 30, [255, 128, 64]);
const hearDictation = (page: Page, words: string) =>
  page.evaluate((w: string) => {
    (window as EditorRootsWindow).lfRecognizers![0]!.onresult!({
      results: [[{ transcript: w }]],
    });
  }, words);

test("entering Draw closes a panel thread while Go-to keeps it open and read-only", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await appendComment(served, "Is the window long enough?");
  await floating(page, served.url);
  const [thread, html, name] = [
    viewOf(page, "thread"),
    page.locator("html"),
    page.locator(".lf-fp-mode"),
  ];
  const isReadOnly = () =>
    field(page).evaluate((el) => (el as HTMLTextAreaElement).readOnly);

  await fromBody(page, "t");
  await expect(thread).toBeVisible();
  await thread.focus();
  await pressKeys(page, "w");
  await expect(html).toHaveAttribute("data-lf-draw-mode", "");
  await expect(thread).toHaveCount(0);
  await expect(name).toHaveText("Draw");
  expect(await isReadOnly()).toBe(true);
  await expect(lead(page)).not.toHaveText(/Draw/);
  const leave = page.locator('.lf-fp-row > .lf-fp-exit[aria-label="Exit Draw mode"]');
  const [named, seat] = [await boxOf(name), await boxOf(leave)];
  expect(seat.x - (named.x + named.width)).toBeGreaterThanOrEqual(0);
  expect(seat.x - (named.x + named.width)).toBeLessThan(12);

  await pressKeys(page, "Escape");
  await expect(html).not.toHaveAttribute("data-lf-draw-mode", "");
  await expect(name).toBeHidden();
  await expect(leave).toHaveCount(0);
  expect(await isReadOnly()).toBe(false);

  await fromBody(page, "t");
  await expect(thread).toBeVisible();
  await thread.focus();
  await pressKeys(page, "g");
  await expect(name).toHaveText("Go to");
  await expectSays(page, "turn");
  await expect(field(page)).not.toHaveAttribute("placeholder", /Reply/);
  expect(await isReadOnly()).toBe(true);
  await page.locator('.lf-fp-row > .lf-fp-exit[aria-label="Close Go to"]').click();
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
  await expect(thread).toBeVisible();
  await expectPlaceholder(page, /^Reply/);
  expect(await isReadOnly()).toBe(false);
});

test("page search stands on the bottom row at every width and selects clicked matches", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE)).url);
  await page.evaluate(() => {
    document.addEventListener("focusin", (e) => {
      const t = e.target as Element | null;
      if (t?.matches("input[type=search]")) {
        (window as Window & { searchFocusName?: string | null }).searchFocusName =
          t.getAttribute("aria-label");
      }
    });
  });

  await fromBody(page, "/");
  const search = page.locator(".lf-page-search");
  await expect(search).toBeVisible();
  await expect(search.getByRole("searchbox")).toBeFocused();
  expect(
    await page.evaluate(
      () => (window as Window & { searchFocusName?: string | null }).searchFocusName,
    ),
  ).toBe("Search page text");
  const closeSearch = page.locator('.lf-fp-exit[aria-label="Close search"]');
  await expect(closeSearch).toBeVisible();
  const [box, row] = [await boxOf(search), await boxOf(page.locator(".lf-fp-row"))];
  expect(box.y).toBeGreaterThanOrEqual(row.y);
  expect(box.y + box.height).toBeLessThanOrEqual(row.y + row.height);
  await expect(field(page)).toBeHidden();
  await expect(page.locator(".lf-fp-mode")).toHaveText("Search page");

  const [previous, following] = [
    page.getByRole("button", { name: "Previous match" }),
    page.getByRole("button", { name: "Next match" }),
  ];
  await expect(following).toHaveAttribute("aria-disabled", "true");
  await search.getByRole("searchbox").fill("Paragraph 1");
  const count = page.locator(".lf-page-search-status");
  await expect(count).toHaveText("1 of 11");
  await expect(following).not.toHaveAttribute("aria-disabled", "true");
  await expect(leafBtn(page)).toBeVisible();

  for (const width of [360, 390, 540, 1280]) {
    await resized(page, width, 800);
    await settled(page);
    const [query, actions, close] = await Promise.all([
      boxOf(search),
      boxOf(page.locator(".lf-fp-actions")),
      boxOf(closeSearch),
    ]);
    expectNear(query.y + query.height, actions.y + actions.height, 1);
    expectNear(query.y + query.height, close.y + close.height, 1);
    expect((await boxOf(search.getByRole("searchbox"))).width).toBeGreaterThanOrEqual(
      60,
    );
  }

  await following.click();
  await expect(count).toHaveText("2 of 11");
  await previous.dblclick();
  await expect(count).toHaveText("11 of 11");
  await page.keyboard.type("0");
  await expect(count).toHaveText("1 of 1");

  const at = await page.evaluate((): [number, number] => {
    const words = document.createRange();
    words.setStart(document.querySelector("#p10")!.firstChild!, 0);
    words.setEnd(document.querySelector("#p10")!.firstChild!, "Paragraph 10".length);
    const r = words.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  await page.evaluate(([x, y]: readonly [number, number]) => {
    const cover = Object.assign(document.createElement("button"), { id: "cover" });
    Object.assign(cover.style, {
      position: "fixed",
      left: `${x - 4}px`,
      top: `${y - 4}px`,
      width: "8px",
      height: "8px",
    });
    cover.addEventListener("click", () => cover.toggleAttribute("data-pressed"));
    document.body.append(cover);
  }, at);
  await page.mouse.click(at[0], at[1]);
  await expect(page.locator("#cover")).toHaveAttribute("data-pressed", "");
  await expect(search).toBeVisible();
  await page.locator("#cover").evaluate((el) => el.remove());
  await page.mouse.click(at[0], at[1]);
  await expect(search).toBeHidden();
  expect(await selectionText(page)).toBe("Paragraph 10");
});

for (const touch of [false, true] as const) {
  test(`the row keeps its line across occupants and --lf-foot-room matches (touch=${touch})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(AGENDA_PAGE);
    await agendaThreads(served);
    const page = touch
      ? await openTouchPage(browser, served.url, { width: 1280, height: 800 })
      : await floating(
          await browser.newPage({ viewport: { width: 1280, height: 800 } }),
          served.url,
        );
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(
      touch,
    );
    const { foot, rowH, below, line } = await page.evaluate(() => {
      const measure = (token: string) => {
        const d = document.createElement("div");
        d.style.height = `var(${token})`;
        document.body.append(d);
        const h = d.getBoundingClientRect().height;
        d.remove();
        return h;
      };
      const r = document.querySelector(".lf-fp-row")!.getBoundingClientRect();
      return {
        foot: measure("--lf-foot-room"),
        rowH: r.height,
        below: innerHeight - r.bottom,
        line: measure("--lf-floating-row"),
      };
    });
    expectNear(foot, rowH + 2 * below, 0.5);

    const row = page.locator(".lf-fp-row");
    const heights: number[] = [(await boxOf(row)).height];

    await fromBody(page, "/");
    await expect(page.locator(".lf-page-search")).toBeVisible();
    const shared = page.getByRole("searchbox", { name: "Search page text" });
    await shared.fill("two words ");
    await expect(page.locator(".lf-page-search-status")).toHaveAttribute(
      "aria-label",
      "No matches",
    );
    await expect(shared).toHaveValue("two words ");
    const searchField = (await shared.elementHandle())!;
    try {
      heights.push((await boxOf(row)).height);
      await pressKeys(page, "Escape");
      await expect(page.locator(".lf-page-search")).toBeHidden();

      await threadsInPanel.call("choose", page);
      await openThreads(page);
      const rows = viewOf(page, "threads").locator(".lf-fp-thread");
      await page.getByRole("button", { name: "Find a thread or message" }).click();
      await expect(page.locator("input.lf-fp-search")).toBeVisible();
      const threadSearch = page.getByRole("combobox", { name: "Search threads" });
      await expect(threadSearch).toHaveValue("");
      expect(await threadSearch.evaluate((n, orig) => n === orig, searchField)).toBe(
        true,
      );
      heights.push((await boxOf(row)).height);
      await pressKeys(page, "Escape");
      await expect(page.locator("input.lf-fp-search")).toBeHidden();

      await rows.first().click();
      await expect(viewOf(page, "thread")).toBeVisible();
      await expect(field(page)).toBeVisible();
      heights.push((await boxOf(row)).height);
      await pressKeys(page, "Escape", "Escape");
      await expect(page.locator(".lf-fp-view")).toHaveCount(0);
      heights.push((await boxOf(row)).height);
    } finally {
      await searchField.dispose();
    }
    for (const h of heights) expectNear(h, line, 0.5);
  });
}

for (const [destination, opening] of [
  ["page", "menu"],
  ["reply", "keyboard"],
] as const) {
  test(`search keeps unfinished comment, editor identity, caret, and undo (${destination}, ${opening})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    if (destination === "reply")
      await appendComment(served, "Is the window long enough?");
    await floating(page, served.url);
    if (destination === "reply") await pressKeys(page, "t");

    const draft = "Keep this unfinished thought";
    await writeField(field(page), draft);
    await pressKeys(page, "Home", "ArrowRight");
    const caret = await field(page).evaluate(
      (el) => (el as HTMLTextAreaElement).selectionStart,
    );
    const editor = (await field(page).elementHandle())!;
    try {
      const sentIds = async () =>
        (await served.readEvents())
          .filter((e) => e.kind === "comment" || e.kind === "reply")
          .map((e) => e["id"]);
      const sentBefore = await sentIds();

      if (opening === "keyboard") {
        await viewOf(page, "thread").focus();
        await pressKeys(page, "/");
      } else {
        await (
          await panelControl(page, "command:page.search.open", "navigate")
        ).click();
      }
      const search = page.getByRole("searchbox", { name: "Search page text" });
      await expect(search).toBeFocused();
      if (destination === "reply") await expect(viewOf(page, "thread")).toBeVisible();
      await search.fill("a phrase absent from the document");
      await expect(page.locator(".lf-page-search-status")).toHaveAttribute(
        "aria-label",
        "No matches",
      );
      await expect(field(page)).toBeHidden();
      await expect(
        page.locator(".lf-fp-row").getByRole("button", { name: "Send", exact: true }),
      ).toBeHidden();
      await pressKeys(page, "Enter");
      await expect(search).toBeVisible();
      if (opening === "menu")
        await page.getByRole("button", { name: "Close search", exact: true }).click();
      else await pressKeys(page, "Escape");
      await expect(search).toBeHidden();
      if (destination === "reply") {
        await expect(viewOf(page, "thread")).toBeFocused();
        await expect(field(page)).toHaveAccessibleName(
          "Reply to Is the window long enough?",
        );
      }
      await expectValue(page, draft);
      expect(await field(page).evaluate((el, orig) => el === orig, editor)).toBe(true);
      expect(
        await field(page).evaluate((el) => (el as HTMLTextAreaElement).selectionStart),
      ).toBe(caret);

      for (let i = 0; i < 12; i += 1) {
        if (await field(page).evaluate((el) => el.matches(":focus"))) break;
        await pressKeys(page, "Shift+Tab");
      }
      await expect(field(page)).toBeFocused();
      await page.keyboard.type("!");
      expect(
        await field(page).evaluate((el) => (el as HTMLTextAreaElement).value),
      ).toBe(`${draft.slice(0, caret)}!${draft.slice(caret)}`);
      await pressKeys(page, "ControlOrMeta+z");
      await expectValue(page, draft);
      await pressKeys(page, "ControlOrMeta+z");
      await expectValue(page, "");
      expect(await sentIds()).toEqual(sentBefore);
    } finally {
      await editor.dispose();
    }
  });
}

test("an open view covers the page beneath it, yields to top-layer popovers, and dismisses for covered arrivals", async ({
  page,
  serve,
}) => {
  await test.step("open view hides covered paragraph and restores it on Escape", async () => {
    await floating(page, (await serve(LONG_PAGE, { comments: 12 })).url);
    await openThreads(page);
    await expect(page.locator(".lf-fp-thread")).toHaveCount(12);
    await settled(page);

    const reading = await page.evaluate(() => {
      const view = document.querySelector(".lf-fp-view")!.getBoundingClientRect();
      const ps = [...document.querySelectorAll("main p")];
      const under = ps.findIndex((p) => {
        const b = p.getBoundingClientRect();
        return b.top > view.top + 20 && b.bottom < view.bottom - 20;
      });
      const b = ps[under]!.getBoundingClientRect();
      return { wider: b.left < view.left || b.right > view.right, under };
    });
    const paragraph = page.locator("main p").nth(reading.under);
    expect(reading.wider).toBe(true);
    expect((await renderFloatingPanel.call("seen", paragraph)).seen).toBeNull();

    await pressKeys(page, "Escape");
    await expect(page.locator(".lf-fp-view")).toHaveCount(0);
    await panelSettled(page, false);
    const shown = await renderFloatingPanel.call("seen", paragraph);
    expect(shown.seen).not.toBeNull();
    expect(shown.seen!.right - shown.seen!.left).toBeGreaterThanOrEqual(
      shown.width - 1,
    );
  });

  await test.step("top-layer popover over an open view leaves the view open", async () => {
    const popover =
      '<div id="pop" popover="manual" style="position:fixed;inset:auto 0 120px 0;margin:0 auto;width:360px"><button id="in-pop">Inside</button></div></main>';
    await floating(
      page,
      (await serve(LONG_PAGE.replace("</main>", popover), { comments: 12 })).url,
    );
    await openThreads(page);
    await expect(page.locator(".lf-fp-thread")).toHaveCount(12);
    await settled(page);

    const over = await page.evaluate(() => {
      document.querySelector<HTMLElement>("#pop")!.showPopover();
      const [v, b] = [
        document.querySelector(".lf-fp-view")!.getBoundingClientRect(),
        document.querySelector("#in-pop")!.getBoundingClientRect(),
      ];
      return (
        b.top < v.bottom && b.bottom > v.top && b.left < v.right && b.right > v.left
      );
    });
    const button = page.locator("#in-pop");
    const shown = await renderFloatingPanel.call("arriveAndSee", button);
    expect(over).toBe(true);
    expect(shown.seen).not.toBeNull();
    expect(shown.seen!.bottom - shown.seen!.top).toBeGreaterThanOrEqual(
      shown.height - 0.5,
    );
    await expect(button).toBeFocused();
    await rendered(page);
    await expect(page.locator(".lf-fp-view")).toHaveCount(1);
  });

  await test.step("Tab onto a foot stop while Threads opens puts the view away", async () => {
    const foot =
      '<p><button id="before">Before the foot</button></p><div style="height:450px"></div><p><button id="foot" style="width:100%">At the foot</button></p></main>';
    await floating(
      page,
      (await serve(LONG_PAGE.replace("</main>", foot), { comments: 12 })).url,
    );
    await page.evaluate(() =>
      scrollTo({ top: document.scrollingElement!.scrollHeight, behavior: "instant" }),
    );
    await scrollSettled(page);
    await panel(page).evaluate((h) => {
      for (const m of [
        "--lf-motion-disclosure",
        "--lf-motion-box-resize",
        "--lf-motion-view-in",
      ])
        (h as HTMLElement).style.setProperty(m, "3s");
    });
    await leafBtn(page).click();
    await viewOf(page, "threads").waitFor();
    await page.locator("#before").focus();
    await pressKeys(page, "Tab");
    await expect(page.locator("#foot")).toBeFocused();
    await expect(page.locator(".lf-fp-view")).toHaveCount(0);
    await panelSettled(page, false);
    expect(
      (await renderFloatingPanel.call("seen", page.locator("#foot"))).seen,
    ).not.toBeNull();
  });
});

test("Draw mode owns the row from Menu and stays named across Escape steps from folded panel", async ({
  page,
  serve,
}) => {
  await test.step("Draw mode entered from Annotations owns the row and exits cleanly", async () => {
    await floating(page, (await serve(LONG_PAGE, { comments: 1 })).url);
    await settled(page);
    const [html, fieldSlot] = [page.locator("html"), page.locator(".lf-fp-field")];
    const [leaf, atRest] = [await boxOf(leafBtn(page)), await boxOf(fieldSlot)];
    const gutter = leaf.x - (atRest.x + atRest.width);

    const annotations = await panelMenuAt(page, "annotate");
    await expect(
      annotations.locator(".lf-fp-item", { hasText: "Capture area" }),
    ).toBeVisible();
    const pick = annotations.locator(
      '.lf-fp-item[data-lf-row="command:select.mode.open"]',
    );
    await expect(pick).toContainText("Select mode");
    await expect(pick.locator("kbd")).toHaveText("s");
    await tabOnto(pick);
    await rendered(page);
    expect(await page.locator(PREVIEW).isVisible()).toBe(false);

    await annotations.locator(".lf-fp-item", { hasText: "Draw mode" }).click();
    await expect(html).toHaveAttribute("data-lf-draw-mode", "");
    await expectSays(page, "status");
    await expect(field(page)).not.toHaveAttribute("placeholder", /Draw|Next/);
    const close = fieldPress(page);
    await expect(close.locator(".lf-compose-press-word")).toHaveText("Close");
    await expect(close.locator("kbd")).toHaveText("esc");
    expect(
      await field(page).evaluate((el) => (el as HTMLTextAreaElement).readOnly),
    ).toBe(true);
    await expect(page.locator(".lf-fp-mode")).toHaveText("Draw");
    const exitStep = page.locator(
      '.lf-fp-row > .lf-fp-exit[aria-label="Exit Draw mode"]',
    );
    await expect(exitStep).toBeVisible();
    await settled(page);
    expect(await boxOf(leafBtn(page))).toEqual(leaf);
    const [wayOut, box] = [await boxOf(exitStep), await boxOf(fieldSlot)];
    expect([wayOut.y, wayOut.height]).toEqual([leaf.y, leaf.height]);
    expectNear(leaf.x - (wayOut.x + wayOut.width), gutter, 0.5);
    expect(wayOut.x).toBeGreaterThan(box.x + box.width);
    expectNear(wayOut.width, wayOut.height, 0.5);

    for (const write of [() => field(page).click(), () => pressKeys(page, "c")]) {
      await write();
      await expect(field(page)).toBeFocused();
      await expect(html).not.toHaveAttribute("data-lf-draw-mode", "");
      await expect(exitStep).toHaveCount(0);
      await pressKeys(page, "Escape");
      await expect(field(page)).not.toBeFocused();
      await pressKeys(page, "w");
      await expect(html).toHaveAttribute("data-lf-draw-mode", "");
      await settled(page);
      expect(await boxOf(exitStep)).toEqual(wayOut);
    }
    await pressKeys(page, "g", "Shift+T");
    await expect(viewOf(page, "threads")).toBeVisible();
    await expect(html).not.toHaveAttribute("data-lf-draw-mode", "");
    await expect(exitStep).toHaveCount(0);
    await pressKeys(page, "Escape");
    await expect(viewOf(page, "threads")).toHaveCount(0);
    await expectSays(page, "status");

    await pressKeys(page, "w");
    await expect(html).toHaveAttribute("data-lf-draw-mode", "");
    await expect(close.locator("kbd")).toHaveText("esc");
    await exitStep.click();
    await expect(html).not.toHaveAttribute("data-lf-draw-mode", "");
    await expect(exitStep).toHaveCount(0);
    await expectSays(page, "status");
  });

  await test.step("Draw mode unfolds folded panel and unwinds search, menu, then Draw on Escape", async () => {
    await floating(page, (await serve(STRAY_LETTERS_PAGE)).url);
    const chip = page.locator(".lf-fp-mode");
    await fromBody(page, ".");
    await expectRest(page, "mark");
    await selectWords(page, "#lede");
    await page.keyboard.type("w");
    await expectRest(page, "row");
    await expect(chip).toHaveText("Draw");
    await goToVersions(page);
    await pressKeys(page, "Escape");
    const search = page.getByRole("combobox", { name: "Search menu" });
    await search.click();
    await page.keyboard.type("data analyses");
    await expect(search).toHaveValue("data analyses");
    await expect(chip).toHaveText("Draw");
    await expect(page.locator(".lf-fp-row > .lf-fp-exit")).toHaveAccessibleName(
      "Exit Draw mode",
    );
    await pressKeys(page, "Escape");
    await expect(search).toHaveValue("");
    await expect(chip).toHaveText("Draw");
    await pressKeys(page, "Escape");
    await expect(viewOf(page, "menu")).toHaveCount(0);
    await expect(chip).toHaveText("Draw");
    await pressKeys(page, "Escape");
    await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
    await expectRest(page, "mark");
    await page.locator("#on").click();
    await expect(page).toHaveURL(/#later$/);

    await fromBody(page, "w");
    await expect(chip).toHaveText("Draw");
    await field(page).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
    await expect(field(page)).toBeFocused();
    await expectRest(page, "row");
  });
});

test("row-seated comment box on page-annotated pages keeps the row line, corners, and attachment shelf", async ({
  browser,
  serve,
}) => {
  const served = await serve(PAGE_ANNOTATED);

  await test.step("desktop: comment box sits in row, keeps Dictate/Send/attachment shelf, and sends into panel", async () => {
    const page = await openWithScript(browser, served.url, FAKE_RECOGNITION);
    const [response, row, card] = [
      page.locator(".lf-fp-response"),
      page.locator(".lf-fp-row"),
      page.locator(".lf-fp-card"),
    ];
    const rest = (await boxOf(row)).height;
    await selectWords(page, "#p3");
    await pressKeys(page, "c");
    const box = response.locator("leaf-text");
    await expect(box).toBeVisible();
    await expect(box).toBeFocused();
    expectNear((await boxOf(row)).height, rest, 0.5);
    await expect(page.locator(".lf-fp-field")).toBeHidden();
    await expect(response.locator(".lf-compose-dictate")).toBeVisible();

    await page.keyboard.type("Is this paragraph needed?");
    const [send, words] = [
      await boxOf(response.locator(".lf-compose-submit")),
      await boxOf(box),
    ];
    expect(send.y).toBeGreaterThanOrEqual(words.y);
    expect(send.y + send.height).toBeLessThanOrEqual(words.y + words.height);
    expect(send.x).toBeGreaterThan(words.x + words.width / 2);
    expect(send.x + send.width).toBeLessThanOrEqual(words.x + words.width);

    const before = [await boxOf(card), await boxOf(box)];
    await pasteImage(box, ORANGE);
    const picture = response.locator(".lf-compose-media-open");
    await expect(picture).toHaveCount(1);
    expect([await boxOf(card), await boxOf(box)]).toEqual(before);
    const tile = await boxOf(picture);
    expect(tile.y + tile.height).toBeLessThanOrEqual(before[0]!.y);

    await pressKeys(page, "Enter");
    await expect(viewOf(page, "thread").locator(".lf-msg")).toContainText(
      "Is this paragraph needed?",
    );
    await expect(response).toBeHidden();
  });

  await test.step("touch: seated comment box keeps the coarse-pointer row line", async () => {
    const page = await openTouchPage(browser, served.url, { width: 1280, height: 800 });
    const rest = (await boxOf(page.locator(".lf-fp-row"))).height;
    await selectWords(page, "#p5");
    await pressKeys(page, "c");
    await expect(page.locator(".lf-fp-response leaf-text")).toBeFocused();
    expectNear((await boxOf(page.locator(".lf-fp-row"))).height, rest, 0.5);
  });
});

test("the panel follows the reading column axis and falls back to viewport centre", async ({
  page,
  serve,
}) => {
  const source = leafPage(
    "Panel axis",
    `<header><h1>Panel axis</h1></header><lf-tabs id="views" list="side"><lf-tab id="col-tab" label="Column"><article class="layout-column"><h2>Column</h2><p id="col-prose">Prose on the column spine.</p></article></lf-tab><lf-tab id="ws-tab" label="Workspace"><div class="layout-workspace"><header><h2>Workspace</h2></header><lf-pane id="pane" label="Pane"><p>Workspace content.</p></lf-pane></div></lf-tab></lf-tabs>`,
    { layout: null },
  );
  await floating(page, (await serve(source)).url);
  await resized(page, 1440, 900);
  await pressKeys(page, ".");
  await panelSettled(page, false);

  const read = () =>
    page.evaluate(() => {
      const box = (sel: string) => {
        const r = document.querySelector(sel)?.getBoundingClientRect();
        return r ? { left: r.left, centre: (r.left + r.right) / 2 } : null;
      };
      return {
        vw: innerWidth,
        prose: box("#col-prose"),
        panel: box(".lf-floating-panel"),
        restBox: box(".lf-fp-rest-box"),
      };
    });

  const onCol = await read();
  expectNear(onCol.panel!.centre, onCol.prose!.centre, 1);
  expectNear(onCol.restBox!.left, onCol.panel!.left, 1);

  await page.getByRole("tab", { name: "Workspace" }).click();
  await rendered(page);
  const onWs = await read();
  expectNear(onWs.panel!.centre, onWs.vw / 2, 1);
  expectNear(onWs.restBox!.left, onWs.panel!.left, 1);

  await page.getByRole("tab", { name: "Column" }).click();
  await rendered(page);
  const back = await read();
  expectNear(back.panel!.centre, back.prose!.centre, 1);
});

/** Expect each part of the panel's row centred on the field's last line of words. */
async function expectOnWordsLine(page: Page, ...parts: readonly string[]) {
  const line = await field(page).evaluate((n) => n.getBoundingClientRect().bottom - 16);
  for (const part of parts) {
    const box = await boxOf(page.locator(part));
    expectNear(box.y + box.height / 2, line, 0.5, part);
  }
}

test("field corner Send, ring placement, click inside ring, scroll on Shift+Enter, and writing entry", async ({
  page,
  serve,
}) => {
  await test.step("Send corner, accent color, line-break draft, ring over Send/error, click inside ring, and Shift+Enter scroll", async () => {
    await floating(page, (await serve(LONG_PAGE)).url);
    await settled(page);
    const beside = await boxOf(leafBtn(page));
    const mark = ".lf-fp-icon > svg[data-lf-symbol=leaf]";
    await expectOnWordsLine(page, mark);

    await field(page).click();
    await settled(page);
    expect(await boxOf(leafBtn(page))).toEqual(beside);
    await expectOnWordsLine(page, mark, ".lf-fp-field .lf-compose-dictate svg");
    const opened = await boxOf(field(page));
    const send = page.locator(".lf-fp-send");
    await pressKeys(page, "Shift+Enter", "Backspace");
    await settled(page);
    expect(await boxOf(field(page))).toEqual(opened);

    await page.keyboard.type(
      "Could the rollback cover the weekend, and the Monday after it?",
    );
    await expect(send).toBeVisible();
    await expect(send).toHaveCSS("color", await tokenColour(page, "--lf-accent"));
    await settled(page);
    const [leafBox, fieldBox] = [
      await boxOf(leafBtn(page)),
      await boxOf(page.locator(".lf-fp-field")),
    ];
    expect(leafBox.x - (fieldBox.x + fieldBox.width)).toBeLessThanOrEqual(8);
    expect(leafBox).toEqual(beside);

    const wordsBox = await boxOf(field(page));
    await page.mouse.click(5, 5);
    await expect(field(page)).not.toBeFocused();
    await settled(page);
    await expect(send).toBeVisible();
    expect(await boxOf(field(page))).toEqual(wordsBox);

    await field(page).click();
    await settled(page);
    expect(await boxOf(field(page))).toEqual(wordsBox);

    const [slot, inner] = [
      await boxOf(page.locator(".lf-fp-field")),
      await boxOf(inField(page, ".lf-compose-field")),
    ];
    for (const [x, y] of [
      [slot.x + 3, slot.y + slot.height / 2],
      [inner.x + inner.width / 2, slot.y + 3],
      [inner.x + inner.width / 2, slot.y + slot.height - 3],
    ] as const) {
      expect(inner.x > x || y < inner.y || y > inner.y + inner.height).toBe(true);
      await page.mouse.click(x, y);
      await expect(field(page)).toBeFocused();
    }

    await writeField(field(page), "line");
    for (let i = 0; i < 20; i += 1) await pressKeys(page, "Shift+Enter");
    const handle = (await field(page).elementHandle())!;
    try {
      await page.waitForFunction(
        (box) =>
          box.scrollHeight > box.clientHeight &&
          box.scrollTop + box.clientHeight >= box.scrollHeight - 10,
        handle,
      );
    } finally {
      await handle.dispose();
    }
    await settled(page);
    await expectOnWordsLine(page, mark, ".lf-fp-field .lf-compose-submit svg");

    await pressKeys(page, "ControlOrMeta+a", "Backspace");
    await page.mouse.click(5, 5);
    await settled(page);
    expect(await boxOf(leafBtn(page))).toEqual(beside);
  });

  await test.step("c unfolds folded panel with flush ring and g i resumes closed thread reply", async () => {
    const served = await serve(LONG_PAGE);
    await appendComment(served, "Is the window long enough?");
    await floating(page, served.url);
    await panelMenu(page);
    await page.locator(".lf-fp-item", { hasText: "Fold to the icon" }).click();
    await expectRest(page, "mark");
    await settled(page);

    await fromBody(page, "c");
    await expectRest(page, "row");
    await expect(field(page)).toBeFocused();
    await settled(page);
    expect(
      await page.locator(".lf-fp-field").evaluate((box) => {
        const ring = getComputedStyle(box, "::after");
        const card = document.querySelector(".lf-fp-card")!;
        const [at, edge] = [box.getBoundingClientRect(), card.getBoundingClientRect()];
        return [
          ring.outlineStyle,
          ring.outlineWidth,
          ring.outlineOffset,
          getComputedStyle(box).backgroundColor !==
            getComputedStyle(card).backgroundColor,
          [at.top - edge.top, at.left - edge.left, edge.bottom - at.bottom].map(
            Math.round,
          ),
        ];
      }),
    ).toEqual(["solid", "2px", "-2px", true, [0, 0, 0]]);
    await pressKeys(page, "Escape");

    await fromBody(page, "t");
    await expect(viewOf(page, "thread")).toBeVisible();
    await field(page).click();
    await page.keyboard.type("Make it the weekend.");
    await page.locator(".lf-fp-close").click();
    await expect(page.locator(".lf-fp-view")).toHaveCount(0);
    await fromBody(page, "g", "i");
    await expect(viewOf(page, "thread")).toBeVisible();
    await expect(field(page)).toBeFocused();
    await expectValue(page, "Make it the weekend.");
    await rendered(page);
    await expect(page.getByText("Draft kept")).toHaveCount(0);
  });

  // Ring checks run last because `ringsDrawn` skips on non-Chromium engines.
  await test.step("ring stands whole over Send and over an error covering the field", async () => {
    await floating(page, (await serve(LONG_PAGE)).url);
    await fromBody(page, "c");
    await expect(field(page)).toBeFocused();
    let reachedCorner = false;
    for (const word of "the words run on toward the corner where Send stands "
      .repeat(4)
      .trim()
      .split(/\s+/)) {
      await page.keyboard.insertText(`${word} `);
      await rendered(page);
      if (await field(page).evaluate((node) => node.matches(":state(corner-taken)"))) {
        reachedCorner = true;
        break;
      }
    }
    expect(reachedCorner, "the words never reached Send's corner").toBe(true);
    const sendBtn = await boxOf(inField(page, ".lf-compose-submit"));
    const x = sendBtn.x + sendBtn.width / 2;
    const y = sendBtn.y + sendBtn.height / 2;
    await page.mouse.move(x, y);
    const armed = page.locator(".lf-fp-field .lf-compose-field[data-lf-send-armed]");
    await expect(armed).toBeVisible();
    // Send's tooltip covers the ring above it, and Escape puts only the tooltip away.
    await page.mouse.move(x + 1, y);
    await expect(page.locator(".lf-preview")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-preview")).toHaveCount(0);
    await expect(armed).toBeVisible();
    await rendered(page);
    expect(ringFaults(await ringsDrawn(page), "with Send over the words")).toEqual([]);

    await raisedErrors.call(
      "raiseAbout",
      field(page),
      "Draft kept; can't be edited here",
    );
    await expect(inField(page, ".lf-compose-error")).toBeVisible();
    await rendered(page);
    expect(ringFaults(await ringsDrawn(page), "under an error")).toEqual([]);
  });
});

test("Dictate stays reachable on Tab, keeps Stop while running, and stays beside caret on view close", async ({
  browser,
  serve,
}) => {
  await test.step("Tab from field reaches Dictate and Stop stays when focus leaves panel", async () => {
    const served = await serve(LONG_PAGE);
    const page = await openWithScript(browser, served.url, FAKE_RECOGNITION);
    const dictate = inField(page, ".lf-compose-dictate");
    await expect(dictate).toBeHidden();
    await field(page).click();
    await expect(dictate).toBeVisible();
    await pressKeys(page, "Tab");
    await waitTwoFrames(page);
    await expect(dictate).toBeVisible();
    await expect(dictate).toBeFocused();

    await pressKeys(page, "Enter");
    await expect(dictate).toHaveAttribute("aria-pressed", "true");
    const inPanel = () =>
      panel(page).evaluate((el) => el.contains(document.activeElement));
    for (let i = 0; i < 4; i += 1) {
      await pressKeys(page, "Tab");
      if (!(await inPanel())) break;
    }
    expect(await inPanel()).toBe(false);
    await expect(dictate).toBeVisible();
    await expect(dictate).toHaveAttribute("aria-pressed", "true");
    await expectSays(page, "destination");
  });

  await test.step("clicking page field closes Threads and leaves Dictate beside the caret", async () => {
    const served = await serve(QUESTION_PAGE);
    const page = await openWithScript(browser, served.url, FAKE_RECOGNITION);
    const dictate = inField(page, ".lf-compose-dictate");
    await fromBody(page, "o");
    const close = page.locator(".lf-fp-close").first();
    await expect(close).toBeVisible();
    await field(page).click();
    await expect(close).toBeHidden();
    await expect(field(page)).toBeFocused();
    await expect(dictate).toBeVisible();
  });
});

test("words written in another tab bring no Send under a resting pointer", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const page = await floating(await browser.newPage(), served.url);
  const other = await floating(await browser.newPage(), served.url);
  const box = await boxOf(field(page));
  await page.mouse.move(box.x + box.width - 12, box.y + box.height / 2);
  await writeField(field(other), "Written in the other tab");
  await expectValue(page, "Written in the other tab");
  const send = inField(page, ".lf-compose-submit");
  await expect(send).toBeHidden();
  await page.mouse.down();
  await page.mouse.up();
  await expect(field(page)).toBeFocused();
  await expectValue(page, "Written in the other tab");
  await expect(page.locator(".lf-fp-opened")).toBeHidden();
  await expect(send).toBeVisible();
});

test("a long draft shares the window and leaves an open view its head", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  for (let n = 0; n < 30; n += 1) await appendComment(served, `Page comment ${n}`);
  await floating(page, served.url);
  await resized(page, 1440, 900);
  await field(page).click();
  await page.keyboard.insertText(
    Array.from({ length: 40 }, (_, n) => `Line ${n} of a long draft\n`).join(""),
  );
  // A scrollbar would flash with each line, so the words fade where they run on instead.
  await expect(field(page)).toHaveCSS("scrollbar-width", "none");
  for (const [scrollTop, above, below] of [
    [null, true, false],
    [0, false, true],
    [100, true, true],
  ] as const) {
    if (scrollTop !== null)
      await field(page).evaluate((box, top) => {
        box.scrollTop = top;
      }, scrollTop);
    await expect
      .poll(() =>
        field(page).evaluate((box) => [
          box.matches(":state(more-above)"),
          box.matches(":state(more-below)"),
        ]),
      )
      .toEqual([above, below]);
  }
  await page.getByRole("button", { name: "More room to write", exact: true }).click();
  await pressKeys(page, "Escape", "g", "Shift+T");
  const view = viewOf(page, "threads");
  await expect(view).toBeVisible();
  await settled(page);

  const [head, shown, controls, words] = await Promise.all([
    boxOf(page.locator(".lf-fp-head")),
    boxOf(view),
    boxOf(page.locator(".lf-fp-controls")),
    boxOf(page.locator(".lf-fp-field")),
  ]);
  expect(head.y).toBeGreaterThanOrEqual(0);
  expect(shown.y + shown.height).toBeLessThanOrEqual(controls.y + 0.5);
  expect(controls.y + controls.height).toBeLessThanOrEqual(words.y + 0.5);
  expect(await view.evaluate((v) => v.scrollHeight > v.clientHeight)).toBe(true);
});

test("pasted images hang above the panel, arrive at natural size, and keep draft standing in image viewer", async ({
  browserName,
  page,
  serve,
}) => {
  // Holding the picture's bytes needs DevTools' Fetch domain, which only Chromium has.
  if (browserName === "chromium") {
    await test.step("thumbnail arrives at picture size from frame 1 while bytes are held", async () => {
      await floating(page, (await serve(LONG_PAGE)).url);
      // Held over DevTools, since a page route turns the browser's cache off, and
      // Chromium 161 then fetches a picture again that it has already decoded.
      const cdp = await page.context().newCDPSession(page);
      const held: string[] = [];
      let wakePaused: ((id: string) => void) | null = null;
      cdp.on("Fetch.requestPaused", (paused: { requestId: string }) => {
        if (wakePaused) {
          const wake = wakePaused;
          wakePaused = null;
          wake(paused.requestId);
        } else {
          held.push(paused.requestId);
        }
      });
      await cdp.send("Fetch.enable", {
        patterns: [{ urlPattern: "*/media/*.png" }],
      });
      try {
        await page.evaluate(() => {
          const win = window as Window & { tileSizes?: [number, number][] };
          win.tileSizes = [];
          const SEL = ".lf-fp-box .lf-compose-media-item > .lf-compose-media-open";
          const find = (root: Document | ShadowRoot): Element | null => {
            const hit = root.querySelector(SEL);
            if (hit) return hit;
            for (const h of root.querySelectorAll("*")) {
              if (h.shadowRoot) {
                const inner = find(h.shadowRoot);
                if (inner) return inner;
              }
            }
            return null;
          };
          const read = () => {
            const tile = find(document);
            if (tile) {
              const { width, height } = tile.getBoundingClientRect();
              const last = win.tileSizes!.at(-1);
              if (!last || last[0] !== width || last[1] !== height)
                win.tileSizes!.push([width, height]);
            }
            requestAnimationFrame(read);
          };
          requestAnimationFrame(read);
        });
        await field(page).click();
        await dispatchPaste(field(page), ORANGE);
        const requestId =
          held.shift() ??
          (await new Promise<string>((resolve) => {
            wakePaused = resolve;
          }));
        await waitTwoFrames(page);
        await cdp.send("Fetch.continueRequest", { requestId });
        while (held.length > 0) {
          await cdp.send("Fetch.continueRequest", { requestId: held.shift()! });
        }
      } finally {
        await cdp.send("Fetch.disable").catch(() => undefined);
        await cdp.detach().catch(() => undefined);
      }
      await expect(field(page)).not.toHaveAttribute("aria-busy", "true");
      await expect(page.locator(".lf-fp-box .lf-compose-media-item")).toHaveCount(1);
      await settled(page);
      expect(
        await page.evaluate(
          () => (window as Window & { tileSizes?: [number, number][] }).tileSizes,
        ),
      ).toEqual([[40, 30]]);
    });
  }

  await test.step("shelf hangs over panel, opens band under view, closes during search, and survives image viewer", async () => {
    await floating(page, (await serve(LONG_PAGE)).url);
    await field(page).click();
    const card = page.locator(".lf-fp-card");
    const before = await boxOf(card);
    await pasteImage(field(page), ORANGE);
    const shelf = page.locator(".lf-fp-box .lf-compose-media-item");
    await expect(shelf).toHaveCount(1);
    expect(await boxOf(card)).toEqual(before);
    expect((await boxOf(field(page))).width).toBeGreaterThan(300);
    const tile = await boxOf(shelf);
    expect(tile.y + tile.height).toBeLessThanOrEqual(before.y);
    expectNear(tile.x, before.x, 1);
    await expect(field(page)).not.toHaveAttribute("placeholder", /Image added/);

    await openThreads(page);
    const row = page.locator(".lf-fp-row");
    await expect(shelf).toBeVisible();
    await expect(row).not.toHaveCSS("margin-top", "0px");
    await page.getByRole("button", { name: "Find a thread or message" }).click();
    await expect(page.locator("input.lf-fp-search")).toBeVisible();
    await expect(shelf).toBeHidden();
    await expect(row).toHaveCSS("margin-top", "0px");
    await pressKeys(page, "Escape", "Escape");

    const viewer = page.locator("dialog.lf-media-viewer");
    // A pointer's press on a draft's picture leaves the user in its words.
    const lookAt = async (picture: Locator, words: Locator) => {
      const pb = await boxOf(picture);
      await picture.click({ position: { x: 3, y: pb.height - 3 } });
      await expect(viewer).toBeVisible();
      await pressKeys(page, "Escape");
      await expect(viewer).toBeHidden();
      await expect(words).toBeFocused();
    };
    await writeField(
      field(page),
      "A draft long enough to wrap once the counts stand beside it",
    );
    const send = inField(page, ".lf-compose-submit");
    await expect(send).toBeVisible();
    const words = await boxOf(field(page));
    await lookAt(page.locator(".lf-fp-box .lf-compose-media-open"), field(page));
    await expect(send).toBeVisible();
    expect(await boxOf(field(page))).toEqual(words);
    await field(page).click();
    expect(await boxOf(field(page))).toEqual(words);

    await pressKeys(page, "Enter");
    const view = viewOf(page, "thread");
    await expect(view.locator(".lf-msg")).toContainText("A draft long enough");
    await settled(page);
    await view.locator(".lf-msg-body").dblclick();
    const rewrite = view.locator(".lf-msg-editor leaf-text");
    await expect(rewrite).toBeFocused();
    await pasteImage(rewrite, solidPng(40, 30, [64, 128, 255]));
    await settled(page);
    const stood = await boxOf(view);
    await lookAt(view.locator(".lf-msg-editor .lf-media-open").last(), rewrite);
    await settled(page);
    expect(await boxOf(view)).toEqual(stood);
  });
});

for (const by of ["key", "menu", "menu-after-send"] as const) {
  test(`image pasted in an open thread sits between view and box without moving last message (${by})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(served, "Walk me through the whole rollout.");
    for (let step = 0; step < 8; step += 1) {
      await appendAgentReply(
        served,
        root,
        `Step ${step}. ${"The cohort widens once the alarms hold. ".repeat(4)}`,
      );
    }
    await floating(page, served.url);
    await openThreads(page);
    await page
      .locator(".lf-fp-thread", { hasText: "Walk me through the whole rollout." })
      .click();
    const view = viewOf(page, "thread");
    await expect(view.locator(".lf-msg")).toHaveCount(9);
    await view.evaluate((v) => {
      v.scrollTop = v.scrollHeight;
    });
    await field(page).click();
    await settled(page);

    if (by === "menu-after-send") {
      const count = await view.locator(".lf-msg").count();
      await page.keyboard.insertText("And the weekend?");
      await sending(page, "the reply", () => pressKeys(page, "Enter"));
      await expect(view.locator(".lf-msg")).toHaveCount(count + 1);
      await settled(page);
    }

    const last = view.locator(".lf-msg").last();
    const foot = async (): Promise<readonly [number, number]> => {
      const [shown, msg] = [await boxOf(view), await boxOf(last)];
      return [shown.y + shown.height - msg.y - msg.height, shown.height];
    };
    const [before, words] = [await foot(), await boxOf(field(page))];
    expect(before[0]).toBeGreaterThanOrEqual(0);
    if (by === "key") {
      await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/media")),
        pastePngFromClipboard(page, 240, 120),
      ]);
    } else {
      await pasteImage(field(page), solidPng(240, 120, [255, 128, 64]));
    }

    const shelf = inField(page, ".lf-compose-media-item");
    await expect(shelf).toHaveCount(1);
    await expect(shelf.locator("img")).toHaveJSProperty("complete", true);
    await settled(page);
    const [tile, shown, card, row] = await Promise.all([
      boxOf(shelf),
      boxOf(view),
      boxOf(page.locator(".lf-fp-card")),
      boxOf(page.locator(".lf-fp-row")),
    ]);
    expect(await boxOf(field(page))).toEqual(words);
    expect(shown.y + shown.height).toBeLessThanOrEqual(tile.y);
    expect(tile.y + tile.height).toBeLessThanOrEqual(row.y);
    expectNear(tile.x, card.x, 1);
    const after = await foot();
    expect(after[1]).toBeLessThan(before[1]);
    expectNear(after[0], before[0], 1);
  });
}

test("picture upload into page field settles cleanly when a thread opens over it", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await appendComment(served, "Is the window long enough?");
  await floating(page, served.url);
  const hold = await holdMatching(page, () => true, "**/api/media");
  try {
    await field(page).click();
    await dispatchPaste(field(page), ORANGE);
    const route = await hold.next();
    await releaseFocus(page);
    await pressKeys(page, "t");
    await expect(viewOf(page, "thread")).toBeVisible();
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/media")),
      route.continue(),
    ]);
  } finally {
    await hold.release();
  }
  await rendered(page);
});

async function dictatingUnderThread(
  browser: Browser,
  serve: ServeFixture,
): Promise<Page> {
  const served = await serve(LONG_PAGE);
  await appendComment(served, "Is the window long enough?");
  const page = await openWithScript(browser, served.url, FAKE_RECOGNITION);
  await field(page).click();
  await inField(page, ".lf-compose-dictate").click();
  await page.waitForFunction(
    () => ((window as EditorRootsWindow).lfRecognizers?.length ?? 0) === 1,
  );
  await hearDictation(page, "Keep the");
  await expectValue(page, "Keep the");
  await releaseFocus(page);
  await pressKeys(page, "t");
  await expect(viewOf(page, "thread")).toBeVisible();
  return page;
}

test("dictation under a thread returns as one undo step and stops on external draft edits", async ({
  browser,
  serve,
}) => {
  await test.step("words dictated under a thread return as one undo step", async () => {
    const page = await dictatingUnderThread(browser, serve);
    await hearDictation(page, "Keep the reaper");
    await pressKeys(page, "Escape");
    await expect(viewOf(page, "thread")).toBeHidden();
    await expectValue(page, "Keep the reaper");
    await hearDictation(page, "Keep the reaper running");
    await expectValue(page, "Keep the reaper running");
    expect(
      await page.evaluate(() =>
        (window as EditorRootsWindow).lfRecognizers!.map((r) => r.aborted),
      ),
    ).toEqual([false]);
    await field(page).click();
    await pressKeys(page, "ControlOrMeta+z");
    await expectValue(page, "Keep the reaper");
    await pressKeys(page, "ControlOrMeta+z");
    await expectValue(page, "Keep the");
  });

  await test.step("words written elsewhere under a thread stop the dictation", async () => {
    const page = await dictatingUnderThread(browser, serve);
    await writeDraftElsewhere(page, "general", "Written elsewhere");
    await told(page);
    await pressKeys(page, "Escape");
    await expect(viewOf(page, "thread")).toBeHidden();
    await expectValue(page, "Written elsewhere");
    await hearDictation(page, "Keep the reaper");
    await rendered(page);
    await expectValue(page, "Written elsewhere");
  });
});

test("a draft draws a list at the exact inset, height, and markers the sent message will", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const page = await openWithScript(browser, served.url, EDITOR_ROOTS);
  await field(page).click();
  await page.keyboard.insertText(
    `Notes:\n- ${"an item long enough to wrap in the field ".repeat(2)}` +
      `\n- parent\n      deeper\n    - child\n\n1. one\n\n       indented\n\n\`\`\`\ncode\n\`\`\`\nend`,
  );
  await settled(page);

  const readDrafted = () =>
    field(page).evaluate((host) => {
      const root = (window as EditorRootsWindow).editorRoots!.get(host)!;
      const box = root.querySelector(".cm-content")!.getBoundingClientRect();
      return [...root.querySelectorAll(".cm-line:has(.lf-md-marker)")].map((line) => {
        const mark = line.querySelector(".lf-md-marker")!;
        const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        const texts: Text[] = [];
        while (walk.nextNode()) {
          const n = walk.currentNode as Text;
          if (mark.compareDocumentPosition(n) & 4 && !mark.contains(n)) texts.push(n);
        }
        const words = document.createRange();
        words.setStart(texts[0]!, 0);
        words.setEnd(texts.at(-1)!, texts.at(-1)!.length);
        const rows = [...words.getClientRects()];
        let item: Element | null = line;
        while (item && getComputedStyle(item).display !== "list-item")
          item = item.parentElement?.closest(".cm-content *") ?? null;
        const lst = item ? getComputedStyle(item).listStyleType : "none";
        return {
          words: rows[0]!.left - box.left,
          top: rows[0]!.top - box.top,
          wrapped: rows.at(-1)!.left - box.left,
          marker: lst !== "none" ? lst : null,
          source: getComputedStyle(mark).webkitTextFillColor !== "rgba(0, 0, 0, 0)",
          height: box.height,
        };
      });
    });

  const wordOffsets = (loc: Locator, inEditor: boolean) =>
    loc.evaluate((el, editor: boolean) => {
      const box = editor
        ? (window as EditorRootsWindow)
            .editorRoots!.get(el)!
            .querySelector(".cm-content")!
        : el;
      return ["deeper", "indented"].map((word) => {
        const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          const n = walk.currentNode as Text;
          const at = n.data.indexOf(word);
          if (at < 0) continue;
          const r = document.createRange();
          r.setStart(n, at);
          r.setEnd(n, at + word.length);
          return Math.round(
            r.getBoundingClientRect().left - box.getBoundingClientRect().left,
          );
        }
        return null;
      });
    }, inEditor);

  const [away, draftedWords] = [
    await readDrafted(),
    await wordOffsets(field(page), true),
  ];
  expect(away.map((i) => i.marker)).toEqual(["disc", "disc", "circle", "decimal"]);
  expect(away.some((i) => i.source)).toBe(false);
  expect(away[0]!.wrapped).toBe(away[0]!.words);

  await pressKeys(page, "ControlOrMeta+Home", "ArrowDown", "Home");
  const near = await readDrafted();
  expect([near[0]!.marker, near[0]!.source]).toEqual([null, true]);
  expect(near[0]!.words).toBe(away[0]!.words);

  await pressKeys(page, "ControlOrMeta+Enter");
  const sent = viewOf(page, "thread").locator(".lf-msg-text");
  await expect(sent.locator("li")).toHaveCount(4);
  const shown = await sent.evaluate((text) => {
    const box = text.getBoundingClientRect();
    return [...text.querySelectorAll("li")].map((li) => {
      const walk = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
      while (walk.nextNode() && !walk.currentNode.textContent?.trim()) {
        /* skip whitespace */
      }
      const words = document.createRange();
      words.selectNodeContents(walk.currentNode);
      const row = words.getClientRects()[0]!;
      return {
        words: row.left - box.left,
        top: row.top - box.top,
        marker: getComputedStyle(li).listStyleType,
        height: box.height,
      };
    });
  });

  type Placed = { words: number; top: number; marker: string | null; height: number };
  const placed = (items: readonly Placed[]) =>
    items.map(({ words, top, marker, height }) => ({
      words: Math.round(words),
      top: Math.round(top),
      marker,
      height: Math.round(height),
    }));

  expect(placed(away)).toEqual(placed(shown));
  expect(draftedWords).toEqual(await wordOffsets(sent, false));
  expect(draftedWords[0]).toBe(Math.round(away[1]!.words));
});

test("a page comment put by comes back into an empty field, across a reload and beside another", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE)).url);
  const [first, second] = [
    "Check retry backoff in workers",
    "Audit cache invalidation",
  ];
  const unsent = (count: number) =>
    count === 0
      ? expect(leafBtn(page)).not.toHaveAccessibleName(/drafts? unsent/)
      : expect(leafBtn(page)).toHaveAccessibleName(
          new RegExp(`${count} drafts? unsent`),
        );
  const putBy = async () => {
    await pressKeys(page, "ControlOrMeta+Shift+s");
    await expect(field(page)).not.toBeFocused();
    await expectValue(page, "");
  };
  const bringBack = async (words: string) => {
    await field(page).click();
    await pressKeys(page, "ControlOrMeta+Shift+s");
    await expect(field(page)).toBeFocused();
    await expectValue(page, words);
  };

  await bringBack("");
  await expect(page.locator(".lf-live")).toHaveText("No saved page comment");
  await page.keyboard.type(first);
  await putBy();
  await expectPanelSays(page, "Draft kept");
  await unsent(1);
  await bringBack(first);
  await expect(field(page)).toHaveJSProperty("selectionStart", first.length);
  await unsent(0);
  await putBy();
  await field(page).click();
  await page.keyboard.type(second);
  await putBy();
  await unsent(2);

  await page.reload();
  await waitUntilReady(page);
  await unsent(2);
  await bringBack(second);
  await pressKeys(page, "Escape");
  await expect(inField(page, ".lf-compose-submit")).toBeVisible();

  // Taking up one draft puts the words standing in the field by.
  await openThreads(page);
  const rows = panel(page).locator(".lf-fp-draft");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(first);
  await rows.click();
  await panelSettled(page, false);
  await expect(field(page)).toBeFocused();
  await expectValue(page, first);
  await sending(page, "the draft taken up", () =>
    inField(page, ".lf-compose-submit").click(),
  );
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await unsent(1);
  await bringBack(second);
  await unsent(0);
  await putBy();
  await pressKeys(page, "g", "i");
  await expect(field(page)).toBeFocused();
  await expectValue(page, second);
});
