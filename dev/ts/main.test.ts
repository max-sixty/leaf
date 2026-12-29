/** Dispatch and `--help` parity across `dev/leaf-dev` and `uv run leaf-dev`. */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { describe, expect, it } from "vitest";
import { preprocessCommandArgs } from "../../server/platform/cli-presenter.ts";
import { forwardsOptions, separateForwarded } from "./lib/cli.ts";
import { REPO_ROOT } from "./lib/repo.ts";

const LAUNCHER = path.join(REPO_ROOT, "dev/leaf-dev");

const tsCommands = readdirSync(path.join(REPO_ROOT, "dev/ts/commands"))
  .filter((name) => name.endsWith(".ts") && !name.includes(".test."))
  .map((name) => name.slice(0, -3))
  .sort();

describe("dev/leaf-dev and cli.py dispatch", () => {
  it("lists every TypeScript and Python command identically in --help", () => {
    const viaLauncher = spawnSync(LAUNCHER, ["--help"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    const viaUv = spawnSync("uv", ["run", "--frozen", "leaf-dev", "--help"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(viaLauncher.status).toBe(0);
    expect(viaUv.status).toBe(0);
    for (const cmd of [...tsCommands, "setup"]) {
      expect(viaLauncher.stdout).toContain(cmd);
      expect(viaUv.stdout).toContain(cmd);
    }
  });

  it("execs TypeScript commands identically from dev/leaf-dev and uv run leaf-dev", () => {
    const direct = spawnSync(LAUNCHER, ["effect-census", "--help"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    const bridged = spawnSync(
      "uv",
      ["run", "--frozen", "leaf-dev", "effect-census", "--help"],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    expect(direct.status).toBe(0);
    expect(bridged.status).toBe(0);
    expect(bridged.stdout).toBe(direct.stdout);
  });

  it("runs Python commands via dev/leaf-dev", () => {
    const pyHelp = spawnSync(LAUNCHER, ["setup", "--help"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(pyHelp.status).toBe(0);
    expect(pyHelp.stdout).toContain("browsers");
  });
});

describe("separateForwarded", () => {
  const runCmd = forwardsOptions(
    Command.make(
      "run",
      {
        harness: Flag.optional(Flag.String("harness")),
        model: Flag.optional(Flag.String("model")),
      },
      () => Effect.void,
    ),
  );
  const plainCmd = Command.make("plain", {}, () => Effect.void);
  const root = Command.make("leaf-dev").pipe(
    Command.withSubcommands([runCmd, plainCmd]),
  );
  const prepare = (...args: ReadonlyArray<string>) =>
    separateForwarded(root, preprocessCommandArgs(root, root, [root.name], args));

  it("keeps declared options after forwarded options when paired with preprocessCommandArgs", () => {
    expect(prepare("run", "--repeat", "3", "--harness", "codex", "case-a")).toEqual([
      "run",
      "--harness=codex",
      "--",
      "--repeat",
      "3",
      "case-a",
    ]);
    expect(prepare("run", "case-a", "--repeat", "3", "--model", "sonnet")).toEqual([
      "run",
      "case-a",
      "--model=sonnet",
      "--",
      "--repeat",
      "3",
    ]);
  });

  it("leaves explicit -- separators and non-forwarding commands unchanged", () => {
    expect(prepare("run", "--harness", "codex", "--", "--model", "raw")).toEqual([
      "run",
      "--harness=codex",
      "--",
      "--model",
      "raw",
    ]);
    expect(prepare("plain", "--unknown", "value")).toEqual([
      "plain",
      "--unknown",
      "value",
    ]);
  });
});
