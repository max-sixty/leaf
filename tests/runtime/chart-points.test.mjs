import assert from "node:assert/strict";
import test from "node:test";
import * as bundle from "../../packages/default/vendor/plot.esm.js";
import {
  cross,
  datumOf,
  datumPoint,
  nearest,
  readPoints,
  sayPoint,
  shapeOf,
} from "../../packages/default/widgets/chart-points.js";

const { Plot } = bundle;

// The points Plot draws for `marks`, as lf-chart reads them, beside the drawing.
/** @param {any} marks */
function reading(marks) {
  const points = readPoints(bundle, marks);
  return { points, marks: [marks, points.marks] };
}
// The points Plot draws for `options`, as lf-chart reads them, and the drawing.
/** @param {any} options */
function drawn(options) {
  const { points, marks } = reading(options.marks);
  const svg = Plot.plot({ width: 640, height: 400, ...options, marks });
  return { reading: points.done(), svg };
}
/** @param {any} options */
const read = (options) => drawn(options).reading;
/** @param {import("../../packages/default/widgets/chart-points.js").Point | null} point */
const said = (point) => (point ? sayPoint(point) : null);
// Every line a point says, in the order it says them.
/** @param {import("../../packages/default/widgets/chart-points.js").Point | null} point */
const lines = (point) => {
  const words = said(point);
  return words ? [words.name, ...words.detail] : null;
};

const HOURS = [
  { week: "w1", kind: "features", hours: 21 },
  { week: "w2", kind: "features", hours: 18 },
  { week: "w1", kind: "fixes", hours: 9 },
  { week: "w2", kind: "fixes", hours: 14 },
];

test("a point shows Plot's rows in their original order and format", () => {
  const stack = read({
    y: { label: "hours" },
    marks: [Plot.barY(HOURS, { x: "week", y: "hours", fill: "kind" })],
  });
  // A stacked segment measures its own share of the stack.
  assert.deepEqual(
    stack.series.map((run) => run.map(said)),
    [
      [
        { name: "features", detail: ["hours 21", "week w1"] },
        { name: "features", detail: ["hours 18", "week w2"] },
      ],
      [
        { name: "fixes", detail: ["hours 9", "week w1"] },
        { name: "fixes", detail: ["hours 14", "week w2"] },
      ],
    ],
  );

  const line = read({
    x: { type: "utc" },
    y: { label: "hours to first review" },
    marks: [
      Plot.lineY(
        [
          { week: "2026-05-04", team: "backend", hours: 31 },
          { week: "2026-05-11", team: "backend", hours: 26 },
          { week: "2026-06-01T14:00Z", team: "frontend", hours: 8412 },
        ],
        { x: "week", y: "hours", stroke: "team" },
      ),
    ],
  });
  assert.deepEqual(
    line.series.map((run) => run.map(said)),
    [
      [
        {
          name: "backend",
          detail: ["week 2026-05-04", "hours to first review 31"],
        },
        {
          name: "backend",
          detail: ["week 2026-05-11", "hours to first review 26"],
        },
      ],
      [
        {
          name: "frontend",
          detail: ["week 2026-06-01 14:00", "hours to first review 8,412"],
        },
      ],
    ],
  );

  // Horizontal bars step along y even when the tip leads with x.
  const rows = read({
    x: { label: "open issues" },
    marks: [Plot.barX([{ area: "billing", open: 19 }], { x: "open", y: "area" })],
  });
  assert.equal(rows.axis, "y");
  assert.deepEqual(said(rows.points[0] ?? null), {
    name: "open issues 19",
    detail: ["area billing"],
  });

  const titled = read({
    marks: [
      Plot.dot([{ x: 1, y: 2 }], {
        x: "x",
        y: "y",
        title: () => "Release w3\nshipped on time\nby Friday",
      }),
    ],
  });
  assert.deepEqual(said(titled.points[0] ?? null), {
    name: "Release w3",
    detail: ["shipped on time", "by Friday"],
  });
});

test("a value whose column a chart doesn't know is said without Plot's name for it", () => {
  const rows = [{ day: "Mon", queue: "sorting", team: "blue team", minutes: 8 }];
  /** @param {any} marks @param {any} [options] */
  const only = (marks, options) => lines(read({ ...options, marks }).points[0] ?? null);
  const hidden = { fy: { label: null }, color: { label: null } };
  assert.deepEqual(
    only([Plot.barX(rows, { x: "minutes", y: "day", fy: "queue" })], hidden),
    ["minutes 8", "day Mon", "sorting"],
  );
  assert.deepEqual(only([Plot.barX(rows, { x: "minutes", y: "day", fy: "queue" })]), [
    "minutes 8",
    "day Mon",
    "queue sorting",
  ]);
  // Values read by functions name no column. The axes keep the names readers know them
  // by, and a channel the author named keeps that name.
  const dot = Plot.dot(rows, {
    x: /** @param {any} d */ (d) => d.day,
    y: /** @param {any} d */ (d) => d.minutes,
    fx: /** @param {any} d */ (d) => d.queue,
    r: /** @param {any} d */ (d) => d.minutes,
    fill: /** @param {any} d */ (d) => d.team,
    channels: { note: /** @param {any} d */ (d) => d.team },
  });
  const [point] = read({ marks: [dot] }).points;
  assert.ok(point);
  assert.deepEqual([...(lines(point) ?? [])].sort(), [
    "8",
    "blue team",
    "note blue team",
    "sorting",
    "x Mon",
    "y 8",
  ]);
  assert.deepEqual(
    only([
      Plot.areaY(rows, {
        x: /** @param {any} d */ (d) => d.day,
        y: /** @param {any} d */ (d) => d.minutes,
      }),
    ]),
    ["x Mon", "y 8"],
  );
});

test("a chart's data marks say their values unless the author picks others", () => {
  const rows = [
    { x: 1, y: 2 },
    { x: 2, y: 3 },
  ];
  const drawn = read({
    marks: [
      Plot.lineY(rows, { x: "x", y: "y" }),
      Plot.ruleY([0]),
      Plot.text(rows, { x: "x", y: "y", text: "y" }),
    ],
  });
  // The line's points, and nothing of the rule or the labels.
  assert.deepEqual(
    drawn.points.map((point) => point.i),
    [0, 1],
  );
  // A dot drawn on the line's own rows adds no point.
  const marked = read({
    marks: [Plot.lineY(rows, { x: "x", y: "y" }), Plot.dot(rows, { x: "x", y: "y" })],
  });
  assert.equal(marked.points.length, 2);
  const picked = read({
    marks: [Plot.lineY(rows, { x: "x", y: "y" }), Plot.ruleY([0], { tip: true })],
  });
  assert.deepEqual(picked.points.map(said), [{ name: "y 0", detail: [] }]);
});

