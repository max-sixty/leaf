/* Travel to a place on the page: open what hides it, scroll to it, focus it, and
 * record the departure in history.
 *
 * A place is what an anchor names (readings/anchor-resolution.js): an element with an id, a
 * passage inside one, or a part of a widget, such as a projected datum or a visual
 * part. A thread travels to its anchor's place, a fragment link to its element or to
 * the part a widget's key names, a question to its own arrival region, and a
 * module's `Navigate` to the part its reference names (`navigateToDatum`). Every route shares three
 * steps: `revealAddressed` draws the part (`revealAnchor` each part an anchor names),
 * `reveal` opens what holds it and what takes focus, and `clearFor` puts away a surface that would stand
 * over it where it lands (panel/panel.js). Each
 * route says where it lands, what takes focus and how to scroll; `arrive` then does
 * the reveal, clearing, painting, focus and scrolling, and no route does them itself.
 * Wait for the revealed view to draw before measuring the landing. A box
 * the browser skips off screen (`content-visibility: auto`) is drawn for the
 * landing (`drawForLanding`), so its estimated size cannot throw off the jump.
 *
 * Travel is the one navigation owner. It runs every route to a thread above the thread
 * opening (thread-routes.js; records/thread/destination.js), and the moves that keep
 * the user in a thread as the readers drawing it change, and the surfaces over the
 * page supply what they do as an arrival lands (`supplyClearance`, `supplyFocus`). One
 * navigation stands at a time (`navigations`): it keeps the user's original intent while
 * data loads, the target opens and the page paints; a newer navigation interrupts its
 * route where it waits, and newer input or a newer navigation ends its landing, but not
 * the loading. Each navigation step
 * records where the user is before it moves anything. Every arrival that succeeds and
 * moves the page or lands the user on a stop they weren't on adds that departure to
 * history (records/history.js, `prepareNavigationStep`), so Back returns the user to the item they were on,
 * one step at a time, as Back does after a followed link, which the browser adds as an
 * entry though its target already shows. Leaf once let a run of steps share one entry while
 * the last landing still showed, so one Back undid a whole `t` or `q` walk. That skipped
 * the item a step left: after `t` then `q`, Back passed over the thread, and once the
 * user answered a question, which takes it out of Questions, neither Back nor Shift+q
 * returned to it. Limiting the sharing to one walk still missed the second case, so no
 * steps share an entry. Rejected: a step only where the arrival moves the page, under
 * which the first `t` to a thread on screen added none, so Back from its card left the
 * page, and a walk among stops the window shows left no way back along it. A fragment
 * link's navigation step (`followFragment`) uses the history entry the browser added for the link as
 * its departure, and Back or Forward to a place the page has since hidden
 * (`returnToFragment`) is a navigation step that adds no entry.
 */

import {
  type AtomRegistry,
  Cause,
  Command,
  Context,
  Effect,
  Exit,
  FiberHandle,
  Layer,
  Option,
  Scheduler,
  Scope,
} from "/vendor/effect-ui.js";
import { syncScheduler } from "../base/effect-runtime.js";
import type { EditorDestination } from "../records/draft-editors.js";
import { selectEnds } from "../dom/native-selection.js";
import { focusElement } from "../dom/focus-targets.js";
import {
  drawnWidget,
  referencedElement,
  widgetAround,
  referencedWidget,
  requireReference,
} from "../readings/references.js";
import { PAGE_OUTPUT_SCOPE } from "../state/page-source.js";
import type { WidgetIdentity } from "../state/widget-output.js";
import { fragmentUrl } from "../base/anchor-coordinate.js";
import {
  addressedElement,
  addressedFocus,
  fragmentAddress,
  fragmentTarget,
  resolveAnchor,
  revealAddressed,
  revealAnchor,
  elementOf,
  awaitsDrawing,
} from "../readings/anchor-resolution.js";
import { placeHolder, showsContents } from "../dom/geometry.js";
import { leadingTitle } from "../readings/addressable-names.js";
import { backgroundFlash } from "../dom/motion.js";
import { builtIn, isElement, renderedParent } from "../lib/shadow-tree.js";
import { nextFrame } from "../lib/frame-pass.js";
import { stopReadingScrolls } from "../readings/reading-regions.js";
import { stepping } from "../records/walks.js";
import { prepareNavigationStep } from "../records/history.js";
import {
  alreadyShown,
  fitsRun,
  landedBox,
  landTarget,
  targetShown,
} from "../readings/landing-scroll.js";
import { enclosingScroller } from "../readings/scroll-containers.js";
import { browserRevealed, openedThisInput, reveal } from "../dom/widget-elements.js";
import { askWidget } from "../readings/widget-reveals.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { placeAgain } from "../records/thread/anchor-placement.js";
import { restrictUserIntent, retainUserIntent } from "../dom/user-intent.js";
import { GO_TO_OPEN } from "../dom/keyboard/key-reading.js";
import { pageCommand } from "../dom/keyboard/key-scopes.js";
import { returnThread, returnThreadNow } from "../records/thread/destination.js";
import {
  targetElement,
  targetPlace,
  targetSegments,
} from "../readings/resolved-target.js";
import { passageStart, rangeOf } from "../readings/passage-geometry.js";
import {
  Notifications,
  type NotificationsService,
} from "../transport/notifications.js";
import {
  landingNode,
  type LandingTarget,
  type ScrollPlacement,
  type Arrival,
  type Arrive,
  type ArrivalOptions,
} from "../dom/arrival-plan.js";
import type { UserIntent } from "../dom/user-intent.js";
import type { Caret } from "../base/held-place.js";
import {
  placedThread,
  threadDestination,
  threadLanding,
} from "../records/thread/placement.js";
import { focusDestination } from "../dom/focus.js";
import { PageModes } from "../dom/page-modes.js";
import {
  drawnNow,
  leaveCard,
  release as releaseThread,
  reportTravel,
} from "../records/thread/destination.js";
import type { createThreadDestinations } from "../records/thread/destination.js";
import {
  createThreadRoutes,
  type Navigation,
  type TravelSteps,
} from "./thread-routes.js";
import { createStateAtom, readAtom } from "../base/state-atom.js";
import type { CapturedAnchor } from "../readings/anchor-resolution.js";
import type { Anchor } from "../../types/domain.js";
import type { Segment } from "../readings/passages.js";
import { inlineStyle } from "../lib/keeps.js";

