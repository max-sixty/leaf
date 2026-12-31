import { cancelAnimation, nextAnimation } from "/runtime/lib/frame-pass.js";
import {
  applyPose,
  buildLeafSvg,
  MOMENTS,
  NOT_ANIMATED,
  playGesture,
  REEL_SEQUENCE,
  toneForMoment,
} from "./leaf-mark.js";

const BASELINE_CONFIG = {
  articulation: "whole",
  personality: "existing",
  working: "still",
  coverage: "current",
  glimmer: "pure",
};

const SLOTS = ["loupe", "tile-icon", "tab-icon", "panel-icon"];

const state = {
  moment: "delivery",
  reelTimer: null,
  reelPlaying: false,
  walkStep: 0,
  rafId: null,
  progressStart: 0,
  progressDur: 0,
  baseDur: 0,
  propDur: 0,
  isLooping: false,
  scrubPaused: false,
  stageVisible: true,
  tableVisible: true,
  matrixLoopSvg: null,
  initialized: false,
  mountedKey: "",
  base: [],
  prop: [],
  matrixSvgs: new Map(),
};

const setText = (el, text) => {
  if (el && el.textContent !== text) el.textContent = text;
};

const setAttr = (el, name, value) => {
  if (el && el.getAttribute(name) !== value) el.setAttribute(name, value);
};

function readConfig() {
  const pg = document.getElementById("lm-playground");
  const get = (name, fallback) =>
    pg?.getAttribute(`data-lf-playground-field-${name}`) || fallback;
  return {
    articulation: get("articulation", "veins"),
    personality: get("personality", "living"),
    working: get("working", "sap"),
    coverage: get("coverage", "split"),
    glimmer: get("glimmer", "channel"),
  };
}

function readScene() {
  const pg = document.getElementById("lm-playground");
  const get = (name, fallback) =>
    pg?.getAttribute(`data-lf-playground-field-${name}`) || fallback;
  return {
    speed: get("speed", "1") === "0.25" ? 0.25 : 1,
    guides: get("guides", "off") === "on",
  };
}

function mountGroup(prefix, mode, tone, guides) {
  return SLOTS.map((slot) => {
    const host = document.getElementById(`lm-${prefix}-${slot}`);
    if (!host) return null;
    const svg = buildLeafSvg(mode, { guides: guides && slot === "loupe" });
    svg.dataset.lmTone = tone;
    host.replaceChildren(svg);
    return svg;
  }).filter(Boolean);
}

function ensureStageSvgs() {
  const config = readConfig();
  const scene = readScene();
  const tone = toneForMoment(state.moment);
  if (!state.base.length || !state.base[0]?.isConnected) {
    state.base = mountGroup("base", "whole", tone, false);
  }
  const propKey = `${config.articulation}|${scene.guides}`;
  if (propKey !== state.mountedKey || !state.prop[0]?.isConnected) {
    state.mountedKey = propKey;
    state.prop = mountGroup("prop", config.articulation, tone, scene.guides);
  }
}

const allStageSvgs = () => [...state.base, ...state.prop];

function cancelSvgAnimations(svg) {
  if (!svg) return;
  for (const a of svg.getAnimations({ subtree: true })) a.cancel();
}

