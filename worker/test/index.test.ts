import type { ServedState } from "../../browser/types/contract.js";
import { ReadableStream } from "node:stream/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sqliteStorage } from "./sqlite";
import { readTar } from "./tar";

const forwardedContainerFetch = vi.hoisted(() =>
  vi.fn(async (_request: Request) => new Response("container")),
);
// The session object an edge request reaches by its name, and what keeps the container
// of the one an outbound request comes from running.
const getByName = vi.hoisted(() => vi.fn());
const stay = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
  WorkerEntrypoint: class {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

import { SAMPLE_POLICY } from "../../server/serving/http-policy";
import { HOSTED_MODEL, RATE_LIMITED } from "../server/constants";
import worker, {
  ContainerSlots,
  SessionOutbound,
  VisitorSession,
  type Env,
  type StoreCall,
} from "../src/index";
import { COPY_KEPT, copyCookies, sessionReference } from "../src/routing";
import { STORE_FORMAT, sha256Hex } from "../src/storage";

// What `leaf-website-releases` keeps, by address, which is all the Worker finds there.
const kept = new Map<string, (request: Request) => Promise<Response>>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (request: Request) =>
        kept.get(new URL(request.url).hostname)?.(request) ??
        new Response("not found", { status: 404 }),
    ),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function executionContext(waitUntil = vi.fn()): ExecutionContext {
  return { waitUntil } as unknown as ExecutionContext;
}

const RELEASE = "a".repeat(64);
const PROTOCOL = 60;
const SCOPE = `${PROTOCOL}.${STORE_FORMAT}`;
const LAYER = "edge-layer";
const MANIFEST = {
  release: RELEASE,
  scope: SCOPE,
  routes: {
    layer: ["runtime", "widgets", "vendor"],
    session: ["media", "revisions", "versions"],
    files: ["leaf.js", "theme.css", "shadow.css", "registry.json", "icon.svg"],
  },
  pages: {
    "/": {
      assets: `/_leaf-release/${RELEASE}/root`,
      description: "The leaf page.",
      directory: "_leaf/pages/index",
      image: "/media/0000000000000001.png",
      kind: "product",
      layer: LAYER,
      revisions: [],
      state: "/_leaf/state/root.json",
      states: { "1": "/_leaf/state/root.json" },
      title: "leaf",
    },
    "/examples": {
      assets: `/_leaf-release/${RELEASE}/examples`,
      description: "The leaf examples page.",
      directory: "_leaf/pages/examples",
      image: "/media/0000000000000002.png",
      kind: "product",
      layer: LAYER,
      revisions: [],
      state: "/_leaf/state/examples.json",
      states: { "1": "/_leaf/state/examples.json" },
      title: "leaf examples",
    },
    "/examples/triage-board": {
      assets: `/_leaf-release/${RELEASE}/examples--triage-board`,
      description: "The Release triage page.",
      directory: "examples/triage-board",
      image: "/examples/media/0000000000000003.jpg",
      kind: "example",
      layer: LAYER,
      revisions: [],
      state: "/_leaf/state/examples--triage-board--r2.json",
      states: {
        "1": "/_leaf/state/examples--triage-board--r1.json",
        "2": "/_leaf/state/examples--triage-board--r2.json",
      },
      title: "Release triage",
    },
    "/how-it-works": {
      assets: `/_leaf-release/${RELEASE}/how-it-works`,
      description: "The how leaf works page.",
      directory: "_leaf/pages/how-it-works",
      image: "/media/0000000000000004.png",
      kind: "product",
      layer: LAYER,
      revisions: [],
      state: "/_leaf/state/how-it-works.json",
      states: { "1": "/_leaf/state/how-it-works.json" },
      title: "how leaf works",
    },
    "/extending": {
      assets: `/_leaf-release/${RELEASE}/extending`,
      description: "The extending leaf page.",
      directory: "_leaf/pages/extending",
      image: "/media/0000000000000005.png",
      kind: "product",
      layer: LAYER,
      revisions: [],
      state: "/_leaf/state/extending.json",
      states: { "1": "/_leaf/state/extending.json" },
      title: "Extending Leaf",
    },
    "/using": {
      assets: `/_leaf-release/${RELEASE}/using`,
      description: "Working on a Leaf page.",
      directory: "_leaf/pages/using",
      image: "/media/0000000000000006.png",
      kind: "product",
      layer: LAYER,
      revisions: [],
      state: "/_leaf/state/using.json",
      states: { "1": "/_leaf/state/using.json" },
      title: "Using a Leaf page",
    },
    "/pages": {
      assets: `/_leaf-release/${RELEASE}/pages`,
      description: "Writing a Leaf page.",
      directory: "_leaf/pages/pages",
      image: "/media/0000000000000007.png",
      kind: "product",
      layer: LAYER,
      revisions: [],
      state: "/_leaf/state/pages.json",
      states: { "1": "/_leaf/state/pages.json" },
      title: "Writing a Leaf page",
    },
  },
};

// What the build publishes as a page's reading (`initial_state`), as the edge's
// published states hold it.
const PUBLISHED_READING = {
  reading: "published",
  data: {
    version: "v1",
    sources: { notes: { contract: "text", value: "Published </script>" } },
  },
  layer: { identity: LAYER },
  publication: { agent: "Agent" },
  now: "2000-01-01T00:00:00Z",
  taken: 0,
};

type CarriedAnswer = {
  status: number;
  headers: Record<string, string>;
  body: ServedState;
};

// An author's own element spelled as the one Leaf writes in the head, and no JSON.
const AUTHORED_ANSWER =
  '<script type="application/json" data-lf-initial-state data-lf-runtime>{ mine</script>';

