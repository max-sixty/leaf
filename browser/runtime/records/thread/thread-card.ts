/* The owner of complete page, outlet and margin threads, and of the floating panel's
   view of a thread: every surface that draws a thread draws it here. The thread's view
   (thread-view.js) draws it, as one Effect UI root in the thread's node, from what this
   owner sets and what its transcript gives it.

   Every surface uses the same metadata, transcript, message and reply vocabulary.
   Containers own navigation and placement, including whether their transcript scrolls;
   shadow.css owns the conversation's appearance through widget shadow boundaries.
   Conversation flow stays inside a content region, except where a container's head line
   stands in the thread (`CardOutlets`, `line`). Thread controls stay outside message and
   summary folds.
   The transcript draws each complete message (transcript.js), so no container
   extracts or reparents its header.
   Where the container gives no head line, independent controls stand on the first
   header line, in the room the line keeps at its end, and a held-news notice stands on
   the same line after the header's words, each a box of its own anchored to the
   header, so no box stands over the words. That line reserves a notice's minimum hit
   area from its first paint; the metadata edge measured before news arrives is
   retained while it waits, including when its workflow receipt goes.
   Each message header text item keeps its allocated width while news waits, so a later
   receipt grows only inside its own clipped box. The first notice may use spare
   room for its new receipt without moving the author or time already shown.

   Each container places the thread's controls and chooses where a send and a
   settlement land (`ViewOutlets`). The panel draws the thread's held news, settlement
   and Next unread on its own head line outside the scroller, using the same controls
   as a margin card (thread-head.js). Its reply box stands in the row's field and its
   messages quote the words the thread is about, since nothing beside it shows them.
   A margin card's head line stands above its messages. Each container draws its
   thread's title (`viewHeadingNodes`, messages.js), and in both each
   message's head scrolls with its words. The user chose the card's title line over
   the name of the message in view pinned on the line of the card's presses, so the
   card and the panel draw a thread one way and the card keeps no code to pin names.
   Partway through a long message its name is out of view, though its ground still
   says whose words they are (surfaces.css), and the line costs every card 33px.
   The passage the card points at already shows the words the thread is about, so the
   card draws no quote.

   Immutable descriptors contain generated presentation only. Retained native editors,
   a container's places and presses, and widgets in messages keep their mechanical
   lifetime outside those values. The card draws its messages as every reader of a
   whole thread does, folds and working message included (transcript.js), around them
   its head's controls and its reply box. The card owns its native root and generated
   descendants, and the container can place its reply box apart. A failed candidate is
   restored by presenting its committed descriptor again. It owns title gesture policy,
   outgoing fold paint and local draft repaint. Surfaces receive whole-thread geometry
   readings rather than descendant nodes. It decides nothing by the reading's surface,
   which read tracking reports (transcript.js) and which ranks where a message's
   authored widgets stand (`threadReading`).

   A container whose head line holds a place for it offers Next unread there, which
   goes to the thread's first reply not yet read, a fold or the scroller's edge perhaps
   hiding it, as `g u` goes to the page's (read.js). Whether this opening of the thread
   offers it is decided once the container has landed the opening and a pass of read
   tracking has read what it shows whole (`settled`): it does where a reply still stands
   unread. Once none is left the press is unoffered and its seat stands, so reading
   moves nothing beside it; a margin card draws nothing instead, since nothing on its
   line moves for the press (annotation-chrome.css). Until then, and where every reply
   showed whole, nothing stands there. Replies arriving later need none: New reply leads to one
   the user waits for, and the thread's notice to news it holds. Rejected: deciding as
   the view first drew, which offered Next unread for the moment before the opening read
   a short reply.

   A container whose box scrolls the thread's messages names that box (`ThreadOutlets`,
   `scroller`): the floating panel's view, a margin card's capped transcript. It owns
   the box and the edge it holds still, and says when the box stands at its size
   (`settled`). The agent's answer to the user's own last turn, work under way
   included, may then have arrived past the box's foot. Where the user
   stood at the box's end and their turn and the answer together fit in the box, its end
   glides to follow the answer into sight, so the turns above slide up as it comes, as
   the user asked, rather than jumping up in one frame. Otherwise New reply stands at
   the box's foot until a press on it, or the user scrolling there, shows the answer, or
   they send another turn, and a user who stood at the end keeps their turn wholly in
   sight above the press, its head included. A user whose wheel or key has the box
   scrolling as the answer arrives stands wherever that scroll takes them, though the
   browser has yet to move the box (dom/arrivals.js, `readerScrolls`), or has moved it
   before the page heard the input, as it does for macOS's precise wheels. Until then
   the answer is this thread's to place (`answering`), and a box that follows its end,
   as a card's transcript does (thread-preview.js), leaves it be. An answer the end
   followed into sight that grows afterwards, as a picture in it loads, is placed again
   by the same rule (`placesEnd`). The user chose New reply for the panel, and the rest
   of the floating panel's growth with it (panel/floating-panel.js, which records it); the
   margin card takes it too, so one mechanism serves both, and that mechanism's rule at
   its end, under the user's request for one thread view (thread-preview.js).

   On a surface with its own scroller (`ThreadOutlets`, `scroller`), once `settled()`
   has fitted any pending answer against the transcript's settled height, a single new
   last row (message or working face) unfolds from collapsed height (`unfoldBlock`,
   dom/motion.js) when the scroller does not overflow (`scrollLimit <= 0.5`), New reply
   is not waiting, the paint is not revealing held news, and reading is continuous
   (`readingIsContinuous()`). When the scroller overflows or New reply is waiting, the
   unfold is dropped and any reply-row shrink animation is cancelled so scroll position
   moves one way. In-flow page seats (no `scroller`) draw arrivals and clear their reply
   box at settled height immediately so scroll anchoring and window-foot send landings
   hold the page still.

   Two jumps stand over that box, presses that glide it to the messages' start or end
   (thread-view.js, `jump`), each shown by its container's rules while some of the messages stand
   past its edge (surfaces.css), as chat apps float one at a conversation's foot. A
   press moves focus to the thread, as New reply's does, so it doesn't fall to the page
   as the press hides. Each is a mark standing as its own toolbar, the face a code
   block's Copy wears over its code (controls.css), since a jump stands over words as
   Copy does. A pin's lifted face read too heavy among the card's other presses, none
   of which is lifted. The user chose the jumps over a hairline across the card at each
   cut edge; over a bare chevron at the card's side, which looked unpolished to them;
   and over a column kept clear of words for the chevrons, which took its width from
   every message. */
import { Atom } from "/vendor/effect-ui.js";
import { nextRender, sizeObserver } from "../../lib/frame-pass.js";
import { focusDestination, focused, currentLocationIn } from "../../dom/focus.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import type { HintWords } from "../composition-input.js";
import { turns, threadKey } from "../../state/thread/model.js";
import {
  LISTED_NAME,
  MessageHandle,
  anchorPlaceWith,
  goneLabel,
  movedOff,
  messageReading,
  threadName,
  threadPassage,
} from "./messages.js";
import { generatedElement } from "../../dom/widget-elements.js";
import { measure } from "../../lib/shown-box.js";
import { keeps, layoutPx } from "../../lib/keeps.js";
import { setChildren } from "../../dom/dom-children.js";
import { createReplyView, dismissReply } from "./replies.js";
import {
  glideBy,
  glideTo,
  SCROLL_SLACK,
  scrollGoal,
  scrollLimit,
  scrollToEnd,
} from "../../dom/scrolling.js";
import { browserScrolls, readerScrolls } from "../../dom/arrivals.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { scrollAxes } from "../../dom/element-axes.js";
import { renderedOrder } from "../../lib/shadow-tree.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { settleThread } from "./folding.js";
import { answeredInWords } from "../obligations/model.js";
import { SAY_BOX, THREAD_SAY_ROW, threadPart, wholeThread } from "./selectors.js";
import {
  threadAttention,
  inHand,
  todoWord,
  workflowWord,
  hasWorkflowLine,
} from "./workflow.js";
import { leafSays, REOPEN_HINT, REPLY_HINT } from "../../base/voice.js";
import { documentRuntimeFor } from "../../base/effect-runtime.js";
import { createStateAtom, readAtom, type AtomRead } from "../../base/state-atom.js";
import { carried, growthIsSeen, shownRect } from "../../dom/geometry.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { scrollThreadIntoView, pinnedReply } from "./reply-landing.js";
import { landInThread } from "./landing.js";
import { threadRewrites } from "./message-edit.js";
import { authoredTitle } from "../../base/tab-title.js";
import { readingIsContinuous } from "../../base/reading-continuity.js";
import { motionPlays } from "../../dom/motion.js";
import { threadChange } from "./held-news.js";
import {
  EMPTY_TRANSCRIPT,
  createUnfoldTracker,
  pickReaction,
  transcriptFoot,
  transcriptNewsMoves,
  visibleNewSummaries,
} from "./transcript.js";
import { mountChrome, type ChromeView } from "../../readings/effect-root.js";
import {
  drawThreadHead,
  type DrawnThreadHead,
  type SettlementProps,
} from "./thread-head.js";
import { ThreadCardView } from "./thread-view.js";
import { partTrail, placedThread } from "./placement.js";
import { addressableLabelWith } from "../../readings/addressable-names.js";
import { quoteRepeats, standsIn } from "../../readings/anchor-resolution.js";
import { excerptWords } from "../../lib/words.js";
import type { Immutable } from "../../base/snapshot.js";
import type { Said } from "../../base/voice.js";
import type { Workflow } from "../../../types/domain.js";
import type { ThreadChange } from "./held-news.js";
import type { HeadLine, ThreadCardEvent, ThreadCardProps } from "./thread-view.js";
import type { NewsHeader, NewsNotice } from "./held-news.js";
import type { TranscriptDrawing, TranscriptProps } from "./transcript.js";
import type { MessageCommands } from "./messages.js";
import type { ReplyCommands, ReplyOptions } from "./replies.js";
import type { createReadTracking } from "./read.js";
import type { Landing } from "./folding.js";
import type { readThreadRecords } from "../../state/thread/model.js";

