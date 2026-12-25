// Minutes are counted from 00:00 UTC; the evening before is negative.
const LO = -180, HI = 360, SPAN = HI - LO, SUMMER = 240, WINTER = 300;
const TODAY = { backup_full: 60, sync_suppliers: 90, stock_recount: 120, invoices_pdf: 135, reindex_search: 150, sales_rollup: 180, vacuum_tables: 180, report_email: 210, archive_year: 240 };
const BIG = new Set(["backup_full", "stock_recount", "reindex_search", "sales_rollup", "vacuum_tables", "archive_year"]);
const NAMES = Object.keys(TODAY), DAILY = NAMES.filter(n => n !== "vacuum_tables" && n !== "archive_year");
const CRON_ORDER = ["backup_full", "sync_suppliers", "stock_recount", "invoices_pdf", "reindex_search", "sales_rollup", "vacuum_tables", "report_email", "archive_year", "price_feed"];
const $ = id => document.getElementById(id);
const fmt = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
const pct = m => (m - LO) / SPAN * 100;
const last = { ...TODAY }, lastMin = {};
const el = (cls, tag = "div") => { const e = document.createElement(tag); e.className = cls; return e; };

function parse(s) {
  const x = /^(\d{1,2}):?(\d{2})$/.exec(s.trim());
  if (!x || +x[1] > 23 || +x[2] > 59) return null;
  let m = +x[1] * 60 + +x[2];
  if (m >= 1440 + LO) m -= 1440;
  return m < HI ? m : null;
}
function read() {
  for (const n of NAMES) {
    const f = $("f-" + n), m = parse(f.value), d = $("m-" + n);
    f.setCustomValidity(m === null ? "Write a time from 21:00 to 05:59, like 01:30" : "");
    if (m !== null) last[n] = m;
    if (d.checkValidity()) lastMin[n] = +d.value;
  }
}
const nights = arch => ({ week: DAILY, sun: [...DAILY, "vacuum_tables"], ...(arch ? { arch: [...DAILY, "archive_year"] } : {}) });
const LABEL = { week: "Mon–Sat", sun: "Sunday", arch: "1 March" };

function load(names, k) {
  const big = names.filter(n => BIG.has(n)).map(n => [last[n], last[n] + lastMin[n] * k, n]);
  const pts = [...new Set(big.flatMap(b => [b[0], b[1]]))].sort((a, b) => a - b), out = [];
  for (let i = 1; i < pts.length; i++) {
    const on = big.filter(b => b[0] < pts[i] && b[1] > pts[i - 1]).map(b => b[2]);
    if (!on.length) continue;
    const p = out.at(-1);
    if (p && p.to === pts[i - 1] && p.n === on.length) { p.to = pts[i]; p.on = [...new Set([...p.on, ...on])]; }
    else out.push({ from: pts[i - 1], to: pts[i], on, n: on.length });
  }
  return out;
}
function judge(k, arch) {
  const N = nights(arch), loads = {}, ends = {};
  for (const key in N) { loads[key] = load(N[key], k); ends[key] = Math.max(...N[key].map(n => last[n] + lastMin[n] * k)); }
  const clash = Object.entries(loads).flatMap(([key, s]) => s.filter(x => x.n > 2).map(x => ({ ...x, key })));
  const salesEnd = last.sales_rollup + lastMin.sales_rollup * k;
  return { loads, ends, clash, salesEnd, late: Math.max(...Object.values(ends)), wait: last.report_email - salesEnd };
}
const passes = r => !r.clash.length && r.wait >= -1e-6 && r.late <= SUMMER + 1e-6;

