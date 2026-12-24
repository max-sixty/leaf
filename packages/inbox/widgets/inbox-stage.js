/* Compiled from inbox-stage.ts by build/typescript.mjs; edit that file. */ /* Warm LRU `?focus=` iframe stage for `<lf-inbox>`, backed by the shared embed-stage
 * pool (`runtime/lib/embed-stage.ts`).
 *
 * Switching between two decisions on the same page—or toggling `Show full page`—posts a
 * `{ type: "leaf-embed", kind: "focus", target, expanded, land }` directive with zero
 * reload, while the next 1–2 live neighbor pages warm in the background. Per-frame focus
 * state is keyed by `PooledFrame` identity in a `WeakMap` so evicting a frame drops its
 * state with it and reopening that page always starts from the newly requested target. */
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






















export function makeInboxStageMount     (onReturn           ) {
  return Mount.makeStream(
    "Inbox.Stage",
    { args: StageArgs },
    (container             , initial                , changes) =>
      Stream.callback     ((queue) =>
        Effect.gen(function* () {
          const controller = new AbortController();
          const { signal } = controller;
          // Start at 0 rather than `initial.focusSeq` so the first decision opened in
          // Queue layout (which mounts the stage with `focusSeq === 1`) still focuses
          // its iframe and lands on its question.
          let lastFocusSeq = 0;
          const focusMeta = new WeakMap                        ();

          const metaFor = (
            entry             ,
            target               ,
            expanded         ,
          )            => {
            const existing = focusMeta.get(entry);
            if (existing) return existing;
            const created            = { target, expanded, pendingLand: false };
            focusMeta.set(entry, created);
            return created;
          };

          const sendFocus = (
            entry             ,
            target               ,
            expanded         ,
            land         ,
          ) => {
            const meta = metaFor(entry, target, expanded);
            meta.target = target;
            meta.expanded = expanded;
            if (land) meta.pendingLand = true;
            if (
              pool.postFocus(entry, {
                target: meta.target,
                expanded: meta.expanded,
                land: meta.pendingLand,
              })
            ) {
              meta.pendingLand = false;
            }
          };

          const pool = createEmbedStagePool({
            container,
            frameClass: "lf-inbox-frame",
            signal,
            onLoad: (entry) => {
              const meta = focusMeta.get(entry);
              if (!meta) return;
              if (meta.pendingLand && pool.activeKey() === entry.key) {
                focusDestination(entry.iframe, "move");
              }
              if (
                pool.postFocus(entry, {
                  target: meta.target,
                  expanded: meta.expanded,
                  land: meta.pendingLand,
                })
              ) {
                meta.pendingLand = false;
              }
            },
            onReturn: () => {
              Queue.offerUnsafe(queue, onReturn());
            },
            focusFrame: (iframe) => focusDestination(iframe, "move"),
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
                focusMeta.set(created, { target, expanded, pendingLand: false });
              },
              onOriginChanged: (existing) => {
                focusMeta.set(existing, { target, expanded, pendingLand: false });
              },
              onSameOrigin: (existing) => {
                const meta = metaFor(existing, target, expanded);
                if (meta.target !== target || meta.expanded !== expanded) {
                  sendFocus(existing, target, expanded, false);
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
                ensureFocusedFrame(
                  item.pageKey,
                  item.title,
                  item.url,
                  item.target,
                  false,
                );
              }
            }

            const keep = new Set(args.prefetch.map((item) => item.pageKey));
            pool.activate(args.pageKey, keep);

            if (shouldFocus && activeEntry) {
              const meta = metaFor(activeEntry, args.target, args.expanded);
              pool.focusActive(activeEntry, (entry) =>
                sendFocus(entry, meta.target, meta.expanded, true),
              );
            }
          };

          sync(initial);

          yield* Effect.forkScoped(
            Stream.runForEach(changes, (next) => Effect.sync(() => sync(next))),
          );

          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              controller.abort();
              pool.dispose();
            }),
          );
        }),
      ),
  );
}
