/* Event delivery: the queue of the user's gestures, POST, retry, and bookkeeping sends.
   `applicationState` holds each gesture and where it stands, and state application comes
   from `StateApplication`.

   Gestures go through one ordered queue: each waits for the one before it, and the
   user is told when one cannot get through. What became of a gesture (`outcomeOf`) and
   the state its answer carries are two readings of one answer, so a state this document
   can't read takes nothing back. An answer that says nothing of the gesture has it sent
   again under the same attempt. A kind `$events` declares `bookkeeping` never enters
   that queue. It records what the user has seen rather than something they did, so it is
   sent on its own, once, and a failure costs only a fact the page will observe again; it
   neither waits behind a gesture nor holds one up.

   An answer is one step (`answer`). The words the gesture sent are settled or given back
   to their box, a refusal's error is raised over them, and only then does the sender
   hear. A paint between the words and their error would take words standing in a focused
   box for ones the user is typing (annotations/annotation-overlay/margin-card.js,
   `keptLine`). */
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
import { capitalized } from "../lib/text-format.js";
import { runtimeAtoms } from "../state/context.js";
import { deriveEventId } from "../shared/event-id.js";
import { applicationState, sendingAtom } from "../state/semantic-state.js";
import { isReaction, turns } from "../state/thread/model.js";
import {
  ServerClient,
  type CompletedState,
  type EventAnswer,
} from "../transport/server-client.js";
import { StateApplication } from "./state-application.js";
import { afterScript } from "../base/rendering.js";
import { firstReading, type AtomRead } from "../base/state-atom.js";
import { Errors, type ErrorsService } from "../transport/errors.js";
import { Notifications } from "../transport/notifications.js";
import { InteractionLog } from "../transport/interaction-log.js";
import { ServerClock } from "../state/clock.js";
import { isThreadEvent } from "../state/pending/model.js";
import { newAttempt } from "../state/storage.js";
import { keepRefusedWords, settleSent } from "../records/draft-delivery.js";
import { fromDraft } from "../records/drafts.js";
import type { Answer, Sent } from "../records/pending/dispatch.js";
import { notSent } from "../records/undo.js";
import { closeRewrite } from "../records/thread/message-edit.js";
import { messageText } from "../records/thread/messages.js";
import type { Command, Event, PendingCommand } from "../../types/domain.js";
import type { BrowserCommand } from "../../types/contract.js";
import { Sending } from "../records/app-services.js";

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
type DeliveryResult = {
  accepted: Event | null;
  refusal?: string;
  state?: State | null;
};

export type DeliveryOptions = Readonly<{
  accountRefused: (attempts: readonly string[]) => void;
}>;

export type DeliveryService = Readonly<{
  /** Take a gesture into the queue, drawn at once: null where its attempt already names one. */
  enqueue: (event: PendingCommand) => Sent | null;
  drain: (sent?: Sent) => void;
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
  const id = deriveEventId(attempt);
  const send = effective.workflows.find((workflow) => workflow.id === id);
  return effective.thread.collection.threads.some((thread) =>
    turns(thread).some(({ id }) => id === send?.message),
  );
};

