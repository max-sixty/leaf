/* What Leaf's boot (`browser/leaf.ts`) provides before a widget draws, as an explicit
   Layer and scoped fixture (`openBoot`, `useBoot`) for runtime tests: `<lf-age>`
   (`AgeElement`), the core document service layers with the page's walk, the data
   projection's hearing of the walk and anchor placement over it, the mounted application
   routes (`ThreadActions`), read tracking that reads nothing, the page modes
   (`PageModes`), the floating panel stores, and the root's readers of the user's inputs
   (`pageInputsLayer`). Importing this module is inert; construct the fixture after any
   document markup setup and close it in teardown. */
import { after } from "node:test";
import { Layer } from "/vendor/effect-ui.js";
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
import { refuseData } from "/runtime/host/widget-host.js";
import { createDataProjection } from "/runtime/records/projection/data.js";
import { AnchorPlacement } from "/runtime/records/thread/anchor-placement.js";
import { coreServicesLayer } from "/runtime/document-root.js";
import { mountChrome } from "./chrome-root.mjs";
import { mountTree } from "./mount-tree.mjs";
import { openDocumentFixture } from "./document-fixture.mjs";
import { pageInputsLayer } from "./page-inputs.mjs";

const bootLayer = Layer.mergeAll(
  createDataProjection({ placeAgain: () => {}, refuse: refuseData }),
  AgeElement,
  Layer.succeed(ThreadActions, /** @type {any} */ ({})),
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
  pageInputsLayer,
).pipe(
  // A comment box that stays shut, as no test drawing a widget opens one.
  Layer.provideMerge(
    AnchorPlacement.layer({
      pending: () => null,
      placed: () => {},
    }),
  ),
  Layer.provideMerge(PageModes.layer),
  Layer.provideMerge(coreServicesLayer),
);

/** Build `bootLayer` (optionally extended with `extra`) as `doc`'s write-once document
 *  boundary in its own Scope. Returns `{ context, scope, get, close, placeThreads,
 *  mountTree, mountChrome }` with mounts bound explicitly to the fixture's context.
 * @param {any} [extra] @param {Document} [doc] */
export function openBoot(extra = Layer.empty, doc = document) {
  const layer =
    extra === Layer.empty ? bootLayer : extra.pipe(Layer.provideMerge(bootLayer));
  const fixture = openDocumentFixture(layer, doc);
  return {
    ...fixture,
    /** Place `input`'s threads, comment box draft and saved drafts as the page stands now.
     * @param {any} input */
    placeThreads: (input) => fixture.get(AnchorPlacement).read(input),
    /** Mount an isolated `AuthoredTree` bound to this fixture's context.
     * @param {Element} container @param {readonly any[]} nodes @param {{ keys?: boolean, layer?: any }} [options] */
    mountTree: (container, nodes, options) =>
      mountTree(container, nodes, { context: fixture.context, ...options }),
    /** Mount a chrome view bound to this fixture's context.
     * @param {any} component @param {Element} container @param {any} props
     * @param {{ onFailure?: () => void, onEmit?: (event: any) => void, layer?: any }} [options] */
    mountChrome: (component, container, props, options) =>
      mountChrome(component, container, props, {
        context: fixture.context,
        ...options,
      }),
  };
}

/** Open the boot fixture for the current test file and tear it down via `after()`.
 * @param {any} [extra] @param {Document} [doc] */
export function useBoot(extra = Layer.empty, doc = document) {
  const fixture = openBoot(extra, doc);
  after(() => fixture.close());
  return fixture;
}
