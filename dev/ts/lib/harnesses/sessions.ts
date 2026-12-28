/**
 * Isolated child sessions for the evals, on any harness.
 *
 * `runAgent` runs one turn to its end and returns its trace. `openChild` opens a session
 * that stays reachable between its user's turns, so that Leaf can deliver to it, and
 * `liveSession` is the driver's end of one: it records the child's trace with the
 * driver's own acts between, finds the page the child serves, and tells when the child
 * has gone quiet.
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import { Cause, Duration, Effect, Option, Queue, Schema, Stream } from "effect";
import { localNowIso } from "../../../../server/platform/refusals.ts";
import { EVENTS_FILE } from "../../../../server/storage/files.ts";
import { runArmLeaf } from "../arms.ts";
import { decodeJson } from "../cli.ts";
import { userError } from "../errors.ts";
import { antigravityChild, antigravityTurn } from "./antigravity.ts";
import {
  type ChildOptions,
  clockS,
  type LiveChild,
  liveRecords,
  nativeRecords,
  spawnJsonLinesChild,
} from "./child.ts";
import { codexChild } from "./codex.ts";
import type { EvalHarness } from "./models.ts";
import { piChild } from "./pi.ts";
import {
  authoringSandboxInstructions,
  childHome,
  claudeEnvironment,
  claudeHome,
  linuxSandbox,
  privateTemporary,
  seatbelt,
} from "./sandbox.ts";
import { readTrace, type TraceRecord } from "./traces.ts";

export type AgentHarness = EvalHarness | "pi";

// How long a turn takes is evidence to read, not a mark against it, so allow it hours.
export const TURN_LIMIT: Duration.Duration = Duration.hours(6);

// ============================================================================
// Claude Code
// ============================================================================

/**
 * The command that runs one isolated `claude -p` child, whose `args` follow `-p`, so a
 * prompt goes first. On macOS it runs under `authoringSandbox` and its home's CLAUDE.md
 * tells it so, unless `sandbox` is false, as for a child that drives the eval's own
 * browser.
 */
export const claudeChild = Effect.fn("sessions.claudeChild")(function* (
  {
    cwd,
    model,
    payload,
    resume,
    schema,
    tools,
    dirs = [],
    env = {},
  }: Pick<
    ChildOptions,
    "cwd" | "model" | "payload" | "resume" | "schema" | "tools" | "dirs" | "env"
  >,
  args: ReadonlyArray<string>,
  { sandbox = true }: { readonly sandbox?: boolean } = {},
) {
  const home = yield* claudeHome(childHome(cwd));
  const prefix = sandbox ? yield* seatbelt([cwd, home, ...dirs]) : null;
  const instructions = path.join(home, ".claude", "CLAUDE.md");
  if (prefix === null) fsSync.rmSync(instructions, { force: true });
  else fsSync.writeFileSync(instructions, authoringSandboxInstructions(cwd));
  const option = (name: string, value: string | undefined) =>
    value === undefined ? [] : [name, value];
  const [command, ...rest] = [
    ...(prefix ?? []),
    ...["claude", "-p", ...args, "--model", model],
    ...option("--plugin-dir", payload),
    ...option("--resume", resume),
    ...option("--tools", tools),
    ...option("--json-schema", schema && JSON.stringify(schema)),
    ...["--strict-mcp-config", "--permission-mode", "bypassPermissions"],
    ...["--output-format", "stream-json", "--verbose"],
    ...dirs.flatMap((directory) => ["--add-dir", directory]),
  ];
  return {
    command: command!,
    args: rest,
    cwd,
    env: claudeEnvironment(home, { ...privateTemporary(cwd), ...env }),
  };
});

/** Run one `claude -p` turn, on Linux under Bubblewrap where it is installed. */
const claudeTurn = Effect.fnUntraced(function* (options: ChildOptions) {
  const { cwd, dirs = [], prompt } = options;
  const child = yield* claudeChild(options, [prompt]);
  const [command, ...args] = [
    ...(yield* linuxSandbox([cwd, childHome(cwd), ...dirs])),
    ...[child.command, ...child.args],
  ];
  const turn = yield* claudeRecords(options, { ...child, command: command!, args });
  yield* turn.child.closeStdin;
  return turn;
});

