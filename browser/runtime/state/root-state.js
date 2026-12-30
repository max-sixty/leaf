/* Compiled from root-state.ts by build/typescript.mjs; edit that file. */ /* Runtime ownership for attributes and inline styles on the document roots.

   Authored revisions may replace html and body attributes in place while the live
   runtime keeps the same elements. A runtime writer registers each value it sets, so
   revision activation can replace only the authored share without inferring ownership
   from names or serialized values. Each door writes only what changes the root: a
   invalidated value on `html` or `body` restyles the whole document all the same.

   In Chromium, a custom property that changes on `html` restyles every element, since
   every element inherits it, unless it is registered as non-inheriting. So a value only
   the root reads, or one that changes with the user's input, is written as the plain
   property it sets, and a custom property only for a token the page's
   CSS inherits that changes as rarely as its source, such as a page tab strip's
   height (dom/root-headers.js). */

import { keeps } from "../lib/keeps.js";

const runtimeAttributes = new WeakMap                      ();
const runtimeStyles = new WeakMap                                    ();

/** Sets attribute `name` on the root `node` to `value`, or removes it for null, as the
 *  runtime's. */
export function setRuntimeRootAttribute(node         , name        , value         ) {
  let attributes = runtimeAttributes.get(node);
  if (!attributes) runtimeAttributes.set(node, (attributes = new Set()));
  attributes.add(name);
  keeps(node, name, value);
}

/** Sets inline style `property` on the root `node`, as the runtime's. */
export function setRuntimeRootStyle(
  node                       ,
  property        ,
  value        ,
  priority = "",
) {
  let properties = runtimeStyles.get(node);
  if (!properties) runtimeStyles.set(node, (properties = new Set()));
  properties.add(property);
  node.style.setProperty(property, value, priority);
}

export function removeRuntimeRootStyle(node                       , property        ) {
  runtimeStyles.get(node)?.delete(property);
  node.style.removeProperty(property);
}

/** The attributes and inline style properties the runtime has set on `root`. */
export const runtimeRootState = (root             ) => ({
  attributes: new Set(runtimeAttributes.get(root) ?? []),
  styles: new Set(runtimeStyles.get(root) ?? []),
});
