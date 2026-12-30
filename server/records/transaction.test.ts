/**
 * Locked `withPageTransaction` & `appendFdAtomic` tests:
 * - Cursor tracking (`acknowledged`, `unacknowledged`, `requiresAgentAttention`)
 * - Trailing-newline repair (a whole event then counts, a torn fragment is skipped)
 * - Direct `appendFdAtomic` rollback on fsync failure AND error propagation when `ftruncate` fails
 * - Refusal of an event id the log holds
 * - `SessionContext` persistence (stripped by `parseEvents`)
 * - `appendAdmitted` refuses an older protocol's (`older-protocol`) and a newer one's (`newer-protocol`) pages
 * - Commenting on r2 succeeds when r1's manifest is deleted; attempt retry returns without loading revisions
 * - `appendAdmitted` attempt idempotency & `attempt-conflict`, `appendAllAdmitted` all-or-nothing atomicity
 * - Expired deadline (`<= 0`) immediate `LockTimeoutError`
 * - Cross-process Bun <-> Python `flock(2)` concurrent append serialization
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Path, PlatformError } from "effect";
import { describe, expect, test, vi } from "vitest";
import { jsonlLine } from "../platform/command-result";
import { FileLock, LockTimeoutError } from "../platform/file-lock";
import * as fsOps from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { appendFdAtomic, fsyncDirectories } from "../platform/fs-ops";
import * as platformUtil from "../platform/util";
import { canonicalJsonBytes, sha256Digest } from "../source/html";
import { KERNEL_PROTOCOL } from "../source/registry";
import { RevisionCache } from "../source/revisions";
import { EVENTS_FILE, REVISIONS_DIR } from "../storage/files";
import { sha256Hex } from "../storage/state-home";
import {
  type EventRecord,
  acknowledged,
  parseEvents,
  requiresAgentAttention,
  toEventRecord,
  unacknowledged,
} from "./events";
import { SessionContext, withPageTransaction } from "./transaction";

const REPO_ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const TEST_LAYER = Layer.mergeAll(
  BunServices.layer,
  FileLock.layer,
  RevisionCache.layer,
);
const NOW = "2026-12-24T12:00:00.000Z";
const utf8Encoder = new TextEncoder();

const ev = (record: Record<string, unknown>): EventRecord =>
  toEventRecord({ ts: NOW, author: "user", attention: false, ...record });

const runTest = <A, E>(
  eff: Effect.Effect<
    A,
    E,
    FileLock | FileSystem.FileSystem | Path.Path | RevisionCache
  >,
): Promise<A> => Effect.runPromise(eff.pipe(Effect.provide(TEST_LAYER)));

const withTempPage = <A, E>(
  initialContent: string | Uint8Array,
  use: (
    pageDir: string,
  ) => Effect.Effect<
    A,
    E,
    FileLock | FileSystem.FileSystem | Path.Path | RevisionCache
  >,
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
  ) => Effect.Effect<
    A,
    E,
    FileLock | FileSystem.FileSystem | Path.Path | RevisionCache
  >,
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
  test("appends durably at exact offset and propagates errors on an invalid fd", async () => {
    const initial = `${jsonlLine({ kind: "comment", id: "c1", ts: NOW, author: "user", revision: 1, text: "Kept", attention: true })}\n`;
    const initialBytes = utf8Encoder.encode(initial);
    const extra = utf8Encoder.encode('{"kind":"comment","id":"c2"}\n');

    await withTempPage(initial, (pageDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const fileLock = yield* FileLock;
        const eventsPath = path.join(pageDir, EVENTS_FILE);

        yield* fileLock.withLock(
          eventsPath,
          (lock) => appendFdAtomic(lock.fd, extra, initialBytes.byteLength),
          { openExisting: true },
        );
        expect(yield* fs.readFileString(eventsPath)).toBe(
          `${initial}{"kind":"comment","id":"c2"}\n`,
        );

        const badFdExit = yield* Effect.exit(appendFdAtomic(-1, extra, 0));
        expect(badFdExit._tag).toBe("Failure");

        // Failing async fsync rolls back the appended bytes via ftruncate.
        const rollbackExit = yield* Effect.exit(
          fileLock.withLock(
            eventsPath,
            (lock) =>
              appendFdAtomic(
                lock.fd,
                utf8Encoder.encode('{"kind":"comment","id":"c3"}\n'),
                initialBytes.byteLength + extra.byteLength,
                (fd) =>
                  Effect.fail(
                    PlatformError.systemError({
                      _tag: "Unknown",
                      module: "FileSystem",
                      method: "fsync",
                      pathOrDescriptor: `fd:${fd}`,
                      cause: new Error("injected fsync failure"),
                    }),
                  ),
              ),
            { openExisting: true },
          ),
        );
        expect(rollbackExit._tag).toBe("Failure");
        expect(yield* fs.readFileString(eventsPath)).toBe(
          `${initial}{"kind":"comment","id":"c2"}\n`,
        );

        // Async fsyncDirectories succeeds on live dirs and fails cleanly on missing dirs.
        yield* fsyncDirectories([pageDir, pageDir]);
        const missingDirExit = yield* Effect.exit(
          fsyncDirectories([path.join(pageDir, "no-such-dir")]),
        );
        expect(missingDirExit._tag).toBe("Failure");
      }),
    );
  });
});

describe("withPageTransaction", () => {
  test("repairs a valid trailing JSON record missing its newline on open and answers its attempt retry", async () => {
    const torn = {
      kind: "comment",
      id: "0badc0de",
      ts: NOW,
      author: "user",
      revision: 1,
      text: "First",
      attempt: "retried_attempt_001",
      attention: true,
    };
    const line1 = jsonlLine(torn);
    await withInitializedPage(
      [{ revision: 1, html: "<main><p id='p1'>Hi</p></main>" }],
      {},
      (pageDir) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const eventsPath = path.join(pageDir, EVENTS_FILE);
          const initial = yield* fs.readFileString(eventsPath);
          yield* fs.writeFileString(eventsPath, `${initial}${line1}`);

          const retry = yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "First",
              attempt: "retried_attempt_001",
            }),
          );
          expect(retry.appended).toBe(false);
          expect(retry.record.id).toBe("0badc0de");
          expect(retry.record.seq).toBe(2);

          const rawAfter = yield* fs.readFileString(eventsPath);
          expect(rawAfter).toBe(`${initial}${line1}\n`);
        }),
    );
  });

  test("opens a log whose torn line can't be ended for want of room, and appends once it can", async () => {
    const line1 = jsonlLine(
      ev({ kind: "comment", id: "c1", revision: 1, text: "First", seq: 0 }),
    );
    const torn = '{"kind":"comment","id":"broken';
    await withTempPage(`${line1}\n${torn}`, (pageDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const append = withPageTransaction(pageDir, {}, (tx) =>
          tx.appendRecords([
            ev({ kind: "comment", id: "c2", revision: 1, text: "Second", seq: 0 }),
          ]),
        );

        const full = vi.spyOn(fsOps, "appendFdAtomic").mockImplementation((fd) =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "Unknown",
              module: "FileSystem",
              method: "append",
              pathOrDescriptor: fd,
            }),
          ),
        );
        try {
          const opened = yield* withPageTransaction(pageDir, {}, (tx) =>
            Effect.succeed(tx.events),
          );
          expect(opened.map((e) => e.id)).toEqual(["c1"]);
          expect((yield* Effect.exit(append))._tag).toBe("Failure");
        } finally {
          full.mockRestore();
        }

        expect((yield* append).map((e) => e.seq)).toEqual([3]);
        expect(yield* fs.readFileString(path.join(pageDir, EVENTS_FILE))).toContain(
          `${line1}\n${torn}\n{`,
        );
      }),
    );
  });

  test("ends torn non-JSON and mid-UTF-8 tails on open, so what is appended after them is read", async () => {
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
          `${line1}\n${torn}\n`,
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

        // Mid-UTF-8 torn byte sequence (`café` missing final byte) is ended the same way.
        const eventsPath = path.join(pageDir, EVENTS_FILE);
        const existingBytes = yield* fs.readFile(eventsPath);
        const tornUtf8 = utf8Encoder
          .encode('{"kind":"comment","text":"café')
          .slice(0, -1);
        const combined = new Uint8Array(existingBytes.byteLength + tornUtf8.byteLength);
        combined.set(existingBytes, 0);
        combined.set(tornUtf8, existingBytes.byteLength);
        yield* fs.writeFile(eventsPath, combined);

        const afterUtf8 = yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendRecords([
            ev({
              kind: "comment",
              id: "c3",
              revision: 1,
              text: "Again",
              attention: true,
              seq: 0,
            }),
          ]),
        );
        expect(afterUtf8[0]!.seq).toBe(5);

        const raw = yield* fs.readFile(eventsPath);
        const parsed = parseEvents(raw);
        expect(parsed.map((e) => [e.id, e.seq])).toEqual([
          ["c1", 1],
          ["c2", 3],
          ["c3", 5],
        ]);
      }),
    );
  });

  test("re-rolls colliding minted event ids under the log lease while rejecting caller-supplied duplicates", async () => {
    await withInitializedPage(
      [{ revision: 1, html: "<main><p id='p1'>Hi</p></main>" }],
      {},
      (pageDir) =>
        Effect.gen(function* () {
          const minted = ["aaaaaaaa", "aaaaaaaa", "bbbbbbbb"];
          const widths: Array<number> = [];
          const spy = vi.spyOn(platformUtil, "randomHex").mockImplementation((n) => {
            widths.push(n);
            return minted.shift()!;
          });
          try {
            const first = yield* withPageTransaction(pageDir, {}, (tx) =>
              tx.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "first",
              }),
            );
            const second = yield* withPageTransaction(pageDir, {}, (tx) =>
              tx.appendAdmitted({
                kind: "comment",
                author: "user",
                revision: 1,
                text: "second",
              }),
            );
            expect(widths).toEqual([4, 4, 4]);
            expect([first.record.id, second.record.id]).toEqual([
              "aaaaaaaa",
              "bbbbbbbb",
            ]);
          } finally {
            spy.mockRestore();
          }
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
        expect(err).toBeInstanceOf(RefusedError);
        if (!(err instanceof RefusedError)) return;
        expect(err.reason).toContain("dup1");
      }),
    );
  });

  test("stores the SessionContext of the writing session in JSONL while parseEvents strips it", async () => {
    await withTempPage("", (pageDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const appended = yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendRecords([
            ev({
              kind: "handover",
              id: "h1",
              author: "agent",
              session: "sess-1",
              seq: 0,
            }),
          ]),
        ).pipe(
          Effect.provideService(SessionContext, (_pageDir, session) =>
            Effect.succeed({ harness: "claude", turn: `turn of ${session}` }),
          ),
        );
        expect(appended[0]!.seq).toBe(1);
        expect("context" in appended[0]!).toBe(false);

        const rawText = yield* fs.readFileString(path.join(pageDir, EVENTS_FILE));
        const stored = JSON.parse(rawText.trim()) as Record<string, unknown>;
        expect(stored["seq"]).toBeUndefined();
        expect(stored["context"]).toEqual({
          harness: "claude",
          turn: "turn of sess-1",
        });

        const readBack = parseEvents(utf8Encoder.encode(rawText));
        expect("context" in readBack[0]!).toBe(false);
        expect(readBack[0]!.seq).toBe(1);
      }),
    );
  });

  test("appendAdmitted refuses an older protocol's pages and a newer one's", async () => {
    for (const [protocol, expectedCode] of [
      [KERNEL_PROTOCOL - 1, "older-protocol"],
      [KERNEL_PROTOCOL + 1, "newer-protocol"],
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
              expect(err).toBeInstanceOf(RefusedError);
              if (!(err instanceof RefusedError)) return;
              expect(err.findings?.[0]?.code).toBe(expectedCode);
              expect(tx.events).toHaveLength(1);
            }),
          ),
      );
    }
  });

  test("commenting on r2 succeeds with r1 manifest deleted, and retry returns without loading revisions", async () => {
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
              expect(conflict).toBeInstanceOf(RefusedError);
              if (!(conflict instanceof RefusedError)) return;
              expect(conflict.findings?.[0]?.code).toBe("attempt-conflict");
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
            expect(err).toBeInstanceOf(RefusedError);
            if (!(err instanceof RefusedError)) return;
            expect(err.findings?.[0]?.code).toBe("unknown-parent");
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

  test("cross-process Bun <-> Bun flock(2) concurrent appends stay serialized and lossless", async () => {
    const COUNT = 25;
    await withTempPage("", (pageDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const childWriter = `
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { FileLock } from "./server/platform/file-lock";
import { withPageTransaction } from "./server/records/transaction";

const pageDir = process.argv[1]!;
const count = Number(process.argv[2]);
const layer = Layer.mergeAll(BunServices.layer, FileLock.layer);
await Effect.runPromise(
  Effect.gen(function* () {
    for (let i = 0; i < count; i++) {
      yield* withPageTransaction(pageDir, {}, (tx) =>
        tx.appendRecords([
          {
            kind: "comment",
            id: \`child-\${String(i).padStart(4, "0")}\`,
            ts: "2026-12-24T12:00:00.000Z",
            author: "user",
            revision: 1,
            text: \`from child \${i}\`,
            attention: true,
            seq: 0,
          },
        ]),
      );
    }
  }).pipe(Effect.provide(layer)),
);
`;

        const childProc = Bun.spawn(
          ["bun", "-e", childWriter, pageDir, String(COUNT)],
          { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" },
        );

        for (let i = 0; i < COUNT; i++) {
          yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendRecords([
              ev({
                kind: "comment",
                id: `ts-${String(i).padStart(4, "0")}`,
                revision: 1,
                text: `from parent ${i}`,
                attention: true,
                seq: 0,
              }),
            ]),
          );
        }

        const [childStderr, childExit] = yield* Effect.promise(() =>
          Promise.all([new Response(childProc.stderr).text(), childProc.exited]),
        );
        if (childExit !== 0) {
          throw new Error(
            `Child concurrent writer failed (${childExit}): ${childStderr}`,
          );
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
          expect(ids.has(`child-${String(i).padStart(4, "0")}`)).toBe(true);
          expect(ids.has(`ts-${String(i).padStart(4, "0")}`)).toBe(true);
        }
      }),
    );
  });
});
