/* A thread's messages as every reader of a whole thread draws them: a card on the page
   or in the margin, and the floating panel's view of a thread (thread-card.js). The
   thread around it draws its head, controls and reply box; this owner draws only the
   transcript.

   - Each turn is one message, which shows whether its version is unread and reports
     its exposure to read tracking (read.js), so a reply counts as read the same way in
     every reader.
   - Every message and step's face says when it was said (`SaidTime`),
     since each reply says what was true when it was sent ("I'm building it now"):
     how long ago within the hour ("just now", "12m ago") and its time of day after
     that, as the user asked. Rejected: a time of day from the first minute, which
     makes a reply seconds old read like any other ("15:24"); a fixed 24-hour clock,
     which a reader whose own clock reads "3:24 PM" doesn't use (state/presence.js,
     `timeOfDay`); an age said only where it changes from the message above, which
     rounds replies hours apart into one "1d ago" a day later and leaves the replies
     under it bare; and an age after every author name, which repeats one age down a
     thread written at once ("72d ago" four times).
   - A summary the agent wrote folds the turns it covers behind its checkpoint, a region
     in the tint Leaf gives settled things (surfaces.css), so its words read as neither
     a message nor the end of the one above it. One quiet press at its head says how
     many messages it folds ("› 5 messages"), set as a message's time is, and a name
     the agent gave the range leads its words in bold, as a recap names what it
     covers. Opened, the tint takes in the messages it folds, so the reader sees where
     the live conversation picks up. The user chose this over a label ("Earlier
     discussion") beside an accent "Show 5 earlier messages", which named the fold
     twice and, beside a margin card's actions, wrapped the label and cut the press;
     over one fold line naming the range in a sender's face, as a settled decision
     folds; and over the count after the summary's words. The count says no
     direction, since a fold stands where its messages were said, below every message
     said before them: "› 1 earlier message" under a question, folding the reply
     that followed it, said the reply came first.
   - A step of the agent's work (a progress message) is never a message the transcript
     folds. The server ends each step as the agent next speaks in its thread, or, where
     the user wrote after it, as the agent next replies, or as its turn ends with no
     message before it reading On it (`served_state.thread.progress_ends`). So between
     two of the user's messages a thread holds at most one step nothing has ended,
     which it draws as one dim line, its face (`faceView`), where it was said. The
     user chose that an ended step goes rather than wait behind a disclosure. The face
     of the step the agent's work in hand speaks through is the working message; work
     whose words no step holds stands as a face of its own where those words were said
     (`facePlaces`). A face arriving in a thread already drawn wears a message's
     arrival tint (messages.js, `arrivalTint`), as the user asked; a step that takes
     the place of the one before it, with no message between, changes the face's words
     and is no arrival. A thread reads in the order it was said, so a message the user
     sends after a face stands below it.
   - The transcript is flat: a fold's checkpoint stands before the messages it covers,
     which stay the transcript's own children where they were said and are hidden in
     place while the fold is closed. They are hidden until found, so the browser's
     find-in-page reaches their words and opens the fold, as Leaf's travel does; a
     folded message keeps an empty box, so a reader asking whether a message shows asks
     `showsContents` (dom/geometry.js) rather than `checkVisibility`. Rejected: plain
     `hidden`, which find-in-page skips. A summary arriving, opening, closing or being
     retracted moves no message, so a frame in one keeps its document and a selection
     in one stays. The checkpoint groups its messages for assistive technology by
     `aria-owns`, and draws the frame around the open fold from its own head to its
     last message's foot by anchors (`--lf-fold-head`, `--lf-fold-foot`, surfaces.css),
     since no box contains them. Rejected: moving the covered messages into a container
     inside the checkpoint, which unloads a frame among them in an engine without
     `moveBefore` and loses a selection inside them in every engine.
   - An explicit summary that arrives over a message the user is on or reads stays
     open.
   - A message that leaves the thread while drawn, as a reply the log refuses does,
     folds away where it stood (dom/motion.js, `foldBlock`). It leaves the transcript's
     messages at once: the fold keeps only its pixels, inert and without the names a
     reader finds a message by, until they have collapsed. Where no fold plays, under
     reduced motion, before presentation or in an engine without intrinsic-size
     interpolation, it goes in the same frame.

   How it is drawn. One Effect UI component (`ThreadMessages`) owns and draws the
   transcript — its messages, their reaction strips, the steps' faces, the folds'
   checkpoints, which folds stand open (`expanded`), and any message currently folding
   away (`leaving`) — as a child of the thread's view (thread-view.js). A fold's press
   and the browser's find reaching a folded message update `expanded` directly in
   `ThreadMessages`; only actions on the owning thread (rewriting a message, opening a
   to-do, picking a reaction, or pressing New reply) emit to the thread's owner. The same
   component draws one message alone, where a package seats a message as a part of its
   own (primary-reader.js): `MessageAlone` mounts it into the part's box, whose one child
   is the message.

   A draw lands a microtask after the owner gives the component new props, so what reads
   the transcript a presentation leaves waits on the view's draw promise (thread-card.js). */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { counted } from "../../lib/words.js";
import { keeps } from "../../lib/keeps.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { documentRuntimeFor } from "../../base/effect-runtime.js";
import { readAtom } from "../../base/state-atom.js";
import { worksInside } from "../../dom/widget-elements.js";
import { Adopt, adoptNodes, mountChrome } from "../../readings/effect-root.js";
import {
  drawNodes,
  seatFocusSubscription,
  SourceNodes,
} from "../../readings/authored-tree.js";
import { DrawingScope } from "../../readings/widget-primitives.js";
import { dressCode } from "../../readings/code-dressing.js";
import { actionPress, pressAttributes } from "../../lib/controls.js";
import { iconSvg } from "../../lib/icon-paths.js";
import { renderMarkdown } from "../../lib/markdown.js";
import { pageLinks } from "../page-markdown.js";
import { facePlaces, summaryRanges } from "./summary-ranges.js";
import {
  type ClipCache,
  growthAfterIsSeen,
  growthIsSeen,
  seenRect,
  showsContents,
} from "../../dom/geometry.js";
import { scrollThreadIntoView } from "./reply-landing.js";
import { foldBlock, motionPlays, unfoldBlock } from "../../dom/motion.js";
import { voicedNodes } from "../../base/voice.js";
import { Said, agePreview, clockTime, namesMoment } from "../../state/presence.js";
import { PresentCopy } from "../../transport/copy-control.js";
import { strictRef } from "../../lib/effect-helpers.js";
import { renderedUnder } from "../../lib/shadow-tree.js";
import { OPEN_MESSAGE_EDIT } from "./message-edit.js";
import { messageLink } from "./address.js";
import { THREAD } from "./selectors.js";
import { NOT_ANSWERED } from "./workflow.js";
import { newsNoticeView, type NewsNotice } from "./held-news.js";
import {
  DELETED,
  MessageHandle,
  arrivalTint,
  drawWords,
  editedWords,
} from "./messages.js";
import { reactionStrip, reactionTrigger } from "./reaction-strips.js";
import type {
  MessageReading,
  ThreadCommands,
  ThreadViewModel,
  WorkingMessage,
} from "./thread-card.js";
import type { MessageCommands, MessageRow } from "./messages.js";
import type { ThreadChange } from "./held-news.js";
import type { Preview } from "../../base/preview-declaration.js";

