// An invented week. day 0 = Monday; -3 = the Friday before. by = when Noor needed it.
const KINDS = ["mentions", "assignments", "comments", "due", "status", "summary"];
const ONE = { mentions: "Mention", assignments: "Assignment", comments: "Comment", due: "Due date", status: "Status", summary: "Summary" };
const MANY = { mentions: "mentions", assignments: "assignments", comments: "comments", due: "due dates", status: "status changes", summary: "weekly summary" };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const at = (day, clock) => { const [h, m] = clock.split(":").map(Number); return day * 1440 + h * 60 + m; };
const E = (kind, day, clock, who, item, text, by) => ({ kind, t: at(day, clock), who, item, text, by: by && at(...by) });
const T = "Tomas Reyes", I = "Ines Falk", D = "Dev Anand", L = "Lucy Marsh", K = "Kofi Mensah", S = "Project tool";
const EVENTS = [
  E("comments", -3, "11:30", K, "Entrance sign", "Blue or green for the arrow?"),
  E("comments", -3, "14:20", L, "Opening day plan", "Mayor’s office has replied, see attached."),
  E("status", -3, "16:05", D, "Ceiling repair", "In progress → Done"),

  E("summary", 0, "8:00", S, "Library reopening", "Last week: 14 tasks done, 9 open, 2 overdue."),
  E("due", 0, "8:00", S, "Book return slot order", "Due tomorrow."),
  E("status", 0, "9:10", D, "Wall painting", "To do → In progress"),
  E("comments", 0, "9:45", T, "Front desk shelving", "Oak is back in stock."),
  E("comments", 0, "9:52", I, "Front desk shelving", "Good, oak then."),
  E("assignments", 0, "11:20", L, "Draft the volunteer rota", "Lucy assigned this to you."),
  E("status", 0, "15:30", K, "Entrance sign", "Draft → In review"),
  E("comments", 0, "16:10", K, "Entrance sign", "Proof attached."),

  E("status", 1, "9:05", T, "Front desk shelving", "To do → In progress"),
  E("mentions", 1, "10:12", T, "Front desk shelving", "@Noor can you confirm 2.1 m high? I order at 14:00.", [1, "14:00"]),
  E("comments", 1, "10:40", D, "Front desk shelving", "2.1 m clears the lights, just."),
  E("comments", 1, "11:15", I, "Reading room lights", "Warmer bulbs would suit the oak."),
  E("comments", 1, "13:25", L, "Opening day plan", "Caterer needs numbers at some point."),
  E("status", 1, "14:20", T, "Front desk shelving", "In progress → Ordered"),
  E("comments", 1, "16:45", K, "Entrance sign", "Second proof attached."),
  E("status", 1, "17:05", D, "Wall painting", "In progress → Done"),

  E("due", 2, "8:00", S, "Volunteer rota", "Due tomorrow."),
  E("status", 2, "9:20", I, "Reading room lights", "In review → Approved"),
  E("assignments", 2, "11:05", D, "Sign off the fire door drawings", "Dev assigned this to you. Needed by Thursday 12:00.", [3, "12:00"]),
  E("comments", 2, "11:50", T, "Children’s corner", "The low shelves arrive in two boxes."),
  E("comments", 2, "14:30", I, "Power socket plan", "The desk moved 40 cm. Your plan needs a change before the electrician comes, Thursday 10:00.", [3, "10:00"]),
  E("mentions", 2, "15:15", K, "Entrance sign", "@Noor which proof do you prefer?"),
  E("status", 2, "16:30", K, "Entrance sign", "In review → Changes wanted"),

  E("due", 3, "8:00", S, "Carpet sample choice", "Due today, 17:00.", [3, "17:00"]),
  E("mentions", 3, "9:40", L, "Opening day plan", "@Noor can you show the councillor round at 16:30 today?", [3, "16:30"]),
  E("comments", 3, "10:25", D, "Power socket plan", "Electrician is here until noon."),
  E("status", 3, "12:10", D, "Power socket plan", "In progress → Done"),
  E("comments", 3, "13:40", T, "Children’s corner", "Boxes are here, one is dented."),
  E("status", 3, "15:45", T, "Children’s corner", "To do → In progress"),
  E("comments", 3, "16:20", I, "Children’s corner", "The dent faces the wall, fine by me."),

  E("due", 4, "8:00", S, "Caterer numbers", "Due Monday."),
  E("status", 4, "9:30", K, "Entrance sign", "Changes wanted → Approved"),
  E("comments", 4, "10:05", L, "Opening day plan", "Running order, version two."),
  E("mentions", 4, "11:35", I, "Reading room lights", "@Noor thanks for chasing the supplier."),
  E("assignments", 4, "13:20", D, "Book Monday’s delivery slot", "Dev assigned this to you. The depot closes at 17:00.", [4, "17:00"]),
  E("comments", 4, "14:15", K, "Entrance sign", "Off to the printer."),
  E("status", 4, "16:40", T, "Children’s corner", "In progress → Done"),

  E("mentions", 5, "11:10", L, "Opening day plan", "@Noor I found the old opening photos!"),
].map((e, i) => ({ ...e, id: `${e.kind}-${i}` }));

