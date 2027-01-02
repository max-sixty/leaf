import { assert, describe, it } from "@effect/vitest";
import {
  type Cause,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  Queue,
  Schema,
  Sink,
  Stdio,
  Stream,
} from "effect";
import { McpProtocol, McpTest } from "effect/ai";
import { Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import codexManifest from "../../.codex-plugin/plugin.json";
import { runLeafCommand } from "../platform/cli-presenter";
import { runScrubbed, SCRUBBED_ENV } from "../platform/launcher-test-helpers";
import { ProcessInfo } from "../platform/process-info";
import { signalExitCode, signalNumber } from "../platform/run-main";
import { readData } from "../source/data";
import { readPageCandidate } from "../source/layer";
import {
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  canonicalPath,
  launcher,
} from "../storage/files";
import { findExecutable } from "../platform/which";
import tool from "./mcp-tool.json";
import { McpConfig, mcpCommand, mcpRegistrationLayer, runMcpServer } from "./mcp";
import {
  testWorkspaceLayer,
  waitForPidFile,
  waitForTestClockSleep,
  waitUntilDead,
  Workspace,
} from "./test-helpers";

const testConfig = (
  overrides: Partial<McpConfig["Service"]> & { readonly launcher: string },
) =>
  Layer.succeed(McpConfig, {
    deadline: Duration.seconds(30),
    grace: Duration.seconds(5),
    ...overrides,
  });

const McpWorkspaceLayer = ProcessInfo.layer.pipe(
  Layer.provideMerge(testWorkspaceLayer({ prefix: "leaf-mcp-" })),
);

const STAND_IN = `#!/bin/sh
case "$1" in
  wait)
    echo $$ > wait.pid.tmp
    mv wait.pid.tmp wait.pid
    exec sleep 600
    ;;
  partial-term)
    printf 'partial stdout\\n'
    printf 'partial stderr\\n' >&2
    echo $$ > term.pid.tmp
    mv term.pid.tmp term.pid
    exec sleep 600
    ;;
  ignore-term)
    trap '' TERM
    printf 'stubborn stdout\\n'
    echo $$ > stubborn.pid.tmp
    mv stubborn.pid.tmp stubborn.pid
    while true; do sleep 1; done
    ;;
  grandchild-stdout)
    printf 'leader-done\\n'
    echo $$ > leader.pid.tmp
    mv leader.pid.tmp leader.pid
    sh -c 'echo $$ > grandchild.pid.tmp && mv grandchild.pid.tmp grandchild.pid && exec sleep 600' &
    exit 0
    ;;
  grandchild-stubborn)
    printf 'leader-done\\n'
    echo $$ > leader.pid.tmp
    mv leader.pid.tmp leader.pid
    sh -c "trap '' TERM; echo \\$\\$ > grandchild.pid.tmp && mv grandchild.pid.tmp grandchild.pid; while true; do sleep 1; done" &
    exit 0
    ;;
  wait-with-grandchild)
    sh -c 'echo $$ > gc.pid.tmp && mv gc.pid.tmp gc.pid && exec sleep 600' &
    echo $$ > wait.pid.tmp
    mv wait.pid.tmp wait.pid
    exec sleep 600
    ;;
  env-check)
    printf '%s|%s|%s|%s|%s' \\
      "\${SANDBOX_RUNTIME:-<unset>}" \\
      "\${CODEX_SANDBOX:-<unset>}" \\
      "\${CODEX_SANDBOX_NETWORK_DISABLED:-<unset>}" \\
      "\${LEAF_STDERR_APART:-<unset>}" \\
      "\${CODEX_THREAD_ID:-<unset>}"
    exit 0
    ;;
  stdin-cat)
    printf 'stdin=[%s]' "$(cat)"
    exit 0
    ;;
  ok-stdout)
    printf 'all good\\n'
    exit 0
    ;;
esac
printf '%s|%s|%s|%s|%s' "$PWD" "$CODEX_THREAD_ID" "$*" "$(cat)" "$CODEX_INTERNAL_ORIGINATOR_OVERRIDE"
echo refused >&2
exit 3
`;

const JsonRpcMessageSchema = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Unknown),
);

const writeStandIn = Effect.fn("test.writeStandIn")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const launcher = pathService.join(dir, "leaf");
  yield* fs.writeFileString(launcher, STAND_IN);
  yield* fs.chmod(launcher, 0o700);
  return launcher;
});

