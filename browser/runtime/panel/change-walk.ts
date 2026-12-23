/* Changes and the change walk: while comparing against an earlier version (a
   Compare in Versions, which `g V v` presses, or the return notice's Show changes),
   the page stands in Changes, a mode like Draw and Design modes with a
   mode chip (`Changes`) and ✕ in the floating panel, and Escape's step at its place,
   after the panel's and the other modes' (dom/keyboard/key-reading.ts, `PLACES`).

   Inside Changes, `h` and Shift+`h` step through the changes the comparison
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
  type Change,
} from "../features/version.js";
import { objectIds } from "../base/ids.js";
import { removalProxy } from "../features/margin-bars.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { addressableLabel } from "../readings/addressable-names.js";
import { Atom, Effect, Equal, Layer, ListNavigation } from "/vendor/effect-ui.js";
import { registered } from "../lib/effect-helpers.js";
import type { Step } from "../dom/keyboard/bindings.js";
import type { KeyRow, KeyScope } from "../dom/keyboard/key-reading.js";
import { sayRan } from "../dom/keyboard/key-scopes.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import {
  currentLocationOrigin,
  stepFrom,
  stepWalk,
  type WalkOrigin,
} from "../records/current-target.js";
import { focusDestination } from "../dom/focus.js";
import { openedThisInput, reveal } from "../dom/widget-elements.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { alreadyShown, scrollIntoView } from "../readings/landing-scroll.js";
import { stopReadingScrolls } from "../readings/reading-regions.js";
import { renderedUnder } from "../lib/shadow-tree.js";
import { Notifications } from "../transport/notifications.js";
import {
  CLICKABLE_PIPS_AT_MOST,
  type StopMark,
  type WalkPosition,
} from "../records/walk-position.js";

// Where a change stands in the page's order.
const start = (change: Change) => change.at;
// Where a step puts the user: the change's first block, or its gap's stand-in.
const landing = (change: Change) =>
  change.blocks[0] ?? removalProxy(change) ?? change.at;

// The change the user's current location is on, if any, the innermost where they nest.
const currentChange = (list: readonly Change[], origin: WalkOrigin | null) =>
  origin?.kind === "current-location"
    ? (list.findLast((change) =>
        change.blocks.length
          ? change.blocks.some((block) => renderedUnder(origin.node, block))
          : origin.node === removalProxy(change),
      ) ?? null)
    : null;

const changeQualifier = () => {
  const base = readAtom(comparisonBaseAtom);
  return base ? `since ${base.name}` : "";
};
// Each comparison owns fresh change objects, including for gaps at the same block.
const changeId = objectIds();
const changeMarks = (list: readonly Change[]): StopMark[] | undefined =>
  list.length <= CLICKABLE_PIPS_AT_MOST
    ? list.map((change) => ({
        mark: "plain",
        unread: false,
        working: false,
        label: !change.blocks.length
          ? "Removed block"
          : addressableLabel(change.blocks[0]) || "Changed block",
      }))
    : undefined;
const position = (get: AtomRead): WalkPosition | null => {
  const base = get(comparisonBaseAtom);
  if (!base) return null;
  const list = comparisonChanges(get);
  if (!list.length) return null;
  const current = currentChange(list, currentLocationOrigin(get));
  const index = current
    ? list.findIndex((change) => landing(change) === landing(current))
    : -1;
  return {
    target: base,
    position: index + 1,
    total: list.length,
    noun: "Change",
    qualifier: `since ${base.name}`,
    marks: changeMarks(list),
    destination: (i) => changeId(list[i]!),
  };
};

const CHANGE_WALK = [
  { command: "change.next", key: "h", title: "Next change", dir: 1 },
  { command: "change.previous", key: "Shift+h", title: "Previous change", dir: -1 },
] as const;
const CHANGE_WALK_KEYS = CHANGE_WALK.map(({ key }) => key);
// The field reads the open comparison when no walk applies. A detour such as
// reading a thread replaces the pips only for the life of that walk. Loading the
// comparison or returning to it shows the current change without taking a step.
export const changeWalk = {
  key: "change",
  mode: "changes.exit",
  read: position,
  press: { action: "next-change", command: "change.next" },
  jump: jumpToChange,
} as const;

async function arriveAtChange(change: Change) {
  const intent = retainUserIntent();
  await stopReadingScrolls();
  if (!intent()) return false;
  // A gap's stand-in opens what folds its gap away and brings the gap into view as it
  // takes focus (features/margin-bars.js).
  if (change.blocks.length) {
    await reveal(change.at, intent).ready;
    if (!intent()) return false;
  }
  focusDestination(landing(change), "move");
  if (change.blocks.length && !alreadyShown(change.at, { block: "start" }))
    scrollIntoView(change.at, { block: "start", walk: !openedThisInput() });
  return true;
}

function jumpToChange(index: number) {
  step(1, index);
}

function step(dir: Step, targetIndex?: number) {
  const list = comparisonChanges(readAtom);
  const target = targetIndex !== undefined ? list[targetIndex] : undefined;
  if (targetIndex !== undefined && !target) return;
  void stepWalk({
    walk: changeWalk.key,
    keys: CHANGE_WALK_KEYS,
    dir,
    ...(target !== undefined ? { target } : {}),
    stops: list,
    identity: landing,
    resolveSettled: (origin) => {
      const current = currentChange(list, origin);
      const next = current
        ? list[ListNavigation.step(list.indexOf(current), list.length - 1, dir)]
        : stepFrom(list, origin, dir, start);
      return { current, next };
    },
    arrive: arriveAtChange,
    position: {
      read: changeWalk.read,
      press: changeWalk.press,
      jump: changeWalk.jump,
      noun: "Change",
      qualifier: changeQualifier(),
    },
  });
}

// Changes' keys, standing while a base is chosen: the walk, which waits for the
// comparison's marks to match the base chosen, and the way out, Escape's step there and
// the ✕ the panel names `Changes`.
const comparisonKeys = Atom.make((get): readonly KeyScope[] => {
  const selected = get(selectedBaseAtom);
  if (selected === null) return [];
  const does: KeyRow["does"] =
    selected === get(comparisonBaseAtom) ? "runs" : "pending";
  return [
    {
      scope: "changes",
      stands: "page",
      title: "In Changes",
      mode: { says: "Changes", exit: changeWalk.mode },
      rows: [
        ...CHANGE_WALK.map(({ command, key, title }) => ({
          command,
          title,
          keys: [key],
          does,
          repeat: true,
          travels: true,
        })),
        {
          command: changeWalk.mode,
          title: "hide changes",
          keys: ["Escape"],
          does: "runs",
        },
      ],
    },
  ];
}).pipe(Atom.withEquality(Equal.equals));

/** The comparison's keys, for as long as the document's root stands. */
export const changeWalkLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const notifications = yield* Notifications;
    yield* registered(() =>
      declareKeys(comparisonKeys, (row, _scope, binding) => {
        sayRan(row, binding);
        if (row.command === changeWalk.mode) return void endComparison();
        const dir = CHANGE_WALK.find(({ command }) => command === row.command)?.dir;
        if (dir === undefined) return;
        if (comparisonChanges(readAtom).length) step(dir);
        else
          notifications.notice("No changes marked", {
            stands: (get) => !get(comparisonChangesAtom).length,
          });
      }),
    );
  }),
);
