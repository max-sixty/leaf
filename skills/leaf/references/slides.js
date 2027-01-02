// A talk's slides, one at a time: slides.md says what markup this expects.
import { afterPresentation, Focus } from "/runtime/leaf.js";

const talk = () => document.getElementById("talk");
let order = [];
let laid = new Set();
let shown = sessionStorage.getItem("talk-slide");

function draw() {
  const slides = [...talk().querySelectorAll(":scope > section")];
  const ids = slides.map((slide) => slide.id);
  // A cut slide gives way to the one that came after it.
  if (!ids.includes(shown))
    shown =
      order.slice(order.indexOf(shown) + 1).find((id) => ids.includes(id)) ??
      ids.at(order.length ? -1 : 0);
  order = ids;
  for (const slide of slides) {
    slide.toggleAttribute("inert", slide.id !== shown && !laid.has(slide.id));
    if (slide.id === shown || !laid.has(slide.id)) slide.removeAttribute("hidden");
    else slide.setAttribute("hidden", "until-found");
  }
  document.getElementById("talk-count").textContent =
    `${ids.indexOf(shown) + 1} of ${ids.length}`;
  sessionStorage.setItem("talk-slide", shown);
  if (ids.some((id) => !laid.has(id))) layOut(ids);
}
// A chart draws once it has a box on screen, and would print blank from a slide that
// never had one. So each slide is laid out, out of sight, until what it holds has drawn,
// and hidden then.
async function layOut(ids) {
  const frame = () => new Promise(requestAnimationFrame);
  await afterPresentation(async () => {
    await frame();
    do await frame();
    while (talk().querySelector('[aria-busy="true"]'));
  });
  if (ids.every((id) => laid.has(id))) return;
  laid = new Set(ids);
  draw();
}
function step(by) {
  shown = order[order.indexOf(shown) + by] ?? shown;
  draw();
}

document.addEventListener("lf-page-interface", draw);
document.body.addEventListener("beforematch", ({ target }) => {
  const slide = target.closest("#talk > section");
  if (!slide) return;
  shown = slide.id;
  draw();
});
document.body.addEventListener("click", ({ target }) => {
  const press = target.closest("#talk [data-talk]")?.dataset.talk;
  if (press === "back") step(-1);
  if (press === "next") step(1);
  if (press !== "present") return;
  Focus.to(talk(), "move");
  talk().requestFullscreen();
});
// Keys typed in a field, Leaf's comment box included, are never the talk's.
document.body.addEventListener("keydown", (event) => {
  const { target, key } = event;
  const presenting = document.fullscreenElement === talk();
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (target !== document.body && !target.closest("#talk")) return;
  if (target.closest("input, textarea, select, [contenteditable]")) return;
  const keys = (arrow, ...others) =>
    key === arrow || (presenting && others.includes(key));
  if (keys("ArrowRight", "ArrowDown", "PageDown", " ")) step(1);
  else if (keys("ArrowLeft", "ArrowUp", "PageUp")) step(-1);
  // In full screen, Leaf's own keys would open what the screen hides.
  else if (!presenting || key.length > 1) return;
  event.preventDefault();
});
