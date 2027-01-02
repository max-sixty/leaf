import { describe, expect, it } from "vitest";

import {
  ACTIVE_COOKIE_PREFIX,
  HTTP_ACTIVE_COOKIE_PREFIX,
  HTTP_SESSION_COOKIE,
  SESSION_COOKIE,
  COPY_KEPT,
  copyCookies,
  activeScope,
  isPrivatePageRequest,
  needsPageSlash,
  hex,
  sessionCookie,
  sessionFromCookie,
  sourceOf,
} from "../src/routing";
import { pageRoute } from "../server/protocol";

const page = (kind: "product" | "example") => ({
  assets: `/_leaf-release/${"a".repeat(64)}/page`,
  description: "What a user does here.",
  directory: "page",
  image: "/media/0123456789abcdef.jpg",
  kind,
  layer: "layer",
  revisions: [],
  state: "/_leaf/state/page.json",
  states: { "1": "/_leaf/state/page.json" },
  title: "The page",
});
const pages = {
  "/": page("product"),
  "/examples": page("product"),
  "/extending": page("product"),
  "/examples/triage-board": page("example"),
};
const routes = {
  layer: ["runtime", "widgets", "vendor"],
  session: ["media", "revisions", "versions"],
  files: ["leaf.js", "theme.css", "shadow.css", "registry.json", "icon.svg"],
};
const manifest = {
  release: "a".repeat(64),
  scope: "60.1",
  routes,
  pages,
};
const route = (pathname: string) => pageRoute(pathname, manifest);

