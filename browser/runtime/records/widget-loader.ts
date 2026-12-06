/* Registry loading, pre-upgrade passage fences, dynamic widget imports, and initial
   single-tree page mount + presentation. */
import { elementsIn } from "../base/elements-in.js";
import { reachScrollers } from "../dom/reach.js";
import { watchRootHeaders } from "../dom/root-headers.js";
import { loadShadowRules } from "../dom/shadow.js";
import type { ExtractedScript } from "../readings/authored-tree.js";
import { dressCode } from "../readings/code-dressing.js";
import { afterDraw } from "../readings/effect-root.js";
import { fencePassageParts } from "../readings/passages.js";
import {
  offlineInteractive,
  runtimeModule,
  runtimeResource,
} from "../state/context.js";
import { adoptRegistry, registry, tagsDeclaring, upgrades } from "../state/registry.js";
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
import { buildPageSource, mountPage, runHeadScripts } from "./leaf-root.js";
import { watchNativeContent, watchQuietWords } from "./native-content.js";
import { formatDeclaredMarkdown, loadDeclaredMarkdown } from "./page-markdown.js";
import { stageAuthoredStates } from "./projection/authored.js";
import { drawDescriptors, stageWidgetDescriptors } from "./widget-descriptors.js";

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

const registryUrl = () => runtimeResource("/registry.json");
const widgetUrl = (tag: string) =>
  offlineInteractive
    ? runtimeModule(`/widgets/${tag}.js`)
    : runtimeResource(`/widgets/${tag}.js`);

export async function loadWidgetDependencies(scope: Scope) {
  await Promise.all([
    loadDeclaredMarkdown(scope),
    ...(widgetImports(scope, registry).shadow ? [loadShadowRules()] : []),
  ]);
}

export const importWidgetModule = (tag: string): Promise<Record<string, unknown>> =>
  import(widgetUrl(tag));

function warmWidgetModules(scope: Scope) {
  const required = widgetImports(scope, registry);
  for (const tag of required.modules) void importWidgetModule(tag).catch(() => {});
}

async function importWidgetModules(scope: Scope) {
  const required = widgetImports(scope, registry);
  await Promise.all(required.modules.map((tag) => importWidgetModule(tag)));
}

/** Preload dependencies and widget modules for an incoming live revision. */
export async function preloadWidgets(scope: Scope) {
  await loadWidgetDependencies(scope);
  await importWidgetModules(scope);
}

/** Prepare dependencies and widget modules for a thread message fragment. */
export async function importWidgets(scope: Scope) {
  await loadWidgetDependencies(scope);
  formatDeclaredMarkdown(scope);
  await importWidgetModules(scope);
}

export type InitialSource = {
  readonly source: HTMLElement;
  readonly fragment: DocumentFragment;
  readonly template: HTMLTemplateElement | null;
  readonly scripts: readonly ExtractedScript[];
};

/** Load `/registry.json`, stage descriptors and initial authored states from the
 *  captured template source, and prepare Markdown/shadow dependencies before mount. */
export async function prepareDocument(captured: InitialSource) {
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
    descriptors: new Map([...prior.descriptors, ...descriptors.descriptors]),
  });
  drawDescriptors(descriptors.descriptors);
  return true;
}

/** Remove `<template id="lf-source">`, start widget module downloads in parallel, and
 *  mount the single `AuthoredTree` directly into `document.body`. */
export async function mountInitialDocument(captured: InitialSource) {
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
  waitForSeats,
}: {
  initialDocument: InitialSource;
  buildReactionBar: () => void;
  waitForSeats: () => Promise<void>;
}) {
  revealLayer();
  buildReactionBar();
  const presentation = attachApplicationPresentation("document:installation");
  try {
    await waitForSeats();
    await runHeadScripts(initialDocument.scripts);
    const scope = document.body;
    watchNativeContent();
    watchQuietWords();
    watchCodeBlocks();
    watchHeadingLinks();
    watchRootHeaders();
    const presenting = presentation.present();
    presenting.resolve(dressCode(scope));
    await presenting.ready;
    await whenApplicationPresented();
    reachScrollers(scope);
  } finally {
    presentation.disconnect();
  }
  return true;
}
