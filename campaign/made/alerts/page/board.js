import { history } from "./history.js";
import { DAY, inWeek, isNight, nightly, replay } from "./replay.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const num = (n) => n.toLocaleString("en-US");
const DAYS = ["Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Mon"];
const clock = (t) => {
  const m = (t + 720) % DAY;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
// The calendar day a minute falls on, and the day whose evening its night began.
const date = (t) => {
  const d = Math.floor((t + 720) / DAY);
  return `${DAYS[d % 7]} ${d + 1} Dec`;
};
const across = (t) => `${(((t % DAY) / DAY) * 100).toFixed(2)}%`;
const names = Object.fromEntries(history.rules.map((r) => [r.id, r.name]));
const noisy = history.rules.filter((r) => r.above);

function choices() {
  const form = new FormData($("choices"));
  return Object.fromEntries(
    history.rules.map((r) => [
      r.id,
      { action: form.get(r.id), above: r.above && Number(form.get(`${r.id}-above`)) },
    ]),
  );
}

// Each week's pages a night and its misses, which are also the way to another week.
function drawTiles(now) {
  for (let week = 0; week < 4; week++) {
    const mine = now.incidents.filter((i) => inWeek(i.t, week));
    const missed = mine.filter((i) => i.paged === null).length;
    const pages = now.firings.filter((f) => f.fate === "page" && inWeek(f.t, week));
    const before = now.firings.filter((f) => f.was !== null && inWeek(f.was, week));
    $(`tile-${week + 1}`).replaceChildren(
      el("strong", { id: `tile-${week + 1}-now` }, nightly(pages.map((f) => f.t), 7).toFixed(1)),
      el("span", {}, el("span", { className: "per" }, "a night, "), `was ${nightly(before.map((f) => f.was), 7).toFixed(1)}`),
      el("span", { className: missed ? "miss" : "" }, `${missed} of ${mine.length} missed`),
    );
  }
}

// One row per night, noon to noon, with a dot where each page fell.
function drawSky(now, week) {
  const sky = $("sky");
  const scale = el("div", { className: "scale" });
  for (const h of [12, 18, 22, 2, 7, 12]) {
    const at = scale.children.length === 5 ? DAY : ((h + 12) % 24) * 60;
    scale.append(el("span", { style: `left:${(at / DAY) * 100}%` }, String(h).padStart(2, "0"), el("i", {}, ":00")));
  }
  const rows = [
    el("div", { className: "night head" }, el("span"), scale, el("b", { title: "Pages between 22:00 and 07:00" }, "night"), el("span", {}, "was")),
  ];
  for (let d = week * 7; d < week * 7 + 7; d++) {
    const here = (t) => t !== null && Math.floor(t / DAY) === d;
    const plot = el("div", { className: "plot" });
    for (const i of now.incidents.filter((i) => here(i.t))) {
      const late = i.t % DAY > DAY * 0.45;
      plot.append(
        el("span", {
          id: `bar-${i.id}`,
          className: `bar ${i.paged === null ? "missed" : ""}`,
          style: `left:${across(i.t)};width:${(i.lasts / DAY) * 100}%`,
        }),
        el("span", {
          id: `name-${i.id}`,
          className: `name ${late ? "left" : ""} ${i.paged === null ? "missed" : ""}`,
          style: late
            ? `right:calc(${100 - ((i.t % DAY) / DAY) * 100}% + 5px)`
            : `left:calc(${(((i.t % DAY) + i.lasts) / DAY) * 100}% + 5px)`,
        }, el("b", {}, i.id), el("span", { className: "what" }, ` ${i.name}`), i.paged === null ? ", missed" : ""),
      );
    }
    // Dots within 20 minutes of one another stand in separate lanes.
    const ends = [-99, -99, -99];
    for (const f of now.firings.filter((f) => here(f.t) && (f.was !== null || f.fate !== "silent"))) {
      let lane = ends.findIndex((t) => f.t - t > 20);
      if (lane < 0) lane = ends.indexOf(Math.min(...ends));
      ends[lane] = f.t;
      const at = f.peak ? `, peaked at ${num(f.peak)}${history.rules.find((r) => r.id === f.rule).above.unit}` : "";
      const dot = el("i", {
        id: `page-${f.id}`,
        className: `dot ${f.fate}`,
        title: `${names[f.rule]}, ${date(f.t)} ${clock(f.t)}${at}`,
        style: `left:${across(f.t)};--lane:${lane}`,
      });
      dot.dataset.rule = f.rule;
      plot.append(dot);
    }
    const count = (times) => times.filter((t) => here(t) && isNight(t)).length;
    rows.push(
      el("div", { className: "night", id: `night-${d + 1}` },
        el("span", {}, `${DAYS[d % 7]} ${d + 1}`),
        plot,
        el("b", {}, count(now.firings.filter((f) => f.fate === "page").map((f) => f.t))),
        el("span", {}, count(now.firings.map((f) => f.was)))),
    );
  }
  sky.replaceChildren(...rows);
}

function outcome(i) {
  if (i.paged !== null) {
    const later = i.paged - i.was;
    return [later > 0 ? "late" : "", `Paged in ${i.paged} min${later > 0 ? `, was ${i.was}` : ""}`];
  }
  return ["miss", i.ticketed === null ? "Missed, nothing fired" : "Missed, ticket only"];
}

function drawIncidents(now, week) {
  $("found").replaceChildren(
    ...now.incidents.map((i) => {
      const [tone, words] = outcome(i);
      return el("li", { id: `incident-${i.id}`, className: inWeek(i.t, week) ? "here" : "" },
        el("b", { className: `letter ${tone}` }, i.id),
        el("span", { className: "when" }, `${date(i.t)} ${clock(i.t)}`),
        el("span", { className: "what" }, i.name),
        el("span", { className: `how ${tone}` }, words));
    }),
  );
  $("letters").replaceChildren(
    ...now.incidents.map((i) =>
      el("b", { id: `letter-${i.id}`, className: `letter ${outcome(i)[0]}`, title: i.name }, i.id)),
  );
  for (const { id } of history.rules)
    $(`pips-${id}`).replaceChildren(
      ...now.incidents.map((i) => {
        const fate = i.rules[id];
        const pip = el("i", { id: `pip-${id}-${i.id}`, className: fate ? `dot ${fate}` : "none" });
        if (fate) pip.title = `${names[id]} fired during ${i.name.toLowerCase()}`;
        pip.dataset.letter = i.id;
        return pip;
      }),
    );
}

// Every climb of a noisy metric at the height it peaked, over the slider that picks one.
function drawStrips(now, picks) {
  for (const { id, above } of noisy) {
    const { min, max, today, unit } = above;
    const at = (v) => (100 * (v - min)) / (max - min);
    const picked = picks[id].above;
    const climbs = history.firings.filter((f) => f.rule === id);
    const real = (f) => history.incidents.find((i) => f.t >= i.t && f.t <= i.t + i.lasts);
    $(`strip-${id}`).replaceChildren(
      el("span", { className: "today", style: `left:${at(today)}%` }),
      ...climbs.map((f) => {
        const i = real(f);
        const x = `left:${at(f.peak).toFixed(1)}%`;
        const over = f.peak >= picked ? "over" : "under";
        return i
          ? el("b", { id: `climb-${id}-${i.id}`, className: over, style: x, title: `${i.name} peaked at ${num(f.peak)}${unit}` }, i.id)
          : el("i", { className: over, style: x });
      }),
    );
    const fired = now.firings.filter((f) => f.rule === id && f.fate !== "silent").length;
    const was = now.firings.filter((f) => f.rule === id && f.was !== null).length;
    $(`fires-${id}`).replaceChildren(el("b", {}, `above ${num(picked)}${unit}`), el("span", {}, `fires ${fired}, was ${was}`));
  }
}

function drawSummary(now, picks) {
  const decided = history.rules.filter((r) => picks[r.id].action).length;
  const nights = (times) => nightly(times, 28).toFixed(1);
  const missed = now.incidents.filter((i) => i.paged === null);
  const tickets = now.firings.filter((f) => f.fate === "ticket").length;
  $("summary").textContent =
    `${decided} of 12 decided. December: ${nights(now.firings.filter((f) => f.fate === "page").map((f) => f.t))} pages a night, ` +
    `was ${nights(now.firings.filter((f) => f.was !== null).map((f) => f.was))}; ${Math.round(tickets / 4)} tickets a week; ` +
    (missed.length ? `missed ${missed.map((i) => i.id).join(", ")}.` : "nothing missed.");
}

function draw() {
  const picks = choices();
  const now = replay(history, picks);
  const week = Number(new FormData($("scene")).get("week")) - 1;
  drawTiles(now);
  drawSky(now, week);
  drawIncidents(now, week);
  drawStrips(now, picks);
  drawSummary(now, picks);
  light(lit);
}

// Pointing at a rule lights its dots in the week.
let lit = null;
function light(rule) {
  lit = rule;
  for (const dot of $("sky").querySelectorAll(".dot")) dot.classList.toggle("lit", dot.dataset.rule === rule);
}
const ruleAt = (node) => node.closest?.("#rules [data-rule]")?.dataset.rule ?? null;
document.body.addEventListener("pointerover", (event) => light(ruleAt(event.target)));
document.body.addEventListener("focusin", (event) => {
  if (event.target.matches(":focus-visible")) light(ruleAt(event.target));
});

document.body.addEventListener("input", (event) => {
  if (event.target.closest("#alerts")) draw();
});
document.addEventListener("lf-page-interface", draw);
draw();
