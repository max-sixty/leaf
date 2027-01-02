// The tank, as plain arithmetic. No page code here.
export const DAYS = 60;
export const WATER = 50; // litres of water in a "60-litre" tank once gravel and a gap at the top are in
export const TAP_NITRATE = 20; // mg/L
export const SAFE = { tox: [0.1, 0.5], nitrate: [40, 80] };
export const ROOM = { roomy: Math.floor(WATER / 1.5), full: WATER };

// cm: full-grown length. shop: length when bought, if it still has most of its growing to do.
export const FISH = {
  neon:      { one: "neon tetra", many: "neon tetras", cm: 3.5, min: 6, temp: [20, 26], small: true, fit: true, level: 0.5 },
  harlequin: { one: "harlequin rasbora", many: "harlequin rasboras", cm: 4.5, min: 6, temp: [22, 27], small: true, fit: true, level: 0.38 },
  cory:      { one: "pygmy cory", many: "pygmy corys", cm: 2.5, min: 8, temp: [22, 26], small: true, fit: true, level: 0.86 },
  danio:     { one: "zebra danio", many: "zebra danios", cm: 4.5, min: 5, temp: [18, 25], small: true, fit: true, level: 0.25 },
  guppym:    { one: "male guppy", many: "male guppies", cm: 3.5, min: 1, temp: [20, 28], small: true, fit: true, level: 0.2 },
  guppyf:    { one: "female guppy", many: "female guppies", cm: 5, min: 1, temp: [20, 28], small: true, fit: true, level: 0.3 },
  gourami:   { one: "honey gourami", many: "honey gouramis", cm: 5, min: 1, temp: [22, 27], fit: true, level: 0.3 },
  betta:     { one: "male betta", many: "male bettas", cm: 6, min: 1, temp: [24, 28], fit: true, level: 0.22 },
  bristle:   { one: "bristlenose pleco", many: "bristlenose plecos", cm: 13, shop: 5, min: 1, temp: [21, 26], fit: false, needs: "75 litres or more", level: 0.9 },
  goldfish:  { one: "goldfish", many: "goldfish", cm: 20, shop: 6, min: 1, temp: [10, 21], fit: false, needs: "60 litres of water each, and more as they grow", level: 0.55, feed: 0.03, eats: true },
  angel:     { one: "angelfish", many: "angelfish", cm: 15, shop: 5, min: 1, temp: [24, 28], fit: false, needs: "a far taller tank", level: 0.5, eats: true },
};
export const FILTER = { small: 15, matched: 40, large: 90 }; // mg of ammonia-nitrogen a full-grown filter can clear a day

const grams = (cm) => 0.012 * cm ** 3;
const FRY_DAYS = [25, 50], FRY_EACH = 10;
export const fryBy = (plan, day) => (plan.guppyf || 0) * FRY_EACH * FRY_DAYS.filter((d) => d <= day).length;

// mg of ammonia-nitrogen the fish give off on a day: feed x 45% protein x 0.092
export function waste(plan, day) {
  let feed = 0;
  for (const [key, f] of Object.entries(FISH)) {
    const cm = f.shop ? f.shop + day / 30 : f.cm;
    feed += (plan[key] || 0) * grams(cm) * (f.feed || 0.02);
  }
  feed += fryBy(plan, day) * grams(1.2) * 0.05;
  return feed * 1000 * 0.45 * 0.092;
}

export function simulate(plan) {
  const cap = FILTER[plan.filter];
  const ready = plan.start === "ready";
  let a = 0, n = 0, no3 = TAP_NITRATE;
  let b1 = ready ? cap * 0.7 : 0.3, b2 = ready ? cap * 0.7 : 0.15;
  const K = 0.08, dt = 0.02, steps = Math.round(1 / dt);
  const days = [{ day: 0, ammonia: 0, nitrite: 0, nitrate: no3 }];
  for (let day = 1; day <= DAYS; day++) {
    const p = waste(plan, day);
    for (let s = 0; s < steps; s++) {
      const ua = a / (K + a), un = n / (K + n);
      const r1 = b1 * ua, r2 = b2 * un;
      a = Math.max(0, a + ((p - r1) / WATER) * dt);
      n = Math.max(0, n + ((r1 - r2) / WATER) * dt);
      no3 += (r2 / WATER) * 4.43 * dt;
      b1 += b1 * (0.34 * ua * (1 - b1 / cap) - 0.01) * dt;
      b2 += b2 * (0.27 * un * (1 - b2 / cap) - 0.01) * dt;
    }
    // The day's reading is taken before the bucket comes out.
    days.push({ day, ammonia: a, nitrite: n * 3.28, nitrate: no3, change: plan.every > 0 && day % plan.every === 0 });
    if (plan.every > 0 && day % plan.every === 0) {
      const k = plan.amount / 100;
      a *= 1 - k; n *= 1 - k; no3 = no3 * (1 - k) + TAP_NITRATE * k;
    }
  }
  return days;
}

const grade = (v, [mind, fix]) => (v >= fix ? 2 : v >= mind ? 1 : 0);
export const dayLevel = (d) => Math.max(grade(d.ammonia, SAFE.tox), grade(d.nitrite, SAFE.tox), grade(d.nitrate, SAFE.nitrate));
export const count = (key, n) => `${n} ${n === 1 ? FISH[key].one : FISH[key].many}`;
const list = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const cap1 = (s) => s[0].toUpperCase() + s.slice(1);

