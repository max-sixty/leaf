import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Option, Path, PlatformError } from "effect";
import {
  EVENTS_FILE,
  OBSERVATIONS_ARCHIVE_DIR,
  OBSERVATIONS_FILE,
} from "../storage/files";
import {
  InvalidObservationTimeError,
  observationTime,
  parseAwareInstant,
  readObservations,
} from "./observations";

const encoder = new TextEncoder();

const jsonl = (rows: ReadonlyArray<Record<string, unknown>>): string =>
  rows.map((row) => JSON.stringify(row)).join("\n") + "\n";

const clientRow = (
  ts: string,
  tab: string,
  sequence: number,
  type = "keydown",
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  ts,
  source: "client",
  tab,
  page: "/api/samples/child",
  observed_at: "2099-01-01T00:00:00.000Z",
  sequence,
  monotonic_ms: sequence * 100,
  visibility: "visible",
  type,
  ...extra,
});

describe("records/observations", () => {
  it.effect(
    "parses RFC 3339 timestamps with timezone offsets at microsecond precision and rejects invalid dates",
    () =>
      Effect.gen(function* () {
        const utc = yield* observationTime("2026-10-09T06:08:43Z");
        const lower = yield* observationTime("2026-10-09t06:08:43z");
        const pdt = yield* observationTime("2026-10-08T23:08:43-07:00");
        const plusOffset = yield* observationTime("2026-10-09T11:38:43+05:30");
        assert.strictEqual(utc, lower);
        assert.strictEqual(utc, pdt);
        assert.strictEqual(utc, plusOffset);

        // Microsecond precision is preserved and sub-microsecond digits truncate (matching Python).
        const us1 = yield* observationTime("2026-10-09T06:08:43.123001Z");
        const us2 = yield* observationTime("2026-10-09T06:08:43.123002Z");
        const nsTrunc = yield* observationTime("2026-10-09T06:08:43.123001999Z");
        assert.isTrue(us1 < us2);
        assert.strictEqual(us1, nsTrunc);

        assert.isTrue(Option.isSome(parseAwareInstant("2024-02-29T12:00:00Z")));

        for (const bad of [
          "",
          "2026-10-09T06:08:42",
          "2026-10-09 06:08:42Z",
          "2026-02-29T00:00:00Z",
          "2026-02-30T00:00:00Z",
          "2026-13-01T00:00:00Z",
          "2026-10-09T06:08:60Z",
          "2026-10-09T24:00:00Z",
          "2026-10-09T06:08:42+24:00",
          "2026-10-09T06:08:42+00:60",
        ]) {
          const err = yield* Effect.flip(observationTime(bad));
          assert.instanceOf(err, InvalidObservationTimeError);
          assert.include(err.message, "timezone offset");
        }
      }),
  );

  it.live(
    "deduplicates retried client rows before host-time and tab filtering and breaks equal-timestamp ties by sequence then arrival",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-dedup-" });

        const original = clientRow("2026-10-09T06:08:42Z", "tab", 1, "keydown");
        yield* fs.writeFileString(
          pathService.join(dir, OBSERVATIONS_FILE),
          jsonl([
            original,
            clientRow("2026-10-09T06:08:45Z", "tab", 1, "keydown", { retried: true }),
            clientRow("2026-10-09T06:08:46Z", "tab", 5, "command"),
            clientRow("2026-10-09T06:08:47Z", "tab", 3, "keydown"),
            clientRow("2026-10-09T06:08:47Z", "other", 1, "keydown"),
            { source: "server", type: "request", ts: "2026-10-09T06:08:44Z", id: "r1" },
            { source: "server", type: "request", ts: "2026-10-09T06:08:44Z", id: "r2" },
          ]),
        );

        const forTab = yield* readObservations(dir, { tab: "tab" });
        assert.deepStrictEqual(
          forTab.map((row) => [row.type, row.sequence]),
          [
            ["keydown", 1],
            ["command", 5],
            ["keydown", 3],
          ],
        );
        assert.deepStrictEqual(forTab[0], original);

        // Retried (tab, 1) at :45Z must NOT leak into [43Z, 47Z) because the :42Z copy won dedup.
        const since = yield* observationTime("2026-10-08T23:08:43-07:00");
        const until = yield* observationTime("2026-10-08T23:08:47-07:00");
        const inWindow = yield* readObservations(dir, { tab: "tab", since, until });
        assert.deepStrictEqual(
          inWindow.map((row) => [row.type, row.sequence]),
          [["command", 5]],
        );
        assert.isTrue(String(inWindow[0]!.observed_at).startsWith("2099"));

        // Exact inclusive `since` and exclusive `until` boundaries.
        const exact = yield* readObservations(dir, {
          tab: "tab",
          since: yield* observationTime("2026-10-09T06:08:46Z"),
          until: yield* observationTime("2026-10-09T06:08:47Z"),
        });
        assert.deepStrictEqual(
          exact.map((row) => [row.type, row.sequence]),
          [["command", 5]],
        );

        const requests = yield* readObservations(dir, { types: ["request"] });
        assert.deepStrictEqual(
          requests.map((row) => row.id),
          ["r1", "r2"],
        );

        // Same-timestamp tie-breaking: sequence ascending (missing -> 0), then arrival order.
        const tieDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-ties-" });
        yield* fs.writeFileString(
          pathService.join(tieDir, OBSERVATIONS_FILE),
          jsonl([
            clientRow("2026-10-09T06:08:50Z", "t", 4, "keydown"),
            { source: "cli", type: "leaf_command", ts: "2026-10-09T06:08:50Z", n: "a" },
            clientRow("2026-10-09T06:08:50Z", "t", 2, "keydown"),
            { source: "cli", type: "leaf_command", ts: "2026-10-09T06:08:50Z", n: "b" },
          ]),
        );
        const tied = yield* readObservations(tieDir);
        assert.deepStrictEqual(
          tied.map((row) => row.n ?? row.sequence),
          ["a", "b", 2, 4],
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "skips torn UTF-8, torn JSON, and non-object lines while preserving valid rows and U+2028",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-torn-" });

        const good = clientRow("2026-10-09T06:08:42Z", "good", 1, "custom", {
          note: "a\u2028b",
        });
        const parts = [
          encoder.encode(`${JSON.stringify(good)}\n`),
          new Uint8Array([
            ...encoder.encode('{"source":"client","text":"'),
            0xc3,
            0x0a,
          ]),
          encoder.encode('{"source":"client","ts":"2026-10-09T06:08:43Z"\n'),
          encoder.encode("[1, 2, 3]\n42\n"),
          encoder.encode(`${JSON.stringify(good)}\n`),
        ];
        const combined = new Uint8Array(
          parts.reduce((sum, chunk) => sum + chunk.byteLength, 0),
        );
        let offset = 0;
        for (const chunk of parts) {
          combined.set(chunk, offset);
          offset += chunk.byteLength;
        }
        yield* fs.writeFile(pathService.join(dir, OBSERVATIONS_FILE), combined);

        const rows = yield* readObservations(dir, { tab: "good" });
        assert.deepStrictEqual(rows, [good]);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "reads gzipped and uncompressed archives seamlessly, prefers .jsonl.gz over sibling .jsonl, skips corrupt archives, and propagates PermissionDenied",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-arch-" });
        const archiveDir = pathService.join(dir, OBSERVATIONS_ARCHIVE_DIR);
        yield* fs.makeDirectory(archiveDir);

        const r1 = clientRow("2026-10-09T06:00:00Z", "tab", 1, "click");
        const r2 = {
          ts: "2026-10-09T07:00:00Z",
          source: "cli",
          type: "leaf_command",
          command: "pending-only",
        };
        const r3 = {
          ts: "2026-10-09T08:00:00Z",
          source: "cli",
          type: "leaf_command",
          command: "live-row",
        };

        yield* fs.writeFile(
          pathService.join(archiveDir, "20261009T060000Z-11111111.jsonl.gz"),
          Bun.gzipSync(encoder.encode(jsonl([r1]))),
        );
        const stem2 = "20261009T070000Z-22222222.jsonl";
        yield* fs.writeFileString(pathService.join(archiveDir, stem2), jsonl([r2]));
        yield* fs.writeFileString(
          pathService.join(archiveDir, ".leaf-33333333.tmp"),
          jsonl([{ ts: "2026-10-09T06:30:00Z", source: "cli", type: "ignored" }]),
        );
        yield* fs.writeFileString(
          pathService.join(archiveDir, "station-7.csv"),
          "a,b\n1,2\n",
        );
        yield* fs.writeFile(
          pathService.join(archiveDir, "20261009T073000Z-corrupt0.jsonl.gz"),
          new Uint8Array([0x1f, 0x8b, 0x00, 0xff]),
        );
        yield* fs.writeFileString(
          pathService.join(dir, OBSERVATIONS_FILE),
          jsonl([r3]),
        );

        const first = yield* readObservations(dir);
        assert.deepStrictEqual(
          first.map((row) => row.command ?? row.sequence),
          [1, "pending-only", "live-row"],
        );

        const gz2Path = pathService.join(archiveDir, `${stem2}.gz`);
        yield* fs.writeFile(gz2Path, Bun.gzipSync(encoder.encode(jsonl([r2]))));
        const deduped = yield* readObservations(dir);
        assert.deepStrictEqual(
          deduped.map((row) => row.command ?? row.sequence),
          [1, "pending-only", "live-row"],
        );

        yield* fs.chmod(gz2Path, 0o000);
        const archPermErr = yield* Effect.flip(readObservations(dir)).pipe(
          Effect.ensuring(fs.chmod(gz2Path, 0o600).pipe(Effect.ignore)),
        );
        assert.isTrue(PlatformError.isPlatformError(archPermErr));
        if (PlatformError.isPlatformError(archPermErr)) {
          assert.strictEqual(archPermErr.reason._tag, "PermissionDenied");
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "retries snapshot without dropping or duplicating rows when rotation or compression changes observations/ mid-read",
    () =>
      Effect.gen(function* () {
        const realFs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* realFs.makeTempDirectoryScoped({
          prefix: "leaf-obs-rotate-",
        });
        const archiveDir = pathService.join(dir, OBSERVATIONS_ARCHIVE_DIR);
        const livePath = pathService.join(dir, OBSERVATIONS_FILE);
        yield* realFs.makeDirectory(archiveDir);

        const pendingRow = {
          ts: "2026-10-09T06:00:00Z",
          source: "cli",
          type: "leaf_command",
          command: "pending-only",
        };
        const live1 = {
          ts: "2026-10-09T07:00:00Z",
          source: "cli",
          type: "leaf_command",
          command: "live-1",
        };
        const live2 = {
          ts: "2026-10-09T08:00:00Z",
          source: "cli",
          type: "leaf_command",
          command: "live-2",
        };

        const pendingStem = "20261009T060000Z-deadbeef.jsonl";
        const pendingPath = pathService.join(archiveDir, pendingStem);
        yield* realFs.writeFileString(pendingPath, jsonl([pendingRow]));
        yield* realFs.writeFileString(livePath, jsonl([live1]));

        // Case A: rotation completes between initial archive listing and live-file read.
        let rotatedOnce = false;
        const rotatingFs: FileSystem.FileSystem = {
          ...realFs,
          readDirectory: (target, opts) =>
            Effect.gen(function* () {
              const names = yield* realFs.readDirectory(target, opts);
              if (target === archiveDir && !rotatedOnce) {
                rotatedOnce = true;
                yield* realFs.writeFile(
                  pathService.join(archiveDir, "20261009T070000Z-cafebabe.jsonl.gz"),
                  Bun.gzipSync(encoder.encode(jsonl([live1]))),
                );
                yield* realFs.writeFileString(livePath, jsonl([live2]));
              }
              return names;
            }),
        };

        const afterRotation = yield* readObservations(dir).pipe(
          Effect.provideService(FileSystem.FileSystem, rotatingFs),
        );
        assert.isTrue(rotatedOnce);
        assert.deepStrictEqual(
          afterRotation.map((row) => row.command),
          ["pending-only", "live-1", "live-2"],
        );

        // Case B: compression finishes and unlinks pending .jsonl right as reader opens it.
        let compressedOnce = false;
        const compressingFs: FileSystem.FileSystem = {
          ...realFs,
          readFile: (target) =>
            Effect.gen(function* () {
              if (target === pendingPath && !compressedOnce) {
                compressedOnce = true;
                yield* realFs.writeFile(
                  pathService.join(archiveDir, `${pendingStem}.gz`),
                  Bun.gzipSync(encoder.encode(jsonl([pendingRow]))),
                );
                yield* realFs.remove(pendingPath);
              }
              return yield* realFs.readFile(target);
            }),
        };

        const afterCompression = yield* readObservations(dir).pipe(
          Effect.provideService(FileSystem.FileSystem, compressingFs),
        );
        assert.isTrue(compressedOnce);
        assert.deepStrictEqual(
          afterCompression.map((row) => row.command),
          ["pending-only", "live-1", "live-2"],
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "merges stored events.jsonl with private context, handles large traces without stack overflow, and propagates PermissionDenied",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-events-" });
        const eventsPath = pathService.join(dir, EVENTS_FILE);
        const obsPath = pathService.join(dir, OBSERVATIONS_FILE);

        const sessionCtx = {
          harness: "claude-code",
          turn: "t-1",
          provider: false,
          cwd: "/work",
          transcript_path: null,
        };
        const eventsData =
          [
            JSON.stringify({
              id: "ev1",
              kind: "comment",
              author: "user",
              text: "first",
              ts: "2026-10-09T06:08:40Z",
              context: sessionCtx,
            }),
            // Torn line occupies seq 2 so next event gets seq 3.
            '{"id":"torn"',
            JSON.stringify({
              id: "ev3",
              kind: "future-kind",
              author: "agent",
              ts: "2026-10-09T06:08:44Z",
              extra: 99,
            }),
          ].join("\n") + "\n";
        yield* fs.writeFileString(eventsPath, eventsData);

        yield* fs.writeFileString(
          obsPath,
          jsonl([
            // Nested `type: "command"` inside a `keydown` row must not slip past type filtering.
            clientRow("2026-10-09T06:08:41Z", "tab", 1, "keydown", {
              detail: { type: "command" },
            }),
            clientRow("2026-10-09T06:08:42Z", "tab", 2, "command", {
              id: "text.leave",
            }),
          ]),
        );

        const merged = yield* readObservations(dir);
        assert.deepStrictEqual(
          merged.map((row) => [
            row.source,
            row.type,
            row.type === "event"
              ? (row.event as Record<string, unknown>).seq
              : row.sequence,
          ]),
          [
            ["semantic", "event", 1],
            ["client", "keydown", 1],
            ["client", "command", 2],
            ["semantic", "event", 3],
          ],
        );

        const firstEventRow = merged[0]!;
        assert.deepStrictEqual(firstEventRow.context, sessionCtx);
        assert.isFalse("context" in (firstEventRow.event as Record<string, unknown>));
        assert.strictEqual(firstEventRow.ts, "2026-10-09T06:08:40Z");

        const secondEventRow = merged[3]!;
        assert.strictEqual(secondEventRow.context, null);
        assert.strictEqual(
          (secondEventRow.event as Record<string, unknown>).kind,
          "future-kind",
        );
        assert.strictEqual((secondEventRow.event as Record<string, unknown>).extra, 99);

        const commandsOnly = yield* readObservations(dir, { types: ["command"] });
        assert.deepStrictEqual(
          commandsOnly.map((row) => row.id),
          ["text.leave"],
        );

        const combined = yield* readObservations(dir, { types: ["event", "command"] });
        assert.deepStrictEqual(
          combined.map((row) => row.type),
          ["event", "command", "event"],
        );

        const unknown = yield* readObservations(dir, { types: ["foo.bar[0](baz)"] });
        assert.deepStrictEqual(unknown, []);

        // Unreadable observations.jsonl propagates PermissionDenied when trace files are read,
        // while `types: ["event"]` skips trace files and succeeds.
        yield* fs.chmod(obsPath, 0o000);
        yield* Effect.gen(function* () {
          const eventsOnly = yield* readObservations(dir, { types: ["event"] });
          assert.strictEqual(eventsOnly.length, 2);

          const permErr = yield* Effect.flip(readObservations(dir));
          assert.isTrue(PlatformError.isPlatformError(permErr));
          if (PlatformError.isPlatformError(permErr)) {
            assert.strictEqual(permErr.reason._tag, "PermissionDenied");
          }
        }).pipe(Effect.ensuring(fs.chmod(obsPath, 0o600).pipe(Effect.ignore)));

        // > 65,536 rows must not overflow the call stack (guards against `push(...rows)`).
        const bigDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-big-" });
        const line = '{"ts":"2026-10-09T06:08:42Z","source":"server","type":"ping"}\n';
        yield* fs.writeFileString(
          pathService.join(bigDir, OBSERVATIONS_FILE),
          line.repeat(70_000),
        );
        const bigRows = yield* readObservations(bigDir);
        assert.strictEqual(bigRows.length, 70_000);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
