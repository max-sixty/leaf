/* Canonical state and transition rules for the open margin card's place: where the card
   stands for the thread the open thread's reading puts in it
   (records/thread/destination.js, `drawnAtom`), and where focus lands after a reading.

   Only the card's place (`CardIntent`) is stored: the thread it was set for (`threadKey`,
   constant across optimistic pending -> canonical server ID upgrades and across
   revisions that move the thread to another margin row), plus the row/index it stood at
   so resolving or withdrawing it advances to the next thread at the same place. Which
   thread the card shows is the reading's. No inventory reading, thread record, or DOM
   node is stored in state; everything about where the thread stands now is derived from
   the live inventory (`resolveCard`). As the inventory changes, the margin reads how it
   stands for the card's thread (`readCard`), the thread opening chooses what becomes of
   the thread, so the margin makes no second choice of which thread stays open
   (records/thread/destination.js, `entriesChanged`), and the card's place and where the
   user lands follow that choice (`placeCard`).

   Resolve moves the card on to the next open thread at its passage, the one after the
   resolved thread in the card's count ("1/3"), else the one before, and stands the user
   on it, so the page never moves. Where its passage holds no other thread, the card
   moves on to one on another passage of the same target, the one a keyboard arrival at
   the target shows (`pickThreadEntryForTarget`); at a target with no other thread the
   card closes, and a user who was in it is let go beside the target, as the card's
   Escape does, so nothing stands where the card stood. Landing that user on the target
   instead raised the empty comment box that rests beside a focused target
   (composing/surface.js, `letBoxRest`) in the card's place, and the thread read as giving
   way to a new comment rather than as done. A user who resolved with `r` while standing
   on the target stays on it, and the box rests there as at any target they stand on:
   their `r` settled the thread beside them and left their place to them, which may be an
   ask still waiting on its answer, and Escape is the key that lets go of a place. Undo
   opens the thread again in the card where it was resolved (records/undo.js, the page's
   reader). The user chose this over closing the card onto its passage whatever else
   stands there, which leaves the card and the floating panel doing different things, and
   over moving on to the next open thread on the page, as the panel does, which scrolls
   the page under the user after each Resolve.

   A step to another thread at the passage, by Resolve, Previous or Next, places the card
   afresh, so a shorter thread brings it back beside its passage, with the controls on
   its head line. The user chose this over keeping the frame it stood in, which holds ✓
   under a pointer resolving several threads in a row but takes a placement rule and a
   press hold of its own, and still moves ✓ on a card above its subject. */
import { threadReading } from "../../features/margin-model.js";
import type { InventoryRow as Entry } from "../../features/annotation-inventory.js";
import type {
  ThreadChoice as Choice,
  ThreadItem as Item,
} from "../../features/margin-model.js";
import type {
  CardChoice,
  CardEntries,
  SendFrame,
} from "../../records/thread/destination.js";

export type CardOrigin = Pick<
  SendFrame,
  "fromEnd" | "field" | "width" | "box" | "placement"
>;

/** The minimal user intent for an open margin card: plain data, no derived readings
 *  and no DOM nodes. */
export type CardIntent = {
  readonly threadKey: string;
  readonly entryKey: string;
  readonly index: number;
  readonly accompanies: boolean;
  readonly forced: boolean;
  readonly disclosed: boolean;
  readonly origin: CardOrigin | null;
};

/** The live derived reading of an open margin card against the current inventory. */
export type ResolvedCard = {
  readonly intent: CardIntent;
  readonly entry: Entry;
  readonly choice: Choice;
  readonly item: Item;
  readonly index: number;
  readonly threadId: string;
  readonly threadKey: string;
  readonly moved: boolean;
};

/** Where focus stood before a margin pass (`in-card`, on its `opener`, or elsewhere). */
export type FocusPosture = "in-card" | "on-opener" | "elsewhere";

/** Availability of the margin control an entry's card hangs from. */
export type ControlState = "ready" | "needs-unfold" | "unavailable";

/** Where the card stands, and where the user lands, after a change of the inventory
 *  (`placeCard`). */
export type CardTransition =
  | {
      readonly kind: "stay";
      readonly intent: CardIntent;
      readonly moved: boolean;
      readonly landing: "none" | "opener";
    }
  | {
      readonly kind: "advance";
      readonly intent: CardIntent;
      readonly moved: boolean;
      readonly landing: "none" | "card" | "opener";
    }
  | {
      readonly kind: "unfold";
      readonly entry: Entry;
      readonly transferOpenerFocus: boolean;
    }
  | { readonly kind: "yield" }
  | { readonly kind: "close"; readonly landing: "none" | "target" };

