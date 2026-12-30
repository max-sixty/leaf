/**
 * Revision activation and authored-input digesting.
 *
 * Checks saved source before acquiring the `events.jsonl` lock (re-checking
 * under lock only if the log or source fingerprint moved meanwhile), stores the
 * revision artifact durably before appending its event, and passes the loaded
 * active reading directly to callers so readers never re-parse active markup.
 */
import { Effect, FileSystem, Path, type PlatformError } from "effect";
import { actingOn } from "../platform/command-result";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { systemErrorMessage } from "../platform/fs-ops";
import { type RefusedError, localNowIso } from "../platform/refusals";
import { suppliedSources } from "../source/data";
import { packageStamp, readLayerRecord } from "../source/layer";
import type { SourceReading } from "../source/reading";
import {
  type LoadedRevision,
  RevisionCache,
  artifactName,
  buildLoadedRevision,
  latestRevision,
  loadRevision,
  revisionEvents,
  storeArtifact,
} from "../source/revisions";
import {
  canonicalPath,
  isAbsentError,
  metadataStamp,
  walkDirectoryFiles,
} from "../storage/files";
import { sha256Hex } from "../storage/state-home";
import { type AgentVoice, admitEvents, loadPageSnapshotView } from "./admission";
import { type EventRecord, knownInput, readEvents } from "./events";
import { pageReading, replaced } from "./projection";
import { type SourceCheck, checkSource, revisionMoves } from "./source-checks";
import {
  type PageTransactionHandle,
  type PageTransactionOptions,
  withPageTransaction,
} from "./transaction";

const READ_ACTIVATION_EVENT = { kind: "activation", author: "page" } as const;

export interface Activation {
  readonly revision: number | null;
  readonly error: string | null;
  readonly created: boolean;
}

export interface HeldActivation {
  readonly stamp: string;
  readonly activation: Activation;
}

export interface ActivatedPageOptions extends PageTransactionOptions {
  /**
   * Previously verified activation snapshot held by a long-lived caller (such
   * as a page server). When `sourceStamp` and the active revision still match,
   * `withActivatedPage` skips re-running `checkSource`.
   */
  readonly held?: HeldActivation | undefined;
}

export interface ActivatedPageContext {
  readonly tx: PageTransactionHandle;
  readonly activation: Activation;
  readonly stamp: string;
  /**
   * Reusable snapshot for the next call's `options.held`, or `null` when a
   * write error prevented storing the revision so the next read retries.
   */
  readonly held: HeldActivation | null;
  /** `null` when `options.held` matched and `checkSource` was skipped. */
  readonly checked: SourceCheck | null;
  /**
   * The active revision's parsed reading & metadata when this call checked the source
   * (just activated, or verified unchanged), letting callers skip a redundant
   * `loadRevision`.
   */
  readonly activeReading: LoadedRevision | null;
}

// ============================================================================
// Authored inputs & digest
// ============================================================================

export interface AuthoredRoots {
  readonly source: string;
  readonly companions: string;
}

export const authoredRoots = (
  pageDir: string,
  pathService: Path.Path,
): AuthoredRoots => ({
  source: pathService.join(pageDir, "index.html"),
  companions: pathService.join(pageDir, "page"),
});

/**
 * Read the present authored inputs (`index.html` and every file under `page/`),
 * keyed by POSIX relative path inside the page directory.
 */
export const authoredFiles = Effect.fn("activation.authoredFiles")(function* (
  sourcePath: string,
  companionsDir: string,
): Effect.fn.Return<
  Map<string, Uint8Array>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const out = new Map<string, Uint8Array>();

  const indexBytes = yield* fs
    .readFile(sourcePath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (indexBytes !== undefined) {
    out.set("index.html", indexBytes);
  }

  const entries = yield* walkDirectoryFiles(companionsDir, {
    includeDotfiles: true,
    regularFilesOnly: true,
  });
  for (const { relPath, fullPath } of entries) {
    const data = yield* fs
      .readFile(fullPath)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (data !== undefined) out.set(`page/${relPath}`, data);
  }
  return out;
});

