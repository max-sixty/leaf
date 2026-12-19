/* `<lf-fleet>` pure data rules (`packages/fleet/widgets/model.js`): host rewriting and
 * zero-reload deep links, standing and band classification, the rail's order (sessions
 * idle until the user answers first, then the agent's rank) under the one move rule and
 * a filter, whether what waits on the user in a row changed and the reason a row shows,
 * park-until-changed signature matching, and the row's count of what waits on the user. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  agentOrder,
  agentReason,
  buildPageTargetUrl,
  buildRailSections,
  dedupedUnreadThreads,
  describeStanding,
  isParked,
  normalizePages,
  parseRepoWorktree,
  priorityCounter,
  rowSubtitle,
  syncRailOrder,
  toggleParked,
  waitingChanged,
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
    session_cwd: "/Users/max/workspace/leaf.feature",
    agent: "Claude",
    on_user_items: [],
    unread_threads: [],
    ...rest,
    activity: {
      presence: "here",
      state: "done",
      reason: null,
      next_actor: null,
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
        activity: { state: "running", reason: "terminal" },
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
        activity: { state: "running", next_actor: "agent" },
      }),
      livePage({
        page_key: "unread",
        title: "B",
        threads: { unread: 1 },
        unread_threads: [{ id: "t1", title: "T", first_unread: "m1" }],
      }),
      livePage({
        page_key: "idle-asks",
        title: "C",
        on_user_items: [QUESTION],
        activity: { next_actor: "user" },
      }),
      livePage({ page_key: "run", title: "D", activity: { state: "running" } }),
    ],
    BASE,
  );
  const { order } = syncRailOrder(pages, {}, {}, 0);
  assert.deepEqual(
    sections(pages, order).map((s) => [s.id, s.pages.map((p) => p.page_key)]),
    [
      ["needs_attention", ["idle-asks", "working-asks", "unread"]],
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
        activity: key === "d" ? { state: "running", next_actor: "agent" } : {},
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

  // Once the reader leaves, both moves apply; a moved row joins its group's end.
  const released = syncRailOrder(next, {}, held.order, held.seq);
  assert.equal(released.order.a.band, "quiet");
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
        unread_threads: [{ id: "t1", title: "T", first_unread: "m1" }],
        activity: { state: "running", detail: "running pytest", next_actor: "agent" },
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
    reason: true,
  });
  const [terminal] = normalizePages(
    [livePage({ activity: { state: "running", reason: "terminal" } })],
    BASE,
  );
  assert.equal(rowSubtitle(terminal, "attention", "Unblocks the push").tone, "danger");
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
      { id: "t1", title: "Reply", first_unread: "m1" },
      { id: "t2", title: "FYI", first_unread: "m2" },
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
    unread_threads: [{ id: "t1", title: "FYI", first_unread: "m1" }],
  };
  const counter = (overrides) =>
    priorityCounter(normalizePages([livePage(overrides)], BASE)[0]);

  assert.deepEqual(
    counter({ ...unread, on_user_items: onMe, activity: { reason: "terminal" } }),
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
