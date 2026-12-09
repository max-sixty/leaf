/* Canonical state and transition rules for the user's open margin card place: which
   thread the card shows and where focus lands after a reading.

   Only the user's intent (`CardIntent`) is stored: which thread they asked to read
   (`threadKey`, constant across optimistic pending -> canonical server ID upgrades and
   across revisions that move the thread to another margin row), plus the row/index it
   stood at so resolving or withdrawing it advances to the next thread at the same place.
   No inventory reading, thread record, or DOM node is stored in state; everything about
   where the thread stands now is derived from the live inventory (`resolveCard`), and
   `decideCardTransition` decides both the card's next intent and where focus lands.

   Resolve moves the card on to the next open thread at its passage, the one after the
   resolved thread in the card's count ("1/3"), else the one before, and stands the user
   on it, so the page never moves. Where its passage holds no other thread, the card
   moves on to one on another passage of the same target, the one a keyboard arrival at
   the target shows (`pickThreadEntryForTarget`); at a target with no other thread the
   card closes, and a user who was in it is let go beside the target, as the card's
   Escape does, so nothing stands where the card stood. Landing that user on the target
   instead raised the empty comment box that rests beside a focused target
   (composing/surface.js, `restFab`) in the card's place, and the thread read as giving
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
import { threadKey } from "../../state/thread/model.js";
import type { InventoryEntry as Entry } from "../../features/annotation-inventory.js";
import type {
  ThreadChoice as Choice,
  ThreadItem as Item,
} from "../../features/margin-model.js";
import type { SendFrame } from "../../records/thread/destination.js";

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

/** One unified decision for what the open card shows and where focus lands after a
 *  reading (`decideCardTransition`). */
export type CardTransition =
  | {
      readonly kind: "stay";
      readonly intent: CardIntent;
      readonly resolved: ResolvedCard;
      readonly moved: boolean;
      readonly resetPlacement: boolean;
      readonly clearHeightCap: boolean;
      readonly landing: "none" | "opener";
    }
  | {
      readonly kind: "advance";
      readonly intent: CardIntent;
      readonly resolved: ResolvedCard;
      readonly moved: boolean;
      readonly landing: "none" | "card" | "opener";
    }
  | {
      readonly kind: "unfold";
      readonly entry: Entry;
      readonly transferOpenerFocus: boolean;
    }
  | { readonly kind: "yield"; readonly threadId: string }
  | { readonly kind: "close"; readonly landing: "none" | "target" };

/** Matches an inventory thread item by its logged id, stable root key, or item id. */
const matchesThread = (candidate: Item, idOrKey: string) =>
  candidate.thread.id === idOrKey ||
  threadKey(candidate.thread) === idOrKey ||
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
 *  Returns `null` once the thread leaves the margin or is claimed by a widget seat. */
