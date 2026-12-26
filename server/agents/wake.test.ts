import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Clock, ConfigProvider, Effect, Fiber, FileSystem, Layer, Path } from "effect";
import { HttpClient, HttpClientError } from "effect/http";
import { FileLock } from "../platform/file-lock";
import { Leases, WAITER_LOCK } from "../platform/leases";
import { ProcessInfo } from "../platform/process-info";
import { retryDelaySeconds } from "../platform/util";
import { withActivatedPage } from "../records/activation";
import { readEvents } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { RevisionCache } from "../source/revisions";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { pageKeyOfCanonical, StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { Presence } from "./presence";
import type { NudgeBackoff } from "./schemas";
import { ServerControl } from "./server-control";
import { Sessions } from "./sessions";
import {
  leftLine,
  markFailed,
  markNudged,
  MAX_WAKE_ATTEMPTS,
  Wake,
  wakeDue,
  wakeRetryAtFromState,
} from "./wake";
import { watchBetweenTurns } from "./watch";

const DeadHttpLayer = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          request,
          cause: new Error("unreachable"),
        }),
      }),
    ),
  ),
);

const makeWakeLayer = (
  env: Record<string, string | undefined>,
  nudged?: Array<string>,
  fails: Array<Effect.Effect<void>> = [],
) => {
  const envLayer = ConfigProvider.layer(ConfigProvider.fromEnvRecord(env));
  const infra = Layer.mergeAll(
    StateHome.layer.pipe(Layer.provide(envLayer)),
    Layer.orDie(FileLock.layer),
    ProcessInfo.layer,
    RevisionCache.layer,
    DeadHttpLayer,
    envLayer,
  );
  const mid = Layer.mergeAll(
    Leases.layerNoDeps,
    Sessions.layer,
    PageServices.layer,
  ).pipe(Layer.provideMerge(infra));
  const harnessesLayer = (
    nudged === undefined
      ? Harnesses.layer
      : Layer.effect(
          Harnesses,
          Effect.map(Harnesses, (harnesses) =>
            Harnesses.of({
              ...harnesses,
              nudge: (_harness, line, options) =>
                Effect.sync(() => {
                  nudged.push(line());
                  if (options.onFailure) fails.push(options.onFailure(1, "gone"));
                  return true;
                }),
            }),
          ),
        ).pipe(Layer.provide(Harnesses.layer))
  ).pipe(Layer.provideMerge(mid));
  const claimsLayer = Claims.layer.pipe(Layer.provideMerge(harnessesLayer));
  const presenceLayer = Presence.layer.pipe(Layer.provideMerge(claimsLayer));
  const deliveryLayer = Delivery.layer.pipe(Layer.provideMerge(presenceLayer));
  return Wake.layer.pipe(
    Layer.provideMerge(deliveryLayer),
    Layer.provideMerge(BunServices.layer),
  );
};

