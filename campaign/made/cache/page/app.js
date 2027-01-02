import * as S from "./sim.js";

const $ = (id) => document.getElementById(id);
const day = S.makeDay();
const POLICIES = [
  ["everyone", "Everyone reads the database"],
  ["one-waits", "One reads, the rest wait"],
  ["serve-old", "One reads, the rest get the old copy"],
];

// ---- words for numbers
const count = (n) => Math.round(n).toLocaleString("en-US");
const percent = (x) => `${(x * 100).toFixed(1)}%`;
const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
function span(s) {
  if (s < 1) return s > 0 ? "under 1 s" : "0 s";
  s = Math.floor(s);
  const [h, m, r] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  if (h) return `${h} h${m ? ` ${m} min` : ""}`;
  return [m && `${m} min`, r && `${r} s`].filter(Boolean).join(" ");
}
const wait = (s) => (s > 30 ? "over 30 s" : `${s.toFixed(2)} s`);
const clock = (t, seconds) =>
  [t / 3600, (t / 60) % 60, ...(seconds ? [t % 60] : [])]
    .map((v) => String(Math.floor(v)).padStart(2, "0"))
    .join(":");

// ---- replays, each kept once made
const made = new Map();
function replay(o) {
  const key = [o.policy, o.lifetime, o.entries, o.policy === "serve-old" ? o.grace : 0].join();
  if (!made.has(key)) made.set(key, S.replay(day, o));
  return made.get(key);
}

function settings() {
  const f = $("settings").elements;
  return {
    lifetime: +f.lifetime_seconds.value,
    entries: +f.max_entries.value,
    policy: f.on_expiry.value,
    grace: +f.serve_old_seconds.value,
  };
}

// ---- the day's charts
const VIEWS = { day: [0, S.DAY, 300], sale: [S.NOON - 900, S.NOON + 2700, 15] };
let shown; // { from, to, step, load, demand, hit, stale }
let hover = -1;

function bins(result) {
  const name = $("view").elements.window.value;
  const [from, to, step] = VIEWS[name];
  const out = { name, from, to, step, load: [], demand: [], hit: [], stale: [] };
  const { reads, hits, wrong } = result.perSecond;
  for (let a = from; a < to; a += step) {
    let load = 0, demand = 0, views = 0, hit = 0, stale = 0;
    for (let s = a; s < a + step; s++) {
      load = Math.max(load, reads[s]);
      demand = Math.max(demand, day.views[s]);
      stale = Math.max(stale, wrong[s]);
      views += day.views[s];
      hit += hits[s];
    }
    out.load.push(load);
    out.demand.push(demand);
    out.hit.push(views ? hit / views : null);
    out.stale.push(stale);
  }
  return out;
}

const LEFT = 52;
const RIGHT = 6;
const axisSpan = (s) => (s === 0 ? "0" : span(s));

function plot(id, { height, max, ticks, tick, draw, axis }) {
  const box = $(`plot-${id}`);
  const width = box.clientWidth;
  if (!width) return;
  const { from, to, step, name } = shown;
  const x = (t) => LEFT + ((t - from) / (to - from)) * (width - LEFT - RIGHT);
  const top = 8;
  const y = (v) => top + (1 - v / max) * (height - top);
  const path = (values, mid = true) => {
    let d = "";
    values.forEach((v, i) => {
      if (v !== null) d += `${d ? "L" : "M"}${x(from + (i + (mid ? 0.5 : 0)) * step).toFixed(1)} ${y(v).toFixed(1)}`;
    });
    return d;
  };
  let svg = `<rect class="saleband" x="${x(S.NOON)}" y="${top}" width="${x(Math.min(to, S.SALE_END)) - x(S.NOON)}" height="${height - top}"/>`;
  for (const v of ticks)
    svg += `<line class="${v ? "grid" : "base"}" x1="${LEFT}" x2="${width - RIGHT}" y1="${y(v)}" y2="${y(v)}"/><text x="${LEFT - 7}" y="${y(v) + 4}" text-anchor="end">${tick(v)}</text>`;
  svg += draw({ x, y, path, width, height });
  const gap = name === "day" ? (width < 500 ? 21600 : 10800) : width < 500 ? 1200 : 600;
  if (axis)
    for (let t = Math.ceil(from / gap) * gap; t <= to; t += gap)
      svg += `<text x="${x(t)}" y="${height + 17}" text-anchor="${t === to ? "end" : t === from ? "start" : "middle"}">${clock(t)}</text>`;
  svg += `<line class="cross" id="${id}-cross" y1="${top}" y2="${height}" visibility="hidden"/>`;
  const w = (width - LEFT - RIGHT) / shown.load.length;
  shown.load.forEach((_, i) => {
    const t = from + i * step;
    svg += `<rect class="bin" id="${id}-${clock(t, step < 60).replaceAll(":", "")}" data-bin="${i}" x="${(LEFT + i * w).toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${height}"/>`;
  });
  const full = height + (axis ? 24 : 4);
  box.innerHTML = `<svg viewBox="0 0 ${width} ${full}" height="${full}" role="img" aria-label="${$(`chart-${id}`).querySelector("b").textContent} through the ${name === "day" ? "day" : "hour around noon"}">${svg}</svg>`;
}

