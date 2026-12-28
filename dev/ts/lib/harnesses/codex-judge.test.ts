import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ConfigProvider, Effect } from "effect";
import { parse } from "smol-toml";
import { expect, it } from "vitest";
import { codexJudgeConfig, judgeToml } from "./codex-judge.ts";

it("grants a judge its runtime, its screenshots and codex, and nothing else", () => {
  const shots = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'leaf-"shots-')));
  try {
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
  } finally {
    fs.rmSync(shots, { recursive: true });
  }
});

it("points Promptfoo's provider at a home that shares the host's login", async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-judge-")));
  try {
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
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
