/**
 * Worktrees and branches a session declares as its own
 * (`src/leaf/agents/session_changes.py`), stored in unified `SessionState.changes`
 * under `sessions/<key>.lock`.
 */
import { Effect, FileSystem, Path, type PlatformError, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { FileLockError, LockTimeoutError } from "../platform/file-lock";
import { RefusedError } from "../platform/refusals";
import { canonicalPath } from "../storage/files";
import type { RecordCorruptError } from "../storage/records";
import { Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import type { SessionChanges } from "./schemas";
import { Sessions } from "./sessions";

export interface SessionChangesPublic {
  readonly session: string;
  readonly worktrees: ReadonlyArray<string>;
  readonly branches: ReadonlyArray<{
    readonly repository: string;
    readonly branch: string;
  }>;
}

const collectText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (acc, chunk) => acc + chunk,
    ),
    Effect.orElseSucceed(() => ""),
  );

/** Find the enclosing Git worktree root holding `directory`, or `undefined` outside Git. */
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

/**
 * Replace this session's declared worktrees and branches (`leaf session set`).
 */
export const cmdSessionSet = Effect.fn("sessionChanges.set")(function* (
  worktrees: ReadonlyArray<string>,
  branches: ReadonlyArray<string>,
  cwd: string = process.cwd(),
): Effect.fn.Return<
  SessionChangesPublic,
  | RefusedError
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError,
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
  | Harnesses
  | Claims
  | Sessions
> {
  const harnesses = yield* Harnesses;
  const claims = yield* Claims;
  const sessions = yield* Sessions;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const harness = yield* harnesses.fromEnv;
  if (harness === null) {
    return yield* new RefusedError({
      reason: "only an agent session has worktrees and branches to name",
    });
  }

  const uniqueRoots: Array<string> = [];
  const seenRoots = new Set<string>();
  for (const wt of worktrees) {
    const root = yield* worktreeRoot(wt);
    if (root === undefined) {
      return yield* new RefusedError({
        reason: `${wt} isn't in a Git worktree`,
      });
    }
    if (!seenRoots.has(root)) {
      seenRoots.add(root);
      uniqueRoots.push(root);
    }
  }

  const namedBranches: Array<{ readonly repository: string; readonly branch: string }> =
    [];
  if (branches.length > 0) {
    const { exitCode, stderr, stdout } = yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(
          ChildProcess.make(
            "git",
            ["rev-parse", "--path-format=absolute", "--git-common-dir"],
            { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
          ),
        );
        const [outText, errText, status] = yield* Effect.all(
          [collectText(handle.stdout), collectText(handle.stderr), handle.exitStatus],
          { concurrency: "unbounded" },
        );
        const code = status._tag === "Exited" ? Number(status.code) : 1;
        return { exitCode: code, stdout: outText, stderr: errText };
      }),
    );
    if (exitCode !== 0) {
      return yield* new RefusedError({
        reason: `--branch needs a Git repository: ${stderr.trim()}`,
      });
    }
    const repository = stdout.trim();
    const seenBranches = new Set<string>();
    for (const branch of branches) {
      if (!seenBranches.has(branch)) {
        seenBranches.add(branch);
        namedBranches.push({ repository, branch });
      }
    }
  }

  const held = yield* claims.list(harness.session);
  if (held.length === 0) {
    // Ensure a lifecycle record exists so `Sessions.retireDead` cleans up on exit.
    const owner = yield* harnesses.owner(harness);
    yield* sessions.ensure(harness.session, owner);
  }

  const seen = (yield* worktreeRoot(cwd)) ?? null;
  const stored: SessionChanges = {
    session: harness.session,
    worktrees: uniqueRoots,
    branches: namedBranches,
    seen,
  };
  yield* sessions.updateState(harness.session, (cur) =>
    Effect.succeed([{ ...cur, changes: stored }, undefined] as const),
  );

  return {
    session: stored.session,
    worktrees: stored.worktrees,
    branches: stored.branches,
  };
});

/** List every session that has declared worktrees or branches (`leaf session list`). */
export const cmdSessionList: Effect.Effect<
  { readonly sessions: ReadonlyArray<SessionChangesPublic> },
  RecordCorruptError | PlatformError.PlatformError,
  Sessions
> = Effect.gen(function* () {
  const sessions = yield* Sessions;
  const records = yield* sessions.listChanges;
  return {
    sessions: records.map((record) => ({
      session: record.session,
      worktrees: record.worktrees,
      branches: record.branches,
    })),
  };
});

/**
 * Notify a session that declared its worktrees once per move into an undeclared
 * worktree (`session_changes.note_move`).
 */
export const noteSessionMove = Effect.fn("sessionChanges.noteMove")(function* (
  sessionId: string,
  cwd: string,
): Effect.fn.Return<
  void,
  RecordCorruptError | PlatformError.PlatformError | FileLockError | LockTimeoutError,
  FileSystem.FileSystem | Path.Path | Sessions
> {
  const sessions = yield* Sessions;
  const currentState = yield* sessions.readState(sessionId);
  if (currentState?.changes === undefined) return;
  const at = yield* worktreeRoot(cwd);
  if (at === undefined) return;

  yield* sessions.updateState(sessionId, (cur) => {
    const record = cur.changes;
    if (
      record === undefined ||
      record.seen === at ||
      record.worktrees.includes(at)
    ) {
      return Effect.succeed([undefined, undefined] as const);
    }
    const line =
      `Leaf: ${at} isn't among the worktrees you named as yours. If your work is ` +
      "there, run `leaf session set` again with the whole list.";
    return Effect.succeed([
      {
        ...cur,
        changes: { ...record, seen: at },
        queuedLines: [...(cur.queuedLines ?? []), line],
      },
      undefined,
    ] as const);
  });
});
