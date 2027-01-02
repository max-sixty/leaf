/** Floating-panel status words, sheen isolation, feedback observations, errors list
 *  and clipboard copy, walk pips/track, and toggle notices. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Response } from "playwright/test";
import {
  appendAgentReply,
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
import { tokenColor } from "../../harness/rings.ts";
import { leafPage, LONG_PAGE, startWork } from "../../harness/serve.ts";
import {
  expectNear,
  expectNearArray,
  expectPanelSays,
  holdRoutes,
  oneFrame,
  panelMenu,
  panelSettled,
  panelTab,
  PREVIEW,
  rendered,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import { drainBrowserErrors } from "../../harness/watches.ts";
import { reactionOn } from "../reactions/helpers.ts";
import { expectPreviewWords } from "../startup/helpers.ts";
import {
  claimPage,
  type EditorRootsWindow,
  expectPlaceholder,
  expectRest,
  expectSays,
  field,
  floating,
  fromBody,
  inField,
  leafBtn,
  openTouchPage,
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

const ASKS_MARK = ".lf-fp-asks-mark[data-lf-shown]";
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
    const root = await appendComment(served, "Can we simplify the logging?");
    const codexSay = await served.claimForCodex();
    await floating(page, served.url);
    if (shownBy !== "peek") {
      await writeField(field(page), "Keep my unfinished question");
    } else {
      await panelMenu(page);
      await page.locator(".lf-fp-item", { hasText: "Collapse panel" }).click();
      await page.mouse.move(5, 5);
    }
    const progress = await codexSay(
      { responds: root },
      "Reading the diagnostic transport.",
      { progress: true },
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
      await expectPlaceholder(page, /^Comment…/);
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

test("only the folded Leaf shows a status peek while the row keeps status and errors inline", async ({
  page,
  serve,
}) => {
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

test("working status sheen animates words only and responds to media preferences", async ({
  browser,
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
    await claimPage(served);
    await startWork(served, "Drafting the rollout");
    const page = await openWithScript(browser, served.url, EDITOR_ROOTS);
    await fn(page, inField(page, ".lf-compose-placeholder-words"), served);
  };

  await test.step("empty field sheen respects reduced motion, forced colors, color scheme, focus, and handoff", async () => {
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
      expect(await words.evaluate((n) => getComputedStyle(n).color)).toBe(
        await tokenColor(page, "--lf-muted"),
      );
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

  const copy = /^Copy with diagnostics/;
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

test("walk pips show beside status, keep shownWindow, and click-jump without focusing editor", async ({
  page,
  serve,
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
    await page.locator(".lf-fp-work-item").first().locator(".lf-fp-work-line").click();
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

  await test.step("pips click-jump without focusing editor and gain arriving questions", async () => {
    const served = await serve(QUESTION_PAGE);
    await floating(page, served.url);
    const pips = inField(page, ".lf-stops");
    const at = pips.locator(".lf-stop[data-lf-current]");
    const atIdx = () =>
      at.evaluate((pip) =>
        [...pip.closest(".lf-stops")!.querySelectorAll(".lf-stop")].indexOf(pip),
      );
    await fromBody(page, "q");
    await expectPips(pips, "Question 1 of 2");
    await expect(pips.locator(".lf-stop")).toHaveCount(2);
    await expect(pips.locator('.lf-stop[data-lf-stop="user"]')).toHaveCount(2);
    await expect(at).toHaveCount(1);
    expect(await atIdx()).toBe(0);
    await expectSays(page, "status");
    await expect(field(page)).not.toHaveAttribute("placeholder", /waiting on/);

    await pressKeys(page, "q");
    await expectPips(pips, "Question 2 of 2");
    expect(await atIdx()).toBe(1);
    await pips.locator(".lf-stop-press").first().click();
    await expectPips(pips, "Question 1 of 2");
    await expect(field(page)).not.toBeFocused();
    await appendComment(served, "Which day suits the launch?", {
      author: "agent",
      question: true,
    });
    await told(page);
    await expect(pips.locator(".lf-stop")).toHaveCount(3);
    await expectPips(pips, /Question . of 3$/);
  });
});

test("widget walk stops clear when in view and long walks draw a gradient track", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE)).url);
  const pips = inField(page, ".lf-stops");
  const sayPlace = (stop: string, pos: number, ends: [string, string], total = 3) =>
    renderFloatingPanel.call("sayPlace", page.locator(`#${stop}`), pos, ends, total);

  await sayPlace("p0", 1, ["p0", "p59"]);
  await expectPips(pips, "Stop 1 of 3");
  await expect(pips.locator('.lf-stop[data-lf-stop="plain"]')).toHaveCount(3);
  await sayPlace("p1", 2, ["p0", "p1"]);
  expect(await walkWords.call("position", page)).toBeNull();
  await expect(pips).toHaveCount(0);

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

test("open thread Reply key stands where the page end press's key does, beside walk pips, and yields when c writes elsewhere", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await appendComment(served, "Is the window long enough?");
  await floating(page, served.url);
  await fromBody(page);

  const readEndKey = () =>
    page.evaluate(() => {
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

test("a pip stays under the press on it as the walk loses a stop, and opens its own", async ({
  page,
  serve,
}) => {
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
  await rendered(page);
  await expect(buttons).toHaveCount(3);
  await page.mouse.up();
  await expect(page.locator("#g2")).toBeFocused();
  await expect(buttons).toHaveCount(2);
});

// The strip as the user sees it: where each pip stands, how wide it is, and how long the
// strip is, with its motions placed at `progress` of their way.
const stripAt = (strip: Locator, progress?: number) =>
  strip.evaluate((at, along) => {
    for (const motion of at.getAnimations({ subtree: true })) {
      motion.pause();
      if (along !== undefined)
        motion.currentTime = along * Number(motion.effect!.getTiming().duration);
    }
    const start = at.getBoundingClientRect().left;
    return [...at.querySelectorAll(".lf-stop")]
      .map((stop) => stop.getBoundingClientRect())
      .flatMap(({ left, width }) => [left - start, width])
      .concat(at.getBoundingClientRect().width);
  }, progress);

for (const { name, count, at, next } of [
  { name: "the next stop", count: 4, at: 2, next: "Thread 2 of 3" },
  { name: "the first stop, from the last", count: 3, at: 3, next: "Thread 1 of 2" },
  { name: "a stop of a strip that spreads", count: 12, at: 5, next: "Thread 5 of 11" },
  { name: "the end of the walk", count: 1, at: 1, next: null },
])
  test(
    `a finished stop's pip drops out as the rest slide into its place, going on to ${name}`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const ids = Array.from({ length: count }, (_, i) => `p${i + 1}`);
      const served = await serve(
        leafPage(
          "Finishing stops",
          ids.map((id) => `<p id="${id}">Passage ${id}.</p>`).join(""),
          { head: "<style>:root { --lf-motion-fold: 60s; }</style>" },
        ),
      );
      for (const id of ids)
        await appendComment(served, `About ${id}?`, { anchor: { element: id } });
      await floating(page, served.url);
      const strip = inField(page, ".lf-stops");
      await fromBody(page, "t");
      for (let i = 1; i < at; i++) await pressKeys(page, "t");
      await expectPips(strip, `Thread ${at} of ${count}`);
      const before = await stripAt(strip);

      await sending(page, "the resolve", () => pressKeys(page, "r"));
      await expect(strip.locator(".lf-stop-left")).toHaveCount(1);
      if (next) await expectPips(strip, next);
      // Every pip and the strip's end set out from where they stood.
      expectNearArray(await stripAt(strip, 0), before, 0.5);
      // They arrive where they rest, so nothing moves as the motion ends.
      const pips = strip.locator(".lf-stop-press > .lf-stop");
      const arrived = await stripAt(strip, 1);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(pips).toHaveCount(count - 1);
      expectNearArray(await stripAt(strip), arrived, 0.5);
    },
  );

test(
  "a step taken while a finished stop's pip drops out goes on from where the strip stands",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const ids = ["one", "two", "three", "four"];
    const served = await serve(
      leafPage(
        "Finishing stops",
        ids.map((id) => `<p id="${id}">Passage ${id}.</p>`).join(""),
        { head: "<style>:root { --lf-motion-fold: 60s; }</style>" },
      ),
    );
    for (const id of ids)
      await appendComment(served, `About ${id}?`, { anchor: { element: id } });
    await floating(page, served.url);
    const strip = inField(page, ".lf-stops");
    await fromBody(page, "t");
    await sending(page, "the resolve", () => pressKeys(page, "r"));
    await expectPips(strip, "Thread 1 of 3");
    const under = await stripAt(strip, 0.1);
    await pressKeys(page, "t");
    await expectPips(strip, "Thread 2 of 3");
    expectNearArray(await stripAt(strip), under, 0.5);
  },
);

test("a finished stop's pip is gone once it has dropped, and at once under reduced motion", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Finishing stops", '<p id="one">One.</p><p id="two">Two.</p>'),
  );
  for (const id of ["one", "two"])
    await appendComment(served, `About ${id}?`, { anchor: { element: id } });
  await floating(page, served.url);
  const strip = inField(page, ".lf-stops");
  await fromBody(page, "t");
  await sending(page, "the resolve", () => pressKeys(page, "r"));
  await expectPips(strip, "Thread 1 of 1");
  await expect(strip.locator(".lf-stop-left")).toHaveCount(0);
  await expect(page.locator(".lf-margin-preview")).toContainText("About two?");
  await expectPanelSays(page, "Resolved “About one?”");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await sending(page, "the still resolve", () => pressKeys(page, "r"));
  await expect(strip).toHaveCount(0);
});

test("the folded icon says nothing of a walk whose last stop is finished", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "One question",
      '<lf-group id="day" label="Which day?"><h3 id="which">Which day?</h3><lf-options id="days"><lf-option id="monday">Monday</lf-option><lf-option id="friday">Friday</lf-option></lf-options></lf-group>',
      { head: "<style>:root { --lf-motion-fold: 60s; }</style>" },
    ),
  );
  await floating(page, served.url);
  const peek = page.locator(".lf-fp-peek");
  await fromBody(page, ".", "q");
  await expect(peek).toHaveText("Question 1 of 1");
  await sending(page, "the pick", () => pressKeys(page, "1"));
  // Read once, since a wait would outlast the four seconds that any words here stand.
  await expect(peek).not.toHaveText("Question 1 of 1");
  expect(await peek.textContent()).toBe("");
});

test("the folded icon's status keeps its words while shown and reads the current ones next time", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "Can we simplify the logging?");
  const say = await served.claimForCodex();
  await floating(page, served.url);
  await fromBody(page, ".");
  const progress = await say({ responds: root }, "Reading the diagnostic transport.", {
    progress: true,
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
    progress: true,
  });
  await told(page);
  await expect(peek).toContainText("(1m ago)");
  await showAgain("Tracing the reply acknowledgements.");
  await expectHeldForAMinute();
  await renderFloatingPanel.call("notice", page, "Saved for later");
  await expect(page.locator(".lf-fp-peek")).toHaveText("Saved for later");
});

test("a status that asks the user to act shows wherever nothing else says it", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const say = await served.claimForCodex();
  let waits = true;
  await page.route("**/api/state*", async (route) => {
    // Asked for whole, since an answer otherwise leaves out what the tab already holds.
    const { "leaf-state-key": _held, ...headers } = route.request().headers();
    const response = await route.fetch({ headers });
    const state = (await response.json()) as { activity: Record<string, unknown> };
    if (waits) state.activity["step"] = { kind: "awaiting_user", since: null };
    await route.fulfill({ response, json: state });
  });
  await page.clock.install();
  await floating(page, served.url);
  const asked = await appendComment(served, "Can we simplify the logging?");
  const words = "Waiting for you in Codex";
  const peek = page.locator(".lf-fp-peek[data-lf-shown]");
  const shows = async (said: boolean) => {
    await settled(page);
    if (said) await expect(peek).toHaveText(words);
    else await expect(peek).toHaveCount(0);
  };
  await expectPlaceholder(page, new RegExp(`^${words}`));
  await expect(peek).toHaveCount(0);
  await page.clock.runFor(4100);
  await shows(true);
  await expectPlaceholder(page, /^Comment…/);

  await test.step("a draft in the field", async () => {
    await writeField(field(page), "Is this the");
    await shows(true);
    await expect(field(page)).toHaveJSProperty("value", "Is this the");
    await writeField(field(page), "");
    await page.keyboard.press("Escape");
    await shows(true);
    await expectPlaceholder(page, /^Comment…/);
  });

  await test.step("an answered thread open in the panel", async () => {
    await fromBody(page, "t");
    await expect(viewOf(page, "thread")).toBeVisible();
    await say({ responds: asked }, "Yes. I'll cut the debug lines.");
    await expect(viewOf(page, "thread").locator(".lf-msg")).toHaveCount(2);
    await shows(true);
    await pressKeys(page, "Escape");
    await shows(true);
  });

  await test.step("Leaf's menu, which says it itself", async () => {
    await fromBody(page, "o");
    for (let i = 0; i < 3; i++) await pressKeys(page, "ArrowLeft");
    await expect(viewOf(page, "menu")).toContainText(words);
    await shows(false);
    await pressKeys(page, "Escape");
    await shows(true);
  });

  await test.step("the panel folded, whose icon keeps its tooltip away", async () => {
    await fromBody(page, ".");
    await expectRest(page, "mark");
    await shows(true);
    await page.locator(".lf-fp-icon").hover();
    await page.clock.runFor(2000);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    waits = false;
    await appendComment(served, "Or drop it?");
    await expect(peek).toHaveCount(0);
  });

  // The peek rides the panel's edge as the arriving reply makes the thread taller.
  drainBrowserErrors(
    page,
    ({ code, values }) =>
      code === "moved-without-input" &&
      JSON.stringify(values).includes("div.lf-fp-peek"),
  );
});

