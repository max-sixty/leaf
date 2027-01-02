const $ = (id) => document.getElementById(id);
const NAMES = { shapes: "gray shapes", spinner: "spinner" };
const less = matchMedia("(prefers-reduced-motion: reduce)");

function settings() {
  const field = (name) => $("loading").getAttribute(`data-lf-playground-field-${name}`);
  const number = (name, id) => Number(field(name) ?? $(id).value);
  return {
    first: field("first"),
    arrive: field("arrive"),
    delay: number("delay_ms", "delay") / 1000,
    cycle: number("cycle_s", "speed"),
    wait: number("load_s", "wait"),
    still: less.matches && field("motion") !== "true",
  };
}

const seconds = (n) => `${Number(n.toFixed(2))} s`;

function plan({ first, delay, wait }) {
  if (first === "nothing") return `Empty for ${seconds(wait)}, then the posts.`;
  if (delay >= wait) return `Empty for ${seconds(wait)}, then the posts. The ${NAMES[first]} never ${first === "shapes" ? "show" : "shows"}.`;
  const shown = `${NAMES[first]} for ${seconds(wait - delay)}, then the posts.`;
  return delay ? `Empty for ${seconds(delay)}, ${shown}` : shown[0].toUpperCase() + shown.slice(1);
}

let timers = [];
const after = (s, run) => timers.push(setTimeout(run, s * 1000));
const stop = () => { timers.forEach(clearTimeout); timers = []; };

function load() {
  stop();
  const now = settings();
  const screen = $("screen");
  const phase = (name) => { screen.dataset.phase = name; };
  screen.dataset.first = now.first;
  screen.dataset.arrive = now.still ? "appear" : now.arrive;
  screen.toggleAttribute("data-still", now.still);
  screen.style.setProperty("--cycle", `${now.cycle}s`);
  delete screen.dataset.shown;
  $("posts").scrollTop = 0;
  $("posts").setAttribute("aria-busy", "true");
  phase("blank");
  if (now.first !== "nothing" && now.delay < now.wait) {
    const show = () => { phase("wait"); screen.dataset.shown = ""; };
    if (now.delay) after(now.delay, show);
    else {
      // Empty for one layout, so the motion starts from its beginning.
      void screen.offsetWidth;
      show();
    }
  }
  after(now.wait, () => {
    phase("arrive");
    $("posts").removeAttribute("aria-busy");
  });
  after(now.wait + 1.2, () => { delete screen.dataset.phase; });
}

let last;
let settle;
function draw() {
  const now = settings();
  const key = JSON.stringify(now);
  $("plan").textContent = plan(now);
  // With nothing to show, there is nothing to hold back or to move.
  for (const id of ["delay", "speed"]) $(id).disabled = now.first === "nothing";
  $("motion").hidden = !less.matches;
  if (key === last) return;
  const opening = last === undefined;
  last = key;
  clearTimeout(settle);
  // A slider on the move loads once it rests.
  settle = setTimeout(load, opening ? 0 : 200);
}

const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe($("loading"), { attributes: true });
  draw();
});
less.addEventListener("change", draw);
document.body.addEventListener("click", (event) => {
  if (!event.target.closest("#load")) return;
  clearTimeout(settle);
  load();
});
