/* The pages served on this machine now (`readLivePages`).

   The list is the machine's, not the page's, so it travels apart from the page's
   state: `/api/pages` answers it, and nothing this page reads waits for it or agrees
   with it. Each news look names the list's reading beside the page's own
   (state-feed.js), and the list is asked for again only when that names another
   reading than the one it was last asked for (`hearPages`). So another page's
   change re-reads this list alone, and never this page's state. */
import {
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
// The live neighbours, in title order (presence.py).
const neighbours = createStateAtom(NONE);

/** The machine's other live pages, read through `get` (widget-api.js, `readLivePages`). */
export const readLivePages = (get: AtomRead) => get(neighbours.atom);

export class LivePages extends Context.Service<LivePages, LivePagesService>()(
  "leaf/LivePages",
) {
  static readonly layer = Layer.effect(
    LivePages,
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const httpClient = yield* HttpClient.HttpClient;
      const runPages = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
        Effect.map(unhandledRunner),
      );
      // The list's reading it was last asked for, null for none live, or undefined
      // before the first look, after a look that heard nothing and after a read that
      // failed, so the next look asks again.
      let asked: string | null | undefined;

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

      /** Take in what a news look heard of the list: the reading it names, null for none
       *     live, or undefined for a look that heard nothing. Another reading than the one
       *     last asked for ends the read still out, whose answer could only be older, and
       *     none live empties the list without a read; a new reading is read at once. A
       *     look that heard nothing ends the read too, as the feed ends its state reads
       *     then (state-feed.js, `abandonReads`), and leaves the list as it stands for
       *     the next look to name. */
      const hearPagesFn = (heard: string | null | undefined) => {
        if (heard === asked) return;
        asked = heard;
        runPages(Effect.void);
        if (heard === null) neighbours.set(NONE);
        else if (heard !== undefined) runPages(readPages);
      };

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          asked = undefined;
          neighbours.set(NONE);
        }),
      );
      return { hearPages: hearPagesFn };
    }),
  );
}
