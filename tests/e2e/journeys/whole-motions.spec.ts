/** Where one part of a change travels, no part beside it jumps (`browser/AGENTS.md`,
 *  "Motion is brief and keeps the user oriented"). This presses every key a worked example answers from rest, goes through
 *  its threads and questions finishing each, and enters one of each kind of control, and
 *  lists each part that jumped to its place beside one that moved there
 *  (`dev/scripts/jumps.js`). Nobody has to have looked at a motion, or to have thought of
 *  testing it, for a fault in it to be found here. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { REPO_ROOT } from "../harness/session.ts";
import {
  availableCommands,
  evaluateProbe,
  openPage,
  rendered,
} from "../harness/waits.ts";

test.use({ watchShifts: false });
test.describe.configure({ mode: "parallel" });

const JUMPS = ["frames.js", "jumps.js"]
  .map((file) => fs.readFileSync(path.join(REPO_ROOT, "dev/scripts", file), "utf8"))
  .join("\n");

interface Jump {
  readonly part: string;
  readonly by: readonly [number, number];
  readonly beside: readonly string[];
}
interface JumpsWindow extends Window {
  lfJumps: { begin(): void; end(): Jump[] };
  sawAnimation(name: string): void;
}

/** Keys that take a walk's stops away one by one. */
const WALKS = [
  ["t", "t", "r", "r", "r", "Escape"],
  ["q", "1", "1", "1", "Escape"],
];
/** How many stops of the Tab key to look for new kinds of control among. */
const TAB_STOPS = 60;

/** Press `key`, wait until what it set moving has stopped, and say what jumped. */
async function jumpsOf(page: Page, key: string): Promise<Jump[]> {
  await page.evaluate(() => (window as unknown as JumpsWindow).lfJumps.begin());
  await page.keyboard.press(key.replace("Mod+", "ControlOrMeta+"));
  await rendered(page);
  await expect.poll(() => evaluateProbe<boolean>(page, "pageSettled")).toBe(true);
  return page.evaluate(() => (window as unknown as JumpsWindow).lfJumps.end());
}

/** The kind of control that has focus, by its tag, role and classes. */
const focusedKind = (page: Page) =>
  page.evaluate(() => {
    let at = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    if (!at?.matches("button, summary, [role]") || at.matches("a")) return null;
    return [at.localName, at.getAttribute("role"), ...at.classList].join(" ");
  });

/** Read, frame by frame, a row whose first part closes over 100ms as the part after it
 *  slides into its place, or jumps there. Each frame is its time, how many inputs the page
 *  had seen, and how far through the closing it drew. */
const readRow = (
  page: Page,
  frames: readonly (readonly [at: number, inputs: number, ms: number])[],
  jumps = false,
) =>
  page.evaluate(
    ({ frames, jumps }) => {
      document.body.innerHTML = `<div style="display: flex"><i style="flex: none; height: 9px"></i><b style="flex: none; width: 9px; height: 9px"></b></div>`;
      const closing = document.querySelector("i")!;
      let read: (at: number, inputs: number) => void = () => undefined;
      const { lfFrames, lfJumps } = window as unknown as JumpsWindow & {
        lfFrames: { each(reader: typeof read): () => void };
      };
      lfFrames.each = (reader) => {
        read = reader;
        return () => undefined;
      };
      closing.style.width = "30px";
      lfJumps.begin();
      closing.style.width = "0";
      const motion = closing.animate({ width: ["30px", "0px"] }, 100);
      for (const [at, inputs, ms] of frames) {
        motion.currentTime = ms;
        // Out of the closing part's flow, so it goes the whole way in one frame.
        if (jumps && ms) closing.style.position = "absolute";
        read(at, inputs);
      }
      return lfJumps.end().map(({ by }) => by);
    },
    { frames, jumps },
  );

test("a slide is no jump where the key is let go or a frame is late", async ({
  page,
}) => {
  await page.goto("about:blank");
  await page.evaluate(JUMPS);
  const whole = [0, 30, 60, 90, 100];
  await test.step("a part that jumps is found", async () => {
    const frames = whole.map((ms) => [ms, 1, ms] as const);
    expect(await readRow(page, frames, true)).toEqual([[-30, 0]]);
    expect(await readRow(page, frames)).toEqual([]);
  });
  await test.step("the key is let go part-way", async () => {
    const frames = whole.map((ms) => [ms, ms > 30 ? 2 : 1, ms] as const);
    expect(await readRow(page, frames)).toEqual([]);
  });
  await test.step("the motion ends before the next frame", async () => {
    const frames = [
      [0, 1, 0],
      [400, 1, 100],
    ] as const;
    expect(await readRow(page, frames)).toEqual([]);
  });
});

for (const example of ["ship-review", "catch-up", "review-a-plan"])
  test(`no part of ${example} jumps beside one that moves`, async ({ page, serve }) => {
    test.slow();
    const served = await serve.authored(example);
    await page.addInitScript(JUMPS);
    const animated = new Set<string>();
    await page.exposeFunction("sawAnimation", (name: string) => animated.add(name));
    await page.addInitScript(() =>
      addEventListener("animationstart", ({ animationName }) =>
        (window as unknown as JumpsWindow).sawAnimation(animationName),
      ),
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const found: string[] = [];
    const press = async (keys: readonly string[], from = "") => {
      for (const [at, key] of keys.entries())
        for (const { part, by, beside } of await jumpsOf(page, key))
          found.push(
            `${from}${keys.slice(0, at + 1).join(" ")}: ${part} by ${by}, beside ${beside.join(", ")}`,
          );
    };

    await openPage(page, served.url);
    const keys = Object.values(await availableCommands(page)).flatMap(
      ([key]) => key ?? [],
    );
    for (const sequence of [...WALKS, ...keys.map((key) => [key, key, "Escape"])]) {
      await openPage(page, served.url);
      await press(sequence);
    }

    await openPage(page, served.url);
    const seen = new Set<string>();
    for (let stop = 0; stop < TAB_STOPS; stop++) {
      await page.keyboard.press("Tab");
      const kind = await focusedKind(page);
      if (!kind || seen.has(kind)) continue;
      seen.add(kind);
      await press(["Enter", "Enter"], `${kind}, `);
    }
    expect([...new Set(found)]).toEqual([]);
    // The keys did finish stops, whose pips drop out of the strip.
    expect([...animated]).toContain("lf-stop-leave");
  });
