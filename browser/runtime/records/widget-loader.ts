/* This module owns registry loading, pre-upgrade passage fences, dynamic widget
 * imports, and initial presentation. */
import { elementsIn } from "../base/elements-in.js";

import {
  paintDeclaredWords,
  watchNativeContent,
  watchPanes,
  watchQuietWords,
} from "./declared-words.js";
import { watchCodeBlocks } from "./code-copy.js";
import { watchHeadingLinks } from "./heading-links.js";
import { watchRootHeaders } from "../dom/root-headers.js";
import { reachScrollers } from "../dom/reach.js";
import { adoptRegistry, registry, tagsDeclaring, upgrades } from "../state/registry.js";
import { loadShadowRules } from "../dom/shadow.js";
import { revealLayer, sameLayer } from "../transport/layer-client.js";
import {
  applicationState,
  attachApplicationPresentation,
  readApplication,
  whenApplicationPresented,
} from "../state/semantic-state.js";
import { rememberAuthoredParents, stageAuthoredStates } from "./projection/authored.js";
import { hearOwnTrees } from "../base/widget-roots.js";
import { drawDescriptors, stageWidgetDescriptors } from "./widget-descriptors.js";
import { fencePassageParts } from "../readings/passages.js";
import { mountPage, runPageScripts } from "./leaf-root.js";
import type { SourcePairs } from "../dom/dom-children.js";
import {
  offlineInteractive,
  runtimeModule,
  runtimeResource,
} from "../state/context.js";
import { loadDeclaredMarkdown, formatDeclaredMarkdown } from "./page-markdown.js";
import { widgetImports } from "../state/widget-imports.js";

/* Registry loading and the one initial widget-upgrade lifecycle.

   A page loads what it uses. `importWidgetModules` is the one import-on-demand door: it takes
   the markup about to be drawn, imports each declared tag standing in it once per
   tab. Shared dependency preparation loads shadow rules where the scope
   holds or declares creation of a `shadow` widget, alongside any declared Markdown parser. Three
   boundaries introduce markup and all three use it — startup with the document, a
   version activation with the incoming authored body, and the state application with the
   markup an agent's reply carries, ahead of the panel building a body. Each of them
   names the tags it needs, so every widget the page's tree draws has its seat
   (records/leaf-root.js). A module whose own payload is large (`lf-diff`'s renderer)
   imports it on first render for the same reason. `missingUpgrades` therefore reports
   the page's own widgets; that a declared module exists at all stays `package check`'s.
   An offline export embeds only the widget modules these boundaries can ask for
   (`_module_urls` in `exporting.py`), so a new boundary is one it has to read too.

   Preloading a revision leaves its authored document intact; the page's tree draws a
   declared Markdown body as its rendering (records/leaf-root.js). Thread messages
   format after their own source capture.

   Required widget imports reject through the startup or activation boundary; a missing
   module cannot count as a completed upgrade. */
// An opaque widget and its original direct children fence passage capture. Record them
// before upgrades move or replace nodes.
const rememberedPassageRoots = new WeakSet();

type Scope = Document | DocumentFragment | Element;

export function rememberPassageParts(
  scope: Scope = document,
  original: (node: Element) => Element = (node) => node,
) {
  for (const tag of tagsDeclaring((entry, tag) => upgrades(tag) && !entry.verbatim))
    for (const root of elementsIn(scope, tag)) {
      const live = original(root);
      if (rememberedPassageRoots.has(live)) continue;
      rememberedPassageRoots.add(live);
      fencePassageParts(live, [...root.children].map(original));
    }
}

// A widget no tree drew, as in an agent's message, draws its children in a tree of its
// own, in place of the ones its message held, so they hold the readings those did.
hearOwnTrees((widget) => {
  rememberAuthoredParents(widget);
  rememberPassageParts(widget);
});

// The one import-on-demand door: a page loads the modules its own markup uses and no
// others. The vocabulary is the layer's and the page is one document in it, so
// importing every declared tag would make every page pay for the whole layer.
//
// Three boundaries can bring a tag into the document and all three ask here: startup,
// a version activation, and the panel's instantiation of the markup an agent
// message carries. Each of them holds the markup it is about to upgrade, so each can
// name what it needs; a MutationObserver could only import after the element was
// already connected, which is the one order the startup contract forbids.
//
// Native ESM imports share the module's loading and evaluation across callers.
// Rejections reach startup and activation, which must not present markup whose
// required module is absent.
const registryUrl = () => runtimeResource("/registry.json");
const widgetUrl = (tag: string) =>
  offlineInteractive
    ? runtimeModule(`/widgets/${tag}.js`)
    : runtimeResource(`/widgets/${tag}.js`);