/** Identify the exact HTML and companion paths and bytes. */
export const authoredDigest = (files: ReadonlyMap<string, Uint8Array>): string => {
  const manifest: Record<string, string> = {};
  for (const name of [...files.keys()].sort()) {
    manifest[name] = sha256Hex(files.get(name)!);
  }
  return sha256Hex(JSON.stringify(manifest));
};

// ============================================================================
// Planned & transactional activation
// ============================================================================

const plannedActivation = (
  events: ReadonlyArray<EventRecord>,
  checked: SourceCheck,
): Activation => {
  if (checked.errors.length > 0) {
    return {
      revision: latestRevision(events),
      error: checked.errors.map((e) => e.text).join("; "),
      created: false,
    };
  }
  return {
    revision: checked.revision.candidate,
    error: null,
    created: !checked.revision.unchanged,
  };
};

const replacementFields = Effect.fnUntraced(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  checked: SourceCheck,
) {
  const active = checked.revision.active;
  if (active === 0) {
    return {
      fields: {} as Record<string, unknown>,
      previousReading: undefined as SourceReading | undefined,
    };
  }
  const prevLoaded = yield* loadRevision(pageDir, active, events);
  const previous = pageReading(prevLoaded.reading, events, active);
  const waits = events.findLast((event) => event.activation !== undefined)?.kept ?? {};
  const restated = [...checked.reading.document.restated]
    .filter((id) => !previous.document.restated.has(id) || id in waits)
    .sort();
  // The words the user saved in a draft stand over a rewrite of it by an agent that
  // hasn't been told of them.
  const told = knownInput(events);
  const words = ({ document }: Pick<SourceReading, "document">, id: string) =>
    document.byId.get(id)?.body?.trim();
  const kept: Record<string, string> = {};
  for (const { event } of previous.projection.actions.values()) {
    const { id, widget, detail, meaning } = event;
    if (meaning.state?.record?.kind !== "body" || told.has(id)) continue;
    const put = words(checked.reading, widget);
    if (put === String(detail["value"]).trim()) continue;
    if (restated.includes(widget) || put !== words(previous, widget)) kept[widget] = id;
  }
  const fields: Record<string, unknown> = {
    replaced: replaced(previous, checked.reading),
    ...(restated.length > 0 ? { restated } : {}),
    ...(Object.keys(kept).length > 0 ? { kept } : {}),
  };
  return { fields, previousReading: prevLoaded.reading };
});

const activationRecords = Effect.fnUntraced(function* (
  pageDir: string,
  log: ReadonlyArray<EventRecord>,
  checked: SourceCheck,
  name: string,
  event: Readonly<Record<string, unknown>>,
  follow: ReadonlyArray<Readonly<Record<string, unknown>>>,
  now: string,
  voice?: AgentVoice,
) {
  const revision = checked.revision.candidate;
  const { fields, previousReading } = yield* replacementFields(pageDir, log, checked);
  const batch: Array<Readonly<Record<string, unknown>>> = [
    {
      ...event,
      revision,
      activation: name,
      ...fields,
    },
    ...follow,
  ];
  const view = yield* loadPageSnapshotView(pageDir, log, batch, {
    candidate: { revision, reading: checked.reading },
  });
  const admitted = yield* Effect.fromResult(
    admitEvents(view, log, batch, { now, ...(voice !== undefined ? { voice } : {}) }),
  );
  const [first, ...rest] = admitted;
  const moved = yield* revisionMoves(
    pageDir,
    [...log, ...admitted],
    checked.reading,
    checked.revision,
    previousReading,
  );
  const firstWithMoved: EventRecord =
    Object.keys(moved).length > 0 ? ({ ...first!, moved } as EventRecord) : first!;
  return [firstWithMoved, ...rest] as const;
});

