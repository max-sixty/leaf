/** Request routing for the public Leaf pages. */

import type { Env } from "./index";

export const SESSION_COOKIE = "__Host-leaf-page";
export const HTTP_SESSION_COOKIE = "leaf-page-local";
export const ACTIVE_COOKIE_PREFIX = "__Host-leaf-active";
export const HTTP_ACTIVE_COOKIE_PREFIX = "leaf-active-local";

const SESSION_ID = /^[0-9a-f]{32}$/;
const SCOPE = /^\d{1,4}\.\d{1,4}$/;
const SAMPLE_ROUTE = /^api\/samples\/[a-f0-9]{32}~([a-f0-9]{64})(?:\/|$)/;

// The manifest `leaf-dev site build` writes beside the assets (`dev/leaf_dev/commands/site/_build.py`), which
// ships in the same release as this Worker. The build constructs each field: the asset
// path from the release, the state from the page's current revision, the image from a
// media file `check_links` proves resolves, and the title and description from the
// page's head, which the build refuses without them. The fields the container alone
// reads, such as each page's build directory, are left out.
export interface SitePage {
  /** `/_leaf-release/{release}/{key}`. */
  assets: string;
  description: string;
  /** The card image a shared link unfurls into: a path on this site, which the
   * container's page head joins to the origin. */
  image: string;
  kind: "product" | "example";
  layer: string;
  /** The current revision's entry in `states`. */
  state: string;
  /** Each revision's published projection, keyed by revision number. A request may
   * name a revision the page lacks. */
  states: Partial<Record<string, string>>;
  title: string;
}

// A page's URL namespace beneath its root, by kind: its browser layer's directories,
// the directories its session writes, and the layer's top files (`schema.BROWSER_DIRS`,
// `SESSION_ROUTE_DIRS`, `LAYER_TOP_FILES`). The API directory is the page server's
// protocol prefix, fixed with the endpoints under it that this Worker handles by name.
const API_DIR = "api";
const VERSIONS_DIR = "versions";
interface PageRoutes {
  layer: string[];
  session: string[];
  files: string[];
}

export interface SiteManifest {
  release: string;
  /** What a visitor's record is readable by: the page protocol this release's Leaf serves
   * and writes (`kernel_protocol`), and the store's own format for the tables holding it
   * (`store-format.json`). Each scope has its own durable record and container, so a
   * deploy that keeps both keeps a visitor's page, and one that moves either starts them
   * on the published page. Container replacement keeps the same record. */
  scope: string;
  /** The `format` of the drafts record this release's Leaf keeps (`DRAFTS` in
   * `src/leaf/serving/drafts.py`), which keys a page's drafts store (`storage.ts`). */
  drafts_format: string;
  routes: PageRoutes;
  /** Keyed by public root: `/` or `/segment(/segment)*`. */
  pages: Record<string, SitePage>;
  /** The directory of the assets that holds the release this one replaces, laid out as
   * this one is (`leaf-dev site carry`). */
  carried?: string;
}

export type PageRoute = SitePage & {
  root: string;
  inside: string;
  /** A document (the live page or a stamped version) can differ between sessions
   * at the same address. A session file may exist in the container after a
   * static miss. */
  resource: "document" | "api" | "session" | "asset";
};

const within = (dirs: string[], inside: string): boolean =>
  dirs.some((dir) => inside === dir || inside.startsWith(`${dir}/`));

function pageResource(
  routes: PageRoutes,
  inside: string,
): PageRoute["resource"] | null {
  if (within([API_DIR], inside)) return "api";
  const session = within(routes.session, inside);
  if (!session && !routes.files.includes(inside) && !within(routes.layer, inside))
    return null;
  if (inside.startsWith(`${VERSIONS_DIR}/`)) return "document";
  return session ? "session" : "asset";
}

export function releaseAssetRoute(
  pathname: string,
  { pages, routes }: SiteManifest,
): { page: SitePage; pathname: string } | null {
  for (const [root, page] of Object.entries(pages)) {
    if (!pathname.startsWith(`${page.assets}/`)) continue;
    const inside = pathname.slice(page.assets.length + 1);
    const resource = pageResource(routes, inside);
    if (resource === null || resource === "api") return null;
    const publicRoot = root === "/" ? "" : root;
    return {
      page,
      pathname: `${publicRoot}/${inside}`,
    };
  }
  return null;
}

