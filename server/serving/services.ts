/**
 * Service boundaries between `server/serving/` and pluggable wake/render
 * subsystems (`WakeNotifier`, `HandoverRunner`).
 */
import { Context, Effect, FileSystem, Layer, Path, Scope } from "effect";
import { Claims } from "../agents/claims";
import type { LiveFacts } from "../agents/presence";
import type { ResolvedClaim } from "../agents/schemas";
import { ThreadTitles } from "../agents/thread-titles";
import { Wake } from "../agents/wake";
import { FileLock } from "../platform/file-lock";
import type { EventRecord } from "../records/events";
import type { DrawnVisual } from "../records/render-reading";
import { withPageTransaction } from "../records/transaction";
import { RevisionCache } from "../source/revisions";
import { noteServerFault } from "./lifetime";

export interface WakeNotifierService {
  readonly wakePage: (
    pageDir: string,
    admittedEvent: EventRecord,
  ) => Effect.Effect<void>;
  readonly wakeInterrupted: (pageDir: string, live: LiveFacts) => Effect.Effect<void>;
  readonly wakeRetryAt: (
    pageDir: string,
    claim?: ResolvedClaim | null,
  ) => Effect.Effect<number | null>;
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
      const txnDeps = yield* Effect.context<
        FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
      >();
      const provideTxn = Effect.provideContext(txnDeps);
      const lastWakeErrors = new Map<string, string | null>();

      return WakeNotifier.of({
        wakePage: (pageDir, _admittedEvent) =>
          provideTxn(
            withPageTransaction(pageDir, {}, (txn) => wake.wakePage(txn)),
          ).pipe(
            Effect.tap(() => Effect.sync(() => lastWakeErrors.delete(pageDir))),
            Effect.asVoid,
            Effect.catch((err) =>
              provideTxn(
                noteServerFault(
                  pageDir,
                  "wake_failed",
                  err,
                  lastWakeErrors.get(pageDir) ?? null,
                ),
              ).pipe(
                Effect.tap((detail) =>
                  Effect.sync(() => {
                    lastWakeErrors.set(pageDir, detail);
                  }),
                ),
                Effect.asVoid,
              ),
            ),
          ),

        wakeInterrupted: (pageDir, live) =>
          wake.wakeInterrupted(pageDir, live).pipe(Effect.asVoid, Effect.ignore),

        wakeRetryAt: (pageDir, claim) =>
          (claim !== undefined ? Effect.succeed(claim) : claims.read(pageDir)).pipe(
            Effect.flatMap((resolved) => wake.wakeRetryAt(resolved)),
            // `Wake.wakeRetryAt` returns POSIX epoch seconds; listing publisher compares epoch ms.
            Effect.map((seconds) => (seconds !== null ? seconds * 1000 : null)),
            Effect.orElseSucceed(() => null),
          ),

        nameAdmittedThread: (pageDir, eventId) =>
          threadTitles
            .namePageMessage(pageDir, eventId)
            .pipe(Effect.provideService(Scope.Scope, layerScope), Effect.ignore),

        titleUntitledThreads: (pageDir) =>
          threadTitles.titleUntitledThreads(pageDir).pipe(
            Effect.provideService(Scope.Scope, layerScope),
            Effect.orElseSucceed(() => false),
          ),
      });
    }),
  );
}

export interface HandoverRunOutcome {
  readonly outcome:
    | "read"
    | "source-refused"
    | "unread"
    | "timed-out"
    | "failed"
    | "delegated";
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
>()("leaf/server/serving/HandoverRunner") {}