function drawDay(result) {
  shown = bins(result);
  if (hover >= shown.load.length) hover = -1;
  const every = shown.name === "day" ? "5 minutes" : "15 seconds";
  $("load-per").textContent = `busiest second in each ${every}`;

  // The scale always runs to the busiest second without a cache, so settings compare by eye.
  plot("load", {
    height: 170, max: 500, ticks: [0, 250, 500], tick: count,
    draw: ({ x, y, path, width, height }) => {
      const line = path(shown.load);
      const end = x(shown.to - shown.step / 2);
      return `<path class="ghost" d="${path(shown.demand)}"/>
        <path d="${line}L${end} ${height}L${x(shown.from + shown.step / 2)} ${height}Z" fill="var(--read)" opacity=".12"/>
        <line class="ref" x1="${LEFT}" x2="${width - RIGHT}" y1="${y(S.LIMIT)}" y2="${y(S.LIMIT)}"/>
        <path d="${line}" fill="none" stroke="var(--read)" stroke-width="2" stroke-linejoin="round"/>
        <text class="halo" x="${LEFT + 6}" y="${y(S.LIMIT) - 6}">limit ${S.LIMIT}</text>
        <text class="halo" x="${x(shown.name === "day" ? S.NOON + 900 : S.NOON + 1000) + 6}" y="${y(330)}">without a cache</text>
        <text class="halo" x="${shown.name === "day" ? x(S.SALE_END) + 6 : width - RIGHT - 4}" y="${y(500) + 15}" text-anchor="${shown.name === "day" ? "start" : "end"}">sale</text>`;
    },
  });
  plot("hit", {
    height: 105, max: 1, ticks: [0, 0.5, 1], tick: (v) => `${v * 100}%`,
    draw: ({ path }) => `<path d="${path(shown.hit)}" fill="none" stroke="var(--cached)" stroke-width="2" stroke-linejoin="round"/>`,
  });
  const most = Math.round(result.canBeWrong);
  plot("stale", {
    height: 105, max: most * 1.25, ticks: [0, most], tick: axisSpan, axis: true,
    draw: ({ x, y, width }) => {
      const w = Math.max(1, x(shown.step) - x(0) - 0.5);
      return shown.stale
        .map((v, i) => (v ? `<rect x="${x(shown.from + i * shown.step).toFixed(1)}" y="${y(v).toFixed(1)}" width="${w.toFixed(1)}" height="${(y(0) - y(v)).toFixed(1)}" fill="var(--old)"/>` : ""))
        .join("") +
        `<line class="ref" x1="${LEFT}" x2="${width - RIGHT}" y1="${y(most)}" y2="${y(most)}"/>
         <text class="halo" x="${LEFT + 6}" y="${y(most) - 6}">longest these settings allow</text>`;
    },
  });
  point(hover);
}

