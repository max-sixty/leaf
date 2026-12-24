/**
 * Locked `withPageTransaction` & `appendFdAtomic` tests:
 * - Cursor tracking (`acknowledged`, `unacknowledged`, `requiresAgentAttention`)
 * - Trailing-newline repair (valid JSON repaired on open vs torn fragment left untouched until append)
 * - Direct `appendFdAtomic` rollback on fsync failure AND error propagation when `ftruncate` fails
 * - `DuplicateEventIdError` rejection
 * - Explicit `sessionContext` persistence (stripped by `parseEvents`)
 * - Hold A: `appendAdmitted` refuses protocol-90 (`foreign-layer`) and protocol-92 (`newer-layer`) pages
 * - Hold B: commenting on r2 succeeds when r1's manifest is deleted; attempt retry returns without loading revisions
 * - `appendAdmitted` attempt idempotency & `attempt-conflict`, `appendAllAdmitted` all-or-nothing atomicity
 * - Expired deadline (`<= 0`) immediate `LockTimeoutError`
 * - Cross-process Bun <-> Python `flock(2)` concurrent append serialization
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect, test } from "vitest";
import { FileLock, LockTimeoutError } from "../platform/file-lock";
import { appendFdAtomic } from "../platform/fs-ops";
import { canonicalJsonBytes, sha256Digest } from "../source/html";
import { KERNEL_PROTOCOL } from "../source/registry";
import { EVENTS_FILE, REVISIONS_DIR } from "../storage/files";
import { sha256Hex } from "../storage/state-home";
import {
  type EventRecord,
  acknowledged,
  jsonlLine,
  parseEvents,
  requiresAgentAttention,
  unacknowledged,
} from "./events";
import { EventRefusedError } from "./findings";
import { DuplicateEventIdError, withPageTransaction } from "./transaction";

const REPO_ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const TEST_LAYER = Layer.mergeAll(BunServices.layer, FileLock.layer);
const NOW = "2026-12-24T12:00:00.000Z";
const utf8Encoder = new TextEncoder();

const ev = (record: Record<string, unknown>): EventRecord =>
  ({ ts: NOW, author: "user", attention: false, ...record }) as unknown as EventRecord;

const runTest = <A, E>(
  eff: Effect.Effect<A, E, FileLock | FileSystem.FileSystem | Path.Path>,
): Promise<A> => Effect.runPromise(eff.pipe(Effect.provide(TEST_LAYER)));

const withTempPage = <A, E>(
  initialContent: string | Uint8Array,
  use: (
    pageDir: string,
  ) => Effect.Effect<A, E, FileLock | FileSystem.FileSystem | Path.Path>,
): Promise<A> =>
  runTest(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-tx-" });
        const bytes =
          typeof initialContent === "string"
            ? utf8Encoder.encode(initialContent)
            : initialContent;
        yield* fs.writeFile(path.join(dir, EVENTS_FILE), bytes);
        return yield* use(dir);
      }),
    ),
  );

/** Create a real initialized page directory with stored revisions under `revisions/`. */
const writeStoredRevision = Effect.fnUntraced(function* (
  pageDir: string,
  revision: number,
  html: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const revDir = path.join(pageDir, REVISIONS_DIR);
  yield* fs.makeDirectory(revDir, { recursive: true });

  const htmlBytes = utf8Encoder.encode(html);
  const htmlDigest = sha256Digest(htmlBytes);
  yield* fs.writeFile(path.join(revDir, `${sha256Hex(htmlBytes)}.html`), htmlBytes);

  const manifestBytes = canonicalJsonBytes({
    html: htmlDigest,
    layer: { packages: ["default"] },
    resources: {},
  });
  const manifestHash = sha256Hex(manifestBytes).slice(0, 16);
  const manifestPath = path.join(revDir, `${manifestHash}.json`);
  yield* fs.writeFile(manifestPath, manifestBytes);

  const activation = `r${revision}-${manifestHash}`;
  return {
    manifestPath,
    activation,
    event: {
      kind: "activation",
      id: `act0000${revision}`,
      ts: NOW,
      author: "page",
      revision,
      activation,
      attention: false,
    },
  };
});

