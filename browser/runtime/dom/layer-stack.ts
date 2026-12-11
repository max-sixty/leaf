/* The layer stack: the native layers standing over the page, in the order they opened.

   One ordered list holds every popover and modal dialog standing over the page, oldest at
   the bottom. Each pushes an entry as it opens, so their order against each other is
   recorded when it happens rather than inferred from focus ancestry and open state at
   every read. `kind` reads each open layer's native mode (`popover` or `modal`); the dispatcher tiers the scopes over
   those that stand as a mode (`nativeModes`) and makes a modal a floor.

   A layer may open through a prototype method or through declarative popover activation,
   and a popover need not move focus into itself, so every opener declares its own
   opening here: the `showModal` and `showPopover` patches, and `beforetoggle` and `toggle`
   at the document and at each declared shadow boundary. `beforetoggle` makes a declarative
   opening visible synchronously to the command that caused it; `toggle` follows the
   completed native transition, and carries an opening whose earlier declarations this
   module was not yet listening for. An opening arrives once, so a declaration naming a
   layer the stack already holds leaves its entry where the arrival put it, however many
   more times that same opening is declared. The entry keeps the control the layer was
   opened from, its `source`: a declarative opening's (`popovertarget`, `commandfor`) as
   the toggle names it, and a scripted one's from the `showPopover` call itself, since
   the event retargets a source inside a shadow root to its host. Dismissal stays each
   layer's own `popover` or `closedby` value. A popover opened declaratively inside a
   shadow root nobody staged fires a `toggle` this module cannot hear, so it never
   reaches the stack; `shadowStage` is the declared route for a widget's shadow tree. A
   layer a script opens there, as a web component's dialog is, still joins the stack
   through the patches, so page keys don't act behind it, and the stack hears it close
   or leave the page.

   Where a press on a declarative control (`popovertarget`, `commandfor`) opens a layer,
   this module also does what that press owes the control. The platform's return on
   closing, like `closeNativeLayer`'s, hands the user back to wherever focus stood as
   the layer opened, and Safari and Firefox on macOS leave a pressed button unfocused,
   so the press puts the user on the control before its layer opens. Any other opening
   that names a source, a scripted one or one a hover starts, leaves focus where it
   was. A control that opens a popover declares `aria-expanded`, and this module keeps
   it current on declarative and scripted openings alike, through every closing, light
   dismissal included, so a control's face can follow it as well as a reader's. The
   widget moves the user into the layer, where it has a control to land on, from its
   `toggle` event.

   A hint popover (`popover="hint"`), as a preview is (annotations/preview.js), holds no control and
   takes no key, and the platform closes it as any other popover opens, so it joins no
   stack: the dispatcher tiers no scope over it, its opening changes nothing a modal
   admits and expands no control its `source` names, and its closing hands nobody back.

   A read lists the entries whose surface stands now, as the browser has them, wherever
   they sit, so a dialog closed by script beneath another layer cannot linger as a false
   floor, and changes nothing. The stack lets go of a closed layer as the browser's
   `toggle` or `close` says it closed, a task after the close, and of a layer taken out of
   the document, which the browser closes with no event, at the change that took it
   out. Modal entry
   dismisses auto and hint popovers through the platform contract; a later opening joins as a new layer rather than preserving a hidden entry.
   The platform spares the popovers a modal dialog stands in, reading that nesting from
   the tree where a popover's comes from its `source`. So a modal opened from a control
   in a popover joins it for that opening (`showNativeLayer`'s `source`): runtime
   chrome carries its styling scope when the popover is authored outside its home.
   The popover, with any draft written in it, still stands when the modal closes;
   the dialog returns to its home as it closes, or as the popover does.
   While a modal stands over an owner, the page beneath is inert, so no press then is
   one away from that owner (`nativeModalAdmits`).
   An owner that reads where the user is before its modal opens dismisses those same
   popovers first (`dismissPopovers`), so the reading finds the user already handed back
   from them.

   Whether a node is one of these layers, or stands in one as rendered, is asked of
   `lib/shadow-tree.js` (`nativeLayerKind`, `isNativeLayer`, `nativeLayerHolding`), below this module and the
   modules it imports, so focus and inertness ask it too. Every reader that treats the top
   layer differently asks there: an anchor cannot reach out of it, it paints over every
   page level, and a cluster keeps its options open while the user visits one.

   Tab is the browser's in every layer. A modal makes the rest of the page inert, so the
   browser walks the user through the modal's stops in its own order, into and out of
   embedded frames, and past either end to its own interface and back, which is how a
   native modal dialog is meant to behave. Rejected: a Leaf loop wrapping Tab from one
   end of a modal to the other. It had to predict the browser's order to find the ends,
   and each prediction missed stops the browser takes (an editable box, a scroll box, a
   positive `tabindex`, a radio group's members), stranding them out of the keyboard's
   reach, and it needed a message protocol to carry Tab across a sample's frame.

   What Escape takes off is not recorded here, and not recorded anywhere: every step is
   read off the state standing in front of the user, by the owner of that state, through
   `pageRung` and the scopes each owner declares. `register.js` orders those steps and
   `dispatch.js` resolves one of them per press. This module answers only which native
   layers the browser is holding, because that is the one fact about the scene that its
   own DOM cannot be asked for in order. */

