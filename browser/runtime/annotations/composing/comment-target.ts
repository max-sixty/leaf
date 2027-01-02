/* The semantic target a comment or reaction at current focus acts on.

   Comments (`c`) and reactions (`e`) follow visible focus (`shownFocus`), so an unringed
   click on a control never secretly targets that control's enclosing element: a visible
   ring is the promise that `c` and `e` act there, as words the user selected inside the
   focused element are, where they are none a comment can quote. An unringed click
   targets only what
   visibly marks itself on click: an open Change card (`removedTarget`), a widget's active
   visual part (such as a clicked chart point via `lfParts.at`), or a clicked datum node
   itself (such as a diff line carrying `DATUM`). Pointer and focus share aimTargetAt,
   which reads the deepest focus: a datum is in the shadow tree, while its host is only the
   enclosing addressable element. Focus on a visual that holds focus on a part of its
   own, as a chart on the point its keys reached, names that part (`focusTargetAt`), until
   the user presses the visual elsewhere (`pressedOff`).
   Chrome owners translate their controls through placeOf. A focused thread belongs to
   its own reply route, and chrome with no page target leaves only a general page
   comment.

   A selected tab targets the panel it shows, since the tab's own nearest addressable
   element is the whole set, and a comment on that is a comment on every question in it.

   A question's controls target the question they work. Other focus keeps the
   exact datum or visual part, or the addressable element it is on, before falling back
   to the innermost addressable element, which in a question's answer widget is the
   part the user can name, as an option a focused link sits in.

   A question's group, the context the author declares round its answer widgets, asks
   nothing itself and holds what the question is about, so ringed focus there names the
   group (such as keyboard focus on a shot's slider inside the group). That holds
   answered or not and however many widgets the group holds, since it is a fact about the
   markup, not about which question is open.

   The target is the one a comment takes (`captured`), as a press's is, read from the
   page at each reading, as state/visual-parts.ts reads a visual's parts: `c`'s and `e`'s
   presses read it as they run. A reading that keeps it, such as the title and badge each
   shows, follows focus, the page's filings, whose ids say which element round the focus
   a comment can name (readings/passages.js, `followFiling`), and what a widget says on
   the focused element of the parts it holds: each draw (`followLayout`), and each step
   of a widget's walk and its end (records/walk-position.ts, `widgetPlace`), as a chart's
   keys move its point. */
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { eventSource } from "../../base/pointer.js";
import { focused, shownFocus } from "../../dom/focus.js";
import { changeCardOpenAt, removedTarget } from "../../features/margin-bars.js";
import {
  aimTargetAt,
  captured,
  focusTargetAt,
  visualAt,
} from "../../readings/anchor-resolution.js";
import { questionsAround, placeOf } from "../../records/current-target.js";
import { widgetPlace } from "../../records/walk-position.js";
import { heldThread } from "../../records/thread/focus.js";
import { createStateAtom, type AtomRead } from "../../base/state-atom.js";
import { focusedVisualPart } from "../../state/visual-parts.js";
import { DATUM, followFiling, followLayout } from "../../readings/passages.js";
import { selectedPanel } from "../../shared/controls.js";
import { isWithin } from "../../lib/composed-tree.js";
import { registered } from "../../lib/effect-helpers.js";
import { closestAcross } from "../../shared/shadow-tree.js";
import { selectionAtom } from "../../dom/native-selection.js";
import { questionPlace, readWork } from "../../records/work/place.js";
import { QUESTION_CONTROL } from "../../records/questions/view-elements.js";
import { questionNodeHere } from "../../features/question-view.js";
import { inChrome, MESSAGE_BODY } from "../../base/ui-marks.js";

// The innermost question group holding `node` (`questionPlace`'s context), or null
// where none does or `node` is in one of that group's answer widgets.
function groupHolding(get: AtomRead, node: Element) {
  const inventory = readWork(get);
  const scope = closestAcross(node, MESSAGE_BODY);
  const grouped = questionsAround(inventory, node)
    .map((item) => questionPlace(item, inventory, scope))
    .filter(
      ({ source, context }) =>
        source && context && context !== source && isWithin(node, context),
    );
  const group = grouped.reduce(
    (inner: Element | null, { context }) =>
      inner && isWithin(inner, context) ? inner : context,
    null,
  );
  const answering = grouped.some(
    ({ source, context }) => context === group && isWithin(node, source),
  );
  return answering ? null : group;
}

