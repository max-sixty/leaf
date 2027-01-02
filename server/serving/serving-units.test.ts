/**
 * Unit & subsystem tests for `server/serving/{tail,drafts,handoff,listing-publisher,lifetime}.ts`.
 */
import { describe, expect, it } from "@effect/vitest";
import {
  Clock,
  ConfigProvider,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  PlatformError,
  Queue,
  Ref,
  Result,
  Schema,
  Stream,
} from "effect";
import { HttpClient, HttpClientResponse, HttpServerRequest } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { Inference, InferenceError } from "../agents/inference/index";
import { type PagePresence, Presence } from "../agents/presence";
import { PAGE_CLAIM } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { DEAD_PID, withEnv, Workspace } from "../agents/test-helpers";
import { Wake } from "../agents/wake";
import { cmdInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import { writeLeaseFd } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { activateSource } from "../records/activation";
import type { Turn } from "../records/activity";
import { readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { observeReader } from "../records/reader";
import { readRenderReading } from "../records/render-reading";
import { withPageTransaction } from "../records/transaction";
import { parseSourceDocument } from "../source/html";
import { SERVER_LOCK, canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { handOn } from "./answers";
import { bindConnection, ConnectionHttpClient, fetchConnection } from "./connections";
import { decodeJsonSchema, readJsonObject } from "./context";
import { composeDocument, rebaseCss } from "./delivery";
import { REMEMBERED, makeDeltaStore } from "./delta";
import type { ServedChange } from "./served-state";
import { writeDraft } from "./drafts";
import { acceptEvent } from "./event-endpoint";
import { readAndTell, startHandoffPass, untold } from "./handoff";
import { parseByteRange } from "./http-policy";
import { watchServiceLifetime } from "./lifetime";
import {
  pageListingPath,
  pagesFingerprint,
  startListingPublisher,
  unreadThreadHeaders,
} from "./listing-publisher";
import { IDLE_LOOK_INTERVAL } from "./page-inputs";
import { type StreamFrame, makeLivePageSource } from "./page-source";
import { makeSampleRegistry } from "./samples";
import { BODY_TOO_LARGE, MAX_BODY_SIZE, noKeyHtml } from "./security";
import { PageServices } from "./service-record";
import { WakeNotifier } from "./services";
import { noopWakeLayer, servingWorkspaceLayer } from "./serving-test-helpers";

const startSteppedListingPublisher = (
  options: Parameters<typeof startListingPublisher>[0],
) =>
  Effect.gen(function* () {
    const parked = yield* Queue.unbounded<Duration.Duration>();
    yield* startListingPublisher(options).pipe(
      Effect.updateService(Clock.Clock, (baseClock) =>
        Object.assign(Object.create(baseClock) as Clock.Clock, {
          sleep: (duration: Duration.Duration) =>
            Effect.suspend(() => {
              Queue.offerUnsafe(parked, duration);
              return baseClock.sleep(duration);
            }),
        }),
      ),
    );
    return parked;
  });

const quietWake = noopWakeLayer({
  titleUntitledThreads: () => Effect.succeed(true),
});

const commentedPage = Effect.fnUntraced(function* (agoMs: number) {
  const { at, fs, path: pathService } = yield* Workspace;
  const pageDir = yield* canonicalPath(at("page"));
  yield* cmdInit(pageDir, { selected: [] });
  yield* fs.writeFileString(
    pathService.join(pageDir, "index.html"),
    "<!doctype html><html><head><title>Listed</title></head><body><main><p>Hello</p></main></body></html>",
  );
  yield* activateSource(pageDir);
  const sent = DateTime.subtract(yield* DateTime.now, { milliseconds: agoMs });
  yield* fs.writeFileString(
    pathService.join(pageDir, "events.jsonl"),
    `${JSON.stringify({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "Still there?",
      attention: true,
      id: "c0000001",
      ts: DateTime.formatIso(sent),
    })}\n`,
    { flag: "a" },
  );
  return pageDir;
});

const listedActivity = Effect.fnUntraced(function* (pageDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const file = yield* pageListingPath(pageDir);
  if (!(yield* fs.exists(file))) return null;
  const { activity } = JSON.parse(yield* fs.readFileString(file)) as {
    readonly activity: { readonly state: string; readonly reason: string | null };
  };
  return `${activity.state} ${activity.reason}`;
});

const makeOversizedRequest = () => {
  const chunk = new Uint8Array(1024 * 1024).fill(0x78);
  const totalChunks = 11;
  let chunksSent = 0;
  let drained = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (chunksSent < totalChunks) {
        chunksSent += 1;
        controller.enqueue(chunk);
        return;
      }
      drained = true;
      controller.close();
    },
  });
  const request = HttpServerRequest.fromWeb(
    new Request("http://leaf.test/api/event", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(chunk.byteLength * totalChunks),
      },
      body,
    }),
  );
  return {
    request,
    totalChunks,
    state: () => ({ chunksSent, drained }),
  };
};

describe("server/serving/delta", () => {
  it("produces incremental structural list patches, elides unchanged data, and evicts past REMEMBERED", () => {
    const store = makeDeltaStore();
    const state1 = {
      now: "2026-06-01T12:00:00Z",
      data: {
        version: "dv-1",
        sources: {
          metrics: { revision: "rev-1", value: { count: 1 } },
        },
      },
      browser: {
        basis: { through_seq: 1 },
        items: [
          { id: "a", text: "alpha" },
          { id: "b", text: "beta" },
          { id: "c", text: "gamma" },
        ],
        tags: ["x", "y"],
        flag: false,
      },
      events: [{ id: "e1", seq: 1 }],
    };

    const first = store.formatDelivery(state1);
    const key1 = (first["browser"] as { basis: { key: string } }).basis.key;
    expect(key1).toBeTruthy();

    // Reorder list, modify item "b", drop "a", add "d", flip flag false -> 0 (distinct JSON!)
    const state2 = {
      ...state1,
      browser: {
        basis: { through_seq: 2 },
        items: [
          { id: "c", text: "gamma" },
          { id: "b", text: "beta-edited" },
          { id: "d", text: "delta" },
        ],
        tags: ["y", "z"],
        flag: 0,
      },
      events: [
        { id: "e1", seq: 1 },
        { id: "e2", seq: 2 },
      ],
    };

    const second = store.formatDelivery(state2, {
      stateKey: key1,
    });
    expect(second["since"]).toEqual({ key: key1 });
    expect(second["events"]).toEqual([{ id: "e2", seq: 2 }]);
    const patch = second["patch"] as ReadonlyArray<ServedChange>;
    expect(
      patch.some(
        (op) => op.at.join(".") === "browser.flag" && "value" in op && op.value === 0,
      ),
    ).toBe(true);
    const itemsOp = patch.find((op) => op.at.join(".") === "browser.items");
    expect(itemsOp).toBeDefined();
    expect(itemsOp && "by" in itemsOp ? itemsOp.by : "").toBe("id");
    expect(itemsOp && "dropped" in itemsOp ? itemsOp.dropped : []).toEqual(["a"]);
    expect(itemsOp && "items" in itemsOp ? itemsOp.items : []).toEqual([
      { id: "d", text: "delta" },
    ]);

    // Evict key1 by storing REMEMBERED + 2 distinct states
    for (let i = 0; i < REMEMBERED + 2; i++) {
      store.formatDelivery({
        ...state1,
        now: `2026-06-01T12:00:${String(i).padStart(2, "0")}Z`,
      });
    }
    const evicted = store.formatDelivery(state1, {
      stateKey: key1,
      heldDataVersion: "dv-1",
    });
    expect("since" in evicted).toBe(false);
    expect(evicted["data"]).toEqual({ version: "dv-1" });
  });
});

