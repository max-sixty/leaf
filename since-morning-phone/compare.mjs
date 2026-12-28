import fs from "node:fs";
import { spawnSync } from "node:child_process";
const read = (d) => { try { return JSON.parse(fs.readFileSync(`${d}/steps.json`, "utf8")); } catch { return []; } };
const strip = (v, ids) => JSON.stringify(v, (k, x) => (/^(at|ts|time|id|seq|observed|created|tab|attempt|client|parent|thread|undoes|hash|updates|turn|gesture|session|digest)$|_at$|_id$/.test(k) ? undefined : x));
const clean = (v) => String(v).replace(/^(aside|header|section|div)(?=[#.[])/, "box").replace(/#_1b[\w-]*/g, "#id").replace("[Comment, Draft]", "[Comment]").replace("unmodified line", "more line");
const span = (moves) => { const o = {}; for (const [, k, v] of moves ?? []) { if (v === "gone") { (o[k] ??= { t: [], h: [], n: 0, gone: 0 }).gone = 1; continue; } const [x, y, w, h] = v.split(",").map(Number); const q = (o[k] ??= { t: [], h: [], n: 0, gone: 0 }); q.t.push(y); q.h.push(h); q.n++; } return o; };
export function compare(a, b, all) {
  const A = read(a), B = read(b); const n = Math.max(A.length, B.length);
  for (let i = 0; i < n; i++) { const x = A[i], y = B[i]; const out = [];
    if (!x || !y) { console.log(`step ${i} only in ${x ? "old" : "new"}: ${(x ?? y).label}`); continue; }
    const say = (k, p, q) => out.push(`   ${k}: ${JSON.stringify(p)?.slice(0, 330)}  →  ${JSON.stringify(q)?.slice(0, 330)}`);
    if ((x.fail ?? "").split(" ").slice(0, 4).join() !== (y.fail ?? "").split(" ").slice(0, 4).join()) say("FAIL", x.fail, y.fail); else if (x.fail) out.push(`   both fail: ${x.fail.slice(0, 260)}`);
    const ex = x.events.map((e) => strip(e)), ey = y.events.map((e) => strip(e)); if (ex.join() !== ey.join()) say("LOG", ex, ey);
    for (const k of ["focus", "value", "panel", "h", "sel", "wide"]) if (x[k] !== y[k] && !(k === "focus" && clean(x[k]) === clean(y[k]))) say(k, x[k], y[k]);
    if (Math.abs((x.y ?? 0) - (y.y ?? 0)) > 2) say("scroll", x.y, y.y);
    const er = (s) => s.errors.map((e) => e.replace(/127.0.0.1:\d+\/\w+/g, "").replace(/t=\w+/g, "")).sort().join(" | "); if (er(x) !== er(y)) say("errors", er(x), er(y));
    const map = (s) => { const m = new Map(); for (const p of s.parts) { let k = clean(p.n).replace(/\d+[smhd] ago|just now|now/g, "T"), j = 0; while (m.has(k + (j ? "#" + j : ""))) j++; m.set(k + (j ? "#" + j : ""), p); } return m; };
    const mx = map(x), my = map(y); const only = [[], []], moved = [], hid = [];
    for (const [k, p] of mx) { const q = my.get(k); if (!q) only[0].push(k); else { if (p.b.some((v, j) => Math.abs(v - q.b[j]) > 2.5)) moved.push(`${k} ${p.b.map(Math.round)}→${q.b.map(Math.round)}`); if (clean(p.hid) !== clean(q.hid)) hid.push(`${k}: ${p.hid}→${q.hid}`); if (p.v !== q.v) hid.push(`${k} value ${JSON.stringify(p.v)}→${JSON.stringify(q.v)}`); } }
    for (const k of my.keys()) if (!mx.has(k)) only[1].push(k);
    if (only[0].length) out.push(`   only old (${only[0].length}): ${only[0].slice(0, 7).join(" ; ").slice(0, 420)}`); if (only[1].length) out.push(`   only new (${only[1].length}): ${only[1].slice(0, 7).join(" ; ").slice(0, 420)}`);
    if (moved.length) out.push(`   moved (${moved.length}): ${moved.slice(0, 6).join(" ; ").slice(0, 520)}`); if (hid.length) out.push(`   reach: ${hid.slice(0, 6).join(" ; ").slice(0, 500)}`);
    const sx = span(x.moves), sy = span(y.moves); for (const k of new Set([...Object.keys(sx), ...Object.keys(sy)])) { const p = sx[k], q = sy[k]; if (!p || !q) { say("watched " + k, p ? "there" : "absent", q ? "there" : "absent"); continue; } const r = (s) => s.t.length ? [Math.min(...s.t), Math.max(...s.t), Math.min(...s.h), Math.max(...s.h), s.gone] : ["gone"]; const g = r(p), h = r(q); if (g.some((v, j) => Math.abs(v - h[j]) > 3)) say(`path ${k} [top min,max,height min,max,gone]`, g, h); }
    if (out.length || all) console.log(`step ${i} «${x.label}» focus=${y.focus} panel=${y.panel} y=${y.y} log+${ey.length}\n${out.join("\n")}`);
  }
  console.log(`-- ${n} steps`);
}
if (process.argv[1].endsWith("compare.mjs")) compare(process.argv[2], process.argv[3], process.argv[4]);
