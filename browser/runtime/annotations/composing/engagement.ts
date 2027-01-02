/* User gestures and drafts that a document replacement would cut short, as one reading
   (`midComposition`): a revision's admission reads it through the root's
   `RevisionHost`, and while it holds, the state feed follows it to install the revision
   as it ends (features/version.js). */
import { typesText } from "../../dom/focus-targets.js";
import { dragHeld } from "../../dom/press.js";
import { focused } from "../../dom/focus.js";
import { selectionAtom } from "../../dom/native-selection.js";
import type { AtomRead } from "../../base/state-atom.js";
import { replyDraftsHold } from "../../records/thread/replies.js";
import { selectionAnchor } from "./capture.js";
import { sessionAt, writingAt } from "../../records/editor-sessions.js";
import { elementById, pageSelection } from "../../readings/passages.js";
import { isPageModeActive } from "../../dom/page-modes.js";
import { box, boxAnchor, capturing } from "./box.js";
import { standingReactions } from "../margin-reactions.js";

// Admission says what its install leaves as the user has it (`intact`). A selected
// passage, the comment box's or the reactions' anchor needs its complete authored scope
// kept, since preserving a paragraph alone can still leave its durable quote ambiguous.
// An editor of the page the user is writing in needs kept whole, as the one unit a carry
// keeps or moves their words by (records/form-preservation.js, `keepTyped`). A fresh
// document keeps nothing (no `intact`), and its caller judges an editor of the page, which
// holds only while the user can be typing there. Each fact that can end a hold is read
// through `get`, so a reading of this one reads again as any of them moves.
export function midComposition(
  fieldOf: (context: string, get: AtomRead) => Element | null,
) {
  return (get: AtomRead, intact?: (node: Element | null | undefined) => boolean) => {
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
      anchors.every((anchor) => intact?.(elementById(anchor.element)));
    return Boolean(
      ((on || anchors.length > 0) && !keptPassages) ||
      isPageModeActive(get, "select-mode") ||
      isPageModeActive(get, "page-search") ||
      isPageModeActive(get, "capture-area") ||
      capturing(get) ||
      dragHeld(get) ||
      replyDraftsHold(get, (field) => intact?.(field) ?? false, fieldOf) ||
      (active !== null &&
        (intact ? !intact(active) : sessionAt(active) !== null) &&
        typesText(active) &&
        writingAt(get, active)),
    );
  };
}
