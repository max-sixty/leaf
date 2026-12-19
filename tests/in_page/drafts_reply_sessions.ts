/* What tests/browser/drafts/test_reply_sessions.py reads inside the page. */
import { readAtom, replyIsEditing } from "/runtime/check-api.js";

/** Whether the reply of the thread keyed `key` is open in its native editing session
 *  (records/thread/replies.ts, `replyIsEditing`). */
export function replyEditing(key: string): boolean {
  return replyIsEditing(readAtom, key);
}
