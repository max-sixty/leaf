import { nextAnimation, cancelAnimation } from "/runtime/lib/frame-pass.js";

const ROWS = [["hat", "Hi-hat"], ["snare", "Snare"], ["kick", "Kick"]];
const COUNT = Array.from({ length: 16 }, (_, i) => (i % 4 ? " e&a"[i % 4] : String(i / 4 + 1)));
const SAY = COUNT.map((c, i) => (i % 4 ? `${Math.floor(i / 4) + 1} ${c === "&" ? "and" : c}` : c));
const $ = (id) => document.getElementById(id);
const host = () => $("groove");
const field = (name) => host().querySelector(`form [name="${name}"]`);

// What the page shows follows the playground (a preset under the pointer included);
// what is heard and edited follows the fields themselves.
const shown = (name) => host().getAttribute(`data-lf-playground-field-${name}`) ?? held(name);
const held = (name) =>
  name === "swung" ? host().querySelector('[name="swung"]:checked').value : field(name).value;
const read = (get) => ({
  hat: get("hat"), snare: get("snare"), kick: get("kick"),
  tempo: +get("tempo"), swing: +get("swing"), swung: get("swung"),
});

function set(name, value) {
  const f = field(name);
  f.value = value;
  f.dispatchEvent(new Event("input", { bubbles: true }));
}

/* ---------- timing: where each step falls, in beats ---------- */
function at(step, swing, swung) {
  const s = swing / 100, beat = Math.floor(step / 4), k = step % 4;
  return beat + (swung === "8ths"
    ? [0, s / 2, s, (1 + s) / 2][k]
    : [0, s / 2, 0.5, 0.5 + s / 2][k]);
}
const moves = (i, swung) => (swung === "8ths" ? i % 4 !== 0 : i % 2 === 1);

/* ---------- the grid ---------- */
function build() {
  const bar = $("bar");
  if (bar.firstElementChild) return;
  for (const h of [0, 1]) {
    const half = document.createElement("div");
    half.className = "half";
    half.innerHTML = `<svg class="staff" id="staff-${h + 1}" role="img" aria-label="Drum notation, beats ${h ? "3 and 4" : "1 and 2"}"></svg><span></span>`;
    for (let i = h * 8; i < h * 8 + 8; i++)
      half.insertAdjacentHTML("beforeend", `<span class="count" id="count-${i + 1}" data-step="${i}">${COUNT[i].replace("&", "&amp;")}</span>`);
    for (const [row, name] of ROWS) {
      half.insertAdjacentHTML("beforeend", `<span class="name"${h ? ' aria-hidden="true"' : ""}>${name}</span>`);
      for (let i = h * 8; i < h * 8 + 8; i++)
        half.insertAdjacentHTML("beforeend", `<button type="button" class="cell${i % 4 ? "" : " on-beat"}" id="${row}-${i + 1}" data-row="${row}" data-step="${i}" tabindex="${row === "hat" && !i ? 0 : -1}"><i></i></button>`);
    }
    bar.append(half);
  }
  sizes.observe(bar);
}

/* ---------- the notation ---------- */
// For each set of steps struck in a beat: [step, length in 16ths, rest?]
function rhythm(hits) {
  if (!hits.length) return [[0, 4, true]];
  const out = hits[0] ? [[0, hits[0], true]] : [];
  hits.forEach((k, n) => out.push([k, (hits[n + 1] ?? 4) - k, false]));
  return out;
}
const QUARTER_REST = "M-3-14 4-5C.5-1.5.5 1 5 7-1 4.5-3.5 8 1.5 14-6 10-6 3 .5 4L-4.5-2.500C-.5-6-.5-9.5-3-14Z";
const FLAG = "M0 0C1 7 9 9 6 21 7 14 3 11 0 10Z";
const REST_8 = '<circle cx="-3" cy="-4.5" r="2.4"/><path class="ln" stroke-width="1.4" d="M-3.5-2.600C0-1.8 3-4 4-6.500L0 10"/>';
const REST_16 = '<circle cx="-2" cy="-4.5" r="2.4"/><circle cx="-4.5" cy="4" r="2.4"/><path class="ln" stroke-width="1.4" d="M-2.5-2.600C1-1.8 4-4 5-6.500L-1 19M-5 5.900C-1.5 6.7 1 5 2.2 3"/>';

