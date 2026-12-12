/* Mechanical presentation and arrival for the obligations placed on the page, widgets'
   (records/obligations/place.js).

   The application publisher owns the complete obligation inventory, typed answers,
   completion and attention. This view selects widget sources and resolves their
   current nodes for focus, geometry, contextual commands and blanket actions. Questions
   answered in words navigate through their thread owner instead.

   An obligation keeps its source identity. Its prompt.target names where the user arrives:
   the group the author declares round it (records/obligations/place.js), otherwise the widget
   itself. The source owns the answer and the explicit context bindings. The group
   changes neither the obligation nor its answer.

   Focus, through records/current-target.js, determines which obligation wears the location
   ring. The m/M work walk visits the user's current queue; an answered obligation can
   still receive an explicit review arrival and the same contextual editing routes.
   The selected destination has a lent tab stop at its opening, preserving document
   order so its controls are the next Tab stops. A boxless destination lands on its
   visible source control instead. A revision restores the source identity, leaving
   exact control retention to the widget that replaces that control.

   Every widget arrival shares the same retained-intent travel. Thread sources
   are materialized at their exact owning message through the thread owner. A page
   source arrives at the window's head, at the group holding it, or, for a change set
   among words, at the block holding it, where either fits. A destination already readable
   on every clipped edge keeps its scroll position. DOM measurements and renderer
   nodes never enter the obligation record.

   Blanket actions come from `awaits.all` and invoke each source's declared decision
   method. They preserve one admitted action per widget rather than recording a second
   page-wide answer. */

import { capitalized } from "../../lib/words.js";
import { landingRoom } from "../../readings/landing-scroll.js";
import { offFlow } from "../../readings/off-flow.js";
import { elementById } from "../../readings/passages.js";
import { landingBand, shownBox } from "../../dom/geometry.js";
import { PAGE_CONTROL_RANK, registerPageControl } from "../../base/page-controls.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { commandRun, decisionControls } from "../../dom/keyboard/bindings.js";
import { askKey } from "../../dom/keyboard/outside-keys.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { TEXT_BLOCK } from "../../state/kernel-facts.js";
import { enclosingScroller, scrollersOf } from "../../readings/scroll-containers.js";
import { whereGlidesLand } from "../../dom/scrolling.js";
import { decisionFor, registry, tagsDeclaring } from "../../state/registry.js";
import { hasObligationSource } from "../../state/obligations/source.js";
import { obligationEntry } from "./model.js";
import { focused } from "../../dom/focus.js";
import { drawn } from "../../dom/focus-targets.js";
import {
  commandDeclarationsWithin,
  commandsWithin,
  contextScopes,
} from "../../dom/keyboard/scopes.js";
import { paintLocation } from "../../readings/target-paint.js";
import { scrollBehavior } from "../../dom/motion.js";
import { OBLIGATION_CONTROL, ON_CARD, questionScope } from "./view-elements.js";
import { ownedObligationControl } from "./answer.js";
import { obligationIn } from "../current-target.js";
import { PRESENTATION } from "../../readings/presentation.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { repaint } from "../../dom/repaint.js";
import { bindQueuedWork } from "../../lib/queued-work.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { documentChangesAtom } from "../../state/semantic-state.js";
import { renderedUnder, under, upFrom, closestAcross } from "../../lib/shadow-tree.js";
import { prepareNavigationStep } from "../history.js";
import { showHeld } from "../thread/held-news.js";
import { THREAD, wholeThread } from "../thread/selectors.js";
import { threadLanding } from "../thread/placement.js";
import {
  obligationPlace,
  obligationsAtom,
  obligationSource,
  readObligations,
} from "./place.js";
import { inChrome, MESSAGE_BODY } from "../../base/ui-marks.js";
import type { ObligationRecord } from "../../state/semantic-application.js";
import type { Arrive } from "../../dom/arrival-plan.js";
import type { createThreadDestinations } from "../thread/destination.js";
import type { focusDestination } from "../../dom/focus.js";

type Obligation = ObligationRecord;

const scopeFor = (node: Element | null | undefined): Element | null => {
  if (!node) return null;
  const body = closestAcross(node, MESSAGE_BODY);
  if (body) return body;
  const thread = closestAcross(node, THREAD);
  if (thread) return wholeThread(thread);
  return closestAcross(node, ON_CARD);
};

