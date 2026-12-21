/* The floating panel's On lists (`panel.js`), On Me and On <agent>: which cards On Me
   seats while it stands open, the plan, summary and items `on-list-view.ts` draws, the fit
   of a card that opens or folds, and the acts of both lists. */
import { layoutPx } from "../lib/keeps.js";
import type { PlanStep } from "./on-list-view.js";
import type { Panel } from "./panel-nav.js";
import type { Acts } from "./panel-events.js";
import { Atom, Option, Schema } from "/vendor/effect-ui.js";
import { PanelAct } from "./panel-events.js";
import type { ServedPlanStep } from "../../types/contract.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { agentSays, runOf } from "../base/voice.js";
import { elementMatrix } from "../dom/element-axes.js";
import { pressLed } from "../dom/focus.js";
import type { createUndo } from "../records/undo.js";
import type { createOnListActions } from "../state/on-list-api.js";
import { inlineText, type Inline } from "../lib/inline.js";
import { capitalized } from "../lib/words.js";
import { aimTargetAt } from "../readings/anchor-resolution.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { elementById } from "../readings/passages.js";
import { answerWordsWith, questionEndingWith } from "../records/questions/answer.js";
import { answeredInWords } from "../records/questions/model.js";
import { shownWalk } from "../records/walk-position.js";
import { questionPlace, workAtom, readWork } from "../records/work/place.js";
import { choicesOf, pressAnswer } from "../records/questions/offered.js";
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
import { planAtom, onListsAtom, type OnLists } from "../state/on-list-api.js";
import {
  asksQuestion,
  emptyOnList,
  itemEnding,
  itemNoun,
  itemOutcome,
} from "../state/on-lists.js";
import type { Question, Task } from "../state/semantic-application.js";
import { agentAtom } from "../state/semantic-state.js";
import { preference } from "../state/storage.js";
import type { AgeProps, VoiceWord } from "./panel-helpers.js";
import { type PanelRoute, threadByKey } from "./panel-routes.js";
import { onListTitleWith } from "./on-list-title.js";
import {
  workStatus,
  workGroups,
  workResult,
  deliveryFor,
  questionFor,
} from "../records/on-list-work.js";
import {
  chosenGrouping,
  type createOnListWalk,
  groupingLabel,
  ON_ME_GROUPINGS,
  onListStop,
} from "./on-list-walk.js";

type PanelOnListItem = OnLists["on_user"][number] | OnLists["done"][number];
type PanelOnList = "user" | "agent" | "done";
// On Me's items in their seats, under the route it stands as, and what each card carries.
type OnMeSeats = Readonly<{
  route: PanelRoute;
  shown: boolean;
  items: readonly PanelOnListItem[];
  carrying: ReadonlyMap<string, readonly string[]>;
}>;

const AGENT_LAYOUTS = Object.freeze(["list", "summary"] as const);
// How On <agent> lays its list out, kept for every page as the chrome the user arranges is.
export const agentLayout = preference({
  key: "lf-on-agent-layout",
  schema: Schema.Literals(AGENT_LAYOUTS),
  defaultValue: () => "list" as const,
});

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

// A step's face: where it stands, and for an ended one how it ended.
const planFace = (step: ServedPlanStep) =>
  step.state === "ended" ? (step.outcome ?? "done") : step.state;

// A stalled, on-hold, deferred, or reason-bearing step (terminal dialog, handed back)
// says so in the word its item says on every other surface.
const planWord = (step: ServedPlanStep) =>
  step.state === "stalled" ||
  step.state === "on_hold" ||
  step.state === "later" ||
  step.reason !== null
    ? ownTaskWord(step).text
    : PLAN_STATES[step.state === "ended" ? (step.outcome ?? "done") : step.state];

// Each goal counts its children (plans.py). A task at the top of the plan
// is also a step in its own right, including on a plan with no headings.
function planProgress(goals: readonly ServedPlanStep[]) {
  let done = 0;
  let total = 0;
  for (const goal of goals) {
    done += goal.done;
    total += goal.total;
    if (goal.item && goal.outcome !== "dropped") {
      total++;
      if (goal.outcome === "done") done++;
    }
  }
  return { done, total };
}

