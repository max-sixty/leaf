import {
  GROUPS,
  TABLES,
  SEATS_PER_TABLE,
  GUESTS,
  RULES,
  GUEST_MAP,
  TABLE_MAP,
  createInitialSeating
} from "/page/data.js";

let seating = createInitialSeating();
let undoStack = [];
let selectedGuestId = null;
let focusedRuleId = null;
let activeTab = "problems";
let guestFilter = "";
let draggingGuestId = null;
let lastActionMessage = "";
let resizeObserver = null;
let playgroundObserver = null;

function cloneSeating(state) {
  const tables = {};
  for (const t of TABLES) {
    tables[t.id] = [...state.tables[t.id]];
  }
  return { tables, unseated: [...state.unseated] };
}

function findGuestLocation(guestId, state = seating) {
  for (const t of TABLES) {
    const idx = state.tables[t.id].indexOf(guestId);
    if (idx !== -1) return { kind: "table", tableId: t.id, seatIndex: idx };
  }
  const uIdx = state.unseated.indexOf(guestId);
  if (uIdx !== -1) return { kind: "unseated", index: uIdx };
  return null;
}

function evaluateRules(state = seating) {
  const guestToTable = new Map();
  for (const t of TABLES) {
    for (const gId of state.tables[t.id]) {
      if (gId) guestToTable.set(gId, t.id);
    }
  }

  const ruleStates = RULES.map((rule) => {
    const [a, b] = rule.guests;
    const tA = guestToTable.get(a) ?? null;
    const tB = guestToTable.get(b) ?? null;
    let violated = false;
    let detail = "";

    if (rule.type === "apart") {
      if (tA !== null && tA === tB) {
        violated = true;
        detail = `Both at Table ${tA} (${TABLE_MAP[tA].name})`;
      } else if (tA === null || tB === null) {
        detail = "One guest unseated";
      } else {
        detail = `Table ${tA} & Table ${tB}`;
      }
    } else {
      if (tA === null || tB === null) {
        violated = true;
        detail =
          tA === null && tB === null
            ? "Both unseated"
            : `${GUEST_MAP[tA === null ? a : b].short} is unseated`;
      } else if (tA !== tB) {
        violated = true;
        detail = `Split: Table ${tA} (${TABLE_MAP[tA].name}) & Table ${tB} (${TABLE_MAP[tB].name})`;
      } else {
        detail = `Together at Table ${tA} (${TABLE_MAP[tA].name})`;
      }
    }

    return { ...rule, violated, tA, tB, detail };
  });

  const violations = ruleStates.filter((r) => r.violated);
  const unseatedCount = state.unseated.length;
  const seatedCount = GUESTS.length - unseatedCount;
  const problemCount = violations.length + (unseatedCount > 0 ? 1 : 0);

  return {
    ruleStates,
    violations,
    guestToTable,
    seatedCount,
    unseatedCount,
    problemCount
  };
}

function getGuestRules(guestId, evalResult) {
  return evalResult.ruleStates.filter((r) => r.guests.includes(guestId));
}

function serializeSeating(state = seating) {
  const compactTables = {};
  for (const t of TABLES) {
    compactTables[`table_${t.id}`] = state.tables[t.id].map((gId) =>
      gId ? GUEST_MAP[gId].name : null
    );
  }
  return JSON.stringify({
    tables: compactTables,
    unseated: state.unseated.map((gId) => GUEST_MAP[gId].name)
  });
}

function serializeStatus(evalResult) {
  return JSON.stringify({
    seated: evalResult.seatedCount,
    unseated: evalResult.unseatedCount,
    problems: evalResult.problemCount,
    violations: evalResult.violations.map((v) => ({
      rule: v.id,
      type: v.type,
      guests: v.guests.map((id) => GUEST_MAP[id].name),
      detail: v.detail
    }))
  });
}

function buildHumanSummary(evalResult) {
  const lines = [];
  if (evalResult.problemCount === 0) {
    lines.push("All 64 guests seated, 0 rule conflicts.");
  } else {
    lines.push(
      `${evalResult.seatedCount}/64 seated, ${evalResult.violations.length} rule conflict(s), ${evalResult.unseatedCount} unseated.`
    );
    for (const v of evalResult.violations) {
      const names = v.guests.map((id) => GUEST_MAP[id].name).join(" & ");
      lines.push(`- [${v.type === "apart" ? "CLASH" : "SPLIT"}] ${names}: ${v.detail}`);
    }
  }
  for (const t of TABLES) {
    const names = seating.tables[t.id]
      .filter(Boolean)
      .map((id) => GUEST_MAP[id].name)
      .join(", ");
    lines.push(`Table ${t.id} (${t.name}): ${names || "(empty)"}`);
  }
  if (seating.unseated.length > 0) {
    lines.push(
      `Unseated: ${seating.unseated.map((id) => GUEST_MAP[id].name).join(", ")}`
    );
  }
  return lines.join("\n");
}

