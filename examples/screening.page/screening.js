/* What the page knows, worked out from the readings and the log, with no drawing in it.
 *
 * The agent's reading of an abstract is four letters, one for each criterion. A version of
 * the criteria says of every letter whether it lets a paper in, puts it out, or leaves it
 * for a person, so what the agent proposes for a paper is never stored: it follows from
 * the reading and the version (`propose`). Only a person settles a paper. `fold` puts the
 * two together, and every figure on the page is counted from what it returns. */

export const PARTS = ["who", "what", "kind", "measured"];

/* Each criterion: its name, what it lets in, in the reviewer's words, why a paper fails
 * it, and what each letter of a reading means. */
export const CRITERIA = {
  who: {
    name: "Who was studied",
    rule: "People living with dementia, of any type, anywhere they live.",
    fails: "Not people with dementia",
    short: "Dementia",
    letters: {
      d: "People with dementia",
      m: "A mixed group, some with dementia",
      r: "Care-home residents, dementia not stated",
      c: "Mild cognitive impairment only",
      u: "Not clear who",
      n: "Other people, or nobody",
    },
  },
  what: {
    name: "What was done",
    rule: "Music itself: listening, singing, playing or music therapy.",
    fails: "Music wasn’t tested",
    short: "Music",
    letters: {
      m: "Music, on its own",
      a: "Music in its own arm or period",
      x: "Music bundled with other treatments",
      u: "Not clear what",
      n: "Music wasn’t tested",
    },
  },
  kind: {
    name: "What kind of study",
    rule: "A trial, or a comparison with numbers, such as before and after.",
    fails: "Wrong kind of study",
    short: "Kind of study",
    letters: {
      r: "Randomised trial",
      c: "Comparison with numbers",
      u: "Not clear what kind",
      s: "Single cases",
      p: "Protocol, nothing measured yet",
      q: "Interviews or observation only",
      v: "Review of other studies",
      o: "Survey, lab study, tool or opinion",
    },
  },
  measured: {
    name: "What was measured",
    rule: "Agitation, or a behaviour scale that includes it.",
    fails: "Agitation wasn’t measured",
    short: "Agitation",
    letters: {
      a: "Agitation, by name",
      b: "Behaviour as a whole",
      u: "Not said",
      o: "Other things; behaviour not mentioned",
    },
  },
};
export const TWICE = { fails: "Duplicate", short: "Duplicate" };
export const REASONS = [...PARTS, "twice"];
export const reasonWords = (reason) => (CRITERIA[reason] ?? TWICE).fails;

// The papers a version can take a different view of, in the order the editor lists them,
// and how the criterion at the head names them once a version has.
export const LEVERS = [
  [
    "who",
    "c",
    "Mild cognitive impairment, but not dementia",
    "mild cognitive impairment",
  ],
  [
    "who",
    "r",
    "Care-home residents, with dementia not stated",
    "care-home residents whose dementia isn’t stated",
  ],
  ["who", "m", "A mixed group, some with dementia", "mixed groups"],
  [
    "what",
    "a",
    "Music in its own arm or period",
    "multi-arm or cross-over trials with a music arm",
  ],
  [
    "what",
    "x",
    "Music bundled with other treatments",
    "bundled packages with music in them",
  ],
  ["kind", "s", "Single cases", "single cases"],
  ["kind", "p", "Trials announced but not finished", "trials not finished"],
  [
    "measured",
    "b",
    "A behaviour scale, with agitation not named",
    "behaviour scales that don’t name agitation",
  ],
  [
    "measured",
    "o",
    "Other things measured, behaviour not mentioned",
    "abstracts that don’t mention behaviour",
  ],
];
export const FIRST = {
  who: { d: "in", m: "ask", r: "ask", u: "ask", c: "out", n: "out" },
  what: { m: "in", a: "ask", x: "ask", u: "ask", n: "out" },
  kind: {
    r: "in",
    c: "in",
    u: "ask",
    s: "out",
    p: "out",
    q: "out",
    v: "out",
    o: "out",
  },
  measured: { a: "in", b: "in", u: "ask", o: "out" },
};
export const FIRST_AT = "2026-11-16T09:12:00Z";

/** What the agent proposes for a reading under one version of the criteria: in, out for
 *  the first criterion it fails, or a question for a person on the first it can't meet. */