// A summary's words, led by the name its agent gave the range as their first
// paragraph's run-in head, closed by a stop where the name has none. Words that open
// with no paragraph, as a list does, and a summary with no words, hold the name as a
// paragraph of its own.
function summaryWords({ text, label }: { text: string; label?: string }) {
  const words = document.createElement("template");
  words.innerHTML = text ? renderMarkdown(text, pageLinks) : "";
  if (!label) return words.innerHTML;
  const name = document.createElement("strong");
  name.className = "lf-summary-label";
  name.textContent = label;
  const first = words.content.firstChild;
  if (first instanceof Element && first.localName === "p") {
    if (!/[.!?:…]$/u.test(label)) name.append(".");
    first.prepend(name, " ");
  } else {
    const named = document.createElement("p");
    named.append(name);
    words.content.prepend(named);
  }
  return words.innerHTML;
}

// ---------------------------------------------------------------------------
// What the owner gives the component
// ---------------------------------------------------------------------------

// Where a message stands in the transcript: the fold covering it and whether it is the
// fold's last (naming its summary id for `--lf-fold-foot`), the id the fold's checkpoint
// names it by, and whether it is folding away.
type Place = {
  summary: string | null;
  id: string | null;
  foot: string | null;
  leaving: boolean;
  // Whether the fold covering it is closed, which hides it until found.
  folded: boolean;
};
const ALONE: Place = Object.freeze({
  summary: null,
  id: null,
  foot: null,
  leaving: false,
  folded: false,
});
type FaceRow = {
  kind: "face";
  id: string;
  stepKey: string | null;
  who: string | null | undefined;
  timestamp: string | null;
  words: string;
  live: boolean;
  condition: WorkingMessage["condition"];
  feedback: WorkingMessage["feedback"];
  arrived: boolean;
  tail: boolean;
};
type SummaryRow = {
  kind: "summary";
  id: string;
  summary: ThreadViewModel["summaries"][number];
  subject: string;
  covered: readonly string[];
  items: readonly { message: string; version: string }[];
  expanded: boolean;
};
type Row = { kind: "message"; row: MessageRow; place: Place } | FaceRow | SummaryRow;
type LeavingRow = {
  readonly row: Extract<Row, { kind: "message" }>;
  readonly after: string | null;
};

/** What a thread's owner passes to `ThreadMessages` to draw a complete transcript. */
export type TranscriptDrawing = {
  kind: "transcript";
  messages: readonly MessageRow[];
  steps: readonly MessageReading[];
  summaries: ThreadViewModel["summaries"];
  working: WorkingMessage | null;
  awaited: { label: string } | null;
  surface: string;
  arrived: boolean;
  animates: boolean;
  reveal: { readonly ids: readonly string[]; readonly seq: number };
};
export const EMPTY_TRANSCRIPT: TranscriptDrawing = Object.freeze({
  kind: "transcript",
  messages: [],
  steps: [],
  summaries: [],
  working: null,
  awaited: null,
  surface: "",
  arrived: false,
  animates: false,
  reveal: Object.freeze({ ids: [], seq: 0 }),
});

type Drawing =
  | TranscriptDrawing
  | { kind: "message"; row: MessageRow; news: NewsNotice | null };
type ViewCommands = {
  read: Pick<ThreadCommands["read"], "observeMessage"> &
    Partial<Pick<ThreadCommands["read"], "observeFeedback" | "observeSummary">>;
  reaction: Omit<MessageCommands["reaction"], "actions">;
};

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
// What the owner derives, which no one decodes, so each Schema checks only its shape.
// The owner gives the component a new drawing each time it presents one, and the args of
// a Mount compare as themselves (`Equivalence.strictEqual`).
const DrawingSchema = Schema.declare((value): value is Drawing => isObject(value));
const TranscriptDrawingSchema = Schema.declare(
  (value): value is TranscriptDrawing => isObject(value),
);
const CommandsSchema = Schema.declare((value): value is ViewCommands =>
  isObject(value),
);
const HandleSchema = strictRef<MessageHandle>(
  (value): value is MessageHandle => value instanceof MessageHandle,
);
const NodesSchema = strictRef<readonly Node[]>((value): value is readonly Node[] =>
  Array.isArray(value),
);
const LeavingRowSchema = Schema.declare((value): value is LeavingRow => isObject(value));
// What read tracking observes (read.js), whose reading each Mount passes as it got it.
type Observe = (body: Element, reading: never) => () => void;
const ObserveSchema = strictRef<Observe>(
  (value): value is Observe => typeof value === "function",
);

const ThreadMessagesProps = Schema.Struct({
  drawing: DrawingSchema,
  commands: CommandsSchema,
});
const ThreadMessagesModel = Schema.Struct({
  id: Schema.Number,
  expanded: Schema.Array(Schema.String),
  leaving: Schema.Array(LeavingRowSchema),
});
type Model = (typeof ThreadMessagesModel)["Type"];
const ThreadMessagesMessage = UiSchema.TaggedEnum({
  ClickedEdit: { key: Schema.String },
  ClickedTodo: { todo: Schema.String },
  ClickedReaction: { key: Schema.String, emoji: Schema.String },
  // A fold's press, which `open`s or closes it.
  ClickedFoldToggle: { id: Schema.String, open: Schema.Boolean },
  ClickedNewReply: {},
  // The browser's find, or Leaf's travel, reached a message a closed fold covers.
  MatchedFold: { id: Schema.String },
  // A message leaving the thread finished folding away.
  FoldedAway: { key: Schema.String },
  // Incoming transcript props changed: prune retracted folds, apply reveals, and retain
  // any visible message that left so it can fold away.
  Synced: { previous: TranscriptDrawingSchema, next: TranscriptDrawingSchema },
});
export const ThreadMessagesEvent = UiSchema.TaggedEnum({
  RequestedEdit: { key: Schema.String },
  RequestedTodo: { todo: Schema.String },
  PickedReaction: { key: Schema.String, emoji: Schema.String },
  PressedNewReply: {},
});
type Msg = (typeof ThreadMessagesMessage)["Type"];
export type ThreadMessagesEventType = (typeof ThreadMessagesEvent)["Type"];
/** What the view of a thread's messages draws from. */
export type TranscriptProps = (typeof ThreadMessagesProps)["Type"];
type H = Html.H<Msg>;

const ToggleRef = Html.ref("ThreadMessages.fold", "button");

