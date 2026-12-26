const DAY = 864e5, START = Date.UTC(2027, 0, 4);
const WORDS = 64000, DONE = 9500, NOVEL_FEE = 5120, WEEK_CUT = 0.02 * NOVEL_FEE;
const JOB = { words: 7000, speed: 2000, fee: 770, due: Date.UTC(2027, 0, 29) };
const JOB_DAYS = Math.ceil(JOB.words / JOB.speed);
const HALF_TERM = [15, 16, 17, 18, 19].map(d => `2027-02-${d}`);
const DESCRIBED = { draft: 1800, revise: 6000, due: "2027-02-26" };

const $ = id => document.getElementById(id);
const iso = t => new Date(t).toISOString().slice(0, 10);
const fmt = o => { const f = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }); return t => f.format(t).replace(",", ""); };
const long = fmt({ weekday: "long", day: "numeric", month: "long" });
const short = fmt({ weekday: "short", day: "numeric", month: "short" });
const dayMonth = fmt({ day: "numeric", month: "long" });
const dayMon = fmt({ day: "numeric", month: "short" });
const num = n => Math.round(n).toLocaleString("en-GB");
const gbp = n => "£" + n.toLocaleString("en-GB", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
const count = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

// ---- the schedule ----
const works = (p, t) => {
  const d = new Date(t).getUTCDay();
  return d !== 0 && (d !== 6 || p.saturdays) && !p.off.has(iso(t));
};
function run(p, brochure) {
  const days = new Map(), n = { brochure: 0, draft: 0, revise: 0 };
  let job = brochure ? JOB.words : 0, draft = WORDS - DONE, revise = WORDS, finish, jobEnd;
  for (let t = START; finish === undefined; t += DAY) {
    if (!works(p, t)) continue;
    let kind;
    if (job > 0) {
      kind = "brochure"; job -= JOB.speed;
      if (job <= 0) jobEnd = t;
    } else if (draft > 1e-6) {
      kind = "draft";
      const left = 1 - draft / p.draft;
      draft = Math.max(0, draft - p.draft);
      if (p.sameday && left > 0) revise -= left * p.revise;
    } else { kind = "revise"; revise -= p.revise; }
    n[kind]++;
    if (draft === 0 && revise <= 1e-6) finish = t;
    days.set(t, { kind, drafted: WORDS - draft, revised: WORDS - Math.max(0, revise) });
  }
  const over = Math.max(0, Math.round((finish - p.due) / DAY)), weeks = Math.ceil(over / 7);
  const cut = Math.min(NOVEL_FEE, weeks * WEEK_CUT);
  return { days, n, finish, jobEnd, over, weeks, cut, brochure,
    total: NOVEL_FEE - cut + (brochure ? JOB.fee : 0), need: n.brochure + n.draft + n.revise };
}
function speedNeeded(p, brochure) {
  for (let s = 800; s <= 4000; s += 50) if (!run({ ...p, draft: s }, brochure).over) return s;
  return null;
}

// ---- reading and setting the plan ----
let lastDue = DESCRIBED.due;
function read() {
  const due = $("due"), ok = due.value && due.validity.valid;
  if (ok) lastDue = due.value;
  let off = [];
  try { off = JSON.parse($("off").value); } catch {}
  return { brochure: $("plan").elements.brochure.value === "yes", draft: +$("draft").value, revise: +$("revise").value,
    due: Date.parse(lastDue), dueOk: ok, saturdays: $("saturdays").checked, sameday: $("sameday").checked, off: new Set(off) };
}
function set(change) {
  const fire = [];
  for (const [id, v] of Object.entries(change)) {
    const el = id === "brochure" ? $("plan").querySelector(`[name=brochure][value=${v}]`) : $(id);
    if (id === "brochure") el.checked = true;
    else if (el.type === "checkbox") el.checked = v;
    else el.value = id === "off" ? JSON.stringify([...v].sort()) : v;
    fire.push(el);
  }
  for (const el of fire) el.dispatchEvent(new Event("input", { bubbles: true }));
}
const withHalfTerm = (off, take) => {
  const s = new Set(off);
  for (const d of HALF_TERM) take ? s.add(d) : s.delete(d);
  return s;
};
const halfTermOff = p => HALF_TERM.filter(d => p.off.has(d)).length;

// ---- drawing ----
const lateWords = r => r.over ? `${count(r.weeks, "week")} late, −${gbp(r.cut)}` : "On time";
const tone = r => r.over ? "late" : "ontime";
const put = (el, html) => { if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; } };

