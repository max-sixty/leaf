/* Compiled from offline-choice.ts by build/typescript.mjs; edit that file. */ /* A page-owned widget for offline exports: a count it keeps locally, a choice it
 * records on the host (`choose`) while the verb is available, and a button that tries
 * a recorded choice and its undo whatever the page allows, showing each outcome. It
 * shows the current choice, an `lf-age`, and why the verb is unavailable. */
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  RecordAction,
  TakeBack,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Incremented: {},
  Chosen: {},
  ForceAttempt: {},
  Attempted: { kind: Schema.String, outcome: Schema.String },
});

const OfflineTest = Html.component({
  name: "lf-offline-test",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    local: Schema.Number,
    attempts: Schema.Record(Schema.String, Schema.String),
  }),
  message: Message,
}).make({
  init: () => ({ local: 0, attempts: {} }),
  update: {
    Incremented: ($) => $.evolve({ local: $.model.local + 1 }),
    Chosen: ($) =>
      $.props.state?.choose?.available
        ? $.run(
            RecordAction.make({
              verb: "choose",
              detail: { value: "chosen" },
            }).pipe(Command.asNoop),
          )
        : $.model,
    ForceAttempt: ($) =>
      $.run(
        RecordAction.make({
          verb: "choose",
          detail: { value: "other" },
        }).pipe(
          Command.map((outcome) => Message.Attempted({ kind: "choose", outcome })),
        ),
        TakeBack.make({ verb: "choose" }).pipe(
          Command.map((outcome) => Message.Attempted({ kind: "undo", outcome })),
        ),
      ),
    Attempted: ($, { kind, outcome }) =>
      $.evolve({ attempts: { ...$.model.attempts, [kind]: outcome } }),
  },
  view: (h, model) => {
    const action = h.props.state?.choose;
    const available = Boolean(action?.available);
    const choice = action?.value ?? h.props.attrs?.["choice"] ?? "";
    const unavailable = action?.unavailable;
    return drawRoot(h, (root) =>
      root.children(
        h.div.style({ display: "contents" }).children(
          h.button
            .attr("id", "local")
            .attr("type", "button")
            .style({ color: "rgb(12, 34, 56)" })
            .on("click", Message.Incremented())
            .children("Increment locally"),
          h.output.attr("id", "local-value").children(String(model.local)),
          h.button
            .attr("id", "choose")
            .attr("type", "button")
            .attr("disabled", available ? undefined : "")
            .on("click", Message.Chosen())
            .children("Choose on host"),
          h.button
            .attr("id", "force-attempt")
            .attr("type", "button")
            .on("click", Message.ForceAttempt())
            .children("Try offline write"),
          h.output
            .attr("id", "attempt-results")
            .children(
              `${model.attempts["choose"] ?? ""},${model.attempts["undo"] ?? ""}`,
            ),
          h.output.attr("id", "choice").children(String(choice)),
          h
            .el("lf-age")
            .attr("id", "chosen-at")
            .attr("datetime", "2026-11-20T02:10:00Z"),
          unavailable
            ? h.p.attr("id", "unavailable").children(String(unavailable))
            : null,
        ),
      ),
    );
  },
});

export default defineWidget("lf-offline-test", OfflineTest);
