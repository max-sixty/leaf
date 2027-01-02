/**
 * Background handoff render-check pass.
 *
 * Waits for a live claimant to hand the page over (`sourceHandedOff`) and for
 * authored files to sit quiet for `QUIET_MS`, then has a child process
 * (`leaf page _read`) draw the page, so that browser work never shares the server's
 * event loop. Each child opens a browser, so the pages of one process take turns
 * (`drawing`), since an agent often hands several over at once. The child appends only
 * newly-discovered findings (`untold`) as a `render` event, wakes the agent on failures,
 * and records the reading (`readAndTell`).
 */
import {
  Clock,
  Duration,
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Queue,
  Scope,
  Semaphore,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { SCRUBBED_IDENTITY_OVERLAY } from "../agents/harnesses/index";
import { Presence } from "../agents/presence";
import { leafServerSpawnSpec } from "../platform/detached";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import type { RefusedError } from "../platform/refusals";
import { elapsedMs, providing, readEnv, retryDelaySeconds } from "../platform/util";
import {
  type Activation,
  activateSource,
  withActivatedPage,
} from "../records/activation";
import { sourceHandedOff } from "../records/activity";
import {
  type EventRecord,
  readEvents,
  requiresAgentAttention,
} from "../records/events";
import { noteObservation } from "../records/observations";
import {
  type DrawnVisual,
  type RenderReadingRecord,
  readRenderReading,
  writeRenderReading,
} from "../records/render-reading";
import { RevisionCache, loadRevision, revisionWritten } from "../source/revisions";
import { pluginRoot } from "../storage/files";
import { sourceFingerprint } from "./page-inputs";
import { WakeNotifier } from "./services";

const HANDOVER_PASS_ENV = "LEAF_RENDER_PASS";
const QUIET_MS = 10_000;

const findingPlace = (
  finding: Readonly<Record<string, unknown>>,
): readonly [code: string, named: string] => {
  const code = Predicate.isString(finding["code"]) ? finding["code"] : "";
  const values = Predicate.isObject(finding["values"]) ? finding["values"] : {};
  const at =
    Predicate.isString(finding["at"]) && finding["at"].length > 0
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
 * stripping raw measurement `values` as carried by `render` events.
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
    const { values: _values, ...withoutValues } = finding;
    out.push(withoutValues);
  }
  return out;
};

type HandoffError =
  | RefusedError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError;

const hasRead = (reading: RenderReadingRecord | null, digest: string): boolean =>
  reading !== null && reading.digest === digest;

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
  HandoffError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> {
  const activation = yield* activateSource(pageDir);
  const live = yield* liveDigest(pageDir, activation);
  if (live === null) return null;
  const prior = yield* readRenderReading(pageDir);
  return hasRead(prior, live[1]) ? null : live[1];
});

const tellFindings = Effect.fn("handoff.tellFindings")(function* (
  pageDir: string,
  digest: string,
  dataVersion: string | null,
  findings: ReadonlyArray<Readonly<Record<string, unknown>>>,
  visuals: Readonly<Record<string, DrawnVisual>>,
): Effect.fn.Return<
  ReadonlyArray<Readonly<Record<string, unknown>>>,
  HandoffError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache | WakeNotifier
> {
  const wake = yield* WakeNotifier;
  const { newlyFound, wakeEvent } = yield* withActivatedPage(pageDir, (ctx) =>
    Effect.gen(function* () {
      const live = yield* liveDigest(pageDir, ctx.activation);
      const before = yield* readRenderReading(pageDir);
      if (live === null || live[1] !== digest || hasRead(before, digest)) {
        return {
          newlyFound: [] as ReadonlyArray<Readonly<Record<string, unknown>>>,
          wakeEvent: null,
        };
      }
      const found = untold(before, findings);
      let wakeEvent: EventRecord | null = null;
      if (found.length > 0) {
        const { record } = yield* ctx.tx
          .appendAdmitted({
            kind: "render",
            author: "page",
            revision: live[0],
            findings: found,
          })
          .pipe(
            Effect.catchTag("RefusedError", () => Effect.succeed({ record: null })),
          );
        if (record !== null && requiresAgentAttention(record)) {
          wakeEvent = record;
        }
      }
      yield* writeRenderReading(pageDir, digest, dataVersion, findings, visuals);
      return { newlyFound: found, wakeEvent };
    }),
  );
  if (wakeEvent !== null) {
    yield* wake.wakePage(pageDir, wakeEvent);
  }
  return newlyFound;
});

/** What drawing the page once came to. */
export interface RenderPass {
  readonly outcome: "read" | "source-refused" | "unread" | "timed-out" | "failed";
  /** The digest of the source it froze to draw, where it drew one. */
  readonly digest?: string | undefined;
  readonly dataVersion: string | null;
  readonly findings: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly visuals: Readonly<Record<string, DrawnVisual>>;
  readonly findingCodes: ReadonlyArray<string>;
}

/** Record a pass that began at `startedMs` as a `render_pass` observation. */
const notePass = Effect.fnUntraced(function* (
  pageDir: string,
  startedMs: number,
  pass: Pick<RenderPass, "outcome" | "findingCodes">,
  told: number,
) {
  yield* noteObservation(
    pageDir,
    {
      type: "render_pass",
      outcome: pass.outcome,
      durationMs: yield* elapsedMs(startedMs),
      findingCodes: pass.findingCodes,
      told,
    },
    { source: "server" },
  );
});