test("a title channel opts the chart in alongside tip, silencing marks with neither", () => {
  const rows = [
    { x: 1, y: 2, label: "Day 1" },
    { x: 2, y: 3, label: "Day 2" },
  ];
  const both = read({
    marks: [
      Plot.lineY(rows, { x: "x", y: "y", title: "label" }),
      Plot.dot([{ x: 1.5, y: 3 }], { x: "x", y: "y", tip: true, title: () => "Peak" }),
      Plot.dot([{ x: 3, y: 4 }], { x: "x", y: "y", title: null }),
    ],
  });
  assert.deepEqual(both.points.map(said), [
    { name: "Day 1", detail: [] },
    { name: "Day 2", detail: [] },
    { name: "Peak", detail: [] },
  ]);
  // Without its own `tip`, the titled line still picks along x while the dot reads both.
  assert.deepEqual(
    both.frames.map(({ kx, ky }) => [kx, ky]),
    [
      [1, 0.01],
      [1, 1],
    ],
  );
  // Setting title alone also turns the chart opt-in, so untitled area and dot marks stay
  // silent, and a titled rule still picks along y.
  const titleOnly = read({
    marks: [
      Plot.areaY(rows, { x: "x", y: "y" }),
      Plot.lineY(rows, { x: "x", y: "y", title: "label" }),
      Plot.dot([{ x: 3, y: 4 }], { x: "x", y: "y" }),
      Plot.ruleY([0], { title: () => "Target" }),
    ],
  });
  assert.deepEqual(
    titleOnly.points.map((point) => said(point)?.name),
    ["Day 1", "Day 2", "Target"],
  );
  assert.deepEqual([titleOnly.frames[1]?.kx, titleOnly.frames[1]?.ky], [0.01, 1]);
});

// Where Plot drew each circle of `svg`, its facet's offset included, and whether a
// reading's points stand there: within the half pixel Plot shifts a mark by for crisp
// edges, which its pointer doesn't count either.
/** @param {SVGSVGElement} svg */
const circles = (svg) =>
  [...svg.querySelectorAll("circle")].map((circle) => {
    let [x, y] = [Number(circle.getAttribute("cx")), Number(circle.getAttribute("cy"))];
    for (let at = circle.parentElement; at && at !== svg; at = at.parentElement) {
      const moved = /translate\(([-\d.]+),([-\d.]+)\)/.exec(
        at.getAttribute("transform") ?? "",
      );
      if (moved) ((x += Number(moved[1])), (y += Number(moved[2])));
    }
    return [x, y];
  });
/** @param {{reading: import("../../packages/default/widgets/chart-points.js").Reading, svg: SVGSVGElement}} drawing @param {string} [what] */
function standsWherePlotDraws({ reading, svg }, what) {
  const drawnAt = circles(svg);
  assert.equal(reading.points.length, drawnAt.length, what);
  for (const point of reading.points)
    assert.ok(
      drawnAt.some(
        ([x, y]) => Math.abs(x - point.x) <= 1 && Math.abs(y - point.y) <= 1,
      ),
      `${what}: nothing drawn at ${point.x}, ${point.y} of ${JSON.stringify(drawnAt)}`,
    );
}

test("horizontal axes default to 44px margin unless label is null, keeping explicit margins and labelOffset", () => {
  const dot = () => Plot.dotX([{ v: 1 }], { x: "v" });
  const margins = (/** @type {any} */ options) => {
    const f = drawn({ marks: [dot()], ...options }).reading.frames[0]?.frame;
    return [f?.marginTop, f?.marginBottom];
  };
  assert.deepEqual(margins({ x: { label: "Pct" } }), [0, 44]);
  assert.deepEqual(margins({}), [0, 44]);
  assert.deepEqual(margins({ x: { label: null } }), [0, 30]);
  assert.deepEqual(margins({ x: { axis: "both", label: "Pct" } }), [30, 44]);
  assert.deepEqual(margins({ x: { axis: "top", label: "Pct" } }), [44, 1]);
  assert.deepEqual(margins({ marginBottom: 25, x: { label: "Pct" } }), [0, 25]);
  assert.deepEqual(
    margins({ marks: [dot(), Plot.axisX({ marginBottom: 25 })] }),
    [0, 25],
  );
  assert.deepEqual(
    margins({
      fx: { label: "G" },
      marks: [Plot.dotX([{ g: "a", v: 1 }], { fx: "g", x: "v" })],
    }),
    [44, 44],
  );
  const { svg } = drawn({
    marks: [dot()],
    marginBottom: 55,
    x: { label: "Pct", labelOffset: 42 },
  });
  assert.match(
    svg.querySelector('[aria-label="x-axis label"]')?.getAttribute("transform") ?? "",
    /,42\.5\)$/,
  );
});

test("a chart refuses a column no row has, wherever Plot reads it, and draws every other", () => {
  const draw = (/** @type {any[]} */ ...marks) => Plot.plot({ marks });
  const bars = (/** @type {any} */ options) => Plot.barY(HOURS, options);
  const missing =
    /a mark reads "hour", a column no row has\. The rows have week, kind, hours/;
  for (const mark of [
    bars({ x: "week", y: "hour" }),
    bars({ fx: "hour", y: "hours" }),
    bars(Plot.groupX({ y: "sum" }, { x: "week", y: "hour" })),
    Plot.rectY(HOURS, Plot.binX({ y: "sum" }, { x: "hours", y: "hour" })),
  ])
    assert.throws(() => draw(mark), missing);

  const none = { filter: (/** @type {any} */ row) => row.hours > 99 };
  draw(bars(Plot.groupX({ y: "count" }, { x: "week", ...none })));
  draw(Plot.rectY(HOURS, Plot.binX({ y: "count" }, { x: "hours", ...none })));
  draw(bars(Plot.groupX({ y: "count" }, { x: "week", channels: { kind: "kind" } })));
  draw(Plot.barY([], { x: "week", y: "hour" }));
  draw(Plot.dot([{ week: 1 }, { week: 2, hour: null }], { x: "week", y: "hour" }));
  draw(Plot.dot([[1, 2]], { x: "0", y: "1" }));
  draw(Plot.barY(["ab", "c"], { y: "length" }));
  const geometry = { type: "Point", coordinates: [0, 0] };
  draw(
    Plot.dot([{ type: "Feature", properties: { hour: 1 }, geometry }], { x: "hour" }),
  );
});

