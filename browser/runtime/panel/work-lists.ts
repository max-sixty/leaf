/* The floating panel's work lists (`panel.js`), Questions and Tasks: the lines each opens
   with, which keep their places while it stands, what `work-list-view.ts` draws of them,
   the fit of a line that opens or folds, and the acts of both lists.

   A list keeps the rows it opened with (`Held`), an unfolded goal the steps the reader
   saw it open to, and Done what is in neither. What takes more than one line keeps the
   room of the words it opened with. So news changes what a line says in the room it has,
   and what is new waits, but for what the user's own act brings.

   Questions holds what waits on the user, a line each in page order. A question on the
   page is answered there, so its line goes to it (`goes`), and one asked in a thread
   opens to its message, which the first of them stands open on. Tasks holds the agent's
   work: what stopped or failed, with its reason, then what runs and what is ahead. A goal
   there opens to its steps, whose questions go to their places. Each list ends in Done,
   what ended of its own, since ending is a state of a question or task rather than a list
   of its own. */
import { isTask } from "../shared/work-status.js";
import { shownView } from "./panel-nodes.js";
import { PanelStore } from "./panel-state.js";
import { PanelNav } from "./panel-nav.js";
import { Atom, AtomRegistry, Option, Effect, PubSub } from "/vendor/effect-ui.js";
import { PanelAct, PanelActs } from "./panel-events.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { agentText, inlineWords, runOf, type WordPart } from "../base/voice.js";
import { focused, pressLed } from "../dom/focus.js";
import { inlineText, type Inline } from "../lib/inline.js";
import { closestAcross } from "../shared/shadow-tree.js";
import { stepStatus, type StatusMark } from "../lib/status-mark.js";
import { capitalized } from "../lib/text-format.js";
import { aimTargetAt } from "../readings/anchor-resolution.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { addressableLabelWith } from "../readings/addressable-names.js";
import { partOver } from "../records/thread/placement.js";
import { elementById } from "../readings/passages.js";
import { questionEnding } from "../records/questions/answer.js";
import { answeredInWords } from "../records/questions/model.js";
import { shownWalk } from "../records/walk-position.js";
import { questionPlace, workAtom, readWork } from "../records/work/place.js";
import {
  messageReading,
  threadHeadingWords,
  threadName,
} from "../records/thread/messages.js";
import { threadStateAtom } from "../records/thread/state.js";
import { ownTaskWord, workflowStep } from "../records/thread/workflow.js";
import { runtimeAtoms } from "../state/context.js";
import { shortAgo } from "../state/clock.js";
import { packageReads } from "../records/thread/destination.js";
import {
  planAtom,
  planStep,
  unlistedItem,
  workListsAtom,
  type CurrentWorkListItem,
  type PlanStep,
} from "../state/work-list-api.js";
import {
  asksQuestion,
  emptyWorkList,
  itemEnding,
  type WorkListOwner,
} from "../state/work-lists.js";
import type { Question, Task } from "../state/semantic-application.js";
import { agentAtom } from "../state/semantic-state.js";
import type { AgeProps } from "./panel-helpers.js";
import { type PanelRoute, threadByKey } from "./panel-routes.js";
import { workListTitleWith } from "./work-list-title.js";
import {
  workStatus,
  workResult,
  deliveryFor,
  questionFor,
} from "../records/work-list-work.js";
import {
  arrivesAtWith,
  heldQuestions,
  placeOf,
  questionStop,
} from "./question-stops.js";
import { CommentBox } from "../annotations/composing/box.js";
import { PageNavigation, Undo } from "../records/app-services.js";

type PanelWorkList = WorkListOwner | "done";
const ITEM = ".lf-fp-work-item";

