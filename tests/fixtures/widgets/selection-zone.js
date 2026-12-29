/* Compiled from selection-zone.ts by build/typescript.mjs; edit that file. */ /* `<lf-zone>`: marks `selected` each `<lf-piece>` in it that its `choose` verb's value
 * lists, as it mounts, on each change, and each time a piece moves in or out. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import {

  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";
import { keeps } from "/runtime/lib/keeps.js";

const syncZone = (host             , state                         ) => {
  const chosen          = state?.choose?.value ?? [];
  for (const piece of host.querySelectorAll("lf-piece"))
    keeps(
      piece,
      "selected",
      Array.isArray(chosen) && chosen.includes(piece.id) ? "" : null,
    );
};

const SyncZone = Mount.make(
  "test/ZoneSync",
  { args: { state: Schema.Any } },
  (host             , initial, changes) =>
    Effect.suspend(() => {
      let latest = initial.state;
      const sync = () => syncZone(host, latest);
      sync();
      const observer = new MutationObserver(sync);
      observer.observe(host, { childList: true });
      return Stream.runForEach(Stream.drop(changes, 1), ({ state }) =>
        Effect.sync(() => {
          latest = state;
          sync();
        }),
      ).pipe(
        Effect.ensuring(Effect.sync(() => observer.disconnect())),
        Effect.as(Component.noop),
      );
    }),
);

const Zone = Html.component({
  name: "Zone",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.onMount(SyncZone({ state: h.props.state })).children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
      ),
    ),
});

export default defineWidget("lf-zone", Zone);
