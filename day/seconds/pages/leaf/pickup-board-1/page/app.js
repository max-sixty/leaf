const O = [
  ["okafor","08.00","Okafor",["2 sourdough","6 croissants"]],
  ["lindqvist-cake","08.15","Lindqvist",["Birthday cake"],"“Happy 40th Mia”",48],
  ["shah","08.30","Shah",["12 cinnamon buns"]],
  ["moreau","08.30","Moreau",["1 rye","1 sourdough"]],
  ["t-okafor","08.45","T. Okafor",["24 croissants"],"",55.2],
  ["brandt","09.00","Brandt",["3 baguettes"]],
  ["haddad","09.15","Haddad",["2 sourdough"],"SLICED"],
  ["pereira","09.30","Pereira",["Gluten free loaf"],"Keep away from the rest!!"],
  ["novak","09.30","Novak",["8 pain au chocolat"],"",22.4],
  ["lindqvist-loaf","10.00","Lindqvist",["1 sourdough"]],
  ["achebe","10.30","Achebe",["Wedding cake"],"2 people to carry"],
  ["doyle","11.00","Doyle",["4 baguettes","2 rye"],"",19.6],
].map(([id,time,name,items,note="",due=0]) => ({id,time,name,items,note,due}));
const surname = o => o.name.split(" ").pop();
for (const o of O) o.other = O.find(p => p !== o && surname(p) === surname(o));

// What has happened by each time of day. Invented: the paper list doesn't say.
const SO_FAR = {
  "0745": {boxed:[], paid:[], gone:[]},
  "0820": {boxed:["okafor","lindqvist-cake","shah","brandt","achebe"], paid:[], gone:["okafor"]},
  "1005": {boxed:["okafor","lindqvist-cake","shah","moreau","t-okafor","brandt","haddad","pereira","novak","lindqvist-loaf"],
           paid:["lindqvist-cake","t-okafor","novak"],
           gone:["okafor","lindqvist-cake","shah","moreau","t-okafor","brandt","haddad","novak"]},
};
const $ = id => document.getElementById(id);
const when = () => document.querySelector("#when input:checked")?.value ?? "0820";
const look = () => document.querySelector("#look input:checked")?.value ?? "";
const mins = t => +t.slice(0,2)*60 + +t.slice(-2);
const money = n => "£" + n.toFixed(2);
let open = null, asking = null;   // order opened out of turn; order whose money is being asked about

function morning() {
  let m = null;
  try { m = JSON.parse($("morning").value); } catch {}
  return m?.when === when() ? m : {when: when(), ...SO_FAR[when()], last: null};
}
function save(m) {
  $("morning").value = m ? JSON.stringify(m) : "";
  $("morning").dispatchEvent(new Event("input", {bubbles: true}));
}
function change(o, set, words) {
  const {boxed, paid, gone, when} = morning(), next = {when, boxed, paid, gone};
  for (const [k, on] of Object.entries(set)) next[k] = on ? [...new Set([...next[k], o.id])] : next[k].filter(x => x !== o.id);
  next.last = {words: `${o.name} ${words}`, back: {boxed, paid, gone}};
  save(next);
}

const tick = on => `<span class="tick ${on ? "on" : ""}">${on ? "✓" : ""}</span>`;
const act = (a, o, cls, body, more = "") => `<button type="button" class="${cls}" data-act="${a}" data-o="${o.id}" ${more}>${body}</button>`;

