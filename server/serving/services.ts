/**
 * Service boundaries between `server/serving/` and pluggable agent/render
 * subsystems (`PresenceProvider`, `WakeNotifier`, `HandoverRunner`,
 * `LlmProvider`), with live production layers wired to Stage 3B-2's unified
 * `@1` `Presence`, `Claims`, `Wake`, `ThreadTitles`, `Harnesses`, and
 * `Inference` services.
 */
import {
  Context,
  Data,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Scope,
} from "effect";
import { Claims } from "../agents/claims";
import { Harnesses } from "../agents/harnesses/index";
import { Inference } from "../agents/inference/index";
import {
  type LiveFacts,
  PRESENCE_CACHE_TTL,
  type PagePresence,
  Presence,
  presenceFingerprint,
} from "../agents/presence";
import { ThreadTitles } from "../agents/thread-titles";
import { Wake } from "../agents/wake";
import { FileLock } from "../platform/file-lock";
import { findingToJson } from "../platform/refusals";
import type { Turn } from "../records/activity";
import { type EventRecord, readEvents } from "../records/events";
import type { DrawnVisual } from "../records/render-reading";
import { checkSource } from "../records/source-checks";
import { withPageTransaction } from "../records/transaction";
import { RevisionCache } from "../source/revisions";
import type { RecordCorruptError } from "../storage/records";

/** Freshness cache window for live process/harness presence facts (2 s). */
export const PRESENCE_CACHE_MS: number = Duration.toMillis(PRESENCE_CACHE_TTL);

export type LivePresenceFacts = LiveFacts;

export { presenceFingerprint };

