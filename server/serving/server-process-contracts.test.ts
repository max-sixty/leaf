/**
 * Live HTTP, SSE, raw TCP, sample, snapshot, auth, proxy, and lifecycle
 * contract tests against Leaf's Bun/Effect `PageServer` and hosting layer.
 *
 * Covers live server contracts not already exercised by `page-server.test.ts`,
 * `serving-units.test.ts`, `page-inputs.test.ts`, `served-page.test.ts`,
 * `service-record.test.ts`, `admission-contracts.test.ts`, or `pages.test.ts`.
 */
import { BunHttpPlatform, BunServices } from "@effect/platform-bun";
import {
  Config,
  ConfigProvider,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
  Scope,
} from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { describe, expect, it, vi } from "vitest";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Presence } from "../agents/presence";
import { PAGE_CLAIM } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { Thread } from "../agents/thread";
import { cmdPageState } from "../commands/page-state";
import { cmdStop, revivePage, startManagedPageServer } from "../pages/hosting";
import { cmdPageCheck } from "../pages/page-check";
import { cmdPackageInit, cmdPackageInstall } from "../pages/packages";
import { capturePageSnapshot } from "../pages/snapshot";
import { cmdInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import { writeLeaseFd } from "../platform/fs-ops";
import { SERVER_LOCK } from "../platform/leases";
import * as playwrightMod from "../platform/playwright";
import { activateSource } from "../records/activation";
import { acknowledged, readEvents, unacknowledged } from "../records/events";
import { readObservations } from "../records/observations";
import { cmdDataSet } from "../records/page-data";
import { checkSource } from "../records/source-checks";
import { cmdStamp } from "../records/stamping";
import { withPageTransaction } from "../records/transaction";
import * as renderCheckMod from "../render/check";
import { readData } from "../source/data";
import { parseSourceDocument } from "../source/html";
import { readPageCandidate } from "../source/layer";
import { VerbSpecSchema, kernelEventKinds } from "../source/registry";
import {
  LEAF_RESOURCES,
  type JsonSchema,
  type JsonSchemaObject,
  dereferenceSchema,
} from "../source/schema";
import {
  EVENTS_FILE,
  OBSERVATIONS_FILE,
  PACKAGES_DIR,
  canonicalPath,
  pluginRoot,
} from "../storage/files";
import { StateHome } from "../storage/state-home";
import { startListingPublisher } from "./listing-publisher";
import { cmdMedia } from "./media";
import { type PageServerHandle, bindBunServer, startPageServer } from "./page-server";
import { ServingRuntime } from "./runtime";
import {
  ANOTHER_PAGE_MESSAGE,
  KEY_COOKIE_MAX_AGE_SECONDS,
  NO_KEY_MESSAGE,
  STRICT_COOKIE_SUFFIX,
  checkKeyAuthorization,
  keyCookieName,
} from "./security";
import { PageServices, pageRoot as computePageRoot } from "./service-record";
import { HandoverRunner, WakeNotifier } from "./services";
import stateSchema from "./state.schema.json";

const STATE_DEREF = dereferenceSchema(
  ((): JsonSchemaObject => {
    const messages: Record<string, JsonSchemaObject> = {};
    for (const [kind, contract] of Object.entries(kernelEventKinds())) {
      if (contract.message) {
        const base = LEAF_RESOURCES[`leaf:event/${kind}`]!;
        messages[`leaf:message/${kind}`] = {
          ...base,
          $id: `leaf:message/${kind}`,
          properties: {
            ...(base["properties"] as Record<string, JsonSchema>),
            text: { type: "string" },
          },
        };
      }
    }
    const verbDoc = Schema.toJsonSchemaDocument(VerbSpecSchema, {
      onExcessProperty: "error",
    });
    const leafVerb: JsonSchemaObject = {
      $id: "leaf:verb",
      ...(verbDoc.schema as JsonSchemaObject),
      ...(Object.keys(verbDoc.definitions).length > 0
        ? { $defs: verbDoc.definitions as Record<string, JsonSchema> }
        : {}),
    };
    const root = stateSchema as JsonSchemaObject;
    return {
      ...root,
      $defs: {
        ...(root["$defs"] as Record<string, JsonSchema>),
        ...LEAF_RESOURCES,
        ...messages,
        "leaf:event": {
          $id: "leaf:event",
          anyOf: Object.keys(LEAF_RESOURCES)
            .sort()
            .map((id) => ({ $ref: id })),
        },
        "leaf:verb": leafVerb,
      },
    };
  })(),
);
const STATE_DEFS = (STATE_DEREF.root as Record<string, unknown>)["$defs"] as Record<
  string,
  JsonSchema
>;
const validateState = (instance: unknown) =>
  STATE_DEREF.validateSubschema(STATE_DEREF.root, instance);

const MINIMAL_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48,
  0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00,
  0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78,
  0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

const BASE_HTML = `<!doctype html>
<html lang="en">
<head><title>t</title></head>
<body>
<main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <p>The cutoff lives in <code>jobs/backfill.py:88</code>.</p>
  <lf-group id="plan-choice-decision" label="Which plan should lead?">
    <h3 id="plan-choice-question">Which plan should lead?</h3>
    <lf-options id="plan-choice" settled>
      <lf-option id="flag-first" label="Flag first"><strong>Flag first</strong> Ship dark.</lf-option>
      <lf-option id="backfill-first" label="Backfill first"><strong>Backfill first</strong> Verify, then flip.</lf-option>
    </lf-options>
  </lf-group>
</section></lf-group>
</main>
</body>
</html>
`;

const FLOW_HTML = BASE_HTML.replace(
  "</section>",
  `  <lf-diagram id="flow"><pre>
graph LR
  A --> B
  </pre></lf-diagram>
</section>`,
);

const MAX_POSTED_BYTES = 10 * 1024 * 1024;
const MAX_POSTED_DEPTH = 64;
const TOO_DEEP = `request body nests deeper than ${MAX_POSTED_DEPTH} levels`;
const NOT_JSON = "request body must be sent as application/json";

const NoopWakeLayer = Layer.succeed(WakeNotifier, {
  wakePage: () => Effect.void,
  wakeInterrupted: () => Effect.void,
  wakeRetryAt: () => Effect.succeed(null),
  nameAdmittedThread: () => Effect.void,
  titleUntitledThreads: () => Effect.succeed(false),
});

const UnreadHandoverLayer = Layer.succeed(HandoverRunner, {
  runRenderPass: () =>
    Effect.succeed({
      outcome: "unread",
      dataVersion: null,
      findings: [],
      visuals: {},
      findingCodes: [],
    }),
});

const makeLayer = (env?: Record<string, string>) => {
  const envLayer =
    env !== undefined
      ? ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))
      : Layer.empty;
  const base = LiveAgentsLayer.pipe(
    Layer.provideMerge(envLayer),
    Layer.provideMerge(BunServices.layer),
  );
  return Layer.mergeAll(ServingRuntime.layer, NoopWakeLayer, UnreadHandoverLayer).pipe(
    Layer.provideMerge(base),
  );
};

const makeClient = (server: PageServerHandle) => {
  const cookie = `${server.cookieName}=${server.token}`;
  const base = `${server.origin}${server.pageRoot}`;
  const req = (path: string, init?: RequestInit) =>
    Effect.promise(() =>
      fetch(`${base}${path}`, {
        ...init,
        headers: {
          Cookie: cookie,
          ...(init?.headers as Record<string, string> | undefined),
        },
      }),
    );
  const get = (path: string, headers?: Record<string, string>) =>
    req(path, headers ? { headers } : undefined);
  const head = (path: string, headers?: Record<string, string>) =>
    req(path, { method: "HEAD", headers });
  const text = (path: string, headers?: Record<string, string>) =>
    get(path, headers).pipe(Effect.flatMap((r) => Effect.promise(() => r.text())));
  const bytes = (path: string, headers?: Record<string, string>) =>
    get(path, headers).pipe(Effect.flatMap((r) => Effect.promise(() => r.bytes())));
  const json = <T = Record<string, unknown>>(
    path: string,
    headers?: Record<string, string>,
  ) =>
    get(path, headers).pipe(
      Effect.flatMap((r) => Effect.promise(() => r.json() as Promise<T>)),
    );
  const getJson = <T = Record<string, unknown>>(
    path: string,
    headers?: Record<string, string>,
  ) =>
    get(path, headers).pipe(
      Effect.flatMap((r) =>
        Effect.promise(() => r.json() as Promise<T>).pipe(
          Effect.map((b) => [r.status, b] as const),
        ),
      ),
    );
  const post = (
    path: string,
    body: RequestInit["body"],
    headers?: Record<string, string>,
  ) =>
    req(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body,
    });
  const postJson = <T = Record<string, unknown>>(
    path: string,
    body: unknown,
    headers?: Record<string, string>,
  ) =>
    post(path, JSON.stringify(body), headers).pipe(
      Effect.flatMap((r) =>
        Effect.promise(() => r.json() as Promise<T>).pipe(
          Effect.map((b) => [r.status, b] as const),
        ),
      ),
    );
  return { cookie, base, req, get, head, text, bytes, json, getJson, post, postJson };
};

const browserObs = (
  type: string,
  sequence = 1,
  extra: Record<string, unknown> = {},
) => ({
  type,
  observed_at: "2099-01-01T00:00:00.000Z",
  sequence,
  monotonic_ms: sequence * 10,
  visibility: "visible",
  ...extra,
});

const carriedAnswer = (html: string): Record<string, unknown> | null => {
  const match =
    /<script type="application\/json" data-lf-first-answer data-lf-runtime>([\s\S]*?)<\/script>[\s\S]*?<template id="lf-source">/.exec(
      html,
    );
  return match === null
    ? null
    : (JSON.parse(match[1]!) as { body: Record<string, unknown> }).body;
};

const findingCode = (body: Record<string, unknown>) =>
  (body["findings"] as Array<{ code: string }>)[0]!.code;

interface SseFrame {
  readonly event: string;
  readonly data: string;
}

const openSse = Effect.fn("test.openSse")(function* (
  url: string,
  headers?: Record<string, string>,
) {
  const res = yield* Effect.promise(() => fetch(url, { headers }));
  expect(res.status).toBe(200);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const pending: Array<SseFrame> = [];
  let closed = false;

  const parse = () => {
    for (let idx = buffer.indexOf("\n\n"); idx >= 0; idx = buffer.indexOf("\n\n")) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      let event = "message";
      const lines: Array<string> = [];
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) lines.push(line.slice(5).trim());
      }
      if (lines.length > 0) pending.push({ event, data: lines.join("\n") });
    }
  };

  const next = (expected?: string, timeoutMs = 15_000): Effect.Effect<SseFrame> =>
    Effect.gen(function* () {
      while (true) {
        while (pending.length === 0) {
          const chunk = yield* Effect.promise(() => reader.read());
          if (chunk.done) {
            closed = true;
            throw new Error("SSE stream closed before expected event");
          }
          buffer += decoder.decode(chunk.value, { stream: true });
          parse();
        }
        const frame = pending.shift()!;
        if (expected === undefined || frame.event === expected) return frame;
      }
    }).pipe(
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.map(
        Option.getOrThrowWith(
          () => new Error(`Timed out waiting for SSE ${expected ?? "any"}`),
        ),
      ),
    );

  const waitClosed = (timeoutMs = 10_000): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      if (closed) return true;
      while (!(yield* Effect.promise(() => reader.read())).done) {}
      closed = true;
      return true;
    }).pipe(
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.map(Option.getOrElse(() => false)),
    );

  yield* Effect.addFinalizer(() =>
    Effect.promise(() => reader.cancel()).pipe(Effect.ignore),
  );
  return { headers: res.headers, next, waitClosed };
});

const readNewsSnapshot = (url: string, headers?: Record<string, string>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const sse = yield* openSse(url, headers);
      const count = url.includes("pages=1") ? 2 : 1;
      const out: Record<string, unknown> = {};
      for (let i = 0; i < count; i++) {
        const frame = yield* sse.next();
        out[frame.event] = JSON.parse(frame.data);
      }
      return out;
    }),
  );

/** Raw TCP client over Bun.connect supporting partial writes, keep-alive, and chunked bodies. */
const openRawTcp = (hostname: string, port: number) =>
  Effect.gen(function* () {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const chunks: Array<Uint8Array> = [];
    let closed = false;
    let waiter: ((value: Uint8Array | null) => void) | null = null;
    let drainWaiter: (() => void) | null = null;
    let pendingBuf = new Uint8Array(0);

    const pushChunk = (data: Uint8Array | null) => {
      if (waiter !== null) {
        const resolve = waiter;
        waiter = null;
        resolve(data);
        return;
      }
      if (data !== null) chunks.push(data);
      else closed = true;
    };
    const wakeDrain = () => {
      if (drainWaiter !== null) {
        const w = drainWaiter;
        drainWaiter = null;
        w();
      }
    };

    const socket = yield* Effect.acquireRelease(
      Effect.promise(() =>
        Bun.connect({
          hostname,
          port,
          socket: {
            data(_s, buf) {
              pushChunk(new Uint8Array(buf));
            },
            close() {
              closed = true;
              pushChunk(null);
              wakeDrain();
            },
            end() {
              closed = true;
              pushChunk(null);
            },
            error() {
              closed = true;
              pushChunk(null);
            },
            drain: wakeDrain,
          },
        }),
      ),
      (sock) =>
        Effect.sync(() => {
          try {
            sock.end();
          } catch {}
        }),
    );

    const writeAll = (input: Uint8Array | string): Effect.Effect<void> =>
      Effect.promise(async () => {
        const data = typeof input === "string" ? encoder.encode(input) : input;
        for (let off = 0; off < data.byteLength && !closed;) {
          const n = socket.write(data.subarray(off));
          if (n > 0) off += n;
          else await new Promise<void>((r) => void (drainWaiter = r));
        }
      });

    const readSome = (timeoutMs = 15_000): Effect.Effect<Uint8Array | null> =>
      Effect.promise<Uint8Array | null>(() =>
        chunks.length > 0
          ? Promise.resolve(chunks.shift()!)
          : closed
            ? Promise.resolve(null)
            : new Promise((r) => void (waiter = r)),
      ).pipe(
        Effect.timeoutOption(Duration.millis(timeoutMs)),
        Effect.map(
          Option.getOrThrowWith(() => new Error("Timed out reading raw TCP socket")),
        ),
      );

    const readHttp = (timeoutMs = 15_000) =>
      Effect.gen(function* () {
        const append = (chunk: Uint8Array) => {
          const next = new Uint8Array(pendingBuf.byteLength + chunk.byteLength);
          next.set(pendingBuf, 0);
          next.set(chunk, pendingBuf.byteLength);
          pendingBuf = next;
        };
        const findSep = () => {
          for (let i = 0; i <= pendingBuf.byteLength - 4; i++) {
            if (
              pendingBuf[i] === 13 &&
              pendingBuf[i + 1] === 10 &&
              pendingBuf[i + 2] === 13 &&
              pendingBuf[i + 3] === 10
            ) {
              return i;
            }
          }
          return -1;
        };
        let sep = findSep();
        while (sep < 0) {
          const part = yield* readSome(timeoutMs);
          if (part === null) throw new Error("TCP closed before HTTP headers");
          append(part);
          sep = findSep();
        }
        const head = decoder.decode(pendingBuf.subarray(0, sep));
        pendingBuf = pendingBuf.subarray(sep + 4);
        const status = Number.parseInt(
          (head.split("\r\n", 1)[0] ?? "").split(" ")[1] ?? "0",
          10,
        );
        const cl = /^content-length:\s*(\d+)/im.exec(head);
        if (cl !== null) {
          const want = Number.parseInt(cl[1]!, 10);
          while (pendingBuf.byteLength < want) {
            const part = yield* readSome(timeoutMs);
            if (part === null) break;
            append(part);
          }
          const body = pendingBuf.slice(0, want);
          pendingBuf = pendingBuf.subarray(want);
          return { status, head, body };
        }
        while (true) {
          const part = yield* readSome(timeoutMs);
          if (part === null) break;
          append(part);
        }
        const body = pendingBuf;
        pendingBuf = new Uint8Array(0);
        return { status, head, body };
      });

    const close = Effect.sync(() => {
      try {
        socket.end();
      } catch {}
    });
    return { writeAll, readHttp, close };
  });

const initPage = Effect.fn("test.initPage")(function* (
  options: {
    readonly html?: string;
    readonly packages?: ReadonlyArray<string>;
    readonly activate?: boolean;
  } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-proc-" });
  const pageDir = pathService.join(tempRoot, "page");
  yield* cmdInit(pageDir, { selected: options.packages ?? ["default"] });
  yield* fs.writeFileString(
    pathService.join(pageDir, "index.html"),
    options.html ?? BASE_HTML,
  );
  if (options.activate !== false) {
    expect((yield* activateSource(pageDir)).error).toBeNull();
  }
  return { tempRoot, pageDir: yield* canonicalPath(pageDir) };
});

const writeNeighborListing = Effect.fn("test.writeNeighborListing")(function* (
  neighborDir: string,
  title: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const home = yield* StateHome;
  yield* fs.makeDirectory(neighborDir, { recursive: true });
  const canon = yield* canonicalPath(neighborDir);
  const lease = yield* fileLock.acquire(pathService.join(canon, SERVER_LOCK));
  yield* writeLeaseFd(lease.fd, "fixture-server");
  const listingPath = home.pageListingPath(canon);
  yield* fs.makeDirectory(pathService.dirname(listingPath), { recursive: true });
  const payload = {
    page: canon,
    server_id: "fixture-server",
    url: "http://127.0.0.1:41234/0123456789abcdef/?t=tok",
    title,
    claim_session: null,
    session_name: null,
    session_cwd: null,
    agent: "Agent",
    activity: {
      presence: "away",
      state: "idle",
      reason: null,
      intervention: null,
      detail: "",
      observed: "",
      observed_kind: null,
      counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
      ts: null,
      next_transition_at: null,
    },
    questions: [],
    threads: { open: 0, unread: 0 },
    unread_threads: [],
  };
  yield* fs.writeFileString(listingPath, `${JSON.stringify(payload)}\n`);
  return { canon, listingPath, payload };
});

