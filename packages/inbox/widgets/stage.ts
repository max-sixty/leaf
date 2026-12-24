/* Warm LRU `?focus=` iframe stage for `<lf-inbox>`.
 *
 * Keeps up to `MAX_WARM_FRAMES` live neighboring pages mounted so switching between two
 * decisions on the same page—or toggling `Show full page`—sends a single `postMessage`
 * (`{ type: "leaf-embed", kind: "focus", ... }`) with zero reload, and advancing to the
 * next page hits a prefetched warm frame.
 *
 * Cross-port Leaf embed contract (`browser/runtime/base/embed-host.ts`):
 * - On each iframe's `load`, sends `{ type: "leaf-embed", kind: "hello" }` followed by
 *   its current `{ type: "leaf-embed", kind: "focus", target, expanded, land }` to its
 *   exact recorded origin (never `"*"`).
 * - Moves browser focus onto the active iframe BEFORE posting `land: true` (retrying in
 *   a macrotask when Firefox declines cross-origin `iframe.focus()` during a `keydown`
 *   task), so landing on the framed question activates native `1`–`9` in both Chromium
 *   and Firefox.
 * - Accepts `{ type: "leaf-embed", kind: "return" }` (Escape from the framed page) only
 *   from a pooled iframe's `contentWindow` matching its recorded origin. */
import { Effect, Mount, Queue, Schema, Stream } from "/vendor/effect-ui.js";
import { keeps } from "/runtime/lib/keeps.js";
import { focusDestination } from "/runtime/widget-api.js";

const MAX_WARM_FRAMES = 8;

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

type FrameEntry = {
  readonly pageKey: string;
  readonly iframe: HTMLIFrameElement;
  origin: string | null;
  loaded: boolean;
  lastUsed: number;
  lastTarget: string | null;
  lastExpanded: boolean;
  pendingLand: boolean;
};

function originOf(url: string): string | null {
  const parsed = URL.parse(url);
  return parsed && parsed.origin !== "null" ? parsed.origin : null;
}

