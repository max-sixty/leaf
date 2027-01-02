/**
 * Unified `Harnesses` service and table-driven dispatch.
 *
 * Composes Claude Code, Codex, Pi, Antigravity, T3 Code, and Embedded harnesses
 * behind one `Context.Service` and one `Record<HarnessName, HarnessRuntime>` table
 * with 1s-TTL per-process caches (`Effect.cachedWithTTL`, `Cache.make`), typed
 * `SessionOwner` liveness checks, environment detection/overlay scrubbing, hook
 * payload normalization & context formatting, transcript confirmation, live
 * turn readings, and nudges.
 */
import {
  Context,
  type DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Schema,
} from "effect";
import { HttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../../platform/file-lock";
import { ProcessInfo } from "../../platform/process-info";
import type { RefusedError } from "../../platform/refusals";
import { readEnv } from "../../platform/util";
import { StateHome } from "../../storage/state-home";
import type { ServedDoing } from "../../records/served-readings";
import type { LiveTurn, PageClaim, SessionLifecycle, SessionOwner } from "../schemas";
import { isSessionLive, Sessions } from "../sessions";
import { ANTIGRAVITY_SPEC, makeAntigravityRuntime } from "./antigravity";
import { CLAUDE_CODE_SPEC, makeClaudeCodeRuntime } from "./claude-code";
import { CODEX_SPEC, makeCodexRuntime } from "./codex";
import { EMBEDDED_RUNTIME, EMBEDDED_SPEC } from "./embedded";
import { makePiRuntime, PI_SPEC } from "./pi";
import { makeT3CodeRuntime, T3_CODE_SPEC, type T3ProviderInfo } from "./t3-code";
import {
  defaultHookContext,
  type EnvironmentHarnessName,
  type HarnessInstance,
  type HarnessName,
  type HarnessRuntime,
  type HarnessSpec,
  type HookHarnessName,
  type HookPayload,
  type LastAnswer,
  type NudgeOptions,
  SCRUBBED_IDENTITY_OVERLAY,
} from "./types";

const AGENT_VARIABLE = "LEAF_AGENT";
const utf8Encoder = new TextEncoder();

const ENVIRONMENT_SPECS: ReadonlyArray<HarnessSpec> = [
  CLAUDE_CODE_SPEC,
  CODEX_SPEC,
  PI_SPEC,
  ANTIGRAVITY_SPEC,
  T3_CODE_SPEC,
];

const SPECS_BY_NAME: Readonly<Record<HarnessName, HarnessSpec>> = {
  "claude-code": CLAUDE_CODE_SPEC,
  codex: CODEX_SPEC,
  pi: PI_SPEC,
  antigravity: ANTIGRAVITY_SPEC,
  "t3-code": T3_CODE_SPEC,
  embedded: EMBEDDED_SPEC,
};

const isHarnessName = (name: string): name is HarnessName => name in SPECS_BY_NAME;

/**
 * Env overlay setting all OTHER harnesses' identity variables to `undefined`
 * (for `ChildProcess.make(..., { env: detachedEnvOverlay(h), extendEnv: true })`).
 */
export const detachedEnvOverlay = (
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

const HarnessArgumentSchema = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.Literals([
      "claude-code",
      "codex",
      "pi",
      "antigravity",
      "t3-code",
      "embedded",
    ]),
    session: Schema.NonEmptyString,
    agent: Schema.String,
    appServerPid: Schema.optionalKey(Schema.Int),
  }),
);

/** Serialize a `HarnessInstance` for `--harness` CLI handoff (`harness_argument`). */
export const serializeHarnessArg = (harness: HarnessInstance): string =>
  JSON.stringify(harness);

/** Parse a `--harness` JSON argument back into a `HarnessInstance`, or `undefined`. */
export const parseHarnessArg = (raw: string): HarnessInstance | undefined =>
  Option.getOrUndefined(Schema.decodeOption(HarnessArgumentSchema)(raw));

/** Whether `context` fits within `harnessName`'s UTF-8 hook context cap. */
export const fitsHookContext = (harnessName: HarnessName, context: string): boolean => {
  const limit = SPECS_BY_NAME[harnessName].hookContextBytes;
  return limit === null || utf8Encoder.encode(context).byteLength <= limit;
};

