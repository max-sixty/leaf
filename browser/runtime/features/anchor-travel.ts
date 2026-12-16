/* Travel to a place on the page: open what hides it, scroll to it, focus it, and
 * record the departure in history.
 *
 * A place is what an anchor names (readings/anchor-resolution.js): an element with an id, a
 * passage inside one, or a part of a widget, such as a projected datum or a visual
 * part. A thread travels to its anchor's place, a fragment link to its element or to
 * the part a widget's key names, an obligation to its own arrival region, and a
 * module's `Navigate` to the part its reference names (`navigateToDatum`). Every route shares three
 * steps: `revealAddressed` draws the part (`revealAnchor` each part an anchor names),
 * `reveal` opens what holds it and what takes focus, and `clearFor` puts away a surface that would stand
 * over it where it lands (panel/floating-panel.js). Each
 * route says where it lands, what takes focus and how to scroll; `arrive` then does
 * the reveal, clearing, painting, focus and scrolling, and no route does them itself.
 * When the reveal replaces a visible view, the destination lands at once instead of
 * scrolling from the old view's position. So does one whose view opened earlier in the
 * same travel, as a widget's view opens before the widget draws the part
 * (`revealAddressed`): `reveal` reports a view it swapped in as replaced until the
 * user's next input. A destination inside a box the browser skips while it is out of
 * view (`content-visibility: auto`), such as a run of a long text document's lines,
 * also lands at once, since a glide across such a series draws
 * each box it passes, which took over two seconds on a long text. The box holding the
 * destination is drawn for the jump (`drawForLanding`), so the landing doesn't depend
 * on how well the box's estimated size matches its drawn one.
 *
 * Travel gets the current threads and the synchronous thread refresh from the
 * application root, so geometry code never imports the presenter. A navigation step keeps the
 * user's original intent while data loads, the target opens and the page paints;
 * newer input or another navigation step cancels its landing, but not the loading. Each navigation step
 * records where the user is before it moves anything. Every arrival that succeeds and
 * moves the page or lands the user on a stop they weren't on adds that departure to
 * history (records/history.js, `prepareNavigationStep`), so Back returns the user to the item they were on,
 * one step at a time, as Back does after a followed link, which the browser adds as an
 * entry though its target already shows. Leaf once let a run of steps share one entry while
 * the last landing still showed, so one Back undid a whole `t` or `m` walk. That skipped
 * the item a step left: after `t` then `m`, Back passed over the thread, and once the
 * user answered an obligation, which takes it out of On Me, neither Back nor Shift+m
 * returned to it. Limiting the sharing to one walk still missed the second case, so no
 * steps share an entry. Rejected: a step only where the arrival moves the page, under
 * which the first `t` to a thread on screen added none, so Back from its card left the
 * page, and a walk among stops the window shows left no way back along it. A fragment
 * link's navigation step (`followFragment`) uses the history entry the browser added for the link as
 * its departure, and Back or Forward to a place the page has since hidden
 * (`returnToFragment`) is a navigation step that adds no entry.
 */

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
  sectionOf,
  awaitsDrawing,
} from "../readings/anchor-resolution.js";
import { placeHolder, shownBox, showsContents } from "../dom/geometry.js";
import { leadingTitle } from "../readings/addressable-names.js";
import { backgroundFlash, scrollBehavior } from "../dom/motion.js";
import { isElement, renderedParent } from "../lib/shadow-tree.js";
import { nextFrame } from "../lib/frame-pass.js";
import { unconcealedReadingRegions } from "../readings/reading-regions.js";
import { prepareNavigationStep } from "../records/history.js";
import { pageScroller, stopBrowserScroll } from "../dom/scrolling.js";
import {
  alreadyShown,
  landedBox,
  landingRoom,
  landTarget,
  targetShown,
} from "../readings/landing-scroll.js";
import { enclosingScroller } from "../readings/scroll-containers.js";
import { reveal } from "../dom/widget-elements.js";
import { askWidget } from "../readings/widget-reveals.js";
import { afterDraw } from "../readings/effect-root.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { restrictUserIntent, retainUserIntent } from "../dom/user-intent.js";
import {
  targetElement,
  targetPlace,
  targetSegments,
} from "../readings/resolved-target.js";
import { passageStart, rangeOf } from "../readings/passage-geometry.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import {
  landingNode,
  type LandingTarget,
  type ScrollPlacement,
  type Arrival,
  type NavigationStep,
  type ArrivalOptions,
} from "../dom/arrival-plan.js";
import type { UserIntent } from "../dom/user-intent.js";
import type { Caret } from "../base/held-place.js";
import {
  placedThread,
  threadDestination,
  threadLanding,
} from "../records/thread/placement.js";
import type { focusDestination } from "../dom/focus.js";
import type {
  ThreadCardOpen,
  ThreadPart,
  createThreadDestinations,
} from "../records/thread/destination.js";
import type { CapturedAnchor } from "../readings/anchor-resolution.js";
import type { Anchor } from "../../types/domain.js";
import type { Segment } from "../readings/passages.js";
import { readAtom } from "../base/state-atom.js";

