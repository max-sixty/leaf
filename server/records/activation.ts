/**
 * Revision activation and authored-input digesting.
 *
 * Checks saved source before acquiring the `events.jsonl` lock (re-checking
 * under lock only if the log or source fingerprint moved meanwhile), stores the
 * revision artifact durably before appending its event, and passes the loaded
 * active reading directly to callers so readers never re-parse active markup.
 */
import { Effect, FileSystem, Path, type PlatformError } from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { systemErrorMessage } from "../platform/fs-ops";
import { type RefusedError, localNowIso } from "../platform/refusals";
import { asciiJsonString } from "../source/data";
import { packageStamp, readLayerRecord } from "../source/layer";
import type { SourceReading } from "../source/reading";
import {
  type LoadedRevision,
  RevisionCache,
  artifactName,
  executableIdentity,
  latestRevision,
  loadRevision,
  revisionEvents,
  storeArtifact,
} from "../source/revisions";
import {
  REVISIONS_DIR,
  canonicalPath,
  isAbsentError,
  metadataStamp,
  walkDirectoryFiles,
} from "../storage/files";
import { sha256Hex } from "../storage/state-home";
import { type AgentVoice, admitEvents, loadPageSnapshotView } from "./admission";
import { type EventRecord, readEvents } from "./events";
import type { EventRefusedError } from "./findings";
import { pageReading, replaced } from "./projection";
import { type SourceCheck, checkSource, revisionMoves } from "./source-checks";
import {
  type DuplicateEventIdError,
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
  readonly activeReading: LoadedRevision | null;
}

