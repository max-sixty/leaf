/** The server that each visitor's container runs for leaf.page (`worker/Dockerfile`). */
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer, Option } from "effect";
import { Command, Flag } from "effect/cli";
import { LiveServingLayer } from "../../server/serving-layer";
import { runLeafCliMain } from "../../server/platform/cli-presenter";
import { SignalExit } from "../../server/platform/run-main";
import { readEnv } from "../../server/platform/util";
import { WebsiteCodexHarness, makeWebsiteCodexHarness } from "./agent";
import { PORT } from "./constants";
import { startWebsiteServer } from "./http";
import { logAgent, readSiteManifest } from "./manifest";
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

const serve = Command.make(
  "leaf-website",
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

runLeafCliMain(serve, process.argv.slice(2));