const declareDataOnPage = Effect.fn("test.declareDataOnPage")(function* (
  pageDir: string,
  sourceName: string,
  schema: Record<string, unknown>,
  options: {
    readonly contract?: string;
    readonly resources?: ReadonlyArray<string>;
    readonly activate?: boolean;
  } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const contract = options.contract ?? "test-data";
  const tag = `lf-test-${sourceName}`;
  const pageSubDir = pathService.join(pageDir, "page");
  yield* fs.makeDirectory(pageSubDir, { recursive: true });
  const regPath = pathService.join(pageSubDir, "registry.json");
  const existing = (yield* fs.exists(regPath))
    ? (JSON.parse(yield* fs.readFileString(regPath)) as Record<string, unknown>)
    : {};
  const existingData = (existing["$data"] as Record<string, unknown> | undefined) ?? {};
  const existingContracts =
    (existingData["contracts"] as Record<string, unknown> | undefined) ?? {};
  yield* fs.writeFileString(
    regPath,
    JSON.stringify({
      ...existing,
      [tag]: {
        description: `Test data widget for ${sourceName}.`,
        content: "empty",
        attributes: {
          type: "object",
          properties: { source: { type: "string" } },
          required: ["source"],
          additionalProperties: false,
        },
        inputs: { data: { contract, source: "source" } },
      },
      $data: {
        ...existingData,
        contracts: {
          ...existingContracts,
          [contract]: {
            description: `Contract for ${sourceName}.`,
            schema,
            ...(options.resources ? { resources: options.resources } : {}),
          },
        },
      },
    }),
  );
  const indexPath = pathService.join(pageDir, "index.html");
  const html = yield* fs.readFileString(indexPath);
  if (!html.includes(`source="${sourceName}"`)) {
    yield* fs.writeFileString(
      indexPath,
      html.replace(
        "</main>",
        `<${tag} id="data-${sourceName}" source="${sourceName}"></${tag}></main>`,
      ),
    );
  }
  if (options.activate !== false) {
    expect((yield* activateSource(pageDir)).error).toBeNull();
  }
});

// ============================================================================
// 1. Interaction trace, full_trace, preview traces, and diagnostic resilience
// ============================================================================

describe("interaction trace, full_trace, and diagnostic resilience", () => {
  it("records browser entries and server request outcomes, validates batches, applies live full_trace, survives diagnostic failures, and writes traces from read-only previews", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const isoRoot = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-trace-" });
          const env = {
            XDG_STATE_HOME: pathService.join(isoRoot, "state"),
            XDG_CONFIG_HOME: pathService.join(isoRoot, "config"),
          };

          yield* Effect.gen(function* () {
            const { pageDir } = yield* initPage();
            const server = yield* startPageServer({ mode: "live", pageDir });
            const c = makeClient(server);
            const tab = "1".repeat(32);
            const validPayload = {
              tab,
              entries: [
                browserObs("click", 1, {
                  target: "#approve",
                  source: "forged",
                  ts: "forged",
                }),
                browserObs("input", 2, { value: "draft" }),
              ],
            };
            const okRes = yield* c.post(
              "/api/interaction",
              JSON.stringify(validPayload),
            );
            expect(okRes.status).toBe(204);
            expect(yield* Effect.promise(() => okRes.text())).toBe("");

            // Invalid batches and overflowing non-finite JSON number all return 400.
            expect(
              (yield* c.post("/api/interaction", JSON.stringify({ tab, entries: [] })))
                .status,
            ).toBe(400);
            for (const invalid of [
              { type: "" },
              { observed_at: "2026-10-14T12:00:00.000" },
              { sequence: true },
              { monotonic_ms: -1 },
              { visibility: "unknown" },
            ]) {
              expect(
                (yield* c.post(
                  "/api/interaction",
                  JSON.stringify({ tab, entries: [browserObs("keydown", 1, invalid)] }),
                )).status,
              ).toBe(400);
            }
            const missingTime = { ...browserObs("click") } as Record<string, unknown>;
            delete missingTime["observed_at"];
            expect(
              (yield* c.post(
                "/api/interaction",
                JSON.stringify({ tab, entries: [missingTime] }),
              )).status,
            ).toBe(400);
            const overflowing = JSON.stringify({
              tab,
              entries: [browserObs("x")],
            }).replace('"monotonic_ms":10', '"monotonic_ms":1e400');
            expect((yield* c.post("/api/interaction", overflowing)).status).toBe(400);

            expect(
              (yield* Effect.promise(() =>
                fetch(`${c.base}/api/interaction`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(validPayload),
                }),
              )).status,
            ).toBe(401);

            const newsSnap = yield* readNewsSnapshot(`${c.base}/api/news?pages=1`, {
              Cookie: c.cookie,
            });
            expect(newsSnap["pages"]).toBeDefined();
            expect(
              (yield* c.post(
                "/api/reader",
                JSON.stringify({
                  viewport: { width: 1280, height: 800 },
                  color_scheme: "light",
                  user_agent: "Test/1.0",
                }),
              )).status,
            ).toBe(204);
            expect((yield* c.get("/missing")).status).toBe(404);
            expect((yield* c.get("/observations.jsonl")).status).toBe(404);

            const rows = (yield* fs.readFileString(
              pathService.join(pageDir, OBSERVATIONS_FILE),
            ))
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line) as Record<string, unknown>);
            const clientRows = rows.filter((r) => r["source"] === "client");
            expect(clientRows.map((r) => [r["tab"], r["type"]])).toEqual([
              [tab, "click"],
              [tab, "input"],
            ]);
            expect(
              clientRows.every(
                (r) =>
                  r["observed_at"] === "2099-01-01T00:00:00.000Z" &&
                  !String(r["ts"]).startsWith("2099") &&
                  !("received" in r),
              ),
            ).toBe(true);

            const serverRows = rows.filter((r) => r["source"] === "server");
            const triples = new Set(
              serverRows.map((r) => `${r["method"]} ${r["path"]} ${r["status"]}`),
            );
            expect(triples.has("POST /api/interaction 400")).toBe(true);
            expect(triples.has("POST /api/interaction 401")).toBe(true);
            expect(triples.has("GET /missing 404")).toBe(true);
            expect(triples.has("POST /api/interaction 204")).toBe(false);
            expect(triples.has("POST /api/reader 204")).toBe(false);
            expect(triples.has("GET /api/news 200")).toBe(false);
            expect(
              serverRows.every(
                (r) =>
                  !String(r["path"]).includes("?") &&
                  typeof r["durationMs"] === "number" &&
                  r["durationMs"] >= 0,
              ),
            ).toBe(true);

            // full_trace setting in config.toml applies dynamically on the running server's next batch.
            const cfgFile = pathService.join(
              env.XDG_CONFIG_HOME,
              "leaf",
              "config.toml",
            );
            yield* fs.makeDirectory(pathService.dirname(cfgFile), { recursive: true });
            const heldValues: Array<unknown> = [];
            for (const [idx, stated] of [
              "",
              "full_trace = true",
              "full_trace = [",
              'full_trace = "yes"',
            ].entries()) {
              const sequence = idx + 10;
              yield* fs.writeFileString(cfgFile, stated);
              expect(
                (yield* c.post(
                  "/api/interaction",
                  JSON.stringify({
                    tab,
                    entries: [
                      browserObs("input", sequence, { value: "draft", checked: true }),
                    ],
                  }),
                )).status,
              ).toBe(204);
              const lastRow = JSON.parse(
                (yield* fs.readFileString(pathService.join(pageDir, OBSERVATIONS_FILE)))
                  .trim()
                  .split("\n")
                  .at(-1)!,
              ) as Record<string, unknown>;
              expect([lastRow["sequence"], lastRow["checked"]]).toEqual([
                sequence,
                true,
              ]);
              heldValues.push(lastRow["value"] ?? null);
            }
            expect(heldValues).toEqual([null, "draft", null, null]);

            // Read-only preview keeps POST /api/interaction writable while refusing /api/event.
            const beforeEvents = yield* readEvents(pageDir);
            const snap = yield* capturePageSnapshot(
              pageDir,
              parseSourceDocument(BASE_HTML),
              1,
              { url: "/", process: false },
            );
            const preview = yield* startPageServer({
              mode: "preview",
              snapshot: snap.sourceInput,
            });
            const pc = makeClient(preview);
            const previewTab = "2".repeat(32);
            expect(
              (yield* pc.post(
                "/api/interaction",
                JSON.stringify({ tab: previewTab, entries: [browserObs("click")] }),
              )).status,
            ).toBe(204);
            expect((yield* pc.post("/api/event", "{}")).status).toBe(403);
            expect(yield* readEvents(pageDir)).toEqual(beforeEvents);
            expect(
              (yield* readObservations(pageDir, { tab: previewTab })).some(
                (r) => r.source === "client",
              ),
            ).toBe(true);

            // Diagnostic write failure (observations.jsonl replaced by a directory) preserves HTTP 200.
            const obsPath = pathService.join(pageDir, OBSERVATIONS_FILE);
            yield* fs.remove(obsPath);
            yield* fs.makeDirectory(obsPath);
            const [st, body] = yield* c.getJson("/api/state");
            expect(st).toBe(200);
            expect("events" in body).toBe(true);
          }).pipe(Effect.provide(makeLayer(env)));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});

// ============================================================================
// 2. Document delivery, caching, page files, and single-revision consistency
// ============================================================================

describe("document delivery, caching, page files, and single-revision consistency", () => {
  it("keeps root document revision, version, and embedded answer consistent under concurrent edits, omits embedded answer for Leaf-Page fetches, and serves all three document addresses", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { pageDir } = yield* initPage();
          yield* cmdStamp(pageDir, "v1");

          const server = yield* startPageServer({ mode: "live", pageDir });
          const c = makeClient(server);
          const own = computePageRoot(pageDir, server.token);

          const state1 = yield* c.json<{
            active: { revision: number; executable: string; url: string };
          }>("/api/state");
          const revUrl = state1.active.url;
          for (const addr of ["/", "/versions/v1.html", revUrl]) {
            const html = yield* c.text(addr);
            expect(html, addr).toContain(
              `<link rel="canonical" href="${own}/" data-lf-runtime>`,
            );
            expect(html, addr).toContain(
              '<meta name="lf-revision" content="1" data-lf-runtime>',
            );
            expect(html, addr).toContain(
              `<meta name="lf-executable" content="${state1.active.executable}" data-lf-runtime>`,
            );
            const entry = /data-lf-entry="([^"]+)"/.exec(html)![1]!;
            expect(
              (yield* Effect.promise(() =>
                fetch(`${server.origin}${entry}`, { headers: { Cookie: c.cookie } }),
              )).status,
            ).toBe(200);
          }

          expect(carriedAnswer(yield* c.text(revUrl))).not.toBeNull();
          expect(
            carriedAnswer(yield* c.text(revUrl, { "Leaf-Page": server.pageScope })),
          ).toBeNull();

          // Prose edit keeps executable; adding a script changes it.
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASE_HTML.replace("<h2>Plan</h2>", "<h2>The plan, restated</h2>"),
          );
          const reworded = yield* c.json<{
            active: { revision: number; executable: string };
          }>("/api/state");
          expect(reworded.active).toMatchObject({
            revision: 2,
            executable: state1.active.executable,
          });

          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASE_HTML.replace(
              "</head>",
              '<script type="module">window.ran = 1;</script></head>',
            ),
          );
          const recoded = yield* c.json<{
            active: { revision: number; executable: string };
          }>("/api/state");
          expect(recoded.active.revision).toBe(3);
          expect(recoded.active.executable).not.toBe(reworded.active.executable);
          expect(yield* c.text("/")).toContain(
            `<meta name="lf-executable" content="${recoded.active.executable}" data-lf-runtime>`,
          );

          // Concurrent edit/stamp right after stateFor never splits revision, version, or embedded answer.
          const { pageDir: raceDir } = yield* initPage();
          yield* cmdStamp(raceDir, "v1");
          let stampedOnce = false;
          const raceServer = yield* startPageServer({ mode: "live", pageDir: raceDir });
          const rc = makeClient(raceServer);
          const origStateFor = raceServer.source.stateFor;
          Object.assign(raceServer.source, {
            stateFor: (viewRev: number | undefined) =>
              origStateFor(viewRev).pipe(
                Effect.tap(() =>
                  stampedOnce
                    ? Effect.void
                    : Effect.gen(function* () {
                        stampedOnce = true;
                        yield* fs.writeFileString(
                          pathService.join(raceDir, "index.html"),
                          BASE_HTML.replace(
                            "<title>t</title>",
                            "<title>New title</title>",
                          ),
                        );
                        yield* cmdStamp(raceDir, "Concurrent v2");
                      }).pipe(Effect.ignore),
                ),
              ),
          });
          const firstHtml = yield* rc.text("/");
          expect(stampedOnce).toBe(true);
          expect(firstHtml).toContain(
            '<meta name="lf-revision" content="1" data-lf-runtime>',
          );
          expect(firstHtml).toContain(
            '<meta name="lf-version" content="1" data-lf-runtime>',
          );
          expect(firstHtml).toContain("<title>t</title>");
          const carried = carriedAnswer(firstHtml) as {
            active: { revision: number; version: number };
          };
          expect([carried.active.revision, carried.active.version]).toEqual([1, 1]);

          const secondHtml = yield* rc.text("/");
          expect(secondHtml).toContain(
            '<meta name="lf-revision" content="2" data-lf-runtime>',
          );
          expect(secondHtml).toContain(
            '<meta name="lf-version" content="2" data-lf-runtime>',
          );
          expect(secondHtml).toContain("<title>New title</title>");
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });

  it("preserves external URLs, declared reaction order, immutable vs no-cache Cache-Control, shared revision resource roots across restarts, Referer-pinned /page/ files, and Leaf namespace isolation", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { tempRoot, pageDir } = yield* initPage({ activate: false });

          const font =
            "https://fonts.googleapis.com/css2?family=Instrument+Sans&display=swap";
          const chart = "https://esm.sh/chart.js@4";
          const tailwind = "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4";
          yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(pageDir, "page", "app.js"),
            `import "${chart}";\n`,
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "page", "data.json"),
            '"first"',
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "page", ".notes"),
            "hidden",
          );
          const pngFile = pathService.join(tempRoot, "dot.png");
          yield* fs.writeFile(pngFile, MINIMAL_PNG);
          const [uploadedMedia] = yield* cmdMedia(pageDir, [pngFile]);

          const pageWithExternals = BASE_HTML.replace(
            "</head>",
            `<link rel="stylesheet" href="${font.replaceAll("&", "&amp;")}">\n` +
              `<style>@import url("${font}"); main { font-family: "Instrument Sans"; }</style>\n` +
              `<script defer src="${tailwind}"></script>\n` +
              `<script type="module" src="./page/app.js"></script>\n</head>`,
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            pageWithExternals,
          );
          yield* cmdStamp(pageDir, "v1");

          const server = yield* startPageServer({ mode: "live", pageDir });
          const c = makeClient(server);

          const doc1Html = yield* c.text("/");
          expect(doc1Html).toContain(font.replaceAll("&", "&amp;"));
          expect(doc1Html).toContain(font);
          expect(doc1Html).toContain(tailwind);
          const root1 = /data-lf-entry="([^"]+)\/leaf\.js"/
            .exec(doc1Html)![1]!
            .slice(server.pageRoot.length);
          expect(yield* c.text(`${root1}/page/app.js`)).toBe(`import "${chart}";\n`);

          // Declared $reactions.emoji order is preserved (not sorted).
          const cand = yield* readPageCandidate(pageDir);
          const expectedEmoji = (
            cand!.registry["$reactions"] as { emoji: ReadonlyArray<string> }
          ).emoji;
          expect(expectedEmoji).not.toEqual([...expectedEmoji].sort());
          const servedReg = yield* c.json<{
            $reactions: { emoji: ReadonlyArray<string> };
          }>(`${root1}/registry.json`);
          expect(servedReg.$reactions.emoji).toEqual(expectedEmoji);

          // Cache-Control matrix.
          const immutable = "private, max-age=31536000, immutable";
          const noCache = "private, no-cache";
          for (const [path, want] of [
            [`${root1}/leaf.js`, [200, immutable]],
            [`${root1}/theme.css`, [200, immutable]],
            [uploadedMedia!.path, [200, immutable]],
            ["/media/0123456789abcdef.png", [404, noCache]],
            ["/", [200, noCache]],
            ["/api/state", [200, noCache]],
            [`${root1}/no-such-module.js`, [404, noCache]],
            [`${root1}${uploadedMedia!.path}`, [404, noCache]],
            ["/revisions/0123456789abcdef/leaf.js", [404, noCache]],
          ] as const) {
            const res = yield* c.get(path);
            expect([res.status, res.headers.get("cache-control")], path).toEqual(want);
          }

          // Document-only edit shares root1; page/app.js edit rotates root; fresh server serves root1.
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            pageWithExternals.replace("<h2>Plan</h2>", "<h2>Restated plan</h2>"),
          );
          const root2 = /data-lf-entry="([^"]+)\/leaf\.js"/
            .exec(yield* c.text("/"))![1]!
            .slice(server.pageRoot.length);
          expect(root2).toBe(root1);

          yield* fs.writeFileString(
            pathService.join(pageDir, "page", "app.js"),
            'document.title = "Second";',
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "page", "data.json"),
            '"second"',
          );
          const root3 = /data-lf-entry="([^"]+)\/leaf\.js"/
            .exec(yield* c.text("/"))![1]!
            .slice(server.pageRoot.length);
          expect(root3).not.toBe(root1);
          expect(yield* c.text(`${root3}/page/app.js`)).toBe(
            'document.title = "Second";',
          );

          yield* Effect.scoped(
            Effect.gen(function* () {
              const fresh = makeClient(
                yield* startPageServer({ mode: "live", pageDir }),
              );
              expect(yield* fresh.text(`${root1}/page/app.js`)).toBe(
                `import "${chart}";\n`,
              );
            }),
          );

          // Referer-pinned /page/data.json reads r1 vs r3 and refuses dotfiles/missing/traversal.
          const rev1 = (yield* readEvents(pageDir)).find(
            (e) => e.revision === 1 && e.activation !== undefined,
          )!;
          const readPageData = (refPath: string, target = "/page/data.json") =>
            c
              .get(target, { Referer: `${c.base}${refPath}` })
              .pipe(
                Effect.flatMap((r) =>
                  Effect.promise(() => r.text()).pipe(
                    Effect.map((t) => [r.status, t] as const),
                  ),
                ),
              );
          expect(yield* readPageData("/")).toEqual([200, '"second"']);
          expect(yield* readPageData("/versions/v1.html")).toEqual([200, '"first"']);
          expect(yield* readPageData(`/revisions/${rev1.activation}.html`)).toEqual([
            200,
            '"first"',
          ]);
          for (const bad of [
            "/page/.notes",
            "/page/missing.json",
            "/page/../events.jsonl",
          ]) {
            expect((yield* readPageData("/", bad))[0], bad).toBe(404);
          }

          // Root-relative fallback serves page/data/one.json while Leaf's own namespaces stay isolated.
          const leafOwn = [
            "/versions/v1.html",
            "/api/state",
            "/api/missing",
            "/vendor/late.js",
            "/runtime/notes.txt",
            "/media/one.png",
          ];
          const before = yield* Effect.forEach(leafOwn, (p) =>
            c.get(p).pipe(Effect.map((r) => r.status)),
          );
          for (const p of ["/data/one.json", ...leafOwn]) {
            const target = pathService.join(pageDir, "page", p.slice(1));
            yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
            yield* fs.writeFileString(target, "mine");
          }
          expect((yield* c.get("/")).status).toBe(200);
          expect(yield* c.text("/data/one.json")).toBe("mine");
          for (let i = 0; i < leafOwn.length; i++) {
            const res = yield* c.get(leafOwn[i]!);
            expect(res.status, leafOwn[i]).toBe(before[i]);
            expect(yield* Effect.promise(() => res.text()), leafOwn[i]).not.toContain(
              "mine",
            );
          }
          expect((yield* c.get("/data/missing.json")).status).toBe(404);
          expect((yield* c.get("/events.jsonl")).status).toBe(404);
          expect(
            (yield* c.get("/data/one.json", { "Service-Worker": "script" })).status,
          ).toBe(404);
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });
});

