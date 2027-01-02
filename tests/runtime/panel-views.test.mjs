/* What the floating panel's views draw and emit (panel/menu-view.ts,
   panel/threads-list.ts, panel/work-list-view.ts): the menu's status block,
   seated/copy/group rows and search matches, Threads' drafts, open threads, folded
   resolved disclosure and empty/loading states, and the lines of Questions and Tasks. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator } from "effect/ui/testing";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Effect, Html, Schema } from "/vendor/effect-ui.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { mountChrome } from "./chrome-root.mjs";
import { playTest } from "./effect-test.mjs";
import { HoldMenuLines, MenuStatus, menuView } from "/runtime/panel/menu-view.js";
import { PanelEvents } from "/runtime/panel/panel-events.js";
import { workListView, WalkedCard } from "/runtime/panel/work-list-view.js";
import { MeasureParts } from "/runtime/records/thread/message-part.js";
import { threadsListView } from "/runtime/panel/threads-list.js";
import { Exposure } from "/runtime/records/thread/read.js";
import { THREADS_OFFLINE } from "/runtime/records/thread/state.js";
import {
  findCommands,
  menuControl,
  menuOf,
  menuRule,
  questionLine,
  workLine,
  workListOf,
} from "./panel-fixtures.mjs";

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
    view: (h) => render(h, h.props),
  });

const anyProps = Schema.Record(Schema.String, Schema.Unknown);
const MenuView = wrapView("MenuViewTestHost", anyProps, PanelEvents, menuView);
const ThreadsList = wrapView(
  "ThreadsListTestHost",
  anyProps,
  PanelEvents,
  threadsListView,
);
const WorkListView = wrapView(
  "WorkListViewTestHost",
  anyProps,
  PanelEvents,
  workListView,
);

/** @template C @template T @param {C} component @param {object} props @param {(s: any) => T} steps */
const scene = (component, props, steps) =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(component, props);
    return steps(s);
  }).pipe(Effect.scoped, Effect.runSync);

// ---------- MenuView ----------

const rootStatus = {
  tone: "working",
  speaker: "Claude",
  age: "2m ago",
  summary: [
    {
      text: "Running checks",
      voice: "agent",
      source: { item: "u-1", event_id: "e-2" },
    },
  ],
  explain: [{ text: "1 queued", voice: "leaf" }],
};

test("The menu's head signs, dates and observes the agent's status words", () =>
  scene(MenuStatus, rootStatus, (s) => {
    s.expect(Locator.text("Running checks")).toExist();
    s.expect(Locator.text("Claude")).toExist();
    s.expect(Locator.text("2m ago")).toExist();
    s.expectMount(
      Exposure({
        items: [],
        feedback: {
          input_id: "u-1",
          reply_id: "e-2",
          reply_kind: "work",
          presentation_kind: "status_words",
          surface: "panel",
        },
      }),
    );
    s.expectMount(HoldMenuLines());
  }));

test("MenuView renders seated controls and groups", () =>
  scene(
    MenuView,
    menuOf(
      [
        {
          key: "errors",
          label: "Errors",
          value: "2",
          dot: true,
          press: { _tag: "PressedErrors" },
        },
        menuControl("versions", { label: "Versions", value: "v3", keys: ["g", "V"] }),
        menuRule,
        menuControl("gone-row", { label: "Gone action", disabled: true }),
      ],
      { status: rootStatus },
    ),
    (s) => {
      assert.equal(s.get(Locator.attr("data-lf-row", "gone-row")).attrs.disabled, "");

      s.click(Locator.attr("data-lf-row", "errors"));
      s.emitted({ _tag: "PressedErrors" });
      s.click(Locator.attr("data-lf-row", "versions"));
      s.emitted({ _tag: "PressedControl", key: "versions", binding: null });
    },
  ));

test("MenuView says where its search matches nothing", () =>
  scene(MenuView, menuOf([menuRule, findCommands("zzz")], { empty: true }), (s) => {
    s.expect(Locator.text("Nothing matches.")).toExist();
    s.click(HtmlLocator.role("button", { name: "Search commands for “zzz”" }));
    s.emitted({ _tag: "PressedFindCommands", query: "zzz" });
  }));