// A document as the container composes it, carrying `answer` as the tab's first state
// answer.
function servedDocument(answer: unknown, headers: Record<string, string> = {}) {
  const json = JSON.stringify(answer).replaceAll("<", "\\u003c");
  return new Response(
    "<!doctype html><html><head>" +
      `<script type="application/json" data-lf-initial-state data-lf-runtime>${json}</script>` +
      `</head><body><template id="lf-source">${AUTHORED_ANSWER}</template></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", ...headers } },
  );
}

// The first state answer a served document carries, as the runtime reads it
// (`documentRead` in `runtime/host/state-feed.js`).
async function carriedAnswer(document: Response): Promise<CarriedAnswer> {
  const html = await document.text();
  const element =
    /<script type="application\/json" data-lf-initial-state data-lf-runtime>(.*?)<\/script>/su.exec(
      html,
    );
  expect(element).not.toBeNull();
  return JSON.parse(element![1]!) as CarriedAnswer;
}

// The headers of a state answer that the runtime reads (`admitResponse`), by their
// lowercase names, as a document's answer carries them.
function leafHeaders(response: Response): Record<string, string> {
  return Object.fromEntries(
    [...response.headers].filter(([name]) => name.startsWith("leaf-")),
  );
}

// A reading less its delivery dates, which each delivery stamps anew.
function undated({ now: _now, taken: _taken, ...reading }: ServedState) {
  return reading;
}

// Dates stamped at the delivery that began at `requested`.
function expectDelivered(reading: ServedState, requested: number) {
  expect(Date.parse(reading.now)).toBeGreaterThanOrEqual(requested);
  expect(Date.parse(reading.now)).toBe(reading.taken * 1000);
}

const activeMarker = (root: string, scope = SCOPE) =>
  copyCookies("0".repeat(32), true, root, scope, null)[1]!.split(";", 1)[0]!;
const containerId = (sessionId: string) => `${SCOPE}:${sessionId}`;

// The object that holds the site's slots.
const slotsBinding = (slots: Pick<ContainerSlots, "take" | "renew" | "release">) =>
  ({
    getByName: () => ({
      take: async (session: string, source: string) => slots.take(session, source),
      renew: async (session: string) => slots.renew(session),
      release: async (session: string) => slots.release(session),
    }),
  }) as unknown as Env["SLOTS"];

function environment(overrides: Partial<Env> = {}): Env {
  const allow = { limit: vi.fn(async () => ({ success: true })) } as RateLimit;
  const suppliedAssets = overrides.ASSETS;
  const rest = { ...overrides };
  delete rest.ASSETS;
  delete rest.PAGES;
  const fetch = vi.fn(async (request: Request) => {
    const pathname = new URL(request.url).pathname;
    if (pathname === "/_leaf/site.json") return Response.json(MANIFEST);
    if (pathname.startsWith("/_leaf/state/")) return Response.json(PUBLISHED_READING);
    return suppliedAssets?.fetch(request) ?? new Response("not found", { status: 404 });
  });
  return {
    ASSETS: { fetch } as unknown as Fetcher,
    PAGES: {
      getByName,
      idFromString: (id: string) => id,
      get: () => ({ stay }),
      ...overrides.PAGES,
    } as unknown as Env["PAGES"],
    SLOTS: slotsBinding({ take: () => true, renew: () => true, release: () => {} }),
    WEBSITE_EVENTS: { writeDataPoint: vi.fn() },
    SOURCE_AGENT_RATE_LIMITER: allow,
    MODEL_RATE_LIMITER: allow,
    OPENAI_API_KEY: "test-key",
    ...rest,
  };
}

describe("product-site delivery", () => {
  it("retries the site manifest after a transient asset failure", async () => {
    const env = environment();
    vi.mocked(env.ASSETS.fetch).mockResolvedValueOnce(
      new Response("unavailable", { status: 503 }),
    );

    await expect(
      worker.fetch(new Request("https://leaf.page/"), env, executionContext()),
    ).rejects.toThrow("site manifest returned 503");
    const response = await worker.fetch(
      new Request("https://leaf.page/"),
      env,
      executionContext(),
    );

    expect(response.status).toBe(404);
    expect(env.ASSETS.fetch).toHaveBeenCalledTimes(3);
  });

  it("routes opaque samples to their allocation's exact container without cookies or agent work", async () => {
    const sessionId = "03".repeat(16);
    const sampleId = "04".repeat(16);
    const objectId = "06".repeat(32);
    const allocated = `/examples/triage-board/api/samples/${sampleId}/`;
    const sample = `/examples/triage-board/api/samples/${sampleId}~${objectId}`;
    const id = { toString: () => objectId } as DurableObjectId;
    const allocationFetch = vi.fn(async () =>
      Response.json(
        { url: allocated, page: `/api/samples/${sampleId}` },
        { headers: { "Leaf-Session": "active" } },
      ),
    );
    getByName.mockReturnValue({ fetch: allocationFetch } as never);
    const containerFetch = vi.fn(async (request: Request) => {
      if (
        request.method === "POST" &&
        new URL(request.url).pathname.endsWith("/api/samples")
      )
        return Response.json(
          {
            url: `${new URL(request.url).pathname}/${"07".repeat(16)}/`,
            page: `/api/samples/${sampleId}~${objectId}/api/samples/${"07".repeat(16)}`,
          },
          {
            headers: { "Access-Control-Allow-Origin": "*" },
          },
        );
      if (request.method === "OPTIONS")
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "*",
          },
        });
      return Response.json(
        { ok: true },
        {
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Clear-Site-Data": '"cookies"',
            "Content-Security-Policy": "sandbox",
            ETag: '"1"',
            "Leaf-Session": "active",
            "Leaf-Release": "c".repeat(64),
            "Leaf-Layer": "container-layer",
            Refresh: "0; url=https://example.com/",
            "Service-Worker-Allowed": "/",
            "Set-Cookie": "parent-cookie-must-not-reach-the-child=1",
          },
        },
      );
    });
    const pages = {
      idFromName: vi.fn(() => id),
      idFromString: vi.fn((_value: string) => id),
      get: vi.fn((_id: DurableObjectId) => ({ fetch: containerFetch })),
    };
    const env = environment({ PAGES: pages as unknown as Env["PAGES"] });
    const waitUntil = vi.fn();
    const ctx = executionContext(waitUntil);
    const allocation = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/samples", {
        method: "POST",
        headers: { Cookie: `__Host-leaf-page=${sessionId}` },
        body: JSON.stringify({ template: "practice" }),
      }),
      env,
      ctx,
    );
    expect(allocation.headers.get("Leaf-Release")).toBe(RELEASE);
    // The page showing the sample stays the published one.
    expect(allocation.headers.get("Leaf-Session")).toBeNull();
    expect(allocation.headers.get("Set-Cookie")).toBeNull();
    expect(await allocation.json()).toEqual({
      url: `${sample}/`,
      page: `/api/samples/${sampleId}~${objectId}`,
    });
    expect(pages.idFromName).toHaveBeenCalledExactlyOnceWith(containerId(sessionId));

    const paths = [
      ["GET", `${sample}/`],
      ["POST", `${sample}/api/interaction`],
      ["GET", `${sample}/revisions/r1-0123456789abcdef/leaf.js`],
      ["GET", `${sample}/api/state`],
      ["POST", `${sample}/api/event`],
      ["POST", `${sample}/api/release`],
      ["OPTIONS", `${sample}/api/event`],
      ["POST", `${sample}/api/samples`],
      ["GET", `${sample}/api/samples/${"07".repeat(16)}/api/state`],
    ] as const;
    for (const [method, path] of paths) {
      // A different browser's optional cookie must not reassign the capability.
      for (const cookie of [null, `__Host-leaf-page=${"08".repeat(16)}`]) {
        const response = await worker.fetch(
          new Request(`https://leaf.page${path}`, {
            method,
            headers: { Origin: "null", ...(cookie ? { Cookie: cookie } : {}) },
            ...(method === "POST" ? { body: JSON.stringify({ kind: "comment" }) } : {}),
          }),
          env,
          ctx,
        );
        expect(response.status).toBe(method === "OPTIONS" ? 204 : 200);
        expect(response.headers.get("Set-Cookie")).toBeNull();
        expect(response.headers.get("Clear-Site-Data")).toBeNull();
        expect(response.headers.get("Refresh")).toBeNull();
        expect(response.headers.get("Service-Worker-Allowed")).toBeNull();
        expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
        if (method === "GET") {
          expect(response.headers.get("Content-Security-Policy")).toBe(
            `${SAMPLE_POLICY}, sandbox`,
          );
          expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
          expect(response.headers.get("Content-Type")).toBe("application/json");
          expect(response.headers.get("ETag")).toBe('"1"');
        }
        // The container's release needn't be the one of the page round the sample.
        expect(response.headers.get("Leaf-Release")).toBeNull();
        expect(response.headers.get("Leaf-Layer")).toBeNull();
        // The sample's own page is private; its release says nothing of the page round it.
        if (method === "GET")
          expect(response.headers.get("Leaf-Session")).toBe("active");
        if (path.endsWith("/api/release"))
          expect(response.headers.get("Leaf-Session")).toBeNull();
        if (method === "POST" && path.endsWith("/api/samples"))
          expect(await response.json()).toEqual({
            url: `${sample}/api/samples/${"07".repeat(16)}/`,
            page: `/api/samples/${sampleId}~${objectId}/api/samples/${"07".repeat(16)}`,
          });
      }
    }
    expect(allocationFetch).toHaveBeenCalledOnce();
    const forwarded = paths.filter(([method]) => method !== "OPTIONS").length * 2;
    expect(containerFetch).toHaveBeenCalledTimes(forwarded);
    expect(pages.idFromString).toHaveBeenCalledTimes(forwarded);
    expect(
      containerFetch.mock.calls.every(([req]) => req.headers.get("Cookie") === null),
    ).toBe(true);
    expect(pages.idFromString.mock.calls.every(([value]) => value === objectId)).toBe(
      true,
    );
    expect(pages.get.mock.calls.every(([value]) => value === id)).toBe(true);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(env.WEBSITE_EVENTS.writeDataPoint).not.toHaveBeenCalled();

    // Its address names its container, so a browser that refuses the cookie shows it too.
    const unnamed = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/samples", {
        method: "POST",
        body: JSON.stringify({ template: "practice" }),
      }),
      env,
      ctx,
    );
    expect(unnamed.status).toBe(200);
  });

  it("answers a request for a service worker's script with one that removes itself", async () => {
    const pages = { idFromString: vi.fn(), get: vi.fn() };
    const env = environment({ PAGES: pages as unknown as Env["PAGES"] });
    for (const path of [
      "/leaf.js",
      `/api/samples/${"04".repeat(16)}~${"06".repeat(32)}/page/worker.js`,
    ]) {
      const response = await worker.fetch(
        new Request(`https://leaf.page${path}`, {
          headers: { "Service-Worker": "script" },
        }),
        env,
        executionContext(),
      );
      // A worker keeps its scope only if its new script may have it.
      expect(response.headers.get("Service-Worker-Allowed")).toBe("/");
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("Content-Type")).toBe("text/javascript");
      expect(await response.text()).toContain("registration.unregister()");
    }
    expect(pages.get).not.toHaveBeenCalled();
    expect(getByName).not.toHaveBeenCalled();
  });

  it("never treats a routing reference outside a sample prefix as parent session identity", async () => {
    const objectId = "06".repeat(32);
    const pages = { idFromString: vi.fn(), get: vi.fn() };
    const env = environment({ PAGES: pages as unknown as Env["PAGES"] });
    const response = await worker.fetch(
      new Request(
        `https://leaf.page/examples/triage-board/api/state?sample=${"04".repeat(16)}~${objectId}`,
      ),
      env,
      executionContext(),
    );
    expect(response.headers.get("Leaf-Session")).toBe("passive");
    expect(pages.idFromString).not.toHaveBeenCalled();
    expect(pages.get).not.toHaveBeenCalled();
  });

  it("lets an opaque sample frame read the container's own failure", async () => {
    // A container that exits or drops its connection answers from the session object
    // (`lostAttempt`), not from the container's server, so its answer carries no CORS
    // headers of its own.
    const pages = {
      idFromString: vi.fn(() => ({})),
      get: vi.fn(() => ({
        fetch: vi.fn(
          async () =>
            new Response("Lost the container's connection: reset", { status: 500 }),
        ),
      })),
    };
    const env = environment({ PAGES: pages as unknown as Env["PAGES"] });
    const response = await worker.fetch(
      new Request(
        `https://leaf.page/api/samples/${"04".repeat(16)}~${"06".repeat(32)}/api/state`,
        {
          headers: {
            Origin: "null",
            "Access-Control-Request-Headers": "Leaf-State-Key",
          },
        },
      ),
      env,
      executionContext(),
    );
    expect(response.status).toBe(500);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe("Leaf-State-Key");
    expect(await response.text()).toBe("Lost the container's connection: reset");
  });

  it("refuses an object ID of another class, or of none, before starting a sample container", async () => {
    const pages = {
      idFromString: vi.fn(() => {
        throw new TypeError("Durable Object ID is not valid for this namespace.");
      }),
      get: vi.fn(),
    };
    const env = environment({ PAGES: pages as unknown as Env["PAGES"] });
    const response = await worker.fetch(
      new Request(
        `https://leaf.page/api/samples/${"04".repeat(16)}~${"06".repeat(32)}/api/state`,
      ),
      env,
      executionContext(),
    );
    expect(response.status).toBe(404);
    // The opaque frame reads the 404 rather than meeting a CORS failure.
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(pages.get).not.toHaveBeenCalled();
  });

  it.each([
    "/",
    "/how-it-works/",
    "/using/",
    "/examples/",
    "/examples/triage-board/",
    "/extending/",
  ])(
    "serves the product document %s without starting its container",
    async (pathname) => {
      const assetFetch = vi.fn(
        async () =>
          new Response("<!doctype html><title>Leaf</title>", {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      );
      const env = environment({
        ASSETS: { fetch: assetFetch } as unknown as Fetcher,
      });

      const response = await worker.fetch(
        new Request(`https://leaf.page${pathname}`),
        env,
        executionContext(),
      );

      expect(assetFetch).toHaveBeenCalledOnce();
      expect(getByName).not.toHaveBeenCalled();
      expect(response.headers.get("Content-Security-Policy")).toBeNull();
      expect(response.headers.getSetCookie()[0]).toMatch(
        /^__Host-leaf-page=[0-9a-f]{32}; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
      );
      expect(response.headers.get("Leaf-Release")).toBe(RELEASE);
      expect(response.headers.get("Server-Timing")).toMatch(/^leaf;dur=\d+$/);
      expect(await response.text()).toBe("<!doctype html><title>Leaf</title>");
    },
  );

  it("records admitted opaque sample batches with joinable cloud identities", async () => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sample = `/api/samples/${"04".repeat(16)}~${"06".repeat(32)}`;
    const nested = `${sample}/api/samples/${"07".repeat(16)}`;
    const forwarded: string[] = [];
    // Container admission is the credential boundary; projection remains at the edge.
    const containerFetch = vi.fn(async (request: Request) => {
      forwarded.push(await request.text());
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-cache",
          "Set-Cookie": "private-parent-cookie=1",
        },
      });
    });
    const env = environment({
      PAGES: {
        idFromString: vi.fn(() => ({})),
        get: vi.fn(() => ({ fetch: containerFetch })),
      } as unknown as Env["PAGES"],
    });
    const entries = [
      {
        monotonic_ms: 123,
        visibility: "visible",
        observed_at: "2026-10-10T12:00:00.000Z",
        sequence: 1,
        type: "sample",
        phase: "failed",
        sample: nested,
        error: { name: "AuthoredSampleError", status: 503, stack: "stack-secret" },
      },
      {
        monotonic_ms: 123,
        visibility: "visible",
        observed_at: "2026-10-10T12:00:01.000Z",
        sequence: 1,
        type: "click",
        target: ["button#private-secret"],
      },
    ];
    try {
      for (const [index, path] of [sample, nested].entries()) {
        const body = JSON.stringify({
          tab: String(index).repeat(32),
          entries: [entries[index]],
        });
        const response = await worker.fetch(
          new Request(
            `https://leaf.page/examples/triage-board${path}/api/interaction`,
            {
              method: "POST",
              headers: { Origin: "null" },
              body,
            },
          ),
          env,
          executionContext(),
        );
        expect(response.status).toBe(204);
        expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
        expect(response.headers.get("Set-Cookie")).toBeNull();
        expect(forwarded[index]).toBe(body);
      }
      expect(logged.mock.calls.map((call) => call[0])).toStrictEqual([
        {
          component: "leaf-interaction",
          event: "client_batch",
          route: "/examples/triage-board",
          release: RELEASE,
          sampleReference: "645988520964",
          tab: "0".repeat(32),
          entries: [
            {
              monotonic_ms: 123,
              visibility: "visible",
              observed_at: entries[0]!.observed_at,
              sequence: 1,
              type: "sample",
              phase: "failed",
              sampleReference: "380479911687",
              error: { name: "AuthoredSampleError", status: 503 },
            },
          ],
        },
        {
          component: "leaf-interaction",
          event: "client_batch",
          route: "/examples/triage-board",
          release: RELEASE,
          sampleReference: "380479911687",
          tab: "1".repeat(32),
          entries: [
            {
              monotonic_ms: 123,
              visibility: "visible",
              observed_at: entries[1]!.observed_at,
              sequence: 1,
              type: "click",
              target: ["button"],
            },
          ],
        },
      ]);
      const emitted = JSON.stringify(logged.mock.calls);
      expect(emitted).not.toContain("secret");
      expect(emitted).not.toContain("04".repeat(16));
      expect(emitted).not.toContain("06".repeat(32));
      expect(emitted).not.toContain("07".repeat(16));
      expect(getByName).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it("does not log refused or invalid opaque sample batches", async () => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    let admittedStatus = 204;
    const containerFetch = vi.fn(async (request: Request) => {
      await request.text();
      return new Response(null, {
        status: admittedStatus,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    });
    const env = environment({
      PAGES: {
        idFromString: vi.fn(() => ({})),
        get: vi.fn(() => ({ fetch: containerFetch })),
      } as unknown as Env["PAGES"],
    });
    const entry = {
      monotonic_ms: 123,
      visibility: "visible",
      observed_at: "2026-10-10T12:00:00.000Z",
      sequence: 1,
      type: "click",
    };
    const batch = { tab: "1".repeat(32), entries: [entry] };
    const cases = [
      { status: 404, body: JSON.stringify(batch), expected: 404 },
      { status: 503, body: JSON.stringify(batch), expected: 503 },
      { status: 204, body: "{", expected: 204 },
      {
        status: 204,
        body: JSON.stringify({ ...batch, entries: [{ type: "click" }] }),
        expected: 204,
      },
      {
        status: 204,
        body: JSON.stringify({ ...batch, entries: Array(101).fill(entry) }),
        expected: 204,
      },
      { status: 204, body: "x".repeat(128 * 1024 + 1), expected: 204 },
    ];
    try {
      for (const item of cases) {
        admittedStatus = item.status;
        const response = await worker.fetch(
          new Request(
            `https://leaf.page/examples/triage-board/api/samples/${"04".repeat(16)}~${"06".repeat(32)}/api/interaction`,
            {
              method: "POST",
              headers: { Origin: "null" },
              body: item.body,
            },
          ),
          env,
          executionContext(),
        );
        expect(response.status).toBe(item.expected);
        expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
        expect(response.headers.get("Set-Cookie")).toBeNull();
      }
      expect(logged).not.toHaveBeenCalled();
      expect(containerFetch).toHaveBeenCalledTimes(cases.length);
    } finally {
      logged.mockRestore();
    }
  });

  it("retains safe sample lifecycle evidence in edge interaction batches", async () => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const sample = `/api/samples/${"04".repeat(16)}~${"06".repeat(32)}`;
    const entries = [
      {
        monotonic_ms: 123,
        visibility: "visible",
        observed_at: "2026-10-10T12:00:00.000Z",
        sequence: 1,
        type: "sample",
        phase: "admission",
        host: 2,
        allocation: 3,
        revision: 4,
        elapsed: 23.5,
        sample,
        document: "12345678-1234-4234-8234-123456789abc",
        template: "private-template-secret",
        status: 200,
        leafDocument: "4",
      },
      {
        monotonic_ms: 123,
        visibility: "visible",
        observed_at: "2026-10-10T12:00:01.000Z",
        sequence: 2,
        type: "sample",
        phase: "failed",
        host: 2,
        allocation: 3,
        revision: 4,
        elapsed: 99,
        sample,
        document: "12345678-1234-4234-8234-123456789abc",
        operation: "release",
        reason: "reset",
        reloading: true,
        error: {
          name: "TypeError",
          status: 503,
          message: "message-secret",
          stack: "stack-secret",
          body: "body-secret",
        },
      },
      {
        monotonic_ms: 123,
        visibility: "visible",
        observed_at: "2026-10-10T12:00:02.000Z",
        sequence: 3,
        type: "sample",
        phase: "retired",
        host: 2,
        allocation: 3,
        revision: 4,
        elapsed: 101,
        sample: `/api/samples/${"04".repeat(16)}`,
        document: null,
        reason: "destroyed",
        leafDocument: null,
      },
      {
        monotonic_ms: 123,
        visibility: "visible",
        observed_at: "2026-10-10T12:00:03.000Z",
        sequence: 4,
        type: "sample",
        phase: "phase secret",
        host: "host-secret",
        allocation: "allocation-secret",
        revision: "4",
        elapsed: "elapsed-secret",
        sample: "/?token=capability-secret",
        document: "document-secret",
        leafDocument: "header-secret",
        reason: "reason secret",
        operation: "operation secret",
        error: { name: "name-secret", status: "503", message: "message-secret" },
      },
      {
        monotonic_ms: 123,
        visibility: "visible",
        observed_at: "2026-10-10T12:00:04.000Z",
        sequence: 5,
        type: "sample",
        phase: "recovering",
        reason: "parent_left",
        operation: "retry-start",
        error: { name: "QuotaExceededError" },
      },
      {
        monotonic_ms: 123,
        visibility: "visible",
        observed_at: "2026-10-10T12:00:05.000Z",
        sequence: 6,
        type: "sample",
        phase: "retrying",
        sample: `${sample}/api/samples/${"07".repeat(16)}`,
        error: { name: "AuthoredSampleError" },
      },
    ];
    try {
      const response = await worker.fetch(
        new Request("https://leaf.page/examples/triage-board/api/interaction", {
          method: "POST",
          headers: { Cookie: `__Host-leaf-page=${"17".repeat(16)}` },
          body: JSON.stringify({ tab: "a".repeat(32), entries }),
        }),
        environment(),
        executionContext(),
      );
      expect(response.status).toBe(204);
      const batch = logged.mock.calls[0]![0] as { entries: unknown[] };
      expect(batch.entries).toStrictEqual([
        {
          monotonic_ms: 123,
          visibility: "visible",
          observed_at: entries[0]!.observed_at,
          sequence: 1,
          type: "sample",
          phase: "admission",
          host: 2,
          allocation: 3,
          revision: 4,
          elapsed: 23.5,
          sampleReference: "645988520964",
          documentReference: "706379782844",
          status: 200,
          leafDocument: "4",
        },
        {
          monotonic_ms: 123,
          visibility: "visible",
          observed_at: entries[1]!.observed_at,
          sequence: 2,
          type: "sample",
          phase: "failed",
          host: 2,
          allocation: 3,
          revision: 4,
          elapsed: 99,
          sampleReference: "645988520964",
          documentReference: "706379782844",
          operation: "release",
          reason: "reset",
          reloading: true,
          error: { name: "TypeError", status: 503 },
        },
        {
          monotonic_ms: 123,
          visibility: "visible",
          observed_at: entries[2]!.observed_at,
          sequence: 3,
          type: "sample",
          phase: "retired",
          host: 2,
          allocation: 3,
          revision: 4,
          elapsed: 101,
          sampleReference: "645988520964",
          reason: "destroyed",
        },
        {
          monotonic_ms: 123,
          visibility: "visible",
          observed_at: entries[3]!.observed_at,
          sequence: 4,
          type: "sample",
        },
        {
          monotonic_ms: 123,
          visibility: "visible",
          observed_at: entries[4]!.observed_at,
          sequence: 5,
          type: "sample",
          phase: "recovering",
          reason: "parent_left",
          operation: "retry-start",
          error: { name: "QuotaExceededError" },
        },
        {
          monotonic_ms: 123,
          visibility: "visible",
          observed_at: entries[5]!.observed_at,
          sequence: 6,
          type: "sample",
          phase: "retrying",
          sampleReference: "380479911687",
          error: { name: "AuthoredSampleError" },
        },
      ]);
      const emitted = JSON.stringify(logged.mock.calls[0]![0]);
      expect(emitted).not.toContain("secret");
      expect(emitted).not.toContain("04".repeat(16));
      expect(emitted).not.toContain("06".repeat(32));
      expect(getByName).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it("records bounded client interaction batches at the edge", async () => {
    const sessionId = "17".repeat(16);
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const env = environment();
    const url = "https://leaf.page/examples/triage-board/api/interaction";
    const headers = { Cookie: `__Host-leaf-page=${sessionId}` };
    const batch = {
      tab: "a".repeat(32),
      entries: [
        {
          monotonic_ms: 123,
          visibility: "visible",
          observed_at: "2026-09-25T12:00:00.000Z",
          sequence: 1,
          type: "click",
          target: ["button#save", "div"],
          nodes: [12, 3],
          control: "button#save",
          controlNode: 12,
          pointer: { x: 12, y: 24, button: 0, secret: "pointer-secret" },
        },
        {
          monotonic_ms: 123,
          visibility: "visible",
          observed_at: "2026-09-25T12:00:01.000Z",
          sequence: 2,
          type: "input",
          target: ['input[name="private-token"]'],
          key: "s",
          code: "KeyS",
          location: "/?token=location-secret#fragment-secret",
          path: "/secret-path",
          value: "value-secret",
          data: "data-secret",
          selection: "selection-secret",
          clipboard: "clipboard-secret",
          label: "label-secret",
          error: "error-secret",
          userAgent: "agent-secret",
          json: "json-secret",
          arbitrarySecret: "arbitrary-secret",
        },
        {
          monotonic_ms: 123,
          visibility: "visible",
          observed_at: "2026-09-25T12:00:02.000Z",
          sequence: 3,
          type: "command",
          id: "navigation.back",
          binding: "Mod+ArrowLeft",
          label: "command-secret",
        },
        {
          monotonic_ms: 123,
          visibility: "visible",
          observed_at: "2026-09-25T12:00:03.000Z",
          sequence: 4,
          type: "event_response",
          kind: "action",
          status: 200,
          attempt: "attempt-secret",
          error: "response-secret",
        },
        {
          monotonic_ms: 123,
          visibility: "visible",
          observed_at: "2026-09-25T12:00:04.000Z",
          sequence: 5,
          type: "interaction_omitted",
          originalType: "input",
          bytes: 50_200,
          reason: "record_exceeds_limit",
          json: "part-secret",
        },
        {
          monotonic_ms: 234,
          visibility: "visible",
          observed_at: "2026-09-25T12:00:05.000Z",
          sequence: 6,
          type: "reply_visible",
          input_id: "abcdef0123456789",
          reply_id: "12345678",
          attempt: "b".repeat(64),
          presentation_kind: "message_words",
          reply_kind: "failure",
          surface: "panel",
          text: "reply-secret",
          targetId: "authored-secret",
        },
      ],
    };
    try {
      const accepted = await worker.fetch(
        new Request(url, { method: "POST", headers, body: JSON.stringify(batch) }),
        env,
        executionContext(),
      );
      expect(accepted.status).toBe(204);
      expect(logged).toHaveBeenCalledOnce();
      expect(logged.mock.calls[0]![0]).toStrictEqual({
        component: "leaf-interaction",
        event: "client_batch",
        reference: "964433995543",
        route: "/examples/triage-board",
        release: RELEASE,
        tab: "a".repeat(32),
        entries: [
          {
            monotonic_ms: 123,
            visibility: "visible",
            observed_at: "2026-09-25T12:00:00.000Z",
            sequence: 1,
            type: "click",
            target: ["button", "div"],
            nodes: [12, 3],
            control: "button",
            controlNode: 12,
            pointer: { x: 12, y: 24, button: 0 },
          },
          {
            monotonic_ms: 123,
            visibility: "visible",
            observed_at: "2026-09-25T12:00:01.000Z",
            sequence: 2,
            type: "input",
            target: ["input"],
          },
          {
            monotonic_ms: 123,
            visibility: "visible",
            observed_at: "2026-09-25T12:00:02.000Z",
            sequence: 3,
            type: "command",
            id: "navigation.back",
            binding: "Mod+ArrowLeft",
          },
          {
            monotonic_ms: 123,
            visibility: "visible",
            observed_at: "2026-09-25T12:00:03.000Z",
            sequence: 4,
            type: "event_response",
            kind: "action",
            status: 200,
          },
          {
            monotonic_ms: 123,
            visibility: "visible",
            observed_at: "2026-09-25T12:00:04.000Z",
            sequence: 5,
            type: "interaction_omitted",
            originalType: "input",
            bytes: 50_200,
            reason: "record_exceeds_limit",
          },
          {
            monotonic_ms: 234,
            visibility: "visible",
            observed_at: "2026-09-25T12:00:05.000Z",
            sequence: 6,
            type: "reply_visible",
            input_id: "abcdef0123456789",
            reply_id: "12345678",
            attempt: "b".repeat(64),
            presentation_kind: "message_words",
            reply_kind: "failure",
            surface: "panel",
          },
        ],
      });
      expect(JSON.stringify(logged.mock.calls[0]![0])).not.toContain("secret");
      expect(getByName).not.toHaveBeenCalled();

      const invalid = await worker.fetch(
        new Request(url, {
          method: "POST",
          headers,
          body: JSON.stringify({ ...batch, entries: [{ type: "click" }] }),
        }),
        env,
        executionContext(),
      );
      const unbound = await worker.fetch(
        new Request(url, { method: "POST", body: JSON.stringify(batch) }),
        env,
        executionContext(),
      );
      const oversized = await worker.fetch(
        new Request(url, {
          method: "POST",
          headers,
          body: "x".repeat(128 * 1024 + 1),
        }),
        env,
        executionContext(),
      );
      const tooMany = await worker.fetch(
        new Request(url, {
          method: "POST",
          headers,
          body: JSON.stringify({
            ...batch,
            entries: Array(101).fill(batch.entries[0]),
          }),
        }),
        env,
        executionContext(),
      );
      expect(invalid.status).toBe(400);
      expect(unbound.status).toBe(400);
      expect(oversized.status).toBe(413);
      expect(tooMany.status).toBe(400);
      expect(logged).toHaveBeenCalledOnce();
      expect(getByName).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it("keeps the container of a page its visitor is using", async () => {
    const sessionId = "18".repeat(16);
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    getByName.mockClear().mockReturnValue({ stay } as never);
    stay.mockClear();
    const sends = (cookie: string, entry: Record<string, unknown>) =>
      worker.fetch(
        new Request("https://leaf.page/examples/triage-board/api/interaction", {
          method: "POST",
          headers: { Cookie: `__Host-leaf-page=${sessionId}${cookie}` },
          body: JSON.stringify({
            tab: "a".repeat(32),
            entries: [
              {
                monotonic_ms: 1,
                visibility: "visible",
                observed_at: "2026-11-10T12:00:00.000Z",
                sequence: 1,
                ...entry,
              },
            ],
          }),
        }),
        environment(),
        executionContext(),
      );
    try {
      const active = `; ${activeMarker("/examples/triage-board")}`;
      const scroll = { type: "scroll", trusted: true };
      expect((await sends("", scroll)).status).toBe(204);
      // What the page reports by itself isn't its visitor's doing.
      expect((await sends(active, { type: "resource" })).status).toBe(204);
      expect(getByName).not.toHaveBeenCalled();
      await sends(active, scroll);
      expect(getByName).toHaveBeenCalledExactlyOnceWith(containerId(sessionId));
      expect(stay).toHaveBeenCalledOnce();
    } finally {
      getByName.mockClear();
      logged.mockRestore();
    }
  });

  it("has the session's container compose the page when the visitor focuses a text box", async () => {
    const sessionId = "17".repeat(16);
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const env = environment();
    const fetched = vi.fn(
      async (_request: Request) => new Response(null, { status: 204 }),
    );
    getByName.mockClear().mockReturnValue({ fetch: fetched } as never);
    const pending: Promise<unknown>[] = [];
    const focused = (control: string, textBox?: true) =>
      worker.fetch(
        new Request("https://leaf.page/examples/triage-board/api/interaction", {
          method: "POST",
          headers: {
            "CF-Connecting-IP": "2001:db8::1",
            Cookie: `__Host-leaf-page=${sessionId}`,
          },
          body: JSON.stringify({
            tab: "a".repeat(32),
            entries: [
              {
                monotonic_ms: 1,
                visibility: "visible",
                observed_at: "2026-11-10T12:00:00.000Z",
                sequence: 1,
                type: "focusin",
                target: [control],
                control,
                textBox,
              },
            ],
          }),
        }),
        env,
        executionContext(vi.fn((promise: Promise<unknown>) => pending.push(promise))),
      );
    try {
      expect((await focused("button")).status).toBe(204);
      expect(pending).toHaveLength(0);
      expect((await focused("leaf-text", true)).status).toBe(204);
      await Promise.all(pending);
      expect(getByName).toHaveBeenCalledExactlyOnceWith(containerId(sessionId));
      expect(fetched).toHaveBeenCalledOnce();
      const [request] = fetched.mock.calls[0]!;
      expect(request.method).toBe("POST");
      expect(request.url).toBe(
        "http://container/examples/triage-board/_leaf/agent/prewarm",
      );
      expect(request.headers.get("Leaf-Record-Scope")).toBe(SCOPE);
      expect(request.headers.get("CF-Connecting-IP")).toBe("2001:db8::1");
      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({ event: "container_prewarm_completed" }),
      );
    } finally {
      getByName.mockClear();
      logged.mockRestore();
    }
  });

  it("selects private state by the page protocol, across releases", async () => {
    const sessionId = "0b".repeat(16);
    const containerFetch = vi.fn(async (_request: Request) =>
      Response.json(
        { reading: "private" },
        { headers: { "Leaf-Layer": LAYER, "Leaf-Session": "active" } },
      ),
    );
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const env = environment();

    const response = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/state", {
        headers: {
          Cookie: `__Host-leaf-page=${sessionId}; ${activeMarker("/examples/triage-board")}`,
          "Leaf-Layer": LAYER,
          "Leaf-Release": RELEASE,
        },
      }),
      env,
      executionContext(),
    );

    expect(getByName).toHaveBeenCalledWith(containerId(sessionId));
    expect(await response.json()).toMatchObject({ reading: "private" });
    // Each answer from the copy starts its seven days again.
    expect(response.headers.getSetCookie()).toEqual(
      copyCookies(sessionId, true, "/examples/triage-board", SCOPE, null),
    );
  });

  // A container names the release its image runs, which a deploy can leave behind the
  // edge's while the container keeps serving its tab (`VisitorSession`), so the edge
  // passes the container's own release on rather than its own.
  it.each([
    ["a state read", "GET", "api/state"],
    ["a gesture", "POST", "api/event"],
  ])(
    "keeps the release of the container that answers %s",
    async (_, method, inside) => {
      const sessionId = "0d".repeat(16);
      const containerReleases: Record<string, string>[] = [
        {},
        { "Leaf-Release": "b".repeat(64) },
      ];
      for (const named of containerReleases) {
        const containerFetch = vi.fn(async (_request: Request) =>
          Response.json(
            { reading: "private" },
            { headers: { "Leaf-Layer": LAYER, ...named } },
          ),
        );
        getByName.mockReturnValue({ fetch: containerFetch } as never);

        const response = await worker.fetch(
          new Request(`https://leaf.page/examples/triage-board/${inside}`, {
            method,
            headers: {
              Cookie: `__Host-leaf-page=${sessionId}; ${activeMarker("/examples/triage-board")}`,
              "Content-Type": "application/json",
              "Leaf-Release": RELEASE,
            },
            ...(method === "POST" && { body: JSON.stringify({ kind: "comment" }) }),
          }),
          environment(),
          executionContext(),
        );

        expect(containerFetch).toHaveBeenCalledOnce();
        expect(response.status).toBe(200);
        expect(response.headers.get("Leaf-Release")).toBe(
          named["Leaf-Release"] ?? null,
        );
      }
    },
  );

  it("serves a page's immutable runtime without allocating its session", async () => {
    const asset = new Response("export {};", {
      headers: { "Content-Type": "application/javascript" },
    });
    const assetFetch = vi.fn(async () => asset);
    const env = environment({
      ASSETS: { fetch: assetFetch } as unknown as Fetcher,
    });

    const response = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/runtime/host/state-feed.js"),
      env,
      executionContext(),
    );

    expect(await response.text()).toBe("export {};");
    expect(response.headers.get("Leaf-Release")).toBe(RELEASE);
    expect(assetFetch).toHaveBeenCalledOnce();
    expect(getByName).not.toHaveBeenCalled();
    expect(response.headers.get("Set-Cookie")).toBeNull();
  });

  it.each([
    [null, 200, "0123456789", null],
    ["bytes=0-", 206, "0123456789", "bytes 0-9/10"],
    ["bytes=0-1", 206, "01", "bytes 0-1/10"],
    ["bytes=2-6", 206, "23456", "bytes 2-6/10"],
    ["bytes=4-", 206, "456789", "bytes 4-9/10"],
    ["bytes=8-99", 206, "89", "bytes 8-9/10"],
    ["bytes=-4", 206, "6789", "bytes 6-9/10"],
    ["bytes=10-", 416, "", "bytes */10"],
  ])(
    "sends the part of the film that %s asks for",
    async (range, status, body, part) => {
      const chunks = ["012", "345", "678", "9"].map((text) =>
        new TextEncoder().encode(text),
      );
      const film = new Response(ReadableStream.from(chunks), {
        headers: { "Content-Type": "video/mp4", "Leaf-File-Size": "10" },
      });
      const env = environment({
        ASSETS: { fetch: async () => film } as unknown as Fetcher,
      });

      const response = await worker.fetch(
        new Request("https://leaf.page/uncut.mp4", {
          headers: range === null ? {} : { Range: range },
        }),
        env,
        executionContext(),
      );

      expect(response.status).toBe(status);
      expect(await response.text()).toBe(body);
      expect(response.headers.get("Content-Range")).toBe(part);
      expect(response.headers.get("Content-Type")).toBe(
        status === 416 ? null : "video/mp4",
      );
    },
  );

  it("passes through full 200 on assets without Leaf-File-Size", async () => {
    const env = environment({
      ASSETS: {
        fetch: async () =>
          new Response("0123456789", {
            headers: { "Content-Type": "application/octet-stream" },
          }),
      } as unknown as Fetcher,
    });
    const response = await worker.fetch(
      new Request("https://leaf.page/uncut.mp4", {
        headers: { Range: "bytes=0-1" },
      }),
      env,
      executionContext(),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("0123456789");
    expect(response.headers.get("Content-Range")).toBeNull();
  });

  it("answers a released file with the build's compressed copy where the browser reads one", async () => {
    const held: Record<string, string> = {
      "/_leaf/br/examples/triage-board/leaf.js": "compressed",
      "/examples/triage-board/leaf.js": "whole",
      "/examples/triage-board/vendor/plot.esm.js": "never compressed ahead",
    };
    const env = environment({
      ASSETS: {
        fetch: async (request: Request) => {
          const body = held[new URL(request.url).pathname];
          return new Response(body ?? "not found", { status: body ? 200 : 404 });
        },
      } as unknown as Fetcher,
    });
    const answer = async (file: string, clientAcceptEncoding: string) => {
      const request = new Request(
        `https://leaf.page/_leaf-release/${RELEASE}/examples--triage-board/${file}`,
      );
      Object.defineProperty(request, "cf", { value: { clientAcceptEncoding } });
      const response = await worker.fetch(request, env, executionContext());
      expect(response.headers.get("Leaf-Release")).toBe(RELEASE);
      return [response.headers.get("Content-Encoding"), await response.text()];
    };

    expect(await answer("leaf.js", "gzip, br")).toEqual(["br", "compressed"]);
    expect(await answer("leaf.js", "gzip, br;q=0.8")).toEqual(["br", "compressed"]);
    expect(await answer("leaf.js", "BR")).toEqual(["br", "compressed"]);
    expect(await answer("leaf.js", "gzip, br;q=0")).toEqual([null, "whole"]);
    expect(await answer("leaf.js", "gzip, br;q=0.000")).toEqual([null, "whole"]);
    expect(await answer("leaf.js", "br-custom")).toEqual([null, "whole"]);
    expect(await answer("leaf.js", "gzip")).toEqual([null, "whole"]);
    expect(await answer("vendor/plot.esm.js", "gzip, br")).toEqual([
      null,
      "never compressed ahead",
    ]);
  });

  it("gives a historical document's published reading as a new visit's first state answer, without allocating its session", async () => {
    const assetFetch = vi.fn(async ({ headers }: Request) =>
      headers.has("If-None-Match") || headers.has("If-Modified-Since")
        ? new Response(null, { status: 304 })
        : servedDocument(
            { status: 200, headers: {}, body: PUBLISHED_READING },
            { ETag: '"built"' },
          ),
    );
    const env = environment({ ASSETS: { fetch: assetFetch } as unknown as Fetcher });

    const requested = Date.now();
    const document = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/versions/v1.html", {
        // A browser that visited before documents carried an answer still holds these.
        headers: {
          "If-None-Match": '"built"',
          "If-Modified-Since": "Thu, 01 Jan 2026 00:00:00 GMT",
        },
      }),
      env,
      executionContext(),
    );
    expect(document.status).toBe(200);
    const minted =
      /^__Host-leaf-page=([0-9a-f]{32}); Path=\/; Secure; HttpOnly; SameSite=Lax$/u.exec(
        document.headers.getSetCookie()[0] ?? "",
      );
    expect(minted).not.toBeNull();
    // What the state route answers the session the document began, for its revision.
    const state = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/state", {
        headers: {
          Cookie: `__Host-leaf-page=${minted![1]}`,
          "Leaf-View-Revision": "1",
        },
      }),
      env,
      executionContext(),
    );

    const answer = await carriedAnswer(document);
    expect(answer.headers).toEqual(leafHeaders(state));
    expect(answer.headers).toMatchObject({
      "leaf-session": "passive",
      "leaf-session-reference": sessionReference(minted![1]!),
    });
    expect(undated(answer.body)).toEqual(undated(await state.json<ServedState>()));
    expectDelivered(answer.body, requested);
    // A browser asks again for the whole document, whose answer is this load's.
    expect(document.headers.get("ETag")).toBeNull();
    expect(document.headers.get("Cache-Control")).toBe("private, no-cache");
    expect(getByName).not.toHaveBeenCalled();
  });

  it("takes no post from another site, and starts no session for one", async () => {
    getByName.mockImplementation(() => ({
      fetch: async () => Response.json({}, { headers: { "Leaf-Session": "active" } }),
    }));
    const post = (site: string, path: string) =>
      worker.fetch(
        new Request(`https://leaf.page/examples/triage-board/${path}`, {
          method: "POST",
          headers: {
            Cookie: `__Host-leaf-page=${"1d".repeat(16)}`,
            "Sec-Fetch-Site": site,
          },
          body: "words",
        }),
        environment(),
        executionContext(),
      );

    for (const path of ["api/event", ""]) {
      const refused = await post("cross-site", path);
      expect(refused.status).toBe(403);
      expect(refused.headers.getSetCookie()).toEqual([]);
    }
    expect(getByName).not.toHaveBeenCalled();

    expect((await post("same-origin", "api/event")).status).toBe(200);
    expect(getByName).toHaveBeenCalled();
  });

  it("gives back the words of a visitor whose browser sends no cookie, and starts nothing", async () => {
    const env = environment();
    for (const path of ["api/event", "api/draft"]) {
      const refused = await worker.fetch(
        new Request(`https://leaf.page/examples/triage-board/${path}`, {
          method: "POST",
          body: "{}",
        }),
        env,
        executionContext(),
      );
      expect(await refused.json()).toMatchObject({
        final: true,
        error: expect.stringContaining("Allow cookies for leaf.page"),
      });
      // So that trying again works once they have allowed it.
      expect(refused.headers.get("Set-Cookie")).toContain("__Host-leaf-page=");
    }
    expect(getByName).not.toHaveBeenCalled();
  });

  it("maps a release-addressed module graph to immutable edge assets", async () => {
    const assetFetch = vi.fn(
      async (_request: Request) =>
        new Response("export {};", {
          headers: { "Content-Type": "application/javascript" },
        }),
    );
    const env = environment({
      ASSETS: { fetch: assetFetch } as unknown as Fetcher,
    });

    const response = await worker.fetch(
      new Request(
        `https://leaf.page/_leaf-release/${RELEASE}/examples--triage-board/runtime/host/state-feed.js`,
      ),
      env,
      executionContext(),
    );

    expect(assetFetch.mock.calls[0]![0].url).toBe(
      "https://leaf.page/examples/triage-board/runtime/host/state-feed.js",
    );
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Expose-Headers")).toBe("*");
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(response.headers.get("Leaf-Release")).toBe(RELEASE);
    const preflight = await worker.fetch(
      new Request(
        `https://leaf.page/_leaf-release/${RELEASE}/examples--triage-board/runtime/host/state-feed.js`,
        {
          method: "OPTIONS",
          headers: {
            Origin: "null",
            "Access-Control-Request-Headers": "leaf-view-revision",
          },
        },
      ),
      env,
      executionContext(),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(preflight.headers.get("Access-Control-Allow-Methods")).toBe(
      "GET, HEAD, OPTIONS",
    );
    expect(preflight.headers.get("Access-Control-Allow-Headers")).toBe("*");
    expect(assetFetch).toHaveBeenCalledOnce();
    expect(getByName).not.toHaveBeenCalled();
  });

  it("serves a browser navigation without starting a container", async () => {
    const waitUntil = vi.fn();
    const response = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/", {
        headers: { "Sec-Fetch-Dest": "document" },
      }),
      environment({
        ASSETS: {
          fetch: async () =>
            new Response("<title>Leaf</title>", {
              headers: { "Content-Type": "text/html" },
            }),
        } as unknown as Fetcher,
      }),
      executionContext(waitUntil),
    );
    expect(response.headers.get("Set-Cookie")).toContain("__Host-leaf-page=");
    expect(getByName).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("does not prewarm an HTML probe that is not a browser navigation", async () => {
    const env = environment({
      ASSETS: {
        fetch: async () =>
          new Response("<!doctype html><title>Leaf</title>", {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      } as unknown as Fetcher,
    });
    const waitUntil = vi.fn();

    const response = await worker.fetch(
      new Request("https://leaf.page/"),
      env,
      executionContext(waitUntil),
    );

    expect(response.status).toBe(200);
    expect(getByName).not.toHaveBeenCalled();
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it.each(["/media/upload.png", "/examples/triage-board/media/upload.png"])(
    "falls back to the user's container for uploaded media at %s",
    async (pathname) => {
      const sessionId = "08".repeat(16);
      const assetFetch = vi.fn(async () => new Response("not found", { status: 404 }));
      const containerFetch = vi.fn(
        async () =>
          new Response(new Uint8Array([1, 2, 3]), {
            headers: { "Content-Type": "image/png" },
          }),
      );
      getByName.mockReturnValue({ fetch: containerFetch } as never);
      const env = environment({
        ASSETS: { fetch: assetFetch } as unknown as Fetcher,
      });

      const response = await worker.fetch(
        new Request(`https://leaf.page${pathname}`, {
          headers: {
            Cookie: `__Host-leaf-page=${sessionId}; ${activeMarker(pathname.startsWith("/examples/") ? "/examples/triage-board" : "/")}`,
          },
        }),
        env,
        executionContext(),
      );

      expect(assetFetch).toHaveBeenCalledOnce();
      expect(getByName).toHaveBeenCalledWith(containerId(sessionId));
      expect(containerFetch).toHaveBeenCalledOnce();
      expect(response.headers.get("Content-Type")).toBe("image/png");
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(
        new Uint8Array([1, 2, 3]),
      );
    },
  );

  it("keeps published media on the edge", async () => {
    const media = new Response(new Uint8Array([4, 5, 6]), {
      headers: { "Content-Type": "image/png" },
    });
    const assetFetch = vi.fn(async () => media);
    const response = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/media/published.png"),
      environment({
        ASSETS: { fetch: assetFetch } as unknown as Fetcher,
      }),
      executionContext(),
    );

    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([4, 5, 6]),
    );
    expect(assetFetch).toHaveBeenCalledOnce();
    expect(getByName).not.toHaveBeenCalled();
  });

  it.each([
    // The document carries the visitor's own answers, which no published copy has.
    "/examples/triage-board/revisions/r3-aabbccdd.html",
    // A version is named by its number, and a record an earlier release saved holds
    // its own: the release's published version of that number may be another page.
    "/examples/triage-board/versions/v3.html",
    // The address the asset server sent a passive visitor to for either.
    "/examples/triage-board/revisions/r3-aabbccdd",
    "/examples/triage-board/versions/v3",
  ])("serves an active page's %s from its own record", async (pathname) => {
    const sessionId = "18".repeat(16);
    const assetFetch = vi.fn(async () => new Response("not found", { status: 404 }));
    const containerFetch = vi.fn(
      async (_request: Request) =>
        new Response("<!doctype html><title>Private revision</title>", {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
    );
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const env = environment({
      ASSETS: { fetch: assetFetch } as unknown as Fetcher,
    });

    const response = await worker.fetch(
      new Request(`https://leaf.page${pathname}`, {
        headers: {
          Cookie: `__Host-leaf-page=${sessionId}; ${activeMarker("/examples/triage-board")}`,
        },
      }),
      env,
      executionContext(),
    );

    expect(assetFetch).not.toHaveBeenCalled();
    expect(getByName).toHaveBeenCalledWith(containerId(sessionId));
    expect(containerFetch).toHaveBeenCalledOnce();
    // The record knows each by its file name.
    const [asked] = containerFetch.mock.lastCall!;
    expect(new URL(asked.url).pathname).toMatch(/\/(r3-aabbccdd|v3)\.html$/);
    expect(await response.text()).toContain("Private revision");
  });

  it("loads an active page's private document on every navigation", async () => {
    const sessionId = "19".repeat(16);
    const assetFetch = vi.fn(
      async (_request: Request) =>
        new Response("<!doctype html><title>Built</title>", {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
    );
    const containerFetch = vi.fn(
      async () =>
        new Response("<!doctype html><title>Published revision</title>", {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
    );
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const env = environment({
      ASSETS: { fetch: assetFetch } as unknown as Fetcher,
    });

    const headers = {
      Cookie: `__Host-leaf-page=${sessionId}; ${activeMarker("/examples/triage-board")}`,
    };
    const ordinary = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/", { headers }),
      env,
      executionContext(),
    );
    const neighbor = await worker.fetch(
      new Request("https://leaf.page/how-it-works/", { headers }),
      env,
      executionContext(),
    );
    const marked = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/?_leaf-reload=", {
        headers,
      }),
      env,
      executionContext(),
    );
    // Runtime reload markers do not change which private record owns the document.
    const recovered = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/?_leaf-recovered=", {
        headers,
      }),
      env,
      executionContext(),
    );

    expect(await ordinary.text()).toContain("Published revision");
    expect(await neighbor.text()).toContain("Built");
    expect(await marked.text()).toContain("Published revision");
    expect(await recovered.text()).toContain("Published revision");
    expect(assetFetch).toHaveBeenCalledOnce();
    expect(getByName).toHaveBeenCalledTimes(3);
    expect(getByName).toHaveBeenCalledWith(containerId(sessionId));
    expect(containerFetch).toHaveBeenCalledTimes(3);
  });

  // A container of the release before this one serves a document that carries no answer,
  // and its runtime asks for one.
  it.each([
    ["an answer that names the session", { ...PUBLISHED_READING, reading: "live" }],
    ["no answer, from a container older than this edge", null],
  ])("passes on a running container's document with %s", async (_name, body) => {
    const named = { "Leaf-Session": "active" };
    const carrying = (headers: Record<string, string>) =>
      servedDocument({ status: 200, headers, body }).text();
    const html = body
      ? await carrying(named)
      : `<!doctype html><head><title>Before</title></head><body><template id="lf-source">${AUTHORED_ANSWER}</template>`;
    getByName.mockReturnValue({
      fetch: async () =>
        new Response(html, { headers: { "Content-Type": "text/html", ...named } }),
    } as never);

    const document = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/", {
        headers: {
          Cookie: `__Host-leaf-page=${"1d".repeat(16)}; ${activeMarker("/examples/triage-board")}`,
        },
      }),
      environment(),
      executionContext(),
    );

    if (body)
      expect(await carriedAnswer(document)).toEqual({
        status: 200,
        headers: {
          "leaf-session": "active",
          "leaf-session-reference": sessionReference("1d".repeat(16)),
        },
        body,
      });
    else expect(await document.text()).toBe(html);
  });

  it("lifts Leaf's panel above the buttons X's own browser floats over a page", async () => {
    const answer = { status: 200, headers: {}, body: PUBLISHED_READING };
    const env = environment({
      ASSETS: { fetch: async () => servedDocument(answer) } as unknown as Fetcher,
    });
    getByName.mockReturnValue({ fetch: async () => servedDocument(answer) } as never);
    const document = async (browser: string, cookie = "") => {
      const headers = {
        "User-Agent": `Mozilla/5.0 (iPhone) ${browser}`,
        Cookie: cookie,
      };
      const request = new Request("https://leaf.page/examples/triage-board/", {
        headers,
      });
      return (await worker.fetch(request, env, executionContext())).text();
    };
    const held = `__Host-leaf-page=${"1d".repeat(16)}; ${activeMarker("/examples/triage-board")}`;

    for (const cookie of ["", held]) {
      expect(await document("Twitter for iPhone/12.26", cookie)).toContain(
        ":root:root { --lf-inset-bottom: 48px; }",
      );
      expect(await document("Version/27.2 Safari/604.1", cookie)).not.toContain(
        "--lf-inset-bottom",
      );
    }
  });

  it.each([
    "/examples/triage-board/media/private.png",
    "/examples/triage-board/revisions/r3-aabbccdd.html",
    "/examples/triage-board/versions/v3.html",
  ])("does not allocate a container for an anonymous %s", async (pathname) => {
    const assetFetch = vi.fn(async () => new Response("not found", { status: 404 }));
    const env = environment({
      ASSETS: { fetch: assetFetch } as unknown as Fetcher,
    });

    const response = await worker.fetch(
      new Request(`https://leaf.page${pathname}`),
      env,
      executionContext(),
    );

    expect(response.status).toBe(404);
    expect(assetFetch).toHaveBeenCalledOnce();
    expect(getByName).not.toHaveBeenCalled();
    expect(response.headers.get("Set-Cookie")).toBeNull();
  });

  it.each([null, "v1", "stale"])(
    "serves fresh initial state while reusing only matching data (%s)",
    async (version) => {
      const env = environment();

      const response = await worker.fetch(
        new Request("https://leaf.page/examples/triage-board/api/state", {
          headers: version ? { "Leaf-Data-Version": version } : {},
        }),
        env,
        executionContext(),
      );

      expect(getByName).not.toHaveBeenCalled();
      expect(response.headers.get("Set-Cookie")).toBeNull();
      expect(response.headers.get("Leaf-Session")).toBe("passive");
      expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
      expect(response.headers.get("Leaf-Session-Reference")).toMatch(/^\d{12}$/);
      expect(response.headers.get("Leaf-Release")).toBe(RELEASE);
      const state = await response.json<Pick<ServedState, "taken" | "now" | "data">>();
      expect(state).toMatchObject({ reading: "published" });
      expect(state.taken).toBeGreaterThan(0);
      expect(state.now).not.toBe("2000-01-01T00:00:00Z");
      expect(state.data).toEqual(
        version === "v1" ? { version: "v1" } : PUBLISHED_READING.data,
      );
    },
  );

  it("keeps an identified but inactive user on passive edge state", async () => {
    const sessionId = "1a".repeat(16);
    const response = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/state", {
        headers: {
          Cookie: `__Host-leaf-page=${sessionId}`,
          // A release the edge is not serving, so the answer below tells a stamp
          // of the deployed release apart from an echo of the request.
          "Leaf-Release": "b".repeat(64),
        },
      }),
      environment(),
      executionContext(),
    );

    expect(response.headers.get("Leaf-Session")).toBe("passive");
    expect(response.headers.get("Leaf-Session-Reference")).toBe("698925386266");
    // The edge names the deployed release whatever a container is running, so a
    // user asking after a release learns nothing about one from this answer.
    expect(response.headers.get("Leaf-Release")).toBe(RELEASE);
    expect(getByName).not.toHaveBeenCalled();
  });

  it("keeps a page made active at an earlier page protocol or store format passive", async () => {
    const sessionId = "1c".repeat(16);
    const cookie = `__Host-leaf-page=${sessionId}; ${activeMarker("/examples/triage-board", `${PROTOCOL - 1}.${STORE_FORMAT}`)}`;
    const env = environment({
      ASSETS: {
        fetch: async () =>
          new Response("<!doctype html><title>New published release</title>", {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      } as unknown as Fetcher,
    });
    const document = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/", {
        headers: { Cookie: cookie },
      }),
      env,
      executionContext(),
    );
    expect(await document.text()).toContain("New published release");
    expect(document.headers.get("Leaf-Release")).toBe(RELEASE);
    const state = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/state", {
        headers: { Cookie: cookie },
      }),
      env,
      executionContext(),
    );
    expect(state.headers.get("Leaf-Session")).toBe("passive");
    expect(await state.json()).toMatchObject({ reading: "published" });
    expect(getByName).not.toHaveBeenCalled();
  });

  it("keeps optional reader snapshots passive until their page is active", async () => {
    const sessionId = "1d".repeat(16);
    const env = environment();
    const containerFetch = vi.fn(
      async (_request: Request) => new Response(null, { status: 204 }),
    );
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const report = (cookie?: string) =>
      worker.fetch(
        new Request("https://leaf.page/examples/triage-board/api/reader", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(cookie ? { Cookie: cookie } : {}),
          },
          body: "{}",
        }),
        env,
        executionContext(),
      );
    for (const cookie of [
      undefined,
      `__Host-leaf-page=${sessionId}`,
      `__Host-leaf-page=${sessionId}; ${activeMarker("/examples/triage-board", `${PROTOCOL - 1}.${STORE_FORMAT}`)}`,
      `__Host-leaf-page=${sessionId}; ${activeMarker("/")}`,
    ]) {
      const response = await report(cookie);
      expect(response.status).toBe(204);
      expect(response.headers.get("Leaf-Session")).not.toBe("active");
      expect(response.headers.get("Set-Cookie")).toBeNull();
    }
    expect(getByName).not.toHaveBeenCalled();
    expect(containerFetch).not.toHaveBeenCalled();

    const active = await report(
      `__Host-leaf-page=${sessionId}; ${activeMarker("/examples/triage-board")}`,
    );
    expect(active.status).toBe(204);
    expect(active.headers.get("Set-Cookie")).toBeNull();
    expect(getByName).toHaveBeenCalledWith(containerId(sessionId));
    expect(containerFetch).toHaveBeenCalledOnce();
  });

  it("answers reads unrecorded until their page is active", async () => {
    const sessionId = "1e".repeat(16);
    const attempt = "read-attempt-0001";
    const env = environment();
    const containerFetch = vi.fn(async (_request: Request) =>
      Response.json({
        ok: true,
        event: { id: "1f".repeat(16), attempt, kind: "read", revision: 1 },
        needs_reply: false,
        state: { events: [], activity: { answers: [] } },
      }),
    );
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const read = (cookie?: string) =>
      worker.fetch(
        new Request("https://leaf.page/examples/triage-board/api/event", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(cookie ? { Cookie: cookie } : {}),
          },
          body: JSON.stringify({
            kind: "read",
            attempt,
            messages: [{ message: "reply-1", version: "v1" }],
          }),
        }),
        env,
        executionContext(),
      );
    for (const cookie of [
      undefined,
      `__Host-leaf-page=${sessionId}`,
      `__Host-leaf-page=${sessionId}; ${activeMarker("/examples/triage-board", `${PROTOCOL - 1}.${STORE_FORMAT}`)}`,
      `__Host-leaf-page=${sessionId}; ${activeMarker("/")}`,
    ]) {
      const response = await read(cookie);
      // A final refusal, so the tab doesn't send these reads again this visit.
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        ok: false,
        final: true,
        error: expect.any(String),
        findings: [],
        attempt,
      });
      expect(response.headers.get("Leaf-Session")).toBe("passive");
      expect(response.headers.get("Set-Cookie")).toBeNull();
    }
    expect(getByName).not.toHaveBeenCalled();

    const active = await read(
      `__Host-leaf-page=${sessionId}; ${activeMarker("/examples/triage-board")}`,
    );
    expect(active.status).toBe(200);
    expect(getByName).toHaveBeenCalledWith(containerId(sessionId));
    expect(containerFetch).toHaveBeenCalledOnce();
  });

  it("activates a container for a private read the edge cannot answer", async () => {
    const sessionId = "1b".repeat(16);
    const containerFetch = vi.fn(async (_request: Request) =>
      Response.json(
        { browser: { basis: { through_seq: 0 } } },
        { headers: { "Leaf-Layer": LAYER, "Leaf-Session": "active" } },
      ),
    );
    getByName.mockReturnValue({ fetch: containerFetch } as never);

    const response = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/view?revision=2", {
        headers: { Cookie: `__Host-leaf-page=${sessionId}` },
      }),
      environment(),
      executionContext(),
    );

    expect(containerFetch).toHaveBeenCalledOnce();
    expect(response.headers.get("Leaf-Session")).toBe("active");
    expect(response.headers.get("Leaf-Session-Reference")).toBe("610422516507");
    expect(response.headers.getSetCookie()).toEqual([
      `__Host-leaf-page=${sessionId}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=604800`,
      `__Host-leaf-active-page-examples%2Ftriage-board=${SCOPE}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=604800`,
    ]);
  });

  it("leaves the reader passive when their container never answered", async () => {
    const sessionId = "1c".repeat(16);
    // The Containers SDK's own failure, as for a container that exited while starting:
    // no answer from its server, so nothing in the container holds the page.
    const containerFetch = vi.fn(
      async (_request: Request) =>
        new Response("Failed to start container", { status: 500 }),
    );
    getByName.mockReturnValue({ fetch: containerFetch } as never);

    const response = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/view?revision=2", {
        headers: { Cookie: `__Host-leaf-page=${sessionId}` },
      }),
      environment(),
      executionContext(),
    );

    expect(containerFetch).toHaveBeenCalledOnce();
    expect(response.status).toBe(500);
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(response.headers.get("Leaf-Session")).toBeNull();
  });

  it("routes concurrent first uploads through the identity minted by the document", async () => {
    const containerFetch = vi.fn(async (_request: Request) =>
      Response.json(
        { path: "/media/0123456789abcdef.png" },
        { headers: { "Leaf-Layer": LAYER, "Leaf-Session": "active" } },
      ),
    );
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const env = environment({
      ASSETS: {
        fetch: async () =>
          new Response("<!doctype html><title>Leaf</title>", {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      } as unknown as Fetcher,
    });
    const document = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/"),
      env,
      executionContext(),
    );
    const cookie = document.headers.get("Set-Cookie")!;
    const reference = document.headers.get("Leaf-Session-Reference");
    expect(reference).toMatch(/^\d{12}$/);
    const sessionId = /__Host-leaf-page=([0-9a-f]{32})/.exec(cookie)![1]!;
    const upload = () =>
      worker.fetch(
        new Request("https://leaf.page/examples/triage-board/api/media", {
          method: "POST",
          headers: { Cookie: cookie, "Content-Type": "image/png" },
          body: new Uint8Array([1, 2, 3]),
        }),
        env,
        executionContext(),
      );

    const responses = await Promise.all([upload(), upload()]);

    expect(getByName).toHaveBeenNthCalledWith(1, containerId(sessionId));
    expect(getByName).toHaveBeenNthCalledWith(2, containerId(sessionId));
    expect(containerFetch).toHaveBeenCalledTimes(2);
    for (const response of responses) {
      expect(response.headers.get("Leaf-Session")).toBe("active");
      expect(response.headers.get("Leaf-Session-Reference")).toBe(reference);
      expect(response.headers.getSetCookie()).toEqual(
        copyCookies(sessionId, true, "/examples/triage-board", SCOPE, null),
      );
    }
  });

  it.each([
    ["", { "Leaf-View-Revision": "1" }],
    ["?revision=1", { "Leaf-View-Revision": "2" }],
  ])(
    "serves the requested historical revision from the release manifest: %s",
    async (query, headers) => {
      const env = environment();

      const response = await worker.fetch(
        new Request(`https://leaf.page/examples/triage-board/api/state${query}`, {
          headers,
        }),
        env,
        executionContext(),
      );

      expect(response.status).toBe(200);
      expect(vi.mocked(env.ASSETS.fetch).mock.calls[1]![0]).toMatchObject({
        url: "https://leaf.page/_leaf/state/examples--triage-board--r1.json",
      });
      expect(getByName).not.toHaveBeenCalled();
    },
  );

  it("answers a tab on a revision the page never had with its active state", async () => {
    const env = environment();
    const response = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/state", {
        headers: { "Leaf-View-Revision": "99" },
      }),
      env,
      executionContext(),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Leaf-Release")).not.toBeNull();
    expect(vi.mocked(env.ASSETS.fetch).mock.lastCall?.[0]).toMatchObject({
      url: "https://leaf.page/_leaf/state/examples--triage-board--r2.json",
    });
    expect(getByName).not.toHaveBeenCalled();
  });

  it("passes a static non-HTML asset through unchanged", async () => {
    const asset = new Response("body {}", {
      headers: { "Content-Type": "text/css" },
    });
    const env = environment({
      ASSETS: { fetch: async () => asset } as unknown as Fetcher,
    });

    const response = await worker.fetch(
      new Request("https://leaf.page/theme.css"),
      env,
      executionContext(),
    );

    expect(await response.text()).toBe("body {}");
    expect(response.headers.get("Content-Security-Policy")).toBeNull();
  });
});

