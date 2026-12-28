import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { type Cause, ConfigProvider, Effect, Layer, Queue, type Scope } from "effect";
import type { CliError } from "effect/cli";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userError } from "../errors.ts";
import { REPO_ROOT } from "../repo.ts";
import type { LiveChild } from "./child.ts";
import { makeCodexTrace } from "./codex.ts";
import { makePiTrace } from "./pi.ts";
import { childHome } from "./sandbox.ts";
import { claudeChild, liveSession, openChild, runAgent } from "./sessions.ts";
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
    expect(traceResult(trace)).toMatchObject({
      is_error: false,
      harness: "claude-code",
    });
    expect(types(path.join(dir, "stream.jsonl"))).toEqual(["system", "result"]);
  });

  it("hands a Claude Code child its session, payload and own flags, unsandboxed", async () => {
    const cwd = path.join(dir, "cwd");
    fs.mkdirSync(cwd);
    const { command, args, env } = await run(
      claudeChild(
        { cwd, model: "some-model", resume: "s1", payload: "/arm", tools: "" },
        ["--max-turns", "1"],
        { sandbox: false },
      ),
    );
    expect([command, ...args].slice(0, 11)).toEqual([
      ...["claude", "-p", "--max-turns", "1", "--model", "some-model"],
      ...["--plugin-dir", "/arm", "--resume", "s1", "--tools"],
    ]);
    expect(env).toMatchObject({ HOME: childHome(cwd), TMPDIR: path.join(cwd, "tmp") });
    expect(fs.existsSync(path.join(childHome(cwd), ".claude", "CLAUDE.md"))).toBe(
      false,
    );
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
    const trace = await run(runAgent("claude-code", { ...turn, limit: "1500 millis" }));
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
        const live = yield* liveSession(openChild("antigravity", options(bin)), stream);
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

  it("ends an Antigravity turn that Leaf woke once agy's own index is idle", async () => {
    const bin = install(
      "agy",
      `const { appendFileSync, mkdirSync } = require("node:fs");
      const say = (record) => console.log(JSON.stringify({ jsonrpc: "2.0", ...record }));
      const logs = process.env.HOME + "/.gemini/antigravity-cli/brain/s1/.system_generated/logs";
      const respond = (input_tokens) => {
        mkdirSync(logs, { recursive: true });
        const entry = { type: "PLANNER_RESPONSE", input_tokens, output_tokens: 1 };
        appendFileSync(logs + "/transcript_full.jsonl", JSON.stringify(entry) + "\\n");
      };
      const reply = (text) => say({ method: "session/update", params: {
        update: { sessionUpdate: "agent_message_chunk", content: { text } } } });
      require("node:readline").createInterface(process.stdin).on("line", (line) => {
        const { id, method } = JSON.parse(line);
        if (method === "session/prompt") {
          respond(100);
          reply("Asked.");
          say({ id, result: {} });
          setTimeout(() => { respond(7); reply("Woken."); }, 200);
        } else say({ id, result: method === "session/new" ? { sessionId: "s1" } : {} });
      });`,
    );
    const child = options(bin);
    const appData = path.join(childHome(child.cwd), ".gemini", "antigravity-cli");
    fs.mkdirSync(appData, { recursive: true });
    const index = new Database(path.join(appData, "conversation_summaries.db"));
    index.run(
      "CREATE TABLE conversation_summaries (conversation_id TEXT, status TEXT, " +
        "not_fully_idle INTEGER, last_modified_time TEXT, title TEXT, " +
        "parent_conversation_id TEXT)",
    );
    index.run(
      "INSERT INTO conversation_summaries VALUES " +
        "('s1', 'CASCADE_RUN_STATUS_IDLE', 0, NULL, NULL, NULL)",
    );
    index.close();
    const stream = path.join(dir, "stream.jsonl");
    await run(
      Effect.gen(function* () {
        const live = yield* liveSession(openChild("antigravity", child), stream);
        while (live.answered() < 2) {
          expect(yield* live.next("15 seconds")).toBeTruthy();
        }
      }),
    );
    const turns = readTrace(stream).filter(({ type }) => type === "result");
    expect(turns.map(({ result, usage }) => [result, usage?.input_tokens])).toEqual([
      ["Asked.", undefined],
      ["Woken.", 7],
    ]);
  });

  describe("the installed Codex", () => {
    /** A child of the real CLI, asking a model that answers with `body`. */
    const codexOptions = (body: () => BodyInit) => {
      const model = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        fetch: () =>
          new Response(body(), { headers: { "content-type": "text/event-stream" } }),
      });
      vi.stubEnv("PATH", `${REPO_ROOT}/node_modules/.bin:${Bun.env["PATH"]}`);
      const child = options(path.join(REPO_ROOT, "node_modules"));
      const home = path.join(childHome(child.cwd), ".codex");
      fs.mkdirSync(home, { recursive: true });
      fs.writeFileSync(
        path.join(home, "config.toml"),
        `model_provider = "stub"
[model_providers.stub]
name = "stub"
base_url = "http://127.0.0.1:${model.port}/v1"
wire_api = "responses"
supports_websockets = false
`,
      );
      const env = { NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" };
      const out = path.join(dir, "stream.jsonl");
      return { model, turn: { ...child, env, out } };
    };

    it("answers a turn to its schema, with its tokens", async () => {
      const text = '{"title":"Cache"}';
      const usage = {
        input_tokens: 30,
        input_tokens_details: { cached_tokens: 10 },
        output_tokens: 4,
        output_tokens_details: { reasoning_tokens: 0 },
        total_tokens: 34,
      };
      const events = [
        { type: "response.created", response: { id: "r1" } },
        {
          type: "response.output_item.done",
          item: {
            type: "message",
            role: "assistant",
            phase: "final_answer",
            content: [{ type: "output_text", text }],
          },
        },
        { type: "response.completed", response: { id: "r1", usage } },
      ];
      const { model, turn } = codexOptions(() =>
        events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
      );
      try {
        const schema = { type: "object" };
        expect(
          traceResult(await run(runAgent("codex", { ...turn, schema }))),
        ).toMatchObject({
          harness: "codex",
          is_error: false,
          result: text,
          structured_output: { title: "Cache" },
          usage: {
            input_tokens: 20,
            cache_read_input_tokens: 10,
            output_tokens: 4,
          },
        });
      } finally {
        await model.stop(true);
      }
    });

    it("stops with its turn still running", async () => {
      const { model, turn } = codexOptions(() => new ReadableStream());
      try {
        const trace = await run(runAgent("codex", { ...turn, limit: "3 seconds" }));
        expect(trace[0]).toMatchObject({ type: "turn_started" });
        expect(traceResult(trace)).toBeUndefined();
        expect(fs.existsSync(path.join(dir, "stream.timed-out"))).toBe(true);
      } finally {
        await model.stop(true);
      }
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
  const item = {
    id: "m",
    type: "agentMessage",
    phase: "final_answer",
    text: '{"a":1}',
  };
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

it("records a failed Codex result when a schema turn finishes without valid JSON", () => {
  const turn = { id: "t1", status: "completed" };

  const missingFinal = makeCodexTrace("gpt-x", { type: "object" });
  missingFinal({ method: "turn/started", params: { turn: { id: "t1" } } }, "thread");
  const emptyResult = missingFinal(
    { method: "turn/completed", params: { turn } },
    "thread",
  );
  expect(emptyResult).toMatchObject({
    type: "result",
    is_error: true,
    result: "",
  });
  expect(emptyResult?.structured_output).toBeUndefined();
  expect(String(emptyResult?.error)).toMatch(/invalid structured output/i);

  const nonJson = makeCodexTrace("gpt-x", { type: "object" });
  nonJson({ method: "turn/started", params: { turn: { id: "t1" } } }, "thread");
  nonJson(
    {
      method: "item/completed",
      params: {
        item: {
          id: "m",
          type: "agentMessage",
          phase: "final_answer",
          text: "not json",
        },
      },
    },
    "thread",
  );
  const badResult = nonJson({ method: "turn/completed", params: { turn } }, "thread");
  expect(badResult).toMatchObject({
    type: "result",
    is_error: true,
    result: "not json",
  });
  expect(badResult?.structured_output).toBeUndefined();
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
