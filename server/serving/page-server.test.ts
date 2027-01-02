/**
 * HTTP + SSE integration tests for Leaf's `PageServer`
 * (live pages and frozen preview snapshots).
 *
 * Uses in-process `openPageApp` (`makePageHttpApp` + `HttpEffect.toWebHandler`)
 * for pure HTTP contracts and real TCP `startPageServer` on `127.0.0.1:0` for
 * live SSE streaming, socket teardown, and Bun `maxRequestBodySize` boundary tests.
 */
import { expect, it, vi } from "@effect/vitest";
import {
  Clock,
  DateTime,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
  PlatformError,
  Ref,
  Schedule,
} from "effect";
import * as os from "node:os";
import defaultPackageRegistry from "../../packages/default/registry.json";
import { Inference, InferenceError } from "../agents/inference/index";
import { PAGE_CLAIM } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { eventually, Workspace } from "../agents/test-helpers";
import { relPkg } from "../commands/cli-test-helpers";
import { type WholePageState, cmdPageState } from "../commands/page-state";
import { capturePageSnapshot } from "../pages/snapshot";
import { cmdInit } from "../pages/vendoring";
import { writeFiles } from "../platform/fs-test-helpers";
import * as fsOps from "../platform/fs-ops";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { readReader } from "../records/reader";
import { cmdStamp } from "../records/stamping";
import { loggedFragment } from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { writeData } from "../source/data";
import {
  FILE_BINDINGS_RECORD,
  bindFile,
  grantedFiles,
  hostBindingsPath,
} from "../source/file-bindings";
import { parseSourceDocument } from "../source/html";
import { RevisionCache, listRevisions, loadRevision } from "../source/revisions";
import { FileLock } from "../platform/file-lock";
import {
  FILE_BINDINGS_FILE,
  PACKAGES_DIR,
  VIEWER_LOCK,
  canonicalPath,
} from "../storage/files";
import { StateHome, stateHomeRoot } from "../storage/state-home";
import { writeDraft } from "./drafts";
import { cmdMedia } from "./media";
import { unleasedPageFingerprintMeta } from "./page-inputs";
import {
  type PageServerHandle,
  makePageHttpApp,
  makePageWebHandler,
  startPageServer,
} from "./page-server";
import { type ExecutingArtifact, ServingRuntime, browserRegistry } from "./runtime";
import { ANOTHER_PAGE_MESSAGE, NO_KEY_MESSAGE, READ_ONLY_MESSAGE } from "./security";
import {
  type PageAppHandle,
  SharedServingRuntimeLayer,
  fetchOf,
  noopWakeLayer,
  openPageApp,
  openSseReader,
  servingWorkspaceLayer,
} from "./serving-test-helpers";

const MINIMAL_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48,
  0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00,
  0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78,
  0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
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

const PageServerTestLayer = servingWorkspaceLayer({
  prefix: "leaf-server-test-",
});

const setupLivePage = Effect.gen(function* () {
  const { at, dir: tempRoot, fs, path: pathService } = yield* Workspace;
  const pageDir = at("my-page");
  yield* cmdInit(pageDir, { selected: [] });
  yield* fs.writeFileString(pathService.join(pageDir, "index.html"), SAMPLE_PAGE_HTML);
  const activated = yield* activateSource(pageDir);
  expect(activated.error).toBeNull();
  expect(activated.revision).toBe(1);
  return { tempRoot, pageDir: yield* canonicalPath(pageDir) };
});

type ServedPageHandle = PageAppHandle | PageServerHandle;

interface LivePage {
  readonly pageDir: string;
  readonly tempRoot: string;
  readonly server: PageAppHandle;
  /** Ask the page's server for `path` below the page root, as its opened tab does. */
  readonly ask: (path: string, init?: RequestInit) => Effect.Effect<Response>;
  readonly post: (path: string, body: unknown) => Effect.Effect<Response>;
}

const askOf = (
  server: ServedPageHandle,
  path: string,
  init?: RequestInit,
): Effect.Effect<Response> =>
  fetchOf(server)(`${server.origin}${server.pageRoot}${path}`, {
    ...init,
    headers: {
      Cookie: `${server.cookieName}=${server.token}`,
      ...(init?.headers as Record<string, string> | undefined),
    },
  });

