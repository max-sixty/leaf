const DAY = 864e5, START = "2027-01-04", TOTAL = 64000, LEFT = 54500, FEE = 5120, RATE = 0.02;
const BROCHURE = { words: 7000, speed: 2000, pay: 770, due: "2027-01-29" };
const HALF_TERM = ["15", "16", "17", "18", "19"].map((d) => `2027-02-${d}`);
const DEFAULTS = { draft: "1800", revise: "6000", due: "2027-02-26", saturdays: false, off: HALF_TERM.join(","), brochure: "yes" };
const $ = (id) => document.getElementById(id);
const t = (iso) => Date.parse(iso + "T00:00Z");
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const fmt = (opts) => { const f = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts }); return (d) => f.format(t(d)).replace(",", ""); };
const long = fmt({ weekday: "long", day: "numeric", month: "long" });
const mid = fmt({ weekday: "short", day: "numeric", month: "long" });
const short = fmt({ day: "numeric", month: "short" });
const dm = fmt({ day: "numeric", month: "long" });
const money = (n) => "£" + n.toLocaleString("en-GB", { minimumFractionDigits: Math.abs(n % 1) > 0.001 ? 2 : 0, maximumFractionDigits: 2 });
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const workable = (d, p) => { const w = new Date(t(d)).getUTCDay(); return w !== 0 && (w !== 6 || p.saturdays) && !p.off.has(d); };

// Lay whole working days end to end: brochure, then draft, then revision.
function run(p) {
  const b = p.brochure ? Math.ceil(BROCHURE.words / BROCHURE.speed) : 0;
  const d = Math.ceil(LEFT / p.draft), r = Math.ceil(TOTAL / p.revise);
  const need = b + d + r, days = new Map();
  let finish = null, brochureEnd = null, have = 0;
  for (let ms = t(START), n = 0, i = 0; i < 900 && (n < need || ms <= t(p.due)); i++, ms += DAY) {
    const day = iso(ms);
    if (!workable(day, p)) continue;
    if (day <= p.due) have++;
    if (n >= need) continue;
    n++;
    days.set(day, n <= b ? "brochure" : n <= b + d ? "draft" : "revise");
    if (n === b) brochureEnd = day;
    finish = day;
  }
  const lateDays = Math.max(0, (t(finish) - t(p.due)) / DAY), weeks = Math.ceil(lateDays / 7);
  const cut = Math.min(FEE, weeks * RATE * FEE), room = have - b - r;
  return { days, finish, brochureEnd, need, have, lateDays, weeks, cut,
    paid: FEE - cut + (p.brochure ? BROCHURE.pay : 0),
    speed: room > 0 ? Math.ceil(LEFT / room / 10) * 10 : null,
    missed: p.brochure && brochureEnd > BROCHURE.due };
}

function lateness(o) {
  if (o.lateDays) return `${plural(o.lateDays, "day")} late, lose ${money(o.cut)}`;
  const spare = o.have - o.need;
  return "On time, " + (spare ? `${plural(spare, "working day")} spare` : "nothing spare");
}
const setText = (el, s) => { if (el.textContent !== s) el.textContent = s; };
function setLate(el, o) { setText(el, lateness(o)); el.classList.toggle("is-late", !!o.lateDays); el.classList.toggle("is-ok", !o.lateDays); }
const el = (tag, cls, props = {}) => Object.assign(document.createElement(tag), { className: cls, ...props });

function read() {
  const f = $("plan").elements;
  return { draft: +f.draft.value, revise: +f.revise.value, due: f.due.value, saturdays: f.saturdays.checked,
    off: new Set(f.off.value.split(",").filter(Boolean)), brochure: f.brochure.value === "yes" };
}
function problem() {
  for (const [id, words] of [["draft", "Drafting speed needs to be 500 to 6,000."], ["revise", "Revising speed needs to be 1,000 to 20,000."], ["due", "The due date needs to be between 4 January and the end of 2027."]])
    if (!$(id).checkValidity()) return words + " The results still show your last figures.";
  return "";
}

