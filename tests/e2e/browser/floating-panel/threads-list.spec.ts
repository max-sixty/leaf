/** Threads inventory in the floating panel: height, growth, held news, mutual
 *  passage lighting, Threads search, keyboard navigation, Back scroll/triple-click,
 *  and cross-browser key & wheel regressions (`@firefox`, `@webkit`). */
import type { Page } from "playwright/test";
import { openLine } from "../../harness/panel.ts";
import {
  appendAgentReply,
  appendComment,
  boxOf,
  openThreads,
  pressKeys,
  selectionText,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  expectNear,
  panelSettled,
  panelTab,
  PREVIEW,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import { withDeckKeys } from "../navigation/helpers.ts";
import { expectPreviewWords } from "../startup/helpers.ts";
import { summarizeThread } from "../threads/support.ts";
import { shiftsJudged } from "../threads/shifts.ts";
import {
  AGENDA_PAGE,
  agendaThreads,
  expectRest,
  expectSelected,
  expectValue,
  field,
  floating,
  fromBody,
  headOf,
  leafBtn,
  QUESTION_PAGE,
  renderFloatingPanel,
  settled,
  showResolved,
  viewOf,
} from "./helpers.ts";

const threadsRows = async (page: Page) => {
  await openThreads(page);
  return viewOf(page, "threads").locator(".lf-fp-thread");
};

test(
  "a key Go-to has no use for takes it down over Threads",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await floating(page, (await serve(LONG_PAGE, { comments: 3 })).url);
    const rows = await threadsRows(page);
    await expect(rows).toHaveCount(3);
    await rows.first().focus();
    const body = page.locator("body");
    await pressKeys(page, "g");
    await expect(body).toHaveAttribute("data-lf-go-to-active", "");
    await pressKeys(page, "ArrowDown");
    await expect(body).not.toHaveAttribute("data-lf-go-to-active", "");
    await rendered(page);
    await expect(rows.first()).toBeFocused();
    await pressKeys(page, "ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
  },
);

test("Down on a row of Threads walks it and a deck never hears it", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(withDeckKeys(LONG_PAGE), { comments: 3 })).url);
  const rows = await threadsRows(page);
  await expect(rows).toHaveCount(3);
  await rows.first().focus();
  await page.evaluate(() => {
    (window as Window & { deckHeard?: string[] }).deckHeard = [];
  });
  await pressKeys(page, "ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  expect(
    await page.evaluate(() => (window as Window & { deckHeard?: string[] }).deckHeard),
  ).toEqual([]);
});

test(
  "a wheel as the thread gives up room moves it as far as without",
  { tag: "@firefox" },
  async ({ isolatedSession, leafHost, page, serve }) => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(served, "Which job comes first?");
    await leafHost.postReply(
      served.pageDir,
      { responds: root },
      "The mounts come first. ".repeat(120),
      isolatedSession.env,
    );
    await floating(page, served.url);
    await page.addStyleTag({
      content:
        "leaf-floating-panel .lf-fp-view[data-lf-route='thread'] { max-height: 300px }",
    });
    await fromBody(page, "t");
    const view = viewOf(page, "thread");
    await expect(view.locator(".lf-msg")).toHaveCount(2);
    expect(await view.evaluate((v) => v.clientHeight)).toBe(300);
    await view.evaluate((v) =>
      v.addEventListener(
        "wheel",
        () => {
          if ((v as HTMLElement).dataset["giving"])
            (v as HTMLElement).style.maxHeight = `${v.clientHeight - 100}px`;
        },
        { passive: true },
      ),
    );
    await settled(page);
    await view.hover();
    const moved: Record<"false" | "true", number> = { false: 0, true: 0 };
    for (const giving of [false, true] as const) {
      await view.evaluate((v) => {
        v.scrollTop = 400;
      });
      await settled(page);
      const stood = await view.evaluate((v, flag: boolean) => {
        if (flag) (v as HTMLElement).dataset["giving"] = "1";
        return v.scrollTop;
      }, giving);
      await renderFloatingPanel.call("watchScrollEnd", view);
      await page.mouse.wheel(0, -200);
      await renderFloatingPanel.waitFor("scrollEnded", page);
      if (!(await renderFloatingPanel.call("scrollsHeard", page))) {
        // The box's sequence ended with no scroll heard in it: the quiet spell ran
        // out before the browser applied the wheel, as a Firefox starved of CPU
        // does, and the move the view owed, made at that end, cancelled the wheel.
        // That loss is accepted as a corner case (dom/arrivals.js, `SETTLE_MS`): no
        // event says the browser won't scroll. The move this test guards against,
        // made at the wheel, scrolls the box before its sequence ends.
        test.fixme(true, "the browser applied the wheel after the reader's wait ended");
      }
      moved[String(giving) as "false" | "true"] =
        stood - (await view.evaluate((v) => v.scrollTop));
    }
    expect(moved.false).toBeGreaterThan(100);
    expectNear(moved.true, moved.false - 100, 2);
  },
);

