/* The long drawing: the sea's height through the weeks, with the reef it covers and
 * leaves, day and night behind it, and the weather as far as it is forecast.
 *
 * Time runs along it at `day` px to the day, except that the chosen day stands open:
 * `opening` widens it smoothly, so its hours can be read and pressed while the weeks
 * either side keep their shape. Everything drawn, and every label the page lays over it,
 * is placed by `xAt` and `yAt`. */
import { DAY, dayKey, fromLocal, HOUR } from "./clock.js";
import { pathOn } from "./shore.js";

/* Where a time stands, in px from the start of the year. `open` is the opened moment and
 * `wide` how many px it adds. */
export function scaleOf({ from, day, open, wide }) {
  const reach = 7 * HOUR;
  const bend = (u) => (u <= -1 ? 0 : u >= 1 ? 1 : (u - u ** 3 / 3 + 2 / 3) * 0.75);
  const xAt = (ms) => ((ms - from) / DAY) * day + wide * bend((ms - open) / reach);
  const msAt = (x) => {
    let a = from + ((x - wide) / day) * DAY - DAY;
    let b = from + ((x + wide) / day) * DAY + DAY;
    for (let i = 0; i < 40; i++) {
      const mid = (a + b) / 2;
      if (xAt(mid) < x) a = mid;
      else b = mid;
    }
    return (a + b) / 2;
  };
  return { xAt, msAt };
}

/* A repeatable number from 0 to 1 for a whole number. */
export const chance = (n) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const smooth = (x) => {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return chance(i) * (1 - u) + chance(i + 1) * u;
};
/* How far the rock stands over or under its ledge's height, in feet. */
const crag = (ms, seed, rough) => {
  const h = ms / HOUR + seed * 1000;
  return (
    ((smooth(h * 0.9) - 0.5) * 0.9 +
      (smooth(h * 2.7) - 0.5) * 0.5 +
      (smooth(h * 8) - 0.5) * 0.22) *
    rough
  );
};

export function inksOf(element) {
  const style = getComputedStyle(element);
  const inks = {};
  for (const name of [
    "sky",
    "dim",
    "night",
    "sea",
    "shoal",
    "deep",
    "drowned",
    "foam",
    "rain",
    "light",
    "lit",
    "rock-1",
    "rock-2",
    "rock-3",
    "rock-4",
    "rock-lit",
    "bare",
    "cliff",
    "ink",
    "paper",
    "held",
    "life-1",
    "life-2",
    "life-3",
    "moon",
    "moon-dark",
  ])
    inks[name] = style.getPropertyValue(`--${name}`).trim();
  return inks;
}

/* Where a day's light falls: its own hours, or on a closed day wide enough to be seen. */
const beamOf = (view, at) => {
  const [a, b] = [at(view.arrive), at(view.off)];
  const more = Math.max(0, 11 - (b - a)) / 2;
  return [a - more, b + more];
};

/* The hours worth lighting: a day that is good by the rules she has now, whatever a
 * held one was held by, or one she went on. */
const shows = (view, known) =>
  known.trips.has(view.low.id) || (view.off > known.now && view.ok);

