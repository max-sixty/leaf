/* Registry loading, dynamic widget pre-loading, and initial single-tree page mount +
   presentation. */
import type { Component } from "/vendor/effect-ui.js";
import { reachScrollers } from "../dom/reach.js";
import { watchRootHeaders } from "../dom/root-headers.js";
import { loadShadowRules } from "../dom/shadow.js";
import type { ExtractedScript } from "../readings/authored-tree.js";
import { dressCode } from "../readings/code-dressing.js";
import { afterDraw } from "../readings/effect-root.js";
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

type Scope = Document | DocumentFragment | Element;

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

const loadedWidgets = new Map<string, Component.Mountable.Any>();
const failedWidgets = new Map<string, unknown>();
const moduleLoads = new Map<string, Promise<Component.Mountable.Any>>();

/** The pre-loaded `Component` exported as `default` by `/widgets/<tag>.js`, if any. */
export const loadedWidgetComponent = (
  tag: string,
): Component.Mountable.Any | undefined => loadedWidgets.get(tag);

/** The load error recorded when importing `/widgets/<tag>.js` failed, if any. */
export const loadedWidgetFailure = (tag: string): unknown => failedWidgets.get(tag);

const importWidgetModule = (tag: string): Promise<Component.Mountable.Any> => {
  const existing = moduleLoads.get(tag);
  if (existing) return existing;
  failedWidgets.delete(tag);
  const load = import(widgetUrl(tag)).then(
    (mod: Record<string, unknown>) => {
      const Inner = mod?.default as Component.Mountable.Any | undefined;
      if (!Inner) {
        const error = new Error(
          `leaf: widget module /widgets/${tag}.js must export defineWidget(...) as default`,
        );
        moduleLoads.delete(tag);
        failedWidgets.set(tag, error);
        throw error;
      }
      loadedWidgets.set(tag, Inner);
      return Inner;
    },
    (error) => {
      moduleLoads.delete(tag);
      failedWidgets.set(tag, error);
      throw error;
    },
  );
  moduleLoads.set(tag, load);
  return load;
};

/** Begin downloading declared widget modules for `scope` without awaiting them.
 *  Callers still await `importWidgetModules(scope)` before mounting so rejections
 *  surface through the startup, revision, or reply boundary. */
function warmWidgetModules(scope: Scope) {
  for (const tag of widgetImports(scope, registry).modules)
    void importWidgetModule(tag).catch(() => {});
}

/** Pre-load every declared widget module `scope` uses before mounting its tree.
 *  Per-module import or export failures are recorded in `failedWidgets` so `Seat`
 *  isolates each broken widget inside its own failure box while the rest of the page
 *  stays live. */
export async function importWidgetModules(scope: Scope) {
  const required = widgetImports(scope, registry);
  await Promise.allSettled(required.modules.map((tag) => importWidgetModule(tag)));
}

export type InitialSource = {
  readonly source: HTMLElement;
  readonly fragment: DocumentFragment;
  readonly template: HTMLTemplateElement | null;
  readonly scripts: readonly ExtractedScript[];
};

/** Load `/registry.json`, stage descriptors and initial authored states from the
 *  captured template source, warm widget modules in parallel, and prepare Markdown/shadow
 *  dependencies before mount. */
export async function prepareDocument(captured: InitialSource) {
  const response = await fetch(registryUrl());
  if (!response.ok)
    throw new Error(`leaf: registry failed to load (${response.status})`);
  adoptRegistry(await response.json());
  if (!sameLayer(registry.$layer.generation)) return false;
  const scope = captured.source;
  if (!scope) throw new Error("The initial document has no authored root");
  warmWidgetModules(scope);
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

/** Pre-load declared widget modules, remove `<template id="lf-source">`, and mount the
 *  single `AuthoredTree` directly into `document.body`. */
export async function mountInitialDocument(captured: InitialSource) {
  await importWidgetModules(captured.fragment);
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
}: {
  initialDocument: InitialSource;
  buildReactionBar: () => void;
  afterScripts?: (() => void) | undefined;
}) {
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
    presenting.resolve(dressCode(scope));
    await presenting.ready;
    await whenApplicationPresented();
    reachScrollers(scope);
  } finally {
    presentation.disconnect();
  }
  return true;
}
