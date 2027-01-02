/* The map: Boston, each person's reach, and where the two meet, on one canvas.
 *
 * The widget writes what to draw on the map's box as JSON (`data-scene`), and this draws
 * it: the reach of each limit cut from its grid of minutes (reach.js), the water over it,
 * so that a shore is sharp, then the streets, the lines and the names. The apartments are
 * the widget's own buttons over the canvas. They take their places from three properties
 * set here (`--k`, `--tx`, `--ty`), so that moving the map redraws no button.
 *
 * A press moves the map, except on the edge of someone's reach, where it takes hold of
 * that limit: the limit becomes the minutes from wherever the pointer is. */
import { setAttrIfChanged } from "/runtime/lib/dom-diff.js";
import {
  cancelRender,
  nextFrame,
  nextRender,
  sizeObserver,
} from "/runtime/lib/frame-pass.js";
import city from "./city.js";
import { fieldTo, GRID, journey, minutesFrom, placeAt } from "./reach.js";
import { contours } from "./vendor/d3-contour.js";

const [W, H] = city.size;
const NEAREST = 2.2; // pixels a unit of 5 m, at the closest
const PATHS = {
  water: new Path2D(city.water),
  parks: new Path2D(city.parks),
  airfield: new Path2D(city.airfield),
  major: new Path2D(city.roads.major),
  primary: new Path2D(city.roads.primary),
  secondary: new Path2D(city.roads.secondary),
  lines: Object.fromEntries(
    Object.entries(city.lines).map(([line, path]) => [line, new Path2D(path)]),
  ),
};

// The track as short straight pieces, for keeping names off it.
const RAILS = Object.values(city.lines).flatMap((path) =>
  path.split("M").flatMap((part) => {
    const numbers = part.match(/-?\d+/g)?.map(Number) ?? [];
    let [x, y] = numbers;
    const pieces = [];
    for (let i = 2; i < numbers.length; i += 2) {
      const from = [x, y];
      x += numbers[i];
      y += numbers[i + 1];
      pieces.push([...from, x, y]);
    }
    return pieces;
  }),
);
// Whether a straight piece passes through a box: it is cut back to each side in turn.
const passes = ([x0, y0, x1, y1], [left, top, right, bottom]) => {
  if (Math.max(x0, x1) < left || Math.min(x0, x1) > right) return false;
  if (Math.max(y0, y1) < top || Math.min(y0, y1) > bottom) return false;
  let from = 0;
  let to = 1;
  for (const [step, room] of [
    [x0 - x1, x0 - left],
    [x1 - x0, right - x0],
    [y0 - y1, y0 - top],
    [y1 - y0, bottom - y0],
  ]) {
    if (!step && room < 0) return false;
    if (step < 0) from = Math.max(from, room / step);
    else if (step) to = Math.min(to, room / step);
  }
  return from <= to;
};

// Names by how early they show: 0 always, 1 from the opening view, 2 closer in.
const NAMES = [
  ["Cambridge", 42.3728, -71.1068, 0],
  ["Somerville", 42.392, -71.0985, 0],
  ["Medford", 42.4168, -71.108, 0],
  ["Brookline", 42.3335, -71.126, 0],
  ["South Boston", 42.3345, -71.0445, 0],
  ["Dorchester", 42.3085, -71.0635, 0],
  ["Charlestown", 42.3778, -71.0655, 1],
  ["East Boston", 42.3742, -71.0335, 1],
  ["Roxbury", 42.3265, -71.0855, 0],
  ["Allston", 42.3565, -71.1335, 1],
  ["Jamaica Plain", 42.3085, -71.1185, 0],
  ["Brighton", 42.3495, -71.1525, 1],
  ["Back Bay", 42.3512, -71.0805, 1],
  ["South End", 42.3412, -71.0725, 1],
  ["Beacon Hill", 42.3585, -71.0675, 2],
  ["North End", 42.365, -71.0545, 2],
  ["Fenway", 42.343, -71.098, 1],
  ["Everett", 42.4085, -71.0545, 0],
  ["Chelsea", 42.39, -71.0302, 0],
  ["Arlington", 42.4125, -71.151, 0],
  ["Watertown", 42.3705, -71.172, 0],
  ["Revere", 42.4085, -71.0125, 0],
  ["Logan", 42.3655, -71.0125, 0],
  ["Cambridgeport", 42.3585, -71.1085, 2],
  ["Inman Square", 42.3737, -71.1005, 2],
  ["Union Square", 42.3797, -71.0953, 2],
  ["East Cambridge", 42.3708, -71.0815, 2],
  ["Huron Village", 42.3815, -71.139, 1],
  ["Winter Hill", 42.3955, -71.0935, 2],
  ["Savin Hill", 42.3105, -71.0535, 1],
  ["Mission Hill", 42.3315, -71.101, 1],
];
const WATERS = [
  ["Boston Harbor", 42.3575, -71.0375, -52, 0],
  ["Charles River", 42.3565, -71.0895, -14, 0],
  ["Mystic River", 42.3878, -71.0655, 0, 0],
  ["Dorchester Bay", 42.321, -71.024, 0, 0],
  ["Fresh Pond", 42.3845, -71.1515, 0, 0],
  ["Jamaica Pond", 42.3165, -71.1212, 0, 1],
];
// Where each line says its name, beside its track.
const LINE_NAMES = [
  ["Red Line", 42.3795, -71.1192, -1],
  ["Red Line", 42.336, -71.0575, 1],
  ["Orange Line", 42.3385, -71.0815, 1],
  ["Orange Line", 42.3895, -71.0772, 1],
  ["Green Line B", 42.351, -71.119, 1],
  ["Green Line D", 42.336, -71.112, 1],
  ["Green Line E", 42.3935, -71.1062, 1],
  ["Blue Line", 42.3805, -71.0215, 1],
  ["Silver Line", 42.3525, -71.0255, 1],
];

