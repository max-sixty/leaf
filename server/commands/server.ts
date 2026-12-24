/**
 * `leaf server {start,run,stop,_serve}` CLI commands.
 *
 * Wires Leaf's ONE live Effect v4 `PageServer` into `server start`, `server run`,
 * `server stop`, and detached child entrypoint `server _serve`.
 */
import { BunHttpClient } from "@effect/platform-bun";
import { Effect, Layer, Option, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { HarnessReaders } from "../agents/harnesses";
import {
  type ManagedServerOptions,
  cmdStop,
  pageAccess,
  resolveServiceLifetime,
  serverReading,
  startManagedPageServer,
  startPage,
  startTemporaryPageServer,
} from "../pages/hosting";
import { printsItself } from "../platform/cli-presenter";
import { jsonlLine, resultCommand } from "../platform/command-result";
import { withDetachedAnswer } from "../platform/detached";
import { FileLock } from "../platform/file-lock";
import { writeFdLine } from "../platform/fs-ops";
import { ProcessInfo } from "../platform/process-info";
import { RefusedError } from "../platform/refusals";
import { SignalExit } from "../platform/run-main";
import { ServingRuntime } from "../serving/runtime";
import { PresenceProvider } from "../serving/services";
import { RevisionCache } from "../source/revisions";
import { resolvePageDir } from "../storage/files";
import { StateHome } from "../storage/state-home";

const BaseDeps = HarnessReaders.layer.pipe(
  Layer.provideMerge(StateHome.layer),
  Layer.provideMerge(FileLock.layer),
  Layer.provideMerge(ProcessInfo.layer),
  Layer.provideMerge(BunHttpClient.layer),
);

/**
 * Core local serving services. Intentionally omits `WakeNotifier`,
 * `HandoverRunner`, and `LlmProvider` so live entrypoints fail to compile
 * unless real implementations are supplied.
 */
const LiveServingDeps = Layer.mergeAll(
  ServingRuntime.layer,
  RevisionCache.layer,
  PresenceProvider.layer.pipe(Layer.provide(BaseDeps)),
  BaseDeps,
);

const PositiveInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)));

const ServerStartResultSchema = Schema.Struct({
  url: Schema.String,
  page: Schema.String,
  lifetime: Schema.String,
  stop: Schema.optionalKey(Schema.String),
  runtime: Schema.Unknown,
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
  },
  ServerStartResultSchema,
  ({ host, lifetime, page, port }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* startPage(pageDir, {
        host: Option.getOrUndefined(host),
        port: Option.getOrUndefined(port),
        persistent: lifetime === "persistent",
      });
    }).pipe(Effect.provide(BaseDeps)),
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

        const access = yield* pageAccess(pageDir, hostVal, portVal);
        const effectiveLifetime = resolveServiceLifetime({
          persistent: lifetime === "persistent",
          hasClaim: false,
          recordedLifetime: access.lifetime,
        });
        const handle = yield* startManagedPageServer(pageDir, {
          host: access.host,
          bind: access.bind,
          ...(access.port !== undefined ? { port: access.port } : {}),
          lifetime: effectiveLifetime,
        });
        const reading = yield* serverReading(pageDir);
        yield* writeFdLine(1, jsonlLine({ url: handle.url, ...reading })).pipe(
          Effect.catchTag("BrokenPipeError", () => Effect.void),
        );
        yield* handle.waitUntilEnded;
      }),
    ).pipe(Effect.provide(LiveServingDeps)),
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
    starterAnswerFd: Flag.Int("starter").pipe(
      Flag.withDescription("Answer file descriptor inherited from starter."),
    ),
    starterLockFd: Argument.Int("lockFd").pipe(
      Argument.optional,
      Argument.withDescription("Serving lock descriptor inherited from starter."),
    ),
  },
  ({ page, service, starterAnswerFd, starterLockFd }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const signalExit = yield* SignalExit;
        yield* signalExit.setExitCode(["SIGINT", "SIGTERM"], 0);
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
        const lockFd = Option.getOrElse(starterLockFd, () => -1);
        const handle = yield* withDetachedAnswer(starterAnswerFd, lockFd, (ready) =>
          Effect.gen(function* () {
            const started = yield* startManagedPageServer(pageDir, opts);
            yield* ready({ url: started.url });
            return started;
          }),
        );
        yield* handle.waitUntilEnded;
      }),
    ).pipe(Effect.provide(LiveServingDeps)),
).pipe(
  Command.unlisted,
  printsItself,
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
    }).pipe(Effect.provide(BaseDeps)),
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
