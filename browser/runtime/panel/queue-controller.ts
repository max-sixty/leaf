/* On Me and On <agent> queue controller for the floating panel (`floating-panel.js`):
   owns the active queue tab, On Me card seating and carried records, agent layout
   choice, plan/summary/item prop builders for `queue-view.ts`, `m`-walk stand-in
   tracking, card open/fold height fitting, and emitted queue events. */
import { Atom } from "/vendor/effect-ui.js";
import type { ServedPlanStep } from "../../types/contract.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import { agentSays, runOf } from "../base/voice.js";
import { elementBorderFrame, elementMatrix } from "../dom/element-axes.js";
import { focusDestination, focused, pressLed } from "../dom/focus.js";
import { seenRect } from "../dom/geometry.js";
import { moveScrollerBy } from "../dom/scrolling.js";
import { retainUserIntent, type UserIntent } from "../dom/user-intent.js";
import type { createUndo } from "../records/undo.js";
import type { createQueueActions } from "../state/queue-api.js";
import { capitalized, excerptWords } from "../lib/words.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { standsAt } from "../readings/user-place.js";
import { obligationEndingWith } from "../records/obligations/answer.js";
import { answeredInWords } from "../records/obligations/model.js";
import { obligationsAtom, readObligations } from "../records/obligations/place.js";
import type { createObligationView } from "../records/obligations/view.js";
import {
  messageReading,
  threadHeadingWords,
  threadName,
} from "../records/thread/messages.js";
import { threadStateAtom } from "../records/thread/state.js";
import { todoWord, workflowStep, workflowWord } from "../records/thread/workflow.js";
import { runtimeAtoms } from "../state/context.js";
import { ago, clockTime, shortAgo } from "../state/presence.js";
import { planAtom, queuesAtom, type Queues } from "../state/queue-api.js";
import {
  carriesObligation,
  emptyOnList,
  itemEnding,
  itemNoun,
  itemOutcome,
  onList,
} from "../state/queues.js";
import type { ObligationRecord } from "../state/semantic-application.js";
import { agentAtom } from "../state/semantic-state.js";
import { userChoice } from "../state/storage.js";
import { statusContextAtom } from "./page-keys/status-context.js";
import type { AgeProps } from "./panel-helpers.js";
import {
  type Opening,
  type PanelRoute,
  type QueueTab,
  threadByKey,
} from "./panel-routes.js";
import type { PanelControlsProps } from "./panel-view.js";
import { queueTitleWith } from "./queue-title.js";
import type {
  ItemHeadingProps,
  PlanCardProps,
  PlanStepProps,
  QueueGroupProps,
  QueueItemProps,
  QueueViewEvents,
  QueueViewProps,
  WorkSummaryProps,
} from "./queue-view.js";
import {
  type createQueueWalk,
  groupingLabel,
  namedIn,
  ON_ME_GROUPINGS,
  queueStop,
} from "./queue-walk.js";

type QueueActions = ReturnType<typeof createQueueActions>;
type Withdraw = ReturnType<typeof createUndo>["withdraw"];
type QueueWalk = ReturnType<typeof createQueueWalk>;
type PanelQueueItem = Queues["on_user"][number] | Queues["done"][number];
type PanelQueueList = "you" | "agent" | "done";
type OnMeSeat = Readonly<{
  ids: readonly string[];
  carrying: ReadonlyMap<string, readonly string[]>;
}>;

const QUEUE_TABS = Object.freeze({ you: "user", agent: "agent" } as const);
const AGENT_LAYOUTS = Object.freeze(["list", "summary"] as const);
const agentLayout = userChoice("lf-on-agent-layout", AGENT_LAYOUTS);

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
const ageProps = (
  ts: string,
  { long = false } = {},
  get: AtomRead = readAtom,
): AgeProps => ({
  datetime: ts,
  text: long ? ago(get, ts) : shortAgo(get, ts),
});

// A step's face: where it stands, and for a done one how it ended.
const planFace = (step: ServedPlanStep) =>
  step.state === "done" ? (step.outcome ?? "done") : step.state;

// A stalled, on-hold, deferred, or reason-bearing step (terminal dialog, handed back)
// says so in the word its item says on every other surface.
const planWord = (step: ServedPlanStep) =>
  step.state === "stalled" ||
  step.state === "on_hold" ||
  step.state === "later" ||
  step.reason !== null
    ? todoWord(step).text
    : PLAN_STATES[step.state === "done" ? (step.outcome ?? "done") : step.state];

// How far the plan has come: its goals' steps done, of all of them, counted as each
// goal counts its own (`plans.py`).
const planProgress = (get: AtomRead = readAtom) => {
  const goals = get(planAtom)?.steps ?? [];
  return goals.length
    ? {
        done: goals.reduce((sum, goal) => sum + goal.done, 0),
        total: goals.reduce((sum, goal) => sum + goal.total, 0),
      }
    : null;
};

function planStepProps(
  step: ServedPlanStep,
  path: string,
  get: AtomRead,
): PlanStepProps {
  const face = planFace(step);
  return {
    key: path,
    face,
    word: planWord(step),
    mark: PLAN_MARKS[face],
    title: step.title ?? "",
    onUser: step.next_actor === "user",
    runningAge:
      step.next_actor !== "user" && step.state === "running" && step.start
        ? ageProps(step.start.ts, undefined, get)
        : null,
    runningText: step.start ? step.start.text : null,
    detail: step.start
      ? null
      : step.detail
        ? [agentSays(step.detail)]
        : step.waiting_on
          ? runOf(todoWord(step))
          : null,
    steps: step.steps.map((child, i) => planStepProps(child, `${path}.${i}`, get)),
  };
}

