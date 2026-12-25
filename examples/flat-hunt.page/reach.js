/* How long it takes to get from anywhere in Boston to one desk, on a weekday from 8 to 9.
 *
 * Everything runs backwards from the desk: walk out from it to every stop, ride every
 * line towards it, then walk out again from every stop. The result is a grid of minutes,
 * and for each cell the stop its walk goes to, so any place's journey can be read back
 * leg by leg (`journey`). Moving a limit only cuts the grid at another number; the grid
 * itself changes with the way of travelling and the walking pace.
 *
 * Walking follows land and the bridges that ordinary roads make, on 80 m cells, and is
 * lengthened by STREETS because streets don't run straight. Lines that share track are
 * boarded together, whichever comes first (`TOGETHER`). */
import city from "./city.js";

const [COLS, ROWS] = city.grid;
const CELLS = COLS * ROWS;
const { cell: CELL, unit: UNIT } = city;
const STREETS = 1.2;
const PLATFORM = 1; // minutes from the street to a platform, and back
const BIKE = 6; // minutes a mile
const LOCK = 2;
const MILE = 1609.344;

export const PACES = [15, 18, 20, 22, 25, 30];
export const MODES = ["train", "bike", "foot"];

const walkable = new Uint8Array(CELLS);
{
  const bits = atob(city.walk);
  for (let i = 0; i < CELLS; i++)
    walkable[i] = (bits.charCodeAt(i >> 3) >> (i & 7)) & 1;
}

/** A place on the ground, in the map's units, from its latitude and longitude. */
export const placeAt = ([lat, lon]) => [
  (lon - city.origin[1]) * city.scale[0],
  (city.origin[0] - lat) * city.scale[1],
];

const cellAt = (x, y) =>
  Math.min(ROWS - 1, Math.max(0, Math.floor(y / CELL))) * COLS +
  Math.min(COLS - 1, Math.max(0, Math.floor(x / CELL)));

// The nearest cell that can be walked on, for a stop on a pier or a home on a corner.
const landAt = (x, y) => {
  const at = cellAt(x, y);
  if (walkable[at]) return at;
  let best = at;
  let least = Infinity;
  for (let dy = -4; dy <= 4; dy++)
    for (let dx = -4; dx <= 4; dx++) {
      const i = cellAt(x + dx * CELL, y + dy * CELL);
      const far = dx * dx + dy * dy;
      if (walkable[i] && far < least) {
        least = far;
        best = i;
      }
    }
  return best;
};

const inside = (x, y) => x >= 0 && y >= 0 && x < COLS * CELL && y < ROWS * CELL;

// ---- Walking over the grid -----------------------------------------------------------

// Sixteen directions, so that a circle comes out round.
const MOVES = [];
for (const [dx, dy] of [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
  [2, 1],
  [2, -1],
  [-2, 1],
  [-2, -1],
  [1, 2],
  [1, -2],
  [-1, 2],
  [-1, -2],
])
  MOVES.push([dx, dy, Math.hypot(dx, dy)]);

/* Dijkstra from every seed at once. `perCell` is the minutes one cell's width takes. */
function spread(seeds, perCell) {
  const minutes = new Float64Array(CELLS).fill(Infinity);
  const from = new Int16Array(CELLS).fill(-1);
  const back = new Int32Array(CELLS).fill(-1);
  const heap = [];
  const push = (at, m) => {
    let i = heap.push([m, at]) - 1;
    while (i) {
      const up = (i - 1) >> 1;
      if (heap[up][0] <= m) break;
      [heap[i], heap[up]] = [heap[up], heap[i]];
      i = up;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      let i = 0;
      for (;;) {
        let kid = 2 * i + 1;
        if (kid >= heap.length) break;
        if (kid + 1 < heap.length && heap[kid + 1][0] < heap[kid][0]) kid++;
        if (heap[kid][0] >= last[0]) break;
        heap[i] = heap[kid];
        i = kid;
      }
      heap[i] = last;
    }
    return top;
  };
  for (const [at, m, source] of seeds)
    if (m < minutes[at]) {
      minutes[at] = m;
      from[at] = source;
      push(at, m);
    }
  while (heap.length) {
    const [m, at] = pop();
    if (m > minutes[at]) continue;
    const x = at % COLS;
    const y = (at - x) / COLS;
    for (const [dx, dy, far] of MOVES) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      const next = ny * COLS + nx;
      if (!walkable[next]) continue;
      // A knight's move passes between two cells; neither may be water.
      if (dx * dx + dy * dy === 5) {
        const half =
          Math.abs(dx) === 2 ? y * COLS + x + dx / 2 : (y + dy / 2) * COLS + x;
        if (!walkable[half]) continue;
      }
      const then = m + far * perCell;
      if (then < minutes[next]) {
        minutes[next] = then;
        from[next] = from[at];
        back[next] = at;
        push(next, then);
      }
    }
  }
  return { minutes, from, back };
}

