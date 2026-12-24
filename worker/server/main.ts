/**
 * Hosted website container entrypoint and build/eval helper CLI
 * (`bun worker/server/main.ts serve|live-shell|initial-state|eval-turn`).
 */
import { BunServices } from "@effect/platform-bun";
import {
  Cause,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  References,
  Schema,
} from "effect";
import { Command, Flag } from "effect/cli";
import { LiveServingLayer } from "../../server/live-layer";
import { runLeafCommand } from "../../server/platform/cli-presenter";
import { stdoutIsTty, writeFdLine } from "../../server/platform/fs-ops";
import { RefusedError, detectStderrApart } from "../../server/platform/refusals";
import { runMain } from "../../server/platform/run-main";
import { readEnv } from "../../server/platform/util";
import { DraftsHost } from "../../server/serving/drafts";
import {
  HOSTED_MODEL,
  WebsiteCodexHarness,
  makeWebsiteCodexHarness,
} from "./agent";
import { startWebsiteServer } from "./http";
import { initialState, writeLiveShell } from "./live-shell";
import { AgentLog, PORT, logAgent } from "./manifest";
import { watchStalls } from "./stalls";
import {
  Publications,
  draftsHostFromPublications,
  pageStoreHttpClientLayer,
  restorePublications,
} from "./storage";

const WebsiteRuntimeLayer = Layer.mergeAll(
  LiveServingLayer,
  AgentLog.stdoutLayer,
  pageStoreHttpClientLayer,
).pipe(Layer.provideMerge(BunServices.layer));

const serveCommand = Command.make(
  "serve",
  {
    port: Flag.Int("port").pipe(
      Flag.withDescription(
        "HTTP port; 0 lets the OS choose a private local listener.",
      ),
      Flag.withDefault(PORT),
    ),
    host: Flag.String("host").pipe(
      Flag.withDescription("Bind host address."),
      Flag.withDefault("0.0.0.0"),
    ),
    siteRoot: Flag.String("site-root").pipe(
      Flag.withDescription("Site build directory (defaults to $LEAF_SITE_ROOT or /app/site)."),
      Flag.optional,
    ),
  },
  ({ port, host, siteRoot }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const resolvedSiteRoot =
          Option.getOrUndefined(siteRoot) ??
          (yield* readEnv("LEAF_SITE_ROOT")) ??
          "/app/site";

        // Acquire `Publications` BEFORE `WebsiteCodexHarness` and the HTTP server
        // so LIFO scope teardown closes the listener, stops App Server (letting
        // active followers write `turn_failed`), and flushes the final page state last.
        const publications = yield* restorePublications(resolvedSiteRoot);
        const draftsLayer =
          publications !== null
            ? draftsHostFromPublications(publications)
            : DraftsHost.localLayer;

        const harness = yield* makeWebsiteCodexHarness({
          siteRoot: resolvedSiteRoot,
        });

        const websiteServices = Layer.mergeAll(
          draftsLayer,
          Layer.succeed(WebsiteCodexHarness, harness),
          ...(publications !== null
            ? [Layer.succeed(Publications, publications)]
            : []),
        );

        const server = yield* startWebsiteServer({
          siteRoot: resolvedSiteRoot,
          host,
          port,
        }).pipe(Effect.provide(websiteServices));

        yield* logAgent("container_http_ready", { port: server.port });
        yield* watchStalls(server.port);
        yield* harness.prewarm;
        return yield* Effect.never;
      }),
    ).pipe(Effect.provide(WebsiteRuntimeLayer)),
).pipe(Command.withDescription("Serve leaf.page as the website container does."));

const ReadingsMapSchema = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Unknown),
);

const liveShellCommand = Command.make(
  "live-shell",
  {
    pageDir: Flag.String("page-dir").pipe(Flag.withDescription("Source page directory.")),
    destination: Flag.String("destination").pipe(
      Flag.withDescription("Output directory for static live shell files."),
    ),
    readingsFile: Flag.String("readings-file").pipe(
      Flag.withDescription("JSON file mapping revision numbers to initial state objects."),
    ),
    pageRoot: Flag.String("page-root").pipe(
      Flag.withDescription("Public page root prefix (empty for site root)."),
      Flag.withDefault(""),
    ),
    serverId: Flag.String("server-id").pipe(
      Flag.withDescription("Published server id."),
      Flag.withDefault("published"),
    ),
    releaseId: Flag.String("release-id").pipe(
      Flag.withDescription("Site release id."),
      Flag.optional,
    ),
    assetRoot: Flag.String("asset-root").pipe(
      Flag.withDescription("Release-addressed static asset root."),
      Flag.optional,
    ),
    headFile: Flag.String("head-file").pipe(
      Flag.withDescription("Optional file holding extra <head> metadata HTML."),
      Flag.optional,
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const rawReadings = yield* fs.readFileString(args.readingsFile);
      const decoded = yield* Schema.decodeEffect(ReadingsMapSchema)(
        rawReadings,
      ).pipe(
        Effect.mapError(
          (err) => new RefusedError({ reason: `invalid readings file: ${err.message}` }),
        ),
      );
      const readings = new Map<number, unknown>();
      for (const [revKey, state] of Object.entries(decoded)) {
        const rev = Number.parseInt(revKey, 10);
        if (Number.isInteger(rev) && rev > 0) readings.set(rev, state);
      }
      const head = Option.isSome(args.headFile)
        ? yield* fs.readFileString(args.headFile.value)
        : "";
      yield* writeLiveShell({
        pageDir: args.pageDir,
        destination: args.destination,
        readings,
        pageRoot: args.pageRoot,
        serverId: args.serverId,
        releaseId: Option.getOrUndefined(args.releaseId),
        assetRoot: Option.getOrUndefined(args.assetRoot),
        head,
      });
    }).pipe(Effect.provide(WebsiteRuntimeLayer)),
).pipe(
  Command.withDescription("Materialize the immutable HTTP live shell of one page."),
);

