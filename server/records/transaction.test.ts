/**
 * Locked `withPageTransaction` tests:
 * - Single-read semantics, cursor tracking (`acknowledged`, `unacknowledged`, `requiresAgentAttention`)
 * - Trailing-newline repair (valid JSON repaired on open vs torn fragment left untouched until append)
 * - Atomic `ftruncate` rollback on write/fsync failure
 * - `DuplicateEventIdError` rejection
 * - Explicit `sessionContext` persistence (stripped by `parseEvents`)
 * - `appendAdmitted` attempt idempotency & `AttemptConflictError`
 * - `appendAllAdmitted` all-or-nothing atomicity
 * - Expired deadline (`<= 0`) immediate `LockTimeoutError`
 * - Cross-process Bun <-> Python `flock(2)` concurrent append serialization
 */
import { describe, expect, test } from "vitest";
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Path } from "effect";
import { FileLock, LockTimeoutError } from "../platform/file-lock";
import { parseSourceDocument } from "../source/html";
import { EVENTS_FILE } from "../storage/files";
import { createMemoryPageView } from "./admission";
import {
  type EventRecord,
  acknowledged,
  jsonlLine,
  parseEvents,
  requiresAgentAttention,
  unacknowledged,
} from "./events";
import { AttemptConflictError, EventRefusedError } from "./findings";
import { DuplicateEventIdError, withPageTransaction } from "./transaction";

const REPO_ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const TEST_LAYER = Layer.mergeAll(BunServices.layer, FileLock.layer);

const runTest = <A, E>(
  eff: Effect.Effect<A, E, FileLock | FileSystem.FileSystem | Path.Path>,
): Promise<A> => Effect.runPromise(eff.pipe(Effect.provide(TEST_LAYER)));

const withTempPage = <A, E>(
  initialContent: string | Uint8Array,
  use: (pageDir: string) => Effect.Effect<A, E, FileLock | FileSystem.FileSystem | Path.Path>,
): Promise<A> =>
  runTest(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-tx-" });
        const bytes =
          typeof initialContent === "string"
            ? new TextEncoder().encode(initialContent)
            : initialContent;
        yield* fs.writeFile(path.join(dir, EVENTS_FILE), bytes);
        return yield* use(dir);
      }),
    ),
  );

const SIMPLE_VIEW = createMemoryPageView({
  document: parseSourceDocument("<main><p id='p1'>Hello</p></main>"),
  registry: {},
});

const NOW = "2026-12-24T12:00:00.000Z";

