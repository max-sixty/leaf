/**
 * Shared types, capability specs, cache TTL, and pure env helpers for Leaf's
 * agent harnesses (`src/leaf/base/harnesses/base.py`, `src/leaf/base/harness.py`).
 */
import { Config, Duration, Effect, FileSystem, Option, Path } from "effect";
import { HARNESS_IDENTITY_ENV_VARS, SANDBOX_ENV_VARS } from "../../platform/env";
import { tcpConnectProbe } from "../../platform/fs-ops";
import type { RefusedError } from "../../platform/refusals";
import { pluginRoot } from "../../storage/files";
import type { LiveTurn, PageClaim, SessionLifecycle, SessionOwner } from "../schemas";

/** TTL for per-process harness caches so long-lived page servers refresh within 1s. */
export const HARNESS_CACHE_TTL: Duration.Duration = Duration.seconds(1);

export type EnvironmentHarnessName = "claude-code" | "codex" | "pi" | "antigravity";

export type HarnessName = EnvironmentHarnessName | "embedded";

export interface HarnessSpec {
  readonly name: HarnessName;
  readonly defaultAgent?: string | undefined;
  readonly sessionVariables: ReadonlyArray<string>;
  readonly identityVariables: ReadonlyArray<string>;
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
}

export interface HarnessRuntime {
  readonly spec: HarnessSpec;
  readonly processPid?: () => Effect.Effect<number | undefined>;
  readonly fromClaim?: (
    claim: PageClaim,
    session: SessionLifecycle | null,
  ) => HarnessInstance;
  readonly owner: (
    harness: HarnessInstance,
  ) => Effect.Effect<SessionOwner, RefusedError>;
  readonly sessionName?: (
    claim: Pick<PageClaim, "id" | "generation">,
    session: SessionLifecycle | null,
  ) => Effect.Effect<string | null>;
  readonly liveTurn?: (harness: HarnessInstance) => Effect.Effect<LiveTurn | null>;
  readonly nudge?: (
    harness: HarnessInstance,
    line: () => string,
    options: NudgeOptions,
  ) => Effect.Effect<boolean>;
  readonly sidecarUrl?: () => Effect.Effect<string | null>;
  readonly watchesBetweenTurns?: () => Effect.Effect<boolean>;
  readonly movedFrom?: (harness: HarnessInstance) => Effect.Effect<string | null>;
  readonly inputWakes?: (harness: HarnessInstance) => Effect.Effect<boolean>;
}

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

/** Overlay stripping all harness identity variables for `ChildProcess.make(..., { extendEnv: true })`. */
export const SCRUBBED_IDENTITY_OVERLAY: Readonly<Record<string, undefined>> =
  Object.fromEntries(HARNESS_IDENTITY_ENV_VARS.map((name) => [name, undefined]));

/**
 * Detect whether a harness sandbox confines this process and return the
 * user-facing remedy clause (`src/leaf/base/machine.py:sandbox_remedy`).
 */
export const sandboxRemedy = Effect.fn("harnesses.sandboxRemedy")(
  function* (): Effect.fn.Return<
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
  },
);
