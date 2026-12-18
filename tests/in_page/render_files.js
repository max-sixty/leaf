/* Compiled from render_files.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_files.py runs inside the page. */
import { setChildren } from "/runtime/check-api.js";

/** Make `moved` the one child of the element `destination`, as a revision replaces a
 *  parent's children (dom/dom-children.ts, `setChildren`). */
export function moveInto(moved         , destination        )       {
  const parent = document.getElementById(destination);
  if (!parent) throw new Error(`no element #${destination}`);
  setChildren(parent, [moved]);
}
