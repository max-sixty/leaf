import {
  CHAPTERS,
  CHAPTER_BY_ID,
  PRESETS,
  PRESET_BY_ID,
  SECRETS,
  SECRET_BY_ID,
  TIMELINES,
} from "/page/data.js";

const TOTAL_WORDS = CHAPTERS.reduce((sum, ch) => sum + ch.words, 0);
const AVG_WORDS = Math.round(TOTAL_WORDS / CHAPTERS.length);
const MAX_CHAPTER_WORDS = Math.max(...CHAPTERS.map((c) => c.words));
const VALID_IDS = new Set(CHAPTERS.map((c) => c.id));

let dragSourceId = null;

function parseOrder(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length === CHAPTERS.length &&
      parsed.every((id) => VALID_IDS.has(id)) &&
      new Set(parsed).size === CHAPTERS.length
    ) {
      return parsed;
    }
  } catch {
    // fall through to default
  }
  return [...PRESETS[0].order];
}

function detectPreset(order) {
  const joined = order.join(",");
  for (const preset of PRESETS) {
    if (preset.order.join(",") === joined) return preset.id;
  }
  return "custom";
}

function formatWords(n) {
  return n.toLocaleString("en-US");
}

function analyzeOrder(order) {
  const chapters = order.map((id) => CHAPTER_BY_ID[id]);

  // Cumulative words & chapter positions (1-indexed)
  const posById = {};
  const cumWordsByPos = [];
  let runningWords = 0;
  let pastWords = 0;
  let presentWords = 0;

  chapters.forEach((ch, idx) => {
    const pos = idx + 1;
    posById[ch.id] = pos;
    runningWords += ch.words;
    cumWordsByPos.push(runningWords);
    if (ch.timeline === "past") pastWords += ch.words;
    else presentWords += ch.words;
  });

  // Timeline switches & streaks
  let switches = 0;
  let currentStreakCh = 1;
  let currentStreakWords = chapters[0].words;
  let maxStreakCh = 1;
  let maxStreakWords = chapters[0].words;
  let maxStreakTimeline = chapters[0].timeline;

  for (let i = 1; i < chapters.length; i++) {
    if (chapters[i].timeline === chapters[i - 1].timeline) {
      currentStreakCh += 1;
      currentStreakWords += chapters[i].words;
    } else {
      switches += 1;
      currentStreakCh = 1;
      currentStreakWords = chapters[i].words;
    }
    if (
      currentStreakCh > maxStreakCh ||
      (currentStreakCh === maxStreakCh && currentStreakWords > maxStreakWords)
    ) {
      maxStreakCh = currentStreakCh;
      maxStreakWords = currentStreakWords;
      maxStreakTimeline = chapters[i].timeline;
    }
  }

  // Check internal timeline chronology
  const outOfOrderIds = new Set();
  const maxSeenChrono = { past: 0, present: 0 };
  for (const ch of chapters) {
    if (ch.chronoIndex < maxSeenChrono[ch.timeline]) {
      outOfOrderIds.add(ch.id);
    } else {
      maxSeenChrono[ch.timeline] = ch.chronoIndex;
    }
  }

  // Track each secret across the current reading order
  const secretStates = SECRETS.map((secret) => {
    let firstPlantPos = null;
    let firstPlantId = null;
    let firstRevealPos = null;
    let firstRevealId = null;
    const coldPlantPositions = [];
    const ironyPayoffPositions = [];

    chapters.forEach((ch, idx) => {
      const pos = idx + 1;
      if (ch.plants.includes(secret.id)) {
        if (firstPlantPos === null) {
          firstPlantPos = pos;
          firstPlantId = ch.id;
        }
        if (firstRevealPos !== null && pos > firstRevealPos) {
          coldPlantPositions.push({ pos, id: ch.id });
        }
      }
      if (ch.reveals.includes(secret.id)) {
        if (firstRevealPos === null) {
          firstRevealPos = pos;
          firstRevealId = ch.id;
        }
      }
      if (ch.payoffs.includes(secret.id)) {
        if (firstRevealPos !== null && pos > firstRevealPos) {
          const revealCh = CHAPTER_BY_ID[firstRevealId];
          if (revealCh && revealCh.timeline !== ch.timeline) {
            ironyPayoffPositions.push({ pos, id: ch.id });
          }
        }
      }
    });

    const revealWords = firstRevealPos ? cumWordsByPos[firstRevealPos - 1] : TOTAL_WORDS;
    const revealPct = Math.round((revealWords / TOTAL_WORDS) * 100);
    const plantWords = firstPlantPos ? cumWordsByPos[firstPlantPos - 1] : null;
    const suspenseChapters =
      firstPlantPos !== null && firstRevealPos !== null && firstRevealPos > firstPlantPos
        ? firstRevealPos - firstPlantPos
        : 0;
    const suspenseWords =
      firstPlantPos !== null && firstRevealPos !== null && firstRevealPos > firstPlantPos
        ? revealWords - plantWords
        : 0;

    let effect = "Direct reveal";
    let effectKind = "neutral";
    if (coldPlantPositions.length > 0) {
      effect = `Cold hook at Ch ${coldPlantPositions[0].pos}`;
      effectKind = "cold";
    } else if (ironyPayoffPositions.length > 0) {
      effect = `Dramatic irony at Ch ${ironyPayoffPositions[0].pos}`;
      effectKind = "irony";
    } else if (suspenseChapters >= 2) {
      effect = `Held ${suspenseChapters} ch (${formatWords(suspenseWords)} w)`;
      effectKind = "ok";
    }

    return {
      secret,
      firstPlantPos,
      firstPlantId,
      firstRevealPos,
      firstRevealId,
      revealWords,
      revealPct,
      suspenseChapters,
      suspenseWords,
      coldPlantPositions,
      ironyPayoffPositions,
      effect,
      effectKind,
    };
  });

  // Per-chapter badges
  const chapterMeta = chapters.map((ch, idx) => {
    const pos = idx + 1;
    const revealsHere = secretStates
      .filter((s) => s.firstRevealPos === pos)
      .map((s) => s.secret);
    const ironyHere = secretStates
      .filter((s) => s.ironyPayoffPositions.some((p) => p.pos === pos))
      .map((s) => s.secret);
    const coldHere = secretStates
      .filter((s) => s.coldPlantPositions.some((p) => p.pos === pos))
      .map((s) => s.secret);

    return {
      ch,
      pos,
      cumWords: cumWordsByPos[idx],
      cumPct: Math.round((cumWordsByPos[idx] / TOTAL_WORDS) * 100),
      revealsHere,
      ironyHere,
      coldHere,
      outOfOrder: outOfOrderIds.has(ch.id),
    };
  });

  const sortedRevealPcts = secretStates
    .map((s) => s.revealPct)
    .sort((a, b) => a - b);
  const medianRevealPct = Math.round(
    (sortedRevealPcts[3] + sortedRevealPcts[4]) / 2
  );

  const ironyCount = secretStates.filter((s) => s.ironyPayoffPositions.length > 0).length;
  const coldCount = secretStates.filter((s) => s.coldPlantPositions.length > 0).length;

  return {
    chapters,
    chapterMeta,
    secretStates,
    switches,
    maxStreakCh,
    maxStreakWords,
    maxStreakTimeline,
    pastWords,
    presentWords,
    medianRevealPct,
    ironyCount,
    coldCount,
    outOfOrderCount: outOfOrderIds.size,
  };
}

