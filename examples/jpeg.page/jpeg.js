// A baseline JPEG round trip, 4:2:0, with the standard tables scaled as libjpeg does.
// Pure: RGBA pixels in, so the page and tools/block.mjs share it.
import { DC0, AC0, DC1, AC1 } from "./huff.js";

const LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40,
  57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35,
  55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112,
  100, 103, 99,
];
const CHROMA = [
  17,
  18,
  24,
  47,
  99,
  99,
  99,
  99,
  18,
  21,
  26,
  66,
  99,
  99,
  99,
  99,
  24,
  26,
  56,
  99,
  99,
  99,
  99,
  99,
  47,
  66,
  99,
  99,
  99,
  99,
  99,
  99,
  ...Array(32).fill(99),
];
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41,
  34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30,
  37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

export function quantTable(quality, chroma = false) {
  const scale = quality < 50 ? Math.floor(5000 / quality) : 200 - 2 * quality;
  return (chroma ? CHROMA : LUMA).map((v) =>
    Math.min(255, Math.max(1, Math.floor((v * scale + 50) / 100))),
  );
}

const COS = new Float64Array(64); // COS[u * 8 + x]
for (let u = 0; u < 8; u++)
  for (let x = 0; x < 8; x++)
    COS[u * 8 + x] =
      (u ? 0.5 : Math.SQRT1_2 / 2) * Math.cos(((2 * x + 1) * u * Math.PI) / 16);

const tmp = new Float64Array(64);
function forward(src, at, stride, out, o) {
  for (let y = 0; y < 8; y++)
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let x = 0; x < 8; x++)
        s += (src[at + y * stride + x] - 128) * COS[u * 8 + x];
      tmp[y * 8 + u] = s;
    }
  for (let v = 0; v < 8; v++)
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * COS[v * 8 + y];
      out[o + v * 8 + u] = s;
    }
}
function inverse(levels, o, q, dst, at, stride) {
  for (let v = 0; v < 8; v++)
    for (let x = 0; x < 8; x++) {
      let s = 0;
      for (let u = 0; u < 8; u++) {
        const l = levels[o + v * 8 + u];
        if (l) s += l * q[v * 8 + u] * COS[u * 8 + x];
      }
      tmp[v * 8 + x] = s;
    }
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      let s = 128;
      for (let v = 0; v < 8; v++) s += tmp[v * 8 + x] * COS[v * 8 + y];
      dst[at + y * stride + x] = Math.round(s); // clamped by the array
    }
}

function plane(w, h) {
  const cols = Math.ceil(w / 8),
    rows = Math.ceil(h / 8);
  return {
    w,
    h,
    cols,
    rows,
    stride: cols * 8,
    px: new Uint8ClampedArray(cols * rows * 64),
  };
}
function pad(p) {
  for (let y = 0; y < p.rows * 8; y++)
    for (let x = 0; x < p.stride; x++)
      if (x >= p.w || y >= p.h)
        p.px[y * p.stride + x] =
          p.px[Math.min(y, p.h - 1) * p.stride + Math.min(x, p.w - 1)];
  p.coef = new Float64Array(p.px.length);
  for (let r = 0; r < p.rows; r++)
    for (let c = 0; c < p.cols; c++)
      forward(p.px, r * 8 * p.stride + c * 8, p.stride, p.coef, (r * p.cols + c) * 64);
  return p;
}

/** The work that doesn't depend on quality: colour planes and their DCT. */
export function analyse(rgba, w, h) {
  const y = plane(w, h),
    cw = Math.ceil(w / 2),
    ch = Math.ceil(h / 2);
  const cb = plane(cw, ch),
    cr = plane(cw, ch);
  const fb = new Uint8Array(w * h),
    fr = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    const R = rgba[j],
      G = rgba[j + 1],
      B = rgba[j + 2];
    y.px[Math.floor(i / w) * y.stride + (i % w)] = Math.floor(
      0.299 * R + 0.587 * G + 0.114 * B + 0.5,
    );
    fb[i] = Math.floor(-0.168735892 * R - 0.331264108 * G + 0.5 * B + 128.49999);
    fr[i] = Math.floor(0.5 * R - 0.418687589 * G - 0.081312411 * B + 128.49999);
  }
  for (const [full, p] of [
    [fb, cb],
    [fr, cr],
  ])
    for (let r = 0; r < ch; r++)
      for (let c = 0; c < cw; c++) {
        const x1 = Math.min(2 * c + 1, w - 1),
          y1 = Math.min(2 * r + 1, h - 1);
        const s =
          full[2 * r * w + 2 * c] +
          full[2 * r * w + x1] +
          full[y1 * w + 2 * c] +
          full[y1 * w + x1];
        p.px[r * p.stride + c] = (s + 1 + (c & 1)) >> 2;
      }
  return { w, h, rgba, y: pad(y), cb: pad(cb), cr: pad(cr) };
}

const size = (v) => 32 - Math.clz32(Math.abs(v));
function acBits(levels, o, table) {
  let bits = 0,
    run = 0;
  for (let k = 1; k < 64; k++) {
    const l = levels[o + ZIGZAG[k]];
    if (!l) {
      run++;
      continue;
    }
    while (run > 15) {
      bits += table[0xf0];
      run -= 16;
    }
    const s = size(l);
    bits += table[(run << 4) | s] + s;
    run = 0;
  }
  return run ? bits + table[0] : bits;
}

