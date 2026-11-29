/* The worker puts its name and remit in a native disclosure. Its shadow view draws
 * the current state beside the authored name and the report before the remit. The
 * browser owns the fold; HeldReading lets the report stay still while it is read. */
import {
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";
import { keeps } from "/runtime/lib/keeps.js";
import { HeldReading, readReports, readWork } from "/runtime/widget-api.js";
import { ShowHeld } from "/runtime/widget-services.js";

const ElementNode = Schema.instanceOf(HTMLElement);
const Report = Schema.Struct({
  text: Schema.String,
  heard: Schema.NullOr(Schema.String),
});

const Reading = Schema.NullOr(Report);
const Status = {
  host: ElementNode,
  stateWord: Schema.NullOr(Schema.String),
  report: Reading,
};
const Message = UiSchema.TaggedEnum({
  ShowLatest: {},
  ReportRead: { report: Report },
});

// A visible report stays put until the shared control releases it. The latest
// ready report belongs to this disclosure's Mount, which also tells the plan
// whether there is anything to release.
const WorkerDisclosure = Mount.makeStream(
  "AtlasWorkerDisclosure",
  { args: Status },
  (/** @type {HTMLElement} */ details, { host }, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const releases = yield* Queue.unbounded();
        const held = new HeldReading(
          host,
          () => [...details.querySelectorAll(".atlas-worker-body")],
          () => Queue.offerUnsafe(releases, undefined),
        );
        yield* Effect.addFinalizer(() => Effect.sync(held.dispose));
        const reports = Stream.zipLatestWith(
          changes,
          Stream.fromQueue(releases).pipe(Stream.prepend([undefined])),
          ({ report, stateWord }) => {
            if (stateWord !== null) keeps(host, "state", stateWord);
            if (report === null) return Component.noop;
            const wanted = JSON.stringify(report);
            const pending = held.hold(wanted) !== wanted;
            if (host.hasAttribute("data-atlas-pending") !== pending) {
              host.toggleAttribute("data-atlas-pending", pending);
              host.dispatchEvent(new Event("atlas-reading", { bubbles: true }));
            }
            return pending ? Component.noop : Message.ReportRead({ report });
          },
        );
        const requests = Stream.fromEventListener(host, "atlas-show-latest").pipe(
          Stream.as(Message.ShowLatest()),
        );
        return Stream.merge(reports, requests);
      }),
    ),
);

export const AtlasWorker = Html.component({
  name: "AtlasWorker",
  props: Schema.Struct({
    ...Status,
    quiet: Schema.Boolean,
  }),
  model: Schema.Struct({ report: Reading }),
  message: Message,
}).make({
  init: ({ props }) => ({ report: props.report }),
  update: {
    ReportRead: ($, { report }) => $.evolve({ report }),
    ShowLatest: ($) => $.run(ShowHeld.make()),
  },
  view: (h, { report }) => {
    const { host, stateWord, quiet } = h.props;
    const disclosure = h.details
      .onMount(WorkerDisclosure({ host, stateWord, report: h.props.report }))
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
    return h.div.attr("part", "frame").children(disclosure);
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