// An earlier visible element in the same tree pointing at `target` through
// `aria-details` (a source line above its docked note, or prose above a footnote).
// Also inspects `ariaDetailsElements`, because `details-shelf.ts` reflects the
// relation there when shelving runtime notes beside an authored `aria-details`,
// leaving the content attribute empty.
function detailSubject(target: Element): Element | null {
  const id = builtIn(target, "id");
  if (!id) return null;
  const root = target.getRootNode();
  if (!(root instanceof Document || root instanceof ShadowRoot)) return null;
  const selector = `[aria-details~="${CSS.escape(id)}"], [aria-details=""]`;
  return (
    [...root.querySelectorAll(selector)].find(
      (el) =>
        (el.getAttribute("aria-details") !== "" ||
          el.ariaDetailsElements?.includes(target)) &&
        el.checkVisibility() &&
        Boolean(el.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING),
    ) ?? null
  );
}

// Align on an `aria-details` subject in the same reading region when the vertical run
// from its start through the fragment destination fits the landing room (`fitsRun`),
// so horizontal-only overflow on the subject (such as a sideways-scrolling source line)
// never drops the subject off screen.
function fragmentAlignment(target: LandingTarget): Element | undefined {
  const where = landingNode(target);
  if (!(where instanceof Element)) return undefined;
  const subject = detailSubject(where);
  return subject &&
    enclosingScroller(subject) === enclosingScroller(where) &&
    fitsRun(subject, where)
    ? subject
    : undefined;
}

// Landing the element a fragment names: its start at its scroller's landing edge,
// cleared of sticky headers, or at the start of an earlier visible `aria-details`
// subject in the same reading region when the run through the fragment fits the band
// (such as a source line above its docked note). Travel applies it where the browser's
// own landing does not reach the element or would clip its subject: at an arrival the
// page reshapes after parse (version-continuity.js, `installArrival`), at a followed
// link (`followFragment`), and at a traversal whose target was hidden (`returnToFragment`).
export function scrollToFragment(element: LandingTarget) {
  const alignment = fragmentAlignment(element);
  landTarget(element, {
    block: "start",
    ...(alignment && { alignment }),
  });
}

// Whether the page shows the place a fragment names (readings/anchor-resolution.js,
// `fragmentAddress`). A widget's key names no shown place until the widget draws its
// part and shows it: a file view keeps an unselected file's node hidden until found,
// so a node existing is not the widget having drawn it. A traversal and a load ask the
// widget for the part only where this is false.
export const fragmentShown = (address: ReturnType<typeof fragmentAddress>) =>
  Boolean(address?.place && showsContents(address.place));

// The box `at` stands in that the browser skips while it is out of view, or null,
// read from the box's style rather than from whether it is skipped now: the boxes
// between it and the view can be skipped while its own is drawn, as naming the
// destination's anchor for its thread's card draws it. A box an earlier landing still
// holds drawn (`drawForLanding`) counts though its style now reads `visible`.
const drawnForLanding = new Map<Element, string>();
const skippableBox = (at: Element | Range) => {
  for (let box = placeHolder(at); box; box = renderedParent(box))
    if (drawnForLanding.has(box) || getComputedStyle(box).contentVisibility === "auto")
      return box;
  return null;
};

// A skipped box takes its estimated size, so geometry read inside it, which the
// browser lays out to answer, can disagree with the stretch drawn where the jump
// lands; Firefox also keeps the box skipped until it meets the view at an update. On
// text that breaks other than as its estimate assumes, such as base64 in Firefox,
// that drew lines 26 past the destination. Drawn for the jump, the box lands where
// it is read; two frames later the browser has found it in view, and it is released.
function drawForLanding(box: Element) {
  if (!(box instanceof HTMLElement) || drawnForLanding.has(box)) return;
  drawnForLanding.set(box, inlineStyle(box).getPropertyValue("content-visibility"));
  inlineStyle(box).setProperty("content-visibility", "visible");
  nextFrame(() =>
    nextFrame(() => {
      const before = drawnForLanding.get(box);
      drawnForLanding.delete(box);
      if (before) inlineStyle(box).setProperty("content-visibility", before);
      else inlineStyle(box).removeProperty("content-visibility");
    }),
  );
}

