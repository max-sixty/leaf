// <lf-shortlist>: candidates the user picks from, each pick its own recorded action.
//
// Every change comes in one way, a `--toggle` invoker command whose button's value names
// a candidate: the authored buttons here send it, and so may any other widget. Each toggle
// records `pick` via `RecordAction`, and `Seat` passes the recorded picks back as
// `state`. It reports the list and its picks as its `shortlist` output through `Leaf`.
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  renderHost,
  renderSource,
  Leaf,
  RecordAction,
  sourceText,
  widgetProps,
} from "/runtime/effect-widget.js";

/** @typedef {import("/runtime/effect-widget.js").SourceElement} SourceElement */
/** @typedef {import("/runtime/effect-widget.js").SourceNode} SourceNode */

const Message = UiSchema.TaggedEnum({
  Toggled: { key: Schema.String },
});
/** @typedef {typeof Message.Type} Msg */
const ShortlistPropsSchema = Schema.Struct({ ...widgetProps });
/** @typedef {typeof ShortlistPropsSchema.Type} ShortlistProps */
/** @typedef {{ key: string; name: string }} Candidate */

/**
 * Extract `{ key, name }` for every authored `<button value="...">` inside `nodes`.
 * @param {readonly SourceNode[] | undefined} nodes
 * @param {Candidate[]} [out]
 */
function collectCandidates(nodes, out = []) {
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

/**
 * @param {ShortlistProps} props
 * @param {string} key
 */
const isPicked = (props, key) => {
  const pick = props.state?.pick;
  return Boolean(pick && "units" in pick && pick.units[key]?.detail.picked);
};

/**
 * Each candidate button says whether it is picked; text stands as authored.
 * @param {Html.H<Msg>} h
 * @param {readonly SourceNode[]} nodes
 * @param {ShortlistProps} props
 */
const drawShortlist = (h, nodes, props) =>
  nodes.map((node) =>
    typeof node === "string" ? node : drawShortlistElement(h, node, props),
  );

/**
 * @param {Html.H<Msg>} h
 * @param {SourceElement} node
 * @param {ShortlistProps} props
 * @returns {ReturnType<typeof renderSource<Msg>>}
 */
function drawShortlistElement(h, node, props) {
  const key = node.attrs.value;
  if (node.tag === "button" && key !== undefined) {
    return renderSource(h, node, {
      attrs: { "aria-pressed": String(isPicked(props, key)) },
    });
  }
  if (!node.children.length || node.markup !== undefined) return renderSource(h, node);
  return renderSource(h, node, { children: drawShortlist(h, node.children, props) });
}

const Shortlist = Html.component({
  name: "Shortlist",
  props: ShortlistPropsSchema,
  model: Schema.Struct({}),
  message: Message,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke" && ask.command === "--toggle" && ask.value
          ? Message.Toggled({ key: ask.value })
          : undefined,
      report: (_model, props) => ({
        outputs: {
          shortlist: {
            candidates: collectCandidates(props.children).map((candidate) => ({
              key: candidate.key,
              name: candidate.name,
              picked: isPicked(props, candidate.key),
            })),
          },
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
          summary: `${picked ? "Picked" : "Dropped"} ${candidate.name}`,
        }).pipe(Command.asNoop),
      );
    },
  },
  view: (h) =>
    renderHost(h, (root) =>
      root.children(drawShortlist(h, h.props.children ?? [], h.props)),
    ),
});

export default defineWidget("lf-shortlist", Shortlist);
