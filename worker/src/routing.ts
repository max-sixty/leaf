/** Request routing for the public Leaf pages. */

import * as Hex from "effect/encoding/Hex";
import { IpNetwork, NetAddress } from "effect/net";
import { SAMPLE_POLICY, sampleCorsHeaders } from "../../server/serving/http-policy";
import { SAMPLE_OBJECT_ROUTE_RE } from "../../server/source/page-paths";
import type { PageRoute } from "../server/protocol";
import type { Env } from "./services";

export const SESSION_COOKIE = "__Host-leaf-page";
export const HTTP_SESSION_COOKIE = "leaf-page-local";
export const ACTIVE_COOKIE_PREFIX = "__Host-leaf-active";
export const HTTP_ACTIVE_COOKIE_PREFIX = "leaf-active-local";

const SESSION_ID = /^[0-9a-f]{32}$/;
const SCOPE = /^\d{1,4}(?:\.\d{1,4}){1,2}$/;

/** Where a release's files stand once this version isn't the one that holds them: its
 * version of the Worker in `releases.toml`, which `wrangler-deploy.sh` uploads by this
 * name. Null for what isn't a release's name, since a request says it, and leaf.page
 * serves as its own whatever the address answers. */
export function releaseOrigin(release: string): string | null {
  if (!/^[0-9a-f]{40,64}$/.test(release)) return null;
  return `https://r${release.slice(0, 32)}-leaf-website-releases.maxsixty.workers.dev`;
}

/** The release whose published document the browser was last given, if it says. */
export function givenRelease(cookie: string | null): string | null {
  return /(?:^|;\s*)leaf-release=([^;]+)/.exec(cookie ?? "")?.[1] ?? null;
}

export function releaseCookie(release: string, secure: boolean): string {
  return siteCookie(`leaf-release=${release}`, secure);
}

export function needsPageSlash(pathname: string, route: PageRoute): boolean {
  return route.inside === "" && pathname !== "/" && !pathname.endsWith("/");
}

export function isPrivatePageRequest(pathname: string): boolean {
  return pathname === "/_leaf" || pathname.includes("/_leaf/");
}

/** What a hosted live sample's address says: the root of the page it stands on, the path
 * beneath that, and the id of the session object that serves it. Null for any other. */
export function sampleTarget(
  pathname: string,
): { root: string; inside: string; objectId: string } | null {
  const match = SAMPLE_OBJECT_ROUTE_RE.exec(pathname);
  return match && { root: match[1] || "/", inside: match[2]!, objectId: match[3]! };
}

const SAMPLE_ANSWER = new Set([
  "accept-ranges",
  "cache-control",
  "content-length",
  "content-range",
  "content-security-policy",
  "content-type",
  "etag",
  "last-modified",
  "vary",
]);

/** A sample's own policy, and that only leaf.page's pages frame it. */
const FRAMED_POLICY = `${SAMPLE_POLICY}; frame-ancestors 'self'`;

/** Whether a page of leaf.page itself is opening a sample in its frame. */
const opensFrame = (headers: Headers): boolean =>
  headers.get("Sec-Fetch-Dest") === "iframe" &&
  headers.get("Sec-Fetch-Site") === "same-origin";

/** Whether a browser asks for a sample's address as a page to show, and no page of
 * leaf.page is opening it in a frame. A navigation made inside a sample, of a sample of
 * its own or of itself, comes from an origin that names no site, so it counts too. A
 * browser without `Sec-Fetch-*` headers says what it wants in `Accept`. */
export function showsSampleAlone(headers: Headers): boolean {
  const mode = headers.get("Sec-Fetch-Mode");
  return mode === null
    ? (headers.get("Accept") ?? "").includes("text/html")
    : mode === "navigate" && !opensFrame(headers);
}

/** What `showsSampleAlone` gets: words that lead to the page at `root`, and a script that,
 * in a frame whose outermost page is leaf.page's, reads the sample and shows it in their
 * place. A browser without `ancestorOrigins` keeps the words there. */
export const samplePlaceholder = (root: string): string =>
  '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width">' +
  "<title>leaf.page</title><script>" +
  "if ([...(location.ancestorOrigins ?? [])].at(-1) === new URL(location.href).origin) {" +
  "const { documentElement } = document;" +
  "documentElement.hidden = true;" +
  'fetch(location.href, { cache: "no-store" })' +
  ".then((answer) => answer.text())" +
  ".then((words) => { document.open(); document.write(words); document.close(); })" +
  ".catch(() => { documentElement.hidden = false; });" +
  "}</script>" +
  `<p>Open <a href="${root.replace(/\/?$/, "/")}" target="_blank">the page this sample belongs to</a>.`;

/** The headers of a sample's answer. A visitor's agent can change whatever its container
 * answers, so the Worker sets the policy itself and passes on only the container's
 * headers that describe the body, and Leaf's own. A browser holds an answer to every
 * policy it carries, so the container's can only add limits, as the bare `sandbox` on an
 * SVG does. */
export function sampleHeaders(requestHeaders: Headers, answered: Headers): Headers {
  const headers = new Headers({
    ...sampleCorsHeaders(requestHeaders),
    "Content-Security-Policy": opensFrame(requestHeaders)
      ? FRAMED_POLICY
      : SAMPLE_POLICY,
    "X-Content-Type-Options": "nosniff",
  });
  for (const [name, value] of answered)
    if (name.startsWith("leaf-") || SAMPLE_ANSWER.has(name))
      headers.append(name, value);
  return headers;
}

