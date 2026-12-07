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

   Nothing is owed while the user is still on the held node and it is drawn, and
   nothing once focus has been placed anywhere since the hold began: a user who moved on
   during a wait, or an owner inside the change that landed them itself, said the newer
   word, as with `handBack`. A restore putting the user back in the place it held is not
   a newer word, so holds nest; a function stand-in is the owner's own act, and wherever
   it moves focus is a placement to every other hold.

   A widget's hold (`holdFocus` with `alike: false`) also puts the user back only while
   their focus is lost, on the body or on a node no longer drawn, and tries where they
   last stood before the place it held, so a widget's hold and the one around it, which
   lose the same focus, need no order among them. Other holds keep their place across a
   closing layer's hand-back to its opener.

   A change can also run before the owner that hands the user on: a widget rebuilding
   its tree drops the box a later pass draws again elsewhere, and focus is on the body
   before any hold is read. So a hold read while the user has no current location holds
   the node that change dropped them from, while it is not drawn and they have neither
   been placed nor acted since.

   `null` where the user is not, and was not dropped from, inside `scope`, which
   may be a shadow root or a node already taken out of the document. The platform's
   retargeting answers that: a user inside a widget's shadow tree is inside the scope
   holding the widget.

   A hold is a reading and nothing more, so one its caller never restores, such as a
   batch's that commits, costs nothing: `focus.ts`'s listener counts placements
   for every hold, and a hold compares the count it began at. */
import {
  eachRenderedElement,
  isElement,
  renderedParent,
  renderedUnder,
  shadowHost,
} from "../lib/shadow-tree.js";
import {
  activeIn,
  deepFocus,
  drawn,
  focusLost,
  inputCount,
  landedOn,
  likeSelector,
  placeable,
  readCaret,
} from "./focus-targets.js";
import {
  focusDestination,
  focused,
  getLastLocation,
  getPlacements,
  heldByLabel,
  standingFor,
  withRestoring,
} from "./focus.js";
import { readAtom } from "../base/state-atom.js";

type StandInDestination = Element | boolean | null | void;
type StandInResult = StandInDestination | PromiseLike<StandInDestination>;
type StandIn = StandInResult | (() => StandInResult);
type FocusRestore = (...standIns: StandIn[]) => boolean | PromiseLike<boolean>;

// Containers currently holding a rescued Leaf editor while it moves between seats or
// awaits placement (composer bar during `restoreFab`, or the reply park in `replies.ts`).
// A widget's `holdFocus(..., { alike: false })` yields only to these explicit handoffs,
// never to an arbitrary hidden or inert container outside its scope.
const transferring = new WeakMap<Element, number>();
export function markTransferring(container: Element): () => void {
  transferring.set(container, (transferring.get(container) ?? 0) + 1);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const next = (transferring.get(container) ?? 1) - 1;
    if (next <= 0) transferring.delete(container);
    else transferring.set(container, next);
  };
}
const isTransferring = (node: Element) => {
  for (let at: Element | null = node; at; at = renderedParent(at))
    if ((transferring.get(at) ?? 0) > 0) return true;
  return false;
};

// The node hidden or removed by a change that left the user with no current location.
const dropped = () => {
  const at = deepFocus();
  if (at && at !== document.body) return null;
  const node = getLastLocation();
  return node && !drawn(node) ? node : null;
};

