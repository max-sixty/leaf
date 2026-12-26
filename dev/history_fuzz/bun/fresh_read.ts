/**
 * Prints the state a page server started now would serve, as `(read)` does on the
 * Python server: `bun --tsconfig-override=server/vendor/tsconfig.json fresh_read.ts PAGE`.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import * as fs from "node:fs";
import { LiveServingLayer } from "../../../server/serving-layer";
import { makeLivePageSource } from "../../../server/serving/page-source";

const program = Effect.scoped(
  Effect.gen(function* () {
    const source = yield* makeLivePageSource(process.argv[2]!);
    const state = yield* source.stateFor(undefined);
    return yield* source.formatStateDelivery(state as never, {});
  }),
).pipe(Effect.provide(LiveServingLayer.pipe(Layer.provideMerge(BunServices.layer))));

const said = await Effect.runPromise(program as Effect.Effect<unknown>);
fs.writeFileSync(1, JSON.stringify(said) + "\n");
process.exit(0);
