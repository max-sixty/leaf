/** Fast keys use the same focus and scroll position as keys separated by a paint. */
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { LONG_PAGE } from "../harness/serve.ts";
import { heldFrames, openPage, rendered, scrollSettled } from "../harness/waits.ts";

test.use({ watchShifts: false });

// Top and middle links to stand on and Tab between, a thread for `t` and an ask for
// `q`, both below the middle, so each move carries the middle link away.
const PLACES_PAGE = LONG_PAGE.replace(
  "<p id='p1'>Paragraph 1.",
  "<p id='p1'>Paragraph 1. <a href='#p1'>Top</a>",
)
  .replace(
    "<p id='p20'>Paragraph 20.",
    "<p id='p20'>Paragraph 20. <a href='#p20'>Mid</a>",
  )
  .replace(
    "<p id='p50'>",
    '<lf-group id="ask" label="Which route?"><h2 id="ask-h">Which route?</h2><lf-options id="routes">' +
      '<lf-option id="left">Take the left route</lf-option>' +
      '<lf-option id="right">Take the right route</lf-option>' +
      "</lf-options></lf-group><p id='p50'>",
  );

const MOVES = ["t", "q", "g g", "d"] as const;
// Each key reads where the user is: `c` and Tab the focus they stand on, a walk where it
// starts, a step where the reading is, PageDown the browser's own step, and `g` the
// scene its Go-to map labels. Shift+Tab steps back, by Leaf's own command at a thread
// card's edge and by the browser elsewhere.
const FOLLOWS = ["c", "Tab", "Shift+Tab", "t", "q", "d", "PageDown", "g"] as const;
// The keys the browser acts on, whose outcome is each engine's own. Leaf's commands read
// the place through `focusPlace` in either engine, so Firefox runs only these.
const NATIVE: readonly string[] = ["Tab", "Shift+Tab", "PageDown"];

interface PlaceWindow extends Window {
  __lfAtKey?: number;
  /** Each key, scroll and focus with its time and the page's scroll, so a failure only a
   *  nightly runner shows carries its own sequence. */
  __lfLog?: unknown[][];
}

/** Record the page's scroll as each key arrives, before the page's own listeners. */
function recordKeys(): void {
  const win = window as PlaceWindow;
  const log: unknown[][] = (win.__lfLog = []);
  const note = (...entry: unknown[]) =>
    log.push([...entry, Math.round(performance.now()), Math.round(scrollY)]);
  addEventListener(
    "keydown",
    ({ key }) => {
      win.__lfAtKey = scrollY;
      note("key", key);
    },
    { capture: true },
  );
  for (const kind of ["scroll", "scrollend", "focusin"])
    addEventListener(kind, () => note(kind, document.activeElement?.id), {
      capture: true,
    });
}

/** Where focus stands, named by the Leaf surfaces down to it from the nearest authored
 *  id, whether the user sees it, and the page's scroll. */
const outcome = (page: Page) =>
  page.evaluate(() => {
    let node = document.activeElement;
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    const path: string[] = [];
    let at = node;
    while (at && at !== document.body) {
      if (
        at.id &&
        document.getElementById(at.id) === at &&
        !at.closest("[class*=lf-]")
      ) {
        path.push(`#${at.id}`);
        break;
      }
      const marks = [...at.classList].filter((name) => name.startsWith("lf-"));
      path.push([at.localName, ...marks].join("."));
      at = at.parentElement ?? (at.getRootNode() as ShadowRoot).host ?? null;
    }
    const box = node?.getBoundingClientRect();
    return {
      focus: path.reverse().join(" "),
      seen: Boolean(box && box.bottom > 0 && box.top < innerHeight),
      top: Math.round(scrollY),
      atKey: (window as PlaceWindow).__lfAtKey!,
      log: JSON.stringify((window as PlaceWindow).__lfLog),
    };
  });

// These stay in the journeys though each fits the browser tier's budget: together they
// take minutes of CPU, which the maintainer chose not to spend on each run of main.
for (const move of MOVES)
  for (const follow of FOLLOWS)
    test(`${follow} right after ${move} acts from where ${move} lands`, async ({
      browser,
      browserName,
      serve,
    }) => {
      test.skip(
        browserName !== "chromium" && !NATIVE.includes(follow),
        "Leaf reads the place the same way in each engine",
      );
      const served = await serve(PLACES_PAGE, {
        events: [
          {
            kind: "comment",
            author: "user",
            revision: 1,
            text: "A thread to walk to.",
            anchor: { element: "p41", quote: "Paragraph 41." },
          },
        ],
      });
      const run = async (painted: boolean) => {
        const page = await browser.newPage();
        await page.addInitScript(recordKeys);
        await openPage(page, served.url);
        await page.locator("#p20 a").focus();
        await scrollSettled(page);
        await rendered(page);
        await heldFrames(page, async () => {
          for (const key of move.split(" ")) await page.keyboard.press(key);
          if (!painted) await page.keyboard.press(follow);
        });
        if (painted) {
          await rendered(page);
          await page.keyboard.press(follow);
        }
        await scrollSettled(page);
        await rendered(page);
        return outcome(page);
      };

      const settled = await run(true);
      const quick = await run(false);
      const log = `after painting: ${settled.log}\nbefore painting: ${quick.log}`;
      // An instant move has already landed when the next key reaches the window.
      if (move === "g g")
        expect(Math.abs(quick.atKey - settled.atKey), log).toBeLessThanOrEqual(2);
      expect([quick.focus, quick.seen], log).toEqual([settled.focus, settled.seen]);
      // Chromium reveals the card's button from where the card stood before the walk
      // landed (browser/browser-support.md, "A reveal of an anchored fixed box before the
      // next frame in Chromium").
      if (browserName !== "chromium" || move !== "t" || follow !== "Tab")
        expect(Math.abs(quick.top - settled.top), log).toBeLessThanOrEqual(2);
    });
