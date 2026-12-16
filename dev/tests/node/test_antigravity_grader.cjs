const assert = require("node:assert/strict");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { test } = require("node:test");

test("Promptfoo loads AntigravityJudge as an agent-rubric provider", async (t) => {
  const { loadApiProvider } = await import("promptfoo");
  const dir = await mkdtemp(join(tmpdir(), "leaf-agy-grader-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Stand in for Python + antigravity_judge.py so no model runs.
  const python = join(dir, "fake-python");
  await writeFile(
    python,
    `#!/bin/sh\ncat >/dev/null\nprintf '%s\\n' '{"output":"{\\"pass\\":true,\\"score\\":1,\\"reason\\":\\"ok\\"}","tokenUsage":{"prompt":10,"completion":5,"total":15}}'\n`,
    { mode: 0o755 },
  );
  const providerPath = pathToFileURL(
    resolve(__dirname, "../../leaf_dev/antigravity_judge.mjs"),
  ).href;
  const provider = await loadApiProvider(providerPath, {
    options: {
      config: {
        model: "gemini-4-neon-high",
        screenshots: null,
        pythonExecutable: python,
      },
    },
  });
  const result = await provider.callApi("Grade this sample.");
  assert.ifError(result.error);
  assert.deepEqual(JSON.parse(result.output), {
    pass: true,
    score: 1,
    reason: "ok",
  });
});
