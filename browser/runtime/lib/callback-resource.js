// Compiled from callback-resource.ts by build/typescript.mjs; edit that file.
/* Follow current arguments and a resource's wake callback in one Effect stream.
   The stream owns the resource, and a wake uses the latest arguments. The caller
   supplies its Effect modules so a page can load this library before Effect UI. */

export function withCallbackResource({ Effect, Queue, Stream }, changes, create, read) {
  return Stream.unwrap(
    Effect.gen(function* () {
      const wakes = yield* Queue.sliding(1);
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
