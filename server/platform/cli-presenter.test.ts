import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Path,
  Schema,
  Stdio,
  Stream,
  Terminal,
} from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { ChildProcessSpawner } from "effect/process";
import * as childProcess from "node:child_process";
import * as nodeFs from "node:fs";
import * as net from "node:net";
import { printsItself, runLeafCommand } from "./cli-presenter";
import { jsonlLine, linesCommand, resultCommand } from "./command-result";
import { KERNEL_PROTOCOL } from "./leases";
import { detectStderrApart, RefusedError, STDERR_APART_ENV } from "./refusals";
import { STDIN_PIPED_ENV } from "./util";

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

  it.effect("ends --help with the fields of what a command declares it prints", () =>
    Effect.gen(function* () {
      const Reply = Schema.Struct({ ref: Schema.String }).annotate({
        identifier: "Reply",
      });
      const Status = Schema.Struct({
        action: Schema.Literals(["done", "failed"]),
      }).annotate({ identifier: "Status" });
      const show = resultCommand(
        "show",
        {},
        Schema.Struct({
          rows: Schema.Array(
            Schema.Struct({
              answer: Schema.NullOr(Schema.Union([Reply, Status])).annotateKey({
                description: "null once it ends",
              }),
              ids: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.String))),
              counts: Schema.Record(Schema.String, Schema.Int),
            }),
          ),
        }),
        () => Effect.succeed({ rows: [] }),
      );
      const either = resultCommand("either", {}, Schema.Union([Reply, Status]), () =>
        Effect.succeed({ ref: "a" }),
      );
      const tail = linesCommand(
        "tail",
        {},
        Schema.StructWithRest(Schema.Struct({ seq: Schema.Int }), [
          Schema.Record(Schema.String, Schema.Unknown),
        ]),
        () => Stream.empty,
      );
      const leaf = Command.make("leaf").pipe(
        Command.withSubcommands([show, either, tail]),
      );
      const helpOf = Effect.fnUntraced(function* (name: string) {
        const lines: Array<string> = [];
        yield* runLeafCommand(leaf, [name, "--help"], {
          version: "test",
          writeStdout: (line) => Effect.sync(() => void lines.push(line)),
        });
        return lines.join("\n").replace(/^.*?\n(?=RESULT|EACH LINE)/s, "");
      });
      const types = `

TYPES
  Reply: object
    ref: string
  Status: object
    action: "done" | "failed"`;
      assert.strictEqual(
        yield* helpOf("show"),
        `RESULT
  rows: object[]
    answer: Reply | Status | null — null once it ends
    ids?: (string | null)[]
    counts: {[key]: integer}${types}`,
      );
      assert.strictEqual(yield* helpOf("either"), `RESULT\n  Reply | Status${types}`);
      assert.strictEqual(
        yield* helpOf("tail"),
        "EACH LINE\n  seq: integer\n  [key]: any",
      );

      // resultCommand routes output through writeStdout and indents only when prettyJson is true.
      const compact: Array<string> = [];
      yield* runLeafCommand(leaf, ["either"], {
        version: "test",
        writeStdout: (line) => Effect.sync(() => void compact.push(line)),
      });
      assert.deepStrictEqual(compact, ['{"ref":"a"}']);

      const pretty: Array<string> = [];
      yield* runLeafCommand(leaf, ["either"], {
        version: "test",
        prettyJson: true,
        writeStdout: (line) => Effect.sync(() => void pretty.push(line)),
      });
      assert.deepStrictEqual(pretty, ['{\n  "ref": "a"\n}']);
    }).pipe(Effect.provide(CliEnvLayer)),
  );

  it("escapes U+2028, U+2029, and U+0085 in jsonlLine so every object is one physical line", () => {
    const raw = {
      id: "e1",
      kind: "comment",
      text: "line1\u2028line2\u2029line3\u0085line4\nline5",
    };
    const line = jsonlLine(raw);
    assert.notInclude(line, "\n");
    assert.notInclude(line, "\r");
    assert.notInclude(line, "\u2028");
    assert.notInclude(line, "\u2029");
    assert.notInclude(line, "\u0085");
    assert.include(line, "\\u2028");
    assert.include(line, "\\u2029");
    assert.include(line, "\\u0085");
    assert.deepStrictEqual(JSON.parse(line), raw);
  });

  it.live(
    "reads piped stdin from a FIFO pipe and ignores an open Unix domain socket immediately",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-stdin-fd-" });
        const pageDir = pathService.join(dir, "page");
        yield* fs.makeDirectory(pageDir);
        yield* fs.writeFileString(pathService.join(pageDir, "events.jsonl"), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default"],
          }),
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Stdin</title></head><body><p>Hi</p></body></html>",
        );

        const mainTs = pathService.resolve(import.meta.dirname, "../main.ts");
        const cleanEnv: NodeJS.ProcessEnv = {
          ...Object.fromEntries(
            Object.entries(Bun.env).filter(
              ([k]) => k !== STDIN_PIPED_ENV && k !== STDERR_APART_ENV,
            ),
          ),
          XDG_STATE_HOME: pathService.join(dir, "state"),
        };

        // 1. An open Unix socketpair held by the caller returns no body immediately instead of blocking.
        const sockPath = pathService.join(dir, "held.sock");
        const accepted = yield* Deferred.make<net.Socket>();
        const server = yield* Effect.acquireRelease(
          Effect.callback<net.Server>((resume) => {
            const srv = net.createServer((peer) => {
              Deferred.doneUnsafe(accepted, Effect.succeed(peer));
            });
            srv.listen(sockPath, () => resume(Effect.succeed(srv)));
          }),
          (srv) =>
            Effect.sync(() => {
              srv.close();
            }),
        );
        void server;

        const client = yield* Effect.acquireRelease(
          Effect.callback<net.Socket>((resume) => {
            const sock = net.createConnection(sockPath, () =>
              resume(Effect.succeed(sock)),
            );
          }),
          (sock) => Effect.sync(() => sock.destroy()),
        );
        const peer = yield* Deferred.await(accepted);
        yield* Effect.addFinalizer(() => Effect.sync(() => peer.destroy()));

        const sockFd = (client as unknown as { _handle?: { fd: number } })._handle?.fd;
        assert.isNumber(sockFd);
        assert.isTrue(nodeFs.fstatSync(sockFd!).isSocket());

        const fromSocket = childProcess.spawnSync(
          process.execPath,
          ["--no-install", mainTs, "page", "stamp", pageDir],
          {
            stdio: [sockFd!, "pipe", "pipe"],
            env: cleanEnv,
            encoding: "utf8",
            timeout: 15_000,
          },
        );
        assert.isUndefined(fromSocket.error);
        assert.strictEqual(
          fromSocket.status,
          1,
          fromSocket.stderr || fromSocket.stdout,
        );
        assert.include(JSON.parse(fromSocket.stdout).error, "empty text");

        // 2. A real FIFO pipe supplies the body without LEAF_STDIN_PIPED.
        const fromPipe = childProcess.spawnSync(
          "/bin/sh",
          [
            "-c",
            'printf "Checked the label row." | "$1" --no-install "$2" page stamp "$3"',
            "_",
            process.execPath,
            mainTs,
            pageDir,
          ],
          {
            env: cleanEnv,
            encoding: "utf8",
            timeout: 15_000,
          },
        );
        assert.isUndefined(fromPipe.error);
        assert.strictEqual(fromPipe.status, 0, fromPipe.stderr || fromPipe.stdout);
        assert.strictEqual(JSON.parse(fromPipe.stdout).text, "Checked the label row.");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  for (const [redirect, refusal] of [
    ["", "json"],
    ["2>&1 | cat", "json"],
    [">/dev/null", "words"],
    ["| cut -c1-9", "words"],
    [">/dev/null 2>&1", "nothing"],
    ["2>&-", "json"],
  ] as const) {
    it.live(
      `preserves refusal (${refusal}) across shell redirection '${redirect || "(none)"}'`,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.realPath(
            yield* fs.makeTempDirectoryScoped({ prefix: "leaf-redir-" }),
          );
          const missing = pathService.join(dir, "missing");
          const mainTs = pathService.resolve(import.meta.dirname, "../main.ts");
          const cleanEnv: NodeJS.ProcessEnv = {
            ...Object.fromEntries(
              Object.entries(Bun.env).filter(([k]) => k !== STDERR_APART_ENV),
            ),
            XDG_STATE_HOME: pathService.join(dir, "state"),
          };

          // `exec 2>&1` merges shell stdout+stderr into one fd before applying the
          // user's redirection, matching how a harness captures combined output.
          const script = `exec 2>&1; "$1" --no-install "$2" page state "$3" ${redirect}`;
          const done = childProcess.spawnSync(
            "/bin/sh",
            ["-c", script, "_", process.execPath, mainTs, missing],
            {
              env: cleanEnv,
              encoding: "utf8",
              timeout: 15_000,
            },
          );
          assert.isUndefined(done.error);
          assert.strictEqual(
            done.status,
            redirect.includes("|") ? 0 : 1,
            done.stdout + done.stderr,
          );
          const shown = done.stdout;
          if (refusal === "json") {
            assert.include(JSON.parse(shown).error, "no page at");
          } else if (refusal === "words") {
            assert.include(shown, `leaf: no page at ${missing}`);
          } else {
            assert.strictEqual(shown, "");
          }
        }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    );
  }
});
