/* What the floating panel's views draw and emit (panel/pages-list.ts, panel/menu-view.ts,
   panel/threads-list.ts, panel/queue-view.ts): All pages' self and neighbour rows, the
   menu's status block, seated/copy/group rows and search matches, Threads' drafts,
   open threads, folded resolved disclosure and empty/loading states, and On Me /
   On <agent>'s cards, plan steps, work lines, and summary view. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "@effect/ui/testing";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Effect, Html, Schema } from "/vendor/effect-ui.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import { MenuViewEvents, MenuViewProps, menuView } from "/runtime/panel/menu-view.js";
import { PagesListProps, pagesListView } from "/runtime/panel/pages-list.js";
import { ObserveFeedback } from "/runtime/panel/panel-helpers.js";
import {
  QueueViewEvents,
  QueueViewProps,
  queueView,
} from "/runtime/panel/queue-view.js";
import {
  ThreadsListEvents,
  ThreadsListProps,
  threadsListView,
} from "/runtime/panel/threads-list.js";
import { agePreview } from "/runtime/state/presence.js";
import { THREADS_OFFLINE } from "/runtime/records/thread/state.js";
import { WatchCopy } from "/runtime/transport/copy-control.js";

const identity = (event) => event;
const wrapView = (name, props, events, render) =>
  Html.component({
    name,
    props,
    model: Schema.Struct({}),
    message: events,
    events,
  }).make({
    init: () => ({}),
    update: ($, event) => $.emit(event),
    view: (h) => render(h, h.props, identity),
  });

const PagesList = Html.component({
  name: "PagesListTestHost",
  props: PagesListProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => pagesListView(h, h.props),
});
const MenuView = wrapView("MenuViewTestHost", MenuViewProps, MenuViewEvents, menuView);
const ThreadsList = wrapView(
  "ThreadsListTestHost",
  ThreadsListProps,
  ThreadsListEvents,
  threadsListView,
);
const QueueView = wrapView(
  "QueueViewTestHost",
  QueueViewProps,
  QueueViewEvents,
  queueView,
);

/** @template C @template T @param {C} component @param {object} props @param {(s: any) => T} steps */
const scene = (component, props, steps) =>
  Effect.gen(function* () {
    return steps(yield* HtmlScene.make(component, props));
  }).pipe(Effect.scoped, Effect.runSync);

// ---------- PagesList ----------

test("PagesList draws self row as non-link, neighbour rows as external links, and previews", () =>
  scene(
    PagesList,
    {
      rows: [
        {
          key: "self",
          self: true,
          href: null,
          title: "Design review",
          tone: "listening",
          parts: [{ text: "Ready", voice: "leaf" }],
          account: "Design review\n/repo/app\nReady",
          rest: "/repo/app",
        },
        {
          key: "other-1",
          self: false,
          href: "http://127.0.0.1:4123/",
          title: "Release notes",
          tone: "working",
          parts: [{ text: "Editing summary", voice: "agent" }],
          account: "Release notes\n/repo/docs\nEditing summary",
          rest: "/repo/docs",
        },
      ],
    },
    (s) => {
      const selfRow = s.get(
        Locator.and(Locator.tag("div"), Locator.attr("class", "lf-fp-page")),
      );
      assert.equal(Locator.textOf(selfRow), "Design reviewThis page/repo/app");
      assert.deepEqual(selfRow.props.lfPreview(), {
        name: "Design review\n/repo/app\nReady",
      });
      const link = s.get(Locator.attr("data-lf-key", "other-1"));
      assert.equal(link.tag, "a");
      assert.equal(link.attrs.href, "http://127.0.0.1:4123/");
      assert.equal(link.attrs.target, "_blank");
      assert.equal(link.attrs.rel, "noopener");
      assert.deepEqual(link.props.lfPreview(), {
        detail: ["Release notes\n/repo/docs\nEditing summary"],
      });
      s.expect(Locator.text("Editing summary")).toExist();
    },
  ));

test("PagesList shows an empty message when no pages are live", () =>
  scene(PagesList, { rows: [] }, (s) => {
    s.expect(Locator.text("No pages are live.")).toExist();
  }));

