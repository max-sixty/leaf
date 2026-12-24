/**
 * Stamping a page's saved source as the next numbered version, with optional
 * atomic authored-tree replacement guarded by `authoredDigest`.
 */
import { Effect, Equal, FileSystem, Path, type PlatformError } from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { NO_BODY, bytesEqual } from "../platform/util";
import { type RevisionCache, stampedVersion } from "../source/revisions";
import { canonicalPath, isAbsentError } from "../storage/files";
import {
  activateCheckedEvent,
  authoredDigest,
  authoredFiles,
  authoredRoots,
  sourceStamp,
} from "./activation";
import type { AgentVoice } from "./admission";
import { type EventRecord, readEvents } from "./events";
import type { EventRefusedError } from "./findings";
import { attributeMarks, foldedValue, markupValue, pageReading } from "./projection";
import { type SourceCheck, checkSource, textMediaErrors } from "./source-checks";
import {
  type DuplicateEventIdError,
  type PageTransactionHandle,
  withPageTransaction,
} from "./transaction";

/**
 * Validate an agent-written text body (non-empty unless `allowEmpty`, and
 * every `/media/` Markdown link/image destination exists in `pageDir`).
 */
const checkedText = Effect.fn("stamping.checkedText")(function* (
  pageDir: string,
  text: string | undefined,
  options?: { readonly allowEmpty?: boolean; readonly html?: boolean },
): Effect.fn.Return<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const allowEmpty = options?.allowEmpty === true;
  if (text === undefined || (text.length === 0 && !allowEmpty)) {
    const hint = allowEmpty ? "; pass --text '' to fold without summary prose" : "";
    return yield* new RefusedError({ reason: `empty text (${NO_BODY}${hint})` });
  }
  const mediaErrs = yield* textMediaErrors(text, pageDir, options?.html === true);
  if (mediaErrs.length > 0) {
    return yield* new RefusedError({
      reason: `text names media the page won't show:\n${mediaErrs.map((f) => `  - ${f.text}`).join("\n")}`,
      findings: [...mediaErrs],
    });
  }
  return text;
});

const collectSubdirectories = Effect.fnUntraced(function* (
  rootDir: string,
): Effect.fn.Return<
  Array<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dirs: Array<string> = [];
  const walk = Effect.fnUntraced(function* (
    dir: string,
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const entries = yield* fs
      .readDirectoryEntries(dir)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
    for (const entry of entries) {
      if (entry.type === "Directory") {
        const full = pathService.join(dir, entry.name);
        dirs.push(full);
        yield* walk(full);
      }
    }
  });
  yield* walk(rootDir);
  return dirs;
});

/**
 * Replace `pageDir`'s authored files (`index.html` and `page/**`) from
 * `incoming` relative to `previous`, removing dropped files and pruning empty
 * subdirectories under `page/`. Caller holds the page transaction.
 */
const writeAuthoredFiles = Effect.fn("stamping.writeAuthoredFiles")(function* (
  pageDir: string,
  incoming: ReadonlyMap<string, Uint8Array>,
  previous: ReadonlyMap<string, Uint8Array>,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;

  for (const name of previous.keys()) {
    if (!incoming.has(name)) {
      yield* fs
        .remove(pathService.join(pageDir, name))
        .pipe(Effect.catchIf(isAbsentError, () => Effect.void));
    }
  }

  const companionsDir = pathService.join(pageDir, "page");
  const subdirs = yield* collectSubdirectories(companionsDir);
  subdirs.sort((a, b) => b.split("/").length - a.split("/").length);
  for (const dir of subdirs) {
    const entries = yield* fs
      .readDirectory(dir)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed(["occupied"])));
    if (entries.length === 0) {
      yield* fs.remove(dir).pipe(Effect.catchIf(isAbsentError, () => Effect.void));
    }
  }

  for (const [name, data] of incoming) {
    const prev = previous.get(name);
    if (prev !== undefined && bytesEqual(prev, data)) continue;
    const target = pathService.join(pageDir, name);
    yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
    yield* fs.writeFile(target, data);
  }
});

const settledReports = (
  events: ReadonlyArray<EventRecord>,
  checked: SourceCheck,
  revision: number,
): ReadonlyArray<string> => {
  const registry = checked.registry!;
  const reading = pageReading(checked.reading, events, revision);
  const marks = attributeMarks(reading.document.byId, reading.spoken, registry);
  const settled: Array<string> = [];
  for (const entries of reading.projection.reports.values()) {
    const last = entries[entries.length - 1]!;
    const unit = last.coordinate[1];
    const absorbed =
      reading.document.overruled.has(unit) ||
      (last.spec.record?.kind !== "position" &&
        Equal.equals(
          markupValue(unit, last.spec, reading.document.byId, marks),
          foldedValue(last.event, last.spec),
        ));
    if (absorbed) {
      for (const entry of entries) settled.push(entry.event.id);
    }
  }
  settled.sort();
  return settled;
};

