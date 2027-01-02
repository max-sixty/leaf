/**
 * Contract tests for page claims, harness identity/precedence, sandbox remedies,
 * wait-lease isolation, claim/release/close, desktop Codex chat
 * discovery, and concurrent claim partition / fresh-init cleanup.
 */
import { BunServices } from "@effect/platform-bun";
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
  Option,
  PlatformError,
  Schema,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { cmdClaim, cmdClose, cmdRelease, startPage } from "../pages/hosting";
import { cmdInit } from "../pages/vendoring";
import { getMainTs } from "../commands/cli-test-helpers";
import { runLeafCommand } from "../platform/cli-presenter";
import { collectFindings, resultCommand } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { LOCK_SH, LOCK_UN } from "../platform/flock";
import { openFileDescriptor } from "../platform/fs-ops";
import { runScrubbed } from "../platform/launcher-test-helpers";
import { writeJsonFile as writeJson } from "../platform/fs-test-helpers";
import { Leases, WAITER_LOCK } from "../platform/leases";
import { Posix } from "../platform/posix";
import { withActivatedPage } from "../records/activation";
import type { EventRecord } from "../records/events";
import { readRenderReading, writeRenderReading } from "../records/render-reading";
import { bindConnection } from "../serving/connections";
import { canonicalPath, EVENTS_FILE } from "../storage/files";
import { pageKeyOfCanonical, StateHome } from "../storage/state-home";
import { appendComment } from "../records/test-helpers";
import { Claims } from "./claims";
import {
  claimActive,
  claudeEnv,
  clockTest,
  expectRefused,
  inClaude,
  inEnv,
  liveTest,
  readClaim,
  runWith,
  workOf,
  writeOldProtocol,
  writeRollout,
} from "./claims-wait-test-helpers";
import { withCollectedFindings } from "./delivery-codex-test-helpers";
import {
  claimOf,
  claimSession,
  createPage,
  fakeProcLayer,
  hookLines as hook,
  writeServiceRecord,
  mockSpawnerLayer,
} from "./test-helpers";
import { detachedEnvOverlay, Harnesses, type HarnessInstance } from "./harnesses/index";
import { Presence } from "./presence";
import { PAGE_CLAIM } from "./schemas";
import { Sessions } from "./sessions";
import { cmdWait } from "./watch";

const mkVoiced = (
  id: string,
  seq: number,
  author: "user" | "agent",
  agent?: string,
): EventRecord => {
  const base = {
    id,
    seq,
    author,
    revision: 1,
    ts: `2026-12-24T00:00:0${seq}Z`,
    attention: author === "user",
    text: id,
    ...(agent ? { agent } : {}),
  };
  return seq === 1
    ? { ...base, kind: "comment" }
    : { ...base, kind: "reply", parent: "c" };
};

const makePage = (dir: string, name: string) => createPage(dir, undefined, name);

