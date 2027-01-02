/* Where "comment" goes from where the user stands: what `c` does there, the box it
   enters, and what shows it before the press.

   One live aim and then one climb. A selection outranks position; a captured target does
   too until the user is elsewhere. Below the aim, the answer walks outward from visible
   focus (`shownFocus`) or a held thread: the nearest thread's box, the nearest
   addressable element, then the page. An unringed mouse click on a control outside a
   thread leaves `c` on the page rather than hijacking it invisibly. Every destination is
   a box to write in and says so in the same sentence; the word is what varies. The thread
   the user is in is one place with its box wherever it is drawn, in the panel, a card or
   a widget's outlet, so one reading answers for all of them.

   Where a widget is the chat the page's threads are read in (`chatNow`), the page's own
   box is the chat's: a comment on the page, or on that widget whole, is written there,
   and one on an item the widget draws still opens beside the item.

   When `c` enters a box already standing on screen (the floating panel's field, an open
   anchored comment box, or a drawn thread's reply box), that box carries `c` in its
   placeholder (`publishInputHint`). When `c` would open a box beside a ringed target or
   an undrawn thread on one (`targetCommentHint`), the floating panel's end names that
   target with `c` (`Comment on <target>… c` / `Reply… c`) whenever no higher-priority
   action claims the slot. The maintainer chose visible-focus `c` plus the panel hint so
   `c` never silently targets an unmarked control. Focus scrolled out of sight leaves `c`
   on the page (`focusedPlace`). */
import { spell } from "../../dom/keyboard/bindings.js";
import {
  Atom,
  AtomRegistry,
  Command,
  Context,
  Effect,
  Equal,
  Layer,
  Option,
  Schema,
} from "/vendor/effect.js";
import { sameAnchor } from "../../base/anchor-coordinate.js";
import { eventSource } from "../../base/pointer.js";
import { type AtomRead, readAtom, until, weakFamily } from "../../base/state-atom.js";
import { REPLY_HINT } from "../../base/voice.js";
import { focused, shownFocus } from "../../dom/focus.js";
import { takesWords } from "../../dom/focus-targets.js";
import { GO_TO_OPEN, runsIf, type KeyScope } from "../../dom/keyboard/key-reading.js";
import { reportedKeys } from "../../dom/keyboard/key-scopes.js";
import { nativeLayers } from "../../dom/layer-stack.js";
import { inputCount } from "../../dom/user-inputs.js";
import { cancelRender, nextRender } from "../../lib/frame-pass.js";
import { isWithin } from "../../lib/composed-tree.js";
import { kindWord } from "../../readings/addressable-names.js";
import { anchoringIsReady } from "../../readings/anchor-resolution.js";
import { elementById } from "../../readings/passages.js";
import { focusOutOfSight, focusPlace } from "../../readings/user-place.js";
import {
  type Given,
  holdsDraft,
  publishInputHint,
  takerAt,
} from "../../records/comment-field.js";
import { heldQuestion } from "../../records/current-target.js";
import { findDraftHost } from "../../records/draft-editors.js";
import { PAGE_DRAFT } from "../../records/drafts.js";
import { EditorSessions } from "../../records/editor-sessions.js";
import { ThreadActions } from "../../records/thread/actions.js";
import { chatNow } from "../../records/thread/destination.js";
import { heldThread } from "../../records/thread/focus.js";
import { landInThread, threadInput } from "../../records/thread/landing.js";
import { placedThread } from "../../records/thread/placement.js";
import { drawnThreadId } from "../../records/thread/selectors.js";
import { threadNamed, threadStateAtom } from "../../records/thread/state.js";
import { threadsHereAtom } from "../../records/thread/thread-keys.js";
import { DRAWING } from "../../shared/shown-box.js";
import {
  box,
  boxAnchor,
  boxField,
  boxHoldsWork,
  CommentBox,
  commentKeys,
  commentOfferAtom,
  responseOffer,
} from "./box.js";
import { sameWords, selectedWords, selectsPageWords } from "./capture.js";
import { commentTarget } from "./comment-target.js";
import {
  barePassage,
  boxHoldsUser,
  commentOnWords,
  dismissSelection,
  holdsSelectedWords,
  offeredWords,
  pressSelecting,
} from "./page-selection.js";
import { ThreadDestinations } from "../../records/app-services.js";
import { runtimeAtoms } from "../../state/context.js";

