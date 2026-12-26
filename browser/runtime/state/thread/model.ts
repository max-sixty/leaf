/* Pure thread structure and turn-taking projected by the server.

   A reaction is a message whose content is an emoji; the user's reaches the agent as
   words do and can be settled quietly with `--no-reply` (events.md, "Reactions"). Every drawing of a thread, a card or the message parts a
   presentation names (records/thread/primary-reader.js), shows its turns: each message
   but the user's reactions on the agent's messages, which stand as chips in the strip
   of the message they are on. So a thread a reaction opened opens on its emoji, and an
   agent's emoji stands as its message, whose body records/thread/messages.js writes as
   its emoji, or as Deleted once the user takes it back (`deleted`). Whose turn a thread is is read
   from the complete browser Thread's `leading` and nothing else, the question or task
   that speaks for it: a question on the user outranks concurrent agent work, which
   stays the card's secondary status.

   A thread's `id` is its one identity: the id the server keys it by, which every
   question, task, workflow, placement, and view names it by. Its `root` is its opening message, a
   message like any other, and what a reply or resolution addresses as its `parent`. A
   thread this tab opened goes by its pending message's id until the log answers. */
import { PENDING } from "./identity.js";
import type { Question, Task } from "../work/source.js";
import type {
  Anchor,
  Leading,
  AuthoredWidget,
  ContentVersion,
  Message,
  Thread,
  ThreadGesture,
  Workflow,
} from "../../../types/domain.js";
import type { Event } from "../../../types/contract.js";
import type { Immutable } from "../../base/snapshot.js";
import type { SemanticDocument, WidgetDescriptor } from "../semantic-application.js";
import type { foldWidgetStates } from "../projection/model.js";

export type CapturedBody =
  NonNullable<SemanticDocument["messageBodies"]> extends ReadonlyMap<
    string,
    ReadonlyMap<string, infer B>
  >
    ? B
    : never;

export const isReaction = (message: { emoji?: string }) => Boolean(message.emoji);

// The reactions the user may choose on one of the agent's messages, each with the
// reaction of theirs in force on it that a press takes back (`inForce`).
const reactionChoices = <
  T extends Pick<Message, "agent"> & { key: string },
  S extends { emoji?: string },
>(
  thread: string,
  message: T,
  latest: boolean,
  emoji: Reactions,
  inForce: readonly S[],
) => ({
  thread,
  message: message.key,
  latest,
  agent: message.agent,
  choices: emojiChoices(emoji, inForce),
});

// The offered reactions as choices on one target, each its emoji with the reaction in
// force a press takes back. The bar, a reply's strip and the margin form render these;
// each surface keeps its own face, and the emoji is the control's face and its name on
// all of them.
/** @param emoji the layer's `$reactions.emoji` */
export const emojiChoices = <S extends { emoji?: string }>(
  emoji: Reactions,
  inForce: readonly S[],
) =>
  emoji.map((choice) => ({
    emoji: choice,
    inForce: inForce.find((item) => item.emoji === choice) ?? null,
  }));
// The user's reaction on a message, a reply, which its strip draws as a chip; a
// reaction that opens a thread is its comment.
const chip = (message: { kind?: string; emoji?: string; author?: string }) =>
  isReaction(message) && message.author === "user" && message.kind === "reply";
export const turns = <
  T extends {
    kind?: string;
    emoji?: string;
    author?: string;
    [field: string]: unknown;
  },
>(thread: {
  msgs: readonly T[];
}) => thread.msgs.filter((message) => !chip(message));
// The name for a thread that the log's answer does not change: the user's own attempt
// where their gesture opened the thread, else the id the log gave it. Anything
// that has to outlive that transition with the user in it — a reply draft, a
// margin row — keys itself by this rather than by the id, which changes when the log
// answers.
export const threadKey = (thread: {
  id: string;
  msgs: readonly { attempt?: string | null }[];
}) => thread.msgs[0]?.attempt ?? thread.id;
// The name a message is drawn under, which the log's answer does not change: the
// user's own attempt for a message this tab sent, else the id the log gave it.
export const messageKey = (message: { id: string; attempt?: string | null }) =>
  message.attempt ?? message.id;

