const O = [
  ["okafor-0800", "08.00", "Okafor", ["2 sourdough", "6 croissants"]],
  ["lindqvist-0815", "08.15", "Lindqvist", ["Birthday cake “Happy 40th Mia”"], "", 48],
  ["shah-0830", "08.30", "Shah", ["12 cinnamon buns"]],
  ["moreau-0830", "08.30", "Moreau", ["1 rye", "1 sourdough"]],
  ["t-okafor-0845", "08.45", "T. Okafor", ["24 croissants"], "", 55.2],
  ["brandt-0900", "09.00", "Brandt", ["3 baguettes"]],
  ["haddad-0915", "09.15", "Haddad", ["2 sourdough"], "SLICED"],
  ["pereira-0930", "09.30", "Pereira", ["Gluten free loaf"], "Keep away from the rest!!"],
  ["novak-0930", "09.30", "Novak", ["8 pain au chocolat"], "", 22.4],
  ["lindqvist-1000", "10.00", "Lindqvist", ["1 sourdough"]],
  ["achebe-1030", "10.30", "Achebe", ["Wedding cake"], "2 people to carry"],
  ["doyle-1100", "11.00", "Doyle", ["4 baguettes", "2 rye"], "", 19.6],
].map(([id, time, name, items, note = "", owes = 0]) => ({ id, time, name, items, note, owes }));
const surname = (o) => o.name.split(" ").pop();
for (const o of O) o.twin = O.find((x) => x !== o && surname(x) === surname(o));
const byId = (id) => O.find((o) => o.id === id);

// What is boxed / handed over at each time is invented for the drawing.
const SCENES = {
  "0745": { now: "07.45", boxed: [], gone: [] },
  "0840": { now: "08.40", boxed: [0, 1, 2, 3, 5], gone: [0, 2] },
  1005: { now: "10.05", boxed: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], gone: [0, 1, 2, 3, 4, 5, 6, 8] },
};
let now, st, past, sheet, open;
function load(key) {
  const s = SCENES[key] ?? SCENES["0840"];
  now = s.now;
  st = Object.fromEntries(O.map((o, i) => {
    const gone = s.gone.includes(i);
    return [o.id, { boxed: s.boxed.includes(i), gone, paid: !o.owes || gone }];
  }));
  past = []; sheet = null; open = null;
}
const mins = (t) => { const [h, m] = t.split("."); return h * 60 + +m; };
const gbp = (n) => "£" + n.toFixed(2);
const left = () => O.filter((o) => !st[o.id].gone);
const next = () => left().find((o) => mins(o.time) >= mins(now)) ?? left()[0];
const late = (o) => (st[o.id].gone ? 0 : Math.max(0, mins(now) - mins(o.time)));
const when = (o) => late(o) ? `${late(o)} min late` : o === next() ? "Next" : "";
const twin = (o) => (o.twin ? `<small class="twin">${o.twin.name === o.name ? "also" : o.twin.name} at ${o.twin.time}</small>` : "");
const note = (o) => (o.note ? `<b class="note">${o.note}</b>` : "");

const btn = (act, o, cls, body, extra = "") =>
  `<button type="button" class="${cls}" data-act="${act}" data-id="${o?.id ?? ""}" ${extra}>${body}</button>`;
const boxBtn = (o) => btn("box", o, "tick " + (st[o.id].boxed ? "on" : "todo"),
  `<i>${st[o.id].boxed ? "✓" : ""}</i>${st[o.id].boxed ? "Boxed" : "Not boxed"}`, `aria-pressed="${st[o.id].boxed}"`);
const payBtn = (o) => st[o.id].paid ? `<span class="paid">✓ Paid</span>` : btn("pay", o, "owes", `Owes ${gbp(o.owes)}`);