function getElements() {
  return {
    playground: document.getElementById("order-workbench"),
    orderForm: document.getElementById("order-form"),
    orderInput: document.getElementById("chapter-order-input"),
    presetInput: document.getElementById("preset-name-input"),
    summaryOutput: document.getElementById("order-summary"),
    presetDesc: document.getElementById("preset-description"),
    metricsStrip: document.getElementById("metrics-strip"),
    chapterList: document.getElementById("chapter-list"),
    wcChart: document.getElementById("wordcount-chart"),
    balanceWrap: document.getElementById("timeline-balance"),
    readerPosInput: document.getElementById("reader-pos"),
    readerPosLabel: document.getElementById("reader-pos-label"),
    readerPosMeta: document.getElementById("reader-pos-meta"),
    readerStatePanel: document.getElementById("reader-state-panel"),
    revealTableBody: document.getElementById("reveal-table-body"),
  };
}

function setOrder(nextOrder, explicitPreset = null) {
  const { orderInput, presetInput } = getElements();
  if (!orderInput || !presetInput) return;
  const preset = explicitPreset || detectPreset(nextOrder);
  orderInput.value = JSON.stringify(nextOrder);
  presetInput.value = preset;
  orderInput.dispatchEvent(new Event("input", { bubbles: true }));
}

