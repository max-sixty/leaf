/** Deck transitions, scroll stability during motion, chrome reseating, touch swipes,
 *  pinch-zoom, and phone pass walkthroughs. */
import fs from "node:fs";
import path from "node:path";
import type { CDPSession, Locator } from "playwright/test";
import type * as Gestures from "../../../in_page/gestures.ts";
import type * as Revealing from "../../../in_page/revealing.ts";
import { openDevtools, textField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  holdMatching,
  openPage,
  rendered,
  roundTrip,
  scrollSettled,
  sending,
} from "../../harness/waits.ts";
import {
  answer,
  card,
  DECK_PAGE,
  type DeckWindow,
  finishDeckTransitions,
  holdDeckTransitions,
  openCard,
  readOpenCard,
  SENTENCE,
  SHOWN,
  TALL_DECK_PAGE,
  waitForFlying,
  waitForLanded,
} from "./deck-helpers.ts";
import { boxOf, rep } from "./helpers.ts";

test.use({ watchShifts: false });

const gesturesInPage = inPage<typeof Gestures>("tests/in_page/gestures.js");
const revealingInPage = inPage<typeof Revealing>("tests/in_page/revealing.js");

const CATCH_UP_PAGE = fs.readFileSync(
  path.join(REPO_ROOT, "examples", "catch-up.html"),
  "utf8",
);

interface TouchPoint {
  readonly x: number;
  readonly y: number;
  readonly id?: number;
}

async function sendTouch(
  cdp: CDPSession,
  type: "touchStart" | "touchMove" | "touchEnd",
  touchPoints: readonly TouchPoint[],
  timestamp?: number,
): Promise<void> {
  await cdp.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: touchPoints.map((point) => ({ ...point })),
    ...(timestamp !== undefined ? { timestamp } : {}),
  });
}

function expectFramesApprox(
  actual: readonly number[],
  expected: readonly number[],
): void {
  expect(actual).toHaveLength(expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    const a = actual[i]!;
    const b = expected[i]!;
    const tol = Math.max(1e-6 * Math.max(Math.abs(a), Math.abs(b)), 1e-6);
    expect(Math.abs(a - b), `index ${i}: ${a} vs ${b}`).toBeLessThanOrEqual(tol);
  }
}

test("an answer read back late moves the card and not the page", async ({
  page,
  serve,
}) => {
  const served = await serve(TALL_DECK_PAGE);
  await openPage(page, served.url);
  await openCard(page, "store-ask");

  const held = await holdMatching(page, () => true, "**/api/event");
  try {
    await page.locator("#store-yes").click();
    const route = await held.next();
    await page.mouse.wheel(0, -2000);
    await page.waitForFunction(() => scrollY === 0);
    await page.evaluate(() => {
      Document.prototype.hasFocus = () => false;
    });
    await route.continue();
  } finally {
    await held.release();
  }
  await roundTrip(page);
  await openCard(page, "tall-ask");
  await waitForLanded(page);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("an answer from another window leaves a page a finger scrolled", async ({
  browser,
  serve,
}) => {
  const below = rep(20, (i) => `<p id="below-${i}">${SENTENCE.repeat(3)}</p>`);
  const served = await serve(
    TALL_DECK_PAGE.replace("<p>After the deck.</p>", below),
  );
  const page = await openPage(
    await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    }),
    served.baseUrl,
  );
  const deck = page.locator("lf-deck");
  await deck.evaluate((node) => {
    scrollBy(0, node.getBoundingClientRect().bottom - 300);
  });
  await scrollSettled(page);
  const cdp = await openDevtools(page);

  await sendTouch(cdp, "touchStart", [{ x: 195, y: 280 }]);
  for (let y = 260; y > -220; y -= 20) {
    await sendTouch(cdp, "touchMove", [{ x: 195, y }]);
  }
  await sendTouch(cdp, "touchEnd", []);
  await scrollSettled(page);
  // Any of the deck left in the window would hold the page's place, and the next card's
  // height would move the words under it.
  expect(
    await deck.evaluate((node) => node.getBoundingClientRect().bottom),
  ).toBeLessThan(0);

  const reading = await page.evaluate(() => {
    const found = [...document.querySelectorAll("[id^=below-]")].find(
      (node) => node.getBoundingClientRect().top > 0,
    );
    if (!found) throw new Error("no visible paragraph below deck");
    return found.id;
  });
  const read = page.locator(`#${reading}`);
  const before = (await boxOf(read)).y;

  const answering = await openPage(await browser.newPage(), served.baseUrl);
  await answer(answering, "store-no");
  await openCard(page, "tall-ask");
  await waitForLanded(page);
  await scrollSettled(page);
  expect(Math.abs((await boxOf(read)).y - before)).toBeLessThanOrEqual(1);
});

