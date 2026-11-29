/* Native details owns disclosure. The component draws the worktree snapshot and
 * datum marks together, then reports the exact supplied snapshot after commit so
 * Leaf can stamp its provenance. HeldReading keeps visible evidence in place until
 * its reader scrolls away or asks the plan to show the latest. */
import {
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { HeldReading, readHistory } from "/runtime/widget-api.js";
import { ShowHeld } from "/runtime/widget-services.js";

const Host = Schema.instanceOf(HTMLElement);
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
  Schema.overrideToEquivalence(() => (a, b) => a === b),
);
/** @param {typeof Snapshot.Type} value @param {string} id */
const worktree = (value, id) =>
  value && Object.hasOwn(value, id) ? (value[id] ?? null) : null;

const Message = UiSchema.TaggedEnum({
  SnapshotRead: { value: Snapshot, pending: Schema.Boolean },
  ShowLatest: {},
});

// A hold belongs to the host for its lifetime, even if its Effect UI root closes.
// Leaf's ShowHeld service addresses the host and calls back when the hold releases.
/** @type {WeakMap<HTMLElement, HeldReading<string>>} */
const readings = new WeakMap();

/** @param {HTMLElement} host */
function readingFor(host) {
  let reading = readings.get(host);
  if (!reading) {
    reading = new HeldReading(
      host,
      () => [...host.querySelectorAll(".atlas-tree")],
      () => host.dispatchEvent(new Event("atlas-hold-released")),
    );
    readings.set(host, reading);
  }
  return reading;
}

const ReadSnapshot = Mount.makeStream(
  "ReadAtlasWorktree",
  {
    args: {
      host: Host,
      id: Schema.String,
      value: SnapshotIdentity,
      ready: Schema.Boolean,
    },
  },
  (_summary, initial, changes) =>
    Stream.suspend(() => {
      const { host } = initial;
      const held = readingFor(host);
      // A fresh root has already drawn its first snapshot.
      held.release();
      let current = initial;
      const snapshots = Stream.merge(
        changes,
        Stream.fromEventListener(host, "atlas-hold-released").pipe(Stream.as(null)),
      ).pipe(
        Stream.map((next) => {
          current = next ?? current;
          const { id, value, ready } = current;
          // A shared source can change other worktrees without moving this one.
          const wanted = JSON.stringify(worktree(value, id));
          // The phase change seeds the hold even when the snapshot stays equal.
          const shown = held.hold(wanted);
          return Message.SnapshotRead({ value, pending: ready && shown !== wanted });
        }),
      );
      const requests = Stream.fromEventListener(host, "atlas-show-latest").pipe(
        Stream.as(Message.ShowLatest()),
      );
      return Stream.merge(snapshots, requests);
    }),
);

const ReportDrawn = Mount.make(
  "ReportAtlasWorktree",
  {
    args: {
      host: Host,
      id: Schema.String,
      value: SnapshotIdentity,
      pending: Schema.Boolean,
    },
  },
  (_details, _args, changes) =>
    Stream.runForEach(changes, ({ host, value }) =>
      Effect.sync(() => {
        host.dispatchEvent(new CustomEvent("drawn", { detail: { value } }));
        host.dispatchEvent(new Event("atlas-reading", { bubbles: true }));
      }),
    ).pipe(Effect.as(Component.noop)),
);

export const AtlasTree = Html.component({
  name: "AtlasTree",
  props: Schema.Struct({
    ...widgetProps,
    host: Host,
    id: Schema.String,
    ready: Schema.Boolean,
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
    const { host, id, ready } = h.props;
    const record = worktree(value, id);
    return h.details
      .class("atlas-tree")
      .attr("data-lf-datum", id)
      .attr("data-lf-identity", record ? id : undefined)
      .attr("data-lf-origin-path", record ? JSON.stringify([id]) : undefined)
      .attr("data-atlas-pending", pending ? "" : undefined)
      .onMount(ReportDrawn({ host, id, value, pending }))
      .children(
        h.summary
          .onMount(ReadSnapshot({ host, id, ready, value: h.props.value ?? null }))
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
  inputs: (host) => ({ host, id: host.id, ready: readHistory().phase === "ready" }),
});
