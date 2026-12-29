/**
 * One harness child process, the JSON records it writes a line at a time, and what a
 * driver keeps of them: the shell commands it runs and the tool calls of its trace. Also
 * what every eval's live child is to its driver (`LiveChild`).
 *
 * Runs under Node as well as Bun (`errors.ts` says why).
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import {
  type Cause,
  Clock,
  DateTime,
  Duration,
  Effect,
  Predicate,
  Queue,
  Stream,
} from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  formatLocalIsoFromMs,
  localNowIso,
} from "../../../../server/platform/refusals.ts";
import { asUserError, userError } from "../errors.ts";
import { withSuffix } from "../paths.ts";
import type { TraceRecord } from "./traces.ts";

export interface ContentPart {
  readonly type: string;
  readonly id?: string | undefined;
  readonly name?: string | undefined;
  readonly input?: Readonly<Record<string, unknown>> | undefined;
  readonly tool_use_id?: string | undefined;
  readonly text?: string | undefined;
}

export interface PhaseRecord {
  readonly type: string;
  readonly received_at: string;
  readonly origin?: string | undefined;
  readonly outputTokens?: number | undefined;
  readonly event?: string | undefined;
  readonly ms?: number | undefined;
  readonly message?: { readonly content: ReadonlyArray<ContentPart> } | undefined;
}

export type JsonRecord = Readonly<Record<string, unknown>>;

/** How long a harness may take over one request or step, in seconds. */
export const STEP_LIMIT = 300;

export const asRecord = (value: unknown): JsonRecord =>
  Predicate.isObject(value) ? (value as JsonRecord) : {};

export const clockS: Effect.Effect<number> = Effect.map(
  Clock.currentTimeMillis,
  (ms) => ms / 1000,
);

/** The time now in milliseconds, for a callback that isn't an effect. */
export const nowMs = (): number => DateTime.toEpochMillis(DateTime.nowUnsafe());

/** Repeat `pause` until `done` holds, for at most `limit` seconds. Whether it came to hold. */
export const holdsWithin = Effect.fnUntraced(function* <E, R, E2, R2>(
  done: Effect.Effect<boolean, E, R>,
  limit: number,
  pause: Effect.Effect<unknown, E2, R2>,
) {
  const deadline = (yield* clockS) + limit;
  while (!(yield* done)) {
    if ((yield* clockS) >= deadline) return false;
    yield* pause;
  }
  return true;
});

/** The shell commands a session is running, and those it has run. */
export const makeCommands = () => {
  const open = new Map<string, string>();
  const finished: Array<string> = [];
  return {
    finished,
    start: (id: string, command: unknown): void => {
      if (typeof command === "string" && command) open.set(id, command);
    },
    end: (id: string): void => {
      const command = open.get(id);
      if (command !== undefined) finished.push(command);
      open.delete(id);
    },
    clear: () => open.clear(),
    running: (text: string) =>
      Effect.sync(() => [...open.values()].some((command) => command.includes(text))),
    failure: (what: string, limit: number) =>
      Effect.sync(() =>
        userError(
          `${what} within ${limit.toFixed(0)} s. The agent's last commands:\n` +
            finished
              .slice(-8)
              .map((command) => `  ${command}`)
              .join("\n"),
        ),
      ),
  };
};

export const toolUse = (
  id: string,
  name: string,
  input: JsonRecord,
  received_at: string,
): PhaseRecord => ({
  type: "assistant",
  message: { content: [{ type: "tool_use", id, name, input }] },
  received_at,
});

export const toolResult = (tool_use_id: string, received_at: string): PhaseRecord => ({
  type: "user",
  message: { content: [{ type: "tool_result", tool_use_id }] },
  received_at,
});

/** Hear whatever arrives over the next `seconds`. */
export const hearWith = <E, R>(
  receive: (seconds: number) => Effect.Effect<unknown, E, R>,
) =>
  Effect.fnUntraced(function* (seconds: number) {
    const deadline = (yield* clockS) + seconds;
    for (let left = seconds; left > 0; left = deadline - (yield* clockS)) {
      yield* receive(left);
    }
  });

/** Start a process that writes JSON lines, and stop it when the scope closes. A line that
 *  isn't JSON is kept only in the file at `rawPath`, where the caller names one. */
