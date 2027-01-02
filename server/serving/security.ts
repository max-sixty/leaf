/**
 * HTTP request guards, pure IP/loopback classifiers, bounded body reading,
 * loopback proxy-header trust, handover-key cookie authentication, and
 * delivery headers.
 */
import { ByteSize, Bytes, Duration, Effect, Option, Result, Stream } from "effect";
import type { Cookies, Headers, HttpServerRequest } from "effect/http";
import { symbolMarkup } from "../../browser/runtime/shared/svg-shapes";
import { isLoopbackIp, timingSafeEqualString } from "../platform/util";
import { escapeHtml } from "../source/html";
import { sha256Hex } from "../storage/state-home";

export const MAX_BODY_SIZE = ByteSize.mebibytes(10);
export const MAX_POSTED_BYTES = ByteSize.toNumberUnsafe(MAX_BODY_SIZE);
/** The largest picture a page on the user's own machine takes, since a full-screen
 *  screenshot runs past `MAX_POSTED_BYTES`. That stays the limit on `leaf.page`, where
 *  anyone can upload. */
export const MAX_LOCAL_IMAGE_BYTES = ByteSize.toNumberUnsafe(ByteSize.mebibytes(50));
export const KEY_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

export const NO_KEY_MESSAGE = "open the link your agent gave you; it carries the key";
export const ANOTHER_PAGE_MESSAGE =
  "This port is serving another page; open your page's own link.";
export const READ_ONLY_MESSAGE = "the preview server is read-only";

export const NOT_JSON = "request body must be sent as application/json";
const tooLarge = (limit: number): string =>
  `exceeds the ${limit / (1024 * 1024)} MiB limit`;
export const BODY_TOO_LARGE = `request body ${tooLarge(MAX_POSTED_BYTES)}`;

/** Refuse missing or non-JSON `Content-Type` headers (CSRF preflight gate). */
export const requireJsonContentType = (
  contentType: string | undefined,
): Result.Result<void, string> => {
  const mediaType = (contentType ?? "").split(";", 1)[0]!.trim().toLowerCase();
  return mediaType === "application/json"
    ? Result.succeed(undefined)
    : Result.fail(NOT_JSON);
};

/**
 * Drain the request body stream while keeping at most `limit` bytes.
 * Returns `null` when the peer exceeded `limit` (draining the remainder so
 * keep-alive browsers receive the 400 refusal rather than a TCP reset).
 */
export const readBoundedBody = (
  request: HttpServerRequest.HttpServerRequest,
  limit: number = MAX_POSTED_BYTES,
): Effect.Effect<Uint8Array | null> =>
  Stream.runFold(
    request.stream,
    () => ({ chunks: [] as Array<Uint8Array>, total: 0, overflowed: false }),
    (acc, chunk) => {
      if (acc.overflowed) return acc;
      const nextTotal = acc.total + chunk.byteLength;
      if (nextTotal > limit) {
        acc.chunks.length = 0;
        acc.overflowed = true;
        return acc;
      }
      acc.chunks.push(chunk);
      acc.total = nextTotal;
      return acc;
    },
  ).pipe(
    Effect.map((acc) => (acc.overflowed ? null : Bytes.concat(acc.chunks))),
    Effect.orElseSucceed(() => new Uint8Array(0)),
  );

/** Read one uploaded raster image of at most `limit` bytes, or say why not. */
export const readUploadedImage = (
  request: HttpServerRequest.HttpServerRequest,
  limit: number,
): Effect.Effect<Result.Result<Uint8Array, string>> =>
  Effect.map(readBoundedBody(request, limit), (body) => {
    if (body === null) return Result.fail(`image ${tooLarge(limit)}`);
    if (body.byteLength === 0) return Result.fail("image body is empty");
    return Result.succeed(body);
  });

export const keyCookieName = (token: string): string =>
  `lf_key_${sha256Hex(token).slice(0, 32)}`;
const framedCookieName = (name: string): string => `${name}_framed`;

