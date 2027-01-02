// What a job's trace says was taken from the person: a change to what they had, with no
// input of theirs in the 700 ms before it, or one to what they hold down.
const num = (v) => (typeof v === "number" ? v : Number.NaN);
export function judge(trace) {
  const out = [];
  let step = "";
  const add = (kind, e, more) => out.push({ kind, t: e.t, step, was: e.was, now: e.now, since: e.since, of: e.of, ...more });
  trace.forEach((e, i) => {
    if (e.facet === "mark") { if (e.now.startsWith("step ")) step = e.now.slice(5); return; }
    const own = e.since !== undefined && e.since < (/touch/.test(e.after ?? "") && /place|Place|scroll|fieldAt/i.test(e.facet) ? 2000 : 700); // a flick goes on after the finger
    if (e.facet === "heldAt" && e.was !== undefined) { if (e.now === "gone") add("held control went", e); else { const [a, b] = [e.was, e.now].map((v) => v.split(",").map(Number)); if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 3 && e.still > 250) add("held control moved", e); } return; }
    if (e.facet === "up") { const d = trace.slice(0, i).findLast((x) => x.facet === "down"); if (d && !d.touch && !e.same && !/nothing/.test(d.now)) add("released on another", { ...e, was: d.now }); return; }
    if (own) {
      // Under the person's own typing, words may only grow or shrink by what a key does.
      if (e.facet === "value" && e.was && e.now !== null && !e.held && Math.abs(e.now.length - e.was.length) > 3 && !/Enter|z/.test(e.after ?? "")) add("words changed under typing", e);
      if (e.facet === "focus" && e.now === "body" && !/Escape|pointer|click/.test(e.after ?? "")) add("focus dropped by a key", e);
      return;
    }
    if (e.facet === "value" && e.was) add(e.now === null ? "field left by itself" : "words changed by themselves", e);
    if (e.facet === "caret" && e.was && e.now && trace.every((x) => x.t !== e.t || x.facet !== "value")) add("caret moved by itself", e);
    if (e.facet === "focus") add("focus moved by itself", e);
    if (e.facet === "selection" && e.was) add("selection changed by itself", e);
    if (e.facet === "open") add("something opened or shut by itself", e);
    if (e.facet === "place" && Math.abs(num(e.now) - num(e.was)) > 3) add("what is read moved", e);
    if (e.facet === "cardPlace" && Math.abs(num(e.now) - num(e.was)) > 3) add("thread moved as read", e);
    if (e.facet === "fieldAt" && e.was && e.now) { const [a, b] = [e.was, e.now].map((v) => v.split(",").map(Number)); if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 4) add("field moved", e); }
    if (e.facet === "fieldSeen" && e.now === false) add("field out of sight", e);
    if (e.facet === "under" && e.still > 250 && e.was !== "nothing") add("control left the resting pointer", e);
    if (/Says$|marks/.test(e.facet)) { const back = trace.slice(i + 1).find((x) => x.facet === e.facet); if (back && back.now === e.was && back.t - e.t < 1500 && e.was) add(`${e.facet} flashed`, e, { for: back.t - e.t }); }
  });
  return out;
}
