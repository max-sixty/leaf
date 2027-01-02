/* The page's state feed: state reads, the freshness stream that says when to ask, the clock
   whose tick moves what the page says by the time, and how the server answered the
   latest read. The stream also names the store and version of the user's drafts, which
   the feed hands to records/drafts.js (`syncDrafts`) and never compares with the page's
   own reading.

   The page's first answer is the one its document carries (`documentRead`), which the
   feed applies before the document's root draws (document-root.js, `mountDocument`), so
   every view draws from a reading and every later answer replaces one. A page whose
   first answer brings no reading draws as authored until one arrives. The feed reads and
   applies and calls into nothing that presents.

   A failed fetch leaves the reading the page holds standing, and fixed status chrome
   reports the loss (`reach`). A request in
   flight waits for its answer, however slow, until the freshness stream fails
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
  FetchHttpClient,
  FiberSet,
  HttpClientResponse,
  Latch,
  Layer,
  Schedule,
  Schema,
  Scope,
  Sse,
  Stream,
} from "/vendor/effect-ui.js";
import { inSample } from "../base/sample-port.js";
import { eventInvalidation, firstReading } from "../base/state-atom.js";
import { Traffic } from "../transport/traffic.js";
import { ServerClock } from "../state/clock.js";
import { DocumentConfig, runtimeAtoms } from "../state/context.js";
import {
  applicationState,
  reachAtom,
  sendingAtom,
  stateApplying,
} from "../state/semantic-state.js";
import { completeReadingReturn, readingReturn } from "../base/reading-continuity.js";
import { describeFailure } from "../lib/exception.js";
import { Drafts } from "../records/drafts.js";
import {
  completeState,
  heldHeaders,
  LayerRefused,
  ServerClient,
} from "../transport/server-client.js";
import type { CompletedState, StateResponse } from "../transport/server-client.js";
import { StateApplication, type ViewMissing } from "./state-application.js";
import { PAGE_DELETED } from "../shared/page-deleted.js";
import { Versions } from "../features/version.js";
import { receiveLivePages, pagesFollowedAtom } from "./live-pages.js";
import type { ServedFreshnessEvent, ServedPagesEvent } from "../../types/contract.js";

const ticksAtom = Atom.make(0).pipe(Atom.keepAlive);

class StreamError extends Schema.TaggedError<
  StreamError,
  { readonly brand: unique symbol }
>()("StreamError", {
  message: Schema.String,
}) {}

/** The page's initial state brought a reading that the page didn't adopt. */
class InitialStateRefused extends Schema.TaggedError<
  InitialStateRefused,
  { readonly brand: unique symbol }
>()("InitialStateRefused", {
  message: Schema.String,
}) {}

export type StateRead = Readonly<{
  state: CompletedState | null;
  fault: string | null;
}>;

