/** `leaf delivery {read, ack}` CLI subcommands. */
import { Effect, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { Delivery } from "../agents/delivery";
import { LiveAgentsLayer } from "../agents/live-layer";
import { resultCommand } from "../platform/command-result";
import { RefusedError } from "../platform/refusals";

export const DeliveryReadResultSchema = Schema.Struct({
  id: Schema.String.annotateKey({ description: "delivery id" }),
  ack: Schema.Literals(["confirmed", "required"]).annotateKey({
    description: "whether Leaf recorded the ack or the reader still must",
  }),
  acknowledge: Schema.NullOr(Schema.String).annotateKey({
    description: "acknowledgement instruction when ack is required",
  }),
  cut_short: Schema.optional(Schema.String).annotateKey({
    description: "recovery command when a harness truncates long output",
  }),
  batches: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)).annotateKey({
    description: "per-page delivery batches as they now stand",
  }),
});

const DeliveryAckResultSchema = Schema.Struct({
  id: Schema.String.annotateKey({ description: "acknowledged delivery id" }),
  ack: Schema.Literal("confirmed").annotateKey({
    description: "confirmation status",
  }),
});

const deliveryReadCommand = resultCommand(
  "read",
  {
    deliveryId: Argument.String("delivery_id").pipe(
      Argument.withDescription("16-hex delivery id."),
    ),
    noAck: Flag.Boolean("no-ack").pipe(
      Flag.withDefault(false),
      Flag.withDescription("leave the delivery unacknowledged"),
    ),
  },
  DeliveryReadResultSchema,
  ({ deliveryId, noAck }) =>
    Effect.gen(function* () {
      const delivery = yield* Delivery;
      return yield* delivery
        .cmdDeliveryRead(deliveryId, { noAck })
        .pipe(
          Effect.catchTag("DeliveryRefusedError", (err) =>
            Effect.fail(new RefusedError({ reason: err.reason })),
          ),
        );
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Print DELIVERY_ID as its page now stands, and acknowledge it unless --no-ack is given.\n\n" +
      "Each update comes with the `answer` it still owes, if any, and its thread. `replaced` lists the updates that no longer stand, since the user or a revision changed them. If your harness cuts a long one short, `leaf page state PAGE MESSAGE` prints one thread.",
  ),
  Command.withShortDescription("Print a delivery, acknowledging it."),
);

const deliveryAckCommand = resultCommand(
  "ack",
  {
    deliveryId: Argument.String("delivery_id").pipe(
      Argument.withDescription("16-hex delivery id to acknowledge."),
    ),
  },
  DeliveryAckResultSchema,
  ({ deliveryId }) =>
    Effect.gen(function* () {
      const delivery = yield* Delivery;
      return yield* delivery.cmdDeliveryAck(deliveryId).pipe(
        Effect.catchTags({
          DeliveryRefusedError: (err) =>
            Effect.fail(new RefusedError({ reason: err.reason })),
          PartlyReceivedError: (err) =>
            Effect.fail(new RefusedError({ reason: err.reason })),
        }),
      );
    }).pipe(Effect.provide(LiveAgentsLayer)),
).pipe(
  Command.withDescription(
    "Acknowledge DELIVERY_ID once it has reached you, even where your harness cut it short. Run it where a delivery's `acknowledge` names it.",
  ),
  Command.withShortDescription("Acknowledge a delivery explicitly."),
);

export const deliveryCommand = Command.make("delivery").pipe(
  Command.withDescription(
    "Read or acknowledge a delivery: user updates that Leaf named by an id, as in a `<leaf-delivery>` pointer. Acknowledging one marks its updates Delivered for the user.",
  ),
  Command.withShortDescription("Read a delivery by its id, or confirm one explicitly."),
  Command.withSubcommands([deliveryReadCommand, deliveryAckCommand]),
);
