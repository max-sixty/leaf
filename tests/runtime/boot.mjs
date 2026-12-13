/* What Leaf's boot (`browser/leaf.ts`) has done before a widget draws, for a test that
   draws one or reads the page's words: it has provided `seatLayer`, `<lf-age>`
   (`AgeElement`), the core document service layers with the page's walk, the data
   projection's hearing of the walk and anchor placement over it, the mounted application
   routes (`ThreadActions`), and the root's count of the user's inputs
   (`userInputsLayer`). A test that first declares its document, such as the canonical
   link a page's server adds, imports them only after. */
import { Layer } from "/vendor/effect-ui.js";
import { AgeElement } from "/runtime/age.js";
import {
  CommandDispatch,
  PageNavigation,
  ThreadActions,
} from "/runtime/host/app-services.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { refuseData } from "/runtime/host/widget-seat.js";
import { createDataProjection } from "/runtime/records/projection/data.js";
import { AnchorPlacement } from "/runtime/records/thread/anchor-placement.js";
import { readThreads } from "/runtime/records/thread/placement.js";
import { coreServicesLayer } from "/runtime/document-root.js";
import { userInputsLayer } from "/runtime/dom/user-inputs.js";

provideDocumentLayer(
  document,
  Layer.mergeAll(
    createDataProjection({ invalidateDom: () => {}, refuse: refuseData }),
    AnchorPlacement.layer,
    AgeElement,
    Layer.succeed(ThreadActions, /** @type {any} */ ({ readThreads })),
    Layer.succeed(CommandDispatch, /** @type {any} */ ({})),
    Layer.succeed(PageNavigation, /** @type {any} */ ({})),
    userInputsLayer,
  ).pipe(Layer.provideMerge(coreServicesLayer)),
);
