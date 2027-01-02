import { MODEL as M, simulate } from "/page/sim.js";

const $ = (id) => document.getElementById(id);
const host = () => $("retry-settings");
const field = (name) => host().getAttribute(`data-lf-playground-field-${name}`);
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const num = (n) => n.toLocaleString("en-US");
const secs = (s) => (s < 9.95 ? s.toFixed(1) : Math.round(s)) + " s";
const many = (n, one, more = one + "s") => `${num(n)} ${n === 1 ? one : more}`;
const say = (node, words) => node.textContent !== words && (node.textContent = words);
const svg = (tag, attrs = {}, words) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (words !== undefined) node.textContent = words;
  return node;
};

const NONE = simulate({ retries: 0, wait: 1, growth: "same", vary: 0, giveUp: 30 });
let now = { key: "", run: NONE };
const settings = () => ({
  retries: +field("retries"), wait: +field("wait"), growth: field("growth"),
  vary: +field("vary"), giveUp: +field("giveup"),
});

// ---- Words and numbers ----
function words(s, r) {
  const diff = r.failed - NONE.failed;
  const stuck = r.clear === null;
  const tail = stuck
    ? "The provider is fixed at 1:00 but is still turning calls away at 3:00, because the retries keep coming."
    : r.clear > M.repaired
      ? `The provider is fixed at 1:00 but turns some calls away until ${clock(r.clear)}, while it works through the retries.`
      : "The provider keeps up from the moment it’s fixed.";
  say($("verdict-head"),
    !s.retries ? `With no retries, ${num(r.failed)} payments fail`
    : diff > 0 ? `These retries lose ${num(diff)} more payments than not retrying`
    : diff < 0 ? `These retries save ${many(-diff, "payment")} of the ${num(NONE.failed)} lost without them`
    : "These retries save no payments");
  say($("verdict-why"), tail);
  const tile = (id, value, base) => {
    const [a, b] = $(id).querySelectorAll("dd");
    say(a, value); say(b, `No retries: ${base}`);
  };
  tile("n-failed", num(r.failed), num(NONE.failed));
  tile("n-late", num(r.late), num(NONE.late));
  tile("n-peak", num(r.peak), num(NONE.peak));
  tile("n-clear", stuck ? "After 3:00" : clock(r.clear), clock(NONE.clear));
  // Travels with the settings when they are sent.
  say($("summary"), `In the made-up outage: ${num(r.failed)} of ${num(r.customers)} payments failed (${num(NONE.failed)} with no retries), ${num(r.late)} paid after more than 3 s, at most ${num(r.peak)} calls in a second, provider keeping up from ${stuck ? "after 3:00" : clock(r.clear)}.`);

  const rows = [];
  for (let t = 0; t < M.shown; t += 10) {
    const part = r.secs.slice(t, t + 10);
    const row = document.createElement("tr");
    row.id = `row-${t}`;
    const cells = ["first", "retry", "refused", "prompt", "late", "failed"]
      .map((k) => num(part.reduce((a, x) => a + x[k], 0)));
    for (const c of [clock(t), ...cells]) row.append(Object.assign(document.createElement("td"), { textContent: c }));
    rows.push(row);
  }
  $("rows").replaceChildren(...rows);
}

// ---- The two charts share a time axis ----
const LEFT = 44, RIGHT = 6;
const X = (w, t) => LEFT + (t / M.shown) * (w - LEFT - RIGHT);

