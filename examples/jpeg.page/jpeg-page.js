import { analyse, roundTrip, block } from "/page/jpeg.js";
import { nextRender } from "/runtime/lib/frame-pass.js";

const W = 451,
  H = 300,
  COLS = 57,
  ROWS = 38,
  GAIN = 4;
const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
let a,
  trip,
  frame = 0;

const say = (element, words) => {
  if (element.textContent !== words) element.textContent = words;
};
const set = (input, value) => {
  if (input.value !== value) input.value = value;
};
const quality = () => Number($("quality").value);
const chosen = () => $("chosen").value.split(",").map(Number);
const partId = (r, c, q) => `block:r${r}c${c}-q${q}`;
const parse = (id) => /^block:r(\d+)c(\d+)-q(\d+)$/.exec(id)?.slice(1).map(Number);
const name = (r, c, q) => `Block row ${r}, column ${c}, at quality ${q}`;
const inside = ([r, c, q]) =>
  r >= 1 && r <= ROWS && c >= 1 && c <= COLS && q >= 1 && q <= 100;

const cells = { out: [], lost: [] };
const cell = (r, c, kind = "out") => cells[kind][(r - 1) * COLS + c - 1];

function build() {
  for (const box of document.querySelectorAll("#pictures .picture")) {
    if (box.firstChild) continue;
    const kind = box.dataset.picture,
      canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const over = document.createElement("div");
    over.className = "cells";
    cells[kind] = [];
    for (let i = 0; i < ROWS * COLS; i++) {
      const d = document.createElement("div");
      d.dataset.at = `${Math.floor(i / COLS) + 1},${(i % COLS) + 1}`;
      cells[kind].push(d);
      over.append(d);
    }
    box.append(canvas, over);
  }
  // Each block is a place Leaf can put a comment. The id carries the quality in view,
  // so a question says what the asker was looking at.
  const record = (r, c, q, el) => ({
    id: partId(r, c, q),
    element: el,
    label: name(r, c, q),
  });
  for (const host of document.querySelectorAll("#pictures lf-blocks")) {
    const kind = host.querySelector(".picture").dataset.picture;
    host.lfParts = {
      read: () => {
        const [r, c] = chosen();
        return cell(r, c, kind) ? [record(r, c, quality(), cell(r, c, kind))] : [];
      },
      find: (id) => {
        const p = parse(id);
        return p && inside(p) && cell(p[0], p[1], kind)
          ? record(...p, cell(p[0], p[1], kind))
          : null;
      },
      at: (node) => {
        const hit = node === host ? null : node.closest?.("[data-at]");
        if (!hit && node !== host) return null;
        const [r, c] = hit ? hit.dataset.at.split(",").map(Number) : chosen();
        const el = hit ?? cell(r, c, kind);
        return el ? record(r, c, quality(), el) : null;
      },
      label: (id) => {
        const p = parse(id);
        return p ? name(...p) : null;
      },
      reveal: (id) => {
        const p = parse(id);
        if (!p || !inside(p)) return;
        set($("quality"), String(p[2]));
        choose(p[0], p[1]);
        draw();
      },
      focus: (id) => {
        const p = parse(id);
        if (p && inside(p)) choose(p[0], p[1]);
      },
    };
  }
}

const context = (kind) =>
  document.querySelector(`[data-picture="${kind}"] canvas`).getContext("2d");
function lostPixels(from, to) {
  const out = new Uint8ClampedArray(from.length);
  for (let i = 0; i < out.length; i++)
    out[i] = i % 4 === 3 ? 255 : 128 + GAIN * (from[i] - to[i]);
  return out;
}

function draw() {
  frame = 0;
  if (!a) return;
  const q = quality();
  if (trip?.quality !== q) {
    trip = roundTrip(a, q);
    trip.lost = lostPixels(a.rgba, trip.rgba);
  }
  say($("quality-value"), String(q));
  $("quality").style.setProperty("--part", (q - 1) / 99);
  say(
    $("totals"),
    `About ${(trip.bytes / 1000).toFixed(1)} kB, ${Math.round((W * H * 3) / trip.bytes)}× smaller than raw. ` +
      `${(100 * trip.zero).toFixed(0)}% of pattern amounts are now zero.`,
  );
  context("out").putImageData(
    new ImageData($("peek").checked ? a.rgba : trip.rgba, W, H),
    0,
    0,
  );
  context("lost").putImageData(new ImageData(trip.lost, W, H), 0, 0);
  say(
    document.querySelector("#blocks figcaption strong"),
    $("peek").checked ? "Original" : "Decoded JPEG",
  );
  inspect();
}
const schedule = () => {
  frame ||= nextRender(draw);
};