// Stops the page's installed clock, which otherwise runs on in real time.
const holdClock = async (page: Page) =>
  page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));

test("a status that names nothing to answer passes, and the icon keeps it", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await appendComment(served, "Can we simplify the logging?");
  await page.clock.install();
  await floating(page, served.url);
  await fromBody(page, ".");
  await expectRest(page, "mark");
  const peek = page.locator(".lf-fp-peek[data-lf-shown]");
  const mark = page.locator(ASKS_MARK);
  // Past the four seconds a status stands before the box says it, and the box's own four.
  await holdClock(page);
  await page.clock.runFor(4100);
  await page.clock.runFor(4100);
  await expect(peek).toHaveCount(0);
  await expect(mark).toBeVisible();

  await leafBtn(page).hover();
  await page.clock.runFor(2000);
  await expect(page.getByRole("tooltip")).toContainText("No agent");
  await page.mouse.move(5, 5);

  // Folding and unfolding make it no newer; sending something does.
  await fromBody(page, ".");
  await expectPlaceholder(page, /^No agent/);
  await expect(mark).toHaveCount(0);
  await fromBody(page, ".");
  await expect(mark).toBeVisible();
  await expect(peek).toHaveCount(0);
  await Promise.all([
    page.waitForResponse("**/api/event"),
    page.locator("#shim .lf-pick").click(),
  ]);
  await page.clock.runFor(500);
  await expect(peek).toHaveText("No agent");
  await expect(mark).toHaveCount(0);
  await expect
    .poll(async () => {
      await page.clock.runFor(1000);
      return peek.count();
    })
    .toBe(0);
  await expect(mark).toBeVisible();
});