const activateWithEvent = Effect.fn("activation.activateWithEvent")(function* (
  tx: PageTransactionHandle,
  checked: SourceCheck,
  event: Readonly<Record<string, unknown>>,
  follow: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
  nowEffect?: Effect.Effect<string>,
  voice?: AgentVoice,
): Effect.fn.Return<
  { readonly activation: Activation; readonly event: EventRecord | null },
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const activation = plannedActivation(tx.events, checked);
  if (!activation.created) return { activation, event: null };
  const artifact = checked.artifact!;
  const name = artifactName(checked.revision.candidate, artifact);
  const now = yield* nowEffect ?? localNowIso;
  const records = yield* activationRecords(
    tx.pageDir,
    tx.events,
    checked,
    name,
    event,
    follow,
    now,
    voice,
  );
  yield* storeArtifact(tx.pageDir, name, artifact);
  const [accepted] = yield* tx.appendRecords(records);
  return { activation, event: accepted ?? null };
});

/** Activate a checked saved source under `tx`. */
export const activateCheckedSource = Effect.fn("activation.activateCheckedSource")(
  function* (
    tx: PageTransactionHandle,
    checked: SourceCheck,
    nowEffect?: Effect.Effect<string>,
  ): Effect.fn.Return<
    Activation,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | RevisionCache
  > {
    const { activation } = yield* activateWithEvent(
      tx,
      checked,
      READ_ACTIVATION_EVENT,
      [],
      nowEffect,
    );
    return activation;
  },
);

/**
 * Build the hypothetical activation event putting `checked` live would append,
 * without mutating `events.jsonl` or `revisions/` (used by `page check`).
 */
export const prospectiveActivation = Effect.fn("activation.prospectiveActivation")(
  function* (
    pageDir: string,
    events: ReadonlyArray<EventRecord>,
    checked: SourceCheck,
  ): Effect.fn.Return<
    EventRecord | null,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | RevisionCache
  > {
    if (checked.artifact === null || checked.errors.length > 0) return null;
    const plan = plannedActivation(events, checked);
    if (!plan.created) return null;
    const name = artifactName(checked.revision.candidate, checked.artifact);
    const now = yield* localNowIso;
    const [first] = yield* activationRecords(
      pageDir,
      events,
      checked,
      name,
      READ_ACTIVATION_EVENT,
      [],
      now,
    );
    return first ?? null;
  },
);

/**
 * Activate a checked source together with a reply or `version` event and
 * atomic follow-up events.
 */
export const activateCheckedEvent = Effect.fn("activation.activateCheckedEvent")(
  function* (
    tx: PageTransactionHandle,
    checked: SourceCheck,
    event: Readonly<Record<string, unknown>>,
    follow: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
    nowEffect?: Effect.Effect<string>,
    voice?: AgentVoice,
  ): Effect.fn.Return<
    EventRecord,
    RefusedError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | RevisionCache
  > {
    const { activation, event: accepted } = yield* activateWithEvent(
      tx,
      checked,
      event,
      follow,
      nowEffect,
      voice,
    );
    if (accepted !== null) return accepted;
    const [written] = yield* tx.appendAllAdmitted(
      [{ ...event, revision: activation.revision }, ...follow],
      voice !== undefined ? { voice } : undefined,
    );
    return written!;
  },
);

/**
 * Metadata-only fingerprint of every authored input (`index.html`,
 * `layer.json`, every file under `page/` and `media/`, which sources the page has, and
 * every selected package's own files, `packageStamp`). Sound invalidation key for both
 * pre-lock checks and held activations in long-lived servers.
 *
 * `checkSource` asks of the page's data only which sources it has (`suppliedSources`),
 * for a sample's events.
 * What the value is has its own reader and stamp (`readData`, `page-inputs.ts`), so a feed
 * that replaces a value every second leaves the checked source standing.
 */
