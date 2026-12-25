/* The native layers standing over the page: the popovers and modal dialogs the browser
   holds in its top layer, in the order they opened, and what their openings and closings
   owe a control and the user.

   Leaf hears a layer open and close as the browser announces it, and `beforetoggle`,
   `toggle` and `close` stay in the tree they fire in, so each root Leaf enrolls hears its
   own (`hearLayers`): the document from its root's subscription (`hearDocumentLayers`,
   document-root.ts), each shadow root a widget stages as it is staged
   (shadow-stage.ts), and each declared shadow root of the page as the root draws it
   (readings/authored-tree.ts). Every opening reports the layer, whoever opened it: Leaf,
   the page's markup or a script. An opening is reported as it is announced
   (`beforetoggle`), so the command that caused it reads it at once, and read again once
   the task that opened it has run, when its kind shows; a popover counts from its
   `beforetoggle` at its target unless a listener there cancels it, because a press on a
   `popovertarget` control re-reads before the browser shows it. A closing
   lets go of the layer as the browser says it closed, and of a layer taken out of the
   page, which the browser closes with no event, as it leaves (dom/arrivals.js,
   `watchOwner`), as a kit's tooltip leaves with its view. A read lists the reported
   layers the browser holds now, as it holds them (`nativeLayers`), so a dialog closed by
   script beneath another layer stands nowhere.

   A layer that opens in a shadow root no one enrolled, as a web component's own does, is
   heard by nobody. A user inside one still has it around them, since the keyboard reads
   each layer it climbs through from the user (keyboard/key-location.ts), unless its root
   is closed, which hides it from the climb. One they aren't in, such as a menu a
   component opened without moving focus, keeps no key from Leaf, so Escape there takes
   Leaf's next step rather than the browser's closing it, and its control's
   `aria-expanded` is the component's to keep.

   A control that opens a popover declares `aria-expanded`, and the opening that names
   it as its source (`ToggleEvent.source`) keeps it current, through every closing,
   light dismissal included, so a control's face can follow it as well as a reader's.
   The widget moves the user into the layer, where it has a control to land on, from its
   `toggle` event. Where focus goes as a layer opens and closes is the browser's: Safari
   and Firefox on macOS leave a pressed button unfocused, so the platform's return as a
   popover a page's `popovertarget` opened closes hands the user back to wherever focus
   stood as it opened.

   A hint popover (`popover="hint"`) holds no control and takes no key, and the platform
   closes it as any other popover opens, so it is no layer here: its opening changes
   nothing a modal admits and expands no control, and its closing hands nobody back.

   Whether a node is one of these layers, or stands in one as rendered, is asked of
   `lib/shadow-tree.js` (`nativeLayerKind`, `isNativeLayer`, `nativeLayerHolding`), so
   focus and inertness ask it too. Every reader that treats the top layer differently
   asks there: an anchor cannot reach out of it, it paints over every page level, and a
   cluster keeps its options open while the user visits one.

   Tab is the browser's in every layer. A modal makes the rest of the page inert, so the
   browser walks the user through the modal's stops in its own order, into and out of
   embedded frames, and past either end to its own interface and back, which is how a
   native modal dialog is meant to behave. Rejected: a Leaf loop wrapping Tab from one
   end of a modal to the other. It had to predict the browser's order to find the ends,
   and each prediction missed stops the browser takes (an editable box, a scroll box, a
   positive `tabindex`, a radio group's members), stranding them out of the keyboard's
   reach, and it needed a message protocol to carry Tab across a sample's frame.

   What Escape takes off is not recorded here: the keyboard reads the layers as part of
   where the user is (keyboard/key-location.ts), and its fold leaves Escape to the browser
   past a layer (keyboard/key-reading.ts). */

import { Effect, Stream, Subscription } from "/vendor/effect-ui.js";
import { releaseFocus, handBack } from "./focus-layers.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { canPlaceFocus, deepFocus } from "./focus-targets.js";
import {
  isElement,
  isNativeLayer,
  nativeLayerKind,
  popoverOpener,
  renderedParent,
  renderedUnder,
} from "../lib/shadow-tree.js";
import { authorWrote } from "../base/ui-marks.js";
import { keeps } from "../lib/keeps.js";
import { inSample } from "../base/sample-port.js";
import { watchOwner } from "./arrivals.js";
import { onMenuPressAway } from "./press.js";