type Here = ThreadDestinations["Service"];
type Comment = Context.Service.Shape<typeof CommentBox>;
// What a destination's press acts by: the comment box, the page's field, and the thread
// acts that open a thread's reply.
type Acting = Readonly<{
  comment: Comment;
  openPageField: () => unknown;
  threads: Context.Service.Shape<typeof ThreadActions>;
}>;

type Destination = {
  title: string;
  // The box it enters, where one already stands on screen.
  box: Element | null;
  // What the floating panel's end says when `c` opens a box not yet standing on screen
  // (a ringed target or an undrawn thread on one).
  panelHint?: string | null;
  go: (acting: Acting) => unknown;
};
// A picture, or the link that opens one, as a before-and-after pair's is.
const PICTURE = `${DRAWING}, a[href]:has(img)`;
const commenting = (word: string) => ({ title: `comment on the ${word}` });

// The element and threads where focus puts the user. Focus they have scrolled out of sight
// puts them nowhere in the page, so `c` writes where they are reading rather than taking
// them back to it: a walk's stop scrolled away from took the page back 1949 px at the
// median, and they backed out of 4 presses in 7 (panel/page-keys/controller.js lets go of
// it on any key). A reading through `get` follows the judgement of whether focus is in
// sight; a press as it runs (`now`) asks it of the page then.
function focusedPlace(get: AtomRead, here: Here, now: boolean) {
  const at = focused(get);
  const away = now ? focusPlace() === null : at && focusOutOfSight(get, at);
  if (at && at !== document.body && away)
    return { here: null, threadId: null, reply: null };
  const target = commentTarget(get);
  if (
    target &&
    target.element === chatNow(get)?.owner &&
    !target.anchor.item &&
    !heldThread(get)
  )
    return { here: null, threadId: null, reply: null };
  // The threads beside a gap are its neighbor's, not the removed words'.
  if (target?.revision) return { here: target, threadId: null, reply: null };
  const active = heldThread(get) ?? shownFocus(get) ?? (target ? at : null);
  // A ring or an arrow on a picture is about one spot of it, so a comment on the picture
  // passes over that thread, even beside its card.
  const spots = heldThread(get) !== null || !at?.matches(PICTURE);
  const threadId = here.threadAtCurrentLocation(get, active, { spots });
  // The thread the user is at: the one they hold, else the one drawn with their visible
  // place (or accompanying body focus).
  const drawn = here.threadHere(get, active);
  return {
    here: target,
    threadId,
    reply: drawn && drawnThreadId(drawn) === threadId ? threadInput(get, drawn) : null,
  };
}
function commentDestination(get: AtomRead, threads: Here, now = false): Destination {
  const anchor = boxAnchor(get);
  const field = get(boxField);
  // Words selected on the page outrank where the user stands, and a comment on them opens
  // beside them. The box standing for those words carries c: the panel's field while it
  // quotes them, or the box beside them. Words a mouse is still selecting have no box,
  // though the old words' box stands until the press completes. Only the box needs to know
  // which words are selected, so the title and the press read none of them.
  if (anchoringIsReady(get) && holdsSelectedWords(get))
    return {
      ...commenting("selection"),
      get box() {
        if (pressSelecting(get)) return null;
        const words = selectedWords(get);
        // A note kept in the panel's field covers the words the field would quote.
        if (sameWords(words, get(offeredWords)))
          return holdsDraft(get, PAGE_DRAFT) ? null : pageField();
        return sameWords(words, anchor) ? field : null;
      },
      go: ({ comment }) => commentOnWords(comment),
    };
  const { here, threadId, reply } = focusedPlace(get, threads, now);
  // The thread drawn with the user's place, such as the card beside it, is one place with
  // it, so its reply box is where c writes, even where the thread is about a block
  // enclosing a non-question control they stand on (for a question, `threadIdsAt` stops
  // at `questionBound`): a new thread there would close the card they are reading, and
  // starts from `s`, which chooses an element. An undrawn thread continues only where it
  // is about what they stand on: its target lies within the element they stand at, the
  // question holding focus, answered or not, else the element itself, or it names the
  // very target they stand on, as a thread on the point a chart's keys stand on does. So
  // with no card shown, an element inside a commented block takes a thread of its own.
  const target = threadId && placedThread(get, threadId)?.place;
  const continues =
    threadId &&
    (!here ||
      (target && isWithin(target, heldQuestion(get) ?? here.element)) ||
      sameAnchor(threadNamed(threadId, get(threadStateAtom))?.anchor, here.anchor));
  // A captured passage outranks the focus it preceded, but a kept draft is not a current
  // target: once the user lands elsewhere, Comment names that new place. The element
  // holding a passage is elsewhere too, since the user standing on it is about the whole
  // element. A bare passage's words are no longer selected here, so its box is no
  // destination, even while a press under way still shows it.
  if (
    anchor &&
    !barePassage(get) &&
    (boxHoldsUser(get) ||
      (!reply && !continues && (!here || sameAnchor(here.anchor, anchor))))
  )
    return {
      ...commenting(
        anchor.quote ? "selection" : kindWord(elementById(anchor.element)) || "element",
      ),
      box: field,
      go: ({ comment }) => comment.enter(),
    };
  if (reply || continues)
    return {
      ...commenting("thread"),
      box: reply,
      panelHint: reply ? null : REPLY_HINT,
      go: async ({ comment, threads }) => {
        const at =
          reply ??
          (await threads.threadActions.open(threadId!, {
            part: "reply",
            travel: false,
          }));
        if (!at) return;
        comment.dismiss();
        landInThread(at);
      },
    };
  if (here) {
    const word = here.anchor.item
      ? "item"
      : kindWord(elementById(here.anchor.element) ?? here.element);
    return {
      ...commenting(word),
      box: null,
      panelHint: `Comment on ${word}…`,
      go: ({ comment }) => comment.commentOn(here),
    };
  }
  const chat = chatNow(get)?.box;
  if (chat)
    return {
      title: "write in the chat",
      box: chat,
      go: ({ comment }) => {
        comment.dismiss();
        landInThread(chat);
      },
    };
  return {
    ...commenting("page"),
    box: pageField(),
    go: ({ openPageField }) => openPageField(),
  };
}
const pageField = () =>
  findDraftHost(PAGE_DRAFT)?.destination?.(PAGE_DRAFT)?.input() ?? null;