describe("agents/wake", () => {
  it("escalates wake backoff exponentially to terminal failed after MAX_WAKE_ATTEMPTS", () => {
    const ending = "turn-1@2026-12-24T12:00:00Z";
    assert.strictEqual(wakeDue(undefined, ending, 100), true);

    let state: NudgeBackoff | undefined = markNudged(undefined, ending);
    assert.strictEqual(state.state, "nudged");
    assert.strictEqual(state.attempts, 0);
    assert.strictEqual(wakeDue(state, ending, 100), false);
    assert.isUndefined(markFailed(state, "other@ts", { nowSeconds: 1000 }));

    // Failures 1..5 enter backoff with increasing retryAt deadlines.
    for (let attempt = 1; attempt < MAX_WAKE_ATTEMPTS; attempt += 1) {
      state = markFailed(state, ending, { nowSeconds: 1000, allowBackoff: true });
      assert.isDefined(state);
      assert.strictEqual(state!.state, "backoff");
      assert.strictEqual(state!.attempts, attempt);
      assert.isNotNull(state!.retryAt);
      assert.strictEqual(wakeDue(state, ending, 1000), false);
      assert.strictEqual(wakeDue(state, ending, state!.retryAt!), true);
    }

    // Attempt 6 hits terminal `failed`.
    state = markFailed(state, ending, { nowSeconds: 2000, allowBackoff: true });
    assert.isDefined(state);
    assert.strictEqual(state!.state, "failed");
    assert.strictEqual(state!.attempts, MAX_WAKE_ATTEMPTS);
    assert.strictEqual(wakeDue(state, ending, 999_999), false);

    // A new turn ending resets eligibility immediately.
    assert.strictEqual(wakeDue(state, "turn-2@2026-12-24T12:05:00Z", 2001), true);

    // Retry delay ladder caps at 30 s.
    assert.deepStrictEqual(
      [1, 2, 3, 4, 5, 6, 7].map(retryDelaySeconds),
      [1, 2, 4, 8, 16, 30, 30],
    );

    // Retry deadline lookup from unified SessionState.
    const backoff = markFailed(markNudged(undefined, ending), ending, {
      nowSeconds: 500,
    })!;
    assert.strictEqual(
      wakeRetryAtFromState({ nudgeBackoff: { pk1: backoff } }, "pk1", ending),
      backoff.retryAt,
    );
  });

  it.live(
    "detects leftOwed, records one-shot reminders, formats lines, and stores noteWoken in SessionState",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wake-test-" });
        const stateHome = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default"],
          }),
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Wake</title></head><body><p>Hello</p></body></html>",
        );

        const env = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "sess-wake",
          CLAUDE_PID: String(process.pid),
        };
        const layer = makeWakeLayer(env);

        yield* Effect.gen(function* () {
          const claims = yield* Claims;
          const harnesses = yield* Harnesses;
          const sessions = yield* Sessions;
          const delivery = yield* Delivery;
          const wake = yield* Wake;

          const harness = (yield* harnesses.fromEnv)!;
          const claim = yield* claims.prepare(harness, pageDir, dir);
          yield* claims.publish(pageDir, claim);
          yield* sessions.promptTurn(harness.session, "t-1");
          yield* withActivatedPage(pageDir, () => Effect.void);

          // User asks a question AND agent has a waiting own task; turn picks up & closes without answering.
          const { msg, ownTask } = yield* withPageTransaction(pageDir, {}, (txn) =>
            Effect.gen(function* () {
              const { record: ownTask } = yield* txn.appendAdmitted({
                kind: "task",
                author: "agent",
                agent: "Claude",
                session: harness.session,
                subject: { kind: "page" },
                title: "Verify cache invalidation",
              });
              const { record: msg } = yield* txn.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Did the migration succeed?",
              });
              yield* delivery.recordPickup(txn, [msg], {
                session: harness.session,
                turn: "t-1",
              });
              yield* delivery.recordAck(txn, msg.seq);
              return { msg, ownTask };
            }),
          );
          yield* sessions.closeTurn(harness.session, { turnId: "t-1" });

          const left = yield* withPageTransaction(pageDir, {}, (txn) =>
            wake.leftOwed(txn),
          );
          assert.isNotNull(left);
          assert.strictEqual(left!.updates.length, 1);
          assert.strictEqual(left!.updates[0]!.input, msg.id);
          assert.strictEqual(left!.ownTasks.length, 1);
          assert.strictEqual(left!.ownTasks[0]!.id, ownTask.id);

          const events = yield* readEvents(pageDir);
          const line = leftLine(pageDir, events, left!);
          assert.include(line, "Did the migration succeed?");
          assert.include(line, "leaf thread reply");
          // Hold D: clean punctuation (no `.,`), and all 5 task states offered!
          assert.notInclude(line, ".,");
          assert.include(line, "running --text");
          assert.include(line, "on_hold --text");
          assert.include(line, "`later`");
          assert.include(line, "done|dropped --text");

          // Recording the reminder suppresses subsequent leftOwed reminders for the same item.
          yield* withPageTransaction(pageDir, {}, (txn) =>
            wake.recordReminder(txn, left!),
          );
          const secondCheck = yield* withPageTransaction(pageDir, {}, (txn) =>
            wake.leftOwed(txn),
          );
          assert.isNull(secondCheck);

          // `noteWoken` records `lastWake` in unified SessionState without mutating PageClaim.
          yield* wake.noteWoken(harness.session);
          const sessionState = yield* sessions.readState(harness.session);
          assert.isDefined(sessionState?.lastWake);
          assert.isTrue(sessionState!.lastWake!.ending.startsWith("t-1@"));

          // `inputLine` quotes the user's message.
          const inLine = yield* wake.inputLine(pageDir, events, [msg]);
          assert.include(inLine, pageDir);
          assert.include(inLine, "Did the migration succeed?");

          // Backoff stored in SessionState is readable via wakeRetryAt.
          const pageKey = pageKeyOfCanonical(pageDir);
          const resolved = yield* claims.read(pageDir);
          assert.isNotNull(resolved);
          const ending = sessionState!.lastWake!.ending;
          const bo = markFailed(markNudged(undefined, ending), ending, {
            nowSeconds: 1000,
          })!;
          yield* sessions.updateState(harness.session, (cur) =>
            Effect.succeed([
              { ...cur, nudgeBackoff: { [pageKey]: bo } },
              undefined,
            ] as const),
          );
          assert.strictEqual(yield* wake.wakeRetryAt(resolved), bo.retryAt);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("leaves a resumed session's unfinished work to the user's next prompt", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wake-test-" });
      const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
      yield* fs.makeDirectory(pageDir, { recursive: true });
      yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
      yield* fs.writeFileString(
        pathService.join(pageDir, "layer.json"),
        JSON.stringify({
          format: `leaf-layer/${KERNEL_PROTOCOL}`,
          packages: ["default"],
        }),
      );
      yield* fs.writeFileString(
        pathService.join(pageDir, "index.html"),
        "<!doctype html><html><head><title>Shelves</title></head><body><p>Hello</p></body></html>",
      );
      const nudged: Array<string> = [];
      const layer = makeWakeLayer(
        {
          XDG_STATE_HOME: pathService.join(dir, "state"),
          CLAUDE_CODE_SESSION_ID: "sess-resumed",
          CLAUDE_PID: String(process.pid),
        },
        nudged,
      );

      yield* Effect.gen(function* () {
        const claims = yield* Claims;
        const harnesses = yield* Harnesses;
        const sessions = yield* Sessions;
        const wake = yield* Wake;

        const harness = (yield* harnesses.fromEnv)!;
        yield* claims.publish(pageDir, yield* claims.prepare(harness, pageDir, dir));
        yield* sessions.promptTurn(harness.session, "t-1");
        yield* withActivatedPage(pageDir, () => Effect.void);
        yield* withPageTransaction(pageDir, {}, (txn) =>
          txn.appendAdmitted({
            kind: "task",
            author: "agent",
            agent: "Claude",
            session: harness.session,
            subject: { kind: "page" },
            title: "Order the brackets",
          }),
        );
        yield* sessions.closeTurn(harness.session, { turnId: "t-1" });
        yield* sessions.endSession(harness.session);
        const ended = (yield* sessions.readLifecycle(harness.session))!;
        yield* sessions.takeUp(ended, { kind: "pid", pid: process.pid });

        yield* wake.wakePendingPage(pageDir, { onlyInterrupted: true });
        yield* wake.wakePendingPage(pageDir);
        assert.deepStrictEqual(nudged, []);

        yield* withPageTransaction(pageDir, {}, (txn) =>
          txn.appendAdmitted({
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Are they steel?",
          }),
        );
        yield* wake.wakePendingPage(pageDir, { onlyInterrupted: true });
        assert.strictEqual(nudged.length, 1);
        assert.include(nudged[0], "Are they steel?");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("wakes a turn's ending once, by the server's wake or the watch's", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wake-test-" });
      const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
      yield* fs.makeDirectory(pageDir, { recursive: true });
      yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
      yield* fs.writeFileString(
        pathService.join(pageDir, "layer.json"),
        JSON.stringify({
          format: `leaf-layer/${KERNEL_PROTOCOL}`,
          packages: ["default"],
        }),
      );
      yield* fs.writeFileString(
        pathService.join(pageDir, "index.html"),
        "<!doctype html><html><head><title>Shelves</title></head><body><p>Hello</p></body></html>",
      );
      const nudged: Array<string> = [];
      const fails: Array<Effect.Effect<void>> = [];
      const layer = Layer.merge(
        makeWakeLayer(
          {
            XDG_STATE_HOME: pathService.join(dir, "state"),
            CLAUDE_CODE_SESSION_ID: "sess-twice",
            CLAUDE_PID: String(process.pid),
          },
          nudged,
          fails,
        ),
        Layer.succeed(ServerControl, {
          revive: () => Effect.undefined,
          moveServer: () => Effect.void,
        }),
      );

      yield* Effect.gen(function* () {
        const claims = yield* Claims;
        const sessions = yield* Sessions;
        const wake = yield* Wake;
        const harness = (yield* (yield* Harnesses).fromEnv)!;
        yield* claims.publish(pageDir, yield* claims.prepare(harness, pageDir, dir));
        yield* sessions.promptTurn(harness.session, "t-1");
        yield* withActivatedPage(pageDir, () => Effect.void);
        yield* (yield* PageServices).writeService(pageDir, {
          host: "127.0.0.1",
          bind: "127.0.0.1",
          port: 1,
          enabled: false,
          lifetime: "session",
          runtime: { path: dir, dirty: false },
          serverId: "",
        });
        yield* withPageTransaction(pageDir, {}, (txn) =>
          txn.appendAdmitted({
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Are they steel?",
          }),
        );
        yield* sessions.closeTurn(harness.session, { turnId: "t-1" });
        const stop = { hook_event_name: "Stop", session_id: harness.session };

        // The server's wake comes first, whoever waits on the page from a bare shell, and
        // the watch of the same Stop starts after it.
        const leases = yield* Leases;
        const wait = pathService.join(pageDir, WAITER_LOCK);
        yield* leases.takeLease(wait);
        assert.isTrue(yield* leases.leaseSpeaksHere(wait));
        yield* wake.wakePendingPage(pageDir);
        assert.strictEqual(nudged.length, 1);
        assert.isNull(yield* watchBetweenTurns(harness, stop, { maxPasses: 1 }));

        // Where that wake fails, the watch, which stayed up, wakes in its place.
        const watching = yield* Effect.forkChild(watchBetweenTurns(harness, stop));
        yield* Effect.sleep("300 millis");
        assert.isUndefined(watching.pollUnsafe());
        yield* fails[0]!;
        assert.include(yield* Fiber.join(watching), "Are they steel?");

        // An ending that nobody woke is the next one: the second try goes ahead.
        yield* sessions.promptTurn(harness.session, "t-2");
        yield* sessions.closeTurn(harness.session, { turnId: "t-2" });
        yield* sessions.updateState(harness.session, (cur) =>
          Effect.succeed([
            {
              ...cur,
              wokenByPage: {
                [pageDir]: { ...cur.wokenByPage![pageDir]!, wakes: 1 },
              },
            },
            undefined,
          ] as const),
        );
        assert.include(
          yield* watchBetweenTurns(harness, stop, { maxPasses: 1 }),
          "Are they steel?",
        );

        // A wake that nobody answers, as one Claude Code holds for the user to allow,
        // holds the watch off for a few seconds and no longer.
        const clock = yield* Clock.Clock;
        const watchAfter = (seconds: number) =>
          Effect.gen(function* () {
            yield* sessions.updateState(harness.session, (cur) =>
              Effect.succeed([{ ...cur, wokenByPage: undefined }, undefined] as const),
            );
            const now = () => clock.currentTimeMillisUnsafe() + seconds * 1000;
            return yield* watchBetweenTurns(harness, stop, { maxPasses: 1 }).pipe(
              Effect.provideService(Clock.Clock, {
                ...clock,
                currentTimeMillis: Effect.sync(now),
                currentTimeMillisUnsafe: now,
                currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
                monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
                sleep: (duration) => clock.sleep(duration),
              }),
            );
          });
        assert.isNull(yield* watchAfter(1));
        assert.include(yield* watchAfter(6), "Are they steel?");

        // The watch can wake the session just before the Stop hook records that its turn
        // ended. That wake holds off the Stop's own watch and the server.
        yield* sessions.promptTurn(harness.session, "t-3");
        yield* wake.noteWoken(harness.session);
        yield* sessions.closeTurn(harness.session, { turnId: "t-3" });
        assert.isFalse(yield* wake.wakePendingPage(pageDir));
        assert.isNull(yield* watchAfter(1));
        assert.include(yield* watchAfter(6), "Are they steel?");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
