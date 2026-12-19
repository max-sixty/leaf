/* The pages served on this machine now (`readLivePages`).

   The list is the machine's, not the page's, so it travels apart from the page's
   state: `/api/pages` answers it, and nothing this page reads waits for it or agrees
   with it. Each news look names the list's reading beside the page's own
   (state-feed.js, `hearPages`). This service fetches `/api/pages` only while a reactive
   reader holds `watched` and the reading differs from the one last asked for; while
   unwatched, it retains the latest reading so the first reader fetches at once without
   waiting for the next news look. So another page's change re-reads this list alone, and
   never this page's state. Until the list has been read, a reader gets `null` rather
   than an empty list, so it can say the pages are loading rather than that none are
   live. */
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  FiberHandle,
  HttpClient,
  Layer,
  Schema,
} from "/vendor/effect-ui.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";
import { DocumentConfig } from "../state/context.js";
import { executeHttp } from "../transport/http.js";
import type { ServedLivePage, ServedPagesResponse } from "../../types/contract.js";

export type LivePagesService = Readonly<{
  hearPages: (heard: string | null | undefined) => void;
}>;

type LivePage = ServedLivePage;

class PagesReadError extends Schema.TaggedError<
  PagesReadError,
  { readonly brand: unique symbol }
>()("PagesReadError", {
  message: Schema.String,
}) {}

const NONE: readonly LivePage[] = Object.freeze([]);
// The live neighbours, in title order (presence.py), or null until read.
const neighbours = createStateAtom<readonly LivePage[] | null>(null);
const syncs = new Set<() => void>();

// Mounted only while a reactive reader follows it; Effect deletes the node before its
// finalizer runs on the next task after the last reader unsubscribes.
const watched = Atom.make((get) => {
  for (const sync of syncs) sync();
  get.addFinalizer(() => {
    for (const sync of syncs) sync();
    neighbours.set(null);
  });
});

/** The machine's other live pages, read through `get` (widget-api.js, `readLivePages`),
 *  or null until the list has been read. One-shot reads (`readAtom`, lacking
 *  `addFinalizer` as in `followKeys`) return the list already held without starting a
 *  fetch. */
export const readLivePages = (get: AtomRead) => {
  if ("addFinalizer" in get) get(watched);
  return get(neighbours.atom);
};

export class LivePages extends Context.Service<LivePages, LivePagesService>()(
  "leaf/LivePages",
) {
  static readonly layer = Layer.effect(
    LivePages,
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const httpClient = yield* HttpClient.HttpClient;
      const registry = yield* AtomRegistry.AtomRegistry;
      const runPages = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );
      let heard: string | null | undefined;
      // Cleared on failure or unwatch so the next look or subscriber fetches again.
      let asked: string | undefined;

      // Interrupting the fiber aborts its fetch signal before or during JSON parsing
      // and skips the failure handler, so a read superseded by a newer reading neither
      // writes stale rows nor clears `asked`.
      const readPages: Effect.Effect<void> = Effect.suspend(() =>
        executeHttp(config.pageUrl("api/pages"), {}, (response) =>
          Effect.gen(function* () {
            if (!response.ok) {
              return yield* new PagesReadError({
                message: `pages returned HTTP ${response.status}`,
              });
            }
            return (yield* Effect.tryPromise(() =>
              response.json(),
            )) as ServedPagesResponse;
          }),
        ),
      ).pipe(
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.tap((pages) =>
          Effect.sync(() => {
            neighbours.set(Object.freeze(pages));
          }),
        ),
        Effect.catch(() =>
          Effect.sync(() => {
            asked = undefined;
          }),
        ),
      );

      const sync = () => {
        const want =
          typeof heard === "string" && registry.getNodes().has(watched)
            ? heard
            : undefined;
        if (heard === null) neighbours.set(NONE);
        if (want === asked) return;
        asked = want;
        runPages(want === undefined ? Effect.void : readPages);
      };

      /** Record a news look's token, null for none live, or undefined when the look heard
       *  nothing (ending any read still out as the feed does in `abandonReads`, while
       *  leaving the list standing). */
      const hearPagesFn = (next: string | null | undefined) => {
        heard = next;
        sync();
      };

      syncs.add(sync);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          syncs.delete(sync);
          neighbours.set(null);
        }),
      );
      return { hearPages: hearPagesFn };
    }),
  );
}
