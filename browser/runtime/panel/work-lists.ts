/* The floating panel's work lists (`panel.js`), Questions and Tasks: the lines each opens
   with, which keep their places while it stands, what `work-list-view.ts` draws of them,
   the fit of a line that opens or folds, and the acts of both lists.

   Questions holds what waits on the user, a line each, and the first stands open, so a
   digit answers it at once. Tasks holds the agent's work: what stopped or failed, with
   its reason, then what runs, what is ahead, and Done, for both lists. A goal there
   opens to its steps, and one that waits on a question leads to it in Questions. */
import { shownView } from "./panel-nodes.js";
import { documentRuntime } from "../base/effect-runtime.js";
import {
  setOpenItems,
  panelAtom,
  panelNow,
  panelShows,
  panelTop,
  panelTrail,
  selectWorkListTab,
} from "./panel-state.js";
import { closePanel, openPanel } from "./panel-nav.js";
import { growView, heldHeight } from "./box-motion.js";
import { Atom, Option, Effect } from "/vendor/effect-ui.js";
import { PanelAct, tellView } from "./panel-events.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { agentSays, inlineWords, runOf, type WordPart } from "../base/voice.js";
import { elementMatrix } from "../dom/element-axes.js";
import { focused, pressLed } from "../dom/focus.js";
import { inlineText, type Inline } from "../lib/inline.js";
import { closestAcross } from "../lib/shadow-tree.js";
import { aimTargetAt } from "../readings/anchor-resolution.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { elementById } from "../readings/passages.js";
import { answerWordsWith, questionEndingWith } from "../records/questions/answer.js";
import { answeredInWords } from "../records/questions/model.js";
import { shownWalk } from "../records/walk-position.js";
import { questionPlace, workAtom, readWork } from "../records/work/place.js";
import { choicesOf } from "../records/questions/offered.js";
import {
  messageReading,
  threadHeadingWords,
  threadName,
} from "../records/thread/messages.js";
import { threadStateAtom } from "../records/thread/state.js";
import { ownTaskWord, workflowStep } from "../records/thread/workflow.js";
import { offlineInteractive, runtimeAtoms } from "../state/context.js";
import { shortAgo } from "../state/clock.js";
import { packageReads } from "../records/thread/destination.js";
import {
  planAtom,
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
import { isTask } from "../state/work/source.js";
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
import { arrivesAtWith, heldQuestions, questionStop } from "./question-stops.js";
import { CommentBox } from "../annotations/composing/box.js";
import { PageNavigation, Undo } from "../records/app-services.js";

type PanelWorkList = WorkListOwner | "done";
const ITEM = ".lf-fp-work-item";

// A list's lines as it opened, by their records' ids: in Questions what each carries, and
// in Tasks whether it says whole what went wrong.
type Held = Readonly<{
  route: PanelRoute;
  tab: WorkListOwner;
  lines: ReadonlyMap<string, { also: readonly string[]; whole: boolean }>;
}>;

// What each state reads as to assistive tech, which hears no mark, and its mark, a ring
// where it has none.
const STATES = Object.freeze({
  waiting: "Not started",
  running: "Under way",
  done: "Done",
  failed: "Failed",
  dropped: "Dropped",
});
const MARKS: Readonly<Record<string, string>> = Object.freeze({
  done: "check",
  running: "activity",
  stalled: "waiting",
  on_hold: "pause",
  failed: "cross",
  dropped: "subtract",
});
// Tasks' order: what may need the user, then what the agent has in hand, then the rest.
const ORDER = ["stalled", "failed", "running", "waiting", "on_hold", "later"];

/** A line of a list, as `work-list-view.ts` draws it. */
export type WorkLine = Readonly<{
  key: string;
  list: PanelWorkList;
  opened: boolean;
  questionId: string | null;
  walked: boolean;
  name: ReturnType<typeof threadHeadingWords>;
  asks: boolean;
  face: string;
  word: string;
  mark: string | null;
  /** How much of a goal is done, from 0 to 1. */
  share: number | null;
  count: string | null;
  /** What was last said of it. */
  said: readonly WordPart[];
  /** Whether that stands whole. */
  whole: boolean;
  age: AgeProps | null;
  /** The goal a question stands under. */
  under: Inline | null;
  /** The question a goal waits on. */
  waits: Readonly<{ key: string; title: Inline }> | null;
  steps: readonly WorkLine[];
  prompt: string;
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

// Pre-computed relative age props for `PanelAge` (`panel-helpers.ts`), evaluated inside
// the panel's frame atom so clock ticks stay subscribed.
const ageProps = (ts: string, get: AtomRead = readAtom): AgeProps => ({
  datetime: ts,
  text: shortAgo(get, ts),
});

const leaf = (record: Question | Task): PlanStep => {
  const outcome = record.outcome ?? (record.next_actor === null ? "done" : null);
  const open = outcome === null;
  return { record, lead: record, outcome, steps: [], done: 0, total: 0, open };
};
const withSteps = (step: PlanStep): PlanStep[] => [
  step,
  ...step.steps.flatMap(withSteps),
];
const isAsked = ({ record, steps }: PlanStep) =>
  !steps.length && record.next_actor === "user";

// Where a step stands, and for an ended one how it ended. Work the agent hasn't taken in
// waits its turn, however long it has.
const faceOf = ({ outcome, lead }: PlanStep) =>
  outcome ??
  (lead.state === "ended"
    ? "done"
    : lead.reason === "undelivered"
      ? "waiting"
      : lead.state);
const orderOf = (step: PlanStep) => ORDER.indexOf(faceOf(step));

// A stalled, on-hold, deferred, or reason-bearing step (terminal dialog, handed back)
// says so in the word its record says on every other surface, and one waiting on the
// user says that.
const wordOf = (step: PlanStep, agent: string) => {
  const face = faceOf(step);
  if (step.outcome === null && (!(face in STATES) || step.lead.reason !== null))
    return ownTaskWord(step.lead, agent).text;
  return face === "waiting" && step.lead.next_actor === "user"
    ? "Waiting on me"
    : STATES[face as keyof typeof STATES];
};

// A goal without the questions it waits on, which stands where the agent's own work on it
// does.
const ownWork = (goal: PlanStep): PlanStep => {
  if (!goal.steps.length || !goal.open) return goal;
  const steps = goal.steps.filter((step) => !isAsked(step)).map(ownWork);
  const speaks = steps
    .flatMap(withSteps)
    .filter(({ record, open }) => open && record.next_actor === "agent")
    .toSorted((one, other) => orderOf(one) - orderOf(other))
    .find(({ record }) => ["stalled", "running"].includes(record.state));
  const lead = goal.lead.next_actor === "user" && speaks ? speaks.record : goal.lead;
  return { ...goal, steps, lead };
};
// The steps that failed in a goal still open, unless what opened under one took its place.
const failedIn = (step: PlanStep): PlanStep[] =>
  step.steps.length
    ? step.open
      ? step.steps.flatMap(failedIn)
      : []
    : step.outcome === "failed"
      ? [step]
      : [];

// What the agent is doing about an item on its list: the word for the stage it
// stands at, the line its running step wrote while one runs, each said by whoever
// says it, and since when.
const workOn = (item: CurrentWorkListItem, agent: string) => ({
  word: workStatus(item, agent),
  ...(item.kind === "task" && item.record.source.kind === "task"
    ? {
        line: item.record.start ? agentSays(item.record.start.text) : null,
        since: item.record.start?.ts ?? null,
      }
    : {
        line: workflowStep(item.workflow),
        since: item.workflow?.ts ?? null,
      }),
});

// What an open line offers for an answer: once answered, the answer, whom it went to, Undo while it can be taken back, and the thread
// that waits on the user since; for an open question, its choices; else a reply to the
// thread that asks it in words; or nothing.
type Answers =
  | { readonly kind: "none" }
  | {
      readonly kind: "answered";
      readonly ending: readonly WordPart[];
      readonly handoff: ReturnType<typeof workStatus> | null;
      readonly canUndo: boolean;
      readonly waitingThread: string | null;
    }
  | {
      readonly kind: "choices";
      readonly choices: NonNullable<ReturnType<typeof choicesOf>>;
    }
  | { readonly kind: "reply"; readonly thread: string };
const NO_ANSWERS: Answers = { kind: "none" };
const DONE = "done";

const isOwn = ({ record }: CurrentWorkListItem) => record.source.kind === "task";
// The row a record has on no list, as a goal waiting on its step has none.
const unlisted = (record: Question | Task) =>
  ({
    kind: isTask(record) ? "task" : "question",
    id: record.id,
    owner: isTask(record) ? "agent" : "user",
    subject: { kind: "page" },
    thread: record.thread,
    also: [],
    workflow: null,
    record,
  }) as CurrentWorkListItem;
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
  const entry = get(runtimeAtoms.undo).find(
    ({ event }) => event.id === id || event.attempt === id,
  );
  return entry?.event ?? null;
};

// A work list's empty text (state/work-lists.js, `emptyWorkList`), as a sentence.
const emptyListText = (owner: WorkListOwner, get: AtomRead = readAtom) =>
  `${emptyWorkList(get(workListsAtom).phase, owner)}.`;

// The stop the `q` walk stands on while the field shows it (records/walk-position.js,
// `shownWalk`): its row in Questions wears the ring a focused row wears, and the list
// brings it into view as the walk reaches it (work-list-view.js, `WalkedCard`), so the
// list follows the walk rather than standing where it was.
const walkedStop = (get: AtomRead = readAtom) => {
  const walk = shownWalk(get);
  return walk?.kind === "work-list" ? walk.target : null;
};

// An own task's word in a message's head hands its task here
// (records/thread/messages.js): Tasks opens at the task's row with its card
// open, which says what the agent is doing about it and where it stands among the
// rest. The keys land on the row's line, as `g Q` lands on a list's first row; a
// pointer leaves focus on the view (panel-view.js, `TaskShown`), and the card stands in
// view either way (`fitter`).
export function showTask(task: string) {
  Atom.batch(() => {
    selectWorkListTab("agent");
    if (!panelShows("work-list")) openPanel({ view: "work-list" }, { focus: false });
    const over = readAtom(planAtom)
      .flatMap(withSteps)
      .filter((goal) => withSteps(goal).some(({ record }) => record.id === task));
    setOpenItems([...new Set([...over.map(({ record }) => record.id), task])]);
  });
  tellView(PanelAct.TaskShown({ key: task, press: pressLed() }));
}
/** The question a goal waits on, open on its line in Questions. */
export function goToQuestion(key: string) {
  Atom.batch(() => {
    selectWorkListTab("user");
    setOpenItems([key]);
  });
  tellView(PanelAct.QuestionShown({ key }));
}

export const createWorkLists = Effect.gen(function* () {
  const { commentOn } = yield* CommentBox;
  const { goTo } = yield* PageNavigation;
  const { withdraw } = yield* Undo;
  const tab = (get: AtomRead) => get(panelAtom).workListTab;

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
  // A card opening or folding changes the view's height only by what the list makes
  // it: opened, by what the card lacks below the view's foot, and folded, by the room
  // the list then leaves empty. So the pressed line holds still unless the view must
  // grow to show its card, and then rises only by the room the card needs.
  // The draw that shows the card fits it, whether a press on its line or an own task's
  // word in a thread (`showTask`) opened it, and an opening that starts with none fits
  // nothing. The panel runs the fitting after each draw of its state for as long as its
  // box stands (panel.js, `bind`), which keeps the card it last fitted.
  function fitter() {
    let fitted = {
      opening: "",
      items: null as readonly string[] | null,
      item: null as string | null,
      seen: true,
    };
    return () => {
      const { opening, openItems: items } = panelNow();
      const before = fitted;
      const same = items === before.items;
      if (same && opening === before.opening && before.seen) return;
      const item = same
        ? before.item
        : (items?.findLast((key) => !before.items?.includes(key)) ?? null);
      fitted = { opening, items, item, seen: true };
      const view = panelShows("work-list") ? shownView() : null;
      if (!view || (opening !== before.opening && !item)) return;
      const card =
        item === null
          ? null
          : view.querySelector(`${ITEM}[data-lf-key="${CSS.escape(item)}"]`);
      const change =
        before.seen && heldHeight() !== null
          ? roomFor(view, card) || roomFor(view, null)
          : 0;
      if (change) {
        // The draw that shows the view at its new height brings the card into sight.
        fitted = { ...fitted, seen: false };
        growView(change);
      } else if (card) scrollIntoView(card, { block: "nearest", within: view });
    };
  }
  function roomFor(view: HTMLElement, card: Element | null) {
    const scale = elementMatrix(view).d;
    const foot =
      view.getBoundingClientRect().bottom -
      scale * Number.parseFloat(getComputedStyle(view).paddingBottom);
    const end = (card ?? view.lastElementChild)?.getBoundingClientRect().bottom;
    if (end === undefined) return 0;
    return (card ? Math.max(0, end - foot) : Math.min(0, end - foot)) / scale;
  }

  // One line's props for `workListView`: a question, a task or a goal over its steps, open
  // in place while it is among `opens`. `drawing` collects the ids of the messages this
  // paint has drawn so far, so a later line offers a widget's choices of its own in place
  // of one already drawn, and the walk's stops, whose first line alone wears its ring.
  function lineOf(
    get: AtomRead,
    step: PlanStep,
    drawing: Set<string>,
    { also = [] as readonly string[], whole = false } = {},
  ): WorkLine {
    const { lead, outcome, open, done, total } = ownWork(step);
    const { id } = step.record;
    const stands = get(listsAtom).standing.get(id);
    const item = stands?.item ?? unlisted(step.record);
    const list = stands?.list ?? "done";
    const isGoal = total > 0 || step.steps.length > 0;
    const opened = opens(get).includes(id);
    const record = asksQuestion(item) ? item.record : null;
    const threads = item.thread || also.length ? get(threadStateAtom) : null;
    const thread = item.thread && threads ? threadByKey(item.thread, threads) : null;
    const inWords = record !== null && answeredInWords(record);
    const asking =
      inWords && thread
        ? thread.msgs.find((candidate) => candidate.id === record.message)
        : null;
    const holding =
      record?.source.kind === "widget" && thread
        ? (thread.msgs.find((candidate) => candidate.id === record.message) ?? null)
        : null;
    const reader = !packageReads();
    // A question asked in words opens to its whole thread message (work-list-view.js,
    // `askedMessage`), images and all, when Leaf's reader owns conversations; otherwise
    // its plain text stands under the thread's name. A widget asked in a thread draws its message's
    // live widgets directly in the card (once per message across the view via `drawing`),
    // so only a second card sharing that message falls back to `choicesOf`.
    const shown = asking ?? (holding && !drawing.has(holding.id) ? holding : null);
    const message =
      opened && shown && thread && reader ? { thread, reading: shown } : null;
    if (message) drawing.add(message.reading.id);
    const title =
      asking && thread ? threadName(thread) : workListTitleWith(get, item.record);
    const asksIn = message
      ? ""
      : asking
        ? messageReading(asking, { agent: get(agentAtom), workflows: [] }).body
            .plainText
        : record?.prompt.text;
    const prompt = asksIn && asksIn.trim() !== inlineText(title).trim() ? asksIn : "";
    const pageWork = also.length ? get(workAtom) : null;
    const carried = also.flatMap((id) => {
      const other = pageWork?.byId.get(id);
      if (!other) return [];
      const where = other.thread && threads ? threadByKey(other.thread, threads) : null;
      if (!where) return [];
      const asked = where.msgs.find((candidate) => candidate.id === other.message);
      return asked ? [{ record: other, thread: where, message: asked }] : [];
    });
    const conversation = thread ?? carried[0]?.thread ?? null;
    const waiting = carried.find(({ record: other }) => other.next_actor === "user");
    // The thread's own name, a title on its way said so, else the item's words.
    const name =
      thread && inlineText(title) === inlineText(threadName(thread))
        ? threadHeadingWords(get, thread)
        : { pending: false, name: title, titled: false };
    const answered = Boolean(record && record.state === "ended");
    const choices =
      record && !answered && record.source.kind === "widget" && !(holding && message)
        ? choicesOf(get, record)
        : null;
    const gesture = answered && record ? answerGesture(record, get) : null;
    const canShow = arrivesAtWith(get, item);
    const commentPlace =
      !offlineInteractive &&
      opened &&
      list === "user" &&
      canShow &&
      record &&
      record.thread === null &&
      record.source.kind === "widget"
        ? questionPlace(record, pageWork ?? get(workAtom), null, get)
        : null;
    const commentTarget = (commentPlace?.node ?? commentPlace?.source)?.id || null;
    // What the card offers for an answer (`Answers`). Discuss leads to the item's
    // thread but where the answer's own presses do.
    const ending = !record && item.record.state === "ended" ? itemEnding(item) : null;
    const next = answered && record ? deliveryFor(get, record.id) : null;
    const answers: Answers =
      answered && record
        ? {
            kind: "answered",
            ending: runOf(questionEndingWith(get, record)),
            handoff: (next && workStatus(next, get(agentAtom))) ?? null,
            canUndo: Boolean(gesture),
            waitingThread: waiting?.thread.key ?? null,
          }
        : list !== "user"
          ? NO_ANSWERS
          : choices?.length
            ? { kind: "choices", choices }
            : inWords && thread
              ? { kind: "reply", thread: thread.key }
              : NO_ANSWERS;
    const stop = questionStop(item.record).key;
    const walked = list === "user" && !drawing.has(stop) && walkedStop(get) === stop;
    if (list === "user") drawing.add(stop);
    const agent = get(agentAtom);
    const work = list === "agent" ? workOn(item, agent) : null;
    const { state, reason } = item.record;
    const question = work ? questionFor(get, id) : null;
    const answer =
      question?.source.kind === "widget" ? answerWordsWith(get, question) : null;
    const speaks =
      isGoal && outcome === null && lead.next_actor === "agent" && lead !== step.record;
    // What was last said of it: the step that speaks for a goal, what a question asks or
    // how it was answered, or a task's own answer, state and line.
    const result = answer || (ending ? workResult(get, item) : null);
    const said = parted(
      isGoal && outcome === null
        ? speaks
          ? [
              lead.state === "stalled" ? runOf(ownTaskWord(lead, agent)) : [],
              [inlineWords(workListTitleWith(get, lead))],
            ]
          : []
        : answers.kind === "answered"
          ? [answers.ending]
          : [
              prompt ? [prompt] : [],
              result ? [inlineWords(result)] : [],
              work &&
              state !== "running" &&
              (reason || state === "on_hold" || !isOwn(item))
                ? runOf(work.word ?? "")
                : [],
              work?.line ? runOf(work.line) : [],
            ],
    );
    const since = isGoal && open ? null : (work?.since ?? ending?.ended ?? null);
    const face = faceOf(ownWork(step));
    // A goal standing open leaves the questions of the goals in it to their lines.
    const asked = (opened ? step.steps : step.steps.flatMap(withSteps)).find(
      isAsked,
    )?.record;
    const asks = outcome === null && item.record.next_actor === "user" && !isGoal;
    return {
      key: id,
      list,
      opened,
      questionId: record?.id ?? null,
      walked,
      name,
      asks,
      face,
      word:
        isGoal && open
          ? `${wordOf(step, agent)}, ${done} of ${total}`
          : wordOf(step, agent),
      mark: asks ? "inbox" : isGoal && open ? null : (MARKS[face] ?? null),
      share: isGoal && open ? done / Math.max(total, 1) : null,
      count: isGoal ? `${done} of ${total}` : null,
      said,
      whole,
      age: since ? ageProps(since, get) : null,
      under: null,
      waits: asked ? { key: asked.id, title: workListTitleWith(get, asked) } : null,
      steps: opened
        ? step.steps
            .filter((under) => !isAsked(under))
            .map((under) => lineOf(get, under, drawing))
        : [],
      prompt,
      message: message && {
        threadKey: message.thread.key,
        messageKey: message.reading.key,
      },
      // Each record the line carries, as its message where Leaf's reader draws it, else
      // its words.
      carried: carried.map(({ thread: where, message: asked }) => ({
        threadKey: where.key,
        messageKey: asked.key,
        text: reader
          ? null
          : messageReading(asked, { agent, workflows: [] }).body.plainText,
      })),
      canShow,
      commentTarget,
      answers,
      discussThread:
        answers.kind === "answered" || answers.kind === "reply"
          ? null
          : (conversation?.key ?? null),
    };
  }
  // Questions' lines as it opens: what waits on the user, in the order the walk steps
  // through, with those of `before` that are answered.
  const questionLines = (get: AtomRead, before: Held | null): Held["lines"] => {
    const carried = new Set(
      [...(before?.lines.values() ?? [])].flatMap((line) => line.also),
    );
    return new Map(
      heldQuestions(get)
        .filter(
          ({ id, record }) =>
            before?.lines.has(id) || (record.next_actor === "user" && !carried.has(id)),
        )
        .map(({ id, also }) => [id, before?.lines.get(id) ?? { also, whole: false }]),
    );
  };
  // Tasks' lines as it opens. A task in a goal stands on its goal's line, and on one of its
  // own where it failed.
  const taskLines = (get: AtomRead): Held["lines"] => {
    const plan = get(planAtom);
    const planned = new Set(plan.flatMap(withSteps).map(({ record }) => record.id));
    const loose = (items: readonly CurrentWorkListItem[]) =>
      items.filter(({ id }) => !planned.has(id)).map(({ record }) => leaf(record));
    const { agent, done } = get(listsAtom);
    const goals = plan.filter((goal) => goal.open);
    const failed = [...goals.flatMap(failedIn), ...loose(done).flatMap(failedIn)];
    return new Map(
      [...goals.map(ownWork), ...loose(agent), ...failed]
        .toSorted((one, other) => orderOf(one) - orderOf(other))
        .map((step) => [
          step.record.id,
          { also: [], whole: ["stalled", "failed"].includes(faceOf(step)) },
        ]),
    );
  };
  // The lines the list opened with stand in their places while it does, and under a view
  // opened over it: what is answered or ends changes its line where it stands, and what is
  // new waits, until the walk goes to a question that is.
  const heldAtom = Atom.make((get): Held | null => {
    const route = panelTrail(get)
      .slice(-2)
      .findLast(({ view }) => view === "work-list");
    if (!route) return null;
    const self = Option.getOrNull(get.self<Held | null>());
    const before = self?.route === route && self.tab === tab(get) ? self : null;
    const asks = tab(get) === "user";
    const to = asks ? walkedStop(get) : null;
    const lists = (id: string) => before?.lines.has(id);
    const isNew =
      to !== null &&
      heldQuestions(get).some(
        ({ id, record }) => questionStop(record).key === to && !lists(id),
      );
    if (before?.lines.size && !isNew) return before;
    const lines = asks ? questionLines(get, before) : taskLines(get);
    return { route, tab: tab(get), lines };
  });
  // What stands open: what the user or the walk opened, and until then Questions' first.
  const opens = (get: AtomRead): readonly string[] => {
    const { openItems } = get(panelAtom);
    if (openItems) return openItems;
    const held = get(heldAtom);
    return held?.tab === "user" ? [...held.lines.keys()].slice(0, 1) : [];
  };

  const listAtom = Atom.make((get) => {
    const owner = tab(get);
    const held = get(heldAtom)?.lines ?? new Map<string, never>();
    const { standing, done } = get(listsAtom);
    const drawing = new Set<string>();
    const steps = new Map(
      get(planAtom)
        .flatMap(withSteps)
        .map((step) => [step.record.id, step]),
    );
    const goalOf = (id: string) =>
      [...steps.values()].find((goal) =>
        goal.steps.some(({ record }) => record.id === id),
      );
    const lines = [...held].flatMap(([id, line]) => {
      const record = standing.get(id)?.item.record ?? steps.get(id)?.record;
      if (!record) return [];
      if (owner === "agent")
        return [lineOf(get, steps.get(id) ?? leaf(record), drawing, line)];
      const goal = goalOf(id)?.record;
      const under = goal ? workListTitleWith(get, goal) : null;
      return [{ ...lineOf(get, leaf(record), drawing, line), under }];
    });
    // What went wrong in a goal stands in its story while that is open.
    const under = ({ steps }: WorkLine): string[] =>
      steps.flatMap((step) => [step.key, ...under(step)]);
    const inStory = new Set(lines.flatMap(under));
    // An answered question the agent has yet to act on is the answer it owes, and what is
    // in a goal still open is told there.
    const told = new Set(
      get(planAtom)
        .filter((goal) => goal.open)
        .flatMap(withSteps)
        .map(({ record }) => record.id),
    );
    const finished = done.filter(
      ({ id }) => !held.has(id) && !told.has(id) && !deliveryFor(get, id),
    );
    const isOpen = get(panelAtom).unfolded.has(DONE);
    const digits = lines.find(
      ({ asks, opened, answers }) => asks && opened && answers.kind === "choices",
    );
    return {
      empty: lines.length ? null : emptyListText(owner, get),
      lines: lines.filter(({ key }) => !inStory.has(key)),
      done:
        owner === "agent" && finished.length
          ? {
              key: DONE,
              title: "Done",
              folds: true,
              open: isOpen,
              count: finished.length,
              items: isOpen
                ? finished.map(({ record }) => lineOf(get, leaf(record), drawing))
                : [],
            }
          : null,
      // The question the digits answer from every line.
      digits: digits?.questionId ?? null,
    };
  });
  // The item Escape folds: the innermost the user is in of those they opened.
  const openAtom = Atom.make((get) => {
    const { openItems } = get(panelAtom);
    if (!openItems || !panelShows("work-list", get)) return null;
    let at = closestAcross(focused(get), ITEM);
    while (at && !openItems.includes(at.getAttribute("data-lf-key") ?? ""))
      at = closestAcross(at.parentElement, ITEM);
    return at?.getAttribute("data-lf-key") ?? null;
  });

  function toggleItem(key: string) {
    const open = opens(readAtom);
    setOpenItems(
      open.includes(key) ? open.filter((other) => other !== key) : [...open, key],
    );
  }
  function foldItem(key: string) {
    toggleItem(key);
    tellView(PanelAct.ItemFolded({ key }));
  }
  const arrive = (key: string, then: () => void) => {
    const route = panelTop();
    void goTo(key).then((arrived) => {
      if (arrived && panelTop() === route) then();
    });
  };
  // Comment, on a decision the page asks: the panel gives way to the place, where the
  // comment box opens.
  const comment = (key: string, target: string) =>
    arrive(key, () => {
      const node = elementById(target);
      const at = node ? aimTargetAt(node) : null;
      closePanel();
      if (at) commentOn(at);
    });
  const show = (key: string) => arrive(key, closePanel);
  function undo(key: string) {
    const record = readWork(readAtom).byId.get(key);
    const gesture = record ? answerGesture(record) : null;
    if (gesture) withdraw(gesture);
  }

  return {
    list: listAtom,
    lists: listsAtom,
    open: openAtom,
    toggleItem,
    comment,
    show,
    undo,
    foldItem,
    fitter,
    // The lines held follow the lists while the panel's box stands.
    bind: () => documentRuntime.registry.mount(heldAtom),
  };
});
