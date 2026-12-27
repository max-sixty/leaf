/* The page's ear: the state reads, the news stream that says when to ask, the clock
   whose tick moves what the page says by the time, and how the server answered the
   latest read. The news also names the store and version of the user's drafts, which
   the ear hands to records/drafts.js (`hearDrafts`) and never compares with the page's
   own reading.

   The page's first answer is the one its document carries (`documentRead`), which the
   feed applies before the document's root draws (document-root.js, `mountDocument`), so
   every view draws from a reading and every later answer replaces one. A page whose
   first answer brings no reading draws as authored until one arrives. The feed reads and
   applies and calls into nothing that presents.

   A failed fetch leaves the reading the page holds standing, and fixed status chrome
   reports the loss (`reach`). A request in
   flight waits for its answer, however slow, until the news stream fails
   (transport/server-client.js, `whileAnswering`). A successful response with malformed
   state is no lost request. A live server's error is no state either, but the status
   names it as the server's fault. Parsing or rendering errors pass to the recovery
   boundary and leave the candidate sequence unresolved. */

import {
  Atom,
  AtomRegistry,
  Cause,
  Context,
  Effect,
  FiberHandle,
  FiberSet,
  Layer,
  Schedule,
  Schema,
  Sse,
  Stream,
} from "/vendor/effect-ui.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import { inSample } from "../base/sample-port.js";
import { Traffic } from "../transport/traffic.js";
import { ServerClock } from "../state/clock.js";
import { DocumentConfig, runtime } from "../state/context.js";
import {
  applicationState,
  sendingAtom,
  stateApplying,
} from "../state/semantic-state.js";
import { completeReadingReturn, readingReturn } from "../base/reading-continuity.js";
import { executeHttp, streamHttp } from "../transport/http.js";
import { Drafts } from "../records/drafts.js";
import {
  completeState,
  heldHeaders,
  heldReading,
  LayerRefused,
  ServerClient,
} from "../transport/server-client.js";
import type { CompletedState, StateResponse } from "../transport/server-client.js";
import { StateApplication } from "./state-application.js";
import { Versions } from "../features/version.js";
import { followsPages, hearPages, onFollowChange } from "./live-pages.js";
import type { ServedNewsEvent, ServedPagesEvent } from "../../types/contract.js";

const ticksAtom = Atom.make(0).pipe(Atom.keepAlive);

class NewsError extends Schema.TaggedError<
  NewsError,
  { readonly brand: unique symbol }
>()("NewsError", {
  message: Schema.String,
}) {}

class StateFeedError extends Schema.TaggedError<
  StateFeedError,
  { readonly brand: unique symbol }
>()("StateFeedError", {
  message: Schema.String,
}) {}

export type StateRead = Readonly<{
  state: CompletedState | null;
  fault: string | null;
}>;

