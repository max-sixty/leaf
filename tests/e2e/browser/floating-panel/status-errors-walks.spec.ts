/** Floating-panel status words, sheen isolation, feedback observations, errors list
 *  and clipboard copy, walk pips/track, and toggle notices. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Response } from "playwright/test";
import {
  appendComment,
  boxOf,
  EDITOR_ROOTS,
  openQuestions,
  openThreads,
  pressKeys,
  ticked,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, LONG_PAGE, startWork } from "../../harness/serve.ts";
import {
  allowClipboard,
  copiedText,
  expectNear,
  expectPanelSays,
  oneFrame,
  openPage,
  panelMenu,
  panelSettled,
  panelTab,
  PREVIEW,
  rendered,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { expectPreviewWords } from "../startup/helpers.ts";
import {
  claimPage,
  type EditorRootsWindow,
  expectPlaceholder,
  expectRest,
  expectSays,
  expectValue,
  field,
  floating,
  fromBody,
  inField,
  leafBtn,
  openWithScript,
  QUESTION_PAGE,
  raisedErrors,
  renderFloatingPanel,
  settled,
  shownWindow,
  viewOf,
  walkWords,
  writeHandoverAndTell,
} from "./helpers.ts";

const DISMISS = /^Dismiss: /;
const expectPips = (pips: Locator, label: string | RegExp) =>
  expect(pips).toHaveAttribute("aria-label", label);

async function expectHandleStill(
  btn: Locator,
  act: () => Promise<void>,
  focus = false,
): Promise<void> {
  const h = (await btn.elementHandle())!;
  try {
    if (focus) await h.focus();
    const before = await h.boundingBox();
    await act();
    expect(await h.boundingBox()).toEqual(before);
    expect(await h.evaluate((n) => n === document.activeElement)).toBe(true);
  } finally {
    await h.dispose();
  }
}

async function assertSheenMovesWordsOnly(
  page: Page,
  words: Locator,
  ...stillLocators: readonly Locator[]
): Promise<void> {
  const anims = await field(page).evaluateHandle((host) =>
    [
      ...document.getAnimations(),
      ...(window as EditorRootsWindow).editorRoots!.get(host)!.getAnimations(),
    ].filter((a) => (a as CSSAnimation).animationName === "lf-sheen"),
  );
  try {
    expect(
      await anims.evaluate(
        (l) => l.length > 0 && l.every((a) => a.playState === "running"),
      ),
    ).toBe(true);
    const [wordsBox, boxes] = [
      await boxOf(words),
      await Promise.all(stillLocators.map(boxOf)),
    ];
    await anims.evaluate((l) =>
      l.forEach((a) => {
        a.pause();
        a.currentTime = 0;
      }),
    );
    const wordsZero = await page.screenshot({ clip: wordsBox });
    const stillZero = await Promise.all(boxes.map((clip) => page.screenshot({ clip })));
    await anims.evaluate((l) =>
      l.forEach((a) => {
        a.currentTime = 1000;
      }),
    );
    expect(
      Buffer.compare(await page.screenshot({ clip: wordsBox }), wordsZero),
    ).not.toBe(0);
    for (let i = 0; i < stillLocators.length; i += 1) {
      expect(
        Buffer.compare(await page.screenshot({ clip: boxes[i]! }), stillZero[i]!),
      ).toBe(0);
    }
    await anims.evaluate((l) => l.forEach((a) => a.play()));
  } finally {
    await anims.dispose();
  }
}

for (const shownBy of ["placeholder", "menu", "peek"] as const) {
  test(`floating status records feedback only when its words show (${shownBy})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const root = appendComment(served, "Can we simplify the logging?");
    const codexSay = await served.claimForCodex();
    await floating(page, served.url);
    if (shownBy !== "peek") {
      await writeField(field(page), "Keep my unfinished question");
    } else {
      await panelMenu(page);
      await page.locator(".lf-fp-item", { hasText: "Fold to the icon" }).click();
      await page.mouse.move(5, 5);
    }
    const progress = await codexSay(
      { responds: root },
      "Reading the diagnostic transport.",
      { ephemeral: true },
    );
    await told(page);

    const batchHas = (r: Response, kind: string) => {
      if (!r.url().endsWith("/api/interaction") || !r.ok()) return false;
      const body = r.request().postDataJSON() as {
        entries?: Array<{ type?: string }>;
      } | null;
      return Boolean(body?.entries?.some((e) => e.type === kind));
    };
    const visibleObservations = () => {
      const file = path.join(served.pageDir, "observations.jsonl");
      if (!fs.existsSync(file)) return [];
      return fs
        .readFileSync(file, "utf8")
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((r) => r["type"] === "reply_visible" && r["reply_id"] === progress.id);
    };

    await Promise.all([
      page.waitForResponse((r) => batchHas(r, "click")),
      page.locator("h1").first().click(),
    ]);
    expect(visibleObservations()).toEqual([]);

    if (shownBy === "placeholder") {
      await field(page).click();
      await pressKeys(page, "ControlOrMeta+a");
      await Promise.all([
        page.waitForResponse((r) => batchHas(r, "keydown")),
        pressKeys(page, "Backspace"),
      ]);
      await expectPlaceholder(page, /^Comment/);
      await expect(
        field(page).locator(".lf-compose-placeholder > .lf-key-badge"),
      ).toHaveText("⏎");
      expect(visibleObservations()).toEqual([]);
    }

    await Promise.all([
      page.waitForResponse((r) => batchHas(r, "reply_visible")),
      (async () => {
        if (shownBy === "placeholder") await page.locator("h1").first().click();
        else if (shownBy === "menu") {
          await panelMenu(page);
          await expect(page.locator(".lf-fp-summary")).toContainText(
            "Reading the diagnostic transport",
          );
        } else {
          await leafBtn(page).hover();
          await expect(page.locator(PREVIEW)).toContainText(
            "Reading the diagnostic transport",
          );
        }
      })(),
    ]);
    const rows = visibleObservations();
    expect(rows).toHaveLength(1);
    expect([
      rows[0]!["input_id"],
      rows[0]!["presentation_kind"],
      rows[0]!["surface"],
    ]).toEqual([root, "status_words", "panel"]);
    expect("text" in rows[0]!).toBe(false);
  });
}

test("only the folded Leaf shows a status peek and passing notices never interrupt writing", async ({
  page,
  serve,
}) => {
  await test.step("folded Leaf alone shows status peek; row keeps status and errors inline", async () => {
    await floating(page, (await serve(LONG_PAGE)).url);
    const [peek, seat] = [page.locator(PREVIEW), page.locator(".lf-fp-field")];
    await expectPlaceholder(page, /^No agent\b/);
    expect(await seat.getAttribute("title")).toBeNull();
    await leafBtn(page).hover();
    await expect(peek.locator(".lf-preview-word")).toHaveText("Threads");
    await expect(peek.locator(".lf-preview-keys")).toHaveText("o");
    await expect(peek.locator(".lf-preview-detail")).toHaveCount(0);
    await seat.hover();
    await rendered(page);
    await expect(peek).toBeHidden();

    await leafBtn(page).click();
    await expect(peek).toBeHidden();
    await expect(await panelMenu(page)).toContainText("take over this page");
    await expect(peek).toBeHidden();
    await pressKeys(page, "Escape");
    await panelSettled(page, false);
    await expect(leafBtn(page)).toBeFocused();
    await expect(peek).toBeHidden();

    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await raisedErrors.call("raiseAll", page, ["Draft not saved"]);
    await expectSays(page, "error");
    await seat.hover();
    await rendered(page);
    await expect(peek).toBeHidden();

    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await pressKeys(page, ".");
    await panelSettled(page, false);
    await leafBtn(page).hover();
    await expect(peek).toBeVisible();
    await expect(peek).toContainText("No agent. Answers and comments are saved.");
    await leafBtn(page).click();
    await expect(peek).toBeHidden();
    await leafBtn(page).click();
    await panelSettled(page, false);
    await pressKeys(page, ".");
    await rendered(page);
    await panelSettled(page, false);
    await pressKeys(page, "Tab", "Shift+Tab");
    await expect(leafBtn(page)).toBeFocused();
    await expect(peek.locator(".lf-preview-word")).toHaveText("Threads");
    await expect(peek.locator(".lf-preview-detail")).toHaveCount(0);
  });

  await test.step("passing notices stay out of active drafts and show on folded Leaf peek", async () => {
    const served = await serve(LONG_PAGE);
    appendComment(served, "Is the window long enough?");
    await floating(page, served.url);
    const peek = page.locator(".lf-fp-peek");
    await renderFloatingPanel.call("notice", page, "Saved for later");
    await expectPlaceholder(page, /^Saved for later/);
    await field(page).click();
    await expectPlaceholder(page, /^Comment… ⏎/);
    await writeField(field(page), "Could the rollback cover the weekend?");
    await renderFloatingPanel.call("notice", page, "Saved for later");
    await page.mouse.click(5, 5);
    await expectValue(page, "Could the rollback cover the weekend?");

    await fromBody(page, "t");
    await expect(viewOf(page, "thread")).toBeVisible();
    await writeField(field(page), "And the weekend?");
    await renderFloatingPanel.call("notice", page, "2 agent messages in 2 threads");
    await expect(peek).toBeHidden();
    await pressKeys(page, "Escape", "Escape");

    await fromBody(page, ".");
    await expectRest(page, "mark");
    await renderFloatingPanel.call("notice", page, "Reconnected");
    await expect(peek).toBeVisible();
    await expect(peek).toHaveText("Reconnected");
  });
});

test("working status sheen animates words only and responds to media preferences", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const withWorking = async (
    html: string,
    fn: (
      page: Page,
      words: Locator,
      served: Awaited<ReturnType<typeof serve>>,
    ) => Promise<void>,
  ) => {
    const served = await serve(html);
    await claimPage(served.pageDir, isolatedSession.env);
    await startWork(served.pageDir, "Drafting the rollout", isolatedSession.env);
    const page = await openWithScript(browser, served.url, EDITOR_ROOTS);
    await fn(page, inField(page, ".lf-compose-placeholder-words"), served);
  };

  await test.step("empty field sheen respects reduced motion, forced colors, color scheme, focus, and handover", async () => {
    await withWorking(LONG_PAGE, async (page, words, served) => {
      const status = /Drafting the rollout/;
      await expectPlaceholder(page, status);
      const waitSheen = (want: boolean) =>
        page.waitForFunction((w: boolean) => {
          const el = document.querySelector(
            ".lf-fp-field .lf-compose-placeholder-words",
          );
          return Boolean(el) && (getComputedStyle(el!).maskImage !== "none") === w;
        }, want);

      await waitSheen(true);
      await assertSheenMovesWordsOnly(
        page,
        words,
        inField(page, ".lf-compose-placeholder-enters"),
        inField(page, ".lf-compose-placeholder > kbd"),
      );

      await page.emulateMedia({ reducedMotion: "reduce" });
      await waitSheen(false);
      const m = /\/\s*([\d.]+)\)$/.exec(
        await words.evaluate((n) => getComputedStyle(n).color),
      );
      expect(m && Number(m[1])).toBeLessThan(0.7);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await waitSheen(true);

      await page.emulateMedia({ forcedColors: "active" });
      await page.reload();
      await waitUntilReady(page);
      await page.waitForFunction(() =>
        document
          .querySelector(".lf-fp-field .lf-compose-placeholder-words")
          ?.getAnimations()
          .some(
            (a) =>
              (a as CSSAnimation).animationName === "lf-sheen" &&
              a.playState === "running",
          ),
      );
      expect(await words.evaluate((n) => getComputedStyle(n).maskImage)).toBe("none");

      await page.emulateMedia({ forcedColors: "none" });
      await page.reload();
      await waitUntilReady(page);
      await waitSheen(true);

      const handle = (await words.elementHandle())!;
      try {
        for (const [scheme, pale] of [
          ["dark", true],
          ["light", false],
        ] as const) {
          await page.emulateMedia({ colorScheme: scheme });
          await page.waitForFunction(
            ([n, p]: readonly [Element, boolean]) =>
              Number(/\d+/.exec(getComputedStyle(n).color)![0]) > 128 === p,
            [handle, pale] as const,
          );
          await waitSheen(true);
        }
      } finally {
        await handle.dispose();
      }

      await field(page).click();
      await expectPlaceholder(page, /^Comment… ⏎/);
      await waitSheen(false);
      await page.keyboard.type("Could");
      await pressKeys(page, "ControlOrMeta+a", "Backspace");
      await page.mouse.click(5, 5);
      await expectPlaceholder(page, status);
      await waitSheen(true);
      await writeHandoverAndTell(served, page);
      await expect(field(page)).not.toHaveAttribute("placeholder", status);
      await waitSheen(false);
    });
  });

  await test.step("working sheen leaves Next question and walk pips still", async () => {
    await withWorking(QUESTION_PAGE, async (page, words) => {
      const endPress = inField(page, ".lf-compose-press");
      await expect(endPress.locator(".lf-compose-press-word")).toHaveText(
        "Next question",
      );
      await page.waitForFunction(() => {
        const h = document.querySelector(".lf-fp-field leaf-text");
        return (
          Boolean(h) &&
          [
            ...document.getAnimations(),
            ...(window as EditorRootsWindow).editorRoots!.get(h!)!.getAnimations(),
          ].some(
            (a) =>
              (a as CSSAnimation).animationName === "lf-sheen" &&
              a.playState === "running",
          )
        );
      });
      await assertSheenMovesWordsOnly(page, words, endPress);

      await fromBody(page, "q");
      const stops = inField(page, ".lf-stops");
      await expect(stops).toBeVisible();
      await settled(page);
      await assertSheenMovesWordsOnly(page, words, stops, endPress);
    });
  });
});

test("a refused key stands as an error in the field and menu", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await claimPage(served.pageDir, isolatedSession.env);
  await startWork(served.pageDir, "Drafting the rollout", isolatedSession.env);
  await floating(page, served.url);
  const words = page.locator(".lf-fp-field .lf-compose-placeholder-words");
  const peek = page.locator(".lf-fp-peek");

  await expectPlaceholder(page, /^Drafting the rollout/);
  await page.locator(".lf-fp-field").hover();
  await expect(peek).toBeHidden();

  await page.route("**/api/state*", (route) =>
    route.fulfill({ status: 401, body: "{}" }),
  );
  try {
    served.appendEvent({ kind: "handover", author: "agent" });
    await expectSays(page, "error");
    await expectPlaceholder(page, /^Lost access/);
    const found = /\/\s*([\d.]+)\)$/.exec(
      await words.evaluate((n) => getComputedStyle(n).color),
    );
    expect(found ? Number(found[1]) : 1).toBeGreaterThan(0.6);
    await expect(peek).toBeHidden();
    await expect(await panelMenu(page)).toContainText(
      "Lost access — open the agent's link in a new tab",
    );
    await pressKeys(page, "Escape");
    await field(page).click();
    await expectSays(page, "error");
    await expect(peek).toBeHidden();
  } finally {
    await page.close();
  }
  await consumeBrowserErrors(page, httpErrorConsole(401));
});

