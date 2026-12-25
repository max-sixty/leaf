/** `leaf wait [PAGE]` CLI command. */
import { Effect, Option } from "effect";
import { Argument, Command } from "effect/cli";
import { cmdWait } from "../agents/watch";
import { LiveLayer } from "../live-layer";
import { printsItself } from "../platform/cli-presenter";
import { writeFdLine } from "../platform/fs-ops";
import { ExitStatusError, findingToJson } from "../platform/refusals";
import { resolvePageDir } from "../storage/files";

export const waitCommand = Command.make(
  "wait",
  {
    page: Argument.optional(
      Argument.String("page").pipe(
        Argument.withDescription(
          "The one page to wait on, of those this session holds.",
        ),
      ),
    ),
  },
  ({ page }) =>
    Effect.gen(function* () {
      const pageDir = Option.isSome(page)
        ? yield* resolvePageDir(page.value)
        : undefined;
      const outcome = yield* cmdWait(pageDir);
      if (outcome.exitCode !== 0) {
        if (outcome.findings.length > 0) {
          yield* writeFdLine(
            1,
            JSON.stringify({
              findings: outcome.findings.map((f) => findingToJson(f, { text: true })),
            }),
          ).pipe(
            Effect.catchTag("BrokenPipeError", () => Effect.void),
            Effect.orDie,
          );
          for (const finding of outcome.findings) {
            yield* writeFdLine(2, finding.text).pipe(
              Effect.catchTag("BrokenPipeError", () => Effect.void),
              Effect.orDie,
            );
          }
        }
        return yield* new ExitStatusError({ exitCode: outcome.exitCode });
      }
    }).pipe(Effect.provide(LiveLayer)),
).pipe(
  printsItself,
  Command.withDescription(
    "Wait for the user's next updates on the pages this session holds, or on PAGE alone. Prints one page's updates, as a delivery.\n\n" +
      "Its `acknowledge` says how to confirm it; `leaf delivery read <id>` prints it again. Exits 2 without a delivery where the wait can't go on, with the reason in `findings`, as for a PAGE this session doesn't hold. `leaf page events PAGE --follow` watches one another session holds.",
  ),
  Command.withShortDescription("Wait for the user's next updates."),
);