// ============================================================================
// 3. Live samples, message samples, nested samples, fixtures, and preview samples
// ============================================================================

describe("live samples, message samples, nested samples, fixtures, and preview samples", () => {
  it("supports template and generated samples with captured resources, proxy prefix, thread seeding, message templates, nested scoping/cascade release, and hidden neighbors", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { tempRoot, pageDir } = yield* initPage({ activate: false });

          const moduleBytes =
            'document.getElementById("child-copy").dataset.module = "captured";';
          yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(pageDir, "page", "sample.js"),
            moduleBytes,
          );
          const templates =
            '<template id="practice" data-sample><h1>Practice</h1><p id="child-copy">Child text.</p><script type="module" src="/page/sample.js"></script></template>' +
            '<template id="seeded" data-sample data-sample-threads="aabb0011"><h1>Seeded</h1><p id="plan">The cutoff lives in the plan.</p></template>' +
            '<template id="outer" data-sample><h1>Outer</h1><template id="practice" data-sample><h1>Nested practice</h1></template><template id="nested-only" data-sample><h1>Nested only</h1></template></template>';
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASE_HTML.replace("</main>", `${templates}</main>`),
          );
          yield* cmdStamp(pageDir, "v1");
          yield* fs.writeFileString(
            pathService.join(pageDir, "page", "sample.js"),
            'throw Error("mutable code");',
          );
          yield* writeNeighborListing(
            pathService.join(tempRoot, "neighbor"),
            "Neighbor",
          );

          const server = yield* startPageServer({ mode: "live", pageDir });
          const c = makeClient(server);
          const sampleLog = (childOriginUrl: string) =>
            Effect.promise(async () => {
              const res = await fetch(
                `${childOriginUrl.replace(/\/$/, "")}/api/events`,
              );
              expect(res.status).toBe(200);
              return ((await res.json()) as Array<Record<string, unknown>>).filter(
                (e) => e["kind"] !== "activation",
              );
            });

          // 1. Template AND generated source samples capture r1 assets, render inert, hide neighbors,
          //    isolate child events, trace child interactions to parent, and revoke on release.
          for (const generated of [false, true]) {
            const [st, allocated] = yield* c.postJson(
              "/api/samples",
              generated
                ? {
                    source:
                      '<!doctype html><html lang="en"><head><title>Gen</title></head>' +
                      '<body><main><h1>Practice</h1><p id="child-copy">Child text.</p>' +
                      '<script type="module" src="/page/sample.js"></script></main></body></html>',
                  }
                : { template: "practice" },
              { "Leaf-View-Revision": "1" },
            );
            expect(st).toBe(200);
            const childUrl = `${server.origin}${String(allocated["url"]).replace(/\/$/, "")}`;
            const childHtml = yield* Effect.promise(() =>
              fetch(`${childUrl}/`).then((r) => r.text()),
            );
            expect(childHtml).toContain("Child text.");
            expect(childHtml).not.toContain("data-lf-share-url");
            expect(childHtml).toMatch(/<html[^>]*\binert\b/);
            const assetsBase = /data-lf-entry="([^"]+)"/
              .exec(childHtml)![1]!
              .slice(0, -"leaf.js".length);
            expect(
              yield* Effect.promise(() =>
                fetch(`${server.origin}${assetsBase}page/sample.js`).then((r) =>
                  r.text(),
                ),
              ),
            ).toBe(moduleBytes);

            const parentNews = yield* readNewsSnapshot(`${c.base}/api/news?pages=1`, {
              Cookie: c.cookie,
            });
            expect(
              (parentNews["pages"] as { pages: unknown[] }).pages.length,
            ).toBeGreaterThanOrEqual(1);
            const childNews = yield* readNewsSnapshot(`${childUrl}/api/news?pages=1`);
            expect((childNews["pages"] as { pages: unknown[] }).pages).toEqual([]);

            const childTab = (generated ? "d" : "c").repeat(32);
            expect(
              (yield* Effect.promise(() =>
                fetch(`${childUrl}/api/interaction`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    tab: childTab,
                    entries: [browserObs("click")],
                  }),
                }),
              )).status,
            ).toBe(204);

            const parentBefore = yield* readEvents(pageDir);
            expect(
              (yield* Effect.promise(() =>
                fetch(`${childUrl}/api/event`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    kind: "comment",
                    revision: 1,
                    text: "A child comment",
                    anchor: { element: "child-copy" },
                    attempt: `child_sample_${generated ? "gen" : "tpl"}_1`,
                  }),
                }),
              )).status,
            ).toBe(200);
            expect((yield* sampleLog(childUrl)).length).toBe(1);
            expect(yield* readEvents(pageDir)).toEqual(parentBefore);

            if (generated) {
              const [badSt, badBody] = yield* c.postJson(
                "/api/samples",
                { source: '<main><lf-unknown id="bad"></lf-unknown></main>' },
                { "Leaf-View-Revision": "1" },
              );
              expect(badSt).toBe(400);
              expect(String(badBody["error"])).toContain("invalid sample");
              expect(
                (yield* Effect.promise(() => fetch(`${childUrl}/api/state`))).status,
              ).toBe(200);
            }

            expect(
              (yield* Effect.promise(() =>
                fetch(`${childUrl}/api/release`, { method: "POST", body: "{}" }),
              )).status,
            ).toBe(200);
            expect(
              (yield* Effect.promise(() => fetch(`${childUrl}/api/state`))).status,
            ).toBe(404);
            expect(
              (yield* readObservations(pageDir, { tab: childTab })).some(
                (r) => r["page"] === allocated["page"],
              ),
            ).toBe(true);
          }

          // 2. Proxy prefix on sample allocation.
          const [proxSt, proxBody] = yield* c.postJson(
            "/api/samples",
            { template: "practice" },
            { "X-Forwarded-Prefix": "/triage", "Leaf-View-Revision": "1" },
          );
          expect(proxSt).toBe(200);
          const proxChild = String(proxBody["url"]);
          expect(proxChild.startsWith("/triage/")).toBe(true);
          expect(
            yield* Effect.promise(() =>
              fetch(`${server.origin}${proxChild.slice("/triage".length)}`, {
                headers: { "X-Forwarded-Prefix": "/triage", Accept: "text/html" },
              }).then((r) => r.text()),
            ),
          ).toContain("Practice");

          // 3. data-sample-threads seeds empty before thread exists, seeds declared thread once present, resets on recreate.
          const [eSt, eBody] = yield* c.postJson(
            "/api/samples",
            { template: "seeded" },
            { "Leaf-View-Revision": "1" },
          );
          expect(eSt).toBe(200);
          expect(yield* sampleLog(`${server.origin}${String(eBody["url"])}`)).toEqual(
            [],
          );

          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAllAdmitted([
              {
                kind: "comment",
                id: "aabb0011",
                author: "agent",
                agent: "Example",
                revision: 1,
                anchor: { element: "plan" },
                text: "Selected thread",
              },
              {
                kind: "comment",
                id: "aabb0022",
                author: "agent",
                agent: "Example",
                revision: 1,
                anchor: { element: "plan" },
                text: "Outside thread",
              },
            ]),
          );
          const seededReplyText =
            'Seeded reply\n\n<lf-code id="seed-code">\n<pre><code class="language-python">print("seed")</code></pre></lf-code>';
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "reply",
              author: "agent",
              parent: "aabb0011",
              revision: 1,
              text: seededReplyText,
            }),
          );
          const urls: Array<string> = [];
          for (let i = 0; i < 2; i++) {
            const [sSt, sBody] = yield* c.postJson(
              "/api/samples",
              { template: "seeded" },
              { "Leaf-View-Revision": "1" },
            );
            expect(sSt).toBe(200);
            const u = `${server.origin}${String(sBody["url"])}`;
            urls.push(u);
            expect((yield* sampleLog(u)).map((e) => e["text"])).toEqual([
              "Selected thread",
              seededReplyText,
            ]);
          }
          expect(urls[0]).not.toBe(urls[1]);
          const [missSt, missBody] = yield* c.postJson(
            "/api/samples",
            { template: "missing" },
            { "Leaf-View-Revision": "1" },
          );
          expect([
            missSt,
            String(missBody["error"]).includes("unknown sample template"),
          ]).toEqual([400, true]);

          // 4. Message samples load fixture & threads from agent reply HTML and refuse missing/plain messages.
          const msgReply = (yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "reply",
              author: "agent",
              parent: "aabb0011",
              revision: 1,
              text:
                `Try it:\n\n<script id="reply-fixture" type="application/json">${JSON.stringify(
                  [{ kind: "comment", text: "Fixture question" }],
                )}</script>` +
                '<lf-sample id="fixture-sample"><template id="fixture-practice" data-sample data-sample-events="reply-fixture"><h1>From the fixture</h1></template></lf-sample>' +
                '<lf-sample id="thread-sample"><template id="thread-practice" data-sample data-sample-threads="aabb0022"><h1>From the thread</h1></template></lf-sample>',
            }),
          )).record;
          for (const [tpl, heading, texts] of [
            ["fixture-practice", "From the fixture", ["Fixture question"]],
            ["thread-practice", "From the thread", ["Outside thread"]],
          ] as const) {
            const [mSt, mBody] = yield* c.postJson(
              "/api/samples",
              { template: tpl, message: msgReply.id },
              { "Leaf-View-Revision": "1" },
            );
            expect(mSt).toBe(200);
            const cUrl = `${server.origin}${String(mBody["url"])}`;
            expect(
              yield* Effect.promise(() => fetch(cUrl).then((r) => r.text())),
            ).toContain(heading);
            expect((yield* sampleLog(cUrl)).map((e) => e["text"])).toEqual(texts);
          }
          expect(
            (yield* c.postJson(
              "/api/samples",
              { template: "fixture-practice" },
              { "Leaf-View-Revision": "1" },
            ))[0],
          ).toBe(400);
          const [plainSt, plainBody] = yield* c.postJson(
            "/api/samples",
            { template: "fixture-practice", message: "aabb0011" },
            { "Leaf-View-Revision": "1" },
          );
          expect([plainSt, String(plainBody["error"]).includes("holds HTML")]).toEqual([
            400,
            true,
          ]);

          // 5. Nested sample lookup stays within requesting page and parent release cascades to nested child.
          const [, outerBody] = yield* c.postJson(
            "/api/samples",
            { template: "outer" },
            { "Leaf-View-Revision": "1" },
          );
          const outerUrl = `${server.origin}${String(outerBody["url"]).replace(/\/$/, "")}`;
          const nestedRes = yield* Effect.promise(() =>
            fetch(`${outerUrl}/api/samples`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ template: "practice" }),
            }),
          );
          expect(nestedRes.status).toBe(200);
          const nestedUrl = `${server.origin}${String(((yield* Effect.promise(() => nestedRes.json())) as { url: string }).url).replace(/\/$/, "")}`;
          expect(
            yield* Effect.promise(() => fetch(`${nestedUrl}/`).then((r) => r.text())),
          ).toContain("Nested practice");
          expect(
            (yield* c.postJson(
              "/api/samples",
              { template: "nested-only" },
              { "Leaf-View-Revision": "1" },
            ))[0],
          ).toBe(400);
          expect(
            (yield* Effect.promise(() =>
              fetch(`${outerUrl}/api/release`, { method: "POST", body: "{}" }),
            )).status,
          ).toBe(200);
          expect((yield* Effect.promise(() => fetch(`${nestedUrl}/`))).status).toBe(
            404,
          );
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });

  it("allocates concurrent samples without holding the parent lock, freezes preview thread samples against parent edits, and isolates fixture histories across siblings and nested documents", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { pageDir } = yield* initPage({ activate: false });

          // 1. Concurrent sample allocations hold no parent lock and freeze one log reading.
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASE_HTML.replace(
              "</main>",
              '<template id="practice" data-sample data-sample-threads="aabb0011"><h1>Practice</h1></template></main>',
            ),
          );
          yield* activateSource(pageDir);
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              id: "aabb0011",
              author: "user",
              revision: 1,
              text: "Before allocation",
            }),
          );
          const server = yield* startPageServer({ mode: "live", pageDir });
          const c = makeClient(server);
          const bothAllocating = yield* Deferred.make<void>();
          const releaseAlloc = yield* Deferred.make<void>();
          let entered = 0;
          const origSampleInputs = server.source.sampleInputs;
          Object.assign(server.source, {
            sampleInputs: (rev: number) =>
              origSampleInputs(rev).pipe(
                Effect.tap(() =>
                  Effect.gen(function* () {
                    if (++entered === 2)
                      yield* Deferred.succeed(bothAllocating, undefined);
                    yield* Deferred.await(releaseAlloc);
                  }),
                ),
              ),
          });
          const f1 = yield* Effect.forkChild(
            c.postJson<{ url: string }>("/api/samples", { template: "practice" }),
          );
          const f2 = yield* Effect.forkChild(
            c.postJson<{ url: string }>("/api/samples", { template: "practice" }),
          );
          yield* Deferred.await(bothAllocating);
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "reply",
              author: "user",
              parent: "aabb0011",
              revision: 1,
              text: "After capture",
            }),
          );
          yield* Deferred.succeed(releaseAlloc, undefined);
          const [[st1, b1], [st2, b2]] = [yield* Fiber.join(f1), yield* Fiber.join(f2)];
          expect([st1, st2]).toEqual([200, 200]);
          expect(b1.url).not.toBe(b2.url);
          for (const url of [b1.url, b2.url]) {
            const evs = (yield* Effect.promise(() =>
              fetch(`${server.origin}${url}api/events`).then((r) => r.json()),
            )) as Array<{ kind: string; text?: string }>;
            expect(
              evs.filter((e) => e.kind !== "activation").map((e) => e.text),
            ).toEqual(["Before allocation"]);
          }

          // 2. Frozen preview sample at r2 freezes threads & data against later parent edits and refuses /api/media.
          const { pageDir: prevDir } = yield* initPage();
          yield* declareDataOnPage(prevDir, "builds", { type: "array" });
          yield* withPageTransaction(prevDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              id: "ccdd0011",
              author: "user",
              revision: 1,
              text: "Frozen seed",
            }),
          );
          yield* cmdDataSet(prevDir, "builds", ["checked"]);
          const prevHtml = (yield* fs.readFileString(
            pathService.join(prevDir, "index.html"),
          )).replace(
            "</main>",
            '<template id="practice" data-sample data-sample-threads="ccdd0011"><h1>Frozen child</h1></template></main>',
          );
          const snap = yield* capturePageSnapshot(
            prevDir,
            parseSourceDocument(prevHtml),
            2,
            { url: "/", process: false },
          );
          yield* withPageTransaction(prevDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "reply",
              author: "user",
              parent: "ccdd0011",
              revision: 1,
              text: "Later reply",
            }),
          );
          yield* cmdDataSet(prevDir, "builds", ["later"]);
          const prevEventsBefore = yield* readEvents(prevDir);

          const preview = yield* startPageServer({
            mode: "preview",
            snapshot: snap.sourceInput,
          });
          const pc = makeClient(preview);
          for (const headers of [undefined, { "Leaf-View-Revision": "2" }]) {
            const [sSt, { url }] = yield* pc.postJson<{ url: string }>(
              "/api/samples",
              { template: "practice" },
              headers,
            );
            expect(sSt).toBe(200);
            const childState = (yield* Effect.promise(() =>
              fetch(`${preview.origin}${url}api/state`).then((r) => r.json()),
            )) as { data: { sources: { builds: { value: unknown } } } };
            expect(childState.data.sources.builds.value).toEqual(["checked"]);
            const childEvs = (yield* Effect.promise(() =>
              fetch(`${preview.origin}${url}api/events`).then((r) => r.json()),
            )) as Array<{ kind: string; text?: string }>;
            expect(
              childEvs.filter((e) => e.kind !== "activation").map((e) => e.text),
            ).toEqual(["Frozen seed"]);
          }
          expect((yield* pc.post("/api/media", "{}")).status).toBe(403);
          expect(yield* readEvents(prevDir)).toEqual(prevEventsBefore);
          expect(
            (yield* readData(prevDir, (yield* readPageCandidate(prevDir))!.registry))
              .sources["builds"],
          ).toMatchObject({ value: ["later"] });

          // 3. Fixtures share captured history across siblings, isolate child gestures, reset on recreate,
          //    and resolve nested fixtures in immediate parent document.
          const { pageDir: fixDir } = yield* initPage({ activate: false });
          const history = [
            {
              id: "aabb0011",
              kind: "comment",
              text: "Review the room",
              anchor: { element: "room" },
            },
            {
              id: "aabb0012",
              kind: "reply",
              parent: "aabb0011",
              author: "agent",
              text: 'A sample answer\n\n<lf-code id="answer-code">\n<pre><code class="language-python">1</code></pre></lf-code>',
            },
            {
              kind: "action",
              widget: "route",
              verb: "choose",
              detail: { value: ["fast"] },
              revision: 27,
              answered: true,
            },
          ];
          const childContent =
            '<h1>Room</h1><p id="room">Projector.</p>' +
            '<lf-group id="route-ask" label="Route"><h2 id="route-ask-h">Route</h2>' +
            '<lf-options id="route"><lf-option id="fast">Fast</lf-option><lf-option id="slow">Slow</lf-option></lf-options></lf-group>';
          const fixHtml = BASE_HTML.replace(
            "</main>",
            `<script id="fixture" type="application/json">${JSON.stringify(history)}</script>` +
              `<template id="first" data-sample data-sample-events="fixture">${childContent}</template>` +
              `<template id="second" data-sample data-sample-events="fixture">${childContent}</template>` +
              `<template id="nested-outer" data-sample data-sample-events="fixture">${childContent}` +
              `<script id="fixture" type="application/json">[{"kind":"comment","text":"Nested fixture"}]</script>` +
              `<template id="nested-inner" data-sample data-sample-events="fixture"><h1>Inner</h1></template></template></main>`,
          );
          yield* fs.writeFileString(pathService.join(fixDir, "index.html"), fixHtml);
          yield* cmdStamp(fixDir, "v1");
          const fixParentBefore = yield* readEvents(fixDir);
          yield* fs.writeFileString(
            pathService.join(fixDir, "index.html"),
            fixHtml.replace("Review the room", "Changed fixture"),
          );

          const fixServer = yield* startPageServer({ mode: "live", pageDir: fixDir });
          const fc = makeClient(fixServer);
          const allocFix = (parentUrl: string, template: string, pinRev?: string) =>
            Effect.promise(async () => {
              const res = await fetch(`${parentUrl}/api/samples`, {
                method: "POST",
                headers: {
                  Cookie: fc.cookie,
                  "Content-Type": "application/json",
                  ...(pinRev ? { "Leaf-View-Revision": pinRev } : {}),
                },
                body: JSON.stringify({ template }),
              });
              expect(res.status).toBe(200);
              return `${fixServer.origin}${((await res.json()) as { url: string }).url}`;
            });
          const noTsEvents = (childUrl: string) =>
            Effect.promise(async () =>
              (
                (await fetch(`${childUrl}api/events`).then((r) => r.json())) as Array<
                  Record<string, unknown>
                >
              )
                .filter((e) => e["kind"] !== "activation")
                .map(({ ts: _ts, ...rest }) => rest),
            );

          const firstChild = yield* allocFix(fc.base, "first", "1");
          const secondChild = yield* allocFix(fc.base, "second", "1");
          const initial = yield* noTsEvents(firstChild);
          expect(initial[0]!["text"]).toBe("Review the room");
          expect(String(initial[1]!["text"])).toContain('<lf-code id="answer-code"');
          expect(initial[2]!["revision"]).toBe(1);
          expect((initial[2]!["meaning"] as { scope: string }).scope).toBe("page");
          expect(yield* noTsEvents(secondChild)).toEqual(initial);

          expect(
            (yield* Effect.promise(() =>
              fetch(`${firstChild}api/event`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  kind: "reply",
                  revision: 1,
                  parent: "aabb0011",
                  text: "Only the first child",
                  attempt: "fixture_child_reply_1",
                }),
              }),
            )).status,
          ).toBe(200);
          expect((yield* noTsEvents(firstChild)).length).toBe(4);
          expect(yield* noTsEvents(secondChild)).toEqual(initial);
          expect(yield* readEvents(fixDir)).toEqual(fixParentBefore);
          expect(
            (yield* Effect.promise(() =>
              fetch(`${firstChild}api/release`, { method: "POST", body: "{}" }),
            )).status,
          ).toBe(200);
          expect(yield* noTsEvents(yield* allocFix(fc.base, "first", "1"))).toEqual(
            initial,
          );

          const nOuter = yield* allocFix(fc.base, "nested-outer", "1");
          const nInner = yield* allocFix(nOuter.replace(/\/$/, ""), "nested-inner");
          expect((yield* noTsEvents(nOuter))[0]!["text"]).toBe("Review the room");
          expect((yield* noTsEvents(nInner)).map((e) => e["text"])).toEqual([
            "Nested fixture",
          ]);
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });
});

