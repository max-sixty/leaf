/* PROTOTYPE (branch only, not for landing): the server's reading as one Effect UI
   stream Query, and a widget's gesture as a Command whose optimistic patch draws it,
   issued from a provider the document root hosts, as Effect UI's guides write the same
   job (`04_data/20_stream-queries.ts`, `04_data/30_stream-writes.ts`,
   `05_state/45_app-wide-providers.ts`).

   - `ServerReading` is a `Query.StreamService` whose elements are the server's
     complete readings, folded so an older reading never replaces a newer one (the
     order `overtaken` keeps in `semantic-application.ts`). Its value carries no
     gesture: `pending` is always empty from the server.
   - `RecordGesture` is a `Command.Service` in `mode: "queue"`. Its optimistic patch
     appends the gesture to `pending` unless the reading already holds its receipt (the
     logged event carrying its attempt), so a patch over a reading that logged it is a
     no-op. Its body POSTs the gesture, retries while no answer comes, publishes the
     answer's state into the reading before the run ends, and fails on a refusal, so
     the patch drops at once.
   - `Gestures` is a headless provider hosted on the document root, so a run outlives
     the widget that asked and one queue orders every widget's gestures.
   - `readingRoot` folds a reading value through the existing pure fold (`derive`), so
     a widget draws its state from the reading and its gestures.

   Bridges this prototype keeps, which the full form would remove: the state feed and
   `/api/state` reads stay in `state-feed.ts` and hand each answer in through
   `offerReading`; the document capture still comes from `applicationState`; only
   `PROTO_TAGS` draw from this reading. */
