/* What the page works out from its data: the pile's order and what stands in each filter,
 * where each issue's line falls, and the note that would close an issue. No drawing here.
 *
 * An issue in `pile` is [number, title, opened, comments, reactions, labels, state]. The
 * state is a verdict, for one that was run (`g` gone, `d` different, `s` still, `u`
 * couldn't tell), or why it wasn't run (a key of `WHY`). */

export const VERDICTS = {
  g: { word: "No longer happens", many: "no longer happen" },
  d: { word: "Happens differently", many: "happen differently" },
  s: { word: "Still happens", many: "still happen" },
  u: { word: "Couldn’t tell", many: "couldn’t tell" },
};
export const STATES = ["g", "d", "s", "u", "n"];

export const WHY = {
  nocode: "It has no code to run.",
  undefined: "Its code uses names it never defines, so it can’t run by itself.",
  net: "Its code reads something over the network. Nothing here reaches the network.",
  file: "Its code opens a file, or needs a library, that isn’t here.",
  big: "Its code needs more memory or disk than the machine has.",
  gpu: "Its code needs a GPU or a server.",
  cluster: "Its code starts a cluster.",
  sketch: "Its code is a sketch of something that doesn’t exist yet.",
  shell: "Its code runs shell commands.",
  old: "Its code needs zarr 2, which this Xarray no longer opens.",
  other: "Its code is part of a larger program.",
};

export const DOES = {
  close: { key: "x", label: "Close with this note", short: "Close with note" },
  tell: { key: "p", label: "Post this note, keep open", short: "Post note" },
  ask: { key: "e", label: "Ask for an example", short: "Ask for example" },
  test: { key: "w", label: "Write a failing test", short: "Write a test" },
  keep: { key: "o", label: "Keep open", short: "Keep open" },
  again: { key: "a", label: "Look again", short: "Look again" },
};
/** What each verdict lets the user do. Only what no longer happens can be closed. */
const OFFERED = {
  g: ["close", "keep", "again"],
  d: ["test", "tell", "keep", "again"],
  s: ["test", "keep", "again"],
  u: ["ask", "keep", "again"],
  n: ["keep", "again"],
};
/** What can be decided on an issue under a verdict. An example is asked for only where one
 *  would settle it: not of an issue that asks for a feature or a decision. */
export const offered = (issue, verdict) =>
  OFFERED[verdict].filter(
    (does) => does !== "ask" || issue.verdict !== "u" || issue.run.ask,
  );
const WITH_NOTE = ["close", "tell", "ask"];
/** The decision that posts the issue's note, or null where no note goes with it. */
export const notedOn = (issue, verdict) =>
  offered(issue, verdict).find((does) => WITH_NOTE.includes(does)) ?? null;