const COLORS = [
  "land",
  "water",
  "park",
  "field",
  "road",
  "lit",
  "rail",
  "case",
  "a",
  "b",
  "both",
  "a-ink",
  "b-ink",
  "ink",
  "name",
  "water-name",
];

const cutter = contours().size([GRID.cols, GRID.rows]).smooth(true);
const cuts = new WeakMap();
/* The reach of a limit as a path, in the map's units. */
function reachOf(field, limit) {
  if (!cuts.has(field)) cuts.set(field, new Map());
  const held = cuts.get(field);
  if (!held.has(limit)) {
    if (!field.under)
      field.under = Float64Array.from(field.edge, (m) => (m === Infinity ? -999 : -m));
    const path = new Path2D();
    for (const polygon of cutter.contour(field.under, -limit).coordinates)
      for (const ring of polygon) {
        ring.forEach(([x, y], i) =>
          i
            ? path.lineTo(x * GRID.cell, y * GRID.cell)
            : path.moveTo(x * GRID.cell, y * GRID.cell),
        );
        path.closePath();
      }
    held.set(limit, path);
  }
  return held.get(limit);
}

const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

const maps = new WeakMap();
/** Pull a person's limit on the map drawn in `host`, as the slider does: the shape
 *  follows at once, and the page hears as often as it can keep up. */
export const pullLimit = (host, person, limit, done) =>
  maps.get(host)?.(person, limit, done);

/** Draw the map in `host` until what this returns is called. `send` hears of a limit
 *  pulled on the map: `{ person, limit, done }`. */
