import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path, Stdio, Terminal } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { ChildProcessSpawner } from "effect/process";
import { RefusedError, runLeafCommand } from "./cli-presenter";

const CliEnvLayer = Layer.mergeAll(
  FileSystem.layerNoop({}),
  Path.layer,
  Stdio.layerTest({}),
  Layer.succeed(
    Terminal.Terminal,
    Terminal.make({
      columns: Effect.succeed(80),
      rows: Effect.succeed(24),
      size: Effect.die("unused"),
      readInput: Effect.die("unused"),
      readLine: Effect.die("unused"),
      display: () => Effect.void,
    }),
  ),
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(() => Effect.die("unused")),
  ),
);

const makeTestCli = (stdoutLines: Array<string>) => {
  const pageState = Command.make(
    "state",
    {
      page: Argument.String("page"),
      all: Flag.Boolean("all").pipe(Flag.withDefault(false)),
    },
    ({ all, page }) =>
      Effect.gen(function* () {
        if (page === "broken") {
          return yield* new RefusedError({
            reason: "page is not initialized",
            findings: [{ code: "not-initialized", page }],
          });
        }
        stdoutLines.push(JSON.stringify({ page, all }));
      }),
  ).pipe(Command.withDescription("Print where the page stands."));

  const pageGroup = Command.make("page").pipe(
    Command.withDescription("Create, check, and read pages."),
    Command.withSubcommands([pageState]),
  );

  const hookHidden = Command.make(
    "hook",
    { harness: Flag.String("harness") },
    ({ harness }) =>
      Effect.gen(function* () {
        if (harness === "unsupported") {
          return yield* new RefusedError({
            reason: "unknown harness",
            printsItself: true,
          });
        }
        stdoutLines.push(`raw-hook-output:${harness}`);
      }),
  ).pipe(Command.unlisted);

  return Command.make("leaf").pipe(
    Command.withDescription("Build and run interactive pages."),
    Command.withSubcommands([pageGroup, hookHidden]),
  );
};

const runCli = (
  args: ReadonlyArray<string>,
  options?: { readonly stderrApart?: boolean },
) =>
  Effect.gen(function* () {
    const stdout: Array<string> = [];
    const stderr: Array<string> = [];
    const cli = makeTestCli(stdout);

    const result = yield* runLeafCommand(cli, args, {
      version: "0.1.0-test",
      printsItself: new Set(["hook"]),
      stderrApart: options?.stderrApart ?? false,
      writeStdout: (line) => Effect.sync(() => void stdout.push(line)),
      writeStderr: (line) => Effect.sync(() => void stderr.push(line)),
    });

    return { result, stdout, stderr };
  }).pipe(Effect.provide(CliEnvLayer));

