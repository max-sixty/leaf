/* Registry loading, dynamic widget imports, and initial widget/script upgrade. */
import { Component, Effect, HttpClient } from "/vendor/effect-ui.js";
import type { WidgetDeclaration } from "../../types/contract.js";
import { watchRootHeaders } from "../dom/root-headers.js";
import { loadShadowRules } from "../dom/shadow.js";
import type { ExtractedScript } from "../readings/authored-tree.js";
import { dressCode } from "../readings/code-dressing.js";
import {
  offlineInteractive,
  runtimeModule,
  runtimeResource,
} from "../state/context.js";
import { adoptRegistry, registry } from "../state/registry.js";
import {
  applicationState,
  readApplication,
  whenApplicationPresented,
} from "../state/semantic-state.js";
import { widgetImports } from "../state/widget-imports.js";
import { getService } from "../base/document-context.js";
import { LayerClient } from "../transport/layer-client.js";
import { watchCodeBlocks } from "./code-copy.js";
import { watchHeadingLinks } from "./heading-links.js";
import { watchMediaImages } from "./media.js";
import { runHeadScripts } from "./leaf-root.js";
import { watchNativeContent, watchQuietWords } from "./native-content.js";
import { stageAuthoredStates } from "./projection/authored.js";
import { drawDescriptors, stageWidgetDescriptors } from "./widget-descriptors.js";

type Scope = Document | DocumentFragment | Element;

const registryUrl = () => runtimeResource("/registry.json");
const widgetUrl = (tag: string) =>
  offlineInteractive
    ? runtimeModule(`/widgets/${tag}.js`)
    : runtimeResource(`/widgets/${tag}.js`);

// A widget's component, the `export default` of its module, which loads the first time
// a seat draws the tag. Its type names no requirements: `defineWidget` admits only Leaf's
// services, which each seat's Layer provides, the document's `AtomRegistry`, and an
// ancestor widget's shares.
type Widget = Component.Mountable.Members<any, any, never>;

const loadWidget = (tag: string) =>
  Component.lazy(tag, async (): Promise<Widget> => {
    // A creator can draw its declared child directly. Have the sheet ready before
    // either can mount, with the same failure boundary as the widget's own code.
    const entry: WidgetDeclaration = registry[tag];
    const shadow =
      entry?.shadow ||
      Object.values(entry?.verbs ?? {}).some(
        (verb) => verb.creates && registry[verb.creates.child]?.shadow,
      );
    const [mod] = await Promise.all([
      import(widgetUrl(tag)),
      shadow && loadShadowRules(),
    ]);
    const widget = mod?.default as Widget | undefined;
    if (!widget) {
      throw new Error(
        `leaf: widget module /widgets/${tag}.js must export defineWidget(...) as default`,
      );
    }
    return widget;
  });

type LazyWidget = ReturnType<typeof loadWidget>;

const lazyWidgets = new Map<string, LazyWidget>();

export const lazyWidgetFor = (tag: string): LazyWidget => {
  let lazy = lazyWidgets.get(tag);
  if (!lazy) lazyWidgets.set(tag, (lazy = loadWidget(tag)));
  return lazy;
};

/** Begin downloading declared widget modules for `scope` without awaiting them. */
export function warmWidgetModules(scope: Scope) {
  for (const tag of widgetImports(scope, registry.$modules))
    void lazyWidgetFor(tag).preload();
}

export type InitialSource = {
  readonly source: HTMLElement;
  readonly fragment: DocumentFragment;
  readonly scripts: readonly ExtractedScript[];
};

/** Load `/registry.json`, stage descriptors and initial authored states from the
 *  captured template source before mount.
 *  False where the registry names another layer generation, which LayerClient's
 *  source probe settles by reloading. */
export const prepareDocument = (captured: InitialSource) =>
  Effect.gen(function* () {
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
    adoptRegistry(
      (yield* client
        .get(registryUrl())
        .pipe(Effect.flatMap((response) => response.json))) as typeof registry,
    );
    if (!(yield* LayerClient).sameLayer(registry.$layer.generation)) return false;
    const scope = captured.source;
    if (!scope) throw new Error("The initial document has no authored root");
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
  });

/** Wait for rendered `Seat`s to commit or fail, run authored `<script>`s sequentially in
 *  `<head>`, attach native watchers, and dress any script-inserted code blocks. */
export async function upgradeWidgets({
  initialDocument,
  buildReactionBar,
  afterScripts,
}: {
  initialDocument: InitialSource;
  buildReactionBar: () => void;
  afterScripts?: (() => void) | undefined;
}) {
  getService(LayerClient).revealLayer();
  buildReactionBar();
  await whenApplicationPresented();
  if (initialDocument.scripts.length) {
    await runHeadScripts(initialDocument.scripts);
    afterScripts?.();
  }
  const scope = document.body;
  watchNativeContent();
  watchQuietWords();
  watchCodeBlocks();
  watchHeadingLinks();
  watchMediaImages();
  watchRootHeaders();
  // Authored `<pre>`, `<code class="language-math">`, and opaque custom elements are
  // dressed by the Mounts that draw them, which hold the presentation awaited above
  // (readings/code-dressing.js, `FinishDrawing`); only authored `<script>`s can insert
  // undressed blocks outside `LeafDocument`.
  if (initialDocument.scripts.length) await dressCode(scope);
  await whenApplicationPresented();
  return true;
}
