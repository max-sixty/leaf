// A talk's slides, one at a time: slides.md says what markup this expects.
import { afterPresentation, Focus } from "/runtime/leaf.js";
import { setAttrIfChanged, setTextIfChanged } from "/runtime/lib/dom-diff.js";
import { nextFrame } from "/runtime/lib/frame-pass.js";
import { heldMember } from "/runtime/lib/held-member.js";

const talk = () => document.getElementById("talk");
const slides = () => [...talk().querySelectorAll(":scope > section")];
const presenting = () => document.fullscreenElement === talk();
let order = [];
let shown = sessionStorage.getItem("talk-slide");
let notes = true;
let started = 0;
let laid = false;
let revision = 0;
const write = (id, text) => setTextIfChanged(document.getElementById(id), text);

function draw() {
  const ids = slides().map((slide) => slide.id);
  // A cut slide gives way to the one that came after it.
  shown = heldMember(shown, order, ids) ?? ids[0];
  order = ids;
  for (const slide of slides()) {
    slide.toggleAttribute("inert", slide.id !== shown && !laid);
    const open = slide.id === shown || !laid;
    setAttrIfChanged(slide, "hidden", open ? null : "until-found");
  }
  talk().toggleAttribute("data-bare", !notes);
  write("talk-count", `${ids.indexOf(shown) + 1} of ${ids.length}`);
  sessionStorage.setItem("talk-slide", shown);
  tick();
}
// The time since Present, and when the plan leaves the slide shown, for the speaker alone.
function tick() {
  const clock = (seconds) =>
    `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  const planned = slides()
    .slice(0, order.indexOf(shown) + 1)
    .reduce((sum, slide) => sum + Number(slide.dataset.minutes ?? 0), 0);
  const spent = clock((Date.now() - started) / 1000);
  const plan = planned ? `, move on by ${clock(planned * 60)}` : "";
  write("talk-clock", presenting() && notes ? spent + plan : "");
}
setInterval(tick, 1000);

// A chart draws once it has a box on screen, and would print blank from a slide that
// never had one. So each revision's slides are laid out, out of sight, until what they
// hold has drawn. One that holds more than fits is reported then, and hidden.
async function layOut() {
  const of = ++revision;
  const frame = () => new Promise(nextFrame);
  await afterPresentation(async () => {
    await frame();
    do await frame();
    while (talk().querySelector('[aria-busy="true"]'));
  });
  if (of !== revision) return;
  for (const slide of slides()) {
    const aside = slide.querySelector(":scope > aside");
    if (aside) aside.style.display = "none";
    const { scrollWidth, scrollHeight, clientWidth, clientHeight } = slide;
    if (scrollWidth > clientWidth + 1 || scrollHeight > clientHeight + 1)
      reportError(
        new Error(
          `Slide ${slide.id} is ${clientWidth} by ${clientHeight}px and holds ${scrollWidth} by ${scrollHeight}px: the rest is cut off`,
        ),
      );
    if (aside) aside.style.display = "";
  }
  laid = true;
  draw();
}
document.addEventListener("lf-page-interface", () => {
  laid = false;
  draw();
  layOut();
});
document.body.addEventListener("beforematch", ({ target }) => {
  const slide = target.closest("#talk > section");
  if (!slide) return;
  shown = slide.id;
  draw();
});

const acts = {
  back: () => (shown = order[order.indexOf(shown) - 1] ?? shown),
  next: () => (shown = order[order.indexOf(shown) + 1] ?? shown),
  notes: () => (notes = !notes),
  present() {
    started = Date.now();
    talk().requestFullscreen();
  },
};
function act(name) {
  acts[name]();
  draw();
}
document.body.addEventListener("click", ({ target }) => {
  const name = target.closest("#talk [data-talk]")?.dataset.talk;
  if (!name) return;
  // So that the next Space turns the slide, and doesn't press the button again.
  Focus.to(talk(), "move");
  act(name);
});
// A key goes to what has the focus, so a field, a tab or a chart in a slide keeps its own,
// and a button in the bar keeps Space.
// N hides the notes from wherever it isn't a letter, as someone shares the screen.
document.body.addEventListener("keydown", (event) => {
  const { target, key } = event;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const own = target === document.body || target === talk();
  const bar = key !== " " && target.closest(".talk-bar");
  const hides =
    key === "n" && !target.closest("input, textarea, select, [contenteditable]");
  if (!own && !bar && !hides) return;
  const keys = (arrow, ...others) =>
    key === arrow || (presenting() && others.includes(key));
  if (keys("ArrowRight", "ArrowDown", "PageDown", " ")) act("next");
  else if (keys("ArrowLeft", "ArrowUp", "PageUp")) act("back");
  else if (presenting() && key === "n") act("notes");
  // In full screen, Leaf's own keys would open what the screen hides.
  else if (!presenting() || key.length > 1) return;
  event.preventDefault();
});