test("The menu's head keeps the lines its first status took while it stands, and a head drawn anew measures again", async (t) => {
  const box = document.createElement("div");
  document.body.append(box);
  const events = [];
  // Each part of the head stands at the height `heights` gives, in 20px lines.
  const heights = { summary: 40, explain: 20 };
  const part = (node) =>
    node.classList.contains("lf-fp-summary")
      ? "summary"
      : node.classList.contains("lf-fp-explain")
        ? "explain"
        : null;
  const computed = globalThis.getComputedStyle;
  t.mock.method(globalThis, "getComputedStyle", (node, ...rest) =>
    part(node) ? { lineHeight: "20px" } : computed(node, ...rest),
  );
  const rect = HTMLElement.prototype.getBoundingClientRect;
  t.mock.method(HTMLElement.prototype, "getBoundingClientRect", function () {
    const name = part(this);
    return name ? { height: heights[name] } : rect.call(this);
  });
  const lines = () =>
    ["summary", "explain"].map((name) =>
      box.querySelector(`.lf-fp-${name}`)?.style.getPropertyValue("--lines"),
    );
  const menu = (summary = "Ready", tone = "ready", age = "") => ({
    status: {
      tone,
      speaker: null,
      age,
      summary: [{ text: summary, voice: "leaf" }],
      explain: [{ text: "1 queued", voice: "leaf" }],
    },
    rows: [],
    empty: false,
  });

  const props = createStateAtom(menu());
  const view = mountChrome(MenuView, box, props.atom, {
    onEmit: (event) => events.push(event),
  });
  t.after(() => {
    view.close();
    props.dispose();
    box.remove();
  });

  // The status the head is drawn with sets the lines each part keeps.
  await view.committed();
  await view.committed();
  assert.equal(
    box.querySelector(".lf-fp-state")?.getAttribute("data-lf-held-lines"),
    "",
  );
  assert.deepEqual(lines(), ["2", "1"]);

  // A longer status re-wraps inside them.
  heights.summary = 60;
  props.set(menu("A much longer later status line"));
  await view.committed();
  await view.committed();
  assert.deepEqual(lines(), ["2", "1"]);

  // The menu's search draws no head, so the head back from it takes the lines its
  // status needs then.
  props.set({
    status: null,
    rows: [],
    empty: true,
  });
  await view.committed();
  assert.equal(box.querySelector(".lf-fp-state"), null);
  props.set(menu("A much longer later status line"));
  await view.committed();
  await view.committed();
  assert.deepEqual(lines(), ["3", "1"]);

  // Each step of the agent's work is drawn anew, so the sheen passes over it.
  const step = async (...status) => {
    props.set(menu(...status));
    await view.committed();
    return box.querySelector(".lf-fp-summary");
  };
  const first = await step("Running the tests", "working", "now");
  assert.equal(first.textContent, "Running the tests");
  assert.equal(await step("Running the tests", "working", "1m ago"), first);
  assert.notEqual(await step("Reading the results", "working", "now"), first);
  assert.deepEqual(lines(), ["3", "1"]);
  // The menu tells its owner nothing of its head.
  assert.deepEqual(events, []);
});

// ---------- ThreadsList ----------

const threadRow = (key, overrides = {}) => ({
  key,
  heading: { pending: false, name: `Thread ${key}`, titled: true },
  unread: false,
  resolved: false,
  userTurn: false,
  status: null,
  age: null,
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
      age: { datetime: "2026-11-30T17:00:00.000Z", text: "5m" },
    }),
  ];

  scene(ThreadsList, base, (s) => {
    s.expect(Locator.text("Drafts")).toExist();
    s.expect(Locator.text("Open")).toExist();
    const t1 = s.get(Locator.attr("data-lf-key", "t-1"));
    assert.equal(t1.attrs["data-lf-unread"], "");
    assert.equal(t1.attrs["data-lf-turn"], "user");
    assert.equal(
      Locator.get(t1, Locator.attr("class", "lf-unread-dot")).attrs["data-lf-turn"],
      "user",
    );
    const t2 = s.get(Locator.attr("data-lf-key", "t-2"));
    assert.equal(
      Locator.get(t2, Locator.attr("class", "lf-unread-dot")).attrs["data-lf-turn"],
      undefined,
    );
    s.expect(Locator.text("Naming thread…")).toExist();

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
    assert.equal(Locator.textOf(time), "5m");
  });
});