test("each point stands where Plot draws it, in its facet, at its frame anchor and offset", () => {
  const anchored = drawn({ marks: [Plot.dotX([1, 2], { frameAnchor: "bottom" })] });
  standsWherePlotDraws(anchored, "a frame-anchored dot");
  assert.equal(anchored.reading.points[0]?.y, 356);
  const moved = drawn({
    marks: [Plot.dot([{ x: 5, y: 5 }], { x: "x", y: "y", dx: 70, dy: -20, r: 6 })],
  });
  standsWherePlotDraws(moved, "a dot moved by dx and dy");
  for (const facet of ["fx", "fy"])
    standsWherePlotDraws(
      drawn({
        marks: [
          Plot.dot(
            [
              { k: "a", x: 1, y: 2 },
              { k: "a", x: 2, y: 5 },
              { k: "b", x: 1, y: 3 },
              { k: "b", x: 3, y: 1 },
            ],
            { x: "x", y: "y", [facet]: "k" },
          ),
        ],
      }),
      facet,
    );
});

test("each mark reads along the axis its author's tip names, or the axis its points stand at", () => {
  const DAYS = ["2026-10-05", "2026-10-06", "2026-10-07"].map((day, n) => ({
    day: new Date(day),
    run: n + 1,
    seconds: [271, 288, 260][n],
  }));
  /** @param {any} mark */
  const weighs = (mark) =>
    read({ marks: [mark] }).frames.map(({ kx, ky, reach }) => [kx, ky, reach]);
  const along = { x: [[1, 0.01, 1600]], y: [[0.01, 1, 1600]], both: [[1, 1, 1600]] };
  // Without a tip: the axis a band or a time places the points at, x where neither
  // does, and both for a mark that draws each datum alone.
  assert.deepEqual(weighs(Plot.barY(HOURS, { x: "week", y: "hours" })), along.x);
  assert.deepEqual(weighs(Plot.barX(HOURS, { x: "hours", y: "week" })), along.y);
  // A bar's length is what it measures, so the parts of one stacked bar stand across it.
  const parts = [{ share: 70 }, { share: 30 }];
  assert.deepEqual(weighs(Plot.barX(parts, Plot.stackX({ x: "share" }))), along.y);
  assert.deepEqual(weighs(Plot.barY(parts, Plot.stackY({ y: "share" }))), along.x);
  assert.deepEqual(weighs(Plot.lineY(DAYS, { x: "run", y: "seconds" })), along.x);
  assert.deepEqual(weighs(Plot.lineX(DAYS, { x: "seconds", y: "day" })), along.y);
  assert.deepEqual(weighs(Plot.areaX(DAYS, { x: "seconds", y: "day" })), along.y);
  assert.deepEqual(weighs(Plot.dot(HOURS, { x: "hours", y: "hours" })), along.both);
  // A tip names its own.
  assert.deepEqual(
    weighs(Plot.lineY(HOURS, { x: "week", y: "hours", tip: "y" })),
    along.y,
  );
  assert.deepEqual(
    weighs(Plot.dot(HOURS, { x: "hours", y: "hours", tip: { maxRadius: 80 } })),
    [[1, 1, 6400]],
  );
  // Plot draws no tip of its own for them.
  const tipped = Plot.dot(HOURS, { x: "hours", y: "hours", tip: true });
  read({ marks: [tipped] });
  assert.ok(!tipped.tip);
});

test("one stacked bar picks the part at either end of it", () => {
  const parts = [
    { kind: "kept", share: 70 },
    { kind: "dropped", share: 30 },
  ];
  const across = read({
    height: 100,
    marks: [Plot.barX(parts, Plot.stackX({ x: "share", fill: "kind" }))],
  });
  const [kept, dropped] = across.points;
  assert.ok(kept && dropped);
  // Each end stands more than the pointer's 40px from its part's middle.
  assert.equal(nearest(across, 30, kept.y), kept);
  assert.equal(nearest(across, 600, dropped.y), dropped);
  const upright = read({
    width: 100,
    marks: [Plot.barY(parts, Plot.stackY({ y: "share", fill: "kind" }))],
  });
  const [bottom, top] = upright.points;
  assert.ok(bottom && top);
  assert.equal(nearest(upright, bottom.x, 360), bottom);
  assert.equal(nearest(upright, top.x, 30), top);
});

test("a line down a time axis picks the datum at the aim's height", () => {
  const rows = [10, 50, 12, 48].map((v, n) => ({ day: new Date(2026, 0, n + 1), v }));
  const drawing = read({ marks: [Plot.lineX(rows, { x: "v", y: "day" })] });
  const [first, , third] = drawing.points;
  assert.ok(first && third);
  // Nearer the first datum across, at the third's height.
  assert.equal(nearest(drawing, first.x + 3, third.y), third);
});

test("each mark picks by its own tip, and a pick of a point another stands on is the first's", () => {
  const rows = [
    { id: "a", x: 1, y: 1 },
    { id: "b", x: 9, y: 9 },
  ];
  /** @param {unknown} first @param {unknown} second */
  const twice = (first, second) =>
    read({
      marks: [
        Plot.dot(rows, { x: "x", y: "y", title: "id", tip: first }),
        Plot.dot(rows, { x: "x", y: "y", title: "id", tip: second }),
      ],
    });
  // The second mark reads along x only, so it picks far above the point, beyond the
  // first's reach.
  const along = twice(true, "x");
  const a = along.points[0];
  assert.ok(a);
  assert.equal(along.points.length, 2);
  assert.equal(nearest(along, a.x, a.y - 110), a);
  // Its reach is its own.
  const reach = twice({ maxRadius: 1 }, { maxRadius: 80 });
  const first = reach.points[0];
  assert.ok(first);
  assert.equal(nearest(reach, first.x + 20, first.y), first);

  // A tip's px picks each datum by its own value, wherever the datum stands.
  const picked = read({
    marks: [
      Plot.dot(
        [
          { id: "left", x: 2, y: 5, pickX: 8 },
          { id: "right", x: 8, y: 5, pickX: 2 },
        ],
        { x: "x", y: "y", title: "id", tip: { px: "pickX" } },
      ),
    ],
  });
  const [left, right] = picked.points;
  assert.ok(left && right);
  assert.equal(said(nearest(picked, left.x, left.y))?.name, "right");
  assert.equal(said(nearest(picked, right.x, right.y))?.name, "left");
  // A datum with no px is drawn, so the keys still reach it; only the pointer, as
  // Plot's, passes it by.
  const unpicked = read({
    marks: [
      Plot.dot(
        [
          { id: "a", x: 1, y: 1, p: 1 },
          { id: "b", x: 2, y: 2, p: null },
        ],
        { x: "x", y: "y", title: "id", tip: { px: "p" } },
      ),
    ],
  });
  const b = unpicked.points.find((point) => said(point)?.name === "b");
  assert.ok(b);
  assert.notEqual(nearest(unpicked, b.x, b.y), b);
});

