/* A metric's view as Scenes (`HtmlScene`, effect/ui/html/testing): the figure each
   reading draws in its unit, the tone its thresholds give it, and its bar and
   sparkline, with no page behind them; and on elements, that a poll redraws only the
   metrics whose reading it changed, the readings' age among them. */
import assert from "node:assert/strict";
import test from "node:test";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { AsyncResult, Effect, Option } from "/vendor/effect-ui.js";
import { DataReading } from "/runtime/effect-widget.js";
import { acceptData, notifyDataSubscribers } from "/runtime/host/data.js";
import "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { afterDraw } from "/runtime/readings/effect-root.js";
import { tickClock } from "/runtime/state/presence.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { mountTree } from "./mount-tree.mjs";
import { Metric } from "../../packages/monitoring/widgets/lf-metric.js";
import monitoring from "../../packages/monitoring/registry.json" with { type: "json" };

/** @param {Record<string, string>} attrs */
const props = (attrs) => ({ attrs: { source: "ferry", ...attrs } });
/** The reading of a metric's key, as Leaf reads it from the source.
 *  @param {object | null} value */
const reading = (value) => AsyncResult.success({ value, snapshot: null });
/** @param {Record<string, string>} attrs @param {object | null} value @param {(s: any) => void} body */
const scene = (attrs, value, body) =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(Metric, props(attrs));
    s.shared(DataReading, reading(value));
    body(s);
  }).pipe(Effect.scoped, Effect.runSync);
const figure = Locator.className("lf-metric-value");
const unitOf = Locator.className("lf-metric-unit");

// Figures read as the reader's platform writes numbers, so these cases hold where the
// platform reads American English, as Node does under an en_US locale.
const american = Intl.NumberFormat().resolvedOptions().locale === "en-US";
const platform = { skip: !american && "the platform doesn't read American English" };

test(
  "a reading draws its figure in its unit, and a new value its new figure",
  platform,
  () => {
    scene({ key: "p95" }, { value: 0.452, unit: "s" }, (s) => {
      /** @param {object} value @param {Record<string, string>} [attrs] */
      const at = (value, attrs = {}) => {
        s.props(props({ key: "p95", ...attrs }));
        s.shared(DataReading, reading(value));
      };
      s.expect(figure).toHaveText("452 ms");
      // The unit stands in an element of its own, so a page can set units in a column.
      s.expect(unitOf).toHaveText("ms");
      // Seconds take the largest unit that leaves a whole number in front.
      at({ value: 3.414, unit: "s" });
      s.expect(figure).toHaveText("3.41 s");
      at({ value: 61.4, unit: "s" });
      s.expect(figure).toHaveText("1.02 min");
      // The unit follows the figure as rounded, never "60 s" or "1,000 ms".
      at({ value: 59.98, unit: "s" });
      s.expect(figure).toHaveText("1 min");
      at({ value: 0.9996, unit: "s" });
      s.expect(figure).toHaveText("1 s");
      at({ value: 449280, unit: "s" });
      s.expect(figure).toHaveText("5.2 d");
      at({ value: 9.52, unit: "%" });
      s.expect(figure).toHaveText("9.52%");
      // Three significant figures, whole numbers from 100 up, and `digits` fixes them.
      at({ value: 585130.4, unit: "tokens/min" });
      s.expect(figure).toHaveText("585,130 tokens/min");
      at({ value: 126.5, unit: "/min" });
      s.expect(figure).toHaveText("127/min");
      at({ value: 99.97, unit: "%" });
      s.expect(figure).toHaveText("100%");
      at({ value: 2.5, unit: "%" }, { digits: "2" });
      s.expect(figure).toHaveText("2.50%");
      // No reading reads as none, never as the last figure or as zero.
      at({ value: null, unit: "s" });
      s.expect(figure).toHaveText("no data");
      s.expect(figure).toHaveAttribute("data-lf-none");
      // Nor does a key the source lacks, or a source that fails after a reading.
      at(null);
      s.expect(figure).toHaveText("no data");
      const failed = AsyncResult.fail(new Error("the poll failed"), {
        previousSuccess: Option.some(reading({ value: 4, unit: "s" })),
      });
      s.shared(DataReading, failed);
      s.expect(figure).toHaveText("no data");
    });
  },
);

