/**
 * Behavior tests for Leaf's opt-in local Effect server tracer
 * (`server/serving/tracer.ts`) and `LiveServingLayer` / `PageServer` wiring.
 *
 * Verifies:
 * - strictly off by default (`Tracer.nativeTracer` preserved when `LEAF_TRACE_FILE` is unset or empty),
 * - nested `Effect.fn` spans, attributes, events, error/interrupted status,
 *   concurrent trace lane packing, and scope-exit Chrome Trace Event JSON flush,
 * - live `PageServer` HTTP requests emit server spans with redacted `?t=` keys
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
import {
  OptInTracerLayer,
  TRACE_FILE_ENV,
  type TraceEvent,
} from "./tracer";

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
    "records nested Effect.fn spans, attributes, events, failures, interrupts, and concurrent lanes on scope exit",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-tracer-unit-" });
        const traceFile = pathService.join(dir, "nested", "trace.json");
        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ [TRACE_FILE_ENV]: traceFile }),
        );

        const child = Effect.fn("tracerTest.child")(function* (n: bigint) {
          const circular: Record<string, unknown> = { ok: true };
          circular["self"] = circular;
          yield* Effect.annotateCurrentSpan({ count: n, circular });
          yield* Effect.annotateCurrentSpan("label", "inner");
          const span = yield* Effect.currentSpan;
          span.event("checkpoint", span.status.startTime, { step: 1 });
          yield* TestClock.adjust("5 millis");
          return Number(n) * 2;
        });

        const parent = Effect.fn("tracerTest.parent")(function* () {
          yield* TestClock.adjust("2 millis");
          const out = yield* child(21n);
          yield* TestClock.adjust("3 millis");
          return out;
        });

        const failing = Effect.fn("tracerTest.failing")(function* () {
          return yield* Effect.fail("boom");
        });

        const aStarted = yield* Deferred.make<void>();
        const bStarted = yield* Deferred.make<void>();
        const releaseA = yield* Deferred.make<void>();
        const releaseB = yield* Deferred.make<void>();
        const overlapA = Effect.fn("tracerTest.overlapA")(function* () {
          yield* Deferred.succeed(aStarted, undefined);
          yield* Deferred.await(releaseA);
        });
        const overlapB = Effect.fn("tracerTest.overlapB")(function* () {
          yield* Deferred.succeed(bStarted, undefined);
          yield* Deferred.await(releaseB);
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

          // Overlapping root traces (A: [10ms, 30ms], B: [20ms, 40ms]) get distinct tid lanes.
          const fiberA = yield* overlapA().pipe(Effect.forkDetach);
          yield* Deferred.await(aStarted);
          yield* TestClock.adjust("10 millis");
          const fiberB = yield* overlapB().pipe(Effect.forkDetach);
          yield* Deferred.await(bStarted);
          yield* TestClock.adjust("10 millis");
          yield* Deferred.succeed(releaseA, undefined);
          yield* Fiber.join(fiberA);
          yield* TestClock.adjust("10 millis");
          yield* Deferred.succeed(releaseB, undefined);
          yield* Fiber.join(fiberB);
        }).pipe(Effect.provideContext(tracerCtx));

        // Trace flushes on scope exit, not mid-run.
        expect(yield* fs.exists(traceFile)).toBe(false);
        yield* Scope.close(tracerScope, Exit.void);
        expect(yield* fs.exists(traceFile)).toBe(true);

        const events = yield* readTraceEvents(traceFile);
        const byName = (name: string) => events.find((e) => e.name === name);

        const parentEv = byName("tracerTest.parent");
        const childEv = byName("tracerTest.child");
        const failEv = byName("tracerTest.failing");
        const interruptEv = byName("tracerTest.interrupted");
        const overlapAEv = byName("tracerTest.overlapA");
        const overlapBEv = byName("tracerTest.overlapB");

        expect(parentEv).toBeDefined();
        expect(childEv).toBeDefined();
        expect(childEv!.args.traceId).toBe(parentEv!.args.traceId);
        expect(childEv!.args.parentSpanId).toBe(parentEv!.args.spanId);
        expect(childEv!.tid).toBe(parentEv!.tid);
        expect(parentEv!.ts).toBe(0);
        expect(parentEv!.dur).toBe(10_000);
        expect(childEv!.ts).toBe(2_000);
        expect(childEv!.dur).toBe(5_000);
        expect(childEv!.args.status).toBe("ok");
        expect(childEv!.args.attributes).toEqual({
          count: "21",
          circular: { ok: true, self: "[Circular]" },
          label: "inner",
        });
        expect(childEv!.args.events).toHaveLength(1);
        expect(childEv!.args.events![0]!.name).toBe("checkpoint");
        expect(childEv!.args.events![0]!.attributes).toEqual({ step: 1 });

        expect(failEv?.args.status).toBe("error");
        expect(failEv?.args.error).toContain("boom");
        expect(interruptEv?.args.status).toBe("interrupted");

        expect(overlapAEv).toBeDefined();
        expect(overlapBEv).toBeDefined();
        expect(overlapAEv!.args.traceId).not.toBe(overlapBEv!.args.traceId);
        expect(overlapAEv!.tid).not.toBe(overlapBEv!.tid);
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

        const docSpan = httpSpans.find(
          (s) => s.args.attributes?.["http.route"] === "/",
        );
        const stateSpan = httpSpans.find(
          (s) => s.args.attributes?.["http.route"] === "/api/state",
        );
        const postSpan = httpSpans.find(
          (s) => s.args.attributes?.["http.route"] === "/api/event",
        );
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
