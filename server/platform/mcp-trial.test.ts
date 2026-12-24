import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Layer, Queue, Scope, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as fs from "node:fs";
import * as path from "node:path";
import { ProcessInfo } from "./process-info";

const TestLayer = ProcessInfo.layer.pipe(Layer.provideMerge(BunServices.layer));

const mcpTrialPath = path.resolve(import.meta.dirname, "mcp-trial.ts");

/** Stand-in launcher mirroring `tests/process/test_codex_tool.py`. */
const STAND_IN_LAUNCHER = `#!/bin/sh
if [ "$1" = "wait-group" ]; then
  printf 'started-wait\\n'
  echo $$ > "$2/leader.pid"
  sleep 60 &
  echo $! > "$2/grandchild.pid"
  wait
  exit 0
fi
if [ "$1" = "ok" ]; then
  printf '%s|%s|%s|%s|%s|%s|%s' "$PWD" "$CODEX_THREAD_ID" "$*" "$(cat)" "$LEAF_STDERR_APART" "$SANDBOX_RUNTIME" "$CODEX_SANDBOX"
  exit 0
fi
printf '%s|%s|%s' "$PWD" "$CODEX_THREAD_ID" "$*"
printf 'refused\\n' >&2
exit 3
`;

const makeServerEntrypoint = (
  launcherPath: string,
  deadlineMs: number,
  graceMs: number,
) => `
import { runLeafMcpStdio } from ${JSON.stringify(mcpTrialPath)};

runLeafMcpStdio({
  launcher: ${JSON.stringify(launcherPath)},
  deadline: "${deadlineMs} millis",
  grace: "${graceMs} millis",
  baseEnv: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    SANDBOX_RUNTIME: "1",
    CODEX_SANDBOX: "seatbelt",
    CODEX_SANDBOX_NETWORK_DISABLED: "1"
  }
});
`;

interface JsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id?: number | string | null;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code: number; readonly message: string };
}

