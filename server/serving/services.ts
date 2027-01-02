/**
 * Service boundary between `server/serving/` and the wake subsystem.
 */
import { Context, Effect, FileSystem, Layer, Path, Scope } from "effect";
import { Claims } from "../agents/claims";
import { Completions } from "../agents/completions";
import { claudeCodePrompt } from "../agents/harnesses/claude-code";
import { type LiveFacts, Presence } from "../agents/presence";
import type { ResolvedClaim } from "../agents/schemas";
import { ThreadTitles } from "../agents/thread-titles";
import { Wake } from "../agents/wake";
import { FileLock } from "../platform/file-lock";
import { providing } from "../platform/util";
import { type EventRecord, readEvents } from "../records/events";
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
  /** End `turn` of the session that holds the page, as Esc does in its terminal, while
   *  `input` still waits on it: whether it ended, or null where the session didn't
   *  answer. What waits then wakes the session (`Wake.wakeInterrupted`). */
  readonly interrupt: (
    pageDir: string,
    input: string,
    turn: string,
  ) => Effect.Effect<boolean | null>;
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
    | Completions
    | Presence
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
      const completions = yield* Completions;
      const presence = yield* Presence;
      const provideTxn = yield* providing(
        FileSystem.FileSystem,
        Path.Path,
        FileLock,
        RevisionCache,
      );
      const lastWakeErrors = new Map<string, string | null>();

      const recordingFailure = <E>(
        pageDir: string,
        waking: Effect.Effect<
          boolean,
          E,
          FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
        >,
      ) =>
        provideTxn(waking).pipe(
          Effect.tap((woke) =>
            Effect.sync(() => {
              if (woke) lastWakeErrors.delete(pageDir);
            }),
          ),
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
        );

      return WakeNotifier.of({
        wakePage: (pageDir, _admittedEvent) =>
          recordingFailure(
            pageDir,
            withPageTransaction(pageDir, {}, (txn) => wake.wakePage(txn)),
          ),

        wakeInterrupted: (pageDir, live) =>
          recordingFailure(pageDir, wake.wakeInterrupted(pageDir, live)),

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

        interrupt: (pageDir, input, turn) =>
          provideTxn(
            Effect.gen(function* () {
              const { work } = yield* presence.readWork(
                pageDir,
                yield* readEvents(pageDir),
              );
              // The turn may be reading the input by now, which an interrupt would stop.
              const waits = work.activity.workflows.find(
                (each) => each.input === input,
              );
              const session = work.presence.claim_session;
              if (!session || waits?.waits_on?.turn !== turn) return false;
              const reply = yield* completions.ask(
                session,
                { turn, prompt: claudeCodePrompt(turn) },
                "10 seconds",
                "abort",
              );
              return reply["failed"] === undefined;
            }),
          ).pipe(Effect.orElseSucceed(() => null)),
      });
    }),
  );
}
