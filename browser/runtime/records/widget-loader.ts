/* Registry loading and dynamic widget imports. */
import { Component, Effect, HttpClientResponse, Schema } from "/vendor/effect-ui.js";
import { readAtom } from "../base/state-atom.js";
import { loadShadowRules } from "../dom/shadow.js";
import type { ExtractedScript } from "../readings/authored-tree.js";
import { DocumentConfig, runtimeAtoms, runtimeResource } from "../state/context.js";
import { adoptRegistry, registry } from "../state/registry.js";
import { applicationState, readApplication } from "../state/semantic-state.js";
import { widgetImports } from "../state/widget-imports.js";
import { ServerClient } from "../transport/server-client.js";
import { stageAuthoredStates } from "./projection/authored.js";
import { drawDescriptors, stageWidgetDescriptors } from "./widget-descriptors.js";

type Scope = Document | DocumentFragment | Element;

const widgetUrl = (tag: string) =>
  readAtom(runtimeAtoms.hostAvailable)
    ? runtimeResource(`/widgets/${tag}.js`)
    : `leaf:/widgets/${tag}.js`;

// A widget's component, the `export default` of its module, which loads the first time
// a seat draws the tag. Its type names no requirements, as this module stands below the
// services `defineWidget` admits; the seat that draws it names those its own Layer
// provides (host/widget-host.js, `LazyWidgetComponent`).
type Widget = Component.Mountable.Members<any, any, never>;

// `import()` rejects without saying where a syntax error is. A script of the same address
// has the window's `error` event report its file, line and column.
const importWidget = (tag: string) =>
  import(widgetUrl(tag)).catch((reason: unknown) => {
    if (reason instanceof SyntaxError) {
      const script = document.createElement("script");
      script.type = "module";
      script.src = widgetUrl(tag);
      document.head.append(script);
      script.remove();
    }
    throw reason;
  });

const loadWidget = (tag: string) =>
  Component.lazy(tag, async (): Promise<Widget> => {
    // Have the sheet ready before the widget can mount, with the same failure
    // boundary as its own code.
    const shadow = registry[tag]?.shadow;
    const [mod] = await Promise.all([importWidget(tag), shadow && loadShadowRules()]);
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

/** Download the widget modules `scope` declares, settling once each has loaded or failed. */
export const warmWidgetModules = (scope: Scope) =>
  Promise.all(
    widgetImports(scope, registry.$modules).map((tag) => lazyWidgetFor(tag).preload()),
  );

export type InitialSource = {
  readonly source: HTMLElement;
  readonly fragment: DocumentFragment;
  readonly scripts: readonly ExtractedScript[];
};

class RegistryUnread extends Schema.TaggedError<
  RegistryUnread,
  { readonly brand: unique symbol }
>()("RegistryUnread", {
  message: Schema.String,
}) {}

/** Load `/registry.json`, stage descriptors and initial authored states from the
 *  captured template source before mount.
 *  False where the registry names another layer identity, which ServerClient's
 *  source probe settles by reloading. */
export const prepareDocument = (captured: InitialSource) =>
  Effect.gen(function* () {
    const config = yield* DocumentConfig;
    const serverClient = yield* ServerClient;
    const prefetched = window.lfPreloadReads?.find(
      ([kind]) => kind === "registry",
    )?.[1];
    adoptRegistry(
      (yield* prefetched
        ? Effect.tryPromise({
            try: () => prefetched,
            // A failed start reports the read's own failure, such as a fetch that
            // never reached the server.
            catch: (cause) =>
              new RegistryUnread({
                message: cause instanceof Error ? cause.message : String(cause),
              }),
          }).pipe(Effect.flatMap((text) => Effect.try(() => JSON.parse(text))))
        : Effect.scoped(
            serverClient.http.get(config.runtimeResource("/registry.json")).pipe(
              Effect.flatMap(HttpClientResponse.filterStatusOk),
              Effect.flatMap((response) => response.json),
            ),
          )) as typeof registry,
    );
    if (!serverClient.sameLayer(registry.$layer.identity)) return false;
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