function placeScroll(
  { at, align, block = "center", when }: ScrollPlacement,
  walk = false,
) {
  if (when && !when()) return;
  if (block === "fragment") scrollToFragment(at);
  else {
    const skippable = skippableBox(landingNode(at));
    if (skippable) drawForLanding(skippable);
    landTarget(at, {
      ...(align && { alignment: align }),
      // Estimated rows can change height as a glide draws them. Land while
      // drawForLanding still holds the destination at its measured size.
      walk: walk && !skippable,
      block,
    });
  }
}

// Synchronous when the target is already revealed; once what the reveal opened has
// drawn where it opened something that draws after it (dom/widget-elements.js, `reveal`),
// as an `<lf-tabs>` draws the panel it shows.
export function scrollToElement(
  element: Element | null,
  block: ScrollLogicalPosition = "center",
) {
  if (!element) return;
  const intent = retainUserIntent();
  const { ready, pending } = reveal(element, intent);
  const land = () => {
    if (intent() && element.isConnected) placeScroll({ at: element, block });
  };
  if (pending) void ready.then(land);
  else land();
  return ready;
}

export function scrollToRange(where: Range, intent = retainUserIntent()) {
  if (!placeHolder(where)) return undefined;
  // Reveal from where the words are drawn: text a host's slot takes stands in that slot,
  // inside the host's tree, which its light-tree holder (`placeHolder`) is outside.
  const start = where.startContainer;
  const { ready, pending } = reveal(
    isElement(start) ? start : renderedParent(start),
    intent,
  );
  const land = () => {
    if (intent() && placeHolder(where)) placeScroll({ at: where });
  };
  if (pending) void ready.then(land);
  else land();
  return ready;
}

// A passage is scrolled to where its words start (readings/passage-geometry.js,
// `passageStart`): a search's match, the comment box brought back to its passage.
export function scrollToPassage(segments: readonly Segment[], intent?: UserIntent) {
  const start = passageStart(segments);
  return start.length ? scrollToRange(rangeOf(start), intent) : undefined;
}

/** What a surface floating over the page does as an arrival lands under it: puts
 *  itself away where it would stand over `destination` (panel/keys.js, `clearFor`). */
type ClearFor = (destination: Arrival, landed: DOMRect | null) => unknown;

// What the surfaces over the page supply for as long as each stands, one per document as
// the thread opening's readers are (records/thread/destination.js): the floating panel's
// putting itself away under a landing (`supplyClearance`), and the margin's focus on one
// of its controls, which shows the control's row first where the annotations are hidden
// (`supplyFocus`, margin-roving.js).
const clearance = createStateAtom<ClearFor | null>(null);
const marginFocus = createStateAtom<typeof focusDestination | null>(null);
const supplied =
  <T>(atom: ReturnType<typeof createStateAtom<T | null>>) =>
  (value: T) => {
    atom.set(value);
    return () => {
      if (atom.peek() === value) atom.set(null);
    };
  };
export const supplyClearance = supplied(clearance);
export const supplyFocus = supplied(marginFocus);
const clearFor: ClearFor = (destination, landed) =>
  clearance.peek()?.(destination, landed);
/** A placement through the margin where it stands, with `focusDestination`'s arguments. */
export const focusForNavigation: typeof focusDestination = (node, cause, options) => {
  const margin = marginFocus.peek();
  return margin ? margin(node, cause, options) : focusDestination(node, cause, options);
};