test("a finger on the icon reads a passed status whole", async ({ browser, serve }) => {
  const served = await serve(LONG_PAGE);
  await served.claimForCodex();
  await appendComment(served, "Can we simplify the logging?");
  const page = await openTouchPage(browser, served.url, { width: 390, height: 844 });
  await page.route("**/api/state*", async (route) => {
    const { "leaf-state-key": _held, ...headers } = route.request().headers();
    const response = await route.fetch({ headers });
    const state = (await response.json()) as { activity: Record<string, unknown> };
    Object.assign(state.activity, {
      presence: "away",
      intervention: "nudge",
      step: null,
    });
    await route.fulfill({ response, json: state });
  });
  await page.clock.install();
  await holdClock(page);
  await appendComment(served, "Or drop it?");
  await expectPlaceholder(page, /^Won't wake Codex/);
  const peek = page.locator(".lf-fp-peek[data-lf-shown]");
  const words = "Won't wake Codex — ask in Codex";
  await page.clock.runFor(4100);
  await expect(peek).toHaveText(words);
  await page.clock.runFor(4100);
  await expect(peek).toHaveCount(0);
  await leafBtn(page).tap();
  await expect(viewOf(page, "threads")).toBeVisible();
  await expect(peek).toHaveText(words);
});

test("what the user did says it waits for as long as it can't get through", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await page.clock.install();
  await floating(page, served.url);
  const peek = page.locator(".lf-fp-peek[data-lf-shown]");
  await holdRoutes(page, "**/api/event", async (held) => {
    await page.locator("#shim .lf-pick").click();
    await held;
    await expect(peek).toHaveCount(0);
    await page.clock.runFor(2100);
    await expectPlaceholder(page, /^Waiting to send · /);
    await expect(peek).toHaveCount(0);

    // Longer than any notice stands.
    await page.clock.runFor(5000);
    await expectPlaceholder(page, /^Waiting to send · /);
    await fromBody(page, ".");
    await expectRest(page, "mark");
    await expect(peek).toHaveCount(0);
    await expect(page.locator(ASKS_MARK)).toBeVisible();
  });
  await expect
    .poll(async () => (await served.readEvents()).map(({ kind }) => kind))
    .toContain("action");
  await expect(page.locator(ASKS_MARK)).toHaveCount(0);
});