export function propose(code, rules) {
  const said = PARTS.map((part, at) => [rules[part][code[at]], part]);
  const [to, on] = said.find(([word]) => word === "out") ??
    said.find(([word]) => word === "ask") ?? ["in", "measured"];
  return { to, on };
}

/** Whether a reading is a plain yes or no to its criterion. The others are those that new
 *  words for the criterion could turn. */
export const plain = (part, letter) =>
  letter !== "u" && !LEVERS.some((lever) => lever[0] === part && lever[1] === letter);

/** What a criterion says beyond its first wording, under a later version's rules. */
export const amended = (part, rules, skip = []) =>
  LEVERS.filter(
    ([of, letter]) =>
      of === part &&
      rules[of][letter] !== FIRST[of][letter] &&
      !skip.includes(`${of}.${letter}`),
  )
    .map(([of, letter, , name]) => {
      const word = rules[of][letter];
      return word === "ask"
        ? `Ask me about ${name}.`
        : word === "in"
          ? `${name.charAt(0).toUpperCase()}${name.slice(1)} too.`
          : `Not ${name}.`;
    })
    .join(" ");

const unitsOf = (state, verb) =>
  Object.values(state?.[verb]?.units ?? {})
    .map(({ detail }) => detail)
    .filter(Boolean);

const withRules = (rules, changes) => {
  const next = structuredClone(rules);
  for (const [key, word] of Object.entries(changes)) {
    const [part, letter] = key.split(".");
    if (next[part]?.[letter]) next[part][letter] = word;
  }
  return next;
};

// The key a draft of a criterion's own words stands under, beside those of its readings.
export const wordsOf = (part) => `words.${part}`;
const wordsIn = (changes) =>
  Object.fromEntries(
    PARTS.filter((part) => changes[wordsOf(part)] !== undefined).map((part) => [
      part,
      changes[wordsOf(part)],
    ]),
  );
/** A draft as the log records it: what each reading does, apart from the new words. */
export const parted = (draft) => ({
  changes: Object.fromEntries(
    Object.entries(draft).filter(
      ([key]) => key !== "mention" && !key.startsWith("words."),
    ),
  ),
  words: wordsIn(draft),
  mention: draft.mention ?? "",
});

/** Whether a text holds every one of some words. */
const norm = (text) => text.toLowerCase().replace(/[-–—]/g, " ");
export const holds = (text, sought) => {
  const words = norm(sought).split(/\s+/).filter(Boolean);
  const hay = norm(text);
  return words.length > 0 && words.every((word) => hay.includes(word));
};
export const wholeText = ({ title, abstract }) => `${title} ${abstract}`;

/** Every version of the criteria, the first one from the page and the rest from the log.
 *  `words` is every criterion as that version puts it, `reworded` those it put anew, and
 *  `papers` the ones handed over to be read again under them. */
export function versionsOf(state) {
  const words = Object.fromEntries(PARTS.map((part) => [part, CRITERIA[part].rule]));
  const versions = [
    {
      version: 1,
      at: FIRST_AT,
      rules: FIRST,
      changes: {},
      words,
      reworded: {},
      papers: [],
      afresh: [],
    },
  ];
  for (const {
    version,
    at,
    changes,
    words: reworded = {},
    papers = [],
    afresh = [],
    order,
  } of unitsOf(state, "criteria")
    .map((detail) => ({ ...detail, version: Number(detail.version) }))
    .sort((a, b) => a.version - b.version))
    versions.push({
      version,
      at,
      changes,
      rules: withRules(versions.at(-1).rules, changes),
      words: { ...versions.at(-1).words, ...reworded },
      reworded,
      papers,
      afresh,
      order,
    });
  return versions;
}

/** Whether a change of the criteria pulls the ground from under a decision: a paper let in
 *  that is no longer plainly so, or one put out for a reason that no longer holds. */
const shaken = (settled, code, then, now, reread) =>
  PARTS.some((part, at) => {
    const word = now[part][code[at]];
    if (word === then[part][code[at]] && !reread.has(part)) return false;
    return settled.to === "in" ? word !== "in" : settled.on === part && word !== "out";
  });

/** Where all the papers stand. `draft` is a set of changes to the criteria not yet locked,
 *  read as though it were the next version. */
