/**
 * `leaf page check PAGE [--render]` CLI command.
 */
import { Effect } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { LiveServingLayer } from "../serving-layer";
import { cmdPageCheck, PageCheckCommandResultSchema } from "../pages/page-check";
import { resultCommand } from "../platform/command-result";
import { BROWSER_EXECUTABLE_VARS } from "../platform/playwright";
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
        "also check the drawn page's layout, from a phone to a wide window, and save more screenshots, which takes longer",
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
  Command.withShortDescription("Check the saved page source."),
  Command.withDescription(
    "Check PAGE/index.html without making it live.\n\n" +
      "Prints `findings`, each an `error`, which exits 1, or `warning`. Reads the markup, then draws the page in a browser, which runs its code and saves pictures of it as it opens, up to eight screens down, in the user's window and at a phone's width, named in `browser.screenshots`. " +
      `The browser is Playwright's Firefox where the user last viewed the page in Firefox and this host has that build, else the executable ${BROWSER_EXECUTABLE_VARS.join(" or ")} names, else the installed Chrome, else the first browser on PATH. ` +
      "`browser` says what ran there, with the command that installs that Firefox where a Firefox user lacks it. It is null where an error left nothing to draw.",
  ),
);
