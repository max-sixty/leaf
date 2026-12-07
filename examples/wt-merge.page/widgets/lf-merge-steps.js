// The merge film's frame decorates an authored list whose step descriptions can take
// comments. The step buttons invoke the film's --seek command. Pressing another part
// of the row activates the same button. The view renders the authored list declaratively
// via `drawSource`, stamping step state, active marker, and caption slot directly.

import { Component, Effect, Html, Mount, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawSource, widgetProps } from "/runtime/effect-widget.js";

const State = Schema.Literals(["run", "skip", "fail", "unreached"]);
const Tone = Schema.Literals(["ink", "ok", "bad"]);
const Frame = Schema.optional(
  Schema.NullOr(
    Schema.Struct({
      chapter: Schema.String,
      caption: Schema.String,
      captionTone: Tone,
      status: Schema.Record(Schema.String, State),
    }),
  ),
);

// Clicking anywhere on a step row outside its button activates the row's seek button.
const ClickStepRow = Mount.make("ClickMergeStepRow", {}, (list) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const controller = new AbortController();
      list.addEventListener(
        "click",
        ({ target }) => {
          if (!(target instanceof Element) || target.closest("button")) return;
          const row = target.closest("li");
          const button = row?.querySelector(":scope > h3 > button");
          if (button instanceof HTMLButtonElement) button.click();
        },
        { signal: controller.signal },
      );
      return controller;
    }),
    (controller) => Effect.sync(() => controller.abort()),
  ).pipe(Effect.as(Component.noop)),
);

/** Return the step key carried on a row's `<h3><button value="...">` or null.
 * @param {import("/runtime/effect-widget.js").SourceElement} row */
function stepKeyOf(row) {
  for (const child of row.children) {
    if (typeof child === "string" || child.tag !== "h3") continue;
    for (const inner of child.children) {
      if (typeof inner !== "string" && inner.tag === "button") {
        return inner.attrs.value ?? "";
      }
    }
  }
  return null;
}

/** @param {string} cls */
const hasClass = (cls, name) => cls.split(/\s+/).includes(name);

function drawStepRow(h, row, frame) {
  const key = stepKeyOf(row);
  if (key === null) return drawSource(h, row);
  const now = key === frame?.chapter;
  const state = frame?.status[key] ?? "run";
  // The row already names the step. Show the rest of the caption only where it says
  // what the step list doesn't, such as why a hook failed.
  const telling = key === "setup" || key === "end" || state !== "run";
  const caption =
    frame && now && telling ? frame.caption.replace(/^\d · [^—]+— /, "") : "";
  return drawSource(h, row, {
    attrs: {
      "data-state": state,
      "data-now": now ? "" : null,
    },
    children: row.children.map((child) => {
      if (typeof child === "string") return child;
      if (child.tag === "h3") {
        return drawSource(h, child, {
          children: child.children.map((inner) =>
            typeof inner !== "string" && inner.tag === "button"
              ? drawSource(h, inner, {
                  attrs: { disabled: state === "unreached" ? "" : null },
                })
              : drawSource(h, inner),
          ),
        });
      }
      if (child.tag === "p" && hasClass(child.attrs.class ?? "", "this-run")) {
        return drawSource(h, child, {
          attrs: {
            "data-lf-gen": "1",
            "data-lf-said": "",
            "data-tone": frame?.captionTone ?? null,
          },
          children: caption,
        });
      }
      return drawSource(h, child);
    }),
  });
}

const MergeSteps = Html.component({
  name: "MergeSteps",
  props: Schema.Struct({
    ...widgetProps,
    frame: Frame,
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const frame = h.props.frame ?? null;
    return h.div
      .attr("data-lf-authored", "")
      .style({ display: "contents" })
      .children(
        (h.props.children ?? []).map((child) => {
          if (typeof child !== "string" && child.tag === "ol") {
            return h.ol
              .key(child.key)
              .attrs(child.attrs)
              .prop("lfSourceNode", child)
              .onMount(ClickStepRow())
              .children(
                child.children.map((item) =>
                  typeof item !== "string" && item.tag === "li"
                    ? drawStepRow(h, item, frame)
                    : drawSource(h, item),
                ),
              );
          }
          return drawSource(h, child);
        }),
      );
  },
});

export default defineWidget("lf-merge-steps", MergeSteps);
