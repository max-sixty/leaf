import { highlightCode } from "/runtime/leaf.js";

const OUTAGE_MS = 20_000;
const SVG_NS = "http://www.w3.org/2000/svg";

// Deterministic PRNG (Mulberry32) so jitter draws are reproducible and commentable.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmtSec(ms, digits = 2) {
  return `${(ms / 1000).toFixed(digits)}s`;
}

function fmtMsOrSec(ms) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms % 1000 === 0 ? 1 : 2)} s`;
}

function computeBackoff(policy, retryIndex, prevDelayMs, rand) {
  const raw = Math.min(60_000, policy.baseDelayMs * Math.pow(policy.multiplier, retryIndex - 1));
  switch (policy.jitter) {
    case "none":
      return raw;
    case "equal":
      return raw / 2 + rand() * (raw / 2);
    case "decorrelated": {
      const cap = Math.min(60_000, Math.max(policy.baseDelayMs, policy.deadlineMs));
      const high = Math.max(policy.baseDelayMs, prevDelayMs * 3);
      return Math.min(cap, policy.baseDelayMs + rand() * (high - policy.baseDelayMs));
    }
    case "full":
    default:
      return rand() * raw;
  }
}

function simulateRequest(policy, arrivalMs, callMs, seed) {
  const rand = mulberry32(seed);
  const deadlineAt = arrivalMs + policy.deadlineMs;
  const attempts = [];
  let now = arrivalMs;
  let prevDelayMs = policy.baseDelayMs;
  let outcome = "failed_retries";
  let skippedBackoffMs = null;

  for (let i = 0; i <= policy.retryCount; i++) {
    let backoffMs = 0;
    if (i > 0) {
      backoffMs = computeBackoff(policy, i, prevDelayMs, rand);
      prevDelayMs = backoffMs;
      if (now + backoffMs >= deadlineAt) {
        outcome = "failed_deadline";
        skippedBackoffMs = backoffMs;
        break;
      }
      now += backoffMs;
    }

    const start = now;
    const rawEnd = start + callMs;
    const inOutage = start < OUTAGE_MS;

    if (rawEnd > deadlineAt) {
      attempts.push({
        index: i + 1,
        backoffMs,
        start,
        end: deadlineAt,
        status: "aborted",
        waitSoFar: deadlineAt - arrivalMs,
      });
      now = deadlineAt;
      outcome = "failed_deadline";
      break;
    }

    if (!inOutage) {
      attempts.push({
        index: i + 1,
        backoffMs,
        start,
        end: rawEnd,
        status: "ok",
        waitSoFar: rawEnd - arrivalMs,
      });
      now = rawEnd;
      outcome = "succeeded";
      break;
    }

    attempts.push({
      index: i + 1,
      backoffMs,
      start,
      end: rawEnd,
      status: "fail",
      waitSoFar: rawEnd - arrivalMs,
    });
    now = rawEnd;
  }

  return {
    arrivalMs,
    deadlineAt,
    finishMs: now,
    waitMs: now - arrivalMs,
    outcome,
    attempts,
    skippedBackoffMs,
  };
}

function runMonteCarlo(policy, arrivalMs, callMs, trials = 200) {
  let succeeded = 0;
  let totalCalls = 0;
  const waits = [];
  for (let t = 0; t < trials; t++) {
    const res = simulateRequest(policy, arrivalMs, callMs, 1000 + t * 7919);
    if (res.outcome === "succeeded") succeeded++;
    totalCalls += res.attempts.length;
    waits.push(res.waitMs);
  }
  waits.sort((a, b) => a - b);
  const p50 = waits[Math.floor(waits.length * 0.5)] ?? 0;
  const p95 = waits[Math.floor(waits.length * 0.95)] ?? 0;
  return {
    successRate: succeeded / trials,
    avgCalls: totalCalls / trials,
    p50WaitMs: p50,
    p95WaitMs: p95,
  };
}

function readState() {
  const host = document.getElementById("policy-playground");
  const getNum = (id, attr, fallback) => {
    const el = document.getElementById(id);
    if (el && el.value !== "") return Number(el.value);
    const a = host?.getAttribute(`data-lf-playground-field-${attr}`);
    return a !== null && a !== "" ? Number(a) : fallback;
  };
  const getJitter = () => {
    const checked = host?.querySelector('input[name="jitter"]:checked');
    if (checked) return checked.value;
    return host?.getAttribute("data-lf-playground-field-jitter") || "full";
  };

  return {
    policy: {
      retryCount: getNum("retry_count", "retry_count", 6),
      baseDelayMs: getNum("base_delay_ms", "base_delay_ms", 600),
      multiplier: getNum("multiplier", "multiplier", 2),
      jitter: getJitter(),
      deadlineMs: getNum("deadline_s", "deadline_s", 25) * 1000,
    },
    scene: {
      arrivalMs: getNum("arrival_s", "arrival_s", 0) * 1000,
      callMs: getNum("call_ms", "call_ms", 400),
      seed: getNum("seed", "seed", 1),
    },
  };
}

function svgEl(tag, attrs = {}, text = null) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  if (text !== null) el.textContent = text;
  return el;
}

function drawTimeline(primary, herd, policy, scene) {
  const host = document.getElementById("timeline-canvas");
  if (!host) return;

  // Keep the time axis steady at 30s for typical deadlines so switching jitter doesn't rescale the outage band.
  const neededMs = Math.max(primary.deadlineAt + 2_000, primary.finishMs + 2_000);
  const maxMs = neededMs <= 30_000 ? 30_000 : neededMs <= 45_000 ? 45_000 : 60_000;

  const width = 820;
  const padL = 122;
  const padR = 84;
  const plotW = width - padL - padR;

  const axisTop = 28;
  const primaryY = 52;
  const primaryH = 60;
  const herdTop = 136;
  const herdRowH = 22;
  const herdGap = 6;
  const histTop = herdTop + herd.length * (herdRowH + herdGap) + 22;
  const histH = 44;
  const height = histTop + histH + 18;

  const xOf = (ms) => padL + (Math.min(ms, maxMs) / maxMs) * plotW;

  const svg = svgEl("svg", {
    id: "retry-timeline-svg",
    class: "sim-svg",
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": "Retry calls timeline through a 20-second payments API outage",
  });

  // 20s Outage band
  const outageW = xOf(OUTAGE_MS) - xOf(0);
  svg.appendChild(
    svgEl("rect", {
      id: "outage-band",
      x: xOf(0),
      y: axisTop,
      width: outageW,
      height: histTop + histH - axisTop,
      fill: "var(--sim-outage-bg)",
    })
  );

  // Gridlines
  const stepMs = maxMs <= 30_000 ? 5_000 : 10_000;
  for (let t = 0; t <= maxMs; t += stepMs) {
    const x = xOf(t);
    svg.appendChild(
      svgEl("line", {
        x1: x,
        y1: axisTop,
        x2: x,
        y2: histTop + histH,
        stroke: "var(--sim-grid)",
        "stroke-width": 1,
      })
    );
    svg.appendChild(
      svgEl(
        "text",
        {
          x,
          y: axisTop - 8,
          "text-anchor": "middle",
          class: "sim-axis-label",
        },
        `${t / 1000}s`
      )
    );
  }

  // Outage recovery line at 20s
  svg.appendChild(
    svgEl("line", {
      id: "outage-recovery-line",
      x1: xOf(OUTAGE_MS),
      y1: axisTop,
      x2: xOf(OUTAGE_MS),
      y2: histTop + histH,
      stroke: "var(--sim-outage-stroke)",
      "stroke-width": 1.5,
      "stroke-dasharray": "4 3",
    })
  );
  svg.appendChild(
    svgEl(
      "text",
      {
        x: xOf(0) + 6,
        y: axisTop + 15,
        class: "sim-band-label",
        fill: "var(--lf-danger)",
      },
      "20s Payments API Outage (503)"
    )
  );
  svg.appendChild(
    svgEl(
      "text",
      {
        x: xOf(OUTAGE_MS) + 6,
        y: axisTop + 15,
        class: "sim-band-label",
        fill: "var(--lf-ok)",
      },
      "API recovers"
    )
  );

  // Deadline vertical marker
  if (primary.deadlineAt <= maxMs) {
    const dx = xOf(primary.deadlineAt);
    svg.appendChild(
      svgEl("line", {
        id: "deadline-line",
        x1: dx,
        y1: primaryY - 4,
        x2: dx,
        y2: histTop + histH,
        stroke: "var(--lf-warn)",
        "stroke-width": 1.5,
        "stroke-dasharray": "3 3",
      })
    );
    svg.appendChild(
      svgEl(
        "text",
        {
          x: Math.min(dx + 5, width - padR - 86),
          y: primaryY + primaryH + 14,
          class: "sim-axis-label",
          fill: "var(--lf-warn)",
        },
        `Deadline ${fmtSec(primary.deadlineAt, 0)}`
      )
    );
  }

  // Lane 1: Primary Customer Request
  svg.appendChild(
    svgEl("text", { x: 6, y: primaryY + 19, class: "sim-lane-label" }, "Customer #1")
  );
  svg.appendChild(
    svgEl(
      "text",
      { x: 6, y: primaryY + 35, class: "sim-lane-sub" },
      `Arrives at +${fmtSec(scene.arrivalMs, 0)}`
    )
  );

  // Customer wait span background bar
  const waitX1 = xOf(primary.arrivalMs);
  const waitX2 = Math.max(waitX1 + 4, xOf(primary.finishMs));
  svg.appendChild(
    svgEl("rect", {
      id: "customer-wait-span",
      x: waitX1,
      y: primaryY + 38,
      width: waitX2 - waitX1,
      height: 15,
      rx: 3,
      fill: "var(--sim-wait-bar)",
      stroke: "var(--sim-wait-stroke)",
      "stroke-width": 1,
    })
  );
  svg.appendChild(
    svgEl(
      "text",
      {
        x: Math.min(waitX1 + 5, width - padR - 92),
        y: primaryY + 49.5,
        class: "sim-delay-label",
      },
      `Waits ${fmtSec(primary.waitMs, 2)}`
    )
  );

  // Backoff connectors & Attempt blocks for primary customer
  const callY = primaryY + 8;
  const callH = 22;
  for (let i = 0; i < primary.attempts.length; i++) {
    const a = primary.attempts[i];
    if (i > 0) {
      const prev = primary.attempts[i - 1];
      const bx1 = xOf(prev.end);
      const bx2 = xOf(a.start);
      svg.appendChild(
        svgEl("line", {
          id: `backoff-connector-${a.index}`,
          x1: bx1,
          y1: callY + callH / 2,
          x2: bx2,
          y2: callY + callH / 2,
          stroke: "var(--sim-backoff)",
          "stroke-width": 2,
        })
      );
      if (bx2 - bx1 >= 34) {
        svg.appendChild(
          svgEl(
            "text",
            {
              x: (bx1 + bx2) / 2,
              y: callY + 6,
              "text-anchor": "middle",
              class: "sim-delay-label",
            },
            fmtSec(a.backoffMs, 1)
          )
        );
      }
    }

    const cx = xOf(a.start);
    const cw = Math.max(5, xOf(a.end) - cx);
    const fill =
      a.status === "ok"
        ? "var(--lf-ok)"
        : a.status === "aborted"
        ? "var(--lf-warn)"
        : "var(--lf-danger)";

    const rect = svgEl("rect", {
      id: `call-attempt-${a.index}`,
      x: cx,
      y: callY,
      width: cw,
      height: callH,
      rx: 3,
      fill,
    });
    rect.appendChild(
      svgEl(
        "title",
        {},
        `Attempt #${a.index}: ${fmtSec(a.start)}–${fmtSec(a.end)} (${
          a.status === "ok"
            ? "200 OK"
            : a.status === "aborted"
            ? "Aborted at deadline"
            : "503 Failed"
        })`
      )
    );
    svg.appendChild(rect);
  }

  // Right-side outcome label for primary customer
  const primaryOk = primary.outcome === "succeeded";
  svg.appendChild(
    svgEl(
      "text",
      {
        id: "primary-outcome-label",
        x: width - padR + 8,
        y: primaryY + 23,
        class: "sim-outcome-text",
        fill: primaryOk ? "var(--lf-ok)" : "var(--lf-danger)",
      },
      `${primaryOk ? "✓" : "✕"} ${fmtSec(primary.waitMs, 1)}`
    )
  );

  // Herd section label
  svg.appendChild(
    svgEl(
      "text",
      { x: 6, y: herdTop - 8, class: "sim-lane-sub" },
      "5 concurrent callers (same arrival)"
    )
  );

  // Lanes 2..6: Concurrent callers showing jitter spread
  herd.forEach((h, idx) => {
    const y = herdTop + idx * (herdRowH + herdGap);
    svg.appendChild(
      svgEl("text", { x: 6, y: y + 15, class: "sim-lane-sub" }, `Caller #${idx + 2}`)
    );
    svg.appendChild(
      svgEl("line", {
        x1: padL,
        y1: y + herdRowH / 2,
        x2: width - padR,
        y2: y + herdRowH / 2,
        stroke: "var(--sim-grid)",
        "stroke-width": 1,
      })
    );

    h.attempts.forEach((a) => {
      const cx = xOf(a.start);
      const cw = Math.max(4, xOf(a.end) - cx);
      const fill =
        a.status === "ok"
          ? "var(--lf-ok)"
          : a.status === "aborted"
          ? "var(--lf-warn)"
          : "var(--lf-danger)";
      svg.appendChild(
        svgEl("rect", {
          id: `herd-lane-${idx + 2}-call-${a.index}`,
          x: cx,
          y: y + 4,
          width: cw,
          height: herdRowH - 8,
          rx: 2,
          fill,
          opacity: 0.88,
        })
      );
    });

    const ok = h.outcome === "succeeded";
    svg.appendChild(
      svgEl(
        "text",
        {
          x: width - padR + 8,
          y: y + 15,
          class: "sim-outcome-text",
          fill: ok ? "var(--lf-ok)" : "var(--lf-danger)",
        },
        `${ok ? "✓" : "✕"} ${fmtSec(h.waitMs, 1)}`
      )
    );
  });

  // Bottom sub-band: 100-caller burst density (calls per second)
  svg.appendChild(
    svgEl("text", { x: 6, y: histTop + 15, class: "sim-lane-label" }, "API burst load")
  );
  svg.appendChild(
    svgEl("text", { x: 6, y: histTop + 31, class: "sim-lane-sub" }, "100 callers / 1s")
  );

  const numBins = Math.ceil(maxMs / 1000);
  const bins = new Array(numBins).fill(0);
  for (let c = 0; c < 100; c++) {
    const sim = simulateRequest(policy, scene.arrivalMs, scene.callMs, 5000 + c * 104729);
    for (const a of sim.attempts) {
      const bin = Math.floor(a.start / 1000);
      if (bin >= 0 && bin < numBins) bins[bin]++;
    }
  }
  const maxBin = Math.max(10, ...bins);
  const binW = plotW / numBins;

  for (let b = 0; b < numBins; b++) {
    if (bins[b] === 0) continue;
    const bh = Math.max(2, (bins[b] / maxBin) * (histH - 4));
    const bx = padL + b * binW + 1;
    const by = histTop + histH - bh;
    const bar = svgEl("rect", {
      id: `load-bin-${b}`,
      x: bx,
      y: by,
      width: Math.max(2, binW - 2),
      height: bh,
      rx: 1.5,
      fill: b < 20 ? "var(--lf-danger)" : "var(--lf-ok)",
      opacity: 0.55,
    });
    bar.appendChild(svgEl("title", {}, `${b}s–${b + 1}s: ${bins[b]} calls from 100 callers`));
    svg.appendChild(bar);
  }

  svg.appendChild(
    svgEl(
      "text",
      {
        x: width - padR + 8,
        y: histTop + 23,
        class: "sim-outcome-text",
        fill: "var(--sim-muted)",
      },
      `Peak ${maxBin}/s`
    )
  );

  host.replaceChildren(svg);
}

