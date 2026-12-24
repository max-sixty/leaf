/* Warm LRU iframe stage for `<lf-fleet>`, backed by the shared embed-stage pool
 * (`runtime/lib/embed-stage.ts`) so switching pages or updating the sidebar never
 * reparents or reloads visited frames.
 *
 * Once a frame loads, its recorded URL drops `?t=` (matching Leaf's bootstrap cookie
 * handoff). Returning to a loaded frame with no deep-link leaves `iframe.src` untouched
 * so scroll position and in-frame state stay intact; passing `target` or `thread` writes
 * only the hash-updated URL for a same-document jump (including re-clicking the same
 * deep link, detected via `focusSeq`, while leaving unrelated page updates alone), and
 * going to a `target` asks the page to put the user on that question
 * (`base/embed-host.ts`, `land`); a changed origin (such as a server restart on a new
 * port) reloads with the fresh URL.
 * A shown page that leaves the list, as while its server restarts, comes with no title
 * or URL, and its frame stands as it is.
 *
 * The address names the page the stage shows (`?page=`, model.ts's `PAGE_PARAM`),
 * renaming the entry the user is on through Leaf's history (`replaceEntry`), which
 * keeps where the user was on it. */
import { Effect, Mount, Queue, Schema, Stream } from "/vendor/effect-ui.js";
import { createEmbedStagePool, stripToken } from "/runtime/lib/embed-stage.js";
import {
  focusDestination,
  onCurrentLocation,
  replaceEntry,
} from "/runtime/widget-api.js";
import { buildPageTargetUrl, PAGE_PARAM, pageId } from "./model.js";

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

function nameShownPage(key: string) {
  const url = new URL(location.href);
  url.searchParams.set(PAGE_PARAM, pageId(key));
  replaceEntry(url);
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
          let lastFocusSeq = initial.focusSeq;

          const send = (message: Msg) => {
            Queue.offerUnsafe(queue, message);
          };

          const pool = createEmbedStagePool({
            container,
            frameClass: "lf-fleet-frame",
            signal,
            onLoad: (entry) => {
              entry.url = stripToken(entry.url);
            },
            onReturn: () => send(callbacks.onReturn()),
            focusFrame: (iframe) => focusDestination(iframe, "move"),
          });

          const sync = (args: StageArgsValue) => {
            const key = args.pageKey;
            const existing = key === null ? undefined : pool.get(key);
            const url = args.url || existing?.url;
            if (key === null || !url) {
              pool.activate(null);
              return;
            }

            nameShownPage(key);

            const base = { protocol: location.protocol, hostname: location.hostname };
            const hasDeepLink = args.target !== null || args.thread !== null;
            const initialUrl = buildPageTargetUrl(url, base, {
              target: args.target,
              thread: args.thread,
              stripQuery: false,
            });

            const active = pool.ensure({
              key,
              title: args.title,
              url: initialUrl,
              evictFirst: args.isGone,
              onSameOrigin: (entry) => {
                if (!hasDeepLink) return;
                const targetUrl = buildPageTargetUrl(url, base, {
                  target: args.target,
                  thread: args.thread,
                  stripQuery: entry.loaded,
                });
                if (targetUrl !== entry.url || args.focusSeq !== lastFocusSeq) {
                  entry.url = targetUrl;
                  entry.iframe.src = targetUrl;
                }
              },
            });

            pool.activate(key);

            if (args.focusSeq !== lastFocusSeq) {
              lastFocusSeq = args.focusSeq;
              const { target, thread } = args;
              pool.focusActive(active, (entry) => {
                if (target !== null && thread === null)
                  pool.postFocus(entry, { target, expanded: true, land: true });
              });
            }
          };

          // A user who lets go of what they were on stands at nothing, where Fleet's keys
          // don't answer, so they return to Fleet as from a page.
          const stopLocation = onCurrentLocation((node, cause) => {
            if (node === null && cause !== "drop") send(callbacks.onReturn());
            else send(callbacks.onFocus(container.contains(node) ? "page" : "hub"));
          });

          sync(initial);

          yield* Effect.forkScoped(
            Stream.runForEach(changes, (next) => Effect.sync(() => sync(next))),
          );

          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              stopLocation();
              controller.abort();
              pool.dispose();
            }),
          );
        }),
      ),
  );
}
