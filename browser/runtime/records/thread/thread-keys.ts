/* A drawn thread's keys: the commands each surface that draws a thread reports from what
   it draws (dom/keyboard/key-reading.ts, `KeyScope`), and where they work.

   A drawing of a thread names two scopes on the element that stands for it
   (`threadScopes`): the thread's own, which its view reports from what it draws
   (`threadRows`: Enter to its reply, `r` and `R` to its resolution, `p` to its move, and
   its held news), and its messages', which its transcript reports (`MessageKeys`): the
   platform's copy key and `y`, on the message the user is in by focus or by the caret
   (`messageHere`), else on the thread's latest message and its opening one, and `e` on
   the agent's latest reply, which opens its reactions (`reactsScope`). A surface
   that draws the thread's head and reply apart, as the floating panel does, reports the
   thread's own commands itself and names the messages' scope on its own elements
   (card.ts, `PANEL_MESSAGES_SCOPE`).

   A drawing also names the question the user in it is in (`threadQuestion`): the one
   the thread asks now (`askedQuestion`), else the open one it is about, so the question's
   digits answer it from anywhere in the drawing.

   Each reports while the user is in an element carrying its name, so a focus move
   reports only the thread entered and left, and also while the user stands at the place
   the thread is drawn with, which is one place with it (destination.ts, `threadHere`): a
   card beside the words it is about, a seat under a diff's line. From there it answers
   at the page's `card` place (key-reading.ts, `PLACES`), after the scopes around the
   user, as a thread drawn beside their place stands after what they are on. Which
   thread that is the keys read from where the user is among the threads (`ThreadsHere`),
   the same reading `c` writes to the thread's reply from
   (annotations/composing/comment-destination.js). */
import {
  Atom,
  Context,
  Effect,
  Equal,
  Html,
  Layer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { contents, registered } from "../../lib/effect-helpers.js";
import { renderedParent } from "../../lib/shadow-tree.js";
import { focused } from "../../dom/focus.js";
import {
  selectionAtom,
  selectionCollapsed,
  userCaret,
} from "../../dom/native-selection.js";
import { InKeyScope } from "../../dom/keyboard/key-location.js";
import {
  KeyRow,
  type KeyScope,
  MESSAGE_PLACES,
} from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { questionScope, threadAskedQuestions } from "../../state/work/source.js";
import { openQuestion, questionAt } from "../current-target.js";
import { placedThread } from "./placement.js";
import { createStateAtom, type AtomRead } from "../../base/state-atom.js";
import type { ThreadRecord } from "./workflow.js";

const TITLE = "In a thread";

/** The two scope names a drawing of a thread, `name` its own, gives the element
 *  standing
 *  for it: the thread's own, then its messages', which names the drawing to a rewrite
 *  (message-edit.ts, `openRewrite`). */
export const threadScopes = (name: string) => {
  const thread = `thread.${name}`;
  return { thread, messages: `${thread}.messages` };
};

// The question `thread` asks now: the first still open of those its agent's latest
// message asks through a widget, in the order the message asks them.
const asking = (thread: ThreadRecord | null) => threadAskedQuestions(thread)[0] ?? null;

/** The scope of the question `thread` asks now (state/work/source.ts,
 *  `questionScope`), for a drawing that answers for the thread alone, as a seat beside
 *  the words does. */
export function askedQuestion(thread: ThreadRecord | null) {
  const asked = asking(thread);
  return asked ? questionScope(asked.id) : null;
}

/** The scope of the question the user in a drawing of `thread` is in, as
 *  records/current-target.ts, `questionIn`, reads it: the one the thread asks now, else,
 *  once it asks none, the open one holding the place it is about, so a digit in the
 *  thread revises no answer. */
export function threadQuestion(get: AtomRead, thread: ThreadRecord | null) {
  const question =
    asking(thread) ||
    (thread && openQuestion(questionAt(get, placedThread(get, thread.id)?.place)));
  return question ? questionScope(question.id) : null;
}

/** The scope names an element standing for a drawing of a thread carries: the drawing's
 *  own `names`, then the question the user in it is in (`threadQuestion`). */
export const drawingScopes = (names: string, question: string | null) =>
  question ? `${names} ${question}` : names;

// ---------------------------------------------------------------------------
// Where the user stands with a thread drawn beside them
// ---------------------------------------------------------------------------

/** Where the user is among the page's threads, the thread opening's readings of the
 *  place they stand at (destination.ts, `createThreadDestinations`), which the
 *  application provides: the thread drawn there (`threadHere`), and the thread there
 *  whether or not it is drawn (`threadAtCurrentLocation`). The keys of a drawing answer
 *  from the first (`threadKeysLayer`), and `c` from both
 *  (annotations/composing/comment-destination.js). */
export class ThreadsHere extends Context.Service<
  ThreadsHere,
  Readonly<{
    threadHere: (get: AtomRead) => Element | null | undefined;
    threadAtCurrentLocation: (get: AtomRead) => string | null;
  }>
>()("leaf/ThreadsHere") {}
// The reading the keys answer from while `threadKeysLayer` stands, and each drawing's
// element by its thread scope.
const here = createStateAtom<Context.Service.Shape<typeof ThreadsHere> | null>(null);
/** `ThreadsHere` for keys read as an atom, or null before the document's root stands. */
export const threadsHereAtom = here.atom;
const drawn = new WeakMap<Element, string>();
/** The drawings' keys answer at the place the user stands from where the user is among
 *  the threads, for as long as the document's root stands. */
export const threadKeysLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const threads = yield* ThreadsHere;
    yield* registered(() => {
      here.set(threads);
      return () => {
        if (here.peek() === threads) here.set(null);
      };
    });
  }),
);
/** Say which drawing's thread scope `element` stands for, as it starts to. */
export const nameDrawing = (element: Element, scope: string) =>
  void drawn.set(element, scope);

