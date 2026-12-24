/**
 * Revision activation and authored-input digesting.
 *
 * Checks saved source before acquiring the `events.jsonl` lock (re-checking
 * under lock only if the log or source fingerprint moved meanwhile), stores the
 * revision artifact durably before appending its event, and passes the loaded
 * active reading directly to callers so readers never re-parse active markup.
 */
import {
  DateTime,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
} from "effect";
import { FileLock, type FileLockError, type LockTimeoutError } from "../platform/file-lock";
import type { RefusedError } from "../platform/refusals";
import { asciiJsonString } from "../source/data";
import type { SourceReading } from "../source/reading";
import {
  artifactName,
  executableIdentity,
  latestRevision,
  loadRevision,
  revisionEvents,
  storeArtifact,
} from "../source/revisions";
import {
  EVENTS_FILE,
  REVISIONS_DIR,
  canonicalPath,
  isAbsentError,
  statIfExists,
} from "../storage/files";
import { sha256Hex } from "../storage/state-home";
import { admitEvents, loadPageSnapshotView } from "./admission";
import { type EventRecord, parseEvents } from "./events";
import type { EventRefusedError } from "./findings";
import { pageReading, replaced } from "./projection";
import {
  type SourceCheck,
  checkSource,
  revisionMoves,
} from "./source-checks";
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

export interface ActiveLoadedRevision {
  readonly revision: number;
  readonly name: string;
  readonly activatedAt: string;
  readonly htmlRelPath: string;
  readonly executable: string;
  readonly digest: string;
  readonly reading: SourceReading;
}

export interface ActivatedPageContext {
  readonly tx: PageTransactionHandle;
  readonly activation: Activation;
  readonly checked: SourceCheck;
  /**
   * The active revision's parsed reading & metadata when `checked` already
   * parsed it (either just activated or verified unchanged), letting callers
   * skip a redundant `loadRevision`.
   */
  readonly activeReading: ActiveLoadedRevision | null;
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
  const pathService = yield* Path.Path;
  const out = new Map<string, Uint8Array>();

  const indexBytes = yield* fs
    .readFile(sourcePath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (indexBytes !== undefined) {
    out.set("index.html", indexBytes);
  }

  const companionsStat = yield* statIfExists(companionsDir);
  if (companionsStat?.type !== "Directory") return out;

  const found: Array<readonly [rel: string, full: string]> = [];
  const walk = Effect.fnUntraced(function* (
    dirPath: string,
    relPrefix: string,
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const entries = yield* fs
      .readDirectoryEntries(dirPath)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
    for (const entry of entries) {
      const full = pathService.join(dirPath, entry.name);
      const rel = relPrefix.length > 0 ? `${relPrefix}/${entry.name}` : entry.name;
      const targetType =
        entry.type === "SymbolicLink"
          ? (yield* statIfExists(full))?.type
          : entry.type;
      if (targetType === "Directory") {
        yield* walk(full, rel);
      } else if (targetType === "File") {
        found.push([`page/${rel}`, full]);
      }
    }
  });

  yield* walk(companionsDir, "");
  found.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [rel, full] of found) {
    const data = yield* fs
      .readFile(full)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (data !== undefined) out.set(rel, data);
  }
  return out;
});

/** Identify the exact HTML and companion paths and bytes. */
export const authoredDigest = (
  files: ReadonlyMap<string, Uint8Array>,
): string => {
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
) {
  const revision = checked.revision.candidate;
  const { fields, previousReading } = yield* replacementFields(
    pageDir,
    log,
    checked,
  );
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
    admitEvents(view, log, batch, { now }),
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
    Object.keys(moved).length > 0
      ? ({ ...first!, moved } as EventRecord)
      : first!;
  return [firstWithMoved, ...rest] as const;
});

const defaultNow: Effect.Effect<string> = DateTime.now.pipe(
  Effect.map(DateTime.formatIso),
);

const activateWithEvent = Effect.fn("activation.activateWithEvent")(function* (
  tx: PageTransactionHandle,
  checked: SourceCheck,
  event: Readonly<Record<string, unknown>>,
  follow: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
  nowEffect?: Effect.Effect<string>,
): Effect.fn.Return<
  { readonly activation: Activation; readonly event: EventRecord | null },
  | EventRefusedError
  | DuplicateEventIdError
  | RefusedError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const activation = plannedActivation(tx.events, checked);
  if (!activation.created) return { activation, event: null };
  const artifact = checked.artifact!;
  const name = artifactName(checked.revision.candidate, artifact);
  const now = yield* nowEffect ?? defaultNow;
  const records = yield* activationRecords(
    tx.pageDir,
    tx.events,
    checked,
    name,
    event,
    follow,
    now,
  );
  yield* storeArtifact(tx.pageDir, name, artifact);
  const [accepted] = yield* tx.appendRecords(records);
  return { activation, event: accepted ?? null };
});

/** Activate a checked saved source under `tx`. */
const activateCheckedSource = Effect.fn(
  "activation.activateCheckedSource",
)(function* (
  tx: PageTransactionHandle,
  checked: SourceCheck,
  nowEffect?: Effect.Effect<string>,
): Effect.fn.Return<
  Activation,
  | EventRefusedError
  | DuplicateEventIdError
  | RefusedError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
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
 * Activate a checked source together with a reply or `version` event and
 * atomic follow-up events.
 */
export const activateCheckedEvent = Effect.fn(
  "activation.activateCheckedEvent",
)(function* (
  tx: PageTransactionHandle,
  checked: SourceCheck,
  event: Readonly<Record<string, unknown>>,
  follow: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
  nowEffect?: Effect.Effect<string>,
): Effect.fn.Return<
  EventRecord,
  | EventRefusedError
  | DuplicateEventIdError
  | RefusedError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const { activation, event: accepted } = yield* activateWithEvent(
    tx,
    checked,
    event,
    follow,
    nowEffect,
  );
  if (accepted !== null) return accepted;
  const [written] = yield* tx.appendAllAdmitted([
    { ...event, revision: activation.revision },
    ...follow,
  ]);
  return written!;
});

