/* The physical annotation renderer: pins and contextual floating placement.
 * A document's entry loads it ahead of boot only for overlay presentation, so a page that
 * presents its own annotations (`data-annotations=page`) loads none of this closure; no other
 * runtime owner reaches it (`.config/dependency-cruiser.mjs`, `core-independent-of-overlay`).
 * Its factories share the core runtime's canonical owners.
 *
 * It lives in the kernel rather than the bundled default package: every
 * module here reads private runtime owners, which no package may import, so the
 * package boundary would hold only by exempting the default package from it, and
 * composition, the import graph, lint and installation preparation would each carry a
 * special case for this directory. The entry (`entryModule` in server/serving/delivery.ts), not the package, is what
 * keeps a page-owned presentation from loading it.
 *
 * The maintainer chose to keep the margin on every screen, as rail entries where the
 * page has a strip for them and as pins where it doesn't. A widget that draws a Thread
 * button carries its own threads there; the margin marks what has no such button: a
 * thread on words, a paragraph, a row or an option, and a suggestion with its Accept and
 * Reject. Drawing the rail alone would save the pins' seating (`pin-placement.js`), and
 * would leave a thread on a block and a suggestion with no mark on a phone, in a narrow
 * pane or on a workspace page. */
import { provideAnnotationRenderer } from "../../base/annotation-renderer.js";
import { anchorBox } from "../../dom/css-anchors.js";
import { floatingSelections } from "./floating.js";
import { MarginOverlay } from "./margin-projection.js";

export { anchorBox, floatingSelections, MarginOverlay };

provideAnnotationRenderer({ anchorBox, floatingSelections, MarginOverlay });