// A list of keyed items names its place by `key`, the attribute each item carries. The
// hold then reads the item the user is in and the order of every item at the hold,
// and its restore, after the held node, tries the item now carrying the same key, then
// the nearest item that survived after it, then before it, before the caller's own
// stand-ins: the user is never left on the body because the row they were on left the
// list. Where focus won't land on one, the restore goes on to the next. With `alike`
// false it lands on the item itself, a stop lent where it is no control, and never on
// a control in it chosen by its tag and classes nor on one a boxless item draws first:
// where an item takes no focus, it tries the next node its key marks, then the next
// key's, and it restores only while the user's focus is lost, first where they last
// stood (the header's account of a widget's hold). `owns` says which keyed items are
// the scope's own, where a scope holds another's, as a widget holds a nested widget
// whose keys are its own.
export function holdFocus(
  scope: Element,
  {
    key = null,
    alike = true,
    owns = () => true,
  }: { key?: string | null; alike?: boolean; owns?: (item: Element) => boolean } = {},
): FocusRestore | null {
  const node = heldIn(scope);
  if (!node) return null;
  const restore = holdOn(node, { itself: !alike });
  // A widget's hold leaves focus that isn't lost where the user has it, before any
  // search of the items. The place last heard of can be one they have since left, as
  // for a frame they went on into. A focused editor rescued out of `scope` into a
  // container marked for an active editor transfer (`markTransferring`) is owned by
  // that transfer, not lost by `scope`.
  const rescuedOut = () =>
    ((deepFocus() === node && node.isConnected && !renderedUnder(node, scope)) ||
      !node.isConnected) &&
    isTransferring(node);
  const guarded = (each: FocusRestore): FocusRestore =>
    alike
      ? each
      : (...standIns) =>
          rescuedOut() || !focusLost() ? deepFocus() === node : each(...standIns);
  if (!key) return guarded(restore);
  const isItem = (each: Element) => each.matches(`[${key}]`) && owns(each);
  let item: Element | null = node;
  while (item && !isItem(item)) item = renderedParent(item);
  if (!item || item === scope || !renderedUnder(item, scope)) return guarded(restore);
  // The items are read in the tree the held one stands in, which is the scope's own or a
  // shadow tree inside it.
  const tree = item.getRootNode() === scope.getRootNode() ? scope : item.getRootNode();
  const items = () =>
    [...tree.querySelectorAll(`[${key}]`)].filter(
      (item) => renderedUnder(item, scope) && owns(item),
    );
  // A key marking several nodes of one place counts once, where it first stands.
  const keys = [...new Set(items().map((each) => each.getAttribute(key)))];
  const at = keys.indexOf(item.getAttribute(key));
  const order = [keys[at], ...keys.slice(at + 1), ...keys.slice(0, at).reverse()];
  // In an item, the control like the one the user was on, as Remove for Remove, read
  // in the item's own tree, or the item itself where it holds none. Where the user was
  // in a host's shadow tree, as on a copy button's own button, the way down to that
  // node, one control like it per tree, so the restore lands where keys reach the
  // control and not on a host that takes focus and passes no key on.
  // Not lib/shadow-tree.js's `hostIn`, which answers null where the climb leaves the item's tree:
  // this keeps the outermost host it reached.
  let control = node;
  const within: string[] = [];
  while (control.getRootNode() !== item.getRootNode()) {
    const host = shadowHost(control.getRootNode());
    if (!host) break; // Slotted document controls already name their native kind.
    within.unshift(likeSelector(control));
    control = host;
  }
  const like = likeSelector(control);
  const inside = (place: Element) => {
    for (const selector of within) {
      const next = place.shadowRoot?.querySelector(selector);
      if (!drawn(next)) break;
      place = next as Element;
    }
    return place;
  };
  const [same, ...rest] = order;
  return guarded((...standIns) => {
    // The items now present, by key, read once for the whole restore: a list whose keys
    // all changed tries every held key against it.
    let byKey: Map<string | null | undefined, Element[]> | null = null;
    const keyed = (value: string | null | undefined) => {
      if (!byKey) {
        byKey = new Map();
        for (const each of items()) {
          const at = each.getAttribute(key);
          let group = byKey.get(at);
          if (!group) {
            group = [];
            byKey.set(at, group);
          }
          group.push(each);
        }
      }
      return byKey.get(value) ?? [];
    };
    // The drawn item keyed so, where a hidden copy of it stands too. One key may mark
    // several nodes of one place, as a diff line's text and its gutter's Comment: the one
    // like the control the user was on, or holding one, comes first.
    // Read in the item's own tree, as `like` was (`eachRenderedElement`, entering no
    // host's root).
    const matching = (root: Element): Element | null => {
      if (root.matches(like) && drawn(root)) return root;
      let found: Element | null = null;
      eachRenderedElement(
        root,
        (child) => {
          found ??= matching(child);
        },
        () => null,
      );
      return found;
    };
    const find = (value: string | null | undefined) => {
      const found = keyed(value).filter(placeable);
      const alikeControl =
        found.find((each) => each.matches(like)) ?? found.map(matching).find(Boolean);
      return alikeControl ? inside(alikeControl) : (found[0] ?? null);
    };
    // The item keyed the same is the same place, so the caret goes with the user; a
    // neighbour is another place, which this hold lands on with no caret.
    const neighbour = (value: string | null | undefined) => () => {
      if (!alike)
        return keyed(value).some(
          (each) =>
            placeable(each) && focusDestination(each, "return", { itself: true }),
        );
      const place = find(value);
      return Boolean(place && focusDestination(place, "return"));
    };
    if (!alike) {
      // The user's own node where it survived, before any search of the items.
      if (drawn(node) && restore()) return true;
      return restore(
        ...keyed(same).filter(placeable),
        ...rest.map(neighbour),
        ...standIns,
      );
    }
    return restore(() => find(same), ...rest.map(neighbour), ...standIns);
  });
}

