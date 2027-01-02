/**
 * `leaf server {start,run,stop,_serve,_session}` CLI commands.
 *
 * `server start` and `server stop` run on fast `LiveLayer` (no browser asset
 * hashing), while `server run` and the detached `server _session` and `server _serve`
 * run on `LiveServingLayer` (`ServingRuntime` + live `PageServer`) over the files of its
 * copy of Leaf that `LoadedCopyLayer` holds.
 */
import { Effect, Layer, Option, Schema, Scope } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { Claims } from "../agents/claims";
import { Harnesses } from "../agents/harnesses/index";
import { LiveLayer } from "../live-layer";
import { LiveServingLayer } from "../serving-layer";
import {
  type ManagedServerHandle,
  ManagedServerOptionsSchema,
  cmdStop,
  handoffPage,
  startManagedPageServer,
  startPage,
  startTemporaryPageServer,
} from "../pages/hosting";
import { runSessionProcess } from "../pages/session-process";
import { printsItself, starterFlag } from "../platform/cli-presenter";
import { jsonlLine, resultCommand } from "../platform/command-result";
import { withAnswering } from "../platform/detached";
import { writeFdLineQuiet } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { SignalExit } from "../platform/run-main";
import { activateSource } from "../records/activation";
import { readReader } from "../records/reader";
import { resolvePageDir } from "../storage/files";
import { renewForCommand } from "../pages/renewal";
import { LoadedCopyLayer } from "../storage/loaded-copy";
import type { ServiceLifetime } from "../serving/service-record";

const ServerLayer = LiveServingLayer.pipe(Layer.provideMerge(LoadedCopyLayer));

const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }));

