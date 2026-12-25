/* A thread's messages as every reader draws them: a card on the page, in the margin or
   in the floating panel's view (card.ts), and standalone message parts in a primary
   reader (primary-reader.js). The thread around it draws its head,
   controls and reply box; this owner draws only the messages and transcript.

   - Each turn is one `ThreadMessage` component, which shows whether its version is unread,
     reports its exposure to read tracking (read.js), handles its own rewrite editor
     (message-edit.js), reaction presses and task links, and wears the arrival tint once
     on first mount when arriving in an already-drawn thread or when the user just sent
     it (`pending`). Opening or re-requesting a rewrite sets an `entering` target in the
     component's Model (`RewriteEditorMount` enters and focuses the editor on commit and
     clears it via `EnteredEdit`), so a request on an already-open editor enters it again
     and a newer request replaces an unentered one.
   - Every message and step's face says when it was said (`SaidTime`),
     since each reply says what was true when it was sent ("I'm building it now"):
     how long ago within the hour ("just now", "12m ago") and its time of day after
     that, as the user asked. Rejected: a time of day from the first minute, which
     makes a reply seconds old read like any other ("15:24"); a fixed 24-hour clock,
     which a reader whose own clock reads "3:24 PM" doesn't use (state/clock.js,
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
   - The user's fold choices are the thread's (`foldsAtom`), set by fold presses,
     `beforematch`, and covered rewrites, so a move between surfaces keeps them. An
     explicit summary that arrives over a message
     the user is on or reads stays open until the user closes it (`keptOpen`,
     held-news.js).
   - A message that leaves the thread, as a refused or withdrawn reply does, goes in the
     same frame. */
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
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { counted } from "../../lib/words.js";
import { focusDestination } from "../../dom/focus.js";
import { elementBorderFrame } from "../../dom/element-axes.js";
import { layoutPx } from "../../lib/keeps.js";
import { sizeObserver } from "../../lib/frame-pass.js";
import { worksInside } from "../../dom/widget-elements.js";
import { drawNodes } from "../../readings/authored-tree.js";
import { MessageCopies, codeBlocks } from "../block-controls.js";
import { dressEach } from "../../readings/code-dressing.js";
import { asReadingRegion } from "../../readings/reading-regions.js";
import { DrawingScope } from "../../readings/widget-primitives.js";
import { actionPress } from "../../lib/controls.js";
import { iconSvg } from "../../lib/icon-paths.js";
import { escapeMarkup, renderMarkdown } from "../../lib/markdown.js";
import { pageLinks } from "../page-markdown.js";
import { facePlaces, summaryRanges } from "./summary-ranges.js";
import { scrollThreadIntoView } from "./reply-landing.js";
import { voicedNodes } from "../../base/voice.js";
import { clockWords } from "../../state/clock-words.js";
import { Said, namesMoment } from "../../state/clock.js";
import { PresentCopy } from "../../transport/copy-control.js";
import { callbackRef, contents, Press, strictRef } from "../../lib/effect-helpers.js";
import {
  KeptRewrite,
  OPEN_MESSAGE_EDIT,
  RewriteOwner,
  claimReleasedRewrite,
  closeRewrite,
  discardRewrite,
  enterRewrite,
  keepRewrite,
  openedRewrite,
  openRewrite,
  openWalkedRewrite,
  rejectRewrite,
  releaseRewrite,
  rewriteField,
  saveRewrite,
  sendRewrite,
} from "./message-edit.js";
import { CommentField, SeatedSend } from "../comment-field.js";
import { draftAtom, rewriteContext } from "../drafts.js";
import { SESSION } from "../editor-sessions.js";
import { messageLink } from "./address.js";
import { THREAD } from "./selectors.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { NOT_ANSWERED } from "./workflow.js";
import { newsNoticeView, ShowHeld } from "./held-news.js";
import {
  DELETED,
  arrivalTint,
  authoredMessage,
  drawWords,
  editedWords,
  messageLinks,
} from "./messages.js";
import {
  RevealReactions,
  StepReaction,
  reactionKeys,
  reactionStrip,
  reactionTrigger,
} from "./reaction-strips.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import {
  MessageIn,
  MessageKeys,
  ThreadKeys,
  nameMessage,
  reactsScope,
  threadRows,
  type KeyedMessage,
} from "./thread-keys.js";
import { KeyScopeHere, KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import type { ThreadCommands, ThreadReading, WorkingMessage } from "./thread-card.js";
import type { MessageCommands, MessageReading } from "./messages.js";
import {
  MissingLinks,
  missingReference,
  pageLink,
  withMissingLinks,
} from "./message-links.js";
import { fragmentTarget } from "../../readings/anchor-resolution.js";
import { Errors } from "../../transport/errors.js";

// A summary's words as HTML, led by the name its agent gave the range as their first
// paragraph's run-in head, closed by a stop where the name has none. Words that open
// with no paragraph, as a list does, and a summary with no words, hold the name as a
// paragraph of its own.
function summaryWords({ text, label }: { text: string; label?: string }) {
  const words = text ? renderMarkdown(text, pageLinks) : "";
  if (!label) return words;
  const name = escapeMarkup(label);
  const opening = /^<p(?:\s[^>]*)?>/.exec(words)?.[0];
  if (!opening)
    return `<p><strong class="lf-summary-label">${name}</strong></p>${words}`;
  const stop = /[.!?:…]$/u.test(label) ? "" : ".";
  return `${opening}<strong class="lf-summary-label">${name}${stop}</strong> ${words.slice(opening.length)}`;
}

// ---------------------------------------------------------------------------
// Schemas and row derivation
// ---------------------------------------------------------------------------

// Where a message stands in the transcript: the fold covering it, the id its
// checkpoint names it by, and the foot anchor when it is the fold's last message.
type Place = {
  readonly summary: string | null;
  readonly id: string | null;
  readonly foot: string | null;
};
export const ALONE: Place = Object.freeze({
  summary: null,
  id: null,
  foot: null,
});

type FaceRow = {
  readonly kind: "face";
  readonly id: string;
  readonly step: string | null;
  readonly who: string | null | undefined;
  readonly timestamp: string | null;
  readonly words: string;
  readonly live: boolean;
  readonly condition: WorkingMessage["condition"];
  readonly feedback: WorkingMessage["feedback"];
  tail: boolean;
};

type SummaryRow = {
  readonly kind: "summary";
  readonly id: string;
  readonly summary: ThreadReading["summaries"][number];
  readonly subject: string;
  readonly keys: readonly string[];
  readonly items: readonly { message: string; version: string }[];
};

export type TranscriptRow =
  | {
      readonly kind: "message";
      readonly message: MessageReading;
      readonly summary: string | null;
      readonly lastInSummary: boolean;
    }
  | FaceRow
  | SummaryRow;

export type TranscriptCommands = Omit<MessageCommands, "read"> & {
  read: Pick<ThreadCommands["read"], "observeMessage"> &
    Partial<Pick<ThreadCommands["read"], "observeFeedback" | "observeSummary">>;
};

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;

const MessageReadingSchema = Schema.declare((value): value is MessageReading =>
  isObject(value),
);
const PlaceSchema = Schema.declare((value): value is Place => isObject(value));
export const MessageCommandsSchema = strictRef<MessageCommands>(
  (value): value is MessageCommands => isObject(value),
);
const TranscriptCommandsSchema = strictRef<TranscriptCommands>(
  (value): value is TranscriptCommands => isObject(value),
);
const SummaryListSchema = Schema.declare(
  (value): value is readonly ThreadReading["summaries"][number][] =>
    Array.isArray(value),
);
const MessageListSchema = Schema.declare((value): value is readonly MessageReading[] =>
  Array.isArray(value),
);
const WorkingSchema = Schema.declare((value): value is WorkingMessage =>
  isObject(value),
);
// What read tracking observes (read.js), whose reading each Mount passes as it got it.
type Observe = (body: Element, reading: never) => () => void;
const ObserveSchema = callbackRef<Observe>();
const exposureMount = <R extends object>(
  observe: (body: Element, reading: R) => () => void,
  reading: R,
) => Exposure({ observe: observe as Observe, reading });

// The face of a step the work in hand does not speak through: the step, still.
const stepOf = (message: MessageReading) =>
  Object.freeze({
    who: message.by,
    timestamp: message.timestamp,
    words: message.body.plainText.trim().replace(/\.$/, ""),
    live: false,
    condition: null,
  });

/** Pure transcript row derivation from messages, summaries and working state. */
export function transcriptRows(
  allMessages: readonly MessageReading[],
  summaries: readonly ThreadReading["summaries"][number][],
  working: WorkingMessage | null,
): TranscriptRow[] {
  const steps = allMessages.filter((message) => message.progress);
  const ranges = summaryRanges(allMessages, summaries);
  const place = facePlaces(ranges);
  const workingAt = working ? place(working.position) : null;
  const standing = steps.map((step) => ({ step, at: place(step.sequence) }));
  const host = working ? standing.findLast(({ at }) => at === workingAt) : undefined;
  const rows: TranscriptRow[] = [];
  const face = (
    id: string,
    step: string | null,
    reading: Pick<WorkingMessage, "words" | "live" | "condition"> & {
      who: string | null | undefined;
      timestamp: string | null;
    },
    feedback: WorkingMessage["feedback"] = null,
  ) => {
    rows.push({
      kind: "face",
      id,
      step,
      who: reading.who,
      timestamp: reading.timestamp,
      words: reading.words,
      live: reading.live,
      condition: reading.condition,
      feedback,
      tail: false,
    });
  };
  const standingAt = Map.groupBy(standing, ({ at }) => at);
  const facesAfter = (at: number, slot: string) => {
    const here = standingAt.get(at) ?? [];
    for (const [index, each] of here.entries()) {
      const hosted = each === host ? working : null;
      const id = index ? `${slot}:${each.step.id}` : slot;
      face(id, each.step.key, hosted ?? stepOf(each.step), hosted?.feedback ?? null);
    }
    if (working && at === workingAt && !host)
      face("working", null, working, working.feedback);
  };
  // A step in a thread that opened with a mark, a reaction, stands before every turn.
  facesAfter(-1, "start");
  for (const [at, range] of ranges.entries()) {
    if (range.kind === "message") {
      rows.push({
        kind: "message",
        message: range.message,
        summary: null,
        lastInSummary: false,
      });
      facesAfter(at, `message:${range.message.key}`);
      continue;
    }
    const { summary, messages: covered } = range;
    rows.push({
      kind: "summary",
      id: summary.id,
      summary,
      subject: counted(covered.length, "message"),
      keys: covered.map(({ key }) => key),
      items: covered.map(({ id, version }) => ({ message: id, version })),
    });
    const last = covered.at(-1);
    for (const message of covered)
      rows.push({
        kind: "message",
        message,
        summary: summary.id,
        lastInSummary: message === last,
      });
    facesAfter(at, `summary:${summary.id}`);
  }
  const tail = rows.at(-1);
  if (tail?.kind === "face") tail.tail = true;
  return rows;
}

export const transcriptRowKey = (row: TranscriptRow) =>
  row.kind === "message" ? `message:${row.message.key}` : `${row.kind}:${row.id}`;

// ---------------------------------------------------------------------------
// Shared view helpers and Mounts
// ---------------------------------------------------------------------------

// When a message or a step's face was said, at `ts` (state/clock.js, `Said`): its
// day, then its time, whose tooltip is its clock time (state/clock-words.js). Each reads the words
// of its own moment, so a tick redraws the time of each message whose words it changes,
// and nothing else of its thread.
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
    return clockWords(h, {
      datetime: h.props.ts,
      words: [...(day ? [h.span.children(day), " "] : []), h.span.children(time)],
    });
  },
});

