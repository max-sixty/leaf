/**
 * Agent-sandbox refusal detection and remedy wording (`src/leaf/base/machine.py`).
 *
 * When a harness sandbox denies an OS operation (`EPERM` on macOS Seatbelt,
 * `EROFS` on Linux read-only bind mounts), the CLI boundary turns the OS error
 * (or a `RefusedError` caused by it) into a clean refusal naming the sandbox
 * variable and how to run Leaf outside it, instead of surfacing a raw stack
 * trace.
 */
import { Config, Effect, type FileSystem, Option, Path, PlatformError } from "effect";
import * as net from "node:net";
import * as os from "node:os";
import { pluginRoot } from "../storage/files";
import { FileLockError } from "./file-lock";
import { RefusedError } from "./refusals";

const SANDBOX_ERRNOS = new Set<number>([
  os.constants.errno.EPERM,
  os.constants.errno.EROFS,
]);
const SANDBOX_CODES = new Set<string>(["EPERM", "EROFS"]);

const readEnv = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
    Effect.map((opt) =>
      Option.isSome(opt) && opt.value.length > 0 ? opt.value : undefined,
    ),
  );

const sandboxDocsPath: Effect.Effect<string, never, FileSystem.FileSystem | Path.Path> =
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const root = yield* pluginRoot().pipe(
      Effect.catchCause(() =>
        Effect.succeed(pathService.resolve(import.meta.dirname, "../..")),
      ),
    );
    return pathService.join(root, "skills", "leaf", "references", "harnesses.md");
  });

const probeTcpConnect = (
  host: string,
  port: number,
  timeoutMs: number,
): Effect.Effect<string | undefined> =>
  Effect.callback<string | undefined>((resume) => {
    let settled = false;
    const finish = (err: string | undefined) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resume(Effect.succeed(err));
    };
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(undefined));
    socket.once("timeout", () => finish("timed out"));
    socket.once("error", (err) => finish(err.message));
    return Effect.sync(() => {
      settled = true;
      socket.destroy();
    });
  });

const parseHostPort = (
  address: string,
): { readonly host: string; readonly port: number } | undefined => {
  let parsed: URL;
  try {
    parsed = new URL(`http://${address}`);
  } catch {
    return undefined;
  }
  const host = parsed.hostname.replace(/^\[(.*)\]$/, "$1");
  const port = Number(parsed.port);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
    return undefined;
  }
  return { host, port };
};

const antigravitySandboxRemedy = (
  docsPath: string,
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const agent = yield* readEnv("ANTIGRAVITY_AGENT");
    if (agent === undefined) return undefined;
    const address = yield* readEnv("ANTIGRAVITY_LS_ADDRESS");
    if (address === undefined) return undefined;
    const endpoint = parseHostPort(address);
    if (endpoint === undefined) return undefined;
    const failure = yield* probeTcpConnect(endpoint.host, endpoint.port, 1000);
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
 * When an agent harness's sandbox confines this command, return the clause a
 * sandbox-explained refusal ends with; otherwise `undefined`.
 */
export const sandboxRemedy: Effect.Effect<
  string | undefined,
  never,
  FileSystem.FileSystem | Path.Path
> = Effect.gen(function* () {
  const docsPath = yield* sandboxDocsPath;
  const codexRemedy =
    "rerun it with the `run` tool of the `leaf` MCP server, which runs leaf outside " +
    "the sandbox; if Codex refuses that call for want of approval, ask the user to " +
    `allow the tool ("Sandboxes" in ${docsPath})`;
  const remedies: ReadonlyArray<readonly [string, string]> = [
    [
      "SANDBOX_RUNTIME",
      `rerun it outside the sandbox; "Sandboxes" in ${docsPath} says how leaf runs ` +
        "from that sandbox without asking",
    ],
    ["CODEX_SANDBOX", codexRemedy],
    ["CODEX_SANDBOX_NETWORK_DISABLED", codexRemedy],
  ];
  for (const [name, remedy] of remedies) {
    const value = yield* readEnv(name);
    if (value !== undefined) {
      return `this command runs in an agent's sandbox (${name}=${value}), so ${remedy}`;
    }
  }
  return yield* antigravitySandboxRemedy(docsPath);
});

const rawErrorMessage = (value: unknown): string | undefined => {
  if (typeof value === "object" && value !== null && "message" in value) {
    const msg = (value as { message?: unknown }).message;
    if (typeof msg === "string" && msg.length > 0) return msg;
  }
  return undefined;
};

const isSandboxOsCause = (cause: unknown): boolean => {
  if (typeof cause !== "object" || cause === null) return false;
  const record = cause as { readonly code?: unknown; readonly errno?: unknown };
  if (typeof record.code === "string" && SANDBOX_CODES.has(record.code)) {
    return true;
  }
  if (
    typeof record.errno === "number" &&
    Number.isInteger(record.errno) &&
    SANDBOX_ERRNOS.has(Math.abs(record.errno))
  ) {
    return true;
  }
  return false;
};

const sandboxErrorMessage = (error: unknown): string | undefined => {
  if (error instanceof RefusedError) {
    return error.cause !== undefined && sandboxErrorMessage(error.cause) !== undefined
      ? error.reason
      : undefined;
  }
  if (PlatformError.isPlatformError(error)) {
    const cause = error.reason.cause;
    if (isSandboxOsCause(cause)) {
      return rawErrorMessage(cause) ?? error.message;
    }
    return undefined;
  }
  if (error instanceof FileLockError) {
    if (
      (error.errno !== undefined && SANDBOX_ERRNOS.has(Math.abs(error.errno))) ||
      isSandboxOsCause(error.cause)
    ) {
      return error.message;
    }
    return undefined;
  }
  if (isSandboxOsCause(error)) {
    return rawErrorMessage(error) ?? String(error);
  }
  return undefined;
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