function updateChromeForMoment(moment) {
  const tone = toneForMoment(moment);
  const meta = MOMENTS.find((m) => m.id === moment);
  setText(document.getElementById("lm-active-name"), meta?.name ?? moment);
  setText(document.getElementById("lm-active-note"), meta?.note ?? "");

  const statusText = {
    delivery: "Working on layout pass",
    version: "Page updated · v4",
    reply: "Claude awaits",
    "new-question": "Claude awaits",
    "questions-empty": "Claude awaits",
    notice: "Link copied",
    walk: `Change ${((state.walkStep - 1 + 4) % 4) + 1} of 4 since v3`,
    send: "Sending comment…",
    resolve: "Resolved thread",
    miss: "No shortcut for x",
    error: "Couldn't save — retrying",
    working: "Reviewing diff",
    away: "Claude went quiet 4m ago",
    blocked: "Page offline — reconnecting",
    delivered: "Delivered",
    "awaiting-user": "Waiting for approval in Claude",
    "draft-kept": "Draft kept",
    press: "Menu",
  }[moment];

  for (const prefix of ["base", "prop"]) {
    const status = document.getElementById(`lm-${prefix}-panel-status`);
    setText(status, statusText);
    setAttr(
      status,
      "data-working",
      String(moment === "working" || moment === "delivery"),
    );
    setAttr(
      document.getElementById(`lm-${prefix}-tile`),
      "data-cleared",
      String(moment === "questions-empty"),
    );
    const badge = document.getElementById(`lm-${prefix}-tile-badge`);
    const showCount = moment === "new-question";
    const showCheck = moment === "questions-empty";
    setAttr(badge, "data-shown", String(showCount || showCheck));
    setText(badge, showCount ? "1" : showCheck ? "✓" : "");
    setAttr(
      document.getElementById(`lm-${prefix}-tile-dot`),
      "data-shown",
      String(moment === "reply" || moment === "draft-kept"),
    );
  }

  for (const svg of allStageSvgs()) setAttr(svg, "data-lm-tone", tone);

  for (const btn of document.querySelectorAll(".lm-moment-btn")) {
    setAttr(btn, "aria-pressed", String(btn.dataset.moment === moment));
  }
}

function stopProgress() {
  if (state.rafId) {
    cancelAnimation(state.rafId);
    state.rafId = null;
  }
}

function setSvgPlaying(svg, active) {
  if (!svg) return;
  for (const a of svg.getAnimations({ subtree: true })) {
    if (active) a.play();
    else a.pause();
  }
}

function cancelMatrixLoop() {
  if (!state.matrixLoopSvg) return;
  cancelSvgAnimations(state.matrixLoopSvg);
  state.matrixLoopSvg = null;
}

function syncLoopVisibility() {
  if (state.matrixLoopSvg) {
    setSvgPlaying(state.matrixLoopSvg, !document.hidden && state.tableVisible);
  }
  if (!state.isLooping || state.scrubPaused) return;
  const active = !document.hidden && state.stageVisible;
  for (const svg of state.prop) setSvgPlaying(svg, active);
  if (!active) stopProgress();
  else if (!state.rafId && state.progressDur > 0) {
    startProgress(state.progressDur, true);
  }
}

function startProgress(durationMs, loop = false) {
  stopProgress();
  const scrubber = document.getElementById("lm-scrubber");
  const read = document.getElementById("lm-progress-ms");
  if (!scrubber || !read) return;
  if (!durationMs) {
    if (scrubber.value !== "0") scrubber.value = "0";
    if (!scrubber.disabled) scrubber.disabled = true;
    setText(read, "pose / static");
    return;
  }
  if (scrubber.disabled) scrubber.disabled = false;
  state.progressStart = performance.now();
  state.progressDur = durationMs;
  if (loop && (document.hidden || !state.stageVisible)) {
    setText(read, `loop ${(durationMs / 1000).toFixed(1)}s`);
    return;
  }
  const tick = (now) => {
    if (document.hidden || (loop && !state.stageVisible)) {
      state.rafId = null;
      return;
    }
    const elapsed = now - state.progressStart;
    const frac = loop
      ? (elapsed % durationMs) / durationMs
      : Math.min(1, elapsed / durationMs);
    if (document.activeElement !== scrubber) {
      scrubber.value = String(Math.round(frac * 1000));
    }
    setText(
      read,
      loop
        ? `loop ${(durationMs / 1000).toFixed(1)}s`
        : `${Math.min(Math.round(elapsed), Math.round(durationMs))} / ${Math.round(durationMs)} ms`,
    );
    if (loop || elapsed < durationMs) {
      state.rafId = nextAnimation(tick);
    } else {
      state.rafId = null;
    }
  };
  state.rafId = nextAnimation(tick);
}

function primeStageAtRest(moment) {
  state.moment = moment;
  state.isLooping = false;
  state.scrubPaused = false;
  const config = readConfig();
  const scene = readScene();
  updateChromeForMoment(moment);
  for (const svg of allStageSvgs()) cancelSvgAnimations(svg);
  for (const svg of state.base) applyPose(svg, moment, BASELINE_CONFIG);
  for (const svg of state.prop) applyPose(svg, moment, config);
  state.baseDur = 0;
  state.propDur = 0;
  state.progressDur = Math.round(520 / scene.speed);
  const scrubber = document.getElementById("lm-scrubber");
  const read = document.getElementById("lm-progress-ms");
  if (scrubber) {
    if (scrubber.disabled) scrubber.disabled = false;
    if (scrubber.value !== "0") scrubber.value = "0";
  }
  setText(read, `0 / ${state.progressDur} ms`);
}

