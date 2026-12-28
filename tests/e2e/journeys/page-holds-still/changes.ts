/** What arrives while the user is at a place: how each change is made and seen to have
 *  arrived. */
import type { Page } from "playwright/test";
import type * as DiffHolds from "../../../in_page/diff_holds.ts";
import type * as PageHoldsStill from "../../../in_page/page_holds_still.ts";
import { appendAgentReply } from "../../browser/threads/support.ts";
import { centre } from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { solidSvg } from "../../harness/pages.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import { holdMatching, told, waitForRevision } from "../../harness/waits.ts";
import { checkpoint, type PlaceWindow, SCROLL, settle } from "./measure.ts";
import {
  added,
  ASKS,
  type Built,
  diffRows,
  lineList,
  newFile,
  QUOTED_PARAGRAPH,
  withBefore,
  WORDS,
} from "./pages.ts";
import {
  boxOf,
  DECK_BACK,
  deckShows,
  mapRow,
  message,
  type Place,
  type Targets,
  threadOf,
} from "./places.ts";

const pageHoldsStill = inPage<typeof PageHoldsStill>(
  "tests/in_page/page_holds_still.js",
);
const diffHolds = inPage<typeof DiffHolds>("tests/in_page/diff_holds.js");

/** A user at a place on a served page, about to meet a change. */
interface Scene {
  readonly page: Page;
  readonly built: Built;
  readonly place: Place;
  /** Run a `leaf` command on the page as the agent does. */
  readonly leaf: (...args: readonly string[]) => Promise<unknown>;
  /** What a change says about where it acted, which the case records. */
  readonly notes: Record<string, string | number>;
}

export interface Change {
  readonly name: string;
  /** Whether Firefox reads the change at every place, as it does a revision: a revision
   *  lands by its own handoff rather than Leaf's hold (`holdUserPlace`), so until it lands
   *  the browser's scroll anchoring decides where the place stands. */
  readonly firefox: boolean;
  readonly reaches: (place: Place) => boolean;
  /** Make the change, wait until the page shows it, and return how far its own result may
   *  move the place. */
  readonly make: (scene: Scene) => Promise<number>;
}

function change<Role extends keyof Targets>(
  name: string,
  role: Role,
  act: (scene: Scene, target: Targets[Role]) => Promise<number | void>,
  { firefox = false } = {},
): Change {
  return {
    name,
    firefox,
    reaches: ({ around }) => role in around,
    make: async (scene) =>
      (await act(scene, scene.place.around[role] as Targets[Role])) ?? 0,
  };
}

const revision = <Role extends keyof Targets>(
  name: string,
  role: Role,
  act: (scene: Scene, target: Targets[Role]) => Promise<number | void>,
) => change(name, role, act, { firefox: true });

/** How long a scroll whose end the engine never announces stands still before the page
 *  may read the change: past the runtime's own rule for an end it doesn't hear
 *  (`SETTLE_MS` in browser/runtime/dom/arrivals.js), with room for a busy frame. */
const QUIET_MS = 160;

/** Wait until the page's held read of a change may go: once the user's scroll has come a
 *  tenth of its way. A smooth scroll starts here, in the task that starts watching it, so
 *  its glide can't end in the round trip between them, and the read goes while it is
 *  under way. A wheel's has ended by the time the read goes: its `scrollend` has fired,
 *  or, where the engine fires none, the scroll has stood still `quiet` ms over two frames
 *  or more. So whether the page has heard the end is never left to timing. */
const scrolledEnough = (page: Page, smooth: boolean) =>
  page.evaluate(
    async ({ smooth, goal, quiet }) => {
      if (smooth) scrollBy({ top: goal, behavior: "smooth" });
      const record = (window as unknown as PlaceWindow).lfPlace;
      const scroller = document.scrollingElement!;
      const frame = () => new Promise((then) => requestAnimationFrame(then));
      while (Math.abs(scroller.scrollTop - record.scroll) < goal / 10) await frame();
      if (smooth) return;
      let [at, since, frames] = [scroller.scrollTop, performance.now(), 0];
      while (!record.ended && (frames < 2 || performance.now() - since < quiet)) {
        await frame();
        if (scroller.scrollTop === at) frames += 1;
        else [at, since, frames] = [scroller.scrollTop, performance.now(), 0];
      }
    },
    { smooth, goal: SCROLL, quiet: QUIET_MS },
  );

