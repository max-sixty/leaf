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

   How it is drawn. One Effect UI component (`ThreadMessages`) draws the transcript, its
   messages, their reaction strips, the steps' faces and the folds' checkpoints, as a
   child of the thread's view (thread-view.js), which hears its events and gives them to
   its owner (`Transcript`). The owner reads each
   message's row from the drawing of it it keeps (messages.js, `MessageHandle`), with the
   steps' faces and the folds around them, and gives the component the rows as props;
   which folds stand open is the owner's too, given in each row, so the component
   holds no state: a fold's press and the browser's find reaching a folded message are
   events the owner opens or closes the fold on, as it opens one over what the user
   reads. The component tells the owner of a press it acts on with its events, and the
   owner acts on the thread. The same component draws one message alone, where a
   package seats a message as a part of its own (primary-reader.js): `MessageAlone`
   mounts it into the part's box, whose one child is the message.

   A draw lands a microtask after the owner gives the component new props, so what reads
   the transcript a presentation leaves waits on the promise of that draw
   (`Transcript.committed`), as the thread's readings of its first header and its foot
   do (thread-card.js). */
import {
  Command,
  Component,
  Effect,
  Equal,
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
import { readAtom } from "../../base/state-atom.js";
import type { ChromeSurface } from "../../base/chrome.js";
import { worksInside } from "../../dom/widget-elements.js";
import { Adopt, adoptNodes, mountChrome } from "../../readings/effect-root.js";
import { drawSource, SourceNodes } from "../../readings/authored-tree.js";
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
  AuthoredWinner,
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
import type { MessageRange } from "./summary-ranges.js";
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
// fold's last, the id the fold's checkpoint names it by, and whether it is folding away.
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
  subject: string;
  html: string | null;
  anchor: string;
  covered: readonly string[];
  items: readonly { message: string; version: string }[];
  expanded: boolean;
};
type Row = { kind: "message"; row: MessageRow; place: Place } | FaceRow | SummaryRow;
type Drawing =
  | {
      kind: "transcript";
      rows: readonly Row[];
      awaited: { label: string } | null;
      surface: string;
    }
  | { kind: "message"; row: MessageRow; news: NewsNotice | null };
type ViewCommands = {
  read: Pick<ThreadCommands["read"], "observeMessage"> &
    Partial<Pick<ThreadCommands["read"], "observeFeedback" | "observeSummary">>;
  reaction: Omit<MessageCommands["reaction"], "actions">;
};

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
// What the owner derives, which no one decodes, so each Schema checks only its shape.
// The owner gives the component a new drawing each time it presents one, marked to
// compare as itself (`drawn`), and the args of a Mount compare as themselves
// (`Equivalence.strictEqual`).
const DrawingSchema = Schema.declare((value): value is Drawing => isObject(value));
const CommandsSchema = Schema.declare((value): value is ViewCommands =>
  isObject(value),
);
const HandleSchema = strictRef<MessageHandle>(
  (value): value is MessageHandle => value instanceof MessageHandle,
);
const NodesSchema = strictRef<readonly Node[]>((value): value is readonly Node[] =>
  Array.isArray(value),
);
// What read tracking observes (read.js), whose reading each Mount passes as it got it.
type Observe = (body: Element, reading: never) => () => void;
const ObserveSchema = strictRef<Observe>(
  (value): value is Observe => typeof value === "function",
);