function setReaderPos(pos) {
  const { readerPosInput } = getElements();
  if (!readerPosInput) return;
  const clamped = Math.max(1, Math.min(CHAPTERS.length, Number(pos) || 1));
  if (Number(readerPosInput.value) !== clamped) {
    readerPosInput.value = String(clamped);
    readerPosInput.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

function buildSummaryText(order, presetId, analysis) {
  const presetLabel = PRESET_BY_ID[presetId]?.label || "Custom order";
  const seq = order.map((id, i) => `${i + 1}.${CHAPTER_BY_ID[id].code}`).join(", ");
  return `${presetLabel} — ${analysis.switches} timeline switches, max streak ${analysis.maxStreakCh} ch (${formatWords(analysis.maxStreakWords)} w), median reveal ${analysis.medianRevealPct}%, ${analysis.ironyCount} irony / ${analysis.coldCount} cold hooks. Order: ${seq}`;
}

function renderMetrics(el, analysis, presetId) {
  const preset = PRESET_BY_ID[presetId];
  const streakLabel =
    analysis.maxStreakTimeline === "past" ? "1987" : "2024";

  el.innerHTML = `
    <div class="metric-card" id="metric-structure">
      <p class="metric-label">Structure</p>
      <p class="metric-value">${preset ? preset.short : "Custom"}</p>
      <p class="metric-sub">${analysis.outOfOrderCount > 0 ? `${analysis.outOfOrderCount} timeline jump(s)` : "Timelines in order"}</p>
    </div>
    <div class="metric-card" id="metric-switches">
      <p class="metric-label">Timeline switches</p>
      <p class="metric-value">${analysis.switches}</p>
      <p class="metric-sub">across 18 chapters</p>
    </div>
    <div class="metric-card" id="metric-streak">
      <p class="metric-label">Longest streak</p>
      <p class="metric-value">${analysis.maxStreakCh} ch · ${formatWords(analysis.maxStreakWords)} w</p>
      <p class="metric-sub">in ${streakLabel} timeline</p>
    </div>
    <div class="metric-card" id="metric-reveals">
      <p class="metric-label">Median reveal</p>
      <p class="metric-value">${analysis.medianRevealPct}% in</p>
      <p class="metric-sub">of ${formatWords(TOTAL_WORDS)} words</p>
    </div>
    <div class="metric-card" id="metric-effects">
      <p class="metric-label">Irony vs. cold hooks</p>
      <p class="metric-value">${analysis.ironyCount} irony · ${analysis.coldCount} cold</p>
      <p class="metric-sub">${analysis.coldCount === 0 ? "No spoiled hooks" : "Some hooks pre-answered"}</p>
    </div>
  `;
}

function renderChapterList(el, analysis, activePos) {
  const fragment = document.createDocumentFragment();
  analysis.chapterMeta.forEach((meta, idx) => {
    const { ch, pos, revealsHere, ironyHere, coldHere, outOfOrder } = meta;
    const isActive = pos === activePos;
    const li = document.createElement("li");
    li.id = `ch-row-${ch.id}`;
    li.className = `chapter-row${isActive ? " is-active" : ""}`;
    li.draggable = true;
    li.tabIndex = 0;
    li.dataset.chapterId = ch.id;
    li.dataset.pos = String(pos);
    li.setAttribute("aria-current", isActive ? "step" : "false");

    const badges = [];
    revealsHere.forEach((s) =>
      badges.push(`<span class="beat-chip reveal">★ ${s.short}</span>`)
    );
    ironyHere.forEach((s) =>
      badges.push(`<span class="beat-chip irony">Irony: ${s.short}</span>`)
    );
    coldHere.forEach((s) =>
      badges.push(`<span class="beat-chip cold">Cold hook: ${s.short}</span>`)
    );
    if (outOfOrder) {
      badges.push(`<span class="beat-chip out-of-order">Out of ${TIMELINES[ch.timeline].short} order</span>`);
    }

    li.innerHTML = `
      <div class="chapter-pos">
        <span class="pos-num">${String(pos).padStart(2, "0")}</span>
        <span class="drag-grip" aria-hidden="true">⋮⋮</span>
      </div>
      <div class="chapter-main">
        <div class="chapter-top">
          <span class="tl-pill ${ch.timeline}">${ch.code}</span>
          <span class="chapter-title">${ch.title}</span>
          <span class="chapter-words">${formatWords(ch.words)} w</span>
        </div>
        ${badges.length ? `<div class="chapter-badges">${badges.join("")}</div>` : ""}
        ${isActive ? `<p class="chapter-synopsis">${ch.date} · POV: ${ch.pov} — ${ch.synopsis}</p>` : ""}
      </div>
      <div class="chapter-actions">
        <button type="button" class="move-btn" data-move="up" data-id="${ch.id}" aria-label="Move ${ch.title} up" ${idx === 0 ? "disabled" : ""}>↑</button>
        <button type="button" class="move-btn" data-move="down" data-id="${ch.id}" aria-label="Move ${ch.title} down" ${idx === CHAPTERS.length - 1 ? "disabled" : ""}>↓</button>
      </div>
    `;
    fragment.appendChild(li);
  });

  el.replaceChildren(fragment);
}

function renderWordCountChart(chartEl, balanceEl, analysis, activePos) {
  const width = 500;
  const height = 196;
  const padLeft = 36;
  const padRight = 10;
  const padTop = 26;
  const padBottom = 24;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const yMax = 6000;

  const step = plotW / analysis.chapterMeta.length;
  const barW = Math.max(13, step - 6);

  const yFor = (words) => padTop + plotH - (words / yMax) * plotH;
  const avgY = yFor(AVG_WORDS);

  // Quarter word-count markers (25%, 50%, 75%)
  const quarters = [0.25, 0.5, 0.75].map((q) => {
    const target = TOTAL_WORDS * q;
    const hitIdx = analysis.chapterMeta.findIndex((m) => m.cumWords >= target);
    return { pct: Math.round(q * 100), idx: hitIdx >= 0 ? hitIdx : 17 };
  });

  const gridLines = [0, 2000, 4000, 6000]
    .map((v) => {
      const y = yFor(v);
      return `
        <line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}" stroke="var(--border-hairline)" stroke-width="1" />
        <text x="${padLeft - 6}" y="${y + 4}" text-anchor="end" font-size="11.5" fill="var(--ink-muted)" font-family="var(--lf-mono)">${v === 0 ? "0" : `${v / 1000}k`}</text>
      `;
    })
    .join("");

  const quarterLines = quarters
    .map((q) => {
      const x = padLeft + (q.idx + 0.5) * step;
      return `
        <line x1="${x}" y1="${padTop - 8}" x2="${x}" y2="${padTop + plotH}" stroke="var(--border-strong)" stroke-width="1" stroke-dasharray="2 3" />
        <text x="${x}" y="${padTop - 11}" text-anchor="middle" font-size="11.5" fill="var(--ink-muted)" font-family="var(--lf-mono)">${q.pct}%</text>
      `;
    })
    .join("");

  const bars = analysis.chapterMeta
    .map((meta, idx) => {
      const { ch, pos, revealsHere, cumPct } = meta;
      const x = padLeft + idx * step + (step - barW) / 2;
      const y = yFor(ch.words);
      const h = padTop + plotH - y;
      const fill = ch.timeline === "past" ? "var(--tl-past)" : "var(--tl-present)";
      const isActive = pos === activePos;
      const revealStar =
        revealsHere.length > 0
          ? `<circle cx="${x + barW / 2}" cy="${y - 6}" r="3.2" fill="var(--diag-ok)" />`
          : "";

      return `
        <g>
          <rect
            id="wc-bar-${ch.id}"
            class="wc-bar${isActive ? " is-active" : ""}"
            data-pos="${pos}"
            x="${x}"
            y="${y}"
            width="${barW}"
            height="${h}"
            rx="3"
            fill="${fill}"
            tabindex="0"
            role="button"
            aria-label="Chapter ${pos}: ${ch.title} (${ch.code}), ${formatWords(ch.words)} words, ${cumPct}% cumulative"
          >
            <title>Ch ${pos} · ${ch.code} ${ch.title}: ${formatWords(ch.words)} words (${cumPct}% cumulative)${revealsHere.length ? " · Reveals: " + revealsHere.map((s) => s.short).join(", ") : ""}</title>
          </rect>
          ${revealStar}
          <text x="${x + barW / 2}" y="${padTop + plotH + 16}" text-anchor="middle" font-size="11.5" font-weight="${isActive ? "700" : "500"}" fill="${isActive ? "var(--lf-ink)" : "var(--ink-muted)"}" font-family="var(--lf-mono)">${pos}</text>
        </g>
      `;
    })
    .join("");

  chartEl.innerHTML = `
    <svg class="wc-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Word count per chapter in current reading order, colored by 1987 and 2024 timelines">
      ${gridLines}
      ${quarterLines}
      <line x1="${padLeft}" y1="${avgY}" x2="${width - padRight}" y2="${avgY}" stroke="var(--ink-muted)" stroke-width="1" stroke-dasharray="4 3" />
      ${bars}
    </svg>
  `;

  // Proportional word-flow ribbon
  const segs = analysis.chapterMeta
    .map((meta) => {
      const { ch, pos } = meta;
      const pct = ((ch.words / TOTAL_WORDS) * 100).toFixed(3);
      return `<div id="bal-seg-${ch.id}" class="balance-seg ${ch.timeline}" data-pos="${pos}" style="width: ${pct}%" title="Ch ${pos}: ${ch.code} ${ch.title} (${formatWords(ch.words)} w)"></div>`;
    })
    .join("");

  const pastPct = Math.round((analysis.pastWords / TOTAL_WORDS) * 100);
  const presentPct = 100 - pastPct;

  balanceEl.innerHTML = `
    <div class="balance-track" aria-label="Proportional word-count flow across the two timelines">${segs}</div>
    <div class="balance-caption">
      <span><span class="legend-dot past"></span>1987: ${formatWords(analysis.pastWords)} w (${pastPct}%)</span>
      <span>Total: ${formatWords(TOTAL_WORDS)} words</span>
      <span><span class="legend-dot present"></span>2024: ${formatWords(analysis.presentWords)} w (${presentPct}%)</span>
    </div>
  `;
}

function renderKnowledge(els, analysis, activePos) {
  const activeMeta = analysis.chapterMeta[activePos - 1];
  els.readerPosLabel.textContent = `After Ch ${activePos}: ${activeMeta.ch.title}`;
  els.readerPosMeta.textContent = `${formatWords(activeMeta.cumWords)} w · ${activeMeta.cumPct}% in`;

  const known = [];
  const openQuestions = [];
  const hidden = [];

  analysis.secretStates.forEach((st) => {
    if (st.firstRevealPos !== null && st.firstRevealPos <= activePos) {
      known.push(st);
    } else if (st.firstPlantPos !== null && st.firstPlantPos <= activePos) {
      openQuestions.push(st);
    } else {
      hidden.push(st);
    }
  });

  const renderList = (items, mode) => {
    if (!items.length) {
      return `<p class="k-empty">${
        mode === "known"
          ? "No secrets revealed yet."
          : mode === "open"
          ? "No unresolved questions yet."
          : "All 8 secrets are in play."
      }</p>`;
    }
    return `<ul class="k-list">${items
      .map((st) => {
        const when =
          mode === "known"
            ? `Learned Ch ${st.firstRevealPos} (${st.revealPct}%)`
            : mode === "open"
            ? `Planted Ch ${st.firstPlantPos} · answered Ch ${st.firstRevealPos}`
            : `Revealed Ch ${st.firstRevealPos} (${st.revealPct}%)`;
        return `<li class="k-item"><strong>${st.secret.short}</strong><span class="k-item-when">${when}</span></li>`;
      })
      .join("")}</ul>`;
  };

  els.readerStatePanel.innerHTML = `
    <div class="k-col" id="knowledge-known">
      <p class="k-col-title"><span>Known by now</span><span>${known.length}/8</span></p>
      ${renderList(known, "known")}
    </div>
    <div class="k-col" id="knowledge-open">
      <p class="k-col-title"><span>Open questions</span><span>${openQuestions.length}</span></p>
      ${renderList(openQuestions, "open")}
    </div>
    <div class="k-col" id="knowledge-hidden">
      <p class="k-col-title"><span>Still hidden</span><span>${hidden.length}</span></p>
      ${renderList(hidden, "hidden")}
    </div>
  `;

  // Sort secrets by reveal position in current reading order
  const sortedSecrets = [...analysis.secretStates].sort(
    (a, b) => (a.firstRevealPos ?? 99) - (b.firstRevealPos ?? 99)
  );

  els.revealTableBody.innerHTML = sortedSecrets
    .map((st) => {
      const isKnown = st.firstRevealPos !== null && st.firstRevealPos <= activePos;
      const revealCh = st.firstRevealId ? CHAPTER_BY_ID[st.firstRevealId] : null;
      const plantText = st.firstPlantPos ? `Ch ${st.firstPlantPos}` : "—";
      const chipClass =
        st.effectKind === "cold"
          ? "cold"
          : st.effectKind === "irony"
          ? "irony"
          : st.effectKind === "ok"
          ? "reveal"
          : "";
      return `
        <tr id="reveal-row-${st.secret.id}" class="${isKnown ? "is-known" : "is-future"}">
          <td>${st.secret.short}</td>
          <td class="mono-num">${plantText}</td>
          <td class="mono-num">Ch ${st.firstRevealPos} · ${st.revealPct}%</td>
          <td>${revealCh ? `<span class="tl-pill ${revealCh.timeline}">${revealCh.code}</span>` : "—"}</td>
          <td>${chipClass ? `<span class="beat-chip ${chipClass}">${st.effect}</span>` : st.effect}</td>
        </tr>
      `;
    })
    .join("");
}

function renderAll() {
  const els = getElements();
  if (!els.orderInput || !els.chapterList) return;

  const order = parseOrder(els.orderInput.value);
  const presetId = detectPreset(order);
  if (els.presetInput.value !== presetId) {
    els.presetInput.value = presetId;
  }

  const activePos = Math.max(
    1,
    Math.min(CHAPTERS.length, Number(els.readerPosInput?.value) || 9)
  );

  const analysis = analyzeOrder(order);

  // Sync preset button active states
  document.querySelectorAll(".preset-btn[data-preset]").forEach((btn) => {
    btn.setAttribute(
      "aria-pressed",
      btn.dataset.preset === presetId ? "true" : "false"
    );
  });

  if (els.presetDesc) {
    const preset = PRESET_BY_ID[presetId];
    els.presetDesc.textContent = preset
      ? preset.blurb
      : "Custom chapter order — drag chapters or use ↑ / ↓ arrows to fine-tune reveals and pacing.";
  }

  if (els.summaryOutput) {
    els.summaryOutput.textContent = buildSummaryText(order, presetId, analysis);
  }

  renderMetrics(els.metricsStrip, analysis, presetId);
  renderChapterList(els.chapterList, analysis, activePos);
  renderWordCountChart(els.wcChart, els.balanceWrap, analysis, activePos);
  renderKnowledge(els, analysis, activePos);
}

function moveChapter(id, delta, focusMoveDir = null) {
  const { orderInput } = getElements();
  if (!orderInput) return;
  const order = parseOrder(orderInput.value);
  const idx = order.indexOf(id);
  const nextIdx = idx + delta;
  if (idx < 0 || nextIdx < 0 || nextIdx >= order.length) return;
  [order[idx], order[nextIdx]] = [order[nextIdx], order[idx]];
  setOrder(order);
  setReaderPos(nextIdx + 1);

  if (focusMoveDir) {
    const selector = `#ch-row-${id} .move-btn[data-move="${focusMoveDir}"]`;
    const btn = document.querySelector(selector);
    if (btn && !btn.disabled) {
      btn.focus({ preventScroll: true });
    } else {
      const row = document.getElementById(`ch-row-${id}`);
      if (row) row.focus({ preventScroll: true });
    }
  }
}

function reorderChapterTo(sourceId, targetId, placeAfter) {
  const { orderInput } = getElements();
  if (!orderInput || sourceId === targetId) return;
  const order = parseOrder(orderInput.value);
  const fromIdx = order.indexOf(sourceId);
  if (fromIdx < 0) return;
  order.splice(fromIdx, 1);
  let toIdx = order.indexOf(targetId);
  if (toIdx < 0) return;
  if (placeAfter) toIdx += 1;
  order.splice(toIdx, 0, sourceId);
  setOrder(order);
  setReaderPos(toIdx + 1);
}

function clearDropMarkers() {
  document
    .querySelectorAll(".is-drop-before, .is-drop-after, .is-dragging")
    .forEach((n) =>
      n.classList.remove("is-drop-before", "is-drop-after", "is-dragging")
    );
}

// Delegated event listeners on document.body (survive in-place revisions)
document.body.addEventListener("click", (event) => {
  const presetBtn = event.target.closest("#order-workbench .preset-btn[data-preset]");
  if (presetBtn) {
    const preset = PRESET_BY_ID[presetBtn.dataset.preset];
    if (preset) {
      setOrder([...preset.order], preset.id);
    }
    return;
  }

  const moveBtn = event.target.closest("#order-workbench .move-btn[data-move]");
  if (moveBtn) {
    event.stopPropagation();
    const dir = moveBtn.dataset.move;
    moveChapter(moveBtn.dataset.id, dir === "up" ? -1 : 1, dir);
    return;
  }

  const row = event.target.closest("#order-workbench .chapter-row[data-pos]");
  if (row) {
    setReaderPos(Number(row.dataset.pos));
    return;
  }

  const bar = event.target.closest("#order-workbench [data-pos].wc-bar, #order-workbench [data-pos].balance-seg");
  if (bar) {
    setReaderPos(Number(bar.dataset.pos));
  }
});

document.body.addEventListener("keydown", (event) => {
  const row = event.target.closest("#order-workbench .chapter-row[data-chapter-id]");
  if (row && event.target === row) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setReaderPos(Number(row.dataset.pos));
      return;
    }
    if (event.altKey && event.key === "ArrowUp") {
      event.preventDefault();
      moveChapter(row.dataset.chapterId, -1);
      document.getElementById(`ch-row-${row.dataset.chapterId}`)?.focus({ preventScroll: true });
      return;
    }
    if (event.altKey && event.key === "ArrowDown") {
      event.preventDefault();
      moveChapter(row.dataset.chapterId, 1);
      document.getElementById(`ch-row-${row.dataset.chapterId}`)?.focus({ preventScroll: true });
      return;
    }
  }

  const bar = event.target.closest("#order-workbench .wc-bar[data-pos]");
  if (bar && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    setReaderPos(Number(bar.dataset.pos));
  }
});

