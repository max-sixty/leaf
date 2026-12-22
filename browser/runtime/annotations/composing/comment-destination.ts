/* Where "comment" goes from where the user stands: what `c` does there, the box it
   enters, and what shows it before the press.

   One live aim and then one climb. A selection outranks position; a captured target does
   too until the user is elsewhere. Below the aim, the answer walks outward from where they
   are: the nearest thread's box, the nearest addressable element, then the page. Every
   destination is a box to write in and says so in the same sentence; the word is what
   varies. The thread the user is in is one place with its box wherever it is drawn, in
   the panel, a card or a widget's outlet, so one reading answers for all of them.

   Where `c` would open the box beside a target the user can see, the box already stands
   there, empty, with the key that opens it (`letBoxRest`), so where `c` goes shows before
   the press, as it does for a selection. The user chose this, with the key in the panel's
   row and `c` leaving focus scrolled out of sight (`focusedPlace`), accepting a box in the
   margin at every stop of a walk, every Tab and every press that leaves focus on a
   control. With no room in the margin, the box waits for the press
   (floating-response.js). They passed over `c` following only a ringed control, which
   turned their presses inside a question into page comments, and writing about a target in
   the panel's field, which moved every box beside a target. The box at rest is the box in
   its placement, in the frame the field will have, so the press moves nothing; only its
   face stands (`.lf-anchored-comment-box-rest`), with no draft behind it. So it holds no
   revision back, takes no Escape step, closes no thread card and builds no editor, and it
   goes with the focus that raised it, in the frame a scroll takes that focus out of sight,
   though its placement would keep it on screen a little longer (comment-placement.js,
   `scroll-held-in`): from that frame `c` opens the panel's field, and a box still on
   screen would show a key that no longer opens it. */
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Equal,
  Layer,
} from "/vendor/effect-ui.js";
import { sameAnchor } from "../../base/anchor-coordinate.js";
import { type AtomRead, readAtom, weakFamily } from "../../base/state-atom.js";
import { focused } from "../../dom/focus.js";
import { seenRect, whenChanges } from "../../dom/geometry.js";
import { GO_TO_OPEN, type KeyScope } from "../../dom/keyboard/key-reading.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { openedChangeAtom } from "../../features/version.js";
import { registered } from "../../lib/effect-helpers.js";
import { cancelRender, nextRender } from "../../lib/frame-pass.js";
import { under } from "../../lib/shadow-tree.js";
import { kindWord } from "../../readings/addressable-names.js";
import { anchoringIsReady } from "../../readings/anchor-resolution.js";
import { elementById } from "../../readings/passages.js";
import { focusOutOfSight, focusPlace } from "../../readings/user-place.js";
import {
  coveredBox,
  publishInputHint,
  takesNoWords,
} from "../../records/comment-field.js";
import { heldQuestion } from "../../records/current-target.js";
import { findDraftHost } from "../../records/draft-editors.js";
import { PAGE_DRAFT } from "../../records/drafts.js";
import { EditorSessions } from "../../records/editor-sessions.js";
import { ThreadActions } from "../../records/thread/actions.js";
import { landInThread, threadInput } from "../../records/thread/landing.js";
import { placedThread } from "../../records/thread/placement.js";
import { threadNamed, threadStateAtom } from "../../records/thread/state.js";
import {
  boxAnchor,
  boxHoldsWork,
  boxWithheld,
  COMMENT_SESSION,
  commentKeys,
  commentSeatAtom,
  placement,
  responseOffer,
  restingOn,
  restOn,
  stood,
} from "./box.js";
import {
  commentOnTarget,
  focusBox,
  letGoOfRest,
  putAway,
  refreshBox,
  toggleOptions,
} from "./box-acts.js";
import { selectsPageWords } from "./capture.js";
import { commentTarget } from "./comment-target.js";
import {
  barePassage,
  boxHoldsUser,
  commentOnWords,
  dismissSelection,
  holdsSelectedWords,
  offeredWords,
  pressSelecting,
  selectedWords,
} from "./page-selection.js";

