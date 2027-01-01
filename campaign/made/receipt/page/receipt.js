import { Focus } from "/runtime/leaf.js";

const PARTS = {
  logo: "Logo", address: "Address", items: "Items and total", vat: "VAT lines", points: "Loyalty points",
  returns: "Returns policy", pick: "Staff recommendation", hours: "Opening hours",
};
const $ = (id) => document.getElementById(id);
const val = (id) => $(id).value.trim();
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};

// ---- Printer text: every line is set in the roll's own number of characters.
const wrap = (text, cols) => text.split("\n").flatMap((para) => {
  const out = [];
  let line = "";
  // Keep the spaces the user typed when the line already fits.
  if (para.length <= cols) return [para.trim()];
  for (let word of para.trim().split(/\s+/)) {
    while (word.length > cols) {
      if (line) { out.push(line); line = ""; }
      out.push(word.slice(0, cols)); word = word.slice(cols);
    }
    if (!line) line = word;
    else if (line.length + 1 + word.length <= cols) line += " " + word;
    else { out.push(line); line = word; }
  }
  out.push(line);
  return out;
});
const centre = (text, cols) => wrap(text, cols).map((l) => " ".repeat(Math.floor((cols - l.length) / 2)) + l);
const ends = (left, right, cols) => {
  const lines = wrap(left, cols - right.length - 1);
  const last = lines.pop();
  return [...lines, last + right.padStart(cols - last.length)];
};
const strong = (lines) => lines.map((text) => ({ text, cls: "strong" }));

const SLIPS = {
  address: (c, on) => [...(on.includes("logo") ? [] : strong(centre(val("name"), c))), ...centre(val("address"), c)],
  items(c, on) {
    const code = (k) => (on.includes("vat") ? " " + k : "");
    return [
      ...ends("14 Mar 2027  11:42", c > 40 ? "Receipt 004817" : "No. 004817", c),
      "-".repeat(c),
      ...ends("Orbital", "9.99" + code("A"), c),
      ...ends("A Month in the Country", "9.99" + code("A"), c),
      ...ends("Greetings card, 2 @ 3.25", "6.50" + code("B"), c),
      "-".repeat(c),
      ...ends("TOTAL", "£26.48", c / 2).map((text) => ({ text, cls: "big" })),
      ...ends("Paid by card, contactless", "£26.48", c),
    ];
  },
  vat(c) {
    const row = (a, rate, net, vat) => a.padEnd(c - 24) + rate.padStart(6) + net.padStart(9) + vat.padStart(9);
    return [...strong([row("VAT", "Rate", "Net", "VAT")]), row("A Books", "0%", "19.98", "0.00"),
      row("B Other", "20%", "5.42", "1.08"), ...wrap("VAT no. " + val("vatno"), c)];
  },
  points: (c) => [...strong(["YOUR POINTS"]), ...ends("Earned today", "26", c), ...ends("Balance", "341", c), ...wrap(val("reward"), c)],
  returns: (c) => [...strong(["RETURNS"]), ...wrap(val("returns"), c)],
  pick: (c) => [...strong(["WE RECOMMEND"]), ...wrap(val("pick"), c)],
  hours: (c) => [...strong(centre("OPENING HOURS", c)), ...centre(val("hours"), c)],
};
const BOOK = `<svg viewBox="0 0 90 50" aria-hidden="true"><path d="M45 12C36 4 20 3 5 6v34c15-3 31-2 40 6 9-8 25-9 40-6V6C70 3 54 4 45 12Z" fill="#191919"/><path d="M45 13v31M13 15c9-1 18 0 25 4M13 23c9-1 18 0 25 4M13 31c9-1 18 0 25 4M77 15c-9-1-18 0-25 4M77 23c-9-1-18 0-25 4M77 31c-9-1-18 0-25 4" fill="none" stroke="#fdfdfb" stroke-width="2.4"/></svg>`;

const slip = (key, cols, on) => {
  const box = el("section", { id: "slip-" + key, className: "slip" });
  box.setAttribute("aria-label", PARTS[key]);
  if (key === "logo") {
    box.innerHTML = BOOK;
    box.append(el("p", { textContent: val("name") }));
  } else {
    for (const line of SLIPS[key](cols, on))
      box.append(el("div", { textContent: line.text ?? (line || " "), className: line.cls ?? "" }));
  }
  return box;
};

