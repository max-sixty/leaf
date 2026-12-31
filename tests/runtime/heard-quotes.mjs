/* The quotes the page's walk keeps for anchor placement (readings/quote-search.js,
   `keptQuotes`), for a test of them, and those each change the walk tells can have moved
   (readings/passages.js, `WordsChange`, `quotes`), heard as a Layer of the document
   hears them. */
import { Effect, Layer, Stream } from "/vendor/effect-ui.js";
import { openLayer } from "./open-layer.mjs";
import { documentContextFor, getService } from "/runtime/base/document-context.js";
import { drainReading, PageWalk } from "/runtime/readings/passages.js";

/** Keep `quotes`, as anchor placement does as it places its threads (`trackQuotes`).
 *  @param {Iterable<string>} quotes */
export const trackQuotes = (quotes) => getService(PageWalk).quotes.trackQuotes(quotes);

/** Hear the walk's changes until `close`; `take` drains the walk and returns the
 *  quotes told moved since it was last called, in the order first told. */
export function hearQuotes() {
  /** @type {Set<string>} */
  const heard = new Set();
  const scope = openLayer(
    Layer.effectDiscard(
      Effect.gen(function* () {
        const walk = yield* PageWalk;
        yield* Stream.runForEach(walk.changes, ({ quotes }) =>
          Effect.sync(() => {
            for (const quote of quotes) heard.add(quote);
          }),
        ).pipe(Effect.forkScoped({ startImmediately: true }));
      }),
    ),
    documentContextFor(document),
  );
  const close = () => scope.close();
  const take = () => {
    drainReading();
    const quotes = [...heard];
    heard.clear();
    return quotes;
  };
  return { take, close };
}