function parseSeatingFromField(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.tables) return null;
    const nameToId = new Map(GUESTS.map((g) => [g.name, g.id]));
    const next = { tables: {}, unseated: [] };
    const seen = new Set();

    for (const t of TABLES) {
      const arr = parsed.tables[`table_${t.id}`];
      if (!Array.isArray(arr) || arr.length !== SEATS_PER_TABLE) return null;
      next.tables[t.id] = arr.map((name) => {
        if (name === null) return null;
        const id = nameToId.get(name);
        if (!id || seen.has(id)) return null;
        seen.add(id);
        return id;
      });
    }
    if (Array.isArray(parsed.unseated)) {
      for (const name of parsed.unseated) {
        const id = nameToId.get(name);
        if (id && !seen.has(id)) {
          seen.add(id);
          next.unseated.push(id);
        }
      }
    }
    // Any missing guest goes to unseated
    for (const g of GUESTS) {
      if (!seen.has(g.id)) next.unseated.push(g.id);
    }
    return next;
  } catch {
    return null;
  }
}

function syncFormFields(notifyInput) {
  const evalResult = evaluateRules();
  const seatingField = document.getElementById("seating-json");
  const statusField = document.getElementById("status-json");
  const summaryOutput = document.getElementById("plan-summary");
  if (!seatingField || !statusField || !summaryOutput) return evalResult;

  seatingField.value = serializeSeating();
  statusField.value = serializeStatus(evalResult);
  summaryOutput.textContent = buildHumanSummary(evalResult);

  if (notifyInput) {
    seatingField.dispatchEvent(new Event("input", { bubbles: true }));
    statusField.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return evalResult;
}

function pushUndo() {
  undoStack.push(cloneSeating(seating));
  if (undoStack.length > 40) undoStack.shift();
}

function swapOrMoveToSeat(guestId, targetTableId, targetSeatIndex) {
  const loc = findGuestLocation(guestId);
  if (!loc) return;

  const occupantId = seating.tables[targetTableId][targetSeatIndex];
  if (occupantId === guestId) {
    selectedGuestId = null;
    render();
    return;
  }

  pushUndo();

  if (loc.kind === "table") {
    seating.tables[loc.tableId][loc.seatIndex] = occupantId;
    seating.tables[targetTableId][targetSeatIndex] = guestId;
    if (occupantId) {
      lastActionMessage = `Swapped ${GUEST_MAP[guestId].name} and ${GUEST_MAP[occupantId].name}.`;
    } else {
      lastActionMessage = `Moved ${GUEST_MAP[guestId].name} to Table ${targetTableId} (${TABLE_MAP[targetTableId].name}).`;
    }
  } else {
    seating.unseated.splice(loc.index, 1);
    seating.tables[targetTableId][targetSeatIndex] = guestId;
    if (occupantId) {
      seating.unseated.push(occupantId);
      lastActionMessage = `Seated ${GUEST_MAP[guestId].name} at Table ${targetTableId}; moved ${GUEST_MAP[occupantId].name} to Unseated.`;
    } else {
      lastActionMessage = `Seated ${GUEST_MAP[guestId].name} at Table ${targetTableId} (${TABLE_MAP[targetTableId].name}).`;
    }
  }

  selectedGuestId = null;
  syncFormFields(true);
  render();
}

function moveGuestToTable(guestId, targetTableId) {
  const loc = findGuestLocation(guestId);
  if (!loc) return;
  if (loc.kind === "table" && loc.tableId === targetTableId) return;

  const seats = seating.tables[targetTableId];
  const emptyIdx = seats.indexOf(null);
  if (emptyIdx !== -1) {
    swapOrMoveToSeat(guestId, targetTableId, emptyIdx);
    return;
  }

  // Table is full: pick a guest at targetTableId who is least constrained to swap with
  const evalResult = evaluateRules();
  let bestSeatIdx = 0;
  let bestScore = Infinity;
  for (let i = 0; i < seats.length; i++) {
    const candidateId = seats[i];
    const rules = getGuestRules(candidateId, evalResult);
    const hasSatisfiedTogether = rules.some(
      (r) => r.type === "together" && !r.violated
    );
    const hasAnyRule = rules.length > 0;
    const score = hasSatisfiedTogether ? 3 : hasAnyRule ? 2 : 1;
    if (score < bestScore) {
      bestScore = score;
      bestSeatIdx = i;
    }
  }
  swapOrMoveToSeat(guestId, targetTableId, bestSeatIdx);
}

function unseatGuest(guestId) {
  const loc = findGuestLocation(guestId);
  if (!loc || loc.kind === "unseated") return;
  pushUndo();
  seating.tables[loc.tableId][loc.seatIndex] = null;
  seating.unseated.push(guestId);
  lastActionMessage = `Moved ${GUEST_MAP[guestId].name} to Unseated.`;
  selectedGuestId = null;
  syncFormFields(true);
  render();
}

function undoLastMove() {
  if (undoStack.length === 0) return;
  seating = undoStack.pop();
  selectedGuestId = null;
  lastActionMessage = "Undid last move.";
  syncFormFields(true);
  render();
}

function getTableHintsForGuest(guestId, evalResult) {
  const hints = new Map();
  if (!guestId) return hints;
  const rules = getGuestRules(guestId, evalResult);
  for (const r of rules) {
    const otherId = r.guests[0] === guestId ? r.guests[1] : r.guests[0];
    const otherTable = evalResult.guestToTable.get(otherId);
    if (!otherTable) continue;
    if (r.type === "apart") {
      hints.set(otherTable, "avoid");
    } else if (r.type === "together" && hints.get(otherTable) !== "avoid") {
      hints.set(otherTable, "match");
    }
  }
  return hints;
}

function updateSendStatus() {
  const pg = document.getElementById("seating-playground");
  const statusEl = document.getElementById("send-status");
  if (!pg || !statusEl) return;
  const chosen = pg.hasAttribute("data-lf-playground-chosen");
  if (chosen) {
    statusEl.textContent = "Plan sent. Move any guest to revise and send again.";
    statusEl.className = "send-status is-sent";
  } else {
    statusEl.textContent =
      lastActionMessage || "Sends all 8 table assignments and any open conflicts.";
    statusEl.className = "send-status";
  }
}

function renderHeader(evalResult) {
  const seatedPill = document.getElementById("pill-seated");
  const problemsPill = document.getElementById("pill-problems");
  const undoBtn = document.getElementById("btn-undo");

  if (seatedPill) {
    seatedPill.textContent = `${evalResult.seatedCount} / ${GUESTS.length} seated`;
    seatedPill.className =
      evalResult.unseatedCount > 0 ? "status-pill is-warn" : "status-pill";
  }
  if (problemsPill) {
    if (evalResult.problemCount === 0) {
      problemsPill.textContent = "All rules met";
      problemsPill.className = "status-pill is-ok";
    } else {
      const parts = [];
      const clashes = evalResult.violations.filter((v) => v.type === "apart").length;
      const splits = evalResult.violations.filter((v) => v.type === "together").length;
      if (clashes) parts.push(`${clashes} clash${clashes === 1 ? "" : "es"}`);
      if (splits) parts.push(`${splits} split${splits === 1 ? "" : "s"}`);
      if (evalResult.unseatedCount) parts.push(`${evalResult.unseatedCount} unseated`);
      problemsPill.textContent = parts.join(" · ");
      problemsPill.className = "status-pill is-problem";
    }
  }
  if (undoBtn) {
    undoBtn.disabled = undoStack.length === 0;
  }
}

function renderFloorPlan(evalResult) {
  const grid = document.getElementById("tables-grid");
  if (!grid) return;

  const clashGuests = new Set();
  const splitGuests = new Set();
  const tableClashes = new Map();
  const tableSplits = new Map();

  for (const v of evalResult.violations) {
    for (const gId of v.guests) {
      if (v.type === "apart") clashGuests.add(gId);
      else splitGuests.add(gId);
    }
    if (v.type === "apart" && v.tA !== null) {
      tableClashes.set(v.tA, (tableClashes.get(v.tA) || 0) + 1);
    } else if (v.type === "together") {
      if (v.tA !== null) tableSplits.set(v.tA, (tableSplits.get(v.tA) || 0) + 1);
      if (v.tB !== null && v.tB !== v.tA) {
        tableSplits.set(v.tB, (tableSplits.get(v.tB) || 0) + 1);
      }
    }
  }

  const focusedRule = focusedRuleId
    ? evalResult.ruleStates.find((r) => r.id === focusedRuleId)
    : null;
  const focusedGuests = new Set(focusedRule ? focusedRule.guests : []);

  const relatedOkGuests = new Set();
  if (selectedGuestId) {
    for (const r of getGuestRules(selectedGuestId, evalResult)) {
      if (!r.violated && r.type === "together") {
        for (const gId of r.guests) {
          if (gId !== selectedGuestId) relatedOkGuests.add(gId);
        }
      }
    }
  }

  const tableHints = getTableHintsForGuest(selectedGuestId, evalResult);
  const selectedLoc = selectedGuestId ? findGuestLocation(selectedGuestId) : null;

  const frag = document.createDocumentFragment();

  for (const table of TABLES) {
    const station = document.createElement("div");
    station.id = `table-${table.id}`;
    station.className = "table-station";
    station.dataset.tableId = String(table.id);

    const cCount = tableClashes.get(table.id) || 0;
    const sCount = tableSplits.get(table.id) || 0;
    if (cCount > 0) station.classList.add("has-clash");
    if (sCount > 0) station.classList.add("has-split");

    const hint =
      selectedLoc && selectedLoc.tableId === table.id ? null : tableHints.get(table.id);
    if (hint === "avoid") station.classList.add("is-table-avoid");
    if (hint === "match") station.classList.add("is-table-match");

    const seats = seating.tables[table.id];
    const occupied = seats.filter(Boolean).length;

    const circle = document.createElement("div");
    circle.className = "table-circle";
    circle.dataset.tableDrop = String(table.id);
    circle.innerHTML = `
      <span class="table-num">Table ${table.id}</span>
      <span class="table-name">${table.name}</span>
      <span class="table-meta">${occupied}/${SEATS_PER_TABLE}</span>
    `;

    if (hint === "avoid") {
      const badge = document.createElement("span");
      badge.className = "table-badge is-hint-avoid";
      badge.textContent = "Avoid";
      circle.appendChild(badge);
    } else if (hint === "match") {
      const badge = document.createElement("span");
      badge.className = "table-badge is-hint-match";
      badge.textContent = "Match";
      circle.appendChild(badge);
    } else if (cCount > 0) {
      const badge = document.createElement("span");
      badge.className = "table-badge is-clash";
      badge.textContent = `${cCount} clash${cCount > 1 ? "es" : ""}`;
      circle.appendChild(badge);
    } else if (sCount > 0) {
      const badge = document.createElement("span");
      badge.className = "table-badge is-split";
      badge.textContent = `${sCount} split`;
      circle.appendChild(badge);
    }

    station.appendChild(circle);

    for (let i = 0; i < SEATS_PER_TABLE; i++) {
      const gId = seats[i];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = `seat-${table.id}-${i + 1}`;
      btn.className = `seat-chip seat-pos-${i}`;
      btn.dataset.tableId = String(table.id);
      btn.dataset.seatIndex = String(i);

      if (gId) {
        const guest = GUEST_MAP[gId];
        const group = GROUPS[guest.group];
        btn.dataset.guestId = gId;
        btn.draggable = true;
        btn.setAttribute(
          "aria-label",
          `${guest.name}, ${group.label}, Table ${table.id} (${table.name}) seat ${i + 1}`
        );
        btn.setAttribute("aria-pressed", String(selectedGuestId === gId));

        if (selectedGuestId === gId) btn.classList.add("is-selected");
        if (clashGuests.has(gId)) btn.classList.add("is-clash");
        else if (splitGuests.has(gId)) btn.classList.add("is-split");
        else if (relatedOkGuests.has(gId)) btn.classList.add("is-related-ok");
        if (focusedGuests.has(gId)) btn.classList.add("is-focused-rule");

        const dot = document.createElement("span");
        dot.className = "seat-dot";
        dot.style.backgroundColor = group.color;
        btn.appendChild(dot);

        const label = document.createElement("span");
        label.className = "seat-label";
        label.textContent = guest.short;
        btn.appendChild(label);

        if (clashGuests.has(gId)) {
          const flag = document.createElement("span");
          flag.className = "seat-flag";
          flag.textContent = "!";
          flag.setAttribute("aria-hidden", "true");
          btn.appendChild(flag);
        }
      } else {
        btn.classList.add("is-empty");
        btn.setAttribute(
          "aria-label",
          `Empty seat ${i + 1} at Table ${table.id} (${table.name})`
        );
        btn.textContent = "Open";
      }

      station.appendChild(btn);
    }

    frag.appendChild(station);
  }

  grid.replaceChildren(frag);
  requestAnimationFrame(() => drawOverlayLines(evalResult));
}

function drawOverlayLines(evalResult) {
  const svg = document.getElementById("constraint-overlay");
  const stage = document.getElementById("floorplan-stage");
  if (!svg || !stage) return;

  const stageRect = stage.getBoundingClientRect();
  svg.setAttribute("viewBox", `0 0 ${stageRect.width} ${stageRect.height}`);
  svg.replaceChildren();

  const rulesToDraw = new Map();
  for (const r of evalResult.violations) {
    rulesToDraw.set(r.id, r);
  }
  if (selectedGuestId) {
    for (const r of getGuestRules(selectedGuestId, evalResult)) {
      rulesToDraw.set(r.id, r);
    }
  }
  if (focusedRuleId) {
    const fr = evalResult.ruleStates.find((r) => r.id === focusedRuleId);
    if (fr) rulesToDraw.set(fr.id, fr);
  }

  const ns = "http://www.w3.org/2000/svg";

  for (const rule of rulesToDraw.values()) {
    const [aId, bId] = rule.guests;
    const elA = stage.querySelector(`[data-guest-id="${aId}"]`);
    const elB = stage.querySelector(`[data-guest-id="${bId}"]`);
    if (!elA || !elB) continue;

    const rA = elA.getBoundingClientRect();
    const rB = elB.getBoundingClientRect();
    const x1 = rA.left + rA.width / 2 - stageRect.left;
    const y1 = rA.top + rA.height / 2 - stageRect.top;
    const x2 = rB.left + rB.width / 2 - stageRect.left;
    const y2 = rB.top + rB.height / 2 - stageRect.top;

    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy) || 1;
    const curve = Math.min(44, dist * 0.22);
    const cx = mx - (dy / dist) * curve;
    const cy = my + (dx / dist) * curve;

    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke-linecap", "round");

    let strokeColor = "var(--ok)";
    let badgeText = "✓";
    if (rule.violated && rule.type === "apart") {
      strokeColor = "var(--clash)";
      badgeText = "×";
      path.setAttribute("stroke-width", "2.4");
    } else if (rule.violated && rule.type === "together") {
      strokeColor = "var(--split)";
      badgeText = "↔";
      path.setAttribute("stroke-width", "2.2");
      path.setAttribute("stroke-dasharray", "6 5");
    } else if (rule.type === "apart") {
      strokeColor = "var(--clash)";
      badgeText = "≠";
      path.setAttribute("stroke-width", "1.6");
      path.setAttribute("stroke-dasharray", "3 5");
      path.setAttribute("opacity", "0.7");
    } else {
      strokeColor = "var(--ok)";
      badgeText = "✓";
      path.setAttribute("stroke-width", "2");
      path.setAttribute("opacity", "0.85");
    }
    path.setAttribute("stroke", strokeColor);
    svg.appendChild(path);

    // Midpoint badge on quadratic bezier (t = 0.5)
    const bx = 0.25 * x1 + 0.5 * cx + 0.25 * x2;
    const by = 0.25 * y1 + 0.5 * cy + 0.25 * y2;

    const g = document.createElementNS(ns, "g");
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", String(bx));
    circle.setAttribute("cy", String(by));
    circle.setAttribute("r", "7.5");
    circle.setAttribute("fill", strokeColor);
    circle.setAttribute("stroke", "var(--lf-paper)");
    circle.setAttribute("stroke-width", "1.8");
    g.appendChild(circle);

    const mark = document.createElementNS(ns, "path");
    mark.setAttribute("fill", "none");
    mark.setAttribute("stroke", "#ffffff");
    mark.setAttribute("stroke-width", "1.7");
    mark.setAttribute("stroke-linecap", "round");
    mark.setAttribute("stroke-linejoin", "round");
    if (badgeText === "×" || badgeText === "≠") {
      mark.setAttribute(
        "d",
        `M ${bx - 2.6} ${by - 2.6} L ${bx + 2.6} ${by + 2.6} M ${bx + 2.6} ${by - 2.6} L ${bx - 2.6} ${by + 2.6}`
      );
    } else if (badgeText === "↔") {
      mark.setAttribute(
        "d",
        `M ${bx - 3.2} ${by} L ${bx + 3.2} ${by} M ${bx - 1.5} ${by - 2} L ${bx - 3.4} ${by} L ${bx - 1.5} ${by + 2} M ${bx + 1.5} ${by - 2} L ${bx + 3.4} ${by} L ${bx + 1.5} ${by + 2}`
      );
    } else {
      mark.setAttribute(
        "d",
        `M ${bx - 2.8} ${by + 0.2} L ${bx - 0.8} ${by + 2.3} L ${bx + 3.1} ${by - 2.2}`
      );
    }
    g.appendChild(mark);

    svg.appendChild(g);
  }
}

