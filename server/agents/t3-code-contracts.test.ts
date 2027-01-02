/**
 * T3 Code (`t3-code`) harness contracts: environment detection & co-present
 * provider precedence, read-only `statev2.sqlite` liveness/turn/dialog queries,
 * `t3Endpoint` persistence, delivery-pointer wakes via `t3 thread send`,
 * multi-turn `leaf delivery read` reconciliation, and async failure backoff.
 */
import { assert, describe, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import { DateTime, Effect, Exit, FileSystem, Layer, Path } from "effect";
import { TestClock } from "effect/testing";
import { cmdInit } from "../pages/vendoring";
import { HARNESS_IDENTITY_ENV_VARS } from "../platform/env";
import { ProcessInfo } from "../platform/process-info";
import { readEnv } from "../platform/util";
import { activateSource } from "../records/activation";
import { acknowledged, readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { appendComment } from "../records/test-helpers";
import { canonicalPath } from "../storage/files";
import { pageKeyOfCanonical } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { T3_CODE_SPEC } from "./harnesses/t3-code";
import { Inference, RateLimitedError } from "./inference/index";
import { Presence } from "./presence";
import { Sessions } from "./sessions";
import {
  claimSession,
  eventually,
  makeAgentTestLayer,
  startItem,
  withDir,
} from "./test-helpers";
import { Wake } from "./wake";

const HTML =
  "<!doctype html><html><head><title>T3</title></head><body><section id='s'><p>Hi</p></section></body></html>";

const T3_DDL = `
CREATE TABLE orchestration_v2_projection_threads (
  thread_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  default_provider TEXT,
  active_provider_thread_id TEXT,
  archived_at TEXT,
  deleted_at TEXT
);
CREATE TABLE orchestration_v2_projection_runs (
  run_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  status TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE TABLE orchestration_v2_projection_runtime_requests (
  request_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE orchestration_v2_projection_provider_threads (
  provider_thread_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  payload_json TEXT NOT NULL
);
`;

interface T3FixtureHandle {
  readonly baseDir: string;
  readonly stateDir: string;
  readonly dbPath: string;
  readonly cliPath: string;
  readonly withDb: (fn: (db: Database) => void) => void;
}

const initT3Fixture = (
  dir: string,
  fs: FileSystem.FileSystem,
  p: Path.Path,
  options?: {
    readonly subdir?: "userdata" | "dev";
    readonly serverPid?: number | null;
    readonly cliBody?: string | null;
  },
) =>
  Effect.gen(function* () {
    const baseDir = p.join(dir, "t3");
    const stateDir = p.join(baseDir, options?.subdir ?? "userdata");
    const binDir = p.join(baseDir, "bin");
    yield* fs.makeDirectory(stateDir, { recursive: true });
    yield* fs.makeDirectory(binDir, { recursive: true });

    const dbPath = p.join(stateDir, "statev2.sqlite");
    const db = new Database(dbPath);
    db.run(T3_DDL);
    db.close();

    if (options?.serverPid !== null) {
      yield* fs.writeFileString(
        p.join(stateDir, "server-runtime.json"),
        JSON.stringify({ pid: options?.serverPid ?? process.pid }),
      );
    }

    const cliPath = p.join(binDir, "t3");
    if (options?.cliBody !== null && options?.cliBody !== undefined) {
      yield* fs.writeFileString(cliPath, `#!${process.execPath}\n${options.cliBody}\n`);
      yield* fs.chmod(cliPath, 0o755);
    }

    return {
      baseDir,
      stateDir,
      dbPath,
      cliPath,
      withDb: (fn: (db: Database) => void) => {
        const handle = new Database(dbPath);
        try {
          fn(handle);
        } finally {
          handle.close();
        }
      },
    } satisfies T3FixtureHandle;
  });

const makePage = (
  dir: string,
  fs: FileSystem.FileSystem,
  p: Path.Path,
  name = "page",
) =>
  Effect.gen(function* () {
    const pageDir = yield* canonicalPath(p.join(dir, name));
    yield* cmdInit(pageDir);
    yield* fs.writeFileString(p.join(pageDir, "index.html"), HTML);
    yield* activateSource(pageDir);
    return pageDir;
  });

describe("agents/t3-code contracts", () => {
  it.live(
    "detects T3 Code from T3CODE_THREAD_ID and resolves co-present provider env vars via ownership",
    () =>
      withDir("leaf-t3-env-", (dir, fs, p) =>
        Effect.gen(function* () {
          const t3 = yield* initT3Fixture(dir, fs, p);
          t3.withDb((db) => {
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, NULL, NULL)",
              ["thread-1", "Main thread"],
            );
            db.run(
              "INSERT INTO orchestration_v2_projection_provider_threads (provider_thread_id, thread_id, payload_json) VALUES (?, ?, ?)",
              [
                "pt-codex",
                "thread-1",
                JSON.stringify({ nativeThreadRef: { nativeId: "cx-owned" } }),
              ],
            );
          });

          const stateHome = p.join(dir, "state");
          const baseEnv = {
            XDG_STATE_HOME: stateHome,
            T3CODE_HOME: t3.baseDir,
            T3CODE_THREAD_ID: "thread-1",
          };

          // Bare T3CODE_THREAD_ID -> t3-code
          const bare = yield* Harnesses.use((h) => h.fromEnv).pipe(
            Effect.provide(makeAgentTestLayer(baseEnv)),
          );
          assert.deepStrictEqual(bare, {
            name: "t3-code",
            session: "thread-1",
            agent: "T3 Code",
          });
          assert.strictEqual(T3_CODE_SPEC.defaultAgent, "T3 Code");

          // LEAF_AGENT overrides defaultAgent
          const named = yield* Harnesses.use((h) => h.fromEnv).pipe(
            Effect.provide(makeAgentTestLayer({ ...baseEnv, LEAF_AGENT: "Gemini" })),
          );
          assert.strictEqual(named?.agent, "Gemini");

          // Co-present Codex session owned by thread-1 -> t3-code wins
          const ownedCodex = yield* Harnesses.use((h) => h.fromEnv).pipe(
            Effect.provide(
              makeAgentTestLayer({
                ...baseEnv,
                CODEX_THREAD_ID: "cx-owned",
              }),
            ),
          );
          assert.strictEqual(ownedCodex?.name, "t3-code");
          assert.strictEqual(ownedCodex?.session, "thread-1");

          // Nested standalone Codex CLI NOT owned by thread-1 -> codex wins.
          // Put T3's server at pid 7000 above codex (7001) in the process tree.
          yield* fs.writeFileString(
            p.join(t3.stateDir, "server-runtime.json"),
            JSON.stringify({ pid: 7000 }),
          );
          const codexProc = Layer.mock(ProcessInfo)({
            pidAlive: (pid) =>
              Effect.succeed(pid === process.pid || pid === 7001 || pid === 7000),
            processInfo: (pid) =>
              Effect.succeed(
                pid === 7001
                  ? { ppid: 7002, name: "codex" }
                  : pid === process.pid
                    ? { ppid: 7001, name: "bun" }
                    : undefined,
              ),
            processArgv: (pid) =>
              Effect.succeed(pid === 7001 ? ["/usr/local/bin/codex"] : undefined),
            ancestry: () =>
              Effect.succeed([
                { pid: process.pid, name: "bun" },
                { pid: 7001, name: "codex" },
                { pid: 7002, name: "sh" },
                { pid: 7000, name: "t3" },
              ]),
          });
          const nestedCodex = yield* Harnesses.use((h) => h.fromEnv).pipe(
            Effect.provide(
              makeAgentTestLayer(
                {
                  ...baseEnv,
                  CODEX_THREAD_ID: "cx-nested-standalone",
                },
                { proc: codexProc },
              ),
            ),
          );
          assert.strictEqual(nestedCodex?.name, "codex");
          assert.strictEqual(nestedCodex?.session, "cx-nested-standalone");
          yield* fs.writeFileString(
            p.join(t3.stateDir, "server-runtime.json"),
            JSON.stringify({ pid: process.pid }),
          );

          // T3-launched Claude Code (direct child of T3 server PID) -> t3-code wins
          yield* fs.writeFileString(
            p.join(t3.stateDir, "server-runtime.json"),
            JSON.stringify({ pid: 7000 }),
          );
          const claudeTreeProc = (claudePpid: number) =>
            Layer.mock(ProcessInfo)({
              pidAlive: (pid) =>
                Effect.succeed(pid === process.pid || pid === 7010 || pid === 7000),
              processInfo: (pid) =>
                Effect.succeed(
                  pid === 7010
                    ? { ppid: claudePpid, name: "claude" }
                    : pid === process.pid
                      ? { ppid: 7010, name: "bun" }
                      : undefined,
                ),
              processArgv: () => Effect.undefined,
              ancestry: () =>
                Effect.succeed([
                  { pid: process.pid, name: "bun" },
                  { pid: 7010, name: "claude" },
                  ...(claudePpid !== 7000 ? [{ pid: claudePpid, name: "sh" }] : []),
                  { pid: 7000, name: "t3" },
                ]),
            });
          const ownedClaude = yield* Harnesses.use((h) => h.fromEnv).pipe(
            Effect.provide(
              makeAgentTestLayer(
                {
                  ...baseEnv,
                  CLAUDE_CODE_SESSION_ID: "cc-owned",
                  CLAUDE_PID: "7010",
                  CLAUDECODE: "1",
                  CLAUDE_CODE_ENTRYPOINT: "t3-code",
                },
                { proc: claudeTreeProc(7000) },
              ),
            ),
          );
          assert.strictEqual(ownedClaude?.name, "t3-code");
          assert.strictEqual(ownedClaude?.session, "thread-1");

          // Nested standalone `claude` launched inside a T3 shell inherits
          // CLAUDE_CODE_ENTRYPOINT=t3-code unchanged, but is not in provider_threads
          // and its parent is the shell (not serverPid) -> claude-code wins.
          const nestedClaude = yield* Harnesses.use((h) => h.fromEnv).pipe(
            Effect.provide(
              makeAgentTestLayer(
                {
                  ...baseEnv,
                  CLAUDE_CODE_SESSION_ID: "cc-nested",
                  CLAUDE_PID: "7010",
                  CLAUDECODE: "1",
                  CLAUDE_CODE_ENTRYPOINT: "t3-code",
                },
                { proc: claudeTreeProc(7002) },
              ),
            ),
          );
          assert.strictEqual(nestedClaude?.name, "claude-code");
          assert.strictEqual(nestedClaude?.session, "cc-nested");
          yield* fs.writeFileString(
            p.join(t3.stateDir, "server-runtime.json"),
            JSON.stringify({ pid: process.pid }),
          );
        }),
      ),
  );

  it.live(
    "resolves owner via T3CODE_HOME, T3CODE_CLI_PATH, and dev stateDir; persists t3Endpoint; refuses inactive threads",
    () =>
      withDir("leaf-t3-owner-", (dir, fs, p) =>
        Effect.gen(function* () {
          const t3 = yield* initT3Fixture(dir, fs, p, { cliBody: "process.exit(0);" });
          t3.withDb((db) => {
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, NULL, NULL)",
              ["thread-live", "Ship T3 Support"],
            );
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, ?, NULL)",
              ["thread-arch", "Old", "2026-12-24T00:00:00Z"],
            );
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, NULL, ?)",
              ["thread-del", "Gone", "2026-12-24T00:00:00Z"],
            );
          });

          const stateHome = p.join(dir, "state");
          // Resolve baseDir from T3CODE_CLI_PATH=<base>/bin/t3 without T3CODE_HOME,
          // even when VITE_DEV_SERVER_URL is set in the shell (B6: must still find userdata).
          yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            const sessions = yield* Sessions;
            const liveHarness = {
              name: "t3-code" as const,
              session: "thread-live",
              agent: "T3 Code",
            };
            const owner = yield* harnesses.owner(liveHarness);
            assert.deepStrictEqual(owner, { kind: "t3-code", stateDir: t3.stateDir });

            // Bundled `<baseDir>/bin/t3` needs no persisted `t3CliPath` in SessionState.
            const savedState = yield* sessions.readState("thread-live");
            assert.isUndefined(savedState?.t3CliPath);

            // sessionName reads thread title from statev2.sqlite
            const lifecycle = yield* sessions.ensure("thread-live", owner);
            const title = yield* harnesses.sessionName(
              {
                id: "thread-live",
                generation: lifecycle.generation,
                harness: "t3-code",
              },
              lifecycle,
            );
            assert.strictEqual(title, "Ship T3 Support");

            // Archived, deleted, and missing threads are refused cleanly
            for (const badId of ["thread-arch", "thread-del", "thread-none"]) {
              const exit = yield* Effect.exit(
                harnesses.owner({
                  name: "t3-code",
                  session: badId,
                  agent: "T3 Code",
                }),
              );
              assert.isTrue(Exit.isFailure(exit));
            }
          }).pipe(
            Effect.provide(
              makeAgentTestLayer({
                XDG_STATE_HOME: stateHome,
                T3CODE_CLI_PATH: t3.cliPath,
                T3CODE_THREAD_ID: "thread-live",
                VITE_DEV_SERVER_URL: "http://localhost:5173",
              }),
            ),
          );

          // Non-bundled T3CODE_CLI_PATH is persisted to SessionState.t3CliPath.
          const customCli = p.join(dir, "custom-t3");
          yield* fs.writeFileString(customCli, "#!/bin/sh\nexit 0\n");
          yield* fs.chmod(customCli, 0o755);
          yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            const sessions = yield* Sessions;
            yield* harnesses.owner({
              name: "t3-code",
              session: "thread-live",
              agent: "T3 Code",
            });
            const saved = yield* sessions.readState("thread-live");
            assert.strictEqual(saved?.t3CliPath, customCli);
          }).pipe(
            Effect.provide(
              makeAgentTestLayer({
                XDG_STATE_HOME: stateHome,
                T3CODE_HOME: t3.baseDir,
                T3CODE_CLI_PATH: customCli,
                T3CODE_THREAD_ID: "thread-live",
              }),
            ),
          );

          // Dev stateDir resolution + dev nudge passes VITE_DEV_SERVER_URL without --base-dir
          const devLog = p.join(dir, "dev-t3-calls.jsonl");
          const devFixture = yield* initT3Fixture(p.join(dir, "dev-root"), fs, p, {
            subdir: "dev",
            cliBody: `
import fs from "node:fs";
fs.appendFileSync(${JSON.stringify(devLog)}, JSON.stringify({
  args: process.argv.slice(2),
  devUrl: process.env.VITE_DEV_SERVER_URL ?? null,
  t3Home: process.env.T3CODE_HOME ?? null,
}) + "\\n");
process.exit(0);
`,
          });
          devFixture.withDb((db) => {
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, NULL, NULL)",
              ["thread-dev", "Dev Thread"],
            );
            db.run(
              "INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, status, requested_at, completed_at) VALUES (?, ?, 1, 'completed', '2026-12-24T12:00:00.000Z', '2026-12-24T12:01:00.000Z')",
              ["run-dev-1", "thread-dev"],
            );
          });
          yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            const sessions = yield* Sessions;
            const devHarness = {
              name: "t3-code" as const,
              session: "thread-dev",
              agent: "T3 Code",
            };
            const devOwner = yield* harnesses.owner(devHarness);
            assert.deepStrictEqual(devOwner, {
              kind: "t3-code",
              stateDir: devFixture.stateDir,
            });
            yield* sessions.ensure("thread-dev", devOwner);
            const sent = yield* harnesses.nudge(devHarness, () => "dev wake", {
              title: "Leaf: new input",
            });
            assert.isTrue(sent);
          }).pipe(
            Effect.provide(
              makeAgentTestLayer({
                XDG_STATE_HOME: stateHome,
                T3CODE_HOME: devFixture.baseDir,
                T3CODE_THREAD_ID: "thread-dev",
              }),
            ),
          );
          const devCalls = JSON.parse((yield* fs.readFileString(devLog)).trim()) as {
            args: string[];
            devUrl: string | null;
            t3Home: string | null;
          };
          assert.deepStrictEqual(devCalls.args, ["thread", "send", "thread-dev", "-"]);
          assert.isNotNull(devCalls.devUrl);
          assert.isNull(devCalls.t3Home);
        }),
      ),
  );

  it.effect(
    "reports liveTurn busy / terminal / idle transitions and gates inputWakes on server PID + CLI",
    () =>
      withDir("leaf-t3-live-", (dir, fs, p) =>
        Effect.gen(function* () {
          const t3 = yield* initT3Fixture(dir, fs, p, {
            serverPid: process.pid,
            cliBody: "process.exit(0);",
          });
          t3.withDb((db) => {
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, NULL, NULL)",
              ["thread-lt", "Turn State"],
            );
            db.run(
              "INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, status, requested_at, completed_at) VALUES (?, ?, 1, 'running', '2026-12-24T12:00:00.000Z', NULL)",
              ["run-1", "thread-lt"],
            );
          });

          const stateHome = p.join(dir, "state");
          const env = {
            XDG_STATE_HOME: stateHome,
            T3CODE_HOME: t3.baseDir,
            T3CODE_CLI_PATH: t3.cliPath,
            T3CODE_THREAD_ID: "thread-lt",
          };
          const harness = {
            name: "t3-code" as const,
            session: "thread-lt",
            agent: "T3 Code",
          };

          yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            const owner = yield* harnesses.owner(harness);
            yield* Sessions.use((s) => s.ensure("thread-lt", owner));

            assert.isTrue(yield* harnesses.inputWakes(harness));
            assert.deepStrictEqual(yield* harnesses.liveTurn(harness), {
              state: "busy",
              since: "2026-12-24T12:00:00.000Z",
            });

            // Pending runtime request overrides active run -> terminal (blocks nudges!)
            t3.withDb((db) => {
              db.run(
                "INSERT INTO orchestration_v2_projection_runtime_requests (request_id, thread_id, status, created_at) VALUES (?, ?, 'pending', '2026-12-24T12:01:00.000Z')",
                ["req-1", "thread-lt"],
              );
            });
            yield* TestClock.adjust("2 seconds");
            assert.deepStrictEqual(yield* harnesses.liveTurn(harness), {
              state: "awaiting_user",
              since: "2026-12-24T12:01:00.000Z",
            });

            // Dialog resolves & run completes -> idle
            t3.withDb((db) => {
              db.run(
                "UPDATE orchestration_v2_projection_runtime_requests SET status = 'resolved' WHERE request_id = 'req-1'",
              );
              db.run(
                "UPDATE orchestration_v2_projection_runs SET status = 'completed', completed_at = '2026-12-24T12:02:00.000Z' WHERE run_id = 'run-1'",
              );
            });
            yield* TestClock.adjust("2 seconds");
            assert.deepStrictEqual(yield* harnesses.liveTurn(harness), {
              state: "idle",
              since: "2026-12-24T12:02:00.000Z",
            });

            // A run that ends leaves the turn open, and only T3 Code says it was cut short.
            const page = yield* makePage(dir, fs, p);
            yield* claimSession(page, {
              id: "thread-lt",
              harness: "t3-code",
              agent: "T3 Code",
              owner,
            });
            const asked = yield* appendComment(page, "Tighten the lede.");
            yield* startItem(page, asked.id, "Cutting it", "thread-lt", "T3 Code");
            const stands = Effect.fnUntraced(function* (status: string) {
              t3.withDb((db) => {
                db.run("UPDATE orchestration_v2_projection_runs SET status = ?", [
                  status,
                ]);
              });
              yield* TestClock.adjust("2 seconds");
              const { activity } = yield* Presence.use((service) =>
                Effect.flatMap(readEvents(page), (events) =>
                  service.readWork(page, events),
                ),
              ).pipe(Effect.map(({ work }) => work));
              return [activity.state, activity.reason, activity.workflows[0]?.state];
            });
            assert.deepStrictEqual(yield* stands("completed"), [
              "running",
              null,
              "running",
            ]);
            assert.deepStrictEqual(yield* stands("interrupted"), [
              "stalled",
              "stopped",
              "stalled",
            ]);

            // Dead server PID turns inputWakes false once cache expires
            yield* fs.writeFileString(
              p.join(t3.stateDir, "server-runtime.json"),
              JSON.stringify({ pid: 999_999_999 }),
            );
            yield* TestClock.adjust("2 seconds");
            assert.isFalse(yield* harnesses.inputWakes(harness));
          }).pipe(Effect.provide(makeAgentTestLayer(env)));
        }),
      ),
  );

  it.effect(
    "does not cache unavailable SQLite snapshots while caching alive snapshots within TTL",
    () =>
      withDir("leaf-t3-unavail-", (dir, fs, p) =>
        Effect.gen(function* () {
          const t3 = yield* initT3Fixture(dir, fs, p, { serverPid: process.pid });
          t3.withDb((db) => {
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, NULL, NULL)",
              ["thread-cache", "Cache Thread"],
            );
            db.run(
              "INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, status, requested_at, completed_at) VALUES (?, ?, 1, 'running', '2026-12-24T12:00:00.000Z', NULL)",
              ["run-1", "thread-cache"],
            );
          });

          const stateHome = p.join(dir, "state");
          const env = {
            XDG_STATE_HOME: stateHome,
            T3CODE_HOME: t3.baseDir,
            T3CODE_THREAD_ID: "thread-cache",
          };
          const harness = {
            name: "t3-code" as const,
            session: "thread-cache",
            agent: "T3 Code",
          };

          yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            const owner = yield* harnesses.owner(harness);
            const lifecycle = yield* Sessions.use((s) =>
              s.ensure("thread-cache", owner),
            );

            // Corrupt SQLite transiently -> unavailable (fail-open ownerLives, null liveTurn).
            const backup = p.join(dir, "statev2.sqlite.bak");
            yield* fs.rename(t3.dbPath, backup);
            yield* fs.writeFileString(t3.dbPath, "not a sqlite database");
            assert.isNull(yield* harnesses.liveTurn(harness));
            assert.isTrue(
              yield* harnesses.ownerLives(owner, lifecycle, "thread-cache"),
            );

            // Restore DB without advancing TestClock: unavailable result was NOT cached.
            yield* fs.rename(backup, t3.dbPath);
            assert.deepStrictEqual(yield* harnesses.liveTurn(harness), {
              state: "busy",
              since: "2026-12-24T12:00:00.000Z",
            });

            // Alive snapshot IS cached within TTL, then refreshes once TTL expires.
            t3.withDb((db) => {
              db.run(
                "UPDATE orchestration_v2_projection_runs SET status = 'completed', completed_at = '2026-12-24T12:05:00.000Z' WHERE run_id = 'run-1'",
              );
            });
            assert.deepStrictEqual(yield* harnesses.liveTurn(harness), {
              state: "busy",
              since: "2026-12-24T12:00:00.000Z",
            });
            yield* TestClock.adjust("2 seconds");
            assert.deepStrictEqual(yield* harnesses.liveTurn(harness), {
              state: "idle",
              since: "2026-12-24T12:05:00.000Z",
            });
          }).pipe(Effect.provide(makeAgentTestLayer(env)));
        }),
      ),
  );

  it.live(
    "wakes idle thread with delivery pointer, scrubs env, blocks on open dialog, reconciles multi-turn delivery read, and avoids wake loops",
    () =>
      withDir("leaf-t3-wake-", (dir, fs, p) =>
        Effect.gen(function* () {
          const logFile = p.join(dir, "t3-calls.jsonl");
          const t3 = yield* initT3Fixture(dir, fs, p, {
            serverPid: process.pid,
            cliBody: `
import fs from "node:fs";
const stdin = fs.readFileSync(0, "utf8");
const leaked = ${JSON.stringify([...HARNESS_IDENTITY_ENV_VARS])}.filter((k) => k in process.env);
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ args: process.argv.slice(2), stdin, leaked }) + "\\n");
process.exit(0);
`,
          });

          t3.withDb((db) => {
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, NULL, NULL)",
              ["thread-e2e", "E2E Thread"],
            );
            db.run(
              "INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, status, requested_at, completed_at) VALUES (?, ?, 1, 'running', '2026-12-24T12:00:00.000Z', NULL)",
              ["run-1", "thread-e2e"],
            );
          });

          const readCalls = Effect.gen(function* () {
            const exists = yield* fs.exists(logFile);
            if (!exists)
              return [] as Array<{ args: string[]; stdin: string; leaked: string[] }>;
            const raw = yield* fs.readFileString(logFile);
            return raw
              .trim()
              .split("\n")
              .filter((line) => line.length > 0)
              .map(
                (line) =>
                  JSON.parse(line) as {
                    args: string[];
                    stdin: string;
                    leaked: string[];
                  },
              );
          });

          const stateHome = p.join(dir, "state");
          const env = {
            XDG_STATE_HOME: stateHome,
            T3CODE_HOME: t3.baseDir,
            T3CODE_CLI_PATH: t3.cliPath,
            T3CODE_THREAD_ID: "thread-e2e",
          };

          yield* Effect.gen(function* () {
            const claims = yield* Claims;
            const delivery = yield* Delivery;
            const harnesses = yield* Harnesses;
            const presence = yield* Presence;
            const sessions = yield* Sessions;
            const wake = yield* Wake;

            const pageDir = yield* makePage(dir, fs, p, "plan");
            const harness = (yield* harnesses.fromEnv)!;
            assert.strictEqual(harness.name, "t3-code");

            // Turn 1 claims the page: Claims.prepare reconciles Turn 1's real run_id.
            const prepared = yield* claims.prepare(harness, pageDir, dir);
            yield* claims.publish(pageDir, prepared);
            const lc1 = yield* sessions.readLifecycle("thread-e2e");
            assert.strictEqual(lc1?.turn.kind, "open");
            assert.strictEqual(lc1?.turn.kind === "open" ? lc1.turn.id : null, "run-1");

            // User comments while Turn 1 is busy -> no wake fires.
            yield* appendComment(pageDir, "First question from page");
            const busyWoke = yield* wake.wakePendingPage(pageDir);
            assert.isFalse(busyWoke);
            assert.strictEqual((yield* readCalls).length, 0);

            // Uncached active run blocks direct nudge even if 1s cache is stale (B1).
            const activeNudge = yield* harnesses.nudge(
              harness,
              () => "should not send into active run",
              { title: "Leaf: new input" },
            );
            assert.isFalse(activeNudge);
            assert.strictEqual((yield* readCalls).length, 0);

            // Pending dialog with an unparsable timestamp STILL blocks nudge (B4).
            t3.withDb((db) => {
              db.run(
                "UPDATE orchestration_v2_projection_runs SET status = 'completed', completed_at = '2026-12-24T12:01:00.000Z' WHERE run_id = 'run-1'",
              );
              db.run(
                "INSERT INTO orchestration_v2_projection_runtime_requests (request_id, thread_id, status, created_at) VALUES (?, ?, 'pending', 'not-a-timestamp')",
                ["req-dialog", "thread-e2e"],
              );
            });
            const directNudge = yield* harnesses.nudge(
              harness,
              () => "should not send over dialog",
              { title: "Leaf: new input" },
            );
            assert.isFalse(directNudge);
            assert.strictEqual((yield* readCalls).length, 0);

            // Dialog resolves (run-1 already completed above) -> wakeInterrupted sends `t3 thread send` with `leaf delivery read <id>`.
            t3.withDb((db) => {
              db.run(
                "UPDATE orchestration_v2_projection_runtime_requests SET status = 'resolved' WHERE request_id = 'req-dialog'",
              );
            });
            const liveIdle1 = yield* eventually(
              Effect.gen(function* () {
                const live = yield* harnesses.liveTurn(harness);
                return live?.state === "idle" ? live : undefined;
              }),
            );
            const woke1 = yield* wake.wakeInterrupted(pageDir, {
              listening: false,
              live_turn: liveIdle1,
            });
            assert.isTrue(woke1);

            const calls1 = yield* eventually(
              Effect.gen(function* () {
                const list = yield* readCalls;
                return list.length === 1 ? list : undefined;
              }),
            );
            const call1 = calls1[0]!;
            assert.deepStrictEqual(call1.args, [
              "thread",
              "send",
              "--base-dir",
              t3.baseDir,
              "thread-e2e",
              "-",
            ]);
            assert.deepStrictEqual(call1.leaked, []);
            assert.include(call1.stdin, "First question from page");
            const idMatch1 = /leaf delivery read ([a-zA-Z0-9_-]+)/.exec(call1.stdin);
            assert.isNotNull(idMatch1, `expected delivery id in: ${call1.stdin}`);
            const deliveryId1 = idMatch1![1]!;

            // Turn 2 starts AFTER woke1 (which already spawned and wrote calls1)
            // and BEFORE woke2 (after the 1s cache expiry), then runs `leaf delivery read <id>`.
            const run2At = yield* DateTime.now;
            const run2Start = DateTime.formatIso(run2At);
            const run2End = DateTime.formatIso(
              DateTime.addDuration(run2At, "1 millis"),
            );
            t3.withDb((db) => {
              db.run(
                "INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, status, requested_at, completed_at) VALUES (?, ?, 2, 'running', ?, NULL)",
                ["run-2", "thread-e2e", run2Start],
              );
            });
            const readRes = yield* delivery.cmdDeliveryRead(deliveryId1);
            assert.strictEqual(readRes.id, deliveryId1);
            assert.strictEqual(readRes.batches.length, 1);

            const lc2 = yield* sessions.readLifecycle("thread-e2e");
            assert.strictEqual(lc2?.turn.kind, "open");
            assert.strictEqual(lc2?.turn.kind === "open" ? lc2.turn.id : null, "run-2");
            assert.isAbove(acknowledged(yield* readEvents(pageDir)), 0);

            // Turn 2 finishes & user posts a second comment -> wakes Turn 3 cleanly with a fresh delivery id.
            t3.withDb((db) => {
              db.run(
                "UPDATE orchestration_v2_projection_runs SET status = 'completed', completed_at = ? WHERE run_id = 'run-2'",
                [run2End],
              );
            });
            yield* appendComment(pageDir, "Second comment for turn 3");
            const liveIdle2 = yield* eventually(
              Effect.gen(function* () {
                const live = yield* harnesses.liveTurn(harness);
                return live?.state === "idle" && live.since === run2End
                  ? live
                  : undefined;
              }),
            );
            const woke2 = yield* wake.wakeInterrupted(pageDir, {
              listening: false,
              live_turn: liveIdle2,
            });
            assert.isTrue(woke2);

            const calls2 = yield* eventually(
              Effect.gen(function* () {
                const list = yield* readCalls;
                return list.length === 2 ? list : undefined;
              }),
            );
            assert.include(calls2[1]!.stdin, "Second comment for turn 3");
            const idMatch2 = /leaf delivery read ([a-zA-Z0-9_-]+)/.exec(
              calls2[1]!.stdin,
            );
            assert.isNotNull(idMatch2);
            assert.notStrictEqual(idMatch2![1], deliveryId1);

            // If Turn 3 ignores the wake and completes at a future instant after lastWake,
            // repeating wakeInterrupted does NOT loop on the same comment...
            const futureDone = "2099-01-01T00:00:00.000Z";
            t3.withDb((db) => {
              db.run(
                "INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, status, requested_at, completed_at) VALUES (?, ?, 3, 'completed', '2098-12-31T23:59:00.000Z', ?)",
                ["run-3", "thread-e2e", futureDone],
              );
            });
            const liveIdle3 = yield* eventually(
              Effect.gen(function* () {
                const live = yield* harnesses.liveTurn(harness);
                return live?.state === "idle" && live.since === futureDone
                  ? live
                  : undefined;
              }),
            );
            assert.isFalse(
              yield* wake.wakeInterrupted(pageDir, {
                listening: false,
                live_turn: liveIdle3,
              }),
            );

            // ...while a brand new comment (inputWakes === 0) STILL wakes!
            yield* appendComment(pageDir, "Third comment breaks silence");
            const woke3 = yield* wake.wakeInterrupted(pageDir, {
              listening: false,
              live_turn: liveIdle3,
            });
            assert.isTrue(woke3);
            const calls3 = yield* eventually(
              Effect.gen(function* () {
                const list = yield* readCalls;
                return list.length === 3 ? list : undefined;
              }),
            );
            assert.include(calls3[2]!.stdin, "Third comment breaks silence");

            // Presence reads live title & input_wakes cleanly
            const present = yield* presence.presence(
              pageDir,
              yield* readEvents(pageDir),
            );
            assert.strictEqual(present.session_name, "E2E Thread");
            assert.isTrue(present.input_wakes);
          }).pipe(Effect.provide(makeAgentTestLayer(env)));
        }),
      ),
  );

  it.live(
    "records wake_failed observation and enters backoff when `t3 thread send` exits non-zero",
    () =>
      withDir("leaf-t3-fail-", (dir, fs, p) =>
        Effect.gen(function* () {
          const t3 = yield* initT3Fixture(dir, fs, p, {
            serverPid: process.pid,
            cliBody: `process.stderr.write("No running T3 Code server\\n"); process.exit(2);`,
          });
          t3.withDb((db) => {
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, NULL, NULL)",
              ["thread-fail", "Fail Thread"],
            );
            db.run(
              "INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, status, requested_at, completed_at) VALUES (?, ?, 1, 'completed', '2026-12-24T12:00:00.000Z', '2026-12-24T12:01:00.000Z')",
              ["run-1", "thread-fail"],
            );
          });

          const stateHome = p.join(dir, "state");
          const env = {
            XDG_STATE_HOME: stateHome,
            T3CODE_HOME: t3.baseDir,
            T3CODE_CLI_PATH: t3.cliPath,
            T3CODE_THREAD_ID: "thread-fail",
          };

          const pageDir = yield* Effect.gen(function* () {
            const claims = yield* Claims;
            const harnesses = yield* Harnesses;
            const wake = yield* Wake;

            const pd = yield* makePage(dir, fs, p, "fail-page");
            const harness = (yield* harnesses.fromEnv)!;
            const prepared = yield* claims.prepare(harness, pd, dir);
            yield* claims.publish(pd, prepared);
            yield* appendComment(pd, "Will fail to wake");

            const woke = yield* wake.wakePendingPage(pd);
            assert.isTrue(woke);
            return pd;
          }).pipe(Effect.provide(makeAgentTestLayer(env)));

          // Scope exit drained pendingNudgeWatchers; observation & backoff are on disk.
          const obs = yield* readObservations(pageDir);
          const failedObs = obs.find((row) => row["type"] === "wake_failed");
          assert.isDefined(failedObs);
          assert.strictEqual(failedObs?.["harness"], "t3-code");
          assert.strictEqual(failedObs?.["returncode"], 2);
          assert.include(
            String(failedObs?.["detail"] ?? ""),
            "No running T3 Code server",
          );

          const state = yield* Sessions.use((s) => s.readState("thread-fail")).pipe(
            Effect.provide(makeAgentTestLayer(env)),
          );
          const backoff = state?.nudgeBackoff?.[pageKeyOfCanonical(pageDir)];
          assert.strictEqual(backoff?.state, "backoff");
          assert.strictEqual(backoff?.attempts, 1);
        }),
      ),
  );

  it.live(
    "routes T3 Code stateless inference by active provider (claudeAgent, antigravity with GEMINI_HOME scrub, default_provider fallback, errors/429s)",
    () =>
      withDir("leaf-t3-infer-", (dir, fs, p) =>
        Effect.gen(function* () {
          const t3 = yield* initT3Fixture(dir, fs, p, { serverPid: process.pid });
          const claudeLog = p.join(dir, "claude-calls.jsonl");
          const agyLog = p.join(dir, "agy-calls.jsonl");
          const binDir = p.join(dir, "fake-bin");
          yield* fs.makeDirectory(binDir, { recursive: true });

          // Stub `claude` CLI: inspects args/stdin/env and returns JSON envelopes
          // matching real `claude -p --output-format json --json-schema ...`.
          yield* fs.writeFileString(
            p.join(binDir, "claude"),
            `#!${process.execPath}
import fs from "node:fs";
const stdin = fs.readFileSync(0, "utf8");
const args = process.argv.slice(2);
const schemaIdx = args.indexOf("--json-schema");
const wireSchema = schemaIdx >= 0 ? JSON.parse(args[schemaIdx + 1]) : null;
const leaked = ${JSON.stringify([...HARNESS_IDENTITY_ENV_VARS, "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"])}.filter((k) => k in process.env);
fs.appendFileSync(${JSON.stringify(claudeLog)}, JSON.stringify({ args, stdin, wireSchema, leaked }) + "\\n");
if (stdin.includes("TRIGGER_429")) {
  console.log(JSON.stringify({
    type: "result",
    is_error: true,
    api_error_status: 429,
    result: "API Error: 429 rate_limit_error",
  }));
  process.exit(0);
}
if (stdin.includes("TRIGGER_SUBTYPE_ERR")) {
  console.log(JSON.stringify({
    type: "result",
    subtype: "error_max_structured_output_retries",
    is_error: false,
    errors: ["could not match schema"],
  }));
  process.exit(0);
}
if (stdin.includes("TRIGGER_ARRAY")) {
  console.log(JSON.stringify({
    type: "result",
    is_error: false,
    structured_output: { answer: ["alpha", "beta"] },
    duration_api_ms: 88,
    total_cost_usd: 0.0004,
    usage: { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 2, output_tokens: 7 },
  }));
  process.exit(0);
}
console.log(JSON.stringify({
  type: "result",
  is_error: false,
  structured_output: { title: "Claude Title" },
  duration_api_ms: 120,
  total_cost_usd: 0.0005,
  usage: { input_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 100, output_tokens: 9 },
}));
`,
            { mode: 0o755 },
          );

          // Stub `agy` CLI: records whether T3's isolated GEMINI_HOME was stripped.
          yield* fs.writeFileString(
            p.join(binDir, "agy"),
            `#!${process.execPath}
import fs from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log("1.6.1");
  process.exit(0);
}
const stdin = fs.readFileSync(0, "utf8");
fs.appendFileSync(${JSON.stringify(agyLog)}, JSON.stringify({
  stdin,
  geminiHome: process.env.GEMINI_HOME ?? null,
  forceFile: process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE ?? null,
}) + "\\n");
console.log(JSON.stringify({
  status: "SUCCESS",
  response: JSON.stringify({ title: "Agy Title" }),
  usage: { input_tokens: 30, output_tokens: 6 },
}));
`,
            { mode: 0o755 },
          );

          t3.withDb((db) => {
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, default_provider, active_provider_thread_id, archived_at, deleted_at) VALUES (?, ?, ?, ?, NULL, NULL)",
              ["thread-claude", "Claude Thread", "codex", "pt-claude"],
            );
            db.run(
              "INSERT INTO orchestration_v2_projection_provider_threads (provider_thread_id, thread_id, payload_json) VALUES (?, ?, ?)",
              ["pt-claude", "thread-claude", JSON.stringify({ driver: "claudeAgent" })],
            );
            // Falls back to default_provider when active_provider_thread_id is NULL.
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, default_provider, active_provider_thread_id, archived_at, deleted_at) VALUES (?, ?, ?, NULL, NULL, NULL)",
              ["thread-agy", "Agy Thread", "antigravity"],
            );
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, default_provider, active_provider_thread_id, archived_at, deleted_at) VALUES (?, ?, ?, NULL, NULL, NULL)",
              ["thread-unsupported", "Cursor Thread", "cursor"],
            );
          });

          const stateHome = p.join(dir, "state");
          const currentPath = (yield* readEnv("PATH")) ?? "";
          const baseEnv = {
            XDG_STATE_HOME: stateHome,
            T3CODE_HOME: t3.baseDir,
            PATH: `${binDir}:${currentPath}`,
          };

          // 1. claudeAgent: active provider wins over default_provider; object + wrapped array schema + 429 + subtype error.
          // Claim in T3 env, then run inference in scrubbed detached-server env (no T3CODE_THREAD_ID/T3CODE_HOME,
          // with inherited CLAUDECODE=1 / CLAUDE_CODE_ENTRYPOINT=t3-code that must be stripped before calling `claude`).
          const pageDir = yield* Effect.gen(function* () {
            const claims = yield* Claims;
            const harnesses = yield* Harnesses;
            const pd = yield* makePage(dir, fs, p, "infer-page");
            const harness = (yield* harnesses.fromEnv)!;
            const prepared = yield* claims.prepare(harness, pd, dir);
            yield* claims.publish(pd, prepared);
            return pd;
          }).pipe(
            Effect.provide(
              makeAgentTestLayer({ ...baseEnv, T3CODE_THREAD_ID: "thread-claude" }),
            ),
          );

          const detachedClaudeEnv = {
            XDG_STATE_HOME: stateHome,
            PATH: `${binDir}:${currentPath}`,
            CLAUDECODE: "1",
            CLAUDE_CODE_ENTRYPOINT: "t3-code",
          };
          yield* Effect.gen(function* () {
            const inference = yield* Inference;
            const harness = {
              name: "t3-code" as const,
              session: "thread-claude",
              agent: "T3 Code",
            };

            const objRes = yield* inference.generateForPage(pageDir, {
              input: "Name this thread",
              instructions: "- Short title",
              schema: {
                type: "object",
                properties: { title: { type: "string" } },
                required: ["title"],
                additionalProperties: false,
              },
            });
            assert.deepStrictEqual(objRes.value, { title: "Claude Title" });
            assert.strictEqual(objRes.usage.inputTokens, 120);
            assert.strictEqual(objRes.usage.outputTokens, 9);
            assert.strictEqual(objRes.apiDurationMs, 120);
            assert.strictEqual(objRes.costUsd, 0.0005);

            // Non-object schema wraps into `{ answer }` (hoisting $schema/$defs) and unwraps before validating.
            const arrRes = yield* inference.infer(harness, {
              pageDir,
              input: "TRIGGER_ARRAY",
              instructions: "",
              schema: {
                $schema: "https://json-schema.org/draft/2020-12/schema",
                type: "array",
                items: { type: "string" },
              },
            });
            assert.deepStrictEqual(arrRes.value, ["alpha", "beta"]);
            assert.strictEqual(arrRes.usage.inputTokens, 17);

            // 429 with exit 0 still surfaces RateLimitedError.
            const rateErr = yield* Effect.flip(
              inference.infer(harness, {
                pageDir,
                input: "TRIGGER_429",
                instructions: "",
                schema: { type: "object" },
              }),
            );
            assert.instanceOf(rateErr, RateLimitedError);

            // error_* subtype with is_error: false surfaces errors[].
            const subtypeErr = yield* Effect.flip(
              inference.infer(harness, {
                pageDir,
                input: "TRIGGER_SUBTYPE_ERR",
                instructions: "",
                schema: { type: "object" },
              }),
            );
            assert.strictEqual(subtypeErr._tag, "InferenceError");
            assert.include(subtypeErr.reason, "could not match schema");
          }).pipe(Effect.provide(makeAgentTestLayer(detachedClaudeEnv)));

          const claudeCalls = (yield* fs.readFileString(claudeLog))
            .trim()
            .split("\n")
            .map(
              (line) =>
                JSON.parse(line) as {
                  args: string[];
                  wireSchema: Record<string, unknown>;
                  leaked: string[];
                },
            );
          assert.strictEqual(claudeCalls.length, 4);
          assert.deepStrictEqual(claudeCalls[0]!.leaked, []);
          assert.include(claudeCalls[0]!.args, "--system-prompt=- Short title");
          assert.isTrue(
            claudeCalls[1]!.args.some((arg) => arg.startsWith("--system-prompt=")),
          );
          assert.strictEqual(claudeCalls[0]!.wireSchema["type"], "object");
          assert.strictEqual(claudeCalls[1]!.wireSchema["type"], "object");
          assert.strictEqual(
            claudeCalls[1]!.wireSchema["$schema"],
            "https://json-schema.org/draft/2020-12/schema",
          );
          assert.deepStrictEqual(claudeCalls[1]!.wireSchema["required"], ["answer"]);

          // 2. antigravity: strips T3's isolated GEMINI_HOME under <stateDir>/providers/antigravity,
          // and preserves a custom user GEMINI_HOME outside T3's userdata.
          const t3ProfileHome = p.join(
            t3.stateDir,
            "providers",
            "antigravity",
            "abc123",
          );
          yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            const sessions = yield* Sessions;
            const inference = yield* Inference;
            const harness = (yield* harnesses.fromEnv)!;
            yield* sessions.ensure(harness.session, yield* harnesses.owner(harness));
            const agyRes = yield* inference.infer(harness, {
              pageDir,
              input: "Name it",
              instructions: "",
              schema: {
                type: "object",
                properties: { title: { type: "string" } },
                required: ["title"],
              },
            });
            assert.deepStrictEqual(agyRes.value, { title: "Agy Title" });
          }).pipe(
            Effect.provide(
              makeAgentTestLayer({
                ...baseEnv,
                T3CODE_THREAD_ID: "thread-agy",
                GEMINI_HOME: t3ProfileHome,
                AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
              }),
            ),
          );
          const customGeminiHome = p.join(dir, "custom-gemini");
          const customProvider = yield* Harnesses.use((h) =>
            h.t3Provider("thread-agy"),
          ).pipe(
            Effect.provide(
              makeAgentTestLayer({
                XDG_STATE_HOME: stateHome,
                GEMINI_HOME: customGeminiHome,
              }),
            ),
          );
          assert.deepStrictEqual(customProvider, { driver: "antigravity" });
          const agyCalls = (yield* fs.readFileString(agyLog))
            .trim()
            .split("\n")
            .map(
              (line) =>
                JSON.parse(line) as {
                  geminiHome: string | null;
                  forceFile: string | null;
                },
            );
          assert.strictEqual(agyCalls.length, 1);
          assert.isNull(agyCalls[0]!.geminiHome);
          assert.isNull(agyCalls[0]!.forceFile);

          // 3. Unsupported driver returns a 503 InferenceError naming the provider.
          const unsupErr = yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            const sessions = yield* Sessions;
            const inference = yield* Inference;
            const harness = (yield* harnesses.fromEnv)!;
            yield* sessions.ensure(harness.session, yield* harnesses.owner(harness));
            return yield* Effect.flip(
              inference.infer(harness, {
                pageDir,
                input: "hi",
                instructions: "",
                schema: { type: "object" },
              }),
            );
          }).pipe(
            Effect.provide(
              makeAgentTestLayer({
                ...baseEnv,
                T3CODE_THREAD_ID: "thread-unsupported",
              }),
            ),
          );
          assert.strictEqual(unsupErr._tag, "InferenceError");
          if (unsupErr._tag === "InferenceError") {
            assert.strictEqual(unsupErr.status, 503);
            assert.include(unsupErr.reason, "cursor");
          }
        }),
      ),
  );

  it.live(
    "hands claimed page URLs to `t3 browser open --in-app --reuse` with T3CODE_THREAD_ID preserved and other harness vars scrubbed",
    () =>
      withDir("leaf-t3-preview-", (dir, fs, p) =>
        Effect.gen(function* () {
          const logFile = p.join(dir, "browser-calls.jsonl");
          const t3 = yield* initT3Fixture(dir, fs, p, {
            serverPid: process.pid,
            cliBody: `
import fs from "node:fs";
const leaked = ${JSON.stringify([...HARNESS_IDENTITY_ENV_VARS].filter((k) => k !== "T3CODE_THREAD_ID"))}.filter((k) => k in process.env);
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({
  args: process.argv.slice(2),
  threadId: process.env.T3CODE_THREAD_ID ?? null,
  leaked,
}) + "\\n");
process.exit(0);
`,
          });
          t3.withDb((db) => {
            db.run(
              "INSERT INTO orchestration_v2_projection_threads (thread_id, title, archived_at, deleted_at) VALUES (?, ?, NULL, NULL)",
              ["thread-preview", "Preview Thread"],
            );
          });

          const stateHome = p.join(dir, "state");
          yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            const sessions = yield* Sessions;
            const harness = (yield* harnesses.fromEnv)!;
            const owner = yield* harnesses.owner(harness);
            yield* sessions.ensure(harness.session, owner);

            const opened = yield* harnesses.openPreview(
              harness,
              "http://127.0.0.1:43210/?t=abc",
            );
            assert.isTrue(opened);
          }).pipe(
            Effect.provide(
              makeAgentTestLayer({
                XDG_STATE_HOME: stateHome,
                T3CODE_HOME: t3.baseDir,
                T3CODE_CLI_PATH: t3.cliPath,
                T3CODE_THREAD_ID: "thread-preview",
                CLAUDE_CODE_SESSION_ID: "leaked-cc",
              }),
            ),
          );

          const calls = yield* eventually(
            Effect.gen(function* () {
              if (!(yield* fs.exists(logFile))) return undefined;
              const text = (yield* fs.readFileString(logFile)).trim();
              if (text.length === 0) return undefined;
              return text.split("\n").map(
                (line) =>
                  JSON.parse(line) as {
                    args: string[];
                    threadId: string | null;
                    leaked: string[];
                  },
              );
            }),
          );
          assert.strictEqual(calls.length, 1);
          assert.deepStrictEqual(calls[0]!.args, [
            "browser",
            "open",
            "--in-app",
            "--reuse",
            "--base-dir",
            t3.baseDir,
            "http://127.0.0.1:43210/?t=abc",
          ]);
          assert.strictEqual(calls[0]!.threadId, "thread-preview");
          assert.deepStrictEqual(calls[0]!.leaked, []);
        }),
      ),
  );
});
