/**
 * `leaf file {bind,unbind}` CLI commands.
 */
import { Effect, Schema } from "effect";
import { Argument, Command } from "effect/cli";
import { LiveLayer } from "../live-layer";
import { writablePageDir } from "../pages/renewal";
import { resultCommand } from "../platform/command-result";
import { RefusedError } from "../platform/refusals";
import { bindFile, unbindFile } from "../source/file-bindings";

const FileBindResultSchema = Schema.Struct({
  binding: Schema.String.annotateKey({ description: "Binding source id on the page." }),
  path: Schema.String.annotateKey({ description: "Canonical path to the bound file." }),
  label: Schema.String.annotateKey({
    description: "Browser-visible label among this page's bound files.",
  }),
  link: Schema.String.annotateKey({
    description: "Address an `<a href>` on the page gives to let the user download it.",
  }),
  bytes: Schema.Int.annotateKey({
    description: "File size in bytes at the time of binding.",
  }),
});

const FileUnbindResultSchema = Schema.Struct({
  binding: Schema.String.annotateKey({ description: "Unbound source id." }),
  bound: Schema.Literal(false).annotateKey({
    description: "Always false once the grant is withdrawn.",
  }),
});

const fileBindCommand = resultCommand(
  "bind",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    binding: Argument.String("id").pipe(
      Argument.withDescription(
        "Binding id (lowercase letter, then lowercase letters, digits, or hyphens).",
      ),
    ),
    path: Argument.String("path").pipe(
      Argument.withDescription("Existing file to bind."),
    ),
  },
  FileBindResultSchema,
  ({ binding, page, path }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
      return yield* bindFile(pageDir, binding, path).pipe(
        Effect.catchTag("FileBindingError", (err) =>
          Effect.fail(new RefusedError({ reason: err.message })),
        ),
      );
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  Command.withShortDescription(
    "Show a file live, or link it; `data set` stores a copy.",
  ),
  Command.withDescription(
    'Show the text file at PATH, with every later change to it, in the elements on the page that name the source ID, as in `source="ID"`. A link to `/files/ID` downloads the file as it stands on disk, under its own name. That is all the page can do with a file that is not text, such as a Word document.\n\n' +
      "An element that takes JSON, or whose text must stay as it is now, needs a copy from `leaf data set` instead. An editor widget on the page can write the file.",
  ),
);

const fileUnbindCommand = resultCommand(
  "unbind",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    binding: Argument.String("id").pipe(
      Argument.withDescription("Binding id to withdraw from the page."),
    ),
  },
  FileUnbindResultSchema,
  ({ binding, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
      return yield* unbindFile(pageDir, binding).pipe(
        Effect.catchTag("FileBindingError", (err) =>
          Effect.fail(new RefusedError({ reason: err.message })),
        ),
      );
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  Command.withShortDescription("Take a bound file off a page."),
  Command.withDescription(
    "Stop the page reading or writing ID's file, in open tabs too. The file and edits saved to it stay.",
  ),
);

export const fileCommand = Command.make("file").pipe(
  Command.withShortDescription("Show, edit and link local files on a page, live."),
  Command.withDescription("Let a page read, edit and link local files."),
  Command.withSubcommands([fileBindCommand, fileUnbindCommand]),
);