test("a scroll as the card moves on keeps the page", async ({ page, serve }) => {
  const served = await serve(TALL_DECK_PAGE);
  await page.clock.install();
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.keyboard.press("q");
  await expect(page.locator("#store-ask")).toBeFocused();
  await holdDeckTransitions(page);
  await page.evaluate(() => {
    (window as DeckWindow).__wheeled = new Promise<Event>((resolve) => {
      addEventListener("wheel", resolve, { once: true, passive: true });
    });
  });
  await page.clock.pauseAt(Date.now() + 1_000);
  await page.keyboard.press("1");
  await page.mouse.wheel(0, -3000);
  await page.evaluate(() => (window as DeckWindow).__wheeled?.then(() => {}));
  await finishDeckTransitions(page);
  await page.clock.resume();
  await openCard(page, "tall-ask");
  await waitForLanded(page);
  await page.waitForFunction(
    () => !document.querySelector("lf-deck [data-lf-deck-settling]"),
  );
  // Firefox draws the wheel's scroll over several frames, which can outlast the landing.
  await scrollSettled(page);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("answering to a taller card keeps the page still when the deck is in view", async ({
  page,
  serve,
}) => {
  const served = await serve(TALL_DECK_PAGE);
  await openPage(page, served.url);
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.keyboard.press("q");
  await expect(page.locator("#store-ask")).toBeFocused();
  await page.waitForFunction(() => scrollY > 0);
  // Let q's landing glide settle before checking that answering adds no shift.
  await scrollSettled(page);

  const readBarPosition = () =>
    page.evaluate(() => {
      const bar = document.querySelector("lf-deck .lf-deck-bar");
      if (!bar) throw new Error("missing deck bar");
      return {
        y: Math.round(scrollY),
        top: Math.round(bar.getBoundingClientRect().top),
      };
    });

  const before = await readBarPosition();
  await page.evaluate(() => {
    const win = window as DeckWindow;
    win.__scrollMoved = [];
    window.addEventListener(
      "scroll",
      () => win.__scrollMoved?.push(Math.round(scrollY)),
      { passive: true },
    );
  });
  await page.keyboard.press("1");
  await openCard(page, "tall-ask");
  await expect(page.locator("#tall-ask")).toBeFocused();
  await waitForLanded(page);
  expect(await readBarPosition()).toEqual(before);
  expect(await page.evaluate(() => (window as DeckWindow).__scrollMoved)).toEqual([]);

  // Scrolling past the deck's top on a viewport shorter than the tall card and
  // answering brings the deck back to view.
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForFunction(() => {
    const deck = document.querySelector("lf-deck");
    return Boolean(deck && deck.getBoundingClientRect().top < 0);
  });
  await page.keyboard.press("1");
  await expect(page.locator(".lf-deck-again")).toBeFocused();
  await waitForLanded(page);
  await page.waitForFunction(() => {
    const deck = document.querySelector("lf-deck");
    return Boolean(deck && deck.getBoundingClientRect().top >= -1);
  });
});

test("each tap through a pass on a phone brings up the next question", async ({
  browser,
  serve,
}) => {
  const served = await serve(CATCH_UP_PAGE);
  const page = await openPage(
    await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    }),
    served.url,
  );
  for (let left = 7; left >= 1; left -= 1) {
    await page.locator(`${SHOWN} lf-option strong`).first().tap();
    const bar = page.locator("lf-deck .lf-deck-bar");
    await expect(bar).toContainText(
      left > 1 ? `${left - 1} left to answer` : "All 7 answered",
    );
    await waitForLanded(page);
    const shown = left > 1 ? `${SHOWN} :is(h2, hgroup)` : ".lf-deck-recap";
    await expect(page.locator(shown).first()).toBeInViewport({ ratio: 1 });
    await expect(page.locator("lf-deck [data-lf-deck-settling]")).toHaveCount(0);
  }
});

