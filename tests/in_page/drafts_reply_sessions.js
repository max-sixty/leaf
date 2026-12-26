/* Compiled from drafts_reply_sessions.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/drafts/reply-sessions.spec.ts reads inside the page. */
import { readAtom, replyIsEditing } from "/runtime/check-api.js";

/** Whether the reply of the thread keyed `key` is open in its native editing session
 *  (records/thread/replies.ts, `replyIsEditing`). */
export function replyEditing(key        )          {
  return replyIsEditing(readAtom, key);
}
