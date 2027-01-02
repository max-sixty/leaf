import { nextRender } from "/runtime/lib/frame-pass.js";

const W = 1400, H = 1008, N = W * H;
const WALL = { white: "#efe8da", clay: "#cf9f8a", ochre: "#d3aa5c", sage: "#a3ad91", mist: "#93a7b3", green: "#2f4a3f", ink: "#2c3a52" };
const GROUT = { white: "#eeece6", sand: "#c4ae8d", lightgrey: "#bab9b5", midgrey: "#817f7c", charcoal: "#393a3c" };
const METAL = { brass: [0.93, 0.7, 0.34], chrome: [0.8, 0.82, 0.85] };
const TILE = [0.8, 0.785, 0.74];
const NAMES = {
  wall: { white: "Warm white", clay: "Clay pink", ochre: "Ochre", sage: "Sage", mist: "Blue-gray", green: "Deep green", ink: "Ink blue" },
  size: { "100x100": "square 4 × 4 in", "75x150": "metro 3 × 6 in", "65x200": "slim 2½ × 8 in", "300x600": "large 12 × 24 in" },
  lay: { stacked: "stacked", brick: "in a brick pattern", upright: "upright", herringbone: "in herringbone" },
  grout: { white: "white", sand: "sand", lightgrey: "light gray", midgrey: "mid gray", charcoal: "charcoal" },
};
const LIGHT = {
  morning: { rgb: [1, 0.985, 0.95], k: 4.6, close: 1.35 },
  evening: { rgb: [1, 0.79, 0.55], k: 3.6, close: 1.15 },
};
const lin = (hex) => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const hash = (a, b) => { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 24) & 255; };

/* Distance in mm from a wall position to the nearest tile edge, and which tile it is. */
const JOINT = 3, SHADE = 0.8;
let tileId = 0;
function tiler(size, lay) {
  const [w, l] = size.split("x").map((n) => +n + JOINT);
  const cell = (x, y, cw, ch, shift) => {
    const row = Math.floor(y / ch), sx = x + (shift ? row * shift : 0), col = Math.floor(sx / cw);
    const a = sx - col * cw, b = y - row * ch;
    tileId = hash(col, row);
    return Math.min(a, cw - a, b, ch - b);
  };
  if (lay === "stacked") return (x, y) => cell(x, y, l, w, 0);
  if (lay === "upright") return (x, y) => cell(x, y, w, l, 0);
  if (lay === "brick") return (x, y) => cell(x, y, l, w, size === "300x600" ? l / 3 : l / 2);
  const r = Math.SQRT1_2;
  return (X, Y) => {
    const x = (X + Y) * r, y = (Y - X) * r;
    const i0 = (x / w + y / w) / 2, j0 = (x / l - y / l) / 2;
    for (let i = Math.floor(i0 - (l / w + 1) / 2); i <= i0 + (l / w + 1) / 2 + 1; i++)
      for (let j = Math.floor(j0) - 1; j <= j0 + 1; j++) {
        const px = x - i * w - j * l, py = y - i * w + j * l;
        if (px >= 0 && px < l && py >= 0 && py < w) { tileId = hash(i, j); return Math.min(px, l - px, py, w - py); }
        const qx = px - l, qy = py - w + l;
        if (qx >= 0 && qx < w && qy >= 0 && qy < l) { tileId = hash(i + 999, j); return Math.min(qx, w - qx, qy, l - qy); }
      }
    return 0;
  };
}
/* Share of a pixel `f` mm across that grout covers, `d` mm from the tile's edge. */
const groutShare = (d, f) => { const h = JOINT / 2; return Math.max(0, Math.min(1, (Math.min(h, d + f / 2) - Math.max(-h, d - f / 2)) / f)); };