/** Write a change behind the page and wait until the page shows it. Where the user
 *  scrolls, the scroll starts while the server holds the page's read of the change, and
 *  the read goes once the scroll has come far enough (`scrolledEnough`). Playwright's
 *  wheel scrolls at once in both engines, so only a smooth scroll is still under way then,
 *  and in Firefox the wheel never fires `scrollend`. */
async function arriving(
  { page, place }: Scene,
  write: () => unknown,
  drawn: () => Promise<unknown>,
): Promise<void> {
  if (place.scrolls) {
    const reads = await holdMatching(page, () => true, "**/api/state*");
    await write();
    const read = await reads.next();
    if (place.scrolls === "wheel") await page.mouse.wheel(0, SCROLL);
    await scrolledEnough(page, place.scrolls === "smooth");
    // The read goes before the route is taken down, which can take a while.
    await read.continue();
    await reads.release();
  } else {
    await write();
  }
  await told(page);
  await drawn();
}

/** Where `selector` stands about the place. */
const about = (page: Page, selector: string) =>
  page.evaluate((selector) => {
    const place = (window as unknown as PlaceWindow)
      .lfPlaceBox()!
      .getBoundingClientRect();
    const box = document.querySelector(selector)!.getBoundingClientRect();
    return {
      above: box.bottom <= place.top + 1,
      shown: box.bottom > 0,
      below: box.top >= place.bottom - 1 && box.top < innerHeight,
    };
  }, selector);

/** Note whether the thread holding `inside` drew the news or holds it behind its notice,
 *  which says what reached the place. */
async function noteNews({ page, notes }: Scene, inside: string): Promise<void> {
  notes["news"] = await page.evaluate((selector) => {
    const notices = [
      document
        .querySelector(selector)!
        .closest(".lf-page-thread")!
        .querySelector(".lf-thread-news"),
      document.querySelector(".lf-fp-head .lf-thread-news"),
    ];
    return notices.some((news) => news?.checkVisibility()) ? "held" : "drawn";
  }, inside);
}

/** The agent answers in a thread whose last message, where the answer joins, stands on
 *  `side` of the place. The page may draw it at once or hold it behind the thread's
 *  notice. */
const answers =
  (side: "above" | "below") =>
  async (scene: Scene, thread: string): Promise<void> => {
    const { page, built } = scene;
    const selector = threadOf(thread);
    const messages = page.locator(`${selector} .lf-msg`);
    const last = await messages.last().getAttribute("data-lf-event");
    expect(await about(page, `${selector} ${message(last!)}`)).toMatchObject({
      [side]: true,
    });
    const count = await messages.count();
    await arriving(
      scene,
      () =>
        appendAgentReply(
          built.served,
          thread,
          `The agent's answer.\n\n${WORDS.repeat(3)}`,
        ),
      () =>
        page.waitForFunction(
          ([selector, count]) => {
            const thread = document.querySelector(selector)!;
            return (
              thread.querySelectorAll(".lf-msg").length > count ||
              thread.querySelector(".lf-thread-news")?.checkVisibility() ||
              document.querySelector(".lf-fp-head .lf-thread-news")?.checkVisibility()
            );
          },
          [selector, count] as const,
        ),
    );
    await noteNews(scene, selector);
  };

/** The agent rewrites `id`, a message of its own, as `text`. The page shows it once the
 *  message has gained or lost `words`; where the runtime `mayHold` the rewrite, the
 *  thread's notice of it counts too. */