function drawCases(p, no, yes) {
  const avail = Array.from({ length: Math.max(0, (p.due - START) / DAY + 1) }, (_, i) => START + i * DAY).filter(t => works(p, t)).length;
  const scale = Math.max(no.need, yes.need, avail);
  const card = (r, id, name) => {
    const on = r.brochure === p.brochure;
    const seg = (k, c) => r.n[k] ? `<i class="${c}" style="width:${r.n[k] / scale * 100}%"></i>` : "";
    return `<article class="case${on ? " on" : ""}" id="${id}"><h3>${name}</h3>
      <p class="date">${short(r.finish)}</p>
      <p class="verdict ${tone(r)}">${r.over ? `${count(r.over, "day")} late` : r.finish === p.due ? "On time, to the day" : "On time"}</p>
      <div class="bar" role="img" aria-label="${r.need} days of work against ${avail} available">${seg("brochure", "b")}${seg("draft", "d")}${seg("revise", "r")}<u style="left:${avail / scale * 100}%"></u></div>
      <p class="work">${r.brochure ? `<span class="k"><i class="key" style="background:var(--brochure)"></i>Brochure ${r.n.brochure}</span> ` : ""}<span class="k"><i class="key" style="background:var(--draft)"></i>Draft ${r.n.draft}</span> <span class="k"><i class="key" style="background:var(--revise)"></i>Revise ${r.n.revise}</span><br>${r.need} days’ work. The line marks the ${avail} you have.</p>
      <dl><dt>Novel</dt><dd>${gbp(NOVEL_FEE)}</dd><dt>Deduction</dt><dd class="${r.cut ? "late" : ""}">${r.cut ? "−" + gbp(r.cut) : "£0"}</dd>
      <dt>Brochure</dt><dd>${r.brochure ? gbp(JOB.fee) : "£0"}</dd><dt class="tot">You’re paid</dt><dd class="tot">${gbp(r.total)}</dd></dl></article>`;
  };
  const extra = yes.cut - no.cut, gain = yes.total - no.total, gap = Math.round((yes.finish - no.finish) / DAY);
  const r = p.brochure ? yes : no;
  let text = `Saying yes finishes the novel ${count(gap, "day")} later and ${extra ? `costs ${gbp(extra)} more in deductions, so you’d be` : "adds no deduction, so you’d be"} <strong>${gbp(gain)} better off</strong>.`;
  if (yes.jobEnd > JOB.due) text += ` <strong class="late">The brochure itself would be late: ${long(yes.jobEnd)}, not 29 January.</strong>`;
  else if (r.weeks) text += ` ${p.brochure ? "With" : "Without"} the brochure, finishing by ${long(p.due + (r.weeks - 1) * 7 * DAY)} would save ${gbp(WEEK_CUT)}.`;
  put($("results"), `<div class="cases">${card(no, "case-no", "No brochure")}${card(yes, "case-yes", "With the brochure")}</div><p id="difference">${text}</p>`);
  put($("strip"), `<span class="${p.brochure ? "" : "on"}">Without: <b class="${tone(no)}">${short(no.finish)}</b></span><span class="${p.brochure ? "on" : ""}">With brochure: <b class="${tone(yes)}">${short(yes.finish)}</b></span><span class="duedate">Due ${dayMon(p.due)}</span>`);
}