/** The page's own comment field, the floating panel's, which the panel opens. */
export class PageField extends Context.Service<
  PageField,
  Readonly<{ open: () => unknown }>
>()("leaf/PageField") {}
type Here = Readonly<{
  threadHere: (get: AtomRead) => Element | null | undefined;
  threadAtCurrentLocation: (get: AtomRead) => string | null;
}>;
/** Where the user is among the page's threads, which the thread's destinations read
 *  (records/thread/destination.js) and the application provides: the thread drawn with
 *  the place they stand at (`threadHere`), and the thread there whether or not it is
 *  drawn (`threadAtCurrentLocation`). */
export class ThreadsHere extends Context.Service<ThreadsHere, Here>()(
  "leaf/ThreadsHere",
) {}
// What a destination's press acts by: the page's field, and the thread acts that open a
// thread's reply.
type Acting = Readonly<{
  field: Context.Service.Shape<typeof PageField>;
  threads: Context.Service.Shape<typeof ThreadActions>;
}>;

type Target = NonNullable<ReturnType<typeof commentTarget>>;
type Destination = {
  title: string;
  // The box it enters, and whether it puts the caret in the words that box holds now. The
  // comment box moved to where the user stands is no such place: it opens on that place's
  // own draft.
  box: Element | null;
  onWords?: boolean | undefined;
  // The target it opens the box beside, where it does.
  rest?: Target | undefined;
  go: (acting: Acting) => unknown;
};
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
  return {
    here: commentTarget(get),
    threadId: here.threadAtCurrentLocation(get),
    // The reply box of the thread the user is at: the one they hold, else the one drawn
    // with their place.
    reply: threadInput(get, here.threadHere(get)),
  };
}
function commentDestination(get: AtomRead, threads: Here, now = false): Destination {
  const anchor = boxAnchor(get);
  const field = get(stood.atom)?.input ?? null;
  // Words selected on the page outrank where the user stands, and a comment on them opens
  // beside them. The box standing for those words carries c: the panel's field while it
  // quotes them, or the box beside them. Words a press is still selecting have no box,
  // though the old words' box stands until the press completes. Only the box needs to know
  // which words are selected, so the title and the press read none of them.
  if (anchoringIsReady(get) && holdsSelectedWords(get))
    return {
      ...commenting("selection"),
      get box() {
        if (pressSelecting(get)) return null;
        const words = selectedWords(get);
        if (sameAnchor(words, get(offeredWords.atom))) return pageField();
        return sameAnchor(words, anchor) ? field : null;
      },
      go: () => commentOnWords(),
    };
  const { here, threadId, reply } = focusedPlace(get, threads, now);
  // The thread drawn with the user's place, such as the card beside it, is one place with
  // it, so its reply box is where c writes, even where the thread is about a block
  // enclosing what they stand on: a new thread there would close the card they are
  // reading, and starts from `s`, which chooses an element. An undrawn thread continues
  // only where it is about what they stand on: its target lies within the element they
  // stand at, the question holding focus, answered or not, else the element itself, or it
  // names the very target they stand on, as a thread on the point a chart's keys stand on
  // does. So with no card shown, an element inside a commented block takes a thread of its
  // own.
  const target = threadId && placedThread(get, threadId)?.place;
  const continues =
    threadId &&
    (!here ||
      (target && under(target, heldQuestion(get) ?? here.element)) ||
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
      onWords: true,
      go: focusBox,
    };
  if (reply || continues)
    return {
      ...commenting("thread"),
      box: reply,
      onWords: Boolean(reply),
      go: async ({ threads }) => {
        const at =
          reply ??
          (await threads.threadActions.open(threadId!, {
            part: "reply",
            travel: false,
          }));
        if (!at) return;
        putAway();
        landInThread(at);
      },
    };
  // While the box stands beside another subject, it is not where c writes, so it shows no
  // c.
  if (here)
    return {
      ...commenting(here.anchor.datum ? "item" : kindWord(here.element)),
      box: anchor ? null : field,
      rest: here,
      go: () => commentOnTarget(here),
    };
  return {
    ...commenting("page"),
    box: pageField(),
    onWords: true,
    go: ({ field }) => field.open(),
  };
}
const pageField = () =>
  findDraftHost(PAGE_DRAFT)?.destination?.(PAGE_DRAFT)?.input() ?? null;