export type ThreadRecord = Immutable<ReturnType<typeof readThreadRecords>[number]>;
export type MessageReading = ReturnType<typeof messageReading>;
export type WorkingMessage = {
  who: string;
  position: number;
  timestamp: string | null;
  words: string;
  feedback: {
    input_id?: string;
    reply_id: string | null;
    reply_kind: "work" | "progress";
  } | null;
  live: boolean;
  condition: Said | null;
};
export type ThreadReading = {
  key: string;
  name: string;
  id: string;
  attempt: string | null;
  surface: string;
  resolved: boolean;
  attention: ReturnType<typeof threadAttention>;
  resolvedBy: string;
  settlement: { kind: "resolve" | "unresolve"; word: string; label: string };
  summaries: ThreadRecord["summaries"];
  messages: readonly MessageReading[];
  working: WorkingMessage | null;
  source: ThreadRecord;
  reread: (held: ThreadRecord) => ThreadReading;
};

// What a thread says of the words it is about: where they stand, the words, whether they
// still stand on the page, and a status word, in Leaf's voice, where the page no longer
// reads as the quote does: a revision took the words out of the latest version, which
// may not be the version shown, where they can still stand; they can't be found on the
// page; they come from earlier data; or they have changed, so the thread stands on what
// held them (`resolveAnchor`'s fallback for words it doesn't place once). An element a
// version took away is named as it was while it stood (`goneLabel`). Words the page
// shows more than once, with no context to pick a copy, have no status: they are on the
// page, and the thread stands on their section, or in Threads where it names none. A
// thread draws it where its container asks (`ThreadOutlets`, `quote`), as the floating
// panel's view does, and wherever the page leaves it unmarked (`unmarked`), since then
// no container's place beside the words shows them. The status is a word over the
// quote because a finger never reads a title.
// Where the words still stand, `trail` names the headings over them (`partTrail`), else
// the page's title, where no heading stands over them: a label of quoted words with no
// place of their own, and the head's title for any other.
// A view reading it through `get` follows the page as it is presented and where
// placement puts the thread, through the readers it reads them by.
function quoteReading(get: AtomRead, thread: ThreadRecord) {
  const quoted = threadPassage(thread);
  const gone = goneLabel(thread);
  const place = anchorPlaceWith(get, quoted, thread.root.about, gone);
  const words = quoted?.quote ?? "";
  if (!place && !words) return null;
  const placement = placedThread(get, thread.id);
  const anchored = Boolean(thread.anchor ?? thread.root.anchor);
  const detached = anchored && (!thread.anchor || placement == null);
  // A version or a reply that moved the thread off what it is about left it on its
  // section or on other words (`movedOff`), and words the page no longer shows stand
  // on the element that held them, their section or datum, rather than as a passage;
  // the head still names those words, marked as changed. Words standing in for a part
  // their widget hasn't drawn yet haven't.
  const repeated = placement?.kind !== "passage" && quoteRepeats(thread.anchor);
  const moved = movedOff(thread);
  const changed =
    moved ||
    Boolean(
      words &&
      !repeated &&
      placement?.kind === "element" &&
      !standsIn(thread.anchor, placement),
    );
  const status = detached
    ? !thread.anchor || gone
      ? leafSays("Not in the latest version")
      : repeated
        ? null
        : leafSays("Not found")
    : anchored && placement?.status === "outdated"
      ? leafSays("Earlier data")
      : changed
        ? leafSays("Changed")
        : null;
  return Object.freeze({
    place,
    words,
    detached,
    status,
    // Whether the page leaves what the thread is about unmarked where the thread
    // stands, so a container beside that place doesn't show it: a status says why, or
    // the words only fell back to a place around them, as a diff line not yet loaded
    // falls back to its file.
    unmarked: Boolean(status) || Boolean(words && !placement?.exact),
    // A surviving element can still be a destination after its quoted words
    // have gone (rewritten text, replaced data or a virtual datum). Only a
    // resolved passage of those words can supply the quote's complete reading, which
    // a passage a move put the thread on (`movedOff`) doesn't hold.
    localReading: Boolean(words) && (placement?.kind !== "passage" || moved),
    trail:
      !detached && placement?.place
        ? partTrail(get, placement.place)
            .map((part) => addressableLabelWith(get, part))
            .filter(Boolean)
            .join(" › ") || authoredTitle()
        : "",
  });
}

// The thread's working message: what the agent is doing about the work it has in hand
// here, while no answer has come. Its words are the line the agent last gave for that
// work, which is the request's state (a start, `todos.py`), so they agree with the
// page's status and the agent's On count. The work is read from the thread's workflows
// and to-dos, not from whose turn the thread is, since the agent can be working on one
// message while an obligation in the same thread waits on the user. A message's work speaks before a to-do's, and
// a proactive progress message, which takes no request in hand, gives its own words.
// `live` while the work runs; work whose turn ended or went stale without an answer
// says so beside its last line. It stands where those words were said, at `position`,
// the original log position (`facePlaces`): as the face of the step there, or as a
// face of its own (transcript.js).
const STOPPED = new Set(["stopped", "quiet"]);
// A step's face (transcript.js), the working message among them, standing for the work
// under way where a thread reads the answer to the user's turn (`#fitAnswer`); and the
// key each is drawn under there.
const WORKING = ".lf-thread-working";
const FACE = "face:";
// A first header's words, which a held-news notice stands after: everything it holds
// but the message's own controls at its end.
const words = (header: HTMLElement): HTMLElement[] => {
  const children: NodeListOf<HTMLElement> = header.querySelectorAll(
    ":scope > :not(.lf-msg-control-room)",
  );
  return [...children];
};
function workingMessage(
  thread: ThreadRecord,
  messages: readonly MessageReading[],
  agent: string,
): WorkingMessage | null {
  if (thread.resolved) return null;
  const pending = messages.filter((message) => message.progress);
  const lastProgress = pending.at(-1);
  const workflows = thread.workflows;
  const running = workflows.find(inHand);
  const runningLine = running && hasWorkflowLine(running) ? running : null;
  const stopped = workflows.find(
    (workflow): workflow is Extract<Workflow, { detail: string }> =>
      workflow.state === "stalled" &&
      workflow.reason !== null &&
      STOPPED.has(workflow.reason) &&
      Boolean(workflow.detail),
  );
  // The line of the start on a to-do of the agent's on the thread: one running, else
  // one that stopped or went quiet, which keeps the line it last said.
  const todos = thread.obligations.filter((item) => item.source.kind === "todo");
  const todo = todos.find(inHand)?.start ?? null;
  const stoppedTodo =
    todos.find((item) => item.state === "stalled" && item.start) ?? null;
  type Step = {
    words: string;
    position: number;
    live: boolean;
    condition: Said | null;
    agent: string | null | undefined;
  };
  const progressStep: Step | null = lastProgress
    ? {
        words: lastProgress.body.plainText,
        position: lastProgress.sequence,
        live: Boolean(running),
        condition: null,
        agent: running?.agent,
      }
    : null;
  const step: Step | null = runningLine?.detail
    ? {
        words: runningLine.detail,
        position: runningLine.detail_seq,
        live: true,
        condition: null,
        agent: runningLine.agent,
      }
    : running
      ? progressStep
      : todo
        ? {
            words: todo.text,
            position: todo.seq,
            live: true,
            condition: null,
            agent: null,
          }
        : stopped
          ? {
              words: stopped.detail,
              position: stopped.detail_seq,
              live: false,
              condition: workflowWord(stopped, agent),
              agent: stopped.agent,
            }
          : stoppedTodo?.start
            ? {
                words: stoppedTodo.start.text,
                position: stoppedTodo.start.seq,
                live: false,
                condition: todoWord(stoppedTodo),
                agent: null,
              }
            : progressStep;
  if (!step || !step.words || (!pending.length && !step.live && !step.condition))
    return null;
  const { words, position, live, condition, agent: speaker } = step;
  const agentMessage = messages.findLast((message) => message.author === "agent");
  // A workflow's detail is explicit agent work text linked to its exact input. A
  // to-do's line can be user-authored, so it supplies no reply visibility evidence.
  const work = runningLine?.detail ? runningLine : !running && !todo ? stopped : null;
  const progress =
    !work && (running || (!todo && !stopped && !stoppedTodo)) ? pending.at(-1) : null;
  // Date the words being shown, rather than another message or the workflow's
  // liveness condition. A to-do line has no dated source in the thread reading.
  const timestamp = work?.ts ?? progress?.timestamp ?? null;
  const feedback: WorkingMessage["feedback"] = work?.input
    ? {
        input_id: work.input,
        reply_id: null,
        reply_kind: "work",
      }
    : progress
      ? {
          reply_id: progress.id,
          reply_kind: "progress",
        }
      : null;
  return Object.freeze({
    who: work?.agent || progress?.by || speaker || agentMessage?.by || "Agent",
    position,
    timestamp,
    words: words.trim().replace(/\.$/, ""),
    feedback,
    live,
    condition,
  });
}

