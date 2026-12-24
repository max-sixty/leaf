/**
 * Trial of Effect 4.2.1 `effect/ai/McpServer.layerStdio` with `McpProtocol`
 * and `McpServer.toolkit` implementing Leaf's Codex `run` tool
 * (`src/leaf/agents/mcp_tool.py`).
 *
 * Preserves:
 * - Sandbox variable stripping (`SANDBOX_RUNTIME`, `CODEX_SANDBOX`,
 *   `CODEX_SANDBOX_NETWORK_DISABLED`) and `LEAF_STDERR_APART=0`.
 * - Per-call `_meta.threadId` -> `CODEX_THREAD_ID` propagation via
 *   `McpSchema.McpRequestContext.requestMetadata`.
 * - Concurrent calls without blocking one another.
 * - Per-call process-group teardown (`detached: true` + `Effect.scoped` +
 *   `onStdinEnd: "interrupt"`) when stdin closes or the call hits its deadline.
 * - Deadline timeout sending `SIGTERM`, waiting `grace`, then escalating to
 *   `SIGKILL` while retaining any partial stdout/stderr already printed.
 *
 * Observed Gate 0B `effect/ai/McpServer` findings:
 * 1. `McpServer.toolkit` supports custom multi-block `content` mapping ONLY
 *    for successes (`options.content`). Declared failures (`isError: true`)
 *    bypass `options.content` and emit a single text block (`error.message`
 *    when `error instanceof Error`). If exact multi-block `isError: true`
 *    parity (`[stdout, stderr, "exit status N"]`) is needed, `McpServer.addTool`
 *    or `McpServer.toolSource` must be used instead of `McpServer.toolkit`.
 * 2. `McpProtocol.v2025_06_18` validates `initialize.params.clientInfo`
 *    (`{ name, version }`) per MCP spec; tests omitting `clientInfo` fail
 *    parameter decoding (real Codex supplies `clientInfo`).
 * 3. `McpServer.layerStdio({ onStdinEnd: "interrupt" })` cleanly interrupts
 *    all in-flight tool fibers on stdin EOF, closing their `ChildProcess`
 *    scopes and terminating child process groups automatically.
 */
import { BunServices } from "@effect/platform-bun";
import {
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Path,
  Predicate,
  Ref,
  Schema,
  Stream,
} from "effect";
import { McpProtocol, McpSchema, McpServer, Tool, Toolkit } from "effect/ai";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { runMain } from "./run-main";

export const SANDBOX_ENV_KEYS = [
  "SANDBOX_RUNTIME",
  "CODEX_SANDBOX",
  "CODEX_SANDBOX_NETWORK_DISABLED",
] as const;

export interface LeafMcpConfigService {
  readonly launcher: string;
  readonly deadline: Duration.Input;
  readonly grace: Duration.Input;
  /** Base environment to inherit (stripped of sandbox markers). */
  readonly baseEnv: Readonly<Record<string, string | undefined>>;
}

export class LeafMcpConfig extends Context.Service<
  LeafMcpConfig,
  LeafMcpConfigService
>()("leaf/server/platform/LeafMcpConfig") {
  static readonly layer = (config: LeafMcpConfigService): Layer.Layer<LeafMcpConfig> =>
    Layer.succeed(LeafMcpConfig, config);
}

export const RunToolSuccess = Schema.Struct({
  stdout: Schema.String,
  stderr: Schema.String,
});

export class RunToolFailure extends Schema.TaggedError<
  RunToolFailure,
  { readonly brand: unique symbol }
>()("RunToolFailure", {
  stdout: Schema.String,
  stderr: Schema.String,
  exitStatus: Schema.Int,
  timedOut: Schema.Boolean,
}) {
  override get message(): string {
    const parts: Array<string> = [];
    if (this.stdout.length > 0) parts.push(this.stdout);
    if (this.stderr.length > 0) parts.push(this.stderr);
    parts.push(`exit status ${this.exitStatus}`);
    return parts.join("\n");
  }
}

export const RunTool = Tool.make("run", {
  description:
    "Run a `leaf` command outside Codex's sandbox, which refuses what Leaf " +
    "needs. Returns its stdout, its stderr and, when it fails, its exit status.",
  parameters: Schema.Struct({
    args: Schema.Array(Schema.String).annotate({
      description: 'The words after `leaf`, such as ["server", "start", "<page>"].',
    }),
    cwd: Schema.String.annotate({
      description: "The absolute directory to run in: your working directory.",
    }),
    stdin: Schema.optionalKey(Schema.String).annotate({
      description: "Text to pipe to the command, as a heredoc would.",
    }),
  }),
  success: RunToolSuccess,
  failure: RunToolFailure,
  dependencies: [McpSchema.McpRequestContext],
});

export const LeafMcpToolkit = Toolkit.make(RunTool);

const SIGNAL_NUMBERS: Readonly<Record<string, number>> = {
  SIGHUP: 1,
  SIGINT: 2,
  SIGQUIT: 3,
  SIGABRT: 6,
  SIGKILL: 9,
  SIGTERM: 15,
};

const buildChildEnv = (
  baseEnv: Readonly<Record<string, string | undefined>>,
  threadId: string | undefined,
): Record<string, string | undefined> => {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if ((SANDBOX_ENV_KEYS as ReadonlyArray<string>).includes(key)) continue;
    env[key] = value;
  }
  env.LEAF_STDERR_APART = "0";
  if (threadId !== undefined) {
    env.CODEX_THREAD_ID = threadId;
  }
  return env;
};