/**
 * Take the render pass `draw` for `pageDir` if its live revision has not yet
 * been read, recording the `render_pass` observation.
 */
export const readAndTell = Effect.fn("handoff.readAndTell")(function* <R>(
  pageDir: string,
  draw: Effect.Effect<RenderPass, never, R>,
) {
  const digest = yield* unreadDigest(pageDir);
  if (digest === null) return;
  const startedMs = yield* Clock.currentTimeMillis;
  const result = yield* draw;
  let told: ReadonlyArray<Readonly<Record<string, unknown>>> = [];
  if (result.outcome === "read" || result.outcome === "timed-out") {
    told = yield* tellFindings(
      pageDir,
      result.digest ?? digest,
      result.dataVersion,
      result.findings,
      result.visuals,
    );
  }
  yield* notePass(pageDir, startedMs, result, told.length);
});

/**
 * Held through a page's whole look, so that what makes a draw due still holds when its
 * turn comes: the child draws whatever version is live.
 */
export const drawing = Semaphore.makeUnsafe(1);

/** Run `leaf page _read` in a child process, noting one that ends without a reading. */
const readInChild = Effect.fn("handoff.readInChild")(function* (pageDir: string) {
  const pathService = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const startedMs = yield* Clock.currentTimeMillis;
  const spec = leafServerSpawnSpec(yield* pluginRoot(), pathService, [
    "page",
    "_read",
    pageDir,
  ]);
  const read = yield* spawner
    .spawn(
      ChildProcess.make(spec.command, spec.args, {
        cwd: pageDir,
        env: SCRUBBED_IDENTITY_OVERLAY,
        extendEnv: true,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "inherit",
        forceKillAfter: Duration.seconds(5),
      }),
    )
    .pipe(
      Effect.flatMap((child) => child.exitStatus),
      Effect.scoped,
      Effect.map((status) => status._tag === "Exited" && Number(status.code) === 0),
      Effect.orElseSucceed(() => false),
    );
  if (!read) {
    yield* notePass(pageDir, startedMs, { outcome: "failed", findingCodes: [] }, 0);
  }
});

export interface HandoffPassHandle {
  /** Signal that page inputs or presence moved (`PageListingPublisher.moved`). */
  readonly notifyMoved: Effect.Effect<void>;
  /** Inspect once whether a handoff render pass is due right now (returns ms to wait or null). */
  readonly look: Effect.Effect<number | null, HandoffError>;
}

/**
 * Start a scoped background Effect fiber that runs handoff render checks once
 * a live claimant hands the page over and authored files stay quiet for `quietMs`.
 */
export const startHandoffPass = Effect.fn("handoff.startHandoffPass")(
  function* (options: {
    readonly pageDir: string;
    readonly quietMs?: number | undefined;
  }): Effect.fn.Return<
    HandoffPassHandle,
    never,
    | Scope.Scope
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | RevisionCache
    | Presence
    | ChildProcessSpawner.ChildProcessSpawner
  > {
    const scope = yield* Scope.Scope;
    const presence = yield* Presence;
    const provideDeps = yield* providing(
      FileSystem.FileSystem,
      Path.Path,
      FileLock,
      RevisionCache,
      Presence,
      ChildProcessSpawner.ChildProcessSpawner,
    );

    const quietMs = options.quietMs ?? QUIET_MS;
    const movedQueue = yield* Queue.sliding<void>(1);
    let settledSource: string | null = null;

    const look: Effect.Effect<number | null, HandoffError> = Effect.gen(function* () {
      const sourceToken = yield* sourceFingerprint(options.pageDir);
      if (sourceToken === settledSource) return null;
      const events = yield* readEvents(options.pageDir);
      const [present, turn] = yield* presence.claimantReading(options.pageDir, events);
      const savedNs = yield* revisionWritten(options.pageDir);
      if (present.session_alive !== true || !sourceHandedOff(present, turn, savedNs)) {
        return null;
      }
      const nowMs = yield* Clock.currentTimeMillis;
      const quietUntilMs = Number(savedNs) / 1_000_000 + quietMs;
      if (quietUntilMs > nowMs) {
        return Math.ceil(quietUntilMs - nowMs);
      }
      if ((yield* unreadDigest(options.pageDir)) !== null) {
        yield* readInChild(options.pageDir);
      }
      settledSource = sourceToken;
      return null;
    }).pipe(drawing.withPermit, provideDeps);

    const disabled = (yield* readEnv(HANDOVER_PASS_ENV)) === "off";

    if (!disabled) {
      const loop = Effect.gen(function* () {
        let failures = 0;
        while (true) {
          const looked = yield* Effect.result(look);
          failures = looked._tag === "Failure" ? failures + 1 : 0;
          // No move need follow a failed look, so look again after a backoff.
          const waitMs =
            looked._tag === "Success"
              ? looked.success
              : retryDelaySeconds(failures) * 1000;
          if (waitMs !== null && waitMs > 0) {
            yield* Queue.take(movedQueue).pipe(
              Effect.timeoutOption(Duration.millis(waitMs)),
            );
          } else {
            yield* Queue.take(movedQueue);
          }
        }
      });
      yield* Effect.forkIn(loop, scope);
    }

    return {
      notifyMoved: Queue.offer(movedQueue, undefined).pipe(Effect.asVoid),
      look,
    };
  },
);