export const updatesInPlace = (harnessName: HarnessName): boolean =>
  SPECS_BY_NAME[harnessName].updatesInPlace;

export interface HarnessesService {
  readonly spec: (name: string) => HarnessSpec | undefined;
  readonly specFor: (name: HarnessName) => HarnessSpec;
  readonly fromEnv: Effect.Effect<HarnessInstance | null>;
  readonly fromHook: (
    name: HookHarnessName,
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
  ) => Effect.Effect<LiveTurn | null, PlatformError.PlatformError>;
  readonly doing: (
    harness: HarnessInstance,
    opened: DateTime.DateTime,
  ) => Effect.Effect<ServedDoing | null>;
  readonly lastAnswer: (
    harness: HarnessInstance,
    opened: DateTime.Utc,
    closed: DateTime.Utc,
  ) => Effect.Effect<LastAnswer | null>;
  readonly nudge: (
    harness: HarnessInstance,
    line: () => string,
    options: NudgeOptions,
  ) => Effect.Effect<boolean>;
  readonly sidecarUrl: (harness: HarnessInstance) => Effect.Effect<string | null>;
  readonly openPreview: (
    harness: HarnessInstance,
    url: string,
  ) => Effect.Effect<boolean>;
  readonly t3Provider: (sessionId: string) => Effect.Effect<T3ProviderInfo | null>;
  readonly watchesBetweenTurns: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly movedFrom: (
    harness: HarnessInstance,
  ) => Effect.Effect<string | null, RefusedError>;
  readonly inputWakes: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly sessionOpen: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly messageIdentity: Effect.Effect<
    { readonly agent: string; readonly session: string } | undefined
  >;
  readonly normalizeHookPayload: (
    name: HookHarnessName,
    payload: HookPayload,
  ) => Effect.Effect<HookPayload, PlatformError.PlatformError>;
  readonly formatHookContext: (
    name: HarnessName,
    event: string,
    message: string,
  ) => Readonly<Record<string, unknown>>;
  readonly reconcileTurn: (
    harness: HarnessInstance,
    payload: HookPayload,
    expected: SessionLifecycle | null,
  ) => Effect.Effect<SessionLifecycle | null>;
  readonly enteredContext: (
    harness: HarnessInstance,
    payload: HookPayload,
    marker: string,
  ) => Effect.Effect<ReadonlyArray<string>>;
  readonly keptContext: (
    harness: HarnessInstance,
    marker: string,
  ) => Effect.Effect<ReadonlyArray<string>, PlatformError.PlatformError>;
  readonly transcriptPath: (
    harness: HarnessInstance,
  ) => Effect.Effect<string | undefined, PlatformError.PlatformError>;
  readonly hooksCarry: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly hooksSilent: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly standsAside: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly turnTakesInput: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly watcherLive: (
    harness: HarnessInstance,
    listening: boolean,
  ) => Effect.Effect<boolean>;
  readonly inputReaches: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly processRuns: (harness: HarnessInstance) => Effect.Effect<boolean>;
  readonly runAck: (name: HarnessName | null, command: string) => string;
  readonly inputUnpicked: (
    harness: HarnessInstance,
    pageDir: string,
    listening: boolean,
  ) => string;
  readonly nothingListening: (
    harness: HarnessInstance,
    pageDir: string,
    listening: boolean,
  ) => string;
  readonly retitle: (
    sessionId: string,
    questions: number,
  ) => Effect.Effect<string | null>;
  readonly retireDead: Effect.Effect<void>;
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
    | FileLock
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
      const fileLock = yield* FileLock;
      const home = yield* StateHome;
      const sessions = yield* Sessions;

      const claude = yield* makeClaudeCodeRuntime({
        fs,
        pathService,
        proc,
        spawner,
        sessions,
      });
      const codex = yield* makeCodexRuntime({
        fs,
        pathService,
        proc,
        sessions,
        fileLock,
        home,
      });
      const piRuntime = makePiRuntime(proc);
      const antigravity = yield* makeAntigravityRuntime({
        fs,
        pathService,
        proc,
        client,
        sessions,
        spawner,
        home,
      });
      const t3Code = yield* makeT3CodeRuntime({
        fs,
        pathService,
        proc,
        sessions,
        spawner,
      });

