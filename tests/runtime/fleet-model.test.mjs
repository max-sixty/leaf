/* `<lf-fleet>` pure data rules (`packages/fleet/widgets/{model,listing}.js`): host rewriting and
 * zero-reload deep links, standing words and band classification, what a session's row
 * says and what each page's beneath it does, the rail's entries
 * (a session with its pages, or a page no session holds) and what each rolls up, the
 * rail's order (sessions with only news last, then the agent's rank) under the one move rule and a filter, whether what waits on the user in an entry
 * changed and the reason it shows, park-until-changed signature matching and the page
 * shown after a park, the counts of what waits on the user, a Sweep's stops, the rows
 * of what the user asked of Fleet's agent, and the page the address names. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  addressedPage,
  agentOrder,
  agentReason,
  buildPageTargetUrl,
  buildRailSections,
  clearToEnd,
  goalsByNeed,
  dedupedUnreadThreads,
  endedSessions,
  entryPlaceParts,
  finishedAs,
  fleetRequests,
  isHeld,
  isParked,
  needsAttention,
  nextSweepStop,
  launchedSessions,
  normalizePages,
  pageAfterPark,
  pageId,
  pageWorkStatus,
  parkedPages,
  parseRepoWorktree,
  priorityCounters,
  railEntries,
  restReason,
  rowTooltipDetail,
  rowSubtitle,
  sectionRows,
  steppingOrder,
  heldGoals,
  stillGiven,
  summaryGoals,
  sweepStopLeft,
  sweepStops,
  syncRailOrder,
  unreadIn,
  waitingTitle,
  withGone,
  railRows,
  visiblePagesInSections,
} from "../../packages/fleet/widgets/model.js";
import { waitingChanged } from "../../packages/fleet/widgets/listing.js";
import { requestTitle } from "../../packages/fleet/scripts/lib/answers.ts";

const WAITING_CASES = JSON.parse(
  readFileSync(new URL("../fixtures/fleet-waiting.json", import.meta.url), "utf8"),
).cases;

// What the harness shows a session doing, which each page it holds carries.
const AT_DIALOG = { kind: "awaiting_user", since: "2026-12-16T20:10:00Z" };
const AT_WORK = { kind: "working", since: "2026-12-16T20:10:00Z" };

const BASE = { protocol: "http:", hostname: "leaf.maxroos.com" };

// Each page's own session unless it names one, so a page is its own entry, keyed by its
// page's key.
function livePage(overrides = {}) {
  const { activity, threads, ...rest } = overrides;
  return {
    page_key: "p1",
    url: "http://127.0.0.1:41001/?t=secret",
    title: "Page one",
    claim_session: rest.page_key ?? "p1",
    session_name: null,
    session_cwd: "/Users/max/workspace/leaf.feature",
    turn: "turn-1",
    agent: "Claude",
    opened: true,
    questions: [],
    unread_threads: [],
    ...rest,
    activity: {
      presence: "here",
      state: "idle",
      reason: null,
      intervention: null,
      detail: "",
      step: null,
      counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
      ts: "2026-12-16T20:00:00Z",
      next_transition_at: null,
      ...activity,
    },
    threads: { open: 0, unread: 0, ...threads },
  };
}

test("parseRepoWorktree recognizes Codex, linked worktree, and workspace layouts", () => {
  assert.deepEqual(parseRepoWorktree(null), {
    repo: "No repository",
    worktree: "",
  });
  assert.deepEqual(parseRepoWorktree("/Users/max/.codex/worktrees/ab12/leaf"), {
    repo: "leaf",
    worktree: "ab12",
  });
  assert.deepEqual(
    parseRepoWorktree("/Users/max/.gemini/antigravity/worktrees/leaf/fleet"),
    { repo: "leaf", worktree: "fleet" },
  );
  assert.deepEqual(parseRepoWorktree("/Users/max/workspace/leaf.my-branch"), {
    repo: "leaf",
    worktree: "my-branch",
  });
  assert.deepEqual(parseRepoWorktree("/Users/max/workspace/leaf"), {
    repo: "leaf",
    worktree: "",
  });
  assert.deepEqual(parseRepoWorktree("/Users/max/worktrees/leaf"), {
    repo: "leaf",
    worktree: "",
  });
});

test("buildPageTargetUrl rewrites host and strips ?t= only after first load", () => {
  const raw = "http://127.0.0.1:41001/?t=secret&thread=old";
  assert.equal(
    buildPageTargetUrl(raw, BASE, { thread: "t/1", stripQuery: false }),
    "http://leaf.maxroos.com:41001/?t=secret#thread=t%2F1",
  );
  assert.equal(
    buildPageTargetUrl(raw, BASE, { thread: "t1", stripQuery: true }),
    "http://leaf.maxroos.com:41001/#thread=t1",
  );
  assert.equal(
    buildPageTargetUrl(raw, BASE, { target: "widget-a", stripQuery: true }),
    "http://leaf.maxroos.com:41001/#widget-a",
  );
});

test("normalizePages classifies standing, urgency, and terminal vs stranded bands", () => {
  const pages = normalizePages(
    [
      livePage({ page_key: "quiet", title: "Quiet" }),
      livePage({
        page_key: "stranded",
        title: "Stranded",
        activity: { presence: "gone" },
        questions: [
          { id: "w:1", kind: "widget", title: "Pick", target: "w1", thread: null },
        ],
      }),
      livePage({
        page_key: "term",
        title: "Terminal",
        activity: { step: AT_DIALOG },
      }),
      livePage({
        page_key: "run",
        title: "Running",
        activity: { state: "running", detail: "running pytest" },
      }),
    ],
    BASE,
  );

  // `presence: "here"` (rank 7) sorts ahead of a page no session holds (rank 8), while
  // `buildRailSections` places the `stranded` band ahead of `quiet`.
  const entries = railEntries(pages);
  assert.deepEqual(
    entries.map((entry) => [entry.key, entry.band]),
    [
      ["term", "needs_attention"],
      ["run", "working"],
      ["quiet", "quiet"],
      ["stranded", "stranded"],
    ],
  );
  const sections = buildRailSections(entries, {
    group: "attention",
    search: "",
    parked: {},
    requests: [],
    heldRequests: null,
    railOrder: {},
    agentOrder: {},
    goals: [],
    finishedOpen: true,
    quietOpen: false,
    strandedOpen: false,
    parkedOpen: false,
    sessions: [],
    agent: null,
    sessionsOpen: false,
    ending: [],
    ended: [],
    endedOpen: false,
  });
  assert.deepEqual(
    sections.map((s) => [s.id, s.open]),
    [
      ["needs_attention", true],
      ["working", true],
      ["stranded", false],
      ["quiet", false],
    ],
  );
  assert.equal(entries[0].standing.mark, "awaiting_user");
  assert.equal(entries[1].standing.text, "running pytest");
  assert.equal(rowSubtitle(entries[1], "attention").voice, "agent");
});

const QUESTION = { id: "w:1", kind: "widget", title: "Q", target: "w", thread: null };

const entriesOf = (pages) => railEntries(normalizePages(pages, BASE));

test("what a session is doing shows on its own row, once, and on none of its pages'", () => {
  const holding = (step) =>
    ["finished", "drafting"].map((page_key) =>
      livePage({
        page_key,
        claim_session: "s1",
        activity: {
          step,
          ...(page_key === "drafting" && { state: "running", detail: "Drafting" }),
        },
      }),
    );

  // The agent's own line leads Leaf's word that the session works, and the page with
  // nothing in hand says neither.
  const [busy] = entriesOf(holding(AT_WORK));
  assert.deepEqual([busy.band, busy.standing.text], ["working", "Drafting"]);
  assert.deepEqual(
    busy.pages.map((page) => [page.page_key, page.standing?.text]),
    [
      ["drafting", "Drafting"],
      ["finished", undefined],
    ],
  );
  assert.equal(rowTooltipDetail(busy.pages[1], null), "");
  // A call newer than the line takes its place.
  const doing = { text: "Run the tests", since: AT_WORK.since };
  const calling = { ...holding(AT_WORK)[1] };
  calling.activity = { ...calling.activity, doing };
  assert.equal(entriesOf([calling])[0].standing.text, "Run the tests");
  // With nothing in hand on any page, the session's row alone says it works.
  const [undeclared] = entriesOf([holding(AT_WORK)[0], livePage({ page_key: "x" })]);
  assert.deepEqual(
    [undeclared.band, undeclared.standing.text, undeclared.standing.ts],
    ["working", "Working", AT_WORK.since],
  );

  // One dialog is one thing to answer, however many pages the session holds, and one
  // page's listing is enough to say it, since each is published on its own schedule.
  const entries = entriesOf([holding(AT_WORK)[1], holding(AT_DIALOG)[0]]);
  const [stopped] = entries;
  assert.equal(stopped.band, "needs_attention");
  assert.deepEqual(
    sweepStops(entries, {}).map((stop) => stop.label),
    ["Waiting for you in Claude"],
  );
  assert.deepEqual(priorityCounters(stopped.pages, null), []);
  assert.deepEqual(
    priorityCounters([], stopped).map(({ text }) => text),
    [">_"],
  );

  // The filter finds a session by how its row says it stands, and by the name its harness
  // shows, which a row named for its one page leaves out.
  const finds = (entry, search) =>
    railRows(buildRailSections([entry], { ...OPTIONS, search })).length > 0;
  assert.deepEqual(
    [finds(stopped, "waiting for you"), finds(stopped, "idle")],
    [true, false],
  );
  const [named] = entriesOf([
    livePage({ title: "Count badge shape", session_name: "Rectangular buttons" }),
  ]);
  assert.equal(named.title, "Count badge shape");
  assert.ok(finds(named, "rectangular"));
});

test("a session's pages make one entry, standing where its most urgent page would", () => {
  const prose = (page_key, overrides = {}) =>
    livePage({ page_key, title: page_key, claim_session: "s1", ...overrides });
  const pages = normalizePages(
    [
      prose("idle"),
      prose("builds", {
        activity: { state: "running", detail: "Building", ts: "2026-12-16T20:09:00Z" },
      }),
      prose("asks", { questions: [QUESTION], session_name: "Campaign: prose" }),
      livePage({
        page_key: "solo",
        title: "Solo page",
        claim_session: "s2",
        activity: { state: "running" },
      }),
      // A page whose session ended has no session to sit under.
      prose("left", { activity: { presence: "gone" } }),
    ],
    BASE,
  );
  // A session goes by what its harness calls it, and the machine's running sessions
  // include it.
  const running = [
    { harness: "codex", session: "s1", name: "Campaign: prose", cwd: null },
  ];
  const [session, solo, left] = railEntries(pages);
  assert.deepEqual(
    [session.key, session.pages.map((page) => page.page_key), solo.key, left.key],
    ["s1", ["asks", "builds", "idle"], "s2", "left"],
  );
  assert.deepEqual(
    [session.title, solo.title, left.session],
    ["Campaign: prose", "Solo page", null],
  );
  // It stands in its most urgent page's band; its row shows the newest status line, and
  // its pages' items by page.
  assert.equal(session.band, "needs_attention");
  assert.equal(rowSubtitle(session, "attention").text, "Building");
  assert.deepEqual(session.waiting, { questions: ["asks:w:1"], unread: [] });
  // A question waiting in a terminal on any page leads.
  const [blocked] = railEntries(
    normalizePages(
      [
        ...pages.filter((page) => page.claim_session === "s1"),
        prose("awaiting_user", { activity: { step: AT_DIALOG } }),
      ],
      BASE,
    ),
  );
  assert.equal(blocked.standing.mark, "awaiting_user");
  // Without a name, the session goes by where it works.
  const [unnamed] = railEntries(normalizePages([prose("a"), prose("b")], BASE));
  assert.equal(unnamed.title, "leaf · feature");

  // Its own row comes before its pages', and the agent's reason for it stands until
  // what waits on the user in any of its pages changes.
  const drawn = buildRailSections(railEntries(pages), {
    ...OPTIONS,
    agent: "fleet",
    sessions: [
      ...running,
      { harness: "codex", session: "other", name: "Other", cwd: null },
      { harness: "claude-code", session: "fleet", name: "Fleet", cwd: null },
    ],
  });
  // A one-page session's row is its page's.
  assert.deepEqual(railRows(drawn), ["s1", "asks", "builds", "idle", "solo"]);
  // Sessions holding no page listed stand folded at the foot, less Fleet's own.
  assert.deepEqual(drawn.map((section) => [section.id, section.open]).at(-1), [
    "sessions",
    false,
  ]);
  assert.deepEqual(
    drawn.at(-1).sessions.map(({ session: id }) => id),
    ["other"],
  );
  const order = agentOrder({
    goals: [],
    order: [
      { session: "s1", title: "Prose", why: "One pick", waiting: session.waiting },
    ],
  });
  assert.equal(agentReason("s1", order, session.waiting), "One pick");
  const [asked] = railEntries(
    normalizePages(
      pages.map((page) =>
        page.page_key === "idle" ? { ...page, questions: [QUESTION] } : page,
      ),
      BASE,
    ),
  );
  assert.equal(agentReason("s1", order, asked.waiting), null);
});

test("the agent's goals hold the sessions at work, and what each asks", () => {
  const listing = (asking) =>
    normalizePages(
      ["a", "b", "c", "d"].map((page_key) =>
        livePage({
          page_key,
          title: page_key.toUpperCase(),
          questions: asking.includes(page_key) ? [QUESTION] : [],
          activity:
            page_key === "c"
              ? { state: "running", detail: "counting photos" }
              : { presence: "away" },
        }),
      ),
      BASE,
    );
  const goals = [
    { id: "count", title: "Count the birds", says: "Two of five are in." },
    { id: "fix", title: "Fix the feeders", says: "The bracket is ordered." },
  ];
  const keyOf = Object.fromEntries(
    railEntries(listing([])).map(({ key, title }) => [title, key]),
  );
  const order = agentOrder({
    goals,
    order: [
      ["B", "fix"],
      ["C", "count"],
      ["A", "count"],
    ].map(([title, goal]) => ({
      session: keyOf[title],
      title,
      why: "One pick",
      goal,
      waiting: { questions: [], unread: [] },
    })),
  });
  const byNeed = (asking) =>
    goalsByNeed(railEntries(listing(asking)), {}, goals, order);
  const byGoal = (asking) =>
    buildRailSections(railEntries(listing(asking)), {
      ...OPTIONS,
      group: "goal",
      goals: byNeed(asking),
      agentOrder: order,
    });
  const titles = ({ entries }) => entries.map(({ title }) => title);
  // The goal of the session ranked first leads, whatever order the goals came in. A
  // session that asks stands above one at work, and one the agent hasn't placed last.
  assert.deepEqual(
    byGoal(["a", "b", "d"]).map((section) => [section.label, titles(section)]),
    [
      ["Fix the feeders", ["B"]],
      ["Count the birds", ["A", "C"]],
      ["Everything else", ["D"]],
    ],
  );
  assert.deepEqual(
    byGoal(["a"]).map(({ label }) => label),
    ["Count the birds", "Quiet"],
  );

  const asked = (asking) =>
    summaryGoals(railEntries(listing(asking)), {}, byNeed(asking), order);
  const drawn = (summary) =>
    summary.map(({ title, questions }) => [
      title,
      questions.map(({ pageTitle, left }) => (left ? `${pageTitle}, left` : pageTitle)),
    ]);
  assert.deepEqual(drawn(asked(["a", "b", "d"])), [
    ["Fix the feeders", ["B"]],
    ["Count the birds", ["A"]],
    ["Everything else", ["D"]],
  ]);
  // Those with nothing to decide come under every question, as the agent gave them.
  assert.deepEqual(drawn(asked(["d"])), [
    ["Everything else", ["D"]],
    ["Count the birds", []],
    ["Fix the feeders", []],
  ]);
  // Under the reader, one that leaves keeps its place, and those asked since come last,
  // each after those that came before it.
  const once = heldGoals(asked(["a", "b"]), asked(["b", "d"]));
  assert.deepEqual(drawn(heldGoals(once, asked(["c", "d"]))), [
    ["Fix the feeders", ["B, left"]],
    ["Count the birds", ["A, left"]],
    ["Just asked", ["D", "C"]],
  ]);
});

test("an answer given in the summary stands until the list has it, and no longer", () => {
  const question = (key, left = false) => ({ key, left });
  const list = (...questions) => [{ id: "g", title: "G", says: null, questions }];
  const pressed = { boat: { choice: "late", heard: false } };
  // The list hasn't caught up yet, though another page's news has arrived.
  assert.deepEqual(stillGiven(pressed, list(question("boat"))), pressed);
  const heard = { boat: { choice: "late", heard: true } };
  assert.deepEqual(stillGiven(pressed, list(question("boat", true))), heard);
  assert.deepEqual(stillGiven(heard, list()), {});
  // Asked again, it has nothing picked.
  assert.deepEqual(stillGiven(heard, list(question("boat"))), {});

  const back = { boat: { choice: null, heard: false } };
  assert.equal(stillGiven(back, list(question("boat", true))).boat.choice, null);
  assert.deepEqual(stillGiven(back, list(question("boat"))), {});
});

const OPTIONS = {
  group: "attention",
  search: "",
  parked: {},
  requests: [],
  heldRequests: null,
  railOrder: {},
  agentOrder: {},
  goals: [],
  finishedOpen: true,
  quietOpen: false,
  strandedOpen: false,
  parkedOpen: false,
  sessions: [],
  agent: null,
  sessionsOpen: false,
  ending: [],
  ended: [],
  endedOpen: false,
};

function sections(pages, railOrder, order = {}, search = "") {
  return buildRailSections(railEntries(pages, {}, order), {
    ...OPTIONS,
    search,
    railOrder,
    agentOrder: order,
  });
}

const keys = (section) => section.entries.map((entry) => entry.key);

test("j and k go on from where an answered page's row stood", () => {
  const listed = (asking) =>
    normalizePages(
      ["a", "b", "c", "d"].map((page_key) =>
        livePage({ page_key, questions: asking.includes(page_key) ? [QUESTION] : [] }),
      ),
      BASE,
    );
  const entered = ["a", "b", "c", "d"];
  // While `b` still asks, they step through the rows as they stand.
  assert.deepEqual(steppingOrder(listed(["b", "c"]), "b", entered), [
    "b",
    "c",
    "a",
    "d",
  ]);
  // Once it doesn't, through them with `b` where it stood, below `a`, though its row is
  // now elsewhere or in a folded band.
  assert.deepEqual(steppingOrder(listed(["a", "c"]), "b", entered), [
    "a",
    "b",
    "c",
    "d",
  ]);
  const folded = listed(["a", "c"]).filter(({ rank }) => rank === 2);
  assert.deepEqual(steppingOrder(folded, "b", entered), ["a", "b", "c"]);
  // With nothing above it left, it stands first, before pages listed since.
  assert.deepEqual(steppingOrder(listed(["d"]), "b", ["b"]), ["b", "d", "a", "c"]);
  assert.deepEqual(steppingOrder(listed([]), "b", null), entered);
});

test("a session left with only messages to read moves to Unread, whatever its rank", () => {
  const news = [{ id: "t1", title: "T", last_unread: "m1" }];
  const listed = (questions) =>
    normalizePages(
      [
        livePage({
          page_key: "top",
          questions,
          threads: { unread: 1 },
          unread_threads: news,
        }),
        livePage({
          page_key: "works",
          questions: [QUESTION],
          activity: { state: "running" },
        }),
        livePage({
          page_key: "awaiting_user",
          activity: { step: AT_DIALOG },
        }),
        livePage({ page_key: "silent", activity: { state: "stalled" } }),
      ],
      BASE,
    );
  const ranked = agentOrder({
    goals: [],
    order: ["top", "works", "awaiting_user", "silent"].map((key) => ({
      session: key,
      title: key,
      why: key,
      waiting: { questions: [], unread: [] },
    })),
  });
  const asking = listed([QUESTION]);
  const before = syncRailOrder(railEntries(asking), {}, {}, 0);
  assert.deepEqual(keys(sections(asking, before.order, ranked)[0]), [
    "top",
    "works",
    "awaiting_user",
    "silent",
  ]);
  const answered = listed([]);
  const after = syncRailOrder(railEntries(answered), {}, before.order, before.seq);
  assert.deepEqual(
    sections(answered, after.order, ranked).map((s) => [s.id, keys(s)]),
    [
      ["needs_attention", ["works", "awaiting_user", "silent"]],
      ["unread", ["top"]],
    ],
  );
});

test("the agent's rank orders rows within each group, with rows it left out last", () => {
  const pages = normalizePages(
    ["a", "b", "c", "d"].map((key) =>
      livePage({
        page_key: key,
        title: key,
        questions: [QUESTION],
        activity: key === "d" ? { state: "running" } : {},
      }),
    ),
    BASE,
  );
  const waiting = { questions: ["w:1"], unread: [] };
  const order = agentOrder({
    goals: [],
    order: ["d", "c", "a", "c"].map((key) => ({
      session: key,
      title: key,
      why: key,
      waiting,
    })),
  });
  // A repeated row keeps its first place.
  assert.equal(order.c.rank, 1);
  const { order: railOrder } = syncRailOrder(railEntries(pages), {}, {}, 0);
  // `d` ranks first, and stands first though its agent is at work.
  assert.deepEqual(keys(sections(pages, railOrder, order)[0]), ["d", "c", "a", "b"]);
});

test("a session marked finished stands under Finished only while it has nothing in hand", () => {
  const order = agentOrder({
    goals: [],
    order: ["a", "b", "c"].map((session) => ({
      session,
      title: session,
      why: "your pick, merged",
      finished: session !== "c",
      turn: "turn-1",
      waiting: { questions: [], unread: [] },
    })),
  });
  const listed = (b) =>
    normalizePages(
      [
        livePage({ page_key: "a" }),
        livePage({ page_key: "b", ...b }),
        livePage({ page_key: "c" }),
      ],
      BASE,
    );
  const drawn = (pages, slots) =>
    sections(pages, slots, order).map((s) => [s.id, keys(s), s.open]);
  const idle = listed({});
  const first = syncRailOrder(railEntries(idle, {}, order), {}, {}, 0);
  assert.deepEqual(drawn(idle, first.order), [
    ["finished", ["a", "b"], true],
    ["quiet", ["c"], false],
  ]);
  assert.deepEqual(
    railEntries(idle, {}, order).map((entry) => finishedAs(entry, order)),
    ["your pick, merged", "your pick, merged", null],
  );

  // `b` takes up more work: it can't be ended from its row, though the row keeps its
  // place until the reader leaves the sidebar.
  const busy = listed({ turn: "turn-2", activity: { state: "running" } });
  const entries = railEntries(busy, {}, order);
  const b = entries.find(({ key }) => key === "b");
  assert.equal(finishedAs(b, order), null);
  const held = syncRailOrder(entries, {}, first.order, first.seq, true);
  assert.deepEqual(drawn(busy, held.order)[0], ["finished", ["a", "b"], true]);
  const released = syncRailOrder(entries, {}, held.order, held.seq);
  assert.deepEqual(drawn(busy, released.order), [
    ["working", ["b"], true],
    ["finished", ["a"], true],
    ["quiet", ["c"], false],
  ]);

  // Once it stops, the agent hasn't judged what that turn left.
  const stopped = listed({ turn: "turn-2" });
  const settled = syncRailOrder(railEntries(stopped, {}, order), {}, released.order, 9);
  assert.deepEqual(drawn(stopped, settled.order), [
    ["finished", ["a"], true],
    ["quiet", ["b", "c"], false],
  ]);
});

test("work in hand is marked as the harness shows it: at work, a command running, or idle", () => {
  const ended = "2027-01-02T09:00:00Z";
  const entry = (activity, over = {}, order = {}) =>
    railEntries(
      normalizePages([livePage({ page_key: "a", activity, ...over })], BASE),
      {},
      order,
    )[0];
  const drawn = ({ standing, band }) => [standing.mark, standing.idle, band];
  const inHand = { state: "running", detail: "Waiting on CI" };
  assert.deepEqual(drawn(entry({ ...inHand, turn_ended: null })), [
    "running",
    undefined,
    "working",
  ]);
  const idle = entry({ ...inHand, turn_ended: ended });
  assert.deepEqual(drawn(idle), ["idle", "Idle", "idle"]);
  const { lead, text } = rowSubtitle(idle, "attention");
  assert.deepEqual([lead, text, idle.standing.ts], ["Idle", "Waiting on CI", ended]);
  const runs = entry({ ...inHand, turn_ended: ended, command: true });
  assert.deepEqual(drawn(runs), ["command", "Command running", "working"]);
  assert.equal(rowSubtitle(runs, "attention").lead, undefined);

  // A command runs on after a turn that left nothing in hand, and keeps the session out of
  // Quiet, unless its agent marked it finished.
  const left = { turn_ended: ended, command: true };
  assert.deepEqual(drawn(entry(left)), ["command", undefined, "working"]);
  assert.equal(rowSubtitle(entry(left), "attention").text, "Command running");
  const order = agentOrder({
    goals: [],
    order: [
      {
        session: "a",
        title: "A",
        why: "merged",
        finished: true,
        turn: "turn-1",
        waiting: { questions: [], unread: [] },
      },
    ],
  });
  assert.equal(entry(left, {}, order).band, "finished");
});

test("a session at rest shows what its agent left, until it takes another turn", () => {
  const order = agentOrder({
    goals: [],
    order: ["rests", "stopped", "works", "asks"].map((session) => ({
      session,
      title: session,
      why: "pushed, not merged",
      turn: "turn-1",
      waiting: { questions: [], unread: [] },
    })),
  });
  const inHand = { state: "running", detail: "Cutting the film" };
  const ended = { turn_ended: "2027-01-02T09:00:00Z" };
  const reasons = (turn) =>
    railEntries(
      normalizePages(
        [
          livePage({ page_key: "rests", turn }),
          livePage({ page_key: "stopped", turn, activity: { ...inHand, ...ended } }),
          livePage({
            page_key: "works",
            turn,
            activity: { ...inHand, turn_ended: null },
          }),
          livePage({ page_key: "asks", turn, questions: [QUESTION] }),
        ],
        BASE,
      ),
      {},
      order,
    ).flatMap((entry) => {
      const reason = restReason(entry, order);
      return reason ? [[entry.key, reason]] : [];
    });
  assert.deepEqual(Object.fromEntries(reasons("turn-1")), {
    rests: "pushed, not merged",
    stopped: "pushed, not merged",
  });
  assert.deepEqual(reasons("turn-2"), []);
});

test("the sessions idle with work in hand stand before those at work, apart or in their goal", () => {
  const inHand = { state: "running", detail: "Cutting the film" };
  const page = (page_key, turn_ended) =>
    livePage({ page_key, title: page_key, activity: { ...inHand, turn_ended } });
  const entries = entriesOf([
    page("works", null),
    page("idles", "2027-01-02T09:00:00Z"),
  ]);
  const shown = (options) =>
    buildRailSections(entries, { ...OPTIONS, ...options }).map((section) => [
      section.label,
      sectionRows(section).map(({ title }) => title),
    ]);
  assert.deepEqual(shown(), [
    ["Idle", ["idles"]],
    ["Running", ["works"]],
  ]);
  assert.deepEqual(shown({ group: "goal", goals: goalsByNeed(entries, {}, [], {}) }), [
    ["Everything else", ["idles", "works"]],
  ]);
});

test("a press on a row ends what the row showed, and what was found since stands on it", () => {
  const asks = [
    { asked: "2027-01-02T10:00:00Z", found: "r1", seen: [] },
    { asked: "2027-01-02T10:05:00Z", found: "r2", seen: ["Not pushed"] },
  ];
  const state = (...asks) => ({
    end: {
      units: Object.fromEntries(
        asks.map(({ found, asked, seen }) => [
          found,
          {
            detail: {
              asked,
              ends: [{ page_key: "p", session: "s", title: "P", seen }],
            },
          },
        ]),
      ),
    },
  });
  const line = "Not ended: not pushed";
  const data = { answers: { "r1/p": { line, failed: false } } };
  const lines = (state, holding) =>
    fleetRequests(state, data, {}, holding).map((request) => request.line);
  assert.deepEqual(lines(state(asks[0]), ["s"]), [line]);
  assert.deepEqual(lines(state(...asks), ["s"]), [null]);
  // The session went another way.
  assert.deepEqual(lines(state(asks[0]), []), []);
});

test("one press ends the finished sessions that would leave nothing, and each can come back", () => {
  const entries = entriesOf(
    ["landed", "unpushed", "unreadable", "asked", "unlisted"].map((page_key) =>
      livePage({ page_key }),
    ),
  );
  const listed = (session, states, unreadable = false) => ({
    harness: "claude-code",
    session,
    unreadable,
    changes: states.map((state) => ({ state })),
  });
  const running = [
    listed("landed", ["landed", "unchanged"]),
    listed("unpushed", ["landed", "unpushed"]),
    listed("unreadable", [], true),
    listed("asked", []),
  ];
  const ends = ["asked", "gone"].map((page_key) => ({
    page_key,
    session: page_key,
    title: page_key,
  }));
  const state = {
    end: { units: { r1: { detail: { asked: "2027-01-02T10:00:00Z", ends } } } },
  };
  const data = {
    answers: { "r1/gone": { failed: false, session: "gone", folder: "/work" } },
  };
  const requests = fleetRequests(state, data, {});
  assert.deepEqual(
    clearToEnd(entries, running, requests).map(({ key }) => key),
    ["landed"],
  );

  const offered = (requests, holding = []) =>
    endedSessions(state, data, requests, holding).map(({ id, reopening }) => [
      id,
      reopening,
    ]);
  assert.deepEqual(offered(requests), [["r1/gone", false]]);
  const reopen = {
    units: {
      r2: {
        detail: {
          asked: "2027-01-02T10:01:00Z",
          ended: "r1/gone",
          page_key: "gone",
          title: "gone",
        },
      },
    },
  };
  assert.deepEqual(offered(fleetRequests({ ...state, reopen }, data, {})), [
    ["r1/gone", true],
  ]);
  assert.deepEqual(offered(requests, ["gone"]), []);
});

test("a session that leaves the listing keeps a row in its place, with nothing to act on", () => {
  const pages = ["asks", "done", "next"].map((page_key) =>
    livePage({ page_key, questions: page_key === "asks" ? [QUESTION] : [] }),
  );
  const order = agentOrder({
    goals: [],
    order: ["asks", "done", "next"].map((session) => ({
      session,
      title: session,
      why: "merged",
      finished: session !== "asks",
      turn: "turn-1",
      waiting: { questions: [], unread: [] },
    })),
  });
  const held = railEntries(normalizePages(pages, BASE), {}, order);
  const slots = syncRailOrder(held, {}, {}, 0);
  const entries = withGone(
    railEntries(normalizePages([pages[2]], BASE), {}, order),
    held,
  );
  const railOrder = syncRailOrder(entries, {}, slots.order, slots.seq, true).order;
  const built = (finishedOpen) =>
    buildRailSections(entries, {
      ...OPTIONS,
      railOrder,
      agentOrder: order,
      finishedOpen,
    });
  const drawn = (finishedOpen) =>
    built(finishedOpen).map((s) => [s.id, s.drawn.map(({ key }) => key)]);
  assert.deepEqual(drawn(true), [
    ["needs_attention", ["asks"]],
    ["finished", ["done", "next"]],
  ]);
  // A folded band stays folded over it.
  assert.deepEqual(drawn(false)[1], ["finished", []]);

  const shown = (key) => entries.find((entry) => entry.key === key);
  assert.equal(shown("done").session, null);
  assert.equal(rowSubtitle(shown("done"), "attention", "merged").text, "Gone");
  const [asks] = withGone([], held, [{ session: "asks", reopening: false }]);
  assert.equal(asks.standing.text, "Ended");
  assert.equal(finishedAs(shown("done"), order), null);
  assert.equal(finishedAs(shown("next"), order), "merged");
  assert.deepEqual(shown("asks").pages[0].questions, []);
  assert.deepEqual(
    visiblePagesInSections(built(true)).map(({ page_key }) => page_key),
    ["next"],
  );
});

test("a new row places at once; another move waits while the move is held", () => {
  const asks = (key) =>
    livePage({ page_key: key, title: key.toUpperCase(), questions: [QUESTION] });
  const first = normalizePages(
    [asks("a"), livePage({ page_key: "b", title: "B" })],
    BASE,
  );
  const s1 = syncRailOrder(railEntries(first), {}, {}, 0);
  assert.equal(s1.order.a.band, "needs_attention");
  assert.equal(s1.order.b.band, "quiet");

  // `a` is answered, `b` asks, and `c` arrives asking, while the reader is in the sidebar.
  const next = normalizePages(
    [livePage({ page_key: "a", title: "Page one" }), asks("b"), asks("c")],
    BASE,
  );
  const entries = railEntries(next);
  const held = syncRailOrder(entries, {}, s1.order, s1.seq, true);
  assert.deepEqual(held.order.a, s1.order.a);
  assert.deepEqual(held.order.b, s1.order.b);
  assert.equal(held.order.c.band, "needs_attention");
  const heldSections = sections(next, held.order);
  assert.deepEqual(
    heldSections.map((s) => [s.id, keys(s), s.fold?.count]),
    [
      ["needs_attention", ["a", "c"], undefined],
      ["quiet", ["b"], 0],
    ],
  );
  // Quiet is folded, and still draws `b`, which has come to need the user.
  assert.deepEqual(railRows(heldSections), ["a", "c", "b"]);
  // A filter shows the rows it matches where they stand.
  assert.deepEqual(
    sections(next, held.order, {}, "page one").map((s) => [s.id, keys(s)]),
    [["needs_attention", ["a"]]],
  );

  // `a` is held above its band, which its row draws muted; `b` waits below its own.
  const row = (key) => entries.find((entry) => entry.key === key);
  assert.equal(isHeld(row("a"), held.order), true);
  assert.equal(isHeld(row("b"), held.order), false);

  // Once the reader leaves, both moves apply; a moved row joins its group's end.
  const released = syncRailOrder(entries, {}, held.order, held.seq);
  assert.equal(released.order.a.band, "quiet");
  assert.equal(isHeld(row("a"), released.order), false);
  assert.deepEqual(
    sections(next, released.order).map((s) => [s.id, keys(s)]),
    [
      ["needs_attention", ["c", "b"]],
      ["quiet", ["a"]],
    ],
  );
  assert.deepEqual(railRows(sections(next, released.order)), ["c", "b"]);
});

test("what waits on the user changes with a question or a new message, not a reading", () => {
  for (const { name, before, after, changed } of WAITING_CASES) {
    assert.equal(
      waitingChanged(before ?? undefined, after ?? undefined),
      changed,
      name,
    );
  }
});

test("a row shows the agent's reason until what waits on the user there changes", () => {
  const [page] = normalizePages(
    [
      livePage({
        questions: [QUESTION],
        unread_threads: [{ id: "t1", title: "T", last_unread: "m1" }],
        activity: { state: "running", detail: "running pytest" },
      }),
    ],
    BASE,
  );
  const read = page.waiting;
  const order = agentOrder({
    goals: [],
    order: [
      {
        session: page.page_key,
        title: page.title,
        why: "Unblocks the push",
        waiting: read,
      },
    ],
  });
  assert.equal(agentReason(page.page_key, order, read), "Unblocks the push");
  // Reading the thread keeps the reason; a new question hides it.
  assert.equal(
    agentReason(page.page_key, order, { ...read, unread: [] }),
    "Unblocks the push",
  );
  assert.equal(
    agentReason(page.page_key, order, { ...read, questions: ["w:1", "w:2"] }),
    null,
  );
  // With nothing waiting, no reason, and no reason for a row the agent didn't rank.
  assert.equal(agentReason(page.page_key, order, { questions: [], unread: [] }), null);
  assert.equal(agentReason("other", order, read), null);

  // The reason stands in for a running agent's status line, not for a terminal question.
  const [entry] = railEntries([page]);
  assert.deepEqual(rowSubtitle(entry, "attention", "Unblocks the push"), {
    text: "Unblocks the push",
    voice: "agent",
    tone: "default",
    dated: false,
  });
  const [terminal] = entriesOf([livePage({ activity: { step: AT_DIALOG } })]);
  assert.equal(rowSubtitle(terminal, "attention", "Unblocks the push").tone, "danger");
});

test("what waits is named by its first question, or else its first unread thread", () => {
  const unread = [{ id: "t1", title: "Which tide table?", last_unread: "m1" }];
  const [asking, reading] = normalizePages(
    [
      livePage({ page_key: "a", unread_threads: unread }),
      livePage({
        page_key: "b",
        questions: [
          { id: "w:1", kind: "widget", title: "", target: "w1", thread: null },
          {
            id: "w:2",
            kind: "widget",
            title: "Pick a port",
            target: "w2",
            thread: null,
          },
        ],
      }),
    ],
    BASE,
  );
  assert.equal(waitingTitle([reading, asking]), "Pick a port");
  assert.equal(waitingTitle([reading]), "Which tide table?");
  assert.equal(waitingTitle(normalizePages([livePage()], BASE)), null);
});

test("standing words are the panel's, a silence dated by the page's live age", () => {
  const standing = (activity) => pageWorkStatus(livePage({ activity }));
  const said = ({ mark, text, dated }) => [mark, text, dated];
  assert.deepEqual(said(standing({ state: "stalled", reason: "quiet" })), [
    "stalled",
    "Claude went quiet",
    true,
  ]);
  assert.deepEqual(said(standing({ state: "stalled", reason: "stopped" })), [
    "stalled",
    "Stopped",
    true,
  ]);
  assert.deepEqual(
    said(
      standing({
        presence: "away",
        state: "stalled",
        reason: "undelivered",
        intervention: "nudge",
      }),
    ),
    ["stalled", "Won't wake Claude — ask in Claude", false],
  );
  assert.equal(standing({ state: "stalled", ts: null }).dated, false);
  // With nothing in hand there, a page has no standing, and its session's is the words.
  assert.equal(standing({ state: "waiting" }), null);

  // The row keeps the age beside a dated silence, and in its corner otherwise.
  const [quiet, located] = entriesOf([
    livePage({ page_key: "q", activity: { state: "stalled", reason: "quiet" } }),
    livePage({ page_key: "l", session_cwd: null, agent: "" }),
  ]);
  assert.equal(rowSubtitle(quiet, "attention").dated, true);
  assert.deepEqual(rowSubtitle(located, "attention"), {
    text: "Idle",
    voice: "leaf",
    tone: "default",
    dated: false,
  });
});

test("a row draws its title heavier where something on the page waits on the user", () => {
  const attention = (overrides) =>
    needsAttention(normalizePages([livePage(overrides)], BASE)[0]);
  assert.equal(attention({}), false);
  assert.equal(attention({ activity: { state: "running", detail: "busy" } }), false);
  assert.equal(attention({ activity: { state: "stalled" } }), true);
  assert.equal(attention({ threads: { unread: 1 } }), true);
  assert.equal(
    attention({
      questions: [{ id: "w:1", kind: "widget", title: "Q", target: "w", thread: null }],
    }),
    true,
  );
});

const parkedAt = (...entries) =>
  Object.fromEntries(entries.map((entry) => [entry.key, entry.parkSignature]));

test("park parks a whole session until any of its pages changes", () => {
  const two = (ts) => [
    livePage({ page_key: "p1", claim_session: "s" }),
    livePage({ page_key: "p2", claim_session: "s", activity: { ts } }),
  ];
  const [session] = entriesOf(two("2026-12-16T20:00:00Z"));
  const parked = parkedAt(session);
  assert.equal(isParked(session, parked), true);
  assert.deepEqual([...parkedPages([session], parked)], ["p1", "p2"]);

  // A step that starts or ends under the agent's own line moves nothing the row says.
  const drafting = (step) =>
    entriesOf([
      livePage({ activity: { state: "running", detail: "Drafting", step } }),
    ])[0];
  assert.equal(isParked(drafting(null), parkedAt(drafting(AT_WORK))), true);

  const [changed] = entriesOf(two("2026-12-16T20:05:00Z"));
  assert.equal(isParked(changed, parked), false);
});

test("an unread thread that holds a question waits on the user, and one that doesn't is news", () => {
  const asks = livePage({
    questions: [
      { id: "m:1", kind: "message", title: "Reply", target: null, thread: "t1" },
    ],
    threads: { unread: 2 },
    unread_threads: [
      { id: "t1", title: "Reply", last_unread: "m1" },
      { id: "t2", title: "FYI", last_unread: "m2" },
    ],
  });
  assert.deepEqual(
    dedupedUnreadThreads(asks).map((t) => t.id),
    ["t2"],
  );
  // Its question stands in a thread the user has read.
  const tells = livePage({
    questions: asks.questions,
    threads: { unread: 1 },
    unread_threads: [{ id: "t2", title: "FYI", last_unread: "m2" }],
  });
  assert.deepEqual(unreadIn(tells), { count: 1, userTurn: false });
  assert.deepEqual(unreadIn(tells, asks), { count: 3, userTurn: true });
});

test("priorityCounters shows >_ beside Questions, counts alike while running, and skips unread", () => {
  const questions = [
    { id: "w:1", kind: "widget", title: "Pick", target: "w1", thread: null },
  ];
  const unread = {
    threads: { unread: 1 },
    unread_threads: [{ id: "t1", title: "FYI", last_unread: "m1" }],
  };
  const entry = (overrides) => entriesOf([livePage(overrides)])[0];
  const counters = (overrides) => {
    const one = entry(overrides);
    return priorityCounters(one.pages, one);
  };

  // Terminal wait shows >_ beside the Questions count, never replacing it.
  assert.deepEqual(
    counters({
      ...unread,
      questions,
      activity: { step: AT_DIALOG },
    }),
    [
      { kind: "awaiting_user", text: ">_", title: "Waiting for you in Claude" },
      { kind: "questions", text: "1", title: "1 question" },
    ],
  );
  assert.deepEqual(
    counters({
      ...unread,
      activity: { step: AT_DIALOG },
    }),
    [{ kind: "awaiting_user", text: ">_", title: "Waiting for you in Claude" }],
  );
  // The count only counts, and a running page's tooltip says the word for its ring.
  const running = { ...unread, questions, activity: { state: "running" } };
  for (const overrides of [{ ...unread, questions }, running])
    assert.deepEqual(counters(overrides), [
      { kind: "questions", text: "1", title: "1 question" },
    ]);
  const one = entry(running);
  assert.match(rowTooltipDetail(one.pages[0], one), /Working · 1 question · 1 unread$/);
  assert.equal(entryPlaceParts(one).at(-1), "Working");
  // An unclaimed page offers no count.
  assert.deepEqual(
    counters({ ...unread, questions, activity: { presence: "gone" } }),
    [],
  );
  // Answering the last question leaves no badge, rather than one counting unread.
  assert.deepEqual(counters(unread), []);
});

test("intervention changes unpark a parked page and stalled nudges need attention", () => {
  const [nudge] = entriesOf([
    livePage({
      page_key: "nudge",
      title: "Nudge",
      activity: {
        presence: "away",
        state: "stalled",
        reason: "quiet",
        intervention: "nudge",
      },
    }),
  ]);
  assert.equal(nudge.band, "needs_attention");

  const [running] = entriesOf([
    livePage({ page_key: "p1", activity: { state: "running" } }),
  ]);
  const parked = parkedAt(running);
  const [terminal] = entriesOf([
    livePage({
      page_key: "p1",
      activity: { step: AT_DIALOG },
    }),
  ]);
  assert.equal(isParked(terminal, parked), false);
});

test("the collapsed bar counts questions and terminal waits, never an unclaimed page's", () => {
  const ask = (id) => ({ id, kind: "widget", title: id, target: id, thread: null });
  const pages = normalizePages(
    [
      livePage({ page_key: "live", questions: [ask("w:1"), ask("w:2")] }),
      livePage({
        page_key: "term",
        activity: { step: AT_DIALOG },
      }),
      livePage({
        page_key: "gone",
        activity: { presence: "gone" },
        questions: [ask("w:3")],
      }),
    ],
    BASE,
  );
  const entries = railEntries(pages);
  assert.equal(sweepStops(entries, {}).length, 3);
  const entry = (key) => entries.find((each) => each.key === key);
  const parked = parkedAt(entry("live"), entry("term"));
  assert.equal(sweepStops(entries, parked).length, 0);
});

test("a Sweep stops at each terminal wait and question on unparked live pages", () => {
  const ask = (id, extra = {}) => ({
    id,
    kind: "widget",
    title: `Ask ${id}`,
    target: id,
    thread: null,
    ...extra,
  });
  const pages = normalizePages(
    [
      livePage({ page_key: "a", title: "A", questions: [ask("a1"), ask("a2")] }),
      livePage({
        page_key: "t",
        title: "T",
        activity: { step: AT_DIALOG },
        questions: [ask("t1", { kind: "message", target: null, thread: "th" })],
      }),
      livePage({ page_key: "p", title: "P", questions: [ask("p1")] }),
      livePage({
        page_key: "g",
        title: "G",
        activity: { presence: "gone" },
        questions: [ask("g1")],
      }),
    ],
    BASE,
  );
  const entries = railEntries(pages);
  const entry = (key) => entries.find((each) => each.key === key);
  const parked = parkedAt(entry("p"));
  const stops = sweepStops(entries, parked);
  assert.deepEqual(
    stops.map((stop) => [stop.pageKey, stop.item, stop.target, stop.thread]),
    [
      ["t", null, null, null],
      ["t", "t1", null, "th"],
      ["a", "a1", "a1", null],
      ["a", "a2", "a2", null],
    ],
  );
  assert.equal(stops[0].label, "Waiting for you in Claude");

  // A stop has left the queue once its question leaves Questions, or its terminal
  // stops waiting.
  const later = entriesOf([
    livePage({ page_key: "a", title: "A", questions: [ask("a2")] }),
    livePage({ page_key: "t", title: "T", questions: [] }),
  ]);
  const left = (among) =>
    stops.map((stop) =>
      sweepStopLeft(
        stop,
        among.find(({ pages: held }) => held[0].page_key === stop.pageKey),
      ),
    );
  assert.deepEqual(left(later), [true, true, true, false]);

  // A page off the list, as while its server restarts, leaves no stop.
  assert.deepEqual(left([]), [false, false, false, false]);

  // Stepping passes over the stops of a page parked since the Sweep began, and finds
  // none once every stop's page is parked.
  const parkedA = { ...parked, ...parkedAt(entry("a")) };
  const hiddenA = parkedPages(entries, parkedA);
  assert.equal(nextSweepStop(stops, 1, 1, hiddenA), 0);
  assert.equal(nextSweepStop(stops, 0, -1, hiddenA), 1);
  const parkedAll = { ...parkedA, ...parkedAt(entry("t")) };
  assert.equal(nextSweepStop(stops, 0, 1, parkedPages(entries, parkedAll)), null);

  // An unclaimed page's question is no stop, even with nothing else waiting.
  assert.deepEqual(sweepStops([entry("g")], {}), []);
});

test("parking the shown page shows the next one that needs attention", () => {
  const ask = { id: "w", kind: "widget", title: "Q", target: "w", thread: null };
  const pages = normalizePages(
    [
      livePage({ page_key: "a", title: "A", questions: [ask] }),
      livePage({ page_key: "b", title: "B", questions: [ask] }),
      livePage({ page_key: "r", title: "R", activity: { state: "running" } }),
      livePage({ page_key: "q", title: "Q" }),
    ],
    BASE,
  );
  const entries = railEntries(pages);
  const entry = (key) => entries.find((each) => each.key === key);
  const parked = parkedAt(entry("b"));
  // After B comes R (running) and Q (quiet), then A, wrapping: A needs attention.
  assert.equal(pageAfterPark(entries, parked, "b")?.page_key, "a");
  const parkedA = { ...parked, ...parkedAt(entry("a")) };
  assert.equal(pageAfterPark(entries, parkedA, "b")?.page_key, "r");
});

test("a launch's row and its thread take one title from its prompt", () => {
  const unit = (prompt) => ({ action: "verb", detail: { prompt }, value: null });
  const prompts = {
    rule: "---\nFix the flake",
    image: "  ![Attached image](/media/x.png)\nFix the flake",
    indented: "   Fix the flake\nMore detail",
    unicode: "日本語の説明を直す",
    empty: "  \n",
  };
  const units = Object.fromEntries(
    Object.entries(prompts).map(([id, prompt]) => [id, unit(prompt)]),
  );
  const rows = fleetRequests({ launch: { units } }, null, {});
  for (const [id, prompt] of Object.entries(prompts)) {
    const row = rows.find((each) => each.id === id);
    assert.equal(requestTitle({ id, verb: "launch", detail: { prompt } }), row?.title);
  }
  assert.deepEqual(
    Object.keys(prompts).map((id) => rows.find((each) => each.id === id)?.title),
    [
      "Fix the flake",
      "Fix the flake",
      "Fix the flake",
      "日本語の説明を直す",
      "New session",
    ],
  );
});

test("a request stands from its press until it is settled, and a launch until its session's page", () => {
  const at = (hour) => `2026-12-20T${hour}:00:00Z`;
  const unit = (detail) => ({ action: "verb", detail, value: null, undoable: true });
  const image = "![Attached image](/media/x.png)";
  const state = {
    launch: {
      units: {
        r1: unit({ prompt: `${image}\n\nFix the flake`, asked: at(10) }),
        r2: unit({ prompt: "Reword the docs", asked: at(11) }),
        r3: unit({ prompt: "Port the importer", asked: at(12) }),
        r4: unit({ prompt: image, asked: at(14) }),
        r6: unit({ prompt: "Retry the upload", asked: at(9) }),
      },
    },
    end: {
      units: {
        r5: unit({
          ends: [{ title: "Old survey", page_key: "o", session: "old" }],
          asked: at(13),
        }),
      },
    },
  };
  const answer = (thread, line, failed = false) => ({ thread, line, failed });
  const data = {
    answers: {
      r1: answer("t1", "Couldn’t start: not trusted", true),
      r2: { line: "Codex is starting on this", failed: false, session: "docs" },
      r3: { failed: false, session: "importer" },
      r6: answer("t6", "Couldn’t start: not trusted", true),
    },
  };
  const thread = (over) => ({
    resolved: false,
    userTurn: false,
    unread: false,
    ...over,
  });
  const threads = {
    t1: thread({ userTurn: true, unread: true }),
    t6: thread({ resolved: true }),
  };
  const running = ["docs", "importer"].map((session) => ({
    harness: "codex",
    session,
    name: "",
    cwd: null,
  }));
  const requests = fleetRequests(state, data, threads);
  assert.deepEqual(
    requests.map(({ title, line, thread: opens }) => [title, line, opens]),
    [
      ["New session", null, null],
      ["End Old survey", null, null],
      ["Reword the docs", "Codex is starting on this", null],
      ["Fix the flake", "Couldn’t start: not trusted", "t1"],
    ],
  );

  // A launch that started a session stands for it until the session holds a page Fleet
  // lists. Until then the foot lists the session too, where the user can ask it for one.
  const started = (holding) =>
    fleetRequests(state, data, threads, holding)
      .filter(({ session }) => session !== null)
      .map(({ session }) => session);
  assert.deepEqual([started(["importer"]), started(["docs"])], [["docs"], []]);
  const foot = buildRailSections([], { ...OPTIONS, requests, sessions: running });
  assert.deepEqual(
    foot.at(-1).sessions.map(({ session }) => session),
    ["docs", "importer"],
  );

  const pages = normalizePages(
    [
      livePage({ page_key: "p", title: "Importer", threads: { open: 1, unread: 1 } }),
      livePage({ page_key: "q", title: "Codex port" }),
    ],
    BASE,
  );
  const drawn = (options) =>
    buildRailSections(railEntries(pages), { ...OPTIONS, requests, ...options });
  const sections = (options) =>
    drawn(options).map((section) => [
      section.label,
      section.fold?.count,
      [...section.requests, ...section.entries].map(({ title }) => title),
    ]);
  // The end of a session has no row of its own, since that session's row says it.
  const asked = ["New session", "Reword the docs"];
  const rest = [
    ["Unread", undefined, ["Importer"]],
    ["Quiet", 1, ["Codex port"]],
  ];
  assert.deepEqual(sections(), [
    ["New", undefined, asked],
    ["Needs attention", undefined, ["Fix the flake"]],
    ...rest,
  ]);
  // While the reader is in the sidebar, a request stays where they last saw it, and a
  // launch they make then stays where it was drawn.
  assert.deepEqual(sections({ heldRequests: {} }), [
    ["New", undefined, [...asked, "Fix the flake"]],
    ...rest,
  ]);
  // Once its answer needs the user, it has one, as they leave the sidebar.
  data.answers["r5/o"] = answer("t5", "End it? Unpushed commits");
  threads.t5 = thread({ userTurn: true });
  const waiting = { requests: fleetRequests(state, data, threads) };
  assert.deepEqual(sections(waiting)[1], [
    "Needs attention",
    undefined,
    ["End Old survey", "Fix the flake"],
  ]);
  assert.deepEqual(sections({ ...waiting, heldRequests: { r1: true } })[1], [
    "Needs attention",
    undefined,
    ["Fix the flake"],
  ]);
  assert.deepEqual(sections({ group: "repo" }).slice(0, 2), [
    ["New", undefined, asked],
    ["Requests", undefined, ["Fix the flake"]],
  ]);
  // The filter reads a request's words, and what opens from the rows is what stands in
  // them: an answered request, then the pages a band shows.
  assert.deepEqual(sections({ search: "codex" }), [
    ["New", undefined, ["Reword the docs"]],
    ["Quiet", 1, ["Codex port"]],
  ]);
  assert.deepEqual(railRows(drawn({ search: "codex" })), ["q"]);
  assert.deepEqual(railRows(drawn()), ["r1", "p"]);
});

test("a session New session started leads the list until the user has opened a page of it", () => {
  const launch = (session, hour) => [
    `r-${session}`,
    { detail: { prompt: session, asked: `2027-01-01T${hour}:00:00Z` } },
  ];
  const state = {
    launch: { units: Object.fromEntries([launch("first", 10), launch("second", 11)]) },
  };
  const answers = Object.fromEntries(
    ["first", "second"].map((session) => [`r-${session}`, { failed: false, session }]),
  );
  const launches = launchedSessions(state, { answers });
  const page = (title, over = {}) =>
    livePage({ page_key: title, title, claim_session: title, ...over });
  const asks = [
    {
      id: "q",
      kind: "widget",
      title: "Which?",
      target: "q",
      thread: null,
      offer: null,
    },
  ];
  const entries = (...opened) =>
    railEntries(
      normalizePages(
        [
          page("waiting", { questions: asks }),
          page("first", { opened: opened.includes("first") }),
          page("second", { opened: opened.includes("second"), questions: asks }),
          // One the user started elsewhere stands where it would, seen or not.
          page("elsewhere", { opened: false, questions: asks }),
        ],
        BASE,
      ),
      launches,
    );
  const shown = (listed, options) =>
    buildRailSections(listed, { ...OPTIONS, ...options }).map((section) => [
      section.label,
      sectionRows(section).map(({ title }) => title),
    ]);
  const attention = (...titles) => ["Needs attention", ["elsewhere", ...titles]];
  assert.deepEqual(shown(entries()), [
    ["New", ["second", "first"]],
    attention("waiting"),
  ]);
  for (const group of ["goal", "repo"])
    assert.deepEqual(shown(entries(), { group })[0], ["New", ["second", "first"]]);

  // Each page takes its request's place, whichever session has its page first.
  const starting = {
    answers: {
      "r-first": { line: "Codex is starting on this", failed: false, session: "first" },
    },
  };
  const second = entries().filter(({ key }) => key === "second");
  const requests = fleetRequests(state, starting, {}, ["second"]).filter(
    ({ id }) => id === "r-first",
  );
  assert.deepEqual(shown(second, { requests }), [["New", ["second", "first"]]]);
  // The keys step through the pages as they stand.
  const keys = visiblePagesInSections(buildRailSections(entries(), OPTIONS));
  assert.deepEqual(
    keys.slice(0, 2).map(({ title }) => title),
    ["second", "first"],
  );

  // Opening one moves it once the reader has left the sidebar, and no other row until then.
  const before = syncRailOrder(entries(), {}, {}, 0);
  const sync = (held) =>
    syncRailOrder(entries("second"), {}, before.order, before.seq, held).order;
  const held = { railOrder: sync(true) };
  assert.deepEqual(shown(entries("second"), held), shown(entries()));
  assert.deepEqual(shown(entries("second"), { railOrder: sync(false) }), [
    ["New", ["first"]],
    attention("waiting", "second"),
  ]);
});

test("the address names the shown page by its key's start", () => {
  const pages = normalizePages(
    [
      livePage({ page_key: "0123456789abcdef0123", title: "One" }),
      livePage({ page_key: "fedcba9876543210fedc", title: "Two" }),
    ],
    BASE,
  );
  assert.equal(pageId("fedcba9876543210fedc"), "fedcba987654");
  assert.equal(addressedPage(pages, "fedcba987654")?.title, "Two");
  assert.equal(addressedPage(pages, "000000000000"), null);
  assert.equal(addressedPage(pages, null), null);
});
