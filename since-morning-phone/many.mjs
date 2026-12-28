// Compare several runs of each version, and say only what differs every time.
import fs from "node:fs";
const read = (d) => { try { return JSON.parse(fs.readFileSync(`${d}/steps.json`, "utf8")); } catch { return null; } };
const strip = (v) => JSON.stringify(v, (k, x) => (/^(at|ts|time|id|seq|observed|created|tab|attempt|client|parent|thread|undoes|hash|updates|turn|gesture|session|digest|revision)$|_at$|_id$/.test(k) ? undefined : x));
const clean = (v) => String(v).replace(/^(aside|header|section|div)(?=[#.[])/, "box").replace(/#_1b[\w-]*/g, "#id").replace(/#lf-link\S*/, "#link").replace("[Comment, Draft]", "[Comment]").replace("unmodified line", "more line").replace(/\d+[smhd] ago|just now|\bnow\b/g, "T");
const facts = (s) => { const f = new Map(); const put = (k, v) => f.set(k, v);
  put("fail", s.fail ? s.fail.split(" ").slice(0, 3).join(" ") : null); put("focus", clean(s.focus)); put("value", s.value ?? null); put("panel", s.panel ?? null); put("keyboard", s.h); put("sel", s.sel); put("wide", s.wide); put("scroll", s.y);
  put("log", s.events.filter((e) => e.kind !== "activation").map(strip).join("\n").replace(/news-\d-\d+/g, "news"));
  for (const e of s.errors) put("error " + e.replace(/127.0.0.1:\d+\/\w+/g, "").replace(/t=\w+/g, "").slice(0, 120), true);
  const n = new Map(); for (const p of s.parts) { const k = clean(p.n), i = n.get(k) ?? 0; n.set(k, i + 1); const key = k + (i ? "#" + i : ""); put("at " + key, p.b); put("reach " + key, p.hid ? (p.hid === "offscreen" ? "offscreen" : "covered") : "ok"); if (p.v !== undefined) put("words in " + key, p.v); }
  const m = {}; for (const [, k, v] of s.moves ?? []) { if (v === "gone") continue; const [, y, , h] = v.split(",").map(Number); if (h) (m[k] ??= []).push([y, h]); }
  for (const [k, l] of Object.entries(m)) if (!k.startsWith("at")) put("path " + k, [Math.min(...l.map((a) => a[0])), Math.max(...l.map((a) => a[0])), Math.min(...l.map((a) => a[1])), Math.max(...l.map((a) => a[1]))]);
  return f; };
const near = (a, b) => a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= 3) || (Array.isArray(a) && Array.isArray(b) && a.every((v, i) => Math.abs(v - b[i]) <= 3));
export function many(olds, news) {
  const A = olds.map(read).filter(Boolean), B = news.map(read).filter(Boolean); if (!A.length || !B.length) { console.log("  no runs", A.length, B.length); return; }
  const n = Math.min(...[...A, ...B].map((r) => r.length)); let lines = 0;
  for (let i = 0; i < n; i++) { const a = A.map((r) => facts(r[i])), b = B.map((r) => facts(r[i])); const keys = new Set([...a, ...b].flatMap((f) => [...f.keys()])); const out = { main: [], at: [], reach: [] };
    if ([...a, ...b].every((f) => f.get("fail"))) out.main.push(`   all fail: ${A[0][i].fail.slice(0, 230).replace(/\u001b\[\d+m/g, "")}`);
    for (const k of keys) { const x = a.map((f) => f.get(k)), y = b.map((f) => f.get(k)); if (x.some((v) => y.some((w) => near(v, w)))) continue;
      const s = (v) => JSON.stringify(v[0] === undefined ? "absent" : v[0])?.slice(0, 260); const l = `${k}: ${s(x)} → ${s(y)}`; if (k.startsWith("at ")) out.at.push(l); else if (k.startsWith("reach ")) { if (x[0] !== undefined && y[0] !== undefined) out.reach.push(l); } else out.main.push("   " + l); }
    if (out.main.length || out.at.length || out.reach.length) { lines++; console.log(`step ${i} «${A[0][i].label}» new: focus=${clean(B[0][i].focus)} panel=${B[0][i].panel} y=${B[0][i].y}\n` + [...out.main, ...out.at.slice(0, 5).map((l) => "   " + l.slice(0, 220)), ...(out.at.length > 5 ? [`   …${out.at.length} places`] : []), ...out.reach.slice(0, 4).map((l) => "   " + l.slice(0, 240))].join("\n")); } }
  console.log(`  -- ${n} steps, ${A.length}+${B.length} runs, ${lines} differ`);
}
if (process.argv[1].endsWith("many.mjs")) { const [n, s, ...t] = process.argv.slice(2); const d = (v) => (t.length ? t : ["0", "1"]).map((k) => `${process.env.LEAFS}/out/${n}/${s}-${k}/${v}`); many(d("old"), d("new")); }
