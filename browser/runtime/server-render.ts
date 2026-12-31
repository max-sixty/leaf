/* The page's first draw as its server renders it (server/serving/ssr.ts): the document's
   root (`LeafRoot`, document-root.js) drawn by Effect UI's `HtmlServer` over the source
   the delivery wrote, in a realm the server keeps with a DOM of its own
   (server/serving/ssr-realm.ts) and the runtime it serves the page. The browser hydrates
   that drawing (`mountDocument`), so the two agree by construction: the same walk, the
   same components, the same keys.

   The server draws what the delivery alone says. No state answer has applied, nothing
   draws the chrome, and no widget's module has loaded, so a widget stands as it does while
   it loads (host/widget-host.js). The browser draws what its first answer and the modules
   change. The application's services that a first draw never calls stand empty here.

   The realm draws one page at a time, each walked from its first key as the page's boot
   walks it, over that page's registry alone. */
import {
  AtomRegistry,
  Context,
  Effect,
  Html,
  Layer,
  type Renderer,
  Schema,
} from "/vendor/effect-ui.js";
import { AgeElement } from "./age.js";
import { buildDocumentBaseLayer } from "./base/document-context.js";
import { ChromeFeature, coreServicesLayer, LeafRoot } from "./document-root.js";
import { PageModes } from "./dom/page-modes.js";
import { restartRoots } from "./dom/tooltip-keys.js";
import { Versions } from "./features/version.js";
import { refuseData, widgetHostLayer } from "./host/widget-host.js";
import { labelWords } from "./lib/text-format.js";
import { contents } from "./lib/effect-helpers.js";
import { PanelBox } from "./panel/box-motion.js";
import { PanelActs, viewChannel } from "./panel/panel-events.js";
import { PanelNav } from "./panel/panel-nav.js";
import { PanelStore } from "./panel/panel-state.js";
import { restartKeys } from "./readings/authored-tree.js";
import { CommandDispatch, PageNavigation } from "./records/app-services.js";
import { buildPageSource } from "./records/leaf-root.js";
import { createDataProjection } from "./records/projection/data.js";
import { ThreadActions } from "./records/thread/actions.js";
import { AnchorPlacement } from "./records/thread/anchor-placement.js";
import { readThreads } from "./records/thread/placement.js";
import { ReadTracking } from "./records/thread/read.js";
import { pageSourceAtom } from "./state/page-source.js";
import { replaceRegistry, registry } from "./state/registry.js";

/** What the server knows of a page as its delivery writes it. */
export type ServerRenderInput = Readonly<{
  /** The markup the delivery puts in `<template id="lf-source">`. */
  sourceHtml: string;
  registry: typeof registry;
  /** The `lang` and `dir` the author wrote on `<html>`, and the document's title. */
  authored: Readonly<{ lang: string | null; dir: string | null; title: string }>;
}>;

/** `HtmlServer.renderToHtml`, from the realm's one copy of Effect UI, which the browser's
 *  bundle leaves out. */
export type RenderToHtml = (
  component: typeof LeafRoot,
  props: unknown,
  options: { key: string; budget: 0 },
) => Effect.Effect<
  {
    html: string;
    state: Renderer.State;
    failures: ReadonlyArray<{ path: string; in: string; cause: unknown }>;
  },
  never,
  any
>;

// The chrome's seat, which the browser fills once the page has hydrated.
const NoChrome = Html.component({
  name: "leaf/Chrome",
  props: ChromeFeature.props,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => contents(h, []),
});

// The application's services a first draw reaches, with nothing behind those it doesn't
// call.
const applicationStandIns = Layer.mergeAll(
  createDataProjection({ placeAgain: () => {}, refuse: refuseData }),
  AnchorPlacement.layer({ pending: () => null, placed: () => {} }),
  AgeElement,
  Layer.succeed(ThreadActions, { readThreads } as never),
  Layer.succeed(ReadTracking, { observe: () => () => {}, afterPass: () => {} }),
  Layer.succeed(CommandDispatch, {} as never),
  Layer.succeed(PageNavigation, {} as never),
  Layer.succeed(Versions, {} as never),
  viewChannel(PanelActs),
  Layer.mergeAll(PanelBox.layer, PanelNav.layer).pipe(
    Layer.provideMerge(PanelStore.layer),
  ),
).pipe(Layer.provideMerge(PageModes.layer), Layer.provideMerge(coreServicesLayer));

const rootLayer = Layer.mergeAll(widgetHostLayer, ChromeFeature.toLayer(NoChrome)).pipe(
  Layer.provideMerge(applicationStandIns),
);

/** What draws each page the realm renders: its first draw from a page's `input`, the
 *  markup the browser hydrates and the state it hydrates with. The services every page
 *  shares are built here, once, as a page's boot builds them for its life, in the Scope
 *  the realm keeps. */
export const pageRenderer = (renderToHtml: RenderToHtml) =>
  Effect.map(
    buildDocumentBaseLayer(document, rootLayer),
    (context) => (input: ServerRenderInput) =>
      Effect.gen(function* () {
        replaceRegistry(input.registry);
        restartKeys();
        restartRoots();
        const template = document.createElement("template");
        template.innerHTML = input.sourceHtml;
        Context.get(context, AtomRegistry.AtomRegistry).set(
          pageSourceAtom,
          buildPageSource(template.content),
        );
        const { authored } = input;
        const rendered = yield* renderToHtml(
          LeafRoot,
          {
            authored: { ...authored, title: labelWords(authored.title) },
            waiting: 0,
            sample: null,
          },
          { key: "document", budget: 0 },
        ).pipe(Effect.provideContext(context));
        if (rendered.failures.length > 0)
          throw new Error(
            rendered.failures
              .map(({ path, in: at, cause }) => `${path} (${at}): ${String(cause)}`)
              .join("; "),
          );
        return { html: rendered.html, state: rendered.state };
      }),
  );