// ---------- MenuView ----------

test("MenuView renders root status with ObserveFeedback, seated controls, copy row, and groups", () =>
  scene(
    MenuView,
    {
      status: {
        summary: [
          {
            text: "Running checks",
            voice: "agent",
            source: { item: "u-1", event_id: "e-2" },
          },
        ],
        explain: [{ text: "1 queued", voice: "leaf" }],
        heldLines: { summary: 1, explain: 1 },
      },
      rows: [
        { kind: "errors", key: "errors", count: 2, unseen: true, disabled: false },
        {
          kind: "control",
          key: "versions",
          row: "versions",
          label: "Versions",
          value: "v3",
          shortcut: ["g", "V"],
          command: "navigation.panel.versions",
          urgent: false,
          disabled: false,
          opens: true,
        },
        {
          kind: "copy",
          key: "copy:path",
          row: "copy:path",
          label: "page path",
          copies: "/tmp/page",
          disabled: false,
          title: "/tmp/page",
        },
        {
          kind: "group",
          key: "group:navigate",
          name: "navigate",
          label: "Navigate",
          value: "",
          disabled: false,
        },
        { kind: "rule", key: "rule" },
        {
          kind: "control",
          key: "gone-row",
          row: "gone-row",
          label: "Gone action",
          value: "",
          shortcut: [],
          command: null,
          urgent: false,
          disabled: true,
          opens: false,
        },
      ],
      searchQuery: null,
      observeFeedback: null,
    },
    (s) => {
      const state = s.get(Locator.attr("class", "lf-fp-state"));
      assert.equal(state.attrs["data-lf-held-lines"], "");
      s.expectMount(
        ObserveFeedback({
          feedback: {
            input_id: "u-1",
            reply_id: "e-2",
            reply_kind: "work",
            presentation_kind: "status_words",
            surface: "panel",
          },
          observe: null,
        }),
      );
      s.expectMount(
        WatchCopy({
          value: "/tmp/page",
          success: "Page path copied",
          error: "Page path not copied · select it to copy",
        }),
      );
      const copyBtn = s.get(Locator.attr("data-lf-row", "copy:path"));
      assert.equal(copyBtn.attrs.disabled, undefined);
      assert.deepEqual(copyBtn.props.lfPreview(), { detail: ["/tmp/page"] });
      assert.equal(s.get(Locator.attr("data-lf-row", "gone-row")).attrs.disabled, "");

      s.click(Locator.attr("data-lf-row", "errors"));
      s.emitted({ _tag: "PressedErrors" });
      s.click(Locator.attr("data-lf-row", "versions"));
      s.emitted({ _tag: "PressedControl", key: "versions" });
      s.click(Locator.attr("data-lf-row", "group:navigate"));
      s.emitted({ _tag: "PressedGroup", name: "navigate" });
      s.mounted(WatchCopy, "copied");
      s.emitted({ _tag: "Copied" });
      s.mounted(WatchCopy, "error");
      s.emitted({ _tag: "CopyRefused" });
    },
  ));

test("MenuView renders search matches, empty match notice, and command search fallback", () => {
  scene(
    MenuView,
    {
      status: null,
      rows: [
        { kind: "thread", key: "thread:t-1", threadKey: "t-1", name: "Audit plan" },
        {
          kind: "version",
          key: "version:2",
          version: 2,
          current: false,
          active: false,
          name: "v2",
          note: "Tightened audit",
        },
      ],
      searchQuery: "audit",
      observeFeedback: null,
    },
    (s) => {
      s.expect(Locator.attr("class", "lf-fp-state")).toHaveCount(0);
      s.expect(Locator.text("No row, thread or version matches.")).toHaveCount(0);
      s.click(Locator.attr("data-lf-row", "thread:t-1"));
      s.emitted({ _tag: "PressedThread", key: "t-1" });
      s.click(HtmlLocator.role("button", { name: "v2Tightened auditVersion" }));
      s.emitted({
        _tag: "PressedVersion",
        version: 2,
        current: false,
        active: false,
      });
      s.click(HtmlLocator.role("button", { name: "Search commands for “audit”" }));
      s.emitted({ _tag: "PressedFindCommands", query: "audit" });
    },
  );
  scene(
    MenuView,
    {
      status: null,
      rows: [],
      searchQuery: "zzz",
      observeFeedback: null,
    },
    (s) => {
      s.expect(Locator.text("No row, thread or version matches.")).toExist();
      s.expect(
        HtmlLocator.role("button", { name: "Search commands for “zzz”" }),
      ).toExist();
    },
  );
});

