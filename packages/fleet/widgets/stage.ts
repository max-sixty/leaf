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
 * A shown page that leaves the list, as when its server stops, comes with no title or
 * URL, and its frame stands as it is.
 *
 * The summary (summary.ts) shows over the frames with none of them active, and stands in
 * the address and in Back and Forward as a page does (`SUMMARY`).
 *
 * The address names the page the stage shows (`?page=`, model.ts's `PAGE_PARAM`). The
 * first page names the entry the user arrived on (`replaceEntry`), and each page they
 * move to adds one, which Back and Forward return to (`onAddress`). The browser keeps
 * one history for Fleet and all its frames, so without an entry between two pages,
 * Back on the second would change the first, out of the user's sight. */
import { Effect, Mount, Queue, Schema, Stream } from "/vendor/effect-ui.js";
import { Focus } from "/runtime/effect-widget.js";
import { createEmbedStagePool, stripToken } from "/runtime/lib/embed-stage.js";
import { onLocationChange, replaceEntry } from "/runtime/widget-api.js";
import { buildPageTargetUrl, PAGE_PARAM, pageId, SUMMARY } from "./model.js";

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

type StageArgsValue = Schema.Struct.Type<typeof StageArgs>;

export const addressedId = () => new URL(location.href).searchParams.get(PAGE_PARAM);

function nameShownPage(key: string, arriving: boolean) {
  const id = pageId(key);
  const url = new URL(location.href);
  url.searchParams.set(PAGE_PARAM, id);
  if (arriving) replaceEntry(url);
  else if (addressedId() !== id)
    try {
      history.pushState(null, "", url);
    } catch (error) {
      // Safari refuses entries past 100 in 30 seconds, as while a stepping key is held.
      if (!(error instanceof DOMException && error.name === "SecurityError"))
        throw error;
    }
}

export function makeStageMount<Msg>(callbacks: {
  readonly onReturn: () => Msg;
  readonly onFocus: (surface: FocusSurface) => Msg;
  readonly onAddress: (id: string, fromPage: boolean) => Msg;
}) {
  return Mount.makeStream(
    "Fleet.Stage",
    { args: StageArgs },
    (container: HTMLElement, initial: StageArgsValue, changes) =>
      Stream.callback<Msg>((queue) =>
        Effect.gen(function* () {
          const signal = yield* Effect.abortSignal;
          let lastFocusSeq = initial.focusSeq;
          let shownKey: string | null = null;
          let steppedFromPage = false;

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
            focusFrame: (iframe) => Focus.to(iframe, "move"),
          });

          const sync = (args: StageArgsValue) => {
            const key = args.pageKey;
            if (key === SUMMARY) {
              if (key !== shownKey) nameShownPage(key, shownKey === null);
              shownKey = key;
              pool.activate(null);
              return;
            }
            const existing = key === null ? undefined : pool.get(key);
            const url = args.url || existing?.url;
            if (key === null || !url) {
              pool.activate(null);
              return;
            }

            if (key !== shownKey) nameShownPage(key, shownKey === null);
            shownKey = key;

            const initialUrl = buildPageTargetUrl(url, location, {
              target: args.target,
              thread: args.thread,
              stripQuery: false,
            });

            const active = pool.ensure({
              key,
              title: args.title,
              url: initialUrl,
              evictFirst: args.isGone,
            });

            pool.activate(key);

            if (args.focusSeq !== lastFocusSeq) {
              lastFocusSeq = args.focusSeq;
              const { target, thread } = args;
              // A framed page takes focus only once its document has it, so the jump
              // follows the focus.
              pool.focusActive(active, (entry) => {
                if (existing && (target !== null || thread !== null)) {
                  entry.url = buildPageTargetUrl(url, location, {
                    target,
                    thread,
                    stripQuery: entry.loaded,
                  });
                  // Its own entry would stand between the page and the one before it, so
                  // that Back moved only the frame.
                  entry.iframe.contentWindow?.location.replace(entry.url);
                }
                if (target !== null && thread === null)
                  pool.postFocus(entry, { target, expanded: true, land: true });
              });
            }
          };

          // A user who lets go of what they were on stands at nothing, where Fleet's keys
          // don't answer, so they return to Fleet as from a page.
          const stopLocation = onLocationChange((node, cause) => {
            // The user has moved since the step, or Leaf's return put them on the page.
            if (cause !== "drop" && (cause !== "return" || container.contains(node)))
              steppedFromPage = false;
            if (node === null && cause !== "drop") send(callbacks.onReturn());
            else
              send(
                callbacks.onFocus(
                  container.contains(node) || node?.closest(".lf-fleet-summary")
                    ? "page"
                    : "hub",
                ),
              );
          });

          // Back and Forward keep a user who is on a page on the page they show, once
          // Leaf's own return has put them on the row or button they left it by.
          window.navigation?.addEventListener(
            "navigate",
            () => {
              steppedFromPage = container.contains(document.activeElement);
            },
            { signal },
          );
          const stepped = () => {
            const id = addressedId();
            if (id === null || shownKey === null || id === pageId(shownKey)) return;
            send(callbacks.onAddress(id, false));
            window.navigation?.transition?.finished.then(
              () => {
                if (steppedFromPage) send(callbacks.onAddress(id, true));
              },
              () => {},
            );
          };
          addEventListener("popstate", stepped, { signal });

          sync(initial);

          yield* Effect.forkScoped(
            Stream.runForEach(changes, (next) => Effect.sync(() => sync(next))),
          );

          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              stopLocation();
              pool.dispose();
            }),
          );
        }),
      ),
  );
}