function scrubTo(frac) {
  stopReel();
  stopProgress();
  state.scrubPaused = true;
  const hasLive = state.prop.some(
    (svg) => svg.getAnimations({ subtree: true }).length > 0,
  );
  if (!hasLive) {
    triggerMoment(state.moment, { advanceWalk: false });
    stopProgress();
    state.scrubPaused = true;
  }
  const read = document.getElementById("lm-progress-ms");
  for (const svg of state.base) {
    for (const a of svg.getAnimations({ subtree: true })) {
      a.pause();
      if (state.baseDur > 0) a.currentTime = state.baseDur * frac;
    }
  }
  for (const svg of state.prop) {
    for (const a of svg.getAnimations({ subtree: true })) {
      a.pause();
      if (state.propDur > 0) a.currentTime = state.propDur * frac;
    }
  }
  if (read && state.progressDur > 0) {
    setText(
      read,
      `${Math.round(state.progressDur * frac)} / ${Math.round(state.progressDur)} ms`,
    );
  }
}

function triggerMoment(
  moment,
  { fromReel = false, advanceWalk = true, keepMatrixLoop = false } = {},
) {
  if (!fromReel && state.reelPlaying) stopReel();
  if (!keepMatrixLoop) cancelMatrixLoop();
  state.moment = moment;
  state.scrubPaused = false;
  const config = readConfig();
  const scene = readScene();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const step =
    moment === "walk"
      ? advanceWalk
        ? state.walkStep++
        : Math.max(0, state.walkStep - 1)
      : 0;

  updateChromeForMoment(moment);
  for (const svg of allStageSvgs()) cancelSvgAnimations(svg);

  let baseRes = { duration: 0, label: "silent" };
  for (const svg of state.base) {
    applyPose(svg, moment, BASELINE_CONFIG);
    const r = playGesture(svg, moment, BASELINE_CONFIG, {
      speed: scene.speed,
      reduced,
      walkStep: step,
    });
    if (svg === state.base[0]) baseRes = r;
  }

  let propRes = { duration: 0, label: moment, loop: false };
  for (const svg of state.prop) {
    applyPose(svg, moment, config);
    const r = playGesture(svg, moment, config, {
      speed: scene.speed,
      reduced,
      walkStep: step,
    });
    if (svg === state.prop[0]) propRes = r;
  }

  state.baseDur = baseRes.duration / scene.speed;
  state.propDur = propRes.duration / scene.speed;
  state.isLooping = Boolean(propRes.loop);

  setText(
    document.getElementById("lm-base-side-caption"),
    baseRes.label.replace(/^whole · /, ""),
  );
  setText(document.getElementById("lm-prop-side-caption"), propRes.label);

  startProgress(state.propDur, state.isLooping);
  if (state.isLooping || state.matrixLoopSvg) syncLoopVisibility();
}

function stopReel() {
  state.reelPlaying = false;
  if (state.reelTimer) {
    clearTimeout(state.reelTimer);
    state.reelTimer = null;
  }
  const btn = document.getElementById("lm-btn-reel");
  setAttr(btn, "aria-pressed", "false");
  setText(btn, "Play story reel");
}

function startReel() {
  stopReel();
  state.reelPlaying = true;
  const btn = document.getElementById("lm-btn-reel");
  setAttr(btn, "aria-pressed", "true");
  setText(btn, "Stop reel");
  let idx = 0;
  const step = () => {
    if (!state.reelPlaying) return;
    const item = REEL_SEQUENCE[idx % REEL_SEQUENCE.length];
    triggerMoment(item.id, { fromReel: true });
    const speed = readScene().speed;
    idx++;
    state.reelTimer = setTimeout(step, item.hold / speed);
  };
  step();
}

