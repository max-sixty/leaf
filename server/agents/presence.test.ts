import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Path,
  PlatformError,
} from "effect";
import { TestClock } from "effect/testing";
import type { PresenceReading } from "../records/activity";
import { canonicalPath, EVENTS_FILE, startLog } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { queuedAgentLines, tellAgent } from "./agent-queue";
import { Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import {
  claimantTurn,
  nudgeDue,
  Presence,
  PRESENCE_CACHE_TTL,
  presenceFingerprint,
  readNeighborCandidates,
  readPageListing,
  takesInput,
  turnEnding,
} from "./presence";
import { FileLock } from "../platform/file-lock";
import { SERVER_LOCK } from "../platform/leases";
import { writeLeaseFd } from "../platform/fs-ops";
import { PREVIEW_FILE } from "../serving/service-record";
import { CHANGES_SUFFIX } from "./schemas";
import { cmdSessionList, cmdSessionSet } from "./session-changes";
import { Sessions } from "./sessions";
import { makeAgentTestLayer } from "./test-helpers";

describe("agents/presence, agent-queue, session-changes", () => {
  it("computes claimantTurn, nudgeDue, takesInput, turnEnding, and fingerprints", () => {
    const now = DateTime.makeUnsafe("2026-12-24T12:10:00.000Z");
    const openPresent: PresenceReading = {
      session_alive: true,
      listening: false,
      turn_takes_input: true,
      input_wakes: true,
      claim_session: "sess-1",
      claimed_at: "2026-12-24T12:00:00.000Z",
      session_began: "2026-12-24T12:00:00.000Z",
      turn: "t-1",
      turn_opened: "2026-12-24T12:05:00.000Z",
      turn_closed: null,
      handoff: {},
      unanswered_wake: null,
      live_turn: { state: "busy", since: "2026-12-24T12:06:00.000Z" },
      cursor: 0,
    };
    const running = claimantTurn(openPresent, [], now);
    assert.strictEqual(running.running, true);
    assert.strictEqual(running.ended, null);
    assert.strictEqual(takesInput(openPresent, running), true);
    assert.strictEqual(nudgeDue(openPresent, running), false);

    const idlePresent: PresenceReading = {
      ...openPresent,
      live_turn: { state: "idle", since: "2026-12-24T12:07:00.000Z" },
    };
    const interrupted = claimantTurn(idlePresent, [], now);
    assert.strictEqual(interrupted.running, false);
    assert.isNotNull(interrupted.ended);
    assert.strictEqual(takesInput(idlePresent, interrupted), false);
    assert.strictEqual(nudgeDue(idlePresent, interrupted), true);

    const closedPresent: PresenceReading = {
      ...openPresent,
      turn_closed: "2026-12-24T12:08:00.000Z",
      live_turn: null,
    };
    const closed = claimantTurn(closedPresent, [], now);
    assert.strictEqual(closed.running, false);
    assert.strictEqual(nudgeDue(closedPresent, closed), true);

    assert.strictEqual(turnEnding(null), "null@null");
    const fp1 = presenceFingerprint({
      listening: false,
      unanswered_wake: null,
      session_alive: true,
      live_turn: null,
      session_name: "Demo",
      input_wakes: true,
    });
    const fp2 = presenceFingerprint({
      listening: true,
      unanswered_wake: null,
      session_alive: true,
      live_turn: null,
      session_name: "Demo",
      input_wakes: true,
    });
    assert.strictEqual(fp1.length, 8);
    assert.notStrictEqual(fp1, fp2);
  });

  it.effect(
    "expires presenceReading cache after PRESENCE_CACHE_TTL (2s) with TestClock",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pres-ttl-" });
        const stateHome = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");

        const env = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "sess-ttl",
          CLAUDE_PID: String(process.pid),
        };

        const layer = makeAgentTestLayer(env);
        yield* Effect.gen(function* () {
          const presence = yield* Presence;
          const claims = yield* Claims;
          const harnesses = yield* Harnesses;

          // Claim the page first, then read cached presence fingerprint.
          const harness = yield* harnesses.fromEnv;
          assert.isNotNull(harness);
          const claim = yield* claims.prepare(harness!, pageDir, dir);
          yield* claims.publish(pageDir, claim);

          const first = yield* presence.presenceReading(pageDir, "stamp-1");
          assert.strictEqual(first.length, 8);

          // End the session without touching lease files (same cache key).
          const sessions = yield* Sessions;
          yield* sessions.endSession(harness!.session);

          // Within TTL (1s < 2s), cached fingerprint still returns prior value for unchanged filesStamp,
          // while a changed filesStamp refreshes immediately without waiting out TTL.
          yield* TestClock.adjust(Duration.seconds(1));
          const withinTtl = yield* presence.presenceReading(pageDir, "stamp-1");
          assert.strictEqual(withinTtl, first);
          const movedFiles = yield* presence.presenceReading(pageDir, "stamp-2");
          assert.notStrictEqual(movedFiles, first);

          // After TTL expires (> 2s), original key refreshes and sees session_alive === false!
          yield* TestClock.adjust(PRESENCE_CACHE_TTL);
          const refreshed = yield* presence.presenceReading(pageDir, "stamp-1");
          assert.notStrictEqual(refreshed, first);
          const full = yield* presence.presence(pageDir, []);
          assert.strictEqual(full.session_alive, false);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect(
    "deduplicates concurrent presenceReading lookups and does not cache lookup failures",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pres-conc-" });
        const stateHome = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");

        const env = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "sess-conc",
          CLAUDE_PID: String(process.pid),
        };

        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let liveTurnCalls = 0;
        let failNext = false;

        const layer = makeAgentTestLayer(env, {
          wrapHarnesses: (real) =>
            Harnesses.of({
              ...real,
              liveTurn: (harness) =>
                Effect.gen(function* () {
                  liveTurnCalls += 1;
                  if (failNext) {
                    failNext = false;
                    return yield* PlatformError.systemError({
                      _tag: "Unknown",
                      module: "FileSystem",
                      method: "readFile",
                      pathOrDescriptor: pageDir,
                      description: "transient read failure",
                    });
                  }
                  if (liveTurnCalls === 1) {
                    yield* Deferred.succeed(started, undefined);
                    yield* Deferred.await(release);
                  }
                  return yield* real.liveTurn(harness);
                }),
            }),
        });

        yield* Effect.gen(function* () {
          const presence = yield* Presence;
          const claims = yield* Claims;
          const harnesses = yield* Harnesses;

          const harness = (yield* harnesses.fromEnv)!;
          const claim = yield* claims.prepare(harness, pageDir, dir);
          yield* claims.publish(pageDir, claim);

          // Concurrent lookups for the same key coalesce into one liveFacts evaluation.
          const first = yield* Effect.forkChild(
            presence.presenceReading(pageDir, "stamp-shared"),
          );
          yield* Deferred.await(started);
          const second = yield* Effect.forkChild(
            presence.presenceReading(pageDir, "stamp-shared"),
          );
          yield* Effect.yieldNow;
          yield* Deferred.succeed(release, undefined);

          const [fp1, fp2] = yield* Effect.all([Fiber.join(first), Fiber.join(second)]);
          assert.strictEqual(fp1, fp2);
          assert.strictEqual(liveTurnCalls, 1);

          // A transient lookup failure is not cached across immediate retries.
          failNext = true;
          const failed = yield* Effect.flip(
            presence.presenceReading(pageDir, "stamp-fail"),
          );
          assert.strictEqual(failed._tag, "PlatformError");
          const recovered = yield* presence.presenceReading(pageDir, "stamp-fail");
          assert.strictEqual(recovered, fp1);
          assert.strictEqual(liveTurnCalls, 3);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "reads page listings, queues/drains agent lines, and persists session changes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pres-ops-" });
        const stateHome = pathService.join(dir, "state");
        const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
        yield* fs.makeDirectory(pageDir, { recursive: true });

        const listingFile = pathService.join(dir, "listing.json");
        yield* fs.writeFileString(
          listingFile,
          JSON.stringify({
            page: pageDir,
            server_id: "srv-1",
            url: "http://127.0.0.1:8123/",
            title: "Architecture",
            claim_session: null,
            session_name: null,
            session_cwd: null,
            agent: "Agent",
            activity: {
              presence: "here",
              state: "idle",
              reason: null,
              intervention: null,
              detail: "",
              step: null,
              counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
              ts: null,
              next_transition_at: null,
              from_a_newer_leaf: true,
            },
            questions: [
              {
                id: "q-1",
                kind: "widget",
                title: "Pick storage?",
                target: "storage",
                thread: null,
              },
            ],
            threads: { open: 2, unread: 1 },
            unread_threads: [],
          }),
        );

        const candidate = yield* readPageListing(listingFile);
        assert.isDefined(candidate);
        assert.strictEqual(candidate!.listing.title, "Architecture");
        assert.strictEqual(candidate!.listing.presence, "here");
        assert.strictEqual(candidate!.listing.questions, 1);
        assert.deepStrictEqual(candidate!.listing.question_names, ["Pick storage?"]);
        assert.deepStrictEqual(candidate!.listing.threads, { open: 2, unread: 1 });

        // Foreign fields and unreadable shapes fall back to PageListing defaults
        // while keeping unknown extra fields harmlessly (fleet.spec.ts contract).
        const foreignFile = pathService.join(dir, "foreign-key.json");
        yield* fs.writeFileString(
          foreignFile,
          JSON.stringify({
            page: pageDir,
            server_id: "srv-foreign",
            url: "http://127.0.0.1:8124/p/demo/?t=tok",
            title: "Served elsewhere",
            claim_session: "sess-x",
            session_cwd: "/tmp/work",
            agent: "Agent",
            activity: {
              presence: "here",
              state: "dreaming",
              reason: null,
              intervention: null,
              detail: "Dreaming",
              step: null,
              counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
              ts: null,
              next_transition_at: null,
            },
            questions: { count: 3 },
            threads: { open: 1, unread: 0 },
            unread_threads: [],
            weather: "fair",
          }),
        );
        const foreign = yield* readPageListing(foreignFile);
        assert.isDefined(foreign);
        assert.strictEqual(foreign!.raw["page_key"], "foreign-key");
        assert.strictEqual(foreign!.raw["title"], "Served elsewhere");
        assert.strictEqual(foreign!.raw["session_name"], null);
        assert.deepStrictEqual(foreign!.raw["questions"], []);
        assert.strictEqual(foreign!.raw["weather"], "fair");
        assert.deepStrictEqual(foreign!.raw["activity"], {
          presence: "away",
          state: "idle",
          reason: null,
          intervention: null,
          detail: "",
          step: null,
          counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
          ts: null,
          next_transition_at: null,
        });
        assert.strictEqual(foreign!.listing.questions, 0);
        assert.strictEqual(foreign!.listing.presence, "away");

        // Older-Leaf minimal listing missing optional/newer fields fills all defaults.
        const minimalFile = pathService.join(dir, "older-key.json");
        yield* fs.writeFileString(
          minimalFile,
          JSON.stringify({
            page: pageDir,
            server_id: "srv-old",
            url: "http://127.0.0.1:8125/p/old/?t=tok",
          }),
        );
        const minimal = yield* readPageListing(minimalFile);
        assert.isDefined(minimal);
        assert.strictEqual(minimal!.raw["page_key"], "older-key");
        assert.strictEqual(minimal!.raw["title"], "Untitled page");
        assert.strictEqual(minimal!.raw["claim_session"], null);
        assert.strictEqual(minimal!.raw["session_name"], null);
        assert.strictEqual(minimal!.raw["session_cwd"], null);
        assert.strictEqual(minimal!.raw["agent"], "Agent");
        assert.deepStrictEqual(minimal!.raw["questions"], []);
        assert.deepStrictEqual(minimal!.raw["unread_threads"], []);
        assert.deepStrictEqual(minimal!.raw["threads"], { open: 0, unread: 0 });
        assert.strictEqual(minimal!.listing.presence, "away");

        // An activity missing a field falls back whole, while question rows fill their own defaults.
        const partialFile = pathService.join(dir, "partial-key.json");
        yield* fs.writeFileString(
          partialFile,
          JSON.stringify({
            page: pageDir,
            server_id: "srv-partial",
            url: "http://127.0.0.1:8126/p/partial/?t=tok",
            title: "Partial Other Leaf",
            activity: { presence: "gone" },
            questions: [{ id: "q1" }],
            threads: { open: 2, unread: 1 },
          }),
        );
        const partial = yield* readPageListing(partialFile);
        assert.isDefined(partial);
        assert.strictEqual(partial!.listing.presence, "away");
        assert.strictEqual(partial!.listing.questions, 1);
        assert.deepStrictEqual(partial!.raw["questions"], [
          {
            id: "q1",
            kind: "widget",
            title: null,
            target: null,
            thread: null,
            offer: null,
          },
        ]);

        const env = {
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "sess-queue",
          CLAUDE_PID: String(process.pid),
        };
        const layer = makeAgentTestLayer(env);
        yield* Effect.gen(function* () {
          const sessions = yield* Sessions;
          yield* sessions.ensure("sess-queue", {
            kind: "pid",
            pid: process.pid,
          });

          yield* sessions.queueLines("sess-queue", ["Line one", "Line two"]);
          const queued = yield* queuedAgentLines("sess-queue");
          assert.deepStrictEqual(queued, ["Line one", "Line two"]);

          yield* sessions.takeQueuedLines("sess-queue", ["Line one"]);
          const remaining = yield* queuedAgentLines("sess-queue");
          assert.deepStrictEqual(remaining, ["Line two"]);

          const repoRoot = yield* canonicalPath(process.cwd());
          const setResult = yield* cmdSessionSet([repoRoot], []);
          assert.strictEqual(setResult.session, "sess-queue");
          assert.deepStrictEqual(setResult.worktrees, [repoRoot]);

          const listed = yield* cmdSessionList;
          assert.strictEqual(listed.sessions.length, 1);
          assert.strictEqual(listed.sessions[0]!.session, "sess-queue");

          // Another copy of Leaf reads the list from this file.
          const changesFile = (yield* StateHome).sessionFile(
            "sess-queue",
            CHANGES_SUFFIX,
          );
          assert.isTrue(changesFile.endsWith(".changes"));
          assert.isUndefined(JSON.parse(yield* fs.readFileString(changesFile)).format);

          // tellAgent queues findings when hooks ran for a claimed session.
          const harnesses = yield* Harnesses;
          const claims = yield* Claims;
          const harness = (yield* harnesses.fromEnv)!;
          yield* startLog(pageDir);
          const claim = yield* claims.prepare(harness, pageDir, dir);
          yield* claims.publish(pageDir, claim);
          yield* sessions.recordHookSeen("sess-queue");
          const toldEmpty = yield* tellAgent("thread create", { id: "m1" }, []);
          assert.strictEqual(toldEmpty, false);
          const toldNote = yield* tellAgent("thread create", { id: "m1" }, [
            {
              code: "test-note",
              severity: "warning",
              values: {},
              text: "anchor adjusted",
            },
          ]);
          assert.strictEqual(toldNote, true);
          assert.include(
            (yield* queuedAgentLines("sess-queue")).join("\n"),
            "Leaf's note on `leaf thread create` (m1): anchor adjusted",
          );
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "otherPage looks up one neighbor directly and readNeighborCandidates removes unreadable listings",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-other-page-" });
        const stateHome = pathService.join(dir, "state");
        const ownDir = yield* canonicalPath(pathService.join(dir, "own"));
        const liveDir = yield* canonicalPath(pathService.join(dir, "live"));
        const previewDir = yield* canonicalPath(pathService.join(dir, "preview"));
        const downDir = yield* canonicalPath(pathService.join(dir, "down"));
        for (const p of [ownDir, liveDir, previewDir, downDir]) {
          yield* fs.makeDirectory(p, { recursive: true });
        }

        const layer = makeAgentTestLayer({ XDG_STATE_HOME: stateHome });
        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const fileLock = yield* FileLock;
          const presence = yield* Presence;
          yield* fs.makeDirectory(home.pageListingsDir, { recursive: true });

          const writeListing = (target: string, title: string, keyPath: string) =>
            fs.writeFileString(
              keyPath,
              JSON.stringify({
                page: target,
                server_id: "srv-1",
                url: "http://127.0.0.1:9001/",
                title,
              }),
            );

          const liveLease = yield* fileLock.acquire(
            pathService.join(liveDir, SERVER_LOCK),
          );
          yield* writeLeaseFd(liveLease.fd, "srv-1");
          const previewLease = yield* fileLock.acquire(
            pathService.join(previewDir, SERVER_LOCK),
          );
          yield* writeLeaseFd(previewLease.fd, "srv-1");
          yield* fs.writeFileString(pathService.join(previewDir, PREVIEW_FILE), "{}");

          const livePath = home.pageListingPath(liveDir);
          const liveKey = pathService.parse(livePath).name;
          const ownPath = home.pageListingPath(ownDir);
          const ownKey = pathService.parse(ownPath).name;
          const previewPath = home.pageListingPath(previewDir);
          const previewKey = pathService.parse(previewPath).name;
          const downPath = home.pageListingPath(downDir);
          const downKey = pathService.parse(downPath).name;
          const oldPath = pathService.join(home.pageListingsDir, "legacy@6.json");
          const aliasPath = pathService.join(home.pageListingsDir, "alias-live.json");
          const liveOtherFormatPath = pathService.join(
            home.pageListingsDir,
            "other-live@9.json",
          );

          yield* writeListing(liveDir, "Live Neighbor", livePath);
          yield* writeListing(liveDir, "Live Neighbor", aliasPath);
          yield* writeListing(ownDir, "Self", ownPath);
          yield* writeListing(previewDir, "Preview", previewPath);
          yield* writeListing(downDir, "Down", downPath);
          yield* fs.writeFileString(
            oldPath,
            JSON.stringify({
              format: "leaf-page-listing/6",
              page: liveDir,
              server_id: "srv-old",
            }),
          );
          yield* fs.writeFileString(
            liveOtherFormatPath,
            JSON.stringify({
              format: "leaf-page-listing/9",
              page: liveDir,
              server_id: "srv-1",
            }),
          );

          const found = yield* presence.otherPage(ownDir, liveKey);
          assert.strictEqual(found?.["title"], "Live Neighbor");
          assert.isUndefined(yield* presence.otherPage(ownDir, "alias-live"));
          assert.isUndefined(yield* presence.otherPage(ownDir, ownKey));
          assert.isUndefined(yield* presence.otherPage(ownDir, previewKey));
          assert.isUndefined(yield* presence.otherPage(ownDir, downKey));
          assert.isUndefined(yield* presence.otherPage(ownDir, "../escape"));
          assert.isUndefined(yield* presence.otherPage(ownDir, "a/b"));

          const candidates = yield* readNeighborCandidates;
          assert.deepStrictEqual(candidates.map((c) => c.listing.title).sort(), [
            "Live Neighbor",
            "Live Neighbor",
            "Preview",
          ]);
          assert.isFalse(yield* fs.exists(ownPath));
          assert.isFalse(yield* fs.exists(oldPath));
          assert.isFalse(yield* fs.exists(downPath));
          assert.isTrue(yield* fs.exists(liveOtherFormatPath));
          assert.isTrue(yield* fs.exists(livePath));
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
