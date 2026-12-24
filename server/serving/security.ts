/**
 * HTTP request guards, pure IP/loopback classifiers, bounded body reading,
 * loopback proxy-header trust, handover-key cookie authentication, and
 * delivery headers.
 */
import { Effect, Option, Predicate, Result, Stream } from "effect";
import type { Headers, HttpServerRequest } from "effect/http";
import { escapeHtml } from "../source/html";
import { decodeUtf8Strict } from "../source/urls";
import { sha256Hex } from "../storage/state-home";

const parseIpv4Octets = (
  value: string,
): readonly [number, number, number, number] | null => {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const nums: Array<number> = [];
  for (const part of parts) {
    if (!/^(?:0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!] as const;
};

const parseIpv6Groups = (value: string): ReadonlyArray<number> | null => {
  if (!value.includes(":")) return null;
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const parseSide = (
    side: string,
    allowIpv4Tail: boolean,
  ): Array<number> | null => {
    if (side === "") return [];
    const tokens = side.split(":");
    const out: Array<number> = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (allowIpv4Tail && i === tokens.length - 1 && tok.includes(".")) {
        const octets = parseIpv4Octets(tok);
        if (octets === null) return null;
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
        continue;
      }
      if (!/^[0-9a-fA-F]{1,4}$/.test(tok)) return null;
      out.push(Number.parseInt(tok, 16));
    }
    return out;
  };
  const left = parseSide(halves[0]!, halves.length === 1);
  if (left === null) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const right = parseSide(halves[1]!, true);
  if (right === null) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left,...Array.from({ length: missing }, () => 0),...right];
};

/** Whether `value` is an IPv4 or IPv6 literal. */
export const isIpAddress = (value: string): boolean =>
  parseIpv4Octets(value) !== null || parseIpv6Groups(value) !== null;

/**
 * Whether `host` is a numeric loopback IP address (`127.0.0.0/8`, `::1`, or
 * IPv4-mapped `::ffff:127.x.x.x` / `::ffff:7f00:1`). Hostnames like
 * `"localhost"` are not IP literals and return `false`.
 */
export const isLoopbackIp = (host: string): boolean => {
  const v4 = parseIpv4Octets(host);
  if (v4 !== null) return v4[0] === 127;
  const v6 = parseIpv6Groups(host);
  if (v6 === null) return false;
  if (v6.slice(0, 7).every((g) => g === 0) && v6[7] === 1) return true;
  if (v6.slice(0, 5).every((g) => g === 0) && v6[5] === 0xffff) {
    return (v6[6]! >> 8) === 127;
  }
  return false;
};

const MAX_POSTED_DEPTH = 64;
const MAX_POSTED_BYTES = 10 * 1024 * 1024;
export const KEY_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
export const STRICT_COOKIE_SUFFIX = "_strict";

export const NO_KEY_MESSAGE =
  "open the link your agent gave you; it carries the key";
export const ANOTHER_PAGE_MESSAGE =
  "This port is serving another page; open your page's own link.";
export const READ_ONLY_MESSAGE = "the preview server is read-only";

const TOO_DEEP = `request body nests deeper than ${MAX_POSTED_DEPTH} levels`;
const NOT_JSON = "request body must be sent as application/json";
const TOO_LARGE = `exceeds the ${MAX_POSTED_BYTES / (1024 * 1024)} MiB limit`;

export const SAMPLE_POLICY =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox " +
  "allow-modals allow-downloads allow-pointer-lock";

const textEncoder = new TextEncoder();

export const randomHex = (byteLength: number): string => {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
};