function drawAttemptTable(primary) {
  const tbody = document.getElementById("attempt-tbody");
  if (!tbody) return;
  const rows = [];

  for (const a of primary.attempts) {
    const tr = document.createElement("tr");
    tr.id = `attempt-row-${a.index}`;

    const statusLabel =
      a.status === "ok"
        ? "200 OK"
        : a.status === "aborted"
        ? "Deadline abort"
        : "503 Failed";
    const pillClass =
      a.status === "ok"
        ? "sim-pill sim-pill-ok"
        : a.status === "aborted"
        ? "sim-pill sim-pill-abort"
        : "sim-pill sim-pill-fail";

    tr.innerHTML = `
      <td>#${a.index}${a.index === 1 ? " (initial)" : ""}</td>
      <td class="sim-num">${a.index === 1 ? "—" : fmtMsOrSec(a.backoffMs)}</td>
      <td class="sim-num">${fmtSec(a.start)}</td>
      <td><span class="${pillClass}">${statusLabel}</span></td>
      <td class="sim-num">${fmtSec(a.waitSoFar)}</td>
    `;
    rows.push(tr);
  }

  if (primary.skippedBackoffMs !== null) {
    const tr = document.createElement("tr");
    tr.id = "attempt-row-skipped";
    tr.innerHTML = `
      <td>#${primary.attempts.length + 1} (skipped)</td>
      <td class="sim-num">${fmtMsOrSec(primary.skippedBackoffMs)}</td>
      <td class="sim-num">&gt; ${fmtSec(primary.deadlineAt, 0)}</td>
      <td><span class="sim-pill sim-pill-abort">Past deadline</span></td>
      <td class="sim-num">${fmtSec(primary.waitMs)}</td>
    `;
    rows.push(tr);
  }

  tbody.replaceChildren(...rows);
}

