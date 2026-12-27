/* Prepare asynchronously, adopt one semantic root synchronously, and let the page draw
   it.

   Complete readings are ordered by transaction time, event sequence, and active
   revision. Preparation may overlap; the adoption boundary judges the candidate
   again and folds it with the latest local attempts. Adoption publishes the reading, and
   each surface draws it from there, in the document's root's flush, which holds the
   user's place across what it draws (readings/user-place.js, `ReadingPlace`). So
   nothing here names a renderer or waits for one, and accepted truth never rolls back
   when a view fails. A revision's install
   returns its immutable document capture, the draw that follows adoption, and a
   mechanical landing, which follows the draw and the optional interface installation;
   declining stale focus never retracts accepted truth. The reading's data reaches its
   widgets as it is adopted, so they draw once, and the gestures it logs are accounted
   (`accountPending`) once it is applied. */
import {
  AtomRegistry,
  Cause,
  Context,
  Effect,
  Layer,
  Schema,
  Semaphore,
} from "/vendor/effect-ui.js";
import { applicationState, stateApplying } from "../state/semantic-state.js";
import { runtime } from "../state/context.js";
import { ServerClient, type CompletedState } from "../transport/server-client.js";
import { afterOwedFrame } from "../base/rendering.js";
import { Traffic } from "../transport/traffic.js";
import { ServerClock } from "../state/clock.js";
import { Notifications } from "../transport/notifications.js";
import { markStateApplied, announcePageInterface } from "../readings/presentation.js";
import {
  authoredChange,
  prepareAuthoredMessage,
  type MessagePreparation,
  messageText,
} from "../records/thread/messages.js";
import { acceptData, deliverData } from "./data.js";
import {
  newsMoment,
  observeSemanticNews,
  semanticNewsReading,
  semanticNewsWords,
} from "./semantic-news.js";
import type { CapturedBody } from "../state/thread/model.js";
import { Versions } from "../features/version.js";
import type { Event } from "../../types/domain.js";
import type { ObservedNews } from "./semantic-news.js";

// A message's captured words: an authored message's are its prepared wording's, and any
// other's its words as a label reads them, each with the content version they were read from.
const capturedBody = (body: CapturedBody, version: string | undefined): CapturedBody =>
  version === undefined ? body : { ...body, version };

// The map a reading writes: the prior document's copied on the reading's first change
// to it, and that copy after, so a reading that changes nothing keeps the prior map.
const writable = <K, V>(map: ReadonlyMap<K, V>, prior: ReadonlyMap<K, V>) =>
  map === prior ? new Map(map) : (map as Map<K, V>);

class StateApplicationError extends Schema.TaggedError<
  StateApplicationError,
  { readonly brand: unique symbol }
>()("StateApplicationError", {
  message: Schema.String,
}) {}

export type StateApplicationOptions = Readonly<{
  accountPending: (events: readonly Event[]) => void;
}>;

export type StateApplicationService = Readonly<{
  stateInHand: () => CompletedState | null;
  receiveState: (state: CompletedState) => Effect.Effect<void, unknown>;
  settle: <A>(commit: () => A) => Effect.Effect<A>;
}>;

export class StateApplication extends Context.Service<
  StateApplication,
  StateApplicationService