function renderInspector(evalResult) {
  const box = document.getElementById("inspector-box");
  if (!box) return;

  if (!selectedGuestId) {
    box.innerHTML = `<p class="inspector-empty">Select or drag any guest to swap seats, move them to another table, or inspect their seating rules.</p>`;
    return;
  }

  const guest = GUEST_MAP[selectedGuestId];
  const group = GROUPS[guest.group];
  const loc = findGuestLocation(selectedGuestId);
  const locText =
    loc && loc.kind === "table"
      ? `Table ${loc.tableId} (${TABLE_MAP[loc.tableId].name}) · Seat ${loc.seatIndex + 1}`
      : "Unseated";
  const rules = getGuestRules(selectedGuestId, evalResult);

  const rulesHtml =
    rules.length === 0
      ? `<p class="inspector-meta">No special seating restrictions.</p>`
      : `<ul class="inspector-rules">${rules
          .map((r) => {
            const otherId = r.guests[0] === guest.id ? r.guests[1] : r.guests[0];
            const other = GUEST_MAP[otherId];
            const cls = r.violated
              ? r.type === "apart"
                ? "is-clash"
                : "is-split"
              : "is-ok";
            const prefix =
              r.type === "apart" ? "Must not sit with" : "Must sit with";
            return `<li class="inspector-rule-item ${cls}"><strong>${prefix} ${other.name}</strong> — ${r.reason}</li>`;
          })
          .join("")}</ul>`;

  const tableOptions = TABLES.map((t) => {
    const isCurrent = loc && loc.kind === "table" && loc.tableId === t.id;
    const openSeats = seating.tables[t.id].filter((x) => x === null).length;
    const suffix = isCurrent
      ? " (current)"
      : openSeats > 0
        ? ` (${openSeats} open)`
        : " (swap)";
    return `<option value="${t.id}" ${isCurrent ? "disabled" : ""}>Table ${t.id} · ${t.name}${suffix}</option>`;
  }).join("");

  box.innerHTML = `
    <div class="inspector-head">
      <div>
        <h2 class="inspector-name">${guest.name}</h2>
        <p class="inspector-meta">${guest.role} · ${group.label}${guest.dietary ? ` · ${guest.dietary}` : ""}<br>${locText}</p>
      </div>
      <button type="button" class="mini-btn" data-action="clear-selection">Done</button>
    </div>
    ${rulesHtml}
    <div class="inspector-actions">
      <select class="inspector-select" form="" aria-label="Move ${guest.name} to table" data-action="move-table-select">
        <option value="">Move to table…</option>
        ${tableOptions}
      </select>
      ${
        loc && loc.kind === "table"
          ? `<button type="button" class="mini-btn" data-action="unseat-selected">Unseat</button>`
          : ""
      }
    </div>
  `;
}

