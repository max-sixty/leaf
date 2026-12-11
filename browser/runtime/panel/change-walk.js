/* Compiled from change-walk.ts by build/typescript.mjs; edit that file. */ /* Comparison mode and the change walk: while comparing against an earlier version (a
   Compare in Versions, which `g V v` presses, or the return notice's Show changes),
   the page stands in Comparison mode, a stance like Draw and Design modes with a
   mode chip (`Changes`) and ✕ in the floating panel and an Escape exit at the foot
   of the ladder.

   Inside Comparison mode, `h` and Shift+`h` step through the changes the comparison
   marks (features/version.js, `comparisonChanges`), each a hunk of the block diff, in the page's
   order, coming round at either end. A diff reader's next and previous hunk, which
   is what the letter stands for.

   A step starts from the user's place by the rule every page walk shares
   (records/current-target.js, `walkOrigin` and `stepFrom`), and lands on the change: on the
   block it starts with, or, where it only took blocks out, on its gap's stand-in
   (features/margin-bars.js, `removalProxy`), which rings the gap, since the block beside the gap
   didn't change. It brings the change into view where it is not, and says the walk's
   position as every walk says it (records/walk-position.js). A current location anywhere in a
   change's blocks, or on its gap's stand-in, is on that change, so the next step goes
   on to the following one, even from one of two gaps beside one block to the other;
   from any other origin a step compares only where each change stands, as an editor's
   next-hunk key does. The change's margin entry, and a gap's stand-in, open what it
   replaced over it (features/version.js, `toggleChangeCard`).

   The marks are annotations, so `g H` hides them with the rest, and Escape, the mode's
   ✕ in the panel, or pressing the active base's Hide in Versions (`g V v`) ends the mode.
   A finger needs no row for the walk (dom/keyboard/AGENTS.md, "Touch routes"): every
   change is marked where it stands, and its margin entry and Page Map row reach it with
   a tap. */
import {
  comparisonBaseAtom,
  comparisonChanges,
  comparisonChangesAtom,
  endComparison,
  selectedBaseAtom,

} from "../features/version.js";
import { removalProxy } from "../features/margin-bars.js";
import { readAtom } from "../base/state-atom.js";
import { pageRung, pageScope } from "../dom/keyboard/register.js";
import { cycledRow,           } from "../dom/keyboard/bindings.js";
import {
  currentLocationOrigin,
  stepFrom,
  stepWalk,
} from "../records/current-target.js";
import { focusDestination } from "../dom/focus.js";
import { alreadyShown, scrollIntoView } from "../readings/landing-scroll.js";
import { scrollBehavior } from "../dom/motion.js";
import { renderedUnder } from "../lib/shadow-tree.js";
import { Notifications } from "../transport/notifications.js";
import { listWalkPosition } from "../records/walk-position.js";
import { getService } from "../base/document-context.js";

// Where a change stands in the page's order.
const start = (change        ) => change.at;
// Where a step puts the user: the change's first block, or its gap's stand-in.
const landing = (change        ) =>
  change.blocks[0] ?? removalProxy(change) ?? change.at;

// The change the user's current location is on, if any.
const currentChange = (list                   , origin = currentLocationOrigin()) =>
  origin?.kind === "current-location"
    ? (list.find((change) =>
        change.blocks.length
          ? change.blocks.some((block) => renderedUnder(origin.node, block))
          : origin.node === removalProxy(change),
      ) ?? null)
    : null;

// "Change 1 of 5 since v2". The changes are the comparison's (`about`), which the
// panel's field says while it stands, "5 changes since v2" (field-controller.ts,
// `standing`), so the field says the walk's place alone, "1 of 5".
const changeQualifier = () => {
  const base = readAtom(comparisonBaseAtom);
  return base ? `since ${base.name}` : "";
};
const position = () => {
  const list = comparisonChanges(readAtom);
  return listWalkPosition(list, currentChange(list), {
    identity: landing,
    qualifier: changeQualifier(),
  });
};

const CHANGE_WALK_KEYS = Object.freeze(["h", "Shift+h"]);
const NEXT_CHANGE = Object.freeze({ action: "next-change", command: "change.next" });

function step(dir      ) {
  const list = comparisonChanges(readAtom);
  void stepWalk({
    walk: "change",
    keys: CHANGE_WALK_KEYS,
    dir,
    stops: list,
    identity: landing,
    resolveSettled: (origin) => {
      const current = currentChange(list, origin);
      const next = current
        ? cycledRow(list, current, dir)
        : stepFrom(list, origin, dir, start);
      return { current, next };
    },
    arrive: (change) => {
      // A gap's stand-in brings the gap into view as it takes focus (features/margin-bars.js).
      if (change.blocks.length && !alreadyShown(change.at, { block: "start" }))
        scrollIntoView(change.at, { behavior: scrollBehavior(), block: "start" });
      focusDestination(landing(change), "move");
      return true;
    },
    position: {
      noun: "Change",
      read: position,
      about: "comparison",
      qualifier: changeQualifier(),
      press: NEXT_CHANGE,
    },
  });
}

export function createChangeWalk() {
  pageScope("comparison mode", {
    title: "In Comparison mode",
    says: "Changes",
    at: (get) => get(selectedBaseAtom) !== null,
    rows: [
      {
        id: "change.walk",
        ready: (get) => get(selectedBaseAtom) === get(comparisonBaseAtom),
        touch: false,
        keys: CHANGE_WALK_KEYS,
        routes: [
          { id: "change.next", binding: "h", title: "Next change" },
          { id: "change.previous", binding: "Shift+h", title: "Previous change" },
        ],
        title: "changes",
        repeat: true,
        travels: true,
        runKey: (binding) =>
          comparisonChanges(readAtom).length
            ? step(binding === "h" ? 1 : -1)
            : getService(Notifications).notice("No changes marked", {
                stands: (get) => !get(comparisonChangesAtom).length,
              }),
      },
      {
        id: "comparison.mode.exit",
        keys: [],
        title: "hide changes",
        exit: true,
        run: () => endComparison(),
      },
    ],
  });
  pageRung("comparison mode", (get) =>
    get(selectedBaseAtom) !== null
      ? {
          title: "hide changes",
          out: () => endComparison(),
        }
      : null,
  );
}