function point(i) {
  hover = i;
  const width = $("plot-load").clientWidth;
  const { from, step, load, demand, hit, stale } = shown;
  for (const id of ["load", "hit", "stale"]) {
    const line = $(`${id}-cross`);
    if (!line) return;
    const at = LEFT + ((i + 0.5) / load.length) * (width - LEFT - RIGHT);
    line.setAttribute("x1", at);
    line.setAttribute("x2", at);
    line.setAttribute("visibility", i < 0 ? "hidden" : "visible");
  }
  const t = clock(from + i * step, step < 60);
  $("load-read").textContent = i < 0 ? "" : `${t}: ${load[i]} (${demand[i]} without a cache)`;
  $("hit-read").textContent = i < 0 ? "" : `${t}: ${hit[i] === null ? "no views" : percent(hit[i])}`;
  $("stale-read").textContent = i < 0 ? "" : `${t}: ${stale[i] ? span(stale[i]) : "none"}`;
}

// ---- numbers
function drawResults(o, r) {
  const ofAll = Math.round((100 * r.totalReads) / r.views);
  $("hit").textContent = percent(r.hitRate);
  $("load").innerHTML = `${count(r.busiest)} <small>reads</small>`;
  $("stale").textContent = span(r.canBeWrong);
  const hit =
    `${plural(r.waits, "view")} waited for the database, ${wait(r.longestWait)} at worst.` +
    (r.old ? ` ${percent(r.old / r.views)} got the old copy.` : "");
  const load =
    (r.overloaded
      ? `<span class="over">⚠ Over its limit of ${S.LIMIT}</span> for ${plural(r.overloaded, "second")}.`
      : `At ${clock(r.busiestAt, true)}, under its limit of ${S.LIMIT}.`) +
    ` ${count(r.totalReads)} reads in the day, ${ofAll}% of the number without a cache.`;
  const stale = r.wrongViews
    ? `On this day ${plural(r.wrongViews, "view")} showed a wrong price, the worst ${span(r.longestWrong)} after it changed.`
    : "No view showed a wrong price on this day.";
  $("hit-sub").textContent = $("hit-note").textContent = hit;
  $("load-sub").innerHTML = $("load-note").innerHTML = load;
  $("stale-sub").textContent = $("stale-note").textContent = stale;

  const choice = POLICIES.find(([p]) => p === o.policy)[1].toLowerCase();
  $("summary").textContent =
    `${span(o.lifetime)}, ${count(o.entries)} entries, ${choice}` +
    (o.policy === "serve-old" ? ` for up to ${span(o.grace)}` : "") +
    `. On this day: ${percent(r.hitRate)} hit rate, ${r.busiest} reads in the busiest second, prices up to ${span(r.canBeWrong)} out of date.`;

  let rows = "";
  for (let h = 0; h < 24; h++) {
    let views = 0, hits = 0, reads = 0, busy = 0, wrong = 0;
    for (let s = h * 3600; s < (h + 1) * 3600; s++) {
      views += day.views[s];
      hits += r.perSecond.hits[s];
      reads += r.perSecond.reads[s];
      busy = Math.max(busy, r.perSecond.reads[s]);
      wrong = Math.max(wrong, r.perSecond.wrong[s]);
    }
    rows += `<tr id="hour-${h}"><td>${clock(h * 3600)}</td><td>${count(views)}</td><td>${percent(hits / views)}</td><td>${count(reads)}</td><td>${busy}</td><td>${wrong ? span(wrong) : "none"}</td></tr>`;
  }
  $("hour-rows").innerHTML = rows;
}

// ---- one expiry, three ways
const KIND = ["answered from the cache", "given the old copy", "read the database", "waited for someone else’s read"];
const COLOR = ["var(--cached)", "var(--old)", "var(--read)", "var(--waited)"];
const BEFORE = 0.15;
const AFTER = 0.65;

