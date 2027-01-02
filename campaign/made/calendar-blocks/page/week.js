const W = {
  mon: ["Mon", "11 Jan", [
    ["standup", "Standup", "9:00", "9:15", "team"],
    ["triage", "Bug triage", "9:15", "9:30", "team"],
    ["planning", "Quarterly planning", "10:00", "12:00", "product"],
    ["backend", "Interview: backend engineer", "10:30", "11:30", "hiring"],
    ["lunch", "Lunch with Priya", "12:30", "13:15", "personal"],
    ["northwind", "Renewal call, Northwind", "14:00", "15:00", "customers"],
    ["design", "Design review", "14:00", "15:00", "product"],
    ["sam", "1:1 with Sam", "16:00", "16:30", "team"]]],
  tue: ["Tue", "12 Jan", [
    ["standup", "Standup", "9:00", "9:15", "team"],
    ["roadmap", "Roadmap review", "9:30", "11:00", "product"],
    ["halden", "Onboarding call, Halden", "9:30", "10:15", "customers"],
    ["debrief", "Interview debrief", "9:30", "10:00", "hiring"],
    ["budget", "Budget check", "10:30", "10:45", "team"],
    ["advisory", "Customer advisory board", "13:00", "15:00", "customers"],
    ["release", "Release go or no-go", "13:00", "13:30", "product"],
    ["incident", "Incident review", "13:45", "14:45", "team"],
    ["dentist", "Dentist", "15:30", "16:30", "personal"],
    ["handover", "Support handover", "16:00", "16:15", "customers"],
    ["pairing", "Pairing with Ana", "16:45", "17:45", "team"]]],
  wed: ["Wed", "13 Jan", [
    ["standup", "Standup", "9:00", "9:15", "team"],
    ["focus", "Focus time", "9:30", "12:00", "personal"],
    ["vendor", "Vendor demo: search", "11:00", "12:00", "product"],
    ["allhands", "All hands", "13:00", "14:00", "team"],
    ["portfolio", "Portfolio interview", "13:30", "14:30", "hiring"],
    ["contract", "Contract sign-off", "15:00", "15:15", "customers"],
    ["expenses", "Expense approval", "15:15", "15:30", "team"],
    ["sprint", "Sprint review", "16:00", "17:00", "product"]]],
  thu: ["Thu", "14 Jan", [
    ["standup", "Standup", "9:00", "9:15", "team"],
    ["usability", "Usability sessions", "10:00", "12:30", "product"],
    ["copy", "Copy check", "10:15", "10:30", "team"],
    ["brightwater", "Renewal call, Brightwater", "11:00", "11:30", "customers"],
    ["pricing", "Pricing workshop", "14:00", "16:00", "product"],
    ["screen", "Phone screen: data analyst", "14:00", "14:45", "hiring"],
    ["oncall", "On-call handover", "15:00", "15:15", "team"],
    ["school", "School pickup", "16:30", "17:00", "personal"]]],
  fri: ["Fri", "15 Jan", [
    ["standup", "Standup", "9:00", "9:15", "team"],
    ["metrics", "Metrics review", "9:30", "10:30", "product"],
    ["launch", "Launch plan", "10:00", "11:00", "team"],
    ["security", "Security training", "10:30", "11:30", "personal"],
    ["references", "Reference call", "13:00", "13:15", "hiring"],
    ["retro", "Retrospective", "14:00", "15:00", "team"],
    ["ana", "1:1 with Ana", "14:30", "15:00", "team"],
    ["demo", "Customer demo, Halden", "15:30", "16:30", "customers"]]],
};
const OPEN = 9 * 60, SHORT = 15, TALL = 22, LINE = 14;
const mins = (t) => { const [h, m] = t.split(":"); return h * 60 + +m - OPEN; };
const days = Object.entries(W).map(([key, [name, date, list]]) => ({
  key, name, date,
  list: list.map(([id, title, from, to, calendar]) =>
    ({ id: `${key}-${id}`, title, from, to, calendar, s: mins(from), e: mins(to) }))
    .sort((a, b) => a.s - b.s || b.e - a.e),
}));
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls ?? "", textContent: text ?? "" });
const host = () => document.getElementById("calendar");
const field = (name) => host().getAttribute(`data-lf-playground-field-${name}`);

function build(week) {
  const hours = el("div", "hours");
  for (let h = 9; h <= 18; h++) hours.append(el("span", "", `${h}:00`));
  week.append(hours);
  for (const d of days) {
    const day = el("section", "day"); day.id = `day-${d.key}`;
    const head = el("h2", "", `${d.name} `); head.append(el("span", "", d.date));
    const slots = el("div", "slots");
    for (const m of d.list) {
      const box = el("div"); box.id = m.id;
      box.title = `${m.title}, ${m.from}–${m.to}`;
      const face = el("div", "face"), words = el("div", "words");
      words.append(el("div", "name", m.title), el("div", "time"));
      face.append(words); box.append(el("div", "bar"), face); slots.append(box);
    }
    day.append(head, slots); week.append(day);
  }
}