const onLivePage = <E, R = never>(
  run: (page: LivePage) => Effect.Effect<void, E, R>,
  prepare: (
    pageDir: string,
    tempRoot: string,
  ) => Effect.Effect<void, E, FileSystem.FileSystem | Path.Path> = () => Effect.void,
) =>
  Effect.gen(function* () {
    const { tempRoot, pageDir } = yield* setupLivePage;
    yield* prepare(pageDir, tempRoot);
    yield* activateSource(pageDir);
    const server = yield* openPageApp({ pageDir });
    const ask: LivePage["ask"] = (path, init) => askOf(server, path, init);
    yield* run({
      pageDir,
      tempRoot,
      server,
      ask,
      post: (path, body) =>
        ask(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
    });
  });

const writePageFile = Effect.fnUntraced(function* (
  pageDir: string,
  name: string,
  content: string | Uint8Array,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const file = pathService.join(pageDir, "page", name);
  yield* fs.makeDirectory(pathService.dirname(file), { recursive: true });
  yield* fs.writeFile(
    file,
    typeof content === "string" ? new TextEncoder().encode(content) : content,
  );
});

/** Bind `notes.md` as `note`, with a script, a log and a clip beside it. */
const bindNote = Effect.fnUntraced(function* (pageDir: string, tempRoot: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const note = pathService.join(tempRoot, "notes.md");
  yield* fs.writeFileString(note, "# Note\n");
  yield* fs.writeFileString(pathService.join(tempRoot, "tool.py"), "print(1)\n");
  const bindings = {
    bindings: { note: { path: yield* canonicalPath(note), text: true } },
  };
  const granted = yield* hostBindingsPath(pageDir);
  yield* fs.makeDirectory(pathService.dirname(granted), { recursive: true });
  yield* FILE_BINDINGS_RECORD.write(granted, bindings);
  yield* FILE_BINDINGS_RECORD.write(
    pathService.join(pageDir, FILE_BINDINGS_FILE),
    bindings,
  );
});

const bytes = (response: Response): Effect.Effect<Uint8Array> =>
  Effect.promise(() => response.bytes());

const CLIP = Uint8Array.from({ length: 1000 }, (_, index) => index % 251);

const json = <A>(response: Response): Effect.Effect<A> =>
  Effect.promise(() => response.json() as Promise<A>);

it.layer(PageServerTestLayer, {
  excludeTestServices: true,
  buildPerTest: true,
})("server/serving/page-server (ONE Live + Preview Effect v4 PageServer)", (it) => {
  it.effect(
    "serves documents, epoch-second state & tail patches, auth cookies, proxy headers, media Range 206, #11416 media errors, files, drafts, and samples",
    () =>
      Effect.gen(function* () {
        const wakeCalls = yield* Ref.make<Array<string>>([]);
        const overrides = Layer.mergeAll(
          noopWakeLayer({
            wakePage: (_dir, ev) =>
              Ref.update(wakeCalls, (list) => [...list, `wake:${ev.id}`]),
            nameAdmittedThread: (_dir, id) =>
              Ref.update(wakeCalls, (list) => [...list, `name:${id}`]),
          }),
          Layer.succeed(
            Inference,
            Inference.of({
              infer: () =>
                Effect.fail(new InferenceError({ reason: "stubbed", status: 503 })),
              inferOnAppServer: () =>
                Effect.fail(new InferenceError({ reason: "stubbed", status: 503 })),
              generateForPage: () =>
                Effect.succeed({
                  value: { text: "hello from llm stub" },
                  model: "stub-model",
                  durationMs: 1,
                  usage: { inputTokens: 1, outputTokens: 1 },
                }),
            }),
          ),
        );
        const { fs, path: pathService } = yield* Workspace;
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
          { bindings: { note: { path: canonNotePath, text: true } } },
        );
        yield* FILE_BINDINGS_RECORD.write(bindingsPath, {
          bindings: { note: { path: canonNotePath, text: true } },
        });

        const server = yield* openPageApp({ pageDir }).pipe(Effect.provide(overrides));

        // 1. Auth gate: unauthenticated HTML navigation -> 401 HTML (#11434 noKeyHtml); API -> 401 JSON
        const unauthDoc = yield* server.fetch(`${server.origin}${server.pageRoot}/`, {
          headers: { Accept: "text/html" },
        });
        expect(unauthDoc.status).toBe(401);
        expect(unauthDoc.headers.get("content-type")).toContain("text/html");
        const unauthHtml = yield* Effect.promise(() => unauthDoc.text());
        expect(unauthHtml).toContain(NO_KEY_MESSAGE);
        expect(unauthHtml).not.toContain("showAction");

        const unauthApi = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/state`,
        );
        expect(unauthApi.status).toBe(401);
        const unauthJson = (yield* Effect.promise(() => unauthApi.json())) as {
          error: string;
        };
        expect(unauthJson.error).toBe(NO_KEY_MESSAGE);

        // 2. Keyed arrival sets the Lax cookie and serves composed document
        const docRes = yield* server.fetch(server.url, {
          headers: { Accept: "text/html" },
        });
        expect(docRes.status).toBe(200);
        expect(docRes.headers.get("leaf-document")).toBe("1");
        expect(docRes.headers.get("leaf-server")).toBe(server.serverId);
        expect(docRes.headers.get("leaf-runtime")).toBeTruthy();
        expect(docRes.headers.get("x-content-type-options")).toBe("nosniff");
        const setCookies = docRes.headers.getSetCookie();
        expect(setCookies.some((c) => c.includes("SameSite=Lax"))).toBe(true);
        const docHtml = yield* Effect.promise(() => docRes.text());
        expect(docHtml).toContain("data-lf-live");
        expect(docHtml).toContain(`data-lf-page-scope="${server.pageScope}"`);
        expect(docHtml).toContain("data-lf-initial-state");
        expect(docHtml).toContain('http-equiv="x-dns-prefetch-control" content="off"');
        expect(docHtml).toContain('id="lf-drafts"');
        expect(docHtml).not.toContain("data-lf-interaction-log");

        const cookieHeader = `${server.cookieName}=${server.token}`;

        // Framed loopback sets a Partitioned cookie, and the Lax one Safari keeps
        const framedRes = yield* server.fetch(server.url, {
          headers: {
            Accept: "text/html",
            "Sec-Fetch-Dest": "iframe",
          },
        });
        const framedCookies = framedRes.headers.getSetCookie();
        expect(framedCookies.some((c) => c.includes("SameSite=Lax"))).toBe(true);
        const partitioned = framedCookies.find(
          (c) => c.includes("Partitioned") && c.includes("SameSite=None"),
        );
        expect(partitioned).toBeDefined();
        const framedFetch = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/state`,
          {
            headers: { Cookie: partitioned!.split(";", 1)[0]! },
          },
        );
        expect(framedFetch.status).toBe(200);

        // Loopback X-Forwarded-Proto: https sets __Secure- cookies
        const proxiedRes = yield* server.fetch(server.url, {
          headers: {
            Accept: "text/html",
            "X-Forwarded-Proto": "https",
            "X-Forwarded-Prefix": "/proxy",
          },
        });
        expect(
          proxiedRes.headers
            .getSetCookie()
            .some((c) => c.startsWith("__Secure-") && c.includes("Secure")),
        ).toBe(true);

        // Reload without a key behind a proxy that strips its prefix (`/at`).
        const proxiedReloadOk = yield* server.fetch(
          `${server.origin}${server.pageRoot}/`,
          {
            headers: {
              Accept: "text/html",
              "X-Forwarded-Prefix": "/at",
              Cookie: cookieHeader,
            },
          },
        );
        expect(proxiedReloadOk.status).toBe(200);
        const proxiedUnstripped = yield* server.fetch(
          `${server.origin}/at${server.pageRoot}/`,
          {
            headers: {
              Accept: "text/html",
              "X-Forwarded-Prefix": "/at",
              Cookie: cookieHeader,
            },
          },
        );
        expect(proxiedUnstripped.status).toBe(404);

        // Leaf-Page mismatch -> 409 ANOTHER_PAGE
        const wrongPageRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/state`,
          {
            headers: {
              Cookie: cookieHeader,
              "Leaf-Page": "0000000000000000/",
            },
          },
        );
        expect(wrongPageRes.status).toBe(409);
        expect(
          ((yield* Effect.promise(() => wrongPageRes.json())) as { error: string })
            .error,
        ).toBe(ANOTHER_PAGE_MESSAGE);

        // Referer from page root without page-root prefix -> 307 redirect
        const redirRes = yield* server.fetch(`${server.origin}/`, {
          redirect: "manual",
          headers: {
            Accept: "text/html",
            Cookie: cookieHeader,
            Referer: `${server.origin}${server.pageRoot}/`,
          },
        });
        expect(redirRes.status).toBe(307);
        expect(redirRes.headers.get("location")).toBe(`${server.pageRoot}/`);

        // 3. The favicon is an image that needs no key, and routes no contract names
        // return 404
        const faviconRes = yield* server.fetch(`${server.origin}/favicon.ico`);
        expect(faviconRes.status).toBe(200);
        expect(faviconRes.headers.get("content-type")).toMatch(/^image\//);

        for (const removed of ["/api/health", "/api/nudge", "/api/stop"]) {
          const res = yield* server.fetch(
            `${server.origin}${server.pageRoot}${removed}`,
            {
              method: removed === "/api/health" ? "GET" : "POST",
              headers: { Cookie: cookieHeader },
            },
          );
          expect(res.status).toBe(404);
        }

        // 4. H1: state.taken is wall-clock epoch seconds, monotonic across updates;
        // DeltaStore Leaf-State-Key patch + Leaf-Data-Version elision work cleanly
        const firstStateRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/state`,
          {
            headers: { Cookie: cookieHeader },
          },
        );
        expect(firstStateRes.status).toBe(200);
        const firstState = (yield* Effect.promise(() => firstStateRes.json())) as {
          taken: number;
          active: { revision: number };
          data: { version: string; sources?: Record<string, unknown> };
          browser: { basis: { key: string; through_seq: number } };
        };
        expect(firstState.active.revision).toBe(1);
        expect(firstState.browser.basis.key).toBeTruthy();
        expect(firstState.taken).toBeGreaterThan(1_700_000_000);
        expect(firstState.taken).toBeLessThan(10_000_000_000);

        const warmStateRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/state`,
          {
            headers: {
              Cookie: cookieHeader,
              "Leaf-State-Key": firstState.browser.basis.key,
            },
          },
        );
        expect(warmStateRes.status).toBe(200);
        const tailPatch = (yield* Effect.promise(() => warmStateRes.json())) as {
          since: { key: string };
          patch: ReadonlyArray<unknown>;
          events: ReadonlyArray<unknown>;
        };
        expect(tailPatch.since.key).toBe(firstState.browser.basis.key);
        expect(Array.isArray(tailPatch.patch)).toBe(true);

        // Leaf-Data-Version elision on whole response (unknown basis key)
        const elidedRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/state`,
          {
            headers: {
              Cookie: cookieHeader,
              "Leaf-Data-Version": firstState.data.version,
            },
          },
        );
        const elided = (yield* Effect.promise(() => elidedRes.json())) as {
          data: { version: string; sources?: unknown };
        };
        expect(elided.data.version).toBe(firstState.data.version);
        expect(elided.data.sources).toBeUndefined();

        // /api/view comparison
        const viewRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/view?revision=1`,
          {
            headers: { Cookie: cookieHeader },
          },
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
        const evRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/event`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(commentPayload),
          },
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
        const retryRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/event`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(commentPayload),
          },
        );
        expect(retryRes.status).toBe(200);
        const retryJson = (yield* Effect.promise(() => retryRes.json())) as {
          ok: boolean;
          event: { id: string };
        };
        expect(retryJson.event.id).toBe(evJson.event.id);

        // Different payload with reused attempt -> 409 conflict
        const conflictRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/event`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              ...commentPayload,
              text: "Different text on same attempt",
            }),
          },
        );
        expect(conflictRes.status).toBe(409);

        // 6. Media upload + #11416 exact error wording + immutable GET + HTTP 206 Range
        const unsupportedMediaRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/media`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "image/svg+xml",
            },
            body: "<svg/>",
          },
        );
        expect(unsupportedMediaRes.status).toBe(400);
        expect(yield* Effect.promise(() => unsupportedMediaRes.json())).toEqual({
          error: "image type must be one of: GIF, JPEG, PNG, WEBP",
        });

        const badMediaRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/media`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "image/png",
            },
            body: new Uint8Array([1, 2, 3, 4]),
          },
        );
        expect(badMediaRes.status).toBe(400);
        expect(yield* Effect.promise(() => badMediaRes.json())).toEqual({
          error: "the file isn\u2019t a PNG image",
        });

        const goodMediaRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/media`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "image/png",
            },
            body: MINIMAL_PNG,
          },
        );
        expect(goodMediaRes.status).toBe(200);
        const mediaJson = (yield* Effect.promise(() => goodMediaRes.json())) as {
          path: string;
        };
        expect(mediaJson.path).toMatch(/^\/media\/[a-f0-9]{16}\.1x1\.png$/);

        const rangeRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}${mediaJson.path}`,
          {
            headers: {
              Cookie: cookieHeader,
              Range: "bytes=0-7",
            },
          },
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
        const fileGetRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/files/note`,
          {
            headers: { Cookie: cookieHeader },
          },
        );
        expect(fileGetRes.status).toBe(200);
        const fileSnap = (yield* Effect.promise(() => fileGetRes.json())) as {
          label: string;
          text: string;
          revision: string;
        };
        expect(fileSnap.text).toBe("# Initial Note\n");

        const fileSaveRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/files/note`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              revision: fileSnap.revision,
              text: "# Updated Note\n",
            }),
          },
        );
        expect(fileSaveRes.status).toBe(200);

        const staleSaveRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/files/note`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              revision: fileSnap.revision,
              text: "# Stale overwrite\n",
            }),
          },
        );
        expect(staleSaveRes.status).toBe(409);

        const besideRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/files/note/relative?path=diagram.svg`,
          { headers: { Cookie: cookieHeader } },
        );
        expect(besideRes.status).toBe(200);
        expect(besideRes.headers.get("content-security-policy")).toBe("sandbox");

        // 8. Drafts, reader, interaction, LLM stub
        const draftPostRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/draft`,
          {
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
          },
        );
        expect(draftPostRes.status).toBe(200);
        const draftAns = (yield* Effect.promise(() => draftPostRes.json())) as {
          written: boolean;
          version: number;
        };
        expect(draftAns.written).toBe(true);
        expect(draftAns.version).toBeGreaterThanOrEqual(1);

        const readerRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/reader`,
          {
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
          },
        );
        expect(readerRes.status).toBe(204);
        const storedReader = yield* readReader(pageDir);
        expect(storedReader?.color_scheme).toBe("light");

        const interRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/interaction`,
          {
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
          },
        );
        expect(interRes.status).toBe(204);
        const obs = yield* readObservations(pageDir, { types: ["click"] });
        expect(obs.length).toBeGreaterThanOrEqual(1);

        const llmRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/llm`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ input: "hi", schema: { type: "object" } }),
          },
        );
        expect(llmRes.status).toBe(200);
        const llmJson = (yield* Effect.promise(() => llmRes.json())) as {
          readonly value: unknown;
        };
        expect(llmJson.value).toEqual({
          text: "hello from llm stub",
        });

        // 9. Live child samples (template + CORS + sandbox CSP + release)
        const sampleRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/samples`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ template: "demo-sample" }),
          },
        );
        expect(sampleRes.status).toBe(200);
        const sampleJson = (yield* Effect.promise(() => sampleRes.json())) as {
          url: string;
          page: string;
        };
        expect(sampleJson.url).toContain("/api/samples/");

        // Sample document is accessible WITHOUT parent cookie (with or without
        // trailing slash via `HttpRouter`'s wildcard fallback) and carries sandbox CSP + CORS
        const sampleDoc = yield* server.fetch(`${server.origin}${sampleJson.url}`);
        expect(sampleDoc.status).toBe(200);
        expect(sampleDoc.headers.get("access-control-allow-origin")).toBe("*");
        expect(sampleDoc.headers.get("content-security-policy")).toContain("sandbox");
        expect(yield* Effect.promise(() => sampleDoc.text())).toContain(
          "data-lf-sample",
        );
        const bareSampleDoc = yield* server.fetch(
          `${server.origin}${sampleJson.url.replace(/\/$/, "")}`,
        );
        expect(bareSampleDoc.status).toBe(200);
        expect(bareSampleDoc.headers.get("access-control-allow-origin")).toBe("*");

        // OPTIONS preflight on sample route returns 204
        const optRes = yield* server.fetch(
          `${server.origin}${sampleJson.url}api/state`,
          {
            method: "OPTIONS",
          },
        );
        expect(optRes.status).toBe(204);

        // Release revokes child capability
        const relRes = yield* server.fetch(
          `${server.origin}${sampleJson.url}api/release`,
          {
            method: "POST",
          },
        );
        expect(relRes.status).toBe(200);
        const afterRel = yield* server.fetch(`${server.origin}${sampleJson.url}`);
        expect(afterRel.status).toBe(404);

        // 10. Live reload: editing index.html activates r2 automatically with monotonic taken
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          SAMPLE_PAGE_HTML.replace("Hello from Leaf Effect v4.", "Updated r2!"),
        );
        const r2StateRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/state`,
          {
            headers: { Cookie: cookieHeader },
          },
        );
        expect(r2StateRes.status).toBe(200);
        const r2State = (yield* Effect.promise(() => r2StateRes.json())) as {
          taken: number;
          active: { revision: number };
        };
        expect(r2State.active.revision).toBe(2);
        expect(r2State.taken).toBeGreaterThanOrEqual(firstState.taken);
      }),
  );

  it.effect(
    "delivers in-process mutations, cross-process appends, and out-of-band drafts over SSE, and closes cleanly on shutdown",
    () =>
      Effect.gen(function* () {
        const { pageDir } = yield* setupLivePage;
        const server = yield* startPageServer({ pageDir });
        const cookieHeader = `${server.cookieName}=${server.token}`;
        const news = `${server.origin}${server.pageRoot}/api/stream?pages=1`;

        // A tab that follows the news goes on asking.
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* (yield* openSseReader(news, { Cookie: cookieHeader })).nextEvent();
            const from = yield* server.lastRequestAt;
            yield* eventually(
              server.lastRequestAt.pipe(
                Effect.map((at) => (at > from ? true : undefined)),
              ),
            );
          }),
        );

        const sse = yield* openSseReader(news, { Cookie: cookieHeader });

        // Initial news + pages frames arrive immediately
        const first = yield* sse.nextEvent();
        expect(first.event).toBe("freshness");
        const initialPages = yield* sse.nextEvent();
        expect(initialPages.event).toBe("pages");
        const firstPayload = JSON.parse(first.data) as {
          reading: string;
          drafts: { version: number };
        };

        // A) In-process POST /api/event -> SSE push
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
        const afterPost = yield* sse.nextEvent("freshness");
        expect(afterPost.event).toBe("freshness");
        expect(JSON.parse(afterPost.data).reading).not.toBe(firstPayload.reading);

        // B) Cross-process append directly to events.jsonl -> SSE wake via hot-file watcher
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
        const afterCross = yield* sse.nextEvent("freshness");
        expect(afterCross.event).toBe("freshness");
        expect(JSON.parse(afterCross.data).reading).not.toBe(
          JSON.parse(afterPost.data).reading,
        );

        // C) Out-of-band draft write -> hot-file watcher wakes SSE without /api/nudge
        yield* writeDraft(pageDir, {
          context: "comment:p1",
          expect: [],
          record: { attempt: "sse-draft-1", text: "Typing..." },
        });
        const afterDraft = yield* sse.nextEvent("freshness");
        expect(afterDraft.event).toBe("freshness");
        expect(JSON.parse(afterDraft.data).drafts.version).toBeGreaterThan(
          firstPayload.drafts.version,
        );

        // D) Graceful shutdown closes open SSE cleanly with EOF
        yield* server.shutdown;
        const closedCleanly = yield* sse.waitClosed();
        expect(closedCleanly).toBe(true);
        yield* server.awaitShutdown;
      }),
  );

  it.effect(
    "H2/C8: compresses non-loopback responses via HttpMiddleware.compression while preserving Set-Cookie, skipping 206 Range, and leaving SSE unbuffered",
    () =>
      Effect.gen(function* () {
        const { pageDir } = yield* setupLivePage;
        const server = yield* makePageHttpApp({ pageDir });
        const origin = "http://127.0.0.1";
        const url = `${origin}${server.pageRoot}/?t=${server.token}`;
        const cookieHeader = `${server.cookieName}=${server.token}`;
        const localHandle = yield* makePageWebHandler(server.app, "127.0.0.1");
        const remoteHandle = yield* makePageWebHandler(server.app, "203.0.113.10");

        // Upload a media file for 206 Range test
        const uploadRes = yield* localHandle(`${origin}${server.pageRoot}/api/media`, {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "Content-Type": "image/png",
          },
          body: MINIMAL_PNG,
        });
        const { path: mediaPath } = (yield* Effect.promise(() => uploadRes.json())) as {
          path: string;
        };

        const runNonLoopback = (targetUrl: string, headers: Record<string, string>) =>
          remoteHandle(targetUrl, { headers });

        // 1. Keyed HTML document over non-loopback peer: gzipped AND preserves Set-Cookie!
        const gzipDoc = yield* runNonLoopback(url, {
          Accept: "text/html",
          "Accept-Encoding": "gzip",
        });
        expect(gzipDoc.status).toBe(200);
        expect(gzipDoc.headers.get("content-encoding")).toBe("gzip");
        expect(gzipDoc.headers.get("vary")).toContain("Accept-Encoding");
        const setCookies = gzipDoc.headers.getSetCookie();
        expect(setCookies.some((c) => c.includes("SameSite=Lax"))).toBe(true);
        const compressedBytes = new Uint8Array(
          yield* Effect.promise(() => gzipDoc.arrayBuffer()),
        );
        const plainHtml = new TextDecoder().decode(
          Bun.gunzipSync(compressedBytes as Uint8Array<ArrayBuffer>),
        );
        expect(plainHtml).toContain("Live Server Test");

        // 2. 206 Range response is NEVER compressed
        const rangeResp = yield* runNonLoopback(
          `${origin}${server.pageRoot}${mediaPath}`,
          {
            Cookie: cookieHeader,
            "Accept-Encoding": "gzip",
            Range: "bytes=0-7",
          },
        );
        expect(rangeResp.status).toBe(206);
        expect(rangeResp.headers.get("content-encoding")).toBeNull();

        // 3. SSE /api/stream is NEVER compressed / buffered
        const sseResp = yield* runNonLoopback(
          `${origin}${server.pageRoot}/api/stream`,
          {
            Cookie: cookieHeader,
            "Accept-Encoding": "gzip",
          },
        );
        expect(sseResp.status).toBe(200);
        expect(sseResp.headers.get("content-type")).toContain("text/event-stream");
        expect(sseResp.headers.get("content-encoding")).toBeNull();
        yield* server.shutdown;
        yield* Effect.promise(async () => {
          await sseResp.body?.cancel().catch(() => {});
        });
      }),
  );

  it.effect(
    "H3/C6 & H5: invalidates cached execution on package stylesheet edit and stamps requested revision's layer on /api/drafts",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;

        const pkgDir = at("my-look");
        yield* fs.makeDirectory(pkgDir, { recursive: true });
        yield* fs.writeFileString(
          pathService.join(pkgDir, "theme.css"),
          ":root { --accent: teal; }\n",
        );
        const rawRel = pathService.relative(process.cwd(), pkgDir);
        const pkgSelector = rawRel.startsWith(".") ? rawRel : `./${rawRel}`;

        const pageDir = at("p");
        yield* cmdInit(pageDir, { selected: [pkgSelector] });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          SAMPLE_PAGE_HTML,
        );
        yield* activateSource(pageDir);
        const canonDir = yield* canonicalPath(pageDir);

        const server = yield* openPageApp({ pageDir: canonDir });
        const cookieHeader = `${server.cookieName}=${server.token}`;

        // Fetch r1 state & layer before package edit
        const beforeRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/state`,
          { headers: { Cookie: cookieHeader } },
        );
        expect(beforeRes.status).toBe(200);
        const beforeLayer = beforeRes.headers.get("leaf-layer");
        expect(beforeLayer).toBeTruthy();

        // H3: Edit local package stylesheet on disk -> running server invalidates cache immediately
        const copiedTheme = pathService.join(
          canonDir,
          PACKAGES_DIR,
          "my-look",
          "theme.css",
        );
        yield* fs.writeFileString(copiedTheme, ":root { --accent: crimson; }\n");

        const afterEditRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/state`,
          { headers: { Cookie: cookieHeader } },
        );
        expect(afterEditRes.status).toBe(200);
        const r1UpdatedLayer = afterEditRes.headers.get("leaf-layer");
        expect(r1UpdatedLayer).toBeTruthy();
        expect(r1UpdatedLayer).not.toBe(beforeLayer);

        // Served document points at updated layer asset containing crimson
        const docHtml = yield* server
          .fetch(server.url, { headers: { Accept: "text/html" } })
          .pipe(Effect.flatMap((r) => Effect.promise(() => r.text())));
        const revAssetMatch = /\/revisions\/([a-f0-9]+)\//.exec(docHtml);
        expect(revAssetMatch).not.toBeNull();
        const cssText = yield* server
          .fetch(
            `${server.origin}${server.pageRoot}/revisions/${revAssetMatch![1]!}/theme.css`,
            { headers: { Cookie: cookieHeader } },
          )
          .pipe(Effect.flatMap((r) => Effect.promise(() => r.text())));
        expect(cssText).toContain("crimson");

        // H5: Re-init page with empty packages (different layer!) and activate r2
        yield* cmdInit(canonDir, { selected: [] });
        yield* fs.writeFileString(
          pathService.join(canonDir, "index.html"),
          SAMPLE_PAGE_HTML.replace("Hello from Leaf Effect v4.", "Second rev"),
        );
        const r2StateRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/state`,
          { headers: { Cookie: cookieHeader } },
        );
        expect(r2StateRes.status).toBe(200);
        const r2Layer = r2StateRes.headers.get("leaf-layer");
        expect(r2Layer).toBeTruthy();
        expect(r2Layer).not.toBe(r1UpdatedLayer);

        // Requesting /api/drafts for revision 1 (by query OR Leaf-View-Revision header)
        // MUST carry r1's layer identity, NOT active r2's layer identity!
        const draftsQueryRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/drafts?revision=1`,
          { headers: { Cookie: cookieHeader } },
        );
        expect(draftsQueryRes.status).toBe(200);
        expect(draftsQueryRes.headers.get("leaf-layer")).toBe(r1UpdatedLayer);

        const draftsHeaderRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/api/drafts`,
          {
            headers: {
              Cookie: cookieHeader,
              "Leaf-View-Revision": "1",
            },
          },
        );
        expect(draftsHeaderRes.status).toBe(200);
        expect(draftsHeaderRes.headers.get("leaf-layer")).toBe(r1UpdatedLayer);
      }),
  );

  it.effect(
    "reads a package once for the revisions that share it, and again once it changes",
    () =>
      Effect.gen(function* () {
        const { fs, path: pathService } = yield* Workspace;
        const reads: Array<string> = [];
        const counting = Layer.succeed(
          FileSystem.FileSystem,
          FileSystem.make({
            ...fs,
            readFile: (target) =>
              Effect.suspend(() => {
                if (target.includes(`/${PACKAGES_DIR}/my-look/`)) reads.push(target);
                return fs.readFile(target);
              }),
          }),
        );
        const { tempRoot, pageDir } = yield* setupLivePage;
        const pkgDir = pathService.join(tempRoot, "my-look");
        yield* fs.makeDirectory(pkgDir);
        yield* fs.writeFileString(
          pathService.join(pkgDir, "registry.json"),
          JSON.stringify({ "lf-look": { description: "A look." } }),
        );
        yield* fs.writeFileString(
          pathService.join(pkgDir, "theme.css"),
          ":root { --accent: teal; }\n",
        );
        yield* cmdInit(pageDir, {
          selected: [`./${pathService.relative(process.cwd(), pkgDir)}`],
        });
        const revise = Effect.fnUntraced(function* (words: string) {
          yield* fs.writeFileString(
            pathService.join(pageDir, "index.html"),
            SAMPLE_PAGE_HTML.replace("Hello from Leaf Effect v4.", words),
          );
          const activated = yield* activateSource(pageDir);
          expect(activated.error).toBeNull();
          return activated.revision!;
        });
        const second = yield* revise("Second");
        const third = yield* revise("Third");
        yield* fs.makeDirectory(pathService.join(pageDir, "page"));
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "registry.json"),
          JSON.stringify({ "lf-mine": { description: "The page's own." } }),
        );
        const fourth = yield* revise("Fourth");

        yield* Effect.gen(function* () {
          const runtime = yield* ServingRuntime;
          const open = Effect.fnUntraced(function* (revision: number) {
            const { artifact } = yield* loadRevision(pageDir, revision);
            return yield* runtime.executing(artifact, pageDir);
          });
          const theme = (executing: ExecutingArtifact) =>
            new TextDecoder().decode(executing.resources.get("/theme.css")?.data);

          yield* open(second);
          reads.length = 0;
          expect(Object.keys((yield* open(third)).registry)).not.toContain("lf-mine");
          expect(reads).toEqual([]);
          expect(Object.keys((yield* open(fourth)).registry)).toContain("lf-mine");

          yield* fs.writeFileString(
            pathService.join(pageDir, PACKAGES_DIR, "my-look", "theme.css"),
            ":root { --accent: crimson; }\n",
          );
          expect(theme(yield* open(third))).toContain("crimson");
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.fresh(SharedServingRuntimeLayer),
              Layer.fresh(RevisionCache.layer),
            ).pipe(Layer.provideMerge(counting)),
          ),
        );
      }),
  );

  it.effect(
    "times an answer by when its data was read, so an older one never looks newer",
    () =>
      Effect.gen(function* () {
        const { fs, path: pathService } = yield* Workspace;
        const read = yield* Deferred.make<void>();
        const secondAtTurn = yield* Deferred.make<void>();
        const goOn = yield* Deferred.make<void>();
        let holding = false;
        let awaitingSecond = false;
        let secondEnteredData = false;
        let reader = -1;
        let looks = 0;
        const slowFs = Layer.succeed(
          FileSystem.FileSystem,
          FileSystem.make({
            ...fs,
            readDirectory: (target, options) =>
              Effect.withFiber((fiber) => {
                if (
                  Deferred.isDoneUnsafe(secondAtTurn) &&
                  fiber.id !== reader &&
                  target.endsWith("/data")
                ) {
                  secondEnteredData = true;
                }
                return fs.readDirectory(target, options);
              }),
            realPath: (target) =>
              Effect.withFiber((fiber) => {
                if (holding && target.endsWith("/notes.md")) {
                  looks = fiber.id === reader ? looks + 1 : 1;
                  reader = fiber.id;
                } else if (holding && fiber.id === reader && looks === 2) {
                  holding = false;
                  awaitingSecond = true;
                  return Deferred.succeed(read, undefined).pipe(
                    Effect.andThen(Deferred.await(goOn)),
                    Effect.andThen(fs.realPath(target)),
                  );
                }
                return fs.realPath(target);
              }),
          }),
        );
        const trackTurnEntry = Layer.effect(
          ServingRuntime,
          Effect.map(ServingRuntime, (rt) => ({
            ...rt,
            executing: (artifact, dir) =>
              Effect.withFiber((fiber) =>
                rt
                  .executing(artifact, dir)
                  .pipe(
                    Effect.tap(() =>
                      awaitingSecond && fiber.id !== reader
                        ? Effect.sync(() => void (awaitingSecond = false)).pipe(
                            Effect.andThen(Deferred.succeed(secondAtTurn, undefined)),
                          )
                        : Effect.void,
                    ),
                  ),
              ),
          })),
        ).pipe(
          Layer.provide(Layer.fresh(SharedServingRuntimeLayer)),
          Layer.provideMerge(slowFs),
        );

        const { tempRoot, pageDir } = yield* setupLivePage;
        const notes = pathService.join(yield* canonicalPath(tempRoot), "notes.md");
        const bindingsPath = yield* hostBindingsPath(pageDir);
        yield* fs.makeDirectory(pathService.dirname(bindingsPath), {
          recursive: true,
        });
        for (const at of [pathService.join(pageDir, FILE_BINDINGS_FILE), bindingsPath])
          yield* FILE_BINDINGS_RECORD.write(at, {
            bindings: { notes: { path: notes, text: true } },
          });
        yield* fs.writeFileString(notes, "Before\n");
        const server = yield* openPageApp({ pageDir }).pipe(
          Effect.provide(trackTurnEntry),
        );
        const state = server
          .fetch(`${server.origin}${server.pageRoot}/api/state`, {
            headers: { Cookie: `${server.cookieName}=${server.token}` },
          })
          .pipe(
            Effect.flatMap(
              json<{
                readonly taken: number;
                readonly data: { readonly sources: Record<string, unknown> };
              }>,
            ),
          );

        // An answer looks at the file for its reading's name, then for its words, and
        // resolves the page's folder after each.
        yield* state;
        holding = true;
        const first = yield* Effect.forkChild(state);
        yield* Deferred.await(read);
        yield* fs.writeFileString(notes, "After, and longer\n");
        const second = yield* Effect.forkChild(state);
        yield* Deferred.await(secondAtTurn);
        // Between `runtime.executing` and `readData`, the only gate is `dataTurn`.
        // If readings took no turns, `second` enters `readData` before yielding;
        // wait for it to finish so `taken` also inverts deterministically.
        yield* Effect.yieldNow;
        if (secondEnteredData) {
          yield* Fiber.await(second);
        }
        yield* Deferred.succeed(goOn, undefined);
        const older = yield* Fiber.join(first);
        const newer = yield* Fiber.join(second);
        expect(JSON.stringify(older.data.sources)).toContain("Before");
        expect(JSON.stringify(newer.data.sources)).toContain("After");
        expect(older.taken).toBeLessThanOrEqual(newer.taken);
      }),
  );

  it.effect("orders its answers by when it gave them after the clock is set back", () =>
    Effect.gen(function* () {
      let back = 0;
      const { pageDir } = yield* setupLivePage;
      yield* Effect.gen(function* () {
        const server = yield* openPageApp({ pageDir });
        const taken = server
          .fetch(`${server.origin}${server.pageRoot}/api/state`, {
            headers: { Cookie: `${server.cookieName}=${server.token}` },
          })
          .pipe(
            Effect.flatMap(json<{ readonly taken: number }>),
            Effect.map((body) => body.taken),
          );
        const before = yield* taken;
        back = 3_600_000;
        const after = yield* taken;
        expect(after).toBeGreaterThan(before);
        expect(yield* taken).toBeGreaterThan(after);
      }).pipe(
        Effect.updateService(Clock.Clock, (clock) =>
          Object.assign(Object.create(clock) as Clock.Clock, {
            currentTimeMillis: Effect.sync(
              () => clock.currentTimeMillisUnsafe() - back,
            ),
          }),
        ),
      );
    }),
  );

  it.effect("leaves the log free for a send while a snapshot's files are built", () =>
    Effect.gen(function* () {
      const { pageDir } = yield* setupLivePage;
      const runtime = yield* ServingRuntime;
      const taken: Array<string> = [];

      yield* capturePageSnapshot(pageDir, parseSourceDocument(SAMPLE_PAGE_HTML), 1, {
        process: false,
      }).pipe(
        Effect.provideService(ServingRuntime, {
          ...runtime,
          executing: (artifact, dir) =>
            withPageTransaction(pageDir, { deadline: "2 seconds" }, () =>
              Effect.sync(() => void taken.push("free")),
            ).pipe(
              Effect.catch(() => Effect.sync(() => void taken.push("held"))),
              Effect.andThen(runtime.executing(artifact, dir)),
            ),
        }),
      );

      expect(taken).toEqual(["free"]);
    }),
  );

  it.effect(
    "opens a preview's sample on the data the preview took, once the page's is gone",
    () =>
      Effect.gen(function* () {
        const seed = {
          kind: "comment",
          text: "This row",
          anchor: { element: "log", item: "1", source: "feed" },
        };
        const html = `<!doctype html><html><head><title>Feed</title></head><body>