const sameTarget = (a: Target | null | undefined, b: Target | null | undefined) =>
  a?.element === b?.element && sameAnchor(a?.anchor, b?.anchor);
// Where `c` goes, read through `get`, which its row, the keys' chips, Go-to's `c` and what
// shows where `c` goes (`shown`) read. The press reads the destination again as it runs:
// a key pressed on a control the user has scrolled away from lets go of it first and acts
// from what they see (panel/page-keys/controller.ts), which moves the destination between
// the reading the key was bound from and the press.
const reachFrom = weakFamily((here: Here) =>
  Atom.make((get) => {
    const { title, box, onWords, rest } = commentDestination(get, here);
    return { title, box, onWords, rest };
  }).pipe(
    Atom.withEquality<Omit<Destination, "go">>(
      (a, b) =>
        a.title === b.title &&
        a.box === b.box &&
        a.onWords === b.onWords &&
        sameTarget(a.rest, b.rest),
    ),
  ),
);
/** The box `c` enters from where the user is, and while its words cover its placeholder,
 *  the corner its key is worn in (records/comment-field.js, `coveredBox`), for the hints
 *  that show the key on the box. */
export const commentBadge = (get: AtomRead, here: Here) => {
  const { box, onWords } = get(reachFrom(here));
  return { box, seat: onWords ? (coveredBox(get, box)?.key ?? null) : null };
};

// ---------------------------------------------------------------------------
// The keys
// ---------------------------------------------------------------------------

