import { Focus } from "/runtime/leaf.js";

const $ = (id) => document.getElementById(id);
const field = (name) => $("settings").elements[name];
const num = (name) => Math.max(0, Number(field(name).value) || 0);
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const text = (id, words) => { $(id).textContent = words; };
const whole = (n) => Math.round(n + 1e-9);

const hasPence = (n) => Math.abs(n - Math.round(n)) > 0.004;
function money(n, pence = hasPence(n) ? 2 : 0) {
  return "£" + n.toLocaleString("en-GB", { minimumFractionDigits: pence, maximumFractionDigits: pence });
}
function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
}

/* Rooms: the hidden field holds the list; the rows edit it. */
const readRooms = () => JSON.parse(field("rooms").value);
const rowsNow = () => [...$("room-rows").children].map((row) => ({
  id: row.dataset.room,
  name: row.querySelector(".name").value,
  sockets: Math.max(0, Math.floor(Number(row.querySelector(".count").value) || 0)),
}));
function saveRooms(rooms) {
  field("rooms").value = JSON.stringify(rooms);
  field("rooms").dispatchEvent(new Event("input", { bubbles: true }));
}
function roomRow(room) {
  const named = room.name || "this room";
  const button = (cls, act, words, label) => {
    const b = el("button", { type: "button", className: `step ${cls}`, id: `room-${room.id}-${act}` }, words);
    b.dataset.act = act;
    b.setAttribute("aria-label", label);
    return b;
  };
  const name = el("input", { className: "name", id: `room-${room.id}-name`, value: room.name, autocomplete: "off" });
  name.setAttribute("aria-label", "Room name");
  const count = el("input", { className: "count", id: `room-${room.id}-count`, type: "number", min: 0, step: 1, value: room.sockets, required: true, inputMode: "numeric" });
  count.setAttribute("aria-label", `Double sockets in ${named}`);
  const row = el("div", { className: "room", id: `room-${room.id}` }, name,
    button("", "less", "−", `One socket fewer in ${named}`), count,
    button("", "more", "+", `One socket more in ${named}`),
    button("remove", "remove", "×", `Remove ${named}`));
  row.dataset.room = room.id;
  return row;
}
function drawRows(rooms) {
  if (JSON.stringify(rowsNow()) !== JSON.stringify(rooms)) $("room-rows").replaceChildren(...rooms.map(roomRow));
}

function put(id, value, missing) {
  $(id).replaceChildren(value.trim() || el("span", { className: "gap" }, missing));
}
const longDate = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
function list(section, name) {
  const items = field(name).value.split("\n").map((s) => s.trim()).filter(Boolean);
  $(section).hidden = !items.length;
  $(section).querySelector("ul").replaceChildren(...items.map((words, i) => el("li", { id: `${section}-${i + 1}` }, words)));
}
function line(id, label, amount, strong) {
  return el("tr", { id, className: strong ? "strong" : "" }, el("th", { scope: "row" }, label), el("td", {}, amount));
}

