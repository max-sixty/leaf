/* A metric's view as Scenes (`HtmlScene`, effect/ui/html/testing): the figure each
   reading draws in its unit, the tone its thresholds give it, and its bar and
   sparkline, with no page behind them; and on elements, that a poll redraws only the
   metrics whose reading it changed, the readings' age among them. */
import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { Locator } from "effect/ui/testing";
import { Effect, Html, Schema } from "/vendor/effect-ui.js";
import { Leaf, renderHost, widgetProps } from "/runtime/leaf.js";
import { acceptData } from "/runtime/host/data.js";
import { notifyDataSubscribers } from "./data-delivery.mjs";
import { useBoot } from "./boot.mjs";
import { walkSource } from "/runtime/readings/authored-tree.js";
import { afterDraw } from "./chrome-root.mjs";
import { ServerClock } from "/runtime/state/clock.js";
import { adoptRegistry } from "/runtime/state/registry.js";
import { effectTest, sceneTest } from "./effect-test.mjs";
import { defineTestWidget } from "./test-widgets.mjs";
import { Metric } from "../../packages/monitoring/widgets/lf-metric.js";
import monitoring from "../../packages/monitoring/registry.json" with { type: "json" };

const { mountTree } = useBoot();

/** A metric's props: its attributes, and the reading under its key that Leaf passes it.
 *  @param {Record<string, string>} attrs @param {object | null} reading */
const props = (attrs, reading) => ({
  attrs: { source: "orders", ...attrs },
  reading: { value: reading, origin: null },
});
/** @param {Record<string, string>} attrs @param {object | null} reading @param {(s: any) => void} body */
const scene = (attrs, reading, body) => sceneTest(Metric, props(attrs, reading), body);
const figure = Locator.className("lf-metric-value");
const unitOf = Locator.className("lf-metric-unit");

// Figures read as the reader's platform writes numbers, so these cases hold where the
// platform reads American English, as Bun does under an en_US locale.
const american = Intl.NumberFormat().resolvedOptions().locale === "en-US";
const platform = { skip: !american && "the platform doesn't read American English" };

test(
  "a reading draws its figure in its unit, and a new value its new figure",
  platform,
  () => {
    scene({ key: "p95" }, { value: 0.452, unit: "s" }, (s) => {
      /** @param {object | null} reading @param {Record<string, string>} [attrs] */
      const at = (reading, attrs = {}) =>
        s.props(props({ key: "p95", ...attrs }, reading));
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
      at({ value: 9493.2, unit: "queries/s" });
      s.expect(figure).toHaveText("9,493 queries/s");
      at({ value: 126.5, unit: "/min" });
      s.expect(figure).toHaveText("127/min");
      at({ value: 99.97, unit: "%" });
      s.expect(figure).toHaveText("100%");
      at({ value: 2.5, unit: "%" }, { digits: "2" });
      s.expect(figure).toHaveText("2.50%");
      // A negative value keeps its sign only while a digit other than zero shows.
      at({ value: -0.6, unit: "%" }, { digits: "0" });
      s.expect(figure).toHaveText("-1%");
      at({ value: -0.2, unit: "%" }, { digits: "0" });
      s.expect(figure).toHaveText("0%");
      // No reading reads as none, never as the last figure or as zero.
      at({ value: null, unit: "s" });
      s.expect(figure).toHaveText("no data");
      s.expect(figure).toHaveAttribute("data-lf-none");
      // Nor does a key the source lacks.
      at(null);
      s.expect(figure).toHaveText("no data");
    });
  },
);