// ---------------------------------------------------------------------------
// Mounts
// ---------------------------------------------------------------------------

// A message's own element, while it stands: a double click on the user's own words opens
// them for rewriting, as the word under it would otherwise only be selected, and so
// does a request from outside the thread (`OPEN_MESSAGE_EDIT`), which the message
// answers by cancelling it; each sends what the Edit press does (`ClickedEdit`). The
// word it selected goes first: the editor then sets its own caret, which clearing the
// selection after would take. A link keeps its own double click, and a control its own presses. A
// message a closed fold covers opens its fold when the browser's find reaches it. It
// wears the arrival tint as it first draws, where its drawing says it arrives
// (messages.js, `takeArrival`), and folds
// away while its row says it leaves, saying when it has gone. It tells the message's
// drawing which element stands for it (messages.js, `MessageHandle.drew`), where a
// rewrite, the widgets' holder and the thread's readings find the message.
const MessageNode = Mount.makeStream(
  "ThreadMessages.message",
  {
    args: {
      key: Schema.String,
      handle: HandleSchema,
      editable: Schema.Boolean,
      summary: Schema.NullOr(Schema.String),
      leaving: Schema.Boolean,
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        let { handle, key, editable } = args;
        const rewrite = () =>
          Queue.offerUnsafe(queue, ThreadMessagesMessage.ClickedEdit({ key }));
        let summary: string | null = null;
        let fold: ReturnType<typeof foldBlock> = null;
        let tint: ReturnType<typeof arrivalTint> = null;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            handle.drew(node);
            if (handle.takeArrival()) tint = arrivalTint(node);
            const listening = new AbortController();
            const { signal } = listening;
            node.addEventListener(
              "dblclick",
              (event) => {
                if (
                  event.target instanceof Element &&
                  (event.target.closest(".lf-msg-editor, .lf-msg-controls") ||
                    worksInside(event.target, node))
                )
                  return;
                if (!editable) return;
                window.getSelection()?.removeAllRanges();
                rewrite();
              },
              { signal },
            );
            node.addEventListener(
              OPEN_MESSAGE_EDIT,
              (event) => {
                if (!editable) return;
                event.preventDefault();
                rewrite();
              },
              { signal },
            );
            node.addEventListener(
              "beforematch",
              () => {
                if (summary)
                  Queue.offerUnsafe(
                    queue,
                    ThreadMessagesMessage.MatchedFold({ id: summary }),
                  );
              },
              { signal },
            );
            return () => {
              listening.abort();
              tint?.cancel();
              fold?.cancel();
              handle.tookAway(node);
            };
          }),
          (release) => Effect.sync(release),
        );
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            // A message that leaves and comes back before the view draws again keeps
            // its row, under the drawing its owner made for it anew.
            if (next.handle !== handle) {
              handle.tookAway(node);
              handle = next.handle;
              handle.drew(node);
            }
            ({ key, editable, summary } = next);
            if (!next.leaving) {
              fold?.cancel();
              fold = null;
              return;
            }
            if (fold) return;
            // A message leaving folds away without the tint it arrived in; `foldBlock`
            // captures any live unfold pose before cancelling it so folding continues
            // downward without snapping up to natural height first.
            tint?.cancel();
            tint = null;
            const gone = () =>
              Queue.offerUnsafe(
                queue,
                ThreadMessagesMessage.FoldedAway({ key: next.key }),
              );
            fold = showsContents(node) ? foldBlock(node) : null;
            if (!fold) gone();
            else fold.finished.then(gone, () => {});
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

// Dress fenced code blocks inside an authored message whenever its wording mounts or
// changes on an agent edit.
const AuthoredCode = Mount.make(
  "ThreadMessages.authoredCode",
  { args: { nodes: SourceNodes } },
  (text: HTMLElement, _args, changes) =>
    Stream.runForEach(changes, () => Effect.sync(() => void dressCode(text))).pipe(
      Effect.as(Component.noop),
    ),
);

// A message's body reports its exposure to read tracking (read.js) as the version it
// draws, and holds an open rewrite's editor, a retained node, in the room the message's
// words take (message-edit.js), placed as every retained node is (`adoptNodes`). The
// body draws no words while it holds one, so the editor stands alone in it.
const MessageBody = Mount.make(
  "ThreadMessages.body",
  {
    args: {
      observe: ObserveSchema,
      read: Schema.Struct({
        id: Schema.String,
        version: Schema.String,
        author: Schema.String,
        failure: Schema.NullOr(Schema.String),
      }),
      holds: Schema.NullOr(NodesSchema),
      take: Schema.Number,
    },
  },
  (body: HTMLElement, _args, changes) => {
    let stop = () => {};
    return adoptNodes(
      body,
      Stream.map(changes, ({ observe, read, holds }) => {
        stop = observe(body, read as never);
        return { nodes: holds ?? [] };
      }),
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          stop();
        }),
      ),
    );
  },
);

// Plain Markdown message words reconciled in place so edits preserve scroll anchoring.
const MarkdownWords = Mount.make(
  "ThreadMessages.markdown",
  {
    args: {
      markup: Schema.String,
    },
  },
  (text: HTMLElement, _args, changes) =>
    Stream.runForEach(changes, ({ markup }) =>
      Effect.sync(() => drawWords(text, markup)),
    ).pipe(Effect.as(Component.noop)),
);

// A step's face wears the arrival tint as it first draws, where it arrives in a thread
// already drawn.
const FaceArrival = Mount.make(
  "ThreadMessages.face",
  { args: { tint: Schema.Boolean } },
  (face: HTMLElement, { tint }: { tint: boolean }) =>
    Effect.acquireRelease(
      Effect.sync(() => (tint ? arrivalTint(face) : null)),
      (played) => Effect.sync(() => played?.cancel()),
    ).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
);

// What read tracking reads of a face's words, or of a fold seen whole (read.js): the
// work they stand for, and the messages the fold folds, each in the version it folds,
// since the agent folded them for the user to read the fold instead.
const Exposure = Mount.make(
  "ThreadMessages.exposure",
  {
    args: {
      observe: ObserveSchema,
      reading: strictRef(isObject),
    },
  },
  (node: HTMLElement, _args, changes) => {
    let stop = () => {};
    return Stream.runForEach(changes, ({ observe, reading }) =>
      Effect.sync(() => {
        stop = observe(node, reading as never);
      }),
    ).pipe(Effect.ensuring(Effect.sync(() => stop())), Effect.as(Component.noop));
  },
);

// A fold's press puts the user on it again once the fold has opened or closed, and keeps
// it in view in its thread as the fold grows or shrinks (reply-landing.js).
export const LandOnFoldToggle = Command.make(
  "ThreadMessages.LandOnFoldToggle",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const toggle = Option.getOrNull(yield* refs.lookup(ToggleRef.at(id)));
      if (toggle) {
        focusDestination(toggle, "return");
        const home = toggle.closest(THREAD);
        if (home) scrollThreadIntoView(home, toggle, "instant");
      }
      return Component.noop;
    }),
);

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

