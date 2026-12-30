/* The one test of whether a node is a shadow root and what hosts it, shared by the
   public composed-tree climbs (`lib/composed-tree.js`) and the full shadow-tree
   readings (`shared/shadow-tree.js`). */

// The host of `root` when it is a shadow root, else null: the one test of whether a climb
// crosses to a host. It asks the root's kind, since other roots answer `host` too — a
// document names its `<form name="host">` there, and a detached subtree's root is an
// element, an `<a>` or `<area>` whose `host` is its URL's. The kind is its node type
// rather than `instanceof ShadowRoot`, whose class belongs to one window: an iframe's
// runtime climbs its parent document's elements out to the frame's place in the page.
export const isShadowRoot = (node: Node | null | undefined): node is ShadowRoot =>
  node != null && node.nodeType === node.DOCUMENT_FRAGMENT_NODE && "host" in node;

export const shadowHost = (root: Node | null | undefined): Element | null =>
  isShadowRoot(root) ? root.host : null;
