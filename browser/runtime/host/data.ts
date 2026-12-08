/* Accepted external values, producer-atom widget outputs, and their typed readers.

   The browser orders data readings by when the server took them, independently of
   the log sequence. External `source="..."` bindings read accepted snapshots from
   `applicationState` and hold `data-lf-data-version` until subscribed `Seat` regions
   commit (`joinDataDelivery`). Cross-widget `reference="..."` bindings read directly
   from `Output(scopedId)` atoms (`state/widget-output.ts`), message-local first and
   page-level second, with `structuredClone` isolation and `suppliedSnapshot`
   provenance — zero DOM `MutationObserver`, zero synthetic `change` listeners, and
   zero `customElements.whenDefined` waits. */
import { Atom } from "/vendor/effect-ui.js";
import { createStateAtom, type AtomRead } from "../base/state-atom.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { share } from "../base/snapshot.js";
import { settledAway } from "../readings/passages.js";
import { runtime } from "../state/context.js";
import {
  bindingAttributes,
  registry,
  type InputDeclaration,
} from "../state/registry.js";
import { setRuntimeRootAttribute } from "../state/root-state.js";
import {
  applicationState,
  attachApplicationPresentation,
  whenApplicationRegionsPresented,
} from "../state/semantic-state.js";
import { readWidgetOutput, type OutputScope } from "../state/widget-output.js";
import { reportPageError } from "../transport/layer-client.js";
import type { DataOrigin } from "../records/projection/data.js";
import type { SourceReading } from "../../types/domain.js";

type OutputReading = { contract: string; value: unknown };
export type DataSnapshot =
  | (SourceReading & { source: string; origin: DataOrigin })
  | (OutputReading & { source?: never; revision?: never; origin: DataOrigin });

export type InputReading =
  | { readonly ok: true; readonly snapshot: DataSnapshot | null }
  | { readonly ok: false; readonly error: unknown };

type Supplied = Extract<InputReading, { ok: true }>;
const NOTHING: Supplied = Object.freeze({ ok: true, snapshot: null });

// The regions that hold the data version until they have drawn a delivery.
const joined = new Set<string>();
// Single writer-owned atom for the last delivered data snapshot; both `deliveredSource`
// and `deliveredDataRead` derive from it through `get`.
const deliveredData = createStateAtom<typeof runtime.data>(runtime.data);
// Single presentation hold spanning `acceptData()` -> `notifyDataSubscribers()` so
// `applicationPresented()` stays false while an accepted snapshot awaits delivery.
let deliveryRegion: ReturnType<typeof attachApplicationPresentation> | null = null;
let deliveryTicket: ReturnType<
  ReturnType<typeof attachApplicationPresentation>["present"]
> | null = null;

export function acceptData(
  candidate: { version: string | null; sources: Record<string, SourceReading> },
  taken: number,
) {
  const accepted = applicationState.acceptData(candidate, taken);
  if (accepted && joined.size > 0) {
    deliveryRegion ??= attachApplicationPresentation("data:delivery");
    deliveryTicket ??= deliveryRegion.present();
  }
  return accepted;
}

export function joinDataDelivery(...regions: string[]) {
  for (const region of regions) joined.add(region);
  return () => {
    for (const region of regions) joined.delete(region);
  };
}

export async function notifyDataSubscribers() {
  const snapshot = runtime.data;
  const version = snapshot.version;
  deliveredData.set(snapshot);
  const ticket = deliveryTicket;
  deliveryTicket = null;
  ticket?.resolve(undefined);
  await whenApplicationRegionsPresented(
    [...joined],
    () => runtime.data.version === version,
  );
  if (version !== null && runtime.data.version === version)
    setRuntimeRootAttribute(document.body, PAGE_PAINT_ATTRIBUTE.dataVersion, version);
}

const declaredInput = (tag: string, input: string) => {
  const declaration = registry[tag]?.inputs?.[input];
  if (!declaration)
    throw new Error(`<${tag}> input ${input} is not declared by this widget`);
  return declaration;
};