test("errors stand in the field until edited and wait in Errors", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await floating(page, served.url);
  const [cover, dot] = [
    inField(page, ".lf-compose-error"),
    page.locator(".lf-fp-icon .lf-fp-error-dot"),
  ];
  const val = () => field(page).evaluate((n) => (n as HTMLTextAreaElement).value);
  const raise = (msg: string, over = false) =>
    renderFloatingPanel.call("raiseError", page, msg, over);
  const clear = (msg: string) => renderFloatingPanel.call("clearError", page, msg);
  const dismissOf = (row: Locator) => row.getByRole("button", { name: DISMISS });

  await raise("v1 not loaded");
  await expectSays(page, "error");
  await expect(dot).toBeHidden();

  await raise("That reaction target is no longer available");
  await expectPlaceholder(page, /^That reaction target is no longer available/);
  await expect(dot).toBeVisible();

  await field(page).click();
  await expectSays(page, "error");
  await page.keyboard.type("Could");
  await expectSays(page, "destination");
  await expect(dot).toBeVisible();

  await raise("Image not added — disk full", true);
  await expect(cover).toHaveText("Image not added — disk full");
  expect(await val()).toBe("Could");
  const sent = (await served.readEvents()).length;
  await pressKeys(page, "Enter");
  await expect(cover).toBeHidden();
  expect(await val()).toBe("Could");
  await page.keyboard.type(" it");
  expect(await val()).toBe("Could it");

  await raise("Image not added — disk full", true);
  await expect(cover).toBeVisible();
  await pressKeys(page, "ArrowLeft");
  await expect(cover).toBeHidden();
  expect(
    await field(page).evaluate((n) => (n as HTMLTextAreaElement).selectionStart),
  ).toBe("Could i".length);
  expect((await served.readEvents()).length).toBe(sent);

  await raise("Draw on or beside something on the page.");
  await expect(cover).toBeHidden();
  await expectSays(page, "destination");

  const errorsRow = (await panelMenu(page)).locator('[data-lf-row="errors"]');
  await expect(errorsRow).toContainText("5");
  await expect(errorsRow.locator(".lf-fp-error-dot")).toBeVisible();
  await errorsRow.click();
  const listed = viewOf(page, "errors").locator(".lf-fp-error");
  await expect(listed).toHaveCount(5);
  await expect(listed.first()).toContainText("Draw on or beside something");
  await expect(dot).toBeHidden();
  await dismissOf(listed.first()).click();
  await expect(listed).toHaveCount(4);
  await expect(dismissOf(listed.first())).toBeFocused();

  await settled(page);
  await expectHandleStill(dismissOf(listed.first()), async () => {
    await oneFrame(page);
    await raise("Another image could not be attached");
    await oneFrame(page);
  });
  await expect(listed).toHaveCount(4);
  await expect(dot).toBeVisible();

  await pressKeys(page, "Escape");
  await panelSettled(page, true, "menu");
  await (await panelMenu(page)).locator('[data-lf-row="errors"]').click();
  await expect(listed).toHaveCount(5);
  await expect(listed.first()).toContainText("Another image could not be attached");
  await expect(dot).toBeHidden();

  await settled(page);
  await expectHandleStill(
    dismissOf(listed.nth(1)),
    async () => {
      await clear("Another image could not be attached");
      await oneFrame(page);
      await expect(listed.first()).toBeHidden();
    },
    true,
  );

  const copy = /^Copy with page/;
  await listed.nth(1).getByRole("button", { name: copy }).focus();
  await clear("Image not added — disk full");
  await expect(listed.nth(1)).toBeHidden();
  await expect(listed.nth(2).getByRole("button", { name: copy })).toBeFocused();
  await dismissOf(listed.nth(2)).click();
  await expect(dismissOf(listed.nth(2))).toBeFocused();

  await pressKeys(page, "Escape");
  await panelSettled(page, true, "menu");
  await pressKeys(page, "Escape");
  await panelSettled(page, false);
  await expect(dot).toBeHidden();

  await fromBody(page, ".");
  await expectRest(page, "mark");
  await raise("The selected passage is unavailable");
  await expect(dot).toBeVisible();
});

