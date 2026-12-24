/**
 * Service boundaries between `server/serving/` and pluggable agent/render
 * subsystems (`PresenceProvider`, `WakeNotifier`, `HandoverRunner`,
 * `LlmProvider`).
 */
import {
  Clock,
  Context,
  Data,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Ref,
} from "effect";
import { claimIsActive, pageClaim } from "../agents/claims";
import { HarnessReaders, type LiveTurn } from "../agents/harnesses";
import {
  type PagePresence,
  pageAgent,
  presence as readLivePresence,
} from "../agents/presence";
import { FileLock } from "../platform/file-lock";
import { type Turn, claimantTurn } from "../records/activity";
import {
  type EventRecord,
  acknowledged,
  unacknowledged,
} from "../records/events";
import type { DrawnVisual } from "../records/render-reading";
import { type RecordCorruptError, canonicalJsonString } from "../storage/records";
import { StateHome, sha256Hex } from "../storage/state-home";

/** Freshness cache window for live process/harness presence facts. */
export const PRESENCE_CACHE_MS = 2_000;

export interface LivePresenceFacts {
  readonly listening: boolean;
  readonly unanswered_wake: string | null;
  readonly session_alive: boolean | null;
  readonly live_turn: LiveTurn | null;
  readonly session_name: string | null;
  readonly input_wakes: boolean;
}

/**
 * 8-hex-char fingerprint of live presence facts carried as the second half of
 * a served reading token.
 */
export const presenceFingerprint = (
  present: Pick<
    PagePresence,
    | "listening"
    | "unanswered_wake"
    | "session_alive"
    | "live_turn"
    | "session_name"
    | "input_wakes"
  >,
): string =>
  sha256Hex(
    canonicalJsonString([
      present.listening,
      present.unanswered_wake,
      present.session_alive,
      present.live_turn,
      present.session_name,
      present.input_wakes,
    ]),
  ).slice(0, 8);

const snapshotPresence = (events: ReadonlyArray<EventRecord>): PagePresence => {
  const cursor = acknowledged(events);
  const userUnacknowledged = unacknowledged(events, cursor).filter(
    (e) => e.author === "user",
  ).length;
  return {
    handover: {},
    listening: false,
    unanswered_wake: null,
    session_alive: null,
    live_turn: null,
    session_name: null,
    input_wakes: false,
    cursor,
    user_unacknowledged: userUnacknowledged,
    agent: pageAgent(null, events),
    claim_session: null,
    turn: null,
    turn_closed: null,
    turn_opened: null,
    session_began: null,
    claimed_at: null,
    turn_takes_input: false,
    session_cwd: null,
  };
};

export interface PresenceProviderService {
  readonly readPresence: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    options?: { readonly process?: boolean },
  ) => Effect.Effect<
    PagePresence,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly liveFacts: (
    pageDir: string,
  ) => Effect.Effect<
    LivePresenceFacts,
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly presenceReading: (
    pageDir: string,
    filesToken: string,
  ) => Effect.Effect<string, RecordCorruptError | PlatformError.PlatformError>;
  readonly claimantReading: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
  ) => Effect.Effect<
    { readonly presence: PagePresence; readonly turn: Turn },
    RecordCorruptError | PlatformError.PlatformError
  >;
  readonly isHeldByActiveSession: (
    pageDir: string,
  ) => Effect.Effect<boolean, RecordCorruptError | PlatformError.PlatformError>;
}

interface CachedPresenceToken {
  readonly filesToken: string;
  readonly expiresAtMs: number;
  readonly token: string;
}

export class PresenceProvider extends Context.Service<
  PresenceProvider,
  PresenceProviderService