const initialStateCommand = Command.make(
  "initial-state",
  {
    pageDir: Flag.String("page-dir").pipe(Flag.withDescription("Source page directory.")),
    release: Flag.String("release").pipe(Flag.withDescription("Site release id.")),
    revision: Flag.Int("revision").pipe(
      Flag.withDescription("Optional view revision number."),
      Flag.optional,
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const state = yield* initialState(
        args.pageDir,
        args.release,
        Option.getOrUndefined(args.revision),
      );
      yield* writeFdLine(1, JSON.stringify(state)).pipe(
        Effect.catchTag("BrokenPipeError", () => Effect.void),
      );
    }).pipe(Effect.provide(WebsiteRuntimeLayer)),
).pipe(
  Command.withDescription(
    "Print the canonical initial ServedState JSON for one published page.",
  ),
);

const evalTurnCommand = Command.make(
  "eval-turn",
  {
    pageDir: Flag.String("page-dir").pipe(Flag.withDescription("Target page directory.")),
    event: Flag.String("event").pipe(Flag.withDescription("Admitted event id to answer.")),
    logPath: Flag.String("log-path").pipe(
      Flag.withDescription("Optional App Server log output file."),
      Flag.optional,
    ),
    timeoutSeconds: Flag.Int("timeout").pipe(
      Flag.withDescription("Maximum seconds to wait for turn completion."),
      Flag.withDefault(300),
    ),
  },
  (args) =>
    Effect.scoped(
      Effect.gen(function* () {
        const harness = yield* makeWebsiteCodexHarness({
          siteRoot: args.pageDir,
          logPath: Option.getOrUndefined(args.logPath),
        });
        const threadId = yield* harness.attach(args.pageDir, args.event);
        const finished = yield* harness.awaitFollowers.pipe(
          Effect.as(true),
          Effect.timeoutOrElse({
            duration: Duration.seconds(args.timeoutSeconds),
            orElse: () => Effect.succeed(false),
          }),
        );
        yield* writeFdLine(
          1,
          JSON.stringify({
            model: HOSTED_MODEL,
            thread: threadId,
            completed: finished,
          }),
        ).pipe(Effect.catchTag("BrokenPipeError", () => Effect.void));
      }),
    ).pipe(Effect.provide(WebsiteRuntimeLayer)),
).pipe(
  Command.withDescription("Run one hosted agent turn and wait for follower completion."),
);

const rootCommand = Command.make("leaf-website").pipe(
  Command.withDescription("Hosted website container server and build tools."),
  Command.withSubcommands([
    serveCommand,
    liveShellCommand,
    initialStateCommand,
    evalTurnCommand,
  ]),
);

const rawArgs = process.argv.slice(2);
const effectiveArgs =
  rawArgs.length === 0 || rawArgs[0]!.startsWith("-") ? ["serve", ...rawArgs] : rawArgs;

const program = Effect.gen(function* () {
  const stderrApart = yield* detectStderrApart;
  const prettyJson = yield* stdoutIsTty;

  const result = yield* runLeafCommand(rootCommand, effectiveArgs, {
    version: `leaf-website/${HOSTED_MODEL}`,
    stderrApart,
    prettyJson,
    writeStdout: (line) =>
      writeFdLine(1, line).pipe(
        Effect.catchTag("BrokenPipeError", () => Effect.void),
        Effect.orDie,
      ),
    writeStderr: (line) =>
      writeFdLine(2, line).pipe(
        Effect.catchTag("BrokenPipeError", () => Effect.void),
        Effect.orDie,
      ),
  });

  if (result.exitCode !== 0) {
    process.exitCode = result.exitCode;
  }
}).pipe(
  Effect.tapCause((cause) =>
    Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(cause),
  ),
  Effect.provideService(References.LogToStderr, true),
  Effect.provide(BunServices.layer),
);

runMain(program, { disableErrorReporting: true });
