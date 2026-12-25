import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path, PlatformError } from "effect";
import {
  advanceTail,
  initialTailState,
  LogGoneError,
  parseEvents,
  readEvents,
  readTail,
} from "./events";

const encoder = new TextEncoder();

describe("records/events", () => {
  it("parses events stripping private context, preserves unknown kinds/fields, and tolerates torn JSON and torn UTF-8", () => {
    const good1 = encoder.encode(
      `${JSON.stringify({
        id: "e1",
        kind: "comment",
        text: "hello \u2028 world",
        context: { harness: "claude-code", turn: "t1" },
        extra_field: { nested: [1, 2] },
      })}\n`,
    );
    // Mid-UTF-8 torn byte sequence (first two bytes of a 3-byte UTF-8 char inside JSON).
    const tornUtf8 = new Uint8Array([
      ...encoder.encode('{"id":"bad1","text":"'),
      0xe2,
      0x82,
      0x0a,
    ]);
    // Torn incomplete JSON object.
    const tornJson = encoder.encode('{"id":"bad2","kind":"comment"\n');
    // Non-object JSON array is skipped cleanly.
    const jsonArray = encoder.encode("[1, 2, 3]\n");
    // Unrecognized event kind with custom fields.
    const unknownKind = encoder.encode(
      `${JSON.stringify({
        id: "e5",
        kind: "future-kernel-kind",
        payload: { version: 99 },
      })}\n`,
    );

    const combined = new Uint8Array(
      good1.byteLength +
        tornUtf8.byteLength +
        tornJson.byteLength +
        jsonArray.byteLength +
        unknownKind.byteLength,
    );
    let offset = 0;
    for (const part of [good1, tornUtf8, tornJson, jsonArray, unknownKind]) {
      combined.set(part, offset);
      offset += part.byteLength;
    }

    // parseEvents strips context while preserving everything else and surrounding seqs.
    const parsed = parseEvents(combined);
    assert.strictEqual(parsed.length, 2);
    assert.isFalse("context" in parsed[0]!);
    assert.strictEqual(parsed[0]!.seq, 1);
    assert.strictEqual(parsed[0]!.text, "hello \u2028 world");
    assert.deepStrictEqual(Reflect.get(parsed[0]!, "extra_field"), { nested: [1, 2] });
    // Torn/array lines at seq 2..4 are skipped, preserving seq 5 for the fifth physical line.
    assert.strictEqual(parsed[1]!.seq, 5);
    assert.strictEqual(parsed[1]!.kind, "future-kernel-kind");
    assert.deepStrictEqual(Reflect.get(parsed[1]!, "payload"), { version: 99 });
  });

  it("advances Tail incrementally, defers partial lines, skips --after, and detects replacement or truncation", () => {
    const line1 = `${JSON.stringify({ id: "e1", kind: "comment", text: "one" })}\n`;
    const line2PartA = '{"id":"e2","kind":"comment",';
    const line2PartB = '"text":"two"}\n';
    const line3 = `${JSON.stringify({ id: "e3", kind: "comment", text: "three" })}\n`;

    const s0 = initialTailState();
    const r1 = advanceTail(
      s0,
      {
        inode: 100n,
        heldPrefix: new Uint8Array(0),
        appended: encoder.encode(line1 + line2PartA),
      },
      0,
    );
    assert.strictEqual(r1._tag, "ok");
    if (r1._tag !== "ok") return;
    assert.strictEqual(r1.events.length, 1);
    assert.strictEqual(r1.events[0]!.seq, 1);
    assert.strictEqual(r1.state.lines, 1);
    assert.strictEqual(r1.state.offset, encoder.encode(line1).byteLength);

    // Second read completes line 2 and adds line 3.
    const r2 = advanceTail(
      r1.state,
      {
        inode: 100n,
        heldPrefix: encoder.encode(line1),
        appended: encoder.encode(line2PartA + line2PartB + line3),
      },
      0,
    );
    assert.strictEqual(r2._tag, "ok");
    if (r2._tag !== "ok") return;
    assert.deepStrictEqual(
      r2.events.map((e) => [e.seq, e.id]),
      [
        [2, "e2"],
        [3, "e3"],
      ],
    );

    // --after skips earlier lines without parsing them while keeping seqs.
    const rAfter = advanceTail(
      initialTailState(),
      {
        inode: 100n,
        heldPrefix: new Uint8Array(0),
        appended: encoder.encode(line1 + line2PartA + line2PartB + line3),
      },
      2,
    );
    assert.strictEqual(rAfter._tag, "ok");
    if (rAfter._tag !== "ok") return;
    assert.deepStrictEqual(
      rAfter.events.map((e) => [e.seq, e.id]),
      [[3, "e3"]],
    );

    // Inode replacement fails with reason "replaced".
    const rReplaced = advanceTail(r2.state, {
      inode: 200n,
      heldPrefix: encoder.encode(line3),
      appended: new Uint8Array(0),
    });
    assert.deepStrictEqual(rReplaced, { _tag: "gone", reason: "replaced" });

    // Last-line mismatch (truncation/rewrite) fails with reason "truncated".
    const rTruncated = advanceTail(r2.state, {
      inode: 100n,
      heldPrefix: encoder.encode("different bytes"),
      appended: new Uint8Array(0),
    });
    assert.deepStrictEqual(rTruncated, { _tag: "gone", reason: "truncated" });
  });

  it.live(
    "readTail streams via FileSystem.File, detects missing/replaced/truncated logs, and propagates PermissionDenied",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-read-tail-" });
        const logPath = pathService.join(dir, "events.jsonl");

        // Missing file -> LogGoneError("missing").
        const missingErr = yield* Effect.flip(readTail(logPath, initialTailState()));
        assert.instanceOf(missingErr, LogGoneError);
        assert.strictEqual(missingErr.reason, "missing");

        // Incremental read across partial line flush.
        yield* fs.writeFileString(
          logPath,
          '{"id":"e1","kind":"comment","text":"first"}\n{"id":"e2",',
        );
        const first = yield* readTail(logPath, initialTailState());
        assert.deepStrictEqual(
          first.events.map((e) => [e.seq, e.id]),
          [[1, "e1"]],
        );

        yield* fs.writeFileString(logPath, '"kind":"comment","text":"second"}\n', {
          flag: "a",
        });
        const second = yield* readTail(logPath, first.state);
        assert.deepStrictEqual(
          second.events.map((e) => [e.seq, e.id]),
          [[2, "e2"]],
        );

        // Truncation -> LogGoneError("truncated").
        yield* fs.truncate(logPath, 5);
        const truncErr = yield* Effect.flip(readTail(logPath, second.state));
        assert.instanceOf(truncErr, LogGoneError);
        assert.strictEqual(truncErr.reason, "truncated");

        // Replacement -> LogGoneError("replaced").
        const fresh = yield* readTail(logPath, initialTailState());
        const tmp = pathService.join(dir, "events.jsonl.new");
        yield* fs.writeFileString(tmp, '{"id":"new","kind":"comment","text":"x"}\n');
        yield* fs.rename(tmp, logPath);
        const repErr = yield* Effect.flip(readTail(logPath, fresh.state));
        assert.instanceOf(repErr, LogGoneError);
        assert.strictEqual(repErr.reason, "replaced");

        // Unreadable file -> PlatformError(PermissionDenied), never swallowed as LogGoneError.
        yield* fs.chmod(logPath, 0o000);
        const permErr = yield* Effect.flip(readTail(logPath, initialTailState())).pipe(
          Effect.ensuring(fs.chmod(logPath, 0o600).pipe(Effect.ignore)),
        );
        assert.isTrue(PlatformError.isPlatformError(permErr));
        if (PlatformError.isPlatformError(permErr)) {
          assert.strictEqual(permErr.reason._tag, "PermissionDenied");
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "serializes concurrent readEvents calls per path without duplicating appended events",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-read-events-race-",
        });
        const logPath = pathService.join(dir, "events.jsonl");

        yield* fs.writeFileString(
          logPath,
          '{"id":"e1","kind":"comment","text":"one"}\n',
        );
        const initial = yield* readEvents(dir);
        assert.deepStrictEqual(
          initial.map((e) => e.id),
          ["e1"],
        );

        for (let step = 2; step <= 6; step += 1) {
          yield* fs.writeFileString(
            logPath,
            `${JSON.stringify({ id: `e${step}`, kind: "comment", text: `n${step}` })}\n`,
            { flag: "a" },
          );
          const expectedIds = Array.from({ length: step }, (_, i) => `e${i + 1}`);
          const concurrent = yield* Effect.all(
            Array.from({ length: 8 }, () => readEvents(dir)),
            { concurrency: "unbounded" },
          );
          for (const batch of concurrent) {
            assert.deepStrictEqual(
              batch.map((e) => e.id),
              expectedIds,
            );
          }
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
