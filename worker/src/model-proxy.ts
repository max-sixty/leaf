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
import * as Sse from "effect/encoding/Sse";

import { HOSTED_MODEL } from "../server/constants";
import { errorName, leafAgentLog } from "./agent";
import { jsonValue, readBoundedText } from "./routing";
import { syncSchedulerContext, WorkerEnv } from "./services";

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

function modelRequestFields(request: Request, containerId: string): ModelRequestFields {
  const metadata = decodeTurnMetadata(
    jsonValue(request.headers.get("x-codex-turn-metadata")),
  );
  return {
    containerId,
    modelRequestId: crypto.randomUUID(),
    requestKind: metadata.request_kind,
    threadId: metadata.thread_id,
    turnId: metadata.turn_id,
  };
}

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

/** Reads a streamed response's text as it comes, and gives the data of its first event
 * past the opening ones once that has arrived. */
function firstOutputReader(): (text: string) => string | undefined {
  let output: string | undefined;
  const parser = Sse.makeParser((each) => {
    if (output !== undefined || each._tag !== "Event") return;
    const { type } = decodeResponseEvent(jsonValue(each.data));
    if (type !== undefined && !OPENING_EVENTS.has(type)) output = each.data;
  });
  return (text) => {
    parser.feed(text);
    return output;
  };
}

// A pull source, so a cancel from Codex, such as the container ending a turn whose
// stream went silent, is logged with the bytes received and how long the body had been
// quiet.
function observeModelBody(
  body: ReadableStream<Uint8Array>,
  request: ModelRequestFields,
  started: number,
  status: number,
  upstreamRequestId: string | null,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const firstOutput = firstOutputReader();
  let logged = false;
  let bytes = 0;
  let lastChunk = started;
  const read = (text: string, now: number) =>
    Effect.suspend(() => {
      const output = firstOutput(text);
      if (output === undefined) return Effect.void;
      logged = true;
      const event = decodeResponseEvent(jsonValue(output));
      return modelLog("model_response_first_output", request, {
        durationMs: now - started,
        responseEvent: event.type,
        outputType: event.item?.type,
        upstreamRequestId,
      });
    });
  return Stream.fromReadableStream({
    evaluate: () => body,
    onError: (cause) => cause,
  }).pipe(
    Stream.tap((chunk) =>
      Effect.gen(function* () {
        lastChunk = yield* Clock.currentTimeMillis;
        bytes += chunk.byteLength;
        if (!logged) yield* read(decoder.decode(chunk, { stream: true }), lastChunk);
      }),
    ),
    Stream.onExit((exit) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const fields = { durationMs: now - started, status, bytes, upstreamRequestId };
        if (Exit.isSuccess(exit)) {
          if (!logged) yield* read(`${decoder.decode()}\n\n`, now);
          yield* modelLog("model_response_completed", request, fields);
        } else if (Cause.hasInterruptsOnly(exit.cause)) {
          yield* modelLog("model_response_cancelled", request, {
            ...fields,
            idleMs: now - lastChunk,
          });
        }
      }),
    ),
    Stream.toReadableStreamWith(syncSchedulerContext, {
      strategy: { highWaterMark: 0 },
    }),
  );
}

/** OpenAI's rate-limit error, where a streamed response says that in place of output. */
async function refusalInStream(
  body: ReadableStream<Uint8Array>,
): Promise<string | undefined> {
  const firstOutput = firstOutputReader();
  const refusal = (output: string | undefined) =>
    isRateLimitError(jsonValue(output ?? null)) ? output : undefined;
  for await (const text of body.pipeThrough(new TextDecoderStream())) {
    const output = firstOutput(text);
    if (output !== undefined) return refusal(output);
  }
  return refusal(firstOutput("\n\n"));
}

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
): Effect.Effect<Response, never, WorkerEnv> =>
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
    const modelRequest = modelRequestFields(request, containerId);
    yield* modelLog("model_request_started", modelRequest);
    const headers = new Headers(request.headers);
    headers.set("Authorization", `Bearer ${env.OPENAI_API_KEY}`);
    headers.delete("Content-Length");
    const response = yield* Effect.promise(() =>
      fetch(new Request(request, { headers, body: JSON.stringify(asked) })),
    ).pipe(
      Effect.tapDefect((error) =>
        Effect.gen(function* () {
          yield* modelLog("model_request_failed", modelRequest, {
            durationMs: (yield* Clock.currentTimeMillis) - started,
            error: errorName(error),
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
        : yield* Effect.promise(() => refusalInStream(opening));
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
    return new Response(
      observeModelBody(body, modelRequest, started, response.status, upstreamRequestId),
      response,
    );
  });