const withInitializedPage = <A, E>(
  revisions: ReadonlyArray<{ readonly revision: number; readonly html: string }>,
  options: { readonly protocol?: number },
  use: (
    pageDir: string,
    stored: ReadonlyArray<{
      readonly manifestPath: string;
      readonly activation: string;
    }>,
  ) => Effect.Effect<A, E, FileLock | FileSystem.FileSystem | Path.Path>,
): Promise<A> =>
  runTest(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-init-" });
        yield* fs.writeFileString(
          path.join(dir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${options.protocol ?? KERNEL_PROTOCOL}`,
            packages: ["default"],
          }),
        );
        const stored: Array<{
          readonly manifestPath: string;
          readonly activation: string;
        }> = [];
        const lines: Array<string> = [];
        for (const spec of revisions) {
          const written = yield* writeStoredRevision(dir, spec.revision, spec.html);
          stored.push({
            manifestPath: written.manifestPath,
            activation: written.activation,
          });
          lines.push(`${jsonlLine(written.event)}\n`);
        }
        yield* fs.writeFileString(path.join(dir, EVENTS_FILE), lines.join(""));
        return yield* use(dir, stored);
      }),
    ),
  );

describe("cursor & attention helpers", () => {
  test("acknowledged, unacknowledged, and requiresAgentAttention", () => {
    const events: Array<EventRecord> = [
      ev({
        kind: "comment",
        id: "c1",
        seq: 1,
        revision: 1,
        text: "a",
        attention: true,
      }),
      ev({
        kind: "ack",
        id: "a1",
        seq: 2,
        author: "page",
        through: 1,
        attention: false,
      }),
      ev({ kind: "seen", id: "s1", seq: 3, revision: 1, attention: false }),
      ev({
        kind: "comment",
        id: "c2",
        seq: 4,
        revision: 1,
        text: "b",
        attention: true,
      }),
      ev({
        kind: "ack",
        id: "a2",
        seq: 5,
        author: "page",
        through: 2,
        attention: false,
      }),
    ];
    expect(acknowledged([])).toBe(0);
    expect(acknowledged(events)).toBe(2);
    expect(requiresAgentAttention(events[0]!)).toBe(true);
    expect(requiresAgentAttention(events[2]!)).toBe(false);
    expect(unacknowledged(events, 2).map((e) => e.id)).toEqual(["c2"]);
  });
});

describe("appendFdAtomic", () => {
  test("rolls back partial write via ftruncate when fsync fails, and propagates ftruncate failure", async () => {
    const initial = `${jsonlLine({ kind: "comment", id: "c1", ts: NOW, author: "user", revision: 1, text: "Kept", attention: true })}\n`;
    const initialBytes = utf8Encoder.encode(initial);
    const extra = utf8Encoder.encode('{"kind":"comment","id":"c2"}\n');

    await withTempPage(initial, (pageDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const fileLock = yield* FileLock;
        const eventsPath = path.join(pageDir, EVENTS_FILE);

        // 1. fsync failure rolls back via ftruncate
        const rollbackExit = yield* Effect.exit(
          fileLock.withLock(
            eventsPath,
            (lock) =>
              appendFdAtomic(lock.fd, extra, initialBytes.byteLength, {
                fsyncSync: () => {
                  throw new Error("simulated EIO on fsync");
                },
              }),
            { openExisting: true },
          ),
        );
        expect(rollbackExit._tag).toBe("Failure");
        expect(yield* fs.readFileString(eventsPath)).toBe(initial);

        // 2. ftruncate failure during rollback is NOT swallowed — surfaces the rollback error
        const rollbackErr = yield* Effect.flip(
          fileLock.withLock(
            eventsPath,
            (lock) =>
              appendFdAtomic(lock.fd, extra, initialBytes.byteLength, {
                fsyncSync: () => {
                  throw new Error("simulated EIO on fsync");
                },
                ftruncateSync: () => {
                  throw new Error("simulated EIO on ftruncate rollback");
                },
              }),
            { openExisting: true },
          ),
        );
        expect(String(rollbackErr.cause)).toContain("ftruncate rollback");
      }),
    );
  });
});

describe("withPageTransaction", () => {
  test("repairs a valid trailing JSON record missing its newline on open", async () => {
    const line1 = jsonlLine({
      kind: "comment",
      id: "c1",
      ts: NOW,
      author: "user",
      revision: 1,
      text: "First",
      attention: true,
    });
    await withTempPage(line1, (pageDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const seen = yield* withPageTransaction(pageDir, {}, (tx) =>
          Effect.succeed(tx.events),
        );
        expect(seen).toHaveLength(1);
        expect(seen[0]!.id).toBe("c1");
        expect(seen[0]!.seq).toBe(1);

        const rawAfter = yield* fs.readFileString(path.join(pageDir, EVENTS_FILE));
        expect(rawAfter).toBe(`${line1}\n`);
      }),
    );
  });

  test("leaves a torn non-JSON fragment untouched on open and separates it cleanly on append", async () => {
    const line1 = jsonlLine({
      kind: "comment",
      id: "c1",
      ts: NOW,
      author: "user",
      revision: 1,
      text: "First",
      attention: true,
    });
    const torn = '{"kind":"comment","id":"broken';
    await withTempPage(`${line1}\n${torn}`, (pageDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const readOnlyEvents = yield* withPageTransaction(pageDir, {}, (tx) =>
          Effect.succeed(tx.events),
        );
        expect(readOnlyEvents.map((e) => e.id)).toEqual(["c1"]);
        expect(yield* fs.readFileString(path.join(pageDir, EVENTS_FILE))).toBe(
          `${line1}\n${torn}`,
        );

        const appended = yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendRecords([
            ev({
              kind: "comment",
              id: "c2",
              revision: 1,
              text: "Second",
              attention: true,
              seq: 0,
            }),
          ]),
        );
        expect(appended).toHaveLength(1);
        expect(appended[0]!.seq).toBe(3);

        const raw = yield* fs.readFile(path.join(pageDir, EVENTS_FILE));
        const parsed = parseEvents(raw);
        expect(parsed.map((e) => [e.id, e.seq])).toEqual([
          ["c1", 1],
          ["c2", 3],
        ]);
      }),
    );
  });

  test("rejects duplicate event ids cleanly", async () => {
    const line1 = `${jsonlLine({ kind: "comment", id: "dup1", ts: NOW, author: "user", revision: 1, text: "Original", attention: true })}\n`;
    await withTempPage(line1, (pageDir) =>
      Effect.gen(function* () {
        const err = yield* Effect.flip(
          withPageTransaction(pageDir, {}, (tx) =>
            tx.appendRecords([
              ev({
                kind: "comment",
                id: "dup1",
                revision: 1,
                text: "Duplicate",
                attention: true,
                seq: 0,
              }),
            ]),
          ),
        );
        expect(err).toBeInstanceOf(DuplicateEventIdError);
        expect((err as DuplicateEventIdError).ids).toEqual(["dup1"]);
      }),
    );
  });

  test("persists explicit sessionContext in JSONL while parseEvents strips it", async () => {
    await withTempPage("", (pageDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const appended = yield* withPageTransaction(
          pageDir,
          {
            sessionContext: (record) =>
              record.session === "sess-1"
                ? { harness: "claude", turn: "t-1", provider: true }
                : null,
          },
          (tx) =>
            tx.appendRecords([
              ev({
                kind: "handover",
                id: "h1",
                author: "agent",
                session: "sess-1",
                seq: 0,
              }),
            ]),
        );
        expect(appended[0]!.seq).toBe(1);
        expect(appended[0]!["context"]).toBeUndefined();

        const rawText = yield* fs.readFileString(path.join(pageDir, EVENTS_FILE));
        const stored = JSON.parse(rawText.trim()) as Record<string, unknown>;
        expect(stored["seq"]).toBeUndefined();
        expect(stored["context"]).toEqual({
          harness: "claude",
          turn: "t-1",
          provider: true,
        });

        const readBack = parseEvents(utf8Encoder.encode(rawText));
        expect(readBack[0]!["context"]).toBeUndefined();
        expect(readBack[0]!.seq).toBe(1);
      }),
    );
  });

  test("Hold A: appendAdmitted refuses foreign-layer (protocol-90) and newer-layer (protocol-92) pages", async () => {
    for (const [protocol, expectedCode] of [
      [KERNEL_PROTOCOL - 1, "foreign-layer"],
      [KERNEL_PROTOCOL + 1, "newer-layer"],
    ] as const) {
      await withInitializedPage(
        [{ revision: 1, html: "<main><p id='p1'>Hello</p></main>" }],
        { protocol },
        (pageDir) =>
          withPageTransaction(pageDir, { now: Effect.succeed(NOW) }, (tx) =>
            Effect.gen(function* () {
              const err = yield* Effect.flip(
                tx.appendAdmitted({
                  kind: "comment",
                  author: "user",
                  revision: 1,
                  text: "Should refuse on incompatible layer",
                }),
              );
              expect(err).toBeInstanceOf(EventRefusedError);
              expect((err as EventRefusedError).finding.code).toBe(expectedCode);
              expect(tx.events).toHaveLength(1);
            }),
          ),
      );
    }
  });

  test("Hold B: commenting on r2 succeeds with r1 manifest deleted, and retry returns without loading revisions", async () => {
    await withInitializedPage(
      [
        { revision: 1, html: "<main><p id='p1'>Rev 1</p></main>" },
        { revision: 2, html: "<main><p id='p2'>Rev 2</p></main>" },
      ],
      {},
      (pageDir, stored) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;

          // Delete r1's manifest before commenting on r2
          yield* fs.remove(stored[0]!.manifestPath, { force: true });

          const first = yield* withPageTransaction(
            pageDir,
            { now: Effect.succeed(NOW) },
            (tx) =>
              tx.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 2,
                text: "Hello r2",
                attempt: "attempt-000000000001",
              }),
          );
          expect(first.appended).toBe(true);
          expect(first.record.seq).toBe(3);

          // Now delete r2's manifest too — attempt retry MUST succeed without loading ANY revision!
          yield* fs.remove(stored[1]!.manifestPath, { force: true });

          yield* withPageTransaction(pageDir, { now: Effect.succeed(NOW) }, (tx) =>
            Effect.gen(function* () {
              const retry = yield* tx.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 2,
                text: "Hello r2",
                attempt: "attempt-000000000001",
              });
              expect(retry.appended).toBe(false);
              expect(retry.record.id).toBe(first.record.id);
              expect(tx.events).toHaveLength(3);

              const conflict = yield* Effect.flip(
                tx.appendAdmitted({
                  kind: "comment",
                  author: "user",
                  revision: 2,
                  text: "Different words",
                  attempt: "attempt-000000000001",
                }),
              );
              expect(conflict).toBeInstanceOf(EventRefusedError);
              expect((conflict as EventRefusedError).finding.code).toBe(
                "attempt-conflict",
              );
              expect(tx.events).toHaveLength(3);
            }),
          );
        }),
    );
  });

  test("appendAllAdmitted is all-or-nothing on refusal", async () => {
    await withInitializedPage(
      [{ revision: 1, html: "<main><p id='p1'>Hello</p></main>" }],
      {},
      (pageDir) =>
        withPageTransaction(pageDir, { now: Effect.succeed(NOW) }, (tx) =>
          Effect.gen(function* () {
            const err = yield* Effect.flip(
              tx.appendAllAdmitted([
                {
                  kind: "comment",
                  id: "c-good",
                  author: "user",
                  revision: 1,
                  text: "Valid first event",
                },
                {
                  kind: "reply",
                  author: "user",
                  revision: 1,
                  parent: "no-such-parent",
                  text: "Refused second event",
                },
              ]),
            );
            expect(err).toBeInstanceOf(EventRefusedError);
            expect((err as EventRefusedError).finding.code).toBe("unknown-parent");
            expect(tx.events).toHaveLength(1);
          }),
        ),
    );
  });

  test("fails immediately with LockTimeoutError when deadline <= 0", async () => {
    await withTempPage("", (pageDir) =>
      Effect.gen(function* () {
        const err = yield* Effect.flip(
          withPageTransaction(pageDir, { deadline: "0 millis" }, () =>
            Effect.succeed("unreachable"),
          ),
        );
        expect(err).toBeInstanceOf(LockTimeoutError);
      }),
    );
  });

  test("cross-process Bun <-> Python flock(2) concurrent appends stay serialized and lossless", async () => {
    const COUNT = 25;
    await withTempPage("", (pageDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const pythonWriter = `
import sys
from pathlib import Path
from leaf.records.transaction import PageTransaction

page_dir = Path(sys.argv[1])
count = int(sys.argv[2])
for i in range(count):
    with PageTransaction(page_dir) as tx:
        tx._append_records([{
            "kind": "comment",
            "id": f"py-{i:04d}",
            "ts": "2026-12-24T12:00:00.000Z",
            "author": "user",
            "revision": 1,
            "text": f"from python {i}",
            "attention": True,
        }])
`;

        const pyProc = Bun.spawn(
          [
            "uv",
            "run",
            "--frozen",
            "python",
            "-c",
            pythonWriter,
            pageDir,
            String(COUNT),
          ],
          { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" },
        );

        for (let i = 0; i < COUNT; i++) {
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendRecords([
              ev({
                kind: "comment",
                id: `ts-${String(i).padStart(4, "0")}`,
                revision: 1,
                text: `from bun ${i}`,
                attention: true,
                seq: 0,
              }),
            ]),
          );
        }

        const [pyStderr, pyExit] = yield* Effect.promise(() =>
          Promise.all([new Response(pyProc.stderr).text(), pyProc.exited]),
        );
        if (pyExit !== 0) {
          throw new Error(`Python concurrent writer failed (${pyExit}): ${pyStderr}`);
        }

        const rawBytes = yield* fs.readFile(path.join(pageDir, EVENTS_FILE));
        const rawLines = new TextDecoder().decode(rawBytes).trimEnd().split("\n");
        expect(rawLines).toHaveLength(COUNT * 2);

        const tsEvents = parseEvents(rawBytes);
        expect(tsEvents).toHaveLength(COUNT * 2);
        expect(tsEvents.map((e) => e.seq)).toEqual(
          Array.from({ length: COUNT * 2 }, (_, idx) => idx + 1),
        );

        const ids = new Set(tsEvents.map((e) => e.id));
        expect(ids.size).toBe(COUNT * 2);
        for (let i = 0; i < COUNT; i++) {
          expect(ids.has(`py-${String(i).padStart(4, "0")}`)).toBe(true);
          expect(ids.has(`ts-${String(i).padStart(4, "0")}`)).toBe(true);
        }

        const verifyProc = Bun.spawn(
          [
            "uv",
            "run",
            "--frozen",
            "python",
            "-c",
            "import json, sys; from pathlib import Path; from leaf.base.event_reader import read_events; print(json.dumps([[e['id'], e['seq']] for e in read_events(Path(sys.argv[1]))]))",
            pageDir,
          ],
          { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" },
        );
        const [pyReadOut, pyReadExit] = yield* Effect.promise(() =>
          Promise.all([new Response(verifyProc.stdout).text(), verifyProc.exited]),
        );
        expect(pyReadExit).toBe(0);
        expect(JSON.parse(pyReadOut)).toEqual(tsEvents.map((e) => [e.id, e.seq]));
      }),
    );
  }, 30_000);
});
