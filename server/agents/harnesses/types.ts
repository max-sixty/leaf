/**
 * Shared types, capability specs, cache TTL, and pure env helpers for Leaf's
 * agent harnesses (`src/leaf/base/harnesses/base.py`, `src/leaf/base/harness.py`).
 */
import { Config, Duration, Effect, type FileSystem, Option } from "effect";
import { HARNESS_IDENTITY_ENV_VARS } from "../../platform/env";
import type { RefusedError } from "../../platform/refusals";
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
