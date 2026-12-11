/* Compiled from data.ts by build/typescript.mjs; edit that file. */ /* Accepted external values, producer-atom widget outputs, and their typed readers.

   The browser orders data readings by when the server took them, independently of
   the log sequence. External `source="..."` bindings read the snapshot
   `notifyDataSubscribers()` delivers, not the accepted one in `applicationState`, and
   hold `data-lf-data-version` until subscribed `Seat` regions commit
   (`joinDataDelivery`). Cross-widget `reference="..."` bindings read directly
   from `Output(scopedId)` atoms (`state/widget-output.ts`), message-local first and
   page-level second, with `structuredClone` isolation and `suppliedSnapshot`
   provenance — zero DOM `MutationObserver`, zero synthetic `change` listeners, and
   zero `customElements.whenDefined` waits. */
import { AsyncResult, Atom, Effect, Equal } from "/vendor/effect-ui.js";
import { createStateAtom,               } from "../base/state-atom.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { settledAway } from "../readings/passages.js";
import { runtime } from "../state/context.js";
import {
  bindingAttributes,
  registry,

} from "../state/registry.js";
import { setRuntimeRootAttribute } from "../state/root-state.js";
import {
  applicationState,
  whenApplicationRegionsPresented,
} from "../state/semantic-state.js";
import {                  } from "../state/page-source.js";
import { readWidgetOutput } from "../state/widget-output.js";
import { LayerClient } from "../transport/layer-client.js";
import { getService } from "../base/document-context.js";













const NOTHING           = Object.freeze({ ok: true, snapshot: null });

// The regions that hold the data version until they have drawn a delivery, one entry
// for each registration, so one that retires as another of the same region joins
// leaves the other standing.
const joined = new Set                   ();
// Single writer-owned atom for the last delivered data snapshot; both `deliveredSource`
// and `deliveredDataRead` derive from it through `get`.
const deliveredData = createStateAtom                     (runtime.data);

export function acceptData(
  candidate                                                                    ,
  taken        ,
) {
  return applicationState.acceptData(candidate, taken);
}

export function joinDataDelivery(...regions          ) {
  joined.add(regions);
  return () => {
    joined.delete(regions);
  };
}

export async function notifyDataSubscribers() {
  const snapshot = runtime.data;
  const version = snapshot.version;
  deliveredData.set(snapshot);
  await whenApplicationRegionsPresented(
    [...joined].flat(),
    () => runtime.data.version === version,
  );
  if (version !== null && runtime.data.version === version)
    setRuntimeRootAttribute(document.body, PAGE_PAINT_ATTRIBUTE.dataVersion, version);
}

const declaredInput = (tag        , input        ) => {
  const declaration = registry[tag]?.inputs?.[input];
  if (!declaration)
    throw new Error(`<${tag}> input ${input} is not declared by this widget`);
  return declaration;
};

const snapshotForSource = (
  sources                               ,
  source        ,
  declaration                  ,
  input        ,
)                      => {
  const reading = Object.hasOwn(sources, source) ? sources[source] : null;
  return reading
    ? {
        ...reading,
        source,
        origin: {
          input,
          source,
          contract: declaration.contract,
          revision: reading.revision,
        },
      }
    : null;
};

// The reading of one page data source, advancing only as `notifyDataSubscribers()` writes
// `deliveredData`.
function deliveredSource(
  source        ,
  declaration                  ,
  input        ,
)                          {
  return Atom.make((get) => {
    const sources = get(deliveredData.atom).sources;
    return Object.hasOwn(sources, source) ? (sources[source] ?? null) : null;
  }).pipe(
    Atom.map((reading)           => ({
      ok: true,
      snapshot: reading
        ? snapshotForSource({ [source]: reading }, source, declaration, input)
        : null,
    })),
    Atom.withEquality((a          , b          ) => a.snapshot === b.snapshot),
  );
}

