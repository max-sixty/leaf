const $ = (id) => document.getElementById(id);
const COLORS = ["blue", "red", "green"], HEX = ["#153f8f", "#a3161b", "#07552d"];
const SIZE_MIN = 18, SIZE_MAX = 60, MM_PER_PT = 25.4 / 72, PX = 4;
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const field = (name) => {
  const set = $("poster").getAttribute("data-lf-playground-field-" + name);
  if (set !== null) return set;
  const el = $("poster-form").elements[name] ?? $("view-form").elements[name];
  return el?.value ?? "";
};

function parse(text, bad) {
  const out = [];
  for (const word of text.split(/[\s,;]+/).filter(Boolean)) {
    const m = word.match(/^(\d{1,2})[:.]?(\d{2})$/);
    if (m && +m[1] < 24 && +m[2] < 60) out.push(+m[1] * 60 + +m[2]);
    else bad.push(word);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

function readStop() {
  const bad = [];
  const routes = [1, 2, 3].map((i) => ({
    no: field(`r${i}no`).trim(), to: field(`r${i}to`).trim(), c: COLORS[i - 1], hex: HEX[i - 1], i,
    via: field(`r${i}via`).split(",").map((s) => s.trim()).filter(Boolean),
    times: parse(field(`r${i}times`), bad), sun: parse(field(`r${i}sun`), bad),
  })).filter((r) => r.no || r.times.length);
  return { name: field("stop").trim(), routes, bad };
}

/* ---- the poster ---- */
const time = (t, clock) => {
  const h = Math.floor(t / 60), m = String(t % 60).padStart(2, "0");
  return clock === "24" ? `<span class="tm">${String(h).padStart(2, "0")}:${m}</span>`
    : `<span class="tm">${h % 12 || 12}:${m}<i>${h < 12 ? "am" : "pm"}</i></span>`;
};
const badge = (r) => `<span class="badge ${r.c}">${esc(r.no)}</span>`;
const times = (list, clock) => `<div class="times">${list.map((t) => time(t, clock)).join("")}</div>`;

function map(routes, id) {
  const rows = routes.length, mid = ((rows - 1) * 26) / 2 + 10;
  const label = (words, x, y, bold) => {
    const parts = words.split(" ");
    const lines = words.length > 9 && parts.length > 1 ? [parts.slice(0, -1).join(" "), parts.at(-1)] : [words];
    return lines.map((l, k) => `<text x="${x}" y="${y + 10.6 + k * 6.8}" text-anchor="middle" font-weight="${bold ? 800 : 500}">${esc(l)}</text>`).join("");
  };
  return `<svg id="${id}-map" viewBox="0 0 269 82" font-size="7" role="img" aria-label="Map of the routes from this stop">${
    routes.map((r, k) => {
      const y = 10 + k * 26, stops = [...r.via, r.to], step = 203 / stops.length;
      const x = (n) => 66 + step * (n + 0.5);
      return `<g id="${id}-map-${r.i}"><path d="M30 ${mid} C40 ${mid} 36 ${y} 48 ${y} H${x(stops.length - 1)}" fill="none" stroke="${r.hex}" stroke-width="3.4"/>
        <rect x="46" y="${y - 6}" width="${8 + r.no.length * 4.5}" height="12" rx="1.6" fill="${r.hex}"/><text x="${50 + r.no.length * 2.25}" y="${y + 3.4}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#fff">${esc(r.no)}</text>
        ${stops.map((s, n) => `<circle cx="${x(n)}" cy="${y}" r="${n === stops.length - 1 ? 3.6 : 2.6}" fill="#fff" stroke="${r.hex}" stroke-width="1.6"/>${label(s, x(n), y, n === stops.length - 1)}`).join("")}</g>`;
    }).join("")}<circle cx="30" cy="${mid}" r="5"/><g font-weight="800" text-anchor="end"><text x="22" y="${mid - 4.6}">You</text><text x="22" y="${mid + 2.4}">are</text><text x="22" y="${mid + 9.4}">here</text></g></svg>`;
}

const PARTS = [["Morning", 0, 720], ["Afternoon", 720, 1080], ["Evening", 1080, 1440]];

function poster(stop, s, id) {
  const on = stop.routes;
  let body = s.map === "yes" ? map(on, id) : "";
  if (s.group === "route") {
    body += on.map((r) => `<div class="rt" id="${id}-route-${r.i}"><div class="rh">${badge(r)}<strong>${esc(r.to)}</strong>${
      s.map === "yes" || !r.via.length ? "" : `<span class="via">by ${esc(r.via.join(", "))}</span>`}</div>${times(r.times, s.clock)}</div>`).join("");
  } else {
    if (s.group === "day") {
      body += `<div class="key" id="${id}-key">${on.map((r) => `<span>${badge(r)} ${esc(r.to)}</span>`).join("")}</div>`;
      body += PARTS.map(([name, a, b]) => {
        const rows = on.map((r) => [r, r.times.filter((t) => t >= a && t < b)]).filter((x) => x[1].length);
        return rows.length ? `<div class="part" id="${id}-${name.toLowerCase()}"><h3>${name}</h3>${rows.map(([r, l]) => `<div class="line"><span>${badge(r)}</span>${times(l, s.clock)}</div>`).join("")}</div>` : "";
      }).join("");
    } else {
      const hours = [...new Set(on.flatMap((r) => r.times.map((t) => Math.floor(t / 60))))].sort((a, b) => a - b);
      body += `<table id="${id}-hours"><thead><tr>${on.map((r) => `<th scope="col">${badge(r)}${esc(r.to)}</th>`).join("")}</tr></thead><tbody>${
        hours.map((h) => `<tr id="${id}-hour-${h}">${on.map((r) => `<td class="${r.c}">${r.times.filter((t) => Math.floor(t / 60) === h).map((t) => time(t, s.clock)).join("")}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    }
    if (s.map !== "yes") body += `<div class="via" id="${id}-via" style="margin-top:.3em">${on.filter((r) => r.via.length).map((r) => `<div><b>${esc(r.no)}</b> calls at ${esc(r.via.join(", "))}</div>`).join("")}</div>`;
  }
  const sun = on.filter((r) => r.sun.length), none = on.filter((r) => !r.sun.length);
  body += `<div class="sun" id="${id}-sunday"><h3>Sunday</h3>${sun.map((r) => `<div class="line"><span>${badge(r)}</span>${times(r.sun, s.clock)}</div>`).join("")}${
    none.length ? `<p>No Sunday buses on ${none.map((r) => `route ${esc(r.no)}`).join(" or ")}.</p>` : ""}</div>`;
  return `<div class="hd" id="${id}-head"><b>${esc(stop.name)}</b><span>Buses from this stop, Monday to Saturday</span></div><div class="bd">${body}</div>`;
}

const sheet = (stop, s, id) =>
  `<div class="sheet h${s.clock}" id="${id}-sheet" style="--t:${s.size * MM_PER_PT * PX}px">${poster(stop, s, id)}</div>`;

/* ---- does it fit? ---- */
let bench, cacheKey, cache = {};
function fits(stop, s) {
  bench.innerHTML = sheet(stop, s, "m");
  const el = bench.firstChild;
  return el.offsetHeight <= 420 * PX && el.scrollWidth <= 297 * PX && [...el.querySelectorAll("table, .key span, .via, .rh strong, .times")]
    .every((n) => n.offsetLeft + n.offsetWidth <= 284 * PX && n.scrollWidth <= n.clientWidth + 1);
}
function largest(stop, s) {
  const key = [s.group, s.clock, s.map].join();
  if (key in cache) return cache[key];
  let lo = SIZE_MIN - 1, hi = SIZE_MAX;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (fits(stop, { ...s, size: mid })) lo = mid; else hi = mid - 1;
  }
  return (cache[key] = lo < SIZE_MIN ? 0 : lo);
}

const last = {};
const put = (id, html) => { const n = $(id); if (last[id] !== html || !n.firstChild) { n.innerHTML = html; last[id] = html; } };
const metres = (mm, arcmin) => (mm / Math.tan((arcmin / 60) * Math.PI / 180) / 1000).toFixed(1) + " m";

function draw() {
  const stop = readStop();
  const s = { group: field("group"), clock: field("clock"), map: field("map"), size: +field("size") };
  const key = JSON.stringify(stop);
  if (key !== cacheKey) { cacheKey = key; cache = {}; }
  const ppmm = +field("ppmm") || 3.78, weak = field("eyes") === "weak";
  $("poster").style.setProperty("--ppmm", ppmm);

  for (const [name, vals] of [["group", ["route", "day", "hour"]], ["clock", ["12", "24"]], ["map", ["no", "yes"]]])
    for (const v of vals) { const m = largest(stop, { ...s, [name]: v }); put(`lim-${name}-${v}`, m ? `${m} pt` : "won’t fit"); }

  const max = largest(stop, s), over = s.size > max;
  for (const id of ["near", "far"]) {
    put(id, sheet(stop, s, id));
    $(id).classList.toggle("over", over);
    $(id).classList.toggle("weak", weak);
    // 6/12 sight resolves 2 arcminutes: 0.35 mm on a screen 60 cm away. Undo the sheet's scale.
    $(id).style.setProperty("--blur", `${(0.75 * 0.349 * PX) / (id === "far" ? 0.3 : 1)}px`);
  }
  const fit = $("fit");
  fit.classList.toggle("bad", over);
  const words = !over ? "Fits on one A3 sheet."
    : max ? `Too big for one A3 sheet. With these settings the most that fits is ${max} pt.`
    : "These times don’t fit on one A3 sheet at 18 pt or more.";
  if (fit.textContent !== words) fit.textContent = words;
  const size = $("size"), btn = $("use-max");
  size.setCustomValidity(+size.value > max ? words : "");
  btn.value = `size=${max || SIZE_MIN}`;
  btn.disabled = !max;
  const bt = max ? `Use the largest that fits, ${max} pt` : "No size fits";
  if (btn.textContent !== bt) btn.textContent = bt;

  const pt = MM_PER_PT, small = Math.max(18, s.size * 0.75);
  const rows = [["Times", s.size], [s.map === "yes" ? "Places on the map" : s.group === "route" ? "Places each route calls at" : "Route and place names", s.map === "yes" ? 7 / pt : small]];
  rows.push(["“am” and “pm”", s.clock === "12" ? s.size * 0.75 : 0, 0.546]);
  put("reach-rows", rows.map(([n, p, k = 0.727], i) => {
    const h = p * pt * k;
    if (!p) return `<tr id="reach-${i}"><th scope="row">${n}</th><td colspan="3">Not used in the 24-hour clock</td></tr>`;
    return `<tr id="reach-${i}"><th scope="row">${n}</th><td>${h.toFixed(1)} mm</td><td>${metres(h, 20)}</td><td>${metres(h, 10)}</td></tr>`;
  }).join(""));

  for (const i of [1, 2, 3]) for (const n of ["times", "sun"]) {
    const el = $("poster-form").elements[`r${i}${n}`], wrong = [];
    parse(el.value, wrong);
    el.setCustomValidity(wrong.length ? `Not a time: ${wrong.slice(0, 3).join(", ")}` : "");
  }
  const own = $("own-status");
  const say = stop.bad.length ? `Not read as a time, so missing from the poster. Correct it before you send: ${stop.bad.slice(0, 6).join(", ")}` : "";
  own.classList.toggle("bad", !!say);
  if (own.textContent !== say) own.textContent = say;
}

let ready = false;
const observer = new MutationObserver(() => ready && draw());
function start() {
  if (!bench?.isConnected) { bench = $("measure") ?? Object.assign(document.createElement("div"), { id: "measure" }); bench.ariaHidden = "true"; $("own").append(bench); }
  observer.observe($("poster"), { attributes: true });
  if (ready) draw();
}
document.addEventListener("lf-page-interface", start);
Promise.all([500, 700, 800].map((w) => document.fonts.load(`${w} 20px PosterSans`))).finally(() => { ready = true; start(); });
