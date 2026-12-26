/**
 * Unit tests for `server/serving/page-inputs.ts`:
 * - `isPageInput` classification across watched inputs vs `UNWATCHED` noise
 * - `openWatchFeed`: direct `fs.watch` fast path, filtered noise (zero spurious
 *   wakes), dynamic `sync`, 2s stamp re-read recovery for silent/refused watches,
 *   replaced folders, prefix-watched session files, dropped bursts, and EMFILE
 *   fallback, and clean handle release on scope close.
 */
import { BunServices } from "@effect/platform-bun";
import {
  ConfigProvider,
  DateTime,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  PlatformError,
  Queue,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import { PAGE_CLAIM } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { FileLock } from "../platform/file-lock";
import { Leases } from "../platform/leases";
import { observeReader } from "../records/reader";
import { FILE_BINDINGS_RECORD, hostBindingsPath } from "../source/file-bindings";
import {
  FILE_BINDINGS_FILE,
  canonicalPath,
  pluginRoot,
  statIfExists,
} from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  WATCH_FALLBACK_INTERVAL,
  isPageInput,
  openWatchFeed,
  unleasedPageReadingMeta,
} from "./page-inputs";

describe("server/serving/page-inputs", () => {
  it("classifies watched page inputs vs UNWATCHED noise and staged files", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const pathService = yield* Path.Path;
        const pageDir = "/tmp/example-page";
        const at = (rel: string) => pathService.join(pageDir, rel);

        // Watched page inputs
        expect(isPageInput(pageDir, pageDir, pathService)).toBe(true);
        expect(isPageInput(pageDir, "/tmp", pathService)).toBe(true);
        expect(isPageInput(pageDir, at("events.jsonl"), pathService)).toBe(true);
        expect(isPageInput(pageDir, at("index.html"), pathService)).toBe(true);
        expect(isPageInput(pageDir, at("page/sub/chart.js"), pathService)).toBe(true);
        expect(isPageInput(pageDir, at("data/metrics.json"), pathService)).toBe(true);
        expect(isPageInput(pageDir, at("media/abcd1234.png"), pathService)).toBe(true);

        // Unwatched noise & atomic staging temp files
        expect(isPageInput(pageDir, at("observations.jsonl"), pathService)).toBe(false);
        expect(isPageInput(pageDir, at("observations.jsonl.lock"), pathService)).toBe(
          false,
        );
        expect(
          isPageInput(pageDir, at("observations/2026-01.jsonl"), pathService),
        ).toBe(false);
        expect(isPageInput(pageDir, at("reader.json"), pathService)).toBe(false);
        expect(isPageInput(pageDir, at("drafts@73.json"), pathService)).toBe(false);
        expect(isPageInput(pageDir, at("drafts.lock"), pathService)).toBe(false);
        expect(
          isPageInput(pageDir, at("revisions/r1-0123456789abcdef.html"), pathService),
        ).toBe(false);
        expect(isPageInput(pageDir, at(".leaf-0123abcd.tmp"), pathService)).toBe(false);
        expect(isPageInput(pageDir, at(".leaf-ojuZzO"), pathService)).toBe(false);
        expect(isPageInput(pageDir, at("data/.leaf-0123abcd.tmp"), pathService)).toBe(
          false,
        );
        expect(
          isPageInput(pageDir, at("package-copies/pkg/sub/file.js"), pathService),
        ).toBe(false);
      }).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("lets a request that watches one more file finish while its server closes", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-watch-end-" });
          const pageDir = pathService.join(dir, "page");
          yield* fs.makeDirectory(pageDir);
          const elsewhere = pathService.join(dir, "elsewhere");
          yield* fs.makeDirectory(elsewhere);
          const bound = pathService.join(elsewhere, "conf.yaml");
          yield* fs.writeFileString(bound, "replicas: 2\n");

          const serving = yield* Scope.make();
          const feed = yield* openWatchFeed({ pageDirs: [pageDir] }).pipe(
            Scope.provide(serving),
          );
          yield* Scope.addFinalizer(
            serving,
            feed.sync({ pageDirs: [pageDir], files: [bound] }),
          );
          yield* Scope.close(serving, Exit.void);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("opens immediately and recovers via 2s stamp re-read when fs.watch throws synchronously (EMFILE defect)", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const realFs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* realFs.makeTempDirectoryScoped({
            prefix: "leaf-watch-emfile-",
          });
          let watchCalls = 0;
          const throwingFs = FileSystem.FileSystem.of({
            ...realFs,
            watch: () =>
              Stream.fromEffect(
                Effect.sync(() => {
                  watchCalls += 1;
                  throw new Error("EMFILE: too many open files");
                }),
              ),
          });

          const feed = yield* openWatchFeed({ extraDirs: [dir] }).pipe(
            Effect.provideService(FileSystem.FileSystem, throwingFs),
          );
          expect(watchCalls).toBeGreaterThanOrEqual(1);
          yield* realFs.writeFileString(pathService.join(dir, "c1.json"), "{}");
          const wokeByFallback = yield* feed.awaitChange(Duration.seconds(4));
          expect(wokeByFallback).toBe(true);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("recovers within ~2s via stamp re-read when watches are silent, refused, or pinned to a replaced folder", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const realFs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* realFs.makeTempDirectoryScoped({
            prefix: "leaf-watch-silent-",
          });
          const pageDir = pathService.join(dir, "page");
          const files = pathService.join(pageDir, "page");
          const parts = pathService.join(files, "parts");
          const style = pathService.join(parts, "style.css");
          const extraDir = pathService.join(dir, "claims");
          const sessionsDir = pathService.join(dir, "sessions");
          const sessionPrefix = pathService.join(sessionsDir, "sess-1");
          const boundFile = pathService.join(dir, "external.md");
          yield* realFs.makeDirectory(parts, { recursive: true });
          yield* realFs.writeFileString(style, "");
          yield* realFs.makeDirectory(extraDir, { recursive: true });
          yield* realFs.makeDirectory(sessionsDir, { recursive: true });
          yield* realFs.writeFileString(boundFile, "v1\n");

          const drafts = yield* Queue.unbounded<void>();
          const silentFs = FileSystem.FileSystem.of({
            ...realFs,
            watch: (_path, options) =>
              Stream.fromEffect(Effect.sync(() => options?.onReady?.())).pipe(
                Stream.flatMap(() => Stream.never),
              ),
          });

          const feed = yield* openWatchFeed({
            pageDirs: [pageDir],
            extraDirs: [extraDir],
            files: [boundFile, sessionPrefix],
            onDrafts: Queue.offer(drafts, undefined),
          }).pipe(Effect.provideService(FileSystem.FileSystem, silentFs));

          // 1. Page input write recovers via 2s stamp re-read without writing into pageDir.
          yield* realFs.writeFileString(
            pathService.join(pageDir, "index.html"),
            "<p>1</p>",
          );
          expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);
          expect((yield* realFs.readDirectory(pageDir)).sort()).toEqual([
            "index.html",
            "page",
          ]);

          // 2. Replaced nested folder recovers across repeated saves.
          yield* realFs.rename(files, pathService.join(dir, "aside"));
          yield* realFs.makeDirectory(parts, { recursive: true });
          for (const body of ["a", "bb"]) {
            yield* feed.reset;
            yield* realFs.writeFileString(style, body);
            expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);
          }

          // 3. Drafts callback fires on the 2s look without waking the main queue.
          yield* feed.reset;
          yield* Queue.clear(drafts);
          yield* realFs.writeFileString(
            pathService.join(pageDir, "drafts@73.json"),
            '{"version":1}\n',
          );
          const gotDraft = yield* Queue.take(drafts).pipe(
            Effect.timeoutOption(Duration.seconds(5)),
          );
          expect(gotDraft._tag).toBe("Some");
          expect(yield* feed.awaitChange(Duration.millis(200))).toBe(false);

          // 4. Extra dir, exact file, and prefix-watched session file recover (while
          //    unrelated sibling files in sessions/ do not wake).
          yield* feed.reset;
          yield* realFs.writeFileString(pathService.join(extraDir, "c1.json"), "{}");
          expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);

          yield* feed.reset;
          yield* realFs.writeFileString(boundFile, "v2 (longer)\n");
          expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);

          yield* feed.reset;
          yield* realFs.writeFileString(
            pathService.join(sessionsDir, "other-sess.lifecycle@42.json"),
            "{}",
          );
          expect(yield* feed.awaitChange(Duration.millis(2500))).toBe(false);

          yield* realFs.writeFileString(
            `${sessionPrefix}.lifecycle@42.json`,
            '{"rev":1}',
          );
          expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("tells the last of two writes a moment apart", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-watch-pair-" });
          const log = pathService.join(dir, "events.jsonl");
          yield* fs.writeFileString(log, "");
          const feed = yield* openWatchFeed({ pageDirs: [dir] });
          const writeTwice = `
            const fs = require("node:fs");
            fs.appendFileSync(${JSON.stringify(log)}, "a");
            const next = performance.now() + 0.7;
            while (performance.now() < next);
            fs.appendFileSync(${JSON.stringify(log)}, "b");`;
          for (const written of [2, 4, 6, 8, 10]) {
            yield* spawner.spawn(
              ChildProcess.make(process.execPath, ["--no-install", "-e", writeTwice], {
                stdin: "ignore",
              }),
            );
            let read = 0;
            while (read < written) {
              expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);
              read = Number((yield* fs.stat(log)).size);
            }
          }
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("re-arms native watches when folders are replaced in place without waiting for the 2s look, and skips redundant look wakes after native events", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const realFs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* realFs.makeTempDirectoryScoped({
            prefix: "leaf-watch-rearm-",
          });
          const pageDir = pathService.join(dir, "trip");
          const files = pathService.join(pageDir, "page");
          const parts = pathService.join(files, "parts");
          const style = pathService.join(parts, "style.css");
          const copied = pathService.join(dir, "copied");
          yield* realFs.makeDirectory(parts, { recursive: true });
          yield* realFs.writeFileString(style, "");
          yield* realFs.copy(files, copied);

          const dirId = (target: string) =>
            statIfExists(target).pipe(
              Effect.provideService(FileSystem.FileSystem, realFs),
              Effect.map((info) =>
                info === undefined
                  ? null
                  : [
                      info.dev,
                      Option.getOrUndefined(info.ino),
                      Option.getOrUndefined(info.birthtime)?.getTime(),
                    ].join(":"),
              ),
              Effect.orElseSucceed(() => null),
            );

          // Models Linux inotify inode-pinned watches: an open watch receives events
          // only while the path still resolves to the folder identity it opened on.
          const openWatches = new Set<{
            readonly watched: string;
            readonly id: string | null;
            readonly events: Queue.Queue<FileSystem.WatchEvent>;
          }>();
          const inodePinnedFs = FileSystem.FileSystem.of({
            ...realFs,
            watch: (watched, options) =>
              Stream.unwrap(
                Effect.gen(function* () {
                  const id = yield* dirId(watched);
                  const events = yield* Queue.unbounded<FileSystem.WatchEvent>();
                  const handle = { watched, id, events };
                  openWatches.add(handle);
                  options?.onReady?.();
                  return Stream.fromQueue(events).pipe(
                    Stream.ensuring(
                      Effect.sync(() => {
                        openWatches.delete(handle);
                      }),
                    ),
                  );
                }),
              ),
          });
          const emitOnCurrentInode = (watched: string, relPath: string) =>
            Effect.gen(function* () {
              const cur = yield* dirId(watched);
              for (const handle of openWatches) {
                if (handle.watched === watched && handle.id === cur) {
                  yield* Queue.offer(handle.events, { _tag: "Update", path: relPath });
                }
              }
            });
          const awaitNative = Effect.gen(function* () {
            const waiting = yield* Effect.forkChild(
              feed.awaitChange(Duration.millis(50)),
            );
            yield* TestClock.adjust(Duration.millis(10));
            yield* TestClock.adjust(Duration.millis(10));
            yield* TestClock.adjust(Duration.millis(40));
            return yield* Fiber.join(waiting);
          });

          const feed = yield* openWatchFeed({ pageDirs: [pageDir] }).pipe(
            Effect.provideService(FileSystem.FileSystem, inodePinnedFs),
          );

          // 1. Rename-swap: moving `page/` aside and moving another in re-arms `parts/`
          //    on the parent wake so the next save wakes via native watch (no 2s look).
          yield* realFs.rename(files, pathService.join(dir, "aside"));
          yield* realFs.rename(copied, files);
          yield* emitOnCurrentInode(pageDir, "page");
          expect(yield* awaitNative).toBe(true);

          yield* realFs.writeFileString(style, "after-rename-swap");
          yield* emitOnCurrentInode(parts, "style.css");
          expect(yield* awaitNative).toBe(true);

          // 2. rm + mkdir: removing and recreating `page/parts/` re-arms `parts/`
          //    immediately so the next save wakes via native watch (no 2s look).
          yield* realFs.remove(parts, { recursive: true });
          yield* realFs.makeDirectory(parts);
          yield* emitOnCurrentInode(files, "parts");
          expect(yield* awaitNative).toBe(true);

          yield* realFs.writeFileString(style, "after-rm-mkdir");
          yield* emitOnCurrentInode(parts, "style.css");
          expect(yield* awaitNative).toBe(true);

          // 3. No redundant wake on the next 2s `look` after a native wake already
          //    delivered the save; a dropped write still wakes on the following `look`.
          yield* TestClock.adjust(WATCH_FALLBACK_INTERVAL);
          yield* TestClock.withLive(Effect.sleep("50 millis"));
          expect(yield* awaitNative).toBe(false);

          yield* realFs.writeFileString(style, "dropped-event-write");
          yield* TestClock.adjust(WATCH_FALLBACK_INTERVAL);
          yield* TestClock.withLive(Effect.sleep("50 millis"));
          expect(yield* awaitNative).toBe(true);
        }),
      ).pipe(
        Effect.provide(TestClock.layer().pipe(Layer.provideMerge(BunServices.layer))),
      ),
    );
  });

  it("arms watchers before reading so concurrent writes never miss, while ignoring drafts and observations", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-watch-feed-",
          });
          const pageA = pathService.join(dir, "page-a");
          const pageB = pathService.join(dir, "page-b");
          yield* fs.makeDirectory(pageA, { recursive: true });
          yield* fs.makeDirectory(pageB, { recursive: true });
          yield* fs.writeFileString(pathService.join(pageA, "events.jsonl"), "");

          const watchedDirs = new Set<string>();
          const trackingFs = FileSystem.FileSystem.of({
            ...fs,
            watch: (watched, options) => {
              watchedDirs.add(watched);
              return fs.watch(watched, options);
            },
          });
          const feed = yield* openWatchFeed({
            pageDirs: [pageA],
          }).pipe(Effect.provideService(FileSystem.FileSystem, trackingFs));

          // 1. Write landing after reset & BEFORE awaitChange is buffered -> 0 missed sends!
          yield* feed.reset;
          yield* fs.writeFileString(
            pathService.join(pageA, "events.jsonl"),
            '{"id":"ev1"}\n',
          );
          const wokeAfterWrite = yield* feed.awaitChange(Duration.seconds(5));
          expect(wokeAfterWrite).toBe(true);

          // 2. Unwatched writes (observations, drafts, reader, staged tmp) produce 0 spurious
          //    wakes, once the write above has said all it will
          yield* feed.sync({ pageDirs: [pageA] });
          while (yield* feed.awaitChange(Duration.millis(150))) yield* feed.reset;
          yield* fs.writeFileString(
            pathService.join(pageA, "observations.jsonl"),
            '{"type":"request"}\n',
          );
          yield* fs.writeFileString(
            pathService.join(pageA, "drafts@73.json"),
            '{"version":1}\n',
          );
          yield* fs.writeFileString(pathService.join(pageA, "reader.json"), "{}\n");
          yield* fs.writeFileString(
            pathService.join(pageA, ".leaf-deadbeef.tmp"),
            "staging",
          );
          const wokeOnNoise = yield* feed.awaitChange(Duration.millis(150));
          expect(wokeOnNoise).toBe(false);

          // 3. Dynamic sync arms pageB before returning so an immediate write wakes,
          //    and dropping pageB stops watching it cleanly!
          yield* feed.reset;
          yield* feed.sync({ pageDirs: [pageA, pageB] });
          yield* fs.writeFileString(
            pathService.join(pageB, "index.html"),
            "<!doctype html><html><body>hi</body></html>",
          );
          const wokePageB = yield* feed.awaitChange(Duration.seconds(5));
          expect(wokePageB).toBe(true);
          yield* feed.sync({ pageDirs: [pageA] });
          yield* feed.reset;

          // 4. Nested data/ directory created after open is watched on the directory wake
          //    and subsequent saves inside it wake the feed.
          yield* fs.makeDirectory(pathService.join(pageA, "data"), {
            recursive: true,
          });
          const wokeDataDir = yield* feed.awaitChange(Duration.seconds(5));
          expect(wokeDataDir).toBe(true);
          expect(watchedDirs.has(pathService.join(pageA, "data"))).toBe(true);
          yield* feed.reset;
          yield* fs.writeFileString(
            pathService.join(pageA, "data", "metrics.json"),
            '{"v":1}\n',
          );
          const wokeDataFile = yield* feed.awaitChange(Duration.seconds(5));
          expect(wokeDataFile).toBe(true);

          // 5. A browser's feed hears a saved draft
          const drafts = yield* Queue.unbounded<void>();
          yield* openWatchFeed({
            pageDirs: [pageA],
            onDrafts: Queue.offer(drafts, undefined),
          });
          yield* fs.writeFileString(
            pathService.join(pageA, "drafts@73.json"),
            '{"version":2}\n',
          );
          yield* Queue.take(drafts);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("releases all watcher handles on scope close so Bun exits cleanly without hanging", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const root = yield* pluginRoot();
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-watch-exit-" });
          const pageDir = pathService.join(dir, "page");
          yield* fs.makeDirectory(pageDir, { recursive: true });

          const scriptPath = pathService.join(dir, "exit-check.ts");
          const pageInputsPath = pathService.join(
            root,
            "server",
            "serving",
            "page-inputs.ts",
          );
          yield* fs.writeFileString(
            scriptPath,
            `import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { openWatchFeed } from ${JSON.stringify(pageInputsPath)};
await Effect.runPromise(
  Effect.scoped(openWatchFeed({ pageDirs: [${JSON.stringify(pageDir)}] }).pipe(Effect.asVoid)).pipe(
    Effect.provide(BunServices.layer),
  ),
);
`,
          );

          const handle = yield* spawner.spawn(
            ChildProcess.make(
              process.execPath,
              [
                "--no-install",
                "--no-env-file",
                "--config=/dev/null",
                `--tsconfig-override=${pathService.join(root, "server", "vendor", "tsconfig.json")}`,
                scriptPath,
              ],
              { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
            ),
          );
          const exitCode = yield* handle.exitCode.pipe(
            Effect.timeoutOrElse({
              duration: "5 seconds",
              orElse: () => Effect.die("watch child process hung after scope close"),
            }),
          );
          expect(Number(exitCode)).toBe(0);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("agrees between unleasedPageReadingMeta and openWatchFeed across page inputs, bound files, case-respelled paths, claim transfers, and unwatched noise", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-watch-agree-",
          });
          const envLayer = ConfigProvider.layer(
            ConfigProvider.fromEnvRecord({
              XDG_STATE_HOME: pathService.join(dir, "state"),
            }),
          );
          const stateLayer = StateHome.layer.pipe(Layer.provide(envLayer));
          const sessionsLayer = Sessions.layer.pipe(
            Layer.provideMerge(
              Layer.mergeAll(stateLayer, FileLock.layer, Leases.layer, envLayer),
            ),
          );

          yield* Effect.gen(function* () {
            const home = yield* StateHome;
            const sessions = yield* Sessions;
            const rawPage = pathService.join(dir, "my-page");
            const folder = pathService.join(dir, "notes");
            const target = pathService.join(folder, "notes.txt");
            for (const d of [
              pathService.join(rawPage, "page", "nested"),
              pathService.join(rawPage, "data", "nested"),
              pathService.join(rawPage, "revisions"),
              folder,
            ]) {
              yield* fs.makeDirectory(d, { recursive: true });
            }
            yield* fs.writeFileString(pathService.join(rawPage, "events.jsonl"), "");
            yield* fs.writeFileString(
              pathService.join(rawPage, "index.html"),
              "<p>hi</p>",
            );
            yield* fs.writeFileString(
              pathService.join(rawPage, "page", "nested", "input.txt"),
              "authored",
            );
            yield* fs.writeFileString(
              pathService.join(rawPage, "data", "nested", "input.txt"),
              "metrics",
            );
            yield* fs.writeFileString(
              pathService.join(rawPage, "revisions", "history.html"),
              "history",
            );
            yield* fs.writeFileString(target, "hello\n");

            const respelled = (p: string) =>
              Effect.gen(function* () {
                const swapped = [...pathService.basename(p)]
                  .map((c) =>
                    c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase(),
                  )
                  .join("");
                const alias = pathService.join(pathService.dirname(p), swapped);
                return (yield* fs.exists(alias)) ? alias : p;
              });

            // On case-insensitive volumes, canonicalPath aligns respelled paths with disk casing.
            const pageDir = yield* canonicalPath(yield* respelled(rawPage));
            const boundTarget = yield* canonicalPath(yield* respelled(target));
            const bindingsPath = yield* hostBindingsPath(pageDir);
            yield* fs.makeDirectory(pathService.dirname(bindingsPath), {
              recursive: true,
            });
            yield* FILE_BINDINGS_RECORD.write(
              pathService.join(pageDir, FILE_BINDINGS_FILE),
              {
                bindings: { notes: boundTarget },
              },
            );
            yield* FILE_BINDINGS_RECORD.write(bindingsPath, {
              bindings: { notes: boundTarget },
            });

            const writeClaim = (id: string, acquisition: string) =>
              Effect.gen(function* () {
                const sess = yield* sessions.ensure(id, {
                  kind: "pid",
                  pid: process.pid,
                });
                yield* PAGE_CLAIM.write(home.claimPath(pageDir), {
                  page: pageDir,
                  ts: yield* DateTime.now,
                  id,
                  generation: sess.generation,
                  acquisition,
                  harness: "claude-code",
                  agent: "Claude",
                  cwd: dir,
                });
              });
            yield* writeClaim("owner-a", "acq-1");

            const watchedDirs = new Set<string>();
            const trackingFs = FileSystem.FileSystem.of({
              ...fs,
              watch: (watched, options) => {
                watchedDirs.add(watched);
                return fs.watch(watched, options);
              },
            });

            const metaOf = unleasedPageReadingMeta(pageDir, { canonical: true });
            const feed = yield* openWatchFeed({
              pageDirs: [pageDir],
              files: (yield* metaOf).files,
            }).pipe(Effect.provideService(FileSystem.FileSystem, trackingFs));
            expect(watchedDirs.has(pathService.join(pageDir, "revisions"))).toBe(false);

            const check = <E, R>(
              action: Effect.Effect<unknown, E, R>,
              expected: readonly [boolean, boolean],
              resync = false,
            ) =>
              Effect.gen(function* () {
                const before = yield* metaOf;
                if (resync)
                  yield* feed.sync({ pageDirs: [pageDir], files: before.files });
                while (yield* feed.awaitChange(Duration.millis(120))) yield* feed.reset;
                yield* action;
                const woke = yield* feed.awaitChange(
                  expected[0] ? Duration.seconds(5) : Duration.millis(150),
                );
                const after = yield* metaOf;
                expect([woke, after.reading !== before.reading]).toEqual(expected);
              });

            // Unwatched writes and read-only reads move neither reading nor watcher.
            for (const quietAction of [
              observeReader(pageDir, {
                viewport: { width: 900, height: 700 },
                color_scheme: "light",
                user_agent: "Chrome",
              }),
              fs.writeFileString(
                pathService.join(pageDir, "revisions", "history.html"),
                "updated",
              ),
              fs.writeFileString(
                pathService.join(pageDir, ".leaf-staging.tmp"),
                "staging",
              ),
              fs.readFileString(pathService.join(pageDir, "index.html")),
            ]) {
              yield* check(quietAction, [false, false]);
            }

            // Declared page inputs, bound file edits, and bound folder rename move both.
            for (const activeAction of [
              fs.writeFileString(
                pathService.join(pageDir, "events.jsonl"),
                '{"id":"e1"}\n',
              ),
              fs.writeFileString(
                pathService.join(pageDir, "page", "nested", "input.txt"),
                "authored-2",
              ),
              fs.writeFileString(
                pathService.join(pageDir, "data", "nested", "input.txt"),
                "metrics-2",
              ),
              fs.writeFileString(pathService.join(pageDir, "page", "extra.css"), "p{}"),
              fs.writeFileString(boundTarget, "edited outside Leaf\n"),
              fs.rename(folder, pathService.join(dir, "moved")),
            ]) {
              yield* check(activeAction, [true, true]);
            }

            // Foreign session end, claim transfer, and successor turn close each wake and move reading.
            yield* check(sessions.endSession("owner-a"), [true, true], true);
            yield* check(writeClaim("owner-b", "acq-2"), [true, true], true);
            yield* check(sessions.closeTurn("owner-b"), [true, true], true);
          }).pipe(Effect.provide(sessionsLayer));
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("subscribes directories created deep or moved into page/, and arms roots created after openWatchFeed starts", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-watch-deep-" });
          const pageDir = yield* canonicalPath(pathService.join(dir, "page"));
          const shallow = pathService.join(pageDir, "page", "modules");
          yield* fs.makeDirectory(shallow, { recursive: true });
          const stateLayer = StateHome.layer.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnvRecord({
                  XDG_STATE_HOME: pathService.join(dir, "state"),
                }),
              ),
            ),
          );
          const readToken = unleasedPageReadingMeta(pageDir, { canonical: true }).pipe(
            Effect.provide(stateLayer),
            Effect.map((m) => m.reading),
          );

          const watchedDirs = new Set<string>();
          const trackingFs = FileSystem.FileSystem.of({
            ...fs,
            watch: (watched, options) => {
              watchedDirs.add(watched);
              return fs.watch(watched, options);
            },
          });
          const feed = yield* openWatchFeed({ pageDirs: [pageDir] }).pipe(
            Effect.provideService(FileSystem.FileSystem, trackingFs),
          );

          const verifyArrival = (inner: string, arrive: Effect.Effect<void, unknown>) =>
            Effect.gen(function* () {
              const before = yield* readToken;
              yield* feed.reset;
              yield* arrive;
              expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);
              expect(yield* readToken).not.toBe(before);
              expect(watchedDirs.has(inner)).toBe(true);
              yield* feed.reset;
              yield* fs.writeFileString(
                pathService.join(inner, "module.js"),
                "export {};",
              );
              expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);
            });

          const deepInner = pathService.join(shallow, "deep", "inner");
          yield* verifyArrival(
            deepInner,
            fs.makeDirectory(deepInner, { recursive: true }),
          );

          const outside = pathService.join(dir, "outside");
          yield* fs.makeDirectory(pathService.join(outside, "inner"), {
            recursive: true,
          });
          const movedDeep = pathService.join(shallow, "moved");
          yield* verifyArrival(
            pathService.join(movedDeep, "inner"),
            fs.rename(outside, movedDeep),
          );
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );

    // An extraDir created after openWatchFeed starts is armed on the 2s look and then wakes natively.
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const realFs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* realFs.makeTempDirectoryScoped({
            prefix: "leaf-watch-later-",
          });
          const futureDir = pathService.join(dir, "future-partition");

          const openWatches = new Map<string, Queue.Queue<FileSystem.WatchEvent>>();
          const mockFs = FileSystem.FileSystem.of({
            ...realFs,
            watch: (watched, options) =>
              Stream.unwrap(
                Effect.gen(function* () {
                  if (!(yield* realFs.exists(watched))) {
                    return Stream.fail(
                      PlatformError.systemError({
                        _tag: "NotFound",
                        module: "FileSystem",
                        method: "watch",
                        pathOrDescriptor: watched,
                      }),
                    );
                  }
                  const events = yield* Queue.unbounded<FileSystem.WatchEvent>();
                  openWatches.set(watched, events);
                  options?.onReady?.();
                  return Stream.fromQueue(events).pipe(
                    Stream.ensuring(Effect.sync(() => openWatches.delete(watched))),
                  );
                }),
              ),
          });

          const feed = yield* openWatchFeed({ extraDirs: [futureDir] }).pipe(
            Effect.provideService(FileSystem.FileSystem, mockFs),
          );
          expect(openWatches.has(futureDir)).toBe(false);

          yield* realFs.makeDirectory(futureDir);
          yield* TestClock.adjust(WATCH_FALLBACK_INTERVAL);
          yield* TestClock.withLive(Effect.sleep("30 millis"));
          expect(yield* feed.awaitChange(Duration.millis(50))).toBe(true);
          expect(openWatches.has(futureDir)).toBe(true);

          yield* realFs.writeFileString(
            pathService.join(futureDir, "locator.json"),
            "{}",
          );
          yield* Queue.offer(openWatches.get(futureDir)!, {
            _tag: "Update",
            path: "locator.json",
          });
          const waiting = yield* Effect.forkChild(
            feed.awaitChange(Duration.millis(50)),
          );
          yield* TestClock.adjust(Duration.millis(10));
          yield* TestClock.adjust(Duration.millis(40));
          expect(yield* Fiber.join(waiting)).toBe(true);
        }),
      ).pipe(
        Effect.provide(TestClock.layer().pipe(Layer.provideMerge(BunServices.layer))),
      ),
    );
  });

  it("isolates feeds per page and still detects changes in a refused directory while another directory stays noisy", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-watch-iso-" });
          const pageA = pathService.join(dir, "first");
          const pageB = pathService.join(dir, "second");
          yield* fs.makeDirectory(pathService.join(pageA, "page"), { recursive: true });
          yield* fs.makeDirectory(pathService.join(pageB, "page"), { recursive: true });

          const feedA = yield* openWatchFeed({ pageDirs: [pageA] });
          const feedB = yield* openWatchFeed({ pageDirs: [pageB] });
          while (yield* feedA.awaitChange(Duration.millis(100))) yield* feedA.reset;
          while (yield* feedB.awaitChange(Duration.millis(100))) yield* feedB.reset;

          yield* fs.writeFileString(
            pathService.join(pageB, "page", "module.js"),
            "export {};",
          );
          expect(yield* feedB.awaitChange(Duration.seconds(5))).toBe(true);
          expect(yield* feedA.awaitChange(Duration.millis(150))).toBe(false);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const realFs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* realFs.makeTempDirectoryScoped({
            prefix: "leaf-watch-busy-",
          });
          const refused = pathService.join(dir, "refused");
          const busy = pathService.join(dir, "busy");
          yield* realFs.makeDirectory(refused);
          yield* realFs.makeDirectory(busy);

          const busyQueue = yield* Queue.unbounded<FileSystem.WatchEvent>();
          const mockFs = FileSystem.FileSystem.of({
            ...realFs,
            watch: (watched, options) => {
              if (watched === refused) {
                return Stream.fail(
                  PlatformError.systemError({
                    _tag: "Unknown",
                    module: "FileSystem",
                    method: "watch",
                    pathOrDescriptor: watched,
                    description: "ENOSPC: no space left on device",
                  }),
                );
              }
              options?.onReady?.();
              return Stream.fromQueue(busyQueue);
            },
          });

          const feed = yield* openWatchFeed({ extraDirs: [refused, busy] }).pipe(
            Effect.provideService(FileSystem.FileSystem, mockFs),
          );
          const spamBusy = (prefix: string) =>
            Effect.forEach([0, 1, 2, 3, 4], (i) =>
              Queue.offer(busyQueue, {
                _tag: "Update",
                path: `.leaf-${prefix}-${i}.tmp`,
              }),
            );

          yield* spamBusy("noise");
          yield* TestClock.adjust(WATCH_FALLBACK_INTERVAL);
          yield* TestClock.withLive(Effect.sleep("30 millis"));
          const quietWait = yield* Effect.forkChild(
            feed.awaitChange(Duration.millis(20)),
          );
          yield* TestClock.adjust(Duration.millis(30));
          expect(yield* Fiber.join(quietWait)).toBe(false);

          yield* realFs.writeFileString(pathService.join(refused, "claim.json"), "{}");
          yield* spamBusy("more");
          yield* TestClock.adjust(WATCH_FALLBACK_INTERVAL);
          yield* TestClock.withLive(Effect.sleep("30 millis"));
          expect(yield* feed.awaitChange(Duration.millis(50))).toBe(true);
        }),
      ).pipe(
        Effect.provide(TestClock.layer().pipe(Layer.provideMerge(BunServices.layer))),
      ),
    );
  });
});
