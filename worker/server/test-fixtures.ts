/**
 * Shared in-process Bun + Effect v4 test fixtures for `worker/server/*.test.ts`.
 *
 * Provides isolated per-test `StateHome` (zero writes to developer XDG state),
 * an in-memory `AgentLog` collector, a real in-process Durable Object page
 * store speaking TAR + chunked blobs + drafts CAS, and a real Unix-socket
 * RFC 6455 JSON-RPC App Server fixture.
 */
import { BunServices } from "@effect/platform-bun";
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Path,
  Predicate,
  Ref,
  Scope,
} from "effect";
import { packTar } from "modern-tar";
import { LiveServingLayer } from "../../server/serving-layer";
import { cmdInit } from "../../server/pages/vendoring";
import { activateSource } from "../../server/records/activation";
import { withPageTransaction } from "../../server/records/transaction";
import { WakeNotifier } from "../../server/serving/services";
import { sha256Hex } from "../../server/storage/state-home";
import {
  AgentLog,
  SITE_MANIFEST,
  type SiteManifest,
  type SitePageEntry,
  formatAgentLogLines,
} from "./manifest";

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

  const noopWakeLayer = Layer.succeed(WakeNotifier, {
    wakePage: () => Effect.void,
    wakeInterrupted: () => Effect.void,
    wakeRetryAt: () => Effect.succeed(null),
    nameAdmittedThread: () => Effect.void,
    titleUntitledThreads: () => Effect.succeed(false),
  });

  return Layer.mergeAll(base, noopWakeLayer, agentLogLayer);
};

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
          archive: { unit: "widget", detail: {}, attention: true },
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
  const manifestPages: Record<string, SitePageEntry> = {};
  for (const [route, cfg] of Object.entries(pages)) {
    const key =
      route === "/" ? "root" : route.replace(/^\/+/, "").replaceAll("/", "--");
    manifestPages[route] = {
      directory: cfg.directory,
      assets: `/_leaf-release/${release}/${key}`,
      kind: cfg.kind,
      ...(cfg.layer !== undefined ? { layer: cfg.layer } : {}),
      revisions: cfg.revisions ? [...cfg.revisions] : [],
      title: `The ${route} page`,
      description: `What a user does at ${route}.`,
      image: "/media/card.png",
    };
  }
  const manifest: SiteManifest = {
    release,
    pages: manifestPages,
  };
  const target = pathService.join(siteRoot, SITE_MANIFEST);
  yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
  yield* fs.writeFileString(target, JSON.stringify(manifest, null, 2));
  return manifest;
});

// --- In-process Durable Object PageStore fixture ---

export interface FakeStoredPublication {
  readonly root: string;
  readonly record: Record<
    string,
    { readonly chunks: ReadonlyArray<string>; readonly modified: number }
  >;
  readonly responses: Record<
    string,
    {
      readonly headers: Readonly<Record<string, string>>;
      readonly chunks: ReadonlyArray<string>;
    }
  >;
}