// Every name that reaches a thread: its key (`threadKey`), its own id, the id of each
// message in it, which a reply or resolution names as its `parent`, and the pending id
// a message this tab sent went by before the log named it. A key that is an attempt
// can't be another thread's name: an attempt is 32 hex digits or more (state/storage.js,
// `newAttempt`) or one of the server's prefixed ones, and the log's ids are 8
// (`event_log.new_event_id`).
export function threadNames<
  T extends {
    id: string;
    msgs: readonly { id: string; attempt?: string }[];
  },
>(threads: readonly T[]) {
  const byName: Map<string, T> = new Map();
  for (const thread of threads) {
    byName.set(threadKey(thread), thread);
    byName.set(thread.id, thread);
    for (const message of thread.msgs) {
      byName.set(message.id, thread);
      if (message.attempt) byName.set(PENDING + message.attempt, thread);
    }
  }
  return byName;
}

// A message whose words the user may rewrite: one of their own that the log holds, with
// words to revise. A reaction, a bare drawing or a deleted message has none
// (`event_contracts._edit_error`).
export const editable = (message: {
  author?: string;
  pending?: boolean;
  emoji?: string;
  text?: string | undefined;
}) =>
  message.author === "user" &&
  !message.pending &&
  !message.emoji &&
  Boolean(message.text);

// A message its author deleted: a rewrite took all its words, and no drawing stands in
// for them, or they took it back while something stood on it (events.md, "Messages").
// It keeps its place in its thread, where answers to it still stand.
export const deleted = (message: {
  text?: string | undefined;
  edited?: unknown;
  withdrawn?: unknown;
  drawing?: unknown;
}) =>
  Boolean(message.withdrawn) ||
  (Boolean(message.edited) && !message.text && !message.drawing);

// A thread record's unread versions (`readThreadRecords`), in transcript order.
type Unread = { readonly unread: readonly unknown[] };
/** Whether a thread holds words the user hasn't read. */
export const hasUnread = (thread: Unread | null) => Boolean(thread?.unread.length);
/** Whether a thread announces the words that reach it: only while it stands open. A
 * resolved thread's unread words are no news, so the news the panel counts never
 * outnumbers the open threads; the user's reply reopens its thread, and the user chose
 * to leave what reaches a closed one unannounced, as the agent's message in a thread
 * they resolved is. */
export const announces = (thread: { readonly resolved: unknown }) => !thread.resolved;
/** Whether a thread is news: one that announces its words (`announces`) and holds some
 * the user hasn't read. */
export const isNews = (thread: Pick<Thread, "resolved"> & Unread) =>
  announces(thread) && hasUnread(thread);
/** What the panel counts of the threads it lists: those still open, which Threads' tab
 * says, and those that are news (`isNews`), which the Leaf icon's dot says. A page's
 * served row counts the same way
 * (`served_state.thread.thread_counts`); tests/thread_count_cases.json holds both. */
export function threadCounts(threads: readonly (Pick<Thread, "resolved"> & Unread)[]) {
  return {
    open: threads.filter((thread) => !thread.resolved).length,
    unread: threads.filter(isNews).length,
  };
}
/** Where in the log a thread last changed, its event's `seq`, which Threads lists its
 * rows by: a closed thread's closing, the event its row's age dates; an open thread's
 * latest turn as it last moved (`moved`), so a rewrite counts. The user's own reply,
 * rewrite or resolve on its way, which the log doesn't hold yet, is newer than all of
 * it. A message that reaches a closed thread without reopening it, as the
 * agent's unannounced one does, leaves the thread where its closing put it, so a row's
 * place and its age agree. */
export function lastChange<
  T extends {
    id: string;
    token?: string;
    seq?: number;
    edited?: { seq?: number; ts: string } | undefined;
    [field: string]: unknown;
  },
>(thread: { msgs: readonly T[]; resolved: { seq?: number | undefined } | null }) {
  if (thread.resolved) return thread.resolved.seq ?? Infinity;
  let last = -Infinity;
  for (const message of thread.msgs)
    last = Math.max(last, moved(message).seq ?? Infinity);
  return last;
}
/** `items` newest first by `at`, the later of two that tie first, as the later of two
 * threads in the log's order is the later started. */
