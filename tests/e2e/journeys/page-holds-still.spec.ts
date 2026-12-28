/** The page holds still under the user's aim (browser/AGENTS.md): wherever the user is, a
 *  change they didn't make leaves what they are reading, pointing at or typing into where
 *  it stood.
 *
 *  The cases are generated from two lists, `PLACES` (where the user is, and the box that
 *  marks it) and `CHANGES` (what arrives), crossed wherever the change can reach the
 *  place: a place names what stands around it (`Place.around`) and a change acts on one of
 *  those. Each case, in Chromium and, where the place or the change asks for it, in
 *  Firefox (`Place.engines`, `Change.firefox`), puts the user there, takes where the box
 *  stands, makes the change, waits for the page to show it and settle, and reads the box
 *  again. Between those readings it reads the box after every frame renders, so a move the
 *  page paints and then takes back fails too, and so does a frame without the box.
 *
 *  Where the user's own act or the change's own result moves the place, its descriptor
 *  says how, and frames are held to that alone: the user's own scroll keeps the place on
 *  its path to the scroll's goal (`Place.scrolls`), a new thread drawn at once above it
 *  moves it by what the thread adds (what `Change.make` returns), and the dial's glide is
 *  passed over until it ends (`turn`). A case that moves is expected to fail only at the
 *  verdict on where the place stood: one the runtime gets wrong (`MOVES_ON_MAIN`), or one
 *  where a rule the user chose moves the place (`MOVES_BY_CHOICE`), so the choices that
 *  bound the guarantee are listed beside the cases that hold it. Each case records what it
 *  measured as an annotation, so a run's report holds the whole matrix.
 *
 *  The shift watch is off here: these cases measure the guarantee it watches directly. */
import { type Browser, chromium, type Locator, type Page } from "playwright/test";
import { swipe } from "../browser/controls/touch.ts";
import { expect, test } from "../harness/fixtures.ts";
import type { ServedPage } from "../harness/serve.ts";
import { openPage, rendered, resized, scrollSettled } from "../harness/waits.ts";
import { withLaunchedWatchedBrowser } from "../harness/watches.ts";
import { type Change, CHANGES, landUndrawn } from "./page-holds-still/changes.ts";
import {
  endReading,
  judge,
  SCROLL,
  settle,
  startReading,
  TOLERANCE,
} from "./page-holds-still/measure.ts";
import {
  added,
  latePage,
  PAGES,
  paragraphs,
  PICK_PAGE,
  pickPage,
  withBefore,
} from "./page-holds-still/pages.ts";
import {
  ASIDE,
  boxOf,
  type Place,
  PLACES,
  putField,
  putPick,
  scrollTo,
  travelOf,
} from "./page-holds-still/places.ts";

test.use({ watchShifts: false });
// Each case serves its own page, so the matrix spreads over the run's workers.
test.describe.configure({ mode: "parallel" });

const ON_SCREEN =
  "the paragraph read moves 67.4px down under the paragraph the revision adds";
const REMOVES =
  "the paragraph read moves 67.4px up into the paragraph the revision takes out";

/** The cases the runtime fails today, with what each measured: a fix flips one to a pass,
 *  which then fails until its entry goes. */
const MOVES_ON_MAIN: Readonly<Record<string, string>> = {
  "diff-reading-deletions":
    "the diff line read moves 100px down as five deletions join above it, nothing " +
    "focused: anchoring holds the first block in view, above the rows",
  "reading-page-revision-on-screen": ON_SCREEN,
  "smooth-reply-above":
    "drawing the answer stops the smooth scroll under way: the box moves only as far " +
    "as the scroll had come, 34-66px of its 300",
  "smooth-revision-above":
    "the revision's landing stops the smooth scroll under way: the box moves only as " +
    "far as the scroll had come, 59-102px of its 300",
  "reading-page-revision-removes": REMOVES,
  "dial-grown-after-glide":
    "the gist read moves 199.7-199.8px down as the 200px image above it loads after " +
    "the glide",
};

