/* Follow current arguments and a resource's wake callback in one Effect stream.
   The stream owns the resource, and a wake uses the latest arguments. The caller
   supplies its Effect modules so a page can load this library before Effect UI. */
import type * as Fx from "/vendor/effect-ui.js";

export function withCallbackResource<
  Args,
  Resource extends { dispose: () => void },
  Result,
>(
  { Effect, Queue, Stream }: Pick<typeof Fx, "Effect" | "Queue" | "Stream">,
  changes: Fx.Stream.Stream<Args>,
  create: (wake: () => void) => Resource,
  read: (args: Args, resource: Resource) => Result,
) {
  return Stream.unwrap(
    Effect.gen(function* () {
      const wakes = yield* Queue.sliding<void>(1);
      const resource = yield* Effect.acquireRelease(
        Effect.sync(() => create(() => Queue.offerUnsafe(wakes, undefined))),
        (value) => Effect.sync(() => value.dispose()),
      );
      return Stream.zipLatestWith(
        changes,
        Stream.fromQueue(wakes).pipe(Stream.prepend([undefined])),
        (args) => read(args, resource),
      );
    }),
  );
}