test("own words sent by a tap on a phone bring up the next question", async ({
  browser,
  serve,
}) => {
  const served = await serve(CATCH_UP_PAGE);
  const page = await openPage(
    await browser.newPage({
      viewport: { width: 390, height: 500 },
      hasTouch: true,
    }),
    served.url,
  );
  const question = page.locator(`${SHOWN} h2`).first();
  const asked = await question.innerText();
  const choice = page.locator(`${SHOWN} .lf-options-write`).first();
  await writeField(
    textField(choice, { name: "Something else", exact: true }),
    "By the stairs",
  );
  await expect(question).not.toBeInViewport();
  await sending(page, "the answer", () =>
    choice.getByRole("button", { name: "Answer", exact: true }).tap(),
  );
  await waitForLanded(page);
  await expect(question).not.toHaveText(asked);
  await expect(question).toBeInViewport({ ratio: 1 });
});

test("deck steps mirror Back and leave the outgoing card out of tab order", async ({
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await page.clock.install();
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.keyboard.press("q");
  await expect(page.locator("#store-ask")).toBeFocused();
  await holdDeckTransitions(page);

  async function frame(
    incoming: Locator,
    direction: 1 | -1,
  ): Promise<readonly [number, number, number, number, number, number]> {
    await waitForFlying(page);
    const [x, tilt, arriving, exitX, exitTilt, departing] = await incoming.evaluate(
      (cardEl): readonly [number, number, number, number, number, number] => {
        const deckEl = cardEl.closest("lf-deck");
        if (!deckEl) throw new Error("missing lf-deck");
        const leaving = [
          ...deckEl.querySelectorAll(
            ":scope > [data-lf-view][hidden], :scope > .lf-deck-end[hidden]",
          ),
        ].find((el) =>
          el
            .getAnimations()
            .some((a) => a.playState === "running" || a.playState === "paused"),
        );
        if (!leaving) throw new Error("no leaving card animation found");
        for (const animation of [
          ...cardEl.getAnimations(),
          ...leaving.getAnimations(),
        ]) {
          animation.pause();
          animation.currentTime = 45;
        }
        const style = getComputedStyle(cardEl);
        const exit = getComputedStyle(leaving);
        return [
          Number.parseFloat(style.translate),
          Number.parseFloat(style.rotate),
          Number(style.opacity),
          Number.parseFloat(exit.translate),
          Number.parseFloat(exit.rotate),
          Number(exit.opacity),
        ];
      },
    );
    expect(direction * x).toBeGreaterThan(0);
    expect(direction * tilt).toBeGreaterThan(0);
    expect(direction * exitX).toBeLessThan(0);
    expect(direction * exitTilt).toBeLessThan(0);
    expect(arriving).toBeGreaterThan(0);
    expect(arriving).toBeLessThan(1);
    expect(departing).toBeGreaterThan(0);
    expect(departing).toBeLessThan(1);
    return [
      direction * x,
      direction * tilt,
      arriving,
      -direction * exitX,
      -direction * exitTilt,
      departing,
    ];
  }

  async function settle(): Promise<void> {
    await finishDeckTransitions(page);
    await waitForLanded(page);
    // Start another deliberate step; rapid repeated navigation skips its motion.
    await page.clock.fastForward(1_000);
    // The deck hears its slide end from the finished transitions' events, or from
    // the cooldown the clock just ran, and draws the end of the move after that.
    await page.waitForFunction(
      () => !document.querySelector("lf-deck[data-lf-deck-moving]"),
    );
  }

  const store = page.locator("#store-ask");
  const beta = page.locator("#beta-ask");
  const deck = page.locator("lf-deck");
  // An author's own `display` on a card (such as `grid`) stays intact while open and
  // while exiting across both native `allow-discrete` and Firefox's leaving-display hold.
  await page.addStyleTag({ content: "#beta-ask { display: grid; }" });
  expect(await deck.evaluate((el) => getComputedStyle(el).overflow)).toBe("visible");
  await page.keyboard.press("ArrowRight");
  const forwardFrame = await frame(beta, 1);
  expect(
    await deck.evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.overflow, s.overflowClipMargin];
    }),
  ).toEqual(["clip", "12px"]);
  await settle();
  expect(await beta.evaluate((el) => getComputedStyle(el).display)).toBe("grid");
  expect(await deck.evaluate((el) => getComputedStyle(el).overflow)).toBe("visible");
  await page.keyboard.press("ArrowLeft");
  expect(await beta.evaluate((el) => getComputedStyle(el).display)).toBe("grid");
  expectFramesApprox(await frame(store, -1), forwardFrame);
  await settle();

  await page.keyboard.press("1");
  await expect(beta).toBeFocused();
  await waitForFlying(page);
  // During the 120 ms hold beat, the answered card stays opaque on top showing the
  // picked option highlighted and its siblings dimmed while the next card waits
  // transparent underneath.
  const beat = await page.evaluate(() => {
    const storeEl = document.querySelector("#store-ask");
    const betaEl = document.querySelector("#beta-ask");
    const yesEl = document.querySelector("#store-yes");
    const noEl = document.querySelector("#store-no");
    const writeEl = document.querySelector('#store-choice > [part~="write"]');
    if (!storeEl || !betaEl || !yesEl || !noEl || !writeEl) {
      throw new Error("missing deck card or option elements");
    }
    for (const el of [storeEl, betaEl, noEl, writeEl]) {
      for (const a of el.getAnimations()) {
        a.pause();
        a.currentTime = 45;
      }
    }
    const ss = getComputedStyle(storeEl);
    const bs = getComputedStyle(betaEl);
    return {
      storeZ: ss.zIndex,
      betaZ: bs.zIndex,
      storeOp: Number(ss.opacity),
      betaOp: Number(bs.opacity),
      yesSel: yesEl.hasAttribute("selected"),
      yesOp: Number(getComputedStyle(yesEl).opacity),
      noOp: Number(getComputedStyle(noEl).opacity),
      writeOp: Number(getComputedStyle(writeEl).opacity),
    };
  });
  expect(beat.storeZ).toBe("2");
  expect(beat.betaZ).toBe("1");
  expect(beat.storeOp).toBe(1);
  expect(beat.betaOp).toBe(0);
  expect(beat.yesSel).toBe(true);
  expect(beat.yesOp).toBe(1);
  expect(beat.noOp).toBeLessThan(0.8);
  expect(beat.writeOp).toBeLessThan(0.8);

  // Past the hold beat, the answered card deals off left on top while dissolving
  // cleanly as the next card rises into place underneath.
  const glide = await page.evaluate(() => {
    const storeEl = document.querySelector("#store-ask");
    const betaEl = document.querySelector("#beta-ask");
    if (!storeEl || !betaEl) throw new Error("missing deck cards");
    for (const el of [storeEl, betaEl]) {
      for (const a of el.getAnimations()) {
        a.pause();
        a.currentTime = 180;
      }
    }
    const ss = getComputedStyle(storeEl);
    const bs = getComputedStyle(betaEl);
    return {
      storeZ: ss.zIndex,
      exitX: Number.parseFloat(ss.translate),
      exitTilt: Number.parseFloat(ss.rotate),
      departing: Number(ss.opacity),
      arriving: Number(bs.opacity),
    };
  });
  expect(glide.storeZ).toBe("2");
  expect(glide.exitX).toBeLessThan(0);
  expect(glide.exitTilt).toBeLessThan(0);
  expect(glide.departing).toBeGreaterThan(0);
  expect(glide.departing).toBeLessThan(1);
  expect(glide.arriving).toBeGreaterThan(0);
  expect(glide.arriving).toBeLessThan(1);

  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("lf-deck .lf-deck-forward")).toBeFocused();
  await settle();
  await expect(store).toBeHidden();
  await expect(store).toHaveAttribute("inert", "");
  // Once settled, the answered attribute clears so a touch drag on the landed card
  // springs back immediately with both translate and rotate rather than hanging on
  // the answer-beat delay.
  await expect(deck).not.toHaveAttribute("data-lf-deck-answered", "");
  const settledTransition = await beta.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      properties: style.transitionProperty.split(",").map((s) => s.trim()),
      delays: style.transitionDelay.split(",").map((s) => Number.parseFloat(s)),
    };
  });
  expect(settledTransition.properties).toContain("translate");
  expect(settledTransition.properties).toContain("rotate");
  expect(settledTransition.delays.every((d) => d === 0)).toBe(true);

  // The recap occupies the same place as a card at the end of a pass.
  await page.keyboard.press("ArrowRight");
  expectFramesApprox(await frame(page.locator("#notes-ask"), 1), forwardFrame);
  await settle();
  await page.keyboard.press("ArrowRight");
  const recap = page.locator(".lf-deck-end");
  await expect(recap).toBeVisible();
  expectFramesApprox(await frame(recap, 1), forwardFrame);
  await settle();
  await page.keyboard.press("ArrowLeft");
  expectFramesApprox(await frame(page.locator("#notes-ask"), -1), forwardFrame);
  await settle();
});