// ---- The list. Its order and ticks live in the hidden field; a leading "-" means left off.
const rows = {};
const buildRows = () => {
  for (const [key, name] of Object.entries(PARTS)) {
    const box = el("input", { type: "checkbox", id: "show-" + key });
    if (key === "items") box.disabled = true;
    const step = (dir, glyph) => {
      const b = el("button", { type: "button", className: "step", id: `${dir}-${key}`, textContent: glyph });
      b.setAttribute("aria-label", `Move ${name} ${dir}`);
      return b;
    };
    const grip = el("span", { className: "grip", textContent: "⠿" });
    grip.setAttribute("aria-hidden", "true");
    rows[key] = el("li", { id: "row-" + key }, grip,
      el("label", { className: "part-name" }, box, name),
      el("span", { className: "mm" }), step("up", "↑"), step("down", "↓"));
    rows[key].dataset.key = key;
  }
};
buildRows();
const listed = () => [...$("part-list").children].map((li) => li.dataset.key);
const ticked = (key) => key === "items" || $("show-" + key).checked;
const commit = () => {
  const next = listed().map((k) => (ticked(k) ? k : "-" + k)).join(",");
  if (next === $("layout").value) return;
  $("layout").value = next;
  $("layout").dispatchEvent(new Event("input", { bubbles: true }));
};

let lit = null;
const light = (key) => {
  lit = key;
  for (const s of $("paper-strip").children) s.classList.toggle("lit", s.id === "slip-" + key);
};

const drawPaper = () => {
  const roll = Number(document.querySelector('#paper input:checked')?.value ?? 80);
  const cols = roll === 80 ? 48 : 32;
  const strip = $("paper-strip");
  strip.style.setProperty("--roll", roll);
  strip.style.setProperty("--edge", (roll - cols * 1.5) / 2);
  // Printer characters are 1.5 mm wide, whichever typewriter face this computer has.
  const pen = document.createElement("canvas").getContext("2d");
  pen.font = "100px " + getComputedStyle(strip).fontFamily;
  strip.style.setProperty("--fit", 1.5 - (pen.measureText("0").width / 100) * 2.5);
  const on = listed().filter(ticked);
  strip.replaceChildren(...on.map((k) => slip(k, cols, on)));
  light(lit);

  const mm = (node) => Math.round((node.getBoundingClientRect().height / strip.getBoundingClientRect().width) * roll);
  const all = listed();
  all.forEach((k, i) => {
    const row = rows[k];
    row.classList.toggle("off", !ticked(k));
    row.querySelector(".mm").textContent = ticked(k) ? mm($("slip-" + k)) + " mm" : "off";
    $("up-" + k).setAttribute("aria-disabled", i === 0);
    $("down-" + k).setAttribute("aria-disabled", i === all.length - 1);
  });
  $("size").textContent = `${roll} mm wide, ${mm(strip)} mm long`;
};

const draw = () => {
  const list = $("part-list");
  const want = $("layout").value.split(",");
  const order = want.map((k) => k.replace("-", ""));
  if (listed().join() !== order.join()) list.replaceChildren(...order.map((k) => rows[k]));
  for (const k of want) $("show-" + k.replace("-", "")).checked = !k.startsWith("-");
  if (!$("ruler").children.length)
    $("ruler").append(...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
      const s = el("span", { textContent: n ? n : "0 cm" });
      s.style.left = `calc(${n * 10} * var(--mm))`;
      return s;
    }), el("i"), el("b", { textContent: "bank card" }));
  drawPaper();
};

// ---- Input
const keyAt = (target) => target.closest?.("#part-list li")?.dataset.key ?? null;
let drag = null;

document.body.addEventListener("input", (e) => {
  if (!e.target.closest("#receipt")) return;
  if (keyAt(e.target)) commit();
  else if (!drag) draw();
});
document.body.addEventListener("click", (e) => {
  const button = e.target.closest("#part-list .step");
  if (!button || button.getAttribute("aria-disabled") === "true") return;
  const row = button.closest("li");
  if (button.id.startsWith("up-")) row.previousElementSibling.before(row);
  else row.nextElementSibling.after(row);
  Focus.to(button, "move");
  light(row.dataset.key);
  commit();
});
document.body.addEventListener("pointerdown", (e) => {
  if (e.button || !e.target.closest("#part-list .grip")) return;
  e.preventDefault();
  drag = e.target.closest("li");
  drag.classList.add("moving");
  light(drag.dataset.key);
});
// The neighbours move round the dragged row, so a finger never loses the element it holds.
addEventListener("pointermove", (e) => {
  if (!drag) return;
  let moved = false;
  for (let p; (p = drag.previousElementSibling) && e.clientY < p.getBoundingClientRect().top + p.offsetHeight / 2; moved = true) drag.after(p);
  for (let n; (n = drag.nextElementSibling) && e.clientY > n.getBoundingClientRect().top + n.offsetHeight / 2; moved = true) drag.before(n);
  if (moved) drawPaper();
});
const drop = () => {
  if (!drag) return;
  drag.classList.remove("moving");
  drag = null;
  commit();
};
addEventListener("pointerup", drop);
addEventListener("pointercancel", drop);
document.body.addEventListener("pointerover", (e) => { if (!drag && $("receipt")?.contains(e.target)) { const k = keyAt(e.target); if (k !== lit) light(k); } });
document.body.addEventListener("focusin", (e) => { const k = keyAt(e.target); if (k) light(k); });

document.addEventListener("lf-page-interface", draw);
draw();
