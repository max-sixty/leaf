import { Focus, scrollIntoView } from "/runtime/leaf.js";

const stages = [
  { name: "Meadow Stage", key: "meadow", opens: 12 * 60 },
  { name: "Willow Stage", key: "willow", opens: 12 * 60 + 30 },
];

const acts = {
  rowan: { name: "Rowan & Reed", genre: "Acoustic folk duo", length: 45, setup: 15 },
  cora: { name: "Cora Fen", genre: "Traditional ballads", length: 55, setup: 15 },
  mosslight: { name: "Mosslight String Band", genre: "Old-time string band", length: 55, setup: 20 },
  lanterns: { name: "The Low Lanterns", genre: "Indie folk", length: 65, setup: 20 },
  bracken: { name: "Bracken Union", genre: "Ceilidh folk", length: 70, setup: 25 },
  alder: { name: "Alder & Ash", genre: "Contemporary folk", length: 75, setup: 30 },
  juniper: { name: "Juniper Vale", genre: "Fingerstyle folk", length: 50, setup: 15 },
  wren: { name: "Wren & Willow", genre: "Close-harmony ballads", length: 65, setup: 20 },
  niall: { name: "Niall Mercer", genre: "Indie singer-songwriter", length: 70, setup: 20 },
  tallow: { name: "The Tallowmakers", genre: "Traditional dance tunes", length: 75, setup: 25 },
  riverwives: { name: "The Riverwives", genre: "Contemporary harmony folk", length: 75, setup: 25 },
};

const audiencePairs = [
  ["cora", "wren", "Traditional ballads and vocal harmonies"],
  ["lanterns", "niall", "Indie folk and singer-songwriter fans"],
  ["alder", "riverwives", "Contemporary folk and close harmonies"],
  ["bracken", "mosslight", "Live fiddle and dance tunes"],
  ["mosslight", "tallow", "Traditional instrumental music"],
  ["bracken", "riverwives", "Full-band folk"],
  ["juniper", "lanterns", "Acoustic and indie songwriting"],
  ["rowan", "niall", "Acoustic songwriting"],
];

const byId = (id) => document.getElementById(id);
const earliest = stages[0].opens;
const history = [];
let order;
let activeClash = null;
let dragging = null;
let markedDrop = null;
let editing = null;

function parseOrder(value) {
  try {
    const saved = JSON.parse(value);
    if (!Array.isArray(saved) || saved.length !== stages.length || !saved.every(Array.isArray)) return null;
    const ids = saved.flat();
    if (ids.length === Object.keys(acts).length && new Set(ids).size === ids.length && ids.every((id) => Object.hasOwn(acts, id))) {
      return saved;
    }
  } catch {
    return null;
  }
  return null;
}

function clock(minutes) {
  return [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, "0")).join(":");
}

function timeRange(start, end) {
  return `${clock(start)}–${clock(end)}`;
}

function buildTimetable() {
  return order.map((ids, stage) => {
    let nextStart = stages[stage].opens;
    return ids.map((id, index) => {
      const start = nextStart;
      const end = start + acts[id].length;
      const changeover = index === 0 ? null : { start: start - acts[id].setup, end: start };
      const next = ids[index + 1];
      nextStart = end + (next ? acts[next].setup : 0);
      return { id, stage, index, start, end, changeover };
    });
  });
}

function findClashes(timetable) {
  const byAct = new Map(timetable.flat().map((slot) => [slot.id, slot]));
  const clashes = [];
  for (const [first, second, reason] of audiencePairs) {
    const pair = [byAct.get(first), byAct.get(second)].sort((a, b) => a.stage - b.stage);
    if (pair[0].stage === pair[1].stage) continue;
    const start = Math.max(pair[0].start, pair[1].start);
    const end = Math.min(pair[0].end, pair[1].end);
    if (start < end) clashes.push({ key: `${first}-${second}`, pair, start, end, reason });
  }
  return clashes.sort((a, b) => a.start - b.start);
}