test("revealing a third card during exit keeps the revealed card", async ({
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const cardA = page.locator("#store-ask");
  const cardB = page.locator("#beta-ask");
  const cardC = page.locator("#notes-ask");
  await expect(cardA).toBeVisible();
  await expect(cardB).toBeHidden();
  await expect(cardC).toBeHidden();

  await holdDeckTransitions(page);
  await page.locator("lf-deck .lf-deck-forward").click();
  await waitForFlying(page);
  await expect(cardA).toHaveAttribute("hidden", "");
  await expect(cardA).toHaveAttribute("inert", "");
  await expect(cardA).toBeVisible();
  await expect(cardB).toBeVisible();

  // Authoritatively reveal card C while A -> B exit is held mid-flight.
  await revealingInPage.call("revealHeld", page.locator("#notes-ask-h"));
  await expect(cardC).toBeVisible();
  await expect(cardA).toBeHidden();
  await expect(cardB).toBeHidden();
  await expect(cardA).toHaveAttribute("inert", "");
  await expect(cardB).toHaveAttribute("inert", "");
  await expect(cardC).not.toHaveAttribute("inert", "");
  await waitForLanded(page);
  await openCard(page, "notes-ask");
});

test(
  "the link of a title that slides in under the pointer stands before it",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(DECK_PAGE);
    await openPage(page, served.baseUrl);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator("#store-ask-h").click();
    await page.evaluate(() => {
      const deck = document.querySelector("lf-deck");
      if (!deck) throw new Error("missing lf-deck");
      deck.addEventListener("transitionrun", ({ target }) => {
        if (!(target instanceof Element) || target.parentElement !== deck) return;
        for (const slide of target.getAnimations()) {
          slide.pause();
          const duration = slide.effect?.getTiming().duration;
          if (typeof duration === "number") {
            slide.currentTime = duration * 0.5;
          }
        }
      });
    });
    await page.keyboard.press("ArrowRight");
    await waitForFlying(page);
    const title = page.locator("#beta-ask-h");
    const slidingBox = await boxOf(title);
    await page.mouse.move(
      Math.max(slidingBox.x, 0) + 20,
      slidingBox.y + slidingBox.height / 2,
    );
    const link = page.locator(".lf-chrome .lf-heading-link");
    await expect(link).toHaveCount(1);
    await rendered(page);
    await finishDeckTransitions(page);
    await waitForLanded(page);

    const landedBox = await boxOf(title);
    await page.mouse.move(landedBox.x + 24, landedBox.y + landedBox.height / 2);
    await rendered(page);
    const stands = await boxOf(link);
    expect(stands.x + stands.width).toBeLessThanOrEqual(landedBox.x + 1);
    const middle = stands.y + stands.height / 2;
    expect(
      Math.abs(middle - (landedBox.y + landedBox.height / 2)),
    ).toBeLessThanOrEqual(3);
  },
);