type Reported = {
  readonly root: HTMLElement;
  // Stops the watch that lets go of the layer as it leaves the page.
  readonly unwatch: () => void;
  // Where the user stood as it opened, which a sample's own close hands them back to
  // (`closeNativeLayer`), or null where they stood nowhere.
  readonly opener: Element | null;
  // The control the opening names as its source, whose `aria-expanded` follows it.
  readonly source: Element | null;
  // Known kind of an uncancelled popover opening before its `:popover-open` matches
  // (during declarative `popovertarget` activation); cleared on `toggle` or `closing`.
  readonly opening?: "popover" | undefined;
};
export type NativeLayer = Reported & {
  readonly kind: NonNullable<ReturnType<typeof nativeLayerKind>>;
};

// The layers the roots report, in the order they opened, kept until their closing is
// heard. A new list each time, so a reading through `get` reads them again: as an opening
// is announced and as it completes, and as a closing is announced and completes.
const reported = createStateAtom<readonly Reported[]>([]);
const settle = () => {
  const open: Reported[] = [];
  for (const entry of reported.peek())
    if (isNativeLayer(entry.root))
      open.push(entry.opening ? { ...entry, opening: undefined } : entry);
    else entry.unwatch();
  reported.set(open);
};
// Tells every reader to read the reported layers again, letting go of none. A microtask
// queued from `beforetoggle` uses this rather than `settle`: during a press on a
// declarative control it runs inside the browser's own activation, before an opening the
// press is making has shown, and settling there would let go of that layer. Each layer's
// `toggle` settles the list instead.
const reread = () => reported.set([...reported.peek()]);
// The readers a layer's opening or closing tells once the browser has made it
// (`watchLayerChanges`).
const changeListeners: Set<() => void> = new Set();
const changed = () => {
  settle();
  for (const listener of changeListeners) listener();
};

const isHint = (node: Element) => node.getAttribute("popover") === "hint";
const isLayer = (target: EventTarget | null): target is HTMLElement =>
  isElement(target) &&
  target instanceof HTMLElement &&
  target.matches("[popover], dialog") &&
  !isHint(target);

function keepExpanded(control: Element | null | undefined, open: boolean) {
  if (control?.hasAttribute("aria-expanded"))
    keeps(control, "aria-expanded", String(open));
}

// An opening joins at the top as it is announced, and a layer already standing keeps
// its place, wherever it sits: `toggle` is queued rather than synchronous, so moving a
// layer on that later word would make it the newest thing on the stack after something
// else opened over it.
function recordOpening(
  target: HTMLElement,
  source: Element | null,
  opening?: "popover",
) {
  keepExpanded(source, true);
  const holding = deepFocus();
  const opener = holding && holding !== document.body ? holding : null;
  const unwatch = watchOwner(target, {
    disconnect: () => {
      if (!target.isConnected) queueMicrotask(settle);
    },
  });
  const standing = reported.peek().filter((entry) => {
    const stays = entry.root !== target && isNativeLayer(entry.root);
    if (!stays) entry.unwatch();
    return stays;
  });
  reported.set([...standing, { root: target, unwatch, opener, source, opening }]);
  // Read again once a scripted opening's call returns, when its kind shows.
  queueMicrotask(reread);
}

function opened(event: ToggleEvent) {
  const { target } = event;
  if (event.newState !== "open" || !isLayer(target)) return;
  if (event.type === "toggle") return changed();
  if (reported.peek().some(({ root }) => root === target && isNativeLayer(root)))
    return;
  const source = event.source ?? null;
  // A declarative `popovertarget` press runs `beforetoggle` and its microtasks before
  // `:popover-open` flips, and queues `toggle` for a later task. Waiting until the end
  // of `beforetoggle` at the target confirms the opening wasn't prevented at the target
  // and records `"popover"` at once so keys arriving before `toggle` already see the layer.
  if (target.hasAttribute("popover")) {
    target.addEventListener(
      "beforetoggle",
      (atTarget) => {
        if (!atTarget.defaultPrevented && (atTarget as ToggleEvent).newState === "open")
          recordOpening(target, source, "popover");
      },
      { once: true },
    );
    return;
  }
  recordOpening(target, source);
}

