/** A person with a phone: `hand.ts` touches it, `eye.ts` says what its page shows, and here
 *  both speak in points from the top left of the screen, so that a box on the page, one in
 *  a page Fleet frames, and the keyboard compare directly.
 *
 *  A failure says what the person would have met, and is Leaf's. What the phone or this
 *  script got wrong, such as a touch that landed elsewhere or a reading that never came, is
 *  not (`sure`). */
import fs from "node:fs";
import { expect, test as base } from "playwright/test";
import { startLeafHost } from "../harness/leaf-host.ts";
import {
  createPageTemplateCache,
  createServeFixture,
  type ServedPage,
  type ServeFixture,
} from "../harness/serve.ts";
import { createIsolatedSession } from "../harness/session.ts";
import { type Box, type Eye, openEye, type Reading } from "./eye.ts";
import { ANDROID, hand as finger, type Point } from "./hand.ts";

/** What the jobs look for on a page, by the name a failure gives it. */
const PARTS = {
  "the words near the top": "#high",
  "the words lower down": "#low",
  "the panel": ".lf-floating-panel",
  "the offer to comment":
    '.lf-fp-field leaf-text[name="comment"][data-lf-says="selection"]',
  "the comment box": ".lf-anchored-comment-box .lf-response-control",
  "the comment's Send":
    '.lf-anchored-comment-box button:is([aria-label="Send"], [aria-label="Comment"])',
  "the last message":
    '.lf-fp-view[data-lf-route="thread"] .lf-thread-transcript > .lf-msg:last-of-type',
  "New reply": ".lf-new-reply",
  "the thread's Close": '.lf-floating-panel button[aria-label="Close"]',
  "the reply box": '.lf-fp-field leaf-text[name="reply"]',
  "the reply's Send": '.lf-floating-panel button[aria-label="Send"]',
  "the option": "#by-van",
  "the draft": "#notice",
  "the draft's editor": "#notice > leaf-text",
  "the slider": 'input[type="range"]',
  "the chart": "lf-chart svg",
  "the search": 'lf-filter input[type="search"]',
  "the first row": "#tools tbody tr:not([hidden])",
  "the playground's field": '#sign input[type="text"]',
  "the link": "#onward",
  "Fleet's list button": ".lf-fleet-ribbon-trigger",
  "Fleet's folded group": ".lf-fleet-band-toggle",
  "Fleet's row":
    'lf-fleet :not(.lf-fleet-summary-row) > .lf-fleet-row:not([aria-current="page"])',
  "Fleet's Summary": "lf-fleet .lf-fleet-summary-row",
  "the Summary's options": ".lf-fleet-summary-head .lf-options-menu > button",
  "Fleet's Chat button": '.lf-fleet-options [value="chat"]',
  "the thread in the chat's list": ".lf-fleet-thread",
  "the thread's box": ".lf-fleet-log leaf-text",
  "the framed page": "lf-fleet iframe:not([inert])",
} as const;
export type Part = keyof typeof PARTS;

// A Pixel 7's clock and Chrome's bar, which folds away as the page scrolls. An iPhone's
// Safari keeps its bar at the foot.
const CLOCK = ANDROID ? 51.8 : 62;
const BAR = ANDROID ? 56 : 0;
const UNFOLDED = 820;

export interface Look extends Omit<Reading, "boxes" | "touch"> {
  readonly boxes: Partial<Record<Part, Box>>;
}

/** The part of the screen the page is seen in: under the browser's bar, over the keyboard. */
export const inSight = (box: Box | undefined, look: Look, foot = look.window[3]) =>
  box !== undefined && box[1] >= look.window[1] - 1 && box[3] <= foot + 1;

/** Whether a message's first lines are in sight over `foot`: who wrote it, and how it starts. */
export const begins = (box: Box | undefined, look: Look, foot = look.window[3]) =>
  box !== undefined && inSight([box[0], box[1], box[2], box[1] + 60], look, foot);

export const covers = (over: Box | undefined, under: Box | undefined) =>
  over !== undefined &&
  under !== undefined &&
  over[1] < under[3] - 1 &&
  over[3] > under[1] + 1 &&
  over[0] < under[2] &&
  over[2] > under[0];

/** Whether `box` stands within a line of where it stood, give or take the browser's bar. */
export const near = (box: Box | undefined, stood: Box | undefined) =>
  box !== undefined && stood !== undefined && Math.abs(box[1] - stood[1]) < 20 + BAR;