describe("server/serving/listing-publisher headers", () => {
  it("names a thread's newest unread message when its id is all digits", () => {
    const message = (id: string, seq: number) => ({
      kind: "comment" as const,
      id,
      seq,
      ts: "2026-12-25T17:00:00+00:00",
      author: "agent" as const,
      attention: false,
      revision: 1,
      text: "Update",
      content_version: id,
    });
    const headers = unreadThreadHeaders([
      {
        id: "05311e6e",
        title: "Build status",
        anchor: null,
        msgs: [message("05311e6e", 2), message("26420026", 3)],
        resolved: null,
        gone_element: null,
        outlet: null,
        summaries: [],
        unread: { "05311e6e": "05311e6e", "26420026": "26420026" },
        leading: null,
        drawn_on: null,
      },
    ]);
    expect(headers.map((thread) => thread.last_unread)).toEqual(["26420026"]);
  });
});

describe("server/serving/delivery unavailable assets", () => {
  it("drops unavailable attributes and <source> elements and omits unavailable CSS declarations and @import rules", () => {
    const html = [
      "<!doctype html>",
      '<html lang="en"><head><title>Offline</title>',
      '<link rel="stylesheet" href="/page/main.css" media="screen" title="Main">',
      '<link rel="icon" href="/page/icon.svg">',
      "<style>",
      '@import "/page/missing.css" screen;',
      "@media screen { #words { color: rgb(12, 34, 56); background: url(/media/a.png) !important; } }",
      '#imgset { background-image: image-set("/page/icon.svg" 1x, "/page/icon-2.svg" 2x); border: 1px solid; }',
      "</style>",
      "</head><body>",
      '<img id="poster" src="/media/a.png?q=1#f" alt="Poster">',
      '<img id="responsive" srcset="/page/icon.svg 1x, /page/icon-2.svg 2x" alt="Resp">',
      '<img id="widths" srcset="/page/a.png 300w, /page/b.png 600w" alt="Widths">',
      '<picture><source srcset="/page/icon.svg 1x, /page/icon-2.svg 2x"><img id="pic" src="/page/icon.svg" alt="Pic"></picture>',
      '<video controls poster="/media/a.png" src="/media/v.mp4"><source src="/media/v.mp4" type="video/mp4"></video>',
      '<svg><image href="/page/icon.svg"></image></svg>',
      '<lf-compare id="c" data-before="/media/a.png"></lf-compare>',
      '<div id="layout" style="display:grid;grid-template-columns:1fr 1fr;background:url(/media/a.png)">Ok</div>',
      '<a id="ext" href="https://example.com">Ext</a>',
      "</body></html>",
    ].join("\n");

    const composed = composeDocument({
      document: parseSourceDocument(html),
      revision: 1,
      version: null,
      reloadDigest: "exec-1",
      resources: new Map(),
      registry: {},
      delivery: {
        address: () => undefined,
        inlineStylesheet: (logical) =>
          logical === "/page/main.css" ? "body { color: navy; }" : undefined,
      },
    });

    // Unavailable resource attributes are removed entirely (never written as attr="").
    expect(composed).not.toContain('src=""');
    expect(composed).not.toContain("srcset=");
    expect(composed).not.toContain("poster=");
    expect(composed).not.toContain("data-before=");
    expect(composed).not.toContain("<source");
    expect(composed).not.toContain('href="/page/icon.svg"');
    // Alt text, external links, and <link> media/title attributes remain.
    expect(composed).toContain('alt="Poster"');
    expect(composed).toContain('alt="Resp"');
    expect(composed).toContain('alt="Widths"');
    expect(composed).toContain('href="https://example.com"');
    expect(composed).toContain(
      '<style media="screen" title="Main">body { color: navy; }</style>',
    );
    // Unavailable CSS declarations and @import rules are omitted while sibling declarations stay.
    expect(composed).not.toContain("/page/missing.css");
    expect(composed).not.toContain("/media/a.png");
    expect(composed).not.toContain("image-set");
    expect(composed).toContain("color: rgb(12, 34, 56);");
    expect(composed).toContain("border: 1px solid;");
    expect(composed).toContain("display:grid;grid-template-columns:1fr 1fr;");

    // Rewriting available srcset/image-set keeps descriptors (1x, 2x, 300w) intact.
    const available = composeDocument({
      document: parseSourceDocument(
        '<!doctype html><html><head><style>.x { background-image: image-set("/page/a.png" 1x, "/page/b.png" 2x); }</style></head>' +
          '<body><img srcset="/page/a.png 300w, /page/b.png 600w"></body></html>',
      ),
      revision: 1,
      version: null,
      reloadDigest: "exec-1",
      resources: new Map(),
      registry: {},
      delivery: {
        address: (ref) => `urn:embed:${ref}`,
      },
    });
    expect(available).toContain(
      'srcset="urn:embed:/page/a.png 300w, urn:embed:/page/b.png 600w"',
    );
    expect(available).toContain(
      'image-set("urn:embed:/page/a.png" 1x, "urn:embed:/page/b.png" 2x)',
    );

    // Direct rebaseCss check: mixed available + unavailable in one declaration omits the declaration cleanly.
    const mixed = rebaseCss(
      ".a { color: red; background: url(/page/ok.png), url(/media/gone.png); font-weight: bold; }",
      "/index.html",
      (ref) => (ref.startsWith("/page/") ? `urn:embed:${ref}` : undefined),
    );
    expect(mixed).toContain("color: red;");
    expect(mixed).toContain("font-weight: bold;");
    expect(mixed).not.toContain("background:");
    expect(mixed).not.toContain("gone.png");
  });
});

describe("server/serving/http-policy parseByteRange", () => {
  it("parses standard, clamped, open-ended, and suffix ranges and classifies invalid/unsatisfiable cases", () => {
    expect(parseByteRange("bytes=0-1", 10)).toEqual({ start: 0, end: 2 });
    expect(parseByteRange("  bytes=2-6  ", 10)).toEqual({ start: 2, end: 7 });
    expect(parseByteRange("bytes=8-99", 10)).toEqual({ start: 8, end: 10 });
    expect(parseByteRange("bytes=0-", 10)).toEqual({ start: 0, end: 10 });
    expect(parseByteRange("bytes=4-", 10)).toEqual({ start: 4, end: 10 });
    expect(parseByteRange("bytes=-5", 10)).toEqual({ start: 5, end: 10 });
    expect(parseByteRange("bytes=-99", 10)).toEqual({ start: 0, end: 10 });

    // Out-of-bounds, reversed, zero-suffix, and ranges on empty resources are unsatisfiable (416).
    expect(parseByteRange("bytes=10-", 10)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=10-12", 10)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=6-2", 10)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=-0", 10)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=0-0", 0)).toBe("unsatisfiable");
    expect(parseByteRange("bytes=-1", 0)).toBe("unsatisfiable");

    // Absent, malformed, non-byte, and multi-range headers fall back to 200 whole response.
    expect(parseByteRange(undefined, 10)).toBeUndefined();
    expect(parseByteRange(null, 10)).toBeUndefined();
    expect(parseByteRange("", 10)).toBeUndefined();
    expect(parseByteRange("bytes=-", 10)).toBeUndefined();
    expect(parseByteRange("bytes=-", 0)).toBeUndefined();
    expect(parseByteRange("items=0-4", 10)).toBeUndefined();
    expect(parseByteRange("bytes=0-1, 4-5", 10)).toBeUndefined();
    expect(parseByteRange("bytes=abc-def", 10)).toBeUndefined();
  });
});