/** Matches an inventory thread item by its logged id, stable root key, or item id. */
const matchesThread = (candidate: Item, idOrKey: string) =>
  candidate.thread.id === idOrKey ||
  candidate.thread.key === idOrKey ||
  candidate.id === idOrKey;

/** Finds the inventory row, thread choice, item, and index holding `idOrKey`. */
export function findThreadEntry(
  inventory: readonly Entry[],
  idOrKey: string,
): { entry: Entry; choice: Choice; item: Item; index: number } | null {
  for (const entry of inventory) {
    const choice = threadReading(entry);
    if (!choice) continue;
    const index = choice.items.findIndex((candidate) =>
      matchesThread(candidate, idOrKey),
    );
    const item = index >= 0 ? choice.items[index] : undefined;
    if (item) return { entry, choice, item, index };
  }
  return null;
}

/** Picks the margin row whose threads represent a target's thread ids: the row already
 *  shown if it still belongs to the target, otherwise the first unseated row holding any
 *  of `threadIds`. Shared by keyboard arrivals (`threadEntryAt`) and post-settlement
 *  advancement (`advanceCardIntent`). */
export function pickThreadEntryForTarget(
  inventory: readonly Entry[],
  threadIds: readonly string[],
  shownEntryKey: string | null,
  seated: (id: string) => boolean,
): Entry | null {
  if (!threadIds.length) return null;
  const here = (entry: Entry) => {
    const choice = threadReading(entry);
    return Boolean(
      choice &&
      choice.items.some((item) => threadIds.includes(item.thread.id)) &&
      !seated(choice.items[0].thread.id),
    );
  };
  return (
    (shownEntryKey
      ? inventory.find((entry) => entry.key === shownEntryKey && here(entry))
      : undefined) ??
    inventory.find(here) ??
    null
  );
}

/** Derives where the open margin card stands now from `intent` and the live `inventory`.
 *  Returns `null` once the thread leaves the margin or is seated in a widget's outlet. */
export function resolveCard(
  intent: CardIntent | null,
  inventory: readonly Entry[],
  seated: { readonly has: (id: string) => boolean },
): ResolvedCard | null {
  if (!intent) return null;
  const found = findThreadEntry(inventory, intent.threadKey);
  if (!found || seated.has(found.item.thread.id)) return null;
  return {
    intent,
    entry: found.entry,
    choice: found.choice,
    item: found.item,
    index: found.index,
    threadId: found.item.thread.id,
    threadKey: found.item.thread.key,
    moved: found.entry.key !== intent.entryKey,
  };
}

/** Computes the next card intent when the open thread leaves (resolved or withdrawn):
 *  the next thread in the same row (clamped to the previous index), else the first
 *  unseated row holding another thread at the same target, else `null`. */
export function advanceCardIntent(
  prev: CardIntent,
  inventory: readonly Entry[],
  targetThreadIds: readonly string[],
  seated: { readonly has: (id: string) => boolean },
): CardIntent | null {
  const sameRow = inventory.find((entry) => entry.key === prev.entryKey);
  const sameChoice = sameRow ? threadReading(sameRow) : null;
  if (sameRow && sameChoice && sameChoice.items.length > 0) {
    const nextIndex = Math.min(Math.max(0, prev.index), sameChoice.items.length - 1);
    const nextItem = sameChoice.items[nextIndex] ?? sameChoice.items[0];
    return {
      threadKey: nextItem.thread.key,
      entryKey: sameRow.key,
      index: nextIndex,
      accompanies: prev.accompanies,
      forced: prev.forced,
      disclosed: prev.disclosed,
      origin: null,
    };
  }
  const nextEntry = pickThreadEntryForTarget(inventory, targetThreadIds, null, (id) =>
    seated.has(id),
  );
  const nextChoice = nextEntry ? threadReading(nextEntry) : null;
  if (!nextEntry || !nextChoice) return null;
  const nextItem = nextChoice.items[0];
  return {
    threadKey: nextItem.thread.key,
    entryKey: nextEntry.key,
    index: 0,
    accompanies: true,
    forced: true,
    disclosed: false,
    origin: null,
  };
}

/** What the card would stand at for one thread of the new inventory: its entry, the
 *  place it moves to there, whether that is another entry than the card stood at, and
 *  the control it would hang from (`controlFor`). */