test("a reply that waits to send says so once, and hides no status that asks", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await served.claimForCodex();
  await page.route("**/api/state*", async (route) => {
    const { "leaf-state-key": _held, ...headers } = route.request().headers();
    const response = await route.fetch({ headers });
    const state = (await response.json()) as { activity: Record<string, unknown> };
    state.activity["step"] = { kind: "awaiting_user", since: null };
    await route.fulfill({ response, json: state });
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.clock.install();
  await floating(page, served.url);
  await appendComment(served, "Can we simplify the logging?");
  const asks = "Waiting for you in Codex";
  await expectPlaceholder(page, new RegExp(`^${asks}`));
  const peek = page.locator(".lf-fp-peek[data-lf-shown]");
  await fromBody(page, "t");
  const thread = viewOf(page, "thread");
  await expect(thread).toBeVisible();
  await holdRoutes(page, "**/api/event", async (held) => {
    await writeField(field(page), "Or drop it?");
    await page.keyboard.press("Enter");
    await held;
    await page.clock.runFor(2100);
    await expect(thread.getByText("Waiting to send", { exact: true })).toHaveCount(1);
    await expect(peek).not.toContainText("Waiting to send");
    await page.clock.runFor(4100);
    await expect(peek).toHaveText(asks);

    await pressKeys(page, "Escape");
    await panelSettled(page, false);
    await expectPlaceholder(page, /^Waiting to send · Comment…/);
    await expect(peek).toHaveText(asks);

    await fromBody(page, ".");
    await expectRest(page, "mark");
    await expect(peek).toHaveText(`Waiting to send · ${asks}`);
    // What only reports keeps the quiet ink beside what asks.
    await expect(peek.locator(".lf-fp-status-prefix")).toHaveCSS(
      "color",
      await tokenColor(page, "--lf-muted"),
    );
  });
  await expect(peek).toHaveText(asks);
});

test("a reaction waiting to send in an open thread is said over the row", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "Can we simplify the logging?");
  const answer = await appendAgentReply(served, root, "Yes, by half.");
  await page.clock.install();
  await floating(page, served.url);
  await fromBody(page, "t");
  const at = viewOf(page, "thread").locator(`.lf-msg[data-lf-message="${answer.id}"]`);
  await expect(at).toBeVisible();
  await holdRoutes(page, "**/api/event", async (held) => {
    await at.hover();
    await at.locator(".lf-react-trigger").click();
    await reactionOn(at.locator(".lf-react-palette"), "👍").click();
    await held;
    await page.clock.runFor(2100);
    await expect(page.locator(".lf-fp-peek[data-lf-shown]")).toHaveText(
      "Waiting to send",
    );
  });
});

