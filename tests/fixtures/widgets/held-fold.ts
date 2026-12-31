/* `<lf-held-fold>`: a widget that folds its authored children until found and draws
 * what it opens later, as a diff highlights a file it opens. A reveal's `beforematch`
 * opens the fold, and the widget stands busy, drawing a tall stand-in above the
 * children, until the page calls `window.__drawFold()` (effect-widget.js, `Tell`). */
import { Effect, Html, Mount, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  Tell,
  widgetProps,
} from "/runtime/effect-widget.js";

const Draw = Mount.make("test/DrawFold", { args: {} }, () =>
  Effect.promise(
    () =>
      new Promise<void>((drawn) => {
        Object.assign(window, { __drawFold: drawn });
      }),
  ),
);
const FoldMessage = UiSchema.TaggedEnum({ Opened: {}, Drew: {} });
const Found = Mount.makeStream("test/FoundFold", {}, (fold: HTMLElement) =>
  Stream.fromEventListener(fold, "beforematch").pipe(
    Stream.map(() => FoldMessage.Opened()),
  ),
);
const HeldFold = Html.component({
  name: "HeldFold",
  props: Schema.Struct(widgetProps),
  model: Schema.Literals(["closed", "drawing", "drawn"]),
  message: FoldMessage,
}).make({
  init: () => "closed" as const,
  update: {
    Opened: ($) => ($.model === "closed" ? "drawing" : $.model),
    Drew: () => "drawn",
  },
  view: (h, model) =>
    renderHost(h, (root) =>
      root.children(
        h.div
          .key("fold")
          .attr("hidden", model === "closed" ? "until-found" : undefined)
          .onMount(Found({}))
          .children(
            model === "drawing"
              ? h.div
                  .key("stand-in")
                  .attr("data-stand-in", "")
                  .style({ blockSize: "2000px" })
                  .onMount(Draw({}).pipe(Mount.map(() => FoldMessage.Drew())))
              : null,
            renderSource(h, h.props.children ?? []),
          ),
        model === "drawing" ? Tell(h, { key: "drawing", props: { busy: true } }) : null,
      ),
    ),
});

export default HeldFold satisfies WidgetComponent;
