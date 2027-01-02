import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, FileSystem, Path } from "effect";
import { makeClaudeTranscripts } from "./claude-transcript";

const at = (second: number) =>
  `2026-12-24T12:00:${String(second).padStart(2, "0")}.000Z`;
const OPENED = DateTime.makeUnsafe(at(10));

const line = (second: number, message: string, block: object) =>
  `${JSON.stringify({ timestamp: at(second), message: { id: message, content: [block] } })}\n`;
const call = (second: number, message: string, id: string, rest: object = {}) =>
  line(second, message, {
    type: "tool_use",
    id,
    name: "Bash",
    input: { command: "true", description: `Run ${id}` },
    ...rest,
  });
const result = (second: number, id: string, rest: object = {}) =>
  line(second, "", { type: "tool_result", tool_use_id: id, ...rest });

/** What each stretch of a transcript, appended to the ones before, says is being done,
 *  in parentheses once the call has returned. */
const saying = (...stretches: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({
      prefix: "leaf-claude-transcript-",
    });
    const file = path.join(dir, "session.jsonl");
    const read = makeClaudeTranscripts(fs);
    const said: Array<string | null> = [];
    for (const stretch of stretches) {
      yield* fs.writeFileString(file, stretch, { flag: "a" });
      const made = yield* read(file, OPENED);
      said.push(made === null || made.open ? (made?.text ?? null) : `(${made.text})`);
    }
    return said;
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

describe("what the agent says of the call it is making", () => {
  it.effect("names the call still running, and between calls the last one", () =>
    Effect.gen(function* () {
      const both = call(11, "m1", "a") + call(11, "m1", "b");
      // Whichever of two that run together ends first.
      assert.deepStrictEqual(yield* saying(both, result(12, "b"), result(13, "a")), [
        "Run a",
        "Run a",
        "(Run b)",
      ]);
    }),
  );

  it.effect(
    "passes over a call that a crash cut short once the agent makes another",
    () =>
      Effect.gen(function* () {
        const crashed = call(11, "m1", "a") + result(12, "a") + call(13, "m2", "b");
        assert.deepStrictEqual(
          yield* saying(crashed, call(14, "m3", "c"), result(15, "c")),
          ["Run b", "Run c", "(Run c)"],
        );
      }),
  );

  it.effect("leaves out the turn before, and what other tools call a description", () =>
    Effect.gen(function* () {
      const issue = { name: "mcp__tracker__create", input: { description: "A body" } };
      assert.deepStrictEqual(
        yield* saying(
          call(9, "m1", "old"),
          call(11, "m2", "filed", issue),
          call(12, "m3", "new"),
        ),
        [null, null, "Run new"],
      );
    }),
  );

  it.effect("says nothing of an earlier call while another tool's is open", () =>
    Effect.gen(function* () {
      const edit = call(13, "m2", "e", { name: "Edit", input: {} });
      assert.deepStrictEqual(
        yield* saying(call(11, "m1", "a") + result(12, "a"), edit, result(14, "e")),
        ["(Run a)", null, "(Run a)"],
      );
    }),
  );

  it.effect("finds the call behind what fills more than one read", () =>
    Effect.gen(function* () {
      const picture = { content: "x".repeat(700_000) };
      const opened = call(11, "m1", "a") + result(12, "a");
      const looked =
        call(13, "m2", "p", { name: "Read", input: {} }) + result(14, "p", picture);
      assert.deepStrictEqual(yield* saying(opened + looked), ["(Run a)"]);
      assert.deepStrictEqual(yield* saying(opened, looked), ["(Run a)", "(Run a)"]);
      const since = call(13, "m2", "r", { name: "Read", input: {} }) + result(14, "r");
      const printed = call(11, "m1", "a") + result(12, "a", picture);
      assert.deepStrictEqual(yield* saying(printed + since), ["(Run a)"]);
      // Claude Code's own copy of a request, which says no time.
      const copy = {
        type: "api-request-blob",
        message: { content: [{ type: "tool_use" }] },
      };
      const copies = `${JSON.stringify({ ...copy, more: "x".repeat(300_000) })}\n`;
      assert.deepStrictEqual(yield* saying(opened + copies), ["(Run a)"]);
    }),
  );
});
