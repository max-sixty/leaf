/** What `dev/leaf-dev` lists, runs and refuses. */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import { Command, Flag } from "effect/cli";
import { describe, expect, it } from "vitest";
import { preprocessCommandArgs } from "../../server/platform/cli-presenter.ts";
import { forwardsOptions, separateForwarded } from "./lib/cli.ts";
import { REPO_ROOT } from "./lib/repo.ts";

const leafDev = (...args: ReadonlyArray<string>) =>
  spawnSync(path.join(REPO_ROOT, "dev/leaf-dev"), args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });

const commands = readdirSync(path.join(REPO_ROOT, "dev/ts/commands"))
  .filter((name) => name.endsWith(".ts") && !name.includes(".test."))
  .map((name) => name.slice(0, -3))
  .sort();

describe("dev/leaf-dev", () => {
  it.each([["--help"], ["-h"], []])("lists every command given %s", (...args) => {
    const { status, stdout } = leafDev(...args);
    expect(status).toBe(0);
    const listed = stdout.split("SUBCOMMANDS\n")[1]!.trimEnd().split("\n");
    expect(listed.map((line) => /^ {2}(\S+) {2,}\S/.exec(line)?.[1])).toEqual(commands);
    expect(commands).toEqual(expect.arrayContaining(["eval", "setup"]));
  });

  it("describes one command", () => {
    const { status, stdout } = leafDev("setup", "--help");
    expect(status).toBe(0);
    expect(stdout).toContain("leaf-dev setup");
    expect(stdout).toContain("browsers");
  });

  it("refuses a name that is no command", () => {
    for (const name of ["nope", "setup.test", "_suite/flake"]) {
      const { status, stderr } = leafDev(name);
      expect(status).toBe(1);
      expect(stderr).toContain(`Unknown subcommand "${name}"`);
    }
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
