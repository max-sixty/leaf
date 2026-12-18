/* What Leaf's boot (`browser/leaf.ts`) has done before a widget draws, for a test that
   draws one or reads the page's words: it has provided `seatLayer`, `<lf-age>`
   (`AgeElement`), the core document service layers with the page's walk, the data
   projection's hearing of the walk and anchor placement over it, the mounted application
   routes (`ThreadActions`), the surfaces that give way to page modes
   (`PageModeSurfaces`), and the root's readers of the user's inputs
   (`pageInputsLayer`). A test that first declares its document, such as the canonical
   link a page's server adds, imports them only after. */
import { Layer } from "/vendor/effect-ui.js";
import { getService } from "/runtime/base/document-context.js";
import { AgeElement } from "/runtime/age.js";
import { CommandDispatch, PageNavigation } from "/runtime/host/app-services.js";
import { ThreadActions } from "/runtime/records/thread/actions.js";
import { PageModeSurfaces } from "/runtime/dom/page-modes.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { refuseData } from "/runtime/host/widget-seat.js";
import { createDataProjection } from "/runtime/records/projection/data.js";
import { AnchorPlacement } from "/runtime/records/thread/anchor-placement.js";
import { readThreads } from "/runtime/records/thread/placement.js";
import { coreServicesLayer, pageInputsLayer } from "/runtime/document-root.js";

provideDocumentLayer(
  document,
  Layer.mergeAll(
    createDataProjection({ invalidateDom: () => {}, refuse: refuseData }),
    // A comment box that stays shut, as no test drawing a widget opens one.
    AnchorPlacement.layer({
      boxDraft: () => ({ open: false, anchor: null }),
      placed: () => {},
    }),
    AgeElement,
    Layer.succeed(ThreadActions, /** @type {any} */ ({ readThreads })),
    Layer.succeed(CommandDispatch, /** @type {any} */ ({})),
    Layer.succeed(PageNavigation, /** @type {any} */ ({})),
    Layer.succeed(PageModeSurfaces, {
      putViewsAway: () => {},
      standDownCommentBoxes: () => {},
    }),
    pageInputsLayer,
  ).pipe(Layer.provideMerge(coreServicesLayer)),
);

/** Place `input`'s threads, comment box draft and saved drafts as the page stands now, as
 *  placement does with what it follows (`AnchorPlacementService["read"]`), for a test
 *  that places anchors the application's state doesn't hold. */
export const placeThreads = (input) => getService(AnchorPlacement).read(input);
