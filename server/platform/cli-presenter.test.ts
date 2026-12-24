import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Path,
  PlatformError,
  Stdio,
  Terminal,
} from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { ChildProcessSpawner } from "effect/process";
import * as os from "node:os";
import { printsItself, runLeafCommand } from "./cli-presenter";
import { FileLockError } from "./file-lock";
import { detectStderrApart, RefusedError, STDERR_APART_ENV } from "./refusals";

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

const requireInitializedPage = (page: string) =>
  page === "broken"
    ? Effect.fail(new RefusedError({ reason: "page is not initialized" }))
    : Effect.succeed(page);

const makeTestCli = (stdoutLines: Array<string>) => {
  const pageState = Command.make(
    "state",
    {
      page: Argument.String("page"),
      all: Flag.Boolean("all").pipe(Flag.withDefault(false)),
    },
    ({ all, page }) =>
      Effect.gen(function* () {
        const resolved = yield* requireInitializedPage(page);
        stdoutLines.push(JSON.stringify({ page: resolved, all }));
      }),
  ).pipe(Command.withDescription("Print where the page stands."));

  const pageEvents = Command.make(
    "events",
    { page: Argument.String("page") },
    ({ page }) =>
      Effect.gen(function* () {
        const resolved = yield* requireInitializedPage(page);
        stdoutLines.push(JSON.stringify({ seq: 1, page: resolved }));
      }),
  ).pipe(printsItself, Command.withDescription("Print the page's event log."));

  const pageGroup = Command.make("page").pipe(
    Command.withDescription("Create, check, and read pages."),
    Command.withSubcommands([pageState, pageEvents]),
  );

  const hookHidden = Command.make(
    "hook",
    { harness: Flag.String("harness") },
    ({ harness }) =>
      Effect.gen(function* () {
        if (harness === "unsupported") {
          return yield* new RefusedError({ reason: "unknown harness" });
        }
        stdoutLines.push(`raw-hook-output:${harness}`);
      }),
  ).pipe(Command.unlisted, printsItself);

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

  it.effect(
    "renders domain RefusedError on stdout for normal commands and stderr for printsItself commands",
    () =>
      Effect.gen(function* () {
        const stateRun = yield* runCli(["page", "state", "broken"]);
        assert.strictEqual(stateRun.result.exitCode, 1);
        assert.strictEqual(stateRun.stdout.length, 1);
        assert.strictEqual(stateRun.stderr.length, 0);
        const stateParsed = JSON.parse(stateRun.stdout[0]!) as Record<string, unknown>;
        assert.strictEqual(stateParsed.error, "page is not initialized");
        assert.deepStrictEqual(stateParsed.findings, []);

        // Same shared helper called from a printsItself subcommand routes refusal to stderr.
        const eventsRun = yield* runCli(["page", "events", "broken"]);
        assert.strictEqual(eventsRun.result.exitCode, 1);
        assert.strictEqual(eventsRun.stdout.length, 0);
        assert.strictEqual(eventsRun.stderr.length, 1);
        const eventsParsed = JSON.parse(eventsRun.stderr[0]!) as Record<
          string,
          unknown
        >;
        assert.strictEqual(eventsParsed.error, "page is not initialized");
        assert.deepStrictEqual(eventsParsed.findings, []);

        // Usage error on a printsItself subcommand also routes to stderr via HelpDoc.annotations.
        const eventsUsage = yield* runCli(["page", "events", "--bogus"]);
        assert.strictEqual(eventsUsage.result.exitCode, 2);
        assert.strictEqual(eventsUsage.stdout.length, 0);
        assert.strictEqual(eventsUsage.stderr.length, 1);
        const usageParsed = JSON.parse(eventsUsage.stderr[0]!) as Record<
          string,
          unknown
        >;
        assert.include(usageParsed.error as string, "--bogus");
      }),
  );

  it.effect(
    "detectStderrApart honors LEAF_STDERR_APART relay and falls back to stdout/stderr fstat",
    () =>
      Effect.gen(function* () {
        const relayedTrue = yield* detectStderrApart.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnvRecord({ [STDERR_APART_ENV]: "1" }),
            ),
          ),
        );
        assert.isTrue(relayedTrue);

        const relayedFalse = yield* detectStderrApart.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnvRecord({ [STDERR_APART_ENV]: "0" }),
            ),
          ),
        );
        assert.isFalse(relayedFalse);

        const fstatFallback = yield* detectStderrApart.pipe(
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnvRecord({}))),
        );
        assert.isBoolean(fstatFallback);
      }),
  );

  it.effect(
    "turns EPERM/EROFS FileLockError and PlatformError into sandbox JSON refusals under CODEX_SANDBOX or SANDBOX_RUNTIME",
    () =>
      Effect.gen(function* () {
        const runWithError = (
          error: FileLockError | PlatformError.PlatformError,
          env: Record<string, string>,
          options: {
            readonly prints?: boolean;
            readonly stderrApart?: boolean;
          } = {},
        ) =>
          Effect.gen(function* () {
            const stdout: Array<string> = [];
            const stderr: Array<string> = [];
            const base = Command.make("act", {}, () => Effect.fail(error));
            const cmd = options.prints ? base.pipe(printsItself) : base;
            const res = yield* runLeafCommand(cmd, [], {
              version: "0.1.0-test",
              stderrApart: options.stderrApart ?? false,
              sandboxDocs: Effect.succeed("/leaf/skills/leaf/references/harnesses.md"),
              writeStdout: (line) => Effect.sync(() => void stdout.push(line)),
              writeStderr: (line) => Effect.sync(() => void stderr.push(line)),
            }).pipe(
              Effect.provide(
                Layer.mergeAll(
                  CliEnvLayer,
                  ConfigProvider.layer(ConfigProvider.fromEnvRecord(env)),
                ),
              ),
            );
            return { res, stdout, stderr };
          });

        const epermLock = new FileLockError({
          path: "/state/leaf/sessions/abc.delivery.lock",
          operation: "open",
          errno: os.constants.errno.EPERM,
          message: "Failed to open /state/leaf/sessions/abc.delivery.lock: EPERM",
        });

        // FileLockError(EPERM) under CODEX_SANDBOX=seatbelt prints JSON refusal naming the MCP `run` tool.
        const codexRes = yield* runWithError(
          epermLock,
          { CODEX_SANDBOX: "seatbelt" },
          { stderrApart: true },
        );
        assert.strictEqual(codexRes.res.exitCode, 1);
        assert.strictEqual(codexRes.stdout.length, 1);
        const codexJson = JSON.parse(codexRes.stdout[0]!) as Record<string, unknown>;
        assert.include(String(codexJson["error"]), "CODEX_SANDBOX=seatbelt");
        assert.include(
          String(codexJson["error"]),
          "`run` tool of the `leaf` MCP server",
        );
        assert.include(
          String(codexJson["error"]),
          "/leaf/skills/leaf/references/harnesses.md",
        );
        assert.deepStrictEqual(codexJson["findings"], []);
        assert.strictEqual(codexRes.stderr.length, 1);
        assert.include(codexRes.stderr[0]!, "leaf: ");

        // PlatformError wrapping EROFS under SANDBOX_RUNTIME=1 routes to stderr for printsItself commands.
        const erofsErr = PlatformError.systemError({
          _tag: "Unknown",
          module: "FileSystem",
          method: "open",
          pathOrDescriptor: "/state/leaf/sessions/a.tmp",
          cause: Object.assign(new Error("EROFS: read-only file system"), {
            code: "EROFS",
            errno: -os.constants.errno.EROFS,
          }),
        });
        const claudeRes = yield* runWithError(
          erofsErr,
          { SANDBOX_RUNTIME: "1" },
          { prints: true },
        );
        assert.strictEqual(claudeRes.res.exitCode, 1);
        assert.deepStrictEqual(claudeRes.stdout, []);
        assert.strictEqual(claudeRes.stderr.length, 1);
        const claudeJson = JSON.parse(claudeRes.stderr[0]!) as Record<string, unknown>;
        assert.include(String(claudeJson["error"]), "SANDBOX_RUNTIME=1");
        assert.include(String(claudeJson["error"]), "rerun it outside the sandbox");

        // Outside any sandbox, EPERM re-fails unchanged (never swallowed).
        const outside = yield* Effect.flip(runWithError(epermLock, {}));
        assert.strictEqual(outside, epermLock);

        // Ordinary EACCES even inside a sandbox is not a sandbox refusal and re-fails unchanged.
        const eaccesErr = PlatformError.systemError({
          _tag: "PermissionDenied",
          module: "FileSystem",
          method: "open",
          pathOrDescriptor: "/root/secret",
          cause: Object.assign(new Error("EACCES: permission denied"), {
            code: "EACCES",
            errno: -os.constants.errno.EACCES,
          }),
        });
        const eaccesRes = yield* Effect.flip(
          runWithError(eaccesErr, { CODEX_SANDBOX: "seatbelt" }),
        );
        assert.strictEqual(eaccesRes, eaccesErr);
      }),
  );
});