const readThreadId = (
  metadata: Readonly<Record<string, unknown>> | undefined,
): string | undefined => {
  if (metadata === undefined) return undefined;
  const raw = metadata.threadId;
  if (Predicate.isString(raw) && raw.length > 0) return raw;
  if (Predicate.isNumber(raw)) return String(raw);
  return undefined;
};

const collectIntoRef = (
  stream: Stream.Stream<Uint8Array, unknown>,
  ref: Ref.Ref<string>,
) =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runForEach((chunk) => Ref.update(ref, (acc) => acc + chunk)),
    Effect.ignore,
  );

export const LeafMcpHandlersLayer = LeafMcpToolkit.toLayer(
  Effect.gen(function* () {
    const config = yield* LeafMcpConfig;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const pathService = yield* Path.Path;
    const deadlineSeconds = Duration.toMillis(config.deadline) / 1000;

    return LeafMcpToolkit.of({
      run: Effect.fn("LeafMcp.run")(function* ({ args, cwd, stdin }) {
        if (!pathService.isAbsolute(cwd)) {
          return yield* new RunToolFailure({
            stdout: "",
            stderr: `cwd must be an absolute directory, not ${JSON.stringify(cwd)}`,
            exitStatus: 2,
            timedOut: false,
          });
        }

        const requestCtx = yield* McpSchema.McpRequestContext;
        const threadId = readThreadId(
          requestCtx.requestMetadata as Readonly<Record<string, unknown>> | undefined,
        );
        const env = buildChildEnv(config.baseEnv, threadId);

        const command = ChildProcess.make(config.launcher, args, {
          cwd,
          env,
          extendEnv: false,
          detached: true,
          stdin:
            stdin === undefined
              ? "ignore"
              : Stream.succeed(new TextEncoder().encode(stdin)),
          stdout: "pipe",
          stderr: "pipe",
          killSignal: "SIGTERM",
          forceKillAfter: config.grace,
        });

        return yield* Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(command).pipe(
              Effect.mapError(
                (cause) =>
                  new RunToolFailure({
                    stdout: "",
                    stderr: cause.message,
                    exitStatus: 1,
                    timedOut: false,
                  }),
              ),
            );

            const stdoutRef = yield* Ref.make("");
            const stderrRef = yield* Ref.make("");
            const stdoutFiber = yield* Effect.forkScoped(
              collectIntoRef(handle.stdout, stdoutRef),
            );
            const stderrFiber = yield* Effect.forkScoped(
              collectIntoRef(handle.stderr, stderrRef),
            );

            const maybeStatus = yield* handle.exitStatus.pipe(
              Effect.mapError(
                (cause) =>
                  new RunToolFailure({
                    stdout: "",
                    stderr: cause.message,
                    exitStatus: 1,
                    timedOut: false,
                  }),
              ),
              Effect.timeoutOption(config.deadline),
            );

            let timedOut = false;
            let exitStatus = 0;

            if (Option.isNone(maybeStatus)) {
              timedOut = true;
              yield* handle
                .kill({
                  killSignal: "SIGTERM",
                  forceKillAfter: config.grace,
                })
                .pipe(Effect.ignore);
              const finalStatus = yield* handle.exitStatus.pipe(Effect.option);
              if (Option.isSome(finalStatus)) {
                exitStatus =
                  finalStatus.value._tag === "Exited"
                    ? Number(finalStatus.value.code)
                    : -(SIGNAL_NUMBERS[finalStatus.value.signal] ?? 15);
              } else {
                exitStatus = -15;
              }
            } else {
              exitStatus =
                maybeStatus.value._tag === "Exited"
                  ? Number(maybeStatus.value.code)
                  : -(SIGNAL_NUMBERS[maybeStatus.value.signal] ?? 15);
            }

            yield* Fiber.await(stdoutFiber);
            yield* Fiber.await(stderrFiber);

            const stdout = yield* Ref.get(stdoutRef);
            let stderr = yield* Ref.get(stderrRef);
            if (timedOut) {
              stderr += `leaf ended this command after ${deadlineSeconds} s, before Codex's tool timeout\n`;
            }

            if (exitStatus !== 0) {
              return yield* new RunToolFailure({
                stdout,
                stderr,
                exitStatus,
                timedOut,
              });
            }

            return { stdout, stderr };
          }),
        );
      }),
    });
  }),
);

export const LeafMcpToolkitRegistration = McpServer.toolkit(LeafMcpToolkit, {
  content: {
    run: ({ stdout, stderr }) => {
      const blocks: Array<{ readonly type: "text"; readonly text: string }> = [];
      if (stdout.length > 0) blocks.push({ type: "text", text: stdout });
      if (stderr.length > 0) blocks.push({ type: "text", text: stderr });
      return blocks;
    },
  },
}).pipe(Layer.provide(LeafMcpHandlersLayer));

export const LEAF_MCP_PROTOCOLS = [
  McpProtocol.v2025_06_18,
  McpProtocol.v2025_11_25,
  McpProtocol.v2025_03_26,
  McpProtocol.v2024_11_05,
] as const;

export const LeafMcpStdioLayer = McpServer.layerStdio({
  name: "leaf",
  version: "0",
  protocols: LEAF_MCP_PROTOCOLS,
  registrations: LeafMcpToolkitRegistration,
  onStdinEnd: "interrupt",
});

/** Launch Leaf's stdio MCP server under `runMain` with the given configuration. */
export const runLeafMcpStdio = (config: LeafMcpConfigService): void => {
  const ServerLayer = LeafMcpStdioLayer.pipe(
    Layer.provide(LeafMcpConfig.layer(config)),
    Layer.provide(BunServices.layer),
  );
  runMain(Layer.launch(ServerLayer), { disableErrorReporting: true });
};