it.layer(servingWorkspaceLayer({ prefix: "leaf-serving-unit-" }), {
  excludeTestServices: true,
  buildPerTest: true,
})("server/serving units (live clock)", (it) => {
  it.effect(
    "refuses a write the browser gave up on, and takes words sent and unanswered",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const pageDir = at("p");
        yield* cmdInit(pageDir, { selected: [] });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          '<!doctype html><html><head><title>D</title></head><body><main><p id="p1">Hi</p></main></body></html>',
        );
        yield* activateSource(pageDir);

        yield* writeDraft(pageDir, {
          context: "comment:p1",
          expect: [],
          record: { attempt: "sent_attempt_00001", text: "Will send" },
        });
        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "comment",
            author: "user",
            attempt: "sent_attempt_00001",
            revision: 1,
            anchor: { element: "p1", quote: "Hi" },
            text: "Will send",
          }),
        );
        // A write the browser gave up on is refused once a later one has named it,
        // though the draft they were for has been sent since
        const settled = yield* writeDraft(pageDir, {
          context: "comment:p1",
          expect: [],
          unanswered: ["given_up"],
          record: { attempt: "sent_attempt_00001", text: "Will send" },
        });
        expect(settled.record).toBeNull();
        const late = yield* writeDraft(pageDir, {
          context: "comment:p1",
          expect: [],
          record: { attempt: "given_up", text: "Will s" },
        });
        expect(late).toMatchObject({ written: false, settled: true, record: null });

        // So is one that carried the reply a refusal gave back with its comment
        const withReply = (attempt: string, unanswered: string[] = []) =>
          writeDraft(pageDir, {
            context: "comment:p1",
            expect: [],
            unanswered,
            record: { attempt, text: attempt, held: "A reply", heldAttempt: "reply" },
          });
        yield* withReply("replacement", ["given_up_with_reply"]);
        yield* writeDraft(pageDir, {
          context: "comment:p1",
          expect: ["replacement"],
          record: { attempt: "replacement", settled: true, heldAttempt: "reply" },
        });
        expect(yield* withReply("given_up_with_reply")).toMatchObject({
          written: false,
          record: null,
        });

        // Words sent and still unanswered, which later saves only replace, can come back
        const save = (attempt: string, expected: string[], unanswered: string[] = []) =>
          writeDraft(pageDir, {
            context: "comment:p1",
            expect: expected,
            unanswered,
            record: { attempt, text: attempt },
          });
        yield* save("sent", []);
        yield* save("next", ["sent"]);
        yield* save("next, longer", ["sent"], ["next"]);
        expect(yield* save("sent", ["next, longer"])).toMatchObject({
          written: true,
          record: { text: "sent" },
        });
      }),
  );

  it.effect(
    "deduplicates findings by (code, place) and appends only untold render events + observation",
    () =>
      Effect.gen(function* () {
        const prior = {
          page: "/p",
          digest: "sha256:old",
          data: null,
          findings: [
            {
              code: "horizontal-overflow",
              severity: "error",
              at: "#box",
              values: { px: 12 },
              text: "overflows",
            },
          ],
          visuals: {},
        };
        const filtered = untold(prior, [
          {
            code: "horizontal-overflow",
            severity: "error",
            at: "#box",
            values: { px: 24 },
            text: "overflows differently",
          },
          {
            code: "clipped-text",
            severity: "error",
            at: "#title",
            values: { ratio: 0.5 },
            text: "clipped",
          },
        ]);
        expect(filtered).toHaveLength(1);
        expect(filtered[0]).toEqual({
          code: "clipped-text",
          severity: "error",
          at: "#title",
          text: "clipped",
        });

        const wakes = yield* Ref.make<Array<string>>([]);
        const draw = Effect.succeed({
          outcome: "read" as const,
          dataVersion: "dv-0",
          findings: [
            {
              code: "layout-fault",
              severity: "error",
              at: "#p1",
              values: { px: 8 },
              text: "Element overflows viewport",
            },
          ],
          visuals: {},
          findingCodes: ["layout-fault"],
        });
        const wakeLayer = noopWakeLayer({
          wakePage: (_dir, ev) =>
            Ref.update(wakes, (list) => [...list, `${ev.kind}:${ev.id}`]),
        });

        const { at, fs, path: pathService } = yield* Workspace;
        const pageDir = at("p");
        yield* cmdInit(pageDir, { selected: [] });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          '<!doctype html><html><head><title>H</title></head><body><main><p id="p1">Hi</p></main></body></html>',
        );
        yield* activateSource(pageDir);

        // First readAndTell appends a `render` event and records render-reading + observation
        yield* readAndTell(pageDir, draw).pipe(Effect.provide(wakeLayer));
        const events1 = yield* readEvents(pageDir);
        const renderEvents1 = events1.filter((e) => e.kind === "render");
        expect(renderEvents1).toHaveLength(1);
        const storedReading = yield* readRenderReading(pageDir);
        expect(storedReading).not.toBeNull();
        const obs = yield* readObservations(pageDir, {
          types: ["render_pass"],
        });
        expect(obs).toHaveLength(1);

        // Second readAndTell on the same digest is a no-op
        yield* readAndTell(pageDir, draw).pipe(Effect.provide(wakeLayer));
        const events2 = yield* readEvents(pageDir);
        expect(events2.filter((e) => e.kind === "render")).toHaveLength(1);
      }),
  );

  it.effect(
    "reads a handed-over page in a child process, and notes a child that never ran",
    () =>
      Effect.gen(function* () {
        const { at, env, fs, path: pathService } = yield* Workspace;
        const handedOver = Layer.mock(Presence, {
          claimantReading: () =>
            Effect.succeed([
              { session_alive: true } as PagePresence,
              { running: false } as Turn,
            ] as const),
        });
        const noChild = Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {
          spawn: () =>
            Effect.fail(
              PlatformError.systemError({
                _tag: "NotFound",
                module: "ChildProcess",
                method: "spawn",
              }),
            ),
        });
        const pageDir = at("p");
        yield* cmdInit(pageDir, { selected: [] });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          '<!doctype html><html><head><title>H</title></head><body><main><p id="p1">Hi</p></main></body></html>',
        );
        const look = startHandoffPass({ pageDir, quietMs: 0 }).pipe(
          Effect.flatMap((pass) => pass.look),
          Effect.provide(handedOver),
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromEnvRecord({ ...env, LEAF_RENDER_PASS: "off" }).pipe(
              ConfigProvider.orElse(ConfigProvider.fromEnv()),
            ),
          ),
        );
        yield* look.pipe(Effect.provide(noChild));
        yield* look;
        const outcomes = (yield* readObservations(pageDir, {
          types: ["render_pass"],
        })).map((pass) => pass["outcome"]);
        expect(outcomes).toEqual(["failed", "read"]);
      }),
    { tags: ["integration"], timeout: 60_000 },
  );

  it.effect(
    "publishes page listings, verifies server.lock for neighbors, cleans dead listings, and detects service stop/replace",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const fileLock = yield* FileLock;
        const pageA = at("page-a");
        const pageB = at("page-b");
        yield* cmdInit(pageA, { selected: [] });
        yield* cmdInit(pageB, { selected: [] });
        const canonA = yield* canonicalPath(pageA);
        const canonB = yield* canonicalPath(pageB);

        // Hold server.lock on pageA with matching serverId
        const leaseA = yield* fileLock.acquire(pathService.join(canonA, SERVER_LOCK));
        yield* writeLeaseFd(leaseA.fd, "srv-A");

        const parked = yield* startSteppedListingPublisher({
          pageDir: canonA,
          serverId: "srv-A",
          url: "http://127.0.0.1:12345/abcd/?t=tok",
          readListing: Effect.succeed({
            listing: {
              title: "Alpha Page",
              claim_session: null,
              session_name: null,
              session_cwd: null,
              turn: null,
              agent: "Agent",
              opened: true,
              activity: {
                presence: "away",
                state: "idle",
                reason: null,
                intervention: null,
                detail: "",
                doing: null,
                step: null,
                counts: {
                  running: 0,
                  waiting: 0,
                  stalled: 0,
                  undelivered: 0,
                },
                ts: null,
                next_transition_at: null,
              },
              questions: [],
              threads: { open: 0, unread: 0 },
              unread_threads: [],
            },
          }),
        });

        const listingFileA = yield* pageListingPath(canonA);
        yield* Queue.take(parked);
        expect(yield* fs.exists(listingFileA)).toBe(true);

        // From pageB, pageA appears as a live neighbor!
        const presence = yield* Presence;
        const neighbors = yield* presence.otherPages(canonB);
        expect(neighbors.some((n) => n["title"] === "Alpha Page")).toBe(true);
        expect(neighbors.every((n) => !("page" in n) && !("server_id" in n))).toBe(
          true,
        );
        expect(pagesFingerprint(neighbors)).toMatch(/^[0-9a-f]{16}$/);

        // Lifetime supervision exits cleanly when service.json changes serverId
        const pageServices = yield* PageServices;
        yield* pageServices.writeService(canonB, {
          host: "127.0.0.1",
          bind: "127.0.0.1",
          port: 9999,
          enabled: true,
          lifetime: "persistent",
          runtime: {},
          serverId: "srv-B-old",
        });
        const reason = yield* watchServiceLifetime(canonB, "srv-B-live", {
          pollMs: 10,
        });
        expect(reason).toBe("replaced");
        const serviceAfter = yield* pageServices.readService(canonB);
        expect(serviceAfter?.serverId).toBe("srv-B-old");

        // Inference.generateForPage fails cleanly with InferenceError on an unclaimed page
        const llmFail = yield* Inference.pipe(
          Effect.flatMap((inf) =>
            inf.generateForPage(canonB, { input: "hi", schema: { type: "object" } }),
          ),
          Effect.result,
        );
        expect(llmFail._tag).toBe("Failure");
        if (llmFail._tag === "Failure") {
          expect(llmFail.failure).toBeInstanceOf(InferenceError);
          expect(llmFail.failure.status).toBe(503);
        }

        // #11434 parity: noKeyHtml renders inline SVG + button.firstElementChild + say("copy", "Copy code")
        const keyPage = noKeyHtml({
          linkCommand: "leaf server link http://127.0.0.1:8000",
        });
        expect(keyPage).toContain(
          "<button type=button><svg viewBox='0 0 16 16' aria-hidden=true></svg></button></pre>",
        );
        expect(keyPage).toContain("const icon = button.firstElementChild;");
        expect(keyPage).toContain('say("copy", "Copy code");');
        expect(keyPage).not.toContain("showAction");
      }),
  );

  it.effect(
    "judges a wake again when the session comes back as the page is being listed",
    () =>
      Effect.gen(function* () {
        const { at, dir } = yield* Workspace;
        const judgedBack = yield* Deferred.make<void>();
        const wakeLayer = noopWakeLayer({
          wakeInterrupted: (_pageDir, live) =>
            live.session_alive === true
              ? Deferred.succeed(judgedBack, undefined).pipe(Effect.asVoid)
              : Effect.void,
          titleUntitledThreads: () => Effect.succeed(true),
        });
        const home = yield* StateHome;
        const sessions = yield* Sessions;
        yield* cmdInit(at("page"), { selected: [] });
        const pageDir = yield* canonicalPath(at("page"));
        const left = yield* sessions.ensure("back", {
          kind: "pid",
          pid: DEAD_PID,
        });
        yield* PAGE_CLAIM.write(home.claimPath(pageDir), {
          page: pageDir,
          ts: yield* DateTime.now,
          id: "back",
          generation: left.generation,
          acquisition: "a1",
          harness: "claude-code",
          agent: "Claude",
          cwd: dir,
        });
        const moved = yield* Deferred.make<void>();
        const source = yield* makeLivePageSource(pageDir);
        yield* startListingPublisher({
          pageDir,
          serverId: "srv",
          url: "http://127.0.0.1:12345/abcd/",
          readListing: sessions
            .takeUp(left, { kind: "pid", pid: process.pid })
            .pipe(
              Effect.andThen(source.pageListing),
              Effect.ensuring(Deferred.succeed(moved, undefined)),
            ),
          onFileChange: Effect.succeed(Stream.fromEffect(Deferred.await(moved))),
        }).pipe(Effect.provide(wakeLayer));
        yield* Deferred.await(judgedBack);
      }),
  );

  it.effect(
    "records why a wake failed once while the cause stays, whatever finds nothing to do between",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const unread = Effect.fail(
          new RefusedError({ reason: "the log can't be read" }),
        );
        let looks = 0;
        const broken = Layer.effect(
          Wake,
          Effect.map(Wake, (wake) =>
            Wake.of({
              ...wake,
              wakePage: () => unread,
              wakeInterrupted: () =>
                Effect.suspend(() =>
                  (looks += 1) === 1 ? unread : Effect.succeed(false),
                ),
            }),
          ),
        );
        const notifierLayer = Layer.fresh(WakeNotifier.liveLayer).pipe(
          Layer.provide(broken),
        );

        const pageDir = at("page");
        yield* cmdInit(pageDir, { selected: [] });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Untold</title></head><body><main><p>Hello</p></main></body></html>",
        );
        yield* activateSource(pageDir);
        const live = yield* (yield* Presence).liveFacts(pageDir, null);
        const { record } = yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Still there?",
          }),
        );
        yield* Effect.gen(function* () {
          const notifier = yield* WakeNotifier;
          for (let look = 0; look < 2; look += 1) {
            yield* notifier.wakeInterrupted(pageDir, live);
            yield* notifier.wakePage(pageDir, record);
          }
        }).pipe(Effect.provide(notifierLayer));
        const failures = (yield* readObservations(pageDir)).filter(
          (each) => each["type"] === "wake_failed",
        );
        expect(failures).toHaveLength(1);
        expect(failures[0]!["detail"]).toContain("the log can't be read");
      }),
  );

  it.effect(
    "tears down the news broadcaster on last unsubscribe and re-acquires cleanly",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const pageDir = at("page");
        yield* cmdInit(pageDir, { selected: [] });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Sub</title></head><body><main><p>Hi</p></main></body></html>",
        );
        yield* activateSource(pageDir);

        const source = yield* makeLivePageSource(pageDir);
        const draftsOf = (frame: StreamFrame) =>
          (
            JSON.parse(frame.data) as {
              readonly drafts: { readonly store: string; readonly version: number };
            }
          ).drafts;

        const waitForDrafts = (
          received: Queue.Dequeue<StreamFrame>,
          expected: { readonly store: string; readonly version: number },
        ) =>
          Effect.gen(function* () {
            while (true) {
              const drafts = draftsOf(yield* Queue.take(received));
              if (
                drafts.store === expected.store &&
                drafts.version === expected.version
              ) {
                return;
              }
            }
          });

        // Subscriber 1 connects, sees initial news + pushed draft, then closes.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const received = yield* Queue.unbounded<StreamFrame>();
            yield* source
              .subscribeStream({ includePages: false, isSample: false })
              .pipe(
                Stream.runForEach((frame) => Queue.offer(received, frame)),
                Effect.forkScoped,
              );
            expect((yield* Queue.take(received)).event).toBe("freshness");
            yield* source.notifyDrafts({ store: "s1", version: 1 });
            yield* waitForDrafts(received, { store: "s1", version: 1 });
          }),
        );

        // While idle, notifyDrafts updates the ref cheaply without any running pump or watch,
        // and the next subscriber still refreshes from disk and re-acquires cleanly.
        yield* source.notifyDrafts({ store: "s1", version: 99 });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const received = yield* Queue.unbounded<StreamFrame>();
            yield* source
              .subscribeStream({ includePages: false, isSample: false })
              .pipe(
                Stream.runForEach((frame) => Queue.offer(received, frame)),
                Effect.forkScoped,
              );
            expect(draftsOf(yield* Queue.take(received)).store).not.toBe("s1");
            yield* source.notifyDrafts({ store: "s2", version: 5 });
            yield* waitForDrafts(received, { store: "s2", version: 5 });
          }),
        );
      }),
  );

  it.effect(
    "fires acceptEvent onAppended immediately after commit, before wakePage and nameAdmittedThread",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const order: Array<string> = [];
        const wakeLayer = noopWakeLayer({
          wakePage: () =>
            Effect.sync(() => {
              order.push("wakePage");
            }),
          nameAdmittedThread: () =>
            Effect.sync(() => {
              order.push("nameAdmittedThread");
            }),
        });
        const pageDir = at("page");
        yield* cmdInit(pageDir, {});
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Ord</title></head><body><main><p id='p'>Hello</p></main></body></html>",
        );
        yield* activateSource(pageDir);

        const payload = {
          kind: "comment",
          revision: 1,
          anchor: { element: "p", quote: "Hello" },
          text: "Notify first",
          attempt: "att_notify_order_1",
        };
        const [status, answer] = yield* acceptEvent(pageDir, payload, {
          onAppended: Effect.sync(() => {
            order.push("onAppended");
          }),
        }).pipe(Effect.provide(wakeLayer));
        expect(status).toBe(200);
        expect(answer.ok).toBe(true);
        expect(order).toEqual(["onAppended", "wakePage", "nameAdmittedThread"]);

        // Idempotent retry does not re-fire onAppended or wakePage.
        order.length = 0;
        const [replayStatus, replayAnswer] = yield* acceptEvent(pageDir, payload, {
          onAppended: Effect.sync(() => {
            order.push("onAppended");
          }),
        }).pipe(Effect.provide(wakeLayer));
        expect(replayStatus).toBe(200);
        expect(replayAnswer.ok).toBe(true);
        expect(order).toEqual([]);
      }),
  );

  it.effect(
    "handOn sends answers through injected HttpClient with Leaf-Page scope and query",
    () =>
      Effect.gen(function* () {
        const seen: Array<{
          url: string;
          leafPage: string | undefined;
          body: unknown;
        }> = [];
        const client = HttpClient.make((request, url) => {
          const rawBody =
            request.body._tag === "Uint8Array"
              ? JSON.parse(new TextDecoder().decode(request.body.body))
              : undefined;
          seen.push({
            url: url.href,
            leafPage: request.headers["leaf-page"],
            body: rawBody,
          });
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({ ok: true }, { status: 201 }),
            ),
          );
        });
        const result = yield* handOn(
          {
            url: "http://127.0.0.1:4321/abc123/?t=tok",
            page_key: "deadbeef1234567890",
          },
          { question: "q1", choice: "yes", reading: "r1" },
        ).pipe(Effect.provideService(HttpClient.HttpClient, client));

        expect(result).toEqual({ status: 201, body: { ok: true } });
        expect(seen).toEqual([
          {
            url: "http://127.0.0.1:4321/abc123/api/answer?t=tok",
            leafPage: "deadbeef12345678/",
            body: { question: "q1", choice: "yes", reading: "r1" },
          },
        ]);
      }),
  );

  it.effect(
    "cleans up the sample temp directory when canonicalPath fails after creation",
    () =>
      Effect.gen(function* () {
        const { dir: parentDir, fs: realFs } = yield* Workspace;
        let createdDir: string | undefined;
        const failingFsLayer = Layer.succeed(
          FileSystem.FileSystem,
          FileSystem.make({
            ...realFs,
            makeTempDirectoryScoped: (opts) =>
              realFs.makeTempDirectoryScoped(opts).pipe(
                Effect.tap((dir) =>
                  Effect.sync(() => {
                    createdDir = dir;
                  }),
                ),
              ),
            realPath: (target) =>
              target === createdDir
                ? Effect.fail(
                    PlatformError.systemError({
                      _tag: "PermissionDenied",
                      module: "FileSystem",
                      method: "realPath",
                      pathOrDescriptor: target,
                    }),
                  )
                : realFs.realPath(target),
          }),
        );

        const registry = yield* makeSampleRegistry(() =>
          Effect.succeed(undefined as never),
        );
        const outcome = yield* registry
          .create({
            parentDir,
            executing: {
              document: parseSourceDocument(
                "<!doctype html><html><body></body></html>",
              ),
              registry: {} as never,
              artifact: { resources: new Map(), packages: [] } as never,
              packageCopies: new Map(),
            } as never,
            events: [],
            data: { version: "empty", sources: {} },
            source: "<!doctype html><html><body><p>Sample</p></body></html>",
            assetRoot: null,
          })
          .pipe(Effect.provide(failingFsLayer), Effect.result);

        expect(outcome._tag).toBe("Failure");
        expect(createdDir).toBeDefined();
        expect(yield* realFs.exists(createdDir!)).toBe(false);
      }),
  );

  it.effect(
    "drains the request stream to EOF before returning 413 when Content-Length exceeds MaxBodySize",
    () =>
      Effect.gen(function* () {
        const eventPost = makeOversizedRequest();
        const eventOutcome = yield* readJsonObject.pipe(
          Effect.provideService(HttpServerRequest.HttpServerRequest, eventPost.request),
          Effect.provideService(HttpServerRequest.MaxBodySize, MAX_BODY_SIZE),
          Effect.result,
        );
        expect(eventOutcome).toEqual(
          Result.fail({ status: 413, message: BODY_TOO_LARGE }),
        );
        expect(eventPost.state()).toEqual({
          chunksSent: eventPost.totalChunks,
          drained: true,
        });

        const typedPost = makeOversizedRequest();
        const typedOutcome = yield* decodeJsonSchema(
          Schema.Struct({ ok: Schema.Boolean }),
          "invalid",
        ).pipe(
          Effect.provideService(HttpServerRequest.HttpServerRequest, typedPost.request),
          Effect.provideService(HttpServerRequest.MaxBodySize, MAX_BODY_SIZE),
          Effect.result,
        );
        expect(typedOutcome._tag).toBe("Failure");
        if (typedOutcome._tag === "Failure") {
          expect(typedOutcome.failure.status).toBe(413);
          expect(typedOutcome.failure.headers["connection"]).toBe("close");
        }
        expect(typedPost.state()).toEqual({
          chunksSent: typedPost.totalChunks,
          drained: true,
        });
      }),
  );
});