// `c` names and focuses the box directly, and `g C` the page's field; `g T` independently
// names the list. `c` is never the panel's collapse: it doubled as the toggle once, so
// with the panel standing open the key that promised "comment" answered "close". The row
// names the destination in front of the user rather than the capability. A selection made
// before the anchor pass has run can't be quoted yet, and commenting on the page instead
// is not what the user asked for, so the press waits. A box that takes no words now, as
// the panel's field while a mode stands, is no place for c to write; words selected on the
// page still are.
const pageKeysFrom = weakFamily((here: Here) =>
  Atom.make((get): readonly KeyScope[] => {
    const { title, box } = get(reachFrom(here));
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
            does:
              !anchoringIsReady(get) && selectsPageWords(get)
                ? "pending"
                : holdsSelectedWords(get) || !takesNoWords(get, box)
                  ? "runs"
                  : "unavailable",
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
// the box may not have focus, and its other responses open on Tab in its field, outside a
// list item, where Tab nests the item; a box offering a second send leaves Tab its native
// order, which reaches the send. The selection is let go of after the box, as the
// innermost thing the user is holding, asked first of the box, since a read of the
// selection after an edit lays the page out.
const boxKeys = Atom.make((get): readonly KeyScope[] => {
  const anchor = get(boxWithheld.atom) ? null : boxAnchor(get);
  const options = responseOffer(get);
  const scopes: KeyScope[] = [];
  if (anchor)
    scopes.push({
      scope: "comment-box",
      title: "In the comment box",
      stands: "open",
      rows: [
        {
          command: "comment.box.close",
          keys: ["Escape"],
          title: boxHoldsWork(get) ? "close — draft kept" : "close",
          does: options.open ? "unavailable" : "runs",
        },
        ...(focused(get) === get(stood.atom)?.input
          ? [
              {
                command: "comment.options",
                keys: options.open || get(commentSeatAtom)?.hold ? [] : ["Tab"],
                title: "other responses",
                does: options.opens ? ("runs" as const) : ("unavailable" as const),
              },
            ]
          : []),
      ],
    });
  if (anchor || selectsPageWords(get))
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
const presses: Record<string, (here: Here, acting: Acting) => unknown> = {
  "comment.create": (here, acting) =>
    commentDestination(readAtom, here, true).go(acting),
  "comment.page": (_here, { field }) => field.open(),
  "comment.options": () => toggleOptions(),
  "comment.box.close": dismissSelection,
  "selection.dismiss": dismissSelection,
};

/** What every page keeps for as long as the document's root stands: the comment's editing
 *  session, which outlives each passage's box, and the keys of `c` and of the box. */
export const commentLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    yield* (yield* EditorSessions).keep(COMMENT_SESSION);
    const here = yield* ThreadsHere;
    const acting = { field: yield* PageField, threads: yield* ThreadActions };
    for (const keys of [pageKeysFrom(here), boxKeys])
      yield* registered(() =>
        declareKeys(keys, (row, _scope, binding) => {
          void presses[row.command]?.(here, acting);
          sayRan(row, binding);
        }),
      );
  }),
);

// ---------------------------------------------------------------------------
// What shows it
// ---------------------------------------------------------------------------

// The box `c` enters and the keys that make the press, which that box's placeholder says,
// and the target the box rests beside: the one `c` would open it on, while no box stands
// open, no words stand selected and no change is opened. A finger, an unfocused document,
// or a frame holding focus is shown no keys, so it is shown no box waiting for one.
type Shown = {
  hint: { box: Element | null; label: string };
  rest: Target | null | undefined;
};
const shownFrom = weakFamily((here: Here) =>
  Atom.make((get): Shown => {
    const label = commentKeys(get).join(" ");
    const { box, rest } = get(reachFrom(here));
    const rests =
      label &&
      get(placement.atom) &&
      !boxAnchor(get) &&
      !selectsPageWords(get) &&
      !get(openedChangeAtom);
    return { hint: { box, label }, rest: rests ? rest : null };
  }).pipe(
    Atom.withEquality<Shown>(
      (a, b) =>
        a.hint.box === b.hint.box &&
        a.hint.label === b.hint.label &&
        sameTarget(a.rest, b.rest),
    ),
  ),
);
// The box at rest beside `next` while the user can see it, else let go of. A move to
// another target places the box afresh and keeps whether it waits for room, which the new
// placement answers; only the box going away lets go of that.
function letBoxRest(next: Target | null | undefined) {
  if (!next || !seenRect(next.element, new Map())) return letGoOfRest();
  const was = restingOn.peek();
  restOn(next);
  if (was && sameAnchor(next.anchor, was.anchor)) return;
  if (was) placement.peek()?.restart();
  refreshBox();
}
/** What shows where `c` goes, for as long as a live page stands: the key on the box it
 *  enters, which that box's placeholder says (records/comment-field.js,
 *  `publishInputHint`), and the box at rest. It is the one writer of both. In the frame's
 *  pass after the reading moves, it reads it afresh: a reading reads some facts where they
 *  stand, and one can move before the event that invalidates it; and one gesture can move
 *  where the user is in several steps before the frame, so what shows is where the
 *  gesture left them. The pass can run more than one round in a frame
 *  (lib/frame-pass.js), so a step taken in a later round publishes again in that frame.
 *
 *  The resting target is watched for as long as the reading names it (dom/geometry.js,
 *  `whenChanges`), so a scroll, a resize or a layout change that takes it out of the
 *  user's sight or brings it back publishes again. */
export const showWhereCommentGoes = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const here = yield* ThreadsHere;
    const reach = reachFrom(here);
    const shown = shownFrom(here);
    let frame = 0;
    let watched: Element | null = null;
    let unwatch: (() => void) | null = null;
    const publishSoon = () => {
      frame ||= nextRender(publish);
    };
    const watch = (element: Element | null) => {
      if (element === watched) return;
      unwatch?.();
      unwatch = null;
      watched = element;
      if (element)
        unwatch = whenChanges((clips) => seenRect(element, clips), publishSoon, [
          element,
        ]);
    };
    function publish() {
      try {
        registry.refresh(reach);
        registry.refresh(shown);
        const now = registry.get(shown);
        publishInputHint(now.hint);
        watch(now.rest?.element ?? null);
        letBoxRest(now.rest);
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
          watch(null);
          publishInputHint(null);
          letBoxRest(null);
        }),
    );
  }),
);
