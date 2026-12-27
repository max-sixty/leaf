// The CSS built here is the CSS that goes into drawer.css, so the preview is the result.
const host = () => document.getElementById("feel");
const field = (name) => host().getAttribute(`data-lf-playground-field-${name}`);
const round = (n) => Number(n.toFixed(3));

function motion() {
  const launch = Number(field("launch")) / 100;
  return {
    open: Number(field("time")),
    close: Number(field("close")),
    scrim:
      field("scrim") === "sooner" ? [150, "ease-out"] : [Number(field("time")), "ease"],
    // launch 0 with no overshoot is exactly the browser's `ease`
    curve: [
      0.25 - 0.15 * launch,
      0.1 + 0.8 * launch,
      0.25 - 0.15 * launch,
      1 + Number(field("overshoot")) / 100,
    ].map(round),
  };
}

function css({ open, close, curve, scrim }, slow) {
  return `
.drawer { transition: transform ${close * slow}ms ease; }
.scrim { transition: opacity ${close * slow}ms ease; }
.drawer-open .drawer { transition: transform ${open * slow}ms cubic-bezier(${curve.join(", ")}); }
.drawer-open .scrim { transition: opacity ${scrim[0] * slow}ms ${scrim[1]}; }
.drawer-open .pay { animation-duration: ${Math.max(500, open) * slow}ms; }
.drawer::after { content: ""; position: absolute; inset: calc(100% - 2px) 0 auto; height: 50vh; background: inherit; }`;
}

const EXISTING = {
  open: 300,
  close: 300,
  curve: [0.25, 0.1, 0.25, 1],
  scrim: [300, "ease"],
};
const frameDoc = (id) => {
  const doc = document.getElementById(id)?.contentDocument;
  return doc?.querySelector(".drawer") ? doc : null;
};

function style(id, text) {
  const doc = frameDoc(id);
  if (!doc) return;
  let tag = doc.getElementById("tuned");
  if (!tag) {
    tag = doc.createElement("style");
    tag.id = "tuned";
    doc.head.append(tag);
  }
  if (tag.textContent !== text) tag.textContent = text;
}

// Jump shut without animating, then press the page's own Basket button.
function replay(ids) {
  for (const id of ids) {
    const doc = frameDoc(id);
    if (!doc) continue;
    const parts = doc.querySelectorAll(".drawer, .scrim");
    parts.forEach((part) => (part.style.transition = "none"));
    doc.querySelector(".scrim").click();
    doc.querySelector(".drawer").getBoundingClientRect();
    parts.forEach((part) => (part.style.transition = ""));
    doc.querySelector(".drawer").getBoundingClientRect();
    doc.querySelector(".basket-button").click();
  }
}

const SPAN = 900; // ms across the graph
function trace({ open, curve: [x1, y1, x2, y2] }) {
  const at = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  let d = "";
  for (let i = 0; i <= 50; i++) {
    const t = i / 50;
    d += `${i ? "L" : "M"}${(((at(x1, x2, t) * open) / SPAN) * 240).toFixed(1)} ${(100 - at(y1, y2, t) * 76).toFixed(1)}`;
  }
  return `${d}L240 24`;
}

function plot(selector, d) {
  const path = document.querySelector(selector);
  if (path.getAttribute("d") !== d) path.setAttribute("d", d);
}

// Restored settings also change the fields on load; only a hand on the controls replays.
let touched = false;
for (const kind of ["pointerdown", "keydown"])
  document.body.addEventListener(
    kind,
    (event) => {
      if (event.target.closest?.("#feel")) touched = true;
    },
    true,
  );

let last = "";
let timer;
function draw() {
  if (!host() || field("time") === null) return;
  document.querySelectorAll(".phone iframe").forEach(watchOrder);
  const now = motion();
  const slow = field("speed") === "quarter" ? 4 : 1;
  style("frame-existing", slow === 1 ? "" : css(EXISTING, slow));
  style("frame-proposed", css(now, slow));
  plot("#curve .was", trace(EXISTING));
  plot("#curve .now", trace(now));
  // Replay when the opening changes, once the hand pauses.
  const key = JSON.stringify([now.open, now.curve, now.scrim]);
  if (touched && last && key !== last) {
    clearTimeout(timer);
    timer = setTimeout(() => replay(["frame-proposed"]), 140);
  }
  last = key;
}

// A press inside a phone goes to the bakery's page, so while Alt is held the phones let
// presses through, and Alt-click comments on the phone rather than closing its drawer.
const POINTING = ["keydown", "keyup", "pointermove"];
const point = (event) =>
  document.getElementById("feel-stage").classList.toggle("pointing", event.altKey);
for (const kind of POINTING) document.body.addEventListener(kind, point, true);

// Order does nothing in drawer.html yet, so the caption says when a tap reaches it.
function watchOrder(frame) {
  const doc = frameDoc(frame.id);
  if (!doc || doc.watched) return;
  doc.watched = true;
  for (const kind of POINTING) doc.addEventListener(kind, point, true);
  // A press leaves the reader's place on the page. Were it to move into the phone, a
  // reload would open that phone's comments over the other one.
  doc.addEventListener("mousedown", (event) => event.preventDefault());
  doc.addEventListener("click", (event) => {
    const phone = frame.closest(".phone");
    if (event.target.closest(".pay")) phone.classList.add("ordered");
    else if (event.target.closest(".basket-button, .scrim, .handle"))
      phone.classList.remove("ordered");
  });
}

// How tall the drawers stand where they are pinned.
function measure() {
  const stage = document.getElementById("feel-stage");
  const pinned = getComputedStyle(stage).position === "sticky";
  const height = `${pinned ? stage.offsetHeight : 0}px`;
  document.body.style.setProperty("--feel-pinned", height);
}
const heights = new ResizeObserver(measure);

const observer = new MutationObserver(draw);
function start() {
  if (!host()) return;
  observer.observe(host(), { attributes: true });
  measure();
  heights.observe(document.getElementById("feel-stage"));
  for (const id of ["frame-existing", "frame-proposed"])
    document.getElementById(id).onload = draw;
  draw();
}
document.addEventListener("lf-page-interface", start);
document.body.addEventListener("click", (event) => {
  if (event.target.closest?.("#play-both"))
    replay(["frame-existing", "frame-proposed"]);
});
