/* Compiled from tab_drafts.ts by build/typescript.mjs; edit that file. */ /* What this tab holds of its drafts (records/drafts.ts), which a test waits on before
   reading what the page's server holds. */
import {
  captureDraftEditing,
  draftHasContent,
  draftsWaiting,
  loadDraft,
} from "/runtime/check-api.js";

/** Whether this tab has sent the page's server every word it holds. */
export function allSent()          {
  return draftsWaiting().length === 0;
}

/** Whether this tab holds `text` as the words of the draft at `context`, null for
 *  none. */
export function holdsWords(context        , text               )          {
  return (loadDraft(context)?.text ?? null) === text;
}

/** Whether this tab holds no unsettled words for the draft at `context`, words it is
 *  sending included. */
export function settled(context        )          {
  return !draftHasContent(context);
}

/** The draft whose editor focus is in (records/draft-editors.ts, `captureDraftEditing`):
 *  its context, the generation its words were last sent as (`attempt`, null before any
 *  send), and the words in the editor; null where focus is in no draft's editor. */
export function focusedDraft()



         {
  const editing = captureDraftEditing();
  return (
    editing && {
      context: editing.context,
      attempt: editing.attempt ?? null,
      words: editing.words,
    }
  );
}