const ROWS = [
  ["now", "Your plan as set", ""],
  ["sat", "Work Saturdays", "Every one until you finish, including those either side of half-term"],
  ["half", "Work the half-term week", "15 to 19 February, while your daughter is off"],
  ["both", "Work both", "Saturdays and the half-term week"],
  ["speed", "Draft faster", "The speed that meets your delivery date"],
  ["date", "Move the delivery date", "The earliest date with no deduction"],
];
function drawGives(p, no, yes) {
  const box = $("gives-table");
  if (!box.firstElementChild) box.innerHTML = `<table class="gives"><thead><tr><th scope="col">Change</th><th scope="col" id="col-no">Without the brochure</th><th scope="col" id="col-yes">With the brochure</th><th scope="col"><span hidden>Try it</span></th></tr></thead><tbody>${ROWS.map(([k, t, s]) =>
    `<tr id="give-${k}"><th scope="row">${t}<small>${s}</small></th><td data-case="Without the brochure"></td><td data-case="With the brochure"></td><td>${k === "now" ? "" : `<button type="button" class="act" data-give="${k}" aria-label="${t}">Try it</button>`}</td></tr>`).join("")}</tbody></table>`;
  $("col-no").className = p.brochure ? "" : "on"; $("col-yes").className = p.brochure ? "on" : "";
  const ht = halfTermOff(p) === 0;
  const alt = { now: {}, sat: { saturdays: true }, half: { off: withHalfTerm(p.off, false) }, both: { saturdays: true, off: withHalfTerm(p.off, false) } };
  const cells = k => $("give-" + k).querySelectorAll("td");
  const outcome = r => `<b>${short(r.finish)}</b><small class="${tone(r)}">${lateWords(r)}</small>`;
  for (const k in alt) [false, true].forEach((b, i) => put(cells(k)[i], outcome(run({ ...p, ...alt[k] }, b))));
  const speeds = [speedNeeded(p, false), speedNeeded(p, true)];
  speeds.forEach((s, i) => put(cells("speed")[i], s ? `<b>${num(s)} a day</b><small>${s === 800 ? "or slower" : `you’re at ${num(p.draft)}`}</small>` : `<b>Not enough</b><small>even at 4,000 a day</small>`));
  [no, yes].forEach((r, i) => put(cells("date")[i], `<b>${short(r.finish)}</b><small>${r.over ? `${count(r.over, "day")} later than set` : "your date already works"}</small>`));
  const btn = (k, text, on, dead, act) => {
    const b = box.querySelector(`[data-give=${k}]`), name = ROWS.find(r => r[0] === k)[1];
    b.textContent = text; b.setAttribute("aria-label", `${name}: ${text}`);
    if (on === null) b.removeAttribute("aria-pressed"); else b.setAttribute("aria-pressed", on);
    b.setAttribute("aria-disabled", dead); b.onclick = dead ? null : act;
  };
  const onOff = on => on ? "In your plan" : "Try it";
  btn("sat", onOff(p.saturdays), p.saturdays, false, () => set({ saturdays: !p.saturdays }));
  btn("half", onOff(ht), ht, false, () => set({ off: withHalfTerm(p.off, ht) }));
  const both = p.saturdays && ht;
  btn("both", onOff(both), both, false, () => set({ saturdays: !both, off: withHalfTerm(p.off, both) }));
  const s = speeds[+p.brochure], r = p.brochure ? yes : no;
  btn("speed", s ? `Set ${num(s)}` : "Can’t", null, !s || s === p.draft, () => set({ draft: s }));
  btn("date", r.over ? `Set ${dayMon(r.finish)}` : "No need", null, !r.over, () => set({ due: iso(r.finish) }));
}

