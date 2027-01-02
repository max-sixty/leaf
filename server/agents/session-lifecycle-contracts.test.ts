/**
 * Contract tests for session lifecycle records, file cleanup & dead-session sweep,
 * `session set`, Codex/hosted unload & reload, background job moves/resumes,
 * transcript-confirmed stopped turns, server migration, and concurrent races.
 */
import { assert, describe } from "@effect/vitest";
import {
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  PlatformError,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";
import { cmdClaim } from "../pages/hosting";
import { cmdInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { appendEvent } from "../records/test-helpers";
import { withActivatedPage } from "../records/activation";
import { writeJsonFile as writeJson } from "../platform/fs-test-helpers";
import { acknowledged, readEvents } from "../records/events";
import { appendComment as addComment } from "../records/test-helpers";
import { withPageTransaction } from "../records/transaction";
import { PageServices, PREVIEW, PREVIEW_FILE } from "../serving/service-record";
import { installProvenance } from "../source/layer";
import { VIEWER_LOCK, canonicalPath, pluginRoot } from "../storage/files";
import { sessionKey } from "../platform/session-paths";
import { StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import {
  claimActive,
  claudeEnv,
  clockTest,
  deliverEvent,
  endInst,
  expectRefused,
  inClaude,
  inEnv,
  liveTest,
  readClaim,
  readLife,
  receiveEvent,
  runWith,
  workOf,
  writeOldProtocol,
  writeRollout,
} from "./claims-wait-test-helpers";
import {
  claimOf,
  claimSession,
  createPage,
  fakeProcLayer,
  fakeServing,
  harnessOverrides,
  hookContext,
  hookLines as hook,
  mockSpawnerLayer,
} from "./test-helpers";
import { Harnesses, type HarnessInstance } from "./harnesses/index";
import { Hooks } from "./hooks";
import { Reconnect } from "./reconnect";
import {
  LIFECYCLE_SUFFIX,
  type LiveTurn,
  PAGE_CLAIM,
  SESSION_LIFECYCLE,
} from "./schemas";
import { ServerControl } from "./server-control";
import { cmdSessionList, cmdSessionSet } from "./session-changes";
import {
  isSessionLive,
  isTurnClosed,
  isTurnOpen,
  Sessions,
  turnIdOf,
  unansweredWake,
} from "./sessions";
import { Wake } from "./wake";

const sessionSuffixes = (session: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* StateHome;
    const key = sessionKey(session);
    const names = yield* fs
      .readDirectory(home.sessionsDir)
      .pipe(Effect.orElseSucceed(() => [] as Array<string>));
    return names
      .filter((n) => n.startsWith(`${key}.`))
      .map((n) => n.slice(key.length + 1))
      .sort();
  });

const writeJobRecord = Effect.fnUntraced(function* (
  dir: string,
  sessionId: string,
  movedFrom?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const p = yield* Path.Path;
  const jobDir = p.join(dir, `job-${sessionId}`);
  yield* fs.makeDirectory(jobDir, { recursive: true });
  yield* writeJson(p.join(jobDir, "state.json"), {
    sessionId,
    ...(movedFrom ? { movedFromSessionId: movedFrom } : {}),
  });
  return jobDir;
});

const killOwnerOf = (page: string, sid: string) =>
  Effect.gen(function* () {
    const cur = (yield* readClaim(page))!;
    const dead = yield* Sessions.use((s) =>
      s.ensure(sid, { kind: "pid", pid: 999_999_999 }),
    );
    yield* PAGE_CLAIM.write((yield* StateHome).claimPath(page), {
      ...cur.claim,
      generation: dead.generation,
    });
  });

const makePage = (dir: string, name: string) => createPage(dir, undefined, name);

describe("agents/session-lifecycle contracts", () => {
  liveTest(
    "prevents dead-claim turn reuse, enriches first-claim prompt provenance, and opens a turn on unnamed prompt after end",
    "leaf-slc-basic-",
    function* ({ dir, st }) {
      const page = yield* makePage(dir, "p1");

      // 1. Restarted session with reused id cannot reopen dead claim's turn.
      yield* inClaude(st, "reused", function* () {
        const s = yield* Sessions;
        const deadS = yield* s.ensure("reused", { kind: "pid", pid: 999_999_999 });
        yield* s.advanceTurn("reused", { turnId: "old-turn", running: true });
        const cl = claimOf(
          page,
          "reused",
          deadS.generation,
          dir,
          yield* DateTime.now,
          "acq-dead",
        );
        yield* PAGE_CLAIM.write((yield* StateHome).claimPath(page), cl);
        assert.isFalse(yield* claimActive(page));
        yield* cmdClaim(page);
        const renewed = (yield* readClaim(page))!;
        assert.isTrue(yield* Claims.use((c) => c.isActive(renewed)));
        assert.notStrictEqual(turnIdOf(renewed.session), "old-turn");
        assert.notStrictEqual(renewed.claim.generation, deadS.generation);
      });

      // 2. First claim enriches prompt provenance without replacing generation/turn (fresh & resumed).
      for (const resumed of [false, true]) {
        const sid = `before-claim-${String(resumed)}`;
        const pg = yield* makePage(dir, `enrich-${String(resumed)}`);
        yield* inClaude(st, sid, function* () {
          const s = yield* Sessions;
          let oldGen: string | undefined;
          if (resumed) {
            oldGen = (yield* s.ensure(sid, { kind: "pid", pid: process.pid + 1 }))
              .generation;
            yield* s.endSession(sid);
          }
          const before = (yield* s.promptTurn(sid, "provider"))!;
          assert.strictEqual(before.owner.kind, "unowned");
          if (resumed) assert.notStrictEqual(before.generation, oldGen);
          yield* cmdClaim(pg);
          const after = (yield* s.readLifecycle(sid))!;
          assert.strictEqual(after.generation, before.generation);
          assert.strictEqual(turnIdOf(after), "provider");
          assert.isTrue(after.providerNamedTurns);
          assert.deepStrictEqual(after.owner, {
            kind: "conversation",
            pid: process.pid,
          });
        });
      }

      // 3. Unnamed prompt after session end opens a fresh live turn.
      yield* inClaude(st, undefined, function* () {
        const s = yield* Sessions;
        yield* s.promptTurn("unnamed-after-end");
        yield* s.endSession("unnamed-after-end");
        assert.isFalse(isSessionLive(yield* s.readLifecycle("unnamed-after-end")));
        const resumed = yield* s.promptTurn("unnamed-after-end");
        assert.isTrue(isSessionLive(resumed) && isTurnOpen(resumed));
      });
    },
  );

  liveTest(
    "cleans session files on end, protects newer lifecycle shapes in retireDead, and manages `session set` / `session list`",
    "leaf-slc-files-",
    function* ({ dir, st, fs, p }) {
      const page = yield* makePage(dir, "page");

      // 1. File retention rules on end + retireDead protecting a newer shape's record.
      yield* inClaude(
        st,
        undefined,
        function* () {
          const s = yield* Sessions;
          const hs = yield* Harnesses;
          const home = yield* StateHome;

          yield* s.endHarnessInstance("never-used-leaf");
          assert.deepStrictEqual(yield* sessionSuffixes("never-used-leaf"), []);

          yield* claimSession(page, { id: "released", cwd: dir, hookSeen: true });
          const waitScope = yield* Scope.make();
          const lp = home.sessionLeasePath("released", "wait");
          yield* Leases.use((l) => l.takeLease(lp)).pipe(Scope.provide(waitScope));
          yield* claimSession(page, { id: "holder", cwd: dir });
          yield* s.endHarnessInstance("released");
          assert.deepStrictEqual(yield* sessionSuffixes("released"), ["wait"]);
          yield* Scope.close(waitScope, Exit.void);
          yield* s.endHarnessInstance("released");
          assert.deepStrictEqual(yield* sessionSuffixes("released"), []);

          yield* s.endHarnessInstance("holder");
          assert.deepStrictEqual(yield* sessionSuffixes("holder"), [
            "delivery.lock",
            "lifecycle",
          ]);
          assert.isTrue(isTurnClosed(yield* s.readLifecycle("holder")));

          yield* s.promptTurn("ended-empty");
          yield* s.endSession("ended-empty");
          yield* s.ensure("dead-job", { kind: "job", dir: p.join(dir, "missing-job") });

          yield* s.retireDead((rec) => hs.ownerLives(rec.owner, rec, rec.id));
          assert.deepStrictEqual(yield* sessionSuffixes("ended-empty"), []);
          assert.deepStrictEqual(yield* sessionSuffixes("dead-job"), []);
        },
        { extra: { CLAUDE_PID: String(process.pid) } },
      );

      // 2. `session set` / `session list`: subdir resolution, branches, non-git refusal, empty replacement, retireDead cleanup.
      const [repo, other] = [p.join(dir, "repo"), p.join(dir, "other")];
      for (const r of [repo, other]) {
        yield* fs.makeDirectory(p.join(r, ".git"), { recursive: true });
      }
      const [canonRepo, canonOther] = yield* Effect.all([
        canonicalPath(repo),
        canonicalPath(other),
      ]);
      const srcSubdir = p.join(canonRepo, "src");
      yield* fs.makeDirectory(srcSubdir);
      const gitCommonDir = mockSpawnerLayer((cmd, args, cwd) => {
        assert.strictEqual(cmd, "git");
        assert.deepStrictEqual(args, [
          "rev-parse",
          "--path-format=absolute",
          "--git-common-dir",
        ]);
        if (cwd === srcSubdir) {
          return { stdout: `${p.join(canonRepo, ".git")}\n` };
        }
        return { exitCode: 128, stderr: "not a git repository" };
      });
      const cst = p.join(dir, "change-state");
      const setIn = (
        sid: string,
        pid: number,
        wt: ReadonlyArray<string>,
        br: ReadonlyArray<string>,
      ) =>
        runWith(
          { XDG_STATE_HOME: cst, CLAUDE_CODE_SESSION_ID: sid, CLAUDE_PID: String(pid) },
          cmdSessionSet(wt, br, srcSubdir),
          { spawner: gitCommonDir },
        );

      const first = yield* setIn("s1", process.pid, [srcSubdir, canonOther], ["cloud"]);
      assert.deepStrictEqual(first, {
        session: "s1",
        worktrees: [canonRepo, canonOther],
        branches: [{ repository: p.join(canonRepo, ".git"), branch: "cloud" }],
      });
      const gone = yield* setIn("s2", 999_999_999, [canonOther], []);
      const listed = yield* runWith(claudeEnv(cst), cmdSessionList);
      assert.deepStrictEqual(
        [...listed.sessions].sort((a, b) => a.session.localeCompare(b.session)),
        [first, gone],
      );

      const outsideGit = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-nogit-" });
      yield* expectRefused(setIn("s1", process.pid, [outsideGit], []));

      const emptied = yield* setIn("s1", process.pid, [], []);
      assert.deepStrictEqual(emptied, { session: "s1", worktrees: [], branches: [] });
      yield* inClaude(cst, undefined, function* () {
        const hs = yield* Harnesses;
        yield* Sessions.use((s) =>
          s.retireDead((rec) => hs.ownerLives(rec.owner, rec, rec.id)),
        );
        assert.deepStrictEqual(yield* cmdSessionList, { sessions: [emptied] });
      });
    },
  );

  liveTest(
    "one process of a conversation owns its turn: a printed run, or the terminal the user types in",
    "leaf-slc-run-",
    function* ({ dir, st, fs, p }) {
      const [sid, run, terminal] = ["s-run", 501, 502];
      const page = yield* makePage(dir, "answered");
      const saved = p.join(dir, `${sid}.jsonl`);
      yield* fs.writeFileString(saved, "{}\n");
      const proc = fakeProcLayer({
        ancestry: [],
        alivePids: new Set([run, terminal]),
        argvByPid: {
          [run]: ["claude", "-p", "--resume", sid, "--", "leaf wake"],
          [terminal]: ["claude", "-c"],
        },
      });
      const as = (pid: number) =>
        claudeEnv(st, sid, { CLAUDE_PID: String(pid), LEAF_DELIVERS: String(pid) });
      const told = (pid: number, event: string, turn?: string, source?: string) =>
        inEnv(
          as(pid),
          function* () {
            const out: Array<string> = [];
            const payload = {
              hook_event_name: event,
              session_id: sid,
              transcript_path: saved,
              ...(turn && { prompt_id: turn }),
              ...(source && { source }),
            };
            for (const watch of [false, true]) {
              yield* Hooks.use((h) =>
                h.dispatchHook("claude-code", payload, {
                  watch,
                  maxPasses: 1,
                  emitStdout: (line) => Effect.sync(() => void out.push(line)),
                }),
              );
            }
            return out;
          },
          { proc },
        );
      const life = inEnv(claudeEnv(st, sid), function* () {
        return yield* readLife(sid);
      });
      const ends = (pid: number) =>
        inEnv(
          as(pid),
          function* () {
            const owner = yield* Harnesses.use((h) =>
              h.owner({ name: "claude-code", session: sid, agent: "Claude" }),
            );
            yield* Sessions.use((s) => s.endHarnessInstance(sid, { owner }));
          },
          { proc },
        );

      yield* inEnv(
        as(terminal),
        function* () {
          yield* withActivatedPage(page, () => Effect.void);
          yield* cmdClaim(page);
          yield* addComment(page, "Shorten this.");
        },
        { proc },
      );
      yield* told(terminal, "Stop", "first");
      yield* ends(terminal);

      // The user opens the conversation, types and stops while the run answers.
      yield* told(run, "SessionStart", undefined, "resume");
      assert.include((yield* told(run, "UserPromptSubmit", "r1")).join(""), "Shorten");
      const answering = yield* life;
      assert.deepStrictEqual(answering?.owner, { kind: "conversation", pid: run });
      assert.isTrue(isTurnOpen(answering, "r1"));
      const opened = yield* told(terminal, "SessionStart", undefined, "resume");
      assert.include(opened.join(""), "answered by another process");
      assert.deepStrictEqual(yield* told(terminal, "UserPromptSubmit", "t1"), []);
      assert.deepStrictEqual(yield* told(terminal, "PostToolUse", "t1"), []);
      // Nor does its watch take what the user writes meanwhile.
      yield* inEnv(as(terminal), function* () {
        const later = DateTime.addDuration(yield* DateTime.now, Duration.minutes(1));
        yield* appendEvent(
          page,
          { kind: "comment", author: "user", revision: 1, text: "Shorter still." },
          DateTime.formatIso(later),
        );
      });
      assert.deepStrictEqual(yield* told(terminal, "Stop", "t1"), []);
      assert.deepStrictEqual(yield* life, answering);

      // Once it has ended, the terminal's next turn is the conversation's.
      yield* told(run, "Stop", "r1");
      yield* ends(run);
      yield* told(terminal, "UserPromptSubmit", "t2");
      const typed = yield* life;
      assert.isTrue(isTurnOpen(typed, "t2"));
      yield* told(run, "UserPromptSubmit", "r2");
      yield* told(run, "Stop", "r2");
      assert.deepStrictEqual(yield* life, typed);

      // A run that starts as the user ends the conversation takes nothing up.
      yield* inEnv(
        claudeEnv(st, sid),
        () => Sessions.use((s) => s.endSession(sid))[Symbol.iterator]() as never,
      );
      yield* told(run, "SessionStart", undefined, "resume");
      assert.deepStrictEqual(yield* told(run, "UserPromptSubmit", "r3"), []);
      assert.isFalse(isSessionLive(yield* life));
    },
  );

  liveTest(
    "handles desktop/terminal Codex and hosted App Server unload, reload, passed generation, and stated background job end",
    "leaf-slc-hosted-",
    function* ({ dir, st, p }) {
      const codexHome = p.join(dir, "codex");

      // 1 & 2. Codex ends each session as its background process restarts, so a desktop
      // chat and a terminal's loaded thread keep their page; an unsaved thread's ends.
      for (const [label, argv, keeps] of [
        ["unsaved", ["codex", "app-server", "--listen", "unix://"], false],
        ["terminals", ["codex", "app-server", "--listen", "unix://"], true],
        ["desktop", ["codex", "app-server", "--analytics-default-enabled"], true],
      ] as const) {
        const sid = `quit-${label}`;
        const page = yield* makePage(dir, `p-${label}`);
        yield* writeRollout(codexHome, "sessions/2026/12/03", sid);
        const proc = fakeProcLayer({
          ancestry: [{ pid: process.pid, name: "codex" }],
          alivePids: new Set([process.pid]),
          argvByPid: { [process.pid]: argv },
        });
        yield* inEnv(
          { XDG_STATE_HOME: st, CODEX_HOME: codexHome },
          function* () {
            if (label === "terminals") {
              const locks = p.join(codexHome, "thread-writer-locks");
              yield* (yield* FileSystem.FileSystem).makeDirectory(locks);
              yield* (yield* FileLock).acquire(p.join(locks, `${sid}.lock`));
            }
            const c = yield* Claims;
            const h: HarnessInstance = { name: "codex", session: sid, agent: "Codex" };
            const claim = yield* c.publish(page, yield* c.prepare(h, page, dir));
            const before = yield* readLife(sid);
            yield* endInst(sid);
            const after = yield* c.read(page);
            assert.strictEqual(yield* c.isActive(after), keeps, label);
            if (keeps) {
              assert.strictEqual(after!.claim.acquisition, claim.acquisition);
              assert.strictEqual(after!.session!.generation, before!.generation);
              assert.strictEqual(isTurnClosed(after!.session), label === "desktop");
            }
          },
          { proc },
        );
      }

      // 3. Hosted embedded thread: keeps page on unload, holds turn to answer across reload, names harness after passed generation.
      const hostedPage = yield* makePage(dir, "hosted");
      yield* inClaude(st, undefined, function* () {
        const c = yield* Claims;
        const s = yield* Sessions;
        const hosted: HarnessInstance = {
          name: "embedded",
          session: "hosted-thread",
          agent: "Agent",
          appServerPid: process.pid,
        };
        const before = yield* c.publish(
          hostedPage,
          yield* c.prepare(hosted, hostedPage, dir),
        );
        yield* s.endHarnessInstance("hosted-thread");
        const afterUnload = yield* c.read(hostedPage);
        assert.isTrue(yield* c.isActive(afterUnload));
        assert.strictEqual(afterUnload!.claim.acquisition, before.acquisition);

        const turn = (yield* s.promptTurn("hosted-thread", "next"))!;
        yield* withActivatedPage(hostedPage, () => Effect.void);
        yield* receiveEvent(
          hostedPage,
          "hosted-thread",
          yield* addComment(hostedPage, "why?"),
        );
        const openedAt =
          turn.turn.kind === "open" ? turn.turn.openedAt : yield* DateTime.now;
        yield* s.endHarnessInstance("hosted-thread", { endedAt: openedAt });
        const stop = yield* hook("codex", "Stop", "hosted-thread", {
          turn_id: "next",
        });
        assert.include(stop.join("\n"), "1 acknowledged user update with no answer");

        yield* s.ensure("hosted-thread", { kind: "app-server", pid: process.ppid });
        const stale = yield* c.read(hostedPage);
        assert.isFalse(yield* c.isActive(stale));
        assert.strictEqual(
          (yield* Harnesses).fromClaim(stale?.claim, stale?.session)?.agent,
          "Agent",
        );
      });

      // 4. Stated `endSession` ends a background job until `SessionStart (resume)`.
      const jobPage = yield* makePage(dir, "job-end");
      const jobDir = yield* writeJobRecord(dir, "s-bg");
      yield* inClaude(
        st,
        "s-bg",
        function* () {
          const s = yield* Sessions;
          yield* hook("claude-code", "UserPromptSubmit", "s-bg", { prompt_id: "last" });
          yield* cmdClaim(jobPage);
          yield* s.endHarnessInstance("s-bg");
          assert.isTrue(yield* claimActive(jobPage));
          yield* s.endSession("s-bg");
          assert.isFalse(yield* claimActive(jobPage));
          yield* hook("claude-code", "SessionStart", "s-bg", { source: "resume" });
          assert.isTrue(yield* claimActive(jobPage));
        },
        { extra: { CLAUDE_JOB_DIR: jobDir } },
      );
    },
  );

  clockTest(
    "resumes sessions with no turn keeping claim bytes and turn_opened, and handles moved vs copied background conversations",
    "leaf-slc-resume-",
    function* ({ dir, fs, p }) {
      // 1. Resumed session holds page with no turn (`session end` & `crash`), keeping claim bytes and clearing running activity.
      for (const ending of ["session end", "crash"] as const) {
        const slug = ending.replace(" ", "-");
        const page = yield* makePage(dir, `res-${slug}`);
        yield* inClaude(p.join(dir, `st-${slug}`), "s1", function* () {
          const home = yield* StateHome;
          yield* withActivatedPage(page, () => Effect.void);
          yield* cmdClaim(page);
          if (ending === "crash") yield* killOwnerOf(page, "s1");
          const turnId = turnIdOf(yield* readLife("s1"))!;
          yield* withPageTransaction(page, {}, (txn) =>
            Effect.gen(function* () {
              const { record: q } = yield* txn.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Ready?",
              });
              yield* txn.appendAdmitted({
                kind: "task_status",
                author: "agent",
                agent: "Claude",
                session: "s1",
                turn: turnId,
                item: q.id,
                state: "running",
                detail: "Looking",
              });
            }),
          );
          yield* TestClock.adjust(Duration.millis(50));
          if (ending === "session end") yield* endInst("s1");
          const claimFile = home.claimPath(page);
          const claimBytes = yield* fs.readFileString(claimFile);
          assert.isFalse(yield* claimActive(page));

          yield* hook("claude-code", "SessionStart", "s1", { source: "resume" });
          const held = (yield* readClaim(page))!;
          assert.isTrue(yield* Claims.use((c) => c.isActive(held)));
          assert.strictEqual(yield* fs.readFileString(claimFile), claimBytes);
          assert.deepStrictEqual(held.session!.owner, {
            kind: "conversation",
            pid: process.pid,
          });
          assert.isFalse(isTurnOpen(held.session));
          const work = yield* workOf(page);
          assert.strictEqual(work.work.activity.presence, "away");
          assert.notStrictEqual(work.work.activity.state, "running");

          yield* hook("claude-code", "UserPromptSubmit", "s1", { prompt_id: "next" });
          assert.isTrue(isTurnOpen(yield* readLife("s1"), "next"));
          assert.strictEqual(yield* fs.readFileString(claimFile), claimBytes);
        });
      }

      // 1b. SessionStart against a live session leaves its lifecycle record unchanged byte-for-byte
      // (both after its own prompt hook opened a turn and when live in another terminal).
      for (const live of ["its-own-prompt", "another-terminal"] as const) {
        const page = yield* makePage(dir, `live-start-${live}`);
        yield* inClaude(p.join(dir, `st-live-${live}`), "s1", function* () {
          const home = yield* StateHome;
          yield* withActivatedPage(page, () => Effect.void);
          yield* cmdClaim(page);
          if (live === "its-own-prompt") {
            yield* endInst("s1");
            yield* hook("claude-code", "UserPromptSubmit", "s1", {
              prompt_id: "first",
            });
          } else {
            const cur = (yield* readClaim(page))!;
            const other = yield* Sessions.use((s) =>
              s.ensure("s1", { kind: "pid", pid: process.ppid }),
            );
            yield* Claims.use((c) =>
              c.publish(page, { ...cur.claim, generation: other.generation }),
            );
          }
          const lifeFile = p.join(
            home.sessionsDir,
            `${sessionKey("s1")}.${LIFECYCLE_SUFFIX}`,
          );
          const beforeLife = yield* readLife("s1");
          assert.isTrue(isTurnOpen(beforeLife));
          const beforeBytes = yield* fs.readFileString(lifeFile);

          yield* hook("claude-code", "SessionStart", "s1");
          assert.strictEqual(yield* fs.readFileString(lifeFile), beforeBytes);
          assert.deepStrictEqual(yield* readLife("s1"), beforeLife);
        });
      }

      // 2. Resumed session's input says "arrives with this message", AND takeUp preserves turn_opened against answered wakes.
      const wakePage = yield* makePage(dir, "wake-res");
      yield* inClaude(p.join(dir, "st-wake-res"), "s1", function* () {
        const w = yield* Wake;
        yield* withActivatedPage(wakePage, () => Effect.void);
        yield* cmdClaim(wakePage);
        yield* hook("claude-code", "UserPromptSubmit", "s1", { prompt_id: "last" });
        yield* endInst("s1");
        yield* hook("claude-code", "SessionStart", "s1", { source: "resume" });
        const comment = yield* addComment(wakePage, "Ready?");
        const line = yield* w.inputLine(wakePage, yield* readEvents(wakePage), [
          comment,
        ]);
        assert.include(line, "arrives with this message");

        yield* killOwnerOf(wakePage, "s1");
        yield* w.noteWoken("s1");
        yield* TestClock.adjust(Duration.millis(50));
        yield* hook("claude-code", "UserPromptSubmit", "s1", {
          prompt_id: "answering",
        });
        yield* TestClock.adjust(Duration.millis(50));
        yield* hook("claude-code", "SessionStart", "s1", { source: "resume" });
        const resumed = (yield* readClaim(wakePage))!;
        assert.isTrue(yield* Claims.use((c) => c.isActive(resumed)));
        const live: LiveTurn = {
          state: "idle",
          since: DateTime.formatIso(yield* DateTime.now),
        };
        assert.isUndefined(
          unansweredWake(
            resumed.session!,
            yield* Sessions.use((s) => s.readState("s1")),
            live,
            yield* DateTime.now,
          ),
        );
      });

      // What a session took in has stopped once its process has ended, and not while the
      // process still runs, as where a second terminal resumes the conversation, nor
      // where the process that has ended is that of another session, which now holds the
      // page.
      for (const after of ["ended", "open twice", "held by another"] as const) {
        const state = p.join(dir, `st-${after}`);
        const pg = yield* makePage(dir, after);
        const openTerminal = Effect.gen(function* () {
          const opened = Bun.spawn(["sleep", "60"]);
          yield* Effect.addFinalizer(() => Effect.sync(() => opened.kill()));
          const end = Effect.promise(() => (opened.kill(), opened.exited));
          return { extra: { CLAUDE_PID: String(opened.pid) }, end };
        });
        const terminal = yield* openTerminal;
        yield* inClaude(
          state,
          "s1",
          function* () {
            yield* withActivatedPage(pg, () => Effect.void);
            yield* cmdClaim(pg);
            yield* hook("claude-code", "UserPromptSubmit", "s1", { prompt_id: "last" });
            const comment = yield* addComment(pg, "Ready?");
            const delivery = yield* Delivery;
            yield* withPageTransaction(pg, {}, (t) =>
              delivery
                .recordPickup(t, [comment], { phase: "opened", session: "s1" })
                .pipe(Effect.andThen(delivery.recordAck(t, comment.seq))),
            );
          },
          { extra: terminal.extra },
        );
        if (after !== "open twice") yield* terminal.end;
        const next = after === "held by another" ? "s2" : "s1";
        if (next === "s2") {
          const other = yield* openTerminal;
          yield* inClaude(
            state,
            next,
            function* () {
              yield* hook("claude-code", "SessionStart", next, { source: "startup" });
              yield* cmdClaim(pg);
            },
            { extra: other.extra },
          );
          yield* other.end;
        }
        yield* inClaude(state, next, function* () {
          yield* hook("claude-code", "SessionStart", next, { source: "resume" });
          const { answers } = (yield* workOf(pg)).work;
          assert.deepStrictEqual(
            answers.map(({ reason }) => [after, reason]),
            [[after, after === "ended" ? "stopped" : "quiet"]],
          );
        });
      }

      // 3. Moved vs copied background conversations, take-once, wake for left work, and untakable page notice.
      for (const first of ["end", "start"] as const) {
        const st = p.join(dir, `st-move-${first}`);
        const pg = yield* makePage(dir, `move-${first}`);
        const jobS2 = yield* writeJobRecord(dir, `s2-${first}`, "s1");
        yield* inClaude(st, "s1", function* () {
          yield* withActivatedPage(pg, () => Effect.void);
          yield* cmdClaim(pg);
          yield* hook("claude-code", "UserPromptSubmit", "s1", { prompt_id: "last" });
        });
        yield* inClaude(
          st,
          `s2-${first}`,
          function* () {
            if (first === "end") yield* endInst("s1");
            yield* hook("claude-code", "SessionStart", `s2-${first}`, {
              source: "fork",
            });
            if (first === "start") yield* endInst("s1");
            const held = yield* readClaim(pg);
            assert.strictEqual(held?.claim.id, `s2-${first}`);
            assert.isTrue(yield* Claims.use((c) => c.isActive(held)));
            assert.isFalse(isTurnOpen(held?.session));
            assert.notStrictEqual((yield* workOf(pg)).work.activity.state, "running");
            const ev = yield* addComment(pg, "Ready?");
            const line = yield* Wake.use((w) =>
              readEvents(pg).pipe(Effect.flatMap((es) => w.inputLine(pg, es, [ev]))),
            );
            assert.include(line, "arrives with this message");
          },
          { extra: { CLAUDE_JOB_DIR: jobS2 } },
        );
      }

      const forkSt = p.join(dir, "st-fork-extra");
      const forkPage = yield* makePage(dir, "fork-extra");
      const [copyJob, moveJob, untakableJob] = yield* Effect.all([
        writeJobRecord(dir, "s-copy"),
        writeJobRecord(dir, "s-moved", "s1"),
        writeJobRecord(dir, "s-untakable", "s-moved"),
      ]);
      yield* inClaude(forkSt, "s1", function* () {
        yield* withActivatedPage(forkPage, () => Effect.void);
        yield* cmdClaim(forkPage);
        yield* deliverEvent(forkPage, "s1", yield* addComment(forkPage, "Which port?"));
      });
      yield* inClaude(
        forkSt,
        "s-copy",
        function* () {
          yield* hook("claude-code", "SessionStart", "s-copy", { source: "fork" });
          assert.strictEqual((yield* readClaim(forkPage))?.claim.id, "s1");
        },
        { extra: { CLAUDE_JOB_DIR: copyJob } },
      );

      const nudges: Array<string> = [];
      const idleTurn: LiveTurn = {
        state: "idle",
        since: DateTime.formatIso(yield* DateTime.now),
      };
      yield* inClaude(
        forkSt,
        "s-moved",
        function* () {
          yield* hook("claude-code", "SessionStart", "s-moved", { source: "fork" });
          yield* Wake.use((w) =>
            w.wakeInterrupted(forkPage, { live_turn: idleTurn, listening: false }),
          );
        },
        {
          extra: { CLAUDE_JOB_DIR: moveJob },
          wrapHarnesses: (real) =>
            Harnesses.of({
              ...real,
              nudge: (h) => Effect.sync(() => (nudges.push(h.session), true)),
              liveTurn: () => Effect.succeed(idleTurn),
            }),
        },
      );
      assert.deepStrictEqual(nudges, ["s-moved"]);

      const untakableOut = yield* runWith(
        claudeEnv(forkSt, "s-untakable", { CLAUDE_JOB_DIR: untakableJob }),
        hook("claude-code", "SessionStart", "s-untakable", { source: "fork" }),
        {
          wrapClaims: (real) => ({
            ...real,
            publish: () =>
              Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "writeFile",
                  description: "claim refused",
                }),
              ),
          }),
        },
      );
      assert.include(hookContext(untakableOut[0]!), `leaf server start ${forkPage}`);

      yield* runWith(claudeEnv(forkSt, "s1"), cmdClaim(forkPage));
      yield* inClaude(
        forkSt,
        "s-moved",
        function* () {
          yield* hook("claude-code", "SessionStart", "s-moved", { source: "resume" });
          assert.strictEqual((yield* readClaim(forkPage))?.claim.id, "s1");
        },
        { extra: { CLAUDE_JOB_DIR: moveJob } },
      );
    },
  );

  liveTest(
    "a session that /clear starts holds the pages of the one it ended, and only that one's",
    "leaf-slc-clear-",
    function* ({ dir, st }) {
      const page = yield* makePage(dir, "cleared");
      const holder = readClaim(page).pipe(Effect.map((held) => held?.claim.id));
      const clear = (from: string, to: string, claudePid = process.pid) =>
        runWith(
          claudeEnv(st, to, { LEAF_CLEARED: from, CLAUDE_PID: String(claudePid) }),
          Effect.gen(function* () {
            const told = yield* hook("claude-code", "SessionStart", to, {
              source: "clear",
            });
            return [told.join(""), yield* holder] as const;
          }),
        );
      yield* inClaude(st, "s1", function* () {
        yield* withActivatedPage(page, () => Effect.void);
        yield* cmdClaim(page);
        yield* endInst("s1");
      });

      // Another clear follows with no turn between, and SessionEnd comes late.
      for (const [from, to] of [
        ["s1", "s2"],
        ["s2", "s3"],
      ] as const) {
        const [told, held] = yield* clear(from, to);
        assert.strictEqual(held, to);
        assert.include(told, page);
        // The new agent hasn't seen what the user said in the conversation it follows, nor,
        // where that one followed a clear too, in the one before.
        assert.include(
          told,
          `messages in that conversation (session ${from}), and where it opens with this ` +
            "note too, in the one named there",
        );
        yield* inClaude(st, to, function* () {
          yield* endInst(from);
          assert.isTrue(yield* claimActive(page));
        });
      }

      // A second terminal had resumed s3 when the first cleared it.
      assert.deepStrictEqual(yield* clear("s3", "s4", process.ppid), ["", "s3"]);
      assert.deepStrictEqual(yield* clear("no-page", "s5"), ["", "s3"]);

      // `/resume` in s3's own terminal ends it, which Leaf may hear only later.
      yield* inClaude(st, "s1", function* () {
        yield* hook("claude-code", "SessionStart", "s1", { source: "resume" });
        assert.strictEqual(yield* holder, "s1");
      });
    },
  );

  liveTest(
    "the next prompt says that a page this session held was moved",
    "leaf-slc-moved-folder-",
    function* ({ dir, st }) {
      const page = yield* makePage(dir, "moved");
      const fs = yield* FileSystem.FileSystem;
      const prompt = Effect.gen(function* () {
        const lines: Array<string> = [];
        yield* Hooks.use((h) =>
          h.dispatchHook(
            "claude-code",
            { hook_event_name: "UserPromptSubmit", session_id: "s1" },
            {
              ifClaimed: true,
              emitStdout: (line) => Effect.sync(() => void lines.push(line)),
            },
          ),
        );
        return lines.map(hookContext).join("\n");
      });
      yield* inClaude(st, "s1", function* () {
        yield* cmdClaim(page);
        yield* fs.rename(page, `${page}-elsewhere`);
        // Another session's look at the machine's pages can drop the claim first.
        yield* Claims.use((claims) => claims.list());
        assert.include(yield* prompt, `${page} was moved or deleted`);
        assert.strictEqual(yield* prompt, "");
      });
    },
  );

  liveTest(
    "a session resumed after a clear takes its pages back once whoever holds them has ended",
    "leaf-slc-clear-back-",
    function* ({ dir, st }) {
      const page = yield* makePage(dir, "cleared");
      const own = yield* makePage(dir, "later");
      const holders = Effect.forEach([page, own], (p) =>
        readClaim(p).pipe(Effect.map((held) => held?.claim.id)),
      );
      const dispatch = (sid: string, source: string) =>
        Hooks.use((h) =>
          h.dispatchHook(
            "claude-code",
            { hook_event_name: "SessionStart", session_id: sid, source },
            { ifClaimed: source === "resume" },
          ),
        );
      const elsewhere = { extra: { CLAUDE_PID: String(process.ppid) } };
      const resume = (sid: string) =>
        inClaude(st, sid, function* () {
          yield* dispatch(sid, "resume");
          const held = yield* holders;
          yield* endInst(sid);
          return held;
        });
      const resumeFirst = resume("s1");
      yield* inClaude(st, "s1", function* () {
        yield* cmdClaim(page);
      });
      yield* inClaude(
        st,
        "s2",
        function* () {
          yield* dispatch("s2", "clear");
          // The cleared session's own end can come after the start that follows it.
          yield* endInst("s1");
          yield* cmdClaim(own);
        },
        { extra: { LEAF_CLEARED: "s1" } },
      );

      // The later session goes on in another terminal, then a third one has the page.
      yield* inClaude(
        st,
        "s2",
        function* () {
          yield* endInst("s2");
          yield* dispatch("s2", "resume");
          assert.deepStrictEqual(yield* resumeFirst, ["s2", "s2"]);
          yield* endInst("s2");
        },
        elsewhere,
      );

      // A take that fails keeps the page owed in `movedPages`.
      yield* inClaude(
        st,
        "s1",
        function* () {
          const s1 = (yield* (yield* Harnesses).fromEnv)!;
          const untaken = yield* Reconnect.use((r) =>
            r.serveResumed(s1, { startedMs: 0 }),
          );
          assert.deepStrictEqual(
            untaken.map(({ code }) => code),
            ["not-taken-up"],
          );
          assert.include(untaken[0]!.text, "up again: Permission denied");
          assert.deepStrictEqual(yield* holders, ["s2", "s2"]);
          yield* endInst("s1");
        },
        {
          wrapClaims: (real) => ({
            ...real,
            publish: () =>
              Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "writeFile",
                  description: "claim refused",
                }),
              ),
          }),
        },
      );

      // Each session the page is taken from has it back in turn.
      assert.deepStrictEqual(yield* resumeFirst, ["s1", "s2"]);
      assert.deepStrictEqual(yield* resume("s2"), ["s2", "s2"]);

      const third = () =>
        inClaude(
          st,
          "s3",
          function* () {
            yield* cmdClaim(page);
            assert.deepStrictEqual(yield* resumeFirst, ["s3", "s2"]);
            yield* endInst("s3");
          },
          elsewhere,
        );
      yield* third();

      assert.deepStrictEqual(yield* resumeFirst, ["s1", "s2"]);
      assert.deepStrictEqual(yield* resume("s3"), ["s3", "s2"]);
      assert.deepStrictEqual(yield* resumeFirst, ["s1", "s2"]);

      // Having had it back, it has no more say over the page than any other session.
      yield* third();
      assert.deepStrictEqual(yield* resumeFirst, ["s3", "s2"]);
    },
  );

  clockTest(
    "wakes resumed sessions only for unseen input and honors transcript confirmation across escape/quit",
    "leaf-slc-wake-",
    function* ({ dir, fs, p }) {
      // 1. 6-case matrix: (unseen | seen | nothing) x (prompted: false | true).
      for (const left of ["unseen", "seen", "nothing"] as const) {
        for (const prompted of [false, true]) {
          const st = p.join(dir, `st-${left}-${String(prompted)}`);
          const page = yield* makePage(dir, `p-${left}-${String(prompted)}`);
          const nudges: Array<string> = [];
          let currentTurn: LiveTurn = {
            state: "idle",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          yield* inClaude(
            st,
            "s1",
            function* () {
              const w = yield* Wake;
              yield* withActivatedPage(page, () => Effect.void);
              yield* cmdClaim(page);
              if (left !== "nothing") {
                const ev = yield* addComment(page, "Which port?");
                if (left === "seen") yield* deliverEvent(page, "s1", ev);
              }
              yield* endInst("s1");
              yield* hook("claude-code", "SessionStart", "s1", { source: "resume" });
              const idle: LiveTurn = {
                state: "idle",
                since: DateTime.formatIso(yield* DateTime.now),
              };
              currentTurn = idle;
              if (prompted) {
                yield* TestClock.adjust(Duration.millis(50));
                currentTurn = {
                  state: "busy",
                  since: DateTime.formatIso(yield* DateTime.now),
                };
                yield* w.wakeInterrupted(page, { live_turn: idle, listening: false });
                yield* w.wakePendingPage(page);
                assert.deepStrictEqual(nudges, []);
                yield* hook("claude-code", "UserPromptSubmit", "s1", {
                  prompt_id: "first",
                });
              }
              yield* w.wakeInterrupted(page, { live_turn: idle, listening: false });
              yield* w.wakeInterrupted(page, { live_turn: idle, listening: false });
              assert.strictEqual(
                nudges.length,
                left === "unseen" && !prompted ? 1 : 0,
                `${left} prompted=${String(prompted)}`,
              );
              for (const line of nudges) assert.include(line, "Which port?");
            },
            {
              extra: { LEAF_DELIVERS: String(process.pid) },
              wrapHarnesses: harnessOverrides({
                nudge: (line) => Effect.sync(() => (nudges.push(line()), true)),
                liveTurn: () => Effect.sync(() => currentTurn),
              }),
            },
          );
        }
      }

      // 2. Transcript-confirmed stopped turn across escape/quit (4 cases).
      for (const stoppedBy of ["escape", "quit"] as const) {
        for (const read of [true, false]) {
          const st = p.join(dir, `tr-${stoppedBy}-${String(read)}`);
          const claudeCfg = p.join(st, "claude");
          const transcript = p.join(claudeCfg, "projects", "proj", "s1.jsonl");
          yield* fs.makeDirectory(p.dirname(transcript), { recursive: true });
          yield* fs.writeFileString(transcript, "");
          const page = yield* makePage(dir, `trp-${stoppedBy}-${String(read)}`);
          const nudges: Array<string> = [];
          let currentTurn: LiveTurn = {
            state: "busy",
            since: DateTime.formatIso(yield* DateTime.now),
          };
          yield* inClaude(
            st,
            "s1",
            function* () {
              yield* withActivatedPage(page, () => Effect.void);
              yield* cmdClaim(page);
              const comment = yield* addComment(page, "Which port?");
              const out = yield* hook("claude-code", "UserPromptSubmit", "s1", {
                prompt_id: "stopped",
                transcript_path: transcript,
              });
              if (read) {
                const ctx = hookContext(out[0]!);
                const row = {
                  type: "attachment",
                  attachment: {
                    type: "hook_additional_context",
                    content: [ctx],
                    hookName: "UserPromptSubmit",
                  },
                };
                yield* fs.writeFileString(transcript, `${JSON.stringify(row)}\n`);
              }
              if (stoppedBy === "quit") {
                yield* endInst("s1");
                yield* hook("claude-code", "SessionStart", "s1", { source: "resume" });
              }
              yield* TestClock.adjust(Duration.millis(50));
              currentTurn = {
                state: "idle",
                since: DateTime.formatIso(yield* DateTime.now),
              };
              yield* Wake.use((w) =>
                w.wakeInterrupted(page, { live_turn: currentTurn, listening: false }),
              );
              assert.strictEqual(
                nudges.length,
                read ? 0 : 1,
                `${stoppedBy} read=${String(read)}`,
              );
              yield* hook("claude-code", "UserPromptSubmit", "s1", {
                prompt_id: "next",
                transcript_path: transcript,
              });
              assert.strictEqual(
                acknowledged(yield* readEvents(page)) >= comment.seq,
                read,
                `${stoppedBy} read=${String(read)}`,
              );
            },
            {
              extra: {
                CLAUDE_CONFIG_DIR: claudeCfg,
                LEAF_DELIVERS: String(process.pid),
              },
              wrapHarnesses: harnessOverrides({
                nudge: (line) => Effect.sync(() => (nudges.push(line()), true)),
                liveTurn: () => Effect.sync(() => currentTurn),
              }),
            },
          );
        }
      }
    },
  );

  liveTest(
    "reclaims a post-session running server with prompt cwd and moves only other-installed-copy servers",
    "leaf-slc-move-",
    function* ({ dir, fs, p }) {
      // 1. Prompt reclaims page whose server outlived its session, recording prompt cwd and keeping server.
      const postPage = yield* makePage(dir, "post-page");
      const workDir = p.join(dir, "work");
      yield* fs.makeDirectory(workDir);
      yield* inClaude(
        p.join(dir, "post-state"),
        "s1",
        function* () {
          const ps = yield* PageServices;
          yield* cmdClaim(postPage);
          yield* fakeServing(postPage, { serverId: "fixture-server", port: 41000 });
          yield* endInst("s1");
          assert.isDefined(yield* ps.runningServer(postPage));
          assert.isFalse(yield* claimActive(postPage));
          const out = yield* hook("claude-code", "UserPromptSubmit", "s1", {
            cwd: workDir,
          });
          const claim = (yield* readClaim(postPage))!;
          assert.isTrue(yield* Claims.use((c) => c.isActive(claim)));
          assert.strictEqual(claim.claim.cwd, workDir);
          assert.strictEqual(
            (yield* ps.readService(postPage))?.serverId,
            "fixture-server",
          );
          assert.deepStrictEqual(out, []);
        },
        { extra: { LEAF_DELIVERS: String(process.pid) } },
      );

      // 2. Server migration matrix across installed copy, checkout, preview, older protocol, compaction, and resume.
      const currentRoot = yield* pluginRoot();
      const checkoutDir = p.join(dir, "other-checkout");
      const oldInstalledDir = p.join(dir, "plugins/cache/leaf/leaf/0a0a0a0a0a0a");
      yield* fs.makeDirectory(p.join(checkoutDir, ".git"), { recursive: true });
      yield* fs.makeDirectory(oldInstalledDir, { recursive: true });
      const currentRuntime = yield* installProvenance({ includePath: true });

      const cases = [
        ["another installed copy", true],
        ["another installed copy, before a resume", true],
        ["another installed copy, at a compaction first", true],
        ["another installed copy, once the user looks away", true],
        ["in-place git update, after session shape change", true],
        ["this copy", false],
        ["a checkout", false],
        ["another installed copy, on a preview", false],
        ["another installed copy, at an older protocol", false],
      ] as const;

      for (const [name, shouldMove] of cases) {
        const slug = name.replaceAll(/[^a-z0-9]/g, "-");
        const st = p.join(dir, `mv-${slug}`);
        const page = yield* makePage(dir, `mvp-${slug}`);
        const moved: Array<string> = [];
        const scLayer = Layer.succeed(
          ServerControl,
          ServerControl.of({
            revive: () => Effect.undefined,
            moveServer: (pg) => Effect.sync(() => void moved.push(pg)),
          }),
        );
        yield* inClaude(
          st,
          "s1",
          function* () {
            const s = yield* Sessions;
            const home = yield* StateHome;
            yield* cmdClaim(page);
            const runtime: Readonly<Record<string, unknown>> =
              name === "this copy"
                ? { ...currentRuntime }
                : name === "in-place git update, after session shape change"
                  ? { path: currentRoot, commit: "000000000000", dirty: false }
                  : name === "a checkout"
                    ? { path: checkoutDir, commit: "0a0a0a0a0a0a", dirty: false }
                    : { path: oldInstalledDir, commit: "0a0a0a0a0a0a", dirty: false };
            yield* fakeServing(page, {
              serverId: "fixture-server",
              port: 41000,
              runtime,
            });
            yield* s.recordHookSeen("s1", oldInstalledDir);
            if (name.endsWith("on a preview")) {
              yield* PREVIEW.write(p.join(page, PREVIEW_FILE), {
                example: "triage-board",
                checkout: "arm",
                interaction: "user",
                started: "2026-11-29T12:00:00Z",
                input: { source: "a".repeat(64), authored: "b".repeat(64) },
              });
            }
            if (name.endsWith("at an older protocol")) yield* writeOldProtocol(page);
            if (name.endsWith("before a resume")) yield* s.endHarnessInstance("s1");
            if (name === "in-place git update, after session shape change") {
              yield* SESSION_LIFECYCLE.remove(home.sessionFile("s1", LIFECYCLE_SUFFIX));
              assert.isFalse(yield* claimActive(page));
            }
            if (name.endsWith("at a compaction first")) {
              yield* hook("claude-code", "SessionStart", "s1", { source: "compact" });
            } else if (name.endsWith("at an older protocol")) {
              const h = (yield* Harnesses.use((hs) => hs.fromEnv))!;
              yield* Reconnect.use((r) => r.serveAgain(h, 0, undefined));
            } else if (name.endsWith("once the user looks away")) {
              yield* Effect.scoped(
                Effect.gen(function* () {
                  const locks = yield* FileLock;
                  yield* locks.takeLease(p.join(page, VIEWER_LOCK));
                  yield* hook("claude-code", "UserPromptSubmit", "s1");
                  assert.deepStrictEqual(moved, [], name);
                }),
              );
              yield* hook("claude-code", "UserPromptSubmit", "s1");
            } else {
              yield* hook("claude-code", "UserPromptSubmit", "s1");
            }
            assert.isTrue(yield* claimActive(page), name);
            assert.deepStrictEqual(moved, shouldMove ? [page] : [], name);
          },
          { extra: { LEAF_DELIVERS: String(process.pid) }, serverControl: scLayer },
        );
      }
    },
  );

  liveTest(
    "shares lifecycle across sibling pages, never blocks SessionEnd on page transactions, and guards stale/late/discovery races",
    "leaf-slc-races-",
    function* ({ dir, st, fs, p }) {
      // 1. Predecessor SessionEnd cannot release successor's page or server.
      const succPage = yield* makePage(dir, "succ");
      yield* inClaude(
        st,
        undefined,
        function* () {
          yield* fakeServing(succPage, { serverId: "fixture-server", port: 41000 });
          yield* claimSession(succPage, { id: "predecessor", cwd: dir });
          yield* claimSession(succPage, { id: "successor", cwd: dir });
          yield* endInst("predecessor");
          assert.strictEqual((yield* readClaim(succPage))?.claim.id, "successor");
          assert.isTrue(yield* claimActive(succPage));
          assert.isDefined(yield* PageServices.use((s) => s.runningServer(succPage)));
        },
        { extra: { CLAUDE_PID: String(process.pid) } },
      );

      // 2. Shared session lifecycle across 2 pages without rewriting claim files; resume reactivates only re-claimed page.
      const sharedA = yield* makePage(dir, "shared-a");
      const sharedB = p.join(dir, "shared-b");
      yield* inClaude(p.join(dir, "st-shared"), "s1", function* () {
        const home = yield* StateHome;
        yield* cmdClaim(sharedA);
        yield* hook("codex", "UserPromptSubmit", "s1", { turn_id: "provider-turn" });
        yield* cmdInit(sharedB, { selected: [] });
        const canonB = yield* canonicalPath(sharedB);
        yield* cmdClaim(canonB);

        const [fileA, fileB] = [sharedA, canonB].map((pg) => home.claimPath(pg));
        const [bytesA, bytesB] = yield* Effect.all([
          fs.readFileString(fileA!),
          fs.readFileString(fileB!),
        ]);
        for (const pg of [sharedA, canonB])
          assert.strictEqual(
            turnIdOf((yield* readClaim(pg))?.session),
            "provider-turn",
          );
        yield* hook("codex", "Interrupt", "s1", { turn_id: "provider-turn" });
        for (const pg of [sharedA, canonB])
          assert.isTrue(isTurnClosed((yield* readClaim(pg))?.session));
        assert.strictEqual(yield* fs.readFileString(fileA!), bytesA);
        assert.strictEqual(yield* fs.readFileString(fileB!), bytesB);

        yield* Sessions.use((s) => s.endSession("s1"));
        for (const pg of [sharedA, canonB]) assert.isFalse(yield* claimActive(pg));

        yield* hook("codex", "UserPromptSubmit", "s1", { turn_id: "resumed-turn" });
        yield* cmdClaim(canonB);
        assert.isTrue(yield* claimActive(canonB));
        assert.strictEqual(
          turnIdOf((yield* readClaim(canonB))?.session),
          "resumed-turn",
        );
        assert.isFalse(yield* claimActive(sharedA));
        assert.strictEqual(yield* fs.readFileString(fileA!), bytesA);
      });

      // 3. SessionEnd does NOT wait for a held PageTransaction lock.
      const txPage = yield* makePage(dir, "tx-page");
      yield* inClaude(st, "s-tx", function* () {
        yield* cmdClaim(txPage);
        const insideTx = yield* Deferred.make<void>();
        const releaseTx = yield* Deferred.make<void>();
        const holder = yield* Effect.forkChild(
          withPageTransaction(txPage, {}, () =>
            Deferred.succeed(insideTx, undefined).pipe(
              Effect.andThen(Deferred.await(releaseTx)),
            ),
          ),
        );
        yield* Deferred.await(insideTx);
        yield* endInst("s-tx");
        assert.isFalse(yield* claimActive(txPage));
        yield* Deferred.succeed(releaseTx, undefined);
        yield* Fiber.join(holder);
      });

      // 4. Late end spares resumed session (`endedAt < turnOpened`), ends when `endedAt >= turnOpened`.
      for (const resumed of [true, false]) {
        const sid = `late-end-${String(resumed)}`;
        const pg = yield* makePage(dir, sid);
        yield* inClaude(st, sid, function* () {
          yield* cmdClaim(pg);
          const turn = (yield* Sessions.use((s) => s.promptTurn(sid)))!;
          const openedMs =
            turn.turn.kind === "open" ? DateTime.toEpochMillis(turn.turn.openedAt) : 0;
          yield* endInst(sid, {
            endedAt: DateTime.makeUnsafe(resumed ? openedMs - 2000 : openedMs + 1000),
          });
          assert.strictEqual(yield* claimActive(pg), resumed);
        });
      }

      // 5. Stale Stop cannot plan or close newer turn; closed provider prompt never reopens.
      const stalePage = yield* makePage(dir, "stale-stop");
      yield* inClaude(st, "s-stale", function* () {
        yield* withActivatedPage(stalePage, () => Effect.void);
        yield* cmdClaim(stalePage);
        yield* hook("codex", "UserPromptSubmit", "s-stale", { turn_id: "old" });
        yield* hook("codex", "UserPromptSubmit", "s-stale", { turn_id: "new" });
        yield* addComment(stalePage, "for the new turn");
        const beforeLen = (yield* readEvents(stalePage)).length;
        assert.deepStrictEqual(
          yield* hook("codex", "Stop", "s-stale", { turn_id: "old" }),
          [],
        );
        assert.strictEqual((yield* readEvents(stalePage)).length, beforeLen);
        assert.isTrue(isTurnOpen(yield* readLife("s-stale"), "new"));

        yield* Sessions.use((s) => s.closeTurn("s-stale", { turnId: "new" }));
        const ended = yield* readLife("s-stale");
        assert.deepStrictEqual(
          yield* hook("codex", "UserPromptSubmit", "s-stale", { turn_id: "new" }),
          [],
        );
        assert.deepStrictEqual(yield* readLife("s-stale"), ended);
      });

      // 6. No-page Pi Stop cannot close a prompt arriving during `claims.held` discovery.
      const newerPrompt: Array<unknown> = [];
      yield* inEnv(
        {
          XDG_STATE_HOME: p.join(dir, "st-nopage-stop"),
          PI_SESSION_ID: "never-claimed",
        },
        function* () {
          yield* hook("pi", "Stop", "never-claimed");
          assert.strictEqual(newerPrompt.length, 1);
          const current = yield* readLife("never-claimed");
          assert.isTrue(isTurnOpen(current));
          assert.deepStrictEqual(current, newerPrompt[0]);
        },
        {
          wrapClaims: (real, sessions) =>
            Claims.of({
              ...real,
              held: (sid) =>
                sessions.promptTurn(sid).pipe(
                  Effect.tap((rec) =>
                    Effect.sync(() => rec !== null && newerPrompt.push(rec)),
                  ),
                  Effect.ignore,
                  Effect.andThen(real.held(sid)),
                ),
            }),
        },
      );
    },
  );
});
