/* Focus attribute and shadow-part paint (`data-lf-focus*`, `data-lf-control-focus*`),
   focus-visibility readers, and `--lf-focus-box` / `--lf-wears-ring` box queries.

   Paint follows the same current location as keyboard routing. Native :focus also matches
   retargeting shadow hosts and the intermediate node of a held label press, neither
   of which receives that input. Dedicated attributes leave component classes with
   their owners. Public shadow parts expose both marks too, so vendor-part rules
   can choose a carrier on the actual focus ancestry rather than its whole host.
   Current location is synchronous, but its paint uses the gesture's final destination:
   a layer can return focus in one microtask and move it again in another during one
   gesture. Painting those intermediate arrivals would restore unchanged marks.

   A box that shows the focus of a control inside it, as a choice rings its radio, is
   named by the control (`--lf-focus-box`, base.css), and the paint marks it
   `data-lf-control-focus`, with `data-lf-control-focus-visible` while the focus is
   visible. So no rule asks with `:has()` where focus is, which made each focus move
   restyle much of the page in Chromium (`css-no-has-focus`). The paint
   reads the name when focus reaches the control, when the control's ancestry changes,
   and when one of its own attributes does, as a panel view's does as it leaves; reading
   it on every paint would force a style pass after each change to the tree
   (`watchFocusPaintIn`). */
import { afterScript } from "../base/rendering.js";
import { nextRender } from "../lib/frame-pass.js";
import { keeps } from "../lib/keeps.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { TEXT_BOX } from "./control-selectors.js";
import { isElement, renderedParent } from "../lib/shadow-tree.js";
import { deepFocus } from "./focus-targets.js";

const {
  focus: FOCUS,
  focusVisible: FOCUS_VISIBLE,
  focusWithin: FOCUS_WITHIN,
  focusVisibleWithin: FOCUS_VISIBLE_WITHIN,
  controlFocus: CONTROL_FOCUS,
  controlFocusVisible: CONTROL_FOCUS_VISIBLE,
} = RUNTIME_PAINT_ATTRIBUTE;
// The paint's own writes on the control are no change to the box it names, nor is its
// inline style, which an editor such as CodeMirror rewrites on each keystroke and no
// rule's selector reads.
const UNNAMING = new Set([
  FOCUS,
  FOCUS_VISIBLE,
  FOCUS_WITHIN,
  FOCUS_VISIBLE_WITHIN,
  CONTROL_FOCUS,
  CONTROL_FOCUS_VISIBLE,
  "part",
  "style",
]);

// Each mark is also the shadow part its name less `data-` spells, `lf-focus` for
// `data-lf-focus`.
function markFocus(node: Element, mark: string, present: boolean) {
  keeps(node, mark, present ? "" : null);
  const part = mark.slice("data-".length);
  // Removing an absent token still rewrites the attribute.
  if (!present) {
    if (node.part.contains(part)) node.part.remove(part);
  } else if (
    node.getRootNode().nodeType === Node.DOCUMENT_FRAGMENT_NODE &&
    node.hasAttribute("part")
  )
    node.part.add(part);
}

// The box that shows `node`'s focus: the nearest around it that matches the selector
// `node` names in `--lf-focus-box`, short of the document roots, or none. A name that
// isn't a selector, such as a quoted one, is reported and names no box, so the rest of
// the paint still runs.
export function focusBox(node: Element) {
  const selector = getComputedStyle(node).getPropertyValue("--lf-focus-box").trim();
  if (!selector) return null;
  try {
    for (
      let box = renderedParent(node);
      isElement(box) && box !== document.body && box !== document.documentElement;
      box = renderedParent(box)
    )
      if (box.matches(selector)) return box;
  } catch (error) {
    reportError(error);
  }
  return null;
}

// The box that wears the focus ring for `node`. A rule that rings a control's face
// rather than the control declares it there, `--lf-wears-ring: 1` (base.css), as a
// playground's choice rings its radio and words together; the nearest such box around
// the control is the one. Anything else wears its own. Those rules ring the face of the
// control the focus paint marks, so only that control has one, and a landing made in the
// focus task finds it only after the paint (`rowWalk`, records/walk-position.js). Reading the
// ring must not paint an intermediate focus destination: a return in the same
// task would otherwise remove and restore the previous focus marks.
export function ringBox<T extends Element | Range>(node: T): T | Element {
  if (!isElement(node) || !node.matches(`:focus, [${FOCUS}]`)) return node;
  for (let box = renderedParent(node); isElement(box); box = renderedParent(box))
    if (getComputedStyle(box).getPropertyValue("--lf-wears-ring") === "1") return box;
  return node;
}

