/* Event delivery. Pending records are supplied by the browser application owner and state
   application comes from `StateApplication`; this module owns POST, retry, queue progress,
   and bookkeeping sends.

   Gestures go through one ordered queue: each waits for the one before it, and the
   user is told when one cannot get through. What became of a gesture (`outcomeOf`) and
   the state its answer carries are two readings of one answer, so a state this document
   can't read takes nothing back. An answer that says nothing of the gesture has it sent
   again under the same attempt. A kind `$events` declares `bookkeeping` never enters that queue. It records what the user has seen rather than something
   they did, so it is sent on its own, once, and a failure costs only a fact the page
   will observe again; it neither waits behind a gesture nor holds one up. */
import {
  AtomRegistry,
  Cause,
  Context,
  Effect,
  FiberHandle,
  FiberSet,
  Layer,
  Schedule,
  Schema,
} from "/vendor/effect-ui.js";
import { capitalized } from "../lib/words.js";
import { runtime, runtimeAtoms } from "../state/context.js";
import { applicationState } from "../state/semantic-state.js";
import { PENDING } from "../state/thread/identity.js";
import { isReaction, turns } from "../state/thread/model.js";
import {
  ServerClient,
  type CompletedState,
  type EventAnswer,
} from "../transport/server-client.js";
import { StateApplication } from "./state-application.js";
import { afterScript } from "../base/rendering.js";
import type { AtomRead } from "../base/state-atom.js";
import { Errors, type ErrorsService } from "../transport/errors.js";
import { Notifications } from "../transport/notifications.js";
import { coverRefusal, keepRefusedWords } from "../records/draft-delivery.js";
import { fromDraft } from "../records/drafts.js";
import { notSent } from "../records/undo.js";
import type { Command, Event } from "../../types/domain.js";
import type { BrowserCommand } from "../../types/contract.js";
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

// What an answer says of the event sent under `attempt`, read the same way by both
// senders: the log holds it, or it is refused for good (`final`,
// server/serving/event-endpoint.ts), or null where the answer says neither.
const outcomeOf = (
  { answer }: EventAnswer,
  attempt: string | undefined,
): { logged: Event } | { refused: string } | null =>
  answer?.event && answer.event.attempt === attempt
    ? { logged: answer.event }
    : answer?.final && (answer.attempt === undefined || answer.attempt === attempt)
      ? { refused: answer.error || "it was refused" }
      : null;
type State = CompletedState;
type Entry = DeliveryHandle;
type DeliveryResult = {
  accepted: Event | null;
  refusal?: string;
  state?: State | null;
};
type Ledger = ReturnType<typeof createPendingLedger>;

export type DeliveryOptions = Readonly<{
  ledger: Ledger;
  accountRefused: (attempts: readonly string[]) => void;
}>;

export type DeliveryService = Readonly<{
  drain: (sent?: Entry) => void;
  drainEffect: Effect.Effect<void>;
  deliverBookkeeping: (
    event: BrowserCommand,
  ) => Promise<"accepted" | "refused" | "unreached">;
}>;

// Whether a message on the page draws the receipt of the send under `attempt`, which says
// when it goes (records/thread/workflow.js): the send has a workflow, on a message its
// thread draws.
const drawsReceipt = (
  { effective }: ReturnType<typeof applicationState.peek>,
  attempt: string,
) => {
  const send = effective.workflows.find(({ id }) => id === PENDING + attempt);
  return effective.thread.collection.threads.some((thread) =>
    turns(thread).some(({ id }) => id === send?.message),
  );
};

