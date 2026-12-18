/* The page's ear: the state reads, finite freshness reads that say when to ask, the heartbeat
   that re-applies what the page holds, and the phase the answers leave it in. A
   freshness read also names the reading of the machine's other pages, which it hands to
   their list (live-pages.js, `hearPages`) and never compares with the page's own; a
   look that hears nothing tells the list so too. It names the store and version of
   the user's drafts as well, which records/drafts.js follows the same way (`hearDrafts`).

   `statePhase` distinguishes `waiting`, `ready`, and `offline`. An empty `events` array
   while waiting means the log has not been read; it does not mean there are no comments.
   A restored or newly opened panel shows a loading state until that distinction
   resolves, and the page's general box stays usable throughout.

   A failed fetch is an offline answer: the authored page and local comments remain
   useful, while Decisions await the complete reading their actions need. Fixed status
   chrome reports the loss; a request still in flight remains loading. A read in flight
   waits for its answer, however slow, until a news look fails, the page's sign that the
   server no longer stands behind its reads: every read still out then ends as a lost
   request (`abandonReads`). A hang bound covers what the looks don't
   (`STATE_READ_TIMEOUT_MS`). A successful response with malformed state is not an
   offline answer. A live server's error is no state either, but the status names it as
   the server's fault. Parsing or rendering errors pass to the recovery boundary and
   leave the candidate sequence unresolved; authored content stays readable while
   state-dependent controls remain unavailable. */

import {
  Atom,
  AtomRegistry,
  Cause,
  Context,
  Effect,
  FiberHandle,
  FiberSet,
  HttpClient,
  Layer,
  Schedule,
  Schema,
} from "/vendor/effect-ui.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import { cancelAnimation, nextAnimation } from "../lib/frame-pass.js";
import { Traffic, type TrafficService } from "../transport/traffic.js";
import { ServerClock } from "../state/clock.js";
import { DocumentConfig, type DocumentConfigShape, runtime } from "../state/context.js";
import { readAtom } from "../base/state-atom.js";
import { applicationState, stateApplying } from "../state/semantic-state.js";
import { completeReadingReturn, readingReturn } from "../base/reading-continuity.js";
import { executeHttp } from "../transport/http.js";
import { LivePages } from "./live-pages.js";
import { Drafts } from "../records/drafts.js";
import {
  completeState,
  heldHeaders,
  heldReading,
  ServerClient,
  type ServerClientService,
} from "../transport/server-client.js";
import type { CompletedState, StateResponse } from "../transport/server-client.js";
import { StateApplication } from "./state-application.js";
import type { ServedNewsResponse, ServedState } from "../../types/contract.js";
import type { createVersionController } from "../features/version.js";

const ticksAtom = Atom.make(0).pipe(Atom.keepAlive);

class NewsLookError extends Schema.TaggedError<
  NewsLookError,
  { readonly brand: unique symbol }
>()("NewsLookError", {
  message: Schema.String,
}) {}

export type BufferedRead =
  | { state: CompletedState | null; fault: string | null }
  | { error: unknown };

export type StateFeedOptions = Readonly<{
  invalidateDom: () => Promise<unknown>;
  prepareActivation: ReturnType<typeof createVersionController>["prepareActivation"];
  stateInHand?: () => ServedState | null;
  receiveState?: (state: CompletedState) => Promise<unknown>;
}>;

export type StateFeedService = Readonly<{
  readAndApply: (read?: Promise<BufferedRead>) => Promise<void>;
  startFeed: (
    present: () => void | Promise<unknown>,
    initialRead?: Promise<BufferedRead>,
  ) => void;
  onClockTick: (listener: () => void) => () => void;
}>;

