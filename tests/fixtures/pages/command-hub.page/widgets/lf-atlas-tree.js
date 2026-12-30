/* Native details owns disclosure. The component draws the worktree snapshot and its
 * datum marks together, the marks naming where the snapshot came from. `HoldReading`
 * keeps the visible reading, its evidence and that origin, in place until its reader
 * scrolls away or asks the plan to show the latest. */
import { Effect, Html, Mount, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";
import {
  itemMarks,
  defineWidget,
  renderHost,
  HoldReading,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";

/** The worktrees' snapshot, by worktree id (the `atlas-worktrees` contract).
 * @typedef {Record<string, {
 *   branch: string, base: string, head: string, ahead: number, behind: number,
 *   additions: number, deletions: number, commits: number, tests: string,
 *   observedAt: string, files?: string, diff?: string,
 * }>} Snapshot */
// A reading of the snapshot, compared as itself.
const Reading = InputReading();
/** @type {import("/runtime/effect-widget.js").InputReading<Snapshot>} */
const NO_READING = Object.freeze({ value: null, origin: null });
/** @param {Snapshot | null} value @param {string} id */
const worktree = (value, id) =>
  value && Object.hasOwn(value, id) ? (value[id] ?? null) : null;

const Message = UiSchema.TaggedEnum({
  SnapshotRead: { value: Reading, pending: Schema.Boolean },
  ShowLatest: {},
});

const HoldSnapshot = HoldReading(
  { id: Schema.String, value: Reading, release: Schema.Number },
  {
    current: ({ value }) => value,
    release: ({ release }) => release,
    // A shared source can change other worktrees without moving this one.
    moves: (shown, current, { id }) =>
      JSON.stringify(worktree(shown.value, id)) !==
      JSON.stringify(worktree(current.value, id)),
  },
);

// On `<lf-atlas-tree>` itself: tells the plan the worktree's reading changed, and hears
// its request to show the latest.
const SyncWorktree = Mount.makeStream(
  "SyncAtlasWorktree",
  {
    args: {
      id: Schema.String,
      value: Reading,
      pending: Schema.Boolean,
    },
  },
  (host, _args, changes) => {
    const reports = changes.pipe(
      Stream.tap(() =>
        Effect.sync(() => {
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
    id: Schema.String,
    value: Schema.optional(Reading),
  }),
  model: Schema.Struct({
    value: Reading,
    pending: Schema.Boolean,
    release: Schema.Number,
  }),
  message: Message,
}).make({
  init: ($) => ({ value: $.props.value ?? NO_READING, pending: false, release: 0 }),
  update: {
    SnapshotRead: ($, { value, pending }) =>
      $.evolve({ value: pending ? $.model.value : value, pending }),
    ShowLatest: ($) => $.evolve({ release: $.model.release + 1 }),
  },
  view: (h, { value, pending, release }) => {
    const { id } = h.props;
    const record = worktree(value.value, id);
    return renderHost(h, (root) =>
      root.onMount(SyncWorktree({ id, value, pending })).children(
        h.details
          .class("atlas-tree")
          .attrs(itemMarks(id, value.origin, { identity: record ? id : undefined }))
          .attr("data-atlas-pending", pending ? "" : undefined)
          .onMount(
            HoldSnapshot({ id, value: h.props.value ?? NO_READING, release }).pipe(
              Mount.map(({ shown, pending }) =>
                Message.SnapshotRead({ value: shown, pending }),
              ),
            ),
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
                      h.dd.children(h.el("lf-age").attr("datetime", record.observedAt)),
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

export default defineWidget("lf-atlas-tree", AtlasTree);