>()("leaf/StateApplication") {
  static readonly layer = ({ accountPending }: StateApplicationOptions) =>
    Layer.effect(
      StateApplication,
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const versions = yield* Versions;
        const serverClock = yield* ServerClock;
        const notifications = yield* Notifications;
        const traffic = yield* Traffic;
        const serverClient = yield* ServerClient;

        let observedNews: ObservedNews | null = null;
        const admission = Semaphore.makeUnsafe(1);
        // Every answer handed in through any door, a state read or a gesture's POST, while
        // it is still being prepared or applied. Until one is adopted or dropped,
        // `runtime.state` is the state before it, so whoever asks what the page already
        // has asks `stateInHand`.
        const inHand = new Set<CompletedState>();

        const settle = <A>(commit: () => A): Effect.Effect<A> =>
          admission.withPermit(Effect.sync(commit));

        // The newest state, by when the server took it, of those the page has adopted or
        // has in hand.
        function stateInHand() {
          let newest = runtime.state;
          for (const state of inHand)
            if (!newest || state.taken > newest.taken) newest = state;
          return newest;
        }

        const applyState = (state: CompletedState): Effect.Effect<void, unknown> =>
          Effect.gen(function* () {
            if (!serverClient.sameLayer(state.layer.identity)) return;
            // Data is ordered by when the server took the reading, even in a crossed older log read.
            const dataChanged = acceptData(state.data, state.taken);
            const deliverChangedData = () => {
              if (dataChanged) deliverData();
            };
            if (applicationState.overtaken(state)) {
              deliverChangedData();
              return;
            }

            // Every view holds the same messages, read under its own registry; the active
            // one is always served.
            const activeView = state.browser.views[state.active.revision];
            if (!activeView)
              return yield* new StateApplicationError({
                message: `State has no view for active revision ${state.active.revision}`,
              });
            const threads = activeView.thread.threads;
            const preparedMessages: MessagePreparation[] = [];
            const bodies = new Map<string, Map<string, CapturedBody>>();
            for (const thread of threads) {
              const messages = new Map<string, CapturedBody>();
              bodies.set(thread.id, messages);
              for (const message of thread.msgs) {
                const prepared =
                  "html" in message ? prepareAuthoredMessage(message, thread.id) : null;
                preparedMessages.push({ message, prepared });
                messages.set(
                  message.id,
                  capturedBody(
                    prepared?.body ?? { text: messageText(message) },
                    message.content_version,
                  ),
                );
              }
            }
            const admit = yield* versions.prepareActivation(state);

            yield* admission.withPermit(
              Effect.gen(function* () {
                // A reading that arrives while a gesture of the user's is unresolved, before the
                // frame painting what the gesture drew, waits for that frame, so the gesture's own
                // result paints before the reading's work (base/rendering.js, `afterOwedFrame`). With no
                // gesture in flight, as while the page loads, nothing on screen is owed first.
                if (registry.get(applicationState.atom).unresolved.length)
                  yield* Effect.promise(() => afterOwedFrame());
                // Whether a newer revision installs now is asked here. An installation edits
                // the user's document and there is no putting it back, so the answer that would
                // follow it is judged first, against the revision the install would leave showing.
                // A candidate that could not be adopted, overtaken by a newer reading included, is
                // dropped here, with the page still whole.
                const admitted = admit?.() ?? null;
                if (!applicationState.canAdopt(state, admitted?.revision ?? null)) {
                  deliverChangedData();
                  return;
                }
                // Once installation begins, the document may change and must finish adopting,
                // drawing, and landing without interruption (reloadInto marks its own wait
                // interruptible so closing the document scope does not hang).
                yield* Effect.uninterruptible(
                  Effect.gen(function* () {
                    // A reload never returns to install this candidate in the old realm. A patch
                    // does: it captures the document the revision leaves, adoption makes that document
                    // and the state that speaks for it current in one reading, and only then does the
                    // patch draw the revision, so what it inserts draws once, from that reading.
                    const installed = admitted ? yield* admitted.install : null;
                    const prior =
                      installed?.document ??
                      registry.get(applicationState.atom).document;
                    // Each message's widgets as this reading's wording authors them: an edit's
                    // wording replaces what the wording before it captured, and the ids that wording
                    // held and this one doesn't leave (messages.js, `authoredChange`).
                    const authoredChanges = authoredChange(preparedMessages);
                    let authored = prior.authored;
                    let descriptors = prior.descriptors;
                    for (const id of authoredChanges.retired) {
                      if (!authored.has(id) && !descriptors.has(id)) continue;
                      (authored = writable(authored, prior.authored)).delete(id);
                      (descriptors = writable(descriptors, prior.descriptors)).delete(
                        id,
                      );
                    }
                    for (const { prepared } of preparedMessages) {
                      if (!prepared) continue;
                      for (const [id, baseline] of prepared.authored) {
                        if (authored.get(id) === baseline) continue;
                        (authored = writable(authored, prior.authored)).set(
                          id,
                          baseline,
                        );
                      }
                      for (const [id, descriptor] of prepared.descriptors) {
                        if (descriptors.get(id) === descriptor) continue;
                        (descriptors = writable(descriptors, prior.descriptors)).set(
                          id,
                          descriptor,
                        );
                      }
                    }
                    const documentCapture = {
                      ...prior,
                      authored,
                      descriptors,
                      messageBodies: bodies,
                    };
                    const drawn = registry.get(applicationState.atom).effective
                      .work_lists.questions;
                    // The application stands before adoption publishes its reading, so no reader sees
                    // the reading adopted while nothing applies it.
                    yield* Effect.acquireUseRelease(
                      Effect.sync(() => {
                        stateApplying.now = true;
                      }),
                      () =>
                        Effect.gen(function* () {
                          // Adoption, data delivery, authored-message commit, and clock observation
                          // stay in one synchronous stretch so no reader sees half of the commit.
                          if (!applicationState.adopt(state, documentCapture)) {
                            stateApplying.now = false;
                            deliverChangedData();
                            return;
                          }
                          deliverData();
                          authoredChanges.commit();
                          serverClock.observeServerNow(
                            state.now,
                            serverClient.reportCarried,
                          );
                          // Page scripts and widgets rebind to the installed revision when
                          // `lf-page-interface` fires, and the revision's mechanical landing follows its
                          // draw and reports its own failures; it cannot turn accepted truth into a
                          // refusal or strand the receipts below.
                          if (installed) {
                            yield* installed.draw;
                            announcePageInterface();
                            yield* installed.land;
                          }
                          markStateApplied(state);
                          accountPending(state.events);
                          // Only the accepted candidate this application adopted can establish news.
                          const { observed, news } = observeSemanticNews(
                            observedNews,
                            semanticNewsReading(registry.get(applicationState.atom)),
                            drawn,
                          );
                          observedNews = observed;
                          if (news.length)
                            notifications.announce(semanticNewsWords(news));
                          const moment = newsMoment(news);
                          if (moment) notifications.gesture(moment);
                        }),
                      () =>
                        Effect.sync(() => {
                          stateApplying.now = false;
                        }),
                    ).pipe(
                      Effect.tapCauseIf(
                        (cause) => !Cause.hasInterruptsOnly(cause),
                        (cause) =>
                          Effect.sync(() =>
                            serverClient.reportCarried(
                              Cause.squash(cause),
                              `State presentation failed`,
                            ),
                          ),
                      ),
                    );
                  }),
                );
              }),
            );
          });

        const receiveState = (state: CompletedState): Effect.Effect<void, unknown> =>
          Effect.acquireUseRelease(
            Effect.sync(() => {
              inHand.add(state);
              traffic.count("received");
            }),
            () => applyState(state),
            () =>
              Effect.sync(() => {
                inHand.delete(state);
                traffic.count("applied");
              }),
          );

        return {
          stateInHand,
          receiveState,
          settle,
        };
      }),
    );
}