/** The public root of the page a release-addressed file belongs to, whether or not this
 * version holds the release, or null for any other address. */
export function releasedPageRoot(pathname: string): string | null {
  const key = /^\/_leaf-release\/[^/]+\/([^/]+)\//.exec(pathname)?.[1];
  if (key === undefined) return null;
  return key === "root" ? "/" : `/${key.replaceAll("--", "/")}`;
}

export function pageRoute(
  pathname: string,
  { pages, routes }: SiteManifest,
): PageRoute | null {
  let match: PageRoute | null = null;
  for (const root of Object.keys(pages)) {
    if (match && root.length <= match.root.length) continue;
    const prefix = root === "/" ? "" : root;
    if (pathname !== root && !pathname.startsWith(`${prefix}/`)) continue;
    const inside = pathname.slice(prefix.length + 1);
    const resource = inside ? pageResource(routes, inside) : "document";
    if (resource) match = { ...pages[root], root, inside, resource };
  }
  return match;
}

export function needsPageSlash(pathname: string, route: PageRoute): boolean {
  return route.inside === "" && pathname !== "/" && !pathname.endsWith("/");
}

export function isPrivatePageRequest(pathname: string): boolean {
  return pathname === "/_leaf" || pathname.includes("/_leaf/");
}

/** Durable Object ID carried in a hosted live-sample route, or null. */
export function sampleObjectId(inside: string): string | null {
  return SAMPLE_ROUTE.exec(inside)?.[1] ?? null;
}

/** `SAMPLE_POLICY` in `src/leaf/serving/http_security.py`: a sample keeps an origin of
 * its own however it is opened. */
export const SAMPLE_POLICY =
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox " +
  "allow-modals allow-downloads allow-pointer-lock";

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

/** The headers of a sample's answer. A visitor's agent can change whatever its container
 * answers, and anyone can open the sample's address, so the Worker sets the policy itself
 * and passes on only the container's headers that describe the body, and Leaf's own. A
 * browser holds an answer to every policy it carries, so the container's can only add
 * limits, as the bare `sandbox` on an SVG does. */
export function sampleHeaders(requestHeaders: Headers, answered: Headers): Headers {
  const headers = new Headers({
    ...sampleCorsHeaders(requestHeaders),
    "Content-Security-Policy": SAMPLE_POLICY,
    "X-Content-Type-Options": "nosniff",
  });
  for (const [name, value] of answered)
    if (name.startsWith("leaf-") || SAMPLE_ANSWER.has(name))
      headers.append(name, value);
  return headers;
}

/** CORS headers allowing an opaque sample frame to read every HTTP result
 * (`sample_cors_headers` in `src/leaf/serving/http_security.py`). */
export function sampleCorsHeaders(requestHeaders: Headers): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
    "Access-Control-Allow-Headers":
      requestHeaders.get("Access-Control-Request-Headers") ?? "*",
    "Access-Control-Expose-Headers": "*",
    "Referrer-Policy": "no-referrer",
  };
}

export const RECORD_SCOPE = "Leaf-Record-Scope";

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
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// A support handle, not a credential: project a random identity into a short numeric
// space without disclosing it. No server door accepts this handle as identity.
export function sessionReference(sessionId: string): string {
  return (BigInt(`0x${sessionId}`) % 1_000_000_000_000n).toString().padStart(12, "0");
}

export function sessionCookie(sessionId: string, secure: boolean): string {
  const name = secure ? SESSION_COOKIE : HTTP_SESSION_COOKIE;
  const security = secure ? "; Secure" : "";
  return `${name}=${sessionId}; Path=/${security}; HttpOnly; SameSite=Lax`;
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
  const security = secure ? "; Secure" : "";
  const marks = (held ?? "")
    .split(";")
    .map((item) => item.trim())
    .filter((item) => item.startsWith(`${prefix}-`) && item.endsWith(`=${scope}`));
  const own = new Set([`${pageCookieName(prefix, pageRoot)}=${scope}`, ...marks]);
  return [
    sessionCookie(sessionId, secure),
    ...[...own].map((mark) => `${mark}; Path=/${security}; HttpOnly; SameSite=Lax`),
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