import {
  AsyncResult,
  Command,
  Component,
  Effect,
  Query,
  Queue,
  Schedule,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { randomId } from "../base/ids.js";
import {
  derive,
  ledgerEntryFor,
  widgetReadingIn,
  type FoldInputs,
  type SemanticRoot,
} from "../state/semantic-application.js";
import { applicationState } from "../state/semantic-state.js";
import { saidNow } from "../state/presence.js";
import { actionForWidget } from "../state/pending/model.js";
import { undoCandidates } from "../state/widget-reading.js";
import { widgetAnswered } from "../records/obligations/answer.js";
import {
  completeState,
  heldReading,
  postEvent,
  type CompletedState,
} from "../transport/layer-client.js";
import { holdingError, raiseError } from "../transport/errors.js";
import { announce } from "../transport/notifications.js";
import { PENDING } from "../state/thread/identity.js";
import type { Command as Gesture } from "../../types/domain.js";
import type { WidgetState } from "../../types/domain.js";

/** The widgets that draw from this prototype's reading. */
export const PROTO_TAGS: ReadonlySet<string> = new Set(["lf-options"]);

// Probe hooks: what the prototype did, in order, for a journey to read.
type Trace = { at: number; what: string; [key: string]: unknown };
const trace: Trace[] = [];
const note = (what: string, fields: Record<string, unknown> = {}) => {
  trace.push({ at: performance.now(), what, ...fields });
};
(globalThis as unknown as { __proto: unknown }).__proto = {
  trace,
  // Set by a journey to leave the POST answer out of the reading (the guide's form
  // without the overlay), to show what the overlay is for.
  publishAnswers: true,
};
const publishesAnswers = () =>
  (globalThis as unknown as { __proto: { publishAnswers: boolean } }).__proto
    .publishAnswers;

/** One gesture a patch holds: the event as sent, when and in what order it was made. */
export type Pending = { event: Gesture; timestamp: string; order: number };
export type Reading = { state: CompletedState | null; pending: readonly Pending[] };

// Readings handed in from the state feed and from gestures' answers, in arrival order.
const readings = Effect.runSync(Queue.unbounded<CompletedState>());

/** Hand the reading a complete server answer (state feed or POST answer). */
export const offerReading = (state: CompletedState) => {
  note("offer", { taken: state.taken, seq: state.browser.basis.through_seq });
  Queue.offerUnsafe(readings, state);
};

// Whether `state` is older than `prior`, by the order `overtaken` keeps.
const older = (state: CompletedState, prior: CompletedState) =>
  state.taken < prior.taken ||
  state.browser.basis.through_seq < prior.browser.basis.through_seq ||
  state.active.revision < prior.active.revision;
const same = (state: CompletedState, prior: CompletedState) =>
  state.taken === prior.taken &&
  state.browser.basis.through_seq === prior.browser.basis.through_seq &&
  state.active.revision === prior.active.revision;

const EMPTY: Reading = { state: null, pending: [] };

export class ServerReading extends Query.StreamService<ServerReading>()(
  "leaf/ServerReading",
  { success: Schema.Any as Schema.Codec<Reading> },
) {
  // One element at once, so the entry holds a Success a patch can stand on before
  // the first answer, then each reading newer than the last.
  static readonly layer = this.toLayer(() =>
    Stream.concat(
      Stream.make(EMPTY),
      Stream.fromQueue(readings).pipe(
        Stream.mapAccum(
          (): CompletedState | null => null,
          (prior, state) => {
            if (prior && (older(state, prior) || same(state, prior))) {
              note("drop", { taken: state.taken });
              return [prior, []] as const;
            }
            note("element", {
              taken: state.taken,
              seq: state.browser.basis.through_seq,
            });
            return [state, [{ state, pending: [] } satisfies Reading]] as const;
          },
        ),
      ),
    ),
  );
}

const holdsReceipt = (reading: Reading, attempt: string) =>
  Boolean(reading.state?.events.some((event) => event.attempt === attempt));

// What a run records once the log takes a gesture: its attempt's admitted id, which a
// later gesture naming it by its pending id sends instead (`nameEvents`).
const admitted = new Map<string, string>();

class Refused extends Schema.TaggedError<
  Refused,
  { readonly brand: unique symbol }
>()("Refused", {
  attempt: Schema.String,
  reason: Schema.String,
}) {}

class Retry extends Schema.TaggedError<Retry, { readonly brand: unique symbol }>()(
  "Retry",
  {},
) {}

const RETRY = Schedule.spaced("2 seconds");

// Send `event`, retrying while no answer comes; succeed with its receipt's id, or fail
// with the server's refusal.
const send = (event: Gesture): Effect.Effect<string, Refused> => {
  const status = holdingError();
  const attempt = event.attempt;
  const once: Effect.Effect<string, Refused | Retry> = Effect.gen(function* () {
    // An undo of a gesture still pending when it was made names its receipt now.
    let sent = event;
    if (event.kind === "undo" && event.undoes.startsWith(PENDING)) {
      const id = admitted.get(event.undoes.slice(PENDING.length));
      if (!id) return yield* new Refused({ attempt, reason: "nothing to undo" });
      sent = { ...event, undoes: id };
    }
    const held = heldReading();
    note("post", { attempt });
    const answered = yield* Effect.tryPromise({
      try: () => postEvent(sent, held),
      catch: () => new Retry({}),
    }).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          note("retry", { attempt, status: "network" });
          status("Lost the connection — keep this tab open so the update saves");
        }),
      ),
    );
    if (!answered || answered.response.status === 503 || "error" in answered.decoded) {
      note("retry", { attempt, status: answered?.response.status ?? null });
      status("Update not through yet — trying again…");
      return yield* new Retry({});
    }
    const answer = answered.decoded.answer;
    const state = answer.state ? completeState(answer.state, held) : null;
    if (answered.response.ok && state && !("final" in answer)) {
      const receipt = state.events.findLast((logged) => logged.attempt === attempt);
      if (receipt) {
        admitted.set(attempt, receipt.id);
        note("accepted", { attempt, receipt: receipt.id, taken: state.taken });
        // The answer is a reading that holds the receipt: in the reading before the
        // run ends, so no older reading can drop the held patch without it.
        if (publishesAnswers()) offerReading(state);
        return receipt.id;
      }
    }
    if ("final" in answer) {
      note("refused", { attempt, error: answer.error });
      if (state) offerReading(state);
      return yield* new Refused({ attempt, reason: answer.error || "it was refused" });
    }
    status("Update not through yet — trying again…");
    return yield* new Retry({});
  });
  return once.pipe(
    Effect.retry({ schedule: RETRY, while: (error) => error._tag === "Retry" }),
    Effect.catchTag("Retry", () => Effect.die("retry schedule ended")),
    Effect.ensuring(Effect.sync(() => status(null))),
  );
};