async function rewritten(
  scene: Scene,
  id: string,
  text: string,
  words: { readonly gains: string } | { readonly loses: string },
  { mayHold = false } = {},
): Promise<void> {
  const { page, built, leaf } = scene;
  await arriving(
    scene,
    () => leaf("thread", "edit", built.served.pageDir, id, "--text", text),
    () =>
      page.waitForFunction(
        ([selector, gains, loses, mayHold]) => {
          const message = document.querySelector(selector);
          if (!message) return false;
          return (
            (gains !== null
              ? message.textContent.includes(gains)
              : !message.textContent.includes(loses!)) ||
            (mayHold &&
              message.closest(".lf-page-thread")!.querySelector(".lf-thread-news"))
          );
        },
        [
          message(id),
          "gains" in words ? words.gains : null,
          "loses" in words ? words.loses : null,
          mayHold,
        ] as const,
      ),
  );
  await noteNews(scene, message(id));
}

const BEING_READ = `The paragraph being read. ${WORDS.repeat(2)}`;

/** The agent rewrites a message of its own above the place, growing its first paragraph
 *  and keeping the rest. */
async function edit(scene: Scene, id: string): Promise<void> {
  expect(await about(scene.page, `${message(id)} p`)).toMatchObject({ above: true });
  const rest = id === "m-read" ? `\n\n${BEING_READ}` : "";
  const text = `A first paragraph the agent grew. ${WORDS.repeat(3)}${rest}`;
  await rewritten(scene, id, text, { gains: "grew" }, { mayHold: true });
}

/** The agent rewrites a message of its own above the place shorter: the one read loses
 *  the paragraph before the one read, and any other shrinks to a word. */
async function shrink(scene: Scene, id: string): Promise<void> {
  const { page, notes } = scene;
  expect(await about(page, `${message(id)} p`)).toMatchObject({ above: true });
  const height = async () => (await boxOf(page.locator(message(id)))).height;
  const before = await height();
  await (id === "m-read"
    ? rewritten(
        scene,
        id,
        BEING_READ,
        { loses: "A short first paragraph" },
        { mayHold: true },
      )
    : rewritten(
        scene,
        id,
        "Shortened.",
        { loses: WORDS.slice(0, 20) },
        { mayHold: true },
      ));
  await settle(page);
  notes["message shrank"] = before - (await height());
}

/** The agent rewrites the paragraph of lines, adding five lines at its start or taking its
 *  first five away; the line read and those after it keep their words. The rewrite has to
 *  draw: held behind the notice, it would leave the line read nothing to move it. */
const linesGrow = (scene: Scene, id: string) =>
  rewritten(scene, id, `${lineList(0, 5, "New line")}  \n${lineList(0, 80)}`, {
    gains: "New line 0",
  });
const linesShrink = (scene: Scene, id: string) =>
  rewritten(scene, id, lineList(5, 75), { loses: "Line 0:" });

/** The agent starts a thread on `element`. */
const startThread = (
  { leaf, built }: Scene,
  title: string,
  element: string,
  ...words: readonly string[]
) =>
  leaf(
    ...["thread", "create", built.served.pageDir, "--title", title],
    ...["--element", element, ...words],
  );

/** The agent starts a thread in a seat on screen above the place.
 *
 *  A thread not drawn yet draws at once, the rare path on which the user chose to let it
 *  move what follows it (browser/AGENTS.md, "Incoming thread updates move visible content
 *  only in the thread the user is in"), so a place after the seat may move by what the
 *  seat grew, and no further. */
async function seatThread(scene: Scene, seat: string): Promise<number> {
  const { page } = scene;
  expect(await about(page, `#${seat}`)).toMatchObject({ above: true, shown: true });
  const height = async () => (await boxOf(page.locator(`#${seat}`))).height;
  const before = await height();
  await arriving(
    scene,
    () =>
      startThread(
        scene,
        "More questions",
        seat,
        "--text",
        `One more question? ${WORDS}`,
      ),
    () => expect(page.locator(`#${seat} .lf-page-thread`)).toHaveCount(1),
  );
  await settle(page);
  return (await height()) - before;
}

/** The agent starts a thread on a paragraph whose Page Map row joins inside the list's
 *  view above the place's row. */
