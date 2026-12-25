/**
 * `leaf data {set,clear}` CLI commands.
 */
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { LiveLayer } from "../live-layer";
import { writablePageDir } from "../pages/renewal";
import { resultCommand } from "../platform/command-result";
import { RefusedError } from "../platform/refusals";
import { NO_BODY } from "../platform/util";
import { cmdDataClear, cmdDataSet } from "../records/page-data";
import { parseJsonBody, readBodyInput } from "./body-input";

const DataSetResultSchema = Schema.Struct({
  source: Schema.String.annotateKey({ description: "Data source name." }),
  contract: Schema.String.annotateKey({ description: "Validated data contract name." }),
  revision: Schema.String.annotateKey({
    description: "Short content digest of the stored value.",
  }),
  run: Schema.String.annotateKey({
    description: "Unique identifier minted for this publication write.",
  }),
  updated: Schema.String.annotateKey({
    description: "Local ISO-8601 timestamp when the source was written.",
  }),
});

const DataClearResultSchema = Schema.Struct({
  source: Schema.String.annotateKey({ description: "Data source name." }),
  cleared: Schema.Boolean.annotateKey({
    description: "Whether a stored publication existed and was removed.",
  }),
});

const dataSetCommand = resultCommand(
  "set",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    source: Argument.String("source").pipe(
      Argument.withDescription("Data source name bound by elements on the page."),
    ),
    text: Flag.optional(
      Flag.String("text").pipe(
        Flag.withDescription("The value (JSON, or text with --raw)."),
      ),
    ),
    file: Flag.optional(
      Flag.String("file").pipe(
        Flag.withMetavar("PATH"),
        Flag.withDescription(
          "Read the value from PATH, - for stdin; with neither option, from piped stdin.",
        ),
      ),
    ),
    contract: Flag.optional(
      Flag.String("contract").pipe(
        Flag.withMetavar("CONTRACT"),
        Flag.withDescription(
          "Contract of a SOURCE that no element on the page names yet.",
        ),
      ),
    ),
    raw: Flag.Boolean("raw").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Store the text as it is instead of parsing it as JSON."),
    ),
  },
  DataSetResultSchema,
  ({ contract, file, page, raw, source, text }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
      let value: unknown;
      if (raw) {
        const body = yield* readBodyInput(text, file);
        if (body === undefined) {
          return yield* new RefusedError({ reason: `no text given (${NO_BODY})` });
        }
        value = body;
      } else {
        value = yield* parseJsonBody(text, file);
      }
      return yield* cmdDataSet(pageDir, source, value, {
        contract: Option.getOrUndefined(contract),
      });
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  Command.withShortDescription("Store a JSON or text value, kept until set again."),
  Command.withDescription(
    'Replace the value of SOURCE, the name elements on the page read their data by, as in `source="SOURCE"`.\n\n' +
      "A value that doesn't fit the source's contract is refused, saying where. The contract's shape is under `$data.contracts` in `leaf page reference`. The page keeps this copy whatever becomes of the file it came from.",
  ),
);

const dataClearCommand = resultCommand(
  "clear",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    source: Argument.String("source").pipe(
      Argument.withDescription("Data source name to clear."),
    ),
  },
  DataClearResultSchema,
  ({ page, source }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
      return yield* cmdDataClear(pageDir, source);
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  Command.withShortDescription("Remove a source's value."),
  Command.withDescription(
    "Remove SOURCE's value. `cleared` is false where it had none.",
  ),
);

export const dataCommand = Command.make("data").pipe(
  Command.withShortDescription(
    "Give a page's elements the data they show, JSON or text.",
  ),
  Command.withDescription("Set or remove the values a page's data sources hold."),
  Command.withSubcommands([dataSetCommand, dataClearCommand]),
);
