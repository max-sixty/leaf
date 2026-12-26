const DAY = 864e5, START = "2027-01-04", LEFT = 64000 - 9500, WHOLE = 64000;
const JOB = 7000, JOB_PACE = 2000, JOB_FEE = 770, JOB_DUE = "2027-01-29", FEE = 5120, WEEKLY = FEE * 0.02;
const WEEK_OFF = ["15", "16", "17", "18", "19"].map(d => `2027-02-${d}`);
const $ = id => document.getElementById(id);
const at = iso => new Date(iso + "T00:00:00Z");
const add = (iso, n) => new Date(+at(iso) + n * DAY).toISOString().slice(0, 10);
const dow = iso => at(iso).getUTCDay();
const fmt = opts => { const f = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...opts }); return iso => f.format(at(iso)).replace(",", ""); };
const long = fmt({ weekday: "long", day: "numeric", month: "long" });
const short = fmt({ weekday: "short", day: "numeric", month: "long" });
const brief = fmt({ weekday: "short", day: "numeric", month: "short" });
const plain = fmt({ day: "numeric", month: "long" });
const num = n => n.toLocaleString("en-GB");
const gbp = n => "£" + n.toLocaleString("en-GB", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
const many = (n, one) => `${num(n)} ${one}${n === 1 ? "" : "s"}`;

let lastDue = "2027-02-26";
function read() {
  const due = $("due");
  if (due.value && due.validity.valid) lastDue = due.value;
  const days = JSON.parse($("days").value);
  return { draft: +$("draft").value, revise: +$("revise").value, sat: $("saturdays").checked,
    due: lastDue, off: days.off, on: days.on, brochure: $("plan").elements.brochure.value === "yes" };
}
function works(p, iso) {
  const d = dow(iso);
  if (d === 0) return false;
  if (d === 6) return p.sat ? !p.off.includes(iso) : p.on.includes(iso);
  return !p.off.includes(iso);
}
function workdays(p, from, to) {
  let n = 0;
  for (let d = from; d <= to; d = add(d, 1)) if (works(p, d)) n++;
  return n;
}
function schedule(p, brochure) {
  const did = new Map(), count = { job: 0, draft: 0, revise: 0 };
  let job = brochure ? JOB : 0, left = LEFT, rev = WHOLE, jobEnd = null, d = START;
  for (;; d = add(d, 1)) {
    if (!works(p, d)) continue;
    let kind, n;
    if (job > 0) { kind = "job"; n = Math.min(job, JOB_PACE); job -= n; if (!job) jobEnd = d; }
    else if (left > 0) { kind = "draft"; n = Math.min(left, p.draft); left -= n; }
    else { kind = "revise"; n = Math.min(rev, p.revise); rev -= n; }
    count[kind]++;
    did.set(d, { kind, n, done: kind === "draft" ? WHOLE - left : kind === "revise" ? WHOLE - rev : JOB - job });
    if (!rev) break;
  }
  const lateDays = Math.max(0, (at(d) - at(p.due)) / DAY), weeks = Math.ceil(lateDays / 7), cut = weeks * WEEKLY;
  // Working days that must be gained to reach the next cheaper week, or the date itself.
  const gain = weeks ? workdays(p, add(add(p.due, (weeks - 1) * 7), 1), d) : 0;
  const spare = weeks ? 0 : workdays(p, add(d, 1), p.due);
  const room = workdays(p, START, p.due) - count.revise - count.job;
  const pace = room > 0 ? Math.ceil(LEFT / room / 10) * 10 : null;
  return { did, count, finish: d, weeks, cut, gain, spare, pace, jobEnd, jobLate: jobEnd > JOB_DUE,
    total: FEE - cut + (brochure ? JOB_FEE : 0) };
}
const lateness = s => s.weeks ? `${many(s.weeks, "week")} late, −\u2060${gbp(s.cut)}` : s.spare ? `On time, ${many(s.spare, "day")} spare` : "On time, no day spare";

const weekday = d => dow(d) !== 6;
const PATTERNS = [
  { id: "neither", name: "Week off kept, no Saturdays", week: true, sat: false },
  { id: "week", name: "Work 15–19 February", week: false, sat: false },
  { id: "sats", name: "Work Saturdays", week: true, sat: true },
  { id: "both", name: "Work both", week: false, sat: true },
];
function patterned(p, q) {
  const other = p.off.filter(d => weekday(d) && !WEEK_OFF.includes(d));
  return { ...p, sat: q.sat, on: [], off: q.week ? [...other, ...WEEK_OFF] : other };
}
const same = (p, r) => p.sat === r.sat && p.on.length === 0 && [...p.off].sort().join() === [...r.off].sort().join();

function drawCase(key, s, p) {
  $(`${key}-finish`).textContent = short(s.finish);
  $(`${key}-late`).textContent = lateness(s);
  $(`case-${key}`).classList.toggle("is-late", s.weeks > 0);
  $(`${key}-gain`).textContent = s.weeks
    ? `Finish ${many(s.gain, "working day")} sooner to ${s.weeks > 1 ? "save " + gbp(WEEKLY) : "be on time"}`
    : `Due ${short(p.due)}`;
  $(`${key}-money`).textContent = key === "yes" ? `${gbp(s.total)} for both jobs` : `${gbp(s.total)} for the novel`;
}
function drawTable(p) {
  const body = $("gives-rows");
  if (!body.children.length) body.innerHTML = PATTERNS.map(q => `<tr id="give-${q.id}"><th scope="row">${q.name}</th>${["no", "yes"].map(b =>
    `<td><button type="button" class="give" id="give-${q.id}-${b}" data-pattern="${q.id}" data-brochure="${b}"><b></b><span class="late"></span><span class="pace"></span></button></td>`).join("")}</tr>`).join("");
  for (const q of PATTERNS) {
    const r = patterned(p, q);
    for (const b of ["no", "yes"]) {
      const s = schedule(r, b === "yes"), el = $(`give-${q.id}-${b}`), [date, late, pace] = el.children;
      date.textContent = brief(s.finish);
      late.textContent = lateness(s);
      pace.textContent = s.pace ? `On time from ${num(s.pace)} a day` : "Too few days at any speed";
      el.classList.toggle("is-late", s.weeks > 0);
      el.setAttribute("aria-pressed", same(p, r) && p.brochure === (b === "yes"));
    }
  }
  const others = p.off.filter(d => weekday(d) && !WEEK_OFF.includes(d)).length;
  $("gives-note").textContent = `Drafting ${num(p.draft)} and revising ${num(p.revise)} a day, due ${plain(p.due)}${others ? `, with your ${many(others, "other day")} off` : ""}. Press a result to try it. “On time from” is the slowest drafting speed that would do.`;
}
const WORD = { job: "brochure", draft: "draft", revise: "revise" };
const SAID = { job: "brochure", draft: "drafting", revise: "revising" };
function drawCalendar(p, s, last) {
  const grid = $("days-grid");
  const weeks = Math.max(12, Math.ceil(((at(last) - at(START)) / DAY + 1) / 7));
  for (let i = grid.children.length; i < weeks * 7; i++) {
    const d = add(START, i), b = document.createElement(dow(d) ? "button" : "span");
    if (dow(d)) b.type = "button";
    b.id = "day-" + d; b.dataset.day = d; b.className = "day";
    b.innerHTML = "<span class='n'></span><span class='w'></span>";
    b.firstChild.textContent = +d.slice(8) === 1 || i === 0 ? (dow(d) ? fmt({ day: "numeric", month: "short" })(d) : "1") : +d.slice(8);
    grid.append(b);
  }
  [...grid.children].forEach((b, i) => {
    b.hidden = i >= weeks * 7;
    const d = b.dataset.day, w = s.did.get(d), on = works(p, d), due = d === p.due, end = d === s.finish;
    const kind = w ? w.kind : on ? "free" : dow(d) === 6 && !p.sat ? "rest" : dow(d) ? "off" : "sunday";
    b.dataset.kind = kind;
    b.classList.toggle("due", due); b.classList.toggle("over", !!w && d > p.due);
    b.classList.toggle("end", end); b.classList.toggle("alt", +d.slice(5, 7) % 2 === 0);
    b.lastChild.textContent = end ? "finish" : due && dow(d) ? "due" : w ? WORD[w.kind] : kind === "off" ? "off" : "";
    if (dow(d)) {
      const what = w ? `${SAID[w.kind]} ${num(w.n)} words, ${num(w.done)} done` : on ? "nothing left to do" : "not working";
      const words = `${long(d)}: ${what}${end ? ". Novel finished" : ""}${due ? ". Novel due" : ""}`;
      b.title = `${words}. Press to ${on ? "take it off" : "work it"}.`;
      b.setAttribute("aria-label", words); b.setAttribute("aria-pressed", on);
    }
  });
  $("calendar-h").textContent = p.brochure ? "Your days with the brochure" : "Your days without the brochure";
  const key = (k, words) => `<span id="key-${k}"><i data-kind="${k}"></i>${words}</span>`;
  $("legend").innerHTML = (p.brochure ? key("job", many(s.count.job, "brochure day")) : "") + key("draft", many(s.count.draft, "drafting day")) + key("revise", many(s.count.revise, "revising day"));
}
function draw() {
  if (!$("plan")) return;
  const p = read(), no = schedule(p, false), yes = schedule(p, true);
  for (const k of ["draft", "revise"]) if (document.activeElement !== $(k + "-n")) $(k + "-n").value = $(k).value;
  const taken = WEEK_OFF.filter(d => p.off.includes(d)).length;
  $("week-off").checked = taken === 5; $("week-off").indeterminate = taken > 0 && taken < 5;
  drawCase("no", no, p); drawCase("yes", yes, p);
  const later = workdays(p, add(no.finish, 1), yes.finish), extra = yes.total - no.total;
  $("difference").textContent = `The brochure earns you ${gbp(Math.abs(extra))} ${extra >= 0 ? "more" : "less"} overall and finishes the novel ${many(later, "working day")} later.`
    + (yes.jobLate ? ` But the brochure itself would be late: ${long(yes.jobEnd)}, not 29 January.` : ` The brochure is done by ${long(yes.jobEnd)}.`);
  $("difference").classList.toggle("warn", yes.jobLate);
  drawTable(p);
  drawCalendar(p, p.brochure ? yes : no, [yes.finish, p.due].sort()[1]);
}
function setDays(off, on) {
  $("days").value = JSON.stringify({ off: [...off].sort(), on: [...on].sort() });
}
const tell = el => el.dispatchEvent(new Event("input", { bubbles: true }));

document.body.addEventListener("input", e => {
  const t = e.target;
  if (!t.closest?.("#plan")) return;
  if (t.id === "draft-n" || t.id === "revise-n") {
    const r = $(t.id.slice(0, -2));
    if (t.value && +t.value >= +t.min && +t.value <= +t.max) { r.value = t.value; tell(r); }
    return;
  }
  if (t.id === "week-off") {
    const p = read(), rest = p.off.filter(d => !WEEK_OFF.includes(d));
    setDays(t.checked ? [...rest, ...WEEK_OFF] : rest, p.on);
    tell($("days")); return;
  }
  draw();
});
document.body.addEventListener("change", e => {
  const t = e.target;
  if (t.id === "draft-n" || t.id === "revise-n") {
    const r = $(t.id.slice(0, -2));
    if (t.value) { r.value = Math.min(+t.max, Math.max(+t.min, +t.value)); tell(r); }
    t.value = r.value;
  }
  if (t.id === "due" && !(t.value && t.validity.valid)) { t.value = lastDue; tell(t); }
});
document.body.addEventListener("click", e => {
  const day = e.target.closest?.("#days-grid button"), give = e.target.closest?.(".give");
  const p = (day || give) && read();
  if (day) {
    const d = day.dataset.day, flip = list => list.includes(d) ? list.filter(x => x !== d) : [...list, d];
    if (dow(d) === 6 && !p.sat) setDays(p.off, flip(p.on)); else setDays(flip(p.off), p.on);
    tell($("days"));
  } else if (give) {
    const r = patterned(p, PATTERNS.find(q => q.id === give.dataset.pattern));
    $("saturdays").checked = r.sat; tell($("saturdays"));
    setDays(r.off, r.on); tell($("days"));
    const radio = document.querySelector(`#plan [name=brochure][value=${give.dataset.brochure}]`);
    if (!radio.checked) { radio.checked = true; tell(radio); }
  }
});
document.addEventListener("reset", () => setTimeout(draw));
document.addEventListener("lf-page-interface", draw);
draw();
