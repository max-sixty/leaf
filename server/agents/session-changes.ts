/**
 * Per-session Git worktrees and branches declared by an agent (`CHANGES@1`)
 * (`src/leaf/agents/session_changes.py`).
 *
 * `leaf session set` replaces a session's list whole; `leaf session list`
 * prints every session that has set one. A session without a record has said
 * nothing, which differs from one whose record is empty.
 */
import { Effect, FileSystem, Path, type PlatformError, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { FileLock, FileLockError, LockTimeoutError } from "../platform/file-lock";
import type { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { canonicalPath } from "../storage/files";
import { defineRecord, type RecordCorruptError } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { heldClaims } from "./claims";
import { harnessOwner, sessionHarness } from "./harnesses";
import { ensureSession, withSessionLock } from "./sessions";

export const CHANGES_SUFFIX = "changes";

const BranchChangeSchema = Schema.Struct({
  repository: Schema.String,
  branch: Schema.String,
});

const SessionChangesRecordSchema = Schema.Struct({
  session: Schema.String,
  worktrees: Schema.Array(Schema.String),
  branches: Schema.Array(BranchChangeSchema),
  seen: Schema.NullOr(Schema.String),
});

type BranchChange = typeof BranchChangeSchema.Type;
type SessionChangesRecord = typeof SessionChangesRecordSchema.Type;

export const CHANGES = defineRecord<SessionChangesRecord>({
  kind: "session-changes",
  since: 1,
  schema: SessionChangesRecordSchema,
});

/** What `leaf session set` and `leaf session list` print: the record less `seen`. */
export type SessionChangesEntry = Omit<SessionChangesRecord, "seen">;

/**
 * The canonical root of the Git worktree holding `directory`, or `undefined`
 * outside any Git worktree (`session_changes.worktree_root`).
 */
const worktreeRoot = Effect.fn("sessionChanges.worktreeRoot")(function* (
  directory: string,
): Effect.fn.Return<
  string | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  let current = yield* canonicalPath(directory);
  while (true) {
    if (yield* fs.exists(pathService.join(current, ".git"))) {
      return current;
    }
    const parent = pathService.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
});

const gitCommonDir = Effect.fn("sessionChanges.gitCommonDir")(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const handle = yield* spawner.spawn(
    ChildProcess.make(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      { stdin: "ignore" },
    ),
  );
  const [stdout, stderr, exitCode] = yield* Effect.all(
    [
      Stream.mkString(Stream.decodeText(handle.stdout)),
      Stream.mkString(Stream.decodeText(handle.stderr)),
      handle.exitCode,
    ],
    { concurrency: "unbounded" },
  );
  if (exitCode !== 0) {
    return yield* new RefusedError({
      reason: `--branch needs a Git repository: ${stderr.trim()}`,
    });
  }
  return stdout.trim();
}, Effect.scoped);

/**
 * Replace this agent session's declared worktrees and branches
 * (`session_changes.cmd_set`).
 */
export const sessionSet = Effect.fn("sessionChanges.sessionSet")(function* (
  worktrees: ReadonlyArray<string>,
  branches: ReadonlyArray<string>,
): Effect.fn.Return<
  SessionChangesEntry,
  | RefusedError
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError,
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
  | ProcessInfo
  | FileLock
  | StateHome
> {
  const harness = yield* sessionHarness();
  if (harness === undefined) {
    return yield* new RefusedError({
      reason: "only an agent session has worktrees and branches to name",
    });
  }

  const roots: Array<string> = [];
  for (const worktree of worktrees) {
    const resolved = yield* canonicalPath(worktree);
    const root = yield* worktreeRoot(resolved);
    if (root === undefined) {
      return yield* new RefusedError({
        reason: `${resolved} isn't in a Git worktree`,
      });
    }
    roots.push(root);
  }

  let named: ReadonlyArray<BranchChange> = [];
  if (branches.length > 0) {
    const repository = yield* gitCommonDir();
    named = Array.from(new Set(branches), (branch) => ({ repository, branch }));
  }

  const entry: SessionChangesEntry = {
    session: harness.session,
    worktrees: Array.from(new Set(roots)),
    branches: named,
  };

  if ((yield* heldClaims(harness.session)).length === 0) {
    // `service.retire_dead_sessions` removes files of a session holding no page
    // by its lifecycle's owner, since Claude Code runs no end hook for one.
    const owner = yield* harnessOwner(harness);
    yield* ensureSession(harness.session, owner);
  }

  const home = yield* StateHome;
  yield* withSessionLock(harness.session, () =>
    Effect.gen(function* () {
      const seen = (yield* worktreeRoot(".")) ?? null;
      yield* CHANGES.write(home.sessionFile(harness.session, CHANGES_SUFFIX), {
        ...entry,
        seen,
      });
    }),
  );

  return entry;
});

/**
 * List the declared worktrees and branches of every session that has run
 * `leaf session set` (`session_changes.cmd_list`).
 */
export const sessionList = Effect.fn("sessionChanges.sessionList")(
  function* (): Effect.fn.Return<
    ReadonlyArray<SessionChangesEntry>,
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path | StateHome
  > {
    const home = yield* StateHome;
    const paths = yield* CHANGES.glob(home.sessionsHome, `.${CHANGES_SUFFIX}`);
    const sessions: Array<SessionChangesEntry> = [];
    for (const recordPath of paths) {
      const record = yield* CHANGES.read(recordPath);
      if (record !== undefined) {
        const { seen: _seen, ...entry } = record;
        sessions.push(entry);
      }
    }
    return sessions;
  },
);