function tile(label, rgba, b) {
  const wrap = document.createElement("div"),
    p = document.createElement("p"),
    cv = document.createElement("canvas");
  p.textContent = label;
  cv.width = cv.height = 8;
  cv.getContext("2d").putImageData(
    new ImageData(rgba, W, H),
    -b.x0,
    -b.y0,
    b.x0,
    b.y0,
    b.w,
    b.h,
  );
  wrap.append(p, cv);
  return wrap;
}
function grid(label, values, levels) {
  const wrap = document.createElement("div"),
    p = document.createElement("p"),
    g = document.createElement("div");
  p.textContent = label;
  g.className = "grid8";
  values.forEach((v, i) => {
    const s = document.createElement("span");
    s.textContent = Math.round(v) || 0;
    s.className = levels[i] ? "kept" : "gone";
    g.append(s);
  });
  wrap.append(p, g);
  return wrap;
}
let inspected = "";
function inspect() {
  if (!trip) return;
  const [r, c] = chosen(),
    now = `${r},${c},${trip.quality}`;
  if (now === inspected && $("grids").firstChild && cell(r, c).matches(".chosen"))
    return;
  inspected = now;
  const b = block(a, trip, r, c);
  for (const el of document.querySelectorAll(".cells > .chosen"))
    el.classList.remove("chosen");
  cell(r, c)?.classList.add("chosen");
  cell(r, c, "lost")?.classList.add("chosen");
  say($("block-name"), `Block row ${r}, column ${c}`);
  say(
    $("block-facts"),
    `Keeps ${b.y.kept} of 64 brightness patterns in ${b.y.bits} bits, and ${b.cb.kept + b.cr.kept} of 128 for color. RMS error ${b.rmse.toFixed(1)}.`,
  );
  $("tiles").replaceChildren(
    tile("Original", a.rgba, b),
    tile("Decoded", trip.rgba, b),
    tile("Thrown away × 4", trip.lost, b),
  );
  $("grids").replaceChildren(
    grid("Brightness patterns, broad to fine", b.y.coef, b.y.levels),
    grid("÷ quality’s step size", b.y.q, b.y.levels),
    grid("Rounded: what’s stored", b.y.levels, b.y.levels),
  );
}
function choose(r, c) {
  set($("chosen"), `${clamp(r, 1, ROWS)},${clamp(c, 1, COLS)}`);
  inspect();
}

document.body.addEventListener("input", (e) => {
  if (e.target.matches("#quality, #peek")) schedule();
});
document.body.addEventListener("click", (e) => {
  const hit = e.target.closest?.("#pictures [data-at]");
  if (hit) choose(...hit.dataset.at.split(",").map(Number));
});
document.body.addEventListener("pointerover", (e) => {
  for (const el of document.querySelectorAll(".cells > .twin"))
    el.classList.remove("twin");
  const at = e.target.closest?.("#pictures [data-at]")?.dataset.at;
  if (at)
    for (const kind of ["out", "lost"])
      cell(...at.split(",").map(Number), kind)?.classList.add("twin");
});
const STEP = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};
document.body.addEventListener("keydown", (e) => {
  if (
    !e.target.matches?.("lf-blocks") ||
    !STEP[e.key] ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey
  )
    return;
  e.preventDefault();
  const [r, c] = chosen(),
    [dr, dc] = STEP[e.key];
  choose(r + dr, c + dc);
});

document.addEventListener("lf-page-interface", () => {
  build();
  schedule();
});
build();
const blob = await (await fetch($("photo").href)).blob();
const bitmap = await createImageBitmap(blob, { colorSpaceConversion: "none" });
const cv = new OffscreenCanvas(W, H),
  ctx = cv.getContext("2d");
ctx.drawImage(bitmap, 0, 0);
a = analyse(ctx.getImageData(0, 0, W, H).data, W, H);
draw();