// Place once after exposure and presentation. Resolve again after focus,
// before committing the departure, since the destination may have changed.
// The destination is laid out by then, so where it will land can be read
// (`landedBox`), or where it stands for an arrival that scrolls nothing, and a
// surface that would stand over it there goes before focus moves to it (`clearFor`):
// closing a view the user stood in hands focus on, which the retained intent carries.
// An empty scroll list preserves the reader's existing scroll, as a continuation
// can request. Visibility conditions on a placement are read after cancellation.
const arrive = Effect.fnUntraced(function* (
  resolve: () => Arrival | null | undefined,
  {
    intent,
    present = null,
    departure = null,
  }: ArrivalOptions & {
    /** Runs after disclosures reveal; `false` ends the arrival before its final placement. */
    present?: Effect.Effect<unknown> | null;
  },
) {
  if (!intent()) return false;
  const initial = resolve();
  if (!initial) return false;
  // Take over any native scroll before placing the destination. Read
  // geometry only after the stopped scroll's last compositor update has passed;
  // another gesture during that wait retains the place it chose.
  if (initial.scroll.length) yield* Effect.promise(async () => stopReadingScrolls());
  if (!intent()) return false;
  const first = resolve();
  if (!first || !intent()) return false;
  const holder = placeHolder(landingNode(first.where));
  if (!holder) return false;
  // What takes focus is shown too, as a message a closed fold holds in a thread
  // whose place the arrival lands on.
  const targets = [
    holder,
    ...(first.focus ? [focusElement(first.focus)] : []),
    ...(first.reveal ?? []),
  ];
  yield* Effect.promise(() =>
    Promise.all(targets.map((target) => reveal(target, intent).ready)),
  );
  if (!intent()) return false;
  if (present) {
    if ((yield* present) === false) return false;
    // A card drawn since holds the message that takes focus in a fold it draws closed.
    const focus = resolve()?.focus;
    if (focus) yield* Effect.promise(() => reveal(focusElement(focus), intent).ready);
  }
  if (!intent()) return false;
  // Nothing in a widget still loading takes focus (host/widget-seat.js), so where the
  // destination's focus stands in one, the arrival asks for the whole widget and puts
  // the user there once its trip ends, while the gesture is still theirs.
  const focusOn = ({ focus, caret, focusVisible }: Arrival, drawn = false) => {
    if (!focus) return;
    if (
      focusForNavigation(focus, "move", {
        ...(caret !== undefined && { caret }),
        ...(focusVisible && { visible: true }),
      })
    )
      return;
    const widget = drawn ? null : widgetAround(focusElement(focus));
    if (!widget) return;
    void askWidget(widget, null).then(() =>
      intent.handoff(() => {
        const destination = resolve();
        if (destination?.where) focusOn(destination, true);
      }),
    );
  };
  let completed = false;
  intent.handoff(() => {
    const destination = resolve();
    if (!destination?.where) return;
    clearFor(
      destination,
      destination.scroll.length ? landedBox(destination.where) : null,
    );
    focusOn(destination);
    const current = resolve();
    if (!current?.where) return;
    departure?.commit();
    // A selection the arrival names becomes the page's; `null` clears the page's.
    if (current.selection === null) getSelection()?.removeAllRanges();
    else if (current.selection) {
      const { range, backward } = current.selection;
      const head: [Node, number] = [range.startContainer, range.startOffset];
      const tail: [Node, number] = [range.endContainer, range.endOffset];
      selectEnds(backward ? tail : head, backward ? head : tail);
    }
    // Each placement measures from where the previous one left the page.
    // Only the last can glide. A draft centers its subject before revealing
    // the editor. A thread reveals its card before centering the passage.
    // A view this key opened, here or as the route drew its part, first paints
    // at its stop. Only a walk through the view already on screen has a route
    // the reader can follow.
    const walk = stepping() && !openedThisInput();
    for (const placement of current.scroll)
      placeScroll(placement, walk && placement === current.scroll.at(-1));
    completed = true;
  });
  return completed;
});

// The latest navigation: the thread it goes to, if any, and its intent.
type Under = { readonly thread: string | null; readonly intent: UserIntent };

/** One navigation at a time, for as long as the scope it is made in stands. Each runs
 *  its route in one `FiberHandle`, whose next run interrupts it (`navigate`), so a
 *  superseded route stops at the wait it stands in and ends what it opened there, as a
 *  primary reader's open (records/thread/destination.js, `PrimaryRequest`). Interrupting
 *  a wait undoes no step already taken in the DOM, so only the latest navigation's
 *  intent may still commit a handover, focus or history step; it stands once the route
 *  has landed, for what the route hands on, until a newer navigation starts. While a
 *  route runs, the thread opening leaves the thread the user is leaving where it is drawn
 *  (`reportTravel`), and a navigation to a thread is still on its way there
 *  (`travellingTo`). A run starts its route at once, so a card a press opens draws in the
 *  press's own task (Effect 4.2.1, `FiberHandle.ts`, `run`: the fiber "runs synchronously
 *  until it suspends, yields, or completes", and replacing it "requests interruption of
 *  the previous fiber without waiting for its cleanup"). Rejected: one `mode: "switch"` Command, which starts the
 *  new run only once the earlier runs' fibers "have exited, cleanup included"
 *  (`ui/Command.ts`, `Mode`), so the card would draw after the press's task. */
export const navigations = Effect.gen(function* () {
  const handle = yield* FiberHandle.make();
  const fork = yield* FiberHandle.runtime(handle)<AtomRegistry.AtomRegistry>();
  let latest: Under | null = null;
  let returning: UserIntent | null = null;
  const navigate = (retained: UserIntent, thread: string | null): Navigation => {
    const intent = restrictUserIntent(retained, () => latest === own);
    const own: Under = { thread, intent };
    latest = own;
    return {
      intent,
      // A navigation a newer one has started since runs nothing, so it never ends the
      // newer one's route.
      run: (route, superseded) =>
        latest !== own
          ? Promise.resolve(superseded)
          : new Promise((resolve, reject) => {
              reportTravel(intent);
              fork(route).addObserver((exit) => {
                if (latest === own) reportTravel(returning);
                if (Exit.isSuccess(exit)) resolve(exit.value);
                else if (Cause.hasInterruptsOnly(exit.cause)) resolve(superseded);
                else reject(Cause.squash(exit.cause));
              });
            }),
    };
  };
  // A step Back or Forward (records/history.js, `beginRestoration`), whose own routes are
  // navigations within it.
  const returnUnder = async (intent: UserIntent, work: () => Promise<void>) => {
    reportTravel((returning = intent));
    try {
      await work();
    } finally {
      if (returning === intent) reportTravel((returning = null));
    }
  };
  // Whether a navigation, to the thread `id` names where given, may still land the user
  // itself.
  const travellingTo = (id?: string) =>
    Boolean(
      latest &&
      (id === undefined ||
        latest.thread === (threadNamed(id, readAtom(threadStateAtom))?.id ?? id)) &&
      Option.isSome(FiberHandle.getUnsafe(handle)) &&
      latest.intent(),
    );
  return { navigate, returnUnder, travellingTo };
});

