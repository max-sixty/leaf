/* The floating panel's work lists (`panel.js`), Questions and Tasks: which cards Questions
   seats while it stands open, the plan, summary and items `work-list-view.ts` draws, the
   fit of a card that opens or folds, and the acts of both lists. */
import { shownView } from "./panel-nodes.js";
import { documentRuntime } from "../base/effect-runtime.js";
import {
  toggleOpenItem,
  setOpenItem,
  panelAtom,
  panelNow,
  panelShows,
  panelTop,
  panelTrail,
  selectWorkListTab,
  toggleUnfolded,
} from "./panel-state.js";
import { closePanel, openPanel } from "./panel-nav.js";
import { growView, heldHeight } from "./box-motion.js";
import type { PlanStepProps } from "./work-list-view.js";
import { Atom, type Context, Option } from "/vendor/effect-ui.js";
import { PanelAct, tellView } from "./panel-events.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { agentSays, runOf, type WordPart } from "../base/voice.js";
import { elementMatrix } from "../dom/element-axes.js";
import { pressLed } from "../dom/focus.js";
import type { createUndo } from "../records/undo.js";
import type { createWorkListActions } from "../state/work-list-api.js";
import { inlineText, joinInline, type Inline } from "../lib/inline.js";
import { capitalized } from "../lib/words.js";
import type { CommentBox } from "../annotations/composing/box.js";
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
import { clockTime } from "../lib/clock-time.js";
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
  itemNoun,
  itemOutcome,
  type WorkListOwner,
} from "../state/work-lists.js";
import type { Question, Task } from "../state/semantic-application.js";
import { agentAtom } from "../state/semantic-state.js";
import type { AgeProps, VoiceWord } from "./panel-helpers.js";
import { type PanelRoute, threadByKey } from "./panel-routes.js";
import { workListTitleWith } from "./work-list-title.js";
import {
  workStatus,
  workGroups,
  workResult,
  deliveryFor,
  questionFor,
} from "../records/work-list-work.js";
import {
  AGENT_LAYOUTS,
  agentLayout,
  arrivesAtWith,
  groupingLabel,
  groupingWith,
  layOutAgentList,
  placeWith,
  QUESTION_GROUPINGS,
  questionGroupsWith,
  questionStop,
} from "./question-groups.js";

type PanelWorkList = WorkListOwner | "done";
// The word before the goals' names, which `dir="auto"` passes over, so the names say
// which way the line reads and which end is cut.
const PLAN: Inline = [{ tag: "bdi", children: ["Plan"] }];

// Questions' items in their seats, under the route it stands as, and what each card
// carries.
type QuestionSeats = Readonly<{
  route: PanelRoute;
  shown: boolean;
  items: readonly CurrentWorkListItem[];
  carrying: ReadonlyMap<string, readonly string[]>;
}>;

// What each state reads as to assistive tech, which hears no mark.
const PLAN_STATES = Object.freeze({
  waiting: "Not started",
  running: "Under way",
  done: "Done",
  failed: "Failed",
  dropped: "Dropped",
});

const PLAN_MARKS = Object.freeze({
  waiting: null,
  done: "check",
  running: "activity",
  stalled: null,
  later: null,
  on_hold: null,
  failed: "cross",
  dropped: "subtract",
} as const);

// Pre-computed relative age props for `PanelAge` (`panel-helpers.ts`), evaluated inside
// the panel's frame atom so clock ticks stay subscribed.
const ageProps = (ts: string, get: AtomRead = readAtom): AgeProps => ({
  datetime: ts,
  text: shortAgo(get, ts),
});

// Where a step stands, and for an ended one how it ended.
const planFace = ({ outcome, lead }: PlanStep) =>
  outcome ?? (lead.state === "ended" ? "done" : lead.state);

// A stalled, on-hold, deferred, or reason-bearing step (terminal dialog, handed back)
// says so in the word its record says on every other surface, and one waiting on the
// user says that.
const planWord = (step: PlanStep, agent: string) => {
  const face = planFace(step);
  if (
    step.outcome === null &&
    (face === "stalled" ||
      face === "on_hold" ||
      face === "later" ||
      step.lead.reason !== null)
  )
    return ownTaskWord(step.lead, agent).text;
  return face === "waiting" && step.lead.next_actor === "user"
    ? "Waiting on me"
    : PLAN_STATES[face as keyof typeof PLAN_STATES];
};

