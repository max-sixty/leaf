/**
 * Behavioral contract tests for observation admission, privacy filtering,
 * daily/size rotation, and expiry settings/symlink guards.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it, vi } from "@effect/vitest";
import {
  Clock,
  ConfigProvider,
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Result,
} from "effect";
import { TestClock } from "effect/testing";
import { FileLock } from "../platform/file-lock";
import * as fsOps from "../platform/fs-ops";
import {
  EVENTS_FILE,
  KERNEL_PROTOCOL,
  OBSERVATIONS_ARCHIVE_DIR,
  OBSERVATIONS_FILE,
  canonicalPath,
} from "../storage/files";
import { authoredFiles, authoredRoots } from "./activation";
import { admitInteractionBatch } from "./interaction-batch";
import {
  appendObservations,
  clientInteractionRecords,
  expireObservations,
  keptInteractionEntries,
  readObservations,
} from "./observations";

const DAY_SECONDS = 24 * 60 * 60;
const DAY_MS = DAY_SECONDS * 1000;
const ROTATE_BYTES = 20 * 1024 * 1024;
const textDecoder = new TextDecoder();

const observation = (
  sequence: number,
  type = "keydown",
  fields: Record<string, unknown> = {},
): Record<string, unknown> => ({
  observed_at: "2099-01-01T00:00:00.000Z",
  sequence,
  monotonic_ms: sequence * 100,
  visibility: "visible",
  type,
  ...fields,
});

const ageFile = Effect.fnUntraced(function* (filePath: string, days: number) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* fs.makeDirectory(pathService.dirname(filePath), { recursive: true });
  yield* fs.writeFileString(filePath, pathService.basename(filePath));
  const stamp =
    Math.floor((yield* Clock.currentTimeMillis) / 1000) - days * DAY_SECONDS;
  yield* fs.utimes(filePath, stamp, stamp);
  return filePath;
});

const makeMinimalPage = Effect.fnUntraced(function* (pageDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* fs.makeDirectory(pageDir, { recursive: true });
  yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
  yield* fs.writeFileString(
    pathService.join(pageDir, "layer.json"),
    JSON.stringify({
      format: `leaf-layer/${KERNEL_PROTOCOL}`,
      packages: ["default"],
    }) + "\n",
  );
  yield* fs.writeFileString(
    pathService.join(pageDir, "index.html"),
    "<!doctype html><html><head><title>Obs</title></head><body><main><p>Hi</p></main></body></html>",
  );
  return yield* canonicalPath(pageDir);
});

describe("records/observation-log", () => {
  it.live("validates interaction batches once at entry and strips client ts", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-admit-" });
      const tab = "0".repeat(32);
      const valid = observation(1, "custom_observation", {
        detail: { nested: [1, "two"] },
        target: [{}],
        nodes: { custom: 1 },
      });

      for (const changed of [
        { observed_at: 42 },
        { observed_at: "2099-01-01T00:00:00Z" },
        { sequence: true },
        { monotonic_ms: "4" },
        { monotonic_ms: -1 },
        { visibility: "unknown" },
        { type: "Click" },
      ]) {
        assert.isTrue(
          Result.isFailure(
            admitInteractionBatch({ tab, entries: [{ ...valid, ...changed }] }),
          ),
          JSON.stringify(changed),
        );
      }

      for (const field of [
        "observed_at",
        "sequence",
        "monotonic_ms",
        "visibility",
        "type",
      ]) {
        const entry = { ...valid };
        delete entry[field];
        assert.isTrue(
          Result.isFailure(admitInteractionBatch({ tab, entries: [entry] })),
          `missing ${field}`,
        );
      }

      for (const batch of [
        { tab: "not-hex", entries: [valid] },
        { tab, entries: [] },
        { tab, entries: Array.from({ length: 101 }, () => valid) },
        { tab, entries: [valid], page: "/" },
      ]) {
        assert.isTrue(Result.isFailure(admitInteractionBatch(batch)));
      }

      assert.isTrue(Result.isSuccess(admitInteractionBatch({ tab, entries: [valid] })));

      const clientRows = clientInteractionRecords("good", "/", [
        { ...valid, ts: "1999-01-01T00:00:00Z" },
      ]);
      const [admitted] = yield* appendObservations(dir, clientRows);
      assert.notStrictEqual(admitted!["ts"], "1999-01-01T00:00:00Z");
      yield* appendObservations(dir, [admitted!]);
      assert.deepStrictEqual(yield* readObservations(dir, { tab: "good" }), [
        admitted,
      ] as ReadonlyArray<unknown>);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(BunServices.layer, FileLock.layer)),
    ),
  );

  it.live(
    "keeps only schema-declared fields unless full_trace = true, falling back on bad config",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-kept-" });
        const xdg = pathService.join(dir, "xdg");
        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ XDG_CONFIG_HOME: xdg }),
        );

        const entry = observation(1, "keydown", {
          target: ['input#plan[name="secret"]', "lf-options#secret", { tag: "div" }],
          nodes: [3, "secret", true],
          control: "button#secret",
          textBox: "secret",
          key: "s",
          code: "KeyS",
          modifiers: ["Shift", "secret"],
          pointer: { x: 4, y: 2.5, type: "secret", secret: 1 },
          error: { message: "secret" },
          files: [{ name: "secret.txt", size: 9 }],
          value: "secret",
          secret: 1,
        });

        const [filtered] = yield* keptInteractionEntries([entry]).pipe(
          Effect.provide(envLayer),
        );
        assert.deepStrictEqual(filtered, {
          ...observation(1, "keydown"),
          target: ["input", "lf-options"],
          nodes: [3],
          control: "button",
          modifiers: ["Shift"],
          pointer: { x: 4, y: 2.5 },
        });

        const [enter] = yield* keptInteractionEntries([
          observation(2, "keydown", { key: "Enter", repeat: false }),
        ]).pipe(Effect.provide(envLayer));
        assert.strictEqual(enter!["key"], "Enter");
        assert.strictEqual(enter!["repeat"], false);

        const cfgFile = pathService.join(xdg, "leaf", "config.toml");
        yield* fs.makeDirectory(pathService.dirname(cfgFile), { recursive: true });
        yield* fs.writeFileString(cfgFile, "full_trace = true\n");
        const [full] = yield* keptInteractionEntries([entry]).pipe(
          Effect.provide(envLayer),
        );
        assert.deepStrictEqual(full, entry);

        yield* fs.writeFileString(cfgFile, "full_trace = [\n");
        const [fallback] = yield* keptInteractionEntries([entry]).pipe(
          Effect.provide(envLayer),
        );
        assert.deepStrictEqual(fallback, filtered);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "rotates to gzip archives at 20 MiB and by UTC day, preserving mtime and authored inputs without losing rows",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-rot-" });

        // 1. Size-based rotation at the real 20 MiB threshold leaves authored inputs untouched.
        const pageDir = yield* makeMinimalPage(pathService.join(root, "size-page"));
        const roots = authoredRoots(pageDir, pathService);
        const beforeInputs = yield* authoredFiles(roots.source, roots.companions);
        const archiveDir = pathService.join(pageDir, OBSERVATIONS_ARCHIVE_DIR);

        const baseMs = DateTime.toEpochMillis(
          DateTime.makeUnsafe("2026-10-09T06:00:00Z"),
        );
        yield* Effect.gen(function* () {
          yield* TestClock.setTime(baseMs);
          yield* appendObservations(
            pageDir,
            clientInteractionRecords("tab", "/", [
              observation(1, "click", { pad: "x".repeat(ROTATE_BYTES) }),
            ]),
          );
          yield* TestClock.adjust(Duration.minutes(5));
          yield* appendObservations(pageDir, [
            { source: "cli", type: "leaf_command", ok: 1 },
          ]);
        }).pipe(Effect.provide(TestClock.layer()));

        const entries = (yield* fs.readDirectory(archiveDir)).sort();
        const gzFiles = entries.filter((n) => n.endsWith(".jsonl.gz"));
        assert.strictEqual(gzFiles.length, 1);
        assert.deepStrictEqual(
          entries.filter((n) => n.endsWith(".jsonl")),
          [],
        );
        const firstRaw = Bun.gunzipSync(
          (yield* fs.readFile(
            pathService.join(archiveDir, gzFiles[0]!),
          )) as Uint8Array<ArrayBuffer>,
        );
        assert.strictEqual(
          (JSON.parse(textDecoder.decode(firstRaw).trim()) as { sequence: number })
            .sequence,
          1,
        );
        const afterInputs = yield* authoredFiles(roots.source, roots.companions);
        assert.deepStrictEqual([...afterInputs.keys()], [...beforeInputs.keys()]);
        assert.deepStrictEqual(
          (yield* readObservations(pageDir)).map((r) => [r.type, r["sequence"]]),
          [
            ["click", 1],
            ["leaf_command", undefined],
          ],
        );

        // 2. A new UTC day starts a fresh trace file and preserves the archive's old mtime.
        const dayDir = pathService.join(root, "day-page");
        yield* fs.makeDirectory(dayDir);
        yield* appendObservations(
          dayDir,
          clientInteractionRecords("tab", "/", [observation(1)]),
        );
        const tracePath = pathService.join(dayDir, OBSERVATIONS_FILE);
        const oldSec =
          Math.floor((yield* Clock.currentTimeMillis) / 1000) - 3 * DAY_SECONDS;
        yield* fs.utimes(tracePath, oldSec, oldSec);

        yield* appendObservations(
          dayDir,
          clientInteractionRecords("tab", "/", [observation(2)]),
        );
        const dayArchives = yield* fs.readDirectory(
          pathService.join(dayDir, OBSERVATIONS_ARCHIVE_DIR),
        );
        assert.strictEqual(dayArchives.length, 1);
        const archiveStat = yield* fs.stat(
          pathService.join(dayDir, OBSERVATIONS_ARCHIVE_DIR, dayArchives[0]!),
        );
        assert.isTrue(Option.isSome(archiveStat.mtime));
        if (Option.isSome(archiveStat.mtime)) {
          assert.isBelow(
            Math.abs(archiveStat.mtime.value.getTime() / 1000 - oldSec),
            2,
          );
        }
        const liveLines = (yield* fs.readFileString(tracePath))
          .trim()
          .split("\n")
          .map((line) => (JSON.parse(line) as { sequence: number }).sequence);
        assert.deepStrictEqual(liveLines, [2]);
        assert.deepStrictEqual(
          (yield* readObservations(dayDir)).map((r) => r["sequence"]),
          [1, 2],
        );

        // 3. A filesystem clock on another day loses no row.
        const skewDir = pathService.join(root, "skew-page");
        yield* fs.makeDirectory(skewDir);
        const tomorrowMs = (yield* Clock.currentTimeMillis) + DAY_MS;
        yield* Effect.gen(function* () {
          yield* TestClock.setTime(tomorrowMs);
          for (const seq of [1, 2]) {
            yield* appendObservations(
              skewDir,
              clientInteractionRecords("tab", "/", [observation(seq)]),
            );
          }
        }).pipe(Effect.provide(TestClock.layer()));
        assert.deepStrictEqual(
          (yield* readObservations(skewDir)).map((r) => r["sequence"]),
          [1, 2],
        );
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(BunServices.layer, FileLock.layer)),
      ),
  );

  it.live("keeps what happened around the page past the trace that held it, once", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-keep-" });
      const spy = vi.spyOn(fsOps, "accountHomeDir").mockImplementation(() => root);
      yield* Effect.addFinalizer(() => Effect.sync(() => spy.mockRestore()));
      const pageDir = yield* makeMinimalPage(pathService.join(root, "page"));
      const row = (sequence: number, type: string) => ({
        ts: `2026-01-0${sequence}T00:00:00Z`,
        source: "server",
        sequence,
        type,
      });
      const jsonl = (...rows: ReadonlyArray<object>) =>
        rows.map((each) => `${JSON.stringify(each)}\n`).join("");
      const archive = pathService.join(
        pageDir,
        OBSERVATIONS_ARCHIVE_DIR,
        "20260101T000000Z-aaaaaaaa.jsonl.gz",
      );
      const live = pathService.join(pageDir, OBSERVATIONS_FILE);
      const rows = [row(1, "activity"), row(2, "request"), row(3, "on_screen")];
      yield* fs.makeDirectory(pathService.dirname(archive), { recursive: true });
      yield* fs.writeFile(archive, Bun.gzipSync(jsonl(rows[0]!, rows[1]!)));
      yield* fs.writeFileString(live, jsonl(rows[2]!));
      const old = DateTime.toDate(DateTime.subtract(yield* DateTime.now, { days: 15 }));
      for (const file of [archive, live]) yield* fs.utimes(file, old, old);

      const expire = expireObservations([pageDir]).pipe(
        Effect.provide(
          ConfigProvider.layer(ConfigProvider.fromEnvRecord({ XDG_CONFIG_HOME: root })),
        ),
      );
      // Each server's start expires every page's, and two can start together.
      for (const _ of [1, 2]) {
        yield* Effect.all([expire, expire], { concurrency: 2 });
        assert.isFalse(yield* fs.exists(archive));
        assert.isFalse(yield* fs.exists(live));
        assert.deepStrictEqual(yield* readObservations(pageDir), [rows[0]!, rows[2]!]);
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(BunServices.layer, FileLock.layer)),
    ),
  );

  it.live(
    "expires old traces only when neither environment nor account settings keep them, leaving non-trace and symlinked files alone",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-obs-exp-" });
        let fakeAccount = pathService.join(root, "account-base");
        const spy = vi
          .spyOn(fsOps, "accountHomeDir")
          .mockImplementation(() => fakeAccount);
        yield* Effect.addFinalizer(() => Effect.sync(() => spy.mockRestore()));

        // 1. Verify trace shapes deleted vs non-trace and symlinked files kept (once).
        const pageDir = yield* makeMinimalPage(pathService.join(root, "claimed"));
        const unserved = pathService.join(root, "state", "leaf", "pages", "unserved");
        const old: Array<string> = [];
        for (const dir of [pageDir, unserved]) {
          for (const rel of [
            OBSERVATIONS_FILE,
            `${OBSERVATIONS_ARCHIVE_DIR}/20260101T000000Z-aaaaaaaa.jsonl.gz`,
            `${OBSERVATIONS_ARCHIVE_DIR}/20260101T000000Z-bbbbbbbb.jsonl`,
            `${OBSERVATIONS_ARCHIVE_DIR}/.leaf-cccccccc.tmp`,
          ]) {
            old.push(yield* ageFile(pathService.join(dir, rel), 15));
          }
        }
        const archives = pathService.join(pageDir, OBSERVATIONS_ARCHIVE_DIR);
        const elsewhere = pathService.join(root, "elsewhere");
        yield* fs.makeDirectory(elsewhere);
        const linked = pathService.join(root, "state", "leaf", "pages", "linked");
        yield* fs.makeDirectory(linked, { recursive: true });
        yield* fs.symlink(
          elsewhere,
          pathService.join(linked, OBSERVATIONS_ARCHIVE_DIR),
        );
        const kept: Array<string> = [
          yield* ageFile(
            pathService.join(archives, "20260102T000000Z-dddddddd.jsonl.gz"),
            13,
          ),
          yield* ageFile(pathService.join(archives, "station-7.csv"), 400),
          yield* ageFile(pathService.join(archives, "notes.jsonl"), 400),
          yield* ageFile(pathService.join(pageDir, "notes.jsonl"), 400),
          yield* ageFile(
            pathService.join(root, "state", "leaf", OBSERVATIONS_FILE),
            400,
          ),
          yield* ageFile(
            pathService.join(elsewhere, "20260101T000000Z-aaaaaaaa.jsonl"),
            400,
          ),
        ];

        yield* expireObservations([pageDir, unserved, linked]).pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnvRecord({
                XDG_CONFIG_HOME: pathService.join(root, "xdg-base"),
              }),
            ),
          ),
        );
        assert.deepStrictEqual(yield* Effect.filter(old, (p) => fs.exists(p)), []);
        for (const p of kept) assert.isTrue(yield* fs.exists(p), `expected kept: ${p}`);

        // 2. All 10 settings states (8 stated/account configs + 2 dangling symlinks).
        const settingsCases: ReadonlyArray<{
          readonly label: string;
          readonly stated?: string;
          readonly account?: string;
          readonly dangling?: "file" | "directory";
          readonly deletes: boolean;
        }> = [
          { label: "neither config", deletes: true },
          {
            label: "false + other key",
            stated: "full_trace = false\n",
            account: 'host = "box"\n',
            deletes: true,
          },
          { label: "stated true", stated: "full_trace = true\n", deletes: false },
          { label: "account true", account: "full_trace = true\n", deletes: false },
          {
            label: "stated false, account true",
            stated: "full_trace = false\n",
            account: "full_trace = true\n",
            deletes: false,
          },
          { label: "stated bad toml", stated: "full_trace = [\n", deletes: false },
          { label: "stated non-bool", stated: 'full_trace = "true"\n', deletes: false },
          { label: "account bad toml", account: "full_trace = [\n", deletes: false },
          { label: "dangling config file", dangling: "file", deletes: false },
          { label: "dangling config dir", dangling: "directory", deletes: false },
        ];

        for (const [i, c] of settingsCases.entries()) {
          const caseRoot = pathService.join(root, `case-${i}`);
          const xdg = pathService.join(caseRoot, "xdg");
          fakeAccount = pathService.join(caseRoot, "account");
          const dir = pathService.join(caseRoot, "page");
          const trace = yield* ageFile(pathService.join(dir, OBSERVATIONS_FILE), 15);
          const statedCfg = pathService.join(xdg, "leaf", "config.toml");
          const accountCfg = pathService.join(
            fakeAccount,
            ".config",
            "leaf",
            "config.toml",
          );

          for (const [cfgPath, text] of [
            [statedCfg, c.stated],
            [accountCfg, c.account],
          ] as const) {
            if (text !== undefined) {
              yield* fs.makeDirectory(pathService.dirname(cfgPath), {
                recursive: true,
              });
              yield* fs.writeFileString(cfgPath, text);
            }
          }

          let linkTarget: string | undefined;
          if (c.dangling !== undefined) {
            linkTarget =
              c.dangling === "file" ? statedCfg : pathService.dirname(statedCfg);
            yield* fs.makeDirectory(pathService.dirname(linkTarget), {
              recursive: true,
            });
            yield* fs.symlink(pathService.join(caseRoot, "unmounted"), linkTarget);
          }

          const runExpire = expireObservations([dir]).pipe(
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnvRecord({ XDG_CONFIG_HOME: xdg }),
              ),
            ),
          );
          yield* runExpire;
          assert.strictEqual(yield* fs.exists(trace), !c.deletes, c.label);

          if (linkTarget !== undefined) {
            yield* fs.remove(linkTarget);
            yield* runExpire;
            assert.isFalse(
              yield* fs.exists(trace),
              `${c.label}: removed link must allow expiry`,
            );
          }
        }
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(BunServices.layer, FileLock.layer)),
      ),
  );
});