const EMPTY_REPLY =
  "a card grows down past the empty reply box an opening left the caret in, or the " +
  "thread a send left the user on, 239px, so the answer shows under the words read " +
  "(margin-card.js, the user's choices)";
// News that grows a thread's box may carry its secondary controls from under a resting
// pointer, while the words the user is writing and their Send stay (browser/AGENTS.md,
// "Incoming thread updates move visible content only in the thread the user is in").
const SECONDARY = " (browser/AGENTS.md, the user's choice)";
const RESOLVE_IN_PANEL =
  "the panel's view grows from its top edge for the answer the user waits for and " +
  "carries Resolve 216px up from under the pointer resting on it, where a message's " +
  `pencil then stands${SECONDARY}`;

/** The cases where the place moves because the user chose the rule that moves it: the
 *  rule's owner records the choice, and a change of mind there flips the case to a pass,
 *  which then fails until its entry goes. */
const MOVES_BY_CHOICE: Readonly<Record<string, string>> = {
  "selected-revision-on-screen":
    "words only selected move 67.4px down under the paragraph the revision adds, so a " +
    "page at its top keeps its title in view (reading-place.js)",
  "card-caret-asked-reply-above": EMPTY_REPLY,
  "card-thread-asked-reply-above": EMPTY_REPLY,
  "panel-resolve-asked-reply-below": RESOLVE_IN_PANEL,
  "panel-writing-on-resolve-asked-reply-below": RESOLVE_IN_PANEL,
  "card-resolve-asked-reply-below":
    "the card lifts beside its subject for the reply and carries Resolve 93-93.5px up " +
    "from under the pointer resting on it, where a reply's reaction press then stands" +
    SECONDARY,
  "card-writing-on-resolve-asked-reply-below":
    "the card holds its reply box's top under the words in it, grows up for the reply " +
    `and carries Resolve 284-284.5px up from under the pointer resting on it${SECONDARY}`,
};

const MOVES = new Map(Object.entries({ ...MOVES_ON_MAIN, ...MOVES_BY_CHOICE }));

const CASES = PLACES.flatMap((place) =>
  CHANGES.filter((change) => change.reaches(place)).map(
    (change): readonly [name: string, Place, Change] => [
      `${place.name}-${change.name}`,
      place,
      change,
    ],
  ),
);
for (const name of MOVES.keys())
  if (!CASES.some(([made]) => made === name))
    throw new Error(`no case is named ${name}`);

for (const [name, place, change] of CASES)
  test(`the page holds still under the user (${name})`, async ({
    browserName,
    isolatedSession,
    leafHost,
    page,
    serve,
  }, testInfo) => {
    test.skip(
      !place.engines.some((engine) => engine === browserName) &&
        !(change.firefox && browserName === "firefox"),
      "this engine decides nothing about where the place stands",
    );
    const built = await PAGES[place.page](serve);
    await openPage(page, built.url);
    await resized(page, 1440, 900);
    await place.put(page);
    await settle(page);
    await rendered(page);
    await place.mark(page);
    await startReading(page);
    const notes: Record<string, string | number> = {};
    const allowed = await change.make({
      page,
      built,
      place,
      notes,
      leaf: (...args) => leafHost.run(args, isolatedSession.env),
    });
    await settle(page);
    await rendered(page);
    const reading = await endReading(page);
    const { measured, moved } = judge(reading, { travel: travelOf(place), allowed });
    testInfo.annotations.push({
      type: "measured",
      description: JSON.stringify({ ...measured, ...notes }),
    });

    // A case that means the change to draw mid-scroll measured something else unless it
    // drew before the scroll ended. The scroll runs by the browser's clock, so on a
    // starved host it can end first, and no hold of the case's reaches it: such a run
    // measured nothing, and reports so rather than a failure of the page.
    if (place.scrolls === "smooth") {
      const progress = reading.atGrowth;
      test.fixme(
        progress === null || Math.abs(progress) >= SCROLL - TOLERANCE,
        `the change drew after the scroll ended, at ${progress}px of its ${SCROLL}; it ` +
          `stood at ${reading.scrolls.map(Math.round).join(", ")}px at its scroll events`,
      );
    }

    // Marked here rather than where the case is declared, so a setup or delivery that
    // fails still fails a case that moves.
    test.fail(MOVES.has(name), MOVES.get(name));
    expect(moved, JSON.stringify(measured)).toBeNull();
  });

