/**
 * A new user's first run of this checkout, on a bare Debian 12 container:
 * from installing the plugin to a comment answered.
 *
 *   dev/leaf-dev journey first-run
 */
import { Console, Effect, Fiber, Schema, Stream } from "effect";
import type { CliError } from "effect/cli";
import { Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { inlineDelivery } from "../../../../server/agents/delivery.ts";
import { ServerStartResultSchema } from "../../../../server/commands/server.ts";
import { decodeJson } from "../../lib/cli.ts";
import { decodeDeliveryJson } from "../../lib/delivery-json.ts";
import { asUserError, checkFlag, requireValue } from "../../lib/errors.ts";
import { clockS } from "../../lib/harnesses/child.ts";
import { makePageClient } from "../../lib/page-client.ts";
import {
  collectText,
  runChecked,
  runCheckedBytes,
  runProcess,
} from "../../lib/process.ts";

const ClaudeHookOutputSchema = Schema.Struct({
  hookSpecificOutput: Schema.Struct({
    additionalContext: Schema.String,
  }),
});

const PAGE = new TextEncoder().encode(
  '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>First page</title></head>\n' +
    '<body><main><h1>First page</h1><section id="plan"><h2>The plan</h2>\n' +
    "<p>Move the bakery to the corner shop in May.</p></section></main></body></html>\n",
);
const COMMENT = "Why May?";
const ANSWER = "The corner shop's lease starts then.";

const timed = <A, R>(
  step: string,
  effect: Effect.Effect<A, CliError.UserError, R>,
): Effect.Effect<A, CliError.UserError, R> =>
  Effect.gen(function* () {
    yield* Console.log(step);
    const began = yield* clockS;
    const out = yield* effect;
    yield* Console.log(`  ${((yield* clockS) - began).toFixed(1)} s`);
    return out;
  });

type Machine = ReturnType<typeof makeMachine>;

const makeMachine = (container: string) => {
  let last = "";
  const environment: Record<string, string> = {
    PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
  };

  const start = Effect.fnUntraced(function* (
    command: string,
    options?: {
      readonly user?: string;
      readonly given?: Uint8Array;
    },
  ) {
    const user = options?.user ?? "new";
    const envArgs = Object.entries(environment).map(
      ([name, value]) => `--env=${name}=${value}`,
    );
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    last = `$ ${command}\n`;
    const handle = yield* spawner
      .spawn(
        ChildProcess.make(
          "docker",
          [
            "exec",
            "--interactive",
            `--user=${user}`,
            ...envArgs,
            container,
            "bash",
            "-o",
            "pipefail",
            "-c",
            `cd ~${user}; ${command}`,
          ],
          {
            stdin:
              options?.given !== undefined ? Stream.succeed(options.given) : "ignore",
          },
        ),
      )
      .pipe(Effect.mapError(asUserError));

    const output = yield* Stream.merge(handle.stdout, handle.stderr).pipe(
      collectText,
      Effect.orElseSucceed(() => ""),
      Effect.forkScoped,
    );

    return {
      end: Effect.fnUntraced(function* (exits = 0) {
        const exit = yield* handle.exitStatus.pipe(Effect.mapError(asUserError));
        const code = exit._tag === "Exited" ? Number(exit.code) : 128;
        const printed = yield* Fiber.join(output);
        last += `${printed}[exit ${code}]`;
        yield* checkFlag(code === exits, `exit ${code}, not ${exits}`);
        return printed;
      }),
    };
  });

  const run = (
    step: string,
    command: string,
    options?: {
      readonly given?: Uint8Array;
      readonly exits?: number;
      readonly user?: string;
    },
  ) =>
    timed(
      step,
      Effect.scoped(
        Effect.gen(function* () {
          const proc = yield* start(command, options);
          return yield* proc.end(options?.exits ?? 0);
        }),
      ),
    );

  return { environment, lastOutput: () => last, start, run };
};

const bareMachine = Effect.fn("journey.bareMachine")(function* () {
  const container = yield* timed(
    "A bare machine",
    runChecked("docker", [
      "run",
      "--detach",
      "--rm",
      "--init",
      "--network=host",
      "debian:12",
      "sleep",
      "infinity",
    ]).pipe(Effect.map((out) => out.trim())),
  );
  const machine = makeMachine(container);
  yield* Effect.addFinalizer((exit) =>
    Effect.gen(function* () {
      const output = machine.lastOutput();
      if (exit._tag === "Failure" && output.length > 0) {
        yield* Console.log(output);
      }
      yield* runProcess("docker", ["rm", "--force", container]).pipe(Effect.ignore);
    }),
  );
  yield* machine.run(
    "Debian's git, curl and unzip",
    "useradd --create-home new && apt-get update -qq && apt-get install -y" +
      " -qq --no-install-recommends ca-certificates curl git unzip",
    { user: "root" },
  );
  return machine;
});

const installed = Effect.fn("journey.firstRun.installed")(function* (machine: Machine) {
  const archive = yield* runCheckedBytes("git", ["archive", "HEAD"]);
  const commit = yield* machine.run(
    "This checkout, as the release branch of max-sixty/leaf",
    "mkdir leaf && cd leaf && tar -x && git init -q -b release && git add -Af" +
      " && git -c user.name=new -c user.email=new@localhost commit -qm checkout" +
      ' && git config --global "url.file://$PWD.insteadOf"' +
      " https://github.com/max-sixty/leaf.git && git rev-parse HEAD",
    { given: archive },
  );
  yield* machine.run("Claude Code", "curl -fsSL https://claude.ai/install.sh | bash");
  yield* machine.run(
    "The plugin",
    "~/.local/bin/claude plugin install leaf --marketplace max-sixty/leaf@release",
  );
  const listed = JSON.parse(
    yield* machine.run(
      "The plugin's directory",
      "~/.local/bin/claude plugin list --json",
    ),
  ) as ReadonlyArray<{
    readonly id: string;
    readonly version: string;
    readonly installPath: string;
  }>;
  const plugin = yield* requireValue(
    listed.find((p) => p.id === "leaf@leaf"),
    "leaf@leaf missing from claude plugin list",
  );
  yield* checkFlag(
    commit.trim().startsWith(plugin.version),
    "the plugin isn't this checkout's",
  );
  return plugin.installPath;
});

export const firstRunCommand = Command.make(
  "first-run",
  {},
  Effect.fn(function* () {
    yield* Effect.scoped(
      Effect.gen(function* () {
        const machine = yield* bareMachine();
        const plugin = yield* installed(machine);
        const procPid = (yield* machine.run(
          "A session's process",
          "sleep infinity >/dev/null 2>&1 & echo $!",
        )).trim();
        Object.assign(machine.environment, {
          PATH: `${machine.environment["PATH"]}:${plugin}/bin`,
          CLAUDE_PLUGIN_ROOT: plugin,
          CLAUDE_CODE_SESSION_ID: "first-run",
          CLAUDE_PID: procPid,
          LEAF_DELIVERS: procPid,
        });

        yield* machine.run("Leaf without bun", "leaf page list", { exits: 127 });
        yield* machine.run("Bun", "curl -fsSL https://bun.sh/install | bash");

        yield* machine.run("Leaf's first command", "leaf page init first-page");
        yield* machine.run("The page's source", "cat >first-page/index.html", {
          given: PAGE,
        });
        const served = yield* machine.run(
          "The page's server",
          "leaf server start first-page",
        );
        const user = makePageClient(
          (yield* decodeJson(ServerStartResultSchema, served, "server start")).url,
        );

        const payload = (event: string): Uint8Array =>
          new TextEncoder().encode(
            JSON.stringify({ hook_event_name: event, session_id: "first-run" }),
          );

        const hook = "leaf hook --harness claude-code --if-claimed";
        yield* machine.run("The agent's turn ends", hook, { given: payload("Stop") });
        const registered = yield* machine.run(
          "The wake's hook",
          `cat ${plugin}/hooks/hooks.json`,
        );
        const hooksData = JSON.parse(registered) as {
          readonly hooks: {
            readonly Stop: ReadonlyArray<{
              readonly hooks: ReadonlyArray<{ readonly command: string }>;
            }>;
          };
        };
        const stopHook = yield* requireValue(
          hooksData.hooks.Stop[0]?.hooks[0],
          "hooks.json defines no Stop hook",
        );

        yield* timed(
          "The user's comment, and the wake",
          Effect.scoped(
            Effect.gen(function* () {
              const watch = yield* machine.start(stopHook.command, {
                given: payload("Stop"),
              });
              yield* user.post({
                kind: "comment",
                text: COMMENT,
                anchor: { element: "plan" },
                attempt: "first-run-comment",
              });
              const wake = yield* watch.end(2);
              yield* checkFlag(
                wake.includes(COMMENT),
                "the wake doesn't quote the comment",
              );
            }),
          ),
        );

        const handed = yield* machine.run("The comment's delivery", hook, {
          given: payload("UserPromptSubmit"),
        });
        const context = (yield* decodeJson(
          ClaudeHookOutputSchema,
          handed,
          "hook output",
        )).hookSpecificOutput.additionalContext;
        const parsedBlock = yield* requireValue(
          inlineDelivery(context)?.[0],
          "hook output carries no JSON delivery block",
        );
        const delivery = yield* decodeDeliveryJson(
          JSON.stringify(parsedBlock),
          "hook delivery",
        );
        const event = yield* requireValue(
          delivery.batches[0]?.events[0],
          "the delivery carries no event",
        );
        yield* checkFlag(event.text === COMMENT, "the delivery isn't the comment");
        const answerRef = yield* requireValue(
          event.answer?.ref,
          "the delivery carries no answer ref",
        );
        yield* machine.run(
          "The agent's answer",
          `leaf thread reply ${answerRef} --done`,
          { given: new TextEncoder().encode(ANSWER) },
        );
        yield* timed(
          "The answer on the user's page",
          Effect.gen(function* () {
            const state = yield* user.state;
            yield* checkFlag(
              JSON.stringify(state).includes(ANSWER),
              "the page doesn't show it",
            );
          }),
        );
      }),
    );
  }),
).pipe(
  Command.withDescription(
    "Install this checkout's HEAD commit on a bare Debian 12 container as a new user " +
      "does, and follow one comment to its answer. Needs Docker, on Linux.",
  ),
);
