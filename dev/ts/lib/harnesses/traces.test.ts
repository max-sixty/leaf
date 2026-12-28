import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import {
  authorFailure,
  blocks,
  completed,
  observedSum,
  phaseTraces,
  readTrace,
  resumed,
  tokenUsage,
  type TraceRecord,
  traceSummary,
} from "./traces.ts";

const result = (fields: Partial<TraceRecord> = {}): TraceRecord => ({
  type: "result",
  is_error: false,
  num_turns: 2,
  duration_ms: 90_000,
  result: "Done.",
  ...fields,
});

it("reads a trace's lines, none where its phase never ran, and refuses a torn one", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-traces-"));
  try {
    const file = path.join(dir, "stream.jsonl");
    expect(readTrace(file)).toEqual([]);
    fs.writeFileSync(file, `{"type":"system"}\n${JSON.stringify(result())}\n`);
    expect(readTrace(file).map(({ type }) => type)).toEqual(["system", "result"]);
    fs.appendFileSync(file, '{"type":');
    expect(() => readTrace(file)).toThrow();
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

it("splits a session at its driver's phase marks", () => {
  const mark = (phase: number) => ({ type: "eval_phase", phase });
  const [setup, first, second] = [{ type: "system" }, result(), { type: "user" }];
  expect(phaseTraces([setup, mark(1), first, mark(2), second])).toEqual([
    [setup],
    [mark(1), first],
    [mark(2), second],
  ]);
  expect(phaseTraces([])).toEqual([]);
});

it("yields the blocks of block messages only", () => {
  const use = { type: "tool_use", id: "1", name: "Bash" };
  expect(
    blocks([
      { type: "assistant", message: { content: [use] } },
      { type: "user", message: { content: "words" } },
      result(),
    ]),
  ).toEqual([use]);
});

it("counts an author complete only by a successful closing result", () => {
  expect(completed([result()])).toBe(true);
  expect(authorFailure([result()])).toBeNull();
  expect(completed([result(), result({ is_error: true })])).toBe(false);
  expect(authorFailure([result({ is_error: true, error: "quota" })])).toBe(
    'Author did not complete: "quota"',
  );
  expect(authorFailure([{ type: "assistant" }])).toMatch(
    /no successful closing result/,
  );
});

it("leaves a sum unknown where any part of it is", () => {
  expect(observedSum([1, 0, 2])).toBe(3);
  expect(observedSum([1, null])).toBeNull();
  expect(observedSum([])).toBeNull();
});

it("prices turns by their tokens where the harness reports no cost", () => {
  const usage = {
    input_tokens: 100,
    cache_read_input_tokens: 40,
    cache_creation_input_tokens: 10,
    output_tokens: 20,
  };
  const turn = result({ usage, model: "gemini-4-neon-high" });
  const summary = traceSummary([turn, turn]);
  expect(summary).toEqual({
    completed: true,
    turns: 4,
    cost_usd: 0.001272,
    minutes: 3,
    input_tokens: 300,
    cache_read_input_tokens: 80,
    cache_creation_input_tokens: 20,
    output_tokens: 40,
    reply: "Done.",
  });
  expect(tokenUsage([summary], { includeTotal: true })).toEqual({
    prompt: 300,
    completion: 40,
    cached: 80,
    total: 340,
  });

  const unknown = traceSummary([turn, result()]);
  expect([unknown.cost_usd, unknown.input_tokens]).toEqual([null, null]);
  expect(tokenUsage([summary, unknown])).toEqual({});
});

it("costs each phase of a resumed Claude Code session its own work", () => {
  const costs = [0.1, 0.25, undefined, 0.3].map((total_cost_usd) => [
    result(total_cost_usd === undefined ? {} : { total_cost_usd }),
  ]);
  expect(resumed(costs).map(({ cost_usd }) => cost_usd)).toEqual([
    0.1,
    0.15,
    null,
    0.05,
  ]);
});
