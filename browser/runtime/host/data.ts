/* Accepted external values, producer-atom widget outputs, and the readings a `Seat`'s
   inputs read.

   The browser orders data readings by when the server took them, independently of
   the log sequence. Readings of page sources read the data `deliverData` delivers, not
   the accepted data in `applicationState`. A delivery sets `data-lf-data-version` once
   every member that joined it stands drawn at what it reads (`joinDataDelivery`):
   every seat whose tag declares inputs, which records the readings it placed its
   widget with once it owes nothing, and every task announced in such a widget, which
   never stands drawn and leaves as it ends. A seat falls behind in the step that
   changes its readings, so however late it says what it drew, the mark never names
   data the page hasn't drawn. A consumer of a widget's output falls behind only as the
   producer publishes, so the wait rests on a producer publishing no later than the
   task in which it stands drawn, which `data-subscriptions.test.mjs` guards.

   An input reads the binding `inputBinding` resolves (`state/registry.ts`): one place in
   its value, which the widget's `select` names from the element's attributes, or the
   whole value.
   A `source=` input reads a member of a family that every input naming the place
   shares, so a poll that leaves a place's value as it was leaves its reading, and only
   the widgets whose reading changed draw again. Cross-widget `reference=` inputs read
   the producer's `Output(scopedId)` atoms (`state/widget-output.ts`), message-local
   first and page-level second. Readers share each value, frozen, rather than copy it
   for each. */
import {
  AsyncResult,
  Atom,
  Effect,
  Equal,
  HashSet,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { immutable } from "../base/snapshot.js";
import { createStateAtom, type AtomRead, type StateAtom } from "../base/state-atom.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { valueDigest } from "../lib/digest.js";
import { runtime, runtimeAtoms } from "../state/context.js";
import {
  inputBinding,
  registry,
  type InputBinding,
  type InputDeclaration,
} from "../state/registry.js";
import { setRuntimeRootAttribute } from "../state/root-state.js";
import { applicationState } from "../state/semantic-state.js";
import { type OutputScope } from "../state/page-source.js";
import { readWidgetOutput } from "../state/widget-output.js";
import type { DataOrigin, SourceReading } from "../../types/domain.js";

// Single writer-owned atom for the last delivered data; every reading and
// `deliveredDataRead` derive from it through `get`.
const deliveredData = createStateAtom<typeof runtime.data>(runtime.data);

export function acceptData(
  candidate: { version: string | null; sources: Record<string, SourceReading> },
  taken: number,
) {
  return applicationState.acceptData(candidate, taken);
}

/** What a seat stands drawn at: the readings it placed its widget with, and its reading
 *  of its inputs (`external`, host/widget-seat.js), through which the delivery tells
 *  whether they are still the ones it reads. */
export type DrawnReadings = Readonly<{
  external: Atom.Atom<{ readonly inputProps: Readonly<Record<string, unknown>> }>;
  readings: Readonly<Record<string, unknown>>;
}>;

/** Whether two sets of readings are one: the same reading under each property. */
export const sameReadings = (
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
) => {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key])
  );
};

const sameDrawn = (a: DrawnReadings | null, b: DrawnReadings | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.external === b.external &&
    sameReadings(a.readings, b.readings));

type Member = StateAtom<DrawnReadings | null>;

// The members the data version waits on, each one's own state in an atom of its own,
// so a member that says what it drew changes no other.
const members = createStateAtom(HashSet.empty<Member>());

// Whether every member stands drawn at the readings it now reads. A seat whose readings
// a delivery or a publication changes falls behind in the step that changes them.
const settled = Atom.make((get) => {
  for (const member of get(members.atom)) {
    const drawn = get(member.atom);
    if (!drawn || !sameReadings(get(drawn.external).inputProps, drawn.readings))
      return false;
  }
  return true;
});