test("MenuView renders a group subview without status block or search footer", () =>
  scene(
    MenuView,
    {
      status: null,
      rows: [
        {
          kind: "control",
          key: "leaves",
          row: "leaves",
          label: "All pages",
          value: "2",
          shortcut: ["g", "L"],
          command: "navigation.panel.leaves",
          urgent: false,
          disabled: false,
          opens: false,
        },
      ],
      searchQuery: null,
      observeFeedback: null,
    },
    (s) => {
      s.expect(Locator.attr("class", "lf-fp-state")).toHaveCount(0);
      s.expect(Locator.tag("hr")).toHaveCount(0);
      s.click(Locator.attr("data-lf-row", "leaves"));
      s.emitted({ _tag: "PressedControl", key: "leaves" });
    },
  ));

test("HoldMenuLines measures and emits HeldLines once when status becomes ready and stays silent once held", async (t) => {
  const box = document.createElement("div");
  document.body.append(box);
  const events = [];
  const view = mountChrome(MenuView, box, {
    onEmit: (event) => events.push(event),
  });
  t.after(() => {
    view.close();
    box.remove();
  });

  const makeProps = ({ ready, heldLines, summaryText = "Ready" }) => ({
    status: {
      summary: [{ text: summaryText, voice: "leaf" }],
      explain: [{ text: "1 queued", voice: "leaf" }],
      heldLines,
      ready,
    },
    rows: [],
    searchQuery: null,
    observeFeedback: null,
  });

  // Before the first real status arrives (`ready: false`), HoldMenuLines stays silent.
  view.draw(makeProps({ ready: false, heldLines: null, summaryText: "Connecting…" }));
  assert.deepEqual(events, []);

  // Stub computed line-height and box heights on the mounted summary/explain nodes.
  const summary = box.querySelector(".lf-fp-summary");
  const explain = box.querySelector(".lf-fp-explain");
  assert.ok(summary && explain);
  summary.style.lineHeight = "20px";
  explain.style.lineHeight = "20px";
  summary.getBoundingClientRect = () => ({ height: 40 });
  explain.getBoundingClientRect = () => ({ height: 20 });

  // Once the first real status arrives (`ready: true, heldLines: null`), HoldMenuLines
  // measures both parts and emits HeldLines once.
  await view.draw(makeProps({ ready: true, heldLines: null }));
  assert.deepEqual(events, [{ _tag: "HeldLines", summary: 2, explain: 1 }]);

  // Once heldLines is applied, later status updates emit no further HeldLines.
  await view.draw(
    makeProps({
      ready: true,
      heldLines: { summary: 2, explain: 1 },
      summaryText: "A much longer later status line",
    }),
  );
  assert.equal(events.length, 1);
  assert.equal(
    box.querySelector(".lf-fp-state")?.getAttribute("data-lf-held-lines"),
    "",
  );
  assert.equal(
    box.querySelector(".lf-fp-summary")?.style.getPropertyValue("--lines"),
    "2",
  );
  assert.equal(
    box.querySelector(".lf-fp-explain")?.style.getPropertyValue("--lines"),
    "1",
  );

  // Switching to search (`status: null`) and back to the root menu with `heldLines`
  // keeps the lock without re-emitting `HeldLines`.
  await view.draw({
    status: null,
    rows: [],
    searchQuery: "foo",
    observeFeedback: null,
  });
  await view.draw(makeProps({ ready: true, heldLines: { summary: 2, explain: 1 } }));
  assert.equal(events.length, 1);
});

