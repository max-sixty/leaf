/* Mechanical presentation and arrival for the questions placed on the page, widgets'
   (records/questions/place.js).

   The application publisher owns the complete question inventory, typed answers,
   completion and attention. This view selects widget sources and resolves their
   current nodes for focus, geometry and blanket actions; On Me answers a widget's
   question from what the widget offers (records/questions/offered.js). Questions
   answered in words navigate through their thread owner instead.

   A question keeps its source identity. Its prompt.target names where the user arrives:
   the group the author declares round it (records/questions/place.js), otherwise the widget
   itself. The source owns the answer and the keys that give it. The group changes
   neither the question nor its answer.

   Focus, through records/current-target.js, determines which question wears the location
   ring. The m/M walk visits On Me; an answered question can
   still receive an explicit review arrival, where its digits revise the answer.
   The selected destination has a lent tab stop at its opening, preserving document
   order so its controls are the next Tab stops. A boxless destination lands on its
   visible source control instead. A revision restores the source identity, leaving
   exact control retention to the widget that replaces that control.

   Every widget arrival shares the same retained-intent travel. Thread sources
   are materialized at their exact owning message through the thread owner. A page
   source arrives at the window's head, at the group holding it, or, for a change set
   among words, at the block holding it, where either fits. A destination already readable
   on every clipped edge keeps its scroll position. DOM measurements and renderer
   nodes never enter the question record.

   Blanket actions come from `awaits.all` and invoke each source's declared decision
   method. They preserve one admitted action per widget rather than recording a second
   page-wide answer. */

import { capitalized } from "../../lib/words.js";
import { fitsRun } from "../../readings/landing-scroll.js";
import { offFlow } from "../../readings/off-flow.js";
import { elementById, followDrawn, PageWalk } from "../../readings/passages.js";
import { landingBand, shownBox } from "../../dom/geometry.js";
import { PAGE_CONTROL_RANK, registerPageControl } from "../../base/page-controls.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { TEXT_BLOCK } from "../../state/kernel-facts.js";
import { enclosingScroller, scrollersOf } from "../../readings/scroll-containers.js";
import { whereGlidesLand } from "../../dom/scrolling.js";
import { decisionFor, registry, tagsDeclaring } from "../../state/registry.js";
import { hasSource } from "../../state/questions/source.js";
import { questionEntry } from "./model.js";
import { focused } from "../../dom/focus.js";
import { drawn } from "../../dom/focus-targets.js";
import { paintLocation } from "../../readings/target-paint.js";
import { scrollBehavior } from "../../dom/motion.js";
import { QUESTION_CONTROL, ON_CARD } from "./view-elements.js";
import { questionIn } from "../current-target.js";
import { PRESENTATION } from "../../readings/presentation.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { repaint } from "../../dom/repaint.js";
import { bindQueuedWork } from "../../lib/queued-work.js";
import { cancelRender, nextRender } from "../../lib/frame-pass.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { Atom, AtomRegistry, Effect, Layer, Stream } from "/vendor/effect-ui.js";
import { renderedUnder, under, closestAcross } from "../../lib/shadow-tree.js";
import { prepareNavigationStep } from "../history.js";
import { showHeld } from "../thread/held-news.js";
import { THREAD, wholeThread } from "../thread/selectors.js";
import { threadLanding } from "../thread/placement.js";
import { questionPlace, workAtom, questionSource, readWork } from "./place.js";
import { inChrome, MESSAGE_BODY } from "../../base/ui-marks.js";
import type { Question, Task } from "../../state/semantic-application.js";
import type { Arrive } from "../../dom/arrival-plan.js";
import type { createThreadDestinations } from "../thread/destination.js";
import type { focusDestination } from "../../dom/focus.js";

// What the view is handed: a question, which it places, or a task, which it passes by.
type Item = Question | Task;

