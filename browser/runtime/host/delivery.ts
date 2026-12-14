/* Event delivery. Pending records and application effects are supplied by the
   browser application owner; this module owns only POST, retry, and queue progress.

   Gestures go through one ordered queue: each waits for the one before it, and the
   user is told when one cannot get through. A kind `$events` declares `bookkeeping`
   never enters that queue. It records what the user has seen rather than something
   they did, so it is sent on its own, once, and a failure costs only a fact the page
   will observe again; it neither waits behind a gesture nor holds one up. */
import {
  Context,
  Effect,
  FiberHandle,
  Layer,
  Schedule,
  Schema,
} from "/vendor/effect-ui.js";
import { capitalized } from "../lib/words.js";
import { runtime } from "../state/context.js";
import { isReaction } from "../state/thread/model.js";
import {
  LayerClient,
  completeState,
  heldReading,
  type CompletedState,
  type LayerClientService,
  type StateAnswer,
} from "../transport/layer-client.js";
import { afterScript } from "../base/rendering.js";
import { afterDraw } from "../readings/effect-root.js";
import { Errors, type ErrorsService } from "../transport/errors.js";
import { coverRefusal, keepRefusedWords } from "../records/draft-delivery.js";
import type { Command, Event } from "../../types/domain.js";
import type { BrowserCommand, ServedEventAnswer } from "../../types/contract.js";
import type { DeliveryHandle, createPendingLedger } from "../records/pending/state.js";

const RETRY_MS = 2000;

class DeliveryRetry extends Schema.TaggedError<
  DeliveryRetry,
  { readonly brand: unique symbol }
>()("DeliveryRetry", {}) {}

// Name the queued update in the reader's words (glossary.md, "Reader-facing words").
const eventKindWord = (event: Command) => {
  switch (event.kind) {
    case "comment":
    case "reply":
      return isReaction(event) ? "reaction" : event.kind;
    case "edit":
    case "undo":
      return event.kind;
    default:
      return "update";
  }
};

type EventAnswer = ServedEventAnswer & { state?: StateAnswer };
// What an /api/event answer says, read the same way by both senders: accepted, with
// the state that shows the event, or refused for good (`final`, event_endpoint.py).
// An answer that is neither is incomplete.
const acceptedAnswer = (
  response: Response,
  answer: EventAnswer,
): answer is Extract<EventAnswer, { ok: true }> =>
  response.ok && "state" in answer && !("final" in answer);
const refusedAnswer = (
  answer: EventAnswer,
): answer is Extract<EventAnswer, { final: true }> => "final" in answer;
type State = CompletedState;
type Entry = DeliveryHandle;
type ApplyState = (state: State) => Promise<unknown>;
type DeliveryResult = {
  accepted: Event | null;
  application?: Promise<unknown>;
  refusal?: string;
  state?: State;
};
type Ledger = ReturnType<typeof createPendingLedger>;
const applyAnswerState = (
  apply: ApplyState,
  state: State,
  reportCarried: LayerClientService["reportCarried"],
) => apply(state).catch((error) => reportCarried(error, "state in event response"));

export type DeliveryOptions = Readonly<{
  ledger: Ledger;
  applyAcceptedState: ApplyState;
  settleRejected: (
    entry: Entry,
    state: State | undefined,
    cover: (attempt: string) => void,
  ) => Promise<ReturnType<Ledger["refuse"]>>;
  settlementChanged: (entry: Entry, accepted: Event | null) => void;
}>;

export type DeliveryService = Readonly<{
  drain: () => void;
  drainEffect: Effect.Effect<void>;
  deliverBookkeeping: (
    event: BrowserCommand,
    applyState: ApplyState,
  ) => Promise<"accepted" | "refused" | "unreached">;
}>;