test("HoldMenuLines emits immediately when the menu mounts with status already ready", (t) => {
  const box = document.createElement("div");
  document.body.append(box);
  const events = [];
  const view = mountChrome(MenuView, box, {
    onEmit: (event) => events.push(event),
  });
  t.after(() => {
    view.close();
    box.remove();
  });

  // Initial synchronous mount with ready=true and heldLines=null fires HoldMenuLines once.
  view.draw({
    status: {
      summary: [{ text: "Ready", voice: "leaf" }],
      explain: [],
      heldLines: null,
      ready: true,
    },
    rows: [],
    searchQuery: null,
    observeFeedback: null,
  });
  assert.deepEqual(events, [{ _tag: "HeldLines", summary: 0, explain: 0 }]);
});

// ---------- ThreadsList ----------

const threadRow = (key, overrides = {}) => ({
  key,
  heading: { pending: false, name: `Thread ${key}`, titled: true },
  unread: false,
  resolved: false,
  userTurn: false,
  status: null,
  resolvedAge: null,
  ...overrides,
});

test("ThreadsList renders drafts, open threads, and folded resolved disclosure", () => {
  const base = {
    drafts: [
      {
        key: "draft:c-1",
        context: "c-1",
        said: "Check the baseline",
        about: "Introduction",
        gone: false,
        kind: "Comment",
      },
      {
        key: "draft:r-1",
        context: "r-1",
        said: "Wait on this",
        about: "Thread gone",
        gone: true,
        kind: "Reply",
      },
    ],
    open: [
      threadRow("t-1", {
        unread: true,
        userTurn: true,
        status: { text: "Your turn", voice: "agent" },
      }),
      threadRow("t-2", {
        heading: { pending: true, name: "First words", titled: false },
      }),
    ],
    openCount: 2,
    resolved: [],
    hasResolved: true,
    resolvedCount: 1,
    resolvedOpen: false,
    searched: false,
    phase: "ready",
    callbacks: null,
  };
  const resolvedRows = [
    threadRow("t-3", {
      resolved: true,
      status: { text: "Resolved", voice: "leaf" },
      resolvedAge: { datetime: "2026-11-30T17:00:00.000Z", text: "5m" },
    }),
  ];

  scene(ThreadsList, base, (s) => {
    s.expect(Locator.text("Drafts")).toExist();
    s.expect(Locator.text("Open")).toExist();
    const t1 = s.get(Locator.attr("data-lf-key", "t-1"));
    assert.equal(t1.attrs["data-lf-unread"], "");
    assert.equal(t1.attrs["data-lf-turn"], "user");
    assert.equal(
      Locator.get(t1, Locator.attr("class", "lf-fp-news-mark lf-unread-dot")).attrs[
        "data-lf-turn"
      ],
      "user",
    );
    const t2 = s.get(Locator.attr("data-lf-key", "t-2"));
    assert.equal(
      Locator.get(t2, Locator.attr("class", "lf-fp-news-mark lf-unread-dot")).attrs[
        "data-lf-turn"
      ],
      undefined,
    );
    s.expect(Locator.text("Generating thread name…")).toExist();

    // Resolved is folded by default: heading stands even when folded rows are omitted.
    const toggle = s.get(Locator.attr("data-lf-band", ""));
    assert.equal(toggle.attrs["aria-expanded"], "false");
    s.expect(Locator.attr("data-lf-key", "t-3")).toHaveCount(0);

    s.click(Locator.attr("data-lf-key", "draft:c-1"));
    s.emitted({ _tag: "PressedDraft", context: "c-1" });
    s.click(Locator.attr("data-lf-key", "t-1"));
    s.emitted({ _tag: "PressedThread", key: "t-1" });
    s.click(Locator.attr("data-lf-band", ""));
    s.emitted({ _tag: "ToggledGroup", key: "resolved" });
  });

  // Unfolded resolved shows resolved rows with their PanelAge <time>.
  scene(ThreadsList, { ...base, resolved: resolvedRows, resolvedOpen: true }, (s) => {
    const toggle = s.get(Locator.attr("data-lf-band", ""));
    assert.equal(toggle.attrs["aria-expanded"], "true");
    const resolvedRow = s.get(Locator.attr("data-lf-key", "t-3"));
    assert.equal(resolvedRow.attrs["data-lf-resolved"], "");
    const time = s.get(Locator.tag("time"));
    assert.equal(time.attrs.datetime, "2026-11-30T17:00:00.000Z");
    assert.equal(time.props.lfPreview, agePreview);
    assert.equal(Locator.textOf(time), "5m");
  });
});