// A layer opened while nothing held focus has nobody to hand focus back to as it closes,
// so the browser leaves focus on the hidden control it held until the next rendering
// update drops it, and a key pressed in that frame was dispatched from a control the
// user can no longer see. Closing such a popover lets go at once, as its opening found
// the user: having no current location. A modal is still modal as it announces its
// close, with the page behind it inert, so a let-go there lands no one; the modal's
// owner lands the user as it closes it.
function closing(event: ToggleEvent) {
  const { target } = event;
  if (event.newState !== "closed" || !isLayer(target)) return;
  if (event.type === "toggle") return changed();
  const entry = reported.peek().find(({ root }) => root === target);
  if (entry?.opening)
    reported.set(
      reported
        .peek()
        .map((item) => (item.root === target ? { ...item, opening: undefined } : item)),
    );
  queueMicrotask(reread);
  keepExpanded(entry?.source, false);
  if (
    entry &&
    !entry.opener &&
    nativeLayerKind(target) === "popover" &&
    !document.documentElement.inert &&
    canPlaceFocus() &&
    renderedUnder(deepFocus(), target)
  )
    releaseFocus();
}

/** Hear the layers that open and close in `root`, the document or a shadow root Leaf
 *  enrolls, until the call this returns. */
export function hearLayers(root: Document | ShadowRoot) {
  const listening = new AbortController();
  const options = { capture: true, signal: listening.signal };
  const toggled = (event: Event) => {
    opened(event as ToggleEvent);
    closing(event as ToggleEvent);
  };
  root.addEventListener("beforetoggle", toggled, options);
  root.addEventListener("toggle", toggled, options);
  // A dialog's `close`, which an engine that fires no `toggle` for a dialog still fires.
  root.addEventListener("close", changed, options);
  return () => listening.abort();
}

// Whether `path` is away from a menu of Leaf's or a widget's that the browser or the kit
// closes itself. The kit's trigger names its popup only while the popup is open.
const awayFromMenu = (path: EventTarget[]) =>
  nativeLayers().some(({ root, source }) => {
    const popup = root.dataset["dialogPortal"];
    if (path.includes(root) || (!popup && (!isAuto(root) || authorWrote(root))))
      return false;
    const opener = popup
      ? (root.getRootNode() as Document | ShadowRoot).querySelector(
          `[aria-expanded="true"][aria-controls="${CSS.escape(popup)}"]`,
        )
      : (source ?? popoverOpener(root));
    return !opener || !path.includes(opener);
  });

/** The document's layers, heard for as long as its root stands. */
export const hearDocumentLayers = Subscription.make("leaf/Layers", [], () =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const stops = [hearLayers(document), onMenuPressAway(awayFromMenu, null)];
      return () => stops.forEach((stop) => stop());
    }),
    (stop) => Effect.sync(stop),
  ).pipe(Effect.andThen(Effect.never), Effect.scoped, Stream.fromEffect, Stream.drain),
);

// The runtime opens its native layers through this operation. A sample suppresses the
// platform's automatic focusing steps before opening: they can reveal the containing
// frame even when the child already holds focus, and take focus from the page around
// it when the child doesn't. Its owner places focus explicitly through
// focusDestination, which prevents native scrolling. Restoring the layer afterward
// moves no focus. A dialog that is a popover (`<dialog popover>`) opens as one, so its
// own `popovertarget` controls and light dismissal close it; `modal` says how any other
// dialog opens. A hint takes no key, and a layer opened only to show what it holds
// (`focus: false`), as travel opens one, leaves the user where they stand, so either
// opening suppresses those focusing steps too, which a dialog's would otherwise run.
export function showNativeLayer(
  layer: HTMLElement,
  {
    source,
    modal = true,
    focus = true,
  }: { source?: HTMLElement; modal?: boolean; focus?: boolean } = {},
) {
  const withholdFocus = (!focus || inSample || isHint(layer)) && !layer.inert;
  if (withholdFocus) layer.inert = true;
  try {
    if (layer instanceof HTMLDialogElement && !layer.hasAttribute("popover")) {
      if (modal) layer.showModal();
      else layer.show();
    } else layer.showPopover(source ? { source } : undefined);
  } finally {
    if (withholdFocus) layer.inert = false;
  }
}