async function loadWidgetDependencies(scope: Scope) {
  // Before the modules import, because a widget's first render asks for these rules and
  // an async stage would put every `shadow` widget's look a fetch behind its own
  // nodes. The creating module imports its child's constructor; its declaration brings
  // the child's shared rules in before even the first child exists. The rules are read
  // once for the tab however many scopes ask.
  await Promise.all([
    loadDeclaredMarkdown(scope),
    ...(widgetImports(scope, registry).shadow ? [loadShadowRules()] : []),
  ]);
}

async function importWidgetModules(scope: Scope) {
  const required = widgetImports(scope, registry);
  await Promise.all(required.modules.map((tag) => import(widgetUrl(tag))));
}

// Source-only preparation must not consume authored body records. Live revisions
// import ahead of activation, then format their copied arrivals after typed capture.
export async function preloadWidgets(scope: Scope) {
  await loadWidgetDependencies(scope);
  await importWidgetModules(scope);
}

// Startup and thread-message presentation may consume their captured markup. Format
// before module imports can synchronously connect an already-present custom element.
export async function importWidgets(scope: Scope) {
  await loadWidgetDependencies(scope);
  formatDeclaredMarkdown(scope);
  await importWidgetModules(scope);
}

// The body drawn by Leaf's root from the document as served (records/leaf-root.js),
// once the modules its widgets need have loaded, and the page's own scripts run once
// over that drawing; then what the drawing owes the document: the watchers that paint
// what arrives, the dressing pass over the body and the reading that is of the document
// rather than of the markup, where the keyboard can reach. Authored state was already
// captured from source markup before anything drew it.
async function installDocument(captured: InitialSource) {
  const presentation = attachApplicationPresentation("document:installation");
  try {
    const { source } = captured;
    if (!source) throw new Error("The initial document has no authored root");
    await preloadWidgets(source);
    mountPage(source, captured.pairs);
    await runPageScripts();
    const scope = document.body;
    watchNativeContent();
    watchQuietWords();
    watchPanes();
    watchCodeBlocks();
    watchHeadingLinks();
    watchRootHeaders();
    const presenting = presentation.present();
    presenting.resolve(paintDeclaredWords(scope));
    await presenting.ready;
    await whenApplicationPresented();
    reachScrollers(scope);
  } finally {
    presentation.disconnect();
  }
}

type InitialSource = { source: Element | null; pairs: SourcePairs };

/** The authored document as the page first stood, read before anything draws it: the
 *  registry, and the typed initial state and descriptors its source captures, which
 *  each widget Leaf's root draws takes (records/leaf-root.js). */
export async function prepareDocument(captured: InitialSource) {
  // A revision asset, whose headers may be cached from an earlier release
  // (`admitResponse`). The initial state read answers for the server, and the
  // registry's own `$layer` for its layer.
  const response = await fetch(registryUrl());
  if (!response.ok)
    throw new Error(`leaf: registry failed to load (${response.status})`);
  adoptRegistry(await response.json());
  if (!sameLayer(registry.$layer.generation)) return false;
  const scope = captured.source;
  if (!scope) throw new Error("The initial document has no authored root");
  const descriptors = stageWidgetDescriptors(scope);
  const authored = stageAuthoredStates(scope);
  const prior = readApplication().document;
  applicationState.captureDocument({
    ...prior,
    registry: { ...registry },
    authored: new Map([...prior.authored, ...authored]),
    descriptors: new Map([...prior.descriptors, ...descriptors.descriptors]),
  });
  drawDescriptors(descriptors.descriptors);
  return true;
}

export async function upgradeWidgets({
  initialDocument,
  buildReactionBar,
}: {
  initialDocument: InitialSource;
  buildReactionBar: () => void;
}) {
  revealLayer();
  buildReactionBar();
  await installDocument(initialDocument);
  return true;
}
