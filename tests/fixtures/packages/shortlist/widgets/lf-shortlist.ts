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
  drawRoot,
  drawSource,
  RecordAction,
  type SourceElement,
  type SourceNode,
  sourceText,
  WidgetOutput,
  widgetProps,
} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({
  Toggled: { key: Schema.String },
});
type Msg = typeof Message.Type;
const ShortlistProps = Schema.Struct({ ...widgetProps });
type ShortlistProps = typeof ShortlistProps.Type;
type Candidate = { key: string; name: string };

/** Extract `{ key, name }` for every authored `<button value="...">` inside `nodes`. */
function collectCandidates(
  nodes: readonly SourceNode[] | undefined,
  out: Candidate[] = [],
) {
  for (const node of nodes ?? []) {
    if (typeof node === "string") continue;
    const key = node.attrs.value;
    if (node.tag === "button" && key !== undefined) {
      out.push({ key, name: sourceText(node).trim() });
    } else {
      collectCandidates(node.children, out);
    }
  }
  return out;
}

const isPicked = (props: ShortlistProps, key: string) => {
  const pick = props.state?.pick;
  return Boolean(pick && "units" in pick && pick.units[key]?.detail.picked);
};

// On `<lf-shortlist>` itself, where an invoker command arrives.
const ListenToggle = Mount.makeStream(
  "ListenShortlistToggle",
  {},
  (host: HTMLElement) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const controller = new AbortController();
        yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()));
        host.addEventListener(
          "command",
          (event) => {
            if (!(event instanceof CommandEvent) || event.command !== "--toggle")
              return;
            const { source } = event;
            if (source instanceof HTMLButtonElement && source.value)
              Queue.offerUnsafe(queue, Message.Toggled({ key: source.value }));
          },
          { signal: controller.signal },
        );
      }),
    ),
);

// Each candidate button says whether it is picked; text stands as authored.
const drawShortlist = (
  h: Html.H<Msg>,
  nodes: readonly SourceNode[],
  props: ShortlistProps,
) =>
  nodes.map((node) =>
    typeof node === "string" ? node : drawShortlistElement(h, node, props),
  );

function drawShortlistElement(
  h: Html.H<Msg>,
  node: SourceElement,
  props: ShortlistProps,
): ReturnType<typeof drawSource<Msg>> {
  const key = node.attrs.value;
  if (node.tag === "button" && key !== undefined) {
    return drawSource(h, node, {
      attrs: { "aria-pressed": String(isPicked(props, key)) },
    });
  }
  if (!node.children.length || node.markup !== undefined) return drawSource(h, node);
  return drawSource(h, node, { children: drawShortlist(h, node.children, props) });
}

const Shortlist = Html.component({
  name: "Shortlist",
  props: ShortlistProps,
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
    drawRoot(h, (root) =>
      root
        .onMount(ListenToggle())
        .children(drawShortlist(h, h.props.children ?? [], h.props)),
    ),
});

export default defineWidget("lf-shortlist", Shortlist);