test("a tip's format and a mark's own channels say what Plot's tip would", () => {
  const formatted = read({
    marks: [
      Plot.dot(
        [
          {
            when: new Date("2026-05-04T00:00Z"),
            share: 0.256,
            team: "backend",
            lead: "Ada",
          },
        ],
        {
          x: "when",
          y: "share",
          fill: "team",
          channels: { lead: "lead" },
          tip: {
            format: {
              x: "%b %Y",
              y: ".0%",
              fill: false,
              lead: (/** @type {string} */ name) => `led by ${name}`,
            },
          },
        },
      ),
    ],
  });
  assert.deepEqual(said(formatted.points[0] ?? null), {
    name: "when May 2026",
    detail: ["share 26%", "lead led by Ada"],
  });
  const added = read({
    marks: [
      Plot.dot([{ x: 1, y: 2, lead: "Ada", cost: 3 }], {
        x: "x",
        y: "y",
        channels: { lead: "lead", cost: "cost" },
      }),
    ],
  });
  assert.deepEqual(said(added.points[0] ?? null), {
    name: "lead Ada",
    detail: ["cost 3", "x 1", "y 2"],
  });
  // A symbol channel says the category it draws, and nothing where its values name
  // the symbols themselves, which Plot's tip leaves out (observablehq/plot#2237).
  const [kind, shape] = ["kind", "shape"].map((symbol) =>
    read({
      marks: [
        Plot.dot([{ x: 1, y: 2, kind: "fix", shape: "square" }], {
          x: "x",
          y: "y",
          symbol,
        }),
      ],
    }),
  );
  assert.deepEqual(said(kind.points[0] ?? null), {
    name: "x 1",
    detail: ["y 2", "fix"],
  });
  assert.deepEqual(said(shape.points[0] ?? null), { name: "x 1", detail: ["y 2"] });
  // A format given alone is the title's.
  const titled = read({
    marks: [
      Plot.dot([{ x: 1, y: 2, id: "w3" }], {
        x: "x",
        y: "y",
        title: "id",
        tip: { format: (/** @type {string} */ id) => `release ${id}` },
      }),
    ],
  });
  assert.equal(said(titled.points[0] ?? null)?.name, "release w3");
  // A format that gives a value nothing leaves its label alone, as Plot's tip does.
  for (const nothing of [null, undefined]) {
    const blank = read({
      marks: [
        Plot.dot([{ x: 1, y: 2 }], {
          x: "x",
          y: "y",
          tip: { format: { y: () => nothing } },
        }),
      ],
    });
    assert.deepEqual(said(blank.points[0] ?? null), { name: "y", detail: ["x 1"] });
  }
});

test("a facet's points are a series of their own", () => {
  const reading = read({
    marks: [
      Plot.lineY(
        [
          { k: "a", x: 1, y: 2 },
          { k: "a", x: 2, y: 4 },
          { k: "b", x: 1, y: 3 },
          { k: "b", x: 2, y: 1 },
        ],
        { x: "x", y: "y", fy: "k" },
      ),
    ],
  });
  assert.deepEqual(
    reading.series.map((run) => run.map(lines)),
    [
      [
        ["x 1", "y 2", "k a"],
        ["x 2", "y 4", "k a"],
      ],
      [
        ["x 1", "y 3", "k b"],
        ["x 2", "y 1", "k b"],
      ],
    ],
  );
  assert.deepEqual(lines(cross(reading, reading.series[0][0], 1)), [
    "x 1",
    "y 3",
    "k b",
  ]);
  // Side by side, a key crossing to the next facet keeps its place in the facet.
  const beside = read({
    marks: [
      Plot.lineY(
        [
          { k: "a", x: 1, y: 2 },
          { k: "a", x: 2, y: 4 },
          { k: "b", x: 1, y: 3 },
          { k: "b", x: 2, y: 1 },
        ],
        { x: "x", y: "y", fx: "k" },
      ),
    ],
  });
  const end = beside.series[0].at(-1);
  assert.deepEqual(lines(end), ["x 2", "y 4", "k a"]);
  assert.deepEqual(lines(cross(beside, end, 1)), ["x 2", "y 1", "k b"]);
});

test("points at one place that say different things are each read", () => {
  const reading = read({
    marks: [
      Plot.dot(
        [
          { x: 1, y: 2, said: "one" },
          { x: 1, y: 2, said: "two" },
        ],
        { x: "x", y: "y", title: "said" },
      ),
    ],
  });
  assert.deepEqual(
    reading.points.map((point) => said(point)?.name),
    ["one", "two"],
  );
});

test("a redraw finds the datum the reader was on, wherever the data moved it", () => {
  const rows = (/** @type {number[]} */ xs) => xs.map((x) => ({ x, y: x * 10 }));
  const before = read({ marks: [Plot.lineY(rows([1, 2, 3]), { x: "x", y: "y" })] });
  const on = before.points.find((point) => said(point)?.name === "x 2");
  assert.ok(on);
  const after = read({ marks: [Plot.lineY(rows([2, 3]), { x: "x", y: "y" })] });
  assert.deepEqual(said(datumPoint(after, datumOf(before, on))), {
    name: "x 2",
    detail: ["y 20"],
  });
  const gone = read({ marks: [Plot.lineY(rows([3]), { x: "x", y: "y" })] });
  assert.equal(datumPoint(gone, datumOf(before, on)), null);
  // Two readings at one place are two data across drawings too.
  const together = (/** @type {string} */ by) =>
    read({
      marks: [
        Plot.dot(
          [
            { x: 1, y: 2, said: "one", kind: "a" },
            { x: 1, y: 2, said: "two", kind: "b" },
          ],
          { x: "x", y: "y", [by]: by === "title" ? "said" : "kind" },
        ),
      ],
    });
  for (const by of ["title", "fill"]) {
    const drawing = together(by);
    const two = drawing.points[1];
    assert.ok(two);
    const found = datumPoint(together(by), datumOf(drawing, two));
    assert.deepEqual(said(found), said(two), by);
  }
});

