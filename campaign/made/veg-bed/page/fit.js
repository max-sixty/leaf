// The bed on a 5 cm grid. Each cell holds one bit for every half-month it is taken,
// so leeks can follow peas in the same ground.
export const W = 300, H = 150, CELL = 5;
const C = W / CELL, R = H / CELL;

export function season(crop, shift) {
  const late = crop.to > 13 && crop.to - crop.from > 1;
  const move = (v) => Math.max(1, Math.min(29, v + shift));
  const t = { in: move(crop.in), full: move(crop.full), from: move(crop.from), to: late ? crop.to : move(crop.to) };
  t.out = crop.out === crop.to ? t.to : crop.out > 13 ? crop.out : move(crop.out);
  return t;
}
const mask = (a, b) => { let m = 0; for (let i = a; i <= b; i++) m |= 1 << i; return m; };

function pack(list) {
  const grid = new Int32Array(C * R), blocks = [];
  let missed = 0;
  const free = (x, y, w, h, m) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (grid[j * C + i] & m) return false;
    return true;
  };
  // How much of a block's edge touches the bed's side or a neighbour: snug blocks leave usable gaps.
  const snug = (x, y, w, h, m) => {
    let t = 0;
    for (let i = x; i < x + w; i++) { if (y === 0 || grid[(y - 1) * C + i] & m) t++; if (y + h === R || grid[(y + h) * C + i] & m) t++; }
    for (let j = y; j < y + h; j++) { if (x === 0 || grid[j * C + x - 1] & m) t++; if (x + w === C || grid[j * C + x + w] & m) t++; }
    return t / (2 * (w + h));
  };
  for (const p of list) {
    const m = mask(p.t.in, p.t.out);
    let left = p.n;
    const place = (k) => {
      let best = null;
      const rowsMax = Math.floor(H / p.s + 1e-9);
      for (let rows = 1; rows <= Math.min(k, rowsMax); rows++) {
        const cols = Math.ceil(k / rows), w = Math.ceil((cols * p.s) / CELL - 1e-9), h = Math.ceil((rows * p.s) / CELL - 1e-9);
        if (w > C || h > R) continue;
        const waste = (w * h * CELL * CELL) / (k * p.s * p.s) - 1;
        const long = Math.max(w, h) / Math.min(w, h);
        for (let y = 0; y + h <= R; y++) {
          if (best && waste * 3 + 0 > best.score + 2) break;
          for (let x = 0; x + w <= C; x++) {
            if (!free(x, y, w, h, m)) continue;
            const score = waste * 3 + long * 0.06 - snug(x, y, w, h, m) * 2 + (p.crop.tall ? (y / R) * 4 : (1 - (y + h) / R) * 0.5) + (x / C) * 0.4;
            if (!best || score < best.score) best = { score, x, y, w, h, rows, cols, k };
          }
        }
      }
      if (!best) return false;
      for (let j = best.y; j < best.y + best.h; j++) for (let i = best.x; i < best.x + best.w; i++) grid[j * C + i] |= m;
      blocks.push({ ...best, p });
      left -= k;
      return true;
    };
    let k = left;
    while (left > 0 && k > 0) {
      if (!place(Math.min(k, left))) k = k > 12 ? Math.floor(k * 0.75) : k - 1;
    }
    p.left = left;
    missed += left * p.s * p.s;
  }
  return { blocks, missed, left: new Map(list.map((p) => [p.crop.id, p.left])) };
}
// A few planting orders; the first that fits wins, otherwise the one that leaves least out.
const area = (p) => p.n * p.s * p.s;
const ORDERS = [
  (a, b) => b.s - a.s || area(b) - area(a),
  (a, b) => (b.crop.tall || 0) - (a.crop.tall || 0) || b.s - a.s,
  (a, b) => area(b) - area(a),
  (a, b) => b.t.out - b.t.in - (a.t.out - a.t.in) || b.s - a.s,
];
// Space the crops need at their busiest, as a share of the bed.
const peak = (list) => {
  let top = 0;
  for (let b = 0; b < 30; b++) top = Math.max(top, list.reduce((a, p) => a + (p.t.in <= b && p.t.out >= b ? area(p) : 0), 0));
  return top / (W * H);
};
// `recent` lists the crops the reader touched, oldest first. When the plan is too big, the
// ones touched last are the ones left without room, so what already fitted stays put.
export function fit(plan, recent = []) {
  const late = recent.map((id) => plan.find((p) => p.crop.id === id)).filter(Boolean);
  let best = null;
  for (let k = 0; k <= late.length; k++) {
    const last = late.slice(late.length - k), base = plan.filter((p) => !last.includes(p));
    if (peak(base) > 1 && k < late.length) continue;
    for (const o of ORDERS) {
      const order = [...base].sort(o), r = pack([...order, ...last]);
      if (order.every((p) => !r.left.get(p.crop.id))) return r;
      if (!best || r.missed < best.missed - 1) best = r;
    }
  }
  return best || pack(plan);
}