test("an error copies as About this page's report of it alone", async ({
  browserName,
  context,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await allowClipboard(context);
  await floating(page, served.url);
  for (const words of ["Copy failed", "Draft kept; can't be edited here"]) {
    await renderFloatingPanel.call("raiseError", page, words, false);
  }
  await (await panelMenu(page)).locator('[data-lf-row="errors"]').click();
  const copied = (
    await copiedText(
      viewOf(page, "errors")
        .locator(".lf-fp-error")
        .getByRole("button", { name: /^Copy with page details: Copy failed/ }),
    )
  ).split("\n");
  expect(copied.map((line) => line.split(" ")[0])).toEqual([
    "Leaf",
    { chromium: "Chrome", firefox: "Firefox", webkit: "Safari" }[browserName],
    "Page",
    "Error",
  ]);
  expect(copied.at(-1)).toMatch(/^Error at \d\d:\d\d: Copy failed$/);
});

test("walk pips show beside status, keep shownWindow, and stay between answered questions", async ({
  page,
  serve,
  watchedBrowser,
}) => {
  await test.step("Questions walk shows pips, preserves shownWindow, and clears on comment send", async () => {
    const heading = '<h3 id="schema-decision-h">How should the schema migrate?</h3>';
    const tall =
      "<p>The old schema has three tables, each a year of records.</p>".repeat(30);
    await floating(
      page,
      (await serve(QUESTION_PAGE.replace(heading, heading + tall))).url,
    );
    const foot = (await boxOf(page.locator(".lf-fp-row"))).y;
    const before = await shownWindow.call("bounds", page, 0);
    expectNear(before.bottom, foot, 1);

    await openQuestions(page);
    await page.locator(".lf-fp-work-item").first().locator(".lf-fp-show").click();
    await expect(page.locator("#schema-decision")).toBeFocused();
    const pips = inField(page, ".lf-stops");
    await expectPips(pips, "Question 1 of 2");
    await expect(pips.locator(".lf-stop")).toHaveCount(2);
    await panelSettled(page, false);
    expect(await shownWindow.call("bounds", page, 0)).toEqual(before);

    await page.waitForFunction(
      () =>
        new Promise<boolean>((done) => {
          const y = scrollY;
          requestAnimationFrame(() => requestAnimationFrame(() => done(scrollY === y)));
        }),
    );
    await field(page).click();
    await expect(pips).toHaveCount(0);
    await writeField(field(page), "Is this the one?");
    await pressKeys(page, "Enter");
    await expect(viewOf(page, "thread")).toBeFocused();
    await expectPlaceholder(page, /^Reply… c/);
    await expect(pips).toHaveCount(0);
    await expect(page.locator(".lf-fp-peek")).toBeHidden();
  });

  await test.step("pips survive notice timeout, click-jump without focusing editor, and gain arriving questions", async () => {
    const served = await serve(QUESTION_PAGE);
    const p = await openPage(
      await watchedBrowser.newPage({ nativeFrames: true }),
      served.url,
    );
    const pips = inField(p, ".lf-stops");
    const at = pips.locator(".lf-stop[data-lf-current]");
    const atIdx = () =>
      at.evaluate((pip) =>
        [...pip.closest(".lf-stops")!.querySelectorAll(".lf-stop")].indexOf(pip),
      );
    await fromBody(p, "q");
    await expectPips(pips, "Question 1 of 2");
    await expect(pips.locator(".lf-stop")).toHaveCount(2);
    await expect(pips.locator('.lf-stop[data-lf-stop="user"]')).toHaveCount(2);
    await expect(at).toHaveCount(1);
    expect(await atIdx()).toBe(0);
    await expectSays(p, "status");
    await expect(field(p)).not.toHaveAttribute("placeholder", /waiting on/);
    await rendered(p);
    await p.clock.runFor(await renderFloatingPanel.call("noticeMs", p));
    await expectPips(pips, "Question 1 of 2");

    await pressKeys(p, "q");
    await expectPips(pips, "Question 2 of 2");
    expect(await atIdx()).toBe(1);
    await pips.locator(".lf-stop-press").first().click();
    await expectPips(pips, "Question 1 of 2");
    await expect(field(p)).not.toBeFocused();
    appendComment(served, "Which day suits the launch?", {
      author: "agent",
      question: true,
    });
    await told(p);
    await expect(pips.locator(".lf-stop")).toHaveCount(3);
    await expectPips(pips, /Question . of 3$/);
  });

  await test.step("pips stay parked between answered questions and retire after the last answer", async () => {
    const served = await serve(QUESTION_PAGE);
    await floating(page, served.url);
    const pips = inField(page, ".lf-stops");
    const at = pips.locator(".lf-stop[data-lf-current]");
    await fromBody(page, "q");
    await expectPips(pips, "Question 1 of 2");
    await sending(page, "answer first question", () => pressKeys(page, "1"));
    await expectPips(pips, "1 question");
    await expect(at).toHaveCount(0);
    await pressKeys(page, "ArrowDown");
    await expectPips(pips, "1 question");
    await pressKeys(page, "Escape");
    await expectPips(pips, "1 question");
    await page.locator("h1").click();
    await expect(pips).toHaveCount(0);

    await pressKeys(page, "q");
    await expectPips(pips, "Question 1 of 1");
    await sending(page, "answer second question", () => pressKeys(page, "1"));
    await expect(pips).toHaveCount(0);
  });
});

test("widget walk stops clear when in view or after their moment, and long walks draw a gradient track", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(LONG_PAGE);
  const page = await openPage(
    await watchedBrowser.newPage({ nativeFrames: true }),
    served.url,
  );
  const pips = inField(page, ".lf-stops");
  const sayPlace = (stop: string, pos: number, ends: [string, string], total = 3) =>
    renderFloatingPanel.call("sayPlace", page.locator(`#${stop}`), pos, ends, total);

  await sayPlace("p0", 1, ["p0", "p59"]);
  await expectPips(pips, "Stop 1 of 3");
  await expect(pips.locator('.lf-stop[data-lf-stop="plain"]')).toHaveCount(3);
  await sayPlace("p1", 2, ["p0", "p1"]);
  expect(await walkWords.call("position", page)).toBeNull();
  await expect(pips).toHaveCount(0);

  await sayPlace("p0", 1, ["p0", "p59"]);
  await expectPips(pips, "Stop 1 of 3");
  await rendered(page);
  await page.clock.runFor(await renderFloatingPanel.call("noticeMs", page));
  await expect(pips).toHaveCount(0);
  expect(await walkWords.call("position", page)).toBeNull();

  await sayPlace("p0", 37, ["p0", "p59"], 240);
  await expectPips(pips, "Stop 37 of 240");
  await expect(pips.locator(".lf-stops-place")).toHaveText("37 of 240");
  const track = pips.locator(".lf-stops-track");
  await expect(track.locator(".lf-stop[data-lf-current]")).toHaveCount(1);
  await expect(pips.locator(".lf-stop")).toHaveCount(1);
  expect(
    (
      await track.evaluate((t) => getComputedStyle(t, "::before").backgroundImage)
    ).startsWith("linear-gradient"),
  ).toBe(true);
});

