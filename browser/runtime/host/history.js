/* Compiled from history.ts by build/typescript.mjs; edit that file. */ /* The page's history as widgets read it (`readHistory`).

   Projection answers where state stands. A widget that narrates how the state arrived,
   as the activity record does, reads that here rather than through raw `events`. An
   Effect UI component's inputs reads it, so the widget follows both initial state and
   later publications. */
import { readPart } from "../state/semantic-state.js";

// The server's history reading: `events`, the newest logged events, newest first, each
// already carrying its thread, whether it was undone, and a gesture's words as its own
// document had them, and the application's `phase`, so a widget never replaces a
// reading it retained with the empty one a page shows before it is `ready`.
export const readHistory = readPart((root) => ({
  phase: root.phase,
  events: root.authoritative?.browser.history ?? [],
}));