/* The strip as it shows from `cam` px, `width` by `height`. */
export function paintStrip(ctx, scene) {
  const {
    width,
    height,
    cam,
    scale,
    yAt,
    place,
    ledges,
    inks,
    chosen,
    views,
    known,
    plans,
  } = scene;
  const { xAt, msAt } = scale;
  const at = (ms) => xAt(ms) - cam;
  const { curve, suns } = place;
  const first = Math.max(known.from, msAt(cam - 40));
  const last = Math.min(known.until, msAt(cam + width + 40));
  const days = known.days
    .map((day, i) => ({ ...day, i }))
    .filter(({ noon }) => noon > first - DAY && noon < last + DAY);

  ctx.fillStyle = inks.night;
  ctx.fillRect(0, 0, width, height);
  for (const { i } of days) {
    const { dawn, sunrise, sunset, dusk } = suns[i];
    ctx.fillStyle = inks.dim;
    ctx.fillRect(at(dawn), 0, at(dusk) - at(dawn), height);
    ctx.fillStyle = inks.sky;
    ctx.fillRect(at(sunrise), 0, at(sunset) - at(sunrise), height);
  }

  // The hours she could be there, lit from the top of the sky to the rock.
  const beams = views
    .map((view) => view.search ?? view)
    .filter(
      (view) =>
        view.arrive && view.off > first && view.arrive < last && shows(view, known),
    );
  for (const view of beams) {
    ctx.fillStyle = view.why && !known.trips.has(view.low.id) ? inks.dim : inks.light;
    const [a, b] = beamOf(view, at);
    ctx.fillRect(a, 0, b - a, height);
  }

  paintMoons(ctx, scene, at, first, last);
  paintRain(ctx, scene, first, last);

  // One reading of the sea and the rock for each px drawn.
  const xs = [];
  const sea = [];
  const ms = [];
  for (let x = -4; x <= width + 4; x += 2) {
    const t = msAt(x + cam);
    xs.push(x);
    ms.push(t);
    sea.push(yAt(curve.at(Math.min(known.until - HOUR, Math.max(known.from, t)))));
  }
  const top = (level) => () => {
    ctx.beginPath();
    ctx.moveTo(xs[0], height);
    xs.forEach((x, i) => ctx.lineTo(x, level(i)));
    ctx.lineTo(xs.at(-1), height);
    ctx.closePath();
  };
  const seaPath = top((i) => sea[i]);

  const strata = strataOf(ledges);
  const rockTop = (stratum) =>
    top((i) => yAt(stratum.ft + crag(ms[i], stratum.seed, stratum.rough)));
  // Bare rock.
  strata.forEach((stratum, n) => {
    ctx.fillStyle = inks[`rock-${Math.min(4, n + 1)}`];
    rockTop(stratum)();
    ctx.fill();
  });
  // The same rock in the light of the hours that count.
  if (beams.length) {
    ctx.save();
    ctx.beginPath();
    for (const view of beams)
      if (!view.why || known.trips.has(view.low.id)) {
        const [a, b] = beamOf(view, at);
        ctx.rect(a, 0, b - a, height);
      }
    ctx.clip();
    ctx.fillStyle = inks["rock-lit"];
    rockTop(strata[0])();
    ctx.fill();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = inks["rock-4"];
    for (const stratum of strata.slice(1)) {
      rockTop(stratum)();
      ctx.fill();
    }
    ctx.restore();
  }
  paintLife(ctx, scene, at, first, last);

  // The sea over it, and the rock seen through the sea.
  ctx.fillStyle = inks.sea;
  seaPath();
  ctx.fill();
  ctx.save();
  seaPath();
  ctx.clip();
  ctx.fillStyle = inks.drowned;
  rockTop(strata[1])();
  ctx.fill();
  ctx.fillStyle = inks.deep;
  rockTop({ ft: -2.3, seed: 9, rough: 0.7 })();
  ctx.fill();
  ctx.restore();

  paintWaves(ctx, scene, xs, ms, sea);

  // Where a sea running a foot over the table would stand, on the opened day.
  if (chosen?.early) {
    ctx.save();
    ctx.beginPath();
    let begun = false;
    const [a, b] = [chosen.low.ms - 4.6 * HOUR, chosen.low.ms + 4.6 * HOUR];
    xs.forEach((x, i) => {
      if (ms[i] < a || ms[i] > b) return;
      const y = yAt(curve.at(ms[i]) + 1);
      begun ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      begun = true;
    });
    ctx.strokeStyle = inks.shoal;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();
  }

  // The height that counts, right across.
  const line = Math.round(yAt(scene.height0)) + 0.5;
  ctx.fillStyle = inks.ink;
  ctx.globalAlpha = 0.55;
  ctx.fillRect(0, line - 0.5, width, 1);
  ctx.globalAlpha = 1;

  // Now, from under the days' flags down to the shore.
  const here = at(known.now);
  if (here > 0 && here < width) {
    ctx.fillStyle = inks.ink;
    ctx.fillRect(Math.round(here), 56, 1, height - 56);
  }

  paintShore(ctx, scene);

  // Each day she holds, between two red lines down to the water.
  ctx.fillStyle = inks.held;
  for (const { from, to } of plans)
    if (to > first && from < last)
      for (const ms of [from, to]) {
        const x = Math.round(at(ms));
        ctx.fillRect(x - 1, 0, 2, yAt(curve.at(ms)));
      }
}

/* The shore at the left edge: a stair of her ledges, each at its own height, going down
 * into the sea. */
