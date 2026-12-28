/**
 * Promptfoo's Antigravity judge (`dev/ts/lib/harnesses/antigravity-judge.ts`) end to end
 * under Node, with a stand-in `agy` and no model.
 */
const assert = require("node:assert/strict");
const {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} = require("node:fs/promises");
const { homedir, tmpdir } = require("node:os");
const { delimiter, join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { test } = require("node:test");

const PROVIDER = pathToFileURL(
  resolve(__dirname, "../../ts/lib/harnesses/antigravity-judge.ts"),
).href;

// Records how it was run, and what the tool gate in its home says of each call.
const AGY = `#!/usr/bin/env node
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

test("Promptfoo loads AntigravityJudge, which grades in an isolated home", async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "leaf-agy-grader-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const seenPath = join(dir, "seen.json");
  const screenshots = join(dir, "screenshots");
  await mkdir(join(dir, "bin"));
  await mkdir(screenshots);
  await writeFile(join(screenshots, "page.png"), "png");
  await writeFile(join(dir, "secret.txt"), "secret");
  await writeFile(
    join(dir, "bin", "agy"),
    AGY.replaceAll("SEEN", JSON.stringify(seenPath)),
    { mode: 0o755 },
  );
  const calls = [
    { name: "read_file", args: { Path: join(screenshots, "page.png") } },
    { name: "finish" },
    { name: "read_file", args: { Path: join(dir, "secret.txt") } },
    { name: "read_file", args: { Path: join(screenshots, "..", "secret.txt") } },
    { name: "search_web", args: {} },
  ];
  await writeFile(`${seenPath}.calls`, JSON.stringify({ calls }));
  const { PATH, GEMINI_API_KEY } = process.env;
  t.after(() => {
    process.env.PATH = PATH;
    if (GEMINI_API_KEY === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = GEMINI_API_KEY;
  });
  process.env.PATH = `${join(dir, "bin")}${delimiter}${PATH}`;
  process.env.GEMINI_API_KEY = "ambient-secret";

  const { loadApiProvider } = await import("promptfoo");
  const schema = { type: "object", properties: { pass: { type: "boolean" } } };
  const provider = await loadApiProvider(PROVIDER, {
    options: {
      config: { model: "gemini-4-neon-high", screenshots, output_schema: schema },
    },
  });
  const result = await provider.callApi("Grade this sample.");
  assert.ifError(result.error);
  assert.deepEqual(JSON.parse(result.output), { pass: true, score: 1, reason: "ok" });
  assert.deepEqual(result.tokenUsage, {
    prompt: 150,
    completion: 20,
    cached: 50,
    total: 170,
  });
  assert.equal(result.cost, 0.000608);

  const seen = JSON.parse(await readFile(seenPath, "utf8"));
  assert.deepEqual(seen.decisions, ["allow", "allow", "deny", "deny", "deny"]);
  assert.deepEqual(JSON.parse(seen.stdin), {
    event: "user",
    message: { content: "Grade this sample." },
  });
  assert.notEqual(seen.home, homedir());
  assert.equal(seen.key, null);
  assert.deepEqual(
    JSON.parse(seen.argv[seen.argv.indexOf("--json-schema") + 1]),
    schema,
  );
  assert.equal(seen.argv[seen.argv.indexOf("--add-dir") + 1], screenshots);
  assert.ok(!seen.argv.join(" ").includes(resolve(__dirname, "../../..")));
});
