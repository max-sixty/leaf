/* Warm LRU iframe pool for `<lf-fleet>`, kept in one cohesive `Mount` so switching pages
 * or updating the sidebar never reparents or reloads visited frames.
 *
 * Once a frame loads, its recorded URL drops `?t=` (matching Leaf's bootstrap cookie
 * handoff). Returning to a loaded frame with no deep-link leaves `iframe.src` untouched
 * so scroll position and in-frame state stay intact; passing `target` or `thread` writes
 * only the hash-updated URL for a same-document jump (including re-clicking the same
 * deep link, detected via `focusSeq`, while leaving unrelated page updates alone); a
 * changed origin (such as a server restart on a new port) reloads with the fresh URL.
 * A shown page that leaves the list, as while its server restarts, comes with no title
 * or URL, and its frame stands as it is.
 *
 * The address names the page the stage shows (`?page=`, model.ts's `PAGE_PARAM`),
 * renaming the entry the user is on through Leaf's history (`replaceEntry`), which
 * keeps where the user was on it.
 *
 * Cross-port Leaf embed contract (`browser/runtime/base/embed-host.ts`):
 * - On each iframe's `load`, sends `{ type: "leaf-embed", kind: "hello" }` to its exact
 *   origin (never `"*"`).
 * - Accepts `{ type: "leaf-embed", kind: "return" }` only from a pooled iframe's
 *   `contentWindow` matching its recorded origin, reporting `onReturn`.
 * - Reports `"page"` via `onFocus` while focus is on a pooled frame, otherwise `"hub"`. */
import { Effect, Mount, Queue, Schema, Stream } from "/vendor/effect-ui.js";
import { keeps } from "/runtime/lib/keeps.js";
import {
  focusDestination,
  onCurrentLocation,
  replaceEntry,
} from "/runtime/widget-api.js";
import { buildPageTargetUrl, PAGE_PARAM, pageId } from "./model.js";

// The pages the stage keeps loaded, the shown one included, so returning to one of
// them shows it at once rather than loading it again. A hidden page holds its news
// stream, which asks nothing of its server while the page stands
// (runtime/host/state-feed.js), so each one kept costs mostly its memory, and a count
// bounds that memory where an idle time would not.
const MAX_WARM_FRAMES = 12;

export type FocusSurface = "hub" | "page";

const StageArgs = {
  pageKey: Schema.NullOr(Schema.String),
  title: Schema.String,
  url: Schema.String,
  target: Schema.NullOr(Schema.String),
  thread: Schema.NullOr(Schema.String),
  isGone: Schema.Boolean,
  focusSeq: Schema.Number,
};

type StageArgsValue = {
  readonly pageKey: string | null;
  readonly title: string;
  readonly url: string;
  readonly target: string | null;
  readonly thread: string | null;
  readonly isGone: boolean;
  readonly focusSeq: number;
};

type FrameEntry = {
  readonly iframe: HTMLIFrameElement;
  url: string;
  origin: string | null;
  loaded: boolean;
  lastUsed: number;
  isGone: boolean;
};

function originOf(url: string): string | null {
  const parsed = URL.parse(url);
  return parsed && parsed.origin !== "null" ? parsed.origin : null;
}

function nameShownPage(key: string) {
  const url = new URL(location.href);
  url.searchParams.set(PAGE_PARAM, pageId(key));
  replaceEntry(url);
}

function stripToken(url: string): string {
  const parsed = URL.parse(url);
  if (!parsed) return url;
  parsed.searchParams.delete("t");
  return parsed.href;
}

