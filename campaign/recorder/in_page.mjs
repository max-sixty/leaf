// What the recorder runs in the page: `install` is sent whole, so it closes over nothing.
//
// `faults.begin()` starts reading after every frame the page draws, and `faults.end()`
// returns what changed: for each element, one run per value it took, each `[ms, value]`.
// An element is read for what a person would see of it: its own words while they show,
// its paint, its opacity and, for a control, its box. What is still is one comparison a
// frame, so a record holds only the changes.
export const install = () => {
  const HOST = "lf-playground";
  const CONTROL =
    "label, button, select, summary, textarea, input:not([type=hidden]), [role=button], [role=radio], [role=switch], [role=slider], [role=tab], [role=checkbox]";
  const MEDIA = "img, canvas, svg, video, iframe, meter, progress, hr";
  const SKIP = new Set(["SCRIPT", "STYLE", "OPTION", "OPTGROUP", "SOURCE", "BR", "TEMPLATE", "LINK"]);
  const clock = () => performance.now();

  const keys = new WeakMap(); // element → the name it keeps through an act
  const pathOf = (el) => {
    const parts = [];
    for (let e = el; e && e !== document.body && parts.length < 9; e = e.parentElement) {
      if (e.id) {
        parts.unshift(`#${e.id}`);
        break;
      }
      let at = 1;
      for (let b = e.previousElementSibling; b; b = b.previousElementSibling) if (b.localName === e.localName) at++;
      const face = [...e.classList].find((c) => !/^lf-ui$/.test(c));
      parts.unshift(`${e.localName}${face ? `.${face}` : ""}:${at}`);
    }
    return parts.join(">");
  };
  const wordsIn = (e) => {
    let out = "";
    for (let n = e.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) out += n.nodeValue;
    return out.replace(/\s+/g, " ").trim().slice(0, 140);
  };
  const tidy = (words) => words.replace(/\s+/g, " ").trim().slice(0, 60);
  const nameOf = (e) => {
    if (!e) return "";
    const label = e.closest("label") ?? e.labels?.[0];
    const own = label ? [...label.childNodes].filter((n) => n.nodeType === 3 || !/^(SMALL|INPUT|SELECT|TEXTAREA|CANVAS|SVG)$/i.test(n.nodeName)).map((n) => n.textContent).join(" ") : "";
    return tidy(e.getAttribute("aria-label") || own || e.innerText || e.getAttribute("title") || e.name || e.id || e.localName);
  };
  const settingOf = (e) => e.closest("fieldset") ?? e.closest("label") ?? e.parentElement;
  const settingName = (e) => {
    const set = e?.closest("fieldset");
    return set ? tidy(set.getAttribute("aria-label") || set.querySelector(":scope > legend")?.textContent || "") : "";
  };
  /** Leaf's own layout for the settings, `top` or `rail`, where the page asks for it. */
  const layoutOf = (e) => {
    const host = e.closest(HOST);
    return host?.hasAttribute("controls") ? host.getAttribute("controls") || "top" : "";
  };
  const inForm = (e) => {
    const form = e.closest("form");
    return Boolean(form && form.closest(HOST) && !e.closest("lf-sample"));
  };
  const FLOATS = ":popover-open, dialog[open], .lf-preview, .lf-tooltip, [role=dialog], [aria-modal=true], :fullscreen";
  // A page that lays out its own form may draw its preview in it. What belongs to a
  // setting there is what stands in one.
  const SETTING = "label, fieldset, button, select, output, legend, footer, input, textarea";
  const regionOf = (e) =>
    e.closest(FLOATS) || e.closest("[popover]") ? "float" : inForm(e) && (layoutOf(e) || e.closest(SETTING)) ? "form" : "preview";
  const seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const round = (n) => Math.round(n * 2) / 2;
  const boxOf = (e) => {
    const r = e.getBoundingClientRect();
    return [round(r.left), round(r.top), round(r.width), round(r.height)];
  };
  const overlap = (a, b) =>
    Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  const shareOf = (a, over) => (a[2] * a[3] ? overlap(a, over) / (a[2] * a[3]) : 0);

  /** The part of a control's box the window and the form it scrolls in show, or null. */
  const inSight = (e) => {
    let [l, t, w, h] = boxOf(e);
    let [r, b] = [Math.min(l + w, innerWidth), Math.min(t + h, innerHeight)];
    [l, t] = [Math.max(l, 0), Math.max(t, 0)];
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      if (!p.matches("form, [data-lf-scroll]")) continue;
      const q = p.getBoundingClientRect();
      [l, t, r, b] = [Math.max(l, q.left), Math.max(t, q.top), Math.min(r, q.right), Math.min(b, q.bottom)];
      // The buttons stand over the foot of a form that scrolls.
      const foot = p.querySelector(":scope > footer");
      if (foot && !foot.contains(e) && getComputedStyle(foot).position === "sticky") b = Math.min(b, foot.getBoundingClientRect().top);
    }
    return r - l > 3 && b - t > 3 && (r - l) * (b - t) > w * h * 0.3 ? [l, t, r - l, b - t] : null;
  };

  // ---------- what can be used ----------
  const pickOf = (label) => (label.control && /^(radio|checkbox)$/.test(label.control.type) ? label.control : null);
  const usable = (e) => {
    if (!e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || e.matches(":disabled, [inert] *") || e.closest("[data-lf-readonly]")) return false;
    if (e.localName === "label") return Boolean(pickOf(e)) && !pickOf(e).disabled;
    if (e.localName === "input" && /^(radio|checkbox)$/.test(e.type)) return ![...e.labels].some((l) => l.checkVisibility());
    const r = e.getBoundingClientRect();
    return r.width >= 4 && r.height >= 4;
  };
  const controlAt = (e) => {
    const c = e?.closest?.(CONTROL);
    if (!c) return null;
    const label = c.closest("label");
    return label && pickOf(label) && !c.matches("button") ? label : c.localName === "label" && !pickOf(c) ? c.control : c;
  };
  const list = () => {
    const all = [...document.querySelectorAll(HOST)].flatMap((host) => [...host.querySelectorAll(CONTROL)]).filter((e) => !e.parentElement.closest(`${HOST} ${HOST}`) && usable(e) && !e.closest("[popover]"));
    const late = (e) => (e.type === "submit" && e.form?.closest(HOST) && e.localName === "button" ? 2 : e.type === "reset" ? 1 : 0);
    return [...new Set(all)]
      .map((e, at) => ({ e, at, late: late(e) }))
      .sort((a, b) => a.late - b.late || a.at - b.at)
      .map(({ e }) => {
        const key = keys.get(e) ?? pathOf(e);
        keys.set(e, key);
        known.set(key, e);
        return facts(e, key);
      });
  };
  const known = new Map();
  const facts = (e, key) => ({
    key,
    name: nameOf(e),
    setting: settingName(e),
    tag: e.localName,
    type: (pickOf(e.localName === "label" ? e : document.createElement("label")) ?? e).type ?? "",
    form: inForm(e),
    layout: layoutOf(e),
    kind: e.matches("[command='--set']") ? "preset" : e.matches(".lf-playground-info") ? "info" : e.type === "submit" ? "submit" : "",
    worded: Boolean(e.innerText?.trim()) && !e.title,
    opens: Boolean(e.getAttribute("popovertarget") || e.getAttribute("aria-haspopup") || e.matches(".lf-playground-info") || e.localName === "summary" || e.hasAttribute("aria-expanded")),
  });

  /** Bring a control into view and say where to press it, or null where nothing of it
   *  can be reached. */
  const reach = (key, { still = false } = {}) => {
    const e = known.get(key);
    if (!e?.isConnected || !usable(e)) return { gone: true };
    const edge = () => {
      const r = e.getBoundingClientRect();
      return r.top >= 60 && r.bottom <= innerHeight - 60;
    };
    const find = () => {
      const r = e.getBoundingClientRect();
      const ys = [0.5, 0.3, 0.7];
      // Sliders that share one track, as a page's own range does, take a press on the thumb alone.
      const along = (e.value - (e.min || 0)) / ((e.max || 100) - (e.min || 0));
      const thumb = (9 + (r.width - 18) * (getComputedStyle(e).direction === "rtl" ? 1 - along : along)) / r.width;
      const xs = e.type === "range" ? [0.5, thumb] : [Math.min(0.5, 24 / r.width), 0.5, 0.25, 0.75, 0.1];
      for (const fy of ys)
        for (const fx of xs) {
          const [x, y] = [r.left + r.width * fx, r.top + r.height * fy];
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
          if (controlAt(document.elementFromPoint(x, y)) === e) return { x, y };
        }
      return null;
    };
    let at = edge() || still ? find() : null;
    if (!at && still) return { far: true };
    if (!at) {
      e.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      at = edge() ? find() : null;
    }
    if (!at) {
      e.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      at = find();
    }
    // A column of settings over the lower half of a phone's window covers the middle.
    for (const top of at ? [] : [120, 220, innerHeight - 160]) {
      if (at) break;
      scrollBy({ top: e.getBoundingClientRect().top - top, behavior: "instant" });
      at = find();
    }
    const r = e.getBoundingClientRect();
    const over = at ? null : document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      ...(at ?? {}),
      hidden: !at,
      over: over ? pathOf(over) : null,
      box: boxOf(e),
      ...(e.type === "range" && { value: (e.value - (e.min || 0)) / ((e.max || 100) - (e.min || 0)), rtl: getComputedStyle(e).direction === "rtl" }),
    };
  };

  // ---------- reading ----------
  let act = null;
  const restless = new Set(); // what moves with nobody touching the page
  let reads = new Map(); // key → record
  let dirty = true;
  new MutationObserver(() => (dirty = true)).observe(document.body, { childList: true, subtree: true });

  const collect = () => {
    dirty = false;
    const live = new Set();
    const take = (e) => {
      if (SKIP.has(e.tagName) || e.ownerSVGElement) return;
      const words = wordsIn(e);
      const ctl = e.matches(CONTROL);
      const media = e.matches(MEDIA);
      let key = keys.get(e);
      if (!words && !ctl && !media && !(key && reads.has(key))) {
        const s = getComputedStyle(e);
        if (s.display === "contents" || (s.backgroundColor === "rgba(0, 0, 0, 0)" && s.borderTopWidth === "0px" && s.borderLeftWidth === "0px" && s.backgroundImage === "none" && e.localName !== "fieldset")) return;
      }
      if (!key) {
        key = pathOf(e);
        // A node that took a place another still holds is another thing.
        for (let other = reads.get(key); other && other.e !== e && other.e.isConnected; other = reads.get(key)) key += "+";
        keys.set(e, key);
      }
      live.add(key);
      const rec = reads.get(key);
      if (rec && rec.e === e) return;
      const region = regionOf(e);
      const fresh = { e, key, region, ctl, style: getComputedStyle(e), before: region === "form" && e.matches("label, button, fieldset") ? getComputedStyle(e, "::before") : null, runs: rec?.runs ?? {}, last: rec?.last ?? {}, place: rec?.place };
      reads.set(key, fresh);
    };
    for (const host of document.querySelectorAll(HOST)) if (!host.parentElement.closest(HOST)) for (const e of host.querySelectorAll("*")) take(e);
  };

  const note = (rec, facet, value, t) => {
    if (rec.last[facet] === value && facet in rec.last) return;
    const first = !(facet in rec.last);
    rec.last[facet] = value;
    (rec.runs[facet] ??= []).push([t, value]);
    if (!first || act.marks.length) {
      if (act.marks.length) act.moved = restless.has(rec.key) ? act.moved : t;
      else if (!first) restless.add(rec.key);
    }
  };
  const readOne = (rec, t) => {
    const { e, style } = rec;
    if (!e.isConnected) {
      if (rec.last.show !== null) note(rec, "show", null, t);
      return;
    }
    const r = e.getBoundingClientRect();
    const shows = r.width >= 2 && r.height >= 2 && seen(e);
    const own = wordsIn(e);
    note(rec, "show", shows ? own || "·" : null, t);
    if (!shows) return;
    rec.place = [round(r.left), round(r.top), round(r.width), round(r.height)];
    note(rec, "fade", Math.round(style.opacity * 20) / 20, t);
    if (rec.region !== "form") return;
    const ring = style.outlineStyle === "none" ? "" : `${style.outlineColor} ${style.outlineWidth}`;
    const b = rec.before;
    const mark = b && b.content !== "none" && b.content !== "normal" ? `${b.content.slice(0, 20)} ${b.backgroundColor} ${b.opacity}` : "";
    note(rec, "paint", `${style.color}|${style.backgroundColor}|${style.borderTopColor}|${style.boxShadow}|${style.textDecorationLine}|${ring}|${mark}`, t);
    if (rec.ctl) note(rec, "box", rec.place.join(), t);
  };

  let point = null; // where the pointer or finger is
  const facet = (name, value, t) => {
    const all = (act.facts[name] ??= []);
    if (!all.length || all.at(-1)[1] !== value) {
      if (all.length && act.marks.length) act.moved = t;
      all.push([t, value]);
    }
  };
  const settingWords = () => [...document.querySelectorAll(".lf-playground-words")];
  const readFloats = (t) => {
    const on = new Set();
    for (const e of document.querySelectorAll(FLOATS)) {
      if (e.parentElement?.closest(FLOATS) || !seen(e)) continue;
      const box = boxOf(e);
      if (box[2] < 4 || box[3] < 4) continue;
      const key = keys.get(e) ?? pathOf(e);
      keys.set(e, key);
      on.add(key);
      const f = act.floats.get(key) ?? { key, name: tidy(e.getAttribute("aria-label") || e.innerText || ""), face: e.className.slice(0, 60), modal: e.matches("dialog:modal, :fullscreen") || (e.matches("[role=dialog], [aria-modal=true]") && box[2] * box[3] > innerWidth * innerHeight * 0.6), runs: [], box: null };
      act.floats.set(key, f);
      if (f.box === box.join() && f.runs.at(-1)?.[1]) continue;
      f.box = box.join();
      const target = known.get(act.target);
      const mates = target ? new Set([...settingOf(target).querySelectorAll(CONTROL)].map(controlAt).filter((c) => c && c !== target && usable(c))) : new Set();
      const under = (c) => {
        const at = !e.contains(c) && c.checkVisibility({ visibilityProperty: true }) ? inSight(c) : null;
        return Boolean(at) && shareOf(at, box) > 0.2;
      };
      const host = (target ?? document.querySelector(HOST)).closest(HOST);
      const parts = host ? [...host.querySelectorAll(":scope > :not(form, [popover], [data-lf-gen])")] : [];
      const window_ = [0, 0, innerWidth, innerHeight];
      const visible = parts.map(boxOf).filter((b) => overlap(b, window_) > 0);
      const area = visible.reduce((n, b) => n + overlap(b, window_), 0);
      f.runs.push([
        t,
        {
          box,
          target: target && !e.contains(target) ? Math.round(shareOf(boxOf(target), box) * 100) / 100 : 0,
          point: Boolean(point && !e.contains(target) && overlap([point[0], point[1], 1, 1], box) > 0),
          mates: [...mates].filter(under).map(nameOf),
          others: [...document.querySelectorAll(`${HOST} form :is(${CONTROL})`)].map(controlAt).filter((c, i, a) => c && c !== target && !mates.has(c) && a.indexOf(c) === i && usable(c) && under(c)).map(nameOf).slice(0, 12),
          line: settingWords().filter((w) => target && settingOf(target).contains(w) && shareOf(boxOf(w), box) > 0.1).map((w) => tidy(w.innerText)),
          preview: area ? Math.round((visible.reduce((n, b) => n + overlap(b, box), 0) / area) * 100) / 100 : 0,
        },
      ]);
      if (act.marks.length) act.moved = t;
    }
    for (const f of act.floats.values())
      if (!on.has(f.key) && f.runs.at(-1)?.[1]) {
        f.runs.push([t, null]);
        if (act.marks.length) act.moved = t;
      }
  };
  const whoHolds = () => {
    const at = document.activeElement;
    if (!at || at === document.body) return "body";
    const key = keys.get(at) ?? pathOf(at);
    keys.set(at, key);
    return key;
  };
  const read = () => {
    const t = Math.round(clock() - act.t0);
    const began = clock();
    if (dirty) collect();
    for (const rec of reads.values()) readOne(rec, t);
    readFloats(t);
    facet("scroll", `${round(scrollX)},${round(scrollY)}`, t);
    facet("focus", whoHolds(), t);
    const target = known.get(act.target);
    if (target?.isConnected) facet("target", target.checkVisibility() ? boxOf(target).join() : "hidden", t);
    else if (act.target) facet("target", "gone", t);
    if (point) {
      const hit = document.elementFromPoint(...point);
      const c = controlAt(hit);
      facet("hit", c === target ? "target" : hit?.closest(FLOATS) ? `float ${pathOf(hit.closest(FLOATS))}` : c ? `control ${nameOf(c)}` : hit ? "none" : "outside", t);
    }
    const host = (target ?? document.querySelector(HOST))?.closest(HOST);
    if (host) {
      const forms = [...host.querySelectorAll("form")].filter((f) => !f.parentElement.closest("form"));
      facet("forms", forms.map((f) => Math.round(f.getBoundingClientRect().height)).join(), t);
      facet("rest", [...host.querySelectorAll(":scope > :not(form, [popover], [data-lf-gen])")].map((p) => Math.round(p.getBoundingClientRect().height)).join(), t);
      const scroller = target?.closest("form");
      if (scroller) facet("inner", round(scroller.scrollTop), t);
    }
    act.start ??= places();
    act.shown ??= new Set([...reads.values()].filter((rec) => rec.ctl && rec.region === "form" && inSight(rec.e)).map((rec) => rec.key));
    act.frames++;
    act.cost += clock() - began;
    act.worst = Math.max(act.worst, clock() - began);
  };

  let inputs = 0;
  const PHASE = { pointerdown: "down", mousedown: "down", touchstart: "down", keydown: "down", pointerup: "up", mouseup: "up", touchend: "up", keyup: "up", pointercancel: "up" };
  for (const type of [...Object.keys(PHASE), "pointermove", "touchmove", "input", "beforeinput"])
    addEventListener(
      type,
      (event) => {
        inputs++;
        const p = event.touches?.[0] ?? event;
        if (type === "pointermove" || type === "pointerdown" || type === "touchstart") point = [p.clientX, p.clientY];
        const phase = PHASE[type];
        if (act && phase && act.next === phase) {
          if (phase === "down") act.point = point;
          act.marks.push([Math.round(clock() - act.t0), phase]);
          act.moved = act.marks.at(-1)[0];
          act.next = act.then.shift();
        }
      },
      { capture: true, passive: true },
    );
  const channel = new MessageChannel();
  channel.port1.onmessage = ({ data: [mine, had] }) => {
    // An input handled since the frame has changed what no frame has drawn yet.
    if (act && act.id === mine && had === inputs) read();
  };
  let ids = 0;
  const loop = (id) => () => {
    if (act?.id !== id) return;
    channel.port2.postMessage([id, inputs]);
    requestAnimationFrame(loop(id));
  };

  const places = () => {
    const out = {};
    for (const rec of reads.values()) if (rec.ctl && rec.region === "form" && rec.place) out[rec.key] = rec.place;
    return out;
  };
  window.faults = {
    list,
    reach,
    /** Read each frame from here on; `phases` are the inputs to come, in order. */
    begin(target, phases) {
      reads = new Map();
      collect();
      if (!phases.touch) point = phases.keys ? null : point;
      else point = null;
      const [next, ...then] = phases.order;
      act = { id: ++ids, t0: clock(), target, next, then, marks: [], frames: 0, cost: 0, worst: 0, moved: 0, facts: {}, floats: new Map() };
      requestAnimationFrame(loop(act.id));
    },
    aim(key) {
      act.target = key;
    },
    mark(phase) {
      act.marks.push([Math.round(clock() - act.t0), phase]);
      act.moved = act.marks.at(-1)[0];
    },
    /** Resolves once nothing has changed for `still` ms, or `cap` ms have passed. */
    quiet: (still, cap) =>
      new Promise((done) => {
        const from = clock();
        const look = () => {
          const now = clock();
          const since = Math.max(act.moved + act.t0, from);
          if (now - since >= still || now - from >= cap) done(Math.round(now - from));
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
    end() {
      // WebKit can hold back every reading of a short act, as while the pictures an ⓘ
      // opened are torn down. One reading then says where the act ended.
      if (!act.frames) read();
      const a = act;
      act = null;
      const changed = [];
      for (const rec of reads.values()) {
        const runs = Object.fromEntries(Object.entries(rec.runs).filter(([, all]) => all.length > 1));
        if (!Object.keys(runs).length) continue;
        const e = rec.e;
        changed.push({
          key: rec.key,
          region: rec.region,
          ctl: rec.ctl,
          holds: rec.ctl || Boolean(e.querySelector(CONTROL) || e.closest(CONTROL)),
          sight: rec.ctl && e.isConnected ? Boolean(inSight(e)) : true,
          restless: restless.has(rec.key),
          setting: e.isConnected ? settingName(e) : "",
          name: rec.ctl && e.isConnected ? nameOf(e) : "",
          parent: e.parentElement ? (keys.get(e.parentElement) ?? pathOf(e.parentElement)) : rec.key.replace(/>[^>]*$/, ""),
          of: e.isConnected && controlAt(e) ? (keys.get(controlAt(e)) ?? pathOf(controlAt(e))) : null,
          place: rec.place,
          runs,
        });
      }
      const target = known.get(a.target);
      return {
        epoch: performance.timeOrigin + a.t0,
        marks: a.marks,
        ended: Math.round(clock() - a.t0),
        frames: a.frames,
        ms: Math.round(a.cost * 10) / 10,
        worst: Math.round(a.worst * 10) / 10,
        watched: reads.size,
        facts: a.facts,
        floats: [...a.floats.values()].map(({ box, ...f }) => f),
        changed,
        start: a.start ?? {},
        shown: [...(a.shown ?? [])],
        mates: target?.isConnected ? [...settingOf(target).querySelectorAll(CONTROL)].map((c) => keys.get(c)).filter(Boolean) : [],
        point: a.point ?? null,
        size: [innerWidth, innerHeight],
      };
    },
    /** What a key would act on now. */
    focused() {
      const e = document.activeElement;
      const host = e?.closest?.(HOST);
      if (!host) return null;
      const c = controlAt(e) ?? e;
      const key = keys.get(c) ?? pathOf(c);
      keys.set(c, key);
      known.set(key, c);
      const r = e.getBoundingClientRect();
      const shownAs = r.width > 3 && seen(e) ? e : c;
      const s = shownAs.getBoundingClientRect();
      const mid = [s.left + s.width / 2, s.top + s.height / 2];
      const hit = document.elementFromPoint(...mid);
      const clear = Boolean(hit && (shownAs.contains(hit) || hit.contains(shownAs) || controlAt(hit) === c));
      return {
        ...facts(c, key),
        iframe: e.localName === "iframe",
        ring: e.matches(":focus-visible"),
        clear,
        over: clear || !hit ? null : pathOf(hit),
        inView: mid[1] >= 0 && mid[1] < innerHeight && mid[0] >= 0 && mid[0] < innerWidth,
        place: boxOf(shownAs),
        scroll: scrollY,
      };
    },
    holds: whoHolds,
    node: (key) => known.get(key),
    nameOfKey: (key) => {
      const e = known.get(key) ?? [...reads.values()].find((r) => r.key === key)?.e;
      return e ? nameOf(e) : key;
    },
    /** Put focus just before the `at`th playground, so Tab walks into it. */
    before(at) {
      const host = [...document.querySelectorAll(HOST)].filter((h) => !h.parentElement.closest(HOST))[at];
      if (!host) return false;
      document.getElementById("faults-start")?.remove();
      const start = document.createElement("span");
      start.id = "faults-start";
      start.tabIndex = -1;
      host.before(start);
      start.focus({ preventScroll: true });
      host.scrollIntoView({ block: "start", behavior: "instant" });
      return true;
    },
    /** Go on from a control the page drew anew, or from the one that took its place. */
    resume(key, used) {
      const all = [...document.querySelectorAll(HOST)].flatMap((host) => [...host.querySelectorAll(CONTROL)]).filter((e) => !e.matches("label") && !e.disabled && usable(e));
      const same = all.find((e) => pathOf(controlAt(e) ?? e) === key);
      const next = same ?? all.find((e) => !used.includes(`tab ${keys.get(controlAt(e) ?? e) ?? pathOf(controlAt(e) ?? e)}`));
      next?.focus({ preventScroll: true });
      // Tab then leaves it for the next.
      return Boolean(next);
    },
    open: () => [...document.querySelectorAll(FLOATS)].filter((e) => !e.parentElement?.closest(FLOATS) && seen(e) && boxOf(e)[2] > 4).map((e) => pathOf(e)),
    invalid: () => [...document.querySelectorAll(`${HOST} form`)].some((f) => !f.checkValidity?.call || f.querySelector(":invalid")),
    frames: () => document.querySelectorAll(`${HOST} iframe`).length,
    elements: () => document.querySelectorAll(`${HOST} *`).length,
  };
};