// The answer, decoded, with nothing applied yet: `{state, fault}`, with `state` null
// where nothing answered, and `fault` the live server's words where it answered with
// an error of its own.
//
// Reading and applying are separate acts because the page must stay free to ask again
// while an application is still running. Applying can take arbitrarily long and can be
// held open deliberately — a revision activation runs inside a view transition, which
// waits on a frame and on whatever a module does during one — and an ear that waited
// for that would stop hearing. The page would then go silent for a reason none of its
// news is about, which is a wedge rather than a delay: nothing else would ever ask.
function readStateEffectWith({
  config,
  httpClient,
  serverClient,
  traffic,
  signal,
}: {
  config: DocumentConfigShape;
  httpClient: HttpClient.HttpClient;
  serverClient: ServerClientService;
  traffic: TrafficService;
  signal?: AbortSignal | undefined;
}): Effect.Effect<{ state: CompletedState | null; fault: string | null }, unknown> {
  return Effect.sync(() => traffic.count("asked")).pipe(
    Effect.andThen(
      Effect.gen(function* () {
        if (config.offlineInteractive) {
          const state = yield* config.offlineState.pipe(
            Effect.provideService(HttpClient.HttpClient, httpClient),
          );
          return { state, fault: null };
        }
        const held = heldReading();
        // Coalescing bounds concurrency; this bounds its other dimension. A server that
        // stops answering cannot own the page's single read slot. Network absence is a
        // completed answer so the offline authored page stays honest; malformed JSON or
        // state decoding escapes so the caller retains the recovery boundary.
        const fetched = yield* executeHttp(
          config.pageUrl("api/state"),
          {
            headers: serverClient.layerHeaders(heldHeaders(held)),
            signal: globalThis.AbortSignal.any([
              globalThis.AbortSignal.timeout(STATE_READ_TIMEOUT_MS),
              ...(signal !== undefined ? [signal] : []),
            ]),
          },
          (res) =>
            Effect.gen(function* () {
              if (!serverClient.admitResponse(res))
                return { kind: "done", value: NOTHING } as const;
              // A refusal is not state: the server answers a missing key with error-shaped JSON
              // at 401. A live server refusing the key and a dead one both leave the page
              // unreachable from here; the page status says which, since only the refused key has a
              // recourse the user takes (`runtime.keyRefused`). A gateway answering for a server
              // behind it that isn't there, such as the website's edge while a container starts,
              // is no answer either. Any other failure is the live server's own, which names
              // itself (http.py, `_answer`): the page says that fault rather than calling the
              // server offline, and asks again as it would of an absent one.
              if (!res.ok) {
                if (res.status === 401 || NO_SERVER_BEHIND.has(res.status))
                  return { kind: "done", value: NOTHING } as const;
                const answer = yield* Effect.tryPromise(() => res.json()).pipe(
                  Effect.orElseSucceed(() => null),
                );
                return {
                  kind: "done",
                  value: { state: null, fault: answer?.error ?? `HTTP ${res.status}` },
                } as const;
              }
              // Receiving headers does not complete delivery: the body can still be lost.
              // Keep transport failure separate from parsing a fully delivered answer.
              const text = yield* Effect.tryPromise(() => res.text());
              return { kind: "text", text } as const;
            }),
        ).pipe(
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.orElseSucceed(() => ({ kind: "done", value: NOTHING }) as const),
        );
        if (fetched.kind === "done") return fetched.value;
        return yield* Effect.try({
          try: () => {
            const state: StateResponse = JSON.parse(fetched.text);
            return { state: completeState(state, held), fault: null };
          },
          catch: (error) => error,
        });
      }),
    ),
    // Heard once the read has ended whichever way: the body in hand, or nothing.
    Effect.ensuring(Effect.sync(() => traffic.count("heard"))),
  );
}

// Start the page's first read without leaving a rejection unobserved while widget
// startup continues. The result is still applied through readAndApply, at the boundary
// that has captured the upgraded authored state. A malformed answer therefore remains a
// startup fault; buffering changes when the network work runs, not what its answer
// means. Initial presentation waits for this answer, or its bounded offline result.
export function beginRead(
  ctx: Context.Context<DocumentConfig | HttpClient.HttpClient | ServerClient | Traffic>,
): Promise<BufferedRead> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const httpClient = yield* HttpClient.HttpClient;
      const serverClient = yield* ServerClient;
      const traffic = yield* Traffic;
      return yield* readStateEffectWith({
        config,
        httpClient,
        serverClient,
        traffic,
      });
    }).pipe(
      Effect.provide(ctx),
      Effect.catch((error): Effect.Effect<BufferedRead> => Effect.succeed({ error })),
    ),
  );
}