export const sourceStamp = Effect.fn("activation.sourceStamp")(function* (
  pageDir: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const pageStamp = yield* metadataStamp({
    files: [
      ["index.html", pathService.join(pageDir, "index.html")],
      ["layer.json", pathService.join(pageDir, "layer.json")],
    ],
    dirs: [
      {
        prefix: "page",
        path: pathService.join(pageDir, "page"),
      },
      {
        prefix: "media",
        path: pathService.join(pageDir, "media"),
      },
    ],
  });
  const inputs = `${pageStamp}|data:${[...(yield* suppliedSources(pageDir))].join(",")}`;

  const layer = yield* readLayerRecord(pageDir).pipe(
    Effect.catchTag("RefusedError", (err) => Effect.succeed(err.reason)),
  );
  if (typeof layer === "string") {
    return `${inputs}|layer-err:${layer}`;
  }
  if (layer !== null) {
    return `${inputs}|pkgs:${yield* packageStamp(layer.packages, pageDir)}`;
  }
  return `${inputs}|pkgs:-`;
});

interface CheckedSourceContext {
  readonly tx: PageTransactionHandle;
  readonly checked: SourceCheck;
}

const heldMatches = (
  held: HeldActivation | undefined,
  stamp: string,
  events: ReadonlyArray<EventRecord>,
): held is HeldActivation =>
  held !== undefined &&
  held.stamp === stamp &&
  held.activation.revision === latestRevision(events);

const preCheckSource = Effect.fnUntraced(function* (
  pageDir: string,
  held?: HeldActivation,
) {
  const stamp = yield* sourceStamp(pageDir);
  if (held !== undefined && held.stamp === stamp) {
    return { stamp, events: null, checked: null } as const;
  }
  const events = yield* readEvents(pageDir);
  const checked = yield* checkSource(pageDir, events);
  return { stamp, events, checked } as const;
});

const resolveCheckedUnderLock = Effect.fnUntraced(function* (
  tx: PageTransactionHandle,
  pre: {
    readonly stamp: string;
    readonly events: ReadonlyArray<EventRecord> | null;
    readonly checked: SourceCheck | null;
  },
  postStamp: string,
): Effect.fn.Return<
  SourceCheck,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const moved =
    pre.checked === null ||
    pre.events === null ||
    postStamp !== pre.stamp ||
    tx.events.length !== pre.events.length;
  return moved ? yield* checkSource(tx.pageDir, tx.events) : pre.checked;
});

/**
 * Check saved source ahead of taking `events.jsonl`'s lock, then enter a page
 * transaction and re-check under lock only if the log or source moved meanwhile.
 */
export const withCheckedSource = <A, E, R>(
  pageDir: string,
  use: (ctx: CheckedSourceContext) => Effect.Effect<A, E, R>,
): Effect.Effect<
  A,
  E | RefusedError | LockTimeoutError | FileLockError | PlatformError.PlatformError,
  R | FileLock | FileSystem.FileSystem | Path.Path | RevisionCache
> =>
  Effect.gen(function* () {
    const resolvedPageDir = yield* canonicalPath(pageDir);
    const pre = yield* preCheckSource(resolvedPageDir);
    return yield* withPageTransaction(resolvedPageDir, {}, (tx) =>
      Effect.gen(function* () {
        const postStamp = yield* sourceStamp(tx.pageDir);
        const checked = yield* resolveCheckedUnderLock(tx, pre, postStamp);
        return yield* use({ tx, checked });
      }),
    );
  });

/**
 * Open a page transaction with the saved source activated.
 *
 * When `options.held` is supplied, takes `events.jsonl`'s lock directly and
 * checks `sourceStamp` once; on a warm match it skips `checkSource` without a
 * second `sourceStamp`. On a cold start or a warm mismatch, releases the lock
 * and checks the saved source ahead of taking `events.jsonl`'s lock, re-checks
 * under lock only if the log or source changed meanwhile, catches write OS
 * errors (`ENOSPC`/`EACCES`/`EROFS`) into clean `activation.error` prose
 * (leaving `held` null so the next read retries), and seeds `RevisionCache`
 * with the already-parsed active `LoadedRevision` so callers avoid re-parsing.
 */
