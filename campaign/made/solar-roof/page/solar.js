import { PLACES, PANEL, typicalUse, grid, chimney, sunAt, shadow, roofOutput, year, best } from "/page/model.js";
const $ = (id) => document.getElementById(id);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SIZES = [0, 5, 10, 15];
const ten = (n) => (Math.round(n / 10) * 10).toLocaleString("en");
const one = (n) => Math.max(0, Math.round(n)).toLocaleString("en");
const metres = (n) => `${n.toFixed(1)} m (${(n * 3.281).toFixed(1)} ft)`;
const POINTS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
const compass = (d) => POINTS[Math.round((((d % 360) + 360) % 360) / 45) % 8];
const facingWords = (d) => d === 180 ? "due south" : d === 225 ? "south-west" : d === 270 ? "due west" : d < 225 ? `${d - 180}° west of south` : `${270 - d}° south of west`;

// What the markup leaves for the script to fill.
function furnish() {
  if (!$("place").options.length) for (const [id, p] of Object.entries(PLACES)) $("place").add(new Option(p.name, id, id === "london", id === "london"));
  if (!$("month").options.length) MONTHS.forEach((m, i) => $("month").add(new Option(m, i, i === 11, i === 11)));
  if (!$("bars").children.length) $("bars").innerHTML = MONTHS.map((m) => `<div id="bar-${m.toLowerCase()}"><i class="made"></i><i class="stack"><i class="direct"></i><i class="stored"></i><i class="bought"></i></i><em>${m.slice(0, 3)}</em></div>`).join("");
}