function check(id, state, title, verdict, text) {
  const c = el("check " + state), b = el("", "b"), v = el("v", "span");
  c.id = id; b.textContent = title; v.textContent = verdict; c.append(b, v, " " + text); return c;
}
function drawChecks(r, arch) {
  const out = [];
  let t = "At most " + Math.max(0, ...Object.values(r.loads).flat().map(x => x.n)) + " run together on any night.";
  if (r.clash.length) t = Object.keys(r.loads).map(key => {
    const c = r.clash.filter(x => x.key === key);
    return c.length ? `${LABEL[key]}: ${c.map(x => `${x.n} at ${fmt(x.from)}–${fmt(x.to)}`).join(", ")}.` : "";
  }).filter(Boolean).join(" ");
  out.push(check("check-big", r.clash.length ? "bad" : "ok", "Two big jobs at most", r.clash.length ? "No." : "Yes.", t));
  out.push(check("check-report", r.wait < -1e-6 ? "bad" : "ok", "Report waits for sales", r.wait < -1e-6 ? "No." : "Yes.",
    `sales_rollup ends ${fmt(r.salesEnd)}, report_email starts ${fmt(last.report_email)}.`));
  const st = r.late <= SUMMER + 1e-6 ? "ok" : r.late <= WINTER + 1e-6 ? "warn" : "bad";
  out.push(check("check-end", st, "Finished by 6:00 in Gdańsk", { ok: "Yes, all year.", warn: "Only in winter.", bad: "No." }[st],
    "Last job ends: " + Object.entries(r.ends).map(([k, e]) => `${LABEL[k]} ${fmt(e)}`).join(", ") + " UTC."));
  let p = -1; while (p < 100 && passes(judge(1 + (p + 1) / 100, arch))) p++;
  out.push(check("check-room", p >= 15 ? "ok" : p >= 0 ? "warn" : "bad", "Room for a slow night", p < 0 ? "None." : p >= 100 ? "Over 100%." : `${p}%.`,
    p < 0 ? "It does not fit even with average times." : `Fits if every job takes up to ${p}% longer than its average.`));
  $("checks").replaceChildren(...out);
}
function place(e, from, to) { e.style.left = pct(from) + "%"; e.style.width = (to - from) / SPAN * 100 + "%"; }