// ---- The lines -----------------------------------------------------------------------

const STOPS = city.stops.map(([name, x, y]) => ({
  name,
  x,
  y,
  on: inside(x, y),
}));

// Lines that run on the same track between some stops: the first to come will do.
const TOGETHER = [
  ["Green-B", "Green-C", "Green-D"],
  ["Green-B", "Green-C", "Green-D", "Green-E"],
  ["Green-D", "Green-E"],
  ["741", "742", "743"],
  ["749", "751"],
];

const LINES = new Map();
{
  const perHour = new Map(city.perHour.map(([r, s, n]) => [`${r} ${s}`, n]));
  const line = (id) => {
    if (!LINES.has(id)) LINES.set(id, { id, back: new Map(), gap: new Map() });
    return LINES.get(id);
  };
  const add = (id, a, b, minutes, track, hourly) => {
    const { back, gap } = line(id);
    if (!back.has(b)) back.set(b, []);
    // The timetable rounds to whole minutes, and some neighbours come out at nothing.
    back.get(b).push({ a, minutes: Math.max(0.5, minutes), track });
    gap.set(a, 60 / hourly);
  };
  const edges = new Map();
  for (const [r, a, b, minutes, track] of city.edges) {
    add(r, a, b, minutes, track, perHour.get(`${r} ${a}`) ?? 6);
    edges.set(`${r} ${a} ${b}`, { minutes, track });
  }
  for (const group of TOGETHER)
    for (const [r, a, b] of city.edges) {
      if (r !== group[0]) continue;
      const each = group.map((id) => edges.get(`${id} ${a} ${b}`));
      if (each.some((edge) => !edge)) continue;
      add(
        group.join("+"),
        a,
        b,
        each.reduce((sum, edge) => sum + edge.minutes, 0) / each.length,
        each.find((edge) => edge.track)?.track ?? "",
        group.reduce((sum, id) => sum + (perHour.get(`${id} ${a}`) ?? 6), 0),
      );
    }
}

const FAMILY = (id) =>
  id.startsWith("Green") ? "Green" : /^7/.test(id) ? "Silver" : id;
export const LINE_COLOR = {
  Red: "#DA291C",
  Mattapan: "#DA291C",
  Orange: "#ED8B00",
  Green: "#00843D",
  Blue: "#003DA5",
  Silver: "#7C878E",
};
/** What people call a line, such as "Green Line B or D". */
export const lineName = (id) => {
  const each = id.split("+");
  const family = FAMILY(each[0]);
  if (family === "Green")
    return each.length > 1
      ? "Green Line, any that comes"
      : `Green Line ${each[0].slice(-1)}`;
  if (family === "Silver")
    return each.length > 1
      ? "Silver Line, any that comes"
      : `Silver Line ${city.routes[each[0]][1]}`;
  return city.routes[each[0]][0];
};
export const lineFamily = FAMILY;

const strideOf = (pace) => (pace / MILE) * UNIT * STREETS; // minutes a map unit