export const newestFirst = <T>(items: readonly T[], at: (item: T) => number) =>
  items
    .map((item) => ({ item, at: at(item) }))
    .reverse()
    .sort((a, b) => b.at - a.at)
    .map(({ item }) => item);
// Which widget's outlet a message the server has not seen stands in, a pending thread's
// root or the comment being written, by the rule `thread_outlet` reads the log by: an
// element anchor naming that widget and carrying nothing else. Spelled again here
// because a thread that seated itself differently for the half-second before it lands
// would move once it arrived.
export const outletOf = (message: {
  anchor?: Anchor | null | undefined;
  about?: string | null | undefined;
}) =>
  message.about || !message.anchor || Object.keys(message.anchor).length !== 1
    ? null
    : (message.anchor.element ?? null);

// The user's own pending gestures, folded into the server's threads in the order this
// tab made them, as `events.build_threads` folds the log. A comment opens a thread where
// it was written; a reply joins the thread it answers; a rewrite shows as its message's
// new words; resolution changes the thread's state, and a turn reopens a resolved one.
// What the user takes back leaves by the rule the server reads the log by, whether or not
// the log has the gesture yet (`without`, `unrewritten`). The gestures leave again when the
// server accepts or refuses them, so this is a reading of the same outbox and log the
// server projects rather than a second store beside it.
//
// The fold draws only what a gesture settles by itself. Whose turn a served thread is
// depends on what the rest of the log leaves in force, so it keeps the leading record the
// server read until the log answers the gesture. A thread the user opened with words has
// no log beyond the gesture: it waits on the agent for its send, whose record the
// publisher makes under the pending id its local workflow shares
// (`state/semantic-application.js`, `localUpdates`), and asks nothing yet.
const sending = (turn: { id: string }): Leading => turn.id;

/** An undo on its way: its id and time, and how a thread stood closed before the gesture
 * it takes back, still being sent at the press, reopened it. */
export type Undoing = Readonly<{
  id: string;
  ts: string;
  closing: { thread: string; resolved: NonNullable<Thread["resolved"]> } | null;
}>;