import { releaseFocus, closeLayer, handBack } from "./focus-layers.js";
import { focused, focusDestination } from "./focus.js";
import {
  invalidate,
  invalidation,
  readAtom,
  type AtomRead,
} from "../base/state-atom.js";
import { canPlaceFocus } from "./focus-targets.js";
import { move } from "./dom-move.js";
import { renderedUnder } from "../lib/shadow-tree.js";
import {
  isHTML,
  isNativeLayer,
  nativeLayerHolding,
  nativeLayerKind,
} from "../lib/shadow-tree.js";
import { watchOwner } from "./arrivals.js";
import { keeps } from "../lib/keeps.js";

// A host styles its own chrome when a modal carries it into another shadow tree.
// Layer ordering and native opening need no stylesheet from the page.
let styleChrome: ((root: ShadowRoot) => void) | null = null;
export function installLayerStyleIntegration(
  style: (root: ShadowRoot) => void,
) {
  styleChrome = style;
}
// Chrome carried into `layer`, as a modal into an authored popover or a preview into
// an authored modal dialog, takes the chrome's styles into the shadow tree `layer`
// stands in, where it stands in one.
export function carryChromeStyles(layer: Element) {
  const root = layer.getRootNode();
  if (root instanceof ShadowRoot) styleChrome?.(root);
}

type NativeLayer = {
  root: HTMLElement;
  readonly kind: ReturnType<typeof nativeLayerKind>;
  active: () => boolean;
  fromNowhere: boolean;
  opener: Element | null;
  source: Element | null;
  // Stops the watch that lets go of the layer as it leaves the page (`pushNativeLayer`).
  unwatch: () => void;
};
type ModalHome = {
  home: NonNullable<HTMLDialogElement["parentNode"]>;
  chrome: boolean;
  scope: HTMLElement | null;
};
let entries: NativeLayer[] = [];
// Moves once a layer has opened or closed, so a reading of the layers through `get`
// (`nativeLayers`, `nativeModes`) reads them again then: at once where Leaf opens or
// closes the layer (`showModal`, `showPopover`, `closeNativeLayer`), and otherwise at the
// `toggle` or `close` the browser fires a task after the change.
const layersMoved = invalidation();
const moveLayers = () => invalidate(layersMoved);
const watchedRoots = new WeakSet();
const nativeDialogShowModal = HTMLDialogElement.prototype.showModal;
const nativePopoverShow = HTMLElement.prototype.showPopover;
// The popover a `showPopover` call is opening, and the source the call names, while it
// opens: its `beforetoggle` is a scripted opening rather than a press on its control,
// and the call names its source in an engine whose event doesn't carry it.
let scripted: { layer: HTMLElement; source: Element | null } | null = null;