// Each goal of the plan: a heading over its steps, with how many are done, or a
// to-do or obligation at the top, drawn as a step is, its own steps under it.
const planCardsProps = (
  goals: readonly ServedPlanStep[],
  get: AtomRead,
): PlanCardProps[] =>
  goals.map((goal, i) => ({
    key: `goal:${i}`,
    item: Boolean(goal.item),
    title: goal.title ?? "",
    done: goal.done,
    total: goal.total,
    steps: goal.item
      ? [planStepProps(goal, `goal:${i}`, get)]
      : goal.steps.map((child, j) => planStepProps(child, `goal:${i}.${j}`, get)),
  }));

// What the agent's list calls an item: a to-do, or the reply or answer it owes.
const agentNoun = (item: PanelQueueItem) =>
  item.kind === "todo" ? "To-do" : capitalized(itemNoun(item));

// What the agent is doing about an item on its list: the word for the stage it
// stands at, the line its running step wrote while one runs, each said by whoever
// says it, and since when.
const workOn = (item: PanelQueueItem, agent: string) =>
  item.obligation.source.kind === "todo"
    ? {
        word: todoWord(item.obligation),
        line: item.obligation.start ? agentSays(item.obligation.start.text) : null,
        since: item.obligation.start?.ts ?? item.obligation.ts ?? null,
      }
    : {
        word: workflowWord(item.workflow, agent),
        line: workflowStep(item.workflow),
        since: item.workflow?.ts ?? null,
      };

// The undo list's entry for the gesture that answered an obligation, where it can still
// be taken back (records/undo.js).
const answerGesture = (item: ObligationRecord, get: AtomRead = readAtom) => {
  const id = item.answer?.event?.id ?? item.answer?.event;
  if (!id) return null;
  const entry = get(runtimeAtoms.undo).find(
    ({ event }) => event.id === id || event.attempt === id,
  );
  return entry?.event ?? null;
};

// An On list's empty text (state/queues.js, `emptyOnList`), a sentence but for the
// ellipsis of one still loading.
const emptyListText = (name: string, get: AtomRead = readAtom) => {
  const words = emptyOnList(get(queuesAtom).phase, name);
  return words.endsWith("…") ? words : `${words}.`;
};

export const tabLabel = (tab: QueueTab, agent: string) =>
  onList(tab === "agent" ? agent : "me");

// The stop the `m` walk stands on while the field says its position
// (page-keys/status-context.js): its row in On Me wears the ring a focused row wears,
// and the list brings it into view as the walk reaches it (`landWalked`), so the list
// follows the walk rather than standing where it was.
const walkedStop = (get: AtomRead = readAtom) => {
  const { walk } = get(statusContextAtom);
  return walk?.kind === "queue" ? walk.target : null;
};

export interface QueueControllerOptions {
  stage: HTMLElement;
  obligationView: Pick<ReturnType<typeof createObligationView>, "choicesOf">;
  queueActions: QueueActions;
  withdraw: Withdraw;
  onMe: QueueWalk["onMe"];
  getQueueTab: (get?: AtomRead) => QueueTab;
  selectQueueTab: (tab: QueueTab) => boolean;
  getOpenItem: (get?: AtomRead) => string | null;
  toggleOpenItem: (key: string) => void;
  setOpenItem: (key: string | null) => void;
  getUnfolded: (get?: AtomRead) => ReadonlySet<string>;
  toggleFoldGroup: (key: string) => void;
  getTop: () => PanelRoute | undefined;
  getOpening: () => Opening;
  showingQueue: () => boolean;
  shownView: () => HTMLElement | null;
  hasPrimaryReader: () => boolean;
  presentQueue: () => Promise<unknown>;
  open: (route: PanelRoute, options?: { focus?: boolean }) => unknown;
  close: () => void;
  openRow: (key: string) => unknown;
  focusQueueView: (route: PanelRoute | undefined, byPress: boolean) => void;
  refit: () => void;
  extendViewMotion: () => void;
  syncRoom: () => void;
  playPendingHeight: () => void;
  whenCommitted: () => Promise<void>;
}

