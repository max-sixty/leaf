/** Deck transitions, scroll stability during motion, chrome reseating, touch swipes,
 *  pinch-zoom, and phone pass walkthroughs. */
import fs from "node:fs";
import path from "node:path";
import type { CDPSession, Locator, Page } from "playwright/test";
import type * as Gestures from "../../../in_page/gestures.ts";
import type * as Revealing from "../../../in_page/revealing.ts";
import {
  boxOf,
  dispatchTouch,
  openDevtools,
  textField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  holdRoutes,
  openPage,
  rendered,
  roundTrip,
  scrollSettled,
  sending,
} from "../../harness/waits.ts";
import {
  card,
  DECK_PAGE,
  type DeckWindow,
  finishDeckTransitions,
  holdDeckTransitions,
  openCard,
  SHOWN,
  TALL_DECK_PAGE,
  waitForFlying,
  waitForLanded,
} from "./deck-helpers.ts";

test.use({ watchShifts: false });

const gesturesInPage = inPage<typeof Gestures>("tests/in_page/gestures.js");
const revealingInPage = inPage<typeof Revealing>("tests/in_page/revealing.js");

const CATCH_UP_PAGE = fs.readFileSync(
  path.join(REPO_ROOT, "examples", "catch-up.html"),
  "utf8",
);

const PHONE = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
};
const TOUCH = { viewport: { width: 900, height: 800 }, hasTouch: true };

/** Drag 30px over `seconds`, left unless `way` is 1, once the finger has rested for
 *  `rest`, and lift. Each touch carries its own time, so the machine's speed decides no
 *  flick. */
async function drag(
  page: Page,
  cdp: CDPSession,
  title: Locator,
  rest: number,
  seconds: number,
  way: 1 | -1 = -1,
): Promise<void> {
  const box = await boxOf(title);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const start = Date.now() / 1_000;
  const end = start + rest + seconds;
  await dispatchTouch(cdp, "touchStart", [[x, y]], start);
  await dispatchTouch(cdp, "touchMove", [[x + way * 15, y]], end - seconds / 2);
  await dispatchTouch(cdp, "touchMove", [[x + way * 30, y]], end);
  await gesturesInPage.waitFor("dragIsHeld", page);
  await dispatchTouch(cdp, "touchEnd", [], end);
  await gesturesInPage.waitFor("dragIsReleased", page);
}