// `gestures` are the ledger's thread gestures, oldest first: each comment, reply or
// rewrite as the thread draws it, and each resolution under its pending id with the
// `localName` its pending thread went by. `undone` holds the undo that takes each gesture
// back, `events` the user's events the log holds, and `tasks` the server's.
export function foldThreads(
  threads: readonly Thread[],
  gestures: readonly ThreadGesture[],
  undone: ReadonlyMap<string, Undoing> = new Map(),
  events: readonly Immutable<Event>[] = [],
  tasks: readonly Task[] = [],
): Thread[] {
  if (!gestures.length && !undone.size) return [...threads];
  // Each served thread a gesture leaves alone stands as served, the very object, and
  // a gesture copies only the thread it stands in. `owned` holds the
  // threads this fold made, which a gesture may change in place.
  const owned: Set<Thread> = new Set();
  const copies: Thread[] = [...threads];
  // A thread the user opened answers to two names for as long as this tab holds a
  // reply written against the first: the one this page gave it, and the one the log
  // gave back. Both reach the one thread, so a reply written into the card a
  // send had just drawn stays in it when the answer arrives.
  const byName = threadNames(copies);
  // A served thread a gesture changes is copied first, where it stands in the list
  // and under each of its names.
  const own = (thread: Thread) => {
    if (owned.has(thread)) return thread;
    const copy = { ...thread };
    owned.add(copy);
    copies[copies.indexOf(thread)] = copy;
    for (const [name, named] of threadNames([thread]))
      if (named === thread) byName.set(name, copy);
    return copy;
  };
  for (const thread of threads) {
    if (thread.resolved && undone.has(thread.resolved.id)) own(thread).resolved = null;
    thread.msgs.forEach((message, at) => {
      if (!message.edited || !undone.has(message.edited.id)) return;
      const copy = own(byName.get(message.id)!);
      copy.msgs = copy.msgs.with(at, unrewritten(message, undone, events));
    });
  }
  for (const { closing } of undone.values()) {
    const named = closing && byName.get(closing.thread);
    if (named && !named.resolved && !undone.has(closing.resolved.id))
      own(named).resolved = closing.resolved;
  }
  const opened: Thread[] = [];
  for (const gesture of gestures) {
    const taken = undone.has(gesture.id);
    if (gesture.kind === "comment") {
      const thread: Thread = {
        id: gesture.id,
        title: null,
        anchor: gesture.anchor ?? null,
        gone_element: null,
        msgs: [gesture],
        resolved: null,
        outlet: outletOf(gesture),
        summaries: [],
        unread: {},
        leading: sending(gesture),
      };
      opened.push(thread);
      owned.add(thread);
      byName.set(gesture.id, thread);
    } else if (gesture.kind === "reply") {
      const named = byName.get(gesture.parent);
      if (!named) continue;
      const thread = own(named);
      thread.msgs = [...thread.msgs, gesture];
      // A reaction leaves a closed thread closed (`events._resumes`).
      if (!gesture.emoji && !taken) thread.resolved = null;
    } else if (taken) {
      continue;
    } else if (gesture.kind === "edit") {
      // An edit shows as its message's new words, and is a turn as a reply is, under
      // the edit's own pending id (`events.exchange`).
      const named = byName.get(gesture.message);
      const at = named?.msgs.findIndex(({ id }) => id === gesture.message) ?? -1;
      const message = named?.msgs[at];
      if (!named || !message) continue;
      const thread = own(named);
      thread.msgs = thread.msgs.with(at, {
        ...message,
        text: gesture.text,
        plainText: gesture.plainText ?? gesture.text,
        content_version: gesture.id,
        edited: {
          id: gesture.id,
          ts: gesture.ts,
          was: message.text ?? "",
          pending: true,
        },
      });
      thread.resolved = null;
    } else if (gesture.kind === "resolve" || gesture.kind === "reopen") {
      const { localName, ...resolution } = gesture;
      const named =
        byName.get(resolution.thread) ??
        (localName ? byName.get(localName) : undefined);
      if (!named) continue;
      own(named).resolved =
        resolution.kind === "resolve" ? { ...resolution, author: "user" } : null;
    }
  }
  const drawn = [...copies, ...opened];
  return undone.size
    ? drawn.flatMap((thread) => without(thread, undone, events, tasks) ?? [])
    : drawn;
}
// `thread` without the messages `undone` takes back, or null where its first goes. A
// message taken back leaves, unless one that stands, other than a progress line, answers
// it, or a task the agent opened itself stands on its thread: then it keeps its place,
// Deleted (`standingWithdrawn` and `messageReading`, server/records/threads.ts).
function without(
  thread: Thread,
  undone: ReadonlyMap<string, Undoing>,
  events: readonly Immutable<Event>[],
  tasks: readonly Task[],
): Thread | null {
  if (!thread.msgs.some(({ id }) => undone.has(id))) return thread;
  const answered: Set<string | undefined> = new Set(
    tasks.flatMap(({ source: { kind, subject } }) =>
      kind === "task" && subject.kind === "thread" ? [subject.id] : [],
    ),
  );
  const msgs = thread.msgs.toReversed().flatMap((message): Message[] => {
    const { id, attempt } = message;
    const undo = undone.get(id);
    const stays = answered.has(id) || (attempt && answered.has(PENDING + attempt));
    if ((undo || message.withdrawn) && !stays) return [];
    if (stays || !message.ephemeral) answered.add(message.parent);
    if (!undo) return [message];
    const { emoji, edited, drawing: _drawing, suggestion: _said, ...kept } = message;
    const sent = events.find((event) => event.id === id)?.text;
    const was = emoji ?? sent ?? edited?.was ?? message.text ?? "";
    const withdrawn = { id: undo.id, ts: undo.ts, was };
    return [{ ...kept, text: "", content_version: id, withdrawn } as Message];
  });
  const kept = msgs.at(-1)?.id === thread.msgs[0]?.id;
  return kept ? { ...thread, msgs: msgs.reverse() } : null;
}
// `message` with the words under a rewrite taken back, and the rewrite that wrote those.
const unrewritten = (
  { edited, ...message }: Message,
  undone: ReadonlyMap<string, Undoing>,
  events: readonly Immutable<Event>[],
): Message => {
  const gone = new Set(events.map(({ undoes }) => undoes));
  const [last, under] = events
    .filter(
      ({ id, kind, message: rewrites }) =>
        id === message.id ||
        (kind === "edit" &&
          rewrites === message.id &&
          !undone.has(id) &&
          !gone.has(id)),
    )
    .toReversed();
  const text = last?.text ?? edited?.was ?? "";
  if (last?.kind !== "edit") return { ...message, text, content_version: message.id };
  const { id, seq, ts } = last;
  const was = under?.text ?? "";
  return { ...message, text, content_version: id, edited: { id, seq, ts, was } };
};

