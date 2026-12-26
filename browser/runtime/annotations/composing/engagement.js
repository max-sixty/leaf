/* Compiled from engagement.ts by build/typescript.mjs; edit that file. */ /* User gestures and drafts that a document replacement would cut short, as one reading
   (`midComposition`): a revision's admission reads it through the root's
   `RevisionHost`, and while it holds, the state feed follows it to install the revision
   as it ends (features/version.js). */
import { TEXT_BOX } from "../../dom/control-selectors.js";
import { getService } from "../../base/document-context.js";
import { UserInputs } from "../../dom/user-inputs.js";
import { typesText } from "../../dom/focus-targets.js";
import { dragHeld } from "../../dom/widget-elements.js";
import { focused } from "../../dom/focus.js";
import { selectionAtom } from "../../dom/native-selection.js";

import {
  replyCompositionHasDraft,
  replyDraftsHold,
} from "../../records/thread/replies.js";
import { pageSelection, selectionAnchor } from "./capture.js";
import { draftAt } from "../../records/comment-field.js";
import { activeDraft } from "../../records/drafts.js";
import { elementById } from "../../readings/passages.js";
import { pageModeStands } from "../../dom/page-modes.js";
import { box, boxAnchor, capturing } from "./box.js";
import { standingReactions } from "../margin-reactions.js";

// Whether the user is writing in the field they stand in. A draft of the box it stands in
// (records/comment-field.js) is theirs until a send or a discard ends it, also once they
// have cleared its words to write others. A field Leaf keeps no draft of is one they have
// changed, or a text box that holds words.
const writing = (get          , field         ) => {
  if (!typesText(field)) return false;
  const draft = draftAt(field);
  if (draft !== null) return activeDraft(get, draft) !== null;
  return (
    getService(UserInputs).edited(field) ||
    (field.matches(TEXT_BOX) && "value" in field && field.value !== "")
  );
};

// Admission says what its install leaves as the user has it (`intact`). A selected
// passage, the comment box's or the reactions' anchor needs its complete authored scope
// kept, since preserving a paragraph alone can still leave its durable quote ambiguous.
// An editor of the page the user has written in and stands in needs kept whole, as the
// one unit a carry keeps or moves their words by (records/carry.js, `keepTyped`). Each
// fact that can end a hold is read through `get`, so a reading of this one reads again as
// any of them moves; a control the user changes stays changed, so it only ever starts
// one, and is read as the reading reads again.
export function midComposition(
  get          ,
  intact                                                = () => false,
) {
  const active = focused(get);
  const replyDraft = replyCompositionHasDraft(get, active);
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
    (active !== null &&
      !intact(active) &&
      (writing(get, active) ||
        (replyDraft === null &&
          active.matches(TEXT_BOX) &&
          active.hasAttribute("data-lf-offer")))),
  );
}
