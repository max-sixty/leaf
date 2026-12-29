/* The floating panel's work lists (`panel.js`), Questions and Tasks: the lines each opens
   with, which keep their places while it stands, what `work-list-view.ts` draws of them,
   the fit of a line that opens or folds, and the acts of both lists.

   Each record has one place while a list stays open: on a line of its own, among the
   steps of its goal, or in Done (`Place`). The list takes its places as it opens, and a
   line or Done takes its own again as the user unfolds it, with the words it then said,
   whose room it keeps. So news changes what a line says in the room it has, and what is
   new waits, but for what the user's own act brings.

   Questions holds what waits on the user, a line each in page order. A question on the
   page is answered there, so its line goes to it (`goes`), and one asked in a thread
   opens to its message, which the first of them stands open on. Tasks holds the agent's
   work: what stopped or failed, with its reason, then what runs, what is ahead, and Done,
   for both lists. A goal there opens to its steps, whose questions go to their places. */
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
import { Atom, Option, Effect } from "/vendor/effect-ui.js";
import { PanelAct, tellView } from "./panel-events.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { agentSays, inlineWords, runOf, type WordPart } from "../base/voice.js";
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
  planIndexAtom,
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

/** Where a record stands while its list stays open. An answer the agent still owes work on
 *  goes by the question it answered, whose place it keeps once that work ends. */