export function fold(data, state, draft = null) {
  const locked = versionsOf(state);
  const last = locked.at(-1);
  const rules = draft ? withRules(last.rules, draft) : last.rules;
  const now = draft ? last.version + 1 : last.version;
  const rulesAt = new Map(locked.map((each) => [each.version, each.rules]));
  const redrafted = Object.keys(draft ? wordsIn(draft) : {});
  const mention = redrafted.length ? (draft.mention ?? "") : "";

  const corrected = new Map(
    unitsOf(state, "correct").map(({ reading, to }) => [reading, to]),
  );
  const judged = new Map(unitsOf(state, "judge").map((each) => [each.paper, each]));
  const checked = new Map(unitsOf(state, "check").map((each) => [each.paper, each]));
  const batched = new Map();
  // A batch of likely duplicates says only whether they are, so a paper kept apart there
  // goes on to be read like any other.
  const paired = new Map();
  for (const batch of unitsOf(state, "confirm").sort((a, b) =>
    a.at < b.at ? -1 : 1,
  )) {
    const back = new Set(batch.back);
    const into = batch.reason === "twice" ? paired : batched;
    for (const id of batch.papers) into.set(id, { ...batch, back: back.has(id) });
  }
  // A duplicate goes only while the copy it points to stays. Each removal is taken in the
  // order it was made and followed to the paper it ends at; one that would end at itself
  // is not taken, so a paper always keeps a copy, whatever is undone or done first.
  const removed = new Map();
  const keptOf = (id) => (removed.has(id) ? keptOf(removed.get(id)) : id);
  const removals = [
    ...[...paired].flatMap(([id, { back, at, kept }]) =>
      back || (judged.has(id) && judged.get(id).to !== "later")
        ? []
        : [{ id, at, of: kept[id] }],
    ),
    ...[...judged.values()].flatMap(({ paper: id, reason, of, at }) =>
      reason === "twice" ? [{ id, at, of }] : [],
    ),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  for (const { id, of } of removals) if (keptOf(of) !== id) removed.set(id, of);
  const rerun = new Set(data.rerun);
  const sample = new Set(data.sample);

  const standingRules = data.rules ?? [];
  const unsureIds = new Set(standingRules.flatMap((rule) => rule.unsure ?? []));
  const rescuedIds = new Set(
    standingRules.flatMap((rule) =>
      (rule.changed ?? []).filter((id) => !unsureIds.has(id)),
    ),
  );

  const papers = data.papers.map((paper, order) => {
    const code = PARTS.map(
      (part, at) => corrected.get(`${paper.id}/${part}`) ?? paper.code[at],
    ).join("");
    const firstCode = PARTS.map((part, at) => paper.was?.[part] ?? paper.code[at]).join(
      "",
    );
    const pair = paired.get(paper.id);
    // The copy that stays of the papers this one is paired with, where that is another.
    const kept = keptOf(paper.twin ?? paper.id);
    const twinned = kept !== paper.id && !pair?.back;
    const twice = { to: "out", on: "twice" };
    const proposal = twinned ? twice : propose(code, rules);
    const single = judged.get(paper.id);
    const batch = batched.get(paper.id);
    const check = checked.get(paper.id);
    const row = { paper, order, code, proposal, check, twinned, kept };
    const under = (version) => rulesAt.get(Number(version)) ?? rules;

    let settled = null;
    let flag = null;
    if (removed.has(paper.id))
      settled = {
        ...(single?.reason === "twice"
          ? { ...single, by: "one" }
          : { ...pair, by: "twenty" }),
        to: "out",
        on: "twice",
        of: keptOf(paper.id),
      };
    else if (single && single.to !== "later" && single.reason !== "twice")
      settled = {
        to: single.to,
        on: single.reason,
        at: single.at,
        version: single.version,
        by: "one",
      };
    else if (single?.to === "later") flag = "later";
    else if (batch && !batch.back)
      settled = {
        to: "out",
        on: batch.reason,
        at: batch.at,
        version: batch.version,
        by: "twenty",
      };
    else if (batch) flag = "back";
    else if (check?.said === "out")
      settled = {
        to: "out",
        on: propose(paper.code, under(check.version)).on,
        at: check.at,
        version: check.version,
        by: "check",
      };
    else if (check) flag = "missed";

    // The criteria whose new words this paper has still to be read under, and those it has
    // been read under since it was last settled.
    const waits = new Set();
    const reread = new Set();
    const since = Number(settled?.version ?? 0);
    for (const { version, reworded, papers: listed, afresh } of locked)
      if (version > since && listed.includes(paper.id))
        for (const part of afresh.includes(paper.id) ? PARTS : Object.keys(reworded))
          ((paper.under ?? 1) < version ? waits : reread).add(part);
    if (!twinned && settled?.on !== "twice") {
      // One she named by a word in it is read afresh, whatever it was read as before.
      const named = holds(wholeText(paper), mention);
      for (const part of named ? PARTS : redrafted)
        if (named || !plain(part, code[PARTS.indexOf(part)])) waits.add(part);
    }
    row.waits = waits;

    if (settled && settled.on !== "twice") {
      const rests = settled.to === "in" ? waits.size > 0 : waits.has(settled.on);
      if (
        rests ||
        (since < now && shaken(settled, code, under(since), rules, reread))
      ) {
        row.was = settled;
        settled = null;
        flag = "moved";
      }
    }
    // What the agent said before anyone corrected it, under the criteria decided by.
    row.first =
      paper.twin && twinned ? twice : propose(firstCode, under(settled?.version));
    row.firstCode = firstCode;
    row.overruled =
      !check &&
      row.first.to !== "ask" &&
      settled?.on !== "twice" &&
      (settled ? settled.to !== row.first.to : flag === "back" || Boolean(pair?.back));
    row.settled = settled;
    row.flag = flag;
    row.laterAt = flag === "later" ? single.at : "";
    row.priority =
      flag === "later"
        ? 3
        : flag === "missed" || rescuedIds.has(paper.id)
          ? 0
          : unsureIds.has(paper.id)
            ? 1
            : 2;
    row.lane = settled
      ? settled.to === "in"
        ? "in!"
        : `${settled.on || "kind"}!`
      : waits.size && (flag || proposal.to !== "out" || waits.has(proposal.on))
        ? "reread"
        : rerun.has(paper.id)
          ? "new"
          : flag
            ? flag === "moved"
              ? "again"
              : "ask"
            : proposal.to === "out"
              ? sample.has(paper.id)
                ? "check"
                : proposal.on
              : proposal.to;
    return row;
  });

  const lanes = Object.fromEntries(
    [
      "new",
      "ask",
      "again",
      "reread",
      "in",
      ...REASONS,
      "check",
      "in!",
      ...REASONS.map((on) => `${on}!`),
    ].map((lane) => [lane, []]),
  );
  for (const row of papers) lanes[row.lane].push(row);
  const place = new Map(data.sample.map((id, at) => [id, at]));
  lanes.check.sort((a, b) => place.get(a.paper.id) - place.get(b.paper.id));
  // Rescued exclusions and agent-flagged unsure papers come first; left-for-later waits last.
  lanes.ask.sort((a, b) =>
    a.priority !== b.priority
      ? a.priority - b.priority
      : a.laterAt < b.laterAt
        ? -1
        : a.laterAt > b.laterAt
          ? 1
          : a.order - b.order,
  );
  for (const lane of ["in!", ...REASONS.map((on) => `${on}!`)])
    lanes[lane].sort((a, b) =>
      a.settled.at === b.settled.at
        ? a.order - b.order
        : a.settled.at < b.settled.at
          ? -1
          : 1,
    );
  const byId = new Map(papers.map((row) => [row.paper.id, row]));
  const settled = papers.filter((row) => row.settled);
  const read = data.sample.map((id) => checked.get(id)).filter(Boolean);
  const wrong = read.filter(({ said }) => said !== "out");
  const ruleSummaries = standingRules.map((rule) => {
    const unsure = new Set(rule.unsure ?? []);
    const changed = new Set(rule.changed ?? []);
    const checked = new Set(rule.checked ?? []);
    // Include papers whose active proposal moved under this rule's levers (e.g. bundled x -> out).
    const leverMoved = new Set();
    for (const key of rule.levers ?? []) {
      const [part, letter] = key.split(".");
      if (rules[part]?.[letter] === FIRST[part]?.[letter]) continue;
      const at = PARTS.indexOf(part);
      for (const id of checked) {
        const row = byId.get(id);
        if (row && row.code[at] === letter && !unsure.has(id)) leverMoved.add(id);
      }
    }
    const moved = [...new Set([...changed, ...leverMoved])].filter(
      (id) => !unsure.has(id),
    );
    const unsureOpen = [...unsure].filter((id) => !byId.get(id)?.settled);
    return {
      ...rule,
      checked: [...checked],
      moved,
      unsure: [...unsure],
      unsureOpen,
      untouched: [...checked].filter((id) => !moved.includes(id) && !unsure.has(id)),
    };
  });
  return {
    papers,
    byId,
    lanes,
    versions: locked,
    version: now,
    rules,
    standingRules: ruleSummaries,
    settled: settled.length,
    waiting: papers.length - settled.length,
    singles: settled.filter(({ settled: { by, on } }) => by === "one" && on !== "twice")
      .length,
    batches: unitsOf(state, "confirm"),
    sample: {
      left: lanes.check.length,
      read: read.length,
      wrong: wrong.length,
      // The misses that are relevant papers for sure, and those that may yet be.
      missed: wrong.filter(
        ({ paper, said }) => said === "in" || byId.get(paper)?.settled?.to === "in",
      ).length,
      doubted: wrong.filter(({ paper }) => byId.get(paper)?.settled?.to !== "out")
        .length,
      // The exclusions of the first search, which it was drawn from.
      size: data.sample.length,
      pool: data.pool,
    },
    // The papers let in that the agent did not propose to put out, and those still open that
    // it would not put out either.
    caught: papers.filter(
      ({ settled: now, was, first }) =>
        (now ?? was)?.to === "in" && (first.to !== "out" || first.on === "twice"),
    ).length,
    open: papers.filter(
      ({ settled: now, was, first }) => !now && was?.to !== "in" && first.to !== "out",
    ).length,
    hands: new Map(unitsOf(state, "hand").map((each) => [each.what, each])),
    last: latest(state, byId),
  };
}

/** What the reviewer did last that still stands, in words, for its undo. */
function latest(state, byId) {
  const done = ["judge", "confirm", "check", "correct", "criteria"]
    .flatMap((verb) =>
      Object.entries(state?.[verb]?.units ?? {}).map(([unit, { detail }]) => ({
        verb,
        unit,
        detail,
      })),
    )
    .filter(({ detail }) => detail?.at)
    .reduce((a, b) => (a && a.detail.at >= b.detail.at ? a : b), null);
  if (!done) return null;
  const { verb, detail } = done;
  const words = {
    judge: () => judgedAs(detail, byId),
    confirm: () => {
      const back = detail.back.length;
      const out = detail.papers.length - back;
      return detail.reason === "twice"
        ? `${plural(out, "duplicate")}${back ? `, ${back} kept apart` : ""}`
        : `${out} out${back ? `, ${back} pulled back` : ""}`;
    },
    check: () => (detail.said === "out" ? "rightly out" : "a miss"),
    correct: () => "a reading corrected",
    criteria: () => `version ${detail.version} locked`,
  }[verb]();
  return { ...done, at: detail.at, words };
}

/** A single decision in words. A duplicate names the paper it doubles. */
export const judgedAs = ({ to, reason, of }, byId) =>
  to === "out"
    ? of && byId.get(of)
      ? `out: the same as ${cite(byId.get(of).paper)}`
      : `out: ${reasonWords(reason).toLowerCase()}`
    : to === "in"
      ? "in"
      : "left for later";

/** The papers a given one may double: those the page has paired it with, then those that
 *  give the same trial number. One already removed can't be the copy that stays. */
export const alike = (row, all) => {
  const { paper } = row;
  const root = paper.twin ?? paper.id;
  const near = ({ paper: each }) => each.id === root || each.twin === root;
  const others = all.papers.filter(
    (each) =>
      each !== row && (each.settled?.on !== "twice" || each.settled.of !== paper.id),
  );
  const pairs = others.filter(near);
  return {
    pairs,
    kin: paper.trial
      ? others.filter((each) => !near(each) && each.paper.trial === paper.trial)
      : [],
  };
};

// ---- The size of the error -------------------------------------------------------------

// The chance of at most `k` wrong in `n`, where one in `1/p` is.
function atMost(k, n, p) {
  if (p <= 0) return 1;
  if (p >= 1) return k >= n ? 1 : 0;
  let term = (1 - p) ** n;
  let sum = term;
  for (let i = 0; i < k; i += 1) {
    term *= ((n - i) / (i + 1)) * (p / (1 - p));
    sum += term;
  }
  return sum;
}
const solve = (holds) => {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 50; i += 1) {
    const mid = (low + high) / 2;
    if (holds(mid)) low = mid;
    else high = mid;
  }
  return low;
};
/** The exact (Clopper–Pearson) 95% interval for the share wrong, from `k` in `n`. */
export function interval(k, n) {
  if (!n) return [0, 1];
  return [
    k ? solve((p) => 1 - atMost(k - 1, n, p) < 0.025) : 0,
    k < n ? solve((p) => atMost(k, n, p) > 0.025) : 1,
  ];
}
/** The share of the relevant papers that the agent's reading caught: the range it must be
 *  in, and the share itself once every paper is settled. The low end takes every doubtful
 *  miss as relevant and no open paper; the high end the other way about. */