function head() {
  const l = left(), box = l.filter((o) => !st[o.id].boxed).length;
  const owed = O.reduce((n, o) => n + (st[o.id].paid ? 0 : o.owes), 0);
  const last = past.at(-1);
  return `<header class="bar"><strong class="clock">${now}</strong>
    <p><b>${l.length}</b> to collect<span><b>${box}</b> to box</span><span><b>${gbp(owed)}</b> owed</span></p>
    ${btn("add", null, "add", "+ Add order")}
    ${btn("undo", null, "undo", `Undo${last ? `<small>${last.say}</small>` : ""}`, last ? "" : "disabled")}</header>`;
}
const goneStrip = (p) => {
  const g = O.filter((o) => st[o.id].gone);
  return `<footer class="gone ${g.length > 7 ? "tight" : ""}"><span>Handed over</span>${g.map((o) => btn("back", o, "chip", o.name)).join("") || "<span>none yet</span>"}</footer>`;
};

const DRAW = {
  list: (p) => head() + `<div class="cols"><span>Time</span><span>Name</span><span>Order</span><span>Boxed?</span><span>Money</span><span></span></div>
    <ol>${O.map((o) => { const s = st[o.id]; return `
      <li ${p(o)} class="${s.gone ? "isgone" : ""} ${o === next() ? "next" : ""} ${late(o) ? "late" : ""}">
        <span class="time"><b>${o.time}</b><small>${when(o)}</small></span>
        <span class="who"><b>${o.name}</b>${twin(o)}</span>
        <span class="what">${o.items.join(", ")} ${note(o)}</span>
        ${s.gone ? `<span class="done">Handed over</span>${btn("back", o, "bring", "Bring back")}`
          : boxBtn(o) + payBtn(o) + btn("give", o, "give", "Hand over")}</li>`; }).join("")}</ol>`,

  ticket: (p) => {
    const o = (open && !st[open].gone && byId(open)) || next();
    const rest = left().filter((x) => x !== o);
    return head() + `<div class="two"><section class="big" ${o ? p(o, "big-") : ""}>${o ? `
      <p class="due"><b>${o.time}</b> ${late(o) ? `<em>${late(o)} min late</em>` : o === next() ? `<em>Next</em>` : ""}
        ${o !== next() ? btn("open", next(), "tonext", `Back to next: ${next().name}`) : ""}</p>
      <h3>${o.name}</h3>${twin(o)}
      <ul class="${o.items.join("").length > 22 ? "long" : ""}">${o.items.map((i) => `<li>${i}</li>`).join("")}</ul>${note(o)}
      <div class="acts">${boxBtn(o)}${payBtn(o)}${btn("give", o, "give", "Hand over")}</div>` : `<h3>All done</h3>`}</section>
      <nav class="queue">${rest.map((x) => `<button type="button" ${p(x)} data-act="open" data-id="${x.id}" class="${late(x) ? "late" : ""}">
        <span class="time"><b>${x.time}</b></span>
        <span class="who"><b>${x.name}</b><small>${when(x) ? `<em>${when(x)}</em> · ` : ""}${[...x.items, x.note].filter(Boolean).join(", ")}</small></span>
        <span class="flags"><span class="${st[x.id].boxed ? "ok" : "no"}">${st[x.id].boxed ? "✓ Boxed" : "Not boxed"}</span>${st[x.id].paid ? "" : `<span class="owe">Owes ${gbp(x.owes)}</span>`}</span></button>`).join("")}</nav></div>${goneStrip()}`;
  },

  shelves: (p) => {
    const card = (o) => `<button type="button" ${p(o)} data-act="${st[o.id].boxed ? "give" : "box"}" data-id="${o.id}" class="tile ${o === next() ? "next" : ""} ${late(o) ? "late" : ""}">
      <span class="time"><b>${o.time}</b><small>${when(o)}</small>${st[o.id].paid ? "" : `<span class="owe">owes<b>${gbp(o.owes)}</b></span>`}</span>
      <span class="who"><b>${o.name}</b><span>${o.items.join(", ")}</span>${note(o)}</span></button>`;
    const shelf = (cls, title, hint, os) => `<section class="shelf ${cls}"><h3>${title} <b>${os.length}</b><small>${hint}</small></h3><div>${os.map(card).join("") || `<p>Nothing here</p>`}</div></section>`;
    return head() + `<div class="two">${shelf("tobox", "To box", "Tap when it’s boxed", left().filter((o) => !st[o.id].boxed))}
      ${shelf("ready", "Boxed, ready", "Tap to hand over", left().filter((o) => st[o.id].boxed))}</div>${goneStrip()}`;
  },
};
function sheetHtml() {
  if (sheet.kind === "add") return `<div class="veil"><div class="sheet" role="dialog" aria-label="Add order"><h3>Adding an order comes next</h3>
    <p>It isn’t drawn yet. I’ll draw it in the style you pick.</p><div>${btn("close", null, "plain", "Go back")}</div></div></div>`;
  const o = byId(sheet.id), owe = !st[o.id].paid;
  return `<div class="veil"><div class="sheet" role="dialog" aria-label="Hand over"><h3>${owe ? `${o.name} owes ${gbp(o.owes)}` : `Which ${surname(o)}?`}</h3>
    <p>This is the ${o.time} order: ${o.items.join(", ")}.${o.twin ? ` ${st[o.twin.id].gone ? `The ${o.twin.time} ${o.twin.name} order has already gone.` : `${o.twin.name === o.name ? "There’s another" : `${o.twin.name} has one`} at ${o.twin.time}: ${o.twin.items.join(", ")}.`}` : ""}</p>
    <div>${btn("close", null, "plain", "Go back")}${btn("confirm", o, "give", owe ? "They’ve paid, hand over" : "Hand over this one")}</div></div></div>`;
}
function draw() {
  const a = document.activeElement?.closest?.(".screen [data-act]");
  const was = a && [a.closest(".screen").id, a.dataset.act, a.dataset.id];
  for (const k of Object.keys(DRAW)) {
    const full = document.getElementById("screen-" + k), mini = document.getElementById("mini-" + k);
    if (!full) continue;
    full.innerHTML = DRAW[k]((o, pre = "") => `id="${k}-${pre}${o.id}"`) + (sheet?.on === full.id ? sheetHtml() : "");
    mini.innerHTML = DRAW[k](() => "");
  }
  if (!was) return;
  const s = document.getElementById(was[0]);
  (s.querySelector(".sheet .give, .sheet .plain") ?? s.querySelector(`[data-act="${was[1]}"][data-id="${was[2]}"]`)
    ?? s.querySelector(was[2] ? `[data-id="${was[2]}"]` : ".undo:enabled") ?? s.querySelector(".undo:enabled"))?.focus({ preventScroll: true });
}
const save = (say) => { past.push({ say, st: structuredClone(st) }); };
const time = () => document.querySelector('#scene input[name="time"]:checked')?.value;