async function mapThread(scene: Scene, element: string): Promise<void> {
  const { page } = scene;
  const joins = await boxOf(mapRow(page, "Question 13?"));
  const list = await boxOf(page.locator(".lf-page-map-list"));
  expect(joins.y, "the row joins inside the list's view").toBeGreaterThan(list.y);
  await arriving(
    scene,
    () =>
      startThread(
        scene,
        "More questions",
        element,
        "--text",
        `One more question? ${WORDS}`,
      ),
    () => expect(mapRow(page, "More questions")).toHaveCount(1),
  );
}

/** A widget's own entry joins Page Map on the paragraph above the place's row, as the
 *  widget draws it. */
async function contribution({ page }: Scene, element: string): Promise<void> {
  await pageHoldsStill.call("joinAction", page, element);
  const joined = mapRow(page, "Joining action");
  await expect(joined).toBeVisible();
  expect((await boxOf(joined)).y, "the entry joins above the place's row").toBeLessThan(
    (await boxOf(mapRow(page, "Question 15?"))).y,
  );
}

/** The agent asks on `element`, a part of the page above the card the user is on, whose
 *  card joins Questions above that card: the page's opening part, at Questions' head, or a
 *  paragraph between two cards in sight. */
const ask = (scene: Scene, element: string): Promise<void> =>
  arriving(
    scene,
    () =>
      startThread(scene, "An ask", element, "--question", "--text", "One more ask?"),
    () => expect(scene.page.locator(".lf-fp-work-item")).toHaveCount(ASKS + 1),
  );

const publish = ({ built }: Pick<Scene, "built">, html: string) =>
  built.served.publish(2, html, "Revision 2");

/** Publish `html` as the page's next revision, and wait until the page holds `count` of
 *  `changed`, what the revision added or took out. */
const revised = (
  scene: Scene,
  html: string,
  changed: string,
  count = 1,
): Promise<void> =>
  arriving(
    scene,
    () => publish(scene, html),
    async () => {
      await waitForRevision(scene.page, 2);
      await expect(scene.page.locator(changed)).toHaveCount(count);
    },
  );

/** A revision adds `count` paragraphs before the element `before`, an opening tag. */
const revisionAdds = (scene: Scene, before: string, count: number): Promise<void> =>
  revised(
    scene,
    withBefore(scene.built.source, before, added(count)),
    `#added-${count - 1}`,
  );

/** A revision adds four paragraphs above the window. */
async function revisionAbove(scene: Scene): Promise<void> {
  const { y, height } = await boxOf(scene.page.locator("#p-3"));
  expect(y + height, "p-3 stands above the window").toBeLessThan(0);
  await revisionAdds(scene, '<p id="p-3">', 4);
}

/** A revision adds four paragraphs before the page's first block, the page at its top. */
async function revisionFirst(scene: Scene, first: string): Promise<void> {
  expect(await scene.page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);
  await revisionAdds(scene, `<h1 id="${first}">`, 4);
}

/** The last of the page's own paragraphs standing above the place. */
async function lastAbove(page: Page): Promise<{ id: string; shown: boolean }> {
  const last = await page.evaluate(() => {
    const place = (window as unknown as PlaceWindow)
      .lfPlaceBox()!
      .getBoundingClientRect();
    const p = [...document.querySelectorAll("main > p[id]")].findLast(
      (p) => p.getBoundingClientRect().bottom <= place.top,
    );
    if (!p) return null;
    return { id: p.id, shown: p.getBoundingClientRect().bottom > 0 };
  });
  if (!last) throw new Error("no paragraph of the page stands above the place");
  return last;
}

/** A revision adds a paragraph before the last of the page's own standing on screen above
 *  the place. */
async function revisionOnScreen(scene: Scene): Promise<void> {
  const last = await lastAbove(scene.page);
  await expect(scene.page.locator(`#${last.id}`)).toBeInViewport({ ratio: 1 });
  await revisionAdds(scene, `<p id="${last.id}">`, 1);
}

/** A revision takes out the last of the page's own paragraphs standing above the place, on
 *  screen or above the window, as the case notes. */
