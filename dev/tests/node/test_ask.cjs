/**
 * Smoke of `dev/ts/lib/harnesses/ask.ts`: harness selection, image staging and cleanup,
 * the Codex judge's home, and both standalone experiments' provider and judge wiring;
 * makes no model call.
 */
const assert = require("node:assert/strict");
const {
  access,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { delimiter, join, sep } = require("node:path");
const { test } = require("node:test");

function withEnv(t, updates) {
  const previous = new Map();
  for (const [key, value] of Object.entries(updates)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("evalHarness and evalJudgeHarness default cleanly and reject unknown values", async (t) => {
  const { evalHarness, evalJudgeHarness } =
    await import("../../ts/lib/harnesses/ask.ts");

  withEnv(t, { EVAL_HARNESS: undefined, EVAL_JUDGE_HARNESS: undefined });
  assert.equal(evalHarness(), "claude-code");
  assert.equal(evalJudgeHarness(), "claude-code");

  process.env.EVAL_HARNESS = "codex";
  assert.equal(evalHarness(), "codex");

  process.env.EVAL_HARNESS = "antigravity";
  assert.equal(evalHarness(), "antigravity");
  assert.equal(evalJudgeHarness(), "antigravity");

  process.env.EVAL_JUDGE_HARNESS = "claude-code";
  assert.equal(evalHarness(), "antigravity");
  assert.equal(evalJudgeHarness(), "claude-code");

  delete process.env.EVAL_JUDGE_HARNESS;
  process.env.EVAL_HARNESS = "bogus";
  assert.throws(() => evalHarness(), /EVAL_HARNESS="bogus"/);
});

test("EVAL_HARNESS=antigravity wires both experiments and stages images in isolation", async (t) => {
  const { MODELS, JUDGE_MODELS } = await import("../../ts/lib/harnesses/ask.ts");
  const { default: AntigravityJudge } =
    await import("../../ts/lib/harnesses/antigravity-judge.ts");
  const { default: RootGuidanceSubject } =
    await import("../../../evals/root-guidance/provider.mjs");
  const { default: gradeRootGuidance } =
    await import("../../../evals/root-guidance/grade.mjs");
  const { default: ControlLegibilityReader } =
    await import("../../../evals/control-legibility/provider.mjs");
  const { default: gradeControlLegibility } =
    await import("../../../evals/control-legibility/grade.mjs");

  const sourceDir = await mkdtemp(join(tmpdir(), "leaf-ask-src-"));
  t.after(() => rm(sourceDir, { recursive: true, force: true }));
  const cleanBytes = Buffer.from("clean-png-bytes");
  const numberedBytes = Buffer.from("numbered-png-bytes");
  const cleanImage = join(sourceDir, "secret-view-clean.png");
  const numberedImage = join(sourceDir, "secret-view-numbered.png");
  await writeFile(cleanImage, cleanBytes);
  await writeFile(numberedImage, numberedBytes);
  await writeFile(join(sourceDir, "tests.json"), '{"secret":true}');

  const realTmp = await realpath(tmpdir());
  /** @type {Array<Record<string, any>>} */
  const calls = [];
  const replies = [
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
  // Stub the AntigravityJudge boundary; test_antigravity_grader.cjs covers running `agy`.
  t.mock.method(AntigravityJudge.prototype, "callApi", async function (prompt) {
    const { config } = this;
    let stagedFiles = null;
    let stagedImageBytes = null;
    if (config.screenshots) {
      stagedFiles = await readdir(config.screenshots);
      if (stagedFiles.length === 1) {
        stagedImageBytes = await readFile(join(config.screenshots, stagedFiles[0]));
      }
    }
    calls.push({ config, prompt, stagedFiles, stagedImageBytes });
    return replies.shift();
  });

  withEnv(t, { EVAL_HARNESS: undefined, EVAL_JUDGE_HARNESS: undefined });
  const subject = new RootGuidanceSubject({
    config: { arm: "head", text: "Keep Leaf's code plain." },
  });
  const reader = new ControlLegibilityReader();
  assert.equal(subject.id(), `root-guidance:${MODELS["claude-code"]}:head`);
  assert.equal(reader.id(), `control-legibility:${MODELS["claude-code"]}`);

  process.env.EVAL_HARNESS = "antigravity";
  assert.equal(subject.id(), `root-guidance:${MODELS.antigravity}:head`);
  assert.equal(reader.id(), `control-legibility:${MODELS.antigravity}`);

  const subjectResult = await subject.callApi("Situation text\n\nWhat do you do?");
  assert.equal(
    subjectResult.output,
    'DO: Remove it.\nPASSAGE: "Keep Leaf\'s code plain."',
  );
  assert.equal(subjectResult.cost, 0.000591);
  assert.deepEqual(subjectResult.tokenUsage, {
    prompt: 120,
    completion: 15,
    cached: 40,
    total: 135,
  });
  assert.equal(calls[0].config.model, MODELS.antigravity);
  assert.equal(calls[0].config.screenshots, null);
  assert.ok(
    calls[0].prompt.indexOf("Keep Leaf's code plain.") <
      calls[0].prompt.indexOf("Situation text"),
  );

  const rootGrade = await gradeRootGuidance(subjectResult.output, {
    vars: { text: "Situation text", ask: "What do you do?" },
    test: { metadata: { rubric: "PASS only if removed." } },
  });
  assert.equal(rootGrade.pass, true);
  assert.equal(rootGrade.metadata.cost, 0.00021);
  assert.equal(calls[1].config.model, JUDGE_MODELS.antigravity);
  assert.equal(calls[1].config.screenshots, null);

  const readerResult = await reader.callApi("", {
    vars: {
      mode: "discovery",
      image: cleanImage,
      context: "A thread view.",
      tasks: "1. Save changes",
    },
  });
  assert.deepEqual(readerResult.tokenUsage, {
    prompt: 80,
    completion: 20,
    cached: 0,
    total: 100,
  });
  const readerCall = calls[2];
  assert.equal(readerCall.config.model, MODELS.antigravity);
  assert.ok(readerCall.config.screenshots.startsWith(realTmp + sep));
  assert.deepEqual(readerCall.stagedFiles, ["image.png"]);
  assert.deepEqual(readerCall.stagedImageBytes, cleanBytes);
  assert.ok(
    readerCall.prompt.includes(join(readerCall.config.screenshots, "image.png")),
  );
  assert.match(readerCall.prompt, /read_file/);
  assert.equal(readerCall.prompt.includes(sourceDir), false);
  assert.doesNotMatch(readerCall.prompt, /secret-view|numbered\.png|tests\.json/);
  await assert.rejects(() => access(readerCall.config.screenshots));

  const legibilityGrade = await gradeControlLegibility(readerResult.output, {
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
  assert.equal(legibilityGrade.pass, true);
  const judgeCall = calls[3];
  assert.equal(judgeCall.config.model, JUDGE_MODELS.antigravity);
  assert.deepEqual(judgeCall.stagedFiles, ["image.png"]);
  assert.deepEqual(judgeCall.stagedImageBytes, numberedBytes);
  assert.doesNotMatch(judgeCall.prompt, /tests\.json/);
  await assert.rejects(() => access(judgeCall.config.screenshots));
});

test("ask stages multiple images with generic names and cleans up on error", async (t) => {
  const { ask } = await import("../../ts/lib/harnesses/ask.ts");
  const { default: AntigravityJudge } =
    await import("../../ts/lib/harnesses/antigravity-judge.ts");

  const sourceDir = await mkdtemp(join(tmpdir(), "leaf-ask-multi-"));
  t.after(() => rm(sourceDir, { recursive: true, force: true }));
  const first = join(sourceDir, "first-secret.png");
  const second = join(sourceDir, "second-secret.png");
  await writeFile(first, "one");
  await writeFile(second, "two");

  let stagingDir = null;
  let stagedFiles = null;
  t.mock.method(AntigravityJudge.prototype, "callApi", async function () {
    stagingDir = this.config.screenshots;
    stagedFiles = (await readdir(stagingDir)).sort();
    return { error: "Antigravity judge failed: quota exceeded" };
  });

  await assert.rejects(
    () =>
      ask({
        harness: "antigravity",
        model: "gemini-4-neon-medium",
        system: "sys",
        prompt: "prompt",
        images: [first, second],
      }),
    /quota exceeded/,
  );
  assert.deepEqual(stagedFiles, ["image-1.png", "image-2.png"]);
  await assert.rejects(() => access(stagingDir));
});

// Records what the Codex SDK runs, and answers as `codex exec --json` does.
const CODEX = `#!/usr/bin/env node
const { readFileSync, readdirSync, writeFileSync } = require("node:fs");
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

test("ask puts a question to Codex in a disposable home that reads only its image", async (t) => {
  const { ask, MODELS } = await import("../../ts/lib/harnesses/ask.ts");
  const dir = await realpath(await mkdtemp(join(tmpdir(), "leaf-ask-codex-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const seenPath = join(dir, "seen.json");
  const codex = join(dir, "codex");
  await writeFile(codex, CODEX.replaceAll("SEEN", JSON.stringify(seenPath)), {
    mode: 0o755,
  });
  await writeFile(join(dir, "auth.json"), '{"login": "shared"}');
  await writeFile(join(dir, "secret-view.png"), "png-bytes");
  withEnv(t, {
    PATH: `${dir}${delimiter}${process.env.PATH}`,
    CODEX_HOME: dir,
    OPENAI_API_KEY: "ambient-secret",
  });

  const answer = await ask({
    harness: "codex",
    model: MODELS.codex,
    system: 'Say "PASS" or\nFAIL.',
    prompt: "Does it pass?",
    images: [join(dir, "secret-view.png")],
  });
  assert.equal(answer.output, "PASS - ok");
  assert.equal(answer.tokenUsage.prompt, 100);
  assert.equal(answer.tokenUsage.completion, 9);

  const seen = JSON.parse(await readFile(seenPath, "utf8"));
  assert.match(seen.stdin, /Does it pass\?/);
  assert.equal(seen.bytes, "png-bytes");
  assert.doesNotMatch(seen.image, /secret-view/);
  assert.equal(seen.login, '{"login": "shared"}');
  assert.deepEqual(seen.keys, []);
  const { parse } = await import("smol-toml");
  const config = parse(seen.toml);
  assert.equal(config.developer_instructions, 'Say "PASS" or\nFAIL.');
  const permissions = /** @type {Record<string, Record<string, unknown>>} */ (
    config.permissions
  );
  assert.deepEqual(
    { .../** @type {Record<string, unknown>} */ (permissions.judge.filesystem) },
    {
      ":minimal": "read",
      [`${join(seen.image, "..")}/**`]: "read",
      [codex]: "read",
    },
  );
  await assert.rejects(() => access(seen.HOME));
  await assert.rejects(() => access(seen.image));
});