function drawTimetable(timetable, clashes) {
  const flagged = new Set(clashes.flatMap(({ pair }) => pair.map(({ id }) => id)));
  const finish = Math.max(...timetable.map((slots, i) => slots.at(-1)?.end ?? stages[i].opens));
  const bound = finish + 24;
  const labels = [];
  const lines = [];
  for (let time = earliest; time < bound; time += 60) {
    labels.push(`<span class="hour-label" style="--start:${time - earliest}">${clock(time)}</span>`);
    lines.push(`<div class="hour-line" style="--start:${time - earliest}"></div>`);
  }

  const lanes = timetable.map((slots, stage) => {
    const { key, opens, name } = stages[stage];
    byId(`${key}-count`).textContent = `${slots.length} ${slots.length === 1 ? "act" : "acts"}`;
    const cards = slots.map(({ id, start, end, changeover, index }) => {
      const act = acts[id];
      const alert = flagged.has(id);
      return `
        ${changeover ? `<div id="changeover-${id}" class="gap" data-index="${index}"
          style="--start:${changeover.start - earliest};--duration:${act.setup}"
          aria-label="${timeRange(changeover.start, changeover.end)} changeover for ${act.name}">${act.setup}m changeover</div>` : ""}
        <button id="act-${id}" type="button" class="set-card" data-act="${id}" data-index="${index}"
          draggable="true" style="--start:${start - earliest};--duration:${act.length}"
          aria-label="Move ${act.name}, ${timeRange(start, end)} on ${name}${alert ? ", audience clash" : ""}">
          <span class="set-content">
            <span class="set-time">${timeRange(start, end)}</span>
            <span class="set-name">${act.name}</span>
            <span class="set-genre">${act.genre}</span>
          </span>
          <span class="set-tools" aria-hidden="true">${alert ? '<span class="set-alert">!</span>' : ""}<span class="grip"></span></span>
        </button>`;
    });
    const afterLast = slots.at(-1)?.end ?? opens;
    return `<div id="lane-${key}" class="lane ${key}" data-stage="${stage}" role="group" aria-label="${name}">
      ${cards.join("")}<div class="lane-end" style="--start:${afterLast - earliest + 3}">Drop at end</div>
    </div>`;
  });

  const root = byId("timeline");
  root.style.setProperty("--minutes", bound - earliest);
  root.innerHTML = `<div class="hours" aria-hidden="true">${labels.join("")}</div>
    <div class="hour-lines" aria-hidden="true">${lines.join("")}</div>${lanes.join("")}`;
}

function drawClashes(clashes) {
  if (!clashes.some(({ key }) => key === activeClash)) activeClash = null;
  byId("clash-jump").textContent = `${clashes.length} ${clashes.length === 1 ? "clash" : "clashes"}`;
  byId("clashes").innerHTML = clashes.length ? clashes.map(({ key, pair, start, end, reason }) => `
    <button id="clash-${key}" class="clash-item" type="button" data-clash="${key}"
      data-acts="${pair.map(({ id }) => id).join(" ")}" aria-pressed="false">
      <span class="clash-meta"><span>${timeRange(start, end)}</span><span class="clash-length">${end - start} min</span></span>
      <span class="clash-acts">${pair.map(({ id, stage }) => `<span><i class="${stages[stage].key}" aria-hidden="true"></i>${acts[id].name}</span>`).join("")}</span>
      <span class="clash-reason">${reason}</span>
    </button>`).join("") : '<p class="clear-clashes">No clashes among the acts with shared audiences.</p>';
  highlightClash();
}

function highlightClash() {
  document.querySelectorAll(".clash-item").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.clash === activeClash));
  });
  document.querySelectorAll(".is-highlighted").forEach((card) => card.classList.remove("is-highlighted"));
  const selected = byId(`clash-${activeClash}`);
  return (selected?.dataset.acts.split(" ") ?? []).map((id) => {
    const card = byId(`act-${id}`);
    card.classList.add("is-highlighted");
    return card;
  });
}

function describeTimetable(timetable) {
  return ["Field & Fern Folk Festival · Saturday, 19 June 2027 · Local time",
    ...timetable.map((slots, stage) => [
      stages[stage].name,
      ...(slots.length ? slots.flatMap(({ id, start, end, changeover }) => [
        ...(changeover ? [`${timeRange(changeover.start, changeover.end)} Changeover`] : []),
        `${timeRange(start, end)} ${acts[id].name}`,
      ]) : ["No acts scheduled"]),
    ].join("\n")),
  ].join("\n\n");
}

function draw() {
  const timetable = buildTimetable();
  const clashes = findClashes(timetable);
  drawTimetable(timetable, clashes);
  drawClashes(clashes);
  byId("undo-order").disabled = history.length === 0;
  byId("schedule-output").value = describeTimetable(timetable);
  showShareStatus();
}

function showShareStatus() {
  const chosen = byId("running-order").getAttribute("data-lf-playground-chosen");
  let sent = false;
  try {
    sent = JSON.parse(chosen)?.stage_order === JSON.stringify(order);
  } catch {
    // No recorded answer yet.
  }
  const status = sent ? "Running order sent for email drafts." : "Share with me to draft the artist emails.";
  if (byId("share-status").textContent !== status) byId("share-status").textContent = status;
}

