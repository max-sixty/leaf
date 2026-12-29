/* The floating panel's work lists (`panel.js`), Questions and Tasks: the lines each opens
   with, which keep their places while it stands, what `work-list-view.ts` draws of them,
   the fit of a line that opens or folds, and the acts of both lists.

   Questions holds what waits on the user, a line each in page order. A question on the
   page is answered there, so its line goes to it (`goes`), and one asked in a thread
   opens to its message, which the first of them stands open on. Tasks holds the agent's
   work: what stopped or failed, with its reason, then what runs, what is ahead, and Done,
   for both lists. A goal there opens to its steps, and one that waits on a question leads
   to it in Questions. */
import { isTask } from "../lib/work-standing.js";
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
import { stepStanding, type StandingMark } from "../lib/standing-mark.js";
import { capitalized } from "../lib/words.js";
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

// A list's lines as it opened, by their records' ids: in Questions what each carries, and
// in Tasks whether it says whole what went wrong.
type Held = Readonly<{
  route: PanelRoute;
  tab: WorkListOwner;
  lines: ReadonlyMap<string, { also: readonly string[]; whole: boolean }>;
  /** The line Questions opens with standing open. */
  first: readonly string[];
}>;

// Tasks' order: what may need the user, then what the agent has in hand, then the rest.
const ORDER: readonly StandingMark[] = [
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
  /** Whether its press goes to the question on the page rather than opening the line. */
  goes: boolean;
  questionId: string | null;
  walked: boolean;
  name: ReturnType<typeof threadHeadingWords>;
  standing: StandingMark;
  /** What its mark says to assistive tech, or null where it wears none: every line of
   *  Questions waits on the user. */
  word: string | null;
  /** How much of a goal is done. */
  count: string | null;
  /** What was last said of it. */
  said: readonly WordPart[];
  /** Whether that stands whole. */
  whole: boolean;
  age: AgeProps | null;
  /** The goal a question stands under, or the part of the page. */
  under: Inline | null;
  /** The question a goal waits on, which its mark leads to. */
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

const orderOf = (step: PlanStep) => ORDER.indexOf(stepStanding(step));
const wentWrong = (step: PlanStep) =>
  ["stalled", "failed"].includes(stepStanding(step));

// What a step's mark reads as to assistive tech, which hears no mark: how it ended,
// whose turn its question is, or the word its task says on every other surface.
const wordOf = ({ outcome, lead }: PlanStep, standing: StandingMark, agent: string) =>
  outcome
    ? capitalized(outcome)
    : standing === "user"
      ? "Waiting on me"
      : standing === "agent"
        ? `Waiting on ${agent}`
        : ownTaskWord(lead, agent).text;

// A goal without the questions in it, which stands in Tasks where the agent's own work on
// it does: where it waits on a question, at a step that stopped or runs, else as one not
// started.
const ownWork = (goal: PlanStep): PlanStep => {
  const steps = goal.steps.filter(({ record }) => isTask(record)).map(ownWork);
  if (goal.lead === goal.record || isTask(goal.lead)) return { ...goal, steps };
  const speaks = steps
    .flatMap(withSteps)
    .filter(({ record, open }) => open && ["stalled", "running"].includes(record.state))
    .toSorted((one, other) => orderOf(one) - orderOf(other))[0];
  return { ...goal, steps, lead: speaks?.record ?? goal.record };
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
        line: item.record.start?.text ? agentSays(item.record.start.text) : null,
        since: item.record.start?.ts ?? null,
      }
    : {
        line: workflowStep(item.workflow),
        since: item.workflow?.ts ?? null,
      }),
});