const saidTime = <Msg>(h: Html.H<Msg>, ts: string | null | undefined, key: string) =>
  namesMoment(ts) ? SaidTime(h, { key: `said:${key}`, props: { ts } }) : null;

// Words separated as a template's lines were, so a reading of a head's text keeps its
// words apart.
const spaced = <T>(parts: readonly (T | null)[]) =>
  parts
    .filter((part): part is T => part !== null)
    .flatMap((part, at) => (at ? [" ", part] : [part]));

// Plain Markdown message words reconciled in place so edits preserve scroll anchoring,
// their code and formulas dressed as each edit is drawn (`dressEach`).
const MarkdownWords = Mount.make(
  "ThreadMessages.markdown",
  {
    args: {
      markup: Schema.String,
      // The links among them to places the shown revision lacks (message-links.js).
      missing: Schema.Array(Schema.String),
    },
  },
  (text: HTMLElement, _args, changes) =>
    dressEach(text, changes, ({ markup, missing }) => drawWords(text, markup, missing)),
);

// A step's face keeps the room of the tallest step it has shown at its width, so a
// shorter one that takes its place leaves the reply box under it where it stands. The
// steps after one message draw in one face, which goes with the answer.
function holdStepRoom(face: HTMLElement) {
  const words = face.querySelector<HTMLElement>(".lf-thread-working-words")!;
  let width = 0;
  let tallest = 0;
  const sizes = sizeObserver(() => {
    if (face.offsetWidth !== width) tallest = 0;
    width = face.offsetWidth;
    tallest = Math.max(tallest, elementBorderFrame(words).height);
    face.style.setProperty("--lf-step-room", layoutPx(tallest));
  });
  sizes.observe(face);
  return () => sizes.disconnect();
}

// A step's sheen stops while its face is scrolled out of view (surfaces.css), since
// Chromium would restyle and repaint the page at every refresh for it.
function restOutOfView(face: HTMLElement) {
  const seen = new IntersectionObserver((entries) => {
    if (entries.at(-1)!.isIntersecting) face.style.removeProperty("--lf-motion-sheen");
    else face.style.setProperty("--lf-motion-sheen", "0s");
  });
  seen.observe(face);
  return () => seen.disconnect();
}

// A step's face wears the arrival tint as it first draws, where it arrives in a thread
// already drawn, holds its room (`holdStepRoom`), and rests out of view.
const FaceArrival = Mount.make(
  "ThreadMessages.face",
  { args: { tint: Schema.Boolean } },
  (face: HTMLElement, { tint }: { tint: boolean }) =>
    Effect.acquireRelease(
      Effect.sync(() => ({
        played: tint ? arrivalTint(face) : null,
        letGo: holdStepRoom(face),
        unwatch: restOutOfView(face),
      })),
      ({ played, letGo, unwatch }) =>
        Effect.sync(() => {
          played?.cancel();
          letGo();
          unwatch();
        }),
    ).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
);

// What read tracking reads of a message's body, a face's words, or a fold seen whole
// (read.js).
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

// ---------------------------------------------------------------------------
// ThreadMessage component
// ---------------------------------------------------------------------------

