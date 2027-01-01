import { DAYS, NURSES, assess, fill } from "/page/model.js";

const $ = (id) => document.getElementById(id);
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dow = (d) => DOW[(d - 1) % 7];
const date = (d) => (d > DAYS ? "Mon 1 March" : `${dow(d)} ${d}`);
const first = (n) => n.name.split(" ")[0];
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const all = Array.from({ length: DAYS }, (_, i) => i + 1);
const names = (list) => list.length > 3
  ? `${list.slice(0, 2).map(first).join(", ")} and ${list.length - 2} more`
  : list.map(first).join(", ");

const history = [];
let here = ["amara", 1];

const read = () => {
  const saved = $("nights").value ? JSON.parse($("nights").value) : {};
  return Object.fromEntries(NURSES.map((n) => [n.id, saved[n.id] ?? []]));
};
const write = (rota) => {
  $("nights").value = JSON.stringify(rota);
  $("nights").dispatchEvent(new Event("input", { bubbles: true }));
};
const change = (rota) => {
  history.push($("nights").value);
  write(rota);
};
const number = (field) => {
  // While a box is empty or out of range, keep checking against its starting value.
  const ok = field.value !== "" && field.validity.valid;
  return Number(ok ? field.value : field.defaultValue);
};
const rules = () => ({
  need: number($("need")), shift: number($("shift")), rest: number($("rest")), run: number($("run")),
  morning: $("morning").checked,
  limits: Object.fromEntries(NURSES.map((n) => [n.id, number(document.querySelector(`[name="hours-${n.id}"]`))])),
});

function build() {
  if ($("grid").firstElementChild) return;
  const weekend = (d) => ((d - 1) % 7 > 4 ? " weekend" : "") + ((d - 1) % 7 === 0 && d > 1 ? " monday" : "");
  $("grid").innerHTML =
    `<div class="corner"><span>Nurse</span><span>Hours</span><span>Rest days, weeks 1 to 4</span></div>` +
    all.map((d) => `<div class="day${weekend(d)}" id="feb-${d}" style="--d:${d}"></div>`).join("") +
    NURSES.map((n, i) => `<div class="row" role="group" aria-label="${n.name}">
      <div class="who" id="row-${n.id}" style="--n:${i}"></div>` +
      all.map((d) => `<button type="button" class="cell${weekend(d)}" id="${n.id}-feb-${d}" data-nurse="${n.id}" data-day="${d}" style="--n:${i};--d:${d}" tabindex="-1"></button>`).join("") +
      `</div>`).join("");
}

function draw() {
  build();
  const rota = read();
  const r = rules();
  const seen = NURSES.map((n) => ({ n, on: rota[n.id], ...assess(n, rota[n.id], r) }));
  const have = (d) => NURSES.filter((n) => rota[n.id].includes(d)).length;

  for (const d of all) {
    const el = $(`feb-${d}`), c = have(d);
    el.classList.toggle("full", c === r.need);
    el.classList.toggle("extra", c > r.need);
    el.innerHTML = `<span>${dow(d)} <b>${d}</b></span><span class="cover">${c}/${r.need}</span>`;
  }

  for (const s of seen) {
    const who = $(`row-${s.n.id}`);
    who.classList.toggle("over", s.over > 0);
    who.classList.toggle("run", s.runs.length > 0);
    const left = s.limit - s.hours;
    who.innerHTML = `<span class="name"><span class="full">${s.n.name}</span><span class="short">${s.n.name.replace(/[^A-Z]/g, "")}</span>${s.runs.length ? `<span class="long">${Math.max(...s.runs.map(([a, b]) => b - a + 1))} in a row</span>` : ""}</span>
      <span class="hours"><b>${s.hours}</b> <span class="of"><span class="word">of </span>${s.limit}</span>
        <span class="meter"><i style="width:${s.limit ? Math.min(100, (s.hours / s.limit) * 100) : s.hours ? 100 : 0}%"></i></span>
        <span class="more">${left < 0 ? `${-left} over` : `${left} left`}</span></span>
      <span class="weeks">${s.weeks.map((w, i) => `<span class="${s.shortWeeks.includes(i) ? "low" : ""}" aria-label="Week ${i + 1}: ${plural(w, "rest day")}">${w}</span>`).join("")}</span>`;
    for (const d of all) {
      const el = $(`${s.n.id}-feb-${d}`);
      const on = s.on.includes(d), off = s.n.off.includes(d);
      // The night itself, or the one before it, whichever takes the requested day.
      const bad = on && (off || (r.morning && s.n.off.includes(d + 1)));
      const tired = s.shortWeeks.includes(Math.floor((d - 1) / 7)) || s.runs.some(([a, b]) => d >= a && d <= b);
      el.classList.toggle("on", on);
      el.classList.toggle("off", off && !on);
      el.classList.toggle("bad", bad);
      el.classList.toggle("tired", tired);
      el.textContent = on ? (bad ? "N!" : "N") : off ? "off" : "";
      el.setAttribute("aria-pressed", on);
      el.setAttribute("aria-label", `${s.n.name}, ${date(d)} February night${off ? ", day off requested" : ""}${bad && !off ? ", finishes on a requested day off" : ""}${tired ? ", too little rest" : ""}`);
      el.tabIndex = here[0] === s.n.id && here[1] === d ? 0 : -1;
    }
  }

  const places = DAYS * r.need;
  const filled = all.reduce((t, d) => t + Math.min(have(d), r.need), 0);
  const thin = all.filter((d) => have(d) < r.need), extra = all.filter((d) => have(d) > r.need);
  const over = seen.filter((s) => s.over), tired = seen.filter((s) => s.shortWeeks.length || s.runs.length);
  const broken = seen.filter((s) => s.broken.length);
  const brokenDays = broken.reduce((t, s) => t + s.broken.length, 0);
  const total = (id, n, label, under, bad) =>
    `<div class="total${bad ? " bad" : ""}" id="${id}"><b>${n}</b>${label}<span>${under}</span></div>`;
  $("totals").innerHTML =
    total("total-places", `${filled} of ${places}`, "places filled", thin.length ? `${plural(thin.length, "night")} still short` : "Every night is covered") +
    total("total-over", over.length, "over their hours", over.length ? names(over.map((s) => s.n)) : "Nobody", over.length) +
    total("total-rest", tired.length, "short of rest", tired.length ? names(tired.map((s) => s.n)) : "Nobody", tired.length) +
    total("total-requests", brokenDays, brokenDays === 1 ? "day off broken" : "days off broken", broken.length ? names(broken.map((s) => s.n)) : "Every request kept", brokenDays);

  const items = [];
  const add = (html, cls = "") => items.push(`<li class="${cls}">${html}</li>`);
  for (const s of seen) {
    const say = [];
    if (s.over) say.push(`${plural(s.over, "hour")} over: ${s.hours} against ${s.limit}`);
    for (const w of s.shortWeeks) say.push(`${plural(s.weeks[w], "rest day")} in week ${w + 1} (${w * 7 + 1} to ${w * 7 + 7} Feb), needs ${r.rest}`);
    for (const [a, b] of s.runs) say.push(`${b - a + 1} nights in a row, ${date(a)} to ${date(b)}; the most is ${r.run}`);
    for (const d of s.broken) say.push(`asked for ${date(d)} off, but ${s.on.includes(d) ? "is on that night" : `${date(d - 1)}’s night ends that morning`}`);
    if (say.length) add(`<b>${s.n.name}</b>: ${say.join("; ")}.`);
  }
  if (extra.length) add(`<b>More than ${r.need} on</b>: ${extra.map(date).join(", ")}.`);
  if (thin.length) add(`<b>${plural(thin.length, "night")} still short</b>${thin.length <= 10 ? `: ${thin.map((d) => `${date(d)} (${r.need - have(d)} more)`).join(", ")}` : ""}.`, "plain");
  $("problems").innerHTML = items.join("") || `<li>Nothing. Every night is covered, and the hours, rest days and requests all fit.</li>`;

  $("summary").textContent = `${filled} of ${places} places filled. Over hours: ${over.map((s) => first(s.n)).join(", ") || "nobody"}. Short of rest: ${tired.map((s) => first(s.n)).join(", ") || "nobody"}. Requested days off broken: ${brokenDays || "none"}.`;
  $("undo").disabled = !history.length;
  $("clear").disabled = !seen.some((s) => s.on.length);
}

