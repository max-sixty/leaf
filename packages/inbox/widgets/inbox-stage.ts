/* Warm LRU `?focus=` iframe stage for `<lf-inbox>`, backed by the shared embed-stage
 * pool (`runtime/lib/embed-stage.ts`).
 *
 * Switching between two decisions on the same page—or toggling `Show full page`—posts a
 * `{ type: "leaf-embed", kind: "focus", target, expanded, land }` directive with zero
 * reload, while the next 1–2 live neighbor pages warm in the background. */
import { Effect, Mount, Queue, Schema, Stream } from "/vendor/effect-ui.js";
import { createEmbedStagePool, type PooledFrame } from "/runtime/lib/embed-stage.js";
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

type StageArgsValue = {
  readonly pageKey: string | null;
  readonly title: string;
  readonly url: string | null;
  readonly target: string | null;
  readonly expanded: boolean;
  readonly focusSeq: number;
  readonly prefetch: readonly {
    readonly pageKey: string;
    readonly title: string;
    readonly url: string;
    readonly target: string;
  }[];
};

export function createInboxStage(options: {
  readonly container: HTMLElement;
  readonly signal: AbortSignal;
  readonly onReturn: () => void;
  readonly focusFrame?: (iframe: HTMLIFrameElement) => unknown;
  readonly maxFrames?: number;
}) {
  const focusFrame =
    options.focusFrame ??
    ((iframe: HTMLIFrameElement) => focusDestination(iframe, "move"));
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
    pageKey: string,
    title: string,
    url: string,
    target: string | null,
    expanded: boolean,
  ): PooledFrame =>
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

  const sync = (args: StageArgsValue) => {
    const shouldFocus = args.focusSeq !== lastFocusSeq;
    if (shouldFocus) lastFocusSeq = args.focusSeq;

    let activeEntry: PooledFrame | null = null;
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
