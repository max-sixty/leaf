/**
 * `leaf page {publish,render-drawing,_read}` CLI subcommands.
 */
import { Effect, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { Harnesses } from "../agents/harnesses/index";
import { unplacedMoves } from "../agents/warnings";
import { LiveLayer } from "../live-layer";
import { LiveServingLayer } from "../serving-layer";
import { cmdRead } from "../pages/page-check";
import { cmdPicture } from "../pages/picture";
import { multiValueFlags } from "../platform/cli-presenter";
import { noteFindings, resultCommand } from "../platform/command-result";
import { lowerProcessPriority } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { EventRecord, readEvents } from "../records/events";
import { pageReading } from "../records/projection";
import { cmdStamp } from "../records/stamping";
import { loadRevision } from "../source/revisions";
import { resolvePageDir, statIfExists } from "../storage/files";
import { writablePageDir } from "../pages/renewal";
import { readBodyInput } from "./body-input";

const READ_NICENESS = 10;

const PictureResultSchema = Schema.Struct({
  file: Schema.String.annotateKey({
    description: "Path to the rendered PNG picture of the drawing comment.",
  }),
});

export const pagePublishCommand = resultCommand(
  "publish",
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
        "First replace the page's index.html and its whole page/ with DIR's; refused if the page's source has changed since `leaf page state` printed DIGEST as its `source.digest`.",
      ),
    ),
  },
  EventRecord,
  ({ file, page, replace, text }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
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
      const version = yield* cmdStamp(pageDir, body, { replace: replacement, voice });
      const events = yield* readEvents(pageDir);
      const before = events.findLast(
        ({ kind, seq }) => kind === "version" && seq < version.seq,
      );
      const revision = version.revision!;
      const { reading } = yield* loadRevision(pageDir, revision, events);
      const live = pageReading(reading, events, revision);
      const after = before?.revision ?? 0;
      yield* noteFindings(...(yield* unplacedMoves(pageDir, events, after, live)));
      return version;
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  multiValueFlags({ "--replace": 2 }),
  Command.withShortDescription("Publish the saved source as the next version."),
  Command.withDescription(
    "Record the saved source as the page's next version, with a version note.\n\n" +
      "The note is required, and the user reads it beside the version. A save goes live without publishing. Refuses a source with an error `leaf page check` finds without a browser, or one already published, and leaves the page as it was.",
  ),
);

export const pageRenderDrawingCommand = resultCommand(
  "render-drawing",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    message: Argument.String("message").pipe(
      Argument.withDescription("Id of the drawing comment to render."),
    ),
  },
  PictureResultSchema,
  ({ message, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdPicture(pageDir, message);
    }).pipe(Effect.provide(LiveServingLayer)),
).pipe(
  Command.withShortDescription("Render a drawing comment as the user saw it."),
  Command.withDescription(
    "Draw the drawing in comment MESSAGE over the page as the user saw it, and print the PNG's path as `file`.\n\n" +
      "The page is drawn in the host's browser as it stood at the comment, cropped to the drawing. Its bound data is as it stands now, and fonts may differ from the user's.",
  ),
);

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
    }).pipe(Effect.provide(LiveServingLayer)),
).pipe(
  Command.unlisted,
  Command.withDescription("Private child process for a page's handoff render check."),
);
