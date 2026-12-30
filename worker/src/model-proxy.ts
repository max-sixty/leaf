/**
 * The outbound handler between a website container and the OpenAI Responses API.
 *
 * The container holds a dummy OpenAI credential and no internet route except this
 * host, so the Worker's key never enters a model-visible process. The handler forwards
 * only the hosted model's Responses requests, at the model's standard rate, applies the
 * per-container model rate limit, turns a refusal for the OpenAI account's own limit into
 * a 429 that Codex waits out (`retrySeconds`), and logs request, header, first-output and
 * refusal, completion or cancellation timings. Of the streamed response it records only
 * the type of the first output event and its item, never content. `worker/README.md`,
 * "Sandbox and rate limits", describes the limits.
 */

import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Sse from "effect/encoding/Sse";

import { HOSTED_MODEL } from "../server/constants";
import { errorName, leafAgentLog } from "./agent";
import { readBoundedText } from "./routing";
import { ModelUpstream, WorkerEnv, type WorkerSessionServices } from "./services";

class ModelUpstreamError extends Schema.TaggedError<
  ModelUpstreamError,
  { readonly brand: unique symbol }
>()("ModelUpstreamError", { cause: Schema.Unknown }) {}

interface ModelRequestFields {
  containerId: string;
  modelRequestId: string;
  requestKind?: string | undefined;
  threadId?: string | undefined;
  turnId?: string | undefined;
}

// Both readings are optional diagnostics: a label that fails is dropped, and an
// unreadable value reads as one carrying no labels, so neither blocks the request.
const dropped = () => Effect.succeedNone;
const label = Schema.optionalKey(
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
).pipe(Schema.catchDecoding(dropped));
const decodeTurnMetadata = Schema.decodeUnknownSync(
  Schema.Struct({ request_kind: label, thread_id: label, turn_id: label }).pipe(
    Schema.catchDecoding(() => Effect.succeedSome({})),
  ),
);
const decodeResponseEvent = Schema.decodeUnknownSync(
  Schema.Struct({
    type: label,
    item: Schema.optionalKey(Schema.Struct({ type: label })).pipe(
      Schema.catchDecoding(dropped),
    ),
  }).pipe(Schema.catchDecoding(() => Effect.succeedSome({}))),
);

// What a response says before any output: each repeats the request.
const OPENING_EVENTS = new Set([
  "response.created",
  "response.in_progress",
  "response.queued",
]);
const isRateLimitError = Schema.is(
  Schema.Struct({
    type: Schema.Literal("error"),
    error: Schema.Struct({ code: Schema.Literal("rate_limit_exceeded") }),
  }),
);

// A request that costs its tokens at the hosted model's standard rate and nothing else:
// it leaves unset each field that changes the rate or outlives the connection, and its
// tools are ones Codex runs, since OpenAI bills the tools it runs itself.
const unset = Schema.optionalKey(Schema.Null);
const codexTools = Schema.optionalKey(
  Schema.Array(
    Schema.Struct({
      type: Schema.Literals(["function", "custom", "namespace"]),
      tools: Schema.optionalKey(
        Schema.Array(Schema.Struct({ type: Schema.Literals(["function", "custom"]) })),
      ),
    }),
  ),
);
const isHostedRequest = Schema.is(
  Schema.Struct({
    model: Schema.Literal(HOSTED_MODEL),
    service_tier: unset,
    background: unset,
    prompt_cache_options: unset,
    prompt_cache_retention: unset,
    reasoning: Schema.optionalKey(Schema.NullOr(Schema.Struct({ mode: unset }))),
    tools: codexTools,
    input: Schema.Array(Schema.Struct({ tools: codexTools })),
  }),
);

// The handler holds a request whole to check it, which takes about four times the
// body's size of the 128 MB that this isolate's requests, other visitors' included,
// share. The longest thread Codex keeps before it compacts is about 1 MB, and the
// largest picture it attaches about 7 MB.
const MAX_REQUEST_BYTES = 16 * 1024 * 1024;
const SSE_PARSE_OPTIONS = { maxEventSize: MAX_REQUEST_BYTES * 2 } as const;