function keepExpanded(control: Element | null | undefined, open: boolean) {
  if (control?.hasAttribute("aria-expanded"))
    keeps(control, "aria-expanded", String(open));
}

// Let go of each layer that closed. Its watch stops once it is out of the stack, since
// a stopped watch says its layer left (`leave`).
function prune() {
  const open: NativeLayer[] = [];
  const closed: NativeLayer[] = [];
  for (const entry of entries) (entry.active() ? open : closed).push(entry);
  entries = open;
  for (const entry of closed) entry.unwatch();
}
// Let go of each layer that closed, and move the readings of the layers.
function settle() {
  prune();
  moveLayers();
}
// A layer that left the page, let go of as it leaves (`pushNativeLayer`).
function leave(left: NativeLayer) {
  if (!entries.includes(left)) return;
  entries = entries.filter((entry) => entry !== left);
  left.unwatch();
  moveLayers();
}

// An open entry is left alone wherever it sits, and not merely where it is already on
// top: `toggle` is queued rather than synchronous, so moving a layer on that last
// declaration would make it the newest thing on the stack after something else opened over
// it. A closed entry is pruned and an actual reopening joins at the top.
const isHint = (node: Element) => node.getAttribute("popover") === "hint";
function pushNativeLayer(node: HTMLElement, source: Element | null = null) {
  if (isHint(node)) return null;
  const at = entries.findIndex((entry) => entry.root === node);
  const existing = at < 0 ? null : entries[at];
  if (existing?.active()) return existing;
  prune();
  const holding = focused(readAtom);
  // `beforetoggle` announces a declarative opening before :popover-open applies: the
  // entry stands from then on and is listed once the browser has the layer open, so a
  // press reads it as the browser has it, and a reading through `get` reads it again at
  // the `toggle` that follows.
  // The browser closes a layer taken out of the page with no event, so the stack lets
  // go of it as it leaves, wherever it stood, a web component's own shadow root or one
  // inside another included (dom/arrivals.js, `watchOwner`). One still opening stands
  // in the page, not yet open, and stays. Its closing is heard on the layer itself too
  // (`closingOnce`), since `beforetoggle`, `toggle` and `close` stay in the tree they
  // fire in, and a layer can stand in, or move into, a tree where the stack has no
  // listener of its own (`watchLayers`).
  const stop = watchOwner(node, { disconnect: () => leave(entry) });
  node.addEventListener("beforetoggle", closingOnce, true);
  node.addEventListener("toggle", changedOnce, true);
  node.addEventListener("close", closedOnce, true);
  const entry: NativeLayer = {
    root: node,
    get kind() {
      return nativeLayerKind(node);
    },
    active: () => isNativeLayer(node),
    fromNowhere: !holding || holding === document.body,
    opener: holding && holding !== document.body ? holding : null,
    source,
    unwatch: () => {
      stop();
      node.removeEventListener("beforetoggle", closingOnce, true);
      node.removeEventListener("toggle", changedOnce, true);
      node.removeEventListener("close", closedOnce, true);
    },
  };
  entries.push(entry);
  return entry;
}

