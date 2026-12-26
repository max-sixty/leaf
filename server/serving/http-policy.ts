/**
 * Shared HTTP cache and sample-sandbox policy constants used by Leaf's local
 * server, hosted container server, and Cloudflare Worker edge.
 *
 * Intentionally dependency-free (no `effect`, `bun`, or `node:*` imports) so
 * the Worker edge bundle stays minimal.
 */

/** `Cache-Control` for documents and dynamic state responses. */
export const CACHE_CONTROL = "private, no-cache";

/** A sample keeps an origin of its own however it is opened. */
export const SAMPLE_POLICY =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox " +
  "allow-modals allow-downloads allow-pointer-lock";

type ReadableHeaders =
  | { readonly get: (name: string) => string | null }
  | Readonly<Record<string, string | undefined>>;

const hasHeaderGet = (
  headers: ReadableHeaders,
): headers is { readonly get: (name: string) => string | null } =>
  typeof headers["get"] === "function";

/** CORS headers allowing an opaque sample frame to read every HTTP result. */
export const sampleCorsHeaders = (
  requestHeaders: ReadableHeaders,
): Record<string, string> => {
  const requested = hasHeaderGet(requestHeaders)
    ? requestHeaders.get("Access-Control-Request-Headers")
    : requestHeaders["access-control-request-headers"];
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
    "Access-Control-Allow-Headers": requested ?? "*",
    "Access-Control-Expose-Headers": "*",
    "Referrer-Policy": "no-referrer",
  };
};