test("Threads fits the rows it shows including unfolded Resolved", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 3 });
  const closed = await appendComment(served, "Is the window long enough?");
  await served.appendEvent({ kind: "resolve", author: "user", thread: closed });
  await floating(page, served.url);
  await openThreads(page);

  const inventory = viewOf(page, "threads");
  const openRows = inventory.locator(".lf-fp-thread:not([data-lf-resolved])");
  await expect(openRows).toHaveCount(3);
  const heading = inventory.locator(".lf-fp-settled");
  await expect(heading).toHaveAttribute("aria-expanded", "false");
  await expect(heading).toHaveText(/^\s*Resolved\s*1\s*$/);
  await expect(inventory.locator(".lf-fp-thread[data-lf-resolved]")).toHaveCount(0);
  await openRows.last().focus();
  await pressKeys(page, "ArrowDown");
  await expect(heading).toBeFocused();
  await pressKeys(page, "Enter");
  await expect(heading).toHaveAttribute("aria-expanded", "true");
  await expect(await showResolved(page)).toHaveCount(1);
  await settled(page);

  const [below, row] = await inventory.evaluate((v) => {
    const last = [...v.querySelectorAll(".lf-fp-thread")]
      .at(-1)!
      .getBoundingClientRect();
    return [v.getBoundingClientRect().bottom - last.bottom, last.height] as const;
  });
  expect(below).toBeLessThan(row);
});