function drawStaff(h, g) {
  const svg = $(`staff-${h + 1}`);
  const W = svg.clientWidth, H = svg.clientHeight;
  if (!W) return;
  const stacked = innerWidth <= 760;
  const left = h && !stacked ? 0 : stacked ? 52 : 92;
  const col = (W - left) / 8, S = 10, top = H - 62;
  const Y = { hat: top - 5, snare: top + 15, kick: top + 35 };
  const x = (k) => left + (k + 0.5) * col;
  let s = "";
  for (let k = 0; k < 8; k++)
    s += `<rect class="beat" data-step="${h * 8 + k}" x="${left + k * col}" y="${top - 52}" width="${col}" height="${H - top + 52}"/>`;
  for (let l = 0; l < 5; l++) s += `<path class="ln" d="M0 ${top + l * S}H${W}"/>`;
  if (!h || stacked) {
    const c = stacked ? 7 : 12;
    s += `<path d="M${c} ${top + 10}h4v20h-4zM${c + 7} ${top + 10}h4v20h-4z"/>`;
    if (!h) for (const y of [19, 39])
      s += `<text x="${c + 26}" y="${top + y}" text-anchor="middle" style="font:800 25px/1 Georgia,'Times New Roman',serif">4</text>`;
  }
  if (!h) {
    const feel = g.swing === 50 ? "Straight" : `Swung ${g.swung}, ${g.swing}%`;
    s += `<g id="tempo-mark"><ellipse cx="7" cy="17" rx="5" ry="3.6" transform="rotate(-22 7 17)"/><path class="ln" stroke-width="1.4" d="M11.5 16V1"/><text x="19" y="19" style="font-size:15px;font-weight:650">= ${g.tempo}</text><text x="76" y="19" style="font-size:15px">${feel}</text></g>`;
  }
  if (h) s += `<path d="M${W - 4} ${top}h4v40h-4z"/><path class="ln" stroke-width="1.3" d="M${W - 8} ${top}v40"/><circle cx="${W - 13}" cy="${top + 15}" r="2"/><circle cx="${W - 13}" cy="${top + 25}" r="2"/>`;

  for (const b of [0, 1]) {
    const base = h * 8 + b * 4;
    const struck = [0, 1, 2, 3].filter((k) => ROWS.some(([r]) => g[r][base + k] !== "."));
    const parts = rhythm(struck);
    const notes = parts.filter((p) => !p[2]);
    const high = (k) => Math.min(...ROWS.filter(([r]) => g[r][base + k] !== ".").map(([r]) => Y[r]));
    const beam = notes.length > 1 ? Math.min(...notes.map(([k]) => high(k))) - 32 : null;
    for (const [k, len, rest] of parts) {
      const cx = x(b * 4 + k), n = base + k + 1;
      if (rest) {
        const shape = len === 4 ? `<path d="${QUARTER_REST}"/>` : len === 1 ? REST_16 : REST_8;
        s += `<g id="rest-${n}" transform="translate(${cx} ${top + (len === 4 ? 20 : 19)})">${shape}${len === 3 ? '<circle cx="9" cy="-4" r="1.9"/>' : ""}</g>`;
        continue;
      }
      const on = ROWS.filter(([r]) => g[r][base + k] !== ".");
      const low = Math.max(...on.map(([r]) => Y[r]));
      const tip = beam ?? high(k) - 32, sx = cx + 5.5;
      s += `<g id="note-${n}"><path class="ln" stroke-width="1.5" d="M${sx} ${low - 1}V${tip}"/>`;
      for (const [r] of on) {
        const loud = g[r][base + k] === "X", z = loud ? 1.35 : 1;
        // a loud head grows leftward, so it stays against the stem
        const hx = cx - (z - 1) * 5.5;
        s += r === "hat"
          ? `<path class="ln" stroke-width="${loud ? 3 : 1.8}" d="M${hx - 5 * z} ${Y[r] - 4.5 * z}l${10 * z} ${9 * z}m0 ${-9 * z}l${-10 * z} ${9 * z}"/>`
          : `<ellipse cx="${hx}" cy="${Y[r]}" rx="${6 * z}" ry="${4.3 * z}" transform="rotate(-20 ${hx} ${Y[r]})"/>`;
        if (len === 3) s += `<circle cx="${cx + 12}" cy="${Y[r]}" r="1.9"/>`;
      }
      if (on.some(([r]) => g[r][base + k] === "X"))
        s += `<path class="ln" stroke-width="1.9" d="M${cx - 5} ${Math.min(tip, top) - 15}l11 4.500l-11 4.5"/>`;
      if (beam === null && len < 4) {
        s += `<path transform="translate(${sx} ${tip})" d="${FLAG}"/>`;
        if (len === 1) s += `<path transform="translate(${sx} ${tip + 8})" d="${FLAG}"/>`;
      }
      s += "</g>";
    }
    if (beam !== null) {
      const sx = ([k]) => x(b * 4 + k) + 5.5;
      const plank = (a, z, y) => `<path d="M${a - 0.75} ${y}H${z + 0.75}v5H${a - 0.75}z"/>`;
      s += plank(sx(notes[0]), sx(notes.at(-1)), beam);
      notes.forEach((n, i) => {
        if (n[1] !== 1) return;
        if (notes[i + 1]?.[1] === 1) s += plank(sx(n), sx(notes[i + 1]), beam + 8);
        else if (notes[i - 1]?.[1] !== 1)
          // a lone 16th gets a stub: toward its partner inside the beam
          s += i ? plank(sx(n) - 10, sx(n), beam + 8) : plank(sx(n), sx(n) + 10, beam + 8);
      });
    }
  }
  svg.innerHTML = s;
}