function drawThree(o) {
  const results = POLICIES.map(([policy]) => replay({ ...o, policy }));
  const most = Math.max(30, ...results.map((r) => r.closeUp?.views.length ?? 0));
  const width = parseFloat(getComputedStyle($("three")).gridTemplateColumns) - 26;
  const height = 230;
  const x = (t) => 1 + ((Math.min(t, AFTER) + BEFORE) / (BEFORE + AFTER)) * (width - 2);
  const row = height / most;
  $("three").innerHTML = POLICIES.map(([policy, name], k) => {
    const r = results[k];
    const c = r.closeUp;
    let svg = "";
    if (c) {
      svg += `<line class="base" x1="${x(0)}" x2="${x(0)}" y1="0" y2="${height}"/>`;
      c.views.forEach((v, i) => {
        const y = (i * row).toFixed(1);
        const h = Math.max(1, row - 0.8).toFixed(1);
        const ms = Math.round((v.end - v.at) * 1000);
        const bar = (from, to, color) =>
          `<rect x="${x(from).toFixed(1)}" y="${y}" width="${Math.max(4, x(to) - x(from)).toFixed(1)}" height="${h}" fill="${color}"/>`;
        svg += `<g id="${policy}-view-${i}"><title>${KIND[v.kind]}${v.refresh ? `, and started the one read (${ms} ms)` : v.kind > 1 ? `, ${ms} ms` : " at once"}</title>`;
        if (v.kind > 1 || v.refresh) svg += bar(v.at, v.end, COLOR[v.refresh ? 2 : v.kind]);
        if (v.kind < 2) svg += `<rect x="${x(v.at).toFixed(1)}" y="${y}" width="4" height="${h}" fill="${COLOR[v.kind]}"/>`;
        svg += "</g>";
      });
      svg += `<text x="${x(0)}" y="${height + 16}" text-anchor="middle">expires</text><text x="${x(0.25)}" y="${height + 16}" text-anchor="middle">+0.25 s</text><text x="${x(0.5)}" y="${height + 16}" text-anchor="middle">+0.5 s</text>`;
    } else svg = `<text x="0" y="20">It doesn’t expire after noon.</text>`;
    const sent = c ? c.views.filter((v) => v.kind === S.READ || v.refresh).length : 0;
    const facts = [
      ["Reads for this expiry", c ? sent : "none"],
      ["Busiest second, all day", r.busiest],
      ["Longest wait", wait(r.longestWait)],
      ["Hit rate", percent(r.hitRate)],
      ["Price out of date", `up to ${span(r.canBeWrong)}`],
    ];
    return `<article class="choice${policy === o.policy ? " mine" : ""}" id="choice-${policy}">
      <h3>${name}<em>${c ? `At ${clock(c.at, true)}` : "No expiry to show"}${policy === o.policy ? " · your setting" : ""}</em></h3>
      <svg viewBox="0 0 ${width} ${height + 20}" height="${height + 20}" role="img" aria-label="${c ? `${c.views.length} shoppers around one expiry; ${sent} of them read the database` : "No expiry after noon"}">${svg}</svg>
      <dl>${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join("")}</dl>
    </article>`;
  }).join("");
}

// ---- keep it all in step with the form
let drawn = "";
let later;
function draw(force) {
  const o = settings();
  $("grace").disabled = o.policy !== "serve-old";
  const key = JSON.stringify([o, $("view").elements.window.value]);
  if (key === drawn && force !== true) return;
  drawn = key;
  const r = replay(o);
  drawResults(o, r);
  drawDay(r);
  // The other two choices take a moment longer, so they follow the numbers above.
  clearTimeout(later);
  later = setTimeout(() => drawThree(o), made.size > 1 ? 120 : 0);
}

const watch = new MutationObserver(() => draw());
let lastWidth = 0;
const resize = new ResizeObserver(() => {
  const width = $("day").clientWidth;
  if (width === lastWidth) return;
  lastWidth = width;
  draw(true);
});
document.addEventListener("lf-page-interface", () => {
  watch.observe($("cache"), { attributes: true });
  resize.observe($("day"));
  draw(true);
});
document.body.addEventListener("input", (e) => {
  if (e.target.closest("#settings, #view")) draw();
});
document.body.addEventListener("pointermove", (e) => {
  const bin = e.target.closest?.("#day .bin");
  if (bin) point(+bin.dataset.bin);
  else if (hover >= 0 && !document.activeElement?.closest("#day figure")) point(-1);
});
document.body.addEventListener("keydown", (e) => {
  const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!move || e.altKey || e.metaKey || e.ctrlKey || !e.target.matches?.("#day figure")) return;
  e.preventDefault();
  const n = shown.load.length;
  const by = e.shiftKey ? 12 : 1;
  point(hover < 0 ? Math.floor(n / 2) : Math.max(0, Math.min(n - 1, hover + move * by)));
});