// Pointer drag-and-drop on chapter rows
document.body.addEventListener("dragstart", (event) => {
  const row = event.target.closest("#order-workbench .chapter-row[data-chapter-id]");
  if (!row) return;
  dragSourceId = row.dataset.chapterId;
  row.classList.add("is-dragging");
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", dragSourceId);
  }
});

document.body.addEventListener("dragover", (event) => {
  const row = event.target.closest("#order-workbench .chapter-row[data-chapter-id]");
  if (!row || !dragSourceId || row.dataset.chapterId === dragSourceId) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  clearDropMarkers();
  const rect = row.getBoundingClientRect();
  const after = event.clientY > rect.top + rect.height / 2;
  row.classList.add(after ? "is-drop-after" : "is-drop-before");
});

document.body.addEventListener("drop", (event) => {
  const row = event.target.closest("#order-workbench .chapter-row[data-chapter-id]");
  if (!row || !dragSourceId) return;
  event.preventDefault();
  const rect = row.getBoundingClientRect();
  const after = event.clientY > rect.top + rect.height / 2;
  const src = dragSourceId;
  dragSourceId = null;
  clearDropMarkers();
  reorderChapterTo(src, row.dataset.chapterId, after);
});

document.body.addEventListener("dragend", () => {
  dragSourceId = null;
  clearDropMarkers();
});

// Sync with form input, reset, and playground attribute mutations
document.body.addEventListener("input", (event) => {
  if (event.target.closest("#order-workbench")) {
    renderAll();
  }
});

document.body.addEventListener("reset", (event) => {
  if (event.target.id === "order-form") {
    queueMicrotask(renderAll);
  }
});

const observer = new MutationObserver(() => {
  renderAll();
});

function mount() {
  const { playground } = getElements();
  if (playground) {
    observer.observe(playground, { attributes: true });
  }
  renderAll();
}

document.addEventListener("lf-page-interface", mount);
mount();
