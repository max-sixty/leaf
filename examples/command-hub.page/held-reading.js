/* Atlas redraws a held presentation when its inputs change or Show latest
 * releases it. The reading belongs to the widget for this Mount's lifetime. */
import * as Fx from "/vendor/effect-ui.js";
import { withCallbackResource } from "/runtime/lib/callback-resource.js";
import { HeldReading } from "/runtime/widget-api.js";

/**
 * @template A, T, Result
 * @param {Element} host
 * @param {Fx.Stream.Stream<A>} changes
 * @param {(args: A) => readonly Element[]} region
 * @param {(args: A, held: HeldReading<T>) => Result} read
 */
export function withHeldReading(host, changes, region, read) {
  return Fx.Stream.suspend(() => {
    /** @type {readonly Element[]} */
    let nodes = [];
    return withCallbackResource(
      Fx,
      changes,
      (wake) =>
        /** @type {HeldReading<T>} */ (new HeldReading(host, () => nodes, wake)),
      (args, held) => {
        nodes = region(args);
        return read(args, held);
      },
    );
  });
}