const icon = (h: H, name: string) => iconSvg(h, name, "lf-action-icon");

// When a message or a step's face was said, at `ts` (state/presence.js, `Said`): its
// day, then its time, which previews its clock time (`agePreview`). Each reads the words
// of its own moment, so a tick redraws the time of each message whose words it changes,
// and nothing else of its thread. A head too narrow for both keeps the day whole and
// drops the time onto a line it clips (surfaces.css), so a crowded head still says which
// day, where an ellipsis cut it to "Nov 1…"; the preview reads the time whole.
const SaidTime = Html.component({
  name: "SaidTime",
  props: Schema.Struct({ ts: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    said: { provider: Said, select: (_model: null, props: { ts: string }) => props.ts },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { day, time } = h.reads.said;
    return h.time
      .attr("datetime", h.props.ts)
      .prop("lfPreview", agePreview)
      .children(day ? [h.span.children(day), " "] : [], h.span.children(time));
  },
});
// The time a head says, where `ts` names a moment; `key` tells the head's apart.
const saidTime = (h: H, ts: string | null | undefined, key: string) =>
  namesMoment(ts) ? SaidTime(h, { key: `said:${key}`, props: { ts } }) : null;

// Words separated as a template's lines were, so a reading of a head's text keeps its
// words apart.
const spaced = <T>(parts: readonly (T | null)[]) =>
  parts
    .filter((part): part is T => part !== null)
    .flatMap((part, at) => (at ? [" ", part] : [part]));

// What an answer leaves standing, beside its time. A to-do's word opens On <agent> at
// the to-do's row, its card open (panel/queue-controller.ts, `showTodo`), since the row says
// what the agent is doing about it and where it stands among the rest; its Discuss
// leads back here. The word is underlined, as a link is (`data-lf-link`), in the
// head's ink (`data-lf-hint`), and is a Tab stop, since only a promise still open
// draws one. The user chose the press over keeping the word plain, and the underline
// over a chevron after the word and over a symbol in its place, which hides the word
// until hovered and means nothing readers already know.
function leavesView(h: H, { leaves, opens }: MessageRow) {
  if (!leaves) return null;
  const { word, todo } = leaves;
  if (!todo)
    return h.span.key("leaves").class("lf-msg-leaves").children(voicedNodes(h, word));
  return h.button
    .key("leaves")
    .attrs(pressAttributes("inline", "lf-msg-leaves"))
    .attr("data-lf-hint", "")
    .attr("data-lf-link", "")
    .attr("aria-label", `${word.text}, ${opens}`)
    .prop("lfPreview", () => ({ name: opens }))
    .on("click", ThreadMessagesMessage.ClickedTodo({ todo }))
    .children(voicedNodes(h, word));
}

// The message's own controls, one group at its head's end (controls.css): the user's
// own words offer their rewrite, or, open, its Discard and Save; an agent's reply its
// reactions; every message the log holds its Copy link; and every message with words
// its Copy, last. Edit, Copy link and Copy are no Tab stops, which would add one to
// every message between a thread's controls; the keyboard presses them with the
// thread's keys (landing.js, `message.copy`, `message.link`).
function controlsView(h: H, row: MessageRow) {
  if (row.editor)
    return h.span
      .key("editing")
      .class("lf-msg-controls")
      .onMount(Adopt({ nodes: [row.editor.actions] }));
  return h.span
    .key("controls")
    .class("lf-msg-controls")
    .children(
      row.editable
        ? actionPress(h, "symbol", "lf-msg-control lf-msg-edit", "Edit message", {
            action: "edit",
          })
            .key("edit")
            .attr("tabindex", "-1")
            .on("click", ThreadMessagesMessage.ClickedEdit({ key: row.key }))
        : null,
      row.reactions ? reactionTrigger(h, row.palette) : null,
      row.linkable
        ? actionPress(
            h,
            "symbol",
            "lf-msg-control lf-msg-link",
            "Copy link to message",
            {
              action: "copy-link",
            },
          )
            .key("link")
            .attr("tabindex", "-1")
            .onMount(
              PresentCopy({
                action: "copy-link",
                success: "Link copied",
                error: "Unable to copy link",
                beforeCopy: () => messageLink(row.id),
              }),
            )
        : null,
      row.markdown
        ? actionPress(h, "symbol", "lf-msg-control lf-msg-copy", "Copy as Markdown", {
            action: "copy",
          })
            .key("copy")
            .attr("tabindex", "-1")
            .onMount(
              PresentCopy({
                value: row.markdown,
                success: "Message copied as Markdown",
                error: "Message not copied · select its words to copy",
              }),
            )
        : null,
    );
}

function wordsView(h: H, row: MessageRow) {
  const { body, edited } = row;
  if (body.kind === "deleted")
    return [
      h.div
        .key("deleted")
        .class("lf-msg-text lf-msg-deleted")
        .prop("lfPreview", () => (edited ? { name: editedWords(edited) } : null))
        .children(voicedNodes(h, DELETED)),
    ];
  if (body.kind === "reaction")
    return [
      h.div
        .key("reaction")
        .class("lf-msg-text")
        .children(h.span.class("lf-react-said").children(body.emoji)),
    ];
  if (body.kind === "suggestion")
    return [h.div.key("suggestion").class("lf-msg-text").children(body.text)];
  return [
    h.div
      .key("words")
      .class("lf-msg-text")
      .onMount(MarkdownWords({ markup: body.html })),
    body.mediaHtml
      ? h.div.key("media").class("lf-msg-media").prop("innerHTML", body.mediaHtml)
      : null,
  ];
}

/** A message as every surface draws it, in its `place` in a transcript, with a part's
 * notice of news at its head's end where it stands alone (primary-reader.js). */
function messageView(
  h: H,
  row: MessageRow,
  place: Place,
  commands: ViewCommands,
  transcriptId: number,
  news: NewsNotice | null = null,
) {
  const meta = h.span.class("lf-msg-meta").children(
    saidTime(h, row.timestamp, row.key),
    row.unread
      ? h.span
          .key("new")
          .class("lf-msg-new lf-unread-dot")
          .attr("data-lf-turn", row.userTurn ? "user" : undefined)
          .children(h.span.class("lf-quiet").children("New"))
      : null,
    spaced([
      row.workflowWord
        ? h.span
            .key("receipt")
            .class("lf-msg-sending")
            .prop("lfPreview", () =>
              row.workflowTitle ? { name: row.workflowTitle } : null,
            )
            .children(voicedNodes(h, row.workflowWord))
        : null,
      leavesView(h, row),
      row.failure
        ? h.span
            .key("failure")
            .class("lf-msg-failure")
            .children(voicedNodes(h, NOT_ANSWERED))
        : null,
      row.body.kind === "suggestion"
        ? h.span.key("suggestion").class("lf-suggest-label").children("Suggestion")
        : null,
      row.edited && row.body.kind !== "deleted"
        ? h.span
            .key("edited")
            .class("lf-edited")
            .prop("lfPreview", editedPreview(row.edited))
            .children("edited")
        : null,
      row.kept
        ? h.span
            .key("kept")
            .class("lf-msg-kept")
            .prop("lfPreview", keptEditPreview)
            .children("unsaved edit")
        : null,
    ]),
  );
  const head = h.div
    .class("lf-msg-head")
    .attr("data-lf-reflow", "text")
    .children(
      h.b.children(row.by),
      meta,
      " ",
      news
        ? newsNoticeView(h, { news, primary: true, reflows: false, header: null }).key(
            "news",
          )
        : null,
      h.span.class("lf-msg-control-room").children(controlsView(h, row)),
    );
  const body = h.div
    .key(row.editor ? "editing" : "body")
    .class("lf-msg-body", row.body.kind === "suggestion" && "lf-suggest-body")
    .onMount(
      MessageBody({
        observe: commands.read.observeMessage,
        read: {
          id: row.id,
          version: row.version,
          author: row.author,
          failure: row.failure,
        },
        holds: row.editor
          ? [row.editor.node, ...(row.editor.drawing ? [row.editor.drawing] : [])]
          : null,
        take: 0,
      }),
    )
    .children(
      row.editor
        ? []
        : [
            ...(row.authoredNodes
              ? [
                  DrawingScope(h, {
                    key: "authored",
                    view: () =>
                      h.div
                        .class("lf-msg-text")
                        .onMount(AuthoredCode({ nodes: row.authoredNodes! }))
                        .children(drawNodes(h, row.authoredNodes!)),
                  }),
                ]
              : wordsView(h, row)),
            row.body.drawing && !row.authoredNodes
              ? h.span
                  .key("drawing")
                  .class("lf-drawing-reference")
                  .children("Drawing comment")
              : null,
          ],
    );
  const named = !place.leaving;
  return h.div
    .key(`message:${row.key}`)
    .class("lf-msg lf-ui", row.unread && "lf-unread")
    .attrs({
      "data-lf-gen": "1",
      "data-lf-offer": "",
      "data-lf-author": row.author,
    })
    .attr("data-lf-message", named ? row.key : undefined)
    .attr("data-lf-event", named ? row.id : undefined)
    .attr("data-lf-attempt", named && row.attempt ? row.attempt : undefined)
    .attr("aria-busy", row.pending || row.withdrawing ? "true" : undefined)
    .attr("data-lf-withdrawing", row.withdrawing ? "" : undefined)
    .attr("data-lf-failure", row.failure || undefined)
    .attr("data-lf-summary", place.summary ?? undefined)
    .attr("data-lf-summarized", place.summary ? "" : undefined)
    .attr("id", place.id ?? undefined)
    .attr(
      "style",
      place.foot ? `--lf-fold-foot: ${foldAnchor(transcriptId, place.foot)}-foot` : undefined,
    )
    .attr("inert", place.leaving ? "" : undefined)
    .prop("lfPreview", messagePreview(row.timestamp))
    .onMount(
      MessageNode({
        key: row.key,
        handle: row.handle,
        editable: row.editable,
        summary: place.summary,
        leaving: place.leaving,
      }),
    )
    .children(
      head,
      body,
      row.reactions
        ? reactionStrip(h, row.reactions, row.palette, {
            picked: (emoji) =>
              ThreadMessagesMessage.ClickedReaction({ key: row.key, emoji }),
            commands: commands.reaction,
          })
        : null,
    );
}

// A message the keyboard stands on previews when it was said, as its time does to a
// pointer or a finger (`agePreview`), beside that time in its head. Its words preview
// nothing to a pointer or a finger, since they are what the user reads.
const messagePreview = (timestamp: string | null) =>
  function (this: Element, route: string): Preview | null {
    const at = route === "focus" ? clockTime(timestamp) : "";
    return at
      ? {
          name: at,
          at: this.querySelector(":scope > .lf-msg-head > .lf-msg-meta > time"),
        }
      : null;
  };
// What the message said before its last rewrite, about the message it marks.
const editedPreview = (edited: NonNullable<MessageRow["edited"]>) =>
  function (this: Element): Preview {
    return { name: editedWords(edited), about: this.closest(".lf-msg") };
  };
const keptEditPreview = function (this: Element): Preview {
  return {
    name: "The edit is kept; open it to save or discard",
    about: this.closest(".lf-msg"),
  };
};

// A step's face: the step, drawn as a message is, with who wrote it and when at its
// head, but dimmed, and under a passing sheen while it is the working message and the
// work runs, as a title being generated is. It is one of the transcript's children, so
// it stands at the conversation's inset on every surface and scrolls with it. Its head
// wears a message head's face but not its class, since it is no message: a message
// head's places, such as held news's, skip it.
function faceView(h: H, face: FaceRow, commands: ViewCommands, surface: string) {
  const { observeFeedback } = commands.read;
  const words = h.div.class("lf-thread-working-words");
  return h.div
    .key(`face:${face.id}`)
    .class("lf-thread-working")
    .attr("data-lf-face", face.id)
    .attr("aria-live", "polite")
    .attr("data-lf-live", face.live ? "" : undefined)
    .attr("data-lf-append-tail", face.tail ? "" : undefined)
    .onMount(FaceArrival({ tint: face.arrived }))
    .children(
      h.div
        .class("lf-thread-working-head")
        .children(
          face.who ? h.b.children(face.who) : null,
          namesMoment(face.timestamp) || face.condition
            ? h.span
                .class("lf-msg-meta")
                .children(
                  saidTime(h, face.timestamp, `face:${face.id}`),
                  face.condition
                    ? h.span.key("condition").children(voicedNodes(h, face.condition))
                    : null,
                )
            : null,
        ),
      (face.feedback && observeFeedback
        ? words.onMount(
            Exposure({
              observe: observeFeedback as never,
              reading: {
                ...face.feedback,
                presentation_kind: "working_words",
                surface,
              },
            }),
          )
        : words
      ).children(face.words),
    );
}

const foldAnchor = (transcriptId: number, summaryId: string) =>
  `--lf-fold-${transcriptId}-${CSS.escape(summaryId)}`;

// A fold's checkpoint, before the messages it covers. Its press says only what it folds,
// its arrow whether that shows, and stands in its head's quiet face.
function summaryView(
  h: H,
  summary: SummaryRow,
  commands: ViewCommands,
  transcriptId: number,
) {
  const { expanded } = summary;
  const { observeSummary } = commands.read;
  const checkpoint = h.div.class("lf-summary-checkpoint");
  const anchor = foldAnchor(transcriptId, summary.id);
  const html =
    summary.summary.text || summary.summary.label ? summaryWords(summary.summary) : null;
  return h.section
    .key(`summary:${summary.id}`)
    .class("lf-thread-checkpoint")
    .attr("data-lf-summary-id", summary.id)
    .attr("data-lf-expanded", `${expanded}`)
    .attr("aria-owns", summary.covered.join(" "))
    .attr("style", `--lf-fold-head: ${anchor}; --lf-fold-foot: ${anchor}-foot;`)
    .children(
      (observeSummary
        ? checkpoint.onMount(
            Exposure({ observe: observeSummary as never, reading: summary.items }),
          )
        : checkpoint
      ).children(
        h.div.class("lf-summary-header").children(
          h.button
            .ref(ToggleRef.at(summary.id))
            .attrs(
              pressAttributes(
                "inline",
                "lf-thread-disclosure lf-disclosure-marker lf-summary-expand",
              ),
            )
            .attr("data-lf-hint", "")
            .attr("data-lf-summary-toggle", summary.id)
            .attr("aria-expanded", `${expanded}`)
            .attr("aria-controls", summary.covered.join(" "))
            .on(
              "click",
              ThreadMessagesMessage.ClickedFoldToggle({
                id: summary.id,
                open: !expanded,
              }),
            )
            .children(
              h.span
                .attr("data-lf-room", summary.subject)
                .children(h.span.children(summary.subject)),
            ),
        ),
        html !== null ? h.div.class("lf-summary-text").prop("innerHTML", html) : null,
      ),
    );
}

// ---------------------------------------------------------------------------
// Pure transcript row derivation & fold/leaving state transitions
// ---------------------------------------------------------------------------

const rowKey = (row: Row) =>
  row.kind === "message" ? `message:${row.row.key}` : `${row.kind}:${row.id}`;

// The face of a step the work in hand does not speak through: the step, still.
const stepOf = (message: MessageReading) =>
  Object.freeze({
    who: message.by,
    timestamp: message.timestamp,
    words: message.body.plainText.trim().replace(/\.$/, ""),
    live: false,
    condition: null,
  });

// Pure layout of messages, summaries, and step/working faces in conversation order.
// Reads no DOM so `init`, `update`, `onPropsChange`, and Story tests stay pure.
function deriveRows<M extends { id: string; key: string; sequence: number; version?: string }>(
  {
    messages,
    steps,
    summaries,
    working,
    arrived,
  }: {
    messages: readonly M[];
    steps: readonly MessageReading[];
    summaries: ThreadViewModel["summaries"];
    working: WorkingMessage | null;
    arrived: boolean;
  },
  transcriptId: number,
  expanded: ReadonlySet<string>,
): Row[] {
  const ranges = summaryRanges(messages, summaries);
  const place = facePlaces(ranges);
  const workingAt = working ? place(working.position) : null;
  const standing = steps.map((step) => ({ step, at: place(step.sequence) }));
  const host = working ? standing.findLast(({ at }) => at === workingAt) : undefined;
  const standingAt = Map.groupBy(standing, ({ at }) => at);
  const rows: Row[] = [];
  const pushFace = (
    id: string,
    stepKey: string | null,
    reading: Pick<WorkingMessage, "words" | "live" | "condition"> & {
      who: string | null | undefined;
      timestamp: string | null;
    },
    feedback: WorkingMessage["feedback"] = null,
  ) => {
    rows.push({
      kind: "face",
      id,
      stepKey,
      who: reading.who,
      timestamp: reading.timestamp,
      words: reading.words,
      live: reading.live,
      condition: reading.condition,
      feedback,
      arrived,
      tail: false,
    });
  };
  const facesAfter = (at: number, slot: string) => {
    for (const [index, each] of (standingAt.get(at) ?? []).entries()) {
      const hosted = each === host ? working : null;
      const id = index ? `${slot}:${each.step.id}` : slot;
      pushFace(id, each.step.key, hosted ?? stepOf(each.step), hosted?.feedback ?? null);
    }
    if (working && at === workingAt && !host)
      pushFace("working", null, working, working.feedback);
  };
  const coveredId = (key: string) => `lf-msg-${transcriptId}-${key}`;
  // A step in a thread that opened with a mark, a reaction, stands before every turn.
  facesAfter(-1, "start");
  for (const [at, range] of ranges.entries()) {
    if (range.kind === "message") {
      rows.push({
        kind: "message",
        row: range.message as unknown as MessageRow,
        place: ALONE,
      });
      facesAfter(at, `message:${range.message.key}`);
      continue;
    }
    const { summary, messages: covered } = range;
    const isExpanded = expanded.has(summary.id);
    rows.push({
      kind: "summary",
      id: summary.id,
      summary,
      subject: counted(covered.length, "message"),
      covered: covered.map(({ key }) => coveredId(key)),
      items: covered.map(({ id, version }) => ({ message: id, version: version ?? "" })),
      expanded: isExpanded,
    });
    const last = covered.at(-1);
    for (const message of covered)
      rows.push({
        kind: "message",
        row: message as unknown as MessageRow,
        place: {
          summary: summary.id,
          id: coveredId(message.key),
          foot: message === last ? summary.id : null,
          leaving: false,
          folded: !isExpanded,
        },
      });
    facesAfter(at, `summary:${summary.id}`);
  }
  const tail = rows.at(-1);
  if (tail?.kind === "face") tail.tail = true;
  return rows;
}

// Re-insert each leaving message after the last staying row that preceded it (or first).
function mergeLeaving(rows: Row[], leaving: readonly LeavingRow[]): Row[] {
  if (!leaving.length) return rows;
  const after = new Map<string | null, Row[]>();
  for (const item of leaving) {
    const bucket = after.get(item.after);
    if (bucket) bucket.push(item.row);
    else after.set(item.after, [item.row]);
  }
  return [
    ...(after.get(null) ?? []),
    ...rows.flatMap((row) => [row, ...(after.get(rowKey(row)) ?? [])]),
  ];
}

const sameStrings = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);

