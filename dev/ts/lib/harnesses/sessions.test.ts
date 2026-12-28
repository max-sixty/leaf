import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { type Cause, ConfigProvider, Effect, Layer, Queue, type Scope } from "effect";
import type { CliError } from "effect/cli";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userError } from "../errors.ts";
import type { LiveChild } from "./child.ts";
import { makeCodexTrace } from "./codex.ts";
import { makePiTrace } from "./pi.ts";
import { childHome } from "./sandbox.ts";
import { liveSession, openChild, runAgent } from "./sessions.ts";
import { readTrace, type TraceRecord, traceResult } from "./traces.ts";

let dir = "";
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-sessions-")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

const run = <A, E>(
  effect: Effect.Effect<A, E, BunServices.BunServices | Scope.Scope>,
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.scoped,
      // The default environment is the one the process began with, not the test's.
      Effect.provide(
        Layer.merge(
          BunServices.layer,
          ConfigProvider.layer(ConfigProvider.fromEnvRecord({ ...Bun.env })),
        ),
      ),
    ),
  );

const types = (file: string) => readTrace(file).map(({ type }) => type);

describe("liveSession", () => {
  /** A child whose records the test writes. */
  const fakeChild = Effect.fnUntraced(function* () {
    const queue = yield* Queue.unbounded<
      TraceRecord,
      CliError.UserError | Cause.Done
    >();
    const sent: Array<string> = [];
    const nativeSessions = path.join(dir, "native");
    fs.mkdirSync(nativeSessions);
    const child: LiveChild = {
      records: queue,
      send: (text) => Effect.sync(() => void sent.push(text)),
      close: Queue.end(queue).pipe(Effect.asVoid),
      nativeSessions,
    };
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => fs.writeFileSync(path.join(nativeSessions, "ended"), "")),
    );
    return {
      child,
      sent,
      say: (...records: ReadonlyArray<TraceRecord>) => Queue.offerAll(queue, records),
      fail: Queue.fail(queue, userError("the child broke")),
    };
  });

  it("writes every record, in order, with the driver's own between", async () => {
    const stream = path.join(dir, "stream.jsonl");
    await run(
      Effect.gen(function* () {
        const { child, sent, say } = yield* fakeChild();
        const live = yield* liveSession(Effect.succeed(child), stream);
        yield* say({ type: "turn_started" }, { type: "assistant" });
        yield* live.next("1 second");
        yield* live.note({ type: "eval_phase", phase: 1 });
        yield* live.next("1 second", (record) =>
          live.note({ type: "eval_before", of: record.type }),
        );
        expect(yield* live.next("10 millis")).toBeNull();
        yield* live.send("More, please.");
        expect(sent).toEqual(["More, please."]);
        yield* say({ type: "result" });
        yield* live.close;
        expect(yield* live.next("1 second")).toEqual({ type: "result" });
        expect(yield* live.next("1 second")).toBeUndefined();
        expect(live.answered()).toBe(1);
      }),
    );
    expect(types(stream)).toEqual([
      "turn_started",
      "eval_phase",
      "eval_before",
      "assistant",
      "eval_send",
      "result",
    ]);
  });

  it("settles once a turn has ended and gone quiet, and gives up where none starts", async () => {
    await run(
      Effect.gen(function* () {
        const { child, say } = yield* fakeChild();
        const live = yield* liveSession(
          Effect.succeed(child),
          path.join(dir, "stream.jsonl"),
        );
        expect(yield* live.settle(0, { grace: 0, wake: 0 })).toBe(false);
        // A turn that runs on in silence isn't a quiet session.
        yield* say({ type: "turn_started" });
        const settled = live.settle(0, { grace: 0, wake: 0 });
        expect(yield* settled.pipe(Effect.timeoutOption("2500 millis"))).toMatchObject({
          _tag: "None",
        });
        yield* say({ type: "result" });
        expect(yield* settled).toBe(true);
      }),
    );
  });

  it("records what the child does while the driver acts, and passes on its failure", async () => {
    const stream = path.join(dir, "stream.jsonl");
    await run(
      Effect.gen(function* () {
        const { child, say, fail } = yield* fakeChild();
        const live = yield* liveSession(Effect.succeed(child), stream);
        const acted = yield* live.during(
          say({ type: "assistant" }, { type: "user" }).pipe(
            Effect.andThen(Effect.sleep("100 millis")),
            Effect.as("acted"),
          ),
        );
        expect(acted).toBe("acted");
        expect(types(stream)).toEqual(["assistant", "user"]);
        yield* fail;
        const error = yield* Effect.flip(live.during(Effect.never));
        expect(error.message).toContain("the child broke");
      }),
    );
  });

  it("keeps the harness's own record of the session once the child has gone", async () => {
    await run(
      liveSession(
        fakeChild().pipe(Effect.map(({ child }) => child)),
        path.join(dir, "stream.jsonl"),
      ),
    );
    expect(fs.existsSync(path.join(dir, "stream.sessions", "ended"))).toBe(true);
  });
});