export function caughtShare({ caught, open, waiting, sample }) {
  const { missed, doubted, read, pool } = sample;
  if (!read || !caught) return null;
  // Rounded down, since only a share of all of them is 100%.
  const share = (found, rate) =>
    Math.floor((found / (found + rate * pool)) * 100) / 100;
  return {
    low: share(caught, interval(doubted, read)[1]),
    high: share(caught + open, interval(missed, read)[0]),
    share: waiting ? null : share(caught, missed / read),
  };
}
export const percent = (share, places = 1) => {
  const shown = (share * 100).toFixed(places).replace(/\.0$/, "");
  return `${shown}%`;
};

/** How often two readings of the same papers agree. */
export function agreement(data) {
  const byId = new Map(data.papers.map((paper) => [paper.id, paper]));
  const rules = withRules(FIRST, { "measured.o": "ask" });
  const pairs = Object.entries(data.again).map(([id, code]) => [
    id,
    propose(byId.get(id).code, rules),
    propose(code, rules),
  ]);
  const same = pairs.filter(([, a, b]) => a.to === b.to);
  return {
    of: pairs.length,
    same: same.length,
    reason: same.filter(([, a, b]) => a.to === "in" || a.on === b.on).length,
    apart: pairs.filter(([, a, b]) => a.to !== b.to).map(([id]) => id),
  };
}

