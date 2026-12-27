/** Plays each pair and records it. A pair passes when it has been played: `table.ts` says
 *  what it lost. `PAIRS_ROW` and `PAIRS_COLUMN` are patterns that choose some. */
import { test } from "../harness/fixtures.ts";
import { AGENT } from "./arrivals/agent.ts";
import { DEVICE_ANSWERS } from "./arrivals/device-answers.ts";
import { DEVICE_WORDS } from "./arrivals/device-words.ts";
import { LEAF, RESTARTED } from "./arrivals/leaf.ts";
import { play, record } from "./matrix.ts";
import { ANSWERS } from "./places/answers.ts";
import { HANDS } from "./places/hands.ts";
import { OPENED } from "./places/opened.ts";
import { TALK } from "./places/talk.ts";
import { WRITING } from "./places/writing.ts";

const PLACES = [...TALK, ...WRITING, ...ANSWERS, ...HANDS, ...OPENED];
const ARRIVALS = [...LEAF, ...AGENT, ...DEVICE_WORDS, ...DEVICE_ANSWERS];

const chosen = <T extends { readonly name: string }>(
  items: readonly T[],
  pattern?: string,
) => items.filter(({ name }) => !pattern || new RegExp(pattern).test(name));

test.describe.configure({ mode: "parallel" });
test.use({ watchShifts: false });
test.afterEach(async () => {
  for (const stop of RESTARTED.splice(0)) await stop();
});

for (const place of chosen(PLACES, process.env["PAIRS_ROW"])) {
  for (const arrival of chosen(ARRIVALS, process.env["PAIRS_COLUMN"])) {
    for (const words of place.types === false
      ? (["begun"] as const)
      : place.opened
        ? (["empty"] as const)
        : (["empty", "begun"] as const)) {
      test(`${place.name} × ${arrival.name} × ${words}`, async ({
        page,
        browser,
        serve,
        isolatedSession,
      }) => {
        const outcome = await play(place, arrival, words, {
          page,
          browser,
          serve,
          env: isolatedSession.env,
        });
        test.skip(outcome === null, "this can't arrive here");
        record(outcome!);
      });
    }
  }
}