/* Minutes to the desk from each stop's street, and what to do there. */
function network(desk, pace) {
  const stride = strideOf(pace);
  const near = spread([[desk, 0, 0]], stride * CELL).minutes;
  const street = STOPS.map((stop) =>
    stop.on ? near[landAt(stop.x, stop.y)] : Infinity,
  );
  const next = STOPS.map(() => ({ walk: true }));
  const riding = new Map([...LINES.keys()].map((id) => [id, new Map()]));
  // Dijkstra over streets and trains; the graph is small enough for a plain scan.
  const open = new Map();
  const key = (line, stop) => `${line}|${stop}`;
  const offer = (line, stop, minutes, how) => {
    const best = line
      ? (riding.get(line).get(stop)?.minutes ?? Infinity)
      : street[stop];
    if (minutes >= best && how) return;
    if (line) riding.get(line).set(stop, { minutes, how });
    else if (how) {
      street[stop] = minutes;
      next[stop] = how;
    }
    open.set(key(line, stop), [minutes, line, stop]);
  };
  street.forEach((minutes, stop) => {
    if (minutes < 60) open.set(key("", stop), [minutes, "", stop]);
  });
  while (open.size) {
    let least = null;
    for (const entry of open.values()) if (!least || entry[0] < least[0]) least = entry;
    const [minutes, line, stop] = least;
    open.delete(key(line, stop));
    if (line) {
      const { back, gap } = LINES.get(line);
      if (gap.has(stop))
        offer("", stop, minutes + PLATFORM + gap.get(stop) / 2, { line });
      for (const { a, minutes: ride, track } of back.get(stop) ?? [])
        offer(line, a, minutes + ride, { to: stop, ride, track });
    } else {
      for (const [id, { back }] of LINES)
        if (back.has(stop)) offer(id, stop, minutes + PLATFORM, { off: true });
      // A change on foot between two stops near each other.
      const here = STOPS[stop];
      STOPS.forEach((there, other) => {
        const far = Math.hypot(there.x - here.x, there.y - here.y);
        if (other !== stop && far < 70)
          offer("", other, minutes + far * stride, { foot: stop, far });
      });
    }
  }
  return { street, next, riding };
}

// Land just over the water's edge takes its neighbour's minutes, so that the edge of a
// reach runs on under the water instead of stopping at a cell's corner.
function overWater(minutes) {
  let known = minutes;
  for (let pass = 0; pass < 5; pass++) {
    const wider = Float64Array.from(known);
    for (let i = 0; i < CELLS; i++) {
      if (known[i] !== Infinity) continue;
      const x = i % COLS;
      let least = Infinity;
      if (x) least = Math.min(least, known[i - 1]);
      if (x < COLS - 1) least = Math.min(least, known[i + 1]);
      if (i >= COLS) least = Math.min(least, known[i - COLS]);
      if (i < CELLS - COLS) least = Math.min(least, known[i + COLS]);
      if (least < Infinity) wider[i] = least + 0.3;
    }
    known = wider;
  }
  return known;
}

const held = new Map();
/** The grid of minutes to a desk at `at`, travelling by `mode` at `pace` minutes a mile. */
export function fieldTo(at, mode, pace) {
  const [x, y] = placeAt(at);
  const key = `${at} ${mode} ${mode === "bike" ? "" : pace}`;
  if (held.has(key)) return held.get(key);
  const desk = landAt(x, y);
  const perCell = strideOf(mode === "bike" ? BIKE : pace) * CELL;
  const seeds = [[desk, mode === "bike" ? LOCK : 0, -1]];
  let net = null;
  if (mode === "train") {
    net = network(desk, pace);
    STOPS.forEach((stop, i) => {
      if (stop.on && !net.next[i].walk && net.street[i] < 90)
        seeds.push([landAt(stop.x, stop.y), net.street[i], i]);
    });
  }
  const { minutes, from, back } = spread(seeds, perCell);
  const field = {
    minutes,
    edge: overWater(minutes),
    from,
    back,
    net,
    mode,
    desk: [x, y],
  };
  if (held.size > 40) held.clear();
  held.set(key, field);
  return field;
}

