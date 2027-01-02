const DEFAULT_YARNS = [
  { id: "oatmeal", name: "Oatmeal", color: "#e5dccb", grams: 170, width: 7 },
  { id: "rust", name: "Rust", color: "#b95335", grams: 130, width: 5 },
  { id: "forest", name: "Forest", color: "#3d5a45", grams: 115, width: 6 },
  { id: "indigo", name: "Indigo", color: "#324763", grams: 95, width: 4 },
  { id: "ochre", name: "Ochre", color: "#cfa03c", grams: 55, width: 2.5 },
];

const SIZES = {
  XS: { label: "XS", chest: 88, bodyLen: 56, sleeveLen: 44, upperArm: 32, cuff: 20 },
  S: { label: "S", chest: 96, bodyLen: 59, sleeveLen: 46, upperArm: 35, cuff: 21 },
  M: { label: "M", chest: 104, bodyLen: 62, sleeveLen: 48, upperArm: 38, cuff: 22 },
  L: { label: "L", chest: 114, bodyLen: 65, sleeveLen: 50, upperArm: 41, cuff: 23 },
  XL: { label: "XL", chest: 124, bodyLen: 68, sleeveLen: 52, upperArm: 44, cuff: 24 },
};

const STOCKINETTE_G_PER_CM2 = 0.055;
const RIB_G_PER_CM2 = 0.062;
const ROWS_PER_CM = 2.8;
const COLLAR_H = 3.0;
const HEM_H = 5.5;
const CUFF_H = 5.5;

const host = () => document.getElementById("jumper-studio");
const form = () => document.getElementById("jumper-form");

function parseYarns(raw) {
  if (!raw) return DEFAULT_YARNS.map((y) => ({ ...y }));
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length === 5) {
      return parsed.map((y, idx) => ({
        id: String(y.id || `yarn-${idx + 1}`),
        name: String(y.name ?? `Yarn ${idx + 1}`),
        color: /^#[0-9a-fA-F]{6}$/.test(y.color) ? y.color : DEFAULT_YARNS[idx].color,
        grams: Math.max(0, Math.min(2000, Number(y.grams) || 0)),
        width: Math.max(1.5, Math.min(20, Number(y.width) || 5)),
      }));
    }
  } catch {
    // fall through
  }
  return DEFAULT_YARNS.map((y) => ({ ...y }));
}

function readState() {
  const el = host();
  const f = form();
  const attr = (name, fallback) => {
    const v = el?.getAttribute(`data-lf-playground-field-${name}`);
    return v !== null && v !== undefined && v !== "" ? v : fallback;
  };

  const yarnsRaw = attr("yarns", document.getElementById("yarns-field")?.value || "");
  const yarns = parseYarns(yarnsRaw);
  const stripeMode = attr(
    "stripe-mode",
    f?.querySelector('input[name="stripe-mode"]:checked')?.value || "equal"
  );
  const stripeWidth = Math.max(
    2,
    Math.min(
      12,
      Number(attr("stripe-width", document.getElementById("stripe-width")?.value || "6")) || 6
    )
  );
  const sleeves = attr(
    "sleeves",
    f?.querySelector('input[name="sleeves"]:checked')?.value || "match"
  );
  const ribbing = attr(
    "ribbing",
    f?.querySelector('input[name="ribbing"]:checked')?.value || "continue"
  );
  const sizeKey = attr("size", document.getElementById("size-select")?.value || "M");
  const size = SIZES[sizeKey] || SIZES.M;

  return { yarns, stripeMode, stripeWidth, sleeves, ribbing, sizeKey: size.label, size };
}

