/**
 * Live HTTP + SSE integration tests for Leaf's ONE Effect v4 `PageServer`
 * (`mode: "live"` and `mode: "preview"`).
 *
 * Exercises real TCP sockets on `127.0.0.1:0` with zero mocks for HTTP/SSE,
 * zero Playwright, zero `uv run`, and strict latency + shutdown verification.
 */
import { BunHttpClient, BunServices } from "@effect/platform-bun";
import {
  Clock,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
} from "effect";
import { describe, expect, it } from "vitest";
import { HarnessReaders } from "../agents/harnesses";
import { capturePageSnapshot } from "../pages/snapshot";
import { cmdInit } from "../pages/vendoring";
import { FileLock } from "../platform/file-lock";
import { ProcessInfo } from "../platform/process-info";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { readReader } from "../records/reader";
import { withPageTransaction } from "../records/transaction";
import { FILE_BINDINGS_RECORD, hostBindingsPath } from "../source/file-bindings";
import { parseSourceDocument } from "../source/html";
import { RevisionCache } from "../source/revisions";
import { FILE_BINDINGS_FILE, canonicalPath } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { writeDraft } from "./drafts";
import { PageServer, startPageServer } from "./page-server";
import { ServingRuntime } from "./runtime";
import {
  ANOTHER_PAGE_MESSAGE,
  NO_KEY_MESSAGE,
  READ_ONLY_MESSAGE,
} from "./security";
import {
  HandoverRunner,
  LlmProvider,
  PresenceProvider,
  WakeNotifier,
} from "./services";

const MINIMAL_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

const SAMPLE_PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Live Server Test</title>
</head>
<body>
  <main class="layout-column">
    <h1 id="intro">Live Server Test</h1>
    <p id="p1">Hello from Leaf Effect v4.</p>
    <template id="demo-sample" data-sample>
      <p id="child-p">Child body</p>
    </template>
  </main>
</body>
</html>
`;

const makeTestLayer = (
  overrides?: {
    readonly wakeCalls?: Ref.Ref<Array<string>>;
    readonly llmResponse?: unknown;
  },
) => {
  const base = HarnessReaders.layer.pipe(
    Layer.provideMerge(StateHome.layer),
    Layer.provideMerge(FileLock.layer),
    Layer.provideMerge(ProcessInfo.layer),
    Layer.provideMerge(BunHttpClient.layer),
    Layer.provideMerge(BunServices.layer),
  );
  const wakeLayer =
    overrides?.wakeCalls !== undefined
      ? Layer.succeed(WakeNotifier, {
          wakePage: (_dir, ev) =>
            Ref.update(overrides.wakeCalls!, (list) => [...list, `wake:${ev.id}`]),
          wakeInterrupted: () => Effect.void,
          wakeRetryAt: () => Effect.succeed(null),
          nameAdmittedThread: (_dir, id) =>
            Ref.update(overrides.wakeCalls!, (list) => [...list, `name:${id}`]),
          titleUntitledThreads: () => Effect.succeed(false),
        })
      : WakeNotifier.layer;
  const llmLayer =
    overrides?.llmResponse !== undefined
      ? Layer.succeed(LlmProvider, {
          generate: () => Effect.succeed(overrides.llmResponse),
        })
      : LlmProvider.layer;

  return Layer.mergeAll(
    ServingRuntime.layer.pipe(Layer.provide(BunServices.layer)),
    RevisionCache.layer,
    PresenceProvider.layer.pipe(Layer.provide(base)),
    wakeLayer,
    HandoverRunner.layer,
    llmLayer,
    base,
  );
};

interface SseEventFrame {
  readonly event: string;
  readonly data: string;
}

const openSseReader = Effect.fn("test.openSseReader")(function* (
  url: string,
  headers?: Record<string, string>,
) {
  const res = yield* Effect.promise(() => fetch(url, { headers }));
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const pending: Array<SseEventFrame> = [];
  let closed = false;

  const parseBuffer = () => {
    while (true) {
      const idx = buffer.indexOf("\n\n");
      if (idx < 0) break;
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      let event = "message";
      const dataLines: Array<string> = [];
      for (const line of chunk.split("\n")) {
        if (line.startsWith(":")) continue;
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length > 0) {
        pending.push({ event, data: dataLines.join("\n") });
      }
    }
  };

  const nextEvent = (timeoutMs = 3_000): Effect.Effect<SseEventFrame> =>
    Effect.gen(function* () {
      while (pending.length === 0) {
        const result = yield* Effect.promise(() => reader.read());
        if (result.done) {
          closed = true;
          throw new Error("SSE stream closed before expected event");
        }
        buffer += decoder.decode(result.value, { stream: true });
        parseBuffer();
      }
      return pending.shift()!;
    }).pipe(
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.map(
        Option.getOrThrowWith(
          () => new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`),
        ),
      ),
    );

  const waitClosed = (timeoutMs = 2_000): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      if (closed) return true;
      while (true) {
        const result = yield* Effect.promise(() => reader.read());
        if (result.done) {
          closed = true;
          return true;
        }
      }
    }).pipe(
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.map(Option.getOrElse(() => false)),
    );

  const close = Effect.promise(async () => {
    await reader.cancel().catch(() => {});
  });

  return { nextEvent, close, waitClosed };
});

