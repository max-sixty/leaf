/* Compiled from margin_opening_threads.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/margin/opening-threads.spec.ts and its journeys namesake do
   inside the page: opening a thread by its route, and the contributions its rows hold
   beside the thread's marker. */
import {
  details,

  stand,
} from "../../dev/leaf_dev/in_page/contributions.js";
import { getService, readAtom, ThreadActions } from "/runtime/check-api.js";
import { readThreads } from "/runtime/threads.js";

/** How a thread is opened: "travel" takes the page to its passage, as a walk to the
 *  thread does; "stay" opens it where the user stands, with no trip and no focus, as
 *  the render check does; "stay unscrolled" also scrolls nothing, so it reveals no
 *  closed tab, whose switch scrolls its strip. */


/** Open the thread `id`, or the one about the element `id`, by `route`, and say whether
 *  it showed (records/thread/actions.ts, `open`). */
export async function openThread(id        , route       )                   {
  const { threads } = readThreads(readAtom);
  const thread =
    threads.find((one) => one.id === id) ??
    threads.find((one) => one.anchor?.element === id);
  if (!thread) throw new Error(`the page holds no thread ${id}, nor one about #${id}`);
  const { open } = getService(ThreadActions).threadActions;
  const shown = await (route === "travel"
    ? open(thread.key, { part: "thread" })
    : open(thread.key, {
        focus: false,
        travel: false,
        scroll: route === "stay",
      }));
  return Boolean(shown);
}

let count = 0;

/** On `#sug-refill`, `count` details; `growDetails` adds one more. */
const standDetails = () =>
  stand("details", "sug-refill", { entries: details(count), state: "engaged" });

/** A contribution on `#sug-refill` that holds no details yet. */
export function offerDetails()       {
  count = 0;
  standDetails();
}

/** One more detail in the contribution `offerDetails` stood. */
export function growDetails()       {
  count += 1;
  standDetails();
}

let primaryShown = true;
let peers = false;

const standAction = () =>
  stand("fixture", "how-cap", {
    entries: [
      {
        key: "act",
        glyph: "A",
        label: "Act",
        behavior: "action",
        visible: primaryShown,
      },
      ...(peers ? [1, 2, 3] : []).map((i)        => ({
        key: `peer-${i}`,
        glyph: "P",
        label: `Peer ${i}`,
        behavior: "action",
      })),
    ],
  });

/** An action beside the thread's marker on `#how-cap`, which `showPrimary` hides and
 *  shows, and to which `addPeers` adds three more. */
export function offerAction()       {
  primaryShown = true;
  peers = false;
  standAction();
}

/** Show the action `offerAction` stood, or with `shown` false hide it. */
export function showPrimary(shown         )       {
  primaryShown = shown;
  standAction();
}

/** Three peers beside the action `offerAction` stood. */
export function addPeers()       {
  peers = true;
  standAction();
}
