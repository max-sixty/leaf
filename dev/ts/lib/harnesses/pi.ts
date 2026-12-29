/**
 * A real Pi session in RPC mode, for `leaf-dev journey` and the evals.
 *
 * Pi runs on the host's Codex login (`sandbox.ts`: `piHome`), from this checkout's
 * installed package, and takes Leaf as a Pi package.
 */
import * as fsSync from "node:fs";
import * as path from "node:path";
import { Effect, Queue } from "effect";
import { checkFlag, requireValue, userError } from "../errors.ts";
import { runChecked } from "../process.ts";
import { REPO_ROOT } from "../repo.ts";
import {
  asRecord,
  type ChildOptions,
  type JsonRecord,
  type LiveChild,
  liveRecords,
  nativeRecords,
  nowMs,
  spawnJsonLinesChild,
} from "./child.ts";
import { armEnvironment } from "./environment.ts";
import { childHome, piHome, privateTemporary } from "./sandbox.ts";
import type { TraceRecord } from "./traces.ts";

const PI_BIN = path.join(REPO_ROOT, "node_modules", ".bin", "pi");

/** The variables of a Pi child whose home is `home`. */
export const piVariables = (home: string) => ({
  PI_CODING_AGENT_DIR: home,
  PI_SKIP_VERSION_CHECK: "1",
  PI_TELEMETRY: "0",
});

/** Install the Leaf payload into the Pi home `env` names. */
export const installPiPackage = (
  payload: string,
  env: Readonly<Record<string, string>>,
) => runChecked(PI_BIN, ["install", payload], { env });

/** Start `pi --mode rpc` on a Codex `model`. */
export const spawnPiRpc = Effect.fn("pi.spawnRpc")(function* (
  model: string,
  args: ReadonlyArray<string>,
  options: Parameters<typeof spawnJsonLinesChild>[2],
) {
  const child = yield* spawnJsonLinesChild(
    PI_BIN,
    [
      ...["--mode", "rpc", "--no-context-files"],
      ...["--model", `openai-codex/${model}`],
      ...args,
    ],
    options,
  );
  let nextId = 0;
  const request = Effect.fnUntraced(function* (type: string, fields: JsonRecord = {}) {
    const id = `leaf-${nextId++}`;
    const answer = yield* child.request(
      { id, type, ...fields },
      (record) => record["type"] === "response" && record["id"] === id,
    );
    yield* checkFlag(
      Boolean(answer["success"]),
      `Pi refused \`${type}\`: ${JSON.stringify(answer)}`,
    );
    return asRecord(answer["data"]);
  });
  const { sessionId } = yield* request("get_state");
  return {
    ...child,
    request,
    session: String(yield* requireValue(sessionId, "Pi returned no sessionId")),
  };
});

const textOf = (content: unknown): string =>
  (Array.isArray(content) ? content : [])
    .flatMap((part) => {
      const { type, text } = asRecord(part);
      return type === "text" && typeof text === "string" ? [text] : [];
    })
    .join("\n");

/** What each RPC event becomes in the trace. A run is one turn, however many responses
 *  it takes, and its usage is theirs together. */
export const makePiTrace = (model: string) => {
  let started = nowMs();
  let last = "";
  let error: unknown = null;
  let usage: Record<string, number> | null = null;

  return (event: JsonRecord, session: string): TraceRecord | undefined => {
    const id = String(event["toolCallId"]);
    switch (event["type"]) {
      case "agent_start":
        started = nowMs();
        last = "";
        error = usage = null;
        return { type: "turn_started", session_id: session };
      case "tool_execution_start": {
        const name = String(event["toolName"]);
        return {
          type: "assistant",
          message: {
            content: [
              {
                type: "tool_use",
                id,
                name: name === "bash" ? "Bash" : name,
                input: asRecord(event["args"]),
              },
            ],
          },
        };
      }
      case "tool_execution_end":
        return {
          type: "user",
          message: {
            content: [
              {
                type: "tool_result",
                tool_use_id: id,
                content: textOf(asRecord(event["result"])["content"]),
                is_error: event["isError"] === true,
              },
            ],
          },
        };
      case "message_end": {
        const message = asRecord(event["message"]);
        if (message["role"] !== "assistant") return undefined;
        const { stopReason } = message;
        error =
          stopReason === "error" || stopReason === "aborted"
            ? (message["errorMessage"] ?? stopReason)
            : null;
        const spent = asRecord(message["usage"]);
        const before = usage ?? {};
        usage = Object.fromEntries(
          Object.entries({
            input_tokens: spent["input"],
            cache_read_input_tokens: spent["cacheRead"],
            cache_creation_input_tokens: spent["cacheWrite"],
            output_tokens: spent["output"],
          }).map(([key, tokens]) => [key, (before[key] ?? 0) + Number(tokens ?? 0)]),
        );
        const text = textOf(message["content"]);
        if (!text) return undefined;
        last = text;
        return { type: "assistant", message: { content: [{ type: "text", text }] } };
      }
      case "agent_settled":
        return {
          type: "result",
          session_id: session,
          model,
          is_error: error !== null,
          result: last,
          error,
          num_turns: 1,
          duration_ms: nowMs() - started,
          ...(usage === null ? {} : { usage }),
        };
    }
    return undefined;
  };
};

/** An isolated Pi session. Pi has no structured answers, and reads what its user can,
 *  so `schema` is refused and `dirs` need no grant. */
export const piChild = Effect.fn("pi.child")(function* (options: ChildOptions) {
  const { cwd, model, payload, resume, stderr } = options;
  if (options.schema !== undefined) {
    return yield* userError("Pi can't hold its answer to a JSON Schema");
  }
  fsSync.writeFileSync(stderr, "");
  const rawPath = nativeRecords(stderr, "pi");
  fsSync.writeFileSync(rawPath, "");
  const home = path.join(childHome(cwd), ".pi", "agent");
  yield* piHome(home);
  const env = armEnvironment({
    HOME: childHome(cwd),
    ...piVariables(home),
    ...privateTemporary(cwd),
    ...options.env,
  });
  if (payload !== undefined && resume === undefined) {
    fsSync.appendFileSync(stderr, yield* installPiPackage(payload, env));
  }

  const live = yield* liveRecords("pi", options);
  const read = makePiTrace(model);
  let session = "";
  const pi = yield* spawnPiRpc(
    model,
    resume === undefined ? [] : ["--session", resume],
    {
      cwd,
      env,
      stderrPath: stderr,
      rawPath,
      hear: (event) => {
        const record = read(event, session);
        if (record !== undefined) live.emit(record);
      },
    },
  );
  session = pi.session;

  const outbox = yield* Queue.unbounded<string>();
  let closing = false;
  yield* live.run(
    Effect.gen(function* () {
      yield* pi.request("prompt", { message: options.prompt });
      while (true) {
        for (const message of yield* Queue.clear(outbox)) {
          // Said while a run goes on, it starts the next one.
          yield* pi.request("prompt", { message, streamingBehavior: "followUp" });
        }
        yield* pi.receive(0.5);
      }
    }).pipe(Effect.catch((error) => (closing ? Effect.void : Effect.fail(error)))),
  );
  return {
    records: live.records,
    send: (text) => Queue.offer(outbox, text).pipe(Effect.asVoid),
    close: Effect.suspend(() => {
      closing = true;
      return pi.terminate;
    }),
    nativeSessions: path.join(home, "sessions"),
  } satisfies LiveChild;
});
