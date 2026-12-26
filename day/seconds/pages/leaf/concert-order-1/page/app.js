(() => {
  const MIN = 60000, KEY = "harbour-lane-run-2027-03-13";
  const at = (h, m) => new Date(2027, 2, 13, h, m).getTime();
  const NIGHT_FROM = at(18, 0), NIGHT_TO = at(23, 59), FIRST = at(19, 30);
  const TIGHT = ["locus", "linden", "skye", "goodnight"]; // nobody comes on or off
  const $ = (id) => document.getElementById(id);
  const fmt = (t) => { const d = new Date(t); return `${(d.getHours() + 11) % 12 + 1}.${String(d.getMinutes()).padStart(2, "0")}`; };
  const isNight = () => Date.now() >= NIGHT_FROM && Date.now() <= NIGHT_TO;
  const picked = (id) => !!$(id)?.hasAttribute("selected");
  const put = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };

  // starts: [{id, t}] in the order pressed. Only the real night is remembered.
  let starts = [], skew = null, wasNight = isNight(), lock = null, pressed = 0;
  if (wasNight) try { starts = JSON.parse(localStorage.getItem(KEY)) || []; } catch {}
  const save = () => { if (isNight()) try { localStorage.setItem(KEY, JSON.stringify(starts)); } catch {} };
  const now = () => isNight() ? Date.now() : skew === null ? FIRST - 2 * MIN : Date.now() + skew;

  function plan() {
    let t = FIRST;
    const all = [...document.querySelectorAll("#order li")].map((li) => {
      const id = li.id.slice(2);
      let mins = +li.dataset.mins, gap = +li.dataset.gap;
      if (id === "interval" && picked("fix-interval")) mins = 15;
      if (picked("fix-gaps") && TIGHT.includes(id)) gap = 1;
      const piano = picked("piano-" + id) ? ", Imogen on piano" : "";
      return { id, li, mins, gap: gap * MIN, dur: mins * MIN, piano,
        dropped: picked("fix-" + id) && (id === "skye" || id === "elegy"),
        title: li.querySelector(".t").textContent,
        who: li.querySelector(".w").textContent + piano,
        swap: li.querySelector(".s")?.textContent || "" };
    });
    const items = all.filter((i) => !i.dropped);
    for (const i of items) { i.start = t + i.gap; i.end = t = i.start + i.dur; }
    return { all, items, limit: picked("fix-caretaker") ? at(21, 30) : at(21, 15) };
  }

  function project() {
    const p = plan(), n = now();
    const done = starts.filter((s) => p.items.some((i) => i.id === s.id));
    const last = done.at(-1);
    p.at = last ? p.items.findIndex((i) => i.id === last.id) : -1;
    p.items.forEach((i, k) => {
      const s = done.find((d) => d.id === i.id);
      if (s) { i.live = s.t; i.over = s.t + i.dur; return; }
      const prev = p.items[k - 1];
      i.live = prev ? prev.over + i.gap : i.start;
      if (k === p.at + 1) i.live = Math.max(i.live, n);
      i.over = i.live + i.dur;
    });
    p.out = p.items.at(-1).over;
    if (p.at === p.items.length - 1) p.out = Math.max(p.out, n);
    return p;
  }
  const spare = (p) => Math.floor((p.limit - Math.floor(p.out / MIN) * MIN) / MIN);
  const verdict = (m) => m < 0 ? `${-m} min over` : m === 0 ? "just in time" : `${m} min to spare`;

  function build() {
    const live = $("live");
    if (live.firstChild) return;
    live.innerHTML = `
      <div class="bar"><span class="clock" id="s-clock"></span><span class="status" id="s-status"></span></div>
      <div class="slot now" id="s-now"><div class="label"><span></span><span></span></div><b></b><p></p></div>
      <div class="slot next" id="s-next"><div class="label"><span></span><span></span></div><b></b><p></p><p class="sw"></p></div>
      <button type="button" class="go" id="s-go"></button>
      <div class="small"><button type="button" id="s-undo">Undo</button><button type="button" id="s-earlier">Started a minute earlier</button></div>
      <p class="foot" id="s-foot"></p>`;
  }
  function slot(id, label, right, title, who, swap) {
    const el = $(id), [a, b] = el.querySelectorAll(".label span"), ps = el.querySelectorAll("p");
    put(a, label); put(b, right); put(el.querySelector("b"), title); put(ps[0], who); if (ps[1]) put(ps[1], swap || "");
  }

  function draw() {
    if (!$("live") || !document.querySelector("#order li")) return;
    build();
    const night = isNight();
    if (night !== wasNight) { wasNight = night; starts = []; skew = null; }
    $("live").dataset.night = night ? "yes" : "no";
    const p = project(), n = now(), cur = p.items[p.at], next = p.items[p.at + 1];
    const m = spare(p), cls = m < 0 ? "over" : "under";

    // Running order and the result line
    for (const i of p.all) {
      const k = p.items.indexOf(i), st = i.li.querySelector(".state");
      const state = i.dropped ? "dropped" : k < p.at ? "done" : k === p.at ? "now" : k === p.at + 1 && cur ? "next" : "";
      put(i.li.querySelector(".live"), fmt(i.dropped ? +new Date(0) : i.live));
      if (i.dropped) put(i.li.querySelector(".live"), "–");
      st.dataset.state = state;
      put(st, [i.piano && i.piano.slice(2), i.id === "interval" && i.mins === 15 && "Cut to 15 minutes", { dropped: "Dropped", now: "On now", next: "Next" }[state]].filter(Boolean).join(". "));
    }
    const f = $("fit-live");
    if (!f.firstChild) f.innerHTML = "<b></b> <em></em>";
    // Before the night this answers the question, so a practice run must not move it.
    const out = night ? p.out : p.items.at(-1).end, fm = spare({ limit: p.limit, out });
    put(f.firstChild, `Chairs done ${fmt(out)}`); put(f.lastChild, verdict(fm)); f.lastChild.className = fm < 0 ? "over" : "under";

    // Side of stage
    put($("s-clock"), fmt(n));
    put($("s-status"), `Chairs done ${fmt(p.out)}, ${verdict(m)}`); $("s-status").className = `status ${cls}`;
    if (!cur) {
      const w = Math.ceil((FIRST - n) / MIN);
      slot("s-now", "Not started", "", n < at(19, 0) ? "Doors at 7.00" : w > 0 ? `First note in ${w} min` : "Time to start", "First note is 7.30.");
    } else {
      const left = Math.ceil((cur.live + cur.dur - n) / MIN);
      const end = fmt(cur.live + cur.dur);
      if (cur.id === "chairs" && left <= 0) slot("s-now", "Finished", "", "Everyone out", "Chairs should be stacked by now.");
      else slot("s-now", "On now", left > 0 ? `ends ${end}, ${left} min left` : `was due to end ${end}`, cur.title, cur.who);
    }
    if (next) {
      const late = Math.floor((next.live - next.start) / MIN);
      const lag = !cur ? "" : late > 0 ? `, ${late} min behind` : next.live - next.start <= -MIN ? `, ${Math.floor((next.start - next.live) / MIN)} min ahead` : ", on time";
      slot("s-next", cur ? "Next" : "First", fmt(next.live) + lag, next.title, next.who, next.swap);
      put($("s-go"), next.id === "chairs" ? "Last note done, start on the chairs" : `Now starting: ${next.title}`);
    } else {
      slot("s-next", "Next", "", "Nothing", "That’s the lot.");
      put($("s-go"), "All done");
    }
    $("s-go").disabled = !next;
    $("s-undo").disabled = !starts.length;
    const prev = starts.at(-2);
    $("s-earlier").disabled = !cur || (prev && starts.at(-1).t - MIN < prev.t);
    put($("s-foot"), night
      ? "Press the yellow button as each thing starts. Later times shift if you’re running behind."
      : "Try it now: this is a practice clock starting at 7.28, and nothing is kept. On the night this panel moves to the top and uses the real time. Press the yellow button as each thing starts, and later times shift if you’re running behind.");
  }

  async function stayAwake() {
    try { if (isNight() && starts.length && document.visibilityState === "visible" && (!lock || lock.released)) lock = await navigator.wakeLock.request("screen"); } catch {}
  }
  document.body.addEventListener("click", (e) => {
    const b = e.target.closest?.("#live button");
    if (!b) return;
    if (b.id === "s-go") {
      const p = project(), next = p.items[p.at + 1];
      if (!next || Date.now() - pressed < 1500) return; // a double tap mustn't skip a piece
      pressed = Date.now();
      // In practice, jump the pretend clock on to when this is due.
      if (!isNight()) skew = Math.max(now(), next.live) - Date.now();
      starts.push({ id: next.id, t: now() });
    } else if (b.id === "s-undo") { starts.pop(); if (!starts.length) skew = null; }
    else if (b.id === "s-earlier") starts.at(-1).t -= MIN;
    save(); draw(); stayAwake();
  });
  document.addEventListener("visibilitychange", () => { draw(); stayAwake(); });

  const watch = new MutationObserver(draw);
  document.addEventListener("lf-page-interface", () => {
    for (const id of ["fix", "piano-pick"]) if ($(id)) watch.observe($(id), { subtree: true, childList: true, attributeFilter: ["selected"] });
    draw();
  });
  draw();
  setInterval(draw, 1000);
})();