const timingSafeEqualUtf8 = (left: string, right: string): boolean => {
  const a = textEncoder.encode(left);
  const b = textEncoder.encode(right);
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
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
    Effect.map((acc) => {
      if (acc.overflowed) return null;
      const out = new Uint8Array(acc.total);
      let offset = 0;
      for (const chunk of acc.chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return out;
    }),
    Effect.orElseSucceed(() => new Uint8Array(0)),
  );

const nestsDeeperThan = (value: unknown, limit: number): boolean => {
  let level: Array<unknown> = [value];
  for (let depth = 0; depth < limit; depth++) {
    const next: Array<unknown> = [];
    for (const held of level) {
      if (Array.isArray(held)) {
        for (const item of held) next.push(item);
      } else if (Predicate.isObject(held)) {
        for (const item of Object.values(held)) next.push(item);
      }
    }
    level = next;
    if (level.length === 0) return false;
  }
  return level.some((held) => Array.isArray(held) || Predicate.isObject(held));
};

const containsNonFiniteNumber = (value: unknown): boolean => {
  const stack: Array<unknown> = [value];
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current === "number") {
      if (!Number.isFinite(current)) return true;
    } else if (Array.isArray(current)) {
      for (const item of current) stack.push(item);
    } else if (Predicate.isObject(current)) {
      for (const item of Object.values(current)) stack.push(item);
    }
  }
  return false;
};

/**
 * Decode one bounded JSON object body.
 */
export const parsePostedJson = (
  body: Uint8Array | null,
  contentType: string,
): Result.Result<Record<string, unknown>, string> => {
  const mediaType = (contentType.split(";", 1)[0] ?? "").trim().toLowerCase();
  if (mediaType !== "application/json") {
    return Result.fail(NOT_JSON);
  }
  if (body === null) {
    return Result.fail(`request body ${TOO_LARGE}`);
  }
  const decodedText = decodeUtf8Strict(body);
  if (Result.isFailure(decodedText)) {
    return Result.fail("invalid JSON");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodedText.success);
  } catch (error) {
    if (error instanceof RangeError) {
      return Result.fail(TOO_DEEP);
    }
    return Result.fail("invalid JSON");
  }
  if (nestsDeeperThan(parsed, MAX_POSTED_DEPTH)) {
    return Result.fail(TOO_DEEP);
  }
  if (containsNonFiniteNumber(parsed)) {
    return Result.fail("invalid JSON");
  }
  if (!Predicate.isObject(parsed) || Array.isArray(parsed)) {
    return Result.fail("request body must be a JSON object");
  }
  return Result.succeed(parsed);
};

/**
 * Validate one bounded uploaded raster image body.
 */
export const parseUploadedMedia = (
  body: Uint8Array | null,
): Result.Result<Uint8Array, string> => {
  if (body === null) return Result.fail(`image ${TOO_LARGE}`);
  if (body.byteLength === 0) return Result.fail("image body is empty");
  return Result.succeed(body);
};

export const keyCookieName = (token: string): string =>
  `lf_key_${sha256Hex(token).slice(0, 32)}`;

export interface KeyCookieSpec {
  readonly name: string;
  readonly value: string;
  readonly sameSite: "lax" | "strict" | "none";
  readonly secure: boolean;
  readonly partitioned: boolean;
}

/**
 * Compute the `Set-Cookie` policies that hold the handover key in a browser
 *.
 */
export const keyCookieSpecs = (
  token: string,
  headers: Headers.Headers,
  scheme: string,
): ReadonlyArray<KeyCookieSpec> => {
  const name = keyCookieName(token);
  const host = (headers["host"] ?? "").split(":", 1)[0]!.toLowerCase();
  const dest = headers["sec-fetch-dest"] ?? "";
  const framed = dest === "iframe" || dest === "frame";
  if (framed && (host === "127.0.0.1" || host === "localhost")) {
    return [
      {
        name,
        value: token,
        sameSite: "none",
        secure: true,
        partitioned: true,
      },
    ];
  }
  const isHttps = scheme === "https";
  const prefix = isHttps ? "__Secure-" : "";
  return [
    {
      name: `${prefix}${name}`,
      value: token,
      sameSite: "lax",
      secure: isHttps,
      partitioned: false,
    },
    {
      name: `${prefix}${name}${STRICT_COOKIE_SUFFIX}`,
      value: token,
      sameSite: "strict",
      secure: isHttps,
      partitioned: false,
    },
  ];
};

