/* The quotes the page's walk tells each change moved (readings/passages.js,
   `WordsChange`, `quotes`), heard as a Layer of the document hears them, for a test of
   the index of quotes (readings/quote-search.js, `told`). */
import { Effect, Layer, Stream } from "/vendor/effect-ui.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { drainReading, PageWalk } from "/runtime/readings/passages.js";

/** Hear the walk's changes until `close`; `take` drains the walk and returns the
 *  quotes told moved since it was last called, in the order first told. */
export function hearQuotes() {
  /** @type {Set<string>} */
  const heard = new Set();
  const close = provideDocumentLayer(
    document,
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
  );
  const take = () => {
    drainReading();
    const quotes = [...heard];
    heard.clear();
    return quotes;
  };
  return { take, close };
}
