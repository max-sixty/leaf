/* Compiled from reveal-items.ts by build/typescript.mjs; edit that file. */ /* Items drawn one at a time, `a` or `b`, each in four parts addressed `item/part`
 * (`data-lf-address`), that draws the part a trip asks for (`WidgetReveal`). The item
 * drawn arrives at once; the other a moment after it is asked for, or, while the
 * page's `window.__holdReveal` is set, once a test calls the resolver it leaves in
 * `window.__reveals`. A trip to an item it doesn't hold is answered with no place. */
import { Command, Effect, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  widgetProps,
  WidgetReveal,
} from "/runtime/effect-widget.js";

const Shown = Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) });
const ItemsMsg = UiSchema.TaggedEnum({
  Asked: { id: Schema.Number, key: Schema.String },
  Show: { item: Schema.String, shown: Schema.NullOr(Shown) },
});

const arrival = () =>
  new Promise      ((resolve) => {
    if (!Reflect.get(window, "__holdReveal")) {
      setTimeout(resolve, 50);
      return;
    }
    const held          = Reflect.get(window, "__reveals");
    const reveals = Array.isArray(held) ? held : [];
    reveals.push(resolve);
    Object.assign(window, { __reveals: reveals });
  });

const Fetch = Command.make(
  "test/FetchItem",
  { args: { item: Schema.String, shown: Shown } },
  ({ item, shown }) =>
    Effect.as(Effect.promise(arrival), ItemsMsg.Show({ item, shown })),
);

const Items = Html.component({
  name: "Items",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ item: Schema.String, shown: Schema.NullOr(Shown) }),
  message: ItemsMsg,
  reads: {
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? ItemsMsg.Asked(trip) : undefined),
      report: (model) => model.shown,
    },
  },
}).make({
  init: () => ({ item: "a", shown: null }),
  update: {
    Asked: ($, { id, key }) => {
      const item = key.split("/")[0] ?? "";
      if (!["a", "b"].includes(item))
        return $.evolve({ shown: () => ({ id, at: null }) });
      const shown = { id, at: key };
      return item === $.model.item
        ? $.evolve({ shown: () => shown })
        : $.run(Fetch.make({ item, shown }));
    },
    Show: ($, { item, shown }) => $.evolve({ item, shown: () => shown }),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        h.div.style({ display: "contents" }).children(
          ...["a", "b"].map((item) =>
            h.button
              .key(`show-${item}`)
              .attr("data-show", item)
              .on("click", ItemsMsg.Show({ item, shown: null }))
              .children(`Item ${item}`),
          ),
          ...[1, 2, 3, 4].map((part) =>
            h.p
              .key(`${model.item}-${part}`)
              .attr("data-item", model.item)
              .attr("data-part", String(part))
              .attr("data-lf-address", `${model.item}/${part}`)
              .style({ minHeight: "400px" })
              .children(`Item ${model.item}, part ${part}.`),
          ),
        ),
      ),
    ),
});

export default defineWidget("lf-items", Items);
