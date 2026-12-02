/**
 * The outbound handler between a website container and the OpenAI Responses API.
 *
 * The container holds a dummy OpenAI credential and no internet route except this
 * host, so the Worker's key never enters a model-visible process. The handler admits
 * only the Responses HTTP request, applies the per-container model rate limit, and
 * logs request, header, first-byte, first-output and completion or cancellation
 * timings. Of the streamed response it records only the type of the first output
 * event and its item, never content. `worker/README.md`, "Sandbox and rate limits" and "Hosted turns",
 * describe both.
 */

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { errorName, leafAgentLog } from "./agent";
import { createParser } from "eventsource-parser";
import type { Env } from "./index";

interface ModelRequestFields {
  containerId: string;
  modelRequestId: string;
  requestKind?: string;
  threadId?: string;
  turnId?: string;
}

// Both readings are optional diagnostics: a label that fails is dropped, and an
// unreadable value reads as one carrying no labels, so neither blocks the request.
const dropped = () => Effect.succeed(Option.none());
const label = Schema.optionalKey(
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
).pipe(Schema.catchDecoding(dropped));
const decodeTurnMetadata = Schema.decodeUnknownSync(
  Schema.Struct({ request_kind: label, thread_id: label, turn_id: label }).pipe(
    Schema.catchDecoding(() => Effect.succeed(Option.some({}))),
  ),
);
const decodeResponseEvent = Schema.decodeUnknownSync(
  Schema.Struct({
    type: label,
    item: Schema.optionalKey(Schema.Struct({ type: label })).pipe(
      Schema.catchDecoding(dropped),
    ),
  }).pipe(Schema.catchDecoding(() => Effect.succeed(Option.some({})))),
);

function jsonValue(text: string | null): unknown {
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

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

function modelLog(
  event: string,
  request: ModelRequestFields,
  fields: Record<string, unknown> = {},
): void {
  leafAgentLog(event, { ...request, ...fields });
}

function observeModelBody(
  body: ReadableStream<Uint8Array>,
  request: ModelRequestFields,
  started: number,
  status: number,
  upstreamRequestId: string | null,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  let bytes = 0;
  let firstByte = true;
  let firstOutput = true;

  const parser = createParser({
    onEvent({ data }) {
      if (!data || data === "[DONE]") return;
      const event = decodeResponseEvent(jsonValue(data));
      if (
        firstOutput &&
        event.type !== undefined &&
        !["response.created", "response.in_progress", "response.queued"].includes(
          event.type,
        )
      ) {
        modelLog("model_response_first_output", request, {
          durationMs: Date.now() - started,
          responseEvent: event.type,
          outputType: event.item?.type,
          upstreamRequestId,
        });
        firstOutput = false;
      }
    },
  });

  // A pull source rather than a TransformStream, so a cancel from Codex, such as the
  // container ending a turn whose stream went silent, reaches this observer and is
  // logged with the bytes received and how long the body had been quiet.
  const reader = body.getReader();
  let lastChunk = started;
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      // Cancelling the upstream reader ends a read still pending here, which is
      // the cancel's end, not the response's.
      if (cancelled) return;
      if (done) {
        if (firstOutput) {
          parser.feed(decoder.decode() + "\n\n");
        }
        modelLog("model_response_completed", request, {
          durationMs: Date.now() - started,
          status,
          bytes,
          upstreamRequestId,
        });
        controller.close();
        return;
      }
      lastChunk = Date.now();
      bytes += value.byteLength;
      if (firstByte) {
        modelLog("model_response_first_byte", request, {
          durationMs: lastChunk - started,
          status,
          upstreamRequestId,
        });
        firstByte = false;
      }
      if (firstOutput) {
        parser.feed(decoder.decode(value, { stream: true }));
      }
      controller.enqueue(value);
    },
    async cancel(reason) {
      cancelled = true;
      const now = Date.now();
      modelLog("model_response_cancelled", request, {
        durationMs: now - started,
        idleMs: now - lastChunk,
        status,
        bytes,
        upstreamRequestId,
      });
      await reader.cancel(reason);
    },
  });
}

// The container's only route out: Codex's Responses API request, with the dummy
// credential the container holds replaced by the Worker's key. Every other request to
// the host is refused before it leaves.
export async function proxyModelRequest(
  request: Request,
  env: Env,
  containerId: string,
): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "POST" || url.pathname !== "/v1/responses") {
    return new Response("blocked website agent request", { status: 403 });
  }
  const capacity = await env.SOURCE_AGENT_RATE_LIMITER.limit({
    key: `model:${containerId}`,
  });
  if (!capacity.success) {
    return new Response("website agent model limit reached", { status: 429 });
  }
  const started = Date.now();
  const modelRequest = modelRequestFields(request, containerId);
  modelLog("model_request_started", modelRequest);
  const headers = new Headers(request.headers);
  headers.set("Authorization", `Bearer ${env.OPENAI_API_KEY}`);
  let response: Response;
  try {
    response = await fetch(new Request(request, { headers }));
  } catch (error) {
    modelLog("model_request_failed", modelRequest, {
      durationMs: Date.now() - started,
      error: errorName(error),
    });
    throw error;
  }
  const upstreamRequestId = response.headers.get("x-request-id");
  modelLog("model_response_headers", modelRequest, {
    durationMs: Date.now() - started,
    status: response.status,
    upstreamRequestId,
  });
  if (response.body === null) {
    modelLog("model_response_completed", modelRequest, {
      durationMs: Date.now() - started,
      status: response.status,
      bytes: 0,
      upstreamRequestId,
    });
    return response;
  }
  return new Response(
    observeModelBody(
      response.body,
      modelRequest,
      started,
      response.status,
      upstreamRequestId,
    ),
    response,
  );
}