// A thread as the surface `surface` draws it, from its record and `agent`, what the page
// calls its agent.
export function threadReading(
  thread: ThreadRecord,
  surface: string,
  commands: Record<string, unknown>,
  agent: string,
): ThreadReading {
  const resolved = Boolean(thread.resolved);
  // A settlement in flight has already flipped `resolved`, because what the page can
  // draw of a gesture stands in the turn that sends it. The control the user is left
  // looking at is therefore the opposite one, live at once: a press sends the opposite
  // settlement after the first, as the ledger orders them. A delivery status is not the
  // result, so there is no "Resolving…" state to name.
  const kind = resolved ? "unresolve" : "resolve";
  const word = resolved ? "Reopen" : "Resolve";
  const label = resolved ? word : "Resolve thread";
  const attention = threadAttention(thread, agent);
  // An answer says what it leaves (a question, `--todo`); its head says so while that
  // stands: a question the user still owes words to, a to-do still open on the
  // thread, in the word every other surface gives that to-do (`todoWord`). The to-do
  // keeps the reply's id (`todos.todo_reading`), and its word opens the to-do's row in
  // On <agent> (messages.js).
  const asking = new Set(
    thread.obligations
      .filter((item) => item.next_actor === "user" && answeredInWords(item))
      .map((item) => item.message),
  );
  const openTodos = new Map(
    thread.obligations
      .filter((item) => item.source.kind === "todo" && item.state !== "done")
      .map((todo) => [todo.id, todo]),
  );
  const leaves = (message: ThreadRecord["msgs"][number]) => {
    if (asking.has(message.id)) return { word: leafSays("Waiting on me"), todo: null };
    const todo = message.todo ? openTodos.get(message.id) : undefined;
    return todo ? { word: todoWord(todo), todo: todo.id } : null;
  };
  // What ended a step comes from the server (`completed_by`). A held reading keeps a
  // step until the message that ended it is among the messages shown; one its turn
  // ended goes at once.
  const presented = new Set(thread.msgs.map(({ id }) => id));
  const messages = turns(thread)
    .filter(
      (message) =>
        message.completed_by === undefined ||
        (message.completed_by !== null && !presented.has(message.completed_by)),
    )
    .map((message) =>
      messageReading(message, {
        agent,
        workflows: message.workflows,
        leaves: leaves(message),
        userTurn: attention?.turn === "user",
      }),
    );
  return Object.freeze({
    key: threadKey(thread),
    name: threadName(thread),
    id: thread.id,
    attempt: thread.root.attempt ?? null,
    surface,
    resolved,
    attention,
    // Where a resolved thread stands already says it is resolved: in a seat's Resolved
    // disclosure (inline.js). Who resolved it is said only where it was the agent, in
    // Reopen's name and the words the panel's field says for the thread, which a finger
    // reads where it never reads that name.
    resolvedBy:
      thread.resolved?.author === "agent" ? `Resolved by ${thread.resolved.agent}` : "",
    settlement: Object.freeze({
      kind,
      word,
      label,
    }),
    summaries: Object.freeze(thread.summaries),
    messages: Object.freeze(messages),
    working: workingMessage(thread, messages, agent),
    // The thread this reads, and the same reading of another state of it: the one a
    // seat holding news draws, the thread as it drew it (held-news.js).
    source: thread,
    reread: (held) => threadReading(held, surface, commands, agent),
  });
}

export type ThreadViewModel = Omit<ThreadReading, "settlement"> & {
  settlement: ThreadReading["settlement"] | null;
  news?: NewsNotice | null;
};

// The user's last turn in a thread, by its key, as threadChange reads it (held-news.js).
const lastTurn = (model: ThreadViewModel) =>
  model.messages.findLast((message) => message.author === "user" && !message.progress)
    ?.key;

export type ThreadCommands = Omit<MessageCommands, "reply" | "reaction" | "edit"> & {
  reply: ReplyCommands & MessageCommands["reply"];
  read: Pick<
    ReturnType<typeof createReadTracking>,
    | "observeMessage"
    | "observeFeedback"
    | "observeSummary"
    | "firstUnread"
    | "afterPass"
  >;
  reaction: Omit<MessageCommands["reaction"], "pressed">;
  settlement: Omit<
    Parameters<typeof settleThread>[0],
    "parent" | "key" | "resolved" | "prepareLanding"
  >;
};

/* Where a container stands the thread's parts, and what it asks the thread to draw and
   do (the header), each optional.
   - `drawThreadHead`, which gives the thread's controls to its container to draw on its
     own head line. Without it the controls stand inside the card.
   - `reply`, the place for the reply box (`outlet`), which otherwise closes the thread,
     and what its empty box reads and how a send lands (`options`, replies.js,
     `createReplyView`).
   - `quote`, whether the thread draws the words it is about over its messages while
     the page still reads as the quote does; a container standing beside the words, as
     a margin card does by its bracket, shows them by where it stands. Where the page
     leaves them unmarked, as once a revision rewrote the quoted words and left the
     thread on their section, every thread draws them (`quoteReading`, `unmarked`).
   - `scroller`, given the thread's transcript, the box that scrolls its messages, at
     whose foot it says New reply (the header); without one it says none.
   - `landing(resolved)`, given whether the thread stood resolved as the press came, the
     step that takes the user where Resolve or Reopen leaves them, or null for the
     thread's own: Reopen in its reply box, Resolve where the user stands (folding.js,
     `settleThread`).
   Only the margin card says the rest (`CardOutlets`): `line`, the parts of its head
   line, which the thread draws first, above its messages, with its notice, Next unread
   and settlement among the card's own controls (thread-view.js, `HeadLine`;
   annotation-chrome.css);
   `endNewsMoves()`, whether news at the thread's end, which grows the
   floating card away from the line it keeps, would move what the user is on
   (thread-preview.js, `keptLine`), and since the card stands itself, a landing in it
   scrolls nothing into view; and `standsAtEnd()`, whether the reader stands at the end
   the card's transcript follows, as its keeper says (dom/scrolling.js, `followEnd`).
   A container placing the reply separately takes the composer's existing row with
   its editor. The view reads the reply's options once, when it creates the editor.
   Its placeholder follows the thread actually shown (`DrawnThread`), including held
   news, so it agrees with the settlement and notice (`#createReply`). */
/** The thread as a thread draws it, held news included, which its reply box's words
 * read: whether it is resolved and by which agent, and whose turn it is (workflow.js,
 * `threadAttention`). */
export type DrawnThread = Pick<ThreadReading, "resolved" | "resolvedBy" | "attention">;
export type ThreadReplyOptions = Omit<
  ReplyOptions,
  "hint" | "hintParts" | "hintLead" | "enters"
> & {
  hint?: (drawn: DrawnThread) => string;
  hintParts?: (drawn: DrawnThread) => HintWords | null;
  hintLead?: (drawn: DrawnThread) => HintWords | null;
  enters?: (drawn: DrawnThread) => ReturnType<NonNullable<ReplyOptions["enters"]>>;
};
export type ThreadOutlets = {
  [drawThreadHead]?: (head: DrawnThreadHead) => void;
  reply?: { outlet?: HTMLElement; options?: ThreadReplyOptions };
  quote?: boolean;
  scroller?: (transcript: HTMLElement) => HTMLElement | null;
  landing?: (resolved: boolean) => Landing | null;
};
type CardOutlets = {
  line?: () => HeadLine;
  onStep?: (delta: -1 | 1) => void;
  onOpenInPanel?: () => void;
  onDismiss?: () => void;
  endNewsMoves?: () => boolean;
  standsAtEnd?: () => boolean;
};
export type ViewOutlets = ThreadOutlets & CardOutlets;

