/**
 * `leaf page inspect PAGE [--revision N]` CLI command
 * (`src/leaf/commands/cli.py:inspect_page`,
 * `src/leaf/serving/page_inspection.py:cmd_inspect`).
 *
 * Prints one JSON inventory object to stdout counting prose words (`shown`,
 * `collapsed`, `scanned`) and listing CSS stylesheets, inline styles, scripts,
 * and page widgets for the saved source or a named captured revision.
 * Opens no browser, activates no revision, and leaves the page untouched.
 */
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { FileLock } from "../platform/file-lock";
import { printJson } from "../records/events";
import { inspectPage } from "../source/inspect";
import { resolvePageDir } from "../storage/files";

const PositiveInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)));

export const pageInspectCommand = Command.make(
  "inspect",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    revision: Flag.optional(
      Flag.Int("revision").pipe(
        Flag.withMetavar("N"),
        Flag.withSchema(PositiveInt),
        Flag.withDescription("inspect revision N instead of the saved source"),
      ),
    ),
  },
  ({ page, revision }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const report = yield* inspectPage(pageDir, Option.getOrUndefined(revision)).pipe(
        Effect.provide(FileLock.layer),
        Effect.catchTag("PosixError", Effect.die),
      );
      yield* printJson(report);
    }),
).pipe(Command.withDescription("Count a page's words and list its CSS and scripts."));