// The obligation view owns contextual action routes and navigation; the keyboard presenter owns their hints.
export function createObligationView({
  arrive,
  openPageThread,
  primaryPresentation = () => null,
  focusForNavigation,
  presentedControl,
}: {
  arrive: Arrive;
  openPageThread: ReturnType<typeof createThreadDestinations>["openPageThread"];
  primaryPresentation?: () => { owner: Element } | null;
  focusForNavigation: typeof focusDestination;
  presentedControl: (control: Element) => Element;
}) {
  const obligationNode = (item: Obligation | null, scope?: Element | null) =>
    item ? obligationPlace(item, readAtom(obligationsAtom), scope).node : null;
  const hasObligation = (items: readonly Obligation[], candidate: Obligation | null) =>
    Boolean(candidate && items.some((item) => item.id === candidate.id));
  const unansweredIds = () =>
    new Set(readObligations(readAtom).unanswered.map(({ id }) => id));

  // A thread obligation is part of the application reading before its message's markup
  // has a live reader node. Navigation and activation are the two boundaries that need
  // that node, so materialize the existing thread projection there rather than
  // narrowing the semantic inventory to what happens to be in the DOM.
  //
  // Explicit arrivals reveal the addressed message through the canonical destination
  // policy and receive the exact drawn surface back as the lookup scope.
  //
  // An obligation a held turn carries has no node until its thread shows what it holds
  // (held-news.js), so materializing releases held news before opening the message.
  async function materializeObligation(
    item: Obligation,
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
    repaint();
    try {
      // Resolve the current open inventory at activation. A control can survive several
      // publications and toolbar moves; it never captures an earlier obligation or DOM node.
      for (const item of readObligations(readAtom).user) {
        if (
          !hasObligationSource(item, "widget") ||
          obligationEntry(item)?.all !== outcome
        )
          continue;
        // Bulk answers reuse any already-drawn copy of a message widget (every copy
        // dispatches the same action) and materialize only those not built yet, so
        // "Accept all" never opens or walks threads that are already on screen.
        const source =
          item.thread === null
            ? obligationSource(item)
            : (elementById(item.source.id) ??
              (item.message
                ? obligationSource(
                    item,
                    await materializeObligation(item, item.message),
                  )
                : null));
        // An obligation answered for all at once is a widget's, which names its tag.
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
      repaint();
    }
  }
  let mounted = false;

  // One blanket answer per outcome a widget declares one for (`awaits.all`), each
  // deciding its obligations one at a time so the log records what was consented to rather than
  // one blanket yes — accepting the rest after rejecting one stays honest. The widget's
  // module exposes a method named for its deciding verb that takes the outcome; the
  // label is built from the outcome's word. Each is a row of the page's controls,
  // offered while an ask it would take is open.
  //
  // Built from the obligations each reading carries rather than written out above, so the second
  // widget to declare one gets its control by declaring it, and a widget in a thread
  // message declares it under its own publication. Which outcomes exist is what the
  // obligations' own declarations answer, so core names none.
  function buildBulkAnswers() {
    for (const tag of tagsDeclaring((entry) => entry.awaits?.all)) {
      const outcome = registry[tag].awaits.all;
      if (bulkAnswers.has(outcome)) continue;
      const label = capitalized(outcome);
      bulkAnswers.set(outcome, label);
      const waiting = (get: AtomRead) =>
        get(obligationsAtom).user.filter(
          (item) => obligationEntry(item)?.all === outcome,
        ).length;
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
  // An answered obligation normally keeps semantic focus on its own element after an On
  // panel row's arrival. A boxless answered widget cannot: its visible revision control
  // is the only focus target. Remember that exact target for this arrival, and only while
  // it still owns focus, so returning to the same control ordinarily does not promote it
  // from its own local meaning to the whole obligation again.
  let reviewedThrough: Element | null = null;
  function hasReviewedFocus() {
    if (reviewedThrough?.isConnected && focused(readAtom) === reviewedThrough)
      return true;
    reviewedThrough = null;
    return false;
  }
  // The obligation the user is in: the one holding the focus, or the one a control
  // hoisted into the margin decides, or the one a thread asking or about it holds the
  // focus for (`obligationIn`).
  //
  // The unanswered obligations rather than the user's list, because being in an obligation is
  // about where the user is working and not about what they owe. The two part on a widget
  // whose own seat holds a thread waiting on the agent: it leaves the list while its pick
  // stays unmade and its controls stay live, and reading the list would take the ring off
  // that widget and move `c` from the seat the user is writing in down to whichever option
  // their focus rests on — a second thread on the child rather than the next line of their
  // own — and the agent's reply would put both back, though nothing the user did moved
  // either. An
  // answered obligation leaves both worklists but stays in the active inventory: the
  // On Me's Done rows can return the user to it, and being there restores
  // the same numeric action route so they can revise the recorded answer.
  function currentLocationObligation(get: AtomRead, held = focused(get)) {
    if (!held || held === document.body) return null;
    const record = obligationIn(get, held);
    if (!record) return null;
    if (readObligations(get).unanswered.some((item) => item.id === record.id))
      return record;
    // An answered obligation is the current location only on an explicit review route: the obligation element,
    // or chrome that stands for it from outside it, as an On card, a margin entry, a thread's view
    // or a control on a widget in its reply does. A widget host can be the document's retargeted focus without being the
    // obligation itself; treating that as an arrival would make an ordinary click on a chosen
    // option steal the option's own semantics.
    const answered = record;
    const item = obligationNode(answered, scopeFor(held));
    return held === item || (inChrome(held) && !under(held, item)) || hasReviewedFocus()
      ? answered
      : null;
  }
  const currentLocationIn = (get: AtomRead) => {
    const held = focused(get);
    return obligationNode(currentLocationObligation(get, held), scopeFor(held));
  };

  // Owners still declaring through the old register own context aliases, as a suggestion's
  // margin entries do; a widget's question reports its own (`answersOf`). The obligation view selects declarations through the same current location
  // relation that maps a margin entry or thread back to its source; the generic
  // compiler retains original command identity and availability.
  const actionsFor = (owner: Element) =>
    decisionControls(
      readAtom,
      commandsWithin(readAtom, owner),
      `Obligation ${owner.id}`,
    ).filter(
      ({ source: commandSource, control }) =>
        ownedObligationControl(owner, commandSource) &&
        control.getAttribute("aria-busy") !== "true",
    );
  const actionsOf = (item: Obligation | null, scope?: Element | null) => {
    const owner = obligationSource(item, scope);
    return owner ? actionsFor(owner) : [];
  };
  // The answers an obligation's question offers, for a surface that answers it away from
  // where it stands, as the floating panel's On view does: each answer the asking widget
  // reports in the question's scope (view-elements.js, `questionScope`), with its words,
  // whether the page advises it, whether the user has given it, whether it commits the
  // answer, and its press, which goes to the widget by the answer's address, as a pick
  // from `?` does, so the answer is the widget's, recorded as a press there would be.
  // Null while no drawn widget reports the question, as in a thread turn not yet drawn;
  // the caller then offers the arrival instead.
  function answersOf(get: AtomRead, item: Obligation) {
    const asked = questionScope(item.id);
    const reported = keyReading(get)?.input.scopes.find(({ scope }) => scope === asked);
    if (!reported) return null;
    return reported.rows
      .filter(({ does }) => does === "runs" || does === "pending")
      .map((row) => {
        const to = {
          scope: reported.scope,
          ...(reported.of !== undefined && { of: reported.of }),
          command: row.command,
        };
        return Object.freeze({
          key: `${row.commits ? "commit" : "answer"}:${row.command}`,
          id: row.command,
          label: row.title,
          description: row.description ?? "",
          recommended: Boolean(row.recommended),
          commits: Boolean(row.commits),
          chosen: Boolean(row.chosen),
          press: () => askKey(to),
        });
      });
  }
  // The answers an owner still declaring through the old register offers, as a
  // suggestion's margin entries do: each Decision control's own words and press. It goes
  // with the old register, once every owner reports its question (`answersOf`).
  function choicesOf(get: AtomRead, item: Obligation, scope?: Element | null) {
    const answers = answersOf(get, item);
    if (answers) return answers;
    get(documentChangesAtom);
    const owner =
      obligationSource(item, scope) ??
      (item.thread !== null
        ? obligationSource(item, primaryPresentation()?.owner ?? null)
        : null);
    if (!owner) return null;
    const seen = new Map<string, number>();
    return actionsFor(owner).map(
      ({ id, label, description, recommended, commits, control, command }) => {
        const base = `${commits ? "commit" : "answer"}:${id}`;
        const ordinal = seen.get(base) ?? 0;
        seen.set(base, ordinal + 1);
        return Object.freeze({
          key: ordinal === 0 ? base : `${base}#${ordinal}`,
          id,
          label,
          description,
          recommended,
          commits,
          chosen:
            control.getAttribute("aria-pressed") === "true" ||
            control.getAttribute("aria-checked") === "true" ||
            (control.localName === "input" && control.checked),
          press: () =>
            commandRun(
              command.row,
              command.binding,
              presentedControl(control),
              command.route,
            )?.(),
        });
      },
    );
  }
  // The commands that answer where `origin` stands: the obligation the user there is in
  // (`obligationIn`), which is a widget's, since only a widget's obligation has a place.
  function obligationContext(get: AtomRead, origin: Element | null) {
    if (!origin) return null;
    const record = obligationIn(get, origin);
    let root = null;
    // Keep the projection outside any nearer widget scope, but inside the
    // keyboard boundary of a thread. Native input claims precede context scopes.
    let node: Element | null = origin;
    for (; record && node; node = upFrom(node)) {
      if (obligationIn(get, node)?.id !== record.id) break;
      root = node;
      if (node.hasAttribute("data-lf-thread-surface")) break;
    }
    if (!root) return null;
    const scope = scopeFor(origin);
    return {
      root,
      declarations: () => {
        const owner = obligationSource(record, scope);
        return owner
          ? commandDeclarationsWithin(owner).filter(({ source: commandSource }) =>
              ownedObligationControl(owner, commandSource),
            )
          : [];
      },
    };
  }
  // The ring that says so, painted from the focus rather than written where the user was
  // put. Rejected: the walk writing it, which then says where the walk left them rather
  // than where they are: click away, work in the panel, come back tomorrow, and an obligation
  // nobody is in goes on wearing "you are here". Every other way into an obligation —
  // Tab, a click on one of its controls — leaves the ring somewhere else entirely, so the
  // same place is marked or not by how the user reached it.
  //
  // Pointer and keyboard arrivals share this location reading, as they share the
  // focused control's ring. An On Me row's press lands the focus by script
  // after a click, and the obligation it brought the user to must show where they are.
  //
  // The obligation and every box it shows through wear its stamp and its ring
  // (readings/target-paint.js, `paintLocation`): the obligation is what carries the id
  // captureView writes down and the place the queue walk measures from, while a landing
  // keeps the ring's room at a scroller's edge round each box it lands on (chrome.css).
  function markHere() {
    const held = focused(readAtom);
    paintLocation(
      obligationNode(currentLocationObligation(readAtom, held), scopeFor(held)),
    );
  }
  // Where an arrival lands: on the obligation, which is what the scroll has just brought to
  // the top of the window and what the ring is about to name. Its controls are then the
  // next Tab stops, in the order they are written, because a tab stop at `tabindex: -1`
  // keeps its place in document order and everything inside an obligation comes after it.
  // The obligation's exact action routes remain active as Tab moves into its controls;
  // nearer widget scopes still own their local mechanics.
  // The shared arrival owns focus and its temporary tab stop. The obligation view owns which node
  // means being here, including the visible answering control of a boxless obligation.
  function arrivalFocus(
    record: Obligation,
    review: boolean = false,
    scope?: Element | null,
  ) {
    const item = obligationNode(record, scope);
    const source = obligationSource(record, scope);
    if (!item) return null;
    // A boxless decided obligation can retain a zero-height layout rect after its
    // content retires. It has no visible surface to receive the return focus.
    const target =
      !source || [...item.getClientRects()].some((rect) => rect.width && rect.height)
        ? item
        : (source.querySelector(OBLIGATION_CONTROL) ??
          actionsOf(record, scope).map(({ control }) => presentedControl(control))[0] ??
          source);
    reviewedThrough = review ? target : null;
    return target;
  }

  // The opening focus target for an unaddressed arrival landing inside `container`
  // (such as `<lf-deck autofocus>` or `<lf-options autofocus>`): the first drawn
  // obligation at or inside `container`, preferring an unanswered one, or null when
  // `container` holds no drawn obligation. Never returns an element outside `container`
  // (for example an enclosing named group around a deck).
  function arrivalFocusIn(container: Element) {
    const { unanswered, all, places } = readObligations(readAtom, container);
    const landingFor = (record: Obligation): Element | null => {
      const target = arrivalFocus(record, !unansweredIds().has(record.id), container);
      if (target && drawn(target) && renderedUnder(target, container)) return target;
      const inRegion = places.get(record.id) ?? obligationSource(record, container);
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

  // The user's current location on an obligation, said in terms a replaced document can still answer.
  // Focus on an unnamed control does not cross a document replacement (records/carry.js), but an
  // obligation is not unnamed. Its id is a declared identity that the inventory, the On
  // panel's rows, and the walk already resolve against whichever document is current,
  // so a user working an obligation when a revision lands is put back on the same obligation rather
  // than dropped to `body`.
  //
  // The id is the whole of what is captured, and the obligation itself is the whole of what is
  // handed back. Which control inside it they held is not something this can answer: the
  // controls are the widget's, most carry no id of their own, and the first
  // answering control is the walk's landing rule rather than a restore. Handing that back
  // would guess: a user holding the second option would be given the first, and their
  // next press would choose it. The obligation's own opening
  // is the one place that cannot misfire, because it holds a lent tab stop rather than
  // a decision: the widget's context routes are live there and Space decides nothing.
  //
  // Chrome is excluded because it has nothing to restore: an On Me row and a
  // margin entry for the same obligation are keyed by that id already, so a patch hands each of
  // them back as the same element, still holding the focus the user put on it.
  function captureCurrentLocation() {
    const held = focused(readAtom, document);
    if (!held || held === document.body || inChrome(held)) return null;
    return currentLocationObligation(readAtom)?.id ?? null;
  }

  // Put the user back, once the arriving document has been upgraded and presented.
  // Current location is restored rather than asserted: a user the revision left where they were
  // is already there, and an obligation the revision took away is nowhere to stand, so
  // each of those returns and `body` keeps the focus the replacement gave it.
  function restoreCurrentLocation(item: string | null) {
    if (!item || currentLocationObligation(readAtom)?.id === item) return;
    const record = readObligations(readAtom).byId.get(item);
    const target = record && arrivalFocus(record);
    if (target) focusForNavigation(target, "return");
  }

  // Where the user arrives at a page obligation: the region whose start has to be in front
  // of them for the obligation to make sense. The group the author declares round a
  // question is that region (`prompt.target`): its name, then the context and evidence,
  // then the control. Where the obligation stands at the group alone, the group is also
  // its place, so its arrival is simply its start, however tall the group is. A group
  // several obligations share is the region only where it fits above the source.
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
    // A region has to be somewhere the user can be taken, beginning at or above the
    // obligation: an element generating no box measures (0,0) at the document's origin,
    // which is not a degenerate answer but a wrong one naming the top of the page
    // (dom/geometry.js says so at shownBox). The screen the user can use is the room a
    // landing at the region's start leaves for the run down to the obligation's foot
    // (readings/landing-scroll.js, `landingRoom`): clear of the window's head over its top and the
    // floating panel's room over its bottom, so an obligation's foot that fits is one the
    // user can read rather than one under the panel.
    const fits = (region: Element | null | undefined) => {
      if (!region) return false;
      const start = shownBox(region);
      const target = shownBox(item);
      return (
        start.height > 0 &&
        start.top <= target.top &&
        target.bottom - start.top <= landingRoom(region, item).height
      );
    };
    return [group, closestAcross(item, TEXT_BLOCK)].find(fits) ?? item;
  }

  // The arrival the user already has. The press then moves the ring and the focus and
  // leaves the page where it stands: they can see the obligation and the words around it, and
  // scrolling to rebuild a view they are already looking at is motion that says nothing.
  //
  // Whether the obligation itself is readable is travel's question (`readable`), asked of
  // every edge through whatever clips it or stands over it — an obligation half cut off by a
  // board's own scroller, or reaching under the floating panel, is not in front of the
  // user for having a box inside the window. Its place and its source are both asked, since
  // a group can stand in the window while a card in it scrolls its answer out of sight.
  // This adds the one thing that reading
  // cannot know: the arrival is the region's start, so the start has to be standing
  // clear of the window's head too, read like the obligation where the glides under way
  // will leave it (dom/scrolling.js, `whereGlidesLand`).
  // When a widget hands focus to an obligation inside itself (`within`, as a deck or
  // wizard advancing in place does), the user is already working in that container:
  // keep the page still while the obligation's start stands inside the visible band
  // rather than pulling a taller card's bottom above the floating panel.
  function alreadyArrived(
    record: Obligation,
    region: Element,
    item: Element,
    source: Element,
    box: Element,
    readable: (node: Element) => boolean,
    within = false,
    scope?: Element | null,
  ) {
    return (
      whereGlidesLand(scrollersOf(region), () => {
        const band = landingBand(box);
        if (!band) return false;
        const { top } = shownBox(region);
        return top >= band.top && (!within || top < band.bottom);
      }) &&
      (within ||
        (readable(item) &&
          readable(source) &&
          actionsOf(record, scope).every(({ control }) =>
            readable(presentedControl(control)),
          )))
    );
  }

  // Being on one obligation: what m and Shift+m do once the queue walk has decided on an obligation
  // (panel/queue-walk.js), what an On Me row does, and what a Page Map entry does having
  // been told outright. One
  // function because it is one act — a second would be a second answer to "how do I put
  // the user on an obligation", and the two would drift the first time either the reveal or the
  // focus rule changed. It answers whether the user arrived; the caller announces where,
  // since it is the one that knows which list it walked.
  async function arriveAtRecordNow(
    next: Extract<Obligation, { source: { kind: "widget" } }>,
    from: Element | null = null,
  ) {
    const mayArrive = retainUserIntent({
      available: () => hasObligation(readObligations(readAtom).all, next),
    });
    // Materializing an obligation can yield before its destination opens a narrowed thread.
    // The arrival is this walk's deferred invocation; its returned tail is separate.
    const arriveAtRecord = bindQueuedWork(arrive);
    // The place the user leaves, read before drawing the obligation opens its thread,
    // which renames the entry they are on (records/thread/address.js); only a successful
    // arrival commits the departure.
    const departure = prepareNavigationStep();
    // A thread source must exist before the walk can arrive at it; materializing through
    // the thread destination returns the exact drawn surface to resolve against.
    const scope = next.thread
      ? await materializeObligation(next, next.message, mayArrive)
      : null;
    if (!mayArrive()) return false;
    // A page obligation starts at the window's head so its context comes before its control, and
    // what counts as its context is arrivalRegion's answer: the group holding it, or the
    // block holding a change set among words. Whether this
    // press moves the page is `alreadyArrived`'s answer, and travel's departure owns what follows
    // from it: clearing a surface that hides the obligation, and whether the press is a departure. It runs before the
    // focus lands, since focus sent behind a covering surface is sent back into it.
    // A thread obligation in the floating panel arrives centred in that region, a step
    // as every arrival at a stop the user wasn't on is (records/history.js,
    // `prepareNavigationStep`). One in a thread's
    // card, which stands fixed over the page by the thread's words where no scroll of
    // the boxes around the obligation moves it, lands as an arrival at the thread
    // does (records/thread/placement.js, `threadLanding`). Which box either travel moves is the
    // travel's own question (enclosingScroller) rather than a second one asked here.
    // A context other than the widget itself is the group the author declared round it.
    const inGroup = next.source.id !== next.prompt.target;
    const destination = () => {
      const {
        node: target,
        source,
        context,
      } = obligationPlace(next, readAtom(obligationsAtom), scope);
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
                    next,
                    initialRegion,
                    initial.target,
                    initialSource,
                    initialBox,
                    readable,
                    within,
                    scope,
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
          ? [obligationSource(next, scope)].filter((node) => node !== null)
          : [];
        const focus = arrivalFocus(next, !unansweredIds().has(next.id), scope);
        // The thread's place is where a card's arrival lands, so a fold in the card
        // holding the obligation opens as one around the place would.
        if (landing) return { ...landing, reveal: [target, ...reveal], focus };
        return {
          where: target,
          reveal,
          focus,
          // Reveal the obligation's source through its own inner scrollports before
          // aligning its region, which may stand outside them, as a group round a card
          // that scrolls its answer does. An obligation already arrived at requests no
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

  // A widget's obligation, which its thread draws first where it stands in one; the
  // rest are their thread owner's.
  function arriveAtRecord(next: Obligation, from: Element | null = null) {
    if (!hasObligationSource(next, "widget")) return Promise.resolve(false);
    const ready = arriveAtRecordNow(next, from);
    void ready.catch(() => {});
    return ready;
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    contextScopes(obligationContext);
    documentRuntime.registry.subscribe(obligationsAtom, () => repaint());
    documentRuntime.registry.subscribe(documentChangesAtom, () => repaint());
    repaint();
    document.addEventListener(PRESENTATION, () => repaint());
  }

  return {
    mount,
    buildBulkAnswers,
    currentLocationIn,
    captureCurrentLocation,
    restoreCurrentLocation,
    markHere,
    arrivalFocusIn,
    arriveAtRecord,
    choicesOf,
  };
}