// An earlier visible element in the same tree pointing at `target` through
// `aria-details` (a source line above its docked note, or prose above a footnote).
// Also inspects `ariaDetailsElements`, because `details-shelf.ts` reflects the
// relation there when shelving runtime notes beside an authored `aria-details`,
// leaving the content attribute empty.
function detailSubject(target: Element): Element | null {
  const root = target.getRootNode();
  if (!(root instanceof Document || root instanceof ShadowRoot)) return null;
  const selector = target.id ? `[aria-details~="${CSS.escape(target.id)}"]` : "";
  const candidate =
    (selector && root.querySelector(selector)) ||
    [...root.querySelectorAll('[aria-details=""]')].find((el) =>
      el.ariaDetailsElements?.includes(target),
    ) ||
    null;
  if (!candidate || !candidate.checkVisibility()) return null;
  return candidate.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING
    ? candidate
    : null;
}

// Align on an `aria-details` subject when the vertical run from its start through the
// fragment destination fits the landing room (matching `arrivalRegion` in
// records/obligations/view.ts), so horizontal-only overflow on the subject (such as an
// `overflow="scroll"` diff line) never drops the subject off screen.
function fragmentAlignment(target: LandingTarget): Element | undefined {
  const where = landingNode(target);
  if (!(where instanceof Element)) return undefined;
  const subject = detailSubject(where);
  if (!subject || enclosingScroller(subject) !== enclosingScroller(where))
    return undefined;
  const start = shownBox(subject);
  const end = shownBox(where);
  return start.height > 0 &&
    start.top <= end.top &&
    end.bottom - start.top <= landingRoom(subject, where).height
    ? subject
    : undefined;
}