export function createQueueController({
  stage,
  obligationView,
  queueActions,
  withdraw,
  onMe,
  getQueueTab,
  selectQueueTab,
  getOpenItem,
  toggleOpenItem,
  setOpenItem,
  getUnfolded,
  toggleFoldGroup,
  getTop,
  getOpening,
  showingQueue,
  shownView,
  hasPrimaryReader,
  presentQueue,
  open,
  close,
  openRow,
  focusQueueView,
  refit,
  extendViewMotion,
  syncRoom,
  playPendingHeight,
  whenCommitted,
}: QueueControllerOptions) {
  // On Me holds a card per item standing open, its answers on it, under the groups the
  // `m` walk steps through in the same order (queue-walk.js, `groupsOf`), with what
  // left the list under Done. A card says what the item is and where it stands, then
  // its question and its answers, Discuss, Undo, and Show, which travels where `m`
  // would. An item answered here keeps its seat, saying its answer, until the view
  // closes. The user chose open cards, so answering what they already know about takes
  // one press each, over one line per item that a press opens, which fits more items and
  // hides every answer behind a press.
  //
  // On <agent> is the agent's work list: in hand, queued and done, a line each with its
  // stage and age. The user chose this over saying how much in the status alone and
  // over a trace of the turn, which needs facts the served state lacks. While the agent
  // has a plan, its goals and steps head the list, and the list under them holds only
  // what no step names, so each item stands once. The plan stands there without a press:
  // behind one, as a disclosure at the view's foot, a returning user saw only its count.
  // A chooser shows the work as this List or as a Summary in sentences: the user chose a
  // menu of layouts for now, to live with several before settling one, against their
  // rule that a layout is not picked from a menu.
  //
  // The panel store keeps the item standing open, by its key (`openItem`, `panel-state.ts`),
  // and `seatOnItems` holds each card's initial `min-height` directly on its DOM node
  // while it stands, so an answer that shortens it moves nothing below without feeding
  // back into the panel's props. The items On Me seats, and what each card carries, stay
  // out of it: a view opened over On Me seats again what still waits on the user
  // (`computeOnMeSeat`), so going back to On keeps those in their seats, one answered in
  // that view included.
  const { registry } = documentRuntimeFor(stage.ownerDocument);
  const onMeSeat = createStateAtom<OnMeSeat | null>(null, { registry });
  const seatOnMe = (prev: OnMeSeat | null) => {
    const next = computeOnMeSeat(
      queueLists(readAtom),
      prev?.ids ?? null,
      prev?.carrying ?? new Map(),
    );
    onMeSeat.set({
      ids: next.items.map((item) => item.id),
      carrying: next.carrying,
    });
  };
  registry.subscribe(queuesAtom, () => {
    if (showingQueue?.() && getQueueTab() === "you") seatOnMe(onMeSeat.peek());
  });
  const layoutOf = (get: AtomRead = readAtom) => agentLayout.read(get) ?? "list";

  // A press that changes what the list shows, a tab, a grouping or a layout, shows it
  // from its top, where the plan and the first group stand, rather than where the view
  // stood scrolled in what it showed before, which scroll anchoring would otherwise keep
  // in view.
  let fromTop = false;
  function showFromTop() {
    if (!fromTop) return;
    fromTop = false;
    const view = shownView();
    if (view && getTop()?.view === "queue") moveScrollerBy(view, -view.scrollTop);
  }

  // Turning to another list seats its items afresh, in a view that fits it.
  const chooseQueueTab = (tab: QueueTab): boolean => {
    if (!selectQueueTab(tab)) return false;
    if (tab === "you" && showingQueue()) seatOnMe(null);
    else onMeSeat.set(null);
    refit();
    fromTop = true;
    return true;
  };

  // A list's door, as `g M` presses On Me's and `g A` On <agent>'s: the view on that
  // list, turned to it where the view shows the other, else opened or closed. Turning
  // lands the user on the list as opening it does (`focusView`), since the row they
  // stood on went with the other list.
  function openOnList(tab: QueueTab) {
    const turned = chooseQueueTab(tab);
    if (!turned || !showingQueue()) {
      open({ view: "queue" });
      return;
    }
    const route = getTop();
    const targetOpening = getOpening();
    const byPress = pressLed();
    const intent = retainUserIntent();
    void whenCommitted().then(() => {
      if (getOpening() === targetOpening && getTop() === route && intent())
        focusQueueView(route, byPress);
    });
  }

  // Each list as served: On Me's grouped where it is drawn (`onMe.groupsWith`), On
  // <agent>'s strongest workflow first, and Done newest first.
  const queueLists = (get: AtomRead = readAtom) => {
    const reading = get(queuesAtom);
    if (reading.phase !== "ready")
      return {
        you: [] as typeof reading.on_user,
        agent: [] as typeof reading.on_agent,
        done: [] as typeof reading.done,
      };
    return {
      you: reading.on_user,
      agent: reading.on_agent,
      done: reading.done.filter((item) => item.owner === QUEUE_TABS[getQueueTab(get)]),
    };
  };

  let walkedLanded: unknown = null;
  function landWalked() {
    const key = showingQueue() ? walkedStop() : null;
    if (key === walkedLanded) return;
    walkedLanded = key;
    const view = shownView();
    const card = key ? view?.querySelector(".lf-fp-on-item[data-lf-walked]") : null;
    if (card) scrollIntoView(card, { block: "nearest", within: view });
  }

  // The stop the walk reached stands at its ringed card while the panel hides it: On Me
  // stays open over the stop it lists (`clearFor`), and a stop at the page's foot can't
  // be scrolled clear of it, so the card is where the user sees where they are, and a
  // key pressed there acts at the stop rather than letting it go
  // (readings/user-place.js, `focusPlace`). A stop in sight is its own place, which a
  // reading keeps still (readings/user-place.js, `holdUserPlace`).
  standsAt("*", (node) =>
    node === focused(readAtom) &&
    showingQueue() &&
    walkedStop() &&
    !seenRect(node, new Map())
      ? (shownView()?.querySelector(".lf-fp-on-item[data-lf-walked]") ?? null)
      : null,
  );

  // A press on a line opens its card, or folds it; the view keeps its height where the
  // list allows (`fitOpened`). The press's intent goes with the card: a fit, as one its
  // message's drawing asks for later, moves the list only while the press is still the
  // user's latest act (dom/user-intent.js), so one that lands after they scrolled to
  // another card leaves them there.
  let fitting = false;
  let fitIntent: UserIntent | null = null;
  function toggleItem(key: string) {
    toggleOpenItem(key);
    fitting = true;
    fitIntent = retainUserIntent();
    return fitIntent;
  }

  // The open item still drawn by the current list, or null when it has left the list.
  function listedOpenItem(
    items: readonly PanelQueueItem[],
    get: AtomRead = readAtom,
  ): string | null {
    const open = getOpenItem(get);
    return open && items.some((item) => item.id === open) ? open : null;
  }

  function visibleOpenItem(get: AtomRead = readAtom): string | null {
    const open = getOpenItem(get);
    if (!open) return null;
    const view = queueProps(get);
    return view.kind === "list" &&
      view.groups.some((group) => group.items.some((item) => item.opened))
      ? open
      : null;
  }

  // Escape folds the open card back to its line, where it leaves the user.
  function foldItem(key: string) {
    const intent = toggleItem(key);
    const targetOpening = getOpening();
    void whenCommitted().then(() => {
      if (getOpening() !== targetOpening || !intent()) return;
      const line = shownView()?.querySelector(
        `.lf-fp-on-item[data-lf-key="${CSS.escape(key)}"] .lf-fp-on-line`,
      );
      // The press keeps its intent across the focus it moves, for the fits after it.
      if (line) intent.handoff(() => focusDestination(line, "return"));
    });
  }

  // A card opening or folding changes the view's height only by what the list makes
  // it: opened, by what the card lacks below the view's foot, and folded, by the room
  // the list then leaves empty. So the pressed line holds still unless the view must
  // grow to show its card, and then rises only by the room the card needs.
  // A card opened as the list refits, as one a promise opens from its thread does
  // (`showTodo`), is fitted once the list holds its room again.
  function fitOpened() {
    if (!fitting) return;
    const view = shownView();
    const listed = getTop()?.view === "queue";
    const opening = getOpening();
    if (view && listed && opening.room === null) return;
    fitting = false;
    if (!view || !listed || opening.room === null) return;
    if (fitIntent && !fitIntent()) return;
    // Measured on screen and held in the view's own pixels, which a page's `zoom`
    // scales (`heightOf`).
    const scale = elementMatrix(view).d;
    const foot =
      view.getBoundingClientRect().bottom -
      scale * Number.parseFloat(getComputedStyle(view).paddingBottom);
    const card = view.querySelector(".lf-fp-on-item[data-lf-open]");
    const end = (card ?? view.lastElementChild)?.getBoundingClientRect().bottom;
    const change =
      (end === undefined
        ? 0
        : card
          ? Math.max(0, end - foot)
          : Math.min(0, end - foot)) / scale;
    if (change) {
      opening.room = Math.max(0, opening.room + change);
      extendViewMotion();
      syncRoom();
      playPendingHeight();
    }
    if (card?.isConnected && shownView() === view)
      scrollIntoView(card, { block: "nearest", within: view });
  }

  function heardQueue(event: QueueViewEvents) {
    switch (event._tag) {
      case "PressedPlanOnMe":
        // `FloatingPanelView` moves focus to `TabRef.at("you")` via `HtmlCommand.focus`
        // once the tab switch commits so focus never falls to the page.
        chooseQueueTab("you");
        return;
      case "ToggledGroup": {
        const view = getUnfolded().has(event.key) ? queueProps() : null;
        if (
          view?.kind === "list" &&
          view.groups
            .find((group) => group.key === event.key)
            ?.items.some((item) => item.opened)
        )
          setOpenItem(null);
        toggleFoldGroup(event.key);
        return;
      }
      case "ToggledItem":
        toggleItem(event.key);
        return;
      case "PressedDiscuss":
        openRow(event.threadKey);
        return;
      case "PressedShow": {
        const route = getTop();
        void queueActions.open(event.key).then((arrived) => {
          if (arrived && getTop() === route) close();
        });
        return;
      }
      case "PressedUndo": {
        const record = readObligations(readAtom).byId.get(event.key);
        const gesture = record ? answerGesture(record) : null;
        if (gesture) withdraw(gesture);
        return;
      }
      case "PressedChoice": {
        const record = readObligations(readAtom).byId.get(event.key);
        const choice = record
          ? obligationView
              .choicesOf(readAtom, record, stage)
              ?.find((candidate) => candidate.key === event.choiceKey)
          : null;
        if (choice) choice.press();
        return;
      }
    }
  }

  // One item's props for `queueView` (`panel/queue-view.ts`): On Me's card standing open
  // (`card`), else a line opened into its card while it is the open item. `says` names
  // what the group's heading already says of it, which the card leaves out where that is
  // its `place`; `leads` whether it is the first item of the walk's stop it stands at,
  // which alone wears the walk's ring. `drawing` collects the ids of the messages this
  // paint's cards have drawn so far, so a later card doesn't draw one again
  // (`nominateAsked`).
  function queueItemProps(
    item: PanelQueueItem,
    list: PanelQueueList,
    {
      card = false,
      says = null,
      leads = true,
      also = item.also,
      drawing = new Set<string>(),
      opened = false,
    }: {
      card?: boolean;
      says?: "place" | "kind" | null;
      leads?: boolean;
      also?: readonly string[] | undefined;
      drawing?: Set<string>;
      opened?: boolean;
    } = {},
    get: AtomRead = readAtom,
  ): QueueItemProps {
    const record = carriesObligation(item) ? item.obligation : null;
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
    const reader = hasPrimaryReader();
    // A question asked in words reads as its whole thread message (`nominateAsked`),
    // images and all, when Leaf's reader owns conversations; otherwise its plain text
    // stands under the thread's name. A widget asked in a thread draws its message's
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
          : queueTitleWith(get, item.obligation);
    const said = message
      ? ""
      : asking
        ? messageReading(asking, { agent: get(agentAtom), workflows: [] }).body
            .plainText
        : record?.prompt.text;
    const prompt = said && said.trim() !== title.trim() ? said : "";
    const obligations = also.length ? get(obligationsAtom) : null;
    const carried = also.flatMap((id) => {
      const other = obligations?.byId.get(id);
      if (!other) return [];
      const where = other.thread && threads ? threadByKey(other.thread, threads) : null;
      if (!where) return [];
      const asked = where.msgs.find((candidate) => candidate.id === other.message);
      return asked ? [{ record: other, thread: where, message: asked }] : [];
    });
    const conversation = thread ?? carried[0]?.thread ?? null;
    const waiting = carried.find(({ record: other }) => other.next_actor === "user");
    const threadHeadingProp = (t: NonNullable<typeof thread>): ItemHeadingProps => {
      const words = threadHeadingWords(get, t);
      return { kind: "thread", pending: words.pending, name: words.name };
    };
    const heading: ItemHeadingProps =
      thread && title === threadName(thread)
        ? threadHeadingProp(thread)
        : { kind: "text", text: title };
    const answered = Boolean(record && record.state === "done");
    const choices =
      record && !answered && record.source.kind === "widget" && !(holding && message)
        ? obligationView.choicesOf(get, record, stage)
        : null;
    const gesture = answered && record ? answerGesture(record, get) : null;
    const canShow = onMe.arrivesAtWith(get, item);
    let answers: QueueItemProps["answers"] = { kind: "none" };
    let discussHere = true;
    const ending =
      !record && item.obligation.state === "done" ? itemEnding(item) : null;
    if (ending) {
      if (card)
        answers = {
          kind: "ending",
          outcome: runOf(itemOutcome(item)),
          ended: ending.ended ? ageProps(ending.ended, undefined, get) : null,
        };
    } else if (list !== "you" && !answered) {
      answers = { kind: "none" };
    } else if (answered && record) {
      discussHere = false;
      answers = {
        kind: "answered",
        ending: runOf(obligationEndingWith(get, record)),
        canUndo: Boolean(gesture),
        waitingThreadKey: waiting ? waiting.thread.key : null,
      };
    } else if (choices?.length) {
      answers = {
        kind: "choices",
        choices: choices.map((choice) => ({
          key: choice.key,
          label: choice.label,
          chosen: Boolean(choice.chosen),
          commits: Boolean(choice.commits),
          recommended: Boolean(choice.recommended),
          description: choice.description ?? null,
        })),
      };
    } else if (inWords && thread) {
      discussHere = false;
      answers = { kind: "reply", threadKey: thread.key };
    }
    const stop = queueStop(item);
    const kind = item.owner === "user" ? "" : agentNoun(item);
    const where = says === "place" ? "" : onMe.placeWith(get, item);
    const walked = leads && getQueueTab() === "you" && walkedStop(get) === stop.key;
    let end: QueueItemProps["end"] = { kind: "none" };
    let previewAt: string | null = null;
    const work = !card && list === "agent" ? workOn(item, get(agentAtom)) : null;
    if (work) {
      end = {
        kind: "words",
        words: runOf(work.word ?? ""),
        age: work.since ? ageProps(work.since, undefined, get) : null,
      };
      if (work.since) previewAt = clockTime(work.since);
    } else if (!card && ending) {
      end = {
        kind: "words",
        words: runOf(itemOutcome(item)),
        age: ending.ended ? ageProps(ending.ended, undefined, get) : null,
      };
      if (ending.ended) previewAt = clockTime(ending.ended);
    } else if (!card && answered && record && !opened) {
      end = {
        kind: "words",
        words: runOf(obligationEndingWith(get, record)),
        age: null,
      };
    } else if (!card && where) {
      end = { kind: "where", text: where };
    }
    const name: ItemHeadingProps =
      heading.kind === "thread" || heading.text
        ? heading
        : thread
          ? threadHeadingProp(thread)
          : { kind: "text", text: queueTitleWith(get, item.obligation) };
    return {
      key,
      list,
      card,
      opened,
      obligationId: record?.id ?? null,
      walked,
      where,
      kind,
      heading,
      name,
      title,
      prompt,
      message: message
        ? { threadKey: message.thread.key, messageKey: message.reading.key }
        : null,
      carried: carried.map(({ thread: whereThread, message: asked }) =>
        reader
          ? {
              kind: "outlet" as const,
              threadKey: whereThread.key,
              messageKey: asked.key,
            }
          : {
              kind: "prompt" as const,
              text: messageReading(asked, { agent: get(agentAtom), workflows: [] }).body
                .plainText,
            },
      ),
      canShow,
      answered,
      answers,
      discussThreadKey: discussHere && conversation ? conversation.key : null,
      end,
      runningLine: work?.line ?? null,
      previewAt,
    };
  }

  // The items On Me seats: those it showed, still in the reading wherever they now
  // stand, so an answered one stays, and any that joined the list since. They stand in
  // the walk's groups and order, one joining included, so `m` reaches them down the
  // list; one joining above the card being read moves nothing on screen, since the
  // view's scroll anchoring holds that card where it was.
  // A card carries the records it carried when the view opened or since (`also`) until
  // the view closes, so where answering a decision leaves a thread's answer about it on
  // a row of its own, the answer stays on the card the user pressed, which offers its
  // reply, rather than moving to a card of its own.
  // A record stays on the card that first carried it, though a later reading moves it
  // to another, as a thread about two decisions moves to the second once the first is
  // answered.
  function computeOnMeSeat(
    lists: ReturnType<typeof queueLists>,
    prevSeated: readonly string[] | null,
    prevCarrying: ReadonlyMap<string, readonly string[]>,
  ): {
    items: PanelQueueItem[];
    carrying: Map<string, string[]>;
  } {
    const all = [...lists.you, ...lists.agent, ...lists.done];
    const byKey = new Map(all.map((item) => [item.id, item]));
    const nextCarrying = new Map<string, string[]>(
      prevSeated === null ? [] : [...prevCarrying].map(([k, ids]) => [k, [...ids]]),
    );
    for (const item of lists.you) {
      const key = item.id;
      const elsewhere = new Set(
        [...nextCarrying].flatMap(([other, ids]) => (other === key ? [] : ids)),
      );
      nextCarrying.set(key, [
        ...new Set([
          ...(nextCarrying.get(key) ?? []),
          ...item.also.filter((id) => !elsewhere.has(id)),
        ]),
      ]);
    }
    const carried = new Set(
      (prevSeated ?? []).flatMap((id) => nextCarrying.get(id) ?? []),
    );
    const retained = (prevSeated ?? []).flatMap((id) => {
      const current = byKey.get(id);
      return current ? [current] : [];
    });
    const retainedKeys = new Set(retained.map((item) => item.id));
    const items = [
      ...retained,
      ...lists.you.filter(
        (item) => !retainedKeys.has(item.id) && !carried.has(item.id),
      ),
    ];
    return { items, carrying: nextCarrying };
  }

  function onMeProps(
    lists: ReturnType<typeof queueLists>,
    get: AtomRead,
  ): QueueViewProps {
    const currentSeat = get(onMeSeat.atom);
    const { items, carrying: nextCarrying } = computeOnMeSeat(
      lists,
      currentSeat?.ids ?? null,
      currentSeat?.carrying ?? new Map(),
    );
    const seatedKeys = new Set(items.map((item) => item.id));
    const drawing = new Set<string>();
    const listOf = (item: PanelQueueItem): PanelQueueList =>
      lists.you.some((current) => current === item)
        ? "you"
        : lists.agent.some((current) => current === item)
          ? "agent"
          : "done";
    const grouping = onMe.groupingWith(get);
    const says = grouping === "plan" ? null : grouping;
    // A record a card carries stays on that card, ended or not, and is not duplicated in
    // Done. Each group counts what still waits in it while answered cards keep their
    // seats, and only Done's items open as lines while Done is unfolded.
    const held = new Set(items.flatMap((item) => nextCarrying.get(item.id) ?? []));
    const finished = lists.done.filter(
      (item) => !seatedKeys.has(item.id) && !held.has(item.id),
    );
    const waitsOnUser = (item: PanelQueueItem) =>
      lists.you.some((current) => current === item);
    const doneOpen = getUnfolded(get).has("done:you");
    const activeOpen = listedOpenItem(doneOpen ? finished : [], get);
    const groups: QueueGroupProps[] = onMe
      .groupsWith(get, items, grouping, held)
      .map((group) => ({
        key: group.key,
        title: group.title,
        count: group.items.filter(waitsOnUser).length,
        folds: false,
        open: true,
        items: group.items.map((item) =>
          queueItemProps(
            item,
            listOf(item),
            {
              card: true,
              says,
              leads: group.leads.has(item),
              also: nextCarrying.get(item.id),
              drawing,
              opened: activeOpen === item.id,
            },
            get,
          ),
        ),
      }));
    if (finished.length)
      groups.push({
        key: "done:you",
        title: "Done",
        count: finished.length,
        folds: true,
        open: doneOpen,
        items: doneOpen
          ? finished.map((item) =>
              queueItemProps(
                item,
                "done",
                {
                  drawing,
                  opened: activeOpen === item.id,
                },
                get,
              ),
            )
          : [],
      });
    return {
      kind: "list",
      plans: [],
      loading: get(queuesAtom).phase === "waiting",
      empty: items.length ? null : emptyListText("me", get),
      groups,
    };
  }

  // On <agent>: the work as the user chose to see it, a list or a summary. The list's
  // groups are the five open states: `running`, `stalled`, `waiting` (Up next),
  // `later`, and `on_hold`, plus what it finished, folded under Done. While the agent
  // has a plan, its goals head the list, which then holds only the items no step names.
  function workProps(
    lists: ReturnType<typeof queueLists>,
    get: AtomRead,
  ): QueueViewProps {
    const running = (items: ReturnType<typeof queueLists>["agent"]) =>
      items.filter((item) => item.obligation.state === "running");
    const stalled = (items: ReturnType<typeof queueLists>["agent"]) =>
      items.filter((item) => item.obligation.state === "stalled");
    const upNext = (items: ReturnType<typeof queueLists>["agent"]) =>
      items.filter((item) => item.obligation.state === "waiting");
    const later = (items: ReturnType<typeof queueLists>["agent"]) =>
      items.filter((item) => item.obligation.state === "later");
    const onHold = (items: ReturnType<typeof queueLists>["agent"]) =>
      items.filter((item) => item.obligation.state === "on_hold");
    // A summary says what the agent's list holds, so until the list has arrived the
    // list's own line says it loads or is unavailable.
    if (layoutOf(get) === "summary" && get(queuesAtom).phase === "ready") {
      return {
        kind: "summary",
        summary: workSummaryProps(
          running(lists.agent),
          stalled(lists.agent),
          upNext(lists.agent),
          later(lists.agent),
          onHold(lists.agent),
          lists.done,
          get,
        ),
      };
    }
    const goals = get(planAtom)?.steps ?? [];
    const named = new Set(goals.flatMap(namedIn));
    const agent = lists.agent.filter((item) => !named.has(item.id));
    const done = lists.done.filter((item) => !named.has(item.id));
    const doneOpen = getUnfolded(get).has("done:agent");
    const activeOpen = listedOpenItem([...agent, ...(doneOpen ? done : [])], get);
    const groups: QueueGroupProps[] = [
      { key: "running", title: "Running", items: running(agent), folds: false },
      { key: "stalled", title: "Stalled", items: stalled(agent), folds: false },
      { key: "up-next", title: "Up next", items: upNext(agent), folds: false },
      { key: "later", title: "Later", items: later(agent), folds: false },
      { key: "on-hold", title: "On hold", items: onHold(agent), folds: false },
      { key: "done:agent", title: "Done", items: done, folds: true },
    ]
      .filter((group) => group.items.length)
      .map((group) => {
        const open = !group.folds || doneOpen;
        return {
          key: group.key,
          title: group.title,
          count: group.items.length,
          folds: group.folds,
          open,
          items: open
            ? group.items.map((item) =>
                queueItemProps(
                  item,
                  group.folds ? "done" : "agent",
                  {
                    opened: activeOpen === item.id,
                  },
                  get,
                ),
              )
            : [],
        };
      });
    const agentLabel = get(agentAtom);
    return {
      kind: "list",
      plans: planCardsProps(goals, get),
      loading: get(queuesAtom).phase === "waiting",
      empty: goals.length || agent.length ? null : emptyListText(agentLabel, get),
      groups,
    };
  }

  // The work said in a few sentences: how much the agent has running and for how long,
  // what is stalled, up next, later, or on hold, what its newest step says, how far the
  // plan has come, and what it finished last. Leaf says them, around the agent's own
  // line and an item's name.
  function workSummaryProps(
    runningItems: ReturnType<typeof queueLists>["agent"],
    stalled: ReturnType<typeof queueLists>["agent"],
    upNext: ReturnType<typeof queueLists>["agent"],
    later: ReturnType<typeof queueLists>["agent"],
    onHold: ReturnType<typeof queueLists>["agent"],
    done: ReturnType<typeof queueLists>["done"],
    get: AtomRead,
  ): WorkSummaryProps {
    const agent = get(agentAtom);
    const work = runningItems.map((item) => workOn(item, agent));
    const since = work
      .map((each) => each.since)
      .filter((value): value is string => Boolean(value))
      .toSorted()[0];
    const longest =
      since && shortAgo(get, since) !== "now" ? ageProps(since, undefined, get) : null;
    const owed = [
      stalled.length ? `${stalled.length} stalled` : "",
      upNext.length ? `${upNext.length} up next` : "",
      later.length ? `${later.length} later` : "",
      onHold.length ? `${onHold.length} on hold` : "",
    ]
      .filter(Boolean)
      .join(", ");
    const now =
      work.find((each) => each.line && each.line.text !== each.word?.text)?.line ??
      null;
    const progress = planProgress(get);
    const [last] = done;
    const lastEnded = last ? itemEnding(last).ended : null;
    return {
      inHandCount: runningItems.length,
      longest,
      owed,
      now,
      progress,
      lastDone: last
        ? {
            title: excerptWords(queueTitleWith(get, last.obligation), 60),
            ended: lastEnded ? ageProps(lastEnded, { long: true }, get) : null,
          }
        : null,
    };
  }

  function queueProps(get: AtomRead = readAtom): QueueViewProps {
    const lists = queueLists(get);
    return getQueueTab(get) === "agent" ? workProps(lists, get) : onMeProps(lists, get);
  }

  function queueControlsAux(get: AtomRead = readAtom): PanelControlsProps["aux"] {
    const agent = get(agentAtom);
    if (getQueueTab(get) === "you") {
      const grouping = onMe.groupingWith(get);
      return {
        kind: "chooser",
        label: "Group On Me",
        current: grouping,
        currentName: groupingLabel(grouping, agent),
        options: ON_ME_GROUPINGS.map((value) => ({
          value,
          label: groupingLabel(value, agent),
        })),
      };
    }
    const currentLayout = layoutOf(get);
    return {
      kind: "chooser",
      label: `Show On ${agent} as`,
      current: currentLayout,
      currentName: capitalized(currentLayout),
      options: AGENT_LAYOUTS.map((value) => ({
        value,
        label: capitalized(value),
      })),
    };
  }

  function selectArrangement(value: string) {
    if (getQueueTab() === "you") {
      const option = ON_ME_GROUPINGS.find((candidate) => candidate === value);
      if (option === undefined)
        throw new Error("Panel arrangement selection has no declared option");
      onMe.choose(option);
    } else {
      const option = AGENT_LAYOUTS.find((candidate) => candidate === value);
      if (option === undefined)
        throw new Error("Panel arrangement selection has no declared option");
      Atom.batch(() => {
        agentLayout.write(option);
        if (option === "summary") setOpenItem(null);
      });
    }
    refit();
    fromTop = true;
  }

  // A promise's word in a message's head hands its to-do here
  // (records/thread/messages.js): On <agent> opens at the to-do's row with its card
  // open, which says what the agent is doing about it and where it stands among the
  // rest. The keys land on the row's line, as `g M` lands on a list's first row; a
  // pointer leaves focus on the view (`focusView`), and the card stands in view either
  // way (`fitOpened`). Only the List layout draws rows, so the press turns a Summary to
  // it, as its chooser would, and the chooser turns it back.
  function showTodo(todo: string) {
    Atom.batch(() => {
      chooseQueueTab("agent");
      if (layoutOf() !== "list") {
        agentLayout.write("list");
        refit();
      }
      if (!showingQueue()) open({ view: "queue" }, { focus: false });
      setOpenItem(todo);
    });
    const targetOpening = getOpening();
    fitting = true;
    const byPress = pressLed();
    const intent = retainUserIntent();
    fitIntent = intent;
    void whenCommitted().then(() => {
      if (getOpening() !== targetOpening || !intent()) return;
      const view = shownView();
      const line = view?.querySelector(
        `.lf-fp-on-item[data-lf-key="${CSS.escape(todo)}"] .lf-fp-on-line`,
      );
      // The press keeps its intent across the focus it moves into the panel, so the
      // card's fit still brings it into view (`fitOpened`).
      if (view)
        intent.handoff(() => focusDestination(byPress || !line ? view : line, "move"));
    });
  }

  // On Me, put away under a view opened over it, seats again what still waits on the
  // user (`computeOnMeSeat`); left for another list, it seats afresh when it opens again.
  function onTransition(
    before: PanelRoute | null | undefined,
    after: PanelRoute | undefined,
    prevTrail: readonly PanelRoute[],
    nextTrail: readonly PanelRoute[],
  ) {
    const keep =
      getQueueTab() === "you" &&
      (after?.view === "queue" ||
        (before?.view === "queue" && nextTrail.at(-2) === before));
    if (!keep) return onMeSeat.set(null);
    seatOnMe(
      after?.view === "queue" && prevTrail.at(-2) === after ? onMeSeat.peek() : null,
    );
  }

  // A card's seat is the height it first stands at once its message is drawn; a card
  // whose message Leaf's reader has not drawn yet asks it to (`nominate`), once, and
  // releases what the reader holds back, since a thread it holds as news would leave the
  // card standing without its question (records/thread/held-news.js). A seat is drawn
  // in the frame that measures it. The browser's scroll anchoring keeps the first card
  // in view still as news arrives above it (controls.css, `.lf-rows-group`), and a
  // change to that card's `min-height` in the same layout suppresses the anchoring. So
  // a seat left for the next paint, where that paint draws news, would move every card
  // in sight down by what the news added.
  const asked = new WeakSet<Element>();
  const seatedCard = new WeakSet<HTMLElement>();
  function seatOnItems() {
    if (!showingQueue()) return;
    let draw = false;
    let refit = false;
    const toClear: HTMLElement[] = [];
    const toSeat: [HTMLElement, number][] = [];
    // Measure every card before writing any `min-height` so seating N cards forces one
    // layout pass instead of N.
    for (const card of stage.querySelectorAll<HTMLElement>(".lf-fp-on-item")) {
      const open =
        card.hasAttribute("data-lf-card") || card.hasAttribute("data-lf-open");
      if (!open) {
        if (card.style.minHeight) toClear.push(card);
        seatedCard.delete(card);
        continue;
      }
      const outlet = card.querySelector(".lf-fp-asked:empty");
      if (outlet) {
        const fresh = !asked.has(outlet);
        draw ||= fresh;
        refit ||= fresh && card.hasAttribute("data-lf-open");
        asked.add(outlet);
      } else if (!seatedCard.has(card)) {
        toSeat.push([card, elementBorderFrame(card).height]);
      }
    }
    for (const card of toClear) card.style.minHeight = "";
    for (const [card, height] of toSeat) {
      card.style.minHeight = `${height}px`;
      seatedCard.add(card);
    }
    // The drawing grows an open card after it was fitted, so that card is fitted again
    // once its drawing lands (`fitOpened`). Another card's drawing leaves the list where
    // the reader has it, though a card stands open elsewhere in it.
    if (draw)
      void presentQueue().then(() => {
        fitting ||= refit;
        seatOnItems();
        fitOpened();
      });
  }

  function afterCommit() {
    seatOnItems();
    fitOpened();
    showFromTop();
    landWalked();
  }

  return {
    chooseQueueTab,
    openOnList,
    queueLists,
    visibleOpenItem,
    afterCommit,
    fitOpened,
    foldItem,
    showTodo,
    selectArrangement,
    queueControlsAux,
    onTransition,
    queueProps,
    heardQueue,
  };
}
