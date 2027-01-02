import { Focus } from "/runtime/leaf.js";

// id, name, pounds a night, sleeps, x, y, area, booked
const COTTAGES = [
  ["lamp-room", "Lamp Room", 118, 2, 345, 78, "saltby"],
  ["harbour-row", "Harbour Row", 96, 4, 370, 92, "saltby", 1],
  ["the-chandlery", "The Chandlery", 142, 6, 398, 104, "saltby"],
  ["net-loft", "Net Loft", 84, 2, 352, 106, "saltby"],
  ["pilots-house", "Pilot’s House", 165, 8, 378, 122, "saltby", 1],
  ["samphire", "Samphire", 112, 4, 312, 165, "gull"],
  ["driftwood", "Driftwood", 78, 2, 288, 178, "gull"],
  ["bay-view", "Bay View", 155, 6, 304, 200, "gull", 1],
  ["the-old-forge", "The Old Forge", 124, 5, 278, 205, "gull"],
  ["shell-cottage", "Shell Cottage", 92, 3, 302, 226, "gull"],
  ["rope-walk", "Rope Walk", 105, 4, 276, 232, "gull", 1],
  ["kittiwake", "Kittiwake", 128, 4, 318, 252, "gull"],
  ["gorse-bank", "Gorse Bank", 98, 4, 385, 310, "tern"],
  ["lookout", "The Lookout", 215, 6, 452, 318, "tern", 1],
  ["ferry-house", "Ferry House", 110, 5, 240, 342, "wrack"],
  ["curlew", "Curlew", 88, 3, 266, 338, "wrack"],
  ["mill-end", "Mill End", 134, 6, 228, 366, "wrack", 1],
  ["reedbed", "Reedbed", 72, 2, 236, 394, "wrack"],
  ["boat-shed", "Boat Shed", 68, 2, 262, 402, "wrack"],
  ["dune-end", "Dune End", 148, 6, 318, 430, "cold"],
  ["marram", "Marram", 102, 4, 294, 444, "cold"],
  ["sandpiper", "Sandpiper", 116, 4, 320, 458, "cold", 1],
  ["windbreak", "Windbreak", 86, 2, 300, 474, "cold"],
  ["the-salt-house", "The Salt House", 172, 8, 276, 466, "cold"],
  ["north-croft", "North Croft", 138, 5, 528, 440, "skerrow"],
  ["keepers", "Keeper’s", 190, 6, 556, 505, "skerrow", 1],
  ["hill-top", "Hill Top", 126, 4, 266, 62, "", 1],
  ["orchard-barn", "Orchard Barn", 90, 6, 185, 262, ""],
  ["high-pasture", "High Pasture", 76, 4, 215, 128, ""],
  ["far-point", "Far Point", 108, 4, 255, 552, ""],
].map(([id, name, price, sleeps, x, y, area, booked]) => ({ id, name, price, sleeps, x, y, area, booked: !!booked }));
const byId = new Map(COTTAGES.map((c) => [c.id, c]));
const PLACES = {
  saltby: ["Saltby", 478, 72], gull: ["Gull Haven", 412, 212], tern: ["Tern Head", 532, 322],
  wrack: ["Wrackmouth", 112, 402], cold: ["Cold Sands", 438, 462], skerrow: ["Skerrow", 548, 548],
};
const PIN = `<svg viewBox="0 0 24 32" aria-hidden="true"><path class="body" d="M12 31C10 25 1 20 1 12a11 11 0 0 1 22 0c0 8-9 13-11 19Z"/><circle class="eye" cx="12" cy="12" r="4"/><path class="slash" d="M2 23 22 2"/><path class="slash" d="M2 23 22 2"/></svg>`;

const $ = (id) => document.getElementById(id);
const host = () => $("cottage-map");
const field = (name) =>
  host().getAttribute(`data-lf-playground-field-${name}`) ??
  host().querySelector(`[name="${name}"]`).value;