test("a datum's name is one token of its values that finds it in the next drawing", () => {
  // A comment keeps it as the point's id, which an agent reads: the mark, then each
  // channel's value, a day as its date, and words with spaces and the token's own
  // separators written as a URI writes them.
  const line = read({
    x: { type: "utc" },
    marks: [
      Plot.lineY(
        [
          { week: "2026-05-04", team: "back end; ops", hours: 31 },
          { week: "2026-06-01T14:00Z", team: "back end; ops", hours: 26 },
        ],
        { x: "week", y: "hours", stroke: "team" },
      ),
    ],
  });
  const [day, moment] = line.points;
  assert.ok(day && moment);
  assert.equal(
    datumOf(line, day),
    "line;stroke=back%20end%3B%20ops;x=2026-05-04;z=back%20end%3B%20ops;y=hours",
  );
  assert.equal(datumOf(line, moment).split(";")[2], "x=2026-06-01T14:00:00Z");
  // Each series' points are found by where they stand, the series coming first.
  assert.equal(datumPoint(line, datumOf(line, moment)), moment);
  // A channel an author names with a space keeps the token one token.
  const named = read({
    marks: [
      Plot.dot([{ x: 1, y: 2, m: 3 }], {
        x: "x",
        y: "y",
        channels: { "body mass": "m" },
      }),
    ],
  });
  const [heavy] = named.points;
  assert.ok(heavy);
  assert.equal(datumOf(named, heavy), "0;body%20mass=3;x=1;y=2");
  assert.equal(datumPoint(named, datumOf(named, heavy)), heavy);
  const bins = read({
    marks: [
      Plot.rectY(
        [1, 2, 12, 13, 14].map((v) => ({ v })),
        Plot.binX({ y: "count" }, { x: "v", thresholds: [0, 10, 20] }),
      ),
    ],
  });
  assert.deepEqual(
    bins.points.map((point) => datumOf(bins, point)),
    ["0;x1=0;y1=0;x2=10;y2=2", "0;x1=10;y1=0;x2=20;y2=3"],
  );
  // A token that names no datum the drawing holds, or holds more than it names, finds
  // nothing.
  const [first] = bins.points;
  assert.ok(first);
  assert.equal(datumPoint(bins, datumOf(bins, first)), first);
  assert.equal(datumPoint(bins, "0;x1=0;y1=0;x2=10"), null);
  assert.equal(datumPoint(bins, "1;x1=0;y1=0;x2=10;y2=2"), null);
  assert.equal(datumPoint(bins, `${datumOf(bins, first)};z=1`), null);
});

test("a point goes by where it stands while its number changes, and by all its values where that names two", () => {
  // The point of `after` that a comment on the last point of `before` stands on.
  /** @param {any} before @param {any} after */
  const moved = (before, after) => {
    const from = read({ marks: before });
    const found = datumPoint(read({ marks: after }), datumOf(from, from.points.at(-1)));
    return found && [found.drawn.mark, found.i];
  };
  const [mon, wed, more] = [
    { day: "Mon", n: 3, goal: 5 },
    { day: "Wed", n: 25.8, goal: 30 },
    { day: "Wed", n: 26.4, goal: 30 },
  ];
  /** @param {any[]} rows @param {any} [y] */
  const bars = (rows, y = "n") => Plot.barY(rows, { x: "day", y });
  assert.deepEqual(moved([bars([mon, wed])], [bars([more, mon])]), ["bar", 0]);
  assert.equal(moved([bars([mon, wed])], [bars([mon])]), null);
  assert.equal(moved([bars([mon, wed])], [bars([mon, wed], "goal")]), null);
  /** @param {any[]} rows @param {any} x */
  const dots = (rows, x) => Plot.dot(rows, { x, y: "n" });
  assert.equal(moved([dots([mon, wed], "goal")], [dots([mon, more], "goal")]), null);
  // Of two on Wednesday, one that leaves never hands its comment to the other.
  assert.equal(moved([dots([more, wed], "day")], [dots([more], "day")]), null);
  assert.deepEqual(moved([dots([more, wed], "day")], [dots([wed], "day")]), ["dot", 0]);
  // Nor does one mark's point to another mark's, where only their colors differ.
  /** @param {any[]} rows @param {string} stroke */
  const line = (rows, stroke) => Plot.lineY(rows, { x: "day", y: "n", stroke });
  const [red, blue] = [line([mon], "red"), line([mon], "blue")];
  assert.equal(
    moved([blue, line([mon, wed], "red")], [line([mon, wed], "blue"), red]),
    null,
  );
  assert.equal(
    moved([line([mon, wed], "red")], [red, line([mon, more], "blue")]),
    null,
  );
});

test("a bar, a bin and a cell are the shape Plot drew for them, and a dot or vertex none", () => {
  // The shape a comment's mark and Leaf's aim stand on (lf-chart.js), insets and all.
  /** @param {any} marks @param {string} drawnAs */
  const shapes = (marks, drawnAs) => {
    const { reading, svg } = drawn({ marks: [marks] });
    const shown = [...svg.querySelectorAll(`[aria-label="${drawnAs}"] > *`)];
    return { found: reading.points.map((point) => shapeOf(reading, point)), shown };
  };
  const binned = shapes(
    Plot.rectY(
      [1, 2, 12, 13, 14, 25].map((v) => ({ v })),
      Plot.binX({ y: "count" }, { x: "v", thresholds: [0, 10, 20, 30], inset: 8 }),
    ),
    "rect",
  );
  assert.equal(binned.shown.length, 3);
  assert.deepEqual(binned.found, binned.shown);
  // A bar on no categorical axis, which spans the frame.
  const spanning = shapes(Plot.barX([{ v: 2 }, { v: 5 }], { x: "v" }), "bar");
  assert.deepEqual(spanning.found, spanning.shown);
  const cells = shapes(
    Plot.cell(
      [
        { a: "p", b: "q" },
        { a: "r", b: "s" },
      ],
      { x: "a", y: "b" },
    ),
    "cell",
  );
  assert.deepEqual(cells.found, cells.shown);
  // A dot on two categorical axes, and a line's vertex, are no box.
  const dots = shapes(
    Plot.dot(
      [
        { a: "p", b: "q" },
        { a: "r", b: "s" },
      ],
      { x: "a", y: "b" },
    ),
    "dot",
  );
  assert.deepEqual(dots.found, [null, null]);
  const line = shapes(Plot.lineY([1, 3, 2]), "line");
  assert.deepEqual(line.found, [null, null, null]);
});