export interface ActivatedPageOptions extends PageTransactionOptions {
  /**
   * Previously verified activation snapshot held by a long-lived caller (such
   * as a page server). When `sourceStamp` and the active revision still match,
   * `withActivatedPage` skips re-running `checkSource`.
   */
  readonly held?: HeldActivation | undefined;
  /**
   * When `false` (used by long-lived `PageSource` backed by `ServingRuntime`),
   * `sourceStamp` skips walking shipped `browser/` and bundled `packages/`.
   */
  readonly includeShippedPackages?: boolean | undefined;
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
   * The active revision's parsed reading & metadata when already loaded
   * (just activated, verified unchanged, or carried from `options.held`),
   * letting callers skip a redundant `loadRevision`.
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
  return sha256Hex(asciiJsonString(manifest));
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
  const restated = [...checked.reading.document.restated]
    .filter((id) => !previous.document.restated.has(id))
    .sort();
  const fields: Record<string, unknown> = {
    replaced: replaced(previous, checked.reading),
    ...(restated.length > 0 ? { restated } : {}),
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
  | EventRefusedError
  | DuplicateEventIdError
  | RefusedError
  | PlatformError.PlatformError,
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
const activateCheckedSource = Effect.fn("activation.activateCheckedSource")(function* (
  tx: PageTransactionHandle,
  checked: SourceCheck,
  nowEffect?: Effect.Effect<string>,
): Effect.fn.Return<
  Activation,
  | EventRefusedError
  | DuplicateEventIdError
  | RefusedError
  | PlatformError.PlatformError,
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
});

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
    EventRefusedError | RefusedError | PlatformError.PlatformError,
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
    | EventRefusedError
    | DuplicateEventIdError
    | RefusedError
    | PlatformError.PlatformError,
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
 * `layer.json`, every file under `page/`, `media/`, and `data/`, and every
 * selected package's files). Sound invalidation key for both pre-lock checks
 * and held activations in long-lived servers.
 */
export const sourceStamp = Effect.fn("activation.sourceStamp")(function* (
  pageDir: string,
  options?: { readonly includeShippedPackages?: boolean | undefined },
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
        regularFilesOnly: true,
      },
      {
        prefix: "media",
        path: pathService.join(pageDir, "media"),
      },
      {
        prefix: "data",
        path: pathService.join(pageDir, "data"),
      },
    ],
  });

  const layer = yield* readLayerRecord(pageDir).pipe(
    Effect.catchTag("RefusedError", (err) => Effect.succeed(err.reason)),
  );
  if (typeof layer === "string") {
    return `${pageStamp}|layer-err:${layer}`;
  }
  if (layer !== null) {
    return `${pageStamp}|pkgs:${yield* packageStamp(layer.packages, pageDir, {
      includeShipped: options?.includeShippedPackages,
    })}`;
  }
  return `${pageStamp}|pkgs:-`;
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
  includeShippedPackages?: boolean,
) {
  const stamp = yield* sourceStamp(pageDir, { includeShippedPackages });
  if (held !== undefined && held.stamp === stamp) {
    return { stamp, events: null, checked: null } as const;
  }
  const events = yield* readEvents(pageDir);
  const checked = heldMatches(held, stamp, events)
    ? null
    : yield* checkSource(pageDir, events);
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
 * When `options.held` still matches `sourceStamp` and the active revision,
 * skips `checkSource` entirely. Otherwise checks the saved source ahead of
 * taking `events.jsonl`'s lock, re-checks under lock only if the log or source
 * changed meanwhile, catches write OS errors (`ENOSPC`/`EACCES`/`EROFS`) into
 * clean `activation.error` prose (leaving `held` null so the next read
 * retries), and passes the already-parsed active `LoadedRevision` to `use` so
 * callers avoid re-parsing.
 */
export const withActivatedPage = <A, E, R>(
  pageDir: string,
  use: (ctx: ActivatedPageContext) => Effect.Effect<A, E, R>,
  options: ActivatedPageOptions = {},
): Effect.Effect<
  A,
  | E
  | EventRefusedError
  | DuplicateEventIdError
  | RefusedError
  | LockTimeoutError
  | FileLockError
  | PlatformError.PlatformError,
  R | FileLock | FileSystem.FileSystem | Path.Path | RevisionCache
> =>
  Effect.gen(function* () {
    const resolvedPageDir = yield* canonicalPath(pageDir);
    const { held, includeShippedPackages } = options;
    const pre = yield* preCheckSource(resolvedPageDir, held, includeShippedPackages);

    return yield* withPageTransaction(resolvedPageDir, options, (tx) =>
      Effect.gen(function* () {
        if (pre.checked === null && heldMatches(held, pre.stamp, tx.events)) {
          const activation: Activation = { ...held.activation, created: false };
          return yield* use({
            tx,
            stamp: pre.stamp,
            activation,
            held: { stamp: pre.stamp, activation, activeReading: held.activeReading },
            checked: null,
            activeReading: held.activeReading,
          });
        }

        const postStamp = yield* sourceStamp(tx.pageDir, { includeShippedPackages });
        if (heldMatches(held, postStamp, tx.events)) {
          const activation: Activation = { ...held.activation, created: false };
          return yield* use({
            tx,
            stamp: postStamp,
            activation,
            held: { stamp: postStamp, activation, activeReading: held.activeReading },
            checked: null,
            activeReading: held.activeReading,
          });
        }

        const checked = yield* resolveCheckedUnderLock(tx, pre, postStamp);

        let writeFailed = false;
        const activation = yield* activateCheckedSource(tx, checked, options.now).pipe(
          Effect.catchTag("PlatformError", (err) => {
            writeFailed = true;
            return Effect.succeed<Activation>({
              revision: latestRevision(tx.events),
              error: `Leaf couldn't save this version (${systemErrorMessage(err)}). It goes live once Leaf can write it`,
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
            const htmlHex = checked.reading.document.digest.slice("sha256:".length);
            activeReading = {
              revision: activation.revision,
              name: revEvent.activation,
              activatedAt: revEvent.ts,
              htmlRelPath: `${REVISIONS_DIR}/${htmlHex}.html`,
              executable: executableIdentity(
                checked.reading.document,
                checked.artifact,
              ),
              artifact: checked.artifact,
              reading: checked.reading,
            };
          }
        }

        const nextHeld: HeldActivation | null = writeFailed
          ? null
          : {
              stamp: postStamp,
              activation: { ...activation, created: false },
              activeReading,
            };

        return yield* use({
          tx,
          stamp: postStamp,
          activation,
          held: nextHeld,
          checked,
          activeReading,
        });
      }),
    );
  });

/**
 * Activate any changed authored source in `pageDir` and return the resulting
 * `Activation` (`revisioning.activate_source`).
 */
export const activateSource = Effect.fn("activation.activateSource")(function* (
  pageDir: string,
): Effect.fn.Return<
  Activation,
  | EventRefusedError
  | DuplicateEventIdError
  | RefusedError
  | LockTimeoutError
  | FileLockError
  | PlatformError.PlatformError,
  FileLock | FileSystem.FileSystem | Path.Path | RevisionCache
> {
  return yield* withActivatedPage(pageDir, (ctx) => Effect.succeed(ctx.activation));
});
