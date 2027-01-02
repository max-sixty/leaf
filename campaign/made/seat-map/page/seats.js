import { Focus } from "/runtime/leaf.js";

// "#" is a taken seat. One string per row, front to back.
const ROWS = "ABCDEFGHJ";
const DEARER = "GHJ";
const PRICE = { standard: 9, dearer: 12 };
const NIGHTS = {
  quiet: [
    "..........", "..........", "...##.....", "....##....", "..##..##..",
    "...###....", ".....##...", "..##.###..", "..........",
  ],
  busy: [
    "..........", "...##.....", ".####.##..", "..######..", ".###.####.",
    "##.######.", "..#######.", ".########.", "##..####..",
  ],
  full: [
    "..##..####", "#########.", "##########", ".#########", "##########",
    "##########", "#########.", "##########", "####.#####",
  ],
};

const $ = (id) => document.getElementById(id);
const host = () => $("seatmap");
const field = (name) => host().getAttribute(`data-lf-playground-field-${name}`) ?? "";
const dearer = (seat) => DEARER.includes(seat[0]);
const price = (seat) => (dearer(seat) ? PRICE.dearer : PRICE.standard);
const taken = (seat, night) =>
  NIGHTS[night][ROWS.indexOf(seat[0])][Number(seat.slice(1)) - 1] === "#";
// Each night keeps its own picks, held as "busy:C4 quiet:D2".
const picks = () => field("picked").split(" ").filter(Boolean);

function build() {
  const room = $("room-plan");
  if (room.childElementCount) return;
  const row = (r) => `<div class="row" id="row-${r}"><span class="letter">${r}</span>${Array.from(
    { length: 10 },
    (_, i) => `<button type="button" class="spot" id="seat-${r}${i + 1}" data-seat="${r}${i + 1}"
      tabindex="${r === "A" && i === 0 ? 0 : -1}"><span class="seat"></span></button>`,
  ).join("")}<span class="letter">${r}</span></div>`;
  const block = (rows, name, cost) =>
    `<div class="block ${name}" id="block-${name}"><p class="price-line"><span>£${cost}</span></p>${rows.map(row).join("")}</div>`;
  const all = [...ROWS];
  room.innerHTML =
    block(all.filter((r) => !DEARER.includes(r)), "standard", PRICE.standard) +
    block([...DEARER], "dearer", PRICE.dearer);
}

// C4, C5, C6 and G1 read as "C4–C6, G1". A run stops at the aisle.
function runs(seats) {
  const out = [];
  for (const seat of seats) {
    const n = Number(seat.slice(1));
    const last = out.at(-1);
    if (last && last.row === seat[0] && last.to === n - 1 && n !== 6) last.to = n;
    else out.push({ row: seat[0], from: n, to: n });
  }
  return out
    .map((r) => (r.from === r.to ? `${r.row}${r.from}` : `${r.row}${r.from}–${r.row}${r.to}`))
    .join(", ");
}

function draw() {
  const night = field("night") || "busy";
  const mine = new Set(
    picks().filter((p) => p.startsWith(`${night}:`)).map((p) => p.split(":")[1]),
  );
  const chosen = [];
  for (const spot of $("room-plan").querySelectorAll(".spot")) {
    const seat = spot.dataset.seat;
    const gone = taken(seat, night);
    const picked = mine.has(seat);
    if (picked) chosen.push(seat);
    spot.firstElementChild.className = `seat${gone ? " taken" : picked ? " mine" : ""}`;
    spot.setAttribute("aria-label", `${seat}, ${gone ? "taken" : `£${price(seat)}`}`);
    if (gone) {
      spot.setAttribute("aria-disabled", "true");
      spot.removeAttribute("aria-pressed");
    } else {
      spot.removeAttribute("aria-disabled");
      spot.setAttribute("aria-pressed", String(picked));
    }
  }
  const total = chosen.reduce((sum, seat) => sum + price(seat), 0);
  const words = chosen.length
    ? `${runs(chosen)} · ${chosen.length} ${chosen.length === 1 ? "seat" : "seats"} · £${total}`
    : "No seats picked yet";
  if ($("order-line").textContent !== words) $("order-line").textContent = words;
  $("clear").setAttribute("aria-disabled", String(!chosen.length));
}

function setPicks(next) {
  const input = $("picked");
  input.value = next.join(" ");
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

document.body.addEventListener("click", (event) => {
  const night = field("night") || "busy";
  const spot = event.target.closest("#room-plan .spot");
  if (spot) {
    rove(spot);
    if (spot.getAttribute("aria-disabled") === "true") return;
    const key = `${night}:${spot.dataset.seat}`;
    const now = picks();
    setPicks(now.includes(key) ? now.filter((p) => p !== key) : [...now, key]);
  } else if (event.target.closest("#clear")) {
    const left = picks().filter((p) => !p.startsWith(`${night}:`));
    if (left.length !== picks().length) setPicks(left);
  }
});

// The room is one Tab stop, and the arrow keys walk it.
function rove(spot) {
  for (const other of $("room-plan").querySelectorAll('[tabindex="0"]')) other.tabIndex = -1;
  spot.tabIndex = 0;
}

document.body.addEventListener("keydown", (event) => {
  const spot = event.target.closest?.("#room-plan .spot");
  if (!spot || event.ctrlKey || event.metaKey || event.altKey) return;
  const step = {
    ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0],
    Home: [0, -9], End: [0, 9],
  }[event.key];
  if (!step) return;
  event.preventDefault();
  const clamp = (n, top) => Math.max(0, Math.min(top, n));
  const r = clamp(ROWS.indexOf(spot.dataset.seat[0]) + step[0], 8);
  const c = clamp(Number(spot.dataset.seat.slice(1)) - 1 + step[1], 9);
  const next = $(`seat-${ROWS[r]}${c + 1}`);
  rove(next);
  Focus.to(next, "move");
});

const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  build();
  observer.observe(host(), {
    attributes: true,
    attributeFilter: ["data-lf-playground-field-night", "data-lf-playground-field-picked"],
  });
  draw();
});
