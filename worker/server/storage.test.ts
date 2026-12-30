/**
 * Durable page-record, TAR restore, chunk deduplication, DraftsHost CAS,
 * frozen response, watcher, and shutdown-flush tests for `worker/server/storage.ts`.
 */
import { BunServices } from "@effect/platform-bun";
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Path,
  Queue,
  Ref,
  Scope,
  Stream,
} from "effect";
import { describe, expect, it } from "vitest";
import { DRAFTS_RECORD } from "../../server/records/drafts-record";
import { readEvents } from "../../server/records/events";
import { readDrafts, writeDraft } from "../../server/serving/drafts";
import { storeUploadedMedia } from "../../server/serving/media";
import { bindFile, unbindFile } from "../../server/source/file-bindings";
import {
  listRevisions,
  loadRevision,
  revisionEvents,
} from "../../server/source/revisions";
import { DRAFTS_FILE } from "../../server/storage/files";
import { startWebsiteServer } from "./http";
import { initialState } from "./live-shell";
import {
  CHUNK_BYTES,
  Publications,
  draftsHostFromPublications,
  makePublications,
  restorePublications,
} from "./storage";
import {
  BASIC_PAGE_HTML,
  type CapturedAgentLog,
  appendUserComment,
  initPageFixture,
  makeGate,
  makeIsolatedWebsiteLayer,
  startFakePageStore,
  writeTestManifest,
} from "./test-fixtures";

