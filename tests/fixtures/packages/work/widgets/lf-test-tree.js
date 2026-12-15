/* A page-owned worktree adapter preserves the source record's stable identity
 * and provenance. Native details owns disclosure; Leaf owns datum comments. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  datumMarks,
  defineWidget,
  drawRoot,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";

const TestTree = Html.component({
  name: "TestTree",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading()),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const id = h.props.id ?? "";
    const view = h.props.value?.value ?? null;
    const present = Boolean(view && id && Object.hasOwn(view, id));
    const record = present ? view[id] : null;
    return drawRoot(h, (root) =>
      root.children(
        h.details
          .class("atlas-tree")
          .attrs(
            datumMarks(id, h.props.value?.origin ?? null, {
              identity: present ? id : undefined,
            }),
          )
          .children(
            h.summary.children("Worktree evidence"),
            record
              ? [
                  h.dl
                    .class("lf-facts")
                    .children(
                      h.dt.children("Branch"),
                      h.dd.children(record.branch),
                      h.dt.children("Revision"),
                      h.dd.children(`${record.base}…${record.head}`),
                      h.dt.children("Against base"),
                      h.dd.children(
                        `↑${record.ahead} ↓${record.behind} · +${record.additions} −${record.deletions} · ${record.commits} commits`,
                      ),
                      h.dt.children("Tests"),
                      h.dd.children(record.tests),
                      h.dt.children("Observed"),
                      h.dd.children(
                        h.time
                          .attr("datetime", record.observedAt)
                          .children(record.observedAt),
                      ),
                    ),
                  h.h4.children("Files"),
                  h.pre.children(record.files ?? "No files recorded."),
                  h.h4.children("Diff"),
                  h.pre.children(record.diff ?? "No diff recorded."),
                ]
              : h.p.children("No worktree snapshot."),
          ),
      ),
    );
  },
});

export default defineWidget("lf-test-tree", TestTree);
