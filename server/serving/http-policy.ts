/**
 * Shared HTTP cache, sample-sandbox policy, and byte-range parsing helpers used
 * by Leaf's local server, hosted container server, and Cloudflare Worker edge.
 *
 * Intentionally dependency-free (no `effect`, `bun`, or `node:*` imports) so
 * the Worker edge bundle stays minimal.
 */

/**
 * Every answer a Leaf server gives, on this machine or on leaf.page, may be stored by
 * the user's own browser but is asked for again before each reuse, unless its address
 * names its bytes (`IMMUTABLE_CACHE_CONTROL`). Document and state answers carry no
 * validator, so a load asks again and shows the page as it is now. While Chrome loads a
 * document from its history, as on restoring tabs or on Back without the back/forward
 * cache, it reuses stored answers without asking, so the page takes no state from a
 * stored document and asks for it `no-store` (`browser/runtime/host/state-feed.ts`):
 * else it would show answers as they stood at an earlier read. A document that may be
 * stored lets Chrome and WebKit keep the whole page in their back/forward cache, so
 * Back restores it at once, focus, selection and open disclosures included, and the
 * runtime catches up from there. Chrome drops a page whose document says `no-store`
 * once an answer to a fetch also says so or an HttpOnly cookie changes, as acting on a
 * leaf.page page does.
 *
 * The stored copy outlives the visit in the browser's disk cache. Locally it holds what
 * the page directory already holds in plain files, for the same user. On leaf.page it
 * holds a visitor's images, drafts and compared versions, and Back shows the page to
 * whoever next uses that browser profile. Answering `no-store` on leaf.page would keep
 * them out; the maintainer chose an instant Back over that.
 */
export const CACHE_CONTROL = "private, no-cache";

/** Private immutable cache header for local revision-addressed assets. */
export const IMMUTABLE_CACHE_CONTROL = "private, max-age=31536000, immutable";

/** Public immutable cache and CORS headers for release-addressed published assets. */
export const PUBLIC_IMMUTABLE_ASSET_HEADERS = {
  "Cache-Control": "public, max-age=31536000, immutable",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Expose-Headers": "*",
} as const;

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

export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Parse a single HTTP `Range: bytes=…` header against a `total`-byte resource.
 *
 * Returns a half-open `[start, end)` range, `"unsatisfiable"` when a valid
 * `bytes=` spec cannot be satisfied (answer `416` with `Content-Range: bytes *\/<total>`),
 * or `undefined` when the header is absent, non-byte, multi-range, or malformed
 * (answer `200` with the whole resource).
 */
export const parseByteRange = (
  header: string | null | undefined,
  total: number,
): ByteRange | "unsatisfiable" | undefined => {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (match === null) return undefined;
  const [, first = "", last = ""] = match;
  if (first === "" && last === "") return undefined;
  if (total <= 0) return "unsatisfiable";
  const start = first === "" ? Math.max(0, total - Number(last)) : Number(first);
  const end = first === "" || last === "" ? total : Math.min(total, Number(last) + 1);
  return start < end ? { start, end } : "unsatisfiable";
};
