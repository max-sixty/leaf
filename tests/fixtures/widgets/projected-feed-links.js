/* Compiled from projected-feed-links.ts by build/typescript.mjs; edit that file. */ /* A page's own module for `lf-feed`, taking the package's place: each row of the
 * deployments it reads draws as a datum holding a link, which leaves the page when the
 * row says Ready, and an Inspect offer. Every link carries its own target and rel. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  datumMarks,
  defineWidget,
  drawRoot,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";



const FeedLinks = Html.component({
  name: "FeedLinks",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading                ()),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const list = h.props.value?.value ?? [];
    return drawRoot(h, (root) =>
      root.children(
        h.div.style({ display: "contents" }).children(
          list.map(({ key, value }) =>
            h.p
              .key(key)
              .attrs(datumMarks(key, h.props.value?.origin ?? null, { label: key }))
              .children(
                h.a
                  .attr(
                    "href",
                    value === "Ready" ? "https://example.com/status" : "#title",
                  )
                  .attr("target", "_self")
                  .attr("rel", "author")
                  .children(value),
                h.button
                  .attr("type", "button")
                  .attr("data-lf-offer", "")
                  .attr("data-lf-part", "inspect")
                  .children("Inspect"),
              ),
          ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-feed", FeedLinks);
