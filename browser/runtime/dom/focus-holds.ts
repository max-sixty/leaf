/* Holding the user's place across a change to the tree they are in.

   Moving a node blurs whatever it holds to the body in the same call, and hiding one
   does the same a frame later, on no frame an owner can count; the node keeps its value
   and selection, but the user's current location on it is gone. Focus lives as long as
   its node, so whatever moves, hides or replaces nodes under the user hands their place
   across itself: `holdFocus(scope)` reads where the user is inside `scope` before the
   change, with the caret there, and the function it returns puts them back.

   The held node comes first. Where the change removed or hid it, the caller names its
   stand-ins, most particular first: the replacement keyed on the identity the held node
   had, then the widget's own fallback. The user lands on the first that is drawn and
   takes focus, and the caret goes with them, since a stand-in is the same place under a
   new node. A stand-in may be a function, called only if the ones before it fail, since
   finding it may itself put something up, such as the card a thread moved to. Returning
   an element makes it the same place under a new node, and the caret goes there too. A
   stand-in that is somewhere else, such as the reply of the thread a seat's box gave way
   to, is the caller's own landing: it puts the user there its own way, takes no caret,
   and returns `true` where it did. Restoring answers whether the user is now on one
   of them.
   An asynchronous stand-in returns its actual landed element. Only that still-focused
   destination can receive the held caret; its owner retains permission across the wait.

   Nothing is owed while the user is still on the held node and it is drawn, nor once
   the last place they were put (dom/focus.js, `lastPlace`) is no longer the held one:
   a user who moved on during a wait, or an owner inside the change that landed them
   itself, said the newer word, as with `returnFocus`. A node a restore carried them to is
   the held place under a new node (`carriedFrom`), so holds nest. Typing, pressing or
   scrolling in the held place is the user working there, and voids nothing.

   A hold keeps its place across a closing layer's hand-back to its opener, and leaves
   the user to a layer in the top layer that made the held node inert as it closes, as
   the kit's popover does with its popup before it hands focus back to its trigger. A
   box out of the top layer that goes inert as it closes, as a card fading out does, hands
   nobody back, so the hold lands the user on its stand-ins.

   A change can also run before the owner that hands the user on: a widget rebuilding
   its tree drops the box a later pass draws again elsewhere, and focus is on the body
   before any hold is read. So a hold read while the user has no current location holds
   the node that change dropped them from, while it is not drawn and they have neither
   been placed nor acted since.

   `null` where the user is not, and was not dropped from, inside `scope`, which
   may be a shadow root or a node already taken out of the document. The platform's
   retargeting answers that: a user inside a widget's shadow tree is inside the scope
   holding the widget.

   Where nobody restores one, as where a page's script or a widget took away the button
   the user pressed, `droppedLayer` puts them on the control now nearest to where it
   stood, a frame later, so their keys go on working there and no widget has to hand them
   on. An owner that has somewhere better to put them still does, then or later. Left
   where the browser put them are someone who was typing, as their next keys are words,
   someone who pressed with a pointer, as no ring would show where they now stood, and
   someone with no control in the window to go to.

   A hold is a reading and nothing more, so one its caller never restores, such as a
   batch's that commits, costs nothing. */
import { Effect, Layer } from "/vendor/effect-ui.js";
import { hostIn, upFrom } from "../lib/composed-tree.js";
import { registered } from "../lib/effect-helpers.js";
import { nextRender } from "../lib/frame-pass.js";
import {
  closestAcross,
  excludedByInert,
  isElement,
  nativeLayerHolding,
  renderedUnder,
} from "../shared/shadow-tree.js";
import {
  activeIn,
  deepFocus,
  drawn,
  landedOn,
  likeSelector,
  placeable,
  readCaret,
  staysFocused,
  tabStops,
  typesText,
} from "./focus-targets.js";
import { inputCount } from "./user-inputs.js";
import {
  focusDestination,
  lastPlace,
  onLocationChange,
  pressLed,
  userAt,
} from "./focus.js";

type StandInDestination = Element | boolean | null | void;
type StandInResult = StandInDestination | PromiseLike<StandInDestination>;
type StandIn = StandInResult | (() => StandInResult);
type FocusRestore = (...standIns: StandIn[]) => boolean | PromiseLike<boolean>;

