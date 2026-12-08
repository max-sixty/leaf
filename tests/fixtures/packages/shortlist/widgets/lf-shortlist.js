// <lf-shortlist>: candidates the user picks from, each pick its own recorded action.
//
// Every change comes in one way, a `--toggle` invoker command whose button's value names
// a candidate: the authored buttons here send it, and so may any other widget. Each toggle
// records `pick` via `RecordAction`, and `Seat` passes the recorded picks back as
// `state`. It reports the list and its picks as its `shortlist` output through
// `WidgetOutput`.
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

const isPicked = (props, key) =>
  Boolean(props.state?.pick?.units?.[key]?.detail?.picked);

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

function drawShortlistNode(h, node, props) {
  if (typeof node === "string") return node;
  if (node.tag === "button" && Object.hasOwn(node.attrs, "value")) {
    return drawSource(h, node, {
      attrs: { "aria-pressed": String(isPicked(props, node.attrs.value)) },
    });
  }
  if (!node.children.length || node.markup !== undefined) return drawSource(h, node);
  return drawSource(h, node, {
    children: node.children.map((child) => drawShortlistNode(h, child, props)),
  });
}

const Shortlist = Html.component({
  name: "Shortlist",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({}),
  message: Message,
  reads: {
    output: {
      provider: WidgetOutput,
      optional: true,
      report: (_model, props) => ({
        shortlist: {
          candidates: collectCandidates(props.children).map((candidate) => ({
            key: candidate.key,
            name: candidate.name,
            picked: isPicked(props, candidate.key),
          })),
        },
      }),
    },
  },
}).make({
  init: () => ({}),
  update: {
    Toggled: ($, { key }) => {
      const candidate = collectCandidates($.props.children).find((c) => c.key === key);
      if (!candidate) return $.model;
      const picked = !isPicked($.props, key);
      return $.run(
        RecordAction.make({
          verb: "pick",
          detail: { candidate: key, picked },
          says: `${picked ? "Picked" : "Dropped"} ${candidate.name}`,
        }).pipe(Command.asNoop),
      );
    },
  },
  view: (h) =>
    h.div
      .attr("data-lf-authored", "")
      .style({ display: "contents" })
      .onMount(ListenToggle())
      .children(
        (h.props.children ?? []).map((child) => drawShortlistNode(h, child, h.props)),
      ),
});

export default defineWidget("lf-shortlist", Shortlist);