export class RecordGesture extends Command.Service<RecordGesture>()(
  "leaf/RecordGesture",
  {
    args: {
      pending: Schema.Any as Schema.Codec<Pending>,
      says: Schema.optional(Schema.String),
    },
    success: Schema.String,
    error: Refused,
    // One provider issues every gesture, so one queue orders them all.
    mode: "queue",
    // Live from issue: the gesture draws at once, unless the reading already holds
    // its receipt.
    optimistic: ({ pending }) => [
      ServerReading.patch({}, (reading: Reading) =>
        holdsReceipt(reading, pending.event.attempt)
          ? reading
          : { ...reading, pending: [...reading.pending, pending] },
      ),
    ],
  },
) {
  static readonly layer = this.toLayer(({ pending }) => send(pending.event));
}

// The root a reading value draws: the captured document, the reading's state where it
// holds a view of the shown revision (else the state the page adopted), and its
// pending gestures as ledger entries in issue order.
const roots = new WeakMap<Reading, { document: unknown; root: SemanticRoot }>();
export const readingRoot = (reading: Reading): SemanticRoot => {
  const page = applicationState.peek();
  const cached = roots.get(reading);
  if (cached && cached.document === page.document) return cached.root;
  const revision = String(page.document.revision);
  const state =
    reading.state && reading.state.browser.views[revision]
      ? reading.state
      : page.authoritative;
  let inputs: FoldInputs = {
    document: page.document,
    authoritative: state as FoldInputs["authoritative"],
    unresolved: [],
    settled: [],
    markingRead: page.markingRead as FoldInputs["markingRead"],
    phase: state ? "ready" : page.phase,
    hostAvailable: page.effective.hostAvailable,
  };
  let root = { ...page, ...inputs, effective: derive(inputs) } as SemanticRoot;
  for (const { event, timestamp, order } of reading.pending) {
    // An undo naming a gesture the log has since taken names its receipt.
    const named =
      event.kind === "undo" && event.undoes.startsWith(PENDING)
        ? (() => {
            const attempt = event.undoes.slice(PENDING.length);
            const logged = state?.events.findLast((e) => e.attempt === attempt);
            return logged ? { ...event, undoes: logged.id } : event;
          })()
        : event;
    const { added } = ledgerEntryFor(root, named, timestamp, order);
    inputs = { ...inputs, unresolved: [...inputs.unresolved, added] };
    root = { ...root, ...inputs, effective: derive(inputs) } as SemanticRoot;
  }
  roots.set(reading, { document: page.document, root });
  return root;
};

/** A widget's `state` as the reading draws it, or undefined before it has one. */
export const readingWidgetState = (
  result: AsyncResult.AsyncResult<Reading, never>,
  id: string,
): WidgetState | undefined => {
  if (!AsyncResult.isSuccess(result) || !id) return undefined;
  const root = readingRoot(result.value);
  const descriptor = root.document.descriptors.get(id);
  if (!descriptor) return undefined;
  const { state, actions } = widgetReadingIn(root, descriptor);
  return Object.fromEntries(
    Object.entries(state).map(([verb, held]) => {
      const undoable = undoCandidates(actions[verb]);
      const offered = {
        available: actions[verb]?.available ?? false,
        unavailable: actions[verb]?.unavailable ?? null,
      };
      return [
        verb,
        "units" in held
          ? {
              ...held,
              units: Object.fromEntries(
                Object.entries(held.units).map(([unit, at]) => [
                  unit,
                  { ...at, undoable: undoable.has(unit) },
                ]),
              ),
              ...offered,
            }
          : { ...held, undoable: undoable.size > 0, ...offered },
      ];
    }),
  ) as WidgetState;
};

