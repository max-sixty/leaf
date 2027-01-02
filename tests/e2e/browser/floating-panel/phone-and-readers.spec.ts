/** Phone/touch floating-panel layouts and selection unfolding, plus package
 *  `PrimaryThreadView` and `ThreadPart` integration. */
import path from "node:path";
import type { Browser, Locator, Page } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  boxOf,
  openThreads,
  pressKeys,
  selectionField,
  selectionText,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  expectNear,
  openPage,
  panelMenu,
  panelVersions,
  panelSettled,
  panelTab,
  panelTabButton,
  panelView,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import { widgetFiles } from "../../harness/widget-fixture.ts";
import { pendingText } from "../drafts/helpers.ts";
import {
  expectRest,
  field,
  floating,
  fromBody,
  headOf,
  inField,
  leafBtn,
  openTouchPage,
  PAGE_ANNOTATED,
  panel,
  settled,
  viewOf,
  waitTwoFrames,
} from "./helpers.ts";
import { pressSampleControl } from "../sample-reading-helpers.ts";

const readerFiles = (tag: string, fixture: string): Record<string, string> =>
  widgetFiles(
    tag,
    {
      description: `Test primary conversation reader <${tag}>.`,
      attributes: { properties: {}, required: ["id"] },
      content: "empty",
      example: `<${tag} id="reader"></${tag}>`,
    },
    fixture,
  );

const openPhone = (browser: Browser, url: string) =>
  openTouchPage(browser, url, { isMobile: true });
const phoneMenu = (page: Page) => panelMenu(page, { touch: true });
const FOLD_ROW = '[data-lf-row="command:panel.floating.fold"]';

const selectOnTap = (loc: Locator) =>
  loc.evaluate((el) => {
    const targets = el.matches("main") ? [...el.querySelectorAll("p")] : [el];
    targets.forEach((n) =>
      n.addEventListener("click", () => getSelection()!.selectAllChildren(n)),
    );
  });

test("on a phone, thread head held news, long task statuses, and presses keep controls in bounds", async ({
  browser,
  serve,
}) => {
  await test.step("held news gives way before Close without overflowing head", async () => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(
      served,
      "Which jobs should start first once the export and the reconciler have landed?",
      { anchor: { element: "p0" }, author: "agent" },
    );
    const page = await openTouchPage(browser, served.url, { width: 300, height: 700 });
    await openThreads(page);
    await page
      .locator(".lf-fp-thread", { hasText: "Which jobs should start first" })
      .click();
    await expect(viewOf(page, "thread").locator(".lf-msg")).toHaveCount(1);
    await expect(headOf(page, ".lf-fp-work-page")).toBeVisible();
    await field(page).tap();
    await writeField(field(page), "I think the export");
    await appendAgentReply(served, root, "The export first.");
    await appendAgentReply(served, root, "Then the reconciler.");
    await told(page);
    const notice = headOf(page, ".lf-thread-news");
    await expect(notice).toBeVisible();
    await settled(page);
    expect(
      await page.locator(".lf-fp-head").evaluate((h) => h.scrollWidth <= h.clientWidth),
    ).toBe(true);
    const [card, close] = [
      await boxOf(page.locator(".lf-fp-card")),
      await boxOf(headOf(page, ".lf-fp-close")),
    ];
    expect(close.x + close.width).toBeLessThanOrEqual(card.x + card.width);
    await expect(notice).toHaveText("2 new");
    expect(
      await notice.evaluate(
        (n) => n.firstElementChild!.scrollWidth <= n.firstElementChild!.clientWidth + 1,
      ),
    ).toBe(true);
  });

  await test.step("words written after a tap wait for the frame that shows the field", async () => {
    const served = await serve(LONG_PAGE);
    await appendComment(served, "Which job first?", {
      anchor: { element: "p0" },
      author: "agent",
    });
    const context = await browser.newContext({
      viewport: { width: 300, height: 700 },
      hasTouch: true,
    });
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
    });
    try {
      const page = await openPage(await context.newPage(), served.url);
      await openThreads(page);
      await page.locator(".lf-fp-thread", { hasText: "Which job first?" }).click();
      await expect(field(page)).toBeVisible();
      await rendered(page);
      await page.evaluate(() => {
        const win = window as unknown as {
          lfWatchPlatform: {
            frame: (cb: FrameRequestCallback) => number;
          };
        };
        const native = window.requestAnimationFrame.bind(window);
        const { frame } = win.lfWatchPlatform;
        const late: Array<
          [(cb: FrameRequestCallback) => number, FrameRequestCallback]
        > = [];
        window.requestAnimationFrame = (callback) => late.push([native, callback]);
        win.lfWatchPlatform.frame = (callback) => late.push([frame, callback]);
        setTimeout(() => {
          window.requestAnimationFrame = native;
          win.lfWatchPlatform.frame = frame;
          for (const [next, callback] of late) next(callback);
        }, 1000);
      });
      await field(page).tap();
      await writeField(field(page), "I think the export");
      await rendered(page);
      await expect(field(page)).toHaveJSProperty("value", "I think the export");
    } finally {
      await context.close();
    }
  });

  await test.step("a long on-hold reason leaves each thread its name on a phone", async () => {
    const served = await serve(LONG_PAGE);
    await appendComment(served, "Is the window long enough for the export?");
    const answered = await appendComment(
      served,
      "Which of the two exports do we keep?",
    );
    await appendAgentReply(served, answered, "The nightly one.", {
      responds: answered,
    });
    const held = await appendComment(
      served,
      "Delete the branch a week after the merge",
      {
        author: "agent",
      },
    );
    const task = await served.appendEvent({
      kind: "task",
      author: "agent",
      agent: "Claude",
      subject: { kind: "thread", id: held },
      title: "Delete the branch",
    });
    await served.appendEvent({
      kind: "task_status",
      author: "agent",
      agent: "Claude",
      item: task.id,
      state: "on_hold",
      detail: "the merge, then a week with nothing branched from it",
    });
    const page = await openTouchPage(browser, served.url);
    await openThreads(page);
    const rows = viewOf(page, "threads").locator(".lf-fp-thread");
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: "Waiting on the merge" })).toHaveCount(1);
    await settled(page);
    const answeredRow = rows.filter({ hasText: "Which of the two" });
    expect(
      await answeredRow
        .locator(".lf-row-main")
        .evaluate((name) => name.scrollWidth <= name.clientWidth),
    ).toBe(true);
    const withStatus = rows.filter({ has: page.locator(".lf-row-end") });
    await expect(withStatus).toHaveCount(2);
    const boxes = await withStatus.evaluateAll((list) =>
      list.map((row) => {
        const [name, end] = [
          row.querySelector(".lf-row-main")!.getBoundingClientRect(),
          row.querySelector(".lf-row-end")!.getBoundingClientRect(),
        ];
        return { name: name.width, clear: end.left - name.right };
      }),
    );
    expect(boxes.every((b) => b.name > 130 && b.clear >= 0)).toBe(true);
  });
});

