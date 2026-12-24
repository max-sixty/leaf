/**
 * Shared types, capability specs, cache TTL, and pure env helpers for Leaf's
 * agent harnesses.
 */
import { Duration, Effect, type FileSystem } from "effect";
import { HARNESS_IDENTITY_ENV_VARS } from "../../platform/env";
import { readEnv } from "../../platform/util";
import type { RefusedError } from "../../platform/refusals";
import type { LiveTurn, PageClaim, SessionLifecycle, SessionOwner } from "../schemas";

/** TTL for per-process harness caches so long-lived page servers refresh within 1s. */
export const HARNESS_CACHE_TTL: Duration.Duration = Duration.seconds(1);

/** Hook timeout shared across every harness registration (`HOOK_TIMEOUT_S`). */
export const HOOK_TIMEOUT_SECONDS = 20;

/** Prefix opening every Leaf wake nudge (`NUDGE_OPENING`). */
export const NUDGE_OPENING = "leaf wake: ";

export const ANSWER_INSTRUCTION =
  "`leaf page state <page>` lists what is owed, and " +
  "`leaf page state <page> <message>` reads a thread's history.";

export type EnvironmentHarnessName = "claude-code" | "codex" | "pi" | "antigravity";

export type HarnessName = EnvironmentHarnessName | "embedded";

type DeliveryAckMode = "none" | "on_return" | "transcript";

export type InferenceTransport =
  | "claude-completion"
  | "pi-completion"
  | "app-server"
  | "antigravity";

export type HookPayload = Readonly<Record<string, unknown>>;

export interface HarnessSpec {
  readonly name: HarnessName;
  readonly defaultAgent?: string | undefined;
  readonly sessionVariables: ReadonlyArray<string>;
  readonly identityVariables: ReadonlyArray<string>;
  readonly deliveryAck: DeliveryAckMode;
  readonly updatesInPlace: boolean;
  readonly adapter: boolean;
  readonly stopContinues: boolean;
  readonly hookContextBytes: number | null;
  readonly inference: InferenceTransport | null;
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
    | ((code: number, detail: string) => Effect.Effect<void>)
    | undefined;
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
  readonly normalizeHookPayload?: (payload: HookPayload) => Effect.Effect<HookPayload>;
  readonly formatHookContext?: (
    event: string,
    message: string,
  ) => Readonly<Record<string, unknown>>;
  readonly reconcileTurn?: (
    harness: HarnessInstance,
    payload: HookPayload,
    expected: SessionLifecycle | null,
  ) => Effect.Effect<SessionLifecycle | null>;
  readonly enteredContext?: (
    harness: HarnessInstance,
    payload: HookPayload,
    marker: string,
  ) => Effect.Effect<ReadonlyArray<string>>;
  readonly transcriptPath?: (sessionId: string) => Effect.Effect<string | undefined>;
  readonly watcherLive?: (
    harness: HarnessInstance,
    listening: boolean,
  ) => Effect.Effect<boolean>;
  readonly hooksSilent?: () => Effect.Effect<boolean>;
  readonly inputReaches?: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly processRuns?: () => Effect.Effect<boolean>;
  readonly runAck?: (command: string) => string;
  readonly inputUnpicked?: (pageDir: string, listening: boolean) => string;
  readonly nothingListening?: (pageDir: string, listening: boolean) => string;
  readonly retitle?: (
    sessionId: string,
    questions: number,
  ) => Effect.Effect<string | null>;
}

export { readEnv };

/**
 * Scan `filePath` via Effect `FileSystem` for complete UTF-8 lines containing
 * literal `marker`, oldest first (`[]` on missing/unreadable files).
 */
export const linesHolding = (
  fs: FileSystem.FileSystem,
  filePath: string,
  marker: string,
): Effect.Effect<ReadonlyArray<string>> => {
  if (marker.length === 0) return Effect.succeed([]);
  return fs.readFileString(filePath).pipe(
    Effect.map((content) => {
      const out: Array<string> = [];
      let at = 0;
      while (at < content.length) {
        const hit = content.indexOf(marker, at);
        if (hit === -1) break;
        const prevNl = content.lastIndexOf("\n", hit);
        const start = prevNl === -1 ? 0 : prevNl + 1;
        const nextNl = content.indexOf("\n", hit);
        const end = nextNl === -1 ? content.length : nextNl;
        at = end + 1;
        out.push(content.slice(start, end));
      }
      return out;
    }),
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  );
};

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

/** Default hook output wrapping `message` as `hookSpecificOutput.additionalContext`. */
export const defaultHookContext = (
  event: string,
  message: string,
): Readonly<Record<string, unknown>> => ({
  hookSpecificOutput: { hookEventName: event, additionalContext: message },
});