// The node hidden, disabled or removed by a change that left the user with no current location.
const dropped = () => {
  const at = deepFocus();
  if (at && at !== document.body) return null;
  const { node } = lastPlace();
  return node && !staysFocused(node) ? node : null;
};

// A list of keyed items names its place by `key`, the attribute each item carries. The
// hold then reads the item the user is in and the order of every item at the hold,
// and its restore, after the held node, tries the item now carrying the same key, then
// the nearest item that survived after it, then before it, before the caller's own
// stand-ins: the user is never left on the body because the row they were on left the
// list. In an item it takes the control like the one the user was on, as Reply for
// Reply, or the item itself where it holds none, or where the user was in a widget's
// shadow tree. Where focus won't land on one, the restore goes on to the next.
export function holdFocus(
  scope: Element,
  { key = null }: { key?: string | null } = {},
): FocusRestore | null {
  const node = heldIn(scope);
  if (!node) return null;
  const restore = holdOn(node);
  const item = key && closestAcross(node, `[${key}]`);
  if (!item || !renderedUnder(item, scope)) return restore;
  const keyOf = (each: Element) => each.getAttribute(key);
  const items = () => [...scope.querySelectorAll(`[${key}]`)];
  const keys = items().map(keyOf);
  const at = keys.indexOf(keyOf(item));
  const like = item.contains(node) ? likeSelector(node) : null;
  return (...standIns) => {
    // Read once for the whole restore, as a neighbor is first asked for.
    let byKey: Map<string | null, Element> | undefined;
    const find = (value: string | null | undefined) => {
      byKey ??= new Map(items().map((each) => [keyOf(each), each]));
      const found = byKey.get(value ?? null);
      if (!found || !like || found.matches(like)) return found ?? null;
      return [...found.querySelectorAll(like)].find(drawn) ?? found;
    };
    // The item keyed the same is the same place, so the caret goes with the user; a
    // neighbor is another place, which this hold lands on with no caret.
    const neighbor = (value: string | null) => () => {
      const place = find(value);
      return Boolean(place && placeable(place) && focusDestination(place, "return"));
    };
    return restore(
      () => find(keys[at]),
      ...[...keys.slice(at + 1), ...keys.slice(0, at).reverse()].map(neighbor),
      ...standIns,
    );
  };
}

const heldIn = (scope: Element) => {
  // A scope in a frame's document reads that document's own focus.
  const at =
    scope.ownerDocument === document
      ? userAt()
      : deepFocus(activeIn(scope.ownerDocument));
  if (at && at !== scope.ownerDocument.body && renderedUnder(at, scope)) return at;
  // Asked of every node `move` inserts, so the cheap containment reading comes first.
  const { node } = lastPlace();
  return node && renderedUnder(node, scope) ? dropped() : null;
};

// The same reading with no scope, for an owner that learns which place it holds from
// the node: where the user is, or the node a change dropped them from. `null` where
// they have no current location, or on nothing a change took away.
export function holdCurrentLocation() {
  const node = userAt() ?? dropped();
  return node ? { node, restore: holdOn(node) } : null;
}

// The node a hold carried the user to from the one it held, with the input count then:
// the same place under a new node, so work waiting on the held node follows it there
// while the user has done nothing since (user-intent.js).
const carried: WeakMap<Element, { from: WeakRef<Element>; inputs: number }> =
  new WeakMap();
export const carriedFrom = (node: Element) => {
  const { from, inputs } = carried.get(node) ?? {};
  const held = from?.deref();
  return held && inputs !== undefined ? { from: held, inputs } : null;
};

const isCompletion = (value: StandInResult): value is PromiseLike<StandInDestination> =>
  value !== null &&
  typeof value === "object" &&
  "then" in value &&
  typeof value.then === "function";

