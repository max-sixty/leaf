/* The pages served on this machine now (`readLivePages`).

   The list is the machine's, not the page's, so it travels apart from the page's
   state, and nothing this page reads waits for it or agrees with it. While a reactive
   reader holds `watched` and the tab shows, this service keeps one
   `/api/pages?after=<reading>` request out, naming the reading of the list it holds.
   The server answers once the list's reading differs from that one, or with the list
   unchanged after a bounded wait (http_routes.py, `pages_route`), and the service
   publishes the answer and asks again. So another page's change reaches this list as
   soon as that page's server writes its listing, and never makes this page read its
   own state again.

   The request out holds one of the six connections a browser opens to an origin over
   HTTP/1.1. A hidden tab ends it and asks again once shown, as the news does
   (state-feed.js). A page whose session isn't active asks nothing, since a public
   website visitor's page has no server until they act. An export has no server to ask.
   A live sample's server lists no other page, and a request held in each sample would
   take its host's connections, so a sample asks nothing either. Without a reactive
   reader the service ends its request and drops the list. Until the list has been
   read, a reader gets `null` rather than an empty list, so it can say the pages are
   loading rather than that none are live. A failed request asks again after
   `RETRY_MS`, and the list stands meanwhile.

   An alternative is for a framed page to send its new counts to the page framing it,
   over the same frame bridge that returns focus to the framing page when the user
   presses Escape (base/embed-host.js; Fleet's side is
   packages/fleet/widgets/stage.js). That route is more direct, since the framed page
   tells the framing page itself and no server stands between them. But the count
   would then have two sources, this list and the framed page, and the framing page
   would need ordered updates to tell which is newer. If this list proves slow in use,
   that route is worth trying. */
import { Atom, AtomRegistry, Effect, FiberHandle, Layer } from "/vendor/effect-ui.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import { inSample } from "../base/sample-port.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";
import { DocumentConfig } from "../state/context.js";
import { ServerClient } from "../transport/server-client.js";
import type { ServedLivePage, ServedPagesResponse } from "../../types/contract.js";

// The list held, in title order (presence.py), with the reading that names it. Before
// the first answer there is no list, and the reading names none, which no list's
// reading equals, so the first request is answered at once; an answer naming the
// reading already held changes nothing.
type Held = Readonly<{ reading: string; pages: readonly ServedLivePage[] | null }>;
const UNREAD: Held = Object.freeze({ reading: "", pages: null });
const held = createStateAtom<Held>(UNREAD, {
  equals: (before, after) => before.reading === after.reading,
});
const syncs = new Set<() => void>();

// Mounted only while a reactive reader follows it; Effect deletes the node before its
// finalizer runs on the next task after the last reader unsubscribes.
const watched = Atom.make((get) => {
  for (const sync of syncs) sync();
  get.addFinalizer(() => {
    for (const sync of syncs) sync();
    held.set(UNREAD);
  });
});

/** The machine's other live pages, read through `get` (widget-api.js, `readLivePages`),
 *  or null until the list has been read. One-shot reads (`readAtom`, lacking
 *  `addFinalizer` as in `followKeys`) return the list already held without starting a
 *  request. */
export const readLivePages = (get: AtomRead) => {
  if ("addFinalizer" in get) get(watched);
  return get(held.atom).pages;
};

// How long a failed request waits before asking again, as a failed news look waits for
// the feed's next tick (state-feed.js, `TICK_MS`).
const RETRY_MS = 2000;

export const livePagesLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* DocumentConfig;
    if (config.offlineInteractive || inSample) return;
    const registry = yield* AtomRegistry.AtomRegistry;
    const serverClient = yield* ServerClient;
    const runFollow = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
      Effect.map(unhandledRunner),
    );

    // Interrupting the fiber aborts the request out, before or during JSON parsing, and
    // skips the failure handler, so a request the tab ended publishes nothing. An answer
    // from a server running another runtime fails, and the tab reloads (server-client.js).
    const ask: Effect.Effect<void> = Effect.suspend(() =>
      serverClient.requestJsonEffect<ServedPagesResponse>(
        config.pageUrl(`api/pages?after=${held.peek().reading}`),
        {},
        "the other live pages",
      ),
    ).pipe(
      Effect.flatMap(({ reading, pages }) =>
        Effect.sync(() =>
          held.set(Object.freeze({ reading, pages: Object.freeze(pages) })),
        ),
      ),
      Effect.asVoid,
      Effect.catch(() => Effect.sleep(RETRY_MS)),
    );

    let following = false;
    const sync = () => {
      const follow =
        registry.getNodes().has(watched) &&
        document.visibilityState !== "hidden" &&
        serverClient.sessionIsActive();
      if (follow === following) return;
      following = follow;
      runFollow(follow ? Effect.forever(ask) : Effect.void);
    };

    syncs.add(sync);
    document.addEventListener("visibilitychange", sync);
    const stopActive = serverClient.onSessionActive(sync);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        syncs.delete(sync);
        document.removeEventListener("visibilitychange", sync);
        stopActive();
        held.set(UNREAD);
      }),
    );
  }),
);