// A layer opened while nothing held focus has nobody to hand focus back to as it closes,
// so the browser leaves focus on the hidden control it held until the next rendering
// update drops it, and a key pressed in that frame was dispatched from a control the
// user can no longer see. Closing such a popover lets go at once, as its opening found
// the user: having no current location. A modal is still modal as it announces its close, with the
// page behind it inert, so a let-go there lands no one and only takes the body's stop
// and gives it back; the modal's owner lands the user as it closes it (the Page Map's
// cancellation returns to its opener or reading position; the command reference closes).
// A modal standing in a closing popover (`seatModal`) goes with it, as the popover's own
// nested popovers do, rather than stay modal inside a box no longer shown.
function closing(event: ToggleEvent) {
  if (event.newState !== "closed") return;
  const entry = entries.find((candidate) => candidate.root === event.target);
  queueMicrotask(moveLayers);
  keepExpanded(entry?.source, false);
  if (entry?.kind === "popover")
    for (const layer of nativeLayers().toReversed())
      if (layer.kind === "modal" && renderedUnder(layer.root, entry.root))
        closeNativeLayer(layer.root);
  if (
    entry?.kind === "popover" &&
    entry.fromNowhere &&
    !document.documentElement.inert &&
    canPlaceFocus() &&
    renderedUnder(focused(readAtom), entry.root)
  )
    releaseFocus();
}

HTMLDialogElement.prototype.showModal = function () {
  const entry =
    nativeLayerKind(this) !== "modal" ? pushNativeLayer(this) : null;
  try {
    return nativeDialogShowModal.call(this);
  } finally {
    // An opening that threw, or that a listener cancelled, leaves no layer.
    if (entry) settle();
  }
};

HTMLElement.prototype.showPopover = function (options) {
  const opening = nativeLayerKind(this) !== "popover";
  const entry = opening ? pushNativeLayer(this) : null;
  const was = scripted;
  scripted = { layer: this, source: options?.source ?? null };
  try {
    nativePopoverShow.call(this, options);
    if (entry && options?.source) entry.source = options.source;
  } finally {
    scripted = was;
    if (entry) settle();
  }
};

// The runtime opens its native layers through this operation. A sample suppresses the
// platform's automatic focusing steps before opening: they can reveal the containing
// frame even when the child already holds focus, and take focus from the page around
// it when the child doesn't. Its owner places focus explicitly through
// focusDestination, which prevents native scrolling. Restoring the layer afterward
// moves no focus. Authored scripts and packages keep the native methods, whose
// openings this module hears all the same; this is the runtime's navigation contract.
// A dialog that is a popover (`<dialog popover>`) opens as one, so its own
// `popovertarget` controls and light dismissal close it; `modal` says how any other
// dialog opens. A hint takes no key, and a layer opened only to show what it holds
// (`focus: false`), as travel opens one, leaves the user where they stand, so either
// opening suppresses those focusing steps too, which a dialog's would otherwise run.
export function showNativeLayer(
  layer: HTMLDialogElement,
  options?: { source?: Element; modal?: boolean; focus?: boolean },
): void;
export function showNativeLayer(
  layer: HTMLElement,
  options?: { source?: HTMLElement; modal?: boolean; focus?: boolean },
): void;
export function showNativeLayer(
  layer: HTMLElement,
  {
    source,
    modal = true,
    focus = true,
  }: { source?: Element; modal?: boolean; focus?: boolean } = {},
) {
  const withholdFocus =
    (!focus || Boolean(document.documentElement.lfSample) || isHint(layer)) &&
    !layer.inert;
  if (withholdFocus) layer.inert = true;
  try {
    if (layer instanceof HTMLDialogElement && !layer.hasAttribute("popover")) {
      if (modal) {
        if (source) seatModal(layer, source);
        layer.showModal();
      } else layer.show();
    } else {
      if (source && !isHTML(source))
        throw new TypeError("A popover source must be an HTML element");
      layer.showPopover(source ? { source } : undefined);
    }
  } finally {
    if (withholdFocus) layer.inert = false;
  }
}