function jsonValue(text: string | null): unknown {
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const modelRequestFields = (
  request: Request,
  containerId: string,
): Effect.Effect<ModelRequestFields, never, SecureRandom.SecureRandom> =>
  Effect.gen(function* () {
    const metadata = decodeTurnMetadata(
      jsonValue(request.headers.get("x-codex-turn-metadata")),
    );
    const modelRequestId = yield* (yield* SecureRandom.SecureRandom).uuidV4();
    return {
      containerId,
      modelRequestId,
      requestKind: metadata.request_kind,
      threadId: metadata.thread_id,
      turnId: metadata.turn_id,
    };
  });

/** What OpenAI lets the site's account ask for in a minute, and what is left of it. */
function accountLimits(headers: Headers): Record<string, number> {
  const limits: Record<string, number> = {};
  for (const [name, header] of [
    ["requestLimit", "x-ratelimit-limit-requests"],
    ["requestsLeft", "x-ratelimit-remaining-requests"],
    ["tokenLimit", "x-ratelimit-limit-tokens"],
    ["tokensLeft", "x-ratelimit-remaining-tokens"],
  ] as const) {
    const value = headers.get(header);
    if (value !== null) limits[name] = Number(value);
  }
  return limits;
}

const modelLog = (
  event: string,
  request: ModelRequestFields,
  fields: Record<string, unknown> = {},
): Effect.Effect<void> => leafAgentLog(event, { ...request, ...fields });

// Pull-driven Effect Stream rather than a TransformStream so a cancel from Codex
// (such as ending a turn whose stream went silent) interrupts the fiber, cancels the
// upstream reader, and records the bytes received and idle time via `Stream.onExit`.
const observeModelBody = Effect.fnUntraced(function* (
  body: ReadableStream<Uint8Array>,
  request: ModelRequestFields,
  started: number,
  status: number,
  upstreamRequestId: string | null,
) {
  const context = yield* Effect.context<never>();
  const decoder = new TextDecoder();
  let bytes = 0;
  let firstOutput = true;
  let lastChunk = started;
  const parsed: Array<Sse.Event> = [];
  // Ignore `Sse.Retry` directives instead of treating them as errors.
  const parser = Sse.makeParser((each) => {
    if (each._tag === "Event") parsed.push(each);
  }, SSE_PARSE_OPTIONS);

  const flushFirstOutput = Effect.gen(function* () {
    while (parsed.length > 0) {
      const { data } = parsed.shift()!;
      if (!firstOutput || !data || data === "[DONE]") continue;
      const event = decodeResponseEvent(jsonValue(data));
      if (event.type !== undefined && !OPENING_EVENTS.has(event.type)) {
        const now = yield* Clock.currentTimeMillis;
        yield* modelLog("model_response_first_output", request, {
          durationMs: now - started,
          responseEvent: event.type,
          outputType: event.item?.type,
          upstreamRequestId,
        });
        firstOutput = false;
      }
    }
  });

  const stream = Stream.fromReadableStream({
    evaluate: () => body,
    onError: (cause) => cause,
  }).pipe(
    Stream.tap((chunk) =>
      Effect.gen(function* () {
        lastChunk = yield* Clock.currentTimeMillis;
        bytes += chunk.byteLength;
        if (firstOutput) {
          parser.feed(decoder.decode(chunk, { stream: true }));
          yield* flushFirstOutput;
        }
      }),
    ),
    Stream.onExit((exit) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        if (Exit.isSuccess(exit)) {
          if (firstOutput) {
            parser.feed(`${decoder.decode()}\n\n`);
            yield* flushFirstOutput;
          }
          yield* modelLog("model_response_completed", request, {
            durationMs: now - started,
            status,
            bytes,
            upstreamRequestId,
          });
        } else if (Cause.hasInterruptsOnly(exit.cause)) {
          yield* modelLog("model_response_cancelled", request, {
            durationMs: now - started,
            idleMs: now - lastChunk,
            status,
            bytes,
            upstreamRequestId,
          });
        }
      }),
    ),
  );

  return Stream.toReadableStreamWith(stream, context, {
    strategy: { highWaterMark: 0 },
  });
});

/** OpenAI's rate-limit error, where a streamed response says that in place of output. */
const refusalInStream = (
  body: ReadableStream<Uint8Array>,
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const decoder = new TextDecoder();
    const events: Array<Sse.Event> = [];
    // `Sse.makeParser` lets us skip `Sse.Retry` directives instead of aborting
    // parsing before a rate-limit error event arrives.
    const parser = Sse.makeParser((each) => {
      if (each._tag === "Event") events.push(each);
    }, SSE_PARSE_OPTIONS);

    const inspect = (): {
      readonly refusal: string | undefined;
    } | null => {
      while (events.length > 0) {
        const { data } = events.shift()!;
        const event = jsonValue(data);
        const { type } = decodeResponseEvent(event);
        if (type !== undefined && OPENING_EVENTS.has(type)) continue;
        return { refusal: isRateLimitError(event) ? data : undefined };
      }
      return null;
    };

    let outcome: { readonly refusal: string | undefined } | null = null;
    yield* Stream.fromReadableStream({
      evaluate: () => body,
      onError: (cause) => cause,
      // `body` is branch 1 of `response.body.tee()`. Per WHATWG Streams, awaiting
      // branch 1's `.cancel()` blocks until branch 2 also cancels (deadlocking
      // before branch 2 is cancelled or streamed), so release the lock here and
      // cancel branch 1 without awaiting the combined tee cancel promise.
      releaseLockOnEnd: true,
    }).pipe(
      Stream.map((chunk) => {
        parser.feed(decoder.decode(chunk, { stream: true }));
        outcome = inspect();
        return outcome;
      }),
      Stream.takeUntil((found) => found !== null),
      Stream.runDrain,
      Effect.ignore,
      Effect.ensuring(
        Effect.sync(() => {
          void body.cancel().catch(() => {});
        }),
      ),
    );
    if (outcome === null) {
      parser.feed(`${decoder.decode()}\n\n`);
      outcome = inspect();
    }
    return outcome?.refusal;
  });