// Whether words the user selected lie within `held`, which marks it as a ring does, even
// where a comment can't quote them, as the user's own answer a widget draws.
function selectsWithin(get: AtomRead, held: Element) {
  get(selectionAtom);
  const selection = getSelection();
  return Boolean(
    selection &&
    !selection.isCollapsed &&
    isWithin(selection.anchorNode, held) &&
    isWithin(selection.focusNode, held),
  );
}

// The user's latest press on a visual, where it landed off the part the visual's keys
// stood on, as on a caption, until the visual moves to another part. Read as the press
// lands, since a visual that answers by the pointer (`lfParts.at`) answers by where it is
// now.
const pressedOff = createStateAtom<Readonly<{
  visual: WeakRef<Element>;
  stood: string;
}> | null>(null);
// Whether the user has pressed `visual` off the part it still stands on. The visual can't
// say so, since it is asked only where its keys stand.
const isPressedOff = (get: AtomRead, visual: Element) => {
  const off = get(pressedOff.atom);
  return off?.visual.deref() === visual && focusedVisualPart(visual)?.id === off.stood;
};
const movedOn = Atom.make((get) => {
  const visual = get(pressedOff.atom)?.visual.deref();
  if (!visual) return false;
  followLayout(get, visual);
  widgetPlace(get);
  return !isPressedOff(get, visual);
});
/** Hears those presses for as long as the document's root stands. */
export const pressedOffLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    const registry = yield* AtomRegistry.AtomRegistry;
    document.addEventListener(
      "pointerdown",
      (event) => {
        const at = visualAt(eventSource(event), { unclaimed: false });
        const stood = at && focusedVisualPart(at.element)?.id;
        pressedOff.set(
          stood && stood !== at.part?.id
            ? { visual: new WeakRef(at.element), stood }
            : null,
        );
      },
      { capture: true, passive: true, signal },
    );
    // A return to the part is the user's own step there, so the press no longer counts.
    yield* registered(() =>
      registry.subscribe(movedOn, (moved) => moved && pressedOff.set(null)),
    );
  }),
);

function activeCommentTarget(get: AtomRead) {
  const ringed = shownFocus(get);
  const held = ringed ?? focused(get);
  if (!held || held === document.body) return null;
  const marked = ringed !== null || selectsWithin(get, held);
  // Each draw of its parts a widget says on or inside the node, for a part only the
  // widget names, and the page's filings, which say which element round it is one a
  // comment can name.
  followLayout(get, held);
  widgetPlace(get);
  followFiling(get);
  if (inChrome(held) && heldThread(get)) return null;
  const place = placeOf(get, held);
  if (!place || inChrome(place)) return null;
  if (!marked) {
    if (place !== held)
      return (
        removedTarget(get, held, place) ??
        (changeCardOpenAt(get, place) ? aimTargetAt(place) : null)
      );
    const aim = focusTargetAt(held, isPressedOff(get, held));
    return aim && (aim.anchor.part || (aim.anchor.item && held.matches(DATUM)))
      ? aim
      : null;
  }
  if (place !== held) return removedTarget(get, held, place) ?? aimTargetAt(place);
  const panel = selectedPanel(held);
  if (panel) return aimTargetAt(panel);
  const working = held.matches(QUESTION_CONTROL) ? questionNodeHere(get) : null;
  if (working) return aimTargetAt(working);
  const aim = focusTargetAt(held, isPressedOff(get, held));
  if (!aim || aim.anchor.item || aim.anchor.part || aim.element === held) return aim;
  const group = groupHolding(get, held);
  return group ? aimTargetAt(group) : aim;
}

/** The target a comment or reaction at current focus acts on, read through `get`. */
export const commentTarget = (get: AtomRead) => captured(activeCommentTarget(get));