function createDelivery({
  ledger,
  applyAcceptedState,
  settleRejected,
  settlementChanged,
  layerClient,
  errors,
  runDrain,
}: DeliveryOptions & {
  layerClient: LayerClientService;
  errors: ErrorsService;
  runDrain: (
    effect: Effect.Effect<void, never, never>,
    options?: { readonly onlyIfMissing?: boolean },
  ) => unknown;
}) {
  const attemptOnce = (
    entry: Entry,
    retrying: ReturnType<ErrorsService["holdingError"]>,
  ): Effect.Effect<DeliveryResult, DeliveryRetry> =>
    Effect.gen(function* () {
      const event = ledger.nameEvents(entry);
      if (!event) return { accepted: null };
      if (entry.admitted) return { accepted: entry.admitted };
      const held = heldReading();
      const kind = eventKindWord(event);
      const outcome =
        event.kind === "undo" ? "the undo goes through" : `the ${kind} saves`;
      const answered = yield* layerClient.postEventEffect(event, held).pipe(
        Effect.mapError(() => new DeliveryRetry({})),
        Effect.tapError(() =>
          Effect.sync(() => {
            // A refused key ends only when the user opens the link, so say that rather
            // than promising a retry that cannot succeed on its own.
            retrying(
              runtime.keyRefused
                ? `Lost access — reopen the link in a new tab so ${outcome}`
                : `Lost the connection — keep this tab open so ${outcome}`,
            );
          }),
        ),
      );
      if (!answered) return { accepted: null };
      const { response, decoded } = answered;
      // `503` is the server saying it cannot take this yet, as leaf.page's container
      // host does while no container is free for the page. The loop already retries;
      // what it reported without this was the failed decode of a plain-text body
      // rather than what the server said.
      if (response.status === 503 || "error" in decoded) {
        retrying(`${capitalized(kind)} not through yet — trying again…`);
        return yield* new DeliveryRetry({});
      }
      const answer: EventAnswer = decoded.answer;
      if (acceptedAnswer(response, answer)) {
        // An accepted answer settles this gesture only once its state holds the receipt:
        // the logged event that carries its attempt.
        const state = completeState(answer.state, held);
        const accepted = state.events.findLast(
          (candidate) => candidate.attempt === event.attempt,
        );
        if (accepted)
          return {
            accepted,
            application: applyAnswerState(
              applyAcceptedState,
              state,
              layerClient.reportCarried,
            ),
          };
      }
      if (
        refusedAnswer(answer) &&
        (!("attempt" in answer) || answer.attempt === event.attempt)
      ) {
        return {
          accepted: null,
          ...(answer.state ? { state: completeState(answer.state, held) } : {}),
          refusal: `Couldn't ${event.kind === "undo" ? "undo" : `save the ${kind}`} — ${answer.error || "it was refused"}`,
        };
      }
      retrying(`${capitalized(kind)} not through yet — trying again…`);
      return yield* new DeliveryRetry({});
    });

  const retryUntilSettled = (
    entry: Entry,
    retrying: ReturnType<ErrorsService["holdingError"]>,
  ): Effect.Effect<DeliveryResult> =>
    attemptOnce(entry, retrying).pipe(
      Effect.retry(Schedule.spaced(RETRY_MS)),
      Effect.orDie,
    );

  // That the change is not through yet stands as an error while the tries go on, and
  // leaves when the change is through or refused. Racing `entry.read` around the retry
  // loop ends delivery as soon as a state read observes admission: it interrupts a retry
  // pause, or cancels a POST still in flight, whose answer that state already supersedes.
  // `raceFirst` lets an unexpected defect fail fast instead of waiting on `entry.read`.
  const deliver = (entry: Entry): Effect.Effect<DeliveryResult> =>
    Effect.acquireUseRelease(
      Effect.sync(() => errors.holdingError()),
      (retrying) =>
        Effect.raceFirst(
          retryUntilSettled(entry, retrying),
          Effect.promise(() => entry.read).pipe(
            Effect.map((accepted): DeliveryResult => ({ accepted })),
          ),
        ),
      (retrying) => Effect.sync(() => retrying(null)),
    );

  const settle = (
    entry: Entry,
    accepted: Event | null,
    state: State | undefined,
    cover: (attempt: string) => void,
  ): Effect.Effect<ReturnType<Ledger["refuse"]>> =>
    Effect.suspend(() => {
      let dependents: ReturnType<Ledger["refuse"]> = [];
      return Effect.gen(function* () {
        if (!accepted) {
          dependents = yield* Effect.tryPromise({
            try: () => settleRejected(entry, state, cover),
            catch: (error) => error,
          });
        }
        yield* Effect.try({
          try: () => settlementChanged(entry, accepted),
          catch: (error) => error,
        });
        return dependents;
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            layerClient.reportCarried(error, "event settlement");
            return dependents;
          }),
        ),
      );
    });

  const drainEffect: Effect.Effect<void> = Effect.gen(function* () {
    for (;;) {
      const entry = ledger.nextSending();
      if (!entry) break;
      const { accepted, application, refusal, state } = yield* deliver(entry);
      if (accepted) ledger.accept(entry, accepted);
      if (refusal) coverRefusal(entry.event.attempt);
      // What the refusal took down with this gesture, such as a reply to its message,
      // covered as it is refused, before its sender hears. Only a refusal's error lifts
      // a cover, so nothing is covered without one, and the error lifts each cover made
      // here even where settling fails after it.
      const covered: string[] = [];
      const dependents = yield* settle(entry, accepted, state, (attempt) => {
        if (!refusal) return;
        coverRefusal(attempt);
        covered.push(attempt);
      });
      if (application) void application.finally(() => entry.resolve(accepted));
      else {
        entry.resolve(accepted);
        // Answer listeners restore their draft and other rejected mechanical state.
        // Each sender registered them on its answer when it sent, so a reaction
        // registered now runs after every one of them (promise reactions run in
        // registration order): the error reads where the words of every refused
        // gesture ended up, and says so where that is out of view. It is presented
        // at that script's checkpoint, so its geometry reads the foreground the
        // user will see.
        if (refusal) {
          const answers = [entry.answer, ...dependents.map(({ answer }) => answer)];
          void Promise.all(answers).then(() =>
            afterScript(() => {
              const refused = keepRefusedWords([entry.event.attempt, ...covered]);
              // The boxes that took the words back show in the draw their reopening
              // asked for (records/draft-delivery.js, `read`).
              void afterDraw(() => {
                const { said, field, press } = refused.read();
                errors.raiseError(said ? `${refusal}. ${said}` : refusal, {
                  subject: field,
                  press,
                });
              });
            }),
          );
        }
      }
    }
  });

  const drain = () => {
    runDrain(
      drainEffect.pipe(
        Effect.ignoreCause({ log: "Unhandled", message: "event delivery" }),
      ),
      { onlyIfMissing: true },
    );
  };

  return { drain, drainEffect };
}