function drawChart(r, k, arch) {
  for (const n of NAMES) {
    const tr = $("track-" + n);
    let g = tr.querySelector(".ghost-bar"), b = tr.querySelector(".job-bar");
    if (!b) { g = el("ghost-bar"); b = el("job-bar"); b.id = "bar-" + n; b.dataset.job = n; tr.append(g, b); }
    const end = last[n] + lastMin[n] * k;
    place(b, last[n], end); place(g, TODAY[n], TODAY[n] + lastMin[n]);
    g.hidden = last[n] === TODAY[n];
    b.title = `${n}: ${fmt(last[n])} to ${fmt(end)} UTC`;
    b.classList.toggle("off", n === "archive_year" && !arch);
    b.replaceChildren(...r.clash.filter(c => c.on.includes(n)).map(c => {
      const i = el("", "i"), a = Math.max(c.from, last[n]), z = Math.min(c.to, end), len = end - last[n];
      i.style.left = (a - last[n]) / len * 100 + "%"; i.style.width = (z - a) / len * 100 + "%"; return i;
    }));
  }
  for (const key of ["week", "sun", "arch"]) {
    const box = $("load-" + key);
    if (!r.loads[key]) { const s = el("none", "span"); s.textContent = "never runs today: there is no 30 February"; box.replaceChildren(s); continue; }
    box.replaceChildren(...r.loads[key].map(x => {
      const s = el("seg n" + Math.min(3, x.n)); place(s, x.from, x.to);
      s.id = `load-${key}-${fmt(x.from).replace(":", "")}`;
      s.title = `${fmt(x.from)}–${fmt(x.to)} UTC: ${x.n} big`;
      if (x.to - x.from >= 10) s.textContent = x.n;
      return s;
    }));
  }
}
function drawFixed() {
  const ax = [];
  for (let m = LO; m <= HI; m += 60) { const s = el("", "span"); s.textContent = fmt(m); s.style.left = pct(m) + "%"; ax.push(s); }
  for (const [m, w] of [[SUMMER, "summer"], [WINTER, "winter"]]) { const s = el("dl", "span"); s.append("6:00 Gdańsk", document.createElement("br"), w); s.style.left = pct(m) + "%"; ax.push(s); }
  $("axis").replaceChildren(...ax);
  const t = [];
  for (let m = LO; m < HI; m += 15) { const e = el("tick"); place(e, m, m + 3); t.push(e); }
  $("track-price_feed").replaceChildren(...t);
}
function cronLines(arch) {
  return CRON_ORDER.map(n => {
    if (n === "price_feed") return ["*/15 * * * *", n, false];
    const m = ((last[n] % 1440) + 1440) % 1440, tail = n === "vacuum_tables" ? (last[n] < 0 ? "* * 6" : "* * 0") : n === "archive_year" ? "1 3 *" : "* * *";
    if (n === "archive_year" && !arch) return ["0 4 30 2 *", n, false];
    return [`${m % 60} ${Math.floor(m / 60)} ${tail}`, n, n === "archive_year" || last[n] !== TODAY[n]];
  });
}
function draw() {
  read();
  const slow = +$("f-slow").value, k = 1 + slow / 100, arch = $("f-archive").checked, r = judge(k, arch);
  $("slow-out").textContent = slow;
  drawChecks(r, arch); drawChart(r, k, arch);
  $("cron").replaceChildren(...cronLines(arch).map(([t, n, c]) => { const d = el(c ? "chg" : ""); d.id = "cron-" + n; d.textContent = t.padEnd(15) + n; return d; }));
  $("copied").textContent = "";
  for (const id of ["p-today", "p-sat", "p-mid"]) {
    const v = new URLSearchParams($(id).value);
    $(id).setAttribute("aria-current", String(NAMES.every(n => (n === "archive_year" && !arch) || parse(v.get(n)) === last[n])));
  }
}
function setTime(n, m) {
  m = Math.max(LO, Math.min(HI - 5, m));
  const f = $("f-" + n); if (f.value === fmt(m)) return;
  f.value = fmt(m); f.dispatchEvent(new Event("input", { bubbles: true }));
}
document.body.addEventListener("input", e => { if (e.target.closest("#plan")) draw(); });
document.body.addEventListener("keydown", e => {
  const f = e.target.closest?.("#plan input.t"); if (!f) return;
  if (e.key === "Enter") return e.preventDefault();
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
  e.preventDefault(); setTime(f.name, last[f.name] + (e.key === "ArrowUp" ? 5 : -5));
});
let drag = null;
document.body.addEventListener("pointerdown", e => {
  const b = e.target.closest?.(".job-bar"); if (!b || e.button) return;
  e.preventDefault(); b.setPointerCapture(e.pointerId); b.classList.add("drag");
  drag = { b, n: b.dataset.job, x: e.clientX, from: last[b.dataset.job], w: b.parentElement.clientWidth };
});
document.body.addEventListener("pointermove", e => {
  if (drag) setTime(drag.n, Math.round((drag.from + (e.clientX - drag.x) / drag.w * SPAN) / 5) * 5);
});
for (const t of ["pointerup", "pointercancel"]) document.body.addEventListener(t, () => { drag?.b.classList.remove("drag"); drag = null; });
document.body.addEventListener("click", async e => {
  if (!e.target.closest?.("#copy")) return;
  const text = cronLines($("f-archive").checked).map(([t, n]) => t.padEnd(15) + n).join("\n") + "\n";
  try { await navigator.clipboard.writeText(text); $("copied").textContent = "Copied"; }
  catch { getSelection().selectAllChildren($("cron")); $("copied").textContent = "Selected: press Ctrl+C or ⌘C"; }
});
document.addEventListener("lf-page-interface", () => { drawFixed(); draw(); });
drawFixed(); draw();
