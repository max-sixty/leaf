import { Focus } from "/runtime/leaf.js";
import { nextAnimation } from "/runtime/lib/frame-pass.js";

const $ = (id) => document.getElementById(id);
const NAMES = ["gravity", "jump", "hang", "coyote", "cut"];
const TILE = 32, W = 28, H = 40, RUN = 260, ACCEL = 2600, STEP = 1 / 240, TAP = 0.08;

// ---- settings ----
let now = { gravity: 900, jump: 480, hang: 120, coyote: 80, cut: 20 };
let before = { ...now };
const playingBefore = () => $("scene").elements.play.value === "before";
const active = () => (playingBefore() ? before : now);

function readSettings() {
  for (const name of NAMES) {
    const field = $(name);
    // Half-typed or out-of-range numbers leave the last good one in play.
    if (field.value !== "" && field.checkValidity()) now[name] = Number(field.value);
    $(`${name}-slider`).value = now[name];
  }
  before = JSON.parse($("before").value);
}

// ---- the jump as arithmetic, for the chart and the table ----
function shape({ gravity: g, jump: v, hang, cut }, release = Infinity) {
  const early = Math.min(release, v / g);
  const y1 = v * early - (g * early * early) / 2;
  const v1 = early < v / g ? (v - g * early) * (1 - cut / 100) : 0;
  const top = early + v1 / g;
  const height = y1 + (v1 * v1) / (2 * g);
  const fall = top + hang / 1000;
  const air = fall + Math.sqrt((2 * height) / g);
  const at = (t) =>
    t < early ? v * t - (g * t * t) / 2
    : t < top ? y1 + v1 * (t - early) - (g * (t - early) ** 2) / 2
    : t < fall ? height
    : Math.max(0, height - (g * (t - fall) ** 2) / 2);
  return { height, air, at };
}
const tiles = (px) => (px / TILE).toFixed(1);
const ceilTo = (x, steps) => steps.find((s) => s >= x) ?? Math.ceil(x);

function drawFacts() {
  const rows = [
    ["now", "Now, held", shape(now)],
    ["tap", "Now, quick tap", shape(now, TAP)],
    ["before", "Before, held", shape(before)],
  ];
  $("facts").innerHTML = rows.map(([k, label, s]) =>
    `<tr id="fact-${k}"><th scope="row"><svg class="key" viewBox="0 0 22 8" aria-hidden="true"><path class="c-${k}" d="M0 4H22"/></svg>${label}</th><td>${tiles(s.height)} tiles</td><td>${s.air.toFixed(2)} s</td></tr>`).join("");
  const held = rows[0][2];
  $("summary").textContent = `Held: ${tiles(held.height)} tiles high, ${held.air.toFixed(2)} s in the air`;

  const maxT = ceilTo(Math.max(...rows.map((r) => r[2].air)), [0.5, 1, 1.5, 2, 3, 4, 6, 8, 12]);
  const maxY = ceilTo(Math.max(...rows.map((r) => r[2].height)) / TILE, [2, 5, 10, 20, 40, 80, 120]);
  const X = (t) => 30 + (t / maxT) * 380, Y = (h) => 126 - (h / TILE / maxY) * 112;
  const line = ([k, , s]) => {
    let d = "";
    for (let i = 0; i <= 120; i++) {
      const t = (i / 120) * s.air;
      d += `${i ? "L" : "M"}${X(t).toFixed(1)} ${Y(s.at(t)).toFixed(1)}`;
    }
    return `<path id="curve-${k}" class="c-${k}" d="${d}"><title>${rows.find((r) => r[0] === k)[1]}</title></path>`;
  };
  $("curve-plot").innerHTML = `<svg viewBox="0 0 430 152" role="img" aria-label="Jump height in tiles over seconds; the table beside it gives the values">
    ${[0, 0.5, 1].map((f) => `<path class="axis" d="M30 ${Y(f * maxY * TILE)}H410"/><text x="24" y="${Y(f * maxY * TILE) + 4}" text-anchor="end">${f * maxY}</text><text x="${X(f * maxT)}" y="147" text-anchor="middle">${+(f * maxT).toFixed(2)} s</text>`).join("")}
    <text x="36" y="12">tiles</text>
    ${line(rows[2])}${line(rows[1])}${line(rows[0])}</svg>`;
}

// ---- the level ----
const box = (r) => ({ x: +r.getAttribute("x"), y: +r.getAttribute("y"), w: +r.getAttribute("width"), h: +r.getAttribute("height") });
let solids = [], ledges = [];
const START = { x: 40, y: 384 - H, vx: 0, vy: 0, ground: true, face: 1, jumping: false, cuttable: false, hang: 0, edge: Infinity };
let hero = { ...START };
const held = { left: false, right: false, jump: false };
let pressed = false, released = false, clock = 0;
let trail = null, trails = [], flight = null;
let note = "";

function jump(p, late) {
  hero.vy = -p.jump;
  hero.ground = false;
  hero.jumping = hero.cuttable = true;
  hero.hang = 0;
  hero.edge = Infinity;
  flight = { from: hero.y, top: hero.y, at: clock, late, cutAt: null };
  trail = { d: "", next: clock };
  trails = [trail, ...trails].slice(0, 2);
}