function buildAnatomyFigures() {
  const orig = document.getElementById("lm-fig-original");
  const split = document.getElementById("lm-fig-split");
  const diff = document.getElementById("lm-fig-diff");
  if (orig) {
    const svg = buildLeafSvg("whole");
    svg.dataset.lmTone = "working";
    orig.replaceChildren(svg);
  }
  if (split) {
    const svg = buildLeafSvg("veins", { guides: true });
    svg.dataset.lmTone = "working";
    split.replaceChildren(svg);
  }
  if (diff) {
    const base = buildLeafSvg("whole");
    base.style.color = "var(--lf-danger)";
    const over = buildLeafSvg("veins");
    over.style.color = "var(--lf-accent)";
    over.style.opacity = "0.55";
    diff.replaceChildren(base, over);
  }
}

function buildEventMatrix() {
  const tbody = document.getElementById("lm-event-matrix-body");
  if (!tbody) return;
  const fullCfg = { ...readConfig(), articulation: "veins", coverage: "full" };
  const rows = MOMENTS.map((m) => {
    const tr = document.createElement("tr");
    tr.id = `lm-ev-${m.id}`;

    const thName = document.createElement("th");
    thName.scope = "row";
    const strong = document.createElement("strong");
    strong.textContent = m.name;
    const note = document.createElement("span");
    note.style.color = "var(--lf-muted)";
    note.textContent = m.note;
    thName.append(strong, document.createElement("br"), note);

    const tdBase = document.createElement("td");
    const baseWrap = document.createElement("span");
    baseWrap.className = "lm-mini-cell";
    const baseSvg = buildLeafSvg("whole");
    baseSvg.dataset.lmTone = toneForMoment(m.id);
    applyPose(baseSvg, m.id, BASELINE_CONFIG);
    const baseLabel = document.createElement("span");
    baseLabel.textContent = baselineText(m.id);
    baseWrap.append(baseSvg, baseLabel);
    tdBase.append(baseWrap);

    const tdProp = document.createElement("td");
    const propWrap = document.createElement("span");
    propWrap.className = "lm-mini-cell";
    const propSvg = buildLeafSvg("veins");
    propSvg.dataset.lmTone = toneForMoment(m.id);
    applyPose(propSvg, m.id, fullCfg);
    const propLabel = document.createElement("span");
    propLabel.textContent = proposedText(m.id);
    propWrap.append(propSvg, propLabel);
    tdProp.append(propWrap);

    const tdPlay = document.createElement("td");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lm-matrix-btn";
    btn.dataset.matrixPlay = m.id;
    btn.setAttribute("aria-label", `Play ${m.name}`);
    btn.textContent = "Play";
    tdPlay.append(btn);

    state.matrixSvgs.set(m.id, { baseSvg, propSvg });
    tr.append(thName, tdBase, tdProp, tdPlay);
    return tr;
  });
  tbody.replaceChildren(...rows);

  const rejectList = document.getElementById("lm-not-animated-list");
  if (rejectList) {
    rejectList.replaceChildren(
      ...NOT_ANIMATED.map((item) => {
        const li = document.createElement("li");
        li.id = `lm-skip-${item.event.toLowerCase().replaceAll(/\s+/g, "-")}`;
        const strong = document.createElement("strong");
        strong.textContent = item.event;
        li.append(strong, ` — ${item.why}`);
        return li;
      }),
    );
  }
}

function baselineText(id) {
  return (
    {
      delivery: "whole perk (jump -3px)",
      version: "whole sway (same as reply)",
      reply: "whole sway",
      "new-question": "whole beckon",
      "questions-empty": "whole 360° twirl",
      notice: "whole nod (scale 1.15)",
      walk: "whole nod (same as notice)",
      error: "whole shake",
      miss: "whole shake (same as error)",
      working: "static",
      away: "center rotate 18°",
      blocked: "static red",
      send: "whole nod",
      resolve: "whole nod",
      delivered: "silent",
      "awaiting-user": "silent",
      "draft-kept": "silent",
      press: "silent",
    }[id] ?? "—"
  );
}