// ---- Words -----------------------------------------------------------------------------

export const TWENTY = 20;
const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
export const day = (at) => DAY.format(new Date(at));
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const cite = ({ journal, year }) =>
  [journal, year ?? "no year given"].filter(Boolean).join(", ");

/** The sentence of an abstract that holds a span, cut to a length a row can hold. */
export function sentence(text, [from, to]) {
  const ends = /[.?!](?=\s|[A-Z])/g;
  let start = 0;
  let end = text.length;
  for (const { index } of text.matchAll(ends)) {
    if (index < from && !/\b(?:vs|e\.g|i\.e|al|no|p)$/i.test(text.slice(0, index)))
      start = index + 1;
    if (index >= to - 1) {
      end = index + 1;
      break;
    }
  }
  while (text[start] === " ") start += 1;
  const before = from - start > 130 ? text.indexOf(" ", from - 110) + 1 : start;
  const after = end - to > 130 ? text.lastIndexOf(" ", to + 110) : end;
  return [
    (before > start ? "… " : "") + text.slice(before, from),
    text.slice(from, to),
    text.slice(to, after) + (after < end ? " …" : ""),
  ];
}

const HEADINGS =
  "Background(?:/Objectives?)?|Context|Introduction|Rationale|Objectives?|Aims?(?: and objectives?)?|Purpose|Design(?: and setting)?|Settings?(?: and participants)?|Participants|Interventions?|Measurements?|Materials and [Mm]ethods|Methods?(?:/design| and analysis| and [Rr]esults)?|Main outcomes?(?: and measures?)?|Results?|Findings|Discussion|Interpretation|Conclusions?(?: and implications(?: for practice)?)?|Clinical [Ii]mplications|Significance(?: [Ss]tatement)?|Trial [Rr]registration(?: number)?|Clinical [Tt]rial [Rr]registration|Systematic review registration";
