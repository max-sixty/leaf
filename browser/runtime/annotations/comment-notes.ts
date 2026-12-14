/* The accessible comment note for each authored block carrying comments.
 *
 * A painted range builds no accessibility node, so a block cannot say by itself that it
 * carries comments. Each commented block gets one native button saying how many, which
 * enters the block's first thread. The button stands on the details shelf, and the block
 * names it as its details (features/details-shelf.js, `relateNote`).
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
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { counted } from "../lib/words.js";
import { aimTargetAt, annotationAt, captured } from "../readings/anchor-resolution.js";
import { elementByIdWith } from "../readings/passages.js";
import { relateNote, unrelateNote } from "../features/details-shelf.js";
import { spokenSubject } from "../base/contribution-model.js";
import { pressAttributes } from "../lib/controls.js";
import { elementRef } from "../lib/effect-helpers.js";
import { inChrome } from "../base/ui-marks.js";
import { objectIds } from "../base/ids.js";
import { anchorLabelWith } from "../records/thread/messages.js";
import { placedThread, type Placement } from "../records/thread/anchor-placement.js";
import type { ThreadCollection } from "../records/thread/state.js";
import { targetElement, targetSegments } from "../readings/resolved-target.js";
import { threadCollectionAtom } from "../records/thread/state.js";
import { runtimeAtoms } from "../state/context.js";
import type { AtomRead } from "../base/state-atom.js";

type Thread = ThreadCollection["threads"][number];

type Note = Readonly<{
  key: string;
  block: Element;
  first: string;
  count: string;
  label: string;
}>;

// Where a thread's notes stand, by its placement: at each block its passage spans, or at
// its element. A resolved thread, and one the shown version doesn't hold, stand nowhere.
function seatsOf(get: AtomRead, thread: Thread, found: Placement | undefined) {
  if (!found || found.status === "outdated" || thread.resolved) return [];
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
  const section = thread.anchor?.section;
  const holders = blocks.filter(Boolean).length
    ? blocks
    : [section ? elementByIdWith(get, section) : null];
  return holders.filter(
    (holder): holder is Element => Boolean(holder) && !inChrome(holder as Element),
  );
}

// The notes, in the order the threads come: each block's threads, and a key that stays
// with the note. A block that stays keeps its note, so the note enters the next thread
// once its first resolves; and the notes whose blocks left the page wait in page order
// under the thread they entered, and each new block that enters it takes the first, so
// a block the page draws anew keeps its note, and the user on it stays there. A note
// neither finds is keyed by the block it first stands for.
const noteIds = objectIds();
const notesAtom = Atom.make((get): readonly Note[] => {
  const threadsAt = new Map<Element, string[]>();
  for (const thread of get(threadCollectionAtom).threads)
    for (const block of seatsOf(get, thread, placedThread(get, thread.id)))
      threadsAt.set(block, [...(threadsAt.get(block) ?? []), thread.id]);
  const before = Option.getOrElse(get.self<readonly Note[]>(), () => []);
  const kept = new Map<Element, string>();
  const waiting = new Map<string, string[]>();
  for (const note of before)
    if (threadsAt.has(note.block) && note.block.isConnected)
      kept.set(note.block, note.key);
    else waiting.set(note.first, [...(waiting.get(note.first) ?? []), note.key]);
  return [...threadsAt].map(([block, threads]) => {
    const first = threads[0] as string;
    const count = counted(threads.length, "comment");
    const anchor = captured(aimTargetAt(block))?.anchor;
    return {
      key: kept.get(block) ?? waiting.get(first)?.shift() ?? `note:${noteIds(block)}`,
      block,
      first,
      count,
      label: anchor
        ? `${count} on ${spokenSubject(anchorLabelWith(get, anchor))}`
        : count,
    };
  });
});
const NotesShare = UiAtom.share(notesAtom, { name: "CommentNotes" });

// A revision that keeps a commented block writes its own `aria-details` over the name
// the block gave its note, so each document presented names the note again
// (features/details-shelf.js, `relateNote`).
const presentedAtom = Atom.make((get) => presentedOf(get(runtimeAtoms.document)));
const presentedOf = objectIds();
const PresentedShare = UiAtom.share(presentedAtom, { name: "CommentNotesPresented" });

/** The block a note stands for names it as its details, for as long as the note stands,
 *  and again with each document presented. */
const NameNote = Mount.make(
  "CommentNotes.name",
  { args: { block: elementRef(), presented: Schema.Number } },
  (
    note: HTMLButtonElement,
    args: { block: Element; presented: number },
    changes: Stream.Stream<{ block: Element; presented: number }>,
  ) =>
    Effect.gen(function* () {
      let block = args.block;
      relateNote(block, note);
      yield* Effect.addFinalizer(() => Effect.sync(() => unrelateNote(block, note)));
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          block = next.block;
          relateNote(block, note);
        }),
      );
      return Component.noop;
    }),
);

/** Enter the thread a note's press enters, which the application provides
 *  (`commentNotesLayer`). */
export class OpenNote extends Command.Service<OpenNote>()("CommentNotes.open", {
  args: { thread: Schema.String },
}) {}
export const commentNotesLayer = (
  openThread: (id: string, options: { part: "thread" }) => unknown,
) =>
  OpenNote.toLayer(({ thread }) =>
    Effect.sync(() => void openThread(thread, { part: "thread" })),
  );

const NotesMessage = UiSchema.TaggedEnum({ Pressed: { thread: Schema.String } });

/** The page's comment notes, which the chrome draws for as long as it stands
 *  (document-root.js). */
export const CommentNotes = Html.component({
  name: "leaf/CommentNotes",
  model: Schema.Null,
  message: NotesMessage,
  reads: { notes: NotesShare, presented: PresentedShare },
}).make({
  init: () => null,
  update: {
    Pressed: ($, { thread }) => $.run(OpenNote.make({ thread })),
  },
  view: (h) =>
    h.div.attrs({ class: "lf-details-shelf" }).children(
      h.reads.notes.map((note) =>
        // A proxy shows nothing of its own, so it takes no tooltip either.
        h.button
          .key(note.key)
          .attrs({
            ...pressAttributes("proxy", "lf-mark-note"),
            tabindex: "-1",
            "aria-label": note.label,
          })
          .on("click", NotesMessage.Pressed({ thread: note.first }))
          .onMount(NameNote({ block: note.block, presented: h.reads.presented }))
          .children(note.count),
      ),
    ),
});