export const ServerStartResultSchema = Schema.Struct({
  url: Schema.String,
  next: Schema.optionalKey(Schema.String),
  sidecar_url: Schema.optionalKey(Schema.String),
  page: Schema.String,
  lifetime: Schema.String,
  stop: Schema.optionalKey(Schema.String),
  runtime: Schema.Unknown,
  user_instructions: Schema.optionalKey(Schema.String),
  questions: Schema.optionalKey(Schema.Int),
  tasks: Schema.optionalKey(Schema.Int),
  source_error: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

export const ServerRunLineSchema = Schema.Struct({
  url: Schema.NonEmptyString,
  lifetime: Schema.String,
  stop: Schema.optionalKey(Schema.String),
});

const ServerStopResultSchema = Schema.Struct({
  stopped: Schema.Boolean,
});

const decodeService = (service: string) =>
  Schema.decodeEffect(Schema.fromJsonString(ManagedServerOptionsSchema))(service).pipe(
    Effect.mapError(
      (err) => new RefusedError({ reason: `invalid service spec: ${err.message}` }),
    ),
  );

const HOST_HELP =
  "Put this name in the URL and listen on every network, for a user the default address can't reach; localhost or a loopback address listens on this machine alone; kept for later starts. The default is `host` in ~/.config/leaf/config.toml, else the address an SSH session over a private network arrived at, else loopback.";
const PORT_HELP =
  "Listen on this port instead of one the system picks; kept for later starts.";
const LIFETIME_HELP =
  "Without this flag, a start in an agent session keeps the page's lifetime, or uses session for a new page; a start outside one leaves a running server's lifetime alone and otherwise uses persistent. session: this session claims the page, and the server stops once no live session holds it; refused outside an agent session. persistent: claims nothing, and the server runs until `leaf server stop`";

const prepareStart = (
  pageDir: string,
  requestedLifetime: ServiceLifetime | undefined,
) =>
  Effect.gen(function* () {
    const harnesses = yield* Harnesses;
    const claims = yield* Claims;
    const harness = yield* harnesses.fromEnv;
    if (requestedLifetime === "session" && harness === null) {
      return yield* new RefusedError({
        reason: "--lifetime session requires an agent session",
      });
    }
    const claim =
      harness !== null && requestedLifetime !== "persistent"
        ? yield* claims.prepare(harness, pageDir, process.cwd())
        : null;
    yield* renewForCommand(pageDir);
    return { harness, claim };
  });

/** What a start tells the agent to do next, until the user has opened the page. It is the
 *  one place that says so. */
const SEND_LINK =
  "before any other command, write the user a message with the url, since a command's output and description stay folded away: “The page is up: <url>. I'm checking how it looks while you read.” Then check the page";

const sendLink = (pageDir: string, sourceError: string | null | undefined) =>
  readReader(pageDir).pipe(
    Effect.map((reader) =>
      reader === null && sourceError === null ? { next: SEND_LINK } : {},
    ),
  );

const serverStartCommand = resultCommand(
  "start",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    host: Flag.String("host").pipe(Flag.optional, Flag.withDescription(HOST_HELP)),
    port: Flag.Int("port").pipe(
      Flag.withSchema(Port),
      Flag.optional,
      Flag.withDescription(PORT_HELP),
    ),
    lifetime: Flag.Literals("lifetime", ["session", "persistent"] as const).pipe(
      Flag.optional,
      Flag.withDescription(LIFETIME_HELP),
    ),
  },
  ServerStartResultSchema,
  ({ host, lifetime, page, port }) =>
    Effect.gen(function* () {
      const requestedLifetime = Option.getOrUndefined(lifetime);
      const pageDir = yield* resolvePageDir(page);
      const { claim, harness } = yield* prepareStart(pageDir, requestedLifetime);
      const { url, ...service } = yield* startPage(pageDir, {
        host: Option.getOrUndefined(host),
        port: Option.getOrUndefined(port),
        lifetime: requestedLifetime,
        claim,
        harness,
      }).pipe(
        Effect.catchTag("StillStartingError", (err) =>
          Effect.fail(new RefusedError({ reason: err.message })),
        ),
      );
      if (claim !== null) {
        const handoff = yield* handoffPage(pageDir);
        const next = yield* sendLink(pageDir, handoff.source_error);
        return { url, ...next, ...service, ...handoff };
      }
      const { error } = yield* activateSource(pageDir);
      const next = yield* sendLink(pageDir, error);
      return { url, ...next, ...service, source_error: error };
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  Command.withShortDescription("Start a page's server and print its URL."),
  Command.withDescription(
    "Start a page's server in the background and print its `url`.\n\n" +
      "A page already served keeps its host and port unless --host or --port changes them. Its server restarts only where --host, --port, or a different Leaf changes how it serves; changing --lifetime updates the running server in place.\n\n" +
      "Refuses to take a page from another live session, which `leaf page claim` does. Otherwise this session claims the page and prints the counts that `leaf page claim` does. With --lifetime persistent it takes no claim, so also run `leaf page claim` for the page's updates to reach you. A claim it already has stands until `leaf page release`. Either way `source_error` says why the saved page isn't live, or is null.",
  ),
);

const serverRunCommand = Command.make(
  "run",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    host: Flag.String("host").pipe(Flag.optional, Flag.withDescription(HOST_HELP)),
    port: Flag.Int("port").pipe(
      Flag.withSchema(Port),
      Flag.optional,
      Flag.withDescription(PORT_HELP),
    ),
    lifetime: Flag.Literals("lifetime", [
      "session",
      "persistent",
      "temporary",
    ] as const).pipe(
      Flag.optional,
      Flag.withDescription(
        `${LIFETIME_HELP}. temporary: a server of its own on loopback, claiming nothing, until its printed \`stop\` command, an interrupt, or the exit of the process that ran this command; \`leaf server stop\` doesn't reach it`,
      ),
    ),
  },
  ({ host, lifetime, page, port }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const outerScope = yield* Scope.Scope;
        const requestedLifetime = Option.getOrUndefined(lifetime);
        const pageDir = yield* resolvePageDir(page);
        const hostVal = Option.getOrUndefined(host);
        const portVal = Option.getOrUndefined(port);

        if (requestedLifetime === "temporary") {
          yield* renewForCommand(pageDir);
          const handle = yield* startTemporaryPageServer(pageDir, {
            host: hostVal,
            port: portVal,
            watchCaller: true,
          });
          const line: typeof ServerRunLineSchema.Type = {
            url: handle.url,
            lifetime: "temporary",
            stop: `kill ${process.pid}`,
          };
          yield* writeFdLineQuiet(1, jsonlLine(line));
          yield* handle.awaitShutdown;
          return;
        }

        const { claim, harness } = yield* prepareStart(pageDir, requestedLifetime);

        let here: ManagedServerHandle | undefined;
        const started = yield* startPage(pageDir, {
          host: hostVal,
          port: portVal,
          lifetime: requestedLifetime,
          claim,
          harness,
          serve: (canonicalDir, service) =>
            startManagedPageServer(canonicalDir, service).pipe(
              Effect.provideService(Scope.Scope, outerScope),
              Effect.map((handle) => {
                here = handle;
                return handle.url;
              }),
            ),
        }).pipe(
          Effect.catchTag("StillStartingError", (err) =>
            Effect.fail(new RefusedError({ reason: err.message })),
          ),
        );

        yield* writeFdLineQuiet(1, jsonlLine(started));
        if (here !== undefined) {
          yield* here.waitUntilEnded;
        }
      }),
    ).pipe(Effect.provide(ServerLayer)),
).pipe(
  Command.withShortDescription("Serve a page in the foreground until stopped."),
  Command.withDescription(
    "Serve a page in the foreground, printing its URL and running until stopped.\n\n" +
      "This blocks, so an agent serving a page to its user runs `leaf server start`. Except with --lifetime temporary, a page already served prints that server's URL and exits, or updates or replaces that server where `leaf server start` would.",
  ),
);

