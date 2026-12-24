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
import {
  defineRecord,
  namedPages,
  pagesGone,
  pageStands,
  RecordCorruptError,
  recordSince,
  replaceBytes,
  shapedPath,
} from "./records";
import {
  claimPath,
  claimsHome,
  claimsLockPath,
  holdMode,
  pageKey,
  pageKeyOfCanonical,
  pageListingPath,
  sessionClaimsDir,
  sessionFile,
  sessionKey,
  sha256Hex,
  stateHome,
} from "./state-home";

const SampleSchema = Schema.StructWithRest(
  Schema.Struct({
    name: Schema.String,
    count: Schema.Int,
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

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
      assert.strictEqual(
        shapedPath("/state/plain", 5, pathService),
        "/state/plain@5",
      );
    }).pipe(Effect.provide(Path.layer), Effect.runSync));

  it.live("creates stateHome at 0o700, restores loosened modes, and computes keys", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-state-" });
      const envLayer = ConfigProvider.layer(
        ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: root }),
      );

      yield* Effect.gen(function* () {
        const home = yield* stateHome();
        assert.strictEqual(home, pathService.join(root, "leaf"));
        const info = yield* fs.stat(home);
        assert.strictEqual(info.mode & 0o7777, 0o700);

        // Loosening permissions is repaired by the next stateHome() call.
        yield* fs.chmod(home, 0o755);
        yield* stateHome();
        const repaired = yield* fs.stat(home);
        assert.strictEqual(repaired.mode & 0o7777, 0o700);

        const pageDir = pathService.join(root, "my-page");
        yield* fs.makeDirectory(pageDir);
        const canonical = yield* canonicalPath(pageDir);
        const key = yield* pageKey(pageDir);
        assert.strictEqual(key, sha256Hex(canonical));
        assert.strictEqual(key, pageKeyOfCanonical(canonical));
        assert.strictEqual(key.length, 64);

        const sKey = sessionKey("sess-1");
        assert.strictEqual(sKey, sha256Hex("sess-1").slice(0, 32));
        assert.strictEqual(sKey.length, 32);

        const sFile = yield* sessionFile("sess-1", "lifecycle");
        assert.strictEqual(sFile, pathService.join(home, "sessions", `${sKey}.lifecycle`));

        const cHome = yield* claimsHome();
        assert.strictEqual(cHome, pathService.join(yield* canonicalPath(home), "claims"));
        assert.strictEqual(
          yield* claimPath(pageDir),
          pathService.join(cHome, `${key}.json`),
        );
        assert.strictEqual(
          yield* sessionClaimsDir("sess-1"),
          pathService.join(cHome, sKey),
        );
        assert.strictEqual(
          yield* claimsLockPath(),
          pathService.join(yield* canonicalPath(home), "claims.lock"),
        );
        assert.strictEqual(
          yield* pageListingPath(canonical),
          pathService.join(home, "page-listings", `${key}.json`),
        );
      }).pipe(Effect.provide(envLayer));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect("holdMode skips chmod when permission bits already match (read-only sandbox safe)", () => {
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
  });

  it.live(
    "defineRecord reads/writes @<since> records, preserves excess keys, isolates shapes, and errors on corrupt JSON",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-rec-" });
        const logical = pathService.join(dir, "alpha.json");

        assert.isUndefined(yield* SAMPLE.read(logical));

        // Write with extra unknown field and verify round-trip preserves it.
        const written = yield* SAMPLE.write(logical, {
          name: "hello",
          count: 3,
          futureField: { ok: true },
        });
        assert.strictEqual(written.name, "hello");

        const physical = SAMPLE.file(logical, pathService);
        assert.strictEqual(physical, pathService.join(dir, "alpha@42.json"));
        const raw = JSON.parse(yield* fs.readFileString(physical)) as Record<
          string,
          unknown
        >;
        assert.strictEqual(raw["format"], "leaf-sample/42");
        assert.strictEqual(raw["name"], "hello");
        assert.deepStrictEqual(raw["futureField"], { ok: true });

        const loaded = yield* SAMPLE.read(logical);
        assert.deepStrictEqual(loaded, {
          name: "hello",
          count: 3,
          futureField: { ok: true },
        });

        // Write another shape beside it: glob sees only @42, others sees only @99.
        const otherShape = pathService.join(dir, "alpha@99.json");
        yield* fs.writeFileString(
          otherShape,
          JSON.stringify({ format: "leaf-sample/99", name: "future", count: 9 }),
        );
        assert.deepStrictEqual(yield* SAMPLE.glob(dir), [logical]);
        assert.deepStrictEqual(yield* SAMPLE.others(logical), [otherShape]);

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

        // preserveMode keeps an existing regular file's mode across replaceBytes.
        yield* fs.chmod(physical, 0o640);
        yield* replaceBytes([
          {
            target: physical,
            data: new TextEncoder().encode('{"format":"leaf-sample/42","name":"v2","count":4}\n'),
            preserveMode: true,
          },
        ]);
        const updatedInfo = yield* fs.stat(physical);
        assert.strictEqual(updatedInfo.mode & 0o7777, 0o640);

        yield* SAMPLE.remove(logical);
        assert.isUndefined(yield* SAMPLE.read(logical));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("pageStands and pagesGone treat missing/ENOTDIR as gone and PermissionDenied as standing", () =>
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

      assert.deepStrictEqual(namedPages({ page: subDir }), [subDir]);
      assert.deepStrictEqual(
        namedPages({ batches: [{ page: subDir }, { page: "/other" }] }),
        [subDir, "/other"],
      );
      assert.isFalse(yield* pagesGone([]));
      assert.isFalse(yield* pagesGone([subDir, pathService.join(dir, "missing")]));
      assert.isTrue(yield* pagesGone([pathService.join(dir, "missing"), regularFile]));

      // PermissionDenied must read as standing so unreadable paths are never retired.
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
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(BunServices.layer))),
  );
});