/** What one member of the data delivery says of its drawing, until it leaves. */
export type DataMember = Readonly<{
  /** Stands drawn at `drawn`, or, with null, at nothing. */
  drew: (drawn: DrawnReadings | null) => void;
  leave: () => void;
}>;

/** Joins the members each delivery waits on, standing drawn at nothing yet. */
export function joinDataDelivery(): DataMember {
  const member: Member = Equal.byReferenceUnsafe(
    createStateAtom<DrawnReadings | null>(null, { equals: sameDrawn }),
  );
  members.set(HashSet.add(members.peek(), member));
  return {
    drew: (drawn) => void member.set(drawn),
    leave: () => {
      members.set(HashSet.remove(members.peek(), member));
      member.dispose();
    },
  };
}

/** Delivers the accepted data to its readings, and marks its version once every member
 *  stands drawn at what it then reads, unless the page has accepted newer data by then. */
export const deliverData = Effect.gen(function* () {
  const snapshot = runtime.data;
  const { version } = snapshot;
  deliveredData.set(snapshot);
  if (version === null) return;
  const ended = Atom.make(
    (get) => get(runtimeAtoms.data).version !== version || get(settled),
  );
  // Each change wakes the wait, which reads `ended` again as it resumes, after the task
  // that made the change, so a moment within that task never ends it.
  yield* Atom.toStream(ended).pipe(
    Stream.mapEffect(() => Atom.get(ended)),
    Stream.takeUntil((now) => now),
    Stream.runDrain,
  );
  if (runtime.data.version === version)
    setRuntimeRootAttribute(document.body, PAGE_PAINT_ATTRIBUTE.dataVersion, version);
});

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
 *  where no page source supplied it: the source, the revision of it that was read, and
 *  `value`, which names the value the reading holds whatever else in the source moves
 *  (lib/digest.js). One reading is one object, so a widget can compare readings as
 *  themselves. */
export type InputReading<T = unknown> = {
  readonly value: T | null;
  readonly origin: DataOrigin | null;
};

type ReadingResult = AsyncResult.AsyncResult<InputReading, ReadingFailed>;

/** The reading of an input nothing supplies. */
export const NO_READING: InputReading = immutable({ value: null, origin: null });

const valueAt = (value: unknown, path: DataPath) => {
  let at = value;
  for (const step of path) {
    if (at === null || typeof at !== "object" || !Object.hasOwn(at, step)) return null;
    at = (at as Record<string, unknown>)[step];
  }
  return at ?? null;
};

// Two readings of one place in a source are one where they hold the same value, and a
// reading from a source equals none from a source that holds no value.
const sameReading = (a: ReadingResult, b: ReadingResult) =>
  AsyncResult.isSuccess(a) && AsyncResult.isSuccess(b)
    ? a.waiting === b.waiting && a.value.origin?.value === b.value.origin?.value
    : Equal.equals(a, b);

// The reading of one place in a page source, shared by every input that names it. It
// derives in one step from the delivered data, so a delivery reaches each place once.
// A delivery that leaves the place's value as it was keeps its reading, so the widgets
// reading it draw nothing. The server's revision of a source names the source's whole
// value; a narrower place takes a digest of its own. It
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
    const { revision } = reading;
    const value = valueAt(reading.value, path);
    return Effect.succeed(
      immutable({
        value,
        origin: {
          source,
          revision,
          value: path.length === 0 ? revision : valueDigest(value),
        },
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
      copied = immutable({ value: copy, origin: null });
    }
    return Effect.succeed(copied);
  }).pipe(Atom.withEquality(Equal.equals));
});

// One place in a producer's output, selected from the copy its consumers share.
const outputPlaceAtom = Atom.family(
  ({ path, ...output }: OutputKey & { readonly path: DataPath }) =>
    Atom.map(outputAtom(output), (result) =>
      AsyncResult.map(result, ({ value }) => ({
        value: valueAt(value, path),
        origin: null,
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