function plot(id, { top, max, ticks, label, parts, prefix }) {
  const box = $(id);
  const w = box.clientWidth, h = box.clientHeight, foot = h - 20;
  const Y = (v) => foot - (v / max) * (foot - top);
  box.setAttribute("aria-label", label);
  // Bars stay the same elements, so a comment on a second stays on it.
  let bars = box.querySelector(".bars");
  if (!bars) {
    bars = svg("g", { class: "bars" });
    now.run.secs.forEach((_, t) => {
      const g = svg("g", { class: "sec", id: `${prefix}-${t}`, "aria-label": `${prefix} at ${clock(t)}` });
      for (const p of parts) g.append(svg("rect", { class: p }));
      g.append(svg("rect", { class: "hit" }));
      bars.append(g);
    });
    box.append(svg("g", { class: "back" }), bars, svg("g", { class: "front" }), svg("line", { class: "cross" }));
  }
  now.run.secs.forEach((x, t) => {
    const x0 = Math.round(X(w, t)), wide = Math.round(X(w, t + 1)) - x0;
    const rects = bars.children[t].children;
    let sum = 0;
    parts.forEach((p, i) => {
      const y1 = Y(sum), y2 = Y((sum += x[p]));
      for (const [k, v] of Object.entries({ x: x0, width: wide, y: y2, height: y1 - y2 })) rects[i].setAttribute(k, v);
    });
    for (const [k, v] of Object.entries({ x: x0, width: wide, y: top, height: foot - top })) rects[parts.length].setAttribute(k, v);
  });
  const back = [
    svg("rect", { class: "phase", x: X(w, M.hangs), width: X(w, M.crashes) - X(w, M.hangs), y: top, height: foot - top }),
    svg("rect", { class: "phase down", x: X(w, M.crashes), width: X(w, M.repaired) - X(w, M.crashes), y: top, height: foot - top }),
  ];
  for (const v of ticks) back.push(
    svg("line", { class: v ? "gridline" : "axis", x1: LEFT, x2: w - RIGHT, y1: Y(v), y2: Y(v) }),
    svg("text", { x: LEFT - 6, y: Y(v) + 4, "text-anchor": "end" }, num(v)));
  for (let t = 0; t <= M.shown; t += w < 500 ? 60 : 30)
    back.push(svg("text", { x: X(w, t), y: h - 4, "text-anchor": t === M.shown ? "end" : t ? "middle" : "start" }, clock(t)));
  box.querySelector(".back").replaceChildren(...back);
  const at = +$("at").value;
  const mid = X(w, at + 0.5);
  const front = [svg("line", { class: "picked", x1: mid, x2: mid, y1: top, y2: foot })];
  box.querySelector(".front").replaceChildren(...front);
  const cross = box.querySelector(".cross");
  cross.setAttribute("y1", top); cross.setAttribute("y2", foot);
  return { w, Y, front: box.querySelector(".front") };
}

function charts() {
  const r = now.run;
  const max = [800, 1600, 3200, 6400, 12800].find((m) => m >= r.peak);
  const load = plot("load-chart", {
    top: 20, max, ticks: [0, max / 4, max / 2, (max * 3) / 4, max], prefix: "load", parts: ["first", "retry"],
    label: `Calls to the provider each second. The most is ${num(r.peak)}, at ${clock(r.peakAt)}; it can take ${M.capacity}.`,
  });
  const { w, Y, front } = load;
  front.append(
    svg("line", { class: "capacity", x1: LEFT, x2: w - RIGHT, y1: Y(M.capacity), y2: Y(M.capacity) }),
    svg("text", { class: "halo ink", x: w - RIGHT - 4, y: Y(M.capacity) - 6, "text-anchor": "end" }, `It can take ${M.capacity}`));
  const wideEnough = w > 500;
  front.append(
    svg("text", { x: X(w, M.crashes) - 3, y: 13, "text-anchor": "end" }, "Hangs"),
    svg("text", { x: X(w, (M.crashes + M.repaired) / 2), y: 13, "text-anchor": "middle" }, "Down"),
    svg("text", { x: X(w, M.repaired) + 4, y: 13 }, wideEnough ? "Fixed at 1:00" : "Fixed"));
  if (r.peak > M.capacity * 1.6) front.append(
    svg("text", { class: "halo ink", x: X(w, r.peakAt + 1) + 5, y: Math.max(Y(r.peak) + 5, 32) }, num(r.peak)));
  plot("customers-chart", {
    top: 6, max: 100, ticks: [0, 50, 100], prefix: "customers", parts: ["prompt", "late", "failed"],
    label: `Customers by the second they press Pay: ${num(r.prompt)} pay within 3 seconds, ${num(r.late)} pay after longer and ${num(r.failed)} fail.`,
  });
}

