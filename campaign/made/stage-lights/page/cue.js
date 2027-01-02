import { nextAnimation, cancelAnimation } from "/runtime/lib/frame-pass.js";

const lamps = [
  { id: "window", name: "Window", scale: 0.82 },
  { id: "pendant", name: "Pendant", scale: 1 },
  { id: "counter", name: "Counter lamp", scale: 1 },
  { id: "front", name: "Front wash", scale: 0.89 }
];
const looks = ["dusk", "memory"];
const byId = (id) => document.getElementById(id);
const field = (name) =>
  byId("cue").getAttribute("data-lf-playground-field-" + name) ?? byId(name)?.value;
const clamp = (value) => Math.min(1, Math.max(0, value));
const colorChannels = (hex) => [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
const seconds = (time) => Number(time.toFixed(3)).toString();

let progress = 0;
let frame = null;
let start = null;
let useSequence = false;
let duration = 8;
let playedToEnd = false;
let settings = [];

function render() {
  lamps.forEach(({ id, scale }, index) => {
    const { dusk, memory } = settings[index];
    const fade = useSequence ? clamp(progress * lamps.length - index) : progress;
    const opacity = (dusk.level + (memory.level - dusk.level) * fade) / 100;
    const rgb = dusk.rgb.map((channel, i) => Math.round(channel + (memory.rgb[i] - channel) * fade));
    const fill = `rgb(${rgb.join(",")})`;
    const glow = byId("light-" + id);
    glow.setAttribute("fill", fill);
    glow.setAttribute("opacity", opacity * scale);
    const emitter = byId("emitter-" + id);
    if (emitter) {
      emitter.setAttribute("fill", fill);
      emitter.setAttribute("opacity", opacity);
    }
    if (id === "pendant") {
      const beam = byId("beam-pendant");
      beam.setAttribute("fill", fill);
      beam.setAttribute("opacity", opacity * 0.65);
    }
  });

  const look = progress === 0 ? "dusk" : progress === 1 ? "memory" : "transition";
  byId("scene-state").textContent = { dusk: "Dusk", memory: "Memory", transition: "In transition" }[look];
  byId("stage-badge").dataset.look = look;
  for (const name of looks) byId("show-" + name).setAttribute("aria-pressed", String(look === name));

  const time = duration * progress;
  const scrubber = byId("scrub-cue");
  scrubber.max = duration || 1;
  scrubber.disabled = duration === 0;
  scrubber.value = duration ? time : progress;
  scrubber.style.setProperty("--progress", `${progress * 100}%`);
  scrubber.setAttribute("aria-valuetext", `${time.toFixed(1)} seconds of ${duration.toFixed(1)}`);
  byId("play-time").textContent = `${time.toFixed(1)} / ${duration.toFixed(1)} s`;

  const button = byId("play-cue");
  const active = frame !== null;
  button.querySelector("span").textContent = active ? "Pause" : playedToEnd ? "Replay" : progress > 0 && progress < 1 ? "Resume" : "Play cue";
  button.querySelector("path").setAttribute("d", active ? "M7 5h4v14H7zm7 0h4v14h-4z" : "M8 5l12 7-12 7z");
}

function readSettings() {
  const rawDuration = Number(field("duration"));
  const nextDuration = Number.isFinite(rawDuration) ? Math.min(300, Math.max(0, rawDuration)) : duration;
  if (nextDuration !== duration) start = null;
  duration = nextDuration;
  useSequence = field("mode") === "one-by-one" ||
    (field("mode") === undefined && byId("mode-sequence").checked);

  settings = lamps.map(({ id }) => Object.fromEntries(looks.map((look) => {
    const prefix = look + "-" + id;
    const slider = byId(prefix + "-level");
    const level = Number(field(slider.id));
    const color = field(prefix + "-color");
    slider.setAttribute("aria-valuetext", level + " percent");
    slider.closest(".lamp-setting").style.setProperty("--level", level + "%");
    byId(prefix + "-readout").textContent = level + "%";
    return [look, { level, color, rgb: colorChannels(color) }];
  })));

  const order = lamps.map(({ name }) => name).join(" → ");
  const span = seconds(duration);
  byId("transition-detail").textContent = duration === 0
    ? "Instant change to Memory."
    : useSequence
      ? `${seconds(duration / lamps.length)} s per lamp · ${order}`
      : `All four lamps fade over ${span} ${duration === 1 ? "second" : "seconds"}.`;

  byId("cue-description").textContent = [
    `Kitchen at Dusk → Memory. Total duration ${span} s.`,
    duration === 0 ? "Instant change." : useSequence
      ? `One by one in this order: ${order}. ${seconds(duration / lamps.length)} s per lamp.`
      : "All lamps fade together.",
    ...lamps.map(({ name }, index) => {
      const { dusk, memory } = settings[index];
      return `${name}: ${dusk.color} at ${dusk.level}% → ${memory.color} at ${memory.level}%.`;
    })
  ].join("\n");

  const sent = byId("cue").hasAttribute("data-lf-playground-chosen");
  byId("send-status").textContent = sent ? "Cue sent for write-up" : "For the operator write-up";
  render();
}

function stop() {
  if (frame !== null) cancelAnimation(frame);
  frame = null;
  start = null;
}

function seek(value) {
  stop();
  playedToEnd = false;
  progress = clamp(value);
  render();
}

function tick(now) {
  start ??= now - progress * duration * 1000;
  progress = duration ? clamp((now - start) / (duration * 1000)) : 1;
  if (progress < 1) {
    frame = nextAnimation(tick);
  } else {
    frame = null;
    start = null;
    playedToEnd = true;
  }
  render();
}

function togglePlayback() {
  if (frame !== null) {
    stop();
  } else {
    if (progress >= 1) progress = 0;
    if (duration === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      progress = 1;
      playedToEnd = true;
    } else {
      playedToEnd = false;
      frame = nextAnimation(tick);
    }
  }
  render();
}

document.body.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button?.closest("#cue")) return;
  if (button.id === "play-cue") togglePlayback();
  if (button.id === "show-dusk" || button.id === "rewind-cue") seek(0);
  if (button.id === "show-memory") seek(1);
});

document.body.addEventListener("input", (event) => {
  const control = event.target;
  if (!control.closest("#cue")) return;
  if (control.id === "scrub-cue") {
    seek(Number(control.value) / (duration || 1));
  } else if (control.matches(".lamp-color, .level-slider")) {
    seek(control.id.startsWith("memory-") ? 1 : 0);
  }
});

const observer = new MutationObserver((records) => {
  if (records.some(({ attributeName }) => attributeName.startsWith("data-lf-playground-"))) {
    readSettings();
  }
});
document.addEventListener("lf-page-interface", () => {
  observer.disconnect();
  observer.observe(byId("cue"), { attributes: true });
  readSettings();
});