export function drawCity(host, send) {
  const canvas = host.querySelector("canvas");
  const ctx = canvas.getContext("2d", { alpha: false });
  const tip = host.querySelector(".pull");
  const marks = host.querySelector(".marks");
  // One hidden swatch a colour, so that reading them all writes nothing.
  const probe = document.createElement("i");
  probe.hidden = true;
  for (const name of COLORS) {
    const swatch = document.createElement("i");
    swatch.style.color = `var(--${name})`;
    probe.append(swatch);
  }
  host.append(probe);
  const gone = new AbortController();
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let scene = null;
  let box = { width: 0, height: 0 };
  let view = null; // { k, x, y }: pixels a unit, and the map's point at the box's corner
  let colors = {};
  let frame = 0;
  let shown = null; // the place last brought into view
  let moving = 0;
  let touched = false;
  let stretching = 0;

  const readColors = () => {
    colors = Object.fromEntries(
      COLORS.map((name, i) => [name, getComputedStyle(probe.children[i]).color]),
    );
  };

  // On a phone the map runs on under the limits and the sheet (`hunt.css`, "A phone"),
  // whose low and half heights are these.
  const free = () => {
    const side = host.parentElement.querySelector(".side");
    if (getComputedStyle(side).position !== "fixed") return { top: 0, bottom: 0 };
    const rulers = host.parentElement.querySelector(".rulers");
    return {
      top: rulers.offsetHeight,
      bottom: side.dataset.sheet === "low" ? 184 : innerHeight * 0.56,
    };
  };
  const smallest = () => {
    const { top, bottom } = free();
    return Math.max(box.width / W, (box.height - top - bottom) / H);
  };
  const keepIn = ({ k, x, y }) => {
    const scale = clamp(k, smallest(), NEAREST);
    const { top, bottom } = free();
    return {
      k: scale,
      x: clamp(x, 0, W - box.width / scale),
      y: clamp(y, -top / scale, H - (box.height - bottom) / scale),
    };
  };
  /* The view that shows these places in the part of the map nothing covers. */
  const around = (places, room = 0) => {
    const xs = places.map(([x]) => x);
    const ys = places.map(([, y]) => y);
    const [x0, x1, y0, y1] = [
      Math.min(...xs),
      Math.max(...xs),
      Math.min(...ys),
      Math.max(...ys),
    ];
    const { top, bottom } = free();
    const tall = box.height - top - bottom;
    const k = Math.max(
      smallest(),
      Math.min((box.width - 2 * room) / (x1 - x0), (tall - 2 * room) / (y1 - y0)),
    );
    return keepIn({
      k,
      x: (x0 + x1) / 2 - box.width / 2 / k,
      y: (y0 + y1) / 2 - (top + tall / 2) / k,
    });
  };
  // The part of the city this hunt is in: Davis to Broadway, Allston to the harbor.
  const fit = () =>
    around([placeAt([42.4035, -71.1455]), placeAt([42.3325, -71.0305])]);

  const text = (
    words,
    x,
    y,
    {
      size,
      weight = 500,
      stretch = 80,
      color,
      spacing = 0,
      serif,
      turn = 0,
      align = "center",
      halo,
    },
  ) => {
    ctx.save();
    ctx.translate(x, y);
    if (turn) ctx.rotate((turn * Math.PI) / 180);
    ctx.font = serif
      ? `italic 400 ${size}px "Newsreader Map", Georgia, "Times New Roman", serif`
      : `${weight} ${size}px "Archivo Hunt", "Helvetica Neue", Arial, sans-serif`;
    if (!serif && "fontStretch" in ctx)
      ctx.fontStretch = stretch < 80 ? "condensed" : "semi-condensed";
    if ("letterSpacing" in ctx) ctx.letterSpacing = `${spacing}px`;
    if (!serif && "wordSpacing" in ctx) ctx.wordSpacing = `${size * 0.06}px`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    if (halo) {
      ctx.strokeStyle = halo;
      ctx.lineWidth = 3;
      ctx.lineJoin = "round";
      ctx.strokeText(words, 0, 0);
    }
    ctx.fillStyle = color;
    ctx.fillText(words, 0, 0);
    ctx.restore();
  };

  const onScreen = ([lat, lon]) => {
    const [x, y] = placeAt([lat, lon]);
    return [(x - view.x) * view.k, (y - view.y) * view.k];
  };

  /* A journey's walks and rides as two paths, the rides along their tracks. */
  const tracesOf = ({ steps, points }) => {
    const feet = new Path2D();
    const trace = new Path2D();
    for (const step of steps ?? [{ foot: points }])
      if (step.foot) {
        step.foot.forEach((point, i) => feet[i ? "lineTo" : "moveTo"](...point));
      } else if (step.track) trace.addPath(new Path2D(step.track));
      else {
        trace.moveTo(...step.ends[0]);
        trace.lineTo(...step.ends[1]);
      }
    return { feet, trace };
  };
  // Where a person's desk stands on the screen, and where it says whose it is: beside it,
  // or over it at the map's edge. `lies` is the room both take.
  const deskAt = ({ at, name, works }) => {
    const whose = name.length + works.length > 30 ? name : `${name}, ${works}`;
    const [x, y] = onScreen(at);
    const wide = whose.length * 7.2;
    if (x + wide + 20 < box.width)
      return {
        x,
        y,
        tx: x + 13,
        whose,
        ty: y + 1,
        align: "left",
        lies: [x - 10, y - 11, x + 15 + wide, y + 11],
      };
    const end = Math.min(box.width - 8, x + wide / 2);
    return {
      x,
      y,
      tx: end,
      whose,
      ty: y - 19,
      align: "right",
      lies: [end - wide, y - 29, Math.max(end, x + 10), y + 10],
    };
  };
  const drawRound = () => {
    const px = 1 / view.k;
    const paths = scene.round.slice(1).flatMap(({ at, by }, i) => {
      const from = scene.homes[scene.round[i].id];
      const { feet, trace } = tracesOf(
        journey(fieldTo(at, by, scene.pace), ...from) ?? {
          points: [from, scene.homes[scene.round[i + 1].id]],
        },
      );
      return [
        [feet, 3],
        [trace, 6],
      ];
    });
    for (const [color, more] of [
      [colors.case, 3],
      [colors.ink, 0],
    ])
      for (const [path, wide] of paths) {
        ctx.strokeStyle = color;
        ctx.lineWidth = (wide + more) * px;
        ctx.stroke(path);
      }
  };

  const drawJourney = (person, i, field) => {
    const target = scene.homes[scene.shown];
    const way = journey(field, ...target);
    if (!way) return;
    const px = 1 / view.k;
    const side = (i ? 1 : -1) * 2.4 * px;
    ctx.save();
    ctx.translate(side, -side);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const { feet, trace } = tracesOf(way);
    for (const [path, wide] of [
      [feet, 2.5],
      [trace, 5],
    ]) {
      ctx.strokeStyle = colors.case;
      ctx.lineWidth = (wide + 3) * px;
      ctx.stroke(path);
    }
    for (const [path, wide] of [
      [feet, 2.5],
      [trace, 5],
    ]) {
      ctx.strokeStyle = colors[i ? "b-ink" : "a-ink"];
      ctx.lineWidth = wide * px;
      ctx.stroke(path);
    }
    ctx.restore();
  };

  /* What the limits don't change is painted once, on sheets a little larger than the map,
   * so that pulling a limit or moving the map paints only the reaches anew: the ground,
   * the streets and water over the reaches, the streets as they are lit where both could
   * live, and the lines. */
  const SPARE = 140;
  const SHEETS = ["ground", "over", "lit", "lines"];
  const sheets = Object.fromEntries(
    SHEETS.map((name) => [name, document.createElement("canvas")]),
  );
  let painted = null;
  const paintSheets = (dpr) => {
    const { k } = view;
    const px = 1 / k;
    painted = {
      ...view,
      dpr,
      colors,
      width: box.width,
      height: box.height,
      x: view.x - SPARE * px,
      y: view.y - SPARE * px,
    };
    const on = Object.fromEntries(
      SHEETS.map((name) => {
        const sheet = sheets[name];
        sheet.width = Math.round((box.width + 2 * SPARE) * dpr);
        sheet.height = Math.round((box.height + 2 * SPARE) * dpr);
        const c = sheet.getContext("2d");
        c.setTransform(
          dpr * k,
          0,
          0,
          dpr * k,
          -painted.x * k * dpr,
          -painted.y * k * dpr,
        );
        c.lineCap = c.lineJoin = "round";
        return [name, c];
      }),
    );
    const streets = (c, color, more) => {
      c.strokeStyle = color;
      for (const [path, least, wide] of [
        [PATHS.secondary, 0.6, 2.4],
        [PATHS.primary, 0.9, 3.6],
        [PATHS.major, 1.3, 5],
      ]) {
        c.lineWidth = Math.max(least, wide * k + more) * px;
        c.stroke(path);
      }
    };
    const { ground, over, lit, lines } = on;
    ground.fillStyle = colors.land;
    ground.fillRect(0, 0, W, H);
    ground.fillStyle = colors.park;
    ground.fill(PATHS.parks, "evenodd");

    streets(over, colors.road, 0);
    over.fillStyle = colors.field;
    over.fill(PATHS.airfield, "evenodd");
    over.fillStyle = colors.water;
    over.fill(PATHS.water, "evenodd");
    // Bridges.
    over.save();
    over.clip(PATHS.water, "evenodd");
    over.globalAlpha = 0.55;
    streets(over, colors.land, -0.4);
    over.restore();

    streets(lit, colors.lit, 0.3);
    lit.globalCompositeOperation = "destination-out";
    lit.fill(PATHS.water, "evenodd");
    lit.fill(PATHS.airfield, "evenodd");

    lines.lineCap = "butt";
    lines.strokeStyle = colors.rail;
    lines.lineWidth = clamp(3.4 * k, 1.5, 4) * px;
    for (const path of Object.values(PATHS.lines)) lines.stroke(path);
    if (k > 0.33) {
      lines.fillStyle = colors.land;
      lines.lineWidth = clamp(1.6 * k, 1, 1.7) * px;
      for (const [name, x, y] of city.stops) {
        if (/ @ | opp |Terminal|Drydock/.test(name)) continue;
        lines.beginPath();
        lines.arc(x, y, clamp(4.4 * k, 2, 4.6) * px, 0, 7);
        lines.fill();
        lines.stroke();
      }
    }
  };
  // Whether the sheets still do: a pinch stretches them until it rests.
  const serve = (dpr) =>
    painted &&
    painted.colors === colors &&
    painted.dpr === dpr &&
    painted.width === box.width &&
    painted.height === box.height &&
    (painted.k === view.k || stretching) &&
    painted.x <= view.x &&
    painted.y <= view.y &&
    painted.x + (box.width + 2 * SPARE) / painted.k >= view.x + box.width / view.k &&
    painted.y + (box.height + 2 * SPARE) / painted.k >= view.y + box.height / view.k;

  const draw = () => {
    frame = 0;
    if (!scene || !box.width) return;
    if (!view) view = fit();
    const dpr = Math.min(2, devicePixelRatio || 1);
    const { k } = view;
    const wide = Math.round(box.width * dpr);
    const tall = Math.round(box.height * dpr);
    if (canvas.width !== wide) canvas.width = wide;
    if (canvas.height !== tall) canvas.height = tall;
    if (!serve(dpr)) paintSheets(dpr);
    const pixels = () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, -view.x * k * dpr, -view.y * k * dpr);
    const lay = (name) =>
      ctx.drawImage(
        sheets[name],
        painted.x,
        painted.y,
        sheets[name].width / dpr / painted.k,
        sheets[name].height / dpr / painted.k,
      );
    lay("ground");
    const fields = scene.people.map(({ at, by }) => fieldTo(at, by, scene.pace));
    const [one, two] = fields.map((field, i) => reachOf(field, scene.people[i].limit));
    ctx.fillStyle = colors.a;
    ctx.fill(one, "evenodd");
    ctx.fillStyle = colors.b;
    ctx.fill(two, "evenodd");
    ctx.save();
    ctx.clip(one, "evenodd");
    ctx.fillStyle = colors.both;
    ctx.fill(two, "evenodd");
    ctx.restore();
    lay("over");
    ctx.save();
    ctx.clip(one, "evenodd");
    ctx.clip(two, "evenodd");
    lay("lit");
    ctx.restore();
    lay("lines");
    if (scene.round.length) drawRound();
    if (scene.shown && scene.homes[scene.shown])
      scene.people.forEach((person, i) => drawJourney(person, i, fields[i]));

    pixels();
    const closer = k > 0.75 ? 2 : k > 0.4 ? 1 : 0;
    const quiet = Boolean(scene.shown);
    const meets = placeLabels();
    // A name moves aside, or is left out, rather than lie on a track, a mark or a price.
    const roomFor = (x, y, wide, tall, places) => {
      for (const [dx, dy] of places) {
        const lies = [
          x + dx - wide / 2,
          y + dy - tall / 2,
          x + dx + wide / 2,
          y + dy + tall / 2,
        ];
        const clear = lies.map((edge, i) => edge + (i < 2 ? -4 : 4));
        if (clear[0] < 0 || clear[2] > box.width || meets(clear)) continue;
        const near = [
          view.x + (lies[0] - 3) / k,
          view.y + (lies[1] - 2) / k,
          view.x + (lies[2] + 3) / k,
          view.y + (lies[3] + 2) / k,
        ];
        if (RAILS.some((piece) => passes(piece, near))) continue;
        meets.take(lies);
        return [x + dx, y + dy];
      }
      return null;
    };
    for (const [name, lat, lon, from] of NAMES) {
      if (from > closer) continue;
      if (from === 0 && closer === 2 && !/Boston|Logan/.test(name)) continue;
      const size = from === 0 ? clamp(15 * k + 5, 11, 17) : clamp(11 * k + 5, 11, 13);
      const wide = name.length * size * 0.58;
      const at = roomFor(...onScreen([lat, lon]), wide, size, [
        [0, 0],
        [0, 13],
        [0, -13],
        [0, 19],
        [0, -19],
        [-wide * 0.4, 0],
        [wide * 0.4, 0],
        [0, 26],
        [0, -26],
        [-wide * 0.6, 13],
        [wide * 0.6, 13],
        [-wide * 0.6, -13],
        [wide * 0.6, -13],
      ]);
      if (!at) continue;
      ctx.globalAlpha = quiet ? 0.55 : 1;
      text(name, ...at, {
        size,
        weight: from === 0 ? 600 : 500,
        color: colors.name,
        spacing: from === 0 ? 0.6 : 0.2,
      });
    }
    ctx.globalAlpha = 1;
    for (const [name, lat, lon, turn, from] of WATERS)
      if (from <= closer) {
        const [x, y] = onScreen([lat, lon]);
        const half = name.length * (8 * k + 2);
        if (x - half < 0 || x + half > box.width) continue;
        text(name, x, y, {
          size: clamp(18 * k + 5, 11, 21),
          color: colors["water-name"],
          serif: true,
          turn,
          spacing: 0.5,
        });
      }
    if (k > 0.45)
      for (const [name, lat, lon, side] of LINE_NAMES) {
        const wide = name.length * 5.4;
        const beside = side * (wide / 2 + 8);
        const at = roomFor(...onScreen([lat, lon]), wide, 11, [
          [beside, 0],
          [-beside, 0],
          [beside, 10],
          [beside, -10],
          [-beside, 10],
          [-beside, -10],
          [0, 16],
          [0, -16],
        ]);
        if (!at) continue;
        text(name, ...at, {
          size: 11,
          weight: 600,
          stretch: 75,
          color: colors.rail,
        });
      }
    if (scene.shown) {
      // The stops the shown journeys change at.
      const said = new Set();
      scene.people.forEach((_, i) => {
        for (const leg of journey(fields[i], ...scene.homes[scene.shown])?.legs ?? [])
          if (leg.kind === "ride")
            for (const stop of [leg.from, leg.to]) said.add(stop);
      });
      // Each stop's ring keeps its room before any name is placed.
      for (const [name, x, y] of city.stops)
        if (said.has(name)) {
          const [sx, sy] = [(x - view.x) * k, (y - view.y) * k];
          meets.take([sx - 6, sy - 6, sx + 6, sy + 6]);
        }
      for (const [name, x, y] of city.stops) {
        if (!said.has(name)) continue;
        said.delete(name);
        const sx = (x - view.x) * k;
        const sy = (y - view.y) * k;
        ctx.beginPath();
        ctx.arc(sx, sy, 4.5, 0, 7);
        ctx.fillStyle = colors.land;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = colors.ink;
        ctx.stroke();
        const wide = name.length * 6.4;
        const side = [
          ["left", 10, 1, [sx + 8, sy - 8, sx + 12 + wide, sy + 8]],
          ["right", -10, 1, [sx - 12 - wide, sy - 8, sx - 8, sy + 8]],
          ["center", 0, 15, [sx - wide / 2, sy + 7, sx + wide / 2, sy + 23]],
          ["center", 0, -14, [sx - wide / 2, sy - 23, sx + wide / 2, sy - 7]],
        ].find(([, , , lies]) => lies[0] > 0 && lies[2] < box.width && !meets(lies));
        if (!side) continue;
        const [align, dx, dy, lies] = side;
        meets.take(lies);
        text(name, sx + dx, sy + dy, {
          size: 12,
          weight: 600,
          color: colors.ink,
          align,
          halo: colors.land,
        });
      }
    }
    // The two desks.
    scene.people.forEach((person, i) => {
      const { x, y, tx, ty, align, whose } = deskAt(person);
      ctx.fillStyle = colors[i ? "b-ink" : "a-ink"];
      ctx.strokeStyle = colors.land;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.rect(x - 7, y - 7, 14, 14);
      ctx.stroke();
      ctx.fill();
      text(whose, tx, ty, {
        size: 14,
        weight: 700,
        color: colors[i ? "b-ink" : "a-ink"],
        align,
        halo: colors.land,
      });
    });
    host.style.setProperty("--k", String(k));
    host.style.setProperty("--tx", String(-view.x * k));
    host.style.setProperty("--ty", String(-view.y * k));
  };
  const redraw = () => {
    if (!frame) frame = nextRender(draw);
  };

  /* Each apartment in reach says its rent on the side of its mark that is free. Returns
   whether a box would lie over one of them, for the names drawn after. */
  const placeLabels = () => {
    const taken = scene.people.map((person) => deskAt(person).lies);
    const { k } = view;
    // While a few places stand out, the faded ones say no rent, so they need no room.
    const buttons = [...marks.children].filter(
      (mark) =>
        mark.dataset.id &&
        (!marks.classList.contains("few") || mark.matches(".stop, .here")),
    );
    // Two numbers of a round that would cover each other stand side by side.
    const stops = [];
    for (const { id } of scene.round) {
      let [x, y] = scene.homes[id];
      x = (x - view.x) * k;
      y = (y - view.y) * k;
      const at = { x, y };
      for (let n = 0; n < 8; n++) {
        const other = stops.find(
          (one) => Math.abs(one.x - at.x) < 26 && Math.abs(one.y - at.y) < 26,
        );
        if (!other) break;
        at.x = other.x + (at.x < other.x ? -27 : 27);
      }
      stops.push(at);
      const mark = buttons.find((one) => one.dataset.id === id);
      mark?.style.setProperty("--dx", String(at.x - x));
    }
    const spot = (mark) => {
      const [x, y] = scene.homes[mark.dataset.id];
      return [(x - view.x) * k, (y - view.y) * k];
    };
    const own = new Map();
    for (const mark of buttons) {
      const [x, y] = spot(mark);
      const r = mark.dataset.says ? 8 : 5;
      own.set(mark, [x - r, y - r, x + r, y + r]);
      taken.push(own.get(mark));
    }
    // A phone's map is too small for every price, so the ones it has stand well apart.
    const apart = box.width < 500 ? 4 : 0;
    const meets = (a, but) =>
      taken.some(
        (b) => b !== but && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3],
      );
    const order = buttons
      .filter((mark) => mark.dataset.says)
      .sort((a, b) => Number(b.dataset.first) - Number(a.dataset.first));
    for (const mark of order) {
      const [x, y] = spot(mark);
      const w = mark.dataset.says.length * 7.6 + 10;
      const boxes = {
        r: [x + 9, y - 9, x + 9 + w, y + 9],
        l: [x - 9 - w, y - 9, x - 9, y + 9],
        t: [x - w / 2, y - 26, x + w / 2, y - 9],
        b: [x - w / 2, y + 9, x + w / 2, y + 26],
      };
      const was = mark.dataset.side;
      const free = (room) =>
        [was, "r", "l", "t", "b"].find((one) => {
          const lies = boxes[one]?.map((edge, i) => edge + (i < 2 ? -room : room));
          return (
            lies && lies[0] > 0 && lies[2] < box.width && !meets(lies, own.get(mark))
          );
        });
      const side =
        free(apart) ?? (mark.dataset.first === "0" ? null : free(0)) ?? "none";
      if (side !== "none") taken.push(boxes[side]);
      // A new place says its price even where no side is free, so the rest keep off it.
      else if (mark.dataset.first !== "0") taken.push(boxes.r);
      if (was !== side) mark.dataset.side = side;
    }
    meets.take = (box) => taken.push(box);
    return meets;
  };

  // ---- Moving it ---------------------------------------------------------------------

  const glide = (to) => {
    cancelRender(moving);
    to = keepIn(to);
    if (still.matches) {
      view = to;
      redraw();
      return;
    }
    const from = view;
    const start = performance.now();
    const step = (now) => {
      const t = clamp((now - start) / 260, 0, 1);
      const e = 1 - (1 - t) ** 3;
      view = {
        k: from.k + (to.k - from.k) * e,
        x: from.x + (to.x - from.x) * e,
        y: from.y + (to.y - from.y) * e,
      };
      draw();
      if (t < 1) moving = nextFrame(step);
    };
    moving = nextFrame(step);
  };
  const zoomAt = (px, py, by, smooth) => {
    const k = clamp(view.k * by, smallest(), NEAREST);
    const next = {
      k,
      x: view.x + px / view.k - px / k,
      y: view.y + py / view.k - py / k,
    };
    touched = true;
    if (smooth) glide(next);
    else {
      cancelRender(moving);
      view = keepIn(next);
      clearTimeout(stretching);
      stretching = setTimeout(() => {
        stretching = 0;
        redraw();
      }, 120);
      redraw();
    }
  };
  const bringIn = (id) => {
    const at = scene.homes[id];
    if (!at || !view) return;
    const x = (at[0] - view.x) * view.k;
    const y = (at[1] - view.y) * view.k;
    const { top, bottom } = free();
    // Under a sheet there is little map left, so show both journeys whole.
    if (bottom) {
      glide(around([at, ...scene.people.map((person) => placeAt(person.at))], 34));
      return;
    }
    const m = 50;
    if (x > m && x < box.width - m && y > top + m && y < box.height - bottom - m)
      return;
    glide({
      k: view.k,
      x: at[0] - box.width / 2 / view.k,
      y: at[1] - (top + (box.height - top - bottom) / 2) / view.k,
    });
  };

  // The person whose edge of reach is under a point, within a pointer's reach.
  const edgeAt = (px, py) => {
    const x = view.x + px / view.k;
    const y = view.y + py / view.k;
    let best = null;
    scene.people.forEach(({ at, by, limit }, i) => {
      const field = fieldTo(at, by, scene.pace);
      const here = minutesFrom(field, x, y);
      if (!Number.isFinite(here)) return;
      const d = 12;
      const slope =
        Math.hypot(
          minutesFrom(field, x + d, y) - minutesFrom(field, x - d, y),
          minutesFrom(field, x, y + d) - minutesFrom(field, x, y - d),
        ) /
        (2 * d);
      const off = (Math.abs(here - limit) / Math.max(slope, 0.02)) * view.k;
      if (off < 7 && (!best || off < best.off)) best = { i, off };
    });
    return best?.i ?? null;
  };
  const minutesAt = (i, px, py) => {
    const { at, by } = scene.people[i];
    return minutesFrom(
      fieldTo(at, by, scene.pace),
      view.x + px / view.k,
      view.y + py / view.k,
    );
  };
  const say = (i, px, py, limit) => {
    tip.toggleAttribute("hidden", i === null);
    if (i === null) return;
    tip.className = `pull ${i ? "b" : "a"}`;
    tip.textContent = `${scene.people[i].name} ${limit} min`;
    tip.style.transform = `translate(${Math.min(px + 14, box.width - 130)}px, ${Math.max(8, py - 34)}px)`;
  };

  /* A limit being pulled draws the shape in the task of the event. Telling the widget
   * redraws the marks and the list, after which Leaf reads the whole page's layout again,
   * so where that takes more than a frame or so it is told less often, and the shape keeps
   * up with the hand. */
  let live = null;
  let told = 0; // when it was last told, and what that cost
  let cost = 0;
  let telling = 0;
  const tell = () => {
    clearTimeout(telling);
    telling = 0;
    if (!live) return;
    const start = (told = performance.now());
    send({ ...live, done: false });
    nextFrame(() => setTimeout(() => (cost = performance.now() - start), 0));
  };
  const pull = (person, limit, done) => {
    // What they'd pay moves no edge of the shape.
    const who = scene?.people.find(({ id }) => id === person);
    if (done) {
      clearTimeout(telling);
      telling = 0;
      live = null;
      send({ person, limit, done });
      return;
    }
    live = { person, limit };
    if (who) {
      who.limit = limit;
      draw();
    }
    const wait = cost > 32 ? told + 3 * cost - performance.now() : 0;
    if (wait <= 0) tell();
    else if (!telling) telling = setTimeout(tell, wait);
  };
  maps.set(host, pull);

  const fingers = new Map();
  let drag = null;
  let pinch = null;
  let dragged = false;
  const at = (event) => {
    const r = host.getBoundingClientRect();
    return [event.clientX - r.left, event.clientY - r.top];
  };
  const on = (type, act, more) =>
    host.addEventListener(type, act, { signal: gone.signal, ...more });
  on("selectstart", (event) => event.preventDefault());
  on("pointerdown", (event) => {
    if (event.button || !scene || event.target.closest(".zoom")) return;
    const p = at(event);
    fingers.set(event.pointerId, p);
    cancelRender(moving);
    if (fingers.size === 2) {
      const [a, b] = [...fingers.values()];
      pinch = { far: Math.hypot(a[0] - b[0], a[1] - b[1]) };
      drag = null;
      return;
    }
    const edge =
      event.pointerType === "mouse" && !event.target.closest(".mark")
        ? edgeAt(...p)
        : null;
    drag = { p, from: view, edge, moved: false, id: event.pointerId };
    if (edge !== null) {
      host.setPointerCapture(event.pointerId);
      drag.off = minutesAt(edge, ...p) - scene.people[edge].limit;
    }
  });
  on("pointermove", (event) => {
    if (!scene || !view) return;
    const p = at(event);
    if (fingers.has(event.pointerId)) fingers.set(event.pointerId, p);
    if (pinch && fingers.size === 2) {
      const [a, b] = [...fingers.values()];
      const far = Math.hypot(a[0] - b[0], a[1] - b[1]);
      zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, far / pinch.far);
      pinch.far = far;
      return;
    }
    if (!drag) {
      if (event.pointerType !== "mouse") return;
      const edge = event.target.closest(".mark, .zoom") ? null : edgeAt(...p);
      setAttrIfChanged(host, "data-edge", edge ?? "");
      say(edge, ...p, edge === null ? 0 : scene.people[edge].limit);
      return;
    }
    const dx = p[0] - drag.p[0];
    const dy = p[1] - drag.p[1];
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) host.setPointerCapture(drag.id);
    drag.moved = true;
    if (drag.edge !== null) {
      const here = minutesAt(drag.edge, ...p);
      if (Number.isFinite(here)) {
        drag.limit = clamp(Math.round(here - drag.off), 10, 60);
        pull(scene.people[drag.edge].id, drag.limit, false);
      }
      say(drag.edge, ...p, drag.limit ?? scene.people[drag.edge].limit);
      return;
    }
    touched = true;
    host.dataset.moving = "";
    view = keepIn({
      k: view.k,
      x: drag.from.x - dx / view.k,
      y: drag.from.y - dy / view.k,
    });
    redraw();
  });
  const release = (event) => {
    fingers.delete(event.pointerId);
    if (fingers.size < 2) pinch = null;
    if (drag?.moved) {
      // The click that ends a drag presses nothing under it.
      dragged = true;
      setTimeout(() => (dragged = false), 0);
      if (drag.edge !== null && drag.limit !== undefined)
        pull(scene.people[drag.edge].id, drag.limit, true);
    }
    drag = null;
    delete host.dataset.moving;
  };
  on("pointerup", release);
  on("pointercancel", release);
  on("pointerleave", () => {
    if (!drag) say(null);
  });
  on(
    "click",
    (event) => {
      if (dragged) event.stopPropagation();
    },
    { capture: true },
  );
  on(
    "wheel",
    (event) => {
      event.preventDefault();
      zoomAt(...at(event), Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0018)));
    },
    { passive: false },
  );
  on("keydown", (event) => {
    if (event.target !== canvas || event.altKey || event.ctrlKey || event.metaKey)
      return;
    const pan = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[event.key];
    if (event.key === "0") {
      touched = false;
      glide(fit());
      return;
    }
    const zoom = { "+": 1.35, "=": 1.35, "-": 1 / 1.35 }[event.key];
    if (!pan && !zoom) return;
    event.preventDefault();
    if (zoom) zoomAt(box.width / 2, box.height / 2, zoom, true);
    else
      glide({
        k: view.k,
        x: view.x + (pan[0] * 90) / view.k,
        y: view.y + (pan[1] * 90) / view.k,
      });
  });
  on("click", (event) => {
    const button = event.target.closest?.(".zoom button");
    if (button?.dataset.by === "all") {
      touched = false;
      glide(fit());
    } else if (button)
      zoomAt(
        box.width / 2,
        box.height / 2,
        button.dataset.by === "in" ? 1.5 : 1 / 1.5,
        true,
      );
  });

  // ---- What to draw ------------------------------------------------------------------

  const read = () => {
    const next = JSON.parse(host.dataset.scene);
    if (live)
      for (const who of next.people) if (who.id === live.person) who.limit = live.limit;
    const sheet = scene && scene.sheet !== next.sheet;
    scene = next;
    if (sheet && view && !scene.bring && !touched && free().bottom) glide(fit());
    if (scene.bring && (scene.bring !== shown || (sheet && free().bottom)))
      bringIn(scene.bring);
    shown = scene.bring ?? null;
    draw();
  };
  const sizes = sizeObserver(([{ contentRect }]) => {
    const { width, height } = contentRect;
    if (width === box.width && height === box.height) return;
    const old = box;
    box = { width, height };
    if (!view || !touched) view = scene ? fit() : null;
    else
      view = keepIn({
        k: view.k,
        x: view.x + (old.width - width) / 2 / view.k,
        y: view.y + (old.height - height) / 2 / view.k,
      });
    draw();
  });
  const changes = new MutationObserver(read);
  const themes = matchMedia("(prefers-color-scheme: dark)");
  const recolor = () => {
    readColors();
    redraw();
  };
  themes.addEventListener("change", recolor, { signal: gone.signal });
  readColors();
  read();
  sizes.observe(host);
  changes.observe(host, { attributes: true, attributeFilter: ["data-scene"] });
  document.fonts?.ready.then(redraw);
  // A face that fails to load leaves the names in the next one down, already drawn.
  for (const face of ['500 12px "Archivo Hunt"', 'italic 400 12px "Newsreader Map"'])
    document.fonts?.load(face).then(redraw, () => {});
  return () => {
    gone.abort();
    sizes.disconnect();
    changes.disconnect();
    cancelRender(frame);
    cancelRender(moving);
    clearTimeout(stretching);
    clearTimeout(telling);
    maps.delete(host);
    probe.remove();
  };
}