/** Minutes from a point of the map, which a limit is compared with. */
export function minutesFrom(field, x, y) {
  const gx = Math.min(COLS - 1.001, Math.max(0, x / CELL - 0.5));
  const gy = Math.min(ROWS - 1.001, Math.max(0, y / CELL - 0.5));
  const cx = Math.floor(gx);
  const cy = Math.floor(gy);
  const fx = gx - cx;
  const fy = gy - cy;
  const at = (dx, dy) => field.edge[(cy + dy) * COLS + cx + dx];
  const minutes =
    (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) +
    (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
  // Between a cell nobody can reach and one they can, the sum is no number.
  return Number.isNaN(minutes) ? Infinity : minutes;
}

// The way over streets and bridges, cell by cell, thinned so that it draws smoothly.
function wayOver(field, x, y) {
  const points = [[x, y]];
  let at = field.back[landAt(x, y)];
  for (let n = 1; at >= 0; n++, at = field.back[at])
    if (n % 3 === 0)
      points.push([((at % COLS) + 0.5) * CELL, (Math.floor(at / COLS) + 0.5) * CELL]);
  return [...points, field.desk];
}

const tenth = (n) => Math.round(n * 10) / 10;
/** The whole minutes a journey counts as: a started minute is a minute, so that 35.3 is
 *  not inside 35. */
export const wholeMinutes = (n) => Math.ceil(n - 1e-9);

/** The journey from a point, as legs in tenths of a minute that add up to `exact`, which
 *  `total` rounds up. */
export function journey(field, x, y) {
  const exact = minutesFrom(field, x, y);
  if (!Number.isFinite(exact)) return null;
  if (field.mode !== "train")
    return {
      exact: tenth(exact),
      total: wholeMinutes(tenth(exact)),
      legs: [{ kind: field.mode, minutes: tenth(exact) }],
      tracks: [],
      points: wayOver(field, x, y),
    };
  const legs = [];
  let stop = field.from[landAt(x, y)];
  const steps = [];
  if (stop < 0) legs.push({ kind: "foot", exact, to: null });
  else {
    legs.push({
      kind: "foot",
      exact: exact - field.net.street[stop],
      to: STOPS[stop].name,
    });
    steps.push({
      foot: [
        [x, y],
        [STOPS[stop].x, STOPS[stop].y],
      ],
    });
    for (let guard = 0; guard < 30; guard++) {
      const how = field.net.next[stop];
      const now = field.net.street[stop];
      const here = [STOPS[stop].x, STOPS[stop].y];
      if (how.walk) {
        legs.push({ kind: "foot", exact: now, to: null });
        steps.push({ foot: [here, field.desk] });
        break;
      }
      if (how.foot !== undefined) {
        const over = STOPS[how.foot];
        legs.push({
          kind: "foot",
          exact: now - field.net.street[how.foot],
          to: over.name,
        });
        steps.push({ foot: [here, [over.x, over.y]] });
        stop = how.foot;
        continue;
      }
      const line = LINES.get(how.line);
      const start = stop;
      const riding = field.net.riding.get(how.line);
      let ride = 0;
      let count = 0;
      while (riding.get(stop).how.to !== undefined) {
        const { to, ride: minutes, track } = riding.get(stop).how;
        ride += minutes;
        count++;
        steps.push({
          track,
          line: how.line,
          ends: [
            [STOPS[stop].x, STOPS[stop].y],
            [STOPS[to].x, STOPS[to].y],
          ],
        });
        stop = to;
      }
      legs.push({
        kind: "ride",
        line: how.line,
        from: STOPS[start].name,
        to: STOPS[stop].name,
        stops: count,
        gap: line.gap.get(start),
        wait: line.gap.get(start) / 2,
        riding: ride,
        exact: ride + line.gap.get(start) / 2 + 2 * PLATFORM,
      });
    }
  }
  for (const leg of legs)
    leg.minutes =
      leg.kind === "ride"
        ? tenth(tenth(leg.riding) + tenth(leg.wait) + 2 * PLATFORM)
        : tenth(leg.exact);
  const sum = tenth(legs.reduce((n, leg) => n + leg.minutes, 0));
  return {
    exact: sum,
    total: wholeMinutes(sum),
    legs: legs.filter((leg) => leg.minutes > 0),
    steps,
  };
}

/** The stop nearest a point whose name starts with `name`. */
export const stopNear = (name, x, y) =>
  STOPS.filter((stop) => stop.name.startsWith(name)).sort(
    (a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y),
  )[0];

export const GRID = { cols: COLS, rows: ROWS, cell: CELL };