function renderSidebarTabs(evalResult) {
  const tabProblems = document.getElementById("tab-problems");
  const tabGuests = document.getElementById("tab-guests");
  const tabUnseated = document.getElementById("tab-unseated");
  const content = document.getElementById("sidebar-content");
  if (!tabProblems || !tabGuests || !tabUnseated || !content) return;

  tabProblems.textContent = `Rules (${evalResult.violations.length})`;
  tabGuests.textContent = `Guests (${GUESTS.length})`;
  tabUnseated.textContent = `Unseated (${evalResult.unseatedCount})`;

  tabProblems.setAttribute("aria-selected", String(activeTab === "problems"));
  tabGuests.setAttribute("aria-selected", String(activeTab === "guests"));
  tabUnseated.setAttribute("aria-selected", String(activeTab === "unseated"));

  if (activeTab === "problems") {
    const activeProblems = evalResult.violations;
    const metRules = evalResult.ruleStates.filter((r) => !r.violated);

    const problemsBlock =
      activeProblems.length === 0 && evalResult.unseatedCount === 0
        ? `<div class="all-clear-box">All ${RULES.length} seating rules are met and all 64 guests are seated.</div>`
        : `<h3 class="panel-heading">Active problems (${activeProblems.length})</h3>
           <ul class="rule-list">
             ${activeProblems
               .map((r) => {
                 const names = r.guests.map((id) => GUEST_MAP[id].name).join(" & ");
                 const cls = r.type === "apart" ? "is-clash" : "is-split";
                 const tag = r.type === "apart" ? "Clash" : "Split";
                 const active = focusedRuleId === r.id ? "is-active" : "";
                 return `<li>
                   <button type="button" id="rule-${r.id}" class="rule-card ${cls} ${active}" data-rule-id="${r.id}">
                     <span class="rule-card-top">
                       <span>${names}</span>
                       <span class="rule-tag ${cls}">${tag}</span>
                     </span>
                     <span class="rule-card-desc">${r.detail} — ${r.reason}</span>
                   </button>
                 </li>`;
               })
               .join("")}
           </ul>`;

    const metBlock = `
      <h3 class="panel-heading">Satisfied rules (${metRules.length})</h3>
      <ul class="rule-list">
        ${metRules
          .map((r) => {
            const names = r.guests.map((id) => GUEST_MAP[id].name).join(" & ");
            const tag = r.type === "apart" ? "Apart" : "Together";
            const active = focusedRuleId === r.id ? "is-active" : "";
            return `<li>
              <button type="button" id="rule-${r.id}" class="rule-card ${active}" data-rule-id="${r.id}">
                <span class="rule-card-top">
                  <span>${names}</span>
                  <span class="rule-tag is-ok">${tag}</span>
                </span>
                <span class="rule-card-desc">${r.detail} — ${r.reason}</span>
              </button>
            </li>`;
          })
          .join("")}
      </ul>
    `;

    content.innerHTML = problemsBlock + metBlock;
  } else if (activeTab === "guests") {
    const q = guestFilter.trim().toLowerCase();
    const filtered = GUESTS.filter((g) => {
      if (!q) return true;
      const groupLabel = GROUPS[g.group].label.toLowerCase();
      return (
        g.name.toLowerCase().includes(q) ||
        g.role.toLowerCase().includes(q) ||
        groupLabel.includes(q) ||
        g.dietary.toLowerCase().includes(q)
      );
    });

    content.innerHTML = `
      <input type="search" id="guest-search-input" class="guest-search" form="" placeholder="Filter by name, group, or dietary note…" value="${guestFilter.replace(/"/g, "&quot;")}">
      <ul class="guest-list">
        ${filtered
          .map((g) => {
            const loc = findGuestLocation(g.id);
            const locLabel =
              loc && loc.kind === "table" ? `Table ${loc.tableId}` : "Unseated";
            const group = GROUPS[g.group];
            const sel = selectedGuestId === g.id ? "is-selected" : "";
            return `<li>
              <button type="button" id="dir-${g.id}" class="guest-row ${sel}" data-dir-guest="${g.id}">
                <span class="guest-row-main">
                  <span class="seat-dot" style="background:${group.color}"></span>
                  <span>
                    <span class="guest-row-name">${g.name}</span><br>
                    <span class="guest-row-sub">${g.role}${g.dietary ? ` · ${g.dietary}` : ""}</span>
                  </span>
                </span>
                <span class="guest-row-table">${locLabel}</span>
              </button>
            </li>`;
          })
          .join("")}
      </ul>
    `;
  } else {
    content.innerHTML = `
      <h3 class="panel-heading">Holding tray</h3>
      <p class="floorplan-hint" style="margin-bottom:0.6rem">Drop guests here to open seats on the floor plan, or select one to place them at a table.</p>
      <div id="unseated-tray" class="unseated-tray" data-unseated-drop="true">
        ${
          seating.unseated.length === 0
            ? `<p class="unseated-empty">Everyone is currently seated. Drag any guest here or click Unseat in the inspector to park them.</p>`
            : seating.unseated
                .map((gId) => {
                  const g = GUEST_MAP[gId];
                  const group = GROUPS[g.group];
                  const sel = selectedGuestId === gId ? "is-selected" : "";
                  return `<button type="button" id="unseated-${gId}" class="unseated-pill ${sel}" draggable="true" data-unseated-guest="${gId}">
                    <span class="seat-dot" style="background:${group.color}"></span>
                    <span>${g.name}</span>
                  </button>`;
                })
                .join("")
        }
      </div>
    `;
  }
}