// The reading of a producer widget's published output of `contract`, read from
// `Output(scopedId)` atoms (message-first, page-second), skipping settled producers.
function producerOutput(
  scope             ,
  widget        ,
  contract        ,
)                          {
  let held           = NOTHING;
  let read         ;
  return Atom.make((get)               => {
    const published = readWidgetOutput(get, scope, widget);
    if (!published) return (held = NOTHING);
    if (published.host && settledAway(get, published.host)) return (held = NOTHING);
    try {
      const outputs = registry[published.tag]?.outputs ?? {};
      const name = Object.keys(outputs).find(
        (key) => outputs[key]?.contract === contract,
      );
      const value = name ? published.outputs[name] : null;
      if (value === null || value === undefined) return (held = NOTHING);
      if (value === read && held.snapshot) return held;
      let copy         ;
      try {
        copy = structuredClone(value);
      } catch (error) {
        throw new Error(
          `<${published.tag}#${widget}> holds a ${contract} value that cannot be copied: ` +
            (error         ).message,
          { cause: error },
        );
      }
      read = value;
      return (held = {
        ok: true,
        snapshot: { contract, value: copy, origin: { derived: [{ widget }] } },
      });
    } catch (error) {
      return { ok: false, error };
    }
  }).pipe(Atom.withEquality(Equal.equals));
}

// The snapshot each delivered object value came from, keyed by the cloned object.
const supplied = new WeakMap                      ();
/** The snapshot that supplied a delivered object `value`, or undefined. */
export const suppliedSnapshot = (value        ) => supplied.get(value);

/** Whether `attrs` binds a declared input to a page source or widget output. */
export const bindsInputAttrs = (
  attrs                                  ,
  declaration                  ,
)          =>
  bindingAttributes(declaration).some((attribute) => Boolean(attrs[attribute]));

const pageOffline = applicationState.select((root) => root.phase === "offline");
const deliveredDataRead = Atom.make(
  (get) => get(pageOffline.atom) || get(deliveredData.atom).version !== null,
);

/** Whether a widget with `tag` and `attrs` binds a page data source while the page has
 *  not yet read initial data. */
export function awaitsDataAttrs(
  tag        ,
  attrs                                  ,
  get          ,
)          {
  return (
    Object.values                  (registry[tag]?.inputs ?? {}).some(
      (declaration) => declaration.source && Boolean(attrs[declaration.source]),
    ) && !get(deliveredDataRead)
  );
}

/** The reading of one declared input on a `Seat` (from authored `attrs` and `scope`,
 *  without reading live DOM attributes), which fails while the input can't be read. */
export function seatInputReader(
  tag        ,
  scope             ,
  attrs                                  ,
  input        ,
)                                                                   {
  const declaration = declaredInput(tag, input);
  const source = declaration.source ? (attrs[declaration.source] ?? null) : null;
  const widget = declaration.reference ? (attrs[declaration.reference] ?? null) : null;
  if (source && widget) {
    const error = new Error(
      `<${tag}> input binds both an external source and widget output`,
    );
    return Atom.make(() => Effect.fail(error));
  }
  const bound = source
    ? deliveredSource(source, declaration, input)
    : widget && declaration.reference
      ? producerOutput(scope, widget, declaration.contract)
      : null;
  let reported                      = null;
  let copied                                                         = null;
  return Atom.make((get) => {
    const reading = bound ? get(bound) : NOTHING;
    if (!reading.ok) return Effect.fail(reading.error);
    const store = reading.snapshot;
    const incompatible = store && store.contract !== declaration.contract;
    if (incompatible && reported !== store) {
      reported = store;
      getService(LayerClient).reportPageError(
        `data source ${source ?? widget} carries contract ${store.contract}; ` +
          `<${tag}> input ${input} requires ${declaration.contract}`,
      );
    }
    if (incompatible || !store || !Object.hasOwn(store, "value"))
      return Effect.succeed(null);
    if (store !== copied?.store) {
      const snapshot = structuredClone(store);
      copied = { store, snapshot };
      const { value } = snapshot;
      if (value !== null && typeof value === "object") supplied.set(value, snapshot);
    }
    return Effect.succeed(copied.snapshot);
  });
}
