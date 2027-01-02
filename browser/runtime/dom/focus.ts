/* Where the user is on the page, how they came there, and putting them somewhere.

   The browser holds where they are, and `focusMoved` tells the readings that follow it.
   Leaf adds three atoms: the last place focus was put with what put it there (`here`),
   the move readers last heard (`told`), and the user's latest input (`latestInput`).
   `currentLocationLayer` hears the browser and writes them while the document's root
   stands.

   **Reading it.** `focused(get)` is the element holding focus, inside any open shadow
   tree, but for two presses, whose focus isn't the user's place (`standing`):

   - on a label, until its click takes focus to its control. So an option's label pressed
     from another option leaves the first as their place meanwhile;
   - on what a tab panel holds, where the browser focuses the panel. Its stop is there for
     the keyboard, and it holds most of a page that has one, so a click on its words
     passes through the panel to the nearest focusable box around it, if any, rather than
     landing on the panel. The first key after lets go of the panel
     (panel/page-keys/controller.ts).

   A reading in the script that blurs or removes their node still finds them on it, and
   moves a microtask later, so a draw that hands them on tells nobody they were nowhere.

   `pressedAt` says where focus would be had the browser focused their latest press, while
   they are still there. The keyboard reads it (keyboard/key-location.ts), since Safari,
   and Firefox on a Mac, give a pressed button no focus. Words take focus nowhere, so a
   press on them puts the user in nothing that stands around only them.

   **Pressing.** A primary press focuses the innermost box around it that the user can
   scroll, unless something a press focuses is nearer, so the keys that scroll take the
   box they pressed in. The browser's own press focus lands there, on a stop lent as a
   placement's is (`lendStop`), since moving focus after a press would end a drag's
   selection.

   **Hearing it move.** `onLocationChange(read)` hears each move once the script that made
   it ends, and hears only that script's last one, as `read(node, cause, left)`. A reader
   that moves them on leaves the readers after it to hear both:

   - `move`: a route took them somewhere, whether a key or a press began it (`pressLed`
     says which), or they left for nowhere, which reads as null;
   - `step`: a Tab step (`tabStep`), or a placement standing in for one;
   - `press`: the browser's focus for a press, on what it landed on, or a placement
     pressing a control for them. It opens nothing on arrival;
   - `return`: Leaf or the browser put them back, as a closing layer does;
   - `drop`: a change hid or removed the node they were on. That node stays the last place
     (`lastPlace`) until they act or are placed, so the owner of the change can put them
     back (focus-holds.ts).

   **Moving them.** Every focus Leaf or a package places goes through `focusDestination`,
   the one call that knows whether it is a route or a return (lint: `js-placement`).
   Everything else asks here where they are (lint: `js-focus-listener` and
   `architecture/current-location-reads`). A component asks about its own elements with
   its view's `focusin` and `focusout`. */
