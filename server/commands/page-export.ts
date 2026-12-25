/**
 * `leaf page {export,init,media}` and `leaf connection {bind,unbind}` CLI commands.
 */
import { Effect, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { LiveAgentsLayer } from "../agents/live-layer";
import { LiveServingLayer } from "../serving-layer";
import { cmdExport } from "../pages/exporting";
import { cmdInit } from "../pages/vendoring";
import { resultCommand } from "../platform/command-result";
import { RefusedError } from "../platform/refusals";
import { bindConnection, unbindConnection } from "../serving/connections";
import { cmdMedia } from "../serving/media";
import { pagePath, resolvePageDir } from "../storage/files";
import { writablePageDir } from "../pages/renewal";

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
    out: Flag.String("out").pipe(
      Flag.withAlias("o"),
      Flag.withDescription("the file to write, replacing any there (required)"),
    ),
    version: Flag.Int("version").pipe(
      Flag.withSchema(PositiveInt),
      Flag.optional,
      Flag.withDescription("The stamped version to export (default: latest)."),
    ),
    draft: Flag.Boolean("draft").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Export the saved source, as the page now shows it, without stamping it; a save not yet live goes live.",
      ),
    ),
    runtime: Flag.Boolean("runtime").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Let the file's reader operate its widgets; adds megabytes.",
      ),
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
    }).pipe(Effect.provide(LiveServingLayer)),
).pipe(
  Command.withShortDescription("Export a page to one HTML file that opens offline."),
  Command.withDescription(
    "Export a stamped version or the saved source to one HTML file that opens offline.\n\n" +
      "Exports the latest stamped version, which lacks anything saved since, unless --version or --draft says otherwise. The file shows the page with the decisions recorded on its widgets, and none of the conversation: no threads, tasks or version notes. The host's browser draws it once and it holds no script, so its widgets don't respond, and every tab and card is shown, one after another. With --runtime they respond, and no browser is needed.",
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
      Argument.withDescription(
        "Page directory to create or change, or its PAGE/index.html.",
      ),
    ),
    packages: Flag.String("package").pipe(
      Flag.atLeast(0),
      Flag.withDescription(
        "A name from `leaf package list`, or a path written ./dir or ~/dir, which is copied into the page, so name it again after editing it; repeat for each package.",
      ),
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
      if (packages.includes("")) {
        return yield* new RefusedError({
          reason: "--package selections cannot be empty",
          exitCode: 2,
        });
      }
      const selected = noPackages ? [] : packages.length > 0 ? packages : undefined;
      return yield* cmdInit(yield* pagePath(dir), { selected, dryRun });
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withShortDescription("Create a page directory or change its packages."),
  Command.withDescription(
    "Create a page directory, or change the packages an existing page selects.\n\n" +
      "Write the page at PAGE/index.html. --package names every package the page is to have, its theme (such as `reading`) first, and replaces any earlier selection, which is `layer.packages` in `leaf page state`. With neither --package nor --no-packages, a new page has the browser's own look and an existing page keeps its packages. A changed selection restarts the page's server at the same URL.",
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
      const pageDir = yield* writablePageDir(page);
      const copied = yield* cmdMedia(pageDir, files);
      return { files: copied };
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withShortDescription("Add images, video, or audio to the page."),
  Command.withDescription(
    "Copy images, video, or audio into the page. `files` pairs each `source` file with the `path` to write in index.html or a message.",
  ),
);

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
    name: Argument.String("name").pipe(
      Argument.withDescription("The name the page's scripts read the connection by."),
    ),
    origin: Argument.String("origin").pipe(
      Argument.withDescription("The HTTPS origin, such as https://api.example.com."),
    ),
    credentialEnv: Flag.String("credential-env").pipe(
      Flag.withDescription(
        "The name of the environment variable holding the credential (required).",
      ),
    ),
    header: Flag.String("header").pipe(
      Flag.withDefault("Authorization"),
      Flag.withDescription(
        "The request header that carries the credential (default: Authorization).",
      ),
    ),
    prefix: Flag.String("prefix").pipe(
      Flag.withDefault("Bearer "),
      Flag.withDescription(
        "Text sent before the credential in that header, '' for none (default: 'Bearer ').",
      ),
    ),
    maxRequests: Flag.Int("max-requests").pipe(
      Flag.withSchema(PositiveInt),
      Flag.withDefault(200),
      Flag.withDescription(
        "Requests the page may make until NAME is bound again (default: 200).",
      ),
    ),
  },
  ConnectionBindResultSchema,
  ({ credentialEnv, header, maxRequests, name, origin, page, prefix }) =>
    Effect.gen(function* () {
      const pageDir = yield* writablePageDir(page);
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
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withShortDescription("Grant authenticated GET access to an HTTPS origin."),
  Command.withDescription(
    "Let the page send GET requests to ORIGIN under NAME, with a credential Leaf adds to each.\n\n" +
      "The credential is read from the environment now and kept on this host, outside the page and its exports. Binding NAME again replaces it and renews its allowance of requests.",
  ),
);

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
      const pageDir = yield* writablePageDir(page);
      return yield* unbindConnection(pageDir, name).pipe(
        Effect.catchTag("ConnectionError", (err) =>
          Effect.fail(new RefusedError({ reason: err.reason })),
        ),
      );
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withShortDescription("Withdraw one page connection."),
  Command.withDescription(
    "Withdraw NAME's grant for later requests; one already sent may finish.",
  ),
);

export const connectionCommand = Command.make("connection").pipe(
  Command.withShortDescription("Grant pages authenticated HTTPS reads."),
  Command.withDescription(
    "Let a page's scripts read an HTTPS API with a credential they never see.",
  ),
  Command.withSubcommands([connectionBindCommand, connectionUnbindCommand]),
);