// ============================================================================
// 4. Media streaming ranges, HEAD zero-read, chunked upload dedup, and CSP
// ============================================================================

describe("media uploads, streaming ranges, HEAD zero-read, and CSP policies", () => {
  it("avoids whole-file reads on cold GET and HEAD, serves bounded ranges, deduplicates chunked uploads, enforces boundary refusals, and sandboxes only SVG", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { tempRoot, pageDir } = yield* initPage({ activate: false });

          const clipSize = 512_000;
          const clip = new Uint8Array(clipSize);
          for (let i = 0; i < clipSize; i++) clip[i] = 48 + (i % 10);
          const clipSrc = pathService.join(tempRoot, "large.mp4");
          const svgSrc = pathService.join(tempRoot, "logo.svg");
          const webmSrc = pathService.join(tempRoot, "clip.webm");
          yield* fs.writeFile(clipSrc, clip);
          yield* fs.writeFileString(
            svgSrc,
            '<svg xmlns="http://www.w3.org/2000/svg"><rect width="9"/></svg>',
          );
          yield* fs.writeFile(webmSrc, Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3]));
          const [mediaClip, mediaSvg, mediaWebm] = yield* cmdMedia(pageDir, [
            clipSrc,
            svgSrc,
            webmSrc,
          ]);
          yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
            recursive: true,
          });
          yield* fs.writeFile(pathService.join(pageDir, "page", "large.mp4"), clip);
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASE_HTML.replace(
              "</main>",
              `<video controls preload="none" src="${mediaClip!.path}"></video></main>`,
            ),
          );
          yield* cmdStamp(pageDir, "v1");

          const server = yield* startPageServer({ mode: "live", pageDir });
          const c = makeClient(server);

          // 1. Cold GET / and HEAD on /media/large.mp4 & /revisions/.../page/large.mp4 read 0 bytes!
          const sliceReads: Array<number> = [];
          const origBunFile = Bun.file;
          const fileSpy = vi.spyOn(Bun, "file").mockImplementation(((
            ...args: Parameters<typeof Bun.file>
          ) => {
            const handle = origBunFile(...args);
            const firstArg: unknown = args[0];
            if (typeof firstArg === "string" && firstArg.endsWith(".mp4")) {
              const origSlice = handle.slice.bind(handle);
              return Object.assign(handle, {
                slice: (start?: number, end?: number) => {
                  sliceReads.push((end ?? clipSize) - (start ?? 0));
                  return origSlice(start, end);
                },
              });
            }
            return handle;
          }) as typeof Bun.file);
          try {
            const docHtml = yield* c.text("/");
            expect(sliceReads).toEqual([]);
            const root = /data-lf-entry="([^"]+)\/leaf\.js"/
              .exec(docHtml)![1]!
              .slice(server.pageRoot.length);
            for (const route of [mediaClip!.path, `${root}/page/large.mp4`]) {
              const headRes = yield* c.head(route);
              expect([
                headRes.status,
                headRes.headers.get("content-length"),
                (yield* Effect.promise(() => headRes.bytes())).byteLength,
              ]).toEqual([200, String(clipSize), 0]);
              expect(sliceReads, `HEAD ${route} must read 0 bytes`).toEqual([]);

              const part = yield* c.get(route, { Range: "bytes=100-131" });
              expect(part.status, route).toBe(206);
              expect(yield* Effect.promise(() => part.bytes())).toEqual(
                clip.slice(100, 132),
              );
              if (route === mediaClip!.path) expect(sliceReads).toEqual([32]);
              sliceReads.length = 0;

              const past = yield* c.get(route, { Range: "bytes=9999999-" });
              expect([
                past.status,
                past.headers.get("x-content-type-options"),
                Boolean(past.headers.get("cache-control")),
              ]).toEqual([416, "nosniff", true]);
              expect(
                (yield* readObservations(pageDir, { types: ["request"] })).at(-1)?.[
                  "status"
                ],
              ).toBe(416);
            }
          } finally {
            fileSpy.mockRestore();
          }

          // 2. Fixed-length and chunked ReadableStream PNG uploads deduplicate to one file.
          const u1 = yield* c.post("/api/media", MINIMAL_PNG, {
            "Content-Type": "image/png",
          });
          const chunked = new ReadableStream<Uint8Array>({
            start(ctrl) {
              ctrl.enqueue(MINIMAL_PNG.subarray(0, 9));
              ctrl.enqueue(MINIMAL_PNG.subarray(9));
              ctrl.close();
            },
          });
          const u2 = yield* c.post("/api/media", chunked, {
            "Content-Type": "image/png",
          });
          expect([u1.status, u2.status]).toEqual([200, 200]);
          const b1 = (yield* Effect.promise(() => u1.json())) as { path: string };
          expect(yield* Effect.promise(() => u2.json())).toEqual(b1);
          expect(yield* c.bytes(b1.path)).toEqual(MINIMAL_PNG);

          // 3. Media door refusals (empty, video, audio, PNG-as-JPEG, exact 10 MiB + 1).
          const mediaBefore = (yield* fs.readDirectory(
            pathService.join(pageDir, "media"),
          )).sort();
          for (const [ct, body, sub] of [
            ["image/png", new Uint8Array(0), "image body is empty"],
            ["video/mp4", new TextEncoder().encode("v"), "image type must be one of:"],
            ["audio/mpeg", new TextEncoder().encode("a"), "image type must be one of:"],
            ["image/jpeg", MINIMAL_PNG, "the file isn’t a JPEG image"],
          ] as const) {
            const res = yield* c.post("/api/media", body, { "Content-Type": ct });
            expect(res.status, ct).toBe(400);
            expect(
              ((yield* Effect.promise(() => res.json())) as { error: string }).error,
            ).toContain(sub);
          }
          const oversized = yield* Effect.scoped(
            Effect.gen(function* () {
              const tcp = yield* openRawTcp("127.0.0.1", server.port);
              yield* tcp.writeAll(
                `POST ${server.pageRoot}/api/media?t=${server.token} HTTP/1.1\r\n` +
                  `Host: 127.0.0.1:${server.port}\r\nContent-Type: image/png\r\n` +
                  `Content-Length: ${MAX_POSTED_BYTES + 1}\r\nConnection: close\r\n\r\n`,
              );
              yield* tcp.writeAll(new Uint8Array(MAX_POSTED_BYTES + 1));
              return yield* tcp.readHttp();
            }),
          );
          expect(oversized.status).toBe(400);
          expect(JSON.parse(new TextDecoder().decode(oversized.body))).toEqual({
            error: "image exceeds the 10 MiB limit",
          });
          expect(
            (yield* fs.readDirectory(pathService.join(pageDir, "media"))).sort(),
          ).toEqual(mediaBefore);

          // 4. SVG opens sandboxed; WebM carries no CSP.
          expect(
            (yield* c.get(mediaSvg!.path)).headers.get("content-security-policy"),
          ).toBe("sandbox");
          expect(
            (yield* c.get(mediaWebm!.path)).headers.get("content-security-policy"),
          ).toBeNull();
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });
});

// ============================================================================
// 5. Event door, state schema, data patches, layers, source errors, and gates
// ============================================================================

