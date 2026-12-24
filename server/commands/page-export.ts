/**
 * `leaf page {export,init,media}` and `leaf connection {bind,unbind}` CLI commands.
 */
import { BunHttpClient } from "@effect/platform-bun";
import { Effect, Layer, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { HarnessReaders } from "../agents/harnesses";
import { StaticExportBrowser, cmdExport } from "../pages/exporting";
import { cmdInit } from "../pages/vendoring";
import { resultCommand } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { bindConnection, unbindConnection } from "../serving/connections";
import { cmdMedia } from "../serving/media";
import { ServingRuntime } from "../serving/runtime";
import { PresenceProvider } from "../serving/services";
import { RevisionCache } from "../source/revisions";
import { resolvePageDir } from "../storage/files";
import { StateHome } from "../storage/state-home";

const BaseDeps = HarnessReaders.layer.pipe(
  Layer.provideMerge(StateHome.layer),
  Layer.provideMerge(FileLock.layer),
  Layer.provideMerge(RevisionCache.layer),
  Layer.provideMerge(ProcessInfo.layer),
  Layer.provideMerge(BunHttpClient.layer),
);

const ExportDeps = Layer.mergeAll(
  ServingRuntime.layer,
  PresenceProvider.layer.pipe(Layer.provide(BaseDeps)),
  StaticExportBrowser.unavailableLayer,
  BaseDeps,
);

const PositiveInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)));

const PageExportResultSchema = Schema.Struct({
  file: Schema.String,
  version: Schema.NullOr(Schema.Int),
  revision: Schema.Int,
  bytes: Schema.Int,
});

export const pageExportCommand = resultCommand(
  "export",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    out: Argument.String("out").pipe(
      Argument.withDescription("Output HTML file path."),
    ),
    version: Flag.Int("version").pipe(
      Flag.withSchema(PositiveInt),
      Flag.optional,
      Flag.withDescription("Stamped version number to export."),
    ),
    draft: Flag.Boolean("draft").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Export the saved source without stamping it."),
    ),
    runtime: Flag.Boolean("runtime").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Bundle Leaf's interactive runtime (no browser needed)."),
    ),
  },
  PageExportResultSchema,
  ({ draft, out, page, runtime, version }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdExport(pageDir, out, {
        version: Option.getOrUndefined(version),
        draft,
        runtime,
      });
    }).pipe(Effect.provide(ExportDeps)),
).pipe(
  Command.withDescription(
    "Export a stamped version or the saved source to one HTML file that opens offline.",
  ),
);

const PageInitResultSchema = Schema.Struct({
  user_instructions: Schema.optionalKey(Schema.String),
  page: Schema.String,
  packages: Schema.optionalKey(Schema.Array(Schema.String)),
  changed: Schema.optionalKey(Schema.Boolean),
  dropped: Schema.optionalKey(Schema.Array(Schema.String)),
  errors: Schema.optionalKey(Schema.Array(Schema.String)),
  findings: Schema.optionalKey(
    Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  ),
});

export const pageInitCommand = resultCommand(
  "init",
  {
    dir: Argument.String("dir").pipe(
      Argument.withDescription("Page directory to create or re-initialize."),
    ),
    packages: Flag.String("package").pipe(
      Flag.atLeast(0),
      Flag.withDescription("Package name or path to include in the layer."),
    ),
    noPackages: Flag.Boolean("no-packages").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Select no packages, giving the browser's own look."),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Print whether this would change an existing page, and change nothing.",
      ),
    ),
  },
  PageInitResultSchema,
  ({ dir, dryRun, noPackages, packages }) =>
    Effect.gen(function* () {
      if (noPackages && packages.length > 0) {
        return yield* new RefusedError({
          reason: "--no-packages cannot be used with --package",
        });
      }
      const selected = noPackages ? [] : packages.length > 0 ? packages : undefined;
      return yield* cmdInit(dir, { selected, dryRun });
    }).pipe(Effect.provide(BaseDeps)),
).pipe(
  Command.withDescription(
    "Create a page directory, or change the packages an existing page selects.",
  ),
);

const PageMediaResultSchema = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      source: Schema.String,
    }),
  ),
});

export const pageMediaCommand = resultCommand(
  "media",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    files: Argument.String("files").pipe(
      Argument.variadic({ min: 1 }),
      Argument.withDescription("Media files to copy into the page."),
    ),
  },
  PageMediaResultSchema,
  ({ files, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const copied = yield* cmdMedia(pageDir, files);
      return { files: copied };
    }).pipe(Effect.provide(BaseDeps)),
).pipe(Command.withDescription("Add images, video, or audio to the page."));

const ConnectionBindResultSchema = Schema.Struct({
  name: Schema.String,
  origin: Schema.String,
  header: Schema.String,
  prefix: Schema.String,
  remaining: Schema.Int,
});

const ConnectionUnbindResultSchema = Schema.Struct({
  name: Schema.String,
  bound: Schema.Literal(false),
});

const connectionBindCommand = resultCommand(
  "bind",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    name: Argument.String("name").pipe(Argument.withDescription("Connection name.")),
    origin: Argument.String("origin").pipe(
      Argument.withDescription("HTTPS origin to grant GET access to."),
    ),
    credentialEnv: Flag.String("credential-env").pipe(
      Flag.withDescription("Environment variable holding the credential."),
    ),
    header: Flag.String("header").pipe(
      Flag.withDefault("Authorization"),
      Flag.withDescription("Request header carrying the credential."),
    ),
    prefix: Flag.String("prefix").pipe(
      Flag.withDefault("Bearer "),
      Flag.withDescription("Prefix prepended to the credential value."),
    ),
    maxRequests: Flag.Int("max-requests").pipe(
      Flag.withSchema(PositiveInt),
      Flag.withDefault(200),
      Flag.withDescription("Maximum number of requests granted."),
    ),
  },
  ConnectionBindResultSchema,
  ({ credentialEnv, header, maxRequests, name, origin, page, prefix }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* bindConnection(pageDir, name, origin, {
        credentialEnv,
        header,
        prefix,
        maxRequests,
      }).pipe(
        Effect.catchTag("ConnectionError", (err) =>
          Effect.fail(new RefusedError({ reason: err.reason })),
        ),
      );
    }).pipe(Effect.provide(BaseDeps)),
).pipe(Command.withDescription("Grant authenticated GET access to an HTTPS origin."));

const connectionUnbindCommand = resultCommand(
  "unbind",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    name: Argument.String("name").pipe(
      Argument.withDescription("Connection name to withdraw."),
    ),
  },
  ConnectionUnbindResultSchema,
  ({ name, page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* unbindConnection(pageDir, name).pipe(
        Effect.catchTag("ConnectionError", (err) =>
          Effect.fail(new RefusedError({ reason: err.reason })),
        ),
      );
    }).pipe(Effect.provide(BaseDeps)),
).pipe(Command.withDescription("Withdraw one page connection."));

export const connectionCommand = Command.make("connection").pipe(
  Command.withDescription("Grant or withdraw host HTTPS connections for a page."),
  Command.withSubcommands([connectionBindCommand, connectionUnbindCommand]),
);
