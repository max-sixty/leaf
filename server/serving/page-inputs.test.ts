/**
 * Unit tests for `server/serving/page-inputs.ts`:
 * - `isPageInput` classification across watched inputs vs `UNWATCHED` noise
 * - `openWatchFeed`: subscribe-before-read (zero missed writes), filtered noise
 *   (zero spurious wakes), dynamic `sync`, and EMFILE defect
 *   fallback without hanging.
 */
import { BunServices } from "@effect/platform-bun";
import {
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Queue,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { describe, expect, it } from "vitest";
import { FILE_BINDINGS_RECORD, hostBindingsPath } from "../source/file-bindings";
import { FILE_BINDINGS_FILE, pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { isPageInput, openWatchFeed, unleasedPageReadingMeta } from "./page-inputs";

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

  it("opens immediately and falls back to 1s polling when fs.watch throws synchronously (EMFILE defect)", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const realFs = yield* FileSystem.FileSystem;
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
          const wokeByFallback = yield* feed.awaitChange(Duration.millis(1500));
          expect(wokeByFallback).toBe(true);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("looks every second while a watch the system refused says nothing", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const realFs = yield* FileSystem.FileSystem;
          const dir = yield* realFs.makeTempDirectoryScoped({
            prefix: "leaf-watch-silent-",
          });
          const silentFs = FileSystem.FileSystem.of({
            ...realFs,
            watch: (_path, options) =>
              Stream.fromEffect(Effect.sync(() => options?.onReady?.())).pipe(
                Stream.flatMap(() => Stream.never),
              ),
          });

          const feed = yield* openWatchFeed({ pageDirs: [dir] }).pipe(
            Effect.provideService(FileSystem.FileSystem, silentFs),
          );
          expect(yield* feed.awaitChange()).toBe(true);
          expect(yield* feed.awaitChange()).toBe(true);
          expect(yield* realFs.readDirectory(dir)).toEqual([]);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("looks every second again when dropping a watch leaves the remaining ones silent", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const realFs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* realFs.makeTempDirectoryScoped({
            prefix: "leaf-watch-drop-",
          });
          const pageA = pathService.join(dir, "page-a");
          const pageB = pathService.join(dir, "page-b");
          yield* realFs.makeDirectory(pageA, { recursive: true });
          yield* realFs.makeDirectory(pageB, { recursive: true });

          const told = yield* Queue.unbounded<FileSystem.WatchEvent>();
          const drafts = yield* Queue.unbounded<void>();
          // Models macOS silencing remaining watches after a watch closes:
          // `pageA` delivers before `pageB` is dropped, then stays open and silent.
          const silentAfterDropFs = FileSystem.FileSystem.of({
            ...realFs,
            watch: (watched, options) =>
              Stream.fromEffect(Effect.sync(() => options?.onReady?.())).pipe(
                Stream.flatMap(() =>
                  watched === pageA ? Stream.fromQueue(told) : Stream.never,
                ),
              ),
          });

          const feed = yield* openWatchFeed({
            pageDirs: [pageA, pageB],
            onDrafts: Queue.offer(drafts, undefined),
          }).pipe(Effect.provideService(FileSystem.FileSystem, silentAfterDropFs));

          yield* Queue.offer(told, { _tag: "Update", path: "drafts.json" });
          yield* Queue.take(drafts);

          yield* feed.sync({ pageDirs: [pageA] });
          yield* feed.reset;

          expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);
          expect(yield* realFs.readDirectory(pageA)).toEqual([]);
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
              yield* feed.awaitChange();
              read = Number((yield* fs.stat(log)).size);
            }
          }
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("hears a folder that is replaced just before its watch is set", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-watch-gap-" });
          const pageDir = pathService.join(dir, "trip");
          const files = pathService.join(pageDir, "page");
          const parts = pathService.join(files, "parts");
          const style = pathService.join(parts, "style.css");
          yield* fs.makeDirectory(files, { recursive: true });

          let replaced = false;
          const replacingFs = FileSystem.FileSystem.of({
            ...fs,
            watch: (watched, options) =>
              Stream.unwrap(
                Effect.gen(function* () {
                  if (watched === files && !replaced) {
                    replaced = true;
                    yield* fs.rename(files, pathService.join(dir, "aside"));
                    yield* fs.makeDirectory(parts, { recursive: true });
                    yield* fs.writeFileString(style, "");
                  }
                  return fs.watch(watched, options);
                }),
              ),
          });
          const feed = yield* openWatchFeed({ pageDirs: [pageDir] }).pipe(
            Effect.provideService(FileSystem.FileSystem, replacingFs),
          );
          expect(replaced).toBe(true);
          for (let save = 1; save <= 10; save++) {
            yield* fs.writeFileString(style, "+".repeat(save));
            yield* feed.awaitChange();
          }
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("hears a folder that is replaced when only its removal is told", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-watch-told-" });
          const pageDir = pathService.join(dir, "trip");
          const files = pathService.join(pageDir, "page");
          const style = pathService.join(files, "style.css");
          yield* fs.makeDirectory(files, { recursive: true });

          const told = yield* Queue.unbounded<FileSystem.WatchEvent>();
          const feed = yield* openWatchFeed({ pageDirs: [pageDir] }).pipe(
            Effect.provideService(
              FileSystem.FileSystem,
              FileSystem.FileSystem.of({
                ...fs,
                watch: (watched, options) =>
                  watched === pageDir
                    ? Stream.fromEffect(Effect.sync(() => options?.onReady?.())).pipe(
                        Stream.flatMap(() => Stream.fromQueue(told)),
                      )
                    : fs.watch(watched, options),
              }),
            ),
          );
          yield* fs.rename(files, pathService.join(dir, "aside"));
          yield* fs.makeDirectory(files);
          yield* Queue.offer(told, { _tag: "Remove", path: "page" });
          for (let save = 1; save <= 10; save++) {
            yield* fs.writeFileString(style, "+".repeat(save));
            yield* feed.awaitChange();
          }
        }),
      ).pipe(Effect.provide(BunServices.layer)),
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

          const feed = yield* openWatchFeed({
            pageDirs: [pageA],
          });

          // 1. Write landing after reset & BEFORE awaitChange is buffered -> 0 missed sends!
          yield* feed.reset;
          yield* fs.writeFileString(
            pathService.join(pageA, "events.jsonl"),
            '{"id":"ev1"}\n',
          );
          const wokeAfterWrite = yield* feed.awaitChange(Duration.millis(500));
          expect(wokeAfterWrite).toBe(true);

          // 2. Unwatched writes (observations, drafts, reader, staged tmp) produce 0 spurious
          //    wakes, once the write above has said all it will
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
          const wokePageB = yield* feed.awaitChange(Duration.millis(500));
          expect(wokePageB).toBe(true);
          yield* feed.sync({ pageDirs: [pageA] });
          yield* feed.reset;

          // 4. Nested data/ directory created after open is watched automatically
          yield* fs.makeDirectory(pathService.join(pageA, "data"), {
            recursive: true,
          });
          const wokeDataDir = yield* feed.awaitChange(Duration.millis(500));
          expect(wokeDataDir).toBe(true);
          yield* feed.reset;
          yield* fs.writeFileString(
            pathService.join(pageA, "data", "metrics.json"),
            '{"v":1}\n',
          );
          const wokeDataFile = yield* feed.awaitChange(Duration.millis(500));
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

  it("moves the listing's token with what the page is, and only the reading's with the values it draws", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.realPath(
            yield* fs.makeTempDirectoryScoped({ prefix: "leaf-tokens-" }),
          );
          const pageDir = pathService.join(dir, "page");
          const log = pathService.join(dir, "worker.log");
          yield* fs.makeDirectory(pathService.join(pageDir, "data"), {
            recursive: true,
          });
          yield* fs.writeFileString(log, "");
          const binding = { bindings: { worker: log } };
          const granted = yield* hostBindingsPath(pageDir);
          yield* fs.makeDirectory(pathService.dirname(granted), { recursive: true });
          yield* FILE_BINDINGS_RECORD.write(
            pathService.join(pageDir, FILE_BINDINGS_FILE),
            binding,
          );
          yield* FILE_BINDINGS_RECORD.write(granted, binding);

          let last = yield* unleasedPageReadingMeta(pageDir);
          const moved = (path: string, text: string) =>
            Effect.gen(function* () {
              yield* fs.writeFileString(path, text);
              const next = yield* unleasedPageReadingMeta(pageDir);
              const before = last;
              last = next;
              return {
                reading: next.reading !== before.reading,
                listed: next.listed !== before.listed,
              };
            });
          const feed = pathService.join(pageDir, "data", "feed@16.json");
          const both = { reading: true, listed: true };
          const drawn = { reading: true, listed: false };
          expect(yield* moved(feed, "1")).toEqual(both);
          expect(yield* moved(feed, "22")).toEqual(drawn);
          expect(yield* moved(log, "a line")).toEqual(drawn);
          expect(yield* moved(pathService.join(pageDir, "index.html"), "x")).toEqual(
            both,
          );
        }),
      ).pipe(
        Effect.provide(StateHome.layer.pipe(Layer.provideMerge(BunServices.layer))),
      ),
    );
  });
});
