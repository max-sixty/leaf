/**
 * Smoke of `dev/ts/lib/harnesses/ask.ts`: harness selection, image staging and cleanup,
 * the Codex judge's home, and both standalone experiments' provider and judge wiring;
 * makes no model call.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ProviderResponse } from "promptfoo";
import { parse } from "smol-toml";
import { afterEach, expect, it, vi } from "vitest";
import gradeControlLegibility from "../../../../evals/control-legibility/grade.ts";
import ControlLegibilityReader from "../../../../evals/control-legibility/provider.ts";
import gradeRootGuidance from "../../../../evals/root-guidance/grade.ts";
import RootGuidanceSubject from "../../../../evals/root-guidance/provider.ts";
import { useTempDirs } from "../../test-helpers.ts";
import AntigravityJudge, { type AntigravityJudgeConfig } from "./antigravity-judge.ts";
import { ask, evalHarness, evalJudgeHarness, JUDGE_MODELS, MODELS } from "./ask.ts";

const makeTempDir = useTempDirs("leaf-ask-test-");

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("evalHarness and evalJudgeHarness default cleanly and reject unknown values", () => {
  vi.stubEnv("EVAL_HARNESS", undefined);
  vi.stubEnv("EVAL_JUDGE_HARNESS", undefined);
  expect(evalHarness()).toBe("claude-code");
  expect(evalJudgeHarness()).toBe("claude-code");

  vi.stubEnv("EVAL_HARNESS", "codex");
  expect(evalHarness()).toBe("codex");

  vi.stubEnv("EVAL_HARNESS", "antigravity");
  expect(evalHarness()).toBe("antigravity");
  expect(evalJudgeHarness()).toBe("antigravity");

  vi.stubEnv("EVAL_JUDGE_HARNESS", "claude-code");
  expect(evalHarness()).toBe("antigravity");
  expect(evalJudgeHarness()).toBe("claude-code");

  vi.stubEnv("EVAL_JUDGE_HARNESS", undefined);
  vi.stubEnv("EVAL_HARNESS", "bogus");
  expect(() => evalHarness()).toThrow(/EVAL_HARNESS="bogus"/);
});

it("EVAL_HARNESS=antigravity wires both experiments and stages images in isolation", async () => {
  const sourceDir = makeTempDir("leaf-ask-src-");
  const cleanBytes = Buffer.from("clean-png-bytes");
  const numberedBytes = Buffer.from("numbered-png-bytes");
  const cleanImage = path.join(sourceDir, "secret-view-clean.png");
  const numberedImage = path.join(sourceDir, "secret-view-numbered.png");
  fs.writeFileSync(cleanImage, cleanBytes);
  fs.writeFileSync(numberedImage, numberedBytes);
  fs.writeFileSync(path.join(sourceDir, "tests.json"), '{"secret":true}');

  const realTmp = fs.realpathSync(os.tmpdir());
  const calls: Array<{
    readonly config: AntigravityJudgeConfig;
    readonly prompt: string;
    readonly stagedFiles: ReadonlyArray<string> | null;
    readonly stagedImageBytes: Buffer | null;
  }> = [];
  const replies: Array<ProviderResponse> = [
    {
      output: 'DO: Remove it.\nPASSAGE: "Keep Leaf\'s code plain."',
      cost: 0.000591,
      tokenUsage: { prompt: 120, completion: 15, cached: 40, total: 135 },
    },
    { output: "PASS - removes the mechanism.", cost: 0.00021 },
    {
      output: '[{"task": 1, "where": "Check button", "confident": true}]',
      tokenUsage: { prompt: 80, completion: 20, cached: 0, total: 100 },
    },
    {
      output: '[{"task": 1, "verdict": "found", "picked": null, "note": "matched #1"}]',
    },
  ];
  // Stub the AntigravityJudge boundary; antigravity-judge.test.ts covers running `agy`.
  vi.spyOn(AntigravityJudge.prototype, "callApi").mockImplementation(async function (
    this: AntigravityJudge,
    prompt: string,
  ) {
    const { config } = this;
    let stagedFiles: ReadonlyArray<string> | null = null;
    let stagedImageBytes: Buffer | null = null;
    if (config.screenshots) {
      stagedFiles = fs.readdirSync(config.screenshots);
      if (stagedFiles.length === 1) {
        stagedImageBytes = fs.readFileSync(
          path.join(config.screenshots, stagedFiles[0]!),
        );
      }
    }
    calls.push({ config, prompt, stagedFiles, stagedImageBytes });
    return replies.shift()!;
  });

  vi.stubEnv("EVAL_HARNESS", undefined);
  vi.stubEnv("EVAL_JUDGE_HARNESS", undefined);
  const subject = new RootGuidanceSubject({
    config: { arm: "head", text: "Keep Leaf's code plain." },
  });
  const reader = new ControlLegibilityReader();
  expect(subject.id()).toBe(`root-guidance:${MODELS["claude-code"]}:head`);
  expect(reader.id()).toBe(`control-legibility:${MODELS["claude-code"]}`);

  vi.stubEnv("EVAL_HARNESS", "antigravity");
  expect(subject.id()).toBe(`root-guidance:${MODELS.antigravity}:head`);
  expect(reader.id()).toBe(`control-legibility:${MODELS.antigravity}`);

  const subjectResult = await subject.callApi("Situation text\n\nWhat do you do?");
  expect(subjectResult.output).toBe(
    'DO: Remove it.\nPASSAGE: "Keep Leaf\'s code plain."',
  );
  expect(subjectResult.cost).toBe(0.000591);
  expect(subjectResult.tokenUsage).toEqual({
    prompt: 120,
    completion: 15,
    cached: 40,
    total: 135,
  });
  expect(calls[0]!.config.model).toBe(MODELS.antigravity);
  expect(calls[0]!.config.screenshots).toBeNull();
  expect(calls[0]!.prompt.indexOf("Keep Leaf's code plain.")).toBeLessThan(
    calls[0]!.prompt.indexOf("Situation text"),
  );

  const rootGrade = await gradeRootGuidance(String(subjectResult.output), {
    vars: { text: "Situation text", ask: "What do you do?" },
    test: { metadata: { rubric: "PASS only if removed." } },
  });
  expect(rootGrade.pass).toBe(true);
  expect(rootGrade.metadata?.["cost"]).toBe(0.00021);
  expect(calls[1]!.config.model).toBe(JUDGE_MODELS.antigravity);
  expect(calls[1]!.config.screenshots).toBeNull();

  const readerResult = await reader.callApi("", {
    vars: {
      mode: "discovery",
      image: cleanImage,
      context: "A thread view.",
      tasks: "1. Save changes",
    },
  });
  expect(readerResult.tokenUsage).toEqual({
    prompt: 80,
    completion: 20,
    cached: 0,
    total: 100,
  });
  const readerCall = calls[2]!;
  const readerShots = readerCall.config.screenshots!;
  expect(readerCall.config.model).toBe(MODELS.antigravity);
  expect(readerShots.startsWith(realTmp + path.sep)).toBe(true);
  expect(readerCall.stagedFiles).toEqual(["image.png"]);
  expect(readerCall.stagedImageBytes).toEqual(cleanBytes);
  expect(readerCall.prompt).toContain(path.join(readerShots, "image.png"));
  expect(readerCall.prompt).toMatch(/read_file/);
  expect(readerCall.prompt).not.toContain(sourceDir);
  expect(readerCall.prompt).not.toMatch(/secret-view|numbered\.png|tests\.json/);
  expect(fs.existsSync(readerShots)).toBe(false);

  const legibilityGrade = await gradeControlLegibility(String(readerResult.output), {
    vars: { context: "A thread view." },
    test: {
      metadata: {
        mode: "discovery",
        view: "secret-view",
        numbered_image: numberedImage,
        controls: [{ n: 1, name: "Save", visible_text: "", has_word_label: false }],
        tasks: [
          {
            id: "save",
            ask: "Save changes",
            controls: [{ n: 1, name: "Save", visible_text: "" }],
          },
        ],
      },
    },
  });
  expect(legibilityGrade.pass).toBe(true);
  const judgeCall = calls[3]!;
  const judgeShots = judgeCall.config.screenshots!;
  expect(judgeCall.config.model).toBe(JUDGE_MODELS.antigravity);
  expect(judgeCall.stagedFiles).toEqual(["image.png"]);
  expect(judgeCall.stagedImageBytes).toEqual(numberedBytes);
  expect(judgeCall.prompt).not.toMatch(/tests\.json/);
  expect(fs.existsSync(judgeShots)).toBe(false);
});

it("ask stages multiple images with generic names and cleans up on error", async () => {
  const sourceDir = makeTempDir("leaf-ask-multi-");
  const first = path.join(sourceDir, "first-secret.png");
  const second = path.join(sourceDir, "second-secret.png");
  fs.writeFileSync(first, "one");
  fs.writeFileSync(second, "two");

  let stagingDir: string | null = null;
  let stagedFiles: ReadonlyArray<string> | null = null;
  vi.spyOn(AntigravityJudge.prototype, "callApi").mockImplementation(async function (
    this: AntigravityJudge,
  ) {
    stagingDir = this.config.screenshots ?? null;
    stagedFiles = fs.readdirSync(stagingDir!).sort();
    return { error: "Antigravity judge failed: quota exceeded" };
  });

  await expect(
    ask({
      harness: "antigravity",
      model: "gemini-4-neon-medium",
      system: "sys",
      prompt: "prompt",
      images: [first, second],
    }),
  ).rejects.toThrow(/quota exceeded/);
  expect(stagedFiles).toEqual(["image-1.png", "image-2.png"]);
  expect(fs.existsSync(stagingDir!)).toBe(false);
});

// Records what the Codex SDK runs, and answers as `codex exec --json` does.
const CODEX = `#!/usr/bin/env bun
const { readFileSync, writeFileSync } = require("node:fs");
const { text } = require("node:stream/consumers");
(async () => {
  const { CODEX_HOME, HOME, OPENAI_API_KEY, CODEX_API_KEY } = process.env;
  const argv = process.argv.slice(2);
  const image = argv[argv.indexOf("--image") + 1];
  writeFileSync(SEEN, JSON.stringify({
    argv, stdin: await text(process.stdin), HOME, CODEX_HOME,
    keys: [OPENAI_API_KEY, CODEX_API_KEY].filter(Boolean),
    toml: readFileSync(CODEX_HOME + "/config.toml", "utf8"),
    login: readFileSync(CODEX_HOME + "/auth.json", "utf8"),
    image, bytes: readFileSync(image, "utf8"),
  }));
  for (const event of [
    { type: "thread.started", thread_id: "t1" },
    { type: "turn.started" },
    { type: "item.completed", item: { id: "i", type: "agent_message", text: "PASS - ok" } },
    { type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 9 } },
  ]) console.log(JSON.stringify(event));
})();
`;

it("ask puts a question to Codex in a disposable home that reads only its image", async () => {
  const dir = makeTempDir("leaf-ask-codex-");
  const seenPath = path.join(dir, "seen.json");
  const codex = path.join(dir, "codex");
  fs.writeFileSync(codex, CODEX.replaceAll("SEEN", JSON.stringify(seenPath)), {
    mode: 0o755,
  });
  fs.writeFileSync(path.join(dir, "auth.json"), '{"login": "shared"}');
  fs.writeFileSync(path.join(dir, "secret-view.png"), "png-bytes");
  vi.stubEnv("PATH", `${dir}${path.delimiter}${Bun.env["PATH"]}`);
  vi.stubEnv("CODEX_HOME", dir);
  vi.stubEnv("OPENAI_API_KEY", "ambient-secret");

  const answer = await ask({
    harness: "codex",
    model: MODELS.codex,
    system: 'Say "PASS" or\nFAIL.',
    prompt: "Does it pass?",
    images: [path.join(dir, "secret-view.png")],
  });
  expect(answer.output).toBe("PASS - ok");
  expect(answer.tokenUsage?.prompt).toBe(100);
  expect(answer.tokenUsage?.completion).toBe(9);

  const seen = JSON.parse(fs.readFileSync(seenPath, "utf8")) as {
    readonly stdin: string;
    readonly HOME: string;
    readonly keys: ReadonlyArray<string>;
    readonly toml: string;
    readonly login: string;
    readonly image: string;
    readonly bytes: string;
  };
  expect(seen.stdin).toMatch(/Does it pass\?/);
  expect(seen.bytes).toBe("png-bytes");
  expect(seen.image).not.toMatch(/secret-view/);
  expect(seen.login).toBe('{"login": "shared"}');
  expect(seen.keys).toEqual([]);
  const config = parse(seen.toml);
  expect(config["developer_instructions"]).toBe('Say "PASS" or\nFAIL.');
  const permissions = config["permissions"] as Record<
    string,
    { readonly filesystem: Record<string, unknown> }
  >;
  expect({ ...permissions["judge"]!.filesystem }).toEqual({
    ":minimal": "read",
    [`${path.join(seen.image, "..")}/**`]: "read",
    [codex]: "read",
  });
  expect(fs.existsSync(seen.HOME)).toBe(false);
  expect(fs.existsSync(seen.image)).toBe(false);
});
