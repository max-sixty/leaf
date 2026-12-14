/* User gestures and drafts that a document replacement would discard. */
import { TEXT_BOX } from "../../dom/control-selectors.js";
import { getService } from "../../base/document-context.js";
import { UserInputs } from "../../dom/user-inputs.js";
import { typesText } from "../../dom/focus-targets.js";
import { dragHeld } from "../../dom/widget-elements.js";
import { focused } from "../../dom/focus.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import {
  replyCompositionHasDraft,
  replyDraftsHold,
} from "../../records/thread/replies.js";
import { pageSelection, selectionAnchor } from "./capture.js";
import { draftOf } from "./input.js";
import { elementById } from "../../readings/passages.js";
import { composerOpenAtom } from "./selection.js";
import type { Anchor } from "./selection.js";

export function createEngagement({
  hasPending,
  fabAnchorAt,
  targetPickerOpen,
}: {
  hasPending: (get: AtomRead) => boolean;
  fabAnchorAt: () => Anchor | null;
  targetPickerOpen: () => boolean;
}) {
  function unaccountedGesture(get: AtomRead) {
    return hasPending(get) || dragHeld(get);
  }

  // Admission supplies the install's native-node retention proof. A selected passage
  // or anchored comment also needs its complete authored anchor scope kept, since
  // preserving a paragraph alone can still leave its durable quote ambiguous. An editor
  // of the page the user has written in and stands in needs kept whole, as the one unit
  // a carry keeps or moves their words by (records/carry.js, `keepTyped`).
  function midComposition(
    retains: (node: Element | null | undefined) => boolean = () => false,
  ) {
    const active = focused(readAtom);
    const replyDraft = replyCompositionHasDraft(active);
    const selection = pageSelection();
    const anchors = [fabAnchorAt(), selection && selectionAnchor(selection)].filter(
      (anchor) => anchor !== null,
    );
    const keptPassages =
      anchors.length > 0 &&
      anchors.every((anchor) => retains(elementById(anchor.section)));
    return (
      ((readAtom(composerOpenAtom) || anchors.length > 0) && !keptPassages) ||
      targetPickerOpen() ||
      unaccountedGesture(readAtom) ||
      replyDraftsHold(retains) ||
      (active?.matches(TEXT_BOX) &&
        !retains(active) &&
        (replyDraft === true ||
          draftOf(active) !== "" ||
          (replyDraft === null && active.hasAttribute("data-lf-offer")))) ||
      (active !== null &&
        typesText(active) &&
        getService(UserInputs).edited(active) &&
        !retains(active))
    );
  }

  return { unaccountedGesture, midComposition };
}
