/* Compiled from widget-loader.ts by build/typescript.mjs; edit that file. */ /* Registry loading, dynamic widget imports, and initial single-tree page mount +
   presentation. */
import { Component } from "/vendor/effect-ui.js";
import { reachScrollers } from "../dom/reach.js";
import { watchRootHeaders } from "../dom/root-headers.js";
import { loadShadowRules } from "../dom/shadow.js";

import { dressCode, whenCodeBlocksDressed } from "../readings/code-dressing.js";
import { afterDraw } from "../readings/effect-root.js";
import {
  wrapSeatedBox,

} from "../readings/widget-primitives.js";
import {
  offlineInteractive,
  runtimeModule,
  runtimeResource,
} from "../state/context.js";
import { adoptRegistry, registry } from "../state/registry.js";
import {
  applicationState,
  attachApplicationPresentation,
  readApplication,
  whenApplicationPresented,
} from "../state/semantic-state.js";
import { widgetImports } from "../state/widget-imports.js";
import { revealLayer, sameLayer } from "../transport/layer-client.js";
import { watchCodeBlocks } from "./code-copy.js";
import { watchHeadingLinks } from "./heading-links.js";
import { watchMediaImages } from "./media.js";
import { buildPageSource, mountPage, runHeadScripts } from "./leaf-root.js";
import { watchNativeContent, watchQuietWords } from "./native-content.js";
import { loadDeclaredMarkdown } from "./page-markdown.js";
import { stageAuthoredStates } from "./projection/authored.js";
import { drawDescriptors, stageWidgetDescriptors } from "./widget-descriptors.js";



const registryUrl = () => runtimeResource("/registry.json");
const widgetUrl = (tag        ) =>
  offlineInteractive
    ? runtimeModule(`/widgets/${tag}.js`)
    : runtimeResource(`/widgets/${tag}.js`);

export async function loadWidgetDependencies(scope       ) {
  await Promise.all([
    loadDeclaredMarkdown(scope),
    ...(widgetImports(scope, registry).shadow ? [loadShadowRules()] : []),
  ]);
}









// Cache one `Component.lazy` descriptor per widget tag. The fulfilled ES module's
// `export default` is the sole component authority.
const lazyWidgets = new Map                       ();

export const lazyWidgetFor = (tag        )                => {
  let lazy = lazyWidgets.get(tag);
  if (!lazy) {
    lazy = Component.lazy(tag, async ()                              => {
      const mod = await import(widgetUrl(tag));
      const Inner = mod?.default                                       ;
      if (!Inner) {
        throw new Error(
          `leaf: widget module /widgets/${tag}.js must export defineWidget(...) as default`,
        );
      }
      return wrapSeatedBox(tag, Inner);
    });
    lazyWidgets.set(tag, lazy);
  }
  return lazy;
};

/** Begin downloading declared widget modules for `scope` without awaiting them. */
export function warmWidgetModules(scope       ) {
  for (const tag of widgetImports(scope, registry).modules)
    void lazyWidgetFor(tag)
      .preload()
      .catch(() => {});
}








/** Load `/registry.json`, stage descriptors and initial authored states from the
 *  captured template source, and prepare Markdown/shadow dependencies before mount. */
export async function prepareDocument(captured               ) {
  const response = await fetch(registryUrl());
  if (!response.ok)
    throw new Error(`leaf: registry failed to load (${response.status})`);
  adoptRegistry(await response.json());
  if (!sameLayer(registry.$layer.generation)) return false;
  const scope = captured.source;
  if (!scope) throw new Error("The initial document has no authored root");
  await loadWidgetDependencies(scope);
  const descriptors = stageWidgetDescriptors(scope);
  const authored = stageAuthoredStates(scope);
  const prior = readApplication().document;
  applicationState.captureDocument({
    ...prior,
    registry: { ...registry },
    authored: new Map([...prior.authored, ...authored]),
    descriptors: new Map([...prior.descriptors, ...descriptors]),
  });
  drawDescriptors(descriptors);
  return true;
}

/** Remove `<template id="lf-source">`, warm declared widget modules in parallel, and
 *  mount the single `AuthoredTree` directly into `document.body`. */
export async function mountInitialDocument(captured               ) {
  warmWidgetModules(captured.fragment);
  captured.template?.remove();
  mountPage(buildPageSource(captured.fragment));
  await afterDraw(() => {});
}

/** Wait for rendered `Seat`s to commit or fail, run authored `<script>`s sequentially in
 *  `<head>`, attach native watchers, dress code blocks, and open scrollers. */
export async function upgradeWidgets({
  initialDocument,
  buildReactionBar,
  afterScripts,
}



 ) {
  revealLayer();
  buildReactionBar();
  await whenApplicationPresented();
  if (initialDocument.scripts.length) {
    await runHeadScripts(initialDocument.scripts);
    afterScripts?.();
  }
  const presentation = attachApplicationPresentation("document:installation");
  try {
    const scope = document.body;
    watchNativeContent();
    watchQuietWords();
    watchCodeBlocks();
    watchHeadingLinks();
    watchMediaImages();
    watchRootHeaders();
    const presenting = presentation.present();
    // Authored `<pre>`, `<code class="language-math">`, and Markdown blocks dress once via
    // `CodeBlock` mounts; only authored `<script>`s can insert undressed blocks outside the tree.
    presenting.resolve(
      initialDocument.scripts.length
        ? Promise.all([whenCodeBlocksDressed(), dressCode(scope)]).then(() => {})
        : whenCodeBlocksDressed(),
    );
    await presenting.ready;
    await whenApplicationPresented();
    reachScrollers(scope);
  } finally {
    presentation.disconnect();
  }
  return true;
}