test("ThreadsList shows empty, no-match, loading, and offline states", () => {
  const empty = {
    drafts: [],
    open: [],
    openCount: 0,
    resolved: [],
    hasResolved: false,
    resolvedCount: 0,
    resolvedOpen: false,
    searched: false,
    phase: "ready",
    callbacks: null,
  };
  scene(ThreadsList, empty, (s) => {
    s.expect(Locator.text("No open threads. Comment below to start one.")).toExist();
  });
  scene(ThreadsList, { ...empty, searched: true }, (s) => {
    s.expect(Locator.text("Nothing matches.")).toExist();
  });
  scene(ThreadsList, { ...empty, phase: "loading" }, (s) => {
    s.expect(Locator.text("Loading current threads…")).toExist();
    s.expect(Locator.text("No open threads. Comment below to start one.")).toHaveCount(
      0,
    );
  });
  scene(ThreadsList, { ...empty, phase: "offline" }, (s) => {
    s.expect(Locator.text(`${THREADS_OFFLINE}.`)).toExist();
  });
});

// ---------- QueueView ----------

test("QueueView draws On Me cards with choices, answered undo/reply, outlets, and folded Done", () => {
  const choiceCard = {
    key: "ob-1",
    list: "you",
    card: true,
    opened: false,
    obligationId: "ob-1",
    walked: true,
    seatHeight: 140,
    where: "Design",
    kind: "",
    heading: { kind: "text", text: "Pick a caching strategy" },
    name: { kind: "text", text: "Pick a caching strategy" },
    title: "Pick a caching strategy",
    prompt: "Which layer should own invalidation?",
    message: null,
    carried: [{ kind: "outlet", threadKey: "t-carry", messageKey: "m-2" }],
    canShow: true,
    answered: false,
    answers: {
      kind: "choices",
      choices: [
        {
          key: "answer:1",
          label: "edge",
          chosen: false,
          commits: false,
          recommended: true,
          description: "Fastest reads",
        },
        {
          key: "commit:2",
          label: "done",
          chosen: false,
          commits: true,
          recommended: false,
          description: "Record picks",
        },
      ],
    },
    discussThreadKey: "t-1",
    end: { kind: "none" },
    runningLine: null,
    previewAt: null,
  };
  const answeredCard = {
    key: "ob-2",
    list: "done",
    card: true,
    opened: false,
    obligationId: "ob-2",
    walked: false,
    seatHeight: null,
    where: "",
    kind: "",
    heading: { kind: "thread", pending: false, name: "API shape" },
    name: { kind: "thread", pending: false, name: "API shape" },
    title: "API shape",
    prompt: "",
    message: { threadKey: "t-2", messageKey: "m-1" },
    carried: [],
    canShow: false,
    answered: true,
    answers: {
      kind: "answered",
      ending: [{ text: "Picked REST", voice: "leaf" }],
      canUndo: true,
      waitingThreadKey: "t-wait",
    },
    discussThreadKey: null,
    end: { kind: "none" },
    runningLine: null,
    previewAt: null,
  };
  scene(
    QueueView,
    {
      kind: "list",
      plans: [],
      empty: null,
      groups: [
        {
          key: "el:1",
          title: "Design",
          count: 1,
          folds: false,
          open: true,
          items: [choiceCard, answeredCard],
        },
        {
          key: "done:you",
          title: "Done",
          count: 3,
          folds: true,
          open: false,
          items: [],
        },
      ],
    },
    (s) => {
      const card1 = s.get(Locator.attr("data-lf-key", "ob-1"));
      assert.equal(card1.attrs["data-lf-card"], "");
      assert.equal(card1.attrs["data-lf-walked"], "");
      assert.equal(card1.attrs.style, "min-height: 140px");
      s.expect(Locator.attr("data-lf-carried", "")).toExist();
      s.expect(Locator.attr("data-lf-message", "m-1")).toExist();

      s.click(Locator.attr("data-lf-told", ""));
      s.emitted({
        _tag: "PressedChoice",
        key: "ob-1",
        choiceKey: "answer:1",
      });
      s.click(HtmlLocator.role("button", { name: "Done" }));
      s.emitted({
        _tag: "PressedChoice",
        key: "ob-1",
        choiceKey: "commit:2",
      });
      s.click(HtmlLocator.role("button", { name: "Discuss" }));
      s.emitted({ _tag: "PressedDiscuss", threadKey: "t-1" });
      s.click(HtmlLocator.role("button", { name: "Show" }));
      s.emitted({ _tag: "PressedShow", key: "ob-1" });
      s.click(HtmlLocator.role("button", { name: "Undo" }));
      s.emitted({ _tag: "PressedUndo", key: "ob-2" });
      s.click(HtmlLocator.role("button", { name: "Reply" }));
      s.emitted({ _tag: "PressedDiscuss", threadKey: "t-wait" });
      s.click(Locator.attr("data-lf-band", ""));
      s.emitted({ _tag: "ToggledGroup", key: "done:you" });
    },
  );
});

