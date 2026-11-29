/* The worker puts its name and remit in a native disclosure. Its shadow view draws
 * the current state beside the authored name and the report before the remit. The
 * browser owns the fold; HeldReading lets the report stay still while it is read. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";
import { keeps } from "/runtime/lib/keeps.js";
import { HeldReading, readReports, readWork } from "/runtime/widget-api.js";
import { ShowHeld } from "/runtime/widget-services.js";

const ElementNode = Schema.instanceOf(HTMLElement).pipe(
  Schema.overrideToEquivalence(() => Object.is),
);
const Report = Schema.Struct({
  text: Schema.String,
  heard: Schema.NullOr(Schema.String),
});
const decodeReport = Schema.decodeUnknownSync(Schema.fromJsonString(Report));

const Status = {
  stateWord: Schema.NullOr(Schema.String),
  pending: Schema.Boolean,
};
const Message = UiSchema.TaggedEnum({
  Observed: {},
  ShowLatest: {},
});

const PublishWorker = Command.make(
  "PublishAtlasWorker",
  { args: { host: ElementNode, ...Status } },
  ({ host, stateWord, pending }) =>
    Effect.sync(() => {
      if (stateWord !== null) keeps(host, "state", stateWord);
      if (host.hasAttribute("data-atlas-pending") !== pending) {
        host.toggleAttribute("data-atlas-pending", pending);
        host.dispatchEvent(new CustomEvent("atlas-reading", { bubbles: true }));
      }
      return Component.noop;
    }),
);

// The plan's button requests release on each worker. Publish pending changes from
// the same Mount, so the plan observes a worker only while it draws.
const WorkerDisclosure = Mount.makeStream(
  "AtlasWorkerDisclosure",
  { args: { host: ElementNode, ...Status } },
  (_details, { host }, changes) =>
    Stream.merge(
      Stream.map(changes, () => Message.Observed()),
      Stream.fromEventListener(host, "atlas-show-latest").pipe(
        Stream.map(() => Message.ShowLatest()),
      ),
    ),
);

export const AtlasWorker = Html.component({
  name: "AtlasWorker",
  props: Schema.Struct({
    host: ElementNode,
    ...Status,
    quiet: Schema.Boolean,
    report: Schema.NullOr(Report),
  }),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: {
    Observed: ($) => {
      const { host, stateWord, pending } = $.props;
      return $.run(PublishWorker.make({ host, stateWord, pending }));
    },
    ShowLatest: ($) => $.run(ShowHeld.make()),
  },
  view: (h) => {
    const { host, stateWord, pending, quiet, report } = h.props;
    const disclosure = h.details
      .onMount(WorkerDisclosure({ host, stateWord, pending }))
      .children(
        h.summary.attr("part", "summary").children(
          h.slot.attr("name", "name"),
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
                report?.heard
                  ? h.el("lf-age").attr("datetime", report.heard)
                  : null,
              ),
            h.slot,
          ),
      );
    return h.div.attr("part", "frame").children(disclosure);
  },
});

/** @typedef {{ held: HeldReading<string>, shown: string | null, pending: boolean }} WorkerReading */
/** @type {WeakMap<HTMLElement, WorkerReading>} */
const readings = new WeakMap();

/** @param {HTMLElement} host @param {() => void} reread */
function readingOf(host, reread) {
  let reading = readings.get(host);
  if (!reading) {
    reading = {
      held: new HeldReading(
        host,
        () => [
          ...(host.shadowRoot?.querySelectorAll(".atlas-worker-body") ?? []),
        ],
        reread,
      ),
      shown: null,
      pending: false,
    };
    readings.set(host, reading);
  }
  return reading;
}

defineWidget("lf-atlas-worker", AtlasWorker, {
  shadow: true,
  inputs: (host, reread) => {
    const reading = readingOf(host, reread);
    const worker = readWork(host).workers.find((row) => row.element === host);
    const { phase, reports } = readReports(host);
    if (phase === "ready") {
      const report = reports.findLast(
        (row) => row.source === "report" && row.disposition === "effective",
      );
      const wanted = JSON.stringify({
        text: report?.text ?? "No report yet.",
        heard: worker?.heard ?? null,
      });
      reading.shown = reading.held.hold(wanted);
      reading.pending = reading.shown !== wanted;
    }
    return {
      host,
      stateWord:
        typeof worker?.state === "string"
          ? worker.state
          : host.getAttribute("state"),
      quiet: worker?.quiet ?? false,
      report: reading.shown === null ? null : decodeReport(reading.shown),
      pending: reading.pending,
    };
  },
});
