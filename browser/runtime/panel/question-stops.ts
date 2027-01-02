/* Where each question or task is arrived at, and where that stands on the page, which
   Questions, Tasks and the question walk all read, and the questions in the one order
   the list and the walk share, so successive presses of `q` reach successive rows.

   Experimental: change these freely. */
import { answeredInWords, isTask } from "../shared/work-status.js";
import { Atom } from "/vendor/effect-ui.js";
import { byRenderedOrder } from "../shared/shadow-tree.js";
import type { AtomRead } from "../base/state-atom.js";
import { inChrome } from "../base/ui-marks.js";
import { followDrawn, followFiling, pageDocument } from "../readings/passages.js";
import { resolveAnchor } from "../readings/anchor-resolution.js";
import { targetPlace } from "../readings/resolved-target.js";
import { resolveThreadPlace } from "../records/thread/placement.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { questionPlace, subjectPlace, workAtom } from "../records/work/place.js";
import {
  unlistedItem,
  workListsAtom,
  type CurrentWorkListItem as WorkListItem,
} from "../state/work-list-api.js";
import { hasSource, type Question } from "../state/work/source.js";
import type { ServedSubject } from "../../types/contract.js";
import type { Anchor } from "../../types/domain.js";

type WorkRecord = WorkListItem["record"];
type Stop =
  | { kind: "question"; id: string; thread: string | null; question: Question }
  | { kind: "passage"; id: string; thread: null; anchor: Anchor }
  | { kind: "thread"; id: string; thread: string; message: string | null }
  | { kind: "subject"; id: string; subject: ServedSubject; thread: null };
export type QuestionStop = Stop & { key: string };
type Seat = { stop: QuestionStop; place: Element | null };

// Where a question or task, open or done, is arrived at: a question by its
// own id, but in a thread only a widget's answered by its controls, since a question
// asked in words is arrived at, like anything else there, by the thread it stands in;
// a suggestion folded into the prose at the words it left there;
// or else where its subject stands (`subjectPlace`), as an action
// handed back is arrived at on the widget it was made on and the agent's own task at
// its element.
function stopOf(record: WorkRecord): Stop {
  const { id, thread } = record;
  if ("passage" in record && record.passage)
    return { kind: "passage", id, thread: null, anchor: record.passage };
  if (!isTask(record) && (thread === null || hasSource(record, "widget")))
    return { kind: "question", id, thread, question: record };
  if (thread !== null)
    return {
      kind: "thread",
      id: thread,
      thread,
      message: answeredInWords(record) ? record.message : null,
    };
  const { subject } = record.source;
  return {
    kind: "subject",
    id: subject.kind === "page" ? subject.kind : subject.id,
    subject,
    thread: null,
  };
}

// A record as the walk reads it: where it is arrived at, and the key the walk's position
// names that stop by. A question's line reads the same, so it knows when the walk stands
// on it.
export function questionStop(record: WorkRecord): QuestionStop {
  const stop = stopOf(record);
  return { ...stop, key: `${stop.kind}:${stop.id}` };
}

// Key a stop's page placement by a small plain record (`Equal.equals` compares it
// structurally without carrying full `WorkListItem`/`Question | Task` payloads) and
// resolve every stop's element through one lookup (`placeElement`).
type PlaceKey =
  | Readonly<{ kind: "passage"; anchor: Anchor }>
  | Readonly<{ kind: "thread"; thread: string }>
  | Readonly<{ kind: "question"; id: string }>
  | Readonly<{ kind: "subject"; subject: ServedSubject }>;

const placeKey = (stop: Stop): PlaceKey =>
  stop.thread !== null
    ? { kind: "thread", thread: stop.thread }
    : stop.kind === "question"
      ? { kind: "question", id: stop.id }
      : stop.kind === "passage"
        ? { kind: "passage", anchor: stop.anchor }
        : { kind: "subject", subject: stop.subject };

// Where a stop stands, read through `get`, which follows what finds it: placement for
// a thread, and the element an id finds for a widget's question or a subject.
const placeElement = (get: AtomRead, key: PlaceKey): Element | null => {
  if (key.kind === "thread")
    return resolveThreadPlace(get, threadNamed(key.thread, get(threadStateAtom)));
  if (key.kind === "question") {
    const questions = get(workAtom);
    const record = questions.byId.get(key.id);
    return record ? questionPlace(record, questions, null, get).node : null;
  }
  if (key.kind === "passage") {
    followDrawn(get, pageDocument());
    return targetPlace(resolveAnchor(key.anchor));
  }
  return subjectPlace(key.subject, get);
};

export const stopElement = (get: AtomRead, stop: QuestionStop) =>
  placeElement(get, placeKey(stop));

// Each stop's placement, one atom per stop key, shared by Questions' rows and the walk's
// stops.
const seatPlaceAtom = Atom.family((key: PlaceKey) =>
  Atom.make((get) => {
    const at = placeElement(get, key);
    return at?.isConnected && !inChrome(at) ? at : null;
  }),
);
export const placeOf = (get: AtomRead, record: WorkRecord) =>
  get(seatPlaceAtom(placeKey(stopOf(record))));
/** Where `item` is arrived at, and where that stands on the page. */
export function seatOf(get: AtomRead, item: WorkListItem): Seat {
  return { stop: questionStop(item.record), place: placeOf(get, item.record) };
}

// Every question on the page, whoever it waits on, and the user's tasks, in page order,
// less the suggestions folded into its prose, which ask nothing there, and
// those with no place there last, but for a question another's row carries.
export function heldQuestions(get: AtomRead): WorkListItem[] {
  const { questions, done } = get(workListsAtom);
  const listed = [...questions, ...done.filter(({ owner }) => owner === "user")];
  const rows = new Map(listed.map((item) => [item.id, item]));
  const joined = new Set(questions.flatMap(({ also }) => also));
  const items = get(workAtom).all.flatMap((record): WorkListItem[] => {
    const row = rows.get(record.id);
    if ("passage" in record) return [];
    if (row || isTask(record) || joined.has(record.id)) return row ? [row] : [];
    return [unlistedItem(record)];
  });
  // Moves as an element bearing an id comes or goes (passages.js, `followFiling`).
  followFiling(get);
  return byRenderedOrder(items, (item) => seatOf(get, item).place);
}
/** Whether arriving at an item takes the user somewhere its card doesn't already offer:
 *  its place on the page, a widget in a thread the page draws no passage for, or the
 *  message that asks it. */
export const arrivesAtWith = (get: AtomRead, item: WorkListItem) => {
  const stop = stopOf(item.record);
  return (
    Boolean(seatOf(get, item).place) ||
    (stop.kind === "thread" && Boolean(stop.message)) ||
    (stop.kind === "question" && stop.thread !== null)
  );
};
