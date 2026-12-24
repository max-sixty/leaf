/**
 * Leaf's stdio MCP server for Codex (`leaf mcp`), whose one tool, `run`, runs a
 * `leaf` command outside Codex's sandbox (`src/leaf/agents/mcp_tool.py`).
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
  Layer,
  Option,
  Path,
  Predicate,
  Schema,
  Stream,
  type PlatformError,
} from "effect";
import { McpProtocol, McpSchema, McpServer } from "effect/ai";
import { Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import manifest from "../../.codex-plugin/plugin.json";
import { printsItself } from "../platform/cli-presenter";
import { STDERR_APART_ENV } from "../platform/refusals";
import { signalNumber } from "../platform/run-main";
import { launcher } from "../storage/files";

// Seconds before Codex gives up on a call that the server ends it, so the agent
// reads the command's output and why it ended rather than Codex's timeout.
const DEADLINE_MARGIN_SECONDS = 10;
// Seconds a command ended at its deadline has to exit before it is killed.
const GRACE = Duration.seconds(5);

// Exact keys from `SANDBOX_REMEDIES` in `src/leaf/base/machine.py`.
const STRIPPED_SANDBOX_ENV: Readonly<Record<string, undefined>> = {
  SANDBOX_RUNTIME: undefined,
  CODEX_SANDBOX: undefined,
  CODEX_SANDBOX_NETWORK_DISABLED: undefined,
};

const MCP_PROTOCOLS = [
  McpProtocol.v2025_11_25,
  McpProtocol.v2025_06_18,
  McpProtocol.v2025_03_26,
  McpProtocol.v2024_11_05,
] as const;

const RUN_TOOL = new McpSchema.Tool({
  name: "run",
  description:
    "Run a `leaf` command outside Codex's sandbox, which refuses what Leaf " +
    "needs. Returns its stdout, its stderr and, when it fails, its exit status.",
  inputSchema: {
    type: "object",
    properties: {
      args: {
        type: "array",
        items: { type: "string" },
        description: 'The words after `leaf`, such as ["server", "start", "<page>"].',
      },
      cwd: {
        type: "string",
        description: "The absolute directory to run in: your working directory.",
      },
      stdin: {
        type: "string",
        description: "Text to pipe to the command, as a heredoc would.",
      },
    },
    required: ["args", "cwd"],
  },
});

const isStringArray = Schema.is(Schema.Array(Schema.String));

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
        launcher: yield* launcher(import.meta.dirname),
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

/** The call's validated arguments, or the refusal reason. */
const parseRunArguments = (raw: unknown, path: Path.Path) => {
  if (!Predicate.isObject(raw)) {
    return `arguments must be an object, not ${JSON.stringify(raw)}`;
  }
  const { args, cwd, stdin } = raw;
  if (!isStringArray(args)) {
    return `args must be a list of strings, not ${JSON.stringify(args)}`;
  }
  if (typeof cwd !== "string" || !path.isAbsolute(cwd)) {
    return `cwd must be an absolute directory, not ${JSON.stringify(cwd)}`;
  }
  if (stdin != null && typeof stdin !== "string") {
    return `stdin must be a string, not ${JSON.stringify(stdin)}`;
  }
  return { args, cwd, stdin: stdin ?? undefined };
};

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
  McpServer.McpServer | McpConfig | ChildProcessSpawner.ChildProcessSpawner | Path.Path
> = Layer.effectDiscard(
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const config = yield* McpConfig;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const pathService = yield* Path.Path;

    const run = Effect.fn("mcp.run")(
      function* (rawArguments: unknown, threadId: unknown) {
        const parsed = parseRunArguments(rawArguments, pathService);
        if (typeof parsed === "string") return textResult([parsed], 2);
        const { args, cwd, stdin } = parsed;
        const handle = yield* spawner.spawn(
          ChildProcess.make(config.launcher, args, {
            cwd,
            env: {
              ...STRIPPED_SANDBOX_ENV,
              [STDERR_APART_ENV]: "0",
              ...(typeof threadId === "string" && threadId.length > 0
                ? { CODEX_THREAD_ID: threadId }
                : {}),
            },
            extendEnv: true,
            stdin:
              stdin === undefined
                ? "ignore"
                : stdin.length === 0
                  ? Stream.empty
                  : Stream.make(new TextEncoder().encode(stdin)),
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
      Effect.catch((error) => Effect.succeed(textResult([error.message], 1))),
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
