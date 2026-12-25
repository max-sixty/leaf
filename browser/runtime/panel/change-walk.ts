/* The change walk, `h` and Shift+`h`: through what a comparison with an earlier version
   marks, each a hunk of the block diff, in page order (features/version.ts,
   `comparisonChangesAtom`). A step lands on the block a change starts with, or, where the
   change only took blocks out, on its gap's stand-in, which rings the gap.

   Its position stands while a comparison does, whether or not the user is on a change,
   and shows in the panel's field while no other walk applies. */
import { Atom, Effect } from "/vendor/effect-ui.js";
import { objectIds } from "../base/ids.js";
import type { AtomRead } from "../base/state-atom.js";
import { focusDestination } from "../dom/focus.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { openedThisInput, reveal } from "../dom/widget-elements.js";
import { removalProxy } from "../features/margin-bars.js";
import {
  comparisonBaseAtom,
  comparisonChangesAtom,
  type Change,
} from "../features/version.js";
import { renderedUnder } from "../lib/shadow-tree.js";
import { addressableLabelWith } from "../readings/addressable-names.js";
import { alreadyShown, scrollIntoView } from "../readings/landing-scroll.js";
import { stopReadingScrolls } from "../readings/reading-regions.js";
import { PLAIN } from "../records/walk-pips.js";
import type { Stop, Walk } from "../records/walks.js";

type ChangeStop = Stop & Readonly<{ change: Change }>;

// Each comparison makes its changes afresh, so two gaps at one block stay apart.
const changeId = objectIds();

const stopsAtom = Atom.make((get): readonly ChangeStop[] =>
  get(comparisonChangesAtom).map((change) => ({
    key: String(changeId(change)),
    change,
    place: change.at,
    mark: PLAIN,
    name: (read: AtomRead) =>
      change.blocks.length
        ? addressableLabelWith(read, change.blocks[0]) || "Changed block"
        : "Removed block",
  })),
);

const arriveAt = Effect.fnUntraced(function* (change: Change) {
  const intent = retainUserIntent();
  yield* Effect.promise(async () => stopReadingScrolls());
  if (!intent()) return false;
  // A gap's stand-in opens what folds its gap away and shows it as it takes focus.
  const { at, blocks } = change;
  if (blocks.length) {
    yield* Effect.promise(async () => reveal(at, intent).ready);
    if (!intent()) return false;
  }
  // A new version can have replaced the change while its place was opened.
  const place = blocks[0] ?? removalProxy(change);
  if (!place?.isConnected || !focusDestination(place, "move")) return false;
  if (blocks.length && !alreadyShown(at, { block: "start" }))
    scrollIntoView(at, { block: "start", walk: !openedThisInput() });
  return true;
});

export const CHANGE_WALK: Walk<ChangeStop> = {
  id: "change",
  keys: ["h", "Shift+h"],
  press: { action: "next-change", command: "change.next" },
  stops: stopsAtom,
  names: (get) => ({
    noun: "Change",
    qualifier: `since ${get(comparisonBaseAtom)?.name ?? ""}`,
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
  arrive: ({ change }) => arriveAt(change),
};