test("ThreadsList shows empty, no-match, and offline states", () => {
  const empty = {
    drafts: [],
    held: false,
    open: [],
    resolved: [],
    hasResolved: false,
    resolvedCount: 0,
    resolvedOpen: false,
    searched: false,
    phase: "ready",
    callbacks: null,
  };
  scene(ThreadsList, empty, (s) => {
    s.expect(Locator.text("No open threads.")).toExist();
  });
  // The notice over the list says "1 new".
  scene(ThreadsList, { ...empty, held: true }, (s) => {
    const said = s.get(Locator.className("lf-rows-empty"));
    assert.equal(said.attrs.style, "visibility:hidden");
  });
  scene(ThreadsList, { ...empty, searched: true }, (s) => {
    s.expect(Locator.text("Nothing matches.")).toExist();
  });
  scene(ThreadsList, { ...empty, phase: "offline" }, (s) => {
    s.expect(Locator.text(`${THREADS_OFFLINE}.`)).toExist();
    s.expect(Locator.text("No open threads.", { exact: false })).toHaveCount(0);
  });
});

// ---------- WorkListView ----------

test("WorkListView draws a question's way to its place, its answer with Undo and Reply, and what it carries", () => {
  const choice = questionLine("ob-1", {
    opened: true,
    walked: true,
    name: "Pick a caching strategy",
    said: ["Which layer should own invalidation?"],
    under: "Ship migration",
    carried: [{ threadKey: "t-carry", messageKey: "m-2", text: null }],
    canShow: true,
    discussThread: "t-1",
  });
  const answered = questionLine("ob-2", {
    opened: true,
    list: "done",
    standing: "done",
    name: "API shape",
    message: { threadKey: "t-2", messageKey: "m-1" },
    answers: {
      kind: "answered",
      handoff: null,
      canUndo: true,
      waitingThread: "t-wait",
    },
  });
  scene(WorkListView, workListOf([choice, answered]), (s) => {
    s.expectMount(
      MeasureParts({
        threads: [
          { thread: "t-carry", messages: ["m-2"] },
          { thread: "t-2", messages: ["m-1"] },
        ],
      }),
    );
    s.expectMount(WalkedCard());
    assert.equal(
      s.get(Locator.attr("data-lf-key", "ob-1")).attrs["data-lf-walked"],
      "",
    );
    s.expect(Locator.text("Ship migration")).toExist();
    s.expect(Locator.text("Which layer should own invalidation?")).toExist();
    s.expect(Locator.attr("data-lf-message", "m-1")).toExist();
    s.expect(Locator.attr("data-lf-message", "m-2")).toExist();
    // Every line of Questions waits on the user, so none wears a mark.
    s.expect(HtmlLocator.role("img")).toHaveCount(0);

    s.click(HtmlLocator.role("button", { name: "Discuss" }));
    s.emitted({ _tag: "PressedThread", key: "t-1" });
    s.click(HtmlLocator.role("button", { name: "Show" }));
    s.emitted({ _tag: "PressedShow", key: "ob-1" });
    s.click(HtmlLocator.role("button", { name: "Undo" }));
    s.emitted({ _tag: "PressedUndo", key: "ob-2" });
    s.click(HtmlLocator.role("button", { name: "Reply" }));
    s.emitted({ _tag: "PressedReply", key: "t-wait" });
  });

  // A question on the page is one press, which goes to it and says its answer; the line
  // gives its keys no question to answer, is heard as a link, and hides `under` when closed.
  const onPage = questionLine("ob-4", {
    goes: true,
    canShow: true,
    under: "Rollout",
    said: [{ text: "Answered: edge", voice: "leaf" }],
    answers: {
      kind: "answered",
      handoff: { text: "Queued for Claude", voice: "leaf" },
      canUndo: true,
      waitingThread: null,
    },
  });
  const onPagePending = questionLine("ob-5", {
    goes: true,
    canShow: true,
    under: "Rollout",
  });
  const answeredOpenCard = questionLine("ob-6", {
    opened: true,
    under: "Set the timeline",
    said: [{ text: "Answered: Land it", voice: "leaf" }],
    answers: {
      kind: "answered",
      handoff: null,
      canUndo: true,
      waitingThread: null,
    },
  });
  scene(WorkListView, workListOf([onPage, onPagePending, answeredOpenCard]), (s) => {
    const row = s.get(Locator.attr("data-lf-key", "ob-4"));
    assert.equal(row.attrs["data-lf-key-scope"], undefined);
    // Answered closed `goes` row hides `under` so the answer takes its room;
    // pending `goes` row shows `under` and wears role="link"; open answered card keeps `under` and aria-expanded="true".
    assert.equal(Locator.className("lf-fp-work-under").all(row).length, 0);
    const pendingRow = s.get(Locator.attr("data-lf-key", "ob-5"));
    assert.equal(
      Locator.textOf(Locator.get(pendingRow, Locator.className("lf-fp-work-under"))),
      "Rollout",
    );
    const pendingBtn = Locator.get(
      pendingRow,
      Locator.attr("data-lf-walk-key", "line:ob-5"),
    );
    assert.equal(pendingBtn.attrs.role, "link");
    assert.equal(pendingBtn.attrs["aria-expanded"], undefined);

    const openCard = s.get(Locator.attr("data-lf-key", "ob-6"));
    assert.equal(
      Locator.textOf(Locator.get(openCard, Locator.className("lf-fp-work-under"))),
      "Set the timeline",
    );
    const openBtn = Locator.get(
      openCard,
      Locator.attr("data-lf-walk-key", "line:ob-6"),
    );
    assert.equal(openBtn.attrs.role, undefined);
    assert.equal(openBtn.attrs["aria-expanded"], "true");

    s.expect(Locator.text("Queued for Claude")).toExist();
    s.click(Locator.attr("data-lf-walk-key", "line:ob-4"));
    s.emitted({ _tag: "PressedShow", key: "ob-4" });
    s.click(
      Locator.inside(
        Locator.attr("data-lf-key", "ob-4"),
        HtmlLocator.role("button", { name: "Undo" }),
      ),
    );
    s.emitted({ _tag: "PressedUndo", key: "ob-4" });
  });

  // A question asked in words offers Reply by its symbol, beside Show.
  const asked = questionLine("ob-3", {
    opened: true,
    message: { threadKey: "t-2", messageKey: "m-1" },
    canShow: true,
    answers: { kind: "reply", thread: "t-msg" },
  });
  scene(WorkListView, workListOf([asked]), (s) => {
    s.expectMount(MeasureParts({ threads: [{ thread: "t-2", messages: ["m-1"] }] }));
    const reply = s.get(HtmlLocator.role("button", { name: "Reply" }));
    assert.ok(Locator.get(reply, Locator.attr("data-lf-symbol", "reply")));
    s.expect(HtmlLocator.role("button", { name: "Show" })).toExist();
    s.click(HtmlLocator.role("button", { name: "Reply" }));
    s.emitted({ _tag: "PressedReply", key: "t-msg" });
  });
});

