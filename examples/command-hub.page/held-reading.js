/* Atlas redraws a held presentation when its inputs change or Show latest
 * releases it. The reading belongs to the widget for this Mount's lifetime. */
import { Effect, Queue, Stream } from "/vendor/effect-ui.js";
import { HeldReading } from "/runtime/widget-api.js";

/**
 * @template A, T, Result
 * @param {Element} host
 * @param {Stream.Stream<A>} changes
 * @param {(args: A) => readonly Element[]} region
 * @param {(args: A, held: HeldReading<T>) => Result} read
 */
export function withHeldReading(host, changes, region, read) {
  return Stream.unwrap(
    Effect.gen(function* () {
      const wakes = yield* Queue.sliding(1);
      /** @type {readonly Element[]} */
      let nodes = [];
      /** @type {HeldReading<T>} */
      const held = yield* Effect.acquireRelease(
        Effect.sync(
          () =>
            new HeldReading(
              host,
              () => nodes,
              () => Queue.offerUnsafe(wakes, undefined),
            ),
        ),
        (reading) => Effect.sync(reading.dispose),
      );
      return Stream.zipLatestWith(
        changes,
        Stream.fromQueue(wakes).pipe(Stream.prepend([undefined])),
        (args) => {
          nodes = region(args);
          return read(args, held);
        },
      );
    }),
  );
}
