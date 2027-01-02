// What a record of one act on an answering widget says went wrong. No browser in it.
// Times are ms since the act's `go`; `press` gives the press's own two ends.
import { at, returns } from "./judge.mjs";

const nums = (box) => (box && !/[a-z]/.test(box) ? box.split(",").map(Number) : null);
const moved = (a, b) => (a && b ? [Math.round((b[0] - a[0]) * 10) / 10, Math.round((b[1] - a[1]) * 10) / 10] : [0, 0]);
const far = ([x, y]) => Math.max(Math.abs(x), Math.abs(y));

export const SAYS = {
  "words-return": "words or a mark changed and changed back",
  "state-return": "a control's state changed and changed back",
  "paint-return": "another thing's look changed and changed back",
  "fade-return": "something faded and came back",
  "box-return": "something moved and moved back",
  "aim-moves": "what the person is pressing moved",
  "aim-shifts": "the control moved once the press was over",
  "aim-lost": "the pointer no longer stands on what it pressed",
  "click-lost": "the release landed on nothing, or on something else",
  "focus-lost": "focus went to nothing",
  "focus-moved": "focus went to another control",
  "left-took": "moving off before the release still did something",
  "undo-differs": "undo didn't put back what stood before",
  "words-lost": "typed words went",
  "selection-lost": "the selection went",
  "field-left": "the field lost focus",
  "opened-shut": "what the person opened was shut",
  "reload-differs": "a reload shows something else",
  "tab-lost": "the next Tab starts again from the page's start",
  "film-held": "the picture differs only while the press lasts",
  scrolls: "the page scrolled",
  "page-error": "the page raised an error",
};