import { Atom, AtomRegistry, Effect, Layer, UiAtom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import {
  createStateAtom,
  invalidate,
  invalidation,
  readAtom,
  stateOf,
  until,
  type AtomRead,
} from "../base/state-atom.js";
import { coarsePointer } from "../base/pointer.js";
import { TAB_STOP, TEXT_FIELD } from "./control-selectors.js";
import { registered } from "../lib/effect-helpers.js";
import { hostIn } from "../lib/composed-tree.js";
import {
  eachRenderedElement,
  exitingTopLayer,
  isElement,
  isHTML,
  isNativeLayer,
  renderedParent,
  renderedUnder,
} from "../shared/shadow-tree.js";
import { userScrolls } from "../shared/scroll-range.js";
import { WEBKIT } from "../shared/webkit.js";
import type { Caret } from "../base/saved-position.js";
import { dragHeld, onPress, pressAtom, pressHeld } from "./press.js";
import { handsBusy, hearInputs } from "./user-inputs.js";
import {
  activeIn,
  boxless,
  canPlaceFocus,
  claimReachStop,
  deepFocus,
  drawn,
  focusElement,
  focusRoot,
  hasNativeFocus,
  holdsCaret,
  landedOn,
  nativeFocusTarget,
  placeable,
  releaseReachStop,
  typesText,
  type FocusDestination,
} from "./focus-targets.js";

export type PlacementCause = "move" | "step" | "return" | "press";
export type CurrentLocationCause = PlacementCause | "drop";
type LocationReader = (
  node: Element | null,
  cause: CurrentLocationCause,
  left: Element | null,
) => unknown;

// ---------- the facts ----------

// The browser's focus moved: its `activeElement`, or whether the document holds it.
const focusMoved = invalidation();

// The last place focus was put, and why. After a `drop` it is the node a change took.
// Where a layer handed focus back as it closed, `from` is where they were in the layer.
// `panel` is the tab panel the browser focused for the press that put them there, and
// `pressed` their latest press, until a key, a placement or Leaf's let-go takes them
// elsewhere.
// `arrival` is one object for as long as they stay: a placement on the node they are on
// is a new place there, and no news to the readings.
// A place holds its nodes weakly, so it keeps none a change removed.
type Place = Readonly<{
  node: Element | null;
  cause: CurrentLocationCause;
  from: Element | null;
  panel: Element | null;
  pressed: Press | null;
  arrival: object;
}>;
const put = (
  node: Element | null,
  cause: CurrentLocationCause,
  { from = null, panel = null, pressed = null, arrival = {} }: Partial<Place> = {},
): Place => {
  const [at, was, around] = [node, from, panel].map(
    (held) => held && new WeakRef(held),
  );
  return {
    cause,
    pressed,
    arrival,
    get node() {
      return at?.deref() ?? null;
    },
    get from() {
      return was?.deref() ?? null;
    },
    get panel() {
      return around?.deref() ?? null;
    },
  };
};
const NOWHERE = put(null, "move");
const here = createStateAtom<Place>(NOWHERE);

// The move the readers last heard, and the arrival it told them of. It holds the node they
// left weakly, so it keeps none a change removed.
type Move = Readonly<{
  node: Element | null;
  cause: CurrentLocationCause;
  left: WeakRef<Element> | null;
  arrival: object;
}>;
const told = createStateAtom<Move>({
  node: null,
  cause: "move",
  left: null,
  arrival: NOWHERE.arrival,
});

// What the user last did: a press, a Tab until its task ends, or any other key. A press
// holds the nodes under it, and those from the nearest that focus goes to on, read as it
// lands, since a click can take that one off the page. A press in the document this one
// replaced was on nothing here.
type Pressed = readonly WeakRef<EventTarget>[];
type Press = Readonly<{ on: Pressed; focuses: Pressed }>;
const weakly = (path: readonly EventTarget[]): Pressed =>
  path.map((at) => new WeakRef(at));
const pressOn = (path: readonly EventTarget[]): Press => {
  const nearest = path.findIndex(
    (at) => isElement(at) && stopsPress(at) && !at.matches(TAB_PANEL),
  );
  return { on: weakly(path), focuses: nearest < 0 ? [] : weakly(path.slice(nearest)) };
};
const latestInput = createStateAtom<Press | "tab" | "key">("key");
const pressLedAtom = Atom.make((get) => typeof get(latestInput.atom) !== "string");
// Overrides `:focus-visible` across a single task when the browser disagrees with Leaf's
// own focus state:
// - `"hidden"`: pointer press focus went unseen; holds `shownFocus` null across
//   Chromium's synchronous `:focus-visible` flip on keydown until the key's task ends.
// - an object token: `focusDestination(..., { visible: true })` landed on a control whose
//   browser ignored `focusVisible: true` (such as a `<button>` in Chromium after a click);
//   holds `shownFocus` on that node only until the task ends so an immediate picked
//   command acts on it without leaving an unringed control armed afterwards.
type FocusOverride = "hidden" | object | null;
type FocusOverrideWrite = FocusOverride | { readonly clear: object };
const focusOverrideAtom: Atom.Writable<FocusOverride, FocusOverrideWrite> =
  Atom.writable(
    (): FocusOverride => null,
    (ctx, next: FocusOverrideWrite) => {
      if (next && typeof next === "object" && "clear" in next) {
        if (ctx.get(focusOverrideAtom) === next.clear) ctx.setSelf(null);
      } else ctx.setSelf(next);
    },
  ).pipe(Atom.keepAlive);
const focusOverride = stateOf(focusOverrideAtom);

// ---------- reading them ----------

// Whether a key steps focus as Tab does: Tab and Shift+Tab, and Option+Tab, which a Mac's
// Safari needs under its default settings to step onto buttons and links. Ctrl+Tab and
// Cmd+Tab belong to the browser and the system.
export const tabStep = ({
  key,
  ctrl,
  meta,
}: {
  key: string;
  ctrl: boolean;
  meta: boolean;
}) => key === "Tab" && !ctrl && !meta;

/** What a press focuses, the nearest around what it lands on. */
export const PRESS_FOCUSES = `${TAB_STOP}, [tabindex], iframe`;
const TAB_PANEL = "[role='tabpanel']";
// Whether a press on `at` goes no further out for its focus: it takes focus, or is a label
// that gives its control focus.
const stopsPress = (at: Element) =>
  at.matches(PRESS_FOCUSES) || (isHTML(at, "label") && Boolean(at.control));

// The control of the label a press under way is on, unless it is on another control there.
const labeledAtom = Atom.make((get) => {
  const press = get(pressAtom);
  if (press?.start.button !== 0) return null;
  for (const at of press.path) {
    if (!isElement(at)) continue;
    if (isHTML(at, "label") && at.control) return at.control;
    // Safari focuses no checkbox a press lands on, so a labeled one goes on as its label.
    if (at.matches(PRESS_FOCUSES) && !(isHTML(at, "input") && at.labels?.length))
      return null;
  }
  return null;
});
// The element the browser has focus on, or null on nothing.
const browserAt = () => {
  const at = deepFocus();
  return at === document.body ? null : at;
};
// Where the user is as the browser has it now, or null on nothing (see the header). It
// follows `here` for those two presses alone, since any other move is told by `focusMoved`
// once focus has finished moving.
const standing = (get: AtomRead) => {
  const at = browserAt();
  const control = get(labeledAtom);
  if (control && !landedOn(control)) {
    const { node, cause } = get(here.atom);
    if (cause !== "drop" && node?.isConnected !== false) return node;
  }
  if (!at?.matches(TAB_PANEL)) return at;
  const { node, panel } = get(here.atom);
  return at === panel ? node : at;
};
/** Where the user is read afresh, for a hold in the script that is changing it. */
export const userAt = () => standing(readAtom);
const focusedAtom = Atom.make((get) => {
  get(focusMoved);
  return standing(get) ?? document.body;
}).pipe(Atom.keepAlive);
/** Where the user is. Asked in `tree`, a document or shadow root, it is the node standing
 *  for that place there, as `tree.activeElement` retargets focus. */
export const focused = (get: AtomRead, tree: Node | null = null) => {
  const at = get(focusedAtom);
  return tree ? hostIn(at, tree) : at;
};
/** Whether the user's focus is lost: on the body, or on a node no longer drawn. */
export const focusLost = (get: AtomRead) => {
  const at = focused(get);
  return !at || at === document.body || !drawn(at);
};
/** Whether the user is in `scope`, across every shadow tree between them. */
export const isLocationWithin = (get: AtomRead, scope: Node | null) => {
  const at = focused(get);
  return Boolean(at) && at !== document.body && renderedUnder(at, scope);
};
/** The last place focus was put, a new one at each move: where the user is, or was when a
 *  change took the node, until they act or are placed. */
export const lastPlace = () => placing?.place ?? readAtom(here.atom);

/** What the user pressed, while that press has them at nothing. The browser may still have
 *  focus on the tab panel around it. */
export const pressedUnfocused = () => {
  const { node, panel, pressed } = readAtom(here.atom);
  return !node && browserAt() === panel ? standsPressed(pressed?.on) : null;
};
/** Leave the control they pressed, once a key finds it out of sight. The words pressed stay
 *  where a Tab goes on from. */
export const leavePressed = () => {
  const place = readAtom(here.atom);
  const { node, cause, pressed } = place;
  if (!pressed?.focuses.length) return;
  here.set(put(node, cause, { ...place, pressed: { ...pressed, focuses: [] } }));
  invalidate(focusMoved);
};
// The first of `pressed` still drawn after a redraw, or after a click that hid it.
const standsPressed = (pressed: Pressed | undefined) => {
  for (const ref of pressed ?? []) {
    const at = ref.deref();
    if (isElement(at) && placeable(at)) return at === document.body ? null : at;
  }
  return null;
};
/** Where focus would be had the browser focused the user's latest press, while they are
 *  still there: focus is on nothing, or on something around it. */
export const pressedAt = Atom.make((get) => {
  const on = get(focusedAtom);
  // A press that moves no focus leaves `focusedAtom` as it was.
  get(focusMoved);
  const at = standsPressed(get.once(here.atom).pressed?.focuses);
  return at && renderedUnder(at, on) ? at : null;
});
/** Where the user's keys start from: the control they pressed, whether or not the browser
 *  focused it, else the node that holds focus. */
export const keysStartAt = Atom.make((get) => get(pressedAt) ?? focused(get));

/** Hears each move (see the header) until the returned stop. */
export const onLocationChange = (read: LocationReader) =>
  documentRuntime.registry.subscribe(told.atom, ({ node, cause, left }) => {
    try {
      read(node, cause, left?.deref() ?? null);
    } catch (error) {
      reportError(error);
    }
  });
/** Whether a Tab, or a placement standing in for one, put the user on `node`: what a
 *  keyboard points with. Answered once the readings have heard of it, since a view that
 *  opens on the answer sooner draws while focus is still moving. */
export const steppedOnto = async (node: Element) => {
  const place = readAtom(here.atom);
  if (place.node !== node || place.cause !== "step") return false;
  const prevTold = readAtom(told.atom).arrival;
  if (prevTold !== place.arrival)
    await until((get) =>
      get(told.atom).arrival !== prevTold || get(here.atom) !== place ? true : null,
    );
  return readAtom(here.atom) === place && userAt() === node;
};

/** Whether the user's latest input was a press rather than a key. No input reads as none. */
export const pressLed = (get: AtomRead = readAtom) => get(pressLedAtom);
/** Whether the user's latest input was a finger's press. */
export const fingerLed = (get: AtomRead) => get(pressLedAtom) && coarsePointer.matches;
/** Take the user's latest input as a press in the document this one replaced. */
export const resumePress = () => void latestInput.set(pressOn([]));

// The browser rings `:focus-visible`. Leaf's text field exposes only a host that never
// matches it, so its `:focus` answers, and a frame never matches it either, so it shows
// focus unless the user's latest input was a press.
const SHOWS_FOCUS = `:focus-visible, ${TEXT_FIELD}:focus`;
/** Where the user is, where it shows their keyboard focus, or none. */
export const shownFocusAtom = Atom.make((get) => {
  get(focusMoved);
  const node = focused(get);
  const pressed = get(pressLedAtom);
  const override = get(focusOverride.atom);
  return node &&
    node !== document.body &&
    node !== document.documentElement &&
    (isHTML(node, "iframe")
      ? !pressed
      : (override !== null && override !== "hidden") ||
        (override !== "hidden" && node.matches(SHOWS_FOCUS)))
    ? node
    : null;
});
export const shownFocus = (get: AtomRead) => get(shownFocusAtom);
/** Shared `UiAtom` of the element currently showing keyboard focus (`/runtime/leaf.js`). */
export const ShownFocus = UiAtom.share(shownFocusAtom, { name: "leaf/ShownFocus" });
export const visibleFocus = () => shownFocus(readAtom);

/** The document in `node`, a frame Leaf can hear in (dom/keyboard/framed-comment.ts),
 *  or null. The browser keeps the document of another site's frame, or of a sandboxed one,
 *  to itself, and the keys pressed there with it. The frame's attributes are asked first,
 *  since WebKit logs an error to the console at each reading it refuses. */
export const frameDocument = (node: Element | null) => {
  if (!isHTML(node, "iframe") || window.origin === "null") return null;
  const { sandbox, src } = node;
  if (node.hasAttribute("sandbox") && !sandbox.contains("allow-same-origin"))
    return null;
  const inPage = node.hasAttribute("srcdoc") || !src;
  return inPage || URL.parse(src)?.origin === window.origin
    ? node.contentDocument
    : null;
};
/** The control that answers the user's keys: the one focused, inside such a frame too. */
export const keyControl = (get: AtomRead) => {
  get(focusMoved);
  const at = focused(get);
  const within = frameDocument(at);
  return within ? deepFocus(activeIn(within)) : at;
};

/** Whether focus has gone into a frame here. The window's `blur` tells it, as an iPhone's
 *  browser leaves `activeElement` on what had focus here before the tap. */
const inFrame = createStateAtom(false);
export const inFrameAtom = inFrame.atom;

/** Whether keys reach this document: it holds focus, and no frame inside it does. */
export const documentHoldsKeys = () =>
  document.hasFocus() && deepFocus()?.localName !== "iframe";
export const documentHoldsKeysAtom = Atom.make((get) => {
  get(focusMoved);
  return documentHoldsKeys();
});

/** Whether the user is in the middle of something a reload would cut short: typing,
 *  pressing, holding something in a widget, or only just done with a move the next press
 *  or key often follows (user-inputs.ts, `handsBusy`). An input method composes only in
 *  the editor holding focus, so typing covers it. */
export const midUse = (get: AtomRead) =>
  typesText(focused(get)) || pressHeld(get) || dragHeld(get) || handsBusy(get);

// ---------- writing them ----------

// Each takes `read`, the reading of the registry its caller holds: the Layer's own, or
// `readAtom` for a placement.
function tell(read: AtomRead) {
  look(read);
  const place = read(here.atom);
  const last = read(told.atom);
  if (place.arrival === last.arrival) return;
  const node = place.cause === "drop" ? null : place.node;
  const left = last.node ?? (last.cause === "drop" ? last.left?.deref() : null);
  if (node || left)
    told.set({
      node,
      cause: place.cause,
      left: left ? new WeakRef(left) : null,
      arrival: place.arrival,
    });
}
function moved(read: AtomRead) {
  queueMicrotask(() => tell(read));
  invalidate(focusMoved);
}
function arrive(read: AtomRead, place: Place) {
  here.set(place);
  moved(read);
}
/** Record that focus moved with no arrival to say so, as a let-go does
 *  (readings/focus-return.ts, `landAtReading`). */
export const arriveWhereFocusIs = (pressed: Press | null = null) =>
  arrive(readAtom, put(browserAt(), "move", { pressed }));

// A dialog or popover that has closed hands focus back out of itself. It may still be
// fading out of the top layer (`overlay`). A closed popover the page draws in flow, as a
// list drawn as a rail in a wide box, is no layer there.
const leavesClosedLayer = (left: Element | null) => {
  const layer = left?.closest("dialog, [popover]");
  return (
    layer &&
    !((isHTML(layer, "dialog") && layer.open) || isNativeLayer(layer)) &&
    (!drawn(layer) || exitingTopLayer(layer))
  );
};
// A press focuses a node under it, or the control of a label under it.
const pressedOn = (input: Press, node: Element) =>
  input.on.some((ref) => {
    const at = ref.deref();
    return at === node || (isHTML(at, "label") && at.control === node);
  });
// A press on what tab panel `node` holds takes the user to the nearest box around the
// panel that a press focuses, or nowhere. One on the panel itself takes them there.
function passPanel(input: Press, node: Element): Place | null {
  const words = input.on[0]?.deref();
  if (!node.matches(TAB_PANEL) || !isElement(words) || words === node) return null;
  let around = renderedParent(node);
  while (around && (!around.matches(PRESS_FOCUSES) || around.matches(TAB_PANEL)))
    around = renderedParent(around);
  const at = around === document.body ? null : around;
  return put(at, at ? "press" : "move", { panel: node, pressed: input });
}
// An arrival, by a placement under way or as `how` says where the caller saw it begin.
function arrival(read: AtomRead, node: Element, how?: PlacementCause | null): Place {
  const cause = placing?.cause ?? how;
  if (cause) return put(node, cause);
  const input = read(latestInput.atom);
  const pressed = typeof input !== "string" && pressedOn(input, node);
  focusOverride.set(pressed && !node.matches(SHOWS_FOCUS) ? "hidden" : null);
  // A press that closes a layer around the user, as light dismissal does, still takes
  // them where it lands.
  if (!pressed || !read(pressAtom)) {
    const from = read(here.atom).node;
    if (leavesClosedLayer(from)) return put(node, "return", { from });
  }
  if (typeof input === "string") return put(node, input === "tab" ? "step" : "move");
  if (!pressed) return put(node, "move");
  return passPanel(input, node) ?? put(node, "press", { pressed: input });
}

// Read where the browser says the user is, where no event told it whole.
function look(read: AtomRead, how?: PlacementCause | null) {
  const on = standing(read);
  const { node, cause, pressed } = read(here.atom);
  if (on) {
    if (on === node && cause !== "drop") return;
    // A press in a frame reaches this document as no event.
    if (isHTML(on, "iframe") && !placing && !how && read(latestInput.atom) !== "tab")
      latestInput.set(pressOn([on]));
    arrive(read, arrival(read, on, how));
  } else if (node && cause !== "drop")
    arrive(
      read,
      drawn(node) ? put(null, "move", { pressed }) : put(node, "drop", { pressed }),
    );
}

/** Takes an input in a frame, which reaches this document as no event, from a live
 *  sample's owner or the listener in a frame Leaf hears. */
export function inputInFrame(frame: HTMLIFrameElement, type: string) {
  if (deepFocus() !== frame) return;
  if (type === "keydown") latestInput.set("key");
  else if (type === "pointerdown" || type === "touchstart")
    latestInput.set(pressOn([frame]));
  if (type === "keydown" || type === "focus") invalidate(focusMoved);
  look(readAtom);
}

// ---------- placing the user ----------

const CAUSES = new Set(["move", "step", "return", "press"]);
// The placement under way, set and cleared inside one call of `focusDestination`. It
// names the cause of whatever its focus passes through, and stands as the last place
// from its start, so a hold that the blur of the node they leave restores, in the draw
// it runs, gives way to it.
let placing: { cause: PlacementCause; place: Place } | null = null;
/** Put the user on an element, saying what moves them there (see the header). An element
 *  that takes no focus is lent a stop while they are on it, so Tab goes on from there. A
 *  caret is the user's place inside the element, so a return passes the one it read
 *  (`readCaret`). Focus a component forwards inside the placement takes its cause. It
 *  never scrolls: the browser's own reveal crosses frames.
 *  @returns where focus landed */
export function focusDestination(
  destination: FocusDestination,
  cause: PlacementCause,
  {
    caret = null,
    visible = false,
    ...unknown
  }: { caret?: Caret | null; visible?: boolean } = {},
): Element | null {
  if (!CAUSES.has(cause)) throw new TypeError(`focusDestination: no cause ${cause}`);
  const unexpected = Object.keys(unknown);
  if (unexpected.length)
    throw new TypeError(`focusDestination: unknown options ${unexpected.join(", ")}`);
  if (!canPlaceFocus()) return null;
  const element = focusElement(destination);
  if (!isElement(destination) && drawn(element)) destination.settle();
  const outer = placing;
  const was = readAtom(here.atom);
  placing = { cause, place: put(element, cause) };
  let landed: Element | null;
  try {
    landed = placeOn(element, visible);
    // Focus it already had, or took while the window lacks it, fires no event.
    if (landed && readAtom(here.atom) === was) {
      const node = browserAt();
      const stays = node === was.node && was.cause !== "drop";
      arrive(readAtom, put(node, cause, stays ? { arrival: was.arrival } : {}));
    }
  } finally {
    placing = outer;
  }
  if (caret && holdsCaret(element)) element.setSelectionRange(...caret);
  return landed;
}

// Focus shows after a key, and in a field that takes typing. After a press it is asked to
// stay unseen only where the browser might show it, as after a press on plain words or in
// an earlier document, since in Chromium the user's next key then doesn't show it either.
function placeOn(node: Element, showFocus: boolean): Element | null {
  const shows = showFocus || !pressLed() || typesText(node);
  if (shows) focusOverride.set(null);
  const asks = shows || readAtom(focusOverride.atom) !== "hidden";
  const options = { preventScroll: true, ...(asks && { focusVisible: shows }) };
  const target = nativeFocusTarget(node);
  // Focusing an element that already has focus is a no-op, so when a closing dialog
  // already returned unringed focus to `node`, blur first so Firefox applies `focusVisible`.
  if (showFocus && landedOn(node) && !node.matches(SHOWS_FOCUS)) target.blur();
  target.focus(options);
  // A control that would not take focus is disabled, inert or hidden, which a stop
  // doesn't change.
  if (!landedOn(node) && drawn(node) && !node.matches(TAB_STOP)) {
    const settle = lendStop(node);
    if (settle) {
      target.focus(options);
      settle();
    }
  }
  if (landedOn(node)) {
    if (showFocus && !node.matches(SHOWS_FOCUS)) {
      const token = {};
      focusOverride.set(token);
      setTimeout(() => focusOverride.set({ clear: token }));
    }
    return node;
  }
  // No engine focuses an element laid out `display: contents`, so the user lands on the
  // first thing it draws that takes them.
  let landed: Element | null = null;
  if (boxless(node))
    eachRenderedElement(node, (child) => {
      if (!landed && placeable(child) && hasNativeFocus(child))
        landed = placeOn(child, showFocus);
    });
  return landed;
}

// Lend `element` a stop until the user moves off it, or until what is returned finds
// they never came. Taken back under them, it would drop them to the body, so a blur the
// same script undoes keeps it, and so does the window losing focus. Null where the element
// already has a `tabindex`.
function lendStop(element: Element) {
  if (!claimReachStop(element)) return null;
  const settle = () => {
    if (landedOn(element)) return;
    element.removeEventListener("blur", left);
    releaseReachStop(element);
  };
  const left = () => queueMicrotask(settle);
  element.addEventListener("blur", left);
  return settle;
}

// The box a press on `path` focuses that takes none by itself (see the header).
function pressedScroller(path: readonly EventTarget[]) {
  for (const at of path) {
    if (!isElement(at)) continue;
    if (at === document.body || stopsPress(at)) return null;
    if (hasNativeFocus(at) && userScrolls(at)) return at;
  }
  return null;
}

// ---------- hearing the browser ----------

/** Hears the user's focus, presses and keys for as long as the root stands. Nothing needs
 *  hearing before then: focus the page took earlier is read as this starts. */
export const currentLocationLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    const registry = yield* AtomRegistry.AtomRegistry;
    const read: AtomRead = (atom) => registry.get(atom);
    const lookAgain = () => look(read);
    const capture = { capture: true, passive: true, signal };

    // A move inside a shadow tree reaches nothing outside it, so each root focus enters is
    // watched from then on. Firefox and WebKit tell of a removed node with no `blur`.
    const watched = new WeakSet<Node>();
    let blurred = false;
    const removed = new MutationObserver((changes) => {
      // A redraw took what they pressed, which the nearest thing around it stands in for.
      if (read(pressedAt)?.isConnected === false) invalidate(focusMoved);
      const { node, cause } = read(here.atom);
      if (cause === "drop" || !node) return;
      if (!node.isConnected) {
        invalidate(focusMoved);
        setTimeout(lookAgain);
      } else if (!watched.has(node.getRootNode())) {
        // A draw moved it into another tree.
        watchAround(node);
        look(read);
      } else if (
        // Firefox (162) takes focus from a `textarea` in a node that moves, with no `blur`.
        !blurred &&
        !browserAt() &&
        placeable(node) &&
        changes.some(({ addedNodes }) =>
          [...addedNodes].some((moved) => renderedUnder(node, moved)),
        )
      )
        focusDestination(node, "return");
    });
    const watchAround = (node: Element | null) => {
      for (let at: Node | null = node; at; at = renderedParent(at)) {
        const root = at.getRootNode();
        if (!focusRoot(root) || watched.has(root)) continue;
        watched.add(root);
        root.addEventListener("focus", arrived as EventListener, capture);
        root.addEventListener("focusin", ended, capture);
        root.addEventListener("blur", left as EventListener, capture);
        removed.observe(root, { childList: true, subtree: true });
      }
    };
    // Focus entering a tree from outside reaches the document's listener and the tree's.
    const heard = new WeakSet<FocusEvent>();
    const arrived = (event: FocusEvent) => {
      if (heard.has(event)) return;
      heard.add(event);
      blurred = false;
      const at = browserAt();
      const on = standing(read);
      const { node, cause } = read(here.atom);
      // A window coming back to the front focuses the node again, which moves nobody
      // unless they came by Tab, as where it goes round to a page's one control.
      const again =
        on === node &&
        cause !== "drop" &&
        !event.relatedTarget &&
        read(latestInput.atom) !== "tab";
      if (placing) here.set(at ? arrival(read, at) : put(null, placing.cause));
      // Firefox focuses the document itself as a press leaves a frame for nothing.
      else if (!on || at !== on || again) invalidate(focusMoved);
      // The arrival's own override (`arrival`) and where the user now is land in one
      // batch, so nothing reads the override against the node they left.
      else
        Atom.batch(() => {
          here.set(arrival(read, on));
          invalidate(focusMoved);
        });
    };
    // The readings hear at `focusin`, since a view told sooner redraws while focus is
    // still moving.
    const ended = () => {
      if (read(here.atom).arrival !== read(told.atom).arrival) moved(read);
    };
    // Where focus is going somewhere, its arrival says so. Leaving for nowhere is read
    // once the script ends, and told a task later, since a pointer's focus can run
    // microtasks between the two. A window going to the back tells of a blur too, and
    // keeps its focused element.
    const left = (event: FocusEvent) => {
      blurred = !event.relatedTarget && !browserAt();
      if (blurred) queueMicrotask(() => browserAt() ?? invalidate(focusMoved));
      setTimeout(lookAgain);
    };
    watchAround(document.documentElement);
    yield* registered(() =>
      registry.subscribe(here.atom, ({ node }) => watchAround(node)),
    );
    look(read);

    for (const type of ["keydown", "pointerdown", "wheel", "touchstart"])
      window.addEventListener(
        type,
        (event) => {
          if (type === "pointerdown") {
            const pressed = pressOn(event.composedPath());
            latestInput.set(pressed);
            const was = read(here.atom);
            here.set(put(was.node, was.cause, { ...was, pressed }));
            invalidate(focusMoved);
            watchAround(standsPressed(pressed.on));
          } else if (event instanceof KeyboardEvent) {
            const { key, ctrlKey: ctrl, metaKey: meta } = event;
            latestInput.set(tabStep({ key, ctrl, meta }) ? "tab" : "key");
          }
          // Acting with nothing focused is going on from where they are, so nothing puts
          // them back where a change dropped them.
          const { node, cause, pressed } = read(here.atom);
          if (!standing(read) && node && (cause === "drop" || !drawn(node)))
            arrive(read, put(null, "move", { pressed }));
          if (type === "keydown" || type === "pointerdown")
            setTimeout(() => {
              if (
                type === "keydown" &&
                read(focusOverride.atom) === "hidden" &&
                standing(read)?.matches(SHOWS_FOCUS)
              )
                focusOverride.set(null);
              look(read);
              if (read(latestInput.atom) === "tab") latestInput.set("key");
            });
        },
        capture,
      );
    // WebKit steps from what the press landed on inside the control, which can lead back
    // to the control for good (browser-support.md, "Tab after a press inside a control in
    // WebKit"), so a Tab no one else took gives the control its focus anew.
    if (WEBKIT)
      window.addEventListener(
        "keydown",
        (event) => {
          const { key, ctrlKey: ctrl, metaKey: meta } = event;
          if (event.defaultPrevented || !tabStep({ key, ctrl, meta })) return;
          const { node, cause, pressed } = read(here.atom);
          if (cause !== "press" || !node || node !== browserAt()) return;
          if (typesText(node) || pressed?.on[0]?.deref() === node) return;
          nativeFocusTarget(node).blur();
          focusDestination(node, "return", { visible: true });
        },
        { signal },
      );
    // Words typed on a touch screen come from the screen's keyboard, so they leave the
    // user a finger's. The edit says so, not the key: Android's Backspace and Enter can
    // arrive as a real keyboard's do, and a key that edits nothing is a command.
    hearInputs(
      () => {
        if (coarsePointer.matches && typesText(browserAt()))
          latestInput.set(pressOn([]));
      },
      signal,
      ["input"],
    );
    window.addEventListener(
      "mousedown",
      (event) => {
        const box = event.button === 0 && pressedScroller(event.composedPath());
        if (box) {
          const settle = lendStop(box);
          if (settle) setTimeout(settle);
          return;
        }
        // A press on what the tab panel they are on holds moves no focus.
        const input = read(latestInput.atom);
        const { node } = read(here.atom);
        if (!node || typeof input === "string" || !pressedOn(input, node)) return;
        const place = passPanel(input, node);
        if (place) arrive(read, place);
      },
      capture,
    );
    yield* registered(() => onPress(() => () => lookAgain));

    // Focus entering a frame reaches this document only as the window's `blur`, and
    // Firefox names the frame a task later, when the key or placement that took it there
    // is over.
    window.addEventListener(
      "blur",
      (event) => {
        if (event.target !== event.currentTarget) return;
        const how =
          placing?.cause ?? (read(latestInput.atom) === "tab" ? "step" : null);
        // The window going to the back leaves focus where it was.
        if (document.hasFocus()) inFrame.set(true);
        invalidate(focusMoved);
        setTimeout(() => {
          invalidate(focusMoved);
          look(read, how);
        });
      },
      { signal },
    );
    window.addEventListener(
      "focus",
      (event) => {
        if (event.target !== event.currentTarget) return;
        inFrame.set(false);
        invalidate(focusMoved);
        // Focus can come back from a frame to nothing.
        setTimeout(lookAgain);
      },
      { signal },
    );
    document.addEventListener("visibilitychange", () => invalidate(focusMoved), {
      signal,
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => removed.disconnect()));
  }),
);
