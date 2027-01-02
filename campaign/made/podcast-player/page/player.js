// Draws both previews from the playground's settings and one pretend playback position.
const LENGTH = 2520;
const CHAPTERS = [[0, "Leaving at five"], [312, "Thirty-one years"], [941, "How the lamp works"], [1508, "The letter"], [2105, "Switching it off"]];
const SPEEDS = [1, 1.25, 1.5, 2];
let at = 1043, playing = false, speed = 1;

const $ = (id) => document.getElementById(id);
const host = () => $("player");
const field = (name) => host().getAttribute(`data-lf-playground-field-${name}`) ?? "";
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const chapterAt = () => CHAPTERS.findLastIndex(([start]) => start <= at);
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

const ARROW = `<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 5.5A13 13 0 1 1 6.7 12"/><path d="M22 1.5l-4 4 4 4"/></svg>`;
const icon = (playing) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${playing ? "M6 4h4v16H6zM14 4h4v16h-4z" : "M7 4l13 8-13 8z"}"/></svg>`;

function drawSettings() {
  const parts = field("bar").split(/[\s,]+/);
  for (const node of host().querySelectorAll("[data-part]")) node.hidden = !parts.includes(node.dataset.part);
  $("player-box").classList.toggle("small", Number(field("cover")) <= 136);
  const list = $("player-chapters");
  list.hidden = field("chapters") === "hidden";
  if (!list.children.length)
    list.innerHTML = CHAPTERS.map(([start, name], i) =>
      `<li id="chapter-${i + 1}"><button type="button" data-start="${start}"><span>${name}</span><time>${clock(start)}</time></button></li>`).join("");
  for (const way of ["back", "forward"]) {
    const seconds = field(way);
    for (const button of host().querySelectorAll(`[data-do="${way}"]`)) {
      if (!button.firstElementChild) button.innerHTML = `${ARROW}<span></span>`;
      button.firstElementChild.style.transform = way === "forward" ? "scaleX(-1)" : "";
      setText(button.lastElementChild, seconds);
      button.setAttribute("aria-label", `Skip ${way} ${seconds} seconds`);
    }
  }
  drawPosition();
}

function drawPosition() {
  const now = chapterAt(), parts = field("bar").split(/[\s,]+/);
  const left = `${clock(LENGTH - at)} left`;
  const scrub = $("player-scrub");
  scrub.value = at;
  scrub.setAttribute("aria-valuetext", clock(at));
  setText(host().querySelector("[data-now]"), clock(at));
  setText(host().querySelector("[data-left]"), left);
  setText($("bar-meta"), [parts.includes("chapter") && CHAPTERS[now][1], parts.includes("time") && left].filter(Boolean).join(" · "));
  $("bar-line").firstElementChild.style.inlineSize = `${(at / LENGTH) * 100}%`;
  [...$("player-chapters").children].forEach((row, i) => row.firstElementChild.setAttribute("aria-current", String(i === now)));
  for (const button of host().querySelectorAll('[data-do="play"]')) {
    if (button.dataset.playing !== String(playing)) {
      button.dataset.playing = playing;
      button.innerHTML = icon(playing);
      button.setAttribute("aria-label", playing ? "Pause" : "Play");
    }
  }
  for (const button of host().querySelectorAll('[data-do="speed"]')) {
    setText(button, `${speed}×`);
    button.setAttribute("aria-label", `Speed ${speed}×`);
  }
}

const go = (to) => { at = Math.min(LENGTH, Math.max(0, to)); if (at === LENGTH) playing = false; drawPosition(); };

document.body.addEventListener("click", (event) => {
  const button = event.target.closest?.("#stage button");
  if (!button) return;
  if (button.dataset.start) return go(Number(button.dataset.start));
  const act = button.dataset.do;
  if (act === "back") go(at - Number(field("back")));
  if (act === "forward") go(at + Number(field("forward")));
  if (act === "speed") { speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; drawPosition(); }
  if (act === "play") { if (!playing && at === LENGTH) at = 0; playing = !playing; drawPosition(); }
});
document.body.addEventListener("input", (event) => {
  if (event.target.id === "player-scrub") go(Number(event.target.value));
});
setInterval(() => { if (playing) go(at + speed / 4); }, 250);

const observer = new MutationObserver(drawSettings);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  drawSettings();
});
