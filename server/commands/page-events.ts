/**
 * `leaf page events PAGE [--after SEQ] [--follow]` CLI command.
 *
 * Prints each event after `after` as one JSON line, flushed immediately per
 * line, preserving unrecognized event kinds and extra fields. With `--follow`,
 * tails live appends from any process by merging
 * `FileSystem.watch` with a 1-second tick through `Stream.mapAccumEffect`.
 * `SIGINT`, `SIGTERM`, and closed stdout (`EPIPE`) exit `0` cleanly; log
 * removal, replacement, or truncation exits `1` with
 * `{ "error": "<log> is gone", "findings": [] }` on stderr (`printsItself`).
 */
import { Deferred, Effect, Exit, FileSystem, Path, Schema, Stream } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { LiveLayer } from "../live-layer";
import { cmdClaim, cmdClose, cmdRelease } from "../pages/hosting";
import { cmdLintPagePackages, PageLintPackagesResultSchema } from "../pages/packages";
import { printsItself } from "../platform/cli-presenter";
import { linesCommand, noteFindings, resultCommand } from "../platform/command-result";
import { RefusedError } from "../platform/refusals";
import { SignalExit } from "../platform/run-main";
import { NonNegativeInt } from "../platform/util";
import {
  EventRecord,
  initialTailState,
  readTail,
  type TailState,
} from "../records/events";
import { makeCheckFinding } from "../records/findings";
import { EVENTS_FILE, resolvePageDir } from "../storage/files";
import { writablePageDir } from "../pages/renewal";
import {
  pagePublishCommand,
  pageReadCommand,
  pageRenderDrawingCommand,
} from "./page-actions";
import { pageCheckCommand } from "./page-check";
import { pageExportCommand, pageInitCommand, pageMediaCommand } from "./page-export";
import { pageInspectCommand } from "./page-inspect";
import { pageListCommand } from "./page-list";
import { pageObservationsCommand } from "./page-observations";
import { pageReferenceCommand } from "./page-reference";
import { pageStateCommand } from "./page-state";
import { pageDriveCopyCommand, pageTryCommand } from "./page-try";

const logGoneRefusal = (logPath: string): RefusedError =>
  new RefusedError({
    reason: `${logPath} is gone`,
    exitCode: 1,
  });

/** Read the events past `state`, naming on stderr each line there that holds none. */
const readNoting = Effect.fnUntraced(function* (
  logPath: string,
  state: TailState,
  after: number,
) {
  const read = yield* readTail(logPath, state, after).pipe(
    Effect.catchTag("LogGoneError", () => Effect.fail(logGoneRefusal(logPath))),
  );
  if (read.skipped.length > 0)
    yield* noteFindings(
      makeCheckFinding("skipped-log-lines", "", { path: logPath, lines: read.skipped }),
    );
  return read;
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
        readNoting(logPath, state, after).pipe(
          Effect.map(({ events, state: next }) => [next, [...events]] as const),
        ),
    ),
  );
});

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
        const { events } = yield* readNoting(logPath, initialTailState(), after);
        return Stream.fromIterable(events);
      }),
    ),
).pipe(
  printsItself,
  Command.withShortDescription("Print the event log as JSON lines."),
  Command.withDescription(
    "Print the page's event log, one JSON record a line, in order of `seq`. This only reads: it acknowledges no update. A line of the log that holds no event is named on stderr.",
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
    "Lint a page's local package copies and page/widgets/ modules.",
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
  },
  PageClaimResultSchema,
  ({ page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdClaim(pageDir);
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  Command.withShortDescription("Hold a page, so its updates come to this session."),
  Command.withDescription(
    "Claim PAGE for this session, without starting or stopping its server. The user's updates there then come to this session.\n\n" +
      "A session that held PAGE loses it without being asked, so first see in `leaf page list` whether that session is alive (`session_alive`). Activates the saved source, and prints how many items wait on the user (`questions`) and on you (`tasks`), and why the saved source can't go live (`source_error`).",
  ),
);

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
      return yield* cmdRelease(pageDir);
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  Command.withShortDescription("Stop holding a page, whatever is left undone."),
  Command.withDescription(
    "Drop this session's claim on PAGE, whatever it leaves undone.\n\n" +
      "Notes the unread updates, owed answers and open tasks left behind; `leaf page close` refuses while any remain. A session server stops once no session holds its page; a persistent one keeps running. Works on a page this Leaf can't read. Refuses while another session holds PAGE.",
  ),
);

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
      const pageDir = yield* writablePageDir(page);
      return yield* cmdClose(pageDir);
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  Command.withShortDescription("Stop holding a page whose work is done."),
  Command.withDescription(
    "Drop this session's claim on a page whose work is done.\n\n" +
      "Refuses while updates or page errors are unread, an answer is owed, a task of yours is open, or another session holds PAGE. Questions on the user stay open and don't prevent it. A session server stops once no session holds its page; a persistent one keeps running.",
  ),
);

export const pageCommand = Command.make("page").pipe(
  Command.withShortDescription("Create, check, publish, and read pages."),
  Command.withDescription(
    "Create, check, publish, and read pages.\n\n" +
      "The author writes PAGE/index.html and PAGE/page/. A valid save goes live without a command where the page is served, and otherwise when a command such as `leaf page state` or `leaf thread reply` next activates it. An invalid save leaves the last valid one live; an error only a browser finds doesn't make a save invalid.",
  ),
  Command.withSubcommands([
    pageCheckCommand,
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
    pagePublishCommand,
    pageReadCommand,
    pageReferenceCommand,
    pageReleaseCommand,
    pageRenderDrawingCommand,
    pageStateCommand,
    pageTryCommand,
    pageDriveCopyCommand,
  ]),
);