export const RECORD_SCOPE = "Leaf-Record-Scope";

/** Who a request with this `CF-Connecting-IP` came from, as the limits per source count
 * it: an IPv4 address, or the /64 network of an IPv6 one, since one machine can use every
 * address in its /64. Requests that name no address are one source together. */
export function sourceOf(address: string | null): string {
  if (!address?.includes(":")) return address ?? "unknown";
  const network = IpNetwork.fromAddressUnsafe(
    NetAddress.ipFromStringUnsafe(address),
    64,
  );
  return IpNetwork.format(network);
}

export function containerId(sessionId: string, scope: string): string {
  return `${scope}:${sessionId}`;
}

/** Ask a visitor's session object, naming the record scope its id begins with, so that
 * an object on a release with another scope can refuse (`VisitorSession`). */
export function askSession(
  env: Env,
  containerId: string,
  request: Request,
): Promise<Response> {
  const scoped = new Request(request);
  scoped.headers.set(RECORD_SCOPE, containerId.split(":", 1)[0]!);
  return env.PAGES.getByName(containerId).fetch(scoped);
}

export function sessionFromCookie(
  cookie: string | null,
  secure: boolean,
): string | null {
  if (cookie === null) return null;
  const expected = secure ? SESSION_COOKIE : HTTP_SESSION_COOKIE;
  for (const item of cookie.split(";")) {
    const [name, ...value] = item.trim().split("=");
    const candidate = value.join("=");
    if (name === expected && SESSION_ID.test(candidate)) return candidate;
  }
  return null;
}

/** The record scope (`SiteManifest`) at which this visitor made the page their own, or
 * null where they haven't. */
export function activeScope(
  cookie: string | null,
  secure: boolean,
  pageRoot: string,
): string | null {
  const prefix = secure ? ACTIVE_COOKIE_PREFIX : HTTP_ACTIVE_COOKIE_PREFIX;
  const marker = `${pageCookieName(prefix, pageRoot)}=`;
  const item = cookie?.split(";").find((each) => each.trim().startsWith(marker));
  const scope = item?.trim().slice(marker.length);
  return scope !== undefined && SCOPE.test(scope) ? scope : null;
}

function pageCookieName(prefix: string, pageRoot: string): string {
  // URI encoding preserves path identity. Parentheses are URI-safe but cookie-name
  // separators, so encode those too.
  const path = encodeURIComponent(pageRoot.slice(1))
    .replaceAll("(", "%28")
    .replaceAll(")", "%29");
  const suffix = pageRoot === "/" ? "root" : `page-${path}`;
  return `${prefix}-${suffix}`;
}

// The lowercase hex of `bytes`, which names a session minted from random bytes and a
// stored chunk by its digest.
export function hex(bytes: Uint8Array): string {
  return Hex.encode(bytes);
}

// A support handle, not a credential: project a random identity into a short numeric
// space without disclosing it. No server door accepts this handle as identity.
export function sessionReference(sessionId: string): string {
  return (BigInt(`0x${sessionId}`) % 1_000_000_000_000n).toString().padStart(12, "0");
}

const siteCookie = (pair: string, secure: boolean): string =>
  `${pair}; Path=/${secure ? "; Secure" : ""}; HttpOnly; SameSite=Lax`;

export function sessionCookie(sessionId: string, secure: boolean): string {
  const name = secure ? SESSION_COOKIE : HTTP_SESSION_COOKIE;
  return siteCookie(`${name}=${sessionId}`, secure);
}

/** How long a visitor's copy is kept after their last visit, in seconds. */
export const COPY_KEPT = 7 * 24 * 60 * 60;

/** The cookies that lead back to a visitor's own copy: their session, and the scope at
 * which they made this page, and each other one marked in the `held` Cookie header, their
 * own. Each answer from the copy renews them together, since one object holds all of the
 * visitor's pages, and they end before it does (`VisitorSession.alarm`), so no request names
 * a deleted copy. */
export function copyCookies(
  sessionId: string,
  secure: boolean,
  pageRoot: string,
  scope: string,
  held: string | null,
): string[] {
  const prefix = secure ? ACTIVE_COOKIE_PREFIX : HTTP_ACTIVE_COOKIE_PREFIX;
  const marks = (held ?? "")
    .split(";")
    .map((item) => item.trim())
    .filter((item) => item.startsWith(`${prefix}-`) && item.endsWith(`=${scope}`));
  const own = new Set([`${pageCookieName(prefix, pageRoot)}=${scope}`, ...marks]);
  return [
    sessionCookie(sessionId, secure),
    ...[...own].map((mark) => siteCookie(mark, secure)),
  ].map((cookie) => `${cookie}; Max-Age=${COPY_KEPT}`);
}

// The body as text, or null once it passes maxBytes, whether the client declared that
// length or streamed it without one. A request with no body reads as "".
export async function readBoundedText(
  request: Request | Response,
  maxBytes: number,
): Promise<string | null> {
  if (Number(request.headers.get("Content-Length")) > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let raw = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      // A cloned response shares its source: cancellation completes only when
      // the caller consumes the other branch. Release this reader without waiting.
      void reader.cancel().catch(() => {});
      return null;
    }
    raw += decoder.decode(value, { stream: true });
  }
  return raw + decoder.decode();
}

/** A text's JSON value, or undefined where it holds none. */
export function jsonValue(text: string | null): unknown {
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
