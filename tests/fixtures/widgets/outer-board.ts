/* A board whose own code keeps its columns' cards where its `move` state orders them:
 * each column's id names the ids of the cards it holds, and a card standing elsewhere
 * moves into the column that names it. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const syncColumns = (order: unknown) => {
  if (typeof order !== "object" || order === null) return;
  for (const [id, cards] of Object.entries(order)) {
    const column = document.getElementById(id);
    if (!column || !Array.isArray(cards)) continue;
    for (const cardId of cards) {
      const card = typeof cardId === "string" ? document.getElementById(cardId) : null;
      if (card && card.parentElement !== column) column.append(card);
    }
  }
};

const SyncColumns = Mount.make(
  "test/OuterBoardSync",
  { args: { order: Schema.Unknown } },
  (_node: HTMLElement, initial, changes) =>
    Effect.sync(() => syncColumns(initial.order)).pipe(
      Effect.andThen(
        Stream.runForEach(Stream.drop(changes, 1), ({ order }) =>
          Effect.sync(() => syncColumns(order)),
        ),
      ),
      Effect.as(Component.noop),
    ),
);

const OuterBoard = Html.component({
  name: "OuterBoard",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(SyncColumns({ order: h.props.state?.move?.value }))
          .children(renderSource(h, h.props.children ?? [])),
      ),
    ),
});

export default OuterBoard satisfies WidgetComponent;