describe("website event analytics", () => {
  it("records only canonical metadata for accepted events", async () => {
    const sessionId = "31".repeat(16);
    const eventId = "32".repeat(16);
    const attempt = "analytics-attempt";
    const writeDataPoint = vi.fn();
    const containerFetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          event: {
            id: eventId,
            attempt,
            kind: "action",
            verb: "choose",
            revision: 2,
            detail: { private: "not analytics" },
          },
          needs_reply: false,
          state: {
            events: [
              {
                id: eventId,
                attempt,
                kind: "action",
                verb: "choose",
                revision: 2,
                detail: { private: "not analytics" },
              },
            ],
            activity: { answers: [] },
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ ok: false, error: "refused", final: true }, { status: 400 }),
      );
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const env = environment({ WEBSITE_EVENTS: { writeDataPoint } });
    const request = (body: object) =>
      worker.fetch(
        new Request("https://leaf.page/examples/triage-board/api/event", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `__Host-leaf-page=${sessionId}`,
          },
          body: JSON.stringify(body),
        }),
        env,
        executionContext(),
      );

    await request({
      kind: "action",
      attempt,
      widget: "private-widget-id",
      verb: "choose",
      revision: 2,
      detail: { private: "user input" },
    });
    await request({ kind: "action", attempt: "refused-attempt" });

    expect(writeDataPoint).toHaveBeenCalledOnce();
    expect(writeDataPoint).toHaveBeenCalledWith({
      indexes: [eventId],
      blobs: [
        "/examples/triage-board",
        "example",
        "action",
        "choose",
        RELEASE,
        "663359381809",
      ],
      doubles: [2, 0],
    });
  });
});