const topOf = async (node: Locator) => (await boxOf(node)).y;

/** Take where `node` stands, and return how to check it stands there still once the page
 *  has settled. */
async function holding(node: Locator): Promise<() => Promise<void>> {
  const stood = await topOf(node);
  return async () => {
    await settle(node.page());
    expect(Math.abs((await topOf(node)) - stood)).toBeLessThanOrEqual(TOLERANCE);
  };
}

/** Publish a version of the pick page that adds a paragraph before `before`. */
async function addBefore(page: Page, served: ServedPage, before: string) {
  const html = withBefore(PICK_PAGE, `<p id="${before}">`, added(1));
  await served.publish(2, html, "Revision 2");
  await expect(page.locator("#added-0")).toHaveCount(1);
}

test("a drawing after the user scrolls leaves them where they scrolled", async ({
  page,
  serve,
}) => {
  // A version lands, the user scrolls away from the option they picked, and then the diff
  // above it draws its longer patch. Their scroll stands.
  const built = await latePage(serve);
  await openPage(page, built.url);
  await resized(page, 1440, 900);
  await putPick(page);
  await settle(page);
  const draw = await landUndrawn(page, built);
  await page.mouse.wheel(0, -1200);
  await scrollSettled(page);
  const read = page.locator("#p-12");
  await expect(read).toBeInViewport();
  const holds = await holding(read);
  await draw();
  await holds();
});

test("a field a reload returned the user to stands still as the window narrows", async ({
  page,
  serve,
}) => {
  // Once the page has drawn, the field is the user's place again.
  await openPage(page, (await pickPage(serve)).url);
  await resized(page, 1440, 900);
  await putField(page);
  await page.reload();
  const field = page.locator("#reason");
  await expect(field).toBeFocused();
  await settle(page);
  const holds = await holding(field);
  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  const wide = await height();
  // Each paragraph above takes two lines of the wide column, so a window under half
  // as wide gives it a third in any font.
  await resized(page, 390, 900);
  expect(await height(), "the words above the field rewrap").toBeGreaterThan(wide);
  await holds();
});

/** Scroll the page by about `by` pixels, dragging its scrollbar's thumb. */
async function dragPageScrollbar(page: Page, by: number): Promise<void> {
  const [x, y, travel] = await page.evaluate((by) => {
    const scroller = document.scrollingElement!;
    const scale = scroller.clientHeight / scroller.scrollHeight;
    const middle = (scroller.scrollTop + scroller.clientHeight / 2) * scale;
    return [(scroller.clientWidth + innerWidth) / 2, middle, by * scale] as const;
  }, by);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + travel, { steps: 5 });
  await page.mouse.up();
}

const SHOW_SCROLLBAR = `(() => {
  const bar = new CSSStyleSheet();
  bar.replaceSync("::-webkit-scrollbar { width: 15px; }");
  document.adoptedStyleSheets.push(bar);
})()`;

