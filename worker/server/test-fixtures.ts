/**
 * Shared in-process Bun + Effect v4 test fixtures for `worker/server/*.test.ts`.
 *
 * Provides isolated per-test `StateHome` (zero writes to developer XDG state),
 * an in-memory `AgentLog` collector, a real in-process Durable Object page
 * store speaking TAR + chunked blobs + drafts CAS, and a real Unix-socket
 * RFC 6455 JSON-RPC App Server fixture.
 */
import { BunHttpPlatform, BunServices } from "@effect/platform-bun";
import {
  ConfigProvider,
  Context,
  Effect,
  FileSystem,
  Layer,
  Path,
  Ref,
  Stream,
} from "effect";
import { Tar } from "effect/encoding";
import { HttpClient, HttpClientResponse, HttpEffect } from "effect/http";
import { LiveServingLayer } from "../../server/serving-layer";
import { cmdInit } from "../../server/pages/vendoring";
import { activateSource } from "../../server/records/activation";
import { withPageTransaction } from "../../server/records/transaction";
import type { DraftsStore } from "../../server/records/drafts-store";
import {
  NoopWakeLayer,
  SharedServingRuntimeLayer,
} from "../../server/serving/serving-test-helpers";
import { sha256Hex } from "../../server/storage/state-home";
import { SITE_MANIFEST } from "./constants";
import { makeWebsiteHttpApp } from "./http";
import { AgentLog, formatAgentLogLines } from "./manifest";
import {
  blobDigest,
  type DraftsAnswer,
  type DraftsSave,
  type PagePublication,
  type PrepareAnswer,
  type PublicationCommit,
  type SiteManifest,
  type SitePage,
  STORE_PATHS,
  STORE_RECORDS_FILE,
  type StoreRecords,
} from "./protocol";

export const BASIC_PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Decision Plan</title>
  <meta name="description" content="Review the decision plan.">
</head>
<body>
  <main class="layout-column">
    <h1 id="intro">Decision Plan</h1>
    <h2 id="plan-heading">Plan</h2>
    <p id="p1">Ship the hosted Effect website server.</p>
  </main>