test("a swipe stays held until the fingers lift, including on read-only text", async ({
  browser,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  const page = await openPage(
    await browser.newPage({
      hasTouch: true,
      viewport: { width: 900, height: 800 },
    }),
    served.url,
  );
  await openCard(page, "store-ask");
  const cdp = await openDevtools(page);
  const box = await boxOf(page.locator("#store-ask-h"));
  const x = box.x + 20;
  const y = box.y + box.height / 2;

  async function swipe(): Promise<void> {
    await sendTouch(cdp, "touchStart", [{ x, y, id: 0 }]);
    await sendTouch(cdp, "touchMove", [{ x: x + 15, y, id: 0 }]);
    await sendTouch(cdp, "touchMove", [{ x: x + 30, y, id: 0 }]);
    await gesturesInPage.waitFor("dragIsHeld", page);
  }

  await test.step("single-finger hold and release", async () => {
    await swipe();
    await sendTouch(cdp, "touchEnd", []);
    await gesturesInPage.waitFor("dragIsReleased", page);
  });

  await test.step("second finger landing mid-swipe leaves swipe to first", async () => {
    await swipe();
    await sendTouch(cdp, "touchStart", [
      { x: x + 30, y, id: 0 },
      { x: x + 80, y: y + 2, id: 1 },
    ]);
    await sendTouch(cdp, "touchEnd", []);
    await gesturesInPage.waitFor("dragIsReleased", page);
    expect(await readOpenCard(page)).toBe("store-ask");
    expect(
      await page.evaluate(
        () =>
          (document.querySelector("#store-ask") as HTMLElement | null)?.style
            .translate ?? null,
      ),
    ).toBe("");
  });

  await test.step("swipe begun on contenteditable='false' text holds the card", async () => {
    await page.evaluate(() => {
      document
        .querySelector("#store-ask-h")
        ?.setAttribute("contenteditable", "false");
    });
    await swipe();
    await sendTouch(cdp, "touchEnd", []);
    await gesturesInPage.waitFor("dragIsReleased", page);
  });
});

test("two fingers zoom the open card", async ({ browser, serve }) => {
  const served = await serve(DECK_PAGE);
  const page = await openPage(
    await browser.newPage({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 844 },
    }),
    served.url,
  );
  await openCard(page, "store-ask");
  const cdp = await openDevtools(page);
  const box = await boxOf(page.locator("#store-ask-h"));
  const x = 195;
  const y = box.y + box.height / 2;
  for (const half of [30, 40, 60, 80, 100, 120] as const) {
    await sendTouch(cdp, half === 30 ? "touchStart" : "touchMove", [
      { x: x - half, y, id: 0 },
      { x: x + half, y, id: 1 },
    ]);
  }
  await sendTouch(cdp, "touchEnd", []);
  await page.waitForFunction(() => (visualViewport?.scale ?? 1) > 1.5);
  expect(await readOpenCard(page)).toBe("store-ask");
  expect(
    await page.evaluate(
      () =>
        (document.querySelector("#store-ask") as HTMLElement | null)?.style.translate ??
        null,
    ),
  ).toBe("");
});

