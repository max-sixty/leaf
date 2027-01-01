/** The page's history, read back from real revision files. */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { activateSource } from "../records/activation";
import { makeServingTestLayer, makeTestPage } from "../records/contract-test-helpers";
import { readEvents } from "../records/events";
import type { ServedHistoryPassage } from "../records/served-readings";
import { readPageHistory } from "./page-history";

const page = (main: string) =>
  `<!doctype html><html lang="en"><head><title>Ferry</title></head><body><main class="layout-column">${main}</main></body></html>`;

/** What each revision of a page saved as `mains`, in turn, holds. */
const historyOf = (mains: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const made = yield* makeTestPage({
      prefix: "leaf-history-",
      html: page(mains[0]!),
    });
    return yield* Effect.gen(function* () {
      for (const main of mains) {
        yield* made.writeHtml(page(main));
        const { error } = yield* activateSource(made.pageDir);
        assert.isNull(error);
      }
      const events = yield* readEvents(made.pageDir);
      const sent = [
        ...(yield* Stream.runCollect(readPageHistory(made.pageDir, events))),
      ];
      const list: Array<ServedHistoryPassage> = [];
      return sent.map(({ splices, ...revision }) => {
        for (const { at, drop, add } of splices) list.splice(at, drop, ...add);
        const added = splices.flatMap(({ add }) => add.map(({ passage }) => passage));
        return { ...revision, added, list: [...list] };
      });
    }).pipe(Effect.provide(makeServingTestLayer(made.stateHome)));
  }).pipe(Effect.provide(BunServices.layer));

const numberOf = (list: ReadonlyArray<ServedHistoryPassage>, words: string) =>
  list.find((passage) => passage.words === words)?.passage;

const TIMES = "<p>The first boat leaves at seven every morning.</p>";
const FARES = "<p>A return ticket costs nine pounds.</p>";
const DOGS = "<p>Dogs travel free on the open deck.</p>";

describe("source/page-history", () => {
  it.live(
    "a passage keeps its number as it is rewritten or moved, and loses it when removed",
    () =>
      Effect.gen(function* () {
        const [first, rewritten, moved, removed, same] = yield* historyOf([
          `<h1 id="t">Ferry</h1><section id="boats">${TIMES}${FARES}${DOGS}</section>`,
          `<h1 id="t">Ferries</h1><section id="boats">${TIMES.replace("seven", "eight")}${FARES}${DOGS}</section>`,
          `<h1 id="t">Ferries</h1><section id="boats">${DOGS}${TIMES.replace("seven", "eight")}${FARES}</section>`,
          `<h1 id="t">Ferries</h1><section id="boats">${DOGS}${TIMES.replace("seven", "eight")}</section>`,
          `<h1 id="t">Ferries</h1><section id="boats">${DOGS}${TIMES.replace("seven", "eight")}</section><!-- a note -->`,
        ]);
        assert.deepStrictEqual(
          first!.list.map(({ tag, id, words }) => [tag, id, words]),
          [
            ["h1", "t", "Ferry"],
            ["p", "boats", "The first boat leaves at seven every morning."],
            ["p", "boats", "A return ticket costs nine pounds."],
            ["p", "boats", "Dogs travel free on the open deck."],
          ],
        );
        const [title, times, fares, dogs] = first!.list.map(({ passage }) => passage);
        assert.deepStrictEqual(rewritten!.added, [title, times]);
        assert.strictEqual(
          numberOf(rewritten!.list, "The first boat leaves at eight every morning."),
          times,
        );
        assert.deepStrictEqual(
          moved!.list.map(({ passage }) => passage),
          [title, dogs, times, fares],
        );
        assert.deepStrictEqual(
          removed!.list.map(({ passage }) => passage),
          [title, dogs, times],
        );
        assert.deepStrictEqual([removed!.added, same!.added], [[], []]);
        assert.deepStrictEqual(
          [first, same].map((one) => [
            one!.revision,
            /^r\d+-[0-9a-f]{16}$/.test(one!.activation),
          ]),
          [
            [1, true],
            [5, true],
          ],
        );
      }),
  );

  it.live(
    "a table's new figure takes the old one's place, and a passage gone for good comes back as a new one",
    () =>
      Effect.gen(function* () {
        const table = (figure: string) =>
          `<table id="t"><tbody><tr><td>Boats</td><td>${figure}</td></tr></tbody></table>`;
        const [before, after, gone, back] = yield* historyOf([
          table("12") + DOGS,
          table("47") + DOGS,
          table("47"),
          table("47") + DOGS,
        ]);
        assert.strictEqual(numberOf(after!.list, "47"), numberOf(before!.list, "12"));
        assert.strictEqual(gone!.list.length, 2);
        const dogs = "Dogs travel free on the open deck.";
        assert.notStrictEqual(numberOf(back!.list, dogs), numberOf(before!.list, dogs));
      }),
  );

  it.live(
    "a rewrite continues the passage it is most like, and a changed tag is a change",
    () =>
      Effect.gen(function* () {
        const [before, after] = yield* historyOf([
          "<p>Travel by boat at noon.</p><p>Travel by bus at dawn.</p><p>Fares</p>",
          "<p>Travel by bus at dusk.</p><h2>Fares</h2>",
        ]);
        assert.deepStrictEqual(
          after!.list.map(({ tag, passage }) => [tag, passage]),
          [
            ["p", numberOf(before!.list, "Travel by bus at dawn.")],
            ["h2", numberOf(before!.list, "Fares")],
          ],
        );
      }),
  );

  it.live(
    "a passage that holds others says all its words, and keeps its own apart",
    () =>
      Effect.gen(function* () {
        const [only] = yield* historyOf([
          "<ul><li id='a'>Bring <b>a coat</b><ul><li>and a hat</li></ul></li></ul><div id='d'>Loose words<p>in a box</p></div>",
        ]);
        assert.deepStrictEqual(
          only!.list.map(({ passage: _, ...rest }) => rest),
          [
            {
              tag: "li",
              id: "a",
              words: "Bring a coat",
              says: "Bring a coat and a hat",
            },
            { tag: "li", id: "a", words: "and a hat" },
            { tag: "div", id: "d", words: "Loose words" },
            { tag: "p", id: "d", words: "in a box" },
          ],
        );
      }),
  );
});