test("Threads grows in place and holds joining, moving, and resolved rows behind notices", async ({
  page,
  serve,
}) => {
  const readTops = (rows: ReturnType<typeof page.locator>) =>
    rows.evaluateAll((list) =>
      list.map((r) => [
        (r as HTMLElement).dataset["lfKey"],
        r.getBoundingClientRect().top,
      ]),
    );
  const joinedNotice = () => page.locator(".lf-fp-joined .lf-thread-news");

  await test.step("grows upward from Questions and holds new thread and open-thread reply", async () => {
    const served = await serve(LONG_PAGE, { comments: 3 });
    const root = await appendComment(served, "Is the window long enough?");
    await appendAgentReply(served, root, "Forty-eight hours covers the first cohort.", {
      responds: root,
    });
    await floating(page, served.url);
    await openThreads(page);
    const inventory = viewOf(page, "threads");
    await (await panelTab(page, "Questions")).click();
    const questions = viewOf(page, "work-list");
    await expect(questions).toBeVisible();
    await settled(page);
    const [short, threadsTab, close] = [
      await boxOf(questions),
      await panelTab(page, "Threads"),
      page.locator(".lf-fp-close"),
    ];
    const [beforeTab, beforeClose] = [await boxOf(threadsTab), await boxOf(close)];

    await threadsTab.click();
    await expect(inventory.locator(".lf-fp-thread")).toHaveCount(4);
    await settled(page);
    const shown = await boxOf(inventory);
    expect(shown.height).toBeGreaterThan(short.height + 40);
    expect(shown.y + shown.height).toBe(short.y + short.height);
    expect(await boxOf(threadsTab)).toEqual(beforeTab);
    expect(await boxOf(close)).toEqual(beforeClose);

    const rows = inventory.locator(".lf-fp-thread");
    const rowPositions = await readTops(rows);
    await appendComment(served, "Who watches the weekend?");
    await told(page);
    const joined = joinedNotice();
    await expectPreviewWords(joined, "1 new thread");
    await settled(page);
    const offset = await page.locator(".lf-fp-joined").evaluate((line) => {
      const head = line.parentElement!;
      return (
        line.getBoundingClientRect().left -
        head.getBoundingClientRect().left -
        Number.parseFloat(getComputedStyle(head).paddingLeft)
      );
    });
    expectNear(offset, 0, 0.5);
    await expect(rows).toHaveCount(4);
    expect(await readTops(rows)).toEqual(rowPositions);
    expect(await boxOf(threadsTab)).toEqual(beforeTab);
    expect(await boxOf(close)).toEqual(beforeClose);

    await joined.click();
    await expect(rows).toHaveCount(5);
    await expect(rows.filter({ hasText: "Who watches the weekend?" })).toBeVisible();

    await rows.filter({ hasText: "Is the window long enough?" }).click();
    const reader = viewOf(page, "thread");
    await expect(reader.locator(".lf-msg")).toHaveCount(2);
    await appendAgentReply(served, root, "The weekend would need someone on call.");
    await told(page);
    const held = headOf(page, ".lf-thread-news:visible");
    await expect(held).toBeVisible();
    await expect(reader.locator(".lf-msg")).toHaveCount(2);
    await held.click();
    await expect(reader.locator(".lf-msg")).toHaveCount(3);
  });

  await test.step("holds reopened, replied, new, and resolved rows behind one notice", async () => {
    const served = await serve(LONG_PAGE, { comments: 3 });
    const root = await appendComment(served, "Is the opening right?", {
      anchor: { element: "p0" },
    });
    await served.appendEvent({ kind: "resolve", author: "user", thread: root });
    await floating(page, served.url);
    await showResolved(page);

    const rows = viewOf(page, "threads").locator(".lf-fp-thread");
    const returned = rows.filter({ hasText: "Is the opening right?" });
    await expect(rows).toHaveCount(4);
    await expect(returned).toHaveAttribute("data-lf-resolved", "");
    await settled(page);
    const before = await readTops(rows);
    const notice = joinedNotice();

    const oldest = (await served.readEvents()).find((e) => e.kind === "comment")![
      "id"
    ] as string;
    await appendAgentReply(served, oldest, "The first comment still stands.");
    await appendComment(served, "Should the close name the rollout?", {
      author: "agent",
    });
    await appendAgentReply(served, root, "The opening undersells the retry.");
    await told(page);
    await expectPreviewWords(notice, "1 new thread · 1 thread reopened");
    await settled(page);
    expect(await readTops(rows)).toEqual(before);

    await notice.focus();
    await pressKeys(page, "Enter");
    await expect(notice).toHaveCount(0);
    await expect(rows.locator(".lf-fp-label")).toHaveText([
      "Is the opening right?",
      "Should the close name the rollout?",
      /Comment 0/,
      /Comment 2/,
      /Comment 1/,
    ]);
    await expect(returned).toBeFocused();
    await expect(page.locator(PREVIEW)).toHaveCount(0);
    await settled(page);
    const landed = await readTops(rows);

    await served.appendEvent({
      kind: "resolve",
      author: "agent",
      agent: "Claude",
      thread: root,
    });
    await told(page);
    await expectPreviewWords(notice, "1 thread resolved");
    await settled(page);
    expect(await readTops(rows)).toEqual(landed);
    await shiftsJudged(page);
    await expect(rows.first()).toHaveText(/Is the opening right\?/);
    await (await panelTab(page, "Threads")).click();
    await expect(notice).toHaveCount(0);
    await expect(returned).toHaveAttribute("data-lf-resolved", "");
    await expect(rows.last()).toHaveText(/Is the opening right\?/);
  });

  await test.step("resolved news unfolds folded Resolved and lands on its row", async () => {
    const served = await serve(LONG_PAGE, { comments: 2 });
    const settling = await appendComment(served, "Is the opening right?", {
      anchor: { element: "p0" },
    });
    await floating(page, served.url);
    await openThreads(page);
    const view = viewOf(page, "threads");
    const heading = view.locator(".lf-fp-settled");
    const row = view.locator(".lf-fp-thread", { hasText: "Is the opening right?" });
    await expect(row).toBeVisible();
    const notice = joinedNotice();

    await served.appendEvent({ kind: "resolve", author: "user", thread: settling });
    await told(page);
    await expectPreviewWords(notice, "1 thread resolved");
    await expect(row).toBeVisible();
    await expect(
      page.locator(".lf-fp-filters button", { hasText: "Threads" }),
    ).toHaveText("Threads 2");

    await notice.focus();
    await pressKeys(page, "Enter");
    await expect(notice).toHaveCount(0);
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await expect(heading).toHaveText(/^\s*Resolved\s*1\s*$/);
    await expect(row).toHaveAttribute("data-lf-resolved", "");
    await expect(row).toBeFocused();
  });
});