export type StateFeedService = Readonly<{
  startFeed: (firstRead: StateRead) => Effect.Effect<void, unknown>;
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
export const readState: Effect.Effect<
  StateRead,
  unknown,
  DocumentConfig | ServerClient | Traffic
> = Effect.gen(function* () {
  const config = yield* DocumentConfig;
  const serverClient = yield* ServerClient;
  const traffic = yield* Traffic;
  return yield* Effect.sync(() => traffic.count("asked")).pipe(
    Effect.andThen(
      Effect.gen(function* () {
        const held = heldReading();
        // Coalescing bounds concurrency; this bounds its other dimension. A server that
        // stops answering cannot own the page's single read slot. Network absence is a
        // completed answer so the offline authored page stays honest; malformed JSON or
        // state decoding escapes so the caller retains the recovery boundary.
        const fetched = yield* executeHttp(
          config.pageUrl("api/state"),
          {
            // While Chrome restores a tab it answers any other cache mode from its disk,
            // which would draw questions answered since as open, for the user to answer
            // over.
            cache: "no-store",
            headers: serverClient.documentHeaders(heldHeaders(held)),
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
              // itself (server/serving/page-server.ts): the page says that fault rather
              // than calling the server offline, and asks again as it would of an
              // absent one.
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
          serverClient.whileAnswering,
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
});

// Whether the browser drew the document from its own store, sent again or only asked
// after. A document it asked after counts some bytes, and WebKit counts none for a
// sandboxed sample's fresh one, so the count serves only a browser that doesn't say.
const fromStore = (load: PerformanceNavigationTiming) =>
  load.deliveryType === undefined
    ? load.transferSize === 0
    : load.deliveryType === "cache";

// The page's first answer: the state answer the document carries, a reading or the
// fault the server met taking one, which the server that served it wrote as it served it
// (`data-lf-first-answer`, `http.PageEndpoint.serve_document`), or an export's reading.
// It goes through the gate every answer passes (`admitResponse`) and completes as a
// fetched answer would. The element goes once read, so the page holds the reading once.
//
// The page asks for its answer instead, before it draws, where the one it carries can be
// from before what the user did since, and would draw their answered questions as open.
// That is so of a document the browser loads from its own store, as Chrome does on
// restoring a tab, server or none, or on Back without the back/forward cache. It is so
// too of a release's document whose answer names no release: leaf.page's edge names it as
// it gives the answer its time, which an edge from before documents carried one, as after
// a rollback, does not.
export const documentRead: Effect.Effect<
  StateRead,
  unknown,
  DocumentConfig | ServerClient | Traffic
> = Effect.gen(function* () {
  const config = yield* DocumentConfig;
  if (config.offlineInteractive) return { state: config.offlineState, fault: null };
  const { answer, body } = yield* Effect.try({
    try: () => {
      const carried = document.querySelector<HTMLScriptElement>(
        'script[type="application/json"][data-lf-runtime][data-lf-first-answer]',
      );
      if (!carried) throw new Error("the page's document carries no state answer");
      carried.remove();
      const { status, headers, body } = JSON.parse(carried.textContent ?? "");
      return { answer: new Response(null, { status, headers }), body };
    },
    catch: (error) => error,
  });
  const [load] = performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  if (
    (load && fromStore(load)) ||
    (config.delivery.release && !answer.headers.has("Leaf-Release"))
  )
    return yield* readState;
  const serverClient = yield* ServerClient;
  return yield* Effect.try({
    try: () => {
      if (!serverClient.admitResponse(answer)) return NOTHING;
      if (!answer.ok) return { state: null, fault: body.error };
      return {
        state: completeState(body as StateResponse, heldReading()),
        fault: null,
      };
    },
    catch: (error) => error,
  });
});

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

// Advance freshness state after the news names `observed` while the page holds `held`.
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

// Decide what the shared clock tick should run: a state read, the clock's tick, or
// nothing.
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
}): "read" | "tick" | "none" {
  const asks =
    !readAnswered ||
    (sessionActive &&
      (activityDue || (crossed !== null && crossed.held === readingInHand)));
  if (asks && slot.phase === "idle") return "read";
  if (readAnswered) return "tick";
  return "none";
}

export class StateFeed extends Context.Service<StateFeed, StateFeedService>()(
  "leaf/StateFeed",
) {
  static readonly layer = Layer.effect(
    StateFeed,
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const registry = yield* AtomRegistry.AtomRegistry;
      const serverClock = yield* ServerClock;
      const serverClient = yield* ServerClient;
      const services = yield* Effect.context<DocumentConfig | ServerClient | Traffic>();
      const drafts = yield* Drafts;
      const stateApplication = yield* StateApplication;
      const versions = yield* Versions;
      const applications = yield* FiberSet.make();
      const runReadHandle = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );
      const runEar = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );
      const runClock = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );
      const runRereads = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );

      const cleanups: Array<() => void> = [];
      let disposed = false;
      let readAnswered = false;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          disposed = true;
          for (const stop of cleanups.splice(0)) stop();
        }),
      );

      // What the page has adopted or has in hand, and so needs no read for.
      const readingInHand = () => stateApplication.stateInHand()?.reading ?? null;

      // A read that did not land: the page asks again on the next tick and says why. A fault
      // its producer already reported (a paint, a state application) is reported once.
      function failed(error: unknown) {
        readAnswered = false;
        serverClient.reportCarried(error, `read failed`);
        applicationState.setReach({ reach: "broken" });
      }

      // The clock has no state to replay; time-dependent paints remember their own
      // displayed readings.
      function tick() {
        if (stateApplying.now) return;
        // A repaint through a reading paint has already reported its own failure.
        serverClock.tickClock(serverClient.reportCarried);
        if (stateApplying.now) return;
        registry.update(ticksAtom, (n) => n + 1);
      }

      // What the page does with an answer that brought no state, and the server's `fault`
      // where it said why.
      function readNothing(fault: string | null = null) {
        readAnswered = false;
        if (fault !== null) applicationState.setReach({ reach: "faulted", fault });
        else
          applicationState.setReach({
            reach: runtime.keyRefused ? "refused" : "unreachable",
          });
        tick();
      }

      // Applies the page's first answer and then starts the news and the clock. Fails
      // where a reading isn't adopted, which the page's startup takes as its own fault.
      // Where the answer brought no reading, the page draws as authored, its widgets
      // taking no decision (state/semantic-application.js), and the clock asks again.
      const startFeed = (firstRead: StateRead): Effect.Effect<void, unknown> =>
        Effect.gen(function* () {
          if (disposed) return;
          // What the page does when its news says it has moved. State application remains
          // independent — see readState — but the network side admits only one read at a time.
          // The page can move several times while a container is still answering one
          // read; those wake-ups mean "read again afterwards", not "open another socket". One
          // trailing read therefore absorbs the whole burst and keeps reads from queueing behind
          // the page transaction they are trying to observe.
          // Nothing asks before the first answer is applied, since the clock and the news
          // start after it, so the slot starts idle.
          let slot: ReadSlot = { phase: "idle" };
          let applyingReads = 0;
          // Nothing is being read or applied: what the page shows is the latest it holds.
          // The reading's own completions below ask less, since a newer read still in flight
          // would otherwise hold a return open for as long as that read takes.
          const feedQuiet = () =>
            slot.phase === "idle" && !applyingReads && !stateApplying.now;
          const runReadLoop = () => {
            if (disposed) return;
            runReadHandle(
              Effect.gen(function* () {
                for (;;) {
                  const returned = readingReturn();
                  const outcome = yield* readState.pipe(
                    Effect.provideContext(services),
                    Effect.map((answer) => ({ ok: true as const, answer })),
                    Effect.catchCause((cause) =>
                      Cause.hasInterruptsOnly(cause)
                        ? Effect.interrupt
                        : Effect.succeed({
                            ok: false as const,
                            error: Cause.squash(cause),
                          }),
                    ),
                  );
                  if (!outcome.ok) {
                    failed(outcome.error);
                  } else if (outcome.answer.state) {
                    const { state } = outcome.answer;
                    // Run in the feed's layer-owned FiberSet so a reread replacing the
                    // read loop never interrupts an application in flight. FiberSet.run
                    // starts synchronously, so `inHand` already holds `state` when
                    // `releaseReadSlot` reads `readingInHand()` below.
                    yield* FiberSet.run(
                      applications,
                      Effect.acquireUseRelease(
                        Effect.sync(() => {
                          applyingReads += 1;
                        }),
                        () =>
                          stateApplication.receiveState(state).pipe(
                            Effect.matchCauseEffect({
                              onSuccess: () =>
                                Effect.sync(() => {
                                  readAnswered = true;
                                  // An overtaken candidate may fulfill before the newer candidate
                                  // finishes preparing or painting. Only the last applying read
                                  // can restore protection; otherwise the news closes it.
                                  if (applyingReads === 1 && !stateApplying.now)
                                    completeReadingReturn(returned);
                                }),
                              onFailure: (cause) =>
                                Cause.hasInterruptsOnly(cause)
                                  ? Effect.void
                                  : Effect.sync(() => failed(Cause.squash(cause))),
                            }),
                          ),
                        () =>
                          Effect.sync(() => {
                            applyingReads -= 1;
                          }),
                      ),
                    );
                  } else {
                    yield* Effect.sync(() => {
                      readNothing(outcome.answer.fault);
                      if (!applyingReads && !stateApplying.now)
                        completeReadingReturn(returned);
                    }).pipe(
                      Effect.catchCause((cause) =>
                        Cause.hasInterruptsOnly(cause)
                          ? Effect.interrupt
                          : Effect.sync(() => failed(Cause.squash(cause))),
                      ),
                    );
                  }
                  const next = releaseReadSlot(slot, readingInHand());
                  slot = next.slot;
                  if (!next.startRead) break;
                }
              }).pipe(
                Effect.tapDefect(() => Effect.sync(() => (slot = { phase: "idle" }))),
              ),
            );
          };
          /** @param observed the reading the news named, where news asks */
          const item = (observed: string | null = null) => {
            if (disposed) return;
            const next = requestRead(slot, observed);
            slot = next.slot;
            if (next.startRead) runReadLoop();
          };
          // Each visible document follows its news on one answer its server holds open
          // (server/serving/sse.ts), which the server writes to only when the page's
          // reading or the user's drafts move, and, while a reader follows the
          // machine's other live pages, when those do (host/live-pages.js). State still
          // travels through the coalesced read above, and an unchanged reading does not
          // replay or repaint the page. A hidden tab ends its stream and opens another
          // once shown, since six streams leave a seventh tab of the page no connection
          // to load over. Meanwhile it asks for state every `HIDDEN_LOOK_MS`, so that
          // its title counts what comes to wait on the user. A page in a hidden frame keeps
          // its stream, and reads each change while hidden, so its host shows it current. A
          // sample holds none: it changes only through its own gestures, whose answers
          // carry its state, and a stream in each would hold its host's connections.
          const pageIsVisible = () => document.visibilityState !== "hidden";
          let ear: EarPhase = { phase: "booting" };
          const stopListening = () => {
            if (ear.phase !== "listening") return;
            ear = { phase: "stopped" };
            runEar(Effect.void);
          };
          const admit = (response: Response) =>
            Effect.gen(function* () {
              const admitted = yield* Effect.try(() =>
                serverClient.admitResponse(response),
              );
              if (!admitted)
                return yield* new LayerRefused({
                  message: "news belongs to another delivery",
                });
              if (!response.ok)
                return yield* new NewsError({
                  message: `news returned HTTP ${response.status}`,
                });
            });
          // A gesture this tab sends answers with the reading its write made, and the
          // news of that write can arrive before the answer does. News of a reading the
          // page lacks, heard while a send of this tab waits for its answer, waits with
          // it: once every send has answered, the page asks for that reading only if
          // the answers didn't bring it.
          let heardWhileSending: string | null = null;
          cleanups.push(
            registry.subscribe(sendingAtom, (attempts) => {
              if (attempts.length || heardWhileSending === null) return;
              const observed = heardWhileSending;
              heardWhileSending = null;
              if (observed !== readingInHand()) item(observed);
            }),
          );
          // What the page does with the news its stream brings: the page's own reading
          // and the user's drafts, or the machine's other live pages.
          const hear = (state: { freshness: Freshness }, event: Sse.Event) =>
            Effect.gen(function* () {
              if (event.event === "pages") {
                const pages: ServedPagesEvent = yield* Effect.try(() =>
                  JSON.parse(event.data),
                );
                yield* Effect.sync(() => hearPages(pages));
                return;
              }
              yield* Effect.try(() => {
                const { reading: observed, drafts: draftsNews }: ServedNewsEvent =
                  JSON.parse(event.data);
                // The user's drafts, followed on their own.
                drafts.hearDrafts(draftsNews);
                const held = readingInHand();
                const next = observeNews(state.freshness, observed, held);
                state.freshness = next.freshness;
                if (next.shouldRead) {
                  if (registry.get(sendingAtom).length) heardWhileSending = observed;
                  else item(observed);
                }
                // There is no newer state to ask for: what this tab held before the
                // absence is the page's latest, and its new baseline is protected again.
                else if (observed === runtime.reading && feedQuiet())
                  completeReadingReturn(readingReturn());
              });
            });
          const listen = () => {
            if (
              disposed ||
              inSample ||
              ear.phase !== "stopped" ||
              !pageIsVisible() ||
              !serverClient.sessionIsActive()
            )
              return;
            const state: { freshness: Freshness } = {
              freshness: { token: null, crossed: null },
            };
            const path = followsPages(registry) ? "api/news?pages=1" : "api/news";
            // A stream that ends, as a capture's does after its one reading, is asked for
            // again after a tick. One that fails, or says nothing for `SILENCE_MS`, is the
            // page's sign that the server no longer answers: every request still out ends
            // as a lost one, and the page asks for state at once. Interrupting the fiber
            // aborts the stream and skips the failure handlers, so hiding the tab never
            // mutates session state, abandons a request, or reschedules.
            const follow: Effect.Effect<never> = streamHttp(
              config.pageUrl(path),
              { headers: serverClient.documentHeaders() },
              admit,
            ).pipe(
              Stream.timeoutOrElse({
                duration: SILENCE_MS,
                orElse: () =>
                  Stream.fail(new NewsError({ message: "the news went silent" })),
              }),
              Stream.decodeText(),
              Stream.pipeThroughChannel(Sse.decode()),
              Stream.runForEach((event) => hear(state, event)),
              // A server that answered in another delivery's name still answers, and may
              // be taking the gestures a reload onto it waits for.
              Effect.tapError((error) =>
                error instanceof LayerRefused
                  ? Effect.void
                  : serverClient.abandonRequests,
              ),
              Effect.catch(() => Effect.sync(() => item())),
              Effect.andThen(Effect.sleep(TICK_MS)),
              Effect.forever,
            );
            const entry: Extract<EarPhase, { phase: "listening" }> = {
              phase: "listening",
              get freshness() {
                return state.freshness;
              },
            };
            ear = entry;
            runEar(
              follow.pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    if (ear === entry) ear = { phase: "stopped" };
                  }),
                ),
              ),
            );
          };
          // A reader that starts or stops following the other live pages changes what
          // the stream asks for, so the page opens another.
          cleanups.push(
            onFollowChange(() => {
              if (ear.phase !== "listening") return;
              stopListening();
              listen();
            }),
          );
          const onVisibility = () => {
            if (!pageIsVisible()) {
              stopListening();
              return;
            }
            // The clock stood still while the page was hidden, so it reads the time again
            // before the return shows anything that says an age.
            serverClock.tickClock(serverClient.reportCarried);
            // Revealing cached news needs no network round trip. A live page keeps
            // continuity interrupted until its freshness/state answer is applied; an
            // offline page, or one no session reads for, already has its complete reading.
            if (config.offlineInteractive || !serverClient.sessionIsActive())
              completeReadingReturn(readingReturn());
            listen();
          };
          document.addEventListener("visibilitychange", onVisibility);
          cleanups.push(() =>
            document.removeEventListener("visibilitychange", onVisibility),
          );
          cleanups.push(serverClient.onSessionActive(listen));
          // The ear opens once the first answer is applied, whose freshness token means an
          // unchanged page is not asked for twice.
          const { state, fault } = firstRead;
          if (!state) {
            readNothing(fault);
          } else {
            yield* stateApplication.receiveState(state);
            readAnswered = true;
            if (!stateApplication.stateInHand())
              return yield* new StateFeedError({
                message: "the page's first state answer was not adopted",
              });
          }
          if (config.offlineInteractive || disposed) return;
          ear = { phase: "stopped" };
          // One shared clock serves temporal paint, deferred work, and failed reads.
          const runClockTick = Effect.sync(() => {
            if (!pageIsVisible()) return;
            // Ask again after a read that failed, when the state in hand says its
            // activity has come due, or when the news last named a reading other
            // than the one the page still has in hand: a state read crossed a
            // short-lived process lease the news never named, or the page dropped an
            // answer it could not adopt. Repair each on this clock, since the news
            // says nothing more until the reading moves again. A read in flight, or an
            // answer handed in since that news, settles it instead, and if it fails
            // the next tick asks.
            const action = nextTickAction({
              readAnswered,
              sessionActive: serverClient.sessionIsActive(),
              activityDue: serverClock.activityTransitionDue(
                stateApplication.stateInHand(),
              ),
              crossed: ear.phase === "listening" ? ear.freshness.crossed : null,
              readingInHand: readingInHand(),
              slot,
            });
            if (action === "read") item();
            else if (action === "tick") tick();
            // Draft words a write didn't land go again, and drafts a read didn't bring
            // are read again, since the news may say nothing more.
            drafts.catchUp();
            // A return the news found current while a read was still out, which
            // dropped the read the news asked for, closes here, since no later news
            // may come to close it.
            if (
              ear.phase === "listening" &&
              ear.freshness.token === runtime.reading &&
              feedQuiet()
            )
              completeReadingReturn(readingReturn());
          }).pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) =>
                Effect.sync(() =>
                  serverClient.reportCarried(Cause.squash(cause), "tick failed"),
                ),
            ),
          );
          const lookWhileHidden = Effect.sync(() => {
            if (!inSample && !pageIsVisible() && serverClient.sessionIsActive()) item();
          });
          runClock(
            Effect.all(
              [
                Effect.schedule(runClockTick, Schedule.spaced(TICK_MS)),
                Effect.schedule(lookWhileHidden, Schedule.spaced(HIDDEN_LOOK_MS)),
              ],
              { concurrency: "unbounded", discard: true },
            ),
          );
          // A revision a hold kept out asks for a fresh read as its hold ends
          // (features/version.js, `rereads`). It takes the place of a read still out,
          // so Open latest never waits on a slow answer to an earlier question.
          runRereads(
            versions.rereads.pipe(
              Stream.runForEach(() =>
                Effect.sync(() => {
                  slot = { phase: "in-flight", queued: null };
                  runReadLoop();
                }),
              ),
            ),
          );
          listen();
        });

      return {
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

// How often a hidden page, which holds no news stream, asks for state, so its title can
// say that a question waits. Chrome runs a page's timers once a minute at most from five
// minutes after it was hidden.
const HIDDEN_LOOK_MS = 30_000;

// How long the news stream may say nothing, not even the comment line its server says
// at each look that finds nothing new, every two seconds (server/serving/sse.ts),
// before the page counts it lost. A dead server's connection ends at once; this catches
// a server that hangs and a network that drops the connection without a word.
const SILENCE_MS = 10_000;

// A read nothing answered.
const NOTHING = Object.freeze({ state: null, fault: null });

// Statuses a gateway sends when no server stands behind it.
const NO_SERVER_BEHIND = new Set([502, 503, 504]);
