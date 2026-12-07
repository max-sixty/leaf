/* A page-owned worktree adapter preserves the source record's stable identity
 * and provenance. Native details owns disclosure; Leaf owns datum comments. */
import {
  Component,
  Effect,
  Equivalence,
  Html,
  Mount,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";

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
const SnapshotIdentity = Snapshot.pipe(
  Schema.overrideToEquivalence(Equivalence.strictEqual),
);

const ReportDrawn = Mount.make(
  "ReportTestTreeDrawn",
  { args: { value: SnapshotIdentity } },
  (node, _args, changes) => {
    const host = node.closest("lf-test-tree");
    return Stream.runForEach(changes, ({ value }) =>
      Effect.sync(() => {
        host?.dispatchEvent(new CustomEvent("drawn", { detail: { value } }));
      }),
    ).pipe(Effect.as(Component.noop));
  },
);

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
      .onMount(ReportDrawn({ value: view }))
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
