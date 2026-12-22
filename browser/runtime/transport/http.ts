/* Shared FetchHttpClient transport layer and Web Request/Response bridge.
   Centralizes FetchHttpClient configuration (`TracerPropagationEnabled: false` so browser
   cross-origin preflights receive no unexpected `b3`/`traceparent` headers) and passes
   `RequestInit` options such as `keepalive` and `credentials` through Effect context.
   An answer the server holds open, such as the page's news, is read as a stream
   (`streamHttp`).

   Everything here asks the page's own server, and each request names the page the
   document is (`pageFetch`). A local server's port passes to another page's server once
   it stops, while a tab of the first page stays open, and only the name tells that
   server to refuse the tab rather than take its words or answer with its own
   (http.py, `_answer`). So lint refuses a plain `fetch` in the runtime
   (`browserGlobals`, eslint.config.mjs). */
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
  Stream,
} from "/vendor/effect-ui.js";
import { PAGE_SCOPE } from "../state/storage.js";

/** `fetch` from the page's server, naming the page (`Leaf-Page`). */
export const pageFetch = (
  input: RequestInfo,
  init?: RequestInit,
): Promise<Response> => {
  if (!PAGE_SCOPE) return globalThis.fetch(input, init);
  const headers = new window.Headers(init?.headers);
  headers.set("Leaf-Page", PAGE_SCOPE);
  return globalThis.fetch(input, { ...init, headers });
};

/** Shared browser HTTP layer using `pageFetch` (passed string URLs so page-level
 *  fetch wrappers inspect paths as with native `fetch`) without trace-header injection. */
export const leafHttpLayer = Layer.mergeAll(
  FetchHttpClient.layer,
  Layer.succeed(FetchHttpClient.Fetch, (input, init) =>
    pageFetch(input instanceof URL ? input.href : input, init),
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
    (init.body instanceof window.Blob && init.body.type ? init.body.type : undefined);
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

/** Execute an HTTP request using the active Effect `HttpClient`, forwarding `RequestInit`,
 *  and run `read` within one `HttpClient.withScope` lifetime so cancellation aborts
 *  in-flight response bodies as well as headers. */
export function executeHttp<A, E = unknown>(
  url: string,
  init: RequestInit,
  read: (response: Response) => Effect.Effect<A, E>,
): Effect.Effect<A, unknown, HttpClient.HttpClient> {
  const { request, fetchInit } = buildHttpRequest(url, init);
  return raceSignal(
    init.signal ?? undefined,
    Effect.scoped(
      Effect.gen(function* () {
        const client = HttpClient.withScope(yield* HttpClient.HttpClient);
        const response = yield* client
          .execute(request)
          .pipe(
            Effect.provideService(FetchHttpClient.RequestInit, fetchInit),
            Effect.provideService(HttpClient.TracerPropagationEnabled, false),
          );
        return yield* read(toWebResponse(response));
      }).pipe(Effect.mapError(unwrapClientError)),
    ),
  );
}

/** The body of an answer the server holds open, as it arrives. The request goes out when
 *  the stream is first pulled, `admit` reads the answer's head before any of its body
 *  and fails the stream with its own error where it refuses the answer, and ending the
 *  stream aborts the request (`HttpClient.withScope`).
 *
 *  The request bypasses the HTTP cache. Firefox holds a second request for an address
 *  until the cache entry the first request is writing completes, and a held answer
 *  never completes, so another tab of the page would hear nothing. */
export function streamHttp<E>(
  url: string,
  init: RequestInit,
  admit: (response: Response) => Effect.Effect<void, E>,
): Stream.Stream<Uint8Array, unknown, HttpClient.HttpClient> {
  const { request, fetchInit } = buildHttpRequest(url, { ...init, cache: "no-store" });
  // `Stream.unwrap` runs the request in the stream's scope, which `HttpClient.withScope`
  // ties the request's lifetime to.
  return Stream.unwrap(
    Effect.gen(function* () {
      const client = HttpClient.withScope(yield* HttpClient.HttpClient);
      const response = yield* client
        .execute(request)
        .pipe(
          Effect.provideService(FetchHttpClient.RequestInit, fetchInit),
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        );
      yield* admit(toWebResponse(response));
      return response.stream;
    }),
  ).pipe(Stream.mapError(unwrapClientError));
}