describe("Leaf CLI Presenter + CliConfig + Command.unlisted", () => {
  it.effect(
    "emits a single JSON refusal to stdout (never raw help text) on invalid invocations",
    () =>
      Effect.gen(function* () {
        const { result, stderr, stdout } = yield* runCli([
          "page",
          "state",
          "--bogus-flag",
          "/tmp/p",
        ]);

        assert.strictEqual(result.exitCode, 2);
        assert.strictEqual(stdout.length, 1);
        assert.strictEqual(stderr.length, 0);

        const parsed = JSON.parse(stdout[0]!) as Record<string, unknown>;
        assert.isString(parsed.error);
        assert.include(parsed.error as string, "--bogus-flag");
        assert.deepStrictEqual(parsed.findings, []);
        assert.isString(parsed.usage);
        assert.notInclude(stdout[0]!, "DESCRIPTION");
      }),
  );

  it.effect(
    "prints a separate human refusal line on stderr when stderrApart is true",
    () =>
      Effect.gen(function* () {
        const { result, stderr, stdout } = yield* runCli(["page", "state"], {
          stderrApart: true,
        });

        assert.strictEqual(result.exitCode, 2);
        assert.strictEqual(stdout.length, 1);
        const parsed = JSON.parse(stdout[0]!) as Record<string, unknown>;
        assert.include(parsed.error as string, "page");

        assert.strictEqual(stderr.length, 1);
        assert.include(stderr[0]!, "leaf: ");
        assert.include(stderr[0]!, "usage: ");
      }),
  );

  it.effect(
    "rejects trimmed Effect CLI built-ins (--wizard, --completions, --log-level) as JSON refusals",
    () =>
      Effect.gen(function* () {
        for (const flag of ["--wizard", "--completions=bash", "--log-level=debug"]) {
          const { result, stdout } = yield* runCli(["page", "state", flag, "/tmp/p"]);
          assert.strictEqual(result.exitCode, 2);
          assert.strictEqual(stdout.length, 1);
          const parsed = JSON.parse(stdout[0]!) as Record<string, unknown>;
          assert.isString(parsed.error);
        }
      }),
  );

  it.effect(
    "keeps explicit --help, --version, and bare group help as plain text on stdout",
    () =>
      Effect.gen(function* () {
        const versionRun = yield* runCli(["--version"]);
        assert.strictEqual(versionRun.result.exitCode, 0);
        assert.deepStrictEqual(versionRun.stdout, ["leaf 0.1.0-test"]);

        const helpRun = yield* runCli(["--help"]);
        assert.strictEqual(helpRun.result.exitCode, 0);
        assert.include(helpRun.stdout.join("\n"), "USAGE");
        assert.include(helpRun.stdout.join("\n"), "page");

        const bareGroup = yield* runCli(["page"]);
        assert.strictEqual(bareGroup.result.exitCode, 0);
        assert.include(bareGroup.stdout.join("\n"), "state");
      }),
  );

  it.effect(
    "hides Command.unlisted commands from --help and typo suggestions while still executing them",
    () =>
      Effect.gen(function* () {
        const helpRun = yield* runCli(["--help"]);
        assert.notInclude(helpRun.stdout.join("\n"), "hook");

        const typoRun = yield* runCli(["hoo"]);
        assert.strictEqual(typoRun.result.exitCode, 2);
        assert.notInclude(typoRun.stdout[0]!, "hook");

        const okRun = yield* runCli(["hook", "--harness", "claude-code"]);
        assert.strictEqual(okRun.result.exitCode, 0);
        assert.deepStrictEqual(okRun.stdout, ["raw-hook-output:claude-code"]);

        const badHook = yield* runCli(["hook"]);
        assert.strictEqual(badHook.result.exitCode, 2);
        assert.strictEqual(badHook.stdout.length, 0);
        assert.strictEqual(badHook.stderr.length, 1);
        const parsed = JSON.parse(badHook.stderr[0]!) as Record<string, unknown>;
        assert.include(parsed.error as string, "--harness");

        const refusedHook = yield* runCli(["hook", "--harness", "unsupported"]);
        assert.strictEqual(refusedHook.result.exitCode, 1);
        assert.strictEqual(refusedHook.stdout.length, 0);
        assert.strictEqual(refusedHook.stderr.length, 1);
        const parsedRefused = JSON.parse(refusedHook.stderr[0]!) as Record<
          string,
          unknown
        >;
        assert.strictEqual(parsedRefused.error, "unknown harness");
      }),
  );

  it.effect("renders domain RefusedError as Leaf JSON refusal with findings", () =>
    Effect.gen(function* () {
      const { result, stdout } = yield* runCli(["page", "state", "broken"]);
      assert.strictEqual(result.exitCode, 1);
      assert.strictEqual(stdout.length, 1);
      const parsed = JSON.parse(stdout[0]!) as Record<string, unknown>;
      assert.strictEqual(parsed.error, "page is not initialized");
      assert.deepStrictEqual(parsed.findings, [
        { code: "not-initialized", page: "broken" },
      ]);
    }),
  );
});
