import { Queue, longRun } from "/page/model.js";
import { setAttrIfChanged, setTextIfChanged } from "/runtime/lib/dom-diff.js";
import { cancelAnimation, nextAnimation } from "/runtime/lib/frame-pass.js";

const $ = (id) => document.getElementById(id);
const Y_TOP = 25,
  SPAN = 1200,
  SAMPLE = 4,
  POINTS = SPAN / SAMPLE;
const COLS = 20,
  ROWS = 5,
  SHOWN = COLS * ROWS;
const RATE = { fast: 80, slow: 2 }; // work-units per second of watching
const SVG = "http://www.w3.org/2000/svg";
const still = matchMedia("(prefers-reduced-motion: reduce)");

let queue,
  trace,
  sinceSample = 0,
  setup = "",
  paused = still.matches,
  lastFrame = 0,
  next;
const dots = new Map();
let busy = [],
  traceTop = 10;

const picked = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
function settings() {
  return {
    load: Number($("load").value) / 100,
    workers: Number(picked("workers")),
    even: picked("traffic") === "even",
    ms: Math.max(Number($("work-ms").value), 0),
  };
}
function time(ms) {
  if (ms < 10) return `${ms.toFixed(1)} ms`;
  if (ms < 999.5) return `${Math.round(ms)} ms`;
  // Whole milliseconds first: 1,249.999… ms is 1.3 s, as 1,250 is.
  const tenths = Math.round(Math.round(ms) / 100);
  return tenths < 100 ? `${(tenths / 10).toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
}
const times = (x) => `${x < 10 ? x.toFixed(1) : Math.round(x)}×`;
const count = (n) => (n < 10 ? n.toFixed(1) : String(Math.round(n)));

// --- the queue -------------------------------------------------------------
function restart(s) {
  queue = new Queue(s);
  queue.advance(1000);
  trace = [];
  for (let i = 0; i < POINTS; i++) {
    queue.advance(SAMPLE);
    trace.push(queue.line.length);
  }
  // A still picture stands for the load it shows, so stop it at an average moment.
  const usual = Math.round(longRun(s.load, s.workers, s.even).line);
  for (let i = 0; paused && queue.line.length !== usual && i < 20000; i++) {
    queue.advance(SAMPLE);
    trace.push(queue.line.length);
    trace.shift();
  }
  sinceSample = 0;
  busy = queue.free.map((t) => (t === Infinity ? 0 : 1));
  dots.clear();
  $("line-dots").replaceChildren();
  drawWorkers(s.workers);
}
function drawWorkers(n) {
  const grid = n === 16 ? 4 : n === 4 ? 2 : 1;
  const cell = 120 / grid,
    gap = grid === 1 ? 0 : 6;
  $("worker-boxes").replaceChildren(
    ...busy.flatMap((_, i) => {
      const at = {
        x: 500 + (i % grid) * cell + gap / 2,
        y: 10 + Math.floor(i / grid) * cell + gap / 2,
      };
      return ["box", "fill"].map((cls) => {
        const r = document.createElementNS(SVG, "rect");
        for (const [k, v] of Object.entries({
          ...at,
          width: cell - gap,
          height: cell - gap,
          rx: 6,
        }))
          r.setAttribute(k, v);
        r.setAttribute("class", cls);
        return r;
      });
    }),
  );
}
const slot = (i) => ({
  x: 470 - (i % COLS) * 23.5,
  y: 118 - Math.floor(i / COLS) * 24,
});

function drawStage(ease) {
  const live = new Set();
  queue.line.slice(0, SHOWN).forEach((req, i) => {
    live.add(req.id);
    const to = slot(i);
    let dot = dots.get(req.id);
    if (!dot) {
      const el = document.createElementNS(SVG, "circle");
      el.setAttribute("r", 8);
      $("line-dots").append(el);
      dot = { el, x: ease < 1 ? Math.max(8, to.x - 70) : to.x, y: to.y };
      dots.set(req.id, dot);
    }
    dot.x += (to.x - dot.x) * ease;
    dot.y += (to.y - dot.y) * ease;
    setAttrIfChanged(dot.el, "cx", dot.x.toFixed(1));
    setAttrIfChanged(dot.el, "cy", dot.y.toFixed(1));
  });
  for (const [id, dot] of dots)
    if (!live.has(id)) {
      dot.el.remove();
      dots.delete(id);
    }
  const fills = $("worker-boxes").querySelectorAll(".fill");
  queue.free.forEach((t, i) => {
    // Eased, so a fast worker glows steadily rather than flashing.
    busy[i] += ((t === Infinity ? 0 : 1) - busy[i]) * Math.min(1, ease * 0.5);
    fills[i].style.opacity = busy[i].toFixed(2);
  });
  const n = queue.line.length;
  setTextIfChanged($("line-now"), n);
  setTextIfChanged($("line-more"), n > SHOWN ? `showing the first ${SHOWN}` : "");
}
function drawTrace(s) {
  const mean = longRun(s.load, s.workers, s.even).line;
  const need = Math.max(...trace, mean, 8) * 1.1;
  if (need > traceTop || need < traceTop * 0.45)
    traceTop =
      [10, 20, 40, 60, 100, 150, 200, 400, 800, 1600].find((v) => v >= need) ?? need;
  const y = (n) => (100 - (n / traceTop) * 100).toFixed(2);
  const pts = trace
    .map((n, i) => `${((i / (POINTS - 1)) * 100).toFixed(2)},${y(n)}`)
    .join(" ");
  setAttrIfChanged(document.querySelector("#trace .line"), "points", pts);
  setAttrIfChanged(
    document.querySelector("#trace .area"),
    "points",
    `0,100 ${pts} 100,100`,
  );
  setAttrIfChanged(document.querySelector("#trace .mean"), "y1", y(mean));
  setAttrIfChanged(document.querySelector("#trace .mean"), "y2", y(mean));
  setTextIfChanged($("trace-top"), `${Math.round(traceTop)} waiting`);
  setTextIfChanged($("trace-peak"), Math.max(...trace));
}

// --- the curve and numbers ---------------------------------------------------
function curvePoints(workers, even) {
  const pts = [];
  for (let p = 0; p <= 99.5; p += 0.5) {
    const y = 1 + longRun(Math.max(p, 0.01) / 100, workers, even).wait;
    pts.push([p, Math.min(y, Y_TOP)]);
    // One worker at 96% takes 25×, the top, which floating point can put just under it.
    if (y > Y_TOP - 1e-9) break;
  }
  return pts;
}
const plot = (pts) =>
  pts.map(([x, y]) => `${x},${(100 - (y / Y_TOP) * 100).toFixed(2)}`).join(" ");

function drawAnswer() {
  const s = settings();
  const { wait, line, p95 } = longRun(s.load, s.workers, s.even);
  const total = 1 + wait,
    pct = Math.round(s.load * 100);

  setTextIfChanged($("load-out"), `${pct}% busy`);
  setAttrIfChanged(
    $("load"),
    "aria-valuetext",
    `${pct}% busy, average response ${time(total * s.ms)}`,
  );
  setTextIfChanged($("multiple"), times(total));
  setTextIfChanged($("mean"), time(total * s.ms));
  setTextIfChanged($("p95"), time(p95 * s.ms));
  setTextIfChanged($("work-part"), time(s.ms));
  setTextIfChanged($("wait-part"), time(wait * s.ms));
  $("bar-work").style.flexGrow = 1;
  $("bar-wait").style.flexGrow = wait;
  $("bar-wait").toggleAttribute("hidden", wait < 0.005);
  setTextIfChanged(
    $("burst-clear"),
    time((20 / (s.workers * (1 - s.load)) - 1) * s.ms),
  );
  setTextIfChanged($("line-mean"), count(line));

  const pts = curvePoints(s.workers, s.even),
    end = pts.at(-1)[0];
  const base = `${end},${100 - 100 / Y_TOP} 0,${100 - 100 / Y_TOP}`;
  setAttrIfChanged($("curve-line"), "points", plot(pts));
  setAttrIfChanged($("curve-wait"), "points", `${plot(pts)} ${base}`);
  const compare = s.workers !== 1 || s.even;
  setAttrIfChanged(
    $("curve-ghost"),
    "points",
    compare ? plot(curvePoints(1, false)) : "",
  );
  $("ghost-label").toggleAttribute("hidden", !compare);
  setAttrIfChanged($("marker-line"), "x1", pct);
  setAttrIfChanged($("marker-line"), "x2", pct);
  $("marker").style.left = `${pct}%`;
  $("marker").style.top = `${100 - (total / Y_TOP) * 100}%`;

  setTextIfChanged($("span-label"), time(SPAN * s.ms));
  for (const el of document.querySelectorAll(".row-load")) {
    const l = Number(el.dataset.load) / 100;
    el.querySelectorAll("td").forEach((td, i) => {
      const m = 1 + longRun(l, [1, 4, 16][i], false).wait;
      setTextIfChanged(td, `${times(m)} · ${time(m * s.ms)}`);
    });
  }

  // One server against two at half speed: same capacity, same traffic, double the work time.
  const setups = {
    one: [1, longRun(s.load, 1, s.even).wait],
    shared: [2, 2 * longRun(s.load, 2, s.even).wait],
    split: [2, 2 * longRun(s.load, 1, s.even).wait],
  };
  const longest = Math.max(...Object.values(setups).map(([w, q]) => w + q));
  setTextIfChanged(
    $("two-load"),
    `at ${pct}% busy, ${s.even ? "perfectly even" : "random"} arrivals`,
  );
  for (const [key, [w, q]] of Object.entries(setups)) {
    const tr = $(`two-${key}`);
    setTextIfChanged(tr.querySelector(".total"), time((w + q) * s.ms));
    setTextIfChanged(tr.querySelector(".wait"), time(q * s.ms));
    tr.querySelector(".w").style.width = `${(w / longest) * 100}%`;
    tr.querySelector(".q").style.width = `${(q / longest) * 100}%`;
    tr.querySelector(".q").toggleAttribute("hidden", q < 0.005);
  }

  const now = `${s.workers}/${s.even}`;
  if (now !== setup) {
    setup = now;
    restart(s);
  } else if (queue.load !== s.load) {
    queue.setLoad(s.load);
    // With no animation running, show the settled queue for the new load.
    if (paused) restart(s);
  }
  drawTrace(s);
  if (paused) drawStage(1);
}

// --- running -----------------------------------------------------------------
function frame(stamp) {
  next = nextAnimation(frame);
  const seconds = Math.min((stamp - lastFrame) / 1000, 0.1);
  lastFrame = stamp;
  let left = seconds * RATE[picked("speed")],
    sampled = false;
  while (left > 0) {
    const step = Math.min(left, SAMPLE - sinceSample);
    queue.advance(step);
    left -= step;
    sinceSample += step;
    if (sinceSample >= SAMPLE - 1e-9) {
      trace.push(queue.line.length);
      trace.shift();
      sinceSample = 0;
      sampled = true;
    }
  }
  drawStage(1 - Math.exp(-seconds * 14));
  if (sampled) drawTrace(settings());
}
// Asks for frames only while playing, so a paused page rests.
function play() {
  cancelAnimation(next);
  if (paused) return;
  next = nextAnimation((t) => {
    lastFrame = t;
    frame(t);
  });
}
function showPaused() {
  setTextIfChanged($("pause"), paused ? "Play" : "Pause");
}

document.body.addEventListener("input", (e) => {
  if (e.target.closest("#queue-bench")) drawAnswer();
});
document.body.addEventListener("click", (e) => {
  if (e.target.closest("#pause")) {
    paused = !paused;
    showPaused();
    play();
  }
  if (e.target.closest("#burst")) {
    queue.burst(20);
    trace[trace.length - 1] = queue.line.length;
    drawTrace(settings());
    if (paused) drawStage(1);
  }
  const go = e.target.closest("button[data-load]");
  if (go) {
    $("load").value = go.dataset.load;
    drawAnswer();
  }
});
// Dragging anywhere on the curve moves the same slider.
let dragging = false;
function dragTo(e) {
  const box = $("plot").getBoundingClientRect();
  $("load").value = Math.round(((e.clientX - box.left) / box.width) * 100);
  drawAnswer();
}
document.body.addEventListener("pointerdown", (e) => {
  if (e.button || !e.target.closest("#plot")) return;
  dragging = true;
  $("plot").setPointerCapture(e.pointerId);
  dragTo(e);
});
document.body.addEventListener("pointermove", (e) => {
  if (dragging) dragTo(e);
});
for (const end of ["pointerup", "pointercancel"])
  document.body.addEventListener(end, () => {
    dragging = false;
  });

document.addEventListener("lf-page-interface", () => {
  // A revision can empty what this script drew; draw it again without restarting the queue.
  if (!$("worker-boxes").firstElementChild) {
    dots.clear();
    $("line-dots").replaceChildren();
    drawWorkers(queue.free.length);
  }
  showPaused();
  drawAnswer();
  drawStage(1);
});
drawAnswer();
drawStage(1);
showPaused();
play();