>()("leaf/server/serving/PresenceProvider") {
  static readonly layer: Layer.Layer<
    PresenceProvider,
    never,
    FileSystem.FileSystem | Path.Path | FileLock | StateHome | HarnessReaders
  > = Layer.effect(
    PresenceProvider,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const fileLock = yield* FileLock;
      const stateHome = yield* StateHome;
      const readers = yield* HarnessReaders;
      const cacheRef = yield* Ref.make(new Map<string, CachedPresenceToken>());

      const provideDeps = <A, E>(
        eff: Effect.Effect<
          A,
          E,
          FileSystem.FileSystem | Path.Path | FileLock | StateHome | HarnessReaders
        >,
      ): Effect.Effect<A, E> =>
        eff.pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
          Effect.provideService(FileLock, fileLock),
          Effect.provideService(StateHome, stateHome),
          Effect.provideService(HarnessReaders, readers),
        );

      const readPresence: PresenceProviderService["readPresence"] = (
        pageDir,
        events,
        options,
      ) =>
        options?.process === false
          ? Effect.succeed(snapshotPresence(events))
          : provideDeps(readLivePresence(pageDir, events));

      const liveFacts: PresenceProviderService["liveFacts"] = (pageDir) =>
        provideDeps(readLivePresence(pageDir, [])).pipe(
          Effect.map((p) => ({
            listening: p.listening,
            unanswered_wake: p.unanswered_wake,
            session_alive: p.session_alive,
            live_turn: p.live_turn,
            session_name: p.session_name,
            input_wakes: p.input_wakes,
          })),
        );

      const presenceReading: PresenceProviderService["presenceReading"] =
        Effect.fn("PresenceProvider.presenceReading")(function* (
          pageDir,
          filesToken,
        ) {
          const nowMs = yield* Clock.currentTimeMillis;
          const existing = (yield* Ref.get(cacheRef)).get(pageDir);
          if (
            existing !== undefined &&
            existing.filesToken === filesToken &&
            nowMs < existing.expiresAtMs
          ) {
            return existing.token;
          }
          const token = presenceFingerprint(yield* liveFacts(pageDir));
          yield* Ref.update(cacheRef, (current) => {
            const next = new Map(current);
            next.set(pageDir, {
              filesToken,
              expiresAtMs: nowMs + PRESENCE_CACHE_MS,
              token,
            });
            return next;
          });
          return token;
        });

      const claimantReading: PresenceProviderService["claimantReading"] =
        Effect.fn("PresenceProvider.claimantReading")(function* (
          pageDir,
          events,
        ) {
          const present = yield* provideDeps(readLivePresence(pageDir, events));
          const turn = claimantTurn(present, events, yield* DateTime.now);
          return { presence: present, turn };
        });

      const isHeldByActiveSession: PresenceProviderService["isHeldByActiveSession"] =
        (pageDir) =>
          provideDeps(
            pageClaim(pageDir).pipe(
              Effect.flatMap((claim) =>
                claim === null ? Effect.succeed(false) : claimIsActive(claim),
              ),
            ),
          );

      return PresenceProvider.of({
        readPresence,
        liveFacts,
        presenceReading,
        claimantReading,
        isHeldByActiveSession,
      });
    }),
  );
}

export interface WakeNotifierService {
  readonly wakePage: (
    pageDir: string,
    admittedEvent: EventRecord,
  ) => Effect.Effect<void>;
  readonly wakeInterrupted: (
    pageDir: string,
    live: LivePresenceFacts,
  ) => Effect.Effect<void>;
  readonly wakeRetryAt: (pageDir: string) => Effect.Effect<number | null>;
  readonly nameAdmittedThread: (
    pageDir: string,
    eventId: string,
  ) => Effect.Effect<void>;
  readonly titleUntitledThreads: (pageDir: string) => Effect.Effect<boolean>;
}

export class WakeNotifier extends Context.Service<
  WakeNotifier,
  WakeNotifierService
>()("leaf/server/serving/WakeNotifier") {
  static readonly layer: Layer.Layer<WakeNotifier> = Layer.succeed(
    WakeNotifier,
    {
      wakePage: () => Effect.void,
      wakeInterrupted: () => Effect.void,
      wakeRetryAt: () => Effect.succeed(null),
      nameAdmittedThread: () => Effect.void,
      titleUntitledThreads: () => Effect.succeed(false),
    },
  );
}

interface HandoverRunOutcome {
  readonly outcome:
    | "read"
    | "source-refused"
    | "unread"
    | "timed-out"
    | "failed";
  readonly dataVersion: string | null;
  readonly findings: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly visuals: Readonly<Record<string, DrawnVisual>>;
  readonly findingCodes: ReadonlyArray<string>;
}

export interface HandoverRunnerService {
  readonly runRenderPass: (
    pageDir: string,
    digest: string,
  ) => Effect.Effect<HandoverRunOutcome>;
}

export class HandoverRunner extends Context.Service<
  HandoverRunner,
  HandoverRunnerService
>()("leaf/server/serving/HandoverRunner") {
  static readonly layer: Layer.Layer<HandoverRunner> = Layer.succeed(
    HandoverRunner,
    {
      runRenderPass: () =>
        Effect.succeed({
          outcome: "unread",
          dataVersion: null,
          findings: [],
          visuals: {},
          findingCodes: [],
        }),
    },
  );
}

export class LlmProviderError extends Data.TaggedError("LlmProviderError")<{
  readonly reason: string;
  readonly status: number;
}> {}

export interface LlmProviderService {
  readonly generate: (
    pageDir: string,
    posted: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<unknown, LlmProviderError>;
}

export class LlmProvider extends Context.Service<
  LlmProvider,
  LlmProviderService
>()("leaf/server/serving/LlmProvider") {
  static readonly layer: Layer.Layer<LlmProvider> = Layer.succeed(
    LlmProvider,
    {
      generate: () =>
        Effect.fail(
          new LlmProviderError({
            reason: "LLM access is not configured on this server.",
            status: 503,
          }),
        ),
    },
  );
}
