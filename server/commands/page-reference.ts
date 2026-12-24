/**
 * `leaf page reference PAGE` CLI command
 * (`src/leaf/commands/cli.py:reference`, `src/leaf/source/vocabulary.py:cmd_reference`).
 *
 * Prints the candidate vocabulary PAGE/index.html is checked against (elements,
 * CSS selector idioms, `$` layer facts including `$data.contracts`, and
 * `$instructions` grouped by audience then package in layer precedence order)
 * as one JSON object on stdout.
 */
import { Context, Effect, type PlatformError } from "effect";
import { Argument, Command } from "effect/cli";
import { writeFdLine } from "../platform/fs-ops";
import { jsonlLine } from "../records/events";
import { cmdReference } from "../source/layer";
import { resolvePageDir } from "../storage/files";

/**
 * Output line writer for `pageReferenceCommand`, defaulting to `EPIPE`-safe fd 1
 * writes in production and overridable in `runLeafCommand` tests.
 */
export const ReferenceStdout = Context.Reference<
  (line: string) => Effect.Effect<void, PlatformError.PlatformError>
>("leaf/server/commands/ReferenceStdout", {
  defaultValue: () => (line) =>
    writeFdLine(1, line).pipe(Effect.catchTag("BrokenPipeError", () => Effect.void)),
});

export const pageReferenceCommand = Command.make(
  "reference",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
  },
  ({ page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const reference = yield* cmdReference(pageDir);
      const emit = yield* ReferenceStdout;
      yield* emit(jsonlLine(reference));
    }),
).pipe(
  Command.withDescription(
    "Print the elements a page may use, and how to use them.",
  ),
);
