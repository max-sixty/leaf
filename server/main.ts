/**
 * Bun + Effect v4 CLI entrypoint for Leaf (`bun server/main.ts ...`).
 */
import { BunServices } from "@effect/platform-bun";
import { Cause, Effect, References } from "effect";
import { Command } from "effect/cli";
import kernelRegistry from "../browser/runtime/kernel-registry.json";
import { mcpCommand } from "./agents/mcp";
import { pageCommand } from "./commands/page-events";
import { runLeafCommand } from "./platform/cli-presenter";
import { writeFdLine } from "./platform/fs-ops";
import { detectStderrApart } from "./platform/refusals";
import { runMain } from "./platform/run-main";

const leafCommand = Command.make("leaf").pipe(
  Command.withDescription(
    "Build and run interactive pages a session shares with its user.",
  ),
  Command.withSubcommands([pageCommand, mcpCommand]),
);

const program = Effect.gen(function* () {
  const stderrApart = yield* detectStderrApart;

  const result = yield* runLeafCommand(leafCommand, process.argv.slice(2), {
    version: `effect-v4/protocol-${kernelRegistry.$events.protocol}`,
    stderrApart,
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