// Where `c` goes, read through `get`, which its row, Go-to's `c`, the floating panel's
// end (`targetCommentHint`) and what shows where `c` goes (`shownFrom`) read. The press reads
// the destination again as it runs: a key pressed on a control the user has scrolled away
// from lets go of it first and acts from what they see (panel/page-keys/controller.ts),
// which moves the destination between the reading the key was bound from and the press.
const reachFrom = weakFamily((here: Here) =>
  Atom.make((get) => {
    const { title, box, panelHint = null } = commentDestination(get, here);
    return { title, box, panelHint };
  }).pipe(
    Atom.withEquality<{ title: string; box: Element | null; panelHint: string | null }>(
      (a, b) => a.title === b.title && a.box === b.box && a.panelHint === b.panelHint,
    ),
  ),
);
/** The box `c` enters from where the user is. */
export const commentBox = (get: AtomRead, here: Here) => get(reachFrom(here)).box;
/** What the floating panel's end says when `c` opens a comment or reply on a target with
 *  no box currently standing on screen, or null when `c` enters a drawn box. */
export const targetCommentHint = (get: AtomRead): string | null => {
  const here = get(threadsHereAtom);
  return here ? get(reachFrom(here)).panelHint : null;
};

// ---------------------------------------------------------------------------
// The keys
// ---------------------------------------------------------------------------