test("thresholds colour a reading from where they stand, downward where danger stands below warn", () => {
  /** @param {number | null} value @param {Record<string, string>} limits */
  const tone = (value, limits) => {
    let said;
    scene({ key: "k", ...limits }, { value }, (s) => {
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

// A whole number as the platform writes it, in Latin or another script's digits.
/** @param {number} value */
const whole = (value) => new Intl.NumberFormat().format(value);

test("a bar fills to its max and a sparkline draws the series, each in the reading's tone", () => {
  const bar = Locator.className("lf-metric-bar");
  const limits = { key: "busy", view: "bar", max: "16", warn: "12" };
  scene(limits, { value: 12 }, (s) => {
    s.expect(bar).toHaveAttributes({
      "aria-label": `busy: ${whole(12)} of ${whole(16)}`,
      "data-lf-tone": "warn",
      style: /--lf-metric-fill:\s*0\.75/,
    });
    // Past its full scale the bar stays full, and says how far past.
    s.shared(DataReading, reading({ value: 20 }));
    s.expect(bar).toHaveAttributes({
      "aria-label": `busy: ${whole(20)} of ${whole(16)}`,
      style: /--lf-metric-fill:\s*1\b/,
    });
    // Without a value it is no empty bar, which would read as zero.
    s.shared(DataReading, reading({ value: null }));
    s.expect(bar).toHaveAttributes({
      "aria-label": "busy: no data",
      "data-lf-none": "",
    });
  });
  const series = { value: 12, series: [4, 8, null, 12, null, 6] };
  scene({ key: "busy", view: "spark", warn: "12" }, series, (s) => {
    s.expect(Locator.className("lf-metric-spark")).toHaveAttributes({
      "aria-label": `busy: ${whole(4)} readings from ${whole(4)} to ${whole(12)}, the last ${whole(6)}`,
      "data-lf-tone": "warn",
    });
    // Oldest first, a unit apart, from the series' top (0) to its bottom (1). The pen
    // lifts over each gap, so the readings after it keep their places in time, and a
    // reading between two gaps is a dot.
    s.expect(Locator.tag("path")).toHaveAttribute(
      "d",
      "M0,1L0,1L1,0.5M3,0L3,0M5,0.75L5,0.75",
    );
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
// The page's clock, moved to `now` as Leaf's tick moves it.
const tick = () =>
  tickClock((message) => {
    throw new Error(String(message));
  });

// A dashboard binds dozens of metrics to one source, and each poll replaces the whole
// value. Only the metrics whose reading changed draw again: here, the one figure each
// draw formats is the sign of it.
test("a poll that changes one key redraws only the metrics bound to that key", async (t) => {
  adoptRegistry({ ...monitoring, $modules: { "lf-metric": true } });
  const at = (seconds) =>
    new Date(Date.UTC(2026, 11, 10, 19, 50, seconds)).toISOString();
  await setSource({
    at: at(0),
    metrics: { a: { value: 1 }, b: { value: 2 }, c: { value: 3 } },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const template = document.createElement("template");
  template.innerHTML = ["a", "b", "c"]
    .map((key) => `<lf-metric source="ferry" key="${key}"></lf-metric>`)
    .join("");
  const tree = mountTree(host, walkSource(template.content));
  const shown = () =>
    [...host.querySelectorAll("lf-metric > .lf-metric-value")].map(
      (node) => node.textContent,
    );
  try {
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    await afterDraw(() => {});
    assert.deepEqual(shown(), [whole(1), whole(2), whole(3)]);
    const expected = [whole(10), whole(2), whole(3)];
    const formatted = [];
    const NumberFormat = Intl.NumberFormat;
    t.mock.method(Intl, "NumberFormat", function (locale, options) {
      const format = new NumberFormat(locale, options);
      return {
        format: (value) => (formatted.push(value), format.format(value)),
      };
    });
    // The poll's time moves, as a poller's does, and only `a`'s reading changes.
    await setSource({
      at: at(15),
      metrics: { a: { value: 10 }, b: { value: 2 }, c: { value: 3 } },
    });
    assert.deepEqual(formatted, [10], "only the metric bound to `a` drew again");
    assert.deepEqual(shown(), expected);
  } finally {
    tree.close();
    host.remove();
  }
});

test("a value set on the source redraws each metric bound to a key it changes, and its age reddens as no other arrives", async (t) => {
  adoptRegistry({ ...monitoring, $modules: { "lf-metric": true } });
  const taken = Date.parse("2026-12-10T19:50:42Z");
  t.mock.timers.enable({ apis: ["Date"], now: taken });
  await tick();
  await setSource({
    at: new Date(taken).toISOString(),
    metrics: { p95: { value: 2, unit: "s" } },
  });
  const host = document.createElement("div");
  document.body.append(host);
  const template = document.createElement("template");
  template.innerHTML =
    '<lf-metric source="ferry" key="p95" warn="3"></lf-metric>' +
    '<lf-metric source="ferry" key="p95" view="bar" max="5" warn="3"></lf-metric>' +
    '<lf-metric source="ferry" view="age" warn="60" danger="300"></lf-metric>' +
    '<lf-metric source="ferry" view="age"></lf-metric>';
  const tree = mountTree(host, walkSource(template.content));
  const drawn = () =>
    [...host.querySelectorAll("lf-metric > *")].map((node) => [
      node.localName === "lf-age"
        ? "age"
        : node.textContent || node.getAttribute("aria-label"),
      node.getAttribute("data-lf-tone"),
    ]);
  /** @param {number} seconds */
  const later = async (seconds) => {
    t.mock.timers.setTime(taken + seconds * 1000);
    await tick();
    await afterDraw(() => {});
  };
  try {
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    await afterDraw(() => {});
    assert.deepEqual(drawn(), [
      [`${whole(2)}\u00a0s`, null],
      [`p95: ${whole(2)}\u00a0s of ${whole(5)}\u00a0s`, null],
      ["age", null],
      ["age", null],
    ]);
    await setSource({
      at: new Date(taken).toISOString(),
      metrics: { p95: { value: 4, unit: "s" } },
    });
    assert.deepEqual(drawn().slice(0, 2), [
      [`${whole(4)}\u00a0s`, "warn"],
      [`p95: ${whole(4)}\u00a0s of ${whole(5)}\u00a0s`, "warn"],
    ]);
    // With no poll since, the age with thresholds turns amber, then red; the one
    // without stays as it was.
    await later(70);
    assert.deepEqual(drawn().slice(2), [
      ["age", "warn"],
      ["age", null],
    ]);
    await later(310);
    assert.deepEqual(drawn().slice(2), [
      ["age", "danger"],
      ["age", null],
    ]);
  } finally {
    tree.close();
    host.remove();
  }
});

// A healthy poller of a steady system writes the same readings at each poll, at a new
// time: the age starts again, and no figure draws again. Readings rewritten with their
// old `at` are as old as it says, so their age keeps climbing.
test("a poll that rewrites the same readings at a later time starts their age again and redraws no figure", async (t) => {
  adoptRegistry({ ...monitoring, $modules: { "lf-metric": true } });
  const taken = Date.parse("2026-12-10T19:50:42Z");
  t.mock.timers.enable({ apis: ["Date"], now: taken });
  await tick();
  const metrics = { p95: { value: 2, unit: "s" } };
  await setSource({ at: new Date(taken).toISOString(), metrics });
  const host = document.createElement("div");
  document.body.append(host);
  const template = document.createElement("template");
  template.innerHTML =
    '<lf-metric source="ferry" key="p95"></lf-metric>' +
    '<lf-metric source="ferry" view="age" warn="60" danger="300"></lf-metric>';
  const tree = mountTree(host, walkSource(template.content));
  const age = () => {
    const node = host.querySelector("lf-metric > lf-age");
    return [node?.getAttribute("datetime"), node?.getAttribute("data-lf-tone")];
  };
  try {
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    await afterDraw(() => {});
    t.mock.timers.setTime(taken + 310_000);
    await tick();
    await afterDraw(() => {});
    assert.deepEqual(age(), [new Date(taken).toISOString(), "danger"]);
    await setSource({ at: new Date(taken).toISOString(), metrics });
    assert.deepEqual(age(), [new Date(taken).toISOString(), "danger"]);

    const formatted = [];
    const NumberFormat = Intl.NumberFormat;
    t.mock.method(Intl, "NumberFormat", function (locale, options) {
      const format = new NumberFormat(locale, options);
      return {
        format: (value) => (formatted.push(value), format.format(value)),
      };
    });
    const polled = new Date(taken + 310_000).toISOString();
    await setSource({ at: polled, metrics });
    assert.deepEqual(age(), [polled, null]);
    assert.deepEqual(formatted, [], "the figure stands as it was drawn");
  } finally {
    tree.close();
    host.remove();
  }
});