const say = (text) => { $("said").textContent = text; };

document.body.addEventListener("click", (event) => {
  const cell = event.target.closest("#grid .cell");
  if (cell) {
    const { nurse, day } = cell.dataset, d = Number(day), rota = read();
    here = [nurse, d];
    rota[nurse] = rota[nurse].includes(d) ? rota[nurse].filter((x) => x !== d) : [...rota[nurse], d].sort((a, b) => a - b);
    say("");
    change(rota);
  } else if (event.target.closest("#fill")) {
    const rota = read(), r = rules();
    const count = (x) => Object.values(x).reduce((t, on) => t + on.length, 0);
    const got = fill(rota, r, { ms: 250 });
    const added = count(got.rota) - count(rota);
    if (added) change(got.rota);
    say(!added && !got.gaps ? "There are no empty places."
      : `Added ${plural(added, "place")} ${count(rota) ? " and kept yours" : ""}.` + (got.gaps ? ` ${plural(got.gaps, "place")} left empty, as I couldn’t fill ${got.gaps === 1 ? "it" : "them"} within the rules.` : " Change any you like."));
  } else if (event.target.closest("#undo") && history.length) {
    $("nights").value = history.pop();
    $("nights").dispatchEvent(new Event("input", { bubbles: true }));
    say("Undone.");
  } else if (event.target.closest("#clear")) {
    change({});
    say("Cleared. Undo brings it back.");
  }
});

document.body.addEventListener("input", (event) => {
  if (event.target.closest("#rota")) draw();
});

// Arrow keys move by what is on screen, whichever way round the grid stands.
document.body.addEventListener("keydown", (event) => {
  const cell = event.target.closest?.("#grid .cell");
  const step = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[event.key];
  if (!cell || !step || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  const turned = getComputedStyle($("feb-1")).gridColumnStart === "1";
  const [days, nurses] = turned ? [step[1], step[0]] : step;
  const d = Math.min(DAYS, Math.max(1, Number(cell.dataset.day) + days));
  const i = Math.min(NURSES.length - 1, Math.max(0, NURSES.findIndex((n) => n.id === cell.dataset.nurse) + nurses));
  $(`${NURSES[i].id}-feb-${d}`).focus();
});

const point = (event) => {
  const cell = event.target.closest?.("#grid .cell");
  for (const el of document.querySelectorAll("#grid .here")) el.classList.remove("here");
  if (!cell) return;
  $(`row-${cell.dataset.nurse}`).classList.add("here");
  $(`feb-${cell.dataset.day}`).classList.add("here");
  if (event.type === "focusin") {
    for (const el of document.querySelectorAll('#grid .cell[tabindex="0"]')) el.tabIndex = -1;
    cell.tabIndex = 0;
    here = [cell.dataset.nurse, Number(cell.dataset.day)];
  }
};
document.body.addEventListener("pointerover", point);
document.body.addEventListener("focusin", point);

document.addEventListener("lf-page-interface", draw);
draw();
