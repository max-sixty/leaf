import { Focus } from "/runtime/leaf.js";

const $ = (id) => document.getElementById(id);
const MOMENT = "data-lf-playground-field-moment";

const STILLS = {
  work: { phase: "work", name: "Squats", next: "Push-ups", left: 24 },
  rest: { phase: "rest", next: "Push-ups", left: 12 },
  last: { phase: "work", name: "Squats", next: "Push-ups", left: 3 },
};
const work = (name, next, secs) => ({ phase: "work", name, next, secs });
const rest = (next, secs) => ({ phase: "rest", next, secs });
const DONE = { phase: "done", secs: 3 };
const ROUND = [
  work("Squats", "Push-ups", 8), rest("Push-ups", 6),
  work("Push-ups", "Plank", 8), rest("Plank", 6),
  work("Plank", "Finish", 8), DONE,
];
const LAST = [work("Squats", "Push-ups", 4), { ...rest("Push-ups", 2), from: 12 }]; // on into a longer rest

/** Draw one moment on a wall, building its parts the first time. */
function show(wall, { phase, name = "", next = "", left }, live = false) {
  if (!wall.firstElementChild) {
    wall.innerHTML = `<div class="screen">
      <div class="num" id="${wall.id}-number"></div>
      <div class="blocks" id="${wall.id}-blocks"><i></i><i></i><i></i></div>
      <div class="top"><span class="phase" id="${wall.id}-phase"></span><span class="name" id="${wall.id}-name"></span></div>
      <div class="next" id="${wall.id}-next"><span>Next</span><span class="next-name"></span></div>
      <div class="hint">Space runs or stops the round. Esc closes.</div></div>`;
  }
  const screen = wall.firstElementChild;
  const put = (part, words) => { screen.querySelector(part).textContent = words; };
  screen.dataset.phase = phase;
  screen.toggleAttribute("data-live", live);
  if (phase !== "done" && left <= 3) screen.dataset.last = left;
  else delete screen.dataset.last;
  put(".num", phase === "done" ? "Done" : left);
  put(".phase", phase === "rest" ? "REST" : "WORK");
  put(".name", name);
  put(".next-name", next);
}

let run = null; // { steps, start, timer }

function still() {
  show($("wall"), STILLS[$("wall-timer").getAttribute(MOMENT)] ?? STILLS.work);
}
function stop() {
  if (run) clearTimeout(run.timer);
  run = null;
  $("run").textContent = "Run a short round";
  still();
}
function play(steps) {
  if (run) clearTimeout(run.timer);
  run = { steps, start: performance.now(), timer: 0 };
  $("run").textContent = "Stop";
  tick();
}
/** Work out the second from the clock each time, so a late timer never drifts. */
function tick() {
  const ms = performance.now() - run.start;
  let second = Math.floor(ms / 1000);
  const step = run.steps.find((s) => second < s.secs || ((second -= s.secs), false));
  if (!step) return stop();
  show($("wall"), { ...step, left: (step.from ?? step.secs) - second }, true);
  run.timer = setTimeout(tick, 1000 - (ms % 1000) + 2);
}
const toggle = () => (run ? stop() : play(ROUND));

document.body.addEventListener("click", (event) => {
  const id = event.target.closest?.("#run, #run-last, #full")?.id;
  if (id === "run") toggle();
  if (id === "run-last") play(LAST);
  if (id === "full") {
    $("wall").requestFullscreen().then(
      () => Focus.to($("wall"), "move"),
      () => { $("round-note").textContent = "This window can’t go full screen. Open the page in its own browser tab and try again."; },
    );
  }
});
document.body.addEventListener("keydown", (event) => {
  if (event.key !== " " || document.fullscreenElement !== $("wall")) return;
  event.preventDefault();
  if (!event.repeat) toggle();
});
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement) Focus.to($("full"), "move");
});

let moment;
const observer = new MutationObserver(() => {
  const now = $("wall-timer").getAttribute(MOMENT);
  if (now === moment) return;
  moment = now;
  stop();
});
document.addEventListener("lf-page-interface", () => {
  for (const key of ["work", "rest", "last"]) show($(`small-${key}`), STILLS[key]);
  moment = $("wall-timer").getAttribute(MOMENT);
  observer.observe($("wall-timer"), { attributes: true, attributeFilter: [MOMENT] });
  if (!run) still();
});