/** Whether a `Host` value, with or without its port, names the browser's own machine. */
const namesOwnMachine = (host: string): boolean => {
  if (host.length === 0 || /[\s/?#@\\]/.test(host)) return false;
  const hostname = URL.parse(`http://${host}`)?.hostname;
  if (hostname === undefined) return false;
  const name =
    hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;
  return name === "localhost" || isLoopbackIp(name);
};

/**
 * The cookies that hold the handover key in a browser. A frame another site opened needs
 * a partitioned one. So may a frame on the user's own machine, whose page can itself
 * stand in another site's, as Antigravity's sidecar does. Safari refuses that one, being
 * `Secure` over plain HTTP, so a frame in another local page, as Fleet's are, gets the
 * plain one too.
 */
export const keyCookies = (
  token: string,
  headers: Headers.Headers,
  scheme: string,
): ReadonlyArray<readonly [string, string, Cookies.Cookie["options"]]> => {
  const name = keyCookieName(token);
  const dest = headers["sec-fetch-dest"] ?? "";
  const framed = dest === "iframe" || dest === "frame";
  const loopback = namesOwnMachine(headers["host"] ?? "");
  const isHttps = scheme === "https";
  const shared = {
    path: "/",
    maxAge: Duration.seconds(KEY_COOKIE_MAX_AGE_SECONDS),
    httpOnly: true,
  };
  const plain = [
    `${isHttps ? "__Secure-" : ""}${name}`,
    token,
    { ...shared, sameSite: "lax", secure: isHttps },
  ] as const;
  const partitioned = [
    framedCookieName(name),
    token,
    { ...shared, sameSite: "none", secure: true, partitioned: true },
  ] as const;
  if (framed && headers["sec-fetch-site"] === "cross-site") return [partitioned];
  return framed && loopback ? [plain, partitioned] : [plain];
};

/** How a request presents the key: in its link, in the browser's cookie, or not at all. */
export const presentedKey = (
  token: string,
  queryToken: string,
  cookies: Readonly<Record<string, string>>,
): "link" | "cookie" | null => {
  if (queryToken.length > 0 && timingSafeEqualString(queryToken, token)) return "link";
  const name = keyCookieName(token);
  const held = [name, `__Secure-${name}`, framedCookieName(name)].some((candidate) => {
    const value = cookies[candidate];
    return value !== undefined && timingSafeEqualString(value, token);
  });
  return held ? "cookie" : null;
};

export interface EffectiveRequestOrigin {
  readonly scheme: string;
  readonly host: string;
  readonly forwardedPrefix: string;
  readonly peerIp: string;
  /** Whether the browser runs on this machine. A tunnel's connections come from loopback
   *  too, so the address the browser used has to name this machine as well. */
  readonly browserIsLocal: boolean;
}

/**
 * Resolve `X-Forwarded-Proto`, `X-Forwarded-Host`, and `X-Forwarded-Prefix`
 * only when the raw TCP peer is loopback.
 */
export const resolveEffectiveOrigin = (
  request: HttpServerRequest.HttpServerRequest,
): EffectiveRequestOrigin => {
  const peerIp = Option.getOrElse(request.remoteAddress, () => "");
  const peerIsLoopback = peerIp.length > 0 && isLoopbackIp(peerIp);
  let scheme = request.originalUrl.startsWith("https:") ? "https" : "http";
  let host = request.headers["host"] ?? "127.0.0.1";
  let forwardedPrefix = "";

  if (peerIsLoopback) {
    const rawProto = (request.headers["x-forwarded-proto"] ?? "")
      .split(",", 1)[0]!
      .trim()
      .toLowerCase();
    const rawHost = (request.headers["x-forwarded-host"] ?? "")
      .split(",", 1)[0]!
      .trim();
    const rawPrefix = (request.headers["x-forwarded-prefix"] ?? "")
      .split(",", 1)[0]!
      .trim()
      .replace(/\/+$/, "");

    if (rawProto === "http" || rawProto === "https") scheme = rawProto;
    if (rawHost.length > 0) host = rawHost;
    if (rawPrefix.startsWith("/") && !rawPrefix.startsWith("//")) {
      forwardedPrefix = rawPrefix;
    }
  }
  const browserIsLocal = peerIsLoopback && namesOwnMachine(host);
  return { scheme, host, forwardedPrefix, peerIp, browserIsLocal };
};

export const shouldCarryDeliveryHeaders = (pathName: string): boolean =>
  pathName === "/" ||
  pathName === "/registry.json" ||
  pathName.startsWith("/api/") ||
  pathName.startsWith("/versions/") ||
  pathName.startsWith("/revisions/");

const COPY_STYLE =
  "pre{position:relative}" +
  "pre button{position:absolute;top:4px;right:4px;box-sizing:border-box;width:24px;" +
  "height:24px;padding:0;display:grid;place-items:center;border-radius:6px;" +
  "border:1px solid color-mix(in srgb,CanvasText 25%,transparent);background:Canvas;" +
  "color:color-mix(in srgb,CanvasText 64%,Canvas);cursor:pointer;user-select:none}" +
  "pre button:hover{color:CanvasText}" +
  "pre svg{width:12px;fill:none;stroke:currentColor;stroke-width:1.6;" +
  "stroke-linecap:round;stroke-linejoin:round}" +
  "@media(hover:hover){pre:not(:hover,:has(:focus-visible)) button{opacity:0}}" +
  "@media(hover:none){pre{padding-right:2.25rem}}";

// The notice is served without the key, so its script loads no module: the server draws
// each symbol Copy shows, and the script only swaps them.
const COPY_SCRIPT = `
const symbols = ${JSON.stringify({
  copy: symbolMarkup("copy"),
  check: symbolMarkup("check"),
  cross: symbolMarkup("cross"),
})};
const button = document.querySelector("pre button");
const icon = button.firstElementChild;
const say = (symbol, words) => {
  icon.innerHTML = symbols[symbol];
  icon.setAttribute("data-lf-symbol", symbol);
  button.title = words;
};
let reset;
button.addEventListener("click", () => {
  getSelection().selectAllChildren(document.querySelector("pre code"));
  if (document.execCommand("copy")) {
    getSelection().removeAllRanges();
    say("check", "Code copied");
  } else say("cross", "Code not copied");
  clearTimeout(reset);
  reset = setTimeout(say, 1000, "copy", "Copy code");
});
say("copy", "Copy code");
`;

const noticeHtml = (heading: string, body: string, head = ""): string =>
  "<!doctype html><html lang=en><meta charset=utf-8>" +
  "<meta name=viewport content='width=device-width,initial-scale=1'>" +
  "<meta name=color-scheme content='light dark'>" +
  `<title>Leaf — ${heading.toLowerCase()}</title>${head}` +
  "<style>body{font:15px/1.5 system-ui,sans-serif;max-width:34rem;" +
  "margin:18vh auto;padding:0 1.25rem}" +
  "pre,code{font:13px/1.5 ui-monospace,Menlo,monospace}" +
  "pre{white-space:pre-wrap;overflow-wrap:anywhere;user-select:all;" +
  "padding:.75rem 1rem;border:1px solid color-mix(in srgb,currentColor 25%,transparent);" +
  `border-radius:6px}${COPY_STYLE}</style><h1>${heading}</h1>${body}\n`;

export const noKeyHtml = (options?: {
  readonly linkCommand?: string | undefined;
}): string => {
  const ask =
    options?.linkCommand !== undefined
      ? "Ask your agent, or run this on the machine Leaf runs on to print one:</p>" +
        `<pre><code>${escapeHtml(options.linkCommand, false)}</code>` +
        "<button type=button><svg viewBox='0 0 16 16' aria-hidden=true></svg>" +
        "</button></pre>" +
        `<script>${COPY_SCRIPT}</script>`
      : "Ask your agent.</p>";
  return noticeHtml(
    "Key required",
    `<p>To continue, ${NO_KEY_MESSAGE}.</p><p>No link? ${ask}`,
  );
};

/** For a browser at a page whose first save is still to come, or has an error. It asks
 *  again until there is a page to show. */
export const NOT_READY_HTML = noticeHtml(
  "Not ready yet",
  "<p>The agent hasn’t finished this page. It opens here once it’s ready.</p>",
  "<meta http-equiv=refresh content=2>",
);

/** For a browser at a page whose folder is gone. */
export const PAGE_DELETED_HTML = noticeHtml(
  "Page deleted",
  "<p>Its folder was deleted or moved.</p>",
);

/** For a browser that has the key, at an address that names another page. */
export const ANOTHER_PAGE_HTML = noticeHtml(
  "Another page",
  `<p>${ANOTHER_PAGE_MESSAGE}</p>`,
);
