// Dates are "YYYY-MM-DD" strings, worked out in UTC so no clock change shifts a night.
import { Focus } from "/runtime/leaf.js";

const FIRST = "2027-05";
const LAST = "2027-08";
// Made-up bookings, by the night slept.
const BOOKED = new Set([
  "2027-05-07", "2027-05-08", "2027-05-09", "2027-05-21", "2027-05-22",
  "2027-06-11", "2027-06-12", "2027-06-13", "2027-07-17", "2027-07-18", "2027-07-19",
]);
const DAY = 86400000;
const $ = (id) => document.getElementById(id);
const host = () => $("calendar");
const field = (name) => host().getAttribute(`data-lf-playground-field-${name}`) ?? "";
const at = (date) => new Date(`${date}T00:00:00Z`);
const add = (date, n) => new Date(+at(date) + n * DAY).toISOString().slice(0, 10);
const addMonth = (month, n) => {
  const d = at(`${month}-01`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
const say = (date, options) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(at(date));
const price = (date) => {
  const weekend = [5, 6].includes(at(date).getUTCDay());
  return date >= "2027-07-01" ? (weekend ? 175 : 130) : weekend ? 140 : 95;
};
const nights = (from, to) => {
  const list = [];
  for (let d = from; d < to; d = add(d, 1)) list.push(d);
  return list;
};
const free = (from, to) => nights(from, to).every((d) => !BOOKED.has(d));
// The day is a leaving day while an arrival waits for one and every night between is free.
const canLeave = (date, arrive, leave) =>
  arrive && !leave && date > arrive && free(arrive, date);
const canPress = (date, arrive, leave) =>
  !BOOKED.has(date) || canLeave(date, arrive, leave);

function set(values) {
  for (const [name, value] of Object.entries(values)) $(name).value = value;
  $("month").dispatchEvent(new Event("input", { bubbles: true }));
}

function build(month, week) {
  const names = Array.from({ length: 7 }, (_, i) =>
    say(add("2027-05-02", (week + i) % 7), { weekday: "short" }));
  const blanks = (at(`${month}-01`).getUTCDay() - week + 7) % 7;
  const days = nights(`${month}-01`, `${addMonth(month, 1)}-01`);
  return `<section class="month" id="month-${month}">
    <h3>${say(`${month}-01`, { month: "long", year: "numeric" })}</h3>
    <div class="names" aria-hidden="true">${names.map((n) => `<span>${n}</span>`).join("")}</div>
    <div class="days">${days.map((d, i) =>
      `<button type="button" class="day" id="day-${d}" data-date="${d}"${
        i ? "" : ` style="grid-column-start:${blanks + 1}"`}${
        BOOKED.has(d) ? " data-booked" : ""}><span class="num">${+d.slice(8)}</span><small>${
        BOOKED.has(d) ? "&nbsp;" : `£${price(d)}`}</small></button>`).join("")}</div>
  </section>`;
}

function draw() {
  const count = +field("months") || 1;
  const week = +field("week");
  const month = field("month") || FIRST;
  const arrive = field("arrive");
  const leave = field("leave");

  const box = $("months");
  const shape = `${month} ${count} ${week}`;
  if (box.dataset.shape !== shape || !box.firstChild) {
    const held = document.activeElement?.closest?.(".day")?.id;
    box.dataset.shape = shape;
    box.dataset.count = count;
    box.innerHTML = Array.from({ length: count }, (_, i) =>
      build(addMonth(month, i), week)).join("");
    if (held && $(held)) Focus.to($(held), "move");
  }

  const days = [...box.querySelectorAll(".day")];
  const last = leave && add(leave, -1);
  const focused = document.activeElement?.closest?.(".day");
  const stop = focused ?? days.find((d) => d.dataset.date === arrive) ?? days[0];
  for (const day of days) {
    const date = day.dataset.date;
    const part = !arrive ? "" : date === arrive ? "arrive"
      : date === leave ? "leave" : leave && date > arrive && date < leave ? "stay" : "";
    if (part) day.dataset.part = part;
    else delete day.dataset.part;
    day.toggleAttribute("data-last", date === last);
    day.setAttribute("aria-disabled", String(!canPress(date, arrive, leave)));
    day.tabIndex = day === stop ? 0 : -1;
    day.setAttribute("aria-label", [
      say(date, { weekday: "long", day: "numeric", month: "long" }),
      BOOKED.has(date) ? "night booked" : field("prices") === "on" ? `£${price(date)}` : "",
      { arrive: "you arrive", leave: "you leave", stay: "night chosen" }[part] ?? "",
    ].filter(Boolean).join(", "));
  }
  $("prev").setAttribute("aria-disabled", String(month <= FIRST));
  $("next").setAttribute("aria-disabled", String(month >= LAST));

  const long = { weekday: "short", day: "numeric", month: "long" };
  const stay = arrive && leave ? nights(arrive, leave) : [];
  $("say-arrive").textContent = arrive ? say(arrive, long) : "–";
  $("say-leave").textContent = leave ? say(leave, long) : "–";
  $("say-nights").textContent = stay.length || "–";
  $("say-total").textContent = stay.length
    ? `£${stay.reduce((sum, d) => sum + price(d), 0)}` : "–";
  $("prompt").textContent = !arrive ? "Choose the day you arrive."
    : !leave ? "Now choose the day you leave." : "";
}

function press(date) {
  const arrive = $("arrive").value;
  const leave = $("leave").value;
  if (!canPress(date, arrive, leave)) return;
  if (canLeave(date, arrive, leave)) set({ leave: date });
  else set({ arrive: date, leave: "" });
}

document.body.addEventListener("click", (event) => {
  const day = event.target.closest("#months .day");
  if (day) return press(day.dataset.date);
  const nav = event.target.closest("#prev, #next");
  if (nav && nav.getAttribute("aria-disabled") !== "true")
    set({ month: addMonth($("month").value, nav.id === "next" ? 1 : -1) });
});

const STEP = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
document.body.addEventListener("keydown", (event) => {
  const day = event.target.closest("#months .day");
  const step = STEP[event.key];
  if (!day || !step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  const to = add(day.dataset.date, step);
  const month = $("month").value;
  if (!$(`day-${to}`)) {
    const next = addMonth(month, step > 0 ? 1 : -1);
    if (next < FIRST || next > LAST) return;
    set({ month: next });
    // The field's attribute follows its input; draw once it has.
    requestAnimationFrame(() => { draw(); move(to); });
  } else move(to);
});
function move(date) {
  const to = $(`day-${date}`);
  if (!to) return;
  for (const day of document.querySelectorAll("#months .day")) day.tabIndex = day === to ? 0 : -1;
  Focus.to(to, "move");
}

const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  draw();
});
