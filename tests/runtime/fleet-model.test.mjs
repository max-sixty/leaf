/* `<lf-fleet>` pure data rules (`packages/fleet/widgets/model.js`): host rewriting and
 * zero-reload deep links, standing words and band classification, asymmetric FIFO rail
 * order (new arrivals and promotions append immediately; demotions are held until
 * settled), park-until-changed signature matching and the page shown after a park, the
 * counts of what waits on the user, a Sweep's stops, and the page the address names. */

import assert from "node:assert/strict";
import test from "node:test";

import {
  addressedPage,
  buildPageTargetUrl,
  buildRailSections,
  dedupedUnreadThreads,
  describeStanding,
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
  settleRailDemotions,
  sweepStopAnswered,
  sweepStops,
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

  // `a` is held above its band, which its row draws muted, until a settle moves it.
  assert.equal(isHeld(updated[1], s2.order), true);
  assert.equal(isHeld(updated[0], s2.order), false);

  // Moving to `b` settles `a` down to quiet.
  const s3 = settleRailDemotions(updated, {}, s2.order, s2.seq, "b");
  assert.equal(s3.order.a.band, "quiet");
  assert.equal(s3.order.b.band, "needs_attention");
  assert.equal(isHeld(updated[1], s3.order), false);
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
  assert.equal(
    attention({
      activity: { presence: "gone", state: "waiting", intervention: "reclaim" },
    }),
    true,
  );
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