type CardAt = {
  readonly entry: Entry;
  readonly intent: CardIntent;
  readonly moved: boolean;
  readonly control: { readonly state: ControlState; readonly changed: boolean };
};
/** How the margin's new inventory stands for the card's thread (`readCard`): what the
 *  opening reads of it to choose what becomes of the thread (records/thread/destination.js,
 *  `entriesChanged`), and where the card would stand for each choice: at the thread's
 *  own entry (`here`, none once the inventory no longer holds it, as once it is resolved,
 *  withdrawn or seated in a widget), or at the next thread at its place (`next`). */
export type CardReading = {
  readonly entries: CardEntries;
  readonly here: CardAt | null;
  readonly next: CardAt | null;
};
const stands = (state: ControlState) => (state === "needs-unfold" ? "unfold" : state);

/** Reads how the margin's new inventory stands for the card's place `prev`: where its
 *  thread stands now, else the next thread at the same place (`advanceCardIntent`), each
 *  with the control the card would hang from, read before the rail draws it
 *  (`controlFor`). */
export function readCard({
  prev,
  posture,
  inventory,
  targetThreadIds,
  seated,
  room,
  accompaniesOnMove,
  controlFor,
}: {
  prev: CardIntent;
  posture: FocusPosture;
  inventory: readonly Entry[];
  targetThreadIds: readonly string[];
  seated: { readonly has: (id: string) => boolean };
  room: boolean;
  accompaniesOnMove: (entry: Entry) => boolean;
  controlFor: (
    entry: Entry,
    options: { accompanies: boolean; forced: boolean },
  ) => { state: ControlState; changed: boolean };
}): CardReading {
  const inCard = posture === "in-card";
  const resolved = resolveCard(prev, inventory, seated);
  if (resolved) {
    const accompanies =
      resolved.moved && accompaniesOnMove(resolved.entry) ? true : prev.accompanies;
    const intent: CardIntent = resolved.moved
      ? {
          ...prev,
          entryKey: resolved.entry.key,
          index: resolved.index,
          accompanies,
          disclosed: false,
          origin: null,
        }
      : resolved.index !== prev.index
        ? { ...prev, index: resolved.index }
        : prev;
    const control = controlFor(resolved.entry, intent);
    return {
      entries: { here: stands(control.state), room, inCard, next: null },
      here: { entry: resolved.entry, intent, moved: resolved.moved, control },
      next: null,
    };
  }
  const advanced = advanceCardIntent(prev, inventory, targetThreadIds, seated);
  const found = advanced ? resolveCard(advanced, inventory, seated) : null;
  const next: CardAt | null =
    advanced && found
      ? {
          entry: found.entry,
          intent: advanced,
          moved: advanced.entryKey !== prev.entryKey,
          control: controlFor(found.entry, advanced),
        }
      : null;
  return {
    entries: {
      here: "gone",
      room,
      inCard,
      next: next && {
        key: next.intent.threadKey,
        stands: stands(next.control.state),
        moved: next.moved,
      },
    },
    here: null,
    next,
  };
}

/** Where the card stands, and where the user lands, for what the opening chose
 *  (`CardChoice`): a thread kept stays at its entry, unfolding a fold that hides its
 *  control, and carrying a user who stood on the card's opener to the control it hangs
 *  from now where that changed; a thread let go leaves the card; a closed one lets a user
 *  who was in the card go beside its target; and a step on puts the card at the next
 *  thread, with a user who was in the card in it, or unfolds the fold that hides it. */
export function placeCard(
  choice: CardChoice,
  { here, next }: CardReading,
  posture: FocusPosture,
): CardTransition {
  const onOpener = posture === "on-opener";
  if (choice === "yield") return { kind: "yield" };
  if (choice === "close")
    return { kind: "close", landing: posture === "in-card" ? "target" : "none" };
  const at = (choice === "keep" ? (here ?? next) : next)!;
  if (at.control.state === "needs-unfold")
    return { kind: "unfold", entry: at.entry, transferOpenerFocus: onOpener };
  if (choice === "keep")
    return {
      kind: "stay",
      intent: at.intent,
      moved: at.moved,
      landing: onOpener && at.control.changed ? "opener" : "none",
    };
  return {
    kind: "advance",
    intent: at.intent,
    moved: at.moved,
    landing:
      posture === "in-card"
        ? "card"
        : onOpener && at.control.changed
          ? "opener"
          : "none",
  };
}
