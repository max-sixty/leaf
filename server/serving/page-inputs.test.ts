/**
 * Unit tests for `server/serving/page-inputs.ts`:
 * - `isPageInput` classification across watched inputs vs `UNWATCHED` noise
 * - `openWatchFeed`: direct `fs.watch` fast path, filtered noise (zero spurious
 *   wakes), dynamic `sync`, 2s stamp re-read recovery for silent/refused watches,
 *   replaced folders, prefix-watched session files, dropped bursts, and EMFILE
 *   fallback, and clean handle release on scope close.
 */
import { expect, it } from "@effect/vitest";
import {
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Option,
  Queue,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import { PAGE_CLAIM } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { testWorkspaceLayer, Workspace } from "../agents/test-helpers";
import { FileLock } from "../platform/file-lock";
import { appendFdAtomic, fileCtimeMs } from "../platform/fs-ops";
import { readEvents } from "../records/events";
import { appendObservations, clientInteractionRecords } from "../records/observations";
import { observeReader } from "../records/reader";
import { FILE_BINDINGS_RECORD, hostBindingsPath } from "../source/file-bindings";
import {
  EVENTS_FILE,
  FILE_BINDINGS_FILE,
  KERNEL_PROTOCOL,
  canonicalPath,
  pluginRoot,
  startLog,
  statIfExists,
} from "../storage/files";
import { StateHome } from "../storage/state-home";
import {
  WATCH_FALLBACK_INTERVAL,
  isPageInput,
  openWatchFeed,
  pageFingerprint,
  sourceFingerprint,
  unleasedPageFingerprintMeta,
} from "./page-inputs";
import { makeLivePageSource } from "./page-source";
import { activatedPage, servingWorkspaceLayer } from "./serving-test-helpers";

/** Open `openWatchFeed` while recording every time its 2 s fallback loop parks at `Clock.sleep`. */
const openSteppedWatchFeed = (
  options: Parameters<typeof openWatchFeed>[0],
  fsOverride: FileSystem.FileSystem,
) =>
  Effect.gen(function* () {
    const lookParked = yield* Queue.unbounded<void>();
    const feed = yield* openWatchFeed(options).pipe(
      Effect.provideService(FileSystem.FileSystem, fsOverride),
      Effect.updateService(Clock.Clock, (baseClock) =>
        Object.assign(Object.create(baseClock) as Clock.Clock, {
          sleep: (duration: Duration.Duration) =>
            Effect.suspend(() => {
              if (Duration.equals(duration, WATCH_FALLBACK_INTERVAL)) {
                Queue.offerUnsafe(lookParked, undefined);
              }
              return baseClock.sleep(duration);
            }),
        }),
      ),
    );
    yield* Queue.take(lookParked);
    return { feed, lookParked };
  });

it.layer(servingWorkspaceLayer({ prefix: "leaf-watch-" }), {
  excludeTestServices: true,
  buildPerTest: true,
})("server/serving/page-inputs", (it) => {
  it.effect("classifies watched page inputs vs UNWATCHED noise and staged files", () =>
    Effect.gen(function* () {
      const { path: pathService } = yield* Workspace;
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
      expect(isPageInput(pageDir, at("observations/2026-01.jsonl"), pathService)).toBe(
        false,
      );
      expect(isPageInput(pageDir, at("reader.json"), pathService)).toBe(false);
      expect(isPageInput(pageDir, at("drafts.json"), pathService)).toBe(false);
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
    }),
  );

  it.effect(
    "lets a request that watches one more file finish while its server closes",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const pageDir = at("page");
        yield* fs.makeDirectory(pageDir);
        const elsewhere = at("elsewhere");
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
  );

  it.effect(
    "opens immediately and recovers via 2s stamp re-read when fs.watch throws synchronously (EMFILE defect)",
    () =>
      Effect.gen(function* () {
        const { dir, fs: realFs, path: pathService } = yield* Workspace;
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
  );

  it.effect("tells the last of two writes a moment apart", () =>
    Effect.gen(function* () {
      const { at, dir, fs } = yield* Workspace;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const log = at("events.jsonl");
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
  );

  it.effect(
    "arms watchers before reading so concurrent writes never miss, while ignoring drafts and observations",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const pageA = at("page-a");
        const pageB = at("page-b");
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
          pathService.join(pageA, "drafts.json"),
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

        // 4. Nested directories created or moved into data/ and page/ after open are
        //    watched on the directory wake and subsequent saves inside them wake the feed.
        const deepInner = pathService.join(pageA, "page", "modules", "deep", "inner");
        const outside = at("outside");
        yield* fs.makeDirectory(pathService.join(outside, "inner"), {
          recursive: true,
        });
        const movedDeep = pathService.join(pageA, "page", "modules", "moved");
        const movedInner = pathService.join(movedDeep, "inner");
        for (const [targetDir, leafFile, arrive] of [
          [
            pathService.join(pageA, "data"),
            "metrics.json",
            fs.makeDirectory(pathService.join(pageA, "data"), { recursive: true }),
          ],
          [deepInner, "module.js", fs.makeDirectory(deepInner, { recursive: true })],
          [movedInner, "module.js", fs.rename(outside, movedDeep)],
        ] as const) {
          yield* feed.reset;
          yield* arrive;
          expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);
          expect(watchedDirs.has(targetDir)).toBe(true);
          yield* feed.reset;
          yield* fs.writeFileString(pathService.join(targetDir, leafFile), "1\n");
          expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);
        }

        // 5. A browser's feed hears a saved draft
        const drafts = yield* Queue.unbounded<void>();
        yield* openWatchFeed({
          pageDirs: [pageA],
          onDrafts: Queue.offer(drafts, undefined),
        });
        yield* fs.writeFileString(
          pathService.join(pageA, "drafts.json"),
          '{"version":2}\n',
        );
        yield* Queue.take(drafts);
      }),
  );

  it.effect(
    "releases all watcher handles on scope close so Bun exits cleanly without hanging",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const root = yield* pluginRoot();
        const pageDir = at("page");
        yield* fs.makeDirectory(pageDir, { recursive: true });

        const scriptPath = at("exit-check.ts");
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
  );

  it.effect(
    "ignores observations.jsonl and staged .tmp files in pageFingerprint/sourceFingerprint and waits out an active append lock",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const pageDir = at("page");
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>T</title></head><body><main><p>Hi</p></main></body></html>",
        );
        yield* startLog(pageDir);

        const beforePage = yield* pageFingerprint(pageDir);
        const beforeSource = yield* sourceFingerprint(pageDir);

        // Interaction trace appends and atomic staging temp files leave both readings unchanged.
        for (const seq of [1, 2]) {
          yield* appendObservations(
            pageDir,
            clientInteractionRecords("tab-1", "/", [
              {
                type: "click",
                observed_at: "2099-01-01T00:00:00.000Z",
                sequence: seq,
                monotonic_ms: seq * 10,
                visibility: "visible",
              },
            ]),
          );
          expect(yield* pageFingerprint(pageDir)).toBe(beforePage);
          expect(yield* sourceFingerprint(pageDir)).toBe(beforeSource);
        }
        yield* fs.writeFileString(
          pathService.join(pageDir, ".leaf-01234567.tmp"),
          "{}",
        );
        expect(yield* pageFingerprint(pageDir)).toBe(beforePage);

        // Editing index.html moves both readings.
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>T</title></head><body><main><p>Revised</p></main></body></html>",
        );
        expect(yield* pageFingerprint(pageDir)).not.toBe(beforePage);
        expect(yield* sourceFingerprint(pageDir)).not.toBe(beforeSource);

        // pageFingerprint waits out an active flock on events.jsonl so it never sees a half-written append.
        const realLock = yield* FileLock;
        const contenderBlocked = yield* Deferred.make<void>();
        let lockCalls = 0;
        const observingLock = FileLock.of({
          ...realLock,
          withLock: (lockPath, use, opts) =>
            Effect.suspend(() => {
              if (lockPath.endsWith(EVENTS_FILE)) {
                lockCalls += 1;
                if (lockCalls === 1) {
                  return Deferred.succeed(contenderBlocked, undefined).pipe(
                    Effect.andThen(realLock.withLock(lockPath, use, opts)),
                  );
                }
              }
              return realLock.withLock(lockPath, use, opts);
            }),
        });

        const eventsPath = pathService.join(pageDir, EVENTS_FILE);
        const enc = new TextEncoder();
        const firstHalf = enc.encode(
          '{"id":"half0001","ts":"2026-12-24T00:00:00Z","kind":"comment","author":"user","revision":1,"text":"ha',
        );
        const secondHalf = enc.encode('lf","attention":true}\n');
        let lookFiber: Fiber.Fiber<string, unknown> | undefined;

        yield* realLock.withLock(
          eventsPath,
          (lock) =>
            Effect.gen(function* () {
              yield* appendFdAtomic(lock.fd, firstHalf, 0);
              lookFiber = yield* pageFingerprint(pageDir).pipe(
                Effect.provideService(FileLock, observingLock),
                Effect.forkChild,
              );
              yield* Deferred.await(contenderBlocked);
              expect(lookFiber.pollUnsafe()).toBeUndefined();
              yield* appendFdAtomic(lock.fd, secondHalf, firstHalf.byteLength);
            }),
          { openExisting: true },
        );

        const named = yield* Fiber.join(lookFiber!);
        expect(named).toBe(yield* pageFingerprint(pageDir));
        const events = yield* readEvents(pageDir);
        expect(events.at(-1)?.text).toBe("half");
      }),
  );

  it.effect(
    "agrees between unleasedPageFingerprintMeta and openWatchFeed across page inputs, bound files, claim transfers, and unwatched noise",
    () =>
      Effect.gen(function* () {
        const { at, dir, fs, path: pathService } = yield* Workspace;
        const home = yield* StateHome;
        const sessions = yield* Sessions;
        const rawPage = at("my-page");
        const folder = at("notes");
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
        yield* fs.writeFileString(pathService.join(rawPage, "index.html"), "<p>hi</p>");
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

        const pageDir = yield* canonicalPath(rawPage);
        const boundTarget = yield* canonicalPath(target);
        const bindingsPath = yield* hostBindingsPath(pageDir);
        yield* fs.makeDirectory(pathService.dirname(bindingsPath), {
          recursive: true,
        });
        yield* FILE_BINDINGS_RECORD.write(
          pathService.join(pageDir, FILE_BINDINGS_FILE),
          { bindings: { notes: { path: boundTarget, text: true } } },
        );
        yield* FILE_BINDINGS_RECORD.write(bindingsPath, {
          bindings: { notes: { path: boundTarget, text: true } },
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

        const metaOf = unleasedPageFingerprintMeta(pageDir, { canonical: true });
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
            if (resync) yield* feed.sync({ pageDirs: [pageDir], files: before.files });
            while (yield* feed.awaitChange(Duration.millis(120))) yield* feed.reset;
            yield* action;
            const woke = yield* feed.awaitChange(
              expected[0] ? Duration.seconds(5) : Duration.millis(150),
            );
            const after = yield* metaOf;
            expect([woke, after.reading !== before.reading]).toEqual(expected);
          });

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
          fs.writeFileString(pathService.join(pageDir, ".leaf-staging.tmp"), "staging"),
          fs.readFileString(pathService.join(pageDir, "index.html")),
        ]) {
          yield* check(quietAction, [false, false]);
        }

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
          fs.rename(folder, at("moved")),
        ]) {
          yield* check(activeAction, [true, true]);
        }

        yield* check(sessions.endSession("owner-a"), [true, true], true);
        yield* check(writeClaim("owner-b", "acq-2"), [true, true], true);
        yield* check(sessions.closeTurn("owner-b"), [true, true], true);
      }),
  );

  it.effect("arms an extraDir created after openWatchFeed starts", () =>
    Effect.gen(function* () {
      const { at, fs, path: pathService } = yield* Workspace;
      const futureDir = at("future-partition");
      const feed = yield* openWatchFeed({ extraDirs: [futureDir] });

      yield* fs.makeDirectory(futureDir);
      expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);
      yield* feed.reset;
      yield* fs.writeFileString(pathService.join(futureDir, "locator.json"), "{}");
      expect(yield* feed.awaitChange(Duration.seconds(5))).toBe(true);
    }),
  );

  it.effect(
    "advances pageFingerprint and live revision on a same-size mtime-restored rewrite",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const pageDir = at("page");
        const indexPath = pathService.join(pageDir, "index.html");
        const probePath = at("tick.tmp");
        yield* fs.makeDirectory(pageDir, { recursive: true });
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages: [] }),
        );
        yield* startLog(pageDir);
        yield* fs.writeFileString(
          indexPath,
          "<!doctype html><html><head><title>T</title></head><body><main><p>Alpha</p></main></body></html>",
        );
        const fixedMtime = DateTime.toDate(DateTime.makeUnsafe(1_700_000_000_000));
        yield* fs.utimes(indexPath, fixedMtime, fixedMtime);

        const source = yield* makeLivePageSource(pageDir);
        expect((yield* source.stateFor(undefined)).active?.revision).toBe(1);
        const beforeReading = yield* pageFingerprint(pageDir);
        const beforeCtime = (yield* fileCtimeMs(indexPath))!;

        // Wait one filesystem tick so restoring mtime still advances ctimeMs.
        let tick = beforeCtime;
        while (tick <= beforeCtime) {
          yield* fs.writeFileString(probePath, "x");
          tick = (yield* fileCtimeMs(probePath)) ?? tick;
          if (tick <= beforeCtime) yield* Effect.sleep(Duration.millis(2));
        }

        yield* fs.writeFileString(
          indexPath,
          "<!doctype html><html><head><title>T</title></head><body><main><p>Bravo</p></main></body></html>",
        );
        yield* fs.utimes(indexPath, fixedMtime, fixedMtime);

        expect(yield* pageFingerprint(pageDir)).not.toBe(beforeReading);
        expect((yield* source.stateFor(undefined)).active?.revision).toBe(2);
      }),
  );

  it.effect("has a tab read again for a save that lands as its state is read", () =>
    Effect.gen(function* () {
      const { dir, fs } = yield* Workspace;
      const pageDir = yield* canonicalPath(yield* activatedPage(dir));
      const saveWords = (words: string) =>
        fs.writeFileString(
          `${pageDir}/index.html`,
          `<!doctype html><html lang="en"><head><title>P</title></head><body><main><p>${words}</p></main></body></html>`,
        );
      // The page's own folder is listed for the reading's token, by when the log holds
      // the revision activated.
      let landed = false;
      const source = yield* makeLivePageSource(pageDir).pipe(
        Effect.provideService(
          FileSystem.FileSystem,
          FileSystem.make({
            ...fs,
            readDirectory: (path, options) =>
              Effect.gen(function* () {
                if (!landed && path === pageDir) {
                  const log = yield* fs.readFileString(`${pageDir}/events.jsonl`);
                  if (/"revision": ?2\b/.test(log)) {
                    landed = true;
                    yield* saveWords("Third");
                  }
                }
                return yield* fs.readDirectory(path, options);
              }),
          }),
        ),
      );
      yield* saveWords("Second");
      const state = yield* source.stateFor(undefined);
      expect(landed).toBe(true);
      expect(state.active?.revision).toBe(2);

      const [news] = yield* source
        .subscribeStream({ includePages: false, isSample: false })
        .pipe(Stream.take(1), Stream.runCollect);
      expect(JSON.parse(news!.data).reading).not.toBe(state.reading);
      expect((yield* source.stateFor(undefined)).active?.revision).toBe(3);
    }),
  );
});

