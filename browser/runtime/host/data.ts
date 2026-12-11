/* Accepted external values, producer-atom widget outputs, and their typed readers.

   The browser orders data readings by when the server took them, independently of
   the log sequence. Readings of page sources read the data `notifyDataSubscribers()`
   delivers, not the accepted data in `applicationState`, and hold
   `data-lf-data-version` until subscribed `Seat` regions commit (`joinDataDelivery`).

   `DataReading` is the one reading of a place in a source's value, an atom per key
   that every reader of the key shares: a widget lists it in `reads`, and a `Seat`
   passes a `source=` input the reading of the whole value. Cross-widget `reference=`
   inputs read the producer's `Output(scopedId)` atoms (`state/widget-output.ts`),
   message-local first and page-level second, through one copy of each published value
   that every consumer of it shares. Readers share each value, so it is frozen rather
   than copied for each. */
import { AsyncResult, Atom, Effect, Equal, Schema, UiAtom } from "/vendor/effect-ui.js";
import { createStateAtom, type AtomRead } from "../base/state-atom.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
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
  whenApplicationRegionsPresented,
} from "../state/semantic-state.js";
import { type OutputScope } from "../state/page-source.js";
import { readWidgetOutput } from "../state/widget-output.js";
import type { SourceReading } from "../../types/domain.js";

// The regions that hold the data version until they have drawn a delivery.
const joined = new Set<string>();
// Single writer-owned atom for the last delivered data; every reading and
// `deliveredDataRead` derive from it through `get`.
const deliveredData = createStateAtom<typeof runtime.data>(runtime.data);

export function acceptData(
  candidate: { version: string | null; sources: Record<string, SourceReading> },
  taken: number,
) {
  return applicationState.acceptData(candidate, taken);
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
  await whenApplicationRegionsPresented(
    [...joined],
    () => runtime.data.version === version,
  );
  if (version !== null && runtime.data.version === version)
    setRuntimeRootAttribute(document.body, PAGE_PAINT_ATTRIBUTE.dataVersion, version);
}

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

/** Why a reading has no value: its source fails, holds another contract, or a widget
 *  binds an input two ways. */
class ReadingFailed extends Schema.TaggedError<
  ReadingFailed,
  { readonly brand: unique symbol }
>()("ReadingFailed", { message: Schema.String }) {}

const failed = (message: string) => Effect.fail(new ReadingFailed({ message }));

// ---------- Per-key readings ----------

/** The place a reading names in its source's value: the field names and indices from
 *  the value's root, as a datum's `data-lf-origin-path` names them. `[]` names the
 *  whole value. */
export type DataPath = readonly (string | number)[];

/** The one reading a reader names: a page data source, the contract it reads the
 *  source under, and the place in the source's value. */
export type DataReadingKey = {
  readonly source: string;
  readonly contract: string;
  readonly path: DataPath;
};

/** Where a reading's value came from, which a datum drawn from it names: the source,
 *  the revision of the source's value, the contract and the place in that value. */
export type ReadingSnapshot = DataReadingKey & { readonly revision: string };

/** The value at a reading's place, `null` where the source or the place holds none, and
 *  the snapshot it came from. */
export type Reading = {
  readonly value: unknown;
  readonly snapshot: ReadingSnapshot | null;
};

const NO_READING: Reading = Object.freeze({ value: null, snapshot: null });

// Every reader of a place shares its value, so the value is frozen, not copied for each.
const frozen = new WeakSet<object>();
const freeze = (value: unknown) => {
  if (value === null || typeof value !== "object" || frozen.has(value)) return;
  frozen.add(Object.freeze(value));
  for (const member of Object.values(value)) freeze(member);
};

const valueAt = (value: unknown, path: DataPath) => {
  let at = value;
  for (const step of path) {
    if (at === null || typeof at !== "object" || !Object.hasOwn(at, step)) return null;
    at = (at as Record<string | number, unknown>)[step];
  }
  return at ?? null;
};

type ReadingResult = AsyncResult.AsyncResult<Reading, ReadingFailed>;

// A source's revision names its value, so readings of one revision hold equal values.
const sameReading = (a: ReadingResult, b: ReadingResult) =>
  AsyncResult.isSuccess(a) && AsyncResult.isSuccess(b)
    ? a.waiting === b.waiting &&
      (a.value.snapshot?.revision === b.value.snapshot?.revision ||
        Equal.equals(a.value.value, b.value.value))
    : Equal.equals(a, b);

