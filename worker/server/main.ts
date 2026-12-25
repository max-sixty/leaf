/**
 * Hosted website container entrypoint and static build CLI
 * (`bun worker/server/main.ts serve|live-shell|initial-state`).
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Option, Schema } from "effect";
import { Command, Flag } from "effect/cli";
import { LiveServingLayer } from "../../server/serving-layer";
import { runLeafCliMain } from "../../server/platform/cli-presenter";
import { writeFdLine } from "../../server/platform/fs-ops";
import { RefusedError } from "../../server/platform/refusals";
import { SignalExit } from "../../server/platform/run-main";
import { readEnv } from "../../server/platform/util";
import { HOSTED_MODEL, WebsiteCodexHarness, makeWebsiteCodexHarness } from "./agent";
import { startWebsiteServer } from "./http";
import { initialState, writeLiveShell } from "./live-shell";
import { PORT, logAgent, readSiteManifest, siteMetadata } from "./manifest";
import { watchStalls } from "./stalls";
import {
  Publications,
  draftsHostFromPublications,
  pageStoreHttpClientLayer,
  restorePublications,
} from "./storage";

const WebsiteRuntimeLayer = Layer.mergeAll(
  LiveServingLayer,
  pageStoreHttpClientLayer,
).pipe(Layer.provideMerge(BunServices.layer));

const serveCommand = Command.make(
  "serve",
  {
    port: Flag.Int("port").pipe(
      Flag.withDescription("HTTP port; 0 lets the OS choose a private local listener."),
      Flag.withDefault(PORT),
    ),
    host: Flag.String("host").pipe(
      Flag.withDescription("Bind host address."),
      Flag.withDefault("0.0.0.0"),
    ),
    siteRoot: Flag.String("site-root").pipe(
      Flag.withDescription(
        "Site build directory (defaults to $LEAF_SITE_ROOT or /app/site).",
      ),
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
        const manifest = yield* readSiteManifest(resolvedSiteRoot);

        // Acquire `Publications` BEFORE `WebsiteCodexHarness` and HTTP server so
        // LIFO teardown stops HTTP -> stops App Server (writing `turn_failed`) ->
        // flushes final page state to the Durable Object.
        const publications = yield* restorePublications(resolvedSiteRoot, { manifest });
        const harness = yield* makeWebsiteCodexHarness({ siteRoot: resolvedSiteRoot });

        const websiteServices =
          publications !== null
            ? Layer.mergeAll(
                draftsHostFromPublications(publications),
                Layer.succeed(Publications, publications),
                Layer.succeed(WebsiteCodexHarness, harness),
              )
            : Layer.succeed(WebsiteCodexHarness, harness);

        const server = yield* startWebsiteServer({
          siteRoot: resolvedSiteRoot,
          manifest,
          host,
          port,
        }).pipe(Effect.provide(websiteServices));

        yield* (yield* SignalExit).setExitCode(["SIGTERM", "SIGINT"], 0);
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

const SiteMetadataJsonSchema = Schema.fromJsonString(
  Schema.Struct({
    title: Schema.String,
    description: Schema.String,
    image: Schema.String,
  }),
);

const liveShellCommand = Command.make(
  "live-shell",
  {
    pageDir: Flag.String("page-dir").pipe(
      Flag.withDescription("Source page directory."),
    ),
    destination: Flag.String("destination").pipe(
      Flag.withDescription("Output directory for static live shell files."),
    ),
    readingsFile: Flag.String("readings-file").pipe(
      Flag.withDescription(
        "JSON file mapping revision numbers to initial state objects.",
      ),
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
    metadataJson: Flag.String("metadata-json").pipe(
      Flag.withDescription(
        "Optional JSON {title,description,image} for social link cards.",
      ),
      Flag.optional,
    ),
  },
  (args) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const decoded = yield* Schema.decodeEffect(ReadingsMapSchema)(
        yield* fs.readFileString(args.readingsFile),
      ).pipe(
        Effect.mapError(
          (err) =>
            new RefusedError({ reason: `invalid readings file: ${err.message}` }),
        ),
      );
      const readings = new Map<number, unknown>();
      for (const [revKey, state] of Object.entries(decoded)) {
        const rev = Number.parseInt(revKey, 10);
        if (Number.isInteger(rev) && rev > 0) readings.set(rev, state);
      }
      let head = Option.isSome(args.headFile)
        ? yield* fs.readFileString(args.headFile.value)
        : "";
      if (Option.isSome(args.metadataJson)) {
        const meta = yield* Schema.decodeEffect(SiteMetadataJsonSchema)(
          args.metadataJson.value,
        ).pipe(
          Effect.mapError(
            (err) =>
              new RefusedError({ reason: `invalid metadata json: ${err.message}` }),
          ),
        );
        head = siteMetadata(args.pageRoot, meta) + head;
      }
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
    pageDir: Flag.String("page-dir").pipe(
      Flag.withDescription("Source page directory."),
    ),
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

const rootCommand = Command.make("leaf-website").pipe(
  Command.withDescription("Hosted website container server and build tools."),
  Command.withSubcommands([serveCommand, liveShellCommand, initialStateCommand]),
);

const rawArgs = process.argv.slice(2);
const effectiveArgs =
  rawArgs.length === 0 || rawArgs[0]!.startsWith("-") ? ["serve", ...rawArgs] : rawArgs;

runLeafCliMain(rootCommand, effectiveArgs, {
  version: `leaf-website/${HOSTED_MODEL}`,
});
