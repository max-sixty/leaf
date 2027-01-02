const SVG_NS = "http://www.w3.org/2000/svg";

// 12 stops in Saltwick, ordered geographically West Quay -> Inner Basin -> Old Town -> Headland -> East Mole
const STOPS = [
  { id: "customs-house", field: "talk_customs_house", name: "Old Customs House", short: "Customs", district: "West Quay", x: 68, y: 232, elev: 4, defaultTalk: 8, lx: 0, ly: 26, anchor: "middle" },
  { id: "dry-dock", field: "talk_dry_dock", name: "No. 2 Graving Dock", short: "Dry Dock", district: "Shipyard Slip", x: 112, y: 274, elev: 2, defaultTalk: 8, lx: 12, ly: 4, anchor: "start" },
  { id: "ropewalk", field: "talk_ropewalk", name: "The Long Ropewalk", short: "Ropewalk", district: "Cordage Lane", x: 138, y: 205, elev: 8, defaultTalk: 7, lx: -10, ly: -10, anchor: "end" },
  { id: "fish-market", field: "talk_fish_market", name: "Pilchard & Herring Hall", short: "Fish Hall", district: "Inner Basin", x: 186, y: 242, elev: 3, defaultTalk: 6, lx: 10, ly: 12, anchor: "start" },
  { id: "sailmakers-loft", field: "talk_sailmakers_loft", name: "Widow Vane's Sail Loft", short: "Sail Loft", district: "Slipway Alley", x: 214, y: 196, elev: 10, defaultTalk: 7, lx: 11, ly: 3, anchor: "start" },
  { id: "salt-cellars", field: "talk_salt_cellars", name: "The Brine Vaults", short: "Brine Vaults", district: "Lower Arch", x: 168, y: 158, elev: 14, defaultTalk: 6, lx: 11, ly: -6, anchor: "start" },
  { id: "mariners-chapel", field: "talk_mariners_chapel", name: "St. Jude of the Shoals", short: "St. Jude's", district: "Steep Steps", x: 122, y: 126, elev: 28, defaultTalk: 10, lx: -10, ly: -10, anchor: "end" },
  { id: "chandlers-row", field: "talk_chandlers_row", name: "Chandlers' Row", short: "Chandlers", district: "High Street", x: 198, y: 116, elev: 30, defaultTalk: 6, lx: 0, ly: -13, anchor: "middle" },
  { id: "clock-tower", field: "talk_clock_tower", name: "Harbor Master's Time-Ball", short: "Time-Ball", district: "Watch Hill", x: 256, y: 102, elev: 38, defaultTalk: 8, lx: 0, ly: -13, anchor: "middle" },
  { id: "signal-battery", field: "talk_signal_battery", name: "North Head Signal Battery", short: "Battery", district: "Headland Crest", x: 326, y: 82, elev: 48, defaultTalk: 10, lx: 0, ly: -13, anchor: "middle" },
  { id: "smugglers-steps", field: "talk_smugglers_steps", name: "The Ninety-Nine Steps", short: "99 Steps", district: "Cliff Cut", x: 318, y: 164, elev: 22, defaultTalk: 5, lx: 11, ly: 3, anchor: "start" },
  { id: "east-lantern", field: "talk_east_lantern", name: "East Mole Lighthouse", short: "Lighthouse", district: "Breakwater Point", x: 356, y: 244, elev: 5, defaultTalk: 8, lx: -11, ly: 14, anchor: "end" },
];

const COFFEES = {
  roastery: { id: "roastery", name: "Tar & Tin Roastery", short: "Tar & Tin", district: "Inner Basin", x: 164, y: 224, elev: 4, lx: 16, ly: -13, anchor: "start" },
  chartroom: { id: "chartroom", name: "The Chartroom Café", short: "Chartroom", district: "High Street", x: 226, y: 132, elev: 28, lx: 0, ly: 25, anchor: "middle" },
  bakehouse: { id: "bakehouse", name: "Breakwater Bakehouse", short: "Bakehouse", district: "East Landing", x: 304, y: 212, elev: 6, lx: -14, ly: 25, anchor: "end" },
  kiosk: { id: "kiosk", name: "Headland Espresso Hut", short: "Espresso", district: "Watch Hill", x: 288, y: 96, elev: 42, lx: 0, ly: -17, anchor: "middle" },
};