/* ---------- drawing everything from the settings ---------- */
const swingWord = (p) =>
  p === 50 ? "straight" : p < 58 ? "light" : p < 65 ? "medium" : p < 69 ? "triplet feel" : "hard";

function draw() {
  const g = read(shown);
  for (const [row, name] of ROWS)
    for (let i = 0; i < 16; i++) {
      const c = $(`${row}-${i + 1}`), v = g[row][i];
      c.dataset.hit = v;
      c.setAttribute("aria-label", `${name}, ${SAY[i]}: ${v === "X" ? "loud" : v === "x" ? "hit" : "empty"}`);
    }
  const struck = (i) => ROWS.some(([r]) => g[r][i] !== ".");
  for (let i = 0; i < 16; i++) $(`count-${i + 1}`).classList.toggle("played", struck(i));
  const number = $("tempo-number");
  if (document.activeElement !== number) number.value = g.tempo;
  $("swing-word").textContent = `${g.swing}%, ${swingWord(g.swing)}`;
  const any = COUNT.some((_, i) => struck(i) && moves(i, g.swung));
  $("swing-note").textContent =
    g.swing === 50 || !COUNT.some((_, i) => struck(i)) ? ""
    : any ? `Each pair of ${g.swung} splits ${g.swing} : ${100 - g.swing}, so the second one comes late.`
    : g.swung === "16ths" ? "You won’t hear this swing yet: there are no hits on an e or an a. Add one, or swing the 8ths."
    : "You won’t hear this swing yet: every hit is on a beat.";
  $("summary").textContent = [
    `${g.tempo} bpm, ${g.swing === 50 ? "straight" : `${g.swung} swung ${g.swing}%`}.`,
    ...ROWS.map(([r, name]) => {
      const hits = [...g[r]].flatMap((v, i) => (v === "." ? [] : [(i % 4 ? Math.floor(i / 4) + 1 : "") + COUNT[i] + (v === "X" ? " loud" : "")]));
      return `${name}: ${hits.join(", ") || "none"}.`;
    }),
  ].join(" ");
  $("sent").textContent = host().hasAttribute("data-lf-playground-chosen")
    ? "Sent. The worksheet will use this pattern; change anything and send again to replace it." : "";
  drawStaff(0, g);
  drawStaff(1, g);
  light(lit);
}

/* ---------- sound ---------- */
let audio, out, noise, timer, frame, step, due, queue = [], lit = -1;