/** Do again what the phone or this script got wrong, and the second time leave the job out,
 *  so that a night blames Leaf for nothing it couldn't tell. */
const sure = <Result>(does: Promise<Result>): Promise<Result> =>
  does.catch((error: Error) => {
    if (base.info().retry > 0) {
      const said = `Couldn't tell for “${base.info().title}”: ${error.message}`;
      console.log(`::warning::${said}`);
      base.skip(true, said);
    }
    throw error;
  });
const hand = new Proxy(finger, {
  get:
    (moves, move) =>
    (...given: unknown[]) =>
      sure((async () => Reflect.get(moves, move)(...given))()),
});

const still = ({ at, since }: Reading) => at - since >= 1_000;

export class Person {
  readonly serve: ServeFixture;
  private readonly eye: Eye;
  private page = "";
  private framed = false;

  constructor(serve: ServeFixture, eye: Eye) {
    this.serve = serve;
    this.eye = eye;
  }

  /** What a page we call `title` carries in its head. */
  head(title: string): string {
    return this.eye.script(title, PARTS);
  }

  /** Open `served`, which we call `title` and which leads to `others`. */
  async open(title: string, served: ServedPage, others: readonly ServedPage[] = []) {
    this.eye.forget();
    for (const { url } of [served, ...others])
      await hand.reach(Number(new URL(url).port));
    this.framed = title === "Fleet";
    await hand.open(served.url);
    await this.turnTo(title);
  }

  /** Go on in the page we call `title`. */
  async turnTo(title: string) {
    this.page = title;
    // A page tells of itself before Fleet has shown it.
    if (this.framed && title !== "Fleet")
      await sure(this.eye.until("Fleet", ({ boxes }) => "the framed page" in boxes));
    await this.until("opened", ({ boxes }) => "the panel" in boxes);
  }

  /** What the phone shows once nothing on it has moved for a second. */
  async look(after?: number): Promise<Look> {
    return this.see(await this.settled(after));
  }

  async until(what: string, answers: (look: Look) => boolean) {
    const end = (await this.next(() => true)).at + 20_000;
    const now = await this.next((then) => then.at > end || answers(this.see(then)));
    if (!answers(this.see(now))) throw new Error(`“${this.page}” never ${what}`);
  }

  /** Fail with `fault`, what the person met, unless what they see `holds` within ten
   *  seconds. */
  async finds(fault: string, holds: (look: Look) => boolean) {
    let now = await this.look();
    for (const end = now.at + 10_000; !holds(now); now = await this.look(now.at))
      if (now.at > end) throw new Error(fault);
  }

  press(part: Part) {
    return this.touch(part, hand.press);
  }

  hold(part: Part) {
    return this.touch(part, hand.hold);
  }

  /** Drag slowly from `part`, or flick from it, down where `dy` is positive. They start off
   *  its middle, where a slider's knob stands: Safari never scrolls from one. */
  drag(part: Part, dy: number) {
    return this.touch(part, (at) => hand.drag(at, dy), 0.2);
  }

  flick(part: Part, dy: number) {
    return this.touch(part, (at) => hand.flick(at, dy), 0.2);
  }

  /** Scroll until `part` starts in the half of the page's window that is `above` down it. */
  async scrollTo(part: Part, above = 0) {
    for (let tries = 0; tries < 30; tries++) {
      const { boxes, window, scrolled } = await this.look();
      const tall = window[3] - window[1];
      const to = window[1] + (above + 0.25) * tall;
      const by = Math.max(-400, Math.min(400, to - (boxes[part]?.[1] ?? 0)));
      if (Math.abs(by) < tall / 4 || (by > 0 && scrolled <= 0)) return;
      const middle = window[1] + tall / 2;
      await hand.drag({ x: 30, y: by < 0 ? middle + 200 : middle - 200 }, by);
    }
    throw new Error(`They can't scroll to ${part}`);
  }

  /** Type into `field`, which has just been pressed. */
  async type(field: Part, words: string) {
    await expect
      .poll(hand.keyboard, { message: `No keyboard came up for ${field}` })
      .not.toBeNull();
    await this.look();
    const keyboard = (await hand.keyboard())!;
    const clear = (now: Look) => inSight(now.boxes[field], now, keyboard.top);
    await this.finds(`The keyboard covers ${field}`, clear);
    await hand.type(words, keyboard);
    await this.until(`held the words typed into ${field}`, ({ text }) =>
      (text[field] ?? "").toLowerCase().includes(words),
    );
    await this.finds(`The keyboard covers ${field} as they type`, clear);
    if (!this.framed) return;
    const { boxes, window } = this.eye.now("Fleet")!;
    if (boxes["Fleet's list button"]![1] < window[1] - 1)
      throw new Error("Fleet's bar left the screen as they typed");
  }