function draw() {
  if (!$("screen-list")) return;
  const m = morning(), now = mins(m.when);
  const L = O.map(o => ({...o, boxed: m.boxed.includes(o.id), gone: m.gone.includes(o.id), owes: o.due > 0 && !m.paid.includes(o.id)}));
  const next = L.find(o => !o.gone), left = L.filter(o => !o.gone), owing = L.filter(o => o.owes);
  const cls = o => (o === next ? " is-next" : "") + (o.gone ? " gone" : "");
  const bar = `<div class="bar"><span class="clock">${m.when.slice(0,2)}.${m.when.slice(2)}</span>
    <span><b>${left.length}</b> to collect</span><span><b>${left.filter(o => !o.boxed).length}</b> to box</span>
    <span><b>${money(owing.reduce((s,o) => s + o.due, 0))}</b> owed</span>
    <button type="button" class="undo" data-act="undo" ${m.last ? "" : "disabled"}>Undo: ${m.last?.words ?? ""}</button></div>`;
  const boxBtn = o => act("box", o, "btn" + (o.boxed ? " boxed" : ""), `<span class="tick">${o.boxed ? "✓" : ""}</span>${o.boxed ? "Boxed" : "Not boxed"}`, `aria-pressed="${o.boxed}"`);
  const payBtn = o => o.due ? act("pay", o, "btn " + (o.owes ? "owes" : "paid"), `<span class="tick">${o.owes ? "" : "✓"}</span>${o.owes ? "Owes " + money(o.due) : "Paid"}`, `aria-pressed="${!o.owes}"`)
    : `<span class="prepaid"><b>✓</b> Paid</span>`;
  const warn = o => o.note ? `<span class="warn-tag">${o.note}</span>` : "";
  const owe = o => o.owes ? `<span class="pill">${"Owes " + money(o.due)}</span>` : "";

  const list = bar + `<div class="rows">` + L.map(o => `<div class="row${cls(o)}" id="list-${o.id}">
    <span class="t">${o.time}</span>
    <span class="n">${o.name}${o.other ? `<span class="also">another at ${o.other.time}</span>` : ""}</span>
    <span class="i">${o.items.join(", ")}${o.note ? "<br>" + warn(o) : ""}</span>
    ${boxBtn(o)}${payBtn(o)}${act("take", o, "btn", o.gone ? "✓ Collected" : "Collected?", `aria-pressed="${o.gone}"`)}</div>`).join("") + `</div>`;

  const cur = L.find(o => o.id === open) ?? next;
  const late = cur ? now - mins(cur.time.replace(".", "")) : 0;
  const turn = !cur ? "" : cur.gone ? "Collected" : late > 0 ? `${late} min late` : cur === next ? "Next" : `in ${-late} min`;
  const one = bar + `<div class="split">` + (cur ? `<div class="big${cls(cur)}" id="next-big">
      <div class="tag"><span>${cur.time}</span><span>${turn}</span></div>
      <h3>${cur.name}</h3><span class="also">${cur.other ? `Check: there’s another ${surname(cur)} order at ${cur.other.time}` : ""}</span>
      <ul class="items">${cur.items.map(i => `<li>${i}</li>`).join("")}</ul>${warn(cur)}
      <div class="acts">${boxBtn(cur)}${payBtn(cur)}${act("take", cur, "btn take", cur.gone ? "Not collected after all" : "Collected")}</div></div>`
    : `<div class="big"><h3>All collected</h3></div>`) +
    `<div class="queue">` + L.map(o => act("open", o, `q${cls(o)}${o === cur ? " sel" : ""}`,
      `<span>${o.time}</span><span class="qn">${o.name}</span><span>${o.owes ? `<span class="pill">${money(o.due)}</span>` : ""}</span>${tick(o.boxed)}`,
      `id="next-${o.id}" aria-label="${o.time} ${o.name}, ${o.gone ? "collected" : o.boxed ? "boxed" : "not boxed"}${o.owes ? ", owes " + money(o.due) : ""}"`)).join("") + `</div></div>`;

  const card = (a, o) => act(a, o, "card" + cls(o), `<span class="l1"><span>${o.time}</span>${owe(o)}</span>
    <span class="l2">${o.name}${o.other ? `<span class="also">also ${o.other.time}</span>` : ""}</span>
    <span class="l3">${o.items.join(", ")}</span>${warn(o)}`, `id="shelf-${o.id}"`);
  const shelf = bar + `<div class="cols">
    <div class="col"><div class="colhead"><h3>To box</h3><p>Tap when it’s boxed</p></div><div class="cards">${left.filter(o => !o.boxed).map(o => card("box", o)).join("")}</div></div>
    <div class="col ready"><div class="colhead"><h3>✓ Boxed</h3><p>Tap when they’ve taken it</p></div><div class="cards">${left.filter(o => o.boxed).map(o => card("take", o)).join("")}</div></div>
    <div class="col"><div class="colhead"><h3>Collected</h3></div><div class="goneList">${L.filter(o => o.gone).map(o => `<div class="g" id="shelf-${o.id}">${o.time} ${o.name}${owe(o)}</div>`).join("")}</div></div></div>`;

  const q = L.find(o => o.id === asking);
  const ask = q ? `<div class="ask" role="dialog" aria-label="Money still owed"><div><h3>${q.name} still owes ${money(q.due)}</h3>
    ${act("take-paid", q, "btn boxed", "They’ve paid now")}${act("take-owing", q, "btn", "They’ve taken it, but still owe")}${act("cancel", q, "btn", "Go back")}</div></div>` : "";

  const f = document.activeElement?.closest?.(".screen [data-act]");
  const at = f && [f.closest(".screen").id, f.dataset.act, f.dataset.o];
  const picked = look();
  for (const [k, html] of Object.entries({list, next: one, shelf})) {
    $("screen-" + k).innerHTML = html + (k === picked ? ask : "");
    $("screen-" + k).inert = k !== picked;
  }
  const s = picked && $("screen-" + picked);
  if (s && q) s.querySelector(".ask button").focus({preventScroll: true});
  else if (s && at?.[0] === s.id) [...s.querySelectorAll("[data-act]")].find(b => b.dataset.act === at[1] && b.dataset.o === at[2])?.focus({preventScroll: true});
}