test("open thread Reply end press aligns with page end press, stands beside walk pips, and yields when c writes elsewhere", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  appendComment(served, "Is the window long enough?");
  await floating(page, served.url);
  await fromBody(page);

  const readEndKey = () =>
    page.evaluate(() => {
      const p = document.querySelector<HTMLElement>(".lf-fp-field .lf-compose-press");
      if (p?.checkVisibility({ visibilityProperty: true }))
        return p.getBoundingClientRect().right;
      const keys = [
        ...document.querySelectorAll<HTMLElement>(".lf-fp-field kbd"),
      ].filter((k) => k.textContent && k.checkVisibility({ visibilityProperty: true }));
      return keys.length ? keys.at(-1)!.getBoundingClientRect().right : null;
    });

  const onPage = await readEndKey();
  expect(onPage).not.toBeNull();

  await pressKeys(page, "t");
  const view = viewOf(page, "thread");
  await expect(view).toBeVisible();
  const pips = inField(page, ".lf-stops");
  await expectPips(pips, "Thread 1 of 1");
  await expectSays(page, "turn");
  await expectPlaceholder(page, "Reply… c");
  expectNear((await readEndKey())!, onPage!, 0.01);

  const placeholder = inField(page, ".lf-compose-placeholder");
  const key = placeholder.locator("kbd");
  await expect(key).toHaveText("c");
  await expect(key).toBeVisible();
  const hintBox = await boxOf(placeholder);
  expect((await boxOf(key)).x).toBeGreaterThan(hintBox.x + hintBox.width / 2);

  await pressKeys(page, "c");
  await expect(field(page)).toBeFocused();
  await expect(pips).toHaveCount(0);
  await pressKeys(page, "Shift+Tab");
  await expect(field(page)).not.toBeFocused();
  await expectPlaceholder(page, "Reply… c");
  expectNear((await readEndKey())!, onPage!, 0.01);

  await pressKeys(page, "q");
  await expectPips(pips, "Question 1 of 2");
  await expect(view).toBeVisible();
  await expect(placeholder).not.toContainText("Reply");
  await expect(key).toHaveText("");
  await expect(field(page)).not.toHaveAttribute("placeholder", /Reply/);

  await view.focus();
  await expect(placeholder.locator(".lf-compose-placeholder-enters")).toHaveText(
    "Reply…",
  );
  await expect(key).toHaveText("c");

  await test.step("thread created by Ctrl+Enter shows Reply and visible c beside walk pips", async () => {
    await floating(page, (await serve(LONG_PAGE)).url);
    await writeField(field(page), "Could the rollback cover the weekend?");
    await sending(page, "the page comment", () =>
      pressKeys(page, "ControlOrMeta+Enter"),
    );
    const created = viewOf(page, "thread");
    await expect(created).toBeVisible();
    await created.focus();
    await pressKeys(page, "t");
    await expectPips(pips, "Thread 1 of 1");
    await expectSays(page, "turn");
    await expectPlaceholder(page, /^Reply\b.* c$/);
    await expect(key).toHaveText("c");
    await expect(key).toBeVisible();
    const hb = await boxOf(placeholder);
    expect((await boxOf(key)).x).toBeGreaterThan(hb.x + hb.width / 2);
    await pressKeys(page, "c");
    await expect(field(page)).toBeFocused();
    await expect(pips).toHaveCount(0);
  });
});

