/* The accessible comment note for each authored block carrying comments.
 *
 * A painted range builds no accessibility node, so a block cannot say by itself that it
 * carries comments. Each commented block gets one native button saying how many, which
 * enters the block's first thread. The button stands on the details shelf, and the block
 * names it as its details (features/details-shelf.js, `relatedNote`).
 *
 * The notes stand together, so each is named for the block it counts as a thread's quote
 * names it, cut to a spoken name's length ("2 comments on § paragraph · The first…"),
 * while it shows only the count, which the name begins with.
 *
 * What the notes say is a reading (`notesAtom`) of where placement stands each thread
 * (records/thread/anchor-placement.js, `placedThread`), through `get`: the blocks an
 * unresolved thread's passage spans, or its element, or the section it names. A thread
 * placed again moves its notes as it is placed, with no pass of the document behind it.
 * `CommentNotes`, which the chrome draws (document-root.js), draws them, each keyed so it
 * stays the same node, and a user on it stays there, while its block stays or the page
 * draws its block anew (`notesAtom`); one passage across several blocks gives each a note
 * entering the same thread.
 *
 * A keyboard reaches a block's threads from the block itself (`c`, `t`) and through its
 * margin row. The note is a proxy for its block (control-faces.js, `proxy`): focus on it
 * rings the block and brings it into view (features/details-shelf.js).
 */
import { Atom, Html, Option, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import { counted } from "../lib/words.js";
import { inlineText } from "../lib/inline.js";
import {
  aimTargetAt,
  annotationAt,
  awaitsDrawing,
  captured,
} from "../readings/anchor-resolution.js";
import { elementByIdWith } from "../readings/passages.js";
import { relatedNote } from "../features/details-shelf.js";
import { OpenThread } from "../host/leaf-services.js";
import { spokenSubject } from "../base/contribution-model.js";
import { pressAttributes } from "../lib/controls.js";
import { inChrome } from "../base/ui-marks.js";
import { anchorLabelWith } from "../records/thread/messages.js";
import { placedThread, type Placement } from "../records/thread/anchor-placement.js";
import type { ThreadCollection } from "../records/thread/state.js";
import { targetElement, targetSegments } from "../readings/resolved-target.js";
import { threadCollectionAtom } from "../records/thread/state.js";
import { eventInvalidation, type AtomRead } from "../base/state-atom.js";
import { pagePresented } from "../base/page-paint.js";
import { PRESENTATION } from "../readings/presentation.js";

type Thread = ThreadCollection["threads"][number];

type Note = Readonly<{
  key: string;
  block: Element;
  first: string;
  count: string;
  label: string;
}>;

const presented = eventInvalidation(document, PRESENTATION);

// Where a thread's notes stand, by its placement: at each block its passage spans, or
// at its element. A resolved thread, and one the shown revision doesn't hold, stand
// nowhere.
function seatsOf(get: AtomRead, thread: Thread, found: Placement | undefined) {
  if (!found || found.status === "outdated" || thread.resolved) return [];
  // Let a part drawn during startup take the note directly, without first naming
  // it on the loading placeholder. At presentation a widget still waiting to draw
  // (such as a document in a closed tab) takes the note until its part appears.
  if (awaitsDrawing(thread.anchor, found) && !pagePresented()) {
    get(presented);
    return [];
  }
  // A passage seats a note at each block it spans, by the rule its `place` follows:
  // inside a datum, the datum stands for text no block holds.
  const fallback = found.datumElement ? () => found.datumElement : undefined;
  const blocks = targetElement(found)
    ? [found.place]
    : [
        ...new Set(
          targetSegments(found).map((segment) => annotationAt(segment.node, fallback)),
        ),
      ];
  const section = thread.anchor?.element;
  const holders = blocks.filter(Boolean).length
    ? blocks
    : [section ? elementByIdWith(get, section) : null];
  return holders.filter(
    (holder): holder is Element => Boolean(holder) && !inChrome(holder as Element),
  );
}

// The notes, in the order the threads come: each block's first thread and how many, and
// a key that stays with the note. A block that stays keeps its note, so the note enters
// the next thread once its first resolves; and the notes whose blocks left the page wait
// in page order under the thread they entered, and each new block that enters it takes
// the first, so a block the page draws anew keeps its note, and the user on it stays
// there. A note neither finds takes a key no note has had (`minted`).
type Notes = Readonly<{ notes: readonly Note[]; minted: number }>;
const notesAtom = Atom.make((get): Notes => {
  const threadsAt = new Map<Element, { first: string; count: number }>();
  for (const thread of get(threadCollectionAtom).threads)
    for (const block of seatsOf(get, thread, placedThread(get, thread.id))) {
      const held = threadsAt.get(block);
      if (held) held.count += 1;
      else threadsAt.set(block, { first: thread.id, count: 1 });
    }
  const before = Option.getOrElse(get.self<Notes>(), () => ({ notes: [], minted: 0 }));
  const stays = (note: Note) => threadsAt.has(note.block) && note.block.isConnected;
  const kept = new Map(
    before.notes.filter(stays).map((note) => [note.block, note.key] as const),
  );
  // Reversed, so each queue gives up its first in page order from its end.
  const waiting = Map.groupBy(
    before.notes.filter((note) => !stays(note)).reverse(),
    (note) => note.first,
  );
  let minted = before.minted;
  const notes = [...threadsAt].map(([block, { first, count: threads }]) => {
    const count = counted(threads, "comment");
    const anchor = captured(aimTargetAt(block))?.anchor;
    return {
      key: kept.get(block) ?? waiting.get(first)?.pop()?.key ?? `note:${(minted += 1)}`,
      block,
      first,
      count,
      label: anchor
        ? `${count} on ${spokenSubject(inlineText(anchorLabelWith(get, anchor)))}`
        : count,
    };
  });
  return { notes, minted };
});
const NotesShare = UiAtom.share(notesAtom, { name: "CommentNotes" });

// The block each note stands for, by the note's key.
const blocksByKey = Atom.make(
  (get) => new Map(get(notesAtom).notes.map((note) => [note.key, note.block])),
);
/** The block a note stands for names it as its details, for as long as the note
 *  stands. */
const NameNote = relatedNote("CommentNotes.name", blocksByKey);

const NotesMessage = UiSchema.TaggedEnum({ Pressed: { thread: Schema.String } });

/** The page's comment notes, which the chrome draws for as long as it stands
 *  (document-root.js). */
export const CommentNotes = Html.component({
  name: "leaf/CommentNotes",
  model: Schema.Null,
  message: NotesMessage,
  reads: { notes: NotesShare },
}).make({
  init: () => null,
  update: {
    Pressed: ($, { thread }) => $.run(OpenThread.make({ thread })),
  },
  view: (h) =>
    h.div.attrs({ class: "lf-details-shelf" }).children(
      h.reads.notes.notes.map((note) =>
        // A proxy shows nothing of its own, so it takes no tooltip either.
        h.button
          .key(note.key)
          .attrs({
            ...pressAttributes("proxy", "lf-mark-note"),
            tabindex: "-1",
            "aria-label": note.label,
          })
          .on("click", NotesMessage.Pressed({ thread: note.first }))
          .onMount(NameNote({ key: note.key }))
          .children(note.count),
      ),
    ),
});
