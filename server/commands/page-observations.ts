/**
 * `leaf page observations PAGE [--tab ID] [--since ISO_TIME] [--until ISO_TIME] [--type TYPE]...`
 * CLI command (`src/leaf/commands/cli.py:observations`,
 * `src/leaf/log/observation_log.py:read_observations`).
 *
 * Prints host-ordered diagnostics oldest first, one JSON record a line:
 * browser gestures, request timings, `leaf` commands, gzipped and uncompressed
 * archives, and (as `type: "event"`) stored `events.jsonl` rows with private
 * session `context`. `SIGINT`, `SIGTERM`, and closed stdout (`EPIPE`) exit `0`
 * cleanly; invalid timestamps, `--since >= --until`, and page refusals emit one
 * JSON refusal on stderr (`printsItself`) and exit `1`.
 */
import { Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { printsItself } from "../platform/cli-presenter";
import { writeFdLine } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { SignalExit } from "../platform/run-main";
import { jsonlLine } from "../records/events";
import { observationTime, readObservations } from "../records/observations";
import { resolvePageDir } from "../storage/files";

export const pageObservationsCommand = Command.make(
  "observations",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    tab: Flag.String("tab").pipe(
      Flag.withMetavar("ID"),
      Flag.optional,
      Flag.withDescription("only one browser tab's records, by their `tab`"),
    ),
    since: Flag.String("since").pipe(
      Flag.withMetavar("ISO_TIME"),
      Flag.optional,
      Flag.withDescription("only from this time on, such as 2026-05-04T09:00:00Z"),
    ),
    until: Flag.String("until").pipe(
      Flag.withMetavar("ISO_TIME"),
      Flag.optional,
      Flag.withDescription("only before this time"),
    ),
    types: Flag.String("type").pipe(
      Flag.withMetavar("TYPE"),
      Flag.atLeast(0),
      Flag.withDescription(
        "only records of this `type`; repeat for more; an unknown type is not refused",
      ),
    ),
  },
  ({ page, since, tab, types, until }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const signalExit = yield* SignalExit;
      yield* signalExit.setExitCode(["SIGINT", "SIGTERM"], 0);

      const start = Option.isSome(since)
        ? yield* observationTime(since.value)
        : undefined;
      const stop = Option.isSome(until)
        ? yield* observationTime(until.value)
        : undefined;
      if (start !== undefined && stop !== undefined && start >= stop) {
        return yield* new RefusedError({ reason: "--since must precede --until" });
      }

      const records = yield* readObservations(pageDir, {
        tab: Option.getOrUndefined(tab),
        since: start,
        until: stop,
        types,
      });

      yield* Effect.forEach(records, (record) => writeFdLine(1, jsonlLine(record)), {
        discard: true,
      }).pipe(Effect.catchTag("BrokenPipeError", () => Effect.void));
    }).pipe(
      Effect.catchTag("InvalidObservationTimeError", (err) =>
        Effect.fail(new RefusedError({ reason: err.message })),
      ),
    ),
).pipe(
  printsItself,
  Command.withDescription(
    "Print diagnostics, oldest first, one JSON record a line: gestures in the user's browser, request timings, `leaf` commands and, as type `event`, the page's event log.",
  ),
);