// The goals with work still to do. A finished one is among what the agent has done.
const openGoals = (get: AtomRead) => get(planAtom).filter((goal) => goal.open);
function planProgress(goals: readonly PlanStep[]) {
  let done = 0;
  let total = 0;
  for (const goal of goals) {
    done += goal.done;
    total += goal.total;
  }
  return { done, total };
}

function planStepProps(step: PlanStep, get: AtomRead): PlanStepProps {
  const { record, lead, steps } = step;
  const face = planFace(step);
  const start = "start" in record ? record.start : null;
  const onUser = step.outcome === null && lead.next_actor === "user";
  return {
    key: record.id,
    face,
    word: planWord(step, get(agentAtom)),
    mark: PLAN_MARKS[face],
    title: workListTitleWith(get, record),
    onUser,
    runningAge:
      !onUser && record.state === "running" && start ? ageProps(start.ts, get) : null,
    runningText: start ? start.text : null,
    detail: start
      ? null
      : record.end?.detail
        ? [agentSays(record.end.detail)]
        : record.state === "on_hold"
          ? runOf(ownTaskWord(record, get(agentAtom)))
          : null,
    steps: steps.map((child) => planStepProps(child, get)),
  };
}

// Each goal: a heading over its steps, with how many are done.
const planCards = (goals: readonly PlanStep[], get: AtomRead) =>
  goals.map(({ record, done, total, steps }) => ({
    key: record.id,
    title: workListTitleWith(get, record),
    done,
    total,
    steps: steps.map((step) => planStepProps(step, get)),
  }));

// What the agent's list calls an item: a task of its own, or the reply or answer it
// owes.
const agentNoun = (item: CurrentWorkListItem) => {
  const noun = itemNoun(item);
  return noun === "task" ? "" : capitalized(noun);
};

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

// What a work-list card offers for an answer: for work that ended, how and when; once
// answered, the answer, whom it went to, Undo while it can be taken back, and the thread
// that waits on the user since; for an open question, its choices; else a reply to the
// thread that asks it in words; or nothing.
type CardAnswers =
  | { readonly kind: "none" }
  | {
      readonly kind: "ending";
      readonly outcome: readonly WordPart[];
      readonly ended: AgeProps | null;
    }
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
const NO_ANSWERS: CardAnswers = { kind: "none" };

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

