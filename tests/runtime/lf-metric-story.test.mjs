/* A metric's view as Scenes (`HtmlScene`, effect/ui/html/testing): the figure each
   reading draws in its unit, the tone its thresholds give it, and its bar and
   sparkline, with no page behind them; and on an element, that a new value set on its
   source redraws every metric bound to it. */
import assert from "node:assert/strict";
import test from "node:test";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { Effect } from "/vendor/effect-ui.js";
import { acceptData, notifyDataSubscribers } from "/runtime/host/data.js";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { mountTree } from "./mount-tree.mjs";
import { Metric } from "../../packages/monitoring/widgets/lf-metric.js";
import monitoring from "../../packages/monitoring/registry.json" with { type: "json" };

/** @param {Record<string, object>} metrics */
const poll = (metrics) => ({ at: "2026-12-10T19:50:42Z", metrics });
/** @param {Record<string, string>} attrs @param {object | null} metrics */
const props = (attrs, metrics) => ({ attrs: { source: "ferry", ...attrs }, metrics });
/** @param {(s: any) => void} body @param {Record<string, string>} attrs @param {object | null} metrics */
const scene = (attrs, metrics, body) =>
  Effect.gen(function* () {
    body(yield* HtmlScene.make(Metric, props(attrs, metrics)));
  }).pipe(Effect.scoped, Effect.runSync);
const figure = Locator.className("lf-metric-value");

test("a reading draws its figure in its unit, and a new value its new figure", () => {
  /** @param {object} reading @param {Record<string, string>} [attrs] */
  const at = (reading, attrs = {}) =>
    props({ key: "p95", ...attrs }, poll({ p95: reading }));
  scene({ key: "p95" }, poll({ p95: { value: 0.452, unit: "s" } }), (s) => {
    s.expect(figure).toHaveText("452 ms");
    // Seconds take the largest unit that leaves a whole number in front.
    s.props(at({ value: 3.414, unit: "s" }));
    s.expect(figure).toHaveText("3.41 s");
    s.props(at({ value: 61.4, unit: "s" }));
    s.expect(figure).toHaveText("1.02 min");
    s.props(at({ value: 9.52, unit: "%" }));
    s.expect(figure).toHaveText("9.52%");
    // Three significant figures, whole numbers from 100 up, and `digits` fixes them.
    s.props(at({ value: 585130.4, unit: "tokens/min" }));
    s.expect(figure).toHaveText("585,130 tokens/min");
    s.props(at({ value: 99.97, unit: "%" }));
    s.expect(figure).toHaveText("100%");
    s.props(at({ value: 99.97, unit: "%" }, { digits: "2" }));
    s.expect(figure).toHaveText("99.97%");
    // No reading reads as none, never as the last figure.
    s.props(at({ value: null, unit: "s" }));
    s.expect(figure).toHaveText("–");
    s.props(props({ key: "p95" }, poll({})));
    s.expect(figure).toHaveText("–");
  });
});

test("thresholds colour a reading from where they stand, downward where danger stands below warn", () => {
  /** @param {number | null} value @param {Record<string, string>} limits */
  const tone = (value, limits) => {
    let said;
    scene({ key: "k", ...limits }, poll({ k: { value } }), (s) => {
      said = s.get(figure).attrs["data-lf-tone"];
    });
    return said;
  };
  const rising = { warn: "3", danger: "10" };
  assert.deepEqual(
    [2.9, 3, 9.9, 10, null].map((value) => tone(value, rising)),
    [undefined, "warn", "warn", "danger", undefined],
  );
  const falling = { warn: "99.5", danger: "99" };
  assert.deepEqual(
    [99.9, 99.5, 99.2, 99].map((value) => tone(value, falling)),
    [undefined, "warn", "warn", "danger"],
  );
  assert.equal(tone(4, { warn: "3" }), "warn");
});

test("a bar fills to its max and a sparkline draws the series, each in the reading's tone", () => {
  const value = poll({ busy: { value: 12, series: [4, 8, 6, 12] } });
  scene({ key: "busy", view: "bar", max: "16", warn: "12" }, value, (s) => {
    s.expect(Locator.className("lf-metric-bar")).toHaveAttributes({
      "aria-valuenow": "12",
      "aria-valuetext": "12 of 16",
      "data-lf-tone": "warn",
      style: /--lf-metric-fill:\s*0\.75/,
    });
  });
  scene({ key: "busy", view: "spark", warn: "12" }, value, (s) => {
    s.expect(Locator.className("lf-metric-spark")).toHaveAttributes({
      "aria-label": "busy: 4 readings from 4 to 12, latest 12",
      "data-lf-tone": "warn",
    });
    // Oldest first, a unit apart, from the series' top (0) to its bottom (1).
    s.expect(Locator.tag("polyline")).toHaveAttribute("points", "0,1 1,0.5 2,0.75 3,0");
  });
});

let polls = 0;
/** @param {object} value */
const setSource = async (value) => {
  acceptData(
    {
      version: `metric-${++polls}`,
      sources: { ferry: { contract: "metrics", revision: `rev-${polls}`, value } },
    },
    polls,
  );
  await notifyDataSubscribers();
  await afterDraw(() => {});
};

test("a value set on the source redraws every metric bound to it", async () => {
  adoptRegistry({ ...monitoring, $modules: { "lf-metric": true } });
  await setSource(poll({ p95: { value: 2.7, unit: "s" } }));
  const host = document.createElement("div");
  document.body.append(host);
  const template = document.createElement("template");
  template.innerHTML =
    '<lf-metric source="ferry" key="p95" warn="3"></lf-metric>' +
    '<lf-metric source="ferry" key="p95" view="bar" max="5" warn="3"></lf-metric>';
  const tree = mountTree(host, walkSource(template.content));
  const drawn = () =>
    [...host.querySelectorAll("lf-metric > *")].map((node) => [
      node.textContent || node.getAttribute("aria-valuetext"),
      node.getAttribute("data-lf-tone"),
    ]);
  try {
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    await afterDraw(() => {});
    assert.deepEqual(drawn(), [
      ["2.7\u00a0s", null],
      ["2.7\u00a0s of 5\u00a0s", null],
    ]);
    await setSource(poll({ p95: { value: 3.4, unit: "s" } }));
    assert.deepEqual(drawn(), [
      ["3.4\u00a0s", "warn"],
      ["3.4\u00a0s of 5\u00a0s", "warn"],
    ]);
  } finally {
    tree.close();
    host.remove();
  }
});
