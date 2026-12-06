const assert = require("node:assert/strict");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");

test("Promptfoo can grade through the installed Codex SDK", async (t) => {
  const { loadApiProvider } = await import("promptfoo");
  const home = await mkdtemp(join(tmpdir(), "leaf-codex-grader-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  // The SDK streams the prompt to the CLI and closes stdin when it is done.
  const cli = join(home, "codex");
  await writeFile(cli, "#!/bin/sh\ncat >/dev/null\n", { mode: 0o755 });
  const provider = await loadApiProvider("openai:codex-sdk", {
    options: {
      config: {
        working_dir: home,
        skip_git_repo_check: true,
        cli_env: { HOME: home, CODEX_HOME: home },
        // Promptfoo checks the SDK on the first turn, before it starts the CLI.
        codex_path_override: cli,
        skip_codex_version_check: true,
      },
    },
  });
  t.after(() => provider.cleanup());
  const result = await provider.callApi("Grade this sample.");
  assert.ifError(result.error);
});
