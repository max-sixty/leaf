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
 * that serves a page, or the watch's client, whose watch then revives the pages.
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
import { Hooks } from "../agents/hooks";
import { startupError } from "../platform/detached";
import { FileLock } from "../platform/file-lock";
import { KERNEL_PROTOCOL, Leases, readLeaseRecord } from "../platform/leases";
import { ExitStatusError, errorMessage } from "../platform/refusals";
import { randomBase64Url, timingSafeEqualString } from "../platform/util";
import { installProvenance, isRunningLeaf } from "../source/layer";
import { pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { ManagedServerOptionsSchema, startManagedPageServer } from "./hosting";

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
  /** The environment the harness gave the hook, which names the session. */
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
  const hooks = yield* Hooks;
  const leases = yield* Leases;
  const fileLock = yield* FileLock;
  const leasePath = (yield* StateHome).sessionProcessPath(
    sessionId,
    yield* pluginRoot(),
  );
  const runtime = yield* installProvenance({ includePath: true });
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
      const handle = yield* startManagedPageServer(page, service);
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

  // Nothing tells whether uncommitted code is still what an earlier process runs, so the
  // process of a checkout that has some does only what it was started for.
  const shares = runtime.dirty !== true;
  let takesHook = shares || first === undefined;
  // One start at a time reads who has the lease and takes it, so that several pages moving
  // to changed code together end in one process.
  const taking = fileLock.withLock(`${leasePath}.lock`, () =>
    Effect.gen(function* () {
      const held = decodeAddress(yield* readLeaseRecord(leasePath));
      if (shares && Option.isSome(held) && (yield* isRunningLeaf(held.value.runtime))) {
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
  let taken = yield* taking;
  while (taken.other !== undefined) {
    const answer = first === undefined ? {} : yield* askToServe(taken.other, first);
    if (answer !== undefined) return yield* ready(answer);
    // It ended, or gave way, before it took the page.
    yield* Effect.sleep("50 millis");
    taken = yield* taking;
  }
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
      if (!takesHook) return HttpServerResponse.empty({ status: 410 });
      takesHook = shares;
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
            ConfigProvider.fromEnvRecord(env),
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