test("an answer read back late moves the card and not the page", async ({
  page,
  serve,
}) => {
  const served = await serve(TALL_DECK_PAGE);
  await openPage(page, served.url);
  await openCard(page, "store-ask");

  await holdRoutes(page, "**/api/event", async (held) => {
    await page.locator("#store-yes").click();
    await held;
    await page.mouse.wheel(0, -2000);
    await page.waitForFunction(() => scrollY === 0);
    // The user has turned to another window, so the answer is no longer their latest gesture.
    await page.evaluate(() => {
      Document.prototype.hasFocus = () => false;
    });
  });
  await roundTrip(page);
  await openCard(page, "tall-ask");
  await waitForLanded(page);
  expect(await page.evaluate(() => scrollY)).toBe(0);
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
      const bar = document.querySelector("lf-deck .lf-deck-bar")!;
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
    // A layout read on every frame of the slide, as any script on the page may make,
    // lets Firefox count each fraction a sliding card moves as a scroll anchoring
    // adjustment and turn anchoring off for the page, which the browser watch reports.
    const cards = document.querySelectorAll("lf-deck > [data-lf-view]");
    const until = performance.now() + 3_000;
    const readEachFrame = (now: number) => {
      for (const card of cards) card.getBoundingClientRect();
      if (now < until) requestAnimationFrame(readEachFrame);
    };
    requestAnimationFrame(readEachFrame);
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
  await page.waitForFunction(
    () => document.querySelector("lf-deck")!.getBoundingClientRect().top < 0,
  );
  await page.keyboard.press("1");
  await expect(page.locator(".lf-deck-again")).toBeFocused();
  await waitForLanded(page);
  await page.waitForFunction(
    () => document.querySelector("lf-deck")!.getBoundingClientRect().top >= -1,
  );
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

  /** How far along `direction` the arriving card and the leaving one stand, how much each
   *  tilts and how opaque it is, 45 ms into the move. */
  async function frame(incoming: Locator, direction: 1 | -1): Promise<number[]> {
    await waitForFlying(page);
    return incoming.evaluate((arriving, direction) => {
      const leaving = [...arriving.parentElement!.children].find(
        (el) => el.hasAttribute("hidden") && el.getAnimations().length > 0,
      )!;
      for (const animation of [
        ...arriving.getAnimations(),
        ...leaving.getAnimations(),
      ]) {
        animation.pause();
        animation.currentTime = 45;
      }
      const style = getComputedStyle(arriving);
      const exit = getComputedStyle(leaving);
      return [
        direction * Number.parseFloat(style.translate),
        direction * Number.parseFloat(style.rotate),
        Number(style.opacity),
        -direction * Number.parseFloat(exit.translate),
        -direction * Number.parseFloat(exit.rotate),
        Number(exit.opacity),
      ];
    }, direction);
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
  const forward = await frame(beta, 1);
  for (const value of forward) expect(value).toBeGreaterThan(0);
  expect(forward[2]).toBeLessThan(1);
  expect(forward[5]).toBeLessThan(1);
  const mirrored = forward.map((value) => expect.closeTo(value, 5));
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
  expect(await frame(store, -1)).toEqual(mirrored);
  await settle();

  await page.keyboard.press("1");
  await expect(beta).toBeFocused();
  await waitForFlying(page);
  // During the 120 ms hold beat, the answered card stays opaque on top showing the
  // picked option highlighted and its siblings dimmed while the next card waits
  // transparent underneath.
  const beat = await page.evaluate(() => {
    const storeEl = document.querySelector("#store-ask")!;
    const betaEl = document.querySelector("#beta-ask")!;
    const yesEl = document.querySelector("#store-yes")!;
    const noEl = document.querySelector("#store-no")!;
    const writeEl = document.querySelector('#store-choice > [part~="write"]')!;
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
  expect(beat).toMatchObject({
    storeZ: "2",
    betaZ: "1",
    storeOp: 1,
    betaOp: 0,
    yesSel: true,
    yesOp: 1,
  });
  expect(beat.noOp).toBeLessThan(0.8);
  expect(beat.writeOp).toBeLessThan(0.8);

  // Past the hold beat, the answered card deals off left on top while dissolving
  // cleanly as the next card rises into place underneath.
  const glide = await page.evaluate(() => {
    const storeEl = document.querySelector("#store-ask")!;
    const betaEl = document.querySelector("#beta-ask")!;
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
  expect(await frame(page.locator("#notes-ask"), 1)).toEqual(mirrored);
  await settle();
  await page.keyboard.press("ArrowRight");
  const recap = page.locator(".lf-deck-end");
  await expect(recap).toBeVisible();
  expect(await frame(recap, 1)).toEqual(mirrored);
  await settle();
  await page.keyboard.press("ArrowLeft");
  expect(await frame(page.locator("#notes-ask"), -1)).toEqual(mirrored);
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
    await page.locator("lf-deck").evaluate((deck) => {
      deck.addEventListener("transitionrun", ({ target }) => {
        if (!(target instanceof Element) || target.parentElement !== deck) return;
        for (const slide of target.getAnimations()) {
          slide.pause();
          slide.currentTime = Number(slide.effect!.getTiming().duration) * 0.5;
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
    expect(Math.abs(middle - (landedBox.y + landedBox.height / 2))).toBeLessThanOrEqual(
      3,
    );
  },
);

test("a swipe stays held until the fingers lift, including on read-only text", async ({
  browser,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  const page = await openPage(await browser.newPage(TOUCH), served.url);
  await openCard(page, "store-ask");
  const cdp = await openDevtools(page);
  const store = page.locator("#store-ask");
  const box = await boxOf(page.locator("#store-ask-h"));
  const x = box.x + 20;
  const y = box.y + box.height / 2;

  async function swipe(): Promise<void> {
    await dispatchTouch(cdp, "touchStart", [[x, y]]);
    await dispatchTouch(cdp, "touchMove", [[x + 15, y]]);
    await dispatchTouch(cdp, "touchMove", [[x + 30, y]]);
    await gesturesInPage.waitFor("dragIsHeld", page);
  }

  await test.step("single-finger hold and release", async () => {
    await swipe();
    await dispatchTouch(cdp, "touchEnd", []);
    await gesturesInPage.waitFor("dragIsReleased", page);
  });

  await test.step("second finger landing mid-swipe leaves swipe to first", async () => {
    await swipe();
    await dispatchTouch(cdp, "touchStart", [
      [x + 30, y],
      [x + 80, y + 2],
    ]);
    await dispatchTouch(cdp, "touchEnd", []);
    await gesturesInPage.waitFor("dragIsReleased", page);
    expect(await page.locator(SHOWN).getAttribute("id")).toBe("store-ask");
    expect(await store.evaluate((el) => el.style.translate)).toBe("");
  });

  await test.step("swipe begun on contenteditable='false' text holds the card", async () => {
    await page.locator("#store-ask-h").evaluate((title) => {
      title.setAttribute("contenteditable", "false");
    });
    await swipe();
    await dispatchTouch(cdp, "touchEnd", []);
    await gesturesInPage.waitFor("dragIsReleased", page);
  });
});

test("two fingers zoom the open card", async ({ browser, serve }) => {
  const served = await serve(DECK_PAGE);
  const page = await openPage(await browser.newPage(PHONE), served.url);
  await openCard(page, "store-ask");
  const cdp = await openDevtools(page);
  const box = await boxOf(page.locator("#store-ask-h"));
  const x = 195;
  const y = box.y + box.height / 2;
  for (const half of [30, 40, 60, 80, 100, 120] as const) {
    await dispatchTouch(cdp, half === 30 ? "touchStart" : "touchMove", [
      [x - half, y],
      [x + half, y],
    ]);
  }
  await dispatchTouch(cdp, "touchEnd", []);
  await page.waitForFunction(() => (visualViewport?.scale ?? 1) > 1.5);
  expect(await page.locator(SHOWN).getAttribute("id")).toBe("store-ask");
  expect(await page.locator("#store-ask").evaluate((el) => el.style.translate)).toBe(
    "",
  );
});

test("a flick sends the card where a slow drag as short settles back", async ({
  browser,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  const page = await openPage(await browser.newPage(TOUCH), served.url);
  await openCard(page, "store-ask");
  const cdp = await openDevtools(page);
  const title = page.locator("#store-ask-h");

  await drag(page, cdp, title, 0, 1);
  expect(await page.locator(SHOWN).getAttribute("id")).toBe("store-ask");

  // On a committed flick, the leaving card's exit transitions start from its dragged
  // coordinates (-30px, -1deg) rather than snapping back to 0 first.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await holdDeckTransitions(page);
  await drag(page, cdp, title, 1, 0.05);
  await openCard(page, "beta-ask");
  await waitForFlying(page);
  const exitStart = await page.locator("#store-ask").evaluate((store) => {
    const from = (property: string) => {
      const slide = store
        .getAnimations()
        .find((a) => a instanceof CSSTransition && a.transitionProperty === property);
      return Number.parseFloat(
        String((slide!.effect as KeyframeEffect).getKeyframes()[0]![property]),
      );
    };
    return { x: from("translate"), tilt: from("rotate") };
  });
  expect(exitStart.x).toBeLessThanOrEqual(-20);
  expect(exitStart.tilt).toBeLessThan(0);
  await finishDeckTransitions(page);
  await waitForLanded(page);
});

for (const dir of ["ltr", "rtl"] as const) {
  test(`a swipe steps the way the card is drawn (${dir})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      DECK_PAGE.replace('id="deck"', `id="deck" dir="${dir}"`),
    );
    const page = await openPage(await browser.newPage(TOUCH), served.url);
    const cdp = await openDevtools(page);
    const back = dir === "ltr" ? 1 : -1;
    const on = back === 1 ? -1 : 1;
    const flick = (name: string, way: 1 | -1) =>
      drag(page, cdp, page.locator(`#${name}-ask-h`), 0, 0.05, way);

    await openCard(page, "store-ask");
    await flick("store", back);
    await openCard(page, "store-ask");

    await sending(page, "the answer", () => page.locator("#store-yes").click());
    await openCard(page, "beta-ask");
    await waitForLanded(page);
    await flick("beta", back);
    await openCard(page, "store-ask");
    await waitForLanded(page);
    await flick("store", back);
    await openCard(page, "store-ask");
    await flick("store", on);
    await openCard(page, "beta-ask");

    // The Summary after the last card is swiped as a card is.
    await waitForLanded(page);
    await flick("beta", on);
    await openCard(page, "notes-ask");
    await waitForLanded(page);
    await flick("notes", on);
    const summary = page.locator(".lf-deck-end");
    await expect(page.locator(SHOWN)).toHaveCount(0);
    await waitForLanded(page);
    await drag(page, cdp, summary.locator("p"), 0, 0.05, on);
    await expect(page.locator(SHOWN)).toHaveCount(0);
    await expect(summary).toBeVisible();
    await drag(page, cdp, summary.locator("p"), 0, 0.05, back);
    await openCard(page, "notes-ask");
  });
}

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
  const page = await openPage(await browser.newPage(TOUCH), served.url);
  const inner = page.locator("#inner > [data-lf-view]:not([hidden])");
  const outer = page.locator("#outer > [data-lf-view]:not([hidden])");
  await expect(inner).toHaveId("in-store-ask");
  expect(await outer.getAttribute("id")).toBe("outer-one");

  await drag(page, await openDevtools(page), page.locator("#in-store-ask-h"), 1, 0.05);
  await expect(inner).toHaveId("in-beta-ask");
  await waitForLanded(page);
  expect(await outer.getAttribute("id")).toBe("outer-one");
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
            card("store", "Keep Redis?", markup) +
            card("beta", "Ship the beta?") +
            "</lf-deck>",
        ),
      );
      const page = await openPage(await browser.newPage(PHONE), served.url);
      await openCard(page, "store-ask");
      await waitForLanded(page);
      const steps = await page.evaluate(() => history.length);
      const at = await boxOf(page.locator("#box"));
      const x = Math.min(at.x + at.width, 370) - 20;
      const y = at.y + at.height / 2;
      const cdp = await openDevtools(page);
      for (let dx = 0; dx > -201; dx -= 20) {
        await dispatchTouch(cdp, dx ? "touchMove" : "touchStart", [[x + dx, y]]);
      }
      await dispatchTouch(cdp, "touchEnd", []);
      if (fits) {
        await openCard(page, "beta-ask");
        await expect(page.locator("#beta-ask")).toBeVisible();
        await waitForLanded(page);
        expect(await page.evaluate(() => history.length)).toBe(steps);
      } else {
        await page.waitForFunction(
          () => document.querySelector("#box")!.scrollLeft > 0,
        );
        await rendered(page);
        expect(await page.locator(SHOWN).getAttribute("id")).toBe("store-ask");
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
  await page.locator("lf-deck").evaluate((deck) => {
    const win = window as DeckWindow;
    win.__lfDeckAnimStarts = 0;
    deck.addEventListener("transitionrun", ({ target }) => {
      if (target instanceof Element && target.parentElement === deck) {
        win.__lfDeckAnimStarts! += 1;
      }
    });
  });
  const starts = () => page.evaluate(() => (window as DeckWindow).__lfDeckAnimStarts!);

  await page.clock.pauseAt(Date.now() + 1_000);
  await page.locator(".lf-deck-forward").click();
  await openCard(page, "two-ask");
  await expect.poll(starts).toBeGreaterThan(0);
  await waitForLanded(page);
  const afterFirst = await starts();

  // Step within RAPID_MS (220 ms) on the controlled clock: lands without motion.
  await page.clock.runFor(100);
  await page.keyboard.press("Enter");
  await openCard(page, "three-ask");
  await waitForLanded(page);
  expect(await starts()).toBe(afterFirst);

  // Past RAPID_MS, a deliberate step animates again.
  await page.clock.runFor(450);
  await page.keyboard.press("Enter");
  await openCard(page, "four-ask");
  await expect.poll(starts).toBeGreaterThan(afterFirst);
  await waitForLanded(page);
  await page.clock.resume();
});

test("chrome reseats cleanly after a deck card slides", async ({ page, serve }) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.keyboard.press("q");
  await expect(page.locator("#store-ask")).toBeFocused();
  const seated = page.locator(".lf-anchored-comment-box[data-lf-placement]");
  await page.keyboard.press("c");
  const boxX = Math.round((await boxOf(seated)).x);
  await page.keyboard.press("Escape");
  await expect(page.locator("#store-ask")).toBeFocused();
  await expect(seated).toHaveCount(0);

  await holdDeckTransitions(page);
  await page.keyboard.press("ArrowRight");
  await openCard(page, "beta-ask");
  await waitForFlying(page);
  await page.keyboard.press("c");
  await finishDeckTransitions(page);
  await waitForLanded(page);
  // The box opened mid-slide first seats against the arriving card's start-of-slide
  // transform, and the `lf-layout` the landing sends seats it again a frame later, at
  // the same anchor. So the read waits for the landed seat rather than for the anchor,
  // which the first seat already names.
  await page.waitForFunction((expectedX) => {
    const box = document.querySelector(".lf-anchored-comment-box")!;
    const betaAnchor = getComputedStyle(
      document.querySelector("#beta-ask")!,
    ).anchorName;
    return (
      Boolean(betaAnchor && betaAnchor !== "none") &&
      getComputedStyle(box).positionAnchor === betaAnchor &&
      box.hasAttribute("data-lf-placement") &&
      Math.abs(Math.round(box.getBoundingClientRect().left) - expectedX) <= 1
    );
  }, boxX);
});
