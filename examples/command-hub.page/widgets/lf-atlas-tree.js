/* Native details owns disclosure. The component draws the worktree snapshot and
 * datum marks together, then reports the exact supplied snapshot after commit so
 * Leaf can stamp its provenance. `HoldReading` keeps visible evidence in place until
 * its reader scrolls away or asks the plan to show the latest. */
import {
  Effect,
  Equivalence,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  HoldReading,
  ShowHeld,
  widgetProps,
} from "/runtime/effect-widget.js";
import { SameNode } from "/runtime/lib/effect-helpers.js";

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
/** @param {typeof Snapshot.Type} value @param {string} id */
const worktree = (value, id) =>
  value && Object.hasOwn(value, id) ? (value[id] ?? null) : null;

const Message = UiSchema.TaggedEnum({
  SnapshotRead: { value: Snapshot, pending: Schema.Boolean },
  ShowLatest: {},
});

const HoldSnapshot = HoldReading(
  { id: Schema.String, value: SnapshotIdentity },
  {
    current: ({ value }) => value,
    // A shared source can change other worktrees without moving this one.
    moves: (shown, current, { id }) =>
      JSON.stringify(worktree(shown, id)) !== JSON.stringify(worktree(current, id)),
  },
);

const ReportDrawn = Mount.makeStream(
  "ReportAtlasWorktree",
  {
    args: {
      host: SameNode,
      id: Schema.String,
      value: SnapshotIdentity,
      pending: Schema.Boolean,
    },
  },
  (_summary, { host }, changes) => {
    const reports = changes.pipe(
      Stream.tap(({ value }) =>
        Effect.sync(() => {
          host.dispatchEvent(new CustomEvent("drawn", { detail: { value } }));
          host.dispatchEvent(new Event("atlas-reading", { bubbles: true }));
        }),
      ),
      Stream.drain,
    );
    const requests = Stream.fromEventListener(host, "atlas-show-latest").pipe(
      Stream.as(Message.ShowLatest()),
    );
    return Stream.merge(reports, requests);
  },
);

export const AtlasTree = Html.component({
  name: "AtlasTree",
  props: Schema.Struct({
    ...widgetProps,
    host: SameNode,
    id: Schema.String,
    value: Schema.optional(Snapshot),
  }),
  model: Schema.Struct({ value: Snapshot, pending: Schema.Boolean }),
  message: Message,
}).make({
  init: ($) => ({ value: $.props.value ?? null, pending: false }),
  update: {
    SnapshotRead: ($, { value, pending }) =>
      $.set({ value: pending ? $.model.value : value, pending }),
    ShowLatest: ($) => $.run(ShowHeld.make()),
  },
  view: (h, { value, pending }) => {
    const { host, id } = h.props;
    const record = worktree(value, id);
    return h.details
      .class("atlas-tree")
      .attr("data-lf-datum", id)
      .attr("data-lf-identity", record ? id : undefined)
      .attr("data-lf-origin-path", record ? JSON.stringify([id]) : undefined)
      .attr("data-atlas-pending", pending ? "" : undefined)
      .onMount(
        HoldSnapshot({ id, value: h.props.value ?? null }).pipe(
          Mount.map(({ shown, pending }) =>
            Message.SnapshotRead({ value: shown, pending }),
          ),
        ),
      )
      .children(
        h.summary
          .onMount(ReportDrawn({ host, id, value, pending }))
          .children("Worktree evidence"),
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
                  h.dd.children(h.el("lf-age").attr("datetime", record.observedAt)),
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

defineWidget("lf-atlas-tree", AtlasTree, {
  properties: ["value"],
  inputs: (host) => ({ host, id: host.id }),
});