function syncModel(
  model: Model,
  previous: TranscriptDrawing,
  next: TranscriptDrawing,
): Model {
  const presentSummaries = new Set(next.summaries.map(({ id }) => id));
  const nextExpanded = model.expanded.filter((id) => presentSummaries.has(id));
  if (next.reveal.seq !== previous.reveal.seq)
    for (const id of next.reveal.ids)
      if (presentSummaries.has(id) && !nextExpanded.includes(id)) nextExpanded.push(id);

  let nextLeaving: readonly LeavingRow[] = model.leaving;
  if (!next.animates) {
    if (model.leaving.length) nextLeaving = [];
  } else {
    const wanted = new Set(next.messages.map((m) => m.key));
    const anyLeft = previous.messages.some((m) => !wanted.has(m.key));
    if (anyLeft || model.leaving.length) {
      const prevMerged = mergeLeaving(
        deriveRows(previous, model.id, new Set(model.expanded)),
        model.leaving,
      );
      const staying = new Set(
        deriveRows(next, model.id, new Set(nextExpanded)).map(rowKey),
      );
      const kept: LeavingRow[] = [];
      let anchor: string | null = null;
      for (const row of prevMerged) {
        if (row.kind === "message" && !wanted.has(row.row.key)) {
          if (!row.place.folded)
            kept.push({
              row: row.place.leaving
                ? row
                : { ...row, place: { ...row.place, leaving: true } },
              after: anchor,
            });
        } else if (staying.has(rowKey(row))) anchor = rowKey(row);
      }
      nextLeaving = kept;
    }
  }
  if (sameStrings(nextExpanded, model.expanded) && nextLeaving === model.leaving)
    return model;
  return { ...model, expanded: nextExpanded, leaving: nextLeaving };
}

