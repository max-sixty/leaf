/**
 * Antigravity harness contracts (complementing `harnesses.test.ts`,
 * `hooks.test.ts`, `inference.test.ts`, and `sandbox.test.ts`).
 */
import { assert, describe, it, vi } from "@effect/vitest";
import { Database } from "bun:sqlite";
import { DateTime, Effect, Fiber, FileSystem, Layer, Path, Schema } from "effect";
import { Headers, HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { startPage } from "../pages/hosting";
import { cmdInit } from "../pages/vendoring";
import { runLeafCommand } from "../platform/cli-presenter";
import { resultCommand } from "../platform/command-result";
import * as fsOps from "../platform/fs-ops";
import { ProcessInfo } from "../platform/process-info";
import { retryDelaySeconds } from "../platform/util";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { appendComment, appendEvent } from "../records/test-helpers";
import { keyCookies } from "../serving/security";
import { PageServices } from "../serving/service-record";
import { isRunningLeaf, installProvenance, provenanceLabel } from "../source/layer";
import { canonicalPath } from "../storage/files";
import { pageKeyOfCanonical, StateHome } from "../storage/state-home";
import { Claims } from "./claims";
import { Delivery, pointedDeliveryId } from "./delivery";
import { ANTIGRAVITY_SPEC } from "./harnesses/antigravity";
import { Harnesses } from "./harnesses/index";
import { Hooks } from "./hooks";
import {
  answering,
  ANTIGRAVITY_MODEL,
  Inference,
  RateLimitedError,
} from "./inference/index";
import { Presence } from "./presence";
import { ANTIGRAVITY_ENDPOINT, LIFECYCLE_SUFFIX, SESSION_LIFECYCLE } from "./schemas";
import { isTurnClosed, Sessions, turnIdOf } from "./sessions";
import {
  claimPage,
  DeadHttpLayer,
  eventually,
  initPage,
  makeAgentTestLayer,
  type Obj,
  withDir,
} from "./test-helpers";
import { Wake } from "./wake";

type Harness = {
  readonly name: "antigravity" | "claude-code";
  readonly session: string;
  readonly agent: string;
};
const HTML =
  "<!doctype html><html><head><title>A</title></head><body><section id='s'><p>Hi</p></section></body></html>";
const AGY = (session: string): Harness => ({
  name: "antigravity",
  session,
  agent: "Antigravity",
});
const enc = new TextEncoder();
const dec = new TextDecoder();

const mockHttp = (fn: (b: Obj) => { status: number; body: string } | "err") =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((req) =>
      Effect.suspend(() => {
        const b =
          req.body._tag === "Uint8Array"
            ? (JSON.parse(dec.decode(req.body.body)) as Obj)
            : {};
        const out = fn(b);
        return out === "err"
          ? Effect.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({
                  request: req,
                  cause: new Error("reset"),
                }),
              }),
            )
          : Effect.succeed(
              HttpClientResponse.fromWeb(
                req,
                new Response(out.body, {
                  status: out.status,
                  headers: { "Content-Type": "application/json" },
                }),
              ),
            );
      }),
    ),
  );

const fixedProc = (pid: number) =>
  Layer.mock(ProcessInfo)({
    pidAlive: (p) => Effect.succeed(p === pid || p === process.pid),
    processInfo: () => Effect.succeed({ ppid: 1, name: "language_server" }),
    ancestry: () => Effect.succeed([{ pid, name: "language_server" }]),
    processArgv: () => Effect.succeed(["language_server"]),
  });

const makeLayer = (o: {
  readonly env?: Record<string, string | undefined>;
  readonly http?: Layer.Layer<HttpClient.HttpClient>;
  readonly proc?: Layer.Layer<ProcessInfo>;
  readonly wrapWake?: (w: Wake["Service"]) => Wake["Service"];
  readonly wrapH?: (h: Harnesses["Service"]) => Harnesses["Service"];
}) =>
  makeAgentTestLayer(o.env ?? {}, {
    http: o.http ?? DeadHttpLayer,
    proc: o.proc ?? fixedProc(process.pid),
    ...(o.wrapH ? { wrapHarnesses: (h) => Harnesses.of(o.wrapH!(h)) } : {}),
    ...(o.wrapWake ? { wrapWake: (w) => Wake.of(o.wrapWake!(w)) } : {}),
  });

const ownTask = (page: string, session: string, title: string) =>
  appendEvent(page, {
    kind: "task",
    author: "agent",
    agent: "Antigravity",
    session,
    subject: { kind: "page" },
    title,
  });
const setEp = (
  sid: string,
  ep: {
    address: string;
    token: string;
    pid: number;
    exe?: string;
    appData?: string;
    sidecar?: boolean;
  },
) =>
  Effect.gen(function* () {
    const [sessions, home] = [yield* Sessions, yield* StateHome];
    const existing = yield* sessions.readLifecycle(sid);
    if (existing === null) {
      yield* SESSION_LIFECYCLE.write(home.sessionFile(sid, LIFECYCLE_SUFFIX), {
        id: sid,
        generation: `gen-${sid}`,
        revision: 1,
        beganAt: yield* DateTime.now,
        endedAt: null,
        providerNamedTurns: false,
        owner: { kind: "antigravity", pid: ep.pid },
        turn: { kind: "unstarted" },
      });
    }
    yield* ANTIGRAVITY_ENDPOINT.write(home.antigravityEndpointPath(ep.pid), ep);
  });

const setupPage = Effect.fnUntraced(function* (dir: string, sid: string) {
  const [fs, p] = [yield* FileSystem.FileSystem, yield* Path.Path];
  yield* cmdInit(dir, { selected: [] });
  yield* fs.writeFileString(p.join(dir, "index.html"), HTML);
  yield* activateSource(dir);
  const canon = yield* claimPage(dir, sid, "antigravity", "Antigravity", {
    kind: "antigravity",
    pid: process.pid,
  });
  yield* (yield* PageServices).writeService(canon, {
    host: "127.0.0.1",
    bind: "127.0.0.1",
    port: 1,
    enabled: true,
    lifetime: "session",
    runtime: {},
    serverId: "srv-1",
  });
  return canon;
});

const runHook = (payload: Obj) =>
  Effect.gen(function* () {
    const out: Array<string> = [];
    yield* (yield* Hooks).cmdHook("antigravity", payload, {
      emit: (l) => Effect.sync(() => void out.push(l)),
    });
    return out.length > 0 ? (JSON.parse(out[0]!) as Obj) : {};
  });
const stepMsg = (o: Obj) =>
  (o["injectSteps"] as Array<{ systemMessage: { systemMessage: string } }>)[0]!
    .systemMessage.systemMessage;

/** A conversation's summary: its title, step count and change time, then the step (1) at
 *  index 6 that waits (8), whose status (4) is `WAITING` (9). */
const WAITING = Uint8Array.fromHex("0a04546573741084011a040801100242060a0220091006");

const putRow = (
  dbPath: string,
  row: [string, string, string, string, number, string],
  summary?: Uint8Array,
) => {
  const db = new Database(dbPath);
  try {
    db.run("PRAGMA journal_mode=WAL");
    db.run(
      "CREATE TABLE IF NOT EXISTS conversation_summaries (" +
        "conversation_id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', " +
        "parent_conversation_id TEXT NOT NULL DEFAULT '', not_fully_idle NUMERIC NOT NULL DEFAULT 0, last_modified_time DATETIME NOT NULL, raw_summary BLOB)",
    );
    db.run("INSERT OR REPLACE INTO conversation_summaries VALUES (?,?,?,?,?,?,?)", [
      ...row,
      summary ?? null,
    ]);
  } finally {
    db.close();
  }
};

const writeScript = Effect.fnUntraced(function* (
  dir: string,
  name: string,
  js: string,
) {
  const [fs, p] = [yield* FileSystem.FileSystem, yield* Path.Path];
  const [jsPath, shPath] = [p.join(dir, `${name}.mjs`), p.join(dir, name)];
  yield* fs.writeFileString(jsPath, js);
  yield* fs.writeFileString(
    shPath,
    `#!/bin/sh\nexec "${process.execPath}" "${jsPath}" "$@"\n`,
    { mode: 0o755 },
  );
  return shPath;
});