// ---- One customer ----
function customer() {
  const at = +$("at").value;
  const c = now.run.customer(at);
  const n = c.tries.length;
  say($("at-says"), clock(at));
  say($("screen-end"), c.paid ? "✓ Payment taken" : "✕ Payment failed");
  say($("screen-wait"), `after a spinner for ${secs(c.wait)}`);
  const times = n === 1 ? "once" : n === 2 ? "twice" : `${n} times`;
  const held = c.tries.filter((x) => x.got === "held").length;
  say($("story-words"), `We call the provider ${times} for them. ` +
    (held ? (n === 1 ? "The call hangs" : "The first call hangs") + (n > 1 || at + c.wait >= M.crashes ? " until the provider crashes at 0:30. " : " until we give up. ") : "") +
    (c.paid ? (n === 1 ? "It goes through." : "The last one goes through.") : `${n === 1 ? "It doesn’t go" : "None goes"} through, so they’re told it failed.`));
  const box = $("story-chart");
  const w = box.clientWidth;
  const long = c.wait <= 20 ? 20 : 65;
  const x = (t) => 12 + (t / long) * (w - 30);
  const out = [svg("line", { class: "axis", x1: x(0), x2: x(long), y1: 40, y2: 40 })];
  for (let t = 0; t <= long; t += long === 20 ? 5 : 10) out.push(svg("text", { x: x(t), y: 57, "text-anchor": "middle" }, `${t} s`));
  c.tries.forEach((t, i) => {
    const g = svg("g", { id: `try-${i + 1}`, "aria-label": `Try ${i + 1}, ${secs(t.at)} after pressing Pay` });
    const px = x(t.at), X4 = (cx) => g.append(svg("path", { class: "refused", d: `M${cx - 4} 20l8 8m0-8l-8 8` }));
    if (t.got === "held") {
      const end = Math.min(M.crashes - at, c.wait);
      g.append(svg("line", { class: "held", x1: px, x2: x(end), y1: 24, y2: 24 }));
      X4(x(end));
    } else if (t.got === "paid") g.append(svg("path", { class: "took", d: `M${px - 6} 24l4 5l8 -10` }));
    else X4(px);
    out.push(g);
  });
  box.setAttribute("aria-label", `Tries at ${c.tries.map((t) => secs(t.at)).join(", ")} after pressing Pay`);
  out.push(svg("text", { x: x(0) - 6, y: 11 }, "✕ refused or dropped    ✓ taken    ▬ hanging"));
  box.replaceChildren(...out);
}

// ---- Pointing at a second ----
function point(t, chart) {
  for (const id of ["load-chart", "customers-chart"]) {
    const line = $(id).querySelector(".cross");
    line.classList.toggle("on", t !== null);
    if (t !== null) for (const k of ["x1", "x2"]) line.setAttribute(k, X($(id).clientWidth, t + 0.5));
  }
  const tip = $("tip");
  tip.hidden = t === null;
  if (t === null) return;
  const x = now.run.secs[t];
  const line = (cls, n, label) => {
    const row = document.createElement("div");
    row.append(Object.assign(document.createElement("i"), { className: cls }),
      Object.assign(document.createElement("b"), { textContent: num(n) }), label);
    return row;
  };
  const load = chart.id === "load-chart";
  tip.replaceChildren(Object.assign(document.createElement("strong"), { textContent: clock(t) }),
    ...(load
      ? [line("first", x.first, "first tries"), line("retry", x.retry, "retries"), line("", M.capacity, "it can take")]
      : [line("prompt", x.prompt, "paid within 3 s"), line("late", x.late, "paid after longer"), line("failed", x.failed, "failed")]));
  const box = $("result").getBoundingClientRect(), at = chart.getBoundingClientRect();
  const px = at.x - box.x + X(chart.clientWidth, t);
  tip.style.left = `${px + 225 > box.width ? Math.max(0, px - 237) : px + 14}px`;
  tip.style.top = `${at.y - box.y + 24}px`;
}
const second = (event) => {
  const chart = event.target.closest?.("#load-chart, #customers-chart");
  if (!chart) return null;
  const box = chart.getBoundingClientRect();
  const t = Math.floor(((event.clientX - box.x - LEFT) / (box.width - LEFT - RIGHT)) * M.shown);
  return t >= 0 && t < M.shown ? { t, chart } : null;
};
let pointing = null;
document.body.addEventListener("pointermove", (event) => {
  const hit = second(event);
  if (!hit && pointing === null) return;
  pointing = hit;
  point(hit ? hit.t : null, hit?.chart);
});
document.body.addEventListener("pointerout", (event) => {
  if (!event.relatedTarget && pointing) point((pointing = null));
});
document.body.addEventListener("click", (event) => {
  if (event.altKey || event.defaultPrevented) return;
  const hit = second(event);
  if (!hit) return;
  $("at").value = hit.t;
  $("at").dispatchEvent(new Event("input", { bubbles: true }));
});

document.body.addEventListener("input", (event) => {
  if (event.target.id === "at") draw();
});

function draw() {
  if (field("retries") === null) return;
  const s = settings();
  const key = JSON.stringify(s);
  if (key !== now.key) {
    now = { key, run: simulate(s) };
    words(s, now.run);
  }
  charts();
  customer();
  if (pointing) point(pointing.t, pointing.chart);
}
const observer = new MutationObserver(draw);
const sizes = new ResizeObserver(draw);
document.addEventListener("lf-page-interface", () => {
  now.key = "";
  observer.observe(host(), { attributes: true });
  sizes.observe($("result"));
  draw();
});