export type StateFeedService = Readonly<{
  startFeed: (
    firstRead: StateRead,
  ) => Effect.Effect<void, ViewMissing | InitialStateRefused>;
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
  never,
  DocumentConfig | ServerClient | Traffic
> = Effect.gen(function* () {
  const config = yield* DocumentConfig;
  const serverClient = yield* ServerClient;
  const traffic = yield* Traffic;
  return yield* Effect.sync(() => traffic.count("asked")).pipe(
    Effect.andThen(
      Effect.gen(function* () {
        const held = serverClient.heldReading();
        // Coalescing bounds concurrency; this bounds its other dimension. A server that
        // stops answering cannot own the page's single read slot. Network absence is a
        // completed answer so the offline authored page stays honest; malformed JSON or
        // state decoding escapes so the caller retains the recovery boundary.
        const fetched = yield* Effect.scoped(
          serverClient.admittedHttp
            .get(config.pageUrl("api/state"), {
              headers: heldHeaders(held),
            })
            .pipe(
              // While Chrome restores a tab it answers any other cache mode from its disk,
              // which would draw questions answered since as open, for the user to answer
              // over.
              Effect.provideService(FetchHttpClient.RequestInit, {
                cache: "no-store",
              }),
              Effect.flatMap((res) =>
                Effect.gen(function* () {
                  // A refusal is not state: the server answers a missing key with error-shaped JSON
                  // at 401. A live server refusing the key and a dead one both leave the page
                  // unreachable from here; the page status says which, since only the refused key has a
                  // recourse the user takes (`serverClient.cutOff()`). It also says where the page
                  // was deleted, which has no state to read. A gateway answering for a server
                  // behind it that isn't there, such as the website's edge while a container starts,
                  // is no answer either. Any other failure is the live server's own, which names
                  // itself (server/serving/page-server.ts): the page says that fault rather
                  // than calling the server offline, and asks again as it would of an
                  // absent one.
                  if (res.status < 200 || res.status >= 300) {
                    if (
                      res.status === 401 ||
                      res.status === PAGE_DELETED.status ||
                      NO_SERVER_BEHIND.has(res.status)
                    )
                      return { kind: "done", value: NOTHING } as const;
                    const answer = (yield* res.json.pipe(
                      Effect.orElseSucceed(() => null),
                    )) as { error?: unknown } | null;
                    return {
                      kind: "done",
                      value: {
                        state: null,
                        fault:
                          typeof answer?.error === "string"
                            ? answer.error
                            : `HTTP ${res.status}`,
                      },
                    } as const;
                  }
                  // Receiving headers does not complete delivery: the body can still be lost.
                  // Keep transport failure separate from parsing a fully delivered answer.
                  const text = yield* res.text;
                  return { kind: "text", text } as const;
                }),
              ),
            ),
        ).pipe(
          serverClient.whileAnswering,
          Effect.orElseSucceed(() => ({ kind: "done", value: NOTHING }) as const),
        );
        if (fetched.kind === "done") return fetched.value;
        const state: StateResponse = JSON.parse(fetched.text);
        return { state: completeState(state, held), fault: null };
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
// (`data-lf-initial-state`), or an export's reading.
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
  never,
  DocumentConfig | ServerClient | Traffic
> = Effect.gen(function* () {
  const config = yield* DocumentConfig;
  if (config.offlineInteractive) return { state: config.offlineState, fault: null };
  const carried = document.querySelector<HTMLScriptElement>(
    'script[type="application/json"][data-lf-runtime][data-lf-initial-state]',
  );
  if (!carried) throw new Error("the page's document carries no state answer");
  carried.remove();
  const { status, headers, body } = JSON.parse(carried.textContent ?? "");
  const answer = { status, headers: Object.fromEntries(new Headers(headers)) };
  const [load] = performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  if (
    (load && fromStore(load)) ||
    (config.delivery.release && answer.headers["leaf-release"] === undefined)
  )
    return yield* readState;
  const serverClient = yield* ServerClient;
  if (!serverClient.admitResponse(answer)) return NOTHING;
  if (status < 200 || status >= 300) return { state: null, fault: body.error };
  return {
    state: completeState(body as StateResponse, serverClient.heldReading()),
    fault: null,
  };
});

const visibilityMoved = eventInvalidation(document, "visibilitychange");
const pageIsVisible = () => document.visibilityState !== "hidden";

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
      const scope = yield* Effect.scope;

      // What the page asks its server for next: a reading the news named, or null for the
      // latest whatever it is. One read runs at a time and the asks made meanwhile wait
      // as one, so a burst of news while a container still answers one read makes one more.
      // An ask for the latest stands whatever news follows it, since the page may already
      // hold the reading that news names.
      const asked = Atom.make<{ named: string | null } | null>(null);
      yield* Atom.mount(asked);
      const ask = (named: string | null) =>
        registry.update(asked, (waiting) =>
          waiting?.named === null ? waiting : { named },
        );
      // A gesture this tab sends answers with the reading its write made, and the news of
      // that write can arrive before the answer does, so a named reading waits until every
      // send has answered.
      const readDue = Atom.make((get) => {
        const next = get(asked);
        return next && (next.named === null || !get(sendingAtom).length) ? next : null;
      });
      // Never opened: `release` ends the read under way.
      const superseded = yield* Latch.make(false);
      const reading = Atom.make(0);
      const applying = Atom.make(0);
      // The latest news of the stream that stands: the reading it named, and the one the
      // page had in hand as it came.
      const lastFreshness = Atom.make<{ named: string; held: string | null } | null>(
        null,
      );
      yield* Atom.mount(reading);
      yield* Atom.mount(applying);
      yield* Atom.mount(lastFreshness);
      const during = <A, E, R>(
        count: Atom.Writable<number>,
        work: Effect.Effect<A, E, R>,
      ) =>
        Effect.acquireUseRelease(
          Effect.sync(() => registry.update(count, (n) => n + 1)),
          () => work,
          () => Effect.sync(() => registry.update(count, (n) => n - 1)),
        );
      const readsNothing = () => !registry.get(readDue) && !registry.get(reading);
      // Nothing is being read or applied: what the page shows is the latest it holds.
      // The reading's own completions below ask less, since a newer read still in flight
      // would otherwise hold a return open for as long as that read takes.
      const feedQuiet = () =>
        readsNothing() && !registry.get(applying) && !stateApplying.now;

      // What the page has adopted or has in hand, and so needs no read for.
      const readingInHand = () => stateApplication.stateInHand()?.reading ?? null;

      // A read that did not land: the page asks again on the next tick and says why. A fault
      // its producer already reported (a paint, a state application) is reported once.
      const failed = (cause: Cause.Cause<unknown>) =>
        Effect.sync(() => {
          serverClient.reportCarried(Cause.squash(cause), `read failed`);
          applicationState.setReach({ reach: "broken" });
        });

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
        if (fault !== null) applicationState.setReach({ reach: "faulted", fault });
        else
          applicationState.setReach({
            reach: serverClient.cutOff() ?? "unreachable",
          });
        tick();
      }

      const applyRead = (state: CompletedState, returned: symbol | null) =>
        stateApplication.receiveState(state).pipe(
          Effect.andThen(
            Effect.sync(() => {
              // An overtaken candidate may fulfill before the newer candidate finishes
              // preparing or painting. Only the last applying read can restore protection;
              // otherwise the news closes it.
              if (registry.get(applying) === 1 && !stateApplying.now)
                completeReadingReturn(returned);
            }),
          ),
          Effect.catchCause(failed),
        );

      const readOnce = Effect.gen(function* () {
        const returned = readingReturn();
        const { state, fault } = yield* readState.pipe(Effect.provideContext(services));
        // Run in the feed's layer-owned FiberSet so neither the next read nor a reread
        // waits for an application in flight or interrupts it. FiberSet.run starts
        // synchronously, so `state` is in hand before the next ask is weighed.
        if (state)
          yield* FiberSet.run(
            applications,
            during(applying, applyRead(state, returned)),
          );
        else {
          readNothing(fault);
          if (!registry.get(applying) && !stateApplying.now)
            completeReadingReturn(returned);
        }
      }).pipe(Effect.catchCause(failed));

      const answerAsks = firstReading((get) => get(readDue)).pipe(
        Effect.flatMap(() => {
          const named = registry.get(asked)?.named ?? null;
          registry.set(asked, null);
          return named === null || named !== readingInHand()
            ? during(reading, Effect.raceFirst(readOnce, superseded.await))
            : Effect.void;
        }),
        Effect.forever,
      );

      // A revision a hold kept out asks for a fresh read as its hold ends
      // (features/version.js, `rereads`). It takes the place of a read still out,
      // so Open latest never waits on a slow answer to an earlier question.
      const rereadAsHoldsEnd = versions.rereads.pipe(
        Stream.runForEach(() =>
          Effect.andThen(
            superseded.release,
            Effect.sync(() => ask(null)),
          ),
        ),
      );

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
      const streamPath = Atom.make((get) => {
        get(visibilityMoved);
        if (inSample || !pageIsVisible() || !get(serverClient.sessionActiveAtom))
          return null;
        return get(pagesFollowedAtom) ? "api/stream?pages=1" : "api/stream";
      });
      // What the page does with the freshness events its stream brings: the page's own reading
      // and the user's drafts, or the machine's other live pages.
      const onStreamEvent = (event: Sse.Event) =>
        Effect.try({
          try: () => {
            if (event.event === "pages") {
              const pages: ServedPagesEvent = JSON.parse(event.data);
              receiveLivePages(pages);
              return;
            }
            const { reading: named, drafts: draftsFreshness }: ServedFreshnessEvent =
              JSON.parse(event.data);
            // The user's drafts, followed on their own.
            drafts.syncDrafts(draftsFreshness);
            const held = readingInHand();
            const isNew = named !== registry.get(lastFreshness)?.named;
            registry.set(lastFreshness, { named, held });
            if (isNew && named !== held) ask(named);
            // There is no newer state to ask for: what this tab held before the
            // absence is the page's latest, and its new baseline is protected again.
            else if (named === registry.get(runtimeAtoms.reading) && feedQuiet())
              completeReadingReturn(readingReturn());
          },
          catch: (cause) => new StreamError({ message: describeFailure(cause) }),
        });
      // A stream that ends, as a capture's does after its one reading, is asked for
      // again after a tick. One that fails, or says nothing for `SILENCE_MS`, is the
      // page's sign that the server no longer answers: every request still out ends
      // as a lost one, and the page asks for state at once. Interrupting the fiber
      // aborts the stream and skips the failure handlers, so hiding the tab never
      // mutates session state, abandons a request, or reschedules.
      const follow = (path: string) =>
        Effect.suspend(() =>
          HttpClientResponse.stream(
            serverClient.admittedHttp.get(config.pageUrl(path)).pipe(
              // The request bypasses the HTTP cache. Firefox holds a second request
              // for an address until the cache entry the first request is writing
              // completes, and a held answer never completes, so another tab of the
              // page would hear nothing.
              Effect.provideService(FetchHttpClient.RequestInit, {
                cache: "no-store",
              }),
              Effect.flatMap(HttpClientResponse.filterStatusOk),
            ),
          ).pipe(
            Stream.timeoutOrElse({
              duration: SILENCE_MS,
              orElse: () =>
                Stream.fail(new StreamError({ message: "the stream went silent" })),
            }),
            Stream.decodeText(),
            Stream.pipeThroughChannel(Sse.decode()),
            Stream.runForEach(onStreamEvent),
          ),
        ).pipe(
          Effect.scoped,
          // A server that answered in another delivery's name still answers, and may
          // be taking the gestures a reload onto it waits for.
          Effect.tapError((error) =>
            error instanceof LayerRefused ? Effect.void : serverClient.abandonRequests,
          ),
          Effect.catch(() => Effect.sync(() => ask(null))),
          Effect.andThen(Effect.sleep(TICK_MS)),
          Effect.forever,
          Effect.ignoreCause({ log: "Unhandled" }),
        );
      const followStream = Atom.toStream(streamPath).pipe(
        Stream.switchMap((path) => {
          registry.set(lastFreshness, null);
          return path === null ? Stream.empty : Stream.fromEffectDrain(follow(path));
        }),
        Stream.runDrain,
      );

      // One shared clock serves temporal paint, deferred work, and failed reads.
      const onTick = Effect.sync(() => {
        if (!pageIsVisible()) return;
        // Ask again after a read that failed, when the state in hand says its
        // activity has come due, or when the news last named a reading other
        // than the one the page still has in hand: a state read crossed a
        // short-lived process lease the news never named, or the page dropped an
        // answer it could not adopt. Repair each on this clock, since the news
        // says nothing more until the reading moves again. A read in flight, or an
        // answer handed in since that news, settles it instead, and if it fails
        // the next tick asks.
        const answered = registry.get(reachAtom).reach === "reached";
        const freshness = registry.get(lastFreshness);
        const lacks =
          !answered ||
          (serverClient.sessionIsActive() &&
            (serverClock.activityTransitionDue(stateApplication.stateInHand()) ||
              (freshness &&
                freshness.named !== freshness.held &&
                freshness.held === readingInHand())));
        if (lacks && readsNothing()) ask(null);
        else if (answered) tick();
        // Draft words a write didn't land go again, and drafts a read didn't bring
        // are read again, since the freshness stream may say nothing more.
        drafts.catchUp();
        // A return the freshness stream found current while a read was still out, which
        // dropped the read the stream asked for, closes here, since no later event
        // may come to close it.
        if (
          freshness &&
          freshness.named === registry.get(runtimeAtoms.reading) &&
          feedQuiet()
        )
          completeReadingReturn(readingReturn());
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() =>
            serverClient.reportCarried(Cause.squash(cause), "tick failed"),
          ),
        ),
      );
      const lookWhileHidden = Effect.sync(() => {
        if (!inSample && !pageIsVisible() && serverClient.sessionIsActive()) ask(null);
      });

      const onVisibility = () => {
        if (!pageIsVisible()) return;
        // The clock stood still while the page was hidden, so it reads the time again
        // before the return shows anything that says an age.
        serverClock.tickClock(serverClient.reportCarried);
        // Revealing cached news needs no network round trip. A live page keeps
        // continuity interrupted until its freshness/state answer is applied; an
        // offline page, or one no session reads for, already has its complete reading.
        if (config.offlineInteractive || !serverClient.sessionIsActive())
          completeReadingReturn(readingReturn());
      };

      // Applies the page's first answer and then starts the news and the clock, for as
      // long as the layer stands. Fails where a reading isn't adopted, which the page's
      // startup takes as its own fault. Where the answer brought no reading, the page draws
      // as authored, its widgets taking no decision (state/semantic-application.js), and
      // the clock asks again.
      const startFeed: StateFeedService["startFeed"] = ({ state, fault }) =>
        Effect.gen(function* () {
          document.addEventListener("visibilitychange", onVisibility, {
            signal: yield* Effect.abortSignal,
          });
          if (state) {
            yield* stateApplication.receiveState(state);
            if (!stateApplication.stateInHand())
              return yield* new InitialStateRefused({
                message: "the page's initial state was not adopted",
              });
          } else readNothing(fault);
          const everyTick = (work: Effect.Effect<void>) =>
            Effect.schedule(work, Schedule.spaced(TICK_MS));
          yield* Effect.forEach(
            // A copy has nothing to ask, and its clock still ticks.
            config.offlineInteractive
              ? [everyTick(Effect.sync(tick))]
              : [
                  answerAsks,
                  rereadAsHoldsEnd,
                  followStream,
                  everyTick(onTick),
                  Effect.schedule(lookWhileHidden, Schedule.spaced(HIDDEN_LOOK_MS)),
                ],
            (work) =>
              work.pipe(
                Effect.ignoreCause({ log: "Unhandled" }),
                Effect.forkScoped({ startImmediately: true }),
              ),
            { discard: true },
          );
        }).pipe(
          Effect.provideService(AtomRegistry.AtomRegistry, registry),
          Scope.provide(scope),
        );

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

// How often a hidden page, which holds no freshness stream, asks for state, so its title can
// say that a question waits. Chrome runs a page's timers once a minute at most from five
// minutes after it was hidden.
const HIDDEN_LOOK_MS = 30_000;

// How long the freshness stream may say nothing, not even the comment line its server says
// at each look that finds nothing new, every two seconds (server/serving/sse.ts),
// before the page counts it lost. A dead server's connection ends at once; this catches
// a server that hangs and a network that drops the connection without a word.
const SILENCE_MS = 10_000;

// A read nothing answered.
const NOTHING = Object.freeze({ state: null, fault: null });

// Statuses a gateway sends when no server stands behind it.
const NO_SERVER_BEHIND = new Set([502, 503, 504]);
