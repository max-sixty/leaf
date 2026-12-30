// <lf-select>: one choice from a dropdown drawn from authored `<demo-select>` /
// `<demo-option>` children, recording `choose` via `RecordAction` and publishing its
// selected value as its `value` output through `Leaf`.
import {
  Command,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  Leaf,
  RecordAction,
  sourceText,
  widgetProps,
} from "/runtime/effect-widget.js";

/** @typedef {import("/runtime/effect-widget.js").SourceElement} SourceElement */
/** @typedef {import("/runtime/effect-widget.js").SourceNode} SourceNode */

const Message = UiSchema.TaggedEnum({
  ToggledOpen: {},
  Closed: {},
  MovedActive: { delta: Schema.Literals([-1, 1]) },
  Chose: { value: Schema.String },
  SyncedLabels: { labels: Schema.Record(Schema.String, Schema.String) },
});
/** @typedef {typeof Message.Type} Msg */

/** @typedef {{ placeholder: string; options: { value: string; label: string }[] }} Parsed */
/** @type {WeakMap<SourceElement, Parsed>} */
const parsedCache = new WeakMap();

/**
 * Parse `<demo-select placeholder="...">` and its `<demo-option value="...">` items
 * from `props.children`, handling both opaque markup (Leaf page) and structured children
 * (portable plain page).
 * @param {readonly SourceNode[] | undefined} children
 * @returns {Parsed}
 */
function parseDemoSelect(children) {
  const demo = (children ?? []).find(
    (node) => typeof node !== "string" && node.tag === "demo-select",
  );
  if (!demo || typeof demo === "string") return { placeholder: "", options: [] };
  const cached = parsedCache.get(demo);
  if (cached) return cached;
  const placeholder = demo.attrs.placeholder ?? "";
  /** @type {Parsed["options"]} */
  const options = [];
  if (demo.markup !== undefined) {
    const scratch = document.createElement("div");
    scratch.setHTMLUnsafe(demo.markup);
    for (const opt of scratch.querySelectorAll("demo-option")) {
      options.push({
        value: opt.getAttribute("value") ?? "",
        label: (opt.textContent ?? "").trim(),
      });
    }
  } else {
    for (const child of demo.children) {
      if (typeof child !== "string" && child.tag === "demo-option") {
        options.push({
          value: child.attrs.value ?? "",
          label: sourceText(child).trim(),
        });
      }
    }
  }
  const result = { placeholder, options };
  parsedCache.set(demo, result);
  return result;
}

const SelectProps = Schema.Struct({ ...widgetProps });
const SelectModel = Schema.Struct({
  open: Schema.Boolean,
  active: Schema.Number,
  localValue: Schema.NullOr(Schema.String),
  labelOverrides: Schema.Record(Schema.String, Schema.String),
});

/**
 * @param {typeof SelectProps.Type} props
 * @param {typeof SelectModel.Type} model
 */
const currentValueOf = (props, model) =>
  props.state
    ? String(props.state.choose?.value ?? "")
    : (model.localValue ?? props.attrs?.value ?? "");

// Observes direct mutations to the listbox's `<demo-option>` text so the combobox label
// stays in sync.
const WatchOptionLabels = Mount.makeStream(
  "WatchDemoSelectLabels",
  {},
  /** @param {HTMLElement} listbox */
  (listbox) =>
    Stream.callback(
      /** @param {Queue.Queue<Msg, import("/vendor/effect-ui.js").Cause.Done>} queue */
      (queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const read = () => {
              /** @type {Record<string, string>} */
              const labels = {};
              for (const opt of listbox.querySelectorAll("demo-option")) {
                labels[opt.getAttribute("value") ?? ""] = (
                  opt.textContent ?? ""
                ).trim();
              }
              Queue.offerUnsafe(queue, Message.SyncedLabels({ labels }));
            };
            const observer = new MutationObserver(read);
            observer.observe(listbox, {
              subtree: true,
              childList: true,
              characterData: true,
            });
            return observer;
          }),
          (observer) => Effect.sync(() => observer.disconnect()),
        ),
    ),
);

const Select = Html.component({
  name: "Select",
  props: SelectProps,
  model: SelectModel,
  message: Message,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      report: (model, props) => ({
        outputs: { value: currentValueOf(props, model) },
      }),
    },
  },
}).make({
  init: () => ({ open: false, active: 0, localValue: null, labelOverrides: {} }),
  update: {
    ToggledOpen: ($) => {
      const open = !$.model.open;
      if (!open) return $.evolve({ open: false });
      const { options } = parseDemoSelect($.props.children);
      const current = currentValueOf($.props, $.model);
      const index = options.findIndex((option) => option.value === current);
      return $.evolve({ open: true, active: index >= 0 ? index : 0 });
    },
    Closed: ($) => ($.model.open ? $.evolve({ open: false }) : $.model),
    MovedActive: ($, { delta }) => {
      const { options } = parseDemoSelect($.props.children);
      if (!$.model.open || !options.length) return $.model;
      const next = Math.max(0, Math.min(options.length - 1, $.model.active + delta));
      return $.evolve({ active: next });
    },
    Chose: ($, { value }) => {
      const closed = $.evolve({ open: false });
      if ($.props.readonly) return closed;
      if ($.props.state) {
        if (!$.props.state.choose?.available) return closed;
        return closed.run(
          RecordAction.make({ verb: "choose", detail: { value } }).pipe(Command.asNoop),
        );
      }
      return closed.evolve({ localValue: value });
    },
    SyncedLabels: ($, { labels }) => $.evolve({ labelOverrides: labels }),
  },
  view: (h, model) => {
    const { placeholder, options } = parseDemoSelect(h.props.children);
    const value = currentValueOf(h.props, model);
    const match = options.find((option) => option.value === value);
    const label = match ? (model.labelOverrides[match.value] ?? match.label) : "";
    return renderHost(h, (root) =>
      root.children(
        h
          .el("demo-select")
          .attr("placeholder", placeholder || undefined)
          .prop("open", model.open)
          .prop("value", value)
          .children(
            h.input
              .attr("readonly", "")
              .attr("role", "combobox")
              .attr("aria-expanded", model.open ? "true" : "false")
              .attr("placeholder", placeholder || undefined)
              .value(label)
              .on("click", Message.ToggledOpen())
              .on(
                "keydown",
                ({ key }) => {
                  if (key === "Enter") {
                    if (!model.open) return Message.ToggledOpen();
                    const option = options[model.active];
                    return option ? Message.Chose({ value: option.value }) : undefined;
                  }
                  if (key === "ArrowDown" && model.open && options.length)
                    return Message.MovedActive({ delta: 1 });
                  if (key === "ArrowUp" && model.open && options.length)
                    return Message.MovedActive({ delta: -1 });
                  if (key === "Escape" && model.open) return Message.Closed();
                  return undefined;
                },
                { preventDefault: true },
              ),
            h.div
              .attr("role", "listbox")
              .attr("hidden", model.open ? undefined : "")
              .onMount(WatchOptionLabels())
              .children(
                options.map((option) =>
                  h
                    .el("demo-option")
                    .key(option.value)
                    .attr("value", option.value)
                    .on("click", Message.Chose({ value: option.value }))
                    .children(option.label),
                ),
              ),
          ),
      ),
    );
  },
});

export default defineWidget("lf-select", Select);
