const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");

test("Promptfoo can grade through the installed Codex SDK", async (t) => {
  const { loadApiProvider } = await import("promptfoo");
  const home = await mkdtemp(join(tmpdir(), "leaf-codex-grader-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const provider = await loadApiProvider("openai:codex-sdk", {
    options: {
      config: {
        working_dir: home,
        skip_git_repo_check: true,
        cli_env: { HOME: home, CODEX_HOME: home },
        // Promptfoo checks the SDK on the first turn, before it starts the CLI.
        codex_path_override: "/usr/bin/true",
        skip_codex_version_check: true,
      },
    },
  });
  t.after(() => provider.cleanup());
  const result = await provider.callApi("");
  assert.ifError(result.error);
});
