/* Compiled from index.ts by build/typescript.mjs; edit that file. */ /* The physical annotation renderer: pins and contextual floating placement.
 * Boot imports this entry only for overlay presentation, so a page that presents its
 * own annotations (`data-annotations=page`) loads none of this closure; no other
 * runtime owner reaches it (`.config/dependency-cruiser.mjs`, `core-independent-of-overlay`).
 * Its factories share the core runtime's canonical owners.
 *
 * It lives in the kernel rather than the bundled default package: every
 * module here reads private runtime owners, which no package may import, so the
 * package boundary would hold only by exempting the default package from it, and
 * composition, the import graph, lint and installation preparation would each carry a
 * special case for this directory. Boot's dynamic import (`browser/leaf.ts`), not the package, is what
 * keeps a page-owned presentation from loading it.
 *
 * The maintainer chose to keep the margin on every screen, as rail entries where the
 * page has a strip for them and as pins where it doesn't. A widget that draws a Thread
 * button carries its own threads there; the margin marks what has no such button: a
 * thread on words, a paragraph, a row or an option, and a suggestion with its Accept and
 * Reject. Drawing the rail alone would save the pins' seating (`pin-seating.js`), and
 * would leave a thread on a block and a suggestion with no mark on a phone, in a narrow
 * pane or on a workspace page. */
export { createMarginProjection } from "./margin-projection.js";
export { createFloatingResponsePlacement } from "./composing/floating-response.js";
export { syncMarginContentLayout } from "./margin-layout.js";
export { floatingSelections } from "./floating.js";
export { anchorBox } from "../../dom/css-anchors.js";
