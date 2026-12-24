/**
 * `leaf page check PAGE [--render]` CLI command.
 */
import { Effect } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { LiveServingLayer } from "../serving-layer";
import { cmdPageCheck, PageCheckCommandResultSchema } from "../pages/page-check";
import { resultCommand } from "../platform/command-result";
import { resolvePageDir } from "../storage/files";

export const pageCheckCommand = resultCommand(
  "check",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    render: Flag.Boolean("render").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "also run the browser render check across desktop and narrow viewports",
      ),
    ),
  },
  PageCheckCommandResultSchema,
  ({ page, render }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdPageCheck(pageDir, { render });
    }).pipe(Effect.provide(LiveServingLayer)),
  { exitCode: (report) => report.status },
).pipe(
  Command.withShortDescription("Check a page's saved source and browser rendering."),
  Command.withDescription(
    "Validate PAGE's saved markup, layer, and captured resources, then draw it in a browser. With --render, also sweep widths and verify widget rendering.",
  ),
);