// The browser's rule for landing the element a fragment names: its start at its
// scroller's landing edge, which a sticky header's stated height keeps clear. Travel
// applies it where the browser's own landing does not reach the element: at an arrival
// the page reshapes after the browser landed it (version-continuity.js, `installArrival`), and at a
// traversal, where the browser restores an offset instead (`returnToFragment`).
// When an earlier visible element points at the destination through `aria-details`,
// align on that subject whenever the run through the destination fits the reading band.
export function scrollToFragment(element: LandingTarget) {
  const alignment = fragmentAlignment(element);
  landTarget(element, {
    behavior: "auto",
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
// holds drawn (`drawForLanding`) counts though its style reads `visible`: read from
// the style alone, a second `t` within those frames, as a held key repeats, glided
// and left the line 1,220 px out of view.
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
  drawnForLanding.set(box, box.style.getPropertyValue("content-visibility"));
  box.style.setProperty("content-visibility", "visible");
  nextFrame(() =>
    nextFrame(() => {
      const before = drawnForLanding.get(box);
      drawnForLanding.delete(box);
      if (before) box.style.setProperty("content-visibility", before);
      else box.style.removeProperty("content-visibility");
    }),
  );
}

function placeScroll(
  { at, align, block = "center", behavior = scrollBehavior(), when }: ScrollPlacement,
  replacedView: boolean,
) {
  if (when && !when()) return;
  if (block === "fragment") scrollToFragment(at);
  else {
    const skippable = skippableBox(landingNode(at));
    if (skippable) drawForLanding(skippable);
    landTarget(at, {
      ...(align && { alignment: align }),
      behavior: replacedView || skippable ? "instant" : behavior,
      block,
    });
  }
}

// Synchronous when the target is already revealed; defers to `afterDraw` when an async
// seated view (such as `<lf-tabs>`) must commit its visibility change first.
export function scrollToElement(
  element: Element | null,
  behavior: ScrollBehavior = scrollBehavior(),
  block: ScrollLogicalPosition = "center",
) {
  if (!element) return;
  const intent = retainUserIntent();
  const { ready, replacedView, pending } = reveal(element, intent);
  const land = () => {
    if (intent() && element.isConnected)
      placeScroll({ at: element, behavior, block }, replacedView);
  };
  if (pending) void ready.then(() => afterDraw(land));
  else land();
  return ready;
}

export function scrollToRange(
  where: Range,
  behavior: ScrollBehavior = scrollBehavior(),
) {
  if (!placeHolder(where)) return undefined;
  // Reveal from where the words are drawn: text a host's slot takes stands in that slot,
  // inside the host's tree, which its light-tree holder (`placeHolder`) is outside.
  const start = where.startContainer;
  const intent = retainUserIntent();
  const { ready, replacedView, pending } = reveal(
    isElement(start) ? start : renderedParent(start),
    intent,
  );
  const land = () => {
    if (intent() && placeHolder(where))
      placeScroll({ at: where, behavior }, replacedView);
  };
  if (pending) void ready.then(() => afterDraw(land));
  else land();
  return ready;
}

// A passage is scrolled to where its words start (readings/passage-geometry.js, `passageStart`), as a
// thread is travelled to (records/thread/placement.js, `threadDestination`): a search's match, the comment box
// brought back to its passage.
export function scrollToPassage(
  segments: readonly Segment[],
  behavior: ScrollBehavior = scrollBehavior(),
) {
  const start = passageStart(segments);
  return start.length ? scrollToRange(rangeOf(start), behavior) : undefined;
}

type TravelOptions = {
  refreshThread: () => unknown;
  focusForNavigation: typeof focusDestination;
  threadFocusTarget: ReturnType<typeof createThreadDestinations>["threadFocusTarget"];
  clearFor: (destination: Arrival, landed: DOMRect | null) => unknown;
};
export function createAnchorTravel({
  refreshThread,
  focusForNavigation,
  threadFocusTarget,
  clearFor,
}: TravelOptions) {
  let travelIntent = 0;
  const retainTravel = (retained = retainUserIntent()) => {
    const intent = ++travelIntent;
    return restrictUserIntent(retained, () => intent === travelIntent);
  };

  // Resolve fresh after exposure, presentation and focus. A replaced view lands
  // immediately so it never paints at the old view's offset; final placement alone
  // commits the prepared departure, after the destination still stands through focus.
  // The destination is laid out by then, so where it will land can be read
  // (`landedBox`), or where it stands for an arrival that scrolls nothing, and a
  // surface that would stand over it there goes before focus moves to it (`clearFor`):
  // closing a view the user stood in hands focus on, which the retained intent carries.
  // An empty scroll list preserves the reader's existing scroll, as a continuation
  // can request. Visibility conditions on a placement are read after cancellation.
  async function arrive(
    resolve: () => Arrival | null | undefined,
    { intent, present = null, departure = null }: ArrivalOptions,
  ) {
    if (!intent()) return false;
    const initial = resolve();
    if (!initial) return false;
    // Every new navigation step takes over the outgoing native placement, and lands from
    // where a glide of Leaf's is headed (dom/scrolling.js, `stopBrowserScroll`). Read
    // geometry only after the stopped scroll's last compositor update has passed;
    // another gesture during that wait retains the place it chose.
    if (initial.scroll.length)
      await stopBrowserScroll(
        new Set([
          pageScroller,
          ...unconcealedReadingRegions().map((region) => region.body),
        ]),
      );
    if (!intent()) return false;
    const first = resolve();
    if (!first || !intent()) return false;
    const holder = placeHolder(landingNode(first.where));
    if (!holder) return false;
    // What takes focus is shown too, as a message a closed fold holds in a thread
    // whose place the arrival lands on.
    const disclosures = [
      holder,
      ...(first.focus ? [focusElement(first.focus)] : []),
      ...(first.reveal ?? []),
    ].map((target) => reveal(target, intent));
    const replacedView = disclosures.some((disclosure) => disclosure.replacedView);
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
    const place = (complete = false) => {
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
        if (complete) departure?.commit();
        // A selection the arrival names becomes the page's; `null` clears the page's.
        if (current.selection === null) getSelection()?.removeAllRanges();
        else if (current.selection) {
          const { range, backward } = current.selection;
          const head: [Node, number] = [range.startContainer, range.startOffset];
          const tail: [Node, number] = [range.endContainer, range.endOffset];
          selectEnds(backward ? tail : head, backward ? head : tail);
        }
        for (const placement of current.scroll) placeScroll(placement, replacedView);
        completed = true;
      });
      return completed;
    };
    if (replacedView) place();
    await Promise.all(disclosures.map((disclosure) => disclosure.ready));
    if (!intent()) return false;
    if (present && (await present()) === false) return false;
    if (!intent()) return false;
    return place(true);
  }

  // A remembered passage carries semantic words, never retained DOM endpoints.
  // Resolve on each side of reveal/focus so a revision cannot leave stale nodes in
  // the native selection. Ordinary arrival owns clearance, history and reading band.
  async function restoreSelection(
    anchor: CapturedAnchor | Anchor,
    { backward, intent }: { backward: boolean; intent: UserIntent },
  ) {
    const mayArrive = retainTravel(intent);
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
    const source = datum ? sectionOf(anchor) : null;
    if (!destination && !source) return false;
    const departure = prepareNavigationStep();
    departure.plan(destination?.where ?? source, {
      there: (readable) => Boolean(destination && readable(destination.where)),
    });
    if (source && datum) {
      const drawn = revealAnchor(source, anchor, mayArrive);
      if (drawn) await drawn;
      if (!mayArrive() || sectionOf(anchor) !== source) return false;
    }
    return arrive(resolve, { intent: mayArrive, departure });
  }

  // A remembered editor starts from its authored place, before a hidden editor is
  // materialized. Its owner opens without focus; the ordinary arrival owns surface
  // clearance, disclosure, presentation, caret and reading placement. A materializer
  // may return its keyed focus-handoff release, retired after this landing. Opening
  // supplies geometry without moving the viewport: the final arrival places editor and
  // passage together, taking over any native smooth travel still in progress. With
  // `onFrame`, the arrival puts the user on the box the editor stands in rather than in
  // it (`frame`), and answers with that box. Words selected elsewhere go, as focusing
  // the editor drops them (annotations/composing/surface.js, `commentOnTarget`), so the box is
  // where the user is and where `c` writes.
  async function arriveEditor(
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
    const mayArrive = retainTravel(intent);
    const destination = resolve();
    if (!destination?.where) return null;
    // An editor opened where the user stands (`travel: false`) is no departure.
    const departure = travel ? prepareNavigationStep() : null;
    departure?.plan(destination.where);
    let release = () => {};
    await arrive(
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
                  behavior: "instant",
                  when: () =>
                    !alreadyShown(current.where, { block: "center" }) ||
                    !alreadyShown(box),
                },
                // The subject and editor can occupy different parts of a tall
                // page. Finish on the box the user asked to write in.
                { at: box, block: "nearest", behavior: "instant" },
              ]
            : [{ at: current.where, behavior: "instant" }],
        };
      },
      {
        intent: mayArrive,
        departure,
        present: async () => {
          const current = resolve();
          if (!current) return;
          if (current.open)
            mayArrive.handoff(() => {
              const opened = current.open?.();
              if (opened) release = opened;
            });
          await current.present?.();
        },
      },
    );
    release();
    if (!mayArrive()) return undefined;
    const arrived = resolve();
    return (onFrame ? arrived?.frame?.() : arrived?.input()) ?? null;
  }

  // A fragment link naming a place of the page, an element or a widget's key, is a
  // navigation step there whose departure is the browser's: the navigation has already
  // added the entry Back returns to, whoever
  // followed it — a press on a page link or a reply's reference, a Go-to hint. What the
  // platform lacks for a page place is travel's to add, the same as for any other
  // destination: draw a key's part, clear the surface hiding it, and reveal what holds
  // it, which reaches an unchosen tab's panel and a widget's own disclosure as well as
  // `hidden="until-found"` (a worker in a shut goal is `display: none`, and the browser
  // landed on nothing). It
  // then lands by the browser's fragment placement rule and puts focus
  // at the destination. Scrolling alone can leave the source link's caret as the
  // user's current location, so subsequent commands would still act from the source.
  // Every activation route shares this arrival rather than supplying its own focus. A
  // fragment naming nothing here is not claimed, and the browser keeps it.
  //
  // The destination then takes the tint an arrival takes (dom/motion.js,
  // `backgroundFlash`), as a page on the open web styles its `:target`, so the reader
  // sees which element the link meant: a link may name a row or a paragraph as well as
  // a section, and a paragraph landed among others reads as the middle of the prose.
  // A section, an article or a disclosure tints only the heading or summary that names
  // it (readings/addressable-names.js, `leadingTitle`), which already says where the
  // link went; the whole box would wash the window. Rejected: `:target`, which moves
  // only when the browser scrolls to the fragment itself. Here that would be
  // `NavigateEvent.scroll()`, which Firefox 159 runs only for a document's first
  // fragment, and `:target` names no widget's key.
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
    intent?: ReturnType<typeof retainUserIntent>,
  ) {
    const mayArrive = retainTravel(intent);
    return async () => {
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
      const shown = trip ? await trip : undefined;
      if (!mayArrive()) return false;
      const destination = () => fragmentAddress(url.hash, { shown });
      const landed = await arrive(
        () => {
          const address = destination();
          if (!address) return null;
          const focusing =
            address.key != null && address.place
              ? addressedFocus(address.element, shown ?? address.key)
              : (address.place ?? address.element);
          return {
            where: address,
            focus: focus ? focusing : null,
            scroll: [{ at: address, block: "fragment" }],
          };
        },
        { intent: mayArrive },
      );
      const arrived = landed && focus ? destination() : null;
      const target = arrived && (arrived.place ?? arrived.element);
      if (target) backgroundFlash(leadingTitle(target) ?? target);
      return landed;
    };
  }

  async function navigateToDatum(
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
    const mayArrive = retainTravel();
    requireReference(caller.tag, attribute);
    if (typeof key !== "string" || !key)
      throw new TypeError("navigateToDatum key must be a non-empty string");
    const widget = referencedWidget(caller, attribute);
    let source = widget && drawnWidget(widget);
    if (!widget || !source) {
      if (missing) getService(Notifications).notice(missing);
      return false;
    }

    // The entry names the key, so a reload or a copied URL reaches the same part.
    const url = new URL(fragmentUrl(source, key));
    const departure = prepareNavigationStep(url);

    // The widget owns filters, lazy projection, and the state a visual draws. Ask it to
    // make the key reachable before interpreting DOM presence.
    const trip = revealAddressed(source, widget, key, mayArrive);
    const shown = trip ? await trip : undefined;
    if (!mayArrive()) return false;
    source = referencedElement(caller, attribute);
    if (!source) {
      if (missing) getService(Notifications).notice(missing);
      return false;
    }
    const place = (source: Element) =>
      shown === null ? null : addressedElement(source, shown ?? key);
    const destination = place(source);

    if (!destination) {
      // An absent address is no destination: keep the departure and its history,
      // rather than landing on the containing widget as if the request succeeded.
      if (missing) getService(Notifications).notice(missing);
      return false;
    }
    departure.plan({ place: destination, element: source });
    const arrived = await arrive(
      () => {
        const source = referencedElement(caller, attribute);
        const where = source && place(source);
        if (!source || !where) return null;
        const at = { place: where, element: source };
        return {
          where: at,
          focus: focus ? addressedFocus(source, shown ?? key) : null,
          scroll: [
            { at, block: "start", when: () => !targetShown(at, { block: "start" }) },
          ],
        };
      },
      { intent: mayArrive, departure },
    );
    if (mayArrive()) {
      if (arrived && success) getService(Notifications).announce(success);
      else if (!arrived && missing) getService(Notifications).notice(missing);
    }
    return arrived;
  }

  // The threads a travel is taking the user to, each with the intents that may still
  // land it. Drawing a thread's part can take it off the margin entry or card the user
  // stands on, and the thread pass then carries them to where it stands (records/thread/focus.js,
  // `holdThreadPlace`); a travel that may still land takes them there instead, as its
  // departure says.
  const travelling = new Map<string, Set<UserIntent>>();
  const travellingTo = (id: string) =>
    [
      ...(travelling.get(threadNamed(id, readAtom(threadStateAtom))?.id ?? id) ?? []),
    ].some((intent) => intent());
  async function travelTo<T>(id: string, intent: UserIntent, work: () => Promise<T>) {
    const key = threadNamed(id, readAtom(threadStateAtom))?.id ?? id;
    const intents = travelling.get(key) ?? new Set();
    travelling.set(key, intents.add(intent));
    try {
      return await work();
    } finally {
      intents.delete(intent);
      if (!intents.size && travelling.get(key) === intents) travelling.delete(key);
    }
  }

  // Has the widget holding a thread's target draw the part its anchor names, and
  // resolves whether the travel may still land once the thread pass has placed the
  // thread again. A visual settles on its part, including cancelling a pending
  // replacement of an already visible destination; a lazy datum may load. A thread on
  // earlier data asks its widget too. The thread stays on the place the widget's data
  // says stands in for that datum (`standIn`), and the widget opens what holds it, as a
  // diff opens the file an earlier line was in.
  async function drawThread(id: string, mayArrive: UserIntent) {
    const anchor = threadNamed(id, readAtom(threadStateAtom))?.anchor;
    if (!anchor?.visual && !anchor?.datum) return mayArrive();
    const source = sectionOf(anchor);
    const drawn = source && revealAnchor(source, anchor, mayArrive);
    if (drawn) await drawn;
    if (!mayArrive() || sectionOf(anchor) !== source) return false;
    await refreshThread();
    return mayArrive();
  }

  // The same, for a route that has yet to choose where the thread shows, since drawing
  // its part can give it a seat on the page (records/thread/destination.js).
  const revealThread = (id: string, intent: UserIntent | undefined) => {
    const mayArrive = retainTravel(intent);
    return travelTo(id, mayArrive, () => drawThread(id, mayArrive));
  };

  // `departure` is the route's, read where the user stood before the route changed
  // anything (records/thread/destination.js), or null for an arrival that adds no entry.
  const scrollToThread = (
    id: string,
    options: {
      part?: ThreadPart;
      focus?: boolean;
      presented?: PromiseLike<unknown> | null;
      open?: ThreadCardOpen | null;
      intent?: UserIntent | undefined;
      departure: NavigationStep | null;
      block?: "center" | "nearest";
      drawn?: boolean;
    },
  ) => {
    const mayArrive = retainTravel(options.intent);
    return travelTo(id, mayArrive, () => travelToThread(id, mayArrive, options));
  };

  async function travelToThread(
    id: string,
    mayArrive: UserIntent,
    {
      part = null,
      focus = true,
      presented = null,
      open = null,
      departure,
      block = "center",
      drawn = false,
    }: {
      part?: ThreadPart;
      focus?: boolean;
      presented?: PromiseLike<unknown> | null;
      open?: ThreadCardOpen | null;
      departure: NavigationStep | null;
      block?: "center" | "nearest";
      drawn?: boolean;
    },
  ) {
    const anchor = threadNamed(id, readAtom(threadStateAtom))?.anchor;
    const placement = placedThread(readAtom, id);
    const destination = threadDestination(id);
    // `drawn` lands the place only where the page shows it now, for an arrival that
    // doesn't travel: it asks no widget to draw a part, opens nothing that hides one,
    // and moves only the scrollers the landing needs.
    if (drawn) {
      if ((anchor?.visual || anchor?.datum) && !targetElement(placement)) return false;
      if (!(destination && placeHolder(destination)?.checkVisibility())) return false;
      const landing = threadLanding(id, null, block);
      if (!landing || !mayArrive()) return false;
      for (const place of landing.scroll) placeScroll(place, false);
      return true;
    }
    // Decided before the navigation step awaits anything: a destination that is not
    // readable now is somewhere else, and so is one a widget has yet to draw, though
    // what stands in for it shows, as a closed file's row shows while the line it
    // stands in for opens thousands of pixels below it. One readable now is already
    // there where the landing below, at its `block`, would move nothing, so history
    // judges the placement the scroll makes (`threadLanding`).
    if (destination || anchor?.visual || anchor?.datum)
      departure?.plan(awaitsDrawing(anchor, placement) ? null : destination, {
        there: () => destination !== null && alreadyShown(destination, { block }),
      });
    if (!(await drawThread(id, mayArrive))) return false;

    // The marks, the placement and the widget outlet this arrival lands in are all
    // written by the thread pass. Wait for it: a claim is synchronous but its
    // paint is not, so reading the destination in this turn would find the page as the
    // press left it.
    // A route naming no part of the thread lands on the place it is about, where the
    // page shows that place but no view of the thread (records/thread/destination.js,
    // `reader: "page"`), and on a part of a drawing where the drawing names for it
    // (`addressedFocus`). A part lands on the page's drawing of it, since this is travel
    // on the page (records/thread/destination.js, `threadFocusTarget`'s `page`).
    return arrive(
      () => {
        const placement = placedThread(readAtom, id);
        const source = anchor?.visual ? sectionOf(anchor) : null;
        const target = !focus
          ? null
          : part
            ? threadFocusTarget(id, { part, page: true })
            : (anchor?.visual && source && addressedFocus(source, anchor.visual)) ||
              (targetElement(placement) ?? targetPlace(placement));
        return threadLanding(id, target, block);
      },
      {
        intent: mayArrive,
        departure,
        present: async () => {
          if (open) {
            const invocation: { opened: ReturnType<typeof open> } = { opened: null };
            mayArrive.handoff(() => {
              invocation.opened = open();
            });
            if (!invocation.opened) return false;
            await invocation.opened.presented;
          } else if (presented) await presented;
          if (mayArrive()) await refreshThread();
        },
      },
    );
  }

  return {
    arrive,
    arriveEditor,
    restoreSelection,
    followFragment,
    returnToFragment,
    navigateToDatum,
    revealThread,
    scrollToThread,
    travellingTo,
  };
}