/** What the reader has seen of the open list. */
type Held = Readonly<{
  route: PanelRoute;
  tab: WorkListOwner;
  /** Its lines and Done's, each as it joined. An answer the agent still owes work on goes
   *  by the question it answered, and an update's line by the newest in its thread. */
  rows: readonly CurrentWorkListItem[];
  done: readonly CurrentWorkListItem[];
  /** The lines that stand open, each with the steps it opened to, and whether Done does. */
  opened: ReadonlyMap<string, readonly CurrentWorkListItem[]>;
  unfolded: boolean;
  /** Each line it has shown, with what it said then where that can take more than one
   *  line: unfolded, or as one that went wrong, which says why whole. */
  words: ReadonlyMap<string, Pick<WorkLine, "said" | "whole"> | null>;
}>;

// Tasks' order: what may need the user, then what the agent has in hand, then the rest.
const ORDER: readonly string[] = [
  "stalled",
  "failed",
  "running",
  "waiting",
  "on_hold",
  "later",
];

/** A line of a list, as `work-list-view.ts` draws it. */
export type WorkLine = Readonly<{
  key: string;
  list: PanelWorkList;
  opened: boolean;
  /** Whether its press goes to the question rather than opening the line, which one that
   *  carries a message asked about it does. */
  goes: boolean;
  questionId: string | null;
  walked: boolean;
  name: ReturnType<typeof threadHeadingWords>;
  standing: StatusMark;
  /** The newest step of work in hand, by the log's `seq`, which its halo breathes at. */
  step: number | null;
  /** What its mark says to assistive tech, or null where it wears none: Questions draws
   *  no marks, since its open lines all wait on the user and its Done lines say how each
   *  ended in words. */
  word: string | null;
  /** How much of a goal is done. */
  count: string | null;
  /** What was last said of it, and what it keeps the room of (`Held.words`). */
  said: readonly WordPart[];
  held: readonly WordPart[] | null;
  /** Whether that stands whole. */
  whole: boolean;
  age: AgeProps | null;
  /** The goal a question stands under, or the part of the page. */
  under: Inline | null;
  /** The question a goal waits on, which its mark goes to. */
  waits: Readonly<{ key: string; title: Inline }> | null;
  steps: readonly WorkLine[];
  message: Readonly<{ threadKey: string; messageKey: string }> | null;
  carried: readonly Readonly<{
    threadKey: string;
    messageKey: string;
    text: string | null;
  }>[];
  canShow: boolean;
  commentTarget: string | null;
  answers: Answers;
  discussThread: string | null;
}>;

/** A step as Tasks reads it, with the step in it that speaks for it, where one does. */
type TaskStep = PlanStep &
  Readonly<{ steps: readonly TaskStep[]; speaks: PlanStep | undefined }>;
const voiceOf = (step: TaskStep) => step.speaks ?? step;
const rankOf = ({ record, lead, outcome }: PlanStep) =>
  ORDER.indexOf(outcome ?? (record.state === "ended" ? lead : record).state);
// An open goal leaves how it stands to its steps. Any other step, and a goal that ended,
// says it itself.
const saysItself = ({ outcome, steps }: PlanStep) => outcome !== null || !steps.length;
// The step that speaks for an open goal, in its mark, its words and its place in Tasks:
// the question it waits on, else the one that most needs a look, of those that went wrong
// or run.
const speaker = (goal: PlanStep, steps: readonly TaskStep[]) => {
  if (goal.outcome !== null) return undefined;
  const asks = stepStatus(goal) === "user";
  return steps
    .map(voiceOf)
    .filter((step) =>
      asks
        ? stepStatus(step) === "user"
        : isTask(step.lead) && saysItself(step) && [0, 1, 2].includes(rankOf(step)),
    )
    .toSorted((one, other) => rankOf(one) - rankOf(other))[0];
};
// The plan as Tasks reads it, each record by its id with the goal it stands under. An
// answer stands where the agent's work on it does (`owed`), and a goal isn't done before it.
const owed = (get: AtomRead, step: PlanStep): TaskStep => {
  const work = deliveryFor(get, step.record.id)?.record;
  if (work)
    return { ...planStep(work), record: step.record, steps: [], speaks: undefined };
  const steps = step.steps.map((one) => owed(get, one));
  const left = steps.find((one) => one.open);
  const ended = step.lead.state === "ended";
  const now = planStep(step.record, steps, ended ? left?.lead : step.lead);
  const goal = left && now.outcome === "done" ? { ...now, outcome: null } : now;
  return { ...goal, steps, speaks: speaker(goal, steps) };
};
const planIndexAtom = Atom.make((get) => {
  const index = new Map<string, { step: TaskStep; goal: TaskStep | null }>();
  const file = (step: TaskStep, goal: TaskStep | null) => {
    index.set(step.record.id, { step, goal });
    for (const under of step.steps) file(under, step);
  };
  for (const goal of get(planAtom)) file(owed(get, goal), null);
  return index;
});
const stepAt = (get: AtomRead, record: Question | Task) =>
  get(planIndexAtom).get(record.id)?.step ?? owed(get, planStep(record));

