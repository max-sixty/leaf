/* User gestures and drafts that a document replacement would discard. */
import { TEXT_BOX } from "../../dom/control-selectors.js";
import { inputs } from "../../base/inputs.js";
import { userCaret } from "../../dom/native-selection.js";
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
  // preserving a paragraph alone can still leave its durable quote ambiguous. A box of
  // the page the user is writing in needs kept the element their caret stands in, whose
  // words a revision would otherwise rewrite under them.
  function midComposition(
    retains: (node: Element | null | undefined) => boolean = () => false,
  ) {
    const active = focused(readAtom);
    const replyDraft = replyCompositionHasDraft(active);
    const selection = pageSelection();
    const anchors = [fabAnchorAt(), selection && selectionAnchor(selection)].filter(
      (anchor) => anchor !== null,
    );
    const caret = userCaret()?.element;
    const writing = caret && active?.contains(caret) ? caret : active;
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
      (active instanceof HTMLElement &&
        active.isContentEditable &&
        inputs.typed(active) !== null &&
        !retains(writing))
    );
  }

  return { unaccountedGesture, midComposition };
}