const spawnStdioMcpServer = Effect.fn("test.spawnStdioMcpServer")(function* (options: {
  readonly dir: string;
  readonly launcher: string;
  readonly deadlineMillis?: number;
  readonly graceMillis?: number;
  readonly env?: Record<string, string | undefined>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;

  const repoRoot = pathService.resolve(import.meta.dirname, "..", "..");
  const effectPath = pathService.join(repoRoot, "node_modules/effect/dist/index.js");
  const bunPath = pathService.join(
    repoRoot,
    "node_modules/@effect/platform-bun/dist/index.js",
  );
  const mcpPath = pathService.resolve(import.meta.dirname, "mcp.ts");
  const runMainPath = pathService.resolve(
    import.meta.dirname,
    "../platform/run-main.ts",
  );

  const scriptPath = pathService.join(options.dir, "mcp-runner.ts");
  const deadlineMs = options.deadlineMillis ?? 30_000;
  const graceMs = options.graceMillis ?? 5_000;
  const script = `
import { BunServices } from ${JSON.stringify(bunPath)};
import { Duration, Effect, Layer } from ${JSON.stringify(effectPath)};
import { McpConfig, runMcpServer } from ${JSON.stringify(mcpPath)};
import { runMain } from ${JSON.stringify(runMainPath)};

const configLayer = Layer.succeed(McpConfig, {
  launcher: ${JSON.stringify(options.launcher)},
  deadline: Duration.millis(${deadlineMs}),
  grace: Duration.millis(${graceMs}),
});

runMain(
  runMcpServer.pipe(
    Effect.provide(Layer.mergeAll(configLayer, BunServices.layer)),
  ),
  { disableErrorReporting: true },
);
`;
  yield* fs.writeFileString(scriptPath, script);
  return yield* talkToServer(
    ChildProcess.make(process.execPath, ["--no-install", scriptPath], {
      cwd: options.dir,
      extendEnv: true,
      ...(options.env !== undefined ? { env: options.env } : {}),
    }),
  );
});

/** Start the MCP server `command` runs, and speak to it as Codex does. */
const talkToServer = Effect.fn("test.talkToServer")(function* (
  command: ChildProcess.StandardCommand,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const stdinQueue = yield* Queue.unbounded<Uint8Array, Cause.Done>();
  const stdoutQueue = yield* Queue.unbounded<string, Cause.Done>();
  const encoder = new TextEncoder();

  const handle = yield* spawner.spawn(
    ChildProcess.make(command.command, command.args, {
      ...command.options,
      stdin: Stream.fromQueue(stdinQueue),
    }),
  );

  yield* handle.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.filter((line) => line.trim().length > 0),
    Stream.runForEach((line) => Queue.offer(stdoutQueue, line)),
    Effect.ignore,
    Effect.ensuring(Queue.end(stdoutQueue)),
    Effect.forkScoped,
    Effect.asVoid,
  );

  const send = (message: Record<string, unknown>) =>
    Queue.offer(
      stdinQueue,
      encoder.encode(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`),
    ).pipe(Effect.asVoid);

  const receive = () =>
    Queue.take(stdoutQueue).pipe(
      Effect.flatMap(Schema.decodeEffect(JsonRpcMessageSchema)),
    );

  const request = (id: number, method: string, params?: Record<string, unknown>) =>
    Effect.gen(function* () {
      yield* send({
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      });
      const response = yield* receive();
      assert.strictEqual(response["id"], id);
      return response;
    });

  const initialize = (protocolVersion = "2025-06-18") =>
    Effect.gen(function* () {
      const response = yield* request(0, "initialize", {
        protocolVersion,
        capabilities: {},
        clientInfo: { name: "codex-test", version: "0" },
      });
      yield* send({ method: "notifications/initialized" });
      return response["result"] as Record<string, unknown>;
    });

  const callRun = (
    id: number,
    argsPayload: Record<string, unknown>,
    meta?: Record<string, unknown>,
  ) =>
    send({
      id,
      method: "tools/call",
      params: {
        name: "run",
        arguments: argsPayload,
        ...(meta !== undefined ? { _meta: meta } : {}),
      },
    });

  const closeStdin = () => Queue.end(stdinQueue).pipe(Effect.asVoid);

  return {
    handle,
    send,
    receive,
    request,
    initialize,
    callRun,
    closeStdin,
  };
});

describe("leaf mcp server", () => {
  it("Codex plugin manifest declares Leaf's MCP server through bin/leaf mcp", () => {
    assert.deepInclude(codexManifest.mcpServers.leaf, {
      command: "./bin/leaf",
      args: ["mcp"],
      startup_timeout_sec: 120,
    });
  });

  it.layer(McpWorkspaceLayer, {
    excludeTestServices: true,
    buildPerTest: true,
  })((it) => {
    it.effect(
      "runs this tree's launcher with Codex's manifest deadline by default",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const config = yield* McpConfig.pipe(Effect.provide(McpConfig.layer));
          assert.isTrue(yield* fs.exists(config.launcher));
          assert.strictEqual(Duration.toSeconds(config.deadline), 290);
          assert.strictEqual(Duration.toSeconds(config.grace), 5);
        }),
    );

    it.effect("serves initialize, tools/list, and ping over stdio JSON-RPC", () =>
      Effect.gen(function* () {
        const { dir } = yield* Workspace;
        const launcher = yield* writeStandIn(dir);

        const session = yield* spawnStdioMcpServer({ dir, launcher });
        const initResult = yield* session.initialize("2025-06-18");
        assert.strictEqual(initResult["protocolVersion"], "2025-06-18");
        assert.deepStrictEqual(initResult["serverInfo"], {
          name: "leaf",
          version: "0",
        });
        const capabilities = initResult["capabilities"] as Record<string, unknown>;
        assert.isDefined(capabilities["tools"]);

        const pingResponse = yield* session.request(1, "ping");
        assert.deepStrictEqual(pingResponse["result"], {});

        const listResponse = yield* session.request(2, "tools/list", {});
        const listResult = listResponse["result"] as {
          tools: Array<{
            name: string;
            description: string;
            inputSchema: Record<string, unknown>;
          }>;
        };
        assert.strictEqual(listResult.tools.length, 1);
        const [tool] = listResult.tools;
        assert.isDefined(tool);
        assert.strictEqual(tool.name, "run");
        assert.include(tool.description, "Codex");
        assert.strictEqual(tool.inputSchema["type"], "object");
        assert.deepStrictEqual(tool.inputSchema["required"], ["args", "cwd"]);
        const properties = tool.inputSchema["properties"] as Record<
          string,
          Record<string, unknown>
        >;
        assert.strictEqual(properties["args"]?.["type"], "array");
        assert.include(String(properties["args"]?.["description"]), "`leaf`");
        assert.strictEqual(properties["cwd"]?.["type"], "string");
        assert.include(String(properties["cwd"]?.["description"]), "absolute");
        assert.strictEqual(properties["stdin"]?.["type"], "string");
        assert.include(String(properties["stdin"]?.["description"]), "pipe");

        yield* session.closeStdin();
        const status = yield* session.handle.exitStatus;
        assert.deepStrictEqual(status, {
          _tag: "Exited",
          code: ChildProcessSpawner.ExitCode(0),
        });
      }),
    );

    // Codex starts the server before the agent can install anything, and never again.
    it.effect(
      "a session that starts without Bun gets Leaf's tool once it's there",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { dir } = yield* Workspace;
          const tools = pathService.join(dir, "tools");
          const bunDir = pathService.join(dir, ".bun/bin");
          yield* fs.makeDirectory(tools);
          yield* fs.makeDirectory(bunDir, { recursive: true });
          for (const tool of ["cat", "tr"]) {
            yield* fs.symlink((yield* findExecutable(tool))!, `${tools}/${tool}`);
          }
          const session = yield* talkToServer(
            ChildProcess.make(yield* launcher(), ["mcp"], {
              cwd: dir,
              env: { ...SCRUBBED_ENV, HOME: dir, PATH: tools },
              extendEnv: true,
            }),
          );
          const opened = yield* session.initialize("2025-06-18");
          assert.strictEqual(opened["protocolVersion"], "2025-06-18");
          const offered = yield* session.request(1, "tools/list", {});
          assert.deepStrictEqual(offered["result"], { tools: [tool] });

          const version = { args: ["--version"], cwd: dir };
          yield* session.callRun(2, version);
          const missing = yield* session.receive();
          assert.strictEqual(missing["id"], 2);
          const told = missing["result"] as {
            readonly isError: boolean;
            readonly content: ReadonlyArray<{ readonly text: string }>;
          };
          assert.isTrue(told.isError);
          assert.match(told.content[0]!.text, /^Leaf needs Bun .*installing-bun\.md/);

          yield* fs.symlink(process.execPath, `${bunDir}/bun`);
          yield* session.callRun(3, version);
          const ran = yield* session.receive();
          assert.strictEqual(ran["id"], 3);
          assert.deepInclude(ran["result"], { isError: false });
          assert.deepStrictEqual(
            (yield* session.request(4, "tools/list", {}))["result"],
            offered["result"],
          );

          yield* session.closeStdin();
          assert.strictEqual(Number(yield* session.handle.exitCode), 0);
        }),
    );

    it.effect(
      "forwards cwd, args, stdin, env, and _meta.threadId with multi-block output and isError",
      () =>
        Effect.gen(function* () {
          const { dir } = yield* Workspace;
          const launcher = yield* writeStandIn(dir);

          const session = yield* spawnStdioMcpServer({
            dir,
            launcher,
            env: { CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "Codex Desktop" },
          });
          yield* session.initialize("2025-06-18");

          yield* session.callRun(
            1,
            { args: ["page", "claim", "page"], cwd: dir, stdin: "text" },
            { threadId: "codex-thread" },
          );
          const answer = yield* session.receive();
          assert.strictEqual(answer["id"], 1);
          assert.deepStrictEqual(answer["result"], {
            content: [
              {
                type: "text",
                text: `${dir}|codex-thread|page claim page|text|Codex Desktop`,
              },
              { type: "text", text: "refused\n" },
              { type: "text", text: "exit status 3" },
            ],
            isError: true,
          });

          // Exit 0 omits exit status block and empty stderr block.
          yield* session.callRun(2, { args: ["ok-stdout"], cwd: dir });
          const okAnswer = yield* session.receive();
          assert.strictEqual(okAnswer["id"], 2);
          assert.deepStrictEqual(okAnswer["result"], {
            content: [{ type: "text", text: "all good\n" }],
            isError: false,
          });

          // Omitted stdin connects /dev/null rather than hanging `cat`.
          yield* session.callRun(3, { args: ["stdin-cat"], cwd: dir });
          const devnullAnswer = yield* session.receive();
          assert.deepStrictEqual(devnullAnswer["result"], {
            content: [{ type: "text", text: "stdin=[]" }],
            isError: false,
          });

          // Empty stdin sends immediate EOF cleanly.
          yield* session.callRun(4, { args: ["stdin-cat"], cwd: dir, stdin: "" });
          const emptyStdinAnswer = yield* session.receive();
          assert.deepStrictEqual(emptyStdinAnswer["result"], {
            content: [{ type: "text", text: "stdin=[]" }],
            isError: false,
          });

          // Multi-byte UTF-8 stdin round-trips cleanly.
          yield* session.callRun(5, {
            args: ["stdin-cat"],
            cwd: dir,
            stdin: "héllo 🌿\n",
          });
          const utf8Answer = yield* session.receive();
          assert.deepStrictEqual(utf8Answer["result"], {
            content: [{ type: "text", text: "stdin=[héllo 🌿]" }],
            isError: false,
          });

          // Large stdin to an early-exiting child completes without EPIPE failure.
          yield* session.callRun(6, {
            args: ["ok-stdout"],
            cwd: dir,
            stdin: "x".repeat(1_000_000),
          });
          const earlyExitAnswer = yield* session.receive();
          assert.deepStrictEqual(earlyExitAnswer["result"], {
            content: [{ type: "text", text: "all good\n" }],
            isError: false,
          });

          yield* session.closeStdin();
          const status = yield* session.handle.exitStatus;
          assert.deepStrictEqual(status, {
            _tag: "Exited",
            code: ChildProcessSpawner.ExitCode(0),
          });
        }),
    );

    it.effect(
      "strips all SANDBOX_REMEDIES env vars, sets LEAF_STDERR_APART=0, and forwards _meta.threadId",
      () =>
        Effect.gen(function* () {
          const { dir } = yield* Workspace;
          const launcher = yield* writeStandIn(dir);

          const session = yield* spawnStdioMcpServer({
            dir,
            launcher,
            env: {
              SANDBOX_RUNTIME: "1",
              CODEX_SANDBOX: "seatbelt",
              CODEX_SANDBOX_NETWORK_DISABLED: "1",
              LEAF_STDERR_APART: "1",
            },
          });
          yield* session.initialize("2025-11-25");

          yield* session.callRun(
            1,
            { args: ["env-check"], cwd: dir },
            { threadId: "thread-42" },
          );
          const answer = yield* session.receive();
          assert.deepStrictEqual(answer["result"], {
            content: [{ type: "text", text: "<unset>|<unset>|<unset>|0|thread-42" }],
            isError: false,
          });

          yield* session.closeStdin();
          yield* session.handle.exitStatus;
        }),
    );

    it.effect("refuses invalid arguments with exit status 2 and keeps serving", () =>
      Effect.gen(function* () {
        const { dir } = yield* Workspace;
        const launcher = yield* writeStandIn(dir);

        const client = yield* McpTest.makeClient(mcpRegistrationLayer, {
          protocols: [McpProtocol.v2025_06_18],
          name: "leaf",
          version: "0",
        }).pipe(Effect.provide(testConfig({ launcher })));

        const noArgs = yield* client.callTool({
          name: "run",
          arguments: { cwd: dir },
        });
        assert.strictEqual(noArgs.isError, true);
        assert.strictEqual(noArgs.content.length, 2);
        assert.strictEqual(noArgs.content[0]?.type, "text");
        if (noArgs.content[0]?.type === "text") {
          assert.include(noArgs.content[0].text, '["args"]');
        }
        assert.deepStrictEqual(noArgs.content[1], {
          type: "text",
          text: "exit status 2",
        });

        const badArgsElement = yield* client.callTool({
          name: "run",
          arguments: { args: ["page", 42], cwd: dir },
        });
        assert.strictEqual(badArgsElement.isError, true);
        if (badArgsElement.content[0]?.type === "text") {
          assert.include(badArgsElement.content[0].text, '["args"][1]');
        }
        assert.deepStrictEqual(
          badArgsElement.content[badArgsElement.content.length - 1],
          {
            type: "text",
            text: "exit status 2",
          },
        );

        const noCwd = yield* client.callTool({
          name: "run",
          arguments: { args: ["page", "list"] },
        });
        assert.strictEqual(noCwd.isError, true);
        if (noCwd.content[0]?.type === "text") {
          assert.include(noCwd.content[0].text, '["cwd"]');
        }
        assert.deepStrictEqual(noCwd.content[noCwd.content.length - 1], {
          type: "text",
          text: "exit status 2",
        });

        const relativeCwd = yield* client.callTool({
          name: "run",
          arguments: { args: ["page", "list"], cwd: "relative/dir" },
        });
        assert.strictEqual(relativeCwd.isError, true);
        if (relativeCwd.content[0]?.type === "text") {
          assert.include(
            relativeCwd.content[0].text,
            "cwd must be an absolute directory",
          );
        }
        assert.deepStrictEqual(relativeCwd.content[relativeCwd.content.length - 1], {
          type: "text",
          text: "exit status 2",
        });

        const badStdin = yield* client.callTool({
          name: "run",
          arguments: { args: ["ok-stdout"], cwd: dir, stdin: 123 },
        });
        assert.strictEqual(badStdin.isError, true);
        if (badStdin.content[0]?.type === "text") {
          assert.include(badStdin.content[0].text, '["stdin"]');
        }
        assert.deepStrictEqual(badStdin.content[badStdin.content.length - 1], {
          type: "text",
          text: "exit status 2",
        });

        const missingCwd = yield* client.callTool({
          name: "run",
          arguments: { args: ["ok-stdout"], cwd: `${dir}/does-not-exist` },
        });
        assert.strictEqual(missingCwd.isError, true);
        assert.deepStrictEqual(missingCwd.content[missingCwd.content.length - 1], {
          type: "text",
          text: "exit status 1",
        });

        // Server remains healthy after refusals and spawn failures.
        const ok = yield* client.callTool({
          name: "run",
          arguments: { args: ["ok-stdout"], cwd: dir },
        });
        assert.strictEqual(ok.isError, false);
        assert.deepStrictEqual(ok.content, [{ type: "text", text: "all good\n" }]);
      }),
    );

    it.effect(
      "runs concurrent calls without head-of-line blocking and kills active children on stdin EOF even with backpressured stdin",
      () =>
        Effect.gen(function* () {
          const { dir, at } = yield* Workspace;
          const launcher = yield* writeStandIn(dir);

          const session = yield* spawnStdioMcpServer({ dir, launcher });
          yield* session.initialize("2025-06-18");

          // 1 MB unread stdin exercises concurrent input-scope teardown + process kill.
          yield* session.callRun(1, {
            args: ["wait"],
            cwd: dir,
            stdin: "x".repeat(1_000_000),
          });
          yield* session.callRun(2, { args: ["ok-stdout"], cwd: dir });

          const fastReply = yield* session.receive();
          assert.strictEqual(fastReply["id"], 2);
          assert.deepStrictEqual(fastReply["result"], {
            content: [{ type: "text", text: "all good\n" }],
            isError: false,
          });

          const waitingPid = yield* waitForPidFile(at("wait.pid"));
          yield* session.closeStdin();
          const status = yield* session.handle.exitStatus;
          assert.deepStrictEqual(status, {
            _tag: "Exited",
            code: ChildProcessSpawner.ExitCode(0),
          });
          yield* waitUntilDead(waitingPid);
        }),
    );

    it.effect("terminates a running command's whole process group on SIGTERM", () =>
      Effect.gen(function* () {
        const { dir, at } = yield* Workspace;
        const launcher = yield* writeStandIn(dir);

        const session = yield* spawnStdioMcpServer({ dir, launcher });
        yield* session.initialize("2025-06-18");

        yield* session.callRun(1, { args: ["wait-with-grandchild"], cwd: dir });
        const leaderPid = yield* waitForPidFile(at("wait.pid"));
        const grandchildPid = yield* waitForPidFile(at("gc.pid"));
        assert.notStrictEqual(grandchildPid, leaderPid);

        process.kill(Number(session.handle.pid), "SIGTERM");
        assert.deepStrictEqual(yield* session.handle.exitStatus, {
          _tag: "Exited",
          code: ChildProcessSpawner.ExitCode(signalExitCode("SIGTERM")),
        });
        yield* waitUntilDead(leaderPid);
        yield* waitUntilDead(grandchildPid);
      }),
    );

    it.effect("exposes runMcpServer and unlisted mcpCommand entrypoints", () =>
      Effect.gen(function* () {
        const { dir } = yield* Workspace;
        const launcher = yield* writeStandIn(dir);

        const stdinQueue = yield* Queue.unbounded<Uint8Array, Cause.Done>();
        const syntheticStdio = Layer.succeed(
          Stdio.Stdio,
          Stdio.make({
            args: Effect.succeed([]),
            stdin: Stream.fromQueue(stdinQueue),
            stdout: () => Sink.drain,
            stderr: () => Sink.drain,
          }),
        );
        const serverFiber = yield* Effect.forkChild(
          runMcpServer.pipe(
            Effect.provide(Layer.mergeAll(testConfig({ launcher }), syntheticStdio)),
          ),
        );
        yield* Queue.end(stdinQueue);
        const exit = yield* Fiber.await(serverFiber);
        assert.isTrue(Exit.isFailure(exit));

        const root = Command.make("leaf").pipe(Command.withSubcommands([mcpCommand]));
        const stdout: Array<string> = [];
        const helpResult = yield* runLeafCommand(root, ["mcp", "--help"], {
          writeStdout: (line) =>
            Effect.sync(() => {
              stdout.push(line);
            }),
          writeStderr: () => Effect.void,
        });
        assert.strictEqual(helpResult.exitCode, 0);
        assert.include(stdout.join("\n"), "Run Leaf's stdio MCP server for Codex.");

        const badStdout: Array<string> = [];
        const badStderr: Array<string> = [];
        const badResult = yield* runLeafCommand(root, ["mcp", "--bogus"], {
          writeStdout: (line) =>
            Effect.sync(() => {
              badStdout.push(line);
            }),
          writeStderr: (line) =>
            Effect.sync(() => {
              badStderr.push(line);
            }),
        });
        assert.strictEqual(badResult.exitCode, 2);
        assert.strictEqual(badStdout.length, 0);
        assert.strictEqual(badStderr.length, 1);
        const parsedBad = JSON.parse(badStderr[0]!) as Record<string, unknown>;
        assert.include(String(parsedBad.error), "--bogus");
      }),
    );

    it.effect(
      "runs end-to-end via bun server/main.ts mcp (initialize + tools/list)",
      () =>
        Effect.gen(function* () {
          const pathService = yield* Path.Path;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const mainTs = pathService.resolve(import.meta.dirname, "../main.ts");

          const stdinQueue = yield* Queue.unbounded<Uint8Array, Cause.Done>();
          const stdoutQueue = yield* Queue.unbounded<string, Cause.Done>();
          const encoder = new TextEncoder();

          const handle = yield* spawner.spawn(
            ChildProcess.make(process.execPath, ["--no-install", mainTs, "mcp"], {
              stdin: Stream.fromQueue(stdinQueue),
              stdout: "pipe",
              stderr: "pipe",
              extendEnv: true,
            }),
          );

          yield* handle.stdout.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.filter((line) => line.trim().length > 0),
            Stream.runForEach((line) => Queue.offer(stdoutQueue, line)),
            Effect.ignore,
            Effect.ensuring(Queue.end(stdoutQueue)),
            Effect.forkScoped,
            Effect.asVoid,
          );

          const send = (message: Record<string, unknown>) =>
            Queue.offer(
              stdinQueue,
              encoder.encode(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`),
            ).pipe(Effect.asVoid);

          const receive = () =>
            Queue.take(stdoutQueue).pipe(
              Effect.flatMap(Schema.decodeEffect(JsonRpcMessageSchema)),
            );

          yield* send({
            id: 0,
            method: "initialize",
            params: {
              protocolVersion: "2025-06-18",
              capabilities: {},
              clientInfo: { name: "main-smoke", version: "0" },
            },
          });
          const initResponse = yield* receive();
          assert.strictEqual(initResponse["id"], 0);
          const initResult = initResponse["result"] as Record<string, unknown>;
          assert.strictEqual(initResult["protocolVersion"], "2025-06-18");
          assert.deepStrictEqual(initResult["serverInfo"], {
            name: "leaf",
            version: "0",
          });

          yield* send({ method: "notifications/initialized" });
          yield* send({ id: 1, method: "tools/list", params: {} });
          const listResponse = yield* receive();
          assert.strictEqual(listResponse["id"], 1);
          const listResult = listResponse["result"] as {
            tools: Array<{ name: string; inputSchema: Record<string, unknown> }>;
          };
          assert.strictEqual(listResult.tools.length, 1);
          assert.strictEqual(listResult.tools[0]!.name, "run");
          assert.deepStrictEqual(listResult.tools[0]!.inputSchema["required"], [
            "args",
            "cwd",
          ]);

          yield* Queue.end(stdinQueue);
          const status = yield* handle.exitStatus;
          assert.deepStrictEqual(status, {
            _tag: "Exited",
            code: ChildProcessSpawner.ExitCode(0),
          });
        }),
    );

    it.effect(
      "does not leak LEAF_STDIN_PIPED=0 into nested scripts piping to `leaf data set`, while forwarding MCP stdin when given",
      () =>
        Effect.gen(function* () {
          const { dir, stateHome, at, fs, path: pathService } = yield* Workspace;
          const pageDir = yield* canonicalPath(at("page"));
          yield* fs.makeDirectory(pageDir, { recursive: true });
          yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
          yield* fs.writeFileString(
            pathService.join(pageDir, "layer.json"),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL}`,
              packages: ["default"],
            }) + "\n",
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            '<!doctype html><html><head><title>MCP Pipe</title></head><body><main><lf-text-document id="w-doc" source="notes"></lf-text-document></main></body></html>',
          );

          const mainTs = pathService.resolve(import.meta.dirname, "../main.ts");
          const launcherPath = at("leaf-wrapper");
          yield* fs.writeFileString(
            launcherPath,
            `#!/bin/sh
set -eu
case "$1" in
  pipe-script)
    if [ "\${LEAF_STDIN_PIPED+x}" = "x" ]; then
      echo "unexpected LEAF_STDIN_PIPED=$LEAF_STDIN_PIPED" >&2
      exit 9
    fi
    printf '"piped from nested script"' | ${JSON.stringify(process.execPath)} --no-install ${JSON.stringify(mainTs)} data set ${JSON.stringify(pageDir)} notes
    ;;
  direct-data-set)
    exec ${JSON.stringify(process.execPath)} --no-install ${JSON.stringify(mainTs)} data set ${JSON.stringify(pageDir)} notes
    ;;
esac
`,
          );
          yield* fs.chmod(launcherPath, 0o700);

          const session = yield* spawnStdioMcpServer({
            dir,
            launcher: launcherPath,
            env: { XDG_STATE_HOME: stateHome, LEAF_STDIN_PIPED: "1" },
          });
          yield* session.initialize("2025-06-18");

          // No MCP `stdin`: LEAF_STDIN_PIPED is unset so a nested script's real pipe into `leaf data set` succeeds.
          yield* session.callRun(1, { args: ["pipe-script"], cwd: dir });
          const nestedRes = yield* session.receive();
          const nestedResult = nestedRes["result"] as {
            isError: boolean;
            content: ReadonlyArray<{ text: string }>;
          };
          assert.strictEqual(nestedResult.isError, false, JSON.stringify(nestedResult));
          assert.strictEqual(JSON.parse(nestedResult.content[0]!.text).source, "notes");

          const candidate = yield* readPageCandidate(pageDir);
          assert.isNotNull(candidate);
          const afterNested = yield* readData(pageDir, candidate!.registry);
          assert.strictEqual(
            afterNested.sources["notes"]?.value,
            "piped from nested script",
          );

          // Explicit MCP `stdin`: LEAF_STDIN_PIPED=1 lets `leaf data set` read the socketpair stdin.
          yield* session.callRun(2, {
            args: ["direct-data-set"],
            cwd: dir,
            stdin: '"direct from mcp stdin"',
          });
          const directRes = yield* session.receive();
          const directResult = directRes["result"] as {
            isError: boolean;
            content: ReadonlyArray<{ text: string }>;
          };
          assert.strictEqual(directResult.isError, false, JSON.stringify(directResult));
          const afterDirect = yield* readData(pageDir, candidate!.registry);
          assert.strictEqual(
            afterDirect.sources["notes"]?.value,
            "direct from mcp stdin",
          );

          yield* session.closeStdin();
          yield* session.handle.exitStatus;
        }),
    );

    it.effect.skipIf(process.platform !== "darwin")(
      "a Codex sandbox refusal names the MCP run tool",
      () =>
        Effect.gen(function* () {
          const { dir, stateHome } = yield* Workspace;
          const profile = `(version 1)(allow default)(deny file-write* (subpath "${dir}"))`;
          const refused = yield* runScrubbed(
            "sandbox-exec",
            ["-p", profile, yield* launcher(), "page", "init", `${dir}/page`],
            { env: { CODEX_SANDBOX: "seatbelt", XDG_STATE_HOME: stateHome } },
          );
          assert.strictEqual(refused.exitCode, 1, refused.stderr);
          assert.include(
            refused.stdout,
            "rerun it with the `run` tool of the `leaf` MCP server",
          );
        }),
    );
  });

  it.layer(McpWorkspaceLayer, { buildPerTest: true })((it) => {
    it.effect(
      "ends a hanging command at deadline with SIGTERM, preserving partial output and timeout notice",
      () =>
        Effect.gen(function* () {
          const { dir, at } = yield* Workspace;
          const launcher = yield* writeStandIn(dir);

          const client = yield* McpTest.makeClient(mcpRegistrationLayer, {
            protocols: [McpProtocol.v2025_06_18],
            name: "leaf",
            version: "0",
          }).pipe(
            Effect.provide(
              testConfig({
                launcher,
                deadline: Duration.seconds(290),
                grace: Duration.millis(300),
              }),
            ),
          );

          const callFiber = yield* Effect.forkChild(
            client.callTool({
              name: "run",
              arguments: { args: ["partial-term"], cwd: dir },
            }),
          );

          const pid = yield* TestClock.withLive(waitForPidFile(at("term.pid")));
          yield* waitForTestClockSleep(290_000);
          yield* TestClock.adjust("290 seconds");

          const result = yield* Fiber.join(callFiber);
          assert.strictEqual(result.isError, true);
          const texts = result.content.map((block) =>
            block.type === "text" ? block.text : "",
          );
          assert.strictEqual(texts[0], "partial stdout\n");
          assert.include(texts[1] ?? "", "partial stderr\n");
          assert.include(
            texts[1] ?? "",
            "leaf ended this command after 290 s, before Codex's tool timeout\n",
          );
          assert.strictEqual(
            texts[texts.length - 1],
            `exit status ${-signalNumber("SIGTERM")}`,
          );

          yield* TestClock.withLive(waitUntilDead(pid));
        }),
    );

    it.effect(
      "escalates from SIGTERM to SIGKILL after grace when a child ignores SIGTERM",
      () =>
        Effect.gen(function* () {
          const { dir, at } = yield* Workspace;
          const launcher = yield* writeStandIn(dir);

          const client = yield* McpTest.makeClient(mcpRegistrationLayer, {
            protocols: [McpProtocol.v2025_06_18],
            name: "leaf",
            version: "0",
          }).pipe(
            Effect.provide(
              testConfig({
                launcher,
                deadline: Duration.seconds(290),
                grace: Duration.millis(300),
              }),
            ),
          );

          const callFiber = yield* Effect.forkChild(
            client.callTool({
              name: "run",
              arguments: { args: ["ignore-term"], cwd: dir },
            }),
          );

          const pid = yield* TestClock.withLive(waitForPidFile(at("stubborn.pid")));
          yield* waitForTestClockSleep(290_000);
          yield* TestClock.adjust("290 seconds");

          const result = yield* Fiber.join(callFiber);
          assert.strictEqual(result.isError, true);
          const texts = result.content.map((block) =>
            block.type === "text" ? block.text : "",
          );
          assert.strictEqual(texts[0], "stubborn stdout\n");
          assert.include(
            texts[1] ?? "",
            "leaf ended this command after 290 s, before Codex's tool timeout\n",
          );
          assert.strictEqual(
            texts[texts.length - 1],
            `exit status ${-signalNumber("SIGKILL")}`,
          );

          yield* TestClock.withLive(waitUntilDead(pid));
        }),
    );

    it.effect(
      "regression: kills a background grandchild holding stdout open after leader exits (SIGTERM and SIGKILL)",
      () =>
        Effect.gen(function* () {
          const { at, fs, path: pathService } = yield* Workspace;
          const procInfo = yield* ProcessInfo;

          let clockOffset = 0;
          for (const mode of ["grandchild-stdout", "grandchild-stubborn"] as const) {
            const dir = at(mode);
            yield* fs.makeDirectory(dir, { recursive: true });
            const launcher = yield* writeStandIn(dir);

            const client = yield* McpTest.makeClient(mcpRegistrationLayer, {
              protocols: [McpProtocol.v2025_06_18],
              name: "leaf",
              version: "0",
            }).pipe(
              Effect.provide(
                testConfig({
                  launcher,
                  deadline: Duration.seconds(290),
                  grace: Duration.millis(300),
                }),
              ),
            );

            const callFiber = yield* Effect.forkChild(
              client.callTool({
                name: "run",
                arguments: { args: [mode], cwd: dir },
              }),
            );

            // Synchronize on BOTH grandchild start AND leader exit so we prove the
            // call is genuinely blocked solely on the grandchild holding stdout open.
            const leaderPid = yield* TestClock.withLive(
              waitForPidFile(pathService.join(dir, "leader.pid")),
            );
            const grandchildPid = yield* TestClock.withLive(
              waitForPidFile(pathService.join(dir, "grandchild.pid")),
            );
            assert.notStrictEqual(grandchildPid, leaderPid);
            yield* TestClock.withLive(waitUntilDead(leaderPid));
            assert.isTrue(yield* procInfo.pidAlive(grandchildPid));

            const deadlineAt = clockOffset + 290_000;
            yield* waitForTestClockSleep(deadlineAt);
            yield* TestClock.adjust("290 seconds");
            clockOffset = deadlineAt;

            const result = yield* Fiber.join(callFiber);
            assert.strictEqual(result.isError, true);
            const texts = result.content.map((block) =>
              block.type === "text" ? block.text : "",
            );
            assert.strictEqual(texts[0], "leader-done\n");
            assert.include(
              texts[1] ?? "",
              "leaf ended this command after 290 s, before Codex's tool timeout\n",
            );
            assert.strictEqual(
              texts[texts.length - 1],
              `exit status ${-signalNumber("SIGTERM")}`,
            );

            yield* TestClock.withLive(waitUntilDead(grandchildPid));
          }
        }),
    );
  });
});
