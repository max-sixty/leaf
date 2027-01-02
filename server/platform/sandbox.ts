/**
 * Agent-sandbox refusal detection and remedy wording.
 *
 * When a harness sandbox denies an OS operation (`EPERM` on macOS Seatbelt,
 * `EROFS` on Linux read-only bind mounts), the CLI boundary turns the OS error
 * (or a `RefusedError` caused by it) into a clean refusal naming the sandbox
 * variable and how to run Leaf outside it, instead of surfacing a raw stack
 * trace.
 */
import { Effect, type FileSystem, Path, PlatformError, Predicate } from "effect";
import * as net from "node:net";
import { SANDBOX_ENV_VARS } from "./env";
import { FileLockError } from "./file-lock";
import { pluginRoot } from "./plugin-root";
import { RefusedError, errorMessage } from "./refusals";
import { readEnv } from "./util";

const SANDBOX_CODES: ReadonlySet<unknown> = new Set(["EPERM", "EROFS"]);

const probeTcpConnect = (
  host: string,
  port: number,
  timeoutMs: number,
): Effect.Effect<string | undefined> =>
  Effect.callback<string | undefined>((resume) => {
    const socket = net.createConnection({ host, port, timeout: timeoutMs });
    const done = (result: Effect.Effect<string | undefined>) => {
      socket.destroy();
      resume(result);
    };
    socket.once("connect", () => done(Effect.undefined));
    socket.once("timeout", () => done(Effect.succeed("timed out")));
    socket.once("error", (error) => done(Effect.succeed(errorMessage(error))));
    return Effect.sync(() => socket.destroy());
  });

const antigravitySandboxRemedy = (
  docsPath: string,
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    if (!(yield* readEnv("ANTIGRAVITY_AGENT"))) return undefined;
    const address = yield* readEnv("ANTIGRAVITY_LS_ADDRESS");
    if (address === undefined) return undefined;
    const endpoint = URL.parse(`http://${address}`);
    if (!endpoint?.port) return undefined;
    const host =
      endpoint.hostname.startsWith("[") && endpoint.hostname.endsWith("]")
        ? endpoint.hostname.slice(1, -1)
        : endpoint.hostname;
    const failure = yield* probeTcpConnect(host, Number(endpoint.port), 1000);
    if (failure === undefined) return undefined;
    return (
      `cannot reach Antigravity at ${address} (${failure}) because this command ` +
      "runs in Antigravity's terminal sandbox, so rerun it with " +
      "`BypassSandbox: true` on `run_command`, which runs leaf outside the " +
      `terminal sandbox ("Sandboxes" in ${docsPath} says how to allow ` +
      "`leaf` without asking)"
    );
  });

/**
 * Whether Leaf's hooks module isn't serving this Claude Code session: it names the
 * process it serves in `LEAF_DELIVERS`, which a session started inside that one inherits,
 * and takes the variable away while Leaf is paused (`hooks/claude-code.ts`, `announce`).
 */
export const claudeCodeHooksSilent: Effect.Effect<boolean> = Effect.gen(function* () {
  const delivers = yield* readEnv("LEAF_DELIVERS");
  return delivers === undefined || delivers !== (yield* readEnv("CLAUDE_PID"));
});

/**
 * When an agent harness's sandbox confines this command, return the clause a
 * sandbox-explained refusal ends with; otherwise `undefined`.
 */
export const sandboxRemedy: Effect.Effect<
  string | undefined,
  never,
  FileSystem.FileSystem | Path.Path
> = Effect.gen(function* () {
  const docsPath = (yield* Path.Path).join(
    yield* pluginRoot().pipe(Effect.orDie),
    "skills/leaf/references/harnesses.md",
  );
  const claudeCodeRemedy = (yield* claudeCodeHooksSilent)
    ? "it needs Leaf's hooks, which take `leaf` out of the sandbox and aren't running in " +
      "this session. Either Leaf paused after a failure, and the user's next message " +
      "starts it again, or a setting turns plugins' hooks off. Tell the user which, and " +
      `what Leaf needs ("Sandboxes" in ${docsPath})`
    : "rerun it as a Bash command whose own text runs `leaf`, not one inside a script " +
      "or `bash -c`, since Leaf's hook before such a command takes it out of the " +
      `sandbox ("Sandboxes" in ${docsPath})`;
  const codexRemedy =
    "rerun it with the `run` tool of the `leaf` MCP server, which runs leaf outside " +
    "the sandbox; if Codex refuses that call for want of approval, ask the user to " +
    `allow the tool ("Sandboxes" in ${docsPath})`;
  const remedies: Readonly<Record<(typeof SANDBOX_ENV_VARS)[number], string>> = {
    SANDBOX_RUNTIME: claudeCodeRemedy,
    CODEX_SANDBOX: codexRemedy,
    CODEX_SANDBOX_NETWORK_DISABLED: codexRemedy,
  };
  for (const name of SANDBOX_ENV_VARS) {
    const value = yield* readEnv(name);
    if (value !== undefined) {
      return `this command runs in an agent's sandbox (${name}=${value}), so ${remedies[name]}`;
    }
  }
  return yield* antigravitySandboxRemedy(docsPath);
});

/** What the OS said where `error`, or what a refusal was raised from, is a sandbox's denial. */
const sandboxErrorMessage = (error: unknown): string | undefined => {
  if (error instanceof RefusedError) {
    return sandboxErrorMessage(error.cause) === undefined ? undefined : error.reason;
  }
  const cause = PlatformError.isPlatformError(error)
    ? error.reason.cause
    : error instanceof FileLockError
      ? error.cause
      : error;
  return Predicate.hasProperty(cause, "code") && SANDBOX_CODES.has(cause.code)
    ? String(Predicate.hasProperty(cause, "message") ? cause.message : cause)
    : undefined;
};

/**
 * Word `error` with `sandboxRemedy` when it (or the underlying cause of a
 * `RefusedError`) is `EPERM` or `EROFS` inside an agent's sandbox; otherwise
 * return `undefined`.
 */
export const sandboxRefusal = (
  error: unknown,
): Effect.Effect<string | undefined, never, FileSystem.FileSystem | Path.Path> => {
  const baseMessage = sandboxErrorMessage(error);
  if (baseMessage === undefined) return Effect.undefined;
  return sandboxRemedy.pipe(
    Effect.map((remedy) =>
      remedy !== undefined ? `${baseMessage}: ${remedy}` : undefined,
    ),
  );
};
