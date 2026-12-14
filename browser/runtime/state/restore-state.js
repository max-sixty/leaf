/* Compiled from restore-state.ts by build/typescript.mjs; edit that file. */ /* `USER_VIEW_RESTORE_CASES` declares each stored runtime arrangement the render suite
   must visit. Add a new remembered surface here when the surface is introduced.

   Every way this page can come up that is not a first visit, each named by the fact its
   store holds. The browser gate arrives once in each, because every other reading it
   takes is of a first visit: a fresh context holds nothing, so the mode is off. So the
   restores are the one road onto the page the gate does not walk on its own. Declared
   here rather than listed in the gate, because a list over there stops at the surfaces
   it was taught; this one is read on the day a surface starts remembering something.
   One stored fact each rather than the combinations of them: what a finding has to name
   is the restore that broke, and the geometry the combinations would add is measured on
   the first visit already. */
import { PAGE_SCOPE } from "./storage.js";
import { DESIGN_MODE_KEY } from "../base/design-readings.js";
// Where the tab's entry `key` stands in the browser's own storage (state/storage.js,
// `tabEntry`), for a check that arranges what a tab kept before the page loads.
export const tabEntryAt = (key        ) => ({
  store: "session",
  key: PAGE_SCOPE + key,
});

// The tab coordinates shared by restoration evidence and their owners.
export const ANNOTATIONS_KEY = "lf-annotations";
export const THREADS_IN_PANEL_KEY = "lf-threads-in-panel";

export const USER_VIEW_RESTORE_CASES = [
  { name: "design mode on", ...tabEntryAt(DESIGN_MODE_KEY), value: "true" },
  { name: "annotations hidden", ...tabEntryAt(ANNOTATIONS_KEY), value: "true" },
  {
    name: "threads open in the panel",
    ...tabEntryAt(THREADS_IN_PANEL_KEY),
    value: "true",
  },
];