function createAnchorTravel({
  opening,
  navigate,
  returnUnder,
  travellingTo,
  notifications,
  scope,
}: {
  // The thread opening, whose routes travel takes (thread-routes.js).
  opening: ReturnType<typeof createThreadDestinations>;
  notifications: NotificationsService;
  scope: Scope.Scope;
} & Effect.Success<typeof navigations>) {
  // A navigation to a place that is no thread's, whose steps are `work`. It leaves the
  // thread open beside a passage it hid (records/thread/destination.js, `leaveCard`).
  const travelTo = <A>(
    retained: UserIntent,
    work: (mayArrive: UserIntent) => Effect.Effect<A>,
    superseded: A,
  ) => {
    const { intent, run } = navigate(retained, null);
    return run(
      Effect.tap(work(intent), () => Effect.sync(() => leaveCard(readAtom))),
      superseded,
    );
  };

  // A step of the page's search to a match out of sight, which can stand in a tab that
  // hides the passage of the thread the user is leaving. The search adds its history entry
  // (annotations/composing/page-search.js).
  const showMatch = (segments: readonly Segment[]) =>
    travelTo(
      retainUserIntent(),
      (mayArrive) => Effect.promise(async () => scrollToPassage(segments, mayArrive)),
      undefined,
    );

  // A remembered passage carries semantic words, never retained DOM endpoints.
  // Resolve on each side of reveal/focus so a revision cannot leave stale nodes in
  // the native selection. Ordinary arrival owns clearance, history and reading band.
  function restoreSelection(
    anchor: CapturedAnchor | Anchor,
    { backward, intent }: { backward: boolean; intent: UserIntent },
  ) {
    return travelTo(
      intent,
      Effect.fnUntraced(function* (mayArrive) {
        const resolve = (): Arrival | null => {
          const target = resolveAnchor(anchor);
          const segments = targetSegments(target);
          if (!segments.length) return null;
          const range = rangeOf(segments);
          return {
            where: range,
            focus: targetPlace(target),
            selection: { range, backward },
            scroll: [{ at: range }],
          };
        };
        const destination = resolve();
        const datum = anchor.datum;
        const source = datum ? elementOf(anchor) : null;
        if (!destination && !source) return false;
        const departure = prepareNavigationStep();
        departure.plan(destination?.where ?? source, {
          there: (readable) => Boolean(destination && readable(destination.where)),
        });
        if (source && datum) {
          const drawn = revealAnchor(source, anchor, mayArrive);
          if (drawn) yield* Effect.promise(() => drawn);
          if (!mayArrive() || elementOf(anchor) !== source) return false;
        }
        return yield* arrive(resolve, { intent: mayArrive, departure });
      }),
      false,
    );
  }

  // A remembered editor starts from its authored place, before a hidden editor is
  // materialized. Its owner opens without focus; the ordinary arrival owns surface
  // clearance, disclosure, presentation, caret and reading placement. Opening supplies
  // geometry without moving the viewport: the final arrival places editor and passage
  // together, taking over any scroll still in progress. With `onFrame`, the arrival
  // puts the user on the box the editor stands in rather than in it (`frame`), and
  // answers with that box. Words selected elsewhere go, as focusing the editor drops
  // them (annotations/composing/box.js, `commentOn`), so the box is where
  // the user is and where `c` writes.
  function arriveEditor(
    resolve: () => EditorDestination | null | undefined,
    {
      intent,
      caret,
      onFrame = false,
      travel = true,
    }: {
      intent: ReturnType<typeof retainUserIntent>;
      caret: Caret | null;
      onFrame?: boolean;
      travel?: boolean;
    },
  ) {
    return travelTo(
      intent,
      Effect.fnUntraced(function* (mayArrive) {
        const destination = resolve();
        if (!destination?.where) return null;
        // An editor opened where the user stands (`travel: false`) is no departure.
        const departure = travel ? prepareNavigationStep() : null;
        departure?.plan(destination.where);
        yield* arrive(
          () => {
            const current = resolve();
            if (!current) return null;
            const box = onFrame ? (current.frame?.() ?? null) : current.input();
            return {
              where: current.where,
              focus: box,
              caret: onFrame ? null : caret,
              ...(onFrame && { selection: null }),
              // The place the words are about comes into view first and the editor
              // last, so a place taller than the window, as a reviewed case is on a
              // phone, never scrolls the caret back out of it.
              scroll: box
                ? [
                    {
                      at: current.where,
                      when: () =>
                        !alreadyShown(current.where, { block: "center" }) ||
                        !alreadyShown(box),
                    },
                    // The subject and editor can occupy different parts of a tall
                    // page. Finish on the box the user asked to write in.
                    { at: box, block: "nearest" },
                  ]
                : [{ at: current.where }],
            };
          },
          {
            intent: mayArrive,
            departure,
            present: Effect.promise(async () => {
              const current = resolve();
              if (!current) return;
              if (current.open) mayArrive.handoff(() => current.open?.());
              await current.present?.();
              // Stepping onto a draft frame leaves any open margin card before history
              // records the new entry, so the entry carries no stale `?thread=`.
              if (onFrame && mayArrive() && resolve()?.frame?.()) {
                const card = drawnNow();
                if (card?.at === "card") releaseThread(card.key);
              }
            }),
          },
        );
        if (!mayArrive()) return undefined;
        const arrived = resolve();
        return (onFrame ? arrived?.frame?.() : arrived?.input()) ?? null;
      }),
      undefined,
    );
  }

  // A fragment link naming a place of the page, an element or a widget's key, is a
  // navigation step there whose departure is the browser's: the navigation has already
  // added the entry Back returns to, whoever
  // followed it — a press on a page link or a reply's reference, a Go-to hint. What the
  // platform lacks for a page place is travel's to add, the same as for any other
  // destination: draw a key's part, clear the surface hiding it, and reveal what holds
  // it, which reaches an unchosen tab's panel and a widget's own disclosure as well as
  // `hidden="until-found"` (a worker in a shut goal is `display: none`, and the browser
  // landed on nothing). It then lands via `scrollToFragment` (aligning an earlier
  // `aria-details` subject when both fit the band) and puts focus at the destination.
  // Scrolling alone can leave the source link's caret as the user's current location,
  // so subsequent commands would still act from the source.
  // Every activation route shares this arrival rather than supplying its own focus. A
  // fragment naming nothing here is not claimed, and the browser keeps it.
  //
  // The destination then takes the tint an arrival takes (dom/motion.js,
  // `backgroundFlash`), as a page on the open web styles its `:target`, so the reader
  // sees which element the link meant: a link may name a row or a paragraph as well as
  // a section, and a paragraph landed among others reads as the middle of the prose.
  // A section, an article or a disclosure tints only the heading or summary that names
  // it (readings/addressable-names.js, `leadingTitle`), which already says where the
  // link went; the whole box would wash the window. Rejected: a rule on `:target`,
  // which names no widget's key.
  function followFragment(url: URL) {
    return fragmentTarget(url.hash) && fragmentNavigationStep(url, true);
  }

  // Back or Forward restores the offset the entry was left at (records/history.js), which is
  // where the user was reading while the page still holds the place the entry's
  // fragment names. Once that place is no longer shown, closed since in a tab, a
  // disclosure or a widget's own shut state, the offset was read over a page that has
  // changed, and restoring it lands on whatever now sits at that pixel. The fragment is
  // then the one thing the entry still says, so the traversal is a navigation step to it that
  // departs by no new entry: the same clearing and reveal as a followed link. A widget's
  // key whose part the widget no longer draws, since the user has picked another of its
  // items, names such a place too. The browser's own landing on a traversal is that
  // offset, so travel lands the place by the fragment rule itself (`scrollToFragment`).
  // It runs under the intent of the traversal's restoration (records/history.js), which a
  // later navigation ends.
  function returnToFragment(url: URL, intent: ReturnType<typeof retainUserIntent>) {
    const address = fragmentAddress(url.hash);
    if (!address) return null;
    return fragmentShown(address) ? null : fragmentNavigationStep(url, false, intent);
  }

  // A key's part is asked for first, as `navigateToDatum` asks for it, and a key the
  // widget draws nothing for lands on the widget.
  function fragmentNavigationStep(
    url: URL,
    focus: boolean,
    intent: ReturnType<typeof retainUserIntent> = retainUserIntent(),
  ) {
    const land = Effect.fnUntraced(function* (mayArrive: UserIntent) {
      const named = fragmentAddress(url.hash);
      const trip =
        named?.key == null
          ? null
          : revealAddressed(
              named.element,
              { id: named.id, scope: PAGE_OUTPUT_SCOPE },
              named.key,
              mayArrive,
            );
      if (trip) yield* Effect.promise(() => trip);
      if (!mayArrive()) return false;
      const destination = () => fragmentAddress(url.hash);
      const landed = yield* arrive(
        () => {
          const address = destination();
          if (!address) return null;
          const focusing =
            address.key != null && address.place
              ? addressedFocus(address.element, address.key)
              : (address.place ?? address.element);
          return {
            where: address,
            focus: focus ? focusing : null,
            scroll: [{ at: address, block: "fragment" }],
          };
        },
        {
          intent: mayArrive,
          // A place travel can't show, as a popup the page's own `:target` rule draws once
          // the browser applies the traversal, leaves the page to the entry's record.
          present: Effect.promise(async () => {
            const address = destination();
            const place = address && (address.place ?? address.element);
            if (focus) await browserRevealed(place);
            return focus || !place || showsContents(place);
          }),
        },
      );
      const arrived = landed && focus ? destination() : null;
      const target = arrived && (arrived.place ?? arrived.element);
      if (target) backgroundFlash(leadingTitle(target) ?? target);
      return landed;
    });
    return () => travelTo(intent, land, false);
  }

  function navigateToDatum(
    caller: WidgetIdentity,
    attribute: string,
    key: string,
    {
      success = "",
      missing = "",
      focus = true,
    }: {
      success?: string;
      missing?: string;
      focus?: boolean;
    } = {},
  ) {
    return travelTo(
      retainUserIntent(),
      Effect.fnUntraced(function* (mayArrive) {
        requireReference(caller.tag, attribute);
        if (typeof key !== "string" || !key)
          throw new TypeError("navigateToDatum key must be a non-empty string");
        const widget = referencedWidget(caller, attribute);
        let source = widget && drawnWidget(widget);
        if (!widget || !source) {
          if (missing) notifications.notice(missing);
          return false;
        }

        // The entry names the key, so a reload or a copied URL reaches the same part.
        const url = new URL(fragmentUrl(source, key));
        const departure = prepareNavigationStep(url);

        // The widget owns filters, lazy projection, and the state a visual draws. Ask it to
        // make the key reachable before interpreting DOM presence.
        const trip = revealAddressed(source, widget, key, mayArrive);
        if (trip) yield* Effect.promise(() => trip);
        if (!mayArrive()) return false;
        source = referencedElement(caller, attribute);
        if (!source) {
          if (missing) notifications.notice(missing);
          return false;
        }
        const destination = addressedElement(source, key);

        if (!destination) {
          // An absent address is no destination: keep the departure and its history,
          // rather than landing on the containing widget as if the request succeeded.
          if (missing) notifications.notice(missing);
          return false;
        }
        departure.plan({ place: destination, element: source });
        const arrived = yield* arrive(
          () => {
            const source = referencedElement(caller, attribute);
            const where = source && addressedElement(source, key);
            if (!source || !where) return null;
            const at = { place: where, element: source };
            return {
              where: at,
              focus: focus ? addressedFocus(source, key) : null,
              scroll: [
                {
                  at,
                  block: "start",
                  when: () => !targetShown(at, { block: "start" }),
                },
              ],
            };
          },
          { intent: mayArrive, departure },
        );
        if (mayArrive()) {
          if (arrived && success) notifications.announce(success);
          else if (!arrived && missing) notifications.notice(missing);
        }
        return arrived;
      }),
      false,
    );
  }

  // Has the widget holding a thread's target draw the part its anchor names, and
  // resolves whether the travel may still land once placement has placed the thread
  // again where the widget drew it (records/thread/anchor-placement.js, `placeAgain`). A visual settles on its part, including cancelling a pending
  // replacement of an already visible destination; a lazy datum may load. A thread on
  // earlier data asks its widget too. The thread stays on the place the widget's data
  // says stands in for that datum (`standIn`), and the widget opens what holds it, as a
  // diff opens the file an earlier line was in.
  const drawThread = Effect.fnUntraced(function* (id: string, mayArrive: UserIntent) {
    const anchor = threadNamed(id, readAtom(threadStateAtom))?.anchor;
    if (!anchor?.part && !anchor?.datum) return mayArrive();
    const source = elementOf(anchor);
    const drawn = source && revealAnchor(source, anchor, mayArrive);
    if (drawn) yield* Effect.promise(() => drawn);
    if (!mayArrive() || elementOf(anchor) !== source) return false;
    placeAgain();
    return mayArrive();
  });

  // A route's travel to a thread's place, inside the route's navigation
  // (thread-routes.js): `departure` is the route's, read where the user stood before the
  // route changed anything, or null for an arrival that adds no entry.
  const scrollToThread: TravelSteps["scrollToThread"] = Effect.fnUntraced(function* (
    id,
    {
      intent: mayArrive,
      part = null,
      focus = true,
      present = null,
      departure,
      block: asked = "center",
      drawn = false,
    },
  ) {
    const anchor = threadNamed(id, readAtom(threadStateAtom))?.anchor;
    const placement = placedThread(readAtom, id);
    const destination = threadDestination(id);
    const stays = asked === "start" && destination && alreadyShown(destination);
    const block = stays ? "nearest" : asked;
    // `drawn` lands the place only where the page shows it now, for an arrival that
    // doesn't travel: it asks no widget to draw a part, opens nothing that hides one,
    // and moves only the scrollers the landing needs.
    if (drawn) {
      if (!(destination && placeHolder(destination)?.checkVisibility())) return false;
      const landing = threadLanding(id, null, block);
      if (!landing || !mayArrive()) return false;
      for (const place of landing.scroll) placeScroll(place);
      return true;
    }
    // Decided before the navigation step awaits anything: a destination that is not
    // readable now is somewhere else, and so is one a widget has yet to draw, though
    // what stands in for it shows, as a closed file's row shows while the line it
    // stands in for opens thousands of pixels below it. One readable now is already
    // there where the landing below, at its `block`, would move nothing, so history
    // judges the placement the scroll makes (`threadLanding`).
    if (destination || anchor?.part || anchor?.datum)
      departure?.plan(awaitsDrawing(anchor, placement) ? null : destination, {
        there: () => destination !== null && alreadyShown(destination, { block }),
      });
    if (!(yield* drawThread(id, mayArrive))) return false;

    // A route naming no part of the thread lands on the place it is about, where the
    // page shows that place but no view of the thread (records/thread/destination.js,
    // `reader: "page"`), and on a part of a drawing where the drawing names for it
    // (`addressedFocus`). A part lands on the page's drawing of it, since this is travel
    // on the page (records/thread/destination.js, `threadFocusTarget`'s `page`).
    return yield* arrive(
      () => {
        const placement = placedThread(readAtom, id);
        const source = anchor?.part ? elementOf(anchor) : null;
        const target = !focus
          ? null
          : part
            ? opening.threadFocusTarget(id, { part, page: true })
            : (anchor?.part && source && addressedFocus(source, anchor.part)) ||
              (targetElement(placement) ?? targetPlace(placement));
        const landing = threadLanding(id, target, block, part);
        return landing && { ...landing, focusVisible: focus === "visible" };
      },
      {
        intent: mayArrive,
        departure,
        present: Effect.gen(function* () {
          if (present && !(yield* present)) return false;
          // What the card's opening showed, as a tab or disclosure it opened, can hold
          // the place the arrival lands on.
          if (mayArrive()) placeAgain();
        }),
      },
    );
  });

  const threads = createThreadRoutes(opening, {
    navigate,
    travellingTo,
    arrive,
    revealThread: drawThread,
    scrollToThread,
    scope,
  });

  return {
    // An arrival a walk makes at a place of its own, as at a question
    // (records/questions/view.js).
    arrive: (resolve: Parameters<Arrive>[0], options: ArrivalOptions) =>
      travelTo(
        options.intent,
        (intent) => arrive(resolve, { ...options, intent }),
        false,
      ),
    arriveEditor,
    showMatch,
    restoreSelection,
    followFragment,
    returnToFragment,
    returnUnder,
    navigateToDatum,
    openPageThread: threads.openPageThread,
    showElement: threads.showElement,
    moveThread: threads.moveThread,
    // Travel's passive moves and keys, for as long as the document's root stands.
    lifetime: threads.lifetime,
  };
}