const startMcpSession = (
  dir: string,
  options?: { readonly deadlineMs?: number; readonly graceMs?: number },
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const launcher = path.join(dir, "leaf");
    fs.writeFileSync(launcher, STAND_IN_LAUNCHER);
    fs.chmodSync(launcher, 0o700);

    const entry = path.join(dir, "mcp-server.ts");
    fs.writeFileSync(
      entry,
      makeServerEntrypoint(
        launcher,
        options?.deadlineMs ?? 5000,
        options?.graceMs ?? 500,
      ),
    );

    const stdinQueue = yield* Queue.unbounded<Uint8Array | null>();
    const stdinStream = Stream.fromQueue(stdinQueue).pipe(
      Stream.takeWhile((chunk): chunk is Uint8Array => chunk !== null),
    );

    const handle = yield* spawner.spawn(
      ChildProcess.make(process.execPath, ["--no-install", entry], {
        stdin: { stream: stdinStream, endOnDone: true },
        stdout: "pipe",
        stderr: "pipe",
      }),
    );

    const responses = yield* Queue.unbounded<JsonRpcResponse>();
    yield* handle.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.filter((line) => line.trim().length > 0),
      Stream.runForEach((line) =>
        Effect.sync(() => {
          Queue.offerUnsafe(responses, JSON.parse(line) as JsonRpcResponse);
        }),
      ),
      Effect.forkScoped,
    );

    const send = (message: Record<string, unknown>) =>
      Queue.offer(
        stdinQueue,
        new TextEncoder().encode(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`),
      ).pipe(Effect.asVoid);

    const receive = () => Queue.take(responses);

    const request = (id: number, method: string, params: Record<string, unknown>) =>
      Effect.gen(function* () {
        yield* send({ id, method, params });
        const reply = yield* receive();
        assert.strictEqual(reply.id, id);
        return reply;
      });

    const closeStdin = () => Queue.offer(stdinQueue, null).pipe(Effect.asVoid);

    // Handshake (MCP 2025-06-18, as Codex negotiates).
    const init = yield* request(0, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "codex-test", version: "0.177.4" },
    });
    assert.isUndefined(init.error);
    assert.isDefined(init.result);
    const caps = init.result!.capabilities as Record<string, unknown>;
    assert.isDefined(caps.tools);
    yield* send({ method: "notifications/initialized" });

    return { handle, send, receive, request, closeStdin };
  });

const waitForPidFile = (filePath: string) =>
  Effect.gen(function* () {
    for (let i = 0; i < 80; i++) {
      if (fs.existsSync(filePath)) {
        const text = fs.readFileSync(filePath, "utf8").trim();
        if (text.length > 0) return Number(text);
      }
      yield* Effect.sleep("25 millis");
    }
    return yield* Effect.die(`Timed out waiting for ${filePath}`);
  });

describe("McpServer.layerStdio + McpServer.toolkit trial", () => {
  it.live(
    "lists the run tool, propagates _meta.threadId, strips sandbox env, and reports failures",
    () =>
      Effect.gen(function* () {
        const efs = yield* FileSystem.FileSystem;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-mcp-basic-" });
        const session = yield* startMcpSession(dir);

        // tools/list
        const listed = yield* session.request(1, "tools/list", {});
        assert.isUndefined(listed.error);
        const tools = listed.result!.tools as Array<Record<string, unknown>>;
        assert.strictEqual(tools.length, 1);
        assert.strictEqual(tools[0]!.name, "run");
        assert.include(String(tools[0]!.description), "Codex");

        // Success call: propagates cwd, args, stdin, _meta.threadId -> CODEX_THREAD_ID,
        // sets LEAF_STDERR_APART=0, and strips SANDBOX_RUNTIME / CODEX_SANDBOX.
        const okCall = yield* session.request(2, "tools/call", {
          name: "run",
          arguments: {
            args: ["ok", "page", "claim"],
            cwd: dir,
            stdin: "piped-body",
          },
          _meta: { threadId: "codex-thread-99" },
        });
        assert.isUndefined(okCall.error);
        assert.strictEqual(okCall.result!.isError, false);
        const okBlocks = okCall.result!.content as Array<{
          type: string;
          text: string;
        }>;
        assert.strictEqual(
          okBlocks[0]!.text,
          `${fs.realpathSync(dir)}|codex-thread-99|ok page claim|piped-body|0||`,
        );

        // Non-zero exit call -> isError: true with stdout, stderr, and exit status
        const failCall = yield* session.request(3, "tools/call", {
          name: "run",
          arguments: { args: ["page", "check"], cwd: dir },
          _meta: { threadId: "codex-thread-99" },
        });
        assert.isUndefined(failCall.error);
        assert.strictEqual(failCall.result!.isError, true);
        const failBlocks = failCall.result!.content as Array<{
          type: string;
          text: string;
        }>;
        const failText = failBlocks.map((b) => b.text).join("\n");
        assert.include(failText, "codex-thread-99|page check");
        assert.include(failText, "refused");
        assert.include(failText, "exit status 3");

        // Relative cwd refused with exit status 2
        const relCall = yield* session.request(4, "tools/call", {
          name: "run",
          arguments: { args: ["page", "list"], cwd: "relative/path" },
        });
        assert.isUndefined(relCall.error);
        assert.strictEqual(relCall.result!.isError, true);
        const relText = (
          relCall.result!.content as Array<{ type: string; text: string }>
        )
          .map((b) => b.text)
          .join("\n");
        assert.include(relText, "cwd must be an absolute directory");
        assert.include(relText, "exit status 2");

        yield* session.closeStdin();
        yield* session.handle.exitStatus;
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "handles concurrent calls and tears down child process groups when stdin closes",
    () =>
      Effect.gen(function* () {
        const efs = yield* FileSystem.FileSystem;
        const proc = yield* ProcessInfo;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-mcp-pg-" });
        const sessionScope = yield* Scope.make();
        const session = yield* startMcpSession(dir, { deadlineMs: 30_000 }).pipe(
          Scope.provide(sessionScope),
        );

        // Call 1 hangs with a background grandchild in its process group.
        yield* session.send({
          id: 1,
          method: "tools/call",
          params: {
            name: "run",
            arguments: { args: ["wait-group", dir], cwd: dir },
          },
        });
        // Call 2 must complete immediately while call 1 is still running.
        yield* session.send({
          id: 2,
          method: "tools/call",
          params: {
            name: "run",
            arguments: { args: ["ok", "fast"], cwd: dir },
          },
        });

        const secondReply = yield* session.receive();
        assert.strictEqual(secondReply.id, 2);
        assert.strictEqual(secondReply.result!.isError, false);

        const leaderPid = yield* waitForPidFile(path.join(dir, "leader.pid"));
        const grandchildPid = yield* waitForPidFile(path.join(dir, "grandchild.pid"));
        assert.isTrue(yield* proc.pidAlive(leaderPid));
        assert.isTrue(yield* proc.pidAlive(grandchildPid));

        // Closing stdin (as Codex does on exit) interrupts in-flight calls and
        // kills both leader and grandchild in the call's process group.
        yield* session.closeStdin();
        yield* session.handle.exitStatus;

        let bothDead = false;
        for (let i = 0; i < 80; i++) {
          const leaderAlive = yield* proc.pidAlive(leaderPid);
          const grandchildAlive = yield* proc.pidAlive(grandchildPid);
          if (!leaderAlive && !grandchildAlive) {
            bothDead = true;
            break;
          }
          yield* Effect.sleep("25 millis");
        }
        assert.isTrue(bothDead);

        yield* Scope.close(sessionScope, Exit.void);
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "enforces per-call deadline timeout, kills process group, and returns partial output",
    () =>
      Effect.gen(function* () {
        const efs = yield* FileSystem.FileSystem;
        const proc = yield* ProcessInfo;
        const dir = yield* efs.makeTempDirectoryScoped({ prefix: "leaf-mcp-dl-" });
        const session = yield* startMcpSession(dir, {
          deadlineMs: 1500,
          graceMs: 300,
        });

        const reply = yield* session.request(1, "tools/call", {
          name: "run",
          arguments: { args: ["wait-group", dir], cwd: dir },
        });
        assert.isUndefined(reply.error);
        assert.strictEqual(reply.result!.isError, true);
        const text = (reply.result!.content as Array<{ type: string; text: string }>)
          .map((b) => b.text)
          .join("\n");
        assert.include(text, "started-wait");
        assert.include(text, "leaf ended this command after 1.5 s");

        const leaderPid = yield* waitForPidFile(path.join(dir, "leader.pid"));
        const grandchildPid = yield* waitForPidFile(path.join(dir, "grandchild.pid"));
        // Verify the entire process group is gone.
        let bothDead = false;
        for (let i = 0; i < 40; i++) {
          if (
            !(yield* proc.pidAlive(leaderPid)) &&
            !(yield* proc.pidAlive(grandchildPid))
          ) {
            bothDead = true;
            break;
          }
          yield* Effect.sleep("25 millis");
        }
        assert.isTrue(bothDead);

        yield* session.closeStdin();
        yield* session.handle.exitStatus;
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );
});