describe("worker/server/storage", () => {
  it("restores shared chunks once across pages, retries corrupt TAR once, drops removed pages, and refuses wrong release", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-restore-",
          });
          const stateRoot = pathService.join(root, "state");
          const logsRef = yield* Ref.make<Array<CapturedAgentLog>>([]);
          const layer = makeIsolatedWebsiteLayer({ stateRoot, logsRef });

          yield* Effect.gen(function* () {
            const store = yield* startFakePageStore();
            const siteA = pathService.join(root, "site-a");
            const firstDir = pathService.join(siteA, "first");
            const secondDir = pathService.join(siteA, "second");
            yield* initPageFixture(firstDir, BASIC_PAGE_HTML, { stamp: "v1" });
            yield* initPageFixture(secondDir, BASIC_PAGE_HTML, { stamp: "v1" });

            // Write an identical multi-chunk payload (> 1 MiB) into both pages.
            const bigPayload = new Uint8Array(CHUNK_BYTES + 1234).fill(0x61);
            yield* fs.writeFile(pathService.join(firstDir, "shared.bin"), bigPayload);
            yield* fs.writeFile(pathService.join(secondDir, "shared.bin"), bigPayload);
            yield* fs.utimes(
              pathService.join(firstDir, "shared.bin"),
              1_700_000_123,
              1_700_000_123,
            );

            yield* writeTestManifest(siteA, {
              "/first": { directory: "first", kind: "example" },
              "/second": { directory: "second", kind: "example" },
            });

            const pubs = yield* makePublications(
              siteA,
              new Set(["/first", "/second"]),
              { storeUrl: store.url },
            );
            yield* pubs.settle(firstDir);
            yield* pubs.settle(secondDir);
            expect(store.state.publications).toHaveLength(2);

            // Corrupt the first TAR response to prove single automatic retry.
            store.state.corruptTarOnce = true;

            // Restore into a new release that dropped `/first` while keeping `/second`.
            const siteB = pathService.join(root, "site-b");
            yield* fs.makeDirectory(pathService.join(siteB, "second"), {
              recursive: true,
            });
            yield* writeTestManifest(siteB, {
              "/second": { directory: "second", kind: "example" },
            });

            const restored = yield* restorePublications(siteB, { storeUrl: store.url });
            expect(restored).not.toBeNull();
            expect(yield* fs.exists(pathService.join(siteB, "first"))).toBe(false);
            const restoredBig = yield* fs.readFile(
              pathService.join(siteB, "second", "shared.bin"),
            );
            expect(restoredBig.byteLength).toBe(bigPayload.byteLength);

            const logs = yield* Ref.get(logsRef);
            expect(logs.some((l) => l.event === "page_restore_retried")).toBe(true);
            const completed = logs.find((l) => l.event === "page_restore_completed");
            expect(completed).toBeDefined();
            expect(Number(completed!["files"])).toBeGreaterThan(0);

            // Container running another release is refused with 409 on startup.
            store.state.release = "9".repeat(64);
            const wrongRelease = yield* restorePublications(siteB, {
              storeUrl: store.url,
            }).pipe(Effect.result);
            expect(wrongRelease._tag).toBe("Failure");
            if (wrongRelease._tag === "Failure") {
              expect(wrongRelease.failure._tag).toBe("PageStoreRefusedError");
            }
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("publishes frozen responses without Leaf-Body-SHA256, reuses release edge assets, and omits api/news when work is owed", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-frozen-",
          });
          const stateRoot = pathService.join(root, "state");
          const layer = makeIsolatedWebsiteLayer({ stateRoot });

          yield* Effect.gen(function* () {
            const store = yield* startFakePageStore();
            const site = pathService.join(root, "site");
            const pageDir = pathService.join(site, "page");
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });

            const rev1Name = revisionEvents(yield* readEvents(pageDir)).get(
              1,
            )!.activation!;
            const init = yield* initialState(pageDir, "0".repeat(64));
            const manifest = yield* writeTestManifest(site, {
              "/example": {
                directory: "page",
                kind: "example",
                revisions: [rev1Name],
                layer: init.layer.identity,
              },
            });
            const releaseRoot = `${manifest.pages["/example"]!.assets}/revisions/${rev1Name}`;

            // Idle restored page includes api/news and loads rev1 resources from edge release.
            const pubs = yield* makePublications(site, new Set(["/example"]), {
              storeUrl: store.url,
            });
            yield* pubs.settle(pageDir);
            const idlePub = store.state.publications.at(-1)!;
            expect(idlePub.responses["api/news"]).toBeDefined();
            expect(idlePub.responses[""]!.headers["leaf-body-sha256"]).toBeUndefined();
            const idleDocBytes = new Uint8Array(
              idlePub.responses[""]!.chunks.flatMap((d) => [
                ...store.state.blobs.get(d)!,
              ]),
            );
            const idleDoc = new TextDecoder().decode(idleDocBytes);
            expect(idleDoc).toContain(`data-lf-entry="${releaseRoot}/leaf.js"`);
            expect(idleDoc).not.toContain("data-lf-interaction-log");
            // No duplicate runtime/layer assets captured for published revision 1.
            expect(
              Object.keys(idlePub.responses).filter((p) => p.includes("revisions/")),
            ).toEqual([`revisions/${rev1Name}.html`]);

            // Once a user comment owes an answer, api/news is omitted so tabs wake the container.
            yield* appendUserComment(pageDir, "Saved beside the published revision");
            yield* pubs.settle(pageDir);
            const owedPub = store.state.publications.at(-1)!;
            expect(owedPub.responses["api/news"]).toBeUndefined();

            // A document-only edit (rev 2) still reuses rev 1's release asset tree.
            yield* fs.writeFileString(
              pathService.join(pageDir, "index.html"),
              BASIC_PAGE_HTML.replace("Plan</h2>", "Revised plan</h2>"),
            );
            yield* pubs.settle(pageDir);
            const rev2Name = revisionEvents(yield* readEvents(pageDir)).get(
              2,
            )!.activation!;
            const rev2Pub = store.state.publications.at(-1)!;
            expect(
              Object.keys(rev2Pub.responses).filter((p) => p.includes("revisions/")),
            ).toEqual([`revisions/${rev1Name}.html`, `revisions/${rev2Name}.html`]);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("persists drafts via DraftsHost CAS, survives restart, and reconciles lost-response conflicts", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-drafts-",
          });
          const stateRoot = pathService.join(root, "state");
          const layer = makeIsolatedWebsiteLayer({ stateRoot });

          yield* Effect.gen(function* () {
            const store = yield* startFakePageStore();
            const site = pathService.join(root, "site");
            const pageDir = pathService.join(site, "page");
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
            yield* writeTestManifest(site, {
              "/example": { directory: "page", kind: "example" },
            });

            const pubs = (yield* restorePublications(site, { storeUrl: store.url }))!;
            const draftsLayer = draftsHostFromPublications(pubs);

            // Draft write reaches Durable Object with zero page publication commit.
            const first = yield* writeDraft(pageDir, {
              context: "general",
              expect: [],
              record: { attempt: "a1", text: "Words a1" },
            }).pipe(Effect.provide(draftsLayer));
            expect(first.written).toBe(true);
            expect(store.state.publications).toHaveLength(0);

            // Simulate a lost response: DO takes version 2, container sees 502 error.
            store.state.lose = true;
            const lost = yield* writeDraft(pageDir, {
              context: "general",
              expect: ["a1"],
              record: { attempt: "a2", text: "Words a2" },
            }).pipe(Effect.provide(draftsLayer), Effect.result);
            expect(lost._tag).toBe("Failure");
            if (lost._tag === "Failure") {
              expect(lost.failure._tag).toBe("DraftsHostError");
            }

            // Next write discovers the DO's newer version via CAS, adopts it, and commits version 3!
            const third = yield* writeDraft(pageDir, {
              context: "reply:other",
              expect: [],
              record: { attempt: "b1", text: "Words b1" },
            }).pipe(Effect.provide(draftsLayer));
            expect(third.written).toBe(true);
            expect(third.version).toBe(3);

            // Fresh container starts from clean image and restores both drafts from DO!
            const freshSite = pathService.join(root, "fresh-site");
            yield* initPageFixture(
              pathService.join(freshSite, "page"),
              BASIC_PAGE_HTML,
              {
                stamp: "v1",
              },
            );
            yield* writeTestManifest(freshSite, {
              "/example": { directory: "page", kind: "example" },
            });
            const restoredPubs = yield* restorePublications(freshSite, {
              storeUrl: store.url,
            });
            expect(restoredPubs).not.toBeNull();
            const restoredDrafts = yield* readDrafts(
              pathService.join(freshSite, "page"),
            );
            expect(restoredDrafts.version).toBe(3);
            expect(restoredDrafts.drafts["general"]?.attempt).toBe("a2");
            expect(restoredDrafts.drafts["reply:other"]?.attempt).toBe("b1");
            const diskStore = yield* DRAFTS_RECORD.read(
              pathService.join(freshSite, "page", DRAFTS_FILE),
            );
            expect(diskStore?.version).toBe(3);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("answers bound-file saves only once stored, recovers from store failure, gates visitor reads, and flushes writes on close", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-live-store-",
          });
          const stateRoot = pathService.join(root, "state");
          const layer = makeIsolatedWebsiteLayer({ stateRoot });

          yield* Effect.gen(function* () {
            const store = yield* startFakePageStore();
            const site = pathService.join(root, "site");
            const pageDir = pathService.join(site, "page");
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
            const notesPath = pathService.join(pageDir, "files", "notes.md");
            yield* fs.makeDirectory(pathService.dirname(notesPath), {
              recursive: true,
            });
            yield* fs.writeFileString(notesPath, "Published words.\n");
            yield* bindFile(pageDir, "notes", notesPath);
            yield* writeTestManifest(site, {
              "/example": { directory: "page", kind: "example" },
            });

            const pubScope = yield* Scope.make();
            const pubs = (yield* restorePublications(site, {
              storeUrl: store.url,
              retryBase: Duration.millis(20),
              retryCap: Duration.millis(50),
            }).pipe(Effect.provideService(Scope.Scope, pubScope)))!;
            const draftsLayer = draftsHostFromPublications(pubs);

            const server = yield* startWebsiteServer({
              siteRoot: site,
              host: "127.0.0.1",
              port: 0,
            }).pipe(
              Effect.provide(draftsLayer),
              Effect.provideService(Publications, pubs),
            );

            // Opening a page with only a GET leaves no publication record.
            const initialFile = (yield* Effect.promise(() =>
              fetch(`${server.origin}/example/api/files/notes`).then((r) => r.json()),
            )) as { revision: string; text: string };
            expect(initialFile.text).toBe("Published words.\n");
            expect(store.state.publications).toHaveLength(0);

            // Store failure during bound-file save answers 500; retry sees 409 and commits!
            store.state.fail = true;
            const failedSave = yield* Effect.promise(() =>
              fetch(`${server.origin}/example/api/files/notes`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  revision: initialFile.revision,
                  text: "Reader saved words.\n",
                }),
              }),
            );
            expect(failedSave.status).toBe(500);
            expect(store.state.publications).toHaveLength(0);

            store.state.fail = false;
            const retrySave = yield* Effect.promise(() =>
              fetch(`${server.origin}/example/api/files/notes`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  revision: initialFile.revision,
                  text: "Reader saved words.\n",
                }),
              }),
            );
            expect(retrySave.status).toBe(409);
            const staleBody = (yield* Effect.promise(() => retrySave.json())) as {
              current: { text: string };
            };
            expect(staleBody.current.text).toBe("Reader saved words.\n");
            expect(store.state.publications).toHaveLength(1);

            // Read while an agent edit upload is paused answers immediately (`wait: false`).
            const agentGate = yield* makeGate;
            store.state.onCommitGate = agentGate.waitGate;
            yield* fs.writeFileString(
              pathService.join(pageDir, "agent-note.txt"),
              "agent draft",
            );
            const agentUpload = yield* pubs.settle(pageDir).pipe(Effect.forkChild);
            yield* agentGate.reached;

            const readDuringAgent = yield* Effect.promise(() =>
              fetch(`${server.origin}/example/api/state`),
            );
            expect(readDuringAgent.status).toBe(200);

            // Write a file DURING the held upload, then close Publications before releasing
            // the upload: the final settle on close MUST publish the late edit!
            yield* fs.writeFileString(
              pathService.join(pageDir, "late-write.txt"),
              "flushed on stop",
            );
            const closingFiber = yield* Scope.close(pubScope, Exit.void).pipe(
              Effect.forkChild,
            );
            store.state.onCommitGate = undefined;
            yield* agentGate.release;
            yield* Fiber.join(agentUpload);
            yield* Fiber.join(closingFiber);

            const lastRecord = store.state.committed.get("/example")!.record;
            expect(lastRecord["late-write.txt"]).toBeDefined();
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("subscribes once per open page without busy-spinning (H1) and times out mid-body DO stalls (Fault #4)", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-web-h1-" });
          const stateRoot = pathService.join(root, "state");
          const logsRef = yield* Ref.make<Array<CapturedAgentLog>>([]);
          const layer = makeIsolatedWebsiteLayer({ stateRoot, logsRef });

          yield* Effect.gen(function* () {
            const store = yield* startFakePageStore();
            const site = pathService.join(root, "site");
            const pageDir = pathService.join(site, "page");
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
            yield* writeTestManifest(site, {
              "/example": { directory: "page", kind: "example" },
            });

            // H1: open subscribes ONCE to watchChanges even across multiple emitted changes.
            let subscribeCount = 0;
            const changeQueue = yield* Queue.unbounded<void>();
            const watchEffect = Effect.sync(() => {
              subscribeCount += 1;
              return Stream.fromQueue(changeQueue);
            });

            const pubScope = yield* Scope.make();
            const pubs = yield* makePublications(site, new Set(["/example"]), {
              storeUrl: store.url,
              requestTimeout: Duration.millis(120),
              retryBase: Duration.millis(30),
              retryCap: Duration.millis(60),
            }).pipe(Effect.provideService(Scope.Scope, pubScope));

            yield* pubs.open(pageDir, watchEffect);
            yield* pubs.settle(pageDir);
            yield* fs.writeFileString(pathService.join(pageDir, "a.txt"), "1");
            yield* Queue.offer(changeQueue, undefined);
            yield* pubs.settle(pageDir);
            yield* fs.writeFileString(pathService.join(pageDir, "b.txt"), "2");
            yield* Queue.offer(changeQueue, undefined);
            yield* pubs.settle(pageDir);
            expect(subscribeCount).toBe(1);

            // Fault #4: mid-body DO stall times out cleanly and releases page.lock so next settle commits.
            store.state.stallPrepareBody = true;
            yield* fs.writeFileString(pathService.join(pageDir, "c.txt"), "3");
            const stalled = yield* pubs.settle(pageDir).pipe(Effect.result);
            expect(stalled._tag).toBe("Failure");
            if (stalled._tag === "Failure") {
              expect(stalled.failure._tag).toBe("PageStoreRefusedError");
            }

            store.state.stallPrepareBody = false;
            yield* pubs.settle(pageDir);
            expect(
              store.state.committed.get("/example")!.record["c.txt"],
            ).toBeDefined();

            yield* Scope.close(pubScope, Exit.void);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("saves a page's last writes when a signal interrupts the server, and logs an end that could not", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-web-stop-" });
          const logsRef = yield* Ref.make<Array<CapturedAgentLog>>([]);
          const layer = makeIsolatedWebsiteLayer({
            stateRoot: pathService.join(root, "state"),
            logsRef,
          });

          yield* Effect.gen(function* () {
            const store = yield* startFakePageStore();
            const site = pathService.join(root, "site");
            const pageDir = pathService.join(site, "page");
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
            yield* writeTestManifest(site, {
              "/example": { directory: "page", kind: "example" },
            });

            const stopAfterWriting = Effect.fnUntraced(function* (
              name: string,
              breakStore = () => {},
            ) {
              const settled = yield* Deferred.make<void>();
              const server = yield* Effect.gen(function* () {
                const pubs = yield* makePublications(site, new Set(["/example"]), {
                  storeUrl: store.url,
                  requestTimeout: Duration.seconds(2),
                });
                yield* pubs.settle(pageDir);
                yield* Deferred.succeed(settled, undefined);
                return yield* Effect.never;
              }).pipe(Effect.scoped, Effect.forkChild);
              yield* Deferred.await(settled);
              yield* fs.writeFileString(pathService.join(pageDir, name), name);
              breakStore();
              yield* Fiber.interrupt(server);
            });
            const saved = () => store.state.committed.get("/example")!.record;
            const failures = Ref.get(logsRef).pipe(
              Effect.map((logs) =>
                logs.filter((l) => l.event === "page_publication_failed"),
              ),
            );

            yield* stopAfterWriting("late.txt");
            expect(saved()["late.txt"]).toBeDefined();
            expect(yield* failures).toHaveLength(0);

            yield* stopAfterWriting("down.txt", () => {
              store.state.fail = true;
            });
            expect(saved()["down.txt"]).toBeUndefined();
            expect(yield* failures).toHaveLength(1);
            store.state.fail = false;

            yield* stopAfterWriting("hung.txt", () => {
              store.state.stallPrepareBody = true;
            });
            expect(saved()["hung.txt"]).toBeUndefined();
            expect(yield* failures).toHaveLength(2);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("blocks a read showing an unsaved visitor comment until stored and refuses unreadable subdirectories", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-web-gates-" });
          const stateRoot = pathService.join(root, "state");
          const layer = makeIsolatedWebsiteLayer({ stateRoot });

          yield* Effect.gen(function* () {
            const store = yield* startFakePageStore();
            const site = pathService.join(root, "site");
            const pageDir = pathService.join(site, "page");
            yield* initPageFixture(pageDir, BASIC_PAGE_HTML, { stamp: "v1" });
            yield* writeTestManifest(site, {
              "/example": { directory: "page", kind: "example" },
            });

            const pubs = yield* makePublications(site, new Set(["/example"]), {
              storeUrl: store.url,
            });
            yield* pubs.settle(pageDir);
            expect(store.state.publications).toHaveLength(1);

            // Hold upload of a visitor's comment and prove `settle(..., { wait: false })` waits for it.
            const commentGate = yield* makeGate;
            store.state.onCommitGate = commentGate.waitGate;
            yield* appendUserComment(pageDir, "Must persist before read");

            const writer = yield* pubs
              .settle(pageDir, { wait: true })
              .pipe(Effect.forkChild);
            yield* commentGate.reached;

            const readerDone = yield* Deferred.make<void>();
            const reader = yield* pubs
              .settle(pageDir, { wait: false })
              .pipe(
                Effect.ensuring(
                  Deferred.succeed(readerDone, undefined).pipe(Effect.asVoid),
                ),
                Effect.forkChild,
              );
            // Yield fibers: reader must still be blocked on the unsaved user comment.
            yield* Effect.yieldNow;
            yield* Effect.yieldNow;
            expect(yield* Deferred.isDone(readerDone)).toBe(false);

            store.state.onCommitGate = undefined;
            yield* commentGate.release;
            yield* Fiber.join(writer);
            yield* Fiber.join(reader);
            expect(yield* Deferred.isDone(readerDone)).toBe(true);
            expect(store.state.publications).toHaveLength(2);

            // Unreadable directory refuses publication rather than uploading a partial record.
            const blockedDir = pathService.join(pageDir, "secret-notes");
            yield* fs.makeDirectory(blockedDir, { recursive: true });
            yield* fs.writeFileString(pathService.join(blockedDir, "kept.txt"), "kept");
            yield* fs.chmod(blockedDir, 0o000);
            const permResult = yield* pubs
              .settle(pageDir)
              .pipe(
                Effect.ensuring(fs.chmod(blockedDir, 0o755).pipe(Effect.ignore)),
                Effect.result,
              );
            expect(permResult._tag).toBe("Failure");
            expect(store.state.publications).toHaveLength(2);

            // Once readable again, settle succeeds and includes the file.
            yield* pubs.settle(pageDir);
            expect(store.state.publications).toHaveLength(3);
            expect(
              store.state.committed.get("/example")!.record["secret-notes/kept.txt"],
            ).toBeDefined();
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("preserves unstamped activated_at, serves earlier visitor revisions on later releases, swaps media cleanly, and keeps unbound files", async () => {
    const pngA = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      "base64",
    );
    const pngB = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const tmp = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-web-storage-migrate-",
          });
          const stateRoot = pathService.join(tmp, "state");
          const layer = makeIsolatedWebsiteLayer({ stateRoot });

          yield* Effect.gen(function* () {
            const store = yield* startFakePageStore();
            const earlierRelease = "0".repeat(64);
            const laterRelease = "1".repeat(64);

            // 1. Unstamped revision mtime -> activated_at preserved across TAR restore,
            //    image swaps across revisions keep both media responses, and unbinding
            //    a granted file preserves the saved file across restart.
            const siteA = pathService.join(tmp, "site-a");
            const pageA = pathService.join(siteA, "page");
            yield* initPageFixture(pageA, BASIC_PAGE_HTML);
            const rev1Events = yield* readEvents(pageA);
            const rev1Loaded = yield* loadRevision(pageA, 1, rev1Events);
            const manifestHash = rev1Loaded.name.slice(
              rev1Loaded.name.indexOf("-") + 1,
            );
            const rev1File = pathService.join(
              pageA,
              "revisions",
              `${manifestHash}.json`,
            );
            yield* fs.utimes(rev1File, 1_700_000_000, 1_700_000_000);

            yield* writeTestManifest(siteA, {
              "/example": {
                directory: "page",
                kind: "example",
                revisions: [rev1Loaded.name],
                layer: (yield* initialState(pageA, "0".repeat(64))).layer.identity,
              },
            });
            const pubsA = (yield* restorePublications(siteA, { storeUrl: store.url }))!;
            yield* pubsA.open(pageA);

            // Bind, save, then unbind a file — file must still survive restore.
            const noteFile = pathService.join(pageA, "notes.txt");
            yield* fs.writeFileString(noteFile, "Reader saved words.\n");
            yield* bindFile(pageA, "notes", noteFile);
            yield* unbindFile(pageA, "notes");

            // Swap two uploaded images across consecutive revisions.
            const shotA = yield* storeUploadedMedia(
              pageA,
              new Uint8Array(pngA),
              "image/png",
            );
            const shotB = yield* storeUploadedMedia(
              pageA,
              new Uint8Array(pngB),
              "image/png",
            );
            for (const body of [
              `<h2 id="plan-heading">Plan</h2><p><img src="${shotA}" alt="A"></p>`,
              `<h2 id="plan-heading">Plan</h2><p><img src="${shotB}" alt="B"></p>`,
              '<h2 id="plan-heading">Plan, later</h2>',
            ]) {
              yield* fs.writeFileString(
                pathService.join(pageA, "index.html"),
                BASIC_PAGE_HTML.replace('<h2 id="plan-heading">Plan</h2>', body),
              );
              yield* pubsA.settle(pageA);
            }
            const expectedActivatedAt = (yield* initialState(pageA, earlierRelease))
              .active!.activated_at;
            const pubA = store.state.publications.at(-1)!;
            expect(pubA.responses[shotA.replace(/^\/+/, "")]).toBeDefined();
            expect(pubA.responses[shotB.replace(/^\/+/, "")]).toBeDefined();
            expect(listRevisions(yield* readEvents(pageA))).toEqual([1, 2, 3, 4]);

            // 2. Later release restores visitor's earlier page whole, preserves
            //    unstamped activated_at and unbound file, and serves visitor's
            //    revisions from the container rather than the new release's assets.
            const siteB = pathService.join(tmp, "site-b");
            const pageB = pathService.join(siteB, "page");
            yield* initPageFixture(
              pageB,
              BASIC_PAGE_HTML.replace(
                '<h2 id="plan-heading">Plan</h2>',
                '<h2 id="plan-heading">Plan, republished</h2>',
              ),
              { stamp: "v1" },
            );
            const republished = yield* loadRevision(pageB, 1, yield* readEvents(pageB));
            expect(republished.name).not.toBe(rev1Loaded.name);
            yield* writeTestManifest(
              siteB,
              {
                "/example": {
                  directory: "page",
                  kind: "example",
                  revisions: [republished.name],
                  layer: (yield* initialState(pageB, laterRelease)).layer.identity,
                },
              },
              laterRelease,
            );
            store.state.release = laterRelease;
            const pubsB = (yield* restorePublications(siteB, { storeUrl: store.url }))!;
            expect(yield* fs.readFileString(pathService.join(pageB, "notes.txt"))).toBe(
              "Reader saved words.\n",
            );
            const restoredRev1Stat = yield* fs.stat(
              pathService.join(pageB, "revisions", `${manifestHash}.json`),
            );
            expect(
              Math.floor(
                (restoredRev1Stat.mtime._tag === "Some"
                  ? restoredRev1Stat.mtime.value.getTime()
                  : 0) / 1000,
              ),
            ).toBe(1_700_000_000);
            const recovered = yield* initialState(pageB, laterRelease);
            expect(recovered.active!.activated_at).toBe(expectedActivatedAt);
            yield* pubsB.settle(pageB);
            const pubB = store.state.publications.at(-1)!;
            const docB = new TextDecoder().decode(
              Buffer.concat(
                pubB.responses[""]!.chunks.map((d) => store.state.blobs.get(d)!),
              ),
            );
            expect(docB).not.toContain(
              `/_leaf-release/${laterRelease}/example/revisions/`,
            );
            expect(
              Object.keys(pubB.responses).some((p) =>
                p.startsWith(`revisions/${rev1Loaded.name}`),
              ),
            ).toBe(true);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
