import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  acpUpdate,
  judgeSettings,
  makeStreamTrace,
  stagePrompt,
  transcriptUsage,
  writeToolGate,
} from "./antigravity.ts";

let dir = "";
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-agy-test-")));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it("sends a prompt inline until agy would cut it off, then points at a file", () => {
  expect(stagePrompt("Grade this.", dir)).toEqual({
    prompt: "Grade this.",
    directory: null,
  });
  // Measured in bytes, as agy does.
  const long = "é".repeat(80_000);
  const staged = stagePrompt(long, dir);
  expect(staged.directory).toBe(path.join(dir, "prompt"));
  const file = path.join(dir, "prompt", "prompt.txt");
  expect(fs.readFileSync(file, "utf8")).toBe(long);
  expect(staged.prompt).toContain(`\`${file}\``);
  expect(staged.prompt.length).toBeLessThan(1000);
});

it("lets a judge read its evidence and finish, and call no other tool", () => {
  const [home, shots, beside] = ["home", "it's shots", "it's shots-2"].map((name) =>
    path.join(dir, name),
  ) as [string, string, string];
  for (const each of [shots, beside]) {
    fs.mkdirSync(each);
    fs.writeFileSync(path.join(each, "a.png"), "");
  }
  fs.symlinkSync(path.join(beside, "a.png"), path.join(shots, "link.png"));
  const command = writeToolGate(home, [shots]);
  const hooks = JSON.parse(
    fs.readFileSync(path.join(home, ".gemini", "config", "hooks.json"), "utf8"),
  ) as object;
  expect(hooks).toEqual({
    "judge-gate": {
      PreToolUse: [{ matcher: ".*", hooks: [{ type: "command", command }] }],
    },
  });
  const gate = (input: string): string => {
    const ran = spawnSync("/bin/sh", ["-c", command], { input, encoding: "utf8" });
    return (JSON.parse(ran.stdout) as { readonly decision: string }).decision;
  };
  const read = (Path: string) =>
    gate(JSON.stringify({ toolCall: { name: "read_file", args: { Path } } }));
  expect(read(path.join(shots, "a.png"))).toBe("allow");
  expect(gate('{"toolCall":{"name":"finish"}}')).toBe("allow");
  expect(read(path.join(beside, "a.png"))).toBe("deny");
  expect(read(path.join(shots, "link.png"))).toBe("deny");
  expect(read(path.join(shots, "missing.png"))).toBe("deny");
  expect(gate('{"toolCall":{"name":"run_command","args":{}}}')).toBe("deny");
  expect(gate("not JSON")).toBe("deny");
});

it("denies a judge with no evidence every read", () => {
  expect(judgeSettings([]).permissions).not.toHaveProperty("allow");
  expect(judgeSettings([]).permissions.deny).toContain("read_file(*)");
  expect(judgeSettings(["/shots"]).permissions).toMatchObject({
    allow: ["read_file(/shots)"],
  });
});

it("reads agy's stream into the trace's form", () => {
  const read = makeStreamTrace("gemini-4-neon-high");
  const step = (step_index: number, fields: object) =>
    read({ event: "step_update", step_update: { step_index, ...fields } });
  const tool = { step_type: "tool", tool_name: "run_command" };
  const parameters = { CommandLine: "leaf --root" };
  expect(
    step(1, { ...tool, state: "ACTIVE", tool_info: { parameters } })?.message,
  ).toEqual({
    content: [
      {
        type: "tool_use",
        id: "step-1",
        name: "Bash",
        input: { CommandLine: "leaf --root", command: "leaf --root" },
      },
    ],
  });
  expect(
    step(1, { ...tool, state: "ERROR", tool_info: { error: { message: "no leaf" } } })
      ?.message,
  ).toEqual({
    content: [
      {
        type: "tool_result",
        tool_use_id: "step-1",
        content: "no leaf",
        is_error: true,
      },
    ],
  });
  const said = { step_type: "agent_response" };
  expect(step(2, { ...said, state: "ACTIVE", text_delta: "Look" })).toBeUndefined();
  expect(step(2, { ...said, state: "DONE", text_delta: "ing." })?.message).toEqual({
    content: [{ type: "text", text: "Looking." }],
  });
  step(3, { ...said, state: "DONE", text_delta: "Done." });
  expect(
    read({
      event: "result",
      result: {
        conversation_id: "c",
        status: "SUCCESS",
        response: "Looking.Done.",
        duration_seconds: 1.5,
        usage: { input_tokens: 10, cache_read_tokens: 4, output_tokens: 2 },
      },
    }),
  ).toEqual({
    type: "result",
    session_id: "c",
    is_error: false,
    result: "Done.",
    error: null,
    num_turns: 1,
    duration_ms: 1500,
    model: "gemini-4-neon-high",
    usage: {
      input_tokens: 10,
      cache_read_input_tokens: 4,
      cache_creation_input_tokens: 0,
      output_tokens: 2,
    },
  });
});

it("reads ACP updates, and a woken turn's usage from agy's transcript", () => {
  expect(acpUpdate({ id: 3, result: {} })).toBeNull();
  const update = {
    sessionUpdate: "tool_call_update",
    toolCallId: "t",
    status: "failed",
  };
  expect(acpUpdate({ method: "session/update", params: { update } })).toMatchObject({
    kind: "tool_call_update",
    callId: "t",
    ended: true,
    failed: true,
  });

  const response = (input_tokens: number) =>
    JSON.stringify({ type: "PLANNER_RESPONSE", input_tokens, output_tokens: 1 });
  expect(
    transcriptUsage([response(5), '{"type":"USER"}', "torn", response(7)].join("\n")),
  ).toEqual({
    usage: {
      input_tokens: 12,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      output_tokens: 2,
    },
  });
  expect(transcriptUsage("")).toEqual({});
});
