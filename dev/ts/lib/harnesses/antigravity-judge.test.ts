import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useTempDirs } from "../../test-helpers.ts";
import { REPO_ROOT } from "../repo.ts";
import {
  acpUpdate,
  judgeSettings,
  makeStreamTrace,
  stagePrompt,
  transcriptUsage,
  writeToolGate,
} from "./antigravity.ts";

const makeTempDir = useTempDirs("leaf-agy-test-");
let dir = "";
beforeEach(() => {
  dir = makeTempDir();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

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

const PROVIDER = pathToFileURL(
  path.resolve(import.meta.dirname, "antigravity-judge.ts"),
).href;

// Records how it was run, and what the tool gate in its home says of each call.
const AGY = `#!/usr/bin/env bun
const { execFileSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const { text } = require("node:stream/consumers");
(async () => {
  const home = process.env.HOME;
  const hooks = JSON.parse(readFileSync(home + "/.gemini/config/hooks.json", "utf8"));
  const { command } = hooks["judge-gate"].PreToolUse[0].hooks[0];
  const { calls } = JSON.parse(readFileSync(SEEN + ".calls", "utf8"));
  const decisions = calls.map((toolCall) =>
    JSON.parse(execFileSync("/bin/sh", ["-c", command], {
      input: JSON.stringify({ toolCall }), encoding: "utf8",
    })).decision);
  writeFileSync(SEEN, JSON.stringify({
    argv: process.argv.slice(2), stdin: await text(process.stdin), home, decisions,
    key: process.env.GEMINI_API_KEY ?? null,
  }));
  console.log(JSON.stringify({ event: "result", result: {
    conversation_id: "c1", status: "SUCCESS", response: "ignored",
    structured_output: { pass: true, score: 1, reason: "ok" },
    usage: { input_tokens: 100, cache_read_tokens: 50, output_tokens: 20 },
  } }));
})();
`;

it("Promptfoo loads AntigravityJudge, which grades in an isolated home", async () => {
  const seenPath = path.join(dir, "seen.json");
  const screenshots = path.join(dir, "screenshots");
  fs.mkdirSync(path.join(dir, "bin"));
  fs.mkdirSync(screenshots);
  fs.writeFileSync(path.join(screenshots, "page.png"), "png");
  fs.writeFileSync(path.join(dir, "secret.txt"), "secret");
  fs.writeFileSync(
    path.join(dir, "bin", "agy"),
    AGY.replaceAll("SEEN", JSON.stringify(seenPath)),
    { mode: 0o755 },
  );
  const calls = [
    { name: "read_file", args: { Path: path.join(screenshots, "page.png") } },
    { name: "finish" },
    { name: "read_file", args: { Path: path.join(dir, "secret.txt") } },
    {
      name: "read_file",
      args: { Path: path.join(screenshots, "..", "secret.txt") },
    },
    { name: "search_web", args: {} },
  ];
  fs.writeFileSync(`${seenPath}.calls`, JSON.stringify({ calls }));
  vi.stubEnv("PATH", `${path.join(dir, "bin")}${path.delimiter}${Bun.env["PATH"]}`);
  vi.stubEnv("GEMINI_API_KEY", "ambient-secret");

  const { loadApiProvider } = await import("promptfoo");
  const schema = { type: "object", properties: { pass: { type: "boolean" } } };
  const provider = await loadApiProvider(PROVIDER, {
    options: {
      config: { model: "gemini-4-neon-high", screenshots, output_schema: schema },
    },
  });
  const result = await provider.callApi("Grade this sample.");
  expect(result.error).toBeUndefined();
  expect(JSON.parse(String(result.output))).toEqual({
    pass: true,
    score: 1,
    reason: "ok",
  });
  expect(result.tokenUsage).toEqual({
    prompt: 150,
    completion: 20,
    cached: 50,
    total: 170,
  });
  expect(result.cost).toBe(0.000608);

  const seen = JSON.parse(fs.readFileSync(seenPath, "utf8")) as {
    readonly argv: ReadonlyArray<string>;
    readonly stdin: string;
    readonly home: string;
    readonly decisions: ReadonlyArray<string>;
    readonly key: string | null;
  };
  expect(seen.decisions).toEqual(["allow", "allow", "deny", "deny", "deny"]);
  expect(JSON.parse(seen.stdin)).toEqual({
    event: "user",
    message: { content: "Grade this sample." },
  });
  expect(seen.home).not.toBe(os.homedir());
  expect(seen.key).toBeNull();
  expect(JSON.parse(seen.argv[seen.argv.indexOf("--json-schema") + 1]!)).toEqual(
    schema,
  );
  expect(seen.argv[seen.argv.indexOf("--add-dir") + 1]).toBe(screenshots);
  expect(seen.argv.join(" ")).not.toContain(REPO_ROOT);

  // Reuse the same stubbed binary path (Effect Config caches PATH on first read) to
  // verify failure formatting for structured and falsy non-nullish error values.
  const agyPath = path.join(dir, "bin", "agy");
  const runFailingAgy = async (error: unknown) => {
    fs.writeFileSync(
      agyPath,
      `#!/usr/bin/env bun\nconsole.log(JSON.stringify({ event: "result", result: { conversation_id: "c", status: "ERROR", error: ${JSON.stringify(error)} } }));\n`,
      { mode: 0o755 },
    );
    return provider.callApi("Grade this sample.");
  };
  expect(await runFailingAgy({ code: 429, message: "quota" })).toEqual({
    error: 'Antigravity judge failed: {"code":429,"message":"quota"}',
  });
  expect(await runFailingAgy(0)).toEqual({
    error: "Antigravity judge failed: 0",
  });
}, 120_000);