describe("page faults", () => {
  const send = (cookie: string, body: object) =>
    worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          // A tab still on the release before a deploy, so the record tells the
          // document's release apart from the edge's.
          "Leaf-Release": "b".repeat(64),
        },
        body: JSON.stringify(body),
      }),
      environment(),
      executionContext(),
    );

  it("logs a passive reader's page fault at the edge without activating a container", async () => {
    const sessionId = "13".repeat(16);
    const containerFetch = vi.fn();
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const response = await send(`__Host-leaf-page=${sessionId}`, {
        kind: "error",
        revision: 3,
        text: `syntax highlight failed: ${"x".repeat(400)}`,
      });

      expect(response.status).toBe(204);
      expect(response.headers.get("Leaf-Session")).toBe("passive");
      expect(response.headers.get("Leaf-Release")).toBe(RELEASE);
      expect(response.headers.get("Set-Cookie")).toBeNull();
      expect(containerFetch).not.toHaveBeenCalled();
      expect(logged).toHaveBeenCalledOnce();
      const record = logged.mock.calls[0]![0];
      expect(record).toMatchObject({
        component: "leaf-page-error",
        event: "browser_page_error",
        reference: "318445474579",
        route: "/examples/triage-board",
        release: "b".repeat(64),
        currentRelease: RELEASE,
        revision: 3,
      });
      expect(record.reason).toHaveLength(300);
      expect(record.reason.startsWith("syntax highlight failed: x")).toBe(true);
    } finally {
      logged.mockRestore();
    }
  });

  it("keeps an active session's faults and a passive reader's gestures in the container", async () => {
    const sessionId = "14".repeat(16);
    const containerFetch = vi.fn(async (_request: Request) =>
      Response.json({
        ok: true,
        event: { id: "15".repeat(16), kind: "comment", revision: 1 },
        needs_reply: false,
        state: { events: [], activity: { answers: [] } },
      }),
    );
    getByName.mockReturnValue({ fetch: containerFetch } as never);

    await send(
      `__Host-leaf-page=${sessionId}; ${activeMarker("/examples/triage-board")}`,
      {
        kind: "error",
        text: "a widget failed",
      },
    );
    await send(`__Host-leaf-page=${sessionId}`, {
      kind: "comment",
      attempt: "a-comment",
      text: "hello",
    });

    expect(containerFetch).toHaveBeenCalledTimes(2);
    const bodies = await Promise.all(
      containerFetch.mock.calls.map(([request]) => request.json()),
    );
    expect(bodies).toMatchObject([{ kind: "error" }, { kind: "comment" }]);
  });
});