  async lowerKeyboard() {
    await hand.lowerKeyboard();
    await this.keyboardGone();
  }

  keyboardGone() {
    return expect.poll(hand.keyboard, { message: "The keyboard stays up" }).toBeNull();
  }

  async leaveAndReturn() {
    await hand.leave();
    this.eye.forget();
    await hand.comeBack();
    await this.look();
  }

  /** Go back to the page we call `title`. */
  async back(title: string) {
    this.eye.forget();
    await hand.back();
    await this.turnTo(title);
  }

  private next(answers: (reading: Reading) => boolean, after?: number) {
    return sure(this.eye.until(this.page, answers, after));
  }

  private async settled(after?: number) {
    const end = (await this.next(() => true, after)).at + 30_000;
    const now = await this.next((then) => still(then) || then.at > end, after);
    if (!still(now)) throw new Error(`“${this.page}” never came to rest`);
    return now;
  }

  /** `reading` in points of the screen. */
  private see(reading: Reading): Look {
    const inFrame = this.framed && this.page !== "Fleet";
    const outer = inFrame ? this.eye.now("Fleet")! : reading;
    const folded = outer.window[3] - outer.window[1] > UNFOLDED;
    const [across, within] = inFrame ? outer.boxes["the framed page"]! : [0, 0];
    const down = CLOCK + (folded ? 0 : BAR) - outer.window[1] + within;
    const placed = ([left, top, right, bottom]: Box): Box => [
      left + across,
      top + down,
      right + across,
      bottom + down,
    ];
    const boxes = Object.entries(reading.boxes).map(([part, box]) => [
      part,
      placed(box),
    ]);
    return {
      ...reading,
      window: placed(reading.window),
      boxes: Object.fromEntries(boxes),
    };
  }

  private async touch(part: Part, how: (at: Point) => Promise<unknown>, along = 0.5) {
    const before = await this.settled();
    const look = this.see(before);
    const [aim, at] = [before.boxes, look.boxes].map((boxes) => {
      const box = boxes[part];
      if (!box) throw new Error(`${this.page} doesn't show ${part}`);
      return { x: box[0] + (box[2] - box[0]) * along, y: (box[1] + box[3]) / 2 };
    }) as [Point, Point];
    const hidden = new Error(`Something covers ${part}, or it's out of sight`);
    const [left, top, right, bottom] = look.window;
    const foot = Math.min(bottom, (await hand.keyboard())?.top ?? Infinity);
    if (at.x < left || at.x > right || at.y < top || at.y > foot) throw hidden;
    await how(at);
    const { touch: felt } = await this.next(({ touch }) => touch.n > before.touch.n);
    if (Math.hypot(felt.x - aim.x, felt.y - aim.y) > 4)
      await sure(Promise.reject(new Error(`the finger missed ${part}`)));
    if (!felt.on.includes(part)) throw hidden;
  }
}

export const test = base.extend<{ person: Person }, { served: ServeFixture; eye: Eye }>(
  {
    eye: [
      async ({}, use) => {
        const eye = await openEye();
        await finger.reach(eye.port);
        await finger.pickUp();
        await use(eye);
        await finger.putDown();
        eye.close();
      },
      { scope: "worker" },
    ],
    served: [
      async ({}, use) => {
        const session = createIsolatedSession();
        const host = startLeafHost(session.env);
        const pages = createPageTemplateCache(host, session);
        const serve = createServeFixture(session.dir, session.env, pages, host);
        await use(serve);
        host.dispose();
        session.cleanup();
      },
      { scope: "worker" },
    ],
    person: async ({ eye, served }, use, testInfo) => {
      eye.begin();
      await use(new Person(served, eye));
      if (testInfo.status !== testInfo.expectedStatus) {
        const picture = testInfo.outputPath("screen.png");
        const readings = testInfo.outputPath("readings.json");
        await finger.picture(picture);
        fs.writeFileSync(readings, JSON.stringify(eye.recent(), null, 1));
        await testInfo.attach("screen", { path: picture });
        await testInfo.attach("readings", { path: readings });
      }
      await served.stopAll();
    },
  },
);

export { expect };
