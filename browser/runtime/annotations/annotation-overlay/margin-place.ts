/* Canonical state and transition rules for the user's open margin card place.

   Only the user's intent (`CardIntent`) is stored: which thread they asked to read
   (`threadKey`, constant across optimistic pending -> canonical server ID upgrades and
   across revisions that move the thread to another margin row), plus the row/index it
   stood at so resolving or withdrawing it advances to the next thread at the same place.
   No inventory reading, thread record, or DOM node is stored in state; everything about
   where the thread stands now is derived from the live inventory (`resolveCard`). */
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
  readonly targetId: string;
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
      targetId: sameRow.targetId,
      index: nextIndex,
      accompanies: prev.accompanies,
      forced: prev.forced,
      disclosed: prev.disclosed,
      origin: null,
    };
  }
  const nextEntry = pickThreadEntryForTarget(
    inventory,
    targetThreadIds,
    null,
    (id) => claimed.has(id),
  );
  const nextChoice = nextEntry ? threadReading(nextEntry) : null;
  if (!nextEntry || !nextChoice) return null;
  const nextItem = nextChoice.items[0];
  return {
    threadKey: threadKey(nextItem.thread),
    entryKey: nextEntry.key,
    targetId: nextEntry.targetId,
    index: 0,
    accompanies: true,
    forced: true,
    disclosed: false,
    origin: null,
  };
}
