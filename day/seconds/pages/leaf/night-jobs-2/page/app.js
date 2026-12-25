// Minutes are counted from 00:00 UTC of the night, so 23:00 is -60.
const J = [
  ["backup_full", 95, true, "0 1 * * *"], ["sync_suppliers", 40, false, "30 1 * * *"],
  ["stock_recount", 70, true, "0 2 * * *"], ["invoices_pdf", 25, false, "15 2 * * *"],
  ["reindex_search", 55, true, "30 2 * * *"], ["sales_rollup", 45, true, "0 3 * * *"],
  ["vacuum_tables", 150, true, "0 3 * * 0"], ["report_email", 5, false, "30 3 * * *"],
  ["archive_year", 120, true, "0 4 30 2 *"],
].map(([name, min, big, cron]) => ({ name, min, big, cron }));
const TODAY = Object.fromEntries(J.map((j) => {
  const [m, h] = j.cron.split(" "); return [j.name, h * 60 + +m];
}));
const FROM = -180, SPAN = 600, SUMMER = 240, WINTER = 300;
const $ = (id) => document.getElementById(id);
const form = () => document.querySelector("#planner form");
const two = (n) => String(n).padStart(2, "0");
const hm = (t) => { t = (Math.round(t) + 1440) % 1440; return `${two(Math.floor(t / 60))}:${two(t % 60)}`; };
const pct = (m) => `${(m / SPAN) * 100}%`;
const box = (cls, a, b, id, title, text = "") =>
  `<div class="${cls}" id="${id}" title="${title}" style="left:${pct(a - FROM)};width:${pct(b - a)}">${text}</div>`;

function read() {
  const at = {};
  for (const j of J) at[j.name] = +$(`t-${j.name}`).value;
  return { at, slow: +$("slow").value, date: form().elements.date.value };
}
function archiveDay(date) {
  if (date === "30-2") return null;
  const [d, m] = date.split("-").map(Number), now = new Date();
  let when = new Date(Date.UTC(now.getUTCFullYear(), m - 1, d));
  if (when < now) when = new Date(Date.UTC(now.getUTCFullYear() + 1, m - 1, d));
  return when;
}
// Stretches of the night with a constant number of big jobs.
function load(runs) {
  const big = runs.filter((r) => r.big);
  const cuts = [...new Set(big.flatMap((r) => [r.a, r.b]))].sort((x, y) => x - y);
  const out = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const n = big.filter((r) => r.a <= cuts[i] && r.b >= cuts[i + 1]).length;
    const last = out.at(-1);
    if (last && last.n === n) last.b = cuts[i + 1];
    else out.push({ a: cuts[i], b: cuts[i + 1], n });
  }
  return out.filter((s) => s.n);
}
function plan({ at, slow, date }) {
  const runs = J.map((j) => ({ ...j, a: at[j.name], b: at[j.name] + (j.min * (100 + slow)) / 100 }));
  const daily = runs.filter((r) => !["vacuum_tables", "archive_year"].includes(r.name));
  const vac = runs.find((r) => r.name === "vacuum_tables"), arc = runs.find((r) => r.name === "archive_year");
  const day = archiveDay(date), sundayArchive = day?.getUTCDay() === 0;
  const nights = [
    { id: "week", label: "Monday to Saturday", runs: daily, limit: SUMMER },
    { id: "sunday", label: "Sunday", runs: [...daily, vac], limit: SUMMER },
  ];
  if (day) nights.push({
    id: "archive", limit: WINTER, winterOnly: true,
    label: `Archive night (${day.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })})`,
    runs: [...daily, arc, ...(sundayArchive ? [vac] : [])],
  });
  for (const n of nights) {
    n.load = load(n.runs);
    n.peak = Math.max(0, ...n.load.map((s) => s.n));
    n.over = n.load.filter((s) => s.n > 2);
    n.last = n.runs.reduce((x, r) => (r.b > x.b ? r : x));
    n.late = n.last.b > n.limit;
  }
  const by = Object.fromEntries(runs.map((r) => [r.name, r]));
  const wait = by.report_email.a - by.sales_rollup.b;
  const bad = nights.reduce((c, n) => c + (n.over.length ? 1 : 0) + (n.late ? 1 : 0), 0) + (wait < 0 ? 1 : 0);
  return { runs, by, nights, wait, bad };
}
function room(s) {
  let m = -1;
  while (m < 100 && !plan({ ...s, slow: m + 1 }).bad) m++;
  return m;
}
function cronLine(name, t, date) {
  const f = `${((t + 1440) % 1440) % 60} ${Math.floor(((t + 1440) % 1440) / 60)}`;
  if (name === "vacuum_tables") return `${f} * * ${t < 0 ? 6 : 0}`;
  if (name === "archive_year") return `${f} ${date.replace("-", " ")} *`;
  return `${f} * * *`;
}
const span = (d) => { const a = Math.abs(d), h = Math.floor(a / 60), m = a % 60;
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(" "); };
const mark = (ok) => `<b class="${ok ? "ok" : "bad"}">${ok ? "✓" : "✕"}</b> `;

