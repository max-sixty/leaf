/* A page-owned worktree adapter preserves the source record's stable identity
 * and provenance. Native details owns disclosure; Leaf owns datum comments. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { DrawnData, defineWidget, widgetProps } from "/runtime/effect-widget.js";

const Worktree = Schema.Struct({
  branch: Schema.String,
  base: Schema.String,
  head: Schema.String,
  ahead: Schema.Number,
  behind: Schema.Number,
  additions: Schema.Number,
  deletions: Schema.Number,
  commits: Schema.Number,
  tests: Schema.String,
  observedAt: Schema.String,
  files: Schema.optional(Schema.String),
  diff: Schema.optional(Schema.String),
});
const Snapshot = Schema.NullOr(Schema.Record(Schema.String, Worktree));

const TestTree = Html.component({
  name: "TestTree",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(Snapshot),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const id = h.props.id ?? "";
    const view = h.props.value ?? null;
    const present = Boolean(view && id && Object.hasOwn(view, id));
    const record = present ? view[id] : null;
    return h.details
      .class("atlas-tree")
      .attr("data-lf-datum", id)
      .attr("data-lf-identity", present ? id : undefined)
      .attr("data-lf-origin-path", present ? JSON.stringify([id]) : undefined)
      .onMount(DrawnData({ origin: h.props.origins?.value ?? null }))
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
      );
  },
});

export default defineWidget("lf-test-tree", TestTree);