export type QueuedRead = { kind: "any" } | { kind: "reading"; token: string };

export type ReadSlot =
  | { phase: "idle" }
  | { phase: "in-flight"; queued: QueuedRead | null };

export type Freshness = {
  token: string | null;
  crossed: { held: string | null } | null;
};

export type EarPhase =
  | { phase: "booting" }
  | { phase: "stopped" }
  | {
      phase: "listening";
      freshness: Freshness;
    };

// Coalesce a read request against the single in-flight read slot. An unconditional
// request (`observed === null`) dominates any token-specific queued read.
export function requestRead(
  slot: ReadSlot,
  observed: string | null = null,
): { slot: ReadSlot; startRead: boolean } {
  if (slot.phase === "idle") {
    return { slot: { phase: "in-flight", queued: null }, startRead: true };
  }
  const queued: QueuedRead =
    slot.queued?.kind === "any" || observed === null
      ? { kind: "any" }
      : { kind: "reading", token: observed };
  return { slot: { phase: "in-flight", queued }, startRead: false };
}

// Release the in-flight read slot and decide whether a trailing read should start.
// Drops a token-specific queued read when the page already holds that reading.
export function releaseReadSlot(
  slot: ReadSlot,
  readingInHand: string | null,
): { slot: ReadSlot; startRead: boolean } {
  if (slot.phase === "idle" || slot.queued === null) {
    return { slot: { phase: "idle" }, startRead: false };
  }
  if (slot.queued.kind === "reading" && slot.queued.token === readingInHand) {
    return { slot: { phase: "idle" }, startRead: false };
  }
  return { slot: { phase: "in-flight", queued: null }, startRead: true };
}

// Advance freshness state after a news look observes `observed` while the page holds `held`.
export function observeNews(
  freshness: Freshness,
  observed: string,
  held: string | null,
): { freshness: Freshness; shouldRead: boolean } {
  return {
    freshness: {
      token: observed,
      crossed: observed === held ? null : { held },
    },
    shouldRead: observed !== freshness.token && observed !== held,
  };
}

// Decide what the shared clock tick should run: a state read, a heartbeat, or nothing.
export function nextTickAction({
  readAnswered,
  sessionActive,
  activityDue,
  crossed,
  readingInHand,
  slot,
}: {
  readAnswered: boolean;
  sessionActive: boolean;
  activityDue: boolean;
  crossed: { held: string | null } | null;
  readingInHand: string | null;
  slot: ReadSlot;
}): "read" | "heartbeat" | "none" {
  const asks =
    !readAnswered ||
    (sessionActive &&
      (activityDue || (crossed !== null && crossed.held === readingInHand)));
  if (asks && slot.phase === "idle") return "read";
  if (readAnswered) return "heartbeat";
  return "none";
}

