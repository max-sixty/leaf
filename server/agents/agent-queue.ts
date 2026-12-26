/**
 * Lines Leaf queues for a session's agent to read at its next step
 * (`SessionState.queuedLines`). The next prompt or tool-boundary hook prints them into
 * the agent's context (`hook-transport.ts`).
 *
 * The maintainer asked that the agent hear what each model call Leaf runs for its
 * session did. That reaches it here: what the turn-end check wrote, fixed, repaired or
 * left to it, and the summary fork's summaries. Each line gives the record's id or the
 * words that changed, so the agent can keep, withdraw or replace the record as it would
 * its own. The progress message a line fork writes (`forks.ts`) reaches it in the
 * thread's next delivery instead.
 *
 * Those lines never wake the agent, even where they leave it work. The maintainer
 * decided that upkeep of the page should wait for the agent's next step rather than
 * spend one of the user's turns. The page can then still be stale when the user comes
 * back and reads it, a gap that the turn-end check's repair fork closes for stale
 * passages.
 *
 * A command the agent runs also queues its notes here (`tellAgent`) rather than
 * printing them in the `findings` of its JSON. The maintainer chose this because agents
 * often pipe a command's output through `jq .id` or `head -c`, which drops what follows
 * the result. The notes stay in the output when the command fails, since they say why,
 * and when no hook will print the queue. A subagent's command shares the session's
 * queue, so on Claude Code its notes reach the main thread.
 *
 * A line leaves the queue once a hook prints it (`markAgentLinesHeard`), without
 * confirmation that the agent read it. In Claude Code,
 * lines are lost when Escape cancels a prompt while its hooks run, or when a module
 * reload discards a hook's output. What a lost line reported still stands on the page
 * or in its diagnostics (`observations.jsonl`), and the next prompt reports server and
 * page errors again (`Reconnect.serveAgain`), but a command's note has no second copy.
 * The maintainer chose this over tracking which lines arrived. Reading the transcript
 * to confirm them could repeat a line forever where an entry is truncated, and
 * confirming at a later hook repeats lines after an Escape and can count a dropped
 * prompt as read.
 */
import { Effect, type PlatformError } from "effect";
import type { FileLockError, LockTimeoutError } from "../platform/file-lock";
import type { SourceFinding } from "../platform/refusals";
import type { RecordCorruptError } from "../storage/records";
import { Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import { Sessions } from "./sessions";

type QueueError =
  | RecordCorruptError
  | PlatformError.PlatformError
  | FileLockError
  | LockTimeoutError;

/** Queue `lines` for `sessionId`'s next prompt or tool boundary. */
export const queueAgentLines = Effect.fn("agentQueue.queue")(function* (
  sessionId: string,
  lines: ReadonlyArray<string>,
): Effect.fn.Return<void, QueueError, Sessions> {
  if (lines.length === 0) return;
  const sessions = yield* Sessions;
  yield* sessions.queueLines(sessionId, lines);
});

/** Read all lines currently queued for `sessionId`'s next step. */
export const queuedAgentLines = Effect.fn("agentQueue.queued")(function* (
  sessionId: string,
): Effect.fn.Return<
  ReadonlyArray<string>,
  RecordCorruptError | PlatformError.PlatformError,
  Sessions
> {
  const sessions = yield* Sessions;
  const state = yield* sessions.readState(sessionId);
  return state?.queuedLines ?? [];
});

/** Remove `lines` that a hook or wake has already printed from `sessionId`'s queue. */
export const markAgentLinesHeard = Effect.fn("agentQueue.heard")(function* (
  sessionId: string,
  lines: ReadonlyArray<string>,
): Effect.fn.Return<void, QueueError, Sessions> {
  if (lines.length === 0) return;
  const sessions = yield* Sessions;
  yield* sessions.takeQueuedLines(sessionId, lines);
});

/**
 * Queue command findings for the running session's next step when hooks will
 * print the queue (`turnTakesInput` and session holds a claim), returning
 * whether they were queued.
 */
export const tellAgent = Effect.fn("agentQueue.tell")(function* (
  command: string,
  record: Readonly<Record<string, unknown>>,
  found: ReadonlyArray<SourceFinding>,
): Effect.fn.Return<boolean, QueueError, Harnesses | Claims | Sessions> {
  if (found.length === 0) return false;
  const harnesses = yield* Harnesses;
  const claims = yield* Claims;
  const harness = yield* harnesses.fromEnv;
  if (harness === null) return false;
  if (!(yield* harnesses.turnTakesInput(harness))) return false;
  if ((yield* claims.held(harness.session)).length === 0) return false;

  const idSuffix = typeof record["id"] === "string" ? ` (${record["id"]})` : "";
  const what = `\`leaf ${command}\`${idSuffix}`;
  yield* queueAgentLines(
    harness.session,
    found.map((note) => `Leaf's note on ${what}: ${note.text}`),
  );
  return true;
});