function paintShore(ctx, { ledges, yAt, inks, shore, height }) {
  const treads = ledges.map(({ ft }) => ft).sort((a, b) => b - a);
  const run = (i) => shore * (0.88 + (0.24 * i) / treads.length);
  ctx.fillStyle = inks.cliff;
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(0, yAt(treads[0] + 2.1));
  const rise = yAt(treads[0] + 2.1);
  const land = yAt(treads[0]);
  for (let k = 0; k <= 8; k++) {
    const u = k / 8;
    ctx.lineTo(
      shore * 0.52 * u + chance(k + 40) * 7,
      rise + (land - rise) * u ** 1.6 - chance(k + 3) * 6,
    );
  }
  treads.forEach((ft, i) => {
    const y = yAt(ft);
    ctx.lineTo(run(i) - 7, y);
    ctx.lineTo(run(i), y + 5);
    const next = i + 1 < treads.length ? yAt(treads[i + 1]) : height;
    ctx.lineTo(run(i) + chance(i) * 4, (y + next) / 2);
  });
  ctx.lineTo(run(treads.length) + 6, yAt(treads.at(-1)) + 40);
  ctx.lineTo(run(treads.length) + 22, height);
  ctx.closePath();
  ctx.fill();
}

const strataOf = (ledges) => {
  const heights = ledges.map(({ ft }) => ft).sort((a, b) => b - a);
  return [
    // Over the way back stand the high rocks, which only the top of the tide covers.
    { ft: heights[0] + 1.3, seed: 1, rough: 2.1 },
    { ft: heights[0], seed: 7, rough: 0.7 },
    ...heights.slice(1).map((ft, i) => ({ ft, seed: i + 2, rough: 0.34 })),
  ];
};

function paintMoons(ctx, { known, place, inks, moonY, width }, at, first, last) {
  for (const { ms, phase } of known.moons) {
    if (ms < first - HOUR || ms > last + HOUR) continue;
    // By day the sun hides it.
    const sun = place.suns[Math.round((ms - known.days[0].noon) / DAY)];
    if (sun && ms > sun.sunrise && ms < sun.sunset) continue;
    const x = at(ms);
    const r = 7;
    // One the edge would cut waits until it is wholly in.
    if (x < r + 3 || x > width - r - 3) continue;
    ctx.fillStyle = inks["moon-dark"];
    ctx.beginPath();
    ctx.arc(x, moonY, r, 0, Math.PI * 2);
    ctx.fill();
    // The lit part: half the disc, and an ellipse that adds to it or takes from it.
    const waxing = phase < 0.5;
    const k = Math.cos(phase * 2 * Math.PI);
    ctx.fillStyle = inks.moon;
    ctx.beginPath();
    ctx.arc(x, moonY, r, -Math.PI / 2, Math.PI / 2, !waxing);
    ctx.ellipse(
      x,
      moonY,
      Math.abs(k) * r,
      r,
      0,
      Math.PI / 2,
      -Math.PI / 2,
      waxing === k > 0,
    );
    ctx.fill();
  }
}

/* Rain falls as it does in a print: fine slanting lines, more of them the harder it
 * rains, leaning as far as the wind blows. */
function paintRain(ctx, { place, scale, cam, yAt, inks, width }, first, last) {
  const { forecast } = place;
  if (first > forecast.windEnds) return;
  const floor = yAt(-1);
  ctx.strokeStyle = inks.rain;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  const each = 9; // px between the places a line may fall
  for (let n = Math.floor(cam / each) - 30; n * each < cam + width + 60; n++) {
    const ms = scale.msAt(n * each);
    const rain = forecast.rainAt(ms);
    if (!rain || rain < 0.004 || chance(n) > 0.12 + rain * 2.2) continue;
    const slope = (forecast.windAt(ms) ?? 0) / 90;
    const top = 62 + chance(n * 7) * 70;
    const foot = Math.min(floor, top + 50 + chance(n * 3) * 120);
    const x = n * each - cam;
    ctx.moveTo(x - (top - 62) * slope, top);
    ctx.lineTo(x - (foot - 62) * slope, foot);
  }
  ctx.stroke();
}

/* The waves that are forecast, standing on the tide: the higher they are, the higher drawn.
 * Past the last hour of the forecast the sea is drawn flat, since only the tide is known. */
