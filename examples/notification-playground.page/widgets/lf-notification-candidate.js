import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawSource, widgetProps } from "/runtime/effect-widget.js";
import { PlaygroundShare } from "/widgets/lf-playground.js";

const EVENTS = [
  {
    service: "Checkout",
    title: "Checkout deployed",
    detail: "Version 2.8.0 passed all 18 release checks.",
    owner: "Payments platform",
    time: "14:32",
    level: "ok",
  },
  {
    service: "Search",
    title: "Index promotion delayed",
    detail: "The new catalog index is 90 seconds behind the release.",
    owner: "Discovery systems",
    time: "14:34",
    level: "warn",
  },
  {
    service: "Payments",
    title: "Authorization latency recovered",
    detail: "P95 latency returned below 200 ms after the rollout.",
    owner: "Payments platform",
    time: "14:36",
    level: "ok",
  },
  {
    service: "Fraud",
    title: "Rule synchronization blocked",
    detail: "The eu-west ruleset needs an operator before traffic moves.",
    owner: "Risk engineering",
    time: "14:38",
    level: "bad",
  },
];

function notification(h, event, format, index, title, showOwner) {
  const formatClass = format.replace(" ", "-");
  const headingId = `notification-${formatClass}-${index + 1}-title`;
  const heading = h.h2
    .class("notification-demo-title")
    .attr("id", headingId)
    .children(index === 0 ? title : event.title);

  if (format === "banner") {
    return h.article
      .key(`${formatClass}-${index}`)
      .class(`notification-demo-card notification-demo-card-${formatClass}`)
      .attrs({ "data-level": event.level, "aria-labelledby": headingId })
      .children(
        h.header
          .class("notification-demo-card-head")
          .children(
            h.span
              .class("notification-demo-service")
              .children(`${event.service} update`),
            h.time.class("notification-demo-time").children(event.time),
          ),
        heading,
        h.p.class("notification-demo-detail").children(event.detail),
        showOwner
          ? h.p.class("notification-demo-owner").children(`Owner: ${event.owner}`)
          : null,
      );
  }

  return h.article
    .key(`${formatClass}-${index}`)
    .class(`notification-demo-card notification-demo-card-${formatClass}`)
    .attrs({ "data-level": event.level, "aria-labelledby": headingId })
    .children(
      h.span.class("notification-demo-state").children(event.service),
      heading,
      h.time.class("notification-demo-time").children(event.time),
      showOwner
        ? h.span
            .class("notification-demo-strip-owner")
            .children(`Owner · ${event.owner}`)
        : null,
    );
}

const NotificationCandidate = Html.component({
  name: "NotificationCandidate",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    playground: { owner: PlaygroundShare, optional: true },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const format = h.props.attrs?.format ?? "banner";
    const shared = h.reads.playground?.values;
    const events = Number(shared?.events ?? 2);
    const showOwner = Boolean(shared?.["show-owner"] ?? true);
    const title = String(shared?.title ?? "Checkout deployed");
    const formatClass = format.replace(" ", "-");
    const metric =
      format === "banner"
        ? `${events} cards · full detail`
        : `${events} rows · compact summary`;
    return h.div.style({ display: "contents" }).children(
      h.div
        .class("notification-demo-caption")
        .children(
          h.div
            .attr("data-lf-authored", "")
            .style({ display: "contents" })
            .children(drawSource(h, h.props.children ?? [])),
          h.span
            .class("notification-demo-metric")
            .attrs({ "aria-live": "polite", "data-lf-said": "" })
            .children(metric),
        ),
      h.div
        .class(`notification-demo-feed notification-demo-${formatClass}`)
        .attr("data-lf-said", "")
        .children(
          EVENTS.slice(0, events).map((event, index) =>
            notification(h, event, format, index, title, showOwner),
          ),
        ),
    );
  },
});

export default defineWidget("lf-notification-candidate", NotificationCandidate);