<script type="application/json" id="feed-events">${JSON.stringify([seed])}</script>
<template data-sample id="live" data-sample-events="feed-events"><lf-text-document id="log" source="feed"></lf-text-document></template>
</body></html>`;
        const { fs, path: pathService } = yield* Workspace;
        const { pageDir } = yield* setupLivePage;
        yield* writeData(pageDir, {
          feed: { contract: "text-document", run: "a", updated: "", value: "one" },
        });
        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), html);
        const { revision } = yield* activateSource(pageDir);
        const captured = yield* capturePageSnapshot(
          pageDir,
          parseSourceDocument(html),
          revision!,
          { process: false },
        );
        yield* fs.remove(pathService.join(pageDir, "data"), { recursive: true });

        const preview = yield* openPageApp({ snapshot: captured.source });
        const opened = yield* preview.fetch(
          `${preview.origin}${preview.pageRoot}/api/samples`,
          {
            method: "POST",
            headers: {
              Cookie: `${preview.cookieName}=${preview.token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ template: "live" }),
          },
        );
        expect(opened.status).toBe(200);
      }),
  );

  it.effect(
    "serves frozen preview snapshots (including r2 samples) on the same PageServer",
    () =>
      Effect.gen(function* () {
        const { fs, path: pathService } = yield* Workspace;
        const { pageDir } = yield* setupLivePage;

        // Activate r2 with a sample template so preview snapshot runs at r2 (not r1!)
        const r2Html = SAMPLE_PAGE_HTML.replace(
          "Hello from Leaf Effect v4.",
          "Preview Revision 2",
        ).replace("Child body", "Preview r2 child body");
        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), r2Html);
        const r2Act = yield* activateSource(pageDir);
        expect(r2Act.revision).toBe(2);

        const doc = parseSourceDocument(r2Html);
        const captured = yield* capturePageSnapshot(pageDir, doc, 2, {
          process: false,
        });

        const preview = yield* openPageApp({ snapshot: captured.source });
        const cookieHeader = `${preview.cookieName}=${preview.token}`;

        const docRes = yield* preview.fetch(preview.url);
        expect(docRes.status).toBe(200);
        const previewHtml = yield* Effect.promise(() => docRes.text());
        expect(previewHtml).toContain("Preview Revision 2");
        expect(previewHtml).toContain('data-lf-interaction-log="off"');

        // Preview SSE sends one frame and closes immediately
        const newsRes = yield* preview.fetch(
          `${preview.origin}${preview.pageRoot}/api/stream?pages=1`,
          { headers: { Cookie: cookieHeader } },
        );
        expect(newsRes.status).toBe(200);
        const newsText = yield* Effect.promise(() => newsRes.text());
        expect(newsText).toContain("event: freshness");
        expect(newsText).toContain("event: pages");

        // POST /api/event kind:"error" -> 204
        const errEv = yield* preview.fetch(
          `${preview.origin}${preview.pageRoot}/api/event`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ kind: "error", message: "test" }),
          },
        );
        expect(errEv.status).toBe(204);

        // Any other mutation is refused 403 read-only
        const commentEv = yield* preview.fetch(
          `${preview.origin}${preview.pageRoot}/api/event`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              kind: "comment",
              attempt: "ro_attempt_000001",
              revision: 2,
              anchor: { element: "p1", quote: "Preview" },
              text: "Should be refused",
            }),
          },
        );
        expect(commentEv.status).toBe(403);
        const commentJson = (yield* Effect.promise(() => commentEv.json())) as {
          ok: boolean;
          error: string;
          final: boolean;
          attempt: string;
        };
        expect(commentJson).toMatchObject({
          ok: false,
          error: READ_ONLY_MESSAGE,
          final: true,
          attempt: "ro_attempt_000001",
        });

        const draftRefused = yield* preview.fetch(
          `${preview.origin}${preview.pageRoot}/api/draft`,
          {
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
          },
        );
        expect(draftRefused.status).toBe(403);

        // C2 regression: preview sample on r2 serves 200 on both `/` and `/api/state` (not 404!)
        const sampleRes = yield* preview.fetch(
          `${preview.origin}${preview.pageRoot}/api/samples`,
          {
            method: "POST",
            headers: {
              Cookie: cookieHeader,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ template: "demo-sample" }),
          },
        );
        expect(sampleRes.status).toBe(200);
        const sampleCreated = (yield* Effect.promise(() => sampleRes.json())) as {
          url: string;
        };
        const sampleDoc = yield* preview.fetch(`${preview.origin}${sampleCreated.url}`);
        expect(sampleDoc.status).toBe(200);
        const sampleHtml = yield* Effect.promise(() => sampleDoc.text());
        expect(sampleHtml).toContain("Preview r2 child body");
        expect(sampleHtml).toContain('data-lf-interaction-log="off"');
        const sampleState = yield* preview.fetch(
          `${preview.origin}${sampleCreated.url}api/state`,
        );
        expect(sampleState.status).toBe(200);

        const eventsAfter = yield* readEvents(pageDir);
        expect(eventsAfter.filter((e) => e.kind === "comment")).toHaveLength(0);
      }),
  );

  it.effect(
    "delivers updates to an earlier tab even when a second tab connects first, and refreshes SSE when an external bound file changes",
    () =>
      Effect.gen(function* () {
        const { fs, path: pathService } = yield* Workspace;
        const { tempRoot, pageDir } = yield* setupLivePage;

        const notes = pathService.join(tempRoot, "notes");
        const notePath = pathService.join(notes, "external-note.md");
        yield* fs.makeDirectory(notes);
        yield* fs.writeFileString(notePath, "# Version 1\n");
        const canonNotePath = yield* canonicalPath(notePath);
        const bindingsPath = yield* hostBindingsPath(pageDir);
        yield* fs.makeDirectory(pathService.dirname(bindingsPath), {
          recursive: true,
        });
        yield* FILE_BINDINGS_RECORD.write(
          pathService.join(pageDir, FILE_BINDINGS_FILE),
          { bindings: { note: { path: canonNotePath, text: true } } },
        );
        yield* FILE_BINDINGS_RECORD.write(bindingsPath, {
          bindings: { note: { path: canonNotePath, text: true } },
        });

        const server = yield* startPageServer({ pageDir });
        const cookieHeader = `${server.cookieName}=${server.token}`;

        // 1. Tab B connects after an edit and may read it before the broadcaster
        //    does. Tab A must hear of it all the same.
        const tabA = yield* openSseReader(
          `${server.origin}${server.pageRoot}/api/stream`,
          { Cookie: cookieHeader },
        );
        const aFirst = JSON.parse((yield* tabA.nextEvent("freshness")).data) as {
          reading: string;
        };

        yield* fs.writeFileString(notePath, "# Version 2 (before Tab B connects)\n");

        const tabB = yield* openSseReader(
          `${server.origin}${server.pageRoot}/api/stream`,
          { Cookie: cookieHeader },
        );
        const bFirst = JSON.parse((yield* tabB.nextEvent("freshness")).data) as {
          reading: string;
        };
        expect(bFirst.reading).not.toBe(aFirst.reading);

        const hears = (tab: typeof tabA, reading: string) =>
          Effect.gen(function* () {
            while (true) {
              const frame = yield* tab.nextEvent("freshness", 60_000);
              if ((JSON.parse(frame.data) as { reading: string }).reading === reading) {
                return;
              }
            }
          });
        yield* server.notifyChanged;
        yield* hears(tabA, bFirst.reading);

        // 2. An edit to the bound file is itself news, told to both tabs.
        yield* fs.writeFileString(notePath, "# Version 3 (edited outside pageDir)\n");
        const expected = yield* server.source.freshnessToken;
        expect(expected).not.toBe(bFirst.reading);
        yield* hears(tabA, expected);
        yield* hears(tabB, expected);

        // 3. So is one after its folder was replaced, as a branch switch does.
        yield* fs.rename(notes, `${notes}-old`);
        yield* fs.makeDirectory(notes);
        for (const text of ["# Version 4\n", "# Version 5 (longer)\n"]) {
          yield* fs.writeFileString(notePath, text);
          const { reading } = yield* unleasedPageFingerprintMeta(
            yield* canonicalPath(pageDir),
          );
          let heard = "";
          while (!heard.startsWith(reading)) {
            const frame = yield* tabA.nextEvent("freshness", 60_000);
            heard = (JSON.parse(frame.data) as { reading: string }).reading;
          }
        }
      }),
  );

  it.effect(
    "tells an open tab of its claim, its session's turns and dialogs, and not of the session's other records",
    () =>
      Effect.gen(function* () {
        const home = yield* StateHome;
        const sessions = yield* Sessions;
        const { pageDir, tempRoot } = yield* setupLivePage;
        const server = yield* startPageServer({ pageDir });
        const tab = yield* openSseReader(
          `${server.origin}${server.pageRoot}/api/stream`,
          { Cookie: `${server.cookieName}=${server.token}` },
        );
        const reading = unleasedPageFingerprintMeta(pageDir).pipe(
          Effect.map((meta) => meta.reading),
        );
        const hears = Effect.gen(function* () {
          const expected = yield* reading;
          let told = "";
          while (!told.startsWith(expected)) {
            const frame = yield* tab.nextEvent("freshness", 60_000);
            told = (JSON.parse(frame.data) as { reading: string }).reading;
          }
        });

        const session = `tab-${server.serverId}`;
        yield* PAGE_CLAIM.write(home.claimPath(pageDir), {
          page: pageDir,
          ts: yield* DateTime.now,
          id: session,
          generation: "g1",
          acquisition: "a1",
          harness: "claude-code",
          agent: "Claude",
          cwd: tempRoot,
        });
        yield* hears;
        yield* sessions.ensure(session, { kind: "pid", pid: process.pid });
        yield* hears;
        for (const turn of ["t1", "t2", "t3"]) {
          yield* sessions.promptTurn(session, turn);
          yield* hears;
        }

        const before = yield* reading;
        yield* sessions.queueLines(session, ["Leaf: a line for the next prompt."]);
        expect(yield* reading).toBe(before);
        // The call a dialog asks about is drawn on the page.
        const ask = { at: yield* DateTime.now, call: { tool: "Bash" } };
        yield* sessions.updateState(session, (state) =>
          Effect.succeed([{ ...state, asks: [ask] }, undefined] as const),
        );
        yield* hears;
        yield* sessions.endSession(session);
      }),
  );

  it.effect("holds the viewer lease while a tab, not a script, follows the page", () =>
    Effect.gen(function* () {
      const { path: pathService } = yield* Workspace;
      const { pageDir } = yield* setupLivePage;
      const server = yield* startPageServer({ pageDir });
      const follow = (headers: Readonly<Record<string, string>>) =>
        openSseReader(`${server.origin}${server.pageRoot}/api/stream`, {
          Cookie: `${server.cookieName}=${server.token}`,
          ...headers,
        }).pipe(Effect.tap((reader) => reader.nextEvent("freshness")));
      const viewed = FileLock.use((locks) =>
        locks.probeHeld(pathService.join(pageDir, VIEWER_LOCK)),
      );

      yield* follow({});
      expect(yield* viewed).toBe(false);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* follow({ "Leaf-View-Revision": "1" });
          yield* Effect.scoped(follow({ "Leaf-View-Revision": "1" }));
          expect(yield* viewed).toBe(true);
        }),
      );
      // The server hears that the tab has gone a moment after it goes.
      yield* viewed.pipe(
        Effect.repeat({
          while: (held) => held,
          schedule: Schedule.spaced("20 millis"),
        }),
        Effect.timeout("2 seconds"),
      );
    }),
  );

  it.effect("shows an open tab a data file somebody changes by hand", () =>
    Effect.gen(function* () {
      const { fs, path: pathService } = yield* Workspace;
      const { pageDir } = yield* setupLivePage;
      const data = (value: string) => ({
        feed: { contract: "text-document", run: "r", updated: "", value },
      });
      yield* writeData(pageDir, data("as set"));
      const server = yield* startPageServer({ pageDir });
      const tab = yield* openSseReader(
        `${server.origin}${server.pageRoot}/api/stream`,
        {
          Cookie: `${server.cookieName}=${server.token}`,
        },
      );
      const shown = server.source.stateFor(undefined).pipe(
        Effect.map((state) => {
          const feed = state.data.sources?.["feed"];
          return feed !== undefined && "value" in feed ? feed.value : undefined;
        }),
      );
      expect(yield* shown).toBe("as set");
      const first = (yield* tab.nextEvent("freshness")).data;

      const file = pathService.join(pageDir, "data", "feed.json");
      const saved = yield* fs.readFileString(file);
      yield* fs.writeFileString(file, saved.replace("as set", "by hand"));
      let told = first;
      while (told === first) told = (yield* tab.nextEvent("freshness", 60_000)).data;
      expect(yield* shown).toBe("by hand");
    }),
  );

  it.effect(
    "tells an open tab of every save after the page's folders are replaced",
    () =>
      Effect.gen(function* () {
        const { fs, path: pathService } = yield* Workspace;
        const { tempRoot, pageDir } = yield* setupLivePage;
        const files = pathService.join(pageDir, "page");
        const style = pathService.join(files, "parts", "style.css");
        yield* fs.makeDirectory(pathService.dirname(style), { recursive: true });
        yield* fs.writeFileString(style, "");

        const server = yield* startPageServer({ pageDir });
        const openTab = openSseReader(`${server.origin}${server.pageRoot}/api/stream`, {
          Cookie: `${server.cookieName}=${server.token}`,
        });
        let tab = yield* openTab;
        // A reading taken while a folder is gone fails, which breaks the stream off
        // (`sse.ts`), so reopen it as a tab does.
        const nextNews = Effect.suspend(() => tab.nextEvent("freshness", 60_000)).pipe(
          Effect.catchDefect((defect) =>
            (defect as { code?: unknown }).code === "ECONNRESET"
              ? Effect.gen(function* () {
                  tab = yield* openTab;
                  return yield* tab.nextEvent("freshness", 60_000);
                })
              : Effect.die(defect),
          ),
        );

        const copied = pathService.join(tempRoot, "copied");
        const replacements = {
          "page/ removed and copied in": Effect.gen(function* () {
            yield* fs.copy(files, copied);
            yield* fs.remove(files, { recursive: true });
            yield* fs.copy(copied, files);
          }),
          "page/ moved aside and another moved in": Effect.gen(function* () {
            yield* fs.rename(files, pathService.join(tempRoot, "aside"));
            yield* fs.rename(copied, files);
          }),
          "a folder in page/ removed and made again": Effect.gen(function* () {
            yield* fs.remove(pathService.dirname(style), { recursive: true });
            yield* fs.makeDirectory(pathService.dirname(style));
          }),
          "the page's folder moved away and copied back": Effect.gen(function* () {
            const away = pathService.join(tempRoot, "away");
            yield* fs.rename(pageDir, away);
            yield* fs.copy(away, pageDir);
          }),
        };
        // The replacement's own events can tell of the first saves, so save more often
        // than it has events left to tell.
        for (const [replaced, replace] of Object.entries(replacements)) {
          yield* replace;
          for (let save = 1; save <= 10; save++) {
            yield* fs.writeFileString(style, `/* ${replaced}: ${"+".repeat(save)} */`);
            const { reading } = yield* unleasedPageFingerprintMeta(pageDir);
            let told = "";
            while (!told.startsWith(reading)) {
              const frame = yield* nextNews;
              told = (JSON.parse(frame.data) as { reading: string }).reading;
            }
          }
        }
      }),
  );

  it.effect(
    "serves pages with stray text or <p> inside <head> cleanly, and returns a non-empty 500 with server_fault log on unexpected render defects",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const pageDir = yield* canonicalPath(at("page"));
        yield* cmdInit(pageDir);

        // 1. Stray text inside <head> (parse5 implies <body> early, losing
        //    body's tree startTag location) still serves HTTP 200 cleanly.
        const strayTextHtml =
          "<!doctype html>\n" +
          '<html lang="en"><head><title>Stray</title>\n' +
          "a stray line\n" +
          "<style>p { color: teal }</style></head>\n" +
          '<body><main class="layout-column"><h1>A plan</h1><p id="one">The first line.</p></main></body></html>';
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          strayTextHtml,
        );
        const server = yield* openPageApp({ pageDir });
        const cookieHeader = `${server.cookieName}=${server.token}`;

        const strayTextRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/`,
          {
            headers: { Cookie: cookieHeader },
          },
        );
        expect(strayTextRes.status).toBe(200);
        const strayTextBody = yield* Effect.promise(() => strayTextRes.text());
        expect(strayTextBody).toContain('data-lf-layout="column"');
        expect(strayTextBody).toContain("<style>p { color: teal }</style>");
        expect(strayTextBody).toContain(
          '<template id="lf-source"><main class="layout-column"><h1>A plan</h1><p id="one">The first line.</p></main>',
        );

        // 2. Stray <p> inside <head> also serves HTTP 200 cleanly.
        const strayParaHtml =
          "<!doctype html>\n" +
          '<html lang="en"><head><title>Stray Para</title>\n' +
          "<p>stray paragraph</p>\n" +
          "<style>p { color: navy }</style></head>\n" +
          '<body><main class="layout-column"><h1>Still opens</h1><p id="two">Second line.</p></main></body></html>';
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          strayParaHtml,
        );
        const strayParaRes = yield* server.fetch(
          `${server.origin}${server.pageRoot}/`,
          {
            headers: { Cookie: cookieHeader },
          },
        );
        expect(strayParaRes.status).toBe(200);
        const strayParaBody = yield* Effect.promise(() => strayParaRes.text());
        expect(strayParaBody).toContain("<style>p { color: navy }</style>");
        expect(strayParaBody).toContain(
          '<template id="lf-source"><main class="layout-column"><h1>Still opens</h1><p id="two">Second line.</p></main>',
        );

        const events = yield* readEvents(pageDir);
        const rev1 = events.find((ev) => ev.kind === "activation" && ev.revision === 1);
        expect(rev1?.activation).toBeDefined();
        const rev1DocName = `${rev1!.activation}.html`;

        // Overwrite captured revision HTML files with a defect-triggering doc
        // (no explicit <body>) before starting a fresh app with an empty RevisionCache.
        const revDir = pathService.join(pageDir, "revisions");
        const revEntries = yield* fs.readDirectory(revDir);
        expect(revEntries.some((name) => name.endsWith(".html"))).toBe(true);
        for (const entry of revEntries) {
          if (entry.endsWith(".html")) {
            yield* fs.writeFileString(
              pathService.join(revDir, entry),
              "<!doctype html><html><head><title>Broken</title></head><main>No body tag</main></html>",
            );
          }
        }

        // 3. Unexpected render defect (missing explicit <body> in a stored
        //    revision artifact) never answers with an empty 500: returns a
        //    non-empty JSON error body AND logs `server_fault` in observations.jsonl.
        const brokenServer = yield* openPageApp({ pageDir }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.fresh(RevisionCache.layer),
              Layer.fresh(SharedServingRuntimeLayer),
            ),
          ),
        );
        const brokenRes = yield* brokenServer.fetch(
          `${brokenServer.origin}${brokenServer.pageRoot}/revisions/${rev1DocName}`,
          { headers: { Cookie: `${brokenServer.cookieName}=${brokenServer.token}` } },
        );
        expect(brokenRes.status).toBe(500);
        const brokenBody = yield* Effect.promise(() => brokenRes.text());
        expect(brokenBody.length).toBeGreaterThan(0);
        expect(JSON.parse(brokenBody)).toEqual({
          error: "document has no explicit <body>",
        });

        const obs = yield* readObservations(pageDir, {
          types: ["server_fault"],
        });
        expect(obs.length).toBeGreaterThanOrEqual(1);
        expect(String(obs[obs.length - 1]!["detail"])).toContain(
          "document has no explicit <body>",
        );
      }),
  );
});

it.layer(PageServerTestLayer, {
  excludeTestServices: true,
  buildPerTest: true,
})("what a live page's server answers", (it) => {
  it.effect("tells the person whose act it refuses in words meant for them", () =>
    onLivePage(({ post }) =>
      Effect.gen(function* () {
        interface Answer {
          readonly error: string;
          readonly findings: ReadonlyArray<Record<string, unknown>>;
          readonly event: { readonly id: string };
        }
        const say = (event: unknown) =>
          post("/api/event", event).pipe(Effect.flatMap(json<Answer>));

        const gone = yield* say({ kind: "resolve", thread: "ffffffff" });
        expect(gone.error).toBe("The comment that started this thread was deleted");
        expect(gone.findings).toEqual([
          {
            code: "missing-thread",
            severity: "error",
            values: { kind: "resolve", thread: "ffffffff" },
          },
        ]);

        const comment = yield* say({ kind: "comment", revision: 1, text: "Hi" });
        const undo = { kind: "undo", undoes: comment.event.id };
        yield* say(undo);
        expect((yield* say(undo)).error).toBe("This has already been undone");
        const reply = {
          kind: "reply",
          parent: comment.event.id,
          revision: 1,
          emoji: "👍",
        };
        expect((yield* say(reply)).error).toBe("The message this answers was deleted");

        expect((yield* say({ kind: "undo", undoes: "none" })).error).toBe(
          "unknown undoes 'none'",
        );
      }),
    ),
  );

  it.effect("records what a sample's requests did, less its housekeeping", () =>
    onLivePage(({ ask, pageDir, post }) =>
      Effect.gen(function* () {
        const created = yield* post("/api/samples", { template: "demo-sample" });
        const { page } = yield* json<{ readonly page: string }>(created);
        expect((yield* post(`${page}/api/event`, { kind: "comment" })).status).toBe(
          400,
        );
        expect((yield* ask(`${page}/favicon.ico`)).status).toBe(200);
        const requests = (yield* readObservations(pageDir))
          .filter((entry) => entry["type"] === "request")
          .map(({ method, path, status }) => ({ method, path, status }));
        expect(requests).toEqual([
          { method: "POST", path: "/api/samples", status: 200 },
          { method: "POST", path: `${page}/api/event`, status: 400 },
        ]);
      }),
    ),
  );

  it.effect("finds a file beside a bound file by its whole path", () =>
    onLivePage(
      ({ ask, pageDir, tempRoot }) =>
        Effect.gen(function* () {
          const beside = (path: string) =>
            ask(`/api/files/note/relative?path=${encodeURIComponent(path)}`);
          const found = yield* beside(`${tempRoot}/tool.py`);
          expect(found.status).toBe(200);
          expect(yield* Effect.promise(() => found.text())).toBe("print(1)\n");
          // A page's pictures load with it, so only one that failed is worth recording.
          yield* beside(`${tempRoot}/gone.png`);
          const requests = yield* readObservations(pageDir, { types: ["request"] });
          expect(requests.map(({ status }) => status)).toEqual([404]);
        }),
      bindNote,
    ),
  );

  it.effect(
    "downloads a bound document as it stands on disk, and nothing beside it",
    () =>
      onLivePage(
        ({ ask, pageDir, tempRoot }) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            const letter = pathService.join(tempRoot, "Anaïs's letter (2).docx");
            for (const edit of [1, 2]) {
              const written = Uint8Array.of(0x50, 0x4b, 0, 0xff, edit);
              yield* fs.writeFile(letter, written);
              if (edit === 1) yield* bindFile(pageDir, "letter", letter);
              const got = yield* ask("/files/letter");
              expect(got.headers.get("content-disposition")).toBe(
                "attachment; filename*=UTF-8''Ana%C3%AFs%27s%20letter%20%282%29.docx",
              );
              expect(yield* bytes(got)).toEqual(written);
            }
            // Nothing on the page reads the document as text, so nobody hears that it isn't.
            const state = (yield* cmdPageState(pageDir)) as WholePageState;
            expect(state.data.errors).toEqual([]);

            const status = (path: string) =>
              ask(path).pipe(Effect.map((response) => response.status));
            const beside = status("/api/files/letter/relative?path=tool.py");
            expect(yield* beside).toBe(404);
            expect(yield* status("/files/tool")).toBe(404);

            // Whatever becomes of it, a file that wasn't text when it was bound opens nothing.
            yield* fs.writeFileString(letter, "text now\n");
            expect(yield* beside).toBe(404);
            yield* fs.remove(letter);
            expect([yield* status("/files/letter"), yield* beside]).toEqual([404, 404]);
            yield* fs.symlink(pathService.join(tempRoot, "tool.py"), letter);
            expect([yield* status("/files/letter"), yield* beside]).toEqual([404, 404]);
          }),
        bindNote,
      ),
  );

  it.effect(
    "keeps the files a page binds in its own folder to that folder, links followed",
    () =>
      onLivePage(
        ({ ask, pageDir }) =>
          Effect.gen(function* () {
            const status = (path: string) =>
              ask(`/api/files/${path}`).pipe(Effect.map((response) => response.status));
            expect(yield* status("own")).toBe(200);
            expect(yield* status("own/relative?path=beside.md")).toBe(200);
            expect(yield* status("own/relative?path=../tool.py")).toBe(404);
            expect(yield* status("later/relative?path=beside.md")).toBe(404);
            expect(yield* json(yield* ask("/api/files/linked"))).toBeNull();
            expect(yield* status("linked/relative?path=tool.py")).toBe(404);
            const { linked } = yield* grantedFiles(pageDir);
            expect(linked?.error).toContain("leaf file bind");
          }),
        (pageDir, tempRoot) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            const inPage = (name: string) => pathService.join(pageDir, name);
            yield* fs.writeFileString(
              pathService.join(tempRoot, "notes.md"),
              "# Note\n",
            );
            yield* fs.writeFileString(
              pathService.join(tempRoot, "tool.py"),
              "print(1)\n",
            );
            yield* fs.symlink(
              pathService.join(tempRoot, "notes.md"),
              inPage("linked.md"),
            );
            yield* fs.writeFileString(inPage("own.md"), "# Own\n");
            yield* fs.writeFileString(inPage("beside.md"), "# Beside\n");
            yield* FILE_BINDINGS_RECORD.write(inPage(FILE_BINDINGS_FILE), {
              bindings: {
                own: { path: "own.md", text: true },
                later: { path: "later.md", text: true },
                linked: { path: "linked.md", text: true },
              },
            });
          }),
      ),
  );

  it.effect("serves a picture beside a page's own file in Leaf's state folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const stateRoot = yield* stateHomeRoot();
      yield* fs.makeDirectory(stateRoot, { recursive: true });
      yield* fs.writeFileString(pathService.join(stateRoot, "secret.json"), "{}");
      const openOwn = Effect.fnUntraced(function* (pageDir: string) {
        const inPage = (name: string) => pathService.join(pageDir, name);
        yield* cmdInit(pageDir, { selected: [] });
        yield* fs.writeFileString(inPage("index.html"), SAMPLE_PAGE_HTML);
        yield* fs.writeFileString(inPage("own.md"), "![A chart](chart.svg)\n");
        yield* fs.writeFileString(inPage("chart.svg"), "<svg/>");
        yield* FILE_BINDINGS_RECORD.write(inPage(FILE_BINDINGS_FILE), {
          bindings: { own: { path: "own.md", text: true } },
        });
        yield* activateSource(pageDir);
        const server = yield* openPageApp({ pageDir: yield* canonicalPath(pageDir) });
        return (path: string) =>
          askOf(server, `/api/files/own/relative?path=${path}`).pipe(
            Effect.map((response) => response.status),
          );
      });
      const inside = yield* openOwn(pathService.join(stateRoot, "pages", "own"));
      expect(yield* inside("chart.svg")).toBe(200);
      expect(yield* inside("../../secret.json")).toBe(404);
      const around = yield* openOwn(pathService.dirname(stateRoot));
      expect(yield* around("chart.svg")).toBe(200);
      expect(yield* around(`${pathService.basename(stateRoot)}/secret.json`)).toBe(404);
    }),
  );

  it.effect(
    "serves a page's own folder whose name differs from Leaf's only in case",
    () =>
      onLivePage(
        ({ ask, post }) =>
          Effect.gen(function* () {
            const own = yield* ask("/Media/x.txt");
            expect(own.status).toBe(200);
            expect(yield* Effect.promise(() => own.text())).toBe("mine");
            expect((yield* ask("/api/State")).status).toBe(404);
            expect((yield* ask("/api/state/")).status).toBe(404);
            expect((yield* post("/api/Event", {})).status).toBe(404);
          }),
        (pageDir) => writePageFile(pageDir, "Media/x.txt", "mine"),
      ),
  );

  it.effect(
    "answers a byte range of a recording the page ships or a bound file sits beside",
    () =>
      onLivePage(
        ({ ask, pageDir, server, tempRoot }) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            const opened = yield* ask("/");
            const html = yield* Effect.promise(() => opened.text());
            const [pinned = ""] =
              /\/revisions\/[^"/]+\/page\/clip\.mp4/.exec(html) ?? [];
            for (const path of [
              "/page/clip.mp4",
              "/clip.mp4",
              pinned,
              "/api/files/note/relative?path=clip.mp4",
            ]) {
              const whole = yield* ask(path);
              expect(whole.headers.get("accept-ranges"), path).toBe("bytes");
              expect((yield* bytes(whole)).byteLength, path).toBe(1000);
              const part = yield* ask(path, { headers: { Range: "bytes=10-19" } });
              expect(part.status, path).toBe(206);
              expect(part.headers.get("content-range"), path).toBe("bytes 10-19/1000");
              expect(part.headers.get("content-type"), path).toBe("video/mp4");
              expect(yield* bytes(part), path).toEqual(CLIP.slice(10, 20));
              const tail = yield* ask(path, { headers: { Range: "bytes=-5" } });
              expect(yield* bytes(tail), path).toEqual(CLIP.slice(995));
              const past = yield* ask(path, { headers: { Range: "bytes=1000-" } });
              expect(past.status, path).toBe(416);
            }

            // Recordings ingested via cmdMedia: MIME per format, If-Range fallback, HEAD Content-Length, and 401 auth.
            const data = new TextEncoder().encode("0123456789");
            const formats: ReadonlyArray<readonly [string, string]> = [
              [".mp4", "video/mp4"],
              [".webm", "video/webm"],
              [".mp3", "audio/mpeg"],
              [".m4a", "audio/mp4"],
              [".ogg", "audio/ogg"],
              [".wav", "audio/wav"],
            ];
            const ingestedPaths: Array<readonly [string, string]> = [];
            for (const [suffix, mime] of formats) {
              const src = pathService.join(tempRoot, `rec${suffix.toUpperCase()}`);
              yield* fs.writeFile(src, data);
              const [ingested] = yield* cmdMedia(pageDir, [src]);
              ingestedPaths.push([ingested!.path, mime]);
            }
            for (const [mediaPath, mime] of ingestedPaths) {
              const whole = yield* ask(mediaPath);
              expect(whole.status, mediaPath).toBe(200);
              expect(whole.headers.get("content-type"), mediaPath).toBe(mime);
              expect(whole.headers.get("accept-ranges"), mediaPath).toBe("bytes");
              expect(yield* bytes(whole), mediaPath).toEqual(data);
            }
            const [sampleMedia] = ingestedPaths[0]!;
            const mismatchedIfRange = yield* ask(sampleMedia, {
              headers: { Range: "bytes=2-5", "If-Range": '"other"' },
            });
            expect(mismatchedIfRange.status).toBe(200);
            expect(yield* bytes(mismatchedIfRange)).toEqual(data);

            const head = yield* ask(sampleMedia, {
              method: "HEAD",
              headers: { Range: "bytes=2-5" },
            });
            expect(head.status).toBe(206);
            expect((yield* bytes(head)).byteLength).toBe(0);
            expect(head.headers.get("content-length")).toBe("4");

            expect(
              (yield* server.fetch(`${server.origin}${server.pageRoot}${sampleMedia}`))
                .status,
            ).toBe(401);
          }),
        (pageDir, tempRoot) =>
          Effect.gen(function* () {
            yield* bindNote(pageDir, tempRoot);
            yield* writePageFile(pageDir, "clip.mp4", CLIP);
            const page = SAMPLE_PAGE_HTML.replace(
              "</main>",
              '<video src="page/clip.mp4" controls></video></main>',
            );
            const fs = yield* FileSystem.FileSystem;
            yield* fs.writeFileString(`${pageDir}/index.html`, page);
            yield* fs.writeFile(`${tempRoot}/clip.mp4`, CLIP);
          }),
      ),
  );

  it.effect(
    "sends each file with its usual type, and text beside a bound file as plain text",
    () =>
      onLivePage(
        ({ ask }) =>
          Effect.gen(function* () {
            const typeOf = (path: string) =>
              Effect.map(ask(path), (response) => response.headers.get("content-type"));
            expect(yield* typeOf("/page/rows.csv")).toBe("text/csv; charset=utf-8");
            expect(yield* typeOf("/page/tool.py")).toBe("text/x-python; charset=utf-8");
            expect(yield* typeOf("/page/icon.ico")).toBe("image/x-icon");
            expect(yield* typeOf("/page/data.unknown")).toBe(
              "application/octet-stream",
            );

            const beside = (name: string) =>
              typeOf(`/api/files/note/relative?path=${name}`);
            const plain = "text/plain; charset=utf-8";
            for (const name of [
              "tool.py",
              "app.ts",
              "run.log",
              "fix.patch",
              "Makefile",
            ]) {
              expect(yield* beside(name), name).toBe(plain);
            }
            expect(yield* beside("clip.mov")).toBe("video/quicktime");
            expect(yield* beside("rows.json")).toBe("application/json");
          }),
        (pageDir, tempRoot) =>
          Effect.gen(function* () {
            yield* bindNote(pageDir, tempRoot);
            const names = ["rows.csv", "tool.py", "icon.ico", "data.unknown"];
            for (const name of names) yield* writePageFile(pageDir, name, "a,b\n");
            const fs = yield* FileSystem.FileSystem;
            for (const name of [
              "app.ts",
              "run.log",
              "fix.patch",
              "Makefile",
              "rows.json",
            ]) {
              yield* fs.writeFileString(`${tempRoot}/${name}`, "[]\n");
            }
            yield* fs.writeFile(`${tempRoot}/clip.mov`, CLIP);
          }),
      ),
  );

  it.effect("opens a link to a page's file at one address, as it stands now", () =>
    onLivePage(
      ({ ask, server, pageDir }) =>
        Effect.gen(function* () {
          const text = (response: Response) => Effect.promise(() => response.text());
          const opened = Effect.fnUntraced(function* () {
            const html = yield* text(yield* ask("/"));
            const link = /href="([^"]*planner\.html)"/.exec(html)![1]!;
            const frame = /<iframe src="([^"]*)"/.exec(html)![1]!;
            // A browser sends a link's `Referer` again as the user reloads what it opened.
            const at = (address: string) =>
              ask(address.slice(server.pageRoot.length), {
                headers: {
                  Referer: `${server.origin}${server.pageRoot}/versions/v1.html`,
                },
              }).pipe(Effect.flatMap(text));
            return { link, frame, tool: yield* at(link), framed: yield* at(frame), at };
          });
          yield* cmdStamp(pageDir, "First version");
          const first = yield* opened();
          expect(first.tool).toBe("15 days");

          yield* writePageFile(pageDir, "planner.html", "23 days");
          yield* activateSource(pageDir);
          const second = yield* opened();
          expect(second.link).toBe(first.link);
          expect(second.tool).toBe("23 days");
          // What the page loads stays with the revision that names it.
          expect(second.frame).not.toBe(first.frame);
          expect(second.framed).toBe("23 days");
          expect(yield* second.at(first.frame)).toBe("15 days");

          // The version that links to a file the page has dropped still opens its own.
          const fs = yield* FileSystem.FileSystem;
          yield* fs.remove(`${pageDir}/page/planner.html`);
          yield* fs.writeFileString(`${pageDir}/index.html`, SAMPLE_PAGE_HTML);
          yield* activateSource(pageDir);
          // It goes to that version's own address, which its other files stand beside.
          const dropped = yield* ask(
            `${first.link.slice(server.pageRoot.length)}?plan=b`,
            {
              headers: {
                Referer: `${server.origin}${server.pageRoot}/versions/v1.html`,
              },
            },
          );
          expect(dropped.headers.get("location")).toBe(
            `${first.frame.split("?")[0]}?plan=b`,
          );
        }),
      (pageDir) =>
        Effect.gen(function* () {
          yield* writePageFile(pageDir, "planner.html", "15 days");
          const fs = yield* FileSystem.FileSystem;
          yield* fs.writeFileString(
            `${pageDir}/index.html`,
            SAMPLE_PAGE_HTML.replace(
              "</main>",
              '<a href="/page/planner.html">Try it</a><iframe src="/page/planner.html" title="Planner"></iframe></main>',
            ),
          );
        }),
    ),
  );

  // Real TCP server proves `BunHttpServer.make`'s `maxRequestBodySize` overrides Bun's 128 MiB default.
  it.effect("says why it refuses an upload of any size", () =>
    Effect.gen(function* () {
      const { pageDir } = yield* setupLivePage;
      const server = yield* startPageServer({ pageDir });
      const body = new Uint8Array(130 * 1024 * 1024);
      body.set(MINIMAL_PNG);
      const refused = yield* askOf(server, "/api/media", {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body,
      });
      expect(refused.status).toBe(400);
      expect(yield* json(refused)).toEqual({
        error: "image exceeds the 50 MiB limit",
      });
    }),
  );

  it.effect("takes a full-screen screenshot larger than any other post", () =>
    onLivePage(({ ask }) =>
      Effect.gen(function* () {
        const screenshot = new Uint8Array(14 * 1024 * 1024);
        screenshot.set(MINIMAL_PNG);
        const kept = yield* ask("/api/media", {
          method: "POST",
          headers: { "Content-Type": "image/png" },
          body: screenshot,
        });
        expect(kept.status).toBe(200);
      }),
    ),
  );

  it.effect("names what failed when an event can't be written", () =>
    onLivePage(({ pageDir, post }) =>
      Effect.gen(function* () {
        const comment = {
          kind: "comment",
          revision: 1,
          text: "Hi",
          attempt: "full_disk_000001",
        };
        const full = "No space left on device";
        const writes = vi.spyOn(fsOps, "appendFdAtomic").mockImplementationOnce((fd) =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "Unknown",
              module: "FileSystem",
              method: "append",
              pathOrDescriptor: fd,
              cause: Object.assign(new Error("ENOSPC"), {
                errno: -os.constants.errno.ENOSPC,
              }),
            }),
          ),
        );
        const failed = yield* post("/api/event", comment).pipe(
          Effect.ensuring(Effect.sync(() => writes.mockRestore())),
        );
        expect(failed.status).toBe(500);
        expect(yield* json(failed)).toEqual({
          ok: false,
          error: full,
          attempt: comment.attempt,
        });
        const [fault] = yield* readObservations(pageDir, { types: ["server_fault"] });
        expect(fault?.["detail"]).toContain(full);
        expect(fault?.["path"]).toBe("/api/event");

        expect((yield* post("/api/event", comment)).status).toBe(200);
      }),
    ),
  );

  it.effect("shows a tab a page with no valid save yet as one to wait for", () =>
    Effect.gen(function* () {
      const { at, fs, path: pathService } = yield* Workspace;
      const pageDir = at("unsaved");
      yield* cmdInit(pageDir, { selected: [] });
      const server = yield* openPageApp({ pageDir: yield* canonicalPath(pageDir) });
      const open = askOf(server, "/", { headers: { Accept: "text/html" } });
      const waiting = yield* Effect.flatMap(open, (answer) =>
        Effect.promise(() => answer.text()),
      );
      expect(waiting).toContain("Not ready yet");
      expect(waiting).toContain("http-equiv=refresh");
      yield* fs.writeFileString(
        pathService.join(pageDir, "index.html"),
        SAMPLE_PAGE_HTML,
      );
      yield* activateSource(pageDir);
      expect((yield* open).headers.get("leaf-document")).toBe("1");
    }),
  );

  it.effect(
    "says that a deleted page is gone, and brings none of its folder back",
    () =>
      onLivePage(({ ask, pageDir, post }) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* fs.remove(pageDir, { recursive: true });
          expect((yield* ask("/api/state")).status).toBe(410);
          const said = { kind: "comment", revision: 1, text: "Still there?" };
          expect((yield* post("/api/event", said)).status).toBe(410);
          const opened = yield* ask("/", { headers: { Accept: "text/html" } });
          expect(yield* Effect.promise(() => opened.text())).toContain("Page deleted");
          expect(yield* fs.exists(pageDir)).toBe(false);
        }),
      ),
  );

  it.effect("answers a browser without naming the machine's folders", () =>
    onLivePage(({ ask, pageDir, post, tempRoot }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const words = (response: Response) => Effect.promise(() => response.text());

        const layer = pathService.join(pageDir, "layer.json");
        const authored = yield* fs.readFileString(layer);
        yield* fs.writeFileString(layer, "{");
        const failing = yield* words(yield* ask("/api/state"));
        expect(failing).toContain("layer.json is not a JSON record");
        expect(failing).not.toContain(tempRoot);
        const older = "leaf-layer/0.1";
        yield* fs.writeFileString(layer, authored.replace(/leaf-layer\/\d+/, older));
        const refused = yield* words(
          yield* post("/api/event", { kind: "comment", revision: 1, text: "Hi" }),
        );
        expect(refused).toContain(`leaf page init ${pathService.basename(pageDir)}\``);
        expect(refused).not.toContain(tempRoot);
        yield* fs.writeFileString(layer, authored);

        const log = pathService.join(pageDir, "events.jsonl");
        yield* fs.rename(log, `${log}.aside`);
        const comment = { kind: "comment", revision: 1, text: "Hi" };
        for (const faulted of [
          yield* ask("/"),
          yield* ask("/api/state"),
          yield* post("/api/event", comment),
        ]) {
          const answer = yield* words(faulted);
          expect(answer).toContain("error");
          expect(answer).not.toContain(tempRoot);
        }
      }),
    ),
  );

  it.effect(
    "serves authored documents with embedded 500 state answers when state fails to read, and recovers once readable",
    () =>
      onLivePage(({ ask, pageDir }) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const htmlOf = (res: Response) => Effect.promise(() => res.text());

          const initState = (yield* json(yield* ask("/api/state"))) as {
            readonly active: { readonly url: string };
          };
          const rev1Url = initState.active.url;

          // 1. Malformed event line causing an unexpected defect in state folding
          //    still serves GET / and GET /revisions/... as HTTP 200 HTML with an
          //    embedded 500 answer, while GET /api/state returns HTTP 500.
          const eventsPath = pathService.join(pageDir, "events.jsonl");
          const validEvents = yield* fs.readFileString(eventsPath);
          yield* fs.writeFileString(
            eventsPath,
            `${validEvents}{"kind":"action","author":"user"}\n`,
          );

          const rootRes = yield* ask("/");
          expect(rootRes.status).toBe(200);
          const rootHtml = yield* htmlOf(rootRes);
          expect(rootHtml).toContain("Hello from Leaf Effect v4.");
          expect(rootHtml).toContain('"status":500');

          const revRes = yield* ask(rev1Url);
          expect(revRes.status).toBe(200);
          const revHtml = yield* htmlOf(revRes);
          expect(revHtml).toContain("Hello from Leaf Effect v4.");
          expect(revHtml).toContain('"status":500');

          const badStateRes = yield* ask("/api/state");
          expect(badStateRes.status).toBe(500);

          // Restoring events.jsonl recovers cleanly.
          yield* fs.writeFileString(eventsPath, validEvents);
          expect((yield* ask("/api/state")).status).toBe(200);

          // 2. Typed RefusedError during state reading or revision loading
          //    (activation naming a missing revision artifact) returns HTTP 500
          //    (not 400) on /api/state, and HTTP 200 HTML with an embedded 500
          //    answer on /revisions/....
          yield* fs.writeFileString(
            eventsPath,
            `${validEvents}{"id":"e_missing_rev","kind":"activation","author":"page","ts":"2026-12-24T00:00:00Z","revision":2,"activation":"r2-0000000000000000"}\n`,
          );

          const missingStateRes = yield* ask("/api/state");
          expect(missingStateRes.status).toBe(500);

          const rev1DuringFaultRes = yield* ask(rev1Url);
          expect(rev1DuringFaultRes.status).toBe(200);
          const rev1DuringFaultHtml = yield* htmlOf(rev1DuringFaultRes);
          expect(rev1DuringFaultHtml).toContain("Hello from Leaf Effect v4.");
          expect(rev1DuringFaultHtml).toContain('"status":500');

          yield* fs.writeFileString(eventsPath, validEvents);
          expect((yield* ask("/api/state")).status).toBe(200);
        }),
      ),
  );

  it.effect(
    "keeps HTML typed by the user via /api/event as plain words with no logged fragment",
    () =>
      onLivePage(({ pageDir, post }) =>
        Effect.gen(function* () {
          const res = yield* post("/api/event", {
            kind: "comment",
            revision: 1,
            text: 'hi\n\n<lf-diagram id="q">\n<pre>graph LR\n  A --> B</pre></lf-diagram>',
          });
          expect(res.status).toBe(200);
          const events = yield* readEvents(pageDir);
          const message = events.at(-1)!;
          expect(message.author).toBe("user");
          expect(loggedFragment(message)).toBeNull();
        }),
      ),
  );

  it.effect(
    "handles head boundaries (style </head> & U+2028), escape paths, forged fields, design/drawing/malformed events, re-vendored vocabulary, and vendor overrides",
    () =>
      Effect.gen(function* () {
        const { at, dir: tempRoot, fs, path: pathService } = yield* Workspace;
        const runtime = yield* ServingRuntime;
        const pageDir = at("page");
        yield* cmdInit(pageDir, { selected: ["default"] });
        const baseHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Backfill plan\u2028Q3</title>
  <style>.probe::before { content: "</head>"; }</style>
  </head>
<body>
  <main>
    <section id="plan">
      <h2>Plan</h2>
      ${defaultPackageRegistry["lf-board"].example}
    </section>
  </main>
</body>
</html>`;
        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), baseHtml);
        const server = yield* openPageApp({ pageDir });
        const ask: LivePage["ask"] = (path, init) => askOf(server, path, init);
        const postRaw = (raw: string) =>
          ask("/api/event", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: raw,
          });

        // Draft is live immediately while /versions/v1.html is still 404 before stamp.
        const draftRes = yield* ask("/");
        expect(draftRes.status).toBe(200);
        expect(yield* Effect.promise(() => draftRes.text())).toContain("lf-board");
        expect((yield* ask("/versions/v1.html")).status).toBe(404);

        yield* cmdStamp(pageDir, "cut");
        const stampedRes = yield* ask("/", { redirect: "manual" });
        expect(stampedRes.status).toBe(200);
        expect(stampedRes.headers.get("location")).toBeNull();
        expect(stampedRes.headers.get("content-security-policy")).toBeNull();
        expect(stampedRes.headers.get("x-content-type-options")).toBe("nosniff");
        const body = yield* Effect.promise(() => stampedRes.text());
        const loaded = yield* loadRevision(pageDir, 1);
        const executing = yield* runtime.executing(loaded.artifact, pageDir);
        const marker =
          `<meta name="lf-revision" content="1" data-lf-runtime>` +
          `<meta name="lf-reload-digest" content="${executing.reloadDigest}" data-lf-runtime>` +
          `<meta name="lf-version" content="1" data-lf-runtime>`;
        const assetRoot = `${server.pageRoot}/revisions/${executing.identity}`;
        const entry = `<script type="module" data-lf-runtime>import { boot } from "${assetRoot}/leaf.js";`;
        expect(body.split(marker).length - 1).toBe(1);
        expect(body).toContain(`<head><meta charset="utf-8" data-lf-runtime>${marker}`);
        expect(body.indexOf(marker)).toBeLessThan(body.indexOf(entry));
        expect(body.indexOf(entry)).toBeLessThan(body.indexOf("<style>.probe::before"));
        expect(body).toContain("<title>Backfill plan\u2028Q3</title>");
        const themeRes = yield* ask(`/revisions/${executing.identity}/theme.css`);
        expect(themeRes.status).toBe(200);
        expect(yield* bytes(themeRes)).toEqual(
          new Uint8Array(executing.resources.get("/theme.css")!.data),
        );

        const pinnedRes = yield* ask("/versions/v1.html");
        expect(pinnedRes.status).toBe(200);
        expect(pinnedRes.headers.get("content-security-policy")).toBeNull();
        expect(yield* Effect.promise(() => pinnedRes.text())).toContain(marker);
        expect(yield* fs.exists(pathService.join(pageDir, "versions"))).toBe(false);

        // Registry and every render probe serve 200; log, traversal, and symlink escape return 404.
        for (const okPath of ["/registry.json", ...runtime.probes.keys()]) {
          expect((yield* ask(okPath)).status, okPath).toBe(200);
        }
        const outside = pathService.join(tempRoot, "outside.js");
        yield* fs.writeFileString(outside, "not part of the page");
        yield* fs.makeDirectory(pathService.join(pageDir, "vendor"), {
          recursive: true,
        });
        yield* fs.symlink(outside, pathService.join(pageDir, "vendor", "escape.js"));
        for (const blockedPath of [
          "/events.jsonl",
          "/vendor",
          "/vendor/",
          "/../secret",
          "/vendor/../../outside.js",
          "/vendor/escape.js",
        ]) {
          expect((yield* ask(blockedPath)).status, blockedPath).toBe(404);
        }

        // Browser POST /api/event strips forged fields and stamps author=user.
        const forgedRes = yield* postRaw(
          JSON.stringify({
            kind: "comment",
            id: "c9",
            author: "agent",
            agent: "Codex",
            session: "s-forged",
            ts: "1900-01-01T00:00:00Z",
            seq: 99,
            revision: 1,
            text: "hm",
          }),
        );
        expect(forgedRes.status).toBe(200);
        const posted = (yield* readEvents(pageDir)).at(-1)!;
        expect(posted.author).toBe("user");
        expect(posted.id).not.toBe("c9");
        expect("agent" in posted).toBe(false);
        expect("session" in posted).toBe(false);
        expect(posted.ts).not.toBe("1900-01-01T00:00:00Z");
        expect(posted.seq).not.toBe(99);

        const stateBody = yield* json<{
          readonly versions: ReadonlyArray<unknown>;
          readonly cursor: number;
          readonly browser: {
            readonly views: Record<
              string,
              {
                readonly thread: {
                  readonly threads: ReadonlyArray<{ readonly id: string }>;
                };
              }
            >;
          };
        }>(yield* ask("/api/state"));
        const stampEv = (yield* readEvents(pageDir)).find((e) => e.kind === "version")!;
        expect(stateBody.versions).toEqual([
          { version: 1, revision: 1, url: "/versions/v1.html", ts: stampEv.ts },
        ]);
        expect(stateBody.cursor).toBe(0);
        expect(stateBody.browser.views["1"]!.thread.threads.map((t) => t.id)).toContain(
          posted.id,
        );

        // Quoted design comments and drawing-only comments are admitted.
        const designRes = yield* postRaw(
          JSON.stringify({
            kind: "comment",
            revision: 1,
            text: "the grip reads dim",
            about: "design",
            anchor: { element: "feeder-board", name: "grip", quote: "Remove" },
          }),
        );
        expect(designRes.status).toBe(200);
        const designEv = (yield* readEvents(pageDir)).at(-1)!;
        expect(designEv.about).toBe("design");
        expect(designEv.anchor).toEqual({
          element: "feeder-board",
          name: "grip",
          quote: "Remove",
        });

        const drawing = {
          strokes: [
            [
              [-20, 74],
              [50, 10],
              [120, 74],
            ],
          ],
          box: [640.5, 96],
          frame: {
            root: "figure",
            path: [{ tag: "svg", index: 0, siblings: 1 }],
          },
          excerpt: "to reap every process … before exporting",
          viewport: [1280, 720],
          scheme: "dark",
        };
        const drawRes = yield* postRaw(
          JSON.stringify({
            kind: "comment",
            revision: 1,
            anchor: { element: "feeder-board" },
            drawing,
          }),
        );
        expect(drawRes.status).toBe(200);
        const drawEv = (yield* readEvents(pageDir)).at(-1)!;
        expect(drawEv.drawing).toEqual(drawing);
        expect("text" in drawEv).toBe(false);

        // Browser-refused `version` and unknown-message `edit` return 400 {ok: false, final: true}.
        for (const bad of [
          {
            kind: "version",
            version: 2,
            revision: 1,
            text: "Not from a browser.",
          },
          { kind: "edit", message: "no-such-message", text: "rewritten" },
        ]) {
          const res = yield* postRaw(JSON.stringify(bad));
          expect(res.status, JSON.stringify(bad)).toBe(400);
          const ans = yield* json<{
            readonly ok: boolean;
            readonly final: boolean;
          }>(res);
          expect(ans.ok).toBe(false);
          expect(ans.final).toBe(true);
        }

        // Admits an action on an older revision whose custom package was removed on re-init,
        // and serves a local package's override of vendor/effect-ui.js.
        const overlay = pathService.join(tempRoot, "own-pkg");
        yield* writeFiles(overlay, {
          "registry.json": JSON.stringify({
            "lf-local-draft": {
              description: "Local editable draft",
              attributes: { type: "object", properties: {}, required: ["id"] },
              verbatim: true,
              example:
                '<lf-local-draft id="local-draft"><pre>Hi</pre></lf-local-draft>',
              verbs: {
                edit: {
                  unit: "widget",
                  detail: {
                    type: "object",
                    properties: { value: { type: "string" } },
                    required: ["value"],
                  },
                },
              },
            },
          }),
          "widgets/lf-local-draft.js": "export default null;\n",
          "vendor/effect-ui.js": "// the package's own Effect UI",
        });

        yield* cmdInit(pageDir, {
          selected: ["default", relPkg(pathService, overlay)],
        });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          baseHtml.replace(
            "<h2>Plan</h2>",
            '<h2>Plan</h2><lf-local-draft id="local-draft"><pre>Words.</pre></lf-local-draft>',
          ),
        );
        yield* cmdStamp(pageDir, "custom widget");
        const customRev = listRevisions(yield* readEvents(pageDir)).at(-1)!;
        const customLoaded = yield* loadRevision(pageDir, customRev);
        const customExec = yield* runtime.executing(customLoaded.artifact, pageDir);
        const customRoot = `${server.pageRoot}/revisions/${customExec.identity}`;

        const docWithVendor = yield* ask("/").pipe(
          Effect.flatMap((r) => Effect.promise(() => r.text())),
        );
        expect(docWithVendor).toContain(`data-lf-entry="${customRoot}/leaf.js"`);
        expect(docWithVendor).toContain(
          `data-lf-runtime-identity="${runtime.identity}"`,
        );
        const leafJsRes = yield* ask(`/revisions/${customExec.identity}/leaf.js`);
        expect(leafJsRes.status).toBe(200);
        expect(yield* bytes(leafJsRes)).toEqual(
          new Uint8Array(customExec.resources.get("/leaf.js")!.data),
        );
        const ownEffectUiRes = yield* ask(
          `/revisions/${customExec.identity}/vendor/effect-ui.js`,
        );
        expect(yield* Effect.promise(() => ownEffectUiRes.text())).toBe(
          "// the package's own Effect UI",
        );

        // Remove the custom package from the page; an open old tab on customRev can still post its action!
        yield* cmdInit(pageDir, { selected: ["default"] });
        const oldTabAction = yield* postRaw(
          JSON.stringify({
            kind: "action",
            revision: customRev,
            widget: "local-draft",
            verb: "edit",
            detail: { value: "New words." },
          }),
        );
        expect(oldTabAction.status).toBe(200);
        const oldTabBody = yield* json<{
          readonly event: { readonly widget: string; readonly detail: unknown };
        }>(oldTabAction);
        expect(oldTabBody.event.widget).toBe("local-draft");
        expect(oldTabBody.event.detail).toEqual({ value: "New words." });
      }),
  );

  it.effect(
    "never tears events.jsonl under 20 concurrent HTTP POSTs to /api/event",
    () =>
      onLivePage(({ pageDir, post }) =>
        Effect.gen(function* () {
          yield* cmdStamp(pageDir, "concurrent");
          const responses = yield* Effect.forEach(
            Array.from({ length: 20 }, (_, i) => i),
            (i) =>
              post("/api/event", {
                kind: "comment",
                revision: 1,
                text: `c${i} ${"x".repeat(500)}`,
              }),
            { concurrency: "unbounded" },
          );
          for (const res of responses) expect(res.status).toBe(200);

          const comments = (yield* readEvents(pageDir)).filter(
            (ev) => ev.kind === "comment",
          );
          expect(comments).toHaveLength(20);
          expect(new Set(comments.map((ev) => ev.text!.split(" ")[0]))).toEqual(
            new Set(Array.from({ length: 20 }, (_, i) => `c${i}`)),
          );
          expect(new Set(comments.map((ev) => ev.id)).size).toBe(20);
        }),
      ),
  );

  it.effect(
    "keeps frozen preview package bytes and child sample assets intact after package-copies change on disk",
    () =>
      Effect.gen(function* () {
        const { at, dir: tempRoot, fs, path: pathService } = yield* Workspace;
        const runtime = yield* ServingRuntime;
        const pkgDir = pathService.join(tempRoot, "custom");
        yield* writeFiles(pkgDir, { "defaults.css": "p { color: red; }" });
        const pageDir = at("page");
        yield* cmdInit(pageDir, { selected: [relPkg(pathService, pkgDir)] });
        const html =
          '<!doctype html><html><head><title>Frozen</title></head><body><main><p>Frozen</p><template id="practice" data-sample><h1>Frozen child</h1><p>Words</p></template></main></body></html>';
        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), html);
        const act = yield* activateSource(pageDir);
        expect(act.revision).toBe(1);

        const beforeLoaded = yield* loadRevision(pageDir, 1);
        const beforeExec = yield* runtime.executing(beforeLoaded.artifact, pageDir);
        const frozenSheet = beforeExec.resources.get("/theme.css")!.data;
        const snapshot = yield* capturePageSnapshot(
          pageDir,
          parseSourceDocument(html),
          1,
          { process: false },
        );

        // Mutate the copied package on disk before the preview's first request.
        yield* fs.writeFileString(
          pathService.join(pageDir, PACKAGES_DIR, "custom", "defaults.css"),
          "p { color: blue; }",
        );
        const afterExec = yield* runtime.executing(beforeLoaded.artifact, pageDir);
        expect(afterExec.identity).not.toBe(beforeExec.identity);
        expect(afterExec.resources.get("/theme.css")!.data).not.toEqual(frozenSheet);

        const preview = yield* openPageApp({ snapshot: snapshot.source });
        const live = yield* openPageApp({ pageDir });
        const frozenRoot = `${preview.pageRoot}/revisions/${beforeExec.identity}`;

        const previewDoc = yield* askOf(preview, "/").pipe(
          Effect.flatMap((r) => Effect.promise(() => r.text())),
        );
        expect(previewDoc).toContain(`${frozenRoot}/leaf.js`);

        const liveDoc = yield* askOf(live, "/").pipe(
          Effect.flatMap((r) => Effect.promise(() => r.text())),
        );
        expect(liveDoc).not.toContain(`/revisions/${beforeExec.identity}/leaf.js`);

        const sheetRes = yield* askOf(
          preview,
          `/revisions/${beforeExec.identity}/theme.css`,
        );
        expect(sheetRes.status).toBe(200);
        expect(yield* bytes(sheetRes)).toEqual(new Uint8Array(frozenSheet));

        const regRes = yield* askOf(
          preview,
          `/revisions/${beforeExec.identity}/registry.json`,
        );
        expect(regRes.status).toBe(200);
        expect(yield* json(regRes)).toEqual(browserRegistry(beforeExec.registry));

        // A child sample created from the frozen preview also loads the frozen theme.css.
        const sampleRes = yield* askOf(preview, "/api/samples", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ template: "practice" }),
        });
        expect(sampleRes.status).toBe(200);
        const { url: childUrl } = yield* json<{ readonly url: string }>(sampleRes);
        const childDoc = yield* preview
          .fetch(`${preview.origin}${childUrl}`)
          .pipe(Effect.flatMap((r) => Effect.promise(() => r.text())));
        const entryMatch = /data-lf-entry="([^"]+leaf\.js)"/.exec(childDoc);
        expect(entryMatch).not.toBeNull();
        const childAssets = entryMatch![1]!.slice(0, -"leaf.js".length);
        const childSheet = yield* preview.fetch(
          `${preview.origin}${childAssets}theme.css`,
        );
        expect(childSheet.status).toBe(200);
        expect(yield* bytes(childSheet)).toEqual(new Uint8Array(frozenSheet));
      }),
  );

  it.effect.each([false, true])(
    "authorizes sample capabilities (routed=%s) only for live descendants with post-release CORS",
    (routed) => {
      const template =
        '<template id="practice" data-sample><h1>Practice</h1>' +
        '<template id="inner" data-sample><h1>Nested practice</h1></template>' +
        "</template>";
      return onLivePage(
        ({ pageDir, server }) =>
          Effect.gen(function* () {
            const originRoot = `${server.origin}${server.pageRoot}`;
            const cookie = `${server.cookieName}=${server.token}`;
            const allocationPages = new Map<string, string>();

            const createSample = (
              parentUrl: string,
              name: string,
              useCookie: boolean,
            ) =>
              Effect.gen(function* () {
                const res = yield* server.fetch(`${parentUrl}/api/samples`, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    ...(useCookie ? { Cookie: cookie } : {}),
                  },
                  body: JSON.stringify({ template: name }),
                });
                expect(res.status).toBe(200);
                const body = yield* json<{
                  readonly url: string;
                  readonly page: string;
                }>(res);
                let url = `${server.origin}${body.url.replace(/\/$/, "")}`;
                if (routed && parentUrl === originRoot) {
                  url += `~${"1".repeat(64)}`;
                }
                allocationPages.set(url, body.page);
                return url;
              });

            const first = yield* createSample(originRoot, "practice", true);
            const second = yield* createSample(originRoot, "practice", true);

            const preflight = yield* server.fetch(`${first}/api/event`, {
              method: "OPTIONS",
              headers: {
                Origin: "null",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type,leaf-view-revision",
              },
            });
            expect(preflight.status).toBe(204);
            expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
            expect(preflight.headers.get("access-control-allow-headers")).toBe(
              "content-type,leaf-view-revision",
            );
            expect(preflight.headers.get("referrer-policy")).toBe("no-referrer");
            expect(
              preflight.headers.get("access-control-allow-credentials"),
            ).toBeNull();

            expect((yield* server.fetch(`${first}/`)).status).toBe(200);
            expect((yield* server.fetch(`${first}/api/state`)).status).toBe(200);

            const postInteraction = (baseUrl: string, tab: string) =>
              server.fetch(`${baseUrl}/api/interaction`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  tab,
                  entries: [
                    {
                      type: "checkpoint",
                      sequence: 1,
                      observed_at: "2026-06-01T12:00:00.000Z",
                      monotonic_ms: 1,
                      visibility: "visible",
                      trusted: true,
                    },
                  ],
                }),
              });
            expect((yield* postInteraction(first, "a".repeat(32))).status).toBe(204);
            const firstObs = (yield* readObservations(pageDir)).find(
              (row) => row["tab"] === "a".repeat(32),
            );
            expect(firstObs?.["page"]).toBe(first.slice(originRoot.length));

            // Parent remains key-gated; unknown sample id is 404.
            expect((yield* server.fetch(`${originRoot}/api/state`)).status).toBe(401);
            expect(
              (yield* server.fetch(`${originRoot}/api/samples/${"0".repeat(32)}/`))
                .status,
            ).toBe(404);

            // Nested child sample authorized by parent sample capability, no parent cookie.
            const nested = yield* createSample(first, "inner", false);
            expect((yield* server.fetch(`${nested}/`)).status).toBe(200);
            expect((yield* postInteraction(nested, "b".repeat(32))).status).toBe(204);

            // Releasing `first` revokes both `first` and `nested`, keeping CORS on revoked 404/OPTIONS.
            expect(
              (yield* server.fetch(`${first}/api/release`, {
                method: "POST",
                body: "{}",
              })).status,
            ).toBe(200);
            expect((yield* server.fetch(`${first}/`)).status).toBe(404);

            const revokedGet = yield* server.fetch(`${first}/api/state`, {
              headers: { Origin: "null" },
            });
            expect(revokedGet.status).toBe(404);
            expect(revokedGet.headers.get("access-control-allow-origin")).toBe("*");
            expect(
              revokedGet.headers.get("access-control-allow-credentials"),
            ).toBeNull();

            const revokedOpt = yield* server.fetch(`${first}/api/state`, {
              method: "OPTIONS",
              headers: { Origin: "null" },
            });
            expect(revokedOpt.status).toBe(204);
            expect(revokedOpt.headers.get("access-control-allow-origin")).toBe("*");
            expect(
              revokedOpt.headers.get("access-control-allow-credentials"),
            ).toBeNull();

            expect((yield* server.fetch(`${nested}/`)).status).toBe(404);
            const nestedObs = (yield* readObservations(pageDir)).find(
              (row) => row["tab"] === "b".repeat(32),
            );
            expect(nestedObs?.["page"]).toBe(nested.slice(originRoot.length));
            expect(nestedObs?.["page"]).toBe(allocationPages.get(nested));

            // Sibling sample stays alive until released itself.
            expect((yield* server.fetch(`${second}/api/state`)).status).toBe(200);
            expect(
              (yield* server.fetch(`${second}/api/release`, {
                method: "POST",
                body: "{}",
              })).status,
            ).toBe(200);
          }),
        (pageDir) =>
          FileSystem.FileSystem.use((fs) =>
            fs.writeFileString(
              `${pageDir}/index.html`,
              SAMPLE_PAGE_HTML.replace("</main>", `${template}</main>`),
            ),
          ),
      );
    },
  );
});