export interface FakePageStoreState {
  release: string;
  fail: boolean;
  lose: boolean;
  corruptTarOnce: boolean;
  readonly blobs: Map<string, Uint8Array>;
  readonly staged: Map<
    string,
    { identity: string; publication: FakeStoredPublication }
  >;
  readonly committed: Map<string, FakeStoredPublication>;
  readonly publications: Array<FakeStoredPublication>;
  readonly drafts: Map<string, Record<string, unknown>>;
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

/**
 * Start a real HTTP server implementing the Durable Object `PageStore` wire
 * protocol (`/records` TAR, `/prepare`, `/blobs/:digest`, `/publication`,
 * `/drafts` CAS), scoped to the test's `Scope`.
 */
export const startFakePageStore = (release = "0".repeat(64)) =>
  Effect.acquireRelease(
    Effect.sync(
      (): {
        readonly handle: FakePageStoreHandle;
        readonly server: ReturnType<typeof Bun.serve>;
      } => {
        const state: FakePageStoreState = {
          release,
          fail: false,
          lose: false,
          corruptTarOnce: false,
          blobs: new Map(),
          staged: new Map(),
          committed: new Map(),
          publications: [],
          drafts: new Map(),
        };

        const server = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: async (req) => {
            const url = new URL(req.url);
            if (req.headers.get("Leaf-Release") !== state.release) {
              return new Response(`the page store serves release ${state.release}`, {
                status: 409,
              });
            }
            if (state.fail && req.method === "PUT") {
              return new Response("simulated store failure", { status: 500 });
            }

            if (req.method === "GET" && url.pathname === "/records") {
              if (state.corruptTarOnce) {
                state.corruptTarOnce = false;
                return new Response(
                  new TextEncoder().encode("not a valid tar stream"),
                  {
                    status: 200,
                    headers: { "Content-Type": "application/x-tar" },
                  },
                );
              }
              const records: Record<
                string,
                Record<string, { chunks: ReadonlyArray<string>; modified: number }>
              > = {};
              const needed = new Set<string>();
              for (const [root, pub] of state.committed) {
                records[root] = pub.record;
                for (const file of Object.values(pub.record)) {
                  for (const digest of file.chunks) needed.add(digest);
                }
              }
              const draftsObj = Object.fromEntries(state.drafts.entries());
              const manifestBytes = new TextEncoder().encode(
                JSON.stringify({ records, drafts: draftsObj }),
              );
              const entries: Array<{
                header: { name: string; size: number; type: "file" };
                body: Uint8Array;
              }> = [
                {
                  header: {
                    name: "records.json",
                    size: manifestBytes.byteLength,
                    type: "file",
                  },
                  body: manifestBytes,
                },
              ];
              for (const digest of [...needed].sort()) {
                const bytes = state.blobs.get(digest)!;
                entries.push({
                  header: { name: digest, size: bytes.byteLength, type: "file" },
                  body: bytes,
                });
              }
              const tarBytes = await packTar(entries);
              return new Response(tarBytes, {
                status: 200,
                headers: { "Content-Type": "application/x-tar" },
              });
            }

            if (req.method === "PUT" && url.pathname === "/prepare") {
              if (state.stallPrepareBody) {
                return new Response(
                  new ReadableStream({
                    start(controller) {
                      controller.enqueue(new TextEncoder().encode('{"ident'));
                    },
                  }),
                  { status: 200, headers: { "Content-Type": "application/json" } },
                );
              }
              if (state.onPrepareGate) await state.onPrepareGate();
              const pub = (await req.json()) as FakeStoredPublication;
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
              return Response.json({ identity, missing: [...missing] });
            }

            const blobMatch = /^\/blobs\/([0-9a-f]{64})$/.exec(url.pathname);
            if (req.method === "PUT" && blobMatch !== null) {
              const digest = blobMatch[1]!;
              const bytes = new Uint8Array(await req.arrayBuffer());
              if (sha256Hex(bytes) !== digest) {
                return new Response("digest mismatch", { status: 400 });
              }
              state.blobs.set(digest, bytes);
              return new Response(null, { status: 204 });
            }

            if (req.method === "PUT" && url.pathname === "/publication") {
              if (state.onCommitGate) await state.onCommitGate();
              const body = (await req.json()) as { root: string; identity: string };
              const staged = state.staged.get(body.root);
              if (staged === undefined || staged.identity !== body.identity) {
                return new Response("not staged", { status: 400 });
              }
              state.committed.set(body.root, staged.publication);
              state.publications.push(staged.publication);
              state.staged.delete(body.root);
              return new Response(null, { status: 204 });
            }

            if (req.method === "PUT" && url.pathname === "/drafts") {
              const body = (await req.json()) as {
                root: string;
                replaces: { store: string; version: number } | null;
                drafts: Record<string, unknown>;
              };
              const held = state.drafts.get(body.root) ?? null;
              const matches =
                body.replaces === null
                  ? held === null
                  : held !== null &&
                    held["store"] === body.replaces.store &&
                    held["version"] === body.replaces.version;
              if (matches) {
                state.drafts.set(body.root, body.drafts);
              }
              if (state.lose) {
                state.lose = false;
                return new Response("simulated lost response", { status: 502 });
              }
              return Response.json({ drafts: state.drafts.get(body.root) ?? null });
            }

            return new Response("unknown store route", { status: 404 });
          },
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

export interface MockAppServerSocket {
  readonly send: (msg: Readonly<Record<string, unknown>>) => void;
  readonly close: () => void;
}

export type MockAppServerHandler = (
  msg: Readonly<Record<string, unknown>>,
  socket: MockAppServerSocket,
  connectionIndex: number,
) => void | Promise<void>;

/**
 * Start a real Unix-socket WebSocket JSON-RPC App Server (`unix://<socketPath>`)
 * tied to the caller's `Scope`.
 */
export const startMockUnixAppServer = (
  socketPath: string,
  handler: MockAppServerHandler,
): Effect.Effect<
  {
    readonly endpoint: string;
    readonly closeAllConnections: () => void;
    readonly stop: () => void;
  },
  never,
  Scope.Scope
> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      let nextConn = 0;
      const openSockets = new Set<Bun.ServerWebSocket<{ connIndex: number }>>();
      const server = Bun.serve<{ connIndex: number }>({
        unix: socketPath,
        fetch(req, srv) {
          const connIndex = nextConn++;
          if (srv.upgrade(req, { data: { connIndex } })) return undefined;
          return new Response("upgrade required", { status: 426 });
        },
        websocket: {
          open(ws) {
            openSockets.add(ws);
          },
          close(ws) {
            openSockets.delete(ws);
          },
          message(ws, raw) {
            const text =
              typeof raw === "string"
                ? raw
                : new TextDecoder().decode(raw as Uint8Array);
            let parsed: unknown;
            try {
              parsed = JSON.parse(text);
            } catch {
              return;
            }
            if (!Predicate.isObject(parsed) || Array.isArray(parsed)) return;
            const sock: MockAppServerSocket = {
              send: (msg) => ws.send(JSON.stringify(msg)),
              close: () => ws.close(),
            };
            void handler(
              parsed as Readonly<Record<string, unknown>>,
              sock,
              ws.data.connIndex,
            );
          },
        },
      });
      return {
        endpoint: `unix://${socketPath}`,
        closeAllConnections: () => {
          for (const ws of openSockets) ws.close();
          openSockets.clear();
        },
        stop: () => {
          for (const ws of openSockets) ws.close();
          openSockets.clear();
          void server.stop(true);
        },
        stopAsync: () => {
          for (const ws of openSockets) ws.close();
          openSockets.clear();
          return server.stop(true);
        },
      };
    }),
    ({ stopAsync }) => Effect.promise(() => stopAsync()),
  );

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