const stampLocked = Effect.fn("stamping.stampLocked")(function* (
  tx: PageTransactionHandle,
  checked: SourceCheck,
  body: string,
  voice?: AgentVoice,
): Effect.fn.Return<
  EventRecord,
  | RefusedError
  | EventRefusedError
  | DuplicateEventIdError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  if (checked.errors.length > 0) {
    return yield* new RefusedError({
      reason: `refusing to stamp index.html: ${checked.errors.map((e) => e.text).join("; ")}`,
      findings: [...checked.errors],
    });
  }
  const revision = checked.revision.candidate;
  const existing = stampedVersion(tx.events, revision);
  if (existing !== null) {
    return yield* new RefusedError({
      reason: `revision r${revision} is already stamped as v${existing}`,
    });
  }
  if (checked.registry === null) {
    return yield* new RefusedError({
      reason: "refusing to stamp index.html: the page has no registry.json",
    });
  }

  const settled = settledReports(tx.events, checked, revision);
  let maxVersion = 0;
  for (const ev of tx.events) {
    if (ev.kind === "version" && ev.version > maxVersion) {
      maxVersion = ev.version;
    }
  }
  const event: Record<string, unknown> = {
    kind: "version",
    author: "agent",
    version: maxVersion + 1,
    revision,
    text: body,
    ...(settled.length > 0 ? { settles: settled } : {}),
  };
  return yield* activateCheckedEvent(tx, checked, event, [], undefined, voice);
});

interface StampOptions {
  readonly replace?: readonly [candidateDir: string, digest: string] | undefined;
  readonly voice?: AgentVoice | undefined;
}

/**
 * Record the saved source (or an atomically swapped `--replace` candidate) as
 * the page's next stamped version, settling any absorbed or overruled worker
 * reports and rolling back refused replacements cleanly.
 */
export const cmdStamp = Effect.fn("stamping.cmdStamp")(function* (
  pageDir: string,
  text: string | undefined,
  options?: StampOptions,
): Effect.fn.Return<
  EventRecord,
  | RefusedError
  | EventRefusedError
  | DuplicateEventIdError
  | LockTimeoutError
  | FileLockError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> {
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const canonicalDir = yield* canonicalPath(pageDir);
  const body = yield* checkedText(canonicalDir, text);
  const replace = options?.replace;

  if (replace === undefined) {
    return yield* fileLock.withLock(
      canonicalDir,
      () =>
        Effect.gen(function* () {
          const preStamp = yield* sourceStamp(canonicalDir);
          const preEvents = yield* readEvents(canonicalDir);
          const preChecked = yield* checkSource(canonicalDir, preEvents);
          return yield* withPageTransaction(canonicalDir, {}, (tx) =>
            Effect.gen(function* () {
              const postStamp = yield* sourceStamp(tx.pageDir);
              const checked =
                postStamp !== preStamp || tx.events.length !== preEvents.length
                  ? yield* checkSource(tx.pageDir, tx.events)
                  : preChecked;
              return yield* stampLocked(tx, checked, body, options?.voice);
            }),
          );
        }),
      { directory: true },
    );
  }

  const [candidateDir, expectedDigest] = replace;
  const candidateRoots = authoredRoots(candidateDir, pathService);
  const incoming = yield* authoredFiles(
    candidateRoots.source,
    candidateRoots.companions,
  );

  return yield* fileLock.withLock(
    canonicalDir,
    () =>
      withPageTransaction(canonicalDir, {}, (tx) =>
        Effect.gen(function* () {
          const roots = authoredRoots(tx.pageDir, pathService);
          const previous = yield* authoredFiles(roots.source, roots.companions);
          if (authoredDigest(previous) !== expectedDigest) {
            return yield* new RefusedError({
              reason: "authored inputs changed; reconcile them before retrying",
            });
          }
          yield* writeAuthoredFiles(tx.pageDir, incoming, previous);
          return yield* Effect.gen(function* () {
            const checked = yield* checkSource(tx.pageDir, tx.events);
            return yield* stampLocked(tx, checked, body, options?.voice);
          }).pipe(
            Effect.onError(() =>
              Effect.gen(function* () {
                const current = yield* authoredFiles(roots.source, roots.companions);
                yield* writeAuthoredFiles(tx.pageDir, previous, current);
              }).pipe(Effect.ignore),
            ),
          );
        }),
      ),
    { directory: true },
  );
});