      const runtimes: Readonly<Record<HarnessName, HarnessRuntime>> = {
        "claude-code": claude.runtime,
        codex: codex.runtime,
        pi: piRuntime,
        antigravity: antigravity.runtime,
        "t3-code": t3Code.runtime,
        embedded: EMBEDDED_RUNTIME,
      };

      const hooksRanFor = (sessionId: string): Effect.Effect<boolean> =>
        sessions.readState(sessionId).pipe(
          Effect.map((state) => state?.hooksRan === true),
          Effect.orElseSucceed(() => false),
        );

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
          let chosenPid: number | undefined;
          for (const candidate of implied) {
            const pid = yield* (
              runtimes[candidate.name].processPid?.() ?? Effect.undefined
            );
            const rank = pid !== undefined ? (depth.get(pid) ?? fallback) : fallback;
            if (rank < bestRank) {
              bestRank = rank;
              chosen = candidate;
              chosenPid = pid;
            }
          }
          for (const candidate of implied) {
            if (candidate.name === chosen.name) continue;
            const claimsChild = runtimes[candidate.name].ownsChild;
            if (
              claimsChild !== undefined &&
              (yield* claimsChild(candidate.session, chosen.session, chosenPid))
            ) {
              chosen = candidate;
              break;
            }
          }
        }

        const customAgent = yield* readEnv(AGENT_VARIABLE);
        const instance = {
          session: chosen.session,
          agent: customAgent ?? chosen.spec.defaultAgent ?? chosen.name,
        };
        // A host that drives App Server starts the session's turns itself, so a page its
        // agent claims stays the host's. A session resumed elsewhere keeps the host's
        // record, but that App Server isn't above it.
        const record = yield* sessions
          .readLifecycle(chosen.session)
          .pipe(Effect.orElseSucceed(() => null));
        if (isSessionLive(record) && record.owner.kind === "app-server") {
          const { pid } = record.owner;
          if ((yield* proc.ancestry()).some((above) => above.pid === pid)) {
            return {
              ...instance,
              name: "embedded",
              appServerPid: pid,
            } satisfies HarnessInstance;
          }
        }
        const detected = { ...instance, name: chosen.name };
        yield* runtimes[chosen.name].refreshFromEnv?.() ?? Effect.void;
        return detected;
      }).pipe(Effect.withSpan("Harnesses.fromEnv"));

      const fromHook = Effect.fn("Harnesses.fromHook")(function* (
        name: HookHarnessName,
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
        const custom = runtimes[claim.harness].fromClaim;
        if (custom !== undefined) return custom(claim, session);
        return {
          name: claim.harness,
          session: claim.id,
          agent: claim.agent,
        };
      };

      const ownerLives = Effect.fn("Harnesses.ownerLives")(function* (
        sessionOwner: SessionOwner,
        session: SessionLifecycle | null,
        sessionId: string,
      ): Effect.fn.Return<boolean> {
        if (session !== null && !isSessionLive(session)) {
          return false;
        }
        switch (sessionOwner.kind) {
          case "unowned":
            return false;
          case "pid":
          case "app-server":
            return yield* proc.pidAlive(sessionOwner.pid);
          case "job":
            return yield* claude.jobLives(sessionOwner.dir);
          case "conversation":
            return yield* claude.conversationLives(session, sessionOwner.pid);
          case "app":
            return yield* claude.appLives(sessionId, sessionOwner.recordPath);
          case "codex-chat":
            return yield* codex.chatExists(session);
          case "antigravity":
            return yield* antigravity.ownerLives(sessionId, sessionOwner.pid);
          case "t3-code":
            return yield* t3Code.ownerLives(sessionId, sessionOwner.stateDir);
        }
      });

      const hooksCarry = (harness: HarnessInstance): Effect.Effect<boolean> => {
        const mode = SPECS_BY_NAME[harness.name].deliveryAck;
        return mode === "on_return" || mode === "transcript"
          ? hooksRanFor(harness.session)
          : Effect.succeed(false);
      };

      const watcherLive = (
        harness: HarnessInstance,
        listening: boolean,
      ): Effect.Effect<boolean> => {
        const custom = runtimes[harness.name].watcherLive;
        if (custom !== undefined) return custom(harness, listening);
        return listening ? Effect.succeed(true) : hooksCarry(harness);
      };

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
        spec: (name) => (isHarnessName(name) ? SPECS_BY_NAME[name] : undefined),
        specFor: (name) => SPECS_BY_NAME[name],
        fromEnv,
        fromHook,
        fromClaim,
        owner: (harness) => runtimes[harness.name].owner(harness),
        ownerLives,
        sessionName: (claim, session) =>
          isHarnessName(claim.harness)
            ? (runtimes[claim.harness].sessionName?.(claim, session) ??
              Effect.succeed(null))
            : Effect.succeed(null),
        liveTurn: (harness) =>
          runtimes[harness.name].liveTurn?.(harness) ?? Effect.succeed(null),
        doing: (harness, opened) =>
          runtimes[harness.name].doing?.(harness, opened) ?? Effect.succeed(null),
        lastAnswer: (harness, opened, closed) =>
          runtimes[harness.name].lastAnswer?.(harness, opened, closed) ??
          Effect.succeed(null),
        nudge: (harness, line, options) =>
          runtimes[harness.name].nudge?.(harness, line, options) ??
          Effect.succeed(false),
        sidecarUrl: (harness) =>
          runtimes[harness.name].sidecarUrl?.() ?? Effect.succeed(null),
        openPreview: (harness, url) =>
          runtimes[harness.name].openPreview?.(harness, url) ?? Effect.succeed(false),
        t3Provider: (sessionId) => t3Code.providerFor(sessionId),
        watchesBetweenTurns: (harness) =>
          runtimes[harness.name].watchesBetweenTurns?.() ?? Effect.succeed(false),
        movedFrom: (harness) =>
          runtimes[harness.name].movedFrom?.(harness) ?? Effect.succeed(null),
        sessionOpen: (harness) =>
          runtimes[harness.name].sessionOpen?.(harness) ?? Effect.succeed(true),
        inputWakes: (harness) =>
          runtimes[harness.name].inputWakes?.(harness) ?? Effect.succeed(false),
        messageIdentity,
        normalizeHookPayload: (name, payload) =>
          runtimes[name].normalizeHookPayload?.(payload) ?? Effect.succeed(payload),
        formatHookContext: (name, event, message) =>
          runtimes[name].formatHookContext?.(event, message) ??
          defaultHookContext(event, message),
        reconcileTurn: (harness, payload, expected) =>
          runtimes[harness.name].reconcileTurn?.(harness, payload, expected) ??
          Effect.succeed(expected),
        enteredContext: (harness, payload, marker) =>
          runtimes[harness.name].enteredContext?.(harness, payload, marker) ??
          Effect.succeed([]),
        keptContext: (harness, marker) =>
          runtimes[harness.name].keptContext?.(harness, marker) ?? Effect.succeed([]),
        transcriptPath: (harness) =>
          runtimes[harness.name].transcriptPath?.(harness.session) ?? Effect.undefined,
        hooksCarry,
        standsAside: (harness) =>
          runtimes[harness.name].standsAside?.(harness) ?? Effect.succeed(false),
        hooksSilent: (harness) =>
          runtimes[harness.name].hooksSilent?.() ?? Effect.succeed(false),
        turnTakesInput: (harness) => hooksRanFor(harness.session),
        watcherLive,
        inputReaches: (harness) =>
          runtimes[harness.name].inputReaches?.(harness) ?? Effect.succeed(true),
        processRuns: (harness) =>
          runtimes[harness.name].processRuns?.() ?? Effect.succeed(true),
        runAck: (name, command) =>
          (name !== null ? runtimes[name].runAck?.(command) : undefined) ??
          `start \`${command}\` as the next background task`,
        inputUnpicked: (harness, pageDir, listening) =>
          runtimes[harness.name].inputUnpicked(pageDir, listening),
        nothingListening: (harness, pageDir, listening) =>
          runtimes[harness.name].nothingListening?.(pageDir, listening) ??
          `no watcher listening on ${pageDir}.`,
        retitle: (sessionId, questions) =>
          claude.runtime.retitle?.(sessionId, questions) ?? Effect.succeed(null),
        retireDead: antigravity.retireDead,
      });
    }),
  );
}

export { questionsTitle, uncountedName } from "./claude-code";
export {
  ENVIRONMENT_SPECS,
  type HarnessInstance,
  type HarnessName,
  SCRUBBED_IDENTITY_OVERLAY,
};