it.layer(servingWorkspaceLayer({ prefix: "leaf-serving-clock-" }), {
  buildPerTest: true,
})("server/serving units (TestClock)", (it) => {
  it.effect(
    "ages a page listing at its canonical deadline without quiet refolds and regenerates after cache loss",
    () =>
      Effect.gen(function* () {
        const { at, fs } = yield* Workspace;
        const startEpoch =
          DateTime.makeUnsafe("2026-12-24T12:00:00Z").epochMilliseconds;
        yield* TestClock.setTime(startEpoch);
        const pageDir = at("page");
        yield* cmdInit(pageDir, { selected: [] });
        const canon = yield* canonicalPath(pageDir);

        const startMs = yield* Clock.currentTimeMillis;
        const deadlineMs = startMs + 5000;
        const deadlineIso = DateTime.formatIso(DateTime.makeUnsafe(deadlineMs));
        let folds = 0;

        const parked = yield* startSteppedListingPublisher({
          pageDir: canon,
          serverId: "clock-server",
          url: "http://127.0.0.1:12345/abcd/?t=tok",
          onFileChange: Effect.succeed(Stream.never),
          readListing: Effect.gen(function* () {
            folds += 1;
            const nowMs = yield* Clock.currentTimeMillis;
            const running = nowMs < deadlineMs;
            return {
              listing: {
                title: "Aging",
                claim_session: "s1",
                session_name: null,
                session_cwd: null,
                turn: null,
                agent: "Agent",
                opened: true,
                activity: running
                  ? {
                      presence: "here" as const,
                      state: "running" as const,
                      reason: null,
                      intervention: null,
                      detail: "measuring",
                      doing: null,
                      step: null,
                      counts: { running: 1, waiting: 0, stalled: 0, undelivered: 0 },
                      ts: null,
                      next_transition_at: deadlineIso,
                    }
                  : {
                      presence: "here" as const,
                      state: "waiting" as const,
                      reason: null,
                      intervention: null,
                      detail: "",
                      doing: null,
                      step: null,
                      counts: { running: 0, waiting: 1, stalled: 0, undelivered: 0 },
                      ts: null,
                      next_transition_at: null,
                    },
                questions: [],
                threads: { open: 0, unread: 0 },
                unread_threads: [],
              },
            };
          }),
        });

        const listingPath = yield* pageListingPath(canon);
        yield* Queue.take(parked);
        const initial = JSON.parse(yield* fs.readFileString(listingPath)) as {
          activity: {
            presence: string;
            state: string;
            reason: string | null;
            next_transition_at: string | null;
          };
        };
        expect(initial.activity.state).toBe("running");
        expect(initial.activity.next_transition_at).toBe(deadlineIso);
        expect(folds).toBe(1);

        // Crossing the canonical deadline ages the listing immediately without any file
        // edit, though with no turn open the next look is otherwise further off.
        yield* TestClock.adjust(Duration.seconds(5));
        yield* Queue.take(parked);
        const aged = JSON.parse(
          yield* fs.readFileString(listingPath),
        ) as typeof initial;
        expect([
          aged.activity.presence,
          aged.activity.state,
          aged.activity.reason,
          aged.activity.next_transition_at,
        ]).toEqual(["here", "waiting", null, null]);
        expect(folds).toBe(2);

        // Quiet tick after aging performs no refold.
        yield* TestClock.adjust(IDLE_LOOK_INTERVAL);
        yield* Queue.take(parked);
        expect(folds).toBe(2);

        // Deleting the listing file regenerates the identical listing on the next tick.
        yield* fs.remove(listingPath);
        yield* TestClock.adjust(IDLE_LOOK_INTERVAL);
        yield* Queue.take(parked);
        expect(JSON.parse(yield* fs.readFileString(listingPath))).toEqual(aged);
        expect(folds).toBe(3);
      }),
  );

  it.effect(
    "names a page's threads once its session can, though no file of the page changed",
    () =>
      Effect.gen(function* () {
        const { at, dir } = yield* Workspace;
        const named = yield* Deferred.make<void>();
        let asked = 0;
        const wakeLayer = noopWakeLayer({
          titleUntitledThreads: () =>
            Effect.suspend(() => {
              asked += 1;
              return asked < 3
                ? Effect.succeed(false)
                : Deferred.succeed(named, undefined).pipe(Effect.as(true));
            }),
        });
        const home = yield* StateHome;
        yield* cmdInit(at("page"), { selected: [] });
        const pageDir = yield* canonicalPath(at("page"));
        yield* PAGE_CLAIM.write(home.claimPath(pageDir), {
          page: pageDir,
          ts: yield* DateTime.now,
          id: "naming",
          generation: "g1",
          acquisition: "a1",
          harness: "claude-code",
          agent: "Claude",
          cwd: dir,
        });
        const source = yield* makeLivePageSource(pageDir);
        const parked = yield* startSteppedListingPublisher({
          pageDir,
          serverId: "srv",
          url: "http://127.0.0.1:12345/abcd/",
          readListing: source.pageListing,
          onFileChange: Effect.succeed(Stream.never),
        }).pipe(Effect.provide(wakeLayer));
        yield* Queue.take(parked);
        yield* TestClock.adjust(IDLE_LOOK_INTERVAL);
        yield* Queue.take(parked);
        yield* TestClock.adjust(IDLE_LOOK_INTERVAL);
        yield* Deferred.await(named);
      }),
  );

  it.effect(
    "sends a failed wake again once its retry is due, though no file of the page changed",
    () =>
      Effect.gen(function* () {
        const { at } = yield* Workspace;
        const sentAgain = yield* Deferred.make<void>();
        let sent = 0;
        const wakeLayer = noopWakeLayer({
          wakeInterrupted: () =>
            Effect.suspend(() => {
              sent += 1;
              return sent === 2
                ? Deferred.succeed(sentAgain, undefined).pipe(Effect.asVoid)
                : Effect.void;
            }),
          // The harness tells of the failure once the look that sent the wake is over.
          wakeRetryAt: () => Effect.sync(() => (sent === 0 ? null : 0)),
          titleUntitledThreads: () => Effect.succeed(true),
        });
        yield* TestClock.setTime(
          DateTime.makeUnsafe("2026-12-24T12:00:00Z").epochMilliseconds,
        );
        yield* cmdInit(at("page"), { selected: [] });
        const pageDir = yield* canonicalPath(at("page"));
        const source = yield* makeLivePageSource(pageDir);
        const parked = yield* startSteppedListingPublisher({
          pageDir,
          serverId: "srv",
          url: "http://127.0.0.1:12345/abcd/",
          readListing: source.pageListing,
          onFileChange: Effect.succeed(Stream.never),
        }).pipe(Effect.provide(wakeLayer));
        yield* Queue.take(parked);
        yield* TestClock.adjust(IDLE_LOOK_INTERVAL);
        yield* Deferred.await(sentAgain);
      }),
  );

  it.effect("lists a page as opened once a browser has shown it", () =>
    Effect.gen(function* () {
      const { fs } = yield* Workspace;
      const pageDir = yield* commentedPage(0);
      const source = yield* makeLivePageSource(pageDir);
      const parked = yield* startSteppedListingPublisher({
        pageDir,
        serverId: "srv",
        url: "http://127.0.0.1:12345/abcd/",
        readListing: source.pageListing,
        onFileChange: Effect.succeed(Stream.never),
      }).pipe(Effect.provide(quietWake));
      const listed = Effect.gen(function* () {
        yield* Queue.take(parked);
        const file = yield* pageListingPath(pageDir);
        return JSON.parse(yield* fs.readFileString(file)).opened as boolean;
      });
      expect(yield* listed).toBe(false);
      yield* observeReader(pageDir, {
        viewport: { width: 1280, height: 800 },
        color_scheme: "light",
        user_agent: "Test/1.0",
      });
      yield* TestClock.adjust(Duration.seconds(2));
      expect(yield* listed).toBe(true);
    }),
  );

  it.effect(
    "lists a comment as undelivered once two minutes pass, though only the clock moved",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(
          DateTime.makeUnsafe("2026-12-24T12:00:00Z").epochMilliseconds,
        );
        const pageDir = yield* commentedPage(115_000);
        const source = yield* makeLivePageSource(pageDir);
        yield* source.stateFor(undefined);
        const parked = yield* startSteppedListingPublisher({
          pageDir,
          serverId: "srv",
          url: "http://127.0.0.1:12345/abcd/",
          readListing: source.pageListing,
          onFileChange: Effect.succeed(Stream.never),
        }).pipe(Effect.provide(quietWake));
        let untilLook = yield* Queue.take(parked);
        const seen: Array<string | null> = [];
        for (let step = 0; step < 5; step++) {
          const listed = yield* listedActivity(pageDir);
          if (listed !== (seen.at(-1) ?? null)) seen.push(listed);
          if (seen.at(-1) === "stalled undelivered") break;
          yield* TestClock.adjust(untilLook);
          untilLook = yield* Queue.take(parked);
        }
        expect(seen).toEqual(["waiting null", "stalled undelivered"]);
      }),
  );

  it.effect(
    "looks less often once its session rests with nothing waiting, and hears it start work",
    () =>
      Effect.gen(function* () {
        const { at, dir } = yield* Workspace;
        const home = yield* StateHome;
        const sessions = yield* Sessions;
        const idle = Duration.toMillis(IDLE_LOOK_INTERVAL);
        const listed = Effect.fnUntraced(function* (pageDir: string) {
          const session = yield* sessions.ensure("s1", {
            kind: "pid",
            pid: process.pid,
          });
          yield* PAGE_CLAIM.write(home.claimPath(pageDir), {
            page: pageDir,
            ts: yield* DateTime.now,
            id: "s1",
            generation: session.generation,
            acquisition: "a1",
            harness: "claude-code",
            agent: "Claude",
            cwd: dir,
          });
          // Its watch runs on the real clock and the publisher's looks on the stepped one,
          // so a look that comes unstepped was heard.
          const source = yield* makeLivePageSource(pageDir).pipe(TestClock.withLive);
          const parked = yield* startSteppedListingPublisher({
            pageDir,
            serverId: "srv",
            url: "http://127.0.0.1:12345/abcd/",
            readListing: source.pageListing,
            onFileChange: source.watchChanges,
          }).pipe(Effect.provide(quietWake));
          return { nextLook: Effect.map(Queue.take(parked), Duration.toMillis) };
        });

        yield* sessions.promptTurn("s1");
        yield* cmdInit(at("quiet"), { selected: [] });
        const quiet = (yield* listed(yield* canonicalPath(at("quiet")))).nextLook;
        // An interruption of an open turn comes with no file to say so.
        expect(yield* quiet).toBeLessThan(idle);
        yield* sessions.closeTurn("s1");
        while ((yield* quiet) < idle);
        yield* sessions.promptTurn("s1");
        while ((yield* quiet) >= idle);

        // The app that would take a waiting comment may open with no file to say so.
        yield* sessions.closeTurn("s1");
        const waiting = (yield* listed(yield* commentedPage(0))).nextLook;
        expect(yield* waiting).toBeLessThan(idle);
        yield* TestClock.adjust(Duration.seconds(2));
        expect(yield* waiting).toBeLessThan(idle);
      }),
  );

  it.effect(
    "tells an open tab of a change its watch missed before an idle page would look",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const pageDir = at("page");
        yield* cmdInit(pageDir, { selected: [] });
        const source = yield* makeLivePageSource(pageDir).pipe(
          Effect.provideService(
            FileSystem.FileSystem,
            FileSystem.FileSystem.of({
              ...fs,
              watch: (_path, options) =>
                Stream.fromEffect(Effect.sync(() => options?.onReady?.())).pipe(
                  Stream.flatMap(() => Stream.never),
                ),
            }),
          ),
        );
        const frames = yield* Queue.unbounded<string>();
        yield* source.subscribeStream({ includePages: false, isSample: false }).pipe(
          Stream.runForEach((frame) => Queue.offer(frames, frame.data)),
          Effect.forkScoped,
        );
        const before = yield* Queue.take(frames);
        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), "<p>new");
        yield* TestClock.adjust(Duration.seconds(4));
        expect(yield* Queue.take(frames)).not.toBe(before);
      }),
  );

  it.effect("goes on listing a page after a defect in reading it", () =>
    Effect.gen(function* () {
      const pageDir = yield* commentedPage(0);
      const source = yield* makeLivePageSource(pageDir);
      let reads = 0;
      const parked = yield* startSteppedListingPublisher({
        pageDir,
        serverId: "srv",
        url: "http://127.0.0.1:12345/abcd/",
        readListing: Effect.suspend(() =>
          (reads += 1) === 1
            ? Effect.die(new Error("the fold broke"))
            : source.pageListing,
        ),
      }).pipe(Effect.provide(quietWake));
      yield* Queue.take(parked);
      yield* TestClock.adjust(Duration.seconds(2));
      yield* Queue.take(parked);
      expect(yield* listedActivity(pageDir)).not.toBeNull();
    }),
  );

  it.effect("reads an answer that keeps arriving, and gives up on a silent one", () =>
    Effect.gen(function* () {
      const { at, env } = yield* Workspace;
      const GRANT = { name: "reports", origin: "https://api.example.com" } as const;

      /** Fetch over a grant whose upstream sends a byte after each of `waits` seconds. */
      const readSlowly = (name: string, waits: ReadonlyArray<number>) =>
        Effect.gen(function* () {
          const pageDir = at(name);
          yield* cmdInit(pageDir, { selected: [] });
          const asHost = withEnv({ ...env, MADE_UP_KEY: "made-up" });
          yield* asHost(
            bindConnection(pageDir, GRANT.name, GRANT.origin, {
              credentialEnv: "MADE_UP_KEY",
            }),
          );
          const reads =
            yield* Queue.unbounded<ReadableStreamDefaultController<Uint8Array>>();
          const slowClient = HttpClient.make((request) => {
            const body = new ReadableStream<Uint8Array>(
              { pull: (upstream) => void Queue.offerUnsafe(reads, upstream) },
              { highWaterMark: 0 },
            );
            return Effect.succeed(
              HttpClientResponse.fromWeb(request, new Response(body)),
            );
          });
          const reading = yield* fetchConnection(pageDir, GRANT.name, {
            path: "/",
          }).pipe(
            Effect.provideService(ConnectionHttpClient, slowClient),
            asHost,
            Effect.result,
            Effect.forkChild,
          );
          for (const seconds of waits) {
            const upstream = yield* Queue.take(reads);
            yield* TestClock.adjust(`${seconds} seconds`);
            if (seconds >= 15) return yield* Fiber.join(reading);
            upstream.enqueue(new TextEncoder().encode("."));
          }
          (yield* Queue.take(reads)).close();
          return yield* Fiber.join(reading);
        });

      expect(yield* readSlowly("alive", [10, 10, 10])).toMatchObject({
        _tag: "Success",
        success: { status: 200, body: "..." },
      });
      expect(yield* readSlowly("silent", [10, 15])).toMatchObject({
        _tag: "Failure",
        failure: { reason: "The upstream HTTPS read failed.", status: 502 },
      });
    }),
  );
});