for (const scrollsWith of ["wheel", "finger", "scrollbar"] as const)
  test(`a field the user scrolls away from gives the place to the words (${scrollsWith})`, async ({
    browser,
    browserName,
    cpuThrottle,
    launchOptions,
    serve,
  }) => {
    test.skip(
      scrollsWith !== "wheel" && browserName !== "chromium",
      "a finger and a drawn scrollbar are Chromium's to drive",
    );
    // The user types in a field and scrolls up to reread, the field still in sight below.
    // A version that adds words between the two leaves what they read where it stands.
    const { served, url } = await pickPage(serve);
    const run = async (on: Pick<Browser, "newPage">) => {
      const page = await on.newPage({ hasTouch: scrollsWith === "finger" });
      if (scrollsWith === "scrollbar") await page.addInitScript(SHOW_SCROLLBAR);
      await openPage(page, url);
      await resized(page, 1440, 900);
      await putField(page);
      const from = await page.evaluate(() => scrollY);
      if (scrollsWith === "finger") await swipe(page, [720, 300], [720, 450]);
      else if (scrollsWith === "scrollbar") await dragPageScrollbar(page, -150);
      else await page.mouse.wheel(0, -150);
      await page.waitForFunction((from) => scrollY < from, from);
      await scrollSettled(page);
      await expect(page.locator("#reason")).toBeInViewport();
      if (scrollsWith !== "finger") await page.mouse.move(ASIDE[0], ASIDE[1] + 5);
      const holds = await holding(page.locator("#p-37"));
      await addBefore(page, served, "p-39");
      await holds();
    };
    if (scrollsWith !== "scrollbar") return run(browser);
    // Playwright's Chromium hides scrollbars, under which the page's takes no width.
    await withLaunchedWatchedBrowser(
      () =>
        chromium.launch({
          ...launchOptions,
          ignoreDefaultArgs: ["--hide-scrollbars"],
        }),
      { watchShifts: false, cpuThrottle },
      run,
    );
  });

for (const scrolls of [false, true])
  test(`on a phone, ${scrolls ? "the words read hold still once a finger scrolls from a tapped option" : "a tapped option holds still"}`, async ({
    browser,
    browserName,
    serve,
  }) => {
    test.skip(browserName !== "chromium", "Firefox has no phone to emulate");
    // The option a finger tapped is the user's place as a version arrives, until a finger
    // scrolls: then the words they read are, with the option still in sight, though the
    // phone still draws the option as hovered.
    const { served, url } = await pickPage(serve);
    const page = await browser.newPage({
      viewport: { width: 390, height: 800 },
      hasTouch: true,
      isMobile: true,
    });
    await openPage(page, url);
    const option = page.locator("#tidy");
    await scrollTo(page, option, 500);
    await page.touchscreen.tap(195, 520);
    await expect(option).toHaveAttribute("selected", "");
    await settle(page);
    if (scrolls) {
      await swipe(page, [195, 400], [195, 340]);
      await scrollSettled(page);
      expect(await option.evaluate((option) => option.matches(":hover"))).toBe(true);
    }
    const holds = await holding(scrolls ? page.locator("#p-28") : option);
    await addBefore(page, served, "p-29");
    await holds();
  });

test("a field in a box that scrolls holds still as a version rewraps the box", async ({
  page,
  serve,
}) => {
  // The user types in a field some way down a box that scrolls on its own. A version that
  // narrows the column rewraps the box's words, which carries the field out of the box's
  // sight; it comes back into sight where it stood in the window.
  const source = withBefore(
    PICK_PAGE,
    '<p id="p-20">',
    `<div style="height: 300px; overflow: auto">${paragraphs(0, 4, "boxed")}` +
      `<input id="boxed" aria-label="Boxed">${paragraphs(4, 20, "boxed")}</div>`,
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await resized(page, 1440, 900);
  const field = page.locator("#boxed");
  await scrollTo(page, field, 600);
  await field.click();
  await page.keyboard.type("Half a thought");
  await settle(page);
  const holds = await holding(field);
  const narrow = "<style>main p { max-width: 22rem }</style>";
  await served.publish(2, withBefore(source, "</head>", narrow), "Revision 2");
  await expect(page.locator("#p-20")).toHaveCSS("max-width", "352px");
  await holds();
});