type Place = Readonly<{
  id: string;
  /** The thread an update stands in, whose newest update takes its place. */
  thread: string | null;
  /** What a question's line carries besides it. */
  also: readonly string[];
  steps: readonly Place[];
  /** What it said as the list opened or as the user last unfolded it, and whether its
   *  line gives that its whole room, as one that went wrong does. */
  said: readonly WordPart[];
  whole: boolean;
}>;
type Held = Readonly<{
  route: PanelRoute;
  tab: WorkListOwner;
  places: readonly Place[];
  done: readonly Place[];
  /** The lines that stand open, and whether Done does. */
  opened: readonly string[];
  unfolded: boolean;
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
  /** Whether its press goes to the question rather than opening the line, which one that
   *  carries a message asked about it does. */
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
  /** What was last said of it, and what that was as its place was taken, whose room it
   *  keeps. */
  said: readonly WordPart[];
  held: readonly WordPart[];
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

const withSteps = (step: PlanStep): PlanStep[] => [
  step,
  ...step.steps.flatMap(withSteps),
];
// Where the agent's own work on it stands, for its place in Tasks: at the step of a goal
// that went wrong or runs, else at the goal itself.
const rankOf = ({ record, outcome }: PlanStep) =>
  ORDER.indexOf(outcome ?? (record.state === "ended" ? "done" : record.state));
const speaker = (goal: PlanStep) =>
  withSteps(goal)
    .slice(1)
    .filter(
      (step) =>
        isTask(step.record) && !step.steps.length && [0, 1, 2].includes(rankOf(step)),
    )
    .toSorted((one, other) => rankOf(one) - rankOf(other))[0] ?? goal;
const wentWrong = (step: PlanStep) =>
  !step.steps.length && ["stalled", "failed"].includes(stepStanding(step));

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
  const entry = get(runtimeAtoms.undo).find(
    ({ event }) => event.id === id || event.attempt === id,
  );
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
export function showTask(task: string) {
  Atom.batch(() => {
    selectWorkListTab("agent");
    if (!panelShows("work-list")) openPanel({ view: "work-list" }, { focus: false });
    const index = readAtom(planIndexAtom);
    const over: string[] = [task];
    for (let at = index.get(task); at?.goal; at = index.get(at.goal.record.id))
      over.unshift(at.goal.record.id);
    setOpenItems(over);
  });
  tellView(PanelAct.TaskShown({ key: task, press: pressLed() }));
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
  // A line or Done comes into sight as the user opens it, as much as the view holds, which
  // fits it already up to the panel's room (box-motion.js, `listShows`). The panel runs
  // this after each draw while its box stands (panel.js, `bind`).
  function fitter() {
    let shown: readonly string[] = [];
    return () => {
      const { openItems, unfolded } = panelNow();
      const before = shown;
      shown = [...(openItems ?? []), ...(unfolded.has(DONE) ? [DONE] : [])];
      const opened = shown.findLast((key) => !before.includes(key));
      const view = opened && panelShows("work-list") ? shownView() : null;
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

  // The row of the record a place is of, as it stands now: on a list, in the plan, held
  // back since by the agent, or, for an update, the newest in its thread.
  const itemAt = (get: AtomRead, { id, thread }: Pick<Place, "id" | "thread">) => {
    const { standing, agent } = get(listsAtom);
    const listed = standing.get(id);
    if (listed) return listed;
    const record = get(workAtom).byId.get(id);
    if (record) return { item: unlistedItem(record), list: "done" as const };
    const item = thread && agent.find((one) => isUpdate(one) && one.thread === thread);
    return item ? { item, list: "agent" as const } : null;
  };
  const stepAt = (get: AtomRead, record: Question | Task) =>
    get(planIndexAtom).get(record.id)?.step ?? planStep(record);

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
      const speaks = speaker(step);
      return speaks === step
        ? []
        : parted([
            wentWrong(speaks) ? [wordOf(speaks, stepStanding(speaks), agent)] : [],
            [inlineWords(workListTitleWith(get, speaks.record))],
          ]);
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
    places: readonly Place[],
    drawing: Set<string>,
  ): WorkLine[] {
    return places.flatMap((place) => {
      const stands = itemAt(get, place);
      return stands ? [lineOf(get, place, stands, drawing)] : [];
    });
  }
  function lineOf(
    get: AtomRead,
    { id, also, steps, said: held, whole }: Place,
    { item, list }: NonNullable<ReturnType<typeof itemAt>>,
    drawing: Set<string>,
  ): WorkLine {
    const agent = get(agentAtom);
    const inTasks = tab(get) === "agent";
    const step = stepAt(get, item.record);
    const handoff = deliveryFor(get, id);
    const record = asksQuestion(item) ? item.record : null;
    const onPage = record?.source.kind === "widget" && record.thread === null;
    const answered = record?.state === "ended";
    const goes =
      record !== null && ((onPage && !also.length) || (inTasks && !answered));
    const opened = !goes && get(heldAtom)!.opened.includes(id);
    // A question asked in a thread opens to its whole message (work-list-view.js,
    // `askedMessage`), images and live widgets included, when Leaf's reader owns
    // conversations; otherwise its plain text stands under the thread's name.
    const { thread, message: asking } = askedIn(get, item);
    const reader = !packageReads();
    const message =
      opened && thread && asking && reader && !drawing.has(asking.id)
        ? { threadKey: thread.key, messageKey: asking.key }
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
          waitingThread: waiting?.thread.key ?? null,
        }
      : list === "user" && record && answeredInWords(record) && thread
        ? { kind: "reply", thread: thread.key }
        : { kind: "none" };
    const stop = questionStop(item.record).key;
    const walked = !inTasks && !drawing.has(stop) && walkedStop(get) === stop;
    if (!inTasks) drawing.add(stop);
    const goal = steps.length > 0;
    // Where an answer's work stands is where the answer does.
    const tells = handoff ?? item;
    const stands = handoff ? planStep(handoff.record) : step;
    const standing = stepStanding(stands);
    const since =
      goal && step.open
        ? null
        : tells.record.state === "ended"
          ? itemEnding(tells).ended
          : inTasks && tells.kind === "task"
            ? workOn(tells, agent).since
            : null;
    const rows = opened ? linesOf(get, steps, drawing) : [];
    // An open goal counts the steps it shows.
    const [done, total] = opened
      ? [rows.filter((row) => row.standing === "done").length, rows.length]
      : [step.done, step.total];
    return {
      key: id,
      list,
      opened,
      goes,
      questionId: record?.id ?? null,
      walked,
      name: nameOf(get, item),
      standing,
      word: inTasks ? wordOf(stands, standing, agent) : null,
      count: goal ? `${done} of ${total}` : null,
      said,
      held,
      whole,
      age: since ? { datetime: since, text: shortAgo(get, since) } : null,
      under: inTasks ? null : underOf(get, item, also, goes && !said.length),
      waits:
        goal && standing === "user"
          ? { key: step.lead.id, title: workListTitleWith(get, step.lead) }
          : null,
      steps: rows,
      message,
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
      commentTarget: (commentPlace?.node ?? commentPlace?.source)?.id || null,
      answers,
      discussThread:
        answers.kind === "none" ? ((thread ?? carried[0]?.thread)?.key ?? null) : null,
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

  // The rows Tasks holds over Done, by what is most pressing: each open goal over the rest
  // of the plan, and what is in none, an answer the agent owes work on by the question it
  // answered.
  const tasksAtom = Atom.make((get): readonly CurrentWorkListItem[] => {
    const index = get(planIndexAtom);
    const { agent, done } = get(listsAtom);
    const goals = get(planAtom)
      .filter((goal) => goal.open)
      .map(({ record }) => unlistedItem(record));
    const failed = done.filter(({ record }) => record.outcome === "failed");
    const loose = [...agent, ...failed].flatMap((item) => {
      const question = questionFor(get, item.id);
      const row = question ? unlistedItem(question) : item;
      return index.has(row.id) ? [] : [row];
    });
    const rank = ({ id, record }: CurrentWorkListItem) =>
      rankOf(speaker(stepAt(get, deliveryFor(get, id)?.record ?? record)));
    return [...goals, ...loose].toSorted((one, other) => rank(one) - rank(other));
  });
  const placed = (places: readonly Place[]): string[] =>
    places.flatMap(({ id, steps }) => [id, ...placed(steps)]);
  // A place for `item`, with the steps of a goal that `taken` doesn't hold elsewhere, in
  // the plan's order, and what it says now.
  function take(
    get: AtomRead,
    item: CurrentWorkListItem,
    taken: ReadonlySet<string>,
    before: readonly Place[] = [],
  ): Place {
    const step = stepAt(get, item.record);
    const steps = step.steps.flatMap(({ record, outcome }) => {
      const place = before.find(({ id }) => id === record.id);
      return !place && (outcome === "dropped" || taken.has(record.id))
        ? []
        : [take(get, unlistedItem(record), taken, place?.steps)];
    });
    return {
      id: item.id,
      thread: isUpdate(item) ? item.thread : null,
      also: asksQuestion(item) ? item.also : [],
      steps,
      said: saidOf(get, item),
      whole: wentWrong(step),
    };
  }
  // The places the open list holds, and those under a view opened over it. A list that
  // has none takes what arrives.
  const heldAtom = Atom.make((get): Held | null => {
    const route = panelTrail(get)
      .slice(-2)
      .findLast(({ view }) => view === "work-list");
    if (!route) return null;
    const self = Option.getOrNull(get.self<Held | null>());
    const list = tab(get);
    const asks = list === "user";
    const stands = self?.route === route && self.tab === list && self.places.length;
    const before = stands ? self : null;
    const { openItems, unfolded: groups } = get(panelAtom);
    const unfolded = groups.has(DONE);
    const taken = new Set(before ? placed([...before.places, ...before.done]) : []);
    const rows = asks ? heldQuestions(get) : get(tasksAtom);
    const news = rows.filter(
      ({ id, record, thread }) =>
        !taken.has(id) &&
        (!asks || record.next_actor === "user") &&
        !before?.places.some(
          (place) => place.also.includes(id) || (thread && place.thread === thread),
        ),
    );
    // Questions opens with the first line that opens in place standing open.
    const first =
      asks && news.find(({ record, also }) => record.thread !== null || also.length);
    const opened = openItems ?? before?.opened ?? (first ? [first.id] : []);
    const fresh = opened.filter((id) => !before?.opened.includes(id));
    const again = (places: readonly Place[]): Place[] =>
      places.map((place) => {
        const item = fresh.includes(place.id) && itemAt(get, place)?.item;
        return item
          ? take(get, { ...item, id: place.id }, taken, place.steps)
          : { ...place, steps: again(place.steps) };
      });
    // What the user's own act brings joins at once: to Questions, the question the walk
    // went to, and to Tasks, what they sent the agent or went to.
    const walked = walkedStop(get);
    const joins = !before
      ? news
      : asks
        ? news.some(({ record }) => questionStop(record).key === walked)
          ? news
          : []
        : news.filter(
            (item) =>
              isUpdate(item) || deliveryFor(get, item.id) || fresh.includes(item.id),
          );
    const places = [
      ...again(before?.places ?? []),
      ...joins.map((item) => take(get, item, taken)),
    ];
    // In page order, as the walk goes.
    if (asks && joins.length) {
      const order = rows.map(({ id }) => id);
      places.sort((one, other) => order.indexOf(one.id) - order.indexOf(other.id));
    }
    return {
      route,
      tab: list,
      places,
      done: asks
        ? []
        : before && (!unfolded || before.unfolded)
          ? again(before.done)
          : finished(get, places),
      opened,
      unfolded,
    };
  });
  // What stands in Done: what ended and has no place over it.
  function finished(get: AtomRead, places: readonly Place[]) {
    const taken = new Set(placed(places));
    const { done } = get(listsAtom);
    const all = new Set([...taken, ...done.map(({ id }) => id)]);
    return done.filter(({ id }) => !taken.has(id)).map((item) => take(get, item, all));
  }

  const listAtom = Atom.make((get) => {
    const held = get(heldAtom);
    const drawing = new Set<string>();
    const lines = linesOf(get, held?.places ?? [], drawing);
    const isOpen = get(panelAtom).unfolded.has(DONE);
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
            items: isOpen ? linesOf(get, held.done, drawing) : [],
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
    const open = readAtom(heldAtom)?.opened ?? [];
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
    bind: () => documentRuntime.registry.mount(heldAtom),
  };
});