test("WorkListView draws a goal over its steps, the question it waits on, and folded Done", () => {
  const goal = workLine("goal", {
    opened: true,
    name: "Ship migration",
    standing: "running",
    word: "On it",
    count: "1 of 2",
    waits: { key: "widget:rollout", title: "Approve rollout" },
    steps: [
      workLine("task-1", {
        opened: true,
        name: "Port WorkListView",
        standing: "running",
        word: "On it",
        said: [{ text: "Running runtime tests", voice: "agent" }],
        age: { datetime: "2026-11-30T17:00:00.000Z", text: "2m" },
        canShow: true,
      }),
      workLine("task-2", { name: "Delete the old view", standing: "stalled" }),
    ],
  });
  scene(WorkListView, workListOf([goal], { done: 3 }), (s) => {
    s.expect(Locator.text("Ship migration")).toExist();
    s.expect(Locator.text("1 of 2")).toExist();
    s.expect(Locator.text("Running runtime tests")).toExist();
    assert.equal(
      Locator.textOf(s.get(Locator.attr("datetime", "2026-11-30T17:00:00.000Z"))),
      "2m",
    );
    // The mark is the one a plan on the page draws for the same standing.
    const stalled = s.get(Locator.attr("data-lf-key", "task-2"));
    assert.ok(Locator.get(stalled, Locator.attr("data-lf-symbol", "waiting")));

    s.click(HtmlLocator.role("button", { name: "Question: Approve rollout" }));
    s.emitted({ _tag: "PressedShow", key: "widget:rollout" });
    s.click(Locator.attr("data-lf-walk-key", "line:task-1"));
    s.emitted({ _tag: "ToggledItem", key: "task-1" });
    s.click(Locator.attr("data-lf-band", ""));
    s.emitted({ _tag: "ToggledGroup", key: "done" });
  });
});

test("WorkListView keeps Done connected as an answer's line arrives over it", () =>
  playTest(WorkListView, workListOf([], { empty: "No tasks.", done: 1 }), (play) =>
    Effect.gen(function* () {
      const done = play.root.get(Locator.className("lf-fp-settled"));
      play.root.setProps(workListOf([workLine("answer")], { done: 1 }));
      yield* play.expect(Locator.attr("data-lf-key", "answer")).toExist();
      assert.equal(play.root.get(Locator.className("lf-fp-settled")), done);
    }),
  ));