export function makeInboxStageMount<Msg>(onReturn: () => Msg) {
  return Mount.makeStream(
    "Inbox.Stage",
    { args: StageArgs },
    (container: HTMLElement, initial: StageArgsValue, changes) =>
      Stream.callback<Msg>((queue) =>
        Effect.gen(function* () {
          const controller = new AbortController();
          const { signal } = controller;
          const entries = new Map<string, FrameEntry>();
          // Start at 0 rather than `initial.focusSeq` so the first decision opened in
          // Queue layout (which mounts the stage with `focusSeq === 1`) still focuses
          // its iframe and lands on its question.
          let lastFocusSeq = 0;
          let activePageKey: string | null = null;
          let useTick = 0;

          const postFocus = (
            entry: FrameEntry,
            target: string | null,
            expanded: boolean,
            land: boolean,
          ) => {
            entry.lastTarget = target;
            entry.lastExpanded = expanded;
            if (land) entry.pendingLand = true;
            if (entry.loaded && entry.origin) {
              entry.iframe.contentWindow?.postMessage(
                {
                  type: "leaf-embed",
                  kind: "focus",
                  target,
                  expanded,
                  land: entry.pendingLand,
                },
                entry.origin,
              );
              entry.pendingLand = false;
            }
          };

          const focusAndLand = (entry: FrameEntry) => {
            if (activePageKey !== entry.pageKey) return;
            // Firefox ignores cross-origin `iframe.focus()` during a keydown task;
            // defer the `land: true` post until after the iframe holds focus so the
            // framed question's focus and digit bindings stick.
            if (focusDestination(entry.iframe, "move")) {
              postFocus(entry, entry.lastTarget, entry.lastExpanded, true);
              return;
            }
            setTimeout(() => {
              if (signal.aborted || activePageKey !== entry.pageKey) return;
              focusDestination(entry.iframe, "move");
              postFocus(entry, entry.lastTarget, entry.lastExpanded, true);
            });
          };

          const ensureFrame = (
            pageKey: string,
            title: string,
            url: string,
            target: string | null,
            expanded: boolean,
          ): FrameEntry => {
            useTick += 1;
            const nextOrigin = originOf(url);
            const existing = entries.get(pageKey);
            if (!existing) {
              const iframe = document.createElement("iframe");
              iframe.className = "lf-inbox-frame";
              iframe.title = title;
              iframe.loading = "eager";
              iframe.src = url;
              const created: FrameEntry = {
                pageKey,
                iframe,
                origin: nextOrigin,
                loaded: false,
                lastUsed: useTick,
                lastTarget: target,
                lastExpanded: expanded,
                pendingLand: false,
              };
              iframe.addEventListener(
                "load",
                () => {
                  created.loaded = true;
                  if (created.origin) {
                    iframe.contentWindow?.postMessage(
                      { type: "leaf-embed", kind: "hello" },
                      created.origin,
                    );
                    if (created.pendingLand && activePageKey === created.pageKey) {
                      focusDestination(iframe, "move");
                    }
                    iframe.contentWindow?.postMessage(
                      {
                        type: "leaf-embed",
                        kind: "focus",
                        target: created.lastTarget,
                        expanded: created.lastExpanded,
                        land: created.pendingLand,
                      },
                      created.origin,
                    );
                    created.pendingLand = false;
                  }
                },
                { signal },
              );
              container.append(iframe);
              entries.set(pageKey, created);
              return created;
            }
            if (title && existing.iframe.title !== title) {
              existing.iframe.title = title;
            }
            existing.lastUsed = useTick;
            if (nextOrigin !== existing.origin) {
              existing.loaded = false;
              existing.origin = nextOrigin;
              existing.lastTarget = target;
              existing.lastExpanded = expanded;
              existing.pendingLand = false;
              existing.iframe.src = url;
            } else if (
              existing.lastTarget !== target ||
              existing.lastExpanded !== expanded
            ) {
              postFocus(existing, target, expanded, false);
            }
            return existing;
          };

          const sync = (args: StageArgsValue) => {
            const shouldFocus = args.focusSeq !== lastFocusSeq;
            if (shouldFocus) lastFocusSeq = args.focusSeq;

            activePageKey = args.pageKey;
            let activeEntry: FrameEntry | null = null;
            if (activePageKey && args.url) {
              activeEntry = ensureFrame(
                activePageKey,
                args.title,
                args.url,
                args.target,
                args.expanded,
              );
            }

            // Warm the next 1–2 live neighbor pages in the background without stealing focus.
            for (const item of args.prefetch) {
              if (!entries.has(item.pageKey)) {
                ensureFrame(item.pageKey, item.title, item.url, item.target, false);
              }
            }

            for (const [entryKey, item] of entries) {
              const isActive = entryKey === activePageKey;
              keeps(item.iframe, "data-lf-active", isActive ? "1" : null);
              keeps(item.iframe, "inert", isActive ? null : "");
              keeps(item.iframe, "aria-hidden", isActive ? null : "true");
            }

            if (entries.size > MAX_WARM_FRAMES) {
              const keep = new Set<string>([
                ...(activePageKey ? [activePageKey] : []),
                ...args.prefetch.map((p) => p.pageKey),
              ]);
              const victims = [...entries.entries()]
                .filter(([entryKey]) => !keep.has(entryKey))
                .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
              while (entries.size > MAX_WARM_FRAMES && victims.length > 0) {
                const victim = victims.shift();
                if (!victim) break;
                victim[1].iframe.remove();
                entries.delete(victim[0]);
              }
            }

            if (shouldFocus && activeEntry) {
              focusAndLand(activeEntry);
            }
          };

          window.addEventListener(
            "message",
            (event: MessageEvent) => {
              const data = event.data as Record<string, unknown> | null;
              if (!data || data.type !== "leaf-embed" || data.kind !== "return") return;
              for (const entry of entries.values()) {
                if (entry.iframe.contentWindow !== event.source) continue;
                if (!entry.origin || event.origin !== entry.origin) return;
                Queue.offerUnsafe(queue, onReturn());
                return;
              }
            },
            { signal },
          );

          sync(initial);

          yield* Effect.forkScoped(
            Stream.runForEach(changes, (next) => Effect.sync(() => sync(next))),
          );

          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              controller.abort();
              for (const entry of entries.values()) entry.iframe.remove();
              entries.clear();
            }),
          );
        }),
      ),
  );
}
