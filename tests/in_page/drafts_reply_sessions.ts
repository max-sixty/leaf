/* What tests/e2e/browser/drafts/reply-sessions.spec.ts reads inside the page. */
import { readAtom, replyIsEditing } from "/runtime/check-api.js";

/** Whether the reply of the thread keyed `key` is open in its native editing session
 *  (records/thread/replies.ts, `replyIsEditing`). */
export function replyEditing(key: string): boolean {
  return replyIsEditing(readAtom, key);
}