function render() {
  const evalResult = evaluateRules();
  renderHeader(evalResult);
  renderFloorPlan(evalResult);
  renderInspector(evalResult);
  renderSidebarTabs(evalResult);
  updateSendStatus();
}

function initFromDom() {
  const seatingField = document.getElementById("seating-json");
  if (!seatingField) return;

  const restored = parseSeatingFromField(seatingField.value);
  seating = restored || createInitialSeating();
  syncFormFields(false);
  render();

  const stage = document.getElementById("floorplan-stage");
  if (stage) {
    if (resizeObserver) resizeObserver.disconnect();
    resizeObserver = new ResizeObserver(() => {
      drawOverlayLines(evaluateRules());
    });
    resizeObserver.observe(stage);
  }

  const pg = document.getElementById("seating-playground");
  if (pg) {
    if (playgroundObserver) playgroundObserver.disconnect();
    playgroundObserver = new MutationObserver(updateSendStatus);
    playgroundObserver.observe(pg, {
      attributes: true,
      attributeFilter: ["data-lf-playground-chosen"]
    });
  }
}

// Delegated event listeners on body so they survive Leaf in-place revisions
document.body.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;

  // Undo button
  if (target.closest("#btn-undo")) {
    undoLastMove();
    return;
  }

  // Sidebar tab buttons
  const tabBtn = target.closest(".sidebar-tab");
  if (tabBtn) {
    activeTab = tabBtn.dataset.tab || "problems";
    render();
    return;
  }

  // Seat chip click
  const seatBtn = target.closest(".seat-chip");
  if (seatBtn) {
    const tableId = Number(seatBtn.dataset.tableId);
    const seatIndex = Number(seatBtn.dataset.seatIndex);
    const guestId = seatBtn.dataset.guestId || null;

    if (selectedGuestId) {
      if (guestId === selectedGuestId) {
        selectedGuestId = null;
        render();
      } else {
        swapOrMoveToSeat(selectedGuestId, tableId, seatIndex);
      }
    } else if (guestId) {
      selectedGuestId = guestId;
      focusedRuleId = null;
      render();
    }
    return;
  }

  // Table circle click while guest selected -> move to that table
  const tableCircle = target.closest("[data-table-drop]");
  if (tableCircle && selectedGuestId) {
    const tableId = Number(tableCircle.dataset.tableDrop);
    moveGuestToTable(selectedGuestId, tableId);
    return;
  }

  // Rule card click -> highlight rule & select first guest
  const ruleCard = target.closest("[data-rule-id]");
  if (ruleCard) {
    const ruleId = ruleCard.dataset.ruleId;
    focusedRuleId = focusedRuleId === ruleId ? null : ruleId;
    const rule = RULES.find((r) => r.id === ruleId);
    if (rule && focusedRuleId) {
      selectedGuestId = rule.guests[0];
    }
    render();
    return;
  }

  // Guest directory row click
  const dirBtn = target.closest("[data-dir-guest]");
  if (dirBtn) {
    selectedGuestId = dirBtn.dataset.dirGuest;
    focusedRuleId = null;
    render();
    return;
  }

  // Unseated pill click
  const unseatedBtn = target.closest("[data-unseated-guest]");
  if (unseatedBtn) {
    const gId = unseatedBtn.dataset.unseatedGuest;
    selectedGuestId = selectedGuestId === gId ? null : gId;
    render();
    return;
  }

  // Inspector actions
  if (target.closest('[data-action="clear-selection"]')) {
    selectedGuestId = null;
    focusedRuleId = null;
    render();
    return;
  }

  if (target.closest('[data-action="unseat-selected"]') && selectedGuestId) {
    unseatGuest(selectedGuestId);
    return;
  }
});

