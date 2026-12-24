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

type SampleRecord = typeof SampleSchema.Type;

const SAMPLE = defineRecord<SampleRecord>({
  kind: "sample",
  since: 42,
  schema: SampleSchema,
});

describe("storage/state-home and storage/records", () => {
  it("parses and constructs @<since> record filenames accurately", () =>
    Effect.gen(function* () {
      const pathService = yield* Path.Path;
      assert.strictEqual(recordSince("service@15.json"), 15);
      assert.strictEqual(recordSince("abc@69.lifecycle"), 69);
      assert.strictEqual(recordSince("plain@7"), 7);
      assert.isUndefined(recordSince("events.jsonl"));
      assert.isUndefined(recordSince("bad@abc.json"));

      assert.strictEqual(
        shapedPath("/state/service.json", 15, pathService),
        "/state/service@15.json",
      );
      assert.strictEqual(
        shapedPath("/state/sessions/abc.lifecycle", 69, pathService),
        "/state/sessions/abc@69.lifecycle",
      );
      assert.strictEqual(shapedPath("/state/plain", 5, pathService), "/state/plain@5");
    }).pipe(Effect.provide(Path.layer), Effect.runSync));

  it.live(
    "StateHome creates 0o700 leaf dir, repairs loosened mode, and builds paths synchronously",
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
            home.sessionFile("sess-1", "lifecycle"),
            pathService.join(expectedRoot, "sessions", `${sKey}.lifecycle`),
          );
          assert.strictEqual(
            home.sessionsHome,
            pathService.join(expectedRoot, "sessions"),
          );
          assert.strictEqual(
            home.claimsHome,
            pathService.join(expectedCanonical, "claims"),
          );
          assert.strictEqual(
            home.claimPath(canonical),
            pathService.join(home.claimsHome, `${key}.json`),
          );
          assert.strictEqual(
            home.sessionClaimsDir("sess-1"),
            pathService.join(home.claimsHome, sKey),
          );
          assert.strictEqual(
            home.claimsLockPath,
            pathService.join(expectedCanonical, "claims.lock"),
          );
          assert.strictEqual(
            home.pageListingPath(canonical),
            pathService.join(expectedRoot, "page-listings", `${key}.json`),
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
    "defineRecord reads @<since> records, ignores unread/extra fields and other shapes, and errors on corrupt JSON",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-rec-" });
        const logical = pathService.join(dir, "alpha.json");

        assert.isUndefined(yield* SAMPLE.read(logical));

        const physical = SAMPLE.file(logical, pathService);
        assert.strictEqual(physical, pathService.join(dir, "alpha@42.json"));
        yield* fs.writeFileString(
          physical,
          JSON.stringify({
            format: "leaf-sample/42",
            name: "hello",
            count: 3,
            unreadMalformed: { nested: [null, "anything"] },
          }),
        );

        const loaded = yield* SAMPLE.read(logical);
        assert.deepStrictEqual(loaded, { name: "hello", count: 3 });

        // Another shape beside it is ignored by glob.
        yield* fs.writeFileString(
          pathService.join(dir, "alpha@99.json"),
          JSON.stringify({ format: "leaf-sample/99", name: "future", count: 9 }),
        );
        assert.deepStrictEqual(yield* SAMPLE.glob(dir), [logical]);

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

        yield* SAMPLE.remove(logical);
        assert.isUndefined(yield* SAMPLE.read(logical));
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
        // ENOTDIR traversing a regular file maps to BadResource -> gone.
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

  it.live(
    "defineRecord.write and replaceBytes write 0o600 atomically, preserve regular modes, strip format on StructWithRest, and support custom glob suffixes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-write-" });

        const OpenSchema = Schema.StructWithRest(
          Schema.Struct({ root: Schema.optional(Schema.String) }),
          [Schema.Record(Schema.String, Schema.Unknown)],
        );
        const OPEN = defineRecord<typeof OpenSchema.Type>({
          kind: "open",
          since: 3,
          schema: OpenSchema,
        });

        const logical = pathService.join(dir, "nested", "item.changes");
        yield* OPEN.write(logical, { root: "/leaf", hooks: true });
        const physical = OPEN.file(logical, pathService);
        assert.strictEqual(physical, pathService.join(dir, "nested", "item@3.changes"));

        // New file mode is 0o600, raw JSON leads with format and ends with newline.
        const initialInfo = yield* fs.stat(physical);
        assert.strictEqual(initialInfo.mode & 0o7777, 0o600);
        const raw = yield* fs.readFileString(physical);
        assert.isTrue(raw.startsWith('{"format":"leaf-open/3",'));
        assert.isTrue(raw.endsWith("\n"));

        // Reading back strips `format` even for Schema.StructWithRest.
        const decoded = yield* OPEN.read(logical);
        assert.deepStrictEqual(decoded, { root: "/leaf", hooks: true });

        // Symlink target is replaced (not followed) with 0o600.
        const outside = pathService.join(dir, "outside.txt");
        yield* fs.writeFileString(outside, "untouched");
        yield* fs.chmod(outside, 0o644);
        const linkedLogical = pathService.join(dir, "nested", "link.changes");
        const linkedPhysical = OPEN.file(linkedLogical, pathService);
        yield* fs.symlink(outside, linkedPhysical);
        yield* OPEN.write(linkedLogical, { root: "/linked" });
        assert.strictEqual(yield* fs.readFileString(outside), "untouched");
        assert.strictEqual((yield* fs.lstat(linkedPhysical)).type, "File");
        assert.strictEqual((yield* fs.stat(linkedPhysical)).mode & 0o7777, 0o600);

        // Custom glob suffix filters accurately and skips `.json` and other shapes.
        yield* fs.writeFileString(
          pathService.join(dir, "nested", "other@3.json"),
          '{"format":"leaf-open/3"}\n',
        );
        yield* fs.writeFileString(
          pathService.join(dir, "nested", "future@9.changes"),
          '{"format":"leaf-open/9"}\n',
        );
        assert.deepStrictEqual(
          yield* OPEN.glob(pathService.join(dir, "nested"), ".changes"),
          [logical, linkedLogical],
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
