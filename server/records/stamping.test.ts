import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Bytes, Deferred, Effect, Fiber, FileSystem, Layer, Path } from "effect";
import { type WholePageState, cmdPageState } from "../commands/page-state";
import { FileLock } from "../platform/file-lock";
import {
  RevisionCache,
  latestRevision,
  listRevisions,
  readRevisionArtifact,
} from "../source/revisions";
import { EVENTS_FILE } from "../storage/files";
import { activateSource, authoredFiles, authoredRoots } from "./activation";
import { readEvents } from "./events";
import { cmdReport } from "./reports";
import { cmdStamp } from "./stamping";
import {
  TEST_ASKING,
  TEST_PAGE,
  TEST_PAGE_GROUP,
  TEST_SETTLED,
  appendEvent,
  makeAgentsTestLayer,
  makeTestPage,
} from "./test-page";

const WORKER_REGISTRY = {
  "lf-test-tasks": { description: "Task container.", content: "members" },
  "lf-test-task": {
    description: "Worker-updated task.",
    attributes: {
      properties: { status: { type: "string", enum: ["active", "review", "done"] } },
      required: ["id", "status"],
    },
    content: "markup",
    owners: ["lf-test-tasks"],
    verbs: { status: { writer: "agent", record: { kind: "value", attr: "status" } } },
  },
};

const utf8 = new TextEncoder();

const wrapFs = (
  base: FileSystem.FileSystem,
  overrides: Partial<FileSystem.FileSystem>,
): Layer.Layer<FileSystem.FileSystem> =>
  Layer.succeed(FileSystem.FileSystem, { ...base, ...overrides });

const wrapLockOnContended = (
  base: FileLock["Service"],
  watchPath: string,
  onContended: Deferred.Deferred<void>,
): Layer.Layer<FileLock> =>
  Layer.succeed(FileLock, {
    ...base,
    acquire: (filePath, options) =>
      Effect.gen(function* () {
        if (filePath === watchPath && (yield* base.probeHeld(filePath))) {
          yield* Deferred.succeed(onContended, undefined);
        }
        return yield* base.acquire(filePath, options);
      }),
    withLock: (filePath, use, options) =>
      Effect.scoped(
        Effect.gen(function* () {
          if (filePath === watchPath && (yield* base.probeHeld(filePath))) {
            yield* Deferred.succeed(onContended, undefined);
          }
          return yield* use(yield* base.acquire(filePath, options));
        }),
      ),
  });

const copyAuthoredTree = (fromDir: string, toDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const roots = authoredRoots(fromDir, pathService);
    const files = yield* authoredFiles(roots.source, roots.companions);
    for (const [rel, data] of files) {
      const target = pathService.join(toDir, rel);
      yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
      yield* fs.writeFile(target, data);
    }
    return files;
  });

const assertSameFileMaps = (
  actual: ReadonlyMap<string, Uint8Array>,
  expected: ReadonlyMap<string, Uint8Array>,
) => {
  assert.deepStrictEqual([...actual.keys()].sort(), [...expected.keys()].sort());
  for (const [k, v] of expected) {
    assert.isTrue(Bytes.Equivalence(actual.get(k)!, v), `file mismatch for ${k}`);
  }
};

