const DAY = 864e5, NOVEL = 64000, DONE = 9500, FEE = 5120, RATE = 0.02;
const BRO = { words: 7000, speed: 2000, fee: 770, due: "2027-01-29" };
const START = "2027-01-04";
const WEEK_OFF = ["2027-02-15", "2027-02-16", "2027-02-17", "2027-02-18", "2027-02-19"];
const $ = id => document.getElementById(id);
const ms = iso => Date.parse(iso + "T00:00:00Z");
const add = (iso, n) => new Date(ms(iso) + n * DAY).toISOString().slice(0, 10);
const dow = iso => (new Date(ms(iso)).getUTCDay() + 6) % 7; // Monday is 0
const gap = (a, b) => Math.round((ms(b) - ms(a)) / DAY);
const MON = ["Jan", "Feb", "March", "April", "May", "June", "July", "Aug", "Sept", "Oct", "Nov", "Dec"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const short = iso => `${+iso.slice(8)} ${MON[+iso.slice(5, 7) - 1]}${iso > "2027-12-31" ? " " + iso.slice(0, 4) : ""}`;
const long = iso => `${DAYS[dow(iso)]} ${short(iso)}`;
const num = n => n.toLocaleString("en-GB");
const gbp = n => "£" + n.toLocaleString("en-GB", n % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {});
const pl = (n, w) => `${num(n)} ${w}${n === 1 ? "" : "s"}`;

let due = "2027-02-26"; // last valid date, kept while the field is being edited
function read() {
  if ($("due").value && $("due").validity.valid) due = $("due").value;
  return {
    draft: +$("draft").value, revise: +$("revise").value, sat: $("saturdays").checked, due,
    off: new Set($("off").value.split(",").filter(Boolean)),
    bro: document.querySelector('#settings [name="brochure"]:checked')?.value === "yes",
  };
}
const works = (s, d) => (dow(d) < 5 || (s.sat && dow(d) === 5)) && !s.off.has(d);

function plan(s) {
  const jobs = [["draft", NOVEL - DONE, s.draft], ["revise", NOVEL, s.revise]];
  if (s.bro) jobs.unshift(["brochure", BRO.words, BRO.speed]);
  const days = new Map(), count = { brochure: 0, draft: 0, revise: 0 };
  let d = START, finish, broEnd;
  for (const [kind, words, speed] of jobs) {
    for (let left = words; left > 0; d = add(d, 1)) {
      if (!works(s, d)) continue;
      days.set(d, { kind, words: Math.min(left, speed) });
      count[kind]++; left -= speed; finish = d;
    }
    if (kind === "brochure") broEnd = finish;
  }
  let avail = 0;
  for (let x = START; x <= s.due; x = add(x, 1)) if (works(s, x)) avail++;
  const late = Math.max(0, gap(s.due, finish));
  const cut = Math.min(FEE, Math.ceil(late / 7) * FEE * RATE);
  return { days, count, finish, broEnd, avail, late, cut, need: days.size,
    total: FEE - cut + (s.bro ? BRO.fee : 0), broLate: s.bro && broEnd > BRO.due };
}
const both = s => [plan({ ...s, bro: false }), plan({ ...s, bro: true })];

function set(changes) {
  for (const [k, v] of Object.entries(changes)) {
    const el = k === "bro" ? document.querySelector(`#settings [name="brochure"][value="${v ? "yes" : "no"}"]`) : $(k);
    if (k === "bro") { if (el.checked) continue; el.checked = true; }
    else if (k === "saturdays") { if (el.checked === v) continue; el.checked = v; }
    else { if (el.value === String(v)) continue; el.value = v; }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
}
const joined = set_ => [...set_].sort().join(",");

function drawCase(el, p, scale, on) {
  el.classList.toggle("on", on);
  el.querySelector(".finish").textContent = long(p.finish);
  const l = el.querySelector(".late");
  l.textContent = p.late ? `${pl(p.late, "day")} late, lose ${gbp(p.cut)}` : "On time";
  l.className = "late " + (p.late ? "bad" : "good");
  const short_ = p.need - p.avail;
  el.querySelector(".work").textContent = `${pl(p.need, "working day")} needed, ` +
    (short_ > 0 ? `${num(short_)} more than you have` : short_ ? `${num(-short_)} to spare` : "none to spare");
  el.querySelector(".money").textContent = `You’d be paid ${gbp(p.total)} in all` + (p.broLate ? ", if the agency accepts a late brochure" : "");
  const names = { brochure: "brochure", draft: "drafting", revise: "revising" };
  const parts = Object.entries(p.count).filter(([, n]) => n);
  const bar = el.querySelector(".bar");
  bar.style.setProperty("--at", `${p.avail / scale * 100}%`);
  bar.setAttribute("aria-label", parts.map(([k, n]) => `${pl(n, "day")} ${names[k]}`).join(", ") + `; ${p.avail} working days available`);
  bar.innerHTML = parts.map(([k, n]) =>
    `<i class="k-${k}" id="${el.id}-${k}" style="width:${n / scale * 100}%" title="${pl(n, "day")} ${names[k]}"><span>${n / scale > .16 ? pl(n, "day") : n / scale > .03 ? n : ""}</span></i>`).join("") + "<b></b>";
}

function verdict(s, no, yes) {
  const extra = yes.cut - no.cut, net = BRO.fee - extra;
  const moneyWords = extra ? `It adds ${gbp(extra)} to the deduction, so it’s worth ${gbp(Math.abs(net))} ${net < 0 ? "less than nothing" : "of its £770"} to you.` : "It adds nothing to the deduction, so you keep the full £770.";
  let t;
  if (yes.broLate) t = `<strong>The brochure itself would be late.</strong> With these days off it’s finished on ${long(yes.broEnd)}, after its own deadline of Fri 29 Jan.`;
  else if (!yes.late) t = `<strong>You can say yes and still deliver on time.</strong> The novel is finished on ${long(yes.finish)}, with ${yes.avail === yes.need ? "no working days" : pl(yes.avail - yes.need, "working day")} to spare. ${moneyWords}`;
  else if (!no.late) t = `<strong>The brochure is what makes the novel late.</strong> Without it you’d finish on ${long(no.finish)}, ${no.finish === s.due ? "the day it’s due" : `in time for ${long(s.due)}`}. With it you’d be ${pl(yes.late, "day")} late. ${moneyWords}`;
  else t = `<strong>The novel is late either way.</strong> The brochure moves the finish from ${long(no.finish)} to ${long(yes.finish)}. ${moneyWords}`;
  if ($("verdict").innerHTML !== t) $("verdict").innerHTML = t;
}

/* What has to give: actions are kept by button id and run against the settings then in force. */
const actions = new Map();
function cell(id, bro, top, sub, tone, change, pressed) {
  actions.set(id, () => set({ ...change, bro }));
  return `<td><button type="button" class="pick" id="${id}" aria-pressed="${pressed}">${top}<small class="${tone}">${sub}</small></button></td>`;
}
const none = t => `<td><span class="none">${t}</span></td>`;
const fill = (el, html) => { // keep focus on the button just pressed
  const f = el.contains(document.activeElement) && document.activeElement.id;
  el.innerHTML = html; if (f) $(f)?.focus({ preventScroll: true });
};
function drawGive(s, now) {
  const without = new Set([...s.off].filter(d => !WEEK_OFF.includes(d)));
  const withWeek = new Set([...without, ...WEEK_OFF]);
  const rows = [["rest", "No Saturdays, 15 to 19 Feb off", false, withWeek], ["sat", "Every Saturday, 15 to 19 Feb off", true, withWeek],
    ["week", "No Saturdays, work 15 to 19 Feb", false, without], ["both", "Every Saturday, and work 15 to 19 Feb", true, without]];
  fill($("days-rows"), `<tr><th scope="colgroup" colspan="3">Your time</th></tr>` + rows.map(([id, name, sat, off]) =>
    `<tr id="give-${id}"><th scope="row">${name}</th>` + both({ ...s, sat, off }).map((p, i) =>
      cell(`pick-${id}-${i ? "yes" : "no"}`, !!i, long(p.finish), p.late ? `Lose ${gbp(p.cut)}` : "On time", p.late ? "bad" : "good",
        { saturdays: sat, off: joined(off) }, s.sat === sat && joined(s.off) === joined(off) && s.bro === !!i)).join("") + "</tr>").join(""));

  const speed = (key, step) => now.map((p, i) => {
    if (!p.late) return none("On time already");
    const max = +$(key).max;
    for (let v = s[key] + step; v <= max; v += step)
      if (!plan({ ...s, bro: !!i, [key]: v }).late) return cell(`pick-${key}-${i ? "yes" : "no"}`, !!i, `${num(v)} a day`, "On time", "good", { [key]: v }, false);
    return none(`Not even at ${num(max)} a day`);
  }).join("");
  const move = now.map((p, i) => p.late ? cell(`pick-due-${i ? "yes" : "no"}`, !!i, `To ${long(p.finish)}`, "No deduction", "good", { due: p.finish }, false) : none("On time already")).join("");
  fill($("other-rows"), `<tr><th scope="colgroup" colspan="3">Or one of these, keeping the days you’ve set</th></tr>` +
    `<tr id="give-draft"><th scope="row">Draft faster</th>${speed("draft", 50)}</tr>` +
    `<tr id="give-revise"><th scope="row">Revise faster</th>${speed("revise", 250)}</tr>` +
    `<tr id="give-due"><th scope="row">Move the due date</th>${move}</tr>`);
}

let focusDay = START;
function drawCalendar(s, p, yes) {
  const last = [yes.finish, s.due].sort().pop();
  const n = Math.max(12, Math.min(104, Math.floor(gap(START, last) / 7) + 2));
  const box = $("weeks");
  while (box.children.length > n) box.lastElementChild.remove();
  for (let w = box.children.length; w < n; w++) {
    const mon = add(START, w * 7);
    box.insertAdjacentHTML("beforeend", `<div class="row" id="week-${mon}"><button type="button" class="wk" data-week="${mon}">${short(mon).replace("March", "Mar").replace("April", "Apr")}</button>` +
      DAYS.map((_, i) => `<button type="button" class="day" id="day-${add(mon, i)}" data-day="${add(mon, i)}"></button>`).join("") + "</div>");
  }
  if (!$("day-" + focusDay) || $("day-" + focusDay).disabled) focusDay = START;
  $("cal-title").textContent = `Day by day, ${s.bro ? "with" : "without"} the brochure`;
  for (const b of box.querySelectorAll(".day")) {
    const d = b.dataset.day, job = p.days.get(d), i = dow(d);
    const can = i < 5 || (i === 5 && s.sat), off = can && s.off.has(d);
    const k = off ? "off" : job ? job.kind : can ? "free" : "rest";
    const isDue = d === s.due, fin = d === p.finish;
    b.dataset.k = k; b.disabled = !can;
    b.tabIndex = d === focusDay ? 0 : -1;
    b.classList.toggle("due", isDue); b.classList.toggle("fin", fin);
    const says = off ? "off" : job ? `${{ brochure: "brochure", draft: "drafting", revise: "revising" }[k]}, ${num(job.words)} words` : can ? "free" : "not worked";
    b.title = `${long(d)}: ${says}${isDue ? "; novel due" : ""}${fin ? "; novel finished" : ""}`;
    b.setAttribute("aria-label", b.title);
    b.innerHTML = `${+d.slice(8)}<small>${isDue && fin ? "due, done" : fin ? "done" : isDue ? "due" : off ? "off" : job ? num(job.words) : ""}</small>`;
  }
}

function draw() {
  if (!$("planner") || !$("weeks")) return;
  const s = read(), [no, yes] = both(s);
  for (const n of document.querySelectorAll("#settings [data-for]")) if (n !== document.activeElement || !n.dataset.typing) n.value = $(n.dataset.for).value;
  const scale = Math.max(yes.need, yes.avail) * 1.02;
  drawCase($("case-no"), no, scale, !s.bro);
  drawCase($("case-yes"), yes, scale, s.bro);
  $("avail").style.setProperty("--at", `${no.avail / scale * 100}%`);
  $("avail").innerHTML = `<span>${pl(no.avail, "working day")} to ${long(s.due)}</span>`;
  for (const [id, p] of [["strip-no", no], ["strip-yes", yes]]) $(id).textContent = `${long(p.finish)}, ${p.late ? "lose " + gbp(p.cut) : "on time"}`;
  verdict(s, no, yes);
  drawGive(s, [no, yes]);
  drawCalendar(s, s.bro ? yes : no, yes);
  $("off-count").textContent = `${pl([...s.off].filter(d => dow(d) < 5 || s.sat).length, "day")}, in calendar`;
}

const own = (e, sel) => e.target instanceof Element && e.target.closest("#planner") && e.target.closest(sel);
document.body.addEventListener("input", e => {
  const n = own(e, "[data-for]");
  if (n) n.dataset.typing = "1"; else if (own(e, "#settings")) draw();
});
document.body.addEventListener("change", e => {
  const n = own(e, "[data-for]");
  if (!n) return;
  delete n.dataset.typing;
  if (n.value) set({ [n.dataset.for]: Math.min(n.max, Math.max(n.min, Math.round(n.value / n.step) * n.step)) });
  draw();
});
document.body.addEventListener("click", e => {
  const pick = own(e, ".pick"), day = own(e, ".day"), wk = own(e, ".wk");
  if (pick) return actions.get(pick.id)?.();
  if (!day && !wk) return;
  const off = read().off;
  const list = day ? [day.dataset.day] : [0, 1, 2, 3, 4].map(i => add(wk.dataset.week, i));
  const clear = list.every(d => off.has(d));
  for (const d of list) clear ? off.delete(d) : off.add(d);
  if (day) focusDay = day.dataset.day;
  set({ off: joined(off) });
});
document.body.addEventListener("keydown", e => {
  const day = own(e, ".day"), step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  if (!day || !step || e.metaKey || e.ctrlKey || e.altKey) return;
  e.preventDefault();
  let d = add(day.dataset.day, step);
  while ($("day-" + d)?.disabled) d = add(d, step);
  const to = $("day-" + d);
  if (!to) return;
  day.tabIndex = -1; to.tabIndex = 0; focusDay = d; to.focus();
});
document.addEventListener("lf-page-interface", draw);
draw();
