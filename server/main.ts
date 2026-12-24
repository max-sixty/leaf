/**
 * Bun + Effect v4 CLI entrypoint for Leaf (`bun server/main.ts ...`).
 */
import { BunServices } from "@effect/platform-bun";
import { Cause, Config, Effect, Option, References } from "effect";
import { Command, Flag, GlobalFlag } from "effect/cli";
import kernelRegistry from "../browser/runtime/kernel-registry.json";
import { mcpCommand } from "./agents/mcp";
import { dataCommand } from "./commands/data";
import { deliveryCommand } from "./commands/delivery";
import { fileCommand } from "./commands/file";
import { codexCommand, hookCommand, sessionEndCommand } from "./commands/hook";
import { packageCommand } from "./commands/package";
import { pageCommand } from "./commands/page-events";
import { connectionCommand } from "./commands/page-export";
import { serverCommand } from "./commands/server";
import { sessionCommand } from "./commands/session";
import { taskCommand } from "./commands/task";
import { threadCommand } from "./commands/thread";
import { waitCommand } from "./commands/wait";
import { runLeafCommand } from "./platform/cli-presenter";
import { HARNESS_SESSION_ENV_VARS } from "./platform/env";
import { stdoutIsTty, writeFdLine } from "./platform/fs-ops";
import { detectStderrApart } from "./platform/refusals";
import { runMain } from "./platform/run-main";
import { pluginRoot } from "./storage/files";

const rootFlag = GlobalFlag.Action({
  flag: Flag.Boolean("root").pipe(
    Flag.withDescription("Print the payload directory this leaf runs from."),
    Flag.withDefault(false),
  ),
  run: () =>
    pluginRoot().pipe(
      Effect.flatMap((dir) =>
        writeFdLine(1, dir).pipe(Effect.catchTag("BrokenPipeError", () => Effect.void)),
      ),
      Effect.orDie,
      Effect.provide(BunServices.layer),
    ),
});

const leafCommand = Command.make("leaf").pipe(
  Command.withDescription(
    "Build and run interactive pages a session shares with its user.",
  ),
  Command.withGlobalFlags([rootFlag]),
  Command.withSubcommands([
    serverCommand,
    pageCommand,
    packageCommand,
    dataCommand,
    fileCommand,
    connectionCommand,
    sessionCommand,
    deliveryCommand,
    threadCommand,
    taskCommand,
    waitCommand,
    hookCommand,
    sessionEndCommand,
    codexCommand,
    mcpCommand,
  ]),
);

const inHarnessSession: Effect.Effect<boolean> = Effect.gen(function* () {
  for (const name of HARNESS_SESSION_ENV_VARS) {
    const value = yield* Config.option(Config.String(name)).pipe(
      Effect.orElseSucceed(() => Option.none<string>()),
    );
    if (Option.isSome(value) && value.value.length > 0) return true;
  }
  return false;
});

const program = Effect.gen(function* () {
  const stderrApart = yield* detectStderrApart;
  const prettyJson = (yield* stdoutIsTty) && !(yield* inHarnessSession);

  const result = yield* runLeafCommand(leafCommand, process.argv.slice(2), {
    version: `effect-v4/protocol-${kernelRegistry.$events.protocol}`,
    stderrApart,
    prettyJson,
    writeStdout: (line) =>
      writeFdLine(1, line).pipe(
        Effect.catchTag("BrokenPipeError", () => Effect.void),
        Effect.orDie,
      ),
    writeStderr: (line) =>
      writeFdLine(2, line).pipe(
        Effect.catchTag("BrokenPipeError", () => Effect.void),
        Effect.orDie,
      ),
  });

  if (result.exitCode !== 0) {
    process.exitCode = result.exitCode;
  }
}).pipe(
  Effect.tapCause((cause) =>
    Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(cause),
  ),
  Effect.provideService(References.LogToStderr, true),
  Effect.provide(BunServices.layer),
);

runMain(program, { disableErrorReporting: true });