it.layer(testWorkspaceLayer({ prefix: "leaf-watch-clock-" }), {
  buildPerTest: true,
})("server/serving/page-inputs (TestClock)", (it) => {
  it.effect(
    "recovers within ~2s via stamp re-read when watches are silent, refused, or pinned to a replaced folder",
    () =>
      Effect.gen(function* () {
        const { at, fs: realFs, path: pathService } = yield* Workspace;
        const pageDir = at("page");
        const files = pathService.join(pageDir, "page");
        const parts = pathService.join(files, "parts");
        const style = pathService.join(parts, "style.css");
        const extraDir = at("claims");
        const sessionsDir = at("sessions");
        const sessionPrefix = pathService.join(sessionsDir, "sess-1");
        const boundFile = at("external.md");
        yield* realFs.makeDirectory(parts, { recursive: true });
        yield* realFs.writeFileString(style, "");
        yield* realFs.makeDirectory(extraDir, { recursive: true });
        yield* realFs.makeDirectory(sessionsDir, { recursive: true });
        yield* realFs.writeFileString(boundFile, "v1\n");

        let draftsTicks = 0;
        const silentFs = FileSystem.FileSystem.of({
          ...realFs,
          watch: (_path, options) =>
            Stream.fromEffect(Effect.sync(() => options?.onReady?.())).pipe(
              Stream.flatMap(() => Stream.never),
            ),
        });

        const { feed, lookParked } = yield* openSteppedWatchFeed(
          {
            pageDirs: [pageDir],
            extraDirs: [extraDir],
            files: [boundFile, sessionPrefix],
            onDrafts: Effect.sync(() => {
              draftsTicks += 1;
            }),
          },
          silentFs,
        );

        /** Advance one deterministic 2 s look cycle and return whether it woke the feed. */
        const heard = Effect.gen(function* () {
          const beforeTicks = draftsTicks;
          yield* TestClock.adjust(WATCH_FALLBACK_INTERVAL);
          yield* Queue.take(lookParked);
          expect(draftsTicks).toBe(beforeTicks + 1);
          return yield* feed.awaitChange(Duration.zero);
        });

        // 1. Page input write recovers via 2s stamp re-read without writing into pageDir.
        yield* realFs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<p>1</p>",
        );
        expect(yield* heard).toBe(true);
        expect((yield* realFs.readDirectory(pageDir)).sort()).toEqual([
          "index.html",
          "page",
        ]);

        // 2. Replaced nested folder recovers across repeated saves.
        yield* realFs.rename(files, at("aside"));
        yield* realFs.makeDirectory(parts, { recursive: true });
        for (const body of ["a", "bb"]) {
          yield* feed.reset;
          yield* realFs.writeFileString(style, body);
          expect(yield* heard).toBe(true);
        }

        // 3. Drafts callback fires on the 2s look without waking the main queue.
        yield* feed.reset;
        yield* realFs.writeFileString(
          pathService.join(pageDir, "drafts.json"),
          '{"version":1}\n',
        );
        expect(yield* heard).toBe(false);

        // 4. Extra dir, exact file, and prefix-watched session file recover (while
        //    unrelated sibling files in sessions/ do not wake).
        yield* feed.reset;
        yield* realFs.writeFileString(pathService.join(extraDir, "c1.json"), "{}");
        expect(yield* heard).toBe(true);

        yield* feed.reset;
        yield* realFs.writeFileString(boundFile, "v2 (longer)\n");
        expect(yield* heard).toBe(true);

        yield* feed.reset;
        yield* realFs.writeFileString(
          pathService.join(sessionsDir, "other-sess.lifecycle"),
          "{}",
        );
        expect(yield* heard).toBe(false);

        // A session file created in the same filesystem tick as the last look leaves
        // the folder's mtime as it was; pin the mtime to make that tick deterministic.
        const sessionsMtime = DateTime.toDate(DateTime.makeUnsafe(1_600_000_000_000));
        yield* realFs.utimes(sessionsDir, sessionsMtime, sessionsMtime);
        yield* feed.reset;
        expect(yield* heard).toBe(false);
        yield* realFs.writeFileString(`${sessionPrefix}.lifecycle`, '{"rev":1}');
        yield* realFs.utimes(sessionsDir, sessionsMtime, sessionsMtime);
        expect(yield* heard).toBe(true);
      }),
  );

  it.effect(
    "re-arms native watches when folders are replaced in place without waiting for the 2s look, and skips redundant look wakes after native events",
    () =>
      Effect.gen(function* () {
        const { at, fs: realFs, path: pathService } = yield* Workspace;
        const pageDir = at("trip");
        const files = pathService.join(pageDir, "page");
        const parts = pathService.join(files, "parts");
        const style = pathService.join(parts, "style.css");
        const copied = at("copied");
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

        const { feed, lookParked } = yield* openSteppedWatchFeed(
          { pageDirs: [pageDir] },
          inodePinnedFs,
        );

        // 1. Rename-swap: moving `page/` aside and moving another in re-arms `parts/`
        //    on the parent wake so the next save wakes via native watch (no 2s look).
        yield* realFs.rename(files, at("aside"));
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
        yield* Queue.take(lookParked);
        expect(yield* awaitNative).toBe(false);

        yield* realFs.writeFileString(style, "dropped-event-write");
        yield* TestClock.adjust(WATCH_FALLBACK_INTERVAL);
        yield* Queue.take(lookParked);
        expect(yield* awaitNative).toBe(true);
      }),
  );

  it.effect(
    "coalesces rapid filesystem event bursts through a single settle fiber without unbounded forks",
    () =>
      Effect.gen(function* () {
        const { at, fs: realFs } = yield* Workspace;
        const pageDir = at("page");
        yield* realFs.makeDirectory(pageDir, { recursive: true });

        const events = yield* Queue.unbounded<FileSystem.WatchEvent>();
        const fakeFs = FileSystem.FileSystem.of({
          ...realFs,
          watch: (_watched, options) =>
            Stream.suspend(() => {
              options?.onReady?.();
              return Stream.fromQueue(events);
            }),
        });

        let activeSettleSleeps = 0;
        const settleEntered = yield* Queue.unbounded<void>();
        const feed = yield* openWatchFeed({ pageDirs: [pageDir] }).pipe(
          Effect.provideService(FileSystem.FileSystem, fakeFs),
          Effect.updateService(Clock.Clock, (baseClock) =>
            Object.assign(Object.create(baseClock) as Clock.Clock, {
              sleep: (duration: Duration.Duration) => {
                if (!Duration.equals(duration, Duration.millis(5))) {
                  return baseClock.sleep(duration);
                }
                return Effect.acquireUseRelease(
                  Effect.sync(() => {
                    activeSettleSleeps += 1;
                    Queue.offerUnsafe(settleEntered, undefined);
                  }),
                  () => baseClock.sleep(duration),
                  () =>
                    Effect.sync(() => {
                      activeSettleSleeps -= 1;
                    }),
                );
              },
            }),
          ),
        );

        // 1. Burst of 25 events at once leaves only one active settle fiber.
        for (let i = 0; i < 25; i += 1) {
          yield* Queue.offer(events, { _tag: "Update", path: "index.html" });
        }
        yield* Queue.take(settleEntered);
        yield* TestClock.adjust(Duration.millis(1));
        expect(activeSettleSleeps).toBe(1);
        expect(yield* feed.awaitChange(Duration.zero)).toBe(false);

        // 2. Continuous 1 ms events stay bounded to one fiber and still deliver
        //    a wake at 5 ms without starving until the 2 s fallback.
        for (let i = 0; i < 4; i += 1) {
          yield* Queue.offer(events, { _tag: "Update", path: "index.html" });
          yield* TestClock.adjust(Duration.millis(1));
        }
        expect(activeSettleSleeps).toBe(1);
        expect(yield* feed.awaitChange(Duration.zero)).toBe(true);

        // 3. One trailing settle captures events that landed during the window,
        //    then the single fiber exits cleanly with zero further wakes.
        yield* TestClock.adjust(Duration.millis(5));
        expect(activeSettleSleeps).toBe(0);
        expect(yield* feed.awaitChange(Duration.zero)).toBe(true);
        expect(yield* feed.awaitChange(Duration.zero)).toBe(false);
      }),
  );
});