function saveOrder() {
  const field = byId("order-field");
  field.value = JSON.stringify(order);
  draw();
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

function moveAct(id, stage, index) {
  const next = order.map((lane) => lane.filter((act) => act !== id));
  next[stage].splice(index, 0, id);
  if (JSON.stringify(next) === JSON.stringify(order)) return false;
  history.push(order);
  order = next;
  saveOrder();
  byId("move-announcement").textContent = `${acts[id].name} moved to ${stages[stage].name}, position ${index + 1}.`;
  return true;
}

function fillPositions(index) {
  const stage = Number(byId("move-stage").value);
  const others = order[stage].filter((id) => id !== editing);
  byId("move-position").replaceChildren(...others.map((id, position) =>
    new Option(`${position + 1}. Before ${acts[id].name}`, position)
  ), new Option(`${others.length + 1}. ${others.length ? "After " + acts[others.at(-1)].name : "First act"}`, others.length));
  byId("move-position").value = String(Math.min(index, others.length));
}

function openMove(id) {
  editing = id;
  const stage = order.findIndex((lane) => lane.includes(id));
  byId("move-title").textContent = acts[id].name;
  byId("move-stage").replaceChildren(...stages.map(({ name }, index) => new Option(name, index)));
  byId("move-stage").value = String(stage);
  fillPositions(order[stage].indexOf(id));
  byId("move-dialog").showModal();
}

function clearDrop() {
  if (markedDrop) markedDrop.node.classList.remove(markedDrop.className);
  markedDrop = null;
}

function locateDrop(event) {
  const lane = event.target.closest(".lane");
  if (!lane) return null;
  const stage = Number(lane.dataset.stage);
  const cards = [...lane.querySelectorAll(".set-card")];
  const hit = event.target.closest(".set-card");
  let index = cards.length;
  let node = lane;
  let className = "drop-end";
  if (hit) {
    const rect = hit.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    node = hit;
    index = Number(hit.dataset.index) + Number(after);
    className = after ? "drop-after" : "drop-before";
  } else {
    const gap = event.target.closest(".gap");
    const next = gap ? cards[Number(gap.dataset.index)] : cards.find((card) => card.getBoundingClientRect().top > event.clientY);
    if (next) {
      node = next;
      index = Number(next.dataset.index);
      className = "drop-before";
    }
  }
  const previousIndex = order[stage].indexOf(dragging);
  if (previousIndex !== -1 && previousIndex < index) index -= 1;
  return { stage, index, node, className };
}

function endDrag() {
  clearDrop();
  dragging = null;
  byId("timeline").classList.remove("is-dragging");
}

document.body.addEventListener("click", (event) => {
  const act = event.target.closest(".set-card");
  const clash = event.target.closest("#clashes .clash-item");
  if (act) openMove(act.dataset.act);
  if (clash) {
    activeClash = activeClash === clash.dataset.clash ? null : clash.dataset.clash;
    const cards = highlightClash();
    if (cards.length) {
      const first = cards.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
      const rect = first.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) scrollIntoView(first);
    }
  }
  if (event.target.closest("#undo-order") && history.length) {
    order = history.pop();
    saveOrder();
    byId("move-announcement").textContent = "Last move undone.";
  }
  if (event.target.closest("#cancel-move")) byId("move-dialog").close();
});

document.body.addEventListener("input", (event) => {
  if (event.target.id !== "order-field") return;
  const restored = parseOrder(event.target.value);
  if (restored && JSON.stringify(restored) !== JSON.stringify(order)) {
    history.length = 0;
    order = restored;
    draw();
  }
});

document.body.addEventListener("change", (event) => {
  if (event.target.id === "move-stage") fillPositions(order[Number(event.target.value)].length);
});

document.body.addEventListener("keydown", (event) => {
  const select = event.target.closest("#move-dialog select");
  if (!select || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const last = select.options.length - 1;
  const positions = {
    ArrowDown: Math.min(last, select.selectedIndex + 1),
    ArrowUp: Math.max(0, select.selectedIndex - 1),
    Home: 0,
    End: last,
  };
  if (!Object.hasOwn(positions, event.key)) return;
  event.preventDefault();
  select.selectedIndex = positions[event.key];
  if (select.id === "move-stage") fillPositions(order[Number(select.value)].length);
});

document.body.addEventListener("submit", (event) => {
  if (event.target.id !== "move-form") return;
  event.preventDefault();
  const id = editing;
  byId("move-dialog").close();
  const moved = moveAct(id, Number(byId("move-stage").value), Number(byId("move-position").value));
  if (moved) {
    const card = byId(`act-${id}`);
    Focus.to(card, "move");
    const rect = card.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) scrollIntoView(card);
  }
});

document.body.addEventListener("dragstart", (event) => {
  const card = event.target.closest(".set-card");
  if (!card) return;
  dragging = card.dataset.act;
  event.dataTransfer.setData("text/plain", dragging);
  event.dataTransfer.effectAllowed = "move";
  byId("timeline").classList.add("is-dragging");
});

document.body.addEventListener("dragover", (event) => {
  if (!dragging) return;
  const drop = locateDrop(event);
  clearDrop();
  if (!drop) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  drop.node.classList.add(drop.className);
  markedDrop = drop;
});

document.body.addEventListener("drop", (event) => {
  if (!dragging) return;
  const drop = locateDrop(event);
  const id = dragging;
  endDrag();
  if (!drop) return;
  event.preventDefault();
  moveAct(id, drop.stage, drop.index);
});

document.body.addEventListener("dragend", endDrag);

const observer = new MutationObserver(showShareStatus);
function start() {
  const field = byId("order-field");
  order = parseOrder(field.value) ?? order;
  draw();
  observer.observe(byId("running-order"), { attributeFilter: ["data-lf-playground-chosen"] });
}
document.addEventListener("lf-page-interface", start);
start();