test("thread walk pips stay through resolving and switching, and pressing a shifting pip never opens its replacement", async ({
  page,
  serve,
}) => {
  await test.step("thread walk pips survive card Next, resolving, and panel switching until final resolve", async () => {
    const served = await serve(
      leafPage(
        "thread walk",
        '<h1 id="t">Thread walk</h1><p id="p0">First passage under review.</p><p id="p1">Second passage under review.</p>',
      ),
    );
    for (const [el, text] of [
      ["p0", "First on p0"],
      ["p0", "Second on p0"],
      ["p1", "Sole on p1"],
    ] as const) {
      appendComment(served, text, { anchor: { element: el } });
    }
    appendComment(served, "General thread");
    await floating(page, served.url);
    const pips = inField(page, ".lf-stops");

    await fromBody(page, "t");
    await expectPips(pips, "Thread 1 of 4");
    await page.locator('.lf-margin-preview button[aria-label="Next thread"]').click();
    await expectPips(pips, "Thread 2 of 4");

    await pressKeys(page, "Escape");
    await sending(page, "resolve second on p0", () => pressKeys(page, "r"));
    await expectPips(pips, "Thread 2 of 3");
    await expect(page.locator(".lf-margin-preview")).toContainText("Sole on p1");

    await pressKeys(page, "p");
    await expect(viewOf(page, "thread")).toBeVisible();
    await expectPips(pips, "Thread 2 of 3");
    await pressKeys(page, "p");
    await expect(page.locator(".lf-margin-preview")).toBeVisible();
    await expectPips(pips, "Thread 2 of 3");

    await sending(page, "resolve sole on p1", () => pressKeys(page, "r"));
    await expect(viewOf(page, "thread")).toBeVisible();
    await expectPips(pips, "Thread 2 of 2");

    await sending(page, "resolve general thread", () => pressKeys(page, "r"));
    await expectPips(pips, "Thread 1 of 1");
    await sending(page, "resolve final", () => pressKeys(page, "r"));
    await expect(pips).toHaveCount(0);
  });

  await test.step("releasing pointer on a pip whose slot shifted never opens its replacement", async () => {
    const html = [1, 2, 3]
      .map(
        (i) =>
          `<lf-group id="g${i}" label="Day ${i}?"><h3 id="h${i}">Day ${i}?</h3><lf-options id="day${i}"><lf-option id="yes${i}">Yes</lf-option><lf-option id="no${i}">No</lf-option></lf-options></lf-group>`,
      )
      .join("");
    await floating(page, (await serve(leafPage("Days", html))).url);
    const buttons = page.locator(".lf-stop-press");
    await pressKeys(page, "q");
    await expect(buttons).toHaveCount(3);
    await buttons.nth(1).hover({ position: { x: 4, y: 10 } });
    await page.mouse.down();
    await sending(page, "answer Day 1", () => pressKeys(page, "1"));
    await expect(buttons).toHaveCount(2);
    await page.mouse.up();
    await rendered(page);
    await expect(page.locator(".lf-stop-press:hover")).toHaveAttribute(
      "aria-label",
      "2 of 2 · Day 3?",
    );
    await expect(page.locator("#g1")).toBeFocused();
    await buttons.first().click();
    await expect(page.locator("#g2")).toBeFocused();
  });
});