const BARS = [
  { k: "a", v: 1 },
  { k: "b", v: 3 },
];
// The shape each point of a bar chart is, and the shapes of `kind` the bars drew.
/** @param {any} options @param {string} [kind] */
const barShapes = (options, kind = "rect") => {
  const { reading, svg } = drawn(options);
  const shown = [...svg.querySelectorAll(`[aria-label="bar"] ${kind}`)];
  return { reading, svg, found: reading.points.map((p) => shapeOf(reading, p)), shown };
};

test("a mark repeated in each facet is, in the second, the shape drawn there", () => {
  const repeated = barShapes({
    facet: { data: [{ g: "A" }, { g: "B" }], x: "g" },
    marks: [Plot.barY(BARS, { x: "k", y: "v", facet: false })],
  });
  assert.equal(repeated.shown.length, 4);
  assert.deepEqual(repeated.found, repeated.shown);
});

test("a datum's shape is the one Plot bound it to, in whatever order it drew them", () => {
  const reversed = barShapes({
    marks: [
      Plot.barY(BARS, {
        x: "k",
        y: "v",
        render: (
          /** @type {any[]} */ index,
          ...[scales, values, size, context, next]
        ) => next([...index].reverse(), scales, values, size, context),
      }),
    ],
  });
  assert.deepEqual(reversed.found, [...reversed.shown].reverse());
});

test("a linked bar, a clipped one and one with rounded corners are their shapes", () => {
  // Plot wraps a linked bar in a link and a clipped mark's group in another, and
  // draws a bar with rounded corners as a path.
  const linked = barShapes({
    marks: [
      Plot.barY(BARS, { x: "k", y: "v", href: (/** @type {any} */ d) => `#${d.k}` }),
    ],
  });
  assert.equal(linked.shown[0]?.parentElement?.localName, "a");
  assert.deepEqual(linked.found, linked.shown);
  const clipped = barShapes({
    marks: [Plot.barY(BARS, { x: "k", y: "v", clip: true })],
  });
  assert.deepEqual(clipped.found, clipped.shown);
  const rounded = barShapes(
    { marks: [Plot.barY(BARS, { x: "k", y: "v", r: 4 })] },
    "path",
  );
  assert.equal(rounded.shown.length, 2);
  assert.deepEqual(rounded.found, rounded.shown);
});

test("a mark a render transform draws again is no shape the drawing no longer holds", () => {
  // As Plot's pointer does, the transform replaces what it drew first, and the chart,
  // unable to say which shape is now the datum's, names none.
  /** @type {() => void} */
  let redraw = () => {};
  const redrawn = barShapes({
    marks: [
      Plot.barY(BARS, {
        x: "k",
        y: "v",
        render(/** @type {any} */ index, ...[scales, values, size, context, next]) {
          const drawing = next(index, scales, values, size, context);
          redraw = () =>
            drawing.replaceWith(next(index, scales, values, size, context));
          return drawing;
        },
      }),
    ],
  });
  assert.deepEqual(redrawn.found, redrawn.shown);
  redraw();
  assert.equal(redrawn.svg.querySelectorAll('[aria-label="bar"] rect').length, 2);
  assert.deepEqual(
    redrawn.reading.points.map((p) => shapeOf(redrawn.reading, p)),
    [null, null],
  );
});

test("a mark whose shapes a transform joins to other data is read again", () => {
  // As a d3 update join does, the transform binds the shapes it drew to the index
  // reversed, keeping each node.
  /** @type {() => void} */
  let rejoin = () => {};
  const rejoined = barShapes({
    marks: [
      Plot.barY(BARS, {
        x: "k",
        y: "v",
        render(/** @type {any} */ index, ...[scales, values, size, context, next]) {
          const drawing = next(index, scales, values, size, context);
          rejoin = () =>
            drawing.querySelectorAll("rect").forEach((/** @type {any} */ shape, n) => {
              shape.__data__ = index[index.length - 1 - n];
            });
          return drawing;
        },
      }),
    ],
  });
  assert.deepEqual(rejoined.found, rejoined.shown);
  rejoin();
  assert.deepEqual(
    rejoined.reading.points.map((p) => shapeOf(rejoined.reading, p)),
    [...rejoined.shown].reverse(),
  );
});

test("a mark drawn in facets Plot doesn't number names no shape in them", () => {
  // Plot numbers each facet it draws a mark in (`index.fi`), which its types don't
  // declare. Were it to stop, every facet would read as one, and the chart rings each
  // point rather than mark another facet's shape.
  const bar = Plot.barY(BARS, { x: "k", y: "v", facet: false });
  const points = readPoints(bundle, [bar]);
  for (const mark of [bar, ...points.marks]) {
    const render = mark.render;
    mark.render = function (/** @type {any} */ index, /** @type {any[]} */ ...rest) {
      const unnumbered =
        index && Object.assign([...index], { fx: index.fx, fy: index.fy });
      return render.call(this, unnumbered, ...rest);
    };
  }
  Plot.plot({
    width: 640,
    height: 400,
    facet: { data: [{ g: "A" }, { g: "B" }], x: "g" },
    marks: [[bar], points.marks],
  });
  const reading = points.done();
  assert.equal(reading.points.length, 4);
  assert.deepEqual(
    reading.points.map((p) => shapeOf(reading, p)),
    [null, null, null, null],
  );
});

test("crossing series lands at the nearest position along the plot's axis", () => {
  const reading = read({
    marks: [Plot.barY(HOURS, { x: "week", y: "hours", fill: "kind" })],
  });
  const from = reading.series[0][1];
  const across = cross(reading, from, 1);
  assert.deepEqual(lines(across), ["fixes", "hours 14", "week w2"]);
  assert.equal(cross(reading, across, 0), from);
});

test("a point leaves out how its mark is painted unless a column says it", () => {
  const painted = (/** @type {any} */ size) =>
    lines(
      read({
        marks: [
          Plot.text([{ ...HOURS[0], size: 12 }], {
            x: "week",
            y: "hours",
            text: "kind",
            fontSize: size,
            rotate: () => 30,
            tip: true,
          }),
        ],
      }).points[0] ?? null,
    );
  assert.deepEqual(
    painted(() => 12),
    ["week w1", "hours 21", "kind features"],
  );
  assert.deepEqual(painted("size"), [
    "week w1",
    "hours 21",
    "size 12",
    "kind features",
  ]);
});

