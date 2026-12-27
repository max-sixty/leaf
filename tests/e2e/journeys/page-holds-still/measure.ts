/** Where a place's box stands, read after every frame from before a change until the page
 *  settles, and the verdict on those readings. */
import type { Page } from "playwright/test";
import { expect } from "../../harness/fixtures.ts";
import { evaluateProbe, oneFrame, waitUntilReady } from "../../harness/waits.ts";

/** How far a box may stand from where it stood: sub-pixel layout rounding. */
export const TOLERANCE = 1;

/** How far a user who scrolls as the change arrives scrolls. */
export const SCROLL = 300;

type Point = readonly [left: number, top: number];

/** The box that marks a place: an element, or words within one. */
type Mark = Element | Range | null;

interface Recording {
  readonly start: Point;
  readonly at: () => Point | null;
  readonly frames: { readonly at: Point | null; readonly gliding: boolean }[];
  readonly marks: Record<string, Point | null>;
  readonly scroll: number;
  readonly height: number;
  readonly scrolls: number[];
  turning: boolean;
  gliding: boolean;
  atGrowth: number | null;
  ended?: boolean;
  done?: boolean;
}

/** What the cases keep on the page. */
export interface PlaceWindow extends Window {
  /** Finds the place's box afresh at each reading. */
  lfPlaceBox: () => Mark;
  lfPlace: Recording;
}

/** Wait until the page is ready, its fonts have loaded and the runtime reports it
 *  settled. Readiness is read once the page has heard what could start more work: the
 *  input before this, and then the motion `pageSettled` waits out. */
export async function settle(page: Page): Promise<void> {
  await oneFrame(page);
  await waitUntilReady(page);
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  await expect.poll(() => evaluateProbe<boolean>(page, "pageSettled")).toBe(true);
  await oneFrame(page);
  await waitUntilReady(page);
}

/** Read where the place's box stands, its left and top, once after each frame renders: a
 *  task posted from a frame callback runs once that frame has rendered. A reading of null
 *  is a frame without the box, or with a box of no width or no height. Each frame says
 *  whether a turn's glide was under way: from the press of a turn (`turning`) until the
 *  first frame in which no animation runs, which is held to the place.
 *
 *  Beside it, where the document's scroll and height stood, which says whether the change
 *  reached the page at all; each scroll of the document; and how far the user's scroll had
 *  come by the last of those before the change first grew the document. */
export async function startReading(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as PlaceWindow;
    const frame = requestAnimationFrame.bind(window);
    const at = (): Point | null => {
      const node = win.lfPlaceBox();
      if (!node || (node instanceof Node && !node.isConnected)) return null;
      const box =
        node instanceof Range ? node.getClientRects()[0] : node.getBoundingClientRect();
      return box && box.width && box.height ? [box.left, box.top] : null;
    };
    const start = at();
    if (!start) throw new Error("the place has no box to read");
    const scroller = document.scrollingElement!;
    const record: Recording = (win.lfPlace = {
      start,
      at,
      frames: [],
      marks: {},
      scroll: scroller.scrollTop,
      height: scroller.scrollHeight,
      scrolls: [],
      turning: false,
      gliding: false,
      atGrowth: null,
    });
    document.addEventListener(
      "click",
      () => {
        if (record.turning) [record.turning, record.gliding] = [false, true];
      },
      { capture: true },
    );
    document.addEventListener("scroll", (event) => {
      if (event.target === document)
        record.scrolls.push(scroller.scrollTop - record.scroll);
    });
    document.addEventListener("scrollend", () => {
      record.ended = true;
    });
    const growth = new MutationObserver(() => {
      if (scroller.scrollHeight === record.height) return;
      record.atGrowth = record.scrolls.at(-1) ?? 0;
      growth.disconnect();
    });
    growth.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    const next = () =>
      frame(() => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          if (record.done) return;
          if (record.gliding && !document.getAnimations().length)
            record.gliding = false;
          record.frames.push({ at: at(), gliding: record.gliding });
          next();
        };
        port2.postMessage(null);
      });
    next();
  });
}