// Native modal entry preserves its source popover only when the modal stands inside
// it. A runtime dialog can cross from chrome into an authored popover: carry its
// private styling scope with it, and adopt the same sheet if that popover is in a
// shadow tree. The source popover and its controls then survive under the modal,
// without a second reopening or focus-return mechanism. Other dialogs keep the
// styles of their own home, so only move within that home. A foreign seat can leave
// with its widget or revision. Native removal keeps a dialog's open attribute and
// emits no close event, so the shared connection lifetime closes and restores it.
const modalHomes = new WeakMap<HTMLDialogElement, ModalHome>();
function seatModal(dialog: HTMLDialogElement, source: Element) {
  let place = modalHomes.get(dialog);
  if (!place) {
    const parent = dialog.parentNode;
    if (!parent) throw new Error("A modal dialog needs a connected home");
    place = {
      home: parent,
      chrome: Boolean(dialog.closest(".lf-chrome")),
      scope: null,
    };
    modalHomes.set(dialog, place);
    const home = place;
    const restore = () => {
      if (dialog.parentNode !== home.home) move(home.home, dialog);
      home.scope?.remove();
    };
    dialog.addEventListener("close", () => {
      if (!dialog.open) restore();
    });
    watchOwner(dialog, {
      disconnect() {
        if (dialog.parentNode === home.home) return;
        closeNativeLayer(dialog);
        restore();
      },
    });
  }
  const holder = nativeLayerHolding(source);
  let seat = place.home;
  if (holder && nativeLayerKind(holder) === "popover") {
    if (renderedUnder(holder, place.home)) seat = holder;
    else if (place.chrome) {
      if (!place.scope) {
        place.scope = document.createElement("div");
        place.scope.className = "lf-chrome";
      }
      carryChromeStyles(holder);
      if (place.scope.parentNode !== holder) move(holder, place.scope);
      seat = place.scope;
    }
  }
  if (dialog.parentNode !== seat) move(seat, dialog);
}

// Closing a native layer may return focus to a remembered opener, including one
// in another modal that escapes ancestor inertness. Inhibit those roots only for
// an actual native close; generic disclosure closes have no native return to stop.
export function closeNativeLayer(layer: HTMLElement) {
  // A dialog standing as a popover closes as one.
  const dialog =
    layer instanceof HTMLDialogElement && nativeLayerKind(layer) !== "popover";
  if (dialog ? !layer.open : !isNativeLayer(layer)) return;
  // A hint never held the user, so closing one hands nobody back.
  if (isHint(layer)) return layer.hidePopover();
  const currentLocation = focused(readAtom);
  const returnTo = entries.find((entry) => entry.root === layer)?.opener;
  const returnLocally =
    document.documentElement.lfSample &&
    currentLocation &&
    renderedUnder(currentLocation, layer);
  const inhibited = document.documentElement.lfSample
    ? [
        document.documentElement,
        ...nativeLayers()
          .filter((entry) => entry.kind === "modal")
          .map((entry) => entry.root),
      ].filter((node) => !node.inert)
    : [];
  closeLayer(
    () => {
      for (const node of inhibited) node.inert = true;
      try {
        if (dialog) layer.close();
        else layer.hidePopover();
      } finally {
        for (const node of inhibited) node.inert = false;
      }
    },
    returnLocally &&
      (() => {
        if (!canPlaceFocus()) return;
        if (returnTo) handBack(returnTo);
        else releaseFocus();
      }),
  );
  moveLayers();
}

// Each native layer once it has opened or closed, in the document or any stage, where
// `toggle` does not reach the document: what a modal admits changes with it
// (`nativeModalAdmits`). Returns the call that stops listening.
const changeListeners: Set<(event: ToggleEvent) => void> = new Set();
export function watchLayerChanges(listener: (event: ToggleEvent) => void) {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}
const changed = (event: ToggleEvent) => {
  if (
    !(event.target instanceof HTMLElement) ||
    !event.target.matches("[popover], dialog") ||
    isHint(event.target)
  )
    return;
  settle();
  for (const listener of changeListeners) listener(event);
};
// A layer's closing, each heard once: at the document or a stage as it passes there,
// else on a layer the stack holds, wherever it stands (`pushNativeLayer`).
const heard = new WeakSet<Event>();
const once =
  <E extends Event>(handle: (event: E) => void) =>
  (event: E) => {
    if (heard.has(event)) return;
    heard.add(event);
    handle(event);
  };