// Map scale: 4.2 meters per SVG unit; cobblestone tour pace ~68 m/min + uphill effort
const METERS_PER_UNIT = 4.2;
const WALK_METERS_PER_MIN = 68;
const STREET_FACTOR = 1.24;

function legMetrics(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const meters = Math.round(Math.hypot(dx, dy) * METERS_PER_UNIT * STREET_FACTOR);
  const climb = Math.max(0, (b.elev || 0) - (a.elev || 0));
  const mins = Math.max(2, Math.round(meters / WALK_METERS_PER_MIN + climb / 18));
  return { meters, mins };
}

function parseTimeToMins(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec((str || "").trim());
  if (!m) return 10 * 60;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatClock(totalMins) {
  const wrapped = ((totalMins % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function formatDuration(mins) {
  if (mins <= 0) return "0m";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

function formatDistance(meters) {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${meters} m`;
}

function host() {
  return document.getElementById("tour-planner");
}

function readState() {
  const el = host();
  const form = document.getElementById("tour-form");
  if (!el || !form) return null;

  const hasAttr = (name) => el.hasAttribute(`data-lf-playground-field-${name}`);
  const getAttr = (name) => el.getAttribute(`data-lf-playground-field-${name}`);

  let selectedIds;
  if (hasAttr("stops")) {
    const raw = (getAttr("stops") || "").trim();
    selectedIds = raw ? raw.split(/\s+/) : [];
  } else {
    selectedIds = Array.from(form.querySelectorAll('input[name="stops"]:checked')).map((c) => c.value);
  }
  const selectedSet = new Set(selectedIds);

  const startTime = hasAttr("start_time")
    ? getAttr("start_time") || "10:00"
    : form.querySelector('input[name="start_time"]')?.value || "10:00";

  const direction = hasAttr("direction")
    ? getAttr("direction") || "west-to-east"
    : form.querySelector('input[name="direction"]:checked')?.value || "west-to-east";

  const coffeeKey = hasAttr("coffee")
    ? getAttr("coffee") || "none"
    : form.querySelector('input[name="coffee"]:checked')?.value || "none";

  const coffeeMinsRaw = hasAttr("coffee_mins")
    ? getAttr("coffee_mins")
    : form.querySelector('select[name="coffee_mins"]')?.value;
  const coffeeMins = Math.max(5, Number.parseInt(coffeeMinsRaw || "20", 10) || 20);

  const talks = {};
  for (const s of STOPS) {
    const raw = hasAttr(s.field)
      ? getAttr(s.field)
      : form.querySelector(`input[name="${s.field}"]`)?.value;
    const parsed = Number.parseInt(raw || "", 10);
    talks[s.id] = Number.isFinite(parsed) ? Math.min(30, Math.max(2, parsed)) : s.defaultTalk;
  }

  return { selectedSet, startTime, direction, coffeeKey, coffeeMins, talks };
}

function buildRoute(state) {
  const ordered = state.direction === "east-to-west" ? [...STOPS].reverse() : [...STOPS];
  const chosenStops = ordered.filter((s) => state.selectedSet.has(s.id));
  const coffee = COFFEES[state.coffeeKey] || null;

  // Build waypoint sequence, inserting coffee at the lowest-detour position along the walk
  const nodes = chosenStops.map((s) => ({
    kind: "stop",
    id: s.id,
    name: s.name,
    short: s.short,
    district: s.district,
    x: s.x,
    y: s.y,
    elev: s.elev,
    duration: state.talks[s.id],
  }));

  if (coffee) {
    const coffeeNode = {
      kind: "coffee",
      id: coffee.id,
      name: coffee.name,
      short: coffee.short,
      district: coffee.district,
      x: coffee.x,
      y: coffee.y,
      elev: coffee.elev,
      duration: state.coffeeMins,
    };
    if (nodes.length === 0) {
      nodes.push(coffeeNode);
    } else if (nodes.length === 1) {
      nodes.push(coffeeNode);
    } else {
      let bestIdx = 1;
      let bestCost = Infinity;
      for (let i = 1; i < nodes.length; i++) {
        const prev = nodes[i - 1];
        const next = nodes[i];
        const detour =
          Math.hypot(coffeeNode.x - prev.x, coffeeNode.y - prev.y) +
          Math.hypot(next.x - coffeeNode.x, next.y - coffeeNode.y) -
          Math.hypot(next.x - prev.x, next.y - prev.y);
        if (detour < bestCost) {
          bestCost = detour;
          bestIdx = i;
        }
      }
      nodes.splice(bestIdx, 0, coffeeNode);
    }
  }

  let clock = parseTimeToMins(state.startTime);
  const startClock = clock;
  let totalWalkMins = 0;
  let totalTalkMins = 0;
  let totalCoffeeMins = 0;
  let totalMeters = 0;
  let stopOrder = 0;

  const timeline = [];
  const stopMeta = new Map();

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    let walkFromPrev = null;
    if (i > 0) {
      walkFromPrev = legMetrics(nodes[i - 1], node);
      totalWalkMins += walkFromPrev.mins;
      totalMeters += walkFromPrev.meters;
      clock += walkFromPrev.mins;
    }

    const arrive = clock;
    const depart = clock + node.duration;
    clock = depart;

    if (node.kind === "stop") {
      stopOrder += 1;
      totalTalkMins += node.duration;
      stopMeta.set(node.id, { order: stopOrder, arrive, depart, walkFromPrev });
    } else {
      totalCoffeeMins += node.duration;
    }

    timeline.push({
      ...node,
      order: node.kind === "stop" ? stopOrder : null,
      arrive,
      depart,
      walkFromPrev,
    });
  }

  return {
    timeline,
    stopMeta,
    coffee,
    startClock,
    finishClock: clock,
    totalMins: clock - startClock,
    totalWalkMins,
    totalTalkMins,
    totalCoffeeMins,
    totalMeters,
    stopCount: chosenStops.length,
  };
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function renderMap(state, route) {
  const routeLayer = document.getElementById("map-route-layer");
  const coffeeLayer = document.getElementById("map-coffee-layer");
  const stopsLayer = document.getElementById("map-stops-layer");
  if (!routeLayer || !coffeeLayer || !stopsLayer) return;

  routeLayer.textContent = "";
  coffeeLayer.textContent = "";
  stopsLayer.textContent = "";

  // Route line
  if (route.timeline.length >= 2) {
    const d = route.timeline
      .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x} ${pt.y}`)
      .join(" ");
    routeLayer.appendChild(svgEl("path", { d, class: "route-halo", id: "map-route-halo" }));
    routeLayer.appendChild(svgEl("path", { d, class: "route-path", id: "map-route-path" }));

    for (let i = 0; i < route.timeline.length - 1; i++) {
      const a = route.timeline[i];
      const b = route.timeline[i + 1];
      const mx = a.x + (b.x - a.x) * 0.54;
      const my = a.y + (b.y - a.y) * 0.54;
      routeLayer.appendChild(
        svgEl("path", {
          d: `M ${a.x} ${a.y} L ${mx} ${my}`,
          class: "route-leg-arrow",
          "marker-end": "url(#route-arrow)",
        })
      );
    }
  }

  // Coffee pin (stable full-frame anchor rect prevents layer bbox shift)
  coffeeLayer.appendChild(svgEl("rect", { x: 0, y: 0, width: 420, height: 340, fill: "none", "pointer-events": "none" }));
  if (route.coffee) {
    const c = route.coffee;
    const g = svgEl("g", {
      id: `map-coffee-${c.id}`,
      class: "map-coffee",
      transform: `translate(${c.x}, ${c.y})`,
    });
    g.appendChild(svgEl("circle", { cx: 0, cy: 0, r: 11, class: "coffee-dot" }));
    const glyph = svgEl("text", { x: 0, y: 0.5, class: "coffee-glyph" });
    glyph.textContent = "C";
    g.appendChild(glyph);

    const tagW = c.short.length * 8.4 + 12;
    const tagX = c.anchor === "end" ? c.lx - tagW + 4 : c.anchor === "start" ? c.lx - 4 : c.lx - tagW / 2;
    g.appendChild(svgEl("rect", { x: tagX, y: c.ly - 14.5, width: tagW, height: 19.5, class: "coffee-tag-bg" }));
    const label = svgEl("text", { x: c.lx, y: c.ly, "text-anchor": c.anchor, class: "coffee-tag-text" });
    label.textContent = c.short;
    g.appendChild(label);
    coffeeLayer.appendChild(g);
  }

  // Stop markers
  for (const s of STOPS) {
    const meta = route.stopMeta.get(s.id);
    const selected = Boolean(meta);
    const g = svgEl("g", {
      id: `map-stop-${s.id}`,
      class: `map-stop${selected ? " is-selected" : ""}`,
      transform: `translate(${s.x}, ${s.y})`,
      tabindex: "0",
      role: "button",
      "aria-pressed": selected ? "true" : "false",
      "aria-label": `${s.name} (${s.district}) — ${selected ? `stop ${meta.order}, tap to remove` : "tap to add"}`,
      "data-map-stop": s.id,
    });

    const titleEl = svgEl("title");
    titleEl.textContent = `${s.name} (${s.district})`;
    g.appendChild(titleEl);

    g.appendChild(svgEl("circle", { cx: 0, cy: 0, r: 14, class: "stop-halo" }));
    g.appendChild(svgEl("circle", { cx: 0, cy: 0, r: selected ? 11.5 : 7.2, class: "stop-dot" }));

    if (selected) {
      const num = svgEl("text", { x: 0, y: 0.5, class: "stop-num" });
      num.textContent = String(meta.order);
      g.appendChild(num);

      const labelW = s.short.length * 8.2 + 10;
      const rectX = s.anchor === "end" ? s.lx - labelW + 4 : s.anchor === "middle" ? s.lx - labelW / 2 : s.lx - 4;
      g.appendChild(
        svgEl("rect", {
          x: rectX,
          y: s.ly - 14.5,
          width: labelW,
          height: 19.5,
          class: "stop-label-bg",
        })
      );
      const label = svgEl("text", {
        x: s.lx,
        y: s.ly,
        "text-anchor": s.anchor,
        class: "stop-label",
      });
      label.textContent = s.short;
      g.appendChild(label);
    }

    stopsLayer.appendChild(g);
  }
}

function renderSchedule(state, route) {
  const list = document.getElementById("schedule-list");
  const totals = document.getElementById("schedule-totals");
  if (!list || !totals) return;

  list.textContent = "";

  if (route.stopCount === 0) {
    totals.textContent = "Pick at least one stop to build a walk.";
    const li = document.createElement("li");
    li.className = "sched-empty";
    li.textContent = "No stops selected yet — tap a landmark on the map or check a stop below.";
    list.appendChild(li);
    return;
  }

  const parts = [
    `${route.stopCount} ${route.stopCount === 1 ? "stop" : "stops"}`,
    `${route.totalTalkMins}m talking`,
  ];
  if (route.totalCoffeeMins > 0) parts.push(`${route.totalCoffeeMins}m coffee`);
  if (route.totalWalkMins > 0) parts.push(`${route.totalWalkMins}m walking`);
  totals.textContent = parts.join(" · ");

  for (const item of route.timeline) {
    if (item.walkFromPrev) {
      const walkLi = document.createElement("li");
      walkLi.className = "sched-walk";
      walkLi.textContent = `↓ ${item.walkFromPrev.mins} min walk (${formatDistance(item.walkFromPrev.meters)})`;
      list.appendChild(walkLi);
    }

    const li = document.createElement("li");
    li.id = `sched-${item.kind}-${item.id}`;
    li.className = `sched-item${item.kind === "coffee" ? " is-coffee" : ""}`;

    const time = document.createElement("span");
    time.className = "sched-time";
    time.textContent = formatClock(item.arrive);

    const badge = document.createElement("span");
    badge.className = "sched-badge";
    badge.textContent = item.kind === "coffee" ? "C" : String(item.order);

    const name = document.createElement("span");
    name.className = "sched-name";
    name.textContent = item.kind === "coffee" ? `Coffee · ${item.name}` : item.name;

    const dur = document.createElement("span");
    dur.className = "sched-dur";
    dur.textContent = item.kind === "coffee" ? `${item.duration}m break` : `${item.duration}m talk`;

    li.append(time, badge, name, dur);
    list.appendChild(li);
  }

  const finishLi = document.createElement("li");
  finishLi.id = "sched-finish";
  finishLi.className = "sched-item is-finish";

  const fTime = document.createElement("span");
  fTime.className = "sched-time";
  fTime.textContent = formatClock(route.finishClock);

  const fBadge = document.createElement("span");
  fBadge.className = "sched-badge";
  fBadge.textContent = "✓";

  const lastStop = route.timeline[route.timeline.length - 1];
  const fName = document.createElement("span");
  fName.className = "sched-name";
  fName.textContent = `Finish at ${lastStop.name}`;

  const fDur = document.createElement("span");
  fDur.className = "sched-dur";
  fDur.textContent = `${formatDuration(route.totalMins)} total`;

  finishLi.append(fTime, fBadge, fName, fDur);
  list.appendChild(finishLi);
}

function renderSummaryAndCards(state, route) {
  const hudFinish = document.getElementById("hud-finish");
  const hudDuration = document.getElementById("hud-duration");
  const hudMeta = document.getElementById("hud-meta");
  const mapBadge = document.getElementById("map-badge");
  const stopsCountLabel = document.getElementById("stops-count-label");
  const footerFinishText = document.getElementById("footer-finish-text");
  const summaryOut = document.getElementById("tour-summary");
  const coffeeMinsSelect = document.getElementById("coffee_mins");

  if (mapBadge) {
    mapBadge.textContent = state.direction === "east-to-west" ? "East → West" : "West → East";
  }

  if (stopsCountLabel) {
    stopsCountLabel.textContent = `${route.stopCount} of ${STOPS.length} selected`;
  }

  if (coffeeMinsSelect) {
    coffeeMinsSelect.disabled = state.coffeeKey === "none";
  }

  const finishStr = route.stopCount > 0 ? formatClock(route.finishClock) : "—";
  if (hudFinish) hudFinish.textContent = finishStr;
  if (hudDuration) hudDuration.textContent = route.stopCount > 0 ? formatDuration(route.totalMins) : "0m";
  if (hudMeta) {
    hudMeta.textContent = `${route.stopCount} ${route.stopCount === 1 ? "stop" : "stops"} · ${formatDistance(route.totalMeters)}`;
  }

  if (footerFinishText) {
    if (route.stopCount === 0) {
      footerFinishText.textContent = "Pick at least one stop before sending the tour.";
    } else {
      const coffeePart = route.coffee ? ` + coffee at ${route.coffee.name}` : "";
      footerFinishText.innerHTML = `Finishes at <strong>${finishStr}</strong> (${formatDuration(route.totalMins)}) &middot; ${route.stopCount} stops${coffeePart}`;
    }
  }

  // Update each stop card's pin number, arrival slot, and active styling
  for (const s of STOPS) {
    const card = document.getElementById(`stop-${s.id}`);
    const meta = route.stopMeta.get(s.id);
    if (!card) continue;
    card.classList.toggle("is-selected", Boolean(meta));
    const pin = card.querySelector(`[data-pin-for="${s.id}"]`);
    if (pin) pin.textContent = meta ? String(meta.order) : "·";
    const slot = card.querySelector(`[data-slot-for="${s.id}"]`);
    if (slot) {
      slot.textContent = meta
        ? `${formatClock(meta.arrive)}–${formatClock(meta.depart)}`
        : "Off route";
    }
  }

  // Validation: require at least one stop to submit
  const firstStopCheck = document.querySelector('#tour-form input[name="stops"]');
  if (firstStopCheck) {
    firstStopCheck.setCustomValidity(
      route.stopCount === 0 ? "Pick at least one stop in Saltwick before sending your tour." : ""
    );
  }

  // Write human-readable itinerary to <output name="tour_summary"> for Leaf's `says`
  if (summaryOut) {
    if (route.stopCount === 0) {
      summaryOut.textContent = "No stops selected.";
    } else {
      const lines = [
        `Saltwick Walking Tour (${state.direction === "east-to-west" ? "Lighthouse to West Quay" : "West Quay to Lighthouse"})`,
        `Start: ${formatClock(route.startClock)} | Finish: ${formatClock(route.finishClock)} (${formatDuration(route.totalMins)} total, ${formatDistance(route.totalMeters)})`,
      ];
      for (const item of route.timeline) {
        if (item.kind === "coffee") {
          lines.push(
            `${formatClock(item.arrive)}–${formatClock(item.depart)} Coffee: ${item.name} (${item.district}, ${item.duration} min)`
          );
        } else {
          lines.push(
            `${formatClock(item.arrive)}–${formatClock(item.depart)} #${item.order} ${item.name} (${item.district}, ${item.duration} min talk)`
          );
        }
      }
      summaryOut.textContent = lines.join("\n");
    }
  }
}

function draw() {
  const state = readState();
  if (!state) return;
  const route = buildRoute(state);
  renderMap(state, route);
  renderSchedule(state, route);
  renderSummaryAndCards(state, route);
}

function toggleStopFromMap(stopId) {
  const checkbox = document.querySelector(`#tour-form input[name="stops"][value="${stopId}"]`);
  if (!checkbox) return;
  checkbox.checked = !checkbox.checked;
  checkbox.dispatchEvent(new Event("input", { bubbles: true }));
  checkbox.dispatchEvent(new Event("change", { bubbles: true }));
}

// Delegated interactions on document.body (survive in-place revisions)
document.body.addEventListener("click", (event) => {
  const stepBtn = event.target.closest(".step-btn");
  if (stepBtn) {
    const targetId = stepBtn.dataset.target;
    const delta = Number.parseInt(stepBtn.dataset.step || "0", 10);
    const input = document.getElementById(targetId);
    if (input) {
      const min = Number.parseInt(input.min || "2", 10);
      const max = Number.parseInt(input.max || "30", 10);
      const current = Number.parseInt(input.value || "8", 10);
      const next = Math.min(max, Math.max(min, current + delta));
      if (next !== current) {
        input.value = String(next);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    return;
  }

  const mapStop = event.target.closest("[data-map-stop]");
  if (mapStop) {
    toggleStopFromMap(mapStop.getAttribute("data-map-stop"));
  }
});

document.body.addEventListener("keydown", (event) => {
  const mapStop = event.target.closest("[data-map-stop]");
  if (mapStop && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    toggleStopFromMap(mapStop.getAttribute("data-map-stop"));
  }
});

const observer = new MutationObserver(draw);

document.addEventListener("lf-page-interface", () => {
  const el = host();
  if (el) {
    observer.observe(el, { attributes: true });
  }
  draw();
});
