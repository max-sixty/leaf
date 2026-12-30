/* The runtime's HTTP client wrapper over Effect's `HttpClient`.

   Everything here asks the page's own server, and each request names the page the
   document is (`Leaf-Page`). A local server's port passes to another page's server once
   it stops, while a tab of the first page stays open, and only the name tells that
   server to refuse the tab rather than take its words or answer with its own
   (server/serving/page-server.ts). So lint refuses a plain `fetch` in the runtime
   (`browserGlobals`, eslint.config.mjs).

   Trace header propagation (`b3`, `traceparent`) is disabled so cross-origin and
   opaque-sample requests trigger no CORS preflight, and `HttpClient.withScope` ties
   every request — response bodies and held SSE streams included — to the caller's
   `Scope`. */
import {
  Effect,
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  type Scope,
} from "/vendor/effect-ui.js";
import { PAGE_SCOPE } from "../state/storage.js";

export type LeafHttp = HttpClient.HttpClient.With<
  HttpClientError.HttpClientError,
  Scope.Scope
>;

/** Wrap an `HttpClient` with `Leaf-Page`, disabled trace header propagation, and
 *  scoped request abortion. */
export const leafHttp = (client: HttpClient.HttpClient): LeafHttp =>
  client.pipe(
    HttpClient.mapRequest((request) =>
      PAGE_SCOPE
        ? HttpClientRequest.setHeader(request, "Leaf-Page", PAGE_SCOPE)
        : request,
    ),
    HttpClient.transformResponse(
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    ),
    HttpClient.withScope,
  );
