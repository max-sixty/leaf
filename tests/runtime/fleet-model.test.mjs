/* `<lf-fleet>` pure data rules (`packages/fleet/widgets/model.js`): host rewriting and
 * zero-reload deep links, standing words and band classification, the rail's order
 * (sessions idle until the user answers first, then the agent's rank) under the one
 * move rule and a filter, whether what waits on the user in a row changed and the reason
 * a row shows, park-until-changed signature matching and the page shown after a park,
 * the counts of what waits on the user, a Sweep's stops, the rows of what the user asked
 * of Fleet's agent, and the page the address names. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  addressedPage,
  agentOrder,
  agentReason,
  buildPageTargetUrl,
  buildRailSections,
  dedupedUnreadThreads,
  describeStanding,
  fleetRequests,
  isHeld,
  isParked,
  needsAttention,
  nextSweepStop,
  normalizePages,
  onMeTotal,
  pageAfterPark,
  pageId,
  parseRepoWorktree,
  priorityCounter,
  rowSubtitle,
  sweepStopAnswered,
  sweepStops,
  syncRailOrder,
  toggleParked,
  waitingChanged,
  railRows,
} from "../../packages/fleet/widgets/model.js";

const WAITING_CASES = JSON.parse(
  readFileSync(new URL("../fixtures/fleet-waiting.json", import.meta.url), "utf8"),
).cases;

const BASE = { protocol: "http:", hostname: "leaf.maxroos.com" };

function livePage(overrides = {}) {
  const { activity, threads, ...rest } = overrides;
  return {
    page_key: "p1",
    url: "http://127.0.0.1:41001/?t=secret",
    title: "Page one",
    claim_session: "session-one",
    session_cwd: "/Users/max/workspace/leaf.feature",
    agent: "Claude",
    on_user_items: [],
    unread_threads: [],
    ...rest,
    activity: {
      presence: "here",
      state: "idle",
      reason: null,
      intervention: null,
      detail: "",
      observed: "",
      observed_kind: null,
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
        on_user_items: [
          { id: "w:1", kind: "widget", title: "Pick", target: "w1", thread: null },
        ],
      }),
      livePage({
        page_key: "term",
        title: "Terminal",
        activity: { state: "running", intervention: "terminal" },
      }),
      livePage({
        page_key: "run",
        title: "Running",
        activity: { state: "running", detail: "running pytest" },
      }),
    ],
    BASE,
  );

  // `presence: "here"` (rank 7) sorts ahead of exited stranded pages (rank 8),
  // while `buildRailSections` places the `stranded` band ahead of `quiet`.
  assert.deepEqual(
    pages.map((p) => [p.page_key, p.band]),
    [
      ["term", "needs_attention"],
      ["run", "working"],
      ["quiet", "quiet"],
      ["stranded", "stranded"],
    ],
  );
  const sections = buildRailSections(pages, {
    group: "attention",
    search: "",
    parked: {},
    requests: [],
    heldRequests: null,
    railOrder: {},
    agentOrder: {},
    quietOpen: false,
    strandedOpen: false,
    parkedOpen: false,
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
  assert.equal(describeStanding(pages[0]).mark, "terminal");
  assert.equal(describeStanding(pages[1]).text, "running pytest");
  assert.equal(rowSubtitle(pages[1], "attention").voice, "agent");
});

const QUESTION = { id: "w:1", kind: "widget", title: "Q", target: "w", thread: null };

function sections(pages, railOrder, order = {}, search = "") {
  return buildRailSections(pages, {
    group: "attention",
    search,
    parked: {},
    requests: [],
    heldRequests: null,
    railOrder,
    agentOrder: order,
    quietOpen: false,
    strandedOpen: false,
    parkedOpen: false,
  });
}

test("Needs attention puts sessions idle until the user answers above working ones", () => {
  const pages = normalizePages(
    [
      livePage({
        page_key: "working-asks",
        title: "A",
        on_user_items: [QUESTION],
        activity: { state: "running" },
      }),
      livePage({
        page_key: "waiting-asks",
        title: "A2",
        on_user_items: [QUESTION],
        activity: { state: "waiting" },
      }),
      livePage({
        page_key: "unread",
        title: "B",
        threads: { unread: 1 },
        unread_threads: [{ id: "t1", title: "T", last_unread: "m1" }],
      }),
      livePage({
        page_key: "idle-asks",
        title: "C",
        on_user_items: [QUESTION],
        activity: { state: "idle" },
      }),
      livePage({ page_key: "run", title: "D", activity: { state: "running" } }),
      // A question in the terminal holds the session as an On Me question does.
      livePage({
        page_key: "terminal",
        title: "E",
        activity: { state: "running", intervention: "terminal" },
      }),
    ],
    BASE,
  );
  const { order } = syncRailOrder(pages, {}, {}, 0);
  assert.deepEqual(
    sections(pages, order).map((s) => [s.id, s.pages.map((p) => p.page_key)]),
    [
      [
        "needs_attention",
        ["terminal", "idle-asks", "working-asks", "waiting-asks", "unread"],
      ],
      ["working", ["run"]],
    ],
  );
});

test("the agent's rank orders rows within each group, with rows it left out last", () => {
  const pages = normalizePages(
    ["a", "b", "c", "d"].map((key) =>
      livePage({
        page_key: key,
        title: key,
        on_user_items: [QUESTION],
        activity: key === "d" ? { state: "running" } : {},
      }),
    ),
    BASE,
  );
  const waiting = { on_user: ["w:1"], unread: [] };
  const order = agentOrder({
    order: ["d", "c", "a", "c"].map((key) => ({
      page_key: key,
      title: key,
      why: key,
      waiting,
    })),
  });
  // A repeated row keeps its first place.
  assert.equal(order.c.rank, 1);
  const { order: railOrder } = syncRailOrder(pages, {}, {}, 0);
  // `d` ranks first, but its agent is working, so it follows the idle sessions.
  assert.deepEqual(
    sections(pages, railOrder, order)[0].pages.map((p) => p.page_key),
    ["c", "a", "b", "d"],
  );
});

test("a new row places at once; another move waits while the move is held", () => {
  const asks = (key) =>
    livePage({ page_key: key, title: key.toUpperCase(), on_user_items: [QUESTION] });
  const first = normalizePages(
    [asks("a"), livePage({ page_key: "b", title: "B" })],
    BASE,
  );
  const s1 = syncRailOrder(first, {}, {}, 0);
  assert.equal(s1.order.a.band, "needs_attention");
  assert.equal(s1.order.b.band, "quiet");

  // `a` is answered, `b` asks, and `c` arrives asking, while the reader is in the sidebar.
  const next = normalizePages(
    [livePage({ page_key: "a", title: "Page one" }), asks("b"), asks("c")],
    BASE,
  );
  const held = syncRailOrder(next, {}, s1.order, s1.seq, true);
  assert.deepEqual(held.order.a, s1.order.a);
  assert.deepEqual(held.order.b, s1.order.b);
  assert.equal(held.order.c.band, "needs_attention");
  const heldSections = sections(next, held.order);
  assert.deepEqual(
    heldSections.map((s) => [s.id, s.pages.map((p) => p.page_key), s.count]),
    [
      ["needs_attention", ["a", "c"], 1],
      ["quiet", ["b"], 0],
    ],
  );
  // A filter shows the rows it matches where they stand.
  assert.deepEqual(
    sections(next, held.order, {}, "page one").map((s) => [
      s.id,
      s.pages.map((p) => p.page_key),
    ]),
    [["needs_attention", ["a"]]],
  );

  // `a` is held above its band, which its row draws muted; `b` waits below its own.
  const row = (key) => next.find((page) => page.page_key === key);
  assert.equal(isHeld(row("a"), held.order), true);
  assert.equal(isHeld(row("b"), held.order), false);

  // Once the reader leaves, both moves apply; a moved row joins its group's end.
  const released = syncRailOrder(next, {}, held.order, held.seq);
  assert.equal(released.order.a.band, "quiet");
  assert.equal(isHeld(row("a"), released.order), false);
  assert.deepEqual(
    sections(next, released.order).map((s) => [s.id, s.pages.map((p) => p.page_key)]),
    [
      ["needs_attention", ["c", "b"]],
      ["quiet", ["a"]],
    ],
  );
});

test("waitingChanged answers the cases order.py answers too", () => {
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
        on_user_items: [QUESTION],
        unread_threads: [{ id: "t1", title: "T", last_unread: "m1" }],
        activity: { state: "running", detail: "running pytest" },
      }),
    ],
    BASE,
  );
  const read = page.waiting;
  const order = agentOrder({
    order: [
      {
        page_key: page.page_key,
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
    agentReason(page.page_key, order, { ...read, on_user: ["w:1", "w:2"] }),
    null,
  );
  // With nothing waiting, no reason, and no reason for a row the agent didn't rank.
  assert.equal(agentReason(page.page_key, order, { on_user: [], unread: [] }), null);
  assert.equal(agentReason("other", order, read), null);

  // The reason stands in for a running agent's status line, not for a terminal question.
  assert.deepEqual(rowSubtitle(page, "attention", "Unblocks the push"), {
    text: "Unblocks the push",
    voice: "agent",
    tone: "default",
    dated: false,
  });
  const [terminal] = normalizePages(
    [livePage({ activity: { state: "running", intervention: "terminal" } })],
    BASE,
  );
  assert.equal(rowSubtitle(terminal, "attention", "Unblocks the push").tone, "danger");
});

test("standing words are the panel's, a silence dated by the page's live age", () => {
  const standing = (activity) =>
    describeStanding(normalizePages([livePage({ activity })], BASE)[0]);
  assert.deepEqual(standing({ state: "stalled", reason: "quiet" }), {
    mark: "stalled",
    text: "Last checked in",
    dated: true,
  });
  assert.deepEqual(standing({ state: "stalled", reason: "stopped" }), {
    mark: "stalled",
    text: "Stopped",
    dated: true,
  });
  assert.equal(standing({ state: "stalled", ts: null }).dated, false);
  assert.equal(standing({ state: "idle" }).text, "Idle · 0 On Me");
  assert.equal(standing({ state: "waiting" }).text, "Idle · 0 On Me");

  // The row keeps the age beside a dated silence, and in its corner otherwise.
  const [quiet, located] = normalizePages(
    [
      livePage({ page_key: "q", activity: { state: "stalled", reason: "quiet" } }),
      livePage({ page_key: "l", session_cwd: null, agent: "" }),
    ],
    BASE,
  );
  assert.equal(rowSubtitle(quiet, "attention").dated, true);
  assert.deepEqual(rowSubtitle(located, "attention"), {
    text: "Idle · 0 On Me",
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
  assert.equal(
    attention({ activity: { state: "running", intervention: "terminal" } }),
    true,
  );
  assert.equal(attention({ activity: { state: "stalled" } }), true);
  assert.equal(attention({ threads: { unread: 1 } }), true);
  assert.equal(
    attention({
      on_user_items: [
        { id: "w:1", kind: "widget", title: "Q", target: "w", thread: null },
      ],
    }),
    true,
  );
});

test("park expires automatically when the page's signature changes", () => {
  const [p1] = normalizePages([livePage({ page_key: "p1" })], BASE);
  const toggled = toggleParked([p1], {}, p1);
  assert.equal(toggled.nowParked, true);
  assert.equal(isParked(p1, toggled.parked), true);

  const [p1Changed] = normalizePages(
    [
      livePage({
        page_key: "p1",
        activity: { ts: "2026-12-16T20:05:00Z" },
      }),
    ],
    BASE,
  );
  assert.equal(isParked(p1Changed, toggled.parked), false);
});

test("toggling a park keeps parks of offline pages and drops parks a live page outgrew", () => {
  const [a, b, c] = normalizePages(
    [
      livePage({ page_key: "a", title: "A" }),
      livePage({ page_key: "b", title: "B" }),
      livePage({ page_key: "c", title: "C" }),
    ],
    BASE,
  );
  let parked = toggleParked([a, b, c], {}, a).parked;
  parked = toggleParked([a, b, c], parked, b).parked;
  parked = toggleParked([a, b, c], parked, c).parked;

  const [cChanged] = normalizePages(
    [livePage({ page_key: "c", title: "C", activity: { ts: "2026-12-16T20:05:00Z" } })],
    BASE,
  );
  // B is offline while A unparks; C is live with a new standing.
  const toggled = toggleParked([a, cChanged], parked, a);
  assert.equal(toggled.nowParked, false);
  assert.equal(isParked(a, toggled.parked), false);
  assert.equal(isParked(b, toggled.parked), true);
  assert.equal("c" in toggled.parked, false);
});

test("dedupedUnreadThreads omits threads already surfaced in on_user_items", () => {
  const page = livePage({
    on_user_items: [
      { id: "m:1", kind: "message", title: "Reply", target: null, thread: "t1" },
    ],
    unread_threads: [
      { id: "t1", title: "Reply", last_unread: "m1" },
      { id: "t2", title: "FYI", last_unread: "m2" },
    ],
  });
  assert.deepEqual(
    dedupedUnreadThreads(page).map((t) => t.id),
    ["t2"],
  );
});

test("priorityCounter counts only what waits on the user, never unread threads", () => {
  const onMe = [
    { id: "w:1", kind: "widget", title: "Pick", target: "w1", thread: null },
  ];
  const unread = {
    threads: { unread: 1 },
    unread_threads: [{ id: "t1", title: "FYI", last_unread: "m1" }],
  };
  const counter = (overrides) =>
    priorityCounter(normalizePages([livePage(overrides)], BASE)[0]);

  assert.deepEqual(
    counter({
      ...unread,
      on_user_items: onMe,
      activity: { state: "running", intervention: "terminal" },
    }),
    { kind: "terminal", text: ">_", title: "Question waiting in the terminal" },
  );
  assert.deepEqual(counter({ ...unread, on_user_items: onMe }), {
    kind: "onme",
    text: "1",
    title: "1 On Me",
  });
  assert.equal(
    counter({ ...unread, on_user_items: onMe, activity: { presence: "gone" } }).kind,
    "stranded",
  );
  // Answering the last question leaves no number, rather than one counting unread.
  assert.equal(counter(unread), null);
});

test("intervention changes unpark a parked page and stalled nudges need attention", () => {
  const [nudge] = normalizePages(
    [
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
    ],
    BASE,
  );
  assert.equal(nudge.band, "needs_attention");

  const [running] = normalizePages(
    [livePage({ page_key: "p1", activity: { state: "running" } })],
    BASE,
  );
  const { parked } = toggleParked([running], {}, running);
  const [terminal] = normalizePages(
    [
      livePage({
        page_key: "p1",
        activity: { state: "running", intervention: "terminal" },
      }),
    ],
    BASE,
  );
  assert.equal(isParked(terminal, parked), false);
});

test("the collapsed bar counts live questions and terminal waits, else unheld ones", () => {
  const ask = (id) => ({ id, kind: "widget", title: id, target: id, thread: null });
  const pages = normalizePages(
    [
      livePage({ page_key: "live", on_user_items: [ask("w:1"), ask("w:2")] }),
      livePage({
        page_key: "term",
        activity: { state: "running", intervention: "terminal" },
      }),
      livePage({
        page_key: "gone",
        activity: { presence: "gone" },
        on_user_items: [ask("w:3")],
      }),
    ],
    BASE,
  );
  assert.deepEqual(onMeTotal(pages, {}), { count: 3, stranded: false });
  const live = pages.find((page) => page.page_key === "live");
  const term = pages.find((page) => page.page_key === "term");
  let parked = toggleParked(pages, {}, live).parked;
  parked = toggleParked(pages, parked, term).parked;
  assert.deepEqual(onMeTotal(pages, parked), { count: 1, stranded: true });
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
      livePage({ page_key: "a", title: "A", on_user_items: [ask("a1"), ask("a2")] }),
      livePage({
        page_key: "t",
        title: "T",
        activity: { state: "running", intervention: "terminal" },
        on_user_items: [ask("t1", { kind: "message", target: null, thread: "th" })],
      }),
      livePage({ page_key: "p", title: "P", on_user_items: [ask("p1")] }),
      livePage({
        page_key: "g",
        title: "G",
        activity: { presence: "gone" },
        on_user_items: [ask("g1")],
      }),
    ],
    BASE,
  );
  const parked = toggleParked(
    pages,
    {},
    pages.find((page) => page.page_key === "p"),
  ).parked;
  const stops = sweepStops(pages, parked);
  assert.deepEqual(
    stops.map((stop) => [stop.pageKey, stop.item, stop.target, stop.thread]),
    [
      ["t", null, null, null],
      ["t", "t1", null, "th"],
      ["a", "a1", "a1", null],
      ["a", "a2", "a2", null],
    ],
  );
  assert.equal(stops[0].label, "Question waiting in the terminal");

  // A stop is answered once its question leaves On Me, or its terminal stops waiting.
  const later = normalizePages(
    [
      livePage({ page_key: "a", title: "A", on_user_items: [ask("a2")] }),
      livePage({ page_key: "t", title: "T", on_user_items: [] }),
    ],
    BASE,
  );
  assert.deepEqual(
    stops.map((stop) => sweepStopAnswered(stop, later)),
    [true, true, true, false],
  );

  // A page off the list, as while its server restarts, answers nothing.
  assert.deepEqual(
    stops.map((stop) => sweepStopAnswered(stop, [])),
    [false, false, false, false],
  );

  // Stepping passes over the stops of a page parked since the Sweep began, and finds
  // none once every stop's page is parked.
  const parkedA = toggleParked(
    pages,
    parked,
    pages.find((page) => page.page_key === "a"),
  ).parked;
  assert.equal(nextSweepStop(stops, 1, 1, pages, parkedA), 0);
  assert.equal(nextSweepStop(stops, 0, -1, pages, parkedA), 1);
  const parkedAll = toggleParked(
    pages,
    parkedA,
    pages.find((page) => page.page_key === "t"),
  ).parked;
  assert.equal(nextSweepStop(stops, 0, 1, pages, parkedAll), null);

  // With nothing waiting on a live page, the unheld pages' questions are the stops.
  const unheld = sweepStops(
    pages.filter((page) => page.page_key === "g"),
    {},
  );
  assert.deepEqual(
    unheld.map((stop) => stop.item),
    ["g1"],
  );
});

test("parking the shown page shows the next one that needs attention", () => {
  const ask = { id: "w", kind: "widget", title: "Q", target: "w", thread: null };
  const pages = normalizePages(
    [
      livePage({ page_key: "a", title: "A", on_user_items: [ask] }),
      livePage({ page_key: "b", title: "B", on_user_items: [ask] }),
      livePage({ page_key: "r", title: "R", activity: { state: "running" } }),
      livePage({ page_key: "q", title: "Q" }),
    ],
    BASE,
  );
  const shown = pages.find((page) => page.page_key === "b");
  const parked = toggleParked(pages, {}, shown).parked;
  // After B comes R (running) and Q (quiet), then A, wrapping: A needs attention.
  assert.equal(pageAfterPark(pages, parked, "b")?.page_key, "a");
  const parkedA = toggleParked(pages, parked, pages[0]).parked;
  assert.equal(pageAfterPark(pages, parkedA, "b")?.page_key, "r");
});

test("a request stands from its press until the thread answering it is resolved", () => {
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
      },
    },
    end: {
      units: { r5: unit({ title: "Old survey", page_key: "o", asked: at(13) }) },
    },
  };
  const answer = (thread, line, failed = false) => ({ thread, line, failed });
  const data = {
    answers: {
      r1: answer("t1", "Couldn’t start: not trusted", true),
      r2: answer("t2", "Started · Codex in leaf"),
      r3: answer("t3", "Started · Claude Code in leaf"),
    },
  };
  const thread = (over) => ({ resolved: false, onUser: false, unread: false, ...over });
  const threads = {
    t1: thread({ onUser: true, unread: true }),
    t2: thread(),
    t3: thread({ resolved: true }),
  };
  const requests = fleetRequests(state, data, threads);
  assert.deepEqual(
    requests.map(({ title, line, thread: opens }) => [title, line, opens]),
    [
      ["New session", null, null],
      ["End Old survey", null, null],
      ["Reword the docs", "Started · Codex in leaf", "t2"],
      ["Fix the flake", "Couldn’t start: not trusted", "t1"],
    ],
  );

  const pages = normalizePages(
    [
      livePage({ page_key: "p", title: "Importer", threads: { open: 1, unread: 1 } }),
      livePage({ page_key: "q", title: "Codex port" }),
    ],
    BASE,
  );
  const drawn = (options) =>
    buildRailSections(pages, {
      group: "attention",
      search: "",
      parked: {},
      railOrder: {},
      agentOrder: {},
      requests,
      heldRequests: null,
      quietOpen: false,
      strandedOpen: false,
      parkedOpen: false,
      ...options,
    });
  const sections = (options) =>
    drawn(options).map((section) => [
      section.label,
      section.count,
      [...section.requests, ...section.pages].map(({ title }) => title),
    ]);
  const asked = ["New session", "End Old survey", "Reword the docs"];
  const quiet = ["Quiet", 1, ["Codex port"]];
  assert.deepEqual(sections(), [
    ["Requests", 3, asked],
    ["Needs attention", 2, ["Fix the flake", "Importer"]],
    quiet,
  ]);
  // While the reader is in the sidebar, a request stays where they last saw it, and a
  // launch they make then stays where it was drawn.
  assert.deepEqual(sections({ heldRequests: { r5: false } }), [
    ["Requests", 4, [...asked, "Fix the flake"]],
    ["Needs attention", 1, ["Importer"]],
    quiet,
  ]);
  // One about a listed page, which says it there, joins once they leave.
  assert.deepEqual(sections({ heldRequests: {} })[0], [
    "Requests",
    3,
    ["New session", "Reword the docs", "Fix the flake"],
  ]);
  assert.deepEqual(sections({ group: "repo" })[0], [
    "Requests",
    4,
    [...asked, "Fix the flake"],
  ]);
  // The filter reads a request's words, and what opens from the rows is what stands in
  // them: an answered request, then the pages a band shows.
  assert.deepEqual(sections({ search: "codex" }), [
    ["Requests", 1, ["Reword the docs"]],
    quiet,
  ]);
  assert.deepEqual(railRows(drawn({ search: "codex" })), ["r2", "q"]);
  assert.deepEqual(railRows(drawn()), ["r2", "r1", "p"]);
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
