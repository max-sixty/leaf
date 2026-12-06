import { Command, Effect, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, drawSource, widgetProps } from "/runtime/effect-widget.js";
import { PlaygroundMessage, PlaygroundShare } from "/widgets/lf-playground.js";

const ALERTS = [
  {
    key: "rate",
    name: "payments-5xx-rate",
    rotation: "payments on-call",
    today: "1%",
    route: "page",
    rows: {
      "0.5%": ["over 0.5%", 31, 3],
      "1%": ["over 1%", 12, 3],
      "2%": ["over 2%", 4, 3],
      "5%": ["over 5%", 1, 1],
    },
  },
  {
    key: "latency",
    name: "payments-p99-latency",
    rotation: "payments on-call",
    today: "800ms",
    route: "page",
    rows: {
      "600ms": ["over 600 ms", 44, 2],
      "800ms": ["over 800 ms", 19, 2],
      "1200ms": ["over 1,200 ms", 5, 2],
      "2000ms": ["over 2,000 ms", 0, 0],
    },
  },
  {
    key: "declines",
    name: "card-auth-decline-spike",
    rotation: "payments on-call",
    today: "2x",
    route: "ticket",
    rows: {
      "1.5x": ["over 1.5×", 9, 1],
      "2x": ["over 2×", 3, 1],
      "3x": ["over 3×", 1, 1],
    },
  },
  {
    key: "webhooks",
    name: "webhook-backlog",
    rotation: "payments on-call",
    today: "5000",
    route: "page",
    rows: {
      1000: ["over 1,000", 22, 0],
      5000: ["over 5,000", 6, 1],
      20000: ["over 20,000", 1, 1],
    },
  },
  {
    key: "ledger",
    name: "ledger-reconciliation-lag",
    rotation: "finance-ops",
    today: "90min",
    route: "off",
    rows: {
      "60min": ["over 60 min", 14, 2],
      "90min": ["over 90 min", 7, 2],
      "180min": ["over 180 min", 2, 2],
    },
  },
  {
    key: "cert",
    name: "gateway-cert-expiry",
    rotation: "payments on-call",
    today: "14d",
    route: "ticket",
    rows: {
      "30d": ["under 30 days", 1, 1],
      "14d": ["under 14 days", 1, 1],
      "7d": ["under 7 days", 1, 1],
    },
  },
];

const ALERT_BY_KEY = new Map(ALERTS.map((alert) => [alert.key, alert]));

const TODAY = {
  budget: 10,
  "finance-counts": false,
  ...Object.fromEntries(
    ALERTS.flatMap((alert) => [
      [`${alert.key}-threshold`, alert.today],
      [`${alert.key}-route`, alert.route],
    ]),
  ),
};

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function outcome(alert, values) {
  const route = values[`${alert.key}-route`] ?? alert.route;
  const threshold = values[`${alert.key}-threshold`] ?? alert.today;
  const [, fired, real] = alert.rows[threshold] ?? alert.rows[alert.today];
  const seen = Math.max(...Object.values(alert.rows).map((row) => row[2]));
  const missed = seen - (route === "off" ? 0 : real);
  const head =
    route === "page"
      ? `${plural(fired, "page")} to ${alert.rotation}: ${real} real, ${fired - real} false`
      : route === "ticket"
        ? `${plural(fired, "ticket")}: ${real} real, ${fired - real} false`
        : "Off: nothing fires";
  const tail = !seen
    ? ""
    : missed
      ? ` · misses ${plural(missed, "real incident")}`
      : ` · catches ${seen === 1 ? "the" : `all ${seen}`} real`;
  const tone = missed
    ? "danger"
    : route === "page" && fired > real
      ? "warn"
      : "ok";
  return { route, fired, real, missed, text: head + tail, tone };
}

function totals(values) {
  const sum = { oncall: 0, false: 0, finance: 0, tickets: 0, missed: 0 };
  for (const alert of ALERTS) {
    const result = outcome(alert, values);
    sum.missed += result.missed;
    if (result.route === "ticket") sum.tickets += result.fired;
    if (result.route !== "page") continue;
    const finance = alert.rotation === "finance-ops";
    if (finance) sum.finance += result.fired;
    if (!finance || values["finance-counts"]) {
      sum.oncall += result.fired;
      sum.false += result.fired - result.real;
    }
  }
  return sum;
}

