/* Accepted external values, producer-atom widget outputs, and the readings a `Seat`'s
   inputs read.

   The browser orders data readings by when the server took them, independently of
   the log sequence. Readings of page sources read the data `notifyDataSubscribers()`
   delivers, not the accepted data in `applicationState`, and hold
   `data-lf-data-version` until subscribed `Seat` regions commit (`joinDataDelivery`).

   An input reads the binding `inputBinding` resolves (`state/registry.ts`): one place in
   its value, which the widget's `select` names from the element's attributes, or the
   whole value.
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
import { runtime } from "../state/context.js";
import {
  inputBinding,
  registry,
  type InputBinding,
  type InputDeclaration,
} from "../state/registry.js";
import { setRuntimeRootAttribute } from "../state/root-state.js";
import {
  applicationState,
  whenApplicationRegionsPresented,
} from "../state/semantic-state.js";
import { type OutputScope } from "../state/page-source.js";
import { readWidgetOutput } from "../state/widget-output.js";
import type { DataOrigin, SourceReading } from "../../types/domain.js";

// The regions that hold the data version until they have drawn a delivery, one entry
// for each registration, so one that retires as another of the same region joins
// leaves the other standing. A delivery waits on the regions standing at each step of its
// wait, so it takes in work that begins as the delivery is drawn.
const joined = new Set<{ readonly region: string }>();
const joinedRegions = {
  *[Symbol.iterator]() {
    for (const { region } of joined) yield region;
  },
};
// Single writer-owned atom for the last delivered data; every reading and
// `deliveredDataRead` derive from it through `get`.
const deliveredData = createStateAtom<typeof runtime.data>(runtime.data);

export function acceptData(
  candidate: { version: string | null; sources: Record<string, SourceReading> },
  taken: number,
) {
  return applicationState.acceptData(candidate, taken);
}

export function joinDataDelivery(region: string) {
  const registration = { region };
  joined.add(registration);
  return () => {
    joined.delete(registration);
  };
}

export async function notifyDataSubscribers() {
  const snapshot = runtime.data;
  const version = snapshot.version;
  deliveredData.set(snapshot);
  await whenApplicationRegionsPresented(
    joinedRegions,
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
    Object.entries<InputDeclaration>(registry[tag]?.inputs ?? {}).some(
      ([input, declaration]) =>
        inputBinding(declaration, input, attrs, undefined)?.source,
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

/** What an input reads, and what a widget receives under the input's property: the
 *  value, `null` where there is none, and where it came from (`DataOrigin`), `null`
 *  where no source or output supplied it. One reading is one object, so a widget can
 *  compare readings as themselves. */
export type InputReading<T = unknown> = {
  readonly value: T | null;
  readonly origin: DataOrigin | null;
};

type ReadingResult = AsyncResult.AsyncResult<InputReading, ReadingFailed>;

/** The reading of an input no source or output supplies. */
export const NO_READING: InputReading = immutable({ value: null, origin: null });

// The place a binding names, as an origin carries it.
const at = (path: DataPath) => (path.length > 0 ? { path } : {});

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
  const [was, now] = [a.value.origin, b.value.origin];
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
// derives in one step from the delivered data, so a delivery reaches each place once.
// A delivery that leaves the place's value as it was keeps its reading and its
// revision, so the widgets reading it draw nothing and the comments on what they drew
// stay placed (`resolveAnchor` compares the revision a comment names). It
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
        origin: { source, contract, revision: reading.revision, ...at(path) },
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
// atoms (message-first, page-second). Its consumers in one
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
    const value = published && name ? published.outputs[name] : null;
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
        // A value that can't be copied ends the last good copy, so the next value is
        // copied afresh even where it is the producer's same object.
        read = undefined;
        copied = NO_READING;
        return failed(
          `<${tag}#${widget}> holds a ${contract} value that cannot be copied: ` +
            (error as Error).message,
        );
      }
      read = value;
      copied = immutable({ value: copy, origin: { derived: [{ widget }] } });
    }
    return Effect.succeed(copied);
  }).pipe(Atom.withEquality(Equal.equals));
});

// One place in a producer's output, selected from the copy its consumers share.
const outputPlaceAtom = Atom.family(
  ({ path, ...output }: OutputKey & { readonly path: DataPath }) =>
    Atom.map(outputAtom(output), (result) =>
      AsyncResult.map(result, ({ value, origin }) => ({
        value: valueAt(value, path),
        origin: origin && { ...origin, ...at(path) },
      })),
    ).pipe(Atom.withEquality(Equal.equals)),
);

/** The reading an input of `tag` reads under `binding` (`inputBinding`), in `scope`. */
export function seatInput(
  tag: string,
  input: string,
  { source, widget, contract, path }: InputBinding,
  scope: OutputScope,
): Atom.Atom<ReadingResult> {
  if (source && widget)
    return Atom.make(
      failed(`<${tag}> input ${input} binds both an external source and widget output`),
    );
  if (source) return readingAtom({ source, contract, path });
  return path.length === 0
    ? outputAtom({ scope, widget: widget!, contract })
    : outputPlaceAtom({ scope, widget: widget!, contract, path });
}