export const withActivatedPage = <A, E, R>(
  pageDir: string,
  use: (ctx: ActivatedPageContext) => Effect.Effect<A, E, R>,
  options: ActivatedPageOptions = {},
): Effect.Effect<
  A,
  E | RefusedError | LockTimeoutError | FileLockError | PlatformError.PlatformError,
  R | FileLock | FileSystem.FileSystem | Path.Path | RevisionCache
> =>
  Effect.gen(function* () {
    const resolvedPageDir = yield* canonicalPath(pageDir);
    yield* actingOn(resolvedPageDir);
    const { held } = options;
    const revisionCache = yield* RevisionCache;

    const run = (
      pre: {
        readonly stamp: string;
        readonly events: ReadonlyArray<EventRecord> | null;
        readonly checked: SourceCheck | null;
      } | null,
    ) =>
      withPageTransaction(resolvedPageDir, options, (tx) =>
        Effect.gen(function* () {
          const postStamp = yield* sourceStamp(tx.pageDir);
          if (heldMatches(held, postStamp, tx.events)) {
            const activation: Activation = { ...held.activation, created: false };
            return {
              _tag: "done" as const,
              value: yield* use({
                tx,
                stamp: postStamp,
                activation,
                held: { stamp: postStamp, activation },
                checked: null,
                activeReading: null,
              }),
            };
          }
          if (pre === null) return { _tag: "recheck" as const };

          const checked = yield* resolveCheckedUnderLock(tx, pre, postStamp);

          let writeFailed = false;
          const activation = yield* activateCheckedSource(
            tx,
            checked,
            options.now,
          ).pipe(
            Effect.catchTag("PlatformError", (err) => {
              writeFailed = true;
              return Effect.succeed<Activation>({
                revision: latestRevision(tx.events),
                error: `Leaf couldn’t save this version (${systemErrorMessage(err)}). It goes live once Leaf can write it`,
                created: false,
              });
            }),
          );

          let activeReading: LoadedRevision | null = null;
          if (
            activation.error === null &&
            activation.revision !== null &&
            checked.artifact !== null &&
            (activation.created || checked.revision.unchanged)
          ) {
            const revEvent = revisionEvents(tx.events).get(activation.revision);
            if (revEvent?.activation !== undefined) {
              const built = buildLoadedRevision({
                revision: activation.revision,
                name: revEvent.activation,
                activatedAt: revEvent.ts,
                artifact: checked.artifact,
                reading: checked.reading,
              });
              activeReading =
                checked.composed !== null
                  ? yield* revisionCache.seed(tx.pageDir, built, checked.composed)
                  : built;
            }
          }

          const nextHeld: HeldActivation | null = writeFailed
            ? null
            : {
                stamp: postStamp,
                activation: { ...activation, created: false },
              };

          return {
            _tag: "done" as const,
            value: yield* use({
              tx,
              stamp: postStamp,
              activation,
              held: nextHeld,
              checked,
              activeReading,
            }),
          };
        }),
      );

    if (held !== undefined) {
      const attempt = yield* run(null);
      if (attempt._tag === "done") return attempt.value;
    }
    const checkedAttempt = yield* run(yield* preCheckSource(resolvedPageDir));
    if (checkedAttempt._tag === "done") return checkedAttempt.value;
    return yield* Effect.die(new Error("unreachable activation recheck state"));
  });

/**
 * Activate any changed authored source in `pageDir` and return the resulting
 * `Activation`.
 */
export const activateSource = Effect.fn("activation.activateSource")(function* (
  pageDir: string,
): Effect.fn.Return<
  Activation,
  RefusedError | LockTimeoutError | FileLockError | PlatformError.PlatformError,
  FileLock | FileSystem.FileSystem | Path.Path | RevisionCache
> {
  return yield* withActivatedPage(pageDir, (ctx) => Effect.succeed(ctx.activation));
});