function drawCases(no, yes) {
  for (const [k, o] of [["no", no], ["yes", yes]]) {
    setText($(k + "-date"), long(o.finish));
    setLate($(k + "-late"), o);
    setText($(k + "-need"), `Needs ${o.need} working days, has ${o.have}`);
    setText($(k + "-paid"), k === "yes" ? `${money(o.paid)} in all, with the brochure’s ${money(BROCHURE.pay)}` : `${money(o.paid)} in all`);
  }
  const gain = yes.paid - no.paid, more = yes.cut - no.cut;
  setText($("verdict"), yes.missed
    ? `With these days off, the brochure wouldn’t be done until ${mid(yes.brochureEnd)}. It is due on 29 January.`
    : `Saying yes leaves you ${money(gain)} better off for four days’ work` + (more > 0.001 ? `, after ${money(more)} more in lateness.` : ", with no extra deduction from the novel."));
}

function ensureWeeks(n) {
  const cal = $("cal");
  if (!cal.firstChild) {
    const names = el("div", "week names"); names.setAttribute("aria-hidden", "true");
    names.append(el("span", "wk"), ...["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((x) => el("span", "", { textContent: x })));
    cal.append(names);
  }
  for (let w = cal.children.length - 1; w < n; w++) {
    const from = t(START) + w * 7 * DAY, week = el("div", "week", { id: "week-" + iso(from) });
    week.append(el("span", "wk", { textContent: short(iso(from)) }));
    for (let i = 0; i < 6; i++) {
      const d = iso(from + i * DAY), b = el("button", "day", { type: "button", id: "day-" + d });
      b.dataset.day = d;
      b.append(el("span", "", { textContent: +d.slice(8) }), el("small", ""));
      week.append(b);
    }
    cal.append(week);
  }
  [...cal.children].forEach((w, i) => { w.hidden = i > n; });
}

const WORDS = { draft: "draft", revise: "revise", brochure: "broch.", off: "off", none: "" };
function drawCalendar(p, o) {
  const last = Math.max(t(o.finish), t(p.due), ...[...p.off].map(t));
  const weeks = Math.max(12, Math.floor((last - t(START)) / (7 * DAY)) + 1);
  ensureWeeks(weeks);
  setText($("cal-title"), p.brochure ? "Your days, with the brochure" : "Your days, without the brochure");
  for (const b of $("cal").querySelectorAll(".day")) {
    const d = b.dataset.day, saturday = new Date(t(d)).getUTCDay() === 6;
    const kind = o.days.get(d) ?? (p.off.has(d) && !(saturday && !p.saturdays) ? "off" : "none");
    b.disabled = saturday && !p.saturdays;
    b.className = `day ${kind}` + (o.days.has(d) && d > p.due ? " after" : "") + (d === o.finish ? " end" : "") + (d === p.due ? " due" : "");
    const mark = d === o.finish ? "done" : d === p.due ? "due" : WORDS[kind];
    setText(b.lastChild, mark); b.lastChild.className = kind === "brochure" ? "b" : "";
    b.setAttribute("aria-pressed", kind === "off");
    const says = { draft: "drafting", revise: "revising", brochure: "brochure", off: "day off", none: "nothing planned" }[kind];
    b.setAttribute("aria-label", `${long(d)}: ${says}${d === o.finish ? ", novel finished" : ""}${d === p.due ? ", novel due" : ""}`);
    b.title = b.disabled ? "" : kind === "off" ? "Work this day" : "Take this day off";
  }
  const first = (k) => [...o.days].find(([, v]) => v === k)[0], end = (k) => [...o.days].filter(([, v]) => v === k).at(-1)[0];
  setText($("cal-note"), `Press a day to take it off or work it. Drafting ends ${mid(end("draft"))}; revising starts ${mid(first("revise"))}. The outlined day is the due date.`);
}

const WAYS = [
  ["planned", "Half-term off, no Saturdays", false, true],
  ["halfterm", "Work half-term", false, false],
  ["saturdays", "Work Saturdays, half-term off", true, true],
  ["both", "Work Saturdays and half-term", true, false],
];
const offFor = (p, rest) => new Set([...[...p.off].filter((d) => !HALF_TERM.includes(d)), ...(rest ? HALF_TERM : [])].sort());
function drawWays(p) {
  const body = $("ways-body");
  if (!body.firstChild) for (const [id, name] of WAYS) {
    const tr = el("tr", "", { id: "way-" + id });
    tr.append(el("th", "", { scope: "row", textContent: name }));
    for (const c of ["no", "yes"]) {
      const td = el("td", ""), b = el("button", "way", { type: "button", id: `way-${id}-${c}` });
      b.append(el("b", ""), el("span", ""), el("span", ""), el("span", "faint"));
      td.append(b); tr.append(td);
    }
    body.append(tr);
  }
  for (const [id, name, saturdays, rest] of WAYS) for (const c of ["no", "yes"]) {
    const q = { ...p, saturdays, off: offFor(p, rest), brochure: c === "yes" }, o = run(q), b = $(`way-${id}-${c}`), [date, late, paid, how] = b.children;
    setText(date, mid(o.finish)); setLate(late, o); setText(paid, `${money(o.paid)} in all`);
    setText(how, o.missed ? "Brochure misses 29 January" : !o.lateDays ? "" : o.speed ? `On time if you draft ${o.speed.toLocaleString("en-GB")} a day` : "No drafting speed makes it on time");
    b.setAttribute("aria-pressed", saturdays === p.saturdays && q.brochure === p.brochure && [...q.off].join() === [...p.off].sort().join());
    b.setAttribute("aria-label", `${name}, say ${c}: ${[...b.children].map((x) => x.textContent).filter(Boolean).join(". ")}`);
  }
}

function draw() {
  if (!$("plan")) return;
  const bad = problem();
  setText($("problem"), bad);
  if (bad && $("cal").firstChild) return;
  const p = read();
  for (const r of document.querySelectorAll("#settings input[type=range]")) if (r.value !== $(r.dataset.for).value) r.value = $(r.dataset.for).value;
  const rest = HALF_TERM.filter((d) => p.off.has(d)).length;
  $("halfterm").checked = rest === 5; $("halfterm").indeterminate = rest > 0 && rest < 5;
  const no = run({ ...p, brochure: false }), yes = run({ ...p, brochure: true });
  drawCases(no, yes); drawCalendar(p, p.brochure ? yes : no); drawWays(p);
}

// Every change goes through a named field, so Leaf keeps it across reloads.
function set(values) {
  const f = $("plan").elements, changed = [];
  for (const [k, v] of Object.entries(values)) {
    if (k === "saturdays") { if (f[k].checked !== v) { f[k].checked = v; changed.push(f[k]); } }
    else if (f[k].value !== v) { f[k].value = v; changed.push(k === "brochure" ? [...f[k]].find((r) => r.checked) : f[k]); }
  }
  for (const field of changed) field.dispatchEvent(new Event("input", { bubbles: true }));
}

document.body.addEventListener("input", (e) => {
  if (!e.target.closest?.("#plan")) return;
  if (e.target.dataset.for) return set({ [e.target.dataset.for]: e.target.value });
  if (e.target.id === "halfterm") return set({ off: [...offFor(read(), e.target.checked)].join() });
  draw();
});
document.body.addEventListener("submit", (e) => { if (e.target.id === "plan") e.preventDefault(); });
document.body.addEventListener("click", (e) => {
  const day = e.target.closest?.("#cal .day"), way = e.target.closest?.("#ways .way");
  if (day && !day.disabled) {
    const off = read().off, d = day.dataset.day;
    if (!off.delete(d)) off.add(d);
    set({ off: [...off].sort().join() });
  } else if (way) {
    const [, id, c] = way.id.split("-"), w = WAYS.find((x) => x[0] === id);
    set({ saturdays: w[2], off: [...offFor(read(), w[3])].join(), brochure: c });
  } else if (e.target.closest?.("#restore")) { set(DEFAULTS); draw(); }
});
document.addEventListener("lf-page-interface", draw);
draw();