export const checkKeyAuthorization = (
  token: string,
  queryToken: string,
  cookies: Readonly<Record<string, string>>,
  countedCookie: string | null,
): { readonly authorized: boolean; readonly setCookie: boolean } => {
  if (queryToken.length > 0 && timingSafeEqualUtf8(queryToken, token)) {
    return { authorized: true, setCookie: true };
  }
  if (countedCookie === null) {
    return { authorized: false, setCookie: false };
  }
  for (const candidate of [countedCookie, `__Secure-${countedCookie}`]) {
    const presented = cookies[candidate];
    if (presented !== undefined && timingSafeEqualUtf8(presented, token)) {
      return { authorized: true, setCookie: false };
    }
  }
  return { authorized: false, setCookie: false };
};

export interface EffectiveRequestOrigin {
  readonly scheme: string;
  readonly host: string;
  readonly forwardedPrefix: string;
  readonly peerIp: string;
  readonly peerIsLoopback: boolean;
}

/**
 * Resolve `X-Forwarded-Proto`, `X-Forwarded-Host`, and `X-Forwarded-Prefix`
 * only when the raw TCP peer is loopback.
 */
export const resolveEffectiveOrigin = (
  request: HttpServerRequest.HttpServerRequest,
  fallbackHost: string,
): EffectiveRequestOrigin => {
  const peerIp = Option.getOrElse(request.remoteAddress, () => "127.0.0.1");
  const peerIsLoopback = isLoopbackIp(peerIp);
  let scheme = request.originalUrl.startsWith("https:") ? "https" : "http";
  let host = request.headers["host"] ?? fallbackHost;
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
  return { scheme, host, forwardedPrefix, peerIp, peerIsLoopback };
};

export const shouldCarryDeliveryHeaders = (pathName: string): boolean =>
  pathName === "/" ||
  pathName === "/registry.json" ||
  pathName.startsWith("/api/") ||
  pathName.startsWith("/versions/") ||
  pathName.startsWith("/revisions/");

export const sampleCorsHeaders = (
  requestHeaders: Headers.Headers,
): Readonly<Record<string, string>> => ({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    requestHeaders["access-control-request-headers"] ?? "*",
  "Access-Control-Expose-Headers": "*",
  "Referrer-Policy": "no-referrer",
});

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

const COPY_SCRIPT = `
const button = document.querySelector("pre button");
const icon = showAction(button, "copy");
const say = (symbol, words) => {
  setIcon(icon, symbol);
  button.title = words;
};
let reset;
button.addEventListener("click", () => {
  getSelection().selectAllChildren(document.querySelector("pre code"));
  if (document.execCommand("copy")) {
    getSelection().removeAllRanges();
    say("check", "Code copied");
  } else say("cross", "Unable to copy code");
  clearTimeout(reset);
  reset = setTimeout(say, 1000, "copy", "Copy code");
});
`;

export const noKeyHtml = (options?: {
  readonly linkCommand?: string | undefined;
  readonly iconPathsScript?: string | undefined;
}): string => {
  const ask =
    options?.linkCommand !== undefined && options.iconPathsScript !== undefined
      ? "Ask your agent, or run this on the machine Leaf runs on to print one:</p>" +
        `<pre><code>${escapeHtml(options.linkCommand, false)}</code>` +
        "<button type=button title='Copy code'></button></pre>" +
        `<script type=module>${options.iconPathsScript}${COPY_SCRIPT}</script>`
      : "Ask your agent.</p>";
  return (
    "<!doctype html><html lang=en><meta charset=utf-8>" +
    "<meta name=viewport content='width=device-width,initial-scale=1'>" +
    "<meta name=color-scheme content='light dark'>" +
    "<title>Leaf — key required</title>" +
    "<style>body{font:15px/1.5 system-ui,sans-serif;max-width:34rem;" +
    "margin:18vh auto;padding:0 1.25rem}" +
    "pre,code{font:13px/1.5 ui-monospace,Menlo,monospace}" +
    "pre{white-space:pre-wrap;overflow-wrap:anywhere;user-select:all;" +
    "padding:.75rem 1rem;border:1px solid color-mix(in srgb,currentColor 25%,transparent);" +
    `border-radius:6px}${COPY_STYLE}</style>` +
    `<h1>Key required</h1><p>To continue, ${NO_KEY_MESSAGE}.</p><p>No link? ${ask}\n`
  );
};