const heldIn = (scope: Element) => {
  const held = heldByLabel();
  if (held) return renderedUnder(held, scope) ? held : null;
  const currentLocation = standingFor(
    deepFocus(activeIn(scope.getRootNode()) ?? activeIn(scope.ownerDocument)),
  );
  if (
    currentLocation &&
    currentLocation !== document.body &&
    renderedUnder(currentLocation, scope)
  )
    return currentLocation;
  // Asked of every node `move` inserts, so the cheap containment reading comes first.
  const node = getLastLocation();
  return node && renderedUnder(node, scope) ? dropped() : null;
};

// The same reading with no scope, for an owner that learns which place it holds from
// the node: where the user is, or the node a change dropped them from. `null` where
// they have no current location, or on nothing a change took away.
export function holdCurrentLocation() {
  const at = focused(readAtom);
  const node = at && at !== document.body ? at : dropped();
  return node ? { node, restore: holdOn(node) } : null;
}

// The node a hold carried the user to from the one it held, with the input count then:
// the same place under a new node, so work waiting on the held node follows it there
// while the user has done nothing since (user-intent.js).
const carried: WeakMap<Element, { from: Element; inputs: number }> = new WeakMap();
export const carriedFrom = (node: Element) => carried.get(node) ?? null;

const isCompletion = (value: StandInResult): value is PromiseLike<StandInDestination> =>
  value !== null &&
  typeof value === "object" &&
  "then" in value &&
  typeof value.then === "function";

function holdOn(held: Element, { itself = false } = {}): FocusRestore {
  const caret = readCaret(held);
  const began = getPlacements();
  return (...standIns) => {
    if (getPlacements() !== began) return false;
    // A widget's hold tries where the user last stood, as where another hold put them
    // back, if it stands again, before the place it held: every widget's hold that
    // lost the same focus lands there, whichever runs first. Another hold keeps its
    // place over a closing layer's hand-back, which also moves where the user stood.
    const latest = itself ? getLastLocation() : null;
    const back = latest && latest !== held && drawn(latest) ? [latest] : [];
    for (const standIn of [...back, held, ...standIns]) {
      // A reader of a restore before, or a function stand-in, that moved the user said
      // a newer word, and no later stand-in lands over it.
      if (getPlacements() !== began) return false;
      // A function runs as the owner's own act, so whatever it does with focus counts
      // as a placement to every other hold; only the move back to the held place does not.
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
          return withRestoring(() => {
            focusDestination(destination, "return", { caret });
            return landedOn(destination);
          });
        });
      if (place === true) return true;
      if (!isElement(place) || !placeable(place)) continue;
      // A label press holds the user on the node it held while it leaves DOM focus to
      // the platform, which may be moving it to the label's control as the press
      // begins: focusing the held node then would stop that move.
      if (place === held && (deepFocus() === held || heldByLabel() === held))
        return true;
      const landed = withRestoring(() =>
        focusDestination(place, "return", { caret, itself }),
      );
      if (landed) {
        // Two holds in a row with no input between carry the same place on, so the
        // record names the node the first one held.
        const before = carriedFrom(held);
        if (landed !== held)
          carried.set(
            landed,
            before?.inputs === inputCount()
              ? before
              : { from: held, inputs: inputCount() },
          );
        return true;
      }
    }
    return false;
  };
}
