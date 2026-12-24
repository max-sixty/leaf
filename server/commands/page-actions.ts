/**
 * `leaf page {stamp,report,picture,_read}` CLI subcommands.
 */
import { Duration, Effect, Layer, Option, type PlatformError, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { Harnesses } from "../agents/harnesses/index";
import { LiveAgentsLayer } from "../agents/live-layer";
import { LiveServingLayer } from "../live-layer";
import { PictureBrowser, cmdPicture } from "../pages/picture";
import { multiValueFlags } from "../platform/cli-presenter";
import { resultCommand } from "../platform/command-result";
import type { FileLockError, LockTimeoutError } from "../platform/file-lock";
import { lowerProcessPriority } from "../platform/fs-ops";
import { ExitStatusError, RefusedError } from "../platform/refusals";
import { EventRecord } from "../records/events";
import type { EventRefusedError } from "../records/findings";
import { cmdReport } from "../records/reports";
import { cmdStamp } from "../records/stamping";
import type { DuplicateEventIdError } from "../records/transaction";
import { readAndTell } from "../serving/handover";
import { resolvePageDir, statIfExists } from "../storage/files";
import { readBodyInput } from "./body-input";

const READ_NICENESS = 10;
const READ_DEADLINE = Duration.seconds(1800);

type EventWriteError =
  | RefusedError
  | EventRefusedError
  | DuplicateEventIdError
  | LockTimeoutError
  | FileLockError
  | PlatformError.PlatformError;

const mapEventWriteErrors = <A, R>(effect: Effect.Effect<A, EventWriteError, R>) =>
  effect.pipe(
    Effect.catchTags({
      EventRefusedError: (err) =>
        Effect.fail(new RefusedError({ reason: err.message, findings: [err.finding] })),
      DuplicateEventIdError: (err) =>
        Effect.fail(new RefusedError({ reason: err.message })),
    }),
  );

const PictureDeps = Layer.mergeAll(LiveServingLayer, PictureBrowser.unavailableLayer);

const PictureResultSchema = Schema.Struct({
  file: Schema.String.annotateKey({
    description: "Path to the rendered PNG picture of the drawing comment.",
  }),
});

export const pageStampCommand = resultCommand(
  "stamp",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(Flag.withDescription("The version note.")),
    ),
    file: Flag.optional(
      Flag.String("file").pipe(
        Flag.withMetavar("PATH"),
        Flag.withDescription(
          "Read the version note from PATH, - for stdin; with neither option, from piped stdin.",
        ),
      ),
    ),
    replace: Flag.String("replace").pipe(
      Flag.withMetavar("DIR DIGEST"),
      Flag.atLeast(0),
      Flag.withDescription(
        "First replace index.html and page/ with DIR's; refused if the page's source digest no longer matches DIGEST.",
      ),
    ),
  },
  EventRecord,
  ({ file, page, replace, text }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      let replacement: readonly [string, string] | undefined;
      if (replace.length > 0) {
        if (replace.length !== 2) {
          return yield* new RefusedError({
            reason: "--replace requires DIR and DIGEST",
            exitCode: 2,
          });
        }
        const [candidateDir, digest] = [replace[0]!, replace[1]!];
        const info = yield* statIfExists(candidateDir);
        if (info === undefined) {
          return yield* new RefusedError({
            reason: `Directory '${candidateDir}' does not exist.`,
            exitCode: 2,
          });
        }
        if (info.type !== "Directory") {
          return yield* new RefusedError({
            reason: `Path '${candidateDir}' is not a directory.`,
            exitCode: 2,
          });
        }
        replacement = [candidateDir, digest];
      }

      const body = yield* readBodyInput(text, file);
      const harnesses = yield* Harnesses;
      const voice = yield* harnesses.messageIdentity;
      return yield* mapEventWriteErrors(
        cmdStamp(pageDir, body, {
          replace: replacement,
          voice,
        }),
      );
    }).pipe(Effect.provide(LiveAgentsLayer), Effect.catchTag("PosixError", Effect.die)),
).pipe(
  multiValueFlags({ "--replace": 2 }),
  Command.withShortDescription("Stamp the saved source as the next version."),
  Command.withDescription(
    "Record the saved source as the page's next version, with a required version note. Refuses invalid or already-stamped source without changing the page.",
  ),
);

export const pageReportCommand = resultCommand(
  "report",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    widget: Argument.String("widget").pipe(
      Argument.withDescription("Id of the widget on the active revision."),
    ),
    verb: Argument.String("verb").pipe(
      Argument.withDescription("Agent-written verb declared for WIDGET."),
    ),
    fields: Argument.String("fields").pipe(
      Argument.variadic(),
      Argument.withDescription("Detail fields as NAME=VALUE pairs."),
    ),
  },
  EventRecord,
  ({ fields, page, verb, widget }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const harnesses = yield* Harnesses;
      const voice = yield* harnesses.messageIdentity;
      return yield* mapEventWriteErrors(
        cmdReport(pageDir, widget, verb, fields, { voice }),
      );
    }).pipe(Effect.provide(LiveAgentsLayer), Effect.catchTag("PosixError", Effect.die)),
).pipe(
  Command.withShortDescription(
    "Report a state change onto a page widget, as a worker.",
  ),
  Command.withDescription(
    "Report a declared agent-written state change onto WIDGET on the active revision, with NAME=VALUE detail fields.",
  ),
);

export const pagePictureCommand = resultCommand(
  "picture",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    message: Argument.String("message").pipe(
      Argument.withDescription("Id of the drawing comment to picture."),
    ),
  },
  PictureResultSchema,
  ({ message, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdPicture(pageDir, message);
    }).pipe(Effect.provide(PictureDeps), Effect.catchTag("PosixError", Effect.die)),
).pipe(
  Command.withShortDescription("Picture a drawing comment as the user saw it."),
  Command.withDescription(
    "Draw the drawing in comment MESSAGE over the page as the user saw it, and print the PNG's path as `file`.",
  ),
);

/**
 * Execute one bounded handover render check pass for `pageDir`.
 * Exits with `142` (`128 + SIGALRM`) if the deadline elapses before completion.
 */
export const cmdRead = Effect.fn("pageActions.cmdRead")(function* (
  pageDir: string,
  options?: {
    readonly deadline?: Duration.Input | undefined;
  },
) {
  const completed = yield* readAndTell(pageDir).pipe(
    Effect.as(true as const),
    Effect.timeoutOption(options?.deadline ?? READ_DEADLINE),
  );
  if (Option.isNone(completed)) {
    return yield* new ExitStatusError({ exitCode: 142 });
  }
});

export const pageReadCommand = Command.make(
  "_read",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
  },
  ({ page }) =>
    Effect.gen(function* () {
      yield* lowerProcessPriority(READ_NICENESS);
      const pageDir = yield* resolvePageDir(page);
      yield* cmdRead(pageDir);
    }).pipe(
      Effect.provide(LiveServingLayer),
      Effect.catchTag("PosixError", Effect.die),
    ),
).pipe(
  Command.unlisted,
  Command.withDescription("Private child process for a page's handover render check."),
);
