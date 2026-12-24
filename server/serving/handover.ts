/**
 * Background handover render-check pass.
 *
 * Waits for a live claimant to hand the page over (`sourceHandedOver`) and for
 * authored files to sit quiet for `QUIET_S` (10s), then runs one render pass
 * via the pluggable `HandoverRunner` service, appends only newly-discovered
 * findings (`untold`) as a `render` event, wakes the agent on failures, and
 * records the reading in `<pageDir>/render-reading@1.json`.
 */
import {
  Clock,
  Config,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Predicate,
  Queue,
  Scope,
} from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { type RefusedError } from "../platform/refusals";
import {
  type Activation,
  activateSource,
  withActivatedPage,
} from "../records/activation";
import { sourceHandedOver } from "../records/activity";
import { readEvents, requiresAgentAttention } from "../records/events";
import { noteObservation } from "../records/observations";
import {
  type DrawnVisual,
  type RenderReadingRecord,
  readRenderReading,
  writeRenderReading,
} from "../records/render-reading";
import { RevisionCache, loadRevision, revisionWritten } from "../source/revisions";
import type { RecordCorruptError } from "../storage/records";
import { sourceReadings } from "./page-inputs";
import {
  HandoverRunner,
  PresenceProvider,
  WakeNotifier,
} from "./services";

const HANDOVER_PASS_ENV = "LEAF_RENDER_PASS";
const QUIET_MS = 10_000;

const findingPlace = (
  finding: Readonly<Record<string, unknown>>,
): readonly [code: string, named: string] => {
  const code = Predicate.isString(finding["code"]) ? finding["code"] : "";
  const values = Predicate.isObject(finding["values"]) ? finding["values"] : {};
  const at = Predicate.isString(finding["at"]) && finding["at"].length > 0
    ? finding["at"]
    : undefined;
  const thread =
    Predicate.isString(values["thread"]) && values["thread"].length > 0
      ? values["thread"]
      : undefined;
  const text = Predicate.isString(values["text"]) ? values["text"] : "";
  return [code, at ?? thread ?? text];
};

/**
 * Filter `findings` to those not already present in `before` (by `(code, place)`),
 * stripping raw measurement `values` as carried by `render` events
 *.
 */
export const untold = (
  before: RenderReadingRecord | null,
  findings: ReadonlyArray<Readonly<Record<string, unknown>>>,
): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  const heard = new Set<string>();
  for (const prev of before?.findings ?? []) {
    const [code, named] = findingPlace(prev);
    heard.add(`${code}\0${named}`);
  }
  const out: Array<Readonly<Record<string, unknown>>> = [];
  for (const finding of findings) {
    const [code, named] = findingPlace(finding);
    if (heard.has(`${code}\0${named}`)) continue;
    const { values: _values,...withoutValues } = finding;
    out.push(withoutValues);
  }
  return out;
};

const hasRead = (
  reading: RenderReadingRecord | null,
  digest: string,
): boolean => reading !== null && reading.digest === digest;

const liveDigest = Effect.fnUntraced(function* (
  pageDir: string,
  activation: Activation,
): Effect.fn.Return<
  readonly [revision: number, digest: string] | null,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  if (activation.revision === null) return null;
  const loaded = yield* loadRevision(pageDir, activation.revision);
  return [activation.revision, loaded.artifact.digest] as const;
});

const unreadDigest = Effect.fnUntraced(function* (
  pageDir: string,
): Effect.fn.Return<
  string | null,
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> {
  const activation = yield* activateSource(pageDir).pipe(
    Effect.catchTags({
      EventRefusedError: () =>
        Effect.succeed<Activation>({ revision: null, error: null, created: false }),
      DuplicateEventIdError: () =>
        Effect.succeed<Activation>({ revision: null, error: null, created: false }),
    }),
  );
  const live = yield* liveDigest(pageDir, activation);
  if (live === null) return null;
  const prior = yield* readRenderReading(pageDir);
  return hasRead(prior, live[1]) ? null : live[1];
});

const tellFindings = Effect.fn("handover.tellFindings")(function* (
  pageDir: string,
  digest: string,
  dataVersion: string | null,
  findings: ReadonlyArray<Readonly<Record<string, unknown>>>,
  visuals: Readonly<Record<string, DrawnVisual>>,
): Effect.fn.Return<
  ReadonlyArray<Readonly<Record<string, unknown>>>,
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | WakeNotifier
> {
  const wake = yield* WakeNotifier;
  return yield* withActivatedPage(pageDir, (ctx) =>
    Effect.gen(function* () {
      const live = yield* liveDigest(pageDir, ctx.activation);
      const before = yield* readRenderReading(pageDir);
      if (live === null || live[1] !== digest || hasRead(before, digest)) {
        return [] as ReadonlyArray<Readonly<Record<string, unknown>>>;
      }
      const newlyFound = untold(before, findings);
      if (newlyFound.length > 0) {
        const { record } = yield* ctx.tx
         .appendAdmitted({
            kind: "render",
            author: "page",
            revision: live[0],
            findings: newlyFound,
          })
         .pipe(
            Effect.catchTags({
              EventRefusedError: () =>
                Effect.succeed({ record: null, appended: false }),
              DuplicateEventIdError: () =>
                Effect.succeed({ record: null, appended: false }),
            }),
          );
        if (record !== null && requiresAgentAttention(record)) {
          yield* wake.wakePage(pageDir, record).pipe(Effect.ignore);
        }
      }
      yield* writeRenderReading(pageDir, digest, dataVersion, findings, visuals);
      return newlyFound;
    }),
  ).pipe(
    Effect.catchTags({
      EventRefusedError: () =>
        Effect.succeed([] as ReadonlyArray<Readonly<Record<string, unknown>>>),
      DuplicateEventIdError: () =>
        Effect.succeed([] as ReadonlyArray<Readonly<Record<string, unknown>>>),
    }),
  );
});

