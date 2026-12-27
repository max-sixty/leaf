/** Reads and judges how the floating boxes move: the margin card, the comment box beside
 *  a passage and the panel. `tests/motion_frames.js` records where each painted part of a
 *  box stands at every frame. An input should move each part one way on each axis, so a
 *  part drawn somewhere for a frame and then sent back, or one that keeps vibrating, is a
 *  jerk the user sees. */
import fs from "node:fs";
import path from "node:path";
import type { Browser, BrowserContextOptions, Locator, Page } from "playwright/test";
import { textField } from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { PROBE_POLL_MS, REPO_ROOT } from "../../harness/session.ts";
import {
  evaluateProbe,
  openPage,
  rendered,
  scrollSettled,
} from "../../harness/waits.ts";

const MOTION_FRAMES = ["dev/leaf_dev/frames.js", "tests/motion_frames.js"]
  .map((file) => fs.readFileSync(path.join(REPO_ROOT, file), "utf8"))
  .join("\n");

/** How far a part may travel past the line from where it stood to where it rests, in CSS
 *  pixels: layout rounds a box to a fraction of a pixel each frame. */
export const SLACK = 1;

/** Each box and its visible frame, as `motion_frames.js` takes them. */
const BOXES = {
  card: { box: ".lf-margin-preview", ring: ".lf-margin-preview-card" },
  comment: {
    box: ".lf-anchored-comment-box",
    ring: ".lf-anchored-comment-box .lf-compose-field",
  },
  panel: { box: ".lf-floating-panel", ring: ".lf-fp-card" },
} as const;
export type FloatingBox = keyof typeof BOXES;

export interface MotionFrame {
  readonly inputs: number;
  readonly parts: Readonly<Record<string, number>>;
  readonly cuts: Readonly<
    Record<
      string,
      {
        readonly bottom: number;
        readonly viewTop: number;
        readonly firstMsgTop: number | null;
        readonly firstMsgLeft: number | null;
      }
    >
  >;
}

interface MotionWindow extends Window {
  lfMotionFrames: {
    begin(parts: { readonly box: string; readonly ring: string }): void;
    count(): number;
    inputs(): number;
    end(): MotionFrame[];
  };
}

/** Open `url` with the frame recorder installed and motion on. */
export async function openRecorded(
  browser: Pick<Browser, "newPage">,
  url: string,
  options: BrowserContextOptions = {},
  script = "",
): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "no-preference",
    ...options,
  });
  await page.addInitScript(`${MOTION_FRAMES}\n${script}`);
  return openPage(page, url);
}

/** Wait until what the last input set moving in the box has stopped. */
export async function boxAtRest(page: Page, name: FloatingBox): Promise<void> {
  await rendered(page);
  await expect
    .poll(() => evaluateProbe<boolean>(page, "restingIn", BOXES[name].box))
    .toBe(true);
}

/** Open the box with the caret in its field, and return the field. */
export async function openFloatingBox(page: Page, name: FloatingBox): Promise<Locator> {
  if (name === "card") {
    await page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click();
    await textField(page.locator(BOXES.card.box), {
      name: "Reply",
      exact: true,
    }).click();
  } else if (name === "comment") {
    await page.locator("#open").click({ modifiers: ["Alt"] });
  } else {
    await page.locator(".lf-fp-field leaf-text").click();
  }
  return page.locator(`${BOXES[name].box} leaf-text`).first();
}

/** Scroll the page so a box beside the passage stands with its foot `gap` pixels above
 *  where the window's foot holds it, or held by that foot where `gap` is negative. The
 *  panel stands at the window's foot whatever the page does. */
export async function standFoot(
  page: Page,
  name: FloatingBox,
  gap: number,
): Promise<void> {
  if (name === "panel") return;
  const foot = async (by: number): Promise<number> => {
    await page.evaluate((dy) => document.scrollingElement!.scrollBy(0, dy), by);
    await scrollSettled(page);
    await boxAtRest(page, name);
    const box = (await page.locator(BOXES[name].box).boundingBox())!;
    return box.y + box.height;
  };
  await page
    .locator("#open")
    .evaluate((node) => node.scrollIntoView({ block: "end", behavior: "instant" }));
  const held = await foot(0);
  const beside = await foot(600);
  await foot(-(held - gap - beside));
}

const inputsRead = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as MotionWindow).lfMotionFrames.inputs());

/** Wait until the recorder has drawn `more` frames than now. */
export async function framesDrawn(page: Page, more: number): Promise<void> {
  const count = await page.evaluate(() =>
    (window as unknown as MotionWindow).lfMotionFrames.count(),
  );
  await page.waitForFunction(
    (until) => (window as unknown as MotionWindow).lfMotionFrames.count() >= until,
    count + more,
    { polling: PROBE_POLL_MS },
  );
}