export class StateFeed extends Context.Service<StateFeed, StateFeedService>()(
  "leaf/StateFeed",
) {
  static readonly layer = (options: StateFeedOptions) =>
    Layer.effect(
      StateFeed,
      Effect.gen(function* () {
        const config = yield* DocumentConfig;
        const httpClient = yield* HttpClient.HttpClient;
        const registry = yield* AtomRegistry.AtomRegistry;
        const serverClock = yield* ServerClock;
        const traffic = yield* Traffic;
        const serverClient = yield* ServerClient;
        const livePages = yield* LivePages;
        const drafts = yield* Drafts;
        const stateApplication = yield* StateApplication;
        const runReadHandle = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
          Effect.map(unhandledRunner),
        );
        const runEar = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
          Effect.map(unhandledRunner),
        );
        const runClock = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
          Effect.map(unhandledRunner),
        );
        const runHttpPromise = yield* FiberSet.makeRuntimePromise();

        const stateInHand =
          options.stateInHand ?? (() => stateApplication.stateInHand());
        const receiveState = options.receiveState ?? stateApplication.receiveState;
        const { invalidateDom, prepareActivation } = options;

        const cleanups: Array<() => void> = [];
        let disposed = false;
        let readAnswered = false;
        // What every state read started by this feed listens to besides its own bound.
        let abandonment = new AbortController();
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            disposed = true;
            abandonment.abort();
            for (const stop of cleanups.splice(0)) stop();
          }),
        );

        const readStateNow = (signal?: AbortSignal | undefined) =>
          readStateEffectWith({
            config,
            httpClient,
            serverClient,
            traffic,
            signal,
          });

        const buffer = (abandonSignal?: AbortSignal): Promise<BufferedRead> =>
          runHttpPromise(
            readStateNow(abandonSignal).pipe(
              Effect.map((answer): BufferedRead => answer),
              Effect.catch((error): Effect.Effect<BufferedRead> =>
                Effect.succeed({ error }),
              ),
            ),
          );

        // End every state read in flight as a lost request, and give later reads a fresh
        // signal so status reflects unreachable and the read slot releases immediately.
        const abandonReads = () => {
          abandonment.abort();
          abandonment = new AbortController();
        };
        // What the page has adopted or has in hand, and so needs no read for.
        const readingInHand = () => stateInHand()?.reading ?? null;

        // A read that did not land: the page asks again on the next tick and says why. A fault
        // its producer already reported (a paint, a state application) is reported once.
        function failed(error: unknown) {
          readAnswered = false;
          serverClient.reportCarried(error, `read failed`);
          applicationState.setReach({ reach: "broken" });
        }

        // The clock has no state to replay; time-dependent paints remember their own
        // displayed readings.
        async function tick() {
          if (readAtom(stateApplying.atom)) return;
          // A repaint through a reading paint has already reported its own failure.
          serverClock.tickClock(serverClient.reportCarried);
          if (readAtom(stateApplying.atom)) return;
          registry.update(ticksAtom, (n) => n + 1);
        }

        // What the page does with an answer that brought no state, and the server's `fault`
        // where it said why.
        async function readNothing(fault: string | null = null) {
          readAnswered = false;
          if (runtime.statePhase === "waiting") applicationState.setPhase("offline");
          if (fault !== null) applicationState.setReach({ reach: "faulted", fault });
          else
            applicationState.setReach({
              reach: runtime.keyRefused ? "refused" : "unreachable",
            });
          await invalidateDom();
          await tick();
        }

        // A read and its application together, for the callers that want to be told when the
        // page has taken the answer in: the buffered first read, and a revision
        // activation, which asks for the state it is about to show.
        async function readAndApply(
          read: Promise<BufferedRead> = buffer(abandonment.signal),
        ) {
          const answer = await read;
          if ("error" in answer) throw answer.error;
          const { state, fault } = answer;
          if (!state) {
            await readNothing(fault);
            return;
          }
          await receiveState(state);
          readAnswered = true;
        }

        async function heartbeat() {
          if (readAtom(stateApplying.atom)) return;
          try {
            if (
              runtime.statePhase === "ready" &&
              runtime.state &&
              !runtime.showsActive
            ) {
              const activation = await prepareActivation(runtime.state);
              if (activation?.activates()) await receiveState(runtime.state);
            }
            await tick();
          } catch (error) {
            readAnswered = false;
            serverClient.reportCarried(error, `tick failed`);
          }
        }

        function startFeed(
          present: () => void | Promise<unknown>,
          initialRead: Promise<BufferedRead> = buffer(),
        ) {
          if (disposed) return;
          // Upgrade has already opened reading and commenting. Authoritative presentation
          // waits for an actual answer; elapsed time cannot turn an unanswered read offline.
          const readAndPresent = async () => {
            try {
              await readAndApply(initialRead);
            } catch (error) {
              failed(error);
              return;
            } finally {
              releaseSlot();
            }
            if (disposed) return;
            try {
              await present();
            } catch (error) {
              failed(error);
            }
          };
          // What the page does when a freshness look says it has moved. State application remains
          // independent — see readStateEffectWith — but the network side admits only one read at a time.
          // The page can move several times while a container is still answering the first
          // read; those wake-ups mean "read again afterwards", not "open another socket". One
          // trailing read therefore absorbs the whole burst and keeps reads from queueing behind
          // the page transaction they are trying to observe.
          //
          // Presentation is chained onto application because it is a fact about applied state:
          // a page whose first answer did not present must still present on a later one. An
          // answer with nothing in it — an unreachable server, a refused key, a layer that has
          // moved on and is reloading — still presents, since the authored page under an
          // unreachable server is a page, and saying so is the page status's job.
          // The buffered first read is already out, so the slot starts in-flight: a tick or a
          // freshness answer arriving while it is still unanswered queues a trailing read behind
          // it instead of opening a second one alongside.
          let slot: ReadSlot = { phase: "in-flight", queued: null };
          let applyingReads = 0;
          // Give the read slot back, and start the trailing read a tick or freshness answer
          // queued behind the read that held it, unless the answer that read just handed in
          // is the reading the look heard of. A read that began before a save can wait out
          // the save's activation and answer with its revision.
          const releaseSlot = () => {
            if (disposed) return;
            const next = releaseReadSlot(slot, readingInHand());
            slot = next.slot;
            if (next.startRead) runReadLoop();
          };
          // Nothing is being read or applied: what the page shows is the latest it holds.
          // The reading's own completions below ask less, since a newer read still in flight
          // would otherwise hold a return open for as long as that read takes.
          const feedQuiet = () =>
            slot.phase === "idle" && !applyingReads && !readAtom(stateApplying.atom);
          const runReadLoop = () => {
            if (disposed) return;
            runReadHandle(
              Effect.gen(function* () {
                for (;;) {
                  const returned = readingReturn();
                  const outcome = yield* readStateNow(abandonment.signal).pipe(
                    Effect.map((answer) => ({ ok: true as const, answer })),
                    Effect.catch((error) =>
                      Effect.succeed({ ok: false as const, error }),
                    ),
                  );
                  if (!outcome.ok) {
                    failed(outcome.error);
                  } else if (outcome.answer.state) {
                    const { state } = outcome.answer;
                    applyingReads += 1;
                    void receiveState(state)
                      .then(
                        async () => {
                          readAnswered = true;
                          // receiveState waits for document proof and any invalidation
                          // queued behind it. present alone only stamps first startup.
                          await present();
                          // An overtaken candidate may fulfill before the newer candidate
                          // finishes preparing or painting. Only the last applying read
                          // can restore protection; otherwise the freshness look closes it.
                          if (applyingReads === 1 && !readAtom(stateApplying.atom))
                            completeReadingReturn(returned);
                        },
                        async (error) => {
                          failed(error);
                          await present();
                        },
                      )
                      // Presentation's own fault is reported as its own: the read behind it
                      // stands, and the tick retries the presentation rather than the read.
                      .catch((error) => {
                        serverClient.reportCarried(error, `presentation failed`);
                      })
                      .finally(() => {
                        applyingReads -= 1;
                      });
                  } else {
                    void readNothing(outcome.answer.fault)
                      .then(async () => {
                        await present();
                        if (!applyingReads && !readAtom(stateApplying.atom))
                          completeReadingReturn(returned);
                      })
                      .catch(failed);
                  }
                  const next = releaseReadSlot(slot, readingInHand());
                  slot = next.slot;
                  if (!next.startRead) break;
                }
              }).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    if (slot.phase !== "idle") slot = { phase: "idle" };
                  }),
                ),
              ),
            );
          };
          /** @param observed the news that asks, if a look heard it */
          const item = (observed: string | null = null) => {
            if (disposed) return;
            const next = requestRead(slot, observed);
            slot = next.slot;
            if (next.startRead) runReadLoop();
          };
          // Each visible document asks for a cheap reading, never holding a connection
          // between looks. State still travels through the coalesced read above, and an
          // unchanged token does not replay or repaint the page. The news request is also
          // this document's visible-page lease; hidden documents cancel it and stop asking,
          // and a page in a hidden frame stops asking too (`drawn`).
          const pageIsVisible = () => document.visibilityState !== "hidden";
          let ear: EarPhase = { phase: "booting" };
          const stopListening = () => {
            if (ear.phase !== "listening") return;
            ear = { phase: "stopped" };
            runEar(Effect.void);
          };
          const listen = () => {
            if (
              disposed ||
              ear.phase !== "stopped" ||
              !pageIsVisible() ||
              !serverClient.sessionIsActive()
            )
              return;
            const state: { freshness: Freshness } = {
              freshness: { token: null, crossed: null },
            };
            // Interrupting the fiber aborts any in-flight look before `admitResponse`, cancels
            // its sleep, and skips the failure handler, so hiding the tab never mutates
            // session state, abandons reads, or reschedules.
            const lookOnce: Effect.Effect<number> = Effect.gen(function* () {
              const returned = readingReturn();
              const {
                reading: observed,
                pages,
                drafts: draftsNews,
              }: ServedNewsResponse = yield* executeHttp(
                config.pageUrl("api/news"),
                {
                  headers: serverClient.layerHeaders(),
                  signal: globalThis.AbortSignal.timeout(NEWS_TIMEOUT_MS),
                },
                (response) =>
                  Effect.gen(function* () {
                    const admitted = yield* Effect.try(() =>
                      serverClient.admitResponse(response),
                    );
                    if (!admitted)
                      return yield* new NewsLookError({
                        message: "news belongs to another delivery",
                      });
                    if (!response.ok)
                      return yield* new NewsLookError({
                        message: `news returned HTTP ${response.status}`,
                      });
                    return (yield* Effect.tryPromise(() =>
                      response.json(),
                    )) as ServedNewsResponse;
                  }),
              ).pipe(Effect.provideService(HttpClient.HttpClient, httpClient));
              const needsReturnPresentation = yield* Effect.try(() => {
                // The machine's other pages, and the user's drafts, each followed on its own.
                livePages.hearPages(pages);
                drafts.hearDrafts(draftsNews);
                const held = readingInHand();
                const next = observeNews(state.freshness, observed, held);
                state.freshness = next.freshness;
                if (next.shouldRead) {
                  item(observed);
                  return false;
                }
                return returned !== null && observed === runtime.reading && feedQuiet();
              });
              if (needsReturnPresentation) {
                // There is no newer state to ask for. Still present what this tab
                // held before the absence, then protect its new baseline again.
                yield* Effect.tryPromise(() => invalidateDom());
                yield* Effect.tryPromise(() => Promise.resolve(present()));
                yield* Effect.try(() => {
                  if (feedQuiet()) completeReadingReturn(returned);
                });
              }
              return LOOK_MS;
            }).pipe(
              Effect.catch(() =>
                Effect.sync(() => {
                  abandonReads();
                  // A look that heard nothing ends the list's read still out too.
                  livePages.hearPages(undefined);
                  item();
                  return TICK_MS;
                }),
              ),
            );
            const entry: Extract<EarPhase, { phase: "listening" }> = {
              phase: "listening",
              get freshness() {
                return state.freshness;
              },
            };
            ear = entry;
            runEar(
              Effect.gen(function* () {
                while (true) {
                  yield* drawn;
                  const delay = yield* lookOnce;
                  yield* Effect.sleep(delay);
                }
              }).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    if (ear === entry) ear = { phase: "stopped" };
                  }),
                ),
              ),
            );
          };
          const onVisibility = () => {
            if (!pageIsVisible()) {
              stopListening();
              return;
            }
            const returned = readingReturn();
            // The clock stood still while the page was hidden, so it reads the time again
            // before the return presents anything that says an age.
            serverClock.tickClock(serverClient.reportCarried);
            // Revealing cached news needs no network round trip. A live page keeps
            // continuity interrupted until its freshness/state answer is presented;
            // offline pages already have their complete reading.
            void invalidateDom()
              .then(present)
              .then(() => {
                if (config.offlineInteractive || !serverClient.sessionIsActive())
                  completeReadingReturn(returned);
              })
              .catch((error) =>
                serverClient.reportCarried(error, `return presentation failed`),
              );
            listen();
          };
          document.addEventListener("visibilitychange", onVisibility);
          cleanups.push(() =>
            document.removeEventListener("visibilitychange", onVisibility),
          );
          cleanups.push(serverClient.onSessionActive(listen));
          // The ear opens after the first answer or startup fault. A successful read holds
          // a freshness token, so an unchanged page is not asked for twice; a failed read
          // releases its slot for recovery on the shared clock.
          const initialPresentation = readAndPresent();
          if (config.offlineInteractive) return;
          void initialPresentation.finally(() => {
            if (disposed) return;
            ear = { phase: "stopped" };
            // One shared clock serves temporal paint, deferred work, and failed reads.
            const runClockTick = Effect.sync(() => {
              if (!pageIsVisible()) return;
              // Ask again after a read that failed, when the state in hand says its
              // activity has come due, or when the last look heard the news name a
              // reading other than the one the page still has in hand: a state read
              // crossed a short-lived process lease the news never named, or the page
              // dropped an answer it could not adopt. Repair each on this clock rather
              // than repeating state at every look. A read in flight, or an answer handed
              // in since that look, settles it instead, and if it fails the next tick asks.
              const action = nextTickAction({
                readAnswered,
                sessionActive: serverClient.sessionIsActive(),
                activityDue: serverClock.activityTransitionDue(stateInHand()),
                crossed: ear.phase === "listening" ? ear.freshness.crossed : null,
                readingInHand: readingInHand(),
                slot,
              });
              if (action === "read") void item();
              else if (action === "heartbeat") void heartbeat();
              // A presentation that failed is retried here as the poll retried it, since
              // a quiet page may see no read to chain it onto.
              void present();
            }).pipe(
              Effect.catchCauseIf(
                (cause) => !Cause.hasInterruptsOnly(cause),
                (cause) =>
                  Effect.sync(() =>
                    serverClient.reportCarried(Cause.squash(cause), "tick failed"),
                  ),
              ),
            );
            runClock(
              Effect.schedule(runClockTick, Schedule.spaced(TICK_MS)).pipe(
                Effect.asVoid,
              ),
            );
            listen();
          });
        }

        return {
          readAndApply,
          startFeed,
          onClockTick: (listener) =>
            registry.subscribe(ticksAtom, () => {
              try {
                listener();
              } catch (error) {
                serverClient.reportCarried(error, "Clock listener failed");
              }
            }),
        };
      }),
    );
}