test("thresholds color a reading from where they stand, downward where danger stands below warn", () => {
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

test("a bar fills to its max in the reading's tone, and a sparkline draws the series, toned where it reaches past a threshold", () => {
  const bar = Locator.className("lf-metric-bar");
  const limits = { key: "pool", view: "bar", max: "16", warn: "12" };
  scene(limits, { value: 12 }, (s) => {
    s.expect(bar).toHaveAttributes({
      "aria-label": `pool: ${whole(12)} of ${whole(16)}`,
      "data-lf-tone": "warn",
      style: /--lf-metric-fill:\s*0\.75/,
    });
    // Past its full scale the bar stays full, and says how far past.
    s.props(props(limits, { value: 20 }));
    s.expect(bar).toHaveAttributes({
      "aria-label": `pool: ${whole(20)} of ${whole(16)}`,
      style: /--lf-metric-fill:\s*1\b/,
    });
    // Without a value it is no empty bar, which would read as zero.
    s.props(props(limits, { value: null }));
    s.expect(bar).toHaveAttributes({
      "aria-label": "pool: no data",
      "data-lf-none": "",
    });
  });
  /** @param {any} s */
  const paths = (s) =>
    s.all(Locator.tag("path")).map(({ attrs }) => [attrs["data-lf-tone"], attrs.d]);
  const series = { value: 12, series: [4, 8, null, 12, null, 6] };
  scene({ key: "pool", view: "spark" }, series, (s) => {
    s.expect(Locator.className("lf-metric-spark")).toHaveAttributes({
      "aria-label": `pool: ${whole(4)} readings from ${whole(4)} to ${whole(12)}, the last ${whole(6)}`,
    });
    // Oldest first, a unit apart, from the series' top (0) to its bottom (1). The pen
    // lifts over each gap, so the readings after it keep their places in time, and a
    // reading between two gaps is a dot.
    assert.deepEqual(paths(s), [[undefined, "M0,1L0,1L1,0.5M3,0L3,0M5,0.75L5,0.75"]]);
  });
  // Without a reading in its series it says so rather than leave its place blank.
  for (const none of [null, { value: 3 }, { value: 3, series: [null, null] }])
    scene({ key: "pool", view: "spark", warn: "5" }, none, (s) => {
      s.expect(Locator.className("lf-metric-value")).toHaveText("no data");
    });
  const lag = { key: "lag", view: "spark", warn: "5", danger: "30" };
  scene(lag, { value: 1, series: [0, 1, 0, 1] }, (s) => {
    assert.deepEqual(paths(s), [[undefined, "M0,1L0,1L1,0.8L2,1L3,0.8"]]);
    s.props(props(lag, { value: 0, series: [0, 40, 0, 0, 10, 0, 0] }));
    assert.deepEqual(paths(s), [
      [undefined, "M0,1L0,1L1,0L2,1L3,1L4,0.75L5,1L6,1"],
      ["warn", "M3,1L3,1L4,0.75L5,1"],
      ["danger", "M0,1L0,1L1,0L2,1"],
    ]);
  });
});

let polls = 0;
/** @param {object} value */
const setSource = async (value) => {
  acceptData(
    {
      version: `metric-${++polls}`,
      sources: { orders: { contract: "metrics", revision: `rev-${polls}`, value } },
    },
    polls,
  );
  await notifyDataSubscribers();
  await afterDraw(() => {});
};
// The page's clock, moved to `now` as Leaf's tick moves it.
const tick = (serverClock) =>
  serverClock.tickClock((message) => {
    throw new Error(String(message));
  });

// A dashboard binds dozens of metrics to one source, and each poll replaces the whole
// value. Only the metrics whose reading changed draw again: here, the one figure each
// draw formats is the sign of it. A healthy poller of a steady system writes the same
// readings at each poll, at a new time, which starts the age again and draws no figure;
// readings rewritten with their old `at` are as old as it says, so their age climbs on.
effectTest(
  "a poll redraws only the metrics whose reading it changed, and a steady poll at a new time starts their age again",
  (t) =>
    Effect.gen(function* () {
      const serverClock = yield* ServerClock;
      adoptRegistry({
        ...monitoring,
        $modules: { "lf-metric": "widgets/lf-metric.js" },
      });
      const taken = Date.parse("2026-12-10T19:50:42Z");
      yield* TestClock.setTime(taken);
      tick(serverClock);
      const at = (seconds) => new Date(taken + seconds * 1000).toISOString();
      const metrics = { a: { value: 1 }, b: { value: 2 }, c: { value: 3 } };
      yield* Effect.promise(() => setSource({ at: at(0), metrics }));
      const host = document.createElement("div");
      document.body.append(host);
      const template = document.createElement("template");
      template.innerHTML =
        ["a", "b", "c"]
          .map((key) => `<lf-metric source="orders" key="${key}"></lf-metric>`)
          .join("") +
        '<lf-metric source="orders" view="age" warn="60" danger="300"></lf-metric>';
      const tree = mountTree(host, walkSource(template.content));
      t.after(() => {
        tree.close();
        host.remove();
      });
      const shown = () =>
        [...host.querySelectorAll("lf-metric > .lf-metric-value")].map(
          (node) => node.textContent,
        );
      const age = () => {
        const node = host.querySelector("lf-metric > lf-age");
        return [node?.getAttribute("datetime"), node?.getAttribute("data-lf-tone")];
      };
      yield* Effect.promise(() => afterDraw(() => {}));
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)));
      yield* Effect.promise(() => afterDraw(() => {}));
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
      // The poll's time moves, as a poller's does, and only `a`'s reading changes. No
      // write reaches the metrics bound to `b` and `c`.
      const writes = [];
      const watch = new MutationObserver((records) => writes.push(...records));
      for (const metric of [...host.querySelectorAll("lf-metric")].slice(1, 3))
        watch.observe(metric, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
      const changed = { ...metrics, a: { value: 10 } };
      yield* Effect.promise(() => setSource({ at: at(15), metrics: changed }));
      writes.push(...watch.takeRecords());
      watch.disconnect();
      assert.deepEqual(formatted, [10], "only the metric bound to `a` drew again");
      assert.deepEqual(
        writes.map(({ type, target, attributeName }) => [
          type,
          target.nodeName,
          attributeName,
        ]),
        [],
      );
      assert.deepEqual(shown(), expected);

      yield* TestClock.setTime(taken + 330_000);
      tick(serverClock);
      yield* Effect.promise(() => afterDraw(() => {}));
      assert.deepEqual(age(), [at(15), "danger"]);
      yield* Effect.promise(() => setSource({ at: at(15), metrics: changed }));
      assert.deepEqual(age(), [at(15), "danger"]);
      yield* Effect.promise(() => setSource({ at: at(330), metrics: changed }));
      assert.deepEqual(age(), [at(330), null]);
      assert.deepEqual(formatted, [10], "a steady poll draws no figure again");
    }),
  { layer: ServerClock.layer },
);