// The user's reactions in force where `standsHere` says a thread stands on the bar's
// target — the bar's own question, asked so its chips can say which emoji are already
// there and a press can take one back: the root of each open thread a reaction of
// theirs opened there, whether or not the agent has answered it. Where a thread
// stands is the page's to say (annotations/reactions.js, `standsOn`).
export const reactionsAt = <
  T extends Pick<Thread, "resolved"> & {
    root: { emoji?: string; author?: string };
  },
>(
  threads: readonly T[],
  standsHere: (thread: T) => boolean,
): T["root"][] =>
  threads
    .filter(
      (thread) =>
        isReaction(thread.root) &&
        thread.root.author === "user" &&
        !thread.resolved &&
        standsHere(thread),
    )
    .map((thread) => thread.root);

export const threadOutlet = (thread: Pick<Thread, "outlet">) => thread.outlet;

// When a message last moved: its latest edit, else its own arrival. Every ordering that
// asks what is newest — the first unread, news, Threads' rows — reads this,
// so an agent message edited today is today's in all of them. A message or rewrite still
// being sent carries the clock the user's gesture gave it and no log position yet.
export const moved = (message: {
  edited?: { seq?: number; ts: string } | undefined;
  seq?: number;
  ts?: string;
}) =>
  message.edited
    ? { seq: message.edited.seq ?? null, ts: message.edited.ts }
    : { seq: message.seq ?? null, ts: message.ts ?? null };

// An edit makes a message unread again where it stands. Every route into
// the thread starts at the first unread message in conversation order so
// reading down from there never leaves an unread edit above the reader.
export const firstUnreadIn = <M extends { unread: boolean }>(
  thread: { msgs: readonly M[] } | null,
) => thread?.msgs.find((message) => message.unread);

export const versionKey = ({ message, version }: ContentVersion) =>
  `${message}\u0000${version}`;

type Reactions = readonly string[];

/* Public thread values. The publisher calls this after folding local gestures
   and admitted questions and tasks. Authored source stays with its prepared document; only
   captured words, registry identities and current unit state cross this boundary.

   A Thread's `unread` is the server's reading of the agent content versions the user
   has not taken in, by message, less those this tab is marking read now: the page
   draws them read in the turn it sends that, and the answer confirms rather than
   decides it. A record lists them in its messages' order.

   Each thread's record is read from the served thread and what it holds: the versions
   this tab is marking read of it, its workflows, questions and tasks, the widgets
   in its messages with their state, and its messages' captured words
   (`messageBodies`). A workflow stands in the thread of the message it serves, so the
   thread's workflows hold every message's. */

// The reactions a registry declares none of.
const NO_REACTIONS: Reactions = Object.freeze([]);

const NONE: readonly never[] = Object.freeze([]);

function grouped<T>(items: readonly T[], key: (item: T) => string | null | undefined) {
  const groups = Map.groupBy(items, key);
  groups.delete(null);
  groups.delete(undefined);
  return groups as Map<string, T[]>;
}

type Unit = {
  id: string;
  tag: string;
  message: string | undefined;
  state: AuthoredWidget["state"];
};
type ThreadBodies = ReadonlyMap<string, CapturedBody>;

