/* Compiled from threads_in_panel.ts by build/typescript.mjs; edit that file. */ /* Where this tab opens a thread about a passage: in the panel, or beside its passage
   (records/thread/threads-in-panel.ts). */
import { tabEntryAt, THREADS_IN_PANEL_KEY } from "/runtime/check-api.js";

/** Have this tab open threads about a passage in the panel, or with `on` false beside
 *  their passages, as for a user who chose that on an earlier visit: the choice stored
 *  for the tab and read again, which says nothing in the panel's field, as a reload
 *  doesn't. */
export function choose(on          = true)       {
  // The tab's entry, read again as another document's write is.
  const { key } = tabEntryAt(THREADS_IN_PANEL_KEY);
  if (on) sessionStorage.setItem(key, "true");
  else sessionStorage.removeItem(key);
  dispatchEvent(new StorageEvent("storage", { key }));
}