const closingOnce = once(closing);
const changedOnce = once(changed);
// A dialog's `close`, which an engine that fires no `toggle` for a dialog still fires.
const closedOnce = once(settle);

export function watchLayers(root: {
  addEventListener(
    type: "beforetoggle" | "toggle" | "close",
    listener: (event: ToggleEvent) => void,
    capture: boolean,
  ): void;
}) {
  if (watchedRoots.has(root)) return;
  watchedRoots.add(root);
  // Native dialog commands also announce their opening here, without invoking
  // the patched prototype. Nonmodal show() entries are pruned by isNativeLayer().
  const opened = (event: ToggleEvent) => {
    if (
      event.newState !== "open" ||
      !(event.target instanceof HTMLElement) ||
      !event.target.matches("[popover], dialog") ||
      isHint(event.target)
    )
      return;
    const call = scripted?.layer === event.target ? scripted : null;
    const source = call ? call.source : (event.source ?? null);
    if (event.type === "beforetoggle") {
      if (
        !call &&
        source instanceof HTMLElement &&
        source.matches("[popovertarget], [commandfor]") &&
        canPlaceFocus() &&
        focused(readAtom) !== source
      )
        focusDestination(source, "press");
      keepExpanded(source, true);
    }
    pushNativeLayer(event.target, source);
  };
  root.addEventListener("beforetoggle", opened, true);
  root.addEventListener("beforetoggle", closingOnce, true);
  root.addEventListener("toggle", opened, true);
  root.addEventListener("toggle", changedOnce, true);
  root.addEventListener("close", closedOnce, true);
}

watchLayers(document);

// The layers the browser is holding, bottom to top.
export function nativeLayers(get: AtomRead = readAtom) {
  get(layersMoved);
  return entries.filter((entry) => entry.active());
}

// The layers that stand as a mode over the keys beneath them: every modal, every auto
// popover, and a manual popover while focus is inside it (a hint popover never joins the
// stack). The platform closes auto popovers on Escape and never a manual one, so a
// manual popover the user is not in, such as a hover card, holds no step of its own and
// covers none beneath it. Focus is inside a popover where the popover matches
// `:focus-within`, which sees into a closed shadow tree as no reading of the focused
// element can; reading focus through `get` reads it again as focus moves.
export function nativeModes(get: AtomRead) {
  focused(get);
  return nativeLayers(get).filter(
    (entry) =>
      entry.kind !== "popover" ||
      entry.root.popover !== "manual" ||
      entry.root.matches(":focus-within"),
  );
}

// Same-origin embedded pages consult the native owner of the document holding their
// frame. The bridge exposes the owner's reading, never a second stack. An ordinary
// host without Leaf cannot supply opening order: require containment in every open
// modal there, so an unobserved layer never becomes evidence that a child was shown.
const NATIVE_LAYERS = Symbol.for("leaf.nativeLayers");
Object.defineProperty(document, NATIVE_LAYERS, { value: nativeLayers });
export function nativeModalAdmits(node: Element) {
  const owner: Document & { [NATIVE_LAYERS]?: () => NativeLayer[] } =
    node.ownerDocument;
  const reading = owner[NATIVE_LAYERS];
  if (reading) {
    const modal = reading().findLast((layer) => layer.kind === "modal")?.root;
    return !modal || renderedUnder(node, modal);
  }
  return [...owner.querySelectorAll("dialog")]
    .filter((dialog) => nativeLayerKind(dialog) === "modal")
    .every((modal) => renderedUnder(node, modal));
}

// The auto and hint popovers standing, which a modal's entry dismisses where the modal
// stands in none of them, closed newest first. A manual popover is its owner's to close,
// there as on the page.
export function dismissPopovers() {
  for (const entry of nativeLayers().toReversed())
    if (entry.kind === "popover" && entry.root.popover !== "manual")
      closeNativeLayer(entry.root);
}