document.body.addEventListener("click", (e) => {
  const b = e.target.closest("#till-screen [data-act]");
  if (!b) return;
  const { act, id } = b.dataset, o = byId(id), on = b.closest(".screen")?.id;
  if (act === "restart") load(time());
  if (act === "undo" && past.length) { st = past.pop().st; sheet = null; }
  if (act === "box") { save(`${o.name} ${st[id].boxed ? "unboxed" : "boxed"}`); st[id].boxed = !st[id].boxed; }
  if (act === "pay") { save(`${o.name} paid`); st[id].paid = true; }
  if (act === "back") { save(`${o.name} back`); st[id].gone = false; }
  if (act === "open") open = id === next()?.id ? null : id;
  if (act === "add") sheet = { on, kind: "add" };
  if (act === "close") sheet = null;
  // Stop and ask when money is owed, or (on the shelves, where the card can't say so) the name is shared.
  const ask = act === "give" && (!st[id].paid || (on === "screen-shelves" && o.twin && !st[o.twin.id].gone));
  if (ask) sheet = { on, id };
  else if (act === "give" || act === "confirm") {
    save(`${o.name} handed over`);
    Object.assign(st[id], { boxed: true, paid: true, gone: true });
    sheet = null; open = null;
  }
  draw();
});
document.body.addEventListener("input", (e) => { if (e.target.closest("#scene")) { load(time()); draw(); } });
document.addEventListener("lf-page-interface", draw);
load(time()); draw();