const snapshotForSource = (
  sources: Record<string, SourceReading>,
  source: string,
  declaration: InputDeclaration,
  input: string,
): DataSnapshot | null => {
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
  source: string,
  declaration: InputDeclaration,
  input: string,
): Atom.Atom<InputReading> {
  return Atom.make((get) => {
    const sources = get(deliveredData.atom).sources;
    return Object.hasOwn(sources, source) ? (sources[source] ?? null) : null;
  }).pipe(
    Atom.map((reading): Supplied => ({
      ok: true,
      snapshot: reading
        ? snapshotForSource({ [source]: reading }, source, declaration, input)
        : null,
    })),
    Atom.withEquality((a: Supplied, b: Supplied) => a.snapshot === b.snapshot),
  );
}

// The reading of a producer widget's published output of `contract`, read from
// `Output(scopedId)` atoms (message-first, page-second), skipping settled producers.
function producerOutput(
  scope: OutputScope,
  widget: string,
  contract: string,
): Atom.Atom<InputReading> {
  let held: Supplied = NOTHING;
  let read: unknown;
  return Atom.make((get): InputReading => {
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
      let copy: unknown;
      try {
        copy = structuredClone(value);
      } catch (error) {
        throw new Error(
          `<${published.tag}#${widget}> holds a ${contract} value that cannot be copied: ` +
            (error as Error).message,
          { cause: error },
        );
      }
      read = value;
      const snapshot = share(held.snapshot, {
        contract,
        value: copy,
        origin: { derived: [{ widget }] },
      });
      if (snapshot !== held.snapshot) held = { ok: true, snapshot };
      return held;
    } catch (error) {
      return { ok: false, error };
    }
  });
}

// The snapshot each delivered object value came from, keyed by the cloned object.
const supplied = new WeakMap<object, DataSnapshot>();
/** The snapshot that supplied a delivered object `value`, or undefined. */
export const suppliedSnapshot = (value: object) => supplied.get(value);

/** Whether `attrs` binds a declared input to a page source or widget output. */
export const bindsInputAttrs = (
  attrs: Readonly<Record<string, string>>,
  declaration: InputDeclaration,
): boolean =>
  bindingAttributes(declaration).some((attribute) => Boolean(attrs[attribute]));

const pageOffline = applicationState.select((root) => root.phase === "offline");
const deliveredDataRead = Atom.make(
  (get) => get(pageOffline.atom) || get(deliveredData.atom).version !== null,
);

/** Whether a widget with `tag` and `attrs` binds a page data source while the page has
 *  not yet read initial data. */
export function awaitsDataAttrs(
  tag: string,
  attrs: Readonly<Record<string, string>>,
  get: AtomRead,
): boolean {
  return (
    Object.values<InputDeclaration>(registry[tag]?.inputs ?? {}).some(
      (declaration) => declaration.source && Boolean(attrs[declaration.source]),
    ) && !get(deliveredDataRead)
  );
}

/** Build a reactive reader for one declared input on a `Seat` (from authored `attrs` and
 *  `scope`, without reading live DOM attributes). */
export function seatInputReader(
  tag: string,
  scope: OutputScope,
  attrs: Readonly<Record<string, string>>,
  input: string,
): (get: AtomRead) => InputReading {
  const declaration = declaredInput(tag, input);
  const source = declaration.source ? (attrs[declaration.source] ?? null) : null;
  const widget = declaration.reference ? (attrs[declaration.reference] ?? null) : null;
  if (source && widget) {
    const error = new Error(
      `<${tag}> input binds both an external source and widget output`,
    );
    return () => ({ ok: false, error });
  }
  const bound = source
    ? deliveredSource(source, declaration, input)
    : widget && declaration.reference
      ? producerOutput(scope, widget, declaration.contract)
      : null;
  let reported: DataSnapshot | null = null;
  let copied: { store: DataSnapshot; reading: Supplied } | null = null;
  return (get) => {
    const reading = bound ? get(bound) : NOTHING;
    if (!reading.ok) return reading;
    const store = reading.snapshot;
    const incompatible = store && store.contract !== declaration.contract;
    if (incompatible && reported !== store) {
      reported = store;
      reportPageError(
        `data source ${source ?? widget} carries contract ${store.contract}; ` +
          `<${tag}> input ${input} requires ${declaration.contract}`,
      );
    }
    if (incompatible || !store || !Object.hasOwn(store, "value")) return NOTHING;
    if (store !== copied?.store) {
      const snapshot = structuredClone(store);
      copied = { store, reading: { ok: true, snapshot } };
      const { value } = snapshot;
      if (value !== null && typeof value === "object") supplied.set(value, snapshot);
    }
    return copied.reading;
  };
}
