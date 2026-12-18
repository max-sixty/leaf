/* Compiled from tab_drafts.ts by build/typescript.mjs; edit that file. */ /* What this tab holds of its drafts (records/drafts.ts), which a test waits on before
   reading what the page's server holds. */
import { draftHasContent, draftsWaiting, loadDraft } from "/runtime/check-api.js";

/** Whether this tab has sent the page's server every word it holds. */
export function allSent()          {
  return draftsWaiting() === 0;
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
