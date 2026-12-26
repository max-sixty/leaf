/** What an agent learns of the commands from `--help` alone. */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { runMainCli } from "./cli-test-helpers";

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
        const alone = yield* runMainCli([flag]);
        assert.deepStrictEqual(yield* runMainCli([flag, "extra"]), alone);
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
      assert.include(help, `(default: ${header})`);
      assert.include(help, `(default: '${prefix}')`);
      assert.include(help, `(default: ${remaining})`);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
