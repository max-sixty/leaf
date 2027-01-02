import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Clock, Deferred, Duration, Effect, Fiber, FileSystem, Path } from "effect";
import { FileLock } from "../platform/file-lock";
import { Leases, WAITER_LOCK } from "../platform/leases";
import { retryDelaySeconds } from "../platform/util";
import { withActivatedPage } from "../records/activation";
import { readEvents } from "../records/events";
import { appendComment } from "../records/test-helpers";
import { withPageTransaction } from "../records/transaction";
import { PageServices } from "../serving/service-record";
import { canonicalPath, EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { pageKeyOfCanonical } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import type { NudgeBackoff } from "./schemas";
import { Sessions } from "./sessions";
import {
  claimSession,
  fakeServing,
  forkWatchUntilParked,
  harnessOverrides,
  initPage,
  makeAgentTestLayer,
  withAgentEnv,
} from "./test-helpers";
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

const makeWakeLayer = (
  env: Record<string, string | undefined>,
  nudged?: Array<string>,
  fails: Array<Effect.Effect<void>> = [],
) =>
  makeAgentTestLayer(
    env,
    nudged === undefined
      ? {}
      : {
          wrapHarnesses: harnessOverrides({
            nudge: (line, options) =>
              Effect.sync(() => {
                nudged.push(line());
                if (options.onFailure) fails.push(options.onFailure(1, "gone"));
                return true;
              }),
          }),
        },
  );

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
          // Punctuation stays clean (no `.,`) and all 5 task states are offered.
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
      const layer = makeWakeLayer(
        {
          XDG_STATE_HOME: pathService.join(dir, "state"),
          CLAUDE_CODE_SESSION_ID: "sess-twice",
          CLAUDE_PID: String(process.pid),
        },
        nudged,
        fails,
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
        const watching = yield* forkWatchUntilParked(watchBetweenTurns(harness, stop));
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

        // A watch waiting on the page lock while the server wakes and records `lastWake`
        // must read the updated state inside the transaction rather than double-waking.
        yield* sessions.promptTurn(harness.session, "t-4");
        yield* sessions.closeTurn(harness.session, { turnId: "t-4" });
        // `watchAfter` recorded its wakes ahead of the real clock.
        yield* sessions.updateState(harness.session, (cur) =>
          Effect.succeed([
            { ...cur, lastWake: undefined, wokenByPage: undefined },
            undefined,
          ] as const),
        );
        const fileLock = yield* FileLock;
        const pageLog = pathService.join(pageDir, EVENTS_FILE);
        const reachedLock = yield* Deferred.make<void>();
        const watchingLocked = yield* withPageTransaction(pageDir, {}, () =>
          Effect.gen(function* () {
            const fiber = yield* Effect.forkChild(
              watchBetweenTurns(harness, stop, { maxPasses: 1 }).pipe(
                Effect.provideService(
                  FileLock,
                  FileLock.of({
                    ...fileLock,
                    withLock: (lockPath, use, opts) =>
                      (lockPath === pageLog
                        ? Deferred.succeed(reachedLock, undefined)
                        : Effect.void
                      ).pipe(Effect.andThen(fileLock.withLock(lockPath, use, opts))),
                  }),
                ),
              ),
            );
            yield* Effect.raceFirst(Deferred.await(reachedLock), Fiber.await(fiber));
            assert.isUndefined(fiber.pollUnsafe());
            yield* wake.noteWoken(harness.session);
            return fiber;
          }),
        );
        assert.isNull(yield* Fiber.join(watchingLocked));
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "wakes the process that takes over from one that died just after a wake",
    () =>
      Effect.gen(function* () {
        const nudged: Array<string> = [];
        yield* withAgentEnv(
          {
            prefix: "leaf-wake-test-",
            harness: "claude-code",
            sid: "sess-crashed",
            harnessOverrides: {
              nudge: (line) => Effect.sync(() => (nudged.push(line()), true)),
            },
          },
          ({ dir, path }) =>
            Effect.gen(function* () {
              const sessions = yield* Sessions;
              const page = yield* initPage(path.join(dir, "page"));
              yield* claimSession(page, { id: "sess-crashed" });
              yield* sessions.promptTurn("sess-crashed", "t-1");
              yield* sessions.closeTurn("sess-crashed");
              yield* appendComment(page, "Shorten this.");
              yield* fakeServing(page);
              const harness = (yield* (yield* Harnesses).fromEnv)!;
              assert.isNotNull(
                yield* watchBetweenTurns(
                  harness,
                  { hook_event_name: "Stop" },
                  { maxPasses: 1 },
                ),
              );
              const died = (yield* sessions.readLifecycle("sess-crashed"))!;
              yield* sessions.takeUp(died, { kind: "pid", pid: process.pid });
              yield* (yield* Wake).wakePendingPage(page, { onlyInterrupted: true });
              assert.strictEqual(nudged.length, 1);
            }),
        );
      }),
  );

  it.live("watches on while the session's only page can't be read", () =>
    withAgentEnv(
      { prefix: "leaf-wake-test-", harness: "claude-code", sid: "sess-unread" },
      ({ dir, env, path }) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const sessions = yield* Sessions;
          const page = yield* initPage(path.join(dir, "page"));
          yield* claimSession(page, { id: "sess-unread" });
          yield* fakeServing(page);
          yield* sessions.promptTurn("sess-unread", "t-1");
          yield* sessions.closeTurn("sess-unread");
          const revisions = path.join(page, "revisions");
          yield* fs.rename(revisions, `${revisions}-away`);

          const harness = (yield* (yield* Harnesses).fromEnv)!;
          // A process of its own, which has read nothing of the page yet.
          const watching = yield* forkWatchUntilParked(
            watchBetweenTurns(harness, { hook_event_name: "Stop" }).pipe(
              Effect.provide(makeAgentTestLayer(env)),
            ),
          );
          yield* fs.rename(`${revisions}-away`, revisions);
          yield* appendComment(page, "Shorten this.");
          assert.include((yield* Fiber.join(watching)) ?? "", "Shorten this.");
        }),
    ),
  );

  it.live(
    "rests between looks, unless it holds a wake back until the clock allows",
    () =>
      withAgentEnv(
        { prefix: "leaf-wake-test-", harness: "claude-code", sid: "sess-rests" },
        ({ dir, path }) =>
          Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* initPage(path.join(dir, "page"));
            yield* claimSession(page, { id: "sess-rests" });
            yield* fakeServing(page);
            const harness = (yield* (yield* Harnesses).fromEnv)!;
            // What the watch waits for once its first pass has read the page; its feed's own
            // look is the other long sleep.
            const restAfterOnePass = Effect.gen(function* () {
              const slept: Array<Duration.Duration> = [];
              const parked = yield* Deferred.make<void>();
              const watching = yield* watchBetweenTurns(harness, {
                hook_event_name: "Stop",
              }).pipe(
                Effect.updateService(Clock.Clock, (clock) =>
                  Object.assign(Object.create(clock) as Clock.Clock, {
                    sleep: (duration: Duration.Duration) => {
                      if (Duration.toSeconds(duration) < 5)
                        return clock.sleep(duration);
                      slept.push(duration);
                      return (
                        slept.length === 2
                          ? Deferred.succeed(parked, undefined)
                          : Effect.void
                      ).pipe(Effect.andThen(Effect.never));
                    },
                  }),
                ),
                Effect.forkChild,
              );
              yield* Deferred.await(parked);
              yield* Fiber.interrupt(watching);
              return slept.map(Duration.toSeconds).sort((a, b) => a - b);
            });

            yield* sessions.promptTurn("sess-rests", "t-1");
            yield* sessions.closeTurn("sess-rests");
            assert.deepStrictEqual(yield* restAfterOnePass, [10, 10]);

            // Its turn is still open, so the comment may yet reach the agent in it.
            yield* sessions.promptTurn("sess-rests", "t-2");
            yield* appendComment(page, "Shorten this.");
            assert.deepStrictEqual(yield* restAfterOnePass, [5, 10]);
          }),
      ),
  );
});
