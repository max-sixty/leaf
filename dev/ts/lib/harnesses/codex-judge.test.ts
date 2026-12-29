import * as fs from "node:fs";
import * as path from "node:path";
import { ConfigProvider, Effect } from "effect";
import { parse } from "smol-toml";
import { expect, it } from "vitest";
import { useTempDirs } from "../../test-helpers.ts";
import { codexJudgeConfig, judgeToml } from "./codex-judge.ts";

const makeTempDir = useTempDirs("leaf-judge-");

it("grants a judge its runtime, its screenshots and codex, and nothing else", () => {
  const shots = makeTempDir('leaf-"shots-');
  const system = 'Grade "strictly".\nSay why.';
  const config = parse(judgeToml("/opt/codex", { screenshots: shots, system }));
  expect(config).toEqual({
    web_search: "disabled",
    default_permissions: "judge",
    developer_instructions: system,
    features: { apps: false },
    permissions: {
      judge: {
        filesystem: {
          ":minimal": "read",
          [`${shots}/**`]: "read",
          "/opt/codex": "read",
        },
      },
    },
  });
  const text = parse(judgeToml("/opt/codex", { screenshots: null }));
  expect(text["permissions"]).toEqual({
    judge: { filesystem: { ":minimal": "read", "/opt/codex": "read" } },
  });
  expect(text).not.toHaveProperty("developer_instructions");
});

it("points Promptfoo's provider at a home that shares the host's login", async () => {
  const dir = makeTempDir();
  const codex = path.join(dir, "codex");
  fs.writeFileSync(codex, "#!/bin/sh\n", { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "auth.json"), "{}");
  const home = path.join(dir, "home");
  const schema = { type: "object" };
  const config = await Effect.runPromise(
    codexJudgeConfig(home, { model: "gpt-x", output_schema: schema }).pipe(
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ PATH: dir, CODEX_HOME: dir }),
        ),
      ),
    ),
  );
  const CODEX_HOME = path.join(home, ".codex");
  expect(config).toEqual({
    model: "gpt-x",
    codex_path_override: codex,
    skip_codex_version_check: true,
    output_schema: schema,
    working_dir: home,
    skip_git_repo_check: true,
    cli_env: { HOME: home, CODEX_HOME },
  });
  // A link, so that a refreshed login reaches the host.
  expect(fs.readlinkSync(path.join(CODEX_HOME, "auth.json"))).toBe(
    path.join(dir, "auth.json"),
  );
  expect(fs.readFileSync(path.join(CODEX_HOME, "config.toml"), "utf8")).toBe(
    judgeToml(codex, {}),
  );
});

it("Promptfoo can grade through the installed Codex SDK", async () => {
  const { loadApiProvider } = await import("promptfoo");
  const home = makeTempDir("leaf-codex-grader-");
  // The SDK streams the prompt to the CLI and closes stdin when it is done.
  const cli = path.join(home, "codex");
  fs.writeFileSync(cli, "#!/bin/sh\ncat >/dev/null\n", { mode: 0o755 });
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
  try {
    const result = await provider.callApi("Grade this sample.");
    expect(result.error).toBeUndefined();
  } finally {
    await provider.cleanup?.();
  }
});
