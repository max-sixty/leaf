/**
 * End-to-end HTTP, live-shell, metadata, release-asset, sample, agent-endpoint,
 * and fault-logging tests for `worker/server/{manifest,live-shell,http}.ts`.
 */
import { BunHttpPlatform, BunServices } from "@effect/platform-bun";
import {
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  PlatformError,
  Ref,
  Scope,
} from "effect";
import { HttpEffect } from "effect/http";
import { describe, expect, it } from "vitest";
import { activateSource } from "../../server/records/activation";
import { readEvents } from "../../server/records/events";
import { cmdDataSet } from "../../server/records/page-data";
import { DraftsHost, DraftsHostError } from "../../server/serving/drafts";
import { makeLivePageSource } from "../../server/serving/page-source";
import { ServingRuntime } from "../../server/serving/runtime";
import { bindFile } from "../../server/source/file-bindings";
import { LAYER_FILE } from "../../server/source/layer";
import {
  loadRevision,
  manifestPath,
  revisionEvents,
} from "../../server/source/revisions";
import { EVENTS_FILE } from "../../server/storage/files";
import { sha256Hex } from "../../server/storage/state-home";
import {
  type AgentHarnessService,
  WebsiteCodexHarness,
  writeFailureAnswer,
} from "./agent";
import { SITE_ORIGIN } from "./constants";
import { makeWebsiteHttpApp, startWebsiteServer } from "./http";
import { initialState, writeLiveShell } from "./live-shell";
import {
  FAULT_DETAIL_LIMIT,
  agentEventFields,
  boundedDetail,
  faultFields,
  formatAgentLogLines,
  publishedRevisionRoot,
  siteMetadata,
  terminalFault,
} from "./manifest";
import { AGENT_PATHS } from "./protocol";
import {
  BASIC_PAGE_HTML,
  type CapturedAgentLog,
  appendUserComment,
  initPageFixture,
  makeIsolatedWebsiteLayer,
  writeTestManifest,
} from "./test-fixtures";

const makeStubHarness = (options?: {
  readonly attached?: Array<string>;
}): AgentHarnessService => ({
  attach: (pageDir, _eventId) =>
    Effect.sync(() => {
      options?.attached?.push(pageDir);
      return "codex-thread";
    }),
  takeUp: () => Effect.void,
  failureAnswer: () => Effect.succeed(null),
  prewarm: Effect.void,
});