function paintWaves(ctx, { place, scale, cam, yAt, inks, width }, xs, ms, sea) {
  const { forecast } = place;
  const end = scale.xAt(forecast.seaEnds) - cam;
  const begin = scale.xAt(forecast.from) - cam;
  const foot = yAt(0) - yAt(1);
  if (end > 0 && begin < width) {
    // The sea stands as far over the tide as the waves run, its top edge in crests.
    const long = 19;
    const tops = xs.map((x, i) => {
      const high = x > begin && x < end ? forecast.wavesAt(ms[i]) : null;
      if (high === null) return sea[i];
      const at = (x + cam) / long;
      const u = at - Math.floor(at);
      const crest = 1 - Math.abs(Math.sin(Math.PI * (u ** 1.35 + 0.5) + Math.PI / 2));
      const up = high * 0.21 * foot;
      return sea[i] - up * (0.68 + (0.22 + 0.2 * chance(Math.round(at))) * crest);
    });
    ctx.fillStyle = inks.shoal;
    ctx.beginPath();
    xs.forEach((x, i) => (i ? ctx.lineTo(x, tops[i]) : ctx.moveTo(x, tops[i])));
    for (let i = xs.length - 1; i >= 0; i--) ctx.lineTo(xs[i], sea[i] + 0.5);
    ctx.fill();
    ctx.strokeStyle = inks.foam;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    ctx.beginPath();
    xs.forEach((x, i) => {
      if (x < begin || x > end) return;
      if (x - 2 < begin || i === 0) ctx.moveTo(x, tops[i]);
      else ctx.lineTo(x, tops[i]);
    });
    ctx.stroke();
  }
  // The edge of the water.
  ctx.beginPath();
  xs.forEach((x, i) => (i ? ctx.lineTo(x, sea[i]) : ctx.moveTo(x, sea[i])));
  ctx.strokeStyle = inks.foam;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

/* What lives on the rock, each at the height it lives at: it shows when the sea has
 * fallen that far. */
const LIVES = {
  path: "mussel",
  pools: "crab",
  anemones: "anemone",
  stars: "star",
  reef: "kelp",
};
function paintLife(
  ctx,
  { ledges, place, yAt, inks, scale, cam, width },
  at,
  first,
  last,
) {
  for (const { id, ft } of ledges) {
    const kind = LIVES[id];
    for (const turn of place.lows) {
      if (turn.ms < first - 6 * HOUR || turn.ms > last + 6 * HOUR || turn.v > ft - 0.1)
        continue;
      const room = at(turn.ms + HOUR) - at(turn.ms - HOUR);
      const count = Math.round(Math.min(26, 2 + room / 9));
      for (let k = 0; k < count; k++) {
        const seed = Math.floor(turn.ms / 60000) + k * 97 + ft * 1000;
        const ms = turn.ms + (chance(seed) - 0.5) * 8 * HOUR;
        const v = ft - 0.08 - chance(seed + 1) * 0.45;
        const x = at(ms);
        if (x < -10 || x > width + 10 || place.curve.at(ms) > v - 0.05) continue;
        const wide = (at(ms + HOUR) - at(ms - HOUR)) / 2;
        draw[kind](ctx, x, yAt(v), Math.min(6.5, 1.4 + wide / 12), inks, seed);
      }
    }
  }
}

const draw = {
  mussel(ctx, x, y, r, inks, seed) {
    ctx.fillStyle = inks["life-1"];
    ctx.beginPath();
    ctx.ellipse(
      x,
      y,
      r * 0.42,
      r * 0.85,
      (chance(seed + 2) - 0.5) * 1.6,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  },
  crab(ctx, x, y, r, inks) {
    ctx.strokeStyle = inks["life-1"];
    ctx.lineWidth = Math.max(0.8, r * 0.22);
    ctx.beginPath();
    ctx.arc(x, y, r * 0.55, Math.PI, 0);
    ctx.closePath();
    for (const side of [-1, 1]) {
      ctx.moveTo(x + side * r * 0.5, y);
      ctx.lineTo(x + side * r, y + r * 0.45);
    }
    ctx.stroke();
  },
  anemone(ctx, x, y, r, inks) {
    ctx.strokeStyle = inks["life-2"];
    ctx.lineWidth = Math.max(0.8, r * 0.24);
    ctx.beginPath();
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      ctx.moveTo(x + Math.cos(a) * r * 0.35, y + Math.sin(a) * r * 0.35);
      ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    ctx.stroke();
  },
  star(ctx, x, y, r, inks, seed) {
    const turn = chance(seed + 3) * 2;
    ctx.fillStyle = inks["life-3"];
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = turn + (i / 10) * Math.PI * 2;
      const d = i % 2 ? r * 0.42 : r * 1.15;
      ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
    }
    ctx.closePath();
    ctx.fill();
  },
  kelp(ctx, x, y, r, inks, seed) {
    ctx.strokeStyle = inks["life-2"];
    ctx.lineWidth = Math.max(0.8, r * 0.26);
    ctx.beginPath();
    for (const d of [-0.5, 0, 0.5]) {
      const bend = (chance(seed + d * 10) - 0.5) * r;
      ctx.moveTo(x + d * r, y + r * 0.9);
      ctx.quadraticCurveTo(x + d * r + bend, y, x + d * r * 1.6 - bend * 0.4, y - r);
    }
    ctx.stroke();
  },
};

// ---- The year --------------------------------------------------------------------------

export const CLOCK = { from: 300, to: 1260 }; // 5 in the morning to 9 at night

/* The year in one print: a column (or on a phone a row) for each day, a line down it for
 * each part of the day, and in each spot the sea's height then. */
export function paintYear(
  ctx,
  { across, along, dpr, tall, known, settled, views, plans, inks, chosen },
) {
  const { place, height } = settled;
  const days = known.days.length;
  const lines = Math.max(60, Math.round(across));
  const image = new ImageData(tall ? lines : days, tall ? days : lines);
  const tones = Object.fromEntries(
    ["sky", "shoal", "sea", "deep", "night", "bare"].map((n) => [
      n,
      rgb(inks[n] ?? inks.lit),
    ]),
  );
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const step = (CLOCK.to - CLOCK.from) / lines;
  const tonesFor = (path) => {
    const dayTones = [
      [height, tones.bare],
      [path, mix(tones.sky, tones.shoal, 0.35)],
      [3.2, tones.shoal],
      [4.8, mix(tones.shoal, tones.sea, 0.55)],
      [99, tones.sea],
    ];
    const nightTones = dayTones.map(([v, tone], i) => [
      v,
      i ? mix(tone, tones.deep, 0.72) : mix(tone, tones.deep, 0.55),
    ]);
    return { dayTones, nightTones };
  };
  const lit = rgb(inks.lit);
  const vermilion = rgb(inks.held);
  const windows = new Map();
  for (const view of views.map((one) => one.search ?? one))
    if (view.arrive && shows(view, known))
      windows.set(view.low.day, [...(windows.get(view.low.day) ?? []), view]);
  const booked = new Map(plans.map((plan) => [plan.day, plan]));
  for (let d = 0; d < days; d++) {
    const day = known.days[d];
    const { dayTones, nightTones } = tonesFor(pathOn(settled, day.key));
    const { sunrise, sunset } = place.suns[d];
    const zero = day.noon - 12 * 3600000;
    const mine = windows.get(d);
    const plan = booked.get(d);
    for (let l = 0; l < lines; l++) {
      const ms = zero + (CLOCK.from + (l + 0.5) * step) * 60000;
      const v = place.curve.at(ms);
      const light = ms > sunrise && ms < sunset;
      let tone = (light ? dayTones : nightTones).find(([to]) => v < to)[1];
      if (mine)
        for (const view of mine) if (ms >= view.arrive && ms < view.off) tone = lit;
      if (plan && ms >= plan.from && ms < plan.to) tone = vermilion;
      const i = 4 * (tall ? d * lines + l : l * days + d);
      image.data[i] = tone[0];
      image.data[i + 1] = tone[1];
      image.data[i + 2] = tone[2];
      image.data[i + 3] = 255;
    }
  }
  const sheet = new OffscreenCanvas(image.width, image.height);
  sheet.getContext("2d").putImageData(image, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(sheet, 0, 0, ctx.canvas.width, ctx.canvas.height);
}

const probe = () => {
  const canvas = new OffscreenCanvas(1, 1);
  return canvas.getContext("2d", { willReadFrequently: true });
};
let one = null;
const colours = new Map();
function rgb(colour) {
  if (!colours.has(colour)) {
    one ??= probe();
    one.fillStyle = colour;
    one.fillRect(0, 0, 1, 1);
    colours.set(colour, [...one.getImageData(0, 0, 1, 1).data.slice(0, 3)]);
  }
  return colours.get(colour);
}

export { dayKey, fromLocal };
