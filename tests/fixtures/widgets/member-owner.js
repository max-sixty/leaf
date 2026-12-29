/* Compiled from member-owner.ts by build/typescript.mjs; edit that file. */ /* `<lf-owner>`: places its members as its `move` verb's value says, appending each
 * member id the value lists to the zone it names, as it mounts and on each change. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {

  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const syncOwner = (state                         ) => {
  const value          = state?.move?.value ?? {};
  if (typeof value !== "object" || value === null) return;
  for (const [id, order] of Object.entries(value)) {
    const zone = document.getElementById(id);
    if (!zone || !Array.isArray(order)) continue;
    for (const child of order) {
      const member = typeof child === "string" ? document.getElementById(child) : null;
      if (member && !zone.contains(member)) zone.append(member);
    }
  }
};

const SyncOwner = Mount.make(
  "test/OwnerSync",
  { args: { state: Schema.Any } },
  (_node, initial, changes) =>
    Effect.sync(() => syncOwner(initial.state)).pipe(
      Effect.andThen(
        Stream.runForEach(Stream.drop(changes, 1), ({ state }) =>
          Effect.sync(() => syncOwner(state)),
        ),
      ),
      Effect.as(Component.noop),
    ),
);

const Owner = Html.component({
  name: "Owner",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.onMount(SyncOwner({ state: h.props.state })).children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
      ),
    ),
});

export default defineWidget("lf-owner", Owner);