describe("event door, state schema, data patches, layers, and source errors", () => {
  it("validates every state, event, view, and pages answer against state.schema.json, serves selective data tail patches, and isolates neighbor scans", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { tempRoot, pageDir } = yield* initPage({ activate: false });

          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASE_HTML.replace("</main>", "<lf-unknown-tag></lf-unknown-tag></main>"),
          );
          const server = yield* startPageServer({ mode: "live", pageDir });
          const c = makeClient(server);

          const [preSt, unrevised] = yield* c.getJson("/api/state");
          expect([preSt, unrevised["active"], unrevised["browser"]]).toEqual([
            200,
            null,
            null,
          ]);
          expect(unrevised["source_error"]).toBeTruthy();
          expect(validateState(unrevised)).toBeNull();

          yield* fs.writeFileString(pathService.join(pageDir, "index.html"), BASE_HTML);
          yield* declareDataOnPage(
            pageDir,
            "builds",
            { type: "object", additionalProperties: { type: "string" } },
            { contract: "build-map", activate: false },
          );
          yield* declareDataOnPage(
            pageDir,
            "notes",
            { type: "string" },
            { contract: "notes-text", activate: false },
          );
          yield* cmdStamp(pageDir, "v1");
          yield* cmdDataSet(pageDir, "builds", { main: "green" });
          yield* cmdDataSet(pageDir, "notes", "Unmoved.\n".repeat(200));
          yield* writeNeighborListing(
            pathService.join(tempRoot, "schema-neighbor"),
            "Neighbor",
          );
          const home = yield* StateHome;
          yield* PAGE_CLAIM.write(home.claimPath(pageDir), {
            page: pageDir,
            ts: yield* DateTime.now,
            id: "schema-session",
            generation: "g1",
            acquisition: "a1",
            harness: "claude-code",
            agent: "Claude",
            cwd: "/work/page",
          });

          const [evSt, evAns] = yield* c.postJson<{ state: Record<string, unknown> }>(
            "/api/event",
            { kind: "comment", revision: 1, text: "Is this right?" },
          );
          expect(evSt).toBe(200);
          expect(validateState(evAns.state)).toBeNull();

          const [stFull, served] = yield* c.getJson("/api/state");
          expect(stFull).toBe(200);
          expect(validateState(served)).toBeNull();
          expect(served["handover"]).toEqual({});

          const seq = (served["browser"] as { basis: { through_seq: number } }).basis
            .through_seq;
          const [vSt, viewed] = yield* c.getJson(
            `/api/view?revision=1&through_seq=${seq}`,
          );
          expect(vSt).toBe(200);
          expect(
            STATE_DEREF.validateSubschema(STATE_DEFS["ViewResponse"]!, viewed),
          ).toBeNull();

          const newsSnap = yield* readNewsSnapshot(`${c.base}/api/news?pages=1`, {
            Cookie: c.cookie,
          });
          expect(
            STATE_DEREF.validateSubschema(STATE_DEFS["NewsEvent"]!, newsSnap["news"]),
          ).toBeNull();
          expect(
            STATE_DEREF.validateSubschema(STATE_DEFS["PagesEvent"]!, newsSnap["pages"]),
          ).toBeNull();

          // Selective two-source data tail patch (only changed `builds`, not `notes`).
          const dataObj = served["data"] as {
            version: string;
            sources: { builds: { contract: string; value: unknown } };
          };
          expect(dataObj.sources.builds).toMatchObject({
            contract: "build-map",
            value: { main: "green" },
          });
          const [, elided] = yield* c.getJson("/api/state", {
            "Leaf-Data-Version": dataObj.version,
          });
          expect(elided["data"]).toEqual({ version: dataObj.version });
          const heldKey = (elided["browser"] as { basis: { key: string } }).basis.key;

          yield* cmdDataSet(pageDir, "builds", { main: "red" });
          const [, tail] = yield* c.getJson("/api/state", {
            "Leaf-Data-Version": dataObj.version,
            "Leaf-Held-Basis": heldKey,
          });
          expect(tail["since"]).toEqual({ key: heldKey });
          expect("data" in tail).toBe(false);
          const patches = tail["patch"] as ReadonlyArray<{
            at: ReadonlyArray<string>;
            value?: unknown;
          }>;
          expect(
            new Set(
              patches
                .filter((p) => p.at[0] === "data")
                .map((p) => p.at.slice(0, 3).join(".")),
            ),
          ).toEqual(new Set(["data.version", "data.sources.builds"]));
          expect(
            patches.find((p) => p.at.join(".") === "data.sources.builds.value")?.value,
          ).toEqual({ main: "red" });

          // Neither GET /api/state nor POST /api/event scans neighbor pages.
          const realPresence = yield* Presence;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const iso = makeClient(yield* startPageServer({ mode: "live", pageDir }));
              const ev = {
                kind: "comment",
                revision: 1,
                text: "No neighbor scan",
                attempt: "attempt_no_neighbor_1",
              };
              expect((yield* iso.postJson("/api/event", ev))[0]).toBe(200);
              expect((yield* iso.postJson("/api/event", ev))[0]).toBe(200);
              expect((yield* iso.get("/api/state")).status).toBe(200);
            }),
          ).pipe(
            Effect.provideService(Presence, {
              ...realPresence,
              otherPages: () =>
                Effect.die("state/event must never scan neighbor pages"),
            }),
          );
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });

  it("handles multi-layer re-vendoring, verb renames, deleted packages, historical layer reads, and /api/news layer headers", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const isoRoot = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-layer-" });
          const env = {
            XDG_STATE_HOME: pathService.join(isoRoot, "state"),
            XDG_CONFIG_HOME: pathService.join(isoRoot, "config"),
          };

          yield* Effect.gen(function* () {
            const pkgDir = pathService.join(isoRoot, "ui-signal");
            yield* cmdPackageInit(pkgDir, ["lf-signal"]);
            const rawRel = pathService.relative(process.cwd(), pkgDir);
            const sel = rawRel.startsWith(".") ? rawRel : `./${rawRel}`;

            const pageDir = pathService.join(isoRoot, "page");
            yield* cmdInit(pageDir, { selected: ["default", "diff", sel] });
            const canonDir = yield* canonicalPath(pageDir);
            const htmlWithSignal = BASE_HTML.replace(
              "</section>",
              '<lf-diff id="patch" source="review-patch" collapsed></lf-diff>' +
                '<lf-signal id="signal"></lf-signal></section>',
            );
            yield* fs.writeFileString(
              pathService.join(canonDir, "index.html"),
              htmlWithSignal,
            );
            yield* cmdStamp(canonDir, "v1");
            yield* cmdDataSet(canonDir, "review-patch", "first patch");

            const runtime = yield* ServingRuntime;
            const server = yield* startPageServer({ mode: "live", pageDir: canonDir });
            const c = makeClient(server);
            const r1Layer = (yield* c.json<{ layer: { identity: string } }>(
              "/api/state",
            )).layer.identity;

            // Rename verb "choose" -> "pick" and re-vendor under running server.
            const regPath = pathService.join(pkgDir, "registry.json");
            yield* fs.writeFileString(
              regPath,
              (yield* fs.readFileString(regPath)).replace('"choose"', '"pick"'),
            );
            yield* cmdInit(canonDir, { selected: ["default", "diff", sel] });
            const renamedLayer = (yield* c.json<{ layer: { identity: string } }>(
              "/api/state",
            )).layer.identity;
            expect(renamedLayer).not.toBe(r1Layer);

            const sendOld = (ev: Record<string, unknown>) =>
              c
                .post("/api/event", JSON.stringify({ revision: 1, ...ev }), {
                  "Leaf-View-Revision": "1",
                })
                .pipe(
                  Effect.flatMap((res) => {
                    expect(res.headers.get("leaf-layer")).toBe(renamedLayer);
                    expect(res.headers.get("leaf-runtime")).toBe(runtime.identity);
                    return Effect.promise(
                      () => res.json() as Promise<Record<string, unknown>>,
                    ).pipe(Effect.map((b) => [res.status, b] as const));
                  }),
                );
            const comment = {
              kind: "comment",
              text: "Hi",
              attempt: "older_tab_comment_1",
            };
            const [s1, a1] = yield* sendOld(comment);
            const [s2, a2] = yield* sendOld(comment);
            expect([s1, s2, (a1["event"] as { id: string }).id]).toEqual([
              200,
              200,
              (a2["event"] as { id: string }).id,
            ]);
            const [ovSt, ovAns] = yield* sendOld({
              kind: "action",
              widget: "signal",
              verb: "choose",
              detail: { value: "yes" },
              attempt: "older_tab_press_001",
            });
            expect([ovSt, ovAns["final"], findingCode(ovAns)]).toEqual([
              400,
              true,
              "undeclared-verb",
            ]);

            // Broken save + re-vendor + repair activates r2; ?revision=1 keeps r1 layer + current data;
            // /api/news speaks r1 layer with Leaf-View-Revision: 1 and r2 without.
            const extraDir = pathService.join(isoRoot, "extra-look");
            yield* fs.makeDirectory(extraDir, { recursive: true });
            yield* fs.writeFileString(
              pathService.join(extraDir, "overrides.css"),
              "/* extra */\n",
            );
            const extraRel = pathService.relative(process.cwd(), extraDir);
            const extraSel = extraRel.startsWith(".") ? extraRel : `./${extraRel}`;
            yield* fs.writeFileString(
              pathService.join(canonDir, "index.html"),
              htmlWithSignal.replace("</section>", ""),
            );
            yield* cmdInit(canonDir, {
              selected: ["default", "diff", sel, extraSel],
            });
            yield* fs.writeFileString(
              pathService.join(canonDir, "index.html"),
              htmlWithSignal.replace("<h2>Plan</h2>", "<h2>Revised plan</h2>"),
            );
            const r2Res = yield* c.get("/api/state");
            const r2State = (yield* Effect.promise(() => r2Res.json())) as {
              active: { revision: number };
              layer: { identity: string };
            };
            expect(r2State.active.revision).toBe(2);
            expect(r2Res.headers.get("leaf-layer")).toBe(r2State.layer.identity);
            expect(r2State.layer.identity).not.toBe(renamedLayer);

            const histState = yield* c.json<{
              layer: { identity: string };
              data: { sources: { "review-patch": { value: string } } };
            }>("/api/state?revision=1", { "Leaf-View-Revision": "1" });
            expect(histState.layer.identity).toBe(renamedLayer);
            expect(histState.data.sources["review-patch"].value).toBe("first patch");

            const staleNews = yield* openSse(`${c.base}/api/news`, {
              Cookie: c.cookie,
              "Leaf-View-Revision": "1",
            });
            const freshNews = yield* openSse(`${c.base}/api/news`, {
              Cookie: c.cookie,
            });
            expect(staleNews.headers.get("leaf-layer")).toBe(renamedLayer);
            expect(freshNews.headers.get("leaf-layer")).toBe(r2State.layer.identity);

            // Deleting copied or installed package under live server still accepts comments & state reads.
            for (const installed of [false, true]) {
              const delDir = pathService.join(
                isoRoot,
                installed ? "del-inst" : "del-copy",
              );
              const expPkg = pathService.join(
                isoRoot,
                installed ? "exp-inst" : "exp-copy",
              );
              yield* fs.makeDirectory(expPkg, { recursive: true });
              yield* fs.writeFileString(
                pathService.join(expPkg, "overrides.css"),
                "/* gone */\n",
              );
              let pkgToRemove: string;
              if (installed) {
                yield* cmdPackageInstall(expPkg);
                yield* cmdInit(delDir, { selected: ["default", "exp-inst"] });
                pkgToRemove = pathService.join(
                  env.XDG_STATE_HOME,
                  "leaf",
                  "packages",
                  "names",
                  "exp-inst",
                );
              } else {
                const rel = pathService.relative(process.cwd(), expPkg);
                yield* cmdInit(delDir, {
                  selected: ["default", rel.startsWith(".") ? rel : `./${rel}`],
                });
                pkgToRemove = pathService.join(delDir, PACKAGES_DIR, "exp-copy");
              }
              yield* fs.writeFileString(
                pathService.join(delDir, "index.html"),
                BASE_HTML,
              );
              yield* activateSource(delDir);
              const dc = makeClient(
                yield* startPageServer({ mode: "live", pageDir: delDir }),
              );
              expect((yield* dc.get("/api/state")).status).toBe(200);
              yield* fs.remove(yield* canonicalPath(pkgToRemove), {
                recursive: true,
                force: true,
              });
              if (installed) {
                yield* fs.remove(pkgToRemove, { force: true }).pipe(Effect.ignore);
              }
              expect(
                (yield* dc.postJson("/api/event", {
                  kind: "comment",
                  revision: 1,
                  text: "Still here",
                  attempt: `still_here_${installed ? "inst" : "copy"}_001`,
                }))[0],
              ).toBe(200);
              expect((yield* dc.get("/api/state")).status).toBe(200);
              expect((yield* readEvents(delDir)).at(-1)?.text).toBe("Still here");
            }
          }).pipe(Effect.provide(makeLayer(env)));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("handles bad source saves, mid-turn source_error suppression, handover surfacing, CSS edit recovery, stamped restatement, and broken candidate registry preservation", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { tempRoot, pageDir } = yield* initPage();
          const server = yield* startPageServer({ mode: "live", pageDir });
          const c = makeClient(server);

          // 1. Bad source save keeps r1 live, refuses stamp, reports source_error, recovers to r2.
          const loggedBefore = yield* readEvents(pageDir);
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASE_HTML.replace("</section>", ""),
          );
          const rejected = yield* c.json("/api/state");
          expect((rejected["active"] as { revision: number }).revision).toBe(1);
          expect(rejected["source_error"]).toBeTruthy();
          expect(yield* c.text("/")).toContain("<title>t</title>");
          expect(
            (yield* cmdStamp(pageDir, "no fallback").pipe(Effect.flip)).message,
          ).toContain("refusing to stamp");
          expect(yield* readEvents(pageDir)).toEqual(loggedBefore);

          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASE_HTML.replace("<title>t</title>", "<title>Recovered</title>"),
          );
          const recovered = yield* c.json("/api/state");
          expect([
            (recovered["active"] as { revision: number }).revision,
            recovered["source_error"],
          ]).toEqual([2, null]);

          // 2. Live claimant mid-turn error is suppressed on /api/state (visible on cmdPageState),
          //    and surfaced on closeTurn (tail + full + news) AND mid-turn handover (clearing running).
          const home = yield* StateHome;
          const sessions = yield* Sessions;
          const sid = `midturn-${server.serverId}`;
          const session = yield* sessions.ensure(sid, {
            kind: "pid",
            pid: process.pid,
          });
          yield* PAGE_CLAIM.write(home.claimPath(pageDir), {
            page: pageDir,
            ts: yield* DateTime.now,
            id: sid,
            generation: session.generation,
            acquisition: "a1",
            harness: "claude-code",
            agent: "Claude",
            cwd: tempRoot,
          });
          yield* sessions.promptTurn(sid, "turn-1");
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            BASE_HTML.replace("</section>", ""),
          );
          const suppressed = yield* c.json("/api/state");
          expect(suppressed["source_error"]).toBeNull();
          const agentView = yield* cmdPageState(pageDir);
          expect(
            "source" in agentView
              ? [agentView.source?.live, Boolean(agentView.source?.error)]
              : null,
          ).toEqual([false, true]);

          const newsReading = () =>
            readNewsSnapshot(`${c.base}/api/news`, { Cookie: c.cookie }).pipe(
              Effect.map((s) => (s["news"] as { reading: string }).reading),
            );
          const beforeNews = yield* newsReading();
          const basisKey = (suppressed["browser"] as { basis: { key: string } }).basis
            .key;
          yield* sessions.closeTurn(sid, { turnId: "turn-1" });
          expect(yield* newsReading()).not.toBe(beforeNews);
          const tail = yield* c.json("/api/state", { "Leaf-Held-Basis": basisKey });
          const errPatch = (
            tail["patch"] as Array<{ at: string[]; value?: unknown }>
          ).filter((p) => p.at.join(".") === "source_error");
          expect(errPatch.length).toBe(1);
          expect((yield* c.json("/api/state"))["source_error"]).toBe(
            errPatch[0]!.value,
          );

          yield* sessions.promptTurn(sid, "turn-2");
          yield* withPageTransaction(pageDir, {}, (tx) =>
            Effect.gen(function* () {
              const opened = yield* tx.appendAdmitted({
                kind: "task",
                author: "agent",
                agent: "Claude",
                session: sid,
                title: "editing draft",
                subject: { kind: "page" },
              });
              yield* tx.appendAdmitted({
                kind: "start",
                author: "agent",
                agent: "Claude",
                session: sid,
                item: opened.record.id,
                text: "editing draft",
              });
            }),
          );
          const runningSuppressed = yield* c.json("/api/state");
          expect([
            runningSuppressed["source_error"],
            (runningSuppressed["activity"] as { state: string }).state,
          ]).toEqual([null, "running"]);
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "handover",
              author: "agent",
              agent: "Claude",
              session: sid,
            }),
          );
          const afterHandover = yield* c.json("/api/state");
          expect(afterHandover["source_error"]).toBeTruthy();
          expect((afterHandover["activity"] as { state: string }).state).not.toBe(
            "running",
          );
          yield* sessions.endSession(sid);
          yield* fs
            .remove(home.claimPath(pageDir), { force: true })
            .pipe(Effect.ignore);

          // 3. CSS edit error & recovery, stamped restatement, and broken candidate registry preservation.
          const cssHtml = BASE_HTML.replace(
            "</head>",
            "<style>:root { --probe-width: 700px } .probe { width: var(--probe-width) }</style></head>",
          ).replace(
            "<h2>Plan</h2>",
            '<h2>Plan</h2><lf-draft id="decision"><pre>Ship dark.</pre></lf-draft>',
          );
          yield* fs.writeFileString(pathService.join(pageDir, "index.html"), cssHtml);
          expect((yield* c.json("/api/state"))["source_error"]).toBeNull();
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            cssHtml.replace("var(--probe-width)", "url(/private.svg)"),
          );
          expect(String((yield* c.json("/api/state"))["source_error"])).toContain(
            '"/private.svg"',
          );
          yield* fs.writeFileString(pathService.join(pageDir, "index.html"), cssHtml);
          expect((yield* c.json("/api/state"))["source_error"]).toBeNull();

          const v1 = yield* cmdStamp(pageDir, "baseline");
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "action",
              author: "user",
              revision: v1.revision!,
              widget: "decision",
              verb: "edit",
              detail: { value: "Backfill first." },
              answered: true,
            }),
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            cssHtml
              .replace('<lf-draft id="decision">', '<lf-draft id="decision" restated>')
              .replace("Ship dark.", "Ship dark, with rollback."),
          );
          const v2 = yield* cmdStamp(pageDir, "corrected");
          const afterRestate = yield* c.json("/api/state");
          expect(afterRestate["active"]).toMatchObject({
            revision: v2.revision,
            version: v2.version,
          });
          expect(afterRestate["source_error"]).toBeNull();

          yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
            recursive: true,
          });
          for (const [badReg, msg] of [
            ["{broken", "JSON"],
            [JSON.stringify({ "lf-board": { attributes: {} } }), "description"],
          ] as const) {
            yield* fs.writeFileString(
              pathService.join(pageDir, "page", "registry.json"),
              badReg,
            );
            const [st, body] = yield* c.postJson("/api/event", {
              kind: "action",
              revision: 1,
              widget: "feeder-board",
              verb: "move",
              detail: { unit: "card-baffle", value: "col-doing", rank: "0i" },
            });
            expect([st, findingCode(body)]).toEqual([400, "unknown-sender"]);
            expect(String((yield* c.json("/api/state"))["source_error"])).toContain(
              msg,
            );
          }
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });

  it("enforces HTTP attempt atomicity, retries, undo head, state faults after append, anchors/holds, thread widgets, page errors, line separators, and final door/Content-Type refusals", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const workRel = pathService.relative(
            process.cwd(),
            pathService.join(
              yield* pluginRoot(),
              "tests",
              "fixtures",
              "packages",
              "work",
            ),
          );
          const { pageDir } = yield* initPage({
            packages: [
              "default",
              "diagram",
              "diff",
              workRel.startsWith(".") ? workRel : `./${workRel}`,
            ],
            html: FLOW_HTML.replace(
              "</section>",
              '<lf-group id="delivery-decision" label="When?"><h3 id="delivery-h">When?</h3>' +
                '<lf-options id="delivery"><lf-option id="delivery-now">Now</lf-option>' +
                '<lf-option id="delivery-later">Later</lf-option></lf-options></lf-group>' +
                '<lf-diff id="patch" source="review-patch"></lf-diff>' +
                '<lf-diff id="other" source="other-patch"></lf-diff>' +
                '<lf-test-tasks id="work"><lf-test-task id="goal" status="active" talk><strong>Goal</strong></lf-test-task>' +
                '<lf-test-task id="plain-goal" status="active"><strong>Plain</strong></lf-test-task></lf-test-tasks></section>',
            ),
          });
          yield* cmdStamp(pageDir, "v1");

          const server = yield* startPageServer({ mode: "live", pageDir });
          const c = makeClient(server);
          const postEv = (
            body: Record<string, unknown>,
            headers?: Record<string, string>,
          ) => c.postJson("/api/event", body, headers);

          // 1. Leaf-Page mismatch returns 409 across all routes; own scope passes.
          for (const [path, method, body] of [
            [
              "/api/event",
              "POST",
              JSON.stringify({ kind: "comment", revision: 1, text: "Hi" }),
            ],
            ["/api/draft", "POST", "{}"],
            ["/api/state", "GET", undefined],
            ["/api/news", "GET", undefined],
          ] as const) {
            const res = yield* c.req(path, {
              method,
              headers: {
                "Leaf-Page": "another-page",
                ...(body ? { "Content-Type": "application/json" } : {}),
              },
              body,
            });
            expect(res.status, path).toBe(409);
            expect(yield* Effect.promise(() => res.json())).toEqual({
              error: ANOTHER_PAGE_MESSAGE,
            });
          }
          expect(
            (yield* c.get("/api/state", { "Leaf-Page": server.pageScope })).status,
          ).toBe(200);

          // 2. 8 concurrent identical attempts land once (8-hex id); conflict 409; 2nd attempt lands separately.
          const concurrentEv = {
            kind: "comment",
            revision: 1,
            text: "Same words later.",
            attempt: "attempt_concurrent_1",
          };
          const batch = yield* Effect.all(
            Array.from({ length: 8 }, () => postEv(concurrentEv)),
            { concurrency: "unbounded" },
          );
          expect(batch.every(([st]) => st === 200)).toBe(true);
          const ids = new Set(batch.map(([, b]) => (b["event"] as { id: string }).id));
          expect(ids.size).toBe(1);
          expect([...ids][0]).toMatch(/^[0-9a-f]{8}$/);
          expect((yield* postEv({ ...concurrentEv, text: "Changed" }))[0]).toBe(409);
          expect(
            (yield* postEv({ ...concurrentEv, attempt: "attempt_concurrent_2" }))[0],
          ).toBe(200);

          // 3. Refused attempt retries cleanly once target exists.
          const draftEdit = {
            kind: "edit",
            message: "note0001",
            text: "Updated words",
            base: "note0001",
            attempt: "attempt_refused_retry",
          };
          expect(findingCode((yield* postEv(draftEdit))[1])).toBe("unknown-message");
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              id: "note0001",
              author: "user",
              revision: 1,
              text: "Original",
            }),
          );
          expect((yield* postEv(draftEdit))[0]).toBe(200);

          // 4. Visual part prefixes, datum source_revision, verbatim quotes, and holds validation over HTTP.
          expect(
            (yield* postEv({
              kind: "comment",
              revision: 1,
              text: "where retry?",
              anchor: { element: "flow", part: "node:A" },
            }))[0],
          ).toBe(200);
          const [bpSt, bpBody] = yield* postEv({
            kind: "comment",
            revision: 1,
            text: "bad part",
            anchor: { element: "flow", part: "edge:A" },
          });
          expect([
            bpSt,
            findingCode(bpBody),
            (bpBody["findings"] as Array<{ values: { prefixes: string[] } }>)[0]!.values
              .prefixes,
          ]).toEqual([400, "undeclared-part", ["node:"]]);
          expect(
            findingCode(
              (yield* postEv({
                kind: "comment",
                revision: 1,
                text: "conflict",
                anchor: { element: "flow", part: "node:A", quote: "A" },
              }))[1],
            ),
          ).toBe("part-with-passage");

          const p1 = yield* cmdDataSet(pageDir, "review-patch", "first");
          expect(
            (yield* postEv({
              kind: "comment",
              revision: 1,
              text: "exact rev",
              anchor: {
                element: "patch",
                datum: '["a","new",1]',
                source: "review-patch",
                source_revision: p1.revision,
              },
            }))[0],
          ).toBe(200);
          yield* cmdDataSet(pageDir, "review-patch", "second");
          expect(
            (yield* postEv({
              kind: "comment",
              revision: 1,
              text: "stale rev ok",
              anchor: {
                element: "patch",
                datum: '["a","new",1]',
                source: "review-patch",
                source_revision: p1.revision,
              },
            }))[0],
          ).toBe(200);
          expect(
            (yield* postEv({
              kind: "comment",
              revision: 1,
              text: "int rev",
              anchor: {
                element: "patch",
                datum: '["a","new",1]',
                source: "review-patch",
                source_revision: 1,
              },
            }))[0],
          ).toBe(400);
          expect(
            findingCode(
              (yield* postEv({
                kind: "comment",
                revision: 1,
                text: "unsupplied",
                anchor: {
                  element: "other",
                  datum: "1",
                  source: "other-patch",
                  source_revision: p1.revision,
                },
              }))[1],
            ),
          ).toBe("datum-unsupplied-source");
          yield* cmdDataSet(pageDir, "other-patch", "other");
          expect(
            findingCode(
              (yield* postEv({
                kind: "comment",
                revision: 1,
                text: "unbound",
                anchor: {
                  element: "patch",
                  datum: "1",
                  source: "other-patch",
                  source_revision: p1.revision,
                },
              }))[1],
            ),
          ).toBe("datum-unbound-source");

          for (const quote of [
            "The cutoff\nlives in",
            "The   cutoff   lives   in",
            "graph LR A --> B",
          ]) {
            const [qSt, qBody] = yield* postEv({
              kind: "comment",
              revision: 1,
              text: "quote check",
              anchor: { element: quote.startsWith("graph") ? "flow" : "plan", quote },
            });
            expect([
              qSt,
              (qBody["event"] as { anchor: { quote: string } }).anchor.quote,
            ]).toEqual([200, quote]);
          }

          for (const target of ["goal", "work"]) {
            expect(
              (yield* postEv({
                kind: "comment",
                revision: 1,
                text: "pause",
                anchor: { element: target },
                holds: target,
              }))[0],
            ).toBe(200);
          }
          for (const [anchor, holds] of [
            [{ element: "goal", quote: "Goal" }, "goal"],
            [{ element: "goal" }, "plain-goal"],
            [{ element: "goal" }, "plan"],
            [{ element: "plan" }, "plan"],
          ] as const) {
            expect(
              findingCode(
                (yield* postEv({
                  kind: "comment",
                  revision: 1,
                  text: "bad hold",
                  anchor,
                  holds,
                }))[1],
              ),
            ).toBe("hold-target");
          }

          // 5. Own words action + retry + forged meaning; Leaf-Held-Basis tail on POST /api/event;
          //    undo head action summary vs prior winner omitting action; comparison view at pick1.seq.
          const ownWordsCmd = {
            kind: "action",
            revision: 1,
            widget: "delivery",
            verb: "choose",
            detail: { value: [], words: ["After health check"] },
            answered: true,
            attempt: "attempt_in_own_words",
          };
          const [owSt, owBody] = yield* postEv(ownWordsCmd);
          const owEv = owBody["event"] as {
            id: string;
            meaning: { depends: string[] };
          };
          expect([owSt, owEv.meaning.depends]).toEqual([200, ["delivery"]]);
          expect(owEv.id).toMatch(/^[0-9a-f]{8}$/);
          expect(((yield* postEv(ownWordsCmd))[1]["event"] as { id: string }).id).toBe(
            owEv.id,
          );
          expect(
            findingCode(
              (yield* postEv({
                ...ownWordsCmd,
                meaning: owEv.meaning,
                attempt: "attempt_forged_meaning",
              }))[1],
            ),
          ).toBe("invalid-event");

          const heldBasis = (yield* c.json<{ browser: { basis: { key: string } } }>(
            "/api/state",
          )).browser.basis.key;
          const [p1St, p1Body] = yield* postEv(
            {
              kind: "action",
              revision: 1,
              widget: "delivery",
              verb: "choose",
              detail: { value: ["delivery-now"] },
              answered: true,
              attempt: "attempt_pick_winner_1",
            },
            { "Leaf-Held-Basis": heldBasis },
          );
          expect(p1St).toBe(200);
          const p1State = p1Body["state"] as {
            since: { key: string };
            events: Array<{ id: string; seq: number }>;
            patch: Array<{ at: string[] }>;
          };
          expect([p1State.since.key, p1State.events.length]).toEqual([heldBasis, 1]);
          expect(
            p1State.patch.some((p) => p.at.join(".") === "browser.views.1.undo"),
          ).toBe(true);
          const pick1 = p1State.events[0]!;

          const [, p2Body] = yield* postEv({
            kind: "action",
            revision: 1,
            widget: "delivery",
            verb: "choose",
            detail: { value: ["delivery-later"] },
            answered: true,
            attempt: "attempt_pick_winner_2",
          });
          const [latestUndo, priorUndo] = (
            p2Body["state"] as {
              browser: { views: { "1": { undo: Array<Record<string, unknown>> } } };
            }
          ).browser.views["1"].undo.slice(0, 2);
          expect(latestUndo!["action"]).toEqual({ form: "choice", chosen: ["Later"] });
          expect("action" in priorUndo!).toBe(false);
          expect((priorUndo!["event"] as { detail: unknown }).detail).toEqual({
            value: ["delivery-now"],
          });

          const compView = yield* c.json<{
            document: { projection: { desired: string[] } };
          }>(`/api/view?revision=1&through_seq=${pick1.seq}`);
          expect(compView.document.projection.desired).toContain(pick1.id);
          expect(compView.document.projection.desired).not.toContain(
            (p2Body["event"] as { id: string }).id,
          );

          // 6. Line separators stay on one JSONL line; kind:"error" stamps author:"page" with user_unacknowledged=0.
          const sepText = "one\u2028two\u2029three\u0085four";
          expect(
            (yield* postEv({ kind: "comment", revision: 1, text: sepText }))[0],
          ).toBe(200);
          const rawLog = yield* fs.readFileString(
            pathService.join(pageDir, EVENTS_FILE),
          );
          expect(rawLog.split(/\r\n|\r|\n|\u2028|\u2029|\u0085/).length).toBe(
            rawLog.split("\n").length,
          );
          expect((yield* readEvents(pageDir)).at(-1)?.text).toBe(sepText);

          const allSoFar = yield* readEvents(pageDir);
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "ack",
              author: "page",
              through: allSoFar.at(-1)!.seq,
            }),
          );
          const [errSt, errBody] = yield* postEv({
            kind: "error",
            revision: 1,
            text: "widget lf-x failed to load",
          });
          const errEv = errBody["event"] as { id: string; author: string };
          expect([errSt, errEv.author]).toEqual([200, "page"]);
          const afterErr = yield* readEvents(pageDir);
          expect(
            unacknowledged(afterErr, acknowledged(afterErr)).map((e) => e.id),
          ).toContain(errEv.id);
          expect(
            (yield* (yield* Presence).presence(pageDir, afterErr)).user_unacknowledged,
          ).toBe(0);

          // 7. Agent thread widgets over HTTP: thread-pick 200, exhibited-pick quoted-widget, user text-pick unknown-sender.
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAllAdmitted([
              {
                kind: "reply",
                author: "agent",
                parent: "note0001",
                revision: 1,
                text:
                  'Pick one:\n\n<lf-group id="t-dec" label="Which?"><h3 id="t-h">Which?</h3>' +
                  '<lf-options id="thread-pick"><lf-option id="thread-a" label="A"><strong>A</strong></lf-option></lf-options></lf-group>' +
                  '<lf-sample id="samp"><lf-options id="exhibited-pick"><lf-option id="exhibited-a" label="A"><strong>A</strong></lf-option></lf-options></lf-sample>',
              },
              {
                kind: "reply",
                author: "user",
                parent: "note0001",
                revision: 1,
                text: '<lf-options id="text-pick"></lf-options>',
              },
            ]),
          );
          expect(
            (yield* postEv({
              kind: "action",
              revision: 1,
              widget: "thread-pick",
              verb: "choose",
              detail: { value: ["thread-a"] },
              answered: true,
            }))[0],
          ).toBe(200);
          expect(
            findingCode(
              (yield* postEv({
                kind: "action",
                revision: 1,
                widget: "exhibited-pick",
                verb: "choose",
                detail: { value: ["exhibited-a"] },
                answered: true,
              }))[1],
            ),
          ).toBe("quoted-widget");
          expect(
            findingCode(
              (yield* postEv({
                kind: "action",
                revision: 1,
                widget: "text-pick",
                verb: "choose",
                detail: { value: ["thread-a"] },
                answered: true,
              }))[1],
            ),
          ).toBe("unknown-sender");

          // 8. State fault AFTER append returns non-final 500 with attempt and retries cleanly.
          const origStateFor = server.source.stateFor;
          let failOnce = true;
          Object.assign(server.source, {
            stateFor: (rev: number | undefined) =>
              failOnce
                ? Effect.sync(() => void (failOnce = false)).pipe(
                    Effect.andThen(Effect.die("state response failed")),
                  )
                : origStateFor(rev),
          });
          const faultEv = {
            kind: "comment",
            revision: 1,
            text: "Landed before fault",
            attempt: "attempt_state_fault_1",
          };
          const [fSt, fBody] = yield* postEv(faultEv);
          expect([fSt, fBody["ok"], fBody["attempt"], "final" in fBody]).toEqual([
            500,
            false,
            faultEv.attempt,
            false,
          ]);
          const [rSt, rBody] = yield* postEv(faultEv);
          expect([rSt, (rBody["event"] as { attempt: string }).attempt]).toEqual([
            200,
            faultEv.attempt,
          ]);
          expect(
            (yield* readEvents(pageDir)).filter((e) => e.attempt === faultEv.attempt),
          ).toHaveLength(1);

          // 9. Cross-revision attempt retry, multi-revision action validation, view projection, stale revision, unpublished view.
          const cR1 = {
            kind: "comment",
            revision: 1,
            text: "Draft words",
            attempt: "attempt_cross_rev_c1",
          };
          const cR1Id = ((yield* postEv(cR1))[1]["event"] as { id: string }).id;
          const rR1 = {
            kind: "reply",
            revision: 1,
            parent: cR1Id,
            text: "Draft reply",
            attempt: "attempt_cross_rev_r1",
          };
          const rR1Id = ((yield* postEv(rR1))[1]["event"] as { id: string }).id;
          const sR1 = { kind: "seen", revision: 1, attempt: "attempt_cross_rev_s1" };
          expect((yield* postEv(sR1))[0]).toBe(200);

          const boardHtml = (yield* fs.readFileString(
            pathService.join(pageDir, "index.html"),
          )).replace(
            "</section>",
            '<lf-board id="feeder-board"><lf-column id="col-todo" label="Todo">' +
              '<lf-card id="card-baffle" label="Baffle">Baffle</lf-card></lf-column>' +
              '<lf-column id="col-doing" label="Doing"></lf-column></lf-board></section>',
          );
          yield* fs.writeFileString(pathService.join(pageDir, "index.html"), boardHtml);
          yield* cmdStamp(pageDir, "v2");

          expect(
            (
              (yield* postEv({ ...cR1, revision: 2, viewing: ["plan"] }))[1][
                "event"
              ] as {
                id: string;
              }
            ).id,
          ).toBe(cR1Id);
          expect(
            ((yield* postEv({ ...rR1, revision: 2 }))[1]["event"] as { id: string }).id,
          ).toBe(rR1Id);
          expect((yield* postEv({ ...ownWordsCmd, revision: 2 }))[0]).toBe(409);
          expect((yield* postEv({ ...sR1, revision: 2 }))[0]).toBe(409);

          for (const [ev, code, field] of [
            [
              {
                kind: "action",
                revision: 1,
                widget: "feeder-board",
                verb: "move",
                detail: { unit: "card-baffle", value: "col-doing", rank: "0i" },
              },
              "unknown-sender",
              undefined,
            ],
            [
              {
                kind: "action",
                revision: 2,
                widget: "flow",
                verb: "move",
                detail: { unit: "card-baffle", value: "col-doing", rank: "0i" },
              },
              "undeclared-verb",
              undefined,
            ],
            [
              {
                kind: "action",
                revision: 2,
                widget: "feeder-board",
                verb: "move",
                detail: { unit: "card-baffle", value: "col-doing", rank: 0 },
              },
              "invalid-detail",
              "/rank",
            ],
            [
              {
                kind: "action",
                revision: 2,
                widget: "feeder-board",
                verb: "move",
                detail: { unit: "card-baffle", value: "col-doing", rank: "10" },
              },
              "invalid-detail",
              "/rank",
            ],
          ] as const) {
            const [st, body] = yield* postEv(ev);
            const f = (
              body["findings"] as Array<{ code: string; values: { field?: string } }>
            )[0]!;
            expect([st, f.code, f.values.field]).toEqual([400, code, field]);
          }
          expect(
            (yield* postEv({
              kind: "action",
              revision: 2,
              widget: "feeder-board",
              verb: "move",
              detail: { unit: "card-baffle", value: "col-doing", rank: "0i" },
            }))[0],
          ).toBe(200);

          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            boardHtml.replace("<title>t</title>", "<title>v3</title>"),
          );
          yield* cmdStamp(pageDir, "v3");
          const sRev1 = yield* c.json<{
            active: { revision: number };
            browser: { views: Record<string, unknown> };
          }>("/api/state?revision=1");
          expect([
            sRev1.active.revision,
            Object.keys(sRev1.browser.views).sort(),
          ]).toEqual([3, ["1", "3"]]);
          expect(
            Object.keys(
              (yield* c.json<{ browser: { views: Record<string, unknown> } }>(
                "/api/state?revision=999",
              )).browser.views,
            ),
          ).toEqual(["3"]);

          const staleReply = {
            kind: "reply",
            revision: 7,
            parent: "0a1b2c3d",
            text: "Reply from before",
            attempt: "reply_from_before_001",
          };
          expect(
            (yield* postEv(
              {
                kind: "comment",
                revision: 7,
                anchor: { element: "before", quote: "Old words" },
                text: "From before",
                attempt: "comment_from_before_1",
              },
              { "Leaf-View-Revision": "7" },
            ))[0],
          ).toBe(200);
          const [sr1, sb1] = yield* postEv(staleReply, { "Leaf-View-Revision": "7" });
          const [sr2, sb2] = yield* postEv(staleReply, { "Leaf-View-Revision": "7" });
          expect([sr1, sr2, (sb1["event"] as { id: string }).id]).toEqual([
            200,
            200,
            (sb2["event"] as { id: string }).id,
          ]);
          expect(sb1["event"]).toMatchObject({ kind: "comment", revision: 3 });
          const [saSt, saBody] = yield* postEv(
            {
              kind: "action",
              revision: 7,
              widget: "delivery",
              verb: "choose",
              detail: { value: ["delivery-now"] },
              answered: true,
              attempt: "pick_from_before_0001",
            },
            { "Leaf-View-Revision": "7" },
          );
          expect([saSt, saBody["final"], findingCode(saBody)]).toEqual([
            400,
            true,
            "unknown-revision",
          ]);

          const { pageDir: emptyDir } = yield* initPage({ activate: false });
          yield* fs.remove(pathService.join(emptyDir, "index.html"));
          const ec = makeClient(
            yield* startPageServer({ mode: "live", pageDir: emptyDir }),
          );
          const [unpubSt, unpubBody] = yield* ec.getJson(
            "/api/view?revision=1&through_seq=0",
          );
          expect([
            unpubSt,
            String(unpubBody["error"]).includes("no active revision"),
          ]).toEqual([400, true]);
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });

  it("returns final refusals across all event-door shape/depth/size gates (Content-Length + chunked) and enforces application/json Content-Type on every JSON POST route", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir } = yield* initPage();
          const server = yield* startPageServer({ mode: "live", pageDir });
          const c = makeClient(server);
          const comment = {
            kind: "comment",
            revision: 1,
            text: "hello",
            attempt: "attempt_for_the_door_x",
          };
          const nested = (levels: number): unknown => {
            let val: unknown = [];
            for (let i = 1; i < levels; i++) val = [val];
            return val;
          };

          for (const [label, payload] of [
            ["unknown kind", { ...comment, kind: "nope" }],
            ["unexpected field", { ...comment, widget: "x" }],
            ["wrong field type", { ...comment, text: 7 }],
            ["bad anchor", { ...comment, anchor: { nothing: "here" } }],
            ["short attempt", { ...comment, attempt: "too-short" }],
            ["depth MAX-1", { ...comment, text: nested(MAX_POSTED_DEPTH - 1) }],
            [
              "missing thread",
              { kind: "resolve", thread: "gone", attempt: "resolve_gone_0001" },
            ],
          ] as ReadonlyArray<readonly [string, Record<string, unknown>]>) {
            const [st, ans] = yield* c.postJson("/api/event", payload);
            expect([st, ans["ok"], ans["final"], ans["attempt"]], label).toEqual([
              400,
              false,
              true,
              payload["attempt"],
            ]);
            expect(ans["error"], label).toBeTruthy();
          }

          const deep1M = new Uint8Array(2_000_000);
          deep1M.fill(91, 0, 1_000_000);
          deep1M.fill(93, 1_000_000);
          for (const [label, rawBody, expectedError] of [
            [
              "invalid utf8",
              Uint8Array.from([
                ...new TextEncoder().encode('{"kind":"comment","text":"'),
                0xff,
                ...new TextEncoder().encode('"}'),
              ]),
              "invalid JSON",
            ],
            ["invalid json", new TextEncoder().encode("{not json"), "invalid JSON"],
            [
              "not object",
              new TextEncoder().encode("[1, 2]"),
              "request body must be a JSON object",
            ],
            [
              "depth MAX",
              new TextEncoder().encode(
                JSON.stringify({ ...comment, text: nested(MAX_POSTED_DEPTH) }),
              ),
              TOO_DEEP,
            ],
            ["depth 1M", deep1M, TOO_DEEP],
          ] as ReadonlyArray<readonly [string, Uint8Array, string]>) {
            const res = yield* c.post("/api/event", rawBody);
            const ans = (yield* Effect.promise(() => res.json())) as Record<
              string,
              unknown
            >;
            expect([res.status, ans["ok"], ans["final"], ans["error"]], label).toEqual([
              400,
              false,
              true,
              expectedError,
            ]);
          }

          // Oversized (> 10 MiB) via Content-Length and chunked transfer encoding.
          const oneMiB = new Uint8Array(1024 * 1024).fill(120);
          const oneByte = new Uint8Array(1).fill(120);
          for (const chunked of [false, true]) {
            const resp = yield* Effect.scoped(
              Effect.gen(function* () {
                const tcp = yield* openRawTcp("127.0.0.1", server.port);
                const framing = chunked
                  ? "Transfer-Encoding: chunked"
                  : `Content-Length: ${MAX_POSTED_BYTES + 1}`;
                yield* tcp.writeAll(
                  `POST ${server.pageRoot}/api/event?t=${server.token} HTTP/1.1\r\n` +
                    `Host: 127.0.0.1:${server.port}\r\nContent-Type: application/json\r\n` +
                    `Connection: close\r\n${framing}\r\n\r\n`,
                );
                for (let i = 0; i < 10; i++) {
                  if (chunked)
                    yield* tcp.writeAll(`${oneMiB.byteLength.toString(16)}\r\n`);
                  yield* tcp.writeAll(oneMiB);
                  if (chunked) yield* tcp.writeAll("\r\n");
                }
                if (chunked) yield* tcp.writeAll("1\r\n");
                yield* tcp.writeAll(oneByte);
                if (chunked) yield* tcp.writeAll("\r\n0\r\n\r\n");
                return yield* tcp.readHttp();
              }),
            );
            const ans = JSON.parse(new TextDecoder().decode(resp.body)) as Record<
              string,
              unknown
            >;
            expect([resp.status, ans["ok"], ans["final"], ans["error"]]).toEqual([
              400,
              false,
              true,
              "request body exceeds the 10 MiB limit",
            ]);
          }

          // Every JSON POST route refuses non-JSON form Content-Types.
          for (const path of [
            "/api/event",
            "/api/draft",
            "/api/reader",
            "/api/interaction",
            "/api/samples",
            "/api/files/any",
            "/api/connections/any",
            "/api/llm",
          ]) {
            for (const ct of [
              "text/plain;charset=UTF-8",
              "application/x-www-form-urlencoded",
              "multipart/form-data; boundary=application/json",
            ]) {
              const res = yield* c.post(path, "{}", { "Content-Type": ct });
              expect(res.status, `${path} ${ct}`).toBe(400);
              expect(yield* Effect.promise(() => res.json()), `${path} ${ct}`).toEqual({
                error: NOT_JSON,
                ...(path === "/api/event"
                  ? { ok: false, final: true, findings: [] }
                  : {}),
              });
            }
          }
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });
});