const num = (id) => Number($(id).value);
const picked = (name) => $("setup").elements[name].value;
function facts() {
  const width = num("width"), slope = num("slope");
  return {
    place: picked("place"), width, slope, pitch: num("pitch"), facing: num("facing"), turn: picked("turn"), chimney: true,
    chimneyX: Math.min(num("chimney_x"), width - 0.4), chimneyY: Math.min(num("chimney_y"), slope - 0.4), chimneyTall: num("chimney_tall"),
  };
}
let memoKey, memo;
function output(f) {
  const key = JSON.stringify(f);
  if (key !== memoKey) { memo = roofOutput(f); memoKey = key; }
  return memo;
}
const layout = () => $("layout").value.split(" ").filter(Boolean);
let wanted, wrote, turn;
function put(field, value) {
  if (field.value === String(value)) return;
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
// Keep the reader's panels where they put them; move only those that no longer fit.
function settle(target) {
  const f = facts(), out = output(f), order = best(out).map((o) => o.cell.id), free = new Set(order);
  const now = layout();
  if (wrote !== undefined && $("layout").value !== wrote) wanted = now;
  wanted ??= now;
  if (turn !== undefined && turn !== f.turn) wanted = order.slice(0, wanted.length);
  turn = f.turn;
  put($("chimney_x"), Math.min(num("chimney_x"), f.chimneyX));
  put($("chimney_y"), Math.min(num("chimney_y"), f.chimneyY));
  if (target === "panels" && num("panels") !== now.length) {
    const n = num("panels"), have = now.filter((c) => free.has(c)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    wanted = [...have, ...order.filter((c) => !have.includes(c))].slice(0, n);
  }
  const kept = wanted.filter((c) => free.has(c));
  place([...kept, ...order.filter((c) => !kept.includes(c))].slice(0, wanted.length), order.length);
}
function place(cells, room) {
  wrote = cells.join(" ");
  const slider = $("panels");
  if (room !== undefined) slider.max = Math.max(room, cells.length);
  put($("layout"), wrote);
  put(slider, cells.length);
}

let now, shown = null;
function draw() {
  if (!$("solar")) return;
  furnish();
  const f = facts(), out = output(f), on = new Set(layout()), chosen = out.filter((o) => on.has(o.cell.id) && !o.cell.blocked);
  $("panels").max = Math.max(out.filter((o) => !o.cell.blocked).length, chosen.length);
  const guess = typicalUse(num("use") || 0, picked("heating"));
  if (!$("bill-grid").children.length) return;
  const typed = MONTHS.map((_, i) => $(`bill-${i + 1}`).value);
  MONTHS.forEach((_, i) => { $(`bill-${i + 1}`).placeholder = one(guess[i]); });
  const use = typed.map((v, i) => (v === "" ? guess[i] : Number(v)));
  const battery = Number(picked("battery")), runs = Object.fromEntries(SIZES.map((s) => [s, year(chosen, use, picked("pattern"), s)]));
  now = runs[battery];
  drawRoof(f, out, on, chosen);
  drawMonths(battery);
  for (const s of SIZES) $(`battery-${s}`).querySelector("small").textContent = `buy ${ten(runs[s].all.bought)}`;
  words(f, chosen, battery, runs, typed);
}

function drawRoof(f, out, on, chosen) {
  const roof = $("roof"), spots = $("spots");
  roof.style.setProperty("--ratio", f.width / f.slope);
  const pct = (x, of) => `${(100 * x) / of}%`;
  const live = new Set();
  for (const o of out) {
    if (o.cell.blocked) continue;
    const { id, row, col, x, y, w, h } = o.cell, key = `spot-${id}`;
    live.add(key);
    let b = $(key);
    if (!b) { b = document.createElement("button"); b.type = "button"; b.id = key; b.dataset.cell = id; spots.append(b); }
    Object.assign(b.style, { left: pct(x, f.width), width: pct(w, f.width), top: pct(f.slope - y - h, f.slope), height: pct(h, f.slope) });
    b.textContent = Math.round(o.year);
    b.setAttribute("aria-pressed", on.has(id));
    b.setAttribute("aria-label", `Row ${row} from the ridge, spot ${col} from the left: ${Math.round(o.year)} kWh a year`);
  }
  for (const b of [...spots.children]) if (!live.has(b.id)) b.remove();
  const c = chimney(f);
  Object.assign($("chimney").style, { left: pct(c.x - c.w / 2, f.width), width: pct(c.w, f.width), top: pct(f.slope - c.y - c.d / 2, f.slope), height: pct(c.d, f.slope) });
  $("side-left").textContent = `${compass(f.facing + 90)} end`;
  $("side-right").textContent = `${compass(f.facing - 90)} end`;

  const month = num("month"), hour = num("hour"), lat = PLACES[f.place].lat, h12 = Math.floor((hour + 11) % 12) + 1;
  const pts = shadow(f, lat, month, hour), svg = $("shade");
  svg.setAttribute("viewBox", `0 0 ${f.width} ${f.slope}`);
  svg.setAttribute("preserveAspectRatio", "none");
  const lit = Boolean(pts);
  svg.innerHTML = lit ? `<polygon points="${pts.map(([x, y]) => `${x},${f.slope - y}`).join(" ")}"/>` : `<polygon points="0,0 ${f.width},0 ${f.width},${f.slope} 0,${f.slope}"/>`;
  const up = sunAt(f, lat, month, hour).up > 0.01;
  $("hour-words").textContent = `${h12}:${hour % 1 ? "30" : "00"} ${hour < 12 ? "am" : "pm"}${lit ? "" : up ? ", sun is behind the roof" : ", sun is down"}`;
  const made = chosen.reduce((a, o) => a + o.year, 0), open = chosen.reduce((a, o) => a + o.open, 0), lost = open - made;
  $("shade-words").textContent = !chosen.length ? "No panels yet." : lost < 5 ? "Over the year, the chimney costs these panels almost nothing." :
    `Over the year, the chimney costs these panels about ${one(lost)} kWh, or ${lost / open < 0.01 ? "under 1" : Math.round((100 * lost) / open)}% of what they’d make.`;
}

function drawMonths(battery) {
  const top = Math.max(50, ...now.months.map((m) => Math.max(m.made, m.use)));
  const step = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000].find((s) => top / s <= 4) ?? 20000, max = Math.ceil(top / step) * step;
  let axis = "";
  for (let v = 0; v <= max; v += step) axis += `<div style="bottom:${(100 * v) / max}%"><span>${v.toLocaleString("en")}</span></div>`;
  $("axis").innerHTML = axis;
  now.months.forEach((m, i) => {
    const bar = $("bars").children[i];
    bar.querySelector(".made").style.height = `${(100 * m.made) / max}%`;
    for (const k of ["direct", "stored", "bought"]) {
      const seg = bar.querySelector(`.${k}`);
      seg.style.height = `${(100 * m[k]) / max}%`;
      seg.style.display = m[k] < 0.5 ? "none" : "";
    }
  });
  $("rows").innerHTML = [...now.months.map((m, i) => [MONTHS[i], m]), ["Year", now.all]].map(([name, m]) =>
    `<tr id="row-${name.toLowerCase()}"><th scope="row">${name}</th>${["made", "use", "direct", "stored", "bought", "sent"].map((k) => `<td>${one(m[k])}</td>`).join("")}</tr>`).join("");
  readout();
}
function readout() {
  if (!now) return;
  [...$("bars").children].forEach((b, i) => b.classList.toggle("on", i === shown));
  const m = shown === null ? now.all : now.months[shown];
  $("readout").textContent = `${shown === null ? "Whole year" : MONTHS[shown]}: make ${one(m.made)}, use ${one(m.use)}. Of that, ${one(m.direct)} comes straight from the panels${m.stored >= 0.5 ? `, ${one(m.stored)} from the battery` : ""} and ${one(m.bought)} from the grid. You’d send ${one(m.sent)} out.`;
}

function spells() {
  const over = now.months.map((m) => m.made >= m.use);
  if (over.every(Boolean)) return "You’d make more than you use in every month.";
  if (!over.some(Boolean)) return "You’d make less than you use in every month.";
  const starts = over.flatMap((x, i) => (x && !over[(i + 11) % 12] ? [i] : []));
  const runs = starts.map((s) => { let e = s; while (over[(e + 1) % 12]) e = (e + 1) % 12; return s === e ? `in ${MONTHS[s]}` : `from ${MONTHS[s]} to ${MONTHS[e]}`; });
  return `You’d make more than you use ${runs.join(" and ")}.`;
}
function words(f, chosen, battery, runs, typed) {
  const n = chosen.length, a = now.all, panels = `${n} panel${n === 1 ? "" : "s"}`;
  $("verdict").textContent = n ? `${panels} would make about ${ten(a.made)} kWh a year, and you use ${ten(a.use)}. ${spells()} ` +
    (battery ? `With a ${battery} kWh battery you’d still buy ${ten(a.bought)} kWh from the grid, down from ${ten(runs[0].all.bought)} without one.` : `You’d still buy ${ten(a.bought)} kWh from the grid, mostly after dark and in winter.`)
    : `With no panels, you buy all ${ten(a.use)} kWh you use in a year.`;
  $("width-words").textContent = metres(f.width);
  $("slope-words").textContent = metres(f.slope);
  $("facing-words").textContent = facingWords(f.facing);
  $("cx-words").textContent = metres(f.chimneyX);
  $("cy-words").textContent = metres(f.chimneyY);
  $("ct-words").textContent = metres(f.chimneyTall);
  const real = $("checked").checked;
  $("guess-note").textContent = real ? "Marked as your real figures. Untick the box below if any is still a guess." : "You haven’t told me these yet, so they start as my guesses. Correct them first: they move every figure.";
  $("roof-line").textContent = `${f.width.toFixed(1)} × ${f.slope.toFixed(1)} m, ${f.pitch}° steep, facing ${facingWords(f.facing)}`;
  const rows = new Map();
  for (const o of chosen) rows.set(o.cell.row, [...(rows.get(o.cell.row) ?? []), o.cell.col]);
  const where = [...rows].sort((x, y) => x[0] - y[0]).map(([r, c]) => `row ${r} from the ridge, spot${c.length > 1 ? "s" : ""} ${c.sort((x, y) => x - y).join(", ")}`).join("; ");
  $("summary").textContent = (n ? `${panels} (${(n * PANEL.kw).toFixed(1)} kW), ${f.turn === "portrait" ? "upright" : "sideways"}: ${where}, counting from the left. ` : "No panels. ") +
    (battery ? `${battery} kWh battery. ` : "No battery. ") +
    `Makes about ${ten(a.made)} kWh a year against ${ten(a.use)} used. ${real ? "Roof and use are your real figures." : "Roof and use include guesses."}`;
}

// Bill fields carry names, so they stand in the markup's empty box before Leaf reads the form.
if (!$("bill-grid").children.length) $("bill-grid").innerHTML = MONTHS.map((m, i) => `<label for="bill-${i + 1}">${m.slice(0, 3)}<input type="number" id="bill-${i + 1}" name="use_${i + 1}" min="0" max="20000" step="any"></label>`).join("");
furnish();

let queued = false;
const redraw = () => { if (!queued) { queued = true; queueMicrotask(() => { queued = false; draw(); }); } };
document.body.addEventListener("input", (e) => {
  if (!e.target.closest?.("#solar")) return;
  if (e.target.id !== "layout" && e.target.form?.id === "setup") settle(e.target.id);
  redraw();
});
document.body.addEventListener("click", (e) => {
  const spot = e.target.closest?.("#spots button");
  if (spot) {
    const id = spot.dataset.cell, have = layout();
    wanted = have.includes(id) ? have.filter((c) => c !== id) : [...have, id];
    place(wanted);
  } else if (e.target.closest?.("#sunniest")) {
    wanted = best(output(facts())).map((o) => o.cell.id).slice(0, layout().length);
    place(wanted);
  }
});
// Drag the chimney.
let grab = null;
document.body.addEventListener("pointerdown", (e) => {
  if (!e.target.closest?.("#chimney")) return;
  e.preventDefault();
  const f = facts();
  grab = { x: e.clientX, y: e.clientY, cx: f.chimneyX, cy: f.chimneyY };
  $("chimney").setPointerCapture(e.pointerId);
});
document.body.addEventListener("pointermove", (e) => {
  if (grab) {
    const box = $("tiles").getBoundingClientRect(), f = facts();
    const fit = (v, of) => Math.min(of - 0.4, Math.max(0.4, v)).toFixed(1);
    put($("chimney_x"), fit(grab.cx + ((e.clientX - grab.x) / box.width) * f.width, f.width));
    put($("chimney_y"), fit(grab.cy - ((e.clientY - grab.y) / box.height) * f.slope, f.slope));
  }
  const bar = e.target.closest?.("#bars > div"), i = bar ? [...bar.parentNode.children].indexOf(bar) : null;
  if (i !== shown && (bar || !$("chart").contains(document.activeElement))) { shown = i; readout(); }
});
for (const type of ["pointerup", "pointercancel"]) document.body.addEventListener(type, () => { grab = null; });
document.body.addEventListener("keydown", (e) => {
  if (e.target.id !== "chart" || !["ArrowLeft", "ArrowRight", "Escape"].includes(e.key)) return;
  if (e.key === "Escape" && shown === null) return;
  e.preventDefault();
  shown = e.key === "Escape" ? null : shown === null ? (e.key === "ArrowRight" ? 0 : 11) : (shown + (e.key === "ArrowRight" ? 1 : 11)) % 12;
  readout();
});
document.body.addEventListener("focusout", (e) => { if (e.target.id === "chart") { shown = null; readout(); } });
// Reset, undo and other tabs change the settings without an input event here.
const observer = new MutationObserver(redraw);
document.addEventListener("lf-page-interface", () => { observer.observe($("solar"), { attributes: true }); draw(); });
draw();