describe("records/stamping", () => {
  it.live(
    "installs or restores complete authored inputs before concurrent activation can capture them",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const p = yield* makeTestPage({
            prefix: "leaf-stamping-",
            html: TEST_PAGE.replace(
              "</head>",
              '<script type="module" src="/page/a.js"></script><script type="module" src="/page/b.js"></script></head>',
            ),
            files: {
              "page/a.js": "export const a = 1;",
              "page/b.js": "export const b = 1;",
            },
          });

          yield* Effect.gen(function* () {
            const baseLock = yield* FileLock;
            yield* cmdStamp(p.pageDir, "Original");

            const roots = authoredRoots(p.pageDir, pathService);
            const previous = yield* authoredFiles(roots.source, roots.companions);
            const expectedDigest = ((yield* cmdPageState(p.pageDir)) as WholePageState)
              .source.digest;
            const first = latestRevision(yield* readEvents(p.pageDir));
            assert.strictEqual(first, 1);
            const logBefore = yield* fs.readFile(
              pathService.join(p.pageDir, EVENTS_FILE),
            );

            const candidate = pathService.join(p.root, "candidate");
            yield* copyAuthoredTree(p.pageDir, candidate);
            yield* fs.writeFileString(
              pathService.join(candidate, "page", "a.js"),
              "export const a = 2;",
            );
            yield* fs.writeFileString(
              pathService.join(candidate, "page", "b.js"),
              "import './missing.js';",
            );

            const writeReached = yield* Deferred.make<void>();
            const releaseWrite = yield* Deferred.make<void>();
            const lockContended = yield* Deferred.make<void>();
            const targetA = pathService.join(p.pageDir, "page", "a.js");
            const targetB = pathService.join(p.pageDir, "page", "b.js");
            const markerBytes = utf8.encode("export const a = 2;");
            const pinnedMtime = 1_700_000_000;
            yield* fs.utimes(targetA, pinnedMtime, pinnedMtime);
            yield* fs.utimes(targetB, pinnedMtime, pinnedMtime);

            const stampFsLayer = wrapFs(fs, {
              writeFile: (filePath, data, options) =>
                fs.writeFile(filePath, data, options).pipe(
                  // Pin mtime to simulate write + rollback landing in the same 1ms filesystem tick.
                  Effect.tap(() =>
                    filePath === targetA || filePath === targetB
                      ? fs.utimes(filePath, pinnedMtime, pinnedMtime)
                      : Effect.void,
                  ),
                  Effect.tap(() =>
                    filePath === targetA && Bytes.Equivalence(data, markerBytes)
                      ? Deferred.succeed(writeReached, undefined).pipe(
                          Effect.andThen(Deferred.await(releaseWrite)),
                        )
                      : Effect.void,
                  ),
                ),
            });

            const replacingFiber = yield* cmdStamp(p.pageDir, "Candidate", {
              replace: [candidate, expectedDigest],
            }).pipe(Effect.provide(stampFsLayer), Effect.forkChild);
            yield* Deferred.await(writeReached);

            const activatingFiber = yield* activateSource(p.pageDir).pipe(
              Effect.provide(
                wrapLockOnContended(
                  baseLock,
                  pathService.join(p.pageDir, EVENTS_FILE),
                  lockContended,
                ),
              ),
              Effect.forkChild,
            );
            yield* Deferred.await(lockContended);
            yield* Deferred.succeed(releaseWrite, undefined);

            const stampErr = yield* Fiber.join(replacingFiber).pipe(Effect.flip);
            assert.strictEqual(stampErr._tag, "RefusedError");
            if (stampErr._tag === "RefusedError")
              assert.match(stampErr.reason, /missing\.js/);
            const activated = yield* Fiber.join(activatingFiber);

            assert.deepStrictEqual(
              [activated.revision, activated.created],
              [first, false],
            );
            assertSameFileMaps(
              yield* authoredFiles(roots.source, roots.companions),
              previous,
            );
            assert.isTrue(
              Bytes.Equivalence(
                yield* fs.readFile(pathService.join(p.pageDir, EVENTS_FILE)),
                logBefore,
              ),
            );

            yield* fs.writeFileString(
              pathService.join(candidate, "page", "b.js"),
              "export const b = 2;",
            );
            yield* cmdStamp(p.pageDir, "Complete", {
              replace: [candidate, expectedDigest],
            });
            const second = latestRevision(yield* readEvents(p.pageDir));
            assert.isAbove(second!, first!);
            assert.strictEqual(
              new TextDecoder().decode(
                (yield* readRevisionArtifact(p.pageDir, first!)).resources.get(
                  "/page/a.js",
                )!.data,
              ),
              "export const a = 1;",
            );

            const staleErr = yield* cmdStamp(p.pageDir, "Stale", {
              replace: [candidate, expectedDigest],
            }).pipe(Effect.flip);
            assert.strictEqual(staleErr._tag, "RefusedError");
            if (staleErr._tag === "RefusedError") {
              assert.include(staleErr.reason, "authored inputs changed");
            }
          }).pipe(Effect.provide(makeAgentsTestLayer(p.stateHome)));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "page state digest guards the complete authored tree and repairs empty or missing index.html",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const p = yield* makeTestPage({ prefix: "leaf-stamping-" });

          yield* Effect.gen(function* () {
            const digestOf = () =>
              cmdPageState(p.pageDir).pipe(
                Effect.map((s) => (s as WholePageState).source.digest),
              );
            const initial = yield* digestOf();
            const companion = yield* p.write("page/nested/notes.txt", "Original notes");
            const added = yield* digestOf();
            assert.notStrictEqual(added, initial);

            const candidate = pathService.join(p.root, "candidate");
            yield* copyAuthoredTree(p.pageDir, candidate);
            const candHtml = pathService.join(candidate, "index.html");
            yield* fs.writeFileString(
              candHtml,
              (yield* fs.readFileString(candHtml)).replace(
                "<h2>Plan</h2>",
                "<h2>Updated plan</h2>",
              ),
            );

            yield* fs.writeFileString(companion, "Another author's notes");
            const edited = yield* digestOf();
            assert.notStrictEqual(edited, initial);
            assert.notStrictEqual(edited, added);

            const refusedEdit = yield* cmdStamp(p.pageDir, "Updated plan", {
              replace: [candidate, added],
            }).pipe(Effect.flip);
            assert.strictEqual(refusedEdit._tag, "RefusedError");
            if (refusedEdit._tag === "RefusedError") {
              assert.include(refusedEdit.reason, "authored inputs changed");
            }
            assert.strictEqual(
              yield* fs.readFileString(companion),
              "Another author's notes",
            );

            yield* fs.remove(companion);
            const deleted = yield* digestOf();
            assert.strictEqual(deleted, initial);
            assert.strictEqual(
              (yield* cmdStamp(p.pageDir, "Updated plan", {
                replace: [candidate, added],
              }).pipe(Effect.flip))._tag,
              "RefusedError",
            );
            assert.isFalse(yield* fs.exists(companion));

            yield* fs.remove(
              pathService.join(candidate, "page", "nested", "notes.txt"),
            );
            yield* cmdStamp(p.pageDir, "Updated plan", {
              replace: [candidate, deleted],
            });
            assert.include(yield* p.readText("index.html"), "Updated plan");
            assert.notStrictEqual(yield* digestOf(), deleted);
          }).pipe(Effect.provide(makeAgentsTestLayer(p.stateHome)));

          // Repair empty or missing index.html via --replace
          for (const broken of ["", null] as const) {
            const r = yield* makeTestPage({ prefix: "leaf-stamping-" });
            yield* Effect.gen(function* () {
              const candidate = pathService.join(r.root, "candidate");
              yield* copyAuthoredTree(r.pageDir, candidate);
              const validDigest = ((yield* cmdPageState(r.pageDir)) as WholePageState)
                .source.digest;
              if (broken === null)
                yield* fs.remove(pathService.join(r.pageDir, "index.html"));
              else yield* r.writeHtml(broken);

              const invalid = ((yield* cmdPageState(r.pageDir)) as WholePageState)
                .source;
              assert.isNotNull(invalid.error);
              assert.isFalse(invalid.live);
              assert.notStrictEqual(invalid.digest, validDigest);

              yield* cmdStamp(r.pageDir, "Repaired source", {
                replace: [candidate, invalid.digest],
              });
              assert.strictEqual(
                ((yield* cmdPageState(r.pageDir)) as WholePageState).source.digest,
                validDigest,
              );
            }).pipe(Effect.provide(makeAgentsTestLayer(r.stateHome)));
          }
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("stamp and report serialize on one log order under the page lock", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const taskHtml = (status: string) =>
          TEST_PAGE.replace(
            "<h2>Plan</h2>",
            `<h2>Plan</h2><lf-test-tasks id="work"><lf-test-task id="t-parser" status="${status}"><strong>Parser</strong></lf-test-task></lf-test-tasks>`,
          );
        const p = yield* makeTestPage({
          prefix: "leaf-stamping-",
          html: taskHtml("active"),
          pageRegistry: WORKER_REGISTRY,
          files: {
            "page/widgets/lf-test-task.js":
              "export class LfTestTask extends HTMLElement {}\n",
          },
        });

        yield* Effect.gen(function* () {
          const baseLock = yield* FileLock;
          yield* cmdStamp(p.pageDir, "v1");
          yield* p.writeHtml(taskHtml("review"));

          const atCommit = yield* Deferred.make<void>();
          const resumeCommit = yield* Deferred.make<void>();
          const reportBlocked = yield* Deferred.make<void>();
          const revsDir = pathService.join(p.pageDir, "revisions");

          const stampFsLayer = wrapFs(fs, {
            rename: (oldPath, newPath) =>
              fs
                .rename(oldPath, newPath)
                .pipe(
                  Effect.tap(() =>
                    newPath.startsWith(revsDir) && newPath.endsWith(".json")
                      ? Deferred.succeed(atCommit, undefined).pipe(
                          Effect.andThen(Deferred.await(resumeCommit)),
                        )
                      : Effect.void,
                  ),
                ),
          });
          const stampFiber = yield* cmdStamp(p.pageDir, "absorb").pipe(
            Effect.provide(stampFsLayer),
            Effect.forkChild,
          );
          yield* Deferred.await(atCommit);
          assert.isTrue(
            yield* baseLock.probeHeld(pathService.join(p.pageDir, EVENTS_FILE)),
          );

          const reportFiber = yield* cmdReport(p.pageDir, "t-parser", "status", [
            "value=review",
          ]).pipe(
            Effect.provide(wrapLockOnContended(baseLock, p.pageDir, reportBlocked)),
            Effect.forkChild,
          );
          yield* Deferred.await(reportBlocked);
          yield* Deferred.succeed(resumeCommit, undefined);
          yield* Fiber.join(stampFiber);
          yield* Fiber.join(reportFiber);

          const events = yield* readEvents(p.pageDir);
          const v2 = events.filter((e) => e.kind === "version").at(-1)!;
          const rep = events.filter((e) => e.kind === "report").at(-1)!;
          assert.strictEqual(v2.version, 2);
          assert.isUndefined(v2.settles);
          assert.strictEqual(rep.revision, 2);
        }).pipe(Effect.provide(makeAgentsTestLayer(p.stateHome)));
      }),
    ).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "adopts concurrent tab activation, re-checks arriving events, lands under churn, and records replaced.asked",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const askingHtml = TEST_PAGE.replace(TEST_PAGE_GROUP, TEST_ASKING);

          // 1. Concurrent tab activation during stamp pre-check is adopted without duplicate revision.
          const p1 = yield* makeTestPage({
            prefix: "leaf-stamping-",
            html: askingHtml,
          });
          yield* Effect.gen(function* () {
            yield* cmdStamp(p1.pageDir, "v1");
            yield* p1.writeHtml(
              askingHtml.replace("<title>t</title>", "<title>next</title>"),
            );

            const preCheckEntered = yield* Deferred.make<void>();
            const releasePreCheck = yield* Deferred.make<void>();
            let pausedOnce = false;
            const indexPath = pathService.join(p1.pageDir, "index.html");
            const stampFiber = yield* cmdStamp(p1.pageDir, "next").pipe(
              Effect.provide(
                wrapFs(fs, {
                  readFile: (filePath) =>
                    fs.readFile(filePath).pipe(
                      Effect.tap(() => {
                        if (filePath === indexPath && !pausedOnce) {
                          pausedOnce = true;
                          return Deferred.succeed(preCheckEntered, undefined).pipe(
                            Effect.andThen(Deferred.await(releasePreCheck)),
                          );
                        }
                        return Effect.void;
                      }),
                    ),
                }),
              ),
              Effect.forkChild,
            );
            yield* Deferred.await(preCheckEntered);

            yield* appendEvent(p1.pageDir, {
              kind: "action",
              author: "user",
              revision: 1,
              widget: "choice",
              verb: "choose",
              detail: { value: ["flag-first"] },
              answered: true,
            });
            const tabAct = yield* activateSource(p1.pageDir);
            assert.deepStrictEqual([tabAct.created, tabAct.revision], [true, 2]);
            yield* Deferred.succeed(releasePreCheck, undefined);
            yield* Fiber.join(stampFiber);

            const events = yield* readEvents(p1.pageDir);
            assert.deepStrictEqual(listRevisions(events), [1, 2]);
            assert.deepStrictEqual(
              events
                .filter((e) => e.kind === "version" || e.kind === "action")
                .map((e) => [
                  e.kind,
                  e.kind === "version" ? e.version : null,
                  e.revision ?? null,
                ]),
              [
                ["version", 1, 1],
                ["action", null, 1],
                ["version", 2, 2],
              ],
            );
          }).pipe(Effect.provide(makeAgentsTestLayer(p1.stateHome)));

          // 2. Arriving comment with conflicting id during pre-check causes stamp refusal.
          const p2 = yield* makeTestPage({ prefix: "leaf-stamping-" });
          yield* Effect.gen(function* () {
            yield* cmdStamp(p2.pageDir, "v1");
            yield* p2.writeHtml(
              TEST_PAGE.replace(
                "</main>",
                '<p id="arriving-message">New paragraph.</p></main>',
              ),
            );
            const indexPath = pathService.join(p2.pageDir, "index.html");
            let appended = false;
            const txCtx = yield* Effect.context<
              FileLock | FileSystem.FileSystem | Path.Path | RevisionCache
            >();
            const refused = yield* cmdStamp(p2.pageDir, "next").pipe(
              Effect.provide(
                wrapFs(fs, {
                  readFile: (filePath) =>
                    fs.readFile(filePath).pipe(
                      Effect.tap(() => {
                        if (filePath === indexPath && !appended) {
                          appended = true;
                          return appendEvent(p2.pageDir, {
                            kind: "comment",
                            author: "agent",
                            revision: 1,
                            text: 'Keep distinct.\n\n<p id="arriving-message">Concurrent reply.</p>',
                          }).pipe(
                            Effect.provideContext(txCtx),
                            Effect.asVoid,
                            Effect.orDie,
                          );
                        }
                        return Effect.void;
                      }),
                    ),
                }),
              ),
              Effect.flip,
            );
            assert.strictEqual(refused._tag, "RefusedError");
            if (refused._tag === "RefusedError")
              assert.include(refused.reason, "arriving-message");
            assert.strictEqual(
              (yield* readEvents(p2.pageDir)).filter((e) => e.kind === "version")
                .length,
              1,
            );
          }).pipe(Effect.provide(makeAgentsTestLayer(p2.stateHome)));

          // 3. Stamp still lands under the lock when user actions arrive during every pre-check.
          const p3 = yield* makeTestPage({
            prefix: "leaf-stamping-",
            html: askingHtml,
          });
          yield* Effect.gen(function* () {
            yield* cmdStamp(p3.pageDir, "v1");
            yield* p3.writeHtml(
              askingHtml.replace("<title>t</title>", "<title>next</title>"),
            );
            const indexPath = pathService.join(p3.pageDir, "index.html");
            const movedSeqs: Array<number> = [];
            const baseLock = yield* FileLock;
            const eventsPath = pathService.join(p3.pageDir, EVENTS_FILE);
            const txCtx = yield* Effect.context<
              FileLock | FileSystem.FileSystem | Path.Path | RevisionCache
            >();
            const note = yield* cmdStamp(p3.pageDir, "next").pipe(
              Effect.provide(
                wrapFs(fs, {
                  readFile: (filePath) =>
                    fs.readFile(filePath).pipe(
                      Effect.tap(() =>
                        Effect.gen(function* () {
                          if (
                            filePath === indexPath &&
                            movedSeqs.length < 2 &&
                            !(yield* baseLock.probeHeld(eventsPath))
                          ) {
                            const record = yield* appendEvent(p3.pageDir, {
                              kind: "action",
                              author: "user",
                              revision: 1,
                              widget: "choice",
                              verb: "choose",
                              detail: { value: ["flag-first"] },
                              answered: true,
                            });
                            movedSeqs.push(record.seq);
                          }
                        }).pipe(Effect.provideContext(txCtx), Effect.orDie),
                      ),
                    ),
                }),
              ),
            );
            assert.isAbove(movedSeqs.length, 0);
            assert.strictEqual(note.kind, "version");
            if (note.kind === "version") {
              assert.deepStrictEqual([note.version, note.revision], [2, 2]);
            }
            assert.isAbove(note.seq, Math.max(...movedSeqs));
          }).pipe(Effect.provide(makeAgentsTestLayer(p3.stateHome)));

          // 4. Publishing a version records replaced.asked on the version event.
          const p4 = yield* makeTestPage({
            prefix: "leaf-stamping-",
            html: askingHtml,
          });
          yield* Effect.gen(function* () {
            assert.isNull((yield* activateSource(p4.pageDir)).error);
            yield* p4.writeHtml(askingHtml.replace(TEST_ASKING, TEST_SETTLED));
            yield* cmdStamp(p4.pageDir, "Settle choice");
            const versions = (yield* readEvents(p4.pageDir)).filter(
              (e) => e.kind === "version",
            );
            assert.strictEqual(versions.length, 1);
            assert.strictEqual(versions[0]!.revision, 2);
            assert.deepStrictEqual(versions[0]!.replaced?.asked, ["choice"]);
            const state = (yield* cmdPageState(p4.pageDir, undefined, {
              includeFinished: true,
            })) as WholePageState;
            assert.deepStrictEqual(
              state.questions.map((q) => [q["state"], q["outcome"]]),
              [["ended", "dropped"]],
            );
          }).pipe(Effect.provide(makeAgentsTestLayer(p4.stateHome)));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
  );
});