// ============================================================================
// 6. Live SSE news, neighbor listings, and page-listing publisher
// ============================================================================

describe("live SSE news, neighbor listings, and page-listing publisher", () => {
  it("matches /api/state reading across edits, emits while transaction is held, isolates neighbor updates to pages frames, nudges listing publisher on admitted event, and verifies compact neighbor reads", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { tempRoot, pageDir } = yield* initPage();
          const server = yield* startPageServer({ mode: "live", pageDir });
          const c = makeClient(server);

          const sse = yield* openSse(`${c.base}/api/news?pages=1`, {
            Cookie: c.cookie,
          });
          const opened: Record<string, Record<string, unknown>> = {};
          for (let i = 0; i < 2; i++) {
            const f = yield* sse.next();
            opened[f.event] = JSON.parse(f.data);
          }
          const initialReading = String(opened["news"]!["reading"]);
          expect((yield* c.json<{ reading: string }>("/api/state")).reading).toBe(
            initialReading,
          );
          expect(opened["pages"]!["pages"]).toEqual([]);

          // Neighbor arrives and updates -> ONLY `pages` moves; this page's state reading stays unchanged.
          const { listingPath, payload } = yield* writeNeighborListing(
            pathService.join(tempRoot, "arrived"),
            "Arrived",
          );
          const arrivedPages = JSON.parse((yield* sse.next("pages")).data) as {
            reading: string;
            pages: Array<{ title: string; activity: { detail: string } }>;
          };
          expect(arrivedPages.pages.map((p) => p.title)).toEqual(["Arrived"]);
          expect(arrivedPages.reading).not.toBe(opened["pages"]!["reading"]);

          yield* fs.writeFileString(
            listingPath,
            `${JSON.stringify({
              ...payload,
              activity: { ...payload.activity, state: "running", detail: "measuring" },
            })}\n`,
          );
          let updatedPages = arrivedPages;
          while (updatedPages.pages[0]?.activity.detail !== "measuring") {
            updatedPages = JSON.parse((yield* sse.next("pages")).data);
          }
          expect(updatedPages.reading).not.toBe(arrivedPages.reading);
          expect((yield* c.json<{ reading: string }>("/api/state")).reading).toBe(
            initialReading,
          );

          // Source save WHILE events.jsonl transaction lock is held still pushes SSE news.
          let afterHoldReading = initialReading;
          yield* withPageTransaction(pageDir, {}, () =>
            Effect.gen(function* () {
              yield* fs.writeFileString(
                pathService.join(pageDir, "index.html"),
                BASE_HTML.replace("<p>", "<p>Revised. "),
              );
              while (afterHoldReading === initialReading) {
                afterHoldReading = (
                  JSON.parse((yield* sse.next("news")).data) as { reading: string }
                ).reading;
              }
            }),
          );
          expect(afterHoldReading).not.toBe(initialReading);

          const r2State = yield* c.json<{
            active: { revision: number };
            reading: string;
          }>("/api/state");
          expect(r2State.active.revision).toBe(2);
          let currentReading = afterHoldReading;
          while (currentReading !== r2State.reading) {
            currentReading = (
              JSON.parse((yield* sse.next("news")).data) as { reading: string }
            ).reading;
          }

          // startListingPublisher wired to watchChanges updates immediately on POST /api/event.
          const pubDone = yield* Deferred.make<void>();
          let sawOpen = false;
          yield* startListingPublisher({
            pageDir,
            serverId: server.serverId,
            url: server.url,
            readListing: server.source.pageListing.pipe(
              Effect.tap(({ listing }) =>
                listing.threads.open === 1 && !sawOpen
                  ? Effect.sync(() => void (sawOpen = true)).pipe(
                      Effect.andThen(Deferred.succeed(pubDone, undefined)),
                    )
                  : Effect.void,
              ),
            ),
            onFileChange: server.source.watchChanges,
          });
          expect(
            (yield* c.postJson("/api/event", {
              kind: "comment",
              revision: 2,
              text: "Flush listing now",
            }))[0],
          ).toBe(200);
          yield* Deferred.await(pubDone);

          // Presence.otherPages reads only compact listing JSON, ignores corrupt listing & service@999.json,
          // and rejects mismatched server_id.
          const home = yield* StateHome;
          yield* fs.writeFileString(
            pathService.join(home.pageListingsDir, "corrupt.json"),
            "{",
          );
          yield* fs.writeFileString(
            pathService.join(tempRoot, "arrived", "service@999.json"),
            "{}",
          );
          const presence = yield* Presence;
          const arrivedRow = (yield* presence.otherPages(pageDir)).find(
            (r) => r["title"] === "Arrived",
          );
          expect(arrivedRow).toBeDefined();
          expect("detail_source" in (arrivedRow!["activity"] as object)).toBe(false);
          expect("answers" in (arrivedRow!["activity"] as object)).toBe(false);

          yield* fs.writeFileString(
            listingPath,
            `${JSON.stringify({ ...payload, server_id: "replaced" })}\n`,
          );
          expect(
            (yield* presence.otherPages(pageDir)).some((r) => r["title"] === "Arrived"),
          ).toBe(false);

          // Network-facing 0.0.0.0 bind ships live neighbor listings too.
          yield* fs.writeFileString(listingPath, `${JSON.stringify(payload)}\n`);
          const netServer = yield* startPageServer({
            mode: "live",
            pageDir,
            bindHost: "0.0.0.0",
            host: "127.0.0.1",
            port: 0,
          });
          const netPages = yield* readNewsSnapshot(
            `${netServer.origin}${netServer.pageRoot}/api/news?pages=1`,
            { Cookie: `${netServer.cookieName}=${netServer.token}` },
          );
          expect(
            (netPages["pages"] as { pages: Array<{ title: string }> }).pages.some(
              (p) => p.title === "Arrived",
            ),
          ).toBe(true);

          yield* server.shutdown;
          expect(yield* sse.waitClosed()).toBe(true);
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });
});