test("on a phone a row centers its words in its height, rows stand midway between their bands, and a folded band ends at the panel's edge", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 2 });
  const closed = await appendComment(served, "Is the window long enough?");
  await served.appendEvent({ kind: "resolve", author: "user", thread: closed });
  const page = await openTouchPage(browser, served.url);
  // How far each one-line row's name stands from the middle of its row.
  const offCenter = (rows: Locator) =>
    rows.evaluateAll((list) =>
      list.map((row) => {
        const [box, name] = [row, row.querySelector(".lf-row-main")!].map((part) =>
          part.getBoundingClientRect(),
        );
        return Math.abs((name!.top + name!.bottom - box!.top - box!.bottom) / 2);
      }),
    );

  await openThreads(page);
  const threads = viewOf(page, "threads");
  await expect(threads.locator(".lf-fp-thread")).toHaveCount(2);
  const resolved = threads.locator(".lf-fp-settled");
  await expect(resolved).toHaveAttribute("aria-expanded", "false");
  await settled(page);
  for (const off of await offCenter(threads.locator(".lf-fp-thread")))
    expect(off).toBeLessThan(1);
  const [view, band] = [await boxOf(threads), await boxOf(resolved)];
  expectNear(band.y + band.height, view.y + view.height, 0.5);
  // The rows stand as far from the band over them as from the one under them.
  const open = await boxOf(threads.locator(".lf-rows-head").first());
  const first = await boxOf(threads.locator(".lf-fp-thread").first());
  const last = await boxOf(threads.locator(".lf-fp-thread").last());
  expectNear(first.y - (open.y + open.height), band.y - (last.y + last.height), 0.5);

  const about = (await phoneMenu(page)).locator('.lf-fp-item[data-lf-row="about"]');
  await expect(about).toBeVisible();
  await settled(page);
  for (const off of await offCenter(about)) expect(off).toBeLessThan(1);
});

