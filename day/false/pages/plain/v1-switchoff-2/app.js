const $ = s => document.querySelector(s);
const DAY = 864e5, day = s => Date.parse(s + "T00:00:00Z");
const fmt = (t, o = { day: "numeric", month: "short" }) =>
  new Date(t).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
const long = t => fmt(t, { day: "numeric", month: "long" });

/* ---- contact lists ---- */
const NOTES = {
  "Osterlund & Vik": "Own contract, 180 days. Can’t finish moving until manifests is in v2.",
  "Brennholt Versand": "Your biggest v1 customer. Everything they use is in v2 today.",
  "Maison Delorge": "Can start on labels and rates now, manifests from March.",
  "HALVARD OUTDOOR AS": "Can start on labels now, manifests from March.",
  "Halvard Outdoor": "Business plan, but probably the same company as Halvard Outdoor AS. Tell them together.",
  "Copperline Tools": "Moved labels to v2 in November. Only track is left.",
  "Sablier Watches": "Last call was 30 November. Either they’ve stopped or it’s a month-end job, so ask.",
  "Studio Okkerse": "Over the free limit. Write to them personally and talk about a plan too.",
};
const byCalls = (a, b) => b.calls - a.calls;
const groupOf = r =>
  r.plan === "-" ? null :
  r.name === "Osterlund & Vik" ? "g1" :
  r.plan === "enterprise" || r.name === "Halvard Outdoor" ? "g2" :
  r.plan === "business" ? (r.uses.includes("manifests") ? "g3" : "g4") : "g5";

function el(tag, cls, text, role) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (role) e.setAttribute("role", role);
  return e;
}
for (const id of ["g1", "g2", "g3", "g4", "g5"]) {
  let rows = ROWS.filter(r => groupOf(r) === id).sort(byCalls);
  if (id === "g2") { // keep the two Halvard accounts next to each other
    const h = rows.find(r => r.name === "Halvard Outdoor");
    rows = rows.filter(r => r !== h);
    rows.splice(rows.findIndex(r => r.name === "HALVARD OUTDOOR AS") + 1, 0, h);
  }
  const table = el("table", "", null, "table");
  table.setAttribute("aria-labelledby", id + "h");
  const head = el("tr", "", null, "row");
  for (const [t, c] of [["Customer", "name"], ["Uses on v1", "uses"], ["Calls in 30 days", "calls"], ["Last call", "last"]]) {
    const th = el("th", c, t, "columnheader"); th.scope = "col"; head.append(th);
  }
  const thead = el("thead", "", null, "rowgroup"); thead.append(head);
  const body = el("tbody", "", null, "rowgroup");
  for (const r of rows) {
    const tr = el("tr", "", null, "row");
    const n = el("th", "name", r.name, "rowheader"); n.scope = "row";
    if (NOTES[r.name]) n.append(el("span", "note", NOTES[r.name]));
    const u = el("td", "uses", null, "cell");
    r.uses.forEach((x, i) => { if (i) u.append(", "); u.append(el("span", x === "manifests" ? "missing" : "", x)); });
    const c = el("td", "calls", r.calls.toLocaleString("en-GB"), "cell");
    c.append(el("span", "unit", " calls"));
    const l = el("td", "last", null, "cell");
    l.append(el("span", "unit", "last "), fmt(day(r.last)));
    tr.append(n, u, c, l); body.append(tr);
  }
  table.append(thead, body);
  document.getElementById(id).append(table);
}

/* ---- notice timeline ---- */
const START = day("2026-12-26"), END = day("2027-07-31"), OFF = day("2027-03-31");
const pct = t => (t - START) / (END - START) * 100;
const chart = $("#chart");
chart.style.setProperty("--off", pct(OFF) + "%");
for (let m = 0; m < 7; m++) {
  const t = Date.UTC(2027, m, 1), s = el("span", "", fmt(t, { month: "short" }));
  s.style.left = pct(t) + "%"; $("#months").append(s);
}
const bars = [...document.querySelectorAll("[data-days]")];
const slider = $("#sent");
function draw() {
  const sent = START + slider.value * DAY;
  const label = fmt(sent, { weekday: "short", day: "numeric", month: "long" });
  $("#sentOut").textContent = label;
  slider.setAttribute("aria-valuetext", label);
  for (const b of bars) {
    const end = sent + b.dataset.days * DAY, spare = Math.round((OFF - end) / DAY);
    const bar = b.querySelector(".bar");
    bar.style.left = pct(sent) + "%";
    bar.style.width = pct(end) - pct(sent) + "%";
    b.classList.toggle("late", spare < 0);
    const n = Math.abs(spare), d = n === 1 ? "1 day" : n + " days";
    b.querySelector(".res").textContent =
      "Runs out " + long(end) + ", " + (spare < 0 ? d + " too late" : spare ? d + " to spare" : "just in time");
  }
}
slider.addEventListener("input", draw);
draw();
