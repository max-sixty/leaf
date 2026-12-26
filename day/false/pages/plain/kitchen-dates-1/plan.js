// Every date in the calendar and the table comes from this list.
// kind: "work" = someone in the kitchen, "wait" = nobody in, "key" = sink and hob
const steps = [
  { days: [["03-08","03-09"]], what: "Old kitchen comes out", more: "Skip arrives that Monday morning. Water goes off.", short: "Old kitchen out", kind: "work" },
  { days: [["03-10","03-12"]], what: "Marek: electrics and pipes", short: "Marek: electrics, pipes", kind: "work" },
  { days: [["03-15","03-16"]], what: "Plastering", short: "Plastering", kind: "work" },
  { days: [["03-17","03-23"]], what: "Plaster dries", more: "Seven days with nothing on it.", short: "Plaster drying", kind: "wait", calDays: [["03-17","03-22"]] },
  { days: [["03-23","03-23"]], what: "Units delivered", more: "Last drying day, so keep them off the walls.", short: "Units arrive", kind: "work" },
  { days: [["03-24","03-25"],["03-30","03-31"]], what: "Neil fits the units", more: "Four working days, split by Easter.", short: "Neil: units", kind: "work" },
  { days: [["04-01","04-01"]], what: "Worktop measured", short: "Measure up", kind: "work" },
  { days: [["04-02","04-14"]], what: "Worktop being made", short: "Worktop being made", kind: "wait" },
  { days: [["04-15","04-15"]], what: "Worktop fitted", short: "Worktop fitted", kind: "work" },
  { days: [["04-16","04-16"]], what: "Marek: sink and hob go in", more: "Water back on.", short: "Sink and hob", kind: "key" },
  { days: [["04-19","04-20"]], what: "Tiling", short: "Tiling", kind: "work" }
];
const water = ["03-08", "04-16"];
const visit = ["04-10", "04-17"];
const holidays = { "03-26": "Good Friday", "03-29": "Easter Monday" };
const firstMonday = "03-08", weeks = 7;

const DAY = 864e5;
const at = s => Date.parse(`2027-${s}T00:00Z`);
const fmt = (t, o) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(t);
const wd = t => fmt(t, { weekday: "short" });
const num = t => new Date(t).getUTCDate();
const month = t => fmt(t, { month: "long" });
const now = new Date();
const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

function range([a, b]) {
  a = at(a); b = at(b);
  const end = `${wd(b)} ${num(b)} ${month(b)}`;
  if (a === b) return end;
  const start = `${wd(a)} ${num(a)}` + (month(a) === month(b) ? "" : ` ${month(a)}`);
  return `${start} ${b - a === DAY ? "and" : "to"} ${end}`;
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

const list = document.getElementById("list");
for (const s of steps) {
  const tr = el("tr", s.kind), th = el("th"), td = el("td");
  th.scope = "row";
  s.days.forEach(d => th.append(el("span", "", range(d))));
  td.append(el("b", "", s.what));
  if (s.more) td.append(el("span", "", s.more));
  if (s.days.some(d => today >= at(d[0]) && today <= at(d[1]))) {
    tr.classList.add("now");
    td.prepend(el("em", "", "Today"));
  }
  tr.append(th, td);
  list.append(tr);
}

const cal = document.getElementById("cal");
const head = el("div", "week head");
["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].forEach(d => head.append(el("span", "", d)));
cal.append(head);
for (let w = 0; w < weeks; w++) {
  const mon = at(firstMonday) + w * 7 * DAY, sun = mon + 6 * DAY;
  const row = el("div", "week");
  for (let i = 0; i < 7; i++) {
    const t = mon + i * DAY, key = new Date(t).toISOString().slice(5, 10);
    const c = el("div", "day");
    if (i > 4 || holidays[key]) c.classList.add("off");
    if (t === today) c.classList.add("today");
    c.style.gridColumn = i + 1;
    const n = el("span", "n", String(num(t)));
    if (num(t) === 1 || (!w && !i)) n.append(" " + fmt(t, { month: "short" }));
    c.append(n);
    if (holidays[key]) c.append(el("span", "hol", holidays[key]));
    row.append(c);
  }
  const bar = ([a, b], cls, text) => {
    a = at(a); b = at(b);
    if (b < mon || a > sun) return;
    const from = Math.max(a, mon), to = Math.min(b, sun);
    const e = el("div", "bar " + cls + (a < mon ? " before" : "") + (b > sun ? " after" : ""), text);
    e.style.gridColumn = `${(from - mon) / DAY + 1} / ${(to - mon) / DAY + 2}`;
    row.append(e);
  };
  steps.forEach(s => (s.calDays || s.days).forEach(d => bar(d, s.kind, s.short)));
  bar(visit, "visit", "Dan’s parents here");
  bar(water, "wateroff", "Water off");
  cal.append(row);
}
