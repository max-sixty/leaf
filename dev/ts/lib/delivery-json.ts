/**
 * Schema decoders for `leaf delivery read` JSON output used by developer tools.
 *
 * Kept separate from `dev/ts/lib/cli.ts` so light commands and `setup` never
 * pull in `server/agents/` schemas.
 */
import { type Effect, Schema } from "effect";
import type { CliError } from "effect/cli";
import { DeliveryReadResultSchema } from "../../../server/agents/schemas.ts";
import { decodeJson, decodeJsonSync } from "./cli.ts";

const DeliveryOutputSchema = Schema.Struct({
  ...DeliveryReadResultSchema.fields,
  batches: Schema.Array(
    Schema.Struct({
      events: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          text: Schema.optionalKey(Schema.String),
          answer: Schema.optionalKey(Schema.Struct({ ref: Schema.String })),
        }),
      ),
    }),
  ),
});

export const decodeDeliveryJsonSync = (text: string) =>
  decodeJsonSync(DeliveryOutputSchema, text, "delivery JSON");

export const decodeDeliveryJson = (
  text: string,
  label = "delivery JSON",
): Effect.Effect<typeof DeliveryOutputSchema.Type, CliError.UserError> =>
  decodeJson(DeliveryOutputSchema, text, label);
