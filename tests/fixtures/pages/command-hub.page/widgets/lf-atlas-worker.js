/* The worker puts its name and remit in a native disclosure. Its view draws the
 * worker's authored state beside the authored name. The author's element marked
 * `slot="name"` stands in the summary, or the worker's id where there is none, and the
 * author's other elements in the body (in `[data-lf-authored]`). */
import { Html, Schema } from "/vendor/effect-ui.js";
import { renderHost, renderSource, widgetProps } from "/runtime/leaf.js";

/** Split authored children into elements marked `slot="name"` and the remaining remit.
 * @param {readonly import("/runtime/leaf.js").SourceNode[] | undefined} children */
const splitChildren = (children) => {
  /** @type {import("/runtime/leaf.js").SourceNode[]} */ const name = [];
  /** @type {import("/runtime/leaf.js").SourceNode[]} */ const remit = [];
  for (const node of children ?? []) {
    if (typeof node !== "string" && node.attrs.slot === "name") name.push(node);
    else if (typeof node !== "string") remit.push(node);
  }
  return { name, remit };
};

export const AtlasWorker = Html.component({
  name: "AtlasWorker",
  props: Schema.Struct({ ...widgetProps, id: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { id } = h.props;
    const stateWord = h.props.attrs?.state ?? null;
    const { name, remit } = splitChildren(h.props.children);
    const disclosure = h.details.attr("data-state", stateWord ?? undefined).children(
      h.summary.class("atlas-worker-summary").children(
        name.length
          ? h.span
              .key("name")
              .attr("data-lf-authored", "")
              .style({ display: "contents" })
              .children(renderSource(h, name))
          : id,
        h.span
          .class("atlas-worker-state")
          .attr("role", "status")
          .attr("data-lf-gen", "1")
          .attr("data-lf-said", "")
          .children(stateWord ?? ""),
      ),
      h.div
        .class("atlas-worker-body")
        .children(
          h.span
            .key("remit")
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(renderSource(h, remit)),
        ),
    );
    return renderHost(h, (root) => root.children(disclosure));
  },
});

export default AtlasWorker;