function transcriptView(
  h: H,
  drawing: TranscriptDrawing,
  commands: ViewCommands,
  model: Model,
) {
  const rows = mergeLeaving(
    deriveRows(drawing, model.id, new Set(model.expanded)),
    model.leaving,
  );
  return h.div.class("lf-thread-transcript").children(
    rows.map((row) => {
      if (row.kind === "face") return faceView(h, row, commands, drawing.surface);
      if (row.kind === "summary") return summaryView(h, row, commands, model.id);
      return messageView(h, row.row, row.place, commands, model.id).attr(
        "hidden",
        row.place.folded ? "until-found" : undefined,
      );
    }),
    // New reply, at the transcript's end, which sticks at the foot of the box scrolling
    // it (thread-card.js).
    drawing.awaited
      ? h.div
          .key("awaited")
          .class("lf-awaited")
          .children(
            h.button
              .attrs(pressAttributes("inline", "lf-new-reply"))
              .attr("data-lf-news", "")
              .on("click", ThreadMessagesMessage.ClickedNewReply())
              .children(icon(h, "down"), drawing.awaited.label),
          )
      : null,
  );
}

let nextTranscript = 0;

export const ThreadMessages = Html.component({
  name: "ThreadMessages",
  props: ThreadMessagesProps,
  model: ThreadMessagesModel,
  message: ThreadMessagesMessage,
  events: ThreadMessagesEvent,
}).make({
  init: ($) => ({
    id: ++nextTranscript,
    expanded: $.props.drawing.kind === "transcript" ? [...$.props.drawing.reveal.ids] : [],
    leaving: [],
  }),
  onPropsChange: (props, previous) =>
    props.drawing.kind === "transcript" &&
    previous.drawing.kind === "transcript" &&
    props.drawing !== previous.drawing
      ? ThreadMessagesMessage.Synced({
          previous: previous.drawing,
          next: props.drawing,
        })
      : undefined,
  update: {
    ClickedEdit: ($, { key }) => $.emit(ThreadMessagesEvent.RequestedEdit({ key })),
    ClickedTodo: ($, { todo }) => $.emit(ThreadMessagesEvent.RequestedTodo({ todo })),
    ClickedReaction: ($, { key, emoji }) =>
      $.emit(ThreadMessagesEvent.PickedReaction({ key, emoji })),
    ClickedFoldToggle: ($, { id, open }) =>
      $.evolve({
        expanded: (list) =>
          open
            ? list.includes(id)
              ? list
              : [...list, id]
            : list.filter((each) => each !== id),
      }).run(LandOnFoldToggle.make({ id })),
    ClickedNewReply: ($) => $.emit(ThreadMessagesEvent.PressedNewReply()),
    MatchedFold: ($, { id }) =>
      $.model.expanded.includes(id)
        ? $.model
        : $.evolve({ expanded: (list) => [...list, id] }),
    FoldedAway: ($, { key }) =>
      $.evolve({
        leaving: (list) => list.filter((item) => item.row.row.key !== key),
      }),
    Synced: ($, { previous, next }) => syncModel($.model, previous, next),
  },
  subscriptions: () => [seatFocusSubscription()],
  view: (h, model) => {
    const { drawing, commands } = h.props;
    return drawing.kind === "message"
      ? messageView(h, drawing.row, ALONE, commands, model.id, drawing.news)
      : transcriptView(h, drawing, commands, model);
  },
});