test("an interval reads dates written as strings, as a scale does, and refuses a string that is no date", () => {
  /** @param {any[]} days @param {any} [x] */
  const bars = (days, x = "day") => {
    const { points } = read({
      x: { type: "utc" },
      marks: [Plot.rectY(days, { x, y: "n", interval: "week" })],
    });
    return points.map(({ x, y }) => [x, y]);
  };
  const days = [
    { day: "2026-03-02", n: 3 },
    { day: "2026-03-11", n: 5 },
  ];
  const asDates = bars(days, (/** @type {any} */ d) => new Date(d.day));
  assert.equal(asDates.length, 2);
  assert.deepEqual(bars(days), asDates);

  const scaled = (/** @type {any} */ x) =>
    Plot.plot({
      x: { interval: "day" },
      marks: [Plot.barY([{ ...days[0], x }], { x: "x", y: "n" })],
    }).scale("x")?.domain;
  assert.deepEqual(scaled("2026-03-02"), scaled(new Date("2026-03-02")));
  assert.throws(
    () => bars([{ day: "week 9", n: 3 }]),
    /an interval reads "week 9", which is not a date/,
  );

  // A row with no date is left out, and the others stay where they were.
  for (const mark of [Plot.rectY, Plot.dotY]) {
    const drawnFrom = (/** @type {any[]} */ rows) =>
      read({
        x: { type: "utc" },
        marks: [mark(rows, { x: "day", y: "n", interval: "week" })],
      }).points.map(({ i, x, y }) => [i, x, y]);
    for (const day of [null, undefined, NaN])
      assert.deepEqual(drawnFrom([...days, { day, n: 3 }]), drawnFrom(days));
  }

  // An interval of the author's own gets the value as written.
  const own = {
    floor: (/** @type {any} */ day) => new Date(day.trim()),
    offset: (/** @type {Date} */ day) => new Date(+day + 864e5),
  };
  const byOwn = (/** @type {any[]} */ rows, /** @type {any} */ interval) =>
    read({ marks: [Plot.rectY(rows, { x: "day", y: "n", interval })] }).points.length;
  assert.equal(byOwn(days, own), 2);
  assert.throws(
    () => byOwn(days, { ...own, floor: (/** @type {any} */ day) => new Date(+day) }),
    /an interval reads "2026-03-02", a string where it takes a date/,
  );
  Plot.plot({
    marks: [Plot.rectY([{ week: "2", n: 3 }], { x: "week", y: "n", interval: 1 })],
  });
});

// Plot sorts an axis of names by spelling, which stands April before January and draws
// a line through the months doubling back (build/vendor.ts, `plot`).
test("names stand along an axis in the order the data gives them", () => {
  /** @param {any[]} values @param {string} scale */
  const domain = (values, scale) =>
    /** @type {any} */ (
      drawn({
        marks: [
          Plot.dot(
            values.map((name, count) => ({ name, count })),
            { x: scale === "x" ? "name" : "count", fill: "name", y: "count" },
          ),
        ],
        x: scale === "x" ? { type: "point" } : {},
        color: { type: "categorical" },
      }).svg
    ).scale(scale).domain;
  assert.deepEqual(domain(["Jan", "Feb", "Apr", "Jan"], "x"), ["Jan", "Feb", "Apr"]);
  assert.deepEqual(domain(["Under 18", "18–64", "65+"], "x"), [
    "Under 18",
    "18–64",
    "65+",
  ]);
  // Numbers and dates have an order of their own, however the rows run.
  assert.deepEqual(domain(["2015", "2016", "2014"], "x"), ["2014", "2015", "2016"]);
  assert.deepEqual(domain([2015, 2016, 2014], "x"), [2014, 2015, 2016]);
  assert.deepEqual(domain(["2015-02", "2014-11"], "x"), ["2014-11", "2015-02"]);
  // A name keeps one color across a page's charts, whatever order each lists it in.
  assert.deepEqual(domain(["dogs", "cats"], "color"), ["cats", "dogs"]);
});

// A row with no name still has its place: a bar the chart left out would go unsaid.
test("rows with no name stand after the names", () => {
  for (const missing of [null, undefined, NaN]) {
    const rows = [
      { name: missing, n: 2 },
      { name: "b", n: 1 },
      { name: "a", n: 3 },
    ];
    /** @type {[string, any][]} */
    const charts = [
      ["x", Plot.barY(rows, { x: "name", y: "n" })],
      ["y", Plot.barX(rows, { y: "name", x: "n" })],
      ["fx", Plot.barY(rows, { fx: "name", y: "n" })],
      ["fy", Plot.barX(rows, { fy: "name", x: "n" })],
    ];
    for (const [scale, mark] of charts) {
      const svg = /** @type {any} */ (drawn({ marks: [mark] }).svg);
      assert.deepEqual(svg.scale(scale).domain, ["b", "a", missing], scale);
      assert.equal(svg.querySelectorAll("[aria-label=bar] rect").length, 3, scale);
    }
  }
});

// Charts Plot's own pointer reads too, once each mark's tip reads as lf-chart reads the
// mark: `tip`, where the author names none, is the axis its points stand along or its
// frame anchor, which Plot's own tip leaves at the frame's middle. Each datum's title
// names it, so both readings name one datum.
const xy = { x: "x", y: "y", title: "id" };
const at = (/** @type {string} */ k, /** @type {number[][]} */ ...places) =>
  places.map(([x, y]) => ({ id: `${k}${x}`, k, x, y }));
