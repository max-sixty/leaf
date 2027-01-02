/* The current target: the page node represented by the current browser location.
   Every feature reads this interpretation (glossary, Current target).

   An ordinary page node represents itself. So does a node inside any question source,
   answered or not: a question in a reply is the user's current target when
   they work on it, rather than the page question the thread discusses.

   A presentation can represent its source target in authored flow or chrome, as its
   owner declares with `declareSide`: a margin cluster or thread card, a details shelf's
   note, a floating panel's thread target, or a work-list card's question. A control inside
   such a presentation resolves through that declaration unless it belongs to a
   question of its own. Unclaimed chrome, including the panel's row, menu and lists,
   has no page target; a comment from there addresses the whole page.

   Each feature derives its answer from that target: the question view finds the
   question source or the group it stands at alone; `c` and `e` use its semantic
   target; walks use its position in page order. An open question represented by its
   card still wears its ring, though only a card that draws its options, as one asked in a
   thread does, takes its digits. At an element represented by its own
   thread, `c` continues the thread, `r` settles it, and `q` and `t` step from the target.
   A thread's view stands at the thread's target but is in the question the thread asks
   now, where it asks one (`questionAsked`): that question wears the ring, takes the
   digits and is the walk's stop the user is on, from anywhere in the view.

   Current location does not imply arrival at the target. The floating panel shows a
   thread or question beside the page (`declareSide`'s `beside`). Features that follow
   an arrival, such as the margin card and its folded pins, use `arrivalOf`, which
   excludes those presentations. Chrome is appended after the page, so measuring its
   DOM position would incorrectly place the user after every question and thread.

   The page's walks start from this reading of where the user is (walks.ts). */
import { Atom, UiAtom } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import { inChrome, MESSAGE_BODY } from "../base/ui-marks.js";
import { focused } from "../dom/focus.js";
import { under } from "../lib/composed-tree.js";
import {
  builtIn,
  byRenderedOrder,
  isElement,
  composedParentNode,
  closestAcross,
} from "../shared/shadow-tree.js";
import type { Question, Task } from "../state/semantic-application.js";
import {
  threadAskedQuestions,
  type QuestionContexts,
  type QuestionPlaceNames,
} from "../state/work/source.js";
import { drawnThreadId, THREAD, wholeThread } from "./thread/selectors.js";
import { threadNamed, threadStateAtom } from "./thread/state.js";
import { questionPlace, questionSource, readWork } from "./work/place.js";

type Side = (get: AtomRead, node: Element) => Element | null;
// Each side's reading, and whether it shows its target beside the page.
const sides: Map<Side, boolean> = new Map();

// A presentation owner's reading of the source target one of its nodes shows, or null,
// read through the `get` of the reading that asks. A side is asked of the node the user
// is on, inside any shadow tree it is in, so each climbs across shadow roots to its own
// surface. A side `beside` the page, as the floating panel is, shows its target away
// from it: the user’s current target is that page target but has not arrived at it
// (`arrivalOf`).
export function declareSide(bridge: Side, { beside = false } = {}) {
  sides.set(bridge, beside);
  return () => sides.delete(bridge);
}

// The innermost question whose source, or whose own place, is or holds `node`: the
// group the author declares round a widget, or the element a task is on. A group
// holding several sources cannot identify one of them on its own, so only a source
// stands for such a question (`questionPlace`). Questions nest, as a question
// inside a proposal's new text does, so the nearest place holding the node names the
// question rather than the kind of place: in the inner question's group the user is
// on that question, not on the proposal whose source holds it. Of two standing at one
// place, the first the list names it. The candidates are a list with its place names
// (state/work/source.js, `questionPlaceNames`), the inventory's own
// (`readWork(get)`) or a selection's, such as a walk's stops, each placed as the
// inventory's `contexts` place them. Only the questions whose place names one of the
// node's ancestors are placed, so a keystroke, which asks this many times, costs the
// node's depth rather than the list.
export function questionHolding(
  candidates: PlacedList & { contexts: QuestionContexts },
  node: Node | null,
) {
  if (!node) return null;
  const scope = closestAcross(node, MESSAGE_BODY);
  const holds = (element: Element | null) => element && under(node, element);
  let held: { item: Question | Task; at: Element } | null = null;
  for (const item of questionsAround(candidates, node)) {
    const { source, node: target } = questionPlace(item, candidates, scope);
    const at = holds(source) ? source : holds(target) ? target : null;
    if (at && (!held || (at !== held.at && under(at, held.at)))) held = { item, at };
  }
  return held?.item ?? null;
}

// A list of questions with where each id that names a place stands in it.
type PlacedList = {
  all: readonly (Question | Task)[];
  placeNames: QuestionPlaceNames;
};

// The questions of a list whose place an id on `node`'s path names, each once, in
// the list's order: those whose source or context could hold it. The walk costs the
// node's depth, not the list.
export function questionsAround(
  { all, placeNames }: PlacedList,
  node: Node,
): (Question | Task)[] {
  const near = new Set<number>();
  for (let at: Node | null = node; at; at = composedParentNode(at)) {
    if (!isElement(at)) continue;
    for (const order of placeNames.get(builtIn(at, "id")) ?? []) near.add(order);
  }
  return [...near].sort((a, b) => a - b).map((order) => all[order]!);
}

export const placeOf = (get: AtomRead, node: Node | null | undefined) =>
  placeFrom(get, node, new Set(), true);