function planStepProps(step: ServedPlanStep, path: string, get: AtomRead): PlanStep {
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
        ? ageProps(step.start.ts, get)
        : null,
    runningText: step.start ? step.start.text : null,
    detail: step.start
      ? null
      : step.detail
        ? [agentSays(step.detail)]
        : step.waiting_on
          ? runOf(ownTaskWord(step))
          : null,
    steps: step.steps.map((child, i) => planStepProps(child, `${path}.${i}`, get)),
  };
}

// Each goal of the plan: a heading over its steps, with how many are done, or a
// task or question at the top, drawn as a step is, its own steps under it.
const planCards = (goals: readonly ServedPlanStep[], get: AtomRead) =>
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

// What the agent's list calls an item: a task of its own, or the reply or answer it
// owes.
const agentNoun = (item: PanelOnListItem) => {
  const noun = itemNoun(item);
  return noun === "task" ? "" : capitalized(noun);
};

// What the agent is doing about an item on its list: the word for the stage it
// stands at, the line its running step wrote while one runs, each said by whoever
// says it, and since when.
const workOn = (item: PanelOnListItem, agent: string) => ({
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

// An On list's empty text (state/on-lists.js, `emptyOnList`), a sentence but for the
// ellipsis of one still loading.
const emptyListText = (name: string, get: AtomRead = readAtom) => {
  const words = emptyOnList(get(onListsAtom).phase, name);
  return words.endsWith("…") ? words : `${words}.`;
};

// The stop the `m` walk stands on while the field shows it (records/walk-position.js,
// `shownWalk`): its row in On Me wears the ring a focused row wears, and the list brings
// it into view as the walk reaches it (`landWalked`), so the list follows the walk
// rather than standing where it was.
const walkedStop = (get: AtomRead = readAtom) => {
  const walk = shownWalk(get);
  return walk?.kind === "on-list" ? walk.target : null;
};

export function createOnLists(
  panel: Panel,
  {
    onListActions,
    withdraw,
    onMe,
    commentOnTarget,
    hasPrimaryReader,
  }: {
    onListActions: ReturnType<typeof createOnListActions>;
    withdraw: ReturnType<typeof createUndo>["withdraw"];
    onMe: ReturnType<typeof createOnListWalk>["onMe"];
    commentOnTarget: (target: NonNullable<ReturnType<typeof aimTargetAt>>) => unknown;
    // Whether the page's threads are drawn by the panel's own reader (thread.js).
    hasPrimaryReader: () => boolean;
  },
) {
  const tab = (get: AtomRead) => get(panel.atom).onListTab;
  const unfolded = (get: AtomRead) => get(panel.atom).unfolded;

  // Each list as served: On Me's grouped where it is drawn (`onMe.groupsWith`), On
  // <agent>'s strongest workflow first, and Done newest first.
  const panelLists = (get: AtomRead) => {
    const reading = get(onListsAtom);
    if (reading.phase !== "ready")
      return {
        user: [] as typeof reading.on_user,
        agent: [] as typeof reading.on_agent,
        done: [] as typeof reading.done,
      };
    return {
      user: reading.on_user,
      agent: reading.on_agent,
      done: reading.done.filter((item) => item.owner === tab(get)),
    };
  };

  // A card opening or folding changes the view's height only by what the list makes
  // it: opened, by what the card lacks below the view's foot, and folded, by the room
  // the list then leaves empty. So the pressed line holds still unless the view must
  // grow to show its card, and then rises only by the room the card needs.
  // The draw that shows the card fits it, whether a press on its line or an own task's
  // word in a thread (`showTask`) opened it, and an opening that starts with none fits
  // nothing.
  let fitted = { opening: "", item: null as string | null };
  function fitOpened() {
    const { opening: id, openItem } = panel.peek();
    const before = fitted;
    if (openItem === before.item && id === before.opening) return;
    fitted = { opening: id, item: openItem };
    const view = panel.showing("on-list") ? panel.shownView() : null;
    if (!view || (id !== before.opening && !openItem)) return;
    const card = view.querySelector(".lf-fp-on-item[data-lf-open]");
    if (panel.room() !== null) growRoom(view, card);
    if (card) scrollIntoView(card, { block: "nearest", within: view });
  }
  function growRoom(view: HTMLElement, card: Element | null) {
    const scale = elementMatrix(view).d;
    const foot =
      view.getBoundingClientRect().bottom -
      scale * Number.parseFloat(getComputedStyle(view).paddingBottom);
    const end = (card ?? view.lastElementChild)?.getBoundingClientRect().bottom;
    const change =
      (end === undefined
        ? 0
        : card
          ? Math.max(0, end - foot)
          : Math.min(0, end - foot)) / scale;
    if (!change) return;
    const height = Math.max(0, (panel.room() ?? 0) + change);
    panel.motion()?.captureHeight();
    panel.holdHeight(height);
    // The next draw writes it too, and plays the box to it. It stands now for the scroll
    // that brings the card into sight.
    view.style.height = layoutPx(height);
  }

  // One item's props for `onListView` (`panel/on-list-view.ts`): On Me's card standing open
  // (`card`), else a line opened into its card while it is the open item. `says` names
  // what the group's heading already says of it, which the card leaves out where that is
  // its `place`; `leads` whether it is the first item of the walk's stop it stands at,
  // which alone wears the walk's ring. `drawing` collects the ids of the messages this
  // paint's cards have drawn so far, so a later card offers a widget's choices of its
  // own in place of one already drawn (on-list-view.js, `askedMessage`).
  function itemOf(
    get: AtomRead,
    item: PanelOnListItem,
    list: PanelOnList,
    drawing: Set<string>,
    card: {
      says: "place" | "kind" | null;
      leads: boolean;
      also: readonly string[] | undefined;
    } | null = null,
  ) {
    const { says = null, leads = true, also = item.also } = card ?? {};
    const opened = !card && get(panel.atom).openItem === item.id;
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
    const reader = hasPrimaryReader();
    // A question asked in words reads as its whole thread message (on-list-view.js,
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
          : onListTitleWith(get, item.record);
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
    const canShow = onMe.arrivesAtWith(get, item);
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
    // What the card offers for an answer: On Me's question its choices, else a reply to the
    // thread that asks it in words; once answered, the answer, whom it went to, and Undo;
    // and for work that ended, how. Discuss leads to the item's thread but where the
    // answer's own presses do.
    const ending = !record && item.record.state === "ended" ? itemEnding(item) : null;
    const next = answered && record ? deliveryFor(get, record.id) : null;
    const asks = list === "user" && !ending && !answered;
    const offers = asks ? (choices ?? []) : [];
    const replyTo = asks && !offers.length && inWords && thread ? thread.key : null;
    const said =
      answered && record
        ? runOf(questionEndingWith(get, record))
        : card && ending
          ? runOf(itemOutcome(item))
          : null;
    const stop = onListStop(item);
    const kind = item.owner === "user" ? "" : agentNoun(item);
    const where = says === "place" ? "" : onMe.placeWith(get, item);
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
    } else if (!card && said && !opened) {
      end = {
        words: said,
        age: null,
      };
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
        : words(onListTitleWith(get, item.record));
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
      answered,
      said,
      ended: card && ending?.ended ? ageProps(ending.ended, get) : null,
      handoff: next && workStatus(next, get(agentAtom)),
      canUndo: Boolean(gesture),
      waitingThread: answered && record ? (waiting?.thread.key ?? null) : null,
      choices: offers,
      replyTo,
      discussThread:
        (answered && record) || replyTo ? null : (conversation?.key ?? null),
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
    count: number | string;
    folds: boolean;
    open: boolean;
  };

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
  function seated(
    lists: ReturnType<typeof panelLists>,
    prev: OnMeSeats | null,
  ): Pick<OnMeSeats, "items" | "carrying"> {
    const all = [...lists.user, ...lists.agent, ...lists.done];
    const kept = (prev?.items ?? []).flatMap(
      ({ id }) => all.find((item) => item.id === id) ?? [],
    );
    const carrying = new Map(prev?.carrying);
    for (const { id: key, also } of lists.user) {
      const elsewhere = [...carrying].flatMap(([other, ids]) =>
        other === key ? [] : ids,
      );
      const joined = also.filter((id) => !elsewhere.includes(id));
      carrying.set(key, [...new Set([...(carrying.get(key) ?? []), ...joined])]);
    }
    const held = new Set([
      ...kept.map(({ id }) => id),
      ...(prev?.items ?? []).flatMap(({ id }) => carrying.get(id) ?? []),
    ]);
    return {
      items: [...kept, ...lists.user.filter(({ id }) => !held.has(id))],
      carrying,
    };
  }
  // The seats stand while On Me does, and under a view opened over it, which takes it as
  // it opens: On Me then seats afresh what still waits on the user, so going back to it
  // keeps those in their seats, one answered in that view included. Left for another
  // list, it seats afresh when it opens again.
  const seatsAtom = Atom.make((get): OnMeSeats | null => {
    const route = panel
      .trail(get)
      .slice(-2)
      .findLast(({ view }) => view === "on-list");
    if (!route || tab(get) !== "user") return null;
    const shown = panel.top(get) === route;
    const self = Option.getOrNull(get.self<OnMeSeats | null>());
    const prev = self?.route === route ? self : null;
    if (prev && !shown && !prev.shown) return prev;
    return { route, shown, ...seated(panelLists(get), shown ? prev : null) };
  });

  function onMeList(lists: ReturnType<typeof panelLists>, get: AtomRead) {
    const { items, carrying: nextCarrying } = get(seatsAtom) ?? seated(lists, null);
    const seatedKeys = new Set(items.map((item) => item.id));
    const drawing = new Set<string>();
    const listOf = (item: PanelOnListItem): PanelOnList =>
      lists.user.some((current) => current === item)
        ? "user"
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
    const waitsOnUser = (item: PanelOnListItem) =>
      lists.user.some((current) => current === item);
    const doneOpen = unfolded(get).has("done:user");
    const groups: Group[] = onMe
      .groupsWith(get, items, grouping, held)
      .map((group) => ({
        key: group.key,
        title: group.title,
        count: group.items.filter(waitsOnUser).length,
        folds: false,
        open: true,
        items: group.items.map((item) =>
          itemOf(get, item, listOf(item), drawing, {
            says,
            leads: group.leads.has(item),
            also: nextCarrying.get(item.id),
          }),
        ),
      }));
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
      loading: get(onListsAtom).phase === "waiting",
      empty: items.length ? null : emptyListText("me", get),
      groups,
    };
  }

  // State groups include planned work so a long plan never hides what is running.
  function agentList(lists: ReturnType<typeof panelLists>, get: AtomRead) {
    const { agent, done } = lists;
    const byState = workGroups(agent);
    // A summary says what the agent's list holds, so until the list has arrived the
    // list's own line says it loads or is unavailable.
    if (get(agentLayout) === "summary" && get(onListsAtom).phase === "ready") {
      return {
        kind: "summary" as const,
        summary: workSummary(byState, done, get),
      };
    }
    const goals = get(planAtom)?.steps ?? [];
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
          count: group.items.length,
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
        title: ["Plan", ...goals.map((goal) => goal.title)].filter(Boolean).join(" · "),
        count: `${progress.done} of ${progress.total}`,
        folds: true,
        open,
        items: open ? planCards(goals, get) : [],
      });
    }
    const agentLabel = get(agentAtom);
    return {
      kind: "list" as const,
      latest: !doneOpen && done[0] ? latestResult(done[0], get) : null,
      loading: get(onListsAtom).phase === "waiting",
      empty: agent.length ? null : emptyListText(agentLabel, get),
      groups,
    };
  }

  // A closed history still shows the most recent outcome, including a failure or
  // an explicit withdrawal. A title alone would imply that the work succeeded.
  function latestResult(item: PanelOnListItem, get: AtomRead) {
    const { ended } = itemEnding(item);
    return {
      title: onListTitleWith(get, item.record),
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
    done: ReturnType<typeof panelLists>["done"],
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
    const goals = get(planAtom)?.steps ?? [];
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
    (tab(get) === "agent" ? agentList : onMeList)(panelLists(get), get),
  );
  // The item standing open, where the list standing shows it.
  const openAtom = Atom.make((get) => {
    const { openItem } = get(panel.atom);
    if (!openItem || !panel.showing("on-list", get)) return null;
    const list = get(listAtom);
    const shown =
      list.kind === "list" &&
      list.groups.some(({ items }) =>
        items.some((item) => "opened" in item && item.opened),
      );
    return shown ? openItem : null;
  });

  // How the list standing is arranged, which its foot chooses: On Me's groups, or
  // On <agent>'s layout.
  const arrangement = (get: AtomRead) => {
    const agent = get(agentAtom);
    if (tab(get) === "user") {
      const current = onMe.groupingWith(get);
      const name = (value: typeof current) => groupingLabel(value, agent);
      return {
        kind: "chooser" as const,
        label: "Group On Me",
        current,
        currentName: name(current),
        options: ON_ME_GROUPINGS.map((value) => ({ value, label: name(value) })),
      };
    }
    const current = get(agentLayout);
    return {
      kind: "chooser" as const,
      label: `Show On ${agent} as`,
      current,
      currentName: capitalized(current),
      options: AGENT_LAYOUTS.map((value) => ({ value, label: capitalized(value) })),
    };
  };

  function foldItem(key: string) {
    panel.dispatch({ _tag: "ToggleOpenItem", key });
    panel.tell(PanelAct.ItemFolded({ key }));
  }
  // An own task's word in a message's head hands its task here
  // (records/thread/messages.js): On <agent> opens at the task's row with its card
  // open, which says what the agent is doing about it and where it stands among the
  // rest. The keys land on the row's line, as `g M` lands on a list's first row; a
  // pointer leaves focus on the view (panel-view.js, `TaskShown`), and the card stands in
  // view either way (`fitOpened`). Only the List layout draws rows, so the press turns a
  // Summary to it, as its chooser would, and the chooser turns it back.
  function showTask(task: string) {
    Atom.batch(() => {
      panel.registry.set(agentLayout, "list");
      if (!panel.turn("agent")) panel.motion()?.refit();
      if (!panel.showing("on-list")) panel.open({ view: "on-list" }, { focus: false });
      panel.dispatch({ _tag: "SetOpenItem", key: task });
    });
    panel.tell(PanelAct.TaskShown({ key: task, press: pressLed() }));
  }

  const arrive = (key: string, then: () => void) => {
    const route = panel.top();
    void onListActions.open(key).then((arrived) => {
      if (arrived && panel.top() === route) then();
    });
  };
  const acts = {
    // A press on a line opens its card, or folds it; the view keeps its height where the
    // list allows (`fitOpened`).
    ToggledItem: ({ key }) => panel.dispatch({ _tag: "ToggleOpenItem", key }),
    // A fold that takes the open card away closes it.
    ToggledGroup: ({ key }) => {
      const open = readAtom(openAtom);
      panel.toggleFoldGroup(key);
      if (open && !readAtom(openAtom))
        panel.dispatch({ _tag: "SetOpenItem", key: null });
    },
    SelectedArrangement: ({ value }) => {
      const mine = tab(readAtom) === "user";
      Atom.batch(() => {
        if (mine)
          panel.registry.set(chosenGrouping, value as (typeof ON_ME_GROUPINGS)[number]);
        else panel.registry.set(agentLayout, value as (typeof AGENT_LAYOUTS)[number]);
        if (value === "summary") panel.dispatch({ _tag: "SetOpenItem", key: null });
        panel.dispatch({ _tag: "ShowFromTop" });
      });
      panel.motion()?.refit();
    },
    // Comment, on a decision the page asks: the panel gives way to the place, where the
    // comment box opens.
    PressedComment: ({ key, target }) =>
      arrive(key, () => {
        const node = elementById(target);
        const at = node ? aimTargetAt(node) : null;
        panel.close();
        if (at) commentOnTarget(at);
      }),
    PressedShow: ({ key }) => arrive(key, panel.close),
    PressedUndo: ({ key }) => {
      const record = readWork(readAtom).byId.get(key);
      const gesture = record ? answerGesture(record) : null;
      if (gesture) withdraw(gesture);
    },
    PressedChoice: ({ key, choiceKey }) => {
      const record = readWork(readAtom).byId.get(key);
      const choice =
        record && choicesOf(readAtom, record)?.find(({ key: at }) => at === choiceKey);
      if (choice) pressAnswer(choice.to);
    },
  } satisfies Partial<Acts>;

  return {
    list: listAtom,
    item: itemOf,
    lists: panelLists,
    open: openAtom,
    arrangement,
    acts,
    foldItem,
    showTask,
    fitOpened,
    // On Me's seats follow the lists while the panel's box stands.
    bind: () => panel.registry.mount(seatsAtom),
  };
}