function step(p) {
  clock += STEP;
  if (pressed) {
    if (hero.ground) jump(p, 0);
    else if (!hero.jumping && hero.edge * 1000 <= p.coyote) jump(p, hero.edge);
    else if (!hero.jumping && hero.edge < 0.5)
      note = `Too late: you pressed jump ${Math.round(hero.edge * 1000)} ms after the edge, and coyote time is ${p.coyote} ms`;
  }
  if (released && hero.cuttable && hero.vy < 0) {
    hero.vy *= 1 - p.cut / 100;
    hero.cuttable = false;
    if (flight) flight.cutAt = clock - flight.at;
  }
  pressed = released = false;

  const want = (held.right - held.left) * RUN;
  const dv = want - hero.vx;
  hero.vx += Math.sign(dv) * Math.min(Math.abs(dv), ACCEL * STEP);
  if (want) hero.face = Math.sign(want);

  // across
  hero.x = Math.max(0, Math.min(960 - W, hero.x + hero.vx * STEP));
  for (const s of solids)
    if (hero.y + H > s.y + 0.01 && hero.y < s.y + s.h && hero.x + W > s.x && hero.x < s.x + s.w) {
      hero.x = hero.x + W / 2 < s.x + s.w / 2 ? s.x - W : s.x + s.w;
      hero.vx = 0;
    }

  // up and down
  const foot = hero.y + H;
  const over = (s) => hero.x + W > s.x && hero.x < s.x + s.w;
  if (hero.ground) {
    if (![...solids, ...ledges].some((s) => over(s) && Math.abs(s.y - foot) < 0.01)) {
      hero.ground = false;
      hero.jumping = false;
      hero.vy = 0;
      hero.edge = 0;
    }
  }
  if (!hero.ground) {
    hero.edge += STEP;
    if (hero.hang > 0) hero.hang -= STEP;
    else {
      const was = hero.vy;
      // A jump reaches its top inside this step: stop exactly there and hold.
      const tops = hero.jumping === true && was + p.gravity * STEP >= 0;
      const t = tops ? Math.max(0, -was / p.gravity) : STEP;
      hero.y += was * t + (p.gravity * t * t) / 2;
      hero.vy = tops ? 0 : was + p.gravity * STEP;
      if (tops) {
        hero.jumping = "past the top";
        hero.cuttable = false;
        hero.hang = p.hang / 1000;
      }
    }
    for (const s of solids)
      if (hero.vy < 0 && over(s) && hero.y < s.y + s.h && foot > s.y + s.h) {
        hero.y = s.y + s.h;
        hero.vy = 0;
        hero.jumping = "past the top";
      }
    for (const s of [...solids, ...ledges])
      if (hero.vy >= 0 && over(s) && foot <= s.y + 0.01 && hero.y + H >= s.y) {
        hero.y = s.y - H;
        hero.vy = 0;
        hero.ground = true;
        hero.jumping = hero.cuttable = false;
        hero.hang = 0;
        land();
        break;
      }
    if (hero.y > 480) {
      hero = { ...START };
      if (flight) note = "Fell in the gap";
      flight = trail = null;
    }
  }
  if (flight) flight.top = Math.min(flight.top, hero.y);
  if (trail && clock >= trail.next) {
    trail.d += `M${(hero.x + W / 2).toFixed(1)} ${(hero.y + H / 2).toFixed(1)}h0`;
    trail.next += 1 / 30;
  }
}

function land() {
  trail = null;
  if (!flight) return;
  const { from, top, at, late, cutAt } = flight;
  note = `Last jump${playingBefore() ? " (Before)" : ""}: ${tiles(from - top)} tiles high, ${(clock - at).toFixed(2)} s in the air`;
  if (cutAt !== null) note += `, let go at ${cutAt.toFixed(2)} s`;
  if (late) note += `, ${Math.round(late * 1000)} ms after the edge`;
  flight = null;
}

function draw() {
  const old = playingBefore();
  const off = hero.y + H < 0;
  $("hero").innerHTML = off
    ? `<g class="${old ? "before" : ""}" transform="translate(${hero.x + W / 2} 6)"><path class="hero-body" d="M0 0l10 14h-20z"/></g>`
    : `<g class="${old ? "before" : ""}" transform="translate(${hero.x.toFixed(2)} ${hero.y.toFixed(2)})"><rect class="hero-body" width="${W}" height="${H}" rx="7"/><rect class="hero-eye" x="${hero.face > 0 ? 13 : 4}" y="10" width="4" height="8" rx="2"/><rect class="hero-eye" x="${hero.face > 0 ? 20 : 11}" y="10" width="4" height="8" rx="2"/></g>`;
  $("trails").innerHTML = trails.map((t, i) => `<path id="trail-${i ? "previous" : "last"}" class="trail ${i ? "old" : ""}" d="${t.d || "M-9-9"}"/>`).join("");
  const words = note || "Each dot of a jump’s trail is 1/30 s, so bunched dots are slow";
  if ($("last-jump").textContent !== words) $("last-jump").textContent = words;
  const hint = old ? "Playing with Before" : "Click here, or press an arrow key, to play";
  if ($("start-hint").textContent !== hint) $("start-hint").textContent = hint;
}