function camera(area) {
  if (!PLACES[area]) return { x: 0, y: 0, zoom: 1 };
  const own = COTTAGES.filter((c) => c.area === area);
  const xs = own.map((c) => c.x), ys = own.map((c) => c.y);
  const [l, r, t, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const zoom = Math.min(4, 640 / (r - l + 60), 600 / (b - t + 54));
  return { x: (l + r) / 2 - 320 / zoom, y: (t + b) / 2 - 6 - 300 / zoom, zoom };
}

// Closest pair first, until no two groups are nearer than the gap.
// Then any group whose badge would cover a neighbour takes that neighbour in.
function byDistance(list, gap, width, height) {
  const box = (g) => g.of.length > 1
    ? [g.x - width / 2, g.x + width / 2, g.y - height / 2, g.y + height / 2]
    : [g.x - 24, g.x + 24, g.y - 31, g.y];
  const covers = (a, b) => {
    if (a.of.length + b.of.length < 3) return false;
    const [p, q] = [box(a), box(b)];
    return p[0] < q[1] && q[0] < p[1] && p[2] < q[3] && q[2] < p[3];
  };
  const groups = list.map((c) => ({ of: [c], x: c.px, y: c.py }));
  for (;;) {
    let best = gap, pair;
    for (let i = 0; i < groups.length; i++)
      for (let j = 0; j < i; j++) {
        const d = Math.hypot(groups[i].x - groups[j].x, groups[i].y - groups[j].y);
        if (d < best) [best, pair] = [d, [i, j]];
      }
    for (let i = 0; i < groups.length && !pair; i++)
      for (let j = 0; j < i && !pair; j++) if (covers(groups[i], groups[j])) pair = [i, j];
    if (!pair) return groups;
    const [a] = groups.splice(pair[0], 1);
    const into = groups[pair[1]];
    into.of = [...into.of, ...a.of];
    into.x = into.of.reduce((s, c) => s + c.px, 0) / into.of.length;
    into.y = into.of.reduce((s, c) => s + c.py, 0) / into.of.length;
  }
}
function byVillage(list) {
  const groups = new Map();
  for (const c of list) {
    const key = c.area || c.id;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.values()].map((of) => ({
    of,
    x: of.reduce((s, c) => s + c.px, 0) / of.length,
    y: of.reduce((s, c) => s + c.py, 0) / of.length,
  }));
}

// Updates elements in place by id, so focus and comments stay on them.
function fill(layer, items) {
  const keep = new Set(items.map((i) => i.id));
  for (const el of [...layer.children]) if (!keep.has(el.id)) el.remove();
  for (const item of items) {
    let el = $(item.id);
    if (!el) {
      el = document.createElement(item.tag);
      el.id = item.id;
      if (item.tag === "button") el.type = "button";
      layer.append(el);
    }
    if (el.className !== item.cls) el.className = item.cls;
    if (el.drawn !== item.html) el.innerHTML = el.drawn = item.html;
    el.style.left = `${item.x.toFixed(1)}px`;
    el.style.top = `${item.y.toFixed(1)}px`;
    for (const [k, v] of Object.entries(item.attrs ?? {})) el.setAttribute(k, v);
  }
}

// Steps a group out from under the chosen marker, to the nearest side with room.
function clearChosen(items, chosen, group, marker, look) {
  const [w, h] = { count: [42, 42], from: [84, 46], village: [112, 46] }[group] ?? [0, 0];
  const [cw, up] = look === "name" ? [76, 46] : look === "ring" ? [marker === "pins" ? 27 : 42, 56] : [27, 36];
  const badge = (i, x = i.x, y = i.y) =>
    i.cls.includes("grp") ? [x - w / 2, x + w / 2, y - h / 2, y + h / 2] : [x - 24, x + 24, y - 32, y];
  const mark = [chosen.px - cw, chosen.px + cw, chosen.py - up, chosen.py + 4];
  const hit = (p, q) => p[0] < q[1] && q[0] < p[1] && p[2] < q[3] && q[2] < p[3];
  for (const item of items) {
    if (!item.cls.includes("grp") || !hit(badge(item), mark)) continue;
    const rank = ([x, y]) =>
      1000 * items.filter((o) => o !== item && hit(badge(item, x, y), badge(o))).length +
      Math.hypot(x - item.x, y - item.y);
    [item.x, item.y] = [
      [item.x, mark[2] - h / 2], [item.x, mark[3] + h / 2],
      [mark[0] - w / 2, item.y], [mark[1] + w / 2, item.y],
      [mark[0] - w / 2, mark[3]], [mark[0] - w / 2, mark[2]],
      [mark[1] + w / 2, mark[3]], [mark[1] + w / 2, mark[2]],
    ].sort((a, b) => rank(a) - rank(b))[0];
  }
}

function place(stage, cam) {
  const scale = (stage.clientWidth / 640) * cam.zoom;
  stage.querySelector(".coast").setAttribute("viewBox", `${cam.x} ${cam.y} ${640 / cam.zoom} ${600 / cam.zoom}`);
  return (x, y) => [(x - cam.x) * scale, (y - cam.y) * scale];
}
const inside = (stage, x, y) => x > -30 && y > -10 && x < stage.clientWidth + 30 && y < stage.clientHeight + 40;

function labels(prefix, at, stage) {
  return Object.entries(PLACES).flatMap(([key, [name, x, y]]) => {
    const [px, py] = at(x, y);
    return inside(stage, px, py) ? [{ id: `${prefix}-${key}`, tag: "span", cls: "place", html: name, x: px, y: py }] : [];
  });
}

function drawProposed(cam, close) {
  const stage = $("proposed-map");
  const at = place(stage, cam);
  const marker = field("marker"), chosenLook = field("chosen"), bookedLook = field("booked");
  const group = close ? "none" : field("group");
  const gap = Number(field("gap")), picked = field("picked");

  const all = COTTAGES.map((c) => {
    const [px, py] = at(c.x, c.y);
    return { ...c, px, py };
  });
  const chosen = all.find((c) => c.id === picked);
  const rest = all.filter((c) => c !== chosen && !(c.booked && bookedLook === "hidden"));

  const single = (c, small) => {
    const isChosen = c === chosen;
    const dot = !isChosen && (small || (c.booked && bookedLook === "dot"));
    const look = c.booked ? ` booked ${bookedLook === "struck" ? "struck" : "faded"}` : "";
    let shape = marker === "pins" ? "pin" : "price";
    let html = marker === "pins" ? PIN : `£${c.price}`;
    if (dot) [shape, html] = ["dot", ""];
    else if (isChosen && chosenLook === "name") [shape, html] = ["tag", `${c.name} <b>£${c.price}</b>`];
    return {
      id: `cottage-${c.id}`, tag: "button", html, x: c.px, y: c.py,
      cls: `mk ${shape}${look}${isChosen ? ` chosen ${chosenLook}` : ""}`,
      attrs: {
        "aria-label": `${c.name}, £${c.price} a night${c.booked ? ", booked" : ""}`,
        "aria-pressed": String(isChosen), "data-cottage": c.id,
      },
    };
  };

  let items = [];
  if (group === "none") items = rest.map((c) => single(c));
  else if (group === "dots") {
    const shown = chosen ? [chosen] : [];
    for (const c of [...rest].sort((a, b) => a.booked - b.booked || a.price - b.price)) {
      const room = shown.every((s) => Math.hypot(s.px - c.px, s.py - c.py) >= gap);
      if (room && !(c.booked && bookedLook === "dot")) shown.push(c);
      items.push(single(c, !room));
    }
  } else {
    for (const g of group === "village" ? byVillage(rest) : byDistance(rest, gap, ...(group === "from" ? [84, 46] : [42, 42]))) {
      if (g.of.length === 1) { items.push(single(g.of[0])); continue; }
      const free = g.of.filter((c) => !c.booked);
      const low = Math.min(...free.map((c) => c.price));
      const areas = g.of.map((c) => c.area).filter(Boolean);
      const area = areas.sort((a, b) => areas.filter((v) => v === b).length - areas.filter((v) => v === a).length)[0] ?? "";
      const name = PLACES[area]?.[0] ?? "Cottages";
      const count = free.length ? `${free.length} free` : "Booked";
      const html = group === "village" ? `${name}<small>${count}</small>`
        : group === "from" ? (free.length ? `${free.length}<small>from £${low}</small>` : "0<small>Booked</small>")
        : String(free.length);
      const { x, y } = g;
      items.push({
        id: `group-of-${g.of.map((c) => c.id).sort()[0]}`, tag: "button", html, x, y,
        cls: `mk grp ${group}${free.length ? "" : " full"}`,
        attrs: { "aria-label": `${name}: ${count}${free.length ? `, from £${low}` : ""}. Go closer`, "data-area": area },
      });
    }
  }
  if (chosen) {
    clearChosen(items, chosen, group, marker, chosenLook);
    items.push(single(chosen));
  }
  items = items.filter((i) => inside(stage, i.x, i.y));
  fill($("proposed-layer"), [...(group === "village" ? [] : labels("place", at, stage)), ...items]);

  $("back").hidden = !close;
  const line = chosen
    ? `${chosen.name}, £${chosen.price} a night, sleeps ${chosen.sleeps}${chosen.booked ? ", booked" : ""}`
    : "No cottage chosen";
  if ($("chosen-line").textContent !== line) $("chosen-line").textContent = line;
}

function drawExisting(cam) {
  const stage = $("existing-map");
  const at = place(stage, cam);
  const pins = COTTAGES.map((c) => {
    const [x, y] = at(c.x, c.y);
    return { id: `existing-${c.id}`, tag: "span", cls: "mk pin", html: PIN, x, y };
  }).filter((i) => inside(stage, i.x, i.y));
  fill($("existing-layer"), [...labels("existing-place", at, stage), ...pins]);
}

function draw() {
  if (!host() || !$("proposed-map")?.clientWidth) return;
  const area = field("area");
  const cam = camera(area);
  drawProposed(cam, area !== "coast");
  drawExisting(cam);
}

function setView(id, value) {
  const el = $(id);
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

document.body.addEventListener("click", (event) => {
  const el = event.target.closest?.("#proposed-map button");
  if (!el) return;
  if (el.dataset.cottage) {
    setView("picked", $("picked").value === el.dataset.cottage ? "" : el.dataset.cottage);
  } else if (el.dataset.area) {
    setView("area", el.dataset.area);
    requestAnimationFrame(() => !$("back").hidden && Focus.to($("back"), "move"));
  } else if (el.id === "back") {
    const from = $("area").value;
    setView("area", "coast");
    requestAnimationFrame(() => {
      const next = document.querySelector(`#proposed-layer [data-area="${from}"]`) ?? document.querySelector("#proposed-layer button");
      if (next) Focus.to(next, "move");
    });
  }
});

const fields = new MutationObserver(draw);
const size = new ResizeObserver(draw);
document.addEventListener("lf-page-interface", () => {
  fields.observe(host(), { attributes: true });
  size.observe($("proposed-map"));
  draw();
});
