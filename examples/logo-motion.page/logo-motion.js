import { cancelAnimation, nextAnimation } from "/runtime/lib/frame-pass.js";
import {
  applyPose,
  buildLeafSvg,
  FULL_ONLY_MOMENTS,
  MOMENTS,
  playGesture,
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
  initialized: false,
  mountedKey: "",
  base: [],
  prop: [],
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
    delivery: "Working on the layout",
    version: "Page updated · v4",
    reply: "Claude awaits",
    "new-question": "Claude awaits",
    "questions-empty": "Claude awaits",
    notice: "Link copied",
    walk: `Change ${((state.walkStep - 1 + 3) % 3) + 1} of 3 since v3`,
    send: "Sending comment…",
    resolve: "Thread resolved",
    miss: "No shortcut for x",
    error: "Couldn’t save, trying again",
    working: "Reading the changes",
    away: "Claude went quiet 4 min ago",
    blocked: "Offline, reconnecting",
    delivered: "Delivered",
    "awaiting-user": "Waiting for your approval",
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

function syncLoopVisibility() {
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
    setText(read, "no movement");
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

function setCaptions(moment, config, baseLabel, propLabel) {
  setText(document.getElementById("lm-base-side-caption"), baseLabel);
  setText(
    document.getElementById("lm-prop-side-caption"),
    config.coverage !== "full" && FULL_ONLY_MOMENTS.has(moment)
      ? "moves in “Every moment”"
      : propLabel,
  );
}

function primeStageAtRest(moment) {
  state.moment = moment;
  state.isLooping = false;
  state.scrubPaused = false;
  const config = readConfig();
  const scene = readScene();
  updateChromeForMoment(moment);
  for (const svg of state.base) applyPose(svg, moment, BASELINE_CONFIG);
  for (const svg of state.prop) applyPose(svg, moment, config);
  setCaptions(
    moment,
    config,
    playGesture(state.base[0], moment, BASELINE_CONFIG).label,
    playGesture(state.prop[0], moment, config).label,
  );
  for (const svg of allStageSvgs()) cancelSvgAnimations(svg);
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

function triggerMoment(moment, { fromReel = false, advanceWalk = true } = {}) {
  if (!fromReel && state.reelPlaying) stopReel();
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

  let baseRes = { duration: 0, label: "" };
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

  setCaptions(moment, config, baseRes.label, propRes.label);

  startProgress(state.propDur, state.isLooping);
  if (state.isLooping) syncLoopVisibility();
}

function stopReel() {
  state.reelPlaying = false;
  if (state.reelTimer) {
    clearTimeout(state.reelTimer);
    state.reelTimer = null;
  }
  const btn = document.getElementById("lm-btn-reel");
  setAttr(btn, "aria-pressed", "false");
  setText(btn, "Play all");
}

function startReel() {
  stopReel();
  state.reelPlaying = true;
  const btn = document.getElementById("lm-btn-reel");
  setAttr(btn, "aria-pressed", "true");
  setText(btn, "Stop");
  let idx = 0;
  const step = () => {
    if (idx === MOMENTS.length) {
      stopReel();
      return;
    }
    triggerMoment(MOMENTS[idx++].id, { fromReel: true });
    const moving = Math.max(state.baseDur, state.propDur);
    state.reelTimer = setTimeout(step, Math.max(900, moving + 300));
  };
  step();
}

// The sentence sent with the answer names the choices by their labels.
function updateSummary(config) {
  const titles = Object.entries(config).map(([name, value]) =>
    document
      .querySelector(`#lm-choices-form input[name="${name}"][value="${value}"]`)
      .closest("label")
      .querySelector(".lm-axis-title")
      .textContent.trim(),
  );
  setText(document.getElementById("lm-chosen"), titles.join(" · "));
}

let lastKey = "";
function onStateChange() {
  const cfg = readConfig();
  const scn = readScene();
  const key = JSON.stringify({ cfg, scn });
  if (key === lastKey) return;
  lastKey = key;
  updateSummary(cfg);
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
  });
}

document.addEventListener("lf-page-interface", () => {
  observer.disconnect();
  stageObserver?.disconnect();
  stopReel();
  stopProgress();
  const pg = document.getElementById("lm-playground");
  if (!pg) return;
  bindOnce();
  const stage = document.getElementById("lm-stage");
  if (stage) {
    stageObserver = new IntersectionObserver((entries) => {
      state.stageVisible = entries.at(-1).isIntersecting;
      syncLoopVisibility();
    });
    stageObserver.observe(stage);
  }
  observer.observe(pg, { attributes: true });
  lastKey = "";
  state.mountedKey = "";
  state.initialized = false;
  onStateChange();
});