const ThreadMessagesProps = Schema.Struct({
  drawing: DrawingSchema,
  commands: CommandsSchema,
});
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
});
export const ThreadMessagesEvent = UiSchema.TaggedEnum({
  RequestedEdit: { key: Schema.String },
  RequestedTodo: { todo: Schema.String },
  PickedReaction: { key: Schema.String, emoji: Schema.String },
  PressedNewReply: {},
  Folded: { key: Schema.String },
  ToggledFold: { id: Schema.String, open: Schema.Boolean },
  MatchedFold: { id: Schema.String },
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
            fold = foldBlock(node);
            if (!fold) gone();
            else fold.finished.then(gone, () => {});
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

// Dress code blocks inside an inline-rendered authored message whenever its prepared
// Source nodes mount or change (such as on an edit).
const DressInlineAuthored = Mount.make(
  "ThreadMessages.dressAuthored",
  { args: { nodes: SourceNodes } },
  (node: HTMLElement, _args, changes) =>
    Stream.runForEach(changes, () => Effect.sync(() => void dressCode(node))).pipe(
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
    said: { owner: Said, select: (_model: null, props: { ts: string }) => props.ts },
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
 *  notice of news at its head's end where it stands alone (primary-reader.js). `holds`
 *  says whether this drawing is the reactive `AuthoredWinner` rendering the message's
 *  authored `Source` nodes inline. */
function messageView(
  h: H,
  row: MessageRow,
  place: Place,
  commands: ViewCommands,
  news: NewsNotice | null = null,
  holds = false,
  keyed = true,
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
  const drawsInline = !row.editor && holds && row.sourceNodes !== null;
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
        : drawsInline && row.sourceNodes
          ? [
              h.div
                .key("authored")
                .class("lf-msg-text")
                .onMount(DressInlineAuthored({ nodes: row.sourceNodes }))
                .children(drawSource(h, row.sourceNodes)),
            ]
          : [
              ...wordsView(h, row),
              row.body.drawing
                ? h.span
                    .key("drawing")
                    .class("lf-drawing-reference")
                    .children("Drawing comment")
                : null,
            ],
    );
  const named = !place.leaving;
  const root = keyed ? h.div.key(`message:${row.key}`) : h.div;
  return root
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
    .attr("data-lf-holds", drawsInline ? "" : undefined)
    .attr("data-lf-summary", place.summary ?? undefined)
    .attr("data-lf-summarized", place.summary ? "" : undefined)
    .attr("id", place.id ?? undefined)
    .attr("style", place.foot ? `--lf-fold-foot: ${place.foot}` : undefined)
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

// A fold's checkpoint, before the messages it covers. Its press says only what it folds,
// its arrow whether that shows, and stands in its head's quiet face.
function summaryView(h: H, summary: SummaryRow, commands: ViewCommands) {
  const { expanded } = summary;
  const { observeSummary } = commands.read;
  const checkpoint = h.div.class("lf-summary-checkpoint");
  return h.section
    .key(`summary:${summary.id}`)
    .class("lf-thread-checkpoint")
    .attr("data-lf-summary-id", summary.id)
    .attr("data-lf-expanded", `${expanded}`)
    .attr("aria-owns", summary.covered.join(" "))
    .attr(
      "style",
      `--lf-fold-head: ${summary.anchor}; --lf-fold-foot: ${summary.anchor}-foot;`,
    )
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
        summary.html !== null
          ? h.div.class("lf-summary-text").prop("innerHTML", summary.html)
          : null,
      ),
    );
}

const AuthoredMessageProps = Schema.Struct({
  row: Schema.declare((value): value is MessageRow => isObject(value)),
  place: Schema.declare((value): value is Place => isObject(value)),
  commands: CommandsSchema,
  news: Schema.NullOr(Schema.declare((value): value is NewsNotice => isObject(value))),
  hidden: Schema.Boolean,
});

const AuthoredMessage = Html.component({
  name: "AuthoredMessage",
  props: AuthoredMessageProps,
  model: Schema.Null,
  message: ThreadMessagesMessage,
  events: ThreadMessagesEvent,
  reads: {
    winner: {
      owner: AuthoredWinner,
      select: (_model: null, props: (typeof AuthoredMessageProps)["Type"]) =>
        props.row.key,
    },
  },
}).make({
  init: () => null,
  update: {
    ClickedEdit: ($, { key }) => $.emit(ThreadMessagesEvent.RequestedEdit({ key })),
    ClickedTodo: ($, { todo }) => $.emit(ThreadMessagesEvent.RequestedTodo({ todo })),
    ClickedReaction: ($, { key, emoji }) =>
      $.emit(ThreadMessagesEvent.PickedReaction({ key, emoji })),
    ClickedFoldToggle: ($, { id, open }) =>
      $.emit(ThreadMessagesEvent.ToggledFold({ id, open })),
    ClickedNewReply: ($) => $.emit(ThreadMessagesEvent.PressedNewReply()),
    MatchedFold: ($, { id }) => $.emit(ThreadMessagesEvent.MatchedFold({ id })),
    FoldedAway: ($, { key }) => $.emit(ThreadMessagesEvent.Folded({ key })),
  },
  view: (h) => {
    const { row, place, commands, news, hidden } = h.props;
    const holds = h.reads.winner === row.claimId;
    return messageView(h, row, place, commands, news, holds, false).attr(
      "hidden",
      hidden ? "until-found" : undefined,
    );
  },
});

const forwardAuthoredEvent = (event: ThreadMessagesEventType): Msg => {
  switch (event._tag) {
    case "RequestedEdit":
      return ThreadMessagesMessage.ClickedEdit({ key: event.key });
    case "RequestedTodo":
      return ThreadMessagesMessage.ClickedTodo({ todo: event.todo });
    case "PickedReaction":
      return ThreadMessagesMessage.ClickedReaction({
        key: event.key,
        emoji: event.emoji,
      });
    case "PressedNewReply":
      return ThreadMessagesMessage.ClickedNewReply();
    case "Folded":
      return ThreadMessagesMessage.FoldedAway({ key: event.key });
    case "ToggledFold":
      return ThreadMessagesMessage.ClickedFoldToggle({ id: event.id, open: event.open });
    case "MatchedFold":
      return ThreadMessagesMessage.MatchedFold({ id: event.id });
  }
};

function renderMessage(
  h: H,
  row: MessageRow,
  place: Place,
  commands: ViewCommands,
  news: NewsNotice | null,
  hidden: boolean,
) {
  if (row.body.authored) {
    return AuthoredMessage(h, {
      key: `message:${row.key}`,
      props: { row, place, commands, news, hidden },
      onEmit: forwardAuthoredEvent,
    });
  }
  return messageView(h, row, place, commands, news, false, true).attr(
    "hidden",
    hidden ? "until-found" : undefined,
  );
}

function transcriptView(
  h: H,
  drawing: Extract<Drawing, { kind: "transcript" }>,
  commands: ViewCommands,
) {
  return h.div.class("lf-thread-transcript").children(
    drawing.rows.map((row) => {
      if (row.kind === "face") return faceView(h, row, commands, drawing.surface);
      if (row.kind === "summary") return summaryView(h, row, commands);
      return renderMessage(h, row.row, row.place, commands, null, row.place.folded);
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

export const ThreadMessages = Html.component({
  name: "ThreadMessages",
  props: ThreadMessagesProps,
  model: Schema.Struct({}),
  message: ThreadMessagesMessage,
  events: ThreadMessagesEvent,
}).make({
  init: () => ({}),
  update: {
    ClickedEdit: ($, { key }) => $.emit(ThreadMessagesEvent.RequestedEdit({ key })),
    ClickedTodo: ($, { todo }) => $.emit(ThreadMessagesEvent.RequestedTodo({ todo })),
    ClickedReaction: ($, { key, emoji }) =>
      $.emit(ThreadMessagesEvent.PickedReaction({ key, emoji })),
    ClickedFoldToggle: ($, { id, open }) =>
      $.emit(ThreadMessagesEvent.ToggledFold({ id, open })).run(
        LandOnFoldToggle.make({ id }),
      ),
    ClickedNewReply: ($) => $.emit(ThreadMessagesEvent.PressedNewReply()),
    MatchedFold: ($, { id }) => $.emit(ThreadMessagesEvent.MatchedFold({ id })),
    FoldedAway: ($, { key }) => $.emit(ThreadMessagesEvent.Folded({ key })),
  },
  view: (h) => {
    const { drawing, commands } = h.props;
    return drawing.kind === "message"
      ? renderMessage(h, drawing.row, ALONE, commands, drawing.news, false)
      : transcriptView(h, drawing, commands);
  },
});

// ---------------------------------------------------------------------------
// The owners
// ---------------------------------------------------------------------------

// A drawing the owner gives the component, which is new each time it presents one and
// compares as itself: Effect UI compares props that differ by reference with
// `Equal.equals`, which would walk the nodes and drawings its rows hold.
const drawn = <D extends Drawing>(drawing: D) => Equal.byReferenceUnsafe(drawing);

let nextTranscript = 0;

// A draw a drawing of one of its owner's messages asks for, as one taking that
// message's widgets from another does: one for all that ask in this task, unless the
// owner draws meanwhile, which it says by `drawing()` as each draw starts. `ask` gives
// the draw's promise, and `committed` that one while it is pending, else `latest()`.
const drawsSoon = (draw: () => Promise<void>, latest: () => Promise<void>) => {
  let soon: Promise<void> | null = null;
  return {
    ask(): Promise<void> {
      if (soon) return soon;
      const asked: Promise<void> = Promise.resolve().then(() =>
        soon === asked ? draw() : latest(),
      );
      return (soon = asked);
    },
    drawing() {
      soon = null;
    },
    committed: () => soon ?? latest(),
  };
};

// The component's view in `container`, an empty box its owner keeps, standing until
// `close`; `heard` hears its events.
const mountMessages = (
  container: Element,
  heard: (event: ThreadMessagesEventType) => void,
) => mountChrome(ThreadMessages, container, { onEmit: heard });

// What a press on one of a reply's reactions sends: the reaction's opposite state there.
function pickReaction(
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

type DrawnMessage = MessageReading & { handle: MessageHandle };
type RangeReading = MessageRange<DrawnMessage>;
type PendingUnfold = {
  kind: "message" | "face";
  key: string;
  priorSize: number | null;
};
const rowKey = (row: Row) =>
  row.kind === "message" ? `message:${row.row.key}` : `${row.kind}:${row.id}`;

export class Transcript {
  // The transcript's own element, which the thread's view draws (thread-view.js) and
  // gives it as the view first draws (`attach`).
  node: HTMLElement = document.createElement("div");

  #messageCommands;
  #viewCommands: ViewCommands;
  #pressedNewReply;
  #drew;
  // The promise of the draw the transcript last started (`committed`).
  #drawn: Promise<void> = Promise.resolve();
  #model: ThreadViewModel | null = null;
  #awaited: { label: string } | null = null;
  #arrived = false;
  #pendingUnfold: PendingUnfold | null = null;
  #unfold: Animation | null = null;
  #handles: Map<string, MessageHandle> = new Map();
  // The rows the component draws now, by key, and their order, which a message folding
  // away keeps its place in (`#withFolds`).
  #rows: Row[] = [];
  // Each message folding away, by its key: its row as it last drew.
  #folding: Map<string, Extract<Row, { kind: "message" }>> = new Map();
  // The face each step is drawn as, by the step's key.
  #facing: Map<string, string> = new Map();
  // The folds the user, the browser's find or the transcript itself opened, by
  // summary id.
  #expanded: Set<string> = new Set();
  #folded = false;
  #chromeSurface: ChromeSurface | null;
  #id = ++nextTranscript;

  constructor({
    commands,
    messageCommands,
    pressedNewReply,
    drew,
    chromeSurface = null,
  }: {
    /** The reader's commands; `read` observes what the transcript draws. */
    commands: Pick<ThreadCommands, "read">;
    /** What each message acts through. */
    messageCommands: MessageCommands;
    /** New reply pressed (thread-card.js). */
    pressedNewReply: () => void;
    /** What the thread's view draws the transcript from, which it draws again, and
     *  that draw's promise (readings/effect-root.js, `ChromeView`). */
    drew: (props: TranscriptProps) => Promise<void>;
    chromeSurface?: ChromeSurface | null;
  }) {
    this.#messageCommands = messageCommands;
    this.#pressedNewReply = pressedNewReply;
    this.#chromeSurface = chromeSurface;
    // What the messages it draws report to and register with, which a press on a
    // reaction shows the thread's held news through (thread-card.js).
    this.#viewCommands = Equal.byReferenceUnsafe({
      read: commands.read,
      reaction: messageCommands.reaction,
    });
    this.#drew = drew;
  }

  /** The props the thread's view draws the transcript from before it presents any. */
  get props() {
    return this.#props(this.#rows);
  }

  /** Track whether an enclosing Resolved disclosure currently hides this transcript,
   *  updating authored-message claims synchronously without forcing a full repaint. */
  setFolded(folded: boolean) {
    if (this.#folded === folded) return;
    this.#folded = folded;
    const rowByKey = new Map(
      this.#rows.flatMap((row) =>
        row.kind === "message" ? [[row.row.key, row.place]] : [],
      ),
    );
    for (const [key, handle] of this.#handles) {
      const place = rowByKey.get(key);
      handle.setClaimVisible(!folded && !(place?.folded ?? false));
    }
  }

  /** The element the view drew the transcript as. */
  attach(node: HTMLElement) {
    this.node = node;
  }

  #props(rows: readonly Row[]): TranscriptProps {
    return {
      drawing: drawn({
        kind: "transcript" as const,
        rows,
        awaited: this.#awaited,
        surface: this.#model?.surface ?? "",
      }),
      commands: this.#viewCommands,
    };
  }

  /** An event of the transcript, which the thread's view hears from it. */
  heard(event: ThreadMessagesEventType) {
    switch (event._tag) {
      case "RequestedEdit":
        this.#handles.get(event.key)?.openEdit();
        return;
      case "RequestedTodo":
        void this.#messageCommands.showTodo(event.todo);
        return;
      case "PickedReaction":
        pickReaction(this.#messageCommands, this.#handles.get(event.key), event.emoji);
        return;
      case "PressedNewReply":
        this.#pressedNewReply();
        return;
      case "Folded":
        this.#folding.delete(event.key);
        this.#draw();
        return;
      case "ToggledFold":
        if (event.open) this.#expanded.add(event.id);
        else this.#expanded.delete(event.id);
        this.#draw();
        return;
      case "MatchedFold":
        this.#expanded.add(event.id);
        this.#draw();
    }
  }

  // Each message's drawing, in the thread's order: what its rewrites walk.
  get views() {
    return (this.#model?.messages ?? []).flatMap(
      ({ key }) => this.#handles.get(key) ?? [],
    );
  }

  // The node a message stands in.
  messageNode(key: string) {
    return this.#handles.get(key)?.node ?? null;
  }

  // The checkpoint a summary stands in.
  summaryNode(id: string) {
    return this.node.querySelector(`:scope > [data-lf-summary-id="${CSS.escape(id)}"]`);
  }

  #faceNode(key: string) {
    const face = this.#facing.get(key);
    return face
      ? this.node.querySelector(`:scope > [data-lf-face="${CSS.escape(face)}"]`)
      : null;
  }

  // The last node the transcript shows. The messages a closed fold covers stand in the
  // transcript hidden, so the last message alone may show nothing.
  get foot() {
    return (
      [...this.node.children].findLast(
        (node) => !node.matches(".lf-awaited") && showsContents(node),
      ) ?? null
    );
  }

  // Whether held news (held-news.js) would move what the reader sees of the
  // transcript: a message it changes, or the transcript's end it adds to, with growth
  // after it in sight, unless that end is `followed`, as by a reply pinned below it; or
  // a fold that comes or goes over what is in sight, a step's face that goes among
  // them, but for one at the transcript's foot (`footFold`), which changes only that
  // end. A step's face changes its words only where the next step takes its place.
  // Each message and working face owns its lower half-gap as `padding-block-end`
  // (surfaces.css), so in a panel view whose foot touches that padding, `node.bottom`
  // equals the view's bottom while its last content child still stands inside the band.
  // Checking both keeps scroll-anchoring's ceiling at `node.bottom` and the view's
  // floor below the message's words.
  newsMoves(
    {
      news,
      changed,
      folds,
      footFold,
    }: Pick<ThreadChange, "news" | "changed" | "folds" | "footFold">,
    { followed = null }: { followed?: Element | null } = {},
  ) {
    const clips: ClipCache = new Map();
    const afterIsSeen = (node: Element) => {
      if (growthAfterIsSeen(node, clips)) return true;
      const content = [...node.children].findLast(
        (child) => child.getBoundingClientRect().height > 0,
      );
      return Boolean(content && growthAfterIsSeen(content, clips));
    };
    return (
      [
        ...[...changed].flatMap((key) => [this.#faceNode(key), this.messageNode(key)]),
        (news.appended || news.settled || news.working) && this.foot,
      ].some((node) => node && node !== followed && afterIsSeen(node)) ||
      [
        ...(footFold ? [] : folds.messages).map(
          (key) => this.#faceNode(key) ?? this.messageNode(key),
        ),
        ...folds.summaries.map((id) => this.summaryNode(id)),
      ].some((node) => node && growthIsSeen(node, clips))
    );
  }

  // Opens the fold holding a message, as a rewrite of it opens to be seen.
  expandAround(id: string) {
    const folded = this.#model?.summaries.find(({ covers }) => covers.includes(id));
    if (!folded) return;
    this.#expanded.add(folded.id);
    void this.#soon.ask();
  }

  /** Draws `model`, a thread's reading (thread-card.js, `threadReading`), with `awaited`
   * standing after the messages: New reply, with its label (thread-card.js). */
  present(
    model: ThreadViewModel,
    {
      arrived = false,
      unfold = false,
      awaited = null,
    }: {
      arrived?: boolean;
      unfold?: boolean;
      awaited?: { label: string } | null;
    } = {},
  ) {
    this.#awaited = awaited;
    this.#arrived = arrived;
    if (!unfold) this.#pendingUnfold = null;
    this.#retired = false;
    const prior = this.#model;
    const priorSummaries = new Set(prior?.summaries.map(({ id }) => id) ?? []);
    // Only a summary that was not present before can swallow what the user holds or is
    // reading, so only the messages it covers are asked, since reading geometry here
    // forces layout. Being read is being on screen, on whichever surface holds the
    // thread.
    const added = model.summaries.filter(({ id }) => !priorSummaries.has(id));
    if (prior && added.length) {
      const currentLocation = focused(readAtom);
      const clips = new Map();
      // By the key each message keeps as the log acknowledges it, so a message the user
      // sent is the one drawn as it went.
      const keys = new Map(model.messages.map(({ id, key }) => [id, key]));
      const heldOrRead = (id: string) => {
        const key = keys.get(id);
        const node = key === undefined ? null : this.messageNode(key);
        return Boolean(
          node &&
          (renderedUnder(currentLocation, node) ||
            (node.isConnected && seenRect(node, clips))),
        );
      };
      for (const summary of added)
        if (summary.covers.some(heldOrRead)) this.#expanded.add(summary.id);
    }
    this.#model = model;
    const wanted = new Set(model.messages.map((message) => message.key));
    for (const key of this.#folding.keys())
      if (wanted.has(key)) this.#folding.delete(key);
    const drawn = new Map(
      this.#rows.flatMap((row) => (row.kind === "message" ? [[row.row.key, row]] : [])),
    );
    for (const [key, handle] of this.#handles) {
      if (wanted.has(key)) continue;
      const node = this.messageNode(key);
      const last = drawn.get(key);
      if (
        motionPlays() &&
        !this.#folding.has(key) &&
        last &&
        node &&
        showsContents(node)
      )
        this.#folding.set(key, { ...last, place: { ...last.place, leaving: true } });
      handle.retire();
    }
    // A summary that left the thread no longer stands open.
    const present = new Set(model.summaries.map(({ id }) => id));
    for (const id of this.#expanded) if (!present.has(id)) this.#expanded.delete(id);
    this.#draw(unfold);
  }

  // A draw a drawing of one of its messages asks for (`drawsSoon`).
  #soon = drawsSoon(
    () => this.#draw(),
    () => this.#drawn,
  );

  // The rows `#model` gives, drawn, while the transcript stands: a draw a drawing
  // asked for, or a fold finishing, after the thread let go of it draws nothing, which
  // would make its messages drawings again.
  #retired = false;
  #draw(unfold = false): Promise<void> {
    this.#soon.drawing();
    const model = this.#model;
    if (!model || this.#retired) return this.#drawn;
    // A step of the agent's work is drawn only as a face (`faceView`), never as a
    // message a fold holds, so only the conversation's turns get a drawing.
    const messages = model.messages
      .filter((message) => !message.progress)
      .map((message): DrawnMessage => {
        let handle = this.#handles.get(message.key);
        if (!handle) {
          const key = message.key;
          handle = new MessageHandle(this.#messageCommands, {
            redraw: () => this.#soon.ask(),
            committed: () => this.committed(),
          });
          this.#handles.set(key, handle);
        }
        return { ...message, handle };
      });
    const steps = model.messages.filter((message) => message.progress);
    const ranges = summaryRanges(messages, model.summaries);
    // Each step's face, and the working message, stands after the range holding the
    // last message said before its words. The working message speaks through the face
    // of the newest step standing there, else through a face of its own.
    const working = model.working;
    const place = facePlaces(ranges);
    const workingAt = working ? place(working.position) : null;
    const standing = steps.map((step) => ({ step, at: place(step.sequence) }));
    const host = working ? standing.findLast(({ at }) => at === workingAt) : undefined;
    const priorRows = this.#rows;
    const hadFace = priorRows.some((row) => row.kind === "face");
    const facePriorSize =
      unfold && hadFace && motionPlays() && this.node.isConnected
        ? this.node.getBoundingClientRect().height
        : null;
    const rows: Row[] = [];
    const facing = new Map<string, string>();
    const messageRow = (message: DrawnMessage, place: Partial<Place> = {}): Row => {
      const resolvedPlace = { ...ALONE, ...place };
      const chromeSurface =
        this.#chromeSurface ?? (model.surface === "margin" ? "margin" : null);
      return {
        kind: "message",
        row: message.handle.present(message, {
          arrived: this.#arrived,
          visible: !this.#folded && !resolvedPlace.folded,
          chromeSurface,
        }),
        place: resolvedPlace,
      };
    };
    const face = (
      id: string,
      reading: Pick<WorkingMessage, "words" | "live" | "condition"> & {
        who: string | null | undefined;
        timestamp: string | null;
      },
      feedback: WorkingMessage["feedback"] = null,
    ) => {
      rows.push({
        kind: "face",
        id,
        who: reading.who,
        timestamp: reading.timestamp,
        words: reading.words,
        live: reading.live,
        condition: reading.condition,
        feedback,
        arrived: this.#arrived,
        tail: false,
      });
    };
    // The faces standing after the range at `at`, named for it as `place`. A step keeps
    // its face while the next one stands where it stood, so its words change in place;
    // one said after another message is a face of its own.
    const standingAt = Map.groupBy(standing, ({ at }) => at);
    const facesAfter = (at: number, place: string) => {
      const here = standingAt.get(at) ?? [];
      for (const [index, each] of here.entries()) {
        const hosted = each === host ? working : null;
        const id = index ? `${place}:${each.step.id}` : place;
        face(id, hosted ?? stepOf(each.step), hosted?.feedback ?? null);
        facing.set(each.step.key, id);
      }
      if (working && at === workingAt && !host)
        face("working", working, working.feedback);
    };
    // A step in a thread that opened with a mark, a reaction, stands before every turn.
    facesAfter(-1, "start");
    for (const [at, range] of ranges.entries()) {
      if (range.kind === "message") {
        rows.push(messageRow(range.message));
        facesAfter(at, `message:${range.message.key}`);
        continue;
      }
      rows.push(this.#summaryRow(range));
      const anchor = `--lf-fold-${this.#id}-${CSS.escape(range.summary.id)}`;
      const last = range.messages.at(-1);
      for (const message of range.messages)
        rows.push(
          messageRow(message, {
            summary: range.summary.id,
            id: this.#coveredId(message.key),
            foot: message === last ? `${anchor}-foot` : null,
            folded: !this.#expanded.has(range.summary.id),
          }),
        );
      facesAfter(at, `summary:${range.summary.id}`);
    }
    const tail = rows.at(-1);
    if (tail?.kind === "face") tail.tail = true;
    const prevKeys = new Set(priorRows.map(rowKey));
    const added = rows.filter((row) => !prevKeys.has(rowKey(row)));
    if (added.length) {
      this.#unfold?.cancel();
      this.#unfold = null;
      if (unfold && tail && added.length === 1 && added[0] === tail) {
        if (tail.kind === "message" && !tail.place.folded)
          this.#pendingUnfold = {
            kind: "message",
            key: tail.row.key,
            priorSize: facePriorSize,
          };
        else if (tail.kind === "face")
          this.#pendingUnfold = { kind: "face", key: tail.id, priorSize: null };
        else this.#pendingUnfold = null;
      } else {
        this.#pendingUnfold = null;
      }
    }
    this.#facing = facing;
    this.#rows = this.#withFolds(rows);
    const draw = this.#drew(this.#props(this.#rows));
    this.#drawn = draw;
    return draw;
  }

  /** Unfold a single arriving tail turn once layout and answer-fit have read its
   *  settled height (thread-card.js). At most one node unfolds per transcript. */
  unfoldArrival(): void {
    const pending = this.#pendingUnfold;
    this.#pendingUnfold = null;
    if (!pending) return;
    const node =
      pending.kind === "message"
        ? this.messageNode(pending.key)
        : this.node.querySelector<HTMLElement>(
            `:scope > [data-lf-face="${CSS.escape(pending.key)}"]`,
          );
    if (!node || !showsContents(node)) return;
    const played = unfoldBlock(
      node,
      pending.priorSize !== null
        ? { container: this.node, priorSize: pending.priorSize }
        : null,
    );
    if (!played) return;
    this.#unfold = played;
    if (pending.kind === "message") keeps(node, "data-lf-append-tail", "");
    const release = () => {
      if (this.#unfold === played) this.#unfold = null;
      if (pending.kind === "message") keeps(node, "data-lf-append-tail", null);
    };
    played.finished.then(release, release);
  }

  dropUnfold() {
    this.#pendingUnfold = null;
  }

  #coveredId(key: string) {
    return `lf-msg-${this.#id}-${key}`;
  }

  #summaryRow(range: Extract<RangeReading, { kind: "summary" }>): SummaryRow {
    const { summary, messages } = range;
    return {
      kind: "summary",
      id: summary.id,
      subject: counted(messages.length, "message"),
      html: summary.text || summary.label ? summaryWords(summary) : null,
      anchor: `--lf-fold-${this.#id}-${CSS.escape(summary.id)}`,
      covered: messages.map(({ key }) => this.#coveredId(key)),
      items: messages.map(({ id, version }) => ({ message: id, version })),
      expanded: this.#expanded.has(summary.id),
    };
  }

  // Each folding message keeps its row after the last row before it that stays, else
  // first.
  #withFolds(rows: Row[]) {
    if (!this.#folding.size) return rows;
    const staying = new Set(rows.map(rowKey));
    const after = new Map<string | null, Row[]>();
    let anchor: string | null = null;
    for (const row of this.#rows) {
      const folding =
        row.kind === "message" ? this.#folding.get(row.row.key) : undefined;
      if (folding) {
        const rows = after.get(anchor);
        if (rows) rows.push(folding);
        else after.set(anchor, [folding]);
      } else if (staying.has(rowKey(row))) anchor = rowKey(row);
    }
    return [
      ...(after.get(null) ?? []),
      ...rows.flatMap((row) => [row, ...(after.get(rowKey(row)) ?? [])]),
    ];
  }

  commit(model: ThreadViewModel) {
    const wanted = new Set(model.messages.map((message) => message.key));
    for (const [key, handle] of this.#handles)
      if (!wanted.has(key)) {
        handle.retire();
        this.#handles.delete(key);
      }
  }

  /** Resolves once the draw the transcript last started or asked for has committed,
   *  at once where none is pending, so what reads the transcript after it reads what
   *  that draw left. */
  committed() {
    return this.#soon.committed();
  }

  retire() {
    this.#retired = true;
    this.#pendingUnfold = null;
    this.#unfold?.cancel();
    this.#unfold = null;
    this.#folding.clear();
    for (const handle of this.#handles.values()) handle.retire();
  }
}

// The face of a step the work in hand does not speak through: the step, still.
const stepOf = (message: MessageReading) =>
  Object.freeze({
    who: message.by,
    timestamp: message.timestamp,
    words: message.body.plainText.trim().replace(/\.$/, ""),
    live: false,
    condition: null,
  });

/** One message where a package seats it as a part of its own (primary-reader.js), drawn
 * as every surface draws a message, its thread's notice of news at its head's end.
 * The component mounts into `box`, the part's box, whose one child the message is, as
 * the message is first presented. */
export class MessageAlone {
  readonly handle: MessageHandle;

  #box;
  #commands;
  #chromeSurface: ChromeSurface | null;
  #view: ReturnType<typeof mountMessages> | null = null;
  #reading: MessageReading | null = null;
  #news: NewsNotice | null = null;
  // A draw the message asks for (`drawsSoon`).
  #soon = drawsSoon(
    () => this.#draw(),
    () => this.#view?.committed() ?? Promise.resolve(),
  );

  constructor(
    box: HTMLElement,
    commands: MessageCommands,
    { chromeSurface = null }: { chromeSurface?: ChromeSurface | null } = {},
  ) {
    this.#box = box;
    this.#commands = Equal.byReferenceUnsafe({ ...commands });
    this.#chromeSurface = chromeSurface;
    this.handle = new MessageHandle(commands, {
      redraw: () => this.#soon.ask(),
      committed: () => this.#soon.committed(),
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
    this.#soon.drawing();
    const reading = this.#reading;
    if (!reading) return Promise.resolve();
    const props = {
      drawing: drawn({
        kind: "message" as const,
        row: this.handle.present(reading, { chromeSurface: this.#chromeSurface }),
        news: this.#news,
      }),
      commands: this.#commands,
    };
    this.#view ??= mountMessages(this.#box, (event) => {
      if (event._tag === "RequestedEdit") this.handle.openEdit();
      else if (event._tag === "RequestedTodo") void this.#commands.showTodo(event.todo);
      else if (event._tag === "PickedReaction")
        pickReaction(this.#commands, this.handle, event.emoji);
    });
    return this.#view.draw(props);
  }

  retire() {
    this.#reading = null;
    this.handle.retire();
    this.#view?.close();
    this.#view = null;
  }
}