// The loop runs only while something moves, and starts again on the next key.
let looping = false, last = 0, owed = 0;
function wake() {
  if (looping) return;
  looping = true;
  last = performance.now();
  owed = 0;
  nextAnimation(tick);
}
function tick(time) {
  owed += Math.max(0, Math.min(0.1, (time - last) / 1000));
  last = time;
  const p = active();
  for (; owed >= STEP; owed -= STEP) step(p);
  draw();
  if (hero.ground && !hero.vx && !held.left && !held.right && !pressed) looping = false;
  else nextAnimation(tick);
}

// ---- keys ----
const ACTION = { ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right", ArrowUp: "jump", KeyW: "jump", Space: "jump" };
const down = new Map(); // key code -> action, so two keys for one action don't cancel
let dragging = false;
function hold(key, action) {
  if (down.has(key)) return;
  down.set(key, action);
  if (action === "jump" && !held.jump) pressed = true;
  held[action] = true;
  wake();
}
function letGo(key) {
  const action = down.get(key);
  if (!action) return;
  down.delete(key);
  if ([...down.values()].includes(action)) return;
  held[action] = false;
  if (action === "jump") released = true;
  wake();
}
const letAllGo = () => [...down.keys()].forEach(letGo);
const toStage = () => Focus.to($("stage"), "move");

document.body.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const t = event.target;
  const stage = t === $("stage");
  const inside = t.closest?.("#jump-tuning");
  if (!stage && !inside && t !== document.body) return;
  const arrow = event.code.startsWith("Arrow");
  if (t.type === "number") {
    if (event.key === "Enter") { event.preventDefault(); toStage(); }
    return;
  }
  if (t.type === "radio" && arrow) return;
  if (t.type === "range" && arrow && !dragging) return;
  const button = t.closest?.("button, input[type=radio], summary");
  if (button && event.code === "Space") return;
  // With nothing focused, only the running keys and Space start play; letters stay Leaf's.
  if (!stage && !inside && !["ArrowLeft", "ArrowRight", "Space"].includes(event.code)) return;
  if (stage && !event.repeat && event.code === "KeyR") {
    hero = { ...START }; trails = []; flight = trail = null; note = ""; draw();
    event.preventDefault();
    return;
  }
  if (stage && !event.repeat && event.code === "KeyX") {
    event.preventDefault();
    $("scene").querySelector(`[value=${playingBefore() ? "now" : "before"}]`).click();
    return;
  }
  const action = ACTION[event.code];
  if (!action) return;
  event.preventDefault();
  if (!event.repeat) hold(event.code, action);
  if (!stage && t.type !== "range") toStage();
});
document.body.addEventListener("keyup", (event) => {
  if (down.has(event.code)) event.preventDefault();
  letGo(event.code);
});
addEventListener("blur", letAllGo);
document.body.addEventListener("focusin", (event) => {
  if (!event.target.closest?.("#jump-tuning") || event.target.type === "number") letAllGo();
});

// A pointer on a slider, preset or switch hands the keys straight back to the game.
document.body.addEventListener("pointerdown", (event) => {
  const t = event.target;
  if (t.closest?.(".slide")) dragging = true;
  const pad = t.closest?.("[data-hold]");
  if (pad) { event.preventDefault(); pad.setPointerCapture(event.pointerId); hold(`pad-${event.pointerId}`, pad.dataset.hold); }
});
for (const type of ["pointerup", "pointercancel"])
  document.body.addEventListener(type, (event) => {
    letGo(`pad-${event.pointerId}`);
    if (!dragging) return;
    dragging = false;
    toStage();
  });
document.body.addEventListener("click", (event) => {
  const t = event.target;
  if (t.closest?.("#keep")) {
    before = { ...now };
    $("before").value = JSON.stringify(before);
    $("before").dispatchEvent(new Event("input", { bubbles: true }));
  }
  if (event.detail && t.closest?.("#presets button, #keep, #scene label")) toStage();
});

document.body.addEventListener("input", (event) => {
  const t = event.target;
  if (!t.closest?.("#jump-tuning")) return;
  if (t.matches(".slide")) {
    const field = $(t.dataset.for);
    field.value = t.value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  readSettings();
  // Changing a number means trying it, so stop playing with Before.
  if (NAMES.includes(t.name) && playingBefore() && changedSincePlay()) {
    const radio = $("scene").querySelector("[value=now]");
    radio.checked = true;
    radio.dispatchEvent(new Event("input", { bubbles: true }));
  }
  seen = JSON.stringify(now);
  drawFacts();
  draw();
});
let seen = "";
const changedSincePlay = () => seen !== "" && seen !== JSON.stringify(now);

function start() {
  solids = [...document.querySelectorAll("#stage .solid")].map(box);
  ledges = [...document.querySelectorAll("#stage .ledge")].map(box);
  readSettings();
  seen = JSON.stringify(now);
  drawFacts();
  draw();
}
start();
document.addEventListener("lf-page-interface", start);