test("a finished stop's pip drops out from where it stood as the walk goes on", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Finishing stops",
      ["one", "two", "three", "four"]
        .map((id) => `<p id="${id}">Passage ${id}.</p>`)
        .join(""),
    ),
  );
  for (const id of ["one", "two", "three", "four"])
    appendComment(served, `About ${id}?`, { anchor: { element: id } });
  await floating(page, served.url);
  const strip = inField(page, ".lf-stops");
  const card = page.locator(".lf-margin-preview");
  // Each draw of the strip as the user's stop is resolved: its length, its pips, `x` for
  // one dropping out, and where that one starts from the strip's own start.
  const resolving = async () => {
    const seen = page.evaluate(
      () =>
        new Promise<{ length: number; pips: string; from: number }[]>((done) => {
          const all: { length: number; pips: string; from: number }[] = [];
          const read = () => {
            const at = document.querySelector(".lf-fp-field .lf-stops")!;
            const box = at.getBoundingClientRect();
            const stops = [...at.querySelectorAll(".lf-stop")];
            const mark = (stop: Element) =>
              stop.closest(".lf-stop-left")
                ? "x"
                : stop.hasAttribute("data-lf-current")
                  ? "[]"
                  : "-";
            const pips = stops.map(mark).join("");
            const own = stops.find((stop) => mark(stop) === (all[0] ? "x" : "[]"));
            all.push({
              length: Math.round(box.width),
              pips,
              from: Math.round((own?.getBoundingClientRect().left ?? 0) - box.left),
            });
            if (all.some((one) => one.pips.includes("x")) && !pips.includes("x"))
              done(all);
            else requestAnimationFrame(read);
          };
          read();
        }),
    );
    await sending(page, "the resolve", () => pressKeys(page, "r"));
    const draws = await seen;
    const dropping = draws.filter(({ pips }) => pips.includes("x"));
    expect(dropping[0]!.from).toBe(draws[0]!.from);
    // The strip closes up at once and holds its length while the pip drops out.
    expect(new Set(dropping.map(({ length }) => length))).toEqual(
      new Set([draws.at(-1)!.length]),
    );
    return [...new Set(draws.map(({ pips }) => pips))];
  };
  await fromBody(page, "t");
  await pressKeys(page, "t");
  await expectPips(strip, "Thread 2 of 4");
  expect(await resolving()).toEqual(["-[]--", "-x[]-", "-[]-"]);
  await expectPips(strip, "Thread 2 of 3");
  await expect(card).toContainText("About three?");
  await expectPanelSays(page, "Resolved “About two?”");

  // From the last stop the walk comes round to the first.
  await pressKeys(page, "t");
  await expectPips(strip, "Thread 3 of 3");
  expect(await resolving()).toEqual(["--[]", "[]-x", "[]-"]);
  await expect(card).toContainText("About one?");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await sending(page, "the still resolve", () => pressKeys(page, "r"));
  await expectPips(strip, "Thread 1 of 1");
  await expect(strip.locator(".lf-stop-left")).toHaveCount(0);
});

