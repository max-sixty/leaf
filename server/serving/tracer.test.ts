/**
 * Behavior tests for Leaf's opt-in local Effect server tracer
 * (`server/serving/tracer.ts`) and `LiveServingLayer` / `PageServer` wiring.
 *
 * Verifies:
 * - strictly off by default (`Tracer.nativeTracer` preserved when `LEAF_TRACE_FILE` is unset or empty),
 * - nested `Effect.fn` spans, attributes, error/interrupted status, non-overlapping
 *   Perfetto `tid` lanes for concurrent siblings and overlapping traces, and scope-exit flush,
 * - live `PageServer` HTTP requests emit route-named server spans with redacted `?t=` keys
 *   and properly linked `PageSource` / `RevisionCache` / `Presence` / `PageTransaction`
 *   child spans without leaking startup `ParentSpan`s across requests.
 */
import { BunServices } from "@effect/platform-bun";
import { it } from "@effect/vitest";
import {
  ConfigProvider,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Scope,
  Tracer,
} from "effect";
import { TestClock } from "effect/testing";
import { describe, expect } from "vitest";
import { LiveServingLayer } from "../serving-layer";
import { startPageServer } from "./page-server";
import { activatedPage, servingLayer } from "./serving-test-helpers";
import { OptInTracerLayer, TRACE_FILE_ENV } from "./tracer";

interface TraceEvent {
  readonly name: string;
  readonly cat: string;
  readonly ph: string;
  readonly ts: number;
  readonly dur: number;
  readonly pid: number;
  readonly tid: number;
  readonly args: {
    readonly traceId: string;
    readonly spanId: string;
    readonly parentSpanId?: string;
    readonly status: "ok" | "error" | "interrupted";
    readonly error?: string;
    readonly attributes?: Readonly<Record<string, unknown>>;
    readonly events?: ReadonlyArray<{
      readonly name: string;
      readonly ts: number;
      readonly attributes?: Readonly<Record<string, unknown>>;
    }>;
  };
}

const readTraceEvents = (filePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const raw = yield* fs.readFileString(filePath);
    const parsed = JSON.parse(raw) as { readonly traceEvents: Array<TraceEvent> };
    return parsed.traceEvents;
  });

const ancestorsOf = (
  span: TraceEvent,
  byId: ReadonlyMap<string, TraceEvent>,
): ReadonlyArray<string> => {
  const chain: Array<string> = [];
  let cursor = span.args.parentSpanId;
  while (cursor !== undefined) {
    chain.push(cursor);
    cursor = byId.get(cursor)?.args.parentSpanId;
  }
  return chain;
};

/**
 * Perfetto's `trace_processor` drops any complete (`X`) slice that partly
 * overlaps another on the same `tid`. Every pair on a lane must either be
 * disjoint or strictly nested.
 */
const assertNoPartialLaneOverlaps = (events: ReadonlyArray<TraceEvent>): void => {
  const byLane = new Map<number, Array<TraceEvent>>();
  for (const ev of events) {
    const list = byLane.get(ev.tid);
    if (list === undefined) byLane.set(ev.tid, [ev]);
    else list.push(ev);
  }
  for (const [tid, lane] of byLane) {
    const stack: Array<TraceEvent> = [];
    for (const ev of lane) {
      const end = ev.ts + ev.dur;
      while (stack.length > 0 && stack.at(-1)!.ts + stack.at(-1)!.dur <= ev.ts) {
        stack.pop();
      }
      const open = stack.at(-1);
      if (open !== undefined) {
        expect(
          end,
          `partial overlap on tid=${tid}: ${ev.name} [${ev.ts}, ${end}] extends past ${open.name} [${open.ts}, ${open.ts + open.dur}]`,
        ).toBeLessThanOrEqual(open.ts + open.dur);
      }
      stack.push(ev);
    }
  }
};