function proposedText(id) {
  return (
    {
      delivery: "stem lift + lobes unfurl + sap glint",
      version: "lines 1→4 pull in & rewrite",
      reply: "breeze sway + line 3 writes in",
      "new-question": "double lean + line 4 taps",
      "questions-empty": "unfurl + bottom-up check sweep",
      notice: "small stem nod + ink stamp",
      walk: "lines 1→2→3→4 tick in turn",
      error: "stem recoil + lines stagger off margin",
      miss: "light tip flick (stem still)",
      working: "stepped midrib sap pulse (or scan/breathe/still)",
      away: "stem droop + lobes fold gently",
      blocked: "pinched, lines slightly askew",
      send: "lines 3–4 dispatch upward",
      resolve: "line 3 tucks shut + calm bow",
      delivered: "two-tick midrib receipt",
      "awaiting-user": "double margin knock",
      "draft-kept": "line 4 tucks halfway",
      press: "lobe squeeze at 0ms",
    }[id] ?? "—"
  );
}

let lastKey = "";
function onStateChange() {
  const cfg = readConfig();
  const scn = readScene();
  const key = JSON.stringify({ cfg, scn });
  if (key === lastKey) return;
  lastKey = key;
  ensureStageSvgs();
  if (state.initialized) {
    triggerMoment(state.moment);
  } else {
    state.initialized = true;
    primeStageAtRest(state.moment);
  }
}

const observer = new MutationObserver(onStateChange);
let stageObserver = null;

function bindOnce() {
  if (document.body.dataset.lmBound) return;
  document.body.dataset.lmBound = "1";

  document.addEventListener("visibilitychange", syncLoopVisibility);

  document.body.addEventListener("input", (ev) => {
    const scrubber = ev.target.closest("#lm-scrubber");
    if (scrubber) scrubTo(Number(scrubber.value) / 1000);
  });

  document.body.addEventListener("click", (ev) => {
    const momentBtn = ev.target.closest(".lm-moment-btn");
    if (momentBtn) {
      triggerMoment(momentBtn.dataset.moment);
      return;
    }
    if (ev.target.closest("#lm-btn-replay")) {
      triggerMoment(state.moment);
      return;
    }
    if (ev.target.closest("#lm-btn-reel")) {
      if (state.reelPlaying) stopReel();
      else startReel();
      return;
    }
    const matrixBtn = ev.target.closest("[data-matrix-play]");
    if (matrixBtn) {
      const id = matrixBtn.dataset.matrixPlay;
      const pair = state.matrixSvgs.get(id);
      const fullCfg = { ...readConfig(), articulation: "veins", coverage: "full" };
      const speed = readScene().speed;
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const step = id === "walk" ? state.walkStep : 0;
      cancelMatrixLoop();
      let looping = false;
      if (pair) {
        cancelSvgAnimations(pair.baseSvg);
        cancelSvgAnimations(pair.propSvg);
        applyPose(pair.baseSvg, id, BASELINE_CONFIG);
        applyPose(pair.propSvg, id, fullCfg);
        playGesture(pair.baseSvg, id, BASELINE_CONFIG, {
          speed,
          reduced,
          walkStep: step,
        });
        const res = playGesture(pair.propSvg, id, fullCfg, {
          speed,
          reduced,
          walkStep: step,
        });
        if (res.loop) {
          state.matrixLoopSvg = pair.propSvg;
          looping = true;
        }
      }
      triggerMoment(id, { keepMatrixLoop: looping });
    }
  });
}

document.addEventListener("lf-page-interface", () => {
  observer.disconnect();
  stageObserver?.disconnect();
  cancelMatrixLoop();
  stopReel();
  stopProgress();
  const pg = document.getElementById("lm-playground");
  if (!pg) return;
  bindOnce();
  buildAnatomyFigures();
  buildEventMatrix();
  const stage = document.getElementById("lm-stage");
  const table = document.getElementById("lm-event-table");
  if ((stage || table) && "IntersectionObserver" in window) {
    stageObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === stage) state.stageVisible = entry.isIntersecting;
        else if (entry.target === table) state.tableVisible = entry.isIntersecting;
      }
      syncLoopVisibility();
    });
    if (stage) stageObserver.observe(stage);
    if (table) stageObserver.observe(table);
  }
  observer.observe(pg, { attributes: true });
  lastKey = "";
  state.mountedKey = "";
  state.initialized = false;
  onStateChange();
});
