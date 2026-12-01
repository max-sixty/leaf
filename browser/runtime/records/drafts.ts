/* The user's unsent words: one copy of each draft, which the page's server keeps for
   every tab and device, and each box's view of it.

   Every unsent composition persists:

   - the general comment box;
   - each thread reply;
   - the selection composer, including its anchor, mode and drawing;
   - a thread's first message and replies;
   - an `lf-draft` edit.

   Single-owner modules beneath this facade:

   - `draft-store.ts`: shared draft store, context naming, server sync, conflict
     adoption, unload/reload persistence, and the `draftsReading` list;
   - `draft-editors.ts`: live editor subscriptions, `DraftHost` registry, writing-place
     tracking, and revision editing continuity;
   - `draft-delivery.ts`: sending drafts and messages, provisional masking, refusal and
     undo word return, discard-to-undo, and the package `draft()` factory;
   - `draft-resume.ts`: Resume writing (`g i`, `resumeDraft`, `showDraft`), orphaned
     draft relocation (`moveToPage`), and reload held-keystroke recovery. */

import { initializeDraftStore } from "./draft-store.js";
import { startHeldWords } from "./draft-resume.js";

export type { ComposerDraft, DraftNews, ListedDraft } from "./draft-store.js";
export {
  PAGE_DRAFT,
  clearDraft,
  commentContext,
  commentDraft,
  composerCtx,
  composerPayload,
  draftAnchor,
  draftContexts,
  draftHasContent,
  draftSends,
  draftsReading,
  draftsWaiting,
  hearDrafts,
  isComposerDraft,
  loadDraft,
  replyContext,
  rewriteContext,
  saveDraft,
  tellDraft,
  threadDraft,
} from "./draft-store.js";

export type { DraftRoute, EditorDestination } from "./draft-editors.js";
export {
  captureDraftEditing,
  closeDraft,
  draftEditingDestination,
  draftEditingStands,
  draftFocus,
  forgetWritingPlace,
  mirrorDraft,
  noticeDraftKept,
  registerDraftHost,
  rememberWriting,
  restoreDraftEditing,
  standsOnDraft,
  watchDraft,
  watchDrafts,
} from "./draft-editors.js";

export type { Discarded } from "./draft-delivery.js";
export {
  discardDraft,
  draft,
  giveBackWords,
  keepDiscardsWith,
  keepRefusedWords,
  sendDraft,
  sendMessage,
} from "./draft-delivery.js";

export { createWritingResume } from "./draft-resume.js";

// The drafts start from the copies the page this tab reloaded left waiting
// (`takeWaitingDrafts`), then those the document was served with (`lf-drafts`), heard
// as any reading is (`hearReading`), then the words the key hold let go
// (`takeHeldWords`); every later change reaches the list through the maps. A document
// served without them, as a release's or an export's, hears them at its first look, or
// has none.
initializeDraftStore();
startHeldWords();