effectTest(
  "a value set on the source redraws each metric bound to a key it changes, and its age reddens as no other arrives",
  (t) =>
    Effect.gen(function* () {
      const serverClock = yield* ServerClock;
      adoptRegistry({
        ...monitoring,
        $modules: { "lf-metric": "widgets/lf-metric.js" },
      });
      const taken = Date.parse("2026-12-10T19:50:42Z");
      yield* TestClock.setTime(taken);
      tick(serverClock);
      yield* Effect.promise(() =>
        setSource({
          at: new Date(taken).toISOString(),
          metrics: { p95: { value: 2, unit: "s" } },
        }),
      );
      const host = document.createElement("div");
      document.body.append(host);
      const template = document.createElement("template");
      template.innerHTML =
        '<lf-metric source="orders" key="p95" warn="3"></lf-metric>' +
        '<lf-metric source="orders" key="p95" view="bar" max="5" warn="3"></lf-metric>' +
        '<lf-metric source="orders" view="age" warn="60" danger="300"></lf-metric>' +
        '<lf-metric source="orders" view="age"></lf-metric>';
      const tree = mountTree(host, walkSource(template.content));
      t.after(() => {
        tree.close();
        host.remove();
      });
      const drawn = () =>
        [...host.querySelectorAll("lf-metric > *")].map((node) => [
          node.localName === "lf-age"
            ? "age"
            : node.textContent || node.getAttribute("aria-label"),
          node.getAttribute("data-lf-tone"),
        ]);
      /** @param {number} seconds */
      const later = (seconds) =>
        Effect.gen(function* () {
          yield* TestClock.setTime(taken + seconds * 1000);
          tick(serverClock);
          yield* Effect.promise(() => afterDraw(() => {}));
        });
      yield* Effect.promise(() => afterDraw(() => {}));
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)));
      yield* Effect.promise(() => afterDraw(() => {}));
      assert.deepEqual(drawn(), [
        [`${whole(2)}\u00a0s`, null],
        [`p95: ${whole(2)}\u00a0s of ${whole(5)}\u00a0s`, null],
        ["age", null],
        ["age", null],
      ]);
      yield* Effect.promise(() =>
        setSource({
          at: new Date(taken).toISOString(),
          metrics: { p95: { value: 4, unit: "s" } },
        }),
      );
      assert.deepEqual(drawn().slice(0, 2), [
        [`${whole(4)}\u00a0s`, "warn"],
        [`p95: ${whole(4)}\u00a0s of ${whole(5)}\u00a0s`, "warn"],
      ]);
      // With no poll since, the age with thresholds turns amber, then red; the one
      // without stays as it was.
      yield* later(70);
      assert.deepEqual(drawn().slice(2), [
        ["age", "warn"],
        ["age", null],
      ]);
      yield* later(310);
      assert.deepEqual(drawn().slice(2), [
        ["age", "danger"],
        ["age", null],
      ]);
    }),
  { layer: ServerClock.layer },
);

