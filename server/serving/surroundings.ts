/**
 * What the page's server notes on the page's private trace of the world around it, as it
 * changes, since no other record holds either once it has changed:
 *
 * - `activity`: each move of what the page reads of its agent (`canonicalActivity`), such
 *   as a wait on a permission dialog, with when the session's latest turn opened and
 *   closed (`turn_opened`, `turn_closed`). Once that turn has closed, it adds the model
 *   that answered in it and, where the harness gave up on it, why
 *   (`Harnesses.lastAnswer`).
 * - `code`: for each revision, where the worktrees the session names as its own stand
 *   (`leaf session set`), or its directory's where it names none: the commit, the branch
 *   and whether files differ from that commit. It is read as the server first sees the
 *   revision live, so one that went live while no server ran has a `live_since` well
 *   before its row. A server that starts later notes the revision it finds too, so a
 *   revision's first row is the one to read.
 *
 * Both outlast the trace file they are written to (`KEPT_TYPES`,
 * `../records/observations.ts`). Nothing is noted while no server runs, and
 * `server_exit` says since when.
 */
import { DateTime, Effect, Equal, FileSystem, Path, Semaphore } from "effect";
import { ChildProcessSpawner } from "effect/process";
import { Harnesses } from "../agents/harnesses/index";
import type { ResolvedClaim } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { readGit } from "../platform/detached";
import type { FileLock } from "../platform/file-lock";
import { noteObservation } from "../records/observations";
import type { LoadedRevision } from "../source/revisions";
import type { PageListingPayload } from "./listing-publisher";

interface Surroundings {
  readonly listing: PageListingPayload;
  /** The active revision. */
  readonly active: Pick<LoadedRevision, "revision" | "activatedAt"> | null;
  readonly claim?: ResolvedClaim | null | undefined;
}

/** Where the checkout holding `directory` stands, or null outside Git. */
const checkout = Effect.fnUntraced(function* (directory: string) {
  const [where, status] = yield* Effect.all(
    [
      readGit(directory, [
        "rev-parse",
        "--path-format=absolute",
        "--show-toplevel",
        "--git-common-dir",
      ]),
      readGit(directory, ["status", "--porcelain=v2", "--branch"]),
    ],
    { concurrency: 2 },
  );
  if (!where.ok || !status.ok) return null;
  const [worktree, repository] = where.stdout.split("\n");
  const lines = status.stdout.split("\n").filter((line) => line !== "");
  const head = (name: string) =>
    lines.find((line) => line.startsWith(`# ${name} `))?.slice(name.length + 3);
  return {
    worktree,
    repository,
    commit: head("branch.oid"),
    branch: head("branch.head"),
    changed: lines.some((line) => !line.startsWith("#")),
  };
});

/** A noter for `pageDir`, which its server tells each reading it makes of the page. */
export const surroundingsNoter = Effect.fn("surroundings.noter")(function* (
  pageDir: string,
) {
  const harnesses = yield* Harnesses;
  const sessions = yield* Sessions;
  // One reading at a time, so that the rows stand in the order of the readings.
  const turn = yield* Semaphore.make(1);
  let noted: object | null = null;
  let revisionNoted: number | null = null;

  const noteActivity = Effect.fnUntraced(function* ({ claim, listing }: Surroundings) {
    const { activity, claim_session } = listing;
    const session = claim?.session ?? null;
    const taken =
      session === null || session.turn.kind === "unstarted" ? null : session.turn;
    const opened = taken?.openedAt ?? null;
    const closed = taken?.kind === "closed" ? taken.closedAt : null;
    const now = {
      session: claim_session,
      presence: activity.presence,
      state: activity.state,
      reason: activity.reason,
      step: activity.step?.kind ?? null,
      turn_opened: opened && DateTime.formatIso(opened),
      turn_closed: closed && DateTime.formatIso(closed),
    };
    if (Equal.equals(now, noted)) return;
    noted = now;
    const harness = claim ? harnesses.fromClaim(claim.claim, claim.session) : null;
    const answer =
      harness !== null && opened !== null && closed !== null
        ? yield* harnesses.lastAnswer(harness, opened, closed)
        : null;
    yield* noteObservation(
      pageDir,
      { type: "activity", ...now, ...answer },
      { source: "server" },
    );
  });

  const noteCode = Effect.fnUntraced(function* ({ active, listing }: Surroundings) {
    const { claim_session: session, session_cwd } = listing;
    if (active === null || active.revision === revisionNoted) return;
    if (session === null || session_cwd === null) return;
    revisionNoted = active.revision;
    const named = yield* sessions
      .readChanges(session)
      .pipe(Effect.orElseSucceed(() => undefined));
    const checkouts = (yield* Effect.forEach(
      named?.worktrees.length ? named.worktrees : [session_cwd],
      checkout,
    )).filter((stands) => stands !== null);
    if (checkouts.length === 0) return;
    yield* noteObservation(
      pageDir,
      {
        type: "code",
        revision: active.revision,
        live_since: active.activatedAt,
        session,
        checkouts,
      },
      { source: "server" },
    );
  });

  return (
    read: Surroundings,
  ): Effect.Effect<
    void,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | ChildProcessSpawner.ChildProcessSpawner
  > => turn.withPermit(Effect.andThen(noteActivity(read), noteCode(read)));
});