test("QueueView draws On <agent> plans, expandable work lines, and WorkSummary", () => {
  scene(
    QueueView,
    {
      kind: "list",
      plans: [
        {
          key: "goal:0",
          item: false,
          title: "Ship migration",
          done: 1,
          total: 2,
          steps: [
            {
              key: "goal:0.0",
              face: "running",
              word: "Under way",
              mark: "activity",
              title: "Port QueueView",
              onUser: false,
              runningAge: { datetime: "2026-11-30T17:00:00.000Z", text: "2m" },
              runningText: "Running runtime tests",
              detail: null,
              steps: [],
            },
            {
              key: "goal:0.1",
              face: "waiting",
              word: "Not started",
              mark: null,
              title: "Approve rollout",
              onUser: true,
              runningAge: null,
              runningText: null,
              detail: null,
              steps: [],
            },
          ],
        },
      ],
      empty: null,
      groups: [
        {
          key: "running",
          title: "Running",
          count: 1,
          folds: false,
          open: true,
          items: [
            {
              key: "todo-1",
              list: "agent",
              card: false,
              opened: true,
              obligationId: "todo-1",
              walked: false,
              seatHeight: null,
              where: "Intro",
              kind: "To-do",
              heading: { kind: "text", text: "Check benchmarks" },
              name: { kind: "text", text: "Check benchmarks" },
              title: "Check benchmarks",
              prompt: "Compare base and head",
              message: null,
              carried: [],
              canShow: true,
              answered: false,
              answers: { kind: "none" },
              discussThreadKey: null,
              end: {
                kind: "words",
                words: [{ text: "Working", voice: "leaf" }],
                age: { datetime: "2026-11-30T17:01:00.000Z", text: "1m" },
              },
              runningLine: { text: "Measuring threads 256", voice: "agent" },
              previewAt: "Mon, Nov 30, 9:01 AM PT",
            },
          ],
        },
      ],
    },
    (s) => {
      s.expect(Locator.text("Ship migration")).toExist();
      s.expect(Locator.text("1 of 2")).toExist();
      s.expect(Locator.text("Running runtime tests")).toExist();
      s.expect(Locator.text("Compare base and head")).toExist();

      s.click(HtmlLocator.role("button", { name: "On Me" }));
      s.emitted({ _tag: "PressedPlanOnMe" });
      s.click(Locator.attr("aria-expanded", "true"));
      s.emitted({ _tag: "ToggledItem", key: "todo-1" });
    },
  );

  scene(
    QueueView,
    {
      kind: "summary",
      summary: {
        inHandCount: 2,
        longest: { datetime: "2026-11-30T16:50:00.000Z", text: "15m" },
        owed: "1 up next",
        now: { text: "Running checks", voice: "agent" },
        progress: { done: 3, total: 5 },
        lastDone: {
          title: "Port MenuView",
          ended: { datetime: "2026-11-30T16:00:00.000Z", text: "1h ago" },
        },
      },
    },
    (s) => {
      s.expect(Locator.text("Working on 2, the longest for ")).toExist();
      s.expect(Locator.text("15m")).toExist();
      s.expect(Locator.text("Running checks")).toExist();
      s.expect(Locator.text("Plan: 3 of 5 steps.")).toExist();
      s.expect(Locator.text("Port MenuView")).toExist();
      s.expect(Locator.text("1h ago")).toExist();
    },
  );
});

