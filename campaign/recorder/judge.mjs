// What a record says went wrong. A page does what was asked when its preview follows a
// setting, when a pointer's arrival marks a control until it leaves, and when a control
// looks pressed while it is. Everything else that changes and changes back, moves what the
// user is aiming at, or covers it is a finding: `sure` where no page would want it, and
// not where the author or Leaf may have meant it.

const last = (all) => all.at(-1);
/** The value a run of `[ms, value]` holds at `t`. */
export const at = (runs, t) => {
  let value;
  for (const [from, v] of runs ?? []) if (from <= t) value = v;
  return value ?? runs?.[0]?.[1];
};
const nums = (box) => (box && !/[a-z]/.test(box) ? box.split(",").map(Number) : null);
const moved = (a, b) => (a && b ? [Math.round(b[0] - a[0]), Math.round(b[1] - a[1])] : [0, 0]);
const far = ([x, y]) => Math.max(Math.abs(x), Math.abs(y));
const NEAR = 2; // px a person wouldn't see a control move
const alike = (facet, a, b) => {
  if (facet !== "box" || a === b) return a === b;
  const [m, n] = [nums(a), nums(b)];
  return Boolean(m && n) && m.every((v, k) => Math.abs(v - n[k]) < 1);
};

/** Each time a value left and came back: `[from, until, was, became]`. */
export const returns = (facet, runs, down = Infinity) => {
  const out = [];
  for (let i = 0; i < runs.length - 2; i++)
    for (let j = i + 2; j < runs.length; j++)
      if (alike(facet, runs[i][1], runs[j][1])) {
        const between = runs.slice(i + 1, j);
        if (facet === "box" && between.every(([, v]) => alike(facet, v, runs[i][1]))) break;
        out.push([runs[i + 1][0], runs[j][0], runs[i][1], last(between)[1]]);
        // What pointing showed may go and come back with the press, which is two returns.
        if (runs[i + 1][0] >= down) i = j - 1;
        break;
      }
  return out;
};

const KINDS = {
  words: "words or a part changed and changed back",
  "taken-away": "what pointing showed goes as the press starts",
  paint: "another control's look changed and changed back",
  fade: "faded and came back",
  jiggle: "a control moved and moved back",
  "aim-moves": "what the user is aiming at moved",
  "aim-lost": "the pointer is no longer on what it pressed",
  "aim-gone": "the control went as it was used",
  "others-move": "other controls moved",
  "covers-aim": "something came to cover what the user is aiming at",
  covers: "something came to cover what the user was comparing",
  "covers-preview": "something came to cover the preview",
  stays: "something opened stays after the pointer left",
  dims: "settings dimmed",
  "focus-lost": "focus went to nothing",
  "focus-elsewhere": "focus went somewhere else",
  "focus-hidden": "focus landed on something covered or out of view",
  "focus-back": "closing what opened didn't return focus",
  scrolls: "the page scrolled though the control was in view",
  "out-of-reach": "no part of the control can be reached",
  "preview-blink": "the preview changed and changed back at once",
  "preview-held": "the preview differs only while the press lasts",
  "preview-plays": "the preview changed and changed back after the press",
  "off-acts": "a press let go off the control still set something",
  "off-selects": "a press let go off the control selected words",
  "slider-off": "the slider's thumb isn't under the pointer",
};
export const says = (kind) => KINDS[kind];