// ---------------------------------------------------------------------------
// Stateless helpers for thread surfaces and `MessageAlone`
// ---------------------------------------------------------------------------

// The component's view in `container`, an empty box its owner keeps, standing until
// `close`; `heard` hears its events.
const mountMessages = (
  container: Element,
  props: Atom.Atom<typeof ThreadMessagesProps.Type>,
  heard: (event: ThreadMessagesEventType) => void,
) => mountChrome(ThreadMessages, container, props, { onEmit: heard });

/** What a press on one of a reply's reactions sends: the reaction's opposite state. */
export function pickReaction(
  commands: Pick<MessageCommands, "reaction">,
  handle: MessageHandle | undefined,
  emoji: string,
) {
  const reactions = handle?.model?.reactions;
  const choice = reactions?.choices.find((each) => each.emoji === emoji);
  if (reactions && choice)
    void commands.reaction.actions.setReaction(
      reactions.thread,
      reactions.message,
      emoji,
      !choice.inForce,
    );
}

/** The last node the transcript shows. Messages a closed fold covers stay hidden in
 *  place, so the last message alone may show nothing. */
export function transcriptFoot(node: HTMLElement | null) {
  if (!node) return null;
  return (
    [...node.children].findLast(
      (child) => !child.matches(".lf-awaited") && showsContents(child),
    ) ?? null
  );
}

/** Newly arrived summaries covering a message the user holds focus on or currently reads
 *  on screen. Queries only the messages covered by the newly added summaries. */
export function visibleNewSummaries(
  priorSummaries: ThreadViewModel["summaries"] | undefined,
  nextSummaries: ThreadViewModel["summaries"],
  messages: readonly { id: string; key: string }[],
  messageNode: (key: string) => HTMLElement | null,
): string[] {
  if (!priorSummaries) return [];
  const prior = new Set(priorSummaries.map(({ id }) => id));
  const added = nextSummaries.filter(({ id }) => !prior.has(id));
  if (!added.length) return [];
  const currentLocation = focused(readAtom);
  const clips: ClipCache = new Map();
  // By the key each message keeps as the log acknowledges it, so a message the user sent
  // is the one drawn as it went.
  const keys = new Map(messages.map(({ id, key }) => [id, key]));
  const heldOrRead = (id: string) => {
    const key = keys.get(id);
    const node = key === undefined ? null : messageNode(key);
    return Boolean(
      node &&
      (renderedUnder(currentLocation, node) ||
        (node.isConnected && seenRect(node, clips))),
    );
  };
  return added.filter((summary) => summary.covers.some(heldOrRead)).map(({ id }) => id);
}

const EMPTY_EXPANDED: ReadonlySet<string> = new Set();

