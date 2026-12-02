/* The worker puts its name and remit in a native disclosure. Its shadow view draws
 * the current state beside the authored name and the report before the remit. The
 * browser owns the fold; `HoldReading` lets the report stay still while it is read. */
import { Effect, Html, Mount, Schema, Stream, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, HoldReading, ShowHeld } from "/runtime/effect-widget.js";
import { SameNode } from "/runtime/lib/effect-helpers.js";
import { keeps } from "/runtime/lib/keeps.js";
import { readReports, readWork } from "/runtime/widget-api.js";

const Report = Schema.Struct({
  text: Schema.String,
  heard: Schema.NullOr(Schema.String),
});

const Reading = Schema.NullOr(Report);
const Status = {
  host: SameNode,
  stateWord: Schema.NullOr(Schema.String),
  report: Reading,
};
const sameReport = Schema.toEquivalence(Reading);
const Message = UiSchema.TaggedEnum({
  ShowLatest: {},
  ReportRead: { report: Reading, pending: Schema.Boolean },
});

const HoldReport = HoldReading(
  { report: Reading, shown: Reading },
  {
    current: ({ report }) => report,
    shown: ({ shown }) => shown,
    regions: (mount) => [...mount.querySelectorAll(":scope > .atlas-worker-body")],
    moves: (shown, current) => current !== null && !sameReport(shown, current),
  },
);

const SyncWorker = Mount.makeStream(
  "SyncAtlasWorker",
  {
    args: {
      host: SameNode,
      stateWord: Schema.NullOr(Schema.String),
      pending: Schema.Boolean,
    },
  },
  (_frame, { host }, changes) => {
    const sync = changes.pipe(
      Stream.tap(({ stateWord, pending }) =>
        Effect.sync(() => {
          if (stateWord !== null) keeps(host, "state", stateWord);
          if (host.hasAttribute("data-atlas-pending") !== pending) {
            host.toggleAttribute("data-atlas-pending", pending);
            host.dispatchEvent(new Event("atlas-reading", { bubbles: true }));
          }
        }),
      ),
      Stream.drain,
    );
    const requests = Stream.fromEventListener(host, "atlas-show-latest").pipe(
      Stream.as(Message.ShowLatest()),
    );
    return Stream.merge(sync, requests);
  },
);

export const AtlasWorker = Html.component({
  name: "AtlasWorker",
  props: Schema.Struct({
    ...Status,
    quiet: Schema.Boolean,
  }),
  model: Schema.Struct({ report: Reading, pending: Schema.Boolean }),
  message: Message,
}).make({
  init: ({ props }) => ({ report: props.report, pending: false }),
  update: {
    ReportRead: ($, { report, pending }) => {
      const nextReport = report ?? $.model.report;
      return $.model.pending === pending && sameReport($.model.report, nextReport)
        ? $
        : $.evolve({ report: nextReport, pending });
    },
    ShowLatest: ($) => $.run(ShowHeld.make()),
  },
  view: (h, { report, pending }) => {
    const { host, stateWord, quiet } = h.props;
    const disclosure = h.details
      .onMount(
        HoldReport({ report: h.props.report, shown: report }).pipe(
          Mount.map(({ shown, pending: nextPending }) =>
            Message.ReportRead({ report: shown, pending: nextPending }),
          ),
        ),
      )
      .children(
        h.summary.attr("part", "summary").children(
          h.slot.attr("name", "name").children(host.id),
          h.span
            .class("atlas-worker-state")
            .attr("part", "state")
            .attr("role", "status")
            .attr("data-lf-gen", "1")
            .attr("data-lf-said", "")
            .children(`${stateWord ?? ""}${quiet ? " · quiet" : ""}`),
        ),
        h.div
          .class("atlas-worker-body")
          .attr("part", "body")
          .children(
            h.p
              .class("atlas-worker-report")
              .attr("part", "report")
              .attr("data-lf-gen", "1")
              .attr("data-lf-said", "")
              .children(
                report?.text ?? "",
                report?.heard ? " Last heard " : null,
                report?.heard ? h.el("lf-age").attr("datetime", report.heard) : null,
              ),
            h.slot,
          ),
      );
    return h.div
      .attr("part", "frame")
      .onMount(SyncWorker({ host, stateWord, pending }))
      .children(disclosure);
  },
});

defineWidget("lf-atlas-worker", AtlasWorker, {
  shadow: true,
  inputs: (host) => {
    const worker = readWork(host).workers.find((row) => row.element === host);
    const { phase, reports } = readReports(host);
    const report = reports.findLast(
      (row) => row.source === "report" && row.disposition === "effective",
    );
    return {
      host,
      stateWord:
        typeof worker?.state === "string" ? worker.state : host.getAttribute("state"),
      quiet: worker?.quiet ?? false,
      report:
        phase === "ready"
          ? { text: report?.text ?? "No report yet.", heard: worker?.heard ?? null }
          : null,
    };
  },
});