document.body.addEventListener("click", e => {
  if (e.target.closest("#again")) { open = asking = null; save(null); return; }
  if (e.target.closest("#all")) {
    asking = null;
    const r = document.querySelector("#look input:checked");
    if (r) { r.checked = false; r.dispatchEvent(new Event("input", {bubbles: true})); }
    return;
  }
  const b = e.target.closest(".screen [data-act]");
  if (!b) return;
  const m = morning(), o = O.find(x => x.id === b.dataset.o), has = k => m[k].includes(o.id);
  switch (b.dataset.act) {
    case "undo": open = asking = null; save({when: m.when, ...m.last.back, last: null}); break;
    case "box": change(o, {boxed: !has("boxed")}, has("boxed") ? "not boxed" : "boxed"); break;
    case "pay": change(o, {paid: !has("paid")}, has("paid") ? "not paid" : "paid"); break;
    case "open": open = o.id; draw(); break;
    case "take":
      if (has("gone")) change(o, {gone: false}, "not collected");
      else if (o.due && !has("paid")) { asking = o.id; draw(); }
      else { open = null; change(o, {gone: true, boxed: true}, "collected"); }
      break;
    case "take-paid": open = asking = null; change(o, {gone: true, boxed: true, paid: true}, "paid, collected"); break;
    case "take-owing": open = asking = null; change(o, {gone: true, boxed: true}, "collected, owes"); break;
    case "cancel": asking = null; draw(); break;
  }
});
document.body.addEventListener("input", e => {
  if (!e.target.closest("#till")) return;
  if (e.target.name === "note") return;
  if (e.target.name === "when" || e.target.name === "look") open = asking = null;
  draw();
});
const fit = new ResizeObserver(es => { for (const e of es) if (e.contentRect.width) e.target.firstElementChild.style.transform = `scale(${e.contentRect.width / 1180})`; });
function start() { document.querySelectorAll(".glass").forEach(g => fit.observe(g)); draw(); }
document.addEventListener("lf-page-interface", start);
start();