const BEFORE_TOTALS = totals(TODAY);

function instructionText(values) {
  const settings = ALERTS.map((alert) => {
    const route = values[`${alert.key}-route`] ?? alert.route;
    const threshold = values[`${alert.key}-threshold`] ?? alert.today;
    const [label] = alert.rows[threshold] ?? alert.rows[alert.today];
    const action =
      route === "page"
        ? `page ${alert.rotation}`
        : route === "ticket"
          ? "open a ticket"
          : "off";
    return `${alert.name} ${label}, ${action}`;
  });
  return (
    `Apply these settings to payments-api's alerts in the monitoring config: ${settings.join("; ")}. ` +
    `Hold payments on-call to ${values.budget ?? TODAY.budget} pages per 30 days` +
    `${values["finance-counts"] ? ", counting finance-ops pages" : ""}, ` +
    "and show me the config diff."
  );
}

function toneForTotal(key, now, budget) {
  if (key === "oncall") return now.oncall > budget ? "danger" : "ok";
  if (key === "missed" || key === "false") return now[key] ? "danger" : "ok";
  return "";
}

function drawAlertNode(h, node, values, now, activeAlert) {
  if (typeof node === "string") return node;
  if (Object.hasOwn(node.attrs, "data-total")) {
    const key = node.attrs["data-total"];
    const budget = Number(values.budget ?? TODAY.budget);
    const tone = toneForTotal(key, now, budget);
    const note =
      key === "oncall"
        ? `of ${budget} allowed · today ${BEFORE_TOTALS[key]}`
        : `today ${BEFORE_TOTALS[key]}`;
    return drawSource(h, node, {
      attrs: { "data-tone": tone },
      children: node.children.map((child) => {
        if (typeof child !== "string" && child.tag === "dd") {
          return drawSource(h, child, {
            children: [
              h.strong.children(String(now[key])),
              " ",
              h.span.children(note),
            ],
          });
        }
        return drawSource(h, child);
      }),
    });
  }
  const nextAlert = Object.hasOwn(node.attrs, "data-alert")
    ? (ALERT_BY_KEY.get(node.attrs["data-alert"]) ?? activeAlert)
    : activeAlert;
  if (nextAlert && node.tag === "tr" && Object.hasOwn(node.attrs, "data-threshold")) {
    const chosen = (values[`${nextAlert.key}-threshold`] ?? nextAlert.today) === node.attrs["data-threshold"];
    return drawSource(h, node, {
      attrs: { class: chosen ? "chosen" : null },
    });
  }
  if (nextAlert && Object.hasOwn(node.attrs, "data-outcome")) {
    const result = outcome(nextAlert, values);
    return drawSource(h, node, {
      attrs: { "data-tone": result.tone },
      children: result.text,
    });
  }
  if (!node.children.length || node.markup !== undefined) return drawSource(h, node);
  if (node.tag === "section" && node.attrs.class === "alert-settings")
    return drawSource(h, node);
  return drawSource(h, node, {
    children: node.children.map((child) =>
      drawAlertNode(h, child, values, now, nextAlert),
    ),
  });
}

const Msg = UiSchema.TaggedEnum({
  SyncInstruction: {},
});

const InitSync = Command.make("AlertBoard.initSync", {}, () =>
  Effect.succeed(Msg.SyncInstruction()),
);

const AlertBoard = Html.component({
  name: "AlertBoard",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Null,
  message: Msg,
  reads: {
    playground: {
      owner: PlaygroundShare,
      optional: true,
      onChange: () => Msg.SyncInstruction(),
    },
  },
}).make({
  init: ($) => $.set(null).run(InitSync.make()),
  update: {
    SyncInstruction: ($) => {
      const shared = $.reads.playground;
      if (!shared) return $;
      const text = instructionText(shared.values);
      return text !== shared.instruction
        ? $.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text }))
        : $;
    },
  },
  view: (h) => {
    const values = h.reads.playground?.values ?? TODAY;
    const now = totals(values);
    return h.div
      .attr("data-lf-authored", "")
      .style({ display: "contents" })
      .children(
        (h.props.children ?? []).map((child) =>
          drawAlertNode(h, child, values, now, null),
        ),
      );
  },
});

export default defineWidget("lf-alert-board", AlertBoard);
