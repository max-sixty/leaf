/** TAB=person node judge.mjs LAB...: the same of the tab whose pointer rests on the Summary.
 *  node judge.mjs [LAB...]: compare each truth with what the tabs said, and print every
 *  claim that was wrong or late. Writes $LAB/judged.json. */
import fs from "node:fs";
const labs = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [process.env.LAB ?? "/root/ft/lab"];
const TAB = process.env.TAB ?? "desk";
const read = (f) =>
  fs.existsSync(f)
    ? fs
        .readFileSync(f, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];
const named = (name) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`);

/** All a reading says of one life's session, as the claims a person takes from it. */
export function claimsOf(said, life) {
  const own = named(life),
    rows = [];
  let session = null,
    band = null;
  for (const b of said.bands)
    for (const r of b.rows) {
      // A list inside a row's menu has a heading too, with no band's name.
      band = b.label ?? band;
      if (r.place === "session") {
        session = { ...r, band };
        continue;
      }
      if (r.place === "unpaged") {
        if (
          new RegExp(`· ${life}(-b)?$`).test(r.sub ?? "") ||
          new RegExp(`^${life}-[0-9a-f]{2}$`).test(r.title) ||
          own.test(r.title)
        )
          rows.push({ row: r, entry: r, band });
        continue;
      }
      if (own.test(r.title))
        rows.push({ row: r, entry: r.place === "beneath" ? session : r, band });
    }
  if (!rows.length) return { listed: false };
  const paged = rows.filter(({ row }) => row.place !== "unpaged");
  const at = paged[0] ?? rows[0];
  const sum = (k) => paged.reduce((n, { row }) => n + row[k], 0);
  return {
    listed: true,
    band: at.band,
    mark: at.entry.mark,
    sub: at.entry.sub,
    name: at.entry.title,
    window: at.entry.window,
    questions: sum("questions"),
    unread: sum("unread"),
    pages: paged.length,
    entries: new Set(paged.map(({ entry }) => entry.key)).size,
    unpaged: rows.length - paged.length,
  };
}
const ok = (want, got) =>
  Array.isArray(want)
    ? want.includes(got) ||
      (want.length === 2 &&
        want.every((n) => typeof n === "number") &&
        got >= want[0] &&
        got <= want[1])
    : want === got;

/** Each claim of `says` against `got`: [claim, right, wanted, shown]. */
function compare(says, got) {
  if (says.ended) {
    const kept =
      !says.died && got.mark === (got.questions ? "waiting_me" : "idle");
    return [
      [
        "ended",
        !got.listed ||
          got.mark === "detached" ||
          kept ||
          (says.died && got.mark === "stalled"),
        says.died ? "stopped, no agent, or off the list" : "nothing in hand",
        got.listed ? `${got.mark ?? "no mark"} in ${got.band}` : "off the list",
      ],
    ];
  }
  if (says.waits)
    return [
      [
        "waits",
        got.listed && (got.window || got.mark === "stalled"),
        "says it waits or stopped",
        got.listed
          ? `${got.mark ?? "no mark"} in ${got.band}: ${got.sub}`
          : "off the list",
      ],
    ];
  if (!says.listed)
    return [
      [
        "listed",
        !got.listed,
        "off the list",
        got.listed ? `in ${got.band}` : "off the list",
      ],
    ];
  if (!got.listed) return [["listed", false, "listed", "off the list"]];
  return Object.entries(says)
    .filter(([k]) => !["judge"].includes(k))
    .map(([k, want]) => [k, ok(want, got[k]), want, got[k]]);
}

const totals = {
  lives: 0,
  states: 0,
  claims: 0,
  rightAt5: 0,
  wrong: 0,
  late: 0,
};
const found = [],
  all = [];
for (const lab of labs) {
  const rail = read(`${lab}/rail.jsonl`),
    truths = read(`${lab}/truth.jsonl`),
    notes = read(`${lab}/notes.jsonl`);
  const desk = rail.filter((r) => r.tab === TAB),
    loads = rail.filter((r) => r.tab === "reload");
  const at = (t) => {
    let lo = 0,
      hi = desk.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      desk[m].t <= t ? (lo = m + 1) : (hi = m);
    }
    return lo - 1;
  };
  for (const life of new Set(truths.map((t) => t.life))) {
    const own = truths.filter((t) => t.life === life);
    if (own.length < 2) continue;
    totals.lives += 1;
    own.slice(0, -1).forEach((truth, i) => {
      if (truth.end) return;
      const held = notes.find(
        (n) =>
          n.life === life &&
          n.what === "held" &&
          n.label === truth.label &&
          n.t >= truth.t,
      );
      const next = own[i + 1].t,
        until = Math.min(held?.t ?? next, next);
      totals.states += 1;
      // The readings while it was true, each with when it began to stand.
      const spans = [];
      for (
        let k = Math.max(at(truth.t), 0);
        k < desk.length && desk[k].t < until;
        k++
      )
        spans.push({
          t: Math.max(desk[k].t, truth.t),
          said: claimsOf(desk[k], life),
        });
      const load = loads.find(
        (l) => l.t >= truth.t + 30e3 && l.t <= until + 1500,
      );
      const names = compare(truth.says, {
        ...claimsOf(desk[Math.max(at(until - 1), 0)], life),
      }).map(([k]) => k);
      for (const claim of names) {
        const timeline = spans.map(({ t, said }) => {
          const c =
            compare(truth.says, said).find(([k]) => k === claim) ??
            compare(truth.says, said)[0];
          return { t, right: c[1], want: c[2], got: c[3], said };
        });
        if (!timeline.length) continue;
        let wrongFor = 0,
          lastWrong = null;
        timeline.forEach((s, k) => {
          const end = timeline[k + 1]?.t ?? until;
          if (!s.right) {
            wrongFor += end - s.t;
            lastWrong = end;
          }
        });
        const after = (ms) =>
          timeline.findLast(
            (s) => s.t <= truth.t + ms && truth.t + ms <= until,
          );
        const loaded = load
          ? (compare(truth.says, claimsOf(load, life)).find(
              ([k]) => k === claim,
            ) ?? compare(truth.says, claimsOf(load, life))[0])
          : null;
        const settled = timeline.at(-1),
          lateBy = lastWrong ? lastWrong - truth.t : 0;
        const then = load && timeline.findLast((x) => x.t <= load.t);
        // A load that was wrong while the open tab was right is a fault of its own.
        const verdict =
          !settled.right ||
          (loaded?.[1] === false && then?.right && load.t - then.t > 3000)
            ? "wrong"
            : lateBy > 5000
              ? "late"
              : "right";
        totals.claims += 1;
        if (verdict === "right") totals.rightAt5 += 1;
        else totals[verdict] += 1;
        const one = {
          life,
          state: truth.label,
          claim,
          verdict,
          heldFor: until - truth.t,
          wrongFor,
          rightAfter: settled.right ? lateBy : null,
          at0: after(300)?.got,
          at5: after(5000)?.got,
          at60: after(60000)?.got,
          reload: loaded?.[3] ?? null,
          want: timeline[0].want,
          got: settled.right
            ? timeline.findLast((s) => !s.right)?.got
            : settled.got,
          sub: settled.said.sub,
          shot: held?.shot,
          t: truth.t,
        };
        all.push(one);
        if (verdict !== "right") found.push(one);
      }
    });
  }
  // What stands in more than one place at once: the Summary's count, the phone's badge, and
  // each against the rows. Each disagreement, with how long it stood.
  const phone = rail.filter((r) => r.tab === "phone"),
    person = rail.filter((r) => r.tab === "person");
  const rows = (r) => r.bands.flatMap((b) => b.rows);
  const sumOf = (r) =>
    rows(r)
      .filter((x) => x.place !== "session")
      .reduce((n, x) => n + x.questions, 0) +
    rows(r).filter((x) => x.window).length;
  const agree = { summaryVsRows: [], phoneVsDesk: [], readings: desk.length };
  desk.forEach((r, k) => {
    const held = (desk[k + 1]?.t ?? r.t) - r.t;
    if (Number(r.summary ?? 0) !== sumOf(r))
      agree.summaryVsRows.push({
        t: r.t,
        held,
        summary: r.summary,
        rows: sumOf(r),
        failed: rows(r).filter((x) => x.mark === "failed" || x.mark === "asked")
          .length,
      });
  });
  for (const r of phone) {
    const d = desk[at(r.t + 1000)];
    if (
      d &&
      Number(d.summary ?? 0) !== Number(r.ribbon[1] ?? 0) &&
      (phone[phone.indexOf(r) + 1]?.t ?? Infinity) - r.t > 1500
    )
      agree.phoneVsDesk.push({ t: r.t, phone: r.ribbon[1], desk: d.summary });
  }
  // The Summary open with the pointer resting on it: how long each row stood in a band it no longer belonged in.
  agree.restingBands = person.length;
  console.log(
    lab,
    "readings",
    agree.readings,
    "summary≠rows",
    agree.summaryVsRows.filter((x) => x.held > 1000).length,
    JSON.stringify(
      agree.summaryVsRows.filter((x) => x.held > 1000).slice(0, 3),
    ),
    "phone≠desk",
    agree.phoneVsDesk.length,
    JSON.stringify(agree.phoneVsDesk.slice(0, 3)),
    "tab titles",
    JSON.stringify([...new Set(rail.map((r) => r.title))].slice(0, 6)),
  );
  fs.writeFileSync(
    `${lab}/judged${TAB === "desk" ? "" : `-${TAB}`}.json`,
    JSON.stringify({ totals, all }, null, 1),
  );
}
const s = (ms) => (ms === null ? "never" : `${(ms / 1000).toFixed(1)}s`);
console.log(JSON.stringify(totals));
for (const f of found)
  console.log(
    `${f.verdict.toUpperCase()} ${f.life} [${f.state}] ${f.claim}: want ${JSON.stringify(f.want)} got ${JSON.stringify(f.got)} · 0s ${JSON.stringify(f.at0)} 5s ${JSON.stringify(f.at5)} 60s ${JSON.stringify(f.at60)} reload ${JSON.stringify(f.reload)} · right after ${s(f.rightAfter)} of ${s(f.heldFor)} · “${f.sub}”`,
  );
for (const lab of labs)
  for (const n of read(`${lab}/notes.jsonl`))
    if (n.what === "broke") console.log("BROKE", n.life, n.error);
