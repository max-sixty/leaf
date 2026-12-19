/* Compiled from derived-rows.ts by build/typescript.mjs; edit that file. */ /* A widget whose input the markup leaves unbound, so it draws rows no source supplied,
 * each a datum by its stable key with an Inspect offer. `window.lfDerived.show(rows)`
 * replaces the rows it draws. */
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  datumMarks,
  defineWidget,
  drawRoot,
  widgetProps,
} from "/runtime/effect-widget.js";
import { offerAttributes } from "/runtime/lib/controls.js";

const Row = Schema.Struct({ key: Schema.String, value: Schema.String });

const DerivedMsg = UiSchema.TaggedEnum({ Show: { rows: Schema.Array(Row) } });

const DerivedHost = Mount.makeStream("test/DerivedHost", {}, () =>
  Stream.callback                        ((queue) =>
    Effect.sync(() => {
      Object.assign(window, {
        lfDerived: {
          show(rows                ) {
            Queue.offerUnsafe(queue, DerivedMsg.Show({ rows }));
          },
        },
      });
    }),
  ),
);

const Derived = Html.component({
  name: "Derived",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ rows: Schema.Array(Row) }),
  message: DerivedMsg,
}).make({
  init: () => ({
    rows: [
      { key: "api", value: "Ready" },
      { key: "worker", value: "Ready" },
    ],
  }),
  update: {
    Show: (_$, { rows }) => ({ rows }),
  },
  view: (h, model) =>
    drawRoot(h, (root) =>
      root.children(
        h.div
          .style({ display: "contents" })
          .onMount(DerivedHost())
          .children(
            model.rows.map(({ key, value }) =>
              h.p
                .key(key)
                .attrs(datumMarks(key, null))
                .children(
                  value,
                  h.button
                    .attrs(offerAttributes("button", "inspect"))
                    .children("Inspect"),
                ),
            ),
          ),
      ),
    ),
});

export default defineWidget("lf-derived", Derived);