export function createWorkLists({
  commentOn,
  workListActions,
  withdraw,
}: {
  commentOn: Context.Service.Shape<typeof CommentBox>["commentOn"];
  workListActions: ReturnType<typeof createWorkListActions>;
  withdraw: ReturnType<typeof createUndo>["withdraw"];
  // Whether the page's threads are drawn by the panel's own reader (thread.js).
}) {
  const tab = (get: AtomRead) => get(panelAtom).workListTab;
  const unfolded = (get: AtomRead) => get(panelAtom).unfolded;

  // Each list as served: Questions' grouped where it is drawn (`questionGroupsWith`),
  // Tasks' strongest workflow first, and Done newest first.
  const listsAtom = Atom.make((get) => {
    const reading = get(workListsAtom);
    const ready = reading.phase === "ready";
    const lists = {
      user: ready ? reading.questions : [],
      agent: ready ? reading.tasks : [],
      done: ready ? reading.done.filter((item) => item.owner === tab(get)) : [],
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
  type Lists = Atom.Type<typeof listsAtom>;

  // A card opening or folding changes the view's height only by what the list makes
  // it: opened, by what the card lacks below the view's foot, and folded, by the room
  // the list then leaves empty. So the pressed line holds still unless the view must
  // grow to show its card, and then rises only by the room the card needs.
  // The draw that shows the card fits it, whether a press on its line or an own task's
  // word in a thread (`showTask`) opened it, and an opening that starts with none fits
  // nothing. The panel runs the fitting after each draw of its state for as long as its
  // box stands (panel.js, `bind`), which keeps the card it last fitted.
  function fitter() {
    let fitted = { opening: "", item: null as string | null, seen: true };
    return () => {
      const { opening, openItem: item } = panelNow();
      const before = fitted;
      if (item === before.item && opening === before.opening && before.seen) return;
      fitted = { opening, item, seen: true };
      const view = panelShows("work-list") ? shownView() : null;
      if (!view || (opening !== before.opening && !item)) return;
      const card = view.querySelector(".lf-fp-work-item[data-lf-open]");
      const change = before.seen && heldHeight() !== null ? roomFor(view, card) : 0;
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

  // One item's props for `workListView` (`panel/work-list-view.ts`): Questions' card
  // standing open (`card`), else a line opened into its card while it is the open item.
  // `says` names what the group's heading already says of it, which the card leaves out
  // where that is its `place`; `leads` whether it is the first item of the walk's stop it
  // stands at, which alone wears the walk's ring. `drawing` collects the ids of the
  // messages this paint's cards have drawn so far, so a later card offers a widget's
  // choices of its own in place of one already drawn (work-list-view.js, `askedMessage`).
  function itemOf(
    get: AtomRead,
    item: CurrentWorkListItem,
    list: PanelWorkList,
    drawing: Set<string>,
    card: {
      says: "place" | "kind" | null;
      leads: boolean;
      also: readonly string[] | undefined;
    } | null = null,
  ) {
    const { says = null, leads = true, also = item.also } = card ?? {};
    const opened = !card && get(panelAtom).openItem === item.id;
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
    const key = item.id;
    const reader = !packageReads();
    // A question asked in words reads as its whole thread message (work-list-view.js,
    // `askedMessage`), images and all, when Leaf's reader owns conversations; otherwise
    // its plain text stands under the thread's name. A widget asked in a thread draws its message's
    // live widgets directly in the card (once per message across the view via `drawing`),
    // so only a second card sharing that message falls back to `choicesOf`.
    const message =
      asking && thread && reader
        ? { thread, reading: asking }
        : holding && thread && reader && (card || opened) && !drawing.has(holding.id)
          ? { thread, reading: holding }
          : null;
    if (message && (card || opened)) drawing.add(message.reading.id);
    const title =
      message && (asking || card)
        ? (message.thread.title ??
          (message.thread.root.id === message.reading.id
            ? ""
            : threadName(message.thread)))
        : asking && thread
          ? threadName(thread)
          : workListTitleWith(get, item.record);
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
    const threadNamed = (of: NonNullable<typeof thread>) => threadHeadingWords(get, of);
    const words = (name: Inline) => ({ pending: false, name, titled: false });
    const heading =
      thread && inlineText(title) === inlineText(threadName(thread))
        ? threadNamed(thread)
        : words(title);
    const answered = Boolean(record && record.state === "ended");
    const choices =
      record && !answered && record.source.kind === "widget" && !(holding && message)
        ? choicesOf(get, record)
        : null;
    const gesture = answered && record ? answerGesture(record, get) : null;
    const canShow = arrivesAtWith(get, item);
    const commentPlace =
      !offlineInteractive &&
      card &&
      list === "user" &&
      canShow &&
      record &&
      record.thread === null &&
      record.source.kind === "widget"
        ? questionPlace(record, pageWork ?? get(workAtom), null, get)
        : null;
    const commentTarget = (commentPlace?.node ?? commentPlace?.source)?.id || null;
    // What the card offers for an answer (`CardAnswers`). Discuss leads to the item's
    // thread but where the answer's own presses do.
    const ending = !record && item.record.state === "ended" ? itemEnding(item) : null;
    const next = answered && record ? deliveryFor(get, record.id) : null;
    const answers: CardAnswers = ending
      ? card
        ? {
            kind: "ending",
            outcome: runOf(itemOutcome(item)),
            ended: ending.ended ? ageProps(ending.ended, get) : null,
          }
        : NO_ANSWERS
      : answered && record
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
    const stop = questionStop(item);
    const kind = item.owner === "user" ? "" : agentNoun(item);
    const where = says === "place" ? "" : placeWith(get, item);
    const walked = leads && tab(get) === "user" && walkedStop(get) === stop.key;
    let end: { words: readonly VoiceWord[]; age: AgeProps | null } | null = null;
    let previewAt: string | null = null;
    const work = !card && list === "agent" ? workOn(item, get(agentAtom)) : null;
    if (work) {
      const { state, reason } = item.record;
      // The group already says when an own task is due. A wait or interruption
      // still needs its reason, and a running step still needs its age.
      const showStage =
        item.record.source.kind !== "task" ||
        reason ||
        state === "on_hold" ||
        state === "stalled";
      if (showStage || work.since)
        end = {
          words: showStage ? runOf(work.word ?? "") : [],
          age: work.since ? ageProps(work.since, get) : null,
        };
      if (work.since) previewAt = clockTime(work.since);
    } else if (!card && ending) {
      end = {
        words: runOf(itemOutcome(item)),
        age: ending.ended ? ageProps(ending.ended, get) : null,
      };
      if (ending.ended) previewAt = clockTime(ending.ended);
    } else if (!card && answers.kind === "answered" && !opened) {
      end = { words: answers.ending, age: null };
    } else if (!card && where) {
      end = { words: [{ inline: where }], age: null };
    }
    const question = list === "agent" ? questionFor(get, item.id) : null;
    const answer =
      question?.source.kind === "widget" ? answerWordsWith(get, question) : null;
    const name = inlineText(title)
      ? heading
      : thread
        ? threadNamed(thread)
        : words(workListTitleWith(get, item.record));
    return {
      key,
      list,
      card: card !== null,
      opened,
      questionId: record?.id ?? null,
      walked,
      where,
      kind,
      heading,
      name,
      titled: Boolean(inlineText(title)),
      prompt,
      message: message && {
        threadKey: message.thread.key,
        messageKey: message.reading.key,
      },
      // Each record the card carries, as its message where Leaf's reader draws it, else
      // its words.
      carried: carried.map(({ thread: where, message: asked }) => ({
        threadKey: where.key,
        messageKey: asked.key,
        text: reader
          ? null
          : messageReading(asked, { agent: get(agentAtom), workflows: [] }).body
              .plainText,
      })),
      canShow,
      commentTarget,
      answers,
      discussThread:
        answers.kind === "answered" || answers.kind === "reply"
          ? null
          : (conversation?.key ?? null),
      end,
      runningLine: work?.line ?? null,
      result: answer || (ending ? workResult(get, item) : null),
      state: item.record.state,
      previewAt,
    };
  }

  // A band over items, or over the agent's plan.
  type Group = {
    key: string;
    title: Inline;
    items: readonly (
      | ReturnType<typeof itemOf>
      | ReturnType<typeof planCards>[number]
    )[];
    count?: number | string;
    folds: boolean;
    open: boolean;
  };

  // The items Questions seats: those it showed, still in the reading wherever they now
  // stand, so an answered one stays, and any that joined the list since. They stand in
  // the walk's groups and order, one joining included, so `q` reaches them down the
  // list; one joining above the card being read moves nothing on screen, since the
  // view's scroll anchoring holds that card where it was.
  // A card carries the records it carried when the view opened or since (`also`) until
  // the view closes, so where answering a decision leaves a thread's answer about it on
  // a row of its own, the answer stays on the card the user pressed, which offers its
  // reply, rather than moving to a card of its own.
  // A record stays on the card that first carried it, though a later reading moves it
  // to another, as a thread about two decisions moves to the second once the first is
  // answered.
  function seated(
    { user, standing }: Lists,
    prev: QuestionSeats | null,
  ): Pick<QuestionSeats, "items" | "carrying"> {
    const kept = (prev?.items ?? []).flatMap(({ id }) => standing.get(id)?.item ?? []);
    const carrying = new Map(prev?.carrying);
    const carried = new Set([...carrying.values()].flat());
    for (const { id: card, also } of user) {
      const joined = also.filter((id) => !carried.has(id));
      for (const id of joined) carried.add(id);
      if (joined.length) carrying.set(card, [...(carrying.get(card) ?? []), ...joined]);
    }
    const held = new Set(
      (prev?.items ?? []).flatMap(({ id }) => [id, ...(carrying.get(id) ?? [])]),
    );
    return { items: [...kept, ...user.filter(({ id }) => !held.has(id))], carrying };
  }
  // The seats stand while Questions does, and under a view opened over it, which takes it
  // as it opens: Questions then seats afresh what still waits on the user, so going back
  // to it keeps those in their seats, one answered in that view included. Left for
  // another list, it seats afresh when it opens again.
  const seatsAtom = Atom.make((get): QuestionSeats | null => {
    const route = panelTrail(get)
      .slice(-2)
      .findLast(({ view }) => view === "work-list");
    if (!route || tab(get) !== "user") return null;
    const shown = panelTop(get) === route;
    const self = Option.getOrNull(get.self<QuestionSeats | null>());
    const prev = self?.route === route ? self : null;
    if (prev && !shown && !prev.shown) return prev;
    return { route, shown, ...seated(get(listsAtom), shown ? prev : null) };
  });

  function questionList(lists: Lists, get: AtomRead) {
    const { items, carrying } = get(seatsAtom) ?? seated(lists, null);
    const drawing = new Set<string>();
    const listOf = ({ id }: CurrentWorkListItem) =>
      lists.standing.get(id)?.list ?? "done";
    const grouping = groupingWith(get);
    const says = grouping === "plan" ? null : grouping;
    // A record a card carries stays on that card, ended or not, and is not duplicated in
    // Done, whose items open as lines only while it is unfolded.
    const held = new Set(items.flatMap(({ id }) => carrying.get(id) ?? []));
    const shown = new Set([...items.map(({ id }) => id), ...held]);
    const finished = lists.done.filter(({ id }) => !shown.has(id));
    const doneOpen = unfolded(get).has("done:user");
    const groups: Group[] = questionGroupsWith(get, items, grouping, carrying).map(
      (group) => ({
        key: group.key,
        title: group.title,
        folds: false,
        open: true,
        items: group.items.map((item) =>
          itemOf(get, item, listOf(item), drawing, {
            says,
            leads: group.leads.has(item),
            also: carrying.get(item.id),
          }),
        ),
      }),
    );
    if (finished.length)
      groups.push({
        key: "done:user",
        title: "Done",
        count: finished.length,
        folds: true,
        open: doneOpen,
        items: doneOpen
          ? finished.map((item) => itemOf(get, item, "done", drawing))
          : [],
      });
    return {
      kind: "list" as const,
      latest: null,
      empty: items.length ? null : emptyListText("user", get),
      groups,
    };
  }

  // State groups include planned work so a long plan never hides what is running.
  function agentList(lists: Lists, get: AtomRead) {
    const { agent, done } = lists;
    const byState = workGroups(agent);
    // A summary says what the agent's list holds, so until the page holds a reading
    // the list's own line says it couldn't be loaded.
    if (get(agentLayout) === "summary" && get(workListsAtom).phase === "ready") {
      return {
        kind: "summary" as const,
        summary: workSummary(byState, done, get),
      };
    }
    const goals = openGoals(get);
    const doneOpen = unfolded(get).has("done:agent");
    const drawing = new Set<string>();
    const groups: Group[] = [
      ...byState.map((group) => ({ ...group, folds: false })),
      { key: "done:agent", title: "Done", items: done, folds: true },
    ]
      .filter((group) => group.items.length)
      .map((group) => {
        const open = !group.folds || doneOpen;
        return {
          key: group.key,
          title: group.title,
          ...(group.folds && { count: group.items.length }),
          folds: group.folds,
          open,
          items: open
            ? group.items.map((item) =>
                itemOf(get, item, group.folds ? "done" : "agent", drawing),
              )
            : [],
        };
      });
    if (goals.length) {
      const open = unfolded(get).has("plan");
      const progress = planProgress(goals);
      groups.unshift({
        key: "plan",
        title: open
          ? "Plan"
          : joinInline(
              [PLAN, ...goals.map(({ record }) => workListTitleWith(get, record))],
              " · ",
            ),
        ...(!open && { count: `${progress.done} of ${progress.total}` }),
        folds: true,
        open,
        items: open ? planCards(goals, get) : [],
      });
    }
    return {
      kind: "list" as const,
      latest: !doneOpen && done[0] ? latestResult(done[0], get) : null,
      empty: agent.length ? null : emptyListText("agent", get),
      groups,
    };
  }

  // A closed history still shows the most recent outcome, including a failure or
  // an explicit withdrawal. A title alone would imply that the work succeeded.
  function latestResult(item: CurrentWorkListItem, get: AtomRead) {
    const { ended } = itemEnding(item);
    return {
      title: workListTitleWith(get, item.record),
      outcome: itemOutcome(item),
      detail: workResult(get, item),
      ended: ended ? ageProps(ended, get) : null,
    };
  }

  // The work said in a few sentences: how much the agent has running and for how long,
  // what is stalled, up next, later, or on hold, what its newest step says, how far the
  // plan has come, and what it finished last. Leaf says them, around the agent's own
  // line and an item's name.
  function workSummary(
    byState: ReturnType<typeof workGroups>,
    done: Lists["done"],
    get: AtomRead,
  ) {
    const agent = get(agentAtom);
    const work = (byState.find((group) => group.key === "running")?.items ?? []).map(
      (item) => workOn(item, agent),
    );
    const since = work
      .map((each) => each.since)
      .filter((value): value is string => Boolean(value))
      .toSorted()[0];
    const longest =
      since && shortAgo(get, since) !== "now" ? ageProps(since, get) : null;
    const owed = byState
      .filter((group) => group.key !== "running")
      .map(({ title, items }) => `${items.length} ${title.toLowerCase()}`)
      .join(", ");
    const now =
      work.find((each) => each.line && each.line.text !== each.word?.text)?.line ??
      null;
    const goals = openGoals(get);
    const [last] = done;
    return {
      inHandCount: work.length,
      longest,
      owed,
      now,
      progress: goals.length ? planProgress(goals) : null,
      lastDone: last ? latestResult(last, get) : null,
    };
  }

  const listAtom = Atom.make((get) =>
    (tab(get) === "agent" ? agentList : questionList)(get(listsAtom), get),
  );
  // The item standing open, where the list standing shows it.
  const openAtom = Atom.make((get) => {
    const { openItem } = get(panelAtom);
    if (!openItem || !panelShows("work-list", get)) return null;
    const list = get(listAtom);
    const shown =
      list.kind === "list" &&
      list.groups.some(({ items }) =>
        items.some((item) => "opened" in item && item.opened),
      );
    return shown ? openItem : null;
  });

  // How the list standing is arranged, which its foot chooses: Questions' groups, or
  // Tasks' layout.
  const arrangement = (get: AtomRead) => {
    const agent = get(agentAtom);
    if (tab(get) === "user") {
      const current = groupingWith(get);
      const name = (value: typeof current) => groupingLabel(value, agent);
      return {
        kind: "chooser" as const,
        label: "Group questions",
        current,
        currentName: name(current),
        options: QUESTION_GROUPINGS.map((value) => ({ value, label: name(value) })),
      };
    }
    const current = get(agentLayout);
    return {
      kind: "chooser" as const,
      label: "Show tasks as",
      current,
      currentName: capitalized(current),
      options: AGENT_LAYOUTS.map((value) => ({ value, label: capitalized(value) })),
    };
  };

  function foldItem(key: string) {
    toggleOpenItem(key);
    tellView(PanelAct.ItemFolded({ key }));
  }
  // An own task's word in a message's head hands its task here
  // (records/thread/messages.js): Tasks opens at the task's row with its card
  // open, which says what the agent is doing about it and where it stands among the
  // rest. The keys land on the row's line, as `g Q` lands on a list's first row; a
  // pointer leaves focus on the view (panel-view.js, `TaskShown`), and the card stands in
  // view either way (`fitter`). Only the List layout draws rows, so the press turns a
  // Summary to it, as its chooser would, and the chooser turns it back.
  function showTask(task: string) {
    Atom.batch(() => {
      layOutAgentList("list");
      selectWorkListTab("agent");
      if (!panelShows("work-list")) openPanel({ view: "work-list" }, { focus: false });
      setOpenItem(task);
    });
    tellView(PanelAct.TaskShown({ key: task, press: pressLed() }));
  }

  const arrive = (key: string, then: () => void) => {
    const route = panelTop();
    void workListActions.open(key).then((arrived) => {
      if (arrived && panelTop() === route) then();
    });
  };
  // A fold that takes the open card away closes it.
  function toggleGroup(key: string) {
    const open = readAtom(openAtom);
    toggleUnfolded(key);
    if (open && !readAtom(openAtom)) setOpenItem(null);
  }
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
    item: itemOf,
    lists: listsAtom,
    open: openAtom,
    arrangement,
    toggleGroup,
    comment,
    show,
    undo,
    foldItem,
    showTask,
    fitter,
    // Questions' seats follow the lists while the panel's box stands.
    bind: () => documentRuntime.registry.mount(seatsAtom),
  };
}
