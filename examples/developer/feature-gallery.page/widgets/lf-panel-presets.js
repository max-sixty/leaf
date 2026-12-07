/* Preset view buttons and width switch for the feature gallery's panel sample.
   Each preset button invokes `command="--show-thread"` directly on `#bg-panel-sample`,
   and the width radio updates `#bg-panel-sample`'s `max-width` via `drawSource`. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawSource, widgetProps } from "/runtime/effect-widget.js";

const PRESETS = [
  ["overview", "Open threads", "72e031c5bf0d485ba9054628e09869d4"],
  ["you", "On Me", "2be2443f0bb6cc49fc86b52f340e6073"],
  ["resolved", "Resolved", "bab3cdfcfb8c02aacbb27da731de947a"],
  ["summary", "Long discussion", "9ee465bb3f9c1fa309ea9cb1767fa365"],
  ["progress", "Progress messages", "bg-progress-question"],
];

const WIDTHS = [
  ["30rem", "Wide"],
  ["20rem", "Narrow"],
];

const Message = UiSchema.TaggedEnum({
  SelectedView: { view: Schema.String },
  SelectedWidth: { width: Schema.String },
});

export const PanelPresets = Html.component({
  name: "PanelPresets",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({
    view: Schema.NullOr(Schema.String),
    width: Schema.String,
  }),
  message: Message,
}).make({
  init: () => ({ view: null, width: "30rem" }),
  update: {
    SelectedView: ($, { view }) => $.evolve({ view }),
    SelectedWidth: ($, { width }) => $.evolve({ width }),
  },
  view: (h, model) => {
    const children = h.props.children ?? [];
    const sampleId =
      children.find((child) => typeof child !== "string" && child.tag === "lf-sample")
        ?.attrs.id ?? "bg-panel-sample";
    return h.div.style({ display: "contents" }).children(
      h.div
        .attr("id", "bg-panel-presets")
        .attr("role", "group")
        .attr("aria-label", "Threads in the panel")
        .children(
          PRESETS.map(([view, label, threadId]) =>
            h.button
              .key(view)
              .attrs({
                type: "button",
                "data-view": view,
                "aria-pressed": String(model.view === view),
                commandfor: sampleId,
                command: "--show-thread",
                value: `panel:${threadId}`,
              })
              .on("click", Message.SelectedView({ view }))
              .children(label),
          ),
          h.span.attr("id", "bg-panel-width-label").children("Sample width"),
          h.div
            .attr("id", "bg-panel-width")
            .attr("role", "radiogroup")
            .attr("aria-labelledby", "bg-panel-width-label")
            .children(
              WIDTHS.map(([value, label]) =>
                h.label.key(value).children(
                  h.input
                    .attrs({
                      type: "radio",
                      name: "panel-width",
                      value,
                      checked: value === "30rem" ? "" : undefined,
                    })
                    .prop("checked", model.width === value)
                    .on("change", Message.SelectedWidth({ width: value })),
                  label,
                ),
              ),
            ),
        ),
      h.div
        .attr("data-lf-authored", "")
        .style({ display: "contents" })
        .children(
          children.map((child) =>
            typeof child !== "string" && child.tag === "lf-sample"
              ? drawSource(h, child, { attrs: { style: `max-width: ${model.width}` } })
              : drawSource(h, child),
          ),
        ),
    );
  },
});

export default defineWidget("lf-panel-presets", PanelPresets);