/**
 * Run one handover render pass for `pageDir` if its live revision has not yet
 * been read, recording the `render_pass` observation.
 */
export const readAndTell = Effect.fn("handover.readAndTell")(function* (
  pageDir: string,
): Effect.fn.Return<
  void,
  | RefusedError
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  | FileSystem.FileSystem
  | Path.Path
  | FileLock
  | RevisionCache
  | HandoverRunner
  | WakeNotifier
> {
  const digest = yield* unreadDigest(pageDir);
  if (digest === null) return;
  const runner = yield* HandoverRunner;
  const startedMs = yield* Clock.currentTimeMillis;
  const result = yield* runner.runRenderPass(pageDir, digest);
  let told: ReadonlyArray<Readonly<Record<string, unknown>>> = [];
  if (result.outcome === "read" || result.outcome === "timed-out") {
    told = yield* tellFindings(
      pageDir,
      digest,
      result.dataVersion,
      result.findings,
      result.visuals,
    );
  }
  const durationMs = Math.max(0, (yield* Clock.currentTimeMillis) - startedMs);
  yield* noteObservation(
    pageDir,
    {
      type: "render_pass",
      outcome: result.outcome,
      durationMs,
      findingCodes: result.findingCodes,
      told: told.length,
    },
    { source: "server" },
  );
});

export interface HandoverPassHandle {
  /** Signal that page inputs or presence moved (`PageListingPublisher.moved`). */
  readonly notifyMoved: Effect.Effect<void>;
  /** Inspect once whether a handover render pass is due right now (returns ms to wait or null). */
  readonly look: Effect.Effect<number | null, unknown>;
}

/**
 * Start a scoped background Effect fiber that runs handover render checks once
 * a live claimant hands the page over and authored files stay quiet for `quietMs`.
 */
export const startHandoverPass = Effect.fn("handover.startHandoverPass")(
  function* (options: {
    readonly pageDir: string;
    readonly quietMs?: number | undefined;
  }): Effect.fn.Return<
    HandoverPassHandle,
    never,
    | Scope.Scope
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | RevisionCache
    | PresenceProvider
    | HandoverRunner
    | WakeNotifier
  > {
    const scope = yield* Scope.Scope;
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const revisionCache = yield* RevisionCache;
    const presenceProvider = yield* PresenceProvider;
    const handoverRunner = yield* HandoverRunner;
    const wakeNotifier = yield* WakeNotifier;

    const quietMs = options.quietMs ?? QUIET_MS;
    const movedQueue = yield* Queue.sliding<void>(1);
    let settledSource: string | null = null;

    const look: Effect.Effect<number | null, unknown> = Effect.gen(function* () {
      const [sourceToken] = yield* sourceReadings(options.pageDir);
      if (sourceToken === settledSource) return null;
      const events = yield* readEvents(options.pageDir);
      const { presence: present, turn } =
        yield* presenceProvider.claimantReading(options.pageDir, events);
      const savedNs = yield* revisionWritten(options.pageDir);
      if (
        present.session_alive !== true ||
        !sourceHandedOver(present, turn, savedNs)
      ) {
        return null;
      }
      const nowMs = yield* Clock.currentTimeMillis;
      const quietUntilMs = Number(savedNs) / 1_000_000 + quietMs;
      if (quietUntilMs > nowMs) {
        return Math.ceil(quietUntilMs - nowMs);
      }
      yield* readAndTell(options.pageDir);
      settledSource = sourceToken;
      return null;
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
      Effect.provideService(FileLock, fileLock),
      Effect.provideService(RevisionCache, revisionCache),
      Effect.provideService(PresenceProvider, presenceProvider),
      Effect.provideService(HandoverRunner, handoverRunner),
      Effect.provideService(WakeNotifier, wakeNotifier),
    );

    const disabledOpt = yield* Config.option(
      Config.String(HANDOVER_PASS_ENV),
    ).pipe(Effect.orElseSucceed(() => Option.none<string>()));
    const disabled =
      Option.isSome(disabledOpt) && disabledOpt.value === "off";

    if (!disabled) {
      const loop = Effect.gen(function* () {
        while (true) {
          const waitMs = yield* look.pipe(
            Effect.orElseSucceed((): number | null => null),
          );
          if (waitMs !== null && waitMs > 0) {
            yield* Queue.take(movedQueue).pipe(
              Effect.timeoutOption(Duration.millis(waitMs)),
            );
          } else {
            yield* Queue.take(movedQueue);
          }
        }
      });
      const fiber = yield* Effect.forkIn(loop, scope);
      yield* Scope.addFinalizer(scope, Fiber.interrupt(fiber));
    }

    return {
      notifyMoved: Queue.offer(movedQueue, undefined).pipe(Effect.asVoid),
      look,
    };
  },
);
