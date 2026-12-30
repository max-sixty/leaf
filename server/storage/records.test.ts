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
import { canonicalPath } from "./files";
import { defineRecord, pageExists, tolerantOptional } from "./records";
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
  note: tolerantOptional(Schema.String),
});

const SAMPLE = defineRecord({
  kind: "sample",
  schema: SampleSchema,
});

const SECRET_SAMPLE = defineRecord({
  kind: "secret-sample",
  schema: Schema.Struct({ token: Schema.NonEmptyString }),
  mode: 0o600,
});

describe("storage/state-home and storage/records", () => {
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
    "defineRecord writes unversioned single files with tolerant decoding, mode enforcement, globbing, and strict corruption errors",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-rec-" });
        const target = pathService.join(dir, "alpha.json");

        assert.isUndefined(yield* SAMPLE.read(target));

        const written = yield* SAMPLE.write(target, {
          name: "hello",
          count: 3,
        });
        assert.deepStrictEqual(written, { name: "hello", count: 3 });
        // Written JSON carries no `format` version envelope.
        const raw = JSON.parse(yield* fs.readFileString(target)) as Record<
          string,
          unknown
        >;
        assert.isUndefined(raw["format"]);
        assert.deepStrictEqual(yield* SAMPLE.read(target), {
          name: "hello",
          count: 3,
        });

        // Tolerant decoding ignores unknown extra fields and drops unreadable optional fields.
        yield* fs.writeFileString(
          target,
          JSON.stringify({
            name: "hello",
            count: 4,
            note: 999,
            futureField: { enabled: true },
          }),
        );
        assert.deepStrictEqual(yield* SAMPLE.read(target), {
          name: "hello",
          count: 4,
        });

        // read returns undefined on corrupt JSON or incompatible required fields.
        const brokenTolerant = pathService.join(dir, "broken-tolerant.json");
        yield* fs.writeFileString(brokenTolerant, "{not-json");
        assert.isUndefined(yield* SAMPLE.read(brokenTolerant));
        yield* fs.writeFileString(
          brokenTolerant,
          JSON.stringify({ name: "hello", count: "wrong" }),
        );
        assert.isUndefined(yield* SAMPLE.read(brokenTolerant));

        // mode: 0o600 enforces permissions even if target had looser mode before;
        // readStrict ignores unknown fields and fails with RecordCorruptError on corruption.
        const secretTarget = pathService.join(dir, "secret.json");
        yield* fs.writeFileString(secretTarget, "{}");
        yield* fs.chmod(secretTarget, 0o644);
        yield* SECRET_SAMPLE.write(secretTarget, { token: "top-secret" });
        const secretStat = yield* fs.stat(secretTarget);
        assert.strictEqual(secretStat.mode & 0o7777, 0o600);
        assert.deepStrictEqual(yield* SECRET_SAMPLE.readStrict(secretTarget), {
          token: "top-secret",
        });

        yield* fs.writeFileString(
          secretTarget,
          JSON.stringify({ token: "top-secret", extraFromNewerLeaf: 1 }),
        );
        assert.deepStrictEqual(yield* SECRET_SAMPLE.readStrict(secretTarget), {
          token: "top-secret",
        });

        const brokenStrict = pathService.join(dir, "corrupt-strict.json");
        yield* fs.writeFileString(brokenStrict, "{not-json");
        const corruptErr = yield* Effect.flip(SECRET_SAMPLE.readStrict(brokenStrict));
        assert.instanceOf(corruptErr, RecordCorruptError);
        assert.include(corruptErr.message, "is not a JSON record");

        yield* fs.writeFileString(brokenStrict, JSON.stringify({ wrong: 1 }));
        const schemaErr = yield* Effect.flip(SECRET_SAMPLE.readStrict(brokenStrict));
        assert.instanceOf(schemaErr, RecordCorruptError);
        assert.include(schemaErr.message, "does not match secret-sample");

        // Pattern filtering distinguishes suffixes in a shared directory.
        const sub = pathService.join(dir, "one.lifecycle.json");
        const sub2 = pathService.join(dir, "one.state.json");
        yield* SAMPLE.write(sub, { name: "lc", count: 1 });
        yield* SAMPLE.write(sub2, { name: "st", count: 2 });
        assert.deepStrictEqual(yield* SAMPLE.glob(dir, "*.lifecycle.json"), [sub]);
        assert.deepStrictEqual(yield* SAMPLE.glob(dir, "*.state.json"), [sub2]);

        // remove clears the file.
        yield* SAMPLE.remove(target);
        assert.isUndefined(yield* SAMPLE.read(target));

        // Duplicate record kinds throw at declaration time.
        assert.throws(
          () => defineRecord({ kind: "sample", schema: SampleSchema }),
          /already declared/,
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("reads a record again only once its file has changed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-kept-" });
      const target = pathService.join(dir, "one.json");
      let reads = 0;
      const read = SAMPLE.read(target).pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          readFileString: (path, encoding) => {
            reads += 1;
            return fs.readFileString(path, encoding);
          },
        }),
      );

      yield* SAMPLE.write(target, { name: "a", count: 1 });
      yield* fs.utimes(target, 1_000, 1_000);
      assert.deepStrictEqual(yield* read, { name: "a", count: 1 });
      assert.deepStrictEqual(yield* read, { name: "a", count: 1 });
      assert.strictEqual(reads, 1);

      yield* SAMPLE.write(target, { name: "a", count: 2 });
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

  it.live("isolates kept record cache per FileSystem instance", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-kept-fs-" });
      const target = pathService.join(dir, "one.json");
      yield* SAMPLE.write(target, { name: "disk", count: 1 });
      yield* fs.utimes(target, 1_000, 1_000);

      const fsA: FileSystem.FileSystem = { ...fs };
      const fsB: FileSystem.FileSystem = {
        ...fs,
        readFileString: (p, encoding) =>
          p === target
            ? Effect.succeed(JSON.stringify({ name: "override", count: 99 }))
            : fs.readFileString(p, encoding),
      };

      assert.deepStrictEqual(
        yield* SAMPLE.read(target).pipe(
          Effect.provideService(FileSystem.FileSystem, fsA),
        ),
        { name: "disk", count: 1 },
      );
      assert.deepStrictEqual(
        yield* SAMPLE.read(target).pipe(
          Effect.provideService(FileSystem.FileSystem, fsB),
        ),
        { name: "override", count: 99 },
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "pageExists treats missing/ENOTDIR/regular files as gone and PermissionDenied as standing",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-gone-" });
        const subDir = pathService.join(dir, "page-a");
        const regularFile = pathService.join(dir, "not-a-dir");
        yield* fs.makeDirectory(subDir);
        yield* fs.writeFileString(regularFile, "hi");

        assert.isTrue(yield* pageExists(subDir));
        assert.isFalse(yield* pageExists(regularFile));
        assert.isFalse(yield* pageExists(pathService.join(dir, "missing")));
        assert.isFalse(yield* pageExists(pathService.join(regularFile, "child")));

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
        assert.isTrue(yield* pageExists("/secret/page").pipe(Effect.provide(deniedFs)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
