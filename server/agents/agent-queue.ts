/**
 * Agent step-queue helpers backed by unified `Sessions.queueLines` /
 * `Sessions.takeQueuedLines`.
 *
 * Lines wait in `SessionState.queuedLines` for the session's next prompt or
 * tool-boundary hook and never wake an idle session.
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
 * whether they were queued (`agent_queue.tell`).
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
  const held = yield* claims.list(harness.session);
  const active = yield* Effect.filter(held, (item) => claims.isActive(item));
  if (active.length === 0) return false;

  const idSuffix = typeof record["id"] === "string" ? ` (${record["id"]})` : "";
  const what = `\`leaf ${command}\`${idSuffix}`;
  yield* queueAgentLines(
    harness.session,
    found.map((note) => `Leaf's note on ${what}: ${note.text}`),
  );
  return true;
});