// A widget whose state no action has set.
const NO_STATE: Unit["state"] = Object.freeze({});

// A widget in a thread's message, with its state.
const unitOf = (descriptor: WidgetDescriptor, state: Unit["state"]): Unit => ({
  id: descriptor.id,
  tag: descriptor.tag,
  message:
    descriptor.document.kind === "thread" ? descriptor.document.message : undefined,
  state,
});
// The widgets in each thread's messages, with their state.
function unitsByThread(
  descriptors: SemanticDocument["descriptors"],
  widgets: ReturnType<typeof foldWidgetStates>,
) {
  const units: Map<string | undefined, Unit[]> = new Map();
  for (const descriptor of descriptors.values()) {
    if (descriptor.document.kind !== "thread") continue;
    const unit = unitOf(descriptor, widgets.get(descriptor.id)?.state ?? NO_STATE);
    const held = units.get(descriptor.document.thread);
    if (held) held.push(unit);
    else units.set(descriptor.document.thread, [unit]);
  }
  return units;
}

// A message's own reading: its fields less those its turn's admission alone carries,
// its captured words with the state of the widgets in them, and the workflows serving
// it, the message's own inputs and the actions on widgets in it, in the published order
// `strongestWorkflow` reads.
function messageReading(
  message: Message,
  thread: string,
  unread: boolean,
  workflows: readonly Workflow[],
  units: readonly Unit[],
  authored: CapturedBody | undefined,
) {
  const {
    html,
    plainText,
    attention,
    session,
    activation,
    responds,
    start,
    title,
    ...record
  } = message;
  // A captured body belongs to the content_version it was rendered from, so a pending
  // edit falls through to the message's current words.
  const captured =
    authored &&
    (authored.version === undefined || authored.version === message.content_version)
      ? authored
      : undefined;
  if (html && !captured)
    throw new Error(`Authored message ${message.id} has no captured body`);
  const body:
    | ({ kind: "authored"; units: readonly Unit[] } & Omit<CapturedBody, "version">)
    | { kind: "reaction" | "suggestion" | "prose"; text: string } =
    html && captured
      ? (() => {
          const { version: _version, ...bodyFields } = captured;
          return { kind: "authored", ...bodyFields, units };
        })()
      : {
          kind: message.emoji
            ? "reaction"
            : message.suggestion
              ? "suggestion"
              : "prose",
          text: captured?.text ?? plainText ?? message.text ?? message.emoji ?? "",
        };
  return { ...record, thread, unread, key: messageKey(message), body, workflows };
}
// Public readings carry presentation state, including a prior reading's absent fields
// explicitly restored while news is held. They preserve the values an admitted message
// can carry without claiming its admission-only correlations.
type PublishedMessage = Omit<
  ReturnType<typeof messageReading>,
  "text" | "edited" | "completed_by"
> & {
  text?: Message["text"];
  edited?: Message["edited"];
  completed_by?: Message["completed_by"];
};
// A message's reading with the reactions the user may choose on it, where it is one of
// the agent's they may answer, each with the user's reaction in force on it that a
// press takes back. The publisher supplies the vocabulary; controls and commands read
// these same choices, including the exact reaction in force an explicit removal
// withdraws.
const withReactions = (
  message: PublishedMessage,
  thread: string,
  choosing: boolean,
  latest: boolean,
  emoji: Reactions,
  inForce: readonly PublishedMessage[],
) => ({
  ...message,
  reactions: choosing ? reactionChoices(thread, message, latest, emoji, inForce) : null,
});

