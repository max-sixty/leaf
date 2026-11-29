/* Atlas redraws a held presentation when its inputs change or Show latest
 * releases it. The reading belongs to the widget for this Mount's lifetime. */
import { Effect, Queue, Stream } from "/vendor/effect-ui.js";
import { HeldReading } from "/runtime/widget-api.js";

/**
 * @template A, Result
 * @param {Element} host
 * @param {Stream.Stream<A>} changes
 * @param {(args: A) => readonly Element[]} region
 * @param {(args: A, held: HeldReading<string>) => Result} read
 */
export function withHeldReading(host, changes, region, read) {
  return Stream.unwrap(
    Effect.gen(function* () {
      const releases = yield* Queue.unbounded();
      /** @type {readonly Element[]} */
      let nodes = [];
      /** @type {HeldReading<string>} */
      const held = new HeldReading(
        host,
        () => nodes,
        () => Queue.offerUnsafe(releases, undefined),
      );
      yield* Effect.addFinalizer(() => Effect.sync(held.dispose));
      return Stream.zipLatestWith(
        changes,
        Stream.fromQueue(releases).pipe(Stream.prepend([undefined])),
        (args) => {
          nodes = region(args);
          return read(args, held);
        },
      );
    }),
  );
}
