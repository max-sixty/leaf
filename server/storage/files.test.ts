import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { RefusedError } from "../platform/refusals";
import {
  atomicReplaceFiles,
  canonicalPath,
  EVENTS_FILE,
  launcher,
  PAGE_OWNED_DIRS,
  PAGE_STATE_FILES,
  pluginRoot,
  recordName,
  resolvePageDir,
  strayLink,
  writeFileDurable,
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

  it.live(
    "atomicReplaceFiles writes new files, preserves existing modes, and replaces symlink targets",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const encoder = new TextEncoder();
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-atomic-" });

        const fresh = pathService.join(dir, "fresh.txt");
        const existing = pathService.join(dir, "tool.sh");
        yield* fs.writeFileString(existing, "old\n");
        yield* fs.chmod(existing, 0o755);

        const realTarget = pathService.join(dir, "real.txt");
        const linkPath = pathService.join(dir, "link.txt");
        yield* fs.writeFileString(realTarget, "before\n");
        yield* fs.symlink(realTarget, linkPath);

        yield* atomicReplaceFiles([
          { path: fresh, data: encoder.encode("created\n") },
          { path: existing, data: encoder.encode("new\n") },
          { path: linkPath, data: encoder.encode("after\n") },
        ]);

        assert.strictEqual(yield* fs.readFileString(fresh), "created\n");
        assert.strictEqual((yield* fs.stat(fresh)).mode & 0o777, 0o600);
        assert.strictEqual(yield* fs.readFileString(existing), "new\n");
        assert.strictEqual((yield* fs.stat(existing)).mode & 0o7777, 0o755);
        assert.strictEqual((yield* fs.lstat(linkPath)).type, "SymbolicLink");
        assert.strictEqual(yield* fs.readFileString(realTarget), "after\n");

        const durableNew = pathService.join(dir, "durable-new.txt");
        yield* writeFileDurable(durableNew, encoder.encode("one\n"));
        assert.strictEqual((yield* fs.stat(durableNew)).mode & 0o777, 0o600);

        const durableExisting = pathService.join(dir, "durable-existing.txt");
        yield* fs.writeFileString(durableExisting, "before\n");
        yield* fs.chmod(durableExisting, 0o644);
        yield* writeFileDurable(durableExisting, encoder.encode("after\n"));
        assert.strictEqual((yield* fs.stat(durableExisting)).mode & 0o777, 0o644);

        // Rejects two writes resolving to the same target via symlink without creating target.
        const target = pathService.join(dir, "result.css");
        const alias = pathService.join(dir, "alias.css");
        yield* fs.symlink(target, alias);
        const dupErr = yield* atomicReplaceFiles([
          { path: target, data: encoder.encode("first") },
          { path: alias, data: encoder.encode("second") },
        ]).pipe(Effect.flip);
        assert.include(dupErr.message, "resolve to the same target");
        assert.isFalse(yield* fs.exists(target));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("PAGE_STATE_FILES and PAGE_OWNED_DIRS match src/leaf/page-storage.md", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const text = yield* fs.readFileString(
        pathService.join(yield* pluginRoot(), "src", "leaf", "page-storage.md"),
      );
      const section = text.split("\n## Files\n")[1]!.split("\n## ")[0]!;
      const files = new Set<string>();
      const dirs = new Set<string>();
      for (const [, name] of section.matchAll(/^- `([^`]+)`/gm)) {
        if (name!.startsWith("/") || name!.startsWith("<")) continue;
        const slash = name!.indexOf("/");
        if (slash >= 0) dirs.add(name!.slice(0, slash));
        else files.add(name!);
      }
      assert.deepStrictEqual(
        ["index.html", ...PAGE_STATE_FILES].sort(),
        [...files].sort(),
      );
      assert.deepStrictEqual([...PAGE_OWNED_DIRS].sort(), [...dirs].sort());
    }).pipe(Effect.provide(BunServices.layer)),
  );
});