document.body.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;

  if (target.matches('[data-action="move-table-select"]') && selectedGuestId) {
    const tableId = Number(target.value);
    if (tableId) moveGuestToTable(selectedGuestId, tableId);
  }
});

document.body.addEventListener("input", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.id === "guest-search-input") {
    const pos = target.selectionStart;
    guestFilter = target.value;
    renderSidebarTabs(evaluateRules());
    const nextInput = document.getElementById("guest-search-input");
    if (nextInput) {
      nextInput.focus({ preventScroll: true });
      if (pos !== null) nextInput.setSelectionRange(pos, pos);
    }
  }
});

document.body.addEventListener("reset", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLFormElement) || target.id !== "seating-form") return;
  queueMicrotask(() => {
    seating = createInitialSeating();
    undoStack = [];
    selectedGuestId = null;
    focusedRuleId = null;
    lastActionMessage = "Reset to initial seating chart.";
    syncFormFields(false);
    render();
  });
});

document.body.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && (selectedGuestId || focusedRuleId)) {
    selectedGuestId = null;
    focusedRuleId = null;
    render();
    event.preventDefault();
  }
});

// Drag and drop handlers
document.body.addEventListener("dragstart", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const seat = target.closest(".seat-chip[data-guest-id], .unseated-pill[data-unseated-guest]");
  if (!seat) return;
  draggingGuestId = seat.dataset.guestId || seat.dataset.unseatedGuest || null;
  if (!draggingGuestId) return;
  seat.classList.add("is-dragging");
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", draggingGuestId);
  }
});