export function resolveCard(
  intent: CardIntent | null,
  inventory: readonly Entry[],
  claimed: { readonly has: (id: string) => boolean },
): ResolvedCard | null {
  if (!intent) return null;
  const found = findThreadEntry(inventory, intent.threadKey);
  if (!found || claimed.has(found.item.thread.id)) return null;
  return {
    intent,
    entry: found.entry,
    choice: found.choice,
    item: found.item,
    index: found.index,
    threadId: found.item.thread.id,
    threadKey: threadKey(found.item.thread),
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
  claimed: { readonly has: (id: string) => boolean },
): CardIntent | null {
  const sameRow = inventory.find((entry) => entry.key === prev.entryKey);
  const sameChoice = sameRow ? threadReading(sameRow) : null;
  if (sameRow && sameChoice && sameChoice.items.length > 0) {
    const nextIndex = Math.min(Math.max(0, prev.index), sameChoice.items.length - 1);
    const nextItem = sameChoice.items[nextIndex] ?? sameChoice.items[0];
    return {
      threadKey: threadKey(nextItem.thread),
      entryKey: sameRow.key,
      index: nextIndex,
      accompanies: prev.accompanies,
      forced: prev.forced,
      disclosed: prev.disclosed,
      origin: null,
    };
  }
  const nextEntry = pickThreadEntryForTarget(inventory, targetThreadIds, null, (id) =>
    claimed.has(id),
  );
  const nextChoice = nextEntry ? threadReading(nextEntry) : null;
  if (!nextEntry || !nextChoice) return null;
  const nextItem = nextChoice.items[0];
  return {
    threadKey: threadKey(nextItem.thread),
    entryKey: nextEntry.key,
    index: 0,
    accompanies: true,
    forced: true,
    disclosed: false,
    origin: null,
  };
}

/** Single decision owner for what an open margin card shows and where focus lands after a
 *  reading: stay (in place or moved to another row), advance to the next thread at the
 *  same passage/target, unfold a folded owner, yield to the floating panel (at phone width
 *  or when a thread leaves the margin while the user is in the card or editing a reply),
 *  or close. */
export function decideCardTransition({
  prev,
  posture,
  carriedByPass,
  inventory,
  targetThreadIds,
  claimed,
  standing,
  editing = false,
  room,
  accompaniesOnMove,
  controlFor,
}: {
  prev: CardIntent;
  posture: FocusPosture;
  carriedByPass: boolean;
  inventory: readonly Entry[];
  targetThreadIds: readonly string[];
  claimed: { readonly has: (id: string) => boolean };
  standing: { readonly id: string; readonly resolved: unknown } | null;
  editing?: boolean;
  room: boolean;
  accompaniesOnMove: (entry: Entry) => boolean;
  controlFor: (
    entry: Entry,
    options: { accompanies: boolean; forced: boolean },
  ) => { state: ControlState; changed: boolean };
}): CardTransition {
  const closeLanding: "none" | "target" =
    posture === "in-card" && !carriedByPass ? "target" : "none";
  const resolved = resolveCard(prev, inventory, claimed);

  if (resolved) {
    if (!room) return { kind: "yield", threadId: resolved.threadId };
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
    if (control.state === "needs-unfold")
      return {
        kind: "unfold",
        entry: resolved.entry,
        transferOpenerFocus: posture === "on-opener",
      };
    if (control.state === "unavailable")
      return { kind: "close", landing: closeLanding };
    return {
      kind: "stay",
      intent,
      resolved,
      moved: resolved.moved,
      resetPlacement: resolved.moved || control.changed,
      clearHeightCap: resolved.moved,
      landing: posture === "on-opener" && control.changed ? "opener" : "none",
    };
  }

  const isClaimed = Boolean(standing && claimed.has(standing.id));
  if (isClaimed) return { kind: "close", landing: "none" };
  if (standing && (!standing.resolved || editing)) {
    if (!carriedByPass && (posture === "in-card" || editing))
      return { kind: "yield", threadId: standing.id };
    return { kind: "close", landing: closeLanding };
  }

  const advanced = advanceCardIntent(prev, inventory, targetThreadIds, claimed);
  const advancedResolved = advanced ? resolveCard(advanced, inventory, claimed) : null;
  if (!advanced || !advancedResolved) return { kind: "close", landing: closeLanding };

  const moved = advanced.entryKey !== prev.entryKey;
  if (!room)
    return !moved
      ? { kind: "yield", threadId: advancedResolved.threadId }
      : { kind: "close", landing: closeLanding };

  const control = controlFor(advancedResolved.entry, advanced);
  if (control.state === "needs-unfold")
    return {
      kind: "unfold",
      entry: advancedResolved.entry,
      transferOpenerFocus: posture === "on-opener",
    };
  if (control.state === "unavailable") return { kind: "close", landing: closeLanding };

  return {
    kind: "advance",
    intent: advanced,
    resolved: advancedResolved,
    moved,
    landing:
      posture === "in-card"
        ? "card"
        : posture === "on-opener" && control.changed
          ? "opener"
          : "none",
  };
}