</body>
</html>
`;

export interface CapturedAgentLog {
  readonly component: string;
  readonly event: string;
  readonly [key: string]: unknown;
}

/** Build an isolated serving + agents layer with dedicated `StateHome` and log capture. */
export const makeIsolatedWebsiteLayer = (options: {
  readonly stateRoot: string;
  readonly logsRef?: Ref.Ref<Array<CapturedAgentLog>> | undefined;
  readonly onLog?: ((entry: CapturedAgentLog) => void) | undefined;
}) => {
  const configLayer = ConfigProvider.layer(
    ConfigProvider.fromEnv({
      env: {
        XDG_STATE_HOME: options.stateRoot,
        XDG_CONFIG_HOME: `${options.stateRoot}/config`,
      },
    }),
  );

  const agentLogLayer =
    options.logsRef !== undefined || options.onLog !== undefined
      ? Layer.succeed(AgentLog, {
          emit: (event, fields) =>
            Effect.gen(function* () {
              const parsed = formatAgentLogLines(event, fields).map(
                (line) => JSON.parse(line) as CapturedAgentLog,
              );
              if (options.logsRef !== undefined) {
                yield* Ref.update(options.logsRef, (prev) => [...prev, ...parsed]);
              }
              if (options.onLog !== undefined) {
                for (const entry of parsed) options.onLog(entry);
              }
            }),
        })
      : Layer.empty;

  const base = LiveServingLayer.pipe(
    Layer.provideMerge(configLayer),
    Layer.provideMerge(BunServices.layer),
  );

  return Layer.mergeAll(
    base,
    SharedServingRuntimeLayer.pipe(Layer.provide(base)),
    NoopWakeLayer,
    agentLogLayer,
  );
};

export type IsolatedWebsiteServices = Layer.Success<
  ReturnType<typeof makeIsolatedWebsiteLayer>
>;

export interface WebsiteTestWorkspaceShape {
  readonly root: string;
  readonly stateRoot: string;
  readonly logs: Ref.Ref<Array<CapturedAgentLog>>;
  readonly onLog: (listener: (entry: CapturedAgentLog) => void) => void;
}

export class WebsiteTestWorkspace extends Context.Service<
  WebsiteTestWorkspace,
  WebsiteTestWorkspaceShape
>()("leaf/test/WebsiteTestWorkspace") {}

/**
 * Per-test isolated website workspace + serving/agents layer (`WebsiteTestWorkspace` +
 * `IsolatedWebsiteServices`) for `it.layer(WebsiteTestLayer, { excludeTestServices: true, buildPerTest: true })`.
 */
export const WebsiteTestLayer: Layer.Layer<
  WebsiteTestWorkspace | IsolatedWebsiteServices
> = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-web-test-" });
    const stateRoot = pathService.join(root, "state");
    const logs = yield* Ref.make<Array<CapturedAgentLog>>([]);
    const listeners: Array<(entry: CapturedAgentLog) => void> = [];
    const workspaceLayer = Layer.succeed(WebsiteTestWorkspace, {
      root,
      stateRoot,
      logs,
      onLog: (listener) => {
        listeners.push(listener);
      },
    });
    const isolated = makeIsolatedWebsiteLayer({
      stateRoot,
      logsRef: logs,
      onLog: (entry) => {
        for (const listener of listeners) listener(entry);
      },
    });
    return Layer.merge(isolated, workspaceLayer);
  }),
).pipe(Layer.provide(BunServices.layer), Layer.orDie);

/**
 * Mount the hosted multi-page `HttpApp` as an in-process web handler (zero TCP
 * sockets), scoped to the caller's `Scope`.
 */
export const makeWebsiteWebHandler = Effect.fn("test.makeWebsiteWebHandler")(function* (
  options: Parameters<typeof makeWebsiteHttpApp>[0],
) {
  const built = yield* makeWebsiteHttpApp(options);
  const platformCtx = yield* Layer.build(BunHttpPlatform.layer);
  const handle = HttpEffect.toWebHandler(Effect.provideContext(built.app, platformCtx));
  const ask = (path: string, init?: RequestInit) =>
    Effect.promise(() => handle(new Request(`http://127.0.0.1${path}`, init)));
  return { ...built, handle, ask };
});

