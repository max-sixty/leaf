/* Compiled from comment-target.ts by build/typescript.mjs; edit that file. */ /* The semantic target a comment or reaction at current browser focus acts on.

   Pointer and focus share aimTargetAt, which reads the deepest focus: a datum is in the
   shadow tree, while its host is only the enclosing addressable element. Focus on a
   visual that holds focus on a part of its own, as a chart on the point its keys
   reached, names that part (`focusTargetAt`). Chrome owners
   translate their controls through placeOf. A focused thread belongs to its own reply
   route, and chrome with no page target leaves only a general page comment.

   A selected tab targets the panel it shows, since the tab's own nearest addressable
   element is the whole set, and a comment on that is a comment on every question in it.

   A question's controls target the question they work. Other focus keeps the
   exact datum or visual part, or the addressable element it is on, before falling back
   to the innermost addressable element, which in a question's answer widget is the
   part the user can name, as an option a focused link sits in.

   A question's group, the context the author declares round its answer widgets, asks
   nothing itself and holds what the question is about, so focus there names the group:
   a press on a control in it, such as a shot's slider, is the user reading the
   question rather than choosing the shot. That holds answered or not and however many
   widgets the group holds, since it is a fact about the markup, not about which
   question is open.

   The target is the one a comment takes (`captured`), as a press's is, read from the
   page at each reading, as state/visual-parts.ts reads a visual's parts: `c`'s and `e`'s
   presses read it as they run. A reading that keeps it, such as the title and badge each
   shows, follows focus, the page's filings, whose ids say which element round the focus
   a comment can name (readings/passages.js, `followFiling`), and what a widget says on
   the focused element of the parts it holds: each draw (`followLayout`), and each step
   of a widget's walk and its end (records/walk-position.ts, `widgetPlace`), as a chart's
   keys move its point. */
import { focused } from "../../dom/focus.js";
import { removedTarget } from "../../features/margin-bars.js";
import {
  aimTargetAt,
  captured,
  focusTargetAt,
} from "../../readings/anchor-resolution.js";
import { questionsAround, placeOf } from "../../records/current-target.js";
import { widgetPlace } from "../../records/walk-position.js";
import { heldThread } from "../../records/thread/focus.js";

import { followFiling, followLayout } from "../../readings/passages.js";
import { selectedPanel } from "../../lib/controls.js";
import { closestAcross, under } from "../../lib/shadow-tree.js";
import { questionPlace, readWork } from "../../records/work/place.js";
import { QUESTION_CONTROL } from "../../records/questions/view-elements.js";
import { questionNodeHere } from "../../features/question-view.js";
import { inChrome, MESSAGE_BODY } from "../../base/ui-marks.js";

// The innermost question group holding `node` (`questionPlace`'s context), or null
// where none does or `node` is in one of that group's answer widgets.
function groupHolding(get          , node         ) {
  const inventory = readWork(get);
  const scope = closestAcross(node, MESSAGE_BODY);
  const grouped = questionsAround(inventory, node)
    .map((item) => questionPlace(item, inventory, scope))
    .filter(
      ({ source, context }) =>
        source && context && context !== source && under(node, context),
    );
  const group = grouped.reduce(
    (inner                , { context }) =>
      inner && under(inner, context) ? inner : context,
    null,
  );
  const answering = grouped.some(
    ({ source, context }) => context === group && under(node, source),
  );
  return answering ? null : group;
}

function activeCommentTarget(get          ) {
  const held = focused(get);
  if (!held || held === document.body) return null;
  // Each draw of its parts a widget says on or inside the node, for a part only the
  // widget names, and the page's filings, which say which element round it is one a
  // comment can name.
  followLayout(get, held);
  widgetPlace(get);
  followFiling(get);
  if (inChrome(held) && heldThread(get)) return null;
  const place = placeOf(get, held);
  if (!place || inChrome(place)) return null;
  if (place !== held) return removedTarget(get, held, place) ?? aimTargetAt(place);
  const panel = selectedPanel(held);
  if (panel) return aimTargetAt(panel);
  const working = held.matches(QUESTION_CONTROL) ? questionNodeHere(get) : null;
  if (working) return aimTargetAt(working);
  const aim = focusTargetAt(held);
  if (!aim || aim.anchor.datum || aim.anchor.part || aim.element === held) return aim;
  const group = groupHolding(get, held);
  return group ? aimTargetAt(group) : aim;
}

/** The target a comment or reaction at current focus acts on, read through `get`. */
export const commentTarget = (get          ) => captured(activeCommentTarget(get));