describe("opt-in server tracer", () => {
  it.effect(
    "installs no custom tracer by default under LiveServingLayer and OptInTracerLayer",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-tracer-off-" });
        const envFor = (extra: Readonly<Record<string, string>>) =>
          ConfigProvider.layer(
            ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: `${dir}/state`, ...extra }),
          );

        for (const extra of [{}, { [TRACE_FILE_ENV]: "" }] as const) {
          const fromOptIn = yield* Effect.tracer.pipe(
            Effect.provide(OptInTracerLayer.pipe(Layer.provideMerge(envFor(extra)))),
          );
          expect(fromOptIn).toBe(Tracer.nativeTracer);

          const fromLiveServing = yield* Effect.tracer.pipe(
            Effect.provide(
              LiveServingLayer.pipe(
                Layer.provideMerge(envFor(extra)),
                Layer.provideMerge(BunServices.layer),
              ),
            ),
          );
          expect(fromLiveServing).toBe(Tracer.nativeTracer);
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect(
    "records nested Effect.fn spans, failures, interrupts, and non-overlapping sibling lanes on scope exit",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-tracer-unit-" });
        const traceFile = pathService.join(dir, "nested", "trace.json");
        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ [TRACE_FILE_ENV]: traceFile }),
        );

        const sibAStarted = yield* Deferred.make<void>();
        const sibBStarted = yield* Deferred.make<void>();
        const releaseSibA = yield* Deferred.make<void>();
        const releaseSibB = yield* Deferred.make<void>();

        const child = Effect.fn("tracerTest.child")(function* (label: string) {
          yield* Effect.annotateCurrentSpan("label", label);
          yield* TestClock.adjust("5 millis");
          return 42;
        });

        const siblingA = Effect.fn("tracerTest.siblingA")(function* () {
          yield* Deferred.succeed(sibAStarted, undefined);
          yield* Deferred.await(releaseSibA);
        });

        const siblingB = Effect.fn("tracerTest.siblingB")(function* () {
          yield* Deferred.succeed(sibBStarted, undefined);
          yield* Deferred.await(releaseSibB);
        });

        const parent = Effect.fn("tracerTest.parent")(function* () {
          yield* TestClock.adjust("2 millis");
          const out = yield* child("inner");
          // Partially overlapping siblings inside the same trace ([7ms, 27ms] and [17ms, 37ms]).
          const fa = yield* siblingA().pipe(Effect.forkChild);
          yield* Deferred.await(sibAStarted);
          yield* TestClock.adjust("10 millis");
          const fb = yield* siblingB().pipe(Effect.forkChild);
          yield* Deferred.await(sibBStarted);
          yield* TestClock.adjust("10 millis");
          yield* Deferred.succeed(releaseSibA, undefined);
          yield* Fiber.join(fa);
          yield* TestClock.adjust("10 millis");
          yield* Deferred.succeed(releaseSibB, undefined);
          yield* Fiber.join(fb);
          yield* TestClock.adjust("3 millis");
          return out;
        });

        const failing = Effect.fn("tracerTest.failing")(function* () {
          return yield* Effect.fail("boom");
        });

        const tracerScope = yield* Scope.make();
        const tracerCtx = yield* Layer.build(
          OptInTracerLayer.pipe(Layer.provideMerge(envLayer)),
        ).pipe(Scope.provide(tracerScope));

        yield* Effect.gen(function* () {
          const activeTracer = yield* Effect.tracer;
          expect(activeTracer).not.toBe(Tracer.nativeTracer);

          expect(yield* parent()).toBe(42);
          const failedExit = yield* Effect.exit(failing());
          expect(Exit.isFailure(failedExit)).toBe(true);

          const startedInterrupt = yield* Deferred.make<void>();
          const fiber = yield* Effect.gen(function* () {
            yield* Deferred.succeed(startedInterrupt, undefined);
            return yield* Effect.never;
          }).pipe(Effect.withSpan("tracerTest.interrupted"), Effect.forkDetach);
          yield* Deferred.await(startedInterrupt);
          yield* Fiber.interrupt(fiber);
        }).pipe(Effect.provideContext(tracerCtx));

        // Trace flushes on scope exit, not mid-run.
        expect(yield* fs.exists(traceFile)).toBe(false);
        yield* Scope.close(tracerScope, Exit.void);
        expect(yield* fs.exists(traceFile)).toBe(true);

        const events = yield* readTraceEvents(traceFile);
        assertNoPartialLaneOverlaps(events);

        const byName = (name: string) => events.find((e) => e.name === name);
        const parentEv = byName("tracerTest.parent");
        const childEv = byName("tracerTest.child");
        const sibAEv = byName("tracerTest.siblingA");
        const sibBEv = byName("tracerTest.siblingB");
        const failEv = byName("tracerTest.failing");
        const interruptEv = byName("tracerTest.interrupted");

        expect(parentEv).toBeDefined();
        expect(childEv).toBeDefined();
        expect(childEv!.args.traceId).toBe(parentEv!.args.traceId);
        expect(childEv!.args.parentSpanId).toBe(parentEv!.args.spanId);
        expect(childEv!.tid).toBe(parentEv!.tid);
        expect(parentEv!.ts).toBe(0);
        expect(parentEv!.dur).toBe(40_000);
        expect(childEv!.ts).toBe(2_000);
        expect(childEv!.dur).toBe(5_000);
        expect(childEv!.args.status).toBe("ok");
        expect(childEv!.args.attributes).toEqual({ label: "inner" });

        // Both concurrent siblings share the parent's traceId and parentSpanId,
        // while taking distinct lanes so Perfetto drops neither.
        expect(sibAEv).toBeDefined();
        expect(sibBEv).toBeDefined();
        expect(sibAEv!.args.traceId).toBe(parentEv!.args.traceId);
        expect(sibBEv!.args.traceId).toBe(parentEv!.args.traceId);
        expect(sibAEv!.args.parentSpanId).toBe(parentEv!.args.spanId);
        expect(sibBEv!.args.parentSpanId).toBe(parentEv!.args.spanId);
        expect(sibAEv!.tid).not.toBe(sibBEv!.tid);

        expect(failEv?.args.status).toBe("error");
        expect(failEv?.args.error).toContain("boom");
        expect(interruptEv?.args.status).toBe("interrupted");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "links live PageServer HTTP spans to nested server spans and redacts ?t= host keys",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-tracer-http-" });
        const traceFile = pathService.join(dir, "server.trace.json");
        const env = {
          XDG_STATE_HOME: pathService.join(dir, "state"),
          [TRACE_FILE_ENV]: traceFile,
        };
        const layer = servingLayer(env).pipe(
          Layer.provideMerge(OptInTracerLayer),
          Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
          Layer.provideMerge(BunServices.layer),
        );

        let token = "";
        yield* Effect.gen(function* () {
          const pageDir = yield* activatedPage(dir);
          const server = yield* startPageServer({ pageDir });
          token = server.token;
          const base = `${server.origin}${server.pageRoot}`;
          const headers = { Cookie: `${server.cookieName}=${server.token}` };

          const docRes = yield* Effect.promise(() => fetch(server.url));
          expect(docRes.status).toBe(200);
          yield* Effect.promise(() => docRes.text());

          const stateRes = yield* Effect.promise(() =>
            fetch(`${base}/api/state`, { headers }),
          );
          expect(stateRes.status).toBe(200);
          yield* Effect.promise(() => stateRes.json());

          const postRes = yield* Effect.promise(() =>
            fetch(`${base}/api/event`, {
              method: "POST",
              headers: { "Content-Type": "application/json", ...headers },
              body: JSON.stringify({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "traced comment",
              }),
            }),
          );
          expect(postRes.status).toBe(200);
          yield* Effect.promise(() => postRes.json());
        }).pipe(Effect.scoped, Effect.provide(layer));

        const events = yield* readTraceEvents(traceFile);
        assertNoPartialLaneOverlaps(events);

        const byId = new Map(events.map((e) => [e.args.spanId, e]));
        const httpSpans = events.filter((e) => e.cat === "server");
        expect(httpSpans).toHaveLength(3);

        // Each HTTP request owns a fresh trace (no leaked startup parentSpanId).
        const traceIds = new Set(httpSpans.map((s) => s.args.traceId));
        expect(traceIds.size).toBe(3);
        for (const httpSpan of httpSpans) {
          expect(httpSpan.args.parentSpanId).toBeUndefined();
          expect(httpSpan.args.attributes?.["http.response.status_code"]).toBe(200);
          expect(httpSpan.dur).toBeGreaterThan(0);
        }

        const docSpan = httpSpans.find((s) => s.name === "GET /");
        const stateSpan = httpSpans.find((s) => s.name === "GET /api/state");
        const postSpan = httpSpans.find((s) => s.name === "POST /api/event");
        expect(docSpan).toBeDefined();
        expect(stateSpan).toBeDefined();
        expect(postSpan).toBeDefined();

        // Host access key query param `?t=` is redacted in traced URL attributes.
        expect(String(docSpan!.args.attributes?.["url.query"] ?? "")).toContain(
          "REDACTED",
        );
        expect(JSON.stringify(docSpan)).not.toContain(token);

        // Route handler `Effect.fn` spans descend from their HTTP span via parentSpanId.
        const descendantsOf = (root: TraceEvent) =>
          events.filter(
            (e) =>
              e.args.traceId === root.args.traceId &&
              ancestorsOf(e, byId).includes(root.args.spanId),
          );

        const stateNames = new Set(descendantsOf(stateSpan!).map((e) => e.name));
        expect(stateNames.has("Presence.presence")).toBe(true);
        expect(stateNames.has("RevisionCache.load")).toBe(true);

        const postNames = new Set(descendantsOf(postSpan!).map((e) => e.name));
        expect(postNames.has("eventEndpoint.acceptEvent")).toBe(true);
        expect(postNames.has("PageTransaction.appendAdmitted")).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
