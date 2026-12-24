/**
 * Direct streaming `HttpClient` over `node:http` / `node:https` that never
 * reads `HTTP_PROXY` / `http_proxy` / `ALL_PROXY`, so loopback requests
 * carrying local tokens (Antigravity language server, SandboxBridge) never
 * traverse a configured HTTP proxy.
 */
import * as http from "node:http";
import * as https from "node:https";
import { Effect, Layer, Stream } from "effect";
import {
  HttpClient,
  HttpClientError,
  type HttpClientRequest,
  HttpClientResponse,
} from "effect/http";

const textEncoder = new TextEncoder();

const encodeBody = (
  body: HttpClientRequest.HttpClientRequest["body"],
): Effect.Effect<Uint8Array | undefined, never> => {
  switch (body._tag) {
    case "Empty":
      return Effect.undefined;
    case "Uint8Array":
      return Effect.succeed(body.body);
    case "Stream":
      return Stream.runCollect(body.stream).pipe(
        Effect.map((chunks) => {
          let total = 0;
          for (const chunk of chunks) total += chunk.byteLength;
          const out = new Uint8Array(total);
          let offset = 0;
          for (const chunk of chunks) {
            out.set(chunk, offset);
            offset += chunk.byteLength;
          }
          return out;
        }),
        Effect.orElseSucceed(() => undefined),
      );
    default:
      return Effect.undefined;
  }
};

const directRequest = (
  request: HttpClientRequest.HttpClientRequest,
  url: URL,
  payload: Uint8Array | undefined,
): Effect.Effect<
  HttpClientResponse.HttpClientResponse,
  HttpClientError.HttpClientError
> =>
  Effect.callback<Response, HttpClientError.HttpClientError>((resume) => {
    const transport = url.protocol === "https:" ? https : http;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(request.headers)) {
      headers[k] = v;
    }
    if (payload !== undefined && !("content-length" in headers)) {
      headers["content-length"] = String(payload.byteLength);
    }

    let headersResolved = false;
    const req = transport.request(
      url,
      {
        method: request.method,
        headers,
      },
      (res) => {
        if (headersResolved) return;
        headersResolved = true;
        const responseHeaders = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (Array.isArray(value)) {
            for (const item of value) responseHeaders.append(key, item);
          } else if (value !== undefined) {
            responseHeaders.set(key, value);
          }
        }
        const noBody = res.statusCode === 204 || res.statusCode === 304;
        const body = noBody
          ? null
          : new ReadableStream<Uint8Array>({
              start(controller) {
                res.on("data", (chunk: Buffer | Uint8Array | string) => {
                  controller.enqueue(
                    typeof chunk === "string"
                      ? textEncoder.encode(chunk)
                      : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
                  );
                });
                res.on("end", () => {
                  controller.close();
                });
                res.on("error", (err) => {
                  controller.error(err);
                });
              },
              cancel() {
                res.destroy();
                req.destroy();
              },
            });
        resume(
          Effect.succeed(
            new Response(body, {
              status: res.statusCode ?? 200,
              statusText: res.statusMessage ?? "",
              headers: responseHeaders,
            }),
          ),
        );
      },
    );

    req.on("error", (cause) => {
      if (headersResolved) return;
      headersResolved = true;
      resume(
        Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({ request, cause }),
          }),
        ),
      );
    });

    if (payload !== undefined) {
      req.end(payload);
    } else {
      req.end();
    }

    return Effect.sync(() => {
      if (!headersResolved) {
        headersResolved = true;
        req.destroy();
      }
    });
  }).pipe(Effect.map((response) => HttpClientResponse.fromWeb(request, response)));

/**
 * `HttpClient` layer that connects directly without honoring `HTTP_PROXY` /
 * `http_proxy`, safe for local loopback services carrying bearer/CSRF tokens.
 */
export const DirectHttpClientLayer: Layer.Layer<HttpClient.HttpClient> = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const payload = yield* encodeBody(request.body);
      return yield* directRequest(request, url, payload);
    }),
  ),
);