export function makeStageMount<Msg>(callbacks: {
  readonly onReturn: () => Msg;
  readonly onFocus: (surface: FocusSurface) => Msg;
}) {
  return Mount.makeStream(
    "Fleet.Stage",
    { args: StageArgs },
    (container: HTMLElement, initial: StageArgsValue, changes) =>
      Stream.callback<Msg>((queue) =>
        Effect.gen(function* () {
          const controller = new AbortController();
          const { signal } = controller;
          const entries = new Map<string, FrameEntry>();
          let activeKey: string | null = null;
          let lastFocusSeq = initial.focusSeq;
          let useTick = 0;

          const send = (message: Msg) => {
            Queue.offerUnsafe(queue, message);
          };

          const sync = (args: StageArgsValue) => {
            const key = args.pageKey;
            const entry = key === null ? undefined : entries.get(key);
            const url = args.url || entry?.url;
            if (key === null || !url) {
              activeKey = null;
              for (const entry of entries.values()) {
                keeps(entry.iframe, "data-lf-active", null);
              }
              return;
            }

            activeKey = key;
            useTick += 1;
            nameShownPage(key);

            const base = { protocol: location.protocol, hostname: location.hostname };
            const hasDeepLink = args.target !== null || args.thread !== null;
            const initialUrl = buildPageTargetUrl(url, base, {
              target: args.target,
              thread: args.thread,
              stripQuery: false,
            });
            const nextOrigin = originOf(initialUrl);

            if (!entry) {
              const iframe = document.createElement("iframe");
              iframe.className = "lf-fleet-frame";
              iframe.title = args.title;
              iframe.loading = "eager";
              iframe.src = initialUrl;
              const created: FrameEntry = {
                iframe,
                url: initialUrl,
                origin: nextOrigin,
                loaded: false,
                lastUsed: useTick,
                isGone: args.isGone,
              };
              iframe.addEventListener(
                "load",
                () => {
                  created.loaded = true;
                  created.url = stripToken(created.url);
                  if (created.origin) {
                    iframe.contentWindow?.postMessage(
                      { type: "leaf-embed", kind: "hello" },
                      created.origin,
                    );
                  }
                },
                { signal },
              );
              container.append(iframe);
              entries.set(key, created);
            } else {
              if (args.title && entry.iframe.title !== args.title) {
                entry.iframe.title = args.title;
              }
              entry.isGone = args.isGone;
              entry.lastUsed = useTick;
              if (nextOrigin !== entry.origin) {
                entry.loaded = false;
                entry.origin = nextOrigin;
                entry.url = initialUrl;
                entry.iframe.src = initialUrl;
              } else if (hasDeepLink) {
                const targetUrl = buildPageTargetUrl(url, base, {
                  target: args.target,
                  thread: args.thread,
                  stripQuery: entry.loaded,
                });
                if (targetUrl !== entry.url || args.focusSeq !== lastFocusSeq) {
                  entry.url = targetUrl;
                  entry.iframe.src = targetUrl;
                }
              }
            }

            for (const [entryKey, item] of entries) {
              keeps(item.iframe, "data-lf-active", entryKey === key ? "1" : null);
            }

            if (entries.size > MAX_WARM_FRAMES) {
              const victims = [...entries.entries()]
                .filter(([entryKey]) => entryKey !== key)
                .sort((a, b) => {
                  if (a[1].isGone !== b[1].isGone) return a[1].isGone ? -1 : 1;
                  return a[1].lastUsed - b[1].lastUsed;
                });
              while (entries.size > MAX_WARM_FRAMES && victims.length > 0) {
                const victim = victims.shift();
                if (!victim) break;
                victim[1].iframe.remove();
                entries.delete(victim[0]);
              }
            }

            if (args.focusSeq !== lastFocusSeq) {
              lastFocusSeq = args.focusSeq;
              const active = activeKey ? entries.get(activeKey) : undefined;
              // Firefox ignores cross-origin `iframe.focus()` during a keydown task.
              if (active && !focusDestination(active.iframe, "move")) {
                setTimeout(() => focusDestination(active.iframe, "move"));
              }
            }
          };

          window.addEventListener(
            "message",
            (event: MessageEvent) => {
              const data = event.data as { type?: unknown; kind?: unknown } | null;
              if (!data || data.type !== "leaf-embed" || data.kind !== "return") return;
              for (const entry of entries.values()) {
                if (entry.iframe.contentWindow !== event.source) continue;
                if (entry.origin && event.origin === entry.origin) {
                  send(callbacks.onReturn());
                }
                return;
              }
            },
            { signal },
          );

          const stopLocation = onCurrentLocation((node) => {
            send(callbacks.onFocus(container.contains(node) ? "page" : "hub"));
          });

          sync(initial);

          yield* Effect.forkScoped(
            Stream.runForEach(changes, (next) => Effect.sync(() => sync(next))),
          );

          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              stopLocation();
              controller.abort();
              for (const entry of entries.values()) entry.iframe.remove();
              entries.clear();
            }),
          );
        }),
      ),
  );
}