const besideScope = Atom.make((get) => {
  const at = get(here.atom)?.threadHere(get) ?? null;
  return at ? (drawn.get(at) ?? null) : null;
});
// Whether the user stands at the place the drawing a scope names is drawn with: one
// member for each, so a move tells only the drawings it reaches and leaves.
const beside = Atom.family((scope: string) =>
  Atom.make((get) => scope !== "" && get(besideScope) === scope),
);
const ThreadBeside = UiAtom.family(beside, { name: "ThreadBeside" });

const Pressed = UiSchema.TaggedEnum({
  Pressed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
});
const Where = {
  // The scope's name, where the user is in the element carrying it.
  scope: Schema.String,
  // The thread the commands act on.
  of: Schema.String,
  // The drawing's thread scope, whose place the user may stand at, or "" for none.
  at: Schema.String,
};
// Where an owner's rows stand: around the drawing's element that carries `scope` while
// the user is in it, else at the place beside them the drawing stands with (`place`).
const standing = (
  { scope, of }: { scope: string; of: string },
  here: boolean,
  rows: readonly KeyRow[],
  place: "card" | MessagePlace = "card",
): KeyScope =>
  here
    ? { scope, of, title: TITLE, stands: "around", rows }
    : { scope: place, of, title: TITLE, stands: "page", rows };

/** Reports `rows`, a thread's own commands as its drawing offers them, while the user is
 *  in the drawing or at the place it is drawn with. It draws nothing. */
export const ThreadKeys = Html.component({
  name: "ThreadKeys",
  props: Schema.Struct({ ...Where, rows: Schema.Array(KeyRow) }),
  model: Schema.Null,
  message: Pressed,
  events: Pressed,
  reads: {
    here: { provider: InKeyScope, select: (_model, { scope }) => scope },
    beside: { provider: ThreadBeside, select: (_model, { at }) => at },
  },
}).make({
  init: () => null,
  update: ($, pressed) => $.emit(pressed),
  view: (h) => {
    const { here, beside } = h.reads;
    return contents(h, [
      (here || beside) && h.props.rows.length
        ? KeyScopeRows(h, {
            props: { scope: standing(h.props, here, h.props.rows) },
            onEmit: { Pressed: (pressed) => pressed },
          })
        : null,
    ]);
  },
});

/** The rows of a thread's own commands, from what its drawing draws: whether it offers
 *  the thread's reply, whether it draws the resolution (`drawn`) and which way it says,
 *  the press that moves the thread to its other place and that press's words, and news
 *  it holds. A command the drawing doesn't offer is no row of its, as a thread whose
 *  head the floating panel draws apart offers no resolution of its own. */