/** Creates the document's single focus-mark painter wired to live focus readings. */
export function createFocusPainter({
  focused,
  heldByLabel,
  pressLed,
  watchAround,
}: {
  focused: () => Element | null;
  heldByLabel: () => Element | null;
  pressLed: () => boolean;
  watchAround: (node: Element | null) => void;
}) {
  let paintDestination: WeakRef<Element> | null = null;
  let paintedFocus: Element | null = null;
  let paintedWithin = new Set<Element>();
  let paintedVisible: Element | null = null;
  let paintedVisibleWithin = new Set<Element>();
  let boxRead: Element | null = null;
  let paintedBox: Element | null = null;
  let paintedBoxVisible = false;

  const boxNamed = new MutationObserver((records) => {
    if (records.every(({ attributeName }) => UNNAMING.has(attributeName ?? ""))) return;
    boxRead = null;
    queueFocusPaint();
  });

  // Modality can change the cue without moving the destination. Paint readers need
  // that change too; navigation readers must not hear it as another focus move.
  const visibilityReaders: Set<() => unknown> = new Set();
  const onFocusVisibility = (read: () => unknown) => {
    visibilityReaders.add(read);
    return () => visibilityReaders.delete(read);
  };

  // The keyboard cue's destination, read before or after its attributes are painted.
  // Current location and its visibility are separate: a click keeps a control as the
  // keyboard destination without advertising a keyboard cue. The browser owns
  // focus-visible (including text entry and modality changes on the same node).
  // Closed text-field roots expose their host, not the focused editor; text
  // entry always needs a cue, as it does for native editors. A frame never matches
  // :focus-visible on its host, so it takes the platform's rule from the inputs: visible
  // unless a press put the user there (`inputInFrame`).
  function visibleFocus(node: Element | null = focused()) {
    return node &&
      node !== document.body &&
      node !== document.documentElement &&
      (node.matches(":focus-visible") ||
        node.matches(TEXT_BOX) ||
        (node.localName === "iframe" && !pressLed()))
      ? node
      : null;
  }

  function paintFocus(node: Element | null) {
    const next =
      node === document.body || node === document.documentElement ? null : node;
    if (next !== paintedFocus) {
      if (paintedFocus) markFocus(paintedFocus, FOCUS, false);
      if (next) markFocus(next, FOCUS, true);
      paintedFocus = next;
      boxNamed.disconnect();
      if (next) boxNamed.observe(next, { attributes: true });
    }
    const within = new Set<Element>();
    // The document roots are in every element's ancestry, but no control draws
    // their marks. Leaving them out also avoids withdrawing and restoring the
    // same root marks when focus passes through a native drop in one gesture.
    for (
      let owner = next;
      owner && owner !== document.body && owner !== document.documentElement;
      owner = renderedParent(owner)
    )
      within.add(owner);
    let moved = within.size !== paintedWithin.size;
    for (const owner of paintedWithin) {
      if (within.has(owner)) continue;
      markFocus(owner, FOCUS_WITHIN, false);
      moved = true;
    }
    for (const owner of within) {
      if (!paintedWithin.has(owner)) markFocus(owner, FOCUS_WITHIN, true);
    }
    paintedWithin = within;
    const visible = visibleFocus(next);
    const visibilityChanged = visible !== paintedVisible;
    if (visibilityChanged) {
      if (paintedVisible) markFocus(paintedVisible, FOCUS_VISIBLE, false);
      if (visible) markFocus(visible, FOCUS_VISIBLE, true);
      paintedVisible = visible;
    }
    const visibleWithin = visible ? within : new Set<Element>();
    for (const owner of paintedVisibleWithin) {
      if (!visibleWithin.has(owner)) markFocus(owner, FOCUS_VISIBLE_WITHIN, false);
    }
    for (const owner of visibleWithin) {
      if (!paintedVisibleWithin.has(owner))
        markFocus(owner, FOCUS_VISIBLE_WITHIN, true);
    }
    paintedVisibleWithin = visibleWithin;
    const box = !next ? null : next === boxRead && !moved ? paintedBox : focusBox(next);
    boxRead = next;
    const boxVisible = Boolean(box && visible);
    if (paintedBox && paintedBox !== box) {
      markFocus(paintedBox, CONTROL_FOCUS, false);
      if (paintedBoxVisible) markFocus(paintedBox, CONTROL_FOCUS_VISIBLE, false);
    }
    if (box && box !== paintedBox) markFocus(box, CONTROL_FOCUS, true);
    if (box && (box !== paintedBox || boxVisible !== paintedBoxVisible))
      markFocus(box, CONTROL_FOCUS_VISIBLE, boxVisible);
    paintedBox = box;
    paintedBoxVisible = boxVisible;
    if (visibilityChanged) for (const read of visibilityReaders) read();
  }

  // Retained moves preserve native focus without emitting a focus event. Recompute
  // only its derived ancestry when the rendered tree changes, including slot moves
  // (dom/focus.js, `watchCurrentLocationIn`). Attribute paint is outside that
  // observation, so it cannot schedule itself.
  //
  // A destination still drawn into the tree but no longer holding focus, and not held
  // by a label press, has had focus leave it for nowhere, and the `focusout` reading
  // that decides whether that was a drop or a move has yet to run. Its ancestry is no
  // current location until then, so the paint keeps what it drew and that reading repaints:
  // painting the node where a change has just moved it would draw marks the reading
  // takes straight back off.
  const refreshFocusPaint = () => {
    const node = paintDestination?.deref();
    if (node?.isConnected && node !== deepFocus() && node !== heldByLabel()) return;
    if (node?.isConnected) watchAround(node);
    paintFocus(node?.isConnected ? node : null);
  };
  let returnPaintPending = false;
  const paintAfterScript = () => {
    if (!returnPaintPending) refreshFocusPaint();
  };
  const queueFocusPaint = () => afterScript(paintAfterScript);
  function flushFocusPaint() {
    if (!returnPaintPending) return;
    returnPaintPending = false;
    refreshFocusPaint();
  }
  const queueReturnFocusPaint = () => {
    if (returnPaintPending) return;
    returnPaintPending = true;
    nextRender(flushFocusPaint);
  };
  // A command-reference return may precede the command's own focus move in this
  // gesture. Its ring waits for the frame; a forward move supersedes that return
  // and still paints after the current script, before the next frame is shown.
  function schedulePaint(node: Element | null, deferReturn = false) {
    paintDestination = node && new WeakRef(node);
    if (deferReturn) queueReturnFocusPaint();
    else {
      returnPaintPending = false;
      queueFocusPaint();
    }
  }

  return {
    visibleFocus,
    onFocusVisibility,
    queueFocusPaint,
    schedulePaint,
  };
}
