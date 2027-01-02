/**
 * Leaf's stdio MCP server for Codex (`leaf mcp`), whose one tool, `run`, runs a
 * `leaf` command outside Codex's sandbox.
 *
 * Each call runs in its own process group (`ChildProcess.make` defaults to
 * `detached: true` on POSIX), ends before Codex's tool timeout so the agent
 * reads the command's output and why it ended, and unwinds when the server
 * stops. The timeout bounds output pipe draining as well as process exit, since
 * a background descendant can hold stdout or stderr open after the leader exits.
 */
import {
  Context,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Result,
  Schema,
  Stream,
  type PlatformError,
} from "effect";
import { McpProtocol, McpSchema, McpServer } from "effect/ai";
import { Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import manifest from "../../.codex-plugin/plugin.json";
import { printsItself } from "../platform/cli-presenter";
import { SANDBOX_ENV_VARS } from "../platform/env";
import { STDERR_APART_ENV, errorMessage } from "../platform/refusals";
import { signalNumber } from "../platform/run-main";
import { STDIN_PIPED_ENV } from "../platform/util";
import { launcher } from "../storage/files";

// Seconds before Codex gives up on a call that the server ends it, so the agent
// reads the command's output and why it ended rather than Codex's timeout.
const DEADLINE_MARGIN_SECONDS = 10;
// Seconds a command ended at its deadline has to exit before it is killed.
const GRACE = Duration.seconds(5);

const STRIPPED_SANDBOX_ENV: Readonly<Record<string, undefined>> = Object.fromEntries(
  SANDBOX_ENV_VARS.map((name) => [name, undefined]),
);

const MCP_PROTOCOLS = [
  McpProtocol.v2025_11_25,
  McpProtocol.v2025_06_18,
  McpProtocol.v2025_03_26,
  McpProtocol.v2024_11_05,
] as const;

const RunArgumentsSchema = Schema.Struct({
  args: Schema.Array(Schema.String).annotate({
    description: 'The words after `leaf`, such as ["server", "start", "<page>"].',
  }),
  cwd: Schema.String.annotate({
    description: "The absolute directory to run in: your working directory.",
  }),
  stdin: Schema.optionalKey(
    Schema.String.annotate({
      description: "Text to pipe to the command, as a heredoc would.",
    }),
  ),
  stdin_file: Schema.optionalKey(
    Schema.String.annotate({
      description: "Instead of stdin: a file to give the command, as `< PATH` would.",
    }),
  ),
});

const decodeRunArguments = Schema.decodeUnknownResult(RunArgumentsSchema);

const RUN_TOOL = new McpSchema.Tool({
  name: "run",
  description:
    "Run a `leaf` command outside Codex's sandbox, which refuses what Leaf " +
    "needs. Returns its stdout, its stderr and, when it fails, its exit status.",
  inputSchema: Schema.decodeUnknownSync(McpSchema.ToolJson)(
    Schema.toJsonSchemaDocument(RunArgumentsSchema).schema,
  ),
});

export class McpConfig extends Context.Service<
  McpConfig,
  {
    readonly launcher: string;
    readonly deadline: Duration.Duration;
    readonly grace: Duration.Duration;
  }
>()("leaf/server/agents/McpConfig") {
  static readonly layer = Layer.effect(
    McpConfig,
    Effect.gen(function* () {
      return McpConfig.of({
        launcher: yield* launcher(),
        deadline: Duration.seconds(
          manifest.mcpServers.leaf.tool_timeout_sec - DEADLINE_MARGIN_SECONDS,
        ),
        grace: GRACE,
      });
    }),
  );
}

const textResult = (texts: ReadonlyArray<string>, status: number) =>
  new McpSchema.CallToolResult({
    content: [...texts, status === 0 ? "" : `exit status ${status}`]
      .filter((text) => text !== "")
      .map((text) => ({ type: "text", text })),
    isError: status !== 0,
  });

const exitStatusToCode = (status: ChildProcessSpawner.ExitStatus): number =>
  status._tag === "Exited" ? Number(status.code) : -signalNumber(status.signal);

const collectStream = (
  stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>,
) => {
  const chunks: Array<Uint8Array> = [];
  const drain = stream.pipe(
    Stream.runForEach((chunk) =>
      Effect.sync(() => {
        chunks.push(chunk);
      }),
    ),
    Effect.ignore,
  );
  const read = (): string => {
    const decoder = new TextDecoder("utf-8");
    let text = "";
    for (const chunk of chunks) {
      text += decoder.decode(chunk, { stream: true });
    }
    text += decoder.decode();
    return text;
  };
  return { drain, read };
};

/** Registration layer adding the `run` tool to `McpServer`. */
export const mcpRegistrationLayer: Layer.Layer<
  never,
  never,
  | McpServer.McpServer
  | McpConfig
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | Path.Path
> = Layer.effectDiscard(
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const config = yield* McpConfig;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;

    const run = Effect.fn("mcp.run")(
      function* (rawArguments: unknown, threadId: unknown) {
        const decoded = decodeRunArguments(rawArguments);
        if (Result.isFailure(decoded)) {
          return textResult([decoded.failure.message], 2);
        }
        const { args, cwd, stdin, stdin_file } = decoded.success;
        if (!pathService.isAbsolute(cwd)) {
          return textResult(
            [`cwd must be an absolute directory, not ${JSON.stringify(cwd)}`],
            2,
          );
        }
        const input =
          stdin_file !== undefined
            ? yield* fs.readFile(pathService.resolve(cwd, stdin_file))
            : stdin === undefined
              ? undefined
              : new TextEncoder().encode(stdin);
        const handle = yield* spawner.spawn(
          ChildProcess.make(config.launcher, args, {
            cwd,
            env: {
              ...STRIPPED_SANDBOX_ENV,
              [STDERR_APART_ENV]: "0",
              [STDIN_PIPED_ENV]: input !== undefined ? "1" : undefined,
              ...(typeof threadId === "string" && threadId.length > 0
                ? { CODEX_THREAD_ID: threadId }
                : {}),
            },
            extendEnv: true,
            stdin:
              input === undefined
                ? "ignore"
                : input.length === 0
                  ? Stream.empty
                  : Stream.make(input),
            forceKillAfter: config.grace,
          }),
        );
        const stdout = collectStream(handle.stdout);
        const stderr = collectStream(handle.stderr);
        const finished = yield* Effect.all(
          [handle.exitStatus, stdout.drain, stderr.drain],
          { concurrency: "unbounded" },
        ).pipe(Effect.forkScoped({ startImmediately: true }));

        const inTime = yield* Fiber.join(finished).pipe(
          Effect.timeoutOption(config.deadline),
        );
        if (Option.isSome(inTime)) {
          // What the command intentionally left running in its group outlives it.
          yield* Effect.asVoid(handle.unref);
          return textResult(
            [stdout.read(), stderr.read()],
            exitStatusToCode(inTime.value[0]),
          );
        }
        yield* Effect.ignore(handle.kill({ forceKillAfter: config.grace }));
        // Bound pipe drain in case a descendant in its own session still holds stdout/stderr.
        yield* Fiber.join(finished).pipe(Effect.timeoutOption("1 second"));
        const notice =
          `leaf ended this command after ${Duration.toSeconds(config.deadline)} s, ` +
          "before Codex's tool timeout\n";
        // The leader may have exited 0 and left a descendant holding a pipe open.
        const status =
          exitStatusToCode(yield* handle.exitStatus) || -signalNumber("SIGTERM");
        return textResult([stdout.read(), stderr.read() + notice], status);
      },
      Effect.scoped,
      Effect.catch((error) => Effect.succeed(textResult([errorMessage(error)], 1))),
    );

    yield* server.addTool({
      tool: RUN_TOOL,
      annotations: Context.empty(),
      handle: (payload) =>
        McpSchema.McpRequestContext.use(({ requestMetadata }) =>
          run(payload, requestMetadata?.["threadId"]),
        ),
    });
  }),
);

/** Serves until stdin closes or the fiber is interrupted, ending running commands. */
export const runMcpServer = Layer.launch(
  McpServer.layerStdio({
    name: "leaf",
    version: "0",
    protocols: MCP_PROTOCOLS,
    registrations: mcpRegistrationLayer,
    onStdinEnd: "interrupt",
  }),
);

/** Hidden `leaf mcp` CLI subcommand wired into the root Leaf CLI. */
export const mcpCommand = Command.make("mcp", {}, () =>
  runMcpServer.pipe(Effect.provide(McpConfig.layer), Effect.orDie),
).pipe(
  Command.withDescription("Run Leaf's stdio MCP server for Codex."),
  Command.unlisted,
  printsItself,
);