const HEADING = new RegExp(
  `(^(?:Abstract\\s+)?|[.?!)\\]]\\s*)(${HEADINGS}|${"BACKGROUND|OBJECTIVES?|AIMS?|INTRODUCTION|METHODS?|RESULTS?(?:/ANTICIPATED RESULTS)?|DISCUSSION|CONCLUSIONS?|TRIAL REGISTRATION|PURPOSE"})(?!\\s\\d+ is )\\s*(?::\\s*(?=[A-Z0-9(“"‘'])|(?=[A-Z0-9“"]))`,
  "g",
);
/** An abstract as its paragraphs, each with the heading that ran into it, by offsets. */
export function paragraphs(text) {
  const marks = [...text.matchAll(HEADING)].map((found) => ({
    from: found.index + found[1].length,
    body: found.index + found[0].length,
    head: found[2].charAt(0) + found[2].slice(1).toLowerCase(),
  }));
  if (!marks.length) return [{ head: "", from: 0, to: text.length }];
  const list = marks.map(({ body, head }, at) => ({
    head,
    from: body,
    to: marks[at + 1]?.from ?? text.length,
  }));
  if (marks[0].from > 9) list.unshift({ head: "", from: 0, to: marks[0].from });
  return list;
}

/** Excluded trial protocols that meet the population, music and agitation criteria. */
export const ongoingStudies = (all) =>
  all.papers.filter(
    ({ code, twinned }) =>
      !twinned &&
      code[0] === "d" &&
      "ma".includes(code[1]) &&
      code[2] === "p" &&
      "ab".includes(code[3]),
  );