test("a flick sends the card where a slow drag as short settles back", async ({
  browser,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  const page = await openPage(
    await browser.newPage({
      hasTouch: true,
      viewport: { width: 900, height: 800 },
    }),
    served.url,
  );
  await openCard(page, "store-ask");
  const cdp = await openDevtools(page);
  const box = await boxOf(page.locator("#store-ask-h"));
  const x = box.x + 200;
  const y = box.y + box.height / 2;

  async function drag(rest: number, seconds: number): Promise<void> {
    const start = Date.now() / 1_000;
    const steps: readonly (readonly ["touchStart" | "touchMove", number, number])[] = [
      ["touchStart", 0, 0],
      ["touchMove", -15, rest + seconds / 2],
      ["touchMove", -30, rest + seconds],
    ];
    for (const [kind, dx, at] of steps) {
      await sendTouch(cdp, kind, [{ x: x + dx, y, id: 0 }], start + at);
    }
    await gesturesInPage.waitFor("dragIsHeld", page);
    await sendTouch(cdp, "touchEnd", [], start + rest + seconds);
    await gesturesInPage.waitFor("dragIsReleased", page);
  }

  await drag(0, 1);
  expect(await readOpenCard(page)).toBe("store-ask");

  // On a committed flick, the leaving card's exit transitions start from its dragged
  // coordinates (-30px, -1deg) rather than snapping back to 0 first.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await holdDeckTransitions(page);
  await drag(1, 0.05);
  await page.waitForFunction(
    (sel) => (document.querySelector(sel)?.id ?? null) !== "store-ask",
    SHOWN,
  );
  await waitForFlying(page);
  const exitStart = await page.evaluate(() => {
    const store = document.querySelector("#store-ask");
    if (!store) throw new Error("missing #store-ask");
    const byProp = Object.fromEntries(
      store
        .getAnimations()
        .filter((a): a is CSSTransition => a instanceof CSSTransition)
        .map((a) => {
          const first = (a.effect as KeyframeEffect | null)?.getKeyframes()[0];
          return [a.transitionProperty, String(first?.[a.transitionProperty] ?? "")];
        }),
    );
    return {
      x: Number.parseFloat(byProp["translate"] ?? ""),
      tilt: Number.parseFloat(byProp["rotate"] ?? ""),
    };
  });
  expect(exitStart.x).toBeLessThanOrEqual(-20);
  expect(exitStart.tilt).toBeLessThan(0);
  await finishDeckTransitions(page);
  await waitForLanded(page);
});

test("a swipe on a nested deck moves that deck alone", async ({ browser, serve }) => {
  const nested = leafPage(
    "Nested decks",
    '<h1>Nested decks</h1><lf-deck id="outer">' +
      '<section id="outer-one"><h3 id="outer-one-h">Inside</h3>' +
      '<lf-deck id="inner">' +
      card("in-store", "Keep Redis?") +
      card("in-beta", "Ship the beta?") +
      "</lf-deck></section>" +
      card("outer-two", "Post the notes?") +
      "</lf-deck>",
  );
  const served = await serve(nested);
  const page = await openPage(
    await browser.newPage({
      hasTouch: true,
      viewport: { width: 900, height: 800 },
    }),
    served.url,
  );
  const shownIn = (deckId: string) =>
    page.evaluate(
      (id) =>
        document.querySelector(`#${id} > [data-lf-view]:not([hidden])`)?.id ?? null,
      deckId,
    );

  await page.waitForFunction(
    () =>
      (document.querySelector("#inner > [data-lf-view]:not([hidden])")?.id ?? null) ===
      "in-store-ask",
  );
  expect(await shownIn("outer")).toBe("outer-one");

  const cdp = await openDevtools(page);
  const box = await boxOf(page.locator("#in-store-ask-h"));
  const x = box.x + 200;
  const y = box.y + box.height / 2;
  // A flick after the finger rests a second sends a card on (as the flick test above).
  const start = Date.now() / 1_000;
  for (const [kind, dx, at] of [
    ["touchStart", 0, 0],
    ["touchMove", -15, 1.025],
    ["touchMove", -30, 1.05],
  ] as const) {
    await sendTouch(cdp, kind, [{ x: x + dx, y, id: 0 }], start + at);
  }
  await gesturesInPage.waitFor("dragIsHeld", page);
  await sendTouch(cdp, "touchEnd", [], start + 1.05);
  await gesturesInPage.waitFor("dragIsReleased", page);
  await page.waitForFunction(
    () =>
      (document.querySelector("#inner > [data-lf-view]:not([hidden])")?.id ?? null) !==
      "in-store-ask",
  );
  await waitForLanded(page);
  expect(await shownIn("outer")).toBe("outer-one");
});

for (const boxKind of ["pre", "table"] as const) {
  for (const fits of [true, false] as const) {
    test(`a ${boxKind} in a card takes a sideways drag only where it scrolls (${fits ? "fits" : "overflows"})`, async ({
      browser,
      serve,
    }) => {
      const words = fits ? "redis" : "redis".repeat(40);
      const markup =
        boxKind === "pre"
          ? `<pre id="box" style="white-space: pre"><code>${words}</code></pre>`
          : `<table id="box"><tr><td>Store</td><td style="white-space: nowrap">${words}</td></tr></table>`;
      const served = await serve(
        leafPage(
          "A box in a card",
          '<h1>A box in a card</h1><lf-deck id="deck">' +
            card("store", "Keep Redis?").replace("</h3>", `</h3>${markup}`) +
            card("beta", "Ship the beta?") +
            "</lf-deck>",
        ),
      );
      const page = await openPage(
        await browser.newPage({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        }),
        served.url,
      );
      await openCard(page, "store-ask");
      await waitForLanded(page);
      const steps = await page.evaluate(() => history.length);
      const at = await boxOf(page.locator("#box"));
      const x = Math.min(at.x + at.width, 370) - 20;
      const y = at.y + at.height / 2;
      const cdp = await openDevtools(page);
      for (let dx = 0; dx > -201; dx -= 20) {
        await sendTouch(cdp, dx === 0 ? "touchStart" : "touchMove", [
          { x: x + dx, y, id: 0 },
        ]);
      }
      await sendTouch(cdp, "touchEnd", []);
      if (fits) {
        await openCard(page, "beta-ask");
        await expect(page.locator("#beta-ask")).toBeVisible();
        await waitForLanded(page);
        expect(await page.evaluate(() => history.length)).toBe(steps);
      } else {
        await page.waitForFunction(() => {
          const el = document.querySelector("#box");
          return Boolean(el && el.scrollLeft > 0);
        });
        await rendered(page);
        expect(await readOpenCard(page)).toBe("store-ask");
      }
    });
  }
}

test("rapid repeated steps land without trailing motion", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Rapid deck steps",
      '<lf-deck id="deck">' +
        card("one", "First?") +
        card("two", "Second?") +
        card("three", "Third?") +
        card("four", "Fourth?") +
        "</lf-deck>",
    ),
  );
  await page.clock.install();
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openCard(page, "one-ask");
  await waitForLanded(page);
  await page.evaluate(() => {
    const win = window as DeckWindow;
    win.__lfDeckAnimStarts = 0;
    const deck = document.querySelector("lf-deck");
    if (!deck) throw new Error("missing lf-deck");
    deck.addEventListener("transitionrun", (event) => {
      if (event.target instanceof Element && event.target.parentElement === deck) {
        win.__lfDeckAnimStarts = (win.__lfDeckAnimStarts ?? 0) + 1;
      }
    });
  });

  await page.clock.pauseAt(Date.now() + 1_000);
  await page.locator(".lf-deck-forward").click();
  await openCard(page, "two-ask");
  await page.waitForFunction(() => ((window as DeckWindow).__lfDeckAnimStarts ?? 0) > 0);
  await waitForLanded(page);
  const afterFirst = await page.evaluate(
    () => (window as DeckWindow).__lfDeckAnimStarts ?? 0,
  );
  expect(afterFirst).toBeGreaterThan(0);

  // Step within RAPID_MS (220 ms) on the controlled clock: lands without motion.
  await page.clock.runFor(100);
  await page.keyboard.press("Enter");
  await openCard(page, "three-ask");
  await waitForLanded(page);
  expect(
    await page.evaluate(() => (window as DeckWindow).__lfDeckAnimStarts ?? 0),
  ).toBe(afterFirst);

  // Past RAPID_MS, a deliberate step animates again.
  await page.clock.runFor(450);
  await page.keyboard.press("Enter");
  await openCard(page, "four-ask");
  await page.waitForFunction(
    (before) => ((window as DeckWindow).__lfDeckAnimStarts ?? 0) > before,
    afterFirst,
  );
  await waitForLanded(page);
  expect(
    await page.evaluate(() => (window as DeckWindow).__lfDeckAnimStarts ?? 0),
  ).toBeGreaterThan(afterFirst);
  await page.clock.resume();
});

