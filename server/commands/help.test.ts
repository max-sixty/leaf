/** What an agent learns of the commands from `--help` alone. */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { pluginRoot } from "../storage/files";
import { runMainCli, runMainProcess } from "./cli-test-helpers";

const rows = (help: string, section: string): ReadonlyArray<string> =>
  help
    .split(`\n${section}\n`)[1]
    ?.split("\n\n")[0]!
    .split("\n")
    .filter((line) => line.length > 0) ?? [];

const helpOf = (command: string) =>
  runMainCli([...command.split(" ").filter(Boolean), "--help"]).pipe(
    Effect.map(({ exitCode, stderr, stdout }) => {
      assert.strictEqual(exitCode, 0, stderr);
      return stdout;
    }),
  );

describe("leaf --help", () => {
  it.live("--version and --root are flags of leaf alone", () =>
    Effect.gen(function* () {
      const help = yield* helpOf("");
      for (const flag of ["--version", "--root"]) {
        assert.include(help, flag);
        const refused = yield* runMainCli(["page", "list", flag]);
        assert.strictEqual(refused.exitCode, 2, refused.stdout);
        assert.include(JSON.parse(refused.stdout).error, `Unrecognized flag: ${flag}`);
        const alone = yield* runMainProcess([flag]);
        assert.deepStrictEqual(yield* runMainProcess([flag, "extra"]), alone);
      }
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("describes every argument and flag, and names only commands there are", () =>
    Effect.gen(function* () {
      const helps = new Map<string, string>();
      let level = [""];
      while (level.length > 0) {
        const read = yield* Effect.forEach(
          level,
          (command) =>
            helpOf(command).pipe(Effect.map((help) => [command, help] as const)),
          { concurrency: 4 },
        );
        level = [];
        for (const [command, help] of read) {
          helps.set(command, help);
          for (const row of rows(help, "SUBCOMMANDS")) {
            level.push(`${command} ${row.trim().split(" ")[0]}`.trim());
          }
        }
      }
      assert.isTrue(helps.has("thread reply"));
      for (const harnessOnly of ["hook", "session-end", "codex"]) {
        assert.isFalse(helps.has(harnessOnly), harnessOnly);
      }
      for (const [command, help] of helps) {
        const [, ...lines] = help.split("\n");
        assert.deepStrictEqual(
          lines.filter((line) => line.endsWith("...")),
          [],
          `truncated summary in leaf ${command} --help`,
        );
        for (const row of [...rows(help, "ARGUMENTS"), ...rows(help, "FLAGS")]) {
          assert.match(
            row,
            /^ {2}\S.*?(?: {2,}| (?:string|integer|choice) )\S+ \S/,
            `leaf ${command}: ${row}`,
          );
        }
        for (const [, named] of help.matchAll(/`leaf ([a-z]+(?: [a-z]+)?)/g)) {
          assert.isTrue(helps.has(named!), `leaf ${command} names leaf ${named}`);
        }
      }

      // The shipped skill's `allowed-tools` approves only the commands a page needs,
      // naming `--help` for every group and command it leaves to ask the user.
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const skillText = yield* fs.readFileString(
        pathService.join(yield* pluginRoot(), "skills", "leaf", "SKILL.md"),
      );
      const frontmatter = skillText.split("---")[1]!;
      const allowedTools = [...frontmatter.matchAll(/^\s*-\s+(.+?)\s*$/gm)].map(
        (m) => m[1]!,
      );

      const groups = new Set<string>();
      const visibleCommands = new Map<string, boolean>();
      for (const [command, help] of helps) {
        if (command === "") continue;
        const isGroup = rows(help, "SUBCOMMANDS").length > 0;
        const fullName = `leaf ${command}`;
        visibleCommands.set(fullName, isGroup);
        if (isGroup) groups.add(fullName);
      }

      const approved = new Set(
        allowedTools
          .filter((entry) => entry.startsWith("Bash(") && entry.endsWith(":*)"))
          .map((entry) => entry.slice("Bash(".length, -":*)".length)),
      );
      const asks = new Set(
        [...visibleCommands.keys()].filter(
          (name) =>
            ![...approved].some((prefix) => `${name} `.startsWith(`${prefix} `)),
        ),
      );
      const nonPrefixEntries = new Set(
        allowedTools.filter(
          (entry) =>
            !(
              entry.startsWith("Bash(") &&
              entry.endsWith(":*)") &&
              approved.has(entry.slice("Bash(".length, -":*)".length))
            ),
        ),
      );
      assert.deepStrictEqual(
        nonPrefixEntries,
        new Set([
          "Bash(leaf --help)",
          "Bash(leaf --root)",
          "Bash(leaf --version)",
          ...[...asks].map((name) => `Bash(${name} --help)`),
          "Read(~/.local/state/leaf/screenshots/**)",
          "Read(/${CLAUDE_SKILL_DIR}/**)",
        ]),
      );
      assert.deepStrictEqual(
        new Set([...approved].filter((name) => !visibleCommands.has(name))),
        new Set(["jq", "mktemp"]),
      );
      assert.deepStrictEqual(
        new Set([...asks].filter((name) => !groups.has(name))),
        new Set([
          "leaf connection bind",
          "leaf file bind",
          "leaf package init",
          "leaf package install",
          "leaf package run",
          "leaf package types",
          "leaf page export",
          "leaf page try",
        ]),
      );

      // Every command that takes a body offers both --text and --file (except short-line
      // status flags on `task create` and `task status`).
      const shortLineOnly = new Set(["task create", "task status"]);
      const bodyCommands = new Set<string>();
      for (const [command, help] of helps) {
        const flags = rows(help, "FLAGS").map((row) => row.trim().split(/\s+/)[0]!);
        const hasText = flags.includes("--text");
        const hasFile = flags.includes("--file");
        if (hasFile) {
          assert.isTrue(hasText, `leaf ${command} has --file without --text`);
          bodyCommands.add(command);
        } else if (hasText && !shortLineOnly.has(command)) {
          assert.fail(`leaf ${command} has --text without --file`);
        }
      }
      assert.isTrue(bodyCommands.has("thread reply"));
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("states the defaults that `connection bind` binds with", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-help-" });
      const page = pathService.join(dir, "page");
      const env = {
        XDG_STATE_HOME: pathService.join(dir, "state"),
        API_KEY: "made-up",
      };
      assert.strictEqual(
        (yield* runMainCli(["page", "init", page], { env })).exitCode,
        0,
      );
      const bound = yield* runMainCli(
        [
          ...["connection", "bind", page, "api", "https://api.example.com"],
          ...["--credential-env", "API_KEY"],
        ],
        { env },
      );
      assert.strictEqual(bound.exitCode, 0, bound.stdout);
      const { header, prefix, remaining } = JSON.parse(bound.stdout);
      const help = yield* helpOf("connection bind");
      assert.include(help, `(default: ${JSON.stringify(header)})`);
      assert.include(help, `(default: ${JSON.stringify(prefix)})`);
      assert.include(help, `(default: ${remaining})`);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