// One thread's record.
const threadRecord =
  /** @param locallyRead keys of the versions this tab is marking read */
  (
    thread: Thread,
    ready: boolean,
    emoji: Reactions,
    locallyRead: ReadonlySet<string>,
    workflows: readonly Workflow[],
    questions: readonly Question[],
    tasks: readonly Task[],
    units: readonly Unit[],
    bodies: ThreadBodies | undefined,
  ) => {
    const key = threadKey(thread);
    const unitsIn = grouped(units, (unit) => unit.message);
    const workflowsOf = grouped(workflows, (workflow) => workflow.message);
    const workflowsOn = grouped(workflows, (workflow) =>
      workflow.subject.kind === "widget" ? workflow.subject.id : null,
    );
    const messageWorkflows = (message: Message): readonly Workflow[] => {
      const own = workflowsOf.get(message.id) ?? NONE;
      const inIt = unitsIn.get(message.id);
      if (!inIt) return own;
      const serving = new Set([
        ...own,
        ...inIt.flatMap((unit) => workflowsOn.get(unit.id) ?? NONE),
      ]);
      return workflows.filter((workflow) => serving.has(workflow));
    };
    const unread: ContentVersion[] = [];
    const msgs = thread.msgs.map((message) => {
      const version = thread.unread[message.id];
      const item = version === undefined ? null : { message: message.id, version };
      const isUnread = item !== null && !locallyRead.has(versionKey(item));
      if (isUnread) unread.push(item);
      return messageReading(
        message,
        key,
        isUnread,
        messageWorkflows(message),
        unitsIn.get(message.id) ?? NONE,
        bodies?.get(message.id),
      ) as PublishedMessage;
    });
    // A user's reaction in force on each message, and the agent's newest message the
    // user may address, read once for the thread rather than once per message.
    const reacts = ready && emoji.length > 0;
    const latest = msgs.findLast((message) => message.author === "agent");
    const reactionsOn = grouped(msgs.filter(chip), (message) => message.parent);
    const published = msgs.map((message) => {
      const choosing = reacts && message.author === "agent";
      return withReactions(
        message,
        key,
        choosing,
        choosing && latest === message,
        emoji,
        choosing ? (reactionsOn.get(message.id) ?? NONE) : NONE,
      );
    });
    // The comment that opened the thread, the first of its messages.
    const root = published[0]!;
    return {
      id: thread.id,
      key,
      title: thread.title,
      msgs: published,
      root,
      // What a drawing of the thread shows (`turns`), for a reader that holds only the
      // record, as a package's presentation does.
      turns: Object.freeze(turns({ msgs: published })),
      unread: Object.freeze(unread),
      anchor: thread.anchor,
      gone_element: thread.gone_element,
      resolved: thread.resolved,
      // The record that speaks for the thread, one of those standing in it: whose
      // turn it is and where it stands.
      leading:
        [...questions, ...tasks].find((record) => record.id === thread.leading) ?? null,
      // The questions that stand in it: those widgets in its messages ask, such as an
      // `lf-options` the user owes a pick there, and those its messages ask in words.
      questions,
      // The tasks that stand in it: those its updates open, and those the agent opened
      // itself on it. A reply that opened a task says it is still open (a task a reply
      // opens takes the reply's id, `tasks.py`), and a running one is work the thread's
      // working message reads whoever's turn the thread is.
      tasks,
      workflows,
      outlet: thread.outlet,
      summaries: thread.summaries,
    };
  };

/** Each thread's record.
 * @param questions the view's questions, and `tasks` its tasks, of which each thread
 *   holds those that stand in it */
export function readThreadRecords(
  threads: readonly Thread[],
  document: SemanticDocument,
  widgets: ReturnType<typeof foldWidgetStates>,
  workflows: readonly Workflow[],
  questions: readonly Question[] = NONE,
  tasks: readonly Task[] = NONE,
  markingRead: readonly ContentVersion[] = NONE,
  ready: boolean = true,
) {
  const emoji = document.registry.$reactions?.emoji ?? NO_REACTIONS;
  const workflowsOf = grouped(workflows, (workflow) => workflow.thread);
  const questionsOf = grouped(questions, (question) => question.thread);
  const tasksOf = grouped(tasks, (task) => task.thread);
  const locallyRead = new Set(markingRead.map(versionKey));
  const units = unitsByThread(document.descriptors, widgets);
  return threads.map((thread) =>
    threadRecord(
      thread,
      ready,
      emoji,
      locallyRead,
      workflowsOf.get(thread.id) ?? NONE,
      questionsOf.get(thread.id) ?? NONE,
      tasksOf.get(thread.id) ?? NONE,
      units.get(thread.id) ?? NONE,
      document.messageBodies?.get(thread.id),
    ),
  );
}