document.body.addEventListener("dragend", () => {
  draggingGuestId = null;
  for (const el of document.querySelectorAll(".is-dragging, .is-drag-over, .is-drop-target")) {
    el.classList.remove("is-dragging", "is-drag-over", "is-drop-target");
  }
});

document.body.addEventListener("dragover", (event) => {
  if (!draggingGuestId) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const dropEl = target.closest(".seat-chip, [data-table-drop], [data-unseated-drop]");
  if (!dropEl) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";

  for (const el of document.querySelectorAll(".is-drag-over, .is-drop-target")) {
    if (el !== dropEl) el.classList.remove("is-drag-over", "is-drop-target");
  }
  if (dropEl.matches(".seat-chip, [data-unseated-drop]")) {
    dropEl.classList.add("is-drag-over");
  } else {
    dropEl.closest(".table-station")?.classList.add("is-drop-target");
  }
});

document.body.addEventListener("drop", (event) => {
  if (!draggingGuestId) return;
  const target = event.target;
  if (!(target instanceof Element)) return;

  const seat = target.closest(".seat-chip");
  if (seat) {
    event.preventDefault();
    const tableId = Number(seat.dataset.tableId);
    const seatIndex = Number(seat.dataset.seatIndex);
    swapOrMoveToSeat(draggingGuestId, tableId, seatIndex);
    draggingGuestId = null;
    return;
  }

  const tableDrop = target.closest("[data-table-drop]");
  if (tableDrop) {
    event.preventDefault();
    moveGuestToTable(draggingGuestId, Number(tableDrop.dataset.tableDrop));
    draggingGuestId = null;
    return;
  }

  const unseatedDrop = target.closest("[data-unseated-drop]");
  if (unseatedDrop) {
    event.preventDefault();
    unseatGuest(draggingGuestId);
    draggingGuestId = null;
  }
});

// Initialize on Leaf's lf-page-interface event (runs on start and after in-place revisions)
document.addEventListener("lf-page-interface", initFromDom);
