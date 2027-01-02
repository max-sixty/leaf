/* Registry loading and dynamic widget imports. */
import { Component, Effect, HttpClientResponse, Schema } from "/vendor/effect-ui.js";
import { readAtom } from "../base/state-atom.js";
import { loadShadowRules } from "../dom/shadow.js";
import { describeFailure } from "../lib/exception.js";
import type { ExtractedScript } from "../readings/authored-tree.js";
import { widgetProps } from "../readings/widget-primitives.js";
import { DocumentConfig, runtimeAtoms, runtimeResource } from "../state/context.js";
import { adoptRegistry, registry } from "../state/registry.js";
import { applicationState, readApplication } from "../state/semantic-state.js";
import { widgetImports } from "../state/widget-imports.js";
import { registerWidgetMeta, type WidgetMeta } from "../state/widget-output.js";
import { ServerClient } from "../transport/server-client.js";
import { stageAuthoredStates } from "./projection/authored.js";
import { drawDescriptors, stageWidgetDescriptors } from "./widget-descriptors.js";

type Scope = Document | DocumentFragment | Element;

const widgetModulePath = (tag: string) => `/${registry.$modules[tag]}`;

const widgetUrl = (tag: string) => {
  const path = widgetModulePath(tag);
  return readAtom(runtimeAtoms.hostAvailable) ? runtimeResource(path) : `leaf:${path}`;
};

// A widget's component, the `export default` of its module, which loads the first time
// a seat draws the tag. Its type names no requirements, as this module stands below the
// services `WidgetComponent` admits; the seat that draws it names those its own Layer
// provides (host/widget-host.js, `LazyWidgetComponent`).
type Widget = Component.Mountable<any, any, any, never>;

// The metadata exports (`says`, `itemLabel`, `standIn`) in which a widget's module names
// things for Leaf. One that throws says nothing, so the mistake costs the name and not
// the comment box, thread or list that asked for it, and the agent is told once the
// drawing that asks is done.
const saying = (tag: string, mod: Readonly<Record<string, unknown>>): WidgetMeta => {
  const guarded: Record<string, unknown> =
    mod.select !== undefined ? { select: mod.select } : {};
  for (const name of ["says", "itemLabel", "standIn"] as const) {
    const says = mod[name] as ((...given: unknown[]) => unknown) | undefined;
    if (!says) continue;
    guarded[name] = (...given: unknown[]) => {
      try {
        return says(...given);
      } catch (error) {
        const failed = `leaf: <${tag}>'s ${name} failed: ${describeFailure(error)}`;
        queueMicrotask(() => reportError(new Error(failed, { cause: error })));
        return undefined;
      }
    };
  }
  return guarded;
};

/** Validate a loaded widget module for `tag`, register its optional named metadata
 *  exports (`says`, `itemLabel`, `standIn`, `select`), check that declared inputs do not
 *  collide with `widgetProps` and that Leaf fills every prop its default component names,
 *  and return the component. */
export function adoptWidgetModule(
  tag: string,
  mod: Readonly<Record<string, unknown>>,
): Widget {
  const widget = mod.default;
  if (!Component.isComponent(widget)) {
    throw new Error(
      `leaf: widget module ${widgetModulePath(tag)} must export an Effect UI component as default`,
    );
  }
  registerWidgetMeta(tag, saying(tag, mod));
  const declared = registry[tag];
  const reserved = Object.keys(widgetProps);
  const collision = Object.entries<{ property?: string }>(declared.inputs ?? {}).find(
    ([, { property }]) => property !== undefined && reserved.includes(property),
  );
  if (collision) {
    const [input, { property }] = collision;
    throw new Error(
      `leaf: <${tag}>'s input "${input}" uses reserved widgetProps key "${property}"; rename its property apart from ${reserved.join(", ")}`,
    );
  }
  const filled = [
    ...reserved,
    ...(declared.content === "data" ? ["value"] : []),
    ...Object.values<{ property: string }>(declared.inputs ?? {}).map(
      ({ property }) => property,
    ),
  ];
  const { props } = widget;
  const unfilled = Object.keys("fields" in props ? (props.fields as object) : {}).find(
    (name) => !filled.includes(name),
  );
  if (unfilled !== undefined)
    throw new Error(
      `leaf: nothing fills <${tag}>'s prop "${unfilled}"; h.props.attrs holds the attributes, by the names the tag declares, and bound data arrives under its input's property`,
    );
  return widget;
}

// `import()` rejects without saying where a syntax error is. A script of the same address
// has the window's `error` event report its file, line and column. The document keeps a
// module that failed to parse, so each later load of the address, such as a mount after a
// warm-up that already failed, rejects with the same error, which is located only once.
const locatedSyntaxErrors = new Set<string>();

const importWidget = (tag: string) => {
  const url = widgetUrl(tag);
  return import(url).catch((reason: unknown) => {
    // Firefox fails a download that a reload cuts short while this page is still on
    // screen, where the widget would say it had stopped working. So it stays loading once
    // the address holds the mark of Leaf's reload (transport/server-client.js,
    // `reloadDocument`).
    if (new URL(location.href).searchParams.has("_leaf-reload"))
      return new Promise<never>(() => {});
    if (reason instanceof SyntaxError && !locatedSyntaxErrors.has(url)) {
      locatedSyntaxErrors.add(url);
      const script = document.createElement("script");
      script.type = "module";
      script.src = url;
      document.head.append(script);
      script.remove();
    }
    throw reason;
  });
};

const loadWidget = (tag: string) =>
  Component.lazy(tag, async (): Promise<Widget> => {
    // Have the sheet ready before the widget can mount, with the same failure
    // boundary as its own code.
    const shadow = registry[tag]?.shadow;
    const [mod] = await Promise.all([importWidget(tag), shadow && loadShadowRules()]);
    return adoptWidgetModule(tag, mod);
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
            try: () => prefetched.then((text) => JSON.parse(text)),
            // A failed start reports the read's own failure, such as a fetch that
            // never reached the server or a body that isn't JSON.
            catch: (cause) => new RegistryUnread({ message: describeFailure(cause) }),
          })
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
