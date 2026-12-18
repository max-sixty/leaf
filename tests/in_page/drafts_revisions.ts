/* What tests/browser/drafts/test_revisions.py reads inside the page. */
import { readApplication } from "/runtime/check-api.js";

/** Whether the application has presented its document. */
export { applicationPresented } from "/runtime/check-api.js";

/** Whether the application reads revision `revision` of the document. */
export function readsRevision(revision: number): boolean {
  return readApplication().document.revision === revision;
}