// A source that fails reaches every metric bound to it: each reads `no data`, since an
// old figure would read as current, and stays drawn, and the user is told why once.
test("a failed source empties every metric bound to it, says why once, and draws them again once it recovers", async () => {
  const { errorsAtom } = await import("/runtime/transport/errors.js");
  const { readAtom } = await import("/runtime/base/state-atom.js");
  adoptRegistry({ ...monitoring, $modules: { "lf-metric": "widgets/lf-metric.js" } });
  const metrics = { a: { value: 1 }, b: { value: 2 } };
  await setSource({ at: "2026-12-10T19:50:42Z", metrics });
  const host = document.createElement("div");
  document.body.append(host);
  const template = document.createElement("template");
  template.innerHTML =
    '<lf-metric id="a" source="orders" key="a"></lf-metric>' +
    '<lf-metric id="b" source="orders" key="b"></lf-metric>' +
    '<lf-metric source="orders" view="age"></lf-metric>';
  const tree = mountTree(host, walkSource(template.content));
  const shown = () =>
    [...host.querySelectorAll("lf-metric > *")].map((node) =>
      node.localName === "lf-age" ? "age" : node.textContent,
    );
  const told = () =>
    readAtom(errorsAtom)
      .map(({ message }) => message)
      .filter((message) => message.includes("orders"));
  const fail = async (error) => {
    acceptData(
      {
        version: `metric-${++polls}`,
        sources: { orders: { contract: "metrics", revision: `rev-${polls}`, error } },
      },
      polls,
    );
    await notifyDataSubscribers();
    await afterDraw(() => {});
  };
  try {
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    await afterDraw(() => {});
    assert.deepEqual(shown(), [whole(1), whole(2), "age"]);
    const figure = host.querySelector("#a > *");

    await fail("feed offline");
    assert.deepEqual(shown(), ["no data", "no data", "no data"]);
    assert.equal(host.querySelectorAll(".lf-error").length, 0);
    assert.deepEqual(told(), ["data source orders: feed offline"]);
    assert.equal(host.querySelector("#a > *"), figure, "the metric stays drawn");

    await setSource({ at: "2026-12-10T19:50:52Z", metrics });
    assert.deepEqual(shown(), [whole(1), whole(2), "age"]);
    // The error clears once the registry lets go of the reason no input reads.
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(told(), []);
  } finally {
    tree.close();
    host.remove();
  }
});