function quantise(p, q) {
  const n = p.coef.length,
    levels = new Int16Array(n),
    out = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) {
    const c = p.coef[i],
      d = q[i & 63] * 8;
    // libjpeg holds coefficients in eighths, so its rounding starts from those.
    const a = Math.floor((Math.round(Math.abs(c) * 8) + d / 2) / d);
    levels[i] = c < 0 ? -a : a;
  }
  for (let r = 0; r < p.rows; r++)
    for (let c = 0; c < p.cols; c++)
      inverse(
        levels,
        (r * p.cols + c) * 64,
        q,
        out,
        r * 8 * p.stride + c * 8,
        p.stride,
      );
  return { levels, out, q, bits: new Uint16Array(p.cols * p.rows) };
}

// libjpeg's "fancy" 2x upsampling: each pixel is 3/4 its own chroma sample and 1/4 the
// nearest neighbour's, in each direction.
function upsample(p, out, w, h) {
  const full = new Uint8Array(w * h),
    at = (r, c) => out[r * p.stride + c];
  for (let y = 0; y < h; y++) {
    const r = y >> 1,
      near = Math.min(p.h - 1, Math.max(0, y & 1 ? r + 1 : r - 1));
    for (let x = 0; x < w; x++) {
      const c = x >> 1,
        side = Math.min(p.w - 1, Math.max(0, x & 1 ? c + 1 : c - 1));
      full[y * w + x] =
        (3 * (3 * at(r, c) + at(near, c)) +
          3 * at(r, side) +
          at(near, side) +
          (x & 1 ? 7 : 8)) >>
        4;
    }
  }
  return full;
}

/** The whole picture at one quality: pixels, levels, and the bits each block takes. */
export function roundTrip(a, quality) {
  const { w, h } = a;
  const y = quantise(a.y, quantTable(quality));
  const cq = quantTable(quality, true),
    cb = quantise(a.cb, cq),
    cr = quantise(a.cr, cq);

  let bits = 0;
  const last = [0, 0, 0];
  const code = (p, done, r, c, which) => {
    const dc = which ? DC1 : DC0,
      ac = which ? AC1 : AC0;
    if (r >= p.rows || c >= p.cols) {
      bits += dc[0] + ac[0];
      return;
    } // padding block
    const i = r * p.cols + c,
      d = done.levels[i * 64] - last[which],
      s = size(d);
    last[which] = done.levels[i * 64];
    done.bits[i] = dc[s] + s + acBits(done.levels, i * 64, ac);
    bits += done.bits[i];
  };
  for (let r = 0; r < Math.ceil(h / 16); r++)
    for (let c = 0; c < Math.ceil(w / 16); c++) {
      for (const [dy, dx] of [
        [0, 0],
        [0, 1],
        [1, 0],
        [1, 1],
      ])
        code(a.y, y, 2 * r + dy, 2 * c + dx, 0);
      code(a.cb, cb, r, c, 1);
      code(a.cr, cr, r, c, 2);
    }

  const ub = upsample(a.cb, cb.out, w, h),
    ur = upsample(a.cr, cr.out, w, h);
  const rgba = new Uint8ClampedArray(w * h * 4);
  let sum = 0;
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    const Y = y.out[Math.floor(i / w) * a.y.stride + (i % w)];
    const B = ub[i] - 128,
      R = ur[i] - 128;
    rgba[j] = Y + Math.round(1.402 * R);
    rgba[j + 1] = Y + Math.round(-0.344136 * B - 0.714136 * R);
    rgba[j + 2] = Y + Math.round(1.772 * B);
    rgba[j + 3] = 255;
    for (let k = 0; k < 3; k++) sum += (rgba[j + k] - a.rgba[j + k]) ** 2;
  }
  let zero = 0,
    total = 0;
  for (const part of [y, cb, cr])
    for (const l of part.levels) {
      total++;
      if (!l) zero++;
    }
  return {
    quality,
    rgba,
    y,
    cb,
    cr,
    zero: zero / total,
    bytes: 623 + Math.ceil(bits / 8), // 623 bytes of headers and tables
    rmse: Math.sqrt(sum / (w * h * 3)),
  };
}

/** Everything about the block at 1-based row and column. */
export function block(a, t, row, col) {
  const i = (row - 1) * a.y.cols + col - 1;
  const ci = ((row - 1) >> 1) * a.cb.cols + ((col - 1) >> 1);
  const take = (arr, n) => Array.from(arr.subarray(n * 64, n * 64 + 64));
  const x0 = (col - 1) * 8,
    y0 = (row - 1) * 8;
  const w = Math.min(8, a.w - x0),
    h = Math.min(8, a.h - y0);
  let sum = 0,
    worst = 0;
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++)
      for (let k = 0; k < 3; k++) {
        const e = t.rgba[(y * a.w + x) * 4 + k] - a.rgba[(y * a.w + x) * 4 + k];
        sum += e * e;
        worst = Math.max(worst, Math.abs(e));
      }
  const of = (p, done, n) => {
    const levels = take(done.levels, n);
    return {
      coef: take(p.coef, n),
      q: done.q,
      levels,
      bits: done.bits[n],
      kept: levels.filter(Boolean).length,
    };
  };
  return {
    row,
    col,
    x0,
    y0,
    w,
    h,
    rmse: Math.sqrt(sum / (w * h * 3)),
    worst,
    y: of(a.y, t.y, i),
    cb: of(a.cb, t.cb, ci),
    cr: of(a.cr, t.cr, ci),
  };
}