export function threadRows({
  reply,
  resolution,
  move,
  news,
}: {
  reply: KeyRow["does"] | null;
  resolution: { reopen: boolean; drawn: boolean } | null;
  move: string | null;
  news: boolean;
}): KeyRow[] {
  return [
    // Enter replies from the thread itself, where no control inside has an Enter of its
    // own to lose.
    ...(reply
      ? [
          {
            command: "thread.primary",
            title: "reply",
            keys: ["Enter"],
            does: reply,
            itself: true,
          } as const,
        ]
      : []),
    ...(resolution ? resolutionRows(resolution.reopen, resolution.drawn) : []),
    // `p` presses the thread's press that moves it to Leaf's other place for it, a
    // card's Open in panel or the panel's Show on page, each of which also chooses where
    // the threads after it open (threads-in-panel.js), whose notice offers `p` to take
    // the choice back.
    ...(move !== null
      ? [
          {
            command: "thread.move",
            title: move.toLowerCase(),
            keys: ["p"],
            does: "runs",
            travels: true,
          } as const,
        ]
      : []),
    ...(news
      ? [
          {
            command: "thread.news",
            title: "show what is waiting",
            keys: [],
            does: "runs",
          } as const,
        ]
      : []),
  ];
}

/** `r` presses Resolve on an open thread and `Shift+r` (`R`) presses Reopen on a resolved
 *  one, so a reflexive `r` on a resolved thread never reopens it: it says "Already
 *  resolved" with a Reopen press instead (landing.ts, `sayAlreadyResolved`). Each keeps
 *  its key while the thread stands the other way, so `R` on an open thread runs no outer
 *  command. `drawn` says whether the resolution is drawn to press. */
const resolutionRows = (reopen: boolean, drawn: boolean): KeyRow[] => [
  reopen
    ? {
        command: "thread.resolution.already-resolved",
        title: "resolve",
        keys: ["r"],
        does: "runs",
        listed: "never",
      }
    : {
        command: "thread.resolution.resolve",
        title: "resolve",
        keys: ["r"],
        does: drawn ? "runs" : "unavailable",
      },
  {
    command: "thread.resolution.reopen",
    title: "reopen",
    keys: ["Shift+r"],
    does: reopen && drawn ? "runs" : "unavailable",
  },
];

// ---------------------------------------------------------------------------
// The messages'
// ---------------------------------------------------------------------------

type MessagePlace = (typeof MESSAGE_PLACES)[number];
// The scope around a drawing that stands for each place of its messages' copy keys: the
// messages' own (`messages`) for the message the user is in, then the latest's and the
// opening one's, where those report while the user is in none of the drawing's
// messages. Each scope has one owner (key-location.ts), in `MESSAGE_PLACES`' order.
const aroundName = (messages: string, place: MessagePlace) =>
  place === "card.messages" ? messages : `${messages}.${place.slice("card.".length)}`;
/** The scope around a drawing in which `e` opens the reactions of the agent's latest
 *  reply there, which that reply reports (transcript.ts). */
export const reactsScope = (messages: string) => `${messages}.reacts`;
/** The names the element standing for a drawing's messages carries, nearer first. */
export const messageScopes = (messages: string) =>
  [
    ...MESSAGE_PLACES.map((place) => aroundName(messages, place)),
    reactsScope(messages),
  ].join(" ");

// Each drawn message's element, by its logged id and the scope its drawing's messages
// report under (transcript.ts, `MessageNode`).
const drawnMessages = new WeakMap<Element, Drawn>();
type Drawn = { readonly id: string; readonly scope: string };
/** Say that `element` draws the message `id` in the drawing whose messages report under
 *  `scope`, while it stands. */
export const nameMessage = (element: Element, id: string, scope: string) => {
  drawnMessages.set(element, { id, scope });
  return () => void drawnMessages.delete(element);
};
/** The message `node` stands in, and the drawing of it (`nameMessage`), else null. */
export const messageAround = (node: Node | null) => {
  for (let at: Node | null = node; at; at = renderedParent(at)) {
    const drawn = at instanceof Element ? drawnMessages.get(at) : undefined;
    if (drawn !== undefined) return drawn;
  }
  return null;
};
/** The message the user is in, by focus or else by the caret a click on its words
 *  leaves, read as the keyboard reads where the user is (dom/keyboard/key-location.ts),
 *  and whether the page holds a caret rather than words selected, whose copy is the
 *  browser's. */