test("a metric follows the widget its `for` names, each value it publishes", async () => {
  const Feed = Html.component({
    name: "lf-feed",
    props: Schema.Struct({ ...widgetProps, value: Schema.optional(Schema.Any) }),
    model: Schema.Null,
    message: Schema.Never,
    reads: {
      leaf: {
        provider: Leaf,
        optional: true,
        report: (_model, props) => ({
          outputs: { readings: props.value?.value ?? null },
        }),
      },
    },
  }).make({
    init: () => null,
    update: {},
    view: (h) => renderHost(h, (root) => root.children("feed")),
  });
  adoptRegistry({
    ...monitoring,
    "lf-feed": {
      inputs: { sent: { source: "source", contract: "metrics", property: "value" } },
      outputs: { readings: { contract: "metrics" } },
    },
    $modules: { "lf-metric": "widgets/lf-metric.js", "lf-feed": "widgets/lf-feed.js" },
  });
  defineTestWidget("lf-feed", Feed);
  const at = "2026-12-10T19:50:42Z";
  await setSource({ at, metrics: { a: { value: 1 } } });
  const host = document.createElement("div");
  document.body.append(host);
  const template = document.createElement("template");
  template.innerHTML =
    '<lf-metric for="feed" key="a"></lf-metric>' +
    '<lf-metric for="feed" view="age"></lf-metric>' +
    '<lf-feed id="feed" source="orders"></lf-feed>';
  const tree = mountTree(host, walkSource(template.content));
  const shown = () =>
    [...host.querySelectorAll("lf-metric > *")].map(
      (node) => node.getAttribute("datetime") ?? node.textContent,
    );
  const settled = async () => {
    await afterDraw(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    await afterDraw(() => {});
  };
  try {
    await settled();
    assert.deepEqual(shown(), [whole(1), at]);
    await setSource({ at: "2026-12-10T19:50:57Z", metrics: { a: { value: 2 } } });
    await settled();
    assert.deepEqual(shown(), [whole(2), "2026-12-10T19:50:57Z"]);
  } finally {
    tree.close();
    host.remove();
  }
});

// Version comparison keys a widget by its binding, the place its module selects
// included, so an element moved to another reading of the same source has changed.
test("comparing versions marks a metric whose key changed, as it marks one whose source did", async () => {
  const { paintedSource, changedSince } =
    await import("/runtime/features/version-comparison.js");
  adoptRegistry({ ...monitoring, $modules: { "lf-metric": "widgets/lf-metric.js" } });
  const painted = (attrs) => {
    const template = document.createElement("template");
    template.innerHTML = `<p>Write latency <lf-metric id="m" ${attrs}></lf-metric></p>`;
    return paintedSource(walkSource(template.content), new Map());
  };
  // The live element each compared block stands for, found by its id.
  const live = document.createElement("span");
  live.id = "m";
  document.body.replaceChildren(live);
  const changes = (before, after) =>
    changedSince(painted(before), painted(after), new Map()).changed.size;
  try {
    assert.equal(
      changes(
        'source="orders" key="checkout_write_p95"',
        'source="orders" key="checkout_write_p95"',
      ),
      0,
    );
    assert.equal(
      changes(
        'source="orders" key="checkout_write_p95"',
        'source="orders" key="checkout_write_p50"',
      ),
      1,
    );
    assert.equal(
      changes(
        'source="orders" key="checkout_write_p95"',
        'source="orders-replica" key="checkout_write_p95"',
      ),
      1,
    );
  } finally {
    live.remove();
  }
});