// ============================================================================
// 7. Frozen page snapshots and non-blocking render check
// ============================================================================

describe("frozen page snapshots and non-blocking render check", () => {
  it("releases the page lock while page check's frozen browser runs, keeps snapshots immune to later writes, preserves r1 history words, freezes data media, and serves validated artifacts", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { tempRoot, pageDir } = yield* initPage({ activate: false });

          yield* declareDataOnPage(
            pageDir,
            "images",
            { type: "object" },
            { resources: ["images[].url", "optional"], activate: false },
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            (yield* fs.readFileString(pathService.join(pageDir, "index.html"))).replace(
              '<lf-options id="plan-choice" settled>',
              '<lf-options id="plan-choice">',
            ),
          );
          yield* cmdStamp(pageDir, "v1");

          const svg1 = pathService.join(tempRoot, "first.svg");
          const svg2 = pathService.join(tempRoot, "second.svg");
          const svg1Text =
            '<svg xmlns="http://www.w3.org/2000/svg"><text>First</text></svg>';
          const svg2Text = svg1Text.replace("First", "Second");
          yield* fs.writeFileString(svg1, svg1Text);
          yield* fs.writeFileString(svg2, svg2Text);
          const [m1, m2] = yield* cmdMedia(pageDir, [svg1, svg2]);
          yield* cmdDataSet(pageDir, "images", {
            images: [{ url: m2!.path }, { url: "https://outside.invalid/x.png" }],
            prose: "/media/missing.png",
          });
          const picked = (yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "action",
              author: "user",
              revision: 1,
              widget: "plan-choice",
              verb: "choose",
              detail: { value: ["flag-first"] },
              answered: true,
            }),
          )).record;

          const r1Html = yield* fs.readFileString(
            pathService.join(pageDir, "index.html"),
          );
          const r2Html = r1Html
            .replaceAll("Flag first", "A renamed plan")
            .replace('id="flag-first"', 'id="flag-first" restated')
            .replace("</main>", '<lf-activity id="recent"></lf-activity></main>');
          yield* fs.writeFileString(pathService.join(pageDir, "index.html"), r2Html);
          yield* cmdStamp(pageDir, "v2");

          const snap = yield* capturePageSnapshot(
            pageDir,
            parseSourceDocument(r2Html),
            2,
            { url: "/", process: false },
          );
          expect([...snap.dataResources.keys()]).toEqual([m2!.path]);
          expect(snap.state.activity.next_transition_at).toBeNull();
          expect(
            snap.state.browser!.history.find((row) => row.id === picked.id)?.action,
          ).toEqual({ form: "choice", chosen: ["Flag first"] });
          const compBefore = yield* snap.sourceInput.viewComparison(2, picked.seq);

          // Mutate media, data, events, and stamp v3 AFTER capture.
          yield* fs.writeFileString(
            pathService.join(pageDir, m2!.path.slice(1)),
            "Changed after capture",
          );
          yield* cmdDataSet(pageDir, "images", { images: [{ url: m1!.path }] });
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 2,
              text: "Arrived after capture",
            }),
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            r2Html.replace("A renamed plan", "A third plan"),
          );
          yield* cmdStamp(pageDir, "v3");

          const pc = makeClient(
            yield* startPageServer({ mode: "preview", snapshot: snap.sourceInput }),
          );
          const mediaRes = yield* pc.get(m2!.path);
          expect([
            mediaRes.status,
            mediaRes.headers.get("content-security-policy"),
            yield* Effect.promise(() => mediaRes.text()),
          ]).toEqual([200, "sandbox", svg2Text]);

          const previewState = yield* pc.json<{
            reading: string;
            data: {
              sources: { images: { value: { images: Array<{ url: string }> } } };
            };
            browser: { history: Array<{ id: string; action: unknown }> };
          }>("/api/state");
          expect([
            previewState.reading,
            previewState.data.sources.images.value.images[0]!.url,
          ]).toEqual([snap.sourceInput.reading, m2!.path]);
          expect(
            previewState.browser.history.find((row) => row.id === picked.id)?.action,
          ).toEqual({ form: "choice", chosen: ["Flag first"] });
          expect(yield* snap.sourceInput.viewComparison(2, picked.seq)).toEqual(
            compBefore,
          );
          for (const path of [
            "/",
            "/versions/v1.html",
            `/revisions/${snap.sourceInput.revisionNames.get(2)}`,
            "/registry.json",
          ]) {
            expect((yield* pc.get(path)).status, path).toBe(200);
          }
          const sseText = yield* pc.text("/api/news");
          expect(sseText).toContain(`"reading":"${snap.sourceInput.reading}"`);
          expect(sseText).toContain('"version":0');

          // 2. Preview from checkSource artifact serves validated page/app.js after later edit.
          const { pageDir: modDir } = yield* initPage({ activate: false });
          yield* fs.makeDirectory(pathService.join(modDir, "page"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(modDir, "page", "app.js"),
            'document.title = "Checked";',
          );
          yield* fs.writeFileString(
            pathService.join(modDir, "index.html"),
            BASE_HTML.replace(
              "</head>",
              '<script type="module" src="./page/app.js"></script></head>',
            ),
          );
          const checked = yield* checkSource(modDir, yield* readEvents(modDir));
          expect(checked.errors).toEqual([]);
          yield* fs.writeFileString(
            pathService.join(modDir, "page", "app.js"),
            'document.title = "Changed after checking";',
          );
          const modSnap = yield* capturePageSnapshot(
            modDir,
            checked.reading.document,
            1,
            { url: "/", artifact: checked.artifact!, process: false },
          );
          const modPreview = yield* startPageServer({
            mode: "preview",
            snapshot: modSnap.sourceInput,
          });
          const mc = makeClient(modPreview);
          const modRoot = /data-lf-entry="([^"]+)\/leaf\.js"/
            .exec(yield* mc.text("/"))![1]!
            .slice(modPreview.pageRoot.length);
          expect(yield* mc.text(`${modRoot}/page/app.js`)).toBe(
            'document.title = "Checked";',
          );
          for (const bad of [
            "/revisions/no-such-resource",
            `${modRoot}/missing.js`,
            "/revisions/r999-deadbeefdeadbeef.html",
          ]) {
            expect((yield* mc.get(bad)).status, bad).toBe(404);
          }

          // 3. cmdPageCheck releases page lock while frozen browser runs.
          const { pageDir: chkDir } = yield* initPage();
          const browserStarted = yield* Deferred.make<void>();
          const releaseBrowser = yield* Deferred.make<void>();
          const launchSpy = vi
            .spyOn(playwrightMod, "launchBrowser")
            .mockImplementation(() =>
              Effect.succeed({
                browser: {} as never,
                playwright: {} as never,
                name: "held-browser",
              }),
            );
          const runSpy = vi
            .spyOn(renderCheckMod, "runBrowserPageCheck")
            .mockImplementation((_browser, name, opts) =>
              Effect.gen(function* () {
                const stateUrl = new URL(opts.url);
                stateUrl.pathname = `${stateUrl.pathname.replace(/\/$/, "")}/api/state`;
                const before = yield* Effect.promise(() =>
                  fetch(stateUrl.toString()).then((r) => r.text()),
                );
                yield* Deferred.succeed(browserStarted, undefined);
                yield* Deferred.await(releaseBrowser);
                expect(
                  yield* Effect.promise(() =>
                    fetch(stateUrl.toString()).then((r) => r.text()),
                  ),
                ).toBe(before);
                return {
                  ok: true as const,
                  browser: name,
                  page_code: [],
                  render: {
                    findings: [],
                    arrangement: [],
                    complete: true,
                    visuals: {},
                    outputs: [],
                    has_questions: false,
                  },
                  screens: null,
                };
              }),
            );
          try {
            const checkFiber = yield* Effect.forkChild(
              cmdPageCheck(chkDir, { render: true }),
            );
            yield* Deferred.await(browserStarted);
            yield* (yield* Thread).cmdComment(chkDir, "Arrived during check");
            expect(checkFiber.pollUnsafe()).toBeUndefined();
            yield* Deferred.succeed(releaseBrowser, undefined);
            expect((yield* Fiber.join(checkFiber)).status).toBe(0);
          } finally {
            launchSpy.mockRestore();
            runSpy.mockRestore();
          }
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });
});

// ============================================================================
// 8. Key auth, cookies, proxy headers, raw TCP, bind, and restart lifecycle
// ============================================================================