const serverServeCommand = Command.make(
  "_serve",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory to serve."),
    ),
    service: Argument.String("service").pipe(
      Argument.withDescription("JSON-encoded service options."),
    ),
    starter: starterFlag,
  },
  ({ page, service, starter }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const signalExit = yield* SignalExit;
        yield* signalExit.setExitCode(["SIGINT", "SIGTERM"], 0);
        const pageDir = yield* resolvePageDir(page);
        const decoded = yield* decodeService(service);
        const handle = yield* withAnswering(starter, (ready) =>
          startManagedPageServer(pageDir, decoded).pipe(
            Effect.tap((started) => ready({ url: started.url })),
            Effect.catchTag("ServerSupersededError", () =>
              ready({}).pipe(Effect.as(undefined)),
            ),
          ),
        );
        if (handle !== undefined) {
          yield* handle.waitUntilEnded;
        }
      }),
    ).pipe(Effect.provide(ServerLayer)),
).pipe(
  Command.unlisted,
  printsItself,
  Command.withDescription("Detached server of one page that no session holds."),
);

const serverSessionCommand = Command.make(
  "_session",
  {
    session: Argument.String("session").pipe(
      Argument.withDescription("The session whose process this is."),
    ),
    page: Argument.String("page").pipe(
      Argument.optional,
      Argument.withDescription("Page directory to serve first."),
    ),
    service: Argument.String("service").pipe(
      Argument.optional,
      Argument.withDescription("JSON-encoded service options for that page."),
    ),
    starter: starterFlag,
  },
  ({ page, service, session, starter }) =>
    Effect.gen(function* () {
      const signalExit = yield* SignalExit;
      yield* signalExit.setExitCode(["SIGINT", "SIGTERM"], 0);
      const first =
        Option.isSome(page) && Option.isSome(service)
          ? {
              page: yield* resolvePageDir(page.value),
              service: yield* decodeService(service.value),
            }
          : undefined;
      yield* withAnswering(starter, (ready) =>
        runSessionProcess(session, first, ready),
      );
    }).pipe(Effect.provide(ServerLayer)),
).pipe(
  Command.unlisted,
  printsItself,
  Command.withDescription("The detached process that a session's Leaf runs in."),
);

const serverStopCommand = resultCommand(
  "stop",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
  },
  ServerStopResultSchema,
  ({ page }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const stopped = yield* cmdStop(pageDir);
      return { stopped };
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  Command.withShortDescription("Stop a page's server."),
  Command.withDescription(
    "Stop a page's server, leaving any claim on the page. `stopped` is false where none ran, and a server that `leaf server run --lifetime temporary` started ends by the `stop` command it printed instead. `leaf server start` serves it again at the same URL.",
  ),
);

export const serverCommand = Command.make("server").pipe(
  Command.withDescription("Start, run, or stop the local server."),
  Command.withSubcommands([
    serverStartCommand,
    serverRunCommand,
    serverStopCommand,
    serverServeCommand,
    serverSessionCommand,
  ]),
);
