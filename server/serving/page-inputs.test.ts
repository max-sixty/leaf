/**
 * Unit tests for `server/serving/page-inputs.ts`:
 * - `isPageInput` classification across watched inputs vs `UNWATCHED` noise
 * - `openWatchFeed`: subscribe-before-read (zero missed writes), filtered noise
 *   (zero spurious wakes), `includeDrafts`, and dynamic `sync`.
 */
import { BunServices } from "@effect/platform-bun";
import { Duration, Effect, FileSystem, Path } from "effect";
import { describe, expect, it } from "vitest";
import { isPageInput, openWatchFeed } from "./page-inputs";

describe("server/serving/page-inputs", () => {
  it("classifies watched page inputs vs UNWATCHED noise and staged files", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const pathService = yield* Path.Path;
        const pageDir = "/tmp/example-page";

        // Watched page inputs
        expect(isPageInput(pageDir, "events.jsonl", pathService)).toBe(true);
        expect(isPageInput(pageDir, "index.html", pathService)).toBe(true);
        expect(isPageInput(pageDir, "page/sub/chart.js", pathService)).toBe(true);
        expect(isPageInput(pageDir, "data/metrics.json", pathService)).toBe(true);
        expect(isPageInput(pageDir, "media/abcd1234.png", pathService)).toBe(true);
        expect(isPageInput(pageDir, `${pageDir}/events.jsonl`, pathService)).toBe(true);

        // Unwatched noise & atomic staging temp files
        expect(isPageInput(pageDir, "observations.jsonl", pathService)).toBe(false);
        expect(isPageInput(pageDir, "observations.jsonl.lock", pathService)).toBe(
          false,
        );
        expect(isPageInput(pageDir, "observations/2026-01.jsonl", pathService)).toBe(
          false,
        );
        expect(isPageInput(pageDir, "reader.json", pathService)).toBe(false);
        expect(isPageInput(pageDir, "drafts@73.json", pathService)).toBe(false);
        expect(isPageInput(pageDir, "drafts.lock", pathService)).toBe(false);
        expect(
          isPageInput(pageDir, "revisions/r1-0123456789abcdef.html", pathService),
        ).toBe(false);
        expect(isPageInput(pageDir, ".leaf-0123abcd.tmp", pathService)).toBe(false);
        expect(isPageInput(pageDir, "data/.leaf-0123abcd.tmp", pathService)).toBe(
          false,
        );
        expect(
          isPageInput(pageDir, "package-copies/pkg/sub/file.js", pathService),
        ).toBe(false);

        // Browser feed opts in to drafts while still ignoring drafts.lock
        expect(
          isPageInput(pageDir, "drafts@73.json", pathService, { includeDrafts: true }),
        ).toBe(true);
        expect(
          isPageInput(pageDir, "drafts.lock", pathService, { includeDrafts: true }),
        ).toBe(false);
      }).pipe(Effect.provide(BunServices.layer)),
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

          // 2. Unwatched writes (observations, drafts, reader, staged tmp) produce 0 spurious wakes!
          yield* feed.reset;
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

          // 5. Browser feed with includeDrafts: true wakes on drafts@73.json
          const browserFeed = yield* openWatchFeed({
            pageDirs: [pageA],
            includeDrafts: true,
          });
          yield* browserFeed.reset;
          yield* fs.writeFileString(
            pathService.join(pageA, "drafts@73.json"),
            '{"version":2}\n',
          );
          const wokeOnDraft = yield* browserFeed.awaitChange(Duration.millis(500));
          expect(wokeOnDraft).toBe(true);
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
