/* Shared FetchHttpClient transport layer and Web Request/Response bridge.
   Centralizes FetchHttpClient configuration (`TracerPropagationEnabled: false` so browser
   cross-origin preflights receive no unexpected `b3`/`traceparent` headers) and passes
   `RequestInit` options such as `keepalive` and `credentials` through Effect context. */
import {
  Effect,
  FetchHttpClient,
  Headers,
  HttpBody,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
  Layer,
  Option,
} from "/vendor/effect-ui.js";

/** Shared browser HTTP layer using `globalThis.fetch` (passed string URLs so page-level
 *  fetch wrappers inspect paths as with native `fetch`) without trace-header injection. */
export const leafHttpLayer = Layer.mergeAll(
  FetchHttpClient.layer,
  Layer.succeed(FetchHttpClient.Fetch, (input, init) =>
    globalThis.fetch(input instanceof URL ? input.href : input, init),
  ),
  Layer.succeed(HttpClient.TracerPropagationEnabled, false),
);

function buildHttpRequest(
  url: string,
  init: RequestInit = {},
): {
  request: HttpClientRequest.HttpClientRequest;
  fetchInit: RequestInit;
} {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new globalThis.Headers(init.headers);
  const record: Record<string, string> = {};
  headers.forEach((value, name) => {
    record[name] = value;
  });
  let body: HttpBody.HttpBody = HttpBody.empty;
  if (init.body !== undefined && init.body !== null) {
    if (init.body instanceof window.FormData) body = HttpBody.formData(init.body);
    else {
      const contentType =
        headers.get("content-type") ??
        (init.body instanceof window.Blob && init.body.type
          ? init.body.type
          : undefined);
      body = HttpBody.raw(init.body, contentType ? { contentType } : undefined);
    }
  }
  const request = HttpClientRequest.make(method as never)(url, {
    headers: Headers.fromRecordUnsafe(record),
    body,
  });
  const fetchInit: RequestInit = {
    ...(init.cache !== undefined && { cache: init.cache }),
    ...(init.credentials !== undefined && { credentials: init.credentials }),
    ...(init.integrity !== undefined && { integrity: init.integrity }),
    ...(init.keepalive !== undefined && { keepalive: init.keepalive }),
    ...(init.mode !== undefined && { mode: init.mode }),
    ...(init.redirect !== undefined && { redirect: init.redirect }),
    ...(init.referrer !== undefined && { referrer: init.referrer }),
    ...(init.referrerPolicy !== undefined && { referrerPolicy: init.referrerPolicy }),
  };
  return { request, fetchInit };
}

const toWebResponse = (response: HttpClientResponse.HttpClientResponse): Response =>
  Option.getOrUndefined(HttpClientResponse.toWeb(response)) ??
  new Response(null, {
    status: response.status,
    headers: new globalThis.Headers(response.headers),
  });

/** Execute an HTTP request using the active Effect `HttpClient`, forwarding `RequestInit`. */
export const executeHttp = (
  url: string,
  init: RequestInit = {},
): Effect.Effect<Response, unknown, HttpClient.HttpClient> => {
  const { request, fetchInit } = buildHttpRequest(url, init);
  const run = Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* client
      .execute(request)
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, fetchInit),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      );
    return toWebResponse(response);
  }).pipe(
    Effect.mapError((error) =>
      HttpClientError.isHttpClientError(error) &&
      "cause" in error.reason &&
      error.reason.cause !== undefined
        ? error.reason.cause
        : error,
    ),
  );
  const signal = init.signal;
  if (!signal) return run;
  return Effect.suspend(() => {
    if (signal.aborted)
      return Effect.fail(
        signal.reason ?? new DOMException("The operation was aborted.", "AbortError"),
      );
    const aborted = Effect.callback<never, unknown>((resume) => {
      const onAbort = () =>
        resume(
          Effect.fail(
            signal.reason ??
              new DOMException("The operation was aborted.", "AbortError"),
          ),
        );
      signal.addEventListener("abort", onAbort, { once: true });
      return Effect.sync(() => signal.removeEventListener("abort", onAbort));
    });
    return Effect.raceFirst(run, aborted);
  });
};