/** The seconds a refused request's 429 asks for in `retry-after`, which Codex waits out
 * before each try. OpenAI asks for one, in which one more request would fit, so on a
 * crowded day every visitor's Codex comes back at once and runs through its tries
 * (`stream_max_retries`) in two or three minutes. A few seconds, different each time,
 * spreads them out and makes the tries last. */
const retrySeconds = Random.nextIntBetween(3, 9);

// The container's only route out: Codex's Responses API request, with the dummy
// credential the container holds replaced by the Worker's key. Every other request to
// the host is refused before it leaves. The body forwarded is the reading that was
// checked, written out again.
export const proxyModelRequest = (
  request: Request,
  containerId: string,
): Effect.Effect<Response, unknown, WorkerSessionServices> =>
  Effect.gen(function* () {
    const env = yield* WorkerEnv;
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/v1/responses") {
      return new Response("blocked website agent request", { status: 403 });
    }
    const capacity = yield* Effect.promise(() =>
      env.MODEL_RATE_LIMITER.limit({ key: containerId }),
    );
    if (!capacity.success) {
      return new Response("website agent model limit reached", { status: 429 });
    }
    const asked = jsonValue(
      yield* Effect.promise(() => readBoundedText(request, MAX_REQUEST_BYTES)),
    );
    if (!isHostedRequest(asked)) {
      return new Response(`the website forwards only ${HOSTED_MODEL} requests`, {
        status: 403,
      });
    }
    const started = yield* Clock.currentTimeMillis;
    const modelRequest = yield* modelRequestFields(request, containerId);
    yield* modelLog("model_request_started", modelRequest);
    const headers = new Headers(request.headers);
    headers.set("Authorization", `Bearer ${env.OPENAI_API_KEY}`);
    headers.delete("Content-Length");
    const upstreamFetch = yield* ModelUpstream;
    const response = yield* Effect.tryPromise({
      try: () =>
        upstreamFetch(new Request(request, { headers, body: JSON.stringify(asked) })),
      catch: (cause) => new ModelUpstreamError({ cause }),
    }).pipe(
      Effect.tapError((error) =>
        Effect.gen(function* () {
          yield* modelLog("model_request_failed", modelRequest, {
            durationMs: (yield* Clock.currentTimeMillis) - started,
            error: errorName(error.cause),
          });
        }),
      ),
    );
    const upstreamRequestId = response.headers.get("x-request-id");
    yield* modelLog("model_response_headers", modelRequest, {
      durationMs: (yield* Clock.currentTimeMillis) - started,
      status: response.status,
      upstreamRequestId,
      ...accountLimits(response.headers),
    });
    if (response.body === null) {
      yield* modelLog("model_response_completed", modelRequest, {
        durationMs: (yield* Clock.currentTimeMillis) - started,
        status: response.status,
        bytes: 0,
        upstreamRequestId,
      });
      return response;
    }
    const [opening, body] = response.body.tee();
    const refusal =
      response.status === 429
        ? yield* Effect.promise(() => new Response(opening).text())
        : yield* refusalInStream(opening);
    if (refusal !== undefined) {
      yield* Effect.promise(() => body.cancel());
      const retryAfter = yield* retrySeconds;
      yield* modelLog("model_response_refused", modelRequest, {
        durationMs: (yield* Clock.currentTimeMillis) - started,
        status: response.status,
        retryAfter,
        upstreamRequestId,
      });
      return new Response(refusal, {
        status: 429,
        headers: {
          "content-type": "application/json",
          "retry-after": String(retryAfter),
        },
      });
    }
    const observed = yield* observeModelBody(
      body,
      modelRequest,
      started,
      response.status,
      upstreamRequestId,
    );
    return new Response(observed, response);
  });
