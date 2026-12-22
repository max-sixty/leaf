// A board on a plain page from Effect UI's own SortableGroup: 3 columns, 30 cards.
import { Effect, Layer, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { BrowserHost, Html } from "effect/ui/html";
import { SortableGroup } from "effect/ui/kit";

const Place = Schema.Struct({ list: Schema.String, index: Schema.Number });
const Column = Schema.Struct({ id: Schema.String, cards: Schema.Array(Schema.String) });
const Board = Html.component({
  name: "Board",
  model: Schema.Struct({ columns: Schema.Array(Column) }),
  message: UiSchema.TaggedEnum({ MovedCard: { from: Place, to: Place } }),
}).make({
  init: () => ({
    columns: ["now", "next", "later"].map((id, c) => ({
      id, cards: Array.from({ length: 10 }, (_, n) => `c${c * 10 + n + 1}`),
    })),
  }),
  update: {
    MovedCard: ($, { from, to }) => {
      const columns = $.model.columns.map((c) => ({ ...c, cards: [...c.cards] }));
      const [card] = columns.find((c) => c.id === from.list).cards.splice(from.index, 1);
      columns.find((c) => c.id === to.list).cards.splice(to.index, 0, card);
      globalThis.moved.push(`${card} to ${to.list}[${to.index}]`);
      return { columns };
    },
  },
  view: (h, model) =>
    SortableGroup(h, {
      props: { lists: model.columns.map((c) => ({ id: c.id, items: c.cards })) },
      onEmit: ({ from, to }) => ({ _tag: "MovedCard", from, to }),
      view: (s) =>
        s.root(h.div.class("board")).children(
          model.columns.map((c) =>
            s.list({ element: h.ul.attr("aria-label", c.id), id: c.id }).children(
              c.cards.map((card) =>
                s.item({ element: h.li.id(card), id: card }).children(
                  s.handle({ element: h.button, id: card }).attr("aria-label", "Move " + card),
                  h.strong(card),
                  " Words that run on to a second line so the card is as tall as one on a real board, more or less.",
                ),
              ),
            ),
          ),
          s.status(h.div.class("status")).children(
            s.announcement === undefined
              ? ""
              : `${s.announcement.id} ${s.announcement._tag} ${s.announcement.list} ${s.announcement.position}`,
          ),
        ),
    }),
});
globalThis.moved = [];
Effect.runFork(Layer.launch(BrowserHost.mount(Board, {}, document.getElementById("app"))));
