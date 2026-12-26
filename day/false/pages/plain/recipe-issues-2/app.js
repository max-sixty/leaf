(function () {
  "use strict";
  const HOURS = 12, SAT = 8, KEY = "larderbook-2.6";
  const SIZE = { S: 1, M: 4, L: 12 };
  const $ = id => document.getElementById(id);
  const by = new Map(ISSUES.map(i => [i.number, i]));
  const guess = n => SIZE[by.get(n).labels.find(l => l.startsWith("size/")).slice(5)];
  const pickable = new Set([84, ...GROUPS.flatMap(g => g.items), ...BIG]);

  // state: picked jobs in the order they'll be done
  let picks = [], undo = null;
  try {
    const seen = new Set();
    picks = JSON.parse(localStorage.getItem(KEY) || "[]").filter(p =>
      p && pickable.has(p.n) && p.h >= 0.5 && p.h <= 40 && !seen.has(p.n) && seen.add(p.n));
  } catch (e) { picks = []; }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(picks)); } catch (e) {} };

  const el = (tag, props, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) k in e ? (e[k] = v) : e.setAttribute(k, v);
    e.append(...kids.filter(k => k != null));
    return e;
  };
  const hrs = h => {
    const half = h % 1 ? "½" : "", w = Math.floor(h);
    return (w || !half ? w : "") + half + (h <= 1 ? " hour" : " hours");
  };
  const total = () => picks.reduce((t, p) => t + p.h, 0);
  const has = n => picks.some(p => p.n === n);

  function said(n) {
    const d = el("details", { className: "said" }, el("summary", {}, "What they wrote"));
    const nums = ALSO[n] ? [n, ALSO[n]] : [n];
    nums.forEach(k => {
      const i = by.get(k);
      if (k !== n) d.append(el("p", { className: "saidtitle" }, `#${k} ${i.title}`));
      [{ by: i.by, text: i.body }, ...i.comments].forEach(c => d.append(
        el("p", {}, el("b", {}, c.by === "maintainer" ? "you" : c.by), " " + c.text)));
    });
    return d;
  }

  function row(n, can) {
    const i = by.get(n);
    const votes = i.thumbs_up === 1 ? "1 vote" : i.thumbs_up + " votes";
    return el("li", { className: "row", id: "i" + n, "data-row": n },
      el("div", { className: "what" },
        el("h4", {}, i.title, " ", el("span", { className: "num" }, "#" + n)),
        NOTES[n] ? el("p", {}, NOTES[n]) : null,
        EXTRA[n] ? el("p", { className: "extra" }, EXTRA[n]) : null,
        said(n)),
      el("div", { className: "facts" },
        can ? el("b", {}, hrs(guess(n))) : null, el("span", {}, votes)),
      can ? el("button", { type: "button", className: "add", "data-n": n }) : null);
  }

  GROUPS.forEach(g => $("groups").append(el("section", { className: "group" },
    el("h3", {}, g.name), el("ul", { className: "rows" }, ...g.items.map(n => row(n, true))))));
  $("big").append(...BIG.map(n => row(n, true)));
  $("cant").append(...CANT.map(n => row(n, false)));
  document.querySelector("[data-said]").append(said(84));

  const slot = s => s < 4 ? "Saturday morning" : s < SAT ? "Saturday afternoon"
    : s < HOURS ? "Sunday morning" : "After Sunday lunch";

  function plan() {
    let t = 0;
    return picks.map(p => { const start = t; t += p.h; return { ...p, start, end: t }; });
  }

  function sentence(t) {
    const left = HOURS - t;
    if (!picks.length) return "Nothing picked yet. Twelve hours is three half-day jobs, twelve small ones, or a mix.";
    if (left < 0) return `${hrs(-left)} too many. Whatever is last on the list misses 2.6.`;
    if (left === 0) return "That’s all 12 hours. If something overruns, the last job is the one that slips.";
    return hrs(left) + " left. " + (left >= 4 ? "Room for another half-day job." :
      left >= 1 ? "Room for small jobs, not a half-day one." : "Not enough for another job at your guesses.");
  }

  function render() {
    save();
    const t = total(), jobs = plan(), span = Math.max(HOURS, t);
    $("total").textContent = $("bartotal").textContent = `${String(hrs(t)).replace(/ hours?/, "")} of ${HOURS} hours`;
    $("status").textContent = sentence(t);
    document.body.classList.toggle("over", t > HOURS);

    // time strip
    const pct = h => (h / span * 100) + "%";
    const track = el("div", { className: "track" });
    jobs.forEach(j => {
      const b = el("div", { className: "block" + (j.end > HOURS ? " late" : "") }, j.h / span >= 0.07 ? String(j.n) : "");
      b.style.left = pct(j.start); b.style.width = pct(j.h); track.append(b);
    });
    const mid = el("i", { className: "mark" }), lunch = el("i", { className: "mark lunch" });
    mid.style.left = pct(SAT); lunch.style.left = pct(HOURS);
    track.append(mid); if (t > HOURS) track.append(lunch);
    const a = el("span", {}, "Saturday"), b = el("span", {}, "Sunday"), days = el("div", { className: "days" }, a, b);
    a.style.width = pct(SAT); b.style.width = pct(span - SAT);
    $("strip").replaceChildren(track, days);

    // list, headed by when each job starts
    const out = []; let head = null, ol = null;
    jobs.forEach((j, k) => {
      const when = slot(j.start), i = by.get(j.n), name = `#${j.n} ${i.title}`;
      if (when !== head) { head = when; ol = el("ol", {}); out.push(el("h3", {}, when), ol); }
      const btn = (act, label, text, off) => el("button", { type: "button", className: "mini", "data-act": act, "data-k": j.n, "aria-label": `${label}: ${name}`, title: label, disabled: off }, text);
      const warn = [];
      if (j.n === 95) {
        const p84 = picks.findIndex(p => p.n === 84);
        if (p84 < 0) warn.push("Renames everyone’s photos while the backup still leaves them out. Do #84 before it.");
        else if (p84 > k) warn.push("Move #84 above this, so photos are in the backup before you rename them.");
      }
      if (j.end > HOURS) warn.push("Not done by Sunday lunch, so it misses 2.6.");
      ol.append(el("li", {},
        el("p", { className: "job" }, el("b", {}, "#" + j.n), " " + i.title),
        ALSO[j.n] ? el("p", { className: "also" }, `Also closes #${ALSO[j.n]}`) : null,
        ...warn.map(w => el("p", { className: "warn" }, w)),
        el("div", { className: "ctl" },
          btn("less", "Half an hour less", "−", j.h <= 0.5),
          el("span", { className: "h" }, hrs(j.h)),
          btn("more", "Half an hour more", "+", j.h >= 40),
          el("span", { className: "gap" }),
          btn("up", "Move earlier", "↑", k === 0),
          btn("down", "Move later", "↓", k === jobs.length - 1),
          btn("out", "Take out", "Take out"))));
    });
    $("list").replaceChildren(...out);

    $("copy").disabled = !picks.length;
    $("clear").textContent = undo ? "Put them back" : "Clear";
    $("clear").disabled = !picks.length && !undo;
    $("text").hidden = true;

    document.querySelectorAll(".add").forEach(b => {
      const n = +b.dataset.n, on = has(n);
      b.textContent = on ? "Added" : "Add";
      b.setAttribute("aria-pressed", on);
      b.setAttribute("aria-label", `${on ? "Added, press to take out" : "Add"}: #${n} ${by.get(n).title}`);
      const r = b.closest(".row"); if (r) r.classList.toggle("in", on);
    });
    filter(t);
  }

  function filter(t) {
    const only = $("fits").checked, left = HOURS - t; let open = 0;
    document.querySelectorAll("#groups .row").forEach(r => {
      const n = +r.dataset.row, ok = guess(n) <= left;
      if (ok && !has(n)) open++;
      r.hidden = only && !ok && !has(n);
    });
    document.querySelectorAll(".group").forEach(g => { g.hidden = !g.querySelector(".row:not([hidden])"); });
    $("nofit").hidden = !(only && !open);
  }

  document.addEventListener("click", e => {
    const add = e.target.closest(".add");
    if (add) {
      const n = +add.dataset.n;
      undo = null;
      if (has(n)) picks = picks.filter(p => p.n !== n); else picks.push({ n, h: guess(n) });
      // The filter can shift rows above the button; keep it under the pointer.
      const y = add.getBoundingClientRect().top;
      render();
      if ($("fits").checked) window.scrollBy(0, add.getBoundingClientRect().top - y);
      return;
    }
    const m = e.target.closest("[data-act]");
    if (!m) return;
    const n = +m.dataset.k, k = picks.findIndex(p => p.n === n), act = m.dataset.act;
    undo = null;
    if (act === "less") picks[k].h -= 0.5;
    if (act === "more") picks[k].h += 0.5;
    if (act === "up") picks.splice(k - 1, 0, picks.splice(k, 1)[0]);
    if (act === "down") picks.splice(k + 1, 0, picks.splice(k, 1)[0]);
    if (act === "out") picks.splice(k, 1);
    render();
    // the list was rebuilt, so put focus back where it was
    const same = document.querySelector(`[data-act="${act}"][data-k="${n}"]`);
    const next = same && !same.disabled ? same
      : same ? same.parentNode.querySelector(`[data-act="${{ up: "down", down: "up", less: "more", more: "less" }[act]}"]`)
      : picks.length ? document.querySelector(`[data-act="out"][data-k="${picks[Math.min(k, picks.length - 1)].n}"]`) : $("mine");
    next.focus({ preventScroll: true });
  });

  $("fits").addEventListener("change", () => filter(total()));
  $("clear").addEventListener("click", () => {
    if (undo) { picks = undo; undo = null; } else { undo = picks; picks = []; }
    render();
  });

  function asText() {
    const lines = ["# Larderbook 2.6"]; let head = null;
    plan().forEach(j => {
      const w = slot(j.start);
      if (w !== head) { head = w; lines.push("", "## " + w, ""); }
      lines.push(`- [ ] #${j.n} ${by.get(j.n).title} (${hrs(j.h)}${ALSO[j.n] ? `, also closes #${ALSO[j.n]}` : ""}${j.end > HOURS ? ", runs past Sunday lunch" : ""})`);
    });
    return lines.join("\n") + "\n";
  }
  let timer;
  $("copy").addEventListener("click", async () => {
    const text = asText(); let msg = "Copied";
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      const a = $("text"); a.value = text; a.hidden = false; a.focus(); a.select();
      msg = "Copy it from the box below";
    }
    $("copy").textContent = msg;
    clearTimeout(timer); timer = setTimeout(() => { $("copy").textContent = "Copy as a checklist"; }, 2500);
  });

  render();
})();
