// What a record of Leaf's own controls says went wrong. `sure` where nobody would want it.
const last = (a) => a?.at(-1);
export const at = (runs, t) => { let v; for (const [f, x] of runs ?? []) if (f <= t) v = x; return v ?? runs?.[0]?.[1]; };
const nums = (b) => (b && /^[-\d.,]+$/.test(b) ? b.split(",").map(Number) : null);
const far = (a, b) => (a && b ? [Math.round(b[0] - a[0]), Math.round(b[1] - a[1])] : null);
const big = (d, n = 2) => d && Math.max(Math.abs(d[0]), Math.abs(d[1])) >= n;
const alike = (facet, a, b) => a === b || (facet === "box" && a && b && nums(a)?.every((v, i) => Math.abs(v - nums(b)[i]) < 1.5));
export const returns = (facet, runs) => {
  const out = [];
  for (let i = 0; i < runs.length - 2; i++)
    for (let j = i + 2; j < runs.length; j++)
      if (alike(facet, runs[i][1], runs[j][1])) {
        const mid = runs.slice(i + 1, j);
        if (mid.every(([, v]) => alike(facet, v, runs[i][1]))) break;
        out.push([runs[i + 1][0], runs[j][0], runs[i][1], mid.find(([, v]) => !alike(facet, v, runs[i][1]))[1]]);
        i = j - 1;
        break;
      }
  return out;
};
export function judge(rec, act) {
  const found = [];
  const mark = (n) => rec.marks.find(([, m]) => m === n)?.[0];
  const go = mark("go") ?? 0, end = rec.ended, down = mark("down"), up = mark("up"), leave = mark("leave") ?? end;
  const agent = mark("agent") ?? Infinity;
  const phase = (t) => (t < (down ?? 0) ? "arriving" : t < (up ?? 0) ? "held" : t < leave ? "after" : "left");
  const add = (kind, sure, from, until, more) => found.push({ kind, sure, phase: phase(from), from, until, ...more });

  const groups = [];
  for (const c of rec.changed) {
    if (/^(live|tooltip)$/.test(c.region)) continue;
    for (const [facet, runs] of Object.entries(c.runs)) {
      if (facet === "scroll") continue;
      for (const [from, until, was, became] of returns(facet, runs)) {
        if (from < (down ?? go) || until > leave) continue;
        if (c.mine && /paint|fade/.test(facet)) continue; // a control looks pressed while it is
        const g = groups.find((g) => g.facet === facet && Math.abs(g.from - from) < 35 && Math.abs(g.until - until) < 35 && g.mine === c.mine);
        const one = { key: c.key, was, became, place: c.place, region: c.region };
        if (g) g.all.push(one); else groups.push({ facet, from, until, mine: c.mine, all: [one] });
      }
    }
  }
  const KIND = { show: "words-return", paint: "paint-returns", fade: "fades-and-returns", box: "moves-and-returns" };
  for (const g of groups) add(KIND[g.facet], g.facet === "show", g.from, g.until, { mine: g.mine, count: g.all.length, for: g.until - g.from, regions: [...new Set(g.all.map((a) => a.region))], of: g.all.slice(0, 4).map(({ key, was, became }) => ({ key, was, became })), box: g.all[0].place });

  const f = rec.facts;
  if (act.press && Number.isFinite(down) && Number.isFinite(up)) {
    const [a, b] = [at(f.target, down - 1), at(f.target, up)];
    const by = far(nums(a), nums(b));
    if (b === "gone" || b === "hidden") add("aim-gone-while-held", true, f.target.find(([, v]) => v === b)[0], up, { was: a });
    else if (big(by)) add("aim-moves-while-held", true, f.target.find(([t, v]) => t > down && v !== a)?.[0], up, { by });
    const hit = at(f.hit, up);
    if (act.route === "mouse" && !act.off && at(f.hit, down) === "target" && hit !== "target") add("aim-lost-while-held", true, f.hit.find(([t, v]) => t > down && v !== "target")?.[0], up, { on: hit });
    const arrive = far(nums(at(f.target, go)), nums(at(f.target, down - 1)));
    if (big(arrive)) add("aim-moves-as-pointer-rests", true, go, down, { by: arrive });
    const clicks = rec.events.filter(([t, type]) => type === "click" && t >= down);
    if (!act.off && act.route !== "keys" && !clicks.some((c) => c[3] === "target")) add("press-lost", true, up, end, { clicks: clicks.map((c) => c[3]) });
    const then = far(nums(at(f.target, up)), nums(at(f.target, Math.min(leave, end))));
    if (big(then) && !big(by)) add("aim-moves-after", false, f.target.find(([t, v]) => t > up && !alike("box", v, at(f.target, up)))?.[0] ?? up, end, { by: then });
  }
  if (last(f.focus)?.[1] === "body" && at(f.focus, go) !== "body") add("focus-to-body", act.route === "keys", f.focus.findLast(([, v]) => v === "body")[0], end, { had: at(f.focus, go) });
  // What the agent's own act took from the person.
  if (Number.isFinite(agent)) {
    const over = act.press ? (act.press && up > agent ? up - 1 : agent) : end;
    for (const [name, kind] of [["value", "words-changed"], ["caret", "caret-moved"], ["focus", "focus-moved"], ["open", "surface-changed"], ["selection", "selection-changed"], ["scroll", "page-scrolled"]]) {
      if (act.typing && (name === "value" || name === "caret")) continue;
      const a = at(f[name], agent), b = at(f[name], over);
      if (a !== b) add(`agent-${kind}`, !/scroll/.test(name), f[name].find(([t]) => t > agent)[0], over, { was: a, became: b });
    }
    const field = far(nums(at(f.field, agent)), nums(at(f.field, over)));
    if (big(field, 3) && !act.typing) add("agent-field-moved", true, f.field.find(([t]) => t > agent)?.[0], over, { by: field });
    const caret = far(nums(at(f.caretAt, agent)), nums(at(f.caretAt, over)));
    if (big(caret, 3) && !act.typing && !big(field, 3)) add("agent-caret-drawn-elsewhere", true, f.caretAt.find(([t]) => t > agent)?.[0], over, { by: caret });
    if (act.route === "mouse") {
      const a = at(f.hit, agent - 1), b = at(f.hit, over);
      if (a !== b && !act.press) add("agent-under-pointer", false, f.hit.find(([t]) => t > agent)?.[0], over, { was: a, became: b });
    }
    const shift = rec.changed.filter((c) => c.region === "page" && c.runs.box && c.worded && c.place).map((c) => [nums(at(c.runs.box, agent)), nums(at(c.runs.box, over)), c]).filter(([a, b]) => a && b && Math.abs(a[1] - b[1]) >= 2 && a[1] > 0 && a[1] < rec.size[1]);
    if (shift.length) add("agent-page-moved", false, agent, over, { count: shift.length, inView: rec.still, by: [...new Set(shift.map(([a, b]) => Math.round(b[1] - a[1])))].slice(0, 5), top: Math.min(...shift.map(([a]) => a[1])) });
  }
  if (act.typing && last(f.value)?.[1] !== act.typing) add("typed-words-wrong", true, 0, end, { wanted: act.typing, got: last(f.value)?.[1] });
  if (rec.errors.length) add("page-error", true, 0, end, { errors: rec.errors.slice(0, 3) });
  return found;
}
