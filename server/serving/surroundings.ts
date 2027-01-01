/**
 * What the page's server notes on the page's private trace of the world around it, as it
 * changes, since no other record holds either once it has changed:
 *
 * - `activity`: each move of what the page reads of its agent (`canonicalActivity`), such
 *   as a turn opening, a wait on a permission dialog and the turn's end. Where nothing of
 *   the session's is running, it adds the model of the last answer and, where the harness
 *   gave up on that turn, why (`Harnesses.lastAnswer`). `turn_open` says whether the
 *   session's turn was open and not seen idle, since not every harness shows its steps.
 * - `code`: the commit and branch the session's directory was on as its server first saw
 *   a revision live, and whether files there differed from that commit. A server that
 *   starts later notes the revision it finds too, so a revision's first row is the one to
 *   read.
 *
 * Both outlast the trace file they are written to (`KEPT_TYPES`,
 * `../records/observations.ts`). Nothing is noted while no server runs, and
 * `server_exit` says since when.
 */
import { Effect, Equal, FileSystem, Path } from "effect";
import { ChildProcessSpawner } from "effect/process";
import { Harnesses } from "../agents/harnesses/index";
import type { LiveFacts } from "../agents/presence";
import type { ResolvedClaim } from "../agents/schemas";
import { isTurnOpen } from "../agents/sessions";
import { runCommandCapture } from "../platform/detached";
import type { FileLock } from "../platform/file-lock";
import { noteObservation } from "../records/observations";
import type { PageListingPayload } from "./listing-publisher";

interface Surroundings {
  readonly listing: PageListingPayload;
  readonly revision: number | null;
  readonly claim?: ResolvedClaim | null | undefined;
  readonly live?: LiveFacts | undefined;
}

/** Where `cwd`'s checkout stands, or null outside Git. It takes none of Git's locks,
 * which would fail a command the agent runs there at the same time. */
const checkout = Effect.fnUntraced(function* (cwd: string) {
  const git = (...args: ReadonlyArray<string>) =>
    runCommandCapture("git", ["--no-optional-locks", ...args], { cwd }).pipe(
      Effect.map(({ exitCode, stdout }) => (exitCode === 0 ? stdout : null)),
      Effect.orElseSucceed(() => null),
    );
  const [where, status] = yield* Effect.all(
    [
      git("rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"),
      git("status", "--porcelain=v2", "--branch"),
    ],
    { concurrency: 2 },
  );
  if (where === null || status === null) return null;
  const [worktree, repository] = where.split("\n");
  const lines = status.split("\n").filter((line) => line !== "");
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
  let noted: object | null = null;
  let revisionNoted: number | null = null;

  return Effect.fn("surroundings.note")(function* ({
    claim,
    listing: { activity, claim_session, session_cwd },
    live,
    revision,
  }: Surroundings): Effect.fn.Return<
    void,
    never,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | ChildProcessSpawner.ChildProcessSpawner
  > {
    const now = {
      session: claim_session,
      presence: activity.presence,
      state: activity.state,
      reason: activity.reason,
      step: activity.step?.kind ?? null,
      turn_open: isTurnOpen(claim?.session) && live?.live_turn?.state !== "idle",
    };
    if (!Equal.equals(now, noted)) {
      noted = now;
      const harness = claim ? harnesses.fromClaim(claim.claim, claim.session) : null;
      const last =
        harness !== null && now.step === null
          ? yield* harnesses.lastAnswer(harness)
          : null;
      yield* noteObservation(
        pageDir,
        { type: "activity", ...now, ...last },
        { source: "server" },
      );
    }
    if (revision !== null && revision !== revisionNoted) {
      revisionNoted = revision;
      const stands = session_cwd === null ? null : yield* checkout(session_cwd);
      if (stands !== null)
        yield* noteObservation(
          pageDir,
          { type: "code", revision, session: claim_session, ...stands },
          { source: "server" },
        );
    }
  });
});