export const GestureMessage = UiSchema.TaggedEnum({
  Recorded: {
    widget: Schema.String,
    verb: Schema.String,
    detail: Schema.Record(Schema.String, Schema.Unknown),
    says: Schema.optional(Schema.String),
  },
  TookBack: { widget: Schema.String, verb: Schema.String },
  Admitted: { attempt: Schema.String, says: Schema.optional(Schema.String) },
  Refused: { attempt: Schema.String, reason: Schema.String },
});

const Notify = Command.make(
  "leaf/GestureNotice",
  { args: { said: Schema.optional(Schema.String), error: Schema.optional(Schema.String) } },
  ({ said, error }) =>
    Effect.sync(() => {
      if (said) announce(said);
      if (error) raiseError(`Couldn't save the update — ${error}`);
      return Component.noop;
    }),
);

const TAB = randomId();

// The gesture the provider issues, with the word its widget says of its question as
// the gesture leaves the widget's state (`awaits`), asked of the root it makes.
const issue = (
  root: SemanticRoot,
  event: Gesture,
  order: number,
  says: string | undefined,
) => {
  const timestamp = saidNow();
  const { added, kind } = ledgerEntryFor(root, event, timestamp, order);
  if (added.widget) {
    const word = widgetAnswered(added.widget, kind, () => {
      const inputs = {
        ...root,
        unresolved: [...root.unresolved, added],
      } as unknown as FoldInputs;
      return { ...inputs, effective: derive(inputs) } as unknown as SemanticRoot;
    });
    if (typeof word === "boolean" && (event.kind === "action" || event.kind === "undo"))
      event = { ...event, answered: word };
  }
  note("issue", { attempt: event.attempt, kind: event.kind });
  return RecordGesture.make({
    pending: { event, timestamp, order },
    ...(says !== undefined && { says }),
  }).pipe(
    Command.match({
      onSuccess: () => GestureMessage.Admitted({ attempt: event.attempt, says }),
      onFailure: (error) =>
        GestureMessage.Refused({ attempt: error.attempt, reason: error.reason }),
    }),
  );
};

/** The provider every widget sends its gestures to, hosted on the document root. */
export const Gestures = Component.define({
  name: "leaf/Gestures",
  model: Schema.Struct({ issued: Schema.Number }),
  message: GestureMessage,
  queries: { reading: { query: ServerReading, args: () => ({}) } },
  shares: { value: () => null, receives: ["Recorded", "TookBack"] },
}).make({
  init: () => ({ issued: 0 }),
  update: {
    Recorded: ($, { widget, verb, detail, says }) => {
      const result = $.queries.reading;
      if (!AsyncResult.isSuccess(result)) return $.model;
      const root = readingRoot(result.value);
      const revision = root.document.revision;
      if (revision === null) return $.model;
      const order = $.model.issued + 1;
      const event = actionForWidget(
        { id: widget },
        { verb, detail, attempt: `${TAB}-${order}` },
        revision,
      ) as Gesture;
      return $.set({ issued: order }).run(issue(root, event, order, says));
    },
    TookBack: ($, { widget, verb }) => {
      const result = $.queries.reading;
      if (!AsyncResult.isSuccess(result)) return $.model;
      const root = readingRoot(result.value);
      const descriptor = root.document.descriptors.get(widget);
      if (!descriptor) return $.model;
      const { actions } = widgetReadingIn(root, descriptor);
      const candidate = undoCandidates(actions[verb]).values().next().value;
      if (!candidate) return $.model;
      const order = $.model.issued + 1;
      const event = {
        kind: "undo",
        undoes: candidate.id,
        attempt: `${TAB}-${order}`,
      } as Gesture;
      return $.set({ issued: order }).run(issue(root, event, order, undefined));
    },
    Admitted: ($, { attempt, says }) => {
      note("admitted", { attempt });
      return $.run(Notify.make({ ...(says !== undefined && { said: says }) }));
    },
    Refused: ($, { attempt, reason }) => {
      note("refusal", { attempt, reason });
      return $.run(Notify.make({ error: reason }));
    },
  },
});