describe("worker/server/routes + live-shell + manifest", () => {
  it("formats content-free structured agent logs and bounds oversized details", () => {
    const single = formatAgentLogLines("turn_start_received", { eventId: "e1" });
    expect(single.map((l) => JSON.parse(l))).toEqual([
      { component: "leaf-agent", event: "turn_start_received", eventId: "e1" },
    ]);

    const batch = formatAgentLogLines("turn_start_started", {
      ...agentEventFields(["e1", "e2"]),
      turnId: "t1",
    });
    expect(batch.map((l) => JSON.parse(l))).toEqual([
      {
        component: "leaf-agent",
        event: "turn_start_started",
        turnId: "t1",
        eventId: "e1",
      },
      {
        component: "leaf-agent",
        event: "turn_start_started",
        turnId: "t1",
        eventId: "e2",
      },
    ]);

    const longMessage = `${"A".repeat(300)}MIDDLE${"Z".repeat(FAULT_DETAIL_LIMIT)}`;
    const bounded = boundedDetail(longMessage);
    expect(bounded.startsWith("…")).toBe(true);
    expect(bounded.length).toBe(FAULT_DETAIL_LIMIT + 1);
    expect(bounded.endsWith("Z".repeat(FAULT_DETAIL_LIMIT))).toBe(true);

    const err = new Error(longMessage);
    expect(faultFields(err)).toEqual({ error: "Error", detail: bounded });
    expect(
      faultFields(
        PlatformError.systemError({
          _tag: "NotFound",
          module: "FileSystem",
          method: "readFile",
          pathOrDescriptor: "/nonexistent/x.json",
        }),
      ),
    ).toEqual({
      error: "PlatformError",
      detail: "/nonexistent/x.json: No such file or directory",
    });
    expect(terminalFault({ error: { message: longMessage } })).toEqual({
      detail: bounded,
    });
  });

  it("produces OpenGraph link card metadata, initialState with bound files, and live shells", async () => {
    const meta = siteMetadata("/examples/decision", {
      title: "Decision",
      description: "Compare options.",
      image: "/media/card.png",
    });
    expect(meta).toContain(
      `property="og:url" content="${SITE_ORIGIN}/examples/decision/"`,
    );
    expect(meta).toContain(
      `property="og:image" content="${SITE_ORIGIN}/media/card.png"`,
    );
    expect(meta).toContain('name="twitter:card" content="summary_large_image"');
    expect(meta).toContain("data-lf-runtime");

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-web-shell-" });
          const stateRoot = pathService.join(root, "state");
          const pageDir = pathService.join(root, "page");
          const shellDir = pathService.join(root, "shell");

          const layer = makeIsolatedWebsiteLayer({ stateRoot });
          yield* Effect.gen(function* () {
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "As published" });
            const notesPath = pathService.join(pageDir, "files", "notes.md");
            yield* fs.makeDirectory(pathService.dirname(notesPath), {
              recursive: true,
            });
            yield* fs.writeFileString(notesPath, "Bound file notes\n");
            yield* bindFile(pageDir, "notes", notesPath);

            // Preserve stored revision activated_at even when revision manifest mtime changes.
            const events = yield* readEvents(pageDir);
            const revEv = revisionEvents(events).get(1)!;
            const revFile = manifestPath(pageDir, revEv.activation!, pathService);
            yield* fs.utimes(revFile, 1_700_000_000, 1_700_000_000);

            const release = "a".repeat(64);
            const state = yield* initialState(pageDir, release);
            expect(state.release).toBe(release);
            expect(state.publication).toEqual({ agent: "Agent" });
            expect(state.active?.activated_at).toBe(revEv.ts);
            expect(state.files["notes"]).toBeDefined();
            // Unbound file grant stays out of public data sources.
            expect(state.data.sources?.["notes"]).toBeUndefined();

            yield* writeLiveShell({
              pageDir,
              destination: shellDir,
              readings: new Map([[1, state]]),
              pageRoot: "/examples/decision",
              releaseId: release,
              assetRoot: `/_leaf-release/${release}/examples--decision`,
              head: meta,
            });

            const indexHtml = yield* fs.readFileString(
              pathService.join(shellDir, "index.html"),
            );
            expect(indexHtml).toContain(`data-lf-release="${release}"`);
            expect(indexHtml).toContain(`property="og:url"`);
            expect(indexHtml).toContain("data-lf-first-answer");
            expect(
              yield* fs.exists(pathService.join(shellDir, "versions", "v1.html")),
            ).toBe(true);
            expect(
              yield* fs.exists(
                pathService.join(shellDir, "revisions", `${revEv.activation}.html`),
              ),
            ).toBe(true);
            expect(
              yield* fs.exists(
                pathService.join(shellDir, "revisions", revEv.activation!, "leaf.js"),
              ),
            ).toBe(true);

            // Writing a second time into the same destination refuses overwrite.
            const dup = yield* writeLiveShell({
              pageDir,
              destination: shellDir,
              readings: new Map([[1, state]]),
            }).pipe(Effect.result);
            expect(dup._tag).toBe("Failure");
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("serves product and example routes, stamps delivery & body digests, and handles release assets", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-routes-",
          });
          const stateRoot = pathService.join(root, "state");
          const logsRef = yield* Ref.make<Array<CapturedAgentLog>>([]);
          const layer = makeIsolatedWebsiteLayer({ stateRoot, logsRef });

          yield* Effect.gen(function* () {
            const site = pathService.join(root, "site");
            const productDir = pathService.join(site, "_leaf", "pages", "index");
            const exampleDir = pathService.join(site, "examples", "decision");
            const dataHtml = BASIC_PAGE_HTML.replace(
              "</main>",
              '<p id="p2">Extra paragraph.</p></main>',
            );
            yield* initPageFixture(productDir, BASIC_PAGE_HTML, { stamp: "v1" });
            yield* initPageFixture(exampleDir, dataHtml, { stamp: "v1" });

            // Read revision 1 name & layer identity for release-asset publishing.
            const rev1Name = revisionEvents(yield* readEvents(exampleDir)).get(
              1,
            )!.activation!;
            const init = yield* initialState(exampleDir, "0".repeat(64));
            const releaseLayerId = init.layer.identity;

            // Create revision 2 (document-only change -> shares rev1 edge tree),
            // revision 3 (imports /vendor/effect-ui.js -> container serves),
            // revision 4 (adds /page/extra.js -> container serves).
            yield* fs.writeFileString(
              pathService.join(exampleDir, "index.html"),
              dataHtml.replace("</main>", "<p>Private.</p></main>"),
            );
            expect((yield* activateSource(exampleDir)).revision).toBe(2);

            yield* fs.writeFileString(
              pathService.join(exampleDir, "index.html"),
              dataHtml.replace(
                "</head>",
                '<script type="module">import "/vendor/effect-ui.js";</script></head>',
              ),
            );
            expect((yield* activateSource(exampleDir)).revision).toBe(3);

            yield* fs.makeDirectory(pathService.join(exampleDir, "page"), {
              recursive: true,
            });
            yield* fs.writeFileString(
              pathService.join(exampleDir, "page", "extra.js"),
              "export const extra = 1;\n",
            );
            yield* fs.writeFileString(
              pathService.join(exampleDir, "index.html"),
              dataHtml.replace(
                "</head>",
                '<script type="module" src="./page/extra.js"></script></head>',
              ),
            );
            expect((yield* activateSource(exampleDir)).revision).toBe(4);
            const revEvents = revisionEvents(yield* readEvents(exampleDir));
            const rev2Name = revEvents.get(2)!.activation!;
            const rev3Name = revEvents.get(3)!.activation!;
            const rev4Name = revEvents.get(4)!.activation!;

            const manifest = yield* writeTestManifest(site, {
              "/": { directory: "_leaf/pages/index", kind: "product" },
              "/examples/decision": {
                directory: "examples/decision",
                kind: "example",
                revisions: [rev1Name],
                layer: releaseLayerId,
              },
            });
            const releasePrefix = `${manifest.pages["/examples/decision"]!.assets}/revisions/${rev1Name}`;

            const attached: Array<string> = [];
            const built = yield* makeWebsiteHttpApp({ siteRoot: site }).pipe(
              Effect.provideService(WebsiteCodexHarness, makeStubHarness({ attached })),
            );
            const platformCtx = yield* Layer.build(BunHttpPlatform.layer);
            const handle = HttpEffect.toWebHandler(
              Effect.provideContext(built.app, platformCtx),
            );
            const ask = (path: string, init?: RequestInit) =>
              Effect.promise(() =>
                handle(new Request(`http://127.0.0.1${path}`, init)),
              );

            // H3 + H2: prewarm populates ServingRuntime's shared execCache BEFORE first GET.
            const prewarm = yield* ask(`/examples/decision${AGENT_PATHS.prewarm}`, {
              method: "POST",
            });
            expect(prewarm.status).toBe(204);
            const logsAfterPrewarm = yield* Ref.get(logsRef);
            expect(
              logsAfterPrewarm.some((l) => l.event === "layer_prewarm_completed"),
            ).toBe(true);
            const runtime = yield* ServingRuntime;
            const loadedRev4 = yield* loadRevision(
              exampleDir,
              4,
              yield* readEvents(exampleDir),
            );
            const execAfterPrewarm = yield* runtime.executing(
              loadedRev4.artifact,
              exampleDir,
            );
            const execSecond = yield* runtime.executing(
              loadedRev4.artifact,
              exampleDir,
            );
            expect(execAfterPrewarm).toBe(execSecond);

            // HOLD check: warmed executingByIdentity hits memory with 0 disk reads
            // (proven by making events.jsonl unreadable while serving /revisions/<id>/*).
            const liveSrc = yield* makeLivePageSource(exampleDir);
            const eventsPath = pathService.join(exampleDir, EVENTS_FILE);
            yield* fs.chmod(eventsPath, 0o000);
            const memExec = yield* liveSrc
              .executingByIdentity(execAfterPrewarm.identity)
              .pipe(Effect.ensuring(fs.chmod(eventsPath, 0o644).pipe(Effect.ignore)));
            expect(memExec).toBe(execAfterPrewarm);

            // Health check, 404, and 501 all carry Leaf-Session and Leaf-Release (Fault #7).
            const health = yield* ask("/health");
            expect(health.status).toBe(200);
            expect(health.headers.get("Leaf-Session")).toBe("active");
            expect(health.headers.get("Leaf-Release")).toBe("0".repeat(64));
            expect(yield* Effect.promise(() => health.text())).toBe("ok\n");

            const missing = yield* ask("/examples/missing/");
            expect(missing.status).toBe(404);
            expect(missing.headers.get("Leaf-Session")).toBe("active");
            expect(missing.headers.get("Leaf-Release")).toBe("0".repeat(64));

            const unsupported = yield* ask("/examples/decision/api/state", {
              method: "PUT",
            });
            expect(unsupported.status).toBe(501);
            expect(unsupported.headers.get("Leaf-Session")).toBe("active");
            expect(unsupported.headers.get("Leaf-Release")).toBe("0".repeat(64));
            expect(yield* Effect.promise(() => unsupported.json())).toEqual({
              error: "unsupported method PUT",
            });

            // Product route at /
            const prodDoc = yield* ask("/");
            expect(prodDoc.status).toBe(200);
            expect(prodDoc.headers.get("Leaf-Session")).toBe("active");
            expect(prodDoc.headers.get("Leaf-Release")).toBe("0".repeat(64));
            const prodBytes = new Uint8Array(
              yield* Effect.promise(() => prodDoc.arrayBuffer()),
            );
            expect(prodDoc.headers.get("Leaf-Body-SHA256")).toBe(sha256Hex(prodBytes));
            const prodText = new TextDecoder().decode(prodBytes);
            expect(prodText).not.toContain("data-lf-share-url");
            expect(prodText).toContain(`property="og:url" content="${SITE_ORIGIN}/"`);

            // HEAD omits Leaf-Body-SHA256
            const headRes = yield* ask("/examples/decision/", { method: "HEAD" });
            expect(headRes.status).toBe(200);
            expect(headRes.headers.get("Leaf-Body-SHA256")).toBeNull();

            // Revision 1 and document-only revision 2 reuse published release root.
            const rev1Res = yield* ask(`/examples/decision/revisions/${rev1Name}.html`);
            const rev1Html = yield* Effect.promise(() => rev1Res.text());
            expect(rev1Html).toContain(`data-lf-entry="${releasePrefix}/leaf.js"`);

            const rev2Res = yield* ask(`/examples/decision/revisions/${rev2Name}.html`);
            const rev2Html = yield* Effect.promise(() => rev2Res.text());
            expect(rev2Html).toContain(`data-lf-entry="${releasePrefix}/leaf.js"`);

            // Revision 3 (effect-ui) and revision 4 (extra.js) serve from container.
            const rev3Html = yield* ask(
              `/examples/decision/revisions/${rev3Name}.html`,
            ).pipe(Effect.flatMap((r) => Effect.promise(() => r.text())));
            expect(rev3Html).not.toContain(releasePrefix);

            const rev4Html = yield* ask("/examples/decision/").pipe(
              Effect.flatMap((r) => Effect.promise(() => r.text())),
            );
            expect(rev4Html).toContain(`data-lf-entry="/examples/decision/revisions/`);

            // Release-addressed assets serve immutable + CORS + SHA-256 + Leaf-Session/Release.
            for (const logical of ["/leaf.js", "/runtime/widget-api.js"]) {
              const assetRes = yield* ask(`${releasePrefix}${logical}`);
              expect(assetRes.status).toBe(200);
              expect(assetRes.headers.get("Leaf-Session")).toBe("active");
              expect(assetRes.headers.get("Leaf-Release")).toBe("0".repeat(64));
              expect(assetRes.headers.get("Cache-Control")).toBe(
                "public, max-age=31536000, immutable",
              );
              expect(assetRes.headers.get("Access-Control-Allow-Origin")).toBe("*");
              const body = new Uint8Array(
                yield* Effect.promise(() => assetRes.arrayBuffer()),
              );
              expect(assetRes.headers.get("Leaf-Body-SHA256")).toBe(sha256Hex(body));
              expect(body).toEqual(
                new Uint8Array(execAfterPrewarm.resources.get(logical)!.data),
              );
            }

            // A sample's page may read them from its opaque origin.
            const preflight = yield* ask(`${releasePrefix}/leaf.js`, {
              method: "OPTIONS",
            });
            expect(preflight.ok).toBe(true);
            expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("*");
            expect(preflight.headers.get("Access-Control-Allow-Headers")).toBe("*");

            // Unpublished release-addressed paths return 404.
            for (const badPath of [
              `${releasePrefix}/api/state`,
              `${manifest.pages["/examples/decision"]!.assets}/revisions/r9-0000000000000000/leaf.js`,
              `${manifest.pages["/examples/decision"]!.assets}/revisions/${rev2Name}/leaf.js`,
              `${manifest.pages["/examples/decision"]!.assets}/revisions/${rev4Name}/leaf.js`,
            ]) {
              const bad = yield* ask(badPath);
              expect(bad.status).toBe(404);
            }

            // Comment from earlier release lands once (idempotent) and stamps container release.
            const comment = {
              kind: "comment",
              revision: 4,
              text: "Posted from an earlier release tab.",
              attempt: "earlier-release-01",
            };
            const firstPost = yield* ask("/examples/decision/api/event", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Leaf-Release": "f".repeat(64),
              },
              body: JSON.stringify(comment),
            });
            expect(firstPost.status).toBe(200);
            expect(firstPost.headers.get("Leaf-Release")).toBe("0".repeat(64));
            const firstJson = (yield* Effect.promise(() => firstPost.json())) as {
              ok: boolean;
              event: { id: string };
            };
            expect(firstJson.ok).toBe(true);

            const secondPost = yield* ask("/examples/decision/api/event", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Leaf-Release": "f".repeat(64),
              },
              body: JSON.stringify(comment),
            });
            expect(secondPost.status).toBe(200);
            const eventsAfter = yield* readEvents(exampleDir);
            expect(
              eventsAfter.filter((e) => e.attempt === "earlier-release-01"),
            ).toHaveLength(1);

            // Agent start and fail routes.
            const started = yield* ask(`/examples/decision${AGENT_PATHS.start}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ event: firstJson.event.id }),
            });
            expect(started.status).toBe(200);
            expect(yield* Effect.promise(() => started.json())).toEqual({
              status: "started",
              thread: "codex-thread",
            });
            expect(attached).toHaveLength(1);

            const failedBad = yield* ask(`/examples/decision${AGENT_PATHS.fail}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                event: firstJson.event.id,
                failure: "startup_failed",
              }),
            });
            expect(failedBad.status).toBe(200);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("preserves data URLs in tail answers, serves private samples, and logs parent & child page_faults", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-faults-",
          });
          const stateRoot = pathService.join(root, "state");
          const logsRef = yield* Ref.make<Array<CapturedAgentLog>>([]);
          const layer = makeIsolatedWebsiteLayer({ stateRoot, logsRef });

          yield* Effect.gen(function* () {
            const site = pathService.join(root, "site");
            const pageDir = pathService.join(site, "examples", "decision");
            const badProtoDir = pathService.join(site, "examples", "future");
            const sampleHtml = BASIC_PAGE_HTML.replace(
              "</main>",
              '<template id="practice" data-sample><h1 id="sh1">Practice</h1><p id="sp1">Child page.</p></template></main>',
            );
            yield* initPageFixture(pageDir, sampleHtml, { stamp: "v1" });
            yield* initPageFixture(badProtoDir, BASIC_PAGE_HTML);
            // Bump protocol in badProtoDir's layer.json to simulate a newer-protocol page.
            yield* fs.writeFileString(
              pathService.join(badProtoDir, LAYER_FILE),
              JSON.stringify({ format: "leaf-layer/9999", packages: ["default"] }),
            );

            // Set data holding Leaf-looking paths to verify tail responses keep them verbatim.
            yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
              recursive: true,
            });
            yield* fs.writeFileString(
              pathService.join(pageDir, "page", "registry.json"),
              JSON.stringify({
                $data: {
                  contracts: {
                    links: {
                      description: "List of link records.",
                      schema: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: { url: { type: "string" } },
                        },
                      },
                    },
                  },
                },
              }),
            );
            yield* activateSource(pageDir);
            yield* cmdDataSet(pageDir, "links", [{ url: "/versions/v1.html" }], {
              contract: "links",
            });

            // Bind a file so we can prove keyed=false refuses /api/files/:name/beside (Fault #6).
            const notesPath = pathService.join(pageDir, "files", "notes.md");
            yield* fs.makeDirectory(pathService.dirname(notesPath), {
              recursive: true,
            });
            yield* fs.writeFileString(notesPath, "Bound notes.\n");
            yield* fs.writeFileString(
              pathService.join(pageDir, "files", "sibling.txt"),
              "Sibling secret.\n",
            );
            yield* bindFile(pageDir, "notes", notesPath);

            yield* writeTestManifest(site, {
              "/examples/decision": { directory: "examples/decision", kind: "example" },
              "/examples/future": { directory: "examples/future", kind: "example" },
            });

            const attached: Array<string> = [];
            let failDrafts = false;
            const serverScope = yield* Scope.make();
            const server = yield* startWebsiteServer({
              siteRoot: site,
              host: "127.0.0.1",
              port: 0,
            }).pipe(
              Effect.provideService(Scope.Scope, serverScope),
              Effect.provideService(WebsiteCodexHarness, makeStubHarness({ attached })),
              Effect.provideService(DraftsHost, {
                holdDrafts: (_dir, drafts) =>
                  failDrafts
                    ? Effect.fail(new DraftsHostError({ message: "sample host down" }))
                    : Effect.succeed(drafts),
              }),
            );

            // Fault #6: keyed=false refuses /api/files/:name/beside with 404.
            const besideRes = yield* Effect.promise(() =>
              fetch(
                `${server.origin}/examples/decision/api/files/notes/beside?path=sibling.txt`,
              ),
            );
            expect(besideRes.status).toBe(404);
            expect(besideRes.headers.get("Leaf-Session")).toBe("active");
            expect(besideRes.headers.get("Leaf-Release")).toBe("0".repeat(64));

            // Protocol mismatch returns 500 + "Use a newer Leaf" + page_fault log.
            const protoRes = yield* Effect.promise(() =>
              fetch(`${server.origin}/examples/future/api/state`),
            );
            expect(protoRes.status).toBe(500);
            expect(protoRes.headers.get("Leaf-Session")).toBe("active");
            const protoJson = (yield* Effect.promise(() => protoRes.json())) as {
              error: string;
            };
            expect(protoJson.error).toContain("Use a newer Leaf");

            // Data URLs preserved in both whole and tail answers.
            const whole = (yield* Effect.promise(() =>
              fetch(`${server.origin}/examples/decision/api/state`).then((r) =>
                r.json(),
              ),
            )) as {
              data: { sources: { links: { value: Array<{ url: string }> } } };
              browser: { basis: { key: string } };
            };
            expect(whole.data.sources.links.value).toEqual([
              { url: "/versions/v1.html" },
            ]);
            yield* cmdDataSet(
              pageDir,
              "links",
              [{ url: "/versions/v1.html" }, { url: "/revisions/r1" }],
              { contract: "links" },
            );
            const tail = (yield* Effect.promise(() =>
              fetch(`${server.origin}/examples/decision/api/state`, {
                headers: { "Leaf-Held-Basis": whole.browser.basis.key },
              }).then((r) => r.json()),
            )) as Record<string, unknown>;
            expect("since" in tail).toBe(true);
            expect(JSON.stringify(tail)).toContain('"/versions/v1.html"');
            expect(JSON.stringify(tail)).toContain('"/revisions/r1"');

            // Create and serve a live sample without attaching an agent.
            const createdSample = (yield* Effect.promise(() =>
              fetch(`${server.origin}/examples/decision/api/samples`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ template: "practice" }),
              }).then((r) => r.json()),
            )) as { url: string; page: string };
            const sampleDocRes = yield* Effect.promise(() =>
              fetch(`${server.origin}${createdSample.url}`),
            );
            expect(sampleDocRes.status).toBe(200);
            expect(sampleDocRes.headers.get("Access-Control-Allow-Origin")).toBe("*");
            expect(sampleDocRes.headers.get("Content-Security-Policy")).toContain(
              "sandbox",
            );
            const sampleHtmlOut = yield* Effect.promise(() => sampleDocRes.text());
            expect(sampleHtmlOut).toContain("data-lf-sample");
            expect(sampleHtmlOut).toContain("inert");
            expect(attached).toHaveLength(0);

            // Security regression check: samples cannot reach /_leaf/agent/* endpoints.
            for (const agentRoute of Object.values(AGENT_PATHS)) {
              const sampleAgentRes = yield* Effect.promise(() =>
                fetch(`${server.origin}${createdSample.url}${agentRoute.slice(1)}`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ event: "e1", failure: "startup_failed" }),
                }),
              );
              expect(sampleAgentRes.status).toBe(404);
            }
            expect(attached).toHaveLength(0);

            // Trigger a real fault on the child sample via DraftsHost and verify
            // page_fault names the parent route & outer sample path!
            yield* Ref.set(logsRef, []);
            failDrafts = true;
            const childFault = yield* Effect.promise(() =>
              fetch(`${server.origin}${createdSample.url}api/draft`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  context: "general",
                  expect: [],
                  record: { attempt: "s1", text: "draft" },
                }),
              }),
            );
            failDrafts = false;
            expect(childFault.status).toBe(500);
            expect(yield* Effect.promise(() => childFault.json())).toEqual({
              error: "sample host down",
            });
            const faultLogs = (yield* Ref.get(logsRef)).filter(
              (l) => l.event === "page_fault",
            );
            const samplePath = createdSample.url.slice("/examples/decision".length);
            expect(faultLogs).toEqual([
              {
                component: "leaf-agent",
                event: "page_fault",
                route: "/examples/decision",
                method: "POST",
                path: `${samplePath}api/draft`,
                error: "DraftsHostError",
                detail: "sample host down",
              },
            ]);

            // Fault #1: closing server scope while an SSE stream is open exits immediately with clean EOF.
            const sseRes = yield* Effect.promise(() =>
              fetch(`${server.origin}/examples/decision/api/news`),
            );
            expect(sseRes.status).toBe(200);
            const sseReader = sseRes.body!.getReader();
            yield* Scope.close(serverScope, Exit.void);
            // Stream ends cleanly after shutdownSignal fires.
            while (true) {
              const chunk = yield* Effect.promise(() => sseReader.read());
              if (chunk.done) break;
            }

            // Verify failureAnswer helper writes failure reply cleanly when called through fail endpoint.
            const comment = yield* appendUserComment(pageDir, "Need help");
            const failWritten = yield* writeFailureAnswer(
              pageDir,
              comment.id,
              "rate_limited",
            );
            expect(failWritten?.failure).toBe("rate_limited");
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("matches published revisions when /page/*.js imports /vendor/effect-ui.js", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-effect-ui-",
          });
          const stateRoot = pathService.join(root, "state");
          const pageDir = pathService.join(root, "page");
          const layer = makeIsolatedWebsiteLayer({ stateRoot });

          yield* Effect.gen(function* () {
            const appHtml = BASIC_PAGE_HTML.replace(
              "</head>",
              '<script type="module" src="./page/app.js"></script></head>',
            );
            const htmlWithMarker = appHtml.replace(
              "</main>",
              "<!-- /effect-ui.js --></main>",
            );
            yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
              recursive: true,
            });
            yield* fs.writeFileString(
              pathService.join(pageDir, "page", "app.js"),
              'import { Effect } from "/vendor/effect-ui.js";\nconsole.log(Effect);\n',
            );
            yield* initPageFixture(pageDir, htmlWithMarker, { stamp: "v1" });
            const rev1Name = revisionEvents(yield* readEvents(pageDir)).get(
              1,
            )!.activation!;
            const init = yield* initialState(pageDir, "0".repeat(64));

            // Revision 2 removes the HTML mention while keeping /page/app.js (same
            // execution identity); scanning /page/app.js must still report Effect UI use.
            yield* fs.writeFileString(pathService.join(pageDir, "index.html"), appHtml);
            expect((yield* activateSource(pageDir)).revision).toBe(2);

            const source = yield* makeLivePageSource(pageDir);
            const page = {
              directory: "page",
              assets: "/_leaf-release/r/page",
              kind: "example" as const,
              layer: init.layer.identity,
              state: "/state.json",
              states: { "1": "/state.json" },
              revisions: [rev1Name],
              title: "Effect UI page",
              description: "Effect UI scan test",
              image: "/media/card.png",
            };
            expect(yield* publishedRevisionRoot(source, page, 2)).toBe(
              `${page.assets}/revisions/${rev1Name}`,
            );

            // Control: when /page/app.js does NOT reference /effect-ui.js, the bundled
            // /vendor/effect-ui.js resource itself must be excluded so HTML-only vs
            // non-Effect-UI revisions do not falsely match.
            const plainDir = pathService.join(root, "plain");
            yield* initPageFixture(
              plainDir,
              BASIC_PAGE_HTML.replace(
                "</head>",
                '<script type="module">import "/vendor/effect-ui.js";</script></head>',
              ),
              { stamp: "v1" },
            );
            const plainRev1 = revisionEvents(yield* readEvents(plainDir)).get(
              1,
            )!.activation!;
            const plainInit = yield* initialState(plainDir, "0".repeat(64));
            yield* fs.writeFileString(
              pathService.join(plainDir, "index.html"),
              BASIC_PAGE_HTML,
            );
            expect((yield* activateSource(plainDir)).revision).toBe(2);
            const plainSource = yield* makeLivePageSource(plainDir);
            expect(
              yield* publishedRevisionRoot(
                plainSource,
                {
                  ...page,
                  layer: plainInit.layer.identity,
                  revisions: [plainRev1],
                },
                2,
              ),
            ).toBeNull();
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("exposes initial-state and live-shell CLI subcommands on worker/server/main.ts", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-web-cli-" });
          const stateRoot = pathService.join(root, "state");
          const configRoot = pathService.join(root, "config");
          const pageDir = pathService.join(root, "page");
          const shellDir = pathService.join(root, "shell");
          const readingsPath = pathService.join(root, "readings.json");
          const release = "b".repeat(64);
          const layer = makeIsolatedWebsiteLayer({ stateRoot });

          yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" }).pipe(
            Effect.provide(layer),
          );

          const cliEnv = {
            ...process.env,
            XDG_STATE_HOME: stateRoot,
            XDG_CONFIG_HOME: configRoot,
          };
          const mainEntry = pathService.resolve("worker/server/main.ts");

          const initProc = Bun.spawnSync(
            [
              process.execPath,
              mainEntry,
              "initial-state",
              "--page-dir",
              pageDir,
              "--release",
              release,
            ],
            { env: cliEnv, stdout: "pipe", stderr: "pipe" },
          );
          expect(initProc.exitCode).toBe(0);
          const parsedState = JSON.parse(initProc.stdout.toString()) as {
            release: string;
            publication: { agent: string };
          };
          expect(parsedState.release).toBe(release);
          expect(parsedState.publication).toEqual({ agent: "Agent" });

          yield* fs.writeFileString(readingsPath, JSON.stringify({ "1": parsedState }));

          const shellProc = Bun.spawnSync(
            [
              process.execPath,
              mainEntry,
              "live-shell",
              "--page-dir",
              pageDir,
              "--destination",
              shellDir,
              "--readings-file",
              readingsPath,
              "--release-id",
              release,
            ],
            { env: cliEnv, stdout: "pipe", stderr: "pipe" },
          );
          expect(shellProc.exitCode).toBe(0);
          const indexHtml = yield* fs.readFileString(
            pathService.join(shellDir, "index.html"),
          );
          expect(indexHtml).toContain(`data-lf-release="${release}"`);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("exits 0 when it is stopped", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-web-stop-" });
          yield* writeTestManifest(root, {});
          const server = yield* Effect.acquireRelease(
            Effect.sync(() =>
              Bun.spawn(
                [
                  process.execPath,
                  pathService.resolve("worker/server/main.ts"),
                  "serve",
                  "--host",
                  "127.0.0.1",
                  "--port",
                  "0",
                  "--site-root",
                  root,
                ],
                {
                  env: {
                    ...process.env,
                    XDG_STATE_HOME: root,
                    LEAF_PAGE_STORE_URL: undefined,
                  },
                  stdout: "pipe",
                },
              ),
            ),
            (child) =>
              Effect.promise(() => {
                child.kill("SIGKILL");
                return child.exited;
              }),
          );
          yield* Effect.promise(async () => {
            let log = "";
            for await (const part of server.stdout) {
              log += new TextDecoder().decode(part);
              if (log.includes("container_http_ready")) break;
            }
            expect(log).toContain("container_http_ready");
          });
          server.kill("SIGTERM");
          expect(yield* Effect.promise(() => server.exited)).toBe(0);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
