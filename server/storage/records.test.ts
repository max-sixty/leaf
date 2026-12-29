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
import { defineRecord, pageStands, shapedPath } from "./records";
import { RecordCorruptError } from "../platform/refusals";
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
    "StateHome creates 0o700 leaf dir, repairs loosened mode, and builds canonical paths without symlink partitions",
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
            home.antigravityDir,
            pathService.join(expectedRoot, "antigravity"),
          );
          assert.strictEqual(
            home.antigravityEndpointPath(4242),
            pathService.join(expectedRoot, "antigravity", "4242.json"),
          );
          assert.strictEqual(home.bridgeDir, pathService.join(expectedRoot, "bridge"));

          assert.strictEqual(
            home.sessionFile("sess-1", "lifecycle"),
            pathService.join(expectedRoot, "sessions", `${sKey}.lifecycle`),
          );
          assert.strictEqual(
            home.sessionLockPath("sess-1"),
            pathService.join(expectedRoot, "sessions", `${sKey}.delivery.lock`),
          );
          assert.strictEqual(
            home.completionPath("sess-1", "cid-1"),
            pathService.join(expectedRoot, "sessions", `${sKey}.completion.cid-1`),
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
            home.claimPath(canonical),
            pathService.join(home.claimsHome, `${key}.json`),
          );
          assert.strictEqual(
            home.pageListingPath(canonical),
            pathService.join(expectedRoot, "page-listings", `${key}.json`),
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
    "defineRecord writes atomically with mode enforcement, globs with patterns, ignores other shapes, and rejects corrupt JSON",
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

        // Another shape beside alpha@42.json is ignored by `glob`.
        const other99 = pathService.join(dir, "alpha@99.json");
        yield* fs.writeFileString(
          other99,
          JSON.stringify({ format: "leaf-sample/99", name: "future", count: 9 }),
        );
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

        // remove clears this shape.
        yield* SAMPLE.remove(logical);
        assert.isUndefined(yield* SAMPLE.read(logical));

        // Duplicate record kinds throw at declaration time.
        assert.throws(
          () => defineRecord({ kind: "sample", since: 43, schema: SampleSchema }),
          /already declared/,
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("reads a record again only once its file has changed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-kept-" });
      const logical = pathService.join(dir, "one.json");
      const target = SAMPLE.file(logical, pathService);
      let reads = 0;
      const read = SAMPLE.read(logical).pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          readFileString: (path, encoding) => {
            reads += 1;
            return fs.readFileString(path, encoding);
          },
        }),
      );

      yield* SAMPLE.write(logical, { name: "a", count: 1 });
      yield* fs.utimes(target, 1_000, 1_000);
      assert.deepStrictEqual(yield* read, { name: "a", count: 1 });
      assert.deepStrictEqual(yield* read, { name: "a", count: 1 });
      assert.strictEqual(reads, 1);

      yield* SAMPLE.write(logical, { name: "a", count: 2 });
      yield* fs.utimes(target, 2_000, 2_000);
      assert.deepStrictEqual(yield* read, { name: "a", count: 2 });
      const text = yield* fs.readFileString(target);
      yield* fs.writeFileString(target, text.replace(`"count":2`, `"count":33`));
      assert.deepStrictEqual(yield* read, { name: "a", count: 33 });
      assert.strictEqual(reads, 3);

      // Dated after now, as just after a write, when another could leave the same stamp.
      yield* fs.utimes(target, 4e9, 4e9);
      assert.deepStrictEqual(yield* read, { name: "a", count: 33 });
      assert.deepStrictEqual(yield* read, { name: "a", count: 33 });
      assert.strictEqual(reads, 5);

      yield* fs.remove(target);
      assert.isUndefined(yield* read);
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
