/**
 * Unified `Harnesses` service and dispatch (`src/leaf/base/harness.py`).
 *
 * Composes Claude Code, Codex, Pi, Antigravity, and Embedded harnesses behind
 * one `Context.Service` with Effect-cached per-process probes (`Effect.cached`,
 * `Cache.make`), typed `SessionOwner` liveness checks, environment detection
 * and scrubbing, hook payload/context helpers, live turn readings, and nudges.
 */
import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Path,
} from "effect";
import { HttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { Leases } from "../../platform/leases";
import { ProcessInfo } from "../../platform/process-info";
import { RefusedError } from "../../platform/refusals";
import { StateHome } from "../../storage/state-home";
import type {
  LiveTurn,
  PageClaim,
  SessionLifecycle,
  SessionOwner,
} from "../schemas";
import { Sessions } from "../sessions";
import {
  ANTIGRAVITY_SPEC,
  antigravityHookContext,
  antigravityHookPayload,
  makeAntigravityRuntime,
} from "./antigravity";
import {
  CLAUDE_CODE_SPEC,
  makeClaudeCodeRuntime,
} from "./claude-code";
import { CODEX_SPEC, codexHookContext, makeCodexRuntime } from "./codex";
import { EMBEDDED_SPEC, embeddedFromClaim, embeddedOwner } from "./embedded";
import { makePiRuntime, PI_SPEC } from "./pi";
import {
  defaultHookContext,
  type EnvironmentHarnessName,
  type HarnessInstance,
  type HarnessName,
  type HarnessSpec,
  type NudgeOptions,
  readEnv,
  SCRUBBED_IDENTITY_OVERLAY,
  scrubbedEnv,
} from "./types";

const AGENT_VARIABLE = "LEAF_AGENT";

const ENVIRONMENT_SPECS: ReadonlyArray<HarnessSpec> = [
  CLAUDE_CODE_SPEC,
  CODEX_SPEC,
  PI_SPEC,
  ANTIGRAVITY_SPEC,
];

const SPECS_BY_NAME: Readonly<Record<HarnessName, HarnessSpec>> = {
  "claude-code": CLAUDE_CODE_SPEC,
  codex: CODEX_SPEC,
  pi: PI_SPEC,
  antigravity: ANTIGRAVITY_SPEC,
  embedded: EMBEDDED_SPEC,
};

const isHarnessName = (name: string): name is HarnessName =>
  name in SPECS_BY_NAME;

/** Return the static capability specification for `name`, or `undefined` if unknown. */
const harnessSpec = (name: string): HarnessSpec | undefined =>
  isHarnessName(name) ? SPECS_BY_NAME[name] : undefined;

/**
 * Env overlay setting all OTHER harnesses' identity variables to `undefined`
 * (for `ChildProcess.make(..., { env: detachedEnvOverlay(h), extendEnv: true })`).
 */
const detachedEnvOverlay = (
  harness: HarnessInstance | null,
): Readonly<Record<string, undefined>> => {
  const overlay: Record<string, undefined> = {};
  for (const spec of ENVIRONMENT_SPECS) {
    if (harness !== null && harness.name === spec.name) continue;
    for (const variable of spec.identityVariables) {
      overlay[variable] = undefined;
    }
  }
  return overlay;
};

/**
 * Pure filter stripping every OTHER harness's identity variables from `env`,
 * keeping `harness`'s own identity (`harness.detached_environment`).
 */
export const detachedEnv = (
  harness: HarnessInstance | null,
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> => {
  const stripped = new Set(Object.keys(detachedEnvOverlay(harness)));
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && !stripped.has(key)) {
      out[key] = value;
    }
  }
  return out;
};