describe("server/serving/delivery modulepreloads", () => {
  it("composeDocument loads a served page's words first, and preloads nothing for an export", () => {
    const js = (code: string) =>
      ({
        data: new TextEncoder().encode(code),
        mime: "application/javascript",
      }) as const;
    const resources = new Map<string, { data: Uint8Array; mime: string }>([
      [
        "/leaf.js",
        js(
          'import "./runtime/bundle-a.js"; import "/vendor/effect-ui.js"; import("/vendor/lazy.js"); import "/widgets/lf-used.js"; import "./runtime/data.json";',
        ),
      ],
      ["/runtime/bundle-a.js", js('import "/vendor/effect-ui.js";')],
      ["/runtime/first-paint.js", js('import "./bundle-early.js";')],
      ["/runtime/bundle-early.js", js("export {};")],
      ["/runtime/data.json", { data: new Uint8Array(2), mime: "application/json" }],
      ["/vendor/effect-ui.js", js("export {};")],
      ["/vendor/lazy.js", js("export {};")],
      [
        "/runtime/annotations/annotation-overlay/index.js",
        js('import "/vendor/effect-ui.js";'),
      ],
      ["/widgets/lf-used.js", js("export {};")],
      ["/widgets/lf-hidden.js", js("export {};")],
      ["/registry.json", { data: new Uint8Array(2), mime: "application/json" }],
    ]);
    const registry = {
      $modules: {
        "lf-used": "widgets/lf-used.js",
        "lf-page": "page/widgets/lf-page.js",
        "lf-hidden": "widgets/lf-hidden.js",
      },
    };
    const render = (
      mode: "overlay" | "page",
      served?: { readonly pageRoot: string; readonly preloadModules: boolean },
    ) =>
      composeDocument({
        document: parseSourceDocument(
          `<!doctype html><html><head><title>t</title></head><body data-annotations="${mode}"><lf-used></lf-used><lf-page></lf-page><template><lf-hidden></lf-hidden></template></body></html>`,
        ),
        revision: 1,
        version: null,
        reloadDigest: "exec-1",
        resources,
        registry,
        delivery: {
          address: (ref) => `/rev${ref}`,
          runtime: "<script data-lf-runtime></script>",
          ...served,
        },
      });
    const served = { pageRoot: "/page", preloadModules: true };
    const overlayHtml = render("overlay", served);
    const preloads = [
      ...overlayHtml.matchAll(
        /<link rel="modulepreload" href="\/rev([^"]+)" fetchpriority="(\w+)"/g,
      ),
    ];
    expect(preloads.slice(0, 3).map(([, path, priority]) => [path, priority])).toEqual([
      ["/runtime/first-paint.js", "high"],
      ["/runtime/bundle-early.js", "high"],
      ["/leaf.js", "low"],
    ]);
    expect(overlayHtml).toContain(
      '<script type="module" src="/rev/runtime/first-paint.js"',
    );
    expect(overlayHtml).toContain('href="/rev/leaf.js"');
    expect(overlayHtml).toContain('href="/rev/runtime/bundle-a.js"');
    expect(overlayHtml).toContain('href="/rev/vendor/effect-ui.js"');
    expect(overlayHtml).toContain(
      'href="/rev/runtime/annotations/annotation-overlay/index.js"',
    );
    expect(overlayHtml).toContain('href="/rev/widgets/lf-used.js"');
    expect(overlayHtml).toContain('href="/rev/page/widgets/lf-page.js"');
    expect(overlayHtml).not.toContain('href="/rev/widgets/lf-page.js"');
    expect(overlayHtml).not.toContain("/rev/widgets/lf-hidden.js");
    expect(overlayHtml).not.toContain("/rev/vendor/lazy.js");
    expect(overlayHtml).not.toContain("/rev/runtime/data.json");
    expect(overlayHtml).toContain('["registry","/rev/registry.json"]');
    expect(overlayHtml.match(/vendor\/effect-ui\.js/g)).toHaveLength(1);

    const pageHtml = render("page", served);
    expect(pageHtml).not.toContain("annotation-overlay/index.js");

    // leaf.page's build writes the preloads of the documents it publishes.
    const publishedHtml = render("overlay", { ...served, preloadModules: false });
    expect(publishedHtml).not.toContain('rel="modulepreload"');
    expect(publishedHtml).toContain('["registry","/rev/registry.json"]');
    expect(publishedHtml).toContain("/rev/runtime/first-paint.js");

    const offlineHtml = render("overlay");
    expect(offlineHtml).not.toContain('rel="modulepreload"');
    expect(offlineHtml).not.toContain('"registry"');
    expect(offlineHtml).not.toContain("first-paint.js");
  });
});
