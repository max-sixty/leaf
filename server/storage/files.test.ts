import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { RefusedError } from "../platform/refusals";
import {
  canonicalPath,
  EVENTS_FILE,
  launcher,
  pluginRoot,
  recordName,
  resolvePageDir,
  strayLink,
} from "./files";

describe("storage/files", () => {
  it("strips @<since> record suffixes in recordName", () => {
    assert.strictEqual(recordName("files@50.json"), "files.json");
    assert.strictEqual(recordName("abc.completion@43.xyz"), "abc.completion.xyz");
    assert.strictEqual(recordName("plain@5"), "plain");
    assert.strictEqual(recordName("events.jsonl"), "events.jsonl");
  });

  it.live("discovers pluginRoot and launcher upward from the runtime location", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* pluginRoot();
      const bin = yield* launcher();
      assert.isTrue(yield* fs.exists(bin));
      assert.strictEqual(bin, pathService.join(root, "bin", "leaf"));
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "resolvePageDir accepts PAGE or PAGE/index.html and refuses uninitialized dirs or stray symlinks",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-resolve-" });
        const pageDir = pathService.join(dir, "my-page");
        yield* fs.makeDirectory(pageDir);

        // Uninitialized existing directory is refused.
        const uninitErr = yield* Effect.flip(resolvePageDir(pageDir));
        assert.instanceOf(uninitErr, RefusedError);
        assert.include(uninitErr.reason, "is not an initialized page");

        // Missing path is refused.
        const missingErr = yield* Effect.flip(
          resolvePageDir(pathService.join(dir, "does-not-exist")),
        );
        assert.instanceOf(missingErr, RefusedError);
        assert.include(missingErr.reason, "no page at");

        // Initialize page with events.jsonl.
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        const canonical = yield* canonicalPath(pageDir);
        assert.strictEqual(yield* resolvePageDir(pageDir), canonical);
        assert.strictEqual(
          yield* resolvePageDir(pathService.join(pageDir, "index.html")),
          canonical,
        );

        // Passing a file (such as events.jsonl) instead of a page directory is refused cleanly, not BadResource.
        const fileErr = yield* Effect.flip(
          resolvePageDir(pathService.join(pageDir, EVENTS_FILE)),
        );
        assert.instanceOf(fileErr, RefusedError);
        assert.include(fileErr.reason, "no page at");

        // Symlink to the page directory itself is allowed.
        const pageLink = pathService.join(dir, "linked-page");
        yield* fs.symlink(pageDir, pageLink);
        assert.strictEqual(yield* resolvePageDir(pageLink), canonical);

        // Stray symlink under a Leaf-owned shaped record name (`files@50.json`) is refused.
        const outside = pathService.join(dir, "outside.json");
        yield* fs.writeFileString(outside, "{}");
        const stray = pathService.join(pageDir, "files@50.json");
        yield* fs.symlink(outside, stray);
        assert.strictEqual(
          yield* strayLink(canonical),
          pathService.join(canonical, "files@50.json"),
        );

        const strayErr = yield* Effect.flip(resolvePageDir(pageDir));
        assert.instanceOf(strayErr, RefusedError);
        assert.include(strayErr.reason, "is a symbolic link");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