/** Initialize and activate a real Leaf page in `pageDir`. */
export const initPageFixture = Effect.fn("test.initPageFixture")(function* (
  pageDir: string,
  html: string = BASIC_PAGE_HTML,
  options?: {
    readonly stamp?: string | undefined;
    readonly packages?: ReadonlyArray<string> | undefined;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* fs.makeDirectory(pageDir, { recursive: true });
  yield* cmdInit(pageDir, { selected: options?.packages ?? ["default"] });
  yield* fs.writeFileString(pathService.join(pageDir, "index.html"), html);
  const activated = yield* activateSource(pageDir);
  if (activated.error !== null) {
    throw new Error(`fixture activation failed: ${activated.error}`);
  }
  if (options?.stamp !== undefined) {
    yield* withPageTransaction(pageDir, {}, (tx) =>
      tx.appendAdmitted({
        kind: "version",
        author: "agent",
        version: 1,
        revision: activated.revision!,
        text: options.stamp,
      }),
    );
  }
  return activated.revision!;
});

/** Append one user comment event directly to `pageDir`. */
export const appendUserComment = Effect.fn("test.appendUserComment")(function* (
  pageDir: string,
  text: string,
  extra?: Readonly<Record<string, unknown>>,
) {
  return yield* withPageTransaction(pageDir, {}, (tx) =>
    tx.appendAdmitted({
      kind: "comment",
      author: "user",
      revision: 1,
      text,
      ...extra,
    }),
  ).pipe(Effect.map((r) => r.record));
});

/**
 * Initialize a page whose own widget, `row`, has an `archive` that asks the agent to act
 * and owes no answer, and an `edit` that asks for nothing.
 */
export const initPageWithARequest = Effect.fn("test.initPageWithARequest")(function* (
  pageDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const own = pathService.join(pageDir, "page");
  yield* fs.makeDirectory(pathService.join(own, "widgets"), { recursive: true });
  yield* fs.writeFileString(
    pathService.join(own, "widgets", "lf-archive.js"),
    "export function upgrade() {}\n",
  );
  yield* fs.writeFileString(
    pathService.join(own, "registry.json"),
    JSON.stringify({
      "lf-archive": {
        description: "A dedicated block for a row the reader can hand to the agent.",
        attributes: {
          type: "object",
          properties: {},
          required: ["id"],
          additionalProperties: false,
        },
        verbatim: true,
        example: '<lf-archive id="row">Archive</lf-archive>',
        content: "markup",
        verbs: {
          archive: { unit: "widget", detail: {}, task: true },
          edit: { unit: "widget", detail: {} },
        },
      },
    }),
  );
  return yield* initPageFixture(
    pageDir,
    BASIC_PAGE_HTML.replace(
      "</main>",
      '<lf-archive id="row">Archive</lf-archive></main>',
    ),
    { stamp: "v1" },
  );
});

export const rowAction = (verb: "archive" | "edit") => ({
  kind: "action",
  revision: 1,
  widget: "row",
  verb,
  detail: {},
});

/** Press a control of the page `initPageWithARequest` writes, as its user. */
export const pressRow = Effect.fn("test.pressRow")(function* (
  pageDir: string,
  verb: "archive" | "edit" = "archive",
) {
  return yield* withPageTransaction(pageDir, {}, (tx) =>
    tx.appendAdmitted({ ...rowAction(verb), author: "user" }),
  ).pipe(Effect.map(({ record }) => record));
});

/** Write a `_leaf/site.json` manifest into `siteRoot`. */
export const writeTestManifest = Effect.fn("test.writeTestManifest")(function* (
  siteRoot: string,
  pages: Readonly<
    Record<
      string,
      {
        readonly directory: string;
        readonly kind: "product" | "example";
        readonly revisions?: ReadonlyArray<string> | undefined;
        readonly layer?: string | undefined;
      }
    >
  >,
  release = "0".repeat(64),
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const manifestPages: Record<string, SitePage> = {};
  for (const [route, cfg] of Object.entries(pages)) {
    const key =
      route === "/" ? "root" : route.replace(/^\/+/, "").replaceAll("/", "--");
    manifestPages[route] = {
      directory: cfg.directory,
      assets: `/_leaf-release/${release}/${key}`,
      kind: cfg.kind,
      layer: cfg.layer ?? "no-published-layer",
      state: `/_leaf/state/${key}.json`,
      states: {},
      revisions: cfg.revisions ?? [],
      title: `The ${route} page`,
      description: `What a user does at ${route}.`,
      image: "/media/card.png",
    };
  }
  const manifest: SiteManifest = {
    release,
    scope: "1.1",
    routes: { layer: [], session: [], files: [] },
    pages: manifestPages,
  };
  const target = pathService.join(siteRoot, SITE_MANIFEST);
  yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
  yield* fs.writeFileString(target, JSON.stringify(manifest, null, 2));
  return manifest;
});

// --- In-process Durable Object PageStore fixture ---

export interface FakePageStoreState {
  release: string;
  fail: boolean;
  lose: boolean;
  corruptTarOnce: boolean;
  readonly blobs: Map<string, Uint8Array>;
  readonly staged: Map<string, { identity: string; publication: PagePublication }>;
  readonly committed: Map<string, PagePublication>;
  readonly publications: Array<PagePublication>;
  readonly drafts: Map<string, DraftsStore>;
  /** Optional gate invoked on `/publication` (for deterministic race tests). */
  onCommitGate?: (() => Promise<void>) | undefined;
  /** Optional gate invoked on `/prepare` (for deterministic race tests). */
  onPrepareGate?: (() => Promise<void>) | undefined;
  /** When true, `/prepare` sends headers and stalls mid-body until closed. */
  stallPrepareBody?: boolean | undefined;
}

export interface FakePageStoreHandle {
  readonly url: string;
  readonly state: FakePageStoreState;
}

export class FakePageStore extends Context.Service<
  FakePageStore,
  FakePageStoreHandle
>()("leaf/test/FakePageStore") {}

export const FAKE_PAGE_STORE_URL = "http://page-store.test";

const utf8Decoder = new TextDecoder();
const utf8Encoder = new TextEncoder();

export const createFakePageStoreState = (
  release = "0".repeat(64),
): FakePageStoreState => ({
  release,
  fail: false,
  lose: false,
  corruptTarOnce: false,
  blobs: new Map(),
  staged: new Map(),
  committed: new Map(),
  publications: [],
  drafts: new Map(),
});

/**
 * Pure Effect handler implementing the Durable Object `PageStore` wire protocol
 * (`/records` TAR, `/prepare`, `/blobs/:digest`, `/publication`, `/drafts` CAS).
 * Shared by the in-memory `HttpClient.make` layer and the real TCP `Bun.serve` fixture.
 */
export const handleFakePageStoreRequest = (
  state: FakePageStoreState,
  req: {
    readonly method: string;
    readonly pathname: string;
    readonly releaseHeader: string | null;
    readonly bytes: () => Effect.Effect<Uint8Array>;
  },
): Effect.Effect<Response> =>
  Effect.gen(function* () {
    const readJson = () =>
      req.bytes().pipe(Effect.map((b) => JSON.parse(utf8Decoder.decode(b)) as unknown));

    if (req.releaseHeader !== state.release) {
      return new Response(`the page store serves release ${state.release}`, {
        status: 409,
      });
    }
    if (state.fail && req.method === "PUT") {
      return new Response("simulated store failure", { status: 500 });
    }

    if (req.method === "GET" && req.pathname === STORE_PATHS.records) {
      if (state.corruptTarOnce) {
        state.corruptTarOnce = false;
        return new Response(utf8Encoder.encode("not a valid tar stream"), {
          status: 200,
          headers: { "Content-Type": "application/x-tar" },
        });
      }
      const records: Record<string, PagePublication["record"]> = {};
      const needed = new Set<string>();
      for (const [root, pub] of state.committed) {
        records[root] = pub.record;
        for (const file of Object.values(pub.record)) {
          for (const digest of file.chunks) needed.add(digest);
        }
      }
      const draftsObj = Object.fromEntries(state.drafts.entries());
      const manifestBytes = utf8Encoder.encode(
        JSON.stringify({ records, drafts: draftsObj } satisfies StoreRecords),
      );
      const entries = [
        Tar.file(STORE_RECORDS_FILE, manifestBytes),
        ...[...needed]
          .sort()
          .map((digest) => Tar.file(digest, state.blobs.get(digest)!)),
      ];
      const tarBytes = yield* Stream.fromIterable(entries).pipe(
        Stream.pipeThroughChannel(Tar.encode()),
        Stream.mkUint8Array,
        Effect.orDie,
      );
      return new Response(new Uint8Array(tarBytes), {
        status: 200,
        headers: { "Content-Type": "application/x-tar" },
      });
    }

    if (req.method === "PUT" && req.pathname === STORE_PATHS.prepare) {
      if (state.stallPrepareBody) {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(utf8Encoder.encode('{"ident'));
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (state.onPrepareGate) yield* Effect.promise(() => state.onPrepareGate!());
      const pub = (yield* readJson()) as PagePublication;
      const identity = sha256Hex(JSON.stringify(pub));
      state.staged.set(pub.root, { identity, publication: pub });
      const missing = new Set<string>();
      for (const file of Object.values(pub.record)) {
        for (const digest of file.chunks) {
          if (!state.blobs.has(digest)) missing.add(digest);
        }
      }
      for (const resp of Object.values(pub.responses)) {
        for (const digest of resp.chunks) {
          if (!state.blobs.has(digest)) missing.add(digest);
        }
      }
      return Response.json({
        identity,
        missing: [...missing],
      } satisfies PrepareAnswer);
    }

    const digest = blobDigest(req.pathname);
    if (req.method === "PUT" && digest !== null) {
      const bytes = yield* req.bytes();
      if (sha256Hex(bytes) !== digest) {
        return new Response("digest mismatch", { status: 400 });
      }
      state.blobs.set(digest, bytes);
      return new Response(null, { status: 204 });
    }

    if (req.method === "PUT" && req.pathname === STORE_PATHS.publication) {
      if (state.onCommitGate) yield* Effect.promise(() => state.onCommitGate!());
      const body = (yield* readJson()) as PublicationCommit;
      const staged = state.staged.get(body.root);
      if (staged === undefined || staged.identity !== body.identity) {
        return new Response("not staged", { status: 400 });
      }
      state.committed.set(body.root, staged.publication);
      state.publications.push(staged.publication);
      state.staged.delete(body.root);
      return new Response(null, { status: 204 });
    }

    if (req.method === "PUT" && req.pathname === STORE_PATHS.drafts) {
      const body = (yield* readJson()) as DraftsSave;
      const held = state.drafts.get(body.root) ?? null;
      const matches =
        body.replaces === null
          ? held === null
          : held !== null &&
            held.store === body.replaces.store &&
            held.version === body.replaces.version;
      if (matches) {
        state.drafts.set(body.root, body.drafts);
      }
      if (state.lose) {
        state.lose = false;
        return new Response("simulated lost response", { status: 502 });
      }
      return Response.json({
        drafts: state.drafts.get(body.root) ?? null,
      } satisfies DraftsAnswer);
    }

    return new Response("unknown store route", { status: 404 });
  });

/**
 * In-memory `HttpClient.HttpClient` + `FakePageStore` layer backed by
 * `handleFakePageStoreRequest` (zero TCP sockets).
 */
export const makeFakePageStoreHttpClientLayer = (
  release = "0".repeat(64),
): Layer.Layer<HttpClient.HttpClient | FakePageStore> =>
  Layer.sync(FakePageStore, () => ({
    url: FAKE_PAGE_STORE_URL,
    state: createFakePageStoreState(release),
  })).pipe(
    Layer.flatMap((ctx) => {
      const { state } = Context.get(ctx, FakePageStore);
      const client = HttpClient.make((request, url) =>
        handleFakePageStoreRequest(state, {
          method: request.method,
          pathname: url.pathname,
          releaseHeader: request.headers["leaf-release"] ?? null,
          bytes: () => {
            switch (request.body._tag) {
              case "Uint8Array":
                return Effect.succeed(request.body.body);
              case "Empty":
                return Effect.succeed(new Uint8Array());
              case "Stream":
                return Stream.mkUint8Array(request.body.stream).pipe(Effect.orDie);
              default:
                return Effect.die(
                  `unsupported request body tag in fake page store: ${request.body._tag}`,
                );
            }
          },
        }).pipe(Effect.map((res) => HttpClientResponse.fromWeb(request, res))),
      );
      return Layer.merge(
        Layer.succeedContext(ctx),
        Layer.succeed(HttpClient.HttpClient, client),
      );
    }),
  );

/**
 * Start a real TCP HTTP server implementing the Durable Object `PageStore` wire
 * protocol, scoped to the test's `Scope`. Use ONLY for subprocess journeys or
 * tests that exercise raw TCP wire faults (truncated streams / socket stalls).
 */
export const startFakePageStore = (release = "0".repeat(64)) =>
  Effect.acquireRelease(
    Effect.sync(
      (): {
        readonly handle: FakePageStoreHandle;
        readonly server: ReturnType<typeof Bun.serve>;
      } => {
        const state = createFakePageStoreState(release);
        const server = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: (req) =>
            Effect.runPromise(
              handleFakePageStoreRequest(state, {
                method: req.method,
                pathname: new URL(req.url).pathname,
                releaseHeader: req.headers.get("Leaf-Release"),
                bytes: () =>
                  Effect.promise(() =>
                    req.arrayBuffer().then((b) => new Uint8Array(b)),
                  ),
              }),
            ),
        });

        return {
          handle: {
            url: `http://127.0.0.1:${server.port}`,
            state,
          },
          server,
        };
      },
    ),
    ({ server }) => Effect.promise(() => server.stop(true)),
  ).pipe(Effect.map(({ handle }) => handle));

// --- In-process Unix WebSocket Mock App Server ---

export {
  type MockAppServerSocket,
  startMockUnixAppServer,
} from "../../server/agents/app-server-test-helpers";

/** Create a Promise gate paired with an Effect release helper (zero sleeps!). */
export const makeGate = Effect.sync(() => {
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  return {
    reached: Effect.promise(() => reached.promise),
    release: Effect.sync(() => {
      release.resolve();
    }),
    waitGate: async () => {
      reached.resolve();
      await release.promise;
    },
  };
});
