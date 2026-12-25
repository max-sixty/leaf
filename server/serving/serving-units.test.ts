/**
 * Unit & subsystem tests for `server/serving/{tail,drafts,handover,listing-publisher,lifetime}.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import {
  ConfigProvider,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Queue,
  Ref,
} from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it, vi } from "vitest";
import { ChildProcessSpawner } from "effect/process";
import { Inference, InferenceError } from "../agents/inference/index";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Presence } from "../agents/presence";
import { handoverOutcomeFromExitStatus } from "../pages/page-check";
import { cmdInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import { writeLeaseFd } from "../platform/fs-ops";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { readRenderReading } from "../records/render-reading";
import { withPageTransaction } from "../records/transaction";
import { SERVER_LOCK, canonicalPath } from "../storage/files";
import { bindConnection, fetchConnection } from "./connections";
import { readDrafts, writeDraft } from "./drafts";
import { acceptEvent } from "./event-endpoint";
import { readAndTell, untold } from "./handover";
import { watchServiceLifetime } from "./lifetime";
import {
  pageListingPath,
  pagesReading,
  startListingPublisher,
} from "./listing-publisher";
import { noKeyHtml } from "./security";
import { PageServices } from "./service-record";
import { HandoverRunner, WakeNotifier } from "./services";
import { REMEMBERED, type TailPatchOp, makeTailStore } from "./tail";

const BaseDeps = LiveAgentsLayer.pipe(Layer.provideMerge(BunServices.layer));

describe("server/serving/tail", () => {
  it("produces incremental structural & LIS list patches, elides unchanged data, and evicts past REMEMBERED", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* makeTailStore();
        const state1 = {
          now: "2026-06-01T12:00:00Z",
          data: {
            version: "dv-1",
            sources: {
              metrics: { revision: "rev-1", value: { count: 1 } },
            },
          },
          browser: {
            basis: { through_seq: 1 },
            items: [
              { id: "a", text: "alpha" },
              { id: "b", text: "beta" },
              { id: "c", text: "gamma" },
            ],
            tags: ["x", "y"],
            flag: false,
          },
          events: [{ id: "e1", seq: 1 }],
        };

        const first = yield* store.formatDelivery(state1);
        const key1 = (first["browser"] as { basis: { key: string } }).basis.key;
        expect(key1).toMatch(/^[0-9a-f]{32}$/);

        // Reorder list, modify item "b", drop "a", add "d", flip flag false -> 0 (distinct JSON!)
        const state2 = {
          ...state1,
          browser: {
            basis: { through_seq: 2 },
            items: [
              { id: "c", text: "gamma" },
              { id: "b", text: "beta-edited" },
              { id: "d", text: "delta" },
            ],
            tags: ["y", "z"],
            flag: 0,
          },
          events: [
            { id: "e1", seq: 1 },
            { id: "e2", seq: 2 },
          ],
        };

        const second = yield* store.formatDelivery(state2, {
          heldBasis: key1,
        });
        expect(second["since"]).toEqual({ key: key1 });
        expect(second["events"]).toEqual([{ id: "e2", seq: 2 }]);
        const patch = second["patch"] as ReadonlyArray<TailPatchOp>;
        expect(
          patch.some(
            (op) =>
              op.at.join(".") === "browser.flag" && "value" in op && op.value === 0,
          ),
        ).toBe(true);
        const itemsOp = patch.find((op) => op.at.join(".") === "browser.items");
        expect(itemsOp).toBeDefined();
        expect(itemsOp && "by" in itemsOp ? itemsOp.by : "").toBe("id");
        expect(itemsOp && "dropped" in itemsOp ? itemsOp.dropped : []).toEqual(["a"]);
        expect(itemsOp && "items" in itemsOp ? itemsOp.items : []).toEqual([
          { id: "d", text: "delta" },
        ]);

        // Evict key1 by storing REMEMBERED + 2 distinct states
        for (let i = 0; i < REMEMBERED + 2; i++) {
          yield* store.formatDelivery({
            ...state1,
            now: `2026-06-01T12:00:${String(i).padStart(2, "0")}Z`,
          });
        }
        const evicted = yield* store.formatDelivery(state1, {
          heldBasis: key1,
          heldDataVersion: "dv-1",
        });
        expect("since" in evicted).toBe(false);
        expect(evicted["data"]).toEqual({ version: "dv-1" });
      }),
    );
  });
});

describe("server/serving/drafts", () => {
  it("enforces optimistic expect, cancellation tracking, and admitted-attempt eviction", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-drafts-test-",
          });
          const pageDir = pathService.join(dir, "p");
          yield* cmdInit(pageDir, { selected: [] });
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            '<!doctype html><html><head><title>D</title></head><body><main><p id="p1">Hi</p></main></body></html>',
          );
          yield* activateSource(pageDir);

          // Write initial draft
          const w1 = yield* writeDraft(pageDir, {
            context: "comment:p1",
            expect: [],
            record: { attempt: "a1", text: "First words" },
          });
          expect(w1.written).toBe(true);
          expect(w1.version).toBe(1);

          // Conflict when expect doesn't include current attempt
          const conflict = yield* writeDraft(pageDir, {
            context: "comment:p1",
            expect: ["stale"],
            record: { attempt: "a2", text: "Competing" },
          });
          expect(conflict.written).toBe(false);
          expect(conflict.record?.attempt).toBe("a1");

          // Cancel draft and ensure retried write of cancelled attempt reports settled
          const cancelled = yield* writeDraft(pageDir, {
            context: "comment:p1",
            expect: ["a1"],
            record: { attempt: "a1", settled: true },
          });
          expect(cancelled.written).toBe(true);
          expect(cancelled.record).toBeNull();

          const retryCancelled = yield* writeDraft(pageDir, {
            context: "comment:p1",
            expect: [],
            record: { attempt: "a1", text: "Late retry" },
          });
          expect(retryCancelled.written).toBe(false);
          expect(retryCancelled.settled).toBe(true);

          // New draft whose attempt is admitted into events.jsonl gets evicted on readDrafts
          yield* writeDraft(pageDir, {
            context: "comment:p1",
            expect: [],
            record: { attempt: "sent_attempt_00001", text: "Will send" },
          });
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "user",
              attempt: "sent_attempt_00001",
              revision: 1,
              anchor: { element: "p1", quote: "Hi" },
              text: "Will send",
            }),
          );
          const afterSend = yield* readDrafts(pageDir);
          expect(afterSend.drafts["comment:p1"]).toBeUndefined();

          // A write the browser gave up on is refused once a later one has named it,
          // though the draft they were for has been sent since
          const settled = yield* writeDraft(pageDir, {
            context: "comment:p1",
            expect: [],
            unanswered: ["given_up"],
            record: { attempt: "sent_attempt_00001", text: "Will send" },
          });
          expect(settled.record).toBeNull();
          const late = yield* writeDraft(pageDir, {
            context: "comment:p1",
            expect: [],
            record: { attempt: "given_up", text: "Will s" },
          });
          expect(late).toMatchObject({ written: false, settled: true, record: null });

          // Words sent and still unanswered, which later saves only replace, can come back
          const save = (
            attempt: string,
            expected: string[],
            unanswered: string[] = [],
          ) =>
            writeDraft(pageDir, {
              context: "comment:p1",
              expect: expected,
              unanswered,
              record: { attempt, text: attempt },
            });
          yield* save("sent", []);
          yield* save("next", ["sent"]);
          yield* save("next, longer", ["sent"], ["next"]);
          expect(yield* save("sent", ["next, longer"])).toMatchObject({
            written: true,
            record: { text: "sent" },
          });
        }),
      ).pipe(Effect.provide(BaseDeps)),
    );
  });
});

describe("server/serving/handover", () => {
  it("deduplicates findings by (code, place) and appends only untold render events + observation", async () => {
    const prior = {
      page: "/p",
      digest: "sha256:old",
      data: null,
      findings: [
        {
          code: "horizontal-overflow",
          severity: "error",
          at: "#box",
          values: { px: 12 },
          text: "overflows",
        },
      ],
      visuals: {},
    };
    const filtered = untold(prior, [
      {
        code: "horizontal-overflow",
        severity: "error",
        at: "#box",
        values: { px: 24 },
        text: "overflows differently",
      },
      {
        code: "clipped-text",
        severity: "error",
        at: "#title",
        values: { ratio: 0.5 },
        text: "clipped",
      },
    ]);
    expect(filtered).toHaveLength(1);
    expect(filtered[0]).toEqual({
      code: "clipped-text",
      severity: "error",
      at: "#title",
      text: "clipped",
    });

    const wakes = await Effect.runPromise(Ref.make<Array<string>>([]));
    const runnerLayer = Layer.succeed(HandoverRunner, {
      runRenderPass: () =>
        Effect.succeed({
          outcome: "read" as const,
          dataVersion: "dv-0",
          findings: [
            {
              code: "layout-fault",
              severity: "error",
              at: "#p1",
              values: { px: 8 },
              text: "Element overflows viewport",
            },
          ],
          visuals: {},
          findingCodes: ["layout-fault"],
        }),
    });
    const wakeLayer = Layer.succeed(WakeNotifier, {
      wakePage: (_dir, ev) =>
        Ref.update(wakes, (list) => [...list, `${ev.kind}:${ev.id}`]),
      wakeInterrupted: () => Effect.void,
      wakeRetryAt: () => Effect.succeed(null),
      nameAdmittedThread: () => Effect.void,
      titleUntitledThreads: () => Effect.succeed(false),
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-handover-test-",
          });
          const pageDir = pathService.join(dir, "p");
          yield* cmdInit(pageDir, { selected: [] });
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            '<!doctype html><html><head><title>H</title></head><body><main><p id="p1">Hi</p></main></body></html>',
          );
          yield* activateSource(pageDir);

          // First readAndTell appends a `render` event and records render-reading + observation
          yield* readAndTell(pageDir);
          const events1 = yield* readEvents(pageDir);
          const renderEvents1 = events1.filter((e) => e.kind === "render");
          expect(renderEvents1).toHaveLength(1);
          const storedReading = yield* readRenderReading(pageDir);
          expect(storedReading).not.toBeNull();
          const obs = yield* readObservations(pageDir, {
            types: ["render_pass"],
          });
          expect(obs).toHaveLength(1);

          // Second readAndTell on the same digest is a no-op
          yield* readAndTell(pageDir);
          const events2 = yield* readEvents(pageDir);
          expect(events2.filter((e) => e.kind === "render")).toHaveLength(1);
        }),
      ).pipe(Effect.provide(Layer.mergeAll(BaseDeps, runnerLayer, wakeLayer))),
    );
  });

  it("maps child exit statuses cleanly (0 -> delegated, 142/SIGALRM -> reading-overran, non-zero -> failed)", async () => {
    expect(
      handoverOutcomeFromExitStatus({
        _tag: "Exited",
        code: ChildProcessSpawner.ExitCode(0),
      }).outcome,
    ).toBe("delegated");
    const overran = handoverOutcomeFromExitStatus(
      { _tag: "Exited", code: ChildProcessSpawner.ExitCode(142) },
      1800,
    );
    expect(overran.outcome).toBe("timed-out");
    expect(overran.findingCodes).toEqual(["reading-overran"]);
    expect(overran.findings).toHaveLength(1);
    expect(
      handoverOutcomeFromExitStatus({ _tag: "Signaled", signal: "SIGALRM" }).outcome,
    ).toBe("timed-out");
    expect(
      handoverOutcomeFromExitStatus({
        _tag: "Exited",
        code: ChildProcessSpawner.ExitCode(1),
      }).outcome,
    ).toBe("failed");

    const delegatedRunner = Layer.succeed(HandoverRunner, {
      runRenderPass: () =>
        Effect.succeed({
          outcome: "delegated" as const,
          dataVersion: null,
          findings: [],
          visuals: {},
          findingCodes: [],
        }),
    });
    const noopWake = Layer.succeed(WakeNotifier, {
      wakePage: () => Effect.void,
      wakeInterrupted: () => Effect.void,
      wakeRetryAt: () => Effect.succeed(null),
      nameAdmittedThread: () => Effect.void,
      titleUntitledThreads: () => Effect.succeed(false),
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-handover-delegated-",
          });
          const pageDir = pathService.join(dir, "p");
          yield* cmdInit(pageDir, { selected: [] });
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            '<!doctype html><html><head><title>H</title></head><body><main><p id="p1">Hi</p></main></body></html>',
          );
          yield* activateSource(pageDir);

          // Delegated child pass leaves observation writing to the child process.
          yield* readAndTell(pageDir);
          const obs = yield* readObservations(pageDir, { types: ["render_pass"] });
          expect(obs).toHaveLength(0);
        }),
      ).pipe(Effect.provide(Layer.mergeAll(BaseDeps, delegatedRunner, noopWake))),
    );
  });
});

describe("server/serving/listing-publisher & lifetime", () => {
  it("publishes page listings, verifies server.lock for neighbors, cleans dead listings, and detects service stop/replace", async () => {
    const noopWakeLayer = Layer.succeed(WakeNotifier, {
      wakePage: () => Effect.void,
      wakeInterrupted: () => Effect.void,
      wakeRetryAt: () => Effect.succeed(null),
      nameAdmittedThread: () => Effect.void,
      titleUntitledThreads: () => Effect.succeed(false),
    });
    const layer = noopWakeLayer.pipe(Layer.provideMerge(BaseDeps));

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const fileLock = yield* FileLock;
          const temp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-listing-test-",
          });
          const pageA = pathService.join(temp, "page-a");
          const pageB = pathService.join(temp, "page-b");
          yield* cmdInit(pageA, { selected: [] });
          yield* cmdInit(pageB, { selected: [] });
          const canonA = yield* canonicalPath(pageA);
          const canonB = yield* canonicalPath(pageB);

          // Hold server.lock on pageA with matching serverId
          const leaseA = yield* fileLock.acquire(pathService.join(canonA, SERVER_LOCK));
          yield* writeLeaseFd(leaseA.fd, "srv-A");

          yield* startListingPublisher({
            pageDir: canonA,
            serverId: "srv-A",
            url: "http://127.0.0.1:12345/abcd/?t=tok",
            readListing: Effect.succeed({
              reading: "r1",
              live: {
                listening: false,
                unanswered_wake: null,
                session_alive: null,
                live_turn: null,
                session_name: null,
                input_wakes: false,
              },
              listing: {
                title: "Alpha Page",
                claim_session: null,
                session_name: null,
                session_cwd: null,
                agent: "Agent",
                activity: {
                  presence: "away",
                  state: "idle",
                  reason: null,
                  intervention: null,
                  detail: "",
                  observed: "",
                  observed_kind: null,
                  counts: {
                    running: 0,
                    waiting: 0,
                    stalled: 0,
                    undelivered: 0,
                  },
                  ts: null,
                  next_transition_at: null,
                },
                questions: [],
                threads: { open: 0, unread: 0 },
                unread_threads: [],
              },
            }),
          });

          const listingFileA = yield* pageListingPath(canonA);
          while (!(yield* fs.exists(listingFileA))) {
            yield* Effect.sleep("20 millis");
          }
          expect(yield* fs.exists(listingFileA)).toBe(true);

          // From pageB, pageA appears as a live neighbor!
          const presence = yield* Presence;
          const neighbors = yield* presence.otherPages(canonB);
          expect(neighbors.some((n) => n["title"] === "Alpha Page")).toBe(true);
          expect(neighbors.every((n) => !("page" in n) && !("server_id" in n))).toBe(
            true,
          );
          expect(pagesReading(neighbors)).toMatch(/^[0-9a-f]{16}$/);

          // Lifetime supervision exits cleanly when service@15.json changes serverId
          const pageServices = yield* PageServices;
          yield* pageServices.writeService(canonB, {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            port: 9999,
            enabled: true,
            lifetime: "persistent",
            runtime: {},
            serverId: "srv-B-old",
          });
          const reason = yield* watchServiceLifetime(canonB, "srv-B-live", {
            pollMs: 10,
          });
          expect(reason).toBe("replaced");
          const serviceAfter = yield* pageServices.readService(canonB);
          expect(serviceAfter?.serverId).toBe("srv-B-old");

          // Inference.generateForPage fails cleanly with InferenceError on an unclaimed page
          const llmFail = yield* Inference.pipe(
            Effect.flatMap((inf) => inf.generateForPage(canonB, { prompt: "hi" })),
            Effect.result,
          );
          expect(llmFail._tag).toBe("Failure");
          if (llmFail._tag === "Failure") {
            expect(llmFail.failure).toBeInstanceOf(InferenceError);
          }

          // #11434 parity: noKeyHtml renders inline SVG + button.firstElementChild + say("copy", "Copy code")
          const keyPage = noKeyHtml({
            linkCommand: "leaf server link http://127.0.0.1:8000",
            iconPathsScript: "function setIcon() {}\n",
          });
          expect(keyPage).toContain(
            "<button type=button><svg viewBox='0 0 16 16' aria-hidden=true></svg></button></pre>",
          );
          expect(keyPage).toContain("const icon = button.firstElementChild;");
          expect(keyPage).toContain('say("copy", "Copy code");');
          expect(keyPage).not.toContain("showAction");
        }),
      ).pipe(Effect.provide(layer)),
    );
  });

  it("fires acceptEvent onAppended immediately after commit, before wakePage and nameAdmittedThread", async () => {
    const order: Array<string> = [];
    const wakeLayer = Layer.succeed(WakeNotifier, {
      wakePage: () =>
        Effect.sync(() => {
          order.push("wakePage");
        }),
      wakeInterrupted: () => Effect.void,
      wakeRetryAt: () => Effect.succeed(null),
      nameAdmittedThread: () =>
        Effect.sync(() => {
          order.push("nameAdmittedThread");
        }),
      titleUntitledThreads: () => Effect.succeed(false),
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const pageDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ev-ord-" });
          yield* cmdInit(pageDir, {});
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            "<!doctype html><html><head><title>Ord</title></head><body><main><p id='p'>Hello</p></main></body></html>",
          );
          yield* activateSource(pageDir);

          const payload = {
            kind: "comment",
            revision: 1,
            anchor: { element: "p", quote: "Hello" },
            text: "Notify first",
            attempt: "att_notify_order_1",
          };
          const [status, answer] = yield* acceptEvent(pageDir, payload, {
            onAppended: Effect.sync(() => {
              order.push("onAppended");
            }),
          });
          expect(status).toBe(200);
          expect(answer.ok).toBe(true);
          expect(order).toEqual(["onAppended", "wakePage", "nameAdmittedThread"]);

          // Idempotent retry does not re-fire onAppended or wakePage.
          order.length = 0;
          const [replayStatus, replayAnswer] = yield* acceptEvent(pageDir, payload, {
            onAppended: Effect.sync(() => {
              order.push("onAppended");
            }),
          });
          expect(replayStatus).toBe(200);
          expect(replayAnswer.ok).toBe(true);
          expect(order).toEqual([]);
        }),
      ).pipe(Effect.provide(Layer.mergeAll(BaseDeps, wakeLayer))),
    );
  });
});

describe("server/serving/connections", () => {
  const GRANT = { name: "reports", origin: "https://api.example.com" } as const;

  /** Fetch over a grant whose upstream sends a byte after each of `waits` seconds. */
  const readSlowly = (waits: ReadonlyArray<number>) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pageDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-connection-" });
      yield* cmdInit(pageDir, { selected: [] });
      const asHost = Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromEnvRecord({
          MADE_UP_KEY: "made-up",
          XDG_STATE_HOME: pageDir,
        }),
      );
      yield* asHost(
        bindConnection(pageDir, GRANT.name, GRANT.origin, {
          credentialEnv: "MADE_UP_KEY",
        }),
      );
      const reads =
        yield* Queue.unbounded<ReadableStreamDefaultController<Uint8Array>>();
      const fetching = vi.spyOn(globalThis, "fetch").mockImplementation((() => {
        const body = new ReadableStream<Uint8Array>(
          { pull: (upstream) => void Queue.offerUnsafe(reads, upstream) },
          { highWaterMark: 0 },
        );
        return Promise.resolve(new Response(body));
      }) as unknown as typeof fetch);
      yield* Effect.addFinalizer(() => Effect.sync(() => fetching.mockRestore()));
      const reading = yield* fetchConnection(pageDir, GRANT.name, { path: "/" }).pipe(
        asHost,
        Effect.result,
        Effect.forkChild,
      );
      for (const seconds of waits) {
        const upstream = yield* Queue.take(reads);
        yield* TestClock.adjust(`${seconds} seconds`);
        if (seconds >= 15) return yield* Fiber.join(reading);
        upstream.enqueue(new TextEncoder().encode("."));
      }
      (yield* Queue.take(reads)).close();
      return yield* Fiber.join(reading);
    }).pipe(
      Effect.scoped,
      Effect.provide(TestClock.layer().pipe(Layer.provideMerge(BaseDeps))),
      Effect.runPromise,
    );

  it("reads an answer that keeps arriving, and gives up on a silent one", async () => {
    expect(await readSlowly([10, 10, 10])).toMatchObject({
      _tag: "Success",
      success: { status: 200, body: "..." },
    });
    expect(await readSlowly([10, 15])).toMatchObject({
      _tag: "Failure",
      failure: { reason: "The upstream HTTPS read failed.", status: 502 },
    });
  });
});
