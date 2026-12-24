/**
 * Bun + Effect v4 CLI entrypoint for Leaf (`bun server/main.ts ...`).
 */
import { BunServices } from "@effect/platform-bun";
import { Cause, Console, Effect, References } from "effect";
import { CliError, Command, Flag } from "effect/cli";
import kernelRegistry from "../browser/runtime/kernel-registry.json";
import { mcpCommand } from "./agents/mcp";
import { pageCommand } from "./commands/page-events";
import { sessionCommand, sessionEndCommand } from "./commands/session";
import { runLeafCommand } from "./platform/cli-presenter";
import { writeFdLine } from "./platform/fs-ops";
import { detectStderrApart } from "./platform/refusals";
import { runMain } from "./platform/run-main";
import { pluginRoot, sandboxDocs } from "./storage/files";

export const leafCommand = Command.make(
  "leaf",
  {
    root: Flag.Boolean("root").pipe(
      Flag.withDefault(false),
      Flag.withoutNegation,
      Flag.withDescription("Print the payload directory this leaf runs from."),
    ),
  },
  ({ root }) =>
    Effect.gen(function* () {
      if (root) {
        yield* Console.log(yield* pluginRoot());
        return;
      }
      return yield* new CliError.ShowHelp({ commandPath: ["leaf"], errors: [] });
    }),
).pipe(
  Command.withDescription(
    "Build and run interactive pages a session shares with its user.",
  ),
  Command.withSubcommands([pageCommand, sessionCommand, sessionEndCommand, mcpCommand]),
);

const program = Effect.gen(function* () {
  const stderrApart = yield* detectStderrApart;

  const result = yield* runLeafCommand(leafCommand, process.argv.slice(2), {
    version: `effect-v4/protocol-${kernelRegistry.$events.protocol}`,
    stderrApart,
    sandboxDocs: sandboxDocs(),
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

if (import.meta.main) {
  runMain(program, { disableErrorReporting: true });
}