/** Anchor travel: every navigation, each superseding the one before (`navigations`), and
 *  the routes to threads with the passive moves that carry the user as the readers
 *  change (thread-routes.js), for as long as the document's root stands. */
export class AnchorTravel extends Context.Service<
  AnchorTravel,
  Omit<ReturnType<typeof createAnchorTravel>, "lifetime">
>()("leaf/AnchorTravel") {}

/** Travel over the thread `opening`, which the application makes before its owners. */
export const anchorTravelLayer = (
  opening: ReturnType<typeof createThreadDestinations>,
) =>
  Layer.effect(
    AnchorTravel,
    Effect.gen(function* () {
      const { lifetime, ...travel } = createAnchorTravel({
        opening,
        notifications: yield* Notifications,
        scope: yield* Effect.scope,
        ...(yield* navigations),
      });
      yield* lifetime;
      return travel;
    }),
  ).pipe(
    // On Effect UI's sync Scheduler, as the seats' is (host/widget-seat.js, `seatLayer`):
    // a route resumes in the task its wait ends in, and a seat that lets go of a thread
    // the user writes in takes their box in the draw that moved it, so they go on in the
    // card or the panel in that task and no task finds them on the page with their words
    // off the screen.
    Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler)),
  );

class ReturnToThread extends Command.Service<ReturnToThread>()("leaf/ReturnToThread", {
  args: {},
}) {}
export const returnToThreadCommand = ReturnToThread.toLayer(
  Effect.gen(function* () {
    const { openPageThread } = yield* AnchorTravel;
    const modes = yield* PageModes;
    return () =>
      Effect.sync(() => {
        const name = returnThreadNow();
        if (name === null) return;
        modes.leaveAll();
        void openPageThread(name, { part: "thread" });
      });
  }),
);
/** Go-to's `b`, a page command that names Go-to its door. A finger reaches a thread
 *  through its passage or a row of Threads, so it has no touch row: opening the Leaf
 *  menu takes the user out of the thread, so a menu row could only reopen it. */
export const ReturnToThreadKeys = pageCommand(
  "ReturnToThreadKeys",
  (get) => {
    const name = returnThread(get);
    return {
      command: "thread.return",
      title: "Back to last thread",
      keys: [],
      through: { command: GO_TO_OPEN, binding: "b" },
      does:
        name !== null && threadNamed(name, get(threadStateAtom)) !== null
          ? "runs"
          : "unavailable",
      travels: true,
    };
  },
  () => ReturnToThread.make({}),
);
