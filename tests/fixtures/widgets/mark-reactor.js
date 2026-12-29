/* Compiled from mark-reactor.ts by build/typescript.mjs; edit that file. */ /* A widget whose own code reacts at once, in the task the runtime marks it hovered
 * (`data-lf-mark` holding `hover`), by moving the page's button `#act` in the way its
 * `reaction` attribute names, each changing no box's size:
 * - `style`, a restyle, drops the button's own translation;
 * - `class` gives the button a class whose words a no-break space runs together, so
 *   the rule for `.away` stops matching;
 * - `anchor-name` hands the anchor name the button is placed by from `#there` to
 *   `#spot`, a box standing on the pin. */
import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  widgetProps,
} from "/runtime/effect-widget.js";

const reactions                                       = {
  style: () => {
    const act = document.getElementById("act");
    if (act) act.style.translate = "none";
  },
  class: () => {
    const act = document.getElementById("act");
    if (act) act.className = "off\u00a0away";
  },
  "anchor-name": () => {
    const there = document.getElementById("there");
    const spot = document.getElementById("spot");
    if (there) there.style.anchorName = "none";
    if (spot) spot.style.anchorName = "--spot";
  },
};

const WatchPointed = Mount.make(
  "test/ReactorWatch",
  { args: { reaction: Schema.String } },
  (host             , { reaction }) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const observer = new MutationObserver(() => {
          if (!(host.getAttribute("data-lf-mark") ?? "").split(" ").includes("hover"))
            return;
          reactions[reaction]?.();
        });
        observer.observe(host, { attributes: true, attributeFilter: ["data-lf-mark"] });
        return observer;
      }),
      (observer) => Effect.sync(() => observer.disconnect()),
    ).pipe(Effect.as(Component.noop)),
);

const Reactor = Html.component({
  name: "TestReactor",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.onMount(WatchPointed({ reaction: h.props.attrs?.reaction ?? "" })).children(
        h.span
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .children(drawSource(h, h.props.children ?? [])),
      ),
    ),
});

export default defineWidget("lf-test-reactor", Reactor);