// The container can place this box with the thread's live reply editor in its field.
const replyBox = () => {
  const box = document.createElement("div");
  box.className = "lf-thread-reply-outlet lf-ui";
  box.dataset.lfRuntime = ""; // readings/passages.js, leafSurface
  generatedElement(box);
  return box;
};

// The thread's content region, in its view, where no head line stands in the thread.
const CONTENT = ":scope > .lf-thread-view > .lf-thread-content";

// The settlement as the view draws it: Reopen on a resolved thread, naming who resolved
// it, and Resolve on an open one; `settle` is what its press does, by pointer or key.
const settlementProps = (
  model: ThreadViewModel,
  state: NonNullable<ThreadViewModel["settlement"]>,
  settle: Record<"resolve" | "reopen", () => void>,
): SettlementProps => {
  const reopen = state.kind === "unresolve";
  return {
    reopen,
    label:
      reopen && model.resolvedBy ? `${model.resolvedBy} · ${state.label}` : state.label,
    press: reopen ? settle.reopen : settle.resolve,
  };
};

// How many views this document has drawn, which names each view's quote for its Full
// quote press (`#quoteId`). One thread can stand in two views at once, a margin card and
// the panel's view, so the name counts views rather than naming the thread, and a load
// that draws the same views in the same order gives them the same names.
let drawnViews = 0;

export class ThreadView {
  declare node: HTMLDivElement;

