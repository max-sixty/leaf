/** `leaf wait [PAGE]` CLI command. */
import { Effect, Option, Schema } from "effect";
import { Argument, Command } from "effect/cli";
import { DeliveryReadResultSchema } from "../agents/schemas";
import { cmdWait } from "../agents/watch";
import { LiveLayer } from "../live-layer";
import { resultCommand } from "../platform/command-result";
import { findingToJson } from "../platform/refusals";
import { resolvePageDir } from "../storage/files";

const Findings = Schema.Array(Schema.Record(Schema.String, Schema.Unknown));

const WaitResultSchema = Schema.Union([
  Schema.Struct({
    ...DeliveryReadResultSchema.fields,
    findings: Schema.optionalKey(Findings).annotateKey({
      description: "what Leaf noted while it waited, each with its `text`",
    }),
  }).annotate({ identifier: "Delivery" }),
  Schema.Struct({
    findings: Findings.annotateKey({
      description: "why the wait can't go on, each with its `text`",
    }),
  }).annotate({
    identifier: "NoDelivery",
    description: "what it prints as it exits 2",
  }),
]);

export const waitCommand = resultCommand(
  "wait",
  {
    page: Argument.optional(
      Argument.String("page").pipe(
        Argument.withDescription(
          "The page to read first, of those this session holds. Outside a session, the one page to wait on.",
        ),
      ),
    ),
  },
  WaitResultSchema,
  ({ page }) =>
    Effect.gen(function* () {
      const pageDir = Option.isSome(page)
        ? yield* resolvePageDir(page.value)
        : undefined;
      const { delivery, findings } = yield* cmdWait(pageDir);
      return (
        delivery ?? { findings: findings.map((f) => findingToJson(f, { text: true })) }
      );
    }).pipe(Effect.provide(LiveLayer)),
  { exitCode: (result) => ("batches" in result ? 0 : 2) },
).pipe(
  Command.withDescription(
    "Wait for the user's next updates on any page this session holds, or outside a session on PAGE. Prints one page's updates, as a delivery.\n\n" +
      "Its `acknowledge` says how to confirm it; `leaf delivery read <id>` prints it again. Exits 2 without a delivery where the wait can't go on, with the reason in `findings`, as for a PAGE this session doesn't hold. `leaf page events PAGE --follow` watches one another session holds.",
  ),
  Command.withShortDescription("Wait for the user's next updates."),
);
