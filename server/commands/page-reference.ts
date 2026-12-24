/**
 * `leaf page reference PAGE` CLI command
 * (`src/leaf/commands/cli.py:reference`, `src/leaf/source/vocabulary.py:cmd_reference`).
 *
 * Prints the candidate vocabulary PAGE/index.html is checked against (elements,
 * CSS selector idioms, `$` layer facts including `$data.contracts`, and
 * `$instructions` grouped by audience then package in layer precedence order)
 * as one JSON object on stdout.
 */
import { Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { resultCommand } from "../platform/command-result";
import { cmdReference, PageReferenceResult } from "../source/layer";
import { resolvePageDir } from "../storage/files";

export const pageReferenceCommand = resultCommand(
  "reference",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
  },
  PageReferenceResult,
  ({ page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdReference(pageDir);
    }),
).pipe(
  Command.withDescription("Print the elements a page may use, and how to use them."),
);