// Send one bookkeeping event and apply the state its answer carries. Resolves
// "accepted" once that state is applied, "refused" when the server's answer is final,
// and "unreached" when no complete answer came back, which a later send may still get.
async function deliverBookkeeping(
  event: BrowserCommand,
  applyState: ApplyState,
  layerClient: LayerClientService,
): Promise<"accepted" | "refused" | "unreached"> {
  const held = heldReading();
  let answered;
  try {
    answered = await layerClient.postEvent(event, held);
  } catch {
    return "unreached";
  }
  if (!answered || answered.response.status === 503 || "error" in answered.decoded)
    return "unreached";
  const { response } = answered;
  const answer: EventAnswer = answered.decoded.answer;
  if (answer.state)
    await applyAnswerState(
      applyState,
      completeState(answer.state, held),
      layerClient.reportCarried,
    );
  return acceptedAnswer(response, answer)
    ? "accepted"
    : refusedAnswer(answer)
      ? "refused"
      : "unreached";
}

export class Delivery extends Context.Service<Delivery, DeliveryService>()(
  "leaf/Delivery",
) {
  static readonly layer = (options: DeliveryOptions) =>
    Layer.effect(
      Delivery,
      Effect.gen(function* () {
        const layerClient = yield* LayerClient;
        const errors = yield* Errors;
        const runDrain = yield* FiberHandle.makeRuntime<never, never, void>();
        const { drain, drainEffect } = createDelivery({
          ...options,
          layerClient,
          errors,
          runDrain,
        });
        return {
          drain,
          drainEffect,
          deliverBookkeeping: (event, applyState) =>
            deliverBookkeeping(event, applyState, layerClient),
        };
      }),
    );
}