export class Delivery extends Context.Service<Delivery, DeliveryService>()(
  "leaf/Delivery",
) {
  static readonly layer = ({ accountRefused }: DeliveryOptions) =>
    Layer.effect(
      Delivery,
      Effect.gen(function* () {
        const serverClient = yield* ServerClient;
        const stateApplication = yield* StateApplication;
        const errors = yield* Errors;
        const notifications = yield* Notifications;
        const interactionLog = yield* InteractionLog;
        const serverClock = yield* ServerClock;
        const registry = yield* AtomRegistry.AtomRegistry;
        const read: AtomRead = (atom) => registry.get(atom);
        const unreachable = () =>
          registry.get(applicationState.atom).reach.reach === "unreachable";
        const runDrain = yield* FiberHandle.makeRuntime<never, never, void>();
        const applications = yield* FiberSet.make();
        const runBookkeeping = yield* FiberSet.runtimePromise(applications)();

        // An attempt names one gesture until its sender has its answer, which can outlast
        // the application's hold on it once a reading logs the gesture.
        const waiting = new Map<string, Sent>();
        const submitted = new Set<string>();
        const enqueue = (command: PendingCommand) => {
          const attempt = command.attempt || newAttempt();
          if (waiting.has(attempt) || applicationState.entry(attempt)) return null;
          const { promise: answer, resolve } = Promise.withResolvers<Answer>();
          // Capture local Send before publication or a prior transport can delay it.
          // Retrying the same attempt does not begin another response-time interval.
          const firstSubmit = !submitted.has(attempt);
          const event = { ...command, attempt };
          if (firstSubmit) {
            submitted.add(attempt);
            interactionLog.record("event_submit", { kind: command.kind, attempt });
            const kind = eventKindWord(event);
            if (kind === "comment" || kind === "reply") notifications.gesture("send");
          }
          const taken = applicationState.enqueue(event, serverClock.saidNow(), {
            plainText:
              isThreadEvent(event) || event.kind === "edit"
                ? messageText(event)
                : undefined,
            launching: serverClient.writeLaunchesAgent(),
          });
          const sent = { event: taken?.event ?? event, answer, resolve };
          waiting.set(attempt, sent);
          waiting.get(taken?.undoes ?? "")?.resolve(undefined);
          return sent;
        };
        const answer = (attempts: readonly string[], accepted: Answer) => {
          for (const attempt of attempts) {
            waiting.get(attempt)?.resolve(accepted);
            waiting.delete(attempt);
          }
        };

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
          entry: Sent,
          retrying: ReturnType<ErrorsService["holdingError"]>,
        ): Effect.Effect<DeliveryResult, DeliveryRetry> =>
          Effect.gen(function* () {
            const { event } = entry;
            const kind = eventKindWord(event);
            const waits = `${capitalized(kind)} not through yet — trying again…`;
            const answered = yield* serverClient.postEvent(event).pipe(
              Effect.mapError(() => new DeliveryRetry({})),
              Effect.tapError(() =>
                Effect.sync(() => {
                  // A refused key ends only when the user opens the link, so say that rather
                  // than promising a retry that cannot succeed on its own. While the server
                  // can't be reached, the status and the gesture itself say when it goes.
                  retrying(
                    serverClient.keyRefused()
                      ? "Lost access — open the agent’s link in a new tab"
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
              const one = applicationState.entry(event.attempt);
              if (one && read(applicationState.atom).effective.undone.has(one.localId))
                return { accepted: null, state: answered.state };
              // The widget's code recorded what its own verb doesn't take, so the agent, who
              // can mend it, hears what the user is told only in their words.
              const broken = answered.answer?.findings?.find(
                ({ code }) => code === "invalid-detail",
              )?.values;
              if (broken)
                serverClient.reportPageError(
                  `<${broken["tag"]}> recorded a detail that its verb "${broken["verb"]}" refuses: ${broken["error"]}`,
                );
              const act = one && !fromDraft(event.attempt) && notSent(read, one);
              return {
                accepted: null,
                state: answered.state,
                refusal: `${event.kind === "undo" ? "Undo failed" : event.kind === "action" ? "Not saved" : `${capitalized(kind)} not saved`}${act ? `: ${act.words}` : ""} — ${outcome.refused}`,
              };
            }
            retrying(waits);
            return yield* new DeliveryRetry({});
          });

        const missed = Effect.sync(() => applicationState.miss());

        const retryUntilSettled = (
          entry: Sent,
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
        // leaves when the change is through or refused. Racing the page's state
        // around the retry loop ends delivery as soon as a reading logs the gesture: it
        // interrupts a retry pause, or cancels a POST still in flight, whose answer that
        // reading already supersedes. `raceFirst` lets an unexpected defect fail fast.
        const deliver = (entry: Sent): Effect.Effect<DeliveryResult> =>
          Effect.acquireUseRelease(
            Effect.sync(() => errors.holdingError()),
            (retrying) =>
              Effect.raceFirst(
                firstReading(
                  (get) =>
                    get(runtimeAtoms.unresolved).find(
                      ({ event }) => event.attempt === entry.event.attempt,
                    )?.admitted ?? null,
                ).pipe(Effect.map((accepted): DeliveryResult => ({ accepted }))),
                retryUntilSettled(entry, retrying),
              ),
            (retrying) => Effect.sync(() => retrying(null)),
          );

        // A widget's refusal stands until a later gesture on the same coordinate is answered.
        const refusals = new Map<string | null | undefined, { clear: () => void }>();

        const drainEffect: Effect.Effect<void> = Effect.gen(function* () {
          for (;;) {
            const [attempt] = read(sendingAtom);
            const entry = attempt && waiting.get(attempt);
            if (!entry) break;
            const thing = applicationState.entry(attempt)?.coordinate;
            const { accepted, refusal, state } = yield* deliver(entry);
            refusals.get(thing)?.clear();
            if (accepted) {
              // Forked, so applying the answer's state never holds up the next send, and
              // started here, so `inHand` has that state before `accept` tells anyone the
              // gesture is no longer sending.
              yield* FiberSet.run(
                applications,
                (state ? applyAnswerState(state) : Effect.void).pipe(
                  Effect.andThen(
                    Effect.sync(() => {
                      settleSent(attempt);
                      answer([attempt], accepted);
                    }),
                  ),
                ),
              );
              applicationState.accept(attempt, accepted);
              continue;
            }
            if (state) yield* applyAnswerState(state);
            // What goes down with this gesture, such as a reply to its message, is refused
            // with it.
            const attempts = yield* stateApplication.settle(() => {
              const refused = [attempt, ...applicationState.refuse(attempt)];
              accountRefused(refused);
              return refused;
            });
            // Raised where the script that drew the refusal ends, so its geometry reads the
            // foreground the user will see.
            yield* Effect.callback<void>((resume) =>
              afterScript(() => resume(Effect.void)),
            );
            for (const refusedAttempt of attempts)
              closeRewrite(refusedAttempt, { discard: false });
            const { said, draft, away, press } = keepRefusedWords(attempts, {
              reloading: serverClient.deliveryReloading(),
            });
            // Quick presses on one thing refused together are told once, by the last. A
            // gesture that was never sent was not refused, so it has no error.
            const more = read(runtimeAtoms.unresolved).some(
              ({ coordinate, state }) =>
                thing && coordinate === thing && state === "sending",
            );
            if (refusal && (!more || said || draft)) {
              const words = said ? `${refusal}. ${said}` : refusal;
              const raised = errors.raiseError(words, { draft, away, press });
              if (thing) refusals.set(thing, raised);
            }
            answer(attempts, refusal ? null : undefined);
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
              .postEvent(event)
              .pipe(Effect.orElseSucceed(() => null));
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
          enqueue,
          drain: (sent) => {
            if (
              sent &&
              unreachable() &&
              !drawsReceipt(registry.get(applicationState.atom), sent.event.attempt)
            )
              notifications.notice("Waiting to send");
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

/** Sends the user's acts through `Delivery`'s queue, saying what each did. */
export const sendingLayer = Layer.effect(
  Sending,
  Effect.gen(function* () {
    const delivery = yield* Delivery;
    const errors = yield* Errors;
    const notifications = yield* Notifications;
    const serverClient = yield* ServerClient;
    const send = (event: PendingCommand) => {
      const entry = delivery.enqueue(event);
      if (!entry) {
        errors.raiseError(`Not sent — attempt ${event.attempt} is already in use`);
        return null;
      }
      // The gesture is drawn, and each owner that draws it reports a failed draw of its
      // own. Its answer describes the server's durable decision, so a local announcement
      // failure is reported here rather than turning an accepted gesture into an
      // apparent refusal, and it cannot strand the gesture before transport.
      try {
        // A reaction announces its own emoji and place as it is sent
        // (records/thread/actions.js).
        if (isThreadEvent(entry.event) && !entry.event.emoji)
          notifications.announce("Message added");
        if (entry.event.kind === "edit") notifications.announce("Message edited");
      } catch (error) {
        serverClient.reportPageError(error, "optimistic presentation");
      } finally {
        delivery.drain(entry);
      }
      return entry;
    };
    return { send, post: (event) => send(event)?.answer ?? null };
  }),
);