/**
 * Lightweight fingerprint of the authored inputs + `layer.json` (metadata only,
 * no file reads) used to detect whether a concurrent save landed between the
 * pre-lock `checkSource` and acquiring `withPageTransaction`.
 */
const sourceStamp = Effect.fnUntraced(function* (pageDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const parts: Array<string> = [];

  const recordStat = Effect.fnUntraced(function* (
    label: string,
    fullPath: string,
  ) {
    const info = yield* statIfExists(fullPath);
    if (info === undefined) {
      parts.push(`${label}:-`);
    } else {
      const mtime = Option.isSome(info.mtime) ? info.mtime.value.getTime() : 0;
      parts.push(`${label}:${info.type}:${String(info.size)}:${mtime}`);
    }
  });

  yield* recordStat("index.html", pathService.join(pageDir, "index.html"));
  yield* recordStat("layer.json", pathService.join(pageDir, "layer.json"));

  const pageRoot = pathService.join(pageDir, "page");
  const rootInfo = yield* statIfExists(pageRoot);
  if (rootInfo?.type === "Directory") {
    const walk = Effect.fnUntraced(function* (
      dirPath: string,
      relPrefix: string,
    ): Effect.fn.Return<
      void,
      PlatformError.PlatformError,
      FileSystem.FileSystem | Path.Path
    > {
      const entries = yield* fs
        .readDirectoryEntries(dirPath)
        .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
      const sorted = [...entries].sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
      for (const entry of sorted) {
        if (entry.name.startsWith(".")) continue;
        const full = pathService.join(dirPath, entry.name);
        const rel = relPrefix.length > 0 ? `${relPrefix}/${entry.name}` : entry.name;
        const info = yield* statIfExists(full);
        if (info?.type === "Directory") {
          if (entry.type !== "SymbolicLink") {
            yield* walk(full, rel);
          }
        } else {
          yield* recordStat(`page/${rel}`, full);
        }
      }
    });
    yield* walk(pageRoot, "");
  }
  return parts.join("|");
});

const readEventsUnguarded = Effect.fnUntraced(function* (pageDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const bytes = yield* fs
    .readFile(pathService.join(pageDir, EVENTS_FILE))
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  return bytes === undefined ? ([] as ReadonlyArray<EventRecord>) : parseEvents(bytes);
});

/**
 * Open a page transaction with the saved source activated.
 *
 * Checks the saved source ahead of taking `events.jsonl`'s lock, re-checks
 * under lock only if the log or source changed meanwhile, catches write OS
 * errors (`ENOSPC`/`EACCES`/`EROFS`) into `activation.error`, and passes the
 * already-parsed active `SourceReading` to `use` so callers avoid re-parsing.
 */
export const withActivatedPage = <A, E, R>(
  pageDir: string,
  use: (ctx: ActivatedPageContext) => Effect.Effect<A, E, R>,
  options: PageTransactionOptions = {},
): Effect.Effect<
  A,
  | E
  | EventRefusedError
  | DuplicateEventIdError
  | RefusedError
  | LockTimeoutError
  | FileLockError
  | PlatformError.PlatformError,
  R | FileLock | FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const resolvedPageDir = yield* canonicalPath(pageDir);
    const preStamp = yield* sourceStamp(resolvedPageDir);
    const preEvents = yield* readEventsUnguarded(resolvedPageDir);
    const preChecked = yield* checkSource(resolvedPageDir, preEvents);

    return yield* withPageTransaction(resolvedPageDir, options, (tx) =>
      Effect.gen(function* () {
        const postStamp = yield* sourceStamp(tx.pageDir);
        const moved =
          postStamp !== preStamp || tx.events.length !== preEvents.length;
        const checked = moved
          ? yield* checkSource(tx.pageDir, tx.events)
          : preChecked;

        const activation = yield* activateCheckedSource(
          tx,
          checked,
          options.now,
        ).pipe(
          Effect.catchTag("PlatformError", (err) =>
            Effect.succeed<Activation>({
              revision: latestRevision(tx.events),
              error: `Leaf couldn't save this version (${err.message}). It goes live once Leaf can write it`,
              created: false,
            }),
          ),
        );

        let activeReading: ActiveLoadedRevision | null = null;
        if (
          activation.error === null &&
          activation.revision !== null &&
          checked.artifact !== null &&
          (activation.created || checked.revision.unchanged)
        ) {
          const revEvent = revisionEvents(tx.events).get(activation.revision);
          if (revEvent?.activation !== undefined) {
            const htmlHex = checked.reading.document.digest.slice(
              "sha256:".length,
            );
            activeReading = {
              revision: activation.revision,
              name: revEvent.activation,
              activatedAt: revEvent.ts,
              htmlRelPath: `${REVISIONS_DIR}/${htmlHex}.html`,
              executable: executableIdentity(
                checked.reading.document,
                checked.artifact,
              ),
              digest: checked.artifact.digest,
              reading: checked.reading,
            };
          }
        }

        return yield* use({ tx, activation, checked, activeReading });
      }),
    );
  });
