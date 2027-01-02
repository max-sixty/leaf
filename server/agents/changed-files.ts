/**
 * What tells a session that a file one of its pages shows has changed.
 *
 * The page's own views of a bound file follow it, but the sentences, questions and
 * messages the agent wrote from it don't, and the agent sees no write but its own. So as
 * the user's next message arrives, Leaf queues a line that names each file changed since
 * the page's last revision, and the agent judges what it overtook. The change itself
 * wakes nobody: a page can show a file that changes every minute.
 *
 * Each change is told once. One from before the session's last prompt was told then,
 * unless the session took the page since.
 */
import { DateTime, Effect } from "effect";
import { fileCtimeMs } from "../platform/fs-ops";
import { readPageLog } from "../records/events";
import { boundPaths } from "../source/file-bindings";
import { latestRevision, revisionEvents } from "../source/revisions";
import type { ResolvedClaim } from "./schemas";
import { Sessions } from "./sessions";

export const changedFilesLine = (
  pagePath: string,
  files: ReadonlyArray<string>,
): string =>
  `Leaf: ${files.join(" and ")} changed since ${pagePath} was last revised. What the page ` +
  "draws from its files is current. Your own words there, in its questions and open threads " +
  "too, may still go by what a file said before.";

/** The files `pageDir` shows that changed after both its last revision and `told`. A page
 *  that can't be read has none, since the same prompt says what is wrong with it. */
const changedFiles = Effect.fn("changedFiles.read")(
  function* (pageDir: string, told: number) {
    const events = (yield* readPageLog(pageDir))?.events ?? [];
    const revision = latestRevision(events);
    if (revision === null) return [];
    const revised = Date.parse(revisionEvents(events).get(revision)!.ts);
    return yield* Effect.filter((yield* boundPaths(pageDir)).values(), (file) =>
      fileCtimeMs(file).pipe(Effect.map((at = 0) => at > Math.max(revised, told))),
    );
  },
  Effect.catchTag("PlatformError", () => Effect.succeed([])),
);

/** Queue a line for each of `held` whose files changed since the prompt at `prompted`. */
export const noteChangedFiles = Effect.fn("changedFiles.note")(function* (
  sessionId: string,
  held: ReadonlyArray<ResolvedClaim>,
  prompted: DateTime.Utc | null,
) {
  const lines: Array<string> = [];
  for (const { claim } of held) {
    const told =
      prompted !== null && DateTime.isLessThan(claim.ts, prompted)
        ? DateTime.toEpochMillis(prompted)
        : 0;
    const files = yield* changedFiles(claim.page, told);
    if (files.length > 0) lines.push(changedFilesLine(claim.page, files));
  }
  if (lines.length > 0) yield* (yield* Sessions).queueLines(sessionId, lines);
});
