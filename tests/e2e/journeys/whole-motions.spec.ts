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