for (const width of [260, 402] as const) {
  test(`on a phone a thread head keeps presses aligned beside Next unread (width=${width})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(
      served,
      "Which jobs should start first once the export has landed?",
      { anchor: { element: "p0" }, author: "agent" },
    );
    await served.appendEvent({
      kind: "thread_title",
      author: "agent",
      agent: "Claude",
      thread: root,
      title: "Reasons for adding and reverting",
    });
    await appendAgentReply(
      served,
      root,
      `The export first. ${"The reports read it. ".repeat(120)}`,
    );
    const page = await openTouchPage(browser, served.url, { width, height: 700 });
    await openThreads(page);
    await page
      .locator(".lf-fp-thread", { hasText: "Reasons for adding and reverting" })
      .click();
    const unread = headOf(page, ".lf-next-unread");
    await expect(unread).toBeVisible();
    await expect(headOf(page, ".lf-fp-work-page")).toBeVisible();
    await settled(page);

    const head = page.locator(".lf-fp-head");
    expect(
      await head.evaluate((h) =>
        [...h.querySelectorAll("*")]
          .filter(
            (n) => n.getBoundingClientRect().right > h.getBoundingClientRect().right,
          )
          .map((n) => n.getAttribute("class") ?? n.tagName),
      ),
    ).toEqual([]);

    const card = await boxOf(page.locator(".lf-fp-card"));
    const sels = [
      ".lf-fp-back",
      ".lf-next-unread",
      ".lf-fp-work-page",
      ".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)",
      ".lf-fp-close",
    ] as const;
    const [back, ...presses] = await Promise.all(
      sels.map((s) => boxOf(page.locator(`.lf-fp-head ${s}`))),
    );
    for (const box of [back!, ...presses]) {
      expect(box.x).toBeGreaterThanOrEqual(card.x);
      expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
    }
    const middles = presses.map((b) => b.y + b.height / 2);
    expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(1);
    expect(presses.map((b) => b.x)).toEqual(
      [...presses.map((b) => b.x)].sort((a, b) => a - b),
    );
    const [stage, headBox] = [
      await boxOf(page.locator(".lf-fp-stage")),
      await boxOf(head),
    ];
    expect(stage.y).toBeGreaterThanOrEqual(headBox.y + headBox.height - 0.5);
    expect(stage.y).toBeGreaterThanOrEqual(
      presses.at(-1)!.y + presses.at(-1)!.height - 0.5,
    );
    expect(
      await page.evaluate(() => {
        const close = document.querySelector(".lf-fp-head .lf-fp-close")!;
        const r = close.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return hit !== null && close.contains(hit);
      }),
    ).toBe(true);
    for (const icon of [back!, ...presses.slice(1)]) expectNear(icon.width, 34, 0.5);

    if (width === 260) {
      expect(presses[0]!.y).toBeGreaterThanOrEqual(back!.y + back!.height - 1);
      return;
    }
    expectNear(middles[0]!, back!.y + back!.height / 2, 1);

    const title = headOf(page, ".lf-fp-title");
    const beforeW = await title.evaluate((el) => el.clientWidth);
    const view = viewOf(page, "thread");
    await sending(page, "the reply read", async () => {
      while (
        !(await view.evaluate(
          (v) => v.scrollTop + v.clientHeight >= v.scrollHeight - 1,
        ))
      ) {
        await view.evaluate((v) => {
          v.scrollTop += 160;
        });
        await waitTwoFrames(page);
      }
    });
    await expect(unread).toBeHidden();
    await settled(page);
    expect(await unread.evaluate((el) => getComputedStyle(el).display)).toBe("none");
    const [afterW, afterClipped] = await title.evaluate(
      (el) => [el.clientWidth, el.scrollWidth > el.clientWidth] as const,
    );
    expect(afterW).toBeGreaterThanOrEqual(180);
    expect(afterW).toBeGreaterThan(beforeW);
    expect(afterW - beforeW >= 100 || !afterClipped).toBe(true);

    const beforeBoxes = [back!, ...presses];
    for (let i = 0; i < sels.length; i += 1) {
      if (sels[i] === ".lf-next-unread") continue;
      const afterBox = await boxOf(page.locator(`.lf-fp-head ${sels[i]}`));
      expectNear(afterBox.x, beforeBoxes[i]!.x, 0.5);
      expectNear(afterBox.y, beforeBoxes[i]!.y, 0.5);
    }
  });
}

test("on a phone turning the tabbed view tabs moves nothing and reveals clipped tabs", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await appendComment(served, "Is the window long enough?");
  const page = await openPhone(browser, served.url);
  await leafBtn(page).tap();
  const strip = page.locator(".lf-fp-controls .lf-fp-filters");
  const close = page.locator(".lf-fp-controls .lf-fp-close");
  const readTabs = () =>
    strip.evaluate((s) =>
      [...s.querySelectorAll("button")].map((el) => {
        const r = el.getBoundingClientRect();
        return [Math.round((r.x + s.scrollLeft) * 10) / 10, r.y, r.width];
      }),
    );
  const fitsIn = (
    inner: { x: number; width: number },
    outer: { x: number; width: number },
  ) => {
    expect(inner.x).toBeGreaterThanOrEqual(outer.x);
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
  };

  for (const width of [420, 360] as const) {
    await test.step(`width=${width}`, async () => {
      await resized(page, width, 844);
      let stood: number[][] | null = null;
      let closed: Awaited<ReturnType<typeof boxOf>> | null = null;
      for (const [tab, view] of [
        ["Menu", "menu"],
        ["Questions", "work-list"],
        ["Tasks", "work-list"],
        ["Threads", "threads"],
        ["Menu", "menu"],
      ] as const) {
        await panelTabButton(page, tab).tap();
        await panelSettled(page, true, view);
        await page.waitForFunction(
          () => !document.querySelector(".lf-fp-controls :active"),
        );
        expect(await strip.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
          width === 420,
        );
        const insets = await strip.evaluate((s) =>
          [...s.querySelectorAll(".lf-fp-tab")].map((b) => {
            const [br, wr] = [
              b.getBoundingClientRect(),
              b.querySelector(".lf-fp-tab-words")!.getBoundingClientRect(),
            ];
            return Math.abs(wr.left - br.left - (br.right - wr.right));
          }),
        );
        expect(insets.every((d) => d <= 0.5)).toBe(true);
        const now = await readTabs();
        if (stood) expect(now).toEqual(stood);
        stood = now;
        const box = await boxOf(close);
        expectNear(box.width, 34, 0.5);
        if (closed) expect(box).toEqual(closed);
        closed = box;
        const [line, activeBox] = [
          await boxOf(strip),
          await boxOf(panelTabButton(page, tab)),
        ];
        const midY = box.y + box.height / 2;
        expect(midY).toBeGreaterThanOrEqual(line.y);
        expect(midY).toBeLessThanOrEqual(line.y + line.height);
        fitsIn(activeBox, line);
      }

      if (width === 360) {
        await expect(strip).toHaveAttribute("data-lf-more-after", "");
        await (await panelTab(page, "Menu")).focus();
        await pressKeys(page, "ArrowRight");
        await panelSettled(page, true, "work-list");
        await pressKeys(page, "ArrowRight", "ArrowRight");
        await panelSettled(page, true, "threads");
        expect(await strip.evaluate((el) => el.scrollLeft > 0)).toBe(true);
        const line = await boxOf(strip);
        fitsIn(await boxOf(panelTabButton(page, "Threads")), line);
        await expect(strip).not.toHaveAttribute("data-lf-more-after", "");
        await pressKeys(page, "ArrowLeft", "ArrowLeft", "ArrowLeft");
        await panelSettled(page, true, "menu");
        expect(await strip.evaluate((el) => el.scrollLeft)).toBe(0);

        const [threadsBefore, auxBefore] = [
          await boxOf(panelTabButton(page, "Threads")),
          await boxOf(page.locator(".lf-fp-controls .lf-fp-aux")),
        ];
        expect(threadsBefore.x + threadsBefore.width).toBeGreaterThan(
          line.x + line.width,
        );
        const tapX = Math.min(threadsBefore.x + 8, auxBefore.x - 8);
        expect(tapX).toBeGreaterThanOrEqual(threadsBefore.x);
        expect(tapX).toBeLessThan(auxBefore.x);
        await page.touchscreen.tap(tapX, threadsBefore.y + threadsBefore.height / 2);
        await panelSettled(page, true, "threads");
        expect(await strip.evaluate((el) => el.scrollLeft > 0)).toBe(true);
        fitsIn(await boxOf(panelTabButton(page, "Threads")), line);
      }
    });
  }
});

test("touch menu hides key badges, keeps Show annotations and Comment tappable, lists Navigate routes, and wraps version notes", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 1 });
  const note =
    "Moved the rollout decision into its own section and reordered shutdown so cleanup runs after the supervisor collects output";
  await served.publish(2, LONG_PAGE.replace("Paragraph 0.", "Paragraph zero."), note);
  const page = await openPhone(browser, served.url);
  await test.step("Hide/Show annotations without key badge", async () => {
    await leafBtn(page).tap();
    await (await panelTab(page, "Menu")).tap();
    await page.locator(".lf-fp-item", { hasText: "Hide annotations" }).tap();
    const hidden = page.locator(".lf-chrome[data-lf-annotations-hidden]");
    await expect(hidden).toHaveCount(1);
    await expect(
      page.locator(".lf-fp-item", { hasText: "Show annotations" }),
    ).toBeVisible();
    await leafBtn(page).tap();
    const endPress = inField(page, ".lf-compose-press");
    await expect(endPress.locator(".lf-compose-press-word")).toHaveText(
      "Show annotations",
    );
    await expect(endPress.locator("kbd")).toHaveCount(0);
    await endPress.tap();
    await expect(hidden).toHaveCount(0);
  });

  await test.step("the menu lists Search page on phone and wide touch", async () => {
    const listed = (await phoneMenu(page)).locator(".lf-fp-item .lf-fp-label");
    await expect(listed.filter({ hasText: "Search page" })).toHaveCount(1);
    const wide = await openTouchPage(browser, served.url, { width: 1280, height: 800 });
    expect(await wide.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(
      true,
    );
    const wideListed = (await panelMenu(wide, { touch: true })).locator(
      ".lf-fp-item .lf-fp-label",
    );
    await expect(wideListed.filter({ hasText: "Search page" })).toHaveCount(1);
  });

  await test.step("Versions wraps long version notes whole under touch", async () => {
    const words = (await panelVersions(page, { touch: true })).locator(".lf-fp-note", {
      hasText: "supervisor",
    });
    await expect(words).toHaveText(note);
    expect(
      await words.evaluate((n) => {
        const row = n.closest(".lf-fp-label")!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(n);
        return [...range.getClientRects()].every(
          (l) => l.right <= row.right + 0.5 && l.bottom <= row.bottom + 0.5,
        );
      }),
    ).toBe(true);
  });

  await test.step("Menu Comment on the page taps into field without key badge", async () => {
    const row = (await phoneMenu(page)).locator(
      '.lf-fp-item[data-lf-row="command:comment.page"]',
    );
    await expect(row).toHaveText("Comment");
    await expect(row).toHaveAccessibleName("Comment");
    await expect(row.locator("kbd.lf-key-badge")).toHaveCount(0);
    await row.tap();
    await panelSettled(page, false);
    await expect(field(page)).toBeFocused();
  });
});

test("a comment on the page over selected words leaves a folded panel folded", async ({
  browser,
  serve,
}) => {
  const html = leafPage(
    "ferry",
    '<h1 id="title">Harbour notes</h1><p id="passage">The ferry leaves at noon.</p>',
    { layout: null },
  );
  const page = await openPhone(browser, (await serve(html)).url);
  await selectOnTap(page.locator("#passage"));
  await expectRest(page, "mark");
  await page.locator("#passage").tap();
  await expectRest(page, "row");
  await (
    await phoneMenu(page)
  )
    .locator('.lf-fp-item[data-lf-row="command:comment.page"]')
    .tap();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("Say which pier");
  await page.locator("#title").tap();
  await expectRest(page, "mark");
});

test("touch selection unfolds folded panel unless over selected words or holding a draft", async ({
  browser,
  serve,
}) => {
  await test.step("selecting words unfolds, manual fold stays folded until new selection, tapping opens comment box", async () => {
    const html = leafPage(
      "ferry",
      '<h1 id="title">Harbour notes</h1><p id="passage">The ferry leaves at noon.</p><p id="other">The tide turns at four.</p>',
      { layout: null },
    );
    const served = await serve(html);
    const page = await openPhone(browser, served.url);
    await selectOnTap(page.locator("main"));
    const select = async (selector: string, words: string) => {
      await page.locator(selector).tap();
      await expectRest(page, "row");
      await expect(selectionField(page)).toHaveAttribute(
        "placeholder",
        `Comment on “${words}”`,
      );
      expect(await selectionText(page)).toBe(words);
    };

    await expectRest(page, "mark");
    await select("#passage", "The ferry leaves at noon.");
    await page.locator("#title").tap();
    await expectRest(page, "mark");

    await select("#passage", "The ferry leaves at noon.");
    await (await phoneMenu(page)).locator(FOLD_ROW).tap();
    await expectRest(page, "mark");
    await rendered(page);
    await expectRest(page, "mark");
    expect(await selectionText(page)).toBe("The ferry leaves at noon.");

    await page.locator("#title").tap();
    await select("#passage", "The ferry leaves at noon.");
    await select("#other", "The tide turns at four.");
    await selectionField(page).tap();
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await expectRest(page, "mark");
    expect(await pendingText(page)).toBe("The tide turns at four.");
  });

  await test.step("words at window foot leave panel folded; Leaf icon offers them without losing selection", async () => {
    const lines = Array.from(
      { length: 60 },
      (_, i) => `<p id="line-${i}">Harbour note ${i}.</p>`,
    ).join("");
    const served = await serve(leafPage("harbour", lines, { layout: null }));
    const page = await openPhone(browser, served.url);
    await expectRest(page, "mark");
    const words = page.locator("#line-30");
    await selectOnTap(words);
    const targetTop = (await boxOf(panel(page))).y - (await boxOf(words)).height - 8;
    await page.evaluate((top: number) => {
      scrollBy({
        top: document.querySelector("#line-30")!.getBoundingClientRect().top - top,
        behavior: "instant",
      });
    }, targetTop);
    await scrollSettled(page);

    await words.tap();
    await rendered(page);
    expect(await selectionText(page)).toBe("Harbour note 30.");
    await expect(selectionField(page)).toHaveCount(1);
    await expectRest(page, "mark");

    await leafBtn(page).tap();
    await expect(panel(page)).toHaveAttribute("data-lf-open", "threads");
    await expect(selectionField(page)).toHaveAttribute(
      "placeholder",
      "Comment on “Harbour note 30.”",
    );

    await leafBtn(page).tap();
    await expect(viewOf(page, "threads")).toHaveCount(0);
    await expectRest(page, "mark");
    await rendered(page);
    await expectRest(page, "mark");
    expect(await selectionText(page)).toBe("Harbour note 30.");
  });

  await test.step("folded panel holding a draft stays folded when selecting words", async () => {
    const served = await serve(
      leafPage("harbour", '<p id="passage">Harbour note.</p>', { layout: null }),
    );
    const page = await openPhone(browser, served.url);
    await expectRest(page, "mark");
    await leafBtn(page).tap();
    await field(page).tap();
    // On an iPhone or iPad, which a touch page on a Mac reads as, a tap holds the field
    // it focuses pressed flat near the window's top until the next frame
    // (dom/on-screen-keyboard.ts, `holdPage`). A person's keyboard rises before they can
    // type, so let that frame draw: a key before it finds the field where it never shows.
    await rendered(page);
    await page.keyboard.type("Ask about the tide");
    await pressKeys(page, "Escape");
    await expectRest(page, "mark");

    const passage = page.locator("#passage");
    await selectOnTap(passage);
    await passage.tap();
    await rendered(page);
    await expect(selectionField(page)).toHaveCount(1);
    await expectRest(page, "mark");
  });
});

for (const over of ["a question", "words Safari drops"] as const) {
  test(`the menu unfolds a panel resting folded under it (${over})`, async ({
    browser,
    serve,
  }) => {
    const question =
      '<lf-group id="sailing" label="Which sailing?"><h2 id="sailing-h">Which sailing?</h2>' +
      '<lf-options id="sailing-pick"><lf-option id="noon">Noon</lf-option><lf-option id="four">Four</lf-option></lf-options></lf-group>';
    const html = leafPage(
      "ferry",
      `<p id="passage">The ferry leaves at noon.</p>${over === "a question" ? question : ""}`,
      { layout: null },
    );
    const served = await serve(html);
    const page = await openPhone(browser, served.url);
    await expectRest(page, "mark");
    if (over !== "a question") {
      await selectOnTap(page.locator("#passage"));
      await page.locator("#passage").tap();
      await expectRest(page, "row");
    }
    const menu = await phoneMenu(page);
    if (over !== "a question") {
      await page.evaluate(() => getSelection()?.removeAllRanges());
      await rendered(page);
    }
    const fold = menu.locator(FOLD_ROW);
    await expect(fold).toContainText("Expand panel");
    await fold.tap();
    await expectRest(page, "row");
    await rendered(page);
    await expectRest(page, "row");

    await phoneMenu(page);
    await expect(fold).toContainText("Collapse panel");
    await fold.tap();
    await expectRest(page, "mark");
    await rendered(page);
    await expectRest(page, "mark");
  });
}

const fixedReader = (html: string, tag: string, id = "reader") =>
  html.replace(
    "</main>",
    `<${tag} id="${id}" style="position:fixed;inset:0 0 auto auto;width:320px"></${tag}></main>`,
  );
const serveReader = (
  serve: ServeFixture,
  tag: string,
  fixture: string,
  html = LONG_PAGE,
) => serve(fixedReader(html, tag), { files: readerFiles(tag, fixture) });

test("package PrimaryThreadView takes panel threads, notices, split parts, and respects focus moved elsewhere", async ({
  page,
  serve,
}) => {
  const waitRevealed = () =>
    page.waitForFunction(
      () => ((window as Window & { revealed?: unknown[] }).revealed?.length ?? 0) === 1,
    );

  await test.step("shipped lf-conversation-workspace takes threads opened from Threads", async () => {
    const served = await serve(
      leafPage(
        "Package reader",
        '<h1>Package reader</h1><p id="notes">Announcement notes</p><lf-conversation-workspace id="workspace"></lf-conversation-workspace>',
        { head: '<style>@import url("/page/theme.css");</style>' },
      ),
      {
        pageFilesDir: path.join(
          REPO_ROOT,
          "examples",
          "developer",
          "feature-gallery.page",
        ),
        events: [
          {
            id: "channel-question",
            kind: "comment",
            author: "agent",
            revision: 1,
            text:
              'Which channel?\n\n<lf-group id="channel-ask" label="Channel">\n<h3 id="channel-ask-h">Channel</h3>' +
              '<lf-options id="channel-options"><lf-option id="email">Email</lf-option><lf-option id="chat">Chat</lf-option></lf-options></lf-group>',
          },
          {
            id: "opening",
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Keep it concise.",
          },
          {
            id: "reply-1",
            kind: "reply",
            author: "agent",
            agent: "Claude",
            parent: "opening",
            responds: "opening",
            revision: 1,
            text: "One paragraph.",
          },
        ],
      },
    );
    await floating(page, served.url);
    await openThreads(page);
    const inventory = viewOf(page, "threads");
    await inventory.locator(".lf-fp-thread", { hasText: "Keep it concise." }).click();
    await expect(page.locator("#workspace").getByText("One paragraph.")).toBeVisible();
    await expect(viewOf(page, "thread")).toHaveCount(0);
    await expect(inventory).toHaveCount(0);
  });

  await test.step("late PrimaryThreadView takes open thread and preserves message focus", async () => {
    const served = await serve(LONG_PAGE, {
      files: readerFiles("lf-whole-reader", "whole-reader"),
    });
    await appendComment(served, "Is the window long enough?");
    await floating(page, served.baseUrl);
    await fromBody(page, "t");
    const view = viewOf(page, "thread");
    await expect(view.locator(".lf-msg")).toContainText("Is the window long enough?");
    await view.getByRole("button", { name: "Edit message" }).focus();
    const stoodOn = (await view
      .locator(".lf-msg")
      .first()
      .getAttribute("data-lf-message"))!;
    expect(stoodOn).toBeTruthy();

    await served.publish(
      2,
      fixedReader(LONG_PAGE, "lf-whole-reader", "late-reader"),
      "add late conversation reader",
    );
    await told(page);
    await expect(view).toHaveCount(0);
    await waitRevealed();
    const asked = await page.evaluate(() => {
      const r = (
        window as Window & { revealed?: Array<{ part: string; message: string }> }
      ).revealed![0]!;
      return { part: r.part, message: r.message };
    });
    expect(asked).toEqual({ part: "message", message: stoodOn });
    await expect(
      page
        .locator(`#late-reader .lf-msg[data-lf-message="${stoodOn}"]`)
        .getByRole("button", { name: "Edit message" }),
    ).toBeFocused();
  });

  await test.step("unfocused whole-thread PrimaryThreadView over LONG_PAGE holds news beside first message head", async () => {
    const served = await serveReader(serve, "lf-whole-reader", "whole-reader");
    const root = await appendComment(served, "Is the window long enough?");
    await floating(page, served.url);
    const reader = page.locator("#reader");
    await expect(reader.locator(".lf-msg")).toContainText("Is the window long enough?");
    await appendAgentReply(served, root, "Forty-eight hours covers the first cohort.");
    await told(page);
    await expect(reader.locator(".lf-thread-content > .lf-thread-news")).toHaveText(
      "1 new",
    );
    await expect(reader.locator(".lf-msg")).toHaveCount(1);
  });

  await test.step("whole-thread PrimaryThreadView holds news notice and handles data-annotations=page", async () => {
    const served = await serveReader(
      serve,
      "lf-whole-reader",
      "whole-reader",
      PAGE_ANNOTATED,
    );
    const root = await appendComment(served, "Should the rollout pause on Fridays?", {
      anchor: { element: "p3", quote: "Paragraph 3." },
    });
    await floating(page, served.url);
    const reader = page.locator("#reader");
    await expect(reader.locator(".lf-page-thread .lf-msg")).toContainText(
      "Should the rollout pause",
    );
    await expect(page.locator(".lf-margin-entry")).toHaveCount(0);
    await fromBody(page, "t");
    await waitRevealed();
    await page.waitForFunction(() =>
      Boolean(
        document
          .querySelector("#reader .lf-page-thread")
          ?.contains(document.activeElement),
      ),
    );
    await expect(viewOf(page, "thread")).toHaveCount(0);

    await appendAgentReply(served, root, "Forty-eight hours covers the first cohort.");
    await told(page);
    await expect(reader.locator(".lf-thread-content > .lf-thread-news")).toHaveText(
      "1 new",
    );
    await expect(reader.locator(".lf-msg")).toHaveCount(1);
  });

  await test.step("switching PrimaryThreadView takes whole, split, and reply-only parts", async () => {
    const served = await serveReader(serve, "lf-switching-reader", "switching-reader");
    const root = await appendComment(served, "Is the window long enough?");
    await floating(page, served.url);
    const reader = page.locator("#reader");
    await expect(reader.locator(".lf-msg")).toHaveCount(1);
    expect(
      await reader.evaluate((el) =>
        [".lf-resolve", "leaf-text", ".lf-msg"].map((s) =>
          Boolean(el.querySelector(s)),
        ),
      ),
    ).toEqual([true, true, true]);
    await sending(page, "the resolve", () => reader.locator(".lf-resolve").click());
    await sending(page, "the reopen", () => reader.locator(".lf-reopen").click());
    await expect(reader.locator("leaf-text")).toBeFocused();

    await reader.locator(".switch-split").click();
    await expect(reader.locator(".lf-msg")).toBeVisible();
    await expect(reader.locator("leaf-text")).toBeVisible();
    expect(
      await reader.evaluate((h) => ({
        wholeCount: h.querySelectorAll(".whole-slot").length,
        msgHasTurn: Boolean(h.querySelector(".msg-slot .lf-msg")),
        replyHasField: Boolean(h.querySelector(".reply-slot leaf-text")),
      })),
    ).toEqual({ wholeCount: 0, msgHasTurn: true, replyHasField: true });

    await reader.locator(".switch-reply").click();
    await expect(reader.locator(".reply-slot leaf-text")).toBeVisible();
    await expect(reader.locator(".lf-msg")).toHaveCount(0);
    await rendered(page);
    await appendAgentReply(served, root, "Forty-eight hours covers the first cohort.");
    await told(page);
    const notice = reader
      .locator(".reply-slot")
      .getByRole("button", { name: "1 new", exact: true });
    await expect(notice).toBeVisible();
    await notice.click();
    await expect(notice).toHaveCount(0);
  });

  await test.step("overlapping PrimaryThreadView deduplicates whole thread against message part", async () => {
    const served = await serveReader(
      serve,
      "lf-overlapping-reader",
      "overlapping-reader",
    );
    await appendComment(served, "Is the window long enough?");
    await floating(page, served.url);
    const reader = page.locator("#reader");
    await expect(reader.locator(".lf-msg")).toHaveCount(1);

    for (const [layout, drawn] of [
      ["whole-first", { a: "thread", b: null }],
      ["message-first", { a: null, b: "thread" }],
      ["twice", { a: "message", b: "message" }],
    ] as const) {
      await reader.locator(`[data-layout="${layout}"]`).click();
      await expect(reader.locator(".lf-msg")).toHaveCount(
        Object.values(drawn).filter(Boolean).length,
      );
      for (const [at, kind] of Object.entries(drawn)) {
        const slot = reader.locator(`.slot-${at}`);
        await expect(slot).toHaveCount(1);
        if (kind === null) await expect(slot.locator(".lf-msg")).toHaveCount(0);
        else if (kind === "thread") {
          await expect(slot.locator(".lf-page-thread .lf-msg")).toHaveCount(1);
          await expect(slot.locator(".lf-primary-part")).toHaveCount(0);
        } else {
          await expect(slot.locator(".lf-primary-part .lf-msg")).toHaveCount(1);
        }
      }
    }
  });

  await test.step("late quiet PrimaryThreadView leaves focus moved elsewhere on the page", async () => {
    const base = LONG_PAGE.replace(
      '<main class="layout-column">',
      '<main class="layout-column"><input id="elsewhere" style="position:fixed;top:8px;left:8px">',
    );
    const served = await serve(base, {
      files: readerFiles("lf-quiet-reader", "quiet-reader"),
    });
    await appendComment(served, "Is the window long enough?");
    await floating(page, served.baseUrl);
    await fromBody(page, "t");
    await expect(viewOf(page, "thread")).toBeVisible();
    await page.locator("#elsewhere").focus();
    await served.publish(
      2,
      base.replace(
        "</main>",
        '<lf-quiet-reader id="quiet-reader"></lf-quiet-reader></main>',
      ),
      "add quiet reader",
    );
    await told(page);
    await expect(viewOf(page, "thread")).toHaveCount(0);
    await expect(page.locator("#elsewhere")).toBeFocused();
  });
});