test("a thread row and its passage light each other on hover and keyboard focus", async ({
  page,
  serve,
}) => {
  const served = await serve(AGENDA_PAGE);
  await agendaThreads(served);
  await floating(page, served.url);
  const rows = await threadsRows(page);
  await expect(rows.locator(".lf-fp-label")).toHaveText([
    "Kickoff length",
    "Who signs off?",
    "Is lunch provided?",
  ]);
  const [kickoff, lunch] = [
    rows.filter({ hasText: "Kickoff length" }),
    rows.filter({ hasText: "Is lunch provided?" }),
  ];
  await expect(lunch).toBeVisible();
  await settled(page);

  await page.evaluate(() => {
    (window as Window & { focusBefore?: Element | null }).focusBefore =
      document.activeElement;
  });
  const readBoxes = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".lf-fp-thread, main p")].map((n) =>
        JSON.stringify(n.getBoundingClientRect()),
      ),
    );
  const before = await readBoxes();
  const waitLit = (want: string) =>
    page.waitForFunction(
      (w: string) =>
        [...(CSS.highlights.get("lf-mark-lit") ?? [])].map(String).join() === w,
      want,
    );

  await kickoff.hover();
  await waitLit("one more topic");
  await expect(kickoff).toHaveClass(/\blf-mark-hover\b/);

  const words = await page.evaluate(() => {
    const r = (
      [...(CSS.highlights.get("lf-mark") ?? [])].find(
        (c) => String(c) === "schedule leaves",
      ) as Range
    ).getClientRects()[0]!;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(words.x, words.y);
  await expect(lunch).toHaveClass(/\blf-mark-hover\b/);
  await expect(kickoff).not.toHaveClass(/\blf-mark-hover\b/);
  await waitLit("schedule leaves");

  const entry = await page.evaluate(() => {
    const p = document.getElementById("agenda")!.getBoundingClientRect();
    const b = [...document.querySelectorAll(".lf-margin-entry")]
      .map((n) => n.getBoundingClientRect())
      .find((r) => r.width && r.top < p.bottom && r.bottom > p.top)!;
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  await page.mouse.move(entry.x, entry.y);
  await expect(kickoff).toHaveClass(/\blf-mark-hover\b/);
  await expect(lunch).not.toHaveClass(/\blf-mark-hover\b/);
  await waitLit("one more topic");
  await expect(page.locator("#agenda")).not.toHaveAttribute("data-lf-traced", "");

  await page.mouse.move(2, 2);
  await expect(rows.and(page.locator(".lf-mark-hover"))).toHaveCount(0);
  await waitLit("");
  expect(await readBoxes()).toEqual(before);
  expect(
    await page.evaluate(
      () =>
        document.activeElement ===
        (window as Window & { focusBefore?: Element | null }).focusBefore,
    ),
  ).toBe(true);

  const marker = page.locator('[data-lf-margin-for="agenda"] .lf-margin-marker');
  await marker.focus();
  await waitLit("one more topic");
  await expect(kickoff).toHaveClass(/\blf-mark-hover\b/);
  await expect(page.locator("#agenda")).not.toHaveAttribute("data-lf-traced", "");
  await rows.nth(1).focus();
  await pressKeys(page, "ArrowDown");
  await expect(lunch).toBeFocused();
  await waitLit("schedule leaves");

  await marker.hover();
  await waitLit("one more topic");
  await pressKeys(page, "ArrowUp");
  await expect(rows.nth(1)).toBeFocused();
  await waitLit("");
  await pressKeys(page, "ArrowDown");
  await expect(lunch).toBeFocused();
  await waitLit("schedule leaves");
});

test("Threads search finds quotes, rendered messages, and summaries while preserving drafts", async ({
  page,
  serve,
}) => {
  const served = await serve(AGENDA_PAGE);
  await agendaThreads(served);
  const root = await appendComment(served, "Where should we meet?");
  const reply = await served.postReply(
    { responds: root },
    'The **room** photo.\n\n<lf-group id="crop" label="Should I reshoot it wider?">\n<h3 id="crop-h">Should I reshoot it wider?</h3>' +
      '<lf-options id="crop-pick"><lf-option id="crop-wider">Wider</lf-option><lf-option id="crop-same">As it is</lf-option></lf-options></lf-group>',
  );
  await summarizeThread(served, root, reply.id, "A **wider** view would help.");
  await floating(page, served.url);

  await writeField(field(page), "Keep my page comment");
  const editor = (await field(page).elementHandle())!;
  try {
    const rows = await threadsRows(page);
    await expect(rows).toHaveCount(4);
    const find = page.getByRole("button", { name: "Find a thread or message" });
    await settled(page);
    const stood = await boxOf(find);
    await find.click();
    await expect(page.locator(".lf-fp-mode")).toHaveText("Search threads");
    await expect(page.locator(".lf-fp-controls .lf-fp-close")).toBeHidden();
    await settled(page);
    expect(await boxOf(find)).toEqual(stood);
    await expect(field(page)).toBeHidden();

    const search = page.locator("input.lf-fp-search");
    await search.fill("schedule leaves");
    await expect(rows.locator(".lf-fp-label")).toHaveText(["Is lunch provided?"]);
    for (const words of ["room photo", "reshoot", "wider view"]) {
      await search.fill(words);
      await expect(rows.locator(".lf-fp-label")).toHaveText(["Where should we meet?"]);
    }
    await pressKeys(page, "Escape");
    await expect(search).toHaveValue("");
    await expect(rows).toHaveCount(4);
    await pressKeys(page, "Escape");
    await expect(search).toBeHidden();
    await expect(viewOf(page, "threads")).toBeFocused();
    await expectValue(page, "Keep my page comment");
    expect(await field(page).evaluate((el, orig) => el === orig, editor)).toBe(true);
    await pressKeys(page, "Escape");
    await expect(viewOf(page, "threads")).toHaveCount(0);

    await openThreads(page);
    await find.click();
    await search.fill("wider view");
    await rows.click();
    const view = viewOf(page, "thread");
    await expect(view.locator(".lf-summary-text")).toHaveText(
      "A wider view would help.",
    );
    await expect(view.locator("#crop h3")).toHaveText("Should I reshoot it wider?");
  } finally {
    await editor.dispose();
  }
});

test("keys in Threads page, search, wrap, and escape cleanly back to Threads", async ({
  page,
  serve,
}) => {
  const served = await serve(AGENDA_PAGE);
  await agendaThreads(served);
  for (let n = 0; n < 12; n += 1)
    await appendComment(served, `Question ${n} about the room`);
  await floating(page, served.url);
  await resized(page, 1440, 500);
  await pressKeys(page, "g", "Shift+T");
  const view = viewOf(page, "threads");
  const rows = view.locator(".lf-fp-thread");
  await expect(rows.first()).toBeFocused();
  expect(await view.evaluate((b) => b.scrollHeight > b.clientHeight)).toBe(true);

  const docScroll = () => page.evaluate(() => document.scrollingElement!.scrollTop);
  const before = await docScroll();
  const viewHandle = (await view.elementHandle())!;
  try {
    await pressKeys(page, "d");
    await page.waitForFunction((b) => b.scrollTop > 0, viewHandle);
    await pressKeys(page, "u");
    await page.waitForFunction((b) => b.scrollTop === 0, viewHandle);
  } finally {
    await viewHandle.dispose();
  }
  expect(await docScroll()).toBe(before);

  const search = page.getByRole("combobox", { name: "Search threads" });
  await pressKeys(page, "/");
  await expect(search).toBeFocused();
  await expect(page.locator(".lf-page-search")).toBeHidden();
  await page.keyboard.type("about the room");
  await expect(rows).toHaveCount(12);
  await expect(search).toBeFocused();
  await expectSelected(rows.first());
  await pressKeys(page, "ArrowDown");
  await expect(search).toBeFocused();
  await expectSelected(rows.nth(1));
  await pressKeys(page, "ArrowUp");
  await expectSelected(rows.first());
  await pressKeys(page, "ArrowUp");
  await expect(search).toBeFocused();
  await expectSelected(rows.last());
  await expect(rows.last()).toBeInViewport();
  await pressKeys(page, "ArrowDown");
  await expectSelected(rows.first());

  await pressKeys(page, "ArrowDown");
  await expectSelected(rows.nth(1));
  await search.evaluate((input) => {
    const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
    (input as HTMLInputElement & { lfValueWrites?: string[] }).lfValueWrites = [];
    Object.defineProperty(input, "value", {
      configurable: true,
      get() {
        return own.get!.call(this);
      },
      set(v: string) {
        (this as HTMLInputElement & { lfValueWrites: string[] }).lfValueWrites.push(v);
        own.set!.call(this, v);
      },
    });
  });
  await page.keyboard.type("s");
  await expect(search).toHaveValue("about the rooms");
  await expect(rows).toHaveCount(0);
  await pressKeys(page, "Backspace");
  await expect(rows).toHaveCount(12);
  await expectSelected(rows.first());
  expect(
    await search.evaluate(
      (f) => (f as HTMLInputElement & { lfValueWrites?: string[] }).lfValueWrites,
    ),
  ).toEqual([]);

  await pressKeys(page, "Escape");
  await expect(search).toHaveValue("");
  await expect(rows).toHaveCount(15);
  await expect(view.locator("[aria-selected='true']")).toHaveCount(0);
  await expect(view.locator(".lf-fp-thread:not([tabindex='-1'])")).toHaveCount(0);
  await pressKeys(page, "Escape");
  await expect(search).toBeHidden();
  await expect(view).toBeFocused();
  await expect(view.locator(".lf-fp-thread[tabindex='0']")).toHaveCount(1);

  await pressKeys(page, "/");
  await expect(search).toBeFocused();
  await page.keyboard.type("schedule leaves");
  await expect(rows.locator(".lf-fp-label")).toHaveText(["Is lunch provided?"]);
  await expectSelected(rows.first());
  await pressKeys(page, "Enter");
  await expect(page.locator(".lf-margin-preview")).toContainText("Is lunch provided?");
});

test("a thread picked from Threads over its card closes the list and leaves the row", async ({
  page,
  serve,
}) => {
  const rowText =
    "Some words of the row run on so that it fills the page and wraps, as prose does. ";
  const served = await serve(
    leafPage(
      "Wide rows",
      "<style>main{max-width:none;width:1300px}main p{max-width:none}</style>" +
        Array.from(
          { length: 60 },
          (_, n) => `<p id=row${n}>${rowText.repeat(3)}</p>`,
        ).join(""),
    ),
    { comments: 12 },
  );
  const thread = await appendComment(
    served,
    "Should every row run this wide? ".repeat(40),
    {
      anchor: { element: "row9", quote: "as prose does. Some words of the row run" },
    },
  );
  await floating(page, served.url);
  await resized(page, 1512, 860);
  await page
    .locator("#row9")
    .evaluate((r) =>
      scrollBy({ top: r.getBoundingClientRect().top - 600, behavior: "instant" }),
    );
  await scrollSettled(page);
  await openThreads(page);
  const view = viewOf(page, "threads");
  const listed = await boxOf(view);
  await view.locator(`.lf-fp-thread[data-lf-key="${thread}"]`).click();
  const reply = page.locator(".lf-margin-preview leaf-text");
  await expect(reply).toBeFocused();
  await expect(view).toHaveCount(0);
  const box = await boxOf(reply);
  expect(box.y).toBeGreaterThan(listed.y);
  expect(box.y).toBeLessThan(listed.y + listed.height);
  expect(box.x).toBeLessThan(listed.x + listed.width);
  expect(listed.x).toBeLessThan(box.x + box.width);
  await expectRest(page, "row");
});

test("Back restores list scroll and never passes a triple-click to the page", async ({
  page,
  serve,
}) => {
  await test.step("Back returns Threads and Questions scrolled to the row that opened the thread", async () => {
    const served = await serve(LONG_PAGE, { comments: 14 });
    for (let n = 0; n < 16; n += 1) {
      await appendComment(served, `Which build ships on day ${n}?`, {
        author: "agent",
        question: true,
      });
    }
    await floating(page, served.url);
    await resized(page, 1200, 560);
    const back = headOf(page, ".lf-fp-back");
    const centerScroll = (loc: ReturnType<typeof page.locator>) =>
      loc.evaluate((at) => {
        const view = at.closest(".lf-fp-view")!;
        const [box, room] = [at.getBoundingClientRect(), view.getBoundingClientRect()];
        view.scrollBy({
          top: box.top + box.height / 2 - (room.top + room.height / 2),
          behavior: "instant",
        });
        return view.scrollTop;
      });

    await openThreads(page);
    const threads = viewOf(page, "threads");
    const key = (await threads
      .locator(".lf-fp-thread")
      .nth(12)
      .getAttribute("data-lf-key"))!;
    const row = threads.locator(`.lf-fp-thread[data-lf-key="${key}"]`);
    const read = await centerScroll(row);
    expect(read).toBeGreaterThan(0);
    await settled(page);
    await row.click();
    await expect(viewOf(page, "thread")).toBeVisible();
    await back.click();
    await expect(row).toBeFocused();
    await expect(threads).toHaveJSProperty("scrollTop", read);

    await row.click();
    await writeField(field(page), "Still open.");
    await sending(page, "the reply", () => pressKeys(page, "ControlOrMeta+Enter"));
    await back.click();
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport({ ratio: 1 });

    await (await panelTab(page, "Questions")).click();
    const questions = viewOf(page, "work-list");
    const card = questions.locator(".lf-fp-work-item").nth(4);
    await openLine(card);
    const reply = card.locator(".lf-fp-reply");
    const qRead = await centerScroll(reply);
    expect(qRead).toBeGreaterThan(0);
    await settled(page);
    await reply.click();
    await expect(viewOf(page, "thread")).toBeVisible();
    await back.click();
    await expect(card.locator(".lf-fp-work-line")).toBeFocused();
    await expect(questions).toHaveJSProperty("scrollTop", qRead);
  });

  await test.step("Back does not pass a triple-click to the newly exposed page", async () => {
    const words = "The review asks whether the second option is the right one. ";
    const served = await serve(
      leafPage("review", `<p id="copy">${words.repeat(150)}</p>`),
    );
    await appendComment(served, words.repeat(25), { author: "agent" });
    await floating(page, served.url);
    await resized(page, 1200, 900);
    await openThreads(page);
    const row = page.locator(".lf-fp-thread");
    await row.click();
    await expect(viewOf(page, "thread")).toBeVisible();
    await settled(page);

    const box = await boxOf(headOf(page, ".lf-fp-back"));
    const [px, py] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.click(px, py);
    await expect(viewOf(page, "threads")).toBeVisible();
    await settled(page);
    expect(
      await page.evaluate(
        ([x, y]: readonly [number, number]) => document.elementFromPoint(x, y)?.id,
        [px, py] as const,
      ),
    ).toBe("copy");
    for (const clickCount of [2, 3]) {
      await page.mouse.down({ clickCount });
      await page.mouse.up({ clickCount });
    }
    expect(await selectionText(page)).toBe("");
    await expect(row).toBeFocused();

    await page.mouse.click(px, py, { clickCount: 3 });
    expect((await selectionText(page)).startsWith(words)).toBe(true);
    await expect(row).toBeHidden();
  });
});

test("each view list is one tab stop walked by arrows even after wheeling off-screen", async ({
  page,
  serve,
}) => {
  await test.step("Questions and Threads roving tabindex, arrows, Home, and End", async () => {
    const served = await serve(QUESTION_PAGE);
    for (const text of ["Is the window long enough?", "Who watches the weekend?"])
      await appendComment(served, text);
    await floating(page, served.url);
    await expect(leafBtn(page)).toHaveAttribute(
      "aria-label",
      /^Threads · 2 questions · /,
    );

    await pressKeys(page, "g", "Shift+Q");
    const questions = viewOf(page, "work-list");
    await expect(
      page.getByRole("button", { name: "Questions 2", exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("button", { name: "Threads 2", exact: true })
        .locator(".lf-fp-count"),
    ).toHaveText("2");
    const cards = questions.locator(".lf-fp-work-line");
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toBeFocused();
    await pressKeys(page, "ArrowDown");
    await expect(cards.nth(1)).toBeFocused();
    await expect(cards.first()).toHaveAttribute("tabindex", "-1");
    await pressKeys(page, "Escape");
    await expect(page.locator(".lf-fp-view")).toHaveCount(0);

    await leafBtn(page).click();
    const view = viewOf(page, "threads");
    await expect(view).toBeFocused();
    const rows = view.locator(".lf-fp-thread");
    await expect(rows).toHaveCount(2);
    await expect(view.locator(".lf-fp-value", { hasText: "Open" })).toHaveCount(0);
    await pressKeys(page, "ArrowDown");
    await expect(rows.first()).toBeFocused();
    await pressKeys(page, "End");
    await expect(rows.last()).toBeFocused();
    await pressKeys(page, "Home");
    await expect(rows.first()).toBeFocused();
    await pressKeys(page, "ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
    await expect(view.locator("[tabindex='0']")).toHaveCount(1);
    await expect(rows.nth(1)).toHaveAttribute("tabindex", "0");

    // The list opened again keeps the stop; turning to another tab, or a search of the
    // list, starts it over at the row the list opens at.
    await pressKeys(page, "Escape");
    await leafBtn(page).click();
    await expect(view).toBeFocused();
    await pressKeys(page, "Tab");
    await expect(rows.nth(1)).toBeFocused();
    await page.getByRole("button", { name: "Questions 2", exact: true }).click();
    await expect(cards.first()).toHaveAttribute("tabindex", "0");
    await expect(questions.locator("[tabindex='0']")).toHaveCount(1);
    await page.getByRole("button", { name: "Threads 2", exact: true }).click();
    await expect(rows.first()).toHaveAttribute("tabindex", "0");
    await rows.nth(1).focus();
    await pressKeys(page, "/", "Escape");
    await expect(view).toBeFocused();
    await expect(view.locator("[tabindex='0']")).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute("tabindex", "0");
  });

  await test.step("wheeling focused row out of Threads keeps ArrowDown advancing from it", async () => {
    await floating(page, (await serve(LONG_PAGE, { comments: 30 })).url);
    await fromBody(page, "g", "Shift+T");
    const rows = viewOf(page, "threads").locator(".lf-fp-thread");
    await expect(rows.first()).toBeFocused();
    await panelSettled(page, true, "threads");
    const box = await boxOf(rows.nth(3));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 3000);
    await scrollSettled(page);
    await expect(rows.first()).not.toBeInViewport();
    await pressKeys(page, "ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
    await expect(rows.nth(1)).toBeInViewport();
  });
});

for (const focuses of [true, false])
  test(`ArrowDown from a pressed tab ${focuses ? "with" : "without"} focus enters its list and leaves the page where it is`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    for (const text of ["Which build should ship?", "Which day suits the launch?"])
      await appendComment(served, text, { author: "agent", question: true });
    await floating(page, served.url);
    // Safari, and Firefox on a Mac, take focus from where it was and give a pressed button
    // none. Playwright's builds focus the button.
    if (!focuses)
      await page.evaluate(() =>
        addEventListener("mousedown", (press) => {
          press.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
        }),
      );
    await leafBtn(page).click();
    const search = page.locator(".lf-fp-search");

    await (await panelTab(page, "Menu")).click();
    await pressKeys(page, "ArrowDown");
    const items = viewOf(page, "menu").locator(".lf-fp-item:not(:disabled)");
    await expect(search).toBeFocused();
    await expectSelected(items.first());
    await pressKeys(page, "ArrowDown");
    await expectSelected(items.nth(1));

    for (const [tab, route, row] of [
      ["Questions", "work-list", ".lf-fp-work-line"],
      ["Threads", "threads", ".lf-fp-thread"],
    ] as const) {
      await (await panelTab(page, tab)).click();
      const rows = viewOf(page, route).locator(row);
      await expect(rows).toHaveCount(2);
      await pressKeys(page, "ArrowDown");
      await expect(rows.first()).toBeFocused();
    }

    await pressKeys(page, "/");
    await (await panelTab(page, "Threads")).click();
    await pressKeys(page, "ArrowDown");
    await expect(search).toBeFocused();
    await expectSelected(viewOf(page, "threads").locator(".lf-fp-thread").first());

    // Tasks holds nothing to enter, and the page still stays.
    await (await panelTab(page, "Tasks")).click();
    await pressKeys(page, "ArrowDown", "End");
    await scrollSettled(page);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });
