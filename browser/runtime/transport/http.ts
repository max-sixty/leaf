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
  const requestHeaders = Headers.fromInput(init.headers as Headers.Input);
  const contentType =
    requestHeaders["content-type"] ??
    (init.body instanceof window.Blob && init.body.type
      ? init.body.type
      : undefined);
  const body =
    init.body === undefined || init.body === null
      ? HttpBody.empty
      : HttpBody.raw(init.body, contentType ? { contentType } : undefined);
  const request = HttpClientRequest.make(method as never)(url, {
    headers: requestHeaders,
    body,
  });
  const {
    method: _method,
    headers: _headers,
    body: _body,
    signal: _signal,
    ...fetchInit
  } = init;
  return { request, fetchInit };
}

const toWebResponse = (response: HttpClientResponse.HttpClientResponse): Response =>
  Option.getOrThrowWith(
    HttpClientResponse.toWeb(response),
    () => new Error("Unexpected non-Web HTTP response"),
  );

const abortError = (signal: AbortSignal) =>
  signal.reason ?? new DOMException("The operation was aborted.", "AbortError");

const raceSignal = <A, E, R>(
  signal: AbortSignal | undefined,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, unknown, R> =>
  !signal
    ? effect
    : Effect.suspend(() => {
        if (signal.aborted) return Effect.fail(abortError(signal));
        const aborted = Effect.callback<never, unknown>((resume) => {
          const onAbort = () => resume(Effect.fail(abortError(signal)));
          signal.addEventListener("abort", onAbort, { once: true });
          return Effect.sync(() => signal.removeEventListener("abort", onAbort));
        });
        return Effect.raceFirst(effect, aborted);
      });

const unwrapClientError = (error: unknown) =>
  HttpClientError.isHttpClientError(error) &&
  "cause" in error.reason &&
  error.reason.cause !== undefined
    ? error.reason.cause
    : error;

/** Execute an HTTP request using the active Effect `HttpClient`, forwarding `RequestInit`.
 *  When `read` is supplied, headers and body read share a `HttpClient.withScope` lifetime
 *  so cancellation aborts an in-flight streaming body too. */
export function executeHttp(
  url: string,
  init?: RequestInit,
): Effect.Effect<Response, unknown, HttpClient.HttpClient>;
export function executeHttp<A, E = unknown>(
  url: string,
  init: RequestInit,
  read: (response: Response) => Effect.Effect<A, E>,
): Effect.Effect<A, unknown, HttpClient.HttpClient>;
export function executeHttp<A, E = unknown>(
  url: string,
  init: RequestInit = {},
  read?: (response: Response) => Effect.Effect<A, E>,
): Effect.Effect<Response | A, unknown, HttpClient.HttpClient> {
  const { request, fetchInit } = buildHttpRequest(url, init);
  const execute = <R = never>(
    client: HttpClient.HttpClient.With<HttpClientError.HttpClientError, R>,
  ) =>
    client
      .execute(request)
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, fetchInit),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      );
  const effect: Effect.Effect<Response | A, unknown, HttpClient.HttpClient> = read
    ? Effect.scoped(
        Effect.gen(function* () {
          const client = HttpClient.withScope(yield* HttpClient.HttpClient);
          const response = yield* execute(client);
          return yield* read(toWebResponse(response));
        }).pipe(Effect.mapError(unwrapClientError)),
      )
    : Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient;
        const response = yield* execute(client);
        return toWebResponse(response);
      }).pipe(Effect.mapError(unwrapClientError));
  return raceSignal(init.signal ?? undefined, effect);
}