const WEEK = 7 * 1440;
const inWeek = (t) => t >= 0 && t < WEEK;
const clock = (t) => { const m = ((t % 1440) + 1440) % 1440; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
const dayOf = (t) => DAYS[((Math.floor(t / 1440) % 7) + 7) % 7];
const when = (t) => `${dayOf(t)} ${clock(t)}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function nextBundle(t, rhythm) {
  const hours = rhythm === "twice" ? ["8:30", "15:00"] : ["8:30"];
  for (let day = Math.floor(t / 1440); ; day++) {
    if (((day % 7) + 7) % 7 > 4) continue; // weekdays only
    for (const h of hours) if (at(day, h) >= t) return at(day, h);
  }
}

function simulate(set) {
  const emails = [], off = [], waiting = [], bundles = new Map();
  for (const e of EVENTS) {
    const choice = set[e.kind] || "once";
    if (choice === "off") { if (inWeek(e.t)) off.push(e); continue; }
    if (choice === "once") { if (inWeek(e.t)) emails.push({ t: e.t, id: e.id, event: e }); continue; }
    const sent = nextBundle(e.t, set.rhythm);
    if (sent >= WEEK) { waiting.push(e); continue; }
    if (!bundles.has(sent)) bundles.set(sent, []);
    bundles.get(sent).push(e);
  }
  for (const [t, items] of bundles) emails.push({ t, id: `bundle-${dayOf(t)}-${clock(t).replace(":", "")}`.toLowerCase(), items });
  return { emails: emails.sort((a, b) => a.t - b.t), off, waiting };
}
const arrival = (e, set) => { const c = set[e.kind] || "once"; return c === "off" ? Infinity : c === "once" ? e.t : nextBundle(e.t, set.rhythm); };

const host = () => document.getElementById("email-defaults");
const opened = new Map(); // what the reader opened or closed, by id
let last = "";

function need(e, sent) {
  if (!e.by) return "";
  return sent > e.by
    ? `<span class="need late">${sent === Infinity ? "Never emailed" : "Too late"}, needed by ${when(e.by)}</span>`
    : `<span class="need">Needed by ${when(e.by)}</span>`;
}
const line = (e, sent, time) => `<span class="time">${time}</span><span class="who">${e.who}</span>
  <span class="what"><b>${e.item}</b> ${e.text} ${need(e, sent)}</span><span class="kind">${ONE[e.kind]}</span>`;
const list = (items, sent, prefix) => `<ul class="items">${items.map((e) => `<li id="${prefix}-${e.id}" class="mail">${line(e, sent, when(e.t))}</li>`).join("")}</ul>`;
const isOpen = (id, start) => ((opened.has(id) ? opened.get(id) : start) ? " open" : "");

function draw() {
  const el = host();
  const set = { rhythm: el.getAttribute("data-lf-playground-field-rhythm") || "daily" };
  for (const k of KINDS) set[k] = el.getAttribute(`data-lf-playground-field-${k}`) || "";
  const key = JSON.stringify(set);
  if (key === last && document.getElementById("mail-list").childElementCount) return;
  last = key;

  const { emails, off, waiting } = simulate(set);
  const urgent = EVENTS.filter((e) => e.by);
  const ok = urgent.filter((e) => arrival(e, set) <= e.by).length;
  const all = EVENTS.filter((e) => inWeek(e.t)).length;
  const unset = KINDS.filter((k) => !set[k]).length;

  document.getElementById("total").innerHTML = `<strong>${emails.length}</strong> <span>${emails.length === 1 ? "email" : "emails"} this week${emails.length === all ? "" : `, not ${all}`}</span>`;
  const intime = document.getElementById("intime");
  intime.innerHTML = `<strong>${ok} of ${urgent.length}</strong> <span>urgent ones in time</span>`;
  intime.classList.toggle("late", ok < urgent.length);

  for (const k of KINDS) {
    const mine = EVENTS.filter((e) => e.kind === k), here = mine.filter((e) => inWeek(e.t)).length;
    const late = mine.filter((e) => e.by && arrival(e, set) > e.by).length;
    let words;
    if (!set[k]) words = `${here} this week`;
    else if (set[k] === "once") words = `${plural(here, "email")}`;
    else if (set[k] === "off") words = `${here} not emailed`;
    else {
      const worst = mine.reduce((a, e) => (arrival(e, set) - e.t > arrival(a, set) - a.t ? e : a));
      const mins = arrival(worst, set) - worst.t;
      words = `Waits up to ${mins < 60 ? `${mins} minutes` : plural(Math.round(mins / 60), "hour")}`;
    }
    document.getElementById(`effect-${k}`).innerHTML = words + (late ? `, <span class="late">${late} urgent ${set[k] === "off" ? "missed" : "too late"}</span>` : "");
  }
  document.getElementById("left").textContent = unset ? `${unset} of 6 still to pick` : "All six picked";

  let firstBundle = true;
  document.getElementById("mail-list").innerHTML = LONG.map((name, d) => {
    const today = emails.filter((m) => Math.floor(m.t / 1440) === d);
    const rows = today.map((m) => {
      if (m.event) return `<li id="mail-${m.id}" class="mail">${line(m.event, m.t, clock(m.t))}</li>`;
      const counts = KINDS.map((k) => [k, m.items.filter((e) => e.kind === k).length]).filter(([, n]) => n)
        .map(([k, n]) => (k === "summary" ? MANY[k] : `${n} ${n === 1 ? MANY[k].replace(/s$/, "") : MANY[k]}`)).join(", ");
      const start = firstBundle; firstBundle = false;
      return `<li id="mail-${m.id}" class="bundle"><details data-key="${m.id}"${isOpen(m.id, start)}><summary class="mail">
        <span class="time">${clock(m.t)}</span><span class="who">${S}</span><span class="what"><b>${plural(m.items.length, "update")}</b> ${counts}</span><span class="kind">Bundle</span></summary>
        ${list(m.items, m.t, "in")}</details></li>`;
    }).join("");
    return `<section id="day-${d}"><h3>${name} <span>${today.length || "No"} ${today.length === 1 ? "email" : "emails"}</span></h3>${rows ? `<ul>${rows}</ul>` : ""}</section>`;
  }).join("")
    + (waiting.length ? `<details class="rest" id="waiting" data-key="waiting"${isOpen("waiting", false)}><summary>${waiting.length} waiting for next Monday’s bundle</summary>${list(waiting, WEEK + 510, "wait")}</details>` : "")
    + (off.length ? `<details class="rest" id="not-emailed" data-key="off"${isOpen("off", false)}><summary>${off.length} not emailed</summary>${list(off, Infinity, "off")}</details>` : "");
}

document.body.addEventListener("click", (ev) => {
  const d = ev.target.closest?.("#mail-list summary")?.parentElement;
  if (d) opened.set(d.dataset.key, !d.open); // click runs before the toggle
});
const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => { observer.observe(host(), { attributes: true }); draw(); });
