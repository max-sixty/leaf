/* Compiled from engagement.ts by build/typescript.mjs; edit that file. */ /* User gestures and drafts that a document replacement would cut short, as one reading
   (`midComposition`): a revision's admission reads it through the root's
   `RevisionHost`, and while it holds, the state feed follows it to install the revision
   as it ends (features/version.js). */
import { typesText } from "../../dom/focus-targets.js";
import { dragHeld } from "../../dom/widget-elements.js";
import { focused } from "../../dom/focus.js";
import { selectionAtom } from "../../dom/native-selection.js";

import { replyDraftsHold } from "../../records/thread/replies.js";
import { pageSelection, selectionAnchor } from "./capture.js";
import { activeDraft } from "../../records/drafts.js";
import { engagedAtom, sessionAt } from "../../records/editor-sessions.js";
import { elementById } from "../../readings/passages.js";
import { pageModeStands } from "../../dom/page-modes.js";
import { box, boxAnchor, capturing } from "./box.js";
import { standingReactions } from "../margin-reactions.js";

// Whether the user is writing in the field they stand in, with or without words yet. They
// are in a box of Leaf's until a send accepted or a discard ends their writing there
// (records/editor-sessions.js), though the caret stays, so the version that answers what
// they sent shows at once; and they are again once it holds a draft, as an Undo gives
// them their words back. They are in any other field while they stand in it.
const writing = (get          , field         ) => {
  if (!typesText(field)) return false;
  const session = sessionAt(field);
  return (
    session === null ||
    get(engagedAtom).has(session) ||
    activeDraft(get, session) !== null
  );
};

// Admission says what its install leaves as the user has it (`intact`). A selected
// passage, the comment box's or the reactions' anchor needs its complete authored scope
// kept, since preserving a paragraph alone can still leave its durable quote ambiguous.
// An editor of the page the user is writing in needs kept whole, as the one unit a carry
// keeps or moves their words by (records/carry.js, `keepTyped`). Each fact that can end a
// hold is read through `get`, so a reading of this one reads again as any of them moves.
export function midComposition(
  get          ,
  intact                                                = () => false,
) {
  const active = focused(get);
  get(selectionAtom);
  const selection = pageSelection();
  const { on } = get(box.atom);
  const anchors = [
    boxAnchor(get),
    get(standingReactions)?.anchor,
    selection && selectionAnchor(selection),
  ].filter((anchor) => anchor != null);
  const keptPassages =
    anchors.length > 0 &&
    anchors.every((anchor) => intact(elementById(anchor.element)));
  return Boolean(
    ((on || anchors.length > 0) && !keptPassages) ||
    pageModeStands(get, "select-mode") ||
    pageModeStands(get, "page-search") ||
    pageModeStands(get, "capture-area") ||
    capturing(get) ||
    dragHeld(get) ||
    replyDraftsHold(get, intact) ||
    (active !== null && !intact(active) && writing(get, active)),
  );
}
