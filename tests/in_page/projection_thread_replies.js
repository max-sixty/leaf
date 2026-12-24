/* Compiled from projection_thread_replies.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/projection/thread-replies.spec.ts reads inside the page. */
import { readApplication } from "/runtime/check-api.js";

/** What the page's reading holds of the widget `id` a reply carries: whether its
 *  document describes the widget and holds its authored state, the words its `edit`
 *  verb holds, and whether the widget is on the page. */
export function replyWidget(id        )




  {
  const { document: held, effective } = readApplication();
  return {
    described: held.descriptors.has(id),
    authored: held.authored.has(id),
    body: effective.widgets.get(id)?.state.edit?.value ?? null,
    mounted: Boolean(document.getElementById(id)),
  };
}