export function judge(plan, days) {
  const have = Object.keys(FISH).filter((k) => plan[k] > 0);
  const total = have.reduce((s, k) => s + plan[k], 0);
  const cm = have.reduce((s, k) => s + plan[k] * FISH[k].cm, 0);
  const big = have.filter((k) => !FISH[k].fit);
  const checks = {};

  checks.room = big.length
    ? [2, `${cap1(list(big.map((k) => FISH[k].many)))} outgrow this tank. ${big.length === 1 ? `They need ${FISH[big[0]].needs}.` : "Leave them at the shop."}`]
    : cm > ROOM.full ? [2, `${Math.round(cm)} cm of grown fish. Take out ${Math.ceil(cm - ROOM.roomy)} cm to be comfortable.`]
    : cm > ROOM.roomy ? [1, `${Math.round(cm)} cm of grown fish: full. Add no more.`]
    : [0, `${Math.round(cm)} cm of grown fish; the cautious limit is ${ROOM.roomy}.`];

  const lonely = have.filter((k) => plan[k] < FISH[k].min);
  checks.company = lonely.length
    ? [2, `${cap1(list(lonely.map((k) => FISH[k].many)))} need a group: at least ${list(lonely.map((k) => String(FISH[k].min)))}.`]
    : [0, "Every kind has the company it needs."];

  const lo = Math.max(...have.map((k) => FISH[k].temp[0])), hi = Math.min(...have.map((k) => FISH[k].temp[1]));
  const eaters = have.filter((k) => FISH[k].eats), prey = have.filter((k) => FISH[k].small);
  checks.mix = plan.betta > 1 ? [2, "Two male bettas fight. Keep one."]
    : plan.betta && (plan.guppym || plan.guppyf || plan.gourami) ? [2, "A male betta may attack guppies and gouramis."]
    : eaters.length && prey.length ? [2, `Grown ${list(eaters.map((k) => FISH[k].many))} eat fish this small.`]
    : lo > hi ? [2, "No one temperature suits them all."]
    : plan.guppyf ? [1, `Females usually arrive pregnant: perhaps ${fryBy(plan, DAYS)} young by day 60.`]
    : plan.gourami > 2 ? [1, "Male gouramis squabble. One or two is calmer."]
    : [0, have.length ? `Peaceful together at ${lo === hi ? lo : `${lo}–${hi}`} °C.` : "Nobody to quarrel yet."];

  const first = (key, line) => days.find((d) => d[key] >= line)?.day;
  const peak = (key) => Math.max(...days.map((d) => d[key]));
  const bad = [["ammonia", first("ammonia", SAFE.tox[1])], ["nitrite", first("nitrite", SAFE.tox[1])]].filter((x) => x[1]).sort((x, y) => x[1] - y[1]);
  const tox = Math.max(peak("ammonia"), peak("nitrite"));
  const badDays = days.filter((d) => d.ammonia >= SAFE.tox[1] || d.nitrite >= SAFE.tox[1]).length;
  const overrun = waste(plan, DAYS) > FILTER[plan.filter] * 0.85;
  checks.filter = bad.length
    ? [2, `Poisonous ${bad[0][0]} by day ${bad[0][1]}; ${badDays} unsafe days. ${plan.start === "now" ? "Run the filter in first." : overrun ? "Too much waste for this filter." : "Fit a bigger filter."}`.trim()]
    : tox >= SAFE.tox[0] ? [1, `A test kit would pick up ${peak("nitrite") > peak("ammonia") ? "nitrite" : "ammonia"}. ${plan.start === "now" ? "Run the filter in first." : "A bigger filter would clear it."}`]
    : [0, "It clears the fishes’ waste every day."];

  const nit = peak("nitrate");
  checks.water = [grade(nit, SAFE.nitrate), grade(nit, SAFE.nitrate) === 0
    ? `Nitrate peaks at ${Math.round(nit)} mg/L, under the 40 line.`
    : `Nitrate reaches ${Math.round(nit)} mg/L. Change more water, or more often.`];

  const level = total ? Math.max(...Object.values(checks).map((c) => c[0])) : 0;
  const firstBad = days.find((d) => dayLevel(d) === 2)?.day;
  let title, line;
  const fixes = Object.values(checks).filter((c) => c[0] === 2).length;
  if (!total) { title = "An empty tank"; line = "Add some fish to see how two months go."; }
  else if (firstBad) { title = `Unsafe water by day ${firstBad}`; line = fixes > 1 ? `${fixes} things to fix before buying these fish.` : "One thing to fix before buying these fish."; }
  else if (level === 2) { title = "Clean water, wrong fish for this tank"; line = `The water lasts two months, but ${fixes > 1 ? `${fixes} things need` : "one thing needs"} fixing.`; }
  else if (level === 1) { title = "Gets through two months, with a catch"; line = Object.values(checks).filter((c) => c[0] === 1).length > 1 ? "Read the lines marked ! before you buy." : "Read the line marked ! before you buy."; }
  else { title = "Healthy for the full two months"; line = `${total} fish, with room and clean water for all of them.`; }
  return { total, cm, level, title, line, checks, lonely };
}
