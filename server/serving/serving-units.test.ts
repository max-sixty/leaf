/**
 * Unit & subsystem tests for `server/serving/{tail,drafts,handover,listing-publisher,lifetime}.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import {
  Clock,
  ConfigProvider,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Queue,
  Ref,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, it, vi } from "vitest";
import { ChildProcessSpawner } from "effect/process";
import { Inference, InferenceError } from "../agents/inference/index";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Presence } from "../agents/presence";
import { PAGE_CLAIM } from "../agents/schemas";
import { Wake } from "../agents/wake";
import { handoverOutcomeFromExitStatus } from "../pages/page-check";
import { cmdInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import { writeLeaseFd } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { readRenderReading } from "../records/render-reading";
import { withPageTransaction } from "../records/transaction";
import { SERVER_LOCK, canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { parseSourceDocument } from "../source/html";
import { bindConnection, fetchConnection } from "./connections";
import { readDrafts, writeDraft } from "./drafts";
import { composeDocument, rebaseCss } from "./delivery";
import { acceptEvent } from "./event-endpoint";
import { readAndTell, untold } from "./handover";
import { watchServiceLifetime } from "./lifetime";
import {
  pageListingPath,
  pagesReading,
  startListingPublisher,
  unreadThreadHeaders,
} from "./listing-publisher";
import { type NewsFrame, makeLivePageSource } from "./page-source";
import { ServingRuntime } from "./runtime";
import { noKeyHtml } from "./security";
import { PageServices } from "./service-record";
import { HandoverRunner, WakeNotifier } from "./services";
import { NoopWakeLayer, noopWakeLayer } from "./serving-test-helpers";
import { REMEMBERED, type TailPatchOp, makeTailStore } from "./tail";

const BaseDeps = LiveAgentsLayer.pipe(Layer.provideMerge(BunServices.layer));

describe("server/serving/tail", () => {
  it("produces incremental structural list patches, elides unchanged data, and evicts past REMEMBERED", () => {
    const store = makeTailStore();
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

    const first = store.formatDelivery(state1);
    const key1 = (first["browser"] as { basis: { key: string } }).basis.key;
    expect(key1).toBeTruthy();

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

    const second = store.formatDelivery(state2, {
      heldBasis: key1,
    });
    expect(second["since"]).toEqual({ key: key1 });
    expect(second["events"]).toEqual([{ id: "e2", seq: 2 }]);
    const patch = second["patch"] as ReadonlyArray<TailPatchOp>;
    expect(
      patch.some(
        (op) => op.at.join(".") === "browser.flag" && "value" in op && op.value === 0,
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
      store.formatDelivery({
        ...state1,
        now: `2026-06-01T12:00:${String(i).padStart(2, "0")}Z`,
      });
    }
    const evicted = store.formatDelivery(state1, {
      heldBasis: key1,
      heldDataVersion: "dv-1",
    });
    expect("since" in evicted).toBe(false);
    expect(evicted["data"]).toEqual({ version: "dv-1" });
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

          // So is one that carried the reply a refusal gave back with its comment
          const withReply = (attempt: string, unanswered: string[] = []) =>
            writeDraft(pageDir, {
              context: "comment:p1",
              expect: [],
              unanswered,
              record: { attempt, text: attempt, held: "A reply", heldAttempt: "reply" },
            });
          yield* withReply("replacement", ["given_up_with_reply"]);
          yield* writeDraft(pageDir, {
            context: "comment:p1",
            expect: ["replacement"],
            record: { attempt: "replacement", settled: true, heldAttempt: "reply" },
          });
          expect(yield* withReply("given_up_with_reply")).toMatchObject({
            written: false,
            record: null,
          });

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
    const wakeLayer = noopWakeLayer({
      wakePage: (_dir, ev) =>
        Ref.update(wakes, (list) => [...list, `${ev.kind}:${ev.id}`]),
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
      ).pipe(Effect.provide(Layer.mergeAll(BaseDeps, delegatedRunner, NoopWakeLayer))),
    );
  });
});

describe("server/serving/listing-publisher & lifetime", () => {
  it("names a thread's newest unread message when its id is all digits", () => {
    const message = (id: string, seq: number) => ({
      kind: "comment" as const,
      id,
      seq,
      ts: "2026-12-25T17:00:00+00:00",
      author: "agent" as const,
      attention: false,
      revision: 1,
      text: "Update",
      content_version: id,
    });
    const headers = unreadThreadHeaders([
      {
        id: "05311e6e",
        title: "Build status",
        anchor: null,
        msgs: [message("05311e6e", 2), message("26420026", 3)],
        resolved: null,
        gone_element: null,
        outlet: null,
        summaries: [],
        unread: { "05311e6e": "05311e6e", "26420026": "26420026" },
        leading: null,
        drawn_on: null,
      },
    ]);
    expect(headers.map((thread) => thread.last_unread)).toEqual(["26420026"]);
  });

  it("publishes page listings, verifies server.lock for neighbors, cleans dead listings, and detects service stop/replace", async () => {
    const layer = NoopWakeLayer.pipe(Layer.provideMerge(BaseDeps));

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
            symbolsScript: "function setSymbol() {}\n",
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

  it("ages a page listing at its canonical deadline without quiet refolds and regenerates after cache loss", async () => {
    const noopWakeLayer = Layer.succeed(WakeNotifier, {
      wakePage: () => Effect.void,
      wakeInterrupted: () => Effect.void,
      wakeRetryAt: () => Effect.succeed(null),
      nameAdmittedThread: () => Effect.void,
      titleUntitledThreads: () => Effect.succeed(false),
    });
    const startEpoch = DateTime.makeUnsafe("2026-12-24T12:00:00Z").epochMilliseconds;
    const layer = TestClock.layer().pipe(
      Layer.provideMerge(noopWakeLayer),
      Layer.provideMerge(BaseDeps),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* TestClock.setTime(startEpoch);
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const temp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-aging-" });
          const pageDir = pathService.join(temp, "page");
          yield* cmdInit(pageDir, { selected: [] });
          const canon = yield* canonicalPath(pageDir);

          const startMs = yield* Clock.currentTimeMillis;
          const deadlineMs = startMs + 1000;
          const deadlineIso = DateTime.formatIso(DateTime.makeUnsafe(deadlineMs));
          let folds = 0;
          const settled = yield* Ref.make<Deferred.Deferred<void>>(
            yield* Deferred.make<void>(),
          );
          const nextPublish = Effect.gen(function* () {
            const d = yield* Deferred.make<void>();
            yield* Ref.set(settled, d);
            return d;
          });

          const live = {
            listening: false,
            unanswered_wake: null,
            session_alive: null,
            live_turn: null,
            session_name: null,
            input_wakes: false,
          };

          const firstDone = yield* nextPublish;
          yield* startListingPublisher({
            pageDir: canon,
            serverId: "clock-server",
            url: "http://127.0.0.1:12345/abcd/?t=tok",
            onFileChange: Effect.succeed(Stream.never),
            readListing: Effect.gen(function* () {
              folds += 1;
              const nowMs = yield* Clock.currentTimeMillis;
              const running = nowMs < deadlineMs;
              return {
                reading: "r-fixed",
                live,
                listing: {
                  title: "Aging",
                  claim_session: "s1",
                  session_name: null,
                  session_cwd: null,
                  agent: "Agent",
                  activity: running
                    ? {
                        presence: "here" as const,
                        state: "running" as const,
                        reason: null,
                        intervention: null,
                        detail: "measuring",
                        observed: "",
                        observed_kind: null,
                        counts: { running: 1, waiting: 0, stalled: 0, undelivered: 0 },
                        ts: null,
                        next_transition_at: deadlineIso,
                      }
                    : {
                        presence: "here" as const,
                        state: "waiting" as const,
                        reason: null,
                        intervention: null,
                        detail: "",
                        observed: "",
                        observed_kind: null,
                        counts: { running: 0, waiting: 1, stalled: 0, undelivered: 0 },
                        ts: null,
                        next_transition_at: null,
                      },
                  questions: [],
                  threads: { open: 0, unread: 0 },
                  unread_threads: [],
                },
              };
            }),
            onMoved: Ref.get(settled).pipe(
              Effect.flatMap((d) => Deferred.succeed(d, undefined)),
              Effect.asVoid,
            ),
          });

          const listingPath = yield* pageListingPath(canon);
          yield* Deferred.await(firstDone);
          while (!(yield* fs.exists(listingPath))) {
            yield* TestClock.withLive(Effect.sleep("10 millis"));
          }
          const initial = JSON.parse(yield* fs.readFileString(listingPath)) as {
            activity: {
              presence: string;
              state: string;
              reason: string | null;
              next_transition_at: string | null;
            };
          };
          expect(initial.activity.state).toBe("running");
          expect(initial.activity.next_transition_at).toBe(deadlineIso);
          expect(folds).toBe(1);

          // Before the canonical deadline, quiet ticks do not refold the page.
          yield* TestClock.adjust(Duration.millis(500));
          yield* TestClock.withLive(Effect.sleep("20 millis"));
          expect(folds).toBe(1);

          // Crossing the canonical deadline ages the listing immediately without any file edit.
          const agedDone = yield* nextPublish;
          yield* TestClock.adjust(Duration.millis(600));
          yield* Deferred.await(agedDone);
          let aged = initial;
          while (aged.activity.state !== "waiting") {
            yield* TestClock.withLive(Effect.sleep("10 millis"));
            aged = JSON.parse(yield* fs.readFileString(listingPath));
          }
          expect([
            aged.activity.presence,
            aged.activity.state,
            aged.activity.reason,
            aged.activity.next_transition_at,
          ]).toEqual(["here", "waiting", null, null]);
          expect(folds).toBe(2);

          // Quiet tick after aging performs no refold.
          yield* TestClock.adjust(Duration.seconds(3));
          yield* TestClock.withLive(Effect.sleep("20 millis"));
          expect(folds).toBe(2);

          // Deleting the listing file regenerates the identical listing on the next tick.
          yield* fs.remove(listingPath);
          const regenDone = yield* nextPublish;
          yield* TestClock.adjust(Duration.seconds(3));
          yield* Deferred.await(regenDone);
          while (!(yield* fs.exists(listingPath))) {
            yield* TestClock.withLive(Effect.sleep("10 millis"));
          }
          expect(JSON.parse(yield* fs.readFileString(listingPath))).toEqual(aged);
          expect(folds).toBe(3);
        }),
      ).pipe(Effect.provide(layer)),
    );
  });

  it("names a page's threads once its session can, though no file of the page changed", async () => {
    const named = Deferred.makeUnsafe<void>();
    let asked = 0;
    const wakeLayer = noopWakeLayer({
      titleUntitledThreads: () =>
        Effect.suspend(() => {
          asked += 1;
          return asked < 3
            ? Effect.succeed(false)
            : Deferred.succeed(named, undefined).pipe(Effect.as(true));
        }),
    });
    const pages = Layer.mergeAll(ServingRuntime.layer, wakeLayer).pipe(
      Layer.provideMerge(BaseDeps),
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const home = yield* StateHome;
          const temp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-naming-" });
          yield* cmdInit(pathService.join(temp, "page"), { selected: [] });
          const pageDir = yield* canonicalPath(pathService.join(temp, "page"));
          yield* PAGE_CLAIM.write(home.claimPath(pageDir), {
            page: pageDir,
            ts: yield* DateTime.now,
            id: "naming",
            generation: "g1",
            acquisition: "a1",
            harness: "claude-code",
            agent: "Claude",
            cwd: temp,
          });
          const source = yield* makeLivePageSource(pageDir);
          yield* startListingPublisher({
            pageDir,
            serverId: "srv",
            url: "http://127.0.0.1:12345/abcd/",
            readListing: source.pageListing,
            onFileChange: Effect.succeed(Stream.never),
          });
          yield* Deferred.await(named);
        }),
      ).pipe(Effect.provide(pages)),
    );
  });

  it("sends a failed wake again once its retry is due, though no file of the page changed", async () => {
    const sentAgain = Deferred.makeUnsafe<void>();
    let asked = 0;
    let sent = 0;
    const wakeLayer = noopWakeLayer({
      wakeInterrupted: () =>
        Effect.suspend(() => {
          sent += 1;
          return sent === 2
            ? Deferred.succeed(sentAgain, undefined).pipe(Effect.asVoid)
            : Effect.void;
        }),
      // The harness tells of the failure once the look that sent the wake is over.
      wakeRetryAt: () => Effect.sync(() => (asked++ === 0 ? null : 0)),
      titleUntitledThreads: () => Effect.succeed(true),
    });
    const pages = Layer.mergeAll(ServingRuntime.layer, wakeLayer).pipe(
      Layer.provideMerge(BaseDeps),
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const temp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-retry-" });
          yield* cmdInit(pathService.join(temp, "page"), { selected: [] });
          const pageDir = yield* canonicalPath(pathService.join(temp, "page"));
          const source = yield* makeLivePageSource(pageDir);
          yield* startListingPublisher({
            pageDir,
            serverId: "srv",
            url: "http://127.0.0.1:12345/abcd/",
            readListing: source.pageListing,
            onFileChange: Effect.succeed(Stream.never),
          });
          yield* Deferred.await(sentAgain);
        }),
      ).pipe(Effect.provide(pages)),
    );
  });

  const quietWake = Layer.succeed(WakeNotifier, {
    wakePage: () => Effect.void,
    wakeInterrupted: () => Effect.void,
    wakeRetryAt: () => Effect.succeed(null),
    nameAdmittedThread: () => Effect.void,
    titleUntitledThreads: () => Effect.succeed(true),
  });
  const commentedPage = Effect.fnUntraced(function* (agoMs: number) {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const temp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-listed-" });
    yield* cmdInit(pathService.join(temp, "page"), { selected: [] });
    const pageDir = yield* canonicalPath(pathService.join(temp, "page"));
    yield* fs.writeFileString(
      pathService.join(pageDir, "index.html"),
      "<!doctype html><html><head><title>Listed</title></head><body><main><p>Hello</p></main></body></html>",
    );
    yield* activateSource(pageDir);
    const sent = DateTime.subtract(yield* DateTime.now, { milliseconds: agoMs });
    yield* fs.writeFileString(
      pathService.join(pageDir, "events.jsonl"),
      `${JSON.stringify({
        kind: "comment",
        author: "user",
        revision: 1,
        text: "Still there?",
        attention: true,
        id: "c0000001",
        ts: DateTime.formatIso(sent),
      })}\n`,
      { flag: "a" },
    );
    return pageDir;
  });
  const listedActivity = Effect.fnUntraced(function* (pageDir: string) {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* pageListingPath(pageDir);
    if (!(yield* fs.exists(file))) return null;
    const { activity } = JSON.parse(yield* fs.readFileString(file)) as {
      readonly activity: { readonly state: string; readonly reason: string | null };
    };
    return `${activity.state} ${activity.reason}`;
  });

  it("lists a comment as undelivered once two minutes pass, though only the clock moved", async () => {
    const pages = Layer.mergeAll(ServingRuntime.layer, quietWake).pipe(
      Layer.provideMerge(BaseDeps),
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const pageDir = yield* commentedPage(115_000);
          const source = yield* makeLivePageSource(pageDir);
          yield* source.stateFor(undefined);
          yield* startListingPublisher({
            pageDir,
            serverId: "srv",
            url: "http://127.0.0.1:12345/abcd/",
            readListing: source.pageListing,
            onFileChange: Effect.succeed(Stream.never),
          });
          const seen: Array<string | null> = [];
          while (seen.at(-1) !== "stalled undelivered") {
            const listed = yield* listedActivity(pageDir);
            if (listed !== (seen.at(-1) ?? null)) seen.push(listed);
            yield* Effect.sleep("20 millis");
          }
          expect(seen).toEqual(["waiting null", "stalled undelivered"]);
        }),
      ).pipe(Effect.provide(pages)),
    );
  });

  it("goes on listing a page after a defect in reading it", async () => {
    const pages = Layer.mergeAll(ServingRuntime.layer, quietWake).pipe(
      Layer.provideMerge(BaseDeps),
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const pageDir = yield* commentedPage(0);
          const source = yield* makeLivePageSource(pageDir);
          let reads = 0;
          yield* startListingPublisher({
            pageDir,
            serverId: "srv",
            url: "http://127.0.0.1:12345/abcd/",
            readListing: Effect.suspend(() =>
              (reads += 1) === 1
                ? Effect.die(new Error("the fold broke"))
                : source.pageListing,
            ),
          });
          while ((yield* listedActivity(pageDir)) === null) {
            yield* Effect.sleep("20 millis");
          }
        }),
      ).pipe(Effect.provide(pages)),
    );
  });

  it("records why a wake failed once while the cause stays, whatever finds nothing to do between", async () => {
    const unread = Effect.fail(new RefusedError({ reason: "the log can't be read" }));
    let looks = 0;
    const broken = Layer.effect(
      Wake,
      Effect.map(Wake, (wake) =>
        Wake.of({
          ...wake,
          wakePage: () => unread,
          wakeInterrupted: () =>
            Effect.suspend(() => ((looks += 1) === 1 ? unread : Effect.succeed(false))),
        }),
      ),
    );
    const layer = WakeNotifier.liveLayer.pipe(
      Layer.provide(broken),
      Layer.provideMerge(BaseDeps),
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const temp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-untold-" });
          const pageDir = pathService.join(temp, "page");
          yield* cmdInit(pageDir, { selected: [] });
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            "<!doctype html><html><head><title>Untold</title></head><body><main><p>Hello</p></main></body></html>",
          );
          yield* activateSource(pageDir);
          const notifier = yield* WakeNotifier;
          const live = yield* (yield* Presence).liveFacts(pageDir, null);
          const { record } = yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Still there?",
            }),
          );
          for (let look = 0; look < 2; look += 1) {
            yield* notifier.wakeInterrupted(pageDir, live);
            yield* notifier.wakePage(pageDir, record);
          }
          const failures = (yield* readObservations(pageDir)).filter(
            (each) => each["type"] === "wake_failed",
          );
          expect(failures).toHaveLength(1);
          expect(failures[0]!["detail"]).toContain("the log can't be read");
        }),
      ).pipe(Effect.provide(layer)),
    );
  });

  it("tears down the news broadcaster on last unsubscribe and re-acquires cleanly", async () => {
    const pages = ServingRuntime.layer.pipe(Layer.provideMerge(BaseDeps));
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const temp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-news-sub-" });
          const pageDir = pathService.join(temp, "page");
          yield* cmdInit(pageDir, { selected: [] });
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            "<!doctype html><html><head><title>Sub</title></head><body><main><p>Hi</p></main></body></html>",
          );
          yield* activateSource(pageDir);

          const source = yield* makeLivePageSource(pageDir);
          const draftsOf = (frame: NewsFrame) =>
            (
              JSON.parse(frame.data) as {
                readonly drafts: { readonly store: string; readonly version: number };
              }
            ).drafts;

          const waitForDrafts = (
            received: Queue.Dequeue<NewsFrame>,
            expected: { readonly store: string; readonly version: number },
          ) =>
            Effect.gen(function* () {
              while (true) {
                const drafts = draftsOf(yield* Queue.take(received));
                if (
                  drafts.store === expected.store &&
                  drafts.version === expected.version
                ) {
                  return;
                }
              }
            });

          // Subscriber 1 connects, sees initial news + pushed draft, then closes.
          yield* Effect.scoped(
            Effect.gen(function* () {
              const received = yield* Queue.unbounded<NewsFrame>();
              yield* source
                .subscribeNews({ includePages: false, isSample: false })
                .pipe(
                  Stream.runForEach((frame) => Queue.offer(received, frame)),
                  Effect.forkScoped,
                );
              expect((yield* Queue.take(received)).event).toBe("news");
              yield* source.notifyDrafts({ store: "s1", version: 1 });
              yield* waitForDrafts(received, { store: "s1", version: 1 });
            }),
          );

          // While idle, notifyDrafts updates the ref cheaply without any running pump or watch,
          // and the next subscriber still refreshes from disk and re-acquires cleanly.
          yield* source.notifyDrafts({ store: "s1", version: 99 });
          yield* Effect.scoped(
            Effect.gen(function* () {
              const received = yield* Queue.unbounded<NewsFrame>();
              yield* source
                .subscribeNews({ includePages: false, isSample: false })
                .pipe(
                  Stream.runForEach((frame) => Queue.offer(received, frame)),
                  Effect.forkScoped,
                );
              expect(draftsOf(yield* Queue.take(received)).store).not.toBe("s1");
              yield* source.notifyDrafts({ store: "s2", version: 5 });
              yield* waitForDrafts(received, { store: "s2", version: 5 });
            }),
          );
        }),
      ).pipe(Effect.provide(pages)),
    );
  });

  it("fires acceptEvent onAppended immediately after commit, before wakePage and nameAdmittedThread", async () => {
    const order: Array<string> = [];
    const wakeLayer = noopWakeLayer({
      wakePage: () =>
        Effect.sync(() => {
          order.push("wakePage");
        }),
      nameAdmittedThread: () =>
        Effect.sync(() => {
          order.push("nameAdmittedThread");
        }),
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

describe("server/serving/delivery unavailable assets", () => {
  it("drops unavailable attributes and <source> elements and omits unavailable CSS declarations and @import rules", () => {
    const html = [
      "<!doctype html>",
      '<html lang="en"><head><title>Offline</title>',
      '<link rel="stylesheet" href="/page/main.css" media="screen" title="Main">',
      '<link rel="icon" href="/page/icon.svg">',
      "<style>",
      '@import "/page/missing.css" screen;',
      "@media screen { #words { color: rgb(12, 34, 56); background: url(/media/a.png) !important; } }",
      '#imgset { background-image: image-set("/page/icon.svg" 1x, "/page/icon-2.svg" 2x); border: 1px solid; }',
      "</style>",
      "</head><body>",
      '<img id="poster" src="/media/a.png?q=1#f" alt="Poster">',
      '<img id="responsive" srcset="/page/icon.svg 1x, /page/icon-2.svg 2x" alt="Resp">',
      '<img id="widths" srcset="/page/a.png 300w, /page/b.png 600w" alt="Widths">',
      '<picture><source srcset="/page/icon.svg 1x, /page/icon-2.svg 2x"><img id="pic" src="/page/icon.svg" alt="Pic"></picture>',
      '<video controls poster="/media/a.png" src="/media/v.mp4"><source src="/media/v.mp4" type="video/mp4"></video>',
      '<svg><image href="/page/icon.svg"></image></svg>',
      '<lf-compare id="c" data-before="/media/a.png"></lf-compare>',
      '<div id="layout" style="display:grid;grid-template-columns:1fr 1fr;background:url(/media/a.png)">Ok</div>',
      '<a id="ext" href="https://example.com">Ext</a>',
      "</body></html>",
    ].join("\n");

    const composed = composeDocument({
      document: parseSourceDocument(html),
      revision: 1,
      version: null,
      executable: "exec-1",
      resources: new Map(),
      registry: {},
      delivery: {
        address: () => undefined,
        inlineStylesheet: (logical) =>
          logical === "/page/main.css" ? "body { color: navy; }" : undefined,
      },
    });

    // Unavailable resource attributes are removed entirely (never written as attr="").
    expect(composed).not.toContain('src=""');
    expect(composed).not.toContain("srcset=");
    expect(composed).not.toContain("poster=");
    expect(composed).not.toContain("data-before=");
    expect(composed).not.toContain("<source");
    expect(composed).not.toContain('href="/page/icon.svg"');
    // Alt text, external links, and <link> media/title attributes remain.
    expect(composed).toContain('alt="Poster"');
    expect(composed).toContain('alt="Resp"');
    expect(composed).toContain('alt="Widths"');
    expect(composed).toContain('href="https://example.com"');
    expect(composed).toContain(
      '<style media="screen" title="Main">body { color: navy; }</style>',
    );
    // Unavailable CSS declarations and @import rules are omitted while sibling declarations stay.
    expect(composed).not.toContain("/page/missing.css");
    expect(composed).not.toContain("/media/a.png");
    expect(composed).not.toContain("image-set");
    expect(composed).toContain("color: rgb(12, 34, 56);");
    expect(composed).toContain("border: 1px solid;");
    expect(composed).toContain("display:grid;grid-template-columns:1fr 1fr;");

    // Rewriting available srcset/image-set keeps descriptors (1x, 2x, 300w) intact.
    const available = composeDocument({
      document: parseSourceDocument(
        '<!doctype html><html><head><style>.x { background-image: image-set("/page/a.png" 1x, "/page/b.png" 2x); }</style></head>' +
          '<body><img srcset="/page/a.png 300w, /page/b.png 600w"></body></html>',
      ),
      revision: 1,
      version: null,
      executable: "exec-1",
      resources: new Map(),
      registry: {},
      delivery: {
        address: (ref) => `urn:embed:${ref}`,
      },
    });
    expect(available).toContain(
      'srcset="urn:embed:/page/a.png 300w, urn:embed:/page/b.png 600w"',
    );
    expect(available).toContain(
      'image-set("urn:embed:/page/a.png" 1x, "urn:embed:/page/b.png" 2x)',
    );

    // Direct rebaseCss check: mixed available + unavailable in one declaration omits the declaration cleanly.
    const mixed = rebaseCss(
      ".a { color: red; background: url(/page/ok.png), url(/media/gone.png); font-weight: bold; }",
      "/index.html",
      (ref) => (ref.startsWith("/page/") ? `urn:embed:${ref}` : undefined),
    );
    expect(mixed).toContain("color: red;");
    expect(mixed).toContain("font-weight: bold;");
    expect(mixed).not.toContain("background:");
    expect(mixed).not.toContain("gone.png");
  });
});