/** Read the place's box now, under `name`, for a change that passes through a state of its
 *  own on its way, as the dial's fold does before it unfolds again. */
export async function checkpoint(page: Page, name: string): Promise<void> {
  await page.evaluate((name) => {
    const { marks, at } = (window as unknown as PlaceWindow).lfPlace;
    marks[name] = at();
  }, name);
}

/** End the readings and return them. */
export function endReading(page: Page) {
  return page.evaluate(() => {
    const record = (window as unknown as PlaceWindow).lfPlace;
    record.done = true;
    const scroller = document.scrollingElement!;
    return {
      start: record.start,
      end: record.at(),
      frames: record.frames,
      marks: record.marks,
      scrolled: scroller.scrollTop - record.scroll,
      grew: scroller.scrollHeight - record.height,
      atGrowth: record.atGrowth,
      scrolls: record.scrolls,
    };
  });
}

type Reading = Awaited<ReturnType<typeof endReading>>;

const apart = (from: Point, to: Point): Point => [to[0] - from[0], to[1] - from[1]];

/** Judge `reading` for a place that the user's own scroll moves by `travel` and the
 *  change's own result may move by `allowed`: `measured` says how far the place went, and
 *  `moved` what moved it wrongly, or null where it held. */
export function judge(
  reading: Reading,
  { travel, allowed }: { readonly travel: number; readonly allowed: number },
) {
  const { start, end } = reading;
  const stands = allowed ? [0, allowed] : [0];
  let painted = 0;
  let gone = 0;
  let furthest = 0;
  for (const { at, gliding } of reading.frames) {
    if (gliding) continue;
    if (!at) {
      gone += 1;
      continue;
    }
    const [dx, dy] = apart(start, at);
    // A still place may stand only at one of `stands`; a place the user scrolls may stand
    // only on its path from the start to the scroll's goal, and never back toward the
    // start from the furthest it came.
    const along = travel ? dy / travel : 0;
    const off = travel
      ? Math.max(-along, along - 1, furthest - along, 0) * Math.abs(travel)
      : Math.min(...stands.map((stand) => Math.abs(dy - stand)));
    furthest = Math.max(furthest, along);
    painted = Math.max(painted, Math.abs(dx), off);
  }
  const went = end && apart(start, end);
  const marks = Object.fromEntries(
    Object.entries(reading.marks).map(([name, at]) => [name, at && apart(start, at)]),
  );
  const measured = {
    went,
    painted,
    gone,
    allowed,
    marks,
    scrolled: reading.scrolled,
    grew: reading.grew,
    atGrowth: reading.atGrowth,
  };

  const px = (value: number) => `${value.toFixed(1)}px`;
  const wrong = (): string | null => {
    if (!went) return "the place's box is gone";
    const [sideways, down] = went;
    if (Math.abs(sideways) > TOLERANCE)
      return `the place moved ${px(sideways)} sideways`;
    if (!stands.some((stand) => Math.abs(down - travel - stand) <= TOLERANCE))
      return (
        `the place moved ${px(down)}, where the user's own act moves it ${travel}px` +
        (allowed ? ` and the change may move it ${px(allowed)}` : "")
      );
    for (const [name, off] of Object.entries(marks))
      if (!off || Math.max(...off.map(Math.abs)) > TOLERANCE)
        return `the place stood ${off ? off.map(px).join(", ") : "nowhere"} away once ${name}`;
    if (gone) return `the place's box was gone from ${gone} painted frames`;
    if (painted > TOLERANCE)
      return `a painted frame showed the place ${px(painted)} off ${travel ? "its scroll's path" : "where it stood"}`;
    return null;
  };
  return { measured, moved: wrong() };
}
