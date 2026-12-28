/** What a driver reads of a page's event log, and the logs it keeps as evidence. */
import path from "node:path";
import { Console, Effect, FileSystem } from "effect";
import { errorMessage } from "../../../server/platform/refusals.ts";
import type { EventRecord } from "../../../server/records/events.ts";
import { buildThreads, isAnswer } from "../../../server/records/threads.ts";
import {
  EVENTS_FILE,
  isAbsentError,
  OBSERVATIONS_ARCHIVE_DIR,
  OBSERVATIONS_FILE,
} from "../../../server/storage/files.ts";

/** Successful agent answers to `responds`, each as its latest edit left it. */
export const successfulReplies = (
  events: ReadonlyArray<EventRecord>,
  responds: string,
): ReadonlyArray<EventRecord> =>
  [...buildThreads(events, { within: new Map() }).values()].flatMap((thread) =>
    thread.turns
      .filter((turn) => isAnswer(turn) && turn.responds === responds)
      .map((turn) => thread.msgs.find((message) => message.id === turn.id) ?? turn),
  );

/** Copy `events.jsonl`, `observations.jsonl`, and `observations/` into `evidence`. */
export const copyPageLogs = Effect.fn("pageLogs.copyPageLogs")(function* (
  pageDir: string,
  evidence: string,
) {
  const files = yield* FileSystem.FileSystem;
  for (const name of [EVENTS_FILE, OBSERVATIONS_FILE, OBSERVATIONS_ARCHIVE_DIR]) {
    yield* files
      .copy(path.join(pageDir, name), path.join(evidence, name), { overwrite: true })
      .pipe(
        Effect.catchIf(isAbsentError, () => Effect.void),
        Effect.catch((err) =>
          Console.error(`Failed to copy ${name} to evidence: ${errorMessage(err)}`),
        ),
      );
  }
});
