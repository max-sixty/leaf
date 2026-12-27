/**
 * Unit & Worker integration tests for `worker/server/stalls.ts` and
 * `worker/server/stalls-worker.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, Exit, Queue, Scope } from "effect";
import { describe, expect, it } from "vitest";
import { watchStalls } from "./stalls";
import {
  type StallRecord,
  parseProcMeminfo,
  parseProcPressure,
  parseProcStat,
  spentCounters,
} from "./stalls-worker";

describe("worker/server/stalls", () => {
  it("parses Linux /proc/stat, /proc/pressure/*, /proc/meminfo and computes deltas", () => {
    const statBefore =
      "cpu  100 10 50 1000 20 5 5 12 0 0\ncpu0 50 5 25 500 10 2 2 6 0 0\n";
    const statAfter =
      "cpu  140 10 60 1050 20 5 5 17 0 0\ncpu0 70 5 30 525 10 2 2 8 0 0\n";
    const s1 = parseProcStat(statBefore, 100);
    const s2 = parseProcStat(statAfter, 100);
    expect(s1).toEqual({ cpu: 1700, steal: 120 });
    expect(s2).toEqual({ cpu: 2200, steal: 170 });

    const p1 = parseProcPressure(
      "some avg10=0.00 avg60=0.00 avg300=0.00 total=15000\n",
    );
    const p2 = parseProcPressure(
      "some avg10=0.50 avg60=0.10 avg300=0.02 total=95000\n",
    );
    expect(p1).toBe(15);
    expect(p2).toBe(95);

    const mem = parseProcMeminfo(
      "MemTotal:       1048576 kB\nMemFree:         200000 kB\nMemAvailable:    524288 kB\n",
    );
    expect(mem).toBe(512);

    const spent = spentCounters(
      { cpu: s1!.cpu, steal: s1!.steal, pressure: { cpu: p1! }, memory: 256 },
      { cpu: s2!.cpu, steal: s2!.steal, pressure: { cpu: p2! }, memory: mem },
    );
    expect(spent).toEqual({
      cpuMs: 500,
      stealMs: 50,
      pressureMs: { cpu: 80 },
      memoryMiB: 512,
    });

    // Absent kernel counters are omitted cleanly rather than producing NaN/undefined.
    expect(spentCounters({}, {})).toEqual({});
  });

  it("reports container_unresponsive from a dedicated Worker while /health is held", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          let holdHealth = true;
          const healthStarted = Promise.withResolvers<void>();
          const healthRelease = Promise.withResolvers<void>();

          const server = yield* Effect.acquireRelease(
            Effect.sync(() =>
              Bun.serve({
                hostname: "127.0.0.1",
                port: 0,
                fetch: async (req) => {
                  if (new URL(req.url).pathname === "/health") {
                    if (holdHealth) {
                      healthStarted.resolve();
                      await healthRelease.promise;
                    }
                    return new Response("ok\n");
                  }
                  return new Response("not found", { status: 404 });
                },
              }),
            ),
            (srv) =>
              Effect.promise(async () => {
                healthRelease.resolve();
                await srv.stop(true);
              }),
          );

          const received = yield* Queue.unbounded<StallRecord>();
          const watchScope = yield* Scope.make();
          yield* watchStalls(server.port!, {
            tickMs: 50,
            onRecord: (rec) => Queue.offer(received, rec).pipe(Effect.asVoid),
          }).pipe(Effect.provideService(Scope.Scope, watchScope));

          yield* Effect.promise(() => healthStarted.promise);
          const first = yield* Queue.take(received);
          expect(first.event).toBe("container_unresponsive");
          expect(typeof first.fields["durationMs"]).toBe("number");

          holdHealth = false;
          healthRelease.resolve();
          yield* Scope.close(watchScope, Exit.void).pipe(Effect.ignore);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