// `c` names and focuses the box directly, and `g C` the page's field; `g T` independently
// names the list. `c` is never the panel's collapse: it doubled as the toggle once, so
// with the panel standing open the key that promised "comment" answered "close". The row
// names the destination in front of the user rather than the capability. A selection made
// before the anchor pass has run can't be quoted yet, and commenting on the page instead
// is not what the user asked for, so the press waits.
const pageKeysFrom = weakFamily((here: Here) =>
  Atom.make((get): readonly KeyScope[] => {
    const { title } = get(reachFrom(here));
    return [
      {
        scope: "page",
        title: null,
        stands: "page",
        rows: [
          {
            command: "comment.create",
            title,
            keys: ["c"],
            travels: true,
            does: !anchoringIsReady(get) && selectsPageWords(get) ? "pending" : "runs",
          },
          {
            command: "comment.page",
            title: "Comment field",
            keys: [],
            through: { command: GO_TO_OPEN, binding: "Shift+c" },
            travels: true,
            does: "runs",
          },
        ],
      },
    ];
  }).pipe(Atom.withEquality(Equal.equals)),
);
// The box while it stands open: its Escape closes it from anywhere, its draft kept, since
// the box may not have focus, and its other responses open on Tab in its field; a box
// offering a second send leaves Tab its native order, which reaches the send. The
// selection is let go of after the box, as the innermost thing the user is holding, asked
// first of the box, since a read of the selection after an edit lays the page out.
const boxKeys = Atom.make((get): readonly KeyScope[] => {
  const open = get(box.atom).on !== null;
  const options = responseOffer(get);
  const scopes: KeyScope[] = [];
  if (open)
    scopes.push({
      scope: "comment-box",
      title: "In the comment box",
      stands: "open",
      rows: [
        {
          command: "comment.box.close",
          keys: ["Escape"],
          title: boxHoldsWork(get) ? "close — draft kept" : "close",
          does: runsIf(!options.open),
        },
        ...(focused(get) === get(boxField)
          ? [
              {
                command: "comment.options",
                keys: options.open || get(commentOfferAtom)?.hold ? [] : ["Tab"],
                title: "other responses",
                does: runsIf(options.opens),
              },
            ]
          : []),
      ],
    });
  if (open || selectsPageWords(get))
    scopes.push({
      scope: "selection",
      title: null,
      stands: "page",
      rows: [
        {
          command: "selection.dismiss",
          keys: ["Escape"],
          title: "unselect",
          does: "runs",
        },
      ],
    });
  return scopes;
}).pipe(Atom.withEquality(Equal.equals));
class PressComment extends Command.Service<PressComment>()("leaf/PressComment", {
  args: { command: Schema.String },
}) {}
export const CommentKeys = reportedKeys(
  "CommentKeys",
  Atom.make((get): readonly KeyScope[] => {
    const here = get(threadsHereAtom);
    return here ? [...get(pageKeysFrom(here)), ...get(boxKeys)] : [];
  }).pipe(Atom.withEquality(Equal.equals)),
  ({ command }) => PressComment.make({ command }),
);
const presses: Record<string, (here: Here, acting: Acting) => unknown> = {
  "comment.create": (here, acting) =>
    commentDestination(readAtom, here, true).go(acting),
  "comment.page": (_here, { openPageField }) => openPageField(),
  "comment.options": (_here, { comment }) => comment.toggleOptions(),
  "comment.box.close": (_here, { comment }) => dismissSelection(comment),
  "selection.dismiss": (_here, { comment }) => dismissSelection(comment),
};

// The draft the box stands on, or last stood on.
const lastDraft = Atom.make(
  (get): string | null =>
    get(box.atom).on?.draft ?? Option.getOrNull(get.self<string | null>()),
);
/** A paste on the page, and a file dropped there, that no text box, file input or code of
 *  the page's own takes, go to the box `c` opens from where the user is (`openBox`), which
 *  takes them as it takes its own (records/comment-field.ts, `takerAt`). Where `c` opens
 *  none, in an exported page or behind a modal, they are left to the browser. */