/** Whether held news (held-news.js) would move what the reader sees of the transcript. */
export function transcriptNewsMoves(
  node: HTMLElement | null,
  model: Pick<ThreadViewModel, "messages" | "summaries" | "working">,
  messageNode: (key: string) => HTMLElement | null,
  {
    news,
    changed,
    folds,
    footFold,
  }: Pick<ThreadChange, "news" | "changed" | "folds" | "footFold">,
  { followed = null }: { followed?: Element | null } = {},
) {
  if (!node) return false;
  const steps = model.messages.filter((m) => m.progress);
  const facing = steps.length
    ? new Map(
        deriveRows(
          {
            messages: model.messages.filter((m) => !m.progress),
            steps,
            summaries: model.summaries,
            working: model.working,
            arrived: false,
          },
          0,
          EMPTY_EXPANDED,
        ).flatMap((row) =>
          row.kind === "face" && row.stepKey ? [[row.stepKey, row.id]] : [],
        ),
      )
    : null;
  const faceNode = (key: string) => {
    const face = facing?.get(key);
    return face
      ? node.querySelector(`:scope > [data-lf-face="${CSS.escape(face)}"]`)
      : null;
  };
  const summaryNode = (id: string) =>
    node.querySelector(`:scope > [data-lf-summary-id="${CSS.escape(id)}"]`);
  const clips: ClipCache = new Map();
  // Each message and working face owns its lower half-gap as `padding-block-end`
  // (surfaces.css), so check both the row box and its last visible content child.
  const afterIsSeen = (el: Element) => {
    if (growthAfterIsSeen(el, clips)) return true;
    const content = [...el.children].findLast(
      (child) => child.getBoundingClientRect().height > 0,
    );
    return Boolean(content && growthAfterIsSeen(content, clips));
  };
  return (
    [
      ...[...changed].flatMap((key) => [faceNode(key), messageNode(key)]),
      (news.appended || news.settled || news.working) && transcriptFoot(node),
    ].some((el) => el && el !== followed && afterIsSeen(el)) ||
    [
      ...(footFold ? [] : folds.messages).map(
        (key) => faceNode(key) ?? messageNode(key),
      ),
      ...folds.summaries.map((id) => summaryNode(id)),
    ].some((el) => el && growthIsSeen(el, clips))
  );
}

type PendingUnfold = {
  kind: "message" | "face";
  key: string;
  priorSize: number | null;
};

/** Tracks a single arriving tail row (message or face) so `ThreadView.settled()` can
 *  unfold it once layout and answer-fit have read its settled height. */
export function createUnfoldTracker() {
  let prevKeys = new Set<string>();
  let hadFace = false;
  let pending: PendingUnfold | null = null;
  let animation: Animation | null = null;
  return {
    note(
      drawing: TranscriptDrawing,
      transcriptNode: HTMLElement | null,
      unfold: boolean,
    ) {
      if (!unfold) pending = null;
      const rows = deriveRows(drawing, 0, EMPTY_EXPANDED);
      const added = rows.filter((row) => !prevKeys.has(rowKey(row)));
      const tail = rows.at(-1);
      if (added.length) {
        animation?.cancel();
        animation = null;
        if (unfold && tail && added.length === 1 && added[0] === tail) {
          const priorSize =
            hadFace && motionPlays() && transcriptNode?.isConnected
              ? transcriptNode.getBoundingClientRect().height
              : null;
          if (tail.kind === "message" && !tail.place.summary)
            pending = { kind: "message", key: tail.row.key, priorSize };
          else if (tail.kind === "face")
            pending = { kind: "face", key: tail.id, priorSize: null };
          else pending = null;
        } else pending = null;
      }
      prevKeys = new Set(rows.map(rowKey));
      hadFace = rows.some((row) => row.kind === "face");
    },
    play(
      transcriptNode: HTMLElement | null,
      messageNode: (key: string) => HTMLElement | null,
    ) {
      const next = pending;
      pending = null;
      if (!next || !transcriptNode) return;
      const node =
        next.kind === "message"
          ? messageNode(next.key)
          : transcriptNode.querySelector<HTMLElement>(
              `:scope > [data-lf-face="${CSS.escape(next.key)}"]`,
            );
      if (!node || !showsContents(node)) return;
      const played = unfoldBlock(
        node,
        next.priorSize !== null
          ? { container: transcriptNode, priorSize: next.priorSize }
          : null,
      );
      if (!played) return;
      animation = played;
      if (next.kind === "message") keeps(node, "data-lf-append-tail", "");
      const release = () => {
        if (animation === played) animation = null;
        if (next.kind === "message") keeps(node, "data-lf-append-tail", null);
      };
      played.finished.then(release, release);
    },
    drop() {
      pending = null;
    },
    retire() {
      pending = null;
      animation?.cancel();
      animation = null;
    },
  };
}

/** One message where a package seats it as a part of its own (primary-reader.js), drawn
 * as every surface draws a message, its thread's notice of news at its head's end.
 * The component mounts into `box`, the part's box, whose one child the message is, as
 * the message is first presented. */
export class MessageAlone {
  readonly handle: MessageHandle;

  #box;
  #commands;
  #view: ReturnType<typeof mountMessages> | null = null;
  #props: Atom.Writable<typeof ThreadMessagesProps.Type> | null = null;
  #reading: MessageReading | null = null;
  #news: NewsNotice | null = null;

  constructor(box: HTMLElement, commands: MessageCommands) {
    this.#box = box;
    this.#commands = commands;
    this.handle = new MessageHandle(commands, {
      committed: () => this.#view?.committed() ?? Promise.resolve(),
    });
  }

  /** Draws `reading`, with `news`, the thread's notice of what its reader holds back,
   * where this part says it, and null where it says none; the promise is the draw's. */
  present(reading: MessageReading, news: NewsNotice | null) {
    this.#reading = reading;
    this.#news = news;
    return this.#draw();
  }

  #draw(): Promise<void> {
    const reading = this.#reading;
    if (!reading) return Promise.resolve();
    const props = {
      drawing: {
        kind: "message" as const,
        row: this.handle.present(reading),
        news: this.#news,
      },
      commands: this.#commands,
    };
    if (this.#view && this.#props) {
      documentRuntimeFor(this.#box.ownerDocument).registry.set(this.#props, props);
      return this.#view.committed();
    }
    this.#props = Atom.make<typeof ThreadMessagesProps.Type>(props);
    this.#view = mountMessages(this.#box, this.#props, (event) => {
      if (event._tag === "RequestedEdit") this.handle.openEdit();
      else if (event._tag === "RequestedTodo") void this.#commands.showTodo(event.todo);
      else if (event._tag === "PickedReaction")
        pickReaction(this.#commands, this.handle, event.emoji);
    });
    return Promise.resolve();
  }

  retire() {
    this.#reading = null;
    this.handle.retire();
    this.#view?.close();
    this.#view = null;
    this.#props = null;
  }
}