/** Start a `claude` command, and read its records until it exits. */
const claudeRecords = Effect.fnUntraced(function* (
  options: ChildOptions,
  { command, args, cwd, env }: Effect.Success<ReturnType<typeof claudeChild>>,
) {
  const { stderr } = options;
  fsSync.writeFileSync(stderr, "");
  const rawPath = nativeRecords(stderr, "cc");
  fsSync.writeFileSync(rawPath, "");
  const live = yield* liveRecords("claude-code", options);
  const child = yield* spawnJsonLinesChild(command, args, {
    cwd,
    env,
    stderrPath: stderr,
    rawPath,
  });
  let closing = false;
  yield* live.run(
    child.records.pipe(
      Stream.runForEach((record) =>
        Effect.sync(() => live.emit(record as unknown as TraceRecord)),
      ),
      Effect.andThen(child.exitStatus),
      Effect.flatMap((code) =>
        code === 0 || closing
          ? Effect.void
          : Effect.flatMap(child.stderr, (said) =>
              Effect.fail(userError(`claude exited ${code}\n${said.slice(-4000)}`)),
            ),
      ),
    ),
  );
  return {
    child,
    records: live.records,
    // SIGTERM lets Claude Code retire its watcher and run its SessionEnd hooks.
    close: Effect.suspend(() => {
      closing = true;
      return child.terminate;
    }),
  };
});

const claudeSession = Effect.fnUntraced(function* (options: ChildOptions) {
  const command = yield* claudeChild(options, [
    "--input-format",
    "stream-json",
    "--include-hook-events",
  ]);
  const { child, records, close } = yield* claudeRecords(options, command);
  const send = (content: string) =>
    child.send({ type: "user", message: { role: "user", content } });
  yield* send(options.prompt);
  return {
    records,
    send,
    close,
    nativeSessions: path.join(childHome(options.cwd), ".claude", "projects"),
  } satisfies LiveChild;
});

// ============================================================================
// Any harness
// ============================================================================

/** Open a harness's live session, which ends when the scope closes. */
export const openChild = (harness: AgentHarness, options: ChildOptions) => {
  switch (harness) {
    case "claude-code":
      return claudeSession(options);
    case "codex":
      return codexChild(options);
    case "antigravity":
      return antigravityChild(options);
    case "pi":
      return piChild(options);
  }
};

/** `file` with its extension replaced by `suffix`. */
const besides = (file: string, suffix: string): string =>
  path.format({ ...path.parse(file), base: "", ext: suffix });

/**
 * Run one isolated turn and return its trace, which is also kept in the file `out`. A
 * turn cut off at `limit` keeps the trace it reached, and is marked by a `.timed-out`
 * file beside `out`.
 */
export const runAgent = Effect.fn("sessions.runAgent")(function* (
  harness: AgentHarness,
  {
    out,
    limit = TURN_LIMIT,
    ...turn
  }: Omit<ChildOptions, "timedOut" | "limit"> & {
    readonly out: string;
    readonly limit?: Duration.Input;
  },
) {
  const options = { ...turn, limit, timedOut: besides(out, ".timed-out") };
  fsSync.writeFileSync(out, "");
  const keep = (record: TraceRecord): void =>
    fsSync.appendFileSync(out, `${JSON.stringify(record)}\n`);
  if (harness === "antigravity") {
    const { exitCode, stderr } = yield* antigravityTurn(options, keep);
    if (exitCode === null) fsSync.writeFileSync(options.timedOut, "");
    else if (exitCode !== 0) {
      return yield* userError(`agy exited ${exitCode}\n${stderr.slice(-4000)}`);
    }
  } else {
    // Claude Code exits after its turn, and reports a failure by its exit code. The
    // others stay open for another turn.
    const { records } = yield* harness === "claude-code"
      ? claudeTurn(options)
      : openChild(harness, options);
    yield* Stream.fromQueue(records).pipe(
      Stream.takeUntil(({ type }) => harness !== "claude-code" && type === "result"),
      Stream.runForEach((record) => Effect.sync(() => keep(record))),
    );
  }
  return readTrace(out);
}, Effect.scoped);

// ============================================================================
// The driver's end of a live session
// ============================================================================

const PageReading = Schema.Struct({
  server: Schema.NullOr(Schema.Struct({ url: Schema.String })),
  active: Schema.Unknown,
  event_seq: Schema.Unknown,
  status: Schema.optional(Schema.Unknown),
  listening: Schema.Unknown,
});

/** The page a session is to serve, and the arm and state home it serves it from. */
export interface WatchedPage {
  readonly arm: string;
  readonly state: string;
  readonly page: string;
}

// How long a closed child's last records may take. A Codex child's wait out its turn.
const CLOSING = Duration.seconds(30);

/**
 * Drive the session `open` opens, keeping its trace in the file `stream`.
 *
 * Every record is written before the driver acts on it, with the driver's own (`note`)
 * between. Where `watch` names a page, the trace has an `eval_served` record from when
 * the page was first seen to be served, with its address, revision and last event as
 * one reading found them, and an `eval_status` at the end of each turn. When the scope
 * closes, the child ends, and the harness's own record of the session is kept beside
 * `stream`, before the child's home goes.
 */
