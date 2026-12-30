/* What Leaf's boot (`browser/leaf.ts`) has done before a widget draws, for a test that
   draws one or reads the page's words: it has provided `widgetHostLayer`, `<lf-age>`
   (`AgeElement`), the core document service layers with the page's walk, the data
   projection's hearing of the walk and anchor placement over it, the mounted application
   routes (`ThreadActions`), read tracking that reads nothing, the page modes (`PageModes`), and the root's readers of the
   user's inputs (page-inputs.mjs). A test that first declares its document, such as the
   canonical link a page's server adds, imports them only after. */
import { Layer } from "/vendor/effect-ui.js";
import { getService } from "/runtime/base/document-context.js";
import { AgeElement } from "/runtime/age.js";
import { CommandDispatch, PageNavigation } from "/runtime/records/app-services.js";
import { ThreadActions } from "/runtime/records/thread/actions.js";
import { Versions } from "/runtime/features/version.js";
import { ReadTracking } from "/runtime/records/thread/read.js";
import { PageModes } from "/runtime/dom/page-modes.js";
import { PanelBox } from "/runtime/panel/box-motion.js";
import { PanelActs, viewChannel } from "/runtime/panel/panel-events.js";
import { PanelNav } from "/runtime/panel/panel-nav.js";
import { PanelStore } from "/runtime/panel/panel-state.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { refuseData } from "/runtime/host/widget-host.js";
import { createDataProjection } from "/runtime/records/projection/data.js";
import { AnchorPlacement } from "/runtime/records/thread/anchor-placement.js";
import { readThreads } from "/runtime/records/thread/placement.js";
import { coreServicesLayer } from "/runtime/document-root.js";
import "./page-inputs.mjs";

provideDocumentLayer(
  document,
  Layer.mergeAll(
    createDataProjection({ placeAgain: () => {}, refuse: refuseData }),
    // A comment box that stays shut, as no test drawing a widget opens one.
    AnchorPlacement.layer({
      pending: () => null,
      placed: () => {},
    }),
    AgeElement,
    Layer.succeed(ThreadActions, /** @type {any} */ ({ readThreads })),
    Layer.succeed(ReadTracking, { observe: () => () => {}, afterPass: () => {} }),
    Layer.succeed(CommandDispatch, /** @type {any} */ ({})),
    Layer.succeed(PageNavigation, /** @type {any} */ ({})),
    Layer.succeed(
      Versions,
      /** @type {any} */ ({
        showComparison() {},
        endComparison() {},
        pressComparison() {},
        showLatest() {},
        showVersion() {},
      }),
    ),
    viewChannel(PanelActs),
    Layer.mergeAll(PanelBox.layer, PanelNav.layer).pipe(
      Layer.provideMerge(PanelStore.layer),
    ),
  ).pipe(Layer.provideMerge(PageModes.layer), Layer.provideMerge(coreServicesLayer)),
);

/** Place `input`'s threads, comment box draft and saved drafts as the page stands now, as
 *  placement does with what it follows (`AnchorPlacementService["read"]`), for a test
 *  that places anchors the application's state doesn't hold. */
export const placeThreads = (input) => getService(AnchorPlacement).read(input);