const ThreadMessagePropsSchema = Schema.Struct({
  message: MessageReadingSchema,
  place: PlaceSchema,
  folded: Schema.Boolean,
  arrived: Schema.Boolean,
  // The notice of what a standalone part's reader holds of its thread, which the first
  // message part draws in its head (primary-reader.ts).
  news: Schema.NullOr(Schema.Struct({ text: Schema.String, label: Schema.String })),
  // The message's copy keys: the scope the drawing's messages report under, the thread
  // they act in, the drawing whose place the user may stand at, and whether it is the
  // drawing's latest message (thread-keys.ts, `MessageKeys`).
  copying: Schema.NullOr(
    Schema.Struct({
      scope: Schema.String,
      of: Schema.String,
      at: Schema.String,
      latest: Schema.Boolean,
    }),
  ),
  // A standalone part's key scopes, which its node names, the thread its keys act in,
  // and whether Enter there lands in a reply the reader draws (primary-reader.ts).
  keys: Schema.NullOr(
    Schema.Struct({
      thread: Schema.String,
      messages: Schema.String,
      of: Schema.String,
      replies: Schema.Boolean,
    }),
  ),
  commands: MessageCommandsSchema,
  delegatedFocus: Schema.optional(Schema.Boolean),
  // Whether the surface is giving the thread up, so a rewrite goes on in another view.
  leaving: Schema.optional(Schema.Boolean),
});
export type ThreadMessageProps = (typeof ThreadMessagePropsSchema)["Type"];

const EnteringEditSchema = Schema.Struct({ walked: Schema.Boolean });

const RewriteAct = Schema.Literals([
  "edit",
  "send",
  "send-away",
  "keep",
  "discard",
  "previous",
]);
const ThreadMessageMessage = UiSchema.TaggedEnum({
  RequestedEdit: { walked: Schema.Boolean },
  EnteredEdit: {},
  AbortedEdit: {},
  ClaimedCoveredRewrite: { summary: Schema.String },
  ClosedEdit: { discard: Schema.Boolean, fallbackLand: Schema.Boolean },
  // The rewrite's box asked for an act of the rewrite's: its words changed (`edit`), a
  // send of them (`send-away` where the user has gone elsewhere since they asked for
  // it), Escape keeping it, Discard, or ↑ to the message before (message-edit.js).
  Rewrote: { act: RewriteAct, value: Schema.String },
  ClickedTask: { task: Schema.String },
  ClickedReaction: { emoji: Schema.String },
  // The kit asking to open or close the reply's reactions, or their trigger leaving
  // view.
  AskedReactions: { open: Schema.Boolean },
  // `e`, which opens the reply's reactions from anywhere in its drawing.
  PressedReact: {},
  // A key of the open reactions (reaction-strips.ts, `reactionKeys`).
  PressedReactionKey: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
  MatchedFold: { id: Schema.String },
  // A standalone part's keys: a thread command, or a message's copy.
  PressedKey: { command: Schema.String },
  // A press on a standalone part's notice.
  ClickedNews: {},
  // A press on a link to a place the shown revision lacks (message-links.js).
  PressedMissingLink: { href: Schema.String },
});
type MessageMsg = (typeof ThreadMessageMessage)["Type"];
type MessageH = Html.H<MessageMsg>;

const ThreadMessageEvent = UiSchema.TaggedEnum({
  MatchedFold: { id: Schema.String },
  OpenedCoveredRewrite: { summary: Schema.String },
  // Enter on a standalone part, for the reply its reader draws.
  RequestedReply: {},
});

const MessageRef = Html.ref("ThreadMessage.node", "div");
const EditButtonRef = Html.ref("ThreadMessage.edit", "button");
const EditActionsRef = Html.ref("ThreadMessage.editActions", "span");
// The message's Copy as Markdown and Copy link, which its keys press (`Press`).
const CopyRef = Html.ref("ThreadMessage.copy", "button");
const LinkRef = Html.ref("ThreadMessage.link", "button");

let nextSurface = 0;

/** Opens message `id` for rewriting in `surface` (putting aside any unchanged rewrite
 *  in the same thread); `RewriteEditorMount` focuses the editor once it commits. */
export const OpenRewrite = Command.make(
  "ThreadMessage.OpenRewrite",
  {
    args: {
      id: Schema.String,
      surface: Schema.String,
      thread: Schema.String,
      opening: callbackRef<() => void>(),
    },
  },
  ({ id, surface, thread, opening }) =>
    Effect.sync(() => {
      opening();
      openRewrite(id, surface, thread);
      return Component.noop;
    }),
);

const RejectRewrite = Command.make(
  "ThreadMessage.RejectRewrite",
  { args: { id: Schema.String, surface: Schema.String } },
  ({ id, surface }) =>
    Effect.sync(() => {
      rejectRewrite(id, surface);
      return Component.noop;
    }),
);

/** Closes message `id`'s rewrite editor and returns focus to its Edit button once the
 *  closing flush commits (or falls back to `land` on Discard or unchanged Escape). */
export const CloseAndLandRewrite = Command.make(
  "ThreadMessage.CloseAndLandRewrite",
  {
    args: {
      id: Schema.String,
      discard: Schema.Boolean,
      fallbackLand: Schema.Boolean,
      land: callbackRef<(message: Element) => unknown>(),
    },
  },
  ({ id, discard, fallbackLand, land }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      closeRewrite(id, { discard });
      const edit = Option.getOrNull(yield* refs.lookup(EditButtonRef));
      if (edit) {
        focusDestination(edit, "return");
        return Component.noop;
      }
      if (fallbackLand) {
        const node = Option.getOrNull(yield* refs.lookup(MessageRef));
        if (node) land(node);
      }
      return Component.noop;
    }),
);

const ShowTask = Command.make(
  "ThreadMessage.ShowTask",
  {
    args: {
      task: Schema.String,
      showTask: callbackRef<MessageCommands["showTask"]>(),
    },
  },
  ({ task, showTask }) =>
    Effect.sync(() => {
      void showTask(task);
      return Component.noop;
    }),
);

// Puts a reaction on or takes it back, then shows what the thread holds back
// (thread-card.ts), as acting in the thread does.
const PickReaction = Command.make(
  "ThreadMessage.PickReaction",
  {
    args: {
      thread: Schema.String,
      message: Schema.String,
      emoji: Schema.String,
      active: Schema.Boolean,
      setReaction: callbackRef<MessageCommands["reaction"]["actions"]["setReaction"]>(),
      pressed: Schema.NullOr(callbackRef<(thread: string) => void>()),
    },
  },
  ({ thread, message, emoji, active, setReaction, pressed }) =>
    Effect.sync(() => {
      void setReaction(thread, message, emoji, active);
      pressed?.(thread);
      return Component.noop;
    }),
);

// The press of `emoji` on the reply: the reaction put on, or taken back where the user's
// stands, or null where the reply offers no such reaction.
const reactionPick = ({ message, commands }: ThreadMessageProps, emoji: string) => {
  const choice = message.reactions?.choices.find((each) => each.emoji === emoji);
  return message.reactions && choice
    ? PickReaction.make({
        thread: message.reactions.thread,
        message: message.reactions.message,
        emoji,
        active: !choice.inForce,
        setReaction: commands.reaction.actions.setReaction,
        pressed: commands.reaction.pressed ?? null,
      })
    : null;
};

// The id of the reactions list a drawing of a message names (reaction-strips.ts).
const paletteOf = (surface: string) => `lf-reactions-${surface}`;

