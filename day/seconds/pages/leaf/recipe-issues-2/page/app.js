const TOTAL = 12, SAT = 8;
const HOURS = [0.25, 0.5, 1, 2, 3, 4, 6, 8, 12];
const $ = (id) => document.getElementById(id);
const time = (h) => h < 1 ? `${h * 60} min` : `${Math.floor(h)}${{ 0.25: "¼", 0.5: "½", 0.75: "¾" }[h % 1] ?? ""} h`;
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const job = (n) => $(`job-${n}`);

// The hidden field is the only record: [[issue number, hours], …] in working order.
const read = () => { try { return JSON.parse($("plan-data").value || "[]").filter(([n]) => job(n)); } catch { return []; } };
function write(plan) {
  $("plan-data").value = JSON.stringify(plan);
  $("plan-data").dispatchEvent(new Event("input", { bubbles: true }));
}

function item([n, h], i, plan, start) {
  const name = job(n).dataset.name;
  const li = el("li", { className: "q", id: `q-${n}` });
  const label = el("span", {}, name);
  if (start < SAT && start + h > SAT) label.append(el("small", {}, "runs into Sunday"));
  else if (start < TOTAL && start + h > TOTAL) label.append(el("small", {}, "runs past Sunday lunch"));
  const pick = el("select", { className: "qh" });
  pick.setAttribute("form", ""); pick.setAttribute("aria-label", `Hours for ${name}`);
  for (const v of HOURS) pick.append(el("option", { value: v, textContent: time(v), selected: v === h }));
  const btn = (act, sign, says, off) => {
    const b = el("button", { type: "button", className: "qa", textContent: sign, disabled: off, title: says });
    b.dataset.act = act; b.setAttribute("aria-label", `${says}: ${name}`); return b;
  };
  li.append(label, pick, el("span", { className: "qb" },
    btn("up", "↑", "Earlier", i === 0), btn("down", "↓", "Later", i === plan.length - 1), btn("drop", "×", "Take out", false)));
  return li;
}

function draw() {
  if (!$("plan-data")) return;
  const plan = read(), used = plan.reduce((s, [, h]) => s + h, 0), left = TOTAL - used;
  const closes = plan.reduce((s, [n]) => s + Number(job(n).dataset.closes), 0);
  for (const row of document.querySelectorAll(".job")) {
    const on = plan.some(([n]) => n === Number(row.dataset.job));
    row.querySelector(".pick").checked = on;
    row.classList.toggle("nofit", !on && Number(row.dataset.h) > left);
  }
  $("left").textContent = !plan.length ? "12 hours free"
    : left > 0 ? `${time(used)} planned, ${time(left)} free` : left === 0 ? "All 12 hours planned" : `${time(-left)} more than you have`;
  $("left").classList.toggle("over", left < 0);
  $("strip").textContent = `${$("left").textContent} ↓`;
  $("bar").replaceChildren(...plan.map(([n, h]) => { const i = el("i", {}, h >= 1 ? String(n) : ""); i.style.width = `${h / TOTAL * 100}%`; return i; }));

  const parts = [["Saturday", []], ["Sunday morning", []], ["After Sunday lunch, so not in 2.6", []]];
  let at = 0;
  plan.forEach((p, i) => { parts[at < SAT ? 0 : at < TOTAL ? 1 : 2][1].push(item(p, i, plan, at)); at += p[1]; });
  const q = [];
  parts.forEach(([title, rows], i) => { if (rows.length) q.push(el("h4", { textContent: title, className: i === 2 ? "over" : "" }), el("ol", {}, ...rows)); });
  if (!plan.length) q.push(el("p", { className: "empty" }, "Tick a job and it lands here. You can reorder it, or change the hours if your old guess looks wrong. I’ve counted Saturday as 8 hours and Sunday as 4."));
  else {
    let end = 0;
    const made = plan.filter(([, h]) => (end += h) <= TOTAL);
    const n = made.reduce((s, [k]) => s + Number(job(k).dataset.closes), 0);
    q.push(el("div", { id: "notes" }, el("h4", {}, `What 2.6 would say (closes ${n} issue${n === 1 ? "" : "s"})`), el("ul", {}, ...made.map(([k]) => el("li", {}, job(k).dataset.rel)))));
  }
  $("queue").replaceChildren(...q);
  $("send").disabled = $("clear").disabled = !plan.length;
  $("summary").textContent = plan.map(([n, h], i) => `${i + 1}. ${job(n).dataset.name} (${time(h)})`).join("; ") + (plan.length ? `. ${time(used)} of 12, ${closes} issues.` : "");
}

const setHours = (n, h) => write(read().map((p) => p[0] === n ? [n, h] : p));
document.body.addEventListener("change", (e) => {
  const row = e.target.closest?.(".job");
  if (row && e.target.matches(".pick")) {
    const n = Number(row.dataset.job), plan = read().filter(([k]) => k !== n);
    write(e.target.checked ? [...plan, [n, Number(row.dataset.h)]] : plan);
  } else if (e.target.matches?.(".qh")) {
    const id = e.target.closest(".q").id;
    setHours(Number(id.slice(2)), Number(e.target.value));
    $(id)?.querySelector(".qh").focus();
  }
});
document.body.addEventListener("click", (e) => {
  if (e.target.closest?.("#clear")) return write([]);
  const b = e.target.closest?.(".qa");
  if (!b) return;
  const id = b.closest(".q").id, act = b.dataset.act, plan = read(), i = plan.findIndex(([n]) => `q-${n}` === id);
  const [p] = plan.splice(i, 1);
  if (act !== "drop") plan.splice(act === "up" ? i - 1 : i + 1, 0, p);
  write(plan);
  const next = act === "drop" ? document.querySelector("#queue .qa[data-act=drop]") : $(id).querySelector(`[data-act=${act}]:not(:disabled)`) ?? $(id).querySelector(".qa:not(:disabled)");
  next?.focus({ preventScroll: act === "drop" });
});
document.body.addEventListener("input", (e) => { if (e.target.id === "plan-data") draw(); });
document.addEventListener("lf-page-interface", draw);
draw();