export function judge(rec, ctl, { act, route, before, after }) {
  const found = [];
  const mark = (name) => rec.marks.find(([, m]) => m === name)?.[0];
  const go = mark("go") ?? 0;
  const down = mark("down") ?? Infinity;
  const up = mark("up") ?? Infinity;
  const off = mark("off") ?? Infinity;
  const leave = mark("leave") ?? Infinity;
  const agent = mark("agent") ?? Infinity;
  const phase = (t) => (t < down ? "pointing" : t < up ? (t >= off ? "moved off" : "held") : t < leave ? "after" : "left");
  const add = (kind, sure, from, until, more = {}) => found.push({ kind, says: SAYS[kind], sure, act, phase: phase(from), press: [down - go, up - go], ...(Number.isFinite(agent) && { agent: agent - go }), from: from - go, until: until === null ? null : until - go, ...more });

  const back = [];
  for (const c of rec.changed) {
    if (c.restless) continue;
    for (const [facet, runs] of Object.entries(c.runs))
      for (const [from, until, was, became] of returns(facet, runs, Number.isFinite(down) ? down : undefined)) {
        if (from < go || until > leave + 4) continue;
        // Two presses turn a thing on and off, and a pointer on its way lights what it passes.
        if (act === "field" && c.chrome) continue;
        if (act === "drag" && from < down + 420) continue;
        if (act === "double" || (from >= off && facet === "paint")) continue;
        // What pointing shows goes as the pointer goes.
        if (from < down && until >= down && facet === "paint") continue;
        if (facet === "paint" || facet === "fade") {
          // A control, and the card or row it stands in, may look pressed while it is.
          if (c.own || c.round) continue;
          if (from < down && Number.isFinite(down)) continue;
        }
        if (facet === "box" && far(moved(nums(was), nums(became))) < 1.5 && !(Math.abs(nums(was)[2] - nums(became)[2]) > 1.5 || Math.abs(nums(was)[3] - nums(became)[3]) > 1.5)) continue;
        back.push({ kind: { show: "words-return", state: "state-return", paint: "paint-return", fade: "fade-return", box: "box-return" }[facet], from, until, was, became, c });
      }
  }
  const groups = [];
  for (const b of back.sort((a, z) => a.from - z.from)) {
    const g = groups.find((g) => g.kind === b.kind && Math.abs(g.from - b.from) <= 50 && Math.abs(g.until - b.until) <= 50);
    if (g) g.all.push(b);
    else groups.push({ ...b, all: [b] });
  }
  for (const g of groups) {
    const of = (v) => (v === null ? "(nothing)" : v === "·" ? "(a mark)" : v);
    // Of a thing and all it holds, the smallest says most.
    const all = g.all.sort((a, b) => (a.c.place ? a.c.place[2] * a.c.place[3] : 1e9) - (b.c.place ? b.c.place[2] * b.c.place[3] : 1e9));
    add(g.kind, /words|state/.test(g.kind), g.from, g.until, {
      for: g.until - g.from,
      count: all.length,
      was: all.slice(0, 3).map((b) => of(b.was)),
      became: all.slice(0, 3).map((b) => of(b.became)),
      where: all.slice(0, 3).map((b) => `${b.c.tag}.${b.c.cls.split(" ").slice(0, 2).join(".")}`),
      keys: all.slice(0, 3).map((b) => b.c.key),
      chrome: all.every((b) => b.c.chrome),
      own: all.some((b) => b.c.own),
      box: all[0].c.place,
    });
  }

  // ---------- where the pointer stands ----------
  const track = rec.facts.target ?? [];
  const scrolled = (a, b) => at(rec.facts.scroll, a) !== at(rec.facts.scroll, b);
  const step = (kind, a, b, sure) => {
    const [was, now] = [nums(at(track, a)), nums(at(track, b))];
    const by = moved(was, now);
    if (!was || !now || far(by) < 2) return;
    const first = track.find(([t, v]) => t > a && v !== at(track, a))?.[0] ?? a;
    add(kind, sure, first, null, { by, scrolled: scrolled(a, b), hit: at(rec.facts.hit, b), box: now });
  };
  if (Number.isFinite(down) && act !== "drag") {
    step("aim-moves", down - 1, Math.min(up, off) - 1, true);
    if (act !== "double" && up < Infinity) step("aim-shifts", up, Math.min(leave, rec.ended), false);
    if (route === "mouse" && off === Infinity) {
      const held = (rec.facts.hit ?? []).filter(([t]) => t >= down && t < up);
      const gone = held.find(([, v]) => v !== "target");
      if (gone && at(rec.facts.hit, down - 1) === "target") add("aim-lost", true, gone[0], null, { on: gone[1] });
    }
  }
  if (route !== "keys" && Number.isFinite(up) && off === Infinity && !["drag", "double", "field"].includes(act) && ctl.kind !== "field") {
    const click = rec.clicks.find(([t]) => t >= down);
    if (!click) add("click-lost", false, up, null, { on: null });
    else if (click[1] !== "target") add("click-lost", false, up, null, { on: click[1] });
  }

  // ---------- focus ----------
  if (after && before && Number.isFinite(up)) {
    if (!after.focus && (before.focus || route === "keys")) add("focus-lost", true, up, null, { had: before.focus?.name, ...after.next });
    else if (route === "keys" && after.focus && before.focus && after.focus.key !== before.focus.key) add("focus-moved", false, up, null, { had: before.focus.name, to: after.focus.name, key: after.focus.key, clear: after.focus.clear, inView: after.focus.inView });
  }
  if (route === "keys" && scrolled(Number.isFinite(down) ? down - 1 : go, rec.ended) && !before?.moving) {
    const [a, b] = [at(rec.facts.scroll, down - 1), at(rec.facts.scroll, rec.ended)];
    add("scrolls", false, down, null, { was: a, became: b });
  }
  return found;
}

/** What two readings of the whole page differ in. */
export const differ = (a, b) => {
  const out = [];
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[key] !== b[key]) out.push([key, a[key] ?? null, b[key] ?? null]);
  return out;
};