// Where the user has arrived on the page: where they are, unless a side beside the
// page shows the node, which arrives nowhere.
export const arrivalOf = (get: AtomRead, node: Node | null | undefined) =>
  placeFrom(get, node, new Set(), false);
// The question, answered or not, holding the place `node` stands for, read from the
// inventory the state publishes with its place names, so the lookup costs the node's
// depth (`questionHolding`). DOM containment says where the node is; it never decides
// whether the question belongs to that inventory.
export const questionAt = (get: AtomRead, node: Node | null | undefined) =>
  questionHolding(readWork(get), placeOf(get, node));

// The question, answered or not, the user at `node` is in: the question a thread's view
// asks them (`questionAsked`), else the one holding the place the node stands for
// (`questionAt`), which a thread's view stands for only while it is open
// (`openQuestion`). A thread drawn inside a question, as under a line of its diff, is in
// it either way. The decision stamp and the digits read it.
export function questionIn(get: AtomRead, node: Node | null | undefined) {
  const asked = questionAsked(get, node);
  if (asked) return asked;
  const question = questionAt(get, node);
  const discussed =
    closestAcross(node ?? null, THREAD) &&
    !questionHolding(readWork(get), node ?? null);
  return discussed ? openQuestion(question) : question;
}

// The question a thread is about, as far as a view of the thread stands for it: while it
// is open. `q` goes from a question the user just answered to a thread about it that
// still waits on them, where a digit meant for what `q` reached would take the answer
// back.
export const openQuestion = (question: Question | Task | null) =>
  question?.state === "ended" ? null : question;

// The question a thread asks the user at `node`, where `node` is in a view of the thread
// outside any question drawn there: the first still open of those drawn in the agent's
// latest message in it. A thread and the question it asks are one target, as a
// question and the thread about it are, and the question comes before the question
// the thread is about: it is what the thread asks of the user now, drawn where they are
// reading, while the question stands on the page, where they answer it. A message
// asking several moves the user on to the next one still open as they answer, as a form
// does. Once none is open the thread asks nothing, and the view stands for the
// question it is about again while that is open, so a digit there never revises an
// answer; Tab and a click reach the question for that. The thread asks what its newest
// agent message asks: a question an older message left open stays in Questions, where `q`
// reaches it.
export function questionAsked(get: AtomRead, node: Node | null | undefined) {
  const view = closestAcross(node ?? null, THREAD);
  if (!view) return null;
  const whole = wholeThread(view);
  const inventory = readWork(get);
  const held = questionHolding(inventory, node ?? null);
  if (held && under(questionPlace(held, inventory, whole).source, whole)) return null;
  const thread = threadNamed(drawnThreadId(view) ?? "", get(threadStateAtom));
  // The live open widget questions this drawing of the thread draws, in rendered order.
  const drawn = byRenderedOrder(
    threadAskedQuestions(thread).filter((item) => questionSource(item, whole) !== null),
    (item) => questionSource(item, whole),
  );
  return drawn[0] ?? null;
}

/** Whether the thread has passed on from the question an id names: it is answered, and a
 *  later message of the thread asks the user another that waits on them. Their next digit
 *  is then for that one, though they are still where they gave the answer, so a drawing of
 *  the answered question leaves its digits to the thread around it (`/runtime/leaf.js`,
 *  `withKeys`). Until then they change the answer or clear it. The question's card in
 *  Questions, which the user opens to come back to it, keeps them. */
export const QuestionPassed = UiAtom.family(
  Atom.family((question: string) =>
    Atom.make((get) => {
      const item = readWork(get).byId.get(question);
      if (item?.state !== "ended" || item.thread === null) return false;
      const thread = threadNamed(item.thread, get(threadStateAtom));
      return threadAskedQuestions(thread).some(
        ({ message }) => message !== item.message,
      );
    }),
  ),
  { name: "QuestionPassed" },
);

function placeFrom(
  get: AtomRead,
  node: Node | null | undefined,
  visited: Set<Element>,
  countBeside: boolean,
): Element | null {
  const at = node instanceof Element ? node : node?.parentElement;
  if (!at || at === document.body || visited.has(at)) return null;
  visited.add(at);
  const inventory = readWork(get);
  // A question is the user's current action wherever it is rendered. A source-linked
  // presentation may otherwise stand in authored flow as well as fixed chrome.
  if (questionHolding(inventory, at)) return at;
  for (const [side, beside] of sides) {
    const place = side(get, at);
    if (place && beside && !countBeside) return null;
    if (place)
      return inChrome(place) && !questionHolding(inventory, place)
        ? placeFrom(get, place, visited, countBeside)
        : place;
  }
  return inChrome(at) ? null : at;
}

// The question holding the user's place, answered or not: where letting go lands, and
// the extent of what `c` counts as the element they are at.
export function heldQuestion(get: AtomRead, node = focused(get)) {
  const inventory = readWork(get);
  const place = placeOf(get, node);
  const scope = closestAcross(place, MESSAGE_BODY);
  return questionPlace(questionHolding(inventory, place), inventory, scope).node;
}

// The outermost element of the question holding `place` (`prompt.target`, else its
// widget source), or null when `place` is not inside a question. Matches the server's
// `discussedBy` (server/records/questions.ts): a thread on an enclosing container
// outside this boundary is not about the question inside it.
export function questionBound(get: AtomRead, place: Element): Element | null {
  const inventory = readWork(get);
  const question = questionHolding(inventory, place);
  if (!question) return null;
  const scope = closestAcross(place, MESSAGE_BODY);
  const { context, source } = questionPlace(question, inventory, scope, get);
  return context ?? source;
}