async function revisionRemoves(scene: Scene): Promise<void> {
  const { source } = scene.built;
  const { id, shown } = await lastAbove(scene.page);
  scene.notes["removed"] = `${id} ${shown ? "on screen" : "above"}`;
  const html = source.replace(new RegExp(`<p id="${id}">.*?</p>`), "");
  expect(html, `the source holds ${id}`).not.toBe(source);
  await revised(scene, html, `#${id}`, 0);
}

/** A revision rewrites or takes out the paragraph the card's thread quotes. */
const passageGoes = (becomes: string) => (scene: Scene) =>
  revised(
    scene,
    scene.built.source.replace(QUOTED_PARAGRAPH, `${becomes}<p id="after">End.</p>`),
    "#after",
  );

/** A revision adds five paragraphs at the top of the pane, above what it shows. */
const revisionInPane = (scene: Scene): Promise<void> =>
  revisionAdds(scene, '<p id="q-0">', 5);

/** Deleted lines join the diff above the place, as its data source changes. */
const deletions = (scene: Scene, count: number): Promise<void> =>
  arriving(
    scene,
    () => scene.built.served.setData("review-patch", diffRows(count)),
    () =>
      expect(
        scene.page.locator('.lf-diff-line[data-line-type="change-deletion"]'),
      ).toHaveCount(count),
  );

/** Hold the drawing of the next change to a diff, which `write` makes, and return how to
 *  let it go. */
async function holdDrawing(
  page: Page,
  write: () => Promise<unknown>,
): Promise<() => Promise<void>> {
  await diffHolds.call("holdDiffs", page);
  await write();
  await diffHolds.waitFor("holds", page, [1], { polling: PROBE_POLL_MS });
  return () => diffHolds.call("releaseDiffs", page);
}

/** The agent's new data brings the diff a file, whose drawing is held, and while it waits,
 *  so the page's showing of that reading is still under way, the user opens the
 *  disclosure. Opening it is the user's own act, which moves what follows the summary and
 *  not the summary. */
async function pressWhilePending({ page, built }: Scene): Promise<void> {
  const patch =
    "diff --git a/review.go b/review.go\n--- a/review.go\n+++ b/review.go\n" +
    "@@ -1 +1 @@\n-old\n+new\n";
  const draw = await holdDrawing(page, () =>
    built.served.setData("review-patch", patch),
  );
  await page.mouse.click(...(await centre(page.locator("#context summary"))));
  await expect(page.locator("#context")).toHaveAttribute("open", "");
  await draw();
  await expect(page.locator("lf-diff#patch")).toContainText("review.go");
}

/** Land a revision that adds twenty lines to the page's diff, whose drawing of them is
 *  held, and return how to draw them. */
export async function landUndrawn(
  page: Page,
  built: Built,
): Promise<() => Promise<void>> {
  const draw = await holdDrawing(page, async () => {
    await publish({ built }, built.source.replace(newFile(5), newFile(25)));
    await expect(
      page.locator("meta[name=lf-revision][data-lf-runtime]"),
    ).toHaveAttribute("content", "2");
  });
  return async () => {
    await draw();
    await expect(page.locator("#patch .lf-diff-line")).toHaveCount(25);
  };
}

/** The diff above the place draws a revision's twenty more lines after the revision has
 *  landed. */
async function longerPatch({ page, built }: Scene): Promise<void> {
  const draw = await landUndrawn(page, built);
  await draw();
}

/** Press a depth with the pointer, as the reader does, and wait out its glide.
 *
 *  The glide is the turn's own result, motion the eye can follow (browser/AGENTS.md,
 *  "Controls stay where the user aims"), so the frames from the press until it ends are
 *  marked `gliding` (`startReading`) and the place's check passes over them; the frame it
 *  ends in and every one after are held to the place. */
async function turn(page: Page, label: "Skim" | "Read"): Promise<void> {
  const depth = page.getByRole("radio", { name: new RegExp(`^${label} \\d+ min$`) });
  const at = await centre(depth);
  await page.evaluate(() => {
    (window as unknown as PlaceWindow).lfPlace.turning = true;
  });
  await page.mouse.click(...at);
  await expect(depth).toHaveAttribute("aria-checked", "true");
  await page.waitForFunction(
    () =>
      !(window as unknown as PlaceWindow).lfPlace.gliding &&
      !document.getAnimations().length,
  );
}