function drawArrivalMatrix(policy, callMs) {
  const tbody = document.getElementById("arrival-tbody");
  if (!tbody) return;
  const offsets = [0, 5_000, 10_000, 15_000];
  const rows = offsets.map((offsetMs) => {
    const mc = runMonteCarlo(policy, offsetMs, callMs, 200);
    const pct = Math.round(mc.successRate * 100);
    const cls = pct >= 90 ? "sim-pill-ok" : pct >= 40 ? "sim-pill-abort" : "sim-pill-fail";
    const tr = document.createElement("tr");
    tr.id = `arrival-row-${offsetMs / 1000}s`;
    tr.innerHTML = `
      <td>+${offsetMs / 1000}s (${offsetMs === 0 ? "start" : `${(OUTAGE_MS - offsetMs) / 1000}s left`})</td>
      <td><span class="sim-pill ${cls}">${pct}%</span></td>
      <td class="sim-num">${fmtSec(mc.p50WaitMs, 1)}</td>
      <td class="sim-num">${fmtSec(mc.p95WaitMs, 1)}</td>
    `;
    return tr;
  });
  tbody.replaceChildren(...rows);
}

function drawAll() {
  const { policy, scene } = readState();

  const primary = simulateRequest(policy, scene.arrivalMs, scene.callMs, scene.seed * 97 + 13);
  const herd = [1, 2, 3, 4, 5].map((k) =>
    simulateRequest(policy, scene.arrivalMs, scene.callMs, scene.seed * 97 + 13 + k * 7919)
  );
  const mc = runMonteCarlo(policy, scene.arrivalMs, scene.callMs, 200);

  // Update KPI strip
  const waitVal = document.getElementById("kpi-wait-value");
  const waitSub = document.getElementById("kpi-wait-sub");
  if (waitVal && waitSub) {
    waitVal.textContent = fmtSec(primary.waitMs, 2);
    waitVal.className = `sim-kpi-value ${
      primary.outcome === "succeeded" ? "sim-status-ok" : "sim-status-danger"
    }`;
    waitSub.textContent =
      primary.outcome === "succeeded"
        ? "Succeeded after recovery"
        : primary.outcome === "failed_deadline"
        ? `Failed — hit ${fmtSec(policy.deadlineMs, 0)} deadline`
        : "Failed — retries exhausted";
  }

  const callsVal = document.getElementById("kpi-calls-value");
  const callsSub = document.getElementById("kpi-calls-sub");
  if (callsVal && callsSub) {
    const failedCount = primary.attempts.filter((a) => a.status !== "ok").length;
    const okCount = primary.attempts.length - failedCount;
    callsVal.textContent = `${primary.attempts.length} ${
      primary.attempts.length === 1 ? "call" : "calls"
    }`;
    callsSub.textContent =
      okCount > 0 ? `${failedCount} failed, 1 succeeded` : `All ${failedCount} failed`;
  }

  const survVal = document.getElementById("kpi-survival-value");
  const survSub = document.getElementById("kpi-survival-sub");
  if (survVal && survSub) {
    const pct = Math.round(mc.successRate * 100);
    survVal.textContent = `${pct}%`;
    survVal.className = `sim-kpi-value ${
      pct >= 90 ? "sim-status-ok" : pct >= 40 ? "sim-status-warn" : "sim-status-danger"
    }`;
    survSub.textContent = `200 trials · p50 ${fmtSec(mc.p50WaitMs, 1)}, p95 ${fmtSec(
      mc.p95WaitMs,
      1
    )}`;
  }

  const ampVal = document.getElementById("kpi-amp-value");
  const ampSub = document.getElementById("kpi-amp-sub");
  if (ampVal && ampSub) {
    ampVal.textContent = `${mc.avgCalls.toFixed(1)}×`;
    ampSub.textContent =
      policy.jitter === "none" ? "Lockstep spikes (no jitter)" : `${policy.jitter} jitter spread`;
  }

  drawTimeline(primary, herd, policy, scene);
  drawAttemptTable(primary);
  drawArrivalMatrix(policy, scene.callMs);

  // Update live config preview
  const configEl = document.getElementById("config-json");
  if (configEl) {
    const cfg = {
      payments_api: {
        retry_count: policy.retryCount,
        base_delay_ms: policy.baseDelayMs,
        backoff_multiplier: policy.multiplier,
        jitter: policy.jitter,
        overall_deadline_ms: policy.deadlineMs,
      },
    };
    configEl.textContent = JSON.stringify(cfg, null, 2);
    highlightCode(configEl);
  }

  // Update <output name="policy_summary"> sent in `says` on submit
  const summaryOut = document.getElementById("policy-summary");
  if (summaryOut) {
    const pct = Math.round(mc.successRate * 100);
    summaryOut.textContent = `${policy.retryCount} retries, ${policy.baseDelayMs}ms base × ${policy.multiplier}, ${policy.jitter} jitter, ${
      policy.deadlineMs / 1000
    }s deadline (${pct}% survive 20s outage from +${scene.arrivalMs / 1000}s; p50 wait ${fmtSec(
      mc.p50WaitMs,
      1
    )})`;
  }
}

const observer = new MutationObserver(drawAll);

function bind() {
  const host = document.getElementById("policy-playground");
  if (host) {
    observer.observe(host, { attributes: true });
    drawAll();
  }
}

document.addEventListener("lf-page-interface", bind);

document.body.addEventListener("input", (event) => {
  if (event.target instanceof Element && event.target.closest("#policy-playground")) {
    drawAll();
  }
});

document.body.addEventListener("change", (event) => {
  if (event.target instanceof Element && event.target.closest("#policy-playground")) {
    drawAll();
  }
});

bind();
