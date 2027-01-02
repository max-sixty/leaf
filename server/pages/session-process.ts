/**
 * The one process that a session's Leaf runs in (`leaf server _session`). It serves the
 * pages the session holds, and runs the session's pages follower and its watch between
 * turns, each for as long as the thin client that asked for it
 * (`hooks/scripts/session-client.ts`) holds its request.
 *
 * There is one for each session and copy of Leaf. It holds the session's `process.<copy>`
 * lease, whose content gives the loopback address it listens on and the token a request
 * needs. A second process started for the same session and copy hands its page to the
 * first and ends, and one whose code has changed since takes the lease over: the earlier
 * process then takes nothing new, and goes on serving its pages until each moves.
 *
 * It ends by itself once it serves no page and holds no request, and so outlives the
 * harness where the session's pages do. Whoever finds it gone starts it again: a command
 * that serves a page, or the thin client, and one that starts with no page to serve
 * revives the session's.
 *
 * Each page has a scope of its own, so one page's server can stop, or fail, without the
 * others.
 */
import { BunHttpServer } from "@effect/platform-bun";
import {
  ConfigProvider,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Option,
  Queue,
  Schema,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import { Ndjson } from "effect/encoding";
import {
  HttpClient,
  HttpClientRequest,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { HOOK_HARNESS_NAMES, HookPayloadSchema } from "../agents/harnesses/types";
import { Claims } from "../agents/claims";
import { Harnesses } from "../agents/harnesses/index";
import { Hooks } from "../agents/hooks";
import { ServerControl } from "../agents/server-control";
import { startupError } from "../platform/detached";
import { FileLock } from "../platform/file-lock";
import {
  KERNEL_PROTOCOL,
  LIFECYCLE_WAIT_TIMEOUT,
  Leases,
  readLeaseRecord,
} from "../platform/leases";
import { ExitStatusError, RefusedError, errorMessage } from "../platform/refusals";
import { randomBase64Url, shellJoin, timingSafeEqualString } from "../platform/util";
import { isRunningLeaf } from "../source/layer";
import { pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  ManagedServerOptionsSchema,
  servingLeaf,
  startManagedPageServer,
} from "./hosting";

/** How long the process stays with nothing to do, for the client that started it to ask. */
const IDLE_GRACE: Duration.Input = "2 seconds";

const AddressSchema = Schema.Struct({
  port: Schema.Int,
  token: Schema.NonEmptyString,
  runtime: Schema.Record(Schema.String, Schema.Unknown),
});

const ServeRequestSchema = Schema.Struct({
  page: Schema.NonEmptyString,
  service: ManagedServerOptionsSchema,
});
type ServeRequest = typeof ServeRequestSchema.Type;

/** A page's URL, nothing where another start won, or why it can't be served. */
const ServeAnswerSchema = Schema.Struct({
  url: Schema.optionalKey(Schema.NonEmptyString),
  error: Schema.optionalKey(Schema.String),
});
type ServeAnswer = typeof ServeAnswerSchema.Type;

const HookRequestSchema = Schema.Struct({
  harness: Schema.Literals(HOOK_HARNESS_NAMES),
  mode: Schema.Literals(["pages", "watch"]),
  payload: HookPayloadSchema,
  /** What the harness's environment held of `HOOK_ENV_VARS`, each `""` where absent. */
  env: Schema.Record(Schema.String, Schema.String),
});

const HookFrameSchema = Schema.Union([
  Schema.Struct({ out: Schema.String }),
  Schema.Struct({ exit: Schema.Int, error: Schema.optionalKey(Schema.String) }),
]);
type HookFrame = typeof HookFrameSchema.Type;

const decodeAddress = Schema.decodeUnknownOption(AddressSchema);

/**
 * Be `sessionId`'s process, or hand `first` to the process it has. `ready` answers
 * whoever started this one, once the first page is up.
 */
export const runSessionProcess = Effect.fn("sessionProcess.run")(function* (
  sessionId: string,
  first: ServeRequest | undefined,
  ready: (answer: ServeAnswer) => Effect.Effect<void>,
) {
  const claims = yield* Claims;
  const harnesses = yield* Harnesses;
  const hooks = yield* Hooks;
  const serverControl = yield* ServerControl;
  const leases = yield* Leases;
  const fileLock = yield* FileLock;
  const home = yield* StateHome;
  const leasePath = home.sessionProcessPath(sessionId, yield* pluginRoot());
  yield* (yield* FileSystem.FileSystem).makeDirectory(home.sessionsDir, {
    recursive: true,
  });
  const runtime = yield* servingLeaf;
  const scope = yield* Scope.Scope;
  const token = randomBase64Url(32);

  const using = yield* SubscriptionRef.make(0);
  const inUse = Effect.acquireRelease(
    SubscriptionRef.update(using, (n) => n + 1),
    () => SubscriptionRef.update(using, (n) => n - 1),
  );

  /** Serve a page for as long as it is meant to be, whoever asked staying or not. */
  const serve = Effect.fnUntraced(function* ({ page, service }: ServeRequest) {
    const pageScope = yield* Scope.fork(scope);
    const close = Scope.close(pageScope, Exit.void);
    return yield* Effect.gen(function* () {
      yield* inUse;
      const handle = yield* startManagedPageServer(page, service, sessionId);
      yield* handle.waitUntilEnded.pipe(Effect.ensuring(close), Effect.forkIn(scope));
      return { url: handle.url } satisfies ServeAnswer;
    }).pipe(
      Scope.provide(pageScope),
      Effect.onError(() => close),
      Effect.catchTag("ServerSupersededError", () => Effect.succeed<ServeAnswer>({})),
      Effect.catch((error) =>
        Effect.map(startupError(error), (reason): ServeAnswer => ({ error: reason })),
      ),
    );
  });

  // One start at a time reads who has the lease and takes it, so that several pages moving
  // to changed code together end in one process.
  const taking = fileLock.withLock(`${leasePath}.lock`, () =>
    Effect.gen(function* () {
      const held = decodeAddress(yield* readLeaseRecord(leasePath));
      if (Option.isSome(held) && (yield* isRunningLeaf(held.value.runtime))) {
        return { other: held.value };
      }
      const server = yield* BunHttpServer.make({ hostname: "127.0.0.1", port: 0 });
      if (server.address._tag === "UnixPathAddress") {
        return yield* Effect.die("the session's process listens on loopback");
      }
      const { port } = server.address;
      const content = { protocol: KERNEL_PROTOCOL, port, token, runtime };
      return { lease: yield* leases.supersede(leasePath, content), server };
      // The lease and the server outlast the lock, whose own scope ends with it.
    }).pipe(Scope.provide(scope)),
  );
  /** The lease this took, or nothing where another process took the page or refused it. */
  const taken = yield* Effect.gen(function* () {
    while (true) {
      const found = yield* taking;
      if (found.other === undefined) return found;
      const answer = first === undefined ? {} : yield* askToServe(found.other, first);
      if (answer !== undefined) return yield* Effect.asVoid(ready(answer));
      // It ended, or gave way, before it took the page.
      yield* Effect.sleep("50 millis");
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: LIFECYCLE_WAIT_TIMEOUT,
      orElse: () =>
        new RefusedError({
          reason:
            `the process that holds ${leasePath} gave no answer; ` +
            `inspect it with \`${shellJoin("lsof", leasePath)}\`, stop it, and retry`,
        }),
    }),
  );
  if (taken === undefined) return;
  const { lease, server } = taken;

  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const given = request.headers["authorization"] ?? "";
      if (!timingSafeEqualString(given, `Bearer ${token}`)) {
        return HttpServerResponse.empty({ status: 401 });
      }
      // Whoever asked starts the session's next process.
      if (!(yield* lease.stillNamed) || !(yield* isRunningLeaf(runtime))) {
        return HttpServerResponse.empty({ status: 410 });
      }
      if (request.url === "/serve") {
        const asked = yield* HttpServerRequest.schemaBodyJson(ServeRequestSchema);
        const serving = yield* Effect.forkIn(serve(asked), scope);
        return yield* HttpServerResponse.json(yield* Fiber.join(serving));
      }
      const asked = yield* HttpServerRequest.schemaBodyJson(HookRequestSchema);
      return HttpServerResponse.stream(
        Stream.unwrap(Effect.as(inUse, hookFrames(hooks, asked))).pipe(
          Stream.pipeThroughChannel(Ndjson.encodeSchema(HookFrameSchema)()),
        ),
        { contentType: "application/x-ndjson" },
      );
    }),
  );
  yield* ready(first === undefined ? {} : yield* serve(first));
  // A thin client may have started this in place of a process that died.
  if (first === undefined) {
    yield* inUse.pipe(
      Effect.andThen(claims.held(sessionId)),
      Effect.flatMap(
        Effect.forEach(({ claim, session }) =>
          Effect.ignore(
            serverControl.revive(claim.page, harnesses.fromClaim(claim, session)),
          ),
        ),
      ),
      Effect.scoped,
      Effect.forkIn(scope),
    );
  }

  yield* SubscriptionRef.changes(using).pipe(
    Stream.switchMap((n) =>
      n > 0 ? Stream.never : Stream.fromEffect(Effect.sleep(IDLE_GRACE)),
    ),
    Stream.runHead,
  );
}, Effect.scoped);