  #commands;
  #messageCommands;
  #rewrites;
  // The model this card shows. Updates sync the reply box directly when its drawn
  // settlement or turn changes.
  #latest: ThreadViewModel;
  get #model() {
    return this.#latest;
  }
  set #model(model) {
    this.#latest = model;
    this.#reply?.sync();
  }
  #handles: Map<string, MessageHandle> = new Map();
  #transcriptNode: HTMLElement | null = null;
  #drawn: Promise<void> = Promise.resolve();
  #unfold = createUnfoldTracker();
  #reveal: { readonly ids: readonly string[]; readonly seq: number } = {
    ids: [],
    seq: 0,
  };
  #revealSeq = 0;
  #pendingReveal: string[] = [];
  #reply: ReturnType<typeof createReplyView> | null = null;
  // The thread's view, drawn in its node (thread-view.js), from what this view last set.
  #view: ChromeView | null = null;
  #embedded: { committed: () => Promise<void> } | null = null;
  #propsAtom: Atom.Writable<ThreadCardProps>;
  #transcriptProps: TranscriptProps;
  #viewProps: Omit<ThreadCardProps, "transcript"> | null = null;
  #received: ThreadViewModel | null = null;
  #headerSlot: {
    header: HTMLElement;
    items: { node: HTMLElement; width: number }[];
    boxWidth: number;
    held: boolean;
  } | null = null;
  #observedHeader: Element | null = null;
  // Where the notice stands on the first header's line, as `#retainHeaderSlot` last
  // read it.
  #newsHeader: NewsHeader | null = null;
  #sizes = sizeObserver(() => this.#retainHeaderSlot());
  #outlets: ViewOutlets = {};
  readonly replyOutlet = replyBox();
  // The words the thread is about, ahead of its messages, as they last read
  // (`#followQuote`), and the thread they are read from, as it was last presented.
  #quoteId = `lf-thread-quote-${++drawnViews}`;
  #quote: ReturnType<typeof quoteReading> = null;
  #quoteEffect: (() => void) | null = null;
  #quoted;
  // The answer to the user's last turn drawn since the container last stood the thread
  // at its size, and how the box that scrolls it stood before (`#fitAnswer`).
  #unfitted: {
    answer: NonNullable<ThreadChange["answers"]>;
    before: { extent: number; limit: number };
  } | null = null;
  // The answer the box's end last followed into sight, while it answers the user's last
  // turn (`placesEnd`).
  #followed: NonNullable<ThreadChange["answers"]> | null = null;
  // The answer waiting past that box's foot behind New reply, by its first message or
  // the face of the step that stands for it.
  #waiting: { message: string; label: string; scroller: HTMLElement } | null = null;
  // Whether this opening offers Next unread, and whether that has been asked (header).
  #unreadSeat = false;
  #unreadAsked = false;
  // What the settlement's press does, one callback for each way it settles.
  #settlePress = {
    resolve: () => this.#settle(false),
    reopen: () => this.#settle(true),
  };

  constructor(
    commands: ThreadCommands,
    model: ThreadViewModel,
    options: { embedded?: { committed: () => Promise<void> } } = {},
  ) {
    this.#embedded = options.embedded ?? null;
    this.#latest = model;
    this.#quoted = createStateAtom(model.source);
    this.#commands = commands;
    // A rewrite of one of the user's messages (`message-edit.js`). Opening or closing
    // it paints at once, and its editor takes or gives back the focus in the same press,
    // so the paint hands no one on (`#paint`).
    this.#rewrites = threadRewrites({
      views: () =>
        this.#model.messages.flatMap(({ key }) => this.#handles.get(key) ?? []),
      paint: () => this.repaint({ placing: true }),
      // Its reply box where it stands, in the thread or where its container stands it.
      box: () => this.#reply?.input ?? null,
      home: () => this.node,
      // Opening a rewrite shows what the thread holds (held-news.js), and unfolds a
      // summary holding the message, since it opens to be seen.
      opening: (id) => {
        this.#showNews();
        const folded = this.#model.summaries.find(({ covers }) => covers.includes(id));
        if (folded) {
          this.#pendingReveal.push(folded.id);
          this.repaint({ placing: true });
        }
      },
    });
    // A press on a reply's reactions is the user acting in this thread, so what the
    // thread holds shows with it (held-news.js).
    this.#messageCommands = {
      ...commands,
      reaction: { ...commands.reaction, pressed: () => this.#showNews() },
      edit: this.#rewrites.edit,
    };
    this.node = document.createElement("div");
    this.#transcriptProps = {
      drawing: EMPTY_TRANSCRIPT,
      commands: { read: commands.read, reaction: this.#messageCommands.reaction },
    };
    this.#propsAtom = Atom.make(this.#props());
    if (!this.#embedded) {
      this.node.tabIndex = -1;
      this.node.classList.add("lf-page-thread", "lf-ring-overlay", "lf-ui");
      this.node.dataset.lfRuntime = ""; // readings/passages.js, leafSurface
      generatedElement(this.node);
      this.node.dataset.lfOffer = "";
    }
  }

  // What the container asks of the thread and where it stands its parts
  // (`ViewOutlets`), given before each presentation.
  setOutlets(outlets: ViewOutlets) {
    this.#outlets = outlets;
  }

  get model() {
    return this.#model;
  }

  // Local disclosure and draft changes repaint the complete received descriptor,
  // never feed a held presentation back into the news owner's input; `placing` where
  // the caller puts the user where they go itself.
  repaint({ placing = false }: { placing?: boolean } = {}) {
    if (this.#received) this.#paint(this.#received, placing);
  }

  // The seat owns placement, including while the card's outgoing pixels still fold
  // outside its Resolved disclosure. Landing and held news read that same placement.
  #foldedInto: HTMLDetailsElement | null = null;
  #retirement: Promise<unknown> | null = null;
  setFoldedInto(
    group: HTMLDetailsElement | null,
    retirement: Promise<unknown> | null = null,
  ) {
    this.#foldedInto = group;
    this.#retirement = retirement;
  }
  /** Resolves once the draw of the thread's messages this view last started has
   *  committed, as what reads the view after a presentation waits for (inline.js). */
  committed() {
    return this.#drawn;
  }

  #messageNode = (key: string) => this.#handles.get(key)?.node ?? null;

  #scroller() {
    return (this.#transcriptNode && this.#outlets.scroller?.(this.#transcriptNode)) ?? null;
  }

  get #fold() {
    return this.#foldedInto && !this.#foldedInto.open ? this.#foldedInto : null;
  }

  // The last of the thread a reader can see, after which its news grows: the last
  // node its transcript shows (transcript.js, `transcriptFoot`), and none while the
  // thread is folded. A card folded in its seat's Resolved disclosure draws nothing at all.
  get #foot() {
    return this.#fold ? null : transcriptFoot(this.#transcriptNode);
  }

  // What the thread draws after its messages that its settlement swaps: the reply box
  // while it stands open in the thread, not apart; none while the thread is folded,
  // where it does not show. A resolved card's Reopen stands where Resolve did, so
  // settling grows nothing else.
  get #settlementRow() {
    if (this.#fold) return null;
    return this.node.querySelector(THREAD_SAY_ROW);
  }

  ownsMessage(id: string) {
    return (
      this.#model.id === id || this.#model.messages.some((message) => message.id === id)
    );
  }

  // HeldNews compares readings; this owner decides whether their changed regions
  // would move visible words. Existing-message changes retain the hold. A pinned reply
  // can absorb growth at the thread's end, but cannot absorb changes above it or
  // settlement replacing the reply itself.
  newsMoves({ news, changed, folds, appendedAtEnd, footFold }: ThreadChange) {
    // Folded in its seat's closed Resolved disclosure, the card moves nothing as it
    // changes, and draws at once whatever its settlement does to the seat.
    if (this.#fold) return false;
    const pinned = pinnedReply(this.#reply?.node);
    // A floating card grows at one of its own edges: the one it does not hold
    // (`CardOutlets`, `endNewsMoves`; thread-preview.js, `keptLine`). That edge is the
    // card's alone, since it stands itself rather than in a flow its growth moves, so
    // no place its parts stand in says it.
    // News shows at once only where it changes the thread's end and the card says growth
    // there moves nothing the user is on (`endNewsMoves`). A change to the last message
    // is such news where the transcript, at its cap, follows it there, as its keeper
    // does for a reader it says stands at the end (`CardOutlets`, `standsAtEnd`). The
    // transcript's offset doesn't say that: a turn that grew in this task, as its
    // picture loaded, has carried the end past the reader before the keeper's next
    // reading takes them there. Anything else would move the messages being read, so it waits. A settlement keeps the editor it
    // interrupts, as every thread keeps its reply box.
    const { endNewsMoves, standsAtEnd } = this.#outlets;
    if (endNewsMoves) {
      if (news.settled) return false;
      const last = this.#model.messages.at(-1);
      const list = this.#transcriptNode;
      const follows =
        Boolean(list && list.scrollHeight > list.clientHeight + 0.5) &&
        Boolean(standsAtEnd?.());
      const atEnd =
        (!news.appended || appendedAtEnd) &&
        !news.summaries &&
        [...changed].every((key) => key === last?.key && follows) &&
        // An answer ending the step at the thread's end changes only the thread's
        // foot, as the answer's arrival does.
        (footFold || (!folds.messages.length && !folds.summaries.length));
      return growthIsSeen(this.node) && (!atEnd || endNewsMoves());
    }
    const followed = pinned && !news.settled ? this.#foot : null;
    return (
      transcriptNewsMoves(
        this.#transcriptNode,
        this.#model,
        this.#messageNode,
        { news, changed, folds, footFold },
        { followed },
      ) ||
      Boolean(news.settled && this.#settlementRow && growthIsSeen(this.#settlementRow))
    );
  }

  // Where a draw that took the user's place hands them on, until that draw commits: the
  // thread itself after a press that shows what it holds (`#showNews`), else its reply.
  // None where the paint's caller puts them itself (`repaint`'s `placing`), or where
  // the container stands the reply apart, since as one rewrite gives way to the next, a
  // landing in the panel's field would let go of the height its view holds for a
  // rewrite and take it again in the same press (panel/floating-panel.js, `holdThread`).
  #handOn: "thread" | "reply" | "close" | null = null;
  // Counts the paints, so only the latest's reading of its draw runs (`#paint`).
  #paints = 0;

  present(model: ThreadViewModel) {
    return this.#paint(model, false);
  }

  /** Reactive `ThreadCardProps` atom for a parent Effect UI view drawing
   *  `ThreadCardView` directly as a child (`embedded`). */
  get propsAtom(): Atom.Atom<ThreadCardProps> {
    return this.#propsAtom;
  }

  /** Declarative host attributes for `.lf-page-thread`. */
  hostAttrs() {
    return {
      id: this.#model.id,
      resolved: this.#model.resolved,
      attempt: this.#model.attempt || null,
      ariaLabel: `Thread, ${excerptWords(this.#model.name, LISTED_NAME)}`,
    };
  }

  /** Forward an event emitted by a parent-drawn `ThreadCardView` (`embedded`). */
  heard(event: ThreadCardEvent) {
    this.#heard(event);
  }

  /** Bind the `.lf-page-thread` element and its drawn `.lf-thread-transcript` when a
   *  parent Effect UI view draws `ThreadCardView` directly (`embedded`). */
  attach(node: HTMLDivElement) {
    this.node = node;
    const transcript = node.querySelector<HTMLElement>(
      ":scope > .lf-thread-view .lf-thread-transcript",
    );
    if (transcript) this.#transcriptNode = transcript;
    return transcript;
  }

  /** Focus stand-in when a redraw retires the focused control inside this thread.
   *  A fresh view's first paint keeps `#handOn` null so switching cards in a parent
   *  chrome root leaves focus placement to the parent's `HtmlCommand.focus`. */
  standIn() {
    return this.#handOn === "close"
      ? this.node.querySelector(".lf-margin-preview-close")
      : this.#handOn === "thread"
        ? this.node
        : this.#handOn === "reply" &&
          landInThread(this.node.querySelector(SAY_BOX) ?? this.node);
  }

  #paint(model: ThreadViewModel, placing = false) {
    const prior = this.#received ? this.#model : null;
    this.#received = model;
    // Where the container stands the thread's parts (`ViewOutlets`).
    const { [drawThreadHead]: drawHead, line, reply, scroller } = this.#outlets;
    // A margin card's head line, which the view draws with the thread's parts among
    // the card's own (`CardOutlets`, `line`).
    const inLine = line?.() ?? null;
    // Whether the container gives the thread a head line, outside it or in it.
    const lined = Boolean(drawHead || inLine);
    const replyApart = Boolean(reply?.outlet);
    // The view mounts as the thread is first presented, once the container has said
    // where its parts stand: whether its head line stands in the thread decides where
    // the transcript stands, and the transcript's element, which the container's box
    // that scrolls it may be, is drawn once (`ThreadOutlets`, `scroller`).
    if (!this.#embedded && !this.#view) {
      this.#viewProps = {
        ...this.#emptyView(),
        line: inLine,
        scrolls: Boolean(scroller),
      };
      // A draw that takes away the control the user is on hands them on (`#handOn`),
      // which is the card's own act and one the list holding the card defers to.
      documentRuntimeFor(this.node.ownerDocument).registry.set(
        this.#propsAtom,
        this.#props(),
      );
      this.#view = mountChrome(ThreadCardView, this.node, this.#propsAtom, {
        onEmit: (event) => this.#heard(event),
        keep: { standIns: [() => this.standIn()] },
      });
      // The transcript's element, which the view drew as it mounted.
      this.#transcriptNode = this.node.querySelector<HTMLElement>(
        ":scope > .lf-thread-view .lf-thread-transcript",
      );
    }
    // Capture the current words only when news starts waiting, before its update
    // removes a receipt. This allocation lives with the held view, not its reading.
    if (!lined && model.news && !prior?.news)
      this.#retainHeaderSlot({ observe: false });
    const hidingStep = Boolean(
      prior &&
      inLine &&
      inLine.count < 2 &&
      focused(readAtom)?.matches(".lf-margin-preview-step"),
    );
    if (hidingStep) this.#handOn = "close";
    else if (this.#handOn !== "thread")
      this.#handOn = prior === null || placing || replyApart ? null : "reply";
    this.#model = model;
    const change = prior && scroller ? threadChange(prior, model) : null;
    const box = this.#scroller();
    if (this.#followed && lastTurn(model) !== this.#followed.turn)
      this.#followed = null;
    if (change?.answers && box)
      this.#unfitted = {
        answer: change.answers,
        before: this.#unfitted?.before ?? {
          extent: box.scrollHeight,
          limit: scrollLimit(box),
        },
      };
    // Whether the box holds New reply at its foot, which a fade there leaves whole.
    if (box) keeps(box, "data-lf-awaits", this.#waiting ? "" : null);
    // Where the notice and the settlement stand:
    // - where the container gives the thread a head line, on that line, with
    //   the thread's facts after its title: in the floating panel's view, and before a
    //   margin card's Previous and Next (the user's choices, 16 October).
    // - elsewhere, the head's controls row, which reserves the room of one icon control
    //   (shadow.css, `--lf-thread-action-room`) beside the first message's own
    //   controls, and the notice beside the first message's head. A foot row of its own
    //   drew resolved threads unlike open ones.
    // Its id names the surface too (`drawnThreadId`).
    if (!this.#embedded) {
      const host = this.hostAttrs();
      keeps(this.node, "data-lf-thread", host.id);
      keeps(this.node, "data-lf-resolved", host.resolved ? "" : null);
      keeps(this.node, "data-lf-attempt", host.attempt);
      // A card is itself where a send or a walk stands the user, so it carries the
      // thread's name, cut short: an untitled thread's name is its first message, which
      // the card reads next, and said whole in the name it was heard twice.
      keeps(this.node, "role", "group");
      keeps(this.node, "aria-label", host.ariaLabel);
      // A thread whose reply stands elsewhere ends with its messages, so it grows only at
      // its foot, the growing tail of the region holding it, as the panel's view is
      // (tests/shift_watch.js).
      keeps(this.node, "data-lf-append-tail", replyApart ? "" : null);
    }
    const settlement = model.settlement
      ? settlementProps(model, model.settlement, this.#settlePress)
      : null;
    this.#reply ??= this.#createReply(model);
    // The words the thread is about, read with the rest of what this paint draws, and
    // again as the page changes without one (`#followQuote`). The paint reads them once
    // and follows nothing; the follower then reads the thread this paint drew, so its
    // reading matches the paint's and draws nothing more.
    this.#quote = quoteReading(readAtom, model.source);
    this.#quoted.set(model.source);
    this.#quoteEffect ??= this.#followQuote();
    const unread = this.#unreadSeat ? model.source.unread.length > 0 : null;
    drawHead?.({
      resolved: model.resolved,
      news: model.news ?? null,
      settlement,
      unread,
    });
    this.#viewProps = {
      line: inLine,
      scrolls: Boolean(scroller),
      ...this.#quoteProps(),
      news: drawHead ? null : (model.news ?? null),
      newsHeader: this.#newsHeader,
      settlement: drawHead ? null : settlement,
      unread: inLine ? unread : null,
      reply: replyApart ? null : this.#reply.node,
    };
    const revealed = [
      ...this.#pendingReveal.splice(0),
      ...visibleNewSummaries(
        prior?.summaries,
        model.summaries,
        model.messages,
        this.#messageNode,
      ),
    ];
    if (revealed.length)
      this.#reveal = { ids: revealed, seq: ++this.#revealSeq };
    const wanted = new Set(model.messages.map((message) => message.key));
    for (const [key, handle] of this.#handles)
      if (!wanted.has(key)) handle.retire();
    const arrived = prior !== null;
    const messages = model.messages
      .filter((message) => !message.progress)
      .map((message) => {
        let handle = this.#handles.get(message.key);
        if (!handle) {
          handle = new MessageHandle(this.#messageCommands, {
            committed: () => this.committed(),
          });
          this.#handles.set(message.key, handle);
        }
        return handle.present(message, { arrived });
      });
    const drawing: TranscriptDrawing = {
      kind: "transcript",
      messages,
      steps: model.messages.filter((message) => message.progress),
      summaries: model.summaries,
      working: model.working,
      awaited: this.#waiting ? { label: this.#waiting.label } : null,
      surface: model.surface,
      arrived,
      animates: motionPlays(),
      reveal: this.#reveal,
    };
    this.#unfold.note(
      drawing,
      this.#transcriptNode,
      Boolean(this.#outlets.scroller) &&
        arrived &&
        !(prior.news && !model.news) &&
        readingIsContinuous(),
    );
    this.#transcriptProps = {
      drawing,
      commands: this.#transcriptProps.commands,
    };
    const draw = this.#drawView();
    setChildren(this.replyOutlet, replyApart ? [this.#reply.node] : []);
    // What reads the transcript this paint changes waits for its draw, a microtask later
    // (transcript.js): the room the first header leaves held news, and the user's place.
    // Only the latest paint's reading runs, since each reads the document every paint
    // before it leaves.
    const painted = ++this.#paints;
    void draw.then(() => {
      if (painted !== this.#paints || !this.#received) return;
      this.#handOn = null;
      if (!lined && this.#model.news)
        measure(this.node, () => this.#retainHeaderSlot());
      else this.#releaseHeaderSlot();
      // In-flow page seats draw arrivals at settled height immediately so scroll
      // anchoring and send landings keep the page still; cancel any reply-row shrink too.
      if (!this.#outlets.scroller) this.#reply?.cancelShrink();
    });
    return this.node;
  }

  // Whether an answer to the user's turn is the thread's to place: one not yet fitted,
  // or one New reply stands for (the header).
  get answering() {
    return Boolean(this.#unfitted || this.#waiting);
  }

  // A box following its end asks this as the end moves, with how the box stood before
  // the move: whether the thread places that end itself. It does while an answer to the
  // user's turn is its to place (`answering`), and again once an answer the end followed
  // into sight grows, as when a picture in it loads, since the same rule decides whether
  // the end follows that growth or New reply stands for it (`#fitAnswer`). A move that
  // only changes the box's room, as a reply being typed does, is the box's.
  placesEnd(before: { extent: number; limit: number }) {
    if (this.answering) return true;
    const answer = this.#followed;
    const scroller = this.#scroller();
    if (!answer || !scroller || scroller.scrollHeight <= before.extent + 0.5)
      return false;
    this.#followed = null;
    this.#unfitted = { answer, before };
    this.#fitAnswer();
    return true;
  }

  // The container has stood the thread where it draws it: its scroller at its size, and
  // a new opening landed where it shows first. What the thread reads of them waits for
  // this (the header). The promise it gives resolves once the thread has fitted its
  // answer and started or dropped an arriving turn's unfold, which changes the
  // thread's height after the container measured it.
  settled(): Promise<void> {
    // The transcript stands at its settled height once its latest draw has committed
    // (transcript.js), so `#fitAnswer` and any container fit read true layout before
    // unfolding a single fitting tail turn.
    const settle = (drawn: Promise<unknown>): Promise<void> =>
      drawn.then(() => {
        const latest = this.committed();
        if (drawn !== latest) return settle(latest);
        this.#fitAnswer();
        const scroller = this.#scroller();
        if (scroller && !this.#waiting && scrollLimit(scroller) <= 0.5) {
          this.#unfold.play(this.#transcriptNode, this.#messageNode);
          this.#reply?.playShrink();
        } else {
          this.#unfold.drop();
          this.#reply?.cancelShrink();
        }
      });
    const fitted = settle(this.committed());
    const { [drawThreadHead]: drawHead, line } = this.#outlets;
    if (this.#unreadAsked || (!drawHead && !line)) return fitted;
    this.#unreadAsked = true;
    this.#commands.read.afterPass(() => {
      if (!this.#received) return;
      this.#unreadSeat =
        (threadNamed(this.#model.key, readAtom(threadStateAtom))?.unread.length ?? 0) >
        0;
      if (this.#unreadSeat) this.repaint();
    });
    return fitted;
  }

  // The props the view draws from (thread-view.js): what this view last set, and what
  // the transcript last gave it.
  #props(): ThreadCardProps {
    return {
      ...(this.#viewProps ?? this.#emptyView()),
      transcript: this.#transcriptProps,
    };
  }

  #emptyView() {
    return {
      line: null,
      scrolls: false,
      ...this.#quoteProps(),
      news: null,
      newsHeader: null,
      settlement: null,
      unread: null,
      reply: null,
    };
  }

  // Draws the view again, and gives that draw's promise.
  #drawView() {
    if (!this.#embedded && !this.#view) return Promise.resolve();
    documentRuntimeFor(this.node.ownerDocument).registry.set(
      this.#propsAtom,
      this.#props(),
    );
    const draw = this.#embedded ? this.#embedded.committed() : this.#view!.committed();
    this.#drawn = draw;
    return draw;
  }

  // What the view tells this one: a press on its parts, and its transcript's events.
  #heard(event: ThreadCardEvent) {
    switch (event._tag) {
      case "EmittedTranscript":
        switch (event.event._tag) {
          case "RequestedEdit":
            this.#handles.get(event.event.key)?.openEdit();
            return;
          case "RequestedTodo":
            void this.#messageCommands.showTodo(event.event.todo);
            return;
          case "PickedReaction":
            pickReaction(
              this.#messageCommands,
              this.#handles.get(event.event.key),
              event.event.emoji,
            );
            return;
          case "PressedNewReply":
            this.#showAnswer();
        }
        return;
      case "RequestedFirstUnread":
        void this.#commands.read.firstUnread(this.#model.key);
        return;
      case "RequestedJump":
        this.#jump(event.to);
        return;
      case "RequestedStep":
        this.#outlets.onStep?.(event.delta);
        return;
      case "RequestedOpenInPanel":
        this.#outlets.onOpenInPanel?.();
        return;
      case "RequestedDismiss":
        this.#outlets.onDismiss?.();
    }
  }

  #jump(to: "start" | "end") {
    const box = this.#scroller();
    if (!box) return;
    focusDestination(wholeThread(this.node), "move");
    if (to === "end") scrollToEnd(box, "smooth");
    else glideTo(box, 0);
  }

  #answerNode(key: string) {
    return key.startsWith(FACE)
      ? this.#transcriptNode?.querySelector(
          `${WORKING}[data-lf-face="${CSS.escape(key.slice(FACE.length))}"]`,
        ) ?? null
      : this.#messageNode(key);
  }

  // Read where the box stands at its size, after layout and before the frame is shown.
  #fitAnswer() {
    const unfitted = this.#unfitted;
    this.#unfitted = null;
    const scroller = this.#scroller();
    const transcript = this.#transcriptNode;
    if (!unfitted || !scroller || !transcript) return;
    const { answer, before } = unfitted;
    const turn = this.#messageNode(answer.turn);
    if (!turn) return;
    const working: NodeListOf<HTMLElement> = transcript.querySelectorAll(WORKING);
    const work = [...working].find((node) => renderedOrder(turn, node) < 0);
    const message = answer.reply ?? (work ? FACE + work.dataset.lfFace : null);
    if (!message) return;
    const waiting = this.#waiting;
    // An answer folding the work before it into less room moves nothing either, though
    // it takes over a New message the work left waiting. Its later growth is placed again
    // too, as a followed answer's is (`placesEnd`).
    if (!waiting && scroller.scrollHeight <= before.extent + 0.5) {
      this.#followed = answer;
      return;
    }
    // A reader whose wheel or key has the box scrolling stands where it takes them
    // (header), though the box hasn't moved yet: the browser applies that scroll a frame
    // or more after the input, and a write of the box meanwhile cancels it. The delayed
    // write below asks again, for an input made since, and stands back where the box no
    // longer stands where this read it: the browser can apply a wheel's scroll before the
    // page hears the wheel or the scroll, as it does for macOS's precise wheels.
    // A glide this placement set going toward the end, which a growth arriving before
    // it lands finds under way, still stands the user there: where the box stands is
    // where it is headed (`scrollGoal`).
    const stood = scrollGoal(scroller);
    const atEnd = !readerScrolls(scroller) && before.limit - stood <= SCROLL_SLACK;
    // How far the box can scroll the turn up toward its top edge: to that edge's
    // padding, but no further than back to the box's start, since a first message pulls
    // its band into that padding (surfaces.css) and stands in sight there.
    const pad = Number.parseFloat(getComputedStyle(scroller).paddingTop);
    const from = () =>
      Math.max(
        turn.getBoundingClientRect().top - scroller.getBoundingClientRect().top - pad,
        -scroller.scrollTop,
      );
    if (
      !waiting &&
      atEnd &&
      scroller.scrollHeight - scroller.scrollTop - from() <= scroller.clientHeight
    ) {
      scrollToEnd(scroller, "smooth");
      this.#followed = answer;
      return;
    }
    const next = {
      message,
      label: answer.reply ? "New reply" : "New message",
      scroller,
    };
    if (waiting?.message === next.message) return;
    this.#stopWaiting();
    this.#waiting = next;
    scroller.addEventListener("scroll", this.#sawAnswer, { passive: true });
    // New reply joins the box, whose children other observers watch, so it is drawn in
    // the next frame, after the transcript is drawn.
    nextRender(() => {
      if (this.#waiting !== next) return;
      // Whether the reader still stands where the fit read them, read before the draw
      // that brings New reply: no input comes between that draw and its commit, while
      // what other code changes as New reply joins, as a message above it growing and
      // the box anchoring its scroll to it, is the glide's to follow.
      const glides =
        !waiting &&
        atEnd &&
        turn.isConnected &&
        !readerScrolls(scroller) &&
        scrollGoal(scroller) === stood;
      this.repaint();
      if (!glides) return;
      // New reply stands in the transcript once that draw has committed (transcript.js),
      // and the glide reads its ground.
      void this.committed().then(() => {
        if (this.#waiting !== next || !turn.isConnected) return;
        // The user's turn stands wholly in sight, between the box's top edge and New
        // reply's ground, its head first where it is taller than that, read where the
        // box is headed, New reply stuck at its foot, through the box's transforms. The
        // box glides there, as it glides to the end, and reads the turn again at each
        // frame (dom/scrolling.js, `glideBy`), so a transcript that changes above the
        // turn meanwhile still leaves it in sight.
        glideBy(scroller, () => {
          if (!turn.isConnected) return null;
          const scale = scrollAxes(scroller).y.y;
          const foot = this.node.querySelector(".lf-awaited")?.getBoundingClientRect();
          const below = foot ? turn.getBoundingClientRect().bottom - foot.top : 0;
          return scale
            ? carried(turn, scroller, Math.min(Math.max(below, 0), from()) / scale)
            : 0;
        });
      });
    });
  }

  #stopWaiting() {
    this.#waiting?.scroller.removeEventListener("scroll", this.#sawAnswer);
    this.#waiting = null;
  }

  // Shows the answer waiting past the box's foot: its start comes into sight. The press
  // that took New reply away leaves the user on the thread, as showing a thread's held
  // news does.
  #showAnswer = () => {
    const waiting = this.#waiting;
    if (!waiting) return;
    focusDestination(wholeThread(this.node), "move");
    this.#stopWaiting();
    this.repaint();
    const node = this.#answerNode(waiting.message);
    if (node) scrollIntoView(node, { block: "start" });
  };

  // Scrolling the answer's start into sight above New reply takes New reply away, the
  // box keeping its height. A scroll Leaf makes, as keeping the box's foot beside a
  // growing field (dom/scrolling.js, `keepFoot`), is not the user going there.
  #sawAnswer = () => {
    const waiting = this.#waiting;
    if (!waiting || !browserScrolls(waiting.scroller)) return;
    const node = this.#answerNode(waiting.message);
    const press = this.node.querySelector(".lf-new-reply");
    if (!node || !press) return;
    // Focusing New reply can scroll this box to reveal the press. That scroll must not
    // remove the focused press before its Enter can activate it.
    if (press === focused(readAtom)) return;
    const start = node.firstElementChild ?? node;
    const foot = press.parentElement ?? press;
    if (start.getBoundingClientRect().top >= foot.getBoundingClientRect().top) return;
    this.#stopWaiting();
    this.repaint();
  };

  #releaseHeaderSlot() {
    if (this.#observedHeader) this.#sizes.unobserve(this.#observedHeader);
    this.#observedHeader = null;
    this.#releaseHeaderItems();
    this.#placeNotice(null);
  }

  // The notice's readings go to the view, which draws them with the notice; a paint
  // under way draws them with the rest of what it sets.
  #placeNotice(header: NewsHeader | null) {
    const was = this.#newsHeader;
    if (
      was === header ||
      (was &&
        header &&
        was.start === header.start &&
        was.end === header.end &&
        was.room === header.room)
    )
      return;
    this.#newsHeader = header;
    if (!this.#viewProps) return;
    this.#viewProps = { ...this.#viewProps, newsHeader: header };
    void this.#drawView();
  }

  #releaseHeaderItems() {
    for (const { node } of this.#headerSlot?.items ?? []) {
      node.classList.toggle("lf-held-header-item", false);
      node.style.removeProperty("--lf-held-header-width");
    }
    this.#headerSlot = null;
  }

  #retainHeaderSlot({ observe = true } = {}) {
    const news = this.#model.news;
    if (observe && !news) {
      this.#releaseHeaderSlot();
      return;
    }
    const content = this.node.querySelector(CONTENT);
    const first = content?.querySelector(
      ":scope > .lf-thread-transcript > :nth-child(1 of .lf-msg, .lf-thread-checkpoint)",
    );
    const header: HTMLElement | null | undefined =
      first?.querySelector(":scope > .lf-summary-checkpoint > .lf-summary-header") ??
      first?.querySelector(":scope > .lf-msg-head");
    if (!header) {
      this.#releaseHeaderSlot();
      return;
    }
    const box = header.getBoundingClientRect();
    if (!box.width) return;
    const allocates = header.classList.contains("lf-msg-head");
    if (observe && this.#observedHeader !== header) {
      if (this.#observedHeader) this.#sizes.unobserve(this.#observedHeader);
      this.#sizes.observe(header);
      this.#observedHeader = header;
    }
    let slot = this.#headerSlot;
    if (!slot || slot.header !== header || slot.boxWidth !== box.width || !news) {
      // A new width is a user reflow. Read its unconstrained allocation on an
      // invisible copy, without transient writes to real words.
      const resizing = allocates && slot?.header === header;
      let reading = header;
      if (resizing) {
        reading = header.cloneNode(true);
        Object.assign(reading.style, {
          position: "absolute",
          visibility: "hidden",
          inlineSize: layoutPx(box.width),
          margin: "0",
          anchorName: "none",
        });
        for (const node of words(reading)) {
          node.classList.toggle("lf-held-header-item", false);
          node.style.removeProperty("--lf-held-header-width");
        }
        header.after(reading);
      } else this.#releaseHeaderItems();
      const originals = words(header)[Symbol.iterator]();
      const items = [];
      for (const measured of words(reading)) {
        const original = originals.next();
        if (original.done) break;
        items.push({
          node: original.value,
          width: measured.getBoundingClientRect().width,
        });
      }
      if (resizing) reading.remove();
      slot = { header, items, boxWidth: box.width, held: observe };
      this.#headerSlot = slot;
      for (const { node, width } of allocates ? items : []) {
        // Keep the author's current width before the first held render, while
        // its receipt can still take unused room on that first presentation.
        if (!observe && node.classList.contains("lf-msg-meta")) continue;
        node.classList.toggle("lf-held-header-item", true);
        node.style.setProperty("--lf-held-header-width", layoutPx(width));
      }
    }
    if (observe && !slot.held) {
      for (const item of allocates ? slot.items : []) {
        if (item.node.classList.contains("lf-msg-meta"))
          item.width = Math.max(item.width, item.node.getBoundingClientRect().width);
        item.node.classList.toggle("lf-held-header-item", true);
        item.node.style.setProperty("--lf-held-header-width", layoutPx(item.width));
      }
      slot.held = true;
    }
    // The notice's readings are lengths from the header's start: where the words end,
    // which the notice starts after, and where the header's line stops showing, which
    // it stops before (surfaces.css, `.lf-thread-content > .lf-thread-news`). While
    // news stands, the notice holds the room of the widest count it says, so later news
    // never narrows or widens it under the pointer.
    const right = Math.max(
      box.left,
      ...slot.items.map(({ node }) => node.getBoundingClientRect().right),
    );
    const shown = news ? shownRect(header, new Map()) : null;
    this.#placeNotice({
      start: layoutPx(right - box.left),
      end: shown ? layoutPx(Math.max(0, shown.right - box.left)) : null,
      room: Boolean(news),
    });
  }

  // The words the thread is about, over its to-dos and messages, where its container
  // asks for them or the page leaves them unmarked (`ThreadOutlets`, `quote`), in three
  // lines: where they still stand on the page, the container's way there goes to
  // them; where they no longer do, as for a thread a revision detached from its
  // passage, the quotation the thread kept is all that is left of them, so the label
  // over them opens the whole of it, standing above the words it grows so the press
  // never moves itself. The quote's status word leads its words, so the three lines
  // never cut it. The label takes a press only where three lines cut the words, which
  // the view measures (thread-view.js, `quoteView`), and the quote stays whole while
  // the view stands. Where the words stand is read from the page, which the thread's
  // pass reads again after drawing (presentation.js, `readTargets`) and a data refresh
  // changes without changing the thread, so the quote follows that reading by an effect
  // of its own, as well as the thread.
  // The quote follows the page and where its words stand on it, read again as either
  // changes without a paint, as a data refresh or the words' removal does. A paint reads
  // the quote itself (`#paint`), so a reading that says what the paint drew draws
  // nothing, and a publication draws the view once.
  #followQuote() {
    const quoteAtom = Atom.make((get) => quoteReading(get, get(this.#quoted.atom)));
    return documentRuntime.registry.subscribe(quoteAtom, (quote) => {
      if (JSON.stringify(quote) === JSON.stringify(this.#quote)) return;
      this.#quote = quote;
      if (!this.#viewProps) return;
      this.#viewProps = { ...this.#viewProps, ...this.#quoteProps() };
      void this.#drawView();
    });
  }

  #quoteProps() {
    const quote = this.#quote;
    return {
      quote,
      quoteShown: Boolean(quote && (this.#outlets.quote || quote.unmarked)),
      quoteTrail: Boolean(this.#outlets.quote),
      quoteId: this.#quoteId,
    };
  }

  // What the thread holds, shown by a press on one of its controls. Where showing it
  // takes the pressed control away, as a held settlement does Resolve, the press leaves
  // the user on the thread's title.
  #showNews() {
    if (!this.#model.news) return;
    this.#handOn = "thread";
    this.#model.news.open();
  }

  // A press means what its control drew, Reopen where it drew the thread `resolved`,
  // even where a newer reading has yet to draw, and shows what the thread holds; where
  // the thread already stands as the press means, as one resolved elsewhere whose news
  // waits, it sends nothing (actions.js, `setResolved`).
  #settle = (resolved: boolean) => {
    const model = this.#model;
    const { landing } = this.#outlets;
    this.#showNews();
    if (!resolved) dismissReply(model.key);
    void settleThread({
      parent: () => this.#model.id,
      key: model.key,
      resolved,
      // Where the container says a settlement takes the user, as the floating panel
      // moves on to the next thread and a margin card to the next at its passage, else
      // closes onto it (`ThreadOutlets`, `landing`), else the thread's own.
      prepareLanding: () => landing?.(resolved) ?? this.#prepareThreadLanding(),
      ...this.#commands.settlement,
    }).catch(() => {});
  };

  // Reopening lands in the reply on every card, even as the view keeps the pressed
  // button, wherever the thread stands its reply box and its settlement, as the
  // floating panel stands them apart. A page thread also moves into or out of its
  // seat's Resolved disclosure (inline.js), so keep its destination in view once the
  // departing pixels finish.
  #prepareThreadLanding = () => {
    const reopening = this.#model.resolved;
    const head =
      this.#outlets[drawThreadHead] && threadPart(wholeThread(this.node), "controls");
    const press =
      head &&
      focused(readAtom)?.closest(
        ".lf-thread-news, .lf-next-unread, .lf-resolve, .lf-reopen",
      );
    const apart =
      press && head?.contains(press) ? [this.replyOutlet, press] : [this.replyOutlet];
    const mayLand = retainUserIntent({
      source:
        [this.node, ...apart].find((at) => currentLocationIn(readAtom, at)) ??
        this.node,
      available: () => this.node.isConnected,
    });
    return async () => {
      // The summary is semantically available at once, but a long departing card
      // still puts it below the viewport. Keep this gesture's original authority
      // while its pixels leave; a later user move still vetoes the landing.
      await this.#retirement?.catch(() => {});
      const place = this.#fold?.querySelector(":scope > summary") ?? this.node;
      const places = [place, ...apart];
      if (!mayLand() || !places.some((at) => currentLocationIn(readAtom, at)))
        return false;
      if (reopening) landInThread(this.#reply?.input ?? this.node);
      // A floating card stands itself (`CardOutlets`, `endNewsMoves`), so landing in
      // it scrolls nothing into view.
      const control = focused(readAtom);
      if (!this.#outlets.endNewsMoves && control) scrollThreadIntoView(place, control);
      return true;
    };
  };

  // Every thread keeps its reply box. A resolved thread's says that a reply reopens it
  // (events.md), as the floating panel's field does.
  #createReply(model: ThreadViewModel) {
    const commands = this.#commands.reply;
    const { hint, hintParts, hintLead, enters, ...options } =
      this.#outlets.reply?.options ?? {};
    // The box's empty words say the thread as this view draws it, held news included,
    // so they change with its settlement and notice, when the user shows the news, and
    // not before. `set #model` syncs the box with each reading the thread draws.
    const drawn = (): DrawnThread => {
      const { resolved, resolvedBy, attention } = this.#latest;
      return { resolved, resolvedBy, attention };
    };
    return createReplyView(
      model.key,
      {
        ...commands,
        actions: {
          ...commands.actions,
          reply: (key, text, options) => {
            // The user's turn takes New reply away, with the paint it brings.
            const stood = this.#waiting;
            this.#stopWaiting();
            const flight = commands.actions.reply(key, text, options);
            if (!flight && stood) this.repaint();
            return flight;
          },
        },
      },
      {
        hint: hint
          ? () => hint(drawn())
          : () => (drawn().resolved ? REOPEN_HINT : REPLY_HINT),
        ...(hintParts && { hintParts: () => hintParts(drawn()) }),
        ...(hintLead && { hintLead: () => hintLead(drawn()) }),
        ...(enters && { enters: () => enters(drawn()) }),
        // A container says what the box reads and how a send lands there, as a margin
        // card moves with the send it presents (`ThreadOutlets`, `reply`).
        ...options,
        editLast: this.#rewrites.editLast,
      },
    );
  }

  commit() {
    const wanted = new Set(this.#model.messages.map((message) => message.key));
    for (const [key, handle] of this.#handles)
      if (!wanted.has(key)) {
        handle.retire();
        this.#handles.delete(key);
      }
  }

  retire() {
    this.#unfold.retire();
    for (const handle of this.#handles.values()) handle.retire();
  }

  // The thread leaves this view's seat for another surface (replies.js, `release`).
  releaseReply() {
    this.#reply?.release();
  }

  dispose() {
    this.#stopWaiting();
    this.#received = null;
    this.#sizes.disconnect();
    this.#releaseHeaderSlot();
    this.#quoteEffect?.();
    this.#quoteEffect = null;
    this.#quoted.dispose();
    this.retire();
    this.#view?.close();
    this.#view = null;
    this.#reply?.dispose();
    this.#reply = null;
  }
}