export interface HarnessesService {
  readonly spec: (name: string) => HarnessSpec | undefined;
  readonly fromEnv: Effect.Effect<HarnessInstance | null>;
  readonly fromHook: (
    name: EnvironmentHarnessName,
    sessionId: string,
  ) => Effect.Effect<HarnessInstance>;
  readonly fromClaim: (
    claim: PageClaim | null | undefined,
    session?: SessionLifecycle | null,
  ) => HarnessInstance | null;
  readonly owner: (
    harness: HarnessInstance,
  ) => Effect.Effect<SessionOwner, RefusedError>;
  readonly ownerLives: (
    owner: SessionOwner,
    session: SessionLifecycle | null,
    sessionId: string,
  ) => Effect.Effect<boolean>;
  readonly sessionName: (
    claim: Pick<PageClaim, "harness" | "id" | "generation">,
    session: SessionLifecycle | null,
  ) => Effect.Effect<string | null>;
  readonly liveTurn: (
    harness: HarnessInstance,
  ) => Effect.Effect<LiveTurn | null>;
  readonly hookPayload: (
    harnessName: HarnessName,
    payload: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<Readonly<Record<string, unknown>>>;
  readonly hookContext: (
    harnessName: HarnessName,
    event: string,
    message: string,
  ) => Readonly<Record<string, unknown>>;
  readonly reconcileTurn: (
    harness: HarnessInstance,
    payload: Readonly<Record<string, unknown>>,
    expected: SessionLifecycle | null,
  ) => Effect.Effect<SessionLifecycle | null>;
  readonly enteredContext: (
    harness: HarnessInstance,
    payload: Readonly<Record<string, unknown>>,
    marker: string,
  ) => Effect.Effect<ReadonlyArray<string>>;
  readonly nudge: (
    harness: HarnessInstance,
    line: () => string,
    options: NudgeOptions,
  ) => Effect.Effect<boolean>;
  readonly sidecarUrl: (
    harness: HarnessInstance,
  ) => Effect.Effect<string | null>;
  readonly watchesBetweenTurns: (
    harness: HarnessInstance,
  ) => Effect.Effect<boolean>;
  readonly movedFrom: (
    harness: HarnessInstance,
  ) => Effect.Effect<string | null>;
  readonly inputWakes: (
    harness: HarnessInstance,
  ) => Effect.Effect<boolean>;
  readonly messageIdentity: Effect.Effect<
    { readonly agent: string; readonly session: string } | undefined
  >;
  readonly detachedEnv: typeof detachedEnv;
  readonly detachedEnvOverlay: typeof detachedEnvOverlay;
  readonly scrubbedEnv: typeof scrubbedEnv;
  readonly scrubbedIdentityOverlay: typeof SCRUBBED_IDENTITY_OVERLAY;
}

export class Harnesses extends Context.Service<Harnesses, HarnessesService>()(
  "leaf/server/agents/Harnesses",
) {
  static readonly layer: Layer.Layer<
    Harnesses,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | ProcessInfo
    | HttpClient.HttpClient
    | ChildProcessSpawner.ChildProcessSpawner
    | Leases
    | StateHome
    | Sessions
  > = Layer.effect(
    Harnesses,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const proc = yield* ProcessInfo;
      const client = yield* HttpClient.HttpClient;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const leases = yield* Leases;
      const home = yield* StateHome;
      const sessions = yield* Sessions;

      const claude = yield* makeClaudeCodeRuntime({
        fs,
        pathService,
        proc,
        sessions,
        spawner,
      });
      const codex = yield* makeCodexRuntime({
        fs,
        pathService,
        proc,
        sessions,
        leases,
        home,
      });
      const antigravity = yield* makeAntigravityRuntime({
        fs,
        pathService,
        proc,
        client,
        sessions,
        spawner,
        home,
      });
      const pi = makePiRuntime(proc);

      const processPidOf = (
        name: EnvironmentHarnessName,
      ): Effect.Effect<number | undefined> => {
        switch (name) {
          case "claude-code":
            return claude.processPid();
          case "codex":
            return codex.processPid();
          case "pi":
            return pi.processPid();
          case "antigravity":
            return antigravity.processPid();
        }
      };

      const fromEnv: Effect.Effect<HarnessInstance | null> = Effect.gen(function* () {
        const implied: Array<{
          readonly spec: HarnessSpec;
          readonly name: EnvironmentHarnessName;
          readonly session: string;
        }> = [];
        for (const spec of ENVIRONMENT_SPECS) {
          for (const variable of spec.sessionVariables) {
            const value = yield* readEnv(variable);
            if (value !== undefined) {
              implied.push({
                spec,
                name: spec.name as EnvironmentHarnessName,
                session: value,
              });
              break;
            }
          }
        }
        if (implied.length === 0) return null;

        let chosen = implied[0]!;
        if (implied.length > 1) {
          const chain = yield* proc.ancestry();
          const depth = new Map<number, number>();
          chain.forEach((entry, idx) => depth.set(entry.pid, idx));
          const fallback = chain.length;
          let bestRank = Infinity;
          for (const candidate of implied) {
            const pid = yield* processPidOf(candidate.name);
            const rank = pid !== undefined ? (depth.get(pid) ?? fallback) : fallback;
            if (rank < bestRank) {
              bestRank = rank;
              chosen = candidate;
            }
          }
        }

        const customAgent = yield* readEnv(AGENT_VARIABLE);
        return {
          name: chosen.name,
          session: chosen.session,
          agent: customAgent ?? chosen.spec.defaultAgent ?? chosen.name,
        };
      }).pipe(Effect.withSpan("Harnesses.fromEnv"));

      const fromHook = Effect.fn("Harnesses.fromHook")(function* (
        name: EnvironmentHarnessName,
        sessionId: string,
      ): Effect.fn.Return<HarnessInstance> {
        const customAgent = yield* readEnv(AGENT_VARIABLE);
        const spec = SPECS_BY_NAME[name];
        return {
          name,
          session: sessionId,
          agent: customAgent ?? spec.defaultAgent ?? name,
        };
      });

      const fromClaim = (
        claim: PageClaim | null | undefined,
        session: SessionLifecycle | null = null,
      ): HarnessInstance | null => {
        if (claim === null || claim === undefined || !isHarnessName(claim.harness)) {
          return null;
        }
        if (claim.harness === "embedded") {
          return embeddedFromClaim(claim, session);
        }
        if (claim.harness === "claude-code") {
          const job =
            session !== null &&
            session.generation === claim.generation &&
            session.owner.kind === "job"
              ? session.owner.dir
              : undefined;
          return {
            name: "claude-code",
            session: claim.id,
            agent: claim.agent,
            ...(job !== undefined ? { job } : {}),
          };
        }
        return {
          name: claim.harness,
          session: claim.id,
          agent: claim.agent,
        };
      };

      const owner = Effect.fn("Harnesses.owner")(function* (
        harness: HarnessInstance,
      ): Effect.fn.Return<SessionOwner, RefusedError> {
        switch (harness.name) {
          case "claude-code":
            return yield* claude.owner(harness.session);
          case "codex":
            return yield* codex.owner(harness.session);
          case "antigravity":
            return yield* antigravity.owner(harness.session);
          case "pi":
            return yield* pi.owner();
          case "embedded":
            return yield* embeddedOwner(harness);
        }
      });

      const ownerLives = Effect.fn("Harnesses.ownerLives")(function* (
        sessionOwner: SessionOwner,
        session: SessionLifecycle | null,
        sessionId: string,
      ): Effect.fn.Return<boolean> {
        if (session !== null && session.endedAt !== null) {
          return false;
        }
        switch (sessionOwner.kind) {
          case "unowned":
            return false;
          case "pid":
            return yield* proc.pidAlive(sessionOwner.pid);
          case "app-server":
            return yield* proc.pidAlive(sessionOwner.pid);
          case "job":
            return yield* claude.jobLives(sessionOwner.dir);
          case "app":
            return yield* claude.appLives(sessionId, sessionOwner.recordPath);
          case "codex-chat":
            return yield* codex.chatExists(session);
          case "antigravity":
            return yield* antigravity.ownerLives(sessionId, sessionOwner.pid);
        }
      });

      const sessionName = Effect.fn("Harnesses.sessionName")(function* (
        claim: Pick<PageClaim, "harness" | "id" | "generation">,
        session: SessionLifecycle | null,
      ): Effect.fn.Return<string | null> {
        switch (claim.harness) {
          case "claude-code":
            return yield* claude.sessionName(claim.id, session, claim.generation);
          case "codex":
            return yield* codex.sessionName(claim.id);
          case "antigravity":
            return yield* antigravity.sessionName(claim.id);
          default:
            return null;
        }
      });

      const liveTurn = Effect.fn("Harnesses.liveTurn")(function* (
        harness: HarnessInstance,
      ): Effect.fn.Return<LiveTurn | null> {
        switch (harness.name) {
          case "claude-code":
            return yield* claude.liveTurn(harness.session);
          case "codex":
            return yield* codex.liveTurn(harness.session);
          case "antigravity":
            return yield* antigravity.liveTurn(harness.session);
          default:
            return null;
        }
      });

      const hookPayload = Effect.fn("Harnesses.hookPayload")(function* (
        harnessName: HarnessName,
        payload: Readonly<Record<string, unknown>>,
      ): Effect.fn.Return<Readonly<Record<string, unknown>>> {
        switch (harnessName) {
          case "claude-code":
            return yield* claude.hookPayload(payload);
          case "antigravity":
            return antigravityHookPayload(payload);
          default:
            return payload;
        }
      });

      const hookContext = (
        harnessName: HarnessName,
        event: string,
        message: string,
      ): Readonly<Record<string, unknown>> => {
        switch (harnessName) {
          case "codex":
            return codexHookContext(event, message);
          case "antigravity":
            return antigravityHookContext(event, message);
          default:
            return defaultHookContext(event, message);
        }
      };

      const reconcileTurn = Effect.fn("Harnesses.reconcileTurn")(function* (
        harness: HarnessInstance,
        payload: Readonly<Record<string, unknown>>,
        expected: SessionLifecycle | null,
      ): Effect.fn.Return<SessionLifecycle | null> {
        switch (harness.name) {
          case "claude-code":
            return yield* claude.reconcileTurn(harness, payload, expected);
          case "codex":
            return yield* codex.reconcileTurn(harness, payload);
          default:
            return expected;
        }
      });

      const enteredContext = Effect.fn("Harnesses.enteredContext")(function* (
        harness: HarnessInstance,
        payload: Readonly<Record<string, unknown>>,
        marker: string,
      ): Effect.fn.Return<ReadonlyArray<string>> {
        switch (harness.name) {
          case "claude-code":
            return yield* claude.enteredContext(payload, marker);
          case "codex":
            return yield* codex.enteredContext(payload, marker);
          default:
            return [];
        }
      });

      const nudge = Effect.fn("Harnesses.nudge")(function* (
        harness: HarnessInstance,
        line: () => string,
        options: NudgeOptions,
      ): Effect.fn.Return<boolean> {
        switch (harness.name) {
          case "claude-code":
            return yield* claude.nudge(harness, line);
          case "antigravity":
            return yield* antigravity.nudge(harness.session, line, options);
          default:
            return false;
        }
      });

      const sidecarUrl = Effect.fn("Harnesses.sidecarUrl")(function* (
        harness: HarnessInstance,
      ): Effect.fn.Return<string | null> {
        return harness.name === "antigravity" ? yield* antigravity.sidecarUrl() : null;
      });

      const watchesBetweenTurns = Effect.fn("Harnesses.watchesBetweenTurns")(
        function* (harness: HarnessInstance): Effect.fn.Return<boolean> {
          switch (harness.name) {
            case "claude-code":
              return yield* claude.watchesBetweenTurns();
            case "pi":
              return yield* pi.watchesBetweenTurns();
            default:
              return false;
          }
        },
      );

      const movedFrom = Effect.fn("Harnesses.movedFrom")(function* (
        harness: HarnessInstance,
      ): Effect.fn.Return<string | null> {
        return harness.name === "claude-code"
          ? yield* claude.movedFrom(harness.session)
          : null;
      });

      const inputWakes = Effect.fn("Harnesses.inputWakes")(function* (
        harness: HarnessInstance,
      ): Effect.fn.Return<boolean> {
        switch (harness.name) {
          case "claude-code":
            return yield* claude.inputWakes(harness);
          case "antigravity":
            return yield* antigravity.inputWakes(harness.session);
          default:
            return false;
        }
      });

      const messageIdentity: Effect.Effect<
        { readonly agent: string; readonly session: string } | undefined
      > = fromEnv.pipe(
        Effect.map((harness) =>
          harness === null
            ? undefined
            : { agent: harness.agent, session: harness.session },
        ),
        Effect.withSpan("Harnesses.messageIdentity"),
      );

      return Harnesses.of({
        spec: harnessSpec,
        fromEnv,
        fromHook,
        fromClaim,
        owner,
        ownerLives,
        sessionName,
        liveTurn,
        hookPayload,
        hookContext,
        reconcileTurn,
        enteredContext,
        nudge,
        sidecarUrl,
        watchesBetweenTurns,
        movedFrom,
        inputWakes,
        messageIdentity,
        detachedEnv,
        detachedEnvOverlay,
        scrubbedEnv,
        scrubbedIdentityOverlay: SCRUBBED_IDENTITY_OVERLAY,
      });
    }),
  );
}

export { antigravityHookContext, antigravityHookPayload } from "./antigravity";
export {
  CLAUDE_CODE_SPEC,
  claudeCodePrompt,
  claudeCodeTurn,
  parseClaudeCodeEntered,
  questionsTitle,
  uncountedName,
} from "./claude-code";
export { codexHookContext, parseCodexEntered } from "./codex";
export { fitsHookContext, type HarnessInstance, scrubbedEnv } from "./types";