function holdOn(held: Element): FocusRestore {
  const caret = readCaret(held);
  const first = (node: Element) => carriedFrom(node)?.from ?? node;
  const stands = () => {
    const { node, from } = lastPlace();
    return (
      deepFocus() === held || [node, from].some((at) => at && first(at) === first(held))
    );
  };
  // The user is there though a press has taken focus from it, which may be moving it to a
  // label's control. Focusing the held node would stop that.
  const pressed = deepFocus() !== held && userAt() === held;
  // Two holds in a row with no input between carry the same place on, so the record names
  // the node the first one held.
  const carry = (to: Element) => {
    if (to === held) return;
    const before = carriedFrom(held);
    const inputs = inputCount();
    const from = before?.inputs === inputs ? before.from : held;
    carried.set(to, { from: new WeakRef(from), inputs });
  };
  return (...standIns) => {
    if (!stands()) return false;
    // A layer in the top layer that made the held node inert as it closes, as the
    // kit's popover does with its popup, hands the user back itself once its close has
    // drawn.
    if (excludedByInert(held) && nativeLayerHolding(held)) return false;
    for (const standIn of [held, ...standIns]) {
      // A function stand-in that moved the user said a newer word, and no later stand-in
      // lands over it.
      if (!stands()) return false;
      const place = typeof standIn === "function" ? standIn() : standIn;
      // An asynchronous owner lands under its original input intent before returning
      // the destination. Continue its caret only while that exact editor still holds
      // focus; a Promise is never permission to find or focus another stand-in.
      if (isCompletion(place))
        return place.then((destination) => {
          if (
            !isElement(destination) ||
            !drawn(destination) ||
            deepFocus() !== destination
          )
            return false;
          focusDestination(destination, "return", { caret });
          return landedOn(destination);
        });
      if (place === true) return true;
      if (!isElement(place) || !placeable(place)) continue;
      if (place === held && (deepFocus() === held || pressed)) return true;
      // A stand-in that goes as focus reaches it is still the held place, so the next one,
      // or the hold around this one, can land them.
      carry(place);
      const landed = focusDestination(place, "return", { caret });
      if (!landed) continue;
      carry(landed);
      return true;
    }
    return false;
  };
}

const inWindow = (node: Element) => {
  const { top, bottom, left, right } = node.getBoundingClientRect();
  return bottom > 0 && top < innerHeight && right > 0 && left < innerWidth;
};
// The control nearest to `stood`, in the innermost box around it that has one: what was
// drawn again in place of `was`, else one like it, as the next row's Remove, else any; of
// those, the first after it, else the last before it. Where the user did nothing there,
// as the agent's change took it, only the same control drawn again is theirs: their next
// key would press another that they never aimed at.
function nearest(stood: Range, was: Element, acted: boolean): Element | null {
  const like = likeSelector(was);
  let box = isElement(stood.startContainer)
    ? stood.startContainer
    : upFrom(stood.startContainer);
  for (; box?.isConnected && box !== document.body; box = upFrom(box)) {
    const tree = stood.startContainer.getRootNode();
    const isAfter = (stop: Element) => stood.comparePoint(hostIn(stop, tree)!, 0) > 0;
    const around = tabStops(box).filter((stop) => !typesText(stop) && inWindow(stop));
    const stops = [
      ...around.filter(isAfter),
      ...around.filter((stop) => !isAfter(stop)).reverse(),
    ];
    const alike = stops.filter((stop) => stop.matches(like));
    const near =
      alike.find((stop) => stop.textContent === was.textContent) ??
      (acted ? (alike[0] ?? stops[0]) : null);
    if (near) return near;
    stood.setStartBefore(box);
    stood.collapse(true);
  }
  return null;
}
/** Keeps the user on a control where the one they were on goes and nobody puts them
 *  anywhere (see the header), for as long as the document's root stands. */
export const droppedLayer = Layer.effectDiscard(
  Effect.suspend(() => {
    // The browser keeps a range where its node stood as the nodes around it come and go.
    const stood = document.createRange();
    let inputs = 0;
    const standAt = (node: Element) => {
      if (!node.isConnected) return;
      stood.setStartBefore(node);
      stood.collapse(true);
    };
    return registered(() =>
      onLocationChange((node, cause) => {
        if (node) {
          inputs = inputCount();
          return standAt(node);
        }
        const held = cause === "drop" ? holdCurrentLocation() : null;
        if (!held || pressLed() || typesText(held.node)) return;
        standAt(held.node);
        const acted = inputCount() > inputs;
        nextRender(() => held.restore(() => nearest(stood, held.node, acted)));
      }),
    );
  }),
);