// How often the page refreshes display ages and checks the server-projected activity's
// next transition. The browser decides only when to ask; the returned projection decides
// what the agent is doing.
const TICK_MS = 2000;

// Visible pages check a cheap reading four times per second. Each finite response
// leaves the origin's HTTP slots free. Each completed check waits 250 ms before
// the next; request duration adds to the interval. Quiet checks do not rebuild.
const LOOK_MS = 250;

// A page whose host hides its frame still reads as visible, and a host at another port
// hides the frame element from it too (base/frame-visibility.ts). Chromium and Firefox
// run no animation frames in such a frame while it is hidden, so a framed page waits for
// one before each look: it stops looking while hidden and looks as soon as it shows.
// Safari keeps running them, so there a hidden page keeps looking.
const drawn: Effect.Effect<void> =
  window.parent === window
    ? Effect.void
    : Effect.callback((resume) => {
        const frame = nextAnimation(() => resume(Effect.void));
        return Effect.sync(() => cancelAnimation(frame));
      });

// How long a state read may go unanswered before it ends on time alone, as a completed
// offline answer that releases the slot for a retry. While the page looks for news, a
// failed look ends a read first, so this bound decides only for a read that hangs while
// the looks are answered, and for reads no look stands beside: the first, since the
// looks begin once it presents, and a read out while the page isn't looking, because it
// is hidden or a passive leaf.page session. The first read sets the value: the interface
// is usable at upgrade while it finishes, so its network slot is bounded outside the
// hosted deploy gate's 120-second revision wait, rather than aborting a live
// container's answer while the gate is still waiting for it.
const STATE_READ_TIMEOUT_MS = 120_000;

// How long a news look may go unanswered. A dead server fails the next look at once and
// a hung one fails it here; either failure abandons every state read in flight, so the
// page says it is offline on a user's timescale while a slow, live server's read goes on.
const NEWS_TIMEOUT_MS = 10_000;

// A read nothing answered.
const NOTHING = Object.freeze({ state: null, fault: null });

// Statuses a gateway sends when no server stands behind it.
const NO_SERVER_BEHIND = new Set([502, 503, 504]);