export function judge(rec, ctl, { route, engine, before, after, drag }) {
  const found = [];
  const mark = (name) => rec.marks.find(([, m]) => m === name)?.[0];
  const end = last(rec.facts.focus ?? [[0]])[0] + 1e6;
  const go = mark("go") ?? 0;
  const down = mark("down") ?? Infinity;
  const up = mark("up") ?? Infinity;
  const leave = mark("leave") ?? end;
  const phase = (t) => (t < down ? (route === "keys" ? "arriving" : "pointing") : t < up ? "held" : t < leave ? "after" : "left");
  const add = (kind, sure, from, until, more) => found.push({ kind, sure, phase: phase(from), ...(Number.isFinite(down) && { press: [down - go, up - go] }), from: from - go, until: until >= end ? null : until - go, ...(until < end && { for: until - from }), ...more });
  const own = (c) => c.of === ctl.key || c.key === ctl.key || c.key.startsWith(`${ctl.key}>`);

  // ---------- changed, and changed back ----------
  const back = [];
  for (const c of rec.changed) {
    if (c.restless || c.region === "float") continue;
    for (const [facet, runs] of Object.entries(c.runs))
      for (const [from, until, was, became] of returns(facet, runs, down)) {
        if (from < go || until >= leave) continue;
        const inForm = c.region === "form";
        let kind, sure;
        if (from < down && until >= down) {
          if (facet !== "show" || was !== null || !inForm) continue;
          [kind, sure] = ["taken-away", false];
        } else if (!inForm) {
          if (facet !== "show" && facet !== "fade") continue;
          kind = until - from <= 70 ? "preview-blink" : from < up && until >= up ? "preview-held" : "preview-plays";
          sure = false;
        } else if (facet === "show") [kind, sure] = ["words", true];
        else if (facet === "fade") [kind, sure] = ["fade", false];
        else if (facet === "paint") {
          // A control looks pressed while it is, and its setting may with it.
          if (own(c) || c.key === ctl.key) continue;
          [kind, sure] = ["paint", false];
        } else {
          if (own(c)) continue;
          [kind, sure] = ["jiggle", false];
        }
        back.push({ kind, sure, from, until, was, became, c, facet });
      }
  }
  const groups = [];
  for (const b of back.sort((a, z) => a.from - z.from)) {
    const g = groups.find((g) => g.kind === b.kind && Math.abs(g.from - b.from) <= 40 && Math.abs(g.until - b.until) <= 40);
    if (g) g.all.push(b);
    else groups.push({ ...b, all: [b] });
  }
  for (const g of groups) {
    const shown = (v) => (v && v !== "·" ? v : null);
    const was = g.facet === "show" ? g.all.map((b) => shown(b.was)).filter(Boolean) : [g.was];
    const became = g.facet === "show" ? g.all.map((b) => shown(b.became)).filter(Boolean) : [g.became];
    if (g.kind === "taken-away" && groups.some((o) => o.kind === "words" && o.from >= down && Math.abs(o.from - g.until) < 60)) continue;
    add(g.kind, g.sure, g.from, g.until, {
      was: was.slice(0, 3),
      became: became.slice(0, 3),
      count: g.all.length,
      where: g.all.slice(0, 4).map((b) => b.c.key),
      names: [...new Set(g.all.map((b) => b.c.name || b.c.setting).filter(Boolean))].slice(0, 6),
      box: g.all.map((b) => b.c.place).filter(Boolean)[0],
    });
  }

  // ---------- moved ----------
  // A dialog over the whole window is what the press asked for, and stands over all.
  const opened = rec.floats.some((f) => f.modal && f.runs.some(([t, v]) => v && t >= go));
  const why = (a, b) => {
    const diff = (name) => {
      const [x, y] = [at(rec.facts[name], a), at(rec.facts[name], b)];
      return x === y ? undefined : `${x} → ${y}`;
    };
    return Object.fromEntries(["scroll", "inner", "forms", "rest"].map((n) => [n, diff(n)]).filter(([, v]) => v));
  };
  const stop = Math.min(leave, end) - 1;
  const track = rec.facts.target ?? [];
  const steps = route === "keys" ? [[down - 1, stop]] : route === "touch" ? [[down - 1, stop]] : [[go, down - 1], [down - 1, stop]];
  for (const [a, b] of opened ? [] : steps) {
    if (!Number.isFinite(a) || b <= a) continue;
    const [was, now] = [at(track, a), at(track, b)];
    const by = moved(nums(was), nums(now));
    const first = track.find(([t, v]) => t > a && v !== was)?.[0] ?? a;
    const others = rec.changed
      .filter((c) => c.ctl && c.sight && c.region === "form" && c.runs.box && !own(c))
      .map((c) => ({ c, by: moved(nums(at(c.runs.box, a)), nums(at(c.runs.box, b))), at: c.runs.box.find(([t]) => t > a)?.[0] }))
      .filter((o) => far(o.by) >= NEAR);
    const most = others.reduce((n, o) => Math.max(n, far(o.by)), 0);
    if (now === "gone" || now === "hidden") {
      add("aim-gone", false, first, end, { name: ctl.name, why: why(a, b) });
    } else if (ctl.moves && !rec.shown.includes(ctl.key)) {
      // An arrow brought an option into view that wasn't.
    } else if (far(by) >= NEAR) {
      const hit = at(rec.facts.hit, b);
      const causes = why(a, b);
      // An arrow's option near an edge is brought clear of it, and a form sent unfinished
      // takes the person to what is missing.
      if ((ctl.moves && !causes.forms && !causes.rest) || (ctl.kind === "submit" && after?.holds !== before.holds && causes.scroll)) {
        add("scrolls", false, first, end, { by: by[1], why: causes, box: nums(now) });
        continue;
      }
      const lost = route === "mouse" && b > down && hit !== "target";
      add(lost ? "aim-lost" : "aim-moves", ctl.tag !== "summary", first, end, { by, on: lost ? hit : undefined, others: others.length, most, why: why(a, b), box: nums(now) });
    } else if (others.length) {
      add("others-move", false, others[0].at ?? a, end, {
        count: others.length,
        most,
        mates: others.filter((o) => rec.mates.includes(o.c.key)).length,
        names: [...new Set(others.map((o) => o.c.name))].slice(0, 5),
        // An answer that opens under its control pushes on what is below it.
        below: Boolean(nums(now)) && others.every((o) => o.by[1] > 0 && o.c.place?.[1] > nums(now)[1]),
        why: why(a, b),
        box: others[0].c.place,
      });
    }
  }
  // Under a still pointer that the control didn't leave, another thing may come to stand.
  if (route === "mouse" && !opened) {
    const hits = (rec.facts.hit ?? []).filter(([t]) => t >= go && t < leave);
    const from = hits.findIndex(([, v]) => v === "target");
    const off = from < 0 ? -1 : hits.findIndex(([, v], i) => i > from && v !== "target" && v !== "outside");
    if (off > 0 && !found.some((f) => f.kind === "aim-lost" || f.kind === "aim-gone") && !drag && !hits[off][1].startsWith("float")) {
      const again = hits.slice(off).find(([, v]) => v === "target")?.[0] ?? end;
      add("aim-lost", true, hits[off][0], again, { on: hits[off][1], by: [0, 0] });
    }
  }

  // ---------- covered ----------
  for (const f of rec.floats) {
    const on = f.runs.find(([t, v]) => v && t >= go);
    if (!on || f.runs.some(([t, v]) => v && t < go)) continue;
    const rest = last(f.runs.filter(([, v]) => v))[1];
    const gone = f.runs.find(([t, v]) => !v && t > on[0])?.[0] ?? end;
    const info = { by: f.name, face: f.face, box: rest.box, asked: ctl.opens };
    if (f.modal) continue;
    if (rest.point || rest.target > 0.25) add("covers-aim", true, on[0], gone, { ...info, share: rest.target });
    if (rest.mates.length || rest.line.length || rest.others.length)
      add("covers", false, on[0], gone, { ...info, mates: rest.mates, line: rest.line, others: rest.others });
    if (rest.preview > 0.04) add("covers-preview", false, on[0], gone, { ...info, share: rest.preview });
    if (route === "mouse" && gone >= end && !ctl.opens && leave < end) add("stays", ctl.kind !== "submit", on[0], gone, info);
  }

  // ---------- dimmed ----------
  const dim = rec.changed
    .filter((c) => c.region === "form" && c.holds && !own(c) && !c.restless && c.runs.fade)
    .map((c) => {
      const start = at(c.runs.fade, go - 1);
      const from = c.runs.fade.find(([t, v]) => t >= go && v < start * 0.7);
      const until = from && c.runs.fade.find(([t, v]) => t > from[0] && v >= start * 0.95);
      return from && { c, from: from[0], until: until?.[0] ?? end, to: Math.min(...c.runs.fade.map(([, v]) => v)) };
    })
    .filter(Boolean);
  if (dim.length)
    add("dims", false, Math.min(...dim.map((d) => d.from)), Math.max(...dim.map((d) => d.until)), {
      count: dim.length,
      to: Math.min(...dim.map((d) => d.to)),
      names: [...new Set(dim.map((d) => d.c.name || d.c.setting || d.c.key))].slice(0, 6),
      through: Math.max(...dim.map((d) => d.until)) > up && Number.isFinite(up),
      box: dim[0].c.place,
    });

  // ---------- focus ----------
  if (Number.isFinite(up) && after && !opened) {
    const inside = rec.floats.some((f) => after.holds.startsWith(f.key)) || (after.at && after.at.key === ctl.key);
    const seenAt = (rec.facts.focus ?? []).find(([t, v]) => t >= down && v === after.holds)?.[0] ?? up;
    if (after.holds === "body" && before.holds !== "body") add("focus-lost", route === "keys" || engine !== "webkit", seenAt, end, { had: before.name });
    else if (after.holds !== "body" && !inside && after.holds !== before.holds) add("focus-elsewhere", false, seenAt, end, { to: after.name, had: before.name });
    else if (route === "keys" && !inside && after.holds !== "body" && !ctl.moves) add("focus-elsewhere", true, seenAt, end, { to: after.name, had: before.name });
  }

  // ---------- the slider ----------
  if (drag) {
    const off = Math.abs(drag.value - drag.at);
    if (off > 0.08 + drag.step) add("slider-off", true, up, end, { value: drag.value, pointer: drag.at });
  }
  return found;
}
