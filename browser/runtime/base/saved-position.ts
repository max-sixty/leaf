/* A place the user stood, held as plain data so that it can be stored, carried and
   read back after the nodes it was read from have gone: the caret in a text field
   (dom/focus-targets.js, `readCaret`), where a thread view was being read
   (records/thread/reply-landing.js, `readingIn`), and the working place the menu holds
   for a press (records/history.js, `readPlace`, `returnPlace`). */

import { Schema } from "/vendor/effect-ui.js";

const CaretDirectionSchema = Schema.Literals(["forward", "backward", "none"]);

/** A selection in a text field, as `readCaret` reads one (dom/focus-targets.js). */
export const CaretSchema = Schema.Tuple([
  Schema.Int,
  Schema.Int,
  Schema.optionalKey(CaretDirectionSchema),
]);
export type Caret = typeof CaretSchema.Type;
export type ThreadReading = { offset: number } & (
  | { message: string }
  | { summary: string }
);
export type SavedPosition = {
  focus: WeakRef<Element> | null;
  place: WeakRef<Element> | null;
  caret: Caret | null;
  ends: [[WeakRef<Node>, number], [WeakRef<Node>, number]] | null;
  thread: { id: string; reading: ThreadReading | null } | null;
  // Whether the user's focus showed there, so a return rings it again.
  shown: boolean;
};