test("annotation toggle notices show where no standing words say it and outlast input in their moment", async ({
  page,
  serve,
  watchedBrowser,
}) => {
  await test.step("toggle notices show inline or on folded Leaf peek", async () => {
    await floating(page, (await serve(LONG_PAGE, { comments: 1 })).url);
    const hidden = page.locator(".lf-chrome[data-lf-annotations-hidden]");
    await fromBody(page, "g", "Shift+H");
    await expectPanelSays(page, "Annotations hidden · Show annotations g H");
    await expect(page.locator(".lf-live")).toHaveText("Annotations hidden");

    await pressKeys(page, "g", "Shift+H");
    await rendered(page);
    expect(await field(page).getAttribute("data-lf-says")).toBe("status");
    expect((await field(page).getAttribute("placeholder")) ?? "").not.toContain(
      "Annotations",
    );
    await expect(page.locator(".lf-live")).toHaveText("Annotations shown");

    await pressKeys(page, "g", "Shift+H");
    await expect(hidden).toHaveCount(1);
    await inField(page, ".lf-compose-press").click();
    await expect(hidden).toHaveCount(0);

    await pressKeys(page, ".");
    await expectRest(page, "mark");
    await pressKeys(page, "g", "Shift+H");
    await expectPanelSays(page, "Annotations hidden");
    await pressKeys(page, "g", "Shift+H");
    await expectPanelSays(page, "Annotations shown");
  });

  await test.step("gesture notice with a press stays through its moment and until next input", async () => {
    const served = await serve(LONG_PAGE, { comments: 1 });
    const p = await openPage(
      await watchedBrowser.newPage({ nativeFrames: true }),
      served.url,
    );
    const offered = inField(p, ".lf-compose-press").filter({
      hasText: "Show annotations",
    });
    const moment = await renderFloatingPanel.call("noticeMs", p);
    await fromBody(p, "g", "Shift+H");
    await expect(offered).toHaveCount(1);
    await pressKeys(p, "ArrowDown");
    await p.clock.runFor(moment * 2);
    await rendered(p);
    await expectSays(p, "notice");
    await expect(offered).toHaveCount(1);
    await pressKeys(p, "ArrowDown");
    await expect(offered).toHaveCount(0);
  });
});