/** Skim, which folds the paragraph read behind its section's gist. */
async function skimmed(page: Page): Promise<void> {
  await turn(page, "Skim");
  await expect(page.locator("#incident-cause-1")).toBeHidden();
  await settle(page);
  await checkpoint(page, "skimmed");
}

/** Skim, then Read. */
async function dialTurn({ page }: Scene): Promise<void> {
  await skimmed(page);
  await turn(page, "Read");
  await expect(page.locator("#incident-cause-1")).toBeVisible();
}

/** Skim, which folds the block the reader reads behind its section's gist. The gist lands
 *  where the block began, above the line read inside it, so the turn back to Read, which
 *  keeps what then stands at the line, is the `dial` places' to hold. */
async function dialSkim({ page }: Scene, block: string): Promise<void> {
  await turn(page, "Skim");
  await expect(page.locator(`#${block}`)).toHaveAttribute("hidden", "until-found");
}

/** Skim, and once the glide has ended, an image in the gist of the section above the one
 *  read finishes loading 200px tall. */
async function grownAfterGlide({ page }: Scene, gist: string): Promise<void> {
  const loads = await holdMatching(page, () => true, "**/late-image.svg");
  await page.locator(`#${gist}`).evaluate((gist) => {
    const image = Object.assign(new Image(), { id: "late-image", alt: "" });
    image.style.display = "block";
    image.src = "/late-image.svg";
    gist.append(image);
  });
  const load = await loads.next();
  await skimmed(page);
  await load.fulfill({
    contentType: "image/svg+xml",
    body: solidSvg(600, 200, "gray"),
  });
  await expect(page.locator("#late-image")).not.toHaveJSProperty("offsetHeight", 0);
  await loads.release();
}

/** Back pressed where the pointer rests brings up the shorter card before it. */
async function deckBack({ page }: Scene, card: string): Promise<void> {
  await page.mouse.click(...(await centre(page.locator(DECK_BACK))));
  await deckShows(page, card);
}

/** Press Draft under the resting pointer, leaving only one row below it. */
async function narrowFilter({ page }: Scene, filter: string): Promise<void> {
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator(`#${filter}`).getByRole("status")).toHaveText("1 of 9");
}

export const CHANGES: readonly Change[] = [
  change("reply-above", "thread above", answers("above")),
  change("reply-below", "thread below", answers("below")),
  change("edit-above", "message above", edit),
  change("edit-paragraph", "paragraph above", edit),
  change("edit-shrinks", "shrink above", shrink),
  revision("revision-above", "page above", revisionAbove),
  // Between the place and the element below it.
  revision("revision-between", "between", (scene, below) =>
    revisionAdds(scene, `<p id="${below}">`, 4),
  ),
  change("passage-rewritten", "passage", passageGoes("<p>Dry by noon now.</p>")),
  change("passage-deleted", "passage", passageGoes("")),
  revision("revision-first", "first above", revisionFirst),
  revision("revision-on-screen", "on screen above", revisionOnScreen),
  revision("revision-removes", "removal above", revisionRemoves),
  revision("revision-draws-late", "drawn late above", longerPatch),
  revision("revision-in-pane", "pane above", revisionInPane),
  change("seat-thread", "seat above", seatThread),
  change("map-thread", "map row above", mapThread),
  change("map-entry", "contribution above", contribution),
  change("ask", "ask above", ask),
  change("deletions", "lines above", deletions),
  change("dial-turn", "dial", dialTurn),
  change("deck-back", "deck back", deckBack),
  change("narrow", "filter rows", narrowFilter),
  change("dial-skim", "skim", dialSkim),
  change("grown-after-glide", "glided", grownAfterGlide),
  change("press-while-pending", "drawing pending", pressWhilePending),
  change("lines-grow", "lines in the block", linesGrow),
  change("lines-shrink", "lines in the block", linesShrink),
];