// Each member derives in one step from the delivered data, so a delivery reaches each
// key once. A member whose value a delivery leaves as it was keeps its reading, the
// snapshot it came from included, so its readers draw nothing again. It waits until the
// page has read its data, and a source that fails, by its own error or by holding
// another contract, keeps the member's last reading as the failure's previous success.
const readingAtom = Atom.family(({ source, contract, path }: DataReadingKey) =>
  Atom.make((get): Effect.Effect<Reading, ReadingFailed> => {
    const data = get(deliveredData.atom);
    if (data.version === null && !get(pageOffline.atom)) return Effect.never;
    const reading = Object.hasOwn(data.sources, source) ? data.sources[source] : null;
    if (!reading) return Effect.succeed(NO_READING);
    if (reading.contract !== contract)
      return failed(
        `data source ${source} carries contract ${reading.contract}, not ${contract}`,
      );
    if (!Object.hasOwn(reading, "value"))
      return reading.error === undefined
        ? Effect.succeed(NO_READING)
        : failed(`data source ${source}: ${reading.error}`);
    const value = valueAt(reading.value, path);
    freeze(value);
    return Effect.succeed({
      value,
      snapshot: { source, contract, path, revision: reading.revision },
    });
  }).pipe(Atom.withEquality(sameReading)),
);

/** The reading of one place in a page data source (`DataReadingKey`), as an
 *  `AsyncResult` of its `Reading`: `Initial` until the page has read its data, and a
 *  `Failure` whose previous success is the last reading where the source fails. A
 *  component lists it in `reads` with a `select` that names the key from its props. */
export const DataReading = UiAtom.family(readingAtom, { name: "leaf/DataReading" });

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

// ---------- A seat's inputs ----------

/** Where a seat's input value came from: a source's reading, or the widgets whose
 *  output it is. */
export type InputSnapshot =
  | ReadingSnapshot
  | { readonly derived: readonly { readonly widget: string }[] };

/** What a seat's input reads: the value, `null` where there is none, and where it came
 *  from. */
export type InputReading = {
  readonly value: unknown;
  readonly snapshot: InputSnapshot | null;
};

type OutputKey = {
  readonly scope: OutputScope;
  readonly widget: string;
  readonly contract: string;
};

// The output of `contract` a producer widget publishes, read from `Output(scopedId)`
// atoms (message-first, page-second), skipping settled producers. Every consumer of the
// output shares one copy of each value the producer publishes, which keeps the
// producer's own value out of the consumers' hands.
const outputAtom = Atom.family(({ scope, widget, contract }: OutputKey) => {
  let read: unknown;
  let copied: InputReading = NO_READING;
  return Atom.make((get): Effect.Effect<InputReading, ReadingFailed> => {
    const published = readWidgetOutput(get, scope, widget);
    if (!published || (published.host && settledAway(get, published.host)))
      return Effect.succeed(NO_READING);
    const outputs = registry[published.tag]?.outputs ?? {};
    const name = Object.keys(outputs).find(
      (key) => outputs[key]?.contract === contract,
    );
    const value = name ? published.outputs[name] : null;
    if (value === null || value === undefined) return Effect.succeed(NO_READING);
    if (value !== read) {
      let copy: unknown;
      try {
        copy = structuredClone(value);
      } catch (error) {
        return failed(
          `<${published.tag}#${widget}> holds a ${contract} value that cannot be copied: ` +
            (error as Error).message,
        );
      }
      freeze(copy);
      read = value;
      copied = { value: copy, snapshot: { derived: [{ widget }] } };
    }
    return Effect.succeed(copied);
  }).pipe(Atom.withEquality(Equal.equals));
});

const NO_INPUT = Atom.make(Effect.succeed<InputReading>(NO_READING));

/** The reading one declared input of a `Seat` reads, from authored `attrs` and `scope`
 *  rather than live DOM attributes: a `source=` input reads its source's `DataReading`
 *  of the whole value, which every input bound to the source shares. */
export function seatInput(
  tag: string,
  scope: OutputScope,
  attrs: Readonly<Record<string, string>>,
  input: string,
): Atom.Atom<AsyncResult.AsyncResult<InputReading, ReadingFailed>> {
  const declaration = registry[tag]?.inputs?.[input];
  if (!declaration)
    throw new Error(`<${tag}> input ${input} is not declared by this widget`);
  const { contract } = declaration;
  const source = declaration.source ? (attrs[declaration.source] ?? null) : null;
  const widget = declaration.reference ? (attrs[declaration.reference] ?? null) : null;
  if (source && widget)
    return Atom.make(
      failed(`<${tag}> input ${input} binds both an external source and widget output`),
    );
  if (source) return readingAtom({ source, contract, path: [] });
  if (widget) return outputAtom({ scope, widget, contract });
  return NO_INPUT;
}