// Closing a native layer hands the user back as the platform does: its return to where
// they stood as it opened, which every reader of where the user is hears as a return
// (focus.js, `onCurrentLocation`). Inside a live sample that return may take focus to a
// remembered opener, including one in another modal that escapes ancestor inertness,
// from the page around the frame. There the close inerts the sample's document and its
// open modals for as long as the native close runs, which withholds the platform's
// return, and itself hands back a user who was in the layer, without native scrolling.
// Generic disclosure closes have no native return to stop.
export function closeNativeLayer(layer: HTMLElement) {
  // A dialog standing as a popover closes as one.
  const dialog =
    layer instanceof HTMLDialogElement && nativeLayerKind(layer) !== "popover";
  if (dialog ? !layer.open : !isNativeLayer(layer)) return;
  // A hint never held the user, so closing one hands nobody back.
  if (isHint(layer)) return layer.hidePopover();
  const currentLocation = deepFocus();
  const returnTo = reported.peek().find((entry) => entry.root === layer)?.opener;
  const returnLocally =
    inSample && currentLocation && renderedUnder(currentLocation, layer);
  const inhibited = inSample
    ? [
        document.documentElement,
        ...nativeLayers()
          .filter((entry) => entry.kind === "modal")
          .map((entry) => entry.root),
      ].filter((node) => !node.inert)
    : [];
  for (const node of inhibited) node.inert = true;
  try {
    if (dialog) layer.close();
    else layer.hidePopover();
  } finally {
    for (const node of inhibited) node.inert = false;
  }
  if (returnLocally && canPlaceFocus()) {
    if (returnTo) handBack(returnTo);
    else releaseFocus();
  }
  settle();
}

/** The layers the browser is holding, bottom to top, as the roots Leaf hears report
 *  them. */
export function nativeLayers(get: AtomRead = readAtom): NativeLayer[] {
  return get(reported.atom).flatMap((entry) => {
    const kind = nativeLayerKind(entry.root) ?? entry.opening;
    return kind ? [{ ...entry, kind }] : [];
  });
}

/** Call `listener` once a layer has opened or closed, which changes what a modal admits
 *  (`nativeModalAdmits`). Returns the call that stops it. */
export function watchLayerChanges(listener: () => void) {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

// Same-origin embedded pages consult the native owner of the document holding their
// frame. The bridge exposes the owner's reading, never a second stack. An ordinary
// host without Leaf cannot supply opening order: require containment in every open
// modal there, so an unobserved layer never becomes evidence that a child was shown.
const NATIVE_LAYERS = Symbol.for("leaf.nativeLayers");
Object.defineProperty(document, NATIVE_LAYERS, { value: nativeLayers });
/** Whether the topmost modal holds `node`, where one stands, so the user can reach it. */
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

const isAuto = (node: Element) =>
  nativeLayerKind(node) === "popover" && (node as HTMLElement).popover === "auto";
/** Close the auto popovers standing, newest first, as the opening of a modal from `from`
 *  will, for an owner that reads where the user is before its modal opens, so the
 *  reading finds them handed back: those reported, and those holding `from` in a tree no
 *  one hears. A manual popover is its owner's to close. */
export function dismissPopovers(from: Element | null) {
  const holding: Element[] = [];
  for (let at = from; at; at = renderedParent(at)) if (isAuto(at)) holding.push(at);
  const standing = nativeLayers()
    .map(({ root }) => root)
    .filter(isAuto)
    .toReversed();
  for (const popover of new Set([...holding, ...standing]))
    closeNativeLayer(popover as HTMLElement);
}