const scopeFor = (node: Element | null | undefined): Element | null => {
  if (!node) return null;
  const body = closestAcross(node, MESSAGE_BODY);
  if (body) return body;
  const thread = closestAcross(node, THREAD);
  if (thread) return wholeThread(thread);
  return closestAcross(node, ON_CARD);
};

// The node that stands for a question (`questionPlace`), followed through `get` where one
// is handed.
const questionNode = (item: Item | null, scope?: Element | null, get?: AtomRead) =>
  item ? questionPlace(item, (get ?? readAtom)(workAtom), scope, get).node : null;

// An answered question normally keeps semantic focus on its own element after an On
// panel row's arrival. A boxless answered widget cannot: its visible revision control
// is the only focus target. Remember that exact target for this arrival (`arrivalFocus`),
// and only while it still owns focus, so returning to the same control ordinarily does
// not promote it from its own local meaning to the whole question again.
let reviewedThrough: Element | null = null;
function hasReviewedFocus() {
  if (reviewedThrough?.isConnected && focused(readAtom) === reviewedThrough)
    return true;
  reviewedThrough = null;
  return false;
}
// The question the user is in: the one holding the focus, or the one a control
// hoisted into the margin decides, or the one a thread asking or about it holds the
// focus for (`questionIn`).
//
// The unanswered questions rather than the user's list, because being in a question is
// about where the user is working and not about what they owe. The two part on a widget
// whose own seat holds a thread waiting on the agent: it leaves the list while its pick
// stays unmade and its controls stay live, and reading the list would take the ring off
// that widget and move `c` from the seat the user is writing in down to whichever option
// their focus rests on — a second thread on the child rather than the next line of their
// own — and the agent's reply would put both back, though nothing the user did moved
// either. An answered question leaves both worklists but stays in the active inventory:
// the On Me's Done rows can return the user to it, and being there restores the same
// numeric action route so they can revise the recorded answer.
function currentLocationQuestion(get: AtomRead, held = focused(get)) {
  if (!held || held === document.body) return null;
  const record = questionIn(get, held);
  if (!record) return null;
  if (readWork(get).unanswered.some((item) => item.id === record.id)) return record;
  // An answered question is the current location only on an explicit review route: the
  // question element, or chrome that stands for it from outside it, as an On card, a
  // margin entry, a thread's view or a control on a widget in its reply does. A widget
  // host can be the document's retargeted focus without being the question itself;
  // treating that as an arrival would make an ordinary click on a chosen option steal the
  // option's own semantics.
  const item = questionNode(record, scopeFor(held), get);
  return held === item || (inChrome(held) && !under(held, item)) || hasReviewedFocus()
    ? record
    : null;
}
/** The node that stands for the question the user is in, or null: what the stamp marks
 *  (`stampQuestionHere`) and On Me's margin entry selects
 *  (annotations/annotation-overlay/margin-projection.js). Read through `get`, it follows
 *  focus, the questions, the elements their ids name (`questionPlace`) and what is drawn
 *  under the node, so a move that carries the focused control out of the question, as
 *  a revision's retained move can with no focus event, reads again. */
export const questionNodeHere = (get: AtomRead) => {
  const held = focused(get);
  const node = questionNode(currentLocationQuestion(get, held), scopeFor(held), get);
  if (node) followDrawn(get, node);
  return node;
};

