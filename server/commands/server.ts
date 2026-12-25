/**
 * `leaf server {start,run,stop,_serve}` CLI commands.
 *
 * `server start` and `server stop` run on fast `LiveLayer` (no browser asset
 * hashing), while `server run` and detached `server _serve` run on
 * `LiveServingLayer` (`ServingRuntime` + live `PageServer`) over the files of its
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
  type ManagedServerOptions,
  cmdStop,
  handoffPage,
  startManagedPageServer,
  startPage,
  startTemporaryPageServer,
} from "../pages/hosting";
import { multiValueFlags, printsItself } from "../platform/cli-presenter";
import { jsonlLine, resultCommand } from "../platform/command-result";
import { withAnswering } from "../platform/detached";
import { writeFdLine } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { SignalExit } from "../platform/run-main";
import { resolvePageDir } from "../storage/files";
import { LoadedCopyLayer } from "../storage/loaded-copy";

const ServerLayer = LiveServingLayer.pipe(Layer.provideMerge(LoadedCopyLayer));

const PositiveInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)));

const ServerStartResultSchema = Schema.Struct({
  url: Schema.String,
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

const ServerStopResultSchema = Schema.Struct({
  stopped: Schema.Boolean,
});

const ServePayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    host: Schema.String,
    bind: Schema.String,
    port: Schema.optionalKey(Schema.Int),
    lifetime: Schema.Literals(["session", "persistent"]),
  }),
);

const serverStartCommand = resultCommand(
  "start",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    host: Flag.String("host").pipe(
      Flag.optional,
      Flag.withDescription("Hostname or IP address advertised in the page URL."),
    ),
    port: Flag.Int("port").pipe(
      Flag.withSchema(PositiveInt),
      Flag.optional,
      Flag.withDescription("Fixed TCP port to bind."),
    ),
    lifetime: Flag.Literals("lifetime", ["session", "persistent"] as const).pipe(
      Flag.withDefault("session" as const),
      Flag.withDescription("Server lifetime policy (`session` or `persistent`)."),
    ),
    alongside: Flag.Boolean("alongside").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Hold PAGE beside the pages this session already holds."),
    ),
  },
  ServerStartResultSchema,
  ({ alongside, host, lifetime, page, port }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      const harnesses = yield* Harnesses;
      const claims = yield* Claims;
      const harness = yield* harnesses.fromEnv;
      const taking = harness !== null && lifetime === "session";
      const claim = taking
        ? yield* claims.prepare(harness, pageDir, process.cwd())
        : null;
      const started = yield* startPage(pageDir, {
        host: Option.getOrUndefined(host),
        port: Option.getOrUndefined(port),
        persistent: lifetime === "persistent",
        alongside,
        claim,
        harness,
      }).pipe(
        Effect.catchTag("StillStartingError", (err) =>
          Effect.fail(new RefusedError({ reason: err.message })),
        ),
      );
      if (claim !== null) {
        const handoff = yield* handoffPage(pageDir);
        return { ...started, ...handoff };
      }
      return started;
    }).pipe(Effect.provide(LiveLayer)),
).pipe(Command.withDescription("Start a page's server and print its URL."));

const serverRunCommand = Command.make(
  "run",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    host: Flag.String("host").pipe(
      Flag.optional,
      Flag.withDescription("Hostname or IP address advertised in the page URL."),
    ),
    port: Flag.Int("port").pipe(
      Flag.withSchema(PositiveInt),
      Flag.optional,
      Flag.withDescription("Fixed TCP port to bind."),
    ),
    lifetime: Flag.Literals("lifetime", [
      "session",
      "persistent",
      "temporary",
    ] as const).pipe(
      Flag.withDefault("session" as const),
      Flag.withDescription(
        "Server lifetime (`session`, `persistent`, or loopback-only `temporary`).",
      ),
    ),
  },
  ({ host, lifetime, page, port }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const outerScope = yield* Scope.Scope;
        const signalExit = yield* SignalExit;
        yield* signalExit.setExitCode(["SIGINT", "SIGTERM"], 0);
        const pageDir = yield* resolvePageDir(page);
        const hostVal = Option.getOrUndefined(host);
        const portVal = Option.getOrUndefined(port);

        if (lifetime === "temporary") {
          const handle = yield* startTemporaryPageServer(pageDir, {
            host: hostVal,
            port: portVal,
            watchCaller: true,
          });
          yield* writeFdLine(
            1,
            jsonlLine({ url: handle.url, lifetime: "temporary" }),
          ).pipe(Effect.catchTag("BrokenPipeError", () => Effect.void));
          yield* handle.awaitShutdown;
          return;
        }

        const harnesses = yield* Harnesses;
        const claims = yield* Claims;
        const harness = yield* harnesses.fromEnv;
        const taking = harness !== null && lifetime === "session";
        const claim = taking
          ? yield* claims.prepare(harness, pageDir, process.cwd())
          : null;

        let here: ManagedServerHandle | undefined;
        const started = yield* startPage(pageDir, {
          host: hostVal,
          port: portVal,
          persistent: lifetime === "persistent",
          alongside: true,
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

        yield* writeFdLine(1, jsonlLine(started)).pipe(
          Effect.catchTag("BrokenPipeError", () => Effect.void),
        );
        if (here !== undefined) {
          yield* here.waitUntilEnded;
        }
      }),
    ).pipe(Effect.provide(ServerLayer)),
).pipe(
  printsItself,
  Command.withDescription("Serve a page in the foreground until stopped."),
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
    starter: Flag.String("starter").pipe(
      Flag.atLeast(2),
      Flag.withDescription("Detached starter file descriptors: ANSWER_FD LOCK_FD."),
    ),
  },
  ({ page, service, starter }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const signalExit = yield* SignalExit;
        yield* signalExit.setExitCode(["SIGINT", "SIGTERM"], 0);
        const answerFd = Number(starter[0]);
        const lockFd = Number(starter[1]);
        if (!Number.isInteger(answerFd) || !Number.isInteger(lockFd)) {
          return yield* new RefusedError({
            reason: "--starter expects two integer file descriptors",
            exitCode: 2,
          });
        }
        const pageDir = yield* resolvePageDir(page);
        const decoded = yield* Schema.decodeEffect(ServePayloadSchema)(service).pipe(
          Effect.mapError(
            (err) =>
              new RefusedError({ reason: `invalid service spec: ${err.message}` }),
          ),
        );
        const opts: ManagedServerOptions = {
          host: decoded.host,
          bind: decoded.bind,
          ...(decoded.port !== undefined ? { port: decoded.port } : {}),
          lifetime: decoded.lifetime,
        };
        const handle = yield* withAnswering(answerFd, lockFd, (ready) =>
          Effect.gen(function* () {
            const started = yield* startManagedPageServer(pageDir, opts);
            yield* ready({ url: started.url });
            return started;
          }),
        );
        yield* handle.waitUntilEnded;
      }),
    ).pipe(Effect.provide(ServerLayer)),
).pipe(
  Command.unlisted,
  printsItself,
  multiValueFlags({ "--starter": 2 }),
  Command.withDescription("Detached managed page server process."),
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
).pipe(Command.withDescription("Stop a page's server."));

export const serverCommand = Command.make("server").pipe(
  Command.withDescription("Start, run, or stop the local server."),
  Command.withSubcommands([
    serverStartCommand,
    serverRunCommand,
    serverStopCommand,
    serverServeCommand,
  ]),
);