export class Delivery extends Context.Service<Delivery, DeliveryService>()(
  "leaf/Delivery",
) {
  static readonly layer = ({ ledger, accountRefused }: DeliveryOptions) =>
    Layer.effect(
      Delivery,
      Effect.gen(function* () {
        const serverClient = yield* ServerClient;
        const stateApplication = yield* StateApplication;
        const errors = yield* Errors;
        const notifications = yield* Notifications;
        const registry = yield* AtomRegistry.AtomRegistry;
        const read: AtomRead = (atom) => registry.get(atom);
        const unreachable = () =>
          registry.get(applicationState.atom).reach.reach === "unreachable";
        const runDrain = yield* FiberHandle.makeRuntime<never, never, void>();
        const applications = yield* FiberSet.make();
        const runBookkeeping = yield* FiberSet.runtimePromise(applications)();

        const applyAnswerState = (state: State): Effect.Effect<void> =>
          stateApplication
            .receiveState(state)
            .pipe(
              Effect.catchCause((cause) =>
                Effect.sync(() =>
                  serverClient.reportCarried(
                    Cause.squash(cause),
                    "state in event response",
                  ),
                ),
              ),
            );

        const attemptOnce = (
          entry: Entry,
          retrying: ReturnType<ErrorsService["holdingError"]>,
        ): Effect.Effect<DeliveryResult, DeliveryRetry> =>
          Effect.gen(function* () {
            const event = ledger.nameEvents(entry);
            if (!event) return { accepted: null };
            if (entry.admitted) return { accepted: entry.admitted };
            const kind = eventKindWord(event);
            const waits = `${capitalized(kind)} not through yet — trying again…`;
            const answered = yield* serverClient.postEventEffect(event).pipe(
              Effect.mapError(() => new DeliveryRetry({})),
              Effect.tapError(() =>
                Effect.sync(() => {
                  // A refused key ends only when the user opens the link, so say that rather
                  // than promising a retry that cannot succeed on its own. While the server
                  // can't be reached, the status and the gesture itself say when it goes.
                  retrying(
                    runtime.keyRefused
                      ? "This tab lost access — open its link in a new tab"
                      : unreachable()
                        ? null
                        : waits,
                  );
                }),
              ),
            );
            const outcome = outcomeOf(answered, event.attempt);
            if (outcome && "logged" in outcome)
              return { accepted: outcome.logged, state: answered.state };
            if (outcome) {
              // Words from a draft return to their box, which shows what was refused.
              // What the user typed goes with its act, so the error says it. Of acts that
              // go down together with none, it names the last.
              const gone = [
                event.attempt,
                ...applicationState.dependents(
                  event.attempt,
                  read(runtimeAtoms.unresolved),
                ),
              ]
                .map((attempt) => applicationState.entry(attempt))
                .flatMap((one) =>
                  one && !fromDraft(one.event.attempt)
                    ? (notSent(read, one) ?? [])
                    : [],
                );
              const typed = new Set(gone.flatMap(({ typed = [] }) => typed));
              const words = typed.size
                ? `“${[...typed].join("”, “")}”`
                : gone.at(-1)?.words;
              return {
                accepted: null,
                state: answered.state,
                refusal: `${event.kind === "undo" ? "Not undone" : event.kind === "action" ? "Not saved" : `${capitalized(kind)} not saved`}${words ? `: ${words}` : ""} — ${outcome.refused}`,
              };
            }
            retrying(waits);
            return yield* new DeliveryRetry({});
          });

        const missed = Effect.sync(() => ledger.miss());

        const retryUntilSettled = (
          entry: Entry,
          retrying: ReturnType<ErrorsService["holdingError"]>,
        ): Effect.Effect<DeliveryResult> =>
          // A network that drops packets fails a try only after many seconds, so one still
          // unanswered reads as missed meanwhile, and goes on.
          Effect.forkScoped(missed.pipe(Effect.delay(RETRY_MS))).pipe(
            Effect.andThen(attemptOnce(entry, retrying)),
            Effect.scoped,
            Effect.tapError(() => missed),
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
          state: State | null | undefined,
          cover: (attempt: string) => void,
        ): Effect.Effect<ReturnType<Ledger["refuse"]>> =>
          accepted
            ? Effect.succeed([])
            : Effect.gen(function* () {
                if (state) yield* applyAnswerState(state);
                return yield* stateApplication.settle(() => {
                  const dependents = ledger.refuse(entry, cover);
                  accountRefused([
                    entry.event.attempt,
                    ...dependents.map(({ attempt }) => attempt),
                  ]);
                  return dependents;
                });
              }).pipe(
                Effect.catchCause((cause) =>
                  Effect.sync(() => {
                    serverClient.reportCarried(Cause.squash(cause), "event settlement");
                    return [];
                  }),
                ),
              );

        // A widget's refusal stands until a later gesture on the same coordinate is answered.
        const refusals = new Map<string | null | undefined, { clear: () => void }>();

        const drainEffect: Effect.Effect<void> = Effect.gen(function* () {
          for (;;) {
            const entry = ledger.nextSending();
            if (!entry) break;
            const thing = applicationState.entry(entry.event.attempt)?.coordinate;
            const { accepted, refusal, state } = yield* deliver(entry);
            refusals.get(thing)?.clear();
            // Fork into Delivery's layer-owned FiberSet (starting synchronously so `inHand`
            // records `state` before `ledger.accept` notifies `sendingAtom` subscribers) so
            // applying the accepted answer's state never blocks draining the next queued send.
            const application =
              accepted && state
                ? yield* FiberSet.run(applications, applyAnswerState(state))
                : null;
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
            if (application) application.addObserver(() => entry.resolve(accepted));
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
                // Quick presses on one thing refused together are told once, by the last.
                const more = read(runtimeAtoms.unresolved).some(
                  ({ coordinate, state }) =>
                    thing && coordinate === thing && state === "sending",
                );
                const answers = [
                  entry.answer,
                  ...dependents.map(({ answer }) => answer),
                ];
                void Promise.all(answers).then(() =>
                  afterScript(() => {
                    const { said, draft, away, press } = keepRefusedWords([
                      entry.event.attempt,
                      ...covered,
                    ]);
                    if (more && !said && !draft) return;
                    const words = said ? `${refusal}. ${said}` : refusal;
                    const raised = errors.raiseError(words, { draft, away, press });
                    if (thing) refusals.set(thing, raised);
                  }),
                );
              }
            }
          }
        });

        // Send one bookkeeping event and apply the state its answer carries. Resolves
        // "accepted" once that state is applied, "refused" when the server's answer is final,
        // and "unreached" when no complete answer came back, which a later send may still get.
        const deliverBookkeepingEffect = (
          event: BrowserCommand,
        ): Effect.Effect<"accepted" | "refused" | "unreached"> =>
          Effect.gen(function* () {
            const answered = yield* serverClient
              .postEventEffect(event)
              .pipe(Effect.catchCause(() => Effect.succeed(null)));
            if (!answered) return "unreached";
            if (answered.state) yield* applyAnswerState(answered.state);
            const outcome = outcomeOf(answered, event.attempt);
            return !outcome
              ? "unreached"
              : "logged" in outcome
                ? "accepted"
                : "refused";
          });

        return {
          drain: (sent) => {
            if (
              sent &&
              unreachable() &&
              !drawsReceipt(registry.get(applicationState.atom), sent.event.attempt)
            )
              notifications.notice("Not sent yet");
            runDrain(
              drainEffect.pipe(
                Effect.ignoreCause({ log: "Unhandled", message: "event delivery" }),
              ),
              { onlyIfMissing: true },
            );
          },
          drainEffect,
          deliverBookkeeping: (event) =>
            runBookkeeping(deliverBookkeepingEffect(event)),
        };
      }),
    );
}