function draw() {
  if (!$("settings")) return;
  const rooms = readRooms();
  drawRows(rooms);

  const sockets = rooms.reduce((n, r) => n + r.sockets, 0);
  const rate = num("rate");
  const markup = 1 + num("margin") / 100;
  const fixed = field("price").value === "fixed";
  // Whole hours, so the customer can check hours × rate against the labour line.
  const hours = Math.ceil(sockets * num("socket-hours") + rooms.length * num("room-hours") + num("job-hours") - 1e-9);
  const labour = Math.round(hours * rate * 100) / 100;
  const cost = whole(sockets * num("socket-parts") + rooms.length * num("room-parts") + num("job-parts"));
  const parts = whole(cost * markup);
  const cover = fixed ? whole((labour + parts) * num("cover") / 100) : 0;
  const net = labour + parts + cover;
  const vat = field("vat").value === "20" ? Math.round(net * 20) / 100 : 0;
  const total = net + vat;
  const people = Math.max(1, Math.floor(num("people")));
  const days = Math.ceil(hours / 8 / people);

  // Your side
  text("parts-hint", `Parts cost you ${money(cost)}. You charge ${money(parts)} and keep ${money(parts - cost)}.`);
  text("socket-hint", `Each socket adds about ${money(whole((num("socket-hours") * rate + num("socket-parts") * markup) * (fixed ? 1 + num("cover") / 100 : 1)))}${vat ? " before VAT" : ""}.`);
  text("time-hint", `${plural(hours, "hour")} in all: about ${plural(days, "working day")} of 8 hours${people > 1 ? ` for ${people} of you` : ""}.`);
  text("total", money(total));
  text("breakdown", [`Labour ${money(labour)}`, `parts ${money(parts)}`, cover && `cover ${money(cover)}`, vat && `VAT ${money(vat)}`].filter(Boolean).join(", "));
  text("strip-total", `${money(total)} ${fixed ? "fixed" : "estimate"}`);
  const blanks = [["business", "your business"], ["contact", "your phone or email"], ["customer", "the customer"], ["address", "the address"]]
    .filter(([name]) => !field(name).value.trim()).map(([, words]) => words);
  text("blanks", blanks.length ? `Still blank: ${blanks.join(", ")}. You can send it now and tell me these later.` : "I’ll make the PDF from the quote as it stands here.");

  // The customer's side
  put("q-business", field("business").value, "Your business");
  put("q-contact", field("contact").value, "Your phone or email");
  put("q-customer", field("customer").value, "Customer");
  put("q-address", field("address").value, "Address of the job");
  text("q-title", fixed ? "Quote" : "Estimate");
  text("q-until-label", fixed ? "Price holds until" : "Estimate holds until");
  const date = new Date(field("date").value + "T00:00:00Z");
  const dated = !Number.isNaN(date.getTime());
  put("q-date", dated ? longDate(date) : "", "Date");
  const until = dated && new Date(date.getTime() + num("valid") * 864e5);
  put("q-valid", until && !Number.isNaN(until.getTime()) ? longDate(until) : "", "Date");
  put("q-job", field("job").value, "The job");
  text("q-total", money(total));
  text("q-terms", fixed
    ? `This is a fixed price for the work on this page${vat ? ", including VAT" : ""}. It only changes if you ask for something different, and we’ll agree the cost of that first.`
    : `This is my best estimate${vat ? ", including VAT" : ""}, not a fixed price. You pay for the hours worked and the parts used, so the bill may be lower or higher. I’ll check with you before going over this figure.`);
  // One column of figures shows pence on every line or on none.
  const pence = [labour, net, vat, total].some(hasPence) ? 2 : 0;
  const lines = fixed ? [] : [
    line("q-labour", `Labour, about ${plural(hours, "hour")} at ${money(rate)} an hour`, money(labour, pence)),
    line("q-parts", "Parts and materials", money(parts, pence)),
  ];
  if (vat) {
    if (fixed) lines.push(line("q-net", "Price before VAT", money(net, pence)));
    lines.push(line("q-vat", "VAT at 20%", money(vat, pence)));
  }
  if (lines.length) lines.push(line("q-sum", "Total", money(total, pence), true));
  $("q-lines").tBodies[0].replaceChildren(...lines);
  $("q-lines").hidden = !lines.length;

  const table = $("q-rooms").querySelector("table");
  table.tBodies[0].replaceChildren(...rooms.map((r) => line(`q-room-${r.id}`, r.name.trim() || "Unnamed room", r.sockets || "None")));
  table.tFoot.replaceChildren(line("q-room-total", plural(rooms.length, "room"), sockets, true));
  list("q-included", "included");
  list("q-excluded", "excluded");
  text("q-days", `The work should take about ${plural(days, "working day")}.`);
  text("q-payment", field("payment").value);
  text("q-accept-words", `Sign below and send this back, or reply to say you accept the ${fixed ? "quote" : "estimate"}.`);
}

document.body.addEventListener("input", (event) => {
  if (!event.target.closest("#settings")) return;
  if (event.target.closest(".room")) return saveRooms(rowsNow());
  draw();
});
document.body.addEventListener("click", (event) => {
  if (event.target.closest("#add-room")) {
    const id = `added-${Date.now().toString(36)}`;
    saveRooms([...readRooms(), { id, name: "", sockets: 2 }]);
    Focus.to($(`room-${id}-name`), "move");
    return;
  }
  const button = event.target.closest(".room [data-act]");
  if (!button) return;
  const row = button.closest(".room");
  if (button.dataset.act === "remove") {
    const next = (row.nextElementSibling || row.previousElementSibling)?.dataset.room;
    saveRooms(rowsNow().filter((r) => r.id !== row.dataset.room));
    Focus.to(next ? $(`room-${next}-remove`) : $("add-room"), "move");
    return;
  }
  const count = row.querySelector(".count");
  count.value = Math.max(0, (Number(count.value) || 0) + (button.dataset.act === "more" ? 1 : -1));
  saveRooms(rowsNow());
});
document.addEventListener("lf-page-interface", draw);
draw();
