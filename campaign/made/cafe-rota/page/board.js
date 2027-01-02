import { HOURS, INSIDE, BARISTAS, runDay } from "/page/sim.js";

const TOP = 30; // people the picture has room for
const $ = (id) => document.getElementById(id);
const usual = runDay(
  Object.fromEntries(HOURS.map((h) => [h, { staff: h > 8 && h < 14 ? 3 : 2, machine: "sam", till2: false }])),
);

function rotaNow() {
  const field = (name) => $("saturday").getAttribute(`data-lf-playground-field-${name}`);
  return Object.fromEntries(
    HOURS.map((h) => [h, {
      staff: Math.min(6, Math.max(2, Math.round(Number(field(`s${h}`))) || 2)),
      machine: BARISTAS[field(`m${h}`)] ? field(`m${h}`) : "sam",
      till2: field(`t${h}`) === "true",
    }]),
  );
}

const clock = (t) => {
  const m = Math.floor(t / 60);
  const h = Math.floor(m / 60);
  return `${h > 12 ? h - 12 : h}:${String(m % 60).padStart(2, "0")}`;
};
const mins = (n) => (Math.round(n) === 1 ? "1 min" : `${Math.round(n)} min`);
const pounds = (n) => `£${Number.isInteger(n) ? n : n.toFixed(2)}`;
const hourName = (h) => (h > 12 ? h - 12 : h);

function drawQueue(day) {
  const box = $("queue");
  const style = getComputedStyle(box);
  const W = box.clientWidth;
  const H = box.clientHeight;
  if (!W) return;
  const left = parseFloat(style.getPropertyValue("--gutter"));
  const step = W < 600 ? 10 : 5;
  const n = 480 / step;
  const w = (W - left) / n;
  const pitch = (H - 2) / TOP;
  const y = (k) => H - 1 - k * pitch;
  const r = Math.min(pitch, w) * 0.43;
  // the middle of each slot stands for it
  const slot = (d, i) => d.minutes[Math.round((i + 0.5) * step)];
  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="group" aria-label="People waiting through the day">`;
  for (let h = 1; h < 8; h++) s += `<line class="hour" x1="${left + (h * 60 * w) / step}" x2="${left + (h * 60 * w) / step}" y1="0" y2="${H}"/>`;
  for (let i = 0; i < n; i++) {
    const q = slot(day, i);
    const x = left + i * w;
    s += `<g id="q-${clock(q.t - (q.t % (step * 60))).replace(":", "-")}"><title>${clock(q.t)}: ${q.ordering} waiting to order, ${q.coffee} waiting for coffee${q.outside ? `, ${q.outside} of them outside` : ""}</title><rect class="hit" x="${x}" y="0" width="${w}" height="${H}"/>`;
    for (let k = 0; k < Math.min(q.all, TOP); k++)
      s += `<circle class="${k >= INSIDE ? "outside" : k < q.coffee ? "coffee" : "ordering"}" cx="${x + w / 2}" cy="${y(k + 0.5)}" r="${r}"/>`;
    s += "</g>";
  }
  let d = "";
  for (let i = 0; i < n; i++) {
    const v = y(Math.min(slot(usual, i).all, TOP));
    d += `${i ? "L" : "M"}${left + i * w} ${v}L${left + (i + 1) * w} ${v}`;
  }
  s += `<path class="usual" d="${d}"/><line class="door" x1="${left}" x2="${W}" y1="${y(INSIDE)}" y2="${y(INSIDE)}"/>`;
  s += `<text class="door" x="${left - 8}" y="${y(INSIDE) + 4}" text-anchor="end">Door</text><text class="floor" x="${left - 8}" y="${H - 4}" text-anchor="end">${W < 600 ? "Inside" : "12 fit inside"}</text>`;
  for (const [i, h] of HOURS.entries()) {
    const most = Math.max(...day.minutes.slice(i * 60, i * 60 + 60).map((q) => q.all));
    if (most > TOP) s += `<text class="over" x="${left + ((i + 0.5) * 60 * w) / step}" y="14" text-anchor="middle" id="over-${h}">${W < 600 ? most : `up to ${most}`}</text>`;
  }
  box.innerHTML = s + "</svg>";
}

function figure(id, now, was) {
  const [strong, em] = $(id).querySelectorAll("strong, em");
  strong.textContent = now;
  em.textContent = `usual rota ${was}`;
}

function verdict(rota, day) {
  const empty = HOURS.filter((h) => rota[h].till2 && rota[h].staff < 3);
  const notes = [];
  if (empty.length) notes.push(`Nobody is free for the second till at ${empty.map(hourName).join(", ")}. It needs a third person.`);
  if (day.finish > 16.25 * 3600) notes.push(`You’d still be serving at ${clock(day.finish)}, and the cost only counts pay up to 4.`);
  if (notes.length) return notes.join(" ");
  const worst = HOURS.reduce((a, h) => (day.hours[h].wait > day.hours[a].wait ? h : a));
  const at = day.hours[worst];
  if (day.peak.outside) {
    const till = at.order > at.coffee;
    const part = Math.round(till ? at.order : at.coffee);
    const all = Math.round(at.wait);
    return `The ${till ? "till" : "coffee machine"} holds people up most at ${hourName(worst)}. Of the ${all} minutes, ${part === all ? "nearly all" : part} go on waiting ${till ? "to order" : "for the coffee"}.`;
  }
  return `Everyone fits indoors all day. The longest anyone waits is ${mins(day.longest)}.`;
}

function draw() {
  if (!$("saturday")) return;
  const rota = rotaNow();
  const day = runDay(rota);
  figure("fig-wait", mins(day.hours[10].wait), mins(usual.hours[10].wait));
  figure("fig-out", day.peak.outside ? `${day.peak.outside} at ${clock(day.peak.t)}` : "Nobody", `${usual.peak.outside} at ${clock(usual.peak.t)}`);
  figure("fig-cost", pounds(day.cost), pounds(usual.cost));
  $("fig-out").classList.toggle("out", day.peak.outside > 0);
  $("verdict").firstElementChild.textContent = verdict(rota, day);
  for (const [i, h] of HOURS.entries()) {
    const cell = document.querySelector(`[data-wait="${h}"]`);
    cell.textContent = Math.round(day.hours[h].wait);
    cell.classList.toggle("out", day.minutes.slice(i * 60, i * 60 + 60).some((q) => q.outside));
    $(`t${h}`).classList.toggle("idle", rota[h].till2 && rota[h].staff < 3);
    for (const b of document.querySelectorAll(`[data-for="s${h}"]`))
      b.setAttribute("aria-disabled", rota[h].staff === (b.dataset.step === "1" ? 6 : 2));
  }
  drawQueue(day);
}

document.body.addEventListener("click", (event) => {
  const button = event.target.closest("#people [data-step]");
  if (!button) return;
  const input = $(button.dataset.for);
  const next = Math.min(6, Math.max(2, (Number(input.value) || 2) + Number(button.dataset.step)));
  if (String(next) === input.value) return;
  input.value = next;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
});

const watch = new MutationObserver(draw);
const resize = new ResizeObserver(draw);
document.addEventListener("lf-page-interface", () => {
  watch.observe($("saturday"), { attributes: true });
  resize.observe($("queue"));
  draw();
});