function writeYarnsField(yarns) {
  const field = document.getElementById("yarns-field");
  if (!field) return;
  field.value = JSON.stringify(yarns);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

function computeStripeWidths(yarns, stripeMode, stripeWidth) {
  if (stripeMode === "equal") {
    return yarns.map(() => stripeWidth);
  }
  if (stripeMode === "custom") {
    return yarns.map((y) => Math.max(1.5, Math.min(20, y.width)));
  }
  // proportional to stash
  const weights = yarns.map((y) => Math.max(10, y.grams));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const totalCycle = stripeWidth * yarns.length;
  return weights.map((w) => Math.max(1.5, Math.round(((totalCycle * w) / totalWeight) * 10) / 10));
}

function buildBands(totalLen, cycle) {
  const bands = [];
  let cursor = 0;
  let step = 0;
  while (cursor < totalLen - 1e-6 && step < 200) {
    const item = cycle[step % cycle.length];
    const next = Math.min(totalLen, cursor + item.width);
    bands.push({ y0: cursor, y1: next, yarnIndex: item.yarnIndex });
    cursor = next;
    step++;
  }
  return bands;
}

function simulateJumper(state) {
  const { yarns, stripeMode, stripeWidth, sleeves, ribbing, size } = state;
  const widths = computeStripeWidths(yarns, stripeMode, stripeWidth);
  const baseCycle = yarns.map((_, idx) => ({ yarnIndex: idx, width: widths[idx] }));

  // Body bands (top-down: 0 = shoulder to bodyLen = bottom of hem)
  const bodyStockLen = size.bodyLen - HEM_H;
  let bodyBands;
  if (ribbing === "solid") {
    bodyBands = buildBands(bodyStockLen, baseCycle);
    bodyBands.push({ y0: bodyStockLen, y1: size.bodyLen, yarnIndex: 0, isRib: true });
  } else {
    bodyBands = buildBands(size.bodyLen, baseCycle);
  }

  // Sleeve bands (0 = shoulder to sleeveLen = bottom of cuff)
  let sleeveCycle;
  if (sleeves === "offset") {
    sleeveCycle = [...baseCycle.slice(2), ...baseCycle.slice(0, 2)];
  } else if (sleeves === "reverse") {
    sleeveCycle = [...baseCycle].reverse();
  } else if (sleeves === "solid") {
    sleeveCycle = [{ yarnIndex: 0, width: size.sleeveLen }];
  } else {
    sleeveCycle = baseCycle;
  }

  const sleeveStockLen = size.sleeveLen - CUFF_H;
  let sleeveBands;
  if (ribbing === "solid" && sleeves !== "solid") {
    sleeveBands = buildBands(sleeveStockLen, sleeveCycle);
    sleeveBands.push({ y0: sleeveStockLen, y1: size.sleeveLen, yarnIndex: 0, isRib: true });
  } else {
    sleeveBands = buildBands(size.sleeveLen, sleeveCycle);
  }

  // Track yarn consumption top-down: collar -> body -> sleeves (both)
  const remaining = yarns.map((y) => y.grams);
  const usedBody = yarns.map(() => 0);
  const usedSleeves = yarns.map(() => 0);

  function consume(yarnIndex, grams, bucket) {
    if (bucket === "body") usedBody[yarnIndex] += grams;
    else usedSleeves[yarnIndex] += grams;

    const avail = Math.max(0, remaining[yarnIndex]);
    let covered = 1;
    if (grams > 0) {
      if (avail >= grams) covered = 1;
      else if (avail <= 0) covered = 0;
      else covered = avail / grams;
    }
    remaining[yarnIndex] -= grams;
    return covered;
  }

  // Collar (always yarn 0)
  const collarGrams = 46 * COLLAR_H * RIB_G_PER_CM2;
  const collarCovered = consume(0, collarGrams, "body");

  // Body consumption
  const bodySim = bodyBands.map((b) => {
    let grams = 0;
    const stockStart = b.y0;
    const stockEnd = Math.min(b.y1, bodyStockLen);
    if (stockEnd > stockStart) {
      // Slight neckline cutout near top 6 cm
      const neckOverlap = Math.max(0, Math.min(stockEnd, 6) - stockStart);
      const regularH = stockEnd - stockStart - neckOverlap;
      const area = size.chest * (regularH + neckOverlap * 0.86);
      grams += area * STOCKINETTE_G_PER_CM2;
    }
    const ribStart = Math.max(b.y0, bodyStockLen);
    const ribEnd = b.y1;
    if (ribEnd > ribStart) {
      grams += size.chest * (ribEnd - ribStart) * RIB_G_PER_CM2;
    }
    const covered = consume(b.yarnIndex, grams, "body");
    return { ...b, grams, covered };
  });

  // Sleeves consumption (both sleeves together)
  const sleeveCirc = (s) => {
    const t = Math.max(0, Math.min(1, s / sleeveStockLen));
    return size.upperArm + (size.cuff - size.upperArm) * t;
  };

  const sleeveSim = sleeveBands.map((b) => {
    let grams = 0;
    const stockStart = b.y0;
    const stockEnd = Math.min(b.y1, sleeveStockLen);
    if (stockEnd > stockStart) {
      const avgC = (sleeveCirc(stockStart) + sleeveCirc(stockEnd)) / 2;
      grams += 2 * avgC * (stockEnd - stockStart) * STOCKINETTE_G_PER_CM2;
    }
    const ribStart = Math.max(b.y0, sleeveStockLen);
    const ribEnd = b.y1;
    if (ribEnd > ribStart) {
      grams += 2 * size.cuff * (ribEnd - ribStart) * RIB_G_PER_CM2;
    }
    const covered = consume(b.yarnIndex, grams, "sleeves");
    return { ...b, grams, covered };
  });

  const perYarn = yarns.map((y, idx) => {
    const bodyG = usedBody[idx];
    const sleevesG = usedSleeves[idx];
    const usedG = bodyG + sleevesG;
    const diffG = y.grams - usedG;
    return {
      ...y,
      index: idx,
      stripeWidthCm: widths[idx],
      bodyG,
      sleevesG,
      usedG,
      diffG,
      isShort: diffG < -0.5,
    };
  });

  const shortYarns = perYarn.filter((y) => y.isShort);
  const totalNeeded = perYarn.reduce((s, y) => s + y.usedG, 0);
  const totalStash = perYarn.reduce((s, y) => s + y.grams, 0);

  return {
    widths,
    collarCovered,
    bodySim,
    sleeveSim,
    perYarn,
    shortYarns,
    totalNeeded,
    totalStash,
  };
}

function escapeXml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderJumperSVG(state, sim) {
  const { yarns, size } = state;

  // ViewBox 460 x 355, centered at x = 230
  // Body vertical mapping: y=26 (shoulder) to y=332 (bottom of hem) => 306 px
  const bodyTop = 26;
  const bodyBottom = 332;
  const bodyPx = bodyBottom - bodyTop;
  const bodyScale = bodyPx / size.bodyLen;
  const hemY = bodyBottom - HEM_H * bodyScale;

  // Sleeve local coordinate system pivoted at exact left shoulder (129, 44), rotated +20 deg
  // Underarm (126, 132) maps to local (+27.3, +83.7)
  // Sleeve length maps from v=0 to v=238
  const sleevePx = 238;
  const sleeveScale = sleevePx / size.sleeveLen;
  const cuffY = sleevePx - CUFF_H * sleeveScale;

  const bodyStripesSvg = sim.bodySim
    .map((b, i) => {
      const y = bodyTop + b.y0 * bodyScale;
      const h = (b.y1 - b.y0) * bodyScale + 0.5;
      const color = yarns[b.yarnIndex].color;
      const name = escapeXml(yarns[b.yarnIndex].name);
      let hatch = "";
      if (b.covered < 0.999) {
        const hy = y + h * b.covered;
        const hh = h * (1 - b.covered);
        hatch = `<rect x="118" y="${hy.toFixed(1)}" width="224" height="${hh.toFixed(1)}" fill="url(#shortage-hatch)"/>`;
      }
      return `<g data-stripe="body-${i}" data-yarn="${name}"><rect x="118" y="${y.toFixed(1)}" width="224" height="${h.toFixed(1)}" fill="${color}"/>${hatch}</g>`;
    })
    .join("");

  function sleeveStripesSvg(side) {
    return sim.sleeveSim
      .map((b, i) => {
        const y = b.y0 * sleeveScale;
        const h = (b.y1 - b.y0) * sleeveScale + 0.5;
        const color = yarns[b.yarnIndex].color;
        const name = escapeXml(yarns[b.yarnIndex].name);
        let hatch = "";
        if (b.covered < 0.999) {
          const hy = y + h * b.covered;
          const hh = h * (1 - b.covered);
          hatch = `<rect x="-56" y="${hy.toFixed(1)}" width="112" height="${hh.toFixed(1)}" fill="url(#shortage-hatch)"/>`;
        }
        return `<g data-stripe="sleeve-${side}-${i}" data-yarn="${name}"><rect x="-56" y="${y.toFixed(1)}" width="112" height="${h.toFixed(1)}" fill="${color}"/>${hatch}</g>`;
      })
      .join("");
  }

  // Ribbing tick marks for hem
  let hemTicks = "";
  for (let x = 138; x <= 322; x += 6) {
    hemTicks += `<line x1="${x}" y1="${hemY.toFixed(1)}" x2="${x}" y2="${bodyBottom}"/>`;
  }

  // Ribbing tick marks for cuff (sleeve local coords, cuff x spans -32..16)
  let cuffTicks = "";
  for (let x = -28; x <= 12; x += 5.5) {
    cuffTicks += `<line x1="${x.toFixed(1)}" y1="${cuffY.toFixed(1)}" x2="${x.toFixed(1)}" y2="${sleevePx}"/>`;
  }

  // Collar rib ticks
  let collarTicks = "";
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const x = 188 + t * 84;
    const dip = Math.sin(t * Math.PI) * 18;
    const y1 = 22 + dip;
    const y2 = 35 + dip;
    collarTicks += `<line x1="${x.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
  }

  const collarColor = yarns[0].color;
  const collarHatch =
    sim.collarCovered < 0.999
      ? `<path d="M 184 23 Q 230 48 276 23 L 271 37 Q 230 61 189 37 Z" fill="url(#shortage-hatch)"/>`
      : "";

  // Body silhouette centered at x=230
  const bodyPath =
    "M 186 24 Q 230 52 274 24 L 331 44 L 334 132 L 326 332 Q 230 339 134 332 L 126 132 L 129 44 Z";

  // Seamless sleeve path in local coordinates pivoted at (129, 44) rotated +20 deg:
  // Starts at shoulder (0,0), curves smoothly over upper arm to (-41, 44), tapers to cuff (-32, 238) -> (16, 238),
  // meets exact underarm at (27.3, 83.7), and tucks cleanly under body shoulder back to (12, -2)
  const sleeveLocalPath =
    "M 0 0 C -18 4 -34 18 -40 46 L -32 238 Q -8 243 16 238 L 27.3 83.7 L 14 -2 Z";

  return `
<svg viewBox="0 0 460 355" role="img" aria-label="Striped knitted jumper preview, size ${size.label}">
  <defs>
    <pattern id="knit-texture" width="8" height="8" patternUnits="userSpaceOnUse">
      <path d="M 1 2 L 4 6 L 7 2" fill="none" stroke="rgba(0,0,0,0.085)" stroke-width="0.9"/>
      <path d="M 1 6 L 4 10 L 7 6" fill="none" stroke="rgba(255,255,255,0.07)" stroke-width="0.8"/>
    </pattern>

    <pattern id="shortage-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
      <rect width="9" height="9" fill="rgba(166, 52, 24, 0.22)"/>
      <line x1="0" y1="0" x2="0" y2="9" stroke="#ffffff" stroke-width="2.6" opacity="0.82"/>
      <line x1="4.5" y1="0" x2="4.5" y2="9" stroke="#a63418" stroke-width="2.2" opacity="0.92"/>
    </pattern>

    <filter id="garment-shadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#24201c" flood-opacity="0.11"/>
    </filter>

    <clipPath id="clip-body">
      <path d="${bodyPath}"/>
    </clipPath>

    <clipPath id="clip-sleeve-local">
      <path d="${sleeveLocalPath}"/>
    </clipPath>

    <clipPath id="clip-collar">
      <path d="M 183 22 Q 230 47 277 22 L 273 37 Q 230 62 187 37 Z"/>
    </clipPath>
  </defs>

  <g filter="url(#garment-shadow)">
    <!-- Back of neck interior -->
    <path id="jumper-neck-inside" class="jumper-neck-inside" d="M 187 23 Q 230 12 273 23 Q 230 48 187 23 Z"/>

    <!-- Left sleeve -->
    <g id="jumper-sleeve-left" transform="translate(129, 44) rotate(20)">
      <g clip-path="url(#clip-sleeve-local)">
        ${sleeveStripesSvg("left")}
        <rect x="-56" y="-10" width="112" height="260" fill="url(#knit-texture)"/>
        <g class="jumper-rib-lines">${cuffTicks}</g>
        <line x1="-34" y1="${cuffY.toFixed(1)}" x2="18" y2="${cuffY.toFixed(1)}" class="jumper-seam"/>
      </g>
      <path d="M 0 0 C -18 4 -34 18 -40 46 L -32 238 Q -8 243 16 238 L 27.3 83.7" class="jumper-outline"/>
    </g>

    <!-- Right sleeve (exact horizontal mirror across x=230) -->
    <g id="jumper-sleeve-right" transform="translate(460, 0) scale(-1, 1) translate(129, 44) rotate(20)">
      <g clip-path="url(#clip-sleeve-local)">
        ${sleeveStripesSvg("right")}
        <rect x="-56" y="-10" width="112" height="260" fill="url(#knit-texture)"/>
        <g class="jumper-rib-lines">${cuffTicks}</g>
        <line x1="-34" y1="${cuffY.toFixed(1)}" x2="18" y2="${cuffY.toFixed(1)}" class="jumper-seam"/>
      </g>
      <path d="M 0 0 C -18 4 -34 18 -40 46 L -32 238 Q -8 243 16 238 L 27.3 83.7" class="jumper-outline"/>
    </g>

    <!-- Body -->
    <g id="jumper-body">
      <g clip-path="url(#clip-body)">
        ${bodyStripesSvg}
        <rect x="118" y="18" width="224" height="325" fill="url(#knit-texture)"/>
        <g id="jumper-hem" class="jumper-rib-lines">${hemTicks}</g>
        <line x1="128" y1="${hemY.toFixed(1)}" x2="332" y2="${hemY.toFixed(1)}" class="jumper-seam"/>
      </g>
      <path d="${bodyPath}" class="jumper-outline"/>
    </g>

    <!-- Armhole seam lines -->
    <path d="M 129 44 Q 134 88 126 132" class="jumper-seam"/>
    <path d="M 331 44 Q 326 88 334 132" class="jumper-seam"/>

    <!-- Ribbed crew-neck collar -->
    <g id="jumper-collar">
      <g clip-path="url(#clip-collar)">
        <rect x="180" y="16" width="100" height="50" fill="${collarColor}"/>
        ${collarHatch}
        <g class="jumper-rib-lines">${collarTicks}</g>
      </g>
      <path d="M 183 22 Q 230 47 277 22 L 273 37 Q 230 62 187 37 Z" class="jumper-outline"/>
    </g>
  </g>
</svg>`;
}

function syncYarnList(state, sim) {
  const list = document.getElementById("yarn-list");
  if (!list) return;
  list.dataset.mode = state.stripeMode;

  const existingRows = list.querySelectorAll(".yarn-row");
  if (existingRows.length !== state.yarns.length) {
    list.innerHTML = state.yarns
      .map(
        (y, idx) => `
      <div class="yarn-row" id="yarn-row-${idx}" data-index="${idx}" role="listitem">
        <span class="yarn-rank">${idx + 1}</span>
        <input type="color" class="yarn-color-input" data-field="color" value="${y.color}" aria-label="Color for yarn ${idx + 1}">
        <input type="text" class="yarn-name-input" data-field="name" value="${escapeXml(y.name)}" aria-label="Name for yarn ${idx + 1}">
        <span class="yarn-num-group">
          <input type="number" class="yarn-grams-input" data-field="grams" min="0" max="2000" step="5" value="${y.grams}" aria-label="Grams available for yarn ${idx + 1}">
          <span class="unit-label">g</span>
        </span>
        <span class="yarn-num-group yarn-custom-width">
          <input type="number" class="yarn-width-input" data-field="width" min="1.5" max="20" step="0.5" value="${y.width}" aria-label="Stripe width in cm for yarn ${idx + 1}">
          <span class="unit-label">cm</span>
        </span>
        <span class="move-btns">
          <button type="button" class="move-btn" data-move="-1" ${idx === 0 ? "disabled" : ""} aria-label="Move ${escapeXml(y.name)} up">↑</button>
          <button type="button" class="move-btn" data-move="1" ${idx === state.yarns.length - 1 ? "disabled" : ""} aria-label="Move ${escapeXml(y.name)} down">↓</button>
        </span>
      </div>`
      )
      .join("");
  } else {
    state.yarns.forEach((y, idx) => {
      const row = existingRows[idx];
      const info = sim.perYarn[idx];
      row.dataset.short = String(info.isShort);

      const colorIn = row.querySelector('[data-field="color"]');
      if (colorIn && document.activeElement !== colorIn && colorIn.value !== y.color) {
        colorIn.value = y.color;
      }
      const nameIn = row.querySelector('[data-field="name"]');
      if (nameIn && document.activeElement !== nameIn && nameIn.value !== y.name) {
        nameIn.value = y.name;
      }
      const gramsIn = row.querySelector('[data-field="grams"]');
      if (gramsIn && document.activeElement !== gramsIn && Number(gramsIn.value) !== y.grams) {
        gramsIn.value = String(y.grams);
      }
      const widthIn = row.querySelector('[data-field="width"]');
      if (widthIn && document.activeElement !== widthIn && Number(widthIn.value) !== y.width) {
        widthIn.value = String(y.width);
      }
      const upBtn = row.querySelector('[data-move="-1"]');
      const downBtn = row.querySelector('[data-move="1"]');
      if (upBtn) upBtn.setAttribute("aria-label", `Move ${y.name} up`);
      if (downBtn) downBtn.setAttribute("aria-label", `Move ${y.name} down`);
    });
  }

  // Mark short rows on initial creation too
  list.querySelectorAll(".yarn-row").forEach((row, idx) => {
    row.dataset.short = String(sim.perYarn[idx].isShort);
  });

  const stashEl = document.getElementById("stash-total");
  if (stashEl) stashEl.textContent = `${Math.round(sim.totalStash)} g`;
}

function renderBudget(state, sim) {
  const verdictEl = document.getElementById("budget-verdict");
  const headerStatus = document.getElementById("header-status");
  const shortageLegend = document.getElementById("shortage-legend");
  const meterList = document.getElementById("meter-list");

  const hasShortage = sim.shortYarns.length > 0;

  if (shortageLegend) {
    shortageLegend.hidden = !hasShortage;
  }

  if (hasShortage) {
    const names = sim.shortYarns
      .map((y) => `${y.name} (−${Math.ceil(Math.abs(y.diffG))} g)`)
      .join(", ");
    if (verdictEl) {
      verdictEl.dataset.state = "short";
      verdictEl.textContent =
        sim.shortYarns.length === 1
          ? `Runs out of ${names}. Narrow its stripe, move it, or switch to “By stash”.`
          : `Runs out of ${sim.shortYarns.length} yarns: ${names}.`;
    }
    if (headerStatus) {
      headerStatus.dataset.state = "short";
      headerStatus.textContent =
        sim.shortYarns.length === 1
          ? `${sim.shortYarns[0].name} short by ${Math.ceil(Math.abs(sim.shortYarns[0].diffG))} g`
          : `${sim.shortYarns.length} yarns run out`;
    }
  } else {
    const tightest = [...sim.perYarn].sort((a, b) => a.diffG - b.diffG)[0];
    if (verdictEl) {
      verdictEl.dataset.state = "ok";
      verdictEl.textContent = `All 5 yarns fit with ${Math.floor(sim.totalStash - sim.totalNeeded)} g total spare. Tightest ball: ${tightest.name} (+${Math.floor(tightest.diffG)} g).`;
    }
    if (headerStatus) {
      headerStatus.dataset.state = "ok";
      headerStatus.textContent = `All 5 yarns fit · ${Math.round(sim.totalNeeded)} g needed`;
    }
  }

  if (meterList) {
    meterList.innerHTML = sim.perYarn
      .map((y) => {
        const usedR = Math.round(y.usedG);
        const availR = Math.round(y.grams);
        const maxScale = Math.max(availR, usedR, 1);
        const capPct = (availR / maxScale) * 100;
        const usedPct = Math.min(100, (usedR / maxScale) * 100);
        const overPct = y.isShort ? Math.max(0, 100 - capPct) : 0;
        const deltaText = y.isShort
          ? `Short ${Math.ceil(Math.abs(y.diffG))} g`
          : `+${Math.floor(y.diffG)} g spare`;
        const rows = Math.round(y.stripeWidthCm * ROWS_PER_CM);

        return `
        <div class="meter-item" id="meter-yarn-${y.index}">
          <div class="meter-top">
            <span class="meter-name">
              <span class="meter-dot" style="background:${y.color}"></span>
              <span>${y.index + 1}. ${escapeXml(y.name)}</span>
            </span>
            <span class="meter-nums">
              <strong data-short="${y.isShort}">${usedR} g</strong> / ${availR} g
            </span>
          </div>
          <div class="meter-track" aria-hidden="true">
            <div class="meter-fill" style="width:${(y.isShort ? capPct : usedPct).toFixed(1)}%; background:${y.color}"></div>
            ${y.isShort ? `<div class="meter-overflow" style="width:${overPct.toFixed(1)}%"></div><div class="meter-cap-line" style="left:${capPct.toFixed(1)}%"></div>` : ""}
          </div>
          <div class="meter-sub">
            <span class="meter-sub-detail">${y.stripeWidthCm.toFixed(1).replace(/\.0$/, "")} cm (${rows}r) · ${Math.round(y.bodyG)}g body, ${Math.round(y.sleevesG)}g sleeves</span>
            <span class="meter-delta" data-short="${y.isShort}" data-ok="${!y.isShort}">${deltaText}</span>
          </div>
        </div>`;
      })
      .join("");
  }

  const neededEl = document.getElementById("total-needed");
  const stashEl = document.getElementById("total-stash");
  const marginEl = document.getElementById("total-margin");
  if (neededEl) neededEl.textContent = `${Math.round(sim.totalNeeded)} g`;
  if (stashEl) stashEl.textContent = `${Math.round(sim.totalStash)} g`;
  if (marginEl) {
    const net = Math.round(sim.totalStash - sim.totalNeeded);
    marginEl.textContent = net >= 0 ? `+${net} g` : `−${Math.abs(net)} g`;
  }
}

function updateControlsUI(state, sim) {
  const sliderWrap = document.getElementById("width-slider-wrap");
  const sliderTitle = document.getElementById("width-slider-title");
  const cmOut = document.getElementById("width-cm-out");
  const rowsOut = document.getElementById("width-rows-out");
  const modeNote = document.getElementById("stripe-mode-note");
  const kicker = document.getElementById("preview-kicker");
  const caption = document.getElementById("jumper-caption");
  const summaryOut = document.getElementById("design-summary");

  if (cmOut) cmOut.textContent = String(state.stripeWidth);
  if (rowsOut) rowsOut.textContent = `${Math.round(state.stripeWidth * ROWS_PER_CM)} rows`;

  if (sliderWrap) {
    sliderWrap.dataset.disabled = String(state.stripeMode === "custom");
  }

  if (sliderTitle && modeNote) {
    if (state.stripeMode === "equal") {
      sliderTitle.textContent = "Each stripe";
      modeNote.textContent = "Every color repeats at the same height across the jumper.";
    } else if (state.stripeMode === "proportional") {
      sliderTitle.textContent = "Average stripe";
      modeNote.textContent = "Each stripe scales to how many grams of that yarn you have.";
    } else {
      sliderTitle.textContent = "Average stripe";
      modeNote.textContent = "Edit each color’s own stripe width (cm) in the yarn list above.";
    }
  }

  const sleeveLabels = {
    match: "sleeves match body",
    offset: "sleeves offset by 2 colors",
    reverse: "sleeves in reverse order",
    solid: `solid ${state.yarns[0].name} sleeves`,
  };
  const ribLabel =
    state.ribbing === "solid" ? `solid ${state.yarns[0].name} ribbing` : "striped ribbing";

  if (kicker) {
    kicker.textContent = `Size ${state.sizeKey} · DK gauge (22 sts × 28 rows / 10 cm)`;
  }

  const dimChest = document.getElementById("dim-chest");
  const dimBody = document.getElementById("dim-body");
  const dimSleeve = document.getElementById("dim-sleeve");
  if (dimChest) dimChest.textContent = `Chest ${state.size.chest} cm (${state.size.chest / 2} cm flat)`;
  if (dimBody) dimBody.textContent = `Body ${state.size.bodyLen} cm`;
  if (dimSleeve) dimSleeve.textContent = `Sleeve ${state.size.sleeveLen} cm`;

  const orderStr = state.yarns.map((y) => y.name).join(" → ");
  if (caption) {
    caption.textContent = `Order: ${orderStr} · ${sleeveLabels[state.sleeves]}, ${ribLabel}.`;
  }

  if (summaryOut) {
    const yarnSummary = sim.perYarn
      .map(
        (y) =>
          `${y.index + 1}. ${y.name} (${y.color}, ${y.grams}g on hand, ${y.stripeWidthCm}cm stripe, needs ${Math.round(y.usedG)}g${y.isShort ? `, SHORT ${Math.ceil(Math.abs(y.diffG))}g` : ""})`
      )
      .join("; ");
    summaryOut.textContent = `Size ${state.sizeKey}, ${state.stripeMode} stripes (${state.stripeWidth}cm base), ${sleeveLabels[state.sleeves]}, ${ribLabel}. Total ${Math.round(sim.totalNeeded)}g / ${Math.round(sim.totalStash)}g. Yarns: ${yarnSummary}`;
  }
}

function draw() {
  if (!host()) return;
  const state = readState();
  const sim = simulateJumper(state);

  syncYarnList(state, sim);
  updateControlsUI(state, sim);
  renderBudget(state, sim);

  const svgWrap = document.getElementById("jumper-svg-wrap");
  if (svgWrap) {
    svgWrap.innerHTML = renderJumperSVG(state, sim);
  }
}

// Event delegation on body so listeners survive in-place revisions
document.body.addEventListener("input", (event) => {
  const row = event.target.closest?.("#yarn-list .yarn-row");
  if (!row) return;
  const idx = Number(row.dataset.index);
  const field = event.target.dataset.field;
  if (!field || Number.isNaN(idx)) return;

  const yarns = parseYarns(document.getElementById("yarns-field")?.value);
  if (!yarns[idx]) return;

  if (field === "color") {
    yarns[idx].color = event.target.value;
  } else if (field === "name") {
    yarns[idx].name = event.target.value;
  } else if (field === "grams") {
    const n = Number(event.target.value);
    yarns[idx].grams = Number.isFinite(n) ? Math.max(0, Math.min(2000, n)) : 0;
  } else if (field === "width") {
    const n = Number(event.target.value);
    yarns[idx].width = Number.isFinite(n) ? Math.max(1.5, Math.min(20, n)) : 5;
  }
  writeYarnsField(yarns);
});

document.body.addEventListener("click", (event) => {
  const btn = event.target.closest?.("#yarn-list .move-btn");
  if (!btn || btn.disabled) return;
  const row = btn.closest(".yarn-row");
  if (!row) return;

  const idx = Number(row.dataset.index);
  const dir = Number(btn.dataset.move);
  const nextIdx = idx + dir;

  const yarns = parseYarns(document.getElementById("yarns-field")?.value);
  if (nextIdx < 0 || nextIdx >= yarns.length) return;

  const [moved] = yarns.splice(idx, 1);
  yarns.splice(nextIdx, 0, moved);
  writeYarnsField(yarns);

  // Keep keyboard focus on the moved yarn's matching direction button (or opposite if at end)
  const targetRow = document.getElementById(`yarn-row-${nextIdx}`);
  const preferred = targetRow?.querySelector(`[data-move="${dir}"]`);
  const fallback = targetRow?.querySelector(`[data-move="${-dir}"]`);
  const focusTarget = preferred && !preferred.disabled ? preferred : fallback;
  focusTarget?.focus({ preventScroll: true });
});

const observer = new MutationObserver(draw);

document.addEventListener("lf-page-interface", () => {
  const el = host();
  if (el) {
    observer.observe(el, { attributes: true });
  }
  draw();
});