/** Record the box while `act` runs and until it rests. `act` calls `mark` before each of
 *  its inputs, and `marks` holds the recorder's input count at each. */
export async function recordMotion(
  page: Page,
  name: FloatingBox,
  act: (mark: () => Promise<void>) => Promise<void>,
): Promise<{ frames: MotionFrame[]; marks: number[] }> {
  await page.evaluate(
    (parts) => (window as unknown as MotionWindow).lfMotionFrames.begin(parts),
    BOXES[name],
  );
  await framesDrawn(page, 2);
  const marks: number[] = [];
  await act(async () => {
    marks.push(await inputsRead(page));
  });
  await boxAtRest(page, name);
  // A few frames at rest, where a part still moving vibrates.
  await framesDrawn(page, 5);
  const frames = await page.evaluate(() =>
    (window as unknown as MotionWindow).lfMotionFrames.end(),
  );
  expect(
    frames.filter((frame) => "outline top" in frame.parts).length,
    "no frame read the box",
  ).toBeGreaterThan(3);
  return { frames, marks };
}

/** The frames drawn at and before the last mark, and those after it. */
export function aroundLast(
  frames: readonly MotionFrame[],
  marks: readonly number[],
): { stood: MotionFrame; after: MotionFrame[] } {
  const after = frames.filter((frame) => frame.inputs > marks.at(-1)!);
  expect(after.length, "no frame drew the input").toBeGreaterThan(0);
  return {
    stood: frames.filter((frame) => frame.inputs <= marks.at(-1)!).at(-1)!,
    after,
  };
}

const pathOf = (frames: readonly MotionFrame[], part: string): number[] =>
  frames.flatMap((frame) => (part in frame.parts ? [frame.parts[part]!] : []));

/** Each part an input moved two ways on an axis, farther than `SLACK`. A frame belongs to
 *  the input whose events it has seen. An input landing while a part moves starts its new
 *  motion from where that frame draws it, which may carry it on as far as it was going, so
 *  that step is not a turn. */
function jerks(frames: readonly MotionFrame[], marks: readonly number[]): string[] {
  const found: string[] = [];
  for (const [at, start] of marks.entries()) {
    const end = marks[at + 1] ?? Infinity;
    const before = frames.filter((frame) => frame.inputs <= start).slice(-2);
    const after = frames.filter((frame) => start < frame.inputs && frame.inputs <= end);
    for (const part of new Set(after.flatMap((frame) => Object.keys(frame.parts)))) {
      const drawn = pathOf(after, part);
      const was = pathOf(before, part);
      if (was.length > 0) {
        const going = was.at(-1)! - was[0]!;
        const step = drawn[0]! - was.at(-1)!;
        if (!(step * going > 0 && Math.abs(step) <= Math.abs(going) + SLACK))
          drawn.unshift(was.at(-1)!);
      }
      let travel = 0;
      for (let i = 1; i < drawn.length; i += 1)
        travel += Math.abs(drawn[i]! - drawn[i - 1]!);
      if (travel > Math.abs(drawn.at(-1)! - drawn[0]!) + SLACK)
        found.push(`input ${at}: ${part} turned back, drawn at ${drawn.join(", ")}`);
    }
  }
  return found;
}

/** Each run of words a typing input carried across frames rather than landing in one. */
function tweenedWords(
  frames: readonly MotionFrame[],
  marks: readonly number[],
): string[] {
  const found: string[] = [];
  for (const [at, start] of marks.entries()) {
    const end = marks[at + 1] ?? Infinity;
    const after = frames.filter((frame) => start < frame.inputs && frame.inputs <= end);
    for (const part of new Set(after.flatMap((frame) => Object.keys(frame.parts)))) {
      if (!part.startsWith("words ")) continue;
      const stops: number[] = [];
      for (const value of pathOf(after, part))
        if (stops.length === 0 || Math.abs(value - stops.at(-1)!) > SLACK)
          stops.push(value);
      if (stops.length > 2)
        found.push(`input ${at}: ${part} tweened through ${stops.join(", ")}`);
    }
  }
  return found;
}

export function expectOneWay(
  frames: readonly MotionFrame[],
  marks: readonly number[],
): void {
  expect(jerks(frames, marks).slice(0, 8)).toEqual([]);
}

export function expectWordsLandAtOnce(
  frames: readonly MotionFrame[],
  marks: readonly number[],
): void {
  expect(tweenedWords(frames, marks).slice(0, 8)).toEqual([]);
}