test("chrome reseats cleanly after a deck card slides", async ({ page, serve }) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.keyboard.press("q");
  await expect(page.locator("#store-ask")).toBeFocused();
  await page.waitForSelector(".lf-anchored-comment-box[data-lf-placement]");
  const boxX = await page.evaluate(() => {
    const box = document.querySelector(".lf-anchored-comment-box");
    if (!box) throw new Error("missing anchored comment box");
    return Math.round(box.getBoundingClientRect().left);
  });

  await holdDeckTransitions(page);
  await page.keyboard.press("ArrowRight");
  await openCard(page, "beta-ask");
  await waitForFlying(page);
  await finishDeckTransitions(page);
  await waitForLanded(page);
  // The box first seats against the arriving card's start-of-slide transform, and
  // the `lf-layout` the landing sends seats it again a frame later, at the same
  // anchor. So the read waits for the resting seat rather than for the anchor, which
  // the first seat already names.
  await page.waitForFunction((expectedX) => {
    const box = document.querySelector(".lf-anchored-comment-box");
    const beta = document.querySelector("#beta-ask");
    if (!box || !beta) return false;
    const betaAnchor = getComputedStyle(beta).anchorName;
    return (
      Boolean(betaAnchor && betaAnchor !== "none") &&
      getComputedStyle(box).positionAnchor === betaAnchor &&
      box.hasAttribute("data-lf-placement") &&
      Math.abs(Math.round(box.getBoundingClientRect().left) - expectedX) <= 1
    );
  }, boxX);
});
