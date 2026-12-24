/**
 * `leaf page events PAGE [--after SEQ] [--follow]` CLI command.
 *
 * Prints each event after `after` as one JSON line, flushed immediately per
 * line, preserving unrecognized event kinds and extra fields. With `--follow`,
 * tails live appends from any process (Bun or Python) by merging
 * `FileSystem.watch` with a 1-second tick through `Stream.mapAccumEffect`.
 * `SIGINT`, `SIGTERM`, and closed stdout (`EPIPE`) exit `0` cleanly; log
 * removal, replacement, or truncation exits `1` with
 * `{ "error": "<log> is gone", "findings": [] }` on stderr (`printsItself`).
 */
import { Deferred, Effect, Exit, FileSystem, Path, Schema, Stream } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { LiveServingLayer } from "../live-layer";
import { cmdClaim, cmdClose, cmdRelease } from "../pages/hosting";
import { cmdLintPagePackages, PageLintPackagesResultSchema } from "../pages/packages";
import { printsItself } from "../platform/cli-presenter";
import { linesCommand, resultCommand } from "../platform/command-result";
import { RefusedError } from "../platform/refusals";
import { SignalExit } from "../platform/run-main";
import { EventRecord, initialTailState, readTail } from "../records/events";
import { EVENTS_FILE, resolvePageDir } from "../storage/files";
import {
  pagePictureCommand,
  pageReadCommand,
  pageReportCommand,
  pageStampCommand,
} from "./page-actions";
import { pageExportCommand, pageInitCommand, pageMediaCommand } from "./page-export";
import { pageInspectCommand } from "./page-inspect";
import { pageListCommand } from "./page-list";
import { pageObservationsCommand } from "./page-observations";
import { pageReferenceCommand } from "./page-reference";
import { pageStateCommand } from "./page-state";

const logGoneRefusal = (logPath: string): RefusedError =>
  new RefusedError({
    reason: `${logPath} is gone`,
    exitCode: 1,
  });

/**
 * Stream events after `after` and follow live appends until stopped (`SIGINT`,
 * `SIGTERM`, or closed stdout `EPIPE`) or the log is removed/replaced/truncated.
 */
const followEvents = Effect.fnUntraced(function* (logPath: string, after: number) {
  const fs = yield* FileSystem.FileSystem;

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

  return triggers.pipe(
    Stream.mapAccumEffect(
      () => initialTailState(),
      (state) =>
        readTail(logPath, state, after).pipe(
          Effect.map(({ events, state: next }) => [next, [...events]] as const),
          Effect.catchTag("LogGoneError", () => Effect.fail(logGoneRefusal(logPath))),
        ),
    ),
  );
});

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

const pageEventsCommand = linesCommand(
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
  EventRecord,
  ({ after, follow, page }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const pageDir = yield* resolvePageDir(page);
        const signalExit = yield* SignalExit;
        yield* signalExit.setExitCode(["SIGINT", "SIGTERM"], 0);
        const logPath = (yield* Path.Path).join(pageDir, EVENTS_FILE);
        if (follow) return yield* followEvents(logPath, after);
        const { events } = yield* readTail(logPath, initialTailState(), after).pipe(
          Effect.catchTag("LogGoneError", () => Effect.fail(logGoneRefusal(logPath))),
        );
        return Stream.fromIterable(events);
      }),
    ),
).pipe(
  printsItself,
  Command.withDescription(
    "Print the page's event log, one JSON record a line, in order of `seq`. This only reads: it acknowledges no update.",
  ),
);

const pageLintPackagesCommand = resultCommand(
  "_lint-packages",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory to lint local packages for."),
    ),
  },
  PageLintPackagesResultSchema,
  ({ page }) => cmdLintPagePackages(page),
).pipe(
  Command.unlisted,
  Command.withDescription(
    "Lint a page's local package copies and page/widgets/*.js modules.",
  ),
);

const PageClaimResultSchema = Schema.Struct({
  session: Schema.String,
  user_instructions: Schema.optionalKey(Schema.String),
  questions: Schema.optionalKey(Schema.Int),
  tasks: Schema.optionalKey(Schema.Int),
  source_error: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const PageReleaseResultSchema = Schema.Struct({
  session: Schema.NullOr(Schema.String),
});

const pageClaimCommand = resultCommand(
  "claim",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    alongside: Flag.Boolean("alongside").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Hold PAGE beside the pages this session already holds."),
    ),
  },
  PageClaimResultSchema,
  ({ alongside, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdClaim(pageDir, { alongside }).pipe(
        Effect.catchTag("ServerChangingError", (err) =>
          Effect.fail(new RefusedError({ reason: err.reason })),
        ),
      );
    }).pipe(
      Effect.provide(LiveServingLayer),
      Effect.catchTag("PosixError", Effect.die),
    ),
).pipe(Command.withDescription("Hold a page, so its updates come to this session."));

const pageReleaseCommand = resultCommand(
  "release",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
  },
  PageReleaseResultSchema,
  ({ page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdRelease(pageDir).pipe(
        Effect.catchTag("ServerChangingError", (err) =>
          Effect.fail(new RefusedError({ reason: err.reason })),
        ),
      );
    }).pipe(
      Effect.provide(LiveServingLayer),
      Effect.catchTag("PosixError", Effect.die),
    ),
).pipe(Command.withDescription("Stop holding a page, whatever is left undone."));

const pageCloseCommand = resultCommand(
  "close",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
  },
  PageReleaseResultSchema,
  ({ page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdClose(pageDir).pipe(
        Effect.catchTag("ServerChangingError", (err) =>
          Effect.fail(new RefusedError({ reason: err.reason })),
        ),
      );
    }).pipe(
      Effect.provide(LiveServingLayer),
      Effect.catchTag("PosixError", Effect.die),
    ),
).pipe(Command.withDescription("Stop holding a page whose work is done."));

export const pageCommand = Command.make("page").pipe(
  Command.withDescription("Create, check, stamp, and read pages."),
  Command.withSubcommands([
    pageClaimCommand,
    pageCloseCommand,
    pageEventsCommand,
    pageExportCommand,
    pageInitCommand,
    pageInspectCommand,
    pageLintPackagesCommand,
    pageListCommand,
    pageMediaCommand,
    pageObservationsCommand,
    pagePictureCommand,
    pageReadCommand,
    pageReferenceCommand,
    pageReleaseCommand,
    pageReportCommand,
    pageStampCommand,
    pageStateCommand,
  ]),
);