/**
 * A stand-in for Antigravity Desktop, in a home folder under `dir`: the conversations it
 * keeps, whether it runs, and the messages sent to each process that ran it.
 */
const makeDesktopApp = Effect.fnUntraced(function* (dir: string) {
  const [fs, p] = [yield* FileSystem.FileSystem, yield* Path.Path];
  const userHome = p.join(dir, "home");
  const appData = p.join(userHome, ".gemini", "antigravity");
  for (const name of ["conversations", "annotations", "daemon"]) {
    yield* fs.makeDirectory(p.join(appData, name), { recursive: true });
  }
  const homeSpy = vi.spyOn(fsOps, "homeDir").mockReturnValue(userHome);
  yield* Effect.addFinalizer(() => Effect.sync(() => homeSpy.mockRestore()));
  const sentFile = p.join(dir, "sent.jsonl");
  const exe = yield* writeScript(
    dir,
    "language_server",
    `import fs from "node:fs";
fs.appendFileSync(${JSON.stringify(sentFile)}, JSON.stringify({
  argv: process.argv.slice(2),
  address: process.env.ANTIGRAVITY_LS_ADDRESS,
  token: process.env.ANTIGRAVITY_CSRF_TOKEN,
}) + "\\n");`,
  );
  let running: number | undefined;
  let runState = "RUN_STATE_IDLE";
  const reused = new Set<number>();
  const conversationFile = (sid: string) =>
    p.join(appData, "conversations", `${sid}.db`);
  const annotate = (sid: string, text: string) =>
    fs.writeFileString(p.join(appData, "annotations", `${sid}.pbtxt`), text);
  return {
    keep: (sid: string, updated: string) =>
      Effect.gen(function* () {
        yield* fs.writeFileString(conversationFile(sid), "");
        // Quitting mid-turn leaves the last summary saying that the turn runs, and the
        // agents it started.
        const summaries = p.join(appData, "conversation_summaries.db");
        const running = "CASCADE_RUN_STATUS_RUNNING";
        putRow(summaries, [sid, "Chat", running, "", 1, updated]);
        putRow(summaries, [`${sid}-child`, "Helper", running, sid, 1, updated]);
      }),
    annotate,
    remove: (sid: string) => fs.remove(conversationFile(sid)),
    /** Opens the app as process `pid`, listening on `port`, with its conversations so. */
    open: (pid: number, port: number, conversations: "IDLE" | "RUNNING") =>
      Effect.gen(function* () {
        running = pid;
        runState = `RUN_STATE_${conversations}`;
        yield* fs.writeFileString(
          p.join(appData, "daemon", `hub_${port}.json`),
          JSON.stringify({
            pid,
            httpsPort: 0,
            httpPort: port,
            csrfToken: `tok-${pid}`,
          }),
        );
      }),
    /** Quits it, which leaves its files behind, and its pid to any other program. */
    quit: Effect.sync(() => {
      running = undefined;
    }),
    reusePid: (pid: number) => Effect.sync(() => void reused.add(pid)),
    sent: fs.readFileString(sentFile).pipe(
      Effect.map((text) =>
        // The stand-in may be mid-write: read only the lines it has finished.
        text
          .split("\n")
          .slice(0, -1)
          .map((line) => JSON.parse(line) as Obj),
      ),
      Effect.orElseSucceed((): ReadonlyArray<Obj> => []),
    ),
    proc: Layer.mock(ProcessInfo)({
      pidAlive: (pid) => Effect.succeed(pid === running || reused.has(pid)),
      processInfo: (pid) =>
        Effect.succeed(
          pid === running
            ? { ppid: 1, name: "language_server" }
            : reused.has(pid)
              ? { ppid: 1, name: "zsh" }
              : undefined,
        ),
      ancestry: () =>
        Effect.succeed(
          running === undefined ? [] : [{ pid: running, name: "language_server" }],
        ),
      processArgv: () => Effect.succeed([exe, "--standalone"]),
    }),
    /** Answers for its conversations as the real app does once it has started. */
    http: (updated: string) =>
      mockHttp(() =>
        running === undefined
          ? "err"
          : {
              status: 200,
              body: JSON.stringify({
                id: "c",
                annotations: {},
                state: { runState, updateTime: updated },
              }),
            },
      ),
  };
});