describe("agents/claims contracts", () => {
  liveTest(
    "resolves Codex ancestor PID, nearest nested harness precedence, LEAF_AGENT override, and missing-process refusals",
    "leaf-claim-id-",
    function* ({ dir }) {
      const page = yield* makePage(dir, "codex-page");
      const codexProc = fakeProcLayer({
        ancestry: [
          { pid: 9003, name: "bun" },
          { pid: 9002, name: "sh" },
          { pid: 9001, name: "codex" },
        ],
        alivePids: new Set([9001]),
        argvByPid: { 9001: ["codex"] },
      });

      // Codex records ancestor `codex` PID (not shell `$PPID`).
      yield* inEnv(
        { XDG_STATE_HOME: dir, CODEX_THREAD_ID: "thread-shape" },
        function* () {
          const h = (yield* Harnesses.use((hs) => hs.fromEnv))!;
          assert.deepStrictEqual(h, {
            name: "codex",
            session: "thread-shape",
            agent: "Codex",
          });
          const c = yield* Claims;
          yield* c.publish(page, yield* c.prepare(h, page, dir));
          const r = (yield* c.read(page))!;
          assert.deepStrictEqual(r.session?.owner, { kind: "pid", pid: 9001 });
          assert.strictEqual(r.claim.harness, "codex");
          assert.strictEqual(
            (yield* Presence.use((pr) => pr.presence(page, []))).agent,
            "Codex",
          );
        },
        { proc: codexProc },
      );

      // Worker keeps LEAF_AGENT while hook remedies follow recorded harness (`codex`).
      yield* inEnv(
        { XDG_STATE_HOME: dir, CODEX_THREAD_ID: "w1", LEAF_AGENT: "Indexer" },
        function* () {
          const h = (yield* Harnesses.use((hs) => hs.fromEnv))!;
          assert.strictEqual(h.agent, "Indexer");
          const c = yield* Claims;
          yield* c.publish(page, yield* c.prepare(h, page, dir));
          yield* withActivatedPage(page, () => Effect.void);
          yield* appendComment(page, "hi");
          const out = yield* hook("codex", "Stop", "w1");
          const reason = (JSON.parse(out[0]!) as { reason: string }).reason;
          assert.include(reason, "leaf page claim");
          assert.include(reason, page);
          assert.strictEqual((yield* c.read(page))?.claim.agent, "Indexer");
        },
        { proc: codexProc },
      );

      // Nearest nested harness wins when Claude Code and Codex env vars are both inherited.
      const cases = [
        [
          [500, "bun", 400, "sh", 300, "codex", 200, "claude"],
          "200",
          "codex",
          "inner-codex",
        ],
        [
          [500, "bun", 400, "claude", 300, "codex"],
          "400",
          "claude-code",
          "inner-claude",
        ],
        [[500, "bun", 200, "claude"], "200", "claude-code", "inner-claude"],
      ] as const;
      for (const [flat, claudePid, expectedName, expectedSession] of cases) {
        const ancestry = [];
        for (let i = 0; i < flat.length; i += 2) {
          ancestry.push({ pid: flat[i] as number, name: flat[i + 1] as string });
        }
        const env = {
          XDG_STATE_HOME: dir,
          CODEX_THREAD_ID: "inner-codex",
          CLAUDE_CODE_SESSION_ID: "inner-claude",
          CLAUDE_PID: claudePid,
        };
        yield* inEnv(
          env,
          function* () {
            const h = (yield* Harnesses.use((hs) => hs.fromEnv))!;
            assert.strictEqual(h.name, expectedName);
            assert.strictEqual(h.session, expectedSession);
            if (h.name === "codex") {
              const ov = detachedEnvOverlay(h);
              assert.isTrue(
                "CLAUDE_CODE_SESSION_ID" in ov && !("CODEX_THREAD_ID" in ov),
              );
            }
          },
          { proc: fakeProcLayer({ ancestry }) },
        );
      }

      // Missing codex ancestor & missing CLAUDE_PID both refuse cleanly.
      const emptyPage = yield* makePage(dir, "unclaimed");
      yield* inEnv(
        { XDG_STATE_HOME: dir, CODEX_THREAD_ID: "thread-nobody" },
        function* () {
          const msg = yield* expectRefused(cmdClaim(emptyPage));
          assert.include(msg, "no codex process runs above this one");
          assert.include(msg, "python");
          assert.isNull(yield* readClaim(emptyPage));
        },
        { proc: fakeProcLayer({ ancestry: [{ pid: 77, name: "python" }] }) },
      );

      yield* inEnv(
        { XDG_STATE_HOME: dir, CLAUDE_CODE_SESSION_ID: "no-pid" },
        function* () {
          const hs = yield* Harnesses;
          assert.include(
            yield* expectRefused(hs.owner((yield* hs.fromEnv)!)),
            "CLAUDE_PID is unset",
          );
        },
      );
    },
  );

  clockTest(
    "tracks claim cwd across session end, pageAgent voice fallback, live harness naming, and background job naming",
    "leaf-claim-name-",
    function* ({ dir, fs, p }) {
      const [claudeCfg, codexHome, workDir] = ["claude", "codex", "api"].map((n) =>
        p.join(dir, n),
      );
      yield* fs.makeDirectory(p.join(claudeCfg!, "sessions"), { recursive: true });
      yield* fs.makeDirectory(codexHome!, { recursive: true });
      yield* fs.makeDirectory(workDir!, { recursive: true });
      const page = yield* makePage(dir, "p");
      const voiced = [
        mkVoiced("c", 1, "agent", "Codex"),
        mkVoiced("r1", 2, "user"),
        mkVoiced("r2", 3, "agent", "Claude"),
        mkVoiced("r3", 4, "agent"),
      ];
      const recPath = p.join(claudeCfg!, "sessions", `${process.pid}.json`);

      yield* inClaude(
        dir,
        "s1",
        function* () {
          const pr = yield* Presence;
          const c = yield* Claims;
          const s = yield* Sessions;
          const hs = yield* Harnesses;

          const init = yield* pr.presence(page, []);
          assert.strictEqual(init.agent, "Agent");
          assert.isNull(init.session_cwd);
          assert.strictEqual((yield* pr.presence(page, voiced)).agent, "Claude");

          yield* c.publish(
            page,
            yield* c.prepare((yield* hs.fromEnv)!, page, workDir!),
          );
          const claimed = yield* pr.presence(page, voiced.slice(0, 1));
          assert.strictEqual(claimed.agent, "Claude");
          assert.strictEqual(claimed.session_cwd, workDir);
          assert.isNull(claimed.session_name);

          yield* writeJson(recPath, {
            pid: process.pid,
            sessionId: "s1",
            status: "idle",
            statusUpdatedAt: 1_700_000_000_000,
            name: "🍃2 Fix the build",
          });
          yield* TestClock.adjust(Duration.millis(1100));
          assert.strictEqual(
            (yield* pr.presence(page, [])).session_name,
            "Fix the build",
          );
          yield* fs.remove(recPath);
          yield* TestClock.adjust(Duration.millis(1100));
          assert.isNull((yield* pr.presence(page, [])).session_name);
          const unkName = yield* hs.sessionName(
            { harness: "codex", id: "unknown-thread", generation: "g1" },
            null,
          );
          assert.isNull(unkName);

          yield* s.endSession("s1");
          const ended = yield* pr.presence(page, []);
          assert.strictEqual(ended.session_cwd, workDir);
          assert.isFalse(ended.session_alive);

          // Background job with no live worker still reads alive + uncounted name from state.json.
          const jobDir = p.join(dir, "job");
          yield* fs.makeDirectory(jobDir);
          yield* writeJson(p.join(jobDir, "state.json"), {
            sessionId: "s-job",
            name: "🍃1 Fix the build",
          });
          const jobSess = yield* s.ensure("s-job", { kind: "job", dir: jobDir });
          const now = yield* DateTime.now;
          yield* c.publish(
            page,
            claimOf(page, "s-job", jobSess.generation, workDir!, now),
          );
          yield* TestClock.adjust(Duration.millis(1100));
          const jobPres = yield* pr.presence(page, []);
          assert.strictEqual(jobPres.session_alive, true);
          assert.strictEqual(jobPres.session_name, "Fix the build");
        },
        { extra: { CLAUDE_CONFIG_DIR: claudeCfg, CODEX_HOME: codexHome } },
      );
    },
  );

  liveTest(
    "refuses hidden-PID sandbox claims with SANDBOX_RUNTIME remedy and handles macOS sandbox-exec boundaries",
    "leaf-sandbox-",
    function* ({ dir, st, fs }) {
      const page = yield* makePage(dir, "page");
      const hiddenEnv = {
        XDG_STATE_HOME: st,
        CLAUDE_CODE_SESSION_ID: "namespaced",
        CLAUDE_PID: "999999999",
        SANDBOX_RUNTIME: "1",
      };
      yield* inEnv(hiddenEnv, function* () {
        const msg = yield* expectRefused(cmdClaim(page));
        assert.include(msg, "SANDBOX_RUNTIME=1");
        assert.include(msg, "outside the sandbox");
        assert.isNull(yield* readClaim(page));
      });

      const sandboxExec = Bun.which("sandbox-exec");
      if (process.platform === "darwin" && sandboxExec !== null) {
        const mainTs = yield* getMainTs;
        const runSandboxed = (
          profile: string,
          args: ReadonlyArray<string>,
          env: Record<string, string | undefined>,
        ) =>
          runScrubbed(
            sandboxExec,
            ["-p", profile, process.execPath, "--no-install", mainTs, ...args],
            { env },
          ).pipe(Effect.scoped);
        yield* fs.makeDirectory(st, { recursive: true });
        const realState = yield* fs.realPath(st);
        const ok = yield* runSandboxed(
          "(version 1)(allow default)(deny signal)(allow signal (target same-sandbox))",
          ["page", "claim", page],
          claudeEnv(realState, "sandboxed"),
        );
        assert.strictEqual(ok.exitCode, 0, ok.stderr + ok.stdout);
        assert.strictEqual(JSON.parse(ok.stdout).session, "sandboxed");

        const bindPage = yield* makePage(dir, "bind-page");
        for (const [rule, cmd] of [
          [`(deny file-write* (subpath "${realState}"))`, ["page", "claim", page]],
          [
            `(deny file-read* file-write* (subpath "${realState}"))`,
            ["page", "claim", page],
          ],
          ["(deny network-bind)", ["server", "start", bindPage]],
        ] as const) {
          const res = yield* runSandboxed(
            `(version 1)(allow default)${rule}`,
            cmd,
            claudeEnv(realState, "confined", { SANDBOX_RUNTIME: "1" }),
          );
          assert.strictEqual(res.exitCode, 1, res.stdout + res.stderr);
          assert.include(
            res.stdout,
            "(SANDBOX_RUNTIME=1), so rerun it outside the sandbox",
          );
          assert.notInclude(res.stdout + res.stderr, "Traceback");
        }
      }
    },
  );

  liveTest(
    "waits out momentary shared locks on takeLease, releases crashed lease keeping inode, and isolates wait leases across claims",
    "leaf-lease-c-",
    function* ({ dir, st, fs, p }) {
      // 1. Momentary LOCK_SH does not reject takeLease (with or without content).
      yield* Effect.gen(function* () {
        const locks = yield* FileLock;
        const posix = yield* Posix;
        for (const content of [undefined, "45"] as const) {
          const lp = p.join(dir, `q-${String(content !== undefined)}.lock`);
          yield* fs.writeFileString(lp, "");
          yield* Effect.scoped(
            Effect.gen(function* () {
              const fd = yield* openFileDescriptor(lp, "read");
              assert.strictEqual(posix.flock(fd, LOCK_SH), 0);
              assert.isFalse(yield* locks.probeHeld(lp));
              const taking = yield* Effect.forkChild(
                Effect.scoped(
                  locks.takeLease(lp, content).pipe(Effect.map(Option.isSome)),
                ),
              );
              yield* Effect.yieldNow;
              posix.flock(fd, LOCK_UN);
              assert.isTrue(yield* Fiber.join(taking));
            }),
          );
        }
      }).pipe(
        Effect.provide(Layer.mergeAll(FileLock.layer, Posix.layer, BunServices.layer)),
      );

      // 2. Crashed lease holder (SIGKILL) releases flock while preserving coordination inode.
      yield* Effect.gen(function* () {
        const locks = yield* FileLock;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const lp = p.join(dir, "crashed.lock");
        const mod = p.resolve(import.meta.dirname, "../platform/leases.ts");
        const script =
          `import { BunServices } from "@effect/platform-bun"; import { Duration, Effect, Layer, Option } from "effect"; ` +
          `import { Leases } from ${JSON.stringify(mod)}; ` +
          `await Effect.runPromise(Effect.scoped(Effect.gen(function* () { ` +
          `if (Option.isNone(yield* (yield* Leases).takeLease(${JSON.stringify(lp)}))) process.exit(2); ` +
          `process.stdout.write("HELD\\n"); yield* Effect.sleep(Duration.minutes(1)); ` +
          `})).pipe(Effect.provide(Leases.layer.pipe(Layer.provide(BunServices.layer)))));`;
        const child = yield* spawner.spawn(
          ChildProcess.make(process.execPath, ["--no-install", "-e", script], {
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
          }),
        );
        const ready = yield* child.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runHead,
        );
        assert.strictEqual(Option.getOrUndefined(ready)?.trim(), "HELD");
        const before = yield* fs.stat(lp);
        assert.isTrue(yield* locks.probeHeld(lp));
        assert.isTrue(Option.isNone(yield* locks.takeLease(lp)));
        process.kill(child.pid, "SIGKILL");
        yield* child.exitStatus;
        assert.isFalse(yield* locks.probeHeld(lp));
        const after = yield* fs.stat(lp);
        assert.strictEqual(after.dev, before.dev);
        assert.deepStrictEqual(after.ino, before.ino);
        assert.isTrue(Option.isSome(yield* locks.takeLease(lp)));
      }).pipe(Effect.provide(Layer.mergeAll(FileLock.layer, BunServices.layer)));

      // 3. Exact wait lease excludes second cmdWait; new claim cannot borrow prior wait lease.
      const page = yield* makePage(dir, "wait-lease-page");
      yield* inClaude(st, undefined, function* () {
        const leases = yield* Leases;
        const lp = p.join(page, WAITER_LOCK);
        const scope = yield* Scope.make();
        assert.isTrue(
          Option.isSome(yield* leases.takeLease(lp).pipe(Scope.provide(scope))),
        );
        const second = yield* cmdWait(page, { maxPasses: 1 });
        assert.strictEqual(second.exitCode, 2);
        assert.include(
          second.findings[0]?.text ?? "",
          "another `leaf wait` is already active",
        );
        yield* Scope.close(scope, Exit.void);
        assert.isTrue(yield* fs.exists(lp));
        assert.isFalse(yield* leases.leaseSpeaksHere(lp));
      });

      const firstScope = yield* Scope.make();
      let firstTurn: string | null = null;
      yield* inClaude(st, "first", function* () {
        const leases = yield* Leases;
        const pr = yield* Presence;
        const wp = (yield* StateHome).sessionLeasePath("first", "wait");
        yield* cmdClaim(page);
        firstTurn = (yield* pr.presence(page, [])).turn;
        assert.isTrue(
          Option.isSome(yield* leases.takeLease(wp).pipe(Scope.provide(firstScope))),
        );
        assert.isTrue((yield* pr.presence(page, [])).listening);
        const dup = yield* cmdWait(page, { maxPasses: 1 });
        assert.include(
          dup.findings[0]?.text ?? "",
          "another `leaf wait` is already active",
        );
        yield* cmdClaim(page);
        const still = yield* pr.presence(page, []);
        assert.strictEqual(still.turn, firstTurn);
        assert.isTrue(still.listening);
      });
      yield* inClaude(st, "replacement", function* () {
        yield* cmdClaim(page);
        const after = yield* Presence.use((pr) => pr.presence(page, []));
        assert.notStrictEqual(after.turn, firstTurn);
        assert.isFalse(after.listening);
      });
      yield* Scope.close(firstScope, Exit.void);
    },
  );

  liveTest(
    "leaves a page with the host that drives App Server when the host's agent claims it",
    "leaf-claim-hosted-",
    function* ({ dir, st }) {
      const page = yield* makePage(dir, "hosted");
      yield* inEnv({ XDG_STATE_HOME: st, CODEX_THREAD_ID: "hosted" }, function* () {
        const { generation } = yield* claimSession(page, {
          id: "hosted",
          harness: "embedded",
          appServerPid: process.pid,
        });
        yield* cmdClaim(page);
        const { claim } = (yield* readClaim(page))!;
        assert.deepStrictEqual(
          [claim.harness, claim.generation],
          ["embedded", generation],
        );
        assert.deepStrictEqual(yield* hook("codex", "Stop", "hosted"), []);
      });

      // The same session resumed in a terminal is an ordinary Codex session.
      yield* inEnv(
        { XDG_STATE_HOME: st, CODEX_THREAD_ID: "hosted" },
        function* () {
          const h = (yield* Harnesses.use((hs) => hs.fromEnv))!;
          assert.strictEqual(h.name, "codex");
        },
        { proc: fakeProcLayer({ ancestry: [{ pid: 41, name: "codex" }] }) },
      );
    },
  );

  liveTest(
    "enforces pending-work release advice, foreign release/close refusals, and a note of the session's other pages",
    "leaf-claim-ops-",
    function* ({ dir, st }) {
      const [pageA, pageB, pageC] = yield* Effect.all([
        makePage(dir, "a"),
        makePage(dir, "b"),
        makePage(dir, "c"),
      ]);

      // Pending-work release advice, idempotent release, wait-lease untouched, close -> gone.
      yield* runWith(claudeEnv(st, "s2"), cmdClaim(pageA));
      yield* inClaude(st, "s7", function* () {
        yield* cmdClaim(pageA);
        const wp = (yield* StateHome).sessionLeasePath("s7", "wait");
        assert.isFalse(yield* Leases.use((l) => l.leaseSpeaksHere(wp)));
        assert.deepStrictEqual(yield* cmdRelease(pageA), { session: "s7" });
        assert.deepStrictEqual(yield* cmdRelease(pageA), { session: null });

        yield* cmdClaim(pageA);
        yield* withActivatedPage(pageA, () => Effect.void);
        yield* appendComment(pageA, "Wait, one more thing.");
        const stdout: Array<string> = [];
        const cmd = resultCommand(
          "release",
          {},
          Schema.Struct({ session: Schema.NullOr(Schema.String) }),
          () => cmdRelease(pageA),
        );
        const res = yield* runLeafCommand(cmd, [], {
          stderrApart: true,
          writeStdout: (l) => Effect.sync(() => void stdout.push(l)),
          writeStderr: () => Effect.void,
        });
        assert.strictEqual(res.exitCode, 0);
        const rel = JSON.parse(stdout[0]!) as {
          session: string | null;
          findings: Array<{ code: string; text: string }>;
        };
        assert.strictEqual(rel.session, "s7");
        assert.deepStrictEqual(
          rel.findings.map((f) => f.code),
          ["page-released-with-work"],
        );
        assert.include(rel.findings[0]!.text, "1 unacknowledged event");
        assert.include(rel.findings[0]!.text, `leaf page claim ${pageA}`);
        assert.strictEqual((yield* workOf(pageA)).work.activity.presence, "gone");

        yield* cmdClaim(pageB);
        assert.deepStrictEqual(yield* cmdClose(pageB), { session: "s7" });
        assert.strictEqual((yield* workOf(pageB)).work.activity.presence, "gone");
      });

      // Foreign session & bare-shell release/close refuse naming holder.
      yield* runWith(claudeEnv(st, "s-other"), cmdClaim(pageA));
      for (const caller of ["s-intruder", undefined] as const) {
        for (const op of [cmdRelease(pageA), cmdClose(pageA)]) {
          assert.include(
            yield* runWith(claudeEnv(st, caller), expectRefused(op)),
            "s-other",
          );
        }
      }
      yield* runWith(claudeEnv(st, "s-other"), cmdRelease(pageA));

      // A second page is claimed or served at the first try, and the command names the
      // pages the session already holds. Taking a page it holds names none.
      const started: Array<string> = [];
      const fakeServe = (pg: string) =>
        writeServiceRecord(pg, 1, { lifetime: "session" }).pipe(
          Effect.andThen(Effect.sync(() => (started.push(pg), "http://127.0.0.1:1/"))),
        );
      yield* inClaude(st, "s-one", function* () {
        const c = yield* Claims;
        const harness = (yield* Harnesses.use((h) => h.fromEnv))!;
        const noted = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          collectFindings(effect).pipe(
            Effect.map(({ findings }) =>
              findings.flatMap((f) =>
                f.code === "other-pages-held" ? [f.values["pages"]] : [],
              ),
            ),
          );
        assert.deepStrictEqual(yield* noted(cmdClaim(pageA)), []);
        assert.deepStrictEqual(yield* noted(cmdClaim(pageB)), [[pageA]]);
        assert.deepStrictEqual(yield* noted(cmdClaim(pageB)), []);

        const claimC = yield* c.prepare(harness, pageC, dir);
        const [others] = yield* noted(
          startPage(pageC, { claim: claimC, harness, serve: fakeServe }),
        );
        assert.sameMembers([...(others as ReadonlyArray<string>)], [pageA, pageB]);
        assert.deepStrictEqual(started, [pageC]);
        assert.strictEqual((yield* c.holder(pageC))?.claim.id, "s-one");
      });
    },
  );

  liveTest(
    "resumes workerless background jobs, tolerates unknown harnesses, validates/discovers desktop Codex chats, and survives protocol bumps",
    "leaf-claim-life-",
    function* ({ dir, st, fs, p }) {
      const [claudeCfg, codexHome] = [p.join(dir, "claude"), p.join(dir, "codex")];
      yield* fs.makeDirectory(p.join(claudeCfg, "sessions"), { recursive: true });
      yield* fs.makeDirectory(codexHome, { recursive: true });

      // 1. Background job nudge resumes via `claude --bg --resume` ONLY when worker is dead.
      const spawned: Array<ReadonlyArray<string>> = [];
      let spawnedIn: string | undefined;
      const stubSpawner = mockSpawnerLayer((command, args, cwd) => {
        spawned.push([command, ...args]);
        spawnedIn = cwd;
        return {};
      });
      const workerRec = p.join(claudeCfg, "sessions", "999999999.json");
      const jobH: HarnessInstance = {
        name: "claude-code",
        session: "s9",
        agent: "Claude",
        saved: { kind: "job", dir: p.join(dir, "job") },
      };
      const spEnv = { XDG_STATE_HOME: st, CLAUDE_CONFIG_DIR: claudeCfg };

      yield* writeJson(workerRec, {
        pid: 999_999_999,
        sessionId: "s9",
        messagingSocketPath: "/gone",
      });
      const line = "page has new input. The user chose “Merge”";
      assert.isTrue(
        yield* runWith(
          spEnv,
          Harnesses.use((h) => h.nudge(jobH, () => line, { title: "Leaf" })),
          {
            spawner: stubSpawner,
          },
        ),
      );
      assert.deepStrictEqual(spawned, [["claude", "--bg", "--resume", "s9", line]]);

      spawned.length = 0;
      yield* writeJson(workerRec, {
        pid: process.pid,
        sessionId: "s9",
        messagingSocketPath: "/gone",
      });
      yield* inEnv(
        spEnv,
        function* () {
          const hs = yield* Harnesses;
          assert.isFalse(yield* hs.nudge(jobH, () => "", { title: "Leaf" }));
          const plain: HarnessInstance = {
            name: "claude-code",
            session: "s9",
            agent: "Claude",
          };
          assert.isFalse(yield* hs.nudge(plain, () => "", { title: "Leaf" }));
        },
        { spawner: stubSpawner },
      );
      assert.deepStrictEqual(spawned, []);

      // A terminal's conversation reopens where it ran, once no process has it open, for
      // one printed turn in the permission mode it had last.
      const transcript = p.join(dir, "s9.jsonl");
      yield* fs.writeFileString(
        transcript,
        ["plan", "acceptEdits"]
          .map(
            (permissionMode) =>
              `{"type":"permission-mode","permissionMode":"${permissionMode}"}\n`,
          )
          .join(""),
      );
      yield* inEnv(spEnv, function* () {
        const sessions = yield* Sessions;
        yield* sessions.recordTranscript(yield* sessions.promptTurn("s9"), transcript);
      });
      const conversationH = (pid?: number): HarnessInstance => ({
        name: "claude-code",
        session: "s9",
        agent: "Claude",
        saved: { kind: "conversation", folder: dir, pid },
      });
      yield* inEnv(
        spEnv,
        function* () {
          const hs = yield* Harnesses;
          const reopens = (h: HarnessInstance) =>
            Effect.all([hs.inputWakes(h), hs.nudge(h, () => line, { title: "Leaf" })]);
          assert.deepStrictEqual(yield* reopens(conversationH()), [false, false]);
          yield* fs.remove(p.join(claudeCfg, "sessions", "999999999.json"));
          assert.deepStrictEqual(yield* reopens(conversationH(process.pid)), [
            false,
            false,
          ]);
          assert.deepStrictEqual(spawned, []);
          assert.deepStrictEqual(yield* reopens(conversationH()), [true, true]);
        },
        { spawner: stubSpawner },
      );
      const [printed] = spawned;
      const [allow, rest] = [
        printed!.indexOf("--allowedTools"),
        printed!.indexOf("--"),
      ];
      assert.deepStrictEqual(printed!.slice(0, allow), [
        "claude",
        "-p",
        "--resume",
        "s9",
        "--permission-mode",
        "acceptEdits",
      ]);
      const allowed = printed!.slice(allow + 1, rest);
      assert.include(allowed, "Bash(leaf thread:*)");
      assert.notInclude(allowed, "Bash(leaf page init:*)");
      assert.isTrue(printed!.at(-1)!.startsWith(line));
      assert.strictEqual(spawnedIn, dir);
      const removed = {
        ...conversationH(),
        saved: { kind: "conversation", folder: p.join(dir, "removed") },
      } as const;
      yield* inEnv(
        spEnv,
        function* () {
          const hs = yield* Harnesses;
          assert.isFalse(yield* hs.inputWakes(removed));
          assert.isFalse(yield* hs.nudge(removed, () => line, { title: "Leaf" }));
        },
        { spawner: stubSpawner },
      );
      assert.lengthOf(spawned, 1);

      // 2. Claim naming an unknown harness still reads its session and Stop hook ignores it.
      const unkPage = yield* makePage(dir, "unknown-harness");
      yield* inClaude(st, "s8", function* () {
        const home = yield* StateHome;
        yield* Sessions.use((s) => s.recordHookSeen("s8"));
        yield* cmdClaim(unkPage);
        const claim = (yield* readClaim(unkPage))!.claim;
        yield* PAGE_CLAIM.write(home.claimPath(unkPage), {
          ...claim,
          harness: "some-harness-a-later-leaf-named",
        });
        assert.isNull(
          (yield* Harnesses).fromClaim({ ...claim, harness: "future-harness" }),
        );
        assert.notInclude(
          (yield* hook("claude-code", "Stop", "s8")).join("\n"),
          unkPage,
        );
        assert.strictEqual((yield* readClaim(unkPage))?.claim.id, "s8");
      });

      // 3. Job claim overrides dead CLAUDE_PID, survives layer protocol bump, ends when state.json removed.
      const jobPage = yield* makePage(dir, "job-page");
      const jobDir = p.join(dir, "job-live");
      yield* fs.makeDirectory(jobDir);
      yield* writeJson(p.join(jobDir, "state.json"), { sessionId: "guarded" });
      const jobEnv = {
        XDG_STATE_HOME: st,
        CLAUDE_CODE_SESSION_ID: "guarded",
        CLAUDE_PID: "999999999",
        CLAUDE_JOB_DIR: jobDir,
      };
      yield* inEnv(jobEnv, function* () {
        yield* cmdClaim(jobPage);
        assert.strictEqual((yield* readClaim(jobPage))?.session?.owner.kind, "job");
        assert.isTrue(yield* claimActive(jobPage));
        yield* writeOldProtocol(jobPage);
        assert.isTrue(yield* claimActive(jobPage));
        yield* fs.remove(p.join(jobDir, "state.json"));
        assert.isFalse(yield* claimActive(jobPage));
        assert.deepStrictEqual(yield* Claims.use((c) => c.held("guarded")), []);
      });

      // 4. Desktop Codex native chat validation & hookless discovery across all cases.
      const ancestry = [
        { pid: 5002, name: "bun" },
        { pid: 5001, name: "codex" },
      ];
      const desktopProc = fakeProcLayer({
        ancestry,
        alivePids: new Set([5001]),
        argvByPid: { 5001: ["codex", "app-server"] },
      });
      const cliProc = fakeProcLayer({
        ancestry,
        alivePids: new Set([5001]),
        argvByPid: { 5001: ["codex"] },
      });

      for (const evidence of ["missing", "deleted", "other-chat"] as const) {
        const subHome = p.join(codexHome, `ev-${evidence}`);
        const sid = `desktop-${evidence}`;
        const page = yield* makePage(dir, `p-${evidence}`);
        if (evidence === "deleted")
          yield* fs.remove(yield* writeRollout(subHome, "sessions/2026/12/03", sid));
        if (evidence === "other-chat") {
          const other = yield* writeRollout(
            subHome,
            "sessions/2026/12/03",
            "another-chat",
          );
          yield* runWith(
            { XDG_STATE_HOME: st, CODEX_HOME: subHome },
            hook("codex", "UserPromptSubmit", sid, { transcript_path: other }),
            {
              proc: desktopProc,
            },
          );
        }
        yield* inEnv(
          { XDG_STATE_HOME: st, CODEX_HOME: subHome, CODEX_THREAD_ID: sid },
          function* () {
            const msg = yield* expectRefused(cmdClaim(page));
            assert.include(msg, "validated native transcript is unavailable");
            assert.include(msg, "Codex hooks enabled");
            assert.isNull(yield* readClaim(page));
          },
          { proc: desktopProc },
        );
      }

      for (const source of ["live", "archived", "wrong-chat", "ended-cli"] as const) {
        const subHome = p.join(codexHome, `src-${source}`);
        // The brackets are ones a glob would read as a pattern.
        const sid = `discover-${source}[1]`;
        const page = yield* makePage(dir, `d-${source}`);
        const folder =
          source === "archived" ? "archived_sessions" : "sessions/2026/12/03";
        const rollout = yield* writeRollout(
          subHome,
          folder,
          sid,
          source === "wrong-chat" ? "another-chat" : sid,
        );
        const h: HarnessInstance = { name: "codex", session: sid, agent: "Codex" };
        if (source === "ended-cli") {
          yield* inEnv(
            { XDG_STATE_HOME: st, CODEX_HOME: subHome },
            function* () {
              const c = yield* Claims;
              yield* c.publish(page, yield* c.prepare(h, page, dir));
              yield* Sessions.use((s) => s.endSession(sid));
            },
            { proc: cliProc },
          );
        }
        yield* inEnv(
          { XDG_STATE_HOME: st, CODEX_HOME: subHome },
          function* () {
            const c = yield* Claims;
            if (source === "archived" || source === "wrong-chat") {
              assert.include(
                yield* expectRefused(c.prepare(h, page, dir)),
                "validated native transcript",
              );
              return;
            }
            yield* c.publish(page, yield* c.prepare(h, page, dir));
            assert.isTrue(yield* claimActive(page));
            yield* fs.remove(rollout);
            assert.isFalse(yield* claimActive(page));
          },
          { proc: desktopProc },
        );
      }
    },
  );

  liveTest(
    "holds a page for a Codex Cloud task across its sandboxed commands, and hands its input to leaf wait",
    "leaf-claim-cloud-",
    function* ({ dir, st, p }) {
      const page = yield* makePage(dir, "cloud-page");
      yield* inEnv(
        { XDG_STATE_HOME: st, CODEX_HOME: p.join(dir, "codex"), CODEX_THREAD_ID: "c1" },
        function* () {
          const [, notes] = yield* withCollectedFindings(cmdClaim(page));
          assert.deepStrictEqual(
            notes.map((note) => note.code),
            ["turn-not-opened"],
          );
          assert.deepStrictEqual((yield* readClaim(page))?.session?.owner, {
            kind: "pid",
            pid: 551,
          });

          const asked = yield* appendComment(page, "Too generic?");
          const { delivery } = yield* cmdWait();
          assert.deepStrictEqual(
            delivery?.batches.flatMap(({ events }) =>
              (events as ReadonlyArray<{ id: string }>).map(({ id }) => id),
            ),
            [asked.id],
          );
        },
        {
          proc: fakeProcLayer({
            ancestry: [
              { pid: 765, name: "codex" },
              { pid: 763, name: "bwrap" },
              { pid: 551, name: "codex" },
            ],
            argvByPid: {
              765: ["codex-linux-sandbox", "--sandbox-policy-cwd", "/workspace"],
              551: ["/opt/codex/bin/codex", "exec-server"],
            },
            alivePids: new Set([551]),
          }),
        },
      );
    },
  );

  liveTest(
    "reads only own claim partition (4 of 313), resists stale aliases and unlinked locators, preserves concurrent recreated successors, and clears state-home files on fresh init",
    "leaf-conc-claims-",
    function* ({ dir, st, fs: realFs, p }) {
      // 1. O(owned) claim-partition read scaling: 4 own claims out of 313 total + transfer.
      const claimReads: Array<string> = [];
      let measure = false;
      const readSpyFs = Layer.succeed(FileSystem.FileSystem, {
        ...realFs,
        readFileString: (target, enc) => {
          if (measure && target.includes("/claims/"))
            claimReads.push(p.basename(target));
          return realFs.readFileString(target, enc);
        },
      });
      yield* inClaude(
        st,
        undefined,
        function* () {
          const c = yield* Claims;
          const home = yield* StateHome;
          const ownPages: Array<string> = [];
          for (let n = 0; n < 313; n++) {
            const pg = yield* canonicalPath(p.join(dir, "many", String(n)));
            yield* realFs.makeDirectory(pg, { recursive: true });
            if (n < 4) ownPages.push(pg);
            yield* claimSession(pg, {
              id: n < 4 ? "own" : "other",
              cwd: dir,
              acquisition: `acq-${n}`,
            });
          }
          measure = true;
          const listed = yield* c.list("own");
          measure = false;
          assert.sameMembers(
            listed.map((r) => r.claim.page),
            ownPages,
          );
          const expected = ownPages.map((pg) => p.basename(home.claimPath(pg)));
          assert.sameMembers(claimReads, expected);
          yield* claimSession(ownPages[0]!, { id: "successor", cwd: dir });
          assert.sameMembers(
            (yield* c.list("own")).map((r) => r.claim.page),
            ownPages.slice(1),
          );
          assert.deepStrictEqual(
            (yield* c.list("successor")).map((r) => r.claim.page),
            [ownPages[0]!],
          );
        },
        { fs: readSpyFs },
      );

      // 2. Stale delayed symlink alias never grants ownership; unlinked locator still discovered globally.
      const aliasPage = yield* makePage(dir, "alias-page");
      yield* inClaude(p.join(dir, "alias-state"), undefined, function* () {
        const c = yield* Claims;
        const home = yield* StateHome;
        yield* claimSession(aliasPage, { id: "prior", cwd: dir, acquisition: "a1" });
        yield* claimSession(aliasPage, {
          id: "successor",
          cwd: dir,
          acquisition: "a2",
        });
        const name = p.basename(home.claimPath(aliasPage));
        yield* realFs.makeDirectory(home.sessionClaims("prior"), { recursive: true });
        yield* realFs.symlink(aliasPage, p.join(home.sessionClaims("prior"), name));
        assert.deepStrictEqual(yield* c.list("prior"), []);
        assert.deepStrictEqual(
          (yield* c.list()).map((r) => r.claim.id),
          ["successor"],
        );
        yield* realFs.remove(p.join(home.sessionClaims("successor"), name));
        assert.deepStrictEqual(
          (yield* c.list()).map((r) => r.claim.id),
          ["successor"],
        );
      });

      // 3. Concurrent missing-page recreation preserves successor during claims.list(session).
      for (const scanSession of [undefined, "prior"] as const) {
        const recreated = yield* canonicalPath(
          p.join(dir, `recreated-${scanSession ?? "all"}`),
        );
        const observedMissing = yield* Deferred.make<void>();
        const successorWritten = yield* Deferred.make<void>();
        let paused = false;
        const raceFs = Layer.succeed(FileSystem.FileSystem, {
          ...realFs,
          stat: (target) =>
            realFs.stat(target).pipe(
              Effect.catchIf(
                (err) =>
                  !paused && target === recreated && err.reason._tag === "NotFound",
                (err) => {
                  paused = true;
                  return Deferred.succeed(observedMissing, undefined).pipe(
                    Effect.andThen(Deferred.await(successorWritten)),
                    Effect.andThen(Effect.fail(err)),
                  );
                },
              ),
            ),
        });
        yield* inClaude(
          p.join(dir, `conc-${scanSession ?? "all"}`),
          undefined,
          function* () {
            const c = yield* Claims;
            yield* claimSession(recreated, { id: "prior", cwd: dir });
            const scan = yield* Effect.forkChild(c.list(scanSession));
            yield* Deferred.await(observedMissing);
            yield* realFs.makeDirectory(recreated, { recursive: true });
            const nextId = scanSession ?? "successor";
            const succ = yield* claimSession(recreated, {
              id: nextId,
              cwd: dir,
              acquisition: "acq-succ",
            });
            yield* Deferred.succeed(successorWritten, undefined);
            assert.deepStrictEqual(yield* Fiber.join(scan), []);
            assert.strictEqual(
              (yield* c.read(recreated))?.claim.acquisition,
              succ.acquisition,
            );
            assert.deepStrictEqual(
              (yield* c.list(nextId)).map((r) => r.claim.acquisition),
              [succ.acquisition],
            );
          },
          { fs: raceFs },
        );
      }

      // 4. PermissionDenied page stands in claims.held (not mistakenly retired as deleted).
      const gonePage = yield* makePage(dir, "gone-page");
      let denyStat = false;
      const permFs = Layer.succeed(FileSystem.FileSystem, {
        ...realFs,
        stat: (target) =>
          denyStat && target === gonePage
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "stat",
                  pathOrDescriptor: target,
                }),
              )
            : realFs.stat(target),
      });
      yield* inClaude(
        p.join(dir, "gone-state"),
        "owner",
        function* () {
          yield* cmdClaim(gonePage);
          denyStat = true;
          assert.strictEqual((yield* Claims.use((c) => c.held("owner"))).length, 1);
          denyStat = false;
        },
        { fs: permFs },
      );

      // 5. Fresh `page init` at deleted path clears prior claims, connection grants,
      //    and render readings; re-initializing an existing page preserves connection grants.
      const initPage = p.join(dir, "init-recreated");
      yield* inClaude(
        p.join(dir, "init-state"),
        "prior",
        function* () {
          const c = yield* Claims;
          const home = yield* StateHome;
          yield* cmdInit(initPage, { selected: [] });
          const canon = yield* canonicalPath(initPage);
          const key = pageKeyOfCanonical(canon);
          yield* bindConnection(canon, "api", "https://example.com", {
            credentialEnv: "CONN_SECRET",
          });
          const connDir = p.join(home.root, "http-connections");
          const connFile = p.join(connDir, `${key}.json`);
          yield* writeRenderReading(canon, "d", null, [], {});

          yield* cmdInit(canon, { selected: ["ui"] });
          assert.isTrue(yield* realFs.exists(connFile));

          yield* cmdClaim(canon);
          const claimFile = home.claimPath(canon);
          assert.isTrue(yield* realFs.exists(claimFile));
          yield* realFs.remove(canon, { recursive: true });

          yield* cmdInit(canon, { selected: [] });
          assert.isNull(yield* c.read(canon));
          assert.deepStrictEqual(yield* c.held("prior"), []);
          assert.isFalse(yield* realFs.exists(claimFile));
          assert.isFalse(yield* realFs.exists(connFile));
          assert.deepStrictEqual(
            (yield* realFs.readDirectory(connDir)).filter((n) => n.endsWith(".lock")),
            [],
          );
          assert.isNull(yield* readRenderReading(canon));

          // Dropping a claim on a directory whose events.jsonl is absent fails
          // without recreating an empty events.jsonl.
          const eventsPath = p.join(canon, EVENTS_FILE);
          yield* realFs.remove(eventsPath);
          yield* cmdClose(canon).pipe(Effect.flip);
          assert.isFalse(yield* realFs.exists(eventsPath));
          yield* cmdRelease(canon).pipe(Effect.flip);
          assert.isFalse(yield* realFs.exists(eventsPath));
        },
        { extra: { CONN_SECRET: "old-token" } },
      );
    },
  );
});