// The question view owns navigation to a question and On Me's reading of its answers.
export function createQuestionView({
  arrive,
  openPageThread,
  focusForNavigation,
  sourceControls,
}: {
  arrive: Arrive;
  openPageThread: ReturnType<typeof createThreadDestinations>["openPageThread"];
  focusForNavigation: typeof focusDestination;
  // The controls that act for a widget where a surface shows them, as the margin shows
  // a suggestion's; a widget that draws no box is answered at these (`arrivalFocus`).
  sourceControls: (source: Element) => readonly Element[];
}) {
  const hasRecord = (items: readonly Item[], candidate: Item | null) =>
    Boolean(candidate && items.some((item) => item.id === candidate.id));
  const unansweredIds = () =>
    new Set(readWork(readAtom).unanswered.map(({ id }) => id));

  // A thread question is part of the application reading before its message's markup
  // has a live reader node. Navigation and activation are the two boundaries that need
  // that node, so materialize the existing thread projection there rather than
  // narrowing the semantic inventory to what happens to be in the DOM.
  //
  // Explicit arrivals reveal the addressed message through the canonical destination
  // policy and receive the exact drawn surface back as the lookup scope.
  //
  // A question a held turn carries has no node until its thread shows what it holds
  // (held-news.js), so materializing releases held news before opening the message.
  async function materializeQuestion(
    item: Item,
    message: string,
    intent: ReturnType<typeof retainUserIntent> | null = null,
  ): Promise<Element | null> {
    if (item.thread) showHeld(item.thread);
    const shown = await openPageThread(message, {
      part: "message",
      focus: false,
      travel: false,
      ...(intent && { intent }),
    });
    return scopeFor(shown) ?? shown;
  }
  const answeringAll = createStateAtom<ReadonlySet<string>>(new Set());
  const bulkAnswers = new Map<string, string>();
  async function answerAll(outcome: string) {
    if (answeringAll.peek().has(outcome)) return;
    answeringAll.set(new Set([...answeringAll.peek(), outcome]));
    try {
      // Resolve the current open inventory at activation. A control can survive several
      // publications and toolbar moves; it never captures an earlier question or DOM node.
      for (const item of readWork(readAtom).user) {
        if (!hasSource(item, "widget") || questionEntry(item)?.all !== outcome)
          continue;
        // Bulk answers reuse any already-drawn copy of a message widget (every copy
        // dispatches the same action) and materialize only those not built yet, so
        // "Accept all" never opens or walks threads that are already on screen.
        const source =
          item.thread === null
            ? questionSource(item)
            : (elementById(item.source.id) ??
              (item.message
                ? questionSource(item, await materializeQuestion(item, item.message))
                : null));
        // A question answered for all at once is a widget's, which names its tag.
        const decision = decisionFor(item.source.tag);
        if (!source || !decision) continue;
        const answer: unknown = Reflect.get(source, decision.verb);
        if (answer == null) continue;
        if (typeof answer !== "function")
          throw new TypeError(
            `<${item.source.tag}> has no callable ${decision.verb} decision`,
          );
        await Reflect.apply(answer, source, [outcome]);
      }
    } finally {
      const next = new Set(answeringAll.peek());
      next.delete(outcome);
      answeringAll.set(next);
    }
  }
  let mounted = false;

  // One blanket answer per outcome a widget declares one for (`awaits.all`), each
  // deciding its questions one at a time so the log records what was consented to rather than
  // one blanket yes — accepting the rest after rejecting one stays honest. The widget's
  // module exposes a method named for its deciding verb that takes the outcome; the
  // label is built from the outcome's word. Each is a row of the page's controls,
  // offered while an ask it would take is open.
  //
  // Built from the questions each reading carries rather than written out above, so the second
  // widget to declare one gets its control by declaring it, and a widget in a thread
  // message declares it under its own publication. Which outcomes exist is what the
  // questions' own declarations answer, so core names none.
  function buildBulkAnswers() {
    for (const tag of tagsDeclaring((entry) => entry.awaits?.all)) {
      const outcome = registry[tag].awaits.all;
      if (bulkAnswers.has(outcome)) continue;
      const label = capitalized(outcome);
      bulkAnswers.set(outcome, label);
      const waiting = (get: AtomRead) =>
        get(workAtom).user.filter((item) => questionEntry(item)?.all === outcome)
          .length;
      registerPageControl({
        key: `blanket:${outcome}`,
        rank: PAGE_CONTROL_RANK.blanket,
        label: (get) => `${label} all (${waiting(get)})`,
        offered: (get) => waiting(get) > 0,
        disabled: (get) => get(answeringAll.atom).has(outcome),
        group: "page",
        press: () => void answerAll(outcome),
      });
    }
  }
  // Where an arrival lands: on the question, which is what the scroll has just brought to
  // the top of the window and what the ring is about to name. Its controls are then the
  // next Tab stops, in the order they are written, because a tab stop at `tabindex: -1`
  // keeps its place in document order and everything inside a question comes after it.
  // The question's digits still answer as Tab moves into its controls; nearer widget
  // scopes still own their local mechanics.
  // The shared arrival owns focus and its temporary tab stop. The question view owns which node
  // means being here, including the visible answering control of a boxless question.
  function arrivalFocus(record: Item, review: boolean = false, scope?: Element | null) {
    const item = questionNode(record, scope);
    const source = questionSource(record, scope);
    if (!item) return null;
    // A boxless decided question can retain a zero-height layout rect after its
    // content retires. It has no visible surface to receive the return focus.
    const target =
      !source || [...item.getClientRects()].some((rect) => rect.width && rect.height)
        ? item
        : (source.querySelector(QUESTION_CONTROL) ??
          sourceControls(source)[0] ??
          source);
    reviewedThrough = review ? target : null;
    return target;
  }

  // The opening focus target for an unaddressed arrival landing inside `container`
  // (such as `<lf-deck autofocus>` or `<lf-options autofocus>`): the first drawn
  // question at or inside `container`, preferring an unanswered one, or null when
  // `container` holds no drawn question. Never returns an element outside `container`
  // (for example an enclosing named group around a deck).
  function arrivalFocusIn(container: Element) {
    const { unanswered, all, places } = readWork(readAtom, container);
    const landingFor = (record: Item): Element | null => {
      const target = arrivalFocus(record, !unansweredIds().has(record.id), container);
      if (target && drawn(target) && renderedUnder(target, container)) return target;
      const inRegion = places.get(record.id) ?? questionSource(record, container);
      return inRegion && drawn(inRegion) && renderedUnder(inRegion, container)
        ? inRegion
        : null;
    };
    for (const record of [...unanswered, ...all]) {
      const target = landingFor(record);
      if (target) return target;
    }
    return null;
  }

  // The user's current location on a question, said in terms a replaced document can still answer.
  // Focus on an unnamed control does not cross a document replacement (records/carry.js), but a
  // question is not unnamed. Its id is a declared identity that the inventory, the On
  // panel's rows, and the walk already resolve against whichever document is current,
  // so a user working a question when a revision lands is put back on the same question rather
  // than dropped to `body`.
  //
  // The id is the whole of what is captured, and the question itself is the whole of what is
  // handed back. Which control inside it they held is not something this can answer: the
  // controls are the widget's, most carry no id of their own, and the first
  // answering control is the walk's landing rule rather than a restore. Handing that back
  // would guess: a user holding the second option would be given the first, and their
  // next press would choose it. The question's own opening
  // is the one place that cannot misfire, because it holds a lent tab stop rather than
  // a decision: the widget's context routes are live there and Space decides nothing.
  //
  // Chrome is excluded because it has nothing to restore: an On Me row and a
  // margin entry for the same question are keyed by that id already, so a patch hands each of
  // them back as the same element, still holding the focus the user put on it.
  function captureCurrentLocation() {
    const held = focused(readAtom, document);
    if (!held || held === document.body || inChrome(held)) return null;
    return currentLocationQuestion(readAtom)?.id ?? null;
  }

  // Put the user back, once the arriving document has been upgraded and presented.
  // Current location is restored rather than asserted: a user the revision left where they were
  // is already there, and a question the revision took away is nowhere to stand, so
  // each of those returns and `body` keeps the focus the replacement gave it.
  function restoreCurrentLocation(item: string | null) {
    if (!item || currentLocationQuestion(readAtom)?.id === item) return;
    const record = readWork(readAtom).byId.get(item);
    const target = record && arrivalFocus(record);
    if (target) focusForNavigation(target, "return");
  }

  // Where the user arrives at a page question: the region whose start has to be in front
  // of them for the question to make sense. The group the author declares round a
  // question is that region (`prompt.target`): its name, then the context and evidence,
  // then the control. Where the question stands at the group alone, the group is also
  // its place, so its arrival is simply its start, however tall the group is. A group
  // several questions share is the region only where it fits above the source.
  //
  // A suggestion declares no group: it is an edit to a phrase, and what explains it is
  // the sentence it stands in. Landing on the change alone would put its own top edge
  // under the window's head and take that sentence with it, leaving the user at
  // ✓ Accept with nothing on screen saying what they are accepting. So the block
  // holding it is its region where that fits. Leaf reads no heading or neighbouring
  // block for a region, since the author declares the region of anything else that
  // asks: the heading over the change, or the block before it, would be a region Leaf
  // inferred, and a block before a change can be another question's.
  function arrivalRegion(
    item: Element,
    group: Element | null,
    currentLocation: Element,
  ) {
    if (group && group === currentLocation) return group;
    // A region has to draw a box at or above the question, and the vertical run down to
    // the question's foot has to fit the landing room (readings/landing-scroll.js,
    // `fitsRun`), clear of the window's head and the floating panel.
    return (
      [group, closestAcross(item, TEXT_BLOCK)].find((region): region is Element =>
        Boolean(region && fitsRun(region, item)),
      ) ?? item
    );
  }

  // The arrival the user already has. The press then moves the ring and the focus and
  // leaves the page where it stands: they can see the question and the words around it, and
  // scrolling to rebuild a view they are already looking at is motion that says nothing.
  //
  // Whether the question itself is readable is travel's question (`readable`), asked of
  // every edge through whatever clips it or stands over it — a question half cut off by a
  // board's own scroller, or reaching under the floating panel, is not in front of the
  // user for having a box inside the window. Its place, its source and the controls that act
  // for it elsewhere, as the margin's for a suggestion, are all asked, since a group can
  // stand in the window while a card in it scrolls its answer out of sight.
  // This adds the one thing that reading
  // cannot know: the arrival is the region's start, so the start has to be standing
  // clear of the window's head too, read like the question where the glides under way
  // will leave it (dom/scrolling.js, `whereGlidesLand`).
  // When a widget hands focus to a question inside itself (`within`, as a deck or
  // wizard advancing in place does), the user is already working in that container:
  // keep the page still while the question's start stands inside the visible band
  // rather than pulling a taller card's bottom above the floating panel.
  function alreadyArrived(
    region: Element,
    item: Element,
    source: Element,
    box: Element,
    readable: (node: Element) => boolean,
    within = false,
  ) {
    return (
      whereGlidesLand(scrollersOf(region), () => {
        const band = landingBand(box);
        if (!band) return false;
        const { top } = shownBox(region);
        return top >= band.top && (!within || top < band.bottom);
      }) &&
      (within ||
        (readable(item) && readable(source) && sourceControls(source).every(readable)))
    );
  }

  // Being on one question: what m and Shift+m do once their walk has decided on a question
  // (panel/on-list-walk.js), what an On Me row does, and what a Page Map entry does having
  // been told outright. One
  // function because it is one act — a second would be a second answer to "how do I put
  // the user on a question", and the two would drift the first time either the reveal or the
  // focus rule changed. It answers whether the user arrived; the caller announces where,
  // since it is the one that knows which list it walked.
  async function arriveAtRecordNow(
    next: Extract<Item, { source: { kind: "widget" } }>,
    from: Element | null = null,
  ) {
    const mayArrive = retainUserIntent({
      available: () => hasRecord(readWork(readAtom).all, next),
    });
    // Materializing a question can yield before its destination opens a narrowed thread.
    // The arrival is this walk's deferred invocation; its returned tail is separate.
    const arriveAtRecord = bindQueuedWork(arrive);
    // The place the user leaves, read before drawing the question opens its thread,
    // which renames the entry they are on (records/thread/address.js); only a successful
    // arrival commits the departure.
    const departure = prepareNavigationStep();
    // A thread source must exist before the walk can arrive at it; materializing through
    // the thread destination returns the exact drawn surface to resolve against.
    const scope = next.thread
      ? await materializeQuestion(next, next.message, mayArrive)
      : null;
    if (!mayArrive()) return false;
    // A page question starts at the window's head so its context comes before its control, and
    // what counts as its context is arrivalRegion's answer: the group holding it, or the
    // block holding a change set among words. Whether this
    // press moves the page is `alreadyArrived`'s answer, and travel's departure owns what follows
    // from it: clearing a surface that hides the question, and whether the press is a departure. It runs before the
    // focus lands, since focus sent behind a covering surface is sent back into it.
    // A thread question in the floating panel arrives centred in that region, a step
    // as every arrival at a stop the user wasn't on is (records/history.js,
    // `prepareNavigationStep`). One in a thread's
    // card, which stands fixed over the page by the thread's words where no scroll of
    // the boxes around the question moves it, lands as an arrival at the thread
    // does (records/thread/placement.js, `threadLanding`). Which box either travel moves is the
    // travel's own question (enclosingScroller) rather than a second one asked here.
    // A context other than the widget itself is the group the author declared round it.
    const inGroup = next.source.id !== next.prompt.target;
    const destination = () => {
      const {
        node: target,
        source,
        context,
      } = questionPlace(next, readAtom(workAtom), scope);
      // A widget is arrived at once its source is drawn.
      if (!target || !source) return null;
      if (inChrome(target)) {
        const landing =
          next.thread && offFlow(target) ? threadLanding(next.thread, target) : null;
        return { target, source, box: null, region: null, landing };
      }
      return {
        target,
        source,
        box: enclosingScroller(target),
        region: arrivalRegion(source, inGroup ? context : null, target),
        landing: null,
      };
    };
    const initial = destination();
    if (!initial) return false;
    const {
      box: initialBox,
      region: initialRegion,
      source: initialSource,
      landing,
    } = initial;
    const within = Boolean(from && under(initial.target, from));
    const moving = landing
      ? departure.plan(landing.where)
      : departure.plan(
          initial.target,
          initialBox
            ? {
                there: (readable) =>
                  alreadyArrived(
                    initialRegion,
                    initial.target,
                    initialSource,
                    initialBox,
                    readable,
                    within,
                  ),
              }
            : {},
        );
    const arrived = await arriveAtRecord(
      () => {
        const here = destination();
        if (!here) return null;
        const { target, source, box, region, landing } = here;
        const reveal = inGroup
          ? [questionSource(next, scope)].filter((node) => node !== null)
          : [];
        const focus = arrivalFocus(next, !unansweredIds().has(next.id), scope);
        // The thread's place is where a card's arrival lands, so a fold in the card
        // holding the question opens as one around the place would. Explicit travel
        // arrivals show visible focus (`focusVisible: true`) whether triggered by keyboard
        // (`m`) or pointer (clicking an On Me or Page Map row).
        if (landing)
          return { ...landing, reveal: [target, ...reveal], focus, focusVisible: true };
        return {
          where: target,
          reveal,
          focus,
          focusVisible: true,
          // Reveal the question's source through its own inner scrollports before
          // aligning its region, which may stand outside them, as a group round a card
          // that scrolls its answer does. A question already arrived at requests no
          // motion.
          scroll: !box
            ? [{ at: target, behavior: scrollBehavior(), block: "center" }]
            : moving
              ? [
                  {
                    at: source,
                    align: region,
                    behavior: scrollBehavior(),
                    block: "start",
                  },
                ]
              : [],
        };
      },
      { intent: mayArrive, departure },
    );
    return arrived;
  }

  // A widget's question, which its thread draws first where it stands in one; the
  // rest are their thread owner's.
  function arriveAtRecord(next: Item, from: Element | null = null) {
    if (!hasSource(next, "widget")) return Promise.resolve(false);
    const ready = arriveAtRecordNow(next, from);
    void ready.catch(() => {});
    return ready;
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    documentRuntime.registry.subscribe(workAtom, () => repaint());
    repaint();
    document.addEventListener(PRESENTATION, () => repaint());
  }

  return {
    mount,
    buildBulkAnswers,
    captureCurrentLocation,
    restoreCurrentLocation,
    arrivalFocusIn,
    arriveAtRecord,
  };
}

