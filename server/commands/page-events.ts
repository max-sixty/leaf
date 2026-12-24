/**
 * `leaf page events PAGE [--after SEQ] [--follow]` CLI command
 * (`src/leaf/log/event_log.py:cmd_events`, `src/leaf/commands/cli.py:events`).
 *
 * Prints each event after `after` as one JSON line, flushed immediately per
 * line, preserving unrecognized event kinds and extra fields. With `--follow`,
 * tails live appends from any process (Bun or Python) by merging
 * `FileSystem.watch` with a 1-second tick through `Stream.mapAccumEffect`.
 * `SIGINT`, `SIGTERM`, and closed stdout (`EPIPE`) exit `0` cleanly; log
 * removal, replacement, or truncation exits `1` with
 * `{ "error": "<log> is gone", "findings": [] }` on stderr (`printsItself`).
 */
import {
  Deferred,
  Effect,
  Exit,
  FileSystem,
  Path,
  type PlatformError,
  Schema,
  Stream,
} from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { printsItself } from "../platform/cli-presenter";
import { writeFdLine } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { SignalExit } from "../platform/run-main";
import { initialTailState, jsonlLine, readTail } from "../records/events";
import { EVENTS_FILE, resolvePageDir } from "../storage/files";
import { pageInspectCommand } from "./page-inspect";
import { pageListCommand } from "./page-list";
import { pageObservationsCommand } from "./page-observations";
import { pageReferenceCommand } from "./page-reference";

const logGoneRefusal = (logPath: string): RefusedError =>
  new RefusedError({
    reason: `${logPath} is gone`,
    exitCode: 1,
  });

/**
 * Stream events after `after` and follow live appends until stopped (`SIGINT`,
 * `SIGTERM`, or closed stdout `EPIPE`) or the log is removed/replaced/truncated.
 */
const followEvents = Effect.fn("pageEvents.followEvents")(function* (
  pageDir: string,
  after: number,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const logPath = pathService.join(pageDir, EVENTS_FILE);

  const triggers = Stream.unwrap(
    Effect.gen(function* () {
      const ready = yield* Deferred.make<void>();
      const watchStream = fs
        .watch(logPath, {
          onReady: () => {
            Deferred.doneUnsafe(ready, Exit.void);
          },
        })
        .pipe(
          Stream.catchCause(() =>
            Stream.fromEffect(Deferred.succeed(ready, undefined)).pipe(Stream.drain),
          ),
        );
      return Stream.merge(
        watchStream,
        Stream.concat(
          Stream.fromEffect(Deferred.await(ready)),
          Stream.tick("1 second"),
        ),
      );
    }),
  );

  yield* triggers.pipe(
    Stream.mapAccumEffect(
      () => initialTailState(),
      (state) =>
        readTail(logPath, state, after).pipe(
          Effect.map(({ events, state: next }) => [next, [...events]] as const),
          Effect.catchTag("LogGoneError", () => Effect.fail(logGoneRefusal(logPath))),
        ),
    ),
    Stream.runForEach((event) => writeFdLine(1, jsonlLine(event))),
    Effect.catchTag("BrokenPipeError", () => Effect.void),
  );
});

const cmdPageEvents = Effect.fn("pageEvents.cmdPageEvents")(function* (
  pageDir: string,
  options: { readonly after: number; readonly follow: boolean },
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | SignalExit
> {
  const signalExit = yield* SignalExit;
  yield* signalExit.setExitCode(["SIGINT", "SIGTERM"], 0);

  if (options.follow) {
    yield* followEvents(pageDir, options.after);
    return;
  }

  const pathService = yield* Path.Path;
  const logPath = pathService.join(pageDir, EVENTS_FILE);
  const { events } = yield* readTail(logPath, initialTailState(), options.after).pipe(
    Effect.catchTag("LogGoneError", () => Effect.fail(logGoneRefusal(logPath))),
  );
  yield* Effect.forEach(events, (event) => writeFdLine(1, jsonlLine(event)), {
    discard: true,
  }).pipe(Effect.catchTag("BrokenPipeError", () => Effect.void));
});

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

const pageEventsCommand = Command.make(
  "events",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    after: Flag.Int("after").pipe(
      Flag.withMetavar("SEQ"),
      Flag.withSchema(NonNegativeInt),
      Flag.withDefault(0),
      Flag.withDescription("only the events after this `seq`"),
    ),
    follow: Flag.Boolean("follow").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "then print each new event as it is appended, until stopped",
      ),
    ),
  },
  ({ after, follow, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      yield* cmdPageEvents(pageDir, { after, follow });
    }),
).pipe(
  printsItself,
  Command.withDescription(
    "Print the page's event log, one JSON record a line, in order of `seq`.",
  ),
);

export const pageCommand = Command.make("page").pipe(
  Command.withDescription("Create, check, and read pages."),
  Command.withSubcommands([
    pageEventsCommand,
    pageInspectCommand,
    pageListCommand,
    pageObservationsCommand,
    pageReferenceCommand,
  ]),
);