export const doesOf = (words) =>
  Object.keys(DOES).find((does) => DOES[does].label === words) ?? null;

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
export const day = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};
export const month = (iso) => day(iso).replace(/^\d+ /, "");
export const shortMonth = (iso) => month(iso).replace(/^(\w{3})\w*/, "$1");
export const count = (n, one, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export const urlOf = (n) => `https://github.com/pydata/xarray/issues/${n}`;

/** The data once, by number and in order, oldest first. */
export function prepare(data) {
  const alike = new Map(
    (data.alike ?? []).flatMap(([name, numbers]) => numbers.map((n) => [n, name])),
  );
  const issues = data.pile.map(
    ([n, title, opened, comments, reactions, labels, state], index) => {
      const run = data.runs[n] ?? null;
      return {
        n,
        index,
        title,
        opened,
        comments,
        reactions,
        labels: labels.map((label) => data.labels[label]),
        verdict: run ? state : "n",
        why: run ? null : (WHY[state] ?? WHY.other),
        run,
        alike: alike.get(n) ?? "",
        told: run?.told ?? data.told?.[n] ?? null,
        words: title.split(/\s+/).map((word) => word.length),
      };
    },
  );
  return {
    ...data,
    issues,
    byNumber: new Map(issues.map((issue) => [issue.n, issue])),
    dates: new Map(data.releases),
  };
}

export const siteOf = ({ run }) =>
  run?.raised ? `${run.raised[0]}:${run.raised[1]}` : "";

const asked = (find) => find.trim().toLowerCase();
/** Whether an issue is one the words name: by number, or by words in its title or in the
 *  name of the group it stands in. */
const found = (issue, find) =>
  !find ||
  (/^#?\d+$/.test(find)
    ? String(issue.n).startsWith(find.replace("#", ""))
    : `${issue.title} ${issue.alike}`.toLowerCase().includes(find));

/** The issues the label, the run, the scope and the words leave, whatever their verdict. */
export function within(
  pile,
  { label, range, find, scope },
  discussed = null,
  settled = null,
) {
  const words = asked(find);
  return pile.issues.filter(
    (issue) =>
      (!label || issue.labels.includes(label)) &&
      (!range || (issue.index >= range[0] && issue.index <= range[1])) &&
      (!scope ||
        (scope === "unsettled" && !settled?.has(issue.n)) ||
        (scope === "low" && issue.comments <= 2) ||
        (scope === "mid" && issue.comments >= 3 && issue.comments <= 4) ||
        (scope === "many" && issue.comments >= 5) ||
        (scope === "clean" && !issue.run?.warns?.length) ||
        (scope === "warns" && Boolean(issue.run?.warns?.length)) ||
        (scope === "discussed" && Boolean(discussed?.has(issue.n)))) &&
      found(issue, words),
  );
}
export const shows = (pile, verdictOf, show) => (issue) =>
  show === "new" ? Boolean(pile.since?.changed[issue.n]) : verdictOf(issue) === show;

const weight = ({ comments, reactions }) => comments + reactions;
const groupsOf = (issues, keyOf) => {
  const groups = new Map();
  for (const issue of issues) {
    const key = keyOf(issue);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(issue);
  }
  return groups;
};

/** The issues that pass every filter, in the order the list shows them. Those that still
 *  happen stand in groups: first the ones an agent read as one fault, then the ones that
 *  stop at one line of the project, then the rest. What changed stands under what it is
 *  now. In each group the ones most talked about lead. */
export function queueOf(pile, verdictOf, filters, discussed = null, settled = null) {
  const { show, site } = filters;
  const passing = within(pile, filters, discussed, settled)
    .filter(shows(pile, verdictOf, show))
    .filter((issue) => !site || siteOf(issue) === site);
  if (show !== "s" && show !== "new") return { issues: passing, groups: null };
  let groups = [];
  if (show === "new") {
    const by = groupsOf(passing, verdictOf);
    groups = ["s", "d", "u", "g"]
      .filter((key) => by.has(key))
      .map((key) => ({ key, name: VERDICTS[key].word, issues: by.get(key) }));
  } else {
    const left = new Set(passing);
    const take = (key, name, issues, raised) => {
      if (!issues.length) return;
      for (const issue of issues) left.delete(issue);
      groups.push({
        key,
        name,
        raised,
        issues: issues.sort((a, b) => weight(b) - weight(a)),
      });
    };
    for (const [name, numbers] of site ? [] : (pile.alike ?? []))
      take(
        name,
        name,
        numbers.map((n) => pile.byNumber.get(n)).filter((issue) => left.has(issue)),
      );
    const alone = [];
    // A name Xarray doesn't have always stops at the one line that looks names up.
    const generic = ({ run }) => run.raised[2] === "__getattr__";
    const sites = [...groupsOf([...left].filter(siteOf), siteOf)].sort(
      ([, a], [, b]) => generic(a[0]) - generic(b[0]) || b.length - a.length,
    );
    for (const [key, issues] of sites)
      if (issues.length < 2 && !site) alone.push(...issues);
      else if (generic(issues[0]))
        take(key, "Asks for a name that isn’t there", issues);
      else take(key, null, issues, issues[0].run.raised);
    take("alone", "Each stops at its own line", alone);
    take("silent", "Nothing raised in Xarray", [...left]);
  }
  return { issues: groups.flatMap(({ issues }) => issues), groups };
}

// ---- The pile ------------------------------------------------------------------------

/** Each issue's place: the pile runs down columns, oldest first, and each year starts
 *  under its own number. */
export function layoutOf(issues, { width, height }) {
  if (!width || !height || !issues.length) return null;
  const cols = Math.max(4, Math.min(13, Math.round(width / (width < 600 ? 62 : 118))));
  const gap = width < 600 ? 9 : 18;
  const colW = (width - gap * (cols - 1)) / cols;
  const years = [];
  const place = (rows, pitch) => {
    const head = Math.ceil(17 / pitch);
    const at = [];
    years.length = 0;
    let col = 0;
    let row = 0;
    let year = "";
    for (const { opened, index } of issues) {
      const now = opened.slice(0, 4);
      if (now !== year) {
        if (row > rows - head - 3) {
          col += 1;
          row = 0;
        } else if (row) row += Math.ceil(5 / pitch);
        years.push({ year: now, col, row, from: index, to: index });
        year = now;
        row += head;
      }
      if (row >= rows) {
        col += 1;
        row = 0;
      }
      years.at(-1).to = index;
      at.push([col, row]);
      row += 1;
    }
    return { at, cols: col + 1 };
  };
  let rows = Math.floor(issues.length / cols);
  let placed;
  for (; ; rows += 1) {
    placed = place(rows, height / rows);
    if (placed.cols <= cols) break;
  }
  const pitch = height / rows;
  const longest = 96;
  return {
    pitch,
    colW,
    gap,
    rows,
    cols,
    years: years.map((year) => ({
      ...year,
      x: year.col * (colW + gap),
      y: year.row * pitch,
    })),
    x: (index) => placed.at[index][0] * (colW + gap),
    y: (index) => placed.at[index][1] * pitch,
    unit: colW / longest,
    /** The issue whose line is nearest a spot. A finger passes `wanted`, the lines that
     *  are lit, and takes the nearest of those where there is one within its reach. */
    near(x, y, wanted) {
      const col = Math.min(
        cols - 1,
        Math.max(0, Math.floor((x + gap / 2) / (colW + gap))),
      );
      let best = null;
      let least = Infinity;
      for (let index = 0; index < issues.length; index += 1) {
        const [c, r] = placed.at[index];
        if (c !== col) continue;
        const off = Math.abs((r + 0.5) * pitch - y) - (wanted?.has(index) ? 26 : 0);
        if (off < least) {
          least = off;
          best = index;
        }
      }
      return best;
    },
  };
}

/** A title as a line of words, each as wide as it is long. */
export function wordsPath(layout, { index, words }) {
  const { unit, colW } = layout;
  const x = layout.x(index);
  const y = layout.y(index) + layout.pitch / 2;
  let at = 0;
  let d = "";
  for (const word of words) {
    const from = at * unit;
    if (from >= colW) break;
    const wide = Math.min(colW - from, Math.max(1, word * unit));
    d += `M${(x + from).toFixed(1)} ${y.toFixed(1)}h${wide.toFixed(1)}`;
    at += word + 1.6;
  }
  return d;
}
export const strikePath = (layout, { index, words }) => {
  const wide = words.reduce((sum, word) => sum + word + 1.6, 0) * layout.unit;
  return `M${layout.x(index).toFixed(1)} ${(layout.y(index) + layout.pitch / 2).toFixed(1)}h${Math.min(layout.colW, wide).toFixed(1)}`;
};

// ---- The note ------------------------------------------------------------------------

/** What the older releases showed, in words. */
export function historyOf(pile, issue) {
  const { tried, fixed, by, history } = issue.run ?? {};
  if (history) return history;
  if (!tried?.length) return null;
  const first = tried[0][0];
  if (!fixed)
    return !tried[0][1]
      ? null
      : issue.opened < pile.dates.get(first)
        ? `It already worked on v${first} (${month(pile.dates.get(first))}), the oldest release tried.`
        : `It worked on v${first} too, the release when the issue was opened.`;
  const lastBad = tried.filter(([, worked]) => !worked).at(-1)[0];
  const when = pile.dates.has(fixed) ? ` (${month(pile.dates.get(fixed))})` : "";
  const [was, is, now] =
    issue.verdict === "d"
      ? [
          "It went as the issue says on",
          "and as it does now from",
          "does what it does now",
        ]
      : ["It fails on", "and works from", "works too"];
  const outside =
    by === undefined
      ? ""
      : by
        ? ` That came with ${by}, not with Xarray: v${lastBad} ${now} beside it.`
        : ` That came with the libraries beside it, not with Xarray: v${lastBad} ${now} with newer ones.`;
  return `${was} v${lastBad} ${is} v${fixed}${when}.${outside}`;
}

/** What to post on the issue, short: maintainer voice, honest that an agent ran only the
 *  opening post, the outcome, the release, and what is asked of the reporter. Raw
 *  deprecation warnings stay out of closing notes. */
export function noteOf(pile, issue) {
  const { run, verdict } = issue;
  if (!run || verdict === "s") return "";
  const read = issue.comments ? "first post only, not the comments" : "first post";
  const opener = {
    g: `I had an agent re-run the snippet from the opening post on Xarray v${pile.version} (${read}) on ${day(pile.ran)}, and this no longer reproduces.`,
    d: `I had an agent re-run the snippet from the opening post on Xarray v${pile.version} (${read}) on ${day(pile.ran)}.`,
    u: `I had an agent re-run the snippet from the opening post on Xarray v${pile.version} (${read}) on ${day(pile.ran)}, and it wasn’t enough to tell whether this still happens.`,
  }[verdict];
  const history = historyOf(pile, issue);
  if (verdict === "d" && run.upgrade_note && run.by && run.floor) {
    return [
      opener,
      `This passes on Xarray v${pile.version} once you upgrade to ${run.by}, but still reproduces on ${run.floor[0]} (which v${pile.version} still supports).`,
      ...(history ? [history] : []),
      "Leaving this open until we bump the minimum supported version.",
    ].join("\n\n");
  }
  return [
    opener,
    run.says,
    ...(history ? [history] : []),
    {
      d: "Leaving this open for now.",
      u: "If you still see this on a current release, could you add a short reproducer?",
    }[verdict] ??
      "Closing on that basis — if you still hit this, please reopen with your Xarray version. Thanks for reporting it.",
  ].join("\n\n");
}

/** The body of the folded evidence, without GitHub’s `<details>` wrapper so on-page
 *  previews read cleanly. */
export function evidenceBodyOf(pile, { run }) {
  const fenced = (text, lang = "") => `\`\`\`${lang}\n${text}\n\`\`\``;
  const code = run.code
    .filter((line) => line[0] !== "-")
    .map((line) => line.slice(1))
    .join("\n")
    .trim();
  const line =
    run.others && run.at.length === 1
      ? run.code[run.at[0]]
          .slice(1)
          .replace(/\s+#.*$/, "")
          .trim()
      : "";
  return [
    `Run with ${pile.beside.map((each) => each.join(" ")).join(", ")}, on Linux.`,
    fenced(code, "python"),
    ...(run.mend ? [`Changed or added to run it: ${run.mend.join("; ")}.`] : []),
    `Now${line ? `, from \`${line}\`` : ""}:`,
    run.now ? fenced(run.now) : "No error, and nothing printed.",
    ...(run.floor ? [`On ${run.floor[0]}:`, fenced(run.floor[1])] : []),
    ...(run.also ? [`${run.also[0]}:`, fenced(run.also[1])] : []),
    ...(run.then
      ? ["In the issue:", run.prose ? `> ${run.then}` : fenced(run.then)]
      : []),
  ].join("\n\n");
}

/** What the note rests on, folded away under it on GitHub: the code as run, what was
 *  changed in it, and the output then and now. */
export function evidenceOf(pile, issue) {
  return [
    "<details><summary>The code and its output</summary>",
    evidenceBodyOf(pile, issue),
    "</details>",
  ].join("\n\n");
}