const IMAGE = "registry.cloudflare.com/account/leaf-website@sha256:" + "c".repeat(64);
const SESSION_OBJECT = "0a".repeat(32);

// The parts of a session object's state the tests below drive: its storage, its
// container, its name for itself and its outbound entrypoint, and the gate that holds
// other requests while one claims it. The container answers its health route at
// once, and sends every other request to `forwardedContainerFetch`.
function sessionContext(storage: DurableObjectStorage, id = SESSION_OBJECT) {
  const container = {
    running: false,
    images: { leaf: IMAGE },
    start: vi.fn((_options: ContainerStartupOptions) => {
      container.running = true;
    }),
    monitor: vi.fn(async () => {}),
    destroy: vi.fn(async () => {
      container.running = false;
    }),
    setInactivityTimeout: vi.fn(async (_ms: number) => {}),
    interceptOutboundHttps: vi.fn(async (_host: string, _outbound: unknown) => {}),
    interceptAllOutboundHttp: vi.fn(async (_outbound: unknown) => {}),
    getTcpPort: vi.fn((_port: number) => ({
      fetch: async (url: string, init?: Request) =>
        url === "http://container/health"
          ? new Response("ok")
          : forwardedContainerFetch(init!),
    })),
  };
  return {
    storage,
    container,
    id: { toString: () => id },
    exports: {
      SessionOutbound: vi.fn((options: { props: { session: string } }) => options),
    },
    blockConcurrencyWhile: <T>(operation: () => Promise<T>) => operation(),
  };
}

// A session object whose container its first request started.
async function startedSession(storage: DurableObjectStorage, env = environment()) {
  const ctx = sessionContext(storage);
  const session = new VisitorSession(ctx as never, env);
  await session.fetch(new Request("https://leaf.page/"));
  expect(ctx.container.running).toBe(true);
  forwardedContainerFetch.mockClear();
  return { ctx, session };
}

// A call a container on this release makes to its session's page store.
function storeCall(path: string, body: string | Uint8Array): StoreCall {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  return { method: "PUT", path, release: RELEASE, body: bytes.slice().buffer };
}

// Commit `responses` as a page's saved responses, by their paths under its `root`, as
// a container on this release publishes them (`Publications` in
// `worker/server/storage.ts`).
async function savePage(
  session: VisitorSession,
  root: string,
  responses: Record<string, Response>,
) {
  const blobs = new Map<string, Uint8Array>();
  const saved: Record<string, { headers: Record<string, string>; chunks: string[] }> =
    {};
  for (const [path, response] of Object.entries(responses)) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = await sha256Hex(bytes);
    blobs.set(digest, bytes);
    saved[path] = { headers: Object.fromEntries(response.headers), chunks: [digest] };
  }
  const publication = { root, record: {}, responses: saved };
  const prepared = (await (
    await session.pageStore(storeCall("/prepare", JSON.stringify(publication)))
  ).json()) as { identity: string; missing: string[] };
  for (const digest of prepared.missing)
    await session.pageStore(storeCall(`/blobs/${digest}`, blobs.get(digest)!));
  await session.pageStore(
    storeCall("/publication", JSON.stringify({ root, identity: prepared.identity })),
  );
}

// The container's outbound requests as the session object `containerId` names routes
// them.
function outbound(
  request: Request,
  env: Env,
  { containerId }: { containerId: string },
) {
  return new SessionOutbound(
    { ...executionContext(), props: { session: containerId } } as never,
    env,
  ).fetch(request);
}

// A model request with the fields the container's Codex sends, and its tools where it
// puts them.
function modelRequest(
  fields: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  const tools = [
    {
      type: "namespace",
      name: "functions",
      tools: [
        { type: "custom", name: "exec" },
        { type: "function", name: "wait" },
      ],
    },
  ];
  return new Request("https://api.openai.com/v1/responses", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: HOSTED_MODEL,
      stream: true,
      reasoning: { effort: "low", context: "all_turns" },
      store: false,
      input: [
        { type: "additional_tools", role: "developer", tools },
        { type: "message", role: "user", content: [] },
      ],
      ...fields,
    }),
  });
}

