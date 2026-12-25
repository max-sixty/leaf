/** Dispatch and `--help` parity across `dev/leaf-dev` and `uv run leaf-dev`. */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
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
    for (const cmd of [...tsCommands, "bench", "setup", "eval", "suite"]) {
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
    const pyHelp = spawnSync(LAUNCHER, ["bench", "--help"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(pyHelp.status).toBe(0);
    expect(pyHelp.stdout).toContain("bench");
  });
});