const lowerLead = (text) =>
  /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;

/** What the methods section can say today. */
export function methods(data, all) {
  const { sample, versions, lanes } = all;
  const same = agreement(data);
  const found = caughtShare(all);
  const twice = lanes["twice!"].length;
  const out = PARTS.reduce((sum, on) => sum + lanes[`${on}!`].length, 0);
  const first = data.papers.length - data.rerun.length;
  const again = all.papers.filter(({ waits }) => waits.size).length;
  const overruled = all.papers.filter((row) => row.overruled).length;
  const ongoing = ongoingStudies(all);
  const several = (n, words) => (n ? words : "");
  return [
    `On ${day(versions[0].at)} 2026 we searched Europe PMC for openly licensed records and found ${first}; running the search again on 21 December 2026 added ${data.rerun.length}. ${plural(twice, "duplicate")} ${twice === 1 ? "was" : "were"} removed, each confirmed by a reviewer beside the record kept.`,
    `A language model (Claude) read every title and abstract against four written criteria and proposed a decision for each, with the words of the abstract it rested on. No proposal counted until a reviewer confirmed it.`,
    `The criteria were fixed before screening, on ${day(versions[0].at)}${
      versions.length > 1
        ? `, and changed ${["", "once", "twice"][versions.length - 1] ?? `${versions.length - 1} times`} (${versions
            .slice(1)
            .map((each) => `version ${each.version}, ${day(each.at)}`)
            .join("; ")}). ${
            [
              several(
                again,
                `${plural(again, "paper")} ${again === 1 ? "is" : "are"} to be read again under the new words, and ${plural(lanes.reread.length, "decision")} ${lanes.reread.length === 1 ? "waits" : "wait"} on that.`,
              ),
              several(
                lanes.again.length,
                `${plural(lanes.again.length, "decision")} a change bore on ${lanes.again.length === 1 ? "has" : "have"} still to be made again.`,
              ),
            ]
              .filter(Boolean)
              .join(" ") || "Every decision a change bore on has been made again."
          }`
        : ", and have not changed."
    }`,
    `One reviewer has settled ${all.settled - twice} of ${data.papers.length - twice} records: ${lanes["in!"].length} go on to full text and ${out} are excluded. ${all.singles} were read one at a time, and the rest in batches of up to ${TWENTY} or in the random check. Outside that check, the reviewer overruled ${plural(overruled, "proposal")}.`,
    `To measure how often the model excluded a paper wrongly, ${sample.size} of the ${sample.pool} it put out from the first search were drawn at random. The reviewer read each abstract knowing it had been put out, but not why. ${
      sample.read
        ? `Of ${sample.read} read, ${sample.wrong} ${sample.wrong === 1 ? "was" : "were"} wrong (${percent(sample.wrong / sample.read)}; exact 95% interval ${interval(
            sample.wrong,
            sample.read,
          )
            .map((each) => percent(each))
            .join(" to ")}).`
        : "None is read yet."
    }${
      found
        ? found.share === null
          ? ` Its sensitivity lies between ${percent(found.low, 0)} and ${percent(found.high, 0)}; it can be put more closely once every record is settled.`
          : ` That is a sensitivity of ${percent(found.share, 0)} (${percent(found.low, 0)} to ${percent(found.high, 0)}).`
        : ""
    }`,
    ...(same.of
      ? [
          `When ${same.of} records drawn at random were read a second time without the first answer, the two readings came to the same decision on ${same.same}, and for the same reason on ${same.reason}.`,
        ]
      : []),
    ...(all.waiting
      ? [
          `${plural(all.waiting, "record")} ${all.waiting === 1 ? "is" : "are"} not settled yet, so none of these figures is final.`,
        ]
      : []),
    ...(all.standingRules?.length
      ? [
          `During screening, ${plural(all.standingRules.length, "standing rule")} ${all.standingRules.length === 1 ? "was" : "were"} added to settle borderline cases (${all.standingRules
            .map(
              (each) =>
                `${lowerLead(each.rule)} — ${each.checked.length} checked, ${each.moved.length} moved`,
            )
            .join("; ")}).`,
        ]
      : []),
    ...(ongoing.length
      ? [
          `${plural(ongoing.length, "excluded trial protocol")} ${ongoing.length === 1 ? "meets" : "meet"} the population, music and agitation criteria and ${ongoing.length === 1 ? "is" : "are"} tracked as ongoing studies.`,
        ]
      : []),
    `The search, as typed: ${data.query}`,
  ];
}

