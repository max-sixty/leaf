/* What Leaf's boot (`browser/leaf.ts`) has done before a widget draws, for a test that
   draws one: it has provided `seatLayer` on the document and mounted the application
   (`mountApplication`). The application here holds the one route a widget drawn in
   these tests reaches: the page's threads as their placement reads them. A test of a
   route the application builds, such as recording a widget's action, mounts its own
   over this one.

   `dom.mjs` doesn't mount this for every test, since these modules read the document
   as they evaluate: a test that first declares its document, such as the canonical link
   a page's server adds, imports them only after. */
import { provideDocumentLayer } from "/runtime/readings/effect-root.js";
import { seatLayer } from "/runtime/host/widget-seat.js";
import { setMounted } from "/runtime/host/mounted.js";
import { readThreads } from "/runtime/records/thread/placement.js";

provideDocumentLayer(document, seatLayer);
setMounted(/** @type {any} */ ({ readThreads }));