function open() {
  audio = new AudioContext();
  out = audio.createDynamicsCompressor();
  out.threshold.value = -8;
  // Headroom, so three loud drums together don't clip.
  const level = audio.createGain();
  level.gain.value = 0.47;
  out.connect(level).connect(audio.destination);
  noise = audio.createBuffer(1, audio.sampleRate / 2, audio.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}
function env(t, peak, length) {
  const g = audio.createGain();
  g.gain.setValueAtTime(peak, t);
  g.gain.exponentialRampToValueAtTime(0.0005, t + length);
  g.connect(out);
  return g;
}
function hiss(t, type, hz, peak, length) {
  const src = audio.createBufferSource(), f = audio.createBiquadFilter();
  src.buffer = noise;
  f.type = type;
  f.frequency.value = hz;
  src.connect(f).connect(env(t, peak, length));
  src.start(t, Math.random() * 0.2, length);
}
function tone(t, type, from, to, peak, length) {
  const o = audio.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + length * 0.4);
  o.connect(env(t, peak, length));
  o.start(t);
  o.stop(t + length);
}
const HIT = {
  kick(t, loud) {
    tone(t, "sine", loud ? 170 : 130, 48, loud ? 1 : 0.5, 0.32);
    hiss(t, "lowpass", 1800, loud ? 0.3 : 0.1, 0.02);
  },
  snare(t, loud) {
    tone(t, "triangle", 230, 170, loud ? 0.5 : 0.17, 0.13);
    hiss(t, "highpass", loud ? 1400 : 2000, loud ? 0.65 : 0.19, loud ? 0.2 : 0.13);
  },
  hat(t, loud) {
    hiss(t, "highpass", 7500, loud ? 0.5 : 0.16, loud ? 0.08 : 0.045);
  },
};
function schedule() {
  // A hidden tab's timer slows to a second, so it looks further ahead.
  const until = audio.currentTime + (document.hidden ? 1.6 : 0.12);
  if (due < audio.currentTime - 0.2) due = audio.currentTime + 0.05;
  while (due < until) {
    const g = read(held);
    for (const [r] of ROWS) if (g[r][step] !== ".") HIT[r](due, g[r][step] === "X");
    queue.push([due, step]);
    due += ((at(step + 1, g.swing, g.swung) - at(step, g.swing, g.swung)) * 60) / g.tempo;
    step = (step + 1) % 16;
  }
}
function light(i) {
  lit = i;
  for (const n of $("bar").querySelectorAll("[data-step]")) {
    const now = +n.dataset.step === i;
    if (n.tagName === "rect") n.classList.toggle("now", now);
    else n.toggleAttribute("data-now", now);
  }
}
function follow() {
  const now = audio.currentTime - (audio.outputLatency || 0);
  let next = lit;
  while (queue.length && queue[0][0] <= now) next = queue.shift()[1];
  if (next !== lit) light(next);
  frame = nextAnimation(follow);
}
async function play() {
  if (!audio) open();
  paint(true);
  await audio.resume();
  if (!$("play").hasAttribute("data-on") || timer) return;
  step = 0;
  queue = [];
  due = audio.currentTime + 0.06;
  schedule();
  timer = setInterval(schedule, 25);
  follow();
}
function stop() {
  clearInterval(timer);
  timer = 0;
  cancelAnimation(frame);
  audio?.suspend();
  // Drop what was already lined up, so the next Play starts clean.
  out?.disconnect();
  audio?.close();
  audio = undefined;
  paint(false);
  light(-1);
}
function paint(on) {
  $("play").toggleAttribute("data-on", on);
  $("play-word").textContent = on ? "Stop" : "Play";
}
document.addEventListener("visibilitychange", () => timer && schedule());

/* ---------- hands ---------- */
document.body.addEventListener("click", (e) => {
  if (e.target.closest("#play")) return $("play").hasAttribute("data-on") ? stop() : play();
  const cell = e.target.closest("#bar .cell");
  if (!cell) return;
  const { row, step: i } = cell.dataset, now = held(row);
  const next = { ".": "x", x: "X", X: "." }[now[i]];
  set(row, now.slice(0, +i) + next + now.slice(+i + 1));
  rove(cell);
});
function rove(cell) {
  for (const c of $("bar").querySelectorAll(".cell")) c.tabIndex = c === cell ? 0 : -1;
}
document.body.addEventListener("focusin", (e) => e.target.matches?.("#bar .cell") && rove(e.target));
document.body.addEventListener("keydown", (e) => {
  const cell = e.target.closest?.("#bar .cell");
  if (cell && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    let r = ROWS.findIndex(([n]) => n === cell.dataset.row), i = +cell.dataset.step;
    if (e.key === "ArrowLeft") i--;
    else if (e.key === "ArrowRight") i++;
    else if (e.key === "ArrowUp") r--;
    else if (e.key === "ArrowDown") r++;
    else if (e.key === "Home") i = 0;
    else if (e.key === "End") i = 15;
    else return;
    e.preventDefault();
    if (ROWS[r] && i >= 0 && i < 16) $(`${ROWS[r][0]}-${i + 1}`).focus();
  }
  // Enter in the speed box settles the number; it doesn't send the pattern.
  if (e.target.id === "tempo-number" && e.key === "Enter") {
    e.preventDefault();
    settle(e.target);
  }
});
function settle(box) {
  const n = Math.round(Math.min(200, Math.max(40, +box.value || +held("tempo"))));
  box.value = n;
  if (String(n) !== held("tempo")) set("tempo", n);
}
document.body.addEventListener("input", (e) => {
  // While typing, follow only a whole speed in range ("12" on the way to "120" waits).
  if (e.target.id === "tempo-number" && e.target.value !== "" && e.target.checkValidity()) set("tempo", e.target.value);
});
document.body.addEventListener("change", (e) => e.target.id === "tempo-number" && settle(e.target));

const sizes = new ResizeObserver(() => draw());
const watch = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  build();
  watch.observe(host(), { attributes: true });
  draw();
});