describe("cursor & attention helpers", () => {
  test("acknowledged, unacknowledged, and requiresAgentAttention", () => {
    const events: Array<EventRecord> = [
      { kind: "comment", id: "c1", seq: 1, attention: true },
      { kind: "ack", id: "a1", seq: 2, through: 1, attention: false },
      { kind: "seen", id: "s1", seq: 3, revision: 1, attention: false },
      { kind: "comment", id: "c2", seq: 4, attention: true },
      { kind: "ack", id: "a2", seq: 5, through: 2, attention: false },
    ];
    expect(acknowledged([])).toBe(0);
    expect(acknowledged(events)).toBe(2);
    expect(requiresAgentAttention(events[0]!)).toBe(true);
    expect(requiresAgentAttention(events[2]!)).toBe(false);
    expect(unacknowledged(events, 2).map((e) => e["id"])).toEqual(["c2"]);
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
        expect(seen[0]!["id"]).toBe("c1");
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

        // Opening read-only does NOT modify the torn fragment on disk.
        const readOnlyEvents = yield* withPageTransaction(pageDir, {}, (tx) =>
          Effect.succeed(tx.events),
        );
        expect(readOnlyEvents.map((e) => e["id"])).toEqual(["c1"]);
        expect(yield* fs.readFileString(path.join(pageDir, EVENTS_FILE))).toBe(
          `${line1}\n${torn}`,
        );

        // Appending under the lock terminates the torn line before writing line 3.
        const appended = yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendRecords([
            {
              kind: "comment",
              id: "c2",
              ts: NOW,
              author: "user",
              revision: 1,
              text: "Second",
              attention: true,
              seq: 0,
            },
          ]),
        );
        expect(appended).toHaveLength(1);
        expect(appended[0]!.seq).toBe(3);

        const raw = yield* fs.readFile(path.join(pageDir, EVENTS_FILE));
        const parsed = parseEvents(raw);
        expect(parsed.map((e) => [e["id"], e.seq])).toEqual([
          ["c1", 1],
          ["c2", 3],
        ]);
      }),
    );
  });

  test("rolls back partial write via ftruncate when fsync fails", async () => {
    const line1 = `${jsonlLine({ kind: "comment", id: "c1", ts: NOW, author: "user", revision: 1, text: "Kept", attention: true })}\n`;
    await withTempPage(line1, (pageDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const exit = yield* Effect.exit(
          withPageTransaction(
            pageDir,
            {
              atomicAppendIo: {
                fsyncSync: () => {
                  throw new Error("simulated EIO on fsync");
                },
              },
            },
            (tx) =>
              tx.appendRecords([
                {
                  kind: "comment",
                  id: "c2",
                  ts: NOW,
                  author: "user",
                  revision: 1,
                  text: "Rolled back",
                  attention: true,
                  seq: 0,
                },
              ]),
          ),
        );
        expect(exit._tag).toBe("Failure");

        const rawAfter = yield* fs.readFileString(path.join(pageDir, EVENTS_FILE));
        expect(rawAfter).toBe(line1);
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
              {
                kind: "comment",
                id: "dup1",
                ts: NOW,
                author: "user",
                revision: 1,
                text: "Duplicate",
                attention: true,
                seq: 0,
              },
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
              record["session"] === "sess-1"
                ? { harness: "claude", turn: "t-1", provider: true }
                : null,
          },
          (tx) =>
            tx.appendRecords([
              {
                kind: "handover",
                id: "h1",
                ts: NOW,
                author: "agent",
                session: "sess-1",
                attention: false,
                seq: 0,
              },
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

        const readBack = parseEvents(new TextEncoder().encode(rawText));
        expect(readBack[0]!["context"]).toBeUndefined();
        expect(readBack[0]!.seq).toBe(1);
      }),
    );
  });

  test("appendAdmitted handles attempt idempotency and AttemptConflictError", async () => {
    await withTempPage("", (pageDir) =>
      withPageTransaction(
        pageDir,
        { now: Effect.succeed(NOW) },
        (tx) =>
          Effect.gen(function* () {
            const first = yield* tx.appendAdmitted(
              {
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Hello",
                attempt: "attempt-000000000001",
              },
              { view: SIMPLE_VIEW, checkLayer: false },
            );
            expect(first.appended).toBe(true);
            expect(first.record.seq).toBe(1);

            const retry = yield* tx.appendAdmitted(
              {
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Hello",
                attempt: "attempt-000000000001",
              },
              { view: SIMPLE_VIEW, checkLayer: false },
            );
            expect(retry.appended).toBe(false);
            expect(retry.record["id"]).toBe(first.record["id"]);
            expect(tx.events).toHaveLength(1);

            const conflict = yield* Effect.flip(
              tx.appendAdmitted(
                {
                  kind: "comment",
                  author: "user",
                  revision: 1,
                  text: "Different words",
                  attempt: "attempt-000000000001",
                },
                { view: SIMPLE_VIEW, checkLayer: false },
              ),
            );
            expect(conflict).toBeInstanceOf(AttemptConflictError);
            expect((conflict as AttemptConflictError).typedFinding.code).toBe(
              "attempt-conflict",
            );
            expect(tx.events).toHaveLength(1);
          }),
      ),
    );
  });

  test("appendAllAdmitted is all-or-nothing on refusal", async () => {
    await withTempPage("", (pageDir) =>
      withPageTransaction(
        pageDir,
        { now: Effect.succeed(NOW) },
        (tx) =>
          Effect.gen(function* () {
            const err = yield* Effect.flip(
              tx.appendAllAdmitted(
                [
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
                ],
                { view: SIMPLE_VIEW, checkLayer: false },
              ),
            );
            expect(err).toBeInstanceOf(EventRefusedError);
            expect((err as EventRefusedError).typedFinding.code).toBe(
              "unknown-parent",
            );
            expect(tx.events).toHaveLength(0);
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
          ["uv", "run", "--frozen", "python", "-c", pythonWriter, pageDir, String(COUNT)],
          { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" },
        );

        // Concurrently append COUNT events from Bun under `withPageTransaction`
        for (let i = 0; i < COUNT; i++) {
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendRecords([
              {
                kind: "comment",
                id: `ts-${String(i).padStart(4, "0")}`,
                ts: NOW,
                author: "user",
                revision: 1,
                text: `from bun ${i}`,
                attention: true,
                seq: 0,
              },
            ]),
          );
        }

        const [pyStderr, pyExit] = yield* Effect.promise(() =>
          Promise.all([new Response(pyProc.stderr).text(), pyProc.exited]),
        );
        if (pyExit !== 0) {
          throw new Error(`Python concurrent writer failed (${pyExit}): ${pyStderr}`);
        }

        // Verify raw file has exact 2 * COUNT valid JSONL lines and contiguous seq 1..2N
        const rawBytes = yield* fs.readFile(path.join(pageDir, EVENTS_FILE));
        const rawLines = new TextDecoder().decode(rawBytes).trimEnd().split("\n");
        expect(rawLines).toHaveLength(COUNT * 2);

        const tsEvents = parseEvents(rawBytes);
        expect(tsEvents).toHaveLength(COUNT * 2);
        expect(tsEvents.map((e) => e.seq)).toEqual(
          Array.from({ length: COUNT * 2 }, (_, idx) => idx + 1),
        );

        const ids = new Set(tsEvents.map((e) => String(e["id"])));
        expect(ids.size).toBe(COUNT * 2);
        for (let i = 0; i < COUNT; i++) {
          expect(ids.has(`py-${String(i).padStart(4, "0")}`)).toBe(true);
          expect(ids.has(`ts-${String(i).padStart(4, "0")}`)).toBe(true);
        }

        // Also confirm Python `read_events` sees the exact same 2N events!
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
        expect(JSON.parse(pyReadOut)).toEqual(
          tsEvents.map((e) => [e["id"], e.seq]),
        );
      }),
    );
  }, 30_000);
});
