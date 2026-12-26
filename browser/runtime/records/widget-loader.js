/* Compiled from widget-loader.ts by build/typescript.mjs; edit that file. */ /* Registry loading and dynamic widget imports. */
import { Component, Effect, HttpClient } from "/vendor/effect-ui.js";
import { loadShadowRules } from "../dom/shadow.js";

import {
  offlineInteractive,
  runtimeModule,
  runtimeResource,
} from "../state/context.js";
import { adoptRegistry, registry } from "../state/registry.js";
import { applicationState, readApplication } from "../state/semantic-state.js";
import { widgetImports } from "../state/widget-imports.js";
import { ServerClient } from "../transport/server-client.js";
import { stageAuthoredStates } from "./projection/authored.js";
import { drawDescriptors, stageWidgetDescriptors } from "./widget-descriptors.js";



const registryUrl = () => runtimeResource("/registry.json");
const widgetUrl = (tag        ) =>
  offlineInteractive
    ? runtimeModule(`/widgets/${tag}.js`)
    : runtimeResource(`/widgets/${tag}.js`);

// A widget's component, the `export default` of its module, which loads the first time
// a seat draws the tag. Its type names no requirements, as this module stands below the
// services `defineWidget` admits; the seat that draws it names those its own Layer
// provides (host/widget-seat.js, `SeatedWidget`).


// `import()` rejects without saying where a syntax error is. A script of the same address
// has the window's `error` event report its file, line and column.
const importWidget = (tag        ) =>
  import(widgetUrl(tag)).catch((reason         ) => {
    if (reason instanceof SyntaxError) {
      const script = document.createElement("script");
      script.type = "module";
      script.src = widgetUrl(tag);
      document.head.append(script);
      script.remove();
    }
    throw reason;
  });

const loadWidget = (tag        ) =>
  Component.lazy(tag, async ()                  => {
    // Have the sheet ready before the widget can mount, with the same failure
    // boundary as its own code.
    const shadow = registry[tag]?.shadow;
    const [mod] = await Promise.all([importWidget(tag), shadow && loadShadowRules()]);
    const widget = mod?.default                      ;
    if (!widget) {
      throw new Error(
        `leaf: widget module /widgets/${tag}.js must export defineWidget(...) as default`,
      );
    }
    return widget;
  });



const lazyWidgets = new Map                    ();

export const lazyWidgetFor = (tag        )             => {
  let lazy = lazyWidgets.get(tag);
  if (!lazy) lazyWidgets.set(tag, (lazy = loadWidget(tag)));
  return lazy;
};

/** Download the widget modules `scope` declares, settling once each has loaded or failed. */
export const warmWidgetModules = (scope       ) =>
  Promise.allSettled(
    [...widgetImports(scope, registry.$modules)].map((tag) =>
      lazyWidgetFor(tag).preload(),
    ),
  );







/** Load `/registry.json`, stage descriptors and initial authored states from the
 *  captured template source before mount.
 *  False where the registry names another layer identity, which ServerClient's
 *  source probe settles by reloading. */
export const prepareDocument = (captured               ) =>
  Effect.gen(function* () {
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
    adoptRegistry(
      (yield* client
        .get(registryUrl())
        .pipe(Effect.flatMap((response) => response.json)))                   ,
    );
    if (!(yield* ServerClient).sameLayer(registry.$layer.identity)) return false;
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