// What a line offers for an answer: once answered, the answer, whom it went to, Undo while
// it can be taken back, and the thread that waits on the user since; a reply to the thread
// that asks an open question in words; or nothing.
type Answers =
  | { readonly kind: "none" }
  | {
      readonly kind: "answered";
      readonly ending: readonly WordPart[];
      readonly handoff: ReturnType<typeof workStatus> | null;
      readonly canUndo: boolean;
      readonly waitingThread: string | null;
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
  return walk?.kind === "question" ? walk.target : null;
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
      if (!view || (opening !== before.opening && (same || !item))) return;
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
    const own = ownWork(step);
    const { lead, outcome, open, done, total } = own;
    const { id } = step.record;
    const stands = get(listsAtom).standing.get(id);
    const item = stands?.item ?? unlisted(step.record);
    const list = stands?.list ?? "done";
    const isGoal = total > 0 || step.steps.length > 0;
    const record = asksQuestion(item) ? item.record : null;
    // One that carries a message asked about it opens to that.
    const goes =
      record?.source.kind === "widget" && record.thread === null && !also.length;
    const opened = !goes && opens(get).includes(id);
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
    // its plain text stands under the thread's name. A widget asked in a thread draws its
    // message's live widgets, once per message across the view (`drawing`).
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
    const gesture = answered && record ? answerGesture(record, get) : null;
    const canShow = arrivesAtWith(get, item);
    const commentPlace =
      get(runtimeAtoms.hostAvailable) &&
      (goes || opened) &&
      list === "user" &&
      canShow &&
      record?.source.kind === "widget" &&
      record.thread === null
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
            ending: runOf(questionEnding(record)),
            handoff: (next && workStatus(next, get(agentAtom))) ?? null,
            canUndo: Boolean(gesture),
            waitingThread: waiting?.thread.key ?? null,
          }
        : list !== "user"
          ? NO_ANSWERS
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
    const answer = question?.source.kind === "widget" ? question.answer?.says : null;
    const speaks = isGoal && outcome === null && lead !== step.record;
    // What was last said of it: the step that speaks for a goal, what a question asks or
    // how it was answered, or a task's own answer, state and line.
    const result = answer || (work?.line ? null : workResult(get, item));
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
              (reason ||
                (state === "on_hold" &&
                  "detail" in item.record &&
                  item.record.detail) ||
                !isOwn(item))
                ? runOf(work.word ?? "")
                : [],
              work?.line ? runOf(work.line) : [],
            ],
    );
    const since = isGoal && open ? null : (work?.since ?? ending?.ended ?? null);
    const standing = stepStanding(step);
    const asked = step.steps.flatMap(withSteps).find(isAsked)?.record;
    return {
      key: id,
      list,
      opened,
      goes,
      questionId: record?.id ?? null,
      walked,
      name,
      standing,
      word: wordOf(step, standing, agent),
      count: isGoal ? `${done} of ${total}` : null,
      said,
      whole,
      age: since ? ageProps(since, get) : null,
      under: null,
      waits: asked
        ? {
            // A decision's line carries the question asked about it.
            key:
              heldQuestions(get).find(({ also }) => also.includes(asked.id))?.id ??
              asked.id,
            title: workListTitleWith(get, asked),
          }
        : null,
      steps: opened
        ? step.steps
            .filter(({ record: under }) => isTask(under))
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
        .map((step) => [step.record.id, { also: [], whole: wentWrong(step) }]),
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
    // The first question that opens.
    const first = heldQuestions(get).find(
      ({ id, record, also }) =>
        lines.has(id) && (record.thread !== null || also.length),
    )?.id;
    return {
      route,
      tab: tab(get),
      lines,
      first: before?.first ?? (asks && first ? [first] : []),
    };
  });
  // What stands open: what the user or the walk opened, and until then Questions' `first`.
  const opens = (get: AtomRead): readonly string[] => {
    return get(panelAtom).openItems ?? get(heldAtom)?.first ?? [];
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
    const goalOf = (ids: readonly string[]) =>
      [...steps.values()].find((goal) =>
        goal.steps.some(({ record }) => ids.includes(record.id)),
      );
    const lines = [...held].flatMap(([id, line]) => {
      // A question the agent holds back since is on no list, and keeps its line.
      const record =
        standing.get(id)?.item.record ??
        steps.get(id)?.record ??
        get(workAtom).byId.get(id);
      if (!record) return [];
      if (owner === "agent")
        return [lineOf(get, steps.get(id) ?? leaf(record), drawing, line)];
      const goal = goalOf([id, ...line.also])?.record;
      const drawn = lineOf(get, leaf(record), drawing, line);
      // The goal it stands under, else, where its line would say nothing more, the part of
      // the page it stands in.
      const at = drawn.goes && !drawn.said.length && placeOf(get, record);
      const part = at && partOver(get, at);
      const under = goal
        ? workListTitleWith(get, goal)
        : part
          ? addressableLabelWith(get, part)
          : null;
      return [{ ...drawn, under, word: null }];
    });
    // What went wrong in a goal stands in its story while that is open.
    const under = ({ steps }: WorkLine): string[] =>
      steps.flatMap((step) => [step.key, ...under(step)]);
    const inStory = new Set(lines.flatMap(under));
    // What is in a goal still open is told there.
    const told = new Set(
      get(planAtom)
        .filter((goal) => goal.open)
        .flatMap(withSteps)
        .flatMap(({ record }) => (isTask(record) ? [record.id] : [])),
    );
    const finished = done.filter(({ id }) => !held.has(id) && !told.has(id));
    const isOpen = get(panelAtom).unfolded.has(DONE);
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