// The question the user is in, as the stamp follows it.
const questionHere = Atom.make(questionNodeHere);

/** The stamp on the question the user is in, and on each box it shows through
 *  (readings/target-paint.js, `paintLocation`), for as long as a live page stands. The
 *  question is what carries the id captureView writes down and the place the m/M walk
 *  measures from, while a landing keeps the ring's room at a scroller's edge round each
 *  box it lands on (element-marks.css).
 *
 *  It is painted from where the user is (`questionNodeHere`) rather than written where
 *  they were put. Rejected: the walk writing it, which then says where the walk left them
 *  rather than where they are: click away, work in the panel, come back tomorrow, and a
 *  question nobody is in goes on wearing "you are here". Every other way into a question,
 *  Tab or a click on one of its controls, leaves the ring somewhere else entirely, so the
 *  same place would be marked or not by how the user reached it. Pointer and keyboard
 *  arrivals share the reading, as they share the focused control's ring: an On Me row's
 *  press lands the focus by script after a click, and the question it brought the user
 *  to shows where they are.
 *
 *  It stamps in the frame's pass, since which boxes a question shows through is layout,
 *  as the reading moves, and again as the walk hears the page change
 *  (readings/passages.js, `PageWalk`) and as the window resizes, since a change can draw
 *  anew the parts a boxless question shows through, as an inline suggestion's, and a
 *  query can show or hide one, while the question stands. The reading follows the
 *  elements its question's ids name, in the page and in a thread card's message alike,
 *  so a widget's place drawing its `<tag>` anew as it switches views moves the stamp onto
 *  the new one (`elementByIdWith`). */
