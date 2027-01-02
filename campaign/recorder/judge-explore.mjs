// What a record of one act on a reading widget says went wrong. Takes what
// in-page-explore.mjs's `end` returns. A finding here is something to look at on the
// film, not yet a fault: `sure` marks those no page would want.
import { at, returns } from "./judge.mjs";
const nums = (b) => (b && !/[a-z]/.test(b) ? b.split(",").map(Number) : null);
const last = (a) => a.at(-1);

export function judge(rec, ctl, act, { revised } = {}) {
  const found = [];
  const mark = (n) => rec.marks.find(([, m]) => m === n)?.[0];
  const lastMark = (n) => rec.marks.findLast(([, m]) => m === n)?.[0];
  const go = mark("go") ?? 0;
  const down = mark("down") ?? Infinity;
  const up = lastMark("up") ?? Infinity;
  const leave = mark("leave") ?? rec.ended;
  const landed = rec.marks.filter(([, m]) => /^(reply|revise)/.test(m));
  const phase = (t) => (t < down ? "pointing" : t < up ? "held" : t < leave ? "after" : "left");
  const add = (kind, sure, from, until, more) => found.push({ kind, sure, act, phase: phase(from), from, until, ...more });

  // Left and came back, with the pointer still or while the press lasts.
  const back = [];
  for (const c of rec.changed)
    for (const [facet, runs] of Object.entries(c.runs)) {
      for (const [from, until, was, became] of returns(facet, runs, down)) {
        if (until >= leave || from < go) continue;
        if (from < down && until >= down - 5) {
          // What pointing showed and a press takes away.
          if (facet !== "show" || was !== null) continue;
          back.push({ kind: "taken-away", from, until, was, became, c, facet });
          continue;
        }
        if (facet === "paint" && c.own) continue;
        // A revised passage shows itself in yellow and fades.
        if (facet === "paint" && /agent|then|select/.test(act) && revised && c.key.includes(revised)) continue;
        if (facet === "state" && /^(drag|twice)$/.test(act)) continue;
        if (facet === "show" && act === "twice" && c.own) continue;
        back.push({ kind: { show: "words", box: "jiggle", paint: "paint", fade: "fade", state: "state" }[facet], from, until, was, became, c, facet });
      }
    }
  // Words that stood only while the press lasted, or for an instant after it, where the
  // press then brought others, so nothing "came back".
  if (Number.isFinite(up) && /^(hold|agent|enter)$/.test(act))
    for (const c of rec.changed) {
      const runs = c.runs.show ?? [];
      for (let i = 1; i < runs.length - 1; i++) {
        const [t, v] = runs[i];
        const until = runs[i + 1][0];
        if (v === null || t < down || until >= leave || runs.some(([, w], j) => j !== i && w === v) || back.some((b) => b.c === c && b.from <= t && b.until >= until)) continue;
        if ((t < up && Math.abs(until - up) < 300) || (t >= up && until - t < 250)) back.push({ kind: "passing", from: t, until, was: runs[i - 1][1], became: v, c, facet: "show" });
      }
    }
  const groups = [];
  for (const b of back.sort((a, z) => a.from - z.from)) {
    const g = groups.find((g) => g.kind === b.kind && Math.abs(g.from - b.from) <= 40 && Math.abs(g.until - b.until) <= 40);
    if (g) g.all.push(b);
    else groups.push({ ...b, all: [b] });
  }
  for (const g of groups) {
    const big = g.kind === "jiggle" ? Math.max(...g.all.map((b) => { const [m, n] = [nums(b.was), nums(b.became)]; return m && n ? Math.max(...m.map((v, i) => Math.abs(v - n[i]))) : 0; })) : undefined;
    if (big !== undefined && big < 2) continue;
    // A box that outlasts a press, or a mark that plays, is most often meant.
    const held = g.from >= down && g.from < up && Math.abs(g.until - up) < 400;
    add(g.kind, held && !/paint|passing/.test(g.kind), g.from, g.until, {
      held, by: big, count: g.all.length,
      was: g.all.slice(0, 3).map((b) => b.was), became: g.all.slice(0, 3).map((b) => b.became),
      where: g.all.slice(0, 4).map((b) => b.c.key), chrome: g.all.every((b) => b.c.chrome), self: g.all.every((b) => b.c.self),
      box: g.all.map((b) => b.c.place).find(Boolean),
    });
  }

  // The thing under the pointer.
  const track = (rec.facts.target ?? []).filter(([t]) => t < leave);
  const start = nums(at(track, Math.min(down, 1e9) - 1)) ?? nums(track[0]?.[1]);
  const arrive = nums(at(track, go));
  const off = (b, a) => (a && b ? [b[0] - a[0], b[1] - a[1]] : [0, 0]);
  const far = ([x, y]) => Math.max(Math.abs(x), Math.abs(y));
  const scrolled = Object.entries(rec.facts).filter(([n, r]) => (n === "scroll" || n.startsWith("in ")) && r.length > 1).map(([n, r]) => `${n}: ${r.slice(0, 1).concat(r.slice(-1)).map(([, v]) => v).join(" → ")}`);
  if (act !== "drag" && ctl) {
    const held = track.filter(([t, v]) => t >= down && t < up && nums(v)).map(([t, v]) => [t, off(nums(v), start)]);
    const worst = held.reduce((m, h) => (far(h[1]) > far(m[1]) ? h : m), [0, [0, 0]]);
    if (far(worst[1]) >= 2) add("aim-moves-held", true, worst[0], null, { by: worst[1], scrolled, landed });
    const end = last(track)?.[1];
    if (/gone|hidden/.test(end)) add("aim-gone", false, last(track)[0], null, { end });
    else if (far(off(nums(end), start)) >= 2 && !(far(worst[1]) >= 2 && far(off(nums(end), start)) === far(worst[1]))) add("aim-moves-after", false, track.find(([t]) => t >= down)?.[0] ?? 0, null, { by: off(nums(end), start), scrolled, landed });
    if (far(off(start, arrive)) >= 2) add("aim-moves-pointing", false, go, null, { by: off(start, arrive), scrolled });
    if (act !== "off") {
      const hits = (rec.facts.hit ?? []).filter(([t]) => t >= go && t < leave);
      const i = hits.findIndex(([, v]) => v === "target");
      const lost = i < 0 ? null : hits.slice(i).find(([, v]) => v !== "target");
      if (lost) add("aim-lost", lost[0] < up, lost[0], hits.find(([t, v]) => t > lost[0] && v === "target")?.[0] ?? null, { on: lost[1] });
    }
  }
  if (scrolled.length && !["drag"].includes(act)) add("scrolls", false, 0, null, { scrolled });
  // Focus that was somewhere and is nowhere.
  const focus = rec.facts.focus ?? [];
  if (focus.length > 1 && last(focus)[1] === "body" && focus.some(([, v]) => v !== "body")) add("focus-lost", true, last(focus)[0], null, { had: focus.findLast(([, v]) => v !== "body")[1] });
  const sel = rec.facts.selection ?? [];
  if (sel.length > 1 && last(sel)[1] && ctl && ctl.why !== "mark" && !/^(pre|textarea|input|leaf-text|img)$/.test(ctl.tag)) add("selects-words", act !== "drag", last(sel)[0], null, { words: last(sel)[1] });
  // A press let go elsewhere should have done nothing.
  const lasting = rec.changed.filter((c) => !c.chrome).flatMap((c) => ["show", "state"].filter((f) => c.runs[f] && c.runs[f][0][1] !== last(c.runs[f])[1]).map((f) => ({ key: c.key, f, was: c.runs[f][0][1], now: last(c.runs[f])[1], box: c.place })));
  if (act === "off" && lasting.length) add("let-go-acts", false, down, null, { count: lasting.length, what: lasting.slice(0, 4), box: lasting[0].box });
  return { found, lasting: lasting.length };
}
