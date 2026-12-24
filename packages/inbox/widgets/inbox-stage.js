/* Compiled from inbox-stage.ts by build/typescript.mjs; edit that file. */ /* Warm LRU `?focus=` iframe stage for `<lf-inbox>`, backed by the shared embed-stage
 * pool (`runtime/lib/embed-stage.ts`).
 *
 * Switching between two decisions on the same page—or toggling `Show full page`—posts a
 * `{ type: "leaf-embed", kind: "focus", target, expanded, land }` directive with zero
 * reload, while the next 1–2 live neighbor pages warm in the background. */
import { Effect, Mount, Queue, Schema, Stream } from "/vendor/effect-ui.js";
import { createEmbedStagePool,                  } from "/runtime/lib/embed-stage.js";
import { focusDestination } from "/runtime/widget-api.js";

const PrefetchEntrySchema = Schema.Struct({
  pageKey: Schema.String,
  title: Schema.String,
  url: Schema.String,
  target: Schema.String,
});

const StageArgs = {
  pageKey: Schema.NullOr(Schema.String),
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
  target: Schema.NullOr(Schema.String),
  expanded: Schema.Boolean,
  focusSeq: Schema.Number,
  prefetch: Schema.Array(PrefetchEntrySchema),
};
















export function createInboxStage(options





 ) {
  const focusFrame =
    options.focusFrame ??
    ((iframe                   ) => focusDestination(iframe, "move"));
  // Start at 0 rather than `initial.focusSeq` so the first decision opened in Queue
  // layout (which mounts the stage with `focusSeq === 1`) still focuses its iframe and
  // lands on its question.
  let lastFocusSeq = 0;

  const pool = createEmbedStagePool({
    container: options.container,
    frameClass: "lf-inbox-frame",
    signal: options.signal,
    ...(options.maxFrames !== undefined ? { maxFrames: options.maxFrames } : {}),
    onLoad: (entry) => {
      if (entry.focus?.land && pool.activeKey() === entry.key) focusFrame(entry.iframe);
    },
    onReturn: options.onReturn,
    focusFrame,
  });

  const ensureFocusedFrame = (
    pageKey        ,
    title        ,
    url        ,
    target               ,
    expanded         ,
  )              =>
    pool.ensure({
      key: pageKey,
      title,
      url,
      onCreate: (created) => {
        created.focus = { target, expanded, land: false };
      },
      onOriginChanged: (existing) => {
        existing.focus = { target, expanded, land: false };
      },
      onSameOrigin: (existing) => {
        if (existing.focus?.target !== target || existing.focus.expanded !== expanded) {
          pool.postFocus(existing, { target, expanded, land: false });
        }
      },
    });

  const sync = (args                ) => {
    const shouldFocus = args.focusSeq !== lastFocusSeq;
    if (shouldFocus) lastFocusSeq = args.focusSeq;

    let activeEntry                     = null;
    if (args.pageKey && args.url) {
      activeEntry = ensureFocusedFrame(
        args.pageKey,
        args.title,
        args.url,
        args.target,
        args.expanded,
      );
    }

    // Warm the next 1–2 live neighbor pages in the background without stealing focus.
    for (const item of args.prefetch) {
      if (!pool.has(item.pageKey)) {
        ensureFocusedFrame(item.pageKey, item.title, item.url, item.target, false);
      }
    }

    const keep = new Set(args.prefetch.map((item) => item.pageKey));
    pool.activate(args.pageKey, keep);

    if (shouldFocus && activeEntry) {
      const { target, expanded } = args;
      pool.focusActive(activeEntry, (entry) =>
        pool.postFocus(entry, { target, expanded, land: true }),
      );
    }
  };

  return { sync, dispose: () => pool.dispose() };
}

export function makeInboxStageMount     (onReturn           ) {
  return Mount.makeStream(
    "Inbox.Stage",
    { args: StageArgs },
    (container             , initial                , changes) =>
      Stream.callback     ((queue) =>
        Effect.gen(function* () {
          const controller = new AbortController();
          const stage = createInboxStage({
            container,
            signal: controller.signal,
            onReturn: () => {
              Queue.offerUnsafe(queue, onReturn());
            },
          });

          stage.sync(initial);

          yield* Effect.forkScoped(
            Stream.runForEach(changes, (next) => Effect.sync(() => stage.sync(next))),
          );

          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              controller.abort();
              stage.dispose();
            }),
          );
        }),
      ),
  );
}
