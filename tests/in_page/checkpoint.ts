/* The checkpoint the tab keeps for the entry the page stands on, once the page leaves it
   or hides (records/history.ts, `EntryRecord`; prepaint.ts, `lfCheckpoint`). It imports
   only the runtime's types, since a test reads the checkpoint of a document whose
   runtime it keeps from starting. */
import type { EntryRecord } from "/runtime/check-api.js";

const checkpoint = (): EntryRecord => {
  const kept = sessionStorage.getItem(
    `${document.documentElement.dataset["lfPageScope"]}lf-checkpoint:${navigation.currentEntry?.key}`,
  );
  if (kept === null) throw new Error("the tab keeps no checkpoint for this entry");
  return JSON.parse(kept) as EntryRecord;
};

/** The words of the page's own the checkpoint holds selected, or null where it holds
 *  none. */
export function selectedWords(): string | null {
  const { selection } = checkpoint();
  return selection && "anchor" in selection ? (selection.anchor.quote ?? null) : null;
}

/** The value each control the checkpoint carries holds, by the control's id, null for
 *  one whose state is no value, leaving out the words typed into an editor. */
export function carriedValues(): Record<string, string | null> {
  return Object.fromEntries(
    (checkpoint().controls ?? []).flatMap((record) =>
      "words" in record
        ? []
        : [
            [
              record.id,
              record.state && "value" in record.state ? record.state.value : null,
            ],
          ],
    ),
  );
}