let copyText = "";
function draw() {
  if (!form()) return;
  const s = read(), p = plan(s), r = room(s);
  // axes
  for (const [id, shift] of [["utc", 0], ["winter", 60], ["summer", 120]]) {
    let h = "";
    for (let t = FROM; t <= FROM + SPAN; t += 60) {
      const lim = shift && (t + shift) === 360;
      h += `<i class="${lim ? "lim" : ""}" style="left:${pct(t - FROM)}">${hm(t + shift)}</i>`;
    }
    $(`ax-${id}`).innerHTML = h;
  }
  // verdict
  const v = $("verdict"), extra = s.slow ? ` when all jobs run ${s.slow}% longer` : "";
  v.className = p.bad ? "bad" : "ok";
  v.textContent = p.bad
    ? `Does not fit${extra}: ${p.bad} ${p.bad === 1 ? "problem" : "problems"}.${r > 0 ? ` These times are good up to ${r}% longer.` : ""}`
    : `Fits${extra}. ${r >= 100 ? "All jobs could take twice as long." : r < 1 ? "There is no room for slow nights." : `All jobs can run up to ${r}% longer before something breaks.`}`;
  const rows = p.nights.map((n) => {
    const e = n.last.b;
    const ends = n.winterOnly ? `${hm(e + 60)} in winter` : `${hm(e + 60)} in winter, ${hm(e + 120)} in summer`;
    return `<tr id="check-${n.id}"><td>${n.label}</td>
      <td>${mark(!n.over.length)}${n.peak}${n.over.length ? `, too many at ${n.over.reduce((o, x) => { const l = o.at(-1); if (l && l[1] === x.a) l[1] = x.b; else o.push([x.a, x.b]); return o; }, []).map((x) => `${hm(x[0])}–${hm(x[1])}`).join(" and ")} UTC` : ""}</td>
      <td>${mark(!n.late)}${ends} <span class="soft">(${n.last.name})</span></td></tr>`;
  });
  if (p.nights.length < 3) rows.push(`<tr id="check-archive"><td>Archive night</td><td class="soft" colspan="2">Not tested: 30 February does not exist</td></tr>`);
  rows.push(`<tr id="check-email"><td>Email after rollup</td><td colspan="2">${mark(p.wait >= 0)}${p.wait >= 0
    ? `report_email starts ${Math.round(p.wait)} min after sales_rollup ends`
    : `report_email starts ${Math.ceil(-p.wait)} min before sales_rollup ends`}</td></tr>`);
  $("checks-body").innerHTML = rows.join("");
  // bars
  for (const j of J) {
    const b = p.by[j.name], t0 = TODAY[j.name], moved = b.a !== t0, end = b.a + j.min;
    $(`when-${j.name}`).textContent = `${hm(b.a)}–${hm(b.b)}`;
    $(`t-${j.name}`).setAttribute("aria-valuetext", `${hm(b.a)} to ${hm(b.b)} UTC`);
    $(`under-${j.name}`).innerHTML =
      (moved ? box("ghost", t0, t0 + j.min, `today-${j.name}`, `${j.name} today, ${hm(t0)}`) : "") +
      (s.slow ? box("tail", end, b.b, `longer-${j.name}`, `${j.name}, extra time`) : "");
    const hit = !j.big ? [] : p.nights.filter((n) => n.runs.some((x) => x.name === j.name))
      .flatMap((n) => n.over).map((o) => [Math.max(o.a, b.a), Math.min(o.b, b.b)]).filter(([x, y]) => y > x);
    // the same stretch can be over on two nights: draw it once
    const merged = [];
    for (const h of hit.sort((x, y) => x[0] - y[0])) {
      const l = merged.at(-1);
      if (l && h[0] <= l[1]) l[1] = Math.max(l[1], h[1]); else merged.push([...h]);
    }
    $(`over-${j.name}`).innerHTML = merged.map(([x, y], i) => box("clash", x, y, `clash-${j.name}-${i + 1}`, "More than 2 big jobs")).join("");
  }
  $("job-archive_year").classList.toggle("never", s.date === "30-2");
  let f = "";
  for (let t = FROM; t < FROM + SPAN; t += 15) f += `<div class="feed" style="left:${pct(t - FROM)}"></div>`;
  $("under-price_feed").innerHTML = f;
  // load strips
  for (const id of ["week", "sunday", "archive"]) {
    const n = p.nights.find((x) => x.id === id);
    $(`strip-${id}`).innerHTML = n
      ? n.load.map((x, i) => box(`n${Math.min(3, x.n)}`, x.a, x.b, `${id}-part-${i + 1}`, `${x.n} big, ${hm(x.a)}–${hm(x.b)} UTC`, x.b - x.a >= 10 ? x.n : "")).join("")
      : `<div class="none">Never runs</div>`;
  }
  // crontab
  const lines = J.map((j) => {
    const now = cronLine(j.name, s.at[j.name], s.date), d = s.at[j.name] - TODAY[j.name];
    const pad = (c) => `${c.padEnd(14)}${j.name}`;
    const what = [d && `${span(d)} ${d < 0 ? "earlier" : "later"}`,
      j.name === "vacuum_tables" && s.at[j.name] < 0 && "day is now Saturday",
      j.name === "archive_year" && (s.date === "30-2" ? "still never runs" : "new date")].filter(Boolean).join(", ");
    return { same: now === j.cron, old: pad(j.cron), now: pad(now), what: what || "no change" };
  });
  lines.push({ same: true, old: "*/15 * * * *  price_feed", now: "*/15 * * * *  price_feed", what: "no change" });
  $("cron-body").innerHTML = lines.map((l, i) => `<tr id="cron-${J[i]?.name ?? "price_feed"}" class="${l.same ? "same" : "moved"}"><td>${l.old}</td><td>${l.now}</td><td>${l.what}</td></tr>`).join("");
  const text = lines.map((l) => l.now).join("\n") + "\n";
  if (text !== copyText) $("copied").textContent = p.bad ? "These times do not fit yet." : "";
  copyText = text;
  // which preset is loaded
  for (const b of document.querySelectorAll(".preset")) {
    const q = new URLSearchParams(b.value);
    b.classList.toggle("on", J.every((j) => +q.get(j.name) === s.at[j.name]));
  }
}
document.body.addEventListener("input", (e) => { if (e.target.closest?.("#planner")) draw(); });
document.body.addEventListener("click", async (e) => {
  if (!e.target.closest?.("#copy")) return;
  try { await navigator.clipboard.writeText(copyText); $("copied").textContent = "Copied."; }
  catch { $("copied").textContent = "The browser blocked copying. Select the lines in the table."; }
});
document.addEventListener("lf-page-interface", draw);
draw();