export interface PresenceProviderService {
  readonly readPresence: (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    options?: { readonly process?: boolean },
  ) => Effect.Effect<PagePresence, RecordCorruptError | PlatformError.PlatformError>;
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

export class PresenceProvider extends Context.Service<
  PresenceProvider,
  PresenceProviderService
>()("leaf/server/serving/PresenceProvider") {
  static readonly liveLayer: Layer.Layer<PresenceProvider, never, Presence | Claims> =
    Layer.effect(
      PresenceProvider,
      Effect.gen(function* () {
        const presence = yield* Presence;
        const claims = yield* Claims;

        return PresenceProvider.of({
          readPresence: (pageDir, events, options) =>
            presence.presence(pageDir, events, options),
          liveFacts: (pageDir) =>
            claims
              .read(pageDir)
              .pipe(Effect.flatMap((resolved) => presence.liveFacts(pageDir, resolved))),
          presenceReading: (pageDir, filesToken) =>
            presence.presenceReading(pageDir, filesToken),
          claimantReading: (pageDir, events) =>
            presence
              .claimantReading(pageDir, events)
              .pipe(Effect.map(([present, turn]) => ({ presence: present, turn }))),
          isHeldByActiveSession: (pageDir) =>
            claims.holder(pageDir).pipe(Effect.map((holder) => holder !== null)),
        });
      }),
    );

  static readonly layer: Layer.Layer<PresenceProvider, never, Presence | Claims> =
    PresenceProvider.liveLayer;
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

export class WakeNotifier extends Context.Service<WakeNotifier, WakeNotifierService>()(
  "leaf/server/serving/WakeNotifier",
) {
  static readonly liveLayer: Layer.Layer<
    WakeNotifier,
    never,
    | Wake
    | ThreadTitles
    | Claims
    | Harnesses
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | RevisionCache
  > = Layer.effect(
    WakeNotifier,
    Effect.gen(function* () {
      const layerScope = yield* Scope.Scope;
      const wake = yield* Wake;
      const threadTitles = yield* ThreadTitles;
      const claims = yield* Claims;
      const harnesses = yield* Harnesses;
      const txnDeps = yield* Effect.context<
        FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
      >();
      const provideTxn = Effect.provideContext(txnDeps);

      return WakeNotifier.of({
        wakePage: (pageDir, _admittedEvent) =>
          provideTxn(
            withPageTransaction(pageDir, {}, (txn) => wake.wakePage(txn)),
          ).pipe(Effect.asVoid, Effect.ignore),

        wakeInterrupted: (pageDir, live) =>
          wake.wakeInterrupted(pageDir, live).pipe(Effect.asVoid, Effect.ignore),

        wakeRetryAt: (pageDir) =>
          claims.read(pageDir).pipe(
            Effect.flatMap((resolved) => wake.wakeRetryAt(resolved)),
            // `Wake.wakeRetryAt` returns POSIX epoch seconds; listing publisher compares epoch ms.
            Effect.map((seconds) => (seconds !== null ? seconds * 1000 : null)),
            Effect.orElseSucceed(() => null),
          ),

        nameAdmittedThread: (pageDir, eventId) =>
          Effect.gen(function* () {
            const holder = yield* claims.holder(pageDir);
            if (holder === null) return;
            const harness = harnesses.fromClaim(holder.claim, holder.session);
            if (harness === null) return;
            if (harnesses.specFor(harness.name).inference === null) return;
            yield* threadTitles
              .nameAdmittedThread(
                threadTitles.generatorForHarness(harness),
                pageDir,
                eventId,
                harness.session,
                harness.name,
              )
              .pipe(Effect.provideService(Scope.Scope, layerScope));
          }).pipe(Effect.ignore),

        titleUntitledThreads: (pageDir) =>
          threadTitles
            .titleUntitledThreads(pageDir)
            .pipe(
              Effect.provideService(Scope.Scope, layerScope),
              Effect.orElseSucceed(() => false),
            ),
      });
    }),
  );

  /** No-op placeholder strictly for unit tests that stub wakes. */
  static readonly noopLayer: Layer.Layer<WakeNotifier> = Layer.succeed(WakeNotifier, {
    wakePage: () => Effect.void,
    wakeInterrupted: () => Effect.void,
    wakeRetryAt: () => Effect.succeed(null),
    nameAdmittedThread: () => Effect.void,
    titleUntitledThreads: () => Effect.succeed(false),
  });
}

export interface HandoverRunOutcome {
  readonly outcome: "read" | "source-refused" | "unread" | "timed-out" | "failed";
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
  /**
   * Live handover pass runner: validates the saved revision's static source
   * checks (`source-refused` when broken) and reports `"unread"` when static
   * checks pass until the Stage 3C-1 headless render pass is attached.
   */
  static readonly liveLayer: Layer.Layer<
    HandoverRunner,
    never,
    FileSystem.FileSystem | Path.Path | RevisionCache
  > = Layer.effect(
    HandoverRunner,
    Effect.gen(function* () {
      const deps = yield* Effect.context<
        FileSystem.FileSystem | Path.Path | RevisionCache
      >();
      const provide = Effect.provideContext(deps);

      return HandoverRunner.of({
        runRenderPass: (pageDir) =>
          provide(
            Effect.gen(function* () {
              const events = yield* readEvents(pageDir);
              const checked = yield* checkSource(pageDir, events);
              if (checked.errors.length > 0) {
                return {
                  outcome: "source-refused" as const,
                  dataVersion: null,
                  findings: checked.errors.map((f) =>
                    findingToJson(f, { text: true }),
                  ),
                  visuals: {},
                  findingCodes: checked.errors.map((f) => f.code),
                };
              }
              return {
                outcome: "unread" as const,
                dataVersion: null,
                findings: [],
                visuals: {},
                findingCodes: [],
              };
            }),
          ).pipe(
            Effect.orElseSucceed(
              (): HandoverRunOutcome => ({
                outcome: "failed",
                dataVersion: null,
                findings: [],
                visuals: {},
                findingCodes: [],
              }),
            ),
          ),
      });
    }),
  );

  /** No-op placeholder strictly for unit tests. */
  static readonly noopLayer: Layer.Layer<HandoverRunner> = Layer.succeed(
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

export class LlmProvider extends Context.Service<LlmProvider, LlmProviderService>()(
  "leaf/server/serving/LlmProvider",
) {
  static readonly liveLayer: Layer.Layer<LlmProvider, never, Inference> = Layer.effect(
    LlmProvider,
    Effect.gen(function* () {
      const inference = yield* Inference;
      return LlmProvider.of({
        generate: (pageDir, posted) =>
          inference.generateForPage(pageDir, posted).pipe(
            Effect.mapError(
              (err) =>
                new LlmProviderError({
                  reason: err.reason,
                  status: err.status ?? 502,
                }),
            ),
          ),
      });
    }),
  );

  /** Unavailable placeholder strictly for unit tests. */
  static readonly unavailableLayer: Layer.Layer<LlmProvider> = Layer.succeed(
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