const FACETED = [
  ...at("a", [0, 0], [2, 2], [4, 0], [6, 2], [8, 0]),
  ...at("b", [1.1, 8], [3.1, 6], [5.1, 4], [7.1, 2], [9.1, 0]),
];
const TWICE = at("t", [1, 3], [4, 2], [6, 8], [9, 7]);
// Stacks of different heights, so that no aim below stands near halfway between two
// segments' middles.
const STACK = ["a", "b", "c"].flatMap((k, n) => [
  { id: `${k}1`, k, s: "one", v: 2 + 2 * n },
  { id: `${k}2`, k, s: "two", v: 6 - n },
]);
/** @type {Record<string, {tip?: any, marks: (tip?: any) => any[], [option: string]: any}>} */
const POINTED = {
  "in facets": {
    marks: () => [Plot.dot(FACETED, { ...xy, fy: "k", tip: "x" })],
  },
  "at a frame anchor": {
    tip: { frameAnchor: "bottom" },
    marks: (tip) => [
      Plot.dotX(at("n", [1], [2], [4], [7]), {
        x: "x",
        frameAnchor: "bottom",
        title: "id",
        tip,
      }),
    ],
  },
  "along y": {
    marks: () => [Plot.dot(at("d", [0, 0], [10, 10]), { ...xy, tip: "y" })],
  },
  "along a bar chart": {
    tip: "x",
    marks: (tip) => [
      Plot.barY(at("b", [0, 3], [1, 9], [2, 4], [3, 12], [4, 7]), {
        ...xy,
        tip,
      }),
    ],
  },
  "of two marks": {
    marks: () => [
      Plot.lineY(at("l", [0, 0], [1, 2], [2, 4], [3, 1], [4, 3], [5, 0]), {
        ...xy,
        tip: "x",
      }),
      Plot.dot(at("d", [0.5, 0.5], [2.5, 2.5], [4.5, 4.5]), {
        ...xy,
        tip: "xy",
      }),
    ],
  },
  "drawn twice, along x too": {
    marks: () => [true, "x"].map((tip) => Plot.dot(TWICE, { ...xy, tip })),
  },
  "drawn twice, with two reaches": {
    marks: () =>
      [1, 75].map((maxRadius) => Plot.dot(TWICE, { ...xy, tip: { maxRadius } })),
  },
  "by its tip's px": {
    y: { domain: [0, 10] },
    marks: () => [
      Plot.dot(
        [
          { id: "left", x: 2, y: 5, pick: 8 },
          { id: "right", x: 8, y: 5, pick: 2 },
        ],
        { ...xy, tip: { px: "pick" } },
      ),
    ],
  },
  "by a px its scale transforms": {
    x: { percent: true, domain: [0, 100] },
    marks: () => [
      Plot.dot(
        [
          { id: "low", x: 0.2, y: 1, pick: 0.8 },
          { id: "high", x: 0.8, y: 2, pick: 0.2 },
        ],
        { ...xy, tip: { px: "pick" } },
      ),
    ],
  },
  "in a stack": {
    marks: () => [
      Plot.barY(STACK, { x: "k", y: "v", fill: "s", title: "id", tip: "x" }),
    ],
  },
  "in its tip's format": {
    marks: () => [
      Plot.dot(
        [
          { x: 2, y: 3, c: "red", u: "https://a.example/one" },
          { x: 7, y: 8, c: "blue", u: "https://a.example/two" },
        ],
        {
          x: "x",
          y: "y",
          fill: "c",
          href: "u",
          tip: { format: { fill: true, href: true, y: ".1f", x: false } },
        },
      ),
    ],
  },
  "with one label for two channels": {
    marks: () => [
      Plot.dot(
        [
          { a: 1, b: 2 },
          { a: 6, b: 8 },
        ],
        { x: "a", y: "b", fill: "a", tip: true },
      ),
    ],
  },
  "with a value its format blanks": {
    marks: () => [
      Plot.dot(at("d", [1, 2], [6, 8]), {
        x: "x",
        y: "y",
        tip: { format: { y: () => null } },
      }),
    ],
  },
  "with two channels of equal values": {
    color: { label: "Team" },
    marks: () => [
      Plot.dot(
        [
          { district: "A", team: "A", sales: 2 },
          { district: "B", team: "C", sales: 5 },
        ],
        { x: "district", y: "sales", fill: "team", tip: true },
      ),
    ],
  },
};

/** Where each tip Plot shows in `svg` points, and its lines. @param {SVGSVGElement} svg */
const tips = (svg) =>
  [...svg.querySelectorAll("[aria-label=tip] path")].map((path) => {
    const tip = /** @type {Element} */ (path.parentElement);
    let [x, y] = [0, 0];
    for (let up = tip; up !== svg; up = /** @type {Element} */ (up.parentElement)) {
      const moved = /translate\(([-\d.]+),([-\d.]+)\)/.exec(
        up.getAttribute("transform") ?? "",
      );
      if (moved) ((x += Number(moved[1])), (y += Number(moved[2])));
    }
    // A row is its label in bold, its value and, for a color, a swatch in a tspan of its
    // own; Plot keeps a value it cut short whole in a title.
    const lines = [...tip.querySelectorAll("text > tspan")].map((line) =>
      [
        line.querySelector("tspan[font-weight=bold]")?.textContent,
        line.querySelector("title")?.textContent ??
          [...line.childNodes]
            .filter((node) => node.nodeType === Node.TEXT_NODE)
            .map((node) => node.textContent)
            .join(""),
      ]
        .map((text) => text?.replaceAll("\u200b", "").trim())
        .filter(Boolean)
        .join(" "),
    );
    return { x, y, lines };
  });

for (const [name, { tip, marks, ...options }] of Object.entries(POINTED))
  test(`a chart reads the point Plot's own pointer picks: ${name}`, async () => {
    const [width, height] = [640, 200];
    const { reading: ours } = drawn({
      ...options,
      width,
      height,
      marks: marks(),
    });
    const svg = Plot.plot({ ...options, width, height, marks: marks(tip) });
    document.body.append(svg);
    // happy-dom lays nothing out, so the drawing stands at the window's corner.
    Object.assign(svg, { createSVGPoint: null, clientLeft: 0, clientTop: 0 });
    let picks = 0;
    for (let n = 1; n < 11; n += 1)
      for (let m = 1; m < 7; m += 1) {
        const [x, y] = [(width * n) / 11, (height * m) / 7];
        svg.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y }));
        // Plot settles which facet's pick stands in the next frame.
        await new Promise((done) => requestAnimationFrame(done));
        const away = (/** @type {{x: number, y: number}} */ to) =>
          Math.hypot(to.x - x, to.y - y);
        const [theirs = null] = tips(svg).sort((a, b) => away(a) - away(b));
        const mine = nearest(ours, x, y);
        const where = `${x}, ${y}`;
        assert.deepEqual(lines(mine), theirs && theirs.lines, where);
        if (!mine || !theirs) continue;
        picks += 1;
        // Plot rounds its tip's anchor to a whole pixel and shifts it half of one.
        assert.ok(Math.abs(mine.x - theirs.x) <= 1.5, where);
        assert.ok(Math.abs(mine.y - theirs.y) <= 1.5, where);
      }
    assert.ok(picks > 0);
    svg.remove();
  });