describe("key auth, cookies, proxy headers, raw TCP, bind, and restart lifecycle", () => {
  it("enforces unauthenticated HTML/JSON/1GiB-POST/WebSocket-Upgrade gates, executable managed key notice, cookie scoping/renewal, cross-page shared keys, and non-ASCII refusal", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const pathService = yield* Path.Path;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const { pageDir } = yield* initPage();
          yield* cmdStamp(pageDir, "v1");
          const { pageDir: secondDir } = yield* initPage();

          const server = yield* startPageServer({ mode: "live", pageDir });
          const own = computePageRoot(pageDir, server.token);
          const another = computePageRoot(pathService.dirname(pageDir), server.token);
          const baseName = keyCookieName(server.token);
          const strictName = `${baseName}${STRICT_COOKIE_SUFFIX}`;

          // 1. Unauthenticated gates, non-ASCII key refusal, 1 GiB POST immediate 401 close, WebSocket Upgrade 401.
          for (const [path, init] of [
            [`${own}/versions/v1.html`, undefined],
            [`${own}/`, undefined],
            [`${own}/api/state`, { headers: { Accept: "text/html,*/*;q=0.8" } }],
            [
              `${own}/api/event`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ kind: "comment", revision: 1, text: "no" }),
              },
            ],
            [`${own}/versions/v1.html?t=not-the-key`, undefined],
            [`${own}/api/state?t=%C3%A9`, undefined],
          ] as ReadonlyArray<readonly [string, RequestInit | undefined]>) {
            const res = yield* Effect.promise(() =>
              fetch(`${server.origin}${path}`, init),
            );
            expect(res.status, path).toBe(401);
          }
          expect(checkKeyAuthorization(server.token, "é", {}, baseName)).toEqual({
            authorized: false,
            setCookie: false,
          });
          expect(
            checkKeyAuthorization(server.token, "", { [baseName]: "é" }, baseName),
          ).toEqual({ authorized: false, setCookie: false });

          const hugeUnauth = yield* Effect.scoped(
            Effect.gen(function* () {
              const tcp = yield* openRawTcp("127.0.0.1", server.port);
              yield* tcp.writeAll(
                `POST ${own}/api/event HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\n` +
                  `Content-Length: ${1 << 30}\r\nContent-Type: application/json\r\n\r\n`,
              );
              return yield* tcp.readHttp();
            }),
          );
          expect(hugeUnauth.status).toBe(401);
          expect(hugeUnauth.head.toLowerCase()).toContain("connection: close");
          expect(JSON.parse(new TextDecoder().decode(hugeUnauth.body))).toEqual({
            error: NO_KEY_MESSAGE,
          });

          const wsUpgrade = yield* Effect.scoped(
            Effect.gen(function* () {
              const tcp = yield* openRawTcp("127.0.0.1", server.port);
              yield* tcp.writeAll(
                `GET ${own}/api/state HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\n` +
                  `Upgrade: websocket\r\nConnection: Upgrade\r\n` +
                  `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
              );
              return yield* tcp.readHttp();
            }),
          );
          expect(wsUpgrade.status).toBe(401);
          const wsText = new TextDecoder().decode(wsUpgrade.body);
          expect(wsText).not.toContain("Traceback");
          expect(wsText).toContain("it carries the key");

          // 2. Temporary server hides <pre>; managed server prints working jq command ignoring Host: evil.test.
          expect(
            yield* Effect.promise(() =>
              fetch(`${server.origin}/`, {
                headers: { Accept: "text/html", Host: "evil.test" },
              }).then((r) => r.text()),
            ),
          ).not.toContain("<pre>");

          yield* Effect.scoped(
            Effect.gen(function* () {
              const managed = yield* startManagedPageServer(secondDir, {
                host: "127.0.0.1",
                bind: "127.0.0.1",
                lifetime: "persistent",
              });
              const noticeRes = yield* Effect.promise(() =>
                fetch(`${managed.origin}/`, {
                  headers: { Accept: "text/html", Host: "evil.test" },
                }),
              );
              expect(noticeRes.status).toBe(401);
              const noticeHtml = yield* Effect.promise(() => noticeRes.text());
              expect(noticeHtml).not.toContain(managed.token);
              expect(noticeHtml).not.toContain("evil.test");
              expect(noticeHtml).not.toContain(managed.pageRoot);
              const cmd = /<code>([\s\S]*?)<\/code>/
                .exec(noticeHtml)![1]!
                .replaceAll("&quot;", '"')
                .replaceAll("&amp;", "&")
                .replaceAll("&#39;", "'");
              const link = (yield* spawner.string(
                ChildProcess.make("sh", ["-c", cmd], {
                  env: { PATH: yield* Config.String("PATH") },
                  stdin: "ignore",
                }),
              )).trim();
              expect(
                (yield* Effect.promise(() =>
                  fetch(link, { headers: { Accept: "text/html" } }),
                )).status,
              ).toBe(200);
            }),
          );

          // 3. Persistent HttpOnly cookies, legacy lf_key refusal, /api/state no Set-Cookie, GET / renews Set-Cookie.
          const arrival = yield* Effect.promise(() =>
            fetch(`${server.origin}${own}/versions/v1.html?t=${server.token}`, {
              headers: { Accept: "text/html" },
            }),
          );
          expect(arrival.status).toBe(200);
          const arrivalCookies = arrival.headers.getSetCookie();
          expect(arrivalCookies.length).toBe(2);
          for (const cookieStr of arrivalCookies) {
            expect(cookieStr).toContain("HttpOnly");
            expect(cookieStr).toContain("Path=/");
            expect(cookieStr).toContain(`Max-Age=${KEY_COOKIE_MAX_AGE_SECONDS}`);
          }
          expect(
            (yield* Effect.promise(() =>
              fetch(`${server.origin}${own}/api/state`, {
                headers: { Cookie: `lf_key=${server.token}` },
              }),
            )).status,
          ).toBe(401);
          const held = { Cookie: `${baseName}=${server.token}` };
          const typed = {
            Cookie: `${baseName}=${server.token}; ${strictName}=${server.token}`,
          };
          expect(
            (yield* Effect.promise(() =>
              fetch(`${server.origin}${own}/api/state`, { headers: held }),
            )).headers.getSetCookie(),
          ).toEqual([]);
          expect(
            (yield* Effect.promise(() =>
              fetch(`${server.origin}${own}/`, { headers: held }),
            )).headers.getSetCookie(),
          ).toEqual(arrivalCookies);

          // 4. Lax/Strict/Sec-Fetch-Site/frame-ancestors/Referer redirect matrix.
          const tab = { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" };
          const canonical = `<link rel="canonical" href="${own}/" data-lf-runtime>`;
          const askTab = (path: string, headers: Record<string, string>) =>
            Effect.promise(async () => {
              const r = await fetch(`${server.origin}${path}`, {
                redirect: "manual",
                headers,
              });
              expect((await r.text()).includes(canonical), path).toBe(r.status === 200);
              return r;
            });
          for (const page of [
            "",
            "/",
            "/versions/v1.html?pin",
            "/?view=reading&thread=a1",
          ]) {
            expect((yield* askTab(own + page, { ...held, ...tab })).status).toBe(200);
            expect((yield* askTab(own + page, tab)).status).toBe(401);
            const others =
              page === ""
                ? [another, own.slice(0, -1)]
                : ["", another, own.slice(0, -1)];
            for (const elsewhere of others) {
              expect(
                (yield* askTab(elsewhere + page, { ...held, ...tab })).status,
              ).toBe(401);
              const want = elsewhere === "" ? 200 : elsewhere === another ? 401 : 404;
              expect(
                (yield* askTab(elsewhere + page, { ...typed, ...tab })).status,
              ).toBe(want);
            }
            expect(
              (yield* askTab(page, { ...typed, ...tab, "Sec-Fetch-Site": "none" }))
                .status,
            ).toBe(200);
            expect(
              (yield* askTab(page, { ...typed, ...tab, "Sec-Fetch-Site": "same-site" }))
                .status,
            ).toBe(401);
          }
          expect(
            (yield* askTab("/", { ...typed, ...tab })).headers.get(
              "content-security-policy",
            ),
          ).toBe("frame-ancestors 'none'");

          for (const badRef of [`${server.origin}/`, "http://another.example/"]) {
            expect(
              (yield* Effect.promise(() =>
                fetch(`${server.origin}/page/a%20b.html?row=1`, {
                  redirect: "manual",
                  headers: { ...held, ...tab, Referer: badRef },
                }),
              )).status,
            ).toBe(401);
          }
          const goodRedir = yield* Effect.promise(() =>
            fetch(`${server.origin}/page/a%20b.html?row=1`, {
              redirect: "manual",
              headers: { ...held, ...tab, Referer: `${server.origin}${own}/` },
            }),
          );
          expect([goodRedir.status, goodRedir.headers.get("location")]).toEqual([
            307,
            `${own}/page/a%20b.html?row=1`,
          ]);

          // 5. Shared host key authorizes second server; distinct keys keep distinct cookies.
          const shared2 = yield* startPageServer({
            mode: "live",
            pageDir: secondDir,
            token: server.token,
          });
          expect(shared2.cookieName).toBe(server.cookieName);
          expect(
            (yield* Effect.promise(() =>
              fetch(`${shared2.origin}${shared2.pageRoot}/api/state`, {
                headers: held,
              }),
            )).status,
          ).toBe(200);

          const otherKeySrv = yield* startPageServer({
            mode: "live",
            pageDir: secondDir,
            token: "distinct-preview-key",
          });
          expect(otherKeySrv.cookieName).not.toBe(server.cookieName);
          const bothCookies = `${server.cookieName}=${server.token}; ${otherKeySrv.cookieName}=${otherKeySrv.token}`;
          for (const target of [
            `${server.origin}${own}/api/state`,
            `${otherKeySrv.origin}${otherKeySrv.pageRoot}/api/state`,
          ]) {
            expect(
              (yield* Effect.promise(() =>
                fetch(target, { headers: { Cookie: bothCookies } }),
              )).status,
            ).toBe(200);
          }
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });

  it("scopes loopback proxy headers over dual-stack :: while rejecting non-loopback spoofing and leaving loopback uncompressed", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir } = yield* initPage();
          yield* declareDataOnPage(pageDir, "links", { type: "array" });
          const links = [{ name: "First version", url: "/versions/v1.html" }];
          yield* cmdDataSet(pageDir, "links", links);

          const server = yield* startPageServer({
            mode: "live",
            pageDir,
            bindHost: "::",
            host: "127.0.0.1",
            port: 0,
          });
          const own = computePageRoot(pageDir, server.token);
          const secureName = `__Secure-${keyCookieName(server.token)}`;
          const proxied = {
            "X-Forwarded-Proto": "https",
            "X-Forwarded-Host": "leaf.maxroos.com",
            "X-Forwarded-Prefix": "/triage/",
          };

          const proxRes = yield* Effect.promise(() =>
            fetch(`http://127.0.0.1:${server.port}/?t=${server.token}`, {
              headers: { Accept: "text/html", ...proxied },
            }),
          );
          const proxHtml = yield* Effect.promise(() => proxRes.text());
          expect(proxHtml).toContain(
            `<link rel="canonical" href="/triage${own}/" data-lf-runtime>`,
          );
          expect(proxHtml).toContain(
            `data-lf-share-url="https://leaf.maxroos.com/triage${own}/?t=${server.token}"`,
          );
          const [lax, strict] = proxRes.headers.getSetCookie();
          expect(lax).toContain(`${secureName}=${server.token}`);
          expect(lax).toContain("SameSite=Lax");
          expect(lax).toContain("Secure");
          expect(strict).toContain(
            `${secureName}${STRICT_COOKIE_SUFFIX}=${server.token}`,
          );
          expect(strict).toContain("SameSite=Strict");
          expect(strict).toContain("Secure");

          const proxState = (yield* Effect.promise(() =>
            fetch(`http://127.0.0.1:${server.port}/api/state`, {
              headers: { ...proxied, Cookie: `${secureName}=${server.token}` },
            }).then((r) => r.json()),
          )) as { data: { sources: { links: { value: unknown } } } };
          expect(proxState.data.sources.links.value).toEqual(links);

          // Direct loopback stays unprefixed, non-Secure, and uncompressed; //evil.com ignored.
          const directRes = yield* Effect.promise(() =>
            fetch(`http://127.0.0.1:${server.port}/?t=${server.token}`, {
              headers: { Accept: "text/html", "Accept-Encoding": "gzip" },
            }),
          );
          expect(directRes.headers.get("content-encoding")).toBeNull();
          expect(directRes.headers.getSetCookie().join(";")).not.toContain("Secure");
          expect(yield* Effect.promise(() => directRes.text())).toContain(
            `<link rel="canonical" href="${own}/" data-lf-runtime>`,
          );
          expect(
            yield* Effect.promise(() =>
              fetch(`http://127.0.0.1:${server.port}/?t=${server.token}`, {
                headers: { Accept: "text/html", "X-Forwarded-Prefix": "//evil.com" },
              }).then((r) => r.text()),
            ),
          ).toContain(`<link rel="canonical" href="${own}/" data-lf-runtime>`);

          // Non-loopback peer (10.0.0.5) cannot spoof X-Forwarded-* headers and receives gzip.
          const remoteReq = HttpServerRequest.fromWeb(
            new Request(`http://127.0.0.1:${server.port}/?t=${server.token}`, {
              headers: {
                Accept: "text/html",
                "Accept-Encoding": "gzip",
                Host: `127.0.0.1:${server.port}`,
                "X-Forwarded-Proto": "https",
                "X-Forwarded-Host": "spoof.example",
                "X-Forwarded-Prefix": "/spoof",
              },
            }),
          ).modify({ remoteAddress: Option.some("10.0.0.5") });
          let captured: HttpServerResponse.HttpServerResponse | undefined;
          yield* HttpEffect.toHandled(server.app, (_req, res) =>
            Effect.sync(() => void (captured = res)),
          ).pipe(
            Effect.provideService(HttpServerRequest.HttpServerRequest, remoteReq),
            Effect.provide(BunHttpPlatform.layer),
          );
          const remoteWeb = HttpServerResponse.toWeb(captured!);
          expect(remoteWeb.headers.get("content-encoding")).toBe("gzip");
          expect(remoteWeb.headers.getSetCookie().join(";")).not.toContain("Secure");
          const remoteHtml = new TextDecoder().decode(
            Bun.gunzipSync(
              new Uint8Array(
                yield* Effect.promise(() => remoteWeb.arrayBuffer()),
              ) as Uint8Array<ArrayBuffer>,
            ),
          );
          expect(remoteHtml).toContain(
            `<link rel="canonical" href="${own}/" data-lf-runtime>`,
          );
          expect(remoteHtml).toContain(
            `data-lf-share-url="http://127.0.0.1:${server.port}${own}/?t=${server.token}"`,
          );
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });

  it("handles active-request graceful shutdown, idle keep-alive close, stalled partial-body drop, preconnect, dual-stack IPv4+IPv6, EADDRINUSE, TIME_WAIT/FIN_WAIT_2 rebind, EAFNOSUPPORT fallback, and stop-during-start", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const pathService = yield* Path.Path;
          const fileLock = yield* FileLock;
          const { pageDir } = yield* initPage();

          // 1. Scope close waits for an active in-flight request to finish.
          const reqEntered = yield* Deferred.make<void>();
          const releaseReq = yield* Deferred.make<void>();
          const activeScope = yield* Scope.make();
          const activeSrv = yield* startPageServer({ mode: "live", pageDir }).pipe(
            Scope.provide(activeScope),
          );
          const origStateFor = activeSrv.source.stateFor;
          Object.assign(activeSrv.source, {
            stateFor: (rev: number | undefined) =>
              Deferred.succeed(reqEntered, undefined).pipe(
                Effect.andThen(Deferred.await(releaseReq)),
                Effect.andThen(origStateFor(rev)),
              ),
          });
          const inFlight = yield* Effect.forkChild(
            makeClient(activeSrv).get("/api/state"),
          );
          yield* Deferred.await(reqEntered);
          const closing = yield* Effect.forkChild(Scope.close(activeScope, Exit.void));
          yield* Deferred.succeed(releaseReq, undefined);
          expect((yield* Fiber.join(inFlight)).status).toBe(200);
          yield* Fiber.join(closing);

          // 2. Preconnect gets 200; idle keep-alive + stalled partial POST do not hang scope close.
          const lifeScope = yield* Scope.make();
          const lifeSrv = yield* startPageServer({ mode: "live", pageDir }).pipe(
            Scope.provide(lifeScope),
          );
          const preconnected = yield* openRawTcp("127.0.0.1", lifeSrv.port);
          expect((yield* makeClient(lifeSrv).get("/api/state")).status).toBe(200);
          yield* preconnected.writeAll(
            `GET ${lifeSrv.pageRoot}/?t=${lifeSrv.token} HTTP/1.1\r\nHost: 127.0.0.1:${lifeSrv.port}\r\nConnection: keep-alive\r\n\r\n`,
          );
          expect((yield* preconnected.readHttp()).status).toBe(200);

          const stalled = yield* openRawTcp("127.0.0.1", lifeSrv.port);
          yield* stalled.writeAll(
            `POST ${lifeSrv.pageRoot}/api/event?t=${lifeSrv.token} HTTP/1.1\r\n` +
              `Host: 127.0.0.1:${lifeSrv.port}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{`,
          );
          yield* Scope.close(lifeScope, Exit.void);
          yield* preconnected.close;
          yield* stalled.close;

          // 3. Dual-stack :: accepts IPv4 & IPv6; occupied 127.0.0.1 & :: preserve EADDRINUSE;
          //    exact port rebind succeeds over TIME_WAIT & FIN_WAIT_2.
          for (const bindHost of ["127.0.0.1", "::"] as const) {
            const occupied = yield* Effect.acquireRelease(
              Effect.sync(() =>
                Bun.listen({ hostname: bindHost, port: 0, socket: { data() {} } }),
              ),
              (listener) => Effect.sync(() => listener.stop(true)),
            );
            const bindFail = yield* bindBunServer(bindHost, occupied.port).pipe(
              Effect.flip,
            );
            expect(bindFail._tag).toBe("ServeError");
            expect(String(bindFail.cause)).toMatch(/in use|EADDRINUSE/i);

            for (const clientCloses of bindHost === "127.0.0.1"
              ? [true]
              : [true, false]) {
              const s1Scope = yield* Scope.make();
              const s1 = yield* startPageServer({
                mode: "live",
                pageDir,
                bindHost,
                host: "127.0.0.1",
                port: 0,
              }).pipe(Scope.provide(s1Scope));
              const port = s1.port;

              if (bindHost === "::" && clientCloses) {
                for (const host of ["127.0.0.1", "[::1]"]) {
                  expect(
                    (yield* Effect.promise(() =>
                      fetch(
                        `http://${host}:${port}${s1.pageRoot}/api/state?t=${s1.token}`,
                      ),
                    )).status,
                  ).toBe(200);
                }
              }

              const keepAlive = yield* openRawTcp("127.0.0.1", port);
              yield* keepAlive.writeAll(
                `GET ${s1.pageRoot}/api/state?t=${s1.token} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: keep-alive\r\n\r\n`,
              );
              expect((yield* keepAlive.readHttp()).status).toBe(200);
              yield* Scope.close(s1Scope, Exit.void);
              if (clientCloses) yield* keepAlive.close;

              yield* Effect.scoped(
                Effect.gen(function* () {
                  const s2 = yield* startPageServer({
                    mode: "live",
                    pageDir,
                    bindHost,
                    host: "127.0.0.1",
                    port,
                  });
                  expect(
                    (yield* Effect.promise(() =>
                      fetch(
                        `http://127.0.0.1:${port}${s2.pageRoot}/api/state?t=${s2.token}`,
                      ),
                    )).status,
                  ).toBe(200);
                }),
              );
              if (!clientCloses) yield* keepAlive.close;
            }
          }

          // 4. EAFNOSUPPORT fallback: :: -> 0.0.0.0 while literal IPv6 fails.
          const origServe = Bun.serve;
          const afSpy = vi.spyOn(Bun, "serve").mockImplementation(((opts: unknown) => {
            if (
              typeof opts === "object" &&
              opts !== null &&
              "hostname" in opts &&
              typeof opts.hostname === "string" &&
              opts.hostname.includes(":")
            ) {
              throw Object.assign(
                new Error("Address family not supported by protocol"),
                {
                  code: "EAFNOSUPPORT",
                },
              );
            }
            return origServe(opts as Parameters<typeof Bun.serve>[0]);
          }) as typeof Bun.serve);
          try {
            const literalErr = yield* startPageServer({
              mode: "live",
              pageDir,
              bindHost: "fd7a:115c:a1e0::1",
              port: 0,
            }).pipe(Effect.flip);
            expect([
              literalErr._tag,
              (literalErr as { cause?: { code?: string } }).cause?.code,
            ]).toEqual(["ServeError", "EAFNOSUPPORT"]);

            const fallbackSrv = yield* startPageServer({
              mode: "live",
              pageDir,
              bindHost: "::",
              host: "127.0.0.1",
              port: 0,
            });
            expect(fallbackSrv.bindHost).toBe("0.0.0.0");
            expect(
              (yield* Effect.promise(() =>
                fetch(
                  `http://127.0.0.1:${fallbackSrv.port}${fallbackSrv.pageRoot}/api/state?t=${fallbackSrv.token}`,
                ),
              )).status,
            ).toBe(200);
          } finally {
            afSpy.mockRestore();
          }

          // 5. Stop during detached start waits for the starting server and stops it cleanly.
          const { pageDir: stopRaceDir } = yield* initPage();
          const pageServices = yield* PageServices;
          yield* pageServices.writeService(stopRaceDir, {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            port: 0,
            enabled: true,
            lifetime: "persistent",
            runtime: {},
            serverId: "",
          });
          yield* Effect.addFinalizer(() => cmdStop(stopRaceDir).pipe(Effect.ignore));
          let stopFiber: Fiber.Fiber<boolean, unknown> | undefined;
          yield* fileLock.withLock(pathService.join(stopRaceDir, SERVER_LOCK), () =>
            Effect.gen(function* () {
              expect(
                yield* revivePage(stopRaceDir, null, { deadline: Duration.zero }),
              ).toBeUndefined();
              stopFiber = yield* Effect.forkChild(cmdStop(stopRaceDir));
              yield* Effect.yieldNow;
            }),
          );
          expect(yield* Fiber.join(stopFiber!)).toBe(true);
          expect(yield* pageServices.runningServer(stopRaceDir)).toBeUndefined();
          expect((yield* pageServices.readService(stopRaceDir))?.enabled).toBe(false);
        }),
      ).pipe(Effect.provide(makeLayer())),
    );
  });
});
