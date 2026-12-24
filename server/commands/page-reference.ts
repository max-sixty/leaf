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
import { printJson } from "../records/events";
import { cmdReference } from "../source/layer";
import { resolvePageDir } from "../storage/files";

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
      yield* printJson(reference);
    }),
).pipe(
  Command.withDescription("Print the elements a page may use, and how to use them."),
);