export const spawnJsonLinesChild = Effect.fn("harness.spawnJsonLinesChild")(function* (
  command: string,
  args: ReadonlyArray<string>,
  options: {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly stderrPath: string;
    readonly rawPath?: string;
    /** Takes each record that `receive` reads, with the time it was read. */
    readonly hear?: (record: JsonRecord, at: string) => void;
  },
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const name = path.basename(command);
  const written = yield* Queue.unbounded<string, Cause.Done>();
  const handle = yield* spawner
    .spawn(
      ChildProcess.make(command, args, {
        cwd: options.cwd,
        env: options.env,
        extendEnv: false,
        stdin: Stream.fromQueue(written).pipe(Stream.encodeText),
        forceKillAfter: "10 seconds",
      }),
    )
    .pipe(Effect.mapError(asUserError));

  let stderr = "";
  yield* handle.stderr.pipe(
    Stream.decodeText(),
    Stream.runForEach((text) =>
      Effect.sync(() => {
        stderr += text;
        fsSync.appendFileSync(options.stderrPath, text);
      }),
    ),
    Effect.ignore,
    Effect.forkScoped,
  );

  const heard = yield* Queue.unbounded<JsonRecord, Cause.Done>();
  yield* handle.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach((line) =>
      Effect.try({
        try: () => {
          if (options.rawPath !== undefined) {
            fsSync.appendFileSync(options.rawPath, `${line}\n`);
          }
          return JSON.parse(line) as JsonRecord;
        },
        catch: () => "parse-failed" as const,
      }).pipe(
        Effect.flatMap((record) => Queue.offer(heard, record)),
        Effect.ignore,
      ),
    ),
    Effect.ignore,
    Effect.ensuring(Queue.end(heard)),
    Effect.forkScoped,
  );

  const exited = Effect.failSync(() =>
    userError(`${name} exited\n${stderr.slice(-4000)}`),
  );

  const receive = Effect.fnUntraced(function* (seconds: number) {
    const record = yield* Queue.take(heard).pipe(
      Effect.catch(() => exited),
      Effect.timeoutOrElse({
        duration: Duration.seconds(seconds),
        orElse: () => Effect.succeed(null),
      }),
    );
    if (record !== null) {
      options.hear?.(record, yield* localNowIso);
    } else if (!(yield* handle.isRunning.pipe(Effect.orElseSucceed(() => false)))) {
      return yield* exited;
    }
    return record;
  });

  const send = (record: JsonRecord) =>
    Queue.offer(written, `${JSON.stringify(record)}\n`).pipe(Effect.asVoid);

  return {
    send,
    receive,
    /** The records no `receive` has read, until the child closes its output. */
    records: Stream.fromQueue(heard),
    /** Send `record` and hear the child until a record that `answers` it. */
    request: Effect.fnUntraced(function* (
      record: JsonRecord,
      answers: (heard: JsonRecord) => boolean,
    ) {
      yield* send(record);
      const deadline = (yield* clockS) + STEP_LIMIT;
      while ((yield* clockS) < deadline) {
        const answer = yield* receive(0.5);
        if (answer !== null && answers(answer)) return answer;
      }
      return yield* userError(`${name} did not answer ${JSON.stringify(record)}`);
    }),
    closeStdin: Queue.end(written),
    exitStatus: handle.exitStatus.pipe(
      Effect.map((status) => (status._tag === "Exited" ? Number(status.code) : -1)),
      Effect.mapError(asUserError),
    ),
    stderr: Effect.sync(() => stderr),
    terminate: handle.kill({ forceKillAfter: "10 seconds" }).pipe(Effect.ignore),
  };
});

// ============================================================================
// Live eval children
// ============================================================================

/** What a child is asked to do, whichever harness runs it. */
export interface ChildOptions {
  /** Its workspace, with its home beside it (`sandbox.ts`: `scratch`). */
  readonly cwd: string;
  readonly prompt: string;
  readonly model: string;
  /** The Leaf payload to install as its plugin. */
  readonly payload?: string | undefined;
  /** The session of an earlier child in the same workspace to go on with. */
  readonly resume?: string | undefined;
  /** The JSON Schema its first turn's answer holds to, as `structured_output`. */
  readonly schema?: JsonRecord | undefined;
  /** The only tools it may use, on Claude Code. The others have no such limit. */
  readonly tools?: string | undefined;
  /** What it may read and write beyond its workspace and home. */
  readonly dirs?: ReadonlyArray<string> | undefined;
  /** What macOS's sandbox keeps it from reading, writing or running, on Claude Code and
   *  Codex. */
  readonly hidden?: ReadonlyArray<string> | undefined;
  readonly env?: Readonly<Record<string, string>> | undefined;
  /** Where its stderr goes. Its native records go beside it. */
  readonly stderr: string;
  /** How long the whole session may take, and the file that marks it as cut off. */
  readonly limit: Duration.Input;
  readonly timedOut: string;
}

/** A harness session that stays open between its user's turns, until its scope closes. */
export interface LiveChild {
  /** Its records in the trace's form, until the session ends. They are read off the
   *  harness as they come, so a driver can leave them here while it acts. */
  readonly records: Queue.Dequeue<TraceRecord, CliError.UserError | Cause.Done>;
  /** Send the user's next chat message. */
  readonly send: (text: string) => Effect.Effect<void, CliError.UserError>;
  /** Ask the session to end. Its remaining records still reach `records`. */
  readonly close: Effect.Effect<void>;
  /** Where the harness keeps its own record of the session. */
  readonly nativeSessions: string;
}

/** The file beside `stderr` that keeps a harness's native records. */
export const nativeRecords = (stderr: string, harness: string): string =>
  withSuffix(stderr, `.${harness}.jsonl`);

/** The records of a live child, which `run` writes with `emit` for at most `limit`. */
export const liveRecords = Effect.fnUntraced(function* (
  harness: string,
  { limit, timedOut }: Pick<ChildOptions, "limit" | "timedOut">,
) {
  const queue = yield* Queue.unbounded<TraceRecord, CliError.UserError | Cause.Done>();
  return {
    emit: (record: TraceRecord): void => {
      Queue.offerUnsafe(queue, {
        ...record,
        harness,
        received_at: formatLocalIsoFromMs(nowMs()),
      });
    },
    records: Queue.asDequeue(queue),
    run: <R>(session: Effect.Effect<void, CliError.UserError, R>) =>
      session.pipe(
        Effect.timeoutOrElse({
          duration: limit,
          orElse: () => Effect.sync(() => fsSync.writeFileSync(timedOut, "")),
        }),
        Queue.into(queue),
        Effect.forkScoped,
      ),
  };
});