/* Runs of meetings that touch, each with the column every meeting falls in. */
function clusters(list) {
  const out = []; let run, end = -1;
  for (const m of list) {
    if (m.s >= end) { out.push(run = { list: [], ends: [] }); end = -1; }
    let c = run.ends.findIndex((e) => e <= m.s);
    if (c < 0) c = run.ends.length;
    run.ends[c] = m.de; m.col = c; run.list.push(m); end = Math.max(end, m.de);
  }
  return out;
}
const meet = (a, b) => a.s < b.de && b.s < a.de;

function place(run, overlap) {
  const n = run.ends.length;
  run.list.forEach((m, i) => {
    m.x = 0; m.w = 1; m.textW = null; m.textH = null; m.over = false; m.label = null;
    if (run.list.length === 1) return;
    if (overlap === "columns") {
      // A meeting also takes the columns to its right that are free for its whole length.
      let span = 1;
      while (m.col + span < n && !run.list.some((o) => o.col === m.col + span && meet(o, m))) span++;
      m.x = m.col / n; m.w = span / n;
    } else if (overlap === "cascade") {
      // Those starting together share the width; a later one is set in from those it covers.
      const near = run.list.filter((o) => meet(o, m) && Math.abs(o.s - m.s) < 20);
      const under = run.list.slice(0, i).filter((o) => meet(o, m) && !near.includes(o));
      const base = under.length ? Math.min(0.5, Math.max(...under.map((o) => o.x)) + 0.1) : 0;
      m.x = base + (near.indexOf(m) * (1 - base)) / near.length;
      m.w = 1 - m.x; m.over = i > 0;
    }
  });
  if (run.list.length > 1 && overlap === "cascade") for (const m of run.list)
    for (const o of run.list) if (o.over && o !== m && meet(o, m) && run.list.indexOf(o) > run.list.indexOf(m)) {
      if (o.s - m.s < 20) m.textW = Math.min(m.textW ?? 1, (o.x - m.x) / m.w);
      else m.textH = Math.min(m.textH ?? 1e3, o.s - m.s - 2);
    }
  if (run.list.length > 1 && overlap === "bars") {
    let y = 0;
    for (const m of run.list) { m.label = { y: Math.max(m.s, y), gutter: n * 7 + 2 }; y = m.label.y + 17; }
    run.list.forEach((m, i) => {
      const next = run.list[i + 1]?.label.y ?? Math.max(...run.list.map((o) => o.de));
      m.label.h = Math.max(16, Math.min(next - m.label.y - 1, 44));
    });
  }
}

function draw() {
  const week = document.getElementById("week");
  if (!week) return;
  if (!week.firstChild) build(week);
  const overlap = field("overlap"), time = field("time"), short = field("short");
  Object.assign(week.dataset, { overlap, color: field("color"), days: field("days") });
  for (const d of days) {
    for (const m of d.list) m.de = m.e - m.s <= SHORT && short === "grow" ? m.s + TALL : m.e;
    for (const run of clusters(d.list)) {
      place(run, overlap);
      run.list.forEach((m, i) => {
        const box = document.getElementById(m.id), face = box.querySelector(".face");
        const words = box.querySelector(".words"), at = box.querySelector(".time");
        const tiny = m.e - m.s <= SHORT, barred = !!m.label;
        let h = m.de - m.s;
        box.style.cssText = `top:${m.s}px;height:${barred ? m.e - m.s : h}px;left:${m.x * 100}%;width:${m.w * 100}%;z-index:${i + 1}`;
        face.style.cssText = ""; words.style.cssText = "";
        if (barred) {
          box.style.left = `${m.col * 7 + 1}px`; box.style.width = `calc(100% - ${m.col * 7 + 1}px)`;
          face.style.cssText = `top:${m.label.y - m.s}px;height:${m.label.h < 34 ? "16px" : "auto"};max-height:${m.label.h}px;left:${m.label.gutter - m.col * 7}px`;
          h = m.label.h < 34 ? 18 : m.label.h + 2;
        }
        if (m.textW) words.style.width = `${m.textW * 100}%`;
        if (m.textH) h = Math.min(h, m.textH);
        const withTime = time !== "none";
        const row = h < 34;
        words.style.setProperty("--row", `${Math.min(h - 2, 20)}px`);
        box.className = ["meeting", m.calendar, row && "row", barred && "barred", m.over && "over",
          tiny && !barred && short !== "grow" && "small", tiny && !barred && short === "dot" && "dot"].filter(Boolean).join(" ");
        // The title comes first: a range that would wrap and cut it, or not fit, gives way to its start.
        const room = h - (barred ? 4 : 5);
        at.hidden = time === "none";
        at.replaceChildren(m.from, ...(time === "range" ? ["–", el("wbr"), m.to] : []));
        const fit = () => words.style.setProperty("--lines", row ? 1 : Math.max(1, Math.floor((room - at.offsetHeight) / LINE)));
        fit();
        const name = box.querySelector(".name");
        if (!row && at.offsetHeight > LINE && (at.offsetHeight + LINE > room || name.scrollHeight > name.clientHeight + 1)) { at.textContent = m.from; fit(); }
      });
    }
  }
  count();
}

/* Measured from what is drawn. */
function count() {
  const names = [...document.querySelectorAll("#week .name")].filter((n) => n.offsetParent);
  const cut = names.filter((n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1).length;
  document.getElementById("cut").textContent = `${cut} of ${names.length} titles cut short`;
}

const observer = new MutationObserver(draw);
const resized = new ResizeObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  resized.observe(document.getElementById("week"));
  draw();
});
