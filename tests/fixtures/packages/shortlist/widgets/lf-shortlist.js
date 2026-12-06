// <lf-shortlist>: candidates the user picks from, each pick its own recorded action.
//
// Every change comes in one way, a `--toggle` invoker command whose button's value names
// a candidate: the authored buttons here send it, and so may any other widget. On a Leaf
// page, `Seat` passes `state` and toggles record `pick` via `RecordAction`; off Leaf
// `state` is undefined and the component keeps local picks. Either way it reports the
// list and its picks as its `shortlist` output through `WidgetOutput`.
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
  drawSource,
  RecordAction,
  sourceText,
  WidgetOutput,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Toggled: { key: Schema.String },
});

/** Extract `{ key, name }` for every authored `<button value="...">` inside `nodes`. */
function collectCandidates(nodes, out = []) {
  for (const node of nodes ?? []) {
    if (typeof node === "string") continue;
    if (node.tag === "button" && Object.hasOwn(node.attrs, "value")) {
      out.push({ key: node.attrs.value, name: sourceText(node).trim() });
    } else {
      collectCandidates(node.children, out);
    }
  }
  return out;
}

const isPicked = (props, model, key) =>
  props.state
    ? Boolean(props.state.pick?.units?.[key]?.detail?.picked)
    : model.localPicked.includes(key);

const ListenToggle = Mount.makeStream("ListenShortlistToggle", {}, (node) =>
  Stream.callback((queue) =>
    Effect.gen(function* () {
      const host = node.closest("lf-shortlist");
      if (!host) return;
      const controller = new AbortController();
      yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()));
      host.addEventListener(
        "command",
        (event) => {
          if (event.command === "--toggle" && event.source?.value)
            Queue.offerUnsafe(queue, Message.Toggled({ key: event.source.value }));
        },
        { signal: controller.signal },
      );
    }),
  ),
);

function drawShortlistNode(h, node, props, model) {
  if (typeof node === "string") return node;
  if (node.tag === "button" && Object.hasOwn(node.attrs, "value")) {
    return drawSource(h, node, {
      attrs: { "aria-pressed": String(isPicked(props, model, node.attrs.value)) },
    });
  }
  if (!node.children.length || node.markup !== undefined) return drawSource(h, node);
  return drawSource(h, node, {
    children: node.children.map((child) => drawShortlistNode(h, child, props, model)),
  });
}

const Shortlist = Html.component({
  name: "Shortlist",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ localPicked: Schema.Array(Schema.String) }),
  message: Message,
  reads: {
    output: {
      owner: WidgetOutput,
      optional: true,
      report: (model, props) => ({
        shortlist: {
          candidates: collectCandidates(props.children).map((candidate) => ({
            key: candidate.key,
            name: candidate.name,
            picked: isPicked(props, model, candidate.key),
          })),
        },
      }),
    },
  },
}).make({
  init: () => ({ localPicked: [] }),
  update: {
    Toggled: ($, { key }) => {
      const candidate = collectCandidates($.props.children).find((c) => c.key === key);
      if (!candidate) return $.model;
      const picked = !isPicked($.props, $.model, key);
      if ($.props.state) {
        return $.run(
          RecordAction.make({
            verb: "pick",
            detail: { candidate: key, picked },
            says: `${picked ? "Picked" : "Dropped"} ${candidate.name}`,
          }).pipe(Command.asNoop),
        );
      }
      const next = picked
        ? [...$.model.localPicked, key]
        : $.model.localPicked.filter((item) => item !== key);
      return $.evolve({ localPicked: next });
    },
  },
  view: (h, model) =>
    h.div
      .attr("data-lf-authored", "")
      .style({ display: "contents" })
      .onMount(ListenToggle())
      .children(
        (h.props.children ?? []).map((child) =>
          drawShortlistNode(h, child, h.props, model),
        ),
      ),
});

export default defineWidget("lf-shortlist", Shortlist);