/* ---------- the baked rooms ---------- */
async function pixels(src) {
  const im = new Image(); im.src = src; await im.decode();
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(im, 0, 0);
  return g.getImageData(0, 0, W, H).data;
}
const SQ = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 3 * 2.5);
async function load(name) {
  const at = `/page/room/${name}`;
  const res = await fetch(`${at}.bin`);
  if (!res.ok) throw new Error(`${at}.bin: ${res.status}`);
  const [buf, m, ms, e, es] = await Promise.all([
    new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(),
    pixels(`${at}-morning.jpg`), pixels(`${at}-morning-shine.jpg`), pixels(`${at}-evening.jpg`), pixels(`${at}-evening-shine.jpg`),
  ]);
  const raw = new Uint8Array(buf), id = raw.subarray(0, N);
  const un = (o) => { const a = new Uint16Array(N); for (let y = 0, i = 0; y < H; y++) for (let x = 0, v = 0; x < W; x++, i++) { v = (v + raw[o + i] + raw[o + N + i] * 256) & 65535; a[i] = v; } return a; };
  const u = un(N), v = un(3 * N), foot = new Float32Array(N);
  for (let i = 0; i < N; i++) { // mm across one pixel
    const t = id[i], a = id[i + 1] === t ? i + 1 : i - 1, b = id[i + W] === t ? i + W : i - W;
    foot[i] = Math.max(0.05, Math.min(400, Math.max(Math.hypot(u[a] - u[i], v[a] - v[i]), b >= 0 ? Math.hypot(u[b] - u[i], v[b] - v[i]) : 0) / 10 || 0.05));
  }
  return { name, id, u, v, foot, morning: [m, ms], evening: [e, es], tiles: new Map() };
}
function tileMap(room, size, lay, step) {
  const key = `${size} ${lay} ${step}`;
  let t = room.tiles.get(key);
  if (t) return t;
  const f = tiler(size, lay), share = new Uint8Array(N), which = new Uint8Array(N);
  for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
    const i = y * W + x;
    if ((room.id[i] & 31) !== 1) continue;
    const d = f(room.u[i] / 10, room.v[i] / 10);
    which[i] = tileId; share[i] = groutShare(d, room.foot[i] * step) * 255;
  }
  t = { share, which };
  if (room.tiles.size > 7) room.tiles.delete(room.tiles.keys().next().value);
  room.tiles.set(key, t);
  return t;
}
const TONE = {};
const TL = 32768;
const toneOf = (k) => Uint8ClampedArray.from({ length: TL }, (_, i) => 255 * (1 - Math.exp(-k * (i / 8192))) ** (1 / 2.2));
// The close-up is exposed a little brighter, as a camera would.
for (const [n, { k, close }] of Object.entries(LIGHT)) TONE[n] = { room: toneOf(k), close: toneOf(k * close) };

