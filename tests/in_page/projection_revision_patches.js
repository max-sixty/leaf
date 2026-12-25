/* Compiled from projection_revision_patches.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/projection/revision-patches.spec.ts reads inside the page. */
import { readApplication } from "/runtime/check-api.js";

/** The id of each widget the page's document reading describes. */
export function describedWidgets()           {
  return [...readApplication().document.descriptors.keys()];
}