export const liveSession = Effect.fn("sessions.liveSession")(function* <E, R>(
  open: Effect.Effect<LiveChild, E, R>,
  stream: string,
  watch?: WatchedPage,
) {
  fsSync.writeFileSync(stream, "");
  let native: string | null = null;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      if (native !== null && fsSync.existsSync(native)) {
        fsSync.cpSync(native, besides(stream, ".sessions"), { recursive: true });
      }
    }),
  );
  const child = yield* open;
  native = child.nativeSessions;
  yield* Effect.addFinalizer(() =>
    child.close.pipe(
      Effect.andThen(Stream.runDrain(Stream.fromQueue(child.records))),
      Effect.timeoutOption(CLOSING),
      Effect.ignore,
    ),
  );

  let url: string | null = null;
  let answered = 0;
  let running = false;
  let heard = yield* clockS;

  const write = (record: TraceRecord): void =>
    fsSync.appendFileSync(stream, `${JSON.stringify(record)}\n`);
  const note = (record: TraceRecord) =>
    localNowIso.pipe(Effect.map((received_at) => write({ ...record, received_at })));

  const observe = Effect.fnUntraced(function* ({ type }: TraceRecord) {
    // An author hasn't made its page yet, or can't have changed it with this record.
    if (watch === undefined || (type !== "user" && type !== "result")) return;
    if (!fsSync.existsSync(path.join(watch.page, EVENTS_FILE))) return;
    if (type === "user" && url !== null) return;
    const said = yield* runArmLeaf(watch.arm, watch.state, [
      "page",
      "state",
      watch.page,
    ]);
    const page = yield* decodeJson(PageReading, said, "page state");
    if (url === null && page.server !== null) {
      url = page.server.url;
      const { active, event_seq } = page;
      yield* note({ type: "eval_served", url, active, event_seq });
    }
    if (type === "result") {
      const { status, listening } = page;
      yield* note({ type: "eval_status", status, listening });
    }
  });

  /** Take the child's next record and write it down, after whatever `before` notes of
   *  it: `null` where none came in `idle`, `undefined` once the session has ended. A
   *  record that is taken is always written, even as its reader is interrupted. */
  const next = <E2 = never, R2 = never>(
    idle: Duration.Input,
    before?: (record: TraceRecord) => Effect.Effect<void, E2, R2>,
  ) =>
    Effect.uninterruptibleMask(
      Effect.fnUntraced(function* (restore) {
        const taken = yield* restore(
          Queue.take(child.records).pipe(Effect.timeoutOption(idle)),
        );
        if (Option.isNone(taken)) return null;
        const record = taken.value;
        if (before !== undefined) yield* before(record);
        write(record);
        yield* observe(record);
        heard = yield* clockS;
        if (record.type === "result") {
          answered += 1;
          running = false;
        } else if (
          record.type === "turn_started" ||
          // Claude Code says when a turn ends, but not when one starts.
          (record.harness === "claude-code" &&
            (record.type === "assistant" || record.type === "user"))
        ) {
          running = true;
        }
        return record;
      }),
    ).pipe(Effect.catchIf(Cause.isDone, () => Effect.undefined));

  return {
    /** The address of the page, once it has been seen to be served. */
    url: () => url,
    /** How many turns have ended. */
    answered: () => answered,
    /** Write one of the driver's own records into the trace. */
    note,
    next,
    /** Send the user's next chat message. */
    send: (text: string) =>
      note({ type: "eval_send", text }).pipe(Effect.andThen(child.send(text))),
    /**
     * Read until the session has answered, with more than `since` turns ended, and then
     * said nothing for `grace` seconds with no turn running. False where `wake` seconds
     * pass with no answer, turn or record, as when nothing reached the session, or where
     * it ended unanswered. A tool call may be silent for as long as it likes.
     */
    settle: Effect.fnUntraced(function* <E2 = never, R2 = never>(
      since: number,
      {
        grace,
        wake,
        before,
      }: {
        readonly grace: number;
        readonly wake: number;
        readonly before?: (record: TraceRecord) => Effect.Effect<void, E2, R2>;
      },
    ) {
      heard = yield* clockS;
      while (true) {
        const record = yield* next("1 second", before);
        if (record === undefined) return answered > since;
        if (record !== null || running) continue;
        const quiet = (yield* clockS) - heard;
        if (answered > since ? quiet >= grace : quiet >= wake) return answered > since;
      }
    }),
    /** Run `action`, and record what the child does meanwhile. */
    during: <A, E2, R2>(action: Effect.Effect<A, E2, R2>) =>
      Effect.raceFirst(
        action,
        Effect.gen(function* () {
          while ((yield* next("500 millis")) !== undefined);
          return yield* Effect.never;
        }),
      ),
    /** End the session. Its remaining records still reach `next`. */
    close: child.close,
  };
});
