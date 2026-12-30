/* The mark the runtime writes on a press of its own that the library's control
 * constructors don't build (lib/controls.js): a press that is content of its own. */
import { keeps } from "../lib/keeps.js";
import { actionClass } from "../shared/control-faces.js";

// A press that is content of its own, such as a message's picture, which the page's
// readings treat as the message's words rather than Leaf's apparatus: it wears its
// role's face and the press's mark, and none of a generated control's (`lf-ui`,
// `data-lf-gen`).
export const offerContentElement = <T extends Element>(
  node: T,
  role: LeafActionRole,
  cls?: string,
): T => {
  keeps(node, "class", actionClass(role, cls));
  if (node instanceof HTMLButtonElement) keeps(node, "type", "button");
  keeps(
    node,
    "data-lf-offer",
    node instanceof HTMLButtonElement ? node.type : node.localName,
  );
  return node;
};
