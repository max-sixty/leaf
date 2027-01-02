/**
 * `leaf page {try,_try}` CLI subcommands.
 */
import { Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { cmdDriveCopy, cmdPageTry, PageTryResultSchema } from "../pages/page-try";
import { resultCommand } from "../platform/command-result";
import { LiveServingLayer } from "../serving-layer";
import { resolvePageDir } from "../storage/files";

export const pageTryCommand = resultCommand(
  "try",
  {
    page: Argument.String("page").pipe(
      Argument.withDescription("Page directory or PAGE/index.html."),
    ),
    script: Argument.String("script").pipe(
      Argument.withDescription(
        "A .js, .mjs or .ts file whose default export takes a Playwright `page`.",
      ),
    ),
  },
  PageTryResultSchema,
  ({ page, script }) =>
    Effect.gen(function* () {
      const pageDir = yield* resolvePageDir(page);
      return yield* cmdPageTry(pageDir, script);
    }).pipe(Effect.provide(LiveServingLayer)),
  { exitCode: (report) => report.status },
).pipe(
  Command.withShortDescription("Press, measure, and screenshot a page with a script."),
  Command.withDescription(
    "Run a Playwright script on a copy of the saved page, so nothing it presses there is recorded on PAGE and nothing it types reaches a file bound to PAGE, which the copy holds a copy of. A link to another served page opens the real one.\n\n" +
      "    export default async (page) => {\n" +
      '      await page.getByRole("button", { name: "Compare" }).click();\n' +
      '      console.log(await page.locator("#result").innerText());\n' +
      '      await page.screenshot({ path: "after.png" });\n' +
      "    };\n\n" +
      "`page` is open at the page and drawn, in the user's window, color scheme and browser. `page.setViewportSize` and `page.emulateMedia` change the first two. After a change, wait for an element: a Leaf page keeps a request open, so `networkidle` never comes. The copy is deleted when the script ends.",
  ),
);

export const pageDriveCopyCommand = Command.make(
  "_try",
  {
    page: Argument.String("page"),
    url: Argument.String("url"),
    script: Argument.String("script"),
  },
  ({ page, script, url }) =>
    cmdDriveCopy(page, url, script).pipe(Effect.provide(LiveServingLayer)),
).pipe(
  Command.unlisted,
  Command.withDescription("Private child process that runs `page try`'s script."),
);
