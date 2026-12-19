/* Compiled from painted-film.ts by build/typescript.mjs; edit that file. */ /* A page's own `lf-film`, which paints its span with `paint` from the page's
 * `film.js`, a module each test writes into the page (../film.d.ts), so a throw in
 * `paint` or a failed load of what `film.js` imports is the page's own code failing. */
import { paint } from "../film.js";
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";

const Paint = Mount.make("test/PaintFilm", { args: {} }, (node             ) =>
  Effect.sync(() => {
    paint(node, { cmp: 3 });
    return Component.noop;
  }),
);

const Film = Html.component({
  name: "lf-film",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => drawRoot(h, (root) => root.children(h.span.onMount(Paint({})))),
});

export default defineWidget("lf-film", Film);