test("a phone gives a long draft its room without a press", async ({
  browser,
  serve,
}) => {
  const page = await floating(
    await browser.newPage({ viewport: { width: 390, height: 800 } }),
    (await serve(LONG_PAGE)).url,
  );
  await field(page).click();
  await page.keyboard.insertText(
    "A line of words long enough to wrap in the panel's field, ".repeat(16),
  );
  await settled(page);
  await expect(page.locator(".lf-fp-expand")).toBeHidden();
  expect((await boxOf(field(page))).height).toBeGreaterThan(400);
});

test("a sample shows the thread its host names, and a narrow Full view keeps its panel's controls", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "A sample's threads",
      `<style>#sample { height: 400px; }</style><h1>Containing page</h1>
<button id="show-thread" type="button" commandfor="sample" command="--show-thread" value="panel:question">Show the thread</button>
<script id="history" type="application/json">
[{"id":"question","kind":"comment","author":"user","text":"Can we schedule lunch?"},
 {"id":"answered","kind":"comment","author":"user","text":"Is the room booked?"},
 {"id":"settled","kind":"resolve","author":"user","thread":"answered"}]
</script>
<lf-sample id="sample" window>
  <template id="sample-page" data-sample data-sample-events="history">
    <h1>Schedule</h1><p>Lunch is the remaining question.</p>
  </template>
</lf-sample>`,
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator("#sample")).toHaveAttribute("data-lf-load-state", "ready");
  const child = page.frameLocator("#sample iframe");
  const [threads, reader, close] = [
    child.locator(panelView("threads")),
    child.locator(panelView("thread")),
    child.getByRole("button", { name: "Close", exact: true }),
  ];
  await page.locator("#show-thread").click();
  await expect(reader.locator(".lf-msg")).toContainText("Can we schedule lunch?");

  await resized(page, 390, 844);
  await pressSampleControl(page.locator("#sample"), "Expand");
  await child.getByRole("button", { name: "Back to Threads" }).click();
  await expect(threads).toBeVisible();
  const [bounds, button] = [
    await boxOf(child.locator(".lf-fp-controls")),
    await boxOf(close),
  ];
  expect(button.x).toBeGreaterThanOrEqual(bounds.x);
  expect(button.x + button.width).toBeLessThanOrEqual(bounds.x + bounds.width);

  await threads.locator(".lf-fp-settled").click();
  const rows = child.locator(".lf-fp-thread");
  await expect(rows).toHaveCount(2);
  await rows.filter({ hasText: "Is the room booked?" }).click();
  await expect(reader.locator(".lf-msg")).toContainText("Is the room booked?");
  await expect(
    child.getByRole("button", { name: "Reopen", exact: true }),
  ).toBeVisible();
  await child.getByRole("button", { name: "Back to Threads" }).click();
  await child
    .getByRole("button", { name: "Find a thread or message", exact: true })
    .click();
  await child.getByRole("combobox", { name: "Search threads" }).fill("booked");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Is the room booked?");
  await child.getByRole("button", { name: "Close search", exact: true }).click();
  await expect(rows).toHaveCount(2);
  await close.click();
  await expect(threads).toHaveCount(0);
});