function paint(canvas, room, s, light, step = 1) {
  const g = canvas.getContext("2d"), cw = Math.floor(W / step), ch = Math.floor(H / step), img = g.createImageData(cw, ch), out = img.data;
  const { id, u, v } = room, [E, S] = room[light], t = tileMap(room, s.size, s.lay, step);
  // Grout sits below the tile face, so it is a little in shade.
  const c = lin(WALL[s.wall] ?? s.own), gr = lin(GROUT[s.grout]).map((n) => n * SHADE), me = METAL[s.taps], L = LIGHT[light].rgb, tone = TONE[light][room.name];
  const MAT = [c, TILE, [0.83, 0.82, 0.8], [0.36, 0.35, 0.33], [0.4, 0.235, 0.125], [0.85, 0.845, 0.83], [0.76, 0.75, 0.73], [0.7, 0.66, 0.58], [0.9, 0.88, 0.84], [0.9, 0.9, 0.88], [0.1, 0.1, 0.1], [0.1, 0.1, 0.1], [0.82, 0.82, 0.8], [0.05, 0.05, 0.05], [0.8, 0.79, 0.76], [0.2, 0.075, 0.02], [0.05, 0.04, 0.03]];
  for (let y = 0, o = 0; y < ch; y++) for (let x = 0; x < cw; x++, o += 4) {
    const i = y * step * W + x * step, tag = id[i], m = tag & 31, mt = (tag >> 5) & 3, j = i * 4, a = MAT[m];
    const e0 = SQ[E[j]], e1 = SQ[E[j + 1]], e2 = SQ[E[j + 2]];
    let sh = SQ[S[j]], k = 1, q = 0;
    if (m === 1) { q = t.share[i] / 255; const r = t.which[i] / 255; k = 0.955 + 0.07 * r; sh *= (1 - q) * (0.75 + 0.5 * r); }
    else if (m === 3) { const a1 = u[i] % 3000, b1 = v[i] % 3000; k = (a1 < 30 || b1 < 30 ? 0.72 : 0.94 + 0.12 * (hash((u[i] / 3000) | 0, (v[i] / 3000) | 0) / 255)); }
    else if (m === 4) { const z = v[i] / 10 + 5 * Math.sin(u[i] / 1900) + 2 * Math.sin(u[i] / 430 + 1); k = 0.92 + 0.09 * Math.sin(z * 0.55) + 0.06 * Math.sin(z * 1.9 + 1.3); }
    for (let n = 0; n < 3; n++) {
      const al = m === 1 ? a[n] * k * (1 - q) + gr[n] * q : a[n] * k;
      let r = (al * (e0 + c[n] * (e1 + c[n] * e2)) + sh) * L[n];
      for (let b = 0; b < mt; b++) r *= me[n];
      if (tag & 128) r *= 0.88;
      const z = (r * 8192) | 0;
      out[o + n] = tone[z < TL ? z : TL - 1];
    }
    out[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}

/* ---------- small drawings of each option ---------- */
const css = (c, k = 1) => `rgb(${c.map((n) => Math.round(255 * Math.min(1, n * k) ** (1 / 2.2))).join()})`;
function swatch(canvas, size, lay, grout, mmAcross, left = 0, below = 0) {
  const g = canvas.getContext("2d"), { width: w, height: h } = canvas, img = g.createImageData(w, h), f = tiler(size, lay), mm = mmAcross / w, gr = lin(GROUT[grout]).map((n) => n * SHADE);
  // A joint thinner than a pixel and a half would vanish in a picture this small.
  const foot = mm, grow = Math.max(0, mm * 1.5 - JOINT) / 2;
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
    const d = f(x * mm + mm / 2 - left, (h - y) * mm - mm / 2 - below) - grow, k = 0.95 + 0.08 * (tileId / 255), q = d < 0 ? 1 : groutShare(d, foot);
    for (let n = 0; n < 3; n++) img.data[o + n] = 255 * (Math.min(1, TILE[n] * k * 1.12) * (1 - q) + gr[n] * q) ** (1 / 2.2);
    img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}
function crop(canvas, source) { // the real taps, cut from the close-up
  canvas.getContext("2d").drawImage(source, 0.17 * W, 0.25 * H, 0.62 * W, 0.62 * W * canvas.height / canvas.width, 0, 0, canvas.width, canvas.height);
}

/* ---------- following the choices ---------- */
const $ = (id) => document.getElementById(id);
const host = () => $("bathroom");
const read = () => {
  const f = (n) => host().getAttribute(`data-lf-playground-field-${n}`);
  return { wall: f("wall"), own: /^#[0-9a-f]{6}$/i.test(f("own-color") ?? "") ? f("own-color") : "#b7a6c4", size: f("size"), lay: f("lay"), grout: f("grout"), taps: f("taps"), light: f("light") || "morning", shot: f("shot") || "room" };
};
const rooms = {};
const scratch = document.createElement("canvas"); scratch.width = W; scratch.height = H;
const last = {};
const once = (key, value, fn) => { if (last[key] !== value) { last[key] = value; fn(); } };
const say = (id, words) => { if ($(id).textContent !== words) $(id).textContent = words; };

function words(s) {
  const square = s.size === "100x100", large = s.size === "300x600";
  const lay = square && s.lay === "herringbone" ? "diagonally" : square && s.lay === "upright" ? "stacked" : NAMES.lay[s.lay];
  say("summary", `${s.wall === "own" ? `Walls in your own color, ${s.own}` : `${NAMES.wall[s.wall]} walls`}; ${NAMES.size[s.size]} tiles laid ${lay}; ${NAMES.grout[s.grout]} grout; ${s.taps} taps.`);
  say("light-note", s.light === "morning"
    ? "With no window, morning is the ceiling light alone: neutral white, 4000 K. Screens shift color, so check a paint and tile sample in the room before you buy."
    : "Evening is the two mirror lights alone: warm white, 2700 K. Screens shift color, so check a paint and tile sample in the room before you buy.");
  const [w, l] = s.size.split("x").map((n) => +n + JOINT), per = 1e6 / (w * l), line = (per * (w + l)) / 1000;
  const spare = s.lay === "herringbone" || large ? 15 : 10;
  const note = square && s.lay === "herringbone" ? "Squares can’t herringbone; they turn into a diagonal grid."
    : square && s.lay === "upright" ? "Square tiles look the same upright as stacked."
    : s.lay === "herringbone" ? "Every edge needs angled cuts, so it’s the slowest to lay."
    : large && s.lay === "brick" ? "Drawn overlapping by a third: at half, long tiles’ slight bow shows at the corners."
    : s.lay === "stacked" || s.lay === "upright" ? "Lines this straight show up a wall that isn’t."
    : "Brick is the most forgiving of uneven walls.";
  say("tile-note", `About ${per < 10 ? per.toFixed(1) : Math.round(per)} tiles and ${Math.round(line)} m of grout line per square meter (${per < 10 ? 5 : Math.round(per * 0.929)} tiles per 10 sq ft), plus ${spare}% spare. ${note}`);
}

let queued = false;
function draw() {
  queued = false;
  const s = read();
  if (!s.size) return;
  words(s);
  $("parts-room").hidden = s.shot !== "room"; $("parts-close").hidden = s.shot !== "close";
  for (const c of document.querySelectorAll("canvas[data-size]")) once(c.dataset.size, 1, () => swatch(c, c.dataset.size, "stacked", "midgrey", 660, 28, 58));
  once("lays", s.size + s.grout, () => { for (const c of document.querySelectorAll("canvas[data-lay]")) swatch(c, s.size, c.dataset.lay, ["white", "lightgrey"].includes(s.grout) ? "midgrey" : s.grout, s.size === "300x600" ? 1900 : 620); });
  once("grouts", s.size + s.lay, () => { for (const c of document.querySelectorAll("canvas[data-grout]")) swatch(c, s.size === "300x600" ? "75x150" : s.size, s.lay, c.dataset.grout, 170); });
  const look = [s.wall, s.wall === "own" ? s.own : "", s.size, s.lay, s.grout, s.taps, s.light].join();
  const room = rooms[s.shot];
  if (room) { once("room", look + s.shot, () => paint($("room-canvas"), room, s, s.light)); say("room-status", ""); }
  else if (!failed) say("room-status", "Drawing the room…");
  $("room-canvas").setAttribute("aria-label", `${s.shot === "room" ? "The bathroom" : "The basin and taps, close up"} by ${s.light} light. ${$("summary").textContent}`);
  if (rooms.room) once("starts", s.light, () => {
    for (const b of document.querySelectorAll("#starts button")) paint(b.querySelector("canvas"), rooms.room, Object.fromEntries(new URLSearchParams(b.value)), s.light, 8);
  });
  if (rooms.close) once("taps", s.light, () => {
    for (const taps of ["brass", "chrome"]) { paint(scratch, rooms.close, { wall: "white", size: "300x600", lay: "stacked", grout: "white", taps }, s.light); crop(document.querySelector(`canvas[data-taps=${taps}]`), scratch); }
  });
}
const ask = () => { if (!queued) { queued = true; nextRender(draw); } };

let failed = false;
const ready = (async () => {
  rooms.room = await load("room"); ask();
  rooms.close = await load("close"); ask();
})().catch((error) => {
  failed = true; console.error(error);
  say("room-status", "The room picture didn’t load. Reload the page to try again; your choices are kept.");
});
document.body.dispatchEvent(Object.assign(new Event("pending-task", { bubbles: true, composed: true }), { complete: ready }));

const watch = new MutationObserver(ask);
document.addEventListener("lf-page-interface", () => {
  watch.observe(host(), { attributes: true });
  for (const k of Object.keys(last)) delete last[k];
  ask();
});
// Opening or changing your own color also chooses it.
for (const type of ["click", "input"]) document.body.addEventListener(type, (event) => {
  if (event.target.name !== "own-color" || !event.isTrusted) return;
  const own = document.querySelector('#wall-own input[value="own"]');
  if (!own.checked) { own.checked = true; own.dispatchEvent(new Event("input", { bubbles: true })); own.dispatchEvent(new Event("change", { bubbles: true })); }
});
