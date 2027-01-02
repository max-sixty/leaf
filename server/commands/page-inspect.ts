/**
 * `leaf page inspect PAGE [--revision N]` CLI command.
 *
 * Prints one JSON inventory object to stdout counting prose words (`shown`,
 * `collapsed`, `scanned`) and listing CSS stylesheets, inline styles, scripts,
 * and page widgets for the saved source or a named captured revision.
 * Opens no browser, activates no revision, and leaves the page untouched.
 */
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { refuseAsInit } from "../pages/vendoring";
import { resultCommand } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { PositiveInt } from "../platform/util";
import { CssCountsSchema, CssFindingSchema } from "../source/css";
import { inspectPage } from "../source/inspect";
import { RevisionCache } from "../source/revisions";
import { resolvePageDir } from "../storage/files";

const ScriptCounts = Schema.Struct({
  bytes: Schema.Int,
  inline_scripts: Schema.Int,
  files: Schema.Int,
}).annotate({ identifier: "ScriptCounts" });

const PageInspectResult = Schema.Struct({
  basis: Schema.Struct({
    revision: Schema.NullOr(Schema.Int).annotateKey({
      description: "revision number inspected, or null for the saved source",
    }),
    source_digest: Schema.String,
    artifact_digest: Schema.String,
  }),
  css: Schema.Struct({
    page: CssCountsSchema,
    layer: CssCountsSchema,
    sources: Schema.Array(
      Schema.Struct({
        path: Schema.String,
        line: Schema.Int,
        kind: Schema.Literals(["style", "inline", "stylesheet"]),
        owner: Schema.Literals(["page", "layer"]),
        documents: Schema.Array(Schema.String),
        bytes: Schema.Int,
        rules: Schema.Int,
        declarations: Schema.Int,
        inline_styles: Schema.Int,
        important: Schema.Int,
        syntax_errors: Schema.Array(CssFindingSchema),
      }),
    ),
    coverage: Schema.Array(Schema.String),
  }),
  page_widgets: Schema.Array(
    Schema.Struct({
      tag: Schema.String,
      path: Schema.String,
    }),
  ).annotateKey({ description: "custom elements declared under page/widgets/" }),
  javascript: Schema.Struct({
    page: ScriptCounts,
    layer: ScriptCounts,
    sources: Schema.Array(
      Schema.Struct({
        path: Schema.String,
        line: Schema.Int,
        kind: Schema.Literals(["script", "file"]),
        owner: Schema.Literals(["page", "layer"]),
        documents: Schema.optionalKey(Schema.Array(Schema.String)),
        bytes: Schema.Int,
      }),
    ),
    coverage: Schema.Array(Schema.String),
  }),
  words: Schema.Struct({
    shown: Schema.Int.annotateKey({
      description: "words visible on arrival in prose blocks",
    }),
    collapsed: Schema.Int.annotateKey({
      description: "prose words inside collapsed disclosures",
    }),
    scanned: Schema.Int.annotateKey({
      description: "words visible on arrival in shorter blocks (headings, labels)",
    }),
    coverage: Schema.Array(Schema.String),
  }),
});

export const pageInspectCommand = resultCommand(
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
  PageInspectResult,
  ({ page, revision }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* inspectPage(pageDir, Option.getOrUndefined(revision)).pipe(
        refuseAsInit(pageDir),
        Effect.provide([FileLock.layer, RevisionCache.layer]),
      );
    }),
).pipe(Command.withDescription("Count a page's words and list its CSS and scripts."));
