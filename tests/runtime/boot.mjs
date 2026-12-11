/* What Leaf's boot (`browser/leaf.ts`) has done before a widget draws, for a test that
   draws one: it has provided `seatLayer`, `<lf-age>` (`AgeElement`), the core document
   service layers, and the mounted application routes (`ThreadActions`,
   `WidgetProjection`). A test that first declares its document, such as the canonical
   link a page's server adds, imports them only after. */
import { Layer } from "/vendor/effect-ui.js";
import { AgeElement } from "/runtime/age.js";
import {
  CommandDispatch,
  PageNavigation,
  ThreadActions,
  WidgetProjection,
} from "/runtime/host/app-services.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { createDataProjection } from "/runtime/records/projection/data.js";
import { readThreads } from "/runtime/records/thread/placement.js";
import { coreServicesLayer } from "/runtime/document-root.js";

const { projectMarked } = createDataProjection({ invalidateDom: () => {} });

provideDocumentLayer(
  document,
  Layer.mergeAll(
    coreServicesLayer,
    AgeElement,
    Layer.succeed(ThreadActions, /** @type {any} */ ({ readThreads })),
    Layer.succeed(CommandDispatch, /** @type {any} */ ({})),
    Layer.succeed(PageNavigation, /** @type {any} */ ({})),
    Layer.succeed(WidgetProjection, {
      projectMarked,
      invalidateDom: () => Promise.resolve(),
    }),
  ),
);
