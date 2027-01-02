/* The change walk, `h` and Shift+`h`: through what a comparison with an earlier version
   marks, each a hunk of the block diff, in page order (features/version.ts,
   `comparisonChangesAtom`). A step lands on the block a change starts with, or, where the
   change only took blocks out, on its gap's stand-in, which rings the gap.

   Its position stands while a comparison does, whether or not the user is on a change,
   and shows in the panel's field while no other walk applies. */
import { Atom, Effect } from "/vendor/effect-ui.js";
import { objectIds } from "../base/ids.js";
import type { AtomRead } from "../base/state-atom.js";
import type { Arrival, Arrive } from "../dom/arrival-plan.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { removalProxy } from "../features/margin-bars.js";
import {
  comparisonBaseAtom,
  comparisonChangesAtom,
  type Change,
} from "../features/version.js";
import { renderedUnder } from "../shared/shadow-tree.js";
import { addressableLabelWith } from "../readings/addressable-names.js";
import { alreadyShown } from "../readings/landing-scroll.js";
import { PLAIN } from "../records/walk-pips.js";
import type { Stop, Walk } from "../records/walks.js";

type ChangeStop = Stop & Readonly<{ change: Change }>;

// Each comparison makes its changes afresh, so two gaps at one block stay apart.
const changeId = objectIds();

// Where some changes are new since the user's last visit, the walk is of those alone, and
// of every change where none is.
const stopsAtom = Atom.make((get): readonly ChangeStop[] => {
  const changes = get(comparisonChangesAtom);
  const fresh = changes.filter(({ since }) => since);
  return (fresh.length ? fresh : changes).map((change) => ({
    key: String(changeId(change)),
    change,
    place: change.at,
    mark: PLAIN,
    name: (read: AtomRead) =>
      change.blocks.length
        ? addressableLabelWith(read, change.blocks[0]) || "Changed block"
        : "Removed block",
  }));
});

// The block a change starts with, or the stand-in of a gap, which opens what folds its
// gap away and shows it as it takes focus. A new version can replace either meanwhile.
const arrivalAt = (change: Change): Arrival | null => {
  const [block] = change.blocks;
  const at = block ?? removalProxy(change);
  if (!at?.isConnected) return null;
  const when = () => !alreadyShown(at, { block: "start" });
  return { where: at, focus: at, scroll: block ? [{ at, block: "start", when }] : [] };
};

/** The walk, whose steps are navigations of `arrive` (features/anchor-travel.ts). */
export const createChangeWalk = (arrive: Arrive): Walk<ChangeStop> => ({
  id: "change",
  keys: ["h", "Shift+h"],
  press: { action: "next-change", command: "change.next" },
  stops: stopsAtom,
  names: (get) => ({
    noun: "Change",
    qualifier: `since ${(get(stopsAtom)[0]?.change.since ?? get(comparisonBaseAtom))?.name ?? ""}`,
  }),
  // The innermost change where they nest.
  on: (get, at) =>
    at?.kind === "current-location"
      ? (get(stopsAtom).findLast(({ change }) =>
          change.blocks.length
            ? change.blocks.some((block) => renderedUnder(at.node, block))
            : at.node === removalProxy(change),
        )?.key ?? null)
      : null,
  stands: () => true,
  arrive: ({ change }) =>
    Effect.promise(() =>
      arrive(() => arrivalAt(change), { intent: retainUserIntent() }),
    ),
});
