/* The reading every surface draws a thread from (`threadReading`), and how a thread's
   card stands on each surface. A widget's outlet, the margin and the floating panel's
   view each draw a thread card (card.ts), whose view (thread-view.js) draws the thread
   from that reading and what its transcript gives it.

   Every surface uses the same metadata, transcript, message and reply vocabulary.
   Containers own navigation and placement, including whether their transcript scrolls;
   shadow.css owns the conversation's appearance through widget shadow boundaries.
   Conversation flow stays inside a content region, except where a container's head line
   stands in the thread (thread-view.js, `HeadLine`). Thread controls stay outside
   message and summary folds.
   The transcript draws each complete message (transcript.js), so no container
   extracts or reparents its header.
   Where the container gives no head line, the view draws the notice and `.lf-thread-controls`
   as siblings anchored to the first header (surfaces.css, `.lf-thread-controls`).

   Each surface places the thread's controls and chooses where a send and a resolution
   land (card.ts, the header). The panel draws the thread's held news, resolution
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

   Immutable descriptors contain generated presentation only. Retained native editors
   and widgets in messages keep their mechanical lifetime outside those values. The card
   draws its messages as every reader of a whole thread does, folds and working message
   included (transcript.js), around them its head's controls and its reply box, which
   the panel stands apart. Surfaces receive whole-thread geometry readings rather than
   descendant nodes. The reading is one for every surface (`threadReading`); the card
   names its surface to read tracking (transcript.js).

   A container whose head line holds a place for it offers Next unread there, which
   goes to the thread's first reply not yet read, a fold or the scroller's edge perhaps
   hiding it, as `g u` goes to the page's (read.js). Whether this opening of the thread
   offers it is decided once the surface has landed the opening and a pass of read
   tracking has read what it shows whole: it does where a reply still stands
   unread. Once none is left the press leaves the line (`display: none`, surfaces.css)
   so the title reclaims the room; the presses after it stay put on a single-row head. Until then, and where every reply
   showed whole, nothing stands there. Replies arriving later need none: New reply leads to one
   the user waits for, and the thread's notice to news it holds. Rejected: deciding as
   the view first drew, which offered Next unread for the moment before the opening read
   a short reply.

   A surface whose box scrolls the thread's messages, the floating panel's view or a
   margin card's capped transcript, owns the box and the edge it holds still, and says
   when the box stands at its size (card.ts, `CardWork`). The agent's answer to the user's own last turn, work under way
   included, may then have arrived past the box's foot. Where the user
   stood at the box's end and their turn and the answer together fit in the box, its end
   follows the answer into sight. Otherwise New reply stands at
   the box's foot until a press on it, or the user scrolling there, shows the answer, or
   they send another turn, and a user who stood at the end keeps their turn wholly in
   sight above the press, its head included. A user whose wheel, finger or key has the
   box scrolling as the answer arrives stands wherever that scroll takes them, though the
   browser has yet to move the box (dom/arrivals.js, `readerScrolls`), or has moved it
   before the page heard the input, as it does for macOS's precise wheels. Until then
   the answer is this thread's to place (`answering`), and a box that follows its end,
   as a card's transcript does (margin-card.js), leaves it be. An answer the end
   followed into sight that grows afterwards, as a picture in it loads, is placed again
   by the same rule (`placesEnd`). The user chose New reply for the panel, and the rest
   of the floating panel's growth with it (panel/panel.js, which records it); the
   margin card takes it too, so one mechanism serves both, and that mechanism's rule at
   its end, under the user's request for one thread view (margin-card.js).

   On a surface with its own scroller, once the card has fitted any pending answer against the transcript's settled height, a single new
   last row (message or working face) unfolds from collapsed height (`unfoldBlock`,
   dom/motion.js) when the scroller does not overflow (`scrollLimit <= 0.5`), New reply
   is not waiting, the paint is not revealing held news, and reading is continuous
   (`readingIsContinuous()`). When the scroller overflows or New reply is waiting, the
   unfold is dropped and any reply-row shrink animation is cancelled so scroll position
   moves one way. In-flow page seats (no `scroller`) draw arrivals and clear their reply
   box at settled height immediately so scroll anchoring and window-foot send landings
   hold the page still.

   Two jumps stand over that box, presses that take it to the messages' start or end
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
import { Atom, Equal } from "/vendor/effect-ui.js";
import { turns, threadKey } from "../../state/thread/model.js";
import { agentAtom } from "../../state/semantic-state.js";
import { authoredTitleAtom } from "../../state/page-source.js";
import { threadNamed, threadStateAtom } from "./state.js";
import {
  anchorPlaceWith,
  goneLabel,
  movedOff,
  messageReading,
  threadName,
  threadPassage,
} from "./messages.js";
import { changeResolution } from "./folding.js";
import { answeredInWords } from "../questions/model.js";
import {
  threadLeading,
  inHand,
  ownTaskWord,
  workflowWord,
  hasWorkflowLine,
} from "./workflow.js";
import { leafSays } from "../../base/voice.js";
import { type AtomRead } from "../../base/state-atom.js";
import type { ResolutionProps } from "./thread-head.js";
import { partTrail, placedThread } from "./placement.js";
import { addressableLabelWith } from "../../readings/addressable-names.js";
import { quoteRepeats, standsIn } from "../../readings/anchor-resolution.js";
import { inlineOfSegments } from "../../readings/passages.js";
import { inlineText, joinInline } from "../../lib/inline.js";
import type { Immutable } from "../../base/snapshot.js";
import type { Said } from "../../base/voice.js";
import type { Workflow } from "../../../types/domain.js";
import type { MessageCommands } from "./messages.js";
import type { ReplyCommands } from "./replies.js";
import type { createReadTracking } from "./read.js";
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
  resolved: boolean;
  leading: ReturnType<typeof threadLeading>;
  resolvedBy: string;
  resolution: { kind: "resolve" | "reopen"; word: string; label: string };
  summaries: ThreadRecord["summaries"];
  messages: readonly MessageReading[];
  working: WorkingMessage | null;
  source: ThreadRecord;
};

// What a thread says of the words it is about: where they stand, the words, whether they
// still stand on the page, and a status word, in Leaf's voice, where the page no longer
// reads as the quote does: a revision took the words out of the active revision, which
// may not be the revision shown, where they can still stand; they can't be found on the
// page; they come from earlier data; or they have changed, so the thread stands on what
// held them (`resolveAnchor`'s fallback for words it doesn't place once). An element a
// revision took away is named as it was while it stood (`goneLabel`). Words the page
// shows more than once, with no context to pick a copy, have no status: they are on the
// page, and the thread stands on their section, or in Threads where it names none. A
// thread draws it where its surface stands away from the words, as the floating panel's
// view does (card.ts), and wherever the page leaves it unmarked (`unmarked`), since then
// no surface's place beside the words shows them. The status is a word over the
// quote because a finger never reads a title.
// Where the words still stand, `trail` names the headings over them (`partTrail`), else
// the page's title, where no heading stands over them: a label of quoted words with no
// place of their own, and the head's title for any other.
// A view reading it through `get` follows the page as it is presented and where
// placement puts the thread, through the readers it reads them by.
export function quoteReading(get: AtomRead, thread: ThreadRecord) {
  const quoted = threadPassage(thread);
  const gone = goneLabel(thread);
  const place = anchorPlaceWith(get, quoted, thread.root.about, gone);
  const words = quoted?.quote ?? "";
  if (!place && !words) return null;
  const placement = placedThread(get, thread.id);
  const anchored = Boolean(thread.anchor ?? thread.root.anchor);
  const detached = anchored && (!thread.anchor || placement == null);
  // A revision or a reply that moved the thread off what it is about left it on its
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
      ? leafSays("Not on the page now")
      : repeated
        ? null
        : leafSays("Not found")
    : anchored && placement?.status === "outdated"
      ? leafSays("Earlier data")
      : changed
        ? leafSays("Changed")
        : null;
  const quoteInline =
    !moved && words && placement?.kind === "passage"
      ? inlineOfSegments(placement.segments, placement.place) || words
      : words;
  return Object.freeze({
    place,
    words,
    quoteInline,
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
        ? joinInline(
            partTrail(get, placement.place).map((part) =>
              addressableLabelWith(get, part),
            ),
            " › ",
          ) || get(authoredTitleAtom)
        : "",
  });
}

// The thread's working message: what the agent is doing about the work it has in hand
// here, while no answer has come. Its words are the line the agent last gave for that
// work, which is the request's state (a start, `tasks.py`), so they agree with the
// page's status and the agent's On count. The work is read from the thread's workflows
// and the agent's own tasks, not from whose turn the thread is, since the agent can be
// working on one message while a question in the same thread waits on the user. A
// message's work speaks before an own task's, and a proactive progress message, which
// takes no request in hand, gives its own words.
// `live` while the work runs; work whose turn ended or went stale without an answer
// says so beside its last line. It stands where those words were said, at `position`,
// the original log position (`facePlaces`): as the face of the step there, or as a
// face of its own (transcript.js).
const STOPPED = new Set(["stopped", "quiet"]);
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
  // The line of the start on a task the agent opened itself on the thread: one running,
  // else one that stopped or went quiet, which keeps the line it last said.
  const ownTasks = thread.tasks.filter((item) => item.source.kind === "task");
  const ownStart = ownTasks.find(inHand)?.start ?? null;
  const stoppedOwnTask =
    ownTasks.find((item) => item.state === "stalled" && item.start) ?? null;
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
      : ownStart
        ? {
            words: ownStart.text,
            position: ownStart.seq,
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
          : stoppedOwnTask?.start
            ? {
                words: stoppedOwnTask.start.text,
                position: stoppedOwnTask.start.seq,
                live: false,
                condition: ownTaskWord(stoppedOwnTask),
                agent: null,
              }
            : progressStep;
  if (!step || !step.words || (!pending.length && !step.live && !step.condition))
    return null;
  const { words, position, live, condition, agent: speaker } = step;
  const agentMessage = messages.findLast((message) => message.author === "agent");
  // A workflow's detail is explicit agent work text linked to its exact input. An own
  // task's line can be user-authored, so it supplies no reply visibility evidence.
  const work = runningLine?.detail
    ? runningLine
    : !running && !ownStart
      ? stopped
      : null;
  const progress =
    !work && (running || (!ownStart && !stopped && !stoppedOwnTask))
      ? pending.at(-1)
      : null;
  // Date the words being shown, rather than another message or the workflow's
  // liveness condition: the agent's last word on the item, its start's moment where an
  // own task's start is the line. So the open thread dates On it here, once, and the
  // words On it stands beside there carry no age of their own (`workflow.datedWords`).
  const timestamp =
    work?.ts ?? progress?.timestamp ?? (!running && ownStart ? ownStart.ts : null);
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

// A thread as every surface draws it, from its record and `agent`, what the page calls its
// agent.
export function threadReading(thread: ThreadRecord, agent: string): ThreadReading {
  const resolved = Boolean(thread.resolved);
  // A resolution in flight has already flipped `resolved`, because what the page can
  // draw of a gesture stands in the turn that sends it. The control the user is left
  // looking at is therefore the opposite one, live at once: a press sends the opposite
  // resolution after the first, as the ledger orders them. A delivery status is not the
  // result, so there is no "Resolving…" state to name.
  const kind = resolved ? "reopen" : "resolve";
  const word = resolved ? "Reopen" : "Resolve";
  const label = resolved ? word : "Resolve thread";
  const leading = threadLeading(thread, agent);
  // An answer says what it leaves (a question, `--task`); its head says so while that
  // stands: a question the user still owes words to, or a task the agent opened itself
  // and has not ended, in the word every other surface gives that task (`ownTaskWord`).
  // The task keeps the reply's id (`tasks.own_task_reading`), and its word opens the
  // task's row in On <agent> (messages.js), unless it is a goal that only waits on one of
  // its steps, which has none (`goals.waits_on_step`).
  const asking = new Set(
    thread.questions
      .filter((item) => item.next_actor === "user" && answeredInWords(item))
      .map((item) => item.message),
  );
  const openOwnTasks = new Map(
    thread.tasks
      .filter((item) => item.source.kind === "task" && item.state !== "ended")
      .map((task) => [task.id, task]),
  );
  const leaves = (message: ThreadRecord["msgs"][number]) => {
    if (asking.has(message.id)) return { word: leafSays("Waiting on me"), task: null };
    const task = message.task ? openOwnTasks.get(message.id) : undefined;
    if (!task) return null;
    const listed = task.state !== "waiting" || !task.leading;
    return { word: ownTaskWord(task), task: listed ? task.id : null };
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
        userTurn: leading?.turn === "user",
      }),
    );
  return Object.freeze({
    key: threadKey(thread),
    name: inlineText(threadName(thread)),
    id: thread.id,
    attempt: thread.root.attempt ?? null,
    resolved,
    leading,
    // Where a resolved thread stands already says it is resolved: in a seat's Resolved
    // disclosure (inline.js). Who resolved it is said only where it was the agent, in
    // Reopen's name and the words the panel's field says for the thread, which a finger
    // reads where it never reads that name.
    resolvedBy:
      thread.resolved?.author === "agent" ? `Resolved by ${thread.resolved.agent}` : "",
    resolution: Object.freeze({
      kind,
      word,
      label,
    }),
    summaries: Object.freeze(thread.summaries),
    messages: Object.freeze(messages),
    working: workingMessage(thread, messages, agent),
    // The thread this reads.
    source: thread,
  });
}

/** The thread `key` names, as the page's state reads it. */
export const threadRecordAtom = Atom.family((key: string) =>
  Atom.make((get) => threadNamed(key, get(threadStateAtom))),
);
/** The reading every place drawing the thread `key` names draws from, read once as its
 *  record or the page's agent changes, or null once the thread has left the page. It
 *  stays one value while it reads the same, whether or not a card reads it: the
 *  thread's places tell a reading they decided on by it (held-news.ts, `decide`), and a
 *  card's reader keeps a shared value while a new one equals it, as `Equal.equals`
 *  compares them. */
export const threadReadingAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const record = get(threadRecordAtom(key));
    return record ? threadReading(record, get(agentAtom)) : null;
  }).pipe(Atom.keepAlive, Atom.withEquality(Equal.equals)),
);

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
  resolution: Omit<
    Parameters<typeof changeResolution>[0],
    "parent" | "key" | "resolved" | "prepareLanding"
  >;
};

// The resolution as the view draws it: Reopen on a resolved thread, naming who resolved
// it, and Resolve on an open one.
export const resolutionProps = ({
  resolution,
  resolvedBy,
}: Pick<ThreadReading, "resolution" | "resolvedBy">): ResolutionProps => {
  const reopen = resolution.kind === "reopen";
  return {
    reopen,
    label:
      reopen && resolvedBy ? `${resolvedBy} · ${resolution.label}` : resolution.label,
  };
};