const messageHere = Atom.make((get) => {
  get(selectionAtom);
  const drawn = messageAround(focused(get)) ?? messageAround(userCaret()?.node ?? null);
  return {
    id: drawn?.id ?? null,
    scope: drawn?.scope ?? null,
    caret: selectionCollapsed(get),
  };
}).pipe(Atom.withEquality(Equal.equals));
const MessageHere = UiAtom.share(messageHere, { name: "MessageHere" });
// Whether the user is in message `id`, which a move changes only for the messages it
// enters and leaves.
const messageIn = Atom.family((id: string) =>
  Atom.make((get) => get(messageHere).id === id),
);
/** Whether the user is in the message `select` names (`messageHere`). */
export const MessageIn = UiAtom.family(messageIn, { name: "MessageIn" });

/** A message as its keys read it: whether it offers Copy as Markdown and Copy link. */
const KeyedMessage = Schema.Struct({
  id: Schema.String,
  copies: Schema.Boolean,
  links: Schema.Boolean,
});
export type KeyedMessage = typeof KeyedMessage.Type;
const MessageProps = Schema.Struct({
  ...Where,
  message: KeyedMessage,
  // Whether it is the drawing's latest message, which Copy takes while the user is in
  // none of the drawing's messages, as Copy link takes the opening one, the thread's.
  latest: Schema.Boolean,
});

const MessageTargets = Html.component({
  name: "ThreadMessageKeys",
  props: Schema.Struct({ ...MessageProps.fields, here: Schema.Boolean }),
  model: Schema.Null,
  message: Pressed,
  events: Pressed,
  reads: { at: MessageHere },
}).make({
  init: () => null,
  update: ($, pressed) => $.emit(pressed),
  view: (h) => {
    const { message, scope, of, latest, here } = h.props;
    const at = h.reads.at;
    const inNone = at.scope !== scope;
    // With nothing selected the platform's copy key copies the message; with words
    // selected it stays the browser's.
    const copy: KeyRow = {
      command: "message.copy",
      title: "copy message as Markdown",
      keys: ["Mod+c"],
      does: message.copies && at.caret ? "runs" : "unavailable",
    };
    const link: KeyRow = {
      command: "message.link",
      title: "copy link",
      keys: ["y"],
      does: message.links ? "runs" : "unavailable",
    };
    // Each owner its own scope, around the drawing or beside the user.
    const report = (place: MessagePlace, rows: readonly KeyRow[]) =>
      KeyScopeRows(h, {
        key: place,
        props: {
          scope: standing({ scope: aroundName(scope, place), of }, here, rows, place),
        },
        onEmit: { Pressed: (pressed) => pressed },
      });
    return contents(h, [
      !inNone && at.id === message.id ? report("card.messages", [copy, link]) : null,
      inNone && latest ? report("card.latest", [copy]) : null,
      inNone && message.id === of ? report("card.opening", [link]) : null,
    ]);
  },
});

/** Reports a message's copy keys while they act on it, the user being in the drawing or
 *  at the place it is drawn with, and tells the message each press, which it answers by
 *  pressing its own control. The keys act on the message the user is in, or, while the
 *  user is in none of the drawing's messages, Copy on the latest and Copy link on the
 *  opening one, each owning a scope of its own (`messageScopes`). A message draws this
 *  only while the user is in it (`MessageIn`) or it is latest or opening. */
export const MessageKeys = Html.component({
  name: "MessageKeys",
  props: MessageProps,
  model: Schema.Null,
  message: Pressed,
  events: Pressed,
  reads: {
    here: { provider: InKeyScope, select: (_model, { scope }) => scope },
    beside: { provider: ThreadBeside, select: (_model, { at }) => at },
  },
}).make({
  init: () => null,
  update: ($, pressed) => $.emit(pressed),
  view: (h) => {
    const { here, beside } = h.reads;
    return contents(h, [
      here || beside
        ? MessageTargets(h, {
            props: { ...h.props, here },
            onEmit: (pressed) => pressed,
          })
        : null,
    ]);
  },
});