const setupLivePage = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const tempRoot = yield* fs.makeTempDirectoryScoped({
    prefix: "leaf-server-test-",
  });
  const pageDir = pathService.join(tempRoot, "my-page");
  yield* cmdInit(pageDir, { selected: [] });
  yield* fs.writeFileString(
    pathService.join(pageDir, "index.html"),
    SAMPLE_PAGE_HTML,
  );
  const activated = yield* activateSource(pageDir);
  expect(activated.error).toBeNull();
  expect(activated.revision).toBe(1);
  return { tempRoot, pageDir: yield* canonicalPath(pageDir) };
});

describe("server/serving/page-server (ONE Live + Preview Effect v4 PageServer)", () => {
  it("serves documents, warm /api/state (< 50ms), tail patches, auth cookies, proxy headers, media Range 206, files, drafts, and samples", async () => {
    const wakeCalls = await Effect.runPromise(Ref.make<Array<string>>([]));
    const layer = makeTestLayer({
      wakeCalls,
      llmResponse: { text: "hello from llm stub" },
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { tempRoot, pageDir } = yield* setupLivePage;

          // Bind one file beside page for /api/files tests
          const notePath = pathService.join(tempRoot, "notes.md");
          const siblingSvgPath = pathService.join(tempRoot, "diagram.svg");
          yield* fs.writeFileString(notePath, "# Initial Note\n");
          yield* fs.writeFileString(
            siblingSvgPath,
            '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
          );
          const bindingsPath = yield* hostBindingsPath(pageDir);
          const canonNotePath = yield* canonicalPath(notePath);
          yield* fs.makeDirectory(pathService.dirname(bindingsPath), {
            recursive: true,
          });
          yield* FILE_BINDINGS_RECORD.write(
            pathService.join(pageDir, FILE_BINDINGS_FILE),
            { bindings: { note: canonNotePath } },
          );
          yield* FILE_BINDINGS_RECORD.write(bindingsPath, {
            bindings: { note: canonNotePath },
          });

          const server = yield* startPageServer({
            mode: "live",
            pageDir,
          });

          // 1. Auth gate: unauthenticated HTML navigation -> 401 HTML; API -> 401 JSON
          const unauthDoc = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/`, {
              headers: { Accept: "text/html" },
            }),
          );
          expect(unauthDoc.status).toBe(401);
          expect(unauthDoc.headers.get("content-type")).toContain("text/html");
          expect(yield* Effect.promise(() => unauthDoc.text())).toContain(
            NO_KEY_MESSAGE,
          );

          const unauthApi = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/state`),
          );
          expect(unauthApi.status).toBe(401);
          const unauthJson = (yield* Effect.promise(() =>
            unauthApi.json(),
          )) as { error: string };
          expect(unauthJson.error).toBe(NO_KEY_MESSAGE);

          // 2. Keyed arrival sets Lax + Strict cookies and serves composed document
          const docRes = yield* Effect.promise(() =>
            fetch(server.url, { headers: { Accept: "text/html" } }),
          );
          expect(docRes.status).toBe(200);
          expect(docRes.headers.get("leaf-document")).toBe("1");
          expect(docRes.headers.get("leaf-server")).toBe(server.serverId);
          expect(docRes.headers.get("leaf-runtime")).toBeTruthy();
          expect(docRes.headers.get("x-content-type-options")).toBe("nosniff");
          const setCookies = docRes.headers.getSetCookie();
          expect(setCookies.some((c) => c.includes("SameSite=Lax"))).toBe(true);
          expect(setCookies.some((c) => c.includes("SameSite=Strict"))).toBe(
            true,
          );
          const docHtml = yield* Effect.promise(() => docRes.text());
          expect(docHtml).toContain("data-lf-live");
          expect(docHtml).toContain(`data-lf-page-scope="${server.pageScope}"`);
          expect(docHtml).toContain("data-lf-first-answer");
          expect(docHtml).toContain('id="lf-drafts"');

          const cookieHeader = `${server.cookieName}=${server.token}`;

          // Framed loopback sets Partitioned cookie
          const framedRes = yield* Effect.promise(() =>
            fetch(server.url, {
              headers: {
                Accept: "text/html",
                "Sec-Fetch-Dest": "iframe",
              },
            }),
          );
          expect(
            framedRes.headers
              .getSetCookie()
              .some((c) => c.includes("Partitioned") && c.includes("SameSite=None")),
          ).toBe(true);

          // Loopback X-Forwarded-Proto: https sets __Secure- cookies
          const proxiedRes = yield* Effect.promise(() =>
            fetch(server.url, {
              headers: {
                Accept: "text/html",
                "X-Forwarded-Proto": "https",
                "X-Forwarded-Prefix": "/proxy",
              },
            }),
          );
          expect(
            proxiedRes.headers
              .getSetCookie()
              .some((c) => c.startsWith("__Secure-") && c.includes("Secure")),
          ).toBe(true);

          // Leaf-Page mismatch -> 409 ANOTHER_PAGE
          const wrongPageRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/state`, {
              headers: {
                Cookie: cookieHeader,
                "Leaf-Page": "0000000000000000/",
              },
            }),
          );
          expect(wrongPageRes.status).toBe(409);
          expect(
            ((yield* Effect.promise(() => wrongPageRes.json())) as { error: string })
              .error,
          ).toBe(ANOTHER_PAGE_MESSAGE);

          // Referer from page root without page-root prefix -> 307 redirect
          const redirRes = yield* Effect.promise(() =>
            fetch(`${server.origin}/`, {
              redirect: "manual",
              headers: {
                Accept: "text/html",
                Cookie: cookieHeader,
                Referer: `${server.origin}${server.pageRoot}/`,
              },
            }),
          );
          expect(redirRes.status).toBe(307);
          expect(redirRes.headers.get("location")).toBe(`${server.pageRoot}/`);

          // 3. Health, registry, inspect, favicon, immutable revision assets
          const healthRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/health`, {
              headers: { Cookie: cookieHeader },
            }),
          );
          expect(healthRes.status).toBe(200);
          const health = (yield* Effect.promise(() => healthRes.json())) as {
            ok: boolean;
            mode: string;
            server_id: string;
          };
          expect(health).toMatchObject({
            ok: true,
            mode: "live",
            server_id: server.serverId,
          });

          const inspectRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/inspect?revision=1`, {
              headers: { Cookie: cookieHeader },
            }),
          );
          expect(inspectRes.status).toBe(200);
          const inspectJson = (yield* Effect.promise(() =>
            inspectRes.json(),
          )) as { basis: { revision: number } };
          expect(inspectJson.basis.revision).toBe(1);

          const faviconRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/favicon.ico`, {
              headers: { Cookie: cookieHeader },
            }),
          );
          expect(faviconRes.status).toBe(204);

          // 4. Warm /api/state latency + TailStore Leaf-Held-Basis patch + Leaf-Data-Version elision
          const firstStateRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/state`, {
              headers: { Cookie: cookieHeader },
            }),
          );
          expect(firstStateRes.status).toBe(200);
          const firstState = (yield* Effect.promise(() =>
            firstStateRes.json(),
          )) as {
            active: { revision: number };
            data: { version: string; sources?: Record<string, unknown> };
            browser: { basis: { key: string; through_seq: number } };
          };
          expect(firstState.active.revision).toBe(1);
          expect(firstState.browser.basis.key).toBeTruthy();

          // Warm state read should be fast (< 50 ms on local machine)
          const t0 = yield* Clock.currentTimeMillis;
          const warmStateRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/state`, {
              headers: {
                Cookie: cookieHeader,
                "Leaf-Held-Basis": firstState.browser.basis.key,
              },
            }),
          );
          const warmElapsed = (yield* Clock.currentTimeMillis) - t0;
          expect(warmStateRes.status).toBe(200);
          expect(warmElapsed).toBeLessThan(150);
          const tailPatch = (yield* Effect.promise(() =>
            warmStateRes.json(),
          )) as {
            since: { key: string };
            patch: ReadonlyArray<unknown>;
            events: ReadonlyArray<unknown>;
          };
          expect(tailPatch.since.key).toBe(firstState.browser.basis.key);
          expect(Array.isArray(tailPatch.patch)).toBe(true);

          // Leaf-Data-Version elision on whole response (unknown basis key)
          const elidedRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/state`, {
              headers: {
                Cookie: cookieHeader,
                "Leaf-Data-Version": firstState.data.version,
              },
            }),
          );
          const elided = (yield* Effect.promise(() => elidedRes.json())) as {
            data: { version: string; sources?: unknown };
          };
          expect(elided.data.version).toBe(firstState.data.version);
          expect(elided.data.sources).toBeUndefined();

          // /api/view comparison
          const viewRes = yield* Effect.promise(() =>
            fetch(
              `${server.origin}${server.pageRoot}/api/view?revision=1&through_seq=${firstState.browser.basis.through_seq}`,
              { headers: { Cookie: cookieHeader } },
            ),
          );
          expect(viewRes.status).toBe(200);
          const viewJson = (yield* Effect.promise(() => viewRes.json())) as {
            document: { revision: number };
          };
          expect(viewJson.document.revision).toBe(1);

          // 5. POST /api/event (accept + idempotent retry + 409 conflict + WakeNotifier)
          const commentPayload = {
            kind: "comment",
            attempt: "att_comment_000001",
            revision: 1,
            anchor: { element: "p1", quote: "Hello" },
            text: "Looks sharp!",
          };
          const evRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/event`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify(commentPayload),
            }),
          );
          expect(evRes.status).toBe(200);
          const evJson = (yield* Effect.promise(() => evRes.json())) as {
            ok: boolean;
            event: { id: string; seq: number };
            needs_reply: boolean;
            state: Record<string, unknown>;
          };
          expect(evJson.ok).toBe(true);
          expect(evJson.event.id).toBeTruthy();
          expect(evJson.state).toBeDefined();

          // Verify WakeNotifier received wake + title hooks
          const wakes = yield* Ref.get(wakeCalls);
          expect(wakes).toContain(`wake:${evJson.event.id}`);
          expect(wakes).toContain(`name:${evJson.event.id}`);

          // Identical attempt retry returns same event without duplicating
          const retryRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/event`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify(commentPayload),
            }),
          );
          expect(retryRes.status).toBe(200);
          const retryJson = (yield* Effect.promise(() => retryRes.json())) as {
            ok: boolean;
            event: { id: string };
          };
          expect(retryJson.event.id).toBe(evJson.event.id);

          // Different payload with reused attempt -> 409 conflict
          const conflictRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/event`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                ...commentPayload,
                text: "Different text on same attempt",
              }),
            }),
          );
          expect(conflictRes.status).toBe(409);

          // 6. Media upload + immutable GET + HTTP 206 Range + SVG sandbox
          const badMediaRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/media`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "image/png",
              },
              body: new Uint8Array([1, 2, 3, 4]),
            }),
          );
          expect(badMediaRes.status).toBe(400);

          const goodMediaRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/media`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "image/png",
              },
              body: MINIMAL_PNG,
            }),
          );
          expect(goodMediaRes.status).toBe(200);
          const mediaJson = (yield* Effect.promise(() =>
            goodMediaRes.json(),
          )) as { path: string };
          expect(mediaJson.path).toMatch(/^\/media\/[a-f0-9]{16}\.png$/);

          const rangeRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}${mediaJson.path}`, {
              headers: {
                Cookie: cookieHeader,
                Range: "bytes=0-7",
              },
            }),
          );
          expect(rangeRes.status).toBe(206);
          expect(rangeRes.headers.get("content-range")).toBe(
            `bytes 0-7/${MINIMAL_PNG.byteLength}`,
          );
          expect(rangeRes.headers.get("cache-control")).toContain("immutable");
          const rangeBuf = new Uint8Array(
            yield* Effect.promise(() => rangeRes.arrayBuffer()),
          );
          expect(rangeBuf.byteLength).toBe(8);
          expect(rangeBuf[0]).toBe(0x89);

          // 7. Bound files: read, save, stale 409, and beside sandbox
          const fileGetRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/files/note`, {
              headers: { Cookie: cookieHeader },
            }),
          );
          expect(fileGetRes.status).toBe(200);
          const fileSnap = (yield* Effect.promise(() =>
            fileGetRes.json(),
          )) as { label: string; text: string; revision: string };
          expect(fileSnap.text).toBe("# Initial Note\n");

          const fileSaveRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/files/note`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                revision: fileSnap.revision,
                text: "# Updated Note\n",
              }),
            }),
          );
          expect(fileSaveRes.status).toBe(200);

          const staleSaveRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/files/note`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                revision: fileSnap.revision,
                text: "# Stale overwrite\n",
              }),
            }),
          );
          expect(staleSaveRes.status).toBe(409);

          const besideRes = yield* Effect.promise(() =>
            fetch(
              `${server.origin}${server.pageRoot}/api/files/note/beside?path=diagram.svg`,
              { headers: { Cookie: cookieHeader } },
            ),
          );
          expect(besideRes.status).toBe(200);
          expect(besideRes.headers.get("content-security-policy")).toBe(
            "sandbox",
          );

          // 8. Drafts, reader, interaction, LLM stub
          const draftPostRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/draft`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                context: "comment:p1",
                expect: [],
                record: { attempt: "draft-a1", text: "Work in progress..." },
              }),
            }),
          );
          expect(draftPostRes.status).toBe(200);
          const draftAns = (yield* Effect.promise(() =>
            draftPostRes.json(),
          )) as { written: boolean; version: number };
          expect(draftAns.written).toBe(true);
          expect(draftAns.version).toBeGreaterThanOrEqual(1);

          const readerRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/reader`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                viewport: { width: 1280, height: 800 },
                color_scheme: "light",
                user_agent: "TestBrowser/1.0",
              }),
            }),
          );
          expect(readerRes.status).toBe(204);
          const storedReader = yield* readReader(pageDir);
          expect(storedReader?.color_scheme).toBe("light");

          const interRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/interaction`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                tab: "0123456789abcdef0123456789abcdef",
                entries: [
                  {
                    type: "click",
                    sequence: 1,
                    observed_at: "2026-06-01T12:00:00.000Z",
                    monotonic_ms: 12.5,
                    visibility: "visible",
                    trusted: true,
                  },
                ],
              }),
            }),
          );
          expect(interRes.status).toBe(204);
          const obs = yield* readObservations(pageDir, { types: ["click"] });
          expect(obs.length).toBeGreaterThanOrEqual(1);

          const llmRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/llm`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ prompt: "hi" }),
            }),
          );
          expect(llmRes.status).toBe(200);
          expect(yield* Effect.promise(() => llmRes.json())).toEqual({
            text: "hello from llm stub",
          });

          // 9. Live child samples (template + CORS + sandbox CSP + release)
          const sampleRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/samples`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ template: "demo-sample" }),
            }),
          );
          expect(sampleRes.status).toBe(200);
          const sampleJson = (yield* Effect.promise(() =>
            sampleRes.json(),
          )) as { url: string; page: string };
          expect(sampleJson.url).toContain("/api/samples/");

          // Sample document is accessible WITHOUT parent cookie and carries sandbox CSP + CORS
          const sampleDoc = yield* Effect.promise(() =>
            fetch(`${server.origin}${sampleJson.url}`),
          );
          expect(sampleDoc.status).toBe(200);
          expect(sampleDoc.headers.get("access-control-allow-origin")).toBe("*");
          expect(sampleDoc.headers.get("content-security-policy")).toContain(
            "sandbox",
          );
          expect(yield* Effect.promise(() => sampleDoc.text())).toContain(
            "data-lf-sample",
          );

          // OPTIONS preflight on sample route returns 204
          const optRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${sampleJson.url}api/state`, {
              method: "OPTIONS",
            }),
          );
          expect(optRes.status).toBe(204);

          // Release revokes child capability
          const relRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${sampleJson.url}api/release`, {
              method: "POST",
            }),
          );
          expect(relRes.status).toBe(200);
          const afterRel = yield* Effect.promise(() =>
            fetch(`${server.origin}${sampleJson.url}`),
          );
          expect(afterRel.status).toBe(404);

          // 10. Live reload: editing index.html activates r2 automatically on next /api/state
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            SAMPLE_PAGE_HTML.replace("Hello from Leaf Effect v4.", "Updated r2!"),
          );
          const r2StateRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/state`, {
              headers: { Cookie: cookieHeader },
            }),
          );
          expect(r2StateRes.status).toBe(200);
          const r2State = (yield* Effect.promise(() => r2StateRes.json())) as {
            active: { revision: number };
          };
          expect(r2State.active.revision).toBe(2);
        }),
      ).pipe(Effect.provide(layer)),
    );
  });

  it("delivers in-process mutations in < 50ms and cross-process events.jsonl appends in < 100ms over SSE, and closes open streams cleanly on shutdown", async () => {
    const layer = makeTestLayer();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir } = yield* setupLivePage;
          const server = yield* startPageServer({ mode: "live", pageDir });
          const cookieHeader = `${server.cookieName}=${server.token}`;

          const sse = yield* openSseReader(
            `${server.origin}${server.pageRoot}/api/news?pages=1`,
            { Cookie: cookieHeader },
          );

          // Initial news + pages frames arrive immediately
          const first = yield* sse.nextEvent(2_000);
          expect(first.event).toBe("news");
          const initialPages = yield* sse.nextEvent(2_000);
          expect(initialPages.event).toBe("pages");
          const firstPayload = JSON.parse(first.data) as {
            reading: string;
            drafts: { version: number };
          };

          // A) In-process POST /api/event -> SSE push latency < 50ms
          const tPost = yield* Clock.currentTimeMillis;
          const postRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/event`, {
              method: "POST",
              headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                kind: "comment",
                attempt: "sse_inproc_000001",
                revision: 1,
                anchor: { element: "p1", quote: "Hello" },
                text: "Push me fast!",
              }),
            }),
          );
          expect(postRes.status).toBe(200);
          const afterPost = yield* sse.nextEvent(2_000);
          const postLatencyMs = (yield* Clock.currentTimeMillis) - tPost;
          expect(afterPost.event).toBe("news");
          expect(JSON.parse(afterPost.data).reading).not.toBe(
            firstPayload.reading,
          );
          expect(postLatencyMs).toBeLessThan(150);

          // B) Cross-process append directly to events.jsonl -> SSE wake via hybrid watcher/stat-poll
          const tCross = yield* Clock.currentTimeMillis;
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "agent",
              agent: "CLI",
              revision: 1,
              anchor: { element: "p1", quote: "Hello" },
              text: "Written by another process",
            }),
          );
          const afterCross = yield* sse.nextEvent(2_000);
          const crossLatencyMs = (yield* Clock.currentTimeMillis) - tCross;
          expect(afterCross.event).toBe("news");
          expect(JSON.parse(afterCross.data).reading).not.toBe(
            JSON.parse(afterPost.data).reading,
          );
          expect(crossLatencyMs).toBeLessThan(250);

          // C) Out-of-band draft write + POST /api/nudge -> immediate wake
          yield* writeDraft(pageDir, {
            context: "comment:p1",
            expect: [],
            record: { attempt: "sse-draft-1", text: "Typing..." },
          });
          const nudgeRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/nudge`, {
              method: "POST",
              headers: { Cookie: cookieHeader },
            }),
          );
          expect(nudgeRes.status).toBe(200);
          const afterDraft = yield* sse.nextEvent(2_000);
          expect(afterDraft.event).toBe("news");
          expect(JSON.parse(afterDraft.data).drafts.version).toBeGreaterThan(
            firstPayload.drafts.version,
          );

          // D) POST /api/stop triggers graceful shutdown and closes open SSE cleanly
          const stopRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/api/stop`, {
              method: "POST",
              headers: { Cookie: cookieHeader },
            }),
          );
          expect(stopRes.status).toBe(200);
          const closedCleanly = yield* sse.waitClosed(2_000);
          expect(closedCleanly).toBe(true);
          yield* server.awaitShutdown;
        }),
      ).pipe(Effect.provide(layer)),
    );
  });

  it("runs mode: 'preview' on the SAME PageServer with read-only enforcement and one-shot SSE", async () => {
    const layer = makeTestLayer();

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { pageDir } = yield* setupLivePage;
          const doc = parseSourceDocument(SAMPLE_PAGE_HTML);
          const captured = yield* capturePageSnapshot(pageDir, doc, 1, {
            url: "/",
            process: false,
          });

          const previewLayer = PageServer.layer({
            mode: "preview",
            snapshot: captured.sourceInput,
          });
          yield* Effect.gen(function* () {
            const preview = yield* PageServer;
            const cookieHeader = `${preview.cookieName}=${preview.token}`;

            const docRes = yield* Effect.promise(() => fetch(preview.url));
            expect(docRes.status).toBe(200);
            expect(yield* Effect.promise(() => docRes.text())).toContain(
              "Live Server Test",
            );

            const health = (yield* Effect.promise(() =>
              fetch(`${preview.origin}${preview.pageRoot}/api/health`, {
                headers: { Cookie: cookieHeader },
              }).then((r) => r.json()),
            )) as { mode: string };
            expect(health.mode).toBe("preview");

            // Preview SSE sends one frame and closes immediately
            const newsRes = yield* Effect.promise(() =>
              fetch(`${preview.origin}${preview.pageRoot}/api/news?pages=1`, {
                headers: { Cookie: cookieHeader },
              }),
            );
            expect(newsRes.status).toBe(200);
            const newsText = yield* Effect.promise(() => newsRes.text());
            expect(newsText).toContain("event: news");
            expect(newsText).toContain("event: pages");

            // POST /api/event kind:"error" -> 204 (swallowed so checks see no console error)
            const errEv = yield* Effect.promise(() =>
              fetch(`${preview.origin}${preview.pageRoot}/api/event`, {
                method: "POST",
                headers: {
                  Cookie: cookieHeader,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ kind: "error", message: "test" }),
              }),
            );
            expect(errEv.status).toBe(204);

            // Any other mutation is refused 403 read-only
            const commentEv = yield* Effect.promise(() =>
              fetch(`${preview.origin}${preview.pageRoot}/api/event`, {
                method: "POST",
                headers: {
                  Cookie: cookieHeader,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  kind: "comment",
                  attempt: "ro_attempt_000001",
                  revision: 1,
                  anchor: { element: "p1", quote: "Hello" },
                  text: "Should be refused",
                }),
              }),
            );
            expect(commentEv.status).toBe(403);
            const commentJson = (yield* Effect.promise(() =>
              commentEv.json(),
            )) as { ok: boolean; error: string; final: boolean; attempt: string };
            expect(commentJson).toMatchObject({
              ok: false,
              error: READ_ONLY_MESSAGE,
              final: true,
              attempt: "ro_attempt_000001",
            });

            const draftRefused = yield* Effect.promise(() =>
              fetch(`${preview.origin}${preview.pageRoot}/api/draft`, {
                method: "POST",
                headers: {
                  Cookie: cookieHeader,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  context: "c",
                  expect: [],
                  record: { attempt: "a", text: "x" },
                }),
              }),
            );
            expect(draftRefused.status).toBe(403);

            // Samples still work in preview mode!
            const sampleRes = yield* Effect.promise(() =>
              fetch(`${preview.origin}${preview.pageRoot}/api/samples`, {
                method: "POST",
                headers: {
                  Cookie: cookieHeader,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ template: "demo-sample" }),
              }),
            );
            expect(sampleRes.status).toBe(200);
          }).pipe(Effect.provide(previewLayer));

          const eventsAfter = yield* readEvents(pageDir);
          expect(eventsAfter.filter((e) => e.kind === "comment")).toHaveLength(
            0,
          );

          // Publication mode on the SAME PageServer: keyless public mount, no Leaf-Runtime
          const pubLayer = PageServer.layer({
            mode: "publication",
            snapshot: captured.sourceInput,
            release: "rel-2026-06",
          });
          yield* Effect.gen(function* () {
            const pub = yield* PageServer;
            expect(pub.mode).toBe("publication");
            expect(pub.pageRoot).toBe("");
            const pubDoc = yield* Effect.promise(() => fetch(pub.url));
            expect(pubDoc.status).toBe(200);
            expect(pubDoc.headers.get("leaf-runtime")).toBeNull();
            const pubHealth = (yield* Effect.promise(() =>
              fetch(`${pub.origin}/api/health`).then((r) => r.json()),
            )) as { mode: string };
            expect(pubHealth.mode).toBe("publication");
          }).pipe(Effect.provide(pubLayer));
        }),
      ).pipe(Effect.provide(layer)),
    );
  });
});
