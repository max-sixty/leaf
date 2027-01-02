/* What the page works out: where a line of the code stands in the cloth, what the person
 * has settled, what their batch amounts to, and the order that hands it over. */
import { PARTS, TOTAL } from "./code.js";

// ---- The cloth -----------------------------------------------------------------------

/* Each part of the code runs down columns of one length. The files that a change touches
 * stand first in their part, in a wide column, each as near as it can be to the height of
 * the packages that touch it, so that a thread runs level. The rest fill in around them. */
const LONG = 1180;
/* The width goes to where threads land: a column of touched files is wider for each line
 * that something lands on, and the columns that nothing touches are folded to spines. */
const wideOf = (landings) => Math.min(15, 5.5 + 0.7 * landings);
const SPINE = 0.62;
export { TOTAL };

let laid = {};
export function lay(data, { height, row }) {
  if (laid.data === data && laid.height === height && laid.row === row)
    return laid.cloth;
  // Where each row stands beside the cloth, by the order the packages are listed in.
  const rows = new Map();
  let y = row / 2;
  const groupsByKind = (kind) =>
    data.groups.filter((g) => {
      const lands = data.packages.some(
        (p) => g.members.includes(p.id) && p.matters.some((m) => m.at.length),
      );
      if (kind === "drop") return g.suggest.where === "drop";
      if (g.suggest.where === "drop") return false;
      return kind === "breaks" ? g.breaks : !g.breaks && lands;
    });
  for (const kind of ["breaks", "drop", "touches"]) {
    const list = groupsByKind(kind);
    if (!list.length) continue;
    for (const g of list) {
      rows.set(g.id, y);
      y += row;
    }
    y += row + 14;
  }
  // A map too low to stand beside the rows keeps their order.
  const tall = y > height * 1.4 ? y : height;
  const wants = new Map();
  for (const g of data.groups)
    for (const p of data.packages.filter((each) => g.members.includes(each.id)))
      for (const m of p.matters)
        for (const id of m.at) {
          const { f, l } = data.spots[id];
          // What breaks says where a file stands, before what only touches it.
          if (!wants.has(f) || (g.breaks && !wants.get(f).breaks))
            wants.set(f, Object.assign([], { breaks: g.breaks }));
          if (g.breaks || !wants.get(f).breaks)
            wants.get(f).push(((rows.get(g.id) ?? 0) / tall) * LONG - l / 4);
        }
  const landings = new Map();
  for (const id of new Set(
    data.packages.flatMap((p) => p.matters.flatMap((m) => m.at)),
  ))
    landings.set(data.spots[id].f, (landings.get(data.spots[id].f) ?? 0) + 1);
  const files = new Map();
  const parts = [];
  let x = 0;
  for (const part of PARTS) {
    let at = 0;
    const all = part.files.map(([file, lines]) => {
      const run = Math.ceil(lines / 4);
      const each = { file, run, cloth: part.cloth.slice(at, at + run) };
      at += run;
      return each;
    });
    const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
    const touched = all
      .filter((f) => wants.has(f.file))
      .map((f) => ({ ...f, want: Math.max(0, mean(wants.get(f.file))) }))
      .sort((a, b) => a.want - b.want);
    const rest = all.filter((f) => !wants.has(f.file));
    const columns = [];
    // The wide columns. A touched file stands where it wants to in the first column with
    // room for it there, and files nobody touches fill what is left.
    const wide = [];
    for (const f of touched) {
      const want = Math.min(Math.round(f.want), LONG - f.run);
      const free = wide.find(
        (column) =>
          Math.max(column.end, want) - want < 40 &&
          Math.max(column.end, want) + f.run <= LONG,
      );
      const column = free ?? { wide: true, runs: [], end: 0 };
      if (!free) wide.push(column);
      const from = Math.max(column.end, want);
      column.runs.push({ f, from, of: 0, n: f.run, on: true });
      column.end = from + f.run;
    }
    for (const column of wide) {
      let last = 0;
      for (const { from, n } of [...column.runs, { from: LONG, n: 0 }]) {
        for (let c = last; ;) {
          const k = rest.findIndex((f) => f.run <= from - c - 4);
          if (k < 0) break;
          const [f] = rest.splice(k, 1);
          column.runs.push({ f, from: c, of: 0, n: f.run });
          c += f.run;
        }
        last = from + n;
      }
      column.x = x;
      column.w = wideOf(
        column.runs.reduce((n, r) => n + (r.on ? landings.get(r.f.file) : 0), 0),
      );
      columns.push(column);
      x += column.w + 0.8;
    }
    let c = LONG;
    for (const f of rest)
      for (let of = 0; of < f.run;) {
        if (c >= LONG) {
          columns.push({ x, w: SPINE, wide: false, runs: [] });
          x += SPINE;
          c = 0;
        }
        const n = Math.min(f.run - of, LONG - c);
        columns.at(-1).runs.push({ f, from: c, of, n });
        c += n;
        of += n;
      }
    for (const column of columns)
      for (const r of column.runs) if (r.on) files.set(r.f.file, { column, run: r });
    // Room beside it for the names of its files, or at least for its own.
    x = Math.max(x + 2.2, columns[0].x + (wide.length ? 26 : 17));
    parts.push({ name: part.name, x: columns[0].x, end: x, columns });
  }
  const width = x;
  laid = { data, height, row, cloth: { parts, width, files, LONG } };
  return laid.cloth;
}
/* Where a line stands, as shares of the cloth's width and height. */
export function placeOf(cloth, file, line) {
  const at = cloth.files.get(file);
  if (!at) return null;
  return {
    x: at.column.x / cloth.width,
    w: at.column.w / cloth.width,
    y: (at.run.from + (line - 1) / 4 + 0.5) / LONG,
  };
}

