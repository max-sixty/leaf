/* Warm LRU `?focus=` iframe stage for `<lf-inbox>`, backed by the shared embed-stage
 * pool (`runtime/lib/embed-stage.ts`).
 *
 * Switching between two decisions on the same page—or toggling `Show full page`—posts a
 * `{ type: "leaf-embed", kind: "focus", target, expanded, land }` directive with zero
 * reload, while the next 1–2 live neighbor pages warm in the background. */
import { Effect, Mount, Queue, Schema, Stream } from "/vendor/effect-ui.js";
import { createEmbedStagePool } from "/runtime/lib/embed-stage.js";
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

type StageArgsValue = Schema.Struct.Type<typeof StageArgs>;

export function createInboxStage(options: {
  readonly container: HTMLElement;
  readonly signal: AbortSignal;
  readonly onReturn: () => void;
}) {
  const focusFrame = (iframe: HTMLIFrameElement) => focusDestination(iframe, "move");
  // Start at 0 rather than `initial.focusSeq` so the first decision opened in Queue
  // layout (which mounts the stage with `focusSeq === 1`) still focuses its iframe and
  // lands on its question.
  let lastFocusSeq = 0;

  const pool = createEmbedStagePool({
    container: options.container,
    frameClass: "lf-inbox-frame",
    signal: options.signal,
    onLoad: (entry) => {
      if (entry.focus?.land && pool.activeKey() === entry.key) focusFrame(entry.iframe);
    },
    onReturn: options.onReturn,
    focusFrame,
  });

  const sync = (args: StageArgsValue) => {
    const { pageKey, title, url, target, expanded, prefetch } = args;
    const shouldFocus = args.focusSeq !== lastFocusSeq;
    if (shouldFocus) lastFocusSeq = args.focusSeq;

    const active =
      pageKey && url
        ? pool.ensure({ key: pageKey, title, url, focus: { target, expanded } })
        : null;

    // Warm the next 1–2 live neighbor pages in the background without stealing focus.
    for (const item of prefetch) {
      if (!pool.get(item.pageKey)) {
        pool.ensure({
          key: item.pageKey,
          title: item.title,
          url: item.url,
          focus: { target: item.target, expanded: false },
        });
      }
    }

    pool.activate(pageKey, new Set(prefetch.map((item) => item.pageKey)));

    if (shouldFocus && active) {
      pool.focusActive(active, (entry) =>
        pool.postFocus(entry, { target, expanded, land: true }),
      );
    }
  };

  return { sync, dispose: () => pool.dispose() };
}

export function makeInboxStageMount<Msg>(onReturn: () => Msg) {
  return Mount.makeStream(
    "Inbox.Stage",
    { args: StageArgs },
    (container: HTMLElement, initial: StageArgsValue, changes) =>
      Stream.callback<Msg>((queue) =>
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