test("the folded icon's status keeps its words while shown and reads the current ones next time", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = appendComment(served, "Can we simplify the logging?");
  const say = await served.claimForCodex();
  await floating(page, served.url);
  await fromBody(page, ".");
  const progress = await say({ responds: root }, "Reading the diagnostic transport.", {
    ephemeral: true,
  });
  await told(page);
  const peek = page.locator(PREVIEW);
  const showAgain = async (words: string) => {
    await page.mouse.move(5, 5);
    await expect(peek).toBeHidden();
    await leafBtn(page).hover();
    await expect(peek).toContainText(words);
  };
  await showAgain("Reading the diagnostic transport.");

  // The page's clock and the server's times move on together, a minute at a time.
  let now = new Date(progress.ts);
  await page.route("**/api/state*", async (route) => {
    const response = await route.fetch();
    const state = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...state, now: now.toISOString() } });
  });
  const expectHeldForAMinute = async () => {
    const [words, box] = [await peek.innerText(), await boxOf(peek)];
    now = new Date(now.getTime() + 60_000);
    await page.clock.setFixedTime(now);
    await ticked(page);
    expect(await peek.innerText()).toBe(words);
    expect(await boxOf(peek)).toEqual(box);
  };
  await expectHeldForAMinute();
  await showAgain("(1m ago)");
  await say({ responds: root }, "Tracing the reply acknowledgements.", {
    ephemeral: true,
  });
  await told(page);
  await expect(peek).toContainText("(1m ago)");
  await showAgain("Tracing the reply acknowledgements.");
  await expectHeldForAMinute();
  await renderFloatingPanel.call("notice", page, "Saved for later");
  await expect(page.locator(".lf-fp-peek")).toHaveText("Saved for later");
});

test("the field's title gives a status whole only where the field cuts it short", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await floating(page, served.url);
  const title = async () => {
    await page.mouse.move(5, 5);
    await field(page).hover();
    return field(page).getAttribute("title");
  };
  await expectPlaceholder(page, /^No agent\b/);
  expect(await title()).toBeNull();

  const { env } = isolatedSession;
  const cut = `Editing the README for your 17 comments: ${"cuts, headings and checks; ".repeat(5)}`;
  await claimPage(served.pageDir, env);
  let task: string | undefined;
  const working = async (status: string) => {
    await page.mouse.move(5, 5);
    task = await startWork(served.pageDir, status, env, { task });
    await expect(field(page)).toHaveAttribute("placeholder", new RegExp(status.trim()));
  };
  await working(cut);
  expect(await title()).toContain(cut.trim());
  await working("Drafting the rollout");
  expect((await title()) ?? "").not.toContain("Drafting the rollout");
  await working(cut);
  await writeField(field(page), "Keep my unfinished question");
  await page.mouse.click(5, 5);
  expect(await title()).toBeNull();
});

test("a pointer press on the joined notice moves the walk, and focus where it stood in the list", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 3 });
  await floating(page, served.url);
  await openThreads(page);
  const view = viewOf(page, "threads");
  const rows = view.locator(".lf-fp-thread");
  await expect(rows).toHaveCount(3);
  /** Let a thread join, press its notice and return its row, where the walk now stands. */
  const pressJoined = async (words: string) => {
    appendComment(served, words, { author: "agent", agent: "Claude" });
    await told(page);
    const notice = page.locator(".lf-fp-joined .lf-thread-news");
    await expectPreviewWords(notice, "1 new thread");
    await notice.click();
    const joined = rows.filter({ hasText: words });
    await expect(joined).toHaveAttribute("tabindex", "0");
    return joined;
  };

  await rows.first().focus();
  await pressKeys(page, "ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await expect(await pressJoined("Should the close name the rollout?")).toBeFocused();

  await pressKeys(page, "/", "Escape");
  await expect(view).toBeFocused();
  await expect(await pressJoined("Is the retry window documented?")).toBeFocused();

  const tab = await panelTab(page, "Threads");
  await tab.focus();
  await pressJoined("Does the summary need a date?");
  await expect(tab).toBeFocused();
});
