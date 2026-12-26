/** A finger on the phone this machine runs, through `agent-device`, which drives a
 *  simulated iPhone and an Android emulator alike. Places are in points from the top left
 *  of the screen. It types by touching the on-screen keyboard's own keys, so words
 *  compose and correct as they do for a person. */
import { execFileSync } from "node:child_process";
import { createAgentDeviceClient, ensureDaemon } from "agent-device";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Keyboard {
  readonly top: number;
  readonly keys: ReadonlyMap<string, Point>;
}

export const ANDROID = process.env["AGENT_DEVICE_PLATFORM"] === "android";
const phone = createAgentDeviceClient({ coordinateUnit: "dp" });
const touch = phone.interactions;
const browser = {
  app: ANDROID ? "com.android.chrome" : "com.apple.mobilesafari",
  snapshot: false,
  // The driver otherwise swaps an emulator's keyboard for one of its own.
  testIme: false,
};

export const hand = {
  pickUp: () => ensureDaemon(),
  /** Let anyone else on this machine drive the phone. */
  putDown: () => phone.sessions.close(),
  /** Let the phone reach a port of this machine as its own. */
  async reach(port: number) {
    if (ANDROID) execFileSync("adb", ["reverse", `tcp:${port}`, `tcp:${port}`]);
  },
  open: (url: string) => phone.apps.open({ ...browser, url }),
  leave: () => phone.command.home(),
  comeBack: () => phone.apps.open(browser),
  back: () =>
    ANDROID
      ? phone.command.back({ mode: "system" })
      : touch.press({ selector: 'id="BackButton"' }),
  /** Put the keyboard away: an iPhone's has a tick over it, and Android's Back does it. */
  async lowerKeyboard() {
    if (ANDROID) await phone.command.back({ mode: "system" });
    else await hand.press((await hand.keyboard())!.keys.get("done")!);
  },
  press: (at: Point) => touch.press({ ...at }),
  hold: (at: Point) => touch.press({ ...at, holdMs: 900 }),
  /** Drag slowly, down where `dy` is positive. */
  drag: (at: Point, dy: number) => touch.pan({ ...at, dx: 0, dy, durationMs: 900 }),
  flick: (at: Point, dy: number) =>
    touch.fling({ ...at, direction: dy < 0 ? "up" : "down", distance: Math.abs(dy) }),
  picture: (path: string) => phone.capture.screenshot({ path }),

  /** The on-screen keyboard as the phone draws it, with the bar Safari puts over it, or
   *  null with none up. */
  async keyboard(): Promise<Keyboard | null> {
    const { nodes, keyboard } = await phone.capture.snapshot();
    if (!keyboard || !("frame" in keyboard)) return null;
    const bar = nodes.find(({ type }) => type === "Toolbar")?.rect;
    const top = Math.min(keyboard.frame.y, bar?.y ?? Infinity);
    const keys = new Map<string, Point & { readonly top: number }>();
    for (const { label = "", rect } of nodes) {
      const name = label.toLowerCase();
      // A word the keyboard suggests stands over the key of the same name.
      if (rect && rect.y >= Math.max(top, keys.get(name)?.top ?? 0))
        keys.set(name, {
          x: rect.x + rect.width / 2,
          y: rect.y + rect.height / 2,
          top: rect.y,
        });
    }
    return { top, keys };
  },

  /** Type lower-case words on `keyboard`'s keys. */
  async type(words: string, { keys }: Keyboard) {
    const steps = [...words].map((letter) => {
      const key = keys.get(letter === " " ? "space" : letter);
      if (!key) throw new Error(`the keyboard names no key for “${letter}”`);
      return { command: "press", input: { x: key.x, y: key.y } };
    });
    await phone.batch.run({ steps, maxSteps: steps.length });
  },
};