test("a call waiting for the user is named whole, and once", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await served.claimForCodex();
  const call = { tool: "Bash", purpose: "Push the late-fees branch to origin" };
  let part: object = { step: { kind: "awaiting_user", since: null, call } };
  await page.route("**/api/state*", async (route) => {
    const { "leaf-state-key": _held, ...headers } = route.request().headers();
    const response = await route.fetch({ headers });
    const state = (await response.json()) as Record<"activity" | "workflows", object>;
    Object.assign(state.activity, part);
    // The thread's own word says that something waits, but not what for.
    for (const workflow of Object.values(state.workflows))
      workflow.reason = "awaiting_user";
    await route.fulfill({ response, json: state });
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await floating(page, served.url);
  await appendComment(served, "Push it");
  const peek = page.locator(".lf-fp-peek[data-lf-shown]");
  const whole = async (words: string) => {
    await expect(peek).toHaveText(words);
    await expect(peek).toBeInViewport({ ratio: 1 });
    expect(await peek.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  };
  const named = "“Push the late-fees branch to origin” (Bash)";
  await whole(`Waiting for you in Codex to allow ${named}`);
  await expectPlaceholder(page, /^Comment… · Next question/);
  // The box stays as the user types, clears their words and opens a thread.
  await peek.evaluate((el) => {
    (window as unknown as { gone: number }).gone = 0;
    const watch = () => {
      if (!el.isConnected || !el.hasAttribute("data-lf-shown"))
        (window as unknown as { gone: number }).gone = 1;
      requestAnimationFrame(watch);
    };
    watch();
  });
  await writeField(field(page), "Why");
  await writeField(field(page), "");
  await pressKeys(page, "Escape");
  await expectPlaceholder(page, /^Comment… · Next question/);
  await fromBody(page, "t");
  await expect(viewOf(page, "thread")).toContainText("Waiting for you in Codex");
  await whole(`Waiting for you in Codex to allow ${named}`);
  await pressKeys(page, "Escape");
  await expectPlaceholder(page, /^Comment…/);
  expect(await page.evaluate(() => (window as unknown as { gone: number }).gone)).toBe(
    0,
  );
  part = { step: null, refused: call };
  await appendComment(served, "And the sum?");
  await whole(`Refused in Codex: ${named} — ask for it there`);
  await expectPlaceholder(page, /^(?!.*Codex)/);
  part = { step: { kind: "awaiting_user", since: null, call: { tool: "Bash" } } };
  await appendComment(served, "And the date?");
  await page.setViewportSize({ width: 1440, height: 740 });
  await whole("Waiting for you in Codex to allow Bash");
  await expectPlaceholder(page, /^Comment…/);
});

test("the field's title gives a status whole only where the field cuts it short", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await floating(page, served.url);
  const title = async () => {
    await page.mouse.move(5, 5);
    await field(page).hover();
    // Leaf holds the title while the pointer is on it.
    await page.mouse.move(5, 5);
    return field(page).getAttribute("title");
  };
  await expectPlaceholder(page, /^No agent\b/);
  expect(await title()).toBeNull();

  const cut = `Editing the README for your 17 comments: ${"cuts, headings and checks; ".repeat(5)}`;
  await claimPage(served);
  let task: string | undefined;
  const working = async (status: string) => {
    await page.mouse.move(5, 5);
    task = await startWork(served, status, { task });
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
    await appendComment(served, words, { author: "agent", agent: "Claude" });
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
