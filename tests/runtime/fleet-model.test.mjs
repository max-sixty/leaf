/* `<lf-fleet>` pure data rules (`packages/fleet/widgets/model.js`): host rewriting and
 * zero-reload deep links, standing and band classification, asymmetric FIFO rail order
 * (new arrivals and promotions append immediately; demotions wait for settle),
 * park-until-changed signature matching, and the row's count of what waits on the user. */

import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPageTargetUrl,
  buildRailSections,
  dedupedUnreadThreads,
  describeStanding,
  isParked,
  normalizePages,
  parseRepoWorktree,
  priorityCounter,
  rowSubtitle,
  settleRailDemotions,
  syncRailOrder,
  toggleParked,
} from "../../packages/fleet/widgets/model.js";

const BASE = { protocol: "http:", hostname: "leaf.maxroos.com" };

function livePage(overrides = {}) {
  const { activity, threads, ...rest } = overrides;
  return {
    page_key: "p1",
    url: "http://127.0.0.1:41001/?t=secret",
    title: "Page one",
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
    repo: "Persistent / unattached",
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
    railOrder: {},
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

test("asymmetric FIFO promotes immediately and holds demotions until settled", () => {
  const initial = normalizePages(
    [
      livePage({
        page_key: "a",
        title: "Alpha",
        on_user_items: [
          { id: "w:1", kind: "widget", title: "Q", target: "w", thread: null },
        ],
      }),
      livePage({ page_key: "b", title: "Beta", activity: { state: "running" } }),
    ],
    BASE,
  );
  const s1 = syncRailOrder(initial, {}, {}, 0);
  assert.equal(s1.order.a.band, "needs_attention");
  assert.equal(s1.order.b.band, "working");

  // `a` clears (demotes to quiet), `b` asks a question (promotes to needs_attention).
  const updated = normalizePages(
    [
      livePage({ page_key: "a", title: "Alpha" }),
      livePage({
        page_key: "b",
        title: "Beta",
        on_user_items: [
          { id: "w:2", kind: "widget", title: "Q2", target: "w2", thread: null },
        ],
      }),
    ],
    BASE,
  );
  const s2 = syncRailOrder(updated, {}, s1.order, s1.seq);
  assert.equal(s2.order.a.band, "needs_attention");
  assert.equal(s2.order.b.band, "needs_attention");
  assert.ok(s2.order.a.seq < s2.order.b.seq);

  // Header count reflects true band count (1), while both rows remain in the band.
  const sections = buildRailSections(updated, {
    group: "attention",
    search: "",
    parked: {},
    railOrder: s2.order,
    quietOpen: false,
    strandedOpen: false,
    parkedOpen: false,
  });
  assert.equal(sections[0].count, 1);
  assert.deepEqual(
    sections[0].pages.map((p) => p.page_key),
    ["a", "b"],
  );

  // Moving to `b` settles `a` down to quiet.
  const s3 = settleRailDemotions(updated, {}, s2.order, s2.seq, "b");
  assert.equal(s3.order.a.band, "quiet");
  assert.equal(s3.order.b.band, "needs_attention");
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
      { id: "t1", title: "Reply" },
      { id: "t2", title: "FYI" },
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
    unread_threads: [{ id: "t1", title: "FYI" }],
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

test("explicit interventions route nudge to needs_attention, reclaim to stranded, and unpark", () => {
  const [nudge, reclaim] = normalizePages(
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
      livePage({
        page_key: "reclaim",
        title: "Reclaim",
        activity: {
          presence: "gone",
          state: "waiting",
          intervention: "reclaim",
        },
      }),
    ],
    BASE,
  );
  assert.equal(nudge.band, "needs_attention");
  assert.equal(reclaim.band, "stranded");
  assert.equal(priorityCounter(reclaim), null);

  const [idle] = normalizePages(
    [livePage({ page_key: "p1", activity: { state: "running" } })],
    BASE,
  );
  const { parked } = toggleParked([idle], {}, idle);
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
