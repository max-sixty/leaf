/* User gestures and drafts that a document replacement would discard, as one reading
   (`midComposition`): a revision's admission reads it, and while it holds, the version
   controller follows it to install the revision as it ends (features/version.js). */
import { TEXT_BOX } from "../../dom/control-selectors.js";
import { getService } from "../../base/document-context.js";
import { UserInputs } from "../../dom/user-inputs.js";
import { typesText } from "../../dom/focus-targets.js";
import { dragHeld } from "../../dom/widget-elements.js";
import { focused } from "../../dom/focus.js";
import { selectionAtom } from "../../dom/native-selection.js";
import type { AtomRead } from "../../base/state-atom.js";
import {
  replyCompositionHasDraft,
  replyDraftsHold,
} from "../../records/thread/replies.js";
import { pageSelection, selectionAnchor } from "./capture.js";
import { draftAt } from "../../records/comment-field.js";
import { activeDraft } from "../../records/drafts.js";
import { elementById } from "../../readings/passages.js";
import { anchoredCommentBoxOpen } from "./anchored-comment-box.js";
import type { Anchor } from "./selection.js";

// The words a text box holds: a comment box's draft, pictures included
// (records/comment-field.js), else the field's own value.
const heldWords = (get: AtomRead, box: Element) => {
  const draft = draftAt(box);
  if (draft !== null) return activeDraft(get, draft)?.text ?? "";
  return "value" in box ? String(box.value ?? "") : "";
};

export function createEngagement({
  boxAnchorAt,
  selectModeOpen,
}: {
  boxAnchorAt: (get: AtomRead) => Anchor | null;
  selectModeOpen: (get: AtomRead) => boolean;
}) {
  // Admission supplies the install's native-node retention proof. A selected passage
  // or anchored comment also needs its complete authored anchor scope kept, since
  // preserving a paragraph alone can still leave its durable quote ambiguous. An editor
  // of the page the user has written in and stands in needs kept whole, as the one unit
  // a carry keeps or moves their words by (records/carry.js, `keepTyped`). Each fact
  // that can end a hold is read through `get`, so a reading of this one reads again as
  // any of them moves; a control the user changes stays changed, so it only ever starts
  // one, and is read as the reading reads again.
  function midComposition(
    get: AtomRead,
    retains: (node: Element | null | undefined) => boolean = () => false,
  ) {
    const active = focused(get);
    const replyDraft = replyCompositionHasDraft(get, active);
    get(selectionAtom);
    const selection = pageSelection();
    const anchors = [boxAnchorAt(get), selection && selectionAnchor(selection)].filter(
      (anchor) => anchor !== null,
    );
    const keptPassages =
      anchors.length > 0 &&
      anchors.every((anchor) => retains(elementById(anchor.element)));
    return Boolean(
      ((get(anchoredCommentBoxOpen.atom) || anchors.length > 0) && !keptPassages) ||
      selectModeOpen(get) ||
      dragHeld(get) ||
      replyDraftsHold(get, retains) ||
      (active?.matches(TEXT_BOX) &&
        !retains(active) &&
        (replyDraft === true ||
          heldWords(get, active) !== "" ||
          (replyDraft === null && active.hasAttribute("data-lf-offer")))) ||
      (active !== null &&
        typesText(active) &&
        getService(UserInputs).edited(active) &&
        !retains(active)),
    );
  }

  return { midComposition };
}
