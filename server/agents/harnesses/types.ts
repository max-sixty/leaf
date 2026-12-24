/**
 * Shared types, capability specs, and pure env/context helpers for Leaf's
 * agent harnesses (`src/leaf/base/harnesses/base.py`, `src/leaf/base/harness.py`).
 */
import { Config, Effect, FileSystem, Option, Path } from "effect";
import { HARNESS_IDENTITY_ENV_VARS, SANDBOX_ENV_VARS } from "../../platform/env";
import { tcpConnectProbe } from "../../platform/fs-ops";
import { pluginRoot } from "../../storage/files";

export type EnvironmentHarnessName =
  | "claude-code"
  | "codex"
  | "pi"
  | "antigravity";

export type HarnessName = EnvironmentHarnessName | "embedded";

type DeliveryAck = "none" | "on_return" | "transcript";

type InferenceMode =
  | "claude-completion"
  | "pi-completion"
  | "app-server"
  | "antigravity"
  | null;

export interface HarnessSpec {
  readonly name: HarnessName;
  readonly defaultAgent?: string | undefined;
  readonly sessionVariables: ReadonlyArray<string>;
  readonly identityVariables: ReadonlyArray<string>;
  readonly deliveryAck: DeliveryAck;
  readonly updatesInPlace: boolean;
  readonly adapter: boolean;
  readonly stopContinues: boolean;
  readonly hookContextBytes: number | null;
  readonly inference: InferenceMode;
  readonly sandboxBridge: boolean;
}

export interface HarnessInstance {
  readonly name: HarnessName;
  readonly session: string;
  readonly agent: string;
  readonly job?: string | undefined;
  readonly appServerPid?: number | undefined;
}

export interface NudgeOptions {
  readonly title: string;
  readonly onFailure?:
    | ((exitCode: number, stderrTail: string) => Effect.Effect<void>)
    | undefined;
}

const textEncoder = new TextEncoder();

export const fitsHookContext = (spec: HarnessSpec, context: string): boolean =>
  spec.hookContextBytes === null ||
  textEncoder.encode(context).byteLength <= spec.hookContextBytes;

export const defaultHookContext = (
  event: string,
  message: string,
): Readonly<Record<string, unknown>> => ({
  hookSpecificOutput: {
    hookEventName: event,
    additionalContext: message,
  },
});

export const readEnv = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(
    Effect.map((opt) =>
      Option.isSome(opt) && opt.value.length > 0 ? opt.value : undefined,
    ),
    Effect.orElseSucceed(() => undefined),
  );

export const readIntEnv = (name: string): Effect.Effect<number | undefined> =>
  readEnv(name).pipe(
    Effect.map((raw) => {
      if (raw === undefined || !/^[0-9]+$/.test(raw)) return undefined;
      const parsed = Number.parseInt(raw, 10);
      return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
    }),
  );

export const isRegularFile = (
  fs: FileSystem.FileSystem,
  filePath: string,
): Effect.Effect<boolean> =>
  fs.stat(filePath).pipe(
    Effect.map((info) => info.type === "File"),
    Effect.orElseSucceed(() => false),
  );

/**
 * Lines of `transcriptPath` containing `marker`, oldest first; `[]` where the
 * file is missing or unreadable (`harnesses/base.py:lines_holding`).
 */
export const linesHolding = (
  fs: FileSystem.FileSystem,
  transcriptPath: string,
  marker: string,
): Effect.Effect<ReadonlyArray<string>> =>
  fs.readFileString(transcriptPath).pipe(
    Effect.map((text) => {
      if (marker.length === 0 || text.length === 0) return [];
      const found: Array<string> = [];
      let at = 0;
      while (true) {
        const hit = text.indexOf(marker, at);
        if (hit === -1) break;
        const start = text.lastIndexOf("\n", hit) + 1;
        const end = text.indexOf("\n", hit);
        const lineEnd = end === -1 ? text.length : end;
        found.push(text.slice(start, lineEnd));
        at = lineEnd + 1;
        if (end === -1) break;
      }
      return found;
    }),
    Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
  );

/** Overlay stripping all harness identity variables for `ChildProcess.make(..., { extendEnv: true })`. */
export const SCRUBBED_IDENTITY_OVERLAY: Readonly<Record<string, undefined>> =
  Object.fromEntries(HARNESS_IDENTITY_ENV_VARS.map((name) => [name, undefined]));

/** Pure filter removing every harness identity variable from `env`. */
export const scrubbedEnv = (
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> => {
  const blocked = new Set<string>(HARNESS_IDENTITY_ENV_VARS);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && !blocked.has(key)) {
      out[key] = value;
    }
  }
  return out;
};

/**
 * Detect whether a harness sandbox confines this process and return the
 * user-facing remedy clause (`src/leaf/base/machine.py:sandbox_remedy`).
 */
export const sandboxRemedy = Effect.fn("harnesses.sandboxRemedy")(function* (): Effect.fn.Return<
  string | undefined,
  never,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const docs = yield* pluginRoot().pipe(
    Effect.map((root) =>
      pathService.join(root, "skills", "leaf", "references", "harnesses.md"),
    ),
    Effect.orElseSucceed(() => "skills/leaf/references/harnesses.md"),
  );

  const codexRemedy =
    "rerun it with the `run` tool of the `leaf` MCP server, which runs leaf outside " +
    "the sandbox; if Codex refuses that call for want of approval, ask the user to " +
    `allow the tool ("Sandboxes" in ${docs})`;

  for (const name of SANDBOX_ENV_VARS) {
    const value = yield* readEnv(name);
    if (value !== undefined) {
      const remedy =
        name === "SANDBOX_RUNTIME"
          ? `rerun it outside the sandbox; "Sandboxes" in ${docs} says how leaf runs from that sandbox without asking`
          : codexRemedy;
      return `this command runs in an agent's sandbox (${name}=${value}), so ${remedy}`;
    }
  }

  const agyAgent = yield* readEnv("ANTIGRAVITY_AGENT");
  const agyAddress = yield* readEnv("ANTIGRAVITY_LS_ADDRESS");
  if (agyAgent !== undefined && agyAddress !== undefined) {
    const parsed = URL.parse(`http://${agyAddress}`);
    if (parsed !== null && parsed.hostname && parsed.port) {
      const port = Number.parseInt(parsed.port, 10);
      if (Number.isInteger(port) && port > 0) {
        const host = parsed.hostname.replace(/^\[|\]$/g, "");
        const err = yield* tcpConnectProbe(host, port, 1000);
        if (err !== undefined) {
          return (
            `cannot reach Antigravity at ${agyAddress} (${err}) because this command ` +
            "runs in Antigravity's terminal sandbox, so rerun it with " +
            "`BypassSandbox: true` on `run_command`, which runs leaf outside the " +
            `terminal sandbox ("Sandboxes" in ${docs} says how to allow \`leaf\` without asking)`
          );
        }
      }
    }
  }
  return undefined;
});