// ---- Words ---------------------------------------------------------------------------

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
export const day = (iso, year = false) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}${year ? ` ${y}` : ""}`;
};
export const count = (n) => n.toLocaleString("en-US");
export const many = (n, one, more = `${one}s`) => `${count(n)} ${n === 1 ? one : more}`;
export const listed = (names) =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
export const secs = (s) =>
  s < 60
    ? `${s < 10 ? s.toFixed(1) : Math.round(s)}s`
    : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
export const bytes = (n) =>
  Math.abs(n) >= 1e6
    ? `${(n / 1e6).toFixed(1)} MB`
    : Math.abs(n) < 1000
      ? `${n} B`
      : `${(n / 1000).toFixed(Math.abs(n) < 10000 ? 1 : 0)} kB`;
export const signed = (n, how = bytes) =>
  n > 0 ? `+${how(n)}` : n < 0 ? `−${how(-n)}` : how(0);

// ---- The reckoning -------------------------------------------------------------------

export const WHERE = ["now", "fix", "wait"];
export const WHERE_WORDS = {
  now: "goes in now",
  fix: "goes with its fix",
  wait: "waits",
  drop: "is dropped instead",
};

export function reckon(data, settled = {}, painting = null) {
  const spots = data.spots;
  const places = { ...settled.places, ...painting };
  const entries = settled.entries ?? {};
  const groups = data.groups.map((g) => {
    const members = g.members.map((id) => data.packages.find((p) => p.id === id));
    const all = members.flatMap((p) => [
      ...p.matters.map((m) => ({ ...m, pack: p })),
      ...p.rest.flatMap((r, i) =>
        entries[`${p.id}/${i}`] === true
          ? [{ ...r, id: `${p.id}/${i}`, at: [], pack: p, theirs: true }]
          : [],
      ),
    ]);
    const matters = all.map((m) => ({ ...m, off: entries[m.id] === false }));
    const live = matters.filter((m) => !m.off);
    const at = [...new Set(live.flatMap((m) => m.at))];
    const own = places[g.id];
    const where = own?.where ?? g.suggest.where;
    const found =
      where === "drop"
        ? "drop"
        : g.breaks
          ? "breaks"
          : at.length
            ? "touches"
            : members.some((p) => p.unread)
              ? "unread"
              : "clear";
    const primaryOff = matters.length > 0 && matters[0].off;
    const says = !matters.length
      ? g.says
      : !live.length
        ? "crossed out"
        : primaryOff && g.says
          ? (live[0].short ??
            live[0].says ??
            `${many(live.length, "other change")} still lands`)
          : g.says;
    return {
      ...g,
      says,
      members,
      matters,
      at,
      found,
      where,
      moved: where !== g.suggest.where,
      // Null is a day the person took away, so only a missing one takes the suggestion.
      until: (own?.until === undefined ? g.suggest.until : own.until) ?? null,
      reason: own?.reason ?? g.suggest.reason ?? "",
      bare: at.some((id) => !spots[id].test),
      name: g.name ?? members[0].name,
    };
  });
  const of = (where) => groups.filter((g) => g.where === where);
  const packs = (list) => list.reduce((n, g) => n + g.members.length, 0);
  const now = of("now");
  const key = now
    .map((g) => g.id)
    .sort()
    .join(" ");
  const ran = (fixes) =>
    data.runs.find(
      (r) =>
        r.groups.slice().sort().join(" ") === key &&
        r.fixes.slice().sort().join(" ") === fixes,
    ) ?? null;
  const run = ran("");
  // A batch that passed together and holds all of this one.
  const wider = run
    ? null
    : (data.runs.find(
        (r) =>
          r.ok &&
          !r.fixes.length &&
          now.length &&
          now.every((g) => r.groups.includes(g.id)),
      ) ?? null);
  // The same batch with every fix in as well.
  const whole = ran(
    of("fix")
      .map((g) => g.id)
      .sort()
      .join(" "),
  );
  const lines = (list, test) => {
    const set = new Set();
    for (const g of list)
      for (const id of g.at) {
        const s = spots[id];
        if (!test || test(s))
          for (let l = s.l; l <= s.end; l += 1) set.add(`${s.f}:${l}`);
      }
    return set.size;
  };
  return {
    data,
    groups,
    of,
    packs,
    now,
    run,
    wider,
    whole,
    broken: now.filter((g) => g.breaks),
    lines: lines(now),
    bare: lines(now, (s) => !s.test),
    holes: now.flatMap((g) =>
      g.members.flatMap((p) => p.holes.map((h) => ({ ...h, pack: p }))),
    ),
    size: run ? run.size : now.reduce((n, g) => n + g.size, 0),
    behind: data.packages.length,
    found: (kind) => groups.filter((g) => g.found === kind),
    group: (id) => groups.find((g) => g.id === id),
  };
}

const versions = (p) =>
  `${p.name}${p.twin ? ` on ${p.eco === "npm" ? "npm" : "PyPI"}` : ""} ${p.from} to ${p.to}`;

/* The order as it is handed over, which has to make sense away from this page. */
export function orderOf(r) {
  const out = [];
  const now = r.now;
  const n = r.packs(now);
  if (n) {
    out.push(
      `Open one pull request with the ${n === 1 ? "update" : `${n} updates`} listed at the end. ${
        r.run?.ok
          ? `They passed together.${r.run.note ? ` The exception: ${r.run.note}` : ""} Run them once more on main first.`
          : r.run
            ? `Together they fail: ${r.run.says}. Fix that first, and say how.`
            : r.broken.length
              ? `${listed(r.broken.map((g) => g.name))} failed when tried alone, and I want ${r.broken.length === 1 ? "it" : "them"} in all the same.${
                  r.broken.some((g) => g.fix)
                    ? ` Put ${r.broken.filter((g) => g.fix).length === 1 ? "the fix" : "the fixes"} on the page for ${listed(r.broken.filter((g) => g.fix).map((g) => g.name))} in with it.`
                    : ""
                }${r.broken.some((g) => !g.fix) ? ` Find a fix for ${listed(r.broken.filter((g) => !g.fix).map((g) => g.name))}.` : ""} Then run them all together.`
              : r.wider
                ? "All of them passed together in a larger batch. Run them once more as they are."
                : "They haven’t been run as this mix. Do that first, and leave out whatever fails."
      }`,
    );
  }
  const bare = now.filter((g) => g.bare);
  if (bare.length)
    out.push(
      `Nothing tests the lines that ${listed(bare.map((g) => g.name))} ${bare.length === 1 ? "lands" : "land"} on. Say so in the pull request.`,
    );
  for (const g of r.of("fix"))
    out.push(
      `Open a pull request of its own for ${listed(g.members.map(versions))}. ${
        g.fix
          ? `Its diff goes with this order: ${g.fix.says.match(/^.*?[.](?= |$)/)?.[0] ?? g.fix.says}`
          : "Nobody has written its fix yet. Work out what it needs."
      }`,
    );
  const drop = r.of("drop");
  if (drop.length)
    out.push(
      `Open one pull request to drop these instead of updating them:\n${drop
        .map(
          (g) =>
            `  ${listed(g.members.map((p) => `${p.name} ${p.from}`))}${g.fix ? `. ${g.fix.says.match(/^.*?[.](?= |$)/)?.[0] ?? g.fix.says}` : g.reason ? `. ${g.reason.replace(/[^.!?]$/, "$&.")}` : ""}`,
        )
        .join("\n")}`,
    );
  if (r.of("fix").length && r.whole?.ok)
    out.push(
      `The build, the lint, the Node tests and ${count(r.whole.browser)} browser tests pass with all of these fixes and the batch in at once.`,
    );
  const wait = r.of("wait");
  if (wait.length)
    out.push(
      `Leave these where they are:\n${wait
        .map(
          (g) =>
            `  ${listed(g.members.map(versions))}${g.until ? `, until ${day(g.until, true)}` : ""}${g.reason ? `. ${g.reason.replace(/[^.!?]$/, "$&.")}` : ""}`,
        )
        .join("\n")}`,
    );
  const read = r.groups.flatMap((g) => g.matters.filter((m) => m.off || m.theirs));
  if (read.length)
    out.push(
      `I read these differently from you:\n${read
        .map(
          (m) =>
            `  ${m.pack.name} ${m.v}, “${m.quote ?? m.says}” ${m.off ? "doesn’t touch our code" : "does touch our code. Find where"}.`,
        )
        .join("\n")}`,
    );
  if (n)
    out.push(
      `The ${n === 1 ? "one" : n} to put in now:\n${now.flatMap((g) => g.members.map((p) => `  ${versions(p)}`)).join("\n")}`,
    );
  return out.join("\n\n");
}

/* The diffs that go with the order. */
export const diffsOf = (r) =>
  r.groups
    .filter((g) => g.fix && g.where !== "wait")
    .map((g) => ({ group: g.id, diff: g.fix.diff }));

/* What has moved since the order was handed over. */
export const movedSince = (r, told) =>
  r.groups
    .filter((g) => !(told[g.where] ?? []).includes(g.id))
    .map((g) => `${g.name} ${WHERE_WORDS[g.where]}`);