let cursor = iso(START);
function drawDays(p, r) {
  const box = $("days");
  if (!box.firstElementChild) box.innerHTML = `<div class="week head">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => `<span>${d}</span>`).join("")}<span class="sum">By the end of the week</span></div>`;
  $("calendar-case").textContent = p.brochure ? "with the brochure" : "without the brochure";
  const weeks = Math.max(12, Math.floor((Math.max(r.finish, p.due) - START) / (7 * DAY)) + 1);
  while (box.children.length - 1 > weeks) box.lastElementChild.remove();
  while (box.children.length - 1 < weeks) {
    const w = START + (box.children.length - 1) * 7 * DAY, row = document.createElement("div");
    row.className = "week"; row.id = "week-" + iso(w);
    row.innerHTML = Array.from({ length: 7 }, (_, i) => `<button type="button" id="day-${iso(w + i * DAY)}" data-t="${w + i * DAY}"><span></span><b></b></button>`).join("") + `<span class="sum"></span>`;
    box.append(row);
  }
  let seen = null;
  for (const row of [...box.children].slice(1)) {
    let worked = false;
    for (const el of row.querySelectorAll("button")) {
      const t = +el.dataset.t, d = new Date(t), wd = d.getUTCDay(), key = iso(t);
      const day = r.days.get(t), rest = wd === 0 || (wd === 6 && !p.saturdays), off = !rest && p.off.has(key);
      if (day) { seen = day; worked = true; }
      const label = t === r.finish ? "Finish" : off ? "Off" : day ? { draft: "Draft", revise: "Revise", brochure: "Brochure" }[day.kind] : "";
      const due = t === p.due, jobDue = p.brochure && t === JOB.due;
      el.className = ["day", rest ? "rest" : off ? "off" : day ? day.kind : "free", due && "due", t === r.finish && "finish"].filter(Boolean).join(" ");
      el.firstElementChild.textContent = (d.getUTCDate() === 1 || t === START ? dayMon(t) : d.getUTCDate()) + (due ? " · due" : "");
      el.lastElementChild.textContent = label;
      el.setAttribute("aria-label", [long(t), rest ? "not a working day" : label || "free", due && "novel due", jobDue && "brochure due"].filter(Boolean).join(", "));
      rest ? el.removeAttribute("aria-pressed") : el.setAttribute("aria-pressed", off);
      el.setAttribute("aria-disabled", rest);
      el.title = rest ? (wd === 6 ? "Turn on Saturdays to work this day" : "Sundays are always off") : off ? "Press to work this day" : "Press to take this day off";
      el.tabIndex = key === cursor ? 0 : -1;
    }
    const s = row.lastElementChild;
    s.textContent = !worked || !seen ? "" : seen.revised > 0 ? `${num(seen.revised)} revised` : seen.drafted > DONE ? `${num(seen.drafted)} drafted` : "Brochure only";
  }
  if (!box.querySelector("[tabindex='0']")) { cursor = iso(START); $("day-" + cursor).tabIndex = 0; }
}

function draw() {
  const p = read(), no = run(p, false), yes = run(p, true);
  $("draft-out").textContent = num(p.draft) + " words a day";
  $("revise-out").textContent = num(p.revise) + " words a day";
  $("due-note").textContent = p.dueOk ? long(p.due) : `Enter a date in 2027 from 4 January. Still using ${dayMonth(p.due)}.`;
  const h = halfTermOff(p); $("halfterm").checked = h === 5; $("halfterm").indeterminate = h > 0 && h < 5;
  drawCases(p, no, yes); drawGives(p, no, yes); drawDays(p, p.brochure ? yes : no);
}

document.body.addEventListener("input", e => {
  if (e.target.id === "halfterm") return set({ off: withHalfTerm(read().off, e.target.checked) });
  if (e.target.closest("#plan")) draw();
});
document.body.addEventListener("submit", e => { if (e.target.id === "plan") e.preventDefault(); });
document.body.addEventListener("click", e => {
  if (e.target.closest("#restart")) return set({ ...DESCRIBED, brochure: "no", saturdays: false, sameday: false, off: new Set(HALF_TERM) });
  const el = e.target.closest("#days button");
  if (!el) return;
  cursor = iso(+el.dataset.t);
  if (el.getAttribute("aria-disabled") === "true") return draw();
  const off = read().off;
  off.has(cursor) ? off.delete(cursor) : off.add(cursor);
  set({ off });
});
document.body.addEventListener("keydown", e => {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key], el = e.target.closest?.("#days button");
  if (!step || !el) return;
  e.preventDefault();
  const next = $("day-" + iso(+el.dataset.t + step * DAY));
  if (!next) return;
  el.tabIndex = -1; next.tabIndex = 0; cursor = iso(+next.dataset.t); next.focus();
});
const showStrip = () => {
  const c = document.querySelector("#results .cases");
  if (c) $("strip").classList.toggle("show", c.getBoundingClientRect().bottom < 60);
};
addEventListener("scroll", showStrip, { passive: true }); addEventListener("resize", showStrip);
document.addEventListener("lf-page-interface", () => { draw(); showStrip(); });
draw();
