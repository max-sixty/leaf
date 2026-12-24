import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ByteSize,
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  PlatformError,
  Schema,
} from "effect";
import { canonicalPath, recordSince } from "./files";
import { defineRecord, pageStands, RecordCorruptError, shapedPath } from "./records";
import {
  holdMode,
  pageKeyOfCanonical,
  sessionKey,
  sha256Hex,
  StateHome,
} from "./state-home";

const SampleSchema = Schema.Struct({
  name: Schema.String,
  count: Schema.Int,
});

const SAMPLE = defineRecord({
  kind: "sample",
  since: 42,
  schema: SampleSchema,
});

const SECRET_SAMPLE = defineRecord({
  kind: "secret-sample",
  since: 1,
  schema: Schema.Struct({ token: Schema.NonEmptyString }),
  mode: 0o600,
});

describe("storage/state-home and storage/records", () => {
  it("parses and constructs @<since> record filenames accurately", () =>
    Effect.gen(function* () {
      const pathService = yield* Path.Path;
      assert.strictEqual(recordSince("service@1.json"), 1);
      assert.strictEqual(recordSince("abc.lifecycle@1.json"), 1);
      assert.strictEqual(recordSince("abc@69.lifecycle"), 69);
      assert.strictEqual(recordSince("plain@7"), 7);
      assert.isUndefined(recordSince("events.jsonl"));
      assert.isUndefined(recordSince("bad@abc.json"));

      assert.strictEqual(
        shapedPath("/state/service.json", 1, pathService),
        "/state/service@1.json",
      );
      assert.strictEqual(
        shapedPath("/state/sessions/abc.lifecycle.json", 1, pathService),
        "/state/sessions/abc.lifecycle@1.json",
      );
      assert.strictEqual(shapedPath("/state/plain", 5, pathService), "/state/plain@5");
    }).pipe(Effect.provide(Path.layer), Effect.runSync));

  it.live(
    "StateHome creates 0o700 leaf dir, repairs loosened mode, and builds all canonical paths without symlink partitions",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-state-" });
        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: root }),
        );
        const stateLayer = StateHome.layer.pipe(Layer.provide(envLayer));

        const expectedRoot = pathService.join(root, "leaf");

        yield* Effect.gen(function* () {
          const home = yield* StateHome;
          const info = yield* fs.stat(expectedRoot);
          assert.strictEqual(info.mode & 0o7777, 0o700);
          const expectedCanonical = yield* canonicalPath(expectedRoot);

          const pageDir = pathService.join(root, "my-page");
          yield* fs.makeDirectory(pageDir);
          const canonical = yield* canonicalPath(pageDir);
          const key = pageKeyOfCanonical(canonical);
          assert.strictEqual(key, sha256Hex(canonical));
          assert.strictEqual(key.length, 64);

          const sKey = sessionKey("sess-1");
          assert.strictEqual(sKey, sha256Hex("sess-1").slice(0, 32));
          assert.strictEqual(sKey.length, 32);

          assert.strictEqual(home.root, expectedRoot);
          assert.strictEqual(home.canonicalRoot, expectedCanonical);
          assert.strictEqual(
            home.sessionsDir,
            pathService.join(expectedRoot, "sessions"),
          );
          assert.strictEqual(
            home.claimsHome,
            pathService.join(expectedCanonical, "claims"),
          );
          assert.strictEqual(
            home.claimsLockPath,
            pathService.join(expectedCanonical, "claims.lock"),
          );
          assert.strictEqual(
            home.accessPath,
            pathService.join(expectedRoot, "access.json"),
          );
          assert.strictEqual(
            home.accessLockPath,
            pathService.join(expectedRoot, "access.lock"),
          );
          assert.strictEqual(
            home.antigravityAppPath,
            pathService.join(expectedRoot, "antigravity-app.json"),
          );
          assert.strictEqual(
            home.deliveriesDir,
            pathService.join(expectedRoot, "deliveries"),
          );
          assert.strictEqual(
            home.httpConnectionsDir,
            pathService.join(expectedRoot, "http-connections"),
          );
          assert.strictEqual(
            home.fileBindingsDir,
            pathService.join(expectedRoot, "file-bindings"),
          );
          assert.strictEqual(
            home.renderReadingsDir,
            pathService.join(expectedRoot, "render-readings"),
          );
          assert.strictEqual(
            home.drawnVisualsDir,
            pathService.join(expectedRoot, "drawn-visuals"),
          );
          assert.strictEqual(home.bridgeDir, pathService.join(expectedRoot, "bridge"));
          assert.strictEqual(
            home.packagesDir,
            pathService.join(expectedRoot, "packages"),
          );
          assert.strictEqual(
            home.screensDir,
            pathService.join(expectedRoot, "screens"),
          );
          assert.strictEqual(
            home.picturesDir,
            pathService.join(expectedRoot, "pictures"),
          );
          assert.strictEqual(home.pagesDir, pathService.join(expectedRoot, "pages"));

          assert.strictEqual(
            home.sessionFile("sess-1", "lifecycle.json"),
            pathService.join(expectedRoot, "sessions", `${sKey}.lifecycle.json`),
          );
          assert.strictEqual(
            home.sessionLockPath("sess-1"),
            pathService.join(expectedRoot, "sessions", `${sKey}.lock`),
          );
          assert.strictEqual(
            home.sessionLeasePath("sess-1", "wait"),
            pathService.join(expectedRoot, "sessions", `${sKey}.wait`),
          );
          assert.strictEqual(
            home.sessionLeasePath("sess-1", "adapter"),
            pathService.join(expectedRoot, "sessions", `${sKey}.adapter`),
          );
          assert.strictEqual(
            home.sessionLeasePath("sess-1", "fork-lane"),
            pathService.join(expectedRoot, "sessions", `${sKey}.fork-lane`),
          );
          assert.strictEqual(
            home.sessionLeasePath("sess-1", "follower"),
            pathService.join(expectedRoot, "sessions", `${sKey}.follower`),
          );
          assert.strictEqual(
            home.completionPath("sess-1", "c1"),
            pathService.join(expectedRoot, "sessions", `${sKey}.completion.c1.json`),
          );
          assert.strictEqual(
            home.completionsLockPath("sess-1"),
            pathService.join(expectedRoot, "sessions", `${sKey}.completions.lock`),
          );
          assert.strictEqual(
            home.claimPath(canonical),
            pathService.join(home.claimsHome, `${key}.json`),
          );
          assert.strictEqual(
            home.pageListingPath(canonical),
            pathService.join(expectedRoot, "page-listings", `${key}.json`),
          );
          assert.strictEqual(
            home.deliveryPath("0123456789abcdef"),
            pathService.join(expectedRoot, "deliveries", "0123456789abcdef.json"),
          );
          assert.strictEqual(
            home.httpConnectionPath(canonical),
            pathService.join(expectedRoot, "http-connections", `${key}.json`),
          );
          assert.strictEqual(
            home.fileBindingPath(canonical),
            pathService.join(expectedRoot, "file-bindings", `${key}.json`),
          );
          assert.strictEqual(
            home.renderReadingPath(canonical),
            pathService.join(expectedRoot, "render-readings", `${key}.json`),
          );
          assert.strictEqual(
            home.drawnVisualsPath(canonical),
            pathService.join(expectedRoot, "drawn-visuals", `${key}.json`),
          );
          assert.strictEqual(
            home.bridgePath("abcd", "json"),
            pathService.join(expectedRoot, "bridge", "abcd.json"),
          );

          // Loosening permissions is repaired when a fresh StateHome layer initializes.
          yield* fs.chmod(expectedRoot, 0o755);
        }).pipe(Effect.provide(stateLayer));

        yield* StateHome.use(() =>
          fs.stat(expectedRoot).pipe(
            Effect.map((repaired) => {
              assert.strictEqual(repaired.mode & 0o7777, 0o700);
            }),
          ),
        ).pipe(Effect.provide(stateLayer));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect(
    "holdMode skips chmod when permission bits already match (read-only sandbox safe)",
    () => {
      const mockFs = FileSystem.layerNoop({
        stat: () =>
          Effect.succeed({
            type: "Directory",
            mtime: Option.none(),
            atime: Option.none(),
            birthtime: Option.none(),
            dev: 1n,
            ino: Option.some(1n),
            mode: 0o040700,
            nlink: Option.none(),
            uid: Option.none(),
            gid: Option.none(),
            rdev: Option.none(),
            size: ByteSize.bytes(0),
            blksize: Option.none(),
            blocks: Option.none(),
          }),
        chmod: () => Effect.die("chmod must not be called when mode already matches"),
      });
      return holdMode("/readonly/leaf", 0o700).pipe(Effect.provide(mockFs));
    },
  );

  it.live(
    "defineRecord writes atomically with mode enforcement, globs with patterns, finds others, and removeAll clears every shape",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-rec-" });
        const logical = pathService.join(dir, "alpha.json");

        assert.isUndefined(yield* SAMPLE.read(logical));
        assert.strictEqual(SAMPLE.format, "leaf-sample/42");

        const written = yield* SAMPLE.write(logical, { name: "hello", count: 3 });
        assert.deepStrictEqual(written, { name: "hello", count: 3 });
        const physical = SAMPLE.file(logical, pathService);
        assert.strictEqual(physical, pathService.join(dir, "alpha@42.json"));
        assert.deepStrictEqual(yield* SAMPLE.read(logical), {
          name: "hello",
          count: 3,
        });

        // Secret record enforces 0o600 even if target had looser permissions before.
        const secretLogical = pathService.join(dir, "secret.json");
        const secretPhysical = SECRET_SAMPLE.file(secretLogical, pathService);
        yield* fs.writeFileString(secretPhysical, "{}");
        yield* fs.chmod(secretPhysical, 0o644);
        yield* SECRET_SAMPLE.write(secretLogical, { token: "top-secret" });
        const secretStat = yield* fs.stat(secretPhysical);
        assert.strictEqual(secretStat.mode & 0o7777, 0o600);
        assert.deepStrictEqual(yield* SECRET_SAMPLE.read(secretLogical), {
          token: "top-secret",
        });

        // Another shape beside alpha@42.json is discovered by `others` and ignored by `glob`.
        const other99 = pathService.join(dir, "alpha@99.json");
        const other7 = pathService.join(dir, "alpha@7.json");
        yield* fs.writeFileString(
          other99,
          JSON.stringify({ format: "leaf-sample/99", name: "future", count: 9 }),
        );
        yield* fs.writeFileString(
          other7,
          JSON.stringify({ format: "leaf-sample/7", name: "past", count: 1 }),
        );
        assert.deepStrictEqual(yield* SAMPLE.others(logical), [other7, other99]);
        assert.deepStrictEqual(yield* SAMPLE.glob(dir), [logical]);

        // Pattern filtering distinguishes suffixes in a shared directory.
        const sub = pathService.join(dir, "one.lifecycle.json");
        const sub2 = pathService.join(dir, "one.state.json");
        yield* SAMPLE.write(sub, { name: "lc", count: 1 });
        yield* SAMPLE.write(sub2, { name: "st", count: 2 });
        assert.deepStrictEqual(yield* SAMPLE.glob(dir, "*.lifecycle.json"), [sub]);
        assert.deepStrictEqual(yield* SAMPLE.glob(dir, "*.state.json"), [sub2]);

        // Wrong format field inside @42 returns undefined.
        const wrongFmt = pathService.join(dir, "beta.json");
        yield* fs.writeFileString(
          SAMPLE.file(wrongFmt, pathService),
          JSON.stringify({ format: "leaf-sample/99", name: "x", count: 1 }),
        );
        assert.isUndefined(yield* SAMPLE.read(wrongFmt));

        // Corrupt JSON fails with RecordCorruptError naming the file.
        const broken = pathService.join(dir, "corrupt.json");
        yield* fs.writeFileString(SAMPLE.file(broken, pathService), "{not-json");
        const err = yield* Effect.flip(SAMPLE.read(broken));
        assert.instanceOf(err, RecordCorruptError);
        assert.include(err.message, "is not a JSON record");

        // removeAll removes this shape AND all other shapes.
        yield* SAMPLE.removeAll(logical);
        assert.isUndefined(yield* SAMPLE.read(logical));
        assert.deepStrictEqual(yield* SAMPLE.others(logical), []);
        assert.isFalse(yield* fs.exists(other99));
        assert.isFalse(yield* fs.exists(other7));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "pageStands treats missing/ENOTDIR/regular files as gone and PermissionDenied as standing",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-gone-" });
        const subDir = pathService.join(dir, "page-a");
        const regularFile = pathService.join(dir, "not-a-dir");
        yield* fs.makeDirectory(subDir);
        yield* fs.writeFileString(regularFile, "hi");

        assert.isTrue(yield* pageStands(subDir));
        assert.isFalse(yield* pageStands(regularFile));
        assert.isFalse(yield* pageStands(pathService.join(dir, "missing")));
        assert.isFalse(yield* pageStands(pathService.join(regularFile, "child")));

        const deniedFs = FileSystem.layerNoop({
          stat: (p) =>
            Effect.fail(
              PlatformError.systemError({
                _tag: "PermissionDenied",
                module: "FileSystem",
                method: "stat",
                pathOrDescriptor: p,
              }),
            ),
        });
        assert.isTrue(yield* pageStands("/secret/page").pipe(Effect.provide(deniedFs)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