const hearPastes = Effect.fn(function* (openBox: () => unknown) {
  const registry = yield* AtomRegistry.AtomRegistry;
  const get: AtomRead = (atom) => registry.get(atom);
  const signal = yield* Effect.abortSignal;
  const left = (event: Event, at: Node | null) =>
    !event.defaultPrevented &&
    !takesWords(at) &&
    !(at instanceof HTMLInputElement && at.type === "file") &&
    get(runtimeAtoms.hostAvailable) &&
    !nativeLayers(get).some(({ kind }) => kind === "modal");
  const give = async (event: Event, given: Given) => {
    if (!given.files.length && !given.plain) return;
    event.preventDefault();
    const since = inputCount();
    openBox();
    // Until the box stands, or the user has gone on to something else.
    const take = await until((now) =>
      inputCount(now) === since ? takerAt(focused(now)) : false,
    );
    if (take) take(given);
  };
  // A picture of the page's own, dragged, is a file to Chromium too, and no new one. The
  // drag is over at its `dragend`, or as the pointer next moves over the page, since none is
  // heard where the page cancelled the drag or the element has left.
  let own = false;
  const capture = { capture: true, signal };
  window.addEventListener("dragstart", () => (own = true), capture);
  for (const over of ["dragend", "pointermove"])
    window.addEventListener(over, () => (own = false), capture);
  // Put last on the window again as each event begins, so the page's own code, whenever it
  // began listening, has gone first.
  const hearLast = <K extends "paste" | "dragover" | "drop">(
    type: K,
    heard: (event: WindowEventMap[K]) => void,
  ) =>
    window.addEventListener(
      type,
      () => {
        window.removeEventListener(type, heard);
        window.addEventListener(type, heard, { signal });
      },
      capture,
    );
  // A paste is made where the user is. Firefox names where the selection stands instead.
  hearLast("paste", (event) => {
    const data = event.clipboardData;
    if (left(event, focused(get)))
      void give(event, {
        dropped: false,
        files: [...(data?.files ?? [])],
        html: data?.getData("text/html") ?? "",
        plain: data?.getData("text/plain") ?? "",
      });
  });
  hearLast("drop", (event) => {
    const files = [...(event.dataTransfer?.files ?? [])];
    if (!own && left(event, eventSource(event)))
      void give(event, { dropped: true, files, html: "", plain: "" });
  });
  // A browser drops a file only where `dragover` is cancelled, and otherwise opens it.
  hearLast("dragover", (event) => {
    const files = event.dataTransfer?.types.includes("Files");
    if (!own && files && left(event, eventSource(event))) event.preventDefault();
  });
});

/** What every page keeps for as long as the document's root stands: the last box's editing
 *  session, so its passage opened again takes up its caret and history; and what the keys
 *  of `c` and of the box, and a paste on the page, do. `openPageField` opens the page's own
 *  comment field, the floating panel's. */
export const commentLayer = (openPageField: () => unknown) =>
  PressComment.toLayer(
    Effect.gen(function* () {
      const { keep } = yield* EditorSessions;
      // Kept in the task that opens the box, whose history a drawing's first stroke
      // joins before any field stands.
      yield* Atom.mount(
        Atom.make((get) => {
          const draft = get(lastDraft);
          return draft === null ? Effect.void : keep(draft);
        }),
      );
      const here = yield* ThreadDestinations;
      const acting = {
        comment: yield* CommentBox,
        openPageField,
        threads: yield* ThreadActions,
      };
      yield* hearPastes(() => presses["comment.create"]!(here, acting));
      return ({ command }) => Effect.sync(() => void presses[command]?.(here, acting));
    }),
  );

// ---------------------------------------------------------------------------
// What shows it
// ---------------------------------------------------------------------------

// The box `c` enters and the keys that make the press, which that box's placeholder says.
// A finger, an unfocused document, or a frame holding focus is shown no keys.
type Shown = { box: Element | null; label: string };
const shownFrom = weakFamily((here: Here) =>
  Atom.make((get): Shown => ({
    box: get(reachFrom(here)).box,
    label: commentKeys(get).map(spell).join(" "),
  })).pipe(Atom.withEquality<Shown>((a, b) => a.box === b.box && a.label === b.label)),
);
/** What shows where `c` goes, for as long as a live page stands: the key on the box it
 *  enters, which that box's placeholder says (records/comment-field.js,
 *  `publishInputHint`). In the frame's pass after the reading moves, it reads it afresh:
 *  a reading reads some facts where they stand, and one can move before the event that
 *  invalidates it; and one gesture can move where the user is in several steps before the
 *  frame, so what shows is where the gesture left them. The pass can run more than one
 *  round in a frame (lib/frame-pass.js), so a step taken in a later round publishes again
 *  in that frame. */
export const showWhereCommentGoes = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const here = yield* ThreadDestinations;
    const reach = reachFrom(here);
    const shown = shownFrom(here);
    let frame = 0;
    const publishSoon = () => {
      frame ||= nextRender(publish);
    };
    function publish() {
      try {
        registry.refresh(reach);
        registry.refresh(shown);
        publishInputHint(registry.get(shown));
      } finally {
        frame = 0;
      }
    }
    yield* Effect.acquireRelease(
      Effect.sync(() => registry.subscribe(shown, publishSoon, { immediate: true })),
      (stop) =>
        Effect.sync(() => {
          stop();
          cancelRender(frame);
          frame = 0;
          publishInputHint(null);
        }),
    );
  }),
);