/** Run the follower or the watch as `leaf hook` would for its caller. */
const hookFrames = (
  hooks: Hooks["Service"],
  { env, harness, mode, payload }: typeof HookRequestSchema.Type,
) =>
  Stream.callback<HookFrame>((queue) =>
    Effect.gen(function* () {
      const exit = yield* hooks
        .dispatchHook(harness, payload, {
          ifClaimed: true,
          [mode]: true,
          emitStdout: (out) => Queue.offer(queue, { out }).pipe(Effect.asVoid),
        })
        .pipe(
          Effect.as<HookFrame>({ exit: 0 }),
          Effect.catch((error) =>
            Effect.succeed<HookFrame>(
              error instanceof ExitStatusError
                ? { exit: error.exitCode }
                : { exit: 1, error: errorMessage(error) },
            ),
          ),
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromEnvRecord({ ...process.env, ...env }),
          ),
        );
      yield* Queue.offer(queue, exit);
      yield* Queue.end(queue);
    }),
  );

/** Have the process at `address` serve a page; undefined where it no longer takes one. */
const askToServe = (address: typeof AddressSchema.Type, asked: ServeRequest) =>
  HttpClient.execute(
    HttpClientRequest.post(`http://127.0.0.1:${address.port}/serve`).pipe(
      HttpClientRequest.bearerToken(address.token),
      HttpClientRequest.bodyJsonUnsafe(asked),
    ),
  ).pipe(
    Effect.flatMap((response) =>
      response.status === 200
        ? Effect.flatMap(response.json, Schema.decodeUnknownEffect(ServeAnswerSchema))
        : Effect.undefined,
    ),
    Effect.orElseSucceed((): ServeAnswer | undefined => undefined),
  );