const wentWrong = (step: PlanStep) =>
  saysItself(step) && ["stalled", "failed"].includes(stepStatus(step));

// What a step's mark reads as to assistive tech, which hears no mark: how it ended,
// whose turn its question is, or the word its task says on every other surface.
const wordOf = ({ outcome, lead }: PlanStep, standing: StatusMark, agent: string) =>
  outcome
    ? capitalized(outcome)
    : standing === "user"
      ? "Waiting on me"
      : standing === "agent"
        ? `Waiting on ${agent}`
        : ownTaskWord(lead, agent).text;

// What the agent is doing about an item on its list: the word for the stage it
// stands at, the line its running step wrote while one runs, each said by whoever
// says it, and since when.
const workOn = (item: CurrentWorkListItem, agent: string) => ({
  word: workStatus(item, agent),
  ...(item.kind === "task" && item.record.source.kind === "task"
    ? {
        line: item.record.start?.text ? agentText(item.record.start.text) : null,
        since: item.record.start?.ts ?? null,
      }
    : {
        line: workflowStep(item.workflow),
        since: item.workflow?.ts ?? null,
      }),
});

// The newest step of the work a line's mark stands for, `lead`, where `item` is what the
// line tells of. Only an update's task keeps its steps on a workflow.
const stepSeq = (lead: PlanStep["lead"], item: CurrentWorkListItem) =>
  ("start" in lead
    ? lead.start?.seq
    : item.kind === "task"
      ? item.workflow?.detail_seq
      : null) ?? null;

// What a line offers for an answer: once answered, the answer, whom it went to, Undo while
// it can be taken back, and the thread that waits on the user since; a reply to the thread
// that asks an open question in words; or nothing.
type Answers =
  | { readonly kind: "none" }
  | {
      readonly kind: "answered";
      readonly handoff: ReturnType<typeof workStatus> | null;
      readonly canUndo: boolean;
      readonly waitingThread: string | null;
    }
  | { readonly kind: "reply"; readonly thread: string };
const DONE = "done";

const isUpdate = ({ record }: CurrentWorkListItem) => record.source.kind === "update";
const isOwn = ({ record }: CurrentWorkListItem) => record.source.kind === "task";
// The parts that say something, a dot between them.
const parted = (parts: readonly (readonly WordPart[])[]) =>
  parts
    .filter((part) => part.length)
    .flatMap((part, at) => (at ? [" · ", ...part] : part));

// The undo list's entry for the gesture that answered a question, where it can still
// be taken back (records/undo.js).
const answerGesture = (item: Question | Task, get: AtomRead = readAtom) => {
  const id = item.answer?.event?.id ?? item.answer?.event;
  if (!id) return null;
  const entry = get(runtimeAtoms.undo).find(({ event }) => event.id === id);
  return entry?.event ?? null;
};

// The stop the `q` walk stands on while the field shows it (records/walk-position.js,
// `shownWalk`): its row in Questions wears the ring a focused row wears, and the list
// brings it into view as the walk reaches it (work-list-view.js, `WalkedCard`), so the
// list follows the walk rather than standing where it was.
const walkedStop = (get: AtomRead = readAtom) => {
  const walk = shownWalk(get);
  return walk?.kind === "question" ? walk.target : null;
};

