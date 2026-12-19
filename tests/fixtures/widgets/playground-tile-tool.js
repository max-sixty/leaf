/* Compiled from playground-tile-tool.ts by build/typescript.mjs; edit that file. */ /* `<lf-tile-tool>`: a playground contributor that draws the playground's actions
 * itself. Grow adds one to the `tile` slice's size, and its own Keep and Reset buttons
 * choose and reset the playground; an exhibit draws only Grow. */
import { Command, Effect, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { PlaygroundMessage, PlaygroundShare } from "/widgets/lf-playground.js";

const Msg = UiSchema.TaggedEnum({
  Grew: {},
  Choose: {},
  Reset: {},
  Sync: {},
});

const InitSync = Command.make("TileTool.initSync", {}, () =>
  Effect.succeed(Msg.Sync()),
);

const isRecord = (value         )                                             =>
  typeof value === "object" && value !== null;

/** The size the playground's `tile` slice holds, if it holds one. */
const sizeIn = (values         )                     => {
  const tile = isRecord(values) ? values.tile : undefined;
  return isRecord(tile) && typeof tile.size === "number" ? tile.size : undefined;
};

const TileTool = Html.component({
  name: "TileTool",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Msg,
  reads: {
    playground: {
      provider: PlaygroundShare,
      optional: true,
      onChange: () => Msg.Sync(),
      report: () => ({
        actions: true,
        slices: { tile: { default: { size: 2 }, editor: "tile-tools" } },
      }),
    },
  },
}).make({
  init: ($) => $.set(null).run(InitSync.make()),
  update: {
    Grew: ($) => {
      const size = sizeIn($.reads.playground?.values) ?? 2;
      return $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { tile: { size: size + 1 } } }),
      );
    },
    Choose: ($) => $.send(PlaygroundShare, PlaygroundMessage.Choose()),
    Reset: ($) => $.send(PlaygroundShare, PlaygroundMessage.Reset()),
    Sync: ($) => {
      const size = sizeIn($.reads.playground?.values);
      if (!size) return $.model;
      const text = `Make tiles ${size} units.`;
      if ($.reads.playground?.instruction === text) return $.model;
      return $.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text }));
    },
  },
  view: (h) => {
    const shared = h.reads.playground;
    const size = sizeIn(shared?.values) ?? 2;
    const chosen = Boolean(shared?.chosen);
    const choosable = Boolean(shared?.choosable);
    return drawRoot(h, (root) =>
      root.children(
        h.div
          .attr("id", "tile-tools")
          .attr("data-lf-gen", "1")
          .attr("data-lf-said", "")
          .attr("data-size", String(size))
          .children(
            h.button.attr("type", "button").on("click", Msg.Grew()).children("Grow"),
            h.props.exhibit
              ? null
              : h.button
                  .attr("type", "button")
                  .class("tile-save")
                  .attr("data-lf-playground-choose", "")
                  .attr("data-lf-room", "Keep this size\nUndo choice")
                  .attr("aria-disabled", choosable ? undefined : "true")
                  .on("click", Msg.Choose())
                  .children(h.span.children(chosen ? "Undo choice" : "Keep this size")),
            h.props.exhibit
              ? null
              : h.button
                  .attr("type", "button")
                  .on("click", Msg.Reset())
                  .children("Reset"),
          ),
      ),
    );
  },
});

export default defineWidget("lf-tile-tool", TileTool);
