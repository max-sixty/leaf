/**
 * `leaf page reference PAGE [NAME...]` CLI command.
 *
 * Prints the candidate vocabulary PAGE/index.html is checked against (elements,
 * CSS selector idioms, `$` layer facts including `$data.contracts`,
 * `$instructions` grouped by audience then package in layer precedence order,
 * and unselected optional packages under `$available-packages`) as one JSON
 * object on stdout, or only the named exact top-level keys when `NAME`
 * arguments are given.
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
    names: Argument.String("name").pipe(
      Argument.variadic(),
      Argument.withDescription(
        "Exact top-level keys to return (such as element tags, CSS selectors, or `$instructions`); omit for the whole reference.",
      ),
    ),
  },
  PageReferenceResult,
  ({ names, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdReference(pageDir, names);
    }),
).pipe(
  Command.withDescription("Print the elements a page may use, and how to use them."),
);