// An own task's word in a message's head hands its task here
// (records/thread/messages.js): Tasks opens at the task's row with its card
// open, which says what the agent is doing about it and where it stands among the
// rest. The keys land on the row's line, as `g Q` lands on a list's first row; a
// pointer leaves focus on the view (panel-view.js, `TaskShown`), and the card stands in
// view either way (`fitter`).
export const makeShowTask = Effect.gen(function* () {
  const panel = yield* PanelStore;
  const nav = yield* PanelNav;
  const panelActs = yield* PanelActs;
  const registry = yield* AtomRegistry.AtomRegistry;
  return (task: string) => {
    Atom.batch(() => {
      panel.selectWorkListTab("agent");
      if (!panel.shows("work-list"))
        nav.openPanel({ view: "work-list" }, { focus: false });
      const index = registry.get(planIndexAtom);
      const over: string[] = [task];
      for (let at = index.get(task); at?.goal; at = index.get(at.goal.record.id))
        over.unshift(at.goal.record.id);
      panel.setOpenItems(over);
    });
    PubSub.publishUnsafe(
      panelActs,
      PanelAct.TaskShown({ key: task, press: pressLed() }),
    );
  };
});
export const createWorkLists = Effect.gen(function* () {
  const panel = yield* PanelStore;
  const nav = yield* PanelNav;
  const panelActs = yield* PanelActs;
  const registry = yield* AtomRegistry.AtomRegistry;
  const read: AtomRead = (atom) => registry.get(atom);
  const { commentOn } = yield* CommentBox;
  const { goTo } = yield* PageNavigation;
  const { withdraw } = yield* Undo;
  const tab = (get: AtomRead) => get(panel.atom).workListTab;

  const listsAtom = Atom.make((get) => {
    const reading = get(workListsAtom);
    const ready = reading.phase === "ready";
    const lists = {
      user: ready ? reading.questions : [],
      agent: ready ? reading.tasks : [],
      done: ready ? reading.done : [],
    };
    // Where each item stands, by its id: the first of the lists that holds it.
    const standing = new Map<
      string,
      { item: CurrentWorkListItem; list: PanelWorkList }
    >();
    for (const list of ["done", "agent", "user"] as const)
      for (const item of lists[list]) standing.set(item.id, { item, list });
    return { ...lists, standing };
  });
  // A line or Done comes into sight as the user opens it, as much as the view holds, which
  // fits it already up to the panel's room (box-motion.js, `listShows`). The panel runs
  // this after each draw while its box stands (panel.js, `bind`).
  function fitter() {
    let shown: readonly string[] = [];
    return () => {
      const { openItems, unfolded } = panel.peek();
      const before = shown;
      shown = [...(openItems ?? []), ...(unfolded.has(DONE) ? [DONE] : [])];
      const opened = shown.findLast((key) => !before.includes(key));
      const view = opened && panel.shows("work-list") ? shownView() : null;
      if (!view) return;
      const lines = view.querySelectorAll(
        opened === DONE
          ? `.lf-rows-head ~ ${ITEM}`
          : `${ITEM}[data-lf-key="${CSS.escape(opened!)}"]`,
      );
      for (const line of [lines[lines.length - 1], lines[0]])
        scrollIntoView(line, { block: "nearest", within: view });
    };
  }

  // The row of the record a line was taken for, as it stands now: on a list, in the plan, held
  // back since by the agent, or, for an update, the newest in its thread.
  const itemAt = (get: AtomRead, row: CurrentWorkListItem) => {
    const { standing, agent } = get(listsAtom);
    const listed = standing.get(row.id);
    if (listed) return listed;
    const record = get(workAtom).byId.get(row.id);
    if (record) return { item: unlistedItem(record), list: "done" as const };
    const item =
      isUpdate(row) && agent.find((one) => isUpdate(one) && one.thread === row.thread);
    return item ? { item, list: "agent" as const } : null;
  };
  const askedIn = (get: AtomRead, item: CurrentWorkListItem) => {
    const thread = item.thread ? threadByKey(item.thread, get(threadStateAtom)) : null;
    const id = asksQuestion(item) ? item.record.message : null;
    return { thread, message: thread?.msgs.find((one) => one.id === id) ?? null };
  };
  const nameOf = (get: AtomRead, item: CurrentWorkListItem) => {
    const { thread, message } = askedIn(get, item);
    const title =
      message && asksQuestion(item) && answeredInWords(item.record)
        ? threadName(thread!)
        : workListTitleWith(get, item.record);
    // The thread's own name, a title on its way said so, else the item's words.
    return thread && inlineText(title) === inlineText(threadName(thread))
      ? threadHeadingWords(get, thread)
      : { pending: false, name: title, titled: false };
  };

  // What was last said of an item: the step that speaks for an open goal, what a question
  // asks or how it was answered, or a task's own answer, state and line.
  function saidOf(get: AtomRead, item: CurrentWorkListItem): readonly WordPart[] {
    const step = stepAt(get, item.record);
    const agent = get(agentAtom);
    if (step.steps.length && step.outcome === null) {
      const { speaks } = step;
      return speaks
        ? parted([
            wentWrong(speaks) ? [wordOf(speaks, stepStatus(speaks), agent)] : [],
            [inlineWords(workListTitleWith(get, speaks.record))],
          ])
        : [];
    }
    if (asksQuestion(item)) {
      if (item.record.state === "ended") return runOf(questionEnding(item.record));
      const { message } = askedIn(get, item);
      const asks =
        message && answeredInWords(item.record)
          ? messageReading(message, { agent, workflows: [] }).body.plainText
          : (item.record.prompt.text ?? "");
      return asks.trim() && asks.trim() !== inlineText(nameOf(get, item).name).trim()
        ? [asks]
        : [];
    }
    const { state, reason } = item.record;
    const { word, line } = workOn(item, agent);
    const result = line ? null : workResult(get, item);
    if (state === "ended") return result ? [inlineWords(result)] : [];
    return parted([
      result ? [inlineWords(result)] : [],
      state !== "running" &&
      (reason ||
        (state === "on_hold" && "detail" in item.record && item.record.detail) ||
        !isOwn(item))
        ? runOf(word ?? "")
        : [],
      line ? runOf(line) : [],
    ]);
  }

  // One line's props for `workListView`: a question, a task or a goal over its steps, open
  // in place while it is among `opened`. `drawing` collects the messages this paint has
  // drawn and the walk's stops, each of which only its first line draws or rings.
  function linesOf(
    get: AtomRead,
    rows: readonly CurrentWorkListItem[],
    drawing: Set<string>,
    inDone = false,
  ): WorkLine[] {
    return rows.flatMap((row) => {
      const stands = itemAt(get, row);
      return stands ? [lineOf(get, row, stands, drawing, inDone)] : [];
    });
  }
  function lineOf(
    get: AtomRead,
    { id, also }: CurrentWorkListItem,
    { item, list }: NonNullable<ReturnType<typeof itemAt>>,
    drawing: Set<string>,
    inDone: boolean,
  ): WorkLine {
    const { opened: open, words } = get(heldAtom)!;
    const agent = get(agentAtom);
    const inTasks = tab(get) === "agent";
    const step = stepAt(get, item.record);
    const handoff = deliveryFor(get, id);
    const record = asksQuestion(item) ? item.record : null;
    const onPage = record?.source.kind === "widget" && record.thread === null;
    const answered = record?.state === "ended";
    const goes =
      record !== null && ((onPage && !also.length) || (inTasks && !answered));
    const opened = !goes && open.has(id);
    // A question asked in a thread opens to its whole message (work-list-view.js,
    // `askedMessage`), images and live widgets included, when Leaf's reader owns
    // conversations; otherwise its plain text stands under the thread's name.
    const { thread, message: asking } = askedIn(get, item);
    const reader = !packageReads();
    const message =
      opened && thread && asking && reader && !drawing.has(asking.id)
        ? { threadKey: thread.id, messageKey: asking.id }
        : null;
    if (message && asking) drawing.add(asking.id);
    const said = saidOf(get, item);
    const carried = also.flatMap((other) => {
      const asks = get(workAtom).byId.get(other);
      const asked = asks && askedIn(get, unlistedItem(asks));
      return asks && asked?.thread && asked.message
        ? [{ record: asks, thread: asked.thread, message: asked.message }]
        : [];
    });
    const waiting = carried.find(({ record: other }) => other.next_actor === "user");
    const canShow = arrivesAtWith(get, item);
    const commentPlace =
      get(runtimeAtoms.hostAvailable) &&
      list === "user" &&
      !inTasks &&
      canShow &&
      onPage
        ? questionPlace(record, get(workAtom), null, get)
        : null;
    const answers: Answers = answered
      ? {
          kind: "answered",
          handoff: (handoff && workStatus(handoff, agent)) ?? null,
          canUndo: Boolean(answerGesture(record, get)),
          waitingThread: waiting?.thread.id ?? null,
        }
      : list === "user" && record && answeredInWords(record) && thread
        ? { kind: "reply", thread: thread.id }
        : { kind: "none" };
    const stop = questionStop(item.record).key;
    const walked = !inTasks && !drawing.has(stop) && walkedStop(get) === stop;
    if (!inTasks) drawing.add(stop);
    // The steps a goal counts and opens to. In Done each record has a line of its own.
    const seen = open.get(id) ?? [];
    const steps = opened
      ? seen.map(({ record }) => stepAt(get, record))
      : step.steps.filter(({ outcome }) => !inDone && outcome !== "dropped");
    const goal = steps.length > 0;
    const tells = handoff ?? item;
    const speaks = voiceOf(step);
    const standing = stepStatus(speaks);
    const since =
      goal && step.open
        ? null
        : tells.record.state === "ended"
          ? itemEnding(tells).ended
          : inTasks && tells.kind === "task"
            ? workOn(tells, agent).since
            : null;
    return {
      key: id,
      list,
      opened,
      goes,
      questionId: record?.id ?? null,
      walked,
      name: nameOf(get, item),
      standing,
      step: standing === "running" ? stepSeq(speaks.lead, tells) : null,
      word: inTasks ? wordOf(speaks, standing, agent) : null,
      count: goal
        ? `${steps.filter(({ outcome }) => outcome === "done").length} of ${steps.length}`
        : null,
      said,
      held: words.get(id)?.said ?? null,
      whole: words.get(id)?.whole ?? false,
      age: since ? { datetime: since, text: shortAgo(get, since) } : null,
      under: inTasks ? null : underOf(get, item, also, goes && !said.length),
      waits:
        goal && standing === "user"
          ? { key: step.lead.id, title: workListTitleWith(get, step.lead) }
          : null,
      steps: opened ? linesOf(get, seen, drawing) : [],
      message,
      // Each record the line carries, as its message where Leaf's reader draws it, else
      // its words.
      carried: carried.map(({ thread: where, message: asked }) => ({
        threadKey: where.id,
        messageKey: asked.id,
        text: reader
          ? null
          : messageReading(asked, { agent, workflows: [] }).body.plainText,
      })),
      canShow,
      commentTarget: (commentPlace?.node ?? commentPlace?.source)?.id || null,
      answers,
      discussThread:
        answers.kind === "none" ? ((thread ?? carried[0]?.thread)?.id ?? null) : null,
    };
  }
  // The goal a question stands under, else, where its line would say nothing more, the
  // part of the page it stands in.
  function underOf(
    get: AtomRead,
    item: CurrentWorkListItem,
    also: readonly string[],
    bare: boolean,
  ) {
    const index = get(planIndexAtom);
    const goal = [item.id, ...also].map((id) => index.get(id)?.goal).find(Boolean);
    if (goal) return workListTitleWith(get, goal.record);
    const at = bare && placeOf(get, item.record);
    const part = at && partOver(get, at);
    return part ? addressableLabelWith(get, part) : null;
  }

  // The rows Tasks holds over its Done, by what is most pressing: each goal over the rest of
  // the plan that is open or failed, and what is in none, an answer the agent owes work on
  // by the question it answered.
  const tasksAtom = Atom.make((get): readonly CurrentWorkListItem[] => {
    const index = get(planIndexAtom);
    const { agent, done } = get(listsAtom);
    const goals = get(planAtom)
      .map(({ record }) => index.get(record.id)!.step)
      .filter(({ open, outcome }) => open || outcome === "failed")
      .map(({ record }) => unlistedItem(record));
    const failed = done.filter(({ record }) => record.outcome === "failed");
    const loose = [...agent, ...failed].flatMap((item) => {
      const question = questionFor(get, item.id);
      const row = question ? unlistedItem(question) : item;
      return index.has(row.id) ? [] : [row];
    });
    const rank = ({ record }: CurrentWorkListItem) =>
      rankOf(voiceOf(stepAt(get, record)));
    return [...goals, ...loose].toSorted((one, other) => rank(one) - rank(other));
  });
  // What the open list holds, and one under a view opened over it. A list that has no rows
  // takes those that arrive.
  const heldAtom = Atom.make((get): Held | null => {
    const route = panel
      .trail(get)
      .slice(-2)
      .findLast(({ view }) => view === "work-list");
    if (!route) return null;
    const self = Option.getOrNull(get.self<Held | null>());
    const list = tab(get);
    const asks = list === "user";
    const stands = self?.route === route && self.tab === list && self.words.size;
    const before = stands ? self : null;
    const { openItems, unfolded: groups } = get(panel.atom);
    const unfolded = groups.has(DONE);
    const live = asks ? heldQuestions(get) : get(tasksAtom);
    const news = live.filter(
      ({ id, record, thread }) =>
        !before?.words.has(id) &&
        (!asks || record.next_actor === "user") &&
        !before?.rows.some(
          (row) => row.also.includes(id) || (isUpdate(row) && row.thread === thread),
        ),
    );
    // Questions opens with the first line that opens in place standing open.
    const first =
      asks && news.find(({ record, also }) => record.thread !== null || also.length);
    const open = [...(openItems ?? before?.opened.keys() ?? (first ? [first.id] : []))];
    const fresh = open.filter((id) => !before?.opened.has(id));
    // What the user's own act brings joins at once: to Questions, the question the walk
    // went to, and to Tasks, what they sent the agent or went to.
    const walked = walkedStop(get);
    const joins = !before?.rows.length
      ? news
      : asks
        ? news.some(({ record }) => questionStop(record).key === walked)
          ? news
          : []
        : news.filter(
            (item) =>
              isUpdate(item) || deliveryFor(get, item.id) || fresh.includes(item.id),
          );
    let rows = [...(before?.rows ?? []), ...joins];
    if (before && asks && joins.length) {
      // In page order, as the walk goes.
      const at = new Map(live.map(({ id }, place) => [id, place]));
      rows = rows.toSorted((one, other) => at.get(one.id)! - at.get(other.id)!);
    }
    // A goal the list holds has all that is in it, but for a step dropped out of sight.
    const index = get(planIndexAtom);
    const seen = open.flatMap((id) => before?.opened.get(id) ?? []);
    const own = new Set([...rows, ...seen].map(({ id }) => id));
    const holds = (id: string): boolean => {
      const { step, goal } = index.get(id) ?? {};
      const inGoal = goal !== undefined && goal !== null && step?.outcome !== "dropped";
      return own.has(id) || (inGoal && holds(goal.record.id));
    };
    const stepsOf = (id: string) =>
      (holds(id) ? (index.get(id)?.step.steps ?? []) : [])
        .filter(({ outcome }) => outcome !== "dropped")
        .map(({ record }) => unlistedItem(record));
    const opened = new Map(
      open.map((id) => [id, before?.opened.get(id) ?? stepsOf(id)]),
    );
    const ended =
      before && (!unfolded || before.unfolded) ? before.done : get(listsAtom).done;
    // An answer the agent still owes work on is a line of Tasks until it settles.
    const owed = new Set(asks ? get(tasksAtom).map(({ id }) => id) : []);
    const done = ended.filter(
      ({ id, owner }) => owner === list && !holds(id) && !owed.has(id),
    );
    const wordsOf = (row: CurrentWorkListItem) => {
      const kept = fresh.includes(row.id) ? undefined : before?.words.get(row.id);
      const item = kept === undefined && itemAt(get, row)?.item;
      if (!item) return kept ?? null;
      const whole = isTask(item.record) && wentWrong(stepAt(get, item.record));
      return whole || opened.has(row.id) ? { said: saidOf(get, item), whole } : null;
    };
    const words = new Map(
      [...rows, ...done, ...[...opened.values()].flat()].map((row) => [
        row.id,
        wordsOf(row),
      ]),
    );
    return { route, tab: list, rows, done, opened, unfolded, words };
  });

  const listAtom = Atom.make((get) => {
    const held = get(heldAtom);
    const drawing = new Set<string>();
    const lines = linesOf(get, held?.rows ?? [], drawing);
    const isOpen = get(panel.atom).unfolded.has(DONE);
    return {
      empty: lines.length
        ? null
        : `${emptyWorkList(get(workListsAtom).phase, tab(get))}.`,
      lines,
      done: held?.done.length
        ? {
            key: DONE,
            title: "Done",
            folds: true,
            open: isOpen,
            count: held.done.length,
            items: isOpen ? linesOf(get, held.done, drawing, true) : [],
          }
        : null,
    };
  });
  // The item Escape folds: the innermost the user is in of those they opened.
  const openAtom = Atom.make((get) => {
    const { openItems } = get(panel.atom);
    if (!openItems || !panel.shows("work-list", get)) return null;
    let at = closestAcross(focused(get), ITEM);
    while (at && !openItems.includes(at.getAttribute("data-lf-key") ?? ""))
      at = closestAcross(at.parentElement, ITEM);
    return at?.getAttribute("data-lf-key") ?? null;
  });

  function toggleItem(key: string) {
    const open = [...(read(heldAtom)?.opened.keys() ?? [])];
    panel.setOpenItems(
      open.includes(key) ? open.filter((other) => other !== key) : [...open, key],
    );
  }
  function foldItem(key: string) {
    toggleItem(key);
    PubSub.publishUnsafe(panelActs, PanelAct.ItemFolded({ key }));
  }
  const arrive = (key: string, then: () => void) => {
    const route = panel.top();
    void goTo(key).then((arrived) => {
      if (arrived && panel.top() === route) then();
    });
  };
  // Comment, on a decision the page asks: the panel gives way to the place, where the
  // comment box opens.
  const comment = (key: string, target: string) =>
    arrive(key, () => {
      const node = elementById(target);
      const at = node ? aimTargetAt(node) : null;
      nav.closePanel();
      if (at) commentOn(at);
    });
  const show = (key: string) => arrive(key, nav.closePanel);
  function undo(key: string) {
    const record = readWork(read).byId.get(key);
    const gesture = record ? answerGesture(record, read) : null;
    if (gesture) withdraw(gesture);
  }

  return {
    list: listAtom,
    counts: Atom.make((get) => ({
      user: get(listsAtom).user.length,
      agent: get(tasksAtom).length,
    })),
    open: openAtom,
    toggleItem,
    comment,
    show,
    undo,
    foldItem,
    fitter,
    // The lines held follow the lists while the panel's box stands.
    bind: () => registry.mount(heldAtom),
  };
});
