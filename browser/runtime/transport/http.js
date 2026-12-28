/* Compiled from http.ts by build/typescript.mjs; edit that file. */ /* The runtime's requests: `fetch`, whose request ends with the scope that made it. An
   answer the server holds open, such as the page's news, is read as a stream
   (`streamHttp`).

   Everything here asks the page's own server, and each request names the page the
   document is (`pageFetch`). A local server's port passes to another page's server once
   it stops, while a tab of the first page stays open, and only the name tells that
   server to refuse the tab rather than take its words or answer with its own
   (server/serving/page-server.ts). So lint refuses a plain `fetch` in the runtime
   (`browserGlobals`, eslint.config.mjs). */
import { Effect, Schema, Stream } from "/vendor/effect-ui.js";
import { describeFailure } from "../lib/exception.js";
import { PAGE_SCOPE } from "../state/storage.js";

/** `fetch` from the page's server, naming the page (`Leaf-Page`). */
export const pageFetch = (
  input             ,
  init              ,
)                    => {
  if (!PAGE_SCOPE) return globalThis.fetch(input, init);
  const headers = new window.Headers(init?.headers);
  headers.set("Leaf-Page", PAGE_SCOPE);
  return globalThis.fetch(input, { ...init, headers });
};

/** A request that brought no whole answer, with what the browser threw as its `cause`,
 *  or one for a file the server doesn't serve (`readServed`). */
export class HttpError extends Schema.TaggedError


 ()("HttpError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Any),
}) {}

const lost = (cause         ) =>
  new HttpError({ message: describeFailure(cause), cause });

/** What `wait` brings of an answer, such as its body, failing with `HttpError` where it
 *  rejects. */
export const received =    (wait                  ) =>
  Effect.tryPromise({ try: wait, catch: lost });

// The request sent, and its answer's head. Closing the scope aborts the request, a body
// still arriving included.
const send = (url        , init             ) =>
  Effect.flatMap(Effect.abortSignal, (closed) =>
    received(() =>
      pageFetch(url, {
        ...init,
        signal: init.signal ? AbortSignal.any([init.signal, closed]) : closed,
      }),
    ),
  );

/** Sends a request and runs `read` on its answer. Interrupting either aborts the
 *  request, a body still arriving included. */
export const executeHttp =       (
  url        ,
  init             ,
  read                                             ,
)                                  =>
  Effect.scoped(Effect.flatMap(send(url, init), read));

/** What `read` makes of the file at `url`, failing where the server doesn't serve it. */
export const readServed =    (url        , read                                    ) =>
  executeHttp(url, {}, (response) =>
    response.ok
      ? received(() => read(response))
      : Effect.fail(new HttpError({ message: `${url}: HTTP ${response.status}` })),
  );

/** The body of an answer the server holds open, as it arrives. The request goes out when
 *  the stream is first pulled, `admit` reads the answer's head before any of its body
 *  and fails the stream with its own error where it refuses the answer, and ending the
 *  stream aborts the request.
 *
 *  The request bypasses the HTTP cache. Firefox holds a second request for an address
 *  until the cache entry the first request is writing completes, and a held answer
 *  never completes, so another tab of the page would hear nothing. */
export const streamHttp =    (
  url        ,
  init             ,
  admit                                                ,
)                                           =>
  // `Stream.unwrap` runs the request in the stream's scope.
  Stream.unwrap(
    Effect.gen(function* () {
      const response = yield* send(url, { ...init, cache: "no-store" });
      yield* admit(response);
      return Stream.fromReadableStream({
        evaluate: () => response.body ,
        onError: lost,
      });
    }),
  );