describe("website page agent", () => {
  it("starts the container on this release's image, sealed but for its own routes", async () => {
    const { storage, close } = sqliteStorage();
    try {
      const { ctx } = await startedSession(storage);
      expect(ctx.container.start).toHaveBeenCalledExactlyOnceWith({
        image: IMAGE,
        instance: { vcpu: 1, memoryMib: 3072, diskMb: 4000 },
        enableInternet: false,
        env: {
          LEAF_AGENT: "Agent",
          OPENAI_API_KEY: "leaf-outbound-proxy",
          CODEX_CA_CERTIFICATE: "/etc/cloudflare/certs/cloudflare-containers-ca.crt",
          LEAF_PAGE_STORE_URL: "https://leaf-state.internal",
        },
      });
      expect(ctx.container.setInactivityTimeout).toHaveBeenCalledWith(600_000);
      const routes = { props: { session: SESSION_OBJECT } };
      expect(ctx.container.interceptOutboundHttps).toHaveBeenCalledWith("*", routes);
      expect(ctx.container.interceptAllOutboundHttp).toHaveBeenCalledWith(routes);
      for (const host of ["example.com", "169.254.169.254"]) {
        const refused = await outbound(new Request(`https://${host}/`), environment(), {
          containerId: SESSION_OBJECT,
        });
        expect(refused.status).toBe(520);
      }
    } finally {
      close();
    }
  });

  it("starts one container for the requests that arrive while it starts", async () => {
    const { storage, close } = sqliteStorage();
    try {
      const ctx = sessionContext(storage);
      let listening!: () => void;
      const ready = new Promise<void>((resolve) => (listening = resolve));
      let checks = 0;
      ctx.container.getTcpPort.mockImplementation(() => ({
        fetch: async (url: string, init?: Request) => {
          if (url !== "http://container/health") return forwardedContainerFetch(init!);
          checks += 1;
          if (checks === 1) throw new Error("the container is not listening");
          await ready;
          return new Response("ok");
        },
      }));
      const session = new VisitorSession(ctx as never, environment());
      const reads = [1, 2, 3].map(() =>
        session.fetch(
          new Request("https://leaf.page/examples/triage-board/api/stream"),
        ),
      );
      await vi.waitFor(() => expect(checks).toBe(2));
      listening();
      for (const read of await Promise.all(reads))
        expect(await read.text()).toBe("container");
      expect(ctx.container.start).toHaveBeenCalledOnce();
    } finally {
      close();
    }
  });

  it("starts again where the platform could not place the container, and answers a crash with its reason", async () => {
    const { storage, close } = sqliteStorage();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const ctx = sessionContext(storage);
      // The first start finds no instance to run on, as just after another stopped.
      let starts = 0;
      ctx.container.getTcpPort.mockImplementation(() => ({
        fetch: async (url: string, init?: Request) => {
          if (url !== "http://container/health") return forwardedContainerFetch(init!);
          if (starts === 1) {
            ctx.container.running = false;
            throw new Error("the container is not listening");
          }
          return new Response("ok");
        },
      }));
      ctx.container.start.mockImplementation(() => {
        starts += 1;
        ctx.container.running = true;
      });
      ctx.container.monitor.mockRejectedValue(
        new Error("there is no container instance that can be provided"),
      );
      const session = new VisitorSession(ctx as never, environment());
      const news = await session.fetch(
        new Request("https://leaf.page/examples/triage-board/api/stream"),
      );
      expect(await news.text()).toBe("container");
      expect(ctx.container.start).toHaveBeenCalledTimes(2);
      // A container's routes end with it, so the second has its own.
      expect(ctx.container.interceptAllOutboundHttp).toHaveBeenCalledTimes(2);
      expect(log).not.toHaveBeenCalled();

      // A server that exits is a fault the tab shows, not a wait.
      const crashed = Object.assign(new Error("Container exited with code 1"), {
        exitCode: 1,
      });
      const failing = sessionContext(storage);
      failing.container.getTcpPort.mockImplementation(() => ({
        fetch: async () => {
          failing.container.running = false;
          throw new Error("the container is not listening");
        },
      }));
      failing.container.monitor.mockRejectedValue(crashed);
      const response = await new VisitorSession(failing as never, environment()).fetch(
        new Request("https://leaf.page/examples/triage-board/api/stream"),
      );
      expect(response.status).toBe(500);
      expect(await response.text()).toBe(
        "Failed to start container: Container exited with code 1",
      );
      expect(failing.container.start).toHaveBeenCalledOnce();
      expect(log).toHaveBeenCalledExactlyOnceWith({
        component: "leaf-container",
        event: "http_error",
        method: "GET",
        status: 500,
        source: "start",
        detail: "Container exited with code 1",
        retried: false,
      });

      // An unplaced first attempt that already consumed the placement budget stops
      // instead of retrying past the deadline.
      log.mockClear();
      let now = 1_700_000_000_000;
      const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
      try {
        const slow = sessionContext(storage);
        slow.container.getTcpPort.mockImplementation(() => ({
          fetch: async () => {
            now += 15_000;
            slow.container.running = false;
            throw new Error("the container is not listening");
          },
        }));
        slow.container.monitor.mockRejectedValue(
          new Error("there is no container instance that can be provided"),
        );
        const exhausted = await new VisitorSession(slow as never, environment()).fetch(
          new Request("https://leaf.page/examples/triage-board/api/stream"),
        );
        expect(exhausted.status).toBe(503);
        expect(slow.container.start).toHaveBeenCalledOnce();
      } finally {
        clock.mockRestore();
      }
    } finally {
      log.mockRestore();
      close();
    }
  });

  it("identifies container failure responses without logging private data", async () => {
    const { storage, close } = sqliteStorage();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { session } = await startedSession(storage);
      for (const [body, headers, expected] of [
        ["private-page-content-and-secret".repeat(100), {}, "unclassified"],
        ["private-adapter-error", { "Leaf-Session": "active" }, "adapter"],
      ] as const) {
        forwardedContainerFetch.mockResolvedValueOnce(
          new Response(body, { status: 500, headers }),
        );
        const response = await session.fetch(
          new Request(
            "https://leaf.page/examples/triage-board/api/state?private=secret",
          ),
        );
        expect(response.status).toBe(500);
        expect(await response.text()).toBe(body);
        expect(log).toHaveBeenLastCalledWith({
          component: "leaf-container",
          event: "http_error",
          method: "GET",
          status: 500,
          source: expected,
          retried: false,
        });
      }
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/private|secret/);
      log.mockClear();
      forwardedContainerFetch.mockResolvedValueOnce(new Response("healthy"));
      expect(
        await (await session.fetch(new Request("https://leaf.page/"))).text(),
      ).toBe("healthy");
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      close();
    }
  });

  it("resends a read, a reader snapshot or a draft once when the container connection drops, but no other write", async () => {
    const { storage, close } = sqliteStorage();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { session } = await startedSession(storage);
      const url = "https://leaf.page/examples/triage-board/api/stream?private=secret";
      const lost = "Network connection lost.";
      forwardedContainerFetch
        .mockRejectedValueOnce(new Error(lost))
        .mockResolvedValueOnce(new Response("stream"));
      const response = await session.fetch(new Request(url));
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("stream");
      expect(forwardedContainerFetch).toHaveBeenCalledTimes(2);
      expect(log).toHaveBeenCalledExactlyOnceWith({
        component: "leaf-container",
        event: "http_error",
        method: "GET",
        status: 500,
        source: "disconnected",
        detail: lost,
        retried: true,
      });

      // A second loss reaches the caller rather than retrying again.
      forwardedContainerFetch.mockClear();
      forwardedContainerFetch
        .mockRejectedValueOnce(new Error(lost))
        .mockRejectedValueOnce(new Error(lost));
      expect((await session.fetch(new Request(url))).status).toBe(500);
      expect(forwardedContainerFetch).toHaveBeenCalledTimes(2);
      expect(
        log.mock.calls
          .slice(1)
          .map(([record]) => (record as { retried: boolean }).retried),
      ).toEqual([true, false]);

      forwardedContainerFetch.mockClear();
      forwardedContainerFetch.mockRejectedValueOnce(new Error(lost));
      const write = await session.fetch(
        new Request("https://leaf.page/examples/triage-board/api/media", {
          method: "POST",
          body: "bytes",
        }),
      );
      expect(write.status).toBe(500);
      expect(forwardedContainerFetch).toHaveBeenCalledOnce();
      expect(log).toHaveBeenLastCalledWith({
        component: "leaf-container",
        event: "http_error",
        method: "POST",
        status: 500,
        source: "disconnected",
        detail: lost,
        retried: false,
      });

      // A reader snapshot replaces `reader.json` atomically, and a draft names its
      // generation, so resending either on a lost connection is safe.
      for (const [path, body] of [
        [
          "reader",
          '{"viewport":{"width":1280,"height":800},"color_scheme":"light","user_agent":"Chrome"}',
        ],
        [
          "draft",
          '{"context":"new","expect":[],"record":{"attempt":"a1","text":"Bread"}}',
        ],
      ] as const) {
        forwardedContainerFetch.mockClear();
        forwardedContainerFetch
          .mockRejectedValueOnce(new Error(lost))
          .mockResolvedValueOnce(new Response(null, { status: 204 }));
        const sent = await session.fetch(
          new Request(`https://leaf.page/examples/triage-board/api/${path}`, {
            method: "POST",
            body,
          }),
        );
        expect(sent.status).toBe(204);
        expect(forwardedContainerFetch).toHaveBeenCalledTimes(2);
        const resent = forwardedContainerFetch.mock.calls[1]![0] as Request;
        expect(await resent.text()).toBe(body);
        expect(log).toHaveBeenLastCalledWith({
          component: "leaf-container",
          event: "http_error",
          method: "POST",
          status: 500,
          source: "disconnected",
          detail: lost,
          retried: true,
        });
      }
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/private|secret/);
    } finally {
      log.mockRestore();
      close();
    }
  });

  it("verifies Leaf-Body-SHA256, retries a corrupted read once without probing health, and refuses a corrupted write", async () => {
    const { storage, close } = sqliteStorage();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { ctx, session } = await startedSession(storage);
      let healthChecks = 0;
      ctx.container.getTcpPort.mockImplementation(() => ({
        fetch: async (url: string, init?: Request) => {
          if (url === "http://container/health") {
            healthChecks += 1;
            return new Response("ok");
          }
          return forwardedContainerFetch(init!);
        },
      }));
      const intactBody = "export const ok = 1;\n";
      const intactDigest = await sha256Hex(new TextEncoder().encode(intactBody));
      const corruptedBody = "const ok = 1;\nexport ";

      // Corrupted first GET retries immediately and returns the intact body with
      // the internal digest header stripped.
      forwardedContainerFetch
        .mockResolvedValueOnce(
          new Response(corruptedBody, {
            status: 200,
            headers: {
              "Content-Type": "application/javascript; charset=utf-8",
              "Leaf-Body-SHA256": intactDigest,
            },
          }),
        )
        .mockResolvedValueOnce(
          new Response(intactBody, {
            status: 200,
            headers: {
              "Content-Type": "application/javascript; charset=utf-8",
              "Leaf-Body-SHA256": intactDigest,
            },
          }),
        );
      const response = await session.fetch(
        new Request(
          "https://leaf.page/examples/triage-board/revisions/deadbeef/page/app.js",
        ),
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(intactBody);
      expect(response.headers.get("Leaf-Body-SHA256")).toBeNull();
      expect(forwardedContainerFetch).toHaveBeenCalledTimes(2);
      expect(healthChecks).toBe(0);
      expect(log).toHaveBeenCalledExactlyOnceWith({
        component: "leaf-container",
        event: "http_error",
        method: "GET",
        status: 502,
        source: "corrupted",
        detail: expect.stringContaining("digest mismatch"),
        retried: true,
      });

      // Corruption on both attempts never delivers corrupted bytes.
      forwardedContainerFetch.mockClear();
      log.mockClear();
      forwardedContainerFetch
        .mockResolvedValueOnce(
          new Response(corruptedBody, {
            status: 200,
            headers: { "Leaf-Body-SHA256": intactDigest },
          }),
        )
        .mockResolvedValueOnce(
          new Response(corruptedBody, {
            status: 200,
            headers: { "Leaf-Body-SHA256": intactDigest },
          }),
        );
      const bothCorrupted = await session.fetch(
        new Request(
          "https://leaf.page/examples/triage-board/revisions/deadbeef/page/app.js",
        ),
      );
      expect(bothCorrupted.status).toBe(502);
      expect(forwardedContainerFetch).toHaveBeenCalledTimes(2);

      // A corrupted non-idempotent POST is refused with 502 rather than retried.
      forwardedContainerFetch.mockClear();
      log.mockClear();
      forwardedContainerFetch.mockResolvedValueOnce(
        new Response(corruptedBody, {
          status: 200,
          headers: { "Leaf-Body-SHA256": intactDigest },
        }),
      );
      const write = await session.fetch(
        new Request("https://leaf.page/examples/triage-board/api/event", {
          method: "POST",
          body: '{"kind":"comment"}',
        }),
      );
      expect(write.status).toBe(502);
      expect(forwardedContainerFetch).toHaveBeenCalledOnce();
      expect(log).toHaveBeenLastCalledWith({
        component: "leaf-container",
        event: "http_error",
        method: "POST",
        status: 502,
        source: "corrupted",
        detail: expect.stringContaining("digest mismatch"),
        retried: false,
      });
    } finally {
      log.mockRestore();
      close();
    }
  });

  it("waits out a lost connection once for every read that met it", async () => {
    const { storage, close } = sqliteStorage();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { ctx, session } = await startedSession(storage);
      let checks = 0;
      let lost = 3;
      ctx.container.getTcpPort.mockImplementation(() => ({
        fetch: async (url: string, init?: Request) => {
          if (url === "http://container/health") {
            checks += 1;
            return new Response("ok");
          }
          if (lost-- > 0) throw new Error("Network connection lost.");
          return forwardedContainerFetch(init!);
        },
      }));
      const reads = await Promise.all(
        [1, 2, 3].map(() =>
          session.fetch(
            new Request("https://leaf.page/examples/triage-board/api/stream"),
          ),
        ),
      );
      for (const read of reads) expect(await read.text()).toBe("container");
      expect(checks).toBe(1);
      expect(ctx.container.start).toHaveBeenCalledOnce();
    } finally {
      log.mockRestore();
      close();
    }
  });

  it("stops a container from before a deploy at the deploy's first request", async () => {
    const { storage, close } = sqliteStorage();
    try {
      const earlier = {
        ...environment(),
        ASSETS: {
          fetch: async () => Response.json({ ...MANIFEST, release: "b".repeat(64) }),
        } as unknown as Fetcher,
      };
      const { ctx } = await startedSession(storage, earlier);
      ctx.container.start.mockClear();
      const destroy = vi.fn(async () => {
        ctx.container.running = false;
      });
      Object.assign(ctx.container, { destroy });
      // The deploy restarts the object on the new release's code; its container still
      // runs the earlier image.
      const session = new VisitorSession(ctx as never, environment());
      const state = () =>
        session.fetch(new Request("https://leaf.page/examples/triage-board/api/state"));
      expect(await (await state()).text()).toBe("container");
      expect(destroy).toHaveBeenCalledOnce();
      expect(ctx.container.start).toHaveBeenCalledOnce();
      // The container this release started stays.
      expect(await (await state()).text()).toBe("container");
      expect(destroy).toHaveBeenCalledOnce();
      expect(ctx.container.start).toHaveBeenCalledOnce();
    } finally {
      close();
    }
  });

  it("leaves a record another protocol wrote alone, and says the site is being updated", async () => {
    const { storage, close } = sqliteStorage();
    try {
      const ctx = sessionContext(storage);
      const session = new VisitorSession(ctx as never, environment());
      const edge = environment();
      const earlier = `${PROTOCOL - 1}.${STORE_FORMAT}`;
      Object.assign(edge, {
        ASSETS: {
          fetch: async () => Response.json({ ...MANIFEST, scope: earlier }),
        } as unknown as Fetcher,
      });
      getByName.mockReturnValue(session as never);
      const ask = (path: string, init: RequestInit = {}) =>
        worker.fetch(
          new Request(`https://leaf.page/examples/triage-board/${path}`, {
            ...init,
            headers: {
              Cookie: `__Host-leaf-page=${"0e".repeat(16)}; ${activeMarker("/examples/triage-board", earlier)}`,
            },
          }),
          edge,
          executionContext(),
        );
      const opened = await ask("");
      expect(opened.status).toBe(503);
      expect(opened.headers.get("Refresh")).toBe("2");
      expect(await opened.text()).toContain("leaf.page is being updated.");
      expect(opened.headers.get("Set-Cookie")).toBeNull();
      const sent = await ask("api/event", { method: "POST", body: "{}" });
      expect(sent.status).toBe(503);
      expect(ctx.container.start).not.toHaveBeenCalled();
    } finally {
      close();
    }
  });

  it("stops the container ten minutes after its visitor last did something, whatever their tab asks for", async () => {
    const { storage, close } = sqliteStorage();
    const now = vi.spyOn(Date, "now");
    const minute = 60_000;
    try {
      now.mockReturnValue(0);
      const { ctx, session } = await startedSession(storage);
      const page = "https://leaf.page/examples/triage-board";
      now.mockReturnValue(3 * minute);
      for (const [path, method] of [
        ["stream", "GET"],
        ["state", "GET"],
        ["reader", "POST"],
      ] as const) {
        await session.fetch(new Request(`${page}/api/${path}`, { method }));
        expect(await storage.getAlarm()).toBe(10 * minute);
      }
      now.mockReturnValue(4 * minute);
      await session.fetch(
        new Request(`${page}/api/event`, { method: "POST", body: "{}" }),
      );
      expect(await storage.getAlarm()).toBe(14 * minute);
      await session.alarm();
      expect(ctx.container.destroy).toHaveBeenCalledOnce();
      // A container the tab itself starts, for an answer its page is owed, stops too.
      now.mockReturnValue(20 * minute);
      await session.fetch(new Request(`${page}/api/stream`));
      expect(ctx.container.running).toBe(true);
      expect(await storage.getAlarm()).toBe(30 * minute);
    } finally {
      now.mockRestore();
      close();
    }
  });

  // Minutes into a test, as a clock reads them.
  const at = (minutes: number) => 1_800_000_000_000 + minutes * 60_000;

  // Visitors whose sessions share one `ContainerSlots`, at a time the test sets.
  function slottedSite() {
    const now = vi.spyOn(Date, "now").mockReturnValue(at(0));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const closes: (() => void)[] = [];
    const opened = () => {
      const { storage, close } = sqliteStorage();
      closes.push(close);
      return storage;
    };
    const slots = new ContainerSlots({ storage: opened() } as never, environment());
    const env = environment({ SLOTS: slotsBinding(slots) });
    const visitor = (id: string, address?: string) => {
      const storage = opened();
      const ctx = sessionContext(storage, id);
      const session = new VisitorSession(ctx as never, env);
      const asks = (path: string, init: RequestInit = {}) => {
        const headers = new Headers(init.headers);
        if (address !== undefined) headers.set("CF-Connecting-IP", address);
        return session.fetch(
          new Request(`https://leaf.page/examples/triage-board/${path}`, {
            ...init,
            headers,
          }),
        );
      };
      const comments = () => asks("api/event", { method: "POST", body: "{}" });
      return { ctx, storage, session, asks, comments };
    };
    const fill = (count: number, source: (each: number) => string) => {
      for (let each = 0; each < count; each += 1)
        expect(slots.take(`another ${each}`, source(each))).toBe(true);
    };
    const end = () => {
      for (const close of closes) close();
      log.mockRestore();
      now.mockRestore();
    };
    return { now, slots, visitor, fill, end };
  }

  it("runs 100 containers at once for one address and 1,000 for the site, and keeps those in use", async () => {
    const { now, slots, visitor, fill, end } = slottedSite();
    const office = "203.0.113.1";
    try {
      const first = visitor("first", office);
      const second = visitor("second", office);
      fill(99, () => office);
      expect((await first.comments()).status).toBe(200);
      const refused = await second.comments();
      expect(refused.status).toBe(503);
      // The tab puts the comment's words back and says why (`host/delivery.ts`).
      expect(await refused.json()).toEqual({
        ok: false,
        final: true,
        error: RATE_LIMITED,
        findings: [],
      });
      expect(second.ctx.container.start).not.toHaveBeenCalled();
      // A refused visitor with no copy leaves nothing behind.
      expect((await second.asks("api/drafts")).status).toBe(503);
      expect(second.storage.kv.get("last-visit")).toBeUndefined();
      expect(await second.storage.getAlarm()).toBeNull();
      const tables = second.storage.sql.exec("SELECT name FROM sqlite_master");
      expect(tables.toArray()).toEqual([]);

      // Requests that name no address are one source.
      for (let each = 0; each < 2; each += 1)
        expect((await visitor(`nowhere ${each}`).comments()).status).toBe(200);
      expect(slots.take("nowhere 2", "unknown")).toBe(true);
      for (let each = 3; each < 100; each += 1)
        slots.take(`nowhere ${each}`, "unknown");
      expect((await visitor("nowhere 100").comments()).status).toBe(503);

      // The site's other slots, from as many addresses as it takes.
      for (let each = 0; each < 800; each += 1)
        expect(slots.take(`site ${each}`, `198.51.100.${each % 200}`)).toBe(true);
      expect((await visitor("third", "192.0.2.1").comments()).status).toBe(503);

      // A slot ends once its container would have stopped, unless it is in use.
      now.mockReturnValue(at(9));
      await first.session.stay();
      expect(await first.ctx.storage.getAlarm()).toBe(at(19));
      now.mockReturnValue(at(11) - 1);
      expect((await second.comments()).status).toBe(503);
      now.mockReturnValue(at(11));
      expect((await second.comments()).status).toBe(200);
    } finally {
      end();
    }
  });

  it("stops a container whose slot has ended, and starts it again only in a free one", async () => {
    const { now, slots, visitor, fill, end } = slottedSite();
    const office = "203.0.113.1";
    try {
      const late = visitor("late", office);
      expect((await late.comments()).status).toBe(200);
      // Its alarm hasn't come, and the address's slots have all gone to others.
      now.mockReturnValue(at(12));
      fill(100, () => office);
      forwardedContainerFetch.mockClear();
      expect((await late.comments()).status).toBe(503);
      expect(forwardedContainerFetch).not.toHaveBeenCalled();
      expect(late.ctx.container.running).toBe(false);
      // Its visitor's own page waits for a slot as a page.
      const page = await late.asks("", { headers: { "Sec-Fetch-Mode": "navigate" } });
      expect(page.status).toBe(503);
      expect(page.headers.get("Refresh")).toBe("10");
      expect(await page.text()).toContain("leaf.page is busy right now.");
      slots.release("another 0");
      expect((await late.comments()).status).toBe(200);
    } finally {
      end();
    }
  });

  it("frees the slot of a container that didn't start, and outlasts the slots' failure by ten minutes", async () => {
    const { now, slots, visitor, end } = slottedSite();
    try {
      const crashing = visitor("crashing", "203.0.113.1");
      crashing.ctx.container.getTcpPort.mockImplementation(() => ({
        fetch: async () => {
          crashing.ctx.container.running = false;
          throw new Error("the container is not listening");
        },
      }));
      crashing.ctx.container.monitor.mockRejectedValue(
        Object.assign(new Error("Container exited with code 1"), { exitCode: 1 }),
      );
      expect((await crashing.comments()).status).toBe(500);
      expect(slots.renew("crashing")).toBe(false);
      // One that failed and won't stop is still running, so it keeps its slot.
      const stuck = visitor("stuck", "203.0.113.1");
      stuck.ctx.container.setInactivityTimeout.mockRejectedValue(new Error("lost"));
      stuck.ctx.container.destroy.mockRejectedValue(new Error("lost"));
      expect((await stuck.comments()).status).toBe(503);
      expect(slots.renew("stuck")).toBe(true);

      const running = visitor("running", "203.0.113.1");
      expect((await running.comments()).status).toBe(200);
      const fails = () => {
        throw new Error("Durable Object is overloaded.");
      };
      vi.spyOn(slots, "renew").mockImplementation(fails);
      vi.spyOn(slots, "take").mockImplementation(fails);
      now.mockReturnValue(at(5));
      expect((await running.comments()).status).toBe(200);
      expect(await running.storage.getAlarm()).toBe(at(10));
      const waits = await visitor("new", "203.0.113.1").comments();
      expect(waits.status).toBe(503);
      expect(await waits.text()).toBe(
        "Failed to start container: Durable Object is overloaded.",
      );
    } finally {
      end();
    }
  });

  it("deletes a copy seven days after its visitor last came, once its cookies have ended", async () => {
    const { storage, close } = sqliteStorage();
    const now = vi.spyOn(Date, "now");
    const hour = 60 * 60_000;
    const kept = COPY_KEPT * 1000;
    try {
      now.mockReturnValue(0);
      const { session } = await startedSession(storage);
      const visit = () =>
        session.fetch(new Request("https://leaf.page/examples/triage-board/api/state"));
      // The last visit, too soon after the one before it to be noted.
      const last = 24 * hour + 59 * 60_000;
      for (const at of [24 * hour, last]) {
        now.mockReturnValue(at);
        await visit();
      }
      const alarms = async () => {
        const at = await storage.getAlarm();
        now.mockReturnValue(at!);
        await session.alarm();
        return at!;
      };
      await alarms();
      const due = (await storage.getAlarm())!;
      expect(due).toBeGreaterThan(last + kept);
      expect(due).toBeLessThan(last + kept + 2 * hour);
      expect(storage.kv.get("last-visit")).toBe(24 * hour);
      await alarms();
      expect(storage.kv.get("last-visit")).toBeUndefined();
      expect(await storage.getAlarm()).toBeNull();
      // Whoever comes to the same object after that starts a copy of their own.
      expect((await visit()).status).toBe(200);
      expect(storage.kv.get("last-visit")).toBe(due);
    } finally {
      now.mockRestore();
      close();
    }
  });

  it("keeps a copy whose last visit was never noted", async () => {
    const { storage, close } = sqliteStorage();
    try {
      storage.kv.put("container-release", RELEASE);
      const session = new VisitorSession(
        sessionContext(storage) as never,
        environment(),
      );
      await session.alarm();
      expect(storage.kv.get("container-release")).toBe(RELEASE);
    } finally {
      close();
    }
  });

  it("sends a tab whose copy has gone back to the published page, and starts nothing", async () => {
    const answer = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/stream", {
        headers: { "Leaf-Release": RELEASE, "Leaf-View-Revision": "9" },
      }),
      environment(),
      executionContext(),
    );
    expect(answer.status).toBe(204);
    expect(answer.headers.get("Leaf-Release")).toBe("none");
    expect(answer.headers.getSetCookie()).toEqual([]);
    expect(getByName).not.toHaveBeenCalled();
  });

  it("opens the published page at an address that only a visitor's copy had", async () => {
    const missing = { fetch: async () => new Response("not found", { status: 404 }) };
    const env = environment();
    const site = env.ASSETS.fetch;
    env.ASSETS = {
      fetch: async (request: Request) =>
        new URL(request.url).pathname === "/_leaf/site.json"
          ? site(request)
          : missing.fetch(),
    } as unknown as Fetcher;
    const open = (path: string, headers: Record<string, string>) =>
      worker.fetch(
        new Request(`https://leaf.page${path}`, { headers }),
        env,
        executionContext(),
      );
    const page = "/examples/triage-board";
    const opened = await open(`${page}/versions/v9.html`, {
      "Sec-Fetch-Mode": "navigate",
    });
    expect(opened.status).toBe(302);
    expect(opened.headers.get("Location")).toBe(`https://leaf.page${page}/`);
    expect((await open(`${page}/versions/v9.html`, {})).status).toBe(404);
    expect(getByName).not.toHaveBeenCalled();
  });

  it("answers 404 for sample routes when the container is stopped", async () => {
    const { storage, close } = sqliteStorage();
    try {
      const ctx = sessionContext(storage);
      const session = new VisitorSession(ctx as never, environment());
      const sampleUrl = `https://leaf.page/examples/triage-board/api/samples/${"04".repeat(16)}~${"06".repeat(32)}/api/state`;
      for (const init of [
        { method: "GET" },
        { method: "POST", body: JSON.stringify({ kind: "comment" }) },
      ]) {
        const response = await session.fetch(
          new Request(sampleUrl, { ...init, headers: { Origin: "null" } }),
        );
        expect(response.status).toBe(404);
      }
      expect(ctx.container.start).not.toHaveBeenCalled();
    } finally {
      close();
    }
  });

  it("recalls saved content and private resources without starting the container", async () => {
    const { storage, close } = sqliteStorage();
    try {
      const ctx = sessionContext(storage);
      const session = new VisitorSession(ctx as never, environment());
      // The session has had a container, which saved its page.
      storage.kv.put("container-release", RELEASE);
      await savePage(session, "/examples/triage-board", {
        "api/state?revision=2": Response.json({
          saved: "comment and choice",
          taken: 1,
          data: {
            version: "v1",
            sources: { notes: { contract: "text", value: "Saved" } },
          },
        }),
        "api/stream": new Response("saved-reading"),
        "revisions/r3-private.html": new Response("<p>Private revision</p>"),
      });
      forwardedContainerFetch.mockClear();
      const state = await session.fetch(
        new Request("https://leaf.page/examples/triage-board/api/state", {
          headers: { "Leaf-View-Revision": "2", "Leaf-Data-Version": "v1" },
        }),
      );
      expect(state.headers.get("Leaf-State-Source")).toBe("durable");
      expect(await state.json()).toMatchObject({
        saved: "comment and choice",
        data: { version: "v1" },
      });
      expect(
        await (
          await session.fetch(
            new Request("https://leaf.page/examples/triage-board/api/stream"),
          )
        ).text(),
      ).toBe("saved-reading");
      expect(
        await (
          await session.fetch(
            new Request(
              "https://leaf.page/examples/triage-board/revisions/r3-private.html",
            ),
          )
        ).text(),
      ).toContain("Private revision");
      expect(
        (
          await session.fetch(
            new Request("https://leaf.page/examples/triage-board/api/reader", {
              method: "POST",
              body: "{}",
            }),
          )
        ).status,
      ).toBe(204);
      expect(forwardedContainerFetch).not.toHaveBeenCalled();
      expect(ctx.container.start).not.toHaveBeenCalled();
      ctx.container.running = true;
      expect(
        await (
          await session.fetch(
            new Request("https://leaf.page/examples/triage-board/api/stream"),
          )
        ).text(),
      ).toBe("container");
      expect(forwardedContainerFetch).toHaveBeenCalledOnce();
    } finally {
      close();
    }
  });

  it("gives the reading a saved document carries as the visit's first state answer", async () => {
    const { storage, close } = sqliteStorage();
    try {
      const ctx = sessionContext(storage);
      const env = environment();
      const session = new VisitorSession(ctx as never, env);
      getByName.mockReturnValue({
        fetch: (request: Request) => session.fetch(request),
      } as never);
      // What the container's server names on its answers, and in the answer each
      // document it serves carries.
      const named = {
        "Leaf-Session": "active",
        "Leaf-Release": RELEASE,
        "Leaf-Layer": LAYER,
        "Leaf-Server": "website",
      };
      const reading = (revision: number) => ({
        ...PUBLISHED_READING,
        reading: `saved at revision ${revision}`,
      });
      const carrying = (revision: number) =>
        servedDocument({ status: 200, headers: named, body: reading(revision) }, named);
      const fault = { status: 500, headers: named, body: { error: "KeyError: 'q'" } };
      // The session has had a container, which saved its page.
      storage.kv.put("container-release", RELEASE);
      await savePage(session, "/examples/triage-board", {
        "": carrying(2),
        "versions/v1.html": carrying(1),
        "versions/v2.html": servedDocument(fault, named),
        "api/state?revision=1": Response.json(reading(1), { headers: named }),
        "api/state?revision=2": Response.json(reading(2), { headers: named }),
      });
      const sessionId = "1c".repeat(16);
      const cookie = `__Host-leaf-page=${sessionId}; ${activeMarker("/examples/triage-board")}`;

      for (const [path, revision] of [
        ["/", 2],
        ["/versions/v1.html", 1],
      ] as const) {
        const requested = Date.now();
        const document = await worker.fetch(
          new Request(`https://leaf.page/examples/triage-board${path}`, {
            headers: { Cookie: cookie },
          }),
          env,
          executionContext(),
        );
        const state = await worker.fetch(
          new Request("https://leaf.page/examples/triage-board/api/state", {
            headers: { Cookie: cookie, "Leaf-View-Revision": String(revision) },
          }),
          env,
          executionContext(),
        );

        const answer = await carriedAnswer(document);
        expect(answer.headers).toEqual(leafHeaders(state));
        expect(answer.headers).toMatchObject({
          "leaf-session": "active",
          "leaf-session-reference": sessionReference(sessionId),
          "leaf-state-source": "durable",
        });
        expect(answer.body).toMatchObject({
          reading: `saved at revision ${revision}`,
        });
        expect(undated(answer.body)).toEqual(undated(await state.json<ServedState>()));
        expectDelivered(answer.body, requested);
      }
      const faulted = await worker.fetch(
        new Request("https://leaf.page/examples/triage-board/versions/v2.html", {
          headers: { Cookie: cookie },
        }),
        env,
        executionContext(),
      );
      expect(await carriedAnswer(faulted)).toEqual(fault);
      expect(ctx.container.start).not.toHaveBeenCalled();
    } finally {
      close();
    }
  });

  it("stores bounded binary chunks in the outbound proxy's owning session", async () => {
    const { storage, close } = sqliteStorage();
    try {
      const env = environment();
      const session = new VisitorSession(sessionContext(storage) as never, env);
      const pageStore = vi.spyOn(session, "pageStore");
      const get = vi.fn(() => session);
      const idFromString = vi.fn((id: string) => id);
      env.PAGES = { get, idFromString } as never;
      const bytes = new TextEncoder().encode("private saved bytes");
      const digest = Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString(
        "hex",
      );
      // Each request names the release its container runs, as the container does
      // (`makeStoreRequester` in `worker/server/storage.ts`).
      const ask = (
        path: string,
        init: RequestInit = {},
        release: string | null = RELEASE,
      ) =>
        outbound(
          new Request(`https://leaf-state.internal${path}`, {
            ...init,
            headers: {
              ...(init.headers as Record<string, string>),
              ...(release === null ? {} : { "Leaf-Release": release }),
            },
          }),
          env,
          { containerId: "trusted-owner" },
        );
      const absent = "f".repeat(64);
      const missing = () =>
        ask("/prepare", {
          method: "PUT",
          body: JSON.stringify({
            root: "/examples/triage-board",
            record: {
              "events.jsonl": { chunks: [digest, absent], modified: 1_700_000_000 },
            },
            responses: {},
          }),
        });
      expect(await (await missing()).json()).toEqual({
        identity: expect.stringMatching(/^[0-9a-f]{64}$/),
        missing: [digest, absent],
      });
      const put = await ask(`/blobs/${digest}`, {
        method: "PUT",
        body: bytes,
        headers: { Cookie: "__Host-leaf-page=another-user" },
      });
      expect(put.status).toBe(204);
      expect(await (await missing()).json()).toEqual({
        identity: expect.stringMatching(/^[0-9a-f]{64}$/),
        missing: [absent],
      });
      const publication = {
        root: "/examples/triage-board",
        record: { "events.jsonl": { chunks: [digest], modified: 1_700_000_000 } },
        responses: {},
      };
      const prepared = (await (
        await ask("/prepare", { method: "PUT", body: JSON.stringify(publication) })
      ).json()) as { identity: string };
      const committed = await ask("/publication", {
        method: "PUT",
        body: JSON.stringify({ root: publication.root, identity: prepared.identity }),
      });
      expect(committed.status).toBe(204);
      const drafts = { store: "store-1", version: 1, drafts: {}, cancelled: {} };
      const saved = await ask("/drafts", {
        method: "PUT",
        body: JSON.stringify({ root: publication.root, replaces: null, drafts }),
      });
      expect(await saved.json()).toEqual({ drafts });
      const snapshot = async () => {
        const answer = await ask("/records");
        expect(answer.headers.get("Content-Type")).toBe("application/x-tar");
        return readTar(answer.body!);
      };
      const entries = await snapshot();
      expect(entries.map(({ name }) => name)).toEqual(["records.json", digest]);
      expect(JSON.parse(new TextDecoder().decode(entries[0]!.data))).toEqual({
        records: { "/examples/triage-board": publication.record },
        drafts: { "/examples/triage-board": drafts },
      });
      expect(new TextDecoder().decode(entries[1]!.data)).toBe("private saved bytes");
      expect(idFromString.mock.calls.every(([id]) => id === "trusted-owner")).toBe(
        true,
      );
      // The runtime resends a call a dropped connection failed only when its arguments
      // can be sent again, which a streamed body can't.
      for (const [call] of pageStore.mock.calls) structuredClone(call);
      // A refusal reaches the container as an answer carrying its reason, which
      // a thrown handler would turn into a closed connection.
      const mismatched = await ask(`/blobs/${digest}`, {
        method: "PUT",
        body: new Uint8Array(1),
      });
      expect(mismatched.status).toBe(500);
      expect(await mismatched.text()).toBe(
        "page storage chunk digest does not match bytes",
      );
      // A container still on the previous image after a deploy reads nothing this
      // release shaped and writes nothing, and its refusal says so apart from a fault.
      for (const release of ["previous-release", null]) {
        const restore = await ask("/records", {}, release);
        expect(restore.status).toBe(409);
        expect(await restore.text()).toBe(`the page store serves release ${RELEASE}`);
        const write = await ask(
          "/drafts",
          {
            method: "PUT",
            body: JSON.stringify({
              root: publication.root,
              replaces: { store: drafts.store, version: drafts.version },
              drafts: { ...drafts, version: 2 },
            }),
          },
          release,
        );
        expect(write.status).toBe(409);
      }
      const held = await snapshot();
      expect(JSON.parse(new TextDecoder().decode(held[0]!.data)).drafts).toEqual({
        "/examples/triage-board": drafts,
      });
    } finally {
      close();
    }
  });

  it("holds a container to its session object's release, not the handler's", async () => {
    const { storage, close } = sqliteStorage();
    try {
      // For some seconds after a deploy the object can still run the previous code, and
      // so start the previous image, while the handler already runs the deployed code.
      const previous = { ...MANIFEST, release: "previous-release" };
      const objectEnv = {
        ...environment(),
        ASSETS: { fetch: async () => Response.json(previous) } as unknown as Fetcher,
      };
      const session = new VisitorSession(sessionContext(storage) as never, objectEnv);
      const env = environment();
      env.PAGES = { get: () => session, idFromString: (id: string) => id } as never;
      const restore = (release: string) =>
        outbound(
          new Request("https://leaf-state.internal/records", {
            headers: { "Leaf-Release": release },
          }),
          env,
          { containerId: "trusted-owner" },
        );
      expect((await restore("previous-release")).status).toBe(200);
      const refused = await restore(RELEASE);
      expect(refused.status).toBe(409);
      expect(await refused.text()).toBe(
        "the page store serves release previous-release",
      );
    } finally {
      close();
    }
  });

  it("keeps the OpenAI secret in the trusted outbound handler, and the container running", async () => {
    const env = environment();
    stay.mockClear();
    const upstream = vi.fn(async (_request: Request) => new Response("ok"));
    vi.stubGlobal("fetch", upstream);
    const response = await outbound(
      modelRequest({}, { Authorization: "Bearer leaf-outbound-proxy" }),
      env,
      { containerId: "user-container" },
    );

    expect(await response.text()).toBe("ok");
    expect(env.MODEL_RATE_LIMITER.limit).toHaveBeenCalledWith({
      key: "user-container",
    });
    const forwarded = upstream.mock.calls[0]![0];
    expect(forwarded.headers.get("Authorization")).toBe("Bearer test-key");
    expect(stay).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it("forwards only the hosted model's requests, at its standard rate", async () => {
    const upstream = vi.fn(async (_request: Request) => new Response("ok"));
    vi.stubGlobal("fetch", upstream);
    try {
      const status = async (fields: Record<string, unknown>) =>
        (
          await outbound(modelRequest(fields), environment(), {
            containerId: "user-container",
          })
        ).status;
      expect(await status({ service_tier: null })).toBe(200);
      expect(await upstream.mock.calls[0]![0].json()).toMatchObject({
        model: HOSTED_MODEL,
        input: [{ type: "additional_tools" }, { type: "message" }],
      });
      upstream.mockClear();
      const billedTool = [{ type: "image_generation" }];
      for (const fields of [
        { model: "gpt-6.3-astra" },
        { service_tier: "fast" },
        { background: true },
        { prompt_cache_options: { ttl: "12h" } },
        { prompt_cache_retention: "24h" },
        { reasoning: { effort: "low", mode: "pro" } },
        { tools: billedTool },
        { input: [{ type: "additional_tools", tools: billedTool }] },
        { input: [{ type: "configuration_update", tools: { add: billedTool } }] },
        { tools: [{ type: "namespace", name: "functions", tools: billedTool }] },
      ])
        expect([fields, await status(fields)]).toEqual([fields, 403]);
      expect(upstream).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("logs content-free model timings with the Codex turn", async () => {
    const env = environment();
    const responseBody = [
      'data: {"type":"response.created"}',
      "",
      'data: {"type":"response.output_item.added","item":{"type":"reasoning","content":"private reasoning"}}',
      "",
      'data: {"type":"response.completed","response":{"output":[{"content":"private answer"}]}}',
      "",
      "data: [DONE]",
      "",
    ].join("\r\n");
    const upstream = vi.fn(
      async () =>
        new Response(
          ReadableStream.from(
            Array.from(new TextEncoder().encode(responseBody), (byte) =>
              Uint8Array.of(byte),
            ),
          ),
          {
            headers: {
              "x-request-id": "upstream-request",
              "x-ratelimit-limit-tokens": "2000000",
              "x-ratelimit-remaining-tokens": "1900000",
            },
          },
        ),
    );
    vi.stubGlobal("fetch", upstream);
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const handler = outbound;

    try {
      const response = await handler(
        modelRequest(
          { instructions: "private prompt" },
          {
            "x-codex-turn-metadata": JSON.stringify({
              request_kind: "turn",
              thread_id: "app-thread",
              turn_id: "app-turn",
              workspace: "private workspace",
            }),
          },
        ),
        env,
        { containerId: "user-container" },
      );

      expect(await response.text()).toBe(responseBody);
      const records = logged.mock.calls.map(([record]) => record);
      expect(
        records.map((record) => (record as Record<string, unknown>).event),
      ).toEqual([
        "model_request_started",
        "model_response_headers",
        "model_response_first_output",
        "model_response_completed",
      ]);
      expect(records[0]).toMatchObject({
        component: "leaf-agent",
        containerId: "user-container",
        requestKind: "turn",
        threadId: "app-thread",
        turnId: "app-turn",
      });
      expect(records[1]).toMatchObject({
        tokenLimit: 2_000_000,
        tokensLeft: 1_900_000,
      });
      expect(records[2]).toMatchObject({
        responseEvent: "response.output_item.added",
        outputType: "reasoning",
        upstreamRequestId: "upstream-request",
      });
      expect(records[3]).toMatchObject({
        status: 200,
      });
      expect(JSON.stringify(records)).not.toContain("private");
    } finally {
      logged.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["with a 429", 429, false],
    ["inside the stream of a 200", 200, true],
  ])("spreads out the tries OpenAI's limit refuses %s", async (_, status, streamed) => {
    const error = {
      code: "rate_limit_exceeded",
      message: "Please try again in 317ms.",
    };
    const opening = "x".repeat(40_000);
    const refusal = streamed
      ? `retry: 500\n\n${[
          { type: "response.created", response: opening },
          { type: "response.in_progress", response: opening },
          { type: "error", error },
        ]
          .map((event) => `data: ${JSON.stringify(event)}\n\n`)
          .join("")}`
      : JSON.stringify({ error });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(refusal, { status, headers: { "retry-after": "1" } }),
      ),
    );
    const random = vi.spyOn(Math, "random");
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const waits = [];
      for (const drawn of [0, 0.999]) {
        random.mockReturnValue(drawn);
        const response = await outbound(modelRequest(), environment(), {
          containerId: "user-container",
        });
        expect(response.status).toBe(429);
        expect(await response.json()).toMatchObject({ error });
        waits.push(response.headers.get("retry-after"));
      }
      expect(waits).toEqual(["3", "9"]);
      const events = logged.mock.calls.map(([record]) => record);
      expect(events.at(-1)).toMatchObject({
        event: "model_response_refused",
        status,
        retryAfter: 9,
      });
      expect(events).toHaveLength(6);
    } finally {
      logged.mockRestore();
      random.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("passes on a stream whose error is not the account's limit", async () => {
    const body = 'data: {"type":"error","error":{"code":"server_error"}}\n\n';
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body)),
    );
    try {
      const response = await outbound(modelRequest(), environment(), {
        containerId: "user-container",
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(body);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("logs a model body Codex cancels with its bytes and idle time", async () => {
    const keepalive = new TextEncoder().encode('data: {"type":"keepalive"}\r\n\r\n');
    let upstreamCancelled = false;
    const upstream = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(keepalive);
            },
            cancel() {
              upstreamCancelled = true;
            },
          }),
          { headers: { "x-request-id": "upstream-request" } },
        ),
    );
    vi.stubGlobal("fetch", upstream);
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const handler = outbound;

    try {
      const response = await handler(modelRequest(), environment(), {
        containerId: "user-container",
      });
      const reader = response.body!.getReader();
      expect((await reader.read()).value).toEqual(keepalive);
      // Codex waits on a silent stream with a read pending when it cancels.
      const pending = reader.read();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await reader.cancel();
      expect((await pending).done).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 0));

      const records = logged.mock.calls.map(
        ([record]) => record as Record<string, unknown>,
      );
      expect(records.map((record) => record.event)).toEqual([
        "model_request_started",
        "model_response_headers",
        "model_response_first_output",
        "model_response_cancelled",
      ]);
      expect(records[3]).toMatchObject({
        bytes: keepalive.byteLength,
        idleMs: expect.any(Number),
        status: 200,
        upstreamRequestId: "upstream-request",
      });
      expect(upstreamCancelled).toBe(true);
    } finally {
      logged.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("logs and rethrows upstream model fetch failures with their original error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Network connection lost.");
      }),
    );
    const logged = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      await expect(
        outbound(modelRequest(), environment(), { containerId: "user-container" }),
      ).rejects.toThrow("Network connection lost.");
      const records = logged.mock.calls.map(
        ([record]) => record as Record<string, unknown>,
      );
      expect(records.map((record) => record.event)).toEqual([
        "model_request_started",
        "model_request_failed",
      ]);
      expect(records[1]).toMatchObject({ error: "TypeError" });
    } finally {
      logged.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("rejects other uses of the credential-injecting route", async () => {
    const handler = outbound;
    const response = await handler(
      new Request("https://api.openai.com/v1/files", { method: "POST" }),
      environment(),
      { containerId: "user-container" },
    );

    expect(response.status).toBe(403);
  });

  it("caps model calls from one user container", async () => {
    const denied = {
      limit: vi.fn(async () => ({ success: false })),
    } as unknown as RateLimit;
    const env = environment({ MODEL_RATE_LIMITER: denied });
    const upstream = vi.fn(async (_request: Request) => new Response("ok"));
    vi.stubGlobal("fetch", upstream);
    const handler = outbound;

    const request = modelRequest();
    const response = await handler(request, env, { containerId: "user-container" });

    expect(response.status).toBe(429);
    expect(request.bodyUsed).toBe(false);
    expect(upstream).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("never exposes the container's agent routes on the public origin", async () => {
    const env = environment();
    const response = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/_leaf/agent/start"),
      env,
      executionContext(),
    );

    expect(response.status).toBe(404);
    expect(getByName).not.toHaveBeenCalled();
  });

  it.each([
    ["product", "/api/event", "/"],
    ["example", "/examples/triage-board/api/event", "/examples/triage-board"],
  ])(
    "acknowledges an accepted %s-page event before its direct dispatch completes",
    async (_kind, pathname, route) => {
      const sessionId = "01".repeat(16);
      const sessionReference = "911497130241";
      const eventId = "02".repeat(16);
      const attempt = "user-attempt-01";
      let resolveAgentStart: (response: Response) => void = () => undefined;
      const agentStart = new Promise<Response>((resolve) => {
        resolveAgentStart = resolve;
      });
      const containerFetch = vi.fn(async (request: Request) => {
        if (new URL(request.url).pathname.endsWith("/api/event")) {
          return Response.json({
            ok: true,
            event: { id: eventId, attempt, kind: "comment", revision: 1 },
            needs_reply: true,
            state: {
              events: [{ id: eventId, attempt, kind: "comment", revision: 1 }],
              activity: { answers: [eventId] },
            },
          });
        }
        return agentStart;
      });
      getByName.mockReturnValue({ fetch: containerFetch } as never);
      const waitUntil = vi.fn();
      const env = environment();

      const response = await worker.fetch(
        new Request(`https://leaf.page${pathname}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": "203.0.113.1",
            Cookie: `__Host-leaf-page=${sessionId}`,
          },
          body: JSON.stringify({ kind: "comment", attempt }),
        }),
        env,
        executionContext(waitUntil),
      );

      expect(response.status).toBe(200);
      expect(waitUntil).toHaveBeenCalledOnce();

      resolveAgentStart(Response.json({ status: "started", thread: "codex-thread" }));
      await waitUntil.mock.calls[0]![0];
      expect(env.WEBSITE_EVENTS.writeDataPoint).toHaveBeenCalledWith({
        indexes: [eventId],
        blobs: [route, _kind, "comment", null, RELEASE, sessionReference],
        doubles: [1, 1],
      });

      const startRequest = containerFetch.mock.calls[1]![0];
      expect(await startRequest.json()).toEqual({ event: eventId });
      expect(JSON.stringify([...startRequest.headers])).not.toContain("test-key");
    },
  );

  it("starts the agent for a comment whose browser drops the request", async () => {
    const eventId = "03".repeat(16);
    let admit: (response: Response) => void = () => undefined;
    const admitted = new Promise<Response>((resolve) => {
      admit = resolve;
    });
    const containerFetch = vi
      .fn()
      .mockReturnValueOnce(admitted)
      .mockResolvedValueOnce(
        Response.json({ status: "started", thread: "codex-thread" }),
      );
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const waitUntil = vi.fn();

    // The browser drops this request once a state reading shows it the event
    // (`browser/runtime/host/delivery.ts`, `deliver`), which can come before the answer,
    // and the runtime then cancels whatever `waitUntil` doesn't hold.
    void worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `__Host-leaf-page=${"04".repeat(16)}`,
        },
        body: JSON.stringify({ kind: "comment", attempt: "dropped-attempt-1" }),
      }),
      environment(),
      executionContext(waitUntil),
    );
    await vi.waitFor(() => expect(waitUntil).toHaveBeenCalledOnce());
    admit(
      Response.json({
        ok: true,
        event: { id: eventId, attempt: "dropped-attempt-1", kind: "comment" },
        needs_reply: true,
      }),
    );
    await waitUntil.mock.calls[0]![0];

    expect(await containerFetch.mock.calls[1]![0].json()).toEqual({ event: eventId });
  });

  it("does not dispatch work after Leaf says the accepted event is settled", async () => {
    const sessionId = "06".repeat(16);
    const attempt = "settled-attempt-1";
    const containerFetch = vi.fn(async () =>
      Response.json({
        ok: true,
        event: { id: "07".repeat(16), attempt, kind: "comment", revision: 1 },
        needs_reply: false,
        state: {
          events: [{ id: "07".repeat(16), attempt, kind: "comment", revision: 1 }],
          activity: { answers: [] },
        },
      }),
    );
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const waitUntil = vi.fn();

    await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `__Host-leaf-page=${sessionId}`,
        },
        body: JSON.stringify({ kind: "comment", attempt }),
      }),
      environment(),
      executionContext(waitUntil),
    );

    await waitUntil.mock.calls[0]![0];
    expect(containerFetch).toHaveBeenCalledOnce();
  });

  it("settles an over-limit direct dispatch visibly", async () => {
    const sessionId = "13".repeat(16);
    const eventId = "14".repeat(16);
    const attempt = "over-limit-attempt";
    const containerFetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          event: { id: eventId, attempt, kind: "comment", revision: 1 },
          needs_reply: true,
          state: {
            events: [{ id: eventId, attempt, kind: "comment", revision: 1 }],
            activity: { answers: [eventId] },
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ status: "appended", event: "15".repeat(16) }),
      );
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const deny = vi.fn(async () => ({ success: false }));
    const waitUntil = vi.fn();

    await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "203.0.113.2",
          Cookie: `__Host-leaf-page=${sessionId}`,
        },
        body: JSON.stringify({ kind: "comment", attempt }),
      }),
      environment({ SOURCE_AGENT_RATE_LIMITER: { limit: deny } as RateLimit }),
      executionContext(waitUntil),
    );
    await waitUntil.mock.calls[0]![0];

    expect(deny).toHaveBeenCalledWith({ key: "203.0.113.2" });
    expect(containerFetch.mock.calls[1]![0].url).toBe(
      "http://container/examples/triage-board/_leaf/agent/fail",
    );
    expect(await containerFetch.mock.calls[1]![0].json()).toEqual({
      event: eventId,
      failure: "rate_limited",
    });
  });

  // What the container was asked, after it took a comment, where it answers each start
  // from `starts` in turn, and each failure from `fails` before it takes one.
  async function agentAsked(
    starts: (() => Promise<Response>)[],
    fails: (() => Promise<Response>)[] = [],
  ) {
    const eventId = "09".repeat(16);
    const attempt = "a-start-that-fails";
    const asked: unknown[] = [];
    const containerFetch = vi.fn(async (request: Request) => {
      const action = new URL(request.url).pathname.split("/_leaf/agent/")[1];
      if (action === undefined)
        return Response.json({
          ok: true,
          event: { id: eventId, attempt, kind: "comment", revision: 1 },
          needs_reply: true,
        });
      asked.push([action, await request.json()]);
      const answer = action === "start" ? starts.shift() : fails.shift();
      return (
        answer?.() ?? Response.json({ status: "appended", event: "10".repeat(16) })
      );
    });
    getByName.mockReturnValue({ fetch: containerFetch } as never);
    const waitUntil = vi.fn();
    const response = await worker.fetch(
      new Request("https://leaf.page/examples/triage-board/api/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `__Host-leaf-page=${"08".repeat(16)}`,
        },
        body: JSON.stringify({ kind: "comment", attempt }),
      }),
      environment(),
      executionContext(waitUntil),
    );
    await waitUntil.mock.calls[0]![0];
    expect(response.status).toBe(200);
    return { asked, event: eventId };
  }

  const lost = async (): Promise<Response> => {
    throw new Error("Durable Object reset because its code was updated.");
  };

  it("starts the agent once more where an upload cut its start off", async () => {
    const { asked, event } = await agentAsked([
      lost,
      async () => Response.json({ status: "started", thread: "thread-1" }),
    ]);
    expect(asked).toEqual([
      ["start", { event }],
      ["start", { event }],
    ]);
  });

  it("answers a comment with a failure where its second start fails too", async () => {
    const { asked, event } = await agentAsked([
      lost,
      async () => new Response("unavailable", { status: 503 }),
    ]);
    expect(asked).toEqual([
      ["start", { event }],
      ["start", { event }],
      ["fail", { event, failure: "startup_failed" }],
    ]);
  });

  it("asks once for a start that the container answers with a failure", async () => {
    const { asked, event } = await agentAsked([
      async () => new Response("unavailable", { status: 503 }),
    ]);
    expect(asked).toEqual([
      ["start", { event }],
      ["fail", { event, failure: "startup_failed" }],
    ]);
  });

  it("sends a failure again where an upload cut it off", async () => {
    const { asked, event } = await agentAsked(
      [async () => new Response("unavailable", { status: 503 })],
      [lost],
    );
    expect(asked).toEqual([
      ["start", { event }],
      ["fail", { event, failure: "startup_failed" }],
      ["fail", { event, failure: "startup_failed" }],
    ]);
  });
});

const NEXT = "b".repeat(64);

// A release's files, each saying whose it is. Each release publishes a picture and a
// revision that the other lacks.
function releaseFiles(id: string, manifest: Partial<typeof MANIFEST> = {}) {
  const pages = Object.fromEntries(
    Object.entries(MANIFEST.pages).map(([root, page]) => [
      root,
      { ...page, layer: `layer-${id[0]}`, assets: page.assets.replace(RELEASE, id) },
    ]),
  );
  return async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/_leaf/site.json")
      return Response.json({ ...MANIFEST, release: id, pages, ...manifest });
    const answer = {
      status: 200,
      headers: {},
      body: { ...PUBLISHED_READING, reading: id },
    };
    if (pathname.startsWith("/_leaf/state/")) return Response.json(answer.body);
    const own = /\/(?:media|revisions)\/(\w)\./.exec(pathname);
    const board = "/examples/triage-board";
    if (pathname.startsWith(board) && !(board in (manifest.pages ?? pages)))
      return new Response("not found", { status: 404 });
    if (pathname.startsWith("/_leaf/") || (own !== null && own[1] !== id[0]))
      return new Response("not found", { status: 404 });
    if (pathname.endsWith("/versions/v1.html"))
      return new Response(null, {
        status: 307,
        headers: { Location: pathname.replace(/\.html$/, "") },
      });
    if (pathname.endsWith("/") || pathname.endsWith(".html"))
      return servedDocument(answer);
    return new Response(`${id[0]} ${pathname}`);
  };
}

// Deploy a release: its files go to their own address, and then a version of the Worker
// takes it up.
function deploy(id: string, manifest: Partial<typeof MANIFEST> = {}): Env {
  const fetch = releaseFiles(id, manifest);
  kept.set(`r${id.slice(0, 32)}-leaf-website-releases.maxsixty.workers.dev`, fetch);
  return { ...environment(), ASSETS: { fetch } as unknown as Fetcher };
}

describe("two versions answering while an upload spreads", () => {
  const board = "https://leaf.page/examples/triage-board";
  const session = `__Host-leaf-page=${"1a".repeat(16)}`;
  const ask = (env: Env, path: string, headers: Record<string, string> = {}) =>
    worker.fetch(new Request(`${board}${path}`, { headers }), env, executionContext());
  const file = (release: string, name: string) =>
    `https://leaf.page/_leaf-release/${release}/examples--triage-board/${name}`;

  beforeEach(() => {
    getByName.mockReset();
  });

  it("gives a page of either release all it asks for from either version", async () => {
    const versions = [deploy(RELEASE), deploy(NEXT)];
    for (const [at, opener] of versions.entries()) {
      const release = [RELEASE, NEXT][at]!;
      const named = { "leaf-release": release, "leaf-layer": `layer-${release[0]}` };
      const document = await ask(opener, "/");
      expect(leafHeaders(document)).toMatchObject(named);
      const Cookie = document.headers
        .getSetCookie()
        .map((cookie) => cookie.split(";", 1)[0])
        .join("; ");
      expect(await carriedAnswer(document)).toMatchObject({
        headers: named,
        body: { reading: release },
      });
      for (const env of versions) {
        const module = await worker.fetch(
          new Request(file(release, "leaf.js"), { headers: { Cookie } }),
          env,
          executionContext(),
        );
        expect(await module.text()).toBe(
          `${release[0]} /examples/triage-board/leaf.js`,
        );
        expect(leafHeaders(module)).toMatchObject(named);
        expect(module.headers.get("Cache-Control")).toContain("immutable");

        const state = await ask(env, "/api/state", { Cookie, "Leaf-Release": release });
        expect(await state.json()).toMatchObject({ reading: release });
        expect(leafHeaders(state)).toMatchObject(named);

        // The browser asks for a picture, or a version the visitor opens, without
        // naming a release.
        const picture = await ask(env, `/media/${release[0]}.png`, { Cookie });
        expect(await picture.text()).toContain(`/media/${release[0]}.png`);
        const revision = await ask(env, `/revisions/${release[0]}.html`, { Cookie });
        expect(leafHeaders(revision)).toMatchObject(named);
        expect((await carriedAnswer(revision)).headers).toMatchObject(named);

        const version = await ask(env, "/versions/v1.html", {
          "Leaf-Release": release,
        });
        expect(version.headers.get("Location")).toBe(
          "/examples/triage-board/versions/v1",
        );
      }
    }
    expect(getByName).not.toHaveBeenCalled();
  });

  it("opens a page that the upload adds, and its live sample, from either version", async () => {
    const { "/examples/triage-board": _, ...pages } = MANIFEST.pages;
    const before = deploy(RELEASE, { pages: pages as typeof MANIFEST.pages });
    deploy(NEXT);
    before.PAGES = {
      ...before.PAGES,
      idFromString: () => ({}),
      get: () => ({
        fetch: async () =>
          new Response("the sample", { headers: { "Leaf-Document": "sample" } }),
      }),
    } as never;
    // The browser comes from another page of the new release.
    const page = await ask(before, "/", { Cookie: `leaf-release=${NEXT}` });
    expect(page.headers.get("Leaf-Release")).toBe(NEXT);
    // The page first asks for the sample's headers, without the visitor's cookies or its
    // own release (`admit` in `runtime/host/sample.ts`), and a sample's own requests
    // carry neither.
    const sample = `/api/samples/${"04".repeat(16)}~${"06".repeat(32)}/`;
    for (const method of ["HEAD", "GET"]) {
      const answer = await worker.fetch(
        new Request(`${board}${sample}`, { method }),
        before,
        executionContext(),
      );
      expect(answer.status).toBe(200);
      expect(answer.headers.get("Leaf-Document")).toBe("sample");
    }
    expect((await ask(before, "/")).status).toBe(404);
  });

  it("moves a tab on where the release it names is out of reach", async () => {
    const env = deploy(NEXT);
    deploy(RELEASE, { routes: undefined } as never);
    deploy("d".repeat(64));
    // One whose manifest this version can't read, one no longer kept, one whose address
    // holds another release, and a name that would reach another host.
    for (const gone of [
      RELEASE,
      "c".repeat(64),
      `${"d".repeat(32)}${"c".repeat(32)}`,
      `${"a".repeat(64)}.example/`,
    ]) {
      const reached = vi.mocked(fetch).mock.calls.length;
      const state = await ask(env, "/api/state", {
        Cookie: `leaf-release=${gone}`,
        "Leaf-Release": gone,
      });
      expect(state.headers.get("Leaf-Release")).toBe(NEXT);
      const module = await worker.fetch(
        new Request(file(encodeURIComponent(gone), "leaf.js")),
        env,
        executionContext(),
      );
      expect(module.status).toBe(404);
      expect(module.headers.get("Cache-Control")).toBeNull();
      if (gone.includes(".")) expect(fetch).toHaveBeenCalledTimes(reached);
    }
  });

  it("keeps a visitor's cookies from the address a release's files stand at", async () => {
    const env = deploy(NEXT);
    deploy(RELEASE);
    await ask(env, "/api/state", { Cookie: session, "Leaf-Release": RELEASE });
    await worker.fetch(
      new Request(file(RELEASE, "leaf.js"), { headers: { Cookie: session } }),
      env,
      executionContext(),
    );
    const asked = vi.mocked(fetch).mock.calls.map(([request]) => request as Request);
    expect(asked.length).toBeGreaterThan(1);
    for (const request of asked) expect(request.headers.get("Cookie")).toBeNull();
  });

  it.each([
    ["protocol", `${PROTOCOL - 1}.${STORE_FORMAT}`],
    ["store's format", `${PROTOCOL}.${STORE_FORMAT - 1}`],
  ])(
    "moves a visitor's own page on where the %s moved, and no one else's",
    async (_, earlier) => {
      const before = deploy(RELEASE, { scope: earlier });
      const after = deploy(NEXT);
      // An edge whose version reads records at another scope than the visitor's own.
      for (const [env, own, tab, scope] of [
        [after, NEXT, RELEASE, earlier],
        [before, RELEASE, NEXT, SCOPE],
      ] as const) {
        const mark = activeMarker("/examples/triage-board", scope);
        const named = { "Leaf-Release": tab };
        const active = await ask(env, "/api/state", {
          ...named,
          Cookie: `${session}; ${mark}`,
        });
        expect(active.headers.get("Leaf-Release")).toBe(own);
        const reader = await ask(env, "/api/state", { ...named, Cookie: session });
        expect(reader.headers.get("Leaf-Release")).toBe(tab);
      }
      expect(getByName).not.toHaveBeenCalled();
    },
  );

  it("sends an old tab's request to an object of the deployed scope alone", async () => {
    const scope = `${PROTOCOL - 1}.${STORE_FORMAT}`;
    deploy(RELEASE, { scope });
    const env = deploy(NEXT);
    const object = vi.fn(
      async (_: Request) => new Response("{}", { headers: { "Leaf-Release": NEXT } }),
    );
    getByName.mockReturnValue({ fetch: object } as never);
    const own = `${session}; ${activeMarker("/examples/triage-board", scope)}`;
    const page = await ask(env, "/", { Cookie: own });
    expect(page.headers.get("Leaf-Release")).toBe(NEXT);
    for (const Cookie of [own, session]) {
      const answer = await worker.fetch(
        new Request(`${board}/api/event`, {
          method: "POST",
          headers: { Cookie, "Leaf-Release": RELEASE },
          body: "{}",
        }),
        env,
        executionContext(),
      );
      expect(answer.headers.get("Leaf-Release")).toBe(NEXT);
      expect(getByName).toHaveBeenLastCalledWith(containerId("1a".repeat(16)));
    }
    expect(getByName).toHaveBeenCalledTimes(2);
  });

  it("removes a service worker, whichever release it is asked of", async () => {
    deploy(RELEASE);
    const env = deploy(NEXT);
    const files = vi.spyOn(env.ASSETS, "fetch");
    for (const address of [
      `${board}/`,
      `${board}/api/samples/${"04".repeat(16)}~${"06".repeat(32)}/worker.js`,
      file(RELEASE, "leaf.js"),
    ]) {
      const answer = await worker.fetch(
        new Request(address, {
          headers: {
            Cookie: `${session}; ${activeMarker("/examples/triage-board")}`,
            "Leaf-Release": RELEASE,
            "Service-Worker": "script",
          },
        }),
        env,
        executionContext(),
      );
      expect(answer.status).toBe(200);
      expect(await answer.text()).toContain("registration.unregister()");
      expect(answer.headers.get("Cache-Control")).toBe("no-store");
    }
    expect(files).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(getByName).not.toHaveBeenCalled();
  });

  it("takes no post from another site for either release", async () => {
    deploy(RELEASE);
    const env = deploy(NEXT);
    const Cookie = `${session}; ${activeMarker("/examples/triage-board")}`;
    for (const named of ["", RELEASE, NEXT])
      for (const address of [
        `${board}/api/event`,
        `${board}/api/samples`,
        `${board}/`,
        ...[RELEASE, NEXT, "c".repeat(64)].map((release) => file(release, "leaf.js")),
      ]) {
        const answer = await worker.fetch(
          new Request(address, {
            method: "POST",
            headers: { Cookie, "Leaf-Release": named, "Sec-Fetch-Site": "cross-site" },
            body: "words",
          }),
          env,
          executionContext(),
        );
        expect(answer.headers.getSetCookie()).toEqual([]);
      }
    expect(getByName).not.toHaveBeenCalled();
  });

  it("holds a sample to its policy whichever release the tab names", async () => {
    deploy(RELEASE);
    const env = deploy(NEXT);
    const sampled = vi.fn(
      async () =>
        new Response("<!doctype html>", {
          headers: {
            "Content-Type": "text/html",
            "Leaf-Release": NEXT,
            Refresh: "0; url=https://example.com/",
            "Set-Cookie": "from-the-container=1",
          },
        }),
    );
    env.PAGES = {
      idFromString: (name: string) => name,
      get: () => ({ fetch: sampled }),
    } as never;
    const sample = `/api/samples/${"04".repeat(16)}~${"06".repeat(32)}/`;
    for (const named of ["", RELEASE, NEXT]) {
      const answer = await ask(env, sample, { "Leaf-Release": named });
      expect(await answer.text()).toBe("<!doctype html>");
      expect(answer.headers.get("Content-Security-Policy")).toBe(SAMPLE_POLICY);
      expect(answer.headers.get("X-Content-Type-Options")).toBe("nosniff");
      for (const dropped of ["Leaf-Release", "Refresh", "Set-Cookie"])
        expect(answer.headers.get(dropped)).toBeNull();
    }
  });

  it("shows a live sample only inside the page that made it", async () => {
    const env = deploy(RELEASE);
    const sampled = vi.fn(async () => new Response("<!doctype html>the sample"));
    env.PAGES = {
      idFromString: (name: string) => name,
      get: () => ({ fetch: sampled }),
    } as never;
    const inside = `/api/samples/${"04".repeat(16)}~${"06".repeat(32)}/`;
    const words = async (headers: Record<string, string>, path = "") =>
      (await ask(env, path + inside, headers)).text();
    const frame = { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "iframe" };

    for (const alone of [
      { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" },
      { ...frame, "Sec-Fetch-Site": "cross-site" },
      { Accept: "text/html,*/*;q=0.8" },
    ])
      expect(await words(alone)).toContain('<a href="/examples/triage-board/"');
    expect(await words({ Accept: "text/html" }, "/no-such-page")).toContain(
      '<a href="/"',
    );
    expect(sampled).not.toHaveBeenCalled();

    const framed = { ...frame, "Sec-Fetch-Site": "same-origin" };
    expect(await words(framed)).toContain("the sample");
    const answer = await ask(env, inside, framed);
    expect(answer.headers.get("Content-Security-Policy")).toBe(
      `${SAMPLE_POLICY}; frame-ancestors 'self'`,
    );
    // What the sample's own page asks for, and the placeholder's script in its frame.
    expect(await words({ "Sec-Fetch-Mode": "cors" })).toContain("the sample");
  });

  it("opens a live sample in a reader's page without moving the tab on", async () => {
    const sample = `/examples/triage-board/api/samples/${"04".repeat(16)}`;
    const object = vi.fn(async (_request: Request) =>
      Response.json(
        { url: `${sample}/`, page: "/api/samples" },
        { headers: { "Leaf-Release": "c".repeat(64), "Leaf-Layer": "layer-c" } },
      ),
    );
    getByName.mockReturnValue({ fetch: object } as never);
    deploy(RELEASE);
    const env = deploy(NEXT);
    env.PAGES = {
      ...env.PAGES,
      idFromName: () => ({ toString: () => "06".repeat(32) }),
    } as never;
    // Whichever release the tab is on, the container can be on another.
    for (const release of [RELEASE, NEXT]) {
      const answer = await worker.fetch(
        new Request(`${board}/api/samples`, {
          method: "POST",
          headers: {
            Cookie: session,
            "Leaf-Release": release,
            "Leaf-View-Revision": "2",
          },
          body: JSON.stringify({ template: "try" }),
        }),
        env,
        executionContext(),
      );
      expect(await answer.json()).toMatchObject({
        url: `${sample}~${"06".repeat(32)}/`,
      });
      expect(answer.headers.get("Leaf-Release")).toBe(release);
      expect(answer.headers.get("Leaf-Layer")).toBe(`layer-${release[0]}`);
      // The container's copy of the page needn't hold the tab's revision.
      const asked = object.mock.lastCall![0];
      expect(asked.headers.get("Leaf-View-Revision")).toBeNull();
      expect(await asked.json()).toEqual({ template: "try" });
    }
  });
});