describe("website page routing", () => {
  it("reads which directories the session writes from the manifest", () => {
    const grown = {
      ...manifest,
      routes: { ...routes, session: [...routes.session, "drafts"] },
    };
    const at = (pathname: string) => pageRoute(pathname, grown);
    expect(at("/examples/drafts/d1.html")?.resource).toBe("session");
    expect(at("/examples/runtime/a.js")?.resource).toBe("asset");
  });

  it("uses the deepest page that owns the requested resource", () => {
    const nested = { ...manifest, pages: { ...pages, "/media": page("product") } };
    expect(pageRoute("/media/api/event", nested)?.root).toBe("/media");
    expect(pageRoute("/media/upload.png", nested)?.root).toBe("/");
  });

  it("sends product and concrete example routes to Leaf", () => {
    expect(route("/")?.resource).toBe("document");
    expect(route("/api/state")?.resource).toBe("api");
    expect(route("/examples/")?.resource).toBe("document");
    expect(route("/examples/api/state")?.resource).toBe("api");
    expect(route("/examples/triage-board/api/state")?.resource).toBe("api");
    expect(route("/examples/triage-board/runtime/host/state-feed.js")?.resource).toBe(
      "asset",
    );
    expect(route("/media/upload.png")?.resource).toBe("session");
    expect(route("/examples/triage-board/revisions/r3-aabbccdd.html")?.resource).toBe(
      "session",
    );
    expect(route("/examples/triage-board/versions/v3.html")?.resource).toBe("document");
    expect(route("/examples/triage-board/theme.css")?.resource).toBe("asset");
    expect(route("/examples/triage-board/shadow.css")?.resource).toBe("asset");
    expect(route("/examples.html")).toBeNull();
    // Only the namespace the manifest names: a page serves no instructions.
    expect(route("/examples/triage-board/instructions/author.md")).toBeNull();
    expect(route("/examples/missing/")).toBeNull();
    // A crawler reads these two off the asset binding; a page route would hand
    // each user a container session before it had seen a page.
    expect(route("/robots.txt")).toBeNull();
    expect(route("/sitemap.xml")).toBeNull();
    expect(needsPageSlash("/extending", route("/extending")!)).toBe(true);
    expect(
      needsPageSlash("/examples/triage-board/", route("/examples/triage-board/")!),
    ).toBe(false);
    expect(route("/examples/api/event")).toEqual({
      root: "/examples",
      inside: "api/event",
      resource: "api",
      ...pages["/examples"],
    });
    expect(route("/examples/triage-board/api/event")).toEqual({
      root: "/examples/triage-board",
      inside: "api/event",
      resource: "api",
      ...pages["/examples/triage-board"],
    });
    expect(isPrivatePageRequest("/_leaf/pages/index/index.html")).toBe(true);
    expect(isPrivatePageRequest("/examples/triage-board/_leaf/agent/fail")).toBe(true);
    expect(isPrivatePageRequest("/examples/triage-board/api/state")).toBe(false);
  });

  it("marks private state for only its page and record scope", () => {
    const root = "/examples/triage-board";
    const protocol = manifest.scope;
    for (const [cookie, secure, scope] of [
      [
        `${ACTIVE_COOKIE_PREFIX}-page-examples%2Ftriage-board=${protocol}`,
        true,
        protocol,
      ],
      [
        `${HTTP_ACTIVE_COOKIE_PREFIX}-page-examples%2Ftriage-board=${protocol}`,
        false,
        protocol,
      ],
      [
        `${HTTP_ACTIVE_COOKIE_PREFIX}-page-examples%2Ftriage-board=${protocol}`,
        true,
        null,
      ],
      [`${ACTIVE_COOKIE_PREFIX}-page-examples%2Ftriage-board=61.1`, true, "61.1"],
      [`${ACTIVE_COOKIE_PREFIX}-root=${protocol}`, true, null],
      [`${ACTIVE_COOKIE_PREFIX}=${protocol}`, true, null],
      [null, true, null],
    ] as const)
      expect(activeScope(cookie, secure, root)).toBe(scope);
    // A page's activation must not alias another path, including the root sentinel.
    const roots = ["/", "/root", "/examples/a_b", "/examples/a/b", "/examples/a%2Fb"];
    const id = "01".repeat(16);
    const marker = (selected: string, secure = true) =>
      copyCookies(id, secure, selected, protocol, null)[1]!;
    const kept = `HttpOnly; SameSite=Lax; Max-Age=${COPY_KEPT}`;
    expect(marker("/review(draft)")).toBe(
      `${ACTIVE_COOKIE_PREFIX}-page-review%28draft%29=${protocol}; Path=/; Secure; ${kept}`,
    );
    for (const selected of roots) {
      const cookie = marker(selected).split(";", 1)[0]!;
      for (const candidate of roots)
        expect(activeScope(cookie, true, candidate)).toBe(
          candidate === selected ? protocol : null,
        );
    }
    expect(marker(root)).toBe(
      `${ACTIVE_COOKIE_PREFIX}-page-examples%2Ftriage-board=${protocol}; Path=/; Secure; ${kept}`,
    );
    // One object holds all of a visitor's pages, so a visit to any of them renews each
    // one's marker, apart from those of another scope.
    const held = [
      `${HTTP_ACTIVE_COOKIE_PREFIX}-page-using=${protocol}`,
      `${HTTP_ACTIVE_COOKIE_PREFIX}-page-pages=1.1`,
      `${HTTP_ACTIVE_COOKIE_PREFIX}-root=${protocol}`,
    ].join("; ");
    expect(copyCookies(id, false, "/", protocol, held)).toEqual([
      `${HTTP_SESSION_COOKIE}=${id}; Path=/; ${kept}`,
      `${HTTP_ACTIVE_COOKIE_PREFIX}-root=${protocol}; Path=/; ${kept}`,
      `${HTTP_ACTIVE_COOKIE_PREFIX}-page-using=${protocol}; Path=/; ${kept}`,
    ]);
  });

  it("reuses only a well-formed opaque session cookie", () => {
    const id = "01".repeat(16);
    expect(sessionFromCookie(`theme=dark; ${SESSION_COOKIE}=${id}`, true)).toBe(id);
    expect(sessionFromCookie(`${HTTP_SESSION_COOKIE}=${id}`, false)).toBe(id);
    expect(
      sessionFromCookie(
        `${HTTP_SESSION_COOKIE}=${"02".repeat(16)}; ${SESSION_COOKIE}=${id}`,
        true,
      ),
    ).toBe(id);
    expect(sessionFromCookie(`${HTTP_SESSION_COOKIE}=${id}`, true)).toBe(null);
    expect(sessionFromCookie(`${SESSION_COOKIE}=not-a-session`, true)).toBe(null);
    expect(sessionFromCookie(null, true)).toBe(null);
  });

  it("mints transport-appropriate session cookies from 128 random bits", () => {
    const id = hex(Uint8Array.from({ length: 16 }, (_, index) => index));
    expect(id).toBe("000102030405060708090a0b0c0d0e0f");
    expect(sessionCookie(id, true)).toBe(
      `${SESSION_COOKIE}=${id}; Path=/; Secure; HttpOnly; SameSite=Lax`,
    );
    expect(sessionCookie(id, false)).toBe(
      `${HTTP_SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax`,
    );
  });

  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:db8:1:2::9", "2001:db8:1:2::/64"],
    [null, "unknown"],
  ])("counts %s as the source %s", (address, source) => {
    expect(sourceOf(address)).toBe(source);
  });
});
