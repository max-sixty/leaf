/* Compiled from margin-place.ts by build/typescript.mjs; edit that file. */ /* Canonical state and transition rules for the open margin card's place: where the card
   stands for the thread the open thread's reading puts in it
   (records/thread/destination.js, `drawnAtom`), and where focus lands after a reading.

   Only the card's place (`CardIntent`) is stored: the thread it was set for (`threadKey`,
   constant across optimistic pending -> canonical server ID upgrades and across
   revisions that move the thread to another margin row), plus the row/index it stood at
   so resolving or withdrawing it advances to the next thread at the same place. Which
   thread the card shows is the reading's. No inventory reading, thread record, or DOM
   node is stored in state; everything about where the thread stands now is derived from
   the live inventory (`resolveCard`), and `decideCardTransition` decides both the card's
   next place and where focus lands, once the opening has said what becomes of a thread
   the inventory no longer holds (records/thread/destination.js, `leaveMargin`).

   Resolve moves the card on to the next open thread at its passage, the one after the
   resolved thread in the card's count ("1/3"), else the one before, and stands the user
   on it, so the page never moves, unless the next thread is on a part its widget has
   yet to draw, as another minute of a replay: the user then travels to it, and the widget
   draws that part. Where its passage holds no other thread, the card moves on to one on
   another passage of the same target, the one a keyboard arrival at the target shows
   (`pickThreadEntryForTarget`); at a target with no other thread the
   card closes, and a user who was in it is let go beside the target, as the card's
   Escape does, so nothing stands where the card stood. Landing that user on the target
   instead raised the empty comment box that rests beside a focused target
   (composing/comment-destination.js, `letBoxRest`) in the card's place, and the thread read as giving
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












/** The minimal user intent for an open margin card: plain data, no derived readings
 *  and no DOM nodes. `route` is a token of the showing that asked for the card
 *  (`show`, margin-card.js), which waits for the card to stand for it. */










/** The live derived reading of an open margin card against the current inventory. */











/** Where focus stood before a margin pass (`in-card`, on its `opener`, or elsewhere). */


/** Availability of the margin control an entry's card hangs from. */


/** One unified decision for what the open card shows and where focus lands after a
 *  reading (`decideCardTransition`). */






















/** Matches an inventory thread item by its logged id, stable root key, or item id. */
const matchesThread = (candidate      , idOrKey        ) =>
  candidate.thread.id === idOrKey ||
  candidate.thread.key === idOrKey ||
  candidate.id === idOrKey;

/** Finds the inventory row, thread choice, item, and index holding `idOrKey`. */
export function findThreadEntry(
  inventory                  ,
  idOrKey        ,
)                                                                     {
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
  inventory                  ,
  threadIds                   ,
  shownEntryKey               ,
  seated                         ,
)               {
  if (!threadIds.length) return null;
  const here = (entry       ) => {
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
  intent                   ,
  inventory                  ,
  seated                                           ,
)                      {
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
  prev            ,
  inventory                  ,
  targetThreadIds                   ,
  seated                                           ,
)                    {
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
      disclosed: prev.disclosed,
      origin: null,
      route: null,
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
    disclosed: false,
    origin: null,
    route: null,
  };
}

/** Single decision owner for what an open margin card shows and where focus lands after a
 *  reading: stay (in place or moved to another row), advance to the next thread at the
 *  same passage/target, unfold a folded owner, yield (leave the thread open where the
 *  card can't stand it, as at phone width, for a seat or the floating panel to draw;
 *  records/thread/destination.js, `leaveMargin`, `drawnAtom`), or close. */
export function decideCardTransition({
  prev,
  posture,
  inventory,
  targetThreadIds,
  seated,
  leave,
  room,
  accompaniesOnMove,
  controlFor,
}












 )                 {
  const closeLanding                    = posture === "in-card" ? "target" : "none";
  const resolved = resolveCard(prev, inventory, seated);

  if (resolved) {
    if (!room) return { kind: "yield" };
    const accompanies =
      resolved.moved && accompaniesOnMove(resolved.entry) ? true : prev.accompanies;
    const intent             = resolved.moved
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
    const control = controlFor(resolved.entry, intent.accompanies);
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
      moved: resolved.moved,
      landing: posture === "on-opener" && control.changed ? "opener" : "none",
    };
  }

  const advanced = advanceCardIntent(prev, inventory, targetThreadIds, seated);
  const found = resolveCard(advanced, inventory, seated);
  const moved = advanced?.entryKey !== prev.entryKey;
  const control =
    advanced && found && (room || !moved)
      ? controlFor(found.entry, advanced.accompanies)
      : null;
  // The opening waits at its own thread while a fold hides the next one.
  const folded = control?.state === "needs-unfold";
  const next = folded
    ? prev.threadKey
    : control?.state === "ready"
      ? advanced .threadKey
      : null;
  const left = leave(posture === "in-card", next);
  if (left === "stays") return { kind: "yield" };
  if (left === "closes" || !advanced || !found || !control)
    return { kind: "close", landing: closeLanding };
  if (folded)
    return {
      kind: "unfold",
      entry: found.entry,
      transferOpenerFocus: posture === "on-opener",
    };

  return {
    kind: "advance",
    intent: advanced,
    moved,
    travels: left === "travels",
    landing:
      posture === "in-card"
        ? "card"
        : posture === "on-opener" && control.changed
          ? "opener"
          : "none",
  };
}