test("QueueView preserves choice button identity by choice id and keeps Done connected when items arrive", async (t) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = mountChrome(QueueView, host);
  t.after(() => {
    root.close();
    host.remove();
  });

  // Start with empty notice + folded Done, then let an open question arrive:
  // the Done disclosure button stays the exact same connected DOM node.
  const doneGroup = {
    key: "done:you",
    title: "Done",
    count: 1,
    folds: true,
    open: false,
    items: [],
  };
  await root.draw({
    kind: "list",
    plans: [],
    empty: "Nothing waiting on you.",
    groups: [doneGroup],
  });
  const doneBefore = host.querySelector(".lf-fp-settled");
  const listBefore = host.querySelector(".lf-fp-on-list");
  assert.ok(doneBefore);
  assert.ok(listBefore);

  // Switching to another empty list keeps the .lf-fp-on-list container in place
  // instead of replacing an empty wrapper with an identical one.
  await root.draw({
    kind: "list",
    plans: [],
    empty: "Nothing waiting on Agent.",
    groups: [],
  });
  assert.equal(host.querySelector(".lf-fp-on-list"), listBefore);

  await root.draw({
    kind: "list",
    plans: [],
    empty: "Nothing waiting on you.",
    groups: [doneGroup],
  });
  const doneRestored = host.querySelector(".lf-fp-settled");
  assert.ok(doneRestored);

  const makeCard = (choices) => ({
    key: "ob-1",
    list: "you",
    card: true,
    opened: false,
    obligationId: "ob-1",
    walked: false,
    seatHeight: null,
    where: "",
    kind: "",
    heading: { kind: "text", text: "Pick options" },
    name: { kind: "text", text: "Pick options" },
    title: "Pick options",
    prompt: "",
    message: null,
    carried: [],
    canShow: false,
    answered: false,
    answers: { kind: "choices", choices },
    discussThreadKey: null,
    end: { kind: "none" },
    runningLine: null,
    previewAt: null,
  });

  await root.draw({
    kind: "list",
    plans: [],
    empty: null,
    groups: [
      {
        key: "el:1",
        title: "Design",
        count: 1,
        folds: false,
        open: true,
        items: [
          makeCard([
            {
              key: "answer:1",
              label: "A",
              chosen: false,
              commits: false,
              recommended: false,
              description: null,
            },
            {
              key: "answer:2",
              label: "B",
              chosen: false,
              commits: false,
              recommended: false,
              description: null,
            },
            {
              key: "commit:3",
              label: "Done",
              chosen: false,
              commits: true,
              recommended: false,
              description: null,
            },
          ]),
        ],
      },
      doneGroup,
    ],
  });
  assert.equal(host.querySelector(".lf-fp-settled"), doneRestored);

  const bButton = [...host.querySelectorAll(".lf-fp-answer")].find(
    (node) => node.textContent === "B",
  );
  const doneButtonBefore = host.querySelector(".lf-fp-commit");
  assert.ok(bButton);
  assert.ok(doneButtonBefore);

  // Removing option B must not reuse B's DOM button for Done.
  await root.draw({
    kind: "list",
    plans: [],
    empty: null,
    groups: [
      {
        key: "el:1",
        title: "Design",
        count: 1,
        folds: false,
        open: true,
        items: [
          makeCard([
            {
              key: "answer:1",
              label: "A",
              chosen: false,
              commits: false,
              recommended: false,
              description: null,
            },
            {
              key: "commit:3",
              label: "Done",
              chosen: false,
              commits: true,
              recommended: false,
              description: null,
            },
          ]),
        ],
      },
      doneGroup,
    ],
  });
  const doneButtonAfter = host.querySelector(".lf-fp-commit");
  assert.equal(doneButtonAfter, doneButtonBefore);
  assert.notEqual(doneButtonAfter, bButton);
});