describe("a harness's child", () => {
  /** Put a program named `name` on the path, in a directory the child may read. */
  const install = (name: string, source: string): string => {
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env node\n${source}`, {
      mode: 0o755,
    });
    vi.stubEnv("PATH", `${bin}:${Bun.env["PATH"]}`);
    vi.stubEnv("HOME", dir);
    return bin;
  };
  const options = (bin: string) => {
    const cwd = path.join(dir, "cwd");
    fs.mkdirSync(cwd);
    return {
      cwd,
      prompt: "Write a page.",
      model: "some-model",
      dirs: [bin],
      stderr: path.join(dir, "err.txt"),
      limit: "20 seconds" as const,
      timedOut: path.join(dir, "timed-out"),
    };
  };

  it("runs one Claude Code turn in a home of its own, and keeps its trace", async () => {
    const bin = install(
      "claude",
      `const say = (record) => console.log(JSON.stringify(record));
      say({ type: "system", argv: process.argv.slice(2), home: process.env.HOME });
      say({ type: "result", is_error: false, result: "Done." });`,
    );
    const { cwd, ...rest } = options(bin);
    const trace = await run(
      runAgent("claude-code", {
        ...rest,
        cwd,
        schema: { type: "object" },
        out: path.join(dir, "stream.jsonl"),
      }),
    );
    const [system] = trace;
    expect(system!["home"]).toBe(childHome(cwd));
    const argv = system!["argv"] as Array<string>;
    expect(argv.slice(0, 4)).toEqual(["-p", "Write a page.", "--model", "some-model"]);
    expect(argv[argv.indexOf("--json-schema") + 1]).toBe('{"type":"object"}');
    expect(traceResult(trace)).toMatchObject({ is_error: false, harness: "claude-code" });
    expect(types(path.join(dir, "stream.jsonl"))).toEqual(["system", "result"]);
  });

  it("raises a failed turn, and marks one that ran out of time", async () => {
    const bin = install(
      "claude",
      `console.log('{"type":"system"}');
      if (process.argv.includes("fail")) { console.error("no login"); process.exit(3); }
      setTimeout(() => undefined, 60_000);`,
    );
    const turn = { ...options(bin), out: path.join(dir, "stream.jsonl") };
    await expect(
      run(runAgent("claude-code", { ...turn, prompt: "fail" })),
    ).rejects.toThrow(/exited 3\nno login/);
    const trace = await run(
      runAgent("claude-code", { ...turn, limit: "1500 millis" }),
    );
    expect(trace.map(({ type }) => type)).toEqual(["system"]);
    expect(fs.existsSync(path.join(dir, "stream.timed-out"))).toBe(true);
  });

  it("holds an Antigravity session over ACP, through turns its user starts", async () => {
    const bin = install(
      "agy",
      `const say = (record) => console.log(JSON.stringify({ jsonrpc: "2.0", ...record }));
      let turn = 0;
      require("node:readline").createInterface(process.stdin).on("line", (line) => {
        const { id, method, params } = JSON.parse(line);
        if (method === "session/prompt") {
          turn += 1;
          const update = (fields) => say({ method: "session/update", params: { update: fields } });
          update({ sessionUpdate: "tool_call", toolCallId: "t", name: "run_command", rawInput: { CommandLine: "ls" } });
          update({ sessionUpdate: "tool_call_update", toolCallId: "t", status: "completed", rawOutput: { output: "page", exit_code: 0 } });
          update({ sessionUpdate: "agent_message_chunk", content: { text: params.prompt[0].text } });
          say({ id, result: { usage: { inputTokens: 5, outputTokens: turn } } });
        } else say({ id, result: method === "session/new" ? { sessionId: "s1" } : {} });
      });`,
    );
    const stream = path.join(dir, "stream.jsonl");
    await run(
      Effect.gen(function* () {
        const live = yield* liveSession(
          openChild("antigravity", options(bin)),
          stream,
        );
        const turnEnd = Effect.gen(function* () {
          while ((yield* live.next("5 seconds"))?.type !== "result");
        });
        yield* turnEnd;
        yield* live.send("And a second.");
        yield* turnEnd;
      }),
    );
    const trace = readTrace(stream);
    expect(trace.map(({ type }) => type)).toEqual([
      ...["turn_started", "assistant", "user", "assistant", "result"],
      "eval_send",
      ...["turn_started", "assistant", "user", "assistant", "result"],
    ]);
    expect(traceResult(trace)).toMatchObject({
      session_id: "s1",
      model: "some-model",
      result: "And a second.",
      is_error: false,
      usage: { input_tokens: 5, output_tokens: 2 },
    });
  });
});

it("gives each Codex turn what it adds to its thread's tokens", () => {
  const read = makeCodexTrace("gpt-x", { type: "object" });
  const say = (method: string, params: object) => read({ method, params }, "thread");
  const tokens = (last: number, total: number) =>
    say("thread/tokenUsage/updated", {
      tokenUsage: {
        last: { inputTokens: last, cachedInputTokens: 10, outputTokens: 1 },
        total: { inputTokens: total, cachedInputTokens: total / 2, outputTokens: 9 },
      },
    });
  say("turn/started", { turn: { id: "t1" } });
  tokens(100, 1100);
  tokens(200, 1300);
  const item = { id: "m", type: "agentMessage", phase: "final_answer", text: '{"a":1}' };
  say("item/completed", { item });
  const turn = { id: "t1", status: "completed" };
  expect(say("turn/completed", { turn })).toMatchObject({
    session_id: "thread",
    turn_id: "t1",
    is_error: false,
    result: '{"a":1}',
    structured_output: { a: 1 },
    usage: {
      input_tokens: 190,
      cache_read_input_tokens: 110,
      cache_creation_input_tokens: 0,
      output_tokens: 1,
    },
  });
  const command = { id: "c", type: "commandExecution", status: "completed" };
  expect(
    say("item/completed", { item: { ...command, aggregatedOutput: "x", exitCode: 1 } })
      ?.message,
  ).toEqual({
    content: [{ type: "tool_result", tool_use_id: "c", content: "x", is_error: true }],
  });
});

it("reads a Pi run into one turn with its responses' usage together", () => {
  const read = makePiTrace("gpt-x");
  const message = (text: string, fields: object = {}) => ({
    type: "message_end",
    message: {
      role: "assistant",
      content: [{ type: "text", text }],
      usage: { input: 10, output: 2, cacheRead: 5, cacheWrite: 0 },
      ...fields,
    },
  });
  const start = { type: "tool_execution_start", toolCallId: "c", toolName: "bash" };
  const records = [
    { type: "agent_start" },
    { type: "message_end", message: { role: "user" } },
    message("Looking."),
    { ...start, args: { command: "ls" } },
    message("Done."),
    { type: "agent_settled" },
  ].map((event) => read(event, "s"));
  expect(records.map((record) => record?.type)).toEqual([
    "turn_started",
    undefined,
    "assistant",
    "assistant",
    "assistant",
    "result",
  ]);
  expect(records.at(-1)).toMatchObject({
    is_error: false,
    result: "Done.",
    usage: { input_tokens: 20, cache_read_input_tokens: 10, output_tokens: 4 },
  });
  read({ type: "agent_start" }, "s");
  read(message("", { stopReason: "error", errorMessage: "quota" }), "s");
  expect(read({ type: "agent_settled" }, "s")).toMatchObject({
    is_error: true,
    error: "quota",
  });
});
