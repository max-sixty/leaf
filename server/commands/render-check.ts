/**
 * Internal unlisted `leaf page _render-check [--engine chromium|firefox]`
 * command invoked one-way by Python callers over URL-on-stdin handoff.
 *
 * Launches the host browser eagerly as soon as Bun starts, reads one JSON
 * request line from stdin once the caller's preview server is live, executes
 * the TypeScript Playwright render check, and writes one JSON response line to
 * stdout.
 */
import { Effect, Layer, Schema } from "effect";
import { Command, Flag } from "effect/cli";
import { resultCommand } from "../platform/command-result";
import { FileLock } from "../platform/file-lock";
import { runRenderCheckStdin } from "../render/check";
import { StateHome } from "../storage/state-home";

const RenderCheckResultSchema = Schema.Record(Schema.String, Schema.Unknown);

const RenderCheckLayer = Layer.mergeAll(StateHome.layer, FileLock.layer);

export const pageRenderCheckCommand = resultCommand(
  "_render-check",
  {
    engine: Flag.ChoiceWithValue("engine", [
      ["chromium", "chromium" as const],
      ["firefox", "firefox" as const],
    ]).pipe(
      Flag.withDefault("chromium" as const),
      Flag.withDescription("Host browser engine to launch eagerly."),
    ),
  },
  RenderCheckResultSchema,
  ({ engine }) =>
    runRenderCheckStdin(engine).pipe(Effect.provide(RenderCheckLayer)),
).pipe(
  Command.unlisted,
  Command.withDescription(
    "Internal URL-on-stdin browser render check invoked by Leaf commands.",
  ),
);