describe("agents/antigravity contracts", () => {
  it.live(
    "keeps an `agy` conversation's page after it quits, where what it was doing has stopped, and goes on once the user writes there",
    () =>
      withDir("leaf-agy-quit-", (dir, fs, p) =>
        Effect.gen(function* () {
          const [sid, first, second] = ["agy-cli", 900_020, 900_021];
          const userHome = p.join(dir, "home");
          const conversations = p.join(
            userHome,
            ".gemini",
            "antigravity-cli",
            "conversations",
          );
          yield* fs.makeDirectory(conversations, { recursive: true });
          yield* fs.writeFileString(p.join(conversations, `${sid}.db`), "");
          const homeSpy = vi.spyOn(fsOps, "homeDir").mockReturnValue(userHome);
          yield* Effect.addFinalizer(() => Effect.sync(() => homeSpy.mockRestore()));
          let running: number | undefined = first;

          yield* Effect.gen(function* () {
            const [claims, sessions] = [yield* Claims, yield* Sessions];
            const canon = yield* claimPage(
              yield* initPage(p.join(dir, "page"), HTML),
              sid,
              "antigravity",
              "Antigravity",
              { kind: "antigravity", pid: first },
            );
            const facts = (open: boolean) =>
              eventually(
                Effect.gen(function* () {
                  const resolved = yield* claims.read(canon);
                  const read = yield* (yield* Presence).liveFacts(canon, resolved);
                  return read.session_open === open ? read : undefined;
                }),
              );
            const activity = Effect.gen(function* () {
              const events = yield* readEvents(canon);
              return (yield* (yield* Presence).readWork(canon, events)).work.activity;
            });
            yield* sessions.promptTurn(sid);
            const task = yield* ownTask(canon, sid, "Restore");
            yield* appendEvent(canon, {
              kind: "task_status",
              author: "agent",
              agent: "Antigravity",
              session: sid,
              turn: turnIdOf(yield* sessions.readLifecycle(sid)),
              item: task.id,
              state: "running",
            });
            yield* sessions.closeTurn(sid);
            assert.strictEqual((yield* activity).state, "running");

            // The terminal closes between turns, and no hook says so.
            running = undefined;
            const closed = yield* facts(false);
            assert.isTrue(closed.session_alive);
            assert.isFalse(closed.input_wakes);
            yield* (yield* Wake).wakeInterrupted(canon, closed);
            const left = yield* activity;
            assert.deepStrictEqual(
              [left.presence, left.state, left.own_tasks[0]?.reason],
              ["away", "waiting", "stopped"],
            );

            // `agy -c` runs no hook until the user writes there.
            running = second;
            yield* runHook({
              hookEventName: "PreInvocation",
              conversationId: sid,
              invocationNum: 0,
            });
            assert.deepStrictEqual((yield* sessions.readLifecycle(sid))?.owner, {
              kind: "antigravity",
              pid: second,
            });
            assert.strictEqual((yield* claims.holder(canon))?.claim.id, sid);
          }).pipe(
            Effect.provide(
              makeLayer({
                env: {
                  XDG_STATE_HOME: p.join(dir, "state"),
                  ANTIGRAVITY_CONVERSATION_ID: sid,
                  PATH: "",
                },
                proc: Layer.mock(ProcessInfo)({
                  pidAlive: (pid) => Effect.sync(() => pid === running),
                  processInfo: () => Effect.undefined,
                  // Linux names a process by the path it was started as.
                  ancestry: () =>
                    Effect.sync(() =>
                      running === undefined ? [] : [{ pid: running, name: "agy" }],
                    ),
                  processArgv: () => Effect.succeed(["agy"]),
                }),
              }),
            ),
          );
        }),
      ),
  );

  it.live(
    "keeps a Desktop conversation's page through a restart of the app, and wakes the conversation once for what waited",
    () =>
      withDir("leaf-agy-reopen-", (dir, _fs, p) =>
        Effect.gen(function* () {
          const [sid, first, second] = ["agy-kept", 900_010, 900_011];
          const app = yield* makeDesktopApp(dir);
          // The app last wrote of the conversation before the turn it quits in.
          const updated = DateTime.formatIso(
            DateTime.subtract(yield* DateTime.now, { minutes: 1 }),
          );
          yield* app.keep(sid, updated);
          yield* app.open(first, 58_901, "RUNNING");

          yield* Effect.gen(function* () {
            const [claims, sessions, harnesses, wake] = [
              yield* Claims,
              yield* Sessions,
              yield* Harnesses,
              yield* Wake,
            ];
            const canon = yield* claimPage(
              yield* initPage(p.join(dir, "page"), HTML),
              sid,
              "antigravity",
              "Antigravity",
              { kind: "antigravity", pid: first },
            );
            const held = (yield* claims.holder(canon))!;
            const harness = harnesses.fromClaim(held.claim, held.session)!;
            /** What the page's server reads once it has seen whether the app is open. */
            const factsOnce = (open: boolean) =>
              eventually(
                Effect.gen(function* () {
                  const resolved = yield* claims.read(canon);
                  const facts = yield* (yield* Presence).liveFacts(canon, resolved);
                  return facts.session_open === open &&
                    facts.live_turn?.state === "idle"
                    ? facts
                    : undefined;
                }),
              );
            yield* sessions.promptTurn(sid);
            const { turn } = (yield* sessions.readLifecycle(sid))!;
            assert.isTrue(yield* harnesses.sessionOpen(harness));

            // The app quits in the middle of a turn. The conversation goes on holding the
            // page, its turn is over, and a comment waits for the app.
            yield* app.quit;
            const closed = yield* factsOnce(false);
            assert.isTrue(closed.session_alive);
            assert.isTrue(closed.input_wakes);
            assert(turn.kind === "open");
            assert.deepStrictEqual(closed.live_turn, {
              state: "idle",
              since: DateTime.formatIso(turn.openedAt),
            });
            const comment = yield* appendComment(canon, "Is this right?");
            assert.isFalse(yield* wake.wakePendingPage(canon));
            assert.deepStrictEqual(yield* app.sent, []);
            const { activity } = (yield* (yield* Presence).readWork(
              canon,
              yield* readEvents(canon),
            )).work;
            assert.deepStrictEqual(
              [activity.presence, activity.state, activity.intervention],
              ["here", "waiting", null],
            );

            // It opens again as another process, at another address, and another program
            // has its old pid.
            yield* app.reusePid(first);
            yield* app.open(second, 58_902, "IDLE");
            const reopened = yield* factsOnce(true);
            assert.isTrue(yield* wake.wakeInterrupted(canon, reopened));
            const sent = yield* eventually(
              app.sent.pipe(Effect.map((all) => (all.length > 0 ? all : undefined))),
            );
            assert.isFalse(yield* wake.wakeInterrupted(canon, yield* factsOnce(true)));
            assert.deepStrictEqual(
              (yield* app.sent).map(({ address, token }) => [address, token]),
              [["127.0.0.1:58902", `tok-${second}`]],
            );
            const argv = sent[0]!["argv"] as ReadonlyArray<string>;
            assert.deepStrictEqual(
              [argv[0], argv[1], argv.at(-2)],
              ["agentapi", "send-message", sid],
            );
            assert.include(argv.at(-1), canon);

            // The turn that opens there gets the comment, in the session that held the page.
            const step = stepMsg(
              yield* runHook({
                hookEventName: "PreInvocation",
                conversationId: sid,
                invocationNum: 0,
              }),
            );
            assert.include(step, comment.id);
            assert.notInclude(step, "doesn't have Antigravity's current address");
            const after = (yield* sessions.readLifecycle(sid))!;
            assert.deepStrictEqual(after.owner, { kind: "antigravity", pid: second });
            assert.strictEqual(after.generation, held.claim.generation);
            assert.notStrictEqual(turnIdOf(after), turn.id);
            assert.strictEqual((yield* claims.holder(canon))?.claim.id, sid);
          }).pipe(
            Effect.provide(
              makeLayer({
                env: {
                  XDG_STATE_HOME: p.join(dir, "state"),
                  ANTIGRAVITY_CONVERSATION_ID: sid,
                  PATH: "",
                },
                proc: app.proc,
                http: app.http(updated),
              }),
            ),
          );
        }),
      ),
  );

  it.live(
    "ends a conversation that was archived, deleted or never the Desktop App's once its process has gone",
    () =>
      withDir("leaf-agy-gone-", (dir, _fs, p) =>
        Effect.gen(function* () {
          const app = yield* makeDesktopApp(dir);
          const updated = "2026-12-28 10:00:00+00:00";
          yield* Effect.gen(function* () {
            const [sessions, harnesses] = [yield* Sessions, yield* Harnesses];
            const lives = (sid: string) =>
              Effect.gen(function* () {
                const owner = { kind: "antigravity", pid: 900_020 } as const;
                const session = yield* sessions.ensure(sid, owner);
                return yield* harnesses.ownerLives(owner, session, sid);
              });
            yield* app.keep("kept", updated);
            yield* app.annotate(
              "kept",
              'title:"Why archived:true hides \\"chats\\""  last_user_view_time:{seconds:1}',
            );
            assert.isTrue(yield* lives("kept"));

            yield* app.keep("archived", updated);
            assert.isTrue(yield* lives("archived"));
            yield* app.annotate("archived", 'title:"Chat"  archived:true');
            assert.isFalse(yield* lives("archived"));

            yield* app.keep("deleted", updated);
            yield* app.remove("deleted");
            assert.isFalse(yield* lives("deleted"));

            // `agy` in a terminal keeps its conversations elsewhere, and opens none itself.
            assert.isFalse(yield* lives("agy-terminal"));
          }).pipe(
            Effect.provide(
              makeLayer({
                env: { XDG_STATE_HOME: p.join(dir, "state") },
                proc: app.proc,
              }),
            ),
          );
        }),
      ),
  );

  it.live(
    "PreInvocation/Stop lifecycle, 48 KiB pointer cap, Stop allow wake, and started task non-waking",
    () =>
      withDir("leaf-agy-hooks-", (dir, fs, p) =>
        Effect.gen(function* () {
          const exe = p.join(dir, "agentapi-bin");
          yield* fs.writeFileString(exe, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
          const [sid, woken, nudges] = [
            "agy-s1",
            [] as Array<string>,
            [] as Array<string>,
          ];
          const idle = {
            state: "idle" as const,
            since: DateTime.formatIso(yield* DateTime.now),
          };
          const pre = (id: string, n: number) =>
            runHook({
              hookEventName: "PreInvocation",
              conversationId: id,
              invocationNum: n,
            });
          const stop = (id: string, reason: string, extra: Obj = {}) =>
            runHook({
              hookEventName: "Stop",
              conversationId: id,
              terminationReason: reason,
              ...extra,
            });

          yield* Effect.gen(function* () {
            const sessions = yield* Sessions;
            const page = yield* setupPage(p.join(dir, "page"), sid);
            yield* sessions.closeTurn(sid);

            // Turn lifecycle: invocation 0 opens turn; 1 silent; 2 delivers mid-turn in same turn.
            const c1 = yield* appendComment(page, "Check section 2.");
            assert.include(stepMsg(yield* pre(sid, 0)), c1.id);
            const t1 = ((yield* sessions.readLifecycle(sid))!.turn as { id?: string })
              .id;
            assert.isString(t1);
            assert.deepStrictEqual(yield* pre(sid, 1), {});
            const c2 = yield* appendComment(page, "Update pricing.");
            assert.include(stepMsg(yield* pre(sid, 2)), c2.id);
            assert.strictEqual(
              ((yield* sessions.readLifecycle(sid))!.turn as { id?: string }).id,
              t1,
            );

            // Stop(NO_TOOL_CALL) continues while owed; Stop(USER_CANCELED) closes turn.
            const cont = yield* stop(sid, "NO_TOOL_CALL");
            assert.strictEqual(cont["decision"], "continue");
            assert.isFalse(isTurnClosed(yield* sessions.readLifecycle(sid)));
            assert.deepStrictEqual(yield* stop(sid, "USER_CANCELED"), {});
            const cancelled = yield* sessions.readLifecycle(sid);
            assert.isTrue(isTurnClosed(cancelled));
            assert.propertyVal(cancelled?.turn, "cut", true);

            // It holds a turn only once.
            const held = (executionNum: number) =>
              stop(sid, "NO_TOOL_CALL", { executionNum, continuationActive: false });
            yield* pre(sid, 0);
            assert.strictEqual((yield* held(0))["decision"], "continue");
            assert.deepStrictEqual(yield* held(1), {});
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle(sid)));

            // Oversized (> 48 KiB) delivery falls back to readable pointer.
            yield* appendComment(page, "x".repeat(52_000));
            const big = stepMsg(yield* pre(sid, 0));
            assert.isBelow(
              enc.encode(big).byteLength,
              ANTIGRAVITY_SPEC.hookContextBytes!,
            );
            assert.include(big, "<leaf-delivery");
            const ptr = yield* (yield* Delivery).readDelivery(pointedDeliveryId(big)!);
            assert.strictEqual(ptr?.batches[0]?.page, page);

            // Stop allow closes idle turn and nudges pending input.
            yield* setupPage(p.join(dir, "clean"), "agy-wake");
            yield* setEp("agy-wake", {
              address: "127.0.0.1:58802",
              token: "tok",
              pid: process.pid,
              exe,
            });
            yield* sessions.promptTurn("agy-wake");
            assert.deepStrictEqual(yield* stop("agy-wake", "NO_TOOL_CALL"), {});
            assert.isTrue(isTurnClosed(yield* sessions.readLifecycle("agy-wake")));
            assert.deepStrictEqual(woken, [sid, "agy-wake"]);

            // Started own task does not hold Stop or wake on idle, and shows at PreInvocation.
            const pTask = yield* setupPage(p.join(dir, "task"), "agy-task");
            yield* pre("agy-task", 0);
            const task = yield* ownTask(pTask, "agy-task", "Background check");
            yield* appendEvent(pTask, {
              kind: "task_status",
              author: "agent",
              agent: "Antigravity",
              session: "agy-task",
              item: task.id,
              state: "running",
              detail: "Subagents",
            });
            const stopOut = yield* stop("agy-task", "NO_TOOL_CALL", {
              fullyIdle: true,
            });
            assert.notInclude(JSON.stringify(stopOut), "marked running");
            yield* (yield* Wake).wakeInterrupted(pTask, {
              live_turn: idle,
              listening: false,
            });
            assert.deepStrictEqual(nudges, []);
            const { work } = yield* (yield* Presence).readWork(
              pTask,
              yield* readEvents(pTask),
            );
            assert.strictEqual(
              work.activity.own_tasks.find((t) => t.id === task.id)?.state,
              "running",
            );
            assert.include(
              JSON.stringify(yield* pre("agy-task", 0)),
              `the page shows 1 item you marked running as “On it” until you answer or end it: ${task.id}`,
            );
          }).pipe(
            Effect.provide(
              makeLayer({
                env: {
                  XDG_STATE_HOME: p.join(dir, "state"),
                  ANTIGRAVITY_CONVERSATION_ID: sid,
                },
                wrapWake: (w) => ({
                  ...w,
                  wakeSession: (s) => Effect.sync(() => void woken.push(s)),
                }),
                wrapH: (h) => ({
                  ...h,
                  liveTurn: () => Effect.succeed(idle),
                  inputWakes: () => Effect.succeed(true),
                  nudge: (_h, l) => Effect.sync(() => (nudges.push(l()), true)),
                }),
              }),
            ),
          );
        }),
      ),
  );

  it.live(
    "asks once per process when endpoint is missing (including same PID), and stays silent when sidecar already published it",
    () =>
      withDir("leaf-agy-restarted-", (dir, fs, p) =>
        Effect.gen(function* () {
          const sid = "agy-restarted";
          const stateHome = p.join(dir, "state");
          const env = {
            XDG_STATE_HOME: stateHome,
            ANTIGRAVITY_CONVERSATION_ID: sid,
          };
          const prompt = runHook({
            hookEventName: "PreInvocation",
            conversationId: sid,
            invocationNum: 0,
          });
          const stop = runHook({
            hookEventName: "Stop",
            conversationId: sid,
            executionNum: 0,
            terminationReason: "NO_TOOL_CALL",
          });
          const page = yield* setupPage(p.join(dir, "page"), sid).pipe(
            Effect.provide(makeLayer({ env })),
          );

          // Same PID as lifecycle.owner.pid (e.g. after SESSION_STATE bump / deleted endpoint):
          // still asks once, then stays silent on subsequent prompts for that PID.
          yield* Effect.gen(function* () {
            assert.include(stepMsg(yield* prompt), `leaf server start ${page}`);
            assert.deepStrictEqual(yield* stop, {});
            assert.deepStrictEqual(yield* prompt, {});
          }).pipe(Effect.provide(makeLayer({ env, proc: fixedProc(process.pid) })));

          // Each restart to a new LS PID without a recorded endpoint asks once per PID.
          for (const pid of [900_001, 900_002]) {
            yield* Effect.gen(function* () {
              assert.include(stepMsg(yield* prompt), `leaf server start ${page}`);
              assert.deepStrictEqual(yield* stop, {});
              assert.deepStrictEqual(yield* prompt, {});
            }).pipe(Effect.provide(makeLayer({ env, proc: fixedProc(pid) })));
          }

          // When Desktop sidecar has already published the per-PID endpoint on startup,
          // restart self-heals silently without asking the agent.
          const sidecarPid = 900_003;
          const agyDir = p.join(stateHome, "leaf", "antigravity");
          yield* fs.makeDirectory(agyDir, { recursive: true });
          yield* fs.writeFileString(
            p.join(agyDir, `${sidecarPid}.json`),
            JSON.stringify({
              pid: sidecarPid,
              sidecar: true,
              address: "127.0.0.1:58803",
              token: "sidecar-tok",
            }) + "\n",
            { mode: 0o600 },
          );
          yield* Effect.gen(function* () {
            assert.deepStrictEqual(yield* prompt, {});
            assert.strictEqual(
              yield* (yield* Harnesses).sidecarUrl(AGY(sid)),
              "sidecar://leaf/leaf/",
            );
          }).pipe(Effect.provide(makeLayer({ env, proc: fixedProc(sidecarPid) })));

          // Sidecar-only record (without address) still reports sidecarUrl, still asks
          // once for the missing endpoint, and preserves sidecar: true once CLI fills address.
          const sidecarOnlyPid = 900_004;
          yield* fs.writeFileString(
            p.join(agyDir, `${sidecarOnlyPid}.json`),
            JSON.stringify({
              pid: sidecarOnlyPid,
              sidecar: true,
            }) + "\n",
            { mode: 0o600 },
          );
          yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            assert.strictEqual(
              yield* harnesses.sidecarUrl(AGY(sid)),
              "sidecar://leaf/leaf/",
            );
            assert.include(stepMsg(yield* prompt), `leaf server start ${page}`);
            assert.isFalse(yield* harnesses.inputWakes(AGY(sid)));
          }).pipe(Effect.provide(makeLayer({ env, proc: fixedProc(sidecarOnlyPid) })));
          yield* Effect.gen(function* () {
            const [harnesses, home] = [yield* Harnesses, yield* StateHome];
            yield* harnesses.fromEnv;
            assert.deepStrictEqual(
              yield* ANTIGRAVITY_ENDPOINT.read(
                home.antigravityEndpointPath(sidecarOnlyPid),
              ),
              {
                pid: sidecarOnlyPid,
                sidecar: true,
                address: "127.0.0.1:58804",
                token: "cli-tok",
              },
            );
            assert.strictEqual(
              yield* harnesses.sidecarUrl(AGY(sid)),
              "sidecar://leaf/leaf/",
            );
          }).pipe(
            Effect.provide(
              makeLayer({
                env: {
                  ...env,
                  ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:58804",
                  ANTIGRAVITY_CSRF_TOKEN: "cli-tok",
                },
                proc: fixedProc(sidecarOnlyPid),
              }),
            ),
          );
        }),
      ),
  );

  it.live(
    "passively refreshes per-PID endpoint in fromEnv (skipping identical writes, preserving sidecar), prunes dead PIDs in retireDead, and logs deduplicated wake_failed no-ops",
    () =>
      withDir("leaf-agy-per-pid-", (dir, fs, p) =>
        Effect.gen(function* () {
          const stateHome = p.join(dir, "state");
          const exe = p.join(dir, "agentapi-bin");
          yield* fs.writeFileString(exe, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
          const epFile = (pid: number) =>
            p.join(stateHome, "leaf", "antigravity", `${pid}.json`);

          // 1. Passive CLI capture via Harnesses.fromEnv writes 0o600 per-PID record.
          const baseEnv = {
            XDG_STATE_HOME: stateHome,
            ANTIGRAVITY_CONVERSATION_ID: "agy-passive",
            ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:58820",
            ANTIGRAVITY_CSRF_TOKEN: "tok-1",
            ANTIGRAVITY_AGENTAPI_EXE: exe,
            ANTIGRAVITY_APP_DATA_DIR: p.join(dir, "appdata"),
          };
          yield* Effect.gen(function* () {
            const harnesses = yield* Harnesses;
            const home = yield* StateHome;
            const h = yield* harnesses.fromEnv;
            assert.strictEqual(h?.name, "antigravity");
            const rec = yield* ANTIGRAVITY_ENDPOINT.read(
              home.antigravityEndpointPath(process.pid),
            );
            assert.deepStrictEqual(rec, {
              pid: process.pid,
              address: "127.0.0.1:58820",
              token: "tok-1",
              exe,
              appData: p.join(dir, "appdata"),
            });
            assert.strictEqual(
              (yield* fs.stat(epFile(process.pid))).mode & 0o7777,
              0o600,
            );

            // Second fromEnv with identical env skips redundant disk write.
            const oldStamp = DateTime.toDate(
              DateTime.makeUnsafe("2020-01-01T00:00:00Z"),
            );
            yield* fs.utimes(epFile(process.pid), oldStamp, oldStamp);
            yield* harnesses.fromEnv;
            const afterStat = yield* fs.stat(epFile(process.pid));
            assert.strictEqual(
              afterStat.mtime._tag === "Some" ? afterStat.mtime.value.getTime() : 0,
              oldStamp.getTime(),
            );
          }).pipe(Effect.provide(makeLayer({ env: baseEnv })));

          // 2. Passive CLI refresh updates changed token while preserving sidecar: true.
          yield* Effect.gen(function* () {
            const home = yield* StateHome;
            yield* ANTIGRAVITY_ENDPOINT.write(
              home.antigravityEndpointPath(process.pid),
              {
                pid: process.pid,
                sidecar: true,
                address: "127.0.0.1:58820",
                token: "sidecar-tok",
                exe,
                appData: p.join(dir, "appdata"),
              },
            );
            yield* (yield* Harnesses).fromEnv;
            assert.deepStrictEqual(
              yield* ANTIGRAVITY_ENDPOINT.read(
                home.antigravityEndpointPath(process.pid),
              ),
              {
                pid: process.pid,
                sidecar: true,
                address: "127.0.0.1:58820",
                token: "tok-2",
                exe,
                appData: p.join(dir, "appdata"),
              },
            );
            assert.strictEqual(
              yield* (yield* Harnesses).sidecarUrl(AGY("agy-passive")),
              "sidecar://leaf/leaf/",
            );
          }).pipe(
            Effect.provide(
              makeLayer({
                env: {
                  XDG_STATE_HOME: stateHome,
                  ANTIGRAVITY_CONVERSATION_ID: "agy-passive",
                  ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:58820",
                  ANTIGRAVITY_CSRF_TOKEN: "tok-2",
                  ANTIGRAVITY_AGENTAPI_EXE: exe,
                  ANTIGRAVITY_APP_DATA_DIR: p.join(dir, "appdata"),
                },
              }),
            ),
          );

          // 3. retireDead removes dead-PID records while keeping live-PID records.
          yield* Effect.gen(function* () {
            const [home, harnesses] = [yield* StateHome, yield* Harnesses];
            yield* ANTIGRAVITY_ENDPOINT.write(home.antigravityEndpointPath(999_991), {
              pid: 999_991,
              address: "127.0.0.1:1",
              token: "stale",
            });
            yield* harnesses.retireDead;
            assert.isFalse(yield* fs.exists(epFile(999_991)));
            assert.isTrue(yield* fs.exists(epFile(process.pid)));
          }).pipe(Effect.provide(makeLayer({ env: { XDG_STATE_HOME: stateHome } })));

          // 4. Silent wake no-ops record deduplicated wake_failed observations for missing_endpoint & missing_agentapi.
          const sid = "agy-silent-noop";
          yield* Effect.gen(function* () {
            const [sessions, wake, home] = [
              yield* Sessions,
              yield* Wake,
              yield* StateHome,
            ];
            const page = yield* setupPage(p.join(dir, "noop-page"), sid);
            yield* ANTIGRAVITY_ENDPOINT.remove(
              home.antigravityEndpointPath(process.pid),
            );
            yield* sessions.promptTurn(sid, "t-noop");
            yield* appendComment(page, "Anyone there?");
            yield* sessions.closeTurn(sid, { turnId: "t-noop" });

            // Missing endpoint: returns false, logs ONE wake_failed(missing_endpoint), deduped on repeat.
            assert.isFalse(yield* wake.wakePendingPage(page));
            assert.isFalse(yield* wake.wakePendingPage(page));
            const missingEpObs = yield* readObservations(page, {
              types: ["wake_failed"],
            });
            assert.strictEqual(missingEpObs.length, 1);
            assert.strictEqual(missingEpObs[0]!["harness"], "antigravity");
            assert.strictEqual(missingEpObs[0]!["error"], "missing_endpoint");

            // Present endpoint but missing agentapi (non-executable exe & empty PATH):
            // logs ONE wake_failed(missing_agentapi), deduped on repeat.
            yield* ANTIGRAVITY_ENDPOINT.write(
              home.antigravityEndpointPath(process.pid),
              {
                pid: process.pid,
                address: "127.0.0.1:58821",
                token: "tok",
                exe: p.join(dir, "nonexistent-agentapi"),
              },
            );
            assert.isFalse(yield* wake.wakePendingPage(page));
            assert.isFalse(yield* wake.wakePendingPage(page));
            const missingApiObs = yield* readObservations(page, {
              types: ["wake_failed"],
            });
            assert.strictEqual(missingApiObs.length, 2);
            assert.strictEqual(missingApiObs[1]!["harness"], "antigravity");
            assert.strictEqual(missingApiObs[1]!["error"], "missing_agentapi");
          }).pipe(
            Effect.provide(makeLayer({ env: { XDG_STATE_HOME: stateHome, PATH: "" } })),
          );
        }),
      ),
  );

  it.effect(
    "empty-CSRF owner(), detached agentapi env/backoff, and wake_failed retry at retryAt",
    () =>
      withDir("leaf-agy-backoff-", (dir, fs, p) =>
        Effect.gen(function* () {
          const stateHome = p.join(dir, "state");
          const [modeFile, callsFile] = [
            p.join(dir, "mode"),
            p.join(dir, "calls.jsonl"),
          ];
          yield* fs.writeFileString(modeFile, "fail");
          const exe = yield* writeScript(
            dir,
            "language_server",
            `import fs from "node:fs";
if (fs.readFileSync(${JSON.stringify(modeFile)}, "utf8") === "fail") {
  process.stderr.write("invalid CSRF token\\n"); process.exit(1);
}
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({
  argv: process.argv.slice(2),
  addr: process.env.ANTIGRAVITY_LS_ADDRESS,
  tok: process.env.ANTIGRAVITY_CSRF_TOKEN,
}) + "\\n");`,
          );

          // fromEnv records empty CSRF and owner() succeeds when LS is reachable
          // (sandbox refusal covered in sandbox.test.ts).
          const srv = Bun.listen({
            hostname: "127.0.0.1",
            port: 0,
            socket: { data() {} },
          });
          const addr = `127.0.0.1:${srv.port}`;
          yield* Effect.gen(function* () {
            const [harnesses, home] = [yield* Harnesses, yield* StateHome];
            const detected = (yield* harnesses.fromEnv)!;
            assert.deepStrictEqual(yield* harnesses.owner(detected), {
              kind: "antigravity",
              pid: process.pid,
            });
            assert.deepStrictEqual(
              yield* ANTIGRAVITY_ENDPOINT.read(
                home.antigravityEndpointPath(process.pid),
              ),
              { address: addr, token: "", pid: process.pid, exe },
            );
            assert.isNull(yield* (yield* Sessions).readState("agy-empty"));
          }).pipe(
            Effect.provide(
              makeLayer({
                env: {
                  XDG_STATE_HOME: stateHome,
                  ANTIGRAVITY_CONVERSATION_ID: "agy-empty",
                  ANTIGRAVITY_AGENT: "1",
                  ANTIGRAVITY_LS_ADDRESS: addr,
                  ANTIGRAVITY_CSRF_TOKEN: "",
                  ANTIGRAVITY_AGENTAPI_EXE: exe,
                },
              }),
            ),
          );
          srv.stop(true);

          // Detached agentapi failure logs wake_failed + backoff, then retries at retryAt with env.
          const sid = "agy-backoff-1";
          yield* Effect.gen(function* () {
            const [sessions, wake] = [yield* Sessions, yield* Wake];
            yield* TestClock.setTime(1_000_000);
            const page = yield* setupPage(p.join(dir, "page"), sid);
            const pageKey = pageKeyOfCanonical(page);
            yield* setEp(sid, {
              address: "127.0.0.1:58802",
              token: "revoked-tok",
              pid: process.pid,
              exe,
            });
            yield* sessions.promptTurn(sid, "t1");
            const task = yield* ownTask(page, sid, "Run follow-up");
            yield* sessions.closeTurn(sid, { turnId: "t1" });

            assert.isTrue(yield* wake.wakePendingPage(page));
            const backoff = sessions
              .readState(sid)
              .pipe(Effect.map((state) => state?.nudgeBackoff?.[pageKey]));
            const bo = yield* eventually(
              backoff.pipe(Effect.map((b) => (b?.state === "backoff" ? b : undefined))),
            ).pipe(TestClock.withLive);
            assert.strictEqual(bo.attempts, 1);
            assert.strictEqual(bo.retryAt, 1000 + retryDelaySeconds(1));
            const [failed] = (yield* readObservations(page)).filter(
              (r) => r["type"] === "wake_failed",
            );
            assert.strictEqual(failed!["harness"], "antigravity");
            assert.strictEqual(failed!["returncode"], 1);
            assert.include(String(failed!["detail"]), "invalid CSRF token");

            yield* fs.writeFileString(modeFile, "ok");
            yield* TestClock.setTime((bo.retryAt! - 0.5) * 1000);
            assert.isFalse(yield* wake.wakePendingPage(page));
            assert.isFalse(yield* fs.exists(callsFile));

            yield* TestClock.setTime(bo.retryAt! * 1000);
            assert.isTrue(yield* wake.wakePendingPage(page));
            const cap = JSON.parse(
              yield* eventually(
                fs.readFileString(callsFile).pipe(
                  Effect.map((text) => (text.endsWith("\n") ? text : undefined)),
                  Effect.orElseSucceed(() => undefined),
                ),
              ).pipe(TestClock.withLive),
            ) as {
              argv: Array<string>;
              addr: string;
              tok: string;
            };
            assert.deepStrictEqual(cap.argv.slice(0, 5), [
              "agentapi",
              "send-message",
              "--title",
              "Leaf: reminder",
              sid,
            ]);
            assert.isTrue(
              cap.argv[5]!.startsWith(
                `leaf wake: ${page}: Leaf sees no work of yours going on for 1 waiting task: ${task.id} `,
              ),
            );
            assert.strictEqual(cap.addr, "127.0.0.1:58802");
            assert.strictEqual(cap.tok, "revoked-tok");
            const after = yield* backoff;
            assert.strictEqual(after?.state, "nudged");
            assert.isNull(after?.retryAt);
          }).pipe(Effect.provide(makeLayer({ env: { XDG_STATE_HOME: stateHome } })));
        }),
      ),
  );

  it.effect(
    "busy dated from turn_opened, sibling cache, and summaries DB edge cases",
    () =>
      withDir("leaf-agy-state-", (dir, fs, p) =>
        Effect.gen(function* () {
          const appData = p.join(dir, "agy data #1");
          yield* fs.makeDirectory(appData, { recursive: true });
          const dbPath = p.join(appData, "conversation_summaries.db");
          const fetched: Array<string> = [];
          let [runState, updateTime, summaryOnly] = [
            "RUN_STATE_RUNNING",
            "2026-11-29T10:00:12Z",
            false,
          ];
          let deskState = {
            runState: "RUN_STATE_IDLE",
            updateTime: "2026-12-03T23:24:40.430884Z",
          };
          let childUpdated = "2026-12-03T23:24:43Z";
          const http = mockHttp((body) => {
            const id = String(body["conversationId"] ?? "");
            fetched.push(id);
            if (id === "agy-db-cli") return { status: 404, body: "" };
            if (id === "agy-db-desk") {
              return { status: 200, body: JSON.stringify({ state: deskState }) };
            }
            if (id === "child-1") {
              return {
                status: 200,
                body: JSON.stringify({
                  state: { runState: "RUN_STATE_RUNNING", updateTime: childUpdated },
                }),
              };
            }
            if (id === "agy-other") {
              return {
                status: 200,
                body: JSON.stringify({
                  annotations: { title: "Sibling" },
                  state: {
                    runState: "RUN_STATE_IDLE",
                    updateTime: "2026-11-28T10:02:00Z",
                  },
                }),
              };
            }
            return {
              status: 200,
              body: JSON.stringify({
                annotations: summaryOnly ? {} : { title: "Build plugin" },
                state: {
                  ...(summaryOnly ? { summary: "Fallback" } : {}),
                  runState,
                  updateTime,
                },
              }),
            };
          });

          yield* Effect.gen(function* () {
            const [sessions, harnesses] = [yield* Sessions, yield* Harnesses];
            yield* sessions.ensure("agy-live", {
              kind: "antigravity",
              pid: process.pid,
            });
            yield* sessions.ensure("agy-db-desk", {
              kind: "antigravity",
              pid: process.pid,
            });
            for (const [sid, extra] of [
              ["agy-live", undefined],
              ["agy-other", undefined],
              ["agy-db-desk", { appData }],
              ["agy-db-cli", { appData }],
            ] as const) {
              yield* setEp(sid, {
                address: "127.0.0.1:58810",
                token: "tok",
                pid: process.pid,
                ...extra,
              });
            }

            const t1Open = "2026-11-29T10:00:00.000Z";
            yield* TestClock.setTime(
              DateTime.toEpochMillis(DateTime.makeUnsafe(t1Open)),
            );
            yield* sessions.promptTurn("agy-live", "t1");
            yield* TestClock.adjust("10 seconds");
            yield* sessions.closeTurn("agy-live", { turnId: "t1" });
            const nameOf = (id: string) =>
              harnesses.sessionName(
                { harness: "antigravity", id, generation: "g" },
                null,
              );

            const busy1 = yield* harnesses.liveTurn(AGY("agy-live"));
            assert.deepStrictEqual(busy1, { state: "busy", since: t1Open });
            assert.strictEqual(yield* nameOf("agy-other"), "Sibling");
            assert.strictEqual(yield* nameOf("agy-live"), "Build plugin");
            assert.deepStrictEqual(fetched, ["agy-live", "agy-other"]);

            updateTime = "2026-11-29T10:01:30Z";
            yield* TestClock.adjust("2 seconds");
            assert.deepStrictEqual(yield* harnesses.liveTurn(AGY("agy-live")), busy1);
            yield* TestClock.adjust("2 seconds");
            const t2Open = DateTime.formatIso(yield* DateTime.now);
            yield* sessions.promptTurn("agy-live", "t2");
            assert.deepStrictEqual(yield* harnesses.liveTurn(AGY("agy-live")), {
              state: "busy",
              since: t2Open,
            });
            [runState, updateTime, summaryOnly] = [
              "RUN_STATE_IDLE",
              "2026-11-29T10:12:00Z",
              true,
            ];
            yield* TestClock.adjust("2 seconds");
            // Antigravity runs no Stop hook for the user's Esc, so the turn is still open.
            assert.deepStrictEqual(yield* harnesses.liveTurn(AGY("agy-live")), {
              state: "idle",
              since: updateTime,
              cut: true,
            });
            assert.strictEqual(yield* nameOf("agy-live"), "Fallback");

            // Desktop DB: active child dated turn_opened; bare cmd & CANCELLING idle.
            const [sid, sidCli] = ["agy-db-desk", "agy-db-cli"];
            yield* TestClock.setTime(
              DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-03T23:24:00Z")),
            );
            const opened = (yield* sessions.promptTurn(sid, "t1"))!;
            const deskOpen =
              opened.turn.kind === "open"
                ? DateTime.formatIso(opened.turn.openedAt)
                : "";
            yield* sessions.closeTurn(sid, { turnId: "t1" });

            const row = (
              id: string,
              title: string,
              st: string,
              par: string,
              nfi: number,
              ts: string,
              summary?: Uint8Array,
            ) => putRow(dbPath, [id, title, st, par, nfi, ts], summary);
            row(
              sid,
              "Desktop",
              "CASCADE_RUN_STATUS_IDLE",
              "",
              1,
              "2026-12-03 23:24:40.430884+00:00",
            );
            row(
              "child-1",
              "",
              "CASCADE_RUN_STATUS_RUNNING",
              sid,
              1,
              "2026-12-03 23:24:42+00:00",
            );
            assert.deepStrictEqual(yield* harnesses.liveTurn(AGY(sid)), {
              state: "busy",
              since: deskOpen,
            });
            const past = harnesses.worksPast(AGY(sid), yield* DateTime.now);
            assert.isTrue(yield* past);
            // A conversation it started asks the user to approve a command.
            yield* TestClock.adjust("2 seconds");
            row(
              "child-1",
              "",
              "CASCADE_RUN_STATUS_RUNNING",
              sid,
              1,
              "2026-12-03 23:24:43+00:00",
              WAITING,
            );
            assert.deepStrictEqual(yield* harnesses.liveTurn(AGY(sid)), {
              state: "awaiting_user",
              since: "2026-12-03T23:24:43+00:00",
            });
            // Once the conversation goes on, its summary is behind.
            childUpdated = "2026-12-03T23:24:43.5Z";
            yield* TestClock.adjust("2 seconds");
            assert.deepStrictEqual(yield* harnesses.liveTurn(AGY(sid)), {
              state: "busy",
              since: deskOpen,
            });
            // Nothing in the undocumented message counts as a wait but a whole one.
            childUpdated = "2026-12-03T23:24:43Z";
            for (const other of [
              "4000", // the field reused, holding zero
              "4200", // an empty message
              "42", // a cut tag
              "42040a022009", // an entry cut short after its step
              "42060a0220091006ff", // a cut field after the step
              "42160a0220091006", // longer than what there is of it
              "42060a0220081006", // a step that runs
            ]) {
              row(
                "child-1",
                "",
                "CASCADE_RUN_STATUS_RUNNING",
                sid,
                1,
                "2026-12-03 23:24:43+00:00",
                Uint8Array.fromHex(other),
              );
              yield* TestClock.adjust("2 seconds");
              assert.strictEqual(
                (yield* harnesses.liveTurn(AGY(sid)))?.state,
                "busy",
                other,
              );
            }
            yield* TestClock.adjust("2 seconds");
            row(
              "child-1",
              "",
              "CASCADE_RUN_STATUS_IDLE",
              sid,
              0,
              "2026-12-03 23:24:44+00:00",
            );
            assert.deepStrictEqual(yield* harnesses.liveTurn(AGY(sid)), {
              state: "idle",
              since: "2026-12-03T23:24:40.430884Z",
            });
            yield* TestClock.adjust("2 seconds");
            deskState = {
              runState: "RUN_STATE_CANCELLING",
              updateTime: "2026-12-03T23:24:45Z",
            };
            assert.deepStrictEqual(yield* harnesses.liveTurn(AGY(sid)), {
              state: "idle",
              since: "2026-12-03T23:24:45Z",
            });

            // CLI DB: Go zero time -> liveTurn null + title kept; CANCELING & space ts -> RFC 3339.
            row(
              sidCli,
              "CLI chat",
              "CASCADE_RUN_STATUS_RUNNING",
              "",
              1,
              "0001-01-01 00:00:00+00:00",
            );
            yield* TestClock.adjust("2 seconds");
            assert.isNull(yield* harnesses.liveTurn(AGY(sidCli)));
            assert.strictEqual(yield* nameOf(sidCli), "CLI chat");
            for (const [st, nfi, ts, want] of [
              [
                "CASCADE_RUN_STATUS_CANCELING",
                1,
                "2026-12-03 23:25:38+00:00",
                "2026-12-03T23:25:38+00:00",
              ],
              [
                "CASCADE_RUN_STATUS_IDLE",
                0,
                "2026-12-03 23:25:40.811812+00:00",
                "2026-12-03T23:25:40.811812+00:00",
              ],
            ] as const) {
              row(sidCli, "CLI chat", st, "", nfi, ts);
              yield* TestClock.adjust("2 seconds");
              assert.deepStrictEqual(yield* harnesses.liveTurn(AGY(sidCli)), {
                state: "idle",
                since: want,
              });
            }
          }).pipe(
            Effect.provide(
              makeLayer({ env: { XDG_STATE_HOME: p.join(dir, "state") }, http }),
            ),
          );
        }),
      ),
  );

  it.live(
    "agy inference isolated agent, stdin, version gate, 429, and stderr head clip",
    () =>
      withDir("leaf-agy-infer-", (dir, fs, p) =>
        Effect.gen(function* () {
          const binDir = p.join(dir, "bin");
          yield* fs.makeDirectory(binDir);
          const [capFile, cfgFile] = [p.join(dir, "cap.json"), p.join(dir, "cfg.json")];
          yield* writeScript(
            binDir,
            "agy",
            `import fs from "node:fs"; import path from "node:path";
const c = JSON.parse(fs.readFileSync(${JSON.stringify(cfgFile)}, "utf8")), a = process.argv.slice(2);
if (a.includes("--version")) { process.stdout.write(c.v + "\\n"); process.exit(c.ve ?? 0); }
const f = path.join(process.cwd(), ".agents/agents/leaf-inference/agent.md");
fs.writeFileSync(${JSON.stringify(capFile)}, JSON.stringify({
  a, i: fs.readFileSync(0, "utf8"), m: fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "", c: "ANTIGRAVITY_CONVERSATION_ID" in process.env,
}));
if (c.e) process.stderr.write(c.e); if (c.o) process.stdout.write(c.o); process.exit(c.x ?? 0);`,
          );
          const schema = {
            type: "object",
            properties: { title: { type: "string" } },
            required: ["title"],
            additionalProperties: false,
          } as const;
          const setCfg = (c: Obj) => fs.writeFileString(cfgFile, JSON.stringify(c));

          yield* Effect.gen(function* () {
            const inf = yield* Inference;
            const run = (input: string, instructions = "") =>
              inf.infer(AGY("agy-1"), { input, pageDir: dir, schema, instructions });
            yield* setCfg({
              v: "1.5.25",
              o: JSON.stringify({
                status: "SUCCESS",
                response: '{"title": "Short title"}\n',
                usage: { input_tokens: 110, output_tokens: 9 },
              }),
            });
            const res = yield* run("Comment text", "Return a concise title.");
            assert.deepStrictEqual(res.value, { title: "Short title" });
            assert.strictEqual(res.model, ANTIGRAVITY_MODEL);
            assert.deepStrictEqual(res.usage, { inputTokens: 110, outputTokens: 9 });

            const cap = JSON.parse(yield* fs.readFileString(capFile)) as {
              a: Array<string>;
              i: string;
              m: string;
              c: boolean;
            };
            assert.strictEqual(cap.a[cap.a.indexOf("--agent") + 1], "leaf-inference");
            const [, head, sys] = cap.m.split("---\n", 3);
            assert.include(head!, "tools: []\nexcludeDefaultComponents: true\n");
            assert.strictEqual(sys, answering("Return a concise title.", schema));
            assert.strictEqual(cap.i, "Comment text");
            assert.isFalse(cap.a.some((x) => x.includes("Comment text")));
            assert.isFalse(cap.c);

            for (const [v, ve] of [
              ["1.3.3", 0],
              ["1.3.4-beta.1", 0],
              ["1.3", 0],
              ["bad", 0],
              ["1.5.25", 1],
            ] as const) {
              yield* setCfg({ v, ve, e: "asked anyway", x: 1 });
              assert.match(
                (yield* run("C").pipe(Effect.flip)).message,
                /needs agy 1\.3\.4 or later/,
              );
            }
            yield* setCfg({ v: "1.6.0-beta.2", e: "asked", x: 1 });
            assert.include(
              (yield* run("C").pipe(Effect.flip)).message,
              "without an answer: asked",
            );
            yield* setCfg({ v: "1.5.25", e: "429 RESOURCE_EXHAUSTED", x: 1 });
            assert.isTrue(
              (yield* run("C").pipe(Effect.flip)) instanceof RateLimitedError,
            );
            const longErr =
              "invalid model selection: foo\n" +
              Array.from({ length: 40 }, (_, i) => `  Model ${i}`).join("\n");
            yield* setCfg({ v: "1.5.25", e: longErr, x: 1 });
            assert.include(
              (yield* run("C").pipe(Effect.flip)).message,
              "invalid model selection: foo",
            );
          }).pipe(
            Effect.provide(
              makeLayer({
                env: {
                  XDG_STATE_HOME: p.join(dir, "state"),
                  PATH: binDir,
                  ANTIGRAVITY_CONVERSATION_ID: "parent",
                },
              }),
            ),
          );
        }),
      ),
  );

  it.effect("stalled agy process times out as InferenceError", () =>
    withDir("leaf-agy-stall-", (dir, fs, p) =>
      Effect.gen(function* () {
        const asked = p.join(dir, "asked");
        yield* fs.writeFileString(
          p.join(dir, "agy"),
          `#!/bin/sh\n[ "$1" = --version ] && { echo 1.5.25; exit; }\n: > "${asked}"\nexec /bin/sleep 60\n`,
          { mode: 0o755 },
        );
        const fiber = yield* Inference.use((i) =>
          i.infer(AGY("agy-1"), {
            input: "C",
            pageDir: dir,
            schema: { type: "object" },
            instructions: "",
          }),
        ).pipe(
          Effect.flip,
          Effect.provide(
            makeLayer({ env: { XDG_STATE_HOME: p.join(dir, "state"), PATH: dir } }),
          ),
          Effect.forkChild,
        );
        while (!(yield* fs.exists(asked))) {
          yield* TestClock.withLive(Effect.sleep("20 millis"));
        }
        yield* TestClock.adjust("61 seconds");
        assert.include(
          (yield* Fiber.join(fiber)).message,
          "no structured answer within",
        );
      }),
    ),
  );

  it.live(
    "framed loopback cookies, provenanceLabel, and Desktop App sidecar_url gating",
    () =>
      withDir("leaf-agy-misc-", (dir, fs, p) =>
        Effect.gen(function* () {
          const plain = [["lax", false, false]];
          const framed = [["none", true, true]];
          const local = [...plain, ...framed];
          for (const [host, dest, site, want] of [
            ["127.0.0.1:41234", "iframe", "same-site", local],
            ["localhost:41234", "frame", "cross-site", framed],
            ["LOCALHOST:41234", "iframe", "same-site", local],
            ["[::1]:41234", "iframe", "same-site", local],
            ["[::1]", "iframe", "same-site", local],
            ["[::ffff:127.0.0.1]:80", "iframe", "same-site", local],
            ["127.0.0.1:41234", "document", "none", plain],
            ["example.tail.ts.net:41234", "iframe", "same-site", plain],
            ["evil@localhost", "iframe", "same-site", plain],
            ["localhost/foo", "iframe", "same-site", plain],
            ["localhost:99999", "iframe", "same-site", plain],
            ["", "iframe", "same-site", plain],
            ["preview.example", "iframe", "cross-site", framed],
            ["preview.example", "document", "cross-site", plain],
          ] as const) {
            const cookies = keyCookies(
              "secret",
              Headers.fromInput({
                host,
                "sec-fetch-dest": dest,
                "sec-fetch-site": site,
              }),
              "http",
            );
            assert.deepStrictEqual<unknown>(
              cookies.map(([, , options]) => [
                options?.sameSite,
                options?.secure,
                options?.partitioned ?? false,
              ]),
              want,
            );
          }

          const plugin = p.join(dir, ".gemini", "config", "plugins", "leaf");
          yield* fs.makeDirectory(p.join(plugin, "server", "source"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            p.join(plugin, "server", "source", "layer.ts"),
            "//\n",
          );
          yield* fs.writeFileString(
            p.join(plugin, "server", "source", "archived.txt"),
            "$Format:%H %cI$\n",
          );
          const prov = yield* installProvenance({ includePath: true, root: plugin });
          assert.isUndefined(prov.commit);
          assert.strictEqual(provenanceLabel(prov), `installed ${prov.installed}`);
          // An update in place keeps the path, so only `installed` tells the copies apart.
          assert.isTrue(yield* isRunningLeaf(prov, plugin));
          const older = { ...prov, installed: "2026-11-28T10:00:00-08:00" };
          assert.isFalse(yield* isRunningLeaf(older, plugin));

          const [stateHome, pageDir] = [p.join(dir, "state"), p.join(dir, "page")];
          yield* cmdInit(pageDir, { selected: [] }).pipe(
            Effect.provide(makeLayer({ env: { XDG_STATE_HOME: stateHome } })),
          );
          yield* fs.writeFileString(p.join(pageDir, "index.html"), HTML);
          const canonPage = yield* canonicalPath(pageDir);
          const StartOut = Schema.Struct({
            url: Schema.String,
            sidecar_url: Schema.optionalKey(Schema.String),
          });
          const runStart = (pid: number, harness: Harness | null, sidecar = true) => {
            const out: Array<string> = [];
            const layer = makeLayer({
              // VS Code opens a container's links itself, so no finding concerns one.
              env: { XDG_STATE_HOME: stateHome, TERM_PROGRAM: "vscode" },
              proc: fixedProc(pid),
            });
            const cmd = resultCommand("start-probe", {}, StartOut, () =>
              Effect.gen(function* () {
                const svc = yield* PageServices;
                yield* ANTIGRAVITY_ENDPOINT.write(
                  (yield* StateHome).antigravityEndpointPath(process.pid),
                  {
                    pid: process.pid,
                    address: "127.0.0.1:58802",
                    token: "",
                    ...(sidecar ? { sidecar: true } : {}),
                  },
                );
                const res = yield* startPage(canonPage, {
                  harness,
                  serve: (d, o) =>
                    svc
                      .writeService(d, {
                        host: o.host,
                        bind: o.bind,
                        port: 4321,
                        enabled: true,
                        lifetime: o.lifetime,
                        runtime: {},
                        serverId: "srv",
                      })
                      .pipe(Effect.as("http://127.0.0.1:4321/?t=k")),
                });
                return {
                  url: res.url,
                  ...(res.sidecar_url !== undefined
                    ? { sidecar_url: res.sidecar_url }
                    : {}),
                };
              }).pipe(Effect.provide(layer)),
            );
            return runLeafCommand(cmd, [], {
              stderrApart: true,
              writeStdout: (l) => Effect.sync(() => void out.push(l)),
              writeStderr: () => Effect.void,
            }).pipe(
              Effect.map((r) => {
                assert.strictEqual(r.exitCode, 0);
                return JSON.parse(out[0]!) as {
                  sidecar_url?: string;
                  findings?: Array<{ code: string }>;
                };
              }),
            );
          };

          const desktop = yield* runStart(process.pid, AGY("agy-desktop"), true);
          assert.strictEqual(desktop.sidecar_url, "sidecar://leaf/leaf/");
          assert.deepStrictEqual(
            (desktop.findings ?? []).map((f) => f.code),
            ["sidecar-handoff"],
          );
          for (const [pid, h, sidecar] of [
            [process.pid, AGY("agy-cli"), false],
            [process.pid + 1, AGY("agy-desktop"), true],
            [
              process.pid,
              { name: "claude-code" as const, session: "cc", agent: "Claude" },
              true,
            ],
            [process.pid, null, true],
          ] as const) {
            const out = yield* runStart(pid, h, sidecar);
            assert.isUndefined(out.sidecar_url);
            assert.deepStrictEqual(out.findings ?? [], []);
          }
        }),
      ),
  );
});