export const stampQuestionHere = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const walk = yield* PageWalk;
    let here: Element | null = null;
    let frame = 0;
    const stamp = () => {
      frame ||= nextRender(() => {
        frame = 0;
        paintLocation(here);
      });
    };
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        registry.subscribe(
          questionHere,
          (node) => {
            here = node;
            stamp();
          },
          { immediate: true },
        ),
      ),
      (stop) =>
        Effect.sync(() => {
          stop();
          cancelRender(frame);
          paintLocation(null);
        }),
    );
    yield* Stream.runForEach(walk.changes, () => Effect.sync(stamp)).pipe(
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* Effect.acquireRelease(
      Effect.sync(() => window.addEventListener("resize", stamp, { passive: true })),
      () => Effect.sync(() => window.removeEventListener("resize", stamp)),
    );
  }),
);

/** Asks for the repaint frame (dom/repaint.js) as the walk hears the page change
 *  (readings/passages.js, `PageWalk`): its painters, the entry hints among them, read
 *  the page where they paint, and a change can take away or replace an element one of
 *  them marks. A Layer of the document's, for as long as it stands: the bridge the
 *  document scheduler's retirement takes away once each painter follows what it reads
 *  (notes/effect-ui-transition.md, item 12). */
export const repaintAsPageChanges = Layer.effectDiscard(
  Effect.gen(function* () {
    const walk = yield* PageWalk;
    yield* Stream.runForEach(walk.changes, () => Effect.sync(repaint)).pipe(
      Effect.forkScoped({ startImmediately: true }),
    );
  }),
);