// A message's own element while it stands: a press on a link to a place the shown
// revision lacks is refused and says why, which its title says only to a resting
// pointer; double-clicking the user's own words or dispatching `OPEN_MESSAGE_EDIT`
// opens a rewrite; `beforematch` opens a closed fold;
// first mount tints an arriving turn; mount and updates claim a released open rewrite
// (such as when a margin card holding changed words closes); unmounting, or the surface
// starting to leave, releases ownership for another mounted view or the next view.
const MessageNode = Mount.makeStream(
  "ThreadMessage.node",
  {
    args: {
      id: Schema.String,
      // The scope its drawing's messages report under, for its keys.
      scope: Schema.String,
      surface: Schema.String,
      editable: Schema.Boolean,
      released: Schema.Boolean,
      entering: Schema.Boolean,
      summary: Schema.NullOr(Schema.String),
      tint: Schema.Boolean,
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.callback<MessageMsg>((queue) =>
      Effect.gen(function* () {
        let { id, surface, editable, summary } = args;
        let tint: ReturnType<typeof arrivalTint> = null;
        // The message the user is in, for its keys (thread-keys.ts, `nameMessage`).
        let unnamed = nameMessage(node, id, args.scope);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            if (args.tint) tint = arrivalTint(node);
            const listening = new AbortController();
            const { signal } = listening;
            node.addEventListener(
              "click",
              (event) => {
                const link =
                  event.target instanceof Element
                    ? event.target.closest("a[href]")
                    : null;
                const href = link?.getAttribute("href");
                if (!pageLink(href) || fragmentTarget(href)) return;
                event.preventDefault();
                Queue.offerUnsafe(
                  queue,
                  ThreadMessageMessage.PressedMissingLink({ href }),
                );
              },
              { signal },
            );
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
                Queue.offerUnsafe(
                  queue,
                  ThreadMessageMessage.RequestedEdit({ walked: false }),
                );
              },
              { signal },
            );
            node.addEventListener(
              OPEN_MESSAGE_EDIT,
              (event) => {
                if (!editable) return;
                event.preventDefault();
                const detail = event instanceof CustomEvent ? event.detail : null;
                Queue.offerUnsafe(
                  queue,
                  ThreadMessageMessage.RequestedEdit({
                    walked: Boolean(detail?.walked),
                  }),
                );
              },
              { signal },
            );
            node.addEventListener(
              "beforematch",
              () => {
                if (summary)
                  Queue.offerUnsafe(
                    queue,
                    ThreadMessageMessage.MatchedFold({ id: summary }),
                  );
              },
              { signal },
            );
            return () => {
              listening.abort();
              tint?.cancel();
              unnamed();
              releaseRewrite(id, surface);
            };
          }),
          (release) => Effect.sync(release),
        );
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (next.id !== id) {
              releaseRewrite(id, surface);
              unnamed();
              unnamed = nameMessage(node, next.id, next.scope);
            }
            ({ id, surface, editable, summary } = next);
            if (!editable) releaseRewrite(id, surface);
            if (
              next.editable &&
              next.released &&
              claimReleasedRewrite(id, surface) &&
              summary
            )
              Queue.offerUnsafe(
                queue,
                ThreadMessageMessage.ClaimedCoveredRewrite({ summary }),
              );
            if (next.entering && !next.editable)
              Queue.offerUnsafe(queue, ThreadMessageMessage.AbortedEdit());
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

// The rewrite's editor in `.lf-msg-editor`, which the view draws (`rewriteBox`): as it
// opens on words kept from an earlier opening it says what the message says now where
// that changed (message-edit.js, `openedRewrite`), and it takes the user whenever an
// opening or a request enters it. An opening enters it as the draw that shows it
// commits: ↑ from one rewrite to the one before closes the first and opens the second
// in one change (message-edit.js, `openRewrite`), so the user goes from one editor to
// the other with no draw between that finds them nowhere, which the surface drawing the
// thread would answer by standing them on it.
const RewriteEditorMount = Mount.makeStream(
  "ThreadMessage.rewriteEditor",
  {
    args: {
      id: Schema.String,
      said: Schema.String,
      base: Schema.String,
      entering: Schema.NullOr(EnteringEditSchema),
      commands: MessageCommandsSchema,
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.callback<MessageMsg>((queue) =>
      Effect.gen(function* () {
        let settling = () => {};
        yield* Effect.addFinalizer(() => Effect.sync(() => settling()));
        openedRewrite(args.id, args.said, args.base);
        // The message the editor stands in, which entering it brings into view.
        const message = node.closest(".lf-msg");
        const enter = ({ entering, commands }: typeof args) => {
          if (!entering || !message) return;
          settling();
          settling = enterRewrite(args.id, node, (caretLine) =>
            commands.edit.reveal(message, caretLine),
          );
          Queue.offerUnsafe(queue, ThreadMessageMessage.EnteredEdit());
        };
        enter(args);
        // The first args come first (Mount.ts, `changes`), and were entered above.
        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.sync(() => enter(next)),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

// An act of the rewrite (`Rewrote`, message-edit.js): what closes it through the view's
// own close (`ClosedEdit`) comes back as that message.
const Rewriting = Command.make(
  "ThreadMessage.rewriting",
  {
    args: {
      act: RewriteAct,
      value: Schema.String,
      id: Schema.String,
      thread: Schema.String,
      said: Schema.String,
      base: Schema.String,
      walked: Schema.Boolean,
      commands: MessageCommandsSchema,
    },
  },
  ({ act, value, id, thread, said, base, walked, commands }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const node = Option.getOrNull(yield* refs.lookup(MessageRef));
      let closing: { discard: boolean; fallbackLand: boolean } | null = null;
      const ending = {
        id,
        said,
        walked,
        land: () => node && commands.edit.land(node),
        saved: () => node && act !== "send-away" && commands.edit.saved(node),
        closed: (options: { discard: boolean; fallbackLand: boolean }) => {
          closing = options;
        },
      };
      const send = (raw: string) =>
        void sendRewrite(ending, raw, base, (text, options) =>
          commands.reply.actions.edit(thread, id, text, options),
        );
      if (act === "edit") saveRewrite(id, value, said, base);
      else if (act === "send" || act === "send-away") send(value);
      else if (act === "keep") keepRewrite(ending);
      else if (act === "discard") discardRewrite(ending);
      else openWalkedRewrite(commands.edit.previous(id));
      const closed: { discard: boolean; fallbackLand: boolean } | null = closing;
      return closed ? ThreadMessageMessage.ClosedEdit(closed) : Component.noop;
    }),
);

function leavesView(h: MessageH, { leaves, opens }: MessageReading) {
  if (!leaves) return null;
  const { word, task } = leaves;
  if (!task)
    return h.span.key("leaves").class("lf-msg-leaves").children(voicedNodes(h, word));
  return actionPress(
    h,
    "inline",
    "lf-msg-leaves",
    undefined,
    { key: "leaves", name: opens },
    (press) =>
      press
        .attr("data-lf-hint", "")
        .attr("data-lf-link", "")
        .attr("aria-label", `${word.text}, ${opens}`)
        .on("click", ThreadMessageMessage.ClickedTask({ task }))
        .children(voicedNodes(h, word)),
  );
}

// The rewrite's Discard and Save, among the message's head controls where its Edit
// stood (message-edit.js), and the Escape that closes it from its box and these alike,
// keeping an edit, in a scope of the editor's own, which its box and its controls name.
// Save is the box's own send, seated here, which a press asks of as its send key would.
function rewriteControls(
  h: MessageH,
  message: MessageReading,
  words: string,
  editScope: string,
) {
  const field = rewriteField(message.id, message.body.text, message.base, words, false);
  return [
    KeyScopeHere(h, {
      key: "keys:edit",
      props: {
        scope: {
          scope: editScope,
          title: "Editing a message",
          stands: "around",
          rows: field.rows,
        },
      },
      onEmit: {
        Pressed: () => ThreadMessageMessage.Rewrote({ act: "keep", value: "" }),
      },
    }),
    actionPress(
      h,
      "symbol",
      "lf-msg-control lf-msg-edit-cancel",
      undefined,
      { key: "discard", action: "discard" },
      (press) =>
        press
          .attr("type", "button")
          .on("mousedown", () => undefined, { preventDefault: "always" })
          .on("click", ThreadMessageMessage.Rewrote({ act: "discard", value: "" })),
    ),
    SeatedSend(h, {
      key: "save",
      props: field,
      onEmit: (event) =>
        event._tag === "RequestedSend"
          ? ThreadMessageMessage.Rewrote({ act: "send", value: event.raw })
          : undefined,
    }),
  ];
}

function controlsView(
  h: MessageH,
  message: MessageReading,
  editing: boolean,
  { palette, reacting }: { palette: string; reacting: boolean },
  editScope: string,
  words: string,
) {
  const { markdown } = message;
  if (editing)
    return h.span
      .key("editing")
      .class("lf-msg-controls")
      .children(
        h.span
          .ref(EditActionsRef)
          .class("lf-msg-edit-actions")
          .attr(SESSION, rewriteContext(message.id))
          .attr(KEY_SCOPE, editScope)
          .attr("data-lf-offer", "")
          .children(rewriteControls(h, message, words, editScope)),
      );
  return h.span
    .key("controls")
    .class("lf-msg-controls")
    .children(
      message.editable
        ? actionPress(
            h,
            "symbol",
            "lf-msg-control lf-msg-edit",
            "Edit message",
            {
              action: "edit",
              key: "edit",
            },
            (press) =>
              press
                .ref(EditButtonRef)
                .attr("tabindex", "-1")
                .on("click", ThreadMessageMessage.RequestedEdit({ walked: false })),
          )
        : null,
      message.reactions ? reactionTrigger(h, palette, reacting) : null,
      message.linkable
        ? actionPress(
            h,
            "symbol",
            "lf-msg-control lf-msg-link",
            "Copy link to message",
            {
              action: "copy-link",
              key: "link",
            },
            (press) =>
              press
                .ref(LinkRef)
                .attr("tabindex", "-1")
                .onMount(
                  PresentCopy({
                    action: "copy-link",
                    success: "Link copied",
                    error: "Unable to copy link",
                    beforeCopy: () => messageLink(message.id),
                  }),
                ),
          )
        : null,
      markdown
        ? actionPress(
            h,
            "symbol",
            "lf-msg-control lf-msg-copy",
            "Copy as Markdown",
            {
              action: "copy",
              key: "copy",
            },
            (press) =>
              press
                .ref(CopyRef)
                .attr("tabindex", "-1")
                .onMount(
                  PresentCopy({
                    value: markdown,
                    success: "Message copied as Markdown",
                    error: "Message not copied · select its words to copy",
                  }),
                ),
          )
        : null,
    );
}

// The scope an open rewrite's box and controls name, where its Escape works
// (message-edit.ts, `rewriteField`).
const editScope = (surface: string) => `${surface}.edit`;

/** A message as its keys read it (thread-keys.ts). */
const keyed = ({ id, markdown, linkable }: MessageReading): KeyedMessage => ({
  id,
  copies: Boolean(markdown),
  links: linkable,
});

// The message's Copy as Markdown and Copy link keys, drawn while they may act on it: the
// user is in it, or it is the drawing's latest or opening message, which they act on
// while the user is in none of the drawing's messages.
const copyKeys = (
  h: MessageH,
  copying: ThreadMessageProps["copying"],
  message: MessageReading,
  here: boolean,
) =>
  copying && (here || copying.latest || message.id === copying.of)
    ? MessageKeys(h, {
        key: "message-keys",
        props: { ...copying, message: keyed(message) },
        onEmit: {
          Pressed: ({ command }) => ThreadMessageMessage.PressedKey({ command }),
        },
      })
    : null;

// The reply's reactions' keys: `e`, which opens them from anywhere in the drawing
// where the reply is the agent's latest (thread-keys.ts, `reactsScope`), and, while they
// stand open, theirs (reaction-strips.ts, `reactionKeys`).
const reactKeys = (
  h: MessageH,
  { reactions }: MessageReading,
  copying: ThreadMessageProps["copying"],
  { palette, reacting }: { palette: string; reacting: boolean },
) =>
  contents(h, [
    reactions?.latest && copying
      ? KeyScopeHere(h, {
          key: "reacts",
          props: {
            scope: {
              scope: reactsScope(copying.scope),
              of: copying.of,
              title: "In a thread",
              stands: "around",
              rows: [
                {
                  command: "reaction.open",
                  keys: ["e"],
                  title: "reactions",
                  does: "runs",
                },
              ],
            },
          },
          onEmit: { Pressed: () => ThreadMessageMessage.PressedReact() },
        })
      : null,
    reactions && reacting
      ? KeyScopeRows(h, {
          key: "reacting",
          props: { scope: reactionKeys(palette, reactions.choices.length) },
          onEmit: {
            Pressed: ({ command, binding }) =>
              ThreadMessageMessage.PressedReactionKey({ command, binding }),
          },
        })
      : null,
  ]);

// A standalone part's keys: Enter to its thread's reply where its reader draws one, and
// its held news.
const partKeys = (
  h: MessageH,
  keys: NonNullable<ThreadMessageProps["keys"]>,
  news: boolean,
) =>
  ThreadKeys(h, {
    key: "keys",
    props: {
      scope: keys.thread,
      of: keys.of,
      at: keys.thread,
      rows: threadRows({
        reply: keys.replies ? "runs" : null,
        resolution: null,
        move: null,
        news,
      }),
    },
    onEmit: {
      Pressed: ({ command }) => ThreadMessageMessage.PressedKey({ command }),
    },
  });

function wordsView(h: MessageH, message: MessageReading, missing: readonly string[]) {
  const { body, edited } = message;
  if (body.kind === "deleted")
    return [
      h.div
        .key("deleted")
        .class("lf-msg-text lf-msg-deleted")
        .attr("title", edited ? editedWords(edited) : undefined)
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
    return [
      h.div
        .key("suggestion")
        .class("lf-msg-text")
        .attr("dir", "auto")
        .children(body.text),
    ];
  return [
    h.div
      .key("words")
      .class("lf-msg-text")
      .attr("dir", "auto")
      .onMount(MarkdownWords({ markup: body.html, missing })),
    body.codeBlocks.length
      ? MessageCopies(h, { key: "copies", props: { ids: body.codeBlocks } })
      : null,
    body.mediaHtml
      ? h.div.key("media").class("lf-msg-media").prop("innerHTML", body.mediaHtml)
      : null,
  ];
}

const RewriteDrafts = UiAtom.family(draftAtom, { name: "ThreadMessage.rewrite" });
const editSelectKey = (
  _model: { surface: string; entering: { walked: boolean } | null },
  props: ThreadMessageProps,
) => (props.message.editable ? props.message.id : "");

// A press on a link to a place the shown revision lacks says why, as an error, which
// its title says only to a resting pointer (message-links.js).
class RefuseLink extends Command.Service<RefuseLink>()("ThreadMessage.refuseLink", {
  args: { href: Schema.String },
}) {}
const refuseLinkLayer = RefuseLink.toLayer(
  Effect.gen(function* () {
    const errors = yield* Errors;
    return ({ href }) =>
      Effect.sync(() => void errors.raiseError(missingReference(href)));
  }),
);

const ThreadMessageNoDeps = Html.component({
  name: "ThreadMessage",
  props: ThreadMessagePropsSchema,
  model: Schema.Struct({
    surface: Schema.String,
    entering: Schema.NullOr(EnteringEditSchema),
    // Whether ↑ opened the open rewrite, a rung below the thread's reply box.
    walked: Schema.Boolean,
    // Whether the reply's reactions stand open over the thread (reaction-strips.ts).
    reacting: Schema.Boolean,
  }),
  message: ThreadMessageMessage,
  events: ThreadMessageEvent,
  reads: {
    rewrite: { provider: RewriteOwner, select: editSelectKey },
    kept: { provider: KeptRewrite, select: editSelectKey },
    rewriteDraft: {
      provider: RewriteDrafts,
      select: (_model, { message }) =>
        message.editable ? rewriteContext(message.id) : "",
    },
    // Whether the user is in this message, where its copy keys act on it.
    here: { provider: MessageIn, select: (_model, { message }) => message.id },
    // Which of its links name places the shown revision lacks (message-links.js).
    missing: {
      provider: MissingLinks,
      select: (_model, { message }) => messageLinks(message),
    },
  },
}).make({
  init: () => ({
    surface: `lf-msg-s-${++nextSurface}`,
    entering: null,
    walked: false,
    reacting: false,
  }),
  update: {
    PressedKey: ($, { command }) => {
      // A copy key presses the message's own control, as a pointer would.
      if (command === "message.copy") return $.run(Press.make({ ref: CopyRef }));
      if (command === "message.link") return $.run(Press.make({ ref: LinkRef }));
      if (command === "thread.primary")
        return $.emit(ThreadMessageEvent.RequestedReply());
      const { news, keys } = $.props;
      return command === "thread.news" && news && keys
        ? $.run(ShowHeld.make({ thread: keys.of }))
        : $.model;
    },
    ClickedNews: ($) => {
      const { news, keys } = $.props;
      return news && keys ? $.run(ShowHeld.make({ thread: keys.of })) : $.model;
    },
    RequestedEdit: ($, { walked }) => {
      const { message, place, commands } = $.props;
      if (!message.editable)
        return $.run(RejectRewrite.make({ id: message.id, surface: $.model.surface }));
      const opened = $.evolve({
        entering: () => ({ walked }),
        walked: () => walked,
      }).run(
        OpenRewrite.make({
          id: message.id,
          surface: $.model.surface,
          thread: message.thread,
          opening: commands.edit.opening,
        }),
      );
      return place.summary
        ? opened.emit(
            ThreadMessageEvent.OpenedCoveredRewrite({ summary: place.summary }),
          )
        : opened;
    },
    EnteredEdit: ($) => $.evolve({ entering: () => null }),
    AbortedEdit: ($) =>
      $.evolve({ entering: () => null }).run(
        RejectRewrite.make({ id: $.props.message.id, surface: $.model.surface }),
      ),
    ClaimedCoveredRewrite: ($, { summary }) =>
      $.emit(ThreadMessageEvent.OpenedCoveredRewrite({ summary })),
    ClosedEdit: ($, { discard, fallbackLand }) =>
      $.evolve({ entering: () => null }).run(
        CloseAndLandRewrite.make({
          id: $.props.message.id,
          discard,
          fallbackLand,
          land: $.props.commands.edit.land,
        }),
      ),
    Rewrote: ($, { act, value }) => {
      const { message, commands } = $.props;
      return $.run(
        Rewriting.make({
          act,
          value,
          id: message.id,
          thread: message.thread,
          said: message.body.text,
          base: message.base,
          walked: $.model.walked,
          commands,
        }),
      );
    },
    ClickedTask: ($, { task }) =>
      $.run(ShowTask.make({ task, showTask: $.props.commands.showTask })),
    PressedMissingLink: ($, { href }) => $.run(RefuseLink.make({ href })),
    // A press closes the list it stood in.
    ClickedReaction: ($, { emoji }) => {
      const pick = reactionPick($.props, emoji);
      return pick ? $.evolve({ reacting: false }).run(pick) : $.model;
    },
    AskedReactions: ($, { open }) =>
      $.props.message.reactions || !open ? $.evolve({ reacting: open }) : $.model,
    PressedReact: ($) =>
      $.props.message.reactions
        ? $.evolve({ reacting: true }).run(
            RevealReactions.make({ palette: paletteOf($.model.surface) }),
          )
        : $.model,
    // A digit presses its reaction as a pointer would, and an arrow steps on.
    PressedReactionKey: ($, { command, binding }) => {
      const choices = $.props.message.reactions?.choices ?? [];
      if (command === "reaction.cancel") return $.evolve({ reacting: false });
      if (command === "reaction.move" && binding)
        return $.run(
          StepReaction.make({ palette: paletteOf($.model.surface), binding }),
        );
      const chosen = command === "reaction.choose" && choices[Number(binding) - 1];
      const pick = chosen && reactionPick($.props, chosen.emoji);
      return pick ? $.evolve({ reacting: false }).run(pick) : $.model;
    },
    MatchedFold: ($, { id }) => $.emit(ThreadMessageEvent.MatchedFold({ id })),
  },
  view: (h, model) => {
    const { message, place, folded, arrived, news, commands, keys, copying } = h.props;
    const { owner, left } = h.reads.rewrite ?? {};
    const editing = message.editable && model.surface === (owner ?? left);
    // The rewrite's words: its draft's, emptied ones too, else the message's own.
    const drafted = h.reads.rewriteDraft;
    const rewriteWords = drafted && !drafted.sending ? drafted.text : message.body.text;
    const released = owner === null;
    const kept = message.editable && h.reads.kept;
    const authoredNodes =
      !editing && message.body.authored
        ? withMissingLinks(authoredMessage(message).sourceNodes, h.reads.missing)
        : null;
    const palette = paletteOf(model.surface);
    const meta = h.span.class("lf-msg-meta").children(
      saidTime(h, message.timestamp, message.key),
      spaced([
        message.workflowWord
          ? h.span
              .key("receipt")
              .class("lf-msg-sending")
              .attr("title", message.workflowTitle || undefined)
              .children(voicedNodes(h, message.workflowWord))
          : null,
        leavesView(h, message),
        message.failure
          ? h.span
              .key("failure")
              .class("lf-msg-failure")
              .children(voicedNodes(h, NOT_ANSWERED))
          : null,
        message.body.kind === "suggestion"
          ? h.span.key("suggestion").class("lf-suggest-label").children("Suggestion")
          : null,
        message.edited && message.body.kind !== "deleted"
          ? h.span
              .key("edited")
              .class("lf-edited")
              .attr("title", editedWords(message.edited))
              .children("edited")
          : null,
        kept ? h.span.key("kept").class("lf-msg-kept").children("unsaved edit") : null,
      ]),
      message.unread
        ? h.span
            .key("new")
            .class("lf-msg-new lf-unread-dot")
            .attr("data-lf-turn", message.userTurn ? "user" : undefined)
            .children(h.span.class("lf-quiet").children("New"))
        : null,
    );
    const head = h.div
      .class("lf-msg-head")
      .attr("data-lf-reflow", "text")
      .children(
        h.b.children(message.by),
        meta,
        " ",
        news
          ? newsNoticeView(h, {
              news,
              pressed: ThreadMessageMessage.ClickedNews(),
              primary: true,
              reflows: false,
            })
          : null,
        h.span
          .class("lf-msg-control-room")
          .children(
            controlsView(
              h,
              message,
              editing,
              { palette, reacting: model.reacting },
              editScope(model.surface),
              rewriteWords,
            ),
          ),
      );
    const body = h.div
      .key(editing ? "editing" : "body")
      .class("lf-msg-body", message.body.kind === "suggestion" && "lf-suggest-body")
      .onMount(
        exposureMount(commands.read.observeMessage, {
          id: message.id,
          version: message.version,
          author: message.author,
          failure: message.failure,
        }),
      )
      .children(
        editing
          ? [
              h.div
                .key("editor")
                .class("lf-msg-editor lf-comment-box")
                .attr(KEY_SCOPE, editScope(model.surface))
                .attr("data-lf-offer", "")
                .onMount(
                  RewriteEditorMount({
                    id: message.id,
                    said: message.body.text,
                    base: message.base,
                    entering: model.entering,
                    commands,
                  }),
                )
                .children(
                  CommentField(h, {
                    key: rewriteContext(message.id),
                    props: rewriteField(
                      message.id,
                      message.body.text,
                      message.base,
                      rewriteWords,
                      commands.edit.hasPrevious(message.id),
                    ),
                    onEmit: {
                      Edited: ({ value }) =>
                        ThreadMessageMessage.Rewrote({ act: "edit", value }),
                      RequestedSend: ({ raw, lands }) =>
                        ThreadMessageMessage.Rewrote({
                          act: lands ? "send" : "send-away",
                          value: raw,
                        }),
                      PressedKey: ({ command }) =>
                        command === "message.edit.close"
                          ? ThreadMessageMessage.Rewrote({ act: "keep", value: "" })
                          : command === "message.edit.previous"
                            ? ThreadMessageMessage.Rewrote({
                                act: "previous",
                                value: "",
                              })
                            : undefined,
                      PressedRest: () => undefined,
                      PressedStop: () => undefined,
                      RequestedUndoStroke: () => undefined,
                      RequestedRemoveDrawing: () => undefined,
                    },
                    // The box's last line, where the caret stands on opening: the
                    // field's own lines are in a closed tree, so a mark of no size
                    // after it is what a reveal can aim at.
                    slots: { trailing: h.span.class("lf-msg-edit-foot") },
                  }),
                ),
              message.body.drawing
                ? h.span
                    .key("drawing")
                    .class("lf-drawing-reference")
                    .children("Drawing comment")
                : null,
            ]
          : [
              ...(authoredNodes
                ? [
                    DrawingScope(h, {
                      key: "authored",
                      view: (drawing) =>
                        drawing
                          .body(h.div.class("lf-msg-text").attr("dir", "auto"))
                          .children(drawNodes(h, authoredNodes)),
                    }),
                    MessageCopies(h, {
                      key: "copies",
                      props: { ids: codeBlocks(authoredNodes) },
                    }),
                  ]
                : wordsView(h, message, h.reads.missing)),
              message.body.drawing && !authoredNodes
                ? h.span
                    .key("drawing")
                    .class("lf-drawing-reference")
                    .children("Drawing comment")
                : null,
            ],
      );
    return h.div
      .ref(MessageRef)
      .class("lf-msg lf-ui", message.unread && "lf-unread")
      .attrs({
        "data-lf-gen": "1",
        "data-lf-offer": "",
        "data-lf-author": message.author,
      })
      .attr("data-lf-message", message.key)
      .attr("data-lf-focus-face", h.props.delegatedFocus ? "control" : undefined)
      .attr("data-lf-event", message.id)
      .attr("data-lf-attempt", message.attempt || undefined)
      .attr("aria-busy", message.pending || message.withdrawing ? "true" : undefined)
      .attr("data-lf-withdrawing", message.withdrawing ? "" : undefined)
      .attr("data-lf-failure", message.failure || undefined)
      .attr("data-lf-summary", place.summary ?? undefined)
      .attr("data-lf-summarized", place.summary ? "" : undefined)
      .attr("id", place.id ?? undefined)
      .attr("style", place.foot ? `--lf-fold-foot: ${place.foot}` : undefined)
      .attr("hidden", folded ? "until-found" : undefined)
      .onMount(
        MessageNode({
          id: message.id,
          scope: copying?.scope ?? "",
          surface: model.surface,
          editable: message.editable && !h.props.leaving,
          released,
          entering: model.entering !== null,
          summary: place.summary,
          tint: arrived || message.pending,
        }),
      )
      .children(
        keys ? partKeys(h, keys, news !== null) : null,
        copyKeys(h, copying, message, h.reads.here),
        head,
        body,
        reactKeys(h, message, copying, { palette, reacting: model.reacting }),
        message.reactions
          ? reactionStrip(h, message.reactions, palette, {
              open: model.reacting,
              picked: (emoji) => ThreadMessageMessage.ClickedReaction({ emoji }),
              asked: (open) => ThreadMessageMessage.AskedReactions({ open }),
            })
          : null,
      );
  },
});
/** One message rendered across cards, transcripts, and standalone package parts. */
export const ThreadMessage = Component.provide(ThreadMessageNoDeps, [refuseLinkLayer]);

// ---------------------------------------------------------------------------
// ThreadMessages component
// ---------------------------------------------------------------------------

const ThreadMessagesPropsSchema = Schema.Struct({
  // The thread's key, which its folds are kept under (`foldsAtom`).
  thread: Schema.String,
  messages: MessageListSchema,
  summaries: SummaryListSchema,
  keptOpen: Schema.Array(Schema.String),
  working: Schema.NullOr(WorkingSchema),
  surface: Schema.String,
  arrived: Schema.Boolean,
  awaited: Schema.Boolean,
  // The reading region the transcript scrolls, where its surface scrolls it alone.
  region: Schema.NullOr(Schema.String),
  // The scope the messages' copy keys report under, the thread they act in, and the
  // drawing whose place the user may stand at (thread-keys.ts, `MessageKeys`).
  keys: Schema.NullOr(
    Schema.Struct({ scope: Schema.String, of: Schema.String, at: Schema.String }),
  ),
  commands: TranscriptCommandsSchema,
  // As a message's.
  leaving: Schema.optional(Schema.Boolean),
});
export type TranscriptProps = (typeof ThreadMessagesPropsSchema)["Type"];

const ThreadMessagesMessage = UiSchema.TaggedEnum({
  // A fold's press, which `open`s or closes it.
  ClickedFoldToggle: { id: Schema.String, open: Schema.Boolean },
  ClickedNewReply: {},
  // The browser's find, or Leaf's travel, reached a message a closed fold covers.
  MatchedFold: { id: Schema.String },
  // A rewrite opened or was claimed in a message covered by a summary.
  OpenedCoveredRewrite: { summary: Schema.String },
});
const ThreadMessagesEvent = UiSchema.TaggedEnum({
  PressedNewReply: {},
});
type TranscriptMsg = (typeof ThreadMessagesMessage)["Type"];
type TranscriptH = Html.H<TranscriptMsg>;

const ToggleRef = Html.ref("ThreadMessages.fold", "button");

// A fold's press puts the user on it again once the fold has opened or closed, and keeps
// it in view in its thread as the fold grows or shrinks (reply-landing.js).
const LandOnFoldToggle = Command.make(
  "ThreadMessages.LandOnFoldToggle",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const toggle = Option.getOrNull(yield* refs.lookup(ToggleRef.at(id)));
      if (toggle) {
        focusDestination(toggle, "return");
        const home = toggle.closest(THREAD);
        if (home) scrollThreadIntoView(home, toggle);
      }
      return Component.noop;
    }),
);

// A step's face: the step, drawn as a message is, with who wrote it and when at its
// head, but dimmed, and under a passing sheen while it is the working message and the
// work runs, as a title being generated is.
function faceView(
  h: TranscriptH,
  face: FaceRow,
  arrived: boolean,
  commands: TranscriptCommands,
  surface: string,
) {
  const { observeFeedback } = commands.read;
  const words = h.div.class("lf-thread-working-words");
  return h.div
    .key(`face:${face.id}`)
    .class("lf-thread-working")
    .attr("data-lf-face", face.id)
    .attr("data-lf-step", face.step ?? undefined)
    .attr("aria-live", "polite")
    .attr("data-lf-live", face.live ? "" : undefined)
    .attr("data-lf-append-tail", face.tail ? "" : undefined)
    .onMount(FaceArrival({ tint: arrived }))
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
              observe: observeFeedback as Observe,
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
function summaryView(
  h: TranscriptH,
  row: SummaryRow,
  expanded: boolean,
  anchor: string,
  covered: readonly string[],
  commands: TranscriptCommands,
) {
  const { observeSummary } = commands.read;
  const html = row.summary.text || row.summary.label ? summaryWords(row.summary) : null;
  const checkpoint = h.div.class("lf-summary-checkpoint");
  return h.section
    .key(`summary:${row.id}`)
    .class("lf-thread-checkpoint")
    .attr("data-lf-summary-id", row.id)
    .attr("data-lf-expanded", `${expanded}`)
    .attr("aria-owns", covered.join(" "))
    .attr("style", `--lf-fold-head: ${anchor}; --lf-fold-foot: ${anchor}-foot;`)
    .children(
      (observeSummary
        ? checkpoint.onMount(
            Exposure({ observe: observeSummary as Observe, reading: row.items }),
          )
        : checkpoint
      ).children(
        h.div.class("lf-summary-header").children(
          actionPress(
            h,
            "inline",
            "lf-thread-disclosure lf-disclosure-marker lf-summary-expand",
            undefined,
            { key: `summary:${row.id}` },
            (press) =>
              press
                .ref(ToggleRef.at(row.id))
                .attr("data-lf-hint", "")
                .attr("data-lf-summary-toggle", row.id)
                .attr("aria-expanded", `${expanded}`)
                .attr("aria-controls", covered.join(" "))
                .on(
                  "click",
                  ThreadMessagesMessage.ClickedFoldToggle({
                    id: row.id,
                    open: !expanded,
                  }),
                )
                .children(
                  h.span
                    .attr("data-lf-room", row.subject)
                    .children(h.span.children(row.subject)),
                ),
          ),
        ),
        html !== null
          ? h.div.class("lf-summary-text").attr("dir", "auto").prop("innerHTML", html)
          : null,
      ),
    );
}

let nextTranscript = 0;

type Folds = Readonly<Record<string, boolean>>;
const NO_FOLDS: Folds = Object.freeze({});
// The summaries the user opened or closed in a thread, by the thread's key. They are the
// thread's, not one transcript's, so the thread drawn on another surface shows them as
// the user left them (card.ts, the header); they read as none once the thread has left
// the page.
const foldsValue = Atom.family((_key: string) =>
  Atom.make<Folds>(NO_FOLDS).pipe(Atom.keepAlive),
);
const foldsAtom = Atom.family((key: string) =>
  Atom.writable(
    (get): Folds =>
      threadNamed(key, get(threadStateAtom)) ? get(foldsValue(key)) : NO_FOLDS,
    (ctx, folds: Folds) => ctx.set(foldsValue(key), folds),
  ),
);
const ThreadFolds = UiAtom.family(foldsAtom, { name: "ThreadFolds" });
// Opens or closes the summary `id` among the thread's folds.
const fold = (thread: string, folds: Folds, id: string, open: boolean) =>
  ThreadFolds.set(thread, { ...folds, [id]: open });

export const ThreadMessages = Html.component({
  name: "ThreadMessages",
  props: ThreadMessagesPropsSchema,
  model: Schema.Struct({ id: Schema.Number }),
  message: ThreadMessagesMessage,
  events: ThreadMessagesEvent,
  reads: {
    folds: { provider: ThreadFolds, select: (_model, props) => props.thread },
  },
}).make({
  init: () => ({ id: ++nextTranscript }),
  update: {
    ClickedFoldToggle: ($, { id, open }) =>
      $.run(fold($.props.thread, $.reads.folds, id, open)).run(
        LandOnFoldToggle.make({ id }),
      ),
    ClickedNewReply: ($) => $.emit(ThreadMessagesEvent.PressedNewReply()),
    MatchedFold: ($, { id }) => $.run(fold($.props.thread, $.reads.folds, id, true)),
    OpenedCoveredRewrite: ($, { summary }) =>
      $.run(fold($.props.thread, $.reads.folds, summary, true)),
  },
  view: (h, model) => {
    const {
      messages,
      summaries,
      keptOpen,
      working,
      surface,
      arrived,
      awaited,
      commands,
      keys,
    } = h.props;
    const rows = transcriptRows(messages, summaries, working);
    // The messages each copy key acts on while the user is in none: the latest for Copy,
    // the opening one for Copy link (thread-keys.ts, `MessageKeys`).
    const latest = rows.findLast((row) => row.kind === "message");
    const kept = new Set(keptOpen);
    const coveredId = (key: string) => `lf-msg-${model.id}-${key}`;
    const foldAnchor = (id: string) => `--lf-fold-${model.id}-${CSS.escape(id)}`;
    const expanded = new Set<string>();
    for (const row of rows)
      if (row.kind === "summary" && (h.reads.folds[row.id] ?? kept.has(row.id)))
        expanded.add(row.id);
    // The region the thread's news appends in. One that scrolls alone says while New reply
    // waits at its foot, which a fade there leaves whole.
    const transcript = h.div
      .class("lf-thread-transcript")
      .attr("data-lf-reflow", "append");
    return (
      h.props.region === null
        ? transcript
        : transcript
            .attr("data-lf-awaits", awaited ? "" : undefined)
            .pipe(asReadingRegion({ name: h.props.region }))
    ).children(
      rows.map((row) => {
        if (row.kind === "face") return faceView(h, row, arrived, commands, surface);
        if (row.kind === "summary")
          return summaryView(
            h,
            row,
            expanded.has(row.id),
            foldAnchor(row.id),
            row.keys.map(coveredId),
            commands,
          );
        const place: Place = row.summary
          ? {
              summary: row.summary,
              id: coveredId(row.message.key),
              foot: row.lastInSummary ? `${foldAnchor(row.summary)}-foot` : null,
            }
          : ALONE;
        const folded = row.summary !== null && !expanded.has(row.summary);
        return ThreadMessage(h, {
          key: `message:${row.message.key}`,
          props: {
            message: row.message,
            place,
            folded,
            arrived,
            news: null,
            copying: keys && {
              ...keys,
              latest: row === latest,
            },
            keys: null,
            commands,
            delegatedFocus: surface === "margin",
            leaving: h.props.leaving,
          },
          onEmit: {
            MatchedFold: ({ id }) => ThreadMessagesMessage.MatchedFold({ id }),
            OpenedCoveredRewrite: ({ summary }) =>
              ThreadMessagesMessage.OpenedCoveredRewrite({ summary }),
            // A message in a transcript reports no thread keys of its own.
            RequestedReply: () => undefined,
          },
        });
      }),
      // New reply, at the transcript's end, which sticks at the foot of the box scrolling
      // it (thread-card.js).
      awaited
        ? h.div
            .key("awaited")
            .class("lf-awaited")
            .children(
              actionPress(
                h,
                "inline",
                "lf-new-reply",
                undefined,
                { key: "new-reply" },
                (press) =>
                  press
                    .attr("data-lf-news", "")
                    .on("click", ThreadMessagesMessage.ClickedNewReply())
                    .children(iconSvg(h, "down", "lf-action-icon"), "New reply"),
              ),
            )
        : null,
    );
  },
});
