/**
 * Stamping a page's saved source as the next numbered version, with optional
 * atomic authored-tree replacement guarded by `authoredDigest`.
 */
import { Bytes, Effect, FileSystem, Path, type PlatformError } from "effect";
import {
  type FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import { noteFindings } from "../platform/command-result";
import { RefusedError } from "../platform/refusals";
import { type RevisionCache, stampedVersion } from "../source/revisions";
import { canonicalPath, isAbsentError } from "../storage/files";
import {
  activateCheckedEvent,
  authoredDigest,
  authoredFiles,
  authoredRoots,
  withCheckedSource,
} from "./activation";
import type { AgentVoice } from "./admission";
import type { EventRecord } from "./events";
import { type SourceCheck, checkSource, checkedText, refusals } from "./source-checks";
import { type PageTransactionHandle, withPageTransaction } from "./transaction";

const pruneEmptyDirs = Effect.fnUntraced(function* (
  dir: string,
  removeSelf: boolean,
): Effect.fn.Return<
  boolean,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const entries = yield* fs
    .readDirectoryEntries(dir)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (entries === undefined) return true;
  let empty = true;
  for (const entry of entries) {
    if (entry.type === "Directory") {
      if (!(yield* pruneEmptyDirs(pathService.join(dir, entry.name), true))) {
        empty = false;
      }
    } else {
      empty = false;
    }
  }
  if (removeSelf && empty) {
    yield* fs.remove(dir).pipe(Effect.catchIf(isAbsentError, () => Effect.void));
    return true;
  }
  return false;
});

/**
 * Replace `pageDir`'s authored files (`index.html` and `page/**`) from
 * `incoming` relative to `previous`, removing dropped files and pruning empty
 * subdirectories under `page/`. Caller holds the page transaction.
 */
export const writeAuthoredFiles = Effect.fn("stamping.writeAuthoredFiles")(function* (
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

  yield* pruneEmptyDirs(pathService.join(pageDir, "page"), false);

  for (const [name, data] of incoming) {
    const prev = previous.get(name);
    if (prev !== undefined && Bytes.Equivalence(prev, data)) continue;
    const target = pathService.join(pageDir, name);
    yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
    yield* fs.writeFile(target, data);
  }
});

const stampLocked = Effect.fn("stamping.stampLocked")(function* (
  tx: PageTransactionHandle,
  checked: SourceCheck,
  body: string,
  voice?: AgentVoice,
  source = "index.html",
): Effect.fn.Return<
  EventRecord,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const refused = refusals(checked);
  if (refused.length > 0) {
    return yield* new RefusedError({
      reason: `refusing to publish ${source}: ${refused.map((e) => e.text).join("; ")}`,
      findings: [...refused],
    });
  }
  const revision = checked.revision.candidate;
  const existing = stampedVersion(tx.events, revision);
  if (existing !== null) {
    return yield* new RefusedError({
      reason: `revision r${revision} is already published as v${existing}`,
    });
  }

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
  };
  const published = yield* activateCheckedEvent(
    tx,
    checked,
    event,
    [],
    undefined,
    voice,
  );
  yield* noteFindings(...checked.notes);
  return published;
});

interface StampOptions {
  readonly replace?: readonly [candidateDir: string, digest: string] | undefined;
  readonly voice?: AgentVoice | undefined;
}

/**
 * Record the saved source (or an atomically swapped `--replace` candidate) as
 * the page's next stamped version, rolling back refused replacements cleanly.
 */
export const cmdStamp = Effect.fn("stamping.cmdStamp")(function* (
  pageDir: string,
  text: string | undefined,
  options?: StampOptions,
): Effect.fn.Return<
  EventRecord,
  RefusedError | LockTimeoutError | FileLockError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> {
  const pathService = yield* Path.Path;
  const canonicalDir = yield* canonicalPath(pageDir);
  const body = yield* checkedText(canonicalDir, text);
  const replace = options?.replace;

  if (replace === undefined) {
    return yield* withCheckedSource(canonicalDir, ({ tx, checked }) =>
      stampLocked(tx, checked, body, options?.voice),
    );
  }

  const [candidateDir, expectedDigest] = replace;
  const candidateRoots = authoredRoots(candidateDir, pathService);
  const incoming = yield* authoredFiles(
    candidateRoots.source,
    candidateRoots.companions,
  );

  return yield* withPageTransaction(canonicalDir, {}, (tx) =>
    Effect.gen(function* () {
      const roots = authoredRoots(tx.pageDir, pathService);
      const previous = yield* authoredFiles(roots.source, roots.companions);
      if (authoredDigest(previous) !== expectedDigest) {
        return yield* new RefusedError({
          reason:
            "the page's source isn't the one DIGEST names, so another save may be lost: " +
            `bring what changed in ${tx.pageDir} into ${candidateDir}, then pass the ` +
            "`source.digest` that `leaf page state` prints now",
        });
      }
      return yield* Effect.gen(function* () {
        yield* writeAuthoredFiles(tx.pageDir, incoming, previous);
        const checked = yield* checkSource(tx.pageDir, tx.events);
        return yield* stampLocked(
          tx,
          checked,
          body,
          options?.voice,
          `${candidateDir} as the page's source`,
        );
      }).pipe(
        Effect.onError(() =>
          Effect.gen(function* () {
            const current = yield* authoredFiles(roots.source, roots.companions);
            yield* writeAuthoredFiles(tx.pageDir, previous, current);
          }).pipe(Effect.ignore),
        ),
      );
    }),
  );
});