/** The whole record, one line a paper, for the second reviewer or a spreadsheet. What the
 *  agent proposed stays as it first read the paper, with any correction beside it. */
export function record(data, all) {
  const rerun = new Set(data.rerun);
  const cell = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const columns = [
    ["id", ({ paper }) => paper.id],
    ["title", ({ paper }) => paper.title],
    ["journal", ({ paper }) => paper.journal],
    ["year", ({ paper }) => paper.year],
    ["link", ({ paper }) => paper.url],
    ["found", ({ paper }) => (rerun.has(paper.id) ? "21 December" : "16 November")],
    [
      "Claude proposed",
      ({ first }) =>
        first.on === "twice" ? "duplicate" : first.to === "ask" ? "doubtful" : first.to,
    ],
    [
      "because",
      ({ first }) =>
        first.to === "in"
          ? ""
          : first.to === "ask"
            ? CRITERIA[first.on].name
            : reasonWords(first.on),
    ],
    [
      "words it rests on",
      ({ paper, first }) => {
        const span = paper.says[KEY[first.on]];
        return span ? paper.abstract.slice(...span) : "";
      },
    ],
    [
      "reading corrected",
      ({ paper, code }) =>
        PARTS.flatMap((part, at) => {
          const { name, letters } = CRITERIA[part];
          const [was, now] = [paper.code[at], code[at]];
          return was === now
            ? []
            : [`${name}: ${letters[was]}, corrected to ${letters[now]}`];
        }).join("; "),
    ],
    [
      "decision",
      ({ settled, flag }) =>
        settled?.to ??
        { later: "left for later", moved: "to be made again", back: "pulled back" }[
          flag
        ] ??
        "waiting",
    ],
    [
      "duplicate of",
      ({ settled }) =>
        settled?.of
          ? `${settled.of} ${all.byId.get(settled.of)?.paper.title ?? ""}`
          : "",
    ],
    [
      "to be read again",
      ({ waits }) => [...waits].map((part) => CRITERIA[part].name).join("; "),
    ],
    ["reason", ({ settled }) => (settled?.to === "out" ? reasonWords(settled.on) : "")],
    ["decided", ({ settled }) => settled?.at],
    [
      "how",
      ({ settled }) =>
        settled &&
        { one: "on its own", twenty: "in a batch", check: "in the random check" }[
          settled.by
        ],
    ],
    ["criteria version", ({ settled }) => settled?.version],
    [
      "random check",
      ({ check }) =>
        check &&
        {
          out: "rightly out",
          ask: "wrong, should have asked",
          in: "wrong, should be in",
        }[check.said],
    ],
  ];
  return [
    columns.map(([name]) => name),
    ...all.papers.map((row) => columns.map(([, read]) => read(row))),
  ]
    .map((row) => row.map(cell).join(","))
    .join("\r\n");
}
// The key each criterion's words stand under in a reading.
export const KEY = { who: "p", what: "i", kind: "d", measured: "o" };
