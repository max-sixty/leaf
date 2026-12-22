/* Compiled from engagement.ts by build/typescript.mjs; edit that file. */ /* User gestures and drafts that a document replacement would discard, as one reading
   (`midComposition`): a revision's admission reads it through the root's
   `RevisionHost`, and while it holds, the state feed follows it to install the revision
   as it ends (features/version.js). */
import { TEXT_BOX } from "../../dom/control-selectors.js";
import { getService } from "../../base/document-context.js";
import { UserInputs } from "../../dom/user-inputs.js";
import { typesText } from "../../dom/focus-targets.js";
import { pressHeld } from "../../dom/press.js";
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
import { box, boxAnchor } from "./box.js";
import { standingReactions } from "../margin-reactions.js";

// The words a text box holds: a comment box's draft, pictures included
// (records/comment-field.js), else the field's own value.
const heldWords = (get          , box         ) => {
  const draft = draftAt(box);
  if (draft !== null) return activeDraft(get, draft)?.text ?? "";
  return "value" in box ? String(box.value ?? "") : "";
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
    dragHeld(get) ||
    pressHeld(get) ||
    replyDraftsHold(get, intact) ||
    (active?.matches(TEXT_BOX) &&
      !intact(active) &&
      (replyDraft === true ||
        heldWords(get, active) !== "" ||
        (replyDraft === null && active.hasAttribute("data-lf-offer")))) ||
    (active !== null &&
      typesText(active) &&
      getService(UserInputs).edited(active) &&
      !intact(active)),
  );
}
