/* Accepted external values, producer-atom widget outputs, and the readings a `Seat`'s
   inputs read.

   The browser orders data readings by when the server took them, independently of
   the log sequence. Readings of page sources read the data `notifyDataSubscribers()`
   delivers, not the accepted data in `applicationState`, and hold
   `data-lf-data-version` until subscribed `Seat` regions commit (`joinDataDelivery`).

   An input reads one place in its value, which the widget's `select` names from the
   element's attributes (`state/widget-output.ts`, `selectedPath`), or the whole value.
   A `source=` input reads a member of a family that every input naming the place
   shares, so a poll that leaves a place's value as it was leaves its reading, and only
   the widgets whose reading changed draw again. Cross-widget `reference=` inputs read
   the producer's `Output(scopedId)` atoms (`state/widget-output.ts`), message-local
   first and page-level second. Readers share each value, frozen, rather than copy it
   for each. */
import { AsyncResult, Atom, Effect, Equal, Schema } from "/vendor/effect-ui.js";
import { immutable } from "../base/snapshot.js";
import { createStateAtom, type AtomRead } from "../base/state-atom.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { settledAway } from "../readings/passages.js";
import { runtime } from "../state/context.js";
import { registry, type InputDeclaration } from "../state/registry.js";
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

const pageOffline = applicationState.select((root) => root.phase === "offline");
const deliveredDataRead = Atom.make(
  (get) => get(pageOffline.atom) || get(deliveredData.atom).version !== null,
);

/** Why a reading has no value: its source fails or holds another contract, a widget's
 *  output can't be copied, or a widget binds an input two ways. */
class ReadingFailed extends Schema.TaggedError<
  ReadingFailed,
  { readonly brand: unique symbol }
>()("ReadingFailed", { message: Schema.String }) {}

const failed = (message: string) => Effect.fail(new ReadingFailed({ message }));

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

// ---------- The readings a seat's inputs read ----------

/** The place a reading names in its source's value: field names from the value's
 *  root, `[]` for the whole value. */
type DataPath = readonly string[];

type ReadingKey = {
  readonly source: string;
  readonly contract: string;
  readonly path: DataPath;
};

/** Where an input's value came from: a source's revision and the place in its value, or
 *  the widgets whose output it is and the place in that. */
export type InputSnapshot =
  | (ReadingKey & { readonly revision: string })
  | {
      readonly derived: readonly { readonly widget: string }[];
      readonly path: DataPath;
    };

/** What an input reads: the value, `null` where there is none, and where it came from,
 *  `null` where no source or output supplied it. */
export type InputReading = {
  readonly value: unknown;
  readonly snapshot: InputSnapshot | null;
};

type ReadingResult = AsyncResult.AsyncResult<InputReading, ReadingFailed>;

const NO_READING: InputReading = immutable({ value: null, snapshot: null });

const valueAt = (value: unknown, path: DataPath) => {
  let at = value;
  for (const step of path) {
    if (at === null || typeof at !== "object" || !Object.hasOwn(at, step)) return null;
    at = (at as Record<string, unknown>)[step];
  }
  return at ?? null;
};

// A source's revision names its value, so readings of one revision hold equal values,
// and a reading from a source equals none from a source that holds no value.
const sameReading = (a: ReadingResult, b: ReadingResult) => {
  if (!AsyncResult.isSuccess(a) || !AsyncResult.isSuccess(b)) return Equal.equals(a, b);
  const [was, now] = [a.value.snapshot, b.value.snapshot];
  return (
    a.waiting === b.waiting &&
    (was === null || now === null
      ? was === now
      : "revision" in was &&
        "revision" in now &&
        (was.revision === now.revision || Equal.equals(a.value.value, b.value.value)))
  );
};

// The reading of one place in a page source, shared by every input that names it. It
// derives in one step from the delivered data, so a delivery reaches each place once,
// and a delivery that leaves the place's value as it was keeps its reading, the
// snapshot it came from included, so the widgets reading it draw nothing again. It
// waits until the page has read its data, and a source that fails, by its own error
// or by holding another contract, keeps the last reading as the failure's previous
// success. The delivered data is already frozen (`base/snapshot.ts`).
const readingAtom = Atom.family(({ source, contract, path }: ReadingKey) =>
  Atom.make((get): Effect.Effect<InputReading, ReadingFailed> => {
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
    return Effect.succeed(
      immutable({
        value: valueAt(reading.value, path),
        snapshot: { source, contract, path, revision: reading.revision },
      }),
    );
  }).pipe(Atom.withEquality(sameReading)),
);

type OutputKey = {
  readonly scope: OutputScope;
  readonly widget: string;
  readonly contract: string;
};

// The output of `contract` a producer widget publishes, read from `Output(scopedId)`
// atoms (message-first, page-second), skipping settled producers. Its consumers in one
// scope share one frozen copy of each value the producer publishes, which keeps the
// producer's own value out of their hands.
const outputAtom = Atom.family(({ scope, widget, contract }: OutputKey) => {
  let read: unknown;
  let copied: InputReading = NO_READING;
  return Atom.make((get): Effect.Effect<InputReading, ReadingFailed> => {
    const published = readWidgetOutput(get, scope, widget);
    const tag = published?.tag ?? "";
    const outputs = registry[tag]?.outputs ?? {};
    const name = Object.keys(outputs).find(
      (key) => outputs[key]?.contract === contract,
    );
    const value =
      !published || !name || (published.host && settledAway(get, published.host))
        ? null
        : published.outputs[name];
    if (value === null || value === undefined) {
      // A value withdrawn and published again is copied again, changed or not.
      read = undefined;
      copied = NO_READING;
      return Effect.succeed(NO_READING);
    }
    if (value !== read) {
      let copy: unknown;
      try {
        copy = structuredClone(value);
      } catch (error) {
        return failed(
          `<${tag}#${widget}> holds a ${contract} value that cannot be copied: ` +
            (error as Error).message,
        );
      }
      read = value;
      copied = immutable({
        value: copy,
        snapshot: { derived: [{ widget }], path: [] },
      });
    }
    return Effect.succeed(copied);
  }).pipe(Atom.withEquality(Equal.equals));
});

// One place in a producer's output, selected from the copy its consumers share.
const outputPlaceAtom = Atom.family(
  ({ path, ...output }: OutputKey & { readonly path: DataPath }) =>
    Atom.map(outputAtom(output), (result) =>
      AsyncResult.map(result, ({ value, snapshot }) =>
        immutable({
          value: valueAt(value, path),
          snapshot: snapshot && { ...snapshot, path },
        }),
      ),
    ).pipe(Atom.withEquality(Equal.equals)),
);

/** The reading the declared `input` of `tag` reads at `path`, from its authored `attrs`
 *  and `scope` rather than live DOM attributes, or null where markup binds it to
 *  nothing. */
export function seatInput(
  tag: string,
  input: string,
  declaration: InputDeclaration,
  attrs: Readonly<Record<string, string>>,
  scope: OutputScope,
  path: DataPath,
): Atom.Atom<ReadingResult> | null {
  const { contract } = declaration;
  const source = declaration.source ? attrs[declaration.source] : undefined;
  const widget = declaration.reference ? attrs[declaration.reference] : undefined;
  if (source && widget)
    return Atom.make(
      failed(`<${tag}> input ${input} binds both an external source and widget output`),
    );
  if (source) return readingAtom({ source, contract, path });
  if (widget)
    return path.length === 0
      ? outputAtom({ scope, widget, contract })
      : outputPlaceAtom({ scope, widget, contract, path });
  return null;
}
