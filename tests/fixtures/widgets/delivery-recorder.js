/* Compiled from delivery-recorder.ts by build/typescript.mjs; edit that file. */ /* A data reader, served under one tag per contract it declares, that draws the value
 * it reads as JSON and records each delivery of it in `window.dataDeliveries`, which
 * every tag's module shares. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";

const tag =
  new URL(import.meta.url).pathname.split("/").at(-1)?.replace(/\.js$/, "") ?? "";

const record = (delivery                                ) => {
  const deliveries          = Reflect.get(window, "dataDeliveries");
  if (Array.isArray(deliveries)) deliveries.push(delivery);
  else Object.assign(window, { dataDeliveries: [delivery] });
};

const RecordDelivery = Mount.make(
  "test/RecordDelivery",
  { args: { id: Schema.String, value: Schema.Unknown } },
  (_node             , _initial, changes) =>
    Stream.runForEach(changes, ({ id, value }) =>
      Effect.sync(() => record({ id, value })),
    ).pipe(Effect.as(Component.noop)),
);

const Feed = Html.component({
  name: tag,
  props: Schema.Struct({ ...widgetProps, value: Schema.optional(InputReading()) }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const value = h.props.value?.value ?? null;
    return drawRoot(h, (root) =>
      root.children(
        h.span
          .onMount(RecordDelivery({ id: h.props.id ?? "", value }))
          .children(JSON.stringify(value)),
      ),
    );
  },
});

export default defineWidget(tag, Feed);
